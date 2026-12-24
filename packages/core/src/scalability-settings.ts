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
 * and Play use the values of the device they run on, and packaging bakes the packaging device's values, with
 * the groups the project sets for its packages (`ExportScalability`), into the game, which starts with them on every device. The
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
 * level holds only the level, and a Custom one its level and the values that differ from it. A project stores the
 * groups it sets for its packages the same way (`storedExportScalability`).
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
 * The quality groups the project sets for its packages (Project Settings → Export → Packaged Scalability), each whole:
 * packages and Preview Builds start with them whichever device makes them, and take every other group from the device
 * that does.
 */
export interface ExportScalability {
  quality?: Partial<RenderingQuality>;
  shadows?: ShadowScalabilitySettings;
}

/** `groups` of `from`, in the order they are listed; null without any. */
function pickGroups(from: ExportScalability, groups: readonly QualityGroup[]): ExportScalability | null {
  const quality = Object.fromEntries(QUALITY_GROUPS.flatMap((group) => (group !== "shadows" && groups.includes(group) ? [[group, from.quality?.[group]]] : [])));
  const picked: ExportScalability = {
    ...(Object.keys(quality).length > 0 ? { quality } : {}),
    ...(groups.includes("shadows") ? { shadows: from.shadows } : {}),
  };
  return groups.length > 0 ? picked : null;
}

/** The groups the project sets, in the order they are listed. */
export function exportScalabilityGroups(own: ExportScalability | null | undefined): QualityGroup[] {
  return QUALITY_GROUPS.filter((group) => (group === "shadows" ? own?.shadows : own?.quality?.[group]) !== undefined);
}

/** `own` with `groups` as `settings` has them. */
export function withExportGroups(own: ExportScalability | null, settings: ScalabilitySettings, groups: readonly QualityGroup[]): ExportScalability | null {
  return pickGroups(packagedScalability(withoutExportGroups(own, groups), settings), [...exportScalabilityGroups(own), ...groups]);
}

/** `own` without `groups`, which follow the packaging device again; null once none is left. */
export function withoutExportGroups(own: ExportScalability | null, groups: readonly QualityGroup[]): ExportScalability | null {
  return own && pickGroups(own, exportScalabilityGroups(own).filter((group) => !groups.includes(group)));
}

/** Null while the project sets no group. */
export function normalizeExportScalability(value: unknown): ExportScalability | null {
  const { quality, shadows } = isRecord(value) ? value : {};
  const stored: Record<string, unknown> = { ...(isRecord(quality) ? quality : {}), shadows };
  return pickGroups(normalizeScalabilitySettings(value), QUALITY_GROUPS.filter((group) => isRecord(stored[group])));
}

/**
 * What `project.json` holds of it: as on a device, a group at a level is only its level, so the project's packages
 * follow that level as later versions tune it.
 */
export function storedExportScalability(own: ExportScalability | null): StoredScalabilitySettings | null {
  return own && storedScalabilitySettings(packagedScalability(own, DEFAULT_SCALABILITY_SETTINGS), exportScalabilityGroups(own));
}

/** The Scalability a package starts with: the project's groups, and the packaging device's others. */
export function packagedScalability(own: ExportScalability | null | undefined, device: ScalabilitySettings): ScalabilitySettings {
  return own ? { quality: { ...device.quality, ...own.quality }, shadows: own.shadows ?? device.shadows } : device;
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
