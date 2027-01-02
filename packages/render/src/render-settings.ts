import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Scene } from "@babylonjs/core/scene";
import {
  mergeRenderSettings,
  pixelatedUpscaling,
  type RenderSettingsPatch,
  normalizeCelShadingSettings,
  normalizeCelShadingOverrides,
  resolveRenderingQuality,
  resolveLocalLightBudget,
  mergeRenderingQualityOverrides,
  type QualityLevel,
  type QualityOverrides,
  type ShadowSettings,
  type ShadowOverrides,
  resolveCelShadingSettings,
  type CelShadingOverrides,
  type CelShadingSettings,
  normalizePixelArtOverrides,
  normalizePixelArtSettings,
  resolvePixelArtSettings,
  type PixelArtGrid,
  type PixelArtOverrides,
  type PixelArtSettings,
  type RenderMode,
  type RenderSettings,
  normalizeEnvironmentLightingSettings,
  resolveEnvironmentLightingSettings,
  type EnvironmentLightingSettings,
  type EnvironmentLightingOverrides,
  normalizeRenderEffectsSettings,
  resolveRenderEffectsSettings,
  type RenderEffectsOverrides,
  type RenderEffectsSettings,
  WATER_QUALITY_FIELDS,
  type WaterQuality,
  normalizeWaterBlendDistance,
  resolveWaterStyling,
  sameWaterStyling,
  WATER_SHADING_SIMULATION,
  waterStyleDefinition,
  type WaterOverrides,
  type WaterShading,
  type WaterStyling,
  antiAliasingSamples,
  resolveAntiAliasingMode,
  DEFAULT_ANTI_ALIASING_METHOD,
  splitShadowOverrides,
  type AntiAliasingMode,
  type PostProcessingDetailField,
  type PostProcessingEffectField,
  type PostProcessingQuality,
  type EffectiveRenderingQuality,
  type MirrorReflects,
  GPU_DEBUG_PARTS,
  type GpuDebugPart,
} from "@haptic/core";
import { ColorGradingSource } from "./color-grading";
import type { MeshAssetContext } from "./mesh-assets";
import {
  planSceneEffects,
  sceneEffectsKey,
  type SceneEffectsPlan,
} from "./scene-effects";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import type { PixelArtResolveMode } from "./pixel-art-shaders";
import { isTableTexture } from "./table-textures";
import { clampWaterQualityToDevice, type WaterQualityDeviceClamp } from "./water-quality-device";
import { probedWaterStyling, waterStyleEases } from "./water-style-state";

export type RenderShadingSettings = Partial<
  Pick<RenderSettings, "mode" | "cel" | "pixelArt" | "shadows" | "quality" | "environmentLighting" | "effects" | "water" | "customResolution" | "upscaling" | "antiAliasing" | "occlusionCulling">
>;
type SceneRendering = {
  mode: RenderMode;
  qualityOverrides: QualityOverrides;
  runtimeOverrides: RenderSettingsPatch;
  localQualityOverrides: QualityOverrides;
  lightsDebug: boolean;
  textureLodBias: number;
  textureAnisotropy: number;
  /** Automatic Model LOD selection; false keeps every model on full detail. */
  autoLod: boolean;
  lodDistanceScale: number;
  /** The project's Occlusion Culling (or the session's); a world view culls by it only where its Scene allows (`view-occlusion.ts`). */
  occlusionCulling: boolean;
  /** The most a Mirror draws live at this quality (`capMirrorReflects`). */
  mirrorReflections: MirrorReflects;
  /** Resolved Water quality values (no preset metadata); replaced only on a real change. */
  water: Readonly<WaterQuality>;
  /** Process-unique, so a Scene that starts following another never reuses a stale value. */
  waterRevision: number;
  /** Device clamps of one revision and colour pipeline (Scene Linear changes which reflections a device can draw), by the water's shading. */
  waterDevice: { revision: number; sceneLinear: boolean; clamps: Partial<Record<WaterShading, WaterQualityDeviceClamp>> } | null;
  /** Water Style in effect: the project's, then the Scene's own, then the session's (`sceneWaterStyling`). */
  waterStyling: WaterStyling;
  waterOverrides: WaterOverrides;
  /** `resolveSceneRenderingQuality` for the quality inputs it was resolved from, which writers replace, never mutate. */
  resolvedQuality: {
    project: RenderShadingSettings;
    shadowOverrides: ShadowOverrides;
    local: QualityOverrides;
    session: QualityOverrides;
    runtime: RenderSettingsPatch;
    quality: EffectiveRenderingQuality;
  } | null;
  /** Scenes (such as SceneLayers) resolving their quality through this Scene. */
  followers: Set<Scene>;
  /** Full quality whatever the tier (`pinFullRenderQuality`): a Scene Layer's, in Play or its editor tab. */
  fullQuality: boolean;
  localLightBudget: number;
  /** Whether the level draws the light of glowing Materials, and whether the Scene holds what it takes (`emissive-light.ts`). */
  emissiveLight: boolean;
  emissiveLightLoaded: boolean;
  cel: CelShadingSettings;
  project: RenderShadingSettings;
  overrides: CelShadingOverrides;
  shadows: ShadowSettings;
  shadowOverrides: ShadowOverrides;
  environmentLighting: EnvironmentLightingSettings;
  environmentOverrides: EnvironmentLightingOverrides;
  /** The Scene document's Post-Processing overrides of the project effects. */
  effectsOverrides: RenderEffectsOverrides;
  effects: RenderEffectsSettings;
  /** Session post-processing toggle; off also restores per-material display. */
  effectsEnabled: boolean;
  /** Local components request the shared fog pass without changing project settings. */
  fogVolumesPresent: boolean;
  /** A Material that could show a reflection has loaded (`reflective-materials.ts`): until one does, the plan leaves reflections out. */
  reflectiveMaterials: boolean;
  /** Comparisons only (`setSceneGpuDebug`): the GPU savings switched off, which the view draws the longer way. */
  comparisons: ReadonlySet<GpuDebugPart>;
  /**
   * False for a Scene that never plans the spatial effects (`excludeSceneSpatialEffects`: a Scene Layer's editor view):
   * no ambient occlusion, reflections, volumetric lighting, Fog Volume pass or Screen-Space Shadows, so no geometry pass.
   */
  spatialEffects: boolean;
  /**
   * False for a Scene that draws as Play draws a Scene Layer (`excludeSceneWorldPostEffects`: a Scene Layer's editor
   * view): the default effects whatever the project or Scene sets (no bloom, display stage, vignette, LUT or upscale)
   * and no Anti-Aliasing.
   */
  worldPostEffects: boolean;
  /** Screen-space effects the resolved quality tier can afford. */
  effectAllowances: Pick<PostProcessingQuality, PostProcessingEffectField>;
  /** How much of Ambient Occlusion's and Volumetric Lighting's work the resolved quality tier runs. */
  effectDetail: Pick<PostProcessingQuality, PostProcessingDetailField>;
  /** The project's Anti-Aliasing Method at the tier's quality (`resolveAntiAliasingMode`); a world view's alone (`sceneMultisampleCount`, the plan's FXAA). */
  antiAliasing: AntiAliasingMode;
  /**
   * Pixel Art as authored for the Scene: the project's, then the Scene's fields, then the session's. Whether the Scene
   * draws it is `scenePixelArt`: a world view's alone, and only while that view shows it (`pixelArtShown`).
   */
  pixelArt: PixelArtSettings;
  pixelArtOverrides: PixelArtOverrides;
  /** False while an editor view shows its world without Pixel Art (its View menu). Never saved with the project. */
  pixelArtShown: boolean;
  /** Samples a side of a game pixel the device asks for (`ResolutionQuality.pixelArtSamples`). */
  pixelArtSamples: number;
  /** How the resolve chooses: `final`, or another for a measurement (`setScenePixelArtResolveMode`). Never saved. */
  pixelArtResolve: PixelArtResolveMode;
  /**
   * The grid the Scene's view draws now, with the height the same view draws at without Pixel Art (`setScenePixelArtGrid`);
   * null while it draws none.
   */
  pixelArtGrid: (PixelArtGrid & { plainHeight: number }) | null;
  /**
   * Mip levels the world's own passes of a Pixel Art view sample coarser by, on top of `textureLodBias`, while they draw
   * (`setScenePixelArtDrawing`); 0 at every other time, so the Scene's shadow maps and its other views (captures,
   * Mirrors) sample as without the mode.
   */
  pixelArtTextureLodBias: number;
  /** The camera a Pixel Art view draws its world with (`setScenePixelArtGrid`): its levels of detail alone follow the picture (`sceneLodDistanceScale`). */
  pixelArtCamera: Camera | null;
  /** Loads the requested LUT asset; only a ready texture enters the plan. */
  colorGrading: ColorGradingSource;
  colorGradingTexture: BaseTexture | null;
  /** Baked identity of the live effects settings; rebuilt only on a settings
   * change so per-frame readiness probes never serialize the block again. */
  effectsKey: string;
  /** Renderable chain for the live settings; null means no owned passes. */
  effectsPlan: SceneEffectsPlan | null;
  /**
   * The chain as the Scene's views draw it without Pixel Art: what its captures, mirrors and every other view than the
   * world's own build, so Pixel Art changes none of them. `effectsPlan` itself where the Scene draws no Pixel Art.
   */
  plainEffectsPlan: SceneEffectsPlan | null;
  /**
   * The effect chain ends at the view's own size and one copy fills a larger output (the backbuffer at the device's
   * resolution under Scene Layers), instead of upscaling and sharpening to it: on a high-density screen those two
   * passes at the device's resolution were the frame's largest GPU cost. True by default; `fsrdebug output device`
   * turns it off to measure that cost. Baked into the prepared graph, so it is part of `effectsKey`. Never saved.
   */
  fsrOutputAtView: boolean;
  /** Notified when the light block's scene-level defines change (`followLightingDefines`), after the plan is current. */
  listeners: Set<(mode: RenderMode) => void>;
  /** The key of those defines as last planned. */
  lightingDefines: string;
  /**
   * A world view's Scene (`allowSceneScreenShadows`): only its plan carries Screen-Space Shadows, and only while its
   * device draws their depth pass (read at each replan: an Engine's capabilities can change); null for any other Scene.
   */
  screenShadowsSupported: (() => boolean) | null;
  /** The device's MSAA limit (`readMultisampleLimit`). */
  maxSamples: number;
};
const NO_COMPARISONS: ReadonlySet<GpuDebugPart> = new Set();
/** The parts baked into a prepared graph, so into `effectsKey`; the others are read as a pass draws. */
const GRAPH_COMPARISONS: readonly GpuDebugPart[] = [
  "leangeometry", "geometryseed", "reflectiongate", "mergedcompose", "bytedisplay", "packedbloom", "foggedbloom", "blendeddepth",
];
const scenes = new WeakMap<Scene, SceneRendering>();
/** Scenes whose quality resolves through another Scene (SceneLayers follow the world). */
const settingsOwners = new WeakMap<Scene, Scene>();
let waterRevisions = 0;

function waterQualityValues(quality: Readonly<WaterQuality>): Readonly<WaterQuality> {
  const values: Record<string, unknown> = {};
  for (const field of WATER_QUALITY_FIELDS) values[field] = quality[field];
  return Object.freeze(values as unknown as WaterQuality);
}

/** Render targets own their sampling contract (notably hardware shadow PCF), and a table is read without any. */
export function applyMaterialTextureAnisotropy(texture: BaseTexture, level: number): void {
  // addTexture notifies inside BaseTexture's constructor, before an RTT sets
  // isRenderTarget. The prototype guard also covers that notification window.
  if (texture.isRenderTarget || texture instanceof RenderTargetTexture || isTableTexture(texture)) return;
  texture.anisotropicFilteringLevel = level;
}

// Asked hundreds of times a frame: what makes the state is apart, since a function with callbacks over its scene
// allocates their shared scope at every call.
export function sceneRenderingSettings(scene: Scene): SceneRendering {
  return scenes.get(scene) ?? createSceneRendering(scene);
}

function createSceneRendering(scene: Scene): SceneRendering {
  const effects = normalizeRenderEffectsSettings(undefined);
  const quality = resolveRenderingQuality();
  const state: SceneRendering = {
    mode: "pbr",
    qualityOverrides: {},
    runtimeOverrides: {},
    localQualityOverrides: {},
    lightsDebug: false,
    textureLodBias: 0,
    textureAnisotropy: 4,
    autoLod: quality.geometry.autoLod,
    lodDistanceScale: quality.geometry.lodDistanceScale,
    occlusionCulling: true,
    mirrorReflections: quality.geometry.mirrorReflections,
    water: waterQualityValues(quality.water),
    waterRevision: ++waterRevisions,
    waterDevice: null,
    waterStyling: resolveWaterStyling(undefined),
    waterOverrides: {},
    resolvedQuality: null,
    followers: new Set(),
    fullQuality: false,
    localLightBudget: resolveLocalLightBudget(quality.lighting),
    emissiveLight: quality.lighting.emissiveLight,
    emissiveLightLoaded: false,
    cel: normalizeCelShadingSettings(undefined),
    project: {},
    overrides: {},
    shadows: quality.shadows,
    shadowOverrides: {},
    environmentLighting: normalizeEnvironmentLightingSettings(undefined),
    environmentOverrides: {},
    effectsOverrides: {},
    effects,
    effectsEnabled: true,
    fogVolumesPresent: false,
    reflectiveMaterials: false,
    comparisons: NO_COMPARISONS,
    spatialEffects: true,
    worldPostEffects: true,
    effectAllowances: {
      ambientOcclusion: quality.postprocessing.ambientOcclusion,
      reflections: quality.postprocessing.reflections,
      volumetricLighting: quality.postprocessing.volumetricLighting,
    },
    effectDetail: {
      ambientOcclusionDetail: quality.postprocessing.ambientOcclusionDetail,
      volumetricDetail: quality.postprocessing.volumetricDetail,
    },
    antiAliasing: resolveAntiAliasingMode(DEFAULT_ANTI_ALIASING_METHOD, quality.postprocessing.antiAliasingQuality),
    pixelArt: normalizePixelArtSettings(undefined),
    pixelArtOverrides: {},
    pixelArtShown: true,
    pixelArtSamples: quality.resolution.pixelArtSamples,
    pixelArtResolve: "final",
    pixelArtGrid: null,
    pixelArtTextureLodBias: 0,
    pixelArtCamera: null,
    colorGrading: undefined as unknown as ColorGradingSource,
    colorGradingTexture: null,
    effectsKey: sceneEffectsKey(effects, "pbr", true),
    effectsPlan: planSceneEffects(effects, "pbr", true),
    plainEffectsPlan: planSceneEffects(effects, "pbr", true),
    fsrOutputAtView: true,
    lightingDefines: "pbr|false|false|false",
    screenShadowsSupported: null,
    maxSamples: 1,
    listeners: new Set(),
  };
  scenes.set(scene, state);
  const owned = state;
  owned.colorGrading = new ColorGradingSource(scene, (texture) => {
    owned.colorGradingTexture = texture;
    replanSceneEffects(owned);
  });
  scene.onDisposeObservable.addOnce(() => {
    owned.colorGrading.dispose();
    owned.listeners.clear();
    for (const follower of owned.followers) settingsOwners.delete(follower);
    owned.followers.clear();
    scenes.delete(scene);
  });
  return state;
}

export function updateSceneRenderingSettings(
  scene: Scene,
  project?: RenderShadingSettings,
  overrides?: CelShadingOverrides,
  shadowOverrides?: ShadowOverrides,
  environmentOverrides?: EnvironmentLightingOverrides,
  effectsOverrides?: RenderEffectsOverrides,
  pixelArtOverrides?: PixelArtOverrides,
  waterOverrides?: WaterOverrides,
): void {
  const state = sceneRenderingSettings(scene);
  if (waterOverrides !== undefined) state.waterOverrides = waterOverrides;
  if (pixelArtOverrides !== undefined) state.pixelArtOverrides = pixelArtOverrides;
  if (project !== undefined) state.project = project;
  if (overrides !== undefined) state.overrides = overrides;
  if (shadowOverrides !== undefined) state.shadowOverrides = shadowOverrides;
  if (environmentOverrides !== undefined) state.environmentOverrides = environmentOverrides;
  if (effectsOverrides !== undefined) state.effectsOverrides = effectsOverrides;
  const resolved = mergeRenderSettings(state.project, state.runtimeOverrides);
  state.environmentLighting = resolveEnvironmentLightingSettings(resolveEnvironmentLightingSettings(state.project.environmentLighting, state.environmentOverrides), state.runtimeOverrides.environmentLighting);
  const quality = resolveSceneRenderingQuality(scene);
  state.shadows = quality.shadows;
  const { ambientOcclusion, reflections, volumetricLighting } = quality.postprocessing;
  state.effectAllowances = { ambientOcclusion, reflections, volumetricLighting };
  const { ambientOcclusionDetail, volumetricDetail } = quality.postprocessing;
  state.effectDetail = { ambientOcclusionDetail, volumetricDetail };
  // The project's (or the session's) method at the tier's quality. Upscaling Pixelated keeps every edge on the pixel
  // grid: no method, tier, Scene or session smooths it (MSAA or FXAA).
  const pixelated = pixelatedUpscaling(state.project);
  state.antiAliasing = resolveAntiAliasingMode(resolved.antiAliasing?.method ?? DEFAULT_ANTI_ALIASING_METHOD,
    quality.postprocessing.antiAliasingQuality, pixelated);
  readMultisampleLimit(scene, state);
  state.localLightBudget = resolveLocalLightBudget(quality.lighting);
  state.emissiveLight = quality.lighting.emissiveLight;
  state.textureLodBias = quality.textures.lodBias;
  state.autoLod = quality.geometry.autoLod;
  state.lodDistanceScale = quality.geometry.lodDistanceScale;
  state.pixelArtSamples = quality.resolution.pixelArtSamples;
  state.occlusionCulling = resolved.occlusionCulling !== false;
  state.mirrorReflections = quality.geometry.mirrorReflections;
  syncWaterQuality(scene, state, quality.water);
  // The same object while nothing changed: the surfaces take a new one as they next update (`updateSceneWater`).
  const styling = resolveWaterStyling(state.project.water, state.waterOverrides, state.runtimeOverrides.water);
  if (!sameWaterStyling(styling, state.waterStyling)) state.waterStyling = styling;
  state.textureAnisotropy = Math.min(quality.textures.anisotropy, scene.getEngine().getCaps().maxAnisotropy ?? 1);
  if (state.fullQuality) holdFullQuality(scene, state);
  for (const texture of scene.textures) applyMaterialTextureAnisotropy(texture, state.textureAnisotropy);
  const mode = resolved.mode === "cel" ? "cel" : "pbr";
  state.cel = resolveCelShadingSettings(state.project.cel, {
    ...normalizeCelShadingOverrides(state.overrides),
    ...normalizeCelShadingOverrides(state.runtimeOverrides.cel),
  });
  // Project, then the Scene's Post-Processing overrides, then the session's; a Scene drawn as a Play layer keeps the
  // defaults Play's layer Scenes hold, which no project setting reaches.
  const effects = state.worldPostEffects
    ? resolveRenderEffectsSettings(
      resolveRenderEffectsSettings(state.project.effects, state.effectsOverrides),
      state.runtimeOverrides.effects,
    )
    : LAYER_EFFECTS;
  // Nor does an FSR upscale soften it.
  state.effects = pixelated && effects.upscaling.enabled ? { ...effects, upscaling: { ...effects.upscaling, enabled: false } } : effects;
  state.mode = mode;
  state.pixelArt = resolvePixelArtSettings(state.project.pixelArt, {
    ...normalizePixelArtOverrides(state.pixelArtOverrides),
    ...normalizePixelArtOverrides(state.runtimeOverrides.pixelArt),
  });
  // A newly requested LUT publishes asynchronously and replans once ready.
  state.colorGrading.sync(
    state.effectsEnabled && state.effects.colorGrading.enabled ? state.effects.colorGrading.lutTextureGuid : null,
  );
  replanSceneEffects(state);
  syncImageProcessingMode(scene, state);
}

/** What a Scene without the spatial effects (`excludeSceneSpatialEffects`) allows of them: none. */
const NO_SPATIAL_EFFECTS = Object.freeze({ ambientOcclusion: false, reflections: false, volumetricLighting: false });

/** The graph parts switched off, in one order whatever the order they were switched in; empty by default. */
function comparisonsKey(comparisons: ReadonlySet<GpuDebugPart>): string {
  return comparisons.size ? GRAPH_COMPARISONS.filter((part) => comparisons.has(part)).map((part) => `:${part}`).join("") : "";
}

function replanSceneEffects(state: SceneRendering): void {
  const spatial = state.spatialEffects;
  const inputs = {
    fogVolumesPresent: spatial && state.fogVolumesPresent,
    reflectiveMaterials: state.reflectiveMaterials || state.comparisons.has("leangeometry") || state.comparisons.has("reflectiongate"),
    colorGradingTexture: state.colorGradingTexture,
    allowed: spatial ? state.effectAllowances : NO_SPATIAL_EFFECTS,
    detail: state.effectDetail,
    screenShadows: readsScreenShadows(state) && state.shadows.enabled ? state.shadows.screenShadows : "off",
    // Pixel Art's pixels are hard: nothing smooths them.
    fxaa: worldView(state) && state.antiAliasing === "fxaa" && !drawsPixelArt(state),
    pixelArt: drawsPixelArt(state)
      ? { height: state.pixelArt.height, samples: state.pixelArtSamples, resolve: state.pixelArtResolve, style: state.pixelArt.style }
      : undefined,
  };
  // The scene targets' sample count is baked into the prepared graph.
  const samples = multisampleCount(state);
  state.effectsKey = `${sceneEffectsKey(state.effects, state.mode, state.effectsEnabled, inputs)}${samples > 1 ? `:msaa${samples}` : ""}${state.fsrOutputAtView ? "" : ":fsrdevice"}${comparisonsKey(state.comparisons)}`;
  state.effectsPlan = planSceneEffects(state.effects, state.mode, state.effectsEnabled, inputs);
  state.plainEffectsPlan = inputs.pixelArt
    ? planSceneEffects(state.effects, state.mode, state.effectsEnabled, { ...inputs, pixelArt: undefined, fxaa: worldView(state) && state.antiAliasing === "fxaa" })
    : state.effectsPlan;
  // The light block's scene-level defines: the render mode, Screen-Space Shadows support, and Contact Hardening (PCSS)
  // in PBR mode. The filter is the project's (or a Scene's or the session's), never a quality tier's, so a tier switch
  // never recompiles lit programs.
  const lightingDefines = `${state.mode}|${readsScreenShadows(state)}|${state.mode !== "cel" && state.shadows.filter === "pcss"}|${state.emissiveLight && state.emissiveLightLoaded}`;
  if (lightingDefines === state.lightingDefines) return;
  state.lightingDefines = lightingDefines;
  for (const listener of state.listeners) listener(state.mode);
}

/** Whether the Scene's draws can read Screen-Space Shadows: a world view's, on a device that draws them, with spatial effects. */
function readsScreenShadows(state: SceneRendering): boolean {
  return state.spatialEffects && state.screenShadowsSupported?.() === true;
}

/** Whether `scene`'s lit draws can read Screen-Space Shadows at all (`readsScreenShadows`), whatever the tier plans now. */
export function sceneReadsScreenShadows(scene: Scene): boolean {
  return readsScreenShadows(sceneRenderingSettings(scene));
}

/**
 * Never plan the spatial effects for `scene` (a Scene Layer's editor view): ambient occlusion, reflections, volumetric
 * lighting and Fog Volumes, and Screen-Space Shadows, whatever the project, tier or Scene says. Its graph then builds
 * no spatial geometry pass, effect passes or their targets. The screen effects are `excludeSceneWorldPostEffects`'.
 */
export function excludeSceneSpatialEffects(scene: Scene): void {
  const state = sceneRenderingSettings(scene);
  if (!state.spatialEffects) return;
  state.spatialEffects = false;
  replanSceneEffects(state);
}

/**
 * Draw `scene` (a Scene Layer's editor view) as Play draws a Scene Layer: with the default effects Play's layer Scenes
 * keep, whatever the project, Scene or session sets (no bloom, Scene Linear display stage, tone mapping, white balance,
 * vignette, LUT or upscale), and without Anti-Aliasing (Play's layers draw single-sampled, with no FXAA, onto a
 * backbuffer without antialiasing). Its graph then builds no effect chain of its own. Updates as settings change.
 */
/** Whether `scene` draws as Play draws a Scene Layer (`excludeSceneWorldPostEffects`). */
export function sceneDrawsAsLayer(scene: Scene): boolean {
  return !sceneRenderingSettings(scene).worldPostEffects;
}

export function excludeSceneWorldPostEffects(scene: Scene): void {
  const state = sceneRenderingSettings(scene);
  if (!state.worldPostEffects) return;
  state.worldPostEffects = false;
  updateSceneRenderingSettings(scene);
}

/** The effects of a Scene drawn as a Play layer (`excludeSceneWorldPostEffects`): every default, as a layer's Scene holds. */
const LAYER_EFFECTS = normalizeRenderEffectsSettings(undefined);

/**
 * A world view's Scene (`allowSceneScreenShadows`): only it follows the tier's Anti-Aliasing, unless it draws as a Play
 * layer (`excludeSceneWorldPostEffects`).
 */
function worldView(state: SceneRendering): boolean {
  return state.screenShadowsSupported !== null && state.worldPostEffects;
}

/** The device's MSAA limit, read at each settings update and when the Scene becomes a world view's. */
function readMultisampleLimit(scene: Scene, state: SceneRendering): void {
  state.maxSamples = scene.getEngine().getCaps().maxMSAASamples ?? 1;
}

/** Whether the Scene's view draws its world as Pixel Art: a world view's, enabled and shown. */
function drawsPixelArt(state: SceneRendering): boolean {
  return state.pixelArt.enabled && state.pixelArtShown && worldView(state);
}

/** The Pixel Art settings `scene`'s view draws its world with, or null where it draws none. */
export function scenePixelArt(scene: Scene): PixelArtSettings | null {
  const state = sceneRenderingSettings(scene);
  return drawsPixelArt(state) ? state.pixelArt : null;
}

/**
 * Editor (a view's View menu): whether the view shows its world as Pixel Art where the project or the Scene turns it
 * on. Off, the view draws as without the mode, to edit at the screen's resolution. The view's graph is prepared again.
 */
export function setScenePixelArtShown(scene: Scene, shown: boolean): void {
  const state = sceneRenderingSettings(scene);
  if (state.pixelArtShown === shown) return;
  state.pixelArtShown = shown;
  updateSceneRenderingSettings(scene);
}

/** Measurements only (`pixel-art-shimmer-proof.ts`): how the resolve chooses. The view's graph is prepared again. */
export function setScenePixelArtResolveMode(scene: Scene, mode: PixelArtResolveMode): void {
  const state = sceneRenderingSettings(scene);
  if (state.pixelArtResolve === mode) return;
  state.pixelArtResolve = mode;
  updateSceneRenderingSettings(scene);
}

/**
 * The grid `scene`'s view draws its world on, as its graph prepared it, with `plainHeight`, the height the same view
 * draws at without Pixel Art, and the camera it draws with; null once it draws none. Two things follow the grid while it
 * stands, for that view alone: the Scene's shadow maps and its other views (captures, Mirrors) draw as without the mode.
 * - Textures (`setScenePixelArtDrawing`). A sample is a fraction of a game pixel, so the mip a sample would choose holds
 *   texels finer than the picture can show, which the vote turns into shimmer: while the view's own world passes draw,
 *   every Material texture is biased by the samples a side (log2), which leaves texels about the size of a game pixel.
 * - Levels of detail (`sceneLodDistanceScale`). They are chosen by the share of the view an object covers, tuned for a
 *   view drawn at the screen's size; the world now draws `plainHeight` rows as `grid.height * grid.samples`, so that
 *   share stands for as many fewer samples and the levels the view's camera chooses follow by the same factor (never
 *   finer than without the mode).
 */
export function setScenePixelArtGrid(scene: Scene, grid: PixelArtGrid | null, plainHeight = 0, camera: Camera | null = null): void {
  const state = sceneRenderingSettings(scene);
  state.pixelArtCamera = grid ? camera : null;
  if (!grid) state.pixelArtTextureLodBias = 0;
  const current = state.pixelArtGrid;
  if (!grid && !current) return;
  if (grid && current && current.pixel === grid.pixel && current.width === grid.width && current.height === grid.height &&
    current.samples === grid.samples && current.plainHeight === plainHeight) return;
  state.pixelArtGrid = grid ? { ...grid, plainHeight } : null;
}

/**
 * Whether the world's own passes of the Scene's Pixel Art view draw now: from after its shadow maps and the Scene's
 * other views, which its graph draws first, until its resolve has read the samples (`ForwardSceneFrameGraph`).
 */
export function setScenePixelArtDrawing(scene: Scene, drawing: boolean): void {
  const state = sceneRenderingSettings(scene);
  state.pixelArtTextureLodBias = drawing && state.pixelArtGrid && !state.fullQuality ? Math.log2(state.pixelArtGrid.samples) : 0;
}

/** The LOD Distance Scale the levels of detail `camera` chooses follow: the tier's, lowered for a Pixel Art view's own camera. */
export function sceneLodDistanceScale(scene: Scene, camera: Camera | null | undefined): number {
  const state = sceneRenderingSettings(scene), grid = state.pixelArtGrid;
  return grid && camera && camera === state.pixelArtCamera && grid.plainHeight > 0
    ? state.lodDistanceScale * Math.min(1, grid.height * grid.samples / grid.plainHeight) : state.lodDistanceScale;
}

/** The mip levels a Material's implicit texture samples are biased by in the pass that draws now. */
export function sceneTextureLodBias(scene: Scene): number {
  const state = sceneRenderingSettings(scene);
  return state.textureLodBias + state.pixelArtTextureLodBias;
}

function multisampleCount(state: SceneRendering): number {
  if (!worldView(state) || drawsPixelArt(state)) return 1;
  const requested = antiAliasingSamples(state.antiAliasing);
  if (requested <= 1 || state.maxSamples <= 1) return 1;
  return Math.min(requested, state.maxSamples);
}

/**
 * Samples per pixel of `scene`'s scene pass: the tier's MSAA for a world view, clamped to the device's limit; 1 for
 * every other Scene (previews, thumbnails, captures) and for FXAA or Off.
 */
export function sceneMultisampleCount(scene: Scene): number {
  return multisampleCount(sceneRenderingSettings(scene));
}

/**
 * Marks `scene` as a world view's (the editor viewport's or Play's), whose plan may carry Screen-Space Shadows while
 * `supported` (its device draws the spatial geometry pass). Previews, thumbnails, Scene Layers and every other Scene
 * keep them off: their draws bind the placeholder.
 */
export function allowSceneScreenShadows(scene: Scene, supported: () => boolean): void {
  const state = sceneRenderingSettings(scene);
  state.screenShadowsSupported = supported;
  readMultisampleLimit(scene, state);
  replanSceneEffects(state);
}

/** Project-enabled screen-space effects that the quality tier or the device skips, for diagnostics. */
export function sceneEffectsQualityLimits(scene: Scene): string[] {
  const state = sceneRenderingSettings(scene);
  // Every limit below is a spatial effect's, which a Scene without them never plans.
  if (!state.effectsEnabled || !state.spatialEffects) return [];
  const device = state.screenShadowsSupported && !state.screenShadowsSupported() && state.mode === "pbr" &&
    state.shadows.enabled && state.shadows.screenShadows !== "off" ? ["screen shadows: device capability"] : [];
  const { effects, effectAllowances: allowed } = state;
  const pbr = state.mode === "pbr";
  const skipped = [
    pbr && effects.ambientOcclusion.enabled && !allowed.ambientOcclusion ? "ambient occlusion" : null,
    effects.reflections.enabled && !allowed.reflections ? "reflections" : null,
    effects.volumetricLighting.enabled && !allowed.volumetricLighting ? "scene-wide volumetric lighting" : null,
  ].filter((name): name is string => name !== null);
  return [...(skipped.length ? [`post-processing quality skips ${skipped.join(", ")}`] : []), ...device];
}

/** Texture bytes for project-level effect assets such as the grading LUT. */
export function setSceneEffectsAssets(scene: Scene, assets: MeshAssetContext | undefined): void {
  if (scene.isDisposed) return;
  sceneRenderingSettings(scene).colorGrading.setAssets(assets);
}

/**
 * Session post-processing toggle. Disabling also restores per-material image
 * processing so the Scene Linear pipeline never leaves materials emitting
 * linear color without a display stage to convert it.
 */
export function setSceneEffectsEnabled(scene: Scene, enabled: boolean): void {
  const state = sceneRenderingSettings(scene);
  if (state.effectsEnabled === enabled) return;
  state.effectsEnabled = enabled;
  updateSceneRenderingSettings(scene);
}

/**
 * Debug (`fsrdebug output device|view`): where the effect chain's upscale ends (`SceneRendering.fsrOutputAtView`); true
 * when that changed it. The view's graph is prepared again.
 */
export function setSceneFsrOutputDebug(scene: Scene, output: "device" | "view"): boolean {
  const state = sceneRenderingSettings(scene);
  if (state.fsrOutputAtView === (output === "view")) return false;
  state.fsrOutputAtView = output === "view";
  updateSceneRenderingSettings(scene);
  return true;
}

/** Only presence changes rebuild the pass; bounds and density remain live uniforms. */
export function setSceneFogVolumesPresent(scene: Scene, present: boolean): void {
  const state = sceneRenderingSettings(scene);
  if (state.fogVolumesPresent === present || scene.isDisposed) return;
  state.fogVolumesPresent = present;
  replanSceneEffects(state);
}

/**
 * A Material that could show a reflection has loaded: from now on, until the Scene is disposed, the plan holds
 * Real-Time Reflections. It replans as Fog Volume presence does; `effectsKey` stays while the project or tier has them off.
 */
export function setSceneReflectiveMaterials(scene: Scene): void {
  if (scene.isDisposed) return;
  const state = sceneRenderingSettings(scene);
  if (state.reflectiveMaterials) return;
  state.reflectiveMaterials = true;
  replanSceneEffects(state);
}

/** `scene` holds the light volume of its glowing Materials: its lit programs read it while the level draws it. */
export function setSceneEmissiveLight(scene: Scene): void {
  const state = sceneRenderingSettings(scene);
  state.emissiveLightLoaded = true;
  replanSceneEffects(state);
  markSceneReadinessDirty(scene, "renderSettings");
}

/**
 * Comparisons only: `scene` plans reflections without asking its Materials, never idles their trace, and draws every
 * mesh in the spatial geometry pass before the objects, as the editor's viewport and Ultra do.
 */
export function drawWholeSpatialGeometry(scene: Scene, enabled: boolean): void {
  setSceneGpuDebug(scene, "leangeometry", !enabled);
}

/** Comparisons only: the view composes its spatial effects in a pass of their own, before bloom, as Display Space does. */
export function composeSpatialEffectsApart(scene: Scene, enabled: boolean): void {
  setSceneGpuDebug(scene, "mergedcompose", !enabled);
}

/** Comparisons only: the Display Color pass's own target takes its source's type, half-float under Scene Linear. */
export function displayColorHalfFloat(scene: Scene, enabled: boolean): void {
  setSceneGpuDebug(scene, "bytedisplay", !enabled);
}

/**
 * Debug (`gpudebug <part> on|off`): `scene` draws with `part` (true, the default) or the longer way it replaced; true when
 * that changed it. A part of the graph has the view prepare it again, as any effects change does.
 */
export function setSceneGpuDebug(scene: Scene, part: GpuDebugPart, enabled: boolean): boolean {
  const state = sceneRenderingSettings(scene);
  if (state.comparisons.has(part) !== enabled) return false;
  const next = new Set(state.comparisons);
  if (enabled) next.delete(part); else next.add(part);
  state.comparisons = next.size ? next : NO_COMPARISONS;
  if (GRAPH_COMPARISONS.includes(part)) replanSceneEffects(state);
  return true;
}

/** Whether `gpudebug` switched `part` off for `scene`. */
export function gpuDebugOff(scene: Scene, part: GpuDebugPart): boolean {
  return sceneRenderingSettings(scene).comparisons.has(part);
}

/** `RenderDiagnostics.settings`' `gpu.debug`: the parts switched off in `GPU_DEBUG_PARTS` order, or `none`. */
export function gpuDebugFingerprint(scene: Scene): string {
  return GPU_DEBUG_PARTS.filter((part) => gpuDebugOff(scene, part)).join(",") || "none";
}

/**
 * Materials emit linear HDR only while a Scene Linear display stage exists. This is the configured colour pipeline;
 * the live `applyByPostProcess` flag also changes for the duration of a capture's draw.
 */
function configuredSceneLinear(state: SceneRendering): boolean {
  return (
    state.effectsEnabled &&
    state.effects.colorPipeline.mode === "sceneLinear" &&
    state.mode === "pbr"
  );
}

function syncImageProcessingMode(
  scene: Scene,
  state: SceneRendering,
): void {
  const linear = configuredSceneLinear(state);
  if (scene.imageProcessingConfiguration.applyByPostProcess !== linear)
    scene.imageProcessingConfiguration.applyByPostProcess = linear;
}

function sameWaterQuality(a: Readonly<WaterQuality>, b: Readonly<WaterQuality>): boolean {
  return WATER_QUALITY_FIELDS.every((field) => a[field] === b[field]);
}

/** Replace the cached values only on a real change, then invalidate readiness once per Scene. */
function syncWaterQuality(scene: Scene, state: SceneRendering, next: Readonly<WaterQuality>): void {
  if (sameWaterQuality(state.water, next)) return;
  state.water = waterQualityValues(next);
  state.waterRevision = ++waterRevisions;
  markSceneReadinessDirty(scene, "renderSettings");
  for (const follower of state.followers) markSceneReadinessDirty(follower, "renderSettings");
}

/**
 * A new Water quality revision for `scene`'s owner without a quality change: water re-prepares its defines (a frozen
 * Material is marked dirty), as after a quality change. The water debug switches (`setSceneWaterDebug`) use it.
 */
export function bumpSceneWaterRevision(scene: Scene): void {
  const owner = renderSettingsOwner(scene), state = sceneRenderingSettings(owner);
  state.waterRevision = ++waterRevisions;
  markSceneReadinessDirty(owner, "renderSettings");
  for (const follower of state.followers) markSceneReadinessDirty(follower, "renderSettings");
}

/** The Scene whose quality `scene` renders with: itself unless it follows another. */
export function renderSettingsOwner(scene: Scene): Scene {
  return settingsOwners.get(scene) ?? scene;
}

/**
 * Resolve `scene`'s quality (Water) through `owner`, as SceneLayers do
 * through the world view. Only the owner receives settings.
 */
export function followSceneRenderSettings(scene: Scene, owner: Scene): void {
  const root = renderSettingsOwner(owner);
  const previous = settingsOwners.get(scene);
  if (root === scene || previous === root) return;
  const before = sceneWaterQuality(scene);
  if (previous) scenes.get(previous)?.followers.delete(scene);
  else
    scene.onDisposeObservable.addOnce(() => {
      const current = settingsOwners.get(scene);
      if (current) scenes.get(current)?.followers.delete(scene);
      settingsOwners.delete(scene);
    });
  settingsOwners.set(scene, root);
  sceneRenderingSettings(root).followers.add(scene);
  if (!sameWaterQuality(before, sceneWaterQuality(scene))) markSceneReadinessDirty(scene, "renderSettings");
}

/** The highest texture anisotropy a quality tier offers (Ultra). */
const FULL_QUALITY_TEXTURE_ANISOTROPY = 16;

/**
 * Pin `scene` (a SceneLayer's, in Play or its editor tab) to full quality
 * whatever the tier, including later quality updates: textures sample at the
 * highest anisotropy the device allows with no LOD bias, and models draw full
 * detail (no Auto LOD). A Play layer's project settings still resolve through
 * the Scene it follows (`followSceneRenderSettings`).
 */
export function pinFullRenderQuality(scene: Scene): void {
  const state = sceneRenderingSettings(scene);
  if (state.fullQuality) return;
  state.fullQuality = true;
  holdFullQuality(scene, state);
  for (const texture of scene.textures) applyMaterialTextureAnisotropy(texture, state.textureAnisotropy);
  scene.onNewTextureAddedObservable.add((texture) => applyMaterialTextureAnisotropy(texture, state.textureAnisotropy));
}

/** The full-quality values a quality update must not lower. */
function holdFullQuality(scene: Scene, state: SceneRendering): void {
  state.textureAnisotropy = Math.min(FULL_QUALITY_TEXTURE_ANISOTROPY, scene.getEngine().getCaps().maxAnisotropy ?? 1);
  state.textureLodBias = 0;
  state.autoLod = false;
}

/**
 * Project Water Blend Distance for `scene` (world units; 0 when blending is off), through the Scene it follows. Not a quality
 * setting: worker water queries read the same project value. Allocation-free, so the water update reads it every frame.
 */
export function sceneWaterBlendDistance(scene: Scene): number {
  return normalizeWaterBlendDistance(sceneRenderingSettings(renderSettingsOwner(scene)).project.water?.blendDistance);
}

/** How `scene`'s water is to be styled, through the Scene it follows: the same object until a setting changes it. */
export function sceneWaterStyling(scene: Scene): WaterStyling {
  return sceneRenderingSettings(renderSettingsOwner(scene)).waterStyling;
}

/** The styling `scene`'s water draws with now: `sceneWaterStyling`, or the last one while a view gets the next ready (`withWaterStyling`: the one asked about). */
export function drawnWaterStyling(scene: Scene): WaterStyling {
  return probedWaterStyling() ?? waterStyleEases.get(scene)?.styling ?? sceneWaterStyling(scene);
}

/**
 * Requested project Water quality for `scene` (local editor overrides, then
 * session overrides). Cached: the same frozen object is returned until a value
 * changes. Rendering gates on `sceneWaterQualityDeviceClamp(scene).quality`.
 */
export function sceneWaterQuality(scene: Scene): Readonly<WaterQuality> {
  return sceneRenderingSettings(renderSettingsOwner(scene)).water;
}

/**
 * Changes when `sceneWaterQuality(scene)` resolves to different values, or when
 * the Scene starts following another; never per frame. Compare it in prepare.
 */
export function sceneWaterQualityRevision(scene: Scene): number {
  return sceneRenderingSettings(renderSettingsOwner(scene)).waterRevision;
}

/** `quality` with no more of the wave simulation than `shading` can show; the same object where that is all of it. */
function shadedWaterQuality(quality: Readonly<WaterQuality>, shading: WaterShading): Readonly<WaterQuality> {
  const { size, cascades } = WATER_SHADING_SIMULATION[shading];
  if (quality.fftSize <= size && quality.fftCascades <= cascades) return quality;
  return { ...quality, fftSize: Math.min(quality.fftSize, size), fftCascades: Math.min(quality.fftCascades, cascades) };
}

/**
 * Water quality this Scene's device can honour under the Water Style it draws
 * (`WATER_SHADING_SIMULATION`), cached per revision and configured colour
 * pipeline: the same object until one of them changes, so consumers may
 * compare it by identity. The pipeline is the configured one,
 * not the live image-processing flag a capture overrides while it draws, and
 * counts only where it changes the result (no half-float render targets). See
 * clampWaterQualityToDevice. Water rendering reads this, as Play readback does.
 */
export function sceneWaterQualityDeviceClamp(scene: Scene): WaterQualityDeviceClamp {
  const state = sceneRenderingSettings(scene);
  const revision = sceneWaterQualityRevision(scene);
  const caps = scene.getEngine().getCaps();
  const sceneLinear = !caps.textureHalfFloatRender && configuredSceneLinear(state);
  if (state.waterDevice?.revision !== revision || state.waterDevice.sceneLinear !== sceneLinear) state.waterDevice = { revision, sceneLinear, clamps: {} };
  const { shading } = waterStyleDefinition(drawnWaterStyling(scene).style);
  return state.waterDevice.clamps[shading] ??= clampWaterQualityToDevice(shadedWaterQuality(sceneWaterQuality(scene), shading), caps, { sceneLinear });
}

/**
 * Explicit editor preferences precede session commands and never change authored settings. Cached until a quality
 * input is replaced (several readers ask every frame): the result is shared, so callers never mutate it.
 */
export function resolveSceneRenderingQuality(scene: Scene): EffectiveRenderingQuality {
  const state = sceneRenderingSettings(scene);
  const { project, shadowOverrides, localQualityOverrides: local, qualityOverrides: session, runtimeOverrides: runtime } = state;
  const cached = state.resolvedQuality;
  if (cached && cached.project === project && cached.shadowOverrides === shadowOverrides && cached.local === local &&
    cached.session === session && cached.runtime === runtime) return cached.quality;
  const overrides = mergeRenderingQualityOverrides(local, session);
  // The session's values of the project's shadow fields (Set Shadow Appearance) win over the Scene's, as its quality does.
  const sessionShadows = splitShadowOverrides(runtime.shadows as ShadowOverrides | undefined).project;
  if (Object.keys(sessionShadows).length) overrides.shadows = { ...overrides.shadows, ...sessionShadows };
  const resolved = resolveRenderingQuality(project, shadowOverrides, overrides);
  // A Scene given no quality (an editor view or asset preview without render settings) has no tier to
  // take a Resolution Scale from: it draws at full resolution unless an override sets a scale.
  const quality = project.quality || overrides.resolution?.scale !== undefined ? resolved
    : { ...resolved, resolution: { ...resolved.resolution, scale: 1 } };
  state.resolvedQuality = { project, shadowOverrides, local, session, runtime, quality };
  return quality;
}

/** The level `scene`'s Materials are compiled for (`MaterialQuality.qualitySwitch`): the highest where everything draws at full quality. */
export function sceneMaterialQuality(scene: Scene): QualityLevel {
  return sceneRenderingSettings(scene).fullQuality ? "ultra" : resolveSceneRenderingQuality(scene).materials.qualitySwitch;
}
