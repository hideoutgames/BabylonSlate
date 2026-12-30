import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { UNITS_PER_METRE } from "@haptic/core";
import type { MaterialPreviewScene } from "./material-preview";

/** Lights a preview Scene with a sun from one side, a little above halfway up the sky, and frames its lake: orbits pivot on the lake's centre, above or below its surface. */
export function stageWaterPreview({ scene, camera }: Pick<MaterialPreviewScene, "scene" | "camera">): void {
  const sun = new DirectionalLight("water-preview-sun", new Vector3(-0.3, -1, 0.6), scene);
  sun.intensity = 1.4;
  camera.lowerRadiusLimit = 8 * UNITS_PER_METRE;
  camera.upperRadiusLimit = 80 * UNITS_PER_METRE;
  // The target first: setting it works an orbit camera's radius out again, from where the camera stood.
  camera.target = Vector3.Zero();
  camera.radius = 8 * UNITS_PER_METRE;
}
