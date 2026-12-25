import type { BoundingBox } from "@babylonjs/core/Culling/boundingBox";
import type { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import type { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { coveredSphereRadius } from "./scaled-sphere-bounds";

/**
 * A mesh's world bounds as ten numbers, for the passes that read those of every mesh that moved: the shadow casters, the
 * frustum cull of a busy list, the occlusion filter. Babylon 9.40 brings a moved mesh's `BoundingInfo` up to date at its
 * next read (`getBoundingInfo`), writing eight corners, three directions, an extent and a centre into fifteen vectors,
 * of which these passes read two; for thousands of movers that was a tenth of the frame. Here a mesh whose update is
 * still due has its numbers computed from its local bounds and world matrix, once a move, and the update stays due: a
 * reader that asks Babylon still gets it.
 *
 * The numbers are the doubles Babylon's update would write (`world-bounds.test.ts`). A coordinate's least corner is the
 * sum of its least products, exactly: rounding never turns a sum's order around. A mesh whose update is not due is
 * copied from its `BoundingInfo`.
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
};
/** The numbers of a box, and the `updateFlag` of the matrix they were computed with (-1: read again). */
type KeptBox = BoundingBox & { _hapticWorld?: Float64Array; _hapticWorldFlag?: number };

const getBoundingInfo = AbstractMesh.prototype.getBoundingInfo;
const updateMesh = (AbstractMesh.prototype as unknown as Lazy)._updateBoundingInfo;
const updateInstance = (InstancedMesh.prototype as unknown as Lazy)._updateBoundingInfo;

let heard = false;
/** Says that every write of a bounding box runs `forgetWorldBounds` from now on; `worldBounds` keeps nothing before. */
export function hearBoundsWrites(): void {
  heard = true;
}

/** `box` was written: its local bounds may be others. */
export function forgetWorldBounds(box: object): void {
  if ((box as KeptBox)._hapticWorldFlag !== undefined) (box as KeptBox)._hapticWorldFlag = -1;
}

/**
 * `mesh`'s world bounds as `getBoundingInfo()` would hold them now, in one array per bounding info, written over at its
 * next move; null for a mesh to ask itself: one whose class updates its bounds another way, one without or with locked
 * bounds, a level of detail, a matrix that is not affine, or bounds that are not finite.
 */
export function worldBounds(mesh: AbstractMesh): Float64Array | null {
  const lazy = mesh as unknown as Lazy, info = lazy._boundingInfo;
  if (!info || lazy._masterMesh || mesh.getBoundingInfo !== getBoundingInfo) return null;
  const box = info.boundingBox as KeptBox, sphere = info.boundingSphere;
  let out = box._hapticWorld;
  if (!lazy._boundingInfoIsDirty) {
    out ??= box._hapticWorld = new Float64Array(WORLD_BOUNDS_LENGTH);
    copy(out, box.minimumWorld, 0);
    copy(out, box.maximumWorld, 3);
    copy(out, sphere.centerWorld, 6);
    out[9] = sphere.radiusWorld;
    box._hapticWorldFlag = -1;
    return out;
  }
  const world = lazy._worldMatrix;
  if (out && box._hapticWorldFlag === world.updateFlag) return out;
  const update = lazy._updateBoundingInfo, m = world.m;
  if (info.isLocked || (update !== updateInstance && update !== updateMesh) || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) return null;
  const min = box.minimum, max = box.maximum, x0 = min.x, y0 = min.y, z0 = min.z, x1 = max.x, y1 = max.y, z1 = max.z;
  if (!Number.isFinite(x0 + y0 + z0 + x1 + y1 + z1)) return null;
  out ??= box._hapticWorld = new Float64Array(WORLD_BOUNDS_LENGTH);
  const { x, y, z } = sphere.center;
  for (let axis = 0; axis < 3; axis++) {
    const a = m[axis]!, b = m[4 + axis]!, c = m[8 + axis]!, d = m[12 + axis]!;
    const xa = x0 * a, xb = x1 * a, ya = y0 * b, yb = y1 * b, za = z0 * c, zb = z1 * c;
    out[axis] = (xa < xb ? xa : xb) + (ya < yb ? ya : yb) + (za < zb ? za : zb) + d;
    out[3 + axis] = (xa < xb ? xb : xa) + (ya < yb ? yb : ya) + (za < zb ? zb : za) + d;
    out[6 + axis] = x * a + y * b + z * c + d;
  }
  // Where the matrix sends the normal (1, 1, 1), by its largest coordinate.
  const scale = Math.max(Math.abs(m[0]! + m[4]! + m[8]!), Math.abs(m[1]! + m[5]! + m[9]!), Math.abs(m[2]! + m[6]! + m[10]!));
  out[9] = coveredSphereRadius(m, sphere.radius, scale * sphere.radius);
  box._hapticWorldFlag = heard ? world.updateFlag : -1;
  return out;
}

function copy(out: Float64Array, from: Vector3, at: number): void {
  out[at] = from.x;
  out[at + 1] = from.y;
  out[at + 2] = from.z;
}
