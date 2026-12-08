/**
 * The editor camera's limits and its exportable state, free of Babylon so the editor's stores can read and validate
 * remembered cameras without loading the renderer.
 */

import { UNITS_PER_METRE } from "@haptic/core";

export const MIN_CAMERA_RADIUS = 0.5 * UNITS_PER_METRE;
export const MAX_CAMERA_RADIUS = 400 * UNITS_PER_METRE;
/**
 * The editor camera's near and far planes in 3D: 1 m and 10 km, Babylon's default 1 : 10,000 depth ratio at the
 * engine's centimetre scale.
 */
export const EDITOR_CAMERA_NEAR_CLIP = UNITS_PER_METRE;
export const EDITOR_CAMERA_FAR_CLIP = 10_000 * UNITS_PER_METRE;
/** Smallest 2D orthographic half-height: the free 2D zoom-in limit. */
export const MIN_ORTHO_HALF_HEIGHT = 0.01 * UNITS_PER_METRE;
/** Smallest pixel-perfect zoom: the pixel-perfect zoom-out limit. */
export const MIN_PIXEL_ZOOM = 0.01;

/** 3D editor camera pose; plain numbers so it can leave Babylon. */
export interface EditorCameraPose3d {
  target: { x: number; y: number; z: number };
  alpha: number;
  beta: number;
  radius: number;
}

/** 2D editor camera pose; plain numbers so it can leave Babylon. */
export interface EditorCameraPose2d {
  target: { x: number; y: number; z: number };
  orthoHalfHeight: number;
  pixelZoom: number;
}

/** Both mode slots, for restoring after a viewport remount or from the project's remembered cameras. */
export interface EditorCameraSessionState {
  pose3d: EditorCameraPose3d | null;
  pose2d: EditorCameraPose2d | null;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function finiteVec(value: unknown): { x: number; y: number; z: number } | null {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, z } = value as Record<string, unknown>;
  return finiteNumber(x) && finiteNumber(y) && finiteNumber(z) ? { x, y, z } : null;
}

function readPose3d(value: unknown): EditorCameraPose3d | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const target = finiteVec(raw.target);
  const { alpha, beta, radius } = raw;
  if (!target || !finiteNumber(alpha) || !finiteNumber(beta) || !finiteNumber(radius) || radius <= 0) return null;
  return {
    target,
    alpha,
    beta: Math.min(Math.PI - 0.01, Math.max(0.01, beta)),
    radius: Math.min(MAX_CAMERA_RADIUS, Math.max(MIN_CAMERA_RADIUS, radius)),
  };
}

function readPose2d(value: unknown): EditorCameraPose2d | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const target = finiteVec(raw.target);
  const { orthoHalfHeight, pixelZoom } = raw;
  if (!target || !finiteNumber(orthoHalfHeight) || orthoHalfHeight <= 0 || !finiteNumber(pixelZoom) || pixelZoom <= 0) {
    return null;
  }
  return {
    target,
    orthoHalfHeight: Math.max(MIN_ORTHO_HALF_HEIGHT, orthoHalfHeight),
    pixelZoom: Math.max(MIN_PIXEL_ZOOM, pixelZoom),
  };
}

/**
 * An editor camera state read back from untrusted data (`layout.json`): a mode slot that is not a complete pose of
 * finite numbers with a positive zoom is dropped, limits are clamped, and null means nothing usable is left.
 */
export function readEditorCameraSessionState(value: unknown): EditorCameraSessionState | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const pose3d = readPose3d(raw.pose3d);
  const pose2d = readPose2d(raw.pose2d);
  return pose3d || pose2d ? { pose3d, pose2d } : null;
}
