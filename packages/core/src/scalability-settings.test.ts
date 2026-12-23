import { describe, expect, it } from "vitest";
import { normalizeRenderProjectSettings } from "./project";
import { QUALITY_GROUPS, qualityGroupLabel, qualityPresetPatch, qualitySettingPatch, resolveRenderingQuality, RENDER_QUALITY_PROFILES } from "./render-quality";
import { SHADOW_PROFILES } from "./shadows";
import {
  applyScalabilityPatch,
  defaultScalabilitySettings,
  normalizeRenderSettings,
  normalizeScalabilitySettings,
  resolveRenderSettings,
  startingRenderSettings,
  storedScalabilitySettings,
} from "./scalability-settings";

const labels = (settings: Parameters<typeof resolveRenderingQuality>[0]) => {
  const effective = resolveRenderingQuality(settings);
  return QUALITY_GROUPS.map((group) => qualityGroupLabel(effective, group));
};

describe("device Scalability settings", () => {
  it("defaults to High in every group, Shadows included", () => {
    for (const value of [undefined, null, {}, [], "high", 3]) {
      const settings = normalizeScalabilitySettings(value);
      expect(labels(settings), String(value)).toEqual(QUALITY_GROUPS.map(() => "high"));
      expect(settings.shadows).toMatchObject({ ...SHADOW_PROFILES.high, preset: "high" });
      expect(settings.quality.postprocessing).toMatchObject(RENDER_QUALITY_PROFILES.high.postprocessing);
    }
    expect(defaultScalabilitySettings()).toEqual(applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("high")));
  });

  it("starts a phone or tablet at Medium in every group", () => {
    expect(labels(defaultScalabilitySettings(true))).toEqual(QUALITY_GROUPS.map(() => "medium"));
    expect(labels(defaultScalabilitySettings(false))).toEqual(QUALITY_GROUPS.map(() => "high"));
  });

  it("opens a game packaged at High at Medium on a tablet, but keeps lower levels and Custom groups", () => {
    const desktop = applyScalabilityPatch(defaultScalabilitySettings(false), qualityPresetPatch("low", "water"));
    const packaged = { ...desktop, quality: { ...desktop.quality, resolution: { scale: 0.6, profile: "high" as const, preset: "custom" as const } } };
    const tablet = startingRenderSettings(packaged, true);
    expect(Object.fromEntries(QUALITY_GROUPS.map((group, index) => [group, labels(tablet)[index]]))).toMatchObject({
      shadows: "medium", textures: "medium", postprocessing: "medium", water: "low", resolution: "custom",
    });
    expect(tablet.quality.resolution.scale).toBe(0.6);
    expect(startingRenderSettings(packaged, false)).toBe(packaged);
  });

  it("hands out a fresh default each time, so an edit never reaches the next reader", () => {
    const first = defaultScalabilitySettings();
    first.quality.resolution.scale = 0.5;
    first.shadows.enabled = false;
    expect(defaultScalabilitySettings().quality.resolution.scale).toBe(1);
    expect(defaultScalabilitySettings().shadows.enabled).toBe(true);
  });

  it("keeps saved groups and fills only the missing ones from High", () => {
    const low = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low", "textures"));
    const { textures } = low.quality;
    const saved = normalizeScalabilitySettings(JSON.parse(JSON.stringify({ quality: { textures } })));
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "textures")).toBe("low");
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "geometry")).toBe("high");
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "shadows")).toBe("high");
    const custom = normalizeScalabilitySettings({ shadows: { profile: "medium", distance: 321 } });
    expect(custom.shadows).toMatchObject({ distance: 321, preset: "custom" });
    const roundTrip = normalizeScalabilitySettings(JSON.parse(JSON.stringify(low)));
    expect(roundTrip).toEqual(low);
  });

  it("stores a level by its name and a Custom group by what differs from its level, and reads both back", () => {
    let settings = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra", "geometry"));
    settings = applyScalabilityPatch(settings, qualitySettingPatch("postprocessing", { resolutionScale: 0.5 }));
    // Back to Auto after a Manual count: the count alone would read as Manual.
    settings = applyScalabilityPatch(settings, qualitySettingPatch("shadows", { localLightMode: "auto", maxLocalLights: 7 }));
    const stored = storedScalabilitySettings(settings, ["geometry", "postprocessing", "shadows"]);
    expect(stored).toEqual({
      quality: { geometry: { profile: "ultra", preset: "ultra" }, postprocessing: { profile: "high", preset: "custom", resolutionScale: 0.5 } },
      shadows: { profile: "high", preset: "custom", localLightMode: "auto", maxLocalLights: 7 },
    });
    expect(normalizeScalabilitySettings(JSON.parse(JSON.stringify(stored)))).toEqual(settings);
    expect(storedScalabilitySettings(settings, [])).toEqual({});
  });

  it("builds what renders from the project's authored settings and the device's Scalability", () => {
    const project = normalizeRenderProjectSettings({ mode: "cel", width: 640, height: 360, customResolution: true });
    const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
    const render = resolveRenderSettings(project, device);
    expect(render).toMatchObject({ mode: "cel", width: 640, height: 360, customResolution: true });
    expect(render.quality).toBe(device.quality);
    expect(render.shadows).toEqual({ ...device.shadows, filter: "pcf", softness: 0.05, autoBias: true, depthBias: 0.0001, normalBias: 0.5, fadeFraction: 0.1 });
    expect(labels(render)).toEqual(QUALITY_GROUPS.map(() => "low"));
  });

  it("takes the shadow look from the project and every other shadow field from the device", () => {
    const project = normalizeRenderProjectSettings({
      shadows: { filter: "pcss", softness: 0.3, autoBias: false, depthBias: 0.002, normalBias: 0.04, fadeFraction: 0.25, distance: 9 },
    });
    expect(project.shadows).toEqual({ filter: "pcss", softness: 0.3, autoBias: false, depthBias: 0.002, normalBias: 0.04, fadeFraction: 0.25 });
    const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra"));
    const render = resolveRenderSettings(project, device);
    expect(render.shadows).toMatchObject({ ...project.shadows, distance: SHADOW_PROFILES.ultra.distance, preset: "ultra" });
    // A level applied to a whole render block leaves the project's fields.
    expect(applyScalabilityPatch(render, qualityPresetPatch("low")).shadows).toMatchObject({ ...project.shadows, preset: "low" });
    expect(labels(render)).toEqual(QUALITY_GROUPS.map(() => "ultra"));
  });

  it.each([
    ["filter", "pcss", "pcf"],
    ["softness", 0.4, 0.2],
    ["autoBias", false, true],
    ["depthBias", 0.003, 0.0007],
    ["normalBias", 0.07, 0.01],
    ["fadeFraction", 0.3, 0.05],
  ] as const)("resolves %s as the Scene's override, else the project's default", (key, projectValue, sceneValue) => {
    const render = resolveRenderSettings(normalizeRenderProjectSettings({ shadows: { [key]: projectValue } }), defaultScalabilitySettings());
    expect(resolveRenderingQuality(render).shadows[key]).toBe(projectValue);
    expect(resolveRenderingQuality(render, { [key]: sceneValue }).shadows[key]).toBe(sceneValue);
    // The device's level does not reach it.
    expect(resolveRenderingQuality(render, {}, qualityPresetPatch("low")).shadows[key]).toBe(projectValue);
  });

  it("drops the fields a device no longer owns, and keeps its level", () => {
    const saved = normalizeScalabilitySettings({
      shadows: { ...SHADOW_PROFILES.low, profile: "low", preset: "low", filter: "pcss", softness: 0.5, autoBias: false, depthBias: 0.01, normalBias: 0.2, fadeFraction: 0.3 },
      quality: {
        geometry: { ...RENDER_QUALITY_PROFILES.low.geometry, profile: "low", preset: "low", occlusionCulling: false },
        postprocessing: { ...RENDER_QUALITY_PROFILES.low.postprocessing, profile: "low", preset: "low", antiAliasing: "msaa4" },
      },
    });
    for (const key of ["filter", "softness", "autoBias", "depthBias", "normalBias", "fadeFraction"]) expect(saved.shadows).not.toHaveProperty(key);
    expect(saved.quality.geometry).not.toHaveProperty("occlusionCulling");
    expect(saved.quality.postprocessing).not.toHaveProperty("antiAliasing");
    expect(saved.shadows.preset).toBe("low");
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "geometry")).toBe("low");
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "postprocessing")).toBe("low");
    // Applying a level never writes the project's fields into a device's Shadows.
    expect(applyScalabilityPatch(saved, qualityPresetPatch("high")).shadows).not.toHaveProperty("filter");
  });

  it("normalizes the composite across a boundary, both parts", () => {
    const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("medium"));
    const composite = resolveRenderSettings(normalizeRenderProjectSettings({ blackBars: true }), device);
    expect(normalizeRenderSettings(JSON.parse(JSON.stringify(composite)))).toEqual(composite);
    const bare = normalizeRenderSettings({ mode: "cel", unknown: 1 });
    expect(bare).not.toHaveProperty("unknown");
    expect(bare.mode).toBe("cel");
    expect(labels(bare)).toEqual(QUALITY_GROUPS.map(() => "high"));
  });
});
