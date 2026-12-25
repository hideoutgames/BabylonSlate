import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
// Registers the instancing members on Mesh (`registerInstancedBuffer`, `_processInstancedBuffers`).
import "@babylonjs/core/Meshes/instancedMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { installInstanceUploads, instanceUploadHeals, instanceUploads } from "./instance-uploads";
import { computeOnlyUnsettledPoses } from "./settled-poses";

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

type Storage = { instancesData: Float32Array; instancesBuffer: object };
type Uploads = { rows: number; tints: number };

/** A box drawn with two instances, each with a per-instance value, through Babylon's hardware instancing. */
function host(install = true) {
  const engine = new NullEngine();
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine);
  new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  if (install) installInstanceUploads(scene);
  const box = MeshBuilder.CreateBox("box", {}, scene);
  box.registerInstancedBuffer("tint", 1);
  box.instancedBuffers.tint = 0;
  const instances = [1, 2].map((value) => {
    const instance = box.createInstance(`copy ${value}`);
    instance.position.x = value * 2;
    instance.instancedBuffers.tint = value;
    return instance;
  });
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const storage = () => (box as unknown as { _instanceDataStorage: { dataStorageRenderPass: Storage } })._instanceDataStorage.dataStorageRenderPass;
  const tints = () => (box as unknown as { _userInstancedBuffersStorage: { data: Record<string, Float32Array> } })._userInstancedBuffersStorage.data.tint;
  // Uploads into the instance rows' buffer and the tint attribute's, by the data each is filled from.
  const uploads: Uploads = { rows: 0, tints: 0 };
  vi.spyOn(engine, "updateDynamicVertexBuffer").mockImplementation((_buffer, data) => {
    if (data === storage().instancesData) uploads.rows += 1;
    else if (data === tints()) uploads.tints += 1;
  });
  type Internals = {
    _registerInstanceForRenderId(instance: InstancedMesh, renderId: number): void;
    _getInstancesRenderList(subMeshId: number): unknown;
    _renderWithInstances(subMesh: SubMesh, fillMode: number, batch: unknown, effect: undefined, engine: NullEngine): void;
  };
  /**
   * One pass drawing the batch as a frame graph pass does: a render id of its own, its visible instances registered for
   * it, then Babylon's instanced draw of the box's sub-mesh (no Effect: the buffers are filled and uploaded, nothing drawn).
   */
  const draw = (drawn: Mesh = box) => {
    scene.incrementRenderId();
    const internals = drawn as unknown as Internals;
    for (const instance of instances) if (instance.isVisible) internals._registerInstanceForRenderId(instance, scene.getRenderId());
    const subMesh = drawn.subMeshes[0]!;
    internals._renderWithInstances(subMesh, Material.TriangleFillMode, internals._getInstancesRenderList(subMesh._id), undefined, engine);
  };
  /** What a frame's mesh loop does before its passes: it computes the world matrix of every mesh that moved. */
  const evaluate = () => { scene.incrementRenderId(); for (const mesh of scene.meshes) mesh.computeWorldMatrix(); };
  const nextFrame = () => { engine.endFrame(); engine.beginFrame(); };
  return { evaluate, engine, scene, box, instances, uploads, draw, nextFrame, storage };
}

describe("instance uploads", () => {
  it("uploads the rows of instances drawn at a level of detail when one moves, and nothing while they stand still", () => {
    // The break: a moved instance names its source, whose level's rows then stayed where they were for up to 32 draws.
    const { scene, box, instances, evaluate, draw, nextFrame } = host();
    computeOnlyUnsettledPoses(scene);
    const level = MeshBuilder.CreateBox("level", {}, scene);
    box.addLODLevel(5, level);
    // As a pool group's levels are: they draw the members alone.
    level.isVisible = false;
    const rows = () => (level as unknown as { _instanceDataStorage: { dataStorageRenderPass: Storage } })._instanceDataStorage.dataStorageRenderPass.instancesData;
    const recorded = vi.spyOn(instanceUploads, "uploaded");
    const heals = instanceUploadHeals();
    evaluate();
    draw(level);
    for (let frame = 0; frame < 3; frame++) { nextFrame(); evaluate(); draw(level); }
    expect(recorded).toHaveBeenCalledTimes(1);
    for (let step = 1; step <= 3; step++) {
      instances[1]!.position.x = 10 * step;
      nextFrame();
      evaluate();
      draw(level);
      expect(rows()[16 + 12]).toBe(10 * step);
    }
    expect(recorded).toHaveBeenCalledTimes(4);
    expect(instanceUploadHeals()).toBe(heals);
  });

  it("uploads nothing for a batch that stands still, in the same frame or a later one, and every draw without the record", () => {
    for (const install of [true, false]) {
      const { uploads, draw, nextFrame, instances, evaluate } = host(install);
      draw();
      draw();
      uploads.rows = uploads.tints = 0;
      draw();
      nextFrame();
      draw();
      draw();
      expect(uploads, `installed ${install}`).toEqual(install ? { rows: 0, tints: 0 } : { rows: 3, tints: 3 });
      // One that moves in a later frame, or whose value changes, uploads that once.
      nextFrame();
      instances[0]!.position.x += 1;
      evaluate();
      draw();
      draw();
      expect(uploads, `installed ${install}`).toEqual(install ? { rows: 1, tints: 0 } : { rows: 5, tints: 5 });
      nextFrame();
      instances[1]!.instancedBuffers.tint = 9;
      draw();
      draw();
      expect(uploads, `installed ${install}`).toEqual(install ? { rows: 1, tints: 1 } : { rows: 7, tints: 7 });
    }
  });

  it("gives a rebuilt batch's new buffers their rows and values, whatever the old ones held", () => {
    const { engine, uploads, draw, nextFrame, box, storage } = host();
    draw();
    nextFrame();
    draw();
    const old = storage().instancesBuffer;
    const created = vi.spyOn(engine, "createDynamicVertexBuffer");
    // What a restored graphics context does to every mesh.
    (box as unknown as { _rebuild(): void })._rebuild();
    nextFrame();
    uploads.rows = uploads.tints = 0;
    draw();
    expect(storage().instancesBuffer).not.toBe(old);
    // Each new buffer is made from the draw's data.
    expect(created.mock.calls.map(([data]) => data)).toContain(storage().instancesData);
    expect(created).toHaveBeenCalledTimes(2);
    expect([...storage().instancesData.subarray(0, 48)].filter((_, index) => index % 16 === 12)).toEqual([0, 2, 4]);
  });

  it("uploads the rows again when an instance moves between two draws of a frame, and only the rows", () => {
    const { uploads, draw, nextFrame, instances, evaluate } = host();
    draw();
    nextFrame();
    draw();
    uploads.rows = uploads.tints = 0;
    instances[1]!.position.y += 1;
    evaluate();
    draw();
    expect(uploads).toEqual({ rows: 1, tints: 0 });
  });

  it("uploads the values again when one changes between two draws of a frame, and only the values", () => {
    const { uploads, draw, nextFrame, instances } = host();
    draw();
    nextFrame();
    draw();
    uploads.rows = uploads.tints = 0;
    instances[0]!.instancedBuffers.tint = 7;
    draw();
    expect(uploads).toEqual({ rows: 0, tints: 1 });
    // Negative zero is another value: its bits differ.
    instances[0]!.instancedBuffers.tint = 0;
    draw();
    instances[0]!.instancedBuffers.tint = -0;
    draw();
    expect(uploads.tints).toBe(3);
  });

  it("uploads the rows again when the source moves, an instance hides, or the instances come in another order", () => {
    const { uploads, draw, nextFrame, box, instances, storage, evaluate } = host();
    draw();
    nextFrame();
    draw();
    uploads.rows = 0;
    box.position.z += 1;
    evaluate();
    draw();
    expect(uploads.rows).toBe(1);
    instances[0]!.isVisible = false;
    draw();
    expect(uploads.rows).toBe(2);
    // The same instances listed in another order (another pass's cull) hold other rows.
    const reversed = [...instances].reverse();
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(-1);
    instanceUploads.uploaded(box, storage(), instances, true, true);
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(3);
    expect(instanceUploads.kept(box, storage(), reversed, true)).toBe(-1);
    expect(instanceUploads.kept(box, storage(), instances, false)).toBe(-1);
  });

  it("keeps no rows across another camera's floating origin, previous-world rows, a view-dependent order or a fill from elsewhere", () => {
    const { box, instances, storage, scene, draw } = host();
    draw();
    const record = () => instanceUploads.uploaded(box, storage(), instances, true, true);
    record();
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(3);
    // Large World Rendering subtracts each pass's camera position from the rows.
    const offset = new Vector3(5, 0, 0);
    vi.spyOn(scene, "floatingOriginOffset", "get").mockReturnValue(offset);
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(-1);
    record();
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(3);
    scene.needsPreviousWorldMatrices = true;
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(-1);
    scene.needsPreviousWorldMatrices = false;
    Mesh.INSTANCEDMESH_SORT_TRANSPARENT = true;
    try { expect(instanceUploads.kept(box, storage(), instances, true)).toBe(-1); }
    finally { Mesh.INSTANCEDMESH_SORT_TRANSPARENT = false; }
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(3);
    // A manual or frozen batch's upload, which this record did not fill, leaves it saying nothing.
    instanceUploads.uploaded(box, storage(), instances, true, false);
    expect(instanceUploads.kept(box, storage(), instances, true)).toBe(-1);
  });

  describe("in a frame whose mesh loop has run", () => {
    /** The rows' translations, as Babylon's own fill writes them when `own` (no record). */
    const run = (own: boolean) => {
      const h = host(!own);
      const { scene, instances, box, draw, nextFrame } = h;
      if (!own) computeOnlyUnsettledPoses(scene);
      const loop = () => {
        scene.incrementRenderId();
        if (own) for (const mesh of scene.meshes) mesh.computeWorldMatrix();
        else scene.getActiveMeshCandidates();
      };
      const frames: number[][] = [];
      const frame = (change: () => void) => {
        nextFrame();
        change();
        loop();
        draw();
        frames.push([...h.storage().instancesData.subarray(0, 48)]);
        scene.onAfterRenderObservable.notifyObservers(scene);
      };
      const parent = new TransformNode("parent", scene);
      frame(() => undefined);
      frame(() => { instances[0]!.position.x += 1; });
      frame(() => { box.position.z = 4; });
      frame(() => { instances[1]!.parent = parent; parent.position.set(7, 8, 9); });
      frame(() => { parent.rotation.y = 0.5; });
      frame(() => { vi.spyOn(scene, "floatingOriginOffset", "get").mockReturnValue(new Vector3(5, 6, 7)); });
      frame(() => { instances[0]!.isVisible = false; });
      frame(() => { instances[0]!.isVisible = true; instances[0]!.scaling.y = 3; });
      return { ...h, frame, frames };
    };

    it("writes the rows Babylon's own fill would, whatever changed", () => {
      expect(run(false).frames).toEqual(run(true).frames);
    });

    it("asks an instance that faces the camera for its matrix in each pass, and the others not at all", () => {
      const { scene, instances, frame, draw, uploads } = run(false);
      instances[0]!.billboardMode = 7;
      frame(() => undefined);
      const other = new FreeCamera("other", new Vector3(40, 30, 0), scene);
      other.setTarget(Vector3.Zero());
      const asked = vi.spyOn(instances[1]!, "getWorldMatrix");
      uploads.rows = 0;
      frame(() => { scene.activeCamera = other; });
      draw();
      expect(uploads.rows).toBe(1);
      instances[0]!.billboardMode = 0;
      frame(() => undefined);
      asked.mockClear();
      uploads.rows = 0;
      frame(() => { instances[0]!.position.x += 1; });
      expect(uploads.rows).toBe(1);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  it("finds a matrix rewritten with nothing noted within its rotating check, and counts it", () => {
    const { uploads, draw, nextFrame, instances } = host();
    draw();
    const heals = instanceUploadHeals();
    uploads.rows = 0;
    // The matrix's own array and flag, past every write the journal hears.
    const world = (instances[0] as unknown as { _worldMatrix: { m: number[]; updateFlag: number; markAsUpdated(): void } })._worldMatrix;
    world.m[12] = 99;
    world.markAsUpdated();
    for (let frame = 0; frame < 32; frame++) { nextFrame(); draw(); }
    expect(uploads.rows).toBe(1);
    expect(instanceUploadHeals() - heals).toBe(1);
  });
});
