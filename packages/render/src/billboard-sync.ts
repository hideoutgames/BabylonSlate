import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";

/** The members of Babylon's node that its world matrix is kept or computed by. */
type NodeInternals = Pick<Node, "getScene"> & {
  _billboardMode: number;
  _cache: { billboardMode: number; pivotMatrixUpdated: boolean; useBillboardPosition: boolean; worldMatrixCamera?: Camera | null };
  _infiniteDistance: boolean;
  _position: Dirtied<Vector3>;
  _rotation: Dirtied<Vector3>;
  _scaling: Dirtied<Vector3>;
  _rotationQuaternion: Dirtied<Quaternion> | null;
  _transformToBoneReferal: TransformNode | null;
  _isSynchronized(): boolean;
  _afterComputeWorldMatrix(): void;
};
type Dirtied<T> = T & { _isDirty: boolean };

/** Where a view matrix holds the camera's turn, all of the camera a billboard's world matrix is computed from. */
const TURN = [0, 1, 2, 4, 5, 6, 8, 9, 10] as const;

/** Per billboard, the camera's turn its world matrix was last computed with; dropped when that was without a camera. */
const turns = new WeakMap<NodeInternals, Float64Array>();

function noteTurn(node: NodeInternals): void {
  const camera = node._cache.worldMatrixCamera;
  if (!camera || node._cache.useBillboardPosition) { turns.delete(node); return; }
  let turn = turns.get(node);
  if (!turn) turns.set(node, turn = new Float64Array(TURN.length));
  const view: Matrix["m"] = camera.getViewMatrix().m;
  for (let index = 0; index < TURN.length; index++) turn[index] = view[TURN[index]!]!;
}

/** A camera is being asked for its turn: one parented under a billboard asks that billboard in return. */
let asking = false;

/** Babylon's `_isSynchronized` for a billboard, whose world matrix also follows the camera's turn. */
function billboardSynchronized(node: NodeInternals): boolean {
  if (asking) return false;
  const cache = node._cache;
  if (cache.billboardMode !== node._billboardMode || cache.pivotMatrixUpdated || node._infiniteDistance || node._transformToBoneReferal)
    return false;
  if (node._position._isDirty || node._scaling._isDirty || (node._rotationQuaternion?._isDirty ?? false) || node._rotation._isDirty)
    return false;
  const camera = cache.worldMatrixCamera, turn = turns.get(node);
  // A child asks its billboard parent whatever camera the parent last faced.
  if (!turn || !camera || camera !== node.getScene().activeCamera) return false;
  let view: Matrix["m"];
  asking = true;
  try { view = camera.getViewMatrix().m; } finally { asking = false; }
  for (let index = 0; index < TURN.length; index++) if (turn[index] !== view[TURN[index]!]) return false;
  return true;
}

let installed = false;

/**
 * Babylon counts a billboard as moved whenever anything asks for its world matrix in a new render pass, so each one
 * recomputed its matrix and bounds in every frame, and its children theirs, and every reader of moved meshes (the cull,
 * the outlines' bounds) read it again. The editor shows one such icon per Actor without a visual of its own. A billboard
 * now keeps its world matrix until it, a parent or the turn of the camera it faces changes. One that faces the camera's
 * position (`BILLBOARDMODE_USE_POSITION`) or is attached to a bone is computed as before.
 */
export function keepBillboardsInSync(): void {
  if (installed) return;
  installed = true;
  const node = TransformNode.prototype as unknown as NodeInternals;
  const synchronized = node._isSynchronized;
  node._isSynchronized = function () {
    return this._billboardMode === 0 ? synchronized.call(this) : billboardSynchronized(this);
  };
  for (const prototype of [node, AbstractMesh.prototype as unknown as NodeInternals]) {
    const computed = prototype._afterComputeWorldMatrix;
    prototype._afterComputeWorldMatrix = function () {
      if (this._billboardMode !== 0) noteTurn(this);
      computed.call(this);
    };
  }
}
