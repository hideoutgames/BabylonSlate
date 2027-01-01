import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MODEL_IMPORT_SCALE_NODE_NAME } from "./skeleton-preview";

/** What a model's file puts between a mesh and its component, and the inverse. */
interface FileSpace { readonly file: Matrix; readonly axes: Matrix }
const known = new WeakMap<AbstractMesh, FileSpace>();
const NO_FILE: FileSpace = { file: Matrix.IdentityReadOnly as Matrix, axes: Matrix.IdentityReadOnly as Matrix };

/** Gives a mesh that stands apart from its model's nodes, whose instances' matrices hold them (foliage), their matrix. */
export function setMeshFileMatrix(mesh: AbstractMesh, file: Matrix): void {
  known.set(mesh, { file, axes: Matrix.Invert(file) });
}

/**
 * Takes the component's world matrix out of `mesh`'s: the inverse of what an imported model's own nodes and its Import
 * Scale (`MODEL_IMPORT_SCALE_NODE_NAME`) put between the two. Identity for a shape. A level of detail answers as its
 * mesh, and a pool group's source, which stands apart, as its members: they share the file's mesh. Read once for each
 * mesh, so a node that a clip turns later turns the mesh's axes with it; one a clip starts at scale 0 has no axes to read,
 * and is asked again. The component's own matrix has no part in it, so a component may start flat.
 */
export function meshFileAxes(mesh: AbstractMesh): Matrix {
  return fileSpace(mesh).axes;
}

/** Takes a place in `mesh`'s own vertices to its component's space: what `meshFileAxes` is the inverse of. */
export function meshFileMatrix(mesh: AbstractMesh): Matrix {
  return fileSpace(mesh).file;
}

function fileSpace(mesh: AbstractMesh): FileSpace {
  const own = (mesh as unknown as { _masterMesh?: Mesh | null })._masterMesh ?? mesh, before = known.get(own);
  if (before) return before;
  if (own instanceof Mesh && !own.parent && own.instances.length) {
    for (const member of own.instances) {
      const space = readFileSpace(member);
      if (space) return keep(own, space);
    }
    return NO_FILE;
  }
  const space = readFileSpace(own);
  return space ? keep(own, space) : NO_FILE;
}

function keep(mesh: AbstractMesh, space: FileSpace): FileSpace {
  known.set(mesh, space);
  return space;
}

/** Null where a node between the mesh and its component is scaled to nothing. */
function readFileSpace(mesh: AbstractMesh): FileSpace | null {
  let flat = isFlat(mesh), last = mesh.parent;
  for (; last instanceof TransformNode; last = last.parent) {
    flat ||= isFlat(last);
    if (last.name === MODEL_IMPORT_SCALE_NODE_NAME) break;
  }
  if (!(last instanceof TransformNode)) return NO_FILE;
  if (flat) return null;
  let file = localMatrix(mesh);
  for (let node = mesh.parent as TransformNode; ; node = node.parent as TransformNode) {
    file = file.multiply(localMatrix(node));
    if (node === last) return { file, axes: Matrix.Invert(file) };
  }
}

const isFlat = ({ scaling }: TransformNode): boolean => scaling.x * scaling.y * scaling.z === 0;
const localMatrix = (node: TransformNode): Matrix => Matrix.Compose(node.scaling, node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation), node.position);
