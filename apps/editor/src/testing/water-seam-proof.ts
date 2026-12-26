/**
 * Test-build-only proof of blended water seams on the real GPU: Global Water and an Ocean at the same height (FT_World's
 * sea and Ocean), drawn through the Forward FrameGraph in opaque unlit colours (Global green, the Ocean blue) over a
 * magenta background, from cameras near and far. Wherever neither body keeps its water the background shows; each view
 * is drawn twice, so a seam that changes between frames shows too.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody, UNITS_PER_METRE } from "@haptic/core";
import { compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh, setSceneRenderSettings, setSceneWaterTime, updateSceneWater } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";

/** From FT_World's own camera out to where the Global grid's cells are wider than the Ocean, looking at its west edge. */
const CAMERAS: ReadonlyArray<readonly [number, number, number]> = [[-400, 5200, -8200], [0, 10_000, -16_000], [0, 15_000, -25_000], [0, 30_000, -60_000], [0, 60_000, -70_000]];

/** An opaque unlit Material of one colour. */
async function colour(scene: Scene, name: string, rgb: readonly number[]) {
  const doc = createDefaultMaterialDocument(name);
  doc.shadingModel = "unlit";
  doc.blendMode = "opaque";
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
  output[materialPinDefaultPropertyKey("emissive")] = [...rgb];
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(`${name} did not lower`);
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error(`${name} did not compile`);
  await compiled.ready;
  return compiled;
}

export async function runWaterSeamProof() {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 108;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  try {
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(1, 0, 1, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 5000, -8000), scene);
    camera.minZ = 50;
    camera.maxZ = 1_000_000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { mode: "pbr", quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }) });
    new DirectionalLight("sun", new Vector3(0.2, -1, 0.3), scene);
    const green = await colour(scene, "global", [0.1, 0.8, 0.2]), blue = await colour(scene, "ocean", [0.1, 0.2, 0.9]);
    const water = createDefaultWaterDefinition();
    const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), water, green.material);
    global.position.set(0, -600, 0);
    const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 4000, length: 8000 }, "ocean"), water, blue.material);
    ocean.position.set(3600, -600, 0);
    // The waves hold still, so anything that differs between a view's two draws is the seam itself.
    setSceneWaterTime(scene, 3);
    const graph = new ForwardSceneFrameGraph(scene);
    const draw = async () => {
      scene.incrementRenderId();
      updateSceneWater(scene);
      await graph.prepare(camera);
      engine.beginFrame();
      try { graph.render(camera, false); } finally { engine.endFrame(); }
      const pixels = await engine.readPixels(0, 0, canvas.width, canvas.height);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    const views: { camera: readonly number[]; corners: number[][]; first: number[]; second: number[] }[] = [];
    for (const position of CAMERAS) {
      camera.position.set(position[0], position[1], position[2]);
      camera.setTarget(new Vector3(1600, -600, 0));
      // The grids follow the camera and the blend settles over a few frames.
      for (let frame = 0; frame < 4; frame++) await draw();
      const first = await draw(), second = await draw();
      // The Ocean's corners in the read-back rows (WebGL reads bottom row first).
      const corners = [[1600, -4000], [5600, -4000], [1600, 4000], [5600, 4000]].map(([x, z]) => {
        const p = Vector3.Project(new Vector3(x!, -600, z!), Matrix.IdentityReadOnly, scene.getTransformMatrix(), camera.viewport.toGlobal(canvas.width, canvas.height));
        return [Math.round(p.x), canvas.height - 1 - Math.round(p.y)];
      });
      views.push({ camera: position, corners, first, second });
    }
    graph.dispose();
    green.dispose(); blue.dispose();
    return { width: canvas.width, height: canvas.height, views };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

const M = UNITS_PER_METRE;
type View = { position: readonly [number, number, number]; target: readonly [number, number, number]; degrees: number };
/** Metres. Each view sees water from edge to edge, with a seam across it. */
const JUNCTIONS: Record<"sea" | "river", readonly View[]> = {
  sea: [
    // Along the Ocean's south edge from just above the water, down on it, and its south-east corner.
    { position: [24, -4.5, -41], target: [29, -6, -39.8], degrees: 20 },
    { position: [40, -3.5, -44], target: [42, -6, -39.6], degrees: 30 },
    // Over the sea's grid line where its cells leave the Ocean's reach.
    { position: [24, -4.5, -41], target: [34, -6, -50], degrees: 10 },
    { position: [36, 6, -52], target: [36, -6, -40], degrees: 40 },
    { position: [62, 4, -48], target: [56, -6, -40], degrees: 45 },
    { position: [-4, 52, -82], target: [36, -6, -40], degrees: 25 },
  ],
  river: [
    // The River's end inside the Lake, from straight above and across the water.
    { position: [4.6, 8.5, 13.5], target: [4.7, 0.5, 13.6], degrees: 30 },
    { position: [3.6, 4, 10.6], target: [5.2, 0.5, 13.6], degrees: 30 },
    { position: [8.5, 3, 15], target: [4.5, 0.5, 13.5], degrees: 30 },
  ],
};

/** One colour, half transparent, on the GPU waves path: what is drawn twice shows. */
async function halfClear(scene: Scene) {
  const doc = createDefaultMaterialDocument("half-clear");
  doc.shadingModel = "unlit";
  doc.blendMode = "translucent";
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
  output[materialPinDefaultPropertyKey("emissive")] = [0.1, 0.8, 0.2];
  output[materialPinDefaultPropertyKey("opacity")] = [0.5];
  doc.nodes.push({ id: "waves", type: "input.waterWaves", position: { x: 0, y: 0 }, properties: {} });
  doc.edges.push({ id: "offset", sourceNodeId: "waves", sourcePinId: "offset", targetNodeId: "output", targetPinId: "worldPositionOffset" });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("The half-clear Material did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "half-clear" });
  if (!compiled.ok) throw new Error("The half-clear Material did not compile");
  await compiled.ready;
  return compiled;
}

/**
 * Two connected bodies drawn half transparent in one colour over magenta: FT_World's sea and Ocean (`sea`), whose waves
 * differ, or a River that ends in a Lake as its do (`river`). Water drawn once is one colour everywhere, whatever the
 * waves; a gap is closer to the background, and a pixel both bodies draw farther from it. `antiAliasingQuality` `high`
 * multisamples the view.
 */
export async function runWaterJunctionProof(junction: "sea" | "river", antiAliasingQuality: "low" | "high") {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 270;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, antiAliasingQuality === "high", { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  try {
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(1, 0, 1, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 5000, -8000), scene);
    camera.minZ = 10;
    camera.maxZ = 1_000_000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, {
      mode: "pbr", quality: normalizeRenderingQuality({ water: { meshDensity: 0.5 }, postprocessing: { antiAliasingQuality } }),
      shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }), antiAliasing: { method: antiAliasingQuality === "high" ? "msaa" : "off" },
    });
    const clear = await halfClear(scene), water = createDefaultWaterDefinition();
    if (junction === "sea") {
      createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), water, clear.material).position.set(0, -6 * M, 0);
      const waves = { ...water, waveSeed: 7, waveHeight: 0.6 * M, waveLength: 18 * M, swellHeight: 0 };
      createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 40 * M, length: 80 * M }, "ocean"), waves, clear.material).position.set(36 * M, -6 * M, 0);
    } else {
      createWaterMesh(scene, "lake", normalizeWaterBody({ width: 18 * M, length: 13 * M, depth: 3 * M }, "lake"), water, clear.material).position.set(6 * M, 0.5 * M, 14 * M);
      const points = [[-15, 3, 25], [-10, 1.6, 22], [-6, 0.8, 18], [-2.5, 0.55, 15.2], [2, 0.5, 13.5]].map((point) => point.map((n) => n * M));
      createWaterMesh(scene, "river", normalizeWaterBody({ width: 6 * M, depth: 1.5 * M, curvature: 1, points, widthScales: [0.8, 0.9, 1, 1.2, 1.5] }, "river"), water, clear.material);
    }
    const graph = new ForwardSceneFrameGraph(scene);
    const draw = async () => {
      scene.incrementRenderId();
      updateSceneWater(scene);
      await graph.prepare(camera);
      engine.beginFrame();
      try { graph.render(camera, false); } finally { engine.endFrame(); }
      const pixels = await engine.readPixels(0, 0, canvas.width, canvas.height);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    const views: { view: View; time: number; pixels: number[] }[] = [];
    for (const view of JUNCTIONS[junction]) {
      const [x, y, z] = view.position, [tx, ty, tz] = view.target;
      camera.fov = view.degrees * Math.PI / 180;
      camera.position.set(x * M, y * M, z * M);
      camera.setTarget(new Vector3(tx * M, ty * M, tz * M));
      for (const time of [3, 4.7]) {
        setSceneWaterTime(scene, time);
        // The grids follow the camera and the blend settles over a few frames.
        for (let frame = 0; frame < 5; frame++) await draw();
        views.push({ view, time, pixels: await draw() });
      }
    }
    graph.dispose();
    clear.dispose();
    return { width: canvas.width, height: canvas.height, views };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
