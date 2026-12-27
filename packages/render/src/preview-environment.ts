import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { parseSkyboxProperties } from "@haptic/core";
import { applyEnvironmentLighting } from "./environment-lighting";
import { createSkyboxMeshFor } from "./skybox";

export const PREVIEW_SKYBOX_MESH_NAME = "previewSkybox";

/**
 * Interactive previews (Model, Animation, Skeleton, Material, Camera Shake, opt-in Particle) show the sky a new
 * Skybox does, the Atmosphere, with the default sun where the preview has no Directional Light. Its clouds' pictures
 * are the Engine's one shared upload.
 *
 * The sky also lights the preview, as a Scene with Environment Source Skybox does: without it a metal reflects nothing
 * and draws black. Frame readiness therefore waits for the sky's upload and filtering, so reflections never appear
 * after the first frame.
 *
 * Prefab Preview opts out (black clear), and hidden retarget hosts never call this. Thumbnails take the light of one
 * shared sky and draw none (`thumbnail-sky.ts`).
 */
export function installPreviewEnvironment(scene: Scene): Mesh {
  const sky = createSkyboxMeshFor(scene, PREVIEW_SKYBOX_MESH_NAME, parseSkyboxProperties(undefined));
  applyEnvironmentLighting(scene, null, undefined, { skybox: true });
  return sky;
}
