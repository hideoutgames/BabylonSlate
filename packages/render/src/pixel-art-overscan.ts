import { Camera } from "@babylonjs/core/Cameras/camera";
import { Matrix } from "@babylonjs/core/Maths/math.vector";

/**
 * A Pixel Art picture is whole game pixels, so it reaches up to one game pixel past the right and the bottom edge of an
 * output its pixel does not divide (`pixelArtGrid`). While the world's passes draw that picture, the camera's projection
 * covers it, with the output's own view as its top left part: the game keeps the projection of its output, so what a
 * pick, a projection to the screen or a Scene Layer computes from the camera still lands on the pixel the picture shows
 * there. `beginProjectionOverscan` and `endProjectionOverscan` bracket those passes within one frame.
 *
 * Both ends compute the camera's projection anew, since Babylon computes it for the target that is bound, and so tell
 * the camera's projection observers. Those are this file's and the authored lens's (`setAuthoredCameraAspect`), which
 * give the same matrix for the same camera: a still camera's frames draw with equal matrices, so they are held as any
 * other view's are (`repeated-frames.ts`), and nothing reads the notification as the camera having moved.
 */
export interface ProjectionOverscan {
  /** The output's share of the picture across and down, each at most 1. */
  shareX: number;
  shareY: number;
  /** The output's width over its height, which the game's own projection has. */
  aspect: number;
}

type Hooked = { overscan: ProjectionOverscan | null; adjusting: boolean };
/** Where a projection is widened: nothing is allocated for a frame. */
const scratch = new Float32Array(16);
const hooked = new WeakMap<Camera, Hooked>();

/** The overscan of a picture `pixel` output pixels a side of `width` by `height` game pixels over an output; null where it covers it exactly. */
export function projectionOverscan(output: { width: number; height: number }, grid: { pixel: number; width: number; height: number }): ProjectionOverscan | null {
  const shareX = output.width / (grid.width * grid.pixel), shareY = output.height / (grid.height * grid.pixel);
  if (!(shareX > 0 && shareY > 0) || (shareX >= 1 && shareY >= 1)) return null;
  return { shareX: Math.min(1, shareX), shareY: Math.min(1, shareY), aspect: output.width / output.height };
}

/**
 * `projection` (Babylon's row-vector layout) as the output's own, then widened so the output's view is the top left
 * `shareX` by `shareY` of what it covers. `targetAspect` is the aspect of the target it was computed for: a perspective
 * projection that follows its target's aspect is first brought back to the output's.
 */
export function applyProjectionOverscan(m: Float32Array | number[], overscan: ProjectionOverscan, perspective: boolean, verticalFixed: boolean, targetAspect: number): void {
  const { shareX, shareY, aspect } = overscan;
  let scaleX = 1, scaleY = 1;
  // Perspective projections hold their aspect as the ratio of the two scales; an authored lens keeps the output's.
  if (perspective && m[0] !== 0 && Math.abs(m[5]! / m[0]! - targetAspect) <= 1e-6 * targetAspect && targetAspect > 0) {
    if (verticalFixed) scaleX = targetAspect / aspect;
    else scaleY = aspect / targetAspect;
  }
  for (let row = 0; row < 4; row++) {
    const w = m[row * 4 + 3]!;
    // Left edges stay: x' = shareX x + (shareX - 1) w. Top edges stay: y' = shareY y + (1 - shareY) w.
    m[row * 4] = shareX * scaleX * m[row * 4]! + (shareX - 1) * w;
    m[row * 4 + 1] = shareY * scaleY * m[row * 4 + 1]! + (1 - shareY) * w;
  }
}

/** From now until `endProjectionOverscan`, every projection `camera` computes covers the picture. */
export function beginProjectionOverscan(camera: Camera, overscan: ProjectionOverscan): void {
  let state = hooked.get(camera);
  if (!state) {
    const created: Hooked = { overscan: null, adjusting: false };
    // After any hook that gives the camera its own lens (an authored aspect): the overscan is applied to the result.
    camera.onProjectionMatrixChangedObservable.add((current) => {
      const active = created.overscan;
      if (!active || created.adjusting) return;
      created.adjusting = true;
      try {
        const projection = current.getProjectionMatrix();
        scratch.set(projection.m);
        applyProjectionOverscan(scratch, active, current.mode !== Camera.ORTHOGRAPHIC_CAMERA, current.fovMode === Camera.FOVMODE_VERTICAL_FIXED,
          current.getEngine().getAspectRatio(current));
        Matrix.FromArrayToRef(scratch, 0, projection);
      } finally {
        created.adjusting = false;
      }
    });
    hooked.set(camera, created);
    state = created;
  }
  state.overscan = overscan;
  camera.getProjectionMatrix(true);
}

/** Ends the overscan `beginProjectionOverscan` began: the camera computes the output's projection again. */
export function endProjectionOverscan(camera: Camera): void {
  const state = hooked.get(camera);
  if (!state?.overscan) return;
  state.overscan = null;
  camera.getProjectionMatrix(true);
}
