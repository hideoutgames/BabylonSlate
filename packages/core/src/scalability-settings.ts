import { normalizeRenderProjectSettings, type RenderProjectSettings } from "./project";
import {
  isQualityLevel,
  normalizeRenderingQuality,
  QUALITY_GROUPS,
  RENDER_QUALITY_PROFILES,
  qualityPresetPatch,
  resolveRenderingQuality,
  type QualityGroup,
  type QualityLevel,
  type QualityOverrides,
  type RenderingQuality,
} from "./render-quality";
import {
  normalizeShadowProjectSettings,
  normalizeShadowSettings,
  normalizeShadowScalabilitySettings,
  SHADOW_PROFILES,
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
 * What a device stores of its Scalability (`storedScalabilitySettings`): the groups someone changed there. A group at a
 * level holds only the level, and a Custom one its level and the values that differ from it. A project stores its own
 * for its packages the same way, with every group (`storedExportScalability`).
 */
export interface StoredScalabilitySettings {
  quality?: { [K in keyof RenderingQuality]?: Partial<RenderingQuality[K]> };
  shadows?: Partial<ShadowScalabilitySettings>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The values of `group` at `level`. */
function levelValues(group: QualityGroup, level: QualityLevel): Readonly<Record<string, unknown>> {
  return { ...(group === "shadows" ? SHADOW_PROFILES[level] : RENDER_QUALITY_PROFILES[level][group]) };
}

/** `groups` of `settings`, without the values `normalizeScalabilitySettings` fills in from the build that reads them. */
export function storedScalabilitySettings(settings: ScalabilitySettings, groups: Iterable<QualityGroup>): StoredScalabilitySettings {
  const quality: Partial<Record<QualityGroup, Record<string, unknown>>> = {};
  for (const group of groups) {
    const { profile, preset, ...fields } = group === "shadows" ? settings.shadows : settings.quality[group];
    const values: Record<string, unknown> = fields;
    const level = isQualityLevel(preset) ? preset : profile ?? "medium";
    const own = levelValues(group, level);
    // A light count stored without its mode would read as Manual (`normalizeShadowSettings`).
    const differs = (key: string, value: unknown) =>
      value !== own[key] || (key === "localLightMode" && values.maxLocalLights !== own.maxLocalLights);
    quality[group] = { profile: level, preset, ...Object.fromEntries(Object.entries(values).filter(([key, value]) => differs(key, value))) };
  }
  const { shadows, ...rest } = quality;
  return { ...(Object.keys(rest).length > 0 ? { quality: rest } : {}), ...(shadows ? { shadows } : {}) };
}

/**
 * A missing quality group or Shadows block takes the default (Medium), and a missing field of a present one its level's
 * value. Fields a device does not own (the project's shadow fields, removed fields) are dropped.
 */
export function normalizeScalabilitySettings(value: unknown): ScalabilitySettings {
  const source = isRecord(value) ? value : {};
  const defaults = defaultScalabilitySettings();
  const quality: Record<string, unknown> = { ...defaults.quality };
  for (const [group, stored] of Object.entries(isRecord(source.quality) ? source.quality : {})) {
    if (stored === undefined || !Object.hasOwn(quality, group)) continue;
    quality[group] = isRecord(stored) && isQualityLevel(stored.profile)
      ? { ...levelValues(group as keyof RenderingQuality, stored.profile), ...stored }
      : stored;
  }
  return {
    quality: normalizeRenderingQuality(quality),
    shadows: source.shadows === undefined ? defaults.shadows : normalizeShadowScalabilitySettings(source.shadows),
  };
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

/**
 * What `project.json` holds of it: as on a device, a group at a level is only its level, so the project's packages
 * follow that level as later versions tune it.
 */
export function storedExportScalability(own: ExportScalability | null): (StoredScalabilitySettings & { enabled: boolean }) | null {
  return own && { enabled: own.enabled, ...storedScalabilitySettings(own, QUALITY_GROUPS) };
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
