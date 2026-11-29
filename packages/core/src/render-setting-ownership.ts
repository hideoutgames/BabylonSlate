/**
 * Compile-time ownership tables: `satisfies` makes the package typecheck fail when a setting has no owner. Nothing
 * imports this module, so no build ships it.
 */
import type { RenderProjectSettings } from "./project";
import type { ScalabilitySettings } from "./scalability-settings";
import type { SceneSettings, ScenePostProcessEntry } from "./scene";
import type { EffectiveRenderingQuality, QualityGroup } from "./render-quality";

/** Every renderer cost field has one owner; provenance and safety-tier metadata are not controls. */
export const SCALABILITY_FIELD_OWNERS = {
  shadows: {
    enabled: "shadows",
    distance: "shadows",
    fadeFraction: "shadows",
    mapSize: "shadows",
    firstCascadeScale: "shadows",
    cascades: "shadows",
    filter: "shadows",
    filterQuality: "shadows",
    softness: "shadows",
    autoBias: "shadows",
    depthBias: "shadows",
    normalBias: "shadows",
    localLightMode: "shadows",
    maxLocalLights: "shadows",
    localMapSize: "shadows",
    screenShadows: "shadows",
    reflections: "shadows",
  },
  resolution: {
    scale: "resolution",
  },
  textures: {
    lodBias: "textures",
    anisotropy: "textures",
    byteBudget: "textures",
  },
  geometry: { autoLod: "geometry", lodDistanceScale: "geometry", occlusionCulling: "geometry", mirrorReflections: "geometry" },
  water: {
    shadingDetail: "water",
    meshDensity: "water",
    contactResolution: "water",
    refraction: "water",
    refractionScale: "water",
    reflections: "water",
    reflectionSteps: "water",
    planarScale: "water",
    fftSize: "water",
    fftCascades: "water",
  },
  postprocessing: {
    resolutionScale: "postprocessing",
    antiAliasing: "postprocessing",
    ambientOcclusion: "postprocessing",
    reflections: "postprocessing",
    volumetricLighting: "postprocessing",
    ambientOcclusionDetail: "postprocessing",
    volumetricDetail: "postprocessing",
  },
  lighting: { localLightMode: "lighting", maxLocalLights: "lighting" },
} as const satisfies {
  [G in QualityGroup]: Record<
    Exclude<keyof EffectiveRenderingQuality[G], "profile" | "preset">,
    G
  >;
};

/** Artistic intent and structural Engine/output choices are independent of scalability. */
export const PROJECT_RENDER_SETTING_OWNERS = {
  mode: "independent",
  cel: "independent",
  environmentLighting: "independent",
  effects: "independent",
  // Water Blend Distance shapes physics too, so no quality tier may change it.
  water: "independent",
  customResolution: "independent",
  width: "independent",
  height: "independent",
  blackBars: "independent",
  upscaling: "independent",
  // An Engine construction option: no quality tier or session command may change it.
  largeWorldRendering: "independent",
} as const satisfies Record<
  keyof RenderProjectSettings,
  QualityGroup | "scalability" | "independent"
>;

/** The device's Scalability (Engine Settings): every quality group and Shadows. */
export const DEVICE_RENDER_SETTING_OWNERS = {
  quality: "scalability",
  shadows: "shadows",
} as const satisfies Record<keyof ScalabilitySettings, QualityGroup | "scalability">;

/** Scene content owns feature intent; only shadow cost overrides enter scalability. */
export const SCENE_RENDER_SETTING_OWNERS = {
  shadowOverrides: "shadows",
  celShading: "independent",
  effectsOverrides: "independent",
  environmentColor: "independent",
  fogEnabled: "independent",
  fogMode: "independent",
  fogColor: "independent",
  fogDensity: "independent",
  fogStart: "independent",
  fogEnd: "independent",
  environmentSource: "independent",
  environmentTextureGuid: "independent",
  environmentLighting: "independent",
  defaultCameraActorId: "independent",
  postProcessStack: "independent",
  sceneLayers: "independent",
  cameraBounds2D: "independent",
  cameraLocation2D: "independent",
  gravity: "non-rendering",
  fixedTimestepMs: "non-rendering",
  physicsWorld: "non-rendering",
  grid: "non-rendering",
  editorJoystickEnabled: "non-rendering",
  showNavmesh: "non-rendering",
  foliageGroups: "non-rendering",
  layerPhysicsEnabled: "non-rendering",
  layerTickOnPause: "non-rendering",
  layerCanvas: "independent",
} as const satisfies Record<
  keyof SceneSettings,
  QualityGroup | "independent" | "non-rendering"
>;
export const POST_PROCESS_ENTRY_SETTING_OWNERS = {
  id: "independent",
  materialGuid: "independent",
  enabled: "independent",
  scalable: "independent",
  parameters: "independent",
} as const satisfies Record<keyof ScenePostProcessEntry, "independent">;
