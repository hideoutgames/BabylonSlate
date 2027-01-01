import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/*
 * Scene Color in Surface Materials: the picture of the solid scene behind a see-through surface.
 *
 * A view that holds such a Material plans the scene copy that water reads (`water-scene-copy.ts`), at its full size, and
 * takes it in frames that show one: after the solid scene and its decals, before anything blended draws. The node reads
 * it in that later pass alone (`sceneColorForPass`); every other pass compiles black. These are all blended Materials, so
 * the later pass draws them anyway.
 */

const readers = new WeakSet<Material>();
const liveReaders = new WeakMap<Scene, number>();

/** Marks a Surface Material whose graph reads the scene's color: views of its Scene take a copy for it while it lives. */
export function markSceneColorMaterial(material: Material): void {
  if (readers.has(material)) return;
  readers.add(material);
  const scene = material.getScene();
  liveReaders.set(scene, (liveReaders.get(scene) ?? 0) + 1);
  material.onDisposeObservable.addOnce(() => liveReaders.set(scene, Math.max(0, (liveReaders.get(scene) ?? 0) - 1)));
}

/** Whether `scene` holds a live Material that reads its color. */
export function sceneHasColorMaterials(scene: Scene): boolean {
  return (liveReaders.get(scene) ?? 0) > 0;
}

/** Whether any part of `mesh`, or every one with `whole`, draws with a Material that reads the scene's color. No allocation. */
export function meshReadsSceneColor(mesh: AbstractMesh, whole = false): boolean {
  const material = mesh.material;
  if (!(material instanceof MultiMaterial)) return material !== null && readers.has(material);
  const parts = material.subMaterials;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index], reads = !!part && readers.has(part);
    if (reads !== whole) return reads;
  }
  return whole && parts.length > 0;
}
