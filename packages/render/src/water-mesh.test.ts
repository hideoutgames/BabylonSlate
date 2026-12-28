import { describe, expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  createDefaultWaterDefinition, createWaterBlendSample, createWaterWaveOutput, DEFAULT_WATER_BLEND_DISTANCE, MAX_WATER_BLEND_DISTANCE, evaluateWaterBlend, evaluateWaterVertex,
  normalizeRenderingQuality, normalizeWaterBody, qualityPresetPatch, WaterBlendIndex,
  RENDER_QUALITY_PROFILES, sampleWaterSurface, sampleWaterWaves, waterBankFadeLength, waterBlendReach, waterHorizontalEnvelope, waterSpectrum,
  type QualityLevel, type WaterBodyProperties, type WaterDefinition, UNITS_PER_METRE,
} from "@haptic/core";
import {
  createWaterMesh, sceneWaterSamplesSceneCopy, setSceneWaterTime, settleSceneWater, updateSceneWater, updateWaterMeshBody, updateWaterMeshDefinition,
  waterMeshBody, WATER_BLEND_REFRESH_MS, WATER_FINITE_CELL_BUDGET, WATER_GLOBAL_CELL_BUDGET, WATER_OCEAN_CELL_BUDGET, WATER_RESTORES_PER_FRAME,
} from "./water-mesh";
import { gridFollow, gridFollowShift } from "./water-mesh-grid";
import { sceneRenderingSettings, sceneWaterQualityDeviceClamp, updateSceneRenderingSettings } from "./render-settings";
import { meshVertexWaves, waterFoamThresholdOf, waterGridOffset } from "./water-material";
import { meshWaterNodeSurface } from "./water-node-blocks";
import { createLandscapeMesh } from "./landscape-mesh";
import { WATER_FIELD_EDGE_RAMP } from "./water-field";
import { applyAssignMesh, applySnapshotToScene, createPlayMesh, createSnapshotSceneBinding } from "./snapshot-apply";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan, prewarmMaterial } from "./material-compiler";
import { builtInWaterMaterial } from "./water-template";

/** Water measures in world units (centimetres); these scenes are written in metres. */
const M = UNITS_PER_METRE;

/** The vertex whose rest point is the component origin (Gerstner waves move it sideways). */
function centreVertex(mesh: Mesh): number {
  const uvs = mesh.getVerticesData(VertexBuffer.UVKind)!;
  for (let i = 0; i < uvs.length; i += 2) if (uvs[i] === 0.5 && uvs[i + 1] === 0.5) return i / 2;
  throw new Error("No centre vertex");
}

/**
 * World position of vertex `index` as the CPU reference displaces it (`evaluateWaterVertex`, the large waves the vertex
 * shader's spectrum also carries): the static rest grid with its uploaded bank distance.
 */
function gpuVertex(mesh: Mesh, water: WaterDefinition, body: WaterBodyProperties, index: number, time: number): Vector3 {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, data = mesh.getVerticesData("hapticWaterData")!;
  const rest = Vector3.TransformCoordinates(Vector3.FromArray(positions, index * 3), mesh.computeWorldMatrix(true));
  if (body.kind === "global") rest.addInPlace(gridOffset(mesh)).addInPlace(followShift(mesh, index));
  const out = createWaterWaveOutput(), fade = body.kind === "global" ? 0 : waterBankFadeLength(water, body.waveScale);
  evaluateWaterVertex(waterSpectrum(water), rest.x, rest.z, time, body.waveScale, data[index * 4 + 1]!, fade, 0, 0, out);
  return new Vector3(rest.x + out[1]!, rest.y + out[0]!, rest.z + out[2]!);
}

/** Height of the queried surface under world (x, z): open water and points well inside a body's bank fade, at rest height 0. */
const meshSurface = (water: WaterDefinition, body: WaterBodyProperties, x: number, z: number, time: number) =>
  sampleWaterWaves(water, x, z, time, body.waveScale).height;

/**
 * A grid's cell size: a twentieth of Wave Length (within 0.2 m and 3 m) at Surface Resolution 96, scaled by the effective
 * resolution (Surface Resolution × Water Mesh Density).
 */
const cellOf = (waveLength: number, resolution: number, density: number) => Math.min(3 * M, Math.max(0.2 * M, waveLength / 20)) * 96 / (resolution * density);
/** Default water's cells on default Global Water at a quality tier. */
const globalCell = (level: QualityLevel) => cellOf(createDefaultWaterDefinition().waveLength, 96, RENDER_QUALITY_PROFILES[level].water.meshDensity);
/** The fields and blend partners the surface's water nodes read. */
const nodesOf = (mesh: Mesh) => meshWaterNodeSurface(mesh)!;
/** Moves a surface to the CPU path: a Material without a Water Waves node draws displaced vertices. */
function cpuPath(mesh: Mesh): void {
  mesh.material = new StandardMaterial(`${mesh.name}:cpu`, mesh.getScene());
  updateSceneWater(mesh.getScene());
}
/** Moves a surface back to the GPU path: the water starter's Water Waves node displaces its rest grid. */
function gpuPath(mesh: Mesh): void {
  mesh.material = builtInWaterMaterial(mesh.getScene());
  updateSceneWater(mesh.getScene());
}
const setQuality = (scene: Scene, level: QualityLevel, blendDistance?: number) =>
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality(qualityPresetPatch(level)), ...(blendDistance === undefined ? {} : { water: { blendDistance, style: "overcast", styleWaves: true } }) });
/** Tests of one body's own layout place several bodies in one scene: they keep blending off (the other project settings, Water quality included, stay as they are). */
const noBlending = (scene: Scene) => {
  const { project } = sceneRenderingSettings(scene);
  updateSceneRenderingSettings(scene, { ...project, water: { style: "overcast", styleWaves: true, ...project.water, blendDistance: 0 * M } });
};

/**
 * World translation the vertex shader adds to the uploaded positions (`hapticWaterGridOffset`): a Global grid is uploaded
 * relative to its snapped centre, so its rest points are the positions plus this (the tests' Global meshes are untransformed).
 */
const gridOffset = (mesh: Mesh) => Vector3.FromArray(waterGridOffset(mesh));

/** World-space move of a Global vertex with the camera past the grid's snapped centre, from the uniforms its vertex shader reads. */
function followShift(mesh: Mesh, index: number): Vector3 {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const [x, z] = gridFollow(meshVertexWaves(mesh)!.follow, positions[index * 3]!, positions[index * 3 + 2]!, new Float64Array(2)) as unknown as [number, number];
  return Vector3.TransformNormal(new Vector3(x, 0, z), mesh.computeWorldMatrix(true));
}

/** The vertex uniforms the surface's Water Waves node binds (`WaterVertexWaves.bind`), as recorded vectors. */
function bindWaves(mesh: Mesh): Map<string, number[]> {
  const vectors = new Map<string, number[]>();
  meshVertexWaves(mesh)!.bind({ setFloat4: (name, x, y, z, w) => vectors.set(name, [x, y, z, w]), setTexture: () => {} }, mesh.getScene(), mesh);
  return vectors;
}

/** A built Custom Material reading Water Surface, with a Water Waves node applied (Offset into World Position Offset) or without. */
async function customWaterMaterial(scene: Scene, waves: boolean) {
  const doc = createDefaultMaterialDocument(waves ? "Waves" : "Foam");
  doc.shadingModel = "unlit";
  doc.nodes.push({ id: "water", type: "input.waterSurface", position: { x: 0, y: 0 }, properties: {} });
  doc.edges = [{ id: "foam", sourceNodeId: "water", sourcePinId: "bankDistance", targetNodeId: "output", targetPinId: "emissive" }];
  if (waves) {
    doc.nodes.push({ id: "waves", type: "input.waterWaves", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "offset", sourceNodeId: "waves", sourcePinId: "offset", targetNodeId: "output", targetPinId: "worldPositionOffset" });
  }
  const plan = lowerMaterialDocument(doc);
  if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
  const result = compileMaterialPlan(plan.plan, { scene, name: doc.name });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(await result.ready).toEqual([]);
  return result.material;
}

/** Compiles `material` for `mesh` and returns the program its first sub-mesh draws with. */
async function programFor(material: NodeMaterial, mesh: Mesh) {
  await material.forceCompilationAsync(mesh);
  expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
  return mesh.subMeshes[0]!.effect!;
}

/** X coordinates of the first grid row, in order. */
function rowXs(mesh: Mesh): number[] {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, xs: number[] = [];
  const offset = gridOffset(mesh).x;
  for (let i = 0; i < positions.length && (i === 0 || positions[i]! > positions[i - 3]!); i += 3) xs.push(positions[i]! + offset);
  return xs;
}

describe("Water rendering", () => {
  it("resizes tessellation with a stretched volume while rendered waves still match world-space queries", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const water = createDefaultWaterDefinition(), body = normalizeWaterBody({ width: 12 * M, length: 10 * M, waveScale: 1 }, "ocean");
    try {
      setSceneWaterTime(scene, 1.7);
      const mesh = createWaterMesh(scene, "ocean", body, water, builtInWaterMaterial(scene)), initialVertices = mesh.getTotalVertices();
      mesh.position.set((7) * M, (3) * M, (-4) * M); mesh.scaling.set(-3, 4, 2);
      mesh.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.2, 0.12, -0.05);
      updateSceneWater(scene);
      expect(mesh.getTotalVertices()).toBeGreaterThan(initialVertices * 3);
      const count = mesh.getTotalVertices(), waterData = mesh.getVerticesData("hapticWaterData")!;
      const transform = { position: mesh.position, rotation: mesh.rotationQuaternion, scale: mesh.scaling };
      // The built-in shader displaces a static rest grid: its uploaded inputs, through the shared CPU reference, must
      // reproduce the public physics query (not a duplicate wave formula), including the bank fade near the edges.
      const sampled = new Map<number, Vector3>();
      for (let i = 5; i < count - 5; i += 19) {
        if (waterData[i * 4 + 1]! < 0.001) continue;
        const point = gpuVertex(mesh, water, body, i, 1.7);
        const sample = sampleWaterSurface(water, body, point, 1.7, transform);
        expect(sample.found).toBe(true);
        // Within half a millimetre: the uploaded rest grid and bank distances are float32, tens of metres from the
        // origin and stretched threefold here, and the swell warp's bends steepen the slopes those errors ride on.
        expect(Math.abs(sample.height - point.y)).toBeLessThan(5e-4);
        sampled.set(i, point);
      }
      expect(sampled.size).toBeGreaterThan(10);
      // A Material without a Water Waves node uploads CPU-displaced vertices from the same reference: the two paths draw
      // one surface.
      cpuPath(mesh);
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, matrix = mesh.computeWorldMatrix(true);
      for (const [i, expected] of sampled) {
        const point = Vector3.TransformCoordinates(Vector3.FromArray(positions, i * 3), matrix);
        expect(Vector3.Distance(point, expected)).toBeLessThan(1e-4);
      }
      mesh.scaling.setAll(0); updateSceneWater(scene);
      expect(Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!).every(Number.isFinite)).toBe(true);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("keeps Ocean bounds fixed when the camera moves and lets Global Water Volume cover the horizon", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    camera.maxZ = 1500 * M;
    noBlending(scene);
    try {
      const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 60 * M, length: 40 * M }, "ocean"), undefined, builtInWaterMaterial(scene));
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 50 * M, length: 30 * M, waveScale: 1 }), undefined, builtInWaterMaterial(scene));
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      setSceneWaterTime(scene, 4); updateSceneWater(scene);
      // Culling bounds are the authored footprint padded by the wave envelopes (horizontally too, for tilted volumes).
      const reach = waterHorizontalEnvelope(createDefaultWaterDefinition(), 1), bounds = [-30 * M - reach, 30 * M + reach, -20 * M - reach, 20 * M + reach];
      expect(reach).toBeGreaterThan(0.1 * M);
      const before = ocean.getBoundingInfo().boundingBox;
      for (const [i, value] of [before.minimum.x, before.maximum.x, before.minimum.z, before.maximum.z].entries()) expect(value).toBeCloseTo(bounds[i]!, 3);
      // Gerstner motion fades out at the banks, so the rendered edge stays on the authored footprint.
      const oceanBody = waterMeshBody(ocean)!, oceanWater = createDefaultWaterDefinition();
      let widest = 0;
      for (let i = 0; i < ocean.getTotalVertices(); i++) {
        const vertex = gpuVertex(ocean, oceanWater, oceanBody, i, 4);
        expect(Math.abs(vertex.x)).toBeLessThanOrEqual(30 * M + 1e-2);
        expect(Math.abs(vertex.z)).toBeLessThanOrEqual(20 * M + 1e-2);
        widest = Math.max(widest, Math.abs(vertex.x));
      }
      expect(widest).toBeCloseTo(30 * M, 2);
      const lakeGrid = [VertexBuffer.PositionKind, "hapticWaterData"].map((kind) => Array.from(lake.getVerticesData(kind)!));
      camera.position.set((10000) * M, (4) * M, (-5000) * M); updateSceneWater(scene);
      // Finite water is anchored to the world: the camera neither reshapes its grid nor changes what the shader filters.
      expect([VertexBuffer.PositionKind, "hapticWaterData"].map((kind) => Array.from(lake.getVerticesData(kind)!))).toEqual(lakeGrid);
      // Neither the camera nor animated waves change those bounds.
      setSceneWaterTime(scene, 5.5); updateSceneWater(scene);
      const after = ocean.getBoundingInfo().boundingBox;
      for (const [i, value] of [after.minimum.x, after.maximum.x, after.minimum.z, after.maximum.z].entries()) expect(value).toBeCloseTo(bounds[i]!, 3);
      const horizon = global.getBoundingInfo().boundingBox;
      expect(horizon.minimum.x).toBeLessThan(8500 * M);
      expect(horizon.maximum.x).toBeGreaterThan(11500 * M);
      expect(horizon.minimum.z).toBeLessThan(-6500 * M);
      expect(horizon.maximum.z).toBeGreaterThan(-3500 * M);
      expect(global.getTotalVertices()).toBeLessThan(20000);
      camera.maxZ = 3000 * M; updateSceneWater(scene);
      const expanded = global.getBoundingInfo().boundingBox;
      // Half a dense cell more on each side: the edges follow the camera that far between recentres.
      const width = 7200 * M + globalCell("medium");
      expect(expanded.maximum.x - expanded.minimum.x).toBeCloseTo(width, 1);
      expect(expanded.maximum.z - expanded.minimum.z).toBeCloseTo(width, 1);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("pads a finite body's culling bounds by the horizontal wave envelope on both paths and at every quality", () => {
    const engine = new NullEngine();
    Object.assign(engine.getCaps(), { textureFloatRender: true, textureHalfFloatRender: true });
    const scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 4 * M, -20 * M), scene);
    try {
      const water = { ...createDefaultWaterDefinition(), steepness: 0.8 };
      const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 60 * M, length: 40 * M, waveScale: 0.7 }, "ocean"), water, builtInWaterMaterial(scene));
      const width = () => { const box = ocean.getBoundingInfo().boundingBox; return box.maximum.x - box.minimum.x; };
      const analytic = 60 * M + 2 * waterHorizontalEnvelope(water, 0.7);
      updateSceneWater(scene);
      expect(width()).toBeCloseTo(analytic, 2);
      setQuality(scene, "ultra"); updateSceneWater(scene);
      expect(width()).toBeCloseTo(analytic, 2);
      cpuPath(ocean);
      expect(width()).toBeCloseTo(analytic, 2);
      gpuPath(ocean); setQuality(scene, "medium"); updateSceneWater(scene);
      expect(width()).toBeCloseTo(analytic, 2);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("keeps Global Water's fine wave cells under an orbit camera's target as well as near its eye", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    // The eye stands about 20 m from the target horizontally, beyond the dense cells' half width around the eye.
    const camera = new ArcRotateCamera("orbit", Math.PI, 1.2, 22 * M, new Vector3(30 * M, 0 * M, 0 * M), scene);
    camera.getViewMatrix(true);
    try {
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const xs = rowXs(global);
      const gap = (x: number) => { const k = xs.findIndex((value) => value > x); return xs[k]! - xs[k - 1]!; };
      // Default Global Water's fine cells (the default Medium tier scales them), at the target and at the water nearest
      // the eye alike.
      const cell = globalCell("medium");
      expect(gap(30 * M)).toBeLessThanOrEqual(cell + 1e-2);
      expect(gap(camera.position.x + 3 * M)).toBeLessThanOrEqual(cell + 1e-2);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("applies an edited definition to a built surface in place and refuses edits that need a rebuild", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      // A post crossing the lake gives it a contact field, whose range the shader then reads.
      MeshBuilder.CreateBox("post", { width: 1 * M, height: 6 * M, depth: 1 * M }, scene).position.set((6) * M, 0, 0);
      scene.incrementRenderId();
      const water = createDefaultWaterDefinition();
      const mesh = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 30 * M, length: 30 * M, waveScale: 1 }), water, builtInWaterMaterial(scene));
      const material = mesh.material;
      // Default Contact Foam Width 0.4 m: distances clamp at three widths.
      expect(nodesOf(mesh).contacts!.range).toBeCloseTo(1.2 * M, 4);
      const edited: WaterDefinition = { ...water, shallowColor: [1, 0, 0], roughness: 0.5, reflectionStrength: 0.25, foamAmount: 0.2, crestFoam: 0.8, contactFoamWidth: 2.5 * M };
      expect(updateWaterMeshDefinition(mesh, edited)).toBe(true);
      expect(mesh.material).toBe(material);
      // The water nodes read the edited definition itself.
      expect(nodesOf(mesh).water).toMatchObject({ shallowColor: [1, 0, 0], roughness: 0.5, reflectionStrength: 0.25 });
      // The edited Crest Foam moves the whitecap threshold with it.
      const { fftSize, fftCascades } = sceneWaterQualityDeviceClamp(scene).quality;
      expect(bindWaves(mesh).get("hapticWaterNodeFoam")!.slice(0, 3)).toEqual([0.8, 0.2, waterFoamThresholdOf(edited, 1, fftSize, fftCascades)]);
      expect(waterFoamThresholdOf(edited)).toBeLessThan(waterFoamThresholdOf(water));
      expect(nodesOf(mesh).contacts!.range).toBe(7.5 * M);

      // A Custom Material replaces the shader: that edit changes nothing here.
      expect(updateWaterMeshDefinition(mesh, { ...edited, materialGuid: "custom", roughness: 0.9 })).toBe(false);
      expect(nodesOf(mesh).water.roughness).toBe(0.5);
      expect(updateWaterMeshDefinition(MeshBuilder.CreateBox("box", {}, scene), edited)).toBe(false);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("draws Play water at the physics water time of the applied snapshot frame", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const binding = createSnapshotSceneBinding();
    const apply = (frameId: number) =>
      applySnapshotToScene(scene, binding, { frameId, tickIndex: frameId, actorCount: 0, actors: [] });
    try {
      setSceneWaterTime(scene, 0);
      const mesh = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 10 * M, length: 10 * M }), undefined, builtInWaterMaterial(scene));
      const drawnTime = () => { updateSceneWater(scene); return bindWaves(mesh).get("hapticWaterClock")![0]; };
      // The worker stepped frame 4's water at 0.15 s and frame 5's at 0.2 s (slomo 0.5 with a 0.1 s step).
      setSceneWaterTime(scene, 0.15, 4); setSceneWaterTime(scene, 0.2, 5);
      apply(5);
      expect(drawnTime()).toBeCloseTo(0.2, 12);
      apply(4);
      expect(drawnTime()).toBeCloseTo(0.15, 12);
      // A frame whose water time has not arrived keeps the newest earlier one; the late time applies without a new sample.
      apply(6);
      expect(drawnTime()).toBeCloseTo(0.2, 12);
      setSceneWaterTime(scene, 0.25, 6);
      expect(drawnTime()).toBeCloseTo(0.25, 12);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("drifts foam downwind along the asset's Wave Direction, and not on calm water", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const water = createDefaultWaterDefinition();
      const mesh = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 10 * M, length: 10 * M }), water, builtInWaterMaterial(scene));
      const drift = () => { const [, x, z] = bindWaves(mesh).get("hapticWaterClock")!; return { x, z, heading: Math.atan2(z, x) * 180 / Math.PI }; };
      expect(drift().heading).toBeCloseTo(water.waveDirection, 6);
      expect(Math.hypot(drift().x, drift().z)).toBeGreaterThan(0);
      updateWaterMeshDefinition(mesh, { ...water, waveDirection: -120 });
      expect(drift().heading).toBeCloseTo(-120, 6);
      updateWaterMeshBody(mesh, normalizeWaterBody({ width: 10 * M, length: 10 * M, waveScale: 0 }));
      expect(Math.hypot(drift().x!, drift().z!)).toBe(0);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("leaves the CPU work of water drawn only by another pass to the frame's own update after an early settle", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      // The camera looks away from the lake, so only another pass (a capture, a planar reflection) draws it.
      const camera = new FreeCamera("away", new Vector3(0 * M, 2 * M, -20 * M), scene);
      camera.setTarget(new Vector3(0 * M, 2 * M, -100 * M));
      scene.activeCamera = camera;
      setSceneWaterTime(scene, 0);
      const mesh = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 10 * M, length: 10 * M, resolution: 16 }), undefined, builtInWaterMaterial(scene));
      cpuPath(mesh);
      mesh.onBeforeRenderObservable.notifyObservers(mesh);
      setSceneWaterTime(scene, 1);
      settleSceneWater(scene, true);
      // The settle ran before the frame's draw; the frame's own update still resamples the vertices for its time.
      setSceneWaterTime(scene, 2);
      const resampled = vi.spyOn(mesh, "updateVerticesData");
      updateSceneWater(scene);
      expect(resampled).toHaveBeenCalled();
      // Nothing draws it since, and it stays outside the frustum: the next update leaves it alone.
      resampled.mockClear();
      setSceneWaterTime(scene, 3);
      updateSceneWater(scene);
      expect(resampled).not.toHaveBeenCalled();
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("resamples CPU-displaced waves for an edited definition while the water clock is paused", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const water = createDefaultWaterDefinition(), body = normalizeWaterBody({ width: 10 * M, length: 10 * M, waveScale: 1, resolution: 128 });
    try {
      // Paused where the centre stands well off its rest height (between wave groups it can sit near rest).
      setSceneWaterTime(scene, 1.5);
      const mesh = createWaterMesh(scene, "lake", body, water, builtInWaterMaterial(scene));
      // A Material without a Water Waves node displaces its vertices on the CPU.
      cpuPath(mesh);
      const middle = centreVertex(mesh) * 3, vertex = () => Vector3.FromArray(mesh.getVerticesData(VertexBuffer.PositionKind)!, middle);
      const before = Float32Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
      const edited = { ...water, waveHeight: 1.2 };
      expect(updateWaterMeshDefinition(mesh, edited)).toBe(true);
      // The next frame repeats the paused time. Gerstner waves carry the vertex sideways: the query at its X/Z agrees.
      updateSceneWater(scene);
      const after = vertex();
      // The centre lies inside the bank fade of this small lake: the body's own query applies it as the mesh does.
      expect(after.y).toBeCloseTo(sampleWaterSurface(edited, body, { x: after.x, y: -5, z: after.z }, 1.5).height, 4);
      // The whole grid is resampled (one vertex may sit where its wave groups are calm).
      const resampled = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      expect(Math.max(...Array.from(before, (y, i) => i % 3 === 1 ? Math.abs(resampled[i]! - y) : 0))).toBeGreaterThan(0.05 * M);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("applies Water v2 edits in place exactly as a rebuilt surface binds, compiles, bounds and asks for the scene copy", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    // FFT Ocean Detail needs float render targets; Ultra runs every feature an asset can ask for.
    Object.assign(engine.getCaps(), { textureFloatRender: true, textureHalfFloatRender: true });
    try {
      new FreeCamera("camera", new Vector3(0 * M, 5 * M, -10 * M), scene);
      setQuality(scene, "ultra");
      setSceneWaterTime(scene, 2);
      const body = normalizeWaterBody({ width: 12 * M, length: 12 * M, waveScale: 1, resolution: 8 });
      const compiled = async (mesh: Mesh) => {
        const material = mesh.material!, subMesh = mesh.subMeshes[0]!;
        await vi.waitFor(() => expect(material.isReadyForSubMesh(mesh, subMesh)).toBe(true));
        return subMesh.effect!.defines;
      };
      const shaderInputs = ["hapticWaterFft", "hapticWaterSwellInfo", "hapticWaterClock", "hapticWaterNodeFoam", "hapticWaterNodeWaveSun"];
      // The starter's Water Scene Color refracts through the scene copy; without Object Reflections nothing marches it.
      let definition: WaterDefinition = { ...createDefaultWaterDefinition(), refraction: 0, objectReflections: false };
      const lake = createWaterMesh(scene, "lake", body, definition, builtInWaterMaterial(scene));
      const material = lake.material;
      await compiled(lake);
      expect(sceneWaterSamplesSceneCopy(scene, true, false)).toBe(true);
      expect(sceneWaterSamplesSceneCopy(scene, false, true)).toBe(false);
      const edits: Array<Partial<WaterDefinition>> = [
        // Uniform-only fields; Steepness also widens a finite body's culling bounds.
        { steepness: 0.9, colorVariation: 0.1, waveHeight: 1.4 },
        // Another spectrum: new uniforms and textures, the same program.
        { peakSharpness: 6, waveSeed: 42, swellLength: 120, detailWaves: 0.4 },
        // Features crossing zero recompile: Object Reflections' march intent and the planar mirror.
        { refraction: 0.6, objectReflections: true },
      ];
      for (const edit of edits) {
        definition = { ...definition, ...edit };
        expect(updateWaterMeshDefinition(lake, definition)).toBe(true);
        const rebuilt = createWaterMesh(scene, "rebuilt", body, definition, builtInWaterMaterial(scene));
        updateSceneWater(scene);
        expect(lake.material).toBe(material);
        expect(await compiled(lake)).toBe(await compiled(rebuilt));
        const live = bindWaves(lake), fresh = bindWaves(rebuilt);
        for (const name of shaderInputs) expect([name, live.get(name)]).toEqual([name, fresh.get(name)]);
        const bounds = (mesh: Mesh) => [...mesh.getBoundingInfo().boundingBox.minimum.asArray(), ...mesh.getBoundingInfo().boundingBox.maximum.asArray()];
        expect(bounds(lake)).toEqual(bounds(rebuilt).map((value) => expect.closeTo(value, 6)));
        rebuilt.dispose();
      }
      expect(await compiled(lake)).toContain("#define HAPTIC_WATER_NODE_PLANAR\n");
      // Object Reflections now ask for the scene copy too; the count leaves with the surface.
      expect(sceneWaterSamplesSceneCopy(scene, true, false)).toBe(true);
      expect(sceneWaterSamplesSceneCopy(scene, false, true)).toBe(true);
      lake.dispose();
      expect(sceneWaterSamplesSceneCopy(scene, true, true)).toBe(false);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("re-tessellates Global Water for a new Wave Length and keeps its terrain field over the landscape and edge ramp", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    try {
      // A 40 m landscape floor centred on the origin, 4 m under the water.
      createLandscapeMesh(scene, "land", { width: 40 * M, depth: 40 * M, subdivisions: 4, heights: new Float32Array(25).fill(-4 * M) });
      setSceneWaterTime(scene, 1.5);
      setQuality(scene, "high");
      const water = createDefaultWaterDefinition(), body = normalizeWaterBody({}, "global");
      const ocean = createWaterMesh(scene, "ocean", body, water, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const gapAtOrigin = () => { const xs = rowXs(ocean), k = xs.findIndex((x) => x > 0); return xs[k]! - xs[k - 1]!; };
      const fieldMinX = () => nodesOf(ocean).field!.bounds[0]!;
      // Unbounded water's field covers the landscape plus the larger of the contact range (three Contact Foam Widths,
      // at most 8 m) and the depth ramp past the terrain, and a metre.
      const before = fieldMinX();
      expect(before).toBeLessThanOrEqual(-20 * M - (WATER_FIELD_EDGE_RAMP + 1 * M));
      // Default Global Water's cells follow Wave Length; the quality tier's Mesh Density scales them.
      expect(gapAtOrigin()).toBeCloseTo(globalCell("high"), 2);
      const edited = { ...water, waveLength: 24 * M, contactFoamWidth: 2.5 * M };
      expect(updateWaterMeshDefinition(ocean, edited)).toBe(true);
      updateSceneWater(scene);
      // The wider contact range (7.5 m) stays inside the ramp, so the re-measured field keeps its extent.
      expect(fieldMinX()).toBe(before);
      // Cells scale with Wave Length even though the camera-following layout has not moved.
      const cell = cellOf(24 * M, 96, RENDER_QUALITY_PROFILES.high.water.meshDensity);
      expect(gapAtOrigin()).toBeCloseTo(cell, 2);
      // Each new rest vertex sits at its own world X/Z with the new cell size (the spectrum's mip) and the body's depth
      // and open-water edge, so its waves are the queried surface's.
      const positions = ocean.getVerticesData(VertexBuffer.PositionKind)!, data = ocean.getVerticesData("hapticWaterData")!, offset = gridOffset(ocean);
      let checked = 0;
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i]! + offset.x, z = positions[i + 2]! + offset.z;
        if (Math.abs(x) > 8 * M || Math.abs(z) > 8 * M) continue;
        const vertex = i / 3, rendered = gpuVertex(ocean, edited, body, vertex, 1.5);
        expect(rendered.y).toBeCloseTo(meshSurface(edited, body, rendered.x, rendered.z, 1.5), 2);
        expect([data[vertex * 4]!, data[vertex * 4 + 1], data[vertex * 4 + 2]]).toEqual([expect.closeTo(cell, 2), 10000 * M, body.depth]);
        checked++;
      }
      expect(checked).toBeGreaterThan(100);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("realizes and resizes an identity-transform Water component received from Play", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const binding = createSnapshotSceneBinding();
    binding.waters = new Map([["water", { ...createDefaultWaterDefinition(), waveHeight: 0 * M, swellHeight: 0 * M }]]);
    const assign = (width: number) => applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId: 1, meshKind: "water", meshAssetGuid: "water",
      parts: [{ componentId: "lake", meshKind: "water", meshAssetGuid: "water", parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], water: normalizeWaterBody({ width, length: 10 * M, resolution: 8 }) }],
    });
    try {
      assign(12 * M);
      const root = binding.meshes.get(1)!;
      const surface = root.getChildMeshes()[0]!;
      expect(surface.isVerticesDataPresent("hapticWaterData")).toBe(true);
      expect(surface.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(6 * M);
      assign(20 * M);
      expect(root.isDisposed()).toBe(true);
      expect(binding.meshes.get(1)!.getChildMeshes()[0]!.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(10 * M);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("compiles Water Surface data into a custom material and preserves borrowed ownership", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const doc = createDefaultMaterialDocument("Foam");
      doc.shadingModel = "unlit";
      doc.nodes.push({ id: "water", type: "input.waterSurface", position: { x: 0, y: 0 }, properties: {} });
      doc.edges = [{ id: "foam", sourceNodeId: "water", sourcePinId: "bankDistance", targetNodeId: "output", targetPinId: "emissive" }];
      const plan = lowerMaterialDocument(doc);
      if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
      const result = compileMaterialPlan(plan.plan, { scene, name: "water-custom" });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      expect(await result.ready).toEqual([]);
      const mesh = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), { ...createDefaultWaterDefinition(), waveHeight: 0 * M }, result.material);
      await prewarmMaterial(result.material, mesh);
      const data = mesh.getVerticesData("hapticWaterData")!;
      expect(data[1]).toBeCloseTo(0);
      expect(data[centreVertex(mesh) * 4 + 1]).toBeCloseTo(15 * M);

      setSceneWaterTime(scene, 2.5); updateSceneWater(scene);
      expect(mesh.getVerticesData("hapticWaterData")![centreVertex(mesh) * 4 + 3]).toBeCloseTo(2.5);
      mesh.dispose();
      expect(scene.materials).toContain(result.material);
      result.dispose();
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("displaces Custom Material water on the GPU when its graph holds a Water Waves node, and uploads displaced vertices as before otherwise", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    noBlending(scene);
    try {
      const plain = await customWaterMaterial(scene, false), waves = await customWaterMaterial(scene, true);
      const water = createDefaultWaterDefinition(), body = normalizeWaterBody({ width: 10 * M, length: 10 * M, waveScale: 1, resolution: 128 });
      const cpu = createWaterMesh(scene, "cpu", body, water, plain), gpu = createWaterMesh(scene, "gpu", body, water, waves);
      const builtIn = createWaterMesh(scene, "builtIn", body, water, builtInWaterMaterial(scene));
      setSceneWaterTime(scene, 2); updateSceneWater(scene);
      const middle = centreVertex(gpu);
      // The Water Waves graph keeps the static rest grid, like built-in water: spacing in `hapticWaterData.x`, and no clock in the data.
      expect(Vector3.FromArray(gpu.getVerticesData(VertexBuffer.PositionKind)!, middle * 3).length()).toBeCloseTo(0, 6);
      const data = gpu.getVerticesData("hapticWaterData")!;
      expect(data[middle * 4]).toBeGreaterThan(0);
      expect(data[middle * 4 + 3]).toBe(0);
      // The same graph without the node is the CPU path it always was: displaced vertices, the clock in the data.
      expect(Math.hypot(...Vector3.FromArray(cpu.getVerticesData(VertexBuffer.PositionKind)!, middle * 3).asArray())).toBeGreaterThan(0.01 * M);
      expect(cpu.getVerticesData("hapticWaterData")![middle * 4 + 3]).toBe(2);
      // A frame uploads nothing for the GPU surface; the clock is a uniform.
      const uploads = vi.spyOn(gpu, "updateVerticesData"), cpuUploads = vi.spyOn(cpu, "updateVerticesData");
      setSceneWaterTime(scene, 3); updateSceneWater(scene);
      expect(uploads).not.toHaveBeenCalled();
      expect(cpuUploads).toHaveBeenCalled();
      // Its material binds this surface's clock and the waves built-in water binds for the same asset, body and time.
      scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
      const effect = await programFor(waves, gpu), bound = new Map<string, number[]>();
      vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
      waves.bindForSubMesh(gpu.computeWorldMatrix(true), gpu, gpu.subMeshes[0]!);
      const reference = bindWaves(builtIn);
      // The clock carries the foam drift too, so the Water Foam node's foam drifts in step.
      const [, driftX, driftZ] = reference.get("hapticWaterClock")!;
      expect(Math.hypot(driftX!, driftZ!)).toBeGreaterThan(0);
      expect(bound.get("hapticWaterClock")).toEqual([3, driftX, driftZ, 0]);
      for (const name of ["hapticWaterFft", "hapticWaterFftCascade0", "hapticWaterSwellInfo", "hapticWaterGridOffset"]) {
        expect(reference.get(name), name).toBeDefined();
        expect(bound.get(name), name).toEqual(reference.get(name));
      }
      // λ = 2 × Steepness moves the water sideways.
      expect(bound.get("hapticWaterFft")![1]).toBeGreaterThan(0);
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("chooses Custom Material water's path again when its material is replaced, displacing the surface exactly once", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    noBlending(scene);
    try {
      const plain = await customWaterMaterial(scene, false), waves = await customWaterMaterial(scene, true);
      const water = createDefaultWaterDefinition(), body = normalizeWaterBody({ width: 10 * M, length: 10 * M, waveScale: 1, resolution: 128 });
      const lake = createWaterMesh(scene, "lake", body, water, plain), reference = createWaterMesh(scene, "reference", body, water, plain);
      setSceneWaterTime(scene, 2); updateSceneWater(scene);
      const positions = (mesh: Mesh) => Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
      const middle = centreVertex(lake), rest = Array.from({ length: 3 }, () => 0);
      expect(Vector3.FromArray(positions(lake), middle * 3).asArray()).not.toEqual(rest);
      // A recompiled Material is rebound under the mesh (`MaterialLibrary`): the next water update lays the vertices out for it.
      lake.material = waves; updateSceneWater(scene);
      expect(Vector3.FromArray(positions(lake), middle * 3).length()).toBeCloseTo(0, 6);
      expect(lake.getVerticesData("hapticWaterData")![middle * 4 + 3]).toBe(0);
      const uploads = vi.spyOn(lake, "updateVerticesData");
      setSceneWaterTime(scene, 3); updateSceneWater(scene);
      expect(uploads).not.toHaveBeenCalled();
      uploads.mockRestore();
      // Without the node again, the vertices are those a mesh that never left the CPU path has: displaced once, at the current time.
      lake.material = plain; updateSceneWater(scene);
      expect(positions(lake)).toEqual(positions(reference));
      expect(lake.getVerticesData("hapticWaterData")![middle * 4 + 3]).toBe(3);
      expect(Vector3.FromArray(positions(lake), middle * 3).asArray()).not.toEqual(rest);
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("recentres Custom Material Global Water with a Water Waves node through the shader's grid offset, and picks it on the rest grid", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    camera.maxZ = 100 * M;
    noBlending(scene);
    try {
      const waves = await customWaterMaterial(scene, true);
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), createDefaultWaterDefinition(), waves);
      updateSceneWater(scene);
      const before = Array.from(global.getVerticesData(VertexBuffer.PositionKind)!), uploads = [vi.spyOn(global, "updateVerticesData"), vi.spyOn(engine, "updateDynamicVertexBuffer")];
      // The camera moves hundreds of cells: the uploaded lines stay, and nothing is uploaded.
      camera.position.set((400) * M, (4) * M, 0); updateSceneWater(scene);
      for (const spy of uploads) expect(spy).not.toHaveBeenCalled();
      expect(Array.from(global.getVerticesData(VertexBuffer.PositionKind)!)).toEqual(before);
      // The material binds the centre the shader adds back.
      scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
      const effect = await programFor(waves, global), bound = new Map<string, number[]>();
      vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
      waves.bindForSubMesh(global.computeWorldMatrix(true), global, global.subMeshes[0]!);
      const cell = globalCell("medium");
      expect(Math.abs(bound.get("hapticWaterGridOffset")![0]! - 400 * M)).toBeLessThanOrEqual(cell);
      // Picks test the rest grid where the camera put it, not where the uploaded lines are.
      const hit = scene.pickWithRay(new Ray(new Vector3(440.3 * M, 20 * M, -17.7 * M), Vector3.Down()), (candidate) => candidate === global)!;
      expect(hit.hit).toBe(true);
      expect(hit.pickedPoint!.asArray()).toEqual([expect.closeTo(440.3 * M, 1), expect.closeTo(0, 1), expect.closeTo(-17.7 * M, 1)]);
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("keeps frozen Custom Material water's blend define, attributes and effect in step as a neighbour comes and goes", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
    try {
      const waves = await customWaterMaterial(scene, true);
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 24 * M, length: 24 * M, waveScale: 0.3, resolution: 24 }), createDefaultWaterDefinition(), waves);
      updateSceneWater(scene);
      // One frame: a new render id, the water update, then the draw's readiness check, which a frozen NodeMaterial answers from its last effect.
      const drawn = async () => {
        scene.incrementRenderId(); updateSceneWater(scene);
        await vi.waitFor(() => expect(waves.isReadyForSubMesh(lake, lake.subMeshes[0]!)).toBe(true));
        return { blended: lake.isVerticesDataPresent("hapticWaterBlend"), effect: lake.subMeshes[0]!.effect!, defines: lake.subMeshes[0]!.effect!.defines as string };
      };
      const alone = await drawn();
      waves.freeze();
      expect(alone.blended).toBe(false);
      expect(alone.defines).not.toContain("HAPTIC_WATER_BLEND");
      // Frozen, the material answers from the effect it has: this is the state the rest of the test must get out of.
      expect(waves.isFrozen).toBe(true);
      expect((await drawn()).effect).toBe(alone.effect);
      // A neighbour within the blend distance: the surface blends, so its vertex stage must scale by the per-vertex blend data.
      const neighbour = createWaterMesh(scene, "neighbour", normalizeWaterBody({ width: 24 * M, length: 24 * M, waveScale: 0.9, resolution: 24 }), undefined, builtInWaterMaterial(scene));
      neighbour.position.set((16) * M, (0.5) * M, 0);
      const blending = await drawn();
      expect(blending.blended).toBe(true);
      expect(blending.defines).toMatch(/^#define HAPTIC_WATER_BLEND$/m);
      expect(blending.effect).not.toBe(alone.effect);
      // It leaves: the attribute is gone and no effect that reads it is still in use.
      neighbour.dispose();
      const apart = await drawn();
      expect(apart.blended).toBe(false);
      expect(apart.defines).not.toContain("HAPTIC_WATER_BLEND");
      // Blending again compiles it back in: the frozen material is not stuck on either answer.
      const returning = createWaterMesh(scene, "returning", normalizeWaterBody({ width: 24 * M, length: 24 * M, waveScale: 0.9, resolution: 24 }), undefined, builtInWaterMaterial(scene));
      returning.position.set((16) * M, (0.5) * M, 0);
      expect((await drawn()).defines).toMatch(/^#define HAPTIC_WATER_BLEND$/m);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("animates built-in water on the GPU from the clock alone, keeps the CPU path for parity, and releases owned resources", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    // Half-metre cells resolve every swell component (the mesh filter fades none), so vertices sit on the queried surface.
    const water = createDefaultWaterDefinition(), body = normalizeWaterBody({ width: 10 * M, length: 10 * M, waveScale: 1, resolution: 128 });
    try {
      const mesh = createWaterMesh(scene, "lake", body, water, builtInWaterMaterial(scene));
      const waves = meshVertexWaves(mesh)!;
      setSceneWaterTime(scene, 2);
      updateSceneWater(scene);
      const middle = centreVertex(mesh);
      // The static rest grid stays put; the shader's clock follows the simulation, so frames upload no vertex data.
      expect(Vector3.FromArray(mesh.getVerticesData(VertexBuffer.PositionKind)!, middle * 3).length()).toBeCloseTo(0, 6);
      expect(waves.time).toBe(2);
      const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
      setSceneWaterTime(scene, 3); updateSceneWater(scene);
      expect(uploads).not.toHaveBeenCalled();
      expect(waves.time).toBe(3);
      // Gerstner waves carry the centre vertex sideways; the query at its displaced X/Z finds the same surface.
      const moving = gpuVertex(mesh, water, body, middle, 3);
      expect(Math.hypot(moving.x, moving.z)).toBeGreaterThan(0.01 * M);
      expect(moving.y).toBeCloseTo(meshSurface(water, body, moving.x, moving.z, 3), 5);
      // The CPU path displaces and uploads the same vertex, and only when the clock moves.
      cpuPath(mesh);
      expect(meshVertexWaves(mesh)).toBeNull();
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      expect(Vector3.FromArray(positions, middle * 3).subtract(moving).length()).toBeLessThan(1e-5);
      uploads.mockClear();
      updateSceneWater(scene);
      expect(uploads).not.toHaveBeenCalled();
      setSceneWaterTime(scene, 4); updateSceneWater(scene);
      expect(uploads).toHaveBeenCalled();
      expect(Math.abs(mesh.getVerticesData(VertexBuffer.PositionKind)![middle * 3 + 1]! - moving.y)).toBeGreaterThan(0.02 * M);

      // A translated CPU-path volume samples its waves at its new world rest points.
      mesh.position.set((-5) * M, (1) * M, (6) * M); updateSceneWater(scene);
      const shifted = Vector3.TransformCoordinates(Vector3.FromArray(mesh.getVerticesData(VertexBuffer.PositionKind)!, middle * 3), mesh.computeWorldMatrix(true));
      expect(shifted.y).toBeCloseTo(mesh.position.y + meshSurface(water, body, shifted.x, shifted.z, 4), 4);
      mesh.position.setAll(0);
      // Back on the GPU path the grid returns to rest. Moving the volume then uploads nothing (the shader reads world
      // positions and the bounds follow the world matrix), and its waves still agree with world-space queries.
      gpuPath(mesh);
      const moves = vi.spyOn(mesh, "updateVerticesData");
      mesh.position.set((7) * M, (3) * M, (-4) * M); updateSceneWater(scene);
      expect(moves).not.toHaveBeenCalled();
      moves.mockRestore();
      const centre = mesh.getBoundingInfo().boundingBox.centerWorld;
      expect(Vector3.Distance(centre, new Vector3(7 * M, 3 * M, -4 * M))).toBeLessThan(1e-4);
      const point = gpuVertex(mesh, water, body, middle, 4);
      const sample = sampleWaterSurface(water, body, point, 4, { position: mesh.position, rotation: Quaternion.Identity(), scale: mesh.scaling });
      expect(sample.found).toBe(true);
      expect(point.y).toBeCloseTo(mesh.position.y + meshSurface(water, body, point.x, point.z, 4), 5);
      mesh.dispose();
      // A disposed surface leaves the per-scene set, so later frames never resample it.
      const resample = vi.spyOn(mesh, "updateVerticesData");
      setSceneWaterTime(scene, 5); updateSceneWater(scene);
      expect(resample).not.toHaveBeenCalled();
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("scales grids with Water Mesh Density within the hard caps and rebuilds them when quality changes", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    try {
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 60 * M, length: 60 * M, resolution: 64 }), undefined, builtInWaterMaterial(scene));
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({ width: 2000 * M, length: 2000 * M, resolution: 128 }), undefined, builtInWaterMaterial(scene));
      const global = createWaterMesh(scene, "global", normalizeWaterBody({ resolution: 128 }, "global"), undefined, builtInWaterMaterial(scene));
      // An Ocean grades its cells around the camera: twice its effective resolution, within the Ocean cap.
      const spectrumSea = createWaterMesh(scene, "spectrum-sea", normalizeWaterBody({ width: 2000 * M, length: 2000 * M, resolution: 96 }, "ocean"), undefined, builtInWaterMaterial(scene));
      const cells = (mesh: Mesh) => Math.sqrt(mesh.getTotalVertices()) - 1;
      const levels: QualityLevel[] = ["low", "medium", "high", "ultra"];
      const sizes = levels.map((level) => {
        // The camera never moves: a quality change alone must rebuild every grid, Global Water included.
        setQuality(scene, level, 0); updateSceneWater(scene);
        return { lake: cells(lake), sea: cells(sea), global: cells(global), spectrumSea: cells(spectrumSea) };
      });
      // Surface Resolution × density on the 60 m lake: whole cells of the default Wave Length's size, an even count.
      expect(sizes.map((size) => size.lake)).toEqual(levels.map((level) => Math.ceil(60 * M / cellOf(createDefaultWaterDefinition().waveLength, 64, RENDER_QUALITY_PROFILES[level].water.meshDensity) / 2) * 2));
      expect(sizes.map((size) => size.global)).toEqual(levels.map((level) => 128 * RENDER_QUALITY_PROFILES[level].water.meshDensity));
      // The caps hold at the densest tier: Global Water and large finite volumes stop growing there.
      expect(sizes[3]!.global).toBe(WATER_GLOBAL_CELL_BUDGET);
      expect(sizes.every((size) => size.sea === WATER_FINITE_CELL_BUDGET)).toBe(true);
      expect(sizes.map((size) => size.spectrumSea)).toEqual(levels.map((level) => Math.min(WATER_OCEAN_CELL_BUDGET, Math.round(2 * 96 * RENDER_QUALITY_PROFILES[level].water.meshDensity))));
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("keeps a spectrum Ocean whose cells all fit its budget as the camera moves, grading only one too large for it", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    try {
      // FT_World's Ocean: 40 × 80 m at Medium's 0.75 density fits whole cells within the budget on both axes.
      setQuality(scene, "medium");
      const small = createWaterMesh(scene, "small", normalizeWaterBody({ width: 40 * M, length: 80 * M }, "ocean"), undefined, builtInWaterMaterial(scene));
      const large = createWaterMesh(scene, "large", normalizeWaterBody({ width: 2000 * M, length: 2000 * M, resolution: 96 }, "ocean"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const buffer = small.getVertexBuffer(VertexBuffer.PositionKind)!.getBuffer();
      const xs = rowXs(small), gradedXs = rowXs(large);
      camera.position.set((15) * M, (4) * M, (30) * M); updateSceneWater(scene);
      // The uniform grid is where it was; the graded one moved its dense cells under the camera.
      expect(small.getVertexBuffer(VertexBuffer.PositionKind)!.getBuffer()).toBe(buffer);
      expect(rowXs(small)).toEqual(xs);
      expect(rowXs(large)).not.toEqual(gradedXs);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it.each([["the shader", true, false], ["the CPU", false, false], ["the shader, blending with a Lake on its edge,", true, true]])("recentres an Ocean displaced by %s in its own buffers, as a grid built there", async (_path, gpu, blending) => {
    // Each Ocean has a scene of its own: two in one scene would blend, which builds both grids again.
    const view = async (at: Vector3) => {
      const engine = new NullEngine(), scene = new Scene(engine);
      const camera = new FreeCamera("camera", at.clone(), scene);
      // The whole Ocean stays in view, so the CPU path displaces it at every camera position.
      camera.maxZ = 100000 * M; camera.setTarget(Vector3.Zero());
      setQuality(scene, "medium"); setSceneWaterTime(scene, 2);
      const mesh = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 600 * M, length: 400 * M, resolution: 96 }, "ocean"), undefined,
        gpu ? builtInWaterMaterial(scene) : await customWaterMaterial(scene, false));
      mesh.rotation.set(0.1, 0.6, 0); mesh.scaling.set(1.5, 1, 0.8);
      if (blending) {
        const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 60 * M, length: 60 * M, waveScale: 0.4, resolution: 24 }), undefined, builtInWaterMaterial(scene));
        lake.position.copyFrom(Vector3.TransformCoordinates(new Vector3(300 * M, 0, 20 * M), mesh.computeWorldMatrix(true)));
      }
      updateSceneWater(scene);
      expect(mesh.isVerticesDataPresent("hapticWaterBlend")).toBe(blending);
      return { engine, scene, camera, mesh };
    };
    const moved = await view(new Vector3(0, 4 * M, 0));
    try {
      const kinds = [VertexBuffer.PositionKind, VertexBuffer.NormalKind, VertexBuffer.UVKind, "hapticWaterData", "hapticWaterFlow", "hapticWaterBaseNormal",
        ...(blending ? ["hapticWaterBlend", "hapticWaterBlendColors", "hapticWaterBlendWaves"] : [])];
      const buffers = kinds.map((kind) => moved.mesh.getVertexBuffer(kind)!.getBuffer()), indices = moved.mesh.getIndices();
      const created = [vi.spyOn(moved.engine, "createVertexBuffer"), vi.spyOn(moved.engine, "createDynamicVertexBuffer"), vi.spyOn(moved.engine, "createIndexBuffer")];
      // Over the water, past a corner (where the dense cells stop at the edges), and back across it.
      for (const [x, z] of [[90, -70], [900, 700], [-260, 120]] as const) {
        const before = Array.from(moved.mesh.getVerticesData(VertexBuffer.PositionKind)!);
        moved.camera.position.set(x * M, 4 * M, z * M); moved.camera.setTarget(Vector3.Zero());
        updateSceneWater(moved.scene);
        expect(Array.from(moved.mesh.getVerticesData(VertexBuffer.PositionKind)!)).not.toEqual(before);
        for (const spy of created) expect(spy).not.toHaveBeenCalled();
        kinds.forEach((kind, i) => expect(moved.mesh.getVertexBuffer(kind)!.getBuffer()).toBe(buffers[i]));
        expect(moved.mesh.getIndices()).toBe(indices);
        const fresh = await view(moved.camera.position);
        try {
          for (const kind of kinds) {
            const a = moved.mesh.getVerticesData(kind)!, b = fresh.mesh.getVerticesData(kind)!;
            expect(a.length).toBe(b.length);
            let worst = 0;
            for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
            // A built grid measures its spacing between float32 world points: a hundredth of a millimetre apart at most.
            expect(worst, `${kind} at ${x}, ${z}`).toBeLessThan(kind === "hapticWaterData" ? 0.05 : 1e-6);
          }
          expect(Array.from(moved.mesh.getIndices()!)).toEqual(Array.from(fresh.mesh.getIndices()!));
          const box = moved.mesh.getBoundingInfo().boundingBox, expected = fresh.mesh.getBoundingInfo().boundingBox;
          expect(Vector3.Distance(box.minimumWorld, expected.minimumWorld)).toBeLessThan(1e-1);
          expect(Vector3.Distance(box.maximumWorld, expected.maximumWorld)).toBeLessThan(1e-1);
        } finally { fresh.scene.dispose(); fresh.engine.dispose(); }
      }
    } finally { moved.scene.dispose(); moved.engine.dispose(); vi.restoreAllMocks(); }
  });

  it("leaves an Ocean's grid alone while the camera moves past its edge", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(200 * M, 4 * M, 0), scene);
    try {
      setQuality(scene, "medium");
      const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 300 * M, length: 300 * M, resolution: 96 }, "ocean"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const uploads = [vi.spyOn(ocean, "updateVerticesData"), vi.spyOn(ocean, "setVerticesData"), vi.spyOn(engine, "updateDynamicVertexBuffer")];
      for (let metres = 210; metres <= 400; metres += 10) { camera.position.x = metres * M; updateSceneWater(scene); }
      for (const spy of uploads) expect(spy).not.toHaveBeenCalled();
      // Back over the water the dense cells follow again.
      camera.position.x = 0; updateSceneWater(scene);
      expect(uploads[0]).toHaveBeenCalled();
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });

  it("recentres Global Water as the camera moves by moving a grid offset in the shader and uploading no vertex data", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    try {
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const kinds = [VertexBuffer.PositionKind, VertexBuffer.NormalKind, "hapticWaterData", "hapticWaterFlow", "hapticWaterBaseNormal"];
      const buffers = kinds.map((kind) => global.getVertexBuffer(kind)!.getBuffer());
      const count = global.getTotalVertices(), before = Array.from(global.getVerticesData(VertexBuffer.PositionKind)!), offsetBefore = gridOffset(global);
      const created = [vi.spyOn(engine, "createVertexBuffer"), vi.spyOn(engine, "createDynamicVertexBuffer"), vi.spyOn(engine, "createIndexBuffer")];
      const uploads = [vi.spyOn(global, "updateVerticesData"), vi.spyOn(engine, "updateDynamicVertexBuffer")];
      camera.position.x += (7.3) * M; camera.position.z -= (2.1) * M; updateSceneWater(scene);
      // The dense cells follow the eye with no new GPU buffers and no upload at all: the same grid is moved by the shader.
      for (const spy of [...created, ...uploads]) expect(spy).not.toHaveBeenCalled();
      kinds.forEach((kind, i) => expect(global.getVertexBuffer(kind)!.getBuffer()).toBe(buffers[i]));
      expect(global.getTotalVertices()).toBe(count);
      expect(Array.from(global.getVerticesData(VertexBuffer.PositionKind)!)).toEqual(before);
      // The offset moved by whole dense cells to the one nearest the camera's move.
      const offset = gridOffset(global).subtract(offsetBefore), cell = globalCell("medium");
      expect([offset.x, offset.z]).toEqual([expect.closeTo(Math.round(7.3 * M / cell) * cell, 2), expect.closeTo(Math.round(-2.1 * M / cell) * cell, 2)]);
      const xs = rowXs(global), k = xs.findIndex((value) => value > camera.position.x);
      expect(xs[k]! - xs[k - 1]!).toBeLessThanOrEqual(cell + 1e-2);
      // The recentred grid draws exactly what a grid built at this camera position draws: the same rest points (the
      // uploaded lines plus the offset), the same static shader inputs (to float32 precision of the kilometre-wide outer
      // cells) and the same culling bounds.
      for (const spy of uploads) spy.mockRestore();
      const fresh = createWaterMesh(scene, "fresh", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      const freshOffset = gridOffset(fresh);
      expect([offset.x + offsetBefore.x, offset.z + offsetBefore.z]).toEqual([expect.closeTo(freshOffset.x, 2), expect.closeTo(freshOffset.z, 2)]);
      for (const kind of kinds) {
        const a = global.getVerticesData(kind)!, b = fresh.getVerticesData(kind)!;
        expect(a.length).toBe(b.length);
        let worst = 0;
        for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!) / Math.max(1, Math.abs(b[i]!)));
        expect(worst, kind).toBeLessThan(1e-5);
      }
      const box = global.getBoundingInfo().boundingBox, expected = fresh.getBoundingInfo().boundingBox;
      expect(Vector3.Distance(box.minimumWorld, expected.minimumWorld)).toBeLessThan(1e-1);
      expect(Vector3.Distance(box.maximumWorld, expected.maximumWorld)).toBeLessThan(1e-1);
      // A longer view distance widens the grid: that builds a new one.
      camera.maxZ = 4000 * M; updateSceneWater(scene);
      expect(created[1]).toHaveBeenCalled();
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("moves Global Water's outer grid lines with the camera, never its dense ones, and keeps every gap at least a third as wide", () => {
    // Dense cells of 12 units to 100 either side of the centre: the camera is at most 6 past it.
    for (const [line, remainder, beyond, moved] of [
      // The dense cells and their edge stay.
      [48, 6, 0, 0], [100, 6, 0, 0], [-100, -6, 0, 0],
      // Close to the edge: twice the distance outward, two thirds of it inward.
      [102, 6, 0, 4], [102, -6, 0, -4 / 3], [-102, -6, 0, -4], [-102, 6, 0, 4 / 3],
      // From three quarters of a cell on, the camera's whole move.
      [109, 6, 0, 6], [109, -6, 0, -6], [-109, 6, 0, 6], [5000, -3.5, 0, -3.5],
      // A far row moves whole, its dense columns too; a row 1 past the dense ones moves them by at most 2.
      [48, 6, 1, 2], [0, -6, 1, -2], [48, 6, 3, 6], [-48, -6, 900, -6], [0, 6, 900, 6],
    ] as const) expect(gridFollowShift(line, remainder, 100, beyond), `${line} by ${remainder}, ${beyond} beyond`).toBeCloseTo(moved, 9);
    const right = [0, 12, 88, 100, 100.05, 100.4, 101.4, 103.2, 106.3, 110.8, 150, 9000], lines = [...right.slice(1).reverse().map((x) => -x), ...right];
    for (const beyond of [0, 0.3, 2, 40]) for (let remainder = -6; remainder <= 6; remainder += 0.25) {
      for (let i = 1; i < lines.length; i++) {
        const gap = lines[i]! - lines[i - 1]!;
        const drawn = gap + gridFollowShift(lines[i]!, remainder, 100, beyond) - gridFollowShift(lines[i - 1]!, remainder, 100, beyond);
        expect(drawn, `${lines[i - 1]} to ${lines[i]} by ${remainder}`).toBeGreaterThanOrEqual(gap / 3 - 1e-9);
        expect(drawn).toBeLessThanOrEqual(gap * 3 + 1e-9);
      }
    }
  });
  it("keeps far water on the camera across a recentre, near water on the world, and uploads nothing for either", () => {
    const engine = new NullEngine(), scene = new Scene(engine), cell = globalCell("medium");
    const camera = new FreeCamera("camera", new Vector3(0, 4 * M, 0), scene);
    try {
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const spies = [vi.spyOn(global, "updateVerticesData"), vi.spyOn(engine, "updateDynamicVertexBuffer"), vi.spyOn(engine, "createDynamicVertexBuffer"), vi.spyOn(engine, "updateDynamicIndexBuffer")];
      const lines = global.getVerticesData(VertexBuffer.PositionKind)!, edge = Math.max(...rowXs(global).filter((x, i, xs) => i > 0 && Math.abs(x - xs[i - 1]! - cell) < 0.01));
      const centres: number[] = [];
      // 1 mm either side of where the centre moves a cell on: past half a cell in X, and the other way in Z.
      for (const at of [-0.1, 0.1]) {
        camera.position.x = 10.5 * cell + at; camera.position.z = -4.5 * cell - at;
        updateSceneWater(scene);
        const offset = gridOffset(global);
        centres.push(Math.round(offset.x / cell), Math.round(offset.z / cell));
        let far = 0, dense = 0;
        for (let v = 0; v < lines.length / 3; v++) {
          const x = lines[v * 3]!, z = lines[v * 3 + 2]!, drawn = offset.add(followShift(global, v)).addInPlaceFromFloats(x, 0, z);
          const farX = Math.abs(x) > edge + 0.75 * cell, farZ = Math.abs(z) > edge + 0.75 * cell;
          // Far lines keep their place from the camera itself, whatever cell the centre is on, so no recentre moves them; a far row takes its dense columns along.
          if (farX || farZ) { far++; expect(Math.abs(drawn.x - camera.position.x - x)).toBeLessThan(0.02); }
          if (farZ) expect(Math.abs(drawn.z - camera.position.z - z)).toBeLessThan(0.02);
          // Dense vertices stay on the world's cells.
          if (Math.abs(x) < edge + 0.01 && Math.abs(z) < edge + 0.01) {
            dense++;
            for (const value of [drawn.x, drawn.z]) expect(Math.abs(value / cell - Math.round(value / cell))).toBeLessThan(1e-3);
          }
        }
        // 24 dense cells a side of the 48.
        expect(dense).toBe(25 * 25);
        expect(far).toBeGreaterThan(1000);
      }
      expect(centres).toEqual([10, -4, 11, -5]);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("draws CPU-displaced Global Water where the vertex shader does, for a camera between two cells and a turned, scaled volume", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0, 4 * M, 0), scene);
    try {
      setSceneWaterTime(scene, 1.7);
      const water = createDefaultWaterDefinition(), body = normalizeWaterBody({}, "global");
      const global = createWaterMesh(scene, "global", body, water, builtInWaterMaterial(scene));
      global.position.set(10 * M, 1 * M, -5 * M); global.rotation.y = Math.PI / 3; global.scaling.set(2, 1, 3);
      camera.position.set(7.4 * M, 4 * M, -3.3 * M);
      updateSceneWater(scene);
      const expected = new Map<number, Vector3>();
      let shifted = 0;
      for (let v = 0; v < global.getTotalVertices(); v += 7) {
        const point = gpuVertex(global, water, body, v, 1.7);
        if (Vector3.Distance(point, camera.position) > 300 * M) continue;
        expected.set(v, point);
        if (followShift(global, v).length() > 0.05 * M) shifted++;
      }
      expect(shifted).toBeGreaterThan(20);
      cpuPath(global);
      const positions = global.getVerticesData(VertexBuffer.PositionKind)!, world = global.computeWorldMatrix(true);
      for (const [v, point] of expected) expect(Vector3.Distance(Vector3.TransformCoordinates(Vector3.FromArray(positions, v * 3), world), point), `${v}`).toBeLessThan(0.05);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("leaves the vertices carrying a neighbour's blend data where it was evaluated while the sea's others follow the camera", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0, 10 * M, 0), scene);
    try {
      setQuality(scene, "high");
      const cell = globalCell("high");
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({ waveScale: 0 }, "global"), undefined, builtInWaterMaterial(scene));
      // Across the edge of the dense cells, 24 of them from the camera.
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 10 * M, length: 10 * M, resolution: 16, waveScale: 0 }), undefined, builtInWaterMaterial(scene));
      lake.position.set(24 * cell + 4 * M, 0.2 * M, 24 * cell + 4 * M);
      camera.position.x = 0.45 * cell; camera.position.z = -0.45 * cell;
      updateSceneWater(scene);
      const lines = Array.from(sea.getVerticesData(VertexBuffer.PositionKind)!), blend = Array.from(sea.getVerticesData("hapticWaterBlend")!), indices = sea.getIndices()!;
      const shifts = Array.from({ length: lines.length / 3 }, (_, v) => followShift(sea, v));
      cpuPath(sea);
      const positions = sea.getVerticesData(VertexBuffer.PositionKind)!;
      let still = 0, moved = 0;
      for (let v = 0; v < shifts.length; v++) {
        const shift = shifts[v]!, blends = blend[v * 4 + 2]! < MAX_WATER_BLEND_DISTANCE;
        expect(Math.abs(positions[v * 3]! - lines[v * 3]! - (blends ? 0 : shift.x)), `x of ${v}`).toBeLessThan(0.02);
        expect(Math.abs(positions[v * 3 + 2]! - lines[v * 3 + 2]! - (blends ? 0 : shift.z)), `z of ${v}`).toBeLessThan(0.02);
        if (shift.length() > 0) { if (blends) still++; else moved++; }
      }
      expect(still).toBeGreaterThan(20);
      expect(moved).toBeGreaterThan(1000);
      // No triangle turns over where the two meet.
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
        expect((positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!) - (positions[b + 2]! - positions[a + 2]!) * (positions[c]! - positions[a]!)).toBeGreaterThan(0);
      }
    } finally { scene.dispose(); engine.dispose(); }
  });
  it.each([
    // Surface Resolution, tier, view distance in metres: 48, 96 and 192 cells a side, out to 1200 m and to the shortest extent, 256 m.
    [96, "medium", 1000], [96, "medium", 100], [96, "high", 1000], [96, "high", 100], [128, "ultra", 1000], [128, "ultra", 100],
  ] as const)("turns no triangle over beside a neighbour's still vertices (resolution %i, %s, %i m)", (resolution, level, far) => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0, 10 * M, 0), scene);
    camera.maxZ = far * M;
    try {
      setQuality(scene, level);
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({ waveScale: 0, resolution }, "global"), undefined, builtInWaterMaterial(scene));
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 20 * M, length: 16 * M, resolution: 8 }), undefined, builtInWaterMaterial(scene));
      const river = createWaterMesh(scene, "river", normalizeWaterBody({ width: 20 * M, points: [[0, 0, -8 * M], [0, 0, 8 * M]], widthScales: [1, 1] }, "river"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const lines = sea.getVerticesData(VertexBuffer.PositionKind)!, side = Math.round(Math.sqrt(lines.length / 3)), outer = (side - 1) / 4;
      const line = (k: number) => lines[(side - 1 - outer + k) * 3]!, edge = line(0), gap = line(1) - edge, cell = edge - line(-1);
      const follow = Float64Array.from(meshVertexWaves(sea)!.follow), out = new Float64Array(2);
      const px = new Float64Array(lines.length / 3), pz = new Float64Array(px.length);
      const reach = waterBlendReach(DEFAULT_WATER_BLEND_DISTANCE), farRow = line(Math.ceil(outer * 0.7));
      // The smallest share of its area a triangle keeps, over the share proven for it.
      let least = Infinity, where = "", beside = 0, step = 0;
      // The edge of the neighbour's blend data walks over the first outer lines (line k is k³ first gaps out) in quarters
      // of a line, along X in near rows and in a far one, along Z, and diagonally. The larger grids take every other
      // quarter and the four corners of the camera's cell: each placement rewrites the sea's blend data, which a
      // coverage run on a CI runner takes many times longer over.
      const coarse = level !== "medium";
      const remainders = ([[0.5, 0.5], [0.5, -0.5], [-0.5, 0.5], [-0.5, -0.5], [0.5, 0], [0, -0.5], [-0.2, 0.35]] as const).slice(0, coarse ? 4 : 7);
      for (const [name, towardX, towardZ, atX, atZ] of [["near X", 1, 0, 0, 0], ["far X", 1, 0, 0, farRow], ["far -X", -1, 0, 0, farRow], ["Z", 0, 1, 0, 0], ["diagonal", 1, 1, 0, 0]] as const) {
        for (let k = -0.25; k <= 7; k += coarse ? 0.5 : 0.25) {
          const body = step++ % 2 ? river : lake, other = body === lake ? river : lake;
          // A cell on, the grid recentres and writes its blend data for the neighbours as they are now.
          const x = step % 2 * cell, d = edge + gap * k * Math.abs(k) * Math.abs(k);
          camera.position.x = x;
          body.position.set(x + atX + towardX * (d + reach + 10 * M), 0.2 * M, atZ + towardZ * (d + reach + 8 * M));
          other.position.set(0, 0.2 * M, -1e7);
          updateSceneWater(scene);
          const blend = sea.getVerticesData("hapticWaterBlend")!, indices = sea.getIndices()!;
          follow.set(meshVertexWaves(sea)!.follow);
          for (const [fx, fz] of remainders) {
            follow[0] = fx * cell; follow[1] = fz * cell;
            for (let v = 0; v < px.length; v++) {
              px[v] = lines[v * 3]!; pz[v] = lines[v * 3 + 2]!;
              if (blend[v * 4 + 2]! < MAX_WATER_BLEND_DISTANCE) continue;
              gridFollow(follow, px[v]!, pz[v]!, out);
              px[v]! += out[0]!; pz[v]! += out[1]!;
            }
            for (let t = 0; t < indices.length; t += 3) {
              const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
              const rest = (lines[b * 3]! - lines[a * 3]!) * (lines[c * 3 + 2]! - lines[a * 3 + 2]!) - (lines[b * 3 + 2]! - lines[a * 3 + 2]!) * (lines[c * 3]! - lines[a * 3]!);
              const share = ((px[b]! - px[a]!) * (pz[c]! - pz[a]!) - (pz[b]! - pz[a]!) * (px[c]! - px[a]!)) / rest;
              const still = (blend[a * 4 + 2]! < MAX_WATER_BLEND_DISTANCE ? 1 : 0) + (blend[b * 4 + 2]! < MAX_WATER_BLEND_DISTANCE ? 1 : 0) + (blend[c * 4 + 2]! < MAX_WATER_BLEND_DISTANCE ? 1 : 0);
              if (still % 3 && share !== 1) beside++;
              // Beside a still corner a fifth of the area is left, and as much elsewhere: three fifths of a gap between Z
              // lines that may move a fifth of it by a third of one between X lines. With no such rows in reach, a third by a third.
              const bound = follow[6]! <= follow[7]! ? 1 / 5 : 1 / 9;
              if (share / bound < least) { least = share / bound; where = `${name}, line ${k}, by ${fx}, ${fz} cells`; }
            }
          }
        }
      }
      expect(beside).toBeGreaterThan(1000);
      expect(least, where).toBeGreaterThan(0.99);
    } finally { scene.dispose(); engine.dispose(); }
  }, 120_000);
  it("draws Global Water's far rows without slivers along Z, with the triangles tiling its grid and sharing every edge", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 600 * M, -700 * M), scene);
    camera.maxZ = 10000 * M;
    try {
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      const positions = global.getVerticesData(VertexBuffer.PositionKind)!, indices = global.getIndices()!;
      const side = Math.round(Math.sqrt(positions.length / 3)), at = (i: number) => [positions[i * 3]!, positions[i * 3 + 2]!] as const;
      const [minX, minZ] = at(0), [maxX, maxZ] = at(side * side - 1);
      let area = 0, worst = 0;
      const edges = new Map<string, number>();
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t]!, indices[t + 1]!, indices[t + 2]!].map(at);
        // Every triangle faces up, as the full grid's do.
        const twice = (b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0]);
        expect(twice).toBeGreaterThan(0);
        area += twice / 2;
        // How much longer a triangle runs along Z than across X: the full grid's far cells reach the thousands.
        const xs = [a![0], b![0], c![0]], zs = [a![1], b![1], c![1]];
        worst = Math.max(worst, (Math.max(...zs) - Math.min(...zs)) / (Math.max(...xs) - Math.min(...xs)));
        for (const [p, q] of [[t, t + 1], [t + 1, t + 2], [t + 2, t]]) {
          const key = [indices[p!]!, indices[q!]!].sort((x, y) => x - y).join();
          edges.set(key, (edges.get(key) ?? 0) + 1);
        }
      }
      // The triangles cover the grid's square once, and an edge inside it belongs to two of them: no T-junction can crack.
      expect(area / ((maxX - minX) * (maxZ - minZ))).toBeCloseTo(1, 6);
      for (const [key, uses] of edges) {
        const [p, q] = key.split(",").map((value) => at(Number(value)));
        const border = (p![0] === q![0] && (p![0] === minX || p![0] === maxX)) || (p![1] === q![1] && (p![1] === minZ || p![1] === maxZ));
        expect(uses, key).toBe(border ? 1 : 2);
      }
      expect(worst).toBeLessThanOrEqual(8);
      // Thinning the far columns draws a third fewer triangles than the full grid.
      expect(indices.length / 3).toBeLessThan(2 * (side - 1) * (side - 1) * 0.75);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("picks a recentred Global grid where its water is, as a grid built there is picked", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 4 * M, 0 * M), scene);
    camera.maxZ = 100 * M;
    noBlending(scene);
    try {
      const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      // A turned, scaled and lifted volume moves its offset through its own matrix.
      const turn = (mesh: Mesh) => { mesh.position.set((10) * M, (1) * M, (-5) * M); mesh.rotation.y = Math.PI / 3; mesh.scaling.set(2, 1, 2); return mesh; };
      const turned = turn(createWaterMesh(scene, "turned", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene)));
      updateSceneWater(scene);
      // The camera moves hundreds of cells: the uploaded lines stay where they were, and the shader offset follows the camera.
      camera.position.set((400) * M, (4) * M, 0); updateSceneWater(scene);
      const cell = globalCell("medium");
      expect(Math.abs(gridOffset(global).x - 400 * M)).toBeLessThanOrEqual(cell);
      const fresh = createWaterMesh(scene, "fresh", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      const freshTurned = turn(createWaterMesh(scene, "freshTurned", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene)));
      updateSceneWater(scene);
      for (const [x, z] of [[440.3 * M, -17.7 * M], [300 * M, 120 * M]] as const) {
        const hit = scene.pickWithRay(new Ray(new Vector3(x, 20 * M, z), Vector3.Down()), (candidate) => candidate === turned)!;
        const expected = scene.pickWithRay(new Ray(new Vector3(x, 20 * M, z), Vector3.Down()), (candidate) => candidate === freshTurned)!;
        expect(hit.hit, `turned ${x}, ${z}`).toBe(true);
        expect(hit.pickedPoint!.asArray()).toEqual([expect.closeTo(x, 1), expect.closeTo(1 * M, 1), expect.closeTo(z, 1)]);
        expect(hit.pickedPoint!.asArray()).toEqual(expected.pickedPoint!.asArray().map((value) => expect.closeTo(value, 1)));
      }
      const down = (x: number, z: number, mesh: Mesh) => scene.pickWithRay(new Ray(new Vector3(x, 20 * M, z), Vector3.Down()), (candidate) => candidate === mesh)!;
      // Far from the mesh origin and from the grid's centre alike: the rest plane under the ray, as a fresh grid gives it.
      for (const [x, z] of [[440.3 * M, -17.7 * M], [400 * M, 0], [150 * M, 200 * M]] as const) {
        const hit = down(x, z, global), expected = down(x, z, fresh);
        expect(hit.hit, `${x}, ${z}`).toBe(true);
        expect(hit.pickedMesh).toBe(global);
        expect(hit.pickedPoint!.asArray()).toEqual([expect.closeTo(x, 1), expect.closeTo(0, 1), expect.closeTo(z, 1)]);
        expect(hit.pickedPoint!.asArray()).toEqual(expected.pickedPoint!.asArray().map((value) => expect.closeTo(value, 1)));
        expect(hit.distance).toBeCloseTo(20 * M, 1);
      }

      // The grid spans 256 m around the camera: the origin is past it, though the uploaded lines still cover it.
      expect(down(0, 0, global).hit).toBe(false);
      expect(down(0, 0, fresh).hit).toBe(false);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("pauses CPU vertex work for surfaces out of view and resumes it in the frame they come back", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 5 * M, -20 * M), scene);
    camera.setTarget(Vector3.Zero());
    try {
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 10 * M, length: 10 * M, waveScale: 1, resolution: 8 }), undefined, builtInWaterMaterial(scene));
      cpuPath(lake);
      setSceneWaterTime(scene, 2); updateSceneWater(scene);
      camera.setTarget(new Vector3(0 * M, 5 * M, -60 * M));
      // Nothing draws it in this headless scene, and the camera looks away: the next steps skip its vertices.
      updateSceneWater(scene);
      const uploads = vi.spyOn(lake, "updateVerticesData");
      setSceneWaterTime(scene, 3); updateSceneWater(scene);
      expect(uploads).not.toHaveBeenCalled();
      camera.setTarget(Vector3.Zero());
      updateSceneWater(scene);
      expect(uploads).toHaveBeenCalled();
      expect(lake.getVerticesData("hapticWaterData")![centreVertex(lake) * 4 + 3]).toBe(3);
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("gives back a disabled body's terrain and contact textures after a while and rebuilds them when it returns", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 5 * M, -20 * M), scene);
    camera.setTarget(Vector3.Zero());
    let clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      createLandscapeMesh(scene, "land", { width: 40 * M, depth: 40 * M, subdivisions: 4, heights: new Float32Array(25).fill(-4 * M) });
      MeshBuilder.CreateBox("post", { width: 1 * M, height: 4 * M, depth: 1 * M }, scene);
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 10 * M, length: 10 * M }), undefined, builtInWaterMaterial(scene));
      const plugin = nodesOf(lake);
      updateSceneWater(scene);
      expect([plugin.field!.texture, plugin.contacts!.texture]).not.toContain(null);
      lake.setEnabled(false);
      updateSceneWater(scene);
      clock += 1000; updateSceneWater(scene);
      // A brief toggle keeps them.
      expect([plugin.field!.texture, plugin.contacts!.texture]).not.toContain(null);
      clock += 1500; updateSceneWater(scene);
      expect([plugin.field!.texture, plugin.contacts!.texture]).toEqual([null, null]);
      lake.setEnabled(true);
      clock += 16; updateSceneWater(scene);
      expect([plugin.field!.texture, plugin.contacts!.texture]).not.toContain(null);
      // Many bodies returning in one frame (a streamed-in section) rebuild a few at a time, the rest in later frames.
      noBlending(scene);
      const more = [0, 1, 2, 3].map((i) => createWaterMesh(scene, `pond ${i}`, normalizeWaterBody({ width: 4 * M, length: 4 * M }), undefined, builtInWaterMaterial(scene)));
      more.forEach((mesh, i) => mesh.position.set((-12 + i * 6) * M, 0, 8 * M));
      const all = [lake, ...more], plugins = all.map(nodesOf);
      clock += 16; updateSceneWater(scene);
      for (const mesh of all) mesh.setEnabled(false);
      clock += 16; updateSceneWater(scene);
      clock += 2500; updateSceneWater(scene);
      expect(plugins.every((p) => p.field!.texture === null)).toBe(true);
      for (const mesh of all) mesh.setEnabled(true);
      const restored = () => plugins.filter((p) => p.field!.texture !== null).length;
      clock += 16; updateSceneWater(scene);
      expect(restored()).toBe(WATER_RESTORES_PER_FRAME);
      for (let frame = 0; frame < 3; frame++) { clock += 16; updateSceneWater(scene); }
      expect(restored()).toBe(all.length);
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("fills a curved, widening river inside its query footprint and reshapes it live", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const water = { ...createDefaultWaterDefinition(), waveHeight: 0 * M, swellHeight: 0 * M };
    const body = normalizeWaterBody({ width: 3 * M, points: [[0, 0, 0], [0, 0, 20 * M], [20 * M, -1 * M, 20 * M]], widthScales: [1, 1, 3] }, "river");
    try {
      const mesh = createWaterMesh(scene, "river", body, water, builtInWaterMaterial(scene));
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      for (let i = 0; i < positions.length; i += 3) {
        const sample = sampleWaterSurface(water, body, { x: positions[i]!, y: positions[i + 1]! - 1 * M, z: positions[i + 2]! }, 0);
        expect(sample.found).toBe(true);
        expect(sample.height).toBeCloseTo(positions[i + 1]!, 1);
      }
      const box = mesh.getBoundingInfo().boundingBox;
      // The downstream end is three times as wide and capped with a half-disc.
      expect(box.maximum.x).toBeCloseTo(24.5 * M, -1);
      expect(box.maximum.z).toBeCloseTo(24.5 * M, -1);
      expect(updateWaterMeshBody(mesh, { ...body, points: [[0, 0, 0], [0, 0, 40 * M]] })).toBe(true);
      expect(waterMeshBody(mesh)?.points).toEqual([[0, 0, 0], [0, 0, 40 * M]]);
      expect(mesh.getBoundingInfo().boundingBox.maximum.z).toBeCloseTo(41.5 * M, -1);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("blends overlapping lakes into one owned surface with the shared kernel's rest height, and stops when blending is off", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
    try {
      const a = createWaterMesh(scene, "a", normalizeWaterBody({ width: 24 * M, length: 24 * M, waveScale: 0.3, resolution: 24 }), undefined, builtInWaterMaterial(scene));
      const b = createWaterMesh(scene, "b", normalizeWaterBody({ width: 24 * M, length: 24 * M, waveScale: 0.9, resolution: 24 }), undefined, builtInWaterMaterial(scene));
      const far = createWaterMesh(scene, "far", normalizeWaterBody({ width: 10 * M, length: 10 * M, resolution: 8 }), undefined, builtInWaterMaterial(scene));
      b.position.set((16) * M, (0.5) * M, 0); far.position.set((200) * M, 0, 0);
      updateSceneWater(scene);
      expect([a, b, far].map((mesh) => mesh.isVerticesDataPresent("hapticWaterBlend"))).toEqual([true, true, false]);
      // Each vertex carries the shared kernel's blended surface: rest height, union shoreline and ownership.
      const bodies = [a, b].map((mesh) => ({ definition: createDefaultWaterDefinition(), body: waterMeshBody(mesh)! as WaterBodyProperties, transform: {
        position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
      } }));
      const index = new WaterBlendIndex();
      index.update(bodies, DEFAULT_WATER_BLEND_DISTANCE);
      const sample = createWaterBlendSample();
      let owned = 0, seam = 0;
      for (const [self, mesh] of [a, b].entries()) {
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, data = mesh.getVerticesData("hapticWaterData")!, blend = mesh.getVerticesData("hapticWaterBlend")!;
        const world = mesh.computeWorldMatrix(true);
        for (let v = 0; v < positions.length / 3; v++) {
          const point = Vector3.TransformCoordinates(Vector3.FromArray(positions, v * 3), world);
          // No water of this body here: the fragment discards (outside the union or not owned).
          if (!evaluateWaterBlend(index, self, point.x, point.y, point.z, sample)) { expect(Math.min(data[v * 4 + 1]!, blend[v * 4 + 2]!)).toBeLessThan(0); continue; }
          expect(point.y).toBeCloseTo(sample.restHeight, 2);
          // The union shoreline (only its sign matters past it, where the fragment discards).
          expect(Math.max(data[v * 4 + 1]!, 0)).toBeCloseTo(Math.max(sample.union, 0), 2);
          expect(blend[v * 4]! * waterMeshBody(mesh)!.waveScale).toBeCloseTo(sample.heightScale * waterMeshBody(mesh)!.waveScale, 5);
          // The margin is stored in metres (`blendNormals`): the same owner, the same sign.
          expect(Math.sign(blend[v * 4 + 2]!)).toBe(Math.sign(sample.margin));
          if (sample.margin >= 0) owned++;
          if (point.x > 6 * M && point.x < 10 * M) seam++;
        }
      }
      // Both lakes reach into the 8 m overlap, and the seam region is covered.
      expect(seam).toBeGreaterThan(4);
      expect(owned).toBeGreaterThan(0);
      updateSceneRenderingSettings(scene, { water: { blendDistance: 0 * M, style: "overcast", styleWaves: true } }); updateSceneWater(scene);
      expect([a, b].map((mesh) => mesh.isVerticesDataPresent("hapticWaterBlend"))).toEqual([false, false]);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("mixes a lake's colours toward each differently coloured neighbour where that one meets it", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
    try {
      const own = createDefaultWaterDefinition(), red = { ...own, shallowColor: [1, 0.2, 0.2] as [number, number, number] };
      const blue = { ...own, shallowColor: [0.1, 0.2, 1] as [number, number, number] };
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 24 * M, length: 24 * M, resolution: 24 }), own, builtInWaterMaterial(scene));
      const east = createWaterMesh(scene, "east", normalizeWaterBody({ width: 24 * M, length: 24 * M, resolution: 24 }), red, builtInWaterMaterial(scene));
      const west = createWaterMesh(scene, "west", normalizeWaterBody({ width: 24 * M, length: 24 * M, resolution: 24 }), blue, builtInWaterMaterial(scene));
      east.position.set((18) * M, 0, 0); west.position.set((-18) * M, 0, 0);
      updateSceneWater(scene);
      const partners = nodesOf(lake).partners.map((partner) => partner?.shallowColor[0] ?? null);
      const slotOf = (color: number) => partners.indexOf(color);
      expect([slotOf(1), slotOf(0.1)].every((slot) => slot >= 0)).toBe(true);
      // Per vertex: partner 0's share in hapticWaterBlend.w, partners 1 and 2's in hapticWaterBlendColors.
      const positions = lake.getVerticesData(VertexBuffer.PositionKind)!, blend = lake.getVerticesData("hapticWaterBlend")!;
      const colors = lake.getVerticesData("hapticWaterBlendColors")!;
      const share = (v: number, slot: number) => slot === 0 ? blend[v * 4 + 3]! : colors[v * 2 + slot - 1]!;
      let eastSide = 0, westSide = 0;
      for (let v = 0; v < positions.length / 3; v++) {
        const x = positions[v * 3]!, z = positions[v * 3 + 2]!;
        if (Math.abs(z) > 2 * M) continue;
        // Toward the red lake only the red share rises, toward the blue lake only the blue one.
        if (x > 7 * M && x < 11 * M) { eastSide++; expect(share(v, slotOf(1))).toBeGreaterThan(0.1); expect(share(v, slotOf(0.1))).toBe(0); }
        if (x < -7 * M && x > -11 * M) { westSide++;
 expect(share(v, slotOf(0.1))).toBeGreaterThan(0.1); expect(share(v, slotOf(1))).toBe(0); }
      }
      expect(Math.min(eastSide, westSide)).toBeGreaterThan(0);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("keeps Global Water's blend data on the world as its grid recentres under a moving camera", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 10 * M, -30 * M), scene);
    try {
      // A grid fine enough that several of its vertices fall inside the lake.
      updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { meshDensity: 0.75 } }) });
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({ resolution: 48 }, "global"), undefined, builtInWaterMaterial(scene));
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 20 * M, length: 20 * M, resolution: 16 }), undefined, builtInWaterMaterial(scene));
      lake.position.y = (0.2) * M;
      updateSceneWater(scene);
      const definition = createDefaultWaterDefinition(), index = new WaterBlendIndex(), sample = createWaterBlendSample();
      index.update([sea, lake].map((mesh) => ({ definition, body: waterMeshBody(mesh)! as WaterBodyProperties, transform: {
        position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
      } })), DEFAULT_WATER_BLEND_DISTANCE);
      const check = () => {
        const positions = sea.getVerticesData(VertexBuffer.PositionKind)!, blend = sea.getVerticesData("hapticWaterBlend")!, offset = gridOffset(sea);
        let inside = 0;
        for (let v = 0; v < positions.length / 3; v++) {
          const x = positions[v * 3]! + offset.x, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]! + offset.z;
          expect(evaluateWaterBlend(index, 0, x, 0, z, sample)).toBe(true);
          expect(y).toBeCloseTo(sample.restHeight, 4);
          // The margin is stored in metres (`blendNormals`): the same owner, the same sign.
          expect(Math.sign(blend[v * 4 + 2]!)).toBe(Math.sign(sample.margin));
          if (sample.margin < 0) inside++;
        }
        return inside;
      };
      // The lake owns its middle, wherever the ocean's grid lines fall.
      expect(check()).toBeGreaterThan(4);
      camera.position.x += (7.3) * M; camera.position.z += (3.1) * M;
      updateSceneWater(scene);
      expect(check()).toBeGreaterThan(4);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("recentres a blending Global grid by rewriting only the rows near its neighbours, in place", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 10 * M, -30 * M), scene);
    // Babylon's default far plane in metres, as the grid was sized at metre scale.
    camera.maxZ = 10_000 * M;
    try {
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({ resolution: 48 }, "global"), undefined, builtInWaterMaterial(scene));
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 20 * M, length: 20 * M, resolution: 16 }), undefined, builtInWaterMaterial(scene));
      lake.position.y = (0.2) * M;
      updateSceneWater(scene);
      const count = sea.getTotalVertices();
      const meshUploads = vi.spyOn(sea, "updateVerticesData"), rangeUploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
      camera.position.x += (7.3) * M; camera.position.z += (3.1) * M;
      updateSceneWater(scene);
      // The moved grid is the shader's offset: nothing is uploaded whole, and every attribute (the lifted positions
      // included) only over the rows near the lake.
      expect(meshUploads).not.toHaveBeenCalled();
      const partial = rangeUploads.mock.calls.filter(([, , offset]) => offset !== undefined);
      expect(partial.length).toBe(8);
      for (const [, data] of partial) expect((data as Float32Array).length).toBeLessThan(count);
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  it("keeps Global Water's triangles within a cell of every vertex inside a far neighbour, as its vertex cull assumes, as the grid recentres", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 10 * M, -30 * M), scene);
    try {
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({ resolution: 48 }, "global"), undefined, builtInWaterMaterial(scene));
      // Past the dense cells, across far rows (about 190 and 440 m out) that are hundreds of metres apart.
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 320 * M, length: 360 * M, resolution: 16 }), undefined, builtInWaterMaterial(scene));
      lake.position.set((25) * M, (0.2) * M, (320) * M);
      const inside = () => {
        updateSceneWater(scene);
        const positions = sea.getVerticesData(VertexBuffer.PositionKind)!, indices = sea.getIndices()!;
        const blend = sea.getVerticesData("hapticWaterBlend")!, data = sea.getVerticesData("hapticWaterData")!;
        let checked = 0;
        for (let t = 0; t < indices.length; t += 3) {
          const corners = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
          for (const v of corners) {
            // A vertex the sea does not own: the cull drops it, and every triangle it belongs to, from about two of
            // its grid spacings inside the lake, trusting the triangle's other corners to be at most a cell away.
            if (blend[v * 4 + 2]! >= 0) continue;
            checked++;
            for (const w of corners) {
              const reach = Math.hypot(positions[w * 3]! - positions[v * 3]!, positions[w * 3 + 2]! - positions[v * 3 + 2]!);
              expect(reach).toBeLessThanOrEqual(Math.SQRT2 * data[v * 4]! * 1.001);
            }
          }
        }
        return checked;
      };
      expect(inside()).toBeGreaterThan(0);
      // What every pass drawing the sea keeps per SubMesh: its defines, processed once.
      const subMesh = sea.subMeshes[0]!, buffer = sea.geometry!.getIndexBuffer();
      const defines = new MaterialDefines();
      defines.markAsProcessed();
      subMesh.materialDefines = defines;
      const first = sea.getIndices()!;
      const created = vi.spyOn(engine, "createIndexBuffer"), uploads = vi.spyOn(engine, "updateDynamicIndexBuffer");
      // A short move keeps the lake on the same grid lines: the index buffer stays as it is.
      camera.position.x += (7.3) * M; camera.position.z += (3.1) * M;
      expect(inside()).toBeGreaterThan(0);
      expect(sea.getIndices()).toBe(first);
      // A long one brings other lines into its reach: they are kept whole, once.
      camera.position.x += (37.3) * M; camera.position.z += (150.1) * M;
      expect(inside()).toBeGreaterThan(0);
      const second = sea.getIndices()!;
      expect(second).not.toBe(first);
      updateSceneWater(scene);
      expect(sea.getIndices()).toBe(second);
      // Further on, other lines again, and another number of triangles.
      camera.position.z += (150) * M;
      expect(inside()).toBeGreaterThan(0);
      const indices = sea.getIndices()!;
      expect(indices.length).not.toBe(second.length);
      // Each rebuild rewrote the same buffer, drawn by the same SubMesh over the new count, whose defines nothing staled
      // (the break: `setIndices` made a SubMesh and marked its attributes dirty, so every pass processed its defines and
      // asked for its Effect again).
      expect(sea.subMeshes).toEqual([subMesh]);
      expect(subMesh.materialDefines).toBe(defines);
      expect(defines.isDirty).toBe(false);
      expect([subMesh.indexStart, subMesh.indexCount, subMesh.verticesStart, subMesh.verticesCount]).toEqual([0, indices.length, 0, sea.getTotalVertices()]);
      expect(subMesh.IsGlobal).toBe(true);
      expect(created).not.toHaveBeenCalled();
      expect(sea.geometry!.getIndexBuffer()).toBe(buffer);
      expect(uploads).toHaveBeenCalledTimes(2);
      expect(uploads.mock.calls[1]![0]).toBe(buffer);
      expect(Array.from(uploads.mock.calls[1]![1])).toEqual(Array.from(indices));
      // The triangles are those the same sea and lake, built with the camera already here, draw.
      const other = new Scene(engine);
      new FreeCamera("camera", camera.position.clone(), other);
      const fresh = createWaterMesh(other, "sea", normalizeWaterBody({ resolution: 48 }, "global"), undefined, builtInWaterMaterial(other));
      const freshLake = createWaterMesh(other, "lake", normalizeWaterBody({ width: 320 * M, length: 360 * M, resolution: 16 }), undefined, builtInWaterMaterial(other));
      freshLake.position.set((25) * M, (0.2) * M, (320) * M);
      updateSceneWater(other);
      expect(Array.from(sea.getIndices()!)).toEqual(Array.from(fresh.getIndices()!));
      other.dispose();
    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  /**
   * Checks a blending surface as the GPU path's blend vertex cull reads it (a vertex this far inside water the surface
   * never draws drops every triangle it belongs to): no triangle with a vertex in water the surface draws has such a vertex.
   * Returns the owning triangles and the world X/Z, margin and spacing of each vertex.
   */
  function owningTrianglesKept(mesh: Mesh) {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, indices = mesh.getIndices()!, offset = gridOffset(mesh);
    const blend = mesh.getVerticesData("hapticWaterBlend")!, data = mesh.getVerticesData("hapticWaterData")!;
    const at = (v: number) => [positions[v * 3]! + offset.x + mesh.position.x, positions[v * 3 + 2]! + offset.z + mesh.position.z] as const;
    const cullable = (v: number) => Math.min(data[v * 4 + 1]!, blend[v * 4 + 2]!) < -(2 * data[v * 4]! + 1 * M);
    let owning = 0;
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
      // The Water Cut keeps a fragment inside the (union) bank and the surface's share: min(bank, margin) >= 0.
      if (!corners.some((v) => Math.min(data[v * 4 + 1]!, blend[v * 4 + 2]!) >= 0)) continue;
      owning++;
      for (const v of corners) expect(cullable(v), `${mesh.name} ${at(v)} margin ${blend[v * 4 + 2]} spacing ${data[v * 4]}`).toBe(false);
    }
    return { owning, count: positions.length / 3, at, margin: (v: number) => blend[v * 4 + 2]! };
  }
  it("keeps an Ocean's coarse far corner, and Global Water around it, drawn where each owns the water", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 300 * M, 200 * M), scene);
    camera.maxZ = 1000 * M;
    camera.setTarget(new Vector3(-40 * M, 0 * M, 620 * M));
    try {
      // Low with Water Mesh Density 0.75: Global Water then has vertices within 40 m inside the Ocean's corner (at
      // Low's own 0.5 its far rows there are about 150 m apart).
      const low = qualityPresetPatch("low");
      updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ ...low, water: { ...low.water, meshDensity: 0.75 } }) });
      const sea = createWaterMesh(scene, "sea", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(scene));
      // Graded around the camera, so the far corner's cells are about twelve metres.
      const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 260 * M, length: 160 * M }, "ocean"), undefined, builtInWaterMaterial(scene));
      ocean.position.set((-40) * M, 0, (620) * M);
      updateSceneWater(scene);
      const corner = (x: number, z: number) => Math.hypot(x + 170 * M, z - 700 * M);
      // The Ocean's corner is convex: its vertex just outside it reaches the seam only across a cell's diagonal, a few
      // metres away, and its margin says so.
      const outer = owningTrianglesKept(ocean);
      let convex = 0;
      for (let v = 0; v < outer.count; v++) {
        const [x, z] = outer.at(v);
        if (x > -170 * M || z < 700 * M || corner(x, z) > 12 * M) continue;
        convex++;
        expect(outer.margin(v), `${x},${z}`).toBeGreaterThan(-corner(x, z) - 2 * M);
      }
      // For Global Water the same corner is concave: its vertices just inside the Ocean's corner are its own nearest
      // unowned water, a few metres from the seam, and keep owning triangles beside them.
      const inner = owningTrianglesKept(sea);
      let concave = 0;
      for (let v = 0; v < inner.count; v++) {
        const [x, z] = inner.at(v);
        if (x < -170 * M || z > 700 * M || corner(x, z) > 40 * M) continue;
        concave++;
        expect(inner.margin(v), `${x},${z}`).toBeGreaterThan(-corner(x, z) - 2 * M);
      }
      expect([outer.owning > 0, inner.owning > 0, convex > 0, concave > 0]).toEqual([true, true, true, true]);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("keeps a river that runs into an Ocean, and the Ocean, drawn where each owns the water", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0 * M, 120 * M, -60 * M), scene);
    camera.setTarget(new Vector3(0 * M, 0 * M, 60 * M));
    try {
      setQuality(scene, "low");
      const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 120 * M, length: 80 * M }, "ocean"), undefined, builtInWaterMaterial(scene));
      ocean.position.set(0, 0, (80) * M);
      // The river's rows cross the Ocean's south edge at a slant, so its cells meet the seam corner-first.
      const river = createWaterMesh(scene, "river", normalizeWaterBody({ width: 8 * M, points: [[-30 * M, 0, -30 * M], [-10 * M, 0, 0], [5 * M, 0, 25 * M], [10 * M, 0, 50 * M]] }, "river"),
        undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene);
      expect(owningTrianglesKept(river).owning).toBeGreaterThan(0);
      expect(owningTrianglesKept(ocean).owning).toBeGreaterThan(0);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("keeps a moving body's neighbours on their last blend data between refreshes, and lands the final pose", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
    let clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const a = createWaterMesh(scene, "a", normalizeWaterBody({ width: 24 * M, length: 24 * M, resolution: 16 }), undefined, builtInWaterMaterial(scene));
      const b = createWaterMesh(scene, "b", normalizeWaterBody({ width: 24 * M, length: 24 * M, resolution: 16 }), undefined, builtInWaterMaterial(scene));
      b.position.set((18) * M, (0.1) * M, 0);
      updateSceneWater(scene);
      const refreshes = vi.spyOn(a, "updateVerticesData");
      const blendUploads = () => refreshes.mock.calls.filter(([kind]) => kind === "hapticWaterBlend").length;
      // Dragged every frame for half a second at 60 frames per second: a few refreshes, not thirty.
      for (let frame = 0; frame < 30; frame++) { clock += 1000 / 60; b.position.x -= (0.02) * M; updateSceneWater(scene); }
      expect(blendUploads()).toBeGreaterThan(0);
      expect(blendUploads()).toBeLessThanOrEqual(Math.ceil(500 / WATER_BLEND_REFRESH_MS));
      // Once it stops, the next refresh lands on the final pose: the same data a fresh pass computes.
      const settled = blendUploads();
      for (let frame = 0; frame < 20; frame++) { clock += 1000 / 60; updateSceneWater(scene); }
      expect(blendUploads()).toBe(settled + 1);
      const current = Array.from(a.getVerticesData("hapticWaterBlend")!);
      updateWaterMeshBody(a, waterMeshBody(a)!);
      updateSceneWater(scene);
      const fresh = a.getVerticesData("hapticWaterBlend")!;
      expect(current.every((value, i) => Math.abs(value - fresh[i]!) < 1e-3)).toBe(true);

    } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
  });
  describe("budgeted blend refresh", () => {
    const KINDS = [VertexBuffer.PositionKind, VertexBuffer.NormalKind, "hapticWaterData", "hapticWaterFlow", "hapticWaterBaseNormal", "hapticWaterBlend"];
    const attributes = (mesh: Mesh) => KINDS.map((kind) => Array.from(mesh.getVerticesData(kind)!));
    const near = (actual: number[][], expected: number[][]) =>
      // Within 1e-5 m: float32 holds a position some metres out to about 1e-4 cm.
      actual.every((values, k) => values.length === expected[k]!.length && values.every((value, i) => Math.abs(value - expected[k]![i]!) < 1e-3));
    const lakeBody = () => normalizeWaterBody({ width: 30 * M, length: 30 * M, resolution: 24 });
    /** Both lakes' attributes after a synchronous first pass with the second lake at `pose`. */
    const fresh = (pose: Vector3, rotationX = 0) => {
      const engine = new NullEngine(), scene = new Scene(engine);
      new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
      try {
        const a = createWaterMesh(scene, "a", lakeBody(), undefined, builtInWaterMaterial(scene)), b = createWaterMesh(scene, "b", lakeBody(), undefined, builtInWaterMaterial(scene));
        b.position.copyFrom(pose); b.rotation.x = rotationX;
        updateSceneWater(scene);
        return [attributes(a), attributes(b)];
      } finally { scene.dispose(); engine.dispose(); }
    };
    /** Every call advances the clock, so each chunk of the refresh has a measurable cost and the frame budget is reached. */
    const setup = () => {
      const engine = new NullEngine(), scene = new Scene(engine);
      new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
      const clock = { now: 1000 };
      vi.spyOn(performance, "now").mockImplementation(() => (clock.now += 0.5));
      const a = createWaterMesh(scene, "a", lakeBody(), undefined, builtInWaterMaterial(scene)), b = createWaterMesh(scene, "b", lakeBody(), undefined, builtInWaterMaterial(scene));
      b.position.set((20) * M, (0.1) * M, 0);
      updateSceneWater(scene);
      const blendUploads = vi.spyOn(a, "updateVerticesData");
      const frame = () => { clock.now += 4; updateSceneWater(scene); };
      const landed = () => blendUploads.mock.calls.filter(([kind]) => kind === "hapticWaterBlend").length;
      return { engine, scene, a, b, clock, frame, landed };
    };

    it("keeps a moved body's previous blend data while its refresh runs over frames, then swaps in the data of the new pose", () => {
      const { engine, scene, a, b, clock, frame, landed } = setup();
      try {
        const before = attributes(a);
        clock.now += WATER_BLEND_REFRESH_MS + 100;
        b.position.x -= (3) * M;
        let frames = 0;
        while (landed() === 0 && frames < 40) {
          frame(); frames++;
          // Nothing of the new data is visible (nor uploaded) until all of it is there.
          if (landed() === 0) expect(attributes(a)).toEqual(before);
        }
        expect(frames).toBeGreaterThan(1);
        expect(frames).toBeLessThan(40);
        expect(landed()).toBe(1);
        const [expectedA, expectedB] = fresh(b.position);
        // The neighbour keeps its grid, so the swapped-in data are exactly a fresh build's.
        expect(attributes(a)).toEqual(expectedA);
        for (let i = 0; i < 20; i++) frame();
        expect(near(attributes(b), expectedB!)).toBe(true);
        expect(landed()).toBe(1);
      } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
    });

    it("lands the latest pose when the body moves again before a refresh is complete", () => {
      const { engine, scene, a, b, clock, frame, landed } = setup();
      try {
        clock.now += WATER_BLEND_REFRESH_MS + 100;
        b.position.x -= (3) * M;
        frame();
        expect(landed()).toBe(0);
        b.position.x -= (2) * M; b.position.z += (1) * M;
        for (let i = 0; i < 6; i++) frame();
        // The running refresh finishes, then a second one catches up with the final pose.
        clock.now += WATER_BLEND_REFRESH_MS + 100;
        for (let i = 0; i < 40; i++) frame();
        expect(landed()).toBe(2);
        const [expectedA, expectedB] = fresh(b.position);
        expect(attributes(a)).toEqual(expectedA);
        expect(near(attributes(b), expectedB!)).toBe(true);
      } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
    });

    it("still builds the first blend and a rotated body's blend within one frame", () => {
      const { engine, scene, a, b, clock, frame } = setup();
      try {
        // The first blend of both lakes happened in the first frame of `setup`.
        expect(Math.max(...a.getVerticesData("hapticWaterBlend")!)).toBeGreaterThan(0);
        expect(a.getVerticesData("hapticWaterBlend")!.some((value, i) => i % 4 === 2 && value < 0)).toBe(true);
        clock.now += WATER_BLEND_REFRESH_MS + 100;
        b.rotation.x = 0.1;
        frame();
        expect(near(attributes(b), fresh(b.position, 0.1)[1]!)).toBe(true);
      } finally { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
    });

    it("widens a River's rows for the neighbours it has now, as one arrives, moves and leaves", () => {
      // The break: a River kept its grid while its reach stayed the same, though its rows widen where its neighbours are.
      const riverBody = () => normalizeWaterBody({ width: 6 * M, points: [[0, 0, 0], [0, 0, 20 * M], [0, 0, 40 * M], [0, 0, 60 * M], [0, 0, 80 * M]], resolution: 24 }, "river");
      const world = () => {
        const engine = new NullEngine(), scene = new Scene(engine);
        new FreeCamera("camera", new Vector3(0, 30 * M, -40 * M), scene);
        const river = createWaterMesh(scene, "river", riverBody(), undefined, builtInWaterMaterial(scene));
        const lake = (name: string, z: number) => {
          const mesh = createWaterMesh(scene, name, normalizeWaterBody({ width: 10 * M, length: 10 * M, resolution: 24 }), undefined, builtInWaterMaterial(scene));
          mesh.position.set(6 * M, 0, z * M);
          return mesh;
        };
        lake("first", 0);
        return { scene, river, lake, end: () => { scene.dispose(); engine.dispose(); } };
      };
      const grid = (mesh: Mesh) => Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
      /** The River's grid built at once with its second lake at `z`, or without one. */
      const built = (z?: number) => {
        const { scene, river, lake, end } = world();
        if (z !== undefined) lake("second", z);
        updateSceneWater(scene);
        const positions = grid(river);
        end();
        return positions;
      };
      const [alone, middle, far] = [built(), built(40), built(80)];
      expect(middle).not.toEqual(alone);
      expect(far).not.toEqual(middle);
      const { scene, river, lake, end } = world();
      const clock = { now: 1000 };
      vi.spyOn(performance, "now").mockImplementation(() => (clock.now += 0.5));
      const settle = () => { clock.now += WATER_BLEND_REFRESH_MS + 100; for (let i = 0; i < 40; i++) { clock.now += 4; updateSceneWater(scene); } };
      try {
        settle();
        expect(grid(river)).toEqual(alone);
        const second = lake("second", 40);
        settle();
        expect(grid(river)).toEqual(middle);
        second.position.z = 80 * M;
        settle();
        expect(grid(river)).toEqual(far);
        second.setEnabled(false);
        settle();
        expect(grid(river)).toEqual(alone);
      } finally { end(); vi.restoreAllMocks(); }
    });

    it("refreshes a Global grid's rows near a moved lake over frames and lands what a fresh build computes", () => {
      const engine = new NullEngine(), scene = new Scene(engine);
      new FreeCamera("camera", new Vector3(0 * M, 10 * M, -30 * M), scene);
      const clock = { now: 1000 };
      vi.spyOn(performance, "now").mockImplementation(() => (clock.now += 0.5));
      const build = (lakeX: number) => {
        const s = lakeX === 20 * M ? scene : new Scene(new NullEngine());
        if (s !== scene) new FreeCamera("camera", new Vector3(0 * M, 10 * M, -30 * M), s);
        const sea = createWaterMesh(s, "sea", normalizeWaterBody({ resolution: 96 }, "global"), undefined, builtInWaterMaterial(s));
        const lake = createWaterMesh(s, "lake", normalizeWaterBody({ width: 20 * M, length: 20 * M, resolution: 16 }), undefined, builtInWaterMaterial(s));
        lake.position.set(lakeX, (0.2) * M, 0);
        return { s, sea, lake };
      };
      let other: Scene | null = null;
      try {
        const { sea, lake } = build(20 * M);
        updateSceneWater(scene);
        const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
        const rows = () => uploads.mock.calls.filter(([, , offset]) => offset !== undefined);
        const before = attributes(sea);
        clock.now += WATER_BLEND_REFRESH_MS + 100;
        lake.position.x = (12) * M;
        let frames = 0;
        while (rows().length === 0 && frames < 60) {
          clock.now += 4; updateSceneWater(scene); frames++;
          if (rows().length === 0) expect(attributes(sea)).toEqual(before);
        }
        expect(frames).toBeGreaterThan(1);
        expect(frames).toBeLessThan(60);
        const partial = rows();
        expect(partial.length).toBe(8);
        for (const [, data] of partial) expect((data as Float32Array).length).toBeLessThan(sea.getTotalVertices());
        const fresh = build(12 * M);
        other = fresh.s;
        updateSceneWater(other);
        // Open water's rows hold the same values either way (up to the sign of zero in its unit normals).
        expect(near(attributes(sea), attributes(fresh.sea))).toBe(true);
      } finally { other?.dispose(); other?.getEngine().dispose(); scene.dispose(); engine.dispose(); vi.restoreAllMocks(); }
    });
  });
  it("discovers blending neighbours only when a body, the distance or the set of surfaces changes", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0 * M, 30 * M, -40 * M), scene);
    const update = vi.spyOn(WaterBlendIndex.prototype, "update");
    try {
      const a = createWaterMesh(scene, "a", normalizeWaterBody({ width: 20 * M, length: 20 * M, resolution: 8 }), undefined, builtInWaterMaterial(scene));
      updateSceneWater(scene); updateSceneWater(scene);
      // One body: nothing to blend, no index.
      expect(update).not.toHaveBeenCalled();
      const b = createWaterMesh(scene, "b", normalizeWaterBody({ width: 20 * M, length: 20 * M, resolution: 8 }), undefined, builtInWaterMaterial(scene));
      b.position.x = (50) * M;
      for (let frame = 0; frame < 5; frame++) { setSceneWaterTime(scene, frame); updateSceneWater(scene); }
      expect(update).toHaveBeenCalledTimes(1);
      expect(a.isVerticesDataPresent("hapticWaterBlend")).toBe(false);
      // Moving a body into range rebuilds once; still frames rebuild nothing.
      b.position.x = (22) * M;
      for (let frame = 0; frame < 5; frame++) { setSceneWaterTime(scene, 5 + frame); updateSceneWater(scene); }
      expect(update).toHaveBeenCalledTimes(2);
      expect([a, b].map((mesh) => mesh.isVerticesDataPresent("hapticWaterBlend"))).toEqual([true, true]);
      updateWaterMeshBody(b, { ...waterMeshBody(b)!, width: 4 * M, length: 4 * M });
      updateSceneWater(scene);
      expect(update).toHaveBeenCalledTimes(3);
      expect([a, b].map((mesh) => mesh.isVerticesDataPresent("hapticWaterBlend"))).toEqual([false, false]);
    } finally { update.mockRestore(); scene.dispose(); engine.dispose(); }
  });
  it("constructs a bounded river from a Play component without a model asset", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const body = normalizeWaterBody({ width: 2 * M, waveScale: 0, points: [[0, 4 * M, 0], [0, 2 * M, 10 * M]], resolution: 8 }, "river");
    try {
      const mesh = createPlayMesh(scene, 1, "water", null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, body);
      const box = mesh.getBoundingInfo().boundingBox;
      // Within 5 mm, as at metre scale.
      expect(box.minimum.x).toBeCloseTo(-1 * M, 0);
      expect(box.maximum.x).toBeCloseTo(1 * M, 0);
      expect(box.minimum.y).toBeCloseTo(2 * M, 0);
      expect(box.maximum.y).toBeCloseTo(4 * M, 0);
      expect(box.minimum.z).toBeCloseTo(-1 * M, 0);
      expect(box.maximum.z).toBeCloseTo(11 * M, 0);
    } finally { scene.dispose(); engine.dispose(); }
  });
});
