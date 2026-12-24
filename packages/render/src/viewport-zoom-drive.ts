import type { ViewportMode } from "@haptic/core";
import {
  MAX_CAMERA_RADIUS,
  MIN_CAMERA_RADIUS,
  MIN_ORTHO_HALF_HEIGHT,
  MIN_PIXEL_ZOOM,
} from "./editor-camera-state";
import type { EditorCameraController } from "./editor-camera";
import type { RenderScheduler } from "./render-scheduler";
import { flyStepSeconds } from "./viewport-fly-keys";

/** Zoom factor of one tap of a viewport zoom button. */
export const VIEWPORT_ZOOM_TAP_FACTOR = 1.2;
/** Zoom factor per second while a viewport zoom button is held. */
export const VIEWPORT_ZOOM_RATE_PER_SECOND = 3;

/** 1 zooms in, -1 zooms out. */
export type ViewportZoomDirection = 1 | -1;

export interface ViewportZoomDriveOptions {
  scheduler?: Pick<RenderScheduler, "acquireContinuous">;
  /** When false, start and step do nothing and a running zoom ends. */
  isEnabled?: () => boolean;
  /** True applies a tap's whole step at once instead of gliding (Reduce Motion). */
  instantStep?: () => boolean;
  /**
   * True when zooming further in `direction` cannot change the view (a
   * clamped camera). Read each frame; a press at its limit ends.
   */
  atLimit?: (direction: ViewportZoomDirection) => boolean;
  /** Press clock in the `requestFrame` timebase; defaults to `performance.now()`. */
  now?: () => number;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}

export interface ViewportZoomDrive {
  /** A zoom button went down: zoom continuously in `direction` until `stop`. */
  start: (direction: ViewportZoomDirection) => void;
  /** The button was released: a press shorter than one tap step glides on to complete it, then ends. */
  stop: () => void;
  /** One whole tap step (keyboard activation): `start` then `stop`. */
  step: (direction: ViewportZoomDirection) => void;
  dispose: () => void;
}

/**
 * True when the editor camera's own clamp stops a zoom in `direction`: 3D
 * radius at either end, free 2D at its smallest half-height (zoom in), or
 * pixel-perfect 2D at its smallest pixel zoom (zoom out).
 */
export function editorZoomAtLimit(
  mode: ViewportMode,
  direction: ViewportZoomDirection,
  radius: number,
  orthoHalfHeight: number,
  pixelZoom: number,
  pixelPerfect: boolean,
): boolean {
  if (mode === "3d") {
    return direction === 1
      ? radius <= MIN_CAMERA_RADIUS
      : radius >= MAX_CAMERA_RADIUS;
  }
  if (pixelPerfect) return direction === -1 && pixelZoom <= MIN_PIXEL_ZOOM;
  return direction === 1 && orthoHalfHeight <= MIN_ORTHO_HALF_HEIGHT;
}

const TAP_LOG = Math.log(VIEWPORT_ZOOM_TAP_FACTOR);
const RATE_LOG_PER_SECOND = Math.log(VIEWPORT_ZOOM_RATE_PER_SECOND);

/**
 * Frame-driven zoom for the viewport zoom buttons, in log-zoom space: a hold
 * zooms at a constant rate, and a release before one tap step glides on at
 * that rate until the press totals exactly one tap factor. Zooms about the
 * view centre (no pivot).
 */
export function createViewportZoomDrive(
  controller: Pick<EditorCameraController, "zoom">,
  options: ViewportZoomDriveOptions = {},
): ViewportZoomDrive {
  const requestFrame =
    options.requestFrame ??
    ((callback: FrameRequestCallback) => requestAnimationFrame(callback));
  const cancelFrame =
    options.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
  const now = options.now ?? (() => performance.now());
  const enabled = () => options.isEnabled?.() ?? true;

  let disposed = false;
  let active = false;
  let direction: ViewportZoomDirection = 1;
  let held = false;
  let elapsed = 0;
  let applied = 0;
  let frameId = 0;
  let lastTime = 0;
  let releaseLease: (() => void) | null = null;

  const end = () => {
    active = false;
    held = false;
    if (frameId !== 0) {
      cancelFrame(frameId);
      frameId = 0;
    }
    releaseLease?.();
    releaseLease = null;
  };

  const tick = (time: number) => {
    frameId = 0;
    if (!active) return;
    if (!enabled() || options.atLimit?.(direction) === true) {
      end();
      return;
    }
    // The fly keys' and the joystick's cap: a slow device zooms as far per second as a fast one.
    const dt = flyStepSeconds(lastTime, time);
    lastTime = time;
    elapsed += dt;
    let target = elapsed * RATE_LOG_PER_SECOND;
    // A tap ends at exactly one step, so no frame passes it before the release has had its say (a stall can hold that back).
    if ((!held || applied < TAP_LOG) && target > TAP_LOG) target = TAP_LOG;
    const delta = target - applied;
    if (delta > 0) {
      controller.zoom(Math.exp(direction * delta));
      applied = target;
    }
    if (!held && applied >= TAP_LOG) {
      end();
      return;
    }
    frameId = requestFrame(tick);
  };

  const start = (next: ViewportZoomDirection) => {
    if (disposed || !enabled()) return;
    if (frameId !== 0) {
      cancelFrame(frameId);
      frameId = 0;
    }
    active = true;
    direction = next;
    held = true;
    elapsed = 0;
    applied = 0;
    // Seed the clock at the press so the first frame already zooms.
    lastTime = now();
    if (!releaseLease && options.scheduler) {
      releaseLease = options.scheduler.acquireContinuous("viewport-zoom");
    }
    if (options.instantStep?.() === true) {
      controller.zoom(Math.exp(direction * TAP_LOG));
      applied = TAP_LOG;
    }
    frameId = requestFrame(tick);
  };

  const stop = () => {
    if (!active || !held) return;
    held = false;
    if (applied >= TAP_LOG) end();
  };

  return {
    start,
    stop,
    step: (next) => {
      start(next);
      stop();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      end();
    },
  };
}
