import { createEmptyProject, type ProjectSettings, type RenderEffectsSettings } from "@haptic/core";
import { defaultEngineSettings } from "@haptic/vfs";
import { expect, it, vi } from "vitest";
import { engineSettingReset, projectKindDefaults, projectSettingDefaults, settingReset } from "./setting-reset";

/** The settings of a project that differ from what its Resets restore. */
function changedSettings(settings: ProjectSettings): string[] {
  const start = projectSettingDefaults();
  const { effects, pixelPerfect } = projectKindDefaults(settings);
  const defaults: ProjectSettings = { ...start, render: { ...start.render, effects }, twoD: { ...start.twoD, pixelPerfect } };
  const changed: string[] = [];
  const compare = (value: unknown, expected: unknown, path: string) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const key of Object.keys(value)) compare((value as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key], path ? `${path}.${key}` : key);
    } else if (settingReset(value, expected, () => {}).changed) changed.push(path);
  };
  compare({ ...settings, fonts: defaults.fonts }, defaults, "");
  return changed;
}

it("finds nothing to reset in a new 3D or 2D project", () => {
  expect(changedSettings(createEmptyProject("3D").settings)).toEqual([]);
  expect(changedSettings(createEmptyProject("2D", { kind: "2d" }).settings)).toEqual([]);
});

it.each([["3D", "empty"], ["2D", "2d"]] as const)("offers to reset the one setting that changed in a %s project, and none of those that go with it", (_name, kind) => {
  const { settings } = createEmptyProject("", { kind });
  const effects = settings.render.effects!;
  const withEffects = (patch: Partial<RenderEffectsSettings>): ProjectSettings => ({ ...settings, render: { ...settings.render, effects: { ...effects, ...patch } } });
  const toggled = kind === "2d" ? "sceneLinear" : "displaySpace";
  expect(changedSettings(withEffects({ colorPipeline: { mode: toggled } }))).toEqual(["render.effects.colorPipeline.mode"]);
  expect(changedSettings(withEffects({ bloom: { ...effects.bloom, enabled: !effects.bloom.enabled } }))).toEqual(["render.effects.bloom.enabled"]);
  expect(changedSettings(withEffects({ ambientOcclusion: { ...effects.ambientOcclusion, enabled: !effects.ambientOcclusion.enabled } }))).toEqual(["render.effects.ambientOcclusion.enabled"]);
  expect(changedSettings({ ...settings, twoD: { ...settings.twoD, pixelPerfect: !settings.twoD.pixelPerfect } })).toEqual(["twoD.pixelPerfect"]);
});

it("restores one engine setting to what a new installation has", () => {
  const onChange = vi.fn();
  const reset = engineSettingReset({ ...defaultEngineSettings(), viewportFrameCap: 30 }, onChange);
  expect(reset("viewportFlySpeed").changed).toBe(false);
  expect(reset("viewportFrameCap").changed).toBe(true);
  reset("viewportFrameCap").restore();
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ viewportFrameCap: 60 });
});
