import { Camera } from "@babylonjs/core/Cameras/camera";
import type { Scene } from "@babylonjs/core/scene";

export type PointerCanvasSize = {
  width: number;
  height: number;
};

/**
 * CSS-pixel size Babylon `scene.pick` expects: Engine drawing buffer ×
 * hardware scaling (CreatePickingRayToRef multiplies by 1/level).
 */
export function pickBufferSize(scene: Scene): PointerCanvasSize {
  const engine = scene.getEngine();
  const scale = engine.getHardwareScalingLevel() || 1;
  return {
    width: Math.max(1, engine.getRenderWidth() * scale),
    height: Math.max(1, engine.getRenderHeight() * scale),
  };
}

/** Map a point on a canvas into Engine pick pixels. */
function mapCanvasToPick(
  canvasX: number,
  canvasY: number,
  canvas: PointerCanvasSize,
  pick: PointerCanvasSize,
): { x: number; y: number } {
  const width = canvas.width > 0 ? canvas.width : 1;
  const height = canvas.height > 0 ? canvas.height : 1;
  return {
    x: canvasX * (pick.width / width),
    y: canvasY * (pick.height / height),
  };
}

/**
 * How much wider the active camera draws than Babylon picks. A preview draws at its own target's aspect
 * (`outputRenderTarget`), while the picking ray's projection takes the Engine drawing buffer's.
 */
function drawnToPickAspect(scene: Scene, pick: PointerCanvasSize): number {
  const camera = scene.activeCamera;
  const target = camera?.outputRenderTarget?.getSize();
  if (!target || camera!.mode !== Camera.PERSPECTIVE_CAMERA || !(target.width > 0) || !(target.height > 0)) return 1;
  return (target.width / target.height) / (pick.width / pick.height);
}

/** Identity when `canvas` is omitted or empty. */
export function mapCanvasPointer(
  scene: Scene,
  canvasX: number,
  canvasY: number,
  canvas?: PointerCanvasSize,
): { x: number; y: number } {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
    return { x: canvasX, y: canvasY };
  }
  const pick = pickBufferSize(scene);
  const mapped = mapCanvasToPick(canvasX, canvasY, canvas, pick);
  const centre = pick.width / 2;
  return { x: centre + (mapped.x - centre) * drawnToPickAspect(scene, pick), y: mapped.y };
}
