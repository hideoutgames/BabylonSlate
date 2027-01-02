import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Scene } from "@babylonjs/core/scene";

/** Per-owner restoration and failure policy for one borrowed RTT draw. */
export type BorrowedDrawPolicy = {
  /** Also restore the caller's alpha mode and equation. */
  restoreAlpha: boolean;
  /** Wrap a draw failure even when every restoration step succeeded. */
  wrapDrawFailure: boolean;
  message: string;
};

/**
 * Draws an RTT the graph borrows but does not own. Babylon 9.40's
 * renderUnmanaged lacks finally, so restore the caller's target, scene and
 * depth state even when `draw` throws; never mask the original failure.
 *
 * Each step of the restoration stands in its own `try`, so one that fails keeps none of the others from running. They
 * are written out: as functions they would be made for every map of every frame.
 */
export function drawBorrowedTarget(
  scene: Scene,
  map: RenderTargetTexture,
  draw: () => void,
  policy: BorrowedDrawPolicy,
): void {
  const engine = scene.getEngine();
  const target = engine._currentRenderTarget;
  const intermediate = scene._intermediateRendering;
  const stages = map._disableEngineStages;
  const depthTest = engine.getDepthBuffer();
  const depthWrite = engine.getDepthWrite();
  // Babylon uses -1 after a cache reset while alphaState is disabled.
  // Passing that sentinel back to setAlphaMode enables stale additive blend.
  const alpha = policy.restoreAlpha ? Math.max(0, engine.getAlphaMode()) : 0;
  const equation = policy.restoreAlpha ? engine.getAlphaEquation() : -1;
  let failed = false;
  let failure: unknown;
  let errors: unknown[] | null = null;
  try {
    // Same pinned RTT stage switch as the official shadow task, borrowed
    // only for this draw so the map retains its original state.
    map._disableEngineStages = true;
    draw();
  } catch (error) {
    failed = true;
    failure = error;
  } finally {
    try { map._disableEngineStages = stages; } catch (error) { (errors ??= []).push(error); }
    try { scene._intermediateRendering = intermediate; } catch (error) { (errors ??= []).push(error); }
    if (policy.restoreAlpha) {
      try { engine.setAlphaMode(alpha, true); } catch (error) { (errors ??= []).push(error); }
      if (equation >= 0) try { engine.setAlphaEquation(equation); } catch (error) { (errors ??= []).push(error); }
    }
    try { engine.setDepthBuffer(depthTest); } catch (error) { (errors ??= []).push(error); }
    try { engine.setDepthWrite(depthWrite); } catch (error) { (errors ??= []).push(error); }
    try {
      if (engine._currentRenderTarget !== target) {
        if (target) engine.bindFramebuffer(target);
        else engine.restoreDefaultFramebuffer(true);
      }
    } catch (error) { (errors ??= []).push(error); }
  }
  if (errors || (failed && policy.wrapDrawFailure))
    throw new AggregateError(
      failed ? [failure, ...(errors ?? [])] : errors!,
      policy.message,
    );
  if (failed) throw failure;
}
