import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeRenderProjectSettings } from "./project";
import { QUALITY_GROUPS, QUALITY_LEVELS, qualityGroupLabel, qualityPresetPatch, qualitySettingPatch, resolveRenderingQuality, RENDER_QUALITY_PROFILES } from "./render-quality";
import { SHADOW_PROFILES } from "./shadows";
import {
  applyScalabilityPatch,
  defaultScalabilitySettings,
  exportScalabilityGroups,
  normalizeExportScalability,
  normalizeRenderSettings,
  normalizeScalabilitySettings,
  packagedScalability,
  resolveRenderSettings,
  storedExportScalability,
  storedScalabilitySettings,
  withExportGroups,
  withoutExportGroups,
} from "./scalability-settings";

const labels = (settings: Parameters<typeof resolveRenderingQuality>[0]) => {
  const effective = resolveRenderingQuality(settings);
  return QUALITY_GROUPS.map((group) => qualityGroupLabel(effective, group));
};

afterEach(() => vi.unstubAllGlobals());

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const DEVICES: [name: string, userAgent: string, maxTouchPoints: number][] = [
  ["iPhone app", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", 5],
  ["iPhone Safari", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", 5],
  ["iPod", "Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", 5],
  ["Android phone", "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", 5],
  ["Android phone app", "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0 Mobile Safari/537.36", 5],
  ["Android tablet", "Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", 5],
  ["iPad, which reports a Mac", `${MAC} Version/26.0 Safari/605.1.15`, 5],
  ["iPad that names itself", "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", 5],
  ["Mac", `${MAC} Version/26.0 Safari/605.1.15`, 0],
  ["Windows computer with a touch screen", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", 10],
  ["device without a user agent", "", 0],
];

describe("device Scalability settings", () => {
  it.each(DEVICES)("starts at Medium in every group and keeps a stored level: %s", (_name, userAgent, maxTouchPoints) => {
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
    expect(labels(defaultScalabilitySettings())).toEqual(QUALITY_GROUPS.map(() => "medium"));
    expect(labels(normalizeScalabilitySettings(undefined))).toEqual(QUALITY_GROUPS.map(() => "medium"));
    for (const level of QUALITY_LEVELS) {
      const stored = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch(level));
      expect(normalizeScalabilitySettings(JSON.parse(JSON.stringify(stored))), level).toEqual(stored);
    }
  });

  it("defaults to Medium in every group, Shadows included", () => {
    for (const value of [undefined, null, {}, [], "high", 3]) {
      const settings = normalizeScalabilitySettings(value);
      expect(labels(settings), String(value)).toEqual(QUALITY_GROUPS.map(() => "medium"));
      expect(settings.shadows).toMatchObject({ ...SHADOW_PROFILES.medium, preset: "medium" });
      expect(settings.quality.postprocessing).toMatchObject(RENDER_QUALITY_PROFILES.medium.postprocessing);
    }
    expect(defaultScalabilitySettings()).toEqual(applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("medium")));
  });

  it("hands out a fresh default each time, so an edit never reaches the next reader", () => {
    const first = defaultScalabilitySettings();
    first.quality.resolution.scale = 0.5;
    first.shadows.enabled = false;
    expect(defaultScalabilitySettings().quality.resolution.scale).toBe(RENDER_QUALITY_PROFILES.medium.resolution.scale);
    expect(defaultScalabilitySettings().shadows.enabled).toBe(true);
  });

  it("keeps saved groups and fills only the missing ones from Medium", () => {
    const low = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low", "textures"));
    const { textures } = low.quality;
    const saved = normalizeScalabilitySettings(JSON.parse(JSON.stringify({ quality: { textures } })));
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "textures")).toBe("low");
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "geometry")).toBe("medium");
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "shadows")).toBe("medium");
    const custom = normalizeScalabilitySettings({ shadows: { profile: "high", distance: 321 } });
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
      quality: { geometry: { profile: "ultra", preset: "ultra" }, postprocessing: { profile: "medium", preset: "custom", resolutionScale: 0.5 } },
      shadows: { profile: "medium", preset: "custom", localLightMode: "auto", maxLocalLights: 7 },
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
    const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("high"));
    const composite = resolveRenderSettings(normalizeRenderProjectSettings({ blackBars: true }), device);
    expect(normalizeRenderSettings(JSON.parse(JSON.stringify(composite)))).toEqual(composite);
    const bare = normalizeRenderSettings({ mode: "cel", unknown: 1 });
    expect(bare).not.toHaveProperty("unknown");
    expect(bare.mode).toBe("cel");
    expect(labels(bare)).toEqual(QUALITY_GROUPS.map(() => "medium"));
  });
});

describe("the project's packaged Scalability", () => {
  const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
  const high = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("high"));

  it("has no group of its own until the project sets one, and never an empty set", () => {
    for (const value of [undefined, null, [], "high", true, {}, { quality: {} }, { quality: { water: "high", unknown: {} } }]) {
      expect(normalizeExportScalability(value), JSON.stringify(value)).toBeNull();
    }
    expect(exportScalabilityGroups(null)).toEqual([]);
  });

  it("holds whole groups: one edited group is the project's, the rest follow the packaging device", () => {
    const own = withExportGroups(null, applyScalabilityPatch(device, qualitySettingPatch("water", { meshDensity: 0.7 })), ["water"])!;
    expect(own).toEqual({ quality: { water: { ...device.quality.water, preset: "custom", meshDensity: 0.7 } } });
    expect(exportScalabilityGroups(own)).toEqual(["water"]);
    // Another device packages its own values, but for Water, which keeps its unedited neighbours too.
    expect(packagedScalability(own, high)).toEqual({ ...high, quality: { ...high.quality, water: own.quality!.water } });
    const both = withExportGroups(own, high, ["shadows"]);
    expect(exportScalabilityGroups(both)).toEqual(["shadows", "water"]);
    expect(packagedScalability(both, device)).toEqual({ quality: { ...device.quality, water: own.quality!.water }, shadows: high.shadows });
    expect(withoutExportGroups(both, ["water"])).toEqual({ shadows: high.shadows });
    expect(withoutExportGroups(both, ["water", "shadows"])).toBeNull();
    expect(withoutExportGroups(null, ["water"])).toBeNull();
  });

  it("stores a level alone, which follows its later tuning, and a Custom group with the values that differ from its level", () => {
    const own = withExportGroups(null, applyScalabilityPatch(high, qualitySettingPatch("water", { meshDensity: 0.7 })), ["textures", "shadows", "water"]);
    const stored = storedExportScalability(own)!;
    expect(stored).toEqual({
      quality: { textures: { profile: "high", preset: "high" }, water: { profile: "high", preset: "custom", meshDensity: 0.7 } },
      shadows: { profile: "high", preset: "high" },
    });
    expect(normalizeExportScalability(JSON.parse(JSON.stringify(stored)))).toEqual(own);
    expect(storedExportScalability(null)).toBeNull();
  });

  it("starts a package with the packaging device's own settings while no group is the project's, and with the project's alone once all are", () => {
    expect(packagedScalability(null, device)).toBe(device);
    expect(packagedScalability(undefined, device)).toBe(device);
    expect(packagedScalability(withExportGroups(null, high, QUALITY_GROUPS), device)).toEqual(high);
  });
});
