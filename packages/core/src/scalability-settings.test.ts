import { describe, expect, it } from "vitest";
import { normalizeRenderProjectSettings } from "./project";
import { QUALITY_GROUPS, qualityGroupLabel, qualityPresetPatch, resolveRenderingQuality, RENDER_QUALITY_PROFILES } from "./render-quality";
import { SHADOW_PROFILES } from "./shadows";
import {
  applyScalabilityPatch,
  defaultScalabilitySettings,
  normalizeRenderSettings,
  normalizeScalabilitySettings,
  resolveRenderSettings,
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

  it("builds what renders from the project's authored settings and the device's Scalability", () => {
    const project = normalizeRenderProjectSettings({ mode: "cel", width: 640, height: 360, customResolution: true });
    const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
    const render = resolveRenderSettings(project, device);
    expect(render).toMatchObject({ mode: "cel", width: 640, height: 360, customResolution: true });
    expect(render.quality).toBe(device.quality);
    expect(render.shadows).toBe(device.shadows);
    expect(labels(render)).toEqual(QUALITY_GROUPS.map(() => "low"));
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
