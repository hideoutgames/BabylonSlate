import { normalizeRenderProjectSettings, type RenderProjectSettings } from "./project";
import {
  normalizeRenderingQuality,
  qualityPresetPatch,
  resolveRenderingQuality,
  type QualityOverrides,
  type RenderingQuality,
} from "./render-quality";
import { normalizeShadowSettings, type ShadowSettings } from "./shadows";

/**
 * Scalability: every quality group and the Shadows settings. They belong to the device (its Engine Settings), never to
 * a project: the editor, Play and Preview Build use the values of the device they run on, and packaging bakes the
 * packaging device's values into the game as its starting values.
 */
export interface ScalabilitySettings {
  quality: RenderingQuality;
  shadows: ShadowSettings;
}

/** What renders or runs: the project's authored rendering settings with a device's Scalability. */
export type RenderSettings = RenderProjectSettings & ScalabilitySettings;

/**
 * Applies a quality patch (`qualityPresetPatch`, `qualitySettingPatch`) to a Scalability block, or to a whole render
 * block, whose other fields pass through.
 */
export function applyScalabilityPatch<T extends ScalabilitySettings>(settings: T, patch: QualityOverrides): T {
  const { shadows, ...quality } = resolveRenderingQuality(settings, {}, patch);
  return { ...settings, shadows, quality };
}

const DEFAULT_SCALABILITY_SETTINGS: ScalabilitySettings = applyScalabilityPatch(
  { quality: normalizeRenderingQuality(undefined), shadows: normalizeShadowSettings(undefined) },
  qualityPresetPatch("high"),
);

/** High in every group, Shadows included: a device that has never chosen Scalability. */
export function defaultScalabilitySettings(): ScalabilitySettings {
  return structuredClone(DEFAULT_SCALABILITY_SETTINGS);
}

/** A missing quality group or Shadows block takes the default (High); a present one normalizes on its own. */
export function normalizeScalabilitySettings(value: unknown): ScalabilitySettings {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<Record<keyof ScalabilitySettings, unknown>>
    : {};
  const defaults = defaultScalabilitySettings();
  const quality = source.quality && typeof source.quality === "object" && !Array.isArray(source.quality)
    ? normalizeRenderingQuality({ ...defaults.quality, ...source.quality })
    : defaults.quality;
  const shadows = source.shadows === undefined ? defaults.shadows : normalizeShadowSettings(source.shadows);
  return { quality, shadows };
}

/** The one place a project's rendering settings and a device's Scalability become what renders. */
export function resolveRenderSettings(project: RenderProjectSettings, scalability: ScalabilitySettings): RenderSettings {
  return { ...project, quality: scalability.quality, shadows: scalability.shadows };
}

/** The composite across a boundary (an export manifest, Play options): both parts normalized. */
export function normalizeRenderSettings(value: unknown): RenderSettings {
  return resolveRenderSettings(normalizeRenderProjectSettings(value), normalizeScalabilitySettings(value));
}
