import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultScene } from "@haptic/core";
import { RenderScheduler, type EngineHandle, type SceneLoadProgress } from "@haptic/render";
import type { SessionDiagnosticAggregator } from "@haptic/runtime";
import type { ControlMessage } from "@haptic/bridge";
import { createPlaySceneReadiness } from "./play-scene-readiness";
import type { GameWorkerHost } from "./game-worker-host";
import type { PlaySourceTracker } from "./play-session-sources";
import type { PlaySessionOptions } from "./play-session-types";

const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
});
function flushAnimationFrame() {
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) callback(0);
}
afterEach(() => {
  frames.clear();
  vi.unstubAllGlobals();
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

/** A running Play's readiness over a real scheduler that draws every frame, and an engine whose end-frames the test fires. */
function playReadiness() {
  const scheduler = new RenderScheduler();
  scheduler.setAlwaysRender(true);
  const endFrame = new Set<() => void>();
  const layerFrame = deferred();
  const handle = {
    engine: {
      onEndFrameObservable: {
        add: (callback: () => void) => (endFrame.add(callback), callback),
        remove: (callback: () => void) => { endFrame.delete(callback); },
      },
    },
    scheduler,
    whenEditorModelsReady: () => Promise.resolve(),
    whenMaterialTexturesReady: () => Promise.resolve(),
    prewarmSceneMaterials: () => Promise.resolve(),
    presentFirstFrame: (owner?: { layerId: string }) => owner ? layerFrame.promise : Promise.resolve(),
    loadScene() {},
    applySceneEnvironment() {},
    resetAudioSession() {},
    resetParticleSession() {},
  } as unknown as EngineHandle;
  const loading: Array<SceneLoadProgress | null> = [];
  const controls: ControlMessage[] = [];
  const runtime = { notifySceneLayerLoadingPainted: vi.fn(), notifySceneLayerReady: vi.fn(), notifySceneLoadingPainted: vi.fn(), notifySceneLoadProgress: vi.fn(), notifySceneModelsReady: vi.fn() };
  const hostDiagnostics = { push: vi.fn() };
  const readiness = createPlaySceneReadiness({
    handle,
    options: { sceneAssetGuid: "world", scene: createDefaultScene(), onSceneLoading: (state: SceneLoadProgress | null) => { loading.push(state); } } as unknown as PlaySessionOptions,
    sources: { sessionSourcesReady: Promise.resolve(), preparedScenes: new Map(), preparedSceneReverbs: new Map(), sceneReady() {} } as unknown as PlaySourceTracker,
    hostDiagnostics: hostDiagnostics as unknown as SessionDiagnosticAggregator,
    worker: () => ({ postControl: (control: ControlMessage) => controls.push(control) }) as unknown as GameWorkerHost,
    runtime: () => runtime as never,
  });
  const fireEndFrame = () => { for (const callback of [...endFrame]) callback(); };
  return { scheduler, readiness, loading, controls, runtime, layerFrame, fireEndFrame, endFrame, hostDiagnostics };
}

describe("Play Scene readiness", () => {
  it("keeps the game drawing while a Scene Layer spawned mid-game loads, and acknowledges its paint after an engine frame", async () => {
    const { scheduler, readiness, loading, controls, runtime, layerFrame, fireEndFrame, hostDiagnostics } = playReadiness();
    readiness.receive({ type: "sceneLayerLoading", layerId: "hud", layerLoadId: 1, assetGuid: "hud-scene" });
    expect(loading.at(-1)).toEqual({ sceneAssetGuid: "hud-scene", sceneLoadId: 1, layerId: "hud", layerLoadId: 1, phase: "Preparing Scene", progress: 0 });
    // No loading obstruction: ordinary game frames keep presenting.
    expect(scheduler.shouldRender()).toBe(true);
    expect(controls.filter((control) => control.type === "sceneLayerLoadingPainted")).toEqual([]);
    fireEndFrame();
    await vi.waitFor(() => expect(controls).toContainEqual({ type: "sceneLayerLoadingPainted", layerId: "hud", layerLoadId: 1 }));
    expect(runtime.notifySceneLayerLoadingPainted).toHaveBeenCalledWith("hud", 1);
    readiness.receive({ type: "sceneLayerRealized", layerId: "hud", layerLoadId: 1 });
    await vi.waitFor(() => expect(loading.at(-1)).toMatchObject({ layerId: "hud", phase: "Presenting First Frame" }));
    expect(scheduler.shouldRender()).toBe(true);
    layerFrame.resolve();
    await vi.waitFor(() => expect(controls).toContainEqual({ type: "sceneLayerReady", layerId: "hud", layerLoadId: 1 }));
    expect(loading.at(-1)).toBeNull();
    expect(hostDiagnostics.push).not.toHaveBeenCalled();
    readiness.dispose();
  });

  it("tells the game how far the main Scene's models, textures and shaders are, and nothing for a Scene Layer", async () => {
    const { readiness, controls, runtime, layerFrame } = playReadiness();
    readiness.receive({ type: "sceneLayerLoading", layerId: "hud", layerLoadId: 1, assetGuid: "hud-scene" });
    readiness.receive({ type: "sceneLayerRealized", layerId: "hud", layerLoadId: 1 });
    layerFrame.resolve();
    await vi.waitFor(() => expect(controls).toContainEqual({ type: "sceneLayerReady", layerId: "hud", layerLoadId: 1 }));
    expect(controls.some((control) => control.type === "sceneLoadProgress")).toBe(false);
    readiness.receive({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "world", sceneLoadId: 1 });
    const progress = () => controls.flatMap((control) => control.type === "sceneLoadProgress" ? [control.progress] : []);
    // Textures, shaders and the first frame each begin past the last.
    await vi.waitFor(() => expect(controls).toContainEqual({ type: "sceneModelsReady", sceneAssetGuid: "world", sceneLoadId: 1 }));
    expect(progress().length).toBeGreaterThanOrEqual(3);
    expect(progress()).toEqual([...progress()].sort((left, right) => left - right));
    expect(progress().at(-1)).toBeLessThan(1);
    expect(runtime.notifySceneLoadProgress.mock.calls).toEqual(progress().map((value) => ["world", 1, value]));
    readiness.dispose();
  });

  it("acknowledges a Change Scene's paint without an engine frame once two animation frames pass, as paused Play draws none", async () => {
    const { scheduler, readiness, controls, runtime, endFrame, hostDiagnostics } = playReadiness();
    readiness.receive({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
    expect(scheduler.shouldRender()).toBe(true);
    flushAnimationFrame();
    flushAnimationFrame();
    await vi.waitFor(() => expect(controls).toContainEqual({ type: "sceneLoadingPainted", sceneAssetGuid: "next", sceneLoadId: 2 }));
    expect(runtime.notifySceneLoadingPainted).toHaveBeenCalledWith("next", 2);
    expect(endFrame.size).toBe(0);
    expect(hostDiagnostics.push).not.toHaveBeenCalled();
    readiness.dispose();
  });

  it("shows the first Scene as it was loaded again, not as Play started with it", () => {
    const started = createDefaultScene(), saved = { ...createDefaultScene(), actors: [] };
    const loadScene = vi.fn(), releaseInitialSources = vi.fn();
    const preparedScenes = new Map<string, unknown>();
    const readiness = createPlaySceneReadiness({
      handle: { loadScene, applySceneEnvironment() {}, resetAudioSession() {}, resetParticleSession() {}, engine: {} } as unknown as EngineHandle,
      options: { sceneAssetGuid: "world", scene: started, acquireSceneSources: vi.fn() } as unknown as PlaySessionOptions,
      sources: { preparedScenes, preparedSceneReverbs: new Map(), releaseInitialSources } as unknown as PlaySourceTracker,
      hostDiagnostics: { push: vi.fn() } as unknown as SessionDiagnosticAggregator, worker: () => null, runtime: () => null,
    });
    readiness.receive({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
    preparedScenes.set("world", saved);
    readiness.receive({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 2 });
    expect(loadScene.mock.lastCall![0]).toBe(saved);
    expect(releaseInitialSources).not.toHaveBeenCalled();
    readiness.dispose();
  });
});
