import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** What a model's file puts between a mesh's vertices and its component, and the inverse of what it puts between the mesh itself and its component. */
interface FileSpace { readonly file: Matrix; readonly axes: Matrix; readonly model?: readonly ModelPart[] }
/** One mesh of a model: its vertices, and what takes them to the component's space at rest. */
export interface ModelPart { readonly geometry: Geometry; readonly file: Matrix }
const NO_FILE: FileSpace = { file: Matrix.IdentityReadOnly as Matrix, axes: Matrix.IdentityReadOnly as Matrix };
/** By the vertices a model's meshes draw, which every copy of one shares, and the Import Scale it was noted with. */
const ofGeometry = new WeakMap<Geometry, FileSpace & { readonly importScale: number }>();
/** Meshes with vertices of their own, told apart (foliage). */
const ofMesh = new WeakMap<AbstractMesh, FileSpace>();

/**
 * Gives a mesh that stands apart from its model's nodes, whose instances' matrices hold them (foliage), their matrix, and
 * all the meshes of the model it is one of.
 */
export function setMeshFileMatrix(mesh: AbstractMesh, file: Matrix, model?: readonly ModelPart[]): void {
  ofMesh.set(mesh, { file, axes: Matrix.Invert(file), model });
}

/**
 * Notes where a model just installed under its Import Scale node has its meshes, at rest as its file has them: called
 * before anything poses it, so no moment of the game has a part in what a Material reads. By the vertices, so each copy
 * of a mesh reads as the mesh wherever it stands and whatever it hangs under: the source of a batch, an instance, a
 * copy beyond a Portal, and through its master a level of detail. Meshes of one file that share their vertices read as the first of them.
 */
export function noteModelFile(importScale: TransformNode): void {
  const scale = importScale.scaling.x, meshes = importScale.getChildMeshes(false).filter((mesh) => geometryOf(mesh));
  // Every other placed copy of the model is noted already.
  if (meshes.every((mesh) => ofGeometry.get(geometryOf(mesh)!)?.importScale === scale)) return;
  const model: ModelPart[] = [], noted = new Set<Geometry>();
  for (const mesh of meshes) {
    const geometry = geometryOf(mesh)!;
    let axes = restMatrix(mesh);
    for (let node = mesh.parent; node instanceof TransformNode; node = node.parent) {
      axes = axes.multiply(restMatrix(node));
      if (node === importScale) break;
    }
    const file = skinAtRest(mesh)?.multiply(axes) ?? axes;
    model.push({ geometry, file });
    if (noted.has(geometry)) continue;
    noted.add(geometry);
    ofGeometry.set(geometry, { file, axes: Matrix.Invert(axes), importScale: scale, model });
  }
}

/**
 * Takes the component's world matrix out of `mesh`'s: the inverse of what an imported model's own nodes and its Import
 * Scale put between the two. Identity for a shape. A node that a clip turns turns the mesh's axes with it. The
 * component's own matrix has no part in it, so a component may start flat.
 */
export function meshFileAxes(mesh: AbstractMesh): Matrix {
  return fileSpace(mesh).axes;
}

/** Takes a place in `mesh`'s own vertices to its component's space, with its model at rest. */
export function meshFileMatrix(mesh: AbstractMesh): Matrix {
  return fileSpace(mesh).file;
}

/** Every mesh of the model `mesh` is one of, or null for a shape. */
export function meshModelParts(mesh: AbstractMesh): readonly ModelPart[] | null {
  return fileSpace(mesh).model ?? null;
}

/** The vertices `mesh` stands for: a level of detail has its own, and answers as the mesh whose level it is. */
export function meshGeometry(mesh: AbstractMesh): Geometry | null {
  return geometryOf(masterOf(mesh));
}

function masterOf(mesh: AbstractMesh): AbstractMesh {
  return (mesh as unknown as { _masterMesh?: Mesh | null })._masterMesh ?? mesh;
}

function fileSpace(mesh: AbstractMesh): FileSpace {
  const own = masterOf(mesh), geometry = geometryOf(own);
  return ofMesh.get(own) ?? (geometry && ofGeometry.get(geometry)) ?? NO_FILE;
}

function geometryOf(mesh: AbstractMesh): Geometry | null {
  return (mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh as Mesh).geometry ?? null;
}

/**
 * What a skinned mesh's skeleton does to its vertices at rest, which its mesh's node says nothing of: a file's armature
 * often has units and axes of its own. By its first joint, above the others: a skeleton that rests in the pose its
 * vertices were bound in does the same by every joint. In another pose this leaves them as they were bound, but moved and
 * turned as one by whatever keeps the first joint from where it was bound.
 */
function skinAtRest(mesh: AbstractMesh): Matrix | null {
  const { skeleton } = mesh, joint = skeleton?.bones.map((bone) => bone.getIndex()).find((index) => index >= 0);
  if (!skeleton || joint === undefined) return null;
  skeleton.prepare(true);
  return Matrix.FromArray(skeleton.getTransformMatrices(mesh), joint * 16);
}

/** A node's own matrix; a file may start one at a scale of 0 for a clip to grow, which counts as 1. */
function restMatrix({ position, rotation, rotationQuaternion, scaling }: TransformNode): Matrix {
  return Matrix.Compose(new Vector3(scaling.x || 1, scaling.y || 1, scaling.z || 1), rotationQuaternion ?? Quaternion.FromEulerVector(rotation), position);
}
