import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { SubMesh as SubMeshType } from "@babylonjs/core/Meshes/subMesh";
import { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import "@babylonjs/core/Rendering/boundingBoxRenderer";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality } from "@haptic/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachLeanPreparation, leanPreparationDiagnostics, SELF_CHECK_STRIDE, verifyLeanPreparation } from "./lean-render-preparation";
import { sceneInstancePool, setSceneInstancing } from "./instance-pool";
import { createPooledPrimitiveVisual, setScenePrimitiveLods } from "./pooled-primitive-visual";
import { pooledLeafOf } from "./pooled-visuals";
import { updateSceneRenderingSettings } from "./render-settings";
import { setLatticeBinding, setMeshWindingTurned, type LatticeBinding } from "./lattice-deformer-binding";
import { noteRenderChange } from "./render-change-journal";

type Internals = {
  _prepareRenderingManager(passIndex?: number): AbstractMesh[] | null;
  _defaultRenderListPrepared: boolean;
  _renderPassIds: number[];
  renderingManager: { _renderingGroups: Array<Record<string, { length: number; data: SubMeshType[] }> | undefined> };
  _activeMeshes: { length: number; data: AbstractMesh[] };
};
type Queue = "_opaqueSubMeshes" | "_alphaTestSubMeshes" | "_transparentSubMeshes" | "_depthOnlySubMeshes";

const engines: NullEngine[] = [];
afterEach(() => {
  verifyLeanPreparation(false);
  while (engines.length) engines.pop()!.dispose();
});

function world() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  scene.activeCamera = camera;
  // Its global position, which LOD distances read.
  camera.getViewMatrix(true);
  const renderer = new ObjectRenderer("objects", scene);
  attachLeanPreparation(renderer, "objects");
  const internals = renderer as unknown as Internals;
  const list: AbstractMesh[] = [];
  renderer.renderList = list;
  // As the frame graph's object task sets them.
  renderer.forceLayerMaskCheck = true;
  renderer.enableBoundingBoxRendering = true;
  const box = (name: string) => {
    const mesh = MeshBuilder.CreateBox(name, { size: 1 }, scene);
    mesh.material = new StandardMaterial(`${name} material`, scene);
    list.push(mesh);
    return mesh;
  };
  /** One frame of the pass: what the frame graph's object task does around the preparation. */
  const prepare = () => {
    engine.beginFrame();
    scene.incrementRenderId();
    (scene as unknown as { _frameId: number })._frameId++;
    engine.currentRenderPassId = internals._renderPassIds[0]!;
    internals._defaultRenderListPrepared = false;
    internals._prepareRenderingManager(0);
    // Drawing a mesh clears its intermediate activation (`Mesh.render`).
    for (const mesh of scene.meshes) (mesh as unknown as { _internalAbstractMeshDataInfo: { _isActiveIntermediate: boolean } })._internalAbstractMeshDataInfo._isActiveIntermediate = false;
    engine.endFrame();
  };
  const name = (subMesh: SubMeshType) => {
    const owner = subMesh.getMesh();
    return owner.subMeshes.length > 1 ? `${owner.name}#${owner.subMeshes.indexOf(subMesh)}` : owner.name;
  };
  /** Each rendering group's queue, as the names of the meshes its sub-meshes belong to. */
  const queue = (which: Queue, group = 0) => {
    const array = internals.renderingManager._renderingGroups[group]?.[which];
    return array ? array.data.slice(0, array.length).map(name) : [];
  };
  const opaque = (group = 0) => queue("_opaqueSubMeshes", group);
  const transparent = (group = 0) => queue("_transparentSubMeshes", group);
  const active = () => internals._activeMeshes.data.slice(0, internals._activeMeshes.length).map((mesh) => mesh.name);
  const work = () => leanPreparationDiagnostics(scene)!;
  return { engine, scene, camera, renderer, list, box, prepare, queue, opaque, transparent, active, work };
}

/** The instances `source` registered for `renderId` in the current render pass. */
function registered(source: Mesh, renderId: number): number {
  const storage = (source as unknown as { _getInstanceDataStorage(): { visibleInstances: Record<number, unknown[]> | null } })._getInstanceDataStorage();
  return storage.visibleInstances?.[renderId]?.length ?? 0;
}

describe("lean render preparation", () => {
  it("queues what Babylon's preparation queues, keeping the answers between frames", () => {
    const w = world();
    w.box("a");
    const b = w.box("b");
    (b.material as StandardMaterial).alpha = 0.5;
    w.prepare();
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    expect(w.transparent()).toEqual(["b"]);
    expect(w.active()).toEqual(["a", "b"]);
    // The second frame made no entry afresh.
    expect(w.work().refreshes).toBe(2);
    expect(w.work().passes).toBe(2);
    expect(w.work().fallbacks).toBe(0);
  });

  it("asks the renderer's readiness callback every frame and lists bounding boxes as Babylon does", () => {
    const w = world();
    const a = w.box("a");
    const b = w.box("b");
    const unready = new Set<AbstractMesh>();
    w.renderer.customIsReadyFunction = (mesh) => !unready.has(mesh);
    a.showBoundingBox = true;
    w.prepare();
    expect(w.opaque()).toEqual(["a", "b"]);
    unready.add(b);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    expect(w.scene.getBoundingBoxRenderer().renderList.length).toBe(1);
    verifyLeanPreparation(true);
    w.prepare();
    expect(w.scene.getBoundingBoxRenderer().renderList.length).toBe(1);
    expect(w.work().mismatches).toBe(0);
    expect(w.work().fallbacks).toBe(0);
  });

  type World = ReturnType<typeof world>;
  it.each([
    ["isVisible", (mesh: Mesh) => { mesh.isVisible = false; }],
    ["setEnabled", (mesh: Mesh) => { mesh.setEnabled(false); }],
    ["an ancestor's setEnabled", (mesh: Mesh, w: World) => {
      const parent = new TransformNode("parent", mesh.getScene());
      mesh.parent = parent;
      w.prepare();
      parent.setEnabled(false);
    }],
    ["an ancestor's isVisible, inherited", (mesh: Mesh, w: World) => {
      const parent = MeshBuilder.CreateBox("parent", { size: 1 }, mesh.getScene());
      mesh.parent = parent;
      mesh.inheritVisibility = true;
      w.prepare();
      parent.isVisible = false;
    }],
    ["inheritVisibility under a hidden parent", (mesh: Mesh, w: World) => {
      const parent = MeshBuilder.CreateBox("parent", { size: 1 }, mesh.getScene());
      parent.isVisible = false;
      mesh.parent = parent;
      w.prepare();
      mesh.inheritVisibility = true;
    }],
    ["layerMask", (mesh: Mesh) => { mesh.layerMask = 0x10000000; }],
  ] as Array<[string, (mesh: Mesh, w: World) => void]>)("stops queueing a mesh after its %s change", (_label, change) => {
    const w = world();
    w.box("a");
    const b = w.box("b");
    w.prepare();
    expect(w.opaque()).toEqual(["a", "b"]);
    change(b, w);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    expect(w.work().heals).toBe(0);
  });

  it("queues a mesh again when it shows again, and follows the camera's layer mask each pass", () => {
    const w = world();
    const a = w.box("a");
    a.isVisible = false;
    w.prepare();
    expect(w.opaque()).toEqual([]);
    a.isVisible = true;
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    w.camera.layerMask = 0x10000000;
    w.prepare();
    expect(w.opaque()).toEqual([]);
    expect(w.work().heals).toBe(0);
  });

  it("moves a mesh between queues on a Material swap, a render-pass Material, visibility and vertex alpha", () => {
    const w = world();
    const a = w.box("a");
    const blended = new StandardMaterial("blended", w.scene);
    blended.alpha = 0.5;
    w.prepare();
    a.material = blended;
    w.prepare();
    expect(w.transparent()).toEqual(["a"]);
    a.material = new StandardMaterial("solid", w.scene);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    a.setMaterialForRenderPass(w.renderer.renderPassId, blended);
    w.prepare();
    expect(w.transparent()).toEqual(["a"]);
    a.setMaterialForRenderPass(w.renderer.renderPassId, undefined);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    a.visibility = 0.5;
    w.prepare();
    expect(w.transparent()).toEqual(["a"]);
    a.visibility = 1;
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    a.hasVertexAlpha = true;
    w.prepare();
    expect(w.transparent()).toEqual(["a"]);
    expect(w.work().heals).toBe(0);
  });

  it("reads each Material's queue every pass: an alpha or transparency change needs no journal entry", () => {
    const w = world();
    const a = w.box("a");
    w.prepare();
    (a.material as StandardMaterial).alpha = 0.5;
    w.prepare();
    expect(w.transparent()).toEqual(["a"]);
    a.material!.transparencyMode = 1; // Alpha test.
    w.prepare();
    expect(w.queue("_alphaTestSubMeshes")).toEqual(["a"]);
    a.material!.needDepthPrePass = true;
    w.prepare();
    expect(w.queue("_depthOnlySubMeshes")).toEqual(["a"]);
  });

  it("asks a Material that replaces needAlphaBlendingForMesh per sub-mesh", () => {
    const w = world();
    const a = w.box("a");
    let blend = false;
    a.material!.needAlphaBlendingForMesh = () => blend;
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    blend = true;
    w.prepare();
    expect(w.transparent()).toEqual(["a"]);
  });

  it("moves a mesh to its new rendering group", () => {
    const w = world();
    const a = w.box("a");
    w.prepare();
    a.renderingGroupId = 2;
    w.prepare();
    expect(w.opaque(0)).toEqual([]);
    expect(w.opaque(2)).toEqual(["a"]);
    expect(w.work().heals).toBe(0);
  });

  it("follows sub-mesh changes and MultiMaterial slots, which no journal entry names", () => {
    const w = world();
    const a = w.box("a");
    const red = new StandardMaterial("red", w.scene);
    const glass = new StandardMaterial("glass", w.scene);
    glass.alpha = 0.5;
    const multi = new MultiMaterial("multi", w.scene);
    multi.subMaterials = [red, red];
    a.material = multi;
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    new SubMesh(1, 0, a.getTotalVertices(), 0, 6, a);
    w.prepare();
    expect(w.opaque()).toEqual(["a#0", "a#1"]);
    multi.subMaterials[1] = glass;
    w.prepare();
    expect(w.opaque()).toEqual(["a#0"]);
    expect(w.transparent()).toEqual(["a#1"]);
  });

  it("draws an instance through its source, whether or not the source is listed", () => {
    const w = world();
    const source = w.box("source");
    const one = source.createInstance("one");
    const two = source.createInstance("two");
    w.list.push(one, two);
    w.prepare();
    expect(w.opaque()).toEqual(["source"]);
    expect(registered(source, w.scene.getRenderId())).toBe(2);
    w.list.splice(0, 1);
    w.prepare();
    expect(w.opaque()).toEqual(["source"]);
    expect(w.active()).toEqual(["one", "two"]);
    expect(registered(source, w.scene.getRenderId())).toBe(2);
    // A source's Material and rendering group reach its instances' entries.
    const glass = new StandardMaterial("glass", w.scene);
    glass.alpha = 0.5;
    source.material = glass;
    w.prepare();
    expect(w.transparent()).toEqual(["source"]);
    source.renderingGroupId = 1;
    w.prepare();
    expect(w.transparent(1)).toEqual(["source"]);
    expect(w.work().heals).toBe(0);
  });

  it("selects LOD per frame once a mesh has levels, and keeps it fixed once they are removed", () => {
    const w = world();
    const a = w.box("a");
    const far = MeshBuilder.CreateBox("a far", { size: 1 }, w.scene);
    far.material = a.material;
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    a.addLODLevel(5, far);
    w.prepare();
    expect(w.opaque()).toEqual(["a far"]);
    expect(w.work().liveMeshes).toBe(1);
    a.removeLODLevel(far);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    expect(w.work().liveMeshes).toBe(1);
  });

  it("hands every mesh to Babylon's path once the Scene's LOD selector is replaced", () => {
    const w = world();
    const a = w.box("a");
    const stand = w.box("stand-in");
    w.list.length = 1;
    w.prepare();
    w.scene.customLODSelector = (mesh) => (mesh === a ? stand : mesh);
    w.prepare();
    expect(w.opaque()).toEqual(["stand-in"]);
    expect(w.work().liveMeshes).toBe(1);
  });

  it("queues a mesh new to the list, and asks an unready mesh again each frame", () => {
    const w = world();
    w.box("a");
    w.prepare();
    const b = MeshBuilder.CreateBox("b", { size: 1 }, w.scene);
    b.material = new StandardMaterial("b material", w.scene);
    w.list.push(b);
    (b as unknown as { _setReady(state: boolean): void })._setReady(false);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
    (b as unknown as { _setReady(state: boolean): void })._setReady(true);
    w.prepare();
    expect(w.opaque()).toEqual(["a", "b"]);
    b.delayLoadState = 2;
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
  });

  it("makes every entry afresh after a journal overflow", () => {
    const w = world();
    const a = w.box("a");
    w.prepare();
    // A write no hook hears, then more changes than the journal keeps for an unread reader.
    (a as unknown as { _nodeDataStorage: { _isVisible: boolean } })._nodeDataStorage._isVisible = false;
    for (let index = 0; index <= 1 << 16; index++) noteRenderChange(new TransformNode(`n${index}`, w.scene));
    w.prepare();
    expect(w.opaque()).toEqual([]);
    expect(w.work().overflows).toBe(1);
  });

  it("adds a batch's instances to its list without their full path, less those hidden, masked or mirrored since", () => {
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    const source = w.box("source");
    w.list.length = 0;
    const [first, second, third, fourth] = ["first", "second", "third", "fourth"].map((name) => source.createInstance(name));
    w.list.push(first!, second!, third!, fourth!);
    const listed = () => (source as unknown as { _instanceDataStorage: { dataStorageRenderPass: { visibleInstances: Record<number, AbstractMesh[]> } } })
      ._instanceDataStorage.dataStorageRenderPass.visibleInstances[w.scene.getRenderId()]!.map((mesh) => mesh.name);
    // The first pass makes each entry; in the later ones an instance after the batch's first is only listed.
    w.prepare();
    w.prepare();
    const before = w.work().batchedMeshes;
    w.prepare();
    expect(w.work().batchedMeshes - before).toBeGreaterThanOrEqual(2);
    expect(listed()).toEqual(["first", "second", "third", "fourth"]);
    expect(w.active()).toEqual(["first", "second", "third", "fourth"]);
    second!.setEnabled(false);
    w.camera.layerMask = 1;
    first!.layerMask = 1; fourth!.layerMask = 1; third!.layerMask = 2;
    w.prepare();
    expect(listed()).toEqual(["first", "fourth"]);
    second!.setEnabled(true);
    second!.layerMask = 1;
    // Mirrored, Babylon draws it as a mesh of its own, wherever it stands in the list.
    fourth!.scaling.x = -1;
    fourth!.computeWorldMatrix(true);
    for (let frame = 0; frame < 2; frame++) {
      w.prepare();
      expect(listed()).toEqual(["first", "second"]);
      expect(w.opaque()).toEqual(["source", "fourth"]);
    }
    fourth!.scaling.x = 1;
    fourth!.computeWorldMatrix(true);
    verifyLeanPreparation(true);
    // Through a whole turn of the self-check, which sends each in turn down the full path.
    for (let frame = 0; frame < SELF_CHECK_STRIDE; frame++) w.prepare();
    expect(w.opaque()).toEqual(["source"]);
    expect(listed()).toEqual(["first", "second", "fourth"]);
    expect(w.work()).toMatchObject({ mismatches: 0, mismatchExamples: [], heals: 0, verifiedPasses: SELF_CHECK_STRIDE });
  });

  it("follows a cage that starts and stops to mirror a batch, or one instance of it, without another change", () => {
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    const source = w.box("source");
    w.list.length = 0;
    const [first, second, third] = ["first", "second", "third"].map((name) => source.createInstance(name));
    w.list.push(first!, second!, third!);
    const cage: LatticeBinding = { active: true, revision: () => 0, widens: () => true, bindEffect() {}, bindBuffer() {} };
    for (const mesh of [source, first!, second!, third!]) setLatticeBinding(mesh, cage);
    const turn = (turned: boolean, ...meshes: AbstractMesh[]) => { for (const mesh of meshes) setMeshWindingTurned(mesh, cage, turned); };
    for (let frame = 0; frame < 3; frame++) w.prepare();
    expect(w.opaque()).toEqual(["source"]);
    turn(true, second!);
    w.prepare();
    expect(w.opaque()).toEqual(["source", "second"]);
    turn(true, source, first!, third!);
    w.prepare();
    expect(w.opaque()).toEqual(["source"]);
    turn(false, source, first!, second!, third!);
    w.prepare();
    expect(w.opaque()).toEqual(["source"]);
  });

  it("batches instances by the level of detail each draws, following each to another level and out of levels", () => {
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    const source = w.box("source"), far = w.box("far");
    far.material = source.material;
    w.list.length = 0;
    source.addLODLevel(20, far);
    // The camera stands at z = -10: past 10 an instance draws the level.
    const instances = [0, 1, 40, 41, 2, 42].map((z, index) => {
      const instance = source.createInstance(`i${index}`);
      instance.position.z = z;
      instance.computeWorldMatrix(true);
      return instance;
    });
    w.list.push(...instances);
    const listed = (of: Mesh) => ((of as unknown as { _instanceDataStorage: { dataStorageRenderPass?: { visibleInstances?: Record<number, AbstractMesh[] | undefined> } } })
      ._instanceDataStorage.dataStorageRenderPass?.visibleInstances?.[w.scene.getRenderId()] ?? []).map((mesh) => mesh.name);
    w.prepare();
    w.prepare();
    const before = w.work();
    const batched = before.batchedMeshes, live = before.liveMeshes;
    w.prepare();
    expect(listed(source)).toEqual(["i0", "i1", "i4"]);
    expect(listed(far)).toEqual(["i2", "i3", "i5"]);
    expect(w.opaque()).toEqual(["source", "far"]);
    // All but the first of each level, and at most one the rotating check sends down the full path.
    expect(w.work().batchedMeshes - batched).toBeGreaterThanOrEqual(3);
    expect(w.work().liveMeshes).toBe(live);
    verifyLeanPreparation(true);
    const move = (index: number, z: number) => { instances[index]!.position.z = z; instances[index]!.computeWorldMatrix(true); };
    const changes = [
      () => move(1, 50), () => move(2, 3), () => instances[0]!.setEnabled(false), () => { instances[3]!.scaling.x = -1; instances[3]!.computeWorldMatrix(true); },
      () => { w.camera.position.z = -60; w.camera.getViewMatrix(true); }, () => { w.camera.position.z = -10; w.camera.getViewMatrix(true); },
      () => source.removeLODLevel(far), () => source.addLODLevel(20, far),
    ];
    for (const change of changes) {
      change();
      for (let frame = 0; frame < 3; frame++) w.prepare();
    }
    expect(listed(source)).toEqual(["i2", "i4"]);
    for (let frame = 0; frame < SELF_CHECK_STRIDE; frame++) w.prepare();
    expect(w.work()).toMatchObject({ mismatches: 0, mismatchExamples: [], heals: 0, verifiedPasses: changes.length * 3 + SELF_CHECK_STRIDE });
  });

  it("lists an instance by its own camera's level after another camera of the frame selected another", () => {
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    const source = w.box("source"), far = w.box("far");
    far.material = source.material;
    w.list.length = 0;
    source.addLODLevel(20, far);
    const instance = source.createInstance("instance");
    const other = new FreeCamera("other", new Vector3(0, 0, -100), w.scene);
    other.getViewMatrix(true);
    w.list.push(instance);
    const lists = () => [source, far].map((of) => registered(of, w.scene.getRenderId()));
    const passes = () => {
      w.prepare();
      const frame = (w.scene as unknown as { _frameId: number });
      // Another view of the same frame selects the level, then the first camera's next pass finds its own memo.
      frame._frameId--;
      w.renderer.cameraForLOD = other;
      w.prepare();
      expect(lists()).toEqual([0, 1]);
      frame._frameId--;
      w.renderer.cameraForLOD = null;
      w.prepare();
      expect(w.opaque()).toEqual(["source"]);
      expect(lists()).toEqual([1, 0]);
    };
    passes();
    verifyLeanPreparation(true);
    passes();
    expect(w.work()).toMatchObject({ mismatches: 0, mismatchExamples: [], heals: 0 });
  });

  it("batches a pool's members per level of detail, selecting again only for what moved", async () => {
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    setSceneInstancing(w.scene, true);
    setScenePrimitiveLods(w.scene, true);
    updateSceneRenderingSettings(w.scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 1 } }) });
    w.camera.maxZ = 1e6;
    // A Sphere is 150 units across: three near and three far.
    const members = [0, 100_000].flatMap((z) => [0, 200, 400].map((x) => {
      const root = createPooledPrimitiveVisual(w.scene, `${z ? "far" : "near"} ${x}`, "sphere")!;
      root.position.set(x, 0, z + 300);
      const leaf = pooledLeafOf(root)!;
      leaf.computeWorldMatrix(true);
      w.list.push(leaf);
      return leaf;
    }));
    const source = members[0]!.sourceMesh;
    await vi.waitFor(() => expect(source.hasLODLevels).toBe(true));
    const drawnBy = (mesh: Mesh) => (mesh as unknown as { _instanceDataStorage: { dataStorageRenderPass?: { visibleInstances?: Record<number, AbstractMesh[]> } } })
      ._instanceDataStorage.dataStorageRenderPass?.visibleInstances?.[w.scene.getRenderId()]?.map((mesh) => mesh.name.replace(":drawn", "")) ?? [];
    const coarsest = source.getLODLevels().reduce((least, level) => level.distanceOrScreenCoverage < least.distanceOrScreenCoverage ? level : least).mesh!;
    const spread = () => [drawnBy(source), drawnBy(coarsest)];
    w.prepare();
    w.prepare();
    const settled = w.work();
    for (let frame = 0; frame < 10; frame++) w.prepare();
    expect(spread()).toEqual([["near 0", "near 200", "near 400"], ["far 0", "far 200", "far 400"]]);
    expect(w.opaque()).toHaveLength(2);
    // Four of six joined a queued batch each frame; the rotating check alone selected a level again.
    expect(w.work().liveMeshes).toBe(0);
    expect(w.work().batchedMeshes - settled.batchedMeshes).toBeGreaterThanOrEqual(10 * 4 - 6);
    expect(w.work().levelSelections - settled.levelSelections).toBeLessThanOrEqual(6);

    verifyLeanPreparation(true);
    const moved = members[4]!.parent as Mesh;
    moved.position.z = 300;
    members[4]!.computeWorldMatrix(true);
    w.prepare();
    expect(spread()).toEqual([["near 0", "near 200", "near 400", "far 200"], ["far 0", "far 400"]]);
    // The camera leaves: every member selects, and all are far.
    w.camera.position.z = -200_000;
    w.camera.getViewMatrix(true);
    w.prepare();
    expect(spread().map((names) => names.length)).toEqual([0, 6]);
    for (let frame = 0; frame < SELF_CHECK_STRIDE; frame++) w.prepare();
    expect(w.work()).toMatchObject({ mismatches: 0, mismatchExamples: [], heals: 0 });
  });

  it("draws a pool member at each camera's own level when a mirror's camera selects between two passes of the view", async () => {
    // The break: Babylon keeps a level per camera for the frame but registers an instance through the last one selected,
    // so the view's second pass drew the member in the batch the other camera had chosen.
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    setSceneInstancing(w.scene, true);
    setScenePrimitiveLods(w.scene, true);
    updateSceneRenderingSettings(w.scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 1 } }) });
    const leaf = pooledLeafOf(createPooledPrimitiveVisual(w.scene, "ball", "sphere")!)!;
    (leaf.parent as Mesh).position.set(0, 0, 300);
    leaf.computeWorldMatrix(true);
    w.list.push(leaf);
    const source = leaf.sourceMesh;
    await vi.waitFor(() => expect(source.hasLODLevels).toBe(true));
    const mirror = new FreeCamera("mirror", new Vector3(0, 0, -100_000), w.scene);
    mirror.getViewMatrix(true);
    /** A pass outside the lean preparation, as a shadow map's or a mirror's, listing the member for `camera`. */
    const other = new ObjectRenderer("other", w.scene);
    other.renderList = w.list;
    const pass = (renderer: ObjectRenderer, camera: FreeCamera) => {
      const internals = renderer as unknown as Internals;
      renderer.cameraForLOD = camera;
      w.scene.incrementRenderId();
      w.engine.currentRenderPassId = internals._renderPassIds[0]!;
      internals._defaultRenderListPrepared = false;
      internals._prepareRenderingManager(0);
      const drawn = (leaf as unknown as { _currentLOD: Mesh })._currentLOD;
      for (const mesh of w.scene.meshes) (mesh as unknown as { _internalAbstractMeshDataInfo: { _isActiveIntermediate: boolean } })._internalAbstractMeshDataInfo._isActiveIntermediate = false;
      return drawn;
    };
    for (const verified of [false, true]) {
      verifyLeanPreparation(verified);
      for (let frame = 0; frame < 3; frame++) {
        w.engine.beginFrame();
        (w.scene as unknown as { _frameId: number })._frameId++;
        // The view's shadows, a mirror, the view, the mirror again, the shadows again.
        expect(pass(other, w.camera)).toBe(source);
        expect(pass(other, mirror)).not.toBe(source);
        expect(pass(w.renderer, w.camera)).toBe(source);
        expect(pass(other, mirror)).not.toBe(source);
        expect(pass(other, w.camera)).toBe(source);
        w.engine.endFrame();
      }
    }
    expect(w.work()).toMatchObject({ verifiedPasses: 3, mismatches: 0, mismatchExamples: [] });
  });

  it("keeps no entry of a disposed renderer, whose place another takes", () => {
    const w = world();
    const a = w.box("a");
    const renderer = new ObjectRenderer("geometry", w.scene);
    attachLeanPreparation(renderer, "geometry");
    renderer.renderList = [a];
    (renderer as unknown as Internals)._prepareRenderingManager(0);
    w.prepare();
    const entries = () => (a as unknown as { _hapticPrepared: unknown[] })._hapticPrepared.map((entry) => entry !== undefined);
    expect(entries()).toEqual([true, true]);
    renderer.dispose();
    expect(entries()).toEqual([true, false]);
    w.prepare();
    expect(w.opaque()).toEqual(["a"]);
  });

  it("draws a pooled instance through the group it moved to from the next frame on, also when the group it left is gone", () => {
    const w = world();
    w.engine.getCaps().instancedArrays = true;
    const pool = sceneInstancePool(w.scene);
    const template = MeshBuilder.CreateBox("template", {}, w.scene);
    template.setEnabled(false);
    const geometry = {
      key: "primitive:box", retain: () => () => undefined,
      build: (_scene: Scene, name: string) => { const source = template.clone(name, null, true)!; source.setEnabled(true); return source; },
    };
    const key = (material: string) => ({ geometry, material: new StandardMaterial(material, w.scene), receiveShadows: true, renderingGroupId: 0 });
    const member = pool.join(key("wood"), "member");
    w.list.push(member);
    const drawn = () => { w.prepare(); return w.opaque(); };
    const before = member.sourceMesh;
    expect(drawn()).toEqual([before.name]);
    pool.rekey(member, key("steel"));
    expect({ left: before.isDisposed(), drawn: drawn() }).toEqual({ left: true, drawn: [member.sourceMesh.name] });
    expect(w.work().heals).toBe(0);
  });

  it("heals a kept answer that went stale unheard, and counts the field", () => {
    const w = world();
    const a = w.box("a");
    w.prepare();
    (a as unknown as { _nodeDataStorage: { _isVisible: boolean } })._nodeDataStorage._isVisible = false;
    for (let frame = 0; frame < SELF_CHECK_STRIDE; frame++) w.prepare();
    expect(w.opaque()).toEqual([]);
    expect(w.work().heals).toBe(1);
    expect(w.work().healedFields).toEqual(["enabledOrVisible"]);
  });

  describe("verifier", () => {
    it("finds the lean queues equal to Babylon's, which draw, without registering instances twice", () => {
      const w = world();
      verifyLeanPreparation(true);
      const source = w.box("source");
      const glass = w.box("glass");
      (glass.material as StandardMaterial).alpha = 0.5;
      const one = source.createInstance("one");
      const lone = w.box("lone");
      const only = lone.createInstance("only");
      w.list.splice(w.list.indexOf(lone), 1);
      w.list.push(one, only);
      const far = MeshBuilder.CreateBox("far", { size: 1 }, w.scene);
      const lod = w.box("lod");
      lod.addLODLevel(1, far);
      for (let frame = 0; frame < 3; frame++) w.prepare();
      expect(w.opaque()).toEqual(["source", "lone", "far"]);
      expect(w.transparent()).toEqual(["glass"]);
      expect(registered(source, w.scene.getRenderId())).toBe(1);
      expect(registered(lone, w.scene.getRenderId())).toBe(1);
      const work = w.work();
      expect(work.verifiedPasses).toBe(3);
      expect(work.mismatches).toBe(0);
      expect(work.babylonQueued).toBe(12);
      expect(work.leanQueued).toBe(12);
    });

    it("reports a lean queue that differs, while Babylon's draws", () => {
      const w = world();
      // The first list position, which the rotating self-check leaves alone in the second pass.
      const a = w.box("a");
      w.box("b");
      w.prepare();
      verifyLeanPreparation(true);
      (a as unknown as { _nodeDataStorage: { _isVisible: boolean } })._nodeDataStorage._isVisible = false;
      w.prepare();
      expect(w.opaque()).toEqual(["b"]);
      const work = w.work();
      expect(work.mismatches).toBe(1);
      expect(work.mismatchExamples[0]).toBe('objects group 0 opaqueSubMeshes[0] of 1/2: Babylon "b" sub-mesh 0, lean "a" sub-mesh 0');
    });
  });
});

