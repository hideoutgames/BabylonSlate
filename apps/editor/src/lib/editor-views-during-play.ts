import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { isEngineContextLost } from "@haptic/render";

/** Engines that lost their rendering context: Play and Simulation release the editor's views on them from then on. */
const lostContexts = new WeakSet<AbstractEngine>();

/** Remember a context loss of the project's shared Engine for {@link keepEditorViewsForPlay}; returns the unsubscribe. */
export function watchEditorViewsContextLoss(engine: AbstractEngine): () => void {
  const observer = engine.onContextLostObservable.add(() => lostContexts.add(engine));
  return () => engine.onContextLostObservable.remove(observer);
}

/**
 * Whether Play and Simulation on `engine` keep the editor's Scene views, paused, instead of releasing and rebuilding
 * them: the game starts without waiting for their native release, and Stop shows them again at once. On every
 * platform by default; not when Engine Settings' **Drop Editor World During Simulation And Play** is on
 * (`dropEditorWorld`), nor without an Engine, nor on an Engine that lost its context, where holding both worlds is
 * what the lost context could not afford.
 */
export function keepEditorViewsForPlay(engine: AbstractEngine | null, dropEditorWorld: boolean): boolean {
  return !dropEditorWorld && engine !== null && !isEngineContextLost(engine) && !lostContexts.has(engine);
}
