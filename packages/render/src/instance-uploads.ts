import type { Buffer } from "@babylonjs/core/Buffers/buffer";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { framePoses, heldWorldMatrix } from "./settled-poses";

/**
 * What each instanced batch's buffers hold, so a batch drawn again with the same data uploads nothing, in this Engine
 * frame or a later one (the patch hook `Scene._instanceUploads`, called from Babylon's `Mesh._updateInstancedBuffers` and
 * `Mesh._processInstancedBuffers`). On WebGL every pass of a frame draws a source's instances from one buffer (the mono
 * instance storage), and Babylon fills and uploads it at each draw: the geometry pass and the objects pass wrote the same
 * bytes twice, the second time into a buffer the frame had already drawn from, which on ANGLE over Metal costs a fresh
 * buffer or a wait; and a batch that stands still wrote them in every frame.
 *
 * The world rows are decided from what produced them, without reading them back: the same buffer, the source drawing
 * itself or not, the same instances in the same order, each world matrix (the source's too) unchanged since the upload,
 * and the same floating-origin offset, which Large World Rendering takes from each pass's camera. The Scene's render
 * change journal names the matrices that changed (`RenderChange.Transform`, which the frame's mesh loop notes as it
 * recomputes them), so a batch none of whose members it named, drawn for the same camera, compares its list alone, each
 * entry a pointer: asking ten thousand instances for their matrices, twice a frame, cost more than anything else a still
 * batch did. A named instance marks its source's batch and those of its source's levels of detail. A batch it named compares every matrix's `updateFlag`, as one holding a class of its own does, and each draw
 * asks one instance in `CHECK_STRIDE` whatever the journal says (`instanceUploadHeals`, which must stay 0). A
 * view-dependent order (`Mesh.INSTANCEDMESH_SORT_TRANSPARENT`) or previous-world rows always upload. The record is
 * replaced at every upload, and dropped by one it did not fill (a manual or frozen batch's), so it always says what the
 * buffer holds. A restored context's batches make new buffers (`Mesh._rebuild`), which no record names.
 *
 * Per-instance attributes (`registerInstancedBuffer`) have no producer to ask: their values are compared, bit for bit,
 * with the copy of what the buffer received, over the floats this draw wrote.
 */

/** The instance storage Babylon fills (a batch's `parent`): its world rows and their buffer. */
interface InstanceStorage {
  instancesBuffer: Buffer | null;
  instancesData: Float32Array;
}

/** Each draw reads the matrix of one instance in this many again, though the journal named none of its batch. */
const CHECK_STRIDE = 32;

interface Rows {
  /** The journal named a member since the matrices were last compared, or cannot name them all. */
  moved: boolean;
  /** Every instance is of a class whose recomputed matrices the journal hears. */
  followed: boolean;
  /** The Scene reader's `epoch` when the matrices were last compared. */
  epoch: number;
  phase: number;
  /** The camera they were compared for: a billboard's matrix is another one for each, which only asking computes. */
  camera: Camera | null;
  buffer: unknown;
  renderSelf: boolean;
  /** The world matrix flags of the source (when it draws itself) and of each instance, in order. */
  selfFlag: number;
  instances: AbstractMesh[];
  flags: number[];
  x: number;
  y: number;
  z: number;
}

interface Attributes {
  /** The data array the buffer was last filled from, and its bits. */
  data: Float32Array;
  bits: Uint32Array;
  /** The bits it held at that upload. */
  copy: Uint32Array;
}

const rows = new WeakMap<object, Rows>();
const attributes = new WeakMap<object, Attributes>();

const worldFlag = (mesh: AbstractMesh): number => heldWorldMatrix(mesh).updateFlag;

let heals = 0;
/** Kept rows an unnamed matrix change was found in since the page loaded: a change the journal missed. */
export function instanceUploadHeals(): number {
  return heals;
}

/** The source whose instances `mesh` draws: itself, or, for a level of detail, the source it is a level of. */
const sourceOf = (mesh: AbstractMesh): AbstractMesh => (mesh as unknown as { _masterMesh?: AbstractMesh | null })._masterMesh ?? mesh;

/** One Scene's moved instances: marks the records of the batches each may draw in, its source's and its source's levels'. */
class MovedInstances {
  /** Moves on when the reader fell behind: every record compares its matrices again. */
  epoch = 0;
  private readonly bySource = new WeakMap<AbstractMesh, Set<Rows>>();
  private readonly reader: RenderChangeReader;

  constructor(scene: Scene) {
    this.reader = openRenderChangeReader(scene, RenderChange.Transform);
    // Every frame reads it, one that draws no batch too: an unread journal keeps its entries, and their nodes.
    scene.onBeforeRenderObservable.add(() => this.drain());
  }

  private readonly visit = (node: Node): void => {
    const records = this.bySource.get(node instanceof InstancedMesh ? node.sourceMesh : node as AbstractMesh);
    if (records) for (const record of records) record.moved = true;
  };

  drain(): void {
    if (this.reader.pending() && !this.reader.drain(this.visit)) this.epoch += 1;
  }

  follow(mesh: AbstractMesh, record: Rows): void {
    const source = sourceOf(mesh), records = this.bySource.get(source);
    if (records) records.add(record);
    else this.bySource.set(source, new Set([record]));
  }

  /** The rows of `mesh`'s batch came from elsewhere: its record is no more. */
  forget(mesh: AbstractMesh, record: Rows): void {
    this.bySource.get(sourceOf(mesh))?.delete(record);
  }
}
const movedInstances = new WeakMap<Scene, MovedInstances>();

const NO_INSTANCES: readonly AbstractMesh[] = [];

/** Whether `record`'s rows are those of this draw, each world matrix read as it is where `held`, else asked for as Babylon's fill does. */
function holds(record: Rows, mesh: AbstractMesh, instances: readonly AbstractMesh[], renderSelf: boolean, scene: Scene, offset: Vector3,
  held: boolean): boolean {
  const kept = record.instances, flags = record.flags, count = instances.length;
  if (record.renderSelf !== renderSelf || count !== kept.length || offset.x !== record.x || offset.y !== record.y || offset.z !== record.z) return false;
  const moved = movedInstances.get(scene);
  moved?.drain();
  if (!moved || record.moved || !record.followed || record.epoch !== moved.epoch || record.camera !== scene.activeCamera) {
    if (renderSelf && mesh.getWorldMatrix().updateFlag !== record.selfFlag) return false;
    for (let index = 0; index < count; index++) {
      const instance = instances[index]!;
      if (instance !== kept[index] || (held ? worldFlag(instance) : instance.getWorldMatrix().updateFlag) !== flags[index]) return false;
    }
    // Asking recomputed what had changed and notes it: every matrix is compared.
    moved?.drain();
    record.moved = false;
    record.epoch = moved?.epoch ?? 0;
    record.camera = scene.activeCamera;
    return true;
  }
  for (let index = 0; index < count; index++) if (instances[index] !== kept[index]) return false;
  const phase = record.phase = (record.phase + 1) % CHECK_STRIDE;
  for (let index = phase; index < count; index += CHECK_STRIDE)
    if (instances[index]!.getWorldMatrix().updateFlag !== flags[index]) {
      heals += 1;
      return false;
    }
  return true;
}

/**
 * Fills and uploads `storage`'s rows as Babylon's `_updateInstancedBuffers` does, from the matrices the frame's mesh loop
 * left (`framePoses`) instead of asking each instance for its own, and records them. The instance count.
 */
function refill(mesh: AbstractMesh, storage: InstanceStorage, instances: readonly AbstractMesh[], renderSelf: boolean, offset: Vector3): number {
  const data = storage.instancesData, { x, y, z } = offset;
  let at = 0;
  for (let index = renderSelf ? -1 : 0; index < instances.length; index++) {
    const world = heldWorldMatrix(index < 0 ? mesh : instances[index]!).m;
    for (let value = 0; value < 16; value++) data[at + value] = world[value]!;
    data[at + 12] = world[12]! - x;
    data[at + 13] = world[13]! - y;
    data[at + 14] = world[14]! - z;
    at += 16;
  }
  const count = instances.length + (renderSelf ? 1 : 0);
  storage.instancesBuffer!.updateDirectly(data, 0, count);
  instanceUploads.uploaded(mesh, storage, instances, renderSelf, true);
  return count;
}

/** The hook Babylon's patched instancing calls; one per process, installed on each drawn Scene. */
export const instanceUploads = {
  /**
   * The instance count the buffer holds this draw's rows for (nothing left to fill or upload), else -1: when it holds
   * exactly those already, or after writing them here where the frame's matrices are known to be current (`refill`).
   */
  kept(mesh: AbstractMesh, storage: object, instances: readonly AbstractMesh[] | null | undefined, renderSelf: boolean): number {
    const record = rows.get(storage);
    const scene = mesh.getScene();
    if (!record || record.buffer !== (storage as InstanceStorage).instancesBuffer ||
      scene.needsPreviousWorldMatrices || Mesh.INSTANCEDMESH_SORT_TRANSPARENT) return -1;
    const listed = instances ?? NO_INSTANCES, offset = scene.floatingOriginOffset, poses = framePoses(scene);
    // A restless member is asked: it may turn to this pass's camera.
    const held = poses !== null && !poses.restlessBatches.has(sourceOf(mesh));
    if (holds(record, mesh, listed, renderSelf, scene, offset, held)) return listed.length + (renderSelf ? 1 : 0);
    return held ? refill(mesh, storage as InstanceStorage, listed, renderSelf, offset) : -1;
  },

  /**
   * After an upload of `storage`'s rows: `filled` when this draw filled them (then they are recorded), false when they
   * came from elsewhere (a manual or frozen batch), which leaves nothing recorded.
   */
  uploaded(mesh: AbstractMesh, storage: object, instances: readonly AbstractMesh[] | null | undefined, renderSelf: boolean, filled: boolean): void {
    let record = rows.get(storage);
    if (!filled) {
      rows.delete(storage);
      if (record) movedInstances.get(mesh.getScene())?.forget(mesh, record);
      return;
    }
    if (!record) {
      record = { moved: false, followed: false, epoch: 0, phase: 0, camera: null, buffer: null, renderSelf: false, selfFlag: 0, instances: [], flags: [], x: 0, y: 0, z: 0 };
      rows.set(storage, record);
    }
    const count = instances?.length ?? 0;
    record.buffer = (storage as InstanceStorage).instancesBuffer;
    record.renderSelf = renderSelf;
    record.selfFlag = mesh.getWorldMatrix().updateFlag;
    record.instances.length = record.flags.length = count;
    let followed = true;
    for (let index = 0; index < count; index++) {
      const instance = instances![index]!;
      record.instances[index] = instance;
      // The matrix this upload's fill read.
      record.flags[index] = worldFlag(instance);
      if (Object.getPrototypeOf(instance) !== InstancedMesh.prototype) followed = false;
    }
    const scene = mesh.getScene();
    // From a Scene's first batch on: one without instances keeps no reader.
    let moved = movedInstances.get(scene);
    if (!moved) movedInstances.set(scene, (moved = new MovedInstances(scene)));
    // What the fill recomputed is in the rows; what is noted from here on is not.
    moved.drain();
    moved.follow(mesh, record);
    record.moved = false;
    record.followed = followed;
    record.epoch = moved.epoch;
    record.camera = scene.activeCamera;
    const offset = scene.floatingOriginOffset;
    record.x = offset.x;
    record.y = offset.y;
    record.z = offset.z;
  },

  /**
   * Whether `buffer` (a per-instance attribute's) already holds `data`'s first `used` floats from an earlier upload;
   * otherwise records them as what the upload about to follow writes. Floats past `used` were not written by this
   * draw, so they still hold what the buffer received.
   */
  attributesKept(_mesh: AbstractMesh, buffer: object, data: Float32Array, used: number): boolean {
    let record = attributes.get(buffer);
    if (record && record.data === data) {
      const bits = record.bits, copy = record.copy;
      let same = true;
      for (let index = 0; index < used; index++) if (bits[index] !== copy[index]) { same = false; break; }
      if (same) return true;
    }
    if (!record || record.data !== data) {
      record = { data, bits: new Uint32Array(data.buffer, data.byteOffset, data.length), copy: new Uint32Array(data.length) };
      attributes.set(buffer, record);
    }
    // The whole array is uploaded.
    record.copy.set(record.bits);
    return false;
  },
};

/** Lets `scene`'s instanced batches skip the uploads whose data their buffers already hold. */
export function installInstanceUploads(scene: Scene): void {
  scene._instanceUploads = instanceUploads;
}
