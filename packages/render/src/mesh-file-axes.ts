import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import { MODEL_IMPORT_SCALE_NODE_NAME } from "./skeleton-preview";

/** By mesh, the inverse of what its file puts between it and its component. */
const known = new WeakMap<AbstractMesh, Matrix>();

/** Gives a mesh that stands apart from its model's nodes, whose instances' matrices hold them (foliage), their matrix. */
export function setMeshFileMatrix(mesh: AbstractMesh, file: Matrix): void {
  known.set(mesh, Matrix.Invert(file));
}

/**
 * Takes the component's world matrix out of `mesh`'s: the inverse of what an imported model's own nodes and its Import
 * Scale (`MODEL_IMPORT_SCALE_NODE_NAME`) put between the two. Identity for a shape. A level of detail answers as its
 * mesh, and a pool group's source, which stands apart, as its members: they share the file's mesh. Read once for each
 * mesh, so a node that a clip turns later turns the mesh's axes with it; one scaled to nothing has no axes to read, and
 * is asked again.
 */
export function meshFileAxes(mesh: AbstractMesh): Matrix {
  const own = (mesh as unknown as { _masterMesh?: Mesh | null })._masterMesh ?? mesh, before = known.get(own);
  if (before) return before;
  if (own instanceof Mesh && !own.parent && own.instances.length) {
    for (const member of own.instances) {
      const axes = readFileAxes(member);
      if (axes) return keep(own, axes);
    }
    return Matrix.IdentityReadOnly as Matrix;
  }
  const axes = readFileAxes(own);
  return axes ? keep(own, axes) : Matrix.IdentityReadOnly as Matrix;
}

function keep(mesh: AbstractMesh, axes: Matrix): Matrix {
  known.set(mesh, axes);
  return axes;
}

/** Null where the mesh's matrix is flat: nothing is left of its axes. */
function readFileAxes(mesh: AbstractMesh): Matrix | null {
  for (let node: Node | null = mesh.parent; node; node = node.parent) {
    if (node.name !== MODEL_IMPORT_SCALE_NODE_NAME || !(node instanceof TransformNode)) continue;
    const component = node.parent instanceof TransformNode ? node.parent.computeWorldMatrix() : Matrix.Identity();
    const leaf = mesh.computeWorldMatrix();
    return leaf.determinant() === 0 ? null : component.multiply(Matrix.Invert(leaf));
  }
  return Matrix.IdentityReadOnly as Matrix;
}
