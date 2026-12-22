import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { DeepImmutable } from "@babylonjs/core/types";
import { decomposeAsAuthored, renderLayoutWorldMatrix } from "./render-transform";

const scratchScale = new Vector3();
const scratchRotation = new Quaternion();
const scratchPosition = new Vector3();
const scratchLocal = Matrix.Identity();
const scratchParentInverse = Matrix.Identity();
const scratchInverseStart = Matrix.Identity();
const scratchNewWorld = Matrix.Identity();
const scratchDelta = Matrix.Identity();

/**
 * Selected actors whose parent is not also selected. Gizmo group transforms
 * apply to these roots only so a selected child is not double-moved.
 */
export function selectionGizmoRoots(
  selectedIds: readonly string[],
  parentIdOf: (id: string) => string | null,
): string[] {
  const selected = new Set(selectedIds);
  return selectedIds.filter((id) => {
    let parent = parentIdOf(id);
    while (parent) {
      if (selected.has(parent)) return false;
      parent = parentIdOf(parent);
    }
    return true;
  });
}

/** First pickable selection root — the mesh the viewport gizmo attaches to. */
export function pickGizmoAttachActorId(
  selectedIds: readonly string[],
  parentIdOf: (id: string) => string | null,
  isPickable: (id: string) => boolean,
): string | null {
  return (
    selectionGizmoRoots(selectedIds, parentIdOf).find((id) => isPickable(id)) ??
    null
  );
}

/**
 * World-space TRS delta that takes `startWorld` to `currentWorld`.
 * Babylon uses row vectors, so `newWorld = startWorld * delta`. A pivot flattened by a scale of 0 has no inverse to
 * take a turn or scale from, so what follows it only moves with it.
 */
export function worldDelta(
  startWorld: DeepImmutable<Matrix>,
  currentWorld: DeepImmutable<Matrix>,
  result = new Matrix(),
): Matrix {
  if (Math.abs(startWorld.determinant()) < Number.EPSILON) {
    const from = startWorld.m, to = currentWorld.m;
    return Matrix.TranslationToRef(to[12] - from[12], to[13] - from[13], to[14] - from[14], result);
  }
  startWorld.invertToRef(scratchInverseStart);
  return scratchInverseStart.multiplyToRef(currentWorld, result);
}

/**
 * Writes `startWorld * delta` onto `mesh` as a parent-relative local TRS.
 */
export function applyWorldDeltaToMesh(
  mesh: AbstractMesh,
  startWorld: DeepImmutable<Matrix>,
  delta: DeepImmutable<Matrix>,
): void {
  if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
  const newWorld = startWorld.multiplyToRef(delta, scratchNewWorld);
  let local: DeepImmutable<Matrix> = newWorld;
  const parent = mesh.parent;
  if (parent) {
    parent.computeWorldMatrix(true);
    // Laid-out poses throughout: a render transform moves only what is drawn, never what a drag writes.
    if (isTransformNode(parent)) renderLayoutWorldMatrix(parent, scratchParentInverse).invertToRef(scratchParentInverse);
    else parent.getWorldMatrix().invertToRef(scratchParentInverse);
    newWorld.multiplyToRef(scratchParentInverse, scratchLocal);
    local = scratchLocal;
  }
  const whole = decomposeAsAuthored(local, mesh, scratchScale, scratchRotation, scratchPosition);
  mesh.position.copyFrom(scratchPosition);
  // Shrunk to 0 on two axes or more it only moves: its turn and scale cannot be read back.
  if (!whole) return;
  mesh.rotationQuaternion ??= new Quaternion();
  mesh.rotationQuaternion.copyFrom(scratchRotation);
  mesh.scaling.copyFrom(scratchScale);
}

interface GizmoMultiSelectFollower {
  mesh: AbstractMesh;
  startWorld: Matrix;
}

export interface GizmoMultiSelectDrag {
  pivotStartWorld: Matrix;
  followers: GizmoMultiSelectFollower[];
}

export function beginGizmoMultiSelectDrag(
  attached: AbstractMesh | null,
  followerMeshes: readonly AbstractMesh[],
): GizmoMultiSelectDrag | null {
  if (!attached) return null;
  attached.computeWorldMatrix(true);
  return {
    pivotStartWorld: renderLayoutWorldMatrix(attached),
    followers: followerMeshes.map((mesh) => {
      mesh.computeWorldMatrix(true);
      return { mesh, startWorld: renderLayoutWorldMatrix(mesh) };
    }),
  };
}

export function applyGizmoMultiSelectDrag(
  drag: GizmoMultiSelectDrag,
  attached: AbstractMesh,
): void {
  attached.computeWorldMatrix(true);
  applyGizmoMultiSelectDragTo(drag, renderLayoutWorldMatrix(attached, scratchPivotWorld));
}

/** Followers take the delta that brings the pivot from its start to `pivotWorld`. */
export function applyGizmoMultiSelectDragTo(
  drag: GizmoMultiSelectDrag,
  pivotWorld: DeepImmutable<Matrix>,
): void {
  const delta = worldDelta(drag.pivotStartWorld, pivotWorld, scratchDelta);
  for (const follower of drag.followers) {
    applyWorldDeltaToMesh(follower.mesh, follower.startWorld, delta);
  }
}

const scratchComposed = Matrix.Identity();
const scratchParentLayout = Matrix.Identity();
const isTransformNode = (node: unknown): node is TransformNode => typeof (node as TransformNode | null)?.getPivotMatrix === "function";
const scratchPivotWorld = Matrix.Identity();
const scratchStartScale = new Vector3();
const scratchStartRotation = new Quaternion();
const scratchStartPosition = new Vector3();

/**
 * World pose `mesh` would have at its drag-start local TRS with only its
 * `axis` scale set to `value`: the pivot of an axis scale drag, before a
 * linked owner's other axes are rescaled.
 */
export function axisScaledPivotWorld(
  mesh: AbstractMesh,
  start: ReturnType<typeof readMeshLocalTransform>,
  axis: 0 | 1 | 2,
  value: number,
): Matrix {
  scratchStartScale.fromArray(start.scale);
  if (axis === 0) scratchStartScale.x = value;
  else if (axis === 1) scratchStartScale.y = value;
  else scratchStartScale.z = value;
  scratchStartRotation.set(...start.rotation);
  scratchStartPosition.fromArray(start.position);
  Matrix.ComposeToRef(scratchStartScale, scratchStartRotation, scratchStartPosition, scratchComposed);
  const parent = mesh.parent;
  if (!parent) return scratchPivotWorld.copyFrom(scratchComposed);
  parent.computeWorldMatrix(true);
  const parentWorld = isTransformNode(parent) ? renderLayoutWorldMatrix(parent, scratchParentLayout) : parent.getWorldMatrix();
  return scratchComposed.multiplyToRef(parentWorld, scratchPivotWorld);
}

export function readMeshLocalTransform(mesh: AbstractMesh): {
  position: [number, number, number];
  rotation: [number, number, number, number];
  scale: [number, number, number];
} {
  const rotation = mesh.rotationQuaternion
    ? mesh.rotationQuaternion
    : Quaternion.FromEulerVector(mesh.rotation);
  return {
    position: [mesh.position.x, mesh.position.y, mesh.position.z],
    rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
    scale: [mesh.scaling.x, mesh.scaling.y, mesh.scaling.z],
  };
}
