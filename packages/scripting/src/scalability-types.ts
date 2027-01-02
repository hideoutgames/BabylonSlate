import { ANTI_ALIASING_METHODS, ANTI_ALIASING_QUALITIES, DEFAULT_ANTI_ALIASING_METHOD, DEFAULT_RENDER_PROJECT_SETTINGS, DEFAULT_SHADOW_SETTINGS, DEFAULT_WATER_BLEND_DISTANCE, DEFAULT_WATER_STYLE, normalizeCelShadingSettings, normalizePixelArtSettings, PIXEL_ART_STYLES, RENDER_QUALITY_PROFILES, SCREEN_SHADOWS_QUALITIES, WATER_STYLE_IDS } from "@haptic/core";
import type { EngineEnum, EngineStructDefinition, EngineStructField } from "./engine-types";

const enumeration = (name: string, members: string[]): EngineEnum => ({
  id: `engine:${name}`, name: name.replace(/([a-z])([A-Z])/g, "$1 $2"), members: members.map((name, value) => ({ name, value })),
});
export const SCALABILITY_ENUMS: EngineEnum[] = [
  enumeration("ScalabilityPreset", ["low", "medium", "high", "ultra"]),
  enumeration("ScalabilityStatus", ["applied", "clamped", "unsupported", "rebuildPending", "failed"]),
  enumeration("RenderMode", ["pbr", "cel"]),
  enumeration("LightBudgetMode", ["auto", "manual"]),
  enumeration("ShadowFilter", ["pcf", "pcss"]),
  enumeration("ShadowFilterQuality", ["low", "medium", "high"]),
  enumeration("ScreenShadowsQuality", [...SCREEN_SHADOWS_QUALITIES]),
  enumeration("AntiAliasingMethod", [...ANTI_ALIASING_METHODS]),
  enumeration("AntiAliasingQuality", [...ANTI_ALIASING_QUALITIES]),
  enumeration("PixelArtStyle", [...PIXEL_ART_STYLES]),
  enumeration("CelLightMixing", ["strongest", "additive", "blend"]),
  enumeration("ToneMapping", ["none", "standard", "aces", "neutral"]),
  enumeration("ColorPipeline", ["displaySpace", "sceneLinear"]),
  enumeration("WaterShadingDetail", ["low", "medium", "high", "ultra"]),
  enumeration("WaterReflectionMode", ["sky", "screenSpace", "planar"]),
  enumeration("WaterStyle", [...WATER_STYLE_IDS]),
  enumeration("MirrorReflects", ["everything", "movingActors", "environment"]),
];
const field = (name: string, typeId: string, defaultValue?: unknown, typeClassId?: string): EngineStructField =>
  ({ name, typeId, ...(defaultValue !== undefined ? { defaultValue } : {}), ...(typeClassId ? { typeClassId: `engine:${typeClassId}` } : {}) });
const number = (name: string, value: number) => field(name, "float", value);
const bool = (name: string, value: boolean) => field(name, "bool", value);
const choice = (name: string, type: string, value: string) => field(name, "enum", value, type);
const structure = (name: string, type: string) => field(name, "struct", undefined, type);
const define = (name: string, fields: EngineStructField[]): EngineStructDefinition => ({ id: `engine:${name}`, name: name.replace(/([a-z])([A-Z])/g, "$1 $2"), fields });
/** Quality structs default to the Medium tier. */
const medium = RENDER_QUALITY_PROFILES.medium, shadows = DEFAULT_SHADOW_SETTINGS, cel = normalizeCelShadingSettings(undefined),
  pixelArt = normalizePixelArtSettings(undefined);
const shadowQualityFields = [bool("enabled", shadows.enabled), number("distance", shadows.distance),
  number("mapSize", shadows.mapSize), number("firstCascadeScale", shadows.firstCascadeScale), number("cascades", shadows.cascades),
  choice("filterQuality", "ShadowFilterQuality", shadows.filterQuality), choice("localLightMode", "LightBudgetMode", shadows.localLightMode),
  number("maxLocalLights", shadows.maxLocalLights), number("localMapSize", shadows.localMapSize),
  choice("screenShadows", "ScreenShadowsQuality", shadows.screenShadows), bool("reflections", shadows.reflections)];
/** The project's shadow fields (`SHADOW_PROJECT_FIELDS`), defaulting to the project defaults. */
const shadowAppearanceFields = [choice("filter", "ShadowFilter", shadows.filter), number("softness", shadows.softness),
  bool("autoBias", shadows.autoBias), number("depthBias", shadows.depthBias), number("normalBias", shadows.normalBias),
  number("fadeFraction", shadows.fadeFraction)];
/** Stable built-in types use the same property keys as runtime readback. */
export const SCALABILITY_STRUCTS: EngineStructDefinition[] = [
  define("ScalabilityResult", [number("revision", 0), choice("status", "ScalabilityStatus", "rebuildPending"), field("message", "string", "")]),
  define("ResolutionQuality", [number("scale", medium.resolution.scale), number("pixelArtSamples", medium.resolution.pixelArtSamples)]),
  define("TextureQuality", [number("lodBias", medium.textures.lodBias), number("anisotropy", medium.textures.anisotropy),
    number("byteBudget", medium.textures.byteBudget)]),
  define("MaterialQuality", [choice("qualitySwitch", "ScalabilityPreset", medium.materials.qualitySwitch)]),
  define("GeometryQuality", [bool("autoLod", medium.geometry.autoLod), number("lodDistanceScale", medium.geometry.lodDistanceScale),
    choice("mirrorReflections", "MirrorReflects", medium.geometry.mirrorReflections)]),
  // Defaults equal the Medium tier; normalization rounds integer fields and snaps FFT Size.
  define("WaterQuality", [choice("shadingDetail", "WaterShadingDetail", medium.water.shadingDetail), number("meshDensity", medium.water.meshDensity),
    number("contactResolution", medium.water.contactResolution), bool("refraction", medium.water.refraction),
    number("refractionScale", medium.water.refractionScale), choice("reflections", "WaterReflectionMode", medium.water.reflections),
    number("reflectionSteps", medium.water.reflectionSteps), number("planarScale", medium.water.planarScale),
    number("fftSize", medium.water.fftSize), number("fftCascades", medium.water.fftCascades)]),
  define("PostProcessingQuality", [number("resolutionScale", medium.postprocessing.resolutionScale),
    choice("antiAliasingQuality", "AntiAliasingQuality", medium.postprocessing.antiAliasingQuality)]),
  define("LightingQuality", [choice("localLightMode", "LightBudgetMode", medium.lighting.localLightMode), number("maxLocalLights", medium.lighting.maxLocalLights),
    bool("emissiveLight", medium.lighting.emissiveLight)]),
  // A device's Shadows (Scalability); the project's shadow fields are Shadow Appearance.
  define("ShadowQuality", shadowQualityFields),
  define("ShadowAppearance", shadowAppearanceFields),
  // Readback: what a session's shadows resolve to, both parts.
  define("ShadowSettings", [...shadowQualityFields, ...shadowAppearanceFields]),
  define("AntiAliasingSettings", [choice("method", "AntiAliasingMethod", DEFAULT_ANTI_ALIASING_METHOD)]),
  define("CelShading", [number("shadowBands", 3), number("shadowThreshold", 0.5), number("shadowStrength", 0.65), bool("specularEnabled", true),
    number("specularStrength", 0.2), number("specularSize", 0.2), number("lightColorInfluence", 1), choice("lightMixing", "CelLightMixing", "strongest"),
    bool("outlinesEnabled", true), field("outlineColor", "color", { x: 0.03, y: 0.03, z: 0.03, w: 1 }), number("outlineWidth", cel.outlineWidth),
    bool("outlineDistanceFadeEnabled", false), number("outlineFadeStart", cel.outlineFadeStart), number("outlineFadeEnd", cel.outlineFadeEnd)]),
  define("PixelArt", [bool("enabled", pixelArt.enabled), choice("style", "PixelArtStyle", pixelArt.style), number("height", pixelArt.height), bool("outlinesEnabled", pixelArt.outlinesEnabled),
    field("outlineColor", "color", { x: 0.03, y: 0.03, z: 0.03, w: 1 }), number("outlineWidth", pixelArt.outlineWidth),
    number("outlineSurfaceTint", pixelArt.outlineSurfaceTint), bool("outlineDistanceFadeEnabled", pixelArt.outlineDistanceFadeEnabled),
    number("outlineFadeStart", pixelArt.outlineFadeStart), number("outlineFadeEnd", pixelArt.outlineFadeEnd)]),
  define("EnvironmentLighting", [bool("enabled", true), number("intensity", 1), number("rotationYDegrees", 0), number("celStrength", 0)]),
  define("BloomSettings", [bool("enabled", false), number("threshold", 0.9), number("weight", 0.15), number("kernel", 64), number("scale", 0.5)]),
  define("VignetteSettings", [bool("enabled", false), number("weight", 1.5)]),
  define("ColorPipelineSettings", [choice("mode", "ColorPipeline", "displaySpace")]),
  define("RenderEffects", [structure("colorPipeline", "ColorPipelineSettings"), choice("toneMapping", "ToneMapping", "none"), number("exposure", 1),
    number("contrast", 1), structure("vignette", "VignetteSettings"), structure("bloom", "BloomSettings")]),
  define("RenderingQuality", [structure("resolution", "ResolutionQuality"), structure("textures", "TextureQuality"),
    structure("materials", "MaterialQuality"), structure("geometry", "GeometryQuality"), structure("water", "WaterQuality"), structure("lighting", "LightingQuality"),
    structure("postprocessing", "PostProcessingQuality")]),
  define("WaterSettings", [choice("style", "WaterStyle", DEFAULT_WATER_STYLE), bool("styleWaves", true), number("blendDistance", DEFAULT_WATER_BLEND_DISTANCE)]),
  define("RenderSettings", [choice("mode", "RenderMode", "pbr"),
    structure("quality", "RenderingQuality"), structure("shadows", "ShadowSettings"), structure("cel", "CelShading"), structure("pixelArt", "PixelArt"), structure("effects", "RenderEffects"),
    structure("environmentLighting", "EnvironmentLighting"), structure("antiAliasing", "AntiAliasingSettings"), structure("water", "WaterSettings"),
    bool("occlusionCulling", DEFAULT_RENDER_PROJECT_SETTINGS.occlusionCulling !== false),
    bool("customResolution", false), number("width", 1920), number("height", 1080), bool("blackBars", false)]),
  define("RuntimeRenderingSettings", [structure("render", "RenderSettings"), number("frameCap", 60)]),
  define("ScalabilitySnapshot", [structure("requested", "RuntimeRenderingSettings"), structure("effective", "RuntimeRenderingSettings"),
    structure("result", "ScalabilityResult"), number("appliedRevision", -1)]),
];
