import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Scene } from "@babylonjs/core/scene";
import { RENDER_QUALITY_PROFILES } from "@haptic/core";
import { expect } from "vitest";
import { setSceneRenderSettings } from "../scene-render-mode";

/** Holds that `table` is read without anisotropy at every quality level that is applied once it is made, where a picture takes the level's. */
export function expectNoAnisotropyAtAnyLevel(scene: Scene, table: () => BaseTexture): void {
  Object.assign(scene.getEngine().getCaps(), { maxAnisotropy: 16 });
  const picture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  for (const level of ["low", "ultra", "medium"] as const) {
    setSceneRenderSettings(scene, { mode: "pbr", quality: RENDER_QUALITY_PROFILES[level] });
    expect([picture.anisotropicFilteringLevel, table().anisotropicFilteringLevel], level).toEqual([RENDER_QUALITY_PROFILES[level].textures.anisotropy, 1]);
  }
  picture.dispose();
}
