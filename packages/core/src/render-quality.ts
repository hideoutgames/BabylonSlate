import {
  isShadowProjectField,
  normalizeShadowSettings,
  normalizeShadowOverrides,
  SHADOW_LIMITS,
  SHADOW_PROFILES,
  SCREEN_SHADOWS_QUALITIES,
  type ScreenShadowsQuality,
  type ShadowOverrides,
  type ShadowSettings,
} from "./shadows";
import { onOffRefusal, parseOnOff } from "./console-command";
import { MIRROR_REFLECTS, type MirrorReflects } from "./mirror";

export const QUALITY_LEVELS = ["low", "medium", "high", "ultra"] as const;
export type QualityLevel = (typeof QUALITY_LEVELS)[number];
export type QualityPreset = QualityLevel | "custom";
export type QualityGroup =
  | "shadows"
  | "resolution"
  | "textures"
  | "materials"
  | "geometry"
  | "water"
  | "postprocessing"
  | "lighting";
export const QUALITY_GROUPS: readonly QualityGroup[] = [
  "shadows",
  "resolution",
  "textures",
  "materials",
  "geometry",
  "water",
  "postprocessing",
  "lighting",
];
export const QUALITY_GROUP_LABELS: Record<QualityGroup, string> = {
  shadows: "Shadows",
  resolution: "Resolution",
  textures: "Textures",
  materials: "Materials",
  geometry: "Geometry",
  water: "Water",
  postprocessing: "Post-Processing",
  lighting: "Lighting",
};
export interface QualitySelection {
  /** Last target tier; preserved independently from a Custom selection. */
  profile?: QualityLevel;
  preset?: QualityPreset;
}
export interface ResolutionQuality extends QualitySelection {
  scale: number;
  /**
   * Pixel Art Samples: how many samples a side each game pixel of a Pixel Art picture is voted from (`pixelArtGrid`).
   * More samples hold a moving picture steadier and draw more pixels.
   */
  pixelArtSamples: number;
}
/** The fewest and the most Pixel Art Samples a side: a vote needs something to choose from, and 4 by 4 is 16 reads a pixel. */
export const PIXEL_ART_SAMPLES = [2, 4] as const;
export interface TextureQuality extends QualitySelection {
  lodBias: number;
  anisotropy: number;
  byteBudget: number;
}
/** How much of what a Material can show is compiled into it. */
export interface MaterialQuality extends QualitySelection {
  /** The input every Quality Switch takes (`sceneMaterialQuality`). */
  qualitySwitch: QualityLevel;
}
/** Automatic Model LOD selection and generated levels chosen by screen coverage. */
export interface GeometryQuality extends QualitySelection {
  autoLod: boolean;
  /** Multiplies the distance at which each generated level takes over. */
  lodDistanceScale: number;
  /**
   * The most a Mirror draws live at this level, whatever its own Reflects asks (`capMirrorReflects`): Everything leaves
   * each Mirror as authored.
   */
  mirrorReflections: MirrorReflects;
}
/** A console value for the Mirror cap, whatever its case; undefined for anything else. */
function parseMirrorReflections(value: string | undefined): MirrorReflects | undefined {
  const lower = value?.toLowerCase();
  return MIRROR_REFLECTS.find((entry) => entry.toLowerCase() === lower);
}
export const LOD_DISTANCE_SCALE_MIN = 0.25;
export const LOD_DISTANCE_SCALE_MAX = 4;
/** How many of the water nodes' costly per-pixel terms any Material with water nodes compiles; one level per quality tier. */
export type WaterShadingDetail = "low" | "medium" | "high" | "ultra";
export const WATER_SHADING_DETAILS: readonly WaterShadingDetail[] = ["low", "medium", "high", "ultra"];
/** sky = environment only; screenSpace marches the scene copy; planar mirrors flat bodies. */
export type WaterReflectionMode = "sky" | "screenSpace" | "planar";
export const WATER_REFLECTION_MODES: readonly WaterReflectionMode[] = ["sky", "screenSpace", "planar"];
/**
 * Render-only water cost caps. Physics never reads these: buoyancy and surface
 * queries sample the same waves on every tier and device.
 */
export interface WaterQuality extends QualitySelection {
  /**
   * The water nodes' costly per-pixel terms (HAPTIC_WATER_DETAIL 0..3): Medium drops the shoreline under the waves and
   * edge foam's finer noise, Low also contact foam. Never changes Reflections, Refraction, Reflection Steps or FFT
   * Cascades.
   */
  shadingDetail: WaterShadingDetail;
  /** Multiplies each body's Surface Resolution; hard vertex caps still apply. */
  meshDensity: number;
  /** Contact-field cells per side (cap). */
  contactResolution: number;
  /** Scene colour + depth copy after opaques (frame-graph path only). */
  refraction: boolean;
  /** Scene copy resolution scale; the copy also feeds screen-space reflections. */
  refractionScale: number;
  reflections: WaterReflectionMode;
  /** Screen-space march steps (compile-time define). */
  reflectionSteps: number;
  /** Planar reflection target scale. */
  planarScale: number;
  /** FFT ocean grid size per cascade: 64, 128 or 256 (render-only detail; physics reads its own grid). */
  fftSize: number;
  fftCascades: number;
}
export const WATER_MESH_DENSITY_MIN = 0.5;
export const WATER_MESH_DENSITY_MAX = 1.5;
export const WATER_CONTACT_RESOLUTION_MIN = 256;
export const WATER_CONTACT_RESOLUTION_MAX = 1024;
/** Bounds shared by refractionScale and planarScale. */
export const WATER_TARGET_SCALE_MIN = 0.25;
export const WATER_TARGET_SCALE_MAX = 1;
export const WATER_REFLECTION_STEPS_MIN = 4;
export const WATER_REFLECTION_STEPS_MAX = 32;
export const WATER_FFT_SIZES = [64, 128, 256] as const;
export const WATER_FFT_CASCADES_MIN = 1;
export const WATER_FFT_CASCADES_MAX = 3;
export type WaterQualityField = Exclude<keyof WaterQuality, keyof QualitySelection>;
// A Record keeps the list complete when WaterQuality gains a field.
const WATER_QUALITY_FIELD_SET: Record<WaterQualityField, true> = {
  shadingDetail: true, meshDensity: true, contactResolution: true, refraction: true, refractionScale: true,
  reflections: true, reflectionSteps: true, planarScale: true, fftSize: true, fftCascades: true,
};
/** Every value field, in display order; also the console names for `quality water <field> <value>`. */
export const WATER_QUALITY_FIELDS = Object.keys(WATER_QUALITY_FIELD_SET) as readonly WaterQualityField[];
/** Strict console parsing: out-of-range or non-integer values are rejected, never clamped. */
function parseWaterQualitySetting(field: string, value: string): Partial<WaterQuality> | undefined {
  const lower = value.toLowerCase();
  const numeric = value.trim() === "" ? NaN : Number(value);
  const within = (min: number, max: number, integer = false) =>
    Number.isFinite(numeric) && numeric >= min && numeric <= max && (!integer || Number.isInteger(numeric));
  switch (field as WaterQualityField) {
    case "shadingDetail": {
      const detail = WATER_SHADING_DETAILS.find((entry) => entry === lower);
      return detail ? { shadingDetail: detail } : undefined;
    }
    case "reflections": {
      const mode = WATER_REFLECTION_MODES.find((entry) => entry.toLowerCase() === lower);
      return mode ? { reflections: mode } : undefined;
    }
    case "refraction": {
      const refraction = parseOnOff(value);
      return refraction === undefined ? undefined : { refraction };
    }
    case "meshDensity":
      return within(WATER_MESH_DENSITY_MIN, WATER_MESH_DENSITY_MAX) ? { meshDensity: numeric } : undefined;
    case "contactResolution":
      return within(WATER_CONTACT_RESOLUTION_MIN, WATER_CONTACT_RESOLUTION_MAX, true) ? { contactResolution: numeric } : undefined;
    case "refractionScale":
    case "planarScale":
      return within(WATER_TARGET_SCALE_MIN, WATER_TARGET_SCALE_MAX) ? { [field]: numeric } : undefined;
    case "reflectionSteps":
      return within(WATER_REFLECTION_STEPS_MIN, WATER_REFLECTION_STEPS_MAX, true) ? { reflectionSteps: numeric } : undefined;
    case "fftSize":
      return (WATER_FFT_SIZES as readonly number[]).includes(numeric) ? { fftSize: numeric } : undefined;
    case "fftCascades":
      return within(WATER_FFT_CASCADES_MIN, WATER_FFT_CASCADES_MAX, true) ? { fftCascades: numeric } : undefined;
    default:
      return undefined;
  }
}
/**
 * What the world view's edge anti-aliasing does (`resolveAntiAliasingMode`): multisampling of the scene pass at 4 or 2
 * samples, FXAA (one sample and the FXAA pass), or neither. MSAA never runs FXAA as well.
 */
export const ANTI_ALIASING_MODES = ["msaa4", "msaa2", "fxaa", "off"] as const;
export type AntiAliasingMode = (typeof ANTI_ALIASING_MODES)[number];
/** Scene-pass samples per pixel for `mode`, before the device's limit. */
export function antiAliasingSamples(mode: AntiAliasingMode): 1 | 2 | 4 {
  return mode === "msaa4" ? 4 : mode === "msaa2" ? 2 : 1;
}
export function isAntiAliasingMode(value: unknown): value is AntiAliasingMode {
  return (ANTI_ALIASING_MODES as readonly unknown[]).includes(value);
}
/** The project's Anti-Aliasing Method (`RenderProjectSettings.antiAliasing.method`): which technique, whatever the device. */
export const ANTI_ALIASING_METHODS = ["msaa", "fxaa", "off"] as const;
export type AntiAliasingMethod = (typeof ANTI_ALIASING_METHODS)[number];
export const DEFAULT_ANTI_ALIASING_METHOD: AntiAliasingMethod = "msaa";
export function isAntiAliasingMethod(value: unknown): value is AntiAliasingMethod {
  return (ANTI_ALIASING_METHODS as readonly unknown[]).includes(value);
}
/** A device's Anti-Aliasing Quality (Scalability → Post-Processing): how much the project's method may cost. */
export const ANTI_ALIASING_QUALITIES = ["low", "medium", "high"] as const;
export type AntiAliasingQuality = (typeof ANTI_ALIASING_QUALITIES)[number];
export function isAntiAliasingQuality(value: unknown): value is AntiAliasingQuality {
  return (ANTI_ALIASING_QUALITIES as readonly unknown[]).includes(value);
}
/** The mode the MSAA method draws with at each quality: FXAA as the cheap fallback, then 2 and 4 samples. */
const MSAA_QUALITY_MODES: Record<AntiAliasingQuality, AntiAliasingMode> = { low: "fxaa", medium: "msaa2", high: "msaa4" };
/**
 * The one rule for what anti-aliasing draws: the project's method at the device's quality. MSAA takes FXAA at Low, 2
 * samples at Medium and 4 at High (the renderer clamps samples to the device's limit); FXAA and Off ignore the quality.
 * Upscaling Pixelated keeps every edge on the pixel grid, so it always draws Off.
 */
export function resolveAntiAliasingMode(method: AntiAliasingMethod, quality: AntiAliasingQuality, pixelated = false): AntiAliasingMode {
  if (pixelated || method === "off") return "off";
  return method === "fxaa" ? "fxaa" : MSAA_QUALITY_MODES[quality];
}
/**
 * How much of an effect's authored work a tier runs: `full`, all of it; `reduced`, a lighter version of the same effect
 * (`ambientOcclusionDetail`, `volumetricDetail`). Each level compiles its own programs, so a tier pays only for its own.
 */
export const EFFECT_DETAILS = ["full", "reduced"] as const;
export type EffectDetail = (typeof EFFECT_DETAILS)[number];
export function isEffectDetail(value: unknown): value is EffectDetail {
  return (EFFECT_DETAILS as readonly unknown[]).includes(value);
}
export type PostProcessingDetailField = "ambientOcclusionDetail" | "volumetricDetail";
/** The detail fields; also the console names for `quality postprocessing <field> full|reduced`. */
export const POST_PROCESSING_DETAIL_FIELDS: readonly PostProcessingDetailField[] = ["ambientOcclusionDetail", "volumetricDetail"];
export interface PostProcessingQuality extends QualitySelection {
  resolutionScale: number;
  /** How much the project's Anti-Aliasing Method may cost (`resolveAntiAliasingMode`). */
  antiAliasingQuality: AntiAliasingQuality;
  /**
   * Ambient Occlusion's work: `full` takes the project's Samples and two separable blur passes; `reduced` two thirds of
   * the Samples (rounded) and one 3 × 3 blur pass.
   */
  ambientOcclusionDetail: EffectDetail;
  /**
   * Volumetric Lighting's work: `full` marches the project's Steps at its Resolution Scale; `reduced` half the Steps at
   * half that scale.
   */
  volumetricDetail: EffectDetail;
  /**
   * Screen-space effects this tier can afford. Each runs only when the project
   * also enables it; a disallowed one is skipped, never forced on.
   */
  ambientOcclusion: boolean;
  reflections: boolean;
  /** Scene-wide volumetric lighting only; Fog Volumes always render. */
  volumetricLighting: boolean;
}
export type PostProcessingEffectField = "ambientOcclusion" | "reflections" | "volumetricLighting";
/** The effects a tier allows; also the console names for `quality postprocessing <effect> on|off`. */
export const POST_PROCESSING_EFFECT_FIELDS: readonly PostProcessingEffectField[] = ["ambientOcclusion", "reflections", "volumetricLighting"];
export interface LightingQuality extends QualitySelection {
  localLightMode: "auto" | "manual";
  maxLocalLights: number;
  /** Whether the light of Materials with Emit Light draws; off, their surfaces only glow. */
  emissiveLight: boolean;
}
export interface RenderingQuality {
  resolution: ResolutionQuality;
  textures: TextureQuality;
  materials: MaterialQuality;
  geometry: GeometryQuality;
  water: WaterQuality;
  postprocessing: PostProcessingQuality;
  lighting: LightingQuality;
}
export type QualityOverrides = { shadows?: ShadowOverrides } & {
  [K in keyof RenderingQuality]?: Partial<RenderingQuality[K]>;
};
export type EffectiveRenderingQuality = RenderingQuality & {
  shadows: ShadowSettings;
};
const MIB = 1024 * 1024;
/** Authored targets only; neither these counts nor the labels certify a device. */
const LOCAL_LIGHT_QUALITY_CAPACITY: Record<QualityLevel, number> = {
  low: 6,
  medium: 32,
  high: 64,
  ultra: 256,
};
export const QUALITY_TARGET_LABELS: Record<QualityLevel, string> = {
  low: "Budget Android Phone",
  medium: "Apple A16",
  high: "Performance Desktop",
  ultra: "High-End Gaming PC",
};
export const RENDER_QUALITY_PROFILES: Record<QualityLevel, RenderingQuality> = {
  low: {
    lighting: { localLightMode: "auto", maxLocalLights: 6, emissiveLight: false },
    resolution: { scale: 0.75, pixelArtSamples: 2 },
    textures: { lodBias: 0, anisotropy: 4, byteBudget: 384 * MIB },
    materials: { qualitySwitch: "low" },
    geometry: { autoLod: true, lodDistanceScale: 0.75, mirrorReflections: "everything" },
    // A budget phone draws water as a blended surface reflecting the sky: no scene copy, no mirror pass, the cheapest
    // shading and two small FFT cascades.
    water: {
      shadingDetail: "low", meshDensity: 0.5, contactResolution: 256,
      refraction: false, refractionScale: 0.5, reflections: "sky", reflectionSteps: 6,
      planarScale: 0.25, fftSize: 64, fftCascades: 2,
    },
    postprocessing: {
      resolutionScale: 0.75, antiAliasingQuality: "low", ambientOcclusion: false, reflections: false, volumetricLighting: false,
      ambientOcclusionDetail: "reduced", volumetricDetail: "reduced",
    },
  },
  medium: {
    lighting: { localLightMode: "auto", maxLocalLights: 32, emissiveLight: true },
    resolution: { scale: 0.85, pixelArtSamples: 3 },
    textures: { lodBias: 0, anisotropy: 8, byteBudget: 768 * MIB },
    materials: { qualitySwitch: "medium" },
    geometry: { autoLod: true, lodDistanceScale: 1.25, mirrorReflections: "everything" },
    // The A16 keeps refraction and screen-space object reflections, with no planar re-render of the scene for flat
    // water, a half-resolution scene copy, and Low's mesh, FFT texels and contact cells (an iPad's sustained frame spent
    // about 2 ms on 0.75's mesh and 2 ms on 128's FFT texels), with a third cascade.
    water: {
      shadingDetail: "medium", meshDensity: 0.5, contactResolution: 256,
      refraction: true, refractionScale: 0.5, reflections: "screenSpace", reflectionSteps: 8,
      planarScale: 0.5, fftSize: 64, fftCascades: 3,
    },
    // Two samples: a tile-based GPU stores and reloads every sample of the multisampled scene targets.
    postprocessing: {
      resolutionScale: 1, antiAliasingQuality: "medium", ambientOcclusion: true, reflections: true, volumetricLighting: false,
      ambientOcclusionDetail: "reduced", volumetricDetail: "reduced",
    },
  },
  high: {
    lighting: { localLightMode: "auto", maxLocalLights: 64, emissiveLight: true },
    resolution: { scale: 1, pixelArtSamples: 4 },
    textures: { lodBias: 0, anisotropy: 16, byteBudget: 1024 * MIB },
    materials: { qualitySwitch: "high" },
    geometry: { autoLod: true, lodDistanceScale: 1.5, mirrorReflections: "everything" },
    water: {
      shadingDetail: "high", meshDensity: 1, contactResolution: 1024,
      refraction: true, refractionScale: 0.75, reflections: "planar", reflectionSteps: 16,
      planarScale: 0.75, fftSize: 256, fftCascades: 3,
    },
    // Four samples: a desktop GPU has the room, its processor the least of it. The reduced occlusion
    // hardly differs on screen from Ultra's full one.
    postprocessing: {
      resolutionScale: 1, antiAliasingQuality: "high", ambientOcclusion: true, reflections: true, volumetricLighting: true,
      ambientOcclusionDetail: "reduced", volumetricDetail: "reduced",
    },
  },
  ultra: {
    lighting: { localLightMode: "auto", maxLocalLights: 256, emissiveLight: true },
    resolution: { scale: 1, pixelArtSamples: 4 },
    textures: { lodBias: 0, anisotropy: 16, byteBudget: 2048 * MIB },
    materials: { qualitySwitch: "ultra" },
    geometry: { autoLod: true, lodDistanceScale: 2, mirrorReflections: "everything" },
    water: {
      shadingDetail: "ultra", meshDensity: 1.5, contactResolution: 1024,
      refraction: true, refractionScale: 1, reflections: "planar", reflectionSteps: 24,
      planarScale: 0.75, fftSize: 256, fftCascades: 3,
    },
    // Full occlusion, and the reduced fog: the whole fog is dearer and looks the same, so it is a Custom choice.
    postprocessing: {
      resolutionScale: 1, antiAliasingQuality: "high", ambientOcclusion: true, reflections: true, volumetricLighting: true,
      ambientOcclusionDetail: "full", volumetricDetail: "reduced",
    },
  },
};
export function isQualityLevel(value: unknown): value is QualityLevel {
  return QUALITY_LEVELS.includes(value as QualityLevel);
}
function selection(source?: QualitySelection): QualitySelection {
  return {
    ...(isQualityLevel(source?.profile) ? { profile: source.profile } : {}),
    ...(source?.preset === "custom" || isQualityLevel(source?.preset)
      ? { preset: source.preset }
      : {}),
  };
}
/** Requested local contribution capacity, independent of the shadow-map budget. */
export function resolveLocalLightBudget(settings: LightingQuality): number {
  const capacity = LOCAL_LIGHT_QUALITY_CAPACITY[settings.profile ?? "medium"];
  return settings.localLightMode === "manual"
    ? Math.max(0, Math.floor(settings.maxLocalLights))
    : capacity;
}
export function normalizeRenderingQuality(value: unknown): RenderingQuality {
  const source =
    value && typeof value === "object"
      ? (value as Partial<RenderingQuality>)
      : {};
  const defaults = RENDER_QUALITY_PROFILES.medium;
  const geometry: Partial<GeometryQuality> | undefined = source.geometry;
  const water = isRecord(source.water) ? (source.water as Partial<WaterQuality>) : undefined;
  const finite = (n: unknown, fallback: number, min: number, max: number) =>
    typeof n === "number" && Number.isFinite(n)
      ? Math.min(max, Math.max(min, n))
      : fallback;
  const normalized: RenderingQuality = {
    resolution: {
      ...selection(source.resolution),
      scale: finite(source.resolution?.scale, defaults.resolution.scale, 0.25, 1),
      // A group that names no sample count takes its level's own, so a Low or High group reads Low or High.
      pixelArtSamples: Math.round(finite(
        source.resolution?.pixelArtSamples,
        RENDER_QUALITY_PROFILES[isQualityLevel(source.resolution?.profile) ? source.resolution.profile : "medium"].resolution.pixelArtSamples,
        PIXEL_ART_SAMPLES[0],
        PIXEL_ART_SAMPLES[1],
      )),
    },
    textures: {
      ...selection(source.textures),
      lodBias: Math.round(finite(source.textures?.lodBias, 0, 0, 8)),
      anisotropy: Math.round(finite(source.textures?.anisotropy, 4, 1, 16)),
      byteBudget: finite(
        source.textures?.byteBudget,
        defaults.textures.byteBudget,
        MIB,
        Number.MAX_SAFE_INTEGER,
      ),
    },
    materials: {
      ...selection(source.materials),
      qualitySwitch: isQualityLevel(source.materials?.qualitySwitch)
        ? source.materials.qualitySwitch
        : RENDER_QUALITY_PROFILES[isQualityLevel(source.materials?.profile) ? source.materials.profile : "medium"].materials.qualitySwitch,
    },
    geometry: {
      ...selection(geometry),
      autoLod:
        typeof geometry?.autoLod === "boolean"
          ? geometry.autoLod
          : defaults.geometry.autoLod,
      lodDistanceScale: finite(
        geometry?.lodDistanceScale,
        defaults.geometry.lodDistanceScale,
        LOD_DISTANCE_SCALE_MIN,
        LOD_DISTANCE_SCALE_MAX,
      ),
      mirrorReflections: MIRROR_REFLECTS.includes(geometry?.mirrorReflections as MirrorReflects)
        ? geometry!.mirrorReflections as MirrorReflects
        : defaults.geometry.mirrorReflections,
    },
    water: normalizeWaterQuality(water),
    postprocessing: {
      ...selection(source.postprocessing),
      resolutionScale: finite(
        source.postprocessing?.resolutionScale,
        defaults.postprocessing.resolutionScale,
        0.25,
        1,
      ),
      antiAliasingQuality: isAntiAliasingQuality(source.postprocessing?.antiAliasingQuality)
        ? source.postprocessing.antiAliasingQuality
        : RENDER_QUALITY_PROFILES[isQualityLevel(source.postprocessing?.profile) ? source.postprocessing.profile : "medium"]
          .postprocessing.antiAliasingQuality,
      ...postProcessingEffects(source.postprocessing),
      ...postProcessingDetails(source.postprocessing),
    },
    lighting: {
      ...selection(source.lighting),
      localLightMode:
        source.lighting?.localLightMode === "manual" ? "manual" : "auto",
      maxLocalLights: Math.floor(
        finite(source.lighting?.maxLocalLights, 16, 0, Number.MAX_SAFE_INTEGER),
      ),
      emissiveLight: typeof source.lighting?.emissiveLight === "boolean"
        ? source.lighting.emissiveLight
        : RENDER_QUALITY_PROFILES[isQualityLevel(source.lighting?.profile) ? source.lighting.profile : "medium"].lighting.emissiveLight,
    },
  };
  for (const group of [
    "resolution",
    "textures",
    "materials",
    "geometry",
    "water",
    "postprocessing",
    "lighting",
  ] as const) {
    normalized[group].preset = qualityValueLabel(normalized[group], group);
  }
  return normalized;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
/**
 * Effect allowances missing from older saves take the saved profile's tier
 * (Medium without one), like water fields added by later releases.
 */
function postProcessingEffects(
  source: Partial<PostProcessingQuality> | undefined,
): Pick<PostProcessingQuality, PostProcessingEffectField> {
  const tier = RENDER_QUALITY_PROFILES[isQualityLevel(source?.profile) ? source.profile : "medium"].postprocessing;
  const flag = (key: PostProcessingEffectField) => typeof source?.[key] === "boolean" ? source[key] : tier[key];
  return {
    ambientOcclusion: flag("ambientOcclusion"),
    reflections: flag("reflections"),
    volumetricLighting: flag("volumetricLighting"),
  };
}
/** Missing or invalid details take the saved profile's tier, as the effect flags do. */
function postProcessingDetails(
  source: Partial<PostProcessingQuality> | undefined,
): Pick<PostProcessingQuality, PostProcessingDetailField> {
  const tier = RENDER_QUALITY_PROFILES[isQualityLevel(source?.profile) ? source.profile : "medium"].postprocessing;
  const detail = (key: PostProcessingDetailField) => isEffectDetail(source?.[key]) ? source[key] : tier[key];
  return { ambientOcclusionDetail: detail("ambientOcclusionDetail"), volumetricDetail: detail("volumetricDetail") };
}
function snapWaterFftSize(value: number): number {
  return WATER_FFT_SIZES.reduce((best, size) =>
    Math.abs(Math.log2(size / value)) < Math.abs(Math.log2(best / value)) ? size : best);
}
/**
 * Missing or invalid fields take the saved profile's tier (never plain Medium),
 * so fields added by later releases keep a saved Low/High/Ultra group labelled.
 */
function normalizeWaterQuality(source: Partial<WaterQuality> | undefined): WaterQuality {
  const tier = RENDER_QUALITY_PROFILES[isQualityLevel(source?.profile) ? source.profile : "medium"].water;
  const number = (key: "meshDensity" | "contactResolution" | "refractionScale" | "reflectionSteps" | "planarScale" | "fftSize" | "fftCascades", min: number, max: number) => {
    const value = source?.[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : tier[key];
  };
  const flag = (key: "refraction") =>
    typeof source?.[key] === "boolean" ? source[key] : tier[key];
  return {
    ...selection(source),
    shadingDetail: WATER_SHADING_DETAILS.includes(source?.shadingDetail as WaterShadingDetail)
      ? source!.shadingDetail!
      : tier.shadingDetail,
    meshDensity: number("meshDensity", WATER_MESH_DENSITY_MIN, WATER_MESH_DENSITY_MAX),
    contactResolution: Math.round(number("contactResolution", WATER_CONTACT_RESOLUTION_MIN, WATER_CONTACT_RESOLUTION_MAX)),
    refraction: flag("refraction"),
    refractionScale: number("refractionScale", WATER_TARGET_SCALE_MIN, WATER_TARGET_SCALE_MAX),
    reflections: WATER_REFLECTION_MODES.includes(source?.reflections as WaterReflectionMode)
      ? source!.reflections!
      : tier.reflections,
    reflectionSteps: Math.round(number("reflectionSteps", WATER_REFLECTION_STEPS_MIN, WATER_REFLECTION_STEPS_MAX)),
    planarScale: number("planarScale", WATER_TARGET_SCALE_MIN, WATER_TARGET_SCALE_MAX),
    fftSize: snapWaterFftSize(number("fftSize", WATER_FFT_SIZES[0], WATER_FFT_SIZES[WATER_FFT_SIZES.length - 1]!)),
    fftCascades: Math.round(number("fftCascades", WATER_FFT_CASCADES_MIN, WATER_FFT_CASCADES_MAX)),
  };
}
function mergeQualityValues<T extends QualitySelection>(
  base: T,
  patch?: Partial<T>,
): T {
  const values: Partial<T> = patch ?? {};
  // The project's shadow fields are no level's, so a Scene or session value of one leaves the level as it is.
  const edited = Object.keys(values).some(
    (key) => key !== "preset" && key !== "profile" && !isShadowProjectField(key),
  );
  return {
    ...base,
    ...values,
    ...(edited && values.preset === undefined ? { preset: "custom" } : {}),
  };
}
/** Layer overrides without allowing inherited preset metadata to hide manual edits. */
export function mergeRenderingQualityOverrides(
  ...layers: QualityOverrides[]
): QualityOverrides {
  const result: QualityOverrides = {};
  for (const layer of layers)
    for (const group of QUALITY_GROUPS) {
      if (layer[group])
        Object.assign(result, {
          [group]: mergeQualityValues(result[group] ?? {}, layer[group]),
        });
    }
  return result;
}
/** `start` is the Scalability a session starts from (this device's, or a packaged game's), then Scene and session layers. */
export function resolveRenderingQuality(
  start: { quality?: RenderingQuality; shadows?: ShadowOverrides } = {},
  scene: ShadowOverrides = {},
  session: QualityOverrides = {},
): EffectiveRenderingQuality {
  const base = normalizeRenderingQuality(start.quality);
  return {
    ...normalizeRenderingQuality({
      resolution: mergeQualityValues(base.resolution, session.resolution),
      textures: mergeQualityValues(base.textures, session.textures),
      materials: mergeQualityValues(base.materials, session.materials),
      geometry: mergeQualityValues(base.geometry, session.geometry),
      water: mergeQualityValues(base.water, session.water),
      postprocessing: mergeQualityValues(
        base.postprocessing,
        session.postprocessing,
      ),
      lighting: mergeQualityValues(base.lighting, session.lighting),
    }),
    shadows: normalizeShadowSettings(
      mergeQualityValues(
        mergeQualityValues(
          normalizeShadowSettings(start.shadows),
          normalizeShadowOverrides(scene),
        ),
        normalizeShadowOverrides(session.shadows),
      ),
    ),
  };
}
export function qualityPresetPatch(
  level: QualityLevel,
  group?: QualityGroup,
): QualityOverrides {
  const profile = RENDER_QUALITY_PROFILES[level];
  const values = {
    resolution: { ...profile.resolution, profile: level, preset: level },
    textures: { ...profile.textures, profile: level, preset: level },
    materials: { ...profile.materials, profile: level, preset: level },
    geometry: { ...profile.geometry, profile: level, preset: level },
    water: { ...profile.water, profile: level, preset: level },
    postprocessing: {
      ...profile.postprocessing,
      profile: level,
      preset: level,
    },
    lighting: { ...profile.lighting, profile: level, preset: level },
    shadows: { ...SHADOW_PROFILES[level], profile: level, preset: level },
  };
  return structuredClone(group ? { [group]: values[group] } : values);
}
export function qualityGroupLabel(
  value: EffectiveRenderingQuality,
  group: QualityGroup,
): QualityLevel | "custom" {
  return qualityValueLabel(value[group], group);
}
/** The level every group shares, or `custom` when they differ. */
export function overallQualityLabel(value: EffectiveRenderingQuality): QualityLevel | "custom" {
  const [first, ...rest] = QUALITY_GROUPS.map((group) => qualityGroupLabel(value, group));
  return rest.every((label) => label === first) ? first! : "custom";
}
function qualityValueLabel(
  value: EffectiveRenderingQuality[QualityGroup],
  group: QualityGroup,
): QualityPreset {
  if (value.preset === "custom") return "custom";
  const preferred = value.preset ?? value.profile;
  const levels = isQualityLevel(preferred)
    ? [preferred, ...QUALITY_LEVELS.filter((level) => level !== preferred)]
    : QUALITY_LEVELS;
  for (const level of levels) {
    // These categories derive Auto capacity and admission from profile, so a
    // mismatched saved label cannot claim a lower tier while requesting more.
    if (
      (group === "lighting" || group === "shadows") &&
      (value.profile ?? "medium") !== level
    )
      continue;
    const preset =
      group === "shadows"
        ? SHADOW_PROFILES[level]
        : RENDER_QUALITY_PROFILES[level][group];
    if (
      Object.entries(preset).every(
        ([key, expected]) =>
          key === "profile" ||
          key === "preset" ||
          (value as unknown as Record<string, unknown>)[key] === expected,
      )
    )
      return level;
  }
  return "custom";
}

/** Explicit manual edits keep Custom provenance even if they match another tier. */
export function qualitySettingPatch<G extends QualityGroup>(
  group: G,
  patch: Partial<EffectiveRenderingQuality[G]>,
): QualityOverrides {
  return { [group]: { ...patch, preset: "custom" } };
}

/** The settings of `quality <group>` that are on or off, whose refusal names the two. */
const ON_OFF_QUALITY_SETTINGS: Partial<Record<QualityGroup, readonly string[]>> = {
  postprocessing: POST_PROCESSING_EFFECT_FIELDS,
  shadows: ["enabled", "reflections"],
  geometry: ["lod"],
  water: ["refraction"],
};

/** Session overrides survive scene changes; creating a new Play session resets them. */
export class RenderingQualitySession {
  overrides: QualityOverrides = {};
  /** The Scalability the session started with; `quality reset` returns to it. */
  start: { quality?: RenderingQuality; shadows?: ShadowOverrides };
  scene: ShadowOverrides;
  constructor(
    start: { quality?: RenderingQuality; shadows?: ShadowOverrides } = {},
    scene: ShadowOverrides = {},
  ) {
    this.start = start;
    this.scene = scene;
  }
  effective(): EffectiveRenderingQuality {
    return resolveRenderingQuality(this.start, this.scene, this.overrides);
  }
  execute(
    group?: QualityGroup,
    choice?: string,
    value?: string,
  ): { success: boolean; output: string } {
    const previous = this.overrides;
    const result = this.executeRequest(group, choice, value);
    // Render owners use override identity to avoid readiness/resource work.
    if (QUALITY_GROUPS.every((key) => {
      const before = previous[key] as Record<string, unknown> | undefined;
      const after = this.overrides[key] as Record<string, unknown> | undefined;
      const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
      return [...fields].every((field) => before?.[field] === after?.[field]);
    })) this.overrides = previous;
    return result;
  }
  private executeRequest(
    group?: QualityGroup,
    choice?: string,
    value?: string,
  ): { success: boolean; output: string } {
    if (
      value !== undefined &&
      (choice === undefined || choice === "reset" || isQualityLevel(choice))
    )
      return { success: false, output: "Unexpected quality value" };
    if (choice === "reset") {
      this.overrides = { ...this.overrides };
      if (group) delete this.overrides[group];
      else this.overrides = {};
    } else if (isQualityLevel(choice)) {
      const patch = qualityPresetPatch(choice, group);
      this.overrides = {
        ...this.overrides,
        ...patch,
        ...(patch.shadows
          ? { shadows: { ...this.overrides.shadows, ...patch.shadows } }
          : {}),
      };
    } else if (choice !== undefined) {
      const numeric = value === undefined ? NaN : Number(value);
      const flag = value === undefined ? undefined : parseOnOff(value);
      const water = group === "water" && value !== undefined
        ? parseWaterQualitySetting(choice, value)
        : undefined;
      if (water)
        this.overrides = {
          ...this.overrides,
          water: { ...this.overrides.water, ...water },
        };
      else if (group === "postprocessing" && choice === "antialiasing" && isAntiAliasingQuality(value))
        this.overrides = {
          ...this.overrides,
          postprocessing: { ...this.overrides.postprocessing, antiAliasingQuality: value },
        };
      else if (
        group === "postprocessing" &&
        (POST_PROCESSING_EFFECT_FIELDS as readonly string[]).includes(choice) &&
        flag !== undefined
      )
        this.overrides = {
          ...this.overrides,
          postprocessing: { ...this.overrides.postprocessing, [choice]: flag },
        };
      else if (
        group === "postprocessing" &&
        (POST_PROCESSING_DETAIL_FIELDS as readonly string[]).includes(choice) &&
        isEffectDetail(value)
      )
        this.overrides = {
          ...this.overrides,
          postprocessing: { ...this.overrides.postprocessing, [choice]: value },
        };
      else if (
        group === "lighting" &&
        choice === "budget" &&
        (value === "auto" || (Number.isSafeInteger(numeric) && numeric >= 0))
      )
        this.overrides = {
          ...this.overrides,
          lighting: {
            ...this.overrides.lighting,
            localLightMode: value === "auto" ? "auto" : "manual",
            ...(value === "auto" ? {} : { maxLocalLights: numeric }),
          },
        };
      else if (group === "lighting" && choice === "emissive" && flag !== undefined)
        this.overrides = { ...this.overrides, lighting: { ...this.overrides.lighting, emissiveLight: flag } };
      else if (group === "shadows" && choice === "budget" && value === "auto")
        this.overrides = {
          ...this.overrides,
          shadows: { ...this.overrides.shadows, localLightMode: "auto" },
        };
      else if (
        group === "shadows" &&
        choice === "budget" &&
        Number.isSafeInteger(numeric) &&
        numeric >= 0
      )
        this.overrides = {
          ...this.overrides,
          shadows: {
            ...this.overrides.shadows,
            localLightMode: "manual",
            maxLocalLights: numeric,
          },
        };
      else if (
        group === "shadows" &&
        choice === "distance" &&
        Number.isFinite(numeric) &&
        numeric >= SHADOW_LIMITS.distance[0] &&
        numeric <= SHADOW_LIMITS.distance[1]
      )
        this.overrides = {
          ...this.overrides,
          shadows: { ...this.overrides.shadows, distance: numeric },
        };
      else if (
        group === "shadows" &&
        choice === "screen" &&
        (SCREEN_SHADOWS_QUALITIES as readonly (string | undefined)[]).includes(value)
      )
        this.overrides = {
          ...this.overrides,
          shadows: { ...this.overrides.shadows, screenShadows: value as ScreenShadowsQuality },
        };
      else if (
        group === "shadows" &&
        choice === "filter" &&
        (value === "low" || value === "medium" || value === "high")
      )
        this.overrides = {
          ...this.overrides,
          shadows: { ...this.overrides.shadows, filterQuality: value },
        };
      else if (
        group === "shadows" &&
        choice === "enabled" &&
        flag !== undefined
      )
        this.overrides = {
          ...this.overrides,
          shadows: { ...this.overrides.shadows, enabled: flag },
        };
      else if (
        group === "shadows" &&
        choice === "reflections" &&
        flag !== undefined
      )
        this.overrides = {
          ...this.overrides,
          shadows: { ...this.overrides.shadows, reflections: flag },
        };
      else if (
        group === "geometry" &&
        choice === "lod" &&
        flag !== undefined
      )
        this.overrides = {
          ...this.overrides,
          geometry: { ...this.overrides.geometry, autoLod: flag },
        };
      else if (group === "materials" && choice === "qualitySwitch" && isQualityLevel(value?.toLowerCase()))
        this.overrides = {
          ...this.overrides,
          materials: { ...this.overrides.materials, qualitySwitch: value!.toLowerCase() as QualityLevel },
        };
      else if (group === "geometry" && choice === "mirrors" && parseMirrorReflections(value))
        this.overrides = {
          ...this.overrides,
          geometry: { ...this.overrides.geometry, mirrorReflections: parseMirrorReflections(value) },
        };
      else if (
        group === "geometry" &&
        choice === "distance" &&
        Number.isFinite(numeric) &&
        numeric >= LOD_DISTANCE_SCALE_MIN &&
        numeric <= LOD_DISTANCE_SCALE_MAX
      )
        this.overrides = {
          ...this.overrides,
          geometry: { ...this.overrides.geometry, lodDistanceScale: numeric },
        };
      else if (
        group === "resolution" &&
        choice === "scale" &&
        Number.isFinite(numeric) &&
        numeric >= 0.25 &&
        numeric <= 1
      )
        this.overrides = {
          ...this.overrides,
          resolution: {
            ...this.overrides.resolution,
            scale: numeric,
          },
        };
      else if (
        group === "resolution" &&
        choice === "pixelArtSamples" &&
        Number.isSafeInteger(numeric) &&
        numeric >= PIXEL_ART_SAMPLES[0] &&
        numeric <= PIXEL_ART_SAMPLES[1]
      )
        this.overrides = {
          ...this.overrides,
          resolution: { ...this.overrides.resolution, pixelArtSamples: numeric },
        };
      else
        return {
          success: false,
          output: group && ON_OFF_QUALITY_SETTINGS[group]?.includes(choice)
            ? onOffRefusal(`quality ${group} ${choice}`, value)
            : "Invalid quality setting or value",
        };
      if (group)
        this.overrides = {
          ...this.overrides,
          ...qualitySettingPatch(group, this.overrides[group] ?? {}),
        };
    }
    return { success: true, output: qualityTable(this.effective(), group ? [group] : QUALITY_GROUPS) };
  }
}

/** What the console prints for `groups`: a heading with each one's level, then its settings, values in one column. */
function qualityTable(effective: EffectiveRenderingQuality, groups: readonly QualityGroup[]): string {
  const settings = groups.map((group) => Object.entries(effective[group]).filter(([name]) => name !== "preset" && name !== "profile"));
  const width = Math.max(...settings.flat().map(([name]) => name.length));
  return groups.flatMap((group, index) => {
    const level = qualityGroupLabel(effective, group);
    const base = level === "custom" ? effective[group].profile : undefined;
    return [
      `quality ${group} ${level}${base ? ` (from ${base})` : ""}`,
      ...settings[index]!.map(([name, value]) => `  ${name.padEnd(width)}  ${qualityValueText(name, value)}`),
    ];
  }).join("\n");
}

function qualityValueText(name: string, value: unknown): string {
  if (typeof value === "boolean") return value ? "on" : "off";
  if (name === "byteBudget" && typeof value === "number") return `${Math.round(value / MIB)} MiB`;
  return String(value);
}

/**
 * `settings` (a quality group, shadow settings or a whole render block) serialised without the `preset` labels, which
 * only name the level the values match: equal keys draw the same. `profile` stays, since it sizes shadow capacity.
 */
export function qualityValuesKey(settings: unknown): string {
  return JSON.stringify(settings, (key, value: unknown) => key === "preset" ? undefined : value) ?? "";
}

/**
 * The quality part of `RenderDiagnostics.settings`: every quality field a Feature Test Check Breakdown or Profile step changes,
 * as text, so a step's sample can say what it changed. `quality` carries the device-clamped water values; `project` the
 * project-owned values the session draws with: the Anti-Aliasing it resolves to (`resolveAntiAliasingMode`) and
 * Occlusion Culling.
 */
export function qualitySettingsFingerprint(
  quality: EffectiveRenderingQuality,
  project: { antiAliasing: AntiAliasingMode; occlusionCulling: boolean },
): Record<string, string> {
  const { shadows, water, postprocessing: post } = quality;
  return {
    shadows: shadows.enabled ? `${shadows.profile} ${shadows.mapSize}` : "off",
    "shadows.filter": shadows.filterQuality,
    "shadows.screen": shadows.screenShadows,
    "shadows.reflections": String(shadows.reflections),
    "water.refraction": String(water.refraction),
    "water.refractionScale": String(water.refractionScale),
    "water.reflections": water.reflections,
    "water.planarScale": String(water.planarScale),
    "water.shadingDetail": water.shadingDetail,
    "water.fft": `${water.fftSize}x${water.fftCascades}`,
    "water.meshDensity": String(water.meshDensity),
    "post.scale": String(post.resolutionScale),
    "post.ambientOcclusion": String(post.ambientOcclusion),
    "post.reflections": String(post.reflections),
    "post.volumetricLighting": String(post.volumetricLighting),
    "post.antiAliasingQuality": post.antiAliasingQuality,
    "post.antiAliasing": project.antiAliasing,
    "post.ambientOcclusionDetail": post.ambientOcclusionDetail,
    "post.volumetricDetail": post.volumetricDetail,
    "resolution.scale": String(quality.resolution.scale),
    "resolution.pixelArtSamples": String(quality.resolution.pixelArtSamples),
    "materials.qualitySwitch": quality.materials.qualitySwitch,
    "geometry.occlusion": String(project.occlusionCulling),
    "geometry.mirrors": quality.geometry.mirrorReflections,
  };
}
