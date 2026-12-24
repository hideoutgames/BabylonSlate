import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { Scene } from "@babylonjs/core/scene";

type MaterialMarks = Pick<Material, "getScene" | "markAsDirty" | "markDirty"> & {
  _drawCacheVersion: number;
  _blockDirtyMechanism: boolean;
  _materialContext: unknown;
  _markAllSubMeshesAsDirty(func: (defines: MaterialDefines) => void): void;
};

/** The batch under way: its Scene's draw wrappers by the Material each draws with, found at the first mark. */
let batch: { scene: Scene; wrappers: Map<unknown, DrawWrapper[]> | null } | null = null;

/**
 * Runs `mark`, which marks Materials of `scene` dirty and changes nothing else. Babylon looks through every mesh for each
 * mark of each Material; a batch looks once.
 */
export function markMaterialsTogether(scene: Scene, mark: () => void): void {
  if (batch?.scene === scene) { mark(); return; }
  const outer = batch;
  batch = { scene, wrappers: null };
  try {
    mark();
  } finally {
    batch = outer;
  }
}

/** The draw wrappers `material` draws with in the batch under way, or null outside one of its Scene. */
function wrappersOf(material: MaterialMarks): readonly DrawWrapper[] | null {
  if (!batch || batch.scene !== material.getScene()) return null;
  return (batch.wrappers ??= wrappersByMaterial(batch.scene)).get(material) ?? [];
}

function wrappersByMaterial(scene: Scene): Map<unknown, DrawWrapper[]> {
  const byMaterial = new Map<unknown, DrawWrapper[]>();
  for (const mesh of scene.meshes) for (const subMesh of mesh.subMeshes ?? []) {
    const slots = subMesh._drawWrappers;
    for (let pass = 0; pass < slots.length; pass++) {
      if (!slots[pass]) continue;
      const material = subMesh.getMaterial(true, pass);
      // Resolving a Multi Material's part may have dropped the wrapper.
      const wrapper = slots[pass];
      if (!material || !wrapper) continue;
      const wrappers = byMaterial.get(material);
      if (wrappers) wrappers.push(wrapper);
      else byMaterial.set(material, [wrapper]);
    }
  }
  return byMaterial;
}

let installed = false;

/** Has Babylon's marks of a Material use the batch under way, and marks all Materials of a Scene as one batch. */
export function markManyMaterialsInOnePass(): void {
  if (installed) return;
  installed = true;
  const material = Material.prototype as unknown as MaterialMarks;
  const { _markAllSubMeshesAsDirty, markDirty } = material;
  material._markAllSubMeshesAsDirty = function (func) {
    const wrappers = wrappersOf(this);
    if (!wrappers) { _markAllSubMeshesAsDirty.call(this, func); return; }
    this._drawCacheVersion++;
    if (this.getScene().blockMaterialDirtyMechanism || this._blockDirtyMechanism) return;
    for (const { defines, materialContext } of wrappers) {
      if (defines && typeof defines !== "string" && materialContext === this._materialContext) func(defines);
    }
  };
  material.markDirty = function (forceMaterialDirty = false) {
    const wrappers = wrappersOf(this);
    if (!wrappers) { markDirty.call(this, forceMaterialDirty); return; }
    for (const wrapper of wrappers) {
      if (wrapper.materialContext !== this._materialContext) continue;
      wrapper._wasPreviouslyReady = false;
      wrapper._wasPreviouslyUsingInstances = null;
      wrapper._forceRebindOnNextCall = forceMaterialDirty;
    }
    if (forceMaterialDirty) this.markAsDirty(Material.AllDirtyFlag);
  };
  const { markAllMaterialsAsDirty } = Scene.prototype;
  Scene.prototype.markAllMaterialsAsDirty = function (flag, predicate) {
    markMaterialsTogether(this, () => markAllMaterialsAsDirty.call(this, flag, predicate));
  };
}
