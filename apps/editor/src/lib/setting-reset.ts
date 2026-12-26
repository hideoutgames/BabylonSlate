import { newProjectDefaultFontGuid } from "@haptic/assets";
import {
  createEmptyProject,
  normalizeEnvironmentLightingSettings,
  normalizeRenderEffectsSettings,
  type EnvironmentLightingSettings,
  type ProjectSettings,
  type QualityGroup,
  type RenderEffectsSettings,
  type ScalabilitySettings,
} from "@haptic/core";
import { defaultEngineSettings, type EngineSettings } from "@haptic/vfs";
import { jsonEqual } from "./component-overrides";

/** A setting's Reset: whether its value differs from the default, and how to restore it. */
export interface SettingReset {
  changed: boolean;
  /** Reset follows a value set elsewhere instead of a default: until the setting is changed, its row shows that value greyed. */
  follows?: boolean;
  /** What it restores, where that is more than its own row. */
  name?: string;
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

/**
 * Resets for Engine Settings rows, each by the setting it edits. Reset removes the setting from this device (`undefined`
 * in the patch) instead of storing today's default, so it follows the default of every later build too.
 */
export function engineSettingReset(settings: EngineSettings, onChange: (patch: Partial<EngineSettings>) => void | Promise<void>) {
  const defaults = engineSettingDefaults();
  return <K extends keyof EngineSettings>(key: K): SettingReset =>
    settingReset(settings[key], defaults[key], () => void onChange({ [key]: undefined }));
}

/**
 * `value` with one field `undefined`: in an edit of an Engine Setting stored by field, that field leaves the device and
 * follows its default again.
 */
export function withoutField<T extends object>(value: T, field: keyof T): T {
  return { ...value, [field]: undefined };
}

/** A device's Scalability with `groups` left to the level every device starts at. */
export function withoutQualityGroups(settings: ScalabilitySettings, groups: readonly QualityGroup[]): ScalabilitySettings {
  return groups.reduce((edited, group) => group === "shadows"
    ? withoutField(edited, group)
    : { ...edited, quality: withoutField(edited.quality, group) }, settings);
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

let project2dDefaults: ProjectSettings | undefined;

/**
 * The defaults that depend on the kind of project: a new 2D project starts in Display Space without effects and with
 * Pixel-Perfect Mode on; any other with that off, in Scene Linear with Bloom, Ambient Occlusion and more Contrast, and
 * with a lower Environment Intensity. A project does not say which it was, so most of four of those settings (Color
 * Pipeline, Bloom, Ambient Occlusion and Pixel-Perfect Mode) decide: changing one offers a Reset of that one only, and
 * an untouched project of either kind offers none.
 */
export function projectKindDefaults({ render, twoD }: Pick<ProjectSettings, "render" | "twoD">): {
  effects: RenderEffectsSettings;
  environmentLighting: EnvironmentLightingSettings;
  pixelPerfect: boolean;
} {
  const { colorPipeline, bloom, ambientOcclusion } = normalizeRenderEffectsSettings(render.effects);
  const signs = [twoD.pixelPerfect, colorPipeline.mode === "displaySpace", !bloom.enabled, !ambientOcclusion.enabled].filter(Boolean).length;
  const is2d = signs > 2 || (signs === 2 && twoD.pixelPerfect);
  const start = is2d ? (project2dDefaults ??= createEmptyProject("", { kind: "2d" }).settings) : projectSettingDefaults();
  return {
    effects: normalizeRenderEffectsSettings(start.render.effects),
    environmentLighting: normalizeEnvironmentLightingSettings(start.render.environmentLighting),
    pixelPerfect: start.twoD.pixelPerfect,
  };
}
