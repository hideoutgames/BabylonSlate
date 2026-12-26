import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyScalabilityPatch, normalizeCelShadingSettings, normalizeShadowSettings, normalizeEnvironmentLightingSettings, normalizePixelArtSettings,
  normalizeRenderEffectsSettings, normalizeRenderProjectSettings, normalizeRenderSettings, qualityPresetPatch, resolveRenderSettings,
  type RenderSettings,
} from "@haptic/core";
import {
  isSceneViewportRemountLoad,
  runSceneViewportBlockingLoad,
  sceneViewportRenderSettingsKey,
  sceneViewportRenderSettings,
} from "./scene-viewport-load";
import { onEncodeQueuePause } from "../services/encode-queue-pause";

/** The key of a project's rendering settings with the default Scalability unless `render` sets its own. */
const key = (render: Partial<RenderSettings>, ...rest: Parameters<typeof sceneViewportRenderSettingsKey> extends [unknown, ...infer R] ? R : never) =>
  sceneViewportRenderSettingsKey(normalizeRenderSettings(render), ...rest);

it("reloads when this device's Scalability changes, as a Project Settings rendering edit does", () => {
  const project = normalizeRenderProjectSettings({ mode: "pbr" });
  const high = normalizeRenderSettings(project);
  const low = resolveRenderSettings(project, applyScalabilityPatch(high, qualityPresetPatch("low")));
  expect(sceneViewportRenderSettingsKey(low)).not.toBe(sceneViewportRenderSettingsKey(high));
  expect(sceneViewportRenderSettings(sceneViewportRenderSettingsKey(low)).quality).toEqual(low.quality);
  expect(sceneViewportRenderSettingsKey(resolveRenderSettings(project, high))).toBe(sceneViewportRenderSettingsKey(high));
});

it("reloads effective CEL changes while ignoring inactive and inherited-equivalent edits", () => {
  const project = { mode: "cel" as const, cel: normalizeCelShadingSettings({}) };
  const initial = key(project);
  expect(key(project, { shadowBands: 3 })).toBe(initial);
  expect(key(project, { specularEnabled: false })).not.toBe(initial);
  // The view applies the Scene's overrides itself: a number or a color reaches it live.
  expect(key(project, { shadowBands: 5, shadowThreshold: 0.3, outlineWidth: 4, outlineColor: [1, 0, 0] })).toBe(initial);
  expect(sceneViewportRenderSettings(key(project, { specularEnabled: false }))).toEqual(sceneViewportRenderSettings(initial));
  expect(key({ ...project, cel: normalizeCelShadingSettings({ shadowBands: 5 }) })).not.toBe(initial);
  expect(key({ ...project, mode: "pbr" })).not.toBe(initial);
  expect(key({ mode: "pbr", cel: project.cel }, { shadowBands: 6 }))
    .toBe(key({ mode: "pbr" }));
});

it("reloads when a Scene or the project turns Pixel Art or its outlines on or off or changes the picture's height, never for an outline's look", () => {
  const off = key({ mode: "pbr" });
  const pixelArt = (overrides: Parameters<typeof sceneViewportRenderSettingsKey>[6]) =>
    key({ mode: "pbr" }, undefined, undefined, undefined, null, undefined, overrides);
  // What builds the view's chain.
  const on = pixelArt({ enabled: true });
  expect(on).not.toBe(off);
  expect(pixelArt({ enabled: true, height: 180 })).not.toBe(on);
  const outlined = pixelArt({ enabled: true, outlinesEnabled: true });
  expect(outlined).not.toBe(on);
  // A Scene's override of what the project already has changes nothing.
  expect(pixelArt({ enabled: false })).toBe(off);
  expect(pixelArt({ enabled: true, height: 240 })).toBe(on);
  // An outline's width, color, tint and fade distances are read each frame.
  expect(pixelArt({ enabled: true, outlinesEnabled: true, outlineWidth: 3, outlineColor: [1, 0, 0], outlineSurfaceTint: 0.5, outlineFadeStart: 100, outlineFadeEnd: 200 })).toBe(outlined);
  // The project's own setting is part of the key as every project setting is, and the view takes the Scene's from the Scene.
  expect(key({ mode: "pbr", pixelArt: normalizePixelArtSettings({ enabled: true }) })).not.toBe(off);
  expect(sceneViewportRenderSettings(outlined)).toEqual(sceneViewportRenderSettings(off));
});

it("keeps environment scalar edits live while loading newly admitted resources before presentation", () => {
  const environmentLighting = normalizeEnvironmentLightingSettings({ intensity: 3, rotationYDegrees: 90 });
  const project = { environmentLighting };
  const initial = key(project, {}, {}, {}, "cube-a");
  const latest = { ...environmentLighting, intensity: 4, rotationYDegrees: -90, celStrength: 0.5 };
  expect(key({ environmentLighting: latest }, {}, {}, { intensity: 2 }, "cube-a")).toBe(initial);
  expect(key(project, {}, {}, { enabled: false }, "cube-a")).not.toBe(initial);
  expect(key(project, {}, {}, {}, "cube-b")).not.toBe(initial);
  const settings = sceneViewportRenderSettings(initial, latest);
  expect(settings.environmentLighting).toEqual(latest);
  expect(settings).not.toHaveProperty("environmentSource");
});

it("reloads effective shadow changes in PBR and CEL and restores inherited values", () => {
  for (const mode of ["pbr", "cel"] as const) {
    const project = { mode, shadows: normalizeShadowSettings({ distance: 200 }) };
    const initial = key(project);
    expect(key(project, {}, { distance: 200 })).toBe(initial);
    // Live shadow maps take these from the Scene as it changes; the others make new maps.
    expect(key(project, {}, { distance: 80, fadeFraction: 0.3, softness: 0.2, depthBias: 0.01, normalBias: 3 })).toBe(initial);
    for (const overrides of [{ enabled: !project.shadows.enabled }, { cascades: project.shadows.cascades === 2 ? 3 : 2 }, { filter: "pcss" }, { mapSize: project.shadows.mapSize / 2 }] as const) {
      const overridden = key(project, {}, overrides);
      expect(overridden).not.toBe(initial);
      expect(sceneViewportRenderSettings(overridden)).toEqual(sceneViewportRenderSettings(initial));
    }
    expect(key({ ...project, shadows: normalizeShadowSettings({ distance: 80 }) })).not.toBe(initial);
    expect(key(project, {}, {})).toBe(initial);
  }
});

it("reloads for the effects a Scene's Post-Processing overrides turn on or off or compile, never for their other values", () => {
  const project = { effects: normalizeRenderEffectsSettings({ bloom: { enabled: true } }) };
  const initial = key(project);
  expect(key(project, {}, {}, {}, null, { bloom: { enabled: true } })).toBe(initial);
  // The view applies the overrides itself, with the Scene: these reach it live, and so does taking them back.
  expect(key(project, {}, {}, {}, null, { bloom: { weight: 0.3 }, exposure: 2, vignette: { color: [1, 0, 0] } })).toBe(initial);
  for (const overrides of [
    { bloom: { enabled: false } }, { toneMapping: "aces" }, { colorGrading: { lutTextureGuid: "lut" } },
    // Numbers a program is built with compile a new one.
    { bloom: { kernel: 32 } }, { bloom: { scale: 0.25 } }, { ambientOcclusion: { samples: 8 } }, { volumetricLighting: { steps: 12 } }, { volumetricLighting: { maxLights: 2 } },
  ] as const) {
    const overridden = key(project, {}, {}, {}, null, overrides);
    expect(overridden).not.toBe(initial);
    // The project's effects stay the project's: a value the Scene stops overriding returns to them.
    expect(sceneViewportRenderSettings(overridden)).toEqual(sceneViewportRenderSettings(initial));
  }
  expect(key({ effects: { ...project.effects, exposure: 2 } })).not.toBe(initial);
});

describe("isSceneViewportRemountLoad", () => {
  it("is true until that engine generation has finished its first load", () => {
    expect(isSceneViewportRemountLoad(1, -1)).toBe(true);
    expect(isSceneViewportRemountLoad(2, 1)).toBe(true);
    expect(isSceneViewportRemountLoad(1, 1)).toBe(false);
  });
});

describe("runSceneViewportBlockingLoad", () => {
  let frames: FrameRequestCallback[];
  /** Whether the texture encode queue is paused, as the encode pipeline sees it. */
  let encodesPaused: boolean;
  let stopWatchingEncodes: () => void;
  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    stopWatchingEncodes = onEncodeQueuePause((paused) => { encodesPaused = paused; });
  });
  afterEach(() => {
    stopWatchingEncodes();
    vi.unstubAllGlobals();
  });
  /** Crosses the load's paint barrier: a task, then one animation frame, then a task. */
  const paint = async () => {
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0));
    frames.shift()!(0);
  };

  it("yields for modal paint before realization and stays loading through the first frame", async () => {
    const progress: Array<{ value: number; phase: string }> = [];
    const realize = vi.fn();
    const collect = vi.fn(async () => undefined);
    const whenModelsReady = vi.fn(async () => undefined);
    const warmShaders = vi.fn(async () => undefined);
    let present!: () => void;
    const presentFirstFrame = vi.fn(() => new Promise<void>((resolve) => { present = resolve; }));
    const task = runSceneViewportBlockingLoad({
      signal: new AbortController().signal,
      realize,
      collect,
      whenModelsReady,
      warmShaders,
      presentFirstFrame,
      onProgress: (value, phase) => progress.push({ value, phase }),
    });
    expect(realize).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
    expect(encodesPaused).toBe(true);
    await paint();
    await vi.waitFor(() => expect(progress.at(-1)?.value).toBe(90));
    expect(progress.at(-1)).toEqual({ value: 90, phase: "Presenting First Frame" });
    expect(presentFirstFrame).not.toHaveBeenCalled();
    await paint();
    await vi.waitFor(() => expect(presentFirstFrame).toHaveBeenCalledOnce());
    expect(encodesPaused).toBe(true);
    present();
    await task;
    expect(encodesPaused).toBe(false);
    expect(progress).toEqual([
      { value: 0, phase: "Preparing Scene" },
      { value: 10, phase: "Collecting Assets" },
      { value: 20, phase: "Realizing Scene" },
      { value: 45, phase: "Loading Models" },
      { value: 70, phase: "Compiling Shaders" },
      { value: 90, phase: "Presenting First Frame" },
      { value: 100, phase: "Presenting First Frame" },
    ]);
  });

  it("presents without another paint once the load has run for frames since its dialog painted", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const presentFirstFrame = vi.fn(async () => undefined);
    const task = runSceneViewportBlockingLoad({
      signal: new AbortController().signal,
      realize: () => { now += 50; },
      collect: async () => undefined,
      whenModelsReady: async () => undefined,
      warmShaders: async () => undefined,
      presentFirstFrame,
      onProgress: () => {},
    });
    await paint();
    await task;
    expect(presentFirstFrame).toHaveBeenCalledOnce();
    expect(frames).toEqual([]);
  });

  it("waits for chunked realization after collection before inspecting model readiness", async () => {
    let finish!: () => void;
    const order: string[] = [];
    const whenModelsReady = vi.fn(async () => {});
    const task = runSceneViewportBlockingLoad({
      signal: new AbortController().signal,
      collect: async () => { order.push("collect"); },
      realize: () => { order.push("realize"); return new Promise<void>((resolve) => { finish = resolve; }); },
      whenModelsReady,
      warmShaders: async () => {},
      presentFirstFrame: async () => {},
      onProgress: () => {},
    });
    await paint();
    await vi.waitFor(() => expect(order).toEqual(["collect", "realize"]));
    expect(whenModelsReady).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    await paint();
    await task;
    expect(whenModelsReady).toHaveBeenCalledOnce();
  });

  it.each(["realize", "collect", "whenModelsReady", "warmShaders", "presentFirstFrame"] as const)(
    "rejects %s failures without reporting ready", async (stage) => {
      const failure = new Error("Scene resource failed");
      const onProgress = vi.fn();
      let pausedWhileFailing: boolean | undefined;
      const options = {
        signal: new AbortController().signal,
        realize: () => {},
        collect: async () => {},
        whenModelsReady: async () => {},
        warmShaders: async () => {},
        presentFirstFrame: async () => {},
        onProgress,
        [stage]: () => { pausedWhileFailing = encodesPaused; throw failure; },
      };
      const task = runSceneViewportBlockingLoad(options);
      const result = expect(task).rejects.toBe(failure);
      await paint();
      if (stage === "presentFirstFrame") {
        await vi.waitFor(() => expect(frames).toHaveLength(1));
        await paint();
      }
      await result;
      expect(onProgress.mock.calls.some(([value]) => value === 100)).toBe(false);
      // Encodes wait while the failing stage runs and resume once the load has failed.
      expect(pausedWhileFailing).toBe(true);
      expect(encodesPaused).toBe(false);
    },
  );

  it("does not warm, present, or report progress after an obsolete asset batch resolves", async () => {
    const controller = new AbortController();
    let finishCollection!: () => void;
    const collect = vi.fn(() => new Promise<void>((resolve) => { finishCollection = resolve; }));
    const whenModelsReady = vi.fn(async () => {});
    const warmShaders = vi.fn(async () => {});
    const presentFirstFrame = vi.fn(async () => {});
    const onProgress = vi.fn();
    const task = runSceneViewportBlockingLoad({
      signal: controller.signal, realize: () => {}, collect, whenModelsReady,
      warmShaders, presentFirstFrame, onProgress,
    });
    const result = expect(task).rejects.toMatchObject({ name: "AbortError" });
    await paint();
    await vi.waitFor(() => expect(collect).toHaveBeenCalledOnce());
    expect(encodesPaused).toBe(true);
    controller.abort();
    // Cancelling resumes encodes before the abandoned collection settles.
    expect(encodesPaused).toBe(false);
    const progressCount = onProgress.mock.calls.length;
    finishCollection();
    await result;
    expect(encodesPaused).toBe(false);
    expect(whenModelsReady).not.toHaveBeenCalled();
    expect(warmShaders).not.toHaveBeenCalled();
    expect(presentFirstFrame).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(progressCount);
  });

  it("skips the redundant initial paint barrier when dialogAlreadyPainted is true", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const collect = vi.fn(async () => { now += 50; });
    const presentFirstFrame = vi.fn(async () => undefined);
    await runSceneViewportBlockingLoad({
      signal: new AbortController().signal,
      dialogAlreadyPainted: true,
      collect,
      realize: () => undefined,
      whenModelsReady: async () => undefined,
      warmShaders: async () => undefined,
      presentFirstFrame,
      onProgress: () => {},
    });
    expect(collect).toHaveBeenCalledOnce();
    expect(presentFirstFrame).toHaveBeenCalledOnce();
    expect(frames).toEqual([]);
  });
});
