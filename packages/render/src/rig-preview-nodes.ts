import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { isRigJointNode } from "./skeleton-preview";

/** The node of a previewed rig's bone: a skinned bone's linked node, or a hierarchy rig's joint of that name. */
export function rigBoneNode(root: TransformNode, name: string): TransformNode | null {
  for (const mesh of root.getChildMeshes(false)) {
    const linked = mesh.skeleton?.bones.find((bone) => bone.name === name)?.getTransformNode();
    if (linked) return linked;
  }
  return root.getChildTransformNodes(false).find((node) => node.name === name && isRigJointNode(node)) ?? null;
}

/** The longest side of a previewed rig's bounds, by which its markers are sized; 1 when it has none. */
export function rigExtent(root: TransformNode): number {
  const { min, max } = root.getHierarchyBoundingVectors(true);
  const extent = Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
  return Number.isFinite(extent) && extent > 0 ? extent : 1;
}
