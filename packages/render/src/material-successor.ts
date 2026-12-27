import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { noteVariantSwap, variantSwapsTolerated } from "./variant-swaps";

/**
 * A Material a mesh moves to once it can draw with it: a world view's steady frames compile the variant each pass that
 * draws the mesh needs (`askMaterialSuccessor`, after the mesh's own, under that pass) on a submesh of its own, and
 * meanwhile the mesh draws its present Material. A mesh given a new Material at once is hidden while that compiles
 * (`hideUntilReady`), which suits a prop and not an ocean.
 */
export interface MaterialSuccessor {
  readonly material: Material;
  /** Every pass of a view's last whole round could draw the mesh with it. */
  readonly ready: boolean;
  /**
   * Has the mesh's readiness probed again where no pass asked since the last call: a round that failed for something else (a
   * view preparing itself anew over a quality change) says nothing of this Material, and leaves this mesh nothing to probe
   * for. Call it once a frame.
   */
  keepAsking(): void;
  /** Stops asking and lets go of the compiled variants: the mesh draws the Material by now, or never will. */
  release(): void;
}

type Asked = { material: Material; ready: boolean; asks: number; part: SubMesh; within: <T>(ask: () => T) => T };
const successors = new WeakMap<AbstractMesh, Asked>();

let rounds = 0;
const asked = new Set<Asked>(), unready = new Set<Asked>();

/** Readies `material` for `mesh`. `within` runs each question, for state the variant depends on. */
export function prepareMaterialSuccessor(mesh: AbstractMesh, material: Material, within: Asked["within"] = (ask) => ask()): MaterialSuccessor {
  // As Babylon's own compile-ahead asks (`Material.forceCompilation`): a submesh outside the mesh's, with its own draw wrappers.
  const entry: Asked = { material, ready: false, asks: 0, part: new SubMesh(0, 0, 0, 0, 0, mesh, undefined, false, false), within };
  successors.set(mesh, entry);
  let seen = 0;
  return {
    material,
    get ready() { return entry.ready; },
    keepAsking: () => {
      if (entry.asks === seen) markSceneReadinessDirty(mesh.getScene(), "meshMaterial", [mesh]);
      seen = entry.asks;
    },
    release: () => {
      if (successors.get(mesh) === entry) successors.delete(mesh);
      // Not `dispose`, which takes the part out of its mesh's submeshes: it is none of them.
      entry.part.resetDrawCache();
    },
  };
}

/** A pass of a world view's steady frame probed `mesh`: asks its next Material's variant for the same pass. */
export function askMaterialSuccessor(mesh: AbstractMesh): void {
  const entry = successors.get(mesh);
  if (!entry || rounds === 0 || !variantSwapsTolerated()) return;
  entry.asks++;
  const { material, part } = entry, { checkReadyOnEveryCall, checkReadyOnlyOnce, allowShaderHotSwapping } = material;
  const wrapper = part._getDrawWrapper();
  if (wrapper) wrapper._wasPreviouslyReady = false;
  if (part.materialDefines) part.materialDefines._renderId = -1;
  material.checkReadyOnEveryCall = true;
  material.checkReadyOnlyOnce = material.allowShaderHotSwapping = false;
  let ready: boolean;
  try {
    ready = entry.within(() => material.isReadyForSubMesh(mesh, part, false));
  } finally {
    Object.assign(material, { checkReadyOnEveryCall, checkReadyOnlyOnce, allowShaderHotSwapping });
  }
  asked.add(entry);
  // One that failed to compile never will be ready: the mesh takes the Material and reports it as any other.
  if (ready || (part.effect?.getCompilationError() && part.effect.allFallbacksProcessed())) return;
  unready.add(entry);
  // The next steady frame asks again.
  noteVariantSwap(mesh);
}

/** A world view's readiness round, whose passes ask their meshes' successors: one no pass found unready is ready. */
export function successorRound(probe: () => boolean): boolean {
  rounds += 1;
  let passed = false;
  try {
    passed = probe();
    return passed;
  } finally {
    rounds -= 1;
    if (rounds === 0) {
      for (const entry of asked) entry.ready = passed && !unready.has(entry);
      asked.clear();
      unready.clear();
    }
  }
}
