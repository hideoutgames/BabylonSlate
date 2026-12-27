import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";

/**
 * Pass variants of Materials made for a selection pass: a pick's, and the outline masks' a view prepares before anything
 * is selected (`SelectionWarmUp`). They join `Scene.materials`, but no mesh draws with one outside that pass, which asks
 * for its own readiness. The Scene renderer leaves them out of what stales its cached readiness, so preparing a Scene's
 * selection does not have every mesh probed once for each.
 */
const own = new WeakSet<Material>();
const live = new WeakMap<Scene, number>();

/** Runs `make`: every Material that joins `scene` meanwhile is a selection pass's own until it is disposed. */
export function makingSelectionVariants<T>(scene: Scene, make: () => T): T {
  const before = scene.materials.length;
  try {
    return make();
  } finally {
    // Babylon appends a new Material and announces it on a later task.
    for (const material of scene.materials.slice(before)) if (!own.has(material)) follow(scene, material);
  }
}

function follow(scene: Scene, material: Material): void {
  own.add(material);
  live.set(scene, selectionVariantCount(scene) + 1);
  material.onDisposeObservable.addOnce(() => { live.set(scene, selectionVariantCount(scene) - 1); });
}

export function isSelectionVariant(material: Material): boolean {
  return own.has(material);
}

/** How many of `scene`'s Materials are selection passes' own. */
export function selectionVariantCount(scene: Scene): number {
  return live.get(scene) ?? 0;
}
