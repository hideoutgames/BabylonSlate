import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { isEngineContextLost, keepsEditorViewsDuringPlay } from "@haptic/render";
import { isTestModeEnabled } from "@haptic/vfs";

/** Engines that lost their rendering context: memory pressure, so Play releases the editor's views on them from then on. */
const lostContexts = new WeakSet<AbstractEngine>();

/** Remember a context loss of the project's shared Engine for {@link keepEditorViewsForPlay}; returns the unsubscribe. */
export function watchEditorViewsContextLoss(engine: AbstractEngine): () => void {
  const observer = engine.onContextLostObservable.add(() => lostContexts.add(engine));
  return () => engine.onContextLostObservable.remove(observer);
}

/**
 * Whether overlay Play on `engine` keeps the editor's Scene views, paused, instead of releasing and rebuilding them:
 * Play starts without waiting for their native release, and Stop shows them again at once. Not on a device class that
 * releases them (`keepsEditorViewsDuringPlay`: phones and tablets, where both worlds' GPU memory made iPad WebKit lose
 * the context), nor on an Engine that lost its context, nor when a test forces the release path
 * (`__hapticForceEditorViewRelease` in test mode).
 */
export function keepEditorViewsForPlay(engine: AbstractEngine | null): boolean {
  if (!engine || isEngineContextLost(engine) || lostContexts.has(engine)) return false;
  if (isTestModeEnabled() && (globalThis as { __hapticForceEditorViewRelease?: boolean }).__hapticForceEditorViewRelease === true) {
    return false;
  }
  return keepsEditorViewsDuringPlay();
}
