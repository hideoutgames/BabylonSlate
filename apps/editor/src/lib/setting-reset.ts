import { newProjectDefaultFontGuid } from "@haptic/assets";
import { createEmptyProject, normalizeRenderEffectsSettings, type ProjectSettings, type RenderEffectsSettings } from "@haptic/core";
import { defaultEngineSettings, type EngineSettings } from "@haptic/vfs";
import { jsonEqual } from "./component-overrides";

/** A setting's Reset: whether its value differs from the default, and how to restore it. */
export interface SettingReset {
  changed: boolean;
  restore: () => void;
}

export function settingReset<T>(value: T, defaultValue: T, restore: (value: T) => void): SettingReset {
  // A copy, so editing the restored value never edits the shared default.
  return { changed: !jsonEqual(value, defaultValue), restore: () => restore(structuredClone(defaultValue)) };
}

let engineDefaults: EngineSettings | undefined;

/** What Reset restores in Engine Settings: what a new installation has. */
export function engineSettingDefaults(): EngineSettings {
  return (engineDefaults ??= defaultEngineSettings());
}

/** Resets for Engine Settings rows, each by the setting it edits. */
export function engineSettingReset(settings: EngineSettings, onChange: (patch: Partial<EngineSettings>) => void | Promise<void>) {
  const defaults = engineSettingDefaults();
  return <K extends keyof EngineSettings>(key: K): SettingReset =>
    settingReset(settings[key], defaults[key], (value) => void onChange({ [key]: value } as Partial<EngineSettings>));
}

let projectDefaults: ProjectSettings | undefined;

/** What Reset restores in Project Settings: what a new project starts with. */
export function projectSettingDefaults(): ProjectSettings {
  if (!projectDefaults) {
    const { settings } = createEmptyProject("");
    projectDefaults = { ...settings, fonts: { ...settings.fonts, defaultFontGuid: newProjectDefaultFontGuid(false) } };
  }
  return projectDefaults;
}

/**
 * The defaults of the two settings a new 2D project starts with differently: Display Space and Pixel-Perfect Mode on,
 * where any other project has Scene Linear and off. A project does not say which it was, so each setting takes its
 * default from the other, and an untouched project of either kind offers no Reset.
 */
export function projectKindDefaults({ render, twoD }: Pick<ProjectSettings, "render" | "twoD">): {
  colorPipeline: RenderEffectsSettings["colorPipeline"];
  pixelPerfect: boolean;
} {
  return {
    colorPipeline: { mode: twoD.pixelPerfect ? "displaySpace" : "sceneLinear" },
    pixelPerfect: normalizeRenderEffectsSettings(render.effects).colorPipeline.mode === "displaySpace",
  };
}
