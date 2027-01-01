import { afterEach, describe, expect, it, vi } from "vitest";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MorphTarget } from "@babylonjs/core/Morph/morphTarget";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { encodeTriangleGlb, encodeUvSphereGlb } from "./glb-test-fixtures";
import { accountedGeometryBytesForScene } from "./glb-anim";
import { loadModelContainer } from "./model-container";
import { setSceneInstancing } from "./instance-pool";
import { poolModelLeaves } from "./pooled-model-leaves";
import {
  attachModelLods,
  autoLodDiagnostics,
  generateModelLods,
  isAutoLodMaster,
  peekAutoLodLevel,
  sharedLevelsPay,
} from "./model-lod";
import { followSceneRenderSettings, updateSceneRenderingSettings, pinFullRenderQuality } from "./render-settings";
import { participatesInShadows } from "./shadow-mesh-policy";
import { visualMeshes } from "./visual-meshes";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const handle of handles.splice(0)) {
    handle.scene.dispose();
    handle.engine.dispose();
  }
});

async function sphereModel(cacheKey?: string, rings?: number, segments?: number) {
  const handle = createTestEngine();
  handles.push(handle);
  const { scene } = handle;
  // The coverage thresholds the tests select by are those of LOD Distance Scale 1.
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 1 } }) });
  const container = await loadModelContainer(scene, encodeUvSphereGlb(rings, segments), "sphere.glb");
  const lods = await generateModelLods(container, undefined, cacheKey);
  const instantiate = () => {
    const instance = container.instantiateModelsToScene((name) => name, false, { doNotInstantiate: true });
    const root = new Mesh("actor", scene);
    for (const node of instance.rootNodes) node.parent = root;
    attachModelLods(root, lods);
    const master = root.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasLODLevels);
    if (!master) throw new Error("Sphere received no automatic LOD");
    // Babylon keeps coverage levels coarsest-first; list them finest-first.
    const levels = [...master.getLODLevels()]
      .sort((a, b) => b.distanceOrScreenCoverage - a.distanceOrScreenCoverage)
      .map((level) => level.mesh!);
    return { root, master, levels, instance };
  };
  return { scene, engine: handle.engine, container, lods, instantiate };
}

/** Place a camera where the master's bounding sphere spans `screenSize` of the view height. */
function cameraAt(scene: Scene, master: Mesh, screenSize: number, camera = new FreeCamera("camera", Vector3.Zero(), scene)) {
  master.computeWorldMatrix(true);
  const sphere = master.getBoundingInfo().boundingSphere;
  const distance = sphere.radiusWorld / (screenSize * Math.tan(camera.fov / 2));
  camera.position.copyFrom(sphere.centerWorld.subtract(new Vector3(0, 0, distance)));
  camera.setTarget(sphere.centerWorld);
  camera.getViewMatrix(true);
  scene.activeCamera = camera;
  return camera;
}

describe("automatic model LOD", () => {
  it("draws simplified index buffers over the model's own vertex buffers", async () => {
    const { instantiate } = await sphereModel();
    const { root, master, levels } = instantiate();
    expect(levels.length).toBeGreaterThanOrEqual(2);
    let previous = master.getTotalIndices();
    for (const lod of levels) {
      expect(lod.getTotalIndices()).toBeLessThan(previous);
      previous = lod.getTotalIndices();
      expect(lod.getTotalVertices()).toBe(master.getTotalVertices());
      for (const kind of master.getVerticesDataKinds())
        expect(lod.getVertexBuffer(kind)!.getWrapperBuffer()).toBe(master.getVertexBuffer(kind)!.getWrapperBuffer());
      expect(lod.isBlocked).toBe(true);
      expect(lod.isPickable).toBe(false);
      expect(lod.parent).toBe(master);
      expect(participatesInShadows(lod)).toBe(false);
    }
    expect(visualMeshes(root)).toEqual([master]);
  });

  it("accounts the vertex buffers its levels share once, and each level's own indices", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    expect(levels.length).toBeGreaterThanOrEqual(2);
    const indices = [master, ...levels].reduce((sum, mesh) => sum + mesh.getTotalIndices(), 0);
    expect(accountedGeometryBytesForScene(scene)).toBe(master.getTotalVertices() * 32 + indices * 4);
  });

  it("selects levels by screen coverage with hysteresis, the quality scale and the Auto LOD switch", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    const camera = cameraAt(scene, master, 0.6);
    const select = (screenSize: number, view = camera) => {
      cameraAt(scene, master, screenSize, view);
      return scene.customLODSelector!(master, view);
    };
    // Level 1 starts below half the view height.
    expect(select(0.6)).toBe(master);
    expect(select(0.475)).toBe(master);
    expect(select(0.44)).toBe(levels[0]);
    expect(select(0.52)).toBe(levels[0]);
    expect(select(0.56)).toBe(master);
    expect(select(0.005)).toBe(levels.at(-1));

    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 2 } }) });
    const scaled = new FreeCamera("scaled", Vector3.Zero(), scene);
    expect(select(0.44, scaled)).toBe(master);
    expect(select(0.2, scaled)).toBe(levels[0]);

    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: false, lodDistanceScale: 1 } }) });
    expect(select(0.005, scaled)).toBe(master);
  });

  it("gives a pooled model's group source the levels once, and draws each member at the level of its own bounds", async () => {
    const { scene, engine, container, lods } = await sphereModel();
    engine.getCaps().instancedArrays = true;
    setSceneInstancing(scene, true);
    const retain = () => () => {};
    const actorAt = (name: string, z: number) => {
      const instance = container.instantiateModelsToScene((source) => source, false, { doNotInstantiate: true });
      const root = new Mesh(name, scene);
      for (const node of instance.rootNodes) node.parent = root;
      root.position.z = z;
      const [member] = poolModelLeaves(root, container, { retain });
      if (!member) throw new Error("the sphere did not pool");
      return { root, member };
    };
    const [near, far] = [actorAt("near", 0), actorAt("far", 60)];
    expect([attachModelLods(near.root, lods), attachModelLods(far.root, lods)]).toEqual([1, 0]);
    const source = near.member.sourceMesh;
    expect([far.member.sourceMesh === source, source.getLODLevels().length > 0, isAutoLodMaster(source)]).toEqual([true, true, true]);
    for (const member of [near.member, far.member]) member.computeWorldMatrix(true);
    const camera = cameraAt(scene, near.member as unknown as Mesh, 0.6);
    const drawn = [near.member, far.member].map((member) => scene.customLODSelector!(member, camera));
    // The near member draws at full detail, the far one at a level; each draws in the batch of what it chose.
    expect(drawn[0]).toBe(source);
    expect(source.getLODLevels().map((level) => level.mesh)).toContain(drawn[1]);
    expect([near.member, far.member].map((member) => (member as unknown as { _currentLOD: unknown })._currentLOD)).toEqual(drawn);
    // Read without drawing (the shadow map refresh does): each member's own level, not its source's.
    expect([near.member, far.member].map(isAutoLodMaster)).toEqual([true, true]);
    const beside = (name: string) => {
      const view = new FreeCamera(name, camera.position.clone(), scene);
      view.getViewMatrix(true);
      return view;
    };
    for (const view of [camera, beside("fresh")]) {
      expect(peekAutoLodLevel(near.member, view)).toBe(0);
      expect(peekAutoLodLevel(far.member, view)).toBeGreaterThan(0);
    }
    expect(peekAutoLodLevel(far.member, null)).toBe(0);
    // The hidden source draws nothing; its two members do, one of them simplified.
    source.isVisible = false;
    expect(autoLodDiagnostics(scene)).toMatchObject({ meshes: 2, reduced: 1 });
    // Peeking leaves the hysteresis where the last draw put it.
    cameraAt(scene, near.member as unknown as Mesh, 0.475, camera);
    expect(peekAutoLodLevel(near.member, camera)).toBe(0);
    expect(peekAutoLodLevel(near.member, beside("undrawn"))).toBe(1);
    expect(scene.customLODSelector!(near.member, camera)).toBe(source);
  });

  it("renders the selected level in place of its master", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    cameraAt(scene, master, 0.9);
    await scene.whenReadyAsync();
    scene.render();
    expect(scene.getActiveIndices()).toBe(master.getTotalIndices());
    cameraAt(scene, master, 0.005, scene.activeCamera as FreeCamera);
    scene.render();
    expect(scene.getActiveIndices()).toBe(levels.at(-1)!.getTotalIndices());
  });

  it("releases shared level geometry with the last actor and rebuilds it for the next", async () => {
    const { scene, container, instantiate } = await sphereModel();
    const first = instantiate();
    const second = instantiate();
    const geometry = first.levels[0]!.geometry!;
    const indices = first.levels[0]!.getTotalIndices();
    expect(second.levels[0]!.geometry).toBe(geometry);
    expect(autoLodDiagnostics(scene).meshes).toBe(2);
    first.instance.dispose();
    expect(geometry.isDisposed()).toBe(false);
    expect(isAutoLodMaster(first.master)).toBe(false);
    expect(autoLodDiagnostics(scene).meshes).toBe(1);
    second.instance.dispose();
    expect(geometry.isDisposed()).toBe(true);
    expect(autoLodDiagnostics(scene).meshes).toBe(0);
    expect(scene.geometries).not.toContain(geometry);
    // The model's own buffers survive their levels.
    const source = container.meshes.find((mesh) => mesh.getTotalIndices() > 0) as Mesh;
    expect(source.getVertexBuffer(VertexBuffer.PositionKind)!.getBuffer()).not.toBeNull();
    const third = instantiate();
    expect(third.levels[0]!.geometry).not.toBe(geometry);
    expect(third.levels[0]!.geometry!.isDisposed()).toBe(false);
    expect(third.levels[0]!.getTotalIndices()).toBe(indices);
  });

  it("draws levels with the actor's material, skeleton and morph targets", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    const skeleton = new Skeleton("rig", "rig", scene);
    new Bone("root", skeleton, null, Matrix.Identity());
    const morphs = new MorphTargetManager(scene);
    const target = new MorphTarget("bulge", 0.5, scene);
    target.setPositions(master.getVerticesData(VertexBuffer.PositionKind)!);
    morphs.addTarget(target);
    master.skeleton = skeleton;
    master.morphTargetManager = morphs;
    master.receiveShadows = true;
    cameraAt(scene, master, 0.9);
    scene.render();
    for (const lod of levels) {
      expect(lod.material).toBe(master.material);
      expect(lod.skeleton).toBe(skeleton);
      // Babylon drops a manager whose vertex count differs from the mesh.
      expect(lod.morphTargetManager).toBe(morphs);
      expect(lod.receiveShadows).toBe(true);
    }
  });

  it("hands a swapped actor material to every level before the next frame", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    const material = new StandardMaterial("swapped", scene);
    master.material = material;
    for (const lod of levels) expect(lod.material).toBe(material);
  });

  it("selects levels by orthographic extent, independent of camera distance", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    master.computeWorldMatrix(true);
    const sphere = master.getBoundingInfo().boundingSphere;
    const camera = new FreeCamera("ortho", Vector3.Zero(), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    const select = (screenSize: number, distance = 20) => {
      const half = sphere.radiusWorld / screenSize;
      camera.orthoTop = half;
      camera.orthoBottom = -half;
      camera.orthoLeft = -half;
      camera.orthoRight = half;
      camera.position.copyFrom(sphere.centerWorld.subtract(new Vector3(0, 0, distance)));
      camera.setTarget(sphere.centerWorld);
      camera.getViewMatrix(true);
      return scene.customLODSelector!(master, camera);
    };
    expect(select(0.6)).toBe(master);
    expect(select(0.44)).toBe(levels[0]);
    expect(select(0.44, 200)).toBe(levels[0]);
    expect(select(0.44, sphere.radiusWorld * 2)).toBe(levels[0]);
    expect(select(0.005)).toBe(levels.at(-1));
  });

  it("keeps ratio floors for deforming meshes, whose levels are measured in bind pose", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const container = await loadModelContainer(handle.scene, encodeUvSphereGlb(96, 192), "sphere.glb");
    const source = container.meshes.find((mesh) => mesh.getTotalIndices() > 0) as Mesh;
    source.morphTargetManager = new MorphTargetManager(handle.scene);
    const [first] = (await generateModelLods(container)).levelsFor(source)!;
    // The same sphere without deformation drops below 15% at this level.
    expect(first!.data.triangles).toBeGreaterThanOrEqual((0.45 * source.getTotalIndices()) / 3);
  });

  it("leaves CPU-skinned actors at full detail, since skinning rewrites their shared positions", async () => {
    const { scene, container, lods } = await sphereModel();
    const instance = container.instantiateModelsToScene((name) => name, false, { doNotInstantiate: true });
    const root = new TransformNode("actor", scene);
    for (const node of instance.rootNodes) node.parent = root;
    const part = root.getChildMeshes().find((mesh) => mesh.getTotalIndices() > 0) as Mesh;
    part.skeleton = new Skeleton("rig", "rig", scene);
    part.computeBonesUsingShaders = false;
    expect(attachModelLods(root, lods)).toBe(0);
    expect(part.hasLODLevels).toBe(false);
  });

  it("draws a model at full detail when the worker fails, and says so", async () => {
    const terminate = vi.fn();
    class FailingWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: unknown = null;
      onmessageerror: unknown = null;
      terminate = terminate;
      postMessage() {
        setTimeout(() => this.onmessage?.({ data: { error: "worker crashed" } }), 0);
      }
    }
    vi.stubGlobal("Worker", FailingWorker);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { lods } = await sphereModel();
    expect(lods.indexBytes).toBe(0);
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("worker crashed"));
  });

  it("leaves low-poly models at full detail", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const container = await loadModelContainer(handle.scene, encodeTriangleGlb(), "triangle.glb");
    const lods = await generateModelLods(container);
    expect(lods.indexBytes).toBe(0);
    const instance = container.instantiateModelsToScene((name) => name, false, { doNotInstantiate: true });
    const root = new Mesh("actor", handle.scene);
    for (const node of instance.rootNodes) node.parent = root;
    expect(attachModelLods(root, lods)).toBe(0);
  });
  it.each([
    // [triangles, instances, pays]: a level about halves what a group of 32,768 triangles or more draws.
    [32, 1024, true], [32, 1023, false], [378, 87, true], [378, 86, false], [1023, 33, true], [1023, 32, false],
    // Too few triangles to simplify, whatever the count; dense enough for levels of its own.
    [31, 1_000_000, false], [12, 1_000_000, false], [1024, 1_000_000, false],
  ])("a mesh of %i triangles drawn %i times shares levels: %s", (triangles, instances, pays) => {
    expect(sharedLevelsPay(triangles, instances)).toBe(pays);
  });

  it("simplifies a light mesh only when asked for the levels its instances share", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    // 11 rings of 24 segments: 528 triangles.
    const container = await loadModelContainer(scene, encodeUvSphereGlb(11, 24), "light.glb");
    const mesh = container.meshes.find((each) => each.getTotalIndices() > 0) as Mesh;
    const levels = async (light: boolean) => (await generateModelLods(container, undefined, undefined, undefined, light)).levelsFor(mesh);
    expect(await levels(false)).toBeUndefined();
    expect((await levels(true))!.at(-1)!.data.triangles).toBeLessThan(mesh.getTotalIndices() / 3 / 2);
    // What keeps a dense mesh at full detail keeps a light one there too.
    const wire = new StandardMaterial("wire", scene);
    wire.wireframe = true;
    mesh.material = wire;
    expect(await levels(true)).toBeUndefined();
    mesh.material = null;
    mesh.skeleton = new Skeleton("rig", "rig", scene);
    mesh.computeBonesUsingShaders = false;
    expect(await levels(true)).toBeUndefined();
    mesh.skeleton = null;
    expect(await levels(true)).toBeDefined();
    const dense = await loadModelContainer(scene, encodeUvSphereGlb(), "dense.glb");
    const denseMesh = dense.meshes.find((each) => each.getTotalIndices() > 0) as Mesh;
    expect((await generateModelLods(dense, undefined, undefined, undefined, true)).levelsFor(denseMesh)).toBeUndefined();
  });

  it("sizes levels by screen-space error, so denser meshes keep a similar triangle count", async () => {
    const { instantiate } = await sphereModel(undefined, 96, 192);
    const { master, levels } = instantiate();
    // A fixed ratio would keep half of the source triangles at level 1.
    expect(levels[0]!.getTotalIndices()).toBeLessThan(master.getTotalIndices() * 0.15);
  });

  it("keeps the model's vertex buffers after a context restore releases every level", async () => {
    const { engine, container, instantiate } = await sphereModel();
    const first = instantiate();
    const second = instantiate();
    // Babylon rebuilds each Geometry that holds a shared buffer on restore.
    (engine as unknown as { _rebuildBuffers(): void })._rebuildBuffers();
    first.instance.dispose();
    second.instance.dispose();
    const source = container.meshes.find((mesh) => mesh.getTotalIndices() > 0) as Mesh;
    expect(source.getVertexBuffer(VertexBuffer.PositionKind)!.getBuffer()).not.toBeNull();
    expect(source.getVerticesData(VertexBuffer.PositionKind)).not.toBeNull();
    expect(instantiate().levels[0]!.getBoundingInfo().boundingSphere.radius).toBeLessThan(10);
  });

  it("reuses generated levels for another Scene loading the same model", async () => {
    const first = await sphereModel("sphere-model");
    const second = await sphereModel("sphere-model");
    const source = (model: typeof first) => model.container.meshes.find((mesh) => mesh.getTotalIndices() > 0) as Mesh;
    const levels = first.lods.levelsFor(source(first))!;
    expect(second.lods.levelsFor(source(second))!.map((level) => level.data)).toEqual(levels.map((level) => level.data));
    expect(second.lods.levelsFor(source(second))![0]!.data).toBe(levels[0]!.data);
  });

  it("follows the master's non-uniform scaling so levels shade like their master", async () => {
    const { scene, instantiate } = await sphereModel();
    const { root, master, levels } = instantiate();
    root.scaling.set(2, 1, 1);
    cameraAt(scene, master, 0.9);
    master.computeWorldMatrix(true);
    scene.render();
    expect(master.nonUniformScaling).toBe(true);
    for (const lod of levels) expect(lod.nonUniformScaling).toBe(true);
  });

  it("draws a full-quality Scene (a SceneLayer) at full detail whatever the Scene it follows", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    const camera = cameraAt(scene, master, 0.005);
    expect(scene.customLODSelector!(master, camera)).toBe(levels.at(-1));

    const owner = createTestEngine();
    handles.push(owner);
    updateSceneRenderingSettings(owner.scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 0.25 } }) });
    followSceneRenderSettings(scene, owner.scene);
    pinFullRenderQuality(scene);
    expect(scene.customLODSelector!(master, new FreeCamera("fresh", camera.position.clone(), scene))).toBe(master);
  });

  it("reports how many visible meshes draw a simplified level", async () => {
    const { scene, instantiate } = await sphereModel();
    const { master, levels } = instantiate();
    cameraAt(scene, master, 0.9);
    expect(autoLodDiagnostics(scene)).toEqual({ meshes: 1, reduced: 0, trianglesSaved: 0 });
    cameraAt(scene, master, 0.005, scene.activeCamera as FreeCamera);
    expect(autoLodDiagnostics(scene)).toEqual({
      meshes: 1,
      reduced: 1,
      trianglesSaved: (master.getTotalIndices() - levels.at(-1)!.getTotalIndices()) / 3,
    });
  });
});
