import type { Scene } from "@babylonjs/core/scene";
import { qualitySettingPatch, type AntiAliasingMethod, type AntiAliasingMode, type AntiAliasingQuality } from "@haptic/core";
import { sceneRenderingSettings } from "../render-settings";

/**
 * A project Anti-Aliasing Method and device Anti-Aliasing Quality that resolve to `mode` (`resolveAntiAliasingMode`),
 * for tests and proofs that ask for what draws rather than how it is chosen.
 */
export function antiAliasingSettingsFor(mode: AntiAliasingMode): { method: AntiAliasingMethod; quality: AntiAliasingQuality } {
  switch (mode) {
    case "msaa4": return { method: "msaa", quality: "high" };
    case "msaa2": return { method: "msaa", quality: "medium" };
    case "fxaa": return { method: "fxaa", quality: "high" };
    case "off": return { method: "off", quality: "high" };
  }
}

/**
 * Makes `scene` ask for `mode` as a session would: the method as a project-owned override, the quality as a quality
 * override. The caller updates the Scene's settings afterwards (`updateSceneRenderingSettings`).
 */
export function requestSceneAntiAliasingMode(scene: Scene, mode: AntiAliasingMode): void {
  const state = sceneRenderingSettings(scene);
  const { method, quality } = antiAliasingSettingsFor(mode);
  state.runtimeOverrides = { ...state.runtimeOverrides, antiAliasing: { method } };
  state.qualityOverrides = qualitySettingPatch("postprocessing", { antiAliasingQuality: quality });
}
