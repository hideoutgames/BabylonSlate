import { normalizeRenderProjectSettings, type RenderProjectSettings } from "./project";
import { deviceClass, type DeviceClass } from "./game-environment";
import {
  isQualityLevel,
  normalizeRenderingQuality,
  QUALITY_GROUPS,
  QUALITY_LEVELS,
  qualityPresetPatch,
  resolveRenderingQuality,
  type QualityLevel,
  type QualityOverrides,
  type RenderingQuality,
} from "./render-quality";
import {
  normalizeShadowProjectSettings,
  normalizeShadowSettings,
  normalizeShadowScalabilitySettings,
  splitShadowOverrides,
  type ShadowScalabilitySettings,
  type ShadowSettings,
} from "./shadows";

/**
 * Scalability: every quality group and the Shadows settings. They belong to the device (its Engine Settings), never to
 * a project: the editor, Play and Preview Build use the values of the device they run on, and packaging bakes the
 * packaging device's values into the game as its starting values. The device decides quality and cost; the project
 * decides methods and content-dependent values (its Anti-Aliasing Method, shadow defaults and Occlusion Culling).
 */
export interface ScalabilitySettings {
  quality: RenderingQuality;
  shadows: ShadowScalabilitySettings;
}

/**
 * What renders or runs: the project's authored rendering settings with a device's Scalability. Its `shadows` holds
 * both parts: the project's shadow defaults and the device's Shadows.
 */
export type RenderSettings = Omit<RenderProjectSettings, "shadows"> & Omit<ScalabilitySettings, "shadows"> & {
  shadows: ShadowSettings;
};

/**
 * Applies a quality patch (`qualityPresetPatch`, `qualitySettingPatch`) to a Scalability block, or to a whole render
 * block, whose other fields (the project's shadow defaults among them) pass through.
 */
export function applyScalabilityPatch<T extends { quality: RenderingQuality; shadows: ShadowScalabilitySettings }>(
  settings: T,
  patch: QualityOverrides,
): T {
  const { shadows, ...quality } = resolveRenderingQuality(settings, {}, patch);
  return { ...settings, shadows: { ...settings.shadows, ...splitShadowOverrides(shadows).scalability }, quality };
}

/** The level every group starts at on each class of device. */
const STARTING_LEVELS = { phone: "low", tablet: "medium", desktop: "high" } as const satisfies Record<DeviceClass, QualityLevel>;

/** The level every group starts at on a device: Low on a phone, Medium on a tablet, High on a desktop or laptop. */
export function defaultQualityLevel(device: DeviceClass = deviceClass()): QualityLevel {
  return STARTING_LEVELS[device];
}

const settingsByLevel = new Map<QualityLevel, ScalabilitySettings>();

/** A device that has never chosen Scalability: `defaultQualityLevel` in every group, Shadows included. */
export function defaultScalabilitySettings(device?: DeviceClass): ScalabilitySettings {
  const level = defaultQualityLevel(device);
  let settings = settingsByLevel.get(level);
  if (!settings) {
    settings = applyScalabilityPatch(
      { quality: normalizeRenderingQuality(undefined), shadows: normalizeShadowScalabilitySettings(undefined) },
      qualityPresetPatch(level),
    );
    settingsByLevel.set(level, settings);
  }
  return structuredClone(settings);
}

/**
 * What a packaged game starts with where it runs: the packaging device's Scalability, but no group above the level this
 * device would start at itself, so a game packaged on a desktop does not open at High on a phone. A Custom group keeps
 * its values: someone chose them for the game.
 */
export function startingRenderSettings<T extends { quality: RenderingQuality; shadows: ShadowScalabilitySettings }>(
  packaged: T,
  device?: DeviceClass,
): T {
  const most = defaultQualityLevel(device);
  if (most === "high") return packaged;
  let settings = packaged;
  for (const group of QUALITY_GROUPS) {
    const preset = (group === "shadows" ? packaged.shadows : packaged.quality[group]).preset;
    if (isQualityLevel(preset) && QUALITY_LEVELS.indexOf(preset) > QUALITY_LEVELS.indexOf(most))
      settings = applyScalabilityPatch(settings, qualityPresetPatch(most, group));
  }
  return settings;
}

/**
 * A missing quality group or Shadows block takes the device's default (`defaultScalabilitySettings`); a present one
 * normalizes on its own. Fields a device does not own (the project's shadow fields, removed fields) are dropped.
 */
export function normalizeScalabilitySettings(value: unknown): ScalabilitySettings {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<Record<keyof ScalabilitySettings, unknown>>
    : {};
  const defaults = defaultScalabilitySettings();
  const quality = source.quality && typeof source.quality === "object" && !Array.isArray(source.quality)
    ? normalizeRenderingQuality({ ...defaults.quality, ...source.quality })
    : defaults.quality;
  const shadows = source.shadows === undefined ? defaults.shadows : normalizeShadowScalabilitySettings(source.shadows);
  return { quality, shadows };
}

/** The one place a project's rendering settings and a device's Scalability become what renders. */
export function resolveRenderSettings(project: RenderProjectSettings, scalability: ScalabilitySettings): RenderSettings {
  // Normalized as a whole, so its fields keep the order every other resolved shadow block has (`qualityValuesKey`
  // compares them as text).
  const shadows: ShadowSettings = normalizeShadowSettings({
    ...normalizeShadowProjectSettings(project.shadows),
    ...splitShadowOverrides(scalability.shadows).scalability,
  });
  return { ...project, quality: scalability.quality, shadows };
}

/** The composite across a boundary (an export manifest, Play options): both parts normalized. */
export function normalizeRenderSettings(value: unknown): RenderSettings {
  return resolveRenderSettings(normalizeRenderProjectSettings(value), normalizeScalabilitySettings(value));
}
