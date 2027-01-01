import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Ray } from "@babylonjs/core/Culling/ray";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, identitySerializedTransform, parseCableProperties, type SerializedScene } from "@haptic/core";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { applyCableFrame, createCableMesh, sampleCableFrame, stepEditorCables } from "./cable-mesh";
import { applyMaterialBounds } from "./material-bounds";
import { createTestEngine } from "./test-support/test-engine";
import { applySceneToBabylonScene, clearSceneMeshes, editorComponentMeshName, unfreezeActorWorldMatrix } from "./scene-loader";
import { EditorSceneSync } from "./editor-scene-sync";
import { applyAssignMesh, applySnapshotToScene, createSnapshotSceneBinding, retirePlaySlot } from "./snapshot-apply";

function packet(id: number, points: number[], anchors = [-1, -1, 0, 0, 0, 0, 0, 0]): Float32Array {
  return new Float32Array([id, points.length / 3, ...anchors, ...points]);
}

/** World-space tube axis: the mean of each ring's distinct vertices. */
function ringCenters(mesh: Mesh, sides: number): Vector3[] {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const world = mesh.computeWorldMatrix(true);
  const centers: Vector3[] = [];
  for (let ring = 0; ring * (sides + 1) * 3 < positions.length; ring++) {
    const center = Vector3.Zero();
    for (let side = 0; side < sides; side++) center.addInPlace(Vector3.FromArray(positions, (ring * (sides + 1) + side) * 3));
    centers.push(Vector3.TransformCoordinates(center.scaleInPlace(1 / sides), world));
  }
  return centers;
}

function polylineLength(points: readonly Vector3[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index++) length += Vector3.Distance(points[index - 1]!, points[index]!);
  return length;
}

/** Rope targeting a Hook actor's origin; both actors start at the world origin frame. */
function ropeScene(cable: Record<string, unknown>, hook: [number, number, number] = [300, 0, 0], gravity: [number, number, number] = [0, -981, 0]): SerializedScene {
  const rope = createActor("rope", "Rope", { components: [{ id: "cable", classId: "CableComponent", properties: { targetActorId: "hook", endPosition: [0, 0, 0], numSides: 4, ...cable } }] });
  const target = createActor("hook", "Hook", { components: [] });
  target.transform.position = hook;
  const document = createDefaultScene();
  return { ...document, settings: { ...document.settings, gravity }, actors: [rope, target] };
}

describe("cable rendering", () => {
  const handles: ReturnType<typeof createTestEngine>[] = [];
  function setup() { const handle = createTestEngine(); handles.push(handle); return handle; }
  afterEach(() => { for (const handle of handles.splice(0)) { handle.scene.dispose(); handle.engine.dispose(); } });

  it("keeps tube buffers and topology while updating world geometry, normals, bounds and picking under a scaled parent", () => {
    const { scene } = setup();
    const mesh = createCableMesh(scene, "cable", { numSegments: 2, numSides: 4, cableWidth: 0.4, tileMaterial: 3 }, 7);
    const parent = new TransformNode("parent", scene);
    parent.position.set(10, 20, 30);
    parent.scaling.set(2, 3, 4);
    mesh.parent = parent;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    const normals = mesh.getVerticesData(VertexBuffer.NormalKind)!;
    const indices = mesh.getIndices();
    const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
    const vertexBuffer = mesh.getVertexBuffer(VertexBuffer.PositionKind);
    const bounds = mesh.getBoundingInfo();
    applyCableFrame(scene, packet(7, [10, 20, 30, 12, 20, 30, 14, 20, 30]), 1);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(Vector3.TransformCoordinates(Vector3.FromArray(positions), mesh.getWorldMatrix()).asArray()).toEqual([10, expect.closeTo(20.2, 5), 30]);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.asArray()).toEqual([10, expect.closeTo(19.8, 5), expect.closeTo(29.8, 5)]);
    expect(mesh.getBoundingInfo().boundingBox.maximumWorld.asArray()).toEqual([14, expect.closeTo(20.2, 5), expect.closeTo(30.2, 5)]);
    expect(scene.pickWithRay(new Ray(new Vector3(12, 20, 35), new Vector3(0, 0, -1)))?.pickedMesh).toBe(mesh);
    // The worker frame arrives before the actor snapshot. Reproject the same
    // world points after its parent moves instead of applying that motion twice.
    parent.position.x += 100;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(Vector3.TransformCoordinates(Vector3.FromArray(positions), mesh.getWorldMatrix()).asArray()).toEqual([expect.closeTo(10, 5), expect.closeTo(20.2, 5), 30]);
    applyCableFrame(scene, packet(7, [10, 24, 30, 12, 24, 30, 14, 24, 30]), 2);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(23.8, 5);
    expect(mesh.getVerticesData(VertexBuffer.PositionKind)).toBe(positions);
    expect(mesh.getVerticesData(VertexBuffer.NormalKind)).toBe(normals);
    expect(mesh.getVertexBuffer(VertexBuffer.PositionKind)).toBe(vertexBuffer);
    expect(mesh.getIndices()).toBe(indices);
    expect(mesh.getVerticesData(VertexBuffer.UVKind)).toBe(uvs);
    expect(uvs?.[uvs.length - 1]).toBe(3);
    expect(mesh.getBoundingInfo()).toBe(bounds);
    const displaced = new StandardMaterial("displaced", scene);
    displaced.metadata = { boundsPadding: 0.5 };
    mesh.material = displaced;
    applyMaterialBounds(mesh);
    expect(mesh.getBoundingInfo()).toBe(bounds);
    expect(bounds.boundingBox.minimumWorld.y).toBeCloseTo(22.3, 5);
    applyCableFrame(scene, packet(7, [10, 26, 30, 12, 26, 30, 14, 26, 30]), 3);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(bounds.boundingBox.minimumWorld.y).toBeCloseTo(24.3, 5);
    mesh.material = null;
    applyMaterialBounds(mesh);
    expect(bounds.boundingBox.minimumWorld.y).toBeCloseTo(25.8, 5);
  });

  it("keeps collapsed and vertical cables finite and rejects incomplete or non-finite frames", () => {
    const { scene } = setup();
    const mesh = createCableMesh(scene, "cable", { numSegments: 2 }, 1);
    let frameId = 0;
    for (const points of [[0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 2, 0, 0, 4, 0]]) {
      applyCableFrame(scene, packet(1, points), ++frameId);
      scene.onBeforeRenderObservable.notifyObservers(scene);
      expect(Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!).every(Number.isFinite)).toBe(true);
      const normals = mesh.getVerticesData(VertexBuffer.NormalKind)!;
      for (let i = 0; i < normals.length; i += 3) expect(Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!)).toBeCloseTo(1, 5);
    }
    const before = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
    applyCableFrame(scene, packet(1, [0, NaN, 0, 0, 2, 0, 0, 4, 0]), 3);
    applyCableFrame(scene, new Float32Array([1, 3, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!)).toEqual(before);
  });

  it("loads authored cables, resolves attached preview endpoints, and refreshes targets without rebuilding geometry", () => {
    const { scene } = setup();
    const material = new StandardMaterial("surface", scene);
    const actor = createActor("rope", "Rope", { components: [{ id: "cable", classId: "CableComponent", properties: { numSegments: 2, numSides: 4, cableWidth: 0.4, cableLength: 8, targetActorId: "target", endPosition: [0, 0, 0], materialGuid: "surface" } }] });
    actor.transform.position = [2, 0, 0];
    const target = createActor("target", "Target", { components: [] });
    target.transform.position = [10, 0, 0];
    const document = { ...createDefaultScene(), actors: [actor, target] };
    applySceneToBabylonScene(scene, document, { resolveMaterial: () => material });
    const loaded = scene.getMeshByName(editorComponentMeshName("rope", "cable"))!;
    expect(loaded.material).toBe(material);
    expect(loaded.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(10);
    expect(scene.getMeshByName(editorComponentMeshName("rope", "billboard"))).toBeNull();
    clearSceneMeshes(scene);
    const sync = new EditorSceneSync(scene, undefined, { resolveMaterial: () => material });
    sync.apply(document);
    const mesh = scene.getMeshByName(editorComponentMeshName("rope", "cable"))!;
    const geometry = (mesh as Mesh).geometry;
    target.transform.position = [14, 0, 0];
    sync.apply({ ...document, actors: [actor, target] });
    expect(scene.getMeshByName(mesh.name)).toBe(mesh);
    expect((mesh as Mesh).geometry).toBe(geometry);
    expect(mesh.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(14);
    actor.components[0]!.properties.numSegments = 4;
    sync.apply({ ...document, actors: [actor, target] });
    expect(scene.getMeshByName(mesh.name)?.getTotalVertices()).toBe(25);
    sync.dispose();
  });

  it("builds Play cable parts and retires simulation bindings when an actor despawns", () => {
    const { scene } = setup();
    const binding = createSnapshotSceneBinding();
    const cable = { ...parseCableProperties({ numSegments: 2, numSides: 4, cableWidth: 0.4 }), simulationId: 4 };
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 8, meshKind: "cable", meshAssetGuid: null, parts: [{ componentId: "wire", meshKind: "cable", meshAssetGuid: null, ...identitySerializedTransform(), cable }] });
    applyCableFrame(scene, packet(4, [3, 4, 0, 4, 4, 0, 5, 4, 0]), 1);
    applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{ slotId: 8, flags: SNAPSHOT_FLAG_VISIBLE, position: { x: 3, y: 4, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }] });
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const mesh = scene.getMeshByName("actor-8|wire")!;
    expect(mesh.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(5);
    expect(mesh.isVisible).toBe(true);
    const retiredData = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
    const retainedPositions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    retirePlaySlot(binding, 8);
    expect(mesh.isDisposed()).toBe(true);
    applyCableFrame(scene, packet(4, [30, 40, 0, 40, 40, 0, 50, 40, 0]), 2);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(Array.from(retainedPositions)).toEqual(retiredData);
    expect(scene.getMeshByName("actor-8|wire")).toBeNull();
  });

  it("resolves same-actor targets and keeps cable offsets through non-visual component ancestors", () => {
    const { scene } = setup();
    const actor = createActor("rig", "Rig", { components: [
      { id: "mount", classId: "SceneComponent", transform: { ...identitySerializedTransform(), position: [3, 0, 0] }, properties: {} },
      { id: "target-instance", sourceId: "target", classId: "SceneComponent", transform: { ...identitySerializedTransform(), position: [8, 0, 0] }, properties: {} },
      { id: "cable", classId: "CableComponent", parentId: "mount", transform: { ...identitySerializedTransform(), position: [1, 0, 0] }, properties: { targetComponentId: "target", endPosition: [1, 0, 0], cableLength: 5, cableWidth: 0.4, numSegments: 2, numSides: 4 } },
    ] });
    actor.transform.position = [10, 0, 0];
    applySceneToBabylonScene(scene, { ...createDefaultScene(), actors: [actor] });
    const mesh = scene.getMeshByName(editorComponentMeshName("rig", "cable"))!;
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.x).toBeCloseTo(14);
    expect(mesh.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(19);
    actor.transform.scale = [2, 3, 4];
    actor.components[2]!.properties.cableLength = 10;
    applySceneToBabylonScene(scene, { ...createDefaultScene(), actors: [actor] });
    const scaled = scene.getMeshByName(editorComponentMeshName("rig", "cable"))!;
    expect(scaled.getBoundingInfo().boundingBox.minimumWorld.x).toBeCloseTo(18);
    expect(scaled.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(28);
    expect(scaled.getBoundingInfo().boundingBox.maximumWorld.y).toBeCloseTo(0.2);
    expect(scaled.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(-0.2);
  });

  it("measures the end from the cable itself when its Target Actor is not in the scene", () => {
    const { scene } = setup();
    const actor = createActor("rig", "Rig", { components: [
      { id: "cable", classId: "CableComponent", transform: { ...identitySerializedTransform(), position: [0, 30, 0] }, properties: { targetActorId: "gone", endPosition: [5, 0, 0], cableLength: 5, cableWidth: 0.4, numSegments: 2, numSides: 4 } },
    ] });
    applySceneToBabylonScene(scene, { ...createDefaultScene(), actors: [actor] });
    const { minimumWorld, maximumWorld } = scene.getMeshByName(editorComponentMeshName("rig", "cable"))!.getBoundingInfo().boundingBox;
    expect([minimumWorld.x, maximumWorld.x, minimumWorld.y, maximumWorld.y].map((value) => Number(value.toFixed(3)))).toEqual([0, 5, 29.8, 30.2]);
  });

  it("coalesces pending packets and samples the actor frame across skipped and sleeping frames", () => {
    const { scene } = setup();
    const mesh = createCableMesh(scene, "cable", { numSegments: 2, numSides: 4, cableWidth: 0.4 }, 1);
    const upload = vi.spyOn(mesh, "updateVerticesData");
    const positionUploads = () => upload.mock.calls.filter(([kind]) => kind === VertexBuffer.PositionKind);
    applyCableFrame(scene, packet(1, [0, 0, 0, 1, 0, 0, 2, 0, 0]), 1);
    applyCableFrame(scene, packet(1, [0, 4, 0, 1, 4, 0, 2, 4, 0]), 4);
    applyCableFrame(scene, packet(1, [0, 8, 0, 1, 8, 0, 2, 8, 0]), 8);
    expect(upload).not.toHaveBeenCalled();
    sampleCableFrame(scene, 4);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(3.8);
    expect(positionUploads()).toHaveLength(1);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(positionUploads()).toHaveLength(1);
    // No packet at frame 6: sleeping particles retain their last frame-4 pose.
    sampleCableFrame(scene, 6);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(3.8);
    expect(positionUploads()).toHaveLength(1);
    sampleCableFrame(scene, 8);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(7.8);
    // Future packets wrapping the bounded history cannot evict the shape drawn for this frame.
    for (let frame = 9; frame < 30; frame++) applyCableFrame(scene, packet(1, [0, frame, 0, 1, frame, 0, 2, frame, 0]), frame);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(7.8);
    sampleCableFrame(scene, 31);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(28.8);
    const sleepingUploads = upload.mock.calls.length;
    sampleCableFrame(scene, 32);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(upload.mock.calls).toHaveLength(sleepingUploads);
    upload.mockRestore();
  });

  it("pins attached endpoints to sampled actor poses when the retained particle history has advanced", () => {
    const { scene } = setup();
    const start = new Mesh("start", scene), end = new Mesh("end", scene);
    start.position.set(10, 5, 0); end.position.set(16, 5, 0);
    const mesh = createCableMesh(scene, "cable", { numSegments: 2, numSides: 4, cableWidth: 0.4 }, 1, (slot) => slot === 3 ? start : end);
    applyCableFrame(scene, packet(1, [100, 50, 0, 101, 50, 0, 102, 50, 0], [3, 4, 1, 0, 0, -1, 0, 0]), 30);
    sampleCableFrame(scene, 2);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    // Opposite ring vertices average to the particle, independent of its tangent.
    expect((positions[0]! + positions[6]!) / 2).toBeCloseTo(11);
    expect((positions[1]! + positions[7]!) / 2).toBeCloseTo(5);
    expect((positions[30]! + positions[36]!) / 2).toBeCloseTo(15);
    expect((positions[31]! + positions[37]!) / 2).toBeCloseTo(5);
  });

  it("winds tube faces outward, including world-space tubes under a mirrored parent", () => {
    const { scene } = setup();
    for (const [id, scaleX] of [[1, 1], [2, -1]] as const) {
      const mesh = createCableMesh(scene, `cable-${id}`, { numSegments: 3, numSides: 6, cableWidth: 0.4 }, id);
      const parent = new TransformNode(`parent-${id}`, scene);
      parent.scaling.set(scaleX, 1, 1);
      mesh.parent = parent;
      applyCableFrame(scene, packet(id, [0, 0, 0, 1, 0.5, 0, 2, 0.5, 0.5, 3, 0, 1]), id);
      scene.onBeforeRenderObservable.notifyObservers(scene);
      const local = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const world = mesh.computeWorldMatrix(true);
      const positions: number[] = [];
      for (let offset = 0; offset < local.length; offset += 3) positions.push(...Vector3.TransformCoordinates(Vector3.FromArray(local, offset), world).asArray());
      const faceNormals: number[] = [];
      VertexData.ComputeNormals(positions, mesh.getIndices()!, faceNormals);
      const axis = ringCenters(mesh, 6);
      // Babylon culls the opposite winding when the world determinant is negative.
      const facing = world.determinant() < 0 ? -1 : 1;
      for (let vertex = 0; vertex < positions.length / 3; vertex++) {
        const outward = Vector3.FromArray(positions, vertex * 3).subtract(axis[Math.floor(vertex / 7)]!);
        expect(facing * Vector3.Dot(Vector3.FromArray(faceNormals, vertex * 3), outward)).toBeGreaterThan(0);
      }
    }
  });

  it("previews the settled length and sags along scene gravity", () => {
    const { scene } = setup();
    for (const [gravity, sagAxis] of [[[0, -981, 0], 1], [[0, 0, -981], 2]] as const) {
      applySceneToBabylonScene(scene, ropeScene({ numSegments: 16 }, [300, 0, 0], [...gravity]));
      const mesh = scene.getMeshByName(editorComponentMeshName("rope", "cable")) as Mesh;
      const axis = ringCenters(mesh, 4);
      // The default 4 m of cable.
      expect(polylineLength(axis) / 400).toBeGreaterThan(0.98);
      expect(polylineLength(axis) / 400).toBeLessThan(1.02);
      // Catenary for level pins 3 m apart with 4 m of cable: 1.177 m deep (to 5 mm, as at metre scale).
      expect(axis[8]!.asArray()[sagAxis]).toBeCloseTo(-117.7, 0);
      expect(axis[8]!.asArray()[3 - sagAxis]).toBeCloseTo(0, 3);
    }
  });

  it("hangs in Earth's gravity until its first packet or a Scene's own gravity", () => {
    const { scene } = setup();
    // As strong a push to the side as gravity's pull: 4 m of cable between pins 3 m apart hangs 1.177 m out at 45°.
    const mesh = createCableMesh(scene, "cable", { endPosition: [300, 0, 0], numSegments: 16, numSides: 4, cableForce: [0, 0, 981] });
    const middle = ringCenters(mesh, 4)[8]!;
    expect(middle.y).toBeCloseTo(-83.2, 0);
    expect(middle.z).toBeCloseTo(83.2, 0);
  });

  it("simulates editor cables toward a target dragged without a document apply, then sleeps without uploads", () => {
    const { scene } = setup();
    const sync = new EditorSceneSync(scene);
    sync.apply(ropeScene({}));
    const mesh = scene.getMeshByName(editorComponentMeshName("rope", "cable")) as Mesh;
    let now = 0;
    const settle = (frames: number) => { for (let frame = 0; frame < frames; frame++) stepEditorCables(scene, now += 1000 / 60); };
    settle(600);
    const hook = sync.meshForActor("hook")!;
    unfreezeActorWorldMatrix(hook); // As a gizmo drag does.
    hook.position.set(300, 200, 0);
    expect(stepEditorCables(scene, now += 1000 / 60)).toBe(true);
    const moved = ringCenters(mesh, 4);
    expect(moved.at(-1)!.asArray().map((value) => Number(value.toFixed(4)))).toEqual([300, 200, 0]);
    settle(600);
    const upload = vi.spyOn(mesh, "updateVerticesData");
    let changed = false;
    for (let frame = 0; frame < 30; frame++) changed = stepEditorCables(scene, now += 1000 / 60) || changed;
    expect(changed).toBe(false);
    expect(upload).not.toHaveBeenCalled();
    upload.mockRestore();
    sync.dispose();
  });

  it("simulates a default Self cable dragged with its own actor, then sleeps without uploads even with Enable Collision on", () => {
    const { scene } = setup();
    // No Target Actor or Component: both ends ride the cable's own actor. The
    // editor has no physics world, so an Enable Collision cable must still sleep.
    const actor = createActor("rope", "Rope", { components: [{ id: "cable", classId: "CableComponent", properties: { numSides: 4, enableCollision: true } }] });
    const sync = new EditorSceneSync(scene);
    sync.apply({ ...createDefaultScene(), actors: [actor] });
    const mesh = scene.getMeshByName(editorComponentMeshName("rope", "cable")) as Mesh;
    let now = 0;
    const step = (frames: number) => {
      let changed = false;
      for (let frame = 0; frame < frames; frame++) changed = stepEditorCables(scene, now += 1000 / 60) || changed;
      return changed;
    };
    step(600);
    const owner = sync.meshForActor("rope")!;
    unfreezeActorWorldMatrix(owner); // As a gizmo drag does.
    // Drag 1.5 m along z over half a second; each frame's move is drag motion.
    let changed = false;
    for (let frame = 1; frame <= 30; frame++) {
      owner.position.set(0, 0, 5 * frame);
      changed = step(1) || changed;
    }
    expect(changed).toBe(true);
    const dragged = ringCenters(mesh, 4);
    const rounded = (point: Vector3) => point.asArray().map((value) => Number(value.toFixed(4)) + 0); // + 0 folds -0.
    expect(rounded(dragged[0]!)).toEqual([0, 0, 150]);
    expect(rounded(dragged.at(-1)!)).toEqual([300, 0, 150]);
    // The interior trails the pins instead of moving rigidly with the actor.
    expect(dragged[8]!.z).toBeLessThan(140);
    step(600);
    expect(ringCenters(mesh, 4)[8]!.z).toBeCloseTo(150, 0);
    const upload = vi.spyOn(mesh, "updateVerticesData");
    expect(step(30)).toBe(false);
    expect(upload).not.toHaveBeenCalled();
    upload.mockRestore();
    sync.dispose();
  });

  it("carries an editor cable through a typed Location edit or a snapped jump instead of whipping it", () => {
    const { scene } = setup();
    const sync = new EditorSceneSync(scene);
    sync.apply(ropeScene({}));
    const mesh = scene.getMeshByName(editorComponentMeshName("rope", "cable")) as Mesh;
    let now = 0;
    const peakMid = (frames: number) => {
      let peak = -Infinity;
      for (let frame = 0; frame < frames; frame++) {
        stepEditorCables(scene, now += 1000 / 60);
        peak = Math.max(peak, ringCenters(mesh, 4)[8]!.y);
      }
      return peak;
    };
    peakMid(600);
    // Details raises the cable's owner by 1 m (a document apply).
    const raised = ropeScene({});
    raised.actors[0]!.transform.position = [0, 100, 0];
    sync.apply(raised);
    expect(ringCenters(mesh, 4)[0]!.y).toBeCloseTo(100, 2);
    // The midpoint stays below the lower pin; fed as motion it would fly above both.
    expect(peakMid(600)).toBeLessThan(0);
    // A snapped gizmo step jumps the hook by a whole metre between frames.
    const hook = sync.meshForActor("hook")!;
    unfreezeActorWorldMatrix(hook);
    hook.position.set(300, 100, 0);
    expect(peakMid(600)).toBeLessThan(100);
    expect(ringCenters(mesh, 4).at(-1)!.y).toBeCloseTo(100, 2);
    sync.dispose();
  });

  it("rebuilds an editor cable for Material edits, so clearing the Material drops it, without resetting the swing", () => {
    const { scene } = setup();
    const materials: Record<string, StandardMaterial> = { rope: new StandardMaterial("rope", scene), steel: new StandardMaterial("steel", scene) };
    const sync = new EditorSceneSync(scene, undefined, { resolveMaterial: (guid) => materials[guid] ?? null });
    const name = editorComponentMeshName("rope", "cable");
    sync.apply(ropeScene({ materialGuid: "rope" }));
    expect(scene.getMeshByName(name)!.material).toBe(materials.rope);
    let now = 0;
    for (let frame = 0; frame < 120; frame++) stepEditorCables(scene, now += 1000 / 60);
    const hook = sync.meshForActor("hook")!;
    unfreezeActorWorldMatrix(hook);
    hook.position.set(300, 150, 0);
    for (let frame = 0; frame < 8; frame++) stepEditorCables(scene, now += 1000 / 60);
    const swinging = ringCenters(scene.getMeshByName(name) as Mesh, 4);
    sync.apply(ropeScene({ materialGuid: "steel" }, [300, 150, 0]));
    const rebuilt = scene.getMeshByName(name) as Mesh;
    expect(rebuilt.material).toBe(materials.steel);
    const shown = ringCenters(rebuilt, 4);
    for (let ring = 1; ring < swinging.length - 1; ring++) expect(Vector3.Distance(shown[ring]!, swinging[ring]!)).toBeLessThan(1e-2);
    sync.apply(ropeScene({ materialGuid: null }, [300, 150, 0]));
    expect(scene.getMeshByName(name)!.material).toBeNull();
    sync.dispose();
  });

  it("keeps a swinging editor cable's state through property-only edits", () => {
    const { scene } = setup();
    const sync = new EditorSceneSync(scene);
    sync.apply(ropeScene({}));
    const mesh = scene.getMeshByName(editorComponentMeshName("rope", "cable")) as Mesh;
    const geometry = mesh.geometry;
    let now = 0;
    for (let frame = 0; frame < 120; frame++) stepEditorCables(scene, now += 1000 / 60);
    const hook = sync.meshForActor("hook")!;
    unfreezeActorWorldMatrix(hook);
    hook.position.set(300, 150, 0);
    for (let frame = 0; frame < 8; frame++) stepEditorCables(scene, now += 1000 / 60);
    const swinging = ringCenters(mesh, 4);
    // The drag commits with a wider tube and more damping.
    sync.apply(ropeScene({ cableWidth: 20, damping: 0.1 }, [300, 150, 0]));
    expect(scene.getMeshByName(mesh.name)).toBe(mesh);
    expect(mesh.geometry).toBe(geometry);
    const rebound = ringCenters(mesh, 4);
    for (let ring = 1; ring < swinging.length - 1; ring++) expect(Vector3.Distance(rebound[ring]!, swinging[ring]!)).toBeLessThan(1e-2);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    expect(Vector3.Distance(Vector3.FromArray(positions, 0), Vector3.FromArray(positions, 6))).toBeCloseTo(20, 2);
    sync.dispose();
  });
});
