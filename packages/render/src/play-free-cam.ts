import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE, UNITS_PER_METRE, type ViewportMode } from "@haptic/core";
import { MIN_ORTHO_HALF_HEIGHT } from "./editor-camera-state";
import type { CommandMessage } from "@haptic/bridge";
import {
  attachViewportFlyKeys,
  DEFAULT_FLY_SPEED,
} from "./viewport-fly-keys";
import {
  PLAY_FREE_CAM_NAME,
  refreshPlayActiveCamera,
  type SnapshotSceneBinding,
} from "./snapshot-apply";
import { captureView } from "./view-blend";

export { PLAY_FREE_CAM_NAME };

export type PlayFreeCamController = {
  enabled(): boolean;
  setEnabled(enabled: boolean): void;
  fly(forward: number, right: number): void;
  look(deltaYaw: number, deltaPitch: number): void;
  zoom(factor: number): void;
  dispose(): void;
};

/** Width over height of a 2D window when the game camera has none. */
const FALLBACK_ASPECT = 16 / 9;

/** Just short of straight up or down. */
const MAX_FREE_CAM_PITCH = Math.PI / 2 - 0.01;

/**
 * Starts `dest` at the view `source` shows now: its world pose from a freshly computed world matrix (never
 * `globalPosition`, which Babylon refreshes only when the view matrix is recomputed, so it holds the last drawn pose,
 * camera shake included, or the origin for a camera not drawn since it was posed) and its whole lens. In 3D the look
 * direction is kept and roll dropped, as `look` keeps it; in 2D the free camera faces +Z.
 */
function copyPose(source: Camera, dest: UniversalCamera, mode: ViewportMode): void {
  const view = captureView(source);
  dest.position.copyFrom(view.position);
  dest.mode = mode === "2d" ? Camera.ORTHOGRAPHIC_CAMERA : source.mode;
  dest.fov = source.fov;
  dest.fovMode = source.fovMode;
  dest.minZ = source.minZ;
  dest.maxZ = source.maxZ;
  // A window the source leaves unset is the one Babylon derives for it; a 2D free camera always needs one.
  const fallback = mode === "2d" ? DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE : null;
  dest.orthoTop = source.orthoTop ?? fallback;
  dest.orthoBottom = source.orthoBottom ?? (fallback === null ? null : -fallback);
  dest.orthoLeft = source.orthoLeft ?? (fallback === null ? null : -fallback * FALLBACK_ASPECT);
  dest.orthoRight = source.orthoRight ?? (fallback === null ? null : fallback * FALLBACK_ASPECT);
  dest.rotation.set(0, 0, 0);
  if (mode === "2d") {
    dest.rotationQuaternion = Quaternion.Identity();
    return;
  }
  dest.rotationQuaternion = levelRotation(view.rotation);
}

/** `rotation` without roll: the same look direction under a level horizon (yaw about world Y, then pitch). */
function levelRotation(rotation: Quaternion): Quaternion {
  const forward = Vector3.Forward().applyRotationQuaternion(rotation);
  const pitch = Math.asin(Math.min(1, Math.max(-1, -forward.y)));
  // Far from vertical the heading is the look direction's. Near it that is mostly rounding noise, so the screen's
  // top edge carries the heading too: for a level camera forward·cos(pitch) + up·sin(pitch) is the unit heading.
  let yaw = Math.atan2(forward.x, forward.z);
  if (Math.hypot(forward.x, forward.z) < 0.1) {
    const up = Vector3.Up().applyRotationQuaternion(rotation);
    const cos = Math.cos(pitch);
    const sin = Math.sin(pitch);
    yaw = Math.atan2(forward.x * cos + up.x * sin, forward.z * cos + up.z * sin);
  }
  return Quaternion.FromEulerAngles(pitch, yaw, 0);
}

export function createPlayFreeCamController(
  scene: Scene,
  options: {
    binding: SnapshotSceneBinding;
    mode?: ViewportMode;
    onChanged?: () => void;
  },
): PlayFreeCamController {
  const mode = options.mode ?? "3d";
  let camera: UniversalCamera | null = null;
  let enabled = false;

  const detach = () => {
    if (!camera) {
      enabled = false;
      return;
    }
    if (scene.activeCamera === camera) {
      scene.activeCamera = null;
    }
    camera.dispose();
    camera = null;
    enabled = false;
    refreshPlayActiveCamera(scene, options.binding);
  };

  const attach = () => {
    if (enabled && camera) return;
    const source = scene.activeCamera;
    const next = new UniversalCamera(PLAY_FREE_CAM_NAME, new Vector3(0, 0, -10 * UNITS_PER_METRE), scene);
    next.detachControl();
    next.inputs.clear();
    next.rotationQuaternion = Quaternion.Identity();
    if (source) copyPose(source, next, mode);
    camera = next;
    scene.activeCamera = next;
    enabled = true;
  };

  return {
    enabled: () => enabled,
    setEnabled(next) {
      if (next) attach();
      else detach();
    },
    fly(forward, right) {
      if (!camera || (forward === 0 && right === 0)) return;
      if (mode === "2d") {
        camera.position.x += right;
        camera.position.y += forward;
        options.onChanged?.();
        return;
      }
      camera.computeWorldMatrix();
      const lookDir = camera.getDirection(Vector3.Forward());
      const rightDir = camera.getDirection(Vector3.Right());
      camera.position.addInPlace(lookDir.scale(forward));
      camera.position.addInPlace(rightDir.scale(right));
      camera.computeWorldMatrix();
      options.onChanged?.();
    },
    look(deltaYaw, deltaPitch) {
      if (!camera || mode === "2d") return;
      if (!camera.rotationQuaternion) {
        camera.rotationQuaternion = Quaternion.Identity();
      }
      // World yaw and local pitch keep roll at zero; stop short of vertical so
      // the view never flips upside down and inverts yaw.
      const forwardY = Vector3.Forward().applyRotationQuaternion(camera.rotationQuaternion).y;
      const currentPitch = Math.asin(Math.min(1, Math.max(-1, -forwardY)));
      const nextPitch = Math.min(MAX_FREE_CAM_PITCH, Math.max(-MAX_FREE_CAM_PITCH, currentPitch + deltaPitch));
      const yaw = Quaternion.FromEulerAngles(0, deltaYaw, 0);
      const pitch = Quaternion.FromEulerAngles(nextPitch - currentPitch, 0, 0);
      camera.rotationQuaternion = yaw
        .multiply(camera.rotationQuaternion)
        .multiply(pitch);
      camera.rotation.set(0, 0, 0);
      camera.computeWorldMatrix();
      options.onChanged?.();
    },
    zoom(factor) {
      if (!camera || mode !== "2d" || factor <= 0) return;
      const top = Math.abs(camera.orthoTop ?? DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE);
      const right = Math.abs(camera.orthoRight ?? top * FALLBACK_ASPECT);
      const aspect = top > 0 ? right / top : FALLBACK_ASPECT;
      const next = Math.max(MIN_ORTHO_HALF_HEIGHT, top / factor);
      camera.orthoTop = next;
      camera.orthoBottom = -next;
      camera.orthoLeft = -next * aspect;
      camera.orthoRight = next * aspect;
      options.onChanged?.();
    },
    dispose() {
      detach();
    },
  };
}

export function applyPlayFreeCamCommand(
  controller: PlayFreeCamController | null | undefined,
  command: CommandMessage,
): boolean {
  if (!controller) return false;
  if (command.type === "setFreeCam") {
    controller.setEnabled(command.enabled);
    return true;
  }
  if (command.type === "possessCamera") {
    controller.setEnabled(false);
    return false;
  }
  return false;
}

export function disablePlayFreeCam(
  controller: PlayFreeCamController | null | undefined,
): void {
  controller?.setEnabled(false);
}

export type PlayFreeCamInputHandle = {
  reset: () => void;
  isInteracting: () => boolean;
  dispose: () => void;
};

/** World units per pixel of a 2D pointer pan. */
const PAN_SCALE = 0.01 * UNITS_PER_METRE;
/** Radians of look per pixel of a 3D pointer drag. */
const ORBIT_SCALE = 0.005;

export type PlayFreeCamInputOptions = {
  mode?: ViewportMode;
  keyTarget?: EventTarget;
  /** A selected runtime gizmo may own this fresh gesture instead of the camera. */
  blockPointer?: (x: number, y: number, finger: boolean) => boolean;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
};

/**
 * WASD flies (viewport fly math). Pointer drag looks in 3D and pans in 2D.
 * Two-finger pinch zooms 2D ortho. No-ops while the free camera is off.
 */
export function attachPlayFreeCamInput(
  canvas: HTMLCanvasElement,
  controller: PlayFreeCamController,
  options: PlayFreeCamInputOptions = {},
): PlayFreeCamInputHandle {
  const mode = options.mode ?? "3d";
  const enabled = () => controller.enabled();
  const keyTarget =
    options.keyTarget ??
    (typeof window !== "undefined" ? window : undefined);
  const flyKeys = keyTarget
    ? attachViewportFlyKeys(
        keyTarget,
        { fly: (forward, right) => controller.fly(forward, right) },
        canvas,
        {
          isEnabled: enabled,
          requestFrame: options.requestFrame,
          cancelFrame: options.cancelFrame,
        },
      )
    : null;

  const pointers = new Map<number, { x: number; y: number }>();
  let lastSpread = 0;

  const toCanvas = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect?.() ?? {
      left: 0,
      top: 0,
    };
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };

  const pointerSpread = (): number => {
    const samples = [...pointers.values()];
    if (samples.length < 2) return 0;
    return Math.hypot(
      samples[0]!.x - samples[1]!.x,
      samples[0]!.y - samples[1]!.y,
    );
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!enabled()) return;
    const point = toCanvas(event);
    if (options.blockPointer?.(point.x, point.y, event.pointerType === "touch")) return;
    event.preventDefault();
    canvas.focus?.({ preventScroll: true });
    pointers.set(event.pointerId, point);
    canvas.setPointerCapture?.(event.pointerId);
    lastSpread = pointerSpread();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!enabled()) return;
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    event.preventDefault();
    const point = toCanvas(event);
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    pointers.set(event.pointerId, point);
    if (pointers.size >= 2) {
      const currentSpread = pointerSpread();
      if (mode === "2d" && lastSpread > 0 && currentSpread > 0) {
        const factor = currentSpread / lastSpread;
        if (Math.abs(factor - 1) > 0.001) controller.zoom(factor);
      }
      lastSpread = currentSpread;
      return;
    }
    lastSpread = 0;
    if (dx === 0 && dy === 0) return;
    if (mode === "2d") {
      controller.fly(-dy * PAN_SCALE, -dx * PAN_SCALE);
      return;
    }
    controller.look(dx * ORBIT_SCALE, dy * ORBIT_SCALE);
  };

  const endPointer = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    lastSpread = pointerSpread();
  };

  const reset = () => {
    flyKeys?.reset();
    const captured = [...pointers.keys()];
    pointers.clear();
    lastSpread = 0;
    for (const pointerId of captured) {
      try { canvas.releasePointerCapture?.(pointerId); } catch { /* Capture may already have ended. */ }
    }
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("lostpointercapture", endPointer);
  canvas.addEventListener("blur", reset);
  keyTarget?.addEventListener("blur", reset);

  return {
    reset,
    isInteracting: () => pointers.size > 0,
    dispose: () => {
      reset();
      flyKeys?.dispose();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endPointer);
      canvas.removeEventListener("pointercancel", endPointer);
      canvas.removeEventListener("lostpointercapture", endPointer);
      canvas.removeEventListener("blur", reset);
      keyTarget?.removeEventListener("blur", reset);
    },
  };
}

export { DEFAULT_FLY_SPEED };
