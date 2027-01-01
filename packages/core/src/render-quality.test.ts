import { describe, expect, it } from "vitest";
import {
  QUALITY_GROUPS,
  QUALITY_LEVELS,
  qualityGroupLabel,
  RenderingQualitySession,
  resolveRenderingQuality,
  qualityPresetPatch,
  qualitySettingPatch,
  resolveLocalLightBudget,
  normalizeRenderingQuality,
  RENDER_QUALITY_PROFILES,
  qualitySettingsFingerprint,
  resolveAntiAliasingMode,
  ANTI_ALIASING_METHODS,
  ANTI_ALIASING_QUALITIES,
  type EffectiveRenderingQuality,
  type QualityGroup,
} from "./render-quality";
import { DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderProjectSettings } from "./project";
import { applyScalabilityPatch, defaultScalabilitySettings, normalizeRenderSettings, normalizeScalabilitySettings } from "./scalability-settings";

/** The project-owned values a fingerprint reads besides the quality groups. */
const DRAWN = { antiAliasing: "msaa2", occlusionCulling: true } as const;

describe("rendering quality sessions", () => {
  it("prints a group as a table of its settings, with what a Custom one started from", () => {
    const session = new RenderingQualitySession(defaultScalabilitySettings());
    expect(session.execute("textures").output).toBe([
      "quality textures medium",
      "  lodBias     0",
      "  anisotropy  8",
      "  byteBudget  768 MiB",
    ].join("\n"));
    expect(session.execute("geometry", "lod", "off").output).toBe([
      "quality geometry custom (from medium)",
      "  autoLod            off",
      "  lodDistanceScale   1.25",
      "  mirrorReflections  everything",
    ].join("\n"));
    expect(session.execute("resolution", "low").output).toBe("quality resolution low\n  scale            0.75\n  pixelArtSamples  2");
  });

  it("prints every group under its own heading, with the values in one column", () => {
    const lines = new RenderingQualitySession(defaultScalabilitySettings()).execute().output.split("\n");
    expect(lines.filter((line) => !line.startsWith("  "))).toEqual(QUALITY_GROUPS.map((group) => `quality ${group} medium`));
    const settings = lines.filter((line) => line.startsWith("  "));
    expect(new Set(settings.map((line) => /^ {2}\S+ +/.exec(line)![0].length)).size).toBe(1);
    expect(lines.join("\n")).not.toMatch(/[{}":]/);
  });

  it("replaces the complete shadow category including a saved Manual budget when applying presets", () => {
    const session = new RenderingQualitySession({
      shadows: { distance: 60000, maxLocalLights: 9 },
    });
    session.execute(undefined, "low");
    expect(session.effective().shadows).toMatchObject({
      distance: 8000,
      maxLocalLights: 1,
      localLightMode: "auto",
      mapSize: 2048,
    });
    session.execute("shadows", "budget", "12");
    session.execute("shadows", "ultra");
    expect(session.effective().shadows).toMatchObject({
      distance: 40000,
      maxLocalLights: 8,
      localLightMode: "auto",
      mapSize: 4096,
    });
  });
  it("resets a project's First Cascade Detail of twice the map size to the level's when a level is applied", () => {
    const session = new RenderingQualitySession({ shadows: { profile: "high", firstCascadeScale: 2 } });
    expect(qualityGroupLabel(session.effective(), "shadows")).toBe("custom");
    session.execute("shadows", "high");
    expect(session.effective().shadows).toMatchObject({ firstCascadeScale: 1, preset: "high" });
    expect(applyScalabilityPatch(normalizeScalabilitySettings({ shadows: { profile: "high", firstCascadeScale: 2 } }), qualityPresetPatch("high"))
      .shadows).toMatchObject({ firstCascadeScale: 1, preset: "high" });
  });
  it("has a Materials group whose one value is the level a Quality Switch takes, apart from every other group", () => {
    const session = new RenderingQualitySession(defaultScalabilitySettings());
    expect(session.execute("materials").output).toBe("quality materials medium\n  qualitySwitch  medium");
    for (const level of QUALITY_LEVELS) {
      expect(session.execute("materials", level).success).toBe(true);
      expect(session.effective().materials).toMatchObject({ qualitySwitch: level, profile: level, preset: level });
    }
    // Fewer textures for the sake of memory leave the shading as it is, and the other way round.
    session.execute("textures", "low");
    expect(session.effective().materials.qualitySwitch).toBe("ultra");
    session.execute("materials", "high");
    expect(qualityGroupLabel(session.effective(), "textures")).toBe("low");
    // A value of its own makes the group Custom, and is what counts.
    expect(session.execute("materials", "qualitySwitch", "LOW").output).toBe("quality materials custom (from high)\n  qualitySwitch  low");
    expect(qualitySettingsFingerprint(session.effective(), DRAWN)["materials.qualitySwitch"]).toBe("low");
    expect(session.execute("materials", "qualitySwitch", "epic").success).toBe(false);
    expect(session.execute("materials", "qualitySwitch").success).toBe(false);
    expect(session.effective().materials.qualitySwitch).toBe("low");
    session.execute("materials", "reset");
    expect(session.effective().materials).toMatchObject({ qualitySwitch: "medium", preset: "medium" });
    session.execute(undefined, "high");
    expect(session.effective().materials.qualitySwitch).toBe("high");
  });
  it("gives a Materials group without a value, or with one that does not exist, its level's", () => {
    expect(normalizeRenderingQuality({}).materials).toEqual({ qualitySwitch: "medium", preset: "medium" });
    expect(normalizeRenderingQuality({ materials: { profile: "low", preset: "low" } as never }).materials).toEqual({ qualitySwitch: "low", profile: "low", preset: "low" });
    expect(normalizeRenderingQuality({ materials: { profile: "high", qualitySwitch: "epic" } as never }).materials).toMatchObject({ qualitySwitch: "high", preset: "high" });
  });
  it("sets the shadow filter quality from the console and refuses one that does not exist", () => {
    const session = new RenderingQualitySession({ shadows: { profile: "high" } });
    expect(session.effective().shadows.filterQuality).toBe("high");
    expect(session.execute("shadows", "filter", "medium").success).toBe(true);
    expect(session.effective().shadows.filterQuality).toBe("medium");
    expect(session.execute("shadows", "filter", "ultra").success).toBe(false);
    expect(session.effective().shadows.filterQuality).toBe("medium");
    session.execute("shadows", "reset");
    expect(session.effective().shadows.filterQuality).toBe("high");
  });
  it("sets Screen-Space Shadows from the console and refuses a level that does not exist", () => {
    const session = new RenderingQualitySession({ shadows: { profile: "ultra" } });
    expect(session.effective().shadows.screenShadows).toBe("high");
    expect(session.execute("shadows", "screen", "low").success).toBe(true);
    expect(session.effective().shadows.screenShadows).toBe("low");
    expect(session.execute("shadows", "screen", "ultra").success).toBe(false);
    expect(session.effective().shadows.screenShadows).toBe("low");
    session.execute("shadows", "reset");
    expect(session.effective().shadows.screenShadows).toBe("high");
  });
  it("switches Reflection Shadows from the console, refuses another value, and leaves the rest of the level as it was", () => {
    const session = new RenderingQualitySession({ shadows: { profile: "high" } });
    expect(session.effective().shadows.reflections).toBe(false);
    expect(session.execute("shadows", "reflections", "on")).toMatchObject({ success: true });
    expect(session.effective().shadows).toMatchObject({ reflections: true, profile: "high", mapSize: 2048, preset: "custom" });
    expect(qualitySettingsFingerprint(session.effective(), DRAWN)["shadows.reflections"]).toBe("true");
    expect(session.execute("shadows", "reflections", "maybe").success).toBe(false);
    expect(session.effective().shadows.reflections).toBe(true);
    expect(session.execute("shadows", "reflections", "off").success).toBe(true);
    expect(session.effective().shadows.reflections).toBe(false);
    // A level sets it as the level does: on at Ultra.
    session.execute("shadows", "ultra");
    expect(qualitySettingsFingerprint(session.effective(), DRAWN)["shadows.reflections"]).toBe("true");
    session.execute("shadows", "reset");
    expect(session.effective().shadows.reflections).toBe(false);
  });
  it.each([
    ["shadows", "enabled", (quality) => quality.shadows.enabled],
    ["shadows", "reflections", (quality) => quality.shadows.reflections],
    ["geometry", "lod", (quality) => quality.geometry.autoLod],
    ["water", "refraction", (quality) => quality.water.refraction],
    ["postprocessing", "ambientOcclusion", (quality) => quality.postprocessing.ambientOcclusion],
  ] as [QualityGroup, string, (quality: EffectiveRenderingQuality) => boolean][])("sets quality %s %s with every on/off word and refuses another, naming on and off", (group, setting, read) => {
    const session = new RenderingQualitySession();
    for (const [on, off] of [["on", "off"], ["true", "false"], ["1", "0"], ["yes", "no"], ["ON", "Off"]] as const) {
      expect(session.execute(group, setting, on).success, on).toBe(true);
      expect(read(session.effective()), on).toBe(true);
      expect(session.execute(group, setting, off).success, off).toBe(true);
      expect(read(session.effective()), off).toBe(false);
    }
    session.execute(group, setting, "on");
    expect(session.execute(group, setting, "maybe")).toEqual({ success: false, output: `quality ${group} ${setting} expects on or off, got "maybe"` });
    expect(session.execute(group, setting)).toEqual({ success: false, output: `quality ${group} ${setting} expects on or off` });
    expect(read(session.effective())).toBe(true);
  });
  it("preserves session overrides across scenes and resets independently to current inherited values", () => {
    const session = new RenderingQualitySession(
      { shadows: { distance: 200 } },
      { distance: 80 },
    );
    session.execute("shadows", "distance", "350");
    session.execute("resolution", "scale", "0.5");
    session.scene = { distance: 120 };
    expect(session.effective().shadows.distance).toBe(350);
    session.execute("shadows", "reset");
    expect(session.effective().shadows.distance).toBe(120);
    expect(session.effective().resolution.scale).toBe(0.5);
    session.execute(undefined, "reset");
    // Back to the inherited Medium tier's scale.
    expect(session.effective().resolution.scale).toBe(0.85);
  });
  it("reports each chosen tier even when two tiers share a setting value", () => {
    const session = new RenderingQualitySession();
    for (const level of QUALITY_LEVELS) {
      session.execute(undefined, level);
      for (const group of QUALITY_GROUPS)
        expect(qualityGroupLabel(session.effective(), group)).toBe(level);
    }
  });
  it("does not mutate overrides already dispatched to the renderer", () => {
    const session = new RenderingQualitySession();
    session.execute("shadows", "budget", "8");
    const dispatched = session.overrides;
    session.execute("shadows", "reset");
    expect(dispatched.shadows?.maxLocalLights).toBe(8);
    expect(session.execute(undefined, "low", "unexpected").success).toBe(false);
  });
  it("rejects invalid settings without changing the effective configuration", () => {
    const session = new RenderingQualitySession();
    for (const value of ["-1", "3.5", "Infinity", "NaN"])
      expect(session.execute("shadows", "budget", value).success).toBe(false);
    expect(session.effective()).toEqual(resolveRenderingQuality());
  });
  it("queries actual custom values instead of a hardcoded profile", () => {
    const session = new RenderingQualitySession({
      shadows: { distance: 321, mapSize: 512 },
    });
    expect(session.execute("shadows").output).toMatch(/^ {2}distance +321$/m);
    expect(session.execute("shadows").output).toContain("custom");
  });
  it("preserves the Manual number only when toggling mode, and resets it on a tier selection", () => {
    const session = new RenderingQualitySession();
    session.execute("shadows", "budget", "16");
    session.execute("shadows", "budget", "auto");
    expect(session.effective().shadows).toMatchObject({
      localLightMode: "auto",
      maxLocalLights: 16,
      profile: "medium",
      preset: "custom",
    });
    session.execute("shadows", "low");
    expect(session.effective().shadows).toMatchObject({
      localLightMode: "auto",
      maxLocalLights: 1,
      profile: "low",
      preset: "low",
    });
    session.execute("shadows", "reset");
    expect(session.effective().shadows.localLightMode).toBe("auto");
  });
  it("preserves Custom provenance through save/load even when a manual value matches another preset", () => {
    let scalability = applyScalabilityPatch(
      defaultScalabilitySettings(),
      qualityPresetPatch("high"),
    );
    scalability = applyScalabilityPatch(
      scalability,
      qualitySettingPatch("textures", {
        anisotropy: 16,
        byteBudget: 2048 * 1024 ** 2,
      }),
    );
    const saved = normalizeScalabilitySettings(
      JSON.parse(JSON.stringify(scalability)),
    );
    expect(qualityGroupLabel(resolveRenderingQuality(saved), "textures")).toBe(
      "custom",
    );
    expect(saved.quality?.textures.profile).toBe("high");
    const reapplied = applyScalabilityPatch(
      saved,
      qualityPresetPatch("ultra", "textures"),
    );
    expect(
      qualityGroupLabel(resolveRenderingQuality(reapplied), "textures"),
    ).toBe("ultra");
    expect(
      qualityGroupLabel(resolveRenderingQuality(reapplied), "shadows"),
    ).toBe("high");
  });
  it("fills water fields added by later releases from the saved water tier, not Medium", () => {
    const { profile, preset, shadingDetail, refraction } = qualityPresetPatch("high").water!;
    const quality = normalizeRenderingQuality({ water: { profile, preset, shadingDetail, refraction, reflections: "mirror" } });
    expect(quality.water).toEqual({ ...RENDER_QUALITY_PROFILES.high.water, profile: "high", preset: "high" });
    const low = normalizeRenderingQuality({ water: { profile: "low", meshDensity: 9, fftSize: 100, reflectionSteps: 3.6, contactResolution: 300.4 } });
    expect(low.water).toMatchObject({ meshDensity: 1.5, fftSize: 128, reflectionSteps: 4, contactResolution: 300, refractionScale: 0.5, preset: "custom" });
  });
  it("allows screen-space effects by the saved Post-Processing tier and keeps explicit allowances", () => {
    // Saved before allowances existed: the saved tier fills them, Medium without one.
    const savedHigh = normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high", resolutionScale: 1 } });
    expect(savedHigh.postprocessing).toMatchObject({ ambientOcclusion: true, reflections: true, volumetricLighting: true, preset: "high" });
    const unprofiled = normalizeRenderingQuality({});
    expect(unprofiled.postprocessing).toMatchObject({ ambientOcclusion: true, reflections: true, volumetricLighting: false, preset: "medium" });
    const custom = resolveRenderingQuality({ quality: unprofiled }, {}, qualitySettingPatch("postprocessing", { volumetricLighting: true }));
    expect(custom.postprocessing).toMatchObject({ volumetricLighting: true, preset: "custom" });
    expect(resolveRenderingQuality({ quality: unprofiled }, {}, qualityPresetPatch("low")).postprocessing)
      .toMatchObject({ ambientOcclusion: false, reflections: false, volumetricLighting: false, preset: "low" });
  });
  it("sets, rejects and resets individual water settings from the console", () => {
    const session = new RenderingQualitySession();
    expect(session.execute("water", "refraction", "off").success).toBe(true);
    expect(session.execute("water", "reflections", "screenspace").success).toBe(true);
    expect(session.execute("water", "fftSize", "256").success).toBe(true);
    expect(session.execute("water", "meshDensity", "1.25").success).toBe(true);
    expect(session.effective().water).toMatchObject({
      refraction: false, reflections: "screenSpace", fftSize: 256, meshDensity: 1.25, preset: "custom",
    });
    for (const [field, value] of [["fftSize", "100"], ["reflectionSteps", "3.5"], ["meshDensity", "2"],
      ["reflections", "mirror"], ["fft", "yes"], ["contactResolution", "128"], ["octaves", "3"], ["meshDensity", ""]])
      expect(session.execute("water", field, value).success).toBe(false);
    expect(session.execute("geometry", "meshDensity", "1").success).toBe(false);
    expect(session.effective().water).toMatchObject({ fftSize: 256, meshDensity: 1.25, contactResolution: 256 });
    session.execute("water", "reset");
    expect(session.effective().water).toMatchObject({ ...RENDER_QUALITY_PROFILES.medium.water, preset: "medium" });
  });
  it("takes the whole Shadow Distance range from the console, and refuses what lies outside it", () => {
    const session = new RenderingQualitySession();
    for (const [value, success] of [["99", false], ["100", true], ["40000000", true], ["100000000", true], ["100000001", false]] as const) {
      session.execute("shadows", "distance", "15000");
      expect(session.execute("shadows", "distance", value).success, value).toBe(success);
      expect(session.effective().shadows.distance, value).toBe(success ? Number(value) : 15000);
    }
  });
  it("switches automatic LOD and its distance scale from the console", () => {
    const session = new RenderingQualitySession();
    expect(session.execute("geometry", "lod", "off").success).toBe(true);
    expect(session.execute("geometry", "distance", "2.5").success).toBe(true);
    expect(session.effective().geometry).toMatchObject({ autoLod: false, lodDistanceScale: 2.5, preset: "custom" });
    expect(session.execute("geometry", "distance", "10").success).toBe(false);
    expect(session.effective().geometry.lodDistanceScale).toBe(2.5);
    session.execute("geometry", "reset");
    expect(session.effective().geometry).toMatchObject({ autoLod: true, lodDistanceScale: 1.25 });
  });
  it("sets Anti-Aliasing Quality from the console, refuses another value, and fills a missing one from the saved tier", () => {
    const session = new RenderingQualitySession({ quality: normalizeRenderingQuality({ postprocessing: { profile: "ultra", preset: "ultra" } }) });
    expect(session.effective().postprocessing.antiAliasingQuality).toBe("high");
    expect(session.execute("postprocessing", "antialiasing", "medium").success).toBe(true);
    expect(session.effective().postprocessing).toMatchObject({ antiAliasingQuality: "medium", preset: "custom" });
    // The modes the setting used to take are no quality.
    for (const value of ["msaa4", "fxaa", "off", "ultra", undefined])
      expect(session.execute("postprocessing", "antialiasing", value).success).toBe(false);
    expect(session.effective().postprocessing.antiAliasingQuality).toBe("medium");
    session.execute("postprocessing", "reset");
    expect(session.effective().postprocessing.antiAliasingQuality).toBe("high");
    // Missing or unknown (a removed key among them): the saved tier fills it, Medium without one.
    expect(normalizeRenderingQuality({ postprocessing: { profile: "low", preset: "low", resolutionScale: 0.75 } }).postprocessing)
      .toMatchObject({ antiAliasingQuality: "low", preset: "low" });
    const removed = normalizeRenderingQuality({ postprocessing: { antiAliasing: "msaa4", antiAliasingQuality: "ultra" } as never }).postprocessing;
    expect(removed.antiAliasingQuality).toBe("medium");
    expect(removed).not.toHaveProperty("antiAliasing");
  });
  it("resolves every Anti-Aliasing Method at every quality, and Pixelated to Off", () => {
    const matrix = Object.fromEntries(ANTI_ALIASING_METHODS.map((method) =>
      [method, ANTI_ALIASING_QUALITIES.map((quality) => resolveAntiAliasingMode(method, quality))]));
    expect(matrix).toEqual({
      msaa: ["fxaa", "msaa2", "msaa4"],
      fxaa: ["fxaa", "fxaa", "fxaa"],
      off: ["off", "off", "off"],
    });
    for (const method of ANTI_ALIASING_METHODS) for (const quality of ANTI_ALIASING_QUALITIES)
      expect(resolveAntiAliasingMode(method, quality, true)).toBe("off");
  });
  it("draws four samples from High up, full occlusion at Ultra alone and the reduced fog on every tier", () => {
    const tiers = Object.fromEntries((["low", "medium", "high", "ultra"] as const).map((level) => {
      const { antiAliasingQuality, ambientOcclusionDetail, volumetricDetail } =
        resolveRenderingQuality({ quality: normalizeRenderingQuality({}) }, {}, qualityPresetPatch(level)).postprocessing;
      return [level, [antiAliasingQuality, resolveAntiAliasingMode("msaa", antiAliasingQuality), ambientOcclusionDetail, volumetricDetail]];
    }));
    expect(tiers).toEqual({
      low: ["low", "fxaa", "reduced", "reduced"],
      medium: ["medium", "msaa2", "reduced", "reduced"],
      high: ["high", "msaa4", "reduced", "reduced"],
      ultra: ["high", "msaa4", "full", "reduced"],
    });
  });
  it("sets each effect's detail from the console, refuses another value, and fills a missing or unknown one from the saved tier", () => {
    const session = new RenderingQualitySession({ quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }) });
    expect(session.execute("postprocessing", "ambientOcclusionDetail", "full").success).toBe(true);
    expect(session.effective().postprocessing).toMatchObject({ ambientOcclusionDetail: "full", volumetricDetail: "reduced", preset: "custom" });
    expect(session.execute("postprocessing", "volumetricDetail", "full").success).toBe(true);
    for (const [field, value] of [["volumetricDetail", "half"], ["volumetricDetail", undefined], ["reflectionsDetail", "full"]])
      expect(session.execute("postprocessing", field, value).success).toBe(false);
    expect(session.execute("water", "volumetricDetail", "full").success).toBe(false);
    expect(session.effective().postprocessing).toMatchObject({ ambientOcclusionDetail: "full", volumetricDetail: "full" });
    session.execute("postprocessing", "reset");
    expect(session.effective().postprocessing).toMatchObject({ ambientOcclusionDetail: "reduced", volumetricDetail: "reduced" });
    // Saved before the fields existed, or with a value no release wrote: the saved tier fills them, Medium without one.
    expect(normalizeRenderingQuality({ postprocessing: { profile: "ultra", preset: "ultra", resolutionScale: 1 } }).postprocessing)
      .toMatchObject({ ambientOcclusionDetail: "full", volumetricDetail: "reduced" });
    expect(normalizeRenderingQuality({ postprocessing: { profile: "ultra", ambientOcclusionDetail: "half" as "full" } }).postprocessing.ambientOcclusionDetail)
      .toBe("full");
    expect(normalizeRenderingQuality({}).postprocessing).toMatchObject({ ambientOcclusionDetail: "reduced", volumetricDetail: "reduced" });
    expect(qualitySettingsFingerprint(session.effective(), DRAWN)).toMatchObject({ "post.ambientOcclusionDetail": "reduced", "post.volumetricDetail": "reduced" });
  });
  it("caps what Mirrors draw live from the console, with no cap at any tier", () => {
    const session = new RenderingQualitySession();
    expect(session.effective().geometry.mirrorReflections).toBe("everything");
    expect(qualitySettingsFingerprint(session.effective(), DRAWN)["geometry.mirrors"]).toBe("everything");
    // Any case, as the other named values are typed.
    expect(session.execute("geometry", "mirrors", "movingactors").success).toBe(true);
    expect(session.effective().geometry).toMatchObject({ mirrorReflections: "movingActors", preset: "custom" });
    expect(qualitySettingsFingerprint(session.effective(), DRAWN)["geometry.mirrors"]).toBe("movingActors");
    expect(session.execute("geometry", "mirrors", "Environment").success).toBe(true);
    expect(session.effective().geometry.mirrorReflections).toBe("environment");
    expect(session.execute("geometry", "mirrors", "none").success).toBe(false);
    expect(session.execute("geometry", "mirrors").success).toBe(false);
    expect(session.effective().geometry.mirrorReflections).toBe("environment");
    session.execute("geometry", "reset");
    expect(session.effective().geometry.mirrorReflections).toBe("everything");
    for (const level of ["low", "medium", "high", "ultra"] as const) expect(RENDER_QUALITY_PROFILES[level].geometry.mirrorReflections).toBe("everything");
    // A stored value that is no cap reads as the tier's.
    expect(normalizeRenderingQuality({ geometry: { mirrorReflections: "sometimes" as never } }).geometry.mirrorReflections).toBe("everything");
    expect(normalizeRenderingQuality({ geometry: { mirrorReflections: "environment" } }).geometry.mirrorReflections).toBe("environment");
  });
  it("keeps Occlusion Culling out of the Geometry group: a saved value is dropped and leaves the level as it was", () => {
    const geometry = normalizeRenderingQuality({ geometry: { ...RENDER_QUALITY_PROFILES.low.geometry, occlusionCulling: false, profile: "low" } as never }).geometry;
    expect(geometry).not.toHaveProperty("occlusionCulling");
    expect(geometry.preset).toBe("low");
  });
  it("takes Occlusion Culling from the project, on by default", () => {
    expect(normalizeRenderProjectSettings({}).occlusionCulling).toBe(true);
    expect(normalizeRenderProjectSettings({ occlusionCulling: false }).occlusionCulling).toBe(false);
    expect(normalizeRenderSettings({ occlusionCulling: false, quality: { geometry: { occlusionCulling: true } } }).occlusionCulling).toBe(false);
  });
  it("detects legacy mismatched shadow settings without overwriting their values", () => {
    const settings = normalizeScalabilitySettings({
      shadows: { distance: 321, maxLocalLights: 9, profile: "medium" },
    });
    expect(settings.shadows).toMatchObject({
      distance: 321,
      maxLocalLights: 9,
      localLightMode: "manual",
      preset: "custom",
    });
    expect(
      qualityGroupLabel(resolveRenderingQuality(settings), "shadows"),
    ).toBe("custom");
  });
  it.each([
    { fadeFraction: 0.2 },
    { filter: "pcss" as const },
    { softness: 0.1 },
    { autoBias: false },
    { depthBias: 0.01 },
    { normalBias: 0.01 },
  ])("keeps the level when a Scene or session sets a project shadow field: %j", (patch) => {
    const level = { quality: normalizeRenderingQuality({}), shadows: qualityPresetPatch("medium").shadows };
    expect(qualityGroupLabel(resolveRenderingQuality(level, patch), "shadows")).toBe("medium");
    expect(qualityGroupLabel(resolveRenderingQuality(level, {}, { shadows: patch }), "shadows")).toBe("medium");
    expect(resolveRenderingQuality(level, patch).shadows).toMatchObject(patch);
  });
  it.each([
    { enabled: false },
    { distance: 123 },
    { mapSize: 512 },
    { cascades: 3 },
    { filterQuality: "low" as const },
    { localLightMode: "manual" as const },
    { maxLocalLights: 5 },
    { localMapSize: 512 },
  ])("reports any edited shadow cost field as Custom: %j", (patch) => {
    const requested = resolveRenderingQuality({
      shadows: { ...qualityPresetPatch("medium").shadows, ...patch },
    });
    expect(qualityGroupLabel(requested, "shadows")).toBe("custom");
  });
  it("keeps artistic and structural settings independent from every preset", () => {
    const authored = normalizeRenderSettings({
      ...DEFAULT_RENDER_PROJECT_SETTINGS,
      mode: "cel" as const,
      width: 1234,
      height: 567,
      blackBars: true,
      environmentLighting: {
        enabled: false,
        intensity: 3,
        rotationYDegrees: 90,
        celStrength: 0.5,
      },
    });
    for (const level of QUALITY_LEVELS) {
      const changed = applyScalabilityPatch(
        authored,
        qualityPresetPatch(level),
      );
      expect(changed).toMatchObject({
        mode: "cel",
        width: 1234,
        height: 567,
        blackBars: true,
        environmentLighting: authored.environmentLighting,
      });
      for (const group of QUALITY_GROUPS)
        expect(qualityGroupLabel(resolveRenderingQuality(changed), group)).toBe(
          level,
        );
    }
  });
  it("does not display a low preset when malformed saved provenance still requests Ultra admission", () => {
    const patch = qualityPresetPatch("low");
    const quality = normalizeRenderingQuality(patch);
    const requested = resolveRenderingQuality({
      shadows: { ...patch.shadows, profile: "ultra" },
      quality: {
        ...quality,
        lighting: { ...quality.lighting, profile: "ultra" },
      },
    });
    expect(qualityGroupLabel(requested, "shadows")).toBe("custom");
    expect(qualityGroupLabel(requested, "lighting")).toBe("custom");
    expect(resolveLocalLightBudget(requested.lighting)).toBe(256);
  });
  it("honors Manual illumination requests above the Auto target until a preset is reapplied", () => {
    const session = new RenderingQualitySession();
    session.execute("lighting", "low");
    session.execute("lighting", "budget", "99");
    session.execute("shadows", "ultra");
    expect(resolveLocalLightBudget(session.effective().lighting)).toBe(99);
    expect(session.effective().lighting).toMatchObject({
      maxLocalLights: 99,
      preset: "custom",
      profile: "low",
    });
    expect(session.effective().shadows.maxLocalLights).toBe(8);
    session.execute("lighting", "budget", "auto");
    expect(resolveLocalLightBudget(session.effective().lighting)).toBe(6);
    expect(session.effective().lighting.maxLocalLights).toBe(99);
    session.execute("lighting", "medium");
    expect(resolveLocalLightBudget(session.effective().lighting)).toBe(32);
    expect(session.effective().lighting.maxLocalLights).toBe(32);
  });
});
