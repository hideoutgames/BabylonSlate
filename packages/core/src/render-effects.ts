import { UNITS_PER_METRE } from "./world-units";
/**
 * Project-wide color pipeline and display-space effect settings. Defaults
 * reproduce the per-material image processing output exactly: Display Space
 * mode, no tone mapping, unit exposure/contrast, every effect off.
 */
export type ColorPipelineMode = "displaySpace" | "sceneLinear";
export type RenderEffectsToneMapping = "none" | "standard" | "aces" | "neutral";

export interface ReflectionSettings {
  enabled: boolean;
  /** Ray marching resolution; scene color remains full resolution. */
  resolutionScale: number;
  maxSteps: number;
  maxDistance: number;
  thickness: number;
  strength: number;
}

export interface AmbientOcclusionSettings {
  enabled: boolean;
  /** Occlusion sampling resolution; composition stays full resolution. */
  resolutionScale: number;
  samples: number;
  /** Hemisphere radius in scene units. */
  radius: number;
  strength: number;
  /** View distance beyond which occlusion fades out. */
  maxDistance: number;
}

/**
 * Display-space color grading through a 2D lookup-table strip: N square
 * slices side by side (for example 256x16 or 1024x32), blue selecting the
 * slice, red across and green down each slice. Identity output maps every
 * color to itself.
 */
export interface ColorGradingSettings {
  enabled: boolean;
  /** Texture asset holding the LUT strip; null grades nothing. */
  lutTextureGuid: string | null;
}

/**
 * Scene Linear white balance: neutralizes an illuminant of the given
 * correlated color temperature, then offsets along the green/magenta axis.
 */
export interface WhiteBalanceSettings {
  enabled: boolean;
  /** Illuminant temperature in Kelvin; 6500 is neutral daylight. */
  temperature: number;
  /** Positive shifts toward magenta, negative toward green. */
  tint: number;
}

/**
 * FSR 1 upscaling: the scene and its effect chain render at `renderScale` of
 * the view, then edge-adaptive upsampling and contrast-adaptive sharpening
 * restore the output resolution.
 */
export interface UpscalingSettings {
  enabled: boolean;
  /** Internal render scale per axis. */
  renderScale: number;
  /** Sharpening attenuation in stops; 0 is strongest. */
  sharpness: number;
}

export interface VolumetricLightingSettings {
  enabled: boolean;
  resolutionScale: number;
  steps: number;
  /** Maximum admitted directional, point and spot contributors per view. */
  maxLights: number;
  /** Scene-wide fog thickness per scene unit at and below `height`. */
  density: number;
  /** World height, in scene units, below which scene-wide fog is at full `density`. */
  height: number;
  /** How fast scene-wide fog thins above `height`, per scene unit (0: the same at every height). */
  heightFalloff: number;
  intensity: number;
  maxDistance: number;
  anisotropy: number;
}

export interface RenderEffectsSettings {
  /** Scene Linear renders HDR then resolves display. */
  colorPipeline: { mode: ColorPipelineMode };
  toneMapping: RenderEffectsToneMapping;
  exposure: number;
  contrast: number;
  whiteBalance: WhiteBalanceSettings;
  vignette: {
    enabled: boolean;
    weight: number;
    color: [number, number, number];
  };
  bloom: {
    enabled: boolean;
    threshold: number;
    weight: number;
    kernel: number;
    /** Bloom target scale relative to the post-processing resolution. */
    scale: number;
  };
  upscaling: UpscalingSettings;
  colorGrading: ColorGradingSettings;
  ambientOcclusion: AmbientOcclusionSettings;
  reflections: ReflectionSettings;
  volumetricLighting: VolumetricLightingSettings;
}

export const RENDER_EFFECTS_LIMITS = {
  exposure: [0.01, 100],
  contrast: [0, 10],
  whiteBalanceTemperature: [1700, 15000],
  whiteBalanceTint: [-150, 150],
  vignetteWeight: [0, 10],
  bloomThreshold: [0, 100],
  bloomWeight: [0, 10],
  bloomKernel: [1, 512],
  bloomScale: [0.05, 1],
  spatialResolutionScale: [0.25, 1],
  upscalingRenderScale: [0.5, 1],
  upscalingSharpness: [0, 2],
  ambientOcclusionSamples: [4, 32],
  ambientOcclusionRadius: [0.05 * UNITS_PER_METRE, 10 * UNITS_PER_METRE],
  ambientOcclusionStrength: [0, 4],
  ambientOcclusionDistance: [UNITS_PER_METRE, 1000 * UNITS_PER_METRE],
  reflectionSteps: [8, 128],
  reflectionDistance: [0.1 * UNITS_PER_METRE, 1000 * UNITS_PER_METRE],
  reflectionThickness: [0.001 * UNITS_PER_METRE, 10 * UNITS_PER_METRE],
  reflectionStrength: [0, 1],
  volumetricSteps: [8, 64],
  volumetricLights: [1, 4],
  volumetricDensity: [0, 1 / UNITS_PER_METRE],
  volumetricHeight: [-100000 * UNITS_PER_METRE, 100000 * UNITS_PER_METRE],
  volumetricHeightFalloff: [0, 2 / UNITS_PER_METRE],
  volumetricIntensity: [0, 10],
  volumetricDistance: [0.1 * UNITS_PER_METRE, 1000 * UNITS_PER_METRE],
  volumetricAnisotropy: [-0.9, 0.9],
} as const;

export const DEFAULT_RENDER_EFFECTS: Readonly<RenderEffectsSettings> = {
  colorPipeline: { mode: "displaySpace" },
  // Applies in Scene Linear only: Neutral keeps hues and saturation and rolls highlights off.
  toneMapping: "neutral",
  exposure: 1,
  contrast: 1,
  whiteBalance: { enabled: false, temperature: 6500, tint: 0 },
  vignette: { enabled: false, weight: 1.5, color: [0, 0, 0] },
  bloom: { enabled: false, threshold: 0.9, weight: 0.15, kernel: 64, scale: 0.5 },
  upscaling: { enabled: false, renderScale: 0.67, sharpness: 0.2 },
  colorGrading: { enabled: false, lutTextureGuid: null },
  ambientOcclusion: {
    enabled: false, resolutionScale: 0.5, samples: 16,
    radius: 0.5 * UNITS_PER_METRE, strength: 1, maxDistance: 100 * UNITS_PER_METRE,
  },
  reflections: {
    enabled: false, resolutionScale: 0.5, maxSteps: 32,
    maxDistance: 50 * UNITS_PER_METRE, thickness: 0.2 * UNITS_PER_METRE, strength: 1,
  },
  volumetricLighting: {
    enabled: false, resolutionScale: 0.5, steps: 24, maxLights: 4,
    // A light haze that builds with distance: denser scene-wide fog veils everything nearby. Density and Height
    // Falloff are per world unit (0.003 and 0.1 per metre).
    density: 0.003 / UNITS_PER_METRE, height: 0, heightFalloff: 0.1 / UNITS_PER_METRE, intensity: 1,
    maxDistance: 50 * UNITS_PER_METRE, anisotropy: 0.2,
  },
};

const TONE_MAPPINGS: readonly RenderEffectsToneMapping[] = [
  "none",
  "standard",
  "aces",
  "neutral",
];

function finite(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function colorTriple(value: unknown): [number, number, number] {
  const source = Array.isArray(value) ? value : [];
  return [0, 1, 2].map((index) =>
    finite(source[index], 0, 0, 1),
  ) as [number, number, number];
}

/** Missing and invalid fields inherit the display-identical defaults. */
export function normalizeRenderEffectsSettings(
  value: unknown,
): RenderEffectsSettings {
  const source = object(value);
  const colorPipeline = object(source.colorPipeline);
  const vignette = object(source.vignette);
  const whiteBalance = object(source.whiteBalance);
  const bloom = object(source.bloom);
  const colorGrading = object(source.colorGrading);
  const upscaling = object(source.upscaling);
  const ambientOcclusion = object(source.ambientOcclusion);
  const reflections = object(source.reflections);
  const volumetric = object(source.volumetricLighting);
  const occlusionNumber = (key: Exclude<keyof AmbientOcclusionSettings, "enabled">, limits: readonly [number, number]) =>
    finite(ambientOcclusion[key], DEFAULT_RENDER_EFFECTS.ambientOcclusion[key], ...limits);
  const reflectionNumber = (key: Exclude<keyof ReflectionSettings, "enabled">, limits: readonly [number, number]) =>
    finite(reflections[key], DEFAULT_RENDER_EFFECTS.reflections[key], ...limits);
  const volumetricNumber = (key: Exclude<keyof VolumetricLightingSettings, "enabled">, limits: readonly [number, number]) =>
    finite(volumetric[key], DEFAULT_RENDER_EFFECTS.volumetricLighting[key], ...limits);
  const color = colorTriple(vignette.color);
  return {
    colorPipeline: {
      mode:
        colorPipeline.mode === "sceneLinear" ? "sceneLinear" : "displaySpace",
    },
    toneMapping: TONE_MAPPINGS.includes(
      source.toneMapping as RenderEffectsToneMapping,
    )
      ? (source.toneMapping as RenderEffectsToneMapping)
      : DEFAULT_RENDER_EFFECTS.toneMapping,
    exposure: finite(
      source.exposure,
      DEFAULT_RENDER_EFFECTS.exposure,
      ...RENDER_EFFECTS_LIMITS.exposure,
    ),
    contrast: finite(
      source.contrast,
      DEFAULT_RENDER_EFFECTS.contrast,
      ...RENDER_EFFECTS_LIMITS.contrast,
    ),
    whiteBalance: {
      enabled: whiteBalance.enabled === true,
      temperature: finite(whiteBalance.temperature, DEFAULT_RENDER_EFFECTS.whiteBalance.temperature,
        ...RENDER_EFFECTS_LIMITS.whiteBalanceTemperature),
      tint: finite(whiteBalance.tint, DEFAULT_RENDER_EFFECTS.whiteBalance.tint,
        ...RENDER_EFFECTS_LIMITS.whiteBalanceTint),
    },
    vignette: {
      enabled: vignette.enabled === true,
      weight: finite(
        vignette.weight,
        DEFAULT_RENDER_EFFECTS.vignette.weight,
        ...RENDER_EFFECTS_LIMITS.vignetteWeight,
      ),
      color,
    },
    bloom: {
      enabled: bloom.enabled === true,
      threshold: finite(
        bloom.threshold,
        DEFAULT_RENDER_EFFECTS.bloom.threshold,
        ...RENDER_EFFECTS_LIMITS.bloomThreshold,
      ),
      weight: finite(
        bloom.weight,
        DEFAULT_RENDER_EFFECTS.bloom.weight,
        ...RENDER_EFFECTS_LIMITS.bloomWeight,
      ),
      kernel: Math.round(
        finite(
          bloom.kernel,
          DEFAULT_RENDER_EFFECTS.bloom.kernel,
          ...RENDER_EFFECTS_LIMITS.bloomKernel,
        ),
      ),
      scale: finite(
        bloom.scale,
        DEFAULT_RENDER_EFFECTS.bloom.scale,
        ...RENDER_EFFECTS_LIMITS.bloomScale,
      ),
    },
    upscaling: {
      enabled: upscaling.enabled === true,
      renderScale: finite(upscaling.renderScale, DEFAULT_RENDER_EFFECTS.upscaling.renderScale,
        ...RENDER_EFFECTS_LIMITS.upscalingRenderScale),
      sharpness: finite(upscaling.sharpness, DEFAULT_RENDER_EFFECTS.upscaling.sharpness,
        ...RENDER_EFFECTS_LIMITS.upscalingSharpness),
    },
    colorGrading: {
      enabled: colorGrading.enabled === true,
      lutTextureGuid:
        typeof colorGrading.lutTextureGuid === "string" && colorGrading.lutTextureGuid.trim()
          ? colorGrading.lutTextureGuid.trim()
          : null,
    },
    ambientOcclusion: {
      enabled: ambientOcclusion.enabled === true,
      resolutionScale: occlusionNumber("resolutionScale", RENDER_EFFECTS_LIMITS.spatialResolutionScale),
      samples: Math.round(occlusionNumber("samples", RENDER_EFFECTS_LIMITS.ambientOcclusionSamples)),
      radius: occlusionNumber("radius", RENDER_EFFECTS_LIMITS.ambientOcclusionRadius),
      strength: occlusionNumber("strength", RENDER_EFFECTS_LIMITS.ambientOcclusionStrength),
      maxDistance: occlusionNumber("maxDistance", RENDER_EFFECTS_LIMITS.ambientOcclusionDistance),
    },
    reflections: {
      enabled: reflections.enabled === true,
      resolutionScale: reflectionNumber("resolutionScale", RENDER_EFFECTS_LIMITS.spatialResolutionScale),
      maxSteps: Math.round(reflectionNumber("maxSteps", RENDER_EFFECTS_LIMITS.reflectionSteps)),
      maxDistance: reflectionNumber("maxDistance", RENDER_EFFECTS_LIMITS.reflectionDistance),
      thickness: reflectionNumber("thickness", RENDER_EFFECTS_LIMITS.reflectionThickness),
      strength: reflectionNumber("strength", RENDER_EFFECTS_LIMITS.reflectionStrength),
    },
    volumetricLighting: {
      enabled: volumetric.enabled === true,
      resolutionScale: volumetricNumber("resolutionScale", RENDER_EFFECTS_LIMITS.spatialResolutionScale),
      steps: Math.round(volumetricNumber("steps", RENDER_EFFECTS_LIMITS.volumetricSteps)),
      maxLights: Math.round(volumetricNumber("maxLights", RENDER_EFFECTS_LIMITS.volumetricLights)),
      density: volumetricNumber("density", RENDER_EFFECTS_LIMITS.volumetricDensity),
      height: volumetricNumber("height", RENDER_EFFECTS_LIMITS.volumetricHeight),
      heightFalloff: volumetricNumber("heightFalloff", RENDER_EFFECTS_LIMITS.volumetricHeightFalloff),
      intensity: volumetricNumber("intensity", RENDER_EFFECTS_LIMITS.volumetricIntensity),
      maxDistance: volumetricNumber("maxDistance", RENDER_EFFECTS_LIMITS.volumetricDistance),
      anisotropy: volumetricNumber("anisotropy", RENDER_EFFECTS_LIMITS.volumetricAnisotropy),
    },
  };
}

/**
 * A Scene's sparse overrides of the project effects: each present leaf
 * replaces the project value, and every absent one follows the project.
 */
export type RenderEffectsOverrides = {
  [K in Exclude<keyof RenderEffectsSettings, "colorPipeline">]?: RenderEffectsSettings[K] extends string | number | boolean
    ? RenderEffectsSettings[K]
    : Partial<RenderEffectsSettings[K]>;
} & { colorPipeline?: { mode?: ColorPipelineMode } };

function isGroup(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether `authored` is a value the project block keeps for a field whose default is `fallback`. */
function acceptsLeaf(authored: unknown, fallback: unknown, normalized: unknown): boolean {
  if (Array.isArray(fallback)) {
    return Array.isArray(authored) && authored.length === fallback.length &&
      authored.every((entry) => typeof entry === "number" && Number.isFinite(entry));
  }
  // The LUT Texture: a Texture, or null for none.
  if (fallback === null) return authored === null || (typeof authored === "string" && normalized !== null);
  if (typeof fallback === "number") return typeof authored === "number" && Number.isFinite(authored);
  if (typeof fallback === "boolean") return typeof authored === "boolean";
  // Enums: only a declared value survives normalization unchanged.
  return typeof fallback === "string" && authored === normalized;
}

/** Keeps each authored leaf the project block would accept, normalized (clamped) as it would be there; the rest inherit. */
export function normalizeRenderEffectsOverrides(value: unknown): RenderEffectsOverrides {
  const source = object(value);
  const normalized = normalizeRenderEffectsSettings(source) as unknown as Record<string, unknown>;
  const defaults = DEFAULT_RENDER_EFFECTS as unknown as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, authored] of Object.entries(source)) {
    if (!Object.hasOwn(defaults, key)) continue;
    const fallback = defaults[key];
    if (!isGroup(fallback)) {
      if (acceptsLeaf(authored, fallback, normalized[key])) result[key] = normalized[key];
      continue;
    }
    const resolved = normalized[key] as Record<string, unknown>;
    const group: Record<string, unknown> = {};
    for (const [leaf, leafValue] of Object.entries(object(authored))) {
      if (!Object.hasOwn(fallback, leaf)) continue;
      if (acceptsLeaf(leafValue, fallback[leaf], resolved[leaf])) group[leaf] = resolved[leaf];
    }
    if (Object.keys(group).length > 0) result[key] = group;
  }
  return result as RenderEffectsOverrides;
}

/** The project effects with a Scene's (or a session's) overrides applied leaf by leaf. */
export function resolveRenderEffectsSettings(project: unknown, overrides?: unknown): RenderEffectsSettings {
  const resolved = normalizeRenderEffectsSettings(project) as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(normalizeRenderEffectsOverrides(overrides))) {
    resolved[key] = isGroup(value) ? { ...(resolved[key] as Record<string, unknown>), ...value } : value;
  }
  return resolved as unknown as RenderEffectsSettings;
}

/**
 * The LUT a Scene document's own Color Grading settings mean, and whether it shows that one: only while its Color Grading
 * is on, by its own switch or else the project's. A LUT that is shown must ship and load with the Scene; one that is not
 * is no part of the game. Null for a Scene that leaves Color Grading to the project, whose LUT `renderEffectsAssetGuids` has.
 */
export function sceneLut(scene: unknown, project: RenderEffectsSettings["colorGrading"] | undefined): { guid: string; shown: boolean } | null {
  const own = normalizeRenderEffectsOverrides(object(object(scene).settings).effectsOverrides).colorGrading;
  if (!own) return null;
  const guid = own.lutTextureGuid === undefined ? project?.lutTextureGuid : own.lutTextureGuid;
  return guid ? { guid, shown: own.enabled ?? project?.enabled ?? false } : null;
}

/** `scene` without the LUT its own Color Grading settings name: what the document uses beside it. */
export function withoutSceneLut<T>(scene: T): T {
  const settings = object(object(scene).settings), effectsOverrides = object(settings.effectsOverrides);
  if (object(effectsOverrides.colorGrading).lutTextureGuid === undefined) return scene;
  return { ...scene, settings: { ...settings, effectsOverrides: { ...effectsOverrides, colorGrading: { ...object(effectsOverrides.colorGrading), lutTextureGuid: undefined } } } };
}

/** Project assets the effects block references; exports and Play must load them. `sceneLut` adds a Scene's. */
export function renderEffectsAssetGuids(effects: RenderEffectsSettings | undefined): string[] {
  const guid = effects?.colorGrading.enabled ? effects.colorGrading.lutTextureGuid : null;
  return guid ? [guid] : [];
}
