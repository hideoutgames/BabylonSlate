import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { prewarmMaterial } from "./material-compiler";
import { visualMeshes } from "./visual-meshes";

/** Compiles a Material for every part a Model draws, one after another, before a slot shows it. */
export async function prewarmModelMaterial(material: NodeMaterial, model: AbstractMesh): Promise<void> {
  for (const mesh of visualMeshes(model)) if (mesh instanceof Mesh) await prewarmMaterial(material, mesh);
}
