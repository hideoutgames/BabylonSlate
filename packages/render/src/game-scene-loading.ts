import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { engineFramePhase } from "./engine-frame-phase";
import type { SceneLoadProgress } from "./scene-load-readiness";

/** The loading state a game host publishes: a load's progress, or before the first Scene token the host's own phase, without an identity. */
export type GameSceneLoadingState = Omit<SceneLoadProgress, "sceneAssetGuid" | "sceneLoadId"> & Partial<Pick<SceneLoadProgress, "sceneAssetGuid" | "sceneLoadId">>;

/**
 * Game hosts (editor Play and Simulate, Preview Build, exported players) own no loading chrome: authored Scene Layers
 * present loading through Game Instance events. A host only mirrors the transaction onto its root element so tests,
 * probes and embedders can observe it. When loading ends, phase and progress are removed; the load id remains to
 * identify the last transaction.
 */
export function publishGameSceneLoading(
  root: HTMLElement,
  state: GameSceneLoadingState | null,
): void {
  if (state) {
    root.dataset.sceneLoading = "true";
    root.dataset.sceneLoadPhase = state.phase;
    root.dataset.sceneLoadProgress = String(Math.round(state.progress));
    if (state.sceneLoadId !== undefined) root.dataset.sceneLoadId = String(state.sceneLoadId);
    return;
  }
  root.dataset.sceneLoading = "false";
  delete root.dataset.sceneLoadPhase;
  delete root.dataset.sceneLoadProgress;
}

/**
 * A game host's loading paint barrier: cross one engine end-frame so an authored loading layer can present before the
 * painted acknowledgement. A frame that ran after the browser's rendering update (`engine-frame-phase.ts`) is shown by
 * the next one, so the barrier crosses that one's animation frame too: the work the acknowledgement starts would
 * otherwise come before it. When the loop is not producing end-frames (paused or stopped), two animation frames still
 * cross a browser paint.
 */
export function waitForGameLoadingPaint(
  engine: AbstractEngine,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let settled = false;
    let raf = 0;
    let remaining = 2;
    const observer = engine.onEndFrameObservable.add(() => {
      if (engineFramePhase(engine) === "animationFrame") { finish(); return; }
      cancelAnimationFrame(raf);
      engine.onEndFrameObservable.remove(observer);
      raf = requestAnimationFrame(finish);
    });
    const step = () => {
      if (--remaining <= 0) finish();
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    function finish() {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(raf);
      signal.removeEventListener("abort", cancel);
      engine.onEndFrameObservable.remove(observer);
      resolve();
    }
    function cancel() {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(raf);
      engine.onEndFrameObservable.remove(observer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}
