import { describe, expect, it, vi } from "vitest";
import { createSceneLoadReadiness, waitForSceneLoadingPaint, type SceneLoadProgress } from "./scene-load-readiness";
import { RenderScheduler } from "./render-scheduler";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function fixture() {
  const handle = {
    whenEditorModelsReady: vi.fn(async () => {}),
    whenMaterialTexturesReady: vi.fn(async () => {}),
    prewarmSceneMaterials: vi.fn(async () => {}),
    presentFirstFrame: vi.fn(async () => {}),
  };
  const activate = vi.fn();
  const onReady = vi.fn();
  const onFailed = vi.fn();
  const readiness = createSceneLoadReadiness({ handle, activate, onReady, onFailed });
  const command = (type: string, sceneLoadId = 1) => ({ type, sceneAssetGuid: "scene", sceneLoadId });
  return { handle, activate, onReady, onFailed, readiness, command };
}

describe("runtime scene readiness", () => {
  it("waits for the complete assignment batch, textures, shaders and first frame before acknowledgement", async () => {
    const { handle, readiness, onReady, command } = fixture();
    const textures = deferred();
    const presentation = deferred();
    handle.whenMaterialTexturesReady.mockReturnValueOnce(textures.promise);
    handle.presentFirstFrame.mockReturnValueOnce(presentation.promise);
    readiness.receive(command("activeScene"));
    readiness.receive(command("assignMesh"));
    await Promise.resolve();
    expect(handle.whenEditorModelsReady).not.toHaveBeenCalled();
    readiness.receive(command("sceneRealized"));
    readiness.receive(command("sceneRealized"));
    await vi.waitFor(() => expect(handle.whenMaterialTexturesReady).toHaveBeenCalledOnce());
    expect(handle.prewarmSceneMaterials).not.toHaveBeenCalled();
    textures.resolve();
    await vi.waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledOnce());
    expect(onReady).not.toHaveBeenCalled();
    presentation.resolve();
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ sceneAssetGuid: "scene", sceneLoadId: 1 }));
    expect(handle.whenEditorModelsReady).toHaveBeenCalledOnce();
  });

  it("ignores the previous same-scene batch while the replacement finishes", async () => {
    const { handle, readiness, onReady, activate, command } = fixture();
    const oldTextures = deferred();
    handle.whenMaterialTexturesReady.mockReturnValueOnce(oldTextures.promise);
    readiness.receive(command("activeScene"));
    readiness.receive(command("sceneRealized"));
    await vi.waitFor(() => expect(handle.whenMaterialTexturesReady).toHaveBeenCalledOnce());
    readiness.receive(command("activeScene", 2));
    readiness.receive(command("activeScene", 1));
    readiness.receive(command("sceneRealized", 1));
    readiness.receive(command("sceneRealized", 2));
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    oldTextures.resolve();
    await oldTextures.promise;
    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ sceneLoadId: 2 }));
    expect(handle.prewarmSceneMaterials).toHaveBeenCalledOnce();
    expect(activate).toHaveBeenCalledTimes(2);
  });

  it.each(["activate", "models", "textures", "shaders", "frame"] as const)(
    "reports %s failure without successful acknowledgement", async (stage) => {
      const { handle, readiness, onReady, onFailed, activate, command } = fixture();
      const failure = new Error("Scene resource unavailable");
      if (stage === "activate") activate.mockImplementationOnce(() => { throw failure; });
      if (stage === "models") handle.whenEditorModelsReady.mockRejectedValueOnce(failure);
      if (stage === "textures") handle.whenMaterialTexturesReady.mockRejectedValueOnce(failure);
      if (stage === "shaders") handle.prewarmSceneMaterials.mockRejectedValueOnce(failure);
      if (stage === "frame") handle.presentFirstFrame.mockRejectedValueOnce(failure);
      readiness.receive(command("activeScene"));
      readiness.receive(command("sceneRealized"));
      await vi.waitFor(() => expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ sceneLoadId: 1 }), failure));
      expect(onReady).not.toHaveBeenCalled();
    },
  );

  it("reports the main Scene's progress through its models, textures, shaders and first frame, rising and short of 1 until it is ready", async () => {
    const reported: number[] = [];
    const at: Record<string, number | undefined> = {};
    const mark = (name: string) => { at[name] = reported.at(-1); };
    const readiness = createSceneLoadReadiness({
      handle: {
        whenEditorModelsReady: async (_owner, onProgress) => { onProgress?.({ done: 1, total: 2 }); mark("half the models"); onProgress?.({ done: 2, total: 2 }); },
        whenMaterialTexturesReady: async (_owner, onProgress) => { mark("models"); onProgress?.({ done: 3, total: 6 }); mark("half the textures"); },
        prewarmSceneMaterials: async (_owner, onProgress) => {
          mark("textures");
          onProgress?.({ done: 0, total: 10 });
          onProgress?.({ done: 10, total: 10 });
          mark("known shaders");
          // The passes ask for programs as they go: the total grows with the work done.
          for (let done = 11; done <= 40; done += 1) onProgress?.({ done, total: done });
          mark("passes' shaders");
        },
        presentFirstFrame: async () => { mark("shaders"); },
      },
      activate: vi.fn(),
      onProgress: (scene, progress) => { expect(scene).toMatchObject({ sceneAssetGuid: "scene", sceneLoadId: 1 }); reported.push(progress); },
      onReady: () => mark("ready"), onFailed: vi.fn(),
    });
    readiness.receive({ type: "activeScene", sceneAssetGuid: "scene", sceneLoadId: 1 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "scene", sceneLoadId: 1 });
    await vi.waitFor(() => expect(at.ready).toBeDefined());
    const order = ["half the models", "models", "half the textures", "textures", "known shaders", "passes' shaders", "shaders"];
    for (let index = 1; index < order.length; index += 1) expect(at[order[index]!], order[index]).toBeGreaterThan(at[order[index - 1]!]!);
    expect(reported).toEqual([...reported].sort((left, right) => left - right));
    expect(reported.at(-1)).toBeLessThan(1);
  });

  it("reports no progress for a Scene Layer's load or for a Scene another load replaced", async () => {
    const onProgress = vi.fn();
    const models = deferred();
    const late: Array<() => void> = [];
    const readiness = createSceneLoadReadiness({
      handle: {
        whenEditorModelsReady: async (_owner, report) => { late.push(() => report?.({ done: 1, total: 1 })); await models.promise; },
        whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: async () => {},
      },
      activate: vi.fn(), onProgress, onReady: vi.fn(), onFailed: vi.fn(),
    });
    readiness.receive({ type: "activeScene", sceneAssetGuid: "scene", sceneLoadId: 1 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "scene", sceneLoadId: 1 });
    readiness.receive({ type: "sceneLayerLoading", layerId: "hud", layerLoadId: 1, assetGuid: "hud-asset" });
    readiness.receive({ type: "sceneLayerRealized", layerId: "hud", layerLoadId: 1 });
    await vi.waitFor(() => expect(late).toHaveLength(2));
    readiness.receive({ type: "activeScene", sceneAssetGuid: "scene", sceneLoadId: 2 });
    for (const report of late) report();
    models.resolve();
    await Promise.resolve();
    expect(onProgress).not.toHaveBeenCalled();
    readiness.dispose();
  });

  it("disposal suppresses pending warming failures and prevents late presentation", async () => {
    const { handle, readiness, onReady, onFailed, command } = fixture();
    const shaders = deferred();
    handle.prewarmSceneMaterials.mockReturnValueOnce(shaders.promise);
    readiness.receive(command("activeScene"));
    readiness.receive(command("sceneRealized"));
    await vi.waitFor(() => expect(handle.prewarmSceneMaterials).toHaveBeenCalledOnce());
    readiness.dispose();
    shaders.reject(new Error("Obsolete scene was disposed"));
    await Promise.resolve();
    expect(handle.presentFirstFrame).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });
});


describe("blocking runtime loading host", () => {
  it("shows the shader warm-up's counts, then the first frame", async () => {
    const shown: string[] = [];
    const readiness = createSceneLoadReadiness({
      handle: {
        whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {},
        prewarmSceneMaterials: async (_owner, onProgress) => { onProgress?.({ done: 0, total: 2 }); onProgress?.({ done: 2, total: 2 }); },
        presentFirstFrame: async () => {},
      },
      loading: {
        acquire: () => () => {}, paint: async () => {}, painted: () => {},
        progress: (state) => shown.push(state ? `${state.phase}${state.count ? ` ${state.count.done}/${state.count.total}` : ""}` : "closed"),
      },
      activate: vi.fn(), onReady: vi.fn(), onFailed: vi.fn(),
    });
    const identity = { sceneAssetGuid: "scene", sceneLoadId: 1 };
    readiness.receive({ type: "sceneLoading", ...identity });
    readiness.receive({ type: "activeScene", ...identity });
    readiness.receive({ type: "sceneRealized", ...identity });
    await vi.waitFor(() => expect(shown.at(-1)).toBe("closed"));
    expect(shown.slice(shown.indexOf("Compiling Shaders"))).toEqual([
      "Compiling Shaders", "Compiling Shaders 0/2", "Compiling Shaders 2/2", "Presenting First Frame", "closed",
    ]);
  });

  it("acquires before paint, activates after teardown, and holds normal drawing through the permitted first frame", async () => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    const paint = deferred();
    const frame = deferred();
    const painted = vi.fn();
    const progress = vi.fn();
    const activate = vi.fn();
    const onReady = vi.fn();
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: () => frame.promise },
      loading: { acquire: () => scheduler.acquireObstruction(), progress, paint: vi.fn().mockReturnValueOnce(paint.promise).mockResolvedValue(undefined), painted },
      activate, onReady, onFailed: vi.fn(),
    });
    const identity = { sceneAssetGuid: "scene", sceneLoadId: 1 };
    readiness.receive({ type: "sceneLoading", ...identity });
    expect(progress).toHaveBeenCalledWith({ ...identity, phase: "Preparing Scene", progress: 0 });
    expect(scheduler.shouldRender()).toBe(false);
    expect(activate).not.toHaveBeenCalled();
    expect(painted).not.toHaveBeenCalled();
    paint.resolve();
    await vi.waitFor(() => expect(painted).toHaveBeenCalledOnce());
    readiness.receive({ type: "activeScene", ...identity });
    readiness.receive({ type: "activeScene", ...identity });
    readiness.receive({ type: "sceneRealized", ...identity });
    await vi.waitFor(() => expect(progress).toHaveBeenCalledWith({ ...identity, phase: "Presenting First Frame", progress: 90 }));
    expect(activate).toHaveBeenCalledOnce();
    expect(scheduler.shouldRender()).toBe(false);
    expect(scheduler.canPresentLoadingFrame()).toBe(true);
    const siblingBlocker = scheduler.acquireObstruction();
    frame.resolve();
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(progress).toHaveBeenLastCalledWith(null);
    expect(scheduler.shouldRender()).toBe(false);
    readiness.dispose();
    siblingBlocker();
    expect(scheduler.shouldRender()).toBe(true);
    scheduler.setObstructed(true);
    const next = scheduler.acquireObstruction();
    next();
    next();
    expect(scheduler.shouldRender()).toBe(false);
  });

  it("cancels an obsolete paint without acknowledging it or clearing its replacement's UI", async () => {
    const paints = [deferred(), deferred()];
    const signals: AbortSignal[] = [];
    const states: Array<SceneLoadProgress | null> = [];
    const painted = vi.fn();
    const failed = vi.fn();
    const release = vi.fn();
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: async () => {} },
      loading: { acquire: () => release, progress: (state) => states.push(state), paint: (signal) => { signals.push(signal); return paints[signals.length - 1]!.promise; }, painted },
      activate: vi.fn(), onReady: vi.fn(), onFailed: failed,
    });
    readiness.receive({ type: "sceneLoading", sceneAssetGuid: "same", sceneLoadId: 1 });
    readiness.receive({ type: "sceneLoading", sceneAssetGuid: "same", sceneLoadId: 2 });
    expect(signals[0]!.aborted).toBe(true);
    paints[0]!.resolve();
    await Promise.resolve();
    expect(painted).not.toHaveBeenCalled();
    expect(states).not.toContain(null);
    paints[1]!.resolve();
    await vi.waitFor(() => expect(painted).toHaveBeenCalledWith(expect.objectContaining({ sceneLoadId: 2 })));
    readiness.dispose();
    expect(release).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toBeNull();
    expect(failed).not.toHaveBeenCalled();
  });

  it("routes the current runtime deadline failure to Stop while retaining the blocker and suppressing late paint", async () => {
    const paint = deferred();
    const release = vi.fn();
    const painted = vi.fn();
    const failed = vi.fn();
    const activate = vi.fn();
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: async () => {} },
      loading: { acquire: () => release, progress: vi.fn(), paint: () => paint.promise, painted },
      activate, onReady: vi.fn(), onFailed: failed,
    });
    const identity = { sceneAssetGuid: "same", sceneLoadId: 2 };
    readiness.receive({ type: "sceneLoading", ...identity });
    readiness.receive({ type: "sceneLoadFailed", sceneAssetGuid: "same", sceneLoadId: 1, message: "Obsolete" });
    expect(failed).not.toHaveBeenCalled();
    readiness.receive({ type: "sceneLoadFailed", ...identity, message: "Loading deadline" });
    expect(failed).toHaveBeenCalledWith(expect.objectContaining(identity), expect.objectContaining({ message: "Loading deadline" }));
    expect(release).not.toHaveBeenCalled();
    paint.resolve();
    await Promise.resolve();
    readiness.receive({ type: "activeScene", ...identity });
    expect(painted).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    readiness.dispose();
    expect(release).toHaveBeenCalledOnce();
  });
});


describe("independent scene owners", () => {
  it("acknowledges only the current layer's painted loading state and reports its failure before removal", async () => {
    const paints = [deferred(), deferred()];
    const layerPainted = vi.fn();
    const layerReady = vi.fn();
    const failure = vi.fn();
    const release = vi.fn();
    let paintIndex = 0;
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {},
        prewarmSceneMaterials: async () => {}, presentFirstFrame: async () => {} },
      loading: { acquire: () => release, progress: vi.fn(), painted: vi.fn(), layerPainted,
        paint: () => paints[paintIndex++]!.promise },
      activate: vi.fn(), onReady: vi.fn(), onLayerReady: layerReady, onFailed: failure,
    });
    try {
      readiness.receive({ type: "sceneLayerLoading", layerId: "layer", layerLoadId: 1, assetGuid: "overlay" });
      expect(layerPainted).not.toHaveBeenCalled();
      readiness.receive({ type: "sceneLayerLoading", layerId: "layer", layerLoadId: 2, assetGuid: "overlay" });
      paints[0]!.resolve();
      await Promise.resolve();
      expect(layerPainted).not.toHaveBeenCalled();
      readiness.receive({ type: "sceneLayerLoadFailed", layerId: "layer", layerLoadId: 1, message: "Old deadline" });
      expect(failure).not.toHaveBeenCalled();
      readiness.receive({ type: "sceneLayerLoadFailed", layerId: "layer", layerLoadId: 2, message: "Current deadline" });
      expect(failure).toHaveBeenCalledWith(expect.objectContaining({ layer: { layerId: "layer", layerLoadId: 2 } }),
        expect.objectContaining({ message: "Current deadline" }));
      expect(release).toHaveBeenCalledOnce();
      readiness.receive({ type: "sceneLayerRemove", layerId: "layer" });
      expect(release).toHaveBeenCalledTimes(2);
      paints[1]!.resolve();
      readiness.receive({ type: "sceneLayerRealized", layerId: "layer", layerLoadId: 2 });
      await Promise.resolve();
      expect(layerPainted).not.toHaveBeenCalled();
      expect(layerReady).not.toHaveBeenCalled();
    } finally { readiness.dispose(); }
  });

  it("acknowledges a ready layer while the world waits, then the world once its first frame presents", async () => {
    const models = deferred();
    const states: Array<SceneLoadProgress | null> = [];
    const ready: string[] = [];
    const owners: Array<string | undefined> = [];
    const paint = vi.fn(async () => {});
    const readiness = createSceneLoadReadiness({
      handle: {
        whenEditorModelsReady: (owner) => { owners.push(owner?.layerId); return owner ? Promise.resolve() : models.promise; },
        whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: async () => {},
      },
      loading: { acquire: () => () => {}, painted: () => {}, progress: (state) => { states.push(state); }, paint },
      activate: () => {}, onReady: () => ready.push("world"), onLayerReady: (layer) => ready.push(layer.layerId),
      onFailed: (_owner, error) => { throw error; },
    });
    readiness.receive({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "world", sceneLoadId: 1 });
    readiness.receive({ type: "sceneLayerLoading", layerId: "global", layerLoadId: 2, assetGuid: "overlay" });
    readiness.receive({ type: "sceneLayerRealized", layerId: "global", layerLoadId: 2 });
    await vi.waitFor(() => expect(ready).toEqual(["global"]));
    expect(owners).toEqual([undefined, "global"]);
    expect(states.at(-1)?.sceneAssetGuid).toBe("world");
    expect(states).not.toContain(null);
    models.resolve();
    await vi.waitFor(() => expect(ready).toEqual(["global", "world"]));
    expect(states.at(-1)).toBeNull();
    // Only the layer's load paints: it departs from nothing the session's first Scene had to hide.
    expect(paint).toHaveBeenCalledOnce();
    readiness.dispose();
  });

  /** A session's first Scene whose world is presented and its game told, but not on screen yet. */
  async function awaitingWorld() {
    const shown = new Map([1, 2].map((sceneLoadId) => [sceneLoadId, deferred()]));
    const states: Array<string | null> = [];
    const onReady = vi.fn(() => { states.push("ready"); });
    const onFailed = vi.fn();
    const readiness = createSceneLoadReadiness({
      handle: {
        whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: async () => {},
        whenWorldShown: (sceneLoadId) => shown.get(sceneLoadId)!.promise,
      },
      loading: { acquire: () => () => {}, painted: () => {}, paint: async () => {}, progress: (state) => { states.push(state && `${state.sceneLoadId} ${state.phase}`); } },
      activate: () => {}, onReady, onFailed,
    });
    const load = async (sceneLoadId: number) => {
      const ready = onReady.mock.calls.length;
      readiness.receive({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId });
      readiness.receive({ type: "sceneRealized", sceneAssetGuid: "world", sceneLoadId });
      await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(ready + 1));
    };
    /** Shows a load's world and gives what is reported by then. */
    const show = async (sceneLoadId: number) => {
      shown.get(sceneLoadId)!.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return states;
    };
    await load(1);
    return { readiness, states, onFailed, load, show };
  }

  it("tells the game its Scene is ready once it presents, and reports the load over only once the world shows", async () => {
    const { states, readiness, show } = await awaitingWorld();
    expect(states.slice(-2)).toEqual(["1 Presenting First Frame", "ready"]);
    expect(states).not.toContain(null);
    expect((await show(1)).slice(-2)).toEqual(["ready", null]);
    readiness.dispose();
  });

  it("reports a layer that loads while the world waits to show, then the world again", async () => {
    const { states, readiness, show } = await awaitingWorld();
    readiness.receive({ type: "sceneLayerLoading", layerId: "hud", layerLoadId: 5, assetGuid: "overlay" });
    expect(states.at(-1)).toBe("5 Preparing Scene");
    readiness.receive({ type: "sceneLayerRealized", layerId: "hud", layerLoadId: 5 });
    await vi.waitFor(() => expect(states.at(-1)).toBe("1 Presenting First Frame"));
    expect(states).not.toContain(null);
    expect((await show(1)).at(-1)).toBeNull();
    readiness.dispose();
  });

  it("reports no end for a load that another replaces, or that fails, while its world waits to show", async () => {
    const replaced = await awaitingWorld();
    await replaced.load(2);
    expect(await replaced.show(1)).not.toContain(null);
    expect((await replaced.show(2)).at(-1)).toBeNull();
    replaced.readiness.dispose();
    const failed = await awaitingWorld();
    failed.readiness.receive({ type: "sceneLoadFailed", sceneAssetGuid: "world", sceneLoadId: 1, message: "Begin Play failed" });
    expect(failed.onFailed).toHaveBeenCalledOnce();
    expect(await failed.show(1)).not.toContain(null);
    failed.readiness.dispose();
    expect(failed.states.at(-1)).toBeNull();
  });

  it("finishes a hosted layer's load through Clear Scene Layers and cancels every other", async () => {
    const frame = deferred();
    const held = new Set<number>();
    let holds = 0;
    const layerReady = vi.fn();
    const failure = vi.fn();
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {}, presentFirstFrame: () => frame.promise },
      loading: { acquire: () => { const id = ++holds; held.add(id); return () => held.delete(id); }, painted: () => {}, progress: () => {}, paint: async () => {} },
      activate: () => {}, onReady: () => {}, onLayerReady: layerReady, onFailed: failure,
    });
    const load = (layerId: string, layerLoadId: number, host?: object) => {
      readiness.receive({ type: "sceneLayerLoading", layerId, layerLoadId, assetGuid: "overlay" });
      readiness.receive({ type: "sceneLayerCreate", layerId, assetGuid: "overlay", ...(host ? { host } : {}) });
    };
    load("bar", 1, {});
    load("hud", 2);
    readiness.receive({ type: "sceneLayerRealized", layerId: "hud", layerLoadId: 2 });
    readiness.receive({ type: "sceneLayerClear" });
    expect([...held]).toEqual([1]);
    readiness.receive({ type: "sceneLayerRealized", layerId: "bar", layerLoadId: 1 });
    frame.resolve();
    await vi.waitFor(() => expect(layerReady).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(layerReady.mock.calls).toEqual([[{ layerId: "bar", layerLoadId: 1 }]]);
    expect(failure).not.toHaveBeenCalled();
    expect(held.size).toBe(0);
    readiness.dispose();
  });

  it("does not acknowledge a removed layer's delayed frame or a world disposed while it presents", async () => {
    const frame = deferred();
    const worldFrame = deferred();
    const layerReady = vi.fn();
    const worldReady = vi.fn();
    const failure = vi.fn();
    let loading = true;
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {},
        presentFirstFrame: (owner) => owner ? frame.promise : worldFrame.promise },
      loading: { acquire: () => () => {}, painted: () => {}, progress: (state) => { loading = state !== null; }, paint: async () => {} },
      activate: () => {}, onReady: worldReady, onLayerReady: layerReady, onFailed: failure,
    });
    readiness.receive({ type: "sceneLayerLoading", layerId: "old", layerLoadId: 1, assetGuid: "overlay" });
    readiness.receive({ type: "sceneLayerRealized", layerId: "old", layerLoadId: 1 });
    await vi.waitFor(() => expect(loading).toBe(true));
    readiness.receive({ type: "sceneLayerRemove", layerId: "old" });
    frame.resolve();
    readiness.receive({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "world", sceneLoadId: 1 });
    await Promise.resolve();
    readiness.dispose();
    worldFrame.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(layerReady).not.toHaveBeenCalled();
    expect(worldReady).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });

  it("waits for one paint when a load departs from a shown Scene and none for a session's first Scene", async () => {
    const paint = vi.fn(async () => {});
    const painted = vi.fn();
    const onReady = vi.fn();
    const readiness = createSceneLoadReadiness({
      handle: { whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {}, prewarmSceneMaterials: async () => {},
        presentFirstFrame: async () => {} },
      loading: { acquire: () => () => {}, progress: () => {}, paint, painted },
      activate: () => {}, onReady, onFailed: (_scene, error) => { throw error; },
    });
    readiness.receive({ type: "activeScene", sceneAssetGuid: "first", sceneLoadId: 1 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "first", sceneLoadId: 1 });
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(paint).not.toHaveBeenCalled();
    readiness.receive({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
    await vi.waitFor(() => expect(painted).toHaveBeenCalledOnce());
    expect(paint).toHaveBeenCalledOnce();
    readiness.receive({ type: "activeScene", sceneAssetGuid: "next", sceneLoadId: 2 });
    readiness.receive({ type: "sceneRealized", sceneAssetGuid: "next", sceneLoadId: 2 });
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(2));
    expect(paint).toHaveBeenCalledOnce();
    readiness.dispose();
  });
});

describe("the loading paint", () => {
  it("crosses one animation frame and settles in a task after it, once UI work queued before it has run", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    try {
      const order: string[] = [];
      // A UI commit scheduled before the barrier (React commits in a posted-message task).
      const ui = new MessageChannel();
      ui.port1.onmessage = () => { order.push("ui"); ui.port1.close(); };
      ui.port2.postMessage(undefined);
      const painted = waitForSceneLoadingPaint(new AbortController().signal).then(() => order.push("painted"));
      await vi.waitFor(() => expect(frames).toHaveLength(1));
      expect(order).toEqual(["ui"]);
      frames[0]!(0);
      // Not inside the frame's callbacks, which run before its paint.
      await Promise.resolve();
      expect(order).toEqual(["ui"]);
      await painted;
      expect(order).toEqual(["ui", "painted"]);
      expect(frames).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects with the reason and requests no frame once cancelled", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    try {
      const controller = new AbortController();
      const paint = waitForSceneLoadingPaint(controller.signal);
      controller.abort(new Error("superseded"));
      await expect(paint).rejects.toThrow("superseded");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(frames).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
