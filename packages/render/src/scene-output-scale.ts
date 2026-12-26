import type { Scene } from "@babylonjs/core/scene";

type SceneOutput = { scale: number; nearest: boolean };

const outputs = new WeakMap<Scene, SceneOutput>();

/**
 * The world's render size relative to its view's output, for a scene view that
 * draws into the backbuffer (1 by default). Play with Scene Layers sets it: the
 * backbuffer keeps the view's device pixels for the layers while the world
 * renders at its render scale, and the world graph's output pass fills the
 * backbuffer (`ForwardSceneFrameGraph`). A view with an output target ignores it.
 * `nearest` has that output pass sample the world nearest-neighbour (Native
 * Resolution Scene Layers: a pixelated world enlarged by a whole multiple).
 */
export function setSceneOutputScale(scene: Scene, scale: number, options?: { nearest?: boolean }): void {
  const next = Number.isFinite(scale) && scale > 0 ? Math.min(1, scale) : 1;
  if (next === 1) outputs.delete(scene);
  else outputs.set(scene, { scale: next, nearest: options?.nearest === true });
}

export function sceneOutputScale(scene: Scene): number {
  return outputs.get(scene)?.scale ?? 1;
}

/** Whether the world's output pass enlarges it nearest-neighbour (only below an output scale of 1). */
export function sceneOutputNearest(scene: Scene): boolean {
  return outputs.get(scene)?.nearest === true;
}

/**
 * `width` × `height` at `scale`, never below one pixel. A scale of one over a whole number divides exactly, so an
 * output that is a whole multiple of the world's size gives that size back whatever the scale's rounding.
 */
export function scaledOutputSize(width: number, height: number, scale: number): { width: number; height: number } {
  const divisor = scale > 0 && scale < 1 ? Math.round(1 / scale) : 0;
  if (divisor > 1 && Math.abs(1 / scale - divisor) < 1e-9) {
    return { width: Math.max(1, Math.floor(width / divisor)), height: Math.max(1, Math.floor(height / divisor)) };
  }
  // A scale made from a whole size gives that size back, whatever its rounding.
  return { width: Math.max(1, Math.floor(width * scale + 1e-6)), height: Math.max(1, Math.floor(height * scale + 1e-6)) };
}

const pictures = new WeakMap<Scene, { width: number; height: number }>();

/**
 * The size a scene view draws its world at while that is neither its output's nor a scale of it: a Pixel Art picture's
 * samples (`ForwardSceneFrameGraph`). Null returns to the output scale. The output scale then only says what the same
 * view would draw without Pixel Art.
 */
export function setSceneWorldRenderSize(scene: Scene, size: { width: number; height: number } | null): void {
  if (size) pictures.set(scene, { width: size.width, height: size.height });
  else pictures.delete(scene);
}

/**
 * The size the world renders at for `camera`'s view: its output target's, a Pixel Art picture's samples
 * (`setSceneWorldRenderSize`), or the Engine's backbuffer at the Scene's output scale.
 */
export function sceneViewRenderSize(scene: Scene, target: { getRenderWidth(): number; getRenderHeight(): number } | null | undefined): { width: number; height: number } {
  if (target) return { width: target.getRenderWidth(), height: target.getRenderHeight() };
  const picture = pictures.get(scene);
  if (picture) return { ...picture };
  const engine = scene.getEngine();
  return scaledOutputSize(engine.getRenderWidth(true), engine.getRenderHeight(true), sceneOutputScale(scene));
}
