import { describe, expect, it } from "vitest";
import { normalizeProjectSettings } from "./project";
import { normalizeSceneSettings } from "./scene";
import { normalizeRenderingQuality, qualityPresetPatch, RenderingQualitySession } from "./render-quality";
import { applyScalabilityPatch, normalizeRenderSettings } from "./scalability-settings";
import { ScalabilitySession } from "./scalability";
import { normalizePixelArtOverrides, normalizePixelArtSettings, pixelArtGrid, resolvePixelArtSettings } from "./pixel-art";

describe("Pixel Art settings", () => {
  it("is off with no outlines until a project turns it on, and survives a save and a quality preset", () => {
    expect(normalizeProjectSettings({}).render.pixelArt).toMatchObject({ enabled: false, style: "screen", height: 240, outlinesEnabled: false, outlineWidth: 1 });
    const project = normalizeProjectSettings({ render: { pixelArt: normalizePixelArtSettings({ enabled: true, style: "world", height: 180, outlinesEnabled: true,
      outlineColor: [0.25, 0.5, 0.75], outlineWidth: 2, outlineSurfaceTint: 0.4 }) } });
    const low = applyScalabilityPatch(normalizeRenderSettings(project.render), qualityPresetPatch("low"));
    const restored = normalizeProjectSettings(JSON.parse(JSON.stringify({ ...project, render: low })));
    expect(restored.render.pixelArt).toEqual(project.render.pixelArt);
    expect(restored.render.pixelArt).toMatchObject({ enabled: true, style: "world", height: 180, outlineColor: [0.25, 0.5, 0.75], outlineWidth: 2, outlineSurfaceTint: 0.4 });
  });

  it("clamps finite values, counts height and outline width in whole pixels and lets invalid values inherit", () => {
    expect(normalizePixelArtOverrides({ height: 10, outlineWidth: 2.6, outlineSurfaceTint: 7, outlineColor: [-1, 0.5, 2] }))
      .toEqual({ height: 48, outlineWidth: 3, outlineSurfaceTint: 1, outlineColor: [0, 0.5, 1] });
    expect(normalizePixelArtOverrides({ height: 5000, outlineWidth: 9 })).toEqual({ height: 1080, outlineWidth: 4 });
    expect(normalizePixelArtOverrides({ enabled: "true", height: NaN, outlineWidth: Infinity, outlineColor: [1, 2], outlinesEnabled: 1, style: "objects" })).toEqual({});
  });

  it("layers a Scene's fields over the project's one by one", () => {
    const scene = normalizeSceneSettings({ pixelArt: { height: 120, outlinesEnabled: true, mystery: 3 } });
    expect(scene.pixelArt).toEqual({ height: 120, outlinesEnabled: true });
    const project = normalizePixelArtSettings({ enabled: true, height: 300, outlineWidth: 3 });
    expect(resolvePixelArtSettings(project, scene.pixelArt)).toMatchObject({ enabled: true, height: 120, outlinesEnabled: true, outlineWidth: 3 });
    expect(resolvePixelArtSettings(project, normalizeSceneSettings({ pixelArt: { style: "world" } }).pixelArt)).toMatchObject({ style: "world", height: 300 });
    delete scene.pixelArt!.height;
    expect(resolvePixelArtSettings({ ...project, height: 200 }, scene.pixelArt).height).toBe(200);
  });

  it("keeps the fade's end past its start after inheritance", () => {
    const overrides = normalizePixelArtOverrides({ outlineFadeEnd: 10 });
    expect(resolvePixelArtSettings({ outlineFadeStart: 20 }, overrides)).toMatchObject({ outlineFadeStart: 20, outlineFadeEnd: 20.01 });
    expect(overrides).toEqual({ outlineFadeEnd: 10 });
    expect(resolvePixelArtSettings({ outlineFadeStart: 5 }, overrides)).toMatchObject({ outlineFadeStart: 5, outlineFadeEnd: 10 });
  });

  it("is a session's to change at runtime, over the Scene's fields", () => {
    const session = new ScalabilitySession(normalizeRenderSettings({ pixelArt: normalizePixelArtSettings({ height: 300 }) }), undefined, { pixelArt: { height: 200 } });
    expect(session.requested.render.pixelArt).toMatchObject({ enabled: false, height: 200 });
    expect(session.request({ kind: "patch", render: { pixelArt: { enabled: true, outlineWidth: 2 } } }).status).toBe("rebuildPending");
    expect(session.requested.render.pixelArt).toMatchObject({ enabled: true, height: 200, outlineWidth: 2 });
    // The session's own fields stay when the Scene changes; the ones it never set follow the new Scene.
    session.setScene({ pixelArt: { height: 150, outlineWidth: 4 } });
    expect(session.requested.render.pixelArt).toMatchObject({ enabled: true, height: 150, outlineWidth: 2 });
    expect(session.request({ kind: "patch", render: { pixelArt: { height: "tall" } } } as never).status).toBe("failed");
  });
});

describe("Pixel Art Samples", () => {
  it("follows the device's Resolution level, and a console command sets it within its range", () => {
    expect(normalizeRenderingQuality({ resolution: { profile: "low" } }).resolution.pixelArtSamples).toBe(2);
    expect(normalizeRenderingQuality({}).resolution.pixelArtSamples).toBe(3);
    expect(normalizeRenderingQuality({ resolution: { profile: "ultra" } }).resolution.pixelArtSamples).toBe(4);
    expect(normalizeRenderingQuality({ resolution: { pixelArtSamples: 9 } }).resolution.pixelArtSamples).toBe(4);
    const session = new RenderingQualitySession({ quality: normalizeRenderingQuality({}) });
    expect(session.execute("resolution", "pixelArtSamples", "4").success).toBe(true);
    expect(session.effective().resolution).toMatchObject({ pixelArtSamples: 4, preset: "custom" });
    expect(session.execute("resolution", "pixelArtSamples", "5").success).toBe(false);
    expect(session.execute("resolution", "pixelArtSamples", "2.5").success).toBe(false);
    expect(session.effective().resolution.pixelArtSamples).toBe(4);
  });
});

describe("the Pixel Art grid", () => {
  it("makes a game pixel the whole number of output pixels that brings the picture nearest the height asked for", () => {
    // 1080 / 240 = 4.5 rounds to 5: 216 rows, each exactly 5 output pixels.
    expect(pixelArtGrid({ width: 1920, height: 1080 }, 240, 4)).toEqual({ pixel: 5, width: 384, height: 216, samples: 4 });
    expect(pixelArtGrid({ width: 2560, height: 1440 }, 240, 4)).toEqual({ pixel: 6, width: 427, height: 240, samples: 4 });
    // Never under one output pixel: a picture asked taller than the output is the output.
    expect(pixelArtGrid({ width: 320, height: 180 }, 240, 2)).toEqual({ pixel: 1, width: 320, height: 180, samples: 2 });
  });

  it("covers an output its pixel does not divide: the last column and row show in part", () => {
    const grid = pixelArtGrid({ width: 2360, height: 1640 }, 240, 3);
    expect(grid).toEqual({ pixel: 7, width: 338, height: 235, samples: 3 });
    expect(grid.width * grid.pixel).toBeGreaterThanOrEqual(2360);
    expect((grid.width - 1) * grid.pixel).toBeLessThan(2360);
    expect(grid.height * grid.pixel).toBeGreaterThanOrEqual(1640);
    expect((grid.height - 1) * grid.pixel).toBeLessThan(1640);
  });

  it("draws no more than the same view without Pixel Art, down to two samples a side", () => {
    // 338 x 235 game pixels: four a side would be 1352 x 940, more than the 1180 x 820 the view draws without the mode.
    expect(pixelArtGrid({ width: 2360, height: 1640 }, 240, 4, { width: 1180, height: 820 }).samples).toBe(3);
    expect(pixelArtGrid({ width: 2360, height: 1640 }, 240, 4, { width: 885, height: 615 }).samples).toBe(2);
    // Two a side is the fewest a vote can use, also where that draws more than the view did.
    expect(pixelArtGrid({ width: 320, height: 180 }, 240, 4, { width: 320, height: 180 }).samples).toBe(2);
    // A budget with room leaves what the device asked for.
    expect(pixelArtGrid({ width: 2560, height: 1440 }, 240, 3, { width: 2560, height: 1440 }).samples).toBe(3);
  });
});
