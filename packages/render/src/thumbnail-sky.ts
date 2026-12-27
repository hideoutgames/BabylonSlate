import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Scene } from "@babylonjs/core/scene";
import { parseSkyboxProperties } from "@haptic/core";
import { applyEnvironmentLighting } from "./environment-lighting";
import { PARKED_FILTERED_ENVIRONMENT_MS } from "./environment-prefilter";
import { createPreviewLighting } from "./preview-lighting";
import { PREVIEW_SKYBOX_MESH_NAME } from "./preview-environment";
import { createSkyboxMeshFor } from "./skybox";

/** One Engine's sky for thumbnails, never drawn: the Scene that holds it, and how many captures light from it. */
interface ThumbnailSky {
  scene: Scene;
  captures: number;
  idle: ReturnType<typeof setTimeout> | undefined;
  dispose(): void;
}

const skies = new WeakMap<AbstractEngine, ThumbnailSky>();

function skyFor(engine: AbstractEngine): ThumbnailSky {
  const held = skies.get(engine);
  if (held) return held;
  // Virtual: no Engine list names it, so nothing renders it or waits for it.
  const scene = new Scene(engine, { virtual: true });
  // The sky follows the previews' key light, so a thumbnail reflects what the asset's own preview does.
  createPreviewLighting(scene);
  createSkyboxMeshFor(scene, PREVIEW_SKYBOX_MESH_NAME, parseSkyboxProperties(undefined));
  const dispose = () => {
    if (skies.get(engine) !== sky) return;
    skies.delete(engine);
    clearTimeout(sky.idle);
    engine.onContextLostObservable.remove(lost);
    engine.onDisposeObservable.remove(disposed);
    scene.dispose();
  };
  const sky: ThumbnailSky = { scene, captures: 0, idle: undefined, dispose };
  skies.set(engine, sky);
  // Its light was drawn on the GPU: a restored context gets a new one with the next capture.
  const lost = engine.onContextLostObservable.add(dispose);
  const disposed = engine.onDisposeObservable.add(dispose);
  return sky;
}

/**
 * Lights a thumbnail's Scene from the previews' sky, without which a metal reflects nothing and draws black. Every
 * capture shares one sky and one filtering of it, kept until none has used them for `PARKED_FILTERED_ENVIRONMENT_MS`,
 * as the filtered cube itself is. Nothing of the sky is drawn: the image stays transparent around the asset.
 */
export function lightThumbnailFromSky(scene: Scene): void {
  const sky = skyFor(scene.getEngine());
  clearTimeout(sky.idle);
  sky.captures += 1;
  applyEnvironmentLighting(scene, null, undefined, { skybox: true, skyScene: sky.scene });
  scene.onDisposeObservable.addOnce(() => {
    sky.captures -= 1;
    if (sky.captures === 0) sky.idle = setTimeout(sky.dispose, PARKED_FILTERED_ENVIRONMENT_MS);
  });
}
