/**
 * Compile-time ownership tables: `satisfies` makes the package typecheck fail when a setting has no owner. Nothing
 * imports this module, so no build ships it. The principle: the project decides methods and content-dependent values;
 * the device decides quality and cost.
 */
import type { RenderProjectSettings } from "./project";
import type { ScalabilitySettings } from "./scalability-settings";
import type { SceneSettings, ScenePostProcessEntry } from "./scene";
import type { QualityGroup, RenderingQuality } from "./render-quality";
import type { ShadowProjectSettings, ShadowScalabilitySettings, ShadowSettings } from "./shadows";

/** What each quality group of a device's Scalability holds. */
type ScalabilityGroupFields = RenderingQuality & { shadows: ShadowScalabilitySettings };

/** Every renderer cost field has one owner; provenance and safety-tier metadata are not controls. */
export const SCALABILITY_FIELD_OWNERS = {
  shadows: {
    enabled: "shadows",
    distance: "shadows",
    mapSize: "shadows",
    firstCascadeScale: "shadows",
    cascades: "shadows",
    filterQuality: "shadows",
    localLightMode: "shadows",
    maxLocalLights: "shadows",
    localMapSize: "shadows",
    screenShadows: "shadows",
    reflections: "shadows",
  },
  resolution: {
    scale: "resolution",
    // How many samples a Pixel Art game pixel is voted from: the project decides the look, the device its cost.
    pixelArtSamples: "resolution",
  },
  textures: {
    lodBias: "textures",
    anisotropy: "textures",
    byteBudget: "textures",
  },
  materials: { qualitySwitch: "materials" },
  geometry: { autoLod: "geometry", lodDistanceScale: "geometry", mirrorReflections: "geometry" },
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
    // How much the project's Anti-Aliasing Method may cost.
    antiAliasingQuality: "postprocessing",
    ambientOcclusion: "postprocessing",
    reflections: "postprocessing",
    volumetricLighting: "postprocessing",
    ambientOcclusionDetail: "postprocessing",
    volumetricDetail: "postprocessing",
  },
  lighting: { localLightMode: "lighting", maxLocalLights: "lighting", emissiveLight: "lighting" },
} as const satisfies {
  [G in QualityGroup]: Record<
    Exclude<keyof ScalabilityGroupFields[G], "profile" | "preset">,
    G
  >;
};

/** The project's shadow defaults: how shadows look on its content, which no quality level changes. */
export const PROJECT_SHADOW_FIELD_OWNERS = {
  filter: "project",
  softness: "project",
  autoBias: "project",
  depthBias: "project",
  normalBias: "project",
  fadeFraction: "project",
} as const satisfies Record<keyof ShadowProjectSettings, "project">;

/** Every shadow field is the project's or the device's, never both and never neither. */
type UnownedShadowField = Exclude<
  keyof ShadowSettings,
  keyof typeof SCALABILITY_FIELD_OWNERS.shadows | keyof typeof PROJECT_SHADOW_FIELD_OWNERS | "profile" | "preset"
>;
type DoublyOwnedShadowField = keyof typeof SCALABILITY_FIELD_OWNERS.shadows & keyof typeof PROJECT_SHADOW_FIELD_OWNERS;
export const SHADOW_FIELDS_PARTITIONED: [UnownedShadowField | DoublyOwnedShadowField] extends [never] ? true : never = true;

/** Artistic intent, methods, content-dependent values and structural Engine/output choices are independent of scalability. */
export const PROJECT_RENDER_SETTING_OWNERS = {
  mode: "independent",
  cel: "independent",
  pixelArt: "independent",
  environmentLighting: "independent",
  effects: "independent",
  // Water Blend Distance and Water Style shape physics too, so no quality tier may change them.
  water: "independent",
  customResolution: "independent",
  width: "independent",
  height: "independent",
  blackBars: "independent",
  upscaling: "independent",
  nativeResolutionSceneLayers: "independent",
  // An Engine construction option: no quality tier or session command may change it.
  largeWorldRendering: "independent",
  // The method; the device's Anti-Aliasing Quality (Post-Processing) decides what it may cost.
  antiAliasing: "independent",
  // The project's shadow defaults (`PROJECT_SHADOW_FIELD_OWNERS`); the device's Shadows hold the rest.
  shadows: "independent",
  // Whether the content's occluders cull: a property of the content, not of a device's budget.
  occlusionCulling: "independent",
} as const satisfies Record<
  keyof RenderProjectSettings,
  QualityGroup | "scalability" | "independent"
>;

/** The device's Scalability (Engine Settings): every quality group and Shadows. */
export const DEVICE_RENDER_SETTING_OWNERS = {
  quality: "scalability",
  shadows: "shadows",
} as const satisfies Record<keyof ScalabilitySettings, QualityGroup | "scalability">;

/**
 * Scene content owns feature intent. Its Shadows overrides layer on both shadow owners: a Scene value of a device field
 * on the device's Shadows, of a project field (`PROJECT_SHADOW_FIELD_OWNERS`) on the project's default.
 */
export const SCENE_RENDER_SETTING_OWNERS = {
  shadowOverrides: "shadows",
  celShading: "independent",
  pixelArt: "independent",
  water: "independent",
  effectsOverrides: "independent",
  environmentColor: "independent",
  fogEnabled: "independent",
  fogMatchesSky: "independent",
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
  physicsWorld: "non-rendering",
  grid: "non-rendering",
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
