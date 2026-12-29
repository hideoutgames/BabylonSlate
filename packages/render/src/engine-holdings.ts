import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { isEngineContextLost } from "./context-lost-error";
import { renderChangeJournalStats } from "./render-change-journal";
import { estimateTextureMemory } from "./texture-memory-estimate";

/** Whether an animation frame callback is an Engine's render loop (Babylon's bound render function). */
export function isEngineRenderLoop(callback: unknown): boolean {
  // Indexed: asked for every animation frame callback while a Feature Test Check runs, so it makes no iterator.
  const engines = EngineStore.Instances;
  for (let index = 0; index < engines.length; index++) {
    if ((engines[index] as unknown as { _boundRenderFunction?: unknown })._boundRenderFunction === callback) return true;
  }
  return false;
}

/** Whether a live Engine has lost its rendering context. */
export function isRenderingContextLost(): boolean {
  return EngineStore.Instances.some((engine) => !engine.isDisposed && isEngineContextLost(engine));
}

/** Shader programs every Engine holds, and those of them still compiling. */
export function shaderHoldings(): { effects: number; compiling: number } {
  let effects = 0;
  let compiling = 0;
  for (const engine of EngineStore.Instances) {
    // Babylon 9.40 keeps every compiled Effect in `_compiledEffects` until it is released.
    const compiled = (engine as AbstractEngine & { _compiledEffects?: Record<string, Effect> })._compiledEffects ?? {};
    for (const effect of Object.values(compiled)) {
      effects += 1;
      if (!effect.isReady()) compiling += 1;
    }
  }
  return { effects, compiling };
}

/** Textures every Engine holds now, and their estimated GPU bytes. */
export function textureHoldings(): { textures: number; bytes: number } {
  let textures = 0;
  let bytes = 0;
  for (const engine of EngineStore.Instances) {
    const memory = estimateTextureMemory(engine);
    textures += memory.textures;
    bytes += memory.bytes;
  }
  return { textures, bytes };
}

/**
 * What every Engine's Scenes hold (their mesh, Material and texture lists' lengths) and their render change journals
 * (entries, and the slowest reader's lag): counts a sampler reads, no walk of the objects. Null without any.
 */
export function sceneHoldings(): {
  sceneObjects: { meshes: number; materials: number; textures: number } | null;
  changeJournal: { entries: number; maxLag: number } | null;
} {
  const objects = { meshes: 0, materials: 0, textures: 0 };
  const journal = { entries: 0, maxLag: 0 };
  let scenes = 0;
  let journals = 0;
  for (const engine of EngineStore.Instances) {
    for (const scene of engine.scenes) {
      scenes += 1;
      objects.meshes += scene.meshes.length;
      objects.materials += scene.materials.length;
      objects.textures += scene.textures.length;
      const stats = renderChangeJournalStats(scene);
      if (!stats) continue;
      journals += 1;
      journal.entries += stats.entries;
      journal.maxLag = Math.max(journal.maxLag, stats.maxLag);
    }
  }
  return { sceneObjects: scenes ? objects : null, changeJournal: journals ? journal : null };
}
