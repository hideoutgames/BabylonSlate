import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/*
 * Scene Color in Surface Materials: the picture of the solid scene behind a see-through surface.
 *
 * A view that holds such a Material plans the scene copy that water reads (`water-scene-copy.ts`), at its full size, and
 * takes it in frames that show one: after the solid scene and its decals, before anything blended draws. These are all
 * blended Materials, so the later pass draws them anyway. A pass that draws the scene into a target of its own, such as a
 * Mirror's, copies that target at the same point (`target-scene-color.ts`). The node reads the copy of the pass that draws
 * it (`sceneColorForPass`); in a pass without one it is black.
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

/** Whether `material` reads the scene's color. */
export function readsSceneColor(material: Material | null): boolean {
  return material !== null && readers.has(material);
}

/** Whether `scene` holds a live Material that reads its color. */
export function sceneHasColorMaterials(scene: Scene): boolean {
  return (liveReaders.get(scene) ?? 0) > 0;
}

/** Whether any part of `mesh`, or every one with `whole`, draws with a Material that reads the scene's color. No allocation. */
export function meshReadsSceneColor(mesh: AbstractMesh, whole = false): boolean {
  const material = mesh.material;
  if (!(material instanceof MultiMaterial)) return readsSceneColor(material);
  const parts = material.subMaterials;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index], reads = !!part && readers.has(part);
    if (reads !== whole) return reads;
  }
  return whole && parts.length > 0;
}
