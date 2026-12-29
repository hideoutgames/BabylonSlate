import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

/**
 * A scene or SceneLayer load that the graphics context's loss ended. A mobile browser drops the context under memory
 * pressure; every host reports it as `scene.loading.contextLost` (`sceneLoadFailure`), which the Feature Test Check retries once.
 */
export class RenderingContextLostError extends Error {
  override readonly name = "RenderingContextLostError";
}

/** Whether `error`, or an error it wraps, is a load the graphics context's loss ended. */
export function isRenderingContextLostError(error: unknown): boolean {
  for (let current = error, depth = 0; current instanceof Error && depth < 8; current = current.cause, depth += 1) {
    if (current instanceof RenderingContextLostError) return true;
  }
  return false;
}

/**
 * Whether `engine`'s graphics context is lost now. Pinned Babylon 9.40 sets `_contextWasLost` from the loss event until
 * it has restored the context; the context itself (`_gl`) is lost a little before that event arrives.
 */
export function isEngineContextLost(engine: AbstractEngine): boolean {
  const { _contextWasLost, _gl } = engine as unknown as { _contextWasLost?: boolean; _gl?: WebGL2RenderingContext | null };
  return _contextWasLost === true || _gl?.isContextLost?.() === true;
}
