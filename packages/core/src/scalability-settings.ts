import { normalizeRenderProjectSettings, type RenderProjectSettings } from "./project";
import {
  normalizeRenderingQuality,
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
 * Scalability: every quality group and the Shadows settings. They belong to the device (its Engine Settings): the editor
 * and Play use the values of the device they run on, and packaging bakes the packaging device's values, or the
 * project's own for its packages (`ExportScalability`), into the game, which starts with them on every device. The
 * device decides quality and cost; the project decides methods and content-dependent values (its Anti-Aliasing Method,
 * shadow defaults and Occlusion Culling).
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

/** The level every group starts at, on every device. */
export const DEFAULT_QUALITY_LEVEL: QualityLevel = "medium";

const DEFAULT_SCALABILITY_SETTINGS: ScalabilitySettings = applyScalabilityPatch(
  { quality: normalizeRenderingQuality(undefined), shadows: normalizeShadowScalabilitySettings(undefined) },
  qualityPresetPatch(DEFAULT_QUALITY_LEVEL),
);

/** `DEFAULT_QUALITY_LEVEL` in every group, Shadows included: a device that has never chosen Scalability. */
export function defaultScalabilitySettings(): ScalabilitySettings {
  return structuredClone(DEFAULT_SCALABILITY_SETTINGS);
}

/**
 * A missing quality group or Shadows block takes the default (Medium); a present one normalizes on its own. Fields a
 * device does not own (the project's shadow fields, removed fields) are dropped.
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

/**
 * The project's own Scalability for its packages (Project Settings → Export → Packaged Scalability): while `enabled`,
 * packages and Preview Builds start with it whichever device makes them. The values stay while it is off.
 */
export interface ExportScalability extends ScalabilitySettings {
  enabled: boolean;
}

/** Null until the project first turned it on. */
export function normalizeExportScalability(value: unknown): ExportScalability | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return { enabled: (value as Partial<ExportScalability>).enabled === true, ...normalizeScalabilitySettings(value) };
}

/** The Scalability a package starts with: the project's own while it is on, else the packaging device's. */
export function packagedScalability(own: ExportScalability | null | undefined, device: ScalabilitySettings): ScalabilitySettings {
  return own?.enabled ? { quality: own.quality, shadows: own.shadows } : device;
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
