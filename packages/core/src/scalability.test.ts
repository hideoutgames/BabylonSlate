import { describe, expect, it } from "vitest";
import { renderingApplicationPolicy, ScalabilitySession, type ScalabilityTransaction } from "./scalability";
import { normalizeRenderSettings } from "./scalability-settings";

function session() {
  const transactions: ScalabilityTransaction[] = [];
  const settings = new ScalabilitySession(normalizeRenderSettings({ mode: "cel", width: 800, height: 450 }), 30, { shadowOverrides: { distance: 7500 } }, (value) => transactions.push(value));
  return { settings, transactions };
}
describe("runtime scalability session", () => {
  it("keeps live CEL fade overrides sparse and resolves their range after scene transitions", () => {
    const { settings } = session();
    settings.setScene({ celShading: { outlineFadeStart: 5, outlineFadeEnd: 20 } });
    settings.request({ kind: "patch", render: { cel: { outlineDistanceFadeEnabled: true, outlineFadeStart: 25 } } });
    expect(settings.requested.render.cel).toMatchObject({ outlineDistanceFadeEnabled: true, outlineFadeStart: 25, outlineFadeEnd: 25.01 });
    expect(settings.overrides.cel).toEqual({ outlineDistanceFadeEnabled: true, outlineFadeStart: 25 });
    settings.setScene({ celShading: { outlineFadeStart: 10, outlineFadeEnd: 70 } });
    expect(settings.requested.render.cel).toMatchObject({ outlineFadeStart: 25, outlineFadeEnd: 70 });
    const before = settings.requested;
    expect(settings.request({ kind: "patch", render: { cel: { outlineFadeEnd: NaN } } }).status).toBe("failed");
    expect(settings.requested).toEqual(before);
    settings.request({ kind: "reset" });
    expect(settings.requested.render.cel).toMatchObject({ outlineDistanceFadeEnabled: false, outlineFadeStart: 10, outlineFadeEnd: 70 });
    for (const field of ["outlineDistanceFadeEnabled", "outlineFadeStart", "outlineFadeEnd"])
      expect(renderingApplicationPolicy(`cel.${field}`)).toBe("live");
  });
  it("validates outline transactions atomically and preserves their style across presets and scene changes", () => {
    const { settings, transactions } = session();
    const before = settings.requested;
    expect(settings.request({ kind: "patch", render: { cel: { outlinesEnabled: false, outlineColor: [1, NaN, 0] } } }).status).toBe("failed");
    const sparse = [1, 1, 0] as [number, number, number];
    Reflect.deleteProperty(sparse, "1");
    expect(settings.request({ kind: "patch", frameCap: 45, render: { cel: { outlinesEnabled: false, outlineColor: sparse } } }).status).toBe("failed");
    expect(settings.requested).toEqual(before);
    expect(transactions).toHaveLength(0);
    const result = settings.request({ kind: "patch", render: { cel: { outlinesEnabled: false, outlineColor: [-1, 0.123456, 2], outlineWidth: 99 } } });
    expect(result.message).toContain("clamped");
    expect(settings.requested.render.cel).toMatchObject({ outlinesEnabled: false, outlineColor: [0, 0.123456, 1], outlineWidth: 8 });
    settings.request({ kind: "patch", render: { cel: { outlinesEnabled: false, outlineColor: [0, 0.123456, 1], outlineWidth: 8 } } });
    expect(transactions).toHaveLength(1);
    settings.request({ kind: "preset", preset: "low" });
    settings.setScene({ celShading: { outlinesEnabled: true, outlineColor: [1, 0, 0], outlineWidth: 2 } });
    expect(settings.requested.render.cel).toMatchObject({ outlinesEnabled: false, outlineColor: [0, 0.123456, 1], outlineWidth: 8 });
    expect(settings.snapshot().effective).toBeNull();
    const pending = settings.transaction();
    settings.acknowledge({ revision: pending.revision, status: "applied", message: "Ready", effective: pending.settings });
    expect(settings.snapshot().effective?.render.cel?.outlineWidth).toBe(8);
    settings.request({ kind: "reset" });
    expect(settings.requested.render.cel).toMatchObject({ outlinesEnabled: true, outlineColor: [1, 0, 0], outlineWidth: 2 });
    expect(session().settings.requested.render.cel).toMatchObject({ outlinesEnabled: true, outlineColor: [0.03, 0.03, 0.03], outlineWidth: 1.5 });
    for (const path of ["cel.outlinesEnabled", "cel.outlineColor", "cel.outlineWidth"]) expect(renderingApplicationPolicy(path)).toBe("live");
  });
  it("takes the level of Quality Switches from a script, apart from the texture quality, and refuses one that does not exist", () => {
    const { settings } = session();
    expect(settings.request({ kind: "patch", render: { quality: { materials: { qualitySwitch: "high" } } } }).status).toBe("rebuildPending");
    expect(settings.requested.render.quality.materials).toMatchObject({ qualitySwitch: "high", preset: "custom" });
    settings.request({ kind: "preset", preset: "low", group: "textures" });
    expect(settings.requested.render.quality.materials.qualitySwitch).toBe("high");
    expect(settings.request({ kind: "patch", render: { quality: { materials: { qualitySwitch: "epic" as never } } } }))
      .toMatchObject({ status: "failed", message: "Unsupported value for quality.materials.qualitySwitch." });
    settings.request({ kind: "preset", preset: "low" });
    expect(settings.requested.render.quality.materials).toMatchObject({ qualitySwitch: "low", preset: "low" });
    // Each Material is built beside the one that draws, so a change never holds the picture.
    expect(renderingApplicationPolicy("quality.materials.qualitySwitch")).toBe("live");
  });
  it("keeps requested values separate from renderer-confirmed values and ignores stale completions", () => {
    const { settings } = session();
    expect(settings.snapshot().effective).toBeNull();
    const first = settings.request({ kind: "patch", frameCap: 20 });
    const second = settings.request({ kind: "patch", frameCap: 25 });
    expect(settings.acknowledge({ ...first, status: "applied", effective: { ...settings.requested, frameCap: 20 } })).toBe(false);
    expect(settings.snapshot().effective).toBeNull();
    expect(settings.acknowledge({ ...second, status: "applied", effective: settings.requested })).toBe(true);
    expect(settings.snapshot().effective?.frameCap).toBe(25);
    expect(settings.acknowledge({ ...second, status: "applied", effective: settings.requested })).toBe(false);
  });
  it("cooperates with console overrides, preserves artistic settings and resets the session", () => {
    const { settings } = session();
    settings.executeQuality("lighting", "budget", "3");
    settings.request({ kind: "preset", preset: "low", group: "shadows" });
    settings.request({ kind: "patch", frameCap: 20 });
    expect(settings.requested.render.quality?.lighting.maxLocalLights).toBe(3);
    expect(settings.requested.render.mode).toBe("cel");
    settings.request({ kind: "reset" });
    expect(settings.requested.frameCap).toBe(30);
    expect(settings.requested.render.shadows?.distance).toBe(7500);
    expect(settings.overrides).toEqual({});
  });
  it("says the frame cap is Automatic's only while no session override replaces it", () => {
    const settings = new ScalabilitySession(undefined, 30, {}, () => {}, true);
    expect(settings.frameCapAutomatic).toBe(true);
    // The same number, chosen: no longer the device's.
    settings.request({ kind: "patch", frameCap: 30 });
    expect(settings.frameCapAutomatic).toBe(false);
    settings.resetFrameCap();
    expect(settings.frameCapAutomatic).toBe(true);
    settings.request({ kind: "patch", frameCap: 0 });
    expect([settings.requested.frameCap, settings.frameCapAutomatic]).toEqual([0, false]);
    settings.request({ kind: "reset" });
    expect([settings.requested.frameCap, settings.frameCapAutomatic]).toEqual([30, true]);
    expect(new ScalabilitySession(undefined, 30).frameCapAutomatic).toBe(false);
  });
  it("treats repeated requests as no-ops, including identical console requests", () => {
    const { settings, transactions } = session();
    for (let i = 0; i < 20; i++) settings.request({ kind: "preset", preset: "low" });
    for (let i = 0; i < 20; i++) settings.executeQuality("resolution", "scale", "0.5");
    for (let i = 0; i < 20; i++) settings.request({ kind: "patch", render: { effects: { exposure: 2 } } });
    expect(transactions).toHaveLength(3);
  });
  it("rejects nonfinite values and unknown keys atomically without resetting valid settings", () => {
    const { settings, transactions } = session();
    expect(settings.request({ kind: "patch", frameCap: -1 }).status).toBe("failed");
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(settings.request({ kind: "patch", render: { width: value }, frameCap: 45 }).status).toBe("failed");
      expect(settings.request({ kind: "patch", frameCap: value }).status).toBe("failed");
    }
    expect(settings.request({ kind: "patch", render: { effects: { exposure: "yes" } } } as never).status).toBe("failed");
    expect(settings.request({ kind: "patch", render: { editorOnly: true } } as never).status).toBe("failed");
    expect(settings.request({ kind: "patch", render: { mode: "smooth" } } as never).status).toBe("failed");
    expect(settings.requested.frameCap).toBe(30);
    expect(transactions).toHaveLength(0);
  });
  it("takes a frame cap of 0 as the display's refresh rate", () => {
    const { settings, transactions } = session();
    expect(settings.request({ kind: "patch", frameCap: 0 }).status).not.toBe("failed");
    expect(settings.requested.frameCap).toBe(0);
    expect(transactions.at(-1)?.settings.frameCap).toBe(0);
    // A session without a project cap follows the display too.
    expect(new ScalabilitySession(undefined, undefined).requested.frameCap).toBe(0);
  });
  it("normalizes finite out-of-range values and retains only explicitly overridden fields", () => {
    const { settings } = session();
    const result = settings.request({ kind: "patch", render: { width: 0.1, effects: { bloom: { weight: 999 } }, quality: { textures: { anisotropy: 99 } } } });
    expect(result.message).toContain("clamped");
    expect(settings.requested.render.width).toBe(1);
    expect(settings.requested.render.effects?.bloom.weight).toBe(10);
    expect(settings.overrides).toMatchObject({ width: 1, effects: { bloom: { weight: 10 } }, quality: { textures: { anisotropy: 16 } } });
    expect(settings.overrides.effects?.bloom).not.toHaveProperty("enabled");
  });
  it("clamps the Geometry LOD distance scale and marks the group custom", () => {
    const { settings } = session();
    const result = settings.request({ kind: "patch", render: { quality: { geometry: { autoLod: false, lodDistanceScale: 9 } } } });
    expect(result.message).toContain("clamped");
    expect(settings.requested.render.quality?.geometry).toMatchObject({ autoLod: false, lodDistanceScale: 4, preset: "custom" });
  });
  it("takes a cap on what Mirrors draw live, and rejects a value that is none", () => {
    const { settings, transactions } = session();
    expect(settings.request({ kind: "patch", render: { quality: { geometry: { mirrorReflections: "nothing" } } } } as never).status).toBe("failed");
    expect(transactions).toHaveLength(0);
    settings.request({ kind: "patch", render: { quality: { geometry: { mirrorReflections: "movingActors" } } } });
    expect(settings.requested.render.quality?.geometry).toMatchObject({ mirrorReflections: "movingActors", preset: "custom" });
  });
  it("rejects unknown water modes and clamps water cost fields into a Custom group", () => {
    const { settings, transactions } = session();
    expect(settings.request({ kind: "patch", render: { quality: { water: { reflections: "mirror" } } } } as never).status).toBe("failed");
    expect(settings.request({ kind: "patch", render: { quality: { water: { shadingDetail: "extreme" } } } } as never).status).toBe("failed");
    expect(transactions).toHaveLength(0);
    const result = settings.request({ kind: "patch", render: { quality: { water: { reflections: "planar", fftSize: 100, meshDensity: 3 } } } });
    expect(result.message).toContain("clamped");
    expect(settings.requested.render.quality?.water).toMatchObject({ reflections: "planar", fftSize: 128, meshDensity: 1.5, preset: "custom" });
  });
  it("takes a First Cascade Detail of twice the map size as a rebuild into a Custom shadow group, and rejects other scales", () => {
    const { settings, transactions } = session();
    expect(settings.request({ kind: "patch", render: { shadows: { firstCascadeScale: 3 } } } as never).status).toBe("failed");
    expect(transactions).toHaveLength(0);
    expect(renderingApplicationPolicy("shadows.firstCascadeScale")).toBe("rebuild");
    settings.request({ kind: "patch", render: { shadows: { firstCascadeScale: 2 } } });
    expect(settings.requested.render.shadows).toMatchObject({ firstCascadeScale: 2, preset: "custom" });
  });
  it("keeps overrides across scenes, while unoverridden scene fields follow their owner", () => {
    const { settings } = session();
    settings.request({ kind: "patch", render: { shadows: { enabled: false } }, frameCap: 20 });
    settings.setScene({ shadowOverrides: { distance: 120 }, celShading: { shadowBands: 7 }, environmentLighting: { enabled: false } });
    expect(settings.requested.render.shadows).toMatchObject({ enabled: false, distance: 120 });
    expect(settings.requested.frameCap).toBe(20);
    expect(settings.requested.render.cel?.shadowBands).toBe(7);
    expect(settings.requested.render.environmentLighting?.enabled).toBe(false);
  });
  it("reports a Scene's Post-Processing overrides, with session patches above them", () => {
    const { settings } = session();
    settings.setScene({ effectsOverrides: { bloom: { enabled: true, weight: 0.5 }, exposure: 2 } });
    expect(settings.requested.render.effects?.bloom).toMatchObject({ enabled: true, weight: 0.5, threshold: 0.9 });
    expect(settings.request({ kind: "patch", render: { effects: { exposure: 3 } } }).status).toBe("rebuildPending");
    expect(settings.requested.render.effects?.exposure).toBe(3);
    // The session keeps its own fields; unoverridden ones follow the next Scene.
    settings.setScene({});
    expect(settings.requested.render.effects?.exposure).toBe(3);
    expect(settings.requested.render.effects?.bloom.enabled).toBe(false);
  });
  it("returns detached data and retains the previous confirmed settings after a failed rebuild", () => {
    const { settings } = session();
    settings.acknowledge({ revision: 0, status: "applied", message: "Ready", effective: settings.requested });
    const result = settings.request({ kind: "patch", render: { effects: { exposure: 2 } } });
    settings.acknowledge({ ...result, status: "failed", message: "Allocation failed" });
    const snapshot = settings.snapshot();
    expect(snapshot.effective?.render.effects?.exposure).toBe(1);
    snapshot.requested.render.width = 10;
    expect(settings.requested.render.width).toBe(800);
  });
  it("overrides the project's Anti-Aliasing Method for the session; presets leave it and a reset returns it", () => {
    const transactions: ScalabilityTransaction[] = [];
    const settings = new ScalabilitySession(normalizeRenderSettings({ antiAliasing: { method: "fxaa" } }), 30, {}, (value) => transactions.push(value));
    expect(settings.requested.render.antiAliasing).toEqual({ method: "fxaa" });
    expect(settings.request({ kind: "patch", render: { antiAliasing: { method: "msaa" } } }).status).toBe("rebuildPending");
    expect(transactions.at(-1)?.overrides).toEqual({ antiAliasing: { method: "msaa" } });
    expect(renderingApplicationPolicy("antiAliasing.method")).toBe("rebuild");
    settings.request({ kind: "patch", render: { quality: { postprocessing: { antiAliasingQuality: "low" } } } });
    settings.request({ kind: "preset", preset: "high" });
    expect(settings.requested.render.antiAliasing?.method).toBe("msaa");
    expect(settings.requested.render.quality.postprocessing.antiAliasingQuality).toBe("high");
    expect(settings.request({ kind: "patch", render: { antiAliasing: { method: "msaa4" as never } } }).status).toBe("failed");
    expect(settings.request({ kind: "patch", render: { quality: { postprocessing: { antiAliasingQuality: "ultra" as never } } } }).status).toBe("failed");
    // A group reset is the quality's alone.
    settings.request({ kind: "reset", group: "postprocessing" });
    expect(settings.requested.render.antiAliasing?.method).toBe("msaa");
    settings.request({ kind: "reset" });
    expect(settings.requested.render.antiAliasing?.method).toBe("fxaa");
    // The device's quality, the session's start (Medium), comes back too.
    expect(settings.requested.render.quality.postprocessing.antiAliasingQuality).toBe("medium");
  });
  it("sets and queries the Anti-Aliasing Method from the console; a quality reset returns it to the project's", () => {
    const settings = new ScalabilitySession(normalizeRenderSettings({}), 30);
    expect(settings.executeAntiAliasingMethod()).toEqual({ success: true, output: "antialiasing method msaa" });
    expect(settings.executeAntiAliasingMethod("OFF")).toEqual({ success: true, output: "antialiasing method off" });
    expect(settings.executeAntiAliasingMethod("msaa4").success).toBe(false);
    expect(settings.requested.render.antiAliasing?.method).toBe("off");
    expect(settings.executeQuality("postprocessing", "antialiasing", "low").success).toBe(true);
    expect(settings.requested.render.antiAliasing?.method).toBe("off");
    expect(settings.executeAntiAliasingMethod("reset").output).toBe("antialiasing method msaa");
    settings.executeAntiAliasingMethod("fxaa");
    settings.executeQuality(undefined, "reset");
    expect(settings.requested.render.antiAliasing?.method).toBe("msaa");
  });
  it("overrides the project's Occlusion Culling from the console until a quality reset, without making Geometry Custom", () => {
    const settings = new ScalabilitySession(normalizeRenderSettings({ occlusionCulling: true }), 30);
    settings.request({ kind: "preset", preset: "low", group: "geometry" });
    expect(settings.executeQuality("geometry", "occlusion", "off")).toEqual({ success: true, output: "quality geometry occlusion off" });
    expect(settings.requested.render.occlusionCulling).toBe(false);
    expect(settings.requested.render.quality.geometry.preset).toBe("low");
    expect(settings.executeQuality("geometry", "occlusion", "maybe")).toEqual({ success: false, output: 'quality geometry occlusion expects on or off, got "maybe"' });
    expect(settings.requested.render.occlusionCulling).toBe(false);
    for (const [on, off] of [["true", "false"], ["1", "0"], ["yes", "no"]] as const) {
      expect(settings.executeQuality("geometry", "occlusion", on), on).toEqual({ success: true, output: "quality geometry occlusion on" });
      expect(settings.requested.render.occlusionCulling, on).toBe(true);
      expect(settings.executeQuality("geometry", "occlusion", off), off).toEqual({ success: true, output: "quality geometry occlusion off" });
      expect(settings.requested.render.occlusionCulling, off).toBe(false);
    }
    expect(renderingApplicationPolicy("occlusionCulling")).toBe("live");
    // Another group's reset leaves it; the Geometry group's returns it.
    settings.executeQuality("water", "reset");
    expect(settings.requested.render.occlusionCulling).toBe(false);
    settings.executeQuality("geometry", "reset");
    expect(settings.requested.render.occlusionCulling).toBe(true);
    // Scripts patch it as a project setting.
    settings.request({ kind: "patch", render: { occlusionCulling: false } });
    expect(settings.overrides).toEqual({ occlusionCulling: false });
    settings.request({ kind: "reset" });
    expect(settings.requested.render.occlusionCulling).toBe(true);
  });
  it("overrides the project's shadow fields over the Scene's, keeps the Shadows level and survives a Shadows preset", () => {
    const settings = new ScalabilitySession(normalizeRenderSettings({ shadows: { filter: "pcf", softness: 0.1 } }), 30,
      { shadowOverrides: { softness: 0.2, distance: 7500 } });
    expect(settings.requested.render.shadows).toMatchObject({ filter: "pcf", softness: 0.2, distance: 7500 });
    settings.request({ kind: "patch", render: { shadows: { filter: "pcss", softness: 0.6, distance: 9000 } } });
    expect(settings.requested.render.shadows).toMatchObject({ filter: "pcss", softness: 0.6, distance: 9000 });
    expect(settings.overrides.shadows).toMatchObject({ filter: "pcss", softness: 0.6, distance: 9000 });
    settings.request({ kind: "preset", preset: "ultra", group: "shadows" });
    expect(settings.requested.render.shadows).toMatchObject({ filter: "pcss", softness: 0.6, preset: "ultra", distance: 40000 });
    settings.request({ kind: "reset", group: "shadows" });
    expect(settings.requested.render.shadows).toMatchObject({ filter: "pcss", softness: 0.6, distance: 7500 });
    settings.request({ kind: "reset" });
    expect(settings.requested.render.shadows).toMatchObject({ filter: "pcf", softness: 0.2, distance: 7500 });
  });
});
