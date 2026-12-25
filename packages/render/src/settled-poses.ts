import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { ISmartArrayLike } from "@babylonjs/core/Misc/smartArray";
import type { Scene } from "@babylonjs/core/scene";
import { drawingMesh } from "./instance-source";

/** What Babylon's `computeWorldMatrix` and `isSynchronized` read of a node (9.40 internals). */
type Posed = {
  computeWorldMatrix(): unknown;
  _isSynchronized: unknown;
  _isDirty: boolean;
  _isWorldMatrixFrozen: boolean;
  _billboardMode: number;
  _infiniteDistance: boolean;
  _position: Dirtied; _rotation: Dirtied; _scaling: Dirtied;
  _rotationQuaternion: Dirtied | null | undefined;
  _cache: { billboardMode: number; pivotMatrixUpdated: boolean; worldMatrixCamera: unknown };
  _parentNode: Posed | null | undefined;
  _parentUpdateId: number;
  _childUpdateId: number;
};
type Dirtied = { _isDirty: boolean };
const poses = TransformNode.prototype as unknown as Pick<Posed, "_isSynchronized" | "computeWorldMatrix">;

/** Babylon's test of a node's own pose (`TransformNode._isSynchronized`), false for one that asks more (a billboard's own). */
function ownPoseSettled(node: Posed): boolean {
  const cache = node._cache;
  return node._isSynchronized === poses._isSynchronized && !node._position._isDirty && !node._scaling._isDirty && !node._rotation._isDirty &&
    !node._rotationQuaternion?._isDirty && node._billboardMode === 0 && cache.billboardMode === 0 && !cache.pivotMatrixUpdated && !node._infiniteDistance;
}

/** Whether a node and all it is under hold the world matrices last computed for them (Babylon's `isSynchronized`). */
function settled(node: Posed): boolean {
  for (let at = node; ;) {
    if (!ownPoseSettled(at)) return false;
    const parent = at._parentNode;
    if (!parent) return true;
    if (parent._isDirty || at._parentUpdateId !== parent._childUpdateId) return false;
    at = parent;
  }
}

/** What the rest of Babylon's `computeWorldMatrix` writes, for a node whose own pose is settled (9.40 internals). */
type Followed = Posed & {
  _masterMesh?: unknown;
  _transformToBoneReferal: unknown;
  scalingDeterminant: number;
  ignoreNonUniformScaling: boolean;
  _nonUniformScaling: boolean;
  _scaling: Dirtied & { isNonUniformWithinEpsilon(epsilon: number): boolean };
  _cache: Posed["_cache"] & { infiniteDistance: boolean; parent: unknown };
  _currentRenderId: number;
  _localMatrix: Matrix;
  _worldMatrix: Matrix;
  _absolutePosition: { copyFromFloats(x: number, y: number, z: number): unknown };
  _isAbsoluteSynced: boolean;
  _poseMatrix: unknown;
  _worldMatrixDeterminantIsDirty: boolean;
  onAfterWorldMatrixUpdateObservable: { hasObservers(): boolean };
  _updateNonUniformScalingState(value: boolean): boolean;
  _afterComputeWorldMatrix(): void;
};

/**
 * Babylon's `computeWorldMatrix` for a node whose ancestor alone moved, its own pose and all above it being settled: its
 * local matrix is the one it holds, so its world matrix is that times its parent's, and nothing of its own is composed
 * again. An actor's mesh under its moving root is this case. False, with nothing written, for a node the rest of
 * Babylon's function would treat otherwise: one that hangs from a bone, one somebody observes, one not computed before.
 */
function followParent(mesh: AbstractMesh, renderId: number): boolean {
  const node = mesh as unknown as Followed, parent = node._parentNode as Followed;
  if (node._transformToBoneReferal || node._masterMesh || node.scalingDeterminant !== 1 || !node._poseMatrix ||
    node.onAfterWorldMatrixUpdateObservable.hasObservers()) return false;
  const cache = node._cache, world = node._worldMatrix;
  cache.infiniteDistance = false;
  cache.parent = parent;
  node._currentRenderId = renderId;
  node._childUpdateId += 1;
  node._localMatrix.multiplyToRef(parent._worldMatrix, world);
  node._parentUpdateId = parent._childUpdateId;
  node._updateNonUniformScalingState(!node.ignoreNonUniformScaling && (node._scaling.isNonUniformWithinEpsilon(0.000001) || parent._nonUniformScaling));
  node._afterComputeWorldMatrix();
  const m = world.m;
  node._absolutePosition.copyFromFloats(m[12]!, m[13]!, m[14]!);
  node._isAbsoluteSynced = false;
  node._worldMatrixDeterminantIsDirty = true;
  return true;
}

/**
 * The part of Babylon's per-frame mesh loop that draws read (`Scene._renderWithFrameGraph`): each of the first `count`
 * `meshes`, in order, whose world matrix is not the one its pose and ancestors give has it computed, unless `skips` it.
 * A frozen or settled mesh, which `computeWorldMatrix` would return from unchanged, costs the few fields that say so.
 * `restless` receives those that asking again could change: skipped ones, and those that follow a camera.
 */
export function computeUnsettledPoses(meshes: ArrayLike<AbstractMesh>, count: number, skips?: (mesh: AbstractMesh) => boolean,
  restless?: Set<AbstractMesh>): void {
  /** The last ancestor found settled, which its other children need not ask again. */
  let holder: Posed | null = null;
  const renderId = count > 0 ? meshes[0]!.getScene().getRenderId() : 0;
  for (let index = 0; index < count; index += 1) {
    const mesh = meshes[index]!, node = mesh as unknown as Posed;
    let follows = false;
    if (!node._isDirty && node.computeWorldMatrix === poses.computeWorldMatrix) {
      if (node._isWorldMatrixFrozen) continue;
      const parent = node._parentNode;
      if (node._cache.worldMatrixCamera === undefined && ownPoseSettled(node) && (!parent || (!parent._isDirty && (parent === holder || settled(parent))))) {
        holder = parent ?? null;
        if (!parent || node._parentUpdateId === parent._childUpdateId) continue;
        follows = true;
      }
    }
    if (skips?.(mesh)) {
      restless?.add(mesh);
      continue;
    }
    // It is settled then, as is `holder`: nothing observed it.
    if (follows && followParent(mesh, renderId)) continue;
    mesh.computeWorldMatrix();
    if (restless && (node._isDirty || (!node._isWorldMatrixFrozen && (node._cache.worldMatrixCamera !== undefined || !settled(node))))) restless.add(mesh);
    // It may have recomputed ancestors, and an observer of it moved others.
    holder = null;
  }
}

/** Babylon's gate of the loop: a mesh it leaves out keeps the world matrix it has. */
const leftOut = (mesh: AbstractMesh): boolean =>
  mesh.isBlocked || !mesh.isReady() || !mesh.isEnabled() || mesh.scaling.hasAZeroComponent;

const NO_CANDIDATES: ISmartArrayLike<AbstractMesh> = { data: [], length: 0 };

/** What a frame's mesh loop left of a Scene (`framePoses`). */
export interface FramePoses {
  /** Meshes to ask for their world matrix all the same: left out by the loop, or facing a camera. */
  readonly restless: ReadonlySet<AbstractMesh>;
  /** The sources some restless instance draws through, and the restless meshes themselves. */
  readonly restlessBatches: ReadonlySet<AbstractMesh>;
}
class SceneFramePoses implements FramePoses {
  readonly restless = new Set<AbstractMesh>();
  readonly restlessBatches = new Set<AbstractMesh>();
  /** From the end of the loop to the end of that Scene render. */
  current = false;
  meshes = 0;
}
const scenePoses = new WeakMap<Scene, SceneFramePoses>();

/**
 * While `scene` draws a frame whose mesh loop has run (`computeOnlyUnsettledPoses`): every mesh but the `restless` holds
 * its current world matrix (`heldWorldMatrix`), so a pass over thousands need not have each prove it. Null at any other
 * time, and once a mesh has joined or left since the loop.
 */
export function framePoses(scene: Scene): FramePoses | null {
  const poses = scenePoses.get(scene);
  return poses?.current && poses.meshes === scene.meshes.length ? poses : null;
}

/** The world matrix `mesh` holds, without asking for it to be brought up to date (`framePoses`). */
export function heldWorldMatrix(mesh: AbstractMesh): Matrix {
  return (mesh as unknown as { _worldMatrix: Matrix })._worldMatrix;
}

/**
 * Has `scene`'s frames compute only the world matrices that changed. Babylon's loop asks every mesh for its own through
 * six calls, each frame; here the loop runs as the frame asks for its candidates (`getActiveMeshCandidates`), over the
 * same meshes in the same order, and Babylon's then has none. What else its loop does nothing here reads: vertex
 * totals, the active mark of a frozen mesh list (which no world view has), and intersection triggers, which Haptic
 * never sets. A Scene whose active meshes are frozen keeps Babylon's loop.
 */
export function computeOnlyUnsettledPoses(scene: Scene): void {
  if (scenePoses.has(scene)) return;
  const poses = new SceneFramePoses();
  scenePoses.set(scene, poses);
  const candidates = scene.getActiveMeshCandidates;
  scene.getActiveMeshCandidates = () => {
    const meshes = candidates.call(scene);
    poses.current = false;
    if (poses.restless.size) {
      poses.restless.clear();
      poses.restlessBatches.clear();
    }
    if ((scene as unknown as { _activeMeshesFrozen: boolean })._activeMeshesFrozen) return meshes;
    computeUnsettledPoses(meshes.data, meshes.length, leftOut, poses.restless);
    poses.restless.forEach((mesh) => poses.restlessBatches.add(drawingMesh(mesh)));
    poses.meshes = scene.meshes.length;
    poses.current = true;
    return NO_CANDIDATES;
  };
  scene.onAfterRenderObservable.add(() => { poses.current = false; });
}
