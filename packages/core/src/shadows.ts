import { UNITS_PER_METRE } from "./world-units";
/** Authored shadow settings. Device limits never mutate these values. */
export type ShadowProfile = "low" | "medium" | "high" | "ultra";
/**
 * Screen-Space Shadows: the sun's contact shadows marched over the view's depth, from off to high (more steps, a longer
 * march and a farther fade).
 */
export type ScreenShadowsQuality = "off" | "low" | "medium" | "high";
export const SCREEN_SHADOWS_QUALITIES: readonly ScreenShadowsQuality[] = ["off", "low", "medium", "high"];
export interface ShadowSettings {
  /** UI provenance; profile remains the admission tier when this is Custom. */
  preset?: ShadowProfile | "custom";
  enabled: boolean;
  distance: number;
  fadeFraction: number;
  profile: ShadowProfile;
  mapSize: number;
  /**
   * The sun's first cascade tile edge as a multiple of `mapSize` (First Cascade Detail): the first cascade holds the
   * shadows nearest the camera, where a texel is largest on screen, so 2 gives it twice the edge (four times the texels)
   * over the same slice. Every level uses 1; 2 is a Custom choice. The renderer halves it while the first tile would be
   * wider than half the shadow atlas's edge (`cascadeTileSizes`), so it never asks for a tile the atlas cannot hold
   * beside the other cascades: at Low and Medium (a 4096 atlas) and at a map size of 4096 or more it keeps the map size.
   */
  firstCascadeScale: ShadowFirstCascadeScale;
  cascades: number;
  filter: "pcf" | "pcss";
  filterQuality: "low" | "medium" | "high";
  softness: number;
  /** Adapt directional maps/cascades. Point and spot lights use authored offsets. */
  autoBias: boolean;
  /** Native Babylon bias units; a floor in directional automatic mode. */
  depthBias: number;
  /** World-space normal inset, retained exactly in both automatic and manual modes. */
  normalBias: number;
  localLightMode: "auto" | "manual";
  maxLocalLights: number;
  localMapSize: number;
  screenShadows: ScreenShadowsQuality;
  /**
   * Reflection Shadows: each planar reflection that draws (Mirrors, planar water) draws the sun's shadow from cascades
   * fitted to its own view, at the cost of a sun shadow render per drawing reflection. Off, its surfaces take the sun
   * unshadowed; spot and point light shadows show either way.
   */
  reflections: boolean;
}
export type ShadowOverrides = Partial<ShadowSettings>;
export type ShadowFirstCascadeScale = 1 | 2;
export const SHADOW_FIRST_CASCADE_SCALES: readonly ShadowFirstCascadeScale[] = [1, 2];
/**
 * The shadow fields a project decides (Project Settings → Rendering → Shadows), never a device's Scalability: how
 * shadows look and fit the project's content, whatever they cost. No quality level sets them. A Scene overrides them as
 * it overrides the Scalability fields, so a Scene's value is its override, else the project's.
 */
export const SHADOW_PROJECT_FIELDS = ["filter", "softness", "autoBias", "depthBias", "normalBias", "fadeFraction"] as const;
export type ShadowProjectField = (typeof SHADOW_PROJECT_FIELDS)[number];
const SHADOW_PROJECT_FIELD_SET: ReadonlySet<string> = new Set(SHADOW_PROJECT_FIELDS);
export function isShadowProjectField(key: string): key is ShadowProjectField {
  return SHADOW_PROJECT_FIELD_SET.has(key);
}
/** The project's shadow defaults (`RenderProjectSettings.shadows`). */
export type ShadowProjectSettings = Pick<ShadowSettings, ShadowProjectField>;
/** A device's Shadows (`ScalabilitySettings.shadows`): every field but the project's. */
export type ShadowScalabilitySettings = Omit<ShadowSettings, ShadowProjectField>;
export const DEFAULT_SHADOW_PROJECT_SETTINGS: Readonly<ShadowProjectSettings> = {
  filter: "pcf",
  softness: 0.05,
  autoBias: true,
  depthBias: 0.0001,
  /** World-space floor of the normal inset (5 mm); the depth bias is in normalized depth. */
  normalBias: 0.005 * UNITS_PER_METRE,
  fadeFraction: 0.1,
};
const SHADOW_PROFILE_COMMON = {
  enabled: true,
  localLightMode: "auto",
  firstCascadeScale: 1,
} as const;
export const SHADOW_PROFILES = {
  low: {
    ...SHADOW_PROFILE_COMMON,
    reflections: false,
    screenShadows: "off",
    distance: 80 * UNITS_PER_METRE,
    mapSize: 2048,
    cascades: 3,
    filterQuality: "medium",
    localMapSize: 512,
    maxLocalLights: 1,
  },
  medium: {
    ...SHADOW_PROFILE_COMMON,
    reflections: false,
    screenShadows: "off",
    distance: 150 * UNITS_PER_METRE,
    mapSize: 2048,
    cascades: 4,
    filterQuality: "medium",
    localMapSize: 1024,
    maxLocalLights: 2,
  },
  // No Screen-Space Shadows below Ultra: they read a depth drawn before the scene, so every object draws twice, which
  // the processor pays for, and the first cascade's texels already hold what stands within reach of the camera.
  high: {
    ...SHADOW_PROFILE_COMMON,
    reflections: false,
    screenShadows: "off",
    distance: 250 * UNITS_PER_METRE,
    mapSize: 2048,
    cascades: 4,
    filterQuality: "high",
    localMapSize: 2048,
    maxLocalLights: 4,
  },
  ultra: {
    ...SHADOW_PROFILE_COMMON,
    reflections: true,
    screenShadows: "high",
    distance: 400 * UNITS_PER_METRE,
    mapSize: 4096,
    cascades: 4,
    filterQuality: "high",
    localMapSize: 2048,
    maxLocalLights: 8,
  },
} as const satisfies Record<
  ShadowProfile,
  Omit<ShadowScalabilitySettings, "profile" | "preset">
>;
/** The Medium level with the project defaults: what shadows resolve to when nothing else is given. */
export const DEFAULT_SHADOW_SETTINGS: Readonly<ShadowSettings> = {
  profile: "medium",
  ...DEFAULT_SHADOW_PROJECT_SETTINGS,
  ...SHADOW_PROFILES.medium,
};
export const SHADOW_LIMITS = {
  distance: [UNITS_PER_METRE, 1_000_000 * UNITS_PER_METRE],
  fadeFraction: [0, 0.5],
  cascades: [1, 4],
  softness: [0, 1],
  depthBias: [0, 0.05],
  normalBias: [0, UNITS_PER_METRE],
  maxLocalLights: [0, Number.MAX_SAFE_INTEGER],
} as const;
/**
 * The largest edge each map size setting snaps to (`normalizeShadowOverrides`: powers of two from 256). The sun's 8192
 * is a Custom choice no quality level makes, as its cascades need a 16384 shadow atlas; a point light's six faces
 * could not take 8192 tiles there.
 */
const SHADOW_MAP_SIZE_MAX = { mapSize: 8192, localMapSize: 4096 } as const;
export function normalizeShadowOverrides(value: unknown): ShadowOverrides {
  if (!value || typeof value !== "object") return {};
  const source = value as Record<string, unknown>;
  const result: ShadowOverrides = {};
  if (
    source.preset === "custom" ||
    (typeof source.preset === "string" &&
      Object.hasOwn(SHADOW_PROFILES, source.preset))
  )
    result.preset = source.preset as ShadowSettings["preset"];
  if (typeof source.enabled === "boolean") result.enabled = source.enabled;
  if (typeof source.autoBias === "boolean") result.autoBias = source.autoBias;
  if (typeof source.reflections === "boolean") result.reflections = source.reflections;
  if (source.localLightMode === "auto" || source.localLightMode === "manual")
    result.localLightMode = source.localLightMode;
  if (
    typeof source.profile === "string" &&
    Object.hasOwn(SHADOW_PROFILES, source.profile)
  )
    result.profile = source.profile as ShadowProfile;
  if ((SHADOW_FIRST_CASCADE_SCALES as readonly unknown[]).includes(source.firstCascadeScale))
    result.firstCascadeScale = source.firstCascadeScale as ShadowFirstCascadeScale;
  if (source.filter === "pcf" || source.filter === "pcss")
    result.filter = source.filter;
  if (typeof source.screenShadows === "string" && (SCREEN_SHADOWS_QUALITIES as readonly string[]).includes(source.screenShadows))
    result.screenShadows = source.screenShadows as ScreenShadowsQuality;
  if (
    source.filterQuality === "low" ||
    source.filterQuality === "medium" ||
    source.filterQuality === "high"
  )
    result.filterQuality = source.filterQuality;
  for (const key of Object.keys(
    SHADOW_LIMITS,
  ) as (keyof typeof SHADOW_LIMITS)[]) {
    const n = source[key];
    if (typeof n !== "number" || !Number.isFinite(n)) continue;
    const [min, max] = SHADOW_LIMITS[key];
    result[key] = Math.min(
      max,
      Math.max(
        min,
        key === "cascades" || key === "maxLocalLights" ? Math.round(n) : n,
      ),
    );
  }
  for (const key of ["mapSize", "localMapSize"] as const) {
    const n = source[key];
    if (typeof n === "number" && Number.isFinite(n))
      result[key] = Math.min(SHADOW_MAP_SIZE_MAX[key], 2 ** Math.ceil(Math.log2(Math.max(256, n))));
  }
  return result;
}

/**
 * Per shadow quality level, how many of the sun's last cascades get a tile of half the map size's edge: far cascades
 * cover more ground per texel anyway, and their shadows are seen small. The first cascade always keeps the full size. Low has
 * none: its last of three cascades starts close enough for a cable's shadow to break into dots at half the texels.
 */
export const SHADOW_HALF_TILE_CASCADES = { low: 0, medium: 2, high: 1, ultra: 2 } as const satisfies Record<ShadowProfile, number>;

/**
 * Per shadow quality level, the smallest caster a sun cascade after the first draws: its bounding sphere's diameter in
 * that cascade's texels. A smaller one's shadow is too small to resolve there; the first cascade draws every caster.
 */
export const SHADOW_FAR_CASTER_MIN_TEXELS = { low: 3, medium: 2, high: 1.5, ultra: 1 } as const satisfies Record<ShadowProfile, number>;

/** Conservative admission policy; these are not device performance measurements. */
export const SHADOW_CAPACITY_PROFILES = {
  low: { autoLocalLights: 1, byteBudget: 64 * 1024 ** 2, passes: 8 },
  medium: { autoLocalLights: 2, byteBudget: 192 * 1024 ** 2, passes: 16 },
  high: { autoLocalLights: 4, byteBudget: 256 * 1024 ** 2, passes: 28 },
  ultra: { autoLocalLights: 8, byteBudget: 768 * 1024 ** 2, passes: 52 },
} as const;
export function normalizeShadowSettings(value: unknown): ShadowSettings {
  const clean = normalizeShadowOverrides(value);
  // A capacity given without a mode is a manual limit.
  if (clean.maxLocalLights !== undefined && clean.localLightMode === undefined)
    clean.localLightMode = "manual";
  const settings: ShadowSettings = {
    ...DEFAULT_SHADOW_SETTINGS,
    ...SHADOW_PROFILES[clean.profile ?? "medium"],
    ...clean,
  };
  const preferred =
    clean.preset !== "custom" ? (clean.preset ?? settings.profile) : undefined;
  const levels = [preferred, ...Object.keys(SHADOW_PROFILES)] as (
    ShadowProfile | undefined
  )[];
  settings.preset =
    clean.preset === "custom"
      ? "custom"
      : (levels.find(
          (level) =>
            level &&
            level === settings.profile &&
            Object.entries(SHADOW_PROFILES[level]).every(
              ([key, expected]) =>
                settings[key as keyof ShadowSettings] === expected,
            ),
        ) ?? "custom");
  return settings;
}
/** The project's shadow defaults from a project's shadow block, or a whole one: a missing field takes its default. */
export function normalizeShadowProjectSettings(value: unknown): ShadowProjectSettings {
  return { ...DEFAULT_SHADOW_PROJECT_SETTINGS, ...splitShadowOverrides(normalizeShadowOverrides(value)).project };
}

/** The fields of `overrides` a project decides (`project`), and those a device's Scalability decides (`scalability`). */
export function splitShadowOverrides(overrides: ShadowOverrides | undefined): {
  project: Partial<ShadowProjectSettings>;
  scalability: Partial<ShadowScalabilitySettings>;
} {
  const project: Record<string, unknown> = {};
  const scalability: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides ?? {}))
    (isShadowProjectField(key) ? project : scalability)[key] = value;
  return { project: project as Partial<ShadowProjectSettings>, scalability: scalability as Partial<ShadowScalabilitySettings> };
}

/** A device's Shadows: `normalizeShadowSettings` without the project's fields, which a device never stores. */
export function normalizeShadowScalabilitySettings(value: unknown): ShadowScalabilitySettings {
  return splitShadowOverrides(normalizeShadowSettings(value)).scalability as ShadowScalabilitySettings;
}

export function resolveShadowSettings(
  project?: ShadowOverrides,
  scene?: ShadowOverrides,
): ShadowSettings {
  return {
    ...normalizeShadowSettings(project),
    ...normalizeShadowOverrides(scene),
  };
}
export function effectiveShadowSettings(
  requested: ShadowSettings,
  supportsCascades = true,
  mode: "pbr" | "cel" = "pbr",
): { settings: ShadowSettings; limits: string[] } {
  const settings = { ...requested };
  const limits: string[] = [];
  if (settings.localLightMode === "auto")
    settings.maxLocalLights =
      SHADOW_CAPACITY_PROFILES[settings.profile].autoLocalLights;
  if (!supportsCascades && settings.cascades > 1) {
    settings.cascades = 1;
    limits.push("cascades: device capability");
  }
  if (mode === "cel" && settings.filter === "pcss") {
    settings.filter = "pcf";
    limits.push("filter: hard CEL shadows");
  }
  if (mode === "cel" && settings.screenShadows !== "off") {
    settings.screenShadows = "off";
    limits.push("screen shadows: not in CEL");
  }
  return { settings, limits };
}

/** Components drawn unlit (sprites, tilemaps, 3D text), and a Light: their Cast Shadows is off unless it is set. */
const NO_SHADOWS_BY_DEFAULT_CLASS_IDS: ReadonlySet<string> = new Set(["SpriteComponent", "TilemapComponent", "Text3DComponent", "LightComponent"]);

/** Whether a component of `classId` casts shadows when its Cast Shadows is unset: every visual but an unlit one, and no Light. */
export function defaultCastShadows(classId: string): boolean {
  return !NO_SHADOWS_BY_DEFAULT_CLASS_IDS.has(classId);
}

/** Whether a component casts shadows: its authored Cast Shadows, or else its class default (`defaultCastShadows`). */
export function componentCastsShadows(classId: string, castShadows: unknown): boolean {
  return typeof castShadows === "boolean" ? castShadows : defaultCastShadows(classId);
}

/**
 * Parts of shadow drawing the `shadowdebug` console command switches off for a Play session, to measure what each
 * costs (the Feature Test Check's Shadows Breakdown): the casters drawn into every map layer (`casters`: each layer is
 * still bound and cleared, and lit surfaces still sample the maps, which hold no caster), and the map passes
 * themselves (`passes`: no layer is bound, cleared or drawn once it has drawn its first, and lit surfaces sample the
 * depth the maps last held), and the atlas sized to the level (`atlasfit`: off, the atlas is one power of two larger,
 * within the device's limit, and holds the same tiles, so its change is what the atlas's size alone costs), and the
 * sun cascades' depth clamp, in the rasteriser where the context has `EXT_depth_clamp` and else by each caster fragment
 * writing its clamped depth (`depthclamp`: off, casters in front of a cascade's near plane are clamped to it in the
 * vertex stage; a triangle crossing the plane then draws slightly differently), and the sun's far cascades drawn in every frame the map draws (`farcascades`: off, the
 * cascades after the first two are cleared and drawn only in every second Engine frame and keep their depth and the
 * view they were drawn with in between, so a moving caster's far shadow may lag a frame), and the map passes of the
 * sun alone (`sunpasses`) or of the spot and point lights alone (`localpasses`), each as `passes` is for its maps, and
 * the pages of the atlas a tile-based GPU draws whole, from a clear, where only parts of them changed (`wholepages`: off,
 * it draws the parts, as other GPUs do, and loads the pages for it; the shadows are the same), and every tile at its full size (`fulltiles`: off, every map is drawn again at half its edge, a quarter of its texels,
 * with the same cascades, lights and casters, into the same atlas: the level's edge and pages do not change), and the next
 * cascade left out where a cascade whose filter cannot widen as far as the next one is soft finds a pixel wholly lit or
 * wholly shadowed (`cappedskip`,
 * the one part that starts off: the next cascade is read there too, so its wider edge is mixed in whole; on, it is not read).
 */
export const SHADOW_DEBUG_PARTS = ["casters", "passes", "sunpasses", "localpasses", "atlasfit", "fulltiles", "depthclamp", "farcascades", "wholepages", "cappedskip"] as const;
export type ShadowDebugPart = (typeof SHADOW_DEBUG_PARTS)[number];
/** The parts that are off until a session switches them on. */
export const SHADOW_DEBUG_PARTS_OFF: readonly ShadowDebugPart[] = ["cappedskip"];
