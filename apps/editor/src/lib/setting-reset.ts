import { newProjectDefaultFontGuid } from "@haptic/assets";
import { createEmptyProject, normalizeRenderEffectsSettings, type ProjectMetadata, type ProjectSettings, type RenderEffectsSettings } from "@haptic/core";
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

const kindDefaults = new Map<string, ProjectSettings>();

/**
 * The defaults that depend on how the project was created (`metadata.createdAs`): a 2D or Pixel Art Optimized project
 * starts in Display Space without effects and with Pixel-Perfect Mode on, any other in Scene Linear with Bloom and
 * Ambient Occlusion and with it off.
 */
export function projectKindDefaults({ createdAs }: Pick<ProjectMetadata, "createdAs">): {
  effects: RenderEffectsSettings;
  pixelPerfect: boolean;
} {
  const key = `${createdAs?.kind ?? ""}/${createdAs?.pixelArt === true}`;
  let start = kindDefaults.get(key);
  if (!start) kindDefaults.set(key, start = createEmptyProject("", { kind: createdAs?.kind, pixelArt: createdAs?.pixelArt }).settings);
  return { effects: normalizeRenderEffectsSettings(start.render.effects), pixelPerfect: start.twoD.pixelPerfect };
}
