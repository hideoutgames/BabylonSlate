import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { DEFAULT_EDITOR_CAMERA_ORBIT, type ViewportMode } from "@haptic/core";
import type { RenderScheduler } from "./render-scheduler";
import {
  pixelPerfectOrthoBounds,
  pixelPerfectOrthoHalfHeight,
  pixelZoomDetent,
  type PixelPerfectSettings,
} from "./pixel-perfect";
import { worldPositionFromCanvas } from "./editor-place";
import { EDITOR_CAMERA_MODEL_LAYER } from "./editor-camera-model";
import { markTwoDViewCamera, setUnfittedCameraPlanes } from "./ortho-depth-fit";
import {
  EDITOR_CAMERA_FAR_CLIP,
  EDITOR_CAMERA_NEAR_CLIP,
  MAX_CAMERA_RADIUS,
  MIN_CAMERA_RADIUS,
  MIN_ORTHO_HALF_HEIGHT,
  MIN_PIXEL_ZOOM,
  type EditorCameraSessionState,
} from "./editor-camera-state";

/** 3D orbit a new viewport opens with and Reset Editor Camera returns to (`DEFAULT_EDITOR_CAMERA_ORBIT`). */
export const DEFAULT_CAMERA_RADIUS = DEFAULT_EDITOR_CAMERA_ORBIT.radius;
export const DEFAULT_CAMERA_ALPHA = DEFAULT_EDITOR_CAMERA_ORBIT.alpha;
export const DEFAULT_CAMERA_BETA = DEFAULT_EDITOR_CAMERA_ORBIT.beta;
/** 2D orthographic half-height a new viewport opens with and Reset Editor Camera returns to. */
export const DEFAULT_ORTHO_HALF_HEIGHT = DEFAULT_CAMERA_RADIUS / 2;
export { EDITOR_CAMERA_FAR_CLIP, EDITOR_CAMERA_NEAR_CLIP } from "./editor-camera-state";

/**
 * 2D convention (engineplan §13): the camera sits at negative Z looking toward
 * +Z on the XY plane, because Babylon is left-handed and the opposite
 * arrangement mirrors the scene. `scene.useRightHandedSystem` stays false.
 */
export const TWO_D_ALPHA = -Math.PI / 2;
export const TWO_D_BETA = Math.PI / 2;

const scratchPosition = new Vector3();
const scratchDirectionA = new Vector3();
const scratchDirectionB = new Vector3();

interface EditorCameraOptions {
  mode?: ViewportMode;
  scheduler?: Pick<RenderScheduler, "invalidate">;
  /** Half-height of the orthographic frustum in world units. */
  orthoHalfHeight?: number;
}

function plainVec(v: Vector3): { x: number; y: number; z: number } {
  return { x: v.x, y: v.y, z: v.z };
}

/** 2D canvas-space pivot; 3D zoom always keeps the camera target fixed. */
type EditorZoomPivot = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Framing captured at two-finger-down so pinch zoom is absolute, not incremental. */
type EditorFramingSnapshot = {
  target: { x: number; y: number; z: number };
  radius: number;
  orthoHalfHeight: number;
  pixelZoom: number;
};

/** How much larger than the framed box a 2D view is, so the box does not touch the edges. */
export const FRAMED_AREA_MARGIN = 1.25;

export interface EditorCameraController {
  readonly camera: ArcRotateCamera;
  readonly mode: ViewportMode;
  /** Snapshot both mode poses so a remounted engine can restore them. */
  exportSessionState: () => EditorCameraSessionState;
  /** Restore exported poses; null/undefined is a no-op. */
  importSessionState: (state: EditorCameraSessionState | null | undefined) => void;
  setMode: (mode: ViewportMode) => void;
  /** Aspect-correct orthographic bounds; call on resize and on zoom. */
  updateOrthoBounds: (aspectRatio: number) => void;
  orthoHalfHeight: () => number;
  /** Pixel-perfect 2D framing; pass null to return to free ortho zoom. */
  setPixelPerfect: (settings: PixelPerfectSettings | null) => void;
  /** Canvas height in render pixels, needed to derive pixel-perfect bounds. */
  setCanvasHeight: (heightPx: number) => void;
  /**
   * Zoom relative to the pixel-perfect framing of one texel per CSS pixel. Pinch and wheel move it continuously; the
   * view shows it at `pixelsPerTexel`, which settles on whole levels near them.
   */
  pixelZoom: () => number;
  /** True while pixel-perfect framing is set, so 2D zoom moves `pixelZoom` instead of `orthoHalfHeight`. */
  isPixelPerfect: () => boolean;
  /**
   * Render pixels per texel the pixel-perfect view shows: the zoom times the pixel ratio, settled on a whole level near
   * one (`pixelZoomDetent`); 1 without it.
   */
  pixelsPerTexel: () => number;
  /**
   * When true in 3D, `look` orbits around `camera.target` instead of looking
   * in place. No-op in 2D. Session-only; not stored on the scene document.
   */
  readonly pivotAroundCenter: boolean;
  setPivotAroundCenter: (enabled: boolean) => void;
  /**
   * Rotate look direction in place (camera position stays put) unless
   * `pivotAroundCenter` is on, in which case the eye orbits a fixed target.
   * No-op in 2D. `orbit` is an alias kept for existing call sites.
   */
  look: (deltaYaw: number, deltaPitch: number) => void;
  /** Same as `look`; kept so existing orbit call sites keep working. */
  orbit: (deltaAlpha: number, deltaBeta: number) => void;
  /**
   * Translate the camera along look (`forward`) and camera-right (`right`).
   * In 2D this is XY pan: forward → +Y, right → +X.
   */
  fly: (forward: number, right: number) => void;
  pan: (deltaX: number, deltaY: number) => void;
  zoom: (factor: number, pivot?: EditorZoomPivot) => void;
  captureFraming: () => EditorFramingSnapshot;
  restoreFraming: (snapshot: EditorFramingSnapshot) => void;
  frame: (target: Vector3, radius?: number) => void;
  /**
   * 2D: centre a box and zoom so it fills the view up to `FRAMED_AREA_MARGIN`, within the zoom limits. A box without
   * a size only centres.
   */
  frameArea: (center: Vector3, width: number, height: number) => void;
  /**
   * Back to the pose a new viewport opens with, in both mode slots: 3D orbits the origin at the default yaw, pitch
   * and distance; 2D centres the origin at the default zoom (pixel-perfect 100%).
   */
  reset: () => void;
  dispose: () => void;
}

/**
 * One camera controller parameterised by viewport mode rather than a
 * perspective-only controller with 2D bolted on later (engineplan §13.1).
 */
export function createEditorCamera(
  scene: Scene,
  options: EditorCameraOptions = {},
): EditorCameraController {
  const camera = new ArcRotateCamera(
    "editor-camera",
    DEFAULT_CAMERA_ALPHA,
    DEFAULT_CAMERA_BETA,
    DEFAULT_CAMERA_RADIUS,
    Vector3.Zero(),
    scene,
  );
  camera.lowerRadiusLimit = MIN_CAMERA_RADIUS;
  // 3D draws with these; 2D (orthographic) fits the planes to the Scene's content (`fitOrthographicDepthBeforeRender`).
  setUnfittedCameraPlanes(camera, EDITOR_CAMERA_NEAR_CLIP, EDITOR_CAMERA_FAR_CLIP);
  markTwoDViewCamera(camera);
  camera.layerMask |= EDITOR_CAMERA_MODEL_LAYER;
  camera.upperRadiusLimit = MAX_CAMERA_RADIUS;
  camera.inertia = 0;
  camera.panningInertia = 0;
  camera.inertialAlphaOffset = 0;
  camera.inertialBetaOffset = 0;
  camera.inertialRadiusOffset = 0;
  camera.inputs.clear();
  scene.activeCamera = camera;

  let mode: ViewportMode = options.mode ?? "3d";
  let pivotAroundCenter = false;
  const initialOrthoHalfHeight = options.orthoHalfHeight ?? DEFAULT_ORTHO_HALF_HEIGHT;
  let orthoHalfHeight = initialOrthoHalfHeight;
  let aspect = 1;
  let pixelPerfect: PixelPerfectSettings | null = null;
  let canvasHeightPx = 0;
  /** Live pixel-perfect zoom; pinch and wheel move it continuously and the view settles near whole levels (`pixelsPerTexel`). */
  let pixelZoom = 1;
  let pose3d: {
    target: Vector3;
    alpha: number;
    beta: number;
    radius: number;
  } | null = null;
  let pose2d: {
    target: Vector3;
    orthoHalfHeight: number;
    pixelZoom: number;
  } | null = null;

  const invalidate = () => options.scheduler?.invalidate("camera");

  const pixelsPerTexel = () => pixelPerfect ? pixelZoomDetent(pixelZoom * (pixelPerfect.pixelRatio ?? 1)) : 1;
  const pixelFramed = () => pixelPerfect !== null && mode === "2d" && canvasHeightPx > 0;

  const applyOrthoBounds = () => {
    if (pixelPerfect && pixelFramed()) {
      const scale = pixelsPerTexel();
      orthoHalfHeight = pixelPerfectOrthoHalfHeight(canvasHeightPx, pixelPerfect.pixelsPerUnit, scale);
      const bounds = pixelPerfectOrthoBounds(camera.target, { width: Math.max(1, Math.round(canvasHeightPx * aspect)), height: canvasHeightPx },
        pixelPerfect.pixelsPerUnit, scale);
      camera.orthoTop = bounds.top;
      camera.orthoBottom = bounds.bottom;
      camera.orthoLeft = bounds.left;
      camera.orthoRight = bounds.right;
      return;
    }
    camera.orthoTop = orthoHalfHeight;
    camera.orthoBottom = -orthoHalfHeight;
    camera.orthoLeft = -orthoHalfHeight * aspect;
    camera.orthoRight = orthoHalfHeight * aspect;
  };
  // Pixel-perfect bounds sit on the world's pixel grid, so they follow every move of the target (pan, fly, frame),
  // before the projection the same frame reads.
  camera.onViewMatrixChangedObservable.add(() => {
    if (pixelFramed()) applyOrthoBounds();
  });

  const applyMode = () => {
    if (mode === "2d") {
      camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      camera.alpha = TWO_D_ALPHA;
      camera.beta = TWO_D_BETA;
      // Orbiting an orthographic 2D scene is how you get lost, so pin it.
      camera.lowerAlphaLimit = TWO_D_ALPHA;
      camera.upperAlphaLimit = TWO_D_ALPHA;
      camera.lowerBetaLimit = TWO_D_BETA;
      camera.upperBetaLimit = TWO_D_BETA;
      applyOrthoBounds();
    } else {
      camera.mode = Camera.PERSPECTIVE_CAMERA;
      camera.lowerAlphaLimit = null;
      camera.upperAlphaLimit = null;
      camera.lowerBetaLimit = 0.01;
      camera.upperBetaLimit = Math.PI - 0.01;
    }
    invalidate();
  };

  const snapshotCurrent = () => {
    if (mode === "3d") {
      pose3d = {
        target: camera.target.clone(),
        alpha: camera.alpha,
        beta: camera.beta,
        radius: camera.radius,
      };
      return;
    }
    pose2d = {
      target: camera.target.clone(),
      orthoHalfHeight,
      pixelZoom,
    };
  };

  const restorePose = () => {
    if (mode === "3d") {
      if (!pose3d) return;
      camera.target.copyFrom(pose3d.target);
      camera.alpha = pose3d.alpha;
      camera.beta = pose3d.beta;
      camera.radius = pose3d.radius;
      return;
    }
    if (!pose2d) return;
    camera.target.copyFrom(pose2d.target);
    orthoHalfHeight = pose2d.orthoHalfHeight;
    pixelZoom = pose2d.pixelZoom;
    applyOrthoBounds();
  };

  applyMode();

  const look = (deltaYaw: number, deltaPitch: number) => {
    if (mode === "2d") return;
    camera.inertialAlphaOffset = 0;
    camera.inertialBetaOffset = 0;
    camera.inertialRadiusOffset = 0;
    camera.getViewMatrix();
    const position = scratchPosition.copyFrom(camera.position);
    camera.alpha += deltaYaw;
    camera.beta = Math.min(
      Math.PI - 0.01,
      Math.max(0.01, camera.beta + deltaPitch),
    );
    camera.getViewMatrix();
    if (!pivotAroundCenter) {
      camera.target.addInPlace(position.subtractInPlace(camera.position));
    }
    invalidate();
  };

  const fly = (forward: number, right: number) => {
    if (forward === 0 && right === 0) return;
    if (mode === "2d") {
      camera.target.x += right;
      camera.target.y += forward;
      invalidate();
      return;
    }
    camera.getViewMatrix();
    const lookDir = scratchDirectionA;
    const rightDir = scratchDirectionB;
    camera.getDirectionToRef(Vector3.LeftHandedForwardReadOnly, lookDir);
    camera.getDirectionToRef(Vector3.RightReadOnly, rightDir);
    camera.target.addInPlace(lookDir.scaleInPlace(forward));
    camera.target.addInPlace(rightDir.scaleInPlace(right));
    invalidate();
  };

  return {
    camera,
    get mode() {
      return mode;
    },
    get pivotAroundCenter() {
      return pivotAroundCenter;
    },
    setPivotAroundCenter: (enabled: boolean) => {
      pivotAroundCenter = enabled;
    },
    setMode: (next: ViewportMode) => {
      if (next === mode) return;
      snapshotCurrent();
      mode = next;
      applyMode();
      restorePose();
    },
    updateOrthoBounds: (aspectRatio: number) => {
      aspect = aspectRatio > 0 ? aspectRatio : 1;
      if (mode === "2d") {
        applyOrthoBounds();
        invalidate();
      }
    },
    orthoHalfHeight: () => orthoHalfHeight,
    look,
    orbit: look,
    fly,
    setPixelPerfect: (settings: PixelPerfectSettings | null) => {
      pixelPerfect = settings;
      if (mode === "2d") {
        applyOrthoBounds();
        invalidate();
      }
    },
    setCanvasHeight: (heightPx: number) => {
      canvasHeightPx = Math.max(0, heightPx);
      if (pixelPerfect && mode === "2d") {
        applyOrthoBounds();
        invalidate();
      }
    },
    pixelZoom: () => pixelZoom,
    isPixelPerfect: () => pixelPerfect !== null,
    pixelsPerTexel,
    captureFraming: () => ({
      target: plainVec(camera.target),
      radius: camera.radius,
      orthoHalfHeight,
      pixelZoom,
    }),
    restoreFraming: (snapshot) => {
      camera.target.set(snapshot.target.x, snapshot.target.y, snapshot.target.z);
      camera.radius = Math.min(
        MAX_CAMERA_RADIUS,
        Math.max(MIN_CAMERA_RADIUS, snapshot.radius),
      );
      orthoHalfHeight = Math.max(MIN_ORTHO_HALF_HEIGHT, snapshot.orthoHalfHeight);
      pixelZoom = Math.max(MIN_PIXEL_ZOOM, snapshot.pixelZoom);
      if (mode === "2d") applyOrthoBounds();
    },
    pan: (deltaX: number, deltaY: number) => {
      const right = scratchDirectionA;
      const up = scratchDirectionB;
      camera.getDirectionToRef(Vector3.RightReadOnly, right);
      camera.getDirectionToRef(Vector3.UpReadOnly, up);
      camera.target.addInPlace(right.scaleInPlace(deltaX));
      camera.target.addInPlace(up.scaleInPlace(deltaY));
      invalidate();
    },
    zoom: (factor: number, pivot?: EditorZoomPivot) => {
      if (factor <= 0) return;
      const before =
        mode === "2d" && pivot && pivot.width > 0 && pivot.height > 0
          ? worldPositionFromCanvas(
              camera,
              pivot.x,
              pivot.y,
              { width: pivot.width, height: pivot.height },
              mode,
            )
          : null;
      if (mode === "2d") {
        if (pixelPerfect) {
          pixelZoom = Math.max(MIN_PIXEL_ZOOM, pixelZoom * factor);
        } else {
          orthoHalfHeight = Math.max(MIN_ORTHO_HALF_HEIGHT, orthoHalfHeight / factor);
        }
        applyOrthoBounds();
      } else {
        camera.radius = Math.min(
          MAX_CAMERA_RADIUS,
          Math.max(MIN_CAMERA_RADIUS, camera.radius / factor),
        );
      }
      if (before && pivot) {
        camera.getViewMatrix();
        const after = worldPositionFromCanvas(
          camera,
          pivot.x,
          pivot.y,
          { width: pivot.width, height: pivot.height },
          mode,
        );
        camera.target.x += before[0] - after[0];
        camera.target.y += before[1] - after[1];
        camera.target.z += before[2] - after[2];
      }
      invalidate();
    },
    frameArea: (center: Vector3, width: number, height: number) => {
      camera.target.copyFrom(center);
      const half = Math.max(height, width / aspect) / 2 * FRAMED_AREA_MARGIN;
      if (half > 0) {
        if (pixelPerfect && canvasHeightPx > 0) {
          // The zoom whose view is `half` high: `pixelPerfectOrthoHalfHeight` is inversely proportional to it.
          const atOne = pixelPerfectOrthoHalfHeight(canvasHeightPx, pixelPerfect.pixelsPerUnit, pixelPerfect.pixelRatio ?? 1);
          pixelZoom = Math.max(MIN_PIXEL_ZOOM, atOne / half);
        } else {
          orthoHalfHeight = Math.max(MIN_ORTHO_HALF_HEIGHT, half);
        }
        applyOrthoBounds();
      }
      invalidate();
    },
    frame: (target: Vector3, radius?: number) => {
      if (mode === "3d") {
        camera.getViewMatrix();
        // Clone: Babylon assigns Vector3 setTarget by reference. Passing a
        // mesh's live _absolutePosition would stick the orbit center to it.
        camera.setTarget(target.clone(), true);
        camera.radius = Math.min(
          MAX_CAMERA_RADIUS,
          Math.max(MIN_CAMERA_RADIUS, camera.radius),
        );
      } else {
        camera.target.copyFrom(target);
      }
      if (typeof radius === "number") {
        if (mode === "2d") {
          orthoHalfHeight = Math.max(MIN_ORTHO_HALF_HEIGHT, radius);
          applyOrthoBounds();
        } else {
          camera.radius = Math.min(
            MAX_CAMERA_RADIUS,
            Math.max(MIN_CAMERA_RADIUS, radius),
          );
        }
      }
      invalidate();
    },
    reset: () => {
      pose3d = { target: Vector3.Zero(), alpha: DEFAULT_CAMERA_ALPHA, beta: DEFAULT_CAMERA_BETA, radius: DEFAULT_CAMERA_RADIUS };
      pose2d = { target: Vector3.Zero(), orthoHalfHeight: initialOrthoHalfHeight, pixelZoom: 1 };
      restorePose();
      // 2D keeps the camera at the default distance in front of the plane, as a new viewport has it.
      camera.radius = DEFAULT_CAMERA_RADIUS;
      invalidate();
    },
    exportSessionState: () => {
      snapshotCurrent();
      return {
        pose3d: pose3d
          ? {
              target: plainVec(pose3d.target),
              alpha: pose3d.alpha,
              beta: pose3d.beta,
              radius: pose3d.radius,
            }
          : null,
        pose2d: pose2d
          ? {
              target: plainVec(pose2d.target),
              orthoHalfHeight: pose2d.orthoHalfHeight,
              pixelZoom: pose2d.pixelZoom,
            }
          : null,
      };
    },
    importSessionState: (state) => {
      if (!state) return;
      pose3d = state.pose3d
        ? {
            target: new Vector3(
              state.pose3d.target.x,
              state.pose3d.target.y,
              state.pose3d.target.z,
            ),
            alpha: state.pose3d.alpha,
            beta: state.pose3d.beta,
            radius: state.pose3d.radius,
          }
        : null;
      pose2d = state.pose2d
        ? {
            target: new Vector3(
              state.pose2d.target.x,
              state.pose2d.target.y,
              state.pose2d.target.z,
            ),
            orthoHalfHeight: state.pose2d.orthoHalfHeight,
            pixelZoom: state.pose2d.pixelZoom,
          }
        : null;
      restorePose();
    },
    dispose: () => {
      camera.dispose();
    },
  };
}
