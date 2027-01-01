import { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { ObjectMarks } from "./object-table";
import { isSorted2DVisual } from "./sprite-cover-order";

/**
 * A Sprite or Tilemap whose Material is opaque draws among the cut-out ones (`compareAlphaTestDraws`), as one without a
 * Material does: Sorting Layer, Order in Layer and actor order both kinds then, where a rendering group's opaque list
 * sorts by Material and draws before all cut-outs. Every list of every pass asks the Material which one a mesh goes to.
 *
 * Only a Material that such a visual draws with is changed: a pass asks any other once, not for each mesh
 * (`lean-render-preparation.ts`). One with an answer of its own (the unlit Material, a Scene Layer's) keeps it.
 */

const STOCK = Material.prototype.needAlphaTestingForMesh;

function testsOrSorts(this: Material, mesh: AbstractMesh): boolean {
  return isSorted2DVisual(mesh) || STOCK.call(this, mesh);
}

function cutOut(material: Material | null): void {
  if (material && material.needAlphaTestingForMesh === STOCK) material.needAlphaTestingForMesh = testsOrSorts;
}

const followed = new ObjectMarks<AbstractMesh>();

/** Has `mesh`, a sorted 2D visual, draw among the cut-out ones with the Material it has and any it gets. */
export function drawAmongCutouts(mesh: AbstractMesh): void {
  const drawn = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  if (followed.has(drawn)) return;
  followed.add(drawn);
  cutOut(drawn.material);
  drawn.onMaterialChangedObservable.add(() => cutOut(drawn.material));
}
