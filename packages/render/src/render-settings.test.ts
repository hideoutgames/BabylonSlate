import { afterEach, expect, it } from "vitest";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  GPU_DEBUG_PARTS, DEFAULT_RENDER_EFFECTS, normalizeCelShadingSettings, normalizeRenderingQuality, qualityPresetPatch, qualitySettingPatch, RENDER_QUALITY_PROFILES, normalizeRenderSettings, ScalabilitySession, type QualityLevel,
} from "@haptic/core";
import {
  applyMaterialTextureAnisotropy, followSceneRenderSettings, sceneEffectsQualityLimits, gpuDebugFingerprint, gpuDebugOff, setSceneGpuDebug, sceneRenderingSettings, sceneWaterQuality, setSceneEffectsEnabled,
  allowSceneScreenShadows, sceneMultisampleCount, sceneWaterQualityDeviceClamp, sceneWaterQualityRevision, sceneWaterStyling, updateSceneRenderingSettings, pinFullRenderQuality,
  resolveSceneRenderingQuality, setSceneReflectiveMaterials,
} from "./render-settings";
import { requestSceneAntiAliasingMode } from "./test-support/anti-aliasing-mode";
import { onSceneReadinessDirty } from "./scene-readiness-signal";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });
function fixture() {
  const engine = new NullEngine();
  engines.push(engine);
  engine.getCaps().maxAnisotropy = 16;
  return new Scene(engine);
}

it("draws a Scene given no quality at full resolution, and one given a tier at that tier's scale", () => {
  // An editor view or asset preview without the project's settings has no tier: not the default tier's 0.85.
  const scene = fixture();
  expect(resolveSceneRenderingQuality(scene).resolution.scale).toBe(1);
  updateSceneRenderingSettings(scene, { mode: "pbr" });
  expect(resolveSceneRenderingQuality(scene).resolution.scale).toBe(1);
  sceneRenderingSettings(scene).localQualityOverrides = { resolution: { scale: 0.5 } };
  expect(resolveSceneRenderingQuality(scene).resolution.scale).toBe(0.5);
  sceneRenderingSettings(scene).localQualityOverrides = {};
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality(qualityPresetPatch("low")) });
  expect(resolveSceneRenderingQuality(scene).resolution.scale).toBe(0.75);
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality(undefined) });
  expect(resolveSceneRenderingQuality(scene).resolution.scale).toBe(0.85);
});

it("renders the same CEL fade range as session readback after a runtime override lowers an inherited start", () => {
  const scene = fixture();
  // Past the project's 100 m default end, so the inherited end follows the start.
  const session = new ScalabilitySession(normalizeRenderSettings({ mode: "cel" }), 60, { celShading: { outlineFadeStart: 20_000 } });
  updateSceneRenderingSettings(scene, { mode: "cel" }, { outlineFadeStart: 20_000 });
  expect(sceneRenderingSettings(scene).cel.outlineFadeEnd).toBe(20_000.01);
  session.request({ kind: "patch", render: { cel: { outlineFadeStart: 2_500 } } });
  sceneRenderingSettings(scene).runtimeOverrides = session.overrides;
  updateSceneRenderingSettings(scene);
  expect(sceneRenderingSettings(scene).cel).toEqual(session.requested.render.cel);
  expect(sceneRenderingSettings(scene).cel.outlineFadeEnd).toBe(10_000);
});

it("changes authored texture quality without broadening an existing shadow map's sampling", () => {
  const scene = fixture();
  const texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  const light = new DirectionalLight("sun", Vector3.Down(), scene);
  const shadow = new ShadowGenerator(256, light).getShadowMap()!;
  const apply = (anisotropy: number) => {
    const quality = normalizeRenderingQuality(qualityPresetPatch("low"));
    quality.textures.anisotropy = anisotropy;
    updateSceneRenderingSettings(scene, { quality });
  };
  apply(8);
  expect(texture.anisotropicFilteringLevel).toBe(8);
  expect(shadow.anisotropicFilteringLevel).toBe(1);
  apply(2);
  expect(texture.anisotropicFilteringLevel).toBe(2);
  expect(shadow.anisotropicFilteringLevel).toBe(1);
});

it("preserves render-target sampling even during the synchronous texture-added notification", () => {
  const scene = fixture();
  let targetObserved = false;
  scene.onNewTextureAddedObservable.add((texture) => {
    if (texture instanceof RenderTargetTexture) {
      targetObserved = true;
      // A renderer owns this value even before isRenderTarget is initialized.
      texture.anisotropicFilteringLevel = 1;
    }
    applyMaterialTextureAnisotropy(texture, 8);
  });
  const target = new RenderTargetTexture("owned target", 16, scene);
  expect(targetObserved).toBe(true);
  expect(target.anisotropicFilteringLevel).toBe(1);
  const texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  applyMaterialTextureAnisotropy(texture, 8);
  expect(texture.anisotropicFilteringLevel).toBe(8);
});

const tier = (level: QualityLevel) => ({ quality: normalizeRenderingQuality(qualityPresetPatch(level)) });
const waterValues = (level: QualityLevel) => {
  const { profile: _profile, preset: _preset, ...values } = RENDER_QUALITY_PROFILES[level].water;
  void _profile;
  void _preset;
  return values;
};
function readinessInvalidations(scene: Scene) {
  const count = { value: 0 };
  onSceneReadinessDirty(scene, () => { count.value += 1; });
  return count;
}

it("keeps the cached water quality and its revision until a resolved value actually changes", () => {
  const scene = fixture();
  const dirty = readinessInvalidations(scene);
  const initial = sceneWaterQuality(scene);
  const revision = sceneWaterQualityRevision(scene);
  expect(initial).toEqual(waterValues("medium"));
  // Same values with other provenance, and unrelated settings changes, are not water changes.
  updateSceneRenderingSettings(scene, tier("medium"));
  updateSceneRenderingSettings(scene, { ...tier("medium"), mode: "cel" });
  sceneRenderingSettings(scene).qualityOverrides = qualitySettingPatch("water", { meshDensity: waterValues("medium").meshDensity });
  updateSceneRenderingSettings(scene);
  expect(sceneWaterQuality(scene)).toBe(initial);
  expect(sceneWaterQualityRevision(scene)).toBe(revision);
  expect(dirty.value).toBe(0);

  sceneRenderingSettings(scene).localQualityOverrides = { water: { refraction: false, fftSize: 256 } };
  sceneRenderingSettings(scene).qualityOverrides = { water: { fftSize: 64 } };
  updateSceneRenderingSettings(scene);
  expect(sceneWaterQuality(scene)).toMatchObject({ refraction: false, fftSize: 64 });
  expect(sceneWaterQualityRevision(scene)).not.toBe(revision);
  expect(dirty.value).toBe(1);
  const changed = sceneWaterQualityRevision(scene);
  updateSceneRenderingSettings(scene);
  expect(sceneWaterQualityRevision(scene)).toBe(changed);
  expect(dirty.value).toBe(1);
});

it("prepares nothing again for a Water Style, whose surfaces take it as they next update", () => {
  const scene = fixture();
  updateSceneRenderingSettings(scene, tier("ultra"));
  const revision = sceneWaterQualityRevision(scene), dirty = readinessInvalidations(scene);
  for (const style of ["storm", "sunny"] as const) {
    updateSceneRenderingSettings(scene, undefined, undefined, undefined, undefined, undefined, undefined, { style });
    expect(sceneWaterStyling(scene)).toMatchObject({ style, styleWaves: true });
  }
  expect([sceneWaterQualityRevision(scene), dirty.value]).toEqual([revision, 0]);
});

it("resolves a followed Scene's water quality, as SceneLayers do through the world view", () => {
  const world = fixture();
  const layer = new Scene(world.getEngine());
  updateSceneRenderingSettings(world, tier("low"));
  const dirty = readinessInvalidations(layer);
  expect(sceneWaterQuality(layer)).toEqual(waterValues("medium"));
  followSceneRenderSettings(layer, world);
  expect(sceneWaterQuality(layer)).toEqual(waterValues("low"));
  expect(dirty.value).toBe(1);
  updateSceneRenderingSettings(world, tier("ultra"));
  expect(sceneWaterQuality(layer)).toEqual(waterValues("ultra"));
  expect(sceneWaterQualityRevision(layer)).toBe(sceneWaterQualityRevision(world));
  expect(dirty.value).toBe(2);
  layer.dispose();
  updateSceneRenderingSettings(world, tier("high"));
  expect(dirty.value).toBe(2);
});

it("keeps a full-quality Scene (a SceneLayer) at the device's highest texture and model quality whatever the world's tier", () => {
  const world = fixture();
  world.getEngine().getCaps().maxAnisotropy = 8;
  const layer = new Scene(world.getEngine());
  const early = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, layer);
  updateSceneRenderingSettings(world, tier("low"));
  followSceneRenderSettings(layer, world);
  pinFullRenderQuality(layer);
  const late = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, layer);
  updateSceneRenderingSettings(world, tier("ultra"));
  updateSceneRenderingSettings(world, tier("low"));
  expect(sceneRenderingSettings(world)).toMatchObject({ textureAnisotropy: 4, autoLod: true });
  expect(sceneRenderingSettings(layer)).toMatchObject({ textureAnisotropy: 8, textureLodBias: 0, autoLod: false });
  expect([early.anisotropicFilteringLevel, late.anisotropicFilteringLevel]).toEqual([8, 8]);
  // Water stays the followed project's.
  expect(sceneWaterQuality(layer)).toEqual(waterValues("low"));
  // A pinned Scene that receives settings itself (a Scene Layer's editor tab) keeps full quality through them.
  updateSceneRenderingSettings(layer, tier("low"));
  expect(sceneRenderingSettings(layer)).toMatchObject({ textureAnisotropy: 8, textureLodBias: 0, autoLod: false });
  expect(late.anisotropicFilteringLevel).toBe(8);
});

it("reports device-clamped water features while keeping the requested quality", () => {
  const scene = fixture();
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { reflections: "screenSpace" } }) });
  const caps = scene.getEngine().getCaps();
  caps.textureFloatRender = false;
  caps.textureHalfFloatRender = false;
  const clamped = sceneWaterQualityDeviceClamp(scene);
  expect(clamped.quality).toMatchObject({ refraction: false, reflections: "sky" });
  expect(clamped.spectrum).toBe(false);
  expect(clamped.limits).toHaveLength(3);
  expect(sceneWaterQuality(scene)).toMatchObject({ refraction: true, reflections: "screenSpace" });

  // Planar stays for flat water, but its Screen Space fallback has no scene copy to march.
  const planar = fixture();
  Object.assign(planar.getEngine().getCaps(), { textureFloatRender: true, textureHalfFloatRender: false });
  updateSceneRenderingSettings(planar, tier("ultra"));
  const planarClamp = sceneWaterQualityDeviceClamp(planar);
  expect(planarClamp.quality).toMatchObject({ reflections: "planar", refraction: false });
  expect(planarClamp.spectrum).toBe(true);
  expect(planarClamp.screenSpaceFallback).toBe(false);
  expect(planarClamp.limits).toEqual([expect.stringContaining("Water Refraction"), expect.stringContaining("Planar")]);
  // Scene Linear mirrors into a half-float target too: no planar pass can run, so readback reports Sky Only, and
  // the clamp follows the configured colour pipeline without a Water quality change.
  const sceneLinear = { ...tier("ultra"), effects: { ...DEFAULT_RENDER_EFFECTS, colorPipeline: { mode: "sceneLinear" as const } } };
  updateSceneRenderingSettings(planar, sceneLinear);
  expect(planar.imageProcessingConfiguration.applyByPostProcess).toBe(true);
  const linearClamp = sceneWaterQualityDeviceClamp(planar);
  expect(linearClamp).not.toBe(planarClamp);
  expect(linearClamp.quality.reflections).toBe("sky");
  expect(linearClamp.screenSpaceFallback).toBe(false);
  expect(linearClamp.limits).toEqual([expect.stringContaining("Water Refraction"), expect.stringContaining("Scene Linear")]);
  // A colour capture lowers the live flag only while it draws (water's readiness checks run inside): the clamp is
  // neither rebuilt nor changed, so nothing recompiles twice per frame.
  planar.imageProcessingConfiguration._applyByPostProcess = false;
  expect(sceneWaterQualityDeviceClamp(planar)).toBe(linearClamp);
  planar.imageProcessingConfiguration._applyByPostProcess = true;
  expect(sceneWaterQualityDeviceClamp(planar)).toBe(linearClamp);
  updateSceneRenderingSettings(planar, tier("ultra"));
  expect(sceneWaterQualityDeviceClamp(planar).quality.reflections).toBe("planar");

  const capable = fixture();
  Object.assign(capable.getEngine().getCaps(), { textureFloatRender: true, textureHalfFloatRender: true });
  updateSceneRenderingSettings(capable, tier("ultra"));
  const capableClamp = sceneWaterQualityDeviceClamp(capable);
  expect(capableClamp).toEqual({ quality: sceneWaterQuality(capable), screenSpaceFallback: true, spectrum: true, limits: [] });
  // With half-float targets the colour pipeline cannot change what runs, so switching it keeps the same clamp.
  updateSceneRenderingSettings(capable, sceneLinear);
  expect(sceneWaterQualityDeviceClamp(capable)).toBe(capableClamp);
});

it("replans screen-space effects when the session quality tier changes and reports what it skips", () => {
  const scene = fixture();
  updateSceneRenderingSettings(scene, { effects: {
    ...DEFAULT_RENDER_EFFECTS,
    ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true },
    reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true },
  } });
  setSceneReflectiveMaterials(scene);
  const state = sceneRenderingSettings(scene);
  expect(state.effectsPlan).toMatchObject({ ambientOcclusion: { enabled: true }, reflections: { enabled: true } });
  expect(sceneEffectsQualityLimits(scene)).toEqual([]);
  const medium = state.effectsKey;
  state.qualityOverrides = qualitySettingPatch("postprocessing", { reflections: false });
  updateSceneRenderingSettings(scene);
  expect(state.effectsPlan).toMatchObject({ ambientOcclusion: { enabled: true }, reflections: null });
  expect(state.effectsKey).not.toBe(medium);
  expect(sceneEffectsQualityLimits(scene)).toEqual(["post-processing quality skips reflections"]);
  state.qualityOverrides = qualityPresetPatch("low");
  updateSceneRenderingSettings(scene);
  expect(state.effectsPlan).toBeNull();
  expect(sceneEffectsQualityLimits(scene)).toEqual(["post-processing quality skips ambient occlusion, reflections"]);
});

it("replans for the first Material that may reflect only where the project and the tier have reflections on", () => {
  const scene = fixture();
  const state = sceneRenderingSettings(scene);
  updateSceneRenderingSettings(scene, {});
  const reflections = { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true };
  // Off in the project: a metal loading changes no key, so no view is prepared again.
  const off = state.effectsKey;
  setSceneReflectiveMaterials(scene);
  expect(state.effectsKey).toBe(off);
  // Off in the tier (Low): the same.
  const low = fixture();
  sceneRenderingSettings(low).qualityOverrides = qualityPresetPatch("low");
  updateSceneRenderingSettings(low, { effects: { ...DEFAULT_RENDER_EFFECTS, reflections } });
  const lowKey = sceneRenderingSettings(low).effectsKey;
  setSceneReflectiveMaterials(low);
  expect(sceneRenderingSettings(low).effectsKey).toBe(lowKey);
  // On in both.
  const on = fixture();
  updateSceneRenderingSettings(on, { effects: { ...DEFAULT_RENDER_EFFECTS, reflections } });
  expect(sceneRenderingSettings(on).effectsPlan).toBeNull();
  const none = sceneRenderingSettings(on).effectsKey;
  setSceneReflectiveMaterials(on);
  expect(sceneRenderingSettings(on).effectsPlan).toMatchObject({ reflections: { enabled: true } });
  expect(sceneRenderingSettings(on).effectsKey).not.toBe(none);
});

it("prepares a view again for a gpudebug part of its graph, for no other, and returns to the default key", () => {
  const scene = fixture();
  const state = sceneRenderingSettings(scene);
  updateSceneRenderingSettings(scene, { effects: { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } } });
  const { effectsKey, comparisons } = state;
  expect([gpuDebugFingerprint(scene), state.effectsPlan]).toEqual(["none", null]);
  const keys = GPU_DEBUG_PARTS.map((part) => {
    expect([setSceneGpuDebug(scene, part, false), setSceneGpuDebug(scene, part, false), gpuDebugOff(scene, part)]).toEqual([true, false, true]);
    expect(gpuDebugFingerprint(scene)).toBe(part);
    const off = { key: state.effectsKey, reflections: state.effectsPlan?.reflections != null };
    expect(setSceneGpuDebug(scene, part, true)).toBe(true);
    // The same key and the same empty set as before any switch.
    expect([part, state.effectsKey, state.effectsPlan, state.comparisons === comparisons]).toEqual([part, effectsKey, null, true]);
    return [part, off] as const;
  });
  const changed = keys.filter(([, off]) => off.key !== effectsKey).map(([part]) => part);
  expect(changed).toEqual(["leangeometry", "geometryseed", "reflectiongate", "mergedcompose", "bytedisplay", "packedbloom", "foggedbloom", "blendeddepth"]);
  expect(new Set(keys.map(([, off]) => off.key)).size).toBe(changed.length + 1);
  // Reflections are planned with no Material that shows one.
  expect(keys.filter(([, off]) => off.reflections).map(([part]) => part)).toEqual(["leangeometry", "reflectiongate"]);
  // Two at once: one key and one report whatever the order.
  setSceneGpuDebug(scene, "packedbloom", false);
  setSceneGpuDebug(scene, "leangeometry", false);
  const both = state.effectsKey;
  expect(gpuDebugFingerprint(scene)).toBe("leangeometry,packedbloom");
  setSceneGpuDebug(scene, "packedbloom", true);
  setSceneGpuDebug(scene, "packedbloom", false);
  expect(state.effectsKey).toBe(both);
});

it("plans Screen-Space Shadows only for a world view's Scene, and tells listeners once, when its device comes to draw them", () => {
  const scene = fixture();
  const state = sceneRenderingSettings(scene);
  const seen: boolean[] = [];
  state.listeners.add(() => seen.push(state.effectsPlan?.screenShadows != null));
  // Ultra shadows ask for High screen shadows; a Scene not marked as a world view's plans none.
  state.qualityOverrides = qualityPresetPatch("ultra");
  updateSceneRenderingSettings(scene);
  expect(state.effectsPlan?.screenShadows ?? null).toBeNull();
  // A device that cannot draw the depth pass plans none either, and says so.
  let supported = false;
  allowSceneScreenShadows(scene, () => supported);
  expect(state.effectsPlan?.screenShadows ?? null).toBeNull();
  expect(sceneEffectsQualityLimits(scene)).toEqual(["screen shadows: device capability"]);
  supported = true;
  updateSceneRenderingSettings(scene);
  // Enabled at any level, they add the depth pass themselves.
  expect(state.effectsPlan?.screenShadows).toBe("high");
  expect(sceneEffectsQualityLimits(scene)).toEqual([]);
  // High shadows leave them off.
  state.qualityOverrides = qualityPresetPatch("high");
  updateSceneRenderingSettings(scene);
  expect(state.effectsPlan).toBeNull();
  state.qualityOverrides = qualityPresetPatch("ultra");
  updateSceneRenderingSettings(scene);
  expect(state.effectsPlan?.screenShadows).toBe("high");
  state.qualityOverrides = qualityPresetPatch("low");
  updateSceneRenderingSettings(scene);
  // Low's Anti-Aliasing (FXAA) alone makes the world view's plan.
  expect(state.effectsPlan).toMatchObject({ screenShadows: null, fxaa: true });
  // The light block's defines follow the device's support alone: a tier that turns them on or off (off at High, on
  // at Ultra, off at Low) is no change to them, so the lit programs stay as compiled.
  expect(seen).toEqual([true]);
});

it("multisamples a world view's scene pass at the tier's Anti-Aliasing, within the device's limit, and keys the count", () => {
  const scene = fixture();
  const engine = scene.getEngine();
  engine.getCaps().maxMSAASamples = 4;
  const state = sceneRenderingSettings(scene);
  const mode = (antiAliasing: "msaa4" | "msaa2" | "fxaa" | "off") => {
    requestSceneAntiAliasingMode(scene, antiAliasing);
    updateSceneRenderingSettings(scene);
    return { samples: sceneMultisampleCount(scene), fxaa: state.effectsPlan?.fxaa ?? false, key: state.effectsKey };
  };
  // Previews, thumbnails and every other Scene stay single-sample and ignore the tier's FXAA.
  expect(mode("msaa4")).toMatchObject({ samples: 1, fxaa: false });
  expect(mode("fxaa")).toMatchObject({ samples: 1, fxaa: false });
  allowSceneScreenShadows(scene, () => false);
  const msaa4 = mode("msaa4"), msaa2 = mode("msaa2"), fxaa = mode("fxaa"), off = mode("off");
  expect([msaa4, msaa2, fxaa, off].map(({ samples, fxaa }) => ({ samples, fxaa }))).toEqual([
    { samples: 4, fxaa: false }, { samples: 2, fxaa: false }, { samples: 1, fxaa: true }, { samples: 1, fxaa: false },
  ]);
  // The count is baked into the prepared graph: every mode keys differently.
  expect(new Set([msaa4.key, msaa2.key, fxaa.key, off.key]).size).toBe(4);
  // A device limit of 2 caps 4x; one without multisampling draws single-sample.
  engine.getCaps().maxMSAASamples = 2;
  allowSceneScreenShadows(scene, () => false);
  expect(mode("msaa4").samples).toBe(2);
  engine.getCaps().maxMSAASamples = 1;
  allowSceneScreenShadows(scene, () => false);
  expect(mode("msaa4").samples).toBe(1);
});

it("plans no FSR upscale and no anti-aliasing under Upscaling Pixelated, whatever the tier, Scene or session asks", () => {
  const scene = fixture();
  scene.getEngine().getCaps().maxMSAASamples = 4;
  const state = sceneRenderingSettings(scene);
  allowSceneScreenShadows(scene, () => false);
  const fsr = { ...DEFAULT_RENDER_EFFECTS, upscaling: { enabled: true, renderScale: 0.67, sharpness: 0.2 } };
  const plan = (upscaling: "smooth" | "pixelated", antiAliasing: "msaa4" | "fxaa") => {
    requestSceneAntiAliasingMode(scene, antiAliasing);
    updateSceneRenderingSettings(scene, { effects: DEFAULT_RENDER_EFFECTS, customResolution: true, upscaling }, undefined, undefined, undefined,
      { upscaling: { enabled: true } });
    return { samples: sceneMultisampleCount(scene), fxaa: state.effectsPlan?.fxaa ?? false, upscale: state.effectsPlan?.upscale != null };
  };
  // The Scene's Post-Processing override turns FSR on over a project that leaves it off.
  expect(plan("smooth", "msaa4")).toEqual({ samples: 4, fxaa: false, upscale: true });
  expect(plan("smooth", "fxaa")).toEqual({ samples: 1, fxaa: true, upscale: true });
  expect(plan("pixelated", "msaa4")).toEqual({ samples: 1, fxaa: false, upscale: false });
  expect(plan("pixelated", "fxaa")).toEqual({ samples: 1, fxaa: false, upscale: false });
  // Pixelated needs Custom Resolution; the project's own FSR is dropped too.
  updateSceneRenderingSettings(scene, { effects: fsr, customResolution: false, upscaling: "pixelated" }, undefined, undefined, undefined, {});
  expect(state.effectsPlan?.upscale).not.toBeNull();
  updateSceneRenderingSettings(scene, { effects: fsr, customResolution: true, upscaling: "pixelated" });
  expect(state.effectsPlan?.upscale ?? null).toBeNull();
});

it("draws the project's Anti-Aliasing Method at the device's quality, and plans again when either changes", () => {
  const scene = fixture();
  scene.getEngine().getCaps().maxMSAASamples = 4;
  allowSceneScreenShadows(scene, () => false);
  const state = sceneRenderingSettings(scene);
  const draw = (method: "msaa" | "fxaa" | "off", antiAliasingQuality: "low" | "medium" | "high") => {
    updateSceneRenderingSettings(scene, { antiAliasing: { method }, quality: normalizeRenderingQuality({ postprocessing: { antiAliasingQuality } }) });
    return [sceneMultisampleCount(scene), state.effectsPlan?.fxaa ?? false];
  };
  const matrix = Object.fromEntries((["msaa", "fxaa", "off"] as const).map((method) =>
    [method, (["low", "medium", "high"] as const).map((quality) => draw(method, quality))]));
  expect(matrix).toEqual({
    msaa: [[1, true], [2, false], [4, false]],
    fxaa: [[1, true], [1, true], [1, true]],
    off: [[1, false], [1, false], [1, false]],
  });
  // A change of either input is a new prepared graph; one that draws the same is not.
  draw("msaa", "medium");
  const msaa2 = state.effectsKey;
  draw("msaa", "high");
  expect(state.effectsKey).not.toBe(msaa2);
  draw("fxaa", "high");
  const fxaa = state.effectsKey;
  draw("fxaa", "low");
  expect(state.effectsKey).toBe(fxaa);
  // The session's method (a project-owned override) wins over the project's.
  state.runtimeOverrides = { antiAliasing: { method: "msaa" } };
  draw("off", "high");
  expect(sceneMultisampleCount(scene)).toBe(4);
});

it("takes Occlusion Culling and the shadow look from the project, under a Scene's and the session's overrides", () => {
  const scene = fixture();
  const state = sceneRenderingSettings(scene);
  const project = normalizeRenderSettings({ occlusionCulling: false, shadows: { filter: "pcss", softness: 0.3, normalBias: 0.02 } });
  updateSceneRenderingSettings(scene, project, undefined, {});
  expect(state.occlusionCulling).toBe(false);
  expect(state.shadows).toMatchObject({ filter: "pcss", softness: 0.3, normalBias: 0.02 });
  // The Scene's override layers on the project's default, field by field.
  updateSceneRenderingSettings(scene, undefined, undefined, { softness: 0.6 });
  expect(state.shadows).toMatchObject({ filter: "pcss", softness: 0.6, normalBias: 0.02 });
  // The session's (Set Shadow Appearance, Set Occlusion Culling) over both; a quality tier reaches neither.
  state.runtimeOverrides = { occlusionCulling: true, shadows: { softness: 0.9, filter: "pcf" } };
  state.qualityOverrides = qualityPresetPatch("ultra");
  updateSceneRenderingSettings(scene);
  expect(state.occlusionCulling).toBe(true);
  expect(state.shadows).toMatchObject({ filter: "pcf", softness: 0.9, normalBias: 0.02, preset: "ultra" });
});

it("tells listeners of each render-mode change once, after the plan is current, and of nothing else", () => {
  const scene = fixture();
  const state = sceneRenderingSettings(scene);
  const seen: [string, boolean][] = [];
  setSceneReflectiveMaterials(scene);
  state.listeners.add((mode) => seen.push([mode, state.effectsPlan?.reflections != null]));
  const effects = { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } };
  state.qualityOverrides = qualityPresetPatch("high");
  // Entering CEL with the project's Real-Time Reflections on: one call, the plan already holding reflections.
  updateSceneRenderingSettings(scene, { mode: "cel", cel: normalizeCelShadingSettings({}), effects });
  expect(seen).toEqual([["cel", true]]);
  updateSceneRenderingSettings(scene);
  // The project effect, the quality tier and the session toggle start and stop reflections without a call.
  updateSceneRenderingSettings(scene, { mode: "cel", effects: DEFAULT_RENDER_EFFECTS });
  expect(state.effectsPlan?.reflections ?? null).toBeNull();
  updateSceneRenderingSettings(scene, { mode: "cel", effects });
  state.qualityOverrides = qualityPresetPatch("low");
  updateSceneRenderingSettings(scene);
  expect(sceneEffectsQualityLimits(scene)).toEqual(["post-processing quality skips reflections"]);
  state.qualityOverrides = qualityPresetPatch("high");
  updateSceneRenderingSettings(scene);
  setSceneEffectsEnabled(scene, false);
  setSceneEffectsEnabled(scene, true);
  expect(seen).toEqual([["cel", true]]);
  updateSceneRenderingSettings(scene, { mode: "pbr", cel: normalizeCelShadingSettings({}), effects });
  expect(seen).toEqual([["cel", true], ["pbr", true]]);
});

it("renders a Scene's Post-Processing overrides over the project effects, below the session's", () => {
  const scene = fixture();
  const project = { effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { ...DEFAULT_RENDER_EFFECTS.vignette, enabled: true } } };
  updateSceneRenderingSettings(scene, project, undefined, undefined, undefined, { bloom: { enabled: true }, vignette: { weight: 3 } });
  const state = sceneRenderingSettings(scene);
  expect(state.effects.bloom.enabled).toBe(true);
  expect(state.effects.vignette).toMatchObject({ enabled: true, weight: 3 });
  expect(state.effectsPlan?.bloom).toBeTruthy();
  state.runtimeOverrides = { effects: { bloom: { enabled: false } } };
  updateSceneRenderingSettings(scene);
  expect(state.effects.bloom.enabled).toBe(false);
  expect(state.effects.vignette.weight).toBe(3);
  // The next Scene without overrides follows the project again.
  state.runtimeOverrides = {};
  updateSceneRenderingSettings(scene, undefined, undefined, undefined, undefined, {});
  expect(state.effects).toEqual(project.effects);
});
