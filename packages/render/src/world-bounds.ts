import type { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { coveredSphereRadius } from "./scaled-sphere-bounds";

/**
 * A mesh's world bounds as ten numbers, for the passes that read those of every mesh that moved: the shadow casters, the
 * frustum cull of a busy list, the occlusion filter. Babylon 9.40 brings a moved mesh's `BoundingInfo` up to date at its
 * next read (`getBoundingInfo`), writing eight corners, three directions, an extent and a centre into fifteen vectors,
 * of which these passes read two; for thousands of movers that was a tenth of the frame. Here a mesh whose update is
 * still due has its numbers computed from its local bounds and world matrix, once a move, and the update stays due: a
 * reader that asks Babylon still gets it.
 *
 * It pays only where nothing else asks Babylon for the mover's bounds in the frame, and the retained frustum cull does:
 * so it answers only in a Scene whose view has let the retained copies go because most of its list moves
 * (`setBoundsInNumbers`), and leaves every mesh to its bounding info in any other.
 *
 * The numbers are the doubles Babylon's update would write (`world-bounds.test.ts`). A coordinate's least corner is the
 * sum of its least products, exactly: rounding never turns a sum's order around.
 */

/** Places in what `worldBounds` gives: the box's minimum and maximum (x, y, z each), the sphere's centre, its radius. */
export const WORLD_BOUNDS_LENGTH = 10;

/** What Babylon 9.40's `getBoundingInfo` decides by. */
type Lazy = {
  _boundingInfo: BoundingInfo | null;
  _boundingInfoIsDirty: boolean;
  _masterMesh?: unknown;
  _worldMatrix: Matrix;
  _updateBoundingInfo: unknown;
  _scene: NumberedScene;
};
type NumberedScene = { _hapticBoundsInNumbers?: boolean };
/**
 * What is kept on a bounding info: its world numbers, the `updateFlag` of the matrix they were computed with (-1: none),
 * and its local box, sphere centre and radius, read once until the box is written. A mesh that moves then costs its
 * info, this and its matrix, not the nine objects its bounds are spread over.
 */
type Kept = { _hapticBounds?: Float64Array; _hapticBoundsFlag?: number; _hapticLocal?: Float64Array | null };
type KeptInfo = BoundingInfo & Kept;
type OwnedBox = { _hapticInfo?: Kept };

const getBoundingInfo = AbstractMesh.prototype.getBoundingInfo;
const updateMesh = (AbstractMesh.prototype as unknown as Lazy)._updateBoundingInfo;
const updateInstance = (InstancedMesh.prototype as unknown as Lazy)._updateBoundingInfo;

/** Whether `worldBounds` answers for `scene`'s moved meshes: its view's cull says so each frame it runs (`RetainedFrustumCull`). */
export function setBoundsInNumbers(scene: Scene, on: boolean): void {
  if (((scene as unknown as NumberedScene)._hapticBoundsInNumbers ?? false) !== on) (scene as unknown as NumberedScene)._hapticBoundsInNumbers = on;
}
export function boundsInNumbers(scene: Scene): boolean {
  return (scene as unknown as NumberedScene)._hapticBoundsInNumbers === true;
}

/** Whether any bounding info has numbers kept: until then a write of a box forgets nothing. */
let keeping = false;
let heard = false;
/** Says that every write of a bounding box runs `forgetWorldBounds` from now on; `worldBounds` keeps nothing before. */
export function hearBoundsWrites(): void {
  heard = true;
}

/** `box` was written: its local bounds may be others. */
export function forgetWorldBounds(box: object): void {
  if (!keeping) return;
  const info = (box as OwnedBox)._hapticInfo;
  if (!info) return;
  info._hapticLocal = null;
  info._hapticBoundsFlag = -1;
}

/** `info`'s local minimum, maximum, sphere centre and sphere radius; null where they are not finite. */
function localBounds(info: KeptInfo): Float64Array | null {
  const { boundingBox: box, boundingSphere: sphere } = info;
  const local = new Float64Array(WORLD_BOUNDS_LENGTH);
  copy(local, box.minimum, 0);
  copy(local, box.maximum, 3);
  copy(local, sphere.center, 6);
  local[9] = sphere.radius;
  for (let index = 0; index < WORLD_BOUNDS_LENGTH; index++) if (!Number.isFinite(local[index])) return null;
  if (heard) {
    keeping = true;
    (box as OwnedBox)._hapticInfo = info;
    info._hapticLocal = local;
  }
  return local;
}

/**
 * `mesh`'s world bounds as `getBoundingInfo()` would hold them now, in one array per bounding info, written over at its
 * next move; null for a mesh to ask itself: one of a Scene that is not read in numbers (`setBoundsInNumbers`), one whose
 * update is not due, which its bounding info answers for as it is, one whose class updates its bounds another way, one without or with locked
 * bounds, a level of detail, a matrix that is not affine, or bounds that are not finite.
 */
export function worldBounds(mesh: AbstractMesh): Float64Array | null {
  const lazy = mesh as unknown as Lazy;
  if (!lazy._boundingInfoIsDirty || lazy._scene._hapticBoundsInNumbers !== true) return null;
  const info = lazy._boundingInfo as KeptInfo | null;
  if (!info || lazy._masterMesh || mesh.getBoundingInfo !== getBoundingInfo) return null;
  let out = info._hapticBounds;
  const world = lazy._worldMatrix;
  if (out && info._hapticBoundsFlag === world.updateFlag) return out;
  const update = lazy._updateBoundingInfo, m = world.m;
  if (info.isLocked || (update !== updateInstance && update !== updateMesh) || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) return null;
  const local = info._hapticLocal ?? localBounds(info);
  if (!local) return null;
  out ??= info._hapticBounds = new Float64Array(WORLD_BOUNDS_LENGTH);
  const x = local[6]!, y = local[7]!, z = local[8]!, radius = local[9]!;
  for (let axis = 0; axis < 3; axis++) {
    const a = m[axis]!, b = m[4 + axis]!, c = m[8 + axis]!, d = m[12 + axis]!;
    const xa = local[0]! * a, xb = local[3]! * a, ya = local[1]! * b, yb = local[4]! * b, za = local[2]! * c, zb = local[5]! * c;
    out[axis] = (xa < xb ? xa : xb) + (ya < yb ? ya : yb) + (za < zb ? za : zb) + d;
    out[3 + axis] = (xa < xb ? xb : xa) + (ya < yb ? yb : ya) + (za < zb ? zb : za) + d;
    out[6 + axis] = x * a + y * b + z * c + d;
  }
  // Where the matrix sends the normal (1, 1, 1), by its largest coordinate.
  const scale = Math.max(Math.abs(m[0]! + m[4]! + m[8]!), Math.abs(m[1]! + m[5]! + m[9]!), Math.abs(m[2]! + m[6]! + m[10]!));
  out[9] = radius === 0 ? 0 : coveredSphereRadius(m, radius, scale * radius);
  info._hapticBoundsFlag = heard ? world.updateFlag : -1;
  return out;
}

/**
 * The world matrix whose translation is the whole world box of `mesh`: a plain `Mesh` without geometry (an actor's root)
 * whose bounds are the point at its origin, as Babylon makes them for one, and not brought up to its last move. Null for
 * any other. Nothing but the shadow casters' union reads such a mesh's box, so its update stays due.
 */
export function pointBounds(mesh: AbstractMesh): ArrayLike<number> | null {
  const lazy = mesh as unknown as Lazy;
  if (!lazy._boundingInfoIsDirty || Object.getPrototypeOf(mesh) !== Mesh.prototype || (mesh as Mesh).geometry || lazy._masterMesh) return null;
  const info = lazy._boundingInfo;
  if (info && (info.isLocked || !isOrigin(info.boundingBox.minimum) || !isOrigin(info.boundingBox.maximum))) return null;
  const m = lazy._worldMatrix.m;
  return m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1 ? m : null;
}

const isOrigin = (point: Vector3): boolean => point.x === 0 && point.y === 0 && point.z === 0;

function copy(out: Float64Array, from: Vector3, at: number): void {
  out[at] = from.x;
  out[at + 1] = from.y;
  out[at + 2] = from.z;
}

const inFrustum = AbstractMesh.prototype.isInFrustum;
const meshInFrustum = Mesh.prototype.isInFrustum;
/** Whether `mesh.isInFrustum` could start no load of `mesh` or its geometry (Babylon's delay loading). */
const loaded = (mesh: Mesh): boolean => (mesh.delayLoadState === 0 || mesh.delayLoadState === 1) && mesh.geometry?.delayLoadState !== 4;

/**
 * `mesh.isInFrustum(planes)`, answered from its sphere's numbers where the sphere decides, as it does for all but the few
 * meshes a plane crosses: Babylon 9.40's `BoundingInfo.isInFrustum` up to its box test, the same sums with the same
 * comparisons. A moved mesh's bounds update stays due (`worldBounds`).
 */
export function isInPlanes(mesh: AbstractMesh, planes: Plane[]): boolean {
  const test = mesh.isInFrustum, lazy = mesh as unknown as Lazy, info = lazy._boundingInfo;
  if (!info || lazy._masterMesh || planes.length !== 6 || mesh.getBoundingInfo !== getBoundingInfo ||
    !(test === inFrustum || (test === meshInFrustum && loaded(mesh as Mesh)))) return mesh.isInFrustum(planes);
  let x: number, y: number, z: number, radius: number;
  if (lazy._boundingInfoIsDirty) {
    const bounds = worldBounds(mesh);
    if (!bounds) return mesh.isInFrustum(planes);
    x = bounds[6]!; y = bounds[7]!; z = bounds[8]!; radius = bounds[9]!;
  } else {
    const sphere = info.boundingSphere, centre = sphere.centerWorld;
    x = centre.x; y = centre.y; z = centre.z; radius = sphere.radiusWorld;
  }
  const strategy = mesh.cullingStrategy, optimistic = strategy === 2 || strategy === 3;
  let centreIn = true, sphereOut = false;
  for (let index = 0; index < 6; index++) {
    const plane = planes[index]!, normal = plane.normal, distance = normal.x * x + normal.y * y + normal.z * z + plane.d;
    if (distance < 0) centreIn = false;
    if (distance <= -radius) sphereOut = true;
    if (sphereOut && !(optimistic && centreIn)) return false;
  }
  if (centreIn && optimistic) return true;
  return strategy === 1 || strategy === 3 || mesh.isInFrustum(planes);
}
