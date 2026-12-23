import type { EditorCameraSessionState } from "@haptic/render";

/**
 * The 2D editor camera pose that shows a whole design-pixel frame (a Scene Layer's canvas, a SceneLayerActor's frame) in
 * `canvas`, with a tenth of it to spare on the tighter axis. Pixel-Perfect Mode reads the zoom, any other view the
 * half-height.
 */
export function layerFramePose(
  frame: { width: number; height: number; center: readonly [number, number] },
  canvas: { clientWidth: number; clientHeight: number },
): EditorCameraSessionState {
  const height = Math.max(1, canvas.clientHeight);
  const orthoHalfHeight = Math.max(frame.height, frame.width * height / Math.max(1, canvas.clientWidth)) * 0.55;
  return {
    pose3d: null,
    pose2d: { target: { x: frame.center[0], y: frame.center[1], z: 0 }, orthoHalfHeight, pixelZoom: height / (2 * orthoHalfHeight) },
  };
}
