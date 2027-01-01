import type { Camera } from "@babylonjs/core/Cameras/camera";

/**
 * Has `camera` look from two places along X by turns: each call of what it returns goes to the other. Both views are
 * worked out now, so a turn costs nothing. What is planned for the view is made anew at each, with no frame prepared, and
 * a test can read what the plan alone allocates: one reading, with nothing to take from it.
 */
export function lookByTurns(camera: Camera, places: readonly [left: number, right: number]): () => void {
  const views = places.map((x) => {
    camera.position.x = x;
    camera.getViewMatrix(true);
    camera.getProjectionMatrix(true);
    return camera.getTransformationMatrix().clone();
  });
  let turn = 1;
  camera.getTransformationMatrix = () => views[turn]!;
  return () => { turn = 1 - turn; };
}
