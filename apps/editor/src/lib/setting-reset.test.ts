import { createEmptyProject, type ProjectSettings } from "@haptic/core";
import { defaultEngineSettings } from "@haptic/vfs";
import { expect, it, vi } from "vitest";
import { engineSettingReset, projectKindDefaults, projectSettingDefaults, settingReset } from "./setting-reset";

/** The settings of a project that differ from what its Resets restore. */
function changedSettings(settings: ProjectSettings): string[] {
  const start = projectSettingDefaults();
  const { colorPipeline, pixelPerfect } = projectKindDefaults(settings);
  const defaults: ProjectSettings = {
    ...start,
    render: { ...start.render, effects: { ...start.render.effects!, colorPipeline } },
    twoD: { ...start.twoD, pixelPerfect },
  };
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

it("offers to reset Color Pipeline and Pixel-Perfect Mode once one of them changes", () => {
  const { settings } = createEmptyProject("3D");
  const displaySpace: ProjectSettings = {
    ...settings,
    render: { ...settings.render, effects: { ...settings.render.effects!, colorPipeline: { mode: "displaySpace" } } },
  };
  expect(changedSettings(displaySpace)).toContain("render.effects.colorPipeline.mode");
  expect(projectKindDefaults(displaySpace).colorPipeline.mode).toBe("sceneLinear");
  expect(changedSettings({ ...settings, twoD: { ...settings.twoD, pixelPerfect: true } })).toContain("twoD.pixelPerfect");
});

it("restores one engine setting to what a new installation has", () => {
  const onChange = vi.fn();
  const reset = engineSettingReset({ ...defaultEngineSettings(), viewportFrameCap: 30 }, onChange);
  expect(reset("viewportFlySpeed").changed).toBe(false);
  expect(reset("viewportFrameCap").changed).toBe(true);
  reset("viewportFrameCap").restore();
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ viewportFrameCap: 60 });
});
