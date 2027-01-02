import { describe, expect, it, vi } from "vitest";
import { controlTransferables, type ControlMessage } from "@haptic/bridge";
import type { Text2DGlyphRequest } from "@haptic/core";
import type { CommandSourceLoader, EngineHandle } from "@haptic/render";
import type { GameWorkerHost } from "./game-worker-host";
import type { PlaySessionOptions } from "./play-session-types";
import { TEXTURE_COVERAGE } from "../testing/play-source-coverage";

const measured = vi.hoisted(() => ({ requests: [] as Text2DGlyphRequest[][], none: false }));
vi.mock("@haptic/render", () => ({
  measureText2DGlyphs: (requests: Text2DGlyphRequest[]) => {
    measured.requests.push(requests);
    if (measured.none) return null;
    return { glyphs: Object.fromEntries(requests.map((request) => [request.stack, [{ [request.ch]: [200, 80, 20] }, {}, {}, {}]])), pixel: {} };
  },
}));

const { createPlaySourceTracker } = await import("./play-session-sources");
const { PlayAssetPreparationError, PlayScriptCompileError } = await import("./play-asset-problems");

function tracker(options: Partial<PlaySessionOptions> = {}) {
  const posted: ControlMessage[] = [];
  let stopped = false;
  const sources = createPlaySourceTracker({
    options: options as PlaySessionOptions,
    handle: {} as EngineHandle,
    worker: () => ({ postControl: (control: ControlMessage) => posted.push(control) }) as unknown as GameWorkerHost,
    runtime: () => null,
    stopped: () => stopped,
    loadControl: () => { throw new Error("unused"); },
  });
  return { sources, posted, stop: () => { stopped = true; } };
}

describe("Play source tracker: 2D Text glyph requests", () => {
  const request: Text2DGlyphRequest = { stack: "Body", pixelSize: 0, ch: "☃", variant: 0 };

  it("measures the glyphs the game worker asked for after the requesting tick and sends them back", async () => {
    measured.requests = []; measured.none = false;
    const { sources, posted } = tracker();
    expect(sources.receive({ type: "requestText2DGlyphs", requests: [request] })).toBe(true);
    // Never inside the tick that asked.
    expect(measured.requests).toEqual([]);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(measured.requests).toEqual([[request]]);
    expect(posted[0]).toEqual({ type: "loadText2DGlyphs", table: { glyphs: { Body: [{ "☃": [200, 80, 20] }, {}, {}, {}] }, pixel: {} } });
  });

  it("sends nothing when this page measures none, or once Play has stopped", async () => {
    measured.requests = []; measured.none = true;
    const none = tracker();
    none.sources.receive({ type: "requestText2DGlyphs", requests: [request] });
    await vi.waitFor(() => expect(measured.requests).toHaveLength(1));
    await Promise.resolve();
    expect(none.posted).toEqual([]);
    measured.requests = []; measured.none = false;
    const stopped = tracker();
    stopped.sources.receive({ type: "requestText2DGlyphs", requests: [request] });
    stopped.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(measured.requests).toEqual([]);
    expect(stopped.posted).toEqual([]);
  });
});

describe("Play source tracker: the triangles of Models that are ground for a Dynamic NavMesh", () => {
  it("hands over copies, so that the next Play finds the cooked mesh whole, and null for a Model without any", async () => {
    const cooked = { positions: new Float32Array([0, 1, 2]), indices: new Uint16Array([0]) };
    const { sources, posted } = tracker({ cookComplexCollision: async (guid) => guid === "rock" ? cooked : null });
    expect(sources.receive({ type: "requestModelTriangles", assetGuid: "rock" })).toBe(true);
    expect(posted).toEqual([]);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    sources.receive({ type: "requestModelTriangles", assetGuid: "sand" });
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    expect(posted).toEqual([{ type: "loadModelTriangles", assetGuid: "rock", mesh: cooked }, { type: "loadModelTriangles", assetGuid: "sand", mesh: null }]);
    const buffers = controlTransferables(posted[0]!)!;
    expect(buffers).toHaveLength(2);
    expect(buffers.some((buffer) => buffer === cooked.positions.buffer || buffer === cooked.indices.buffer)).toBe(false);
  });
});

describe("Play source tracker: failed load requests", () => {
  const widget = { placeholder: false, path: "assets/Widget.class.hasset", header: { guid: "widget", name: "Widget", type: "Class" } };
  const registry = {
    getByGuid: (guid: string) => (guid === "widget" ? widget : undefined),
    getByPath: (path: string) => (path === widget.path ? widget : undefined),
  } as unknown as ConstructorParameters<typeof PlayScriptCompileError>[0];
  const stale = (nodeId: string, message: string) => ({ severity: "error" as const, code: "member.missing_function", message,
    assetGuid: widget.path, graphId: "graph:assets/Widget.class.hasset", nodeId });

  const CATALOG = [{ guid: "hud", type: "SceneLayer", name: "HUD_Main" }] as unknown as PlaySessionOptions["assetCatalog"];
  const failedResult = async (error: unknown, assetCatalog: PlaySessionOptions["assetCatalog"] | null = CATALOG) => {
    const { sources, posted } = tracker({ ...(assetCatalog ? { assetCatalog } : {}), acquireAssetSources: vi.fn(async () => { throw error; }) });
    expect(sources.receive({ type: "assetPreload", preloadId: "load-1", ownerId: "rt-1", assetGuids: ["hud"], priority: "gameplay" })).toBe(true);
    await vi.waitFor(() => expect(posted.some((control) => control.type === "assetPreloadResult")).toBe(true));
    return posted.find((control) => control.type === "assetPreloadResult");
  };

  it("reports a compile failure with the requested assets by name and each compile error at its node, never the requester's id", async () => {
    const compile = new PlayScriptCompileError(registry, [
      stale("call-appear", "Widget no longer has the function Trigger Appear. Choose another function or delete the node"),
      stale("call-hide", "Widget no longer has the function Hide. Choose another function or delete the node"),
    ]);
    const reason = 'Class "Widget" does not compile. Widget no longer has the function Trigger Appear. 1 more compile error.';
    const error = new PlayAssetPreparationError(`Asset preparation for rt-1 failed: ${compile.message}`,
      { assets: 'Scene Layer "HUD_Main"', reason: compile.message, cause: compile });
    expect(await failedResult(error)).toEqual({
      type: "assetPreloadResult", preloadId: "load-1", success: false, error: reason, assetLabel: 'Scene Layer "HUD_Main"',
      sources: [
        { code: "member.missing_function", message: 'Class "Widget" does not compile. Widget no longer has the function Trigger Appear.',
          assetGuid: widget.path, graphId: "graph:assets/Widget.class.hasset", nodeId: "call-appear" },
        { code: "member.missing_function", message: 'Class "Widget" does not compile. Widget no longer has the function Hide.',
          assetGuid: widget.path, graphId: "graph:assets/Widget.class.hasset", nodeId: "call-hide" },
      ],
    });
  });

  it("reports any other failure by its own message, with the requested assets by name and without the requester's id", async () => {
    expect(await failedResult(new Error("The Play asset session is closed."))).toEqual({
      type: "assetPreloadResult", preloadId: "load-1", success: false, error: "The Play asset session is closed.", assetLabel: 'Scene Layer "HUD_Main"' });
    // Without the catalog, which Play leaves out when it cannot say what a package holds.
    expect(await failedResult(new Error("The Play asset session is closed."), null)).toMatchObject({ assetLabel: "an asset of this project" });
  });
});

describe("Play source tracker: load progress", () => {
  /** A load whose files arrive in thirds, one of them told twice, and whose preparation has two steps. */
  function progressing() {
    const posted: ControlMessage[] = [];
    const worker = { postControl: (control: ControlMessage) => posted.push(control) } as unknown as GameWorkerHost;
    let finish!: () => void;
    const prepared = new Promise<void>((resolve) => { finish = resolve; });
    const handle = {
      acquireSceneSources: vi.fn(async (_sources: unknown, options: { onProgress?: (progress: number) => void }) => {
        for (const progress of [0.5, 1]) options.onProgress?.(progress);
        await prepared;
        return () => {};
      }),
    } as unknown as EngineHandle;
    const files = (guids: readonly string[], options: { onProgress?: (progress: number) => void }) => {
      for (const progress of [1 / 3, 2 / 3, 1 / 3, 1]) options.onProgress?.(progress);
      return { sources: {}, coverage: TEXTURE_COVERAGE, required: new Set(guids), release: () => {} };
    };
    const sources = createPlaySourceTracker({
      options: {
        acquireAssetSources: vi.fn(async (guids: string[], options: object) => files(guids, options)),
        acquireSceneSources: vi.fn(async (guid: string, options: object) => ({ ...files([guid], options), scene: { name: guid }, audioReverb: null })),
        getAssetLoadState: () => "ready",
      } as unknown as PlaySessionOptions,
      handle, worker: () => worker, runtime: () => null, stopped: () => false,
      loadControl: () => { throw new Error("unused"); },
    });
    return { sources, posted, finish };
  }
  const rounded = (values: Array<number | undefined>) => values.map((value) => Number(value?.toFixed(3)));
  /** The files take 0 to 0.7, their preparation the rest. */
  const moving = [0.233, 0.467, 0.7, 0.85, 0.99];

  it("moves a preload's handle through its files and their preparation, and to 1 only once it is ready", async () => {
    const { sources, posted, finish } = progressing();
    sources.receive({ type: "assetPreload", preloadId: "level", ownerId: "game", assetGuids: ["level"], priority: "preload" });
    const progress = () => rounded(posted.flatMap((control) => control.type === "assetPreloadResult" && control.success ? [control.progress] : []));
    await vi.waitFor(() => expect(progress()).toEqual(moving));
    finish();
    await vi.waitFor(() => expect(progress()).toEqual([...moving, 1]));
  });

  it("moves the Scene a Change Scene or a stream asked for the same way", async () => {
    const { sources, posted, finish } = progressing();
    sources.receive({ type: "sceneSourceRequested", requestId: 3, assetGuid: "level", consumer: "transition" });
    const progress = () => rounded(posted.flatMap((control) => control.type === "sceneSourceProgress" && control.requestId === 3 ? [control.progress] : []));
    await vi.waitFor(() => expect(progress()).toEqual(moving));
    expect(posted.some((control) => control.type === "sceneSourceResponse")).toBe(false);
    finish();
    await vi.waitFor(() => expect(posted.at(-1)).toMatchObject({ type: "sceneSourceResponse", requestId: 3, scene: { name: "level" } }));
  });
});

describe("Play source tracker: asset load states", () => {
  it("keeps an asset another hold has ready while a preload prepares it again, and when that preload fails", async () => {
    const posted: ControlMessage[] = [];
    const worker = { postControl: (control: ControlMessage) => posted.push(control) } as unknown as GameWorkerHost;
    const handle = { acquireSceneSources: vi.fn(async () => () => {}) } as unknown as EngineHandle;
    const sources = createPlaySourceTracker({
      options: {
        acquireAssetSources: vi.fn(async (guids: readonly string[]) => {
          if (guids.includes("broken")) throw new Error("The file is damaged.");
          return { sources: {}, coverage: TEXTURE_COVERAGE, required: new Set(guids), release: () => {} };
        }),
        getAssetLoadState: () => "ready",
      } as unknown as PlaySessionOptions,
      handle, worker: () => worker, runtime: () => null, stopped: () => false,
      loadControl: () => { throw new Error("unused"); },
    });
    const settled = (preloadId: string) => vi.waitFor(() => expect(posted.some((control) =>
      control.type === "assetPreloadResult" && control.preloadId === preloadId && (control.progress === 1 || !control.success))).toBe(true));
    const states = (guid: string) => posted.flatMap((control) => control.type === "assetLoadStates"
      ? control.states.filter((entry) => entry.guid === guid).map((entry) => entry.state) : []);
    // A Class a live actor holds: spawning it again, or loading it beside a broken asset, never makes it look unloaded.
    sources.receive({ type: "assetPreload", preloadId: "held", ownerId: "enemy-1", assetGuids: ["enemy"], priority: "preload" });
    await settled("held");
    sources.receive({ type: "assetPreload", preloadId: "again", ownerId: "enemy-2", assetGuids: ["enemy"], priority: "preload" });
    await settled("again");
    sources.receive({ type: "assetPreload", preloadId: "mixed", ownerId: "loader", assetGuids: ["enemy", "broken"], priority: "preload" });
    await settled("mixed");
    expect(states("enemy")).toEqual(["loading", "ready"]);
    expect(states("broken").at(-1)).toBe("failed");
  });

  it("says that a preload failed, and that what it requires is unloaded, in a session that cannot ask the storage", async () => {
    const posted: ControlMessage[] = [];
    const worker = { postControl: (control: ControlMessage) => posted.push(control) } as unknown as GameWorkerHost;
    const sources = createPlaySourceTracker({
      options: { acquireAssetSources: vi.fn(async (_guids: readonly string[], { onRequired }: { onRequired?: (guids: ReadonlySet<string>) => void }) => {
        onRequired?.(new Set(["enemy", "skin"]));
        throw new Error("The file is damaged.");
      }) } as unknown as PlaySessionOptions,
      handle: {} as unknown as EngineHandle, worker: () => worker,
      runtime: () => null, stopped: () => false, loadControl: () => { throw new Error("unused"); },
    });
    const states = (guid: string) => posted.flatMap((control) => control.type === "assetLoadStates"
      ? control.states.filter((entry) => entry.guid === guid).map((entry) => entry.state) : []);
    sources.receive({ type: "assetPreload", preloadId: "a", ownerId: "loader", assetGuids: ["enemy"], priority: "preload" });
    await vi.waitFor(() => expect(posted.some((control) => control.type === "assetPreloadResult" && !control.success)).toBe(true));
    expect([states("enemy"), states("skin")]).toEqual([["loading", "failed"], ["loading", "unloaded"]]);
  });

  it("publishes no state a command source load or its release leaves as the runtime holds it", async () => {
    const posted: ControlMessage[] = [];
    const worker = { postControl: (control: ControlMessage) => posted.push(control) } as unknown as GameWorkerHost;
    let loader: CommandSourceLoader | null = null;
    const handle = {
      acquireSceneSources: vi.fn(async () => () => {}),
      setCommandSourceLoader: (next: typeof loader) => { loader = next; },
    } as unknown as EngineHandle;
    // An Item Class and its sprite's texture: the editor's cache holds both once read.
    const required = new Set(["item", "texture"]);
    const sources = createPlaySourceTracker({
      options: {
        acquireAssetSources: vi.fn(async () => ({ sources: {}, coverage: TEXTURE_COVERAGE, required, release: () => {} })),
        getAssetLoadState: () => "ready",
      } as unknown as PlaySessionOptions,
      handle, worker: () => worker, runtime: () => null, stopped: () => false,
      loadControl: () => { throw new Error("unused"); },
    });
    const states = () => posted.flatMap((control) => control.type === "assetLoadStates" ? [control.states] : []);
    sources.receive({ type: "assetPreload", preloadId: "class", ownerId: "rt-1", assetGuids: ["item"], priority: "preload" });
    await vi.waitFor(() => expect(posted.some((control) => control.type === "assetPreloadResult" && control.progress === 1)).toBe(true));
    expect(states().at(-1)).toEqual([{ guid: "item", state: "ready" }, { guid: "texture", state: "ready" }]);
    const published = states().length;
    for (let item = 0; item < 3; item += 1) {
      const release = await loader!(["texture"], { slotId: item, consumer: "item", signal: new AbortController().signal });
      release();
    }
    expect(states().length).toBe(published);
    // Releasing the preload too leaves nothing holding them: only then do their states change.
    sources.receive({ type: "assetPreloadRelease", preloadId: "class" });
    expect(states().slice(published).flat()).toEqual([{ guid: "item", state: "unloaded" }, { guid: "texture", state: "unloaded" }]);
  });

  it("loads an asset saved during Play again for a command, though a held preload covers it", async () => {
    let loader: CommandSourceLoader | null = null, current = true;
    const acquireAssetSources = vi.fn(async (guids: readonly string[]) => ({ sources: {}, required: new Set(guids), coverage: { ...TEXTURE_COVERAGE, current: () => current }, release: () => {} }));
    const posted: ControlMessage[] = [];
    const sources = createPlaySourceTracker({
      options: { acquireAssetSources, getAssetLoadState: () => "ready" } as unknown as PlaySessionOptions,
      handle: { acquireSceneSources: vi.fn(async () => () => {}), setCommandSourceLoader: (next: typeof loader) => { loader = next; } } as unknown as EngineHandle,
      worker: () => ({ postControl: (control: ControlMessage) => posted.push(control) }) as unknown as GameWorkerHost, runtime: () => null, stopped: () => false,
      loadControl: () => { throw new Error("unused"); },
    });
    const command = async () => (await loader!(["texture"], { slotId: 1, consumer: "item", signal: new AbortController().signal }))();
    sources.receive({ type: "assetPreload", preloadId: "class", ownerId: "rt-1", assetGuids: ["texture"], priority: "preload" });
    await vi.waitFor(() => expect(posted).toContainEqual({ type: "assetPreloadResult", preloadId: "class", success: true, progress: 1 }));
    await command();
    expect(acquireAssetSources).toHaveBeenCalledTimes(1);
    current = false;
    await command();
    expect(acquireAssetSources).toHaveBeenCalledTimes(2);
  });

  it("keeps the first Scene's sources until an actor spawned from a Class they made ready holds it itself", async () => {
    const posted: ControlMessage[] = [];
    const worker = { postControl: (control: ControlMessage) => posted.push(control) } as unknown as GameWorkerHost;
    let union = ["card"], prepared!: () => void;
    const releaseInitial = vi.fn(() => { union = []; });
    const sources = createPlaySourceTracker({
      options: {
        acquireAssetSources: vi.fn(async (guids: readonly string[]) => ({ sources: {}, coverage: TEXTURE_COVERAGE, required: new Set(guids), release: () => {} })),
        getSourceControls: () => [{ type: "loadSceneContent", assetGuids: union }],
        releaseInitialSources: releaseInitial,
        getAssetLoadState: () => "ready",
      } as unknown as PlaySessionOptions,
      handle: { acquireSceneSources: vi.fn(() => new Promise<() => void>((resolve) => { prepared = () => resolve(() => {}); })), releaseInitialSources: () => {} } as unknown as EngineHandle,
      worker: () => worker, runtime: () => null, stopped: () => false,
      loadControl: () => ({ type: "load" }) as Extract<ControlMessage, { type: "load" }>,
    });
    sources.sceneReady("first");
    // A global Scene Layer's actor spawns the Class as the Scene changes: its own hold is still preparing.
    sources.receive({ type: "assetPreload", preloadId: "card", ownerId: "card-1", assetGuids: ["card"], priority: "gameplay" });
    await vi.waitFor(() => expect(prepared).toBeTypeOf("function"));
    sources.releaseInitialSources();
    expect(releaseInitial).not.toHaveBeenCalled();
    union = ["card", "held"];
    prepared();
    await vi.waitFor(() => expect(releaseInitial).toHaveBeenCalledTimes(1));
    expect(posted).toContainEqual({ type: "assetPreloadResult", preloadId: "card", success: true, progress: 1 });
    sources.releaseInitialSources();
    expect(releaseInitial).toHaveBeenCalledTimes(1);
  });

  it("unloads what only the first Scene held once another Scene replaces it", async () => {
    const posted: ControlMessage[] = [];
    const worker = { postControl: (control: ControlMessage) => posted.push(control) } as unknown as GameWorkerHost;
    // The session's union names every asset the live preparations hold; the editor's cache keeps what it read.
    let union = ["enemy", "shared", "game-instance"];
    const sources = createPlaySourceTracker({
      options: {
        getSourceControls: () => [{ type: "loadSceneContent", assetGuids: union }],
        releaseInitialSources: () => { union = ["shared", "boss", "game-instance"]; },
        getAssetLoadState: () => "ready",
      } as unknown as PlaySessionOptions,
      handle: { acquireSceneSources: vi.fn(async () => () => {}), releaseInitialSources: () => {} } as unknown as EngineHandle,
      worker: () => worker, runtime: () => null, stopped: () => false,
      loadControl: () => ({ type: "load" }) as Extract<ControlMessage, { type: "load" }>,
    });
    const states = (guid: string) => posted.flatMap((control) => control.type === "assetLoadStates"
      ? control.states.filter((entry) => entry.guid === guid).map((entry) => entry.state) : []);
    sources.sceneReady("first");
    expect(states("enemy")).toEqual(["ready"]);
    await sources.prepareSources({ sources: {}, coverage: TEXTURE_COVERAGE, required: new Set(["shared", "boss"]), release: () => {} }, new AbortController().signal, true);
    sources.releaseInitialSources();
    // Spawning the first Scene's Class now has to load it again.
    expect(states("enemy")).toEqual(["ready", "unloaded"]);
    expect(states("shared")).toEqual(["ready"]);
    expect(states("game-instance")).toEqual(["ready"]);
    expect(states("boss").at(-1)).toBe("ready");
  });
});
