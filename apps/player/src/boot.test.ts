import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createActor, createText2DComponent, createDefaultWaterDefinition, createDefaultScene, createDefaultRenderTargetCaptureProperties, DEFAULT_RENDER_PROJECT_SETTINGS,
  SaveGameService, createSaveStorageClient, type SaveGameConfiguration, type SaveGameStorage, type Text2DFontMetricsTable, type Text2DLayoutFonts,
  mergeText2DLayoutFonts, normalizeRenderSettings,
} from "@haptic/core";
import { encodePackedAudioAsset, encodePackedModelAsset } from "@haptic/assets";
import { ANIM_POSE_OUTPUT_NODE_ID, createDefaultAnimGraph } from "@haptic/anim-graph";
import { defaultPlayerIndexHtml, exportGame, packedContentFromGame, packedSourceControls } from "@haptic/exporter";
import * as debugMemory from "./debug-memory-loader";
import * as rendering from "@haptic/render";
import * as runtimes from "@haptic/runtime";
import { replacedWait } from "@haptic/runtime/test-support/ended-waits";
import type { BridgeHostMessage, BridgeWorkerMessage, CommandMessage, GameFrameSource } from "@haptic/bridge";
import type { AbstractEngine } from "@babylonjs/core";
import { loadGameFromFiles } from "./artifact";
import { startPlayer, type PlayerBootHandle } from "./boot";
import { startPlayerWithEngine } from "./player-engine";
import { createPlayerWorkerHost } from "./worker-host";
import * as inputs from "@haptic/input/dom";
const attachInputCapture = inputs.attachInputCapture;

class TestWorker {
  static instances: TestWorker[] = [];
  static failPost = false;
  /** Whether a stopped worker reports its game's end by itself, as the game worker does. */
  static endsGame = true;
  readonly messages: BridgeHostMessage[] = [];
  onmessage: ((event: MessageEvent<BridgeWorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  terminate = vi.fn(() => { this.terminated = true; });
  constructor() { TestWorker.instances.push(this); }
  postMessage(message: BridgeHostMessage) {
    if (TestWorker.failPost) throw new Error("Worker transport unavailable");
    this.messages.push(message);
    if (TestWorker.endsGame && message.channel === "control" && message.payload.type === "stop")
      queueMicrotask(() => this.command({ channel: "command", payload: { type: "runtimeStopped" } }));
  }
  command(payload: BridgeWorkerMessage & { channel: "command" }) {
    this.onmessage?.({ data: payload } as MessageEvent<BridgeWorkerMessage>);
  }
}

const sessions: PlayerBootHandle[] = [];
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;

beforeEach(() => {
  TestWorker.instances = [];
  TestWorker.failPost = false;
  TestWorker.endsGame = true;
  vi.stubGlobal("Worker", TestWorker);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
});

afterEach(() => {
  sessions.splice(0).forEach((session) => session.stop());
  document.body.replaceChildren();
  frames.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function flushFrames(count: number) {
  for (let i = 0; i < count; i++) {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(performance.now());
  }
}

/** The merged asset load state the worker's runtime holds for `guid` (it merges each publish). */
function publishedState(worker: TestWorker, guid: string) {
  let state: string | undefined;
  for (const message of worker.messages) {
    if (message.channel !== "control" || message.payload.type !== "assetLoadStates") continue;
    state = message.payload.states.find(entry => entry.guid === guid)?.state ?? state;
  }
  return state;
}

/**
 * `withAudio` adds a "jump" Audio asset outside the startup closure; `"attenuated"` gives it the "near" Sound
 * Attenuation, whose Custom falloff follows the "fade" Float Curve.
 */
const FADE_CURVE = {
  Keys: [
    { Time: 0, Value: 0.5, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
    { Time: 1, Value: 0.25, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
  ],
  Before: "constant",
  After: "constant",
};

async function fixture(withWater = false, saveGame?: SaveGameConfiguration, withAudio: boolean | "attenuated" = false) {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const scene = { ...createDefaultScene(), actors: [] };
  const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", scripts: [], renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
    ...(saveGame ? { saveGame, physicsWorld: "2d" as const } : {}),
    assets: [{ guid: "world", type: "Scene", sceneGuid: "world", name: "World", assetPath: "assets/Levels/World.scene.hasset", requiredDependencies: withWater ? ["water"] : [], bytes: new TextEncoder().encode(JSON.stringify(scene)) }, ...(withWater ? [{ guid: "water", type: "Water", sceneGuid: "world", bytes: new TextEncoder().encode(JSON.stringify(createDefaultWaterDefinition())) }] : []),
      ...(withAudio === true ? [{ guid: "jump", type: "Audio", sceneGuid: "world", bytes: encodePackedAudioAsset({ volume: 1 }, new Uint8Array([1, 2, 3, 4])) }] : []),
      ...(withAudio === "attenuated" ? [
        { guid: "jump", type: "Audio", sceneGuid: "world", requiredDependencies: ["near"], bytes: encodePackedAudioAsset({ volume: 1, soundAttenuationGuid: "near" }, new Uint8Array([1, 2, 3, 4])) },
        { guid: "near", type: "SoundAttenuation", sceneGuid: "world", requiredDependencies: ["fade"], bytes: encode({ innerRadius: 1, maxRadius: 10, falloff: "custom", falloffCurveGuid: "fade" }) },
        { guid: "fade", type: "FloatCurve", sceneGuid: "world", requiredDependencies: [], bytes: encode({ curve: FADE_CURVE }) },
      ] : [])] });
  if (!packed.ok) throw new Error("Fixture export failed");
  const game = await loadGameFromFiles(packed.value.files);
  const root = document.createElement("div");
  root.id = "player-root";
  const canvas = document.createElement("canvas");
  root.append(canvas);
  document.body.append(root);
  const endFrame = new Set<() => void>();
  let gameFrame = 0;
  const handle = {
    engine: { onEndFrameObservable: { add: (callback: () => void) => (endFrame.add(callback), callback), remove: (callback: () => void) => { endFrame.delete(callback); } } },
    loadScene: vi.fn(),
    acquireSceneSources: vi.fn(async () => () => {}), releaseInitialSources: vi.fn(), setCommandSourceLoader: vi.fn<(loader: rendering.CommandSourceLoader | null) => void>(),
    applySceneEnvironment: vi.fn(),
    resize: vi.fn(), setSize: vi.fn(), dispose: vi.fn(), whenReleased: vi.fn(async () => {}),
    applyCommand: vi.fn(), pushSnapshot: vi.fn(), setPaused: vi.fn(), releaseSnapshotFrame: vi.fn(),
    // The view's game-frame cadence: each animation frame runs one tick around the frame's sample.
    attachGameFrames: (source: GameFrameSource | null) => {
      cancelAnimationFrame(gameFrame);
      if (!source) return;
      const frame = (now: number) => {
        source.beforeSample(now);
        source.afterSample(now);
        gameFrame = requestAnimationFrame(frame);
      };
      gameFrame = requestAnimationFrame(frame);
    },
    setGameTimePaused: vi.fn(), setGameInputEnabled: vi.fn(), ownsGamePointer: () => false, publishSceneLayerSize: vi.fn(),
    captureFrame: vi.fn(async () => ({ version: 1 })), cancelFrameCapture: vi.fn(),
    prepareSceneStream: vi.fn(async (_slots: readonly number[], _signal: AbortSignal, progress?: (value: number) => void) => { progress?.(1); }),
    setSceneStreamingPaused: vi.fn(),
    playVisualStates: () => [], playMeshMaterialNames: () => [], isFreeCamEnabled: () => false,
    whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {},
    prewarmSceneMaterials: async () => {}, presentFirstFrame: vi.fn(async () => {}),
    actorName: (slotId: number) => slotId === 12 ? "Crate" : undefined,
    unlockAudio: async () => {},
    scheduler: { invalidate: vi.fn(), acquireObstruction: vi.fn(() => () => {}), stats: () => ({ renderedFps: 0 }), gameFrameIntervalMs: () => 1000 / 60 },
  };
  vi.spyOn(rendering, "createGameEngine").mockReturnValue(handle as unknown as rendering.EngineHandle);
  let input: inputs.InputCaptureHandle | undefined;
  vi.spyOn(inputs, "attachInputCapture").mockImplementation((...args) => (input = attachInputCapture(...args)));
  const fireEndFrame = () => { for (const callback of [...endFrame]) callback(); };
  return { game, canvas, root, handle, input: () => input!, fireEndFrame };
}

async function backendFixture() {
  const value = await fixture();
  const owner: rendering.EngineSession = {
    engine: { runRenderLoop: vi.fn(), stopRenderLoop: vi.fn() } as unknown as AbstractEngine,
    dispose: vi.fn(() => { expect(value.handle.dispose).toHaveBeenCalledOnce(); }),
  };
  vi.spyOn(rendering, "createEngineSession").mockResolvedValue(owner);
  return { ...value, owner };
}

/** The Engine goes once its view's Scene release settles, after Stop returns. */
async function expectEngineReleased(owner: rendering.EngineSession) {
  await vi.waitFor(() => expect(owner.dispose).toHaveBeenCalledOnce());
  expect(vi.mocked(owner.dispose).mock.results[0]?.type).toBe("return");
}

describe("player startup and Stop ownership", () => {
  it("boots on the worker the launch prewarmed, and replaces one that failed before the boot", async () => {
    const first = await fixture();
    const loads = (worker: TestWorker) => worker.messages.filter(entry => entry.channel === "control" && entry.payload.type === "load").length;
    const healthy = createPlayerWorkerHost();
    const session = startPlayer({ game: first.game, canvas: first.canvas, worker: healthy });
    expect(TestWorker.instances).toHaveLength(1);
    expect(loads(TestWorker.instances[0]!)).toBe(1);
    await session.stop().ended;
    expect(TestWorker.instances[0]!.terminated).toBe(true);

    // Its failure arrived before the boot attached a handler: a fresh worker runs the game instead.
    const failed = createPlayerWorkerHost();
    const dead = TestWorker.instances[1]!;
    dead.onerror?.({ message: "Module failed to load" } as ErrorEvent);
    const second = await fixture();
    sessions.push(startPlayer({ game: second.game, canvas: second.canvas, worker: failed }));
    expect(dead.terminated).toBe(true);
    expect(loads(dead)).toBe(0);
    expect(TestWorker.instances).toHaveLength(3);
    expect(loads(TestWorker.instances[2]!)).toBe(1);
  });

  it("puts the keyboard back on the game when the page around its frame returns it, but not over a text field in use", async () => {
    const { game, canvas } = await fixture();
    const session = startPlayer({ game, canvas, previewDiagnostics: true });
    sessions.push(session);
    // The browser takes the focus off a frame's element as the page around the frame takes the keyboard (the console).
    canvas.blur();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(canvas);
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(field);
    field.remove();
    session.stop();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    ["an iPad", "Macintosh; Intel Mac OS X 10_15_7", 5, "automatic", { frameCap: 0, frameCapAutomatic: true }],
    ["a Mac", "Macintosh; Intel Mac OS X 10_15_7", 0, "automatic", { frameCap: 0, frameCapAutomatic: true }],
    ["an iPad, with Display Refresh Rate chosen", "Macintosh; Intel Mac OS X 10_15_7", 5, 0, { frameCap: 0, frameCapAutomatic: false }],
    ["an iPad, with 30 chosen", "Macintosh; Intel Mac OS X 10_15_7", 5, 30, { frameCap: 30, frameCapAutomatic: false }],
  ] as const)("starts the view and the game at Play Frame Cap's rate for %s", async (_device, platform, maxTouchPoints, setting, expected) => {
    const { game, canvas } = await fixture();
    game.manifest.playFrameCap = setting;
    vi.stubGlobal("navigator", { userAgent: `Mozilla/5.0 (${platform}) AppleWebKit/605.1.15`, maxTouchPoints, getGamepads: () => [] });
    sessions.push(startPlayer({ game, canvas }));
    expect(vi.mocked(rendering.createGameEngine).mock.calls[0]![1]).toMatchObject({ frameCap: expected.frameCap });
    const loads = TestWorker.instances[0]!.messages.flatMap((entry) => entry.channel === "control" && entry.payload.type === "load" ? [entry.payload] : []);
    expect(loads).toMatchObject([expected]);
  });

  it.each([
    ["the page an exported game and Preview Build open", () => readFileSync(path.resolve(process.cwd(), "apps/player/index.html"), "utf8")],
    ["the page an export writes without a built player", defaultPlayerIndexHtml],
  ])("lists prints under Stats in the overlay column of %s, so an opened Stats never stands behind them", async (_which, html) => {
    const { game, canvas } = await fixture();
    const page = new DOMParser().parseFromString(html(), "text/html");
    const column = document.importNode(page.getElementById("player-overlays")!, true);
    canvas.parentElement!.append(column);
    sessions.push(startPlayer({ game, canvas }));
    TestWorker.instances[0]!.command({ channel: "command", payload: { type: "print", message: "Hello", key: "", duration: 5, color: { x: 1, y: 1, z: 1, w: 1 }, frameId: 1 } });
    const stats = column.querySelector('[data-testid="player-hud"]')!;
    const prints = column.querySelector<HTMLElement>('[data-testid="print-overlay"]')!;
    expect(prints.textContent).toBe("Hello");
    expect(stats.compareDocumentPosition(prints) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(prints.style.position).toBe("");
  });

  it("awaits the correlated Preview pause boundary before render-only capture and neutralizes modal gamepad input", async () => {
    const { game, canvas, handle, input } = await fixture();
    game.manifest.bundleDebugger = true;
    const session = startPlayer({ game, canvas, previewDiagnostics: true });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    const boundary = () => {
      const message = [...worker.messages].reverse().find(entry => entry.channel === "control" && entry.payload.type === "sessionBoundary");
      if (message?.channel !== "control" || message.payload.type !== "sessionBoundary") throw new Error("Missing boundary request");
      return message.payload;
    };
    const acknowledge = (paused: boolean, requestId = boundary().requestId) => worker.command({ channel: "command", payload: {
      type: "sessionBoundaryResult", sessionGeneration: 0, requestId, success: true, paused,
      pauseReasons: paused ? ["user"] : [], tickIndex: 14, sceneAssetGuid: "world", sceneLoadId: 1, commandRevision: 2,
    } });
    acknowledge(false);
    await Promise.resolve();
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: true } });
    expect(boundary().action).toEqual({ kind: "resetInput" });
    const capture = session.previewDiagnostics!.captureFrame(new AbortController().signal);
    acknowledge(true, boundary().requestId - 1);
    await Promise.resolve();
    expect(handle.captureFrame).not.toHaveBeenCalled();
    acknowledge(true);
    await capture;
    expect(handle.setGameTimePaused).toHaveBeenLastCalledWith(true);
    expect(handle.captureFrame).toHaveBeenCalledTimes(1);
    expect(worker.messages.some(entry => entry.channel === "control" && entry.payload.type === "setPaused")).toBe(false);

    const pad = { index: 0, axes: [0.8], buttons: [{ value: 1 }] };
    vi.stubGlobal("navigator", { getGamepads: () => [pad] });
    input().pollGamepads();
    input().ring.drain();
    const suppress = session.previewDiagnostics!.setEditorInputSuppressed(true);
    acknowledge(true);
    await suppress;
    expect(handle.setGameInputEnabled).toHaveBeenLastCalledWith(false);
    // The pad first appeared while paused: the game never saw it, so nothing of it is sent, its held values least of all.
    expect(input().ring.drain().filter(event => event.kind === "gamepad")).toEqual([]);
    const restore = session.previewDiagnostics!.setEditorInputSuppressed(false);
    acknowledge(false);
    await restore;
    input().ring.drain();
    input().pollGamepads();
    expect(input().ring.drain()).toContainEqual({ kind: "gamepad", tick: 1, gamepadIndex: 0, axes: [0], buttons: [0] });
    pad.axes[0] = 0; pad.buttons[0]!.value = 0;
    input().pollGamepads(); input().ring.drain();
    pad.axes[0] = 0.8; pad.buttons[0]!.value = 1;
    input().pollGamepads();
    expect(input().ring.drain()).toContainEqual({ kind: "gamepad", tick: 1, gamepadIndex: 0, axes: [0.8], buttons: [1] });
  });

  it("releases the view freeze and input hold of a failed Preview boundary", async () => {
    const { game, canvas, handle } = await fixture();
    game.manifest.bundleDebugger = true;
    const session = startPlayer({ game, canvas, previewDiagnostics: true });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    const reject = () => {
      const message = [...worker.messages].reverse().find(entry => entry.channel === "control" && entry.payload.type === "sessionBoundary");
      if (message?.channel !== "control" || message.payload.type !== "sessionBoundary") throw new Error("Missing boundary request");
      worker.command({ channel: "command", payload: { type: "sessionBoundaryResult", sessionGeneration: 0, requestId: message.payload.requestId,
        success: false, reason: "Runtime busy", paused: false, pauseReasons: [], tickIndex: 0, sceneAssetGuid: "world", sceneLoadId: 1, commandRevision: 0 } });
    };
    // Resuming from app inactivity freezes the view until the runtime answers.
    window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } }));
    window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } }));
    expect(handle.setPaused).toHaveBeenLastCalledWith(true);
    reject();
    await vi.waitFor(() => expect(handle.setPaused).toHaveBeenLastCalledWith(false));
    expect(handle.setGameInputEnabled).toHaveBeenLastCalledWith(true);
    // A failed editor input reset ends its transition instead of holding input.
    const restore = session.previewDiagnostics!.setEditorInputSuppressed(false);
    expect(handle.setGameInputEnabled).toHaveBeenLastCalledWith(false);
    reject();
    await expect(restore).rejects.toThrow("Runtime busy");
    expect(handle.setGameInputEnabled).toHaveBeenLastCalledWith(true);
  });

  it("does not report a Preview boundary that Stop cancelled as a console error", async () => {
    const { game, canvas } = await fixture();
    game.manifest.bundleDebugger = true;
    const commands: Array<{ type: string } & Record<string, unknown>> = [];
    const session = startPlayer({ game, canvas, previewDiagnostics: true, onConsoleEvent: (command) => commands.push(command) });
    sessions.push(session);
    vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.onCompileHold!(true);
    expect(TestWorker.instances[0]!.messages.some(entry => entry.channel === "control" && entry.payload.type === "sessionBoundary")).toBe(true);
    session.stop();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(commands.filter(command => command.type === "log" && command.severity === "error")).toEqual([]);
  });

  it("logs a rejection that nobody handled, but not the end of a wait that Code started without await", async () => {
    const { game, canvas } = await fixture();
    const errors: unknown[] = [];
    sessions.push(startPlayer({ game, canvas, onConsoleEvent: (command) => { if (command.type === "log" && command.severity === "error") errors.push(command.message); } }));
    const reject = (reason: unknown) => { const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect([reject(replacedWait()), reject("broken")]).toEqual([true, false]);
    expect(errors).toEqual(["broken"]);
    // Stop ends every wait, which the browser tells of once the session's own listener is gone.
    sessions.at(-1)!.stop();
    expect([reject(replacedWait()), reject("broken")]).toEqual([true, false]);
  });

  it("logs frames the game answered late once in ten seconds, as a warning, and reports no session problem for it", async () => {
    const { game, canvas, handle } = await fixture();
    // The clock's jump samples Stats too.
    Object.assign(handle, { drawCalls: () => 0, accountedGeometryBytes: () => 0 });
    const commands: Array<{ type: string } & Record<string, unknown>> = [];
    const onDiagnostic = vi.fn();
    const session = startPlayer({ game, canvas, onDiagnostic, onConsoleEvent: (command) => commands.push(command) });
    sessions.push(session);
    const clock = vi.spyOn(performance, "now");
    const start = performance.now();
    const stalls = () => commands.filter((command) => /did not answer frame/.test(String(command.message)));
    // The worker answers none of them: each waits past the watchdog.
    for (const late of [0, 300, 600, 900]) {
      clock.mockReturnValue(start + late);
      flushFrames(1);
    }
    expect(stalls()).toEqual([expect.objectContaining({ type: "log", severity: "warning" })]);
    // A later hang is news again.
    for (const late of [12_000, 12_300]) {
      clock.mockReturnValue(start + late);
      flushFrames(1);
    }
    clock.mockRestore();
    expect(stalls()).toHaveLength(2);
    expect(onDiagnostic).not.toHaveBeenCalled();
  });

  it("stops Preview game time for a render hold without taking input from the game", async () => {
    const { game, canvas, handle } = await fixture();
    game.manifest.bundleDebugger = true;
    const session = startPlayer({ game, canvas, previewDiagnostics: true });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    const boundary = () => {
      const message = [...worker.messages].reverse().find(entry => entry.channel === "control" && entry.payload.type === "sessionBoundary");
      if (message?.channel !== "control" || message.payload.type !== "sessionBoundary") throw new Error("Missing boundary request");
      return message.payload;
    };
    const acknowledge = (pauseReasons: Array<"user" | "rendering">) => worker.command({ channel: "command", payload: {
      type: "sessionBoundaryResult", sessionGeneration: 0, requestId: boundary().requestId, success: true, paused: pauseReasons.length > 0,
      pauseReasons, tickIndex: 3, sceneAssetGuid: "world", sceneLoadId: 1, commandRevision: 0,
    } });
    acknowledge([]);
    await Promise.resolve();
    await vi.waitFor(() => expect(rendering.createGameEngine).toHaveBeenCalled());
    const hold = vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.onCompileHold!;
    hold(true);
    expect(boundary().action).toEqual({ kind: "pause", reason: "rendering", paused: true });
    acknowledge(["rendering"]);
    await vi.waitFor(() => expect(handle.setGameTimePaused).toHaveBeenLastCalledWith(false));
    expect(handle.setGameInputEnabled).toHaveBeenLastCalledWith(true);
    // The console's pause on top of the hold takes input and stops the Engine's own game time.
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: true } });
    acknowledge(["rendering", "user"]);
    await vi.waitFor(() => expect(handle.setGameTimePaused).toHaveBeenLastCalledWith(true));
    expect(handle.setGameInputEnabled).toHaveBeenLastCalledWith(false);
  });

  it("pauses an exported player's runtime for a render hold under its own reason, apart from Pause", async () => {
    const { game, canvas } = await fixture();
    const session = startPlayer({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(frames.size).toBeGreaterThan(0));
    expect(rendering.createGameEngine).toHaveBeenCalled();
    const pauses = () => worker.messages.flatMap(entry => entry.channel === "control" && entry.payload.type === "setPaused" ? [entry.payload] : []);
    const hold = vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.onCompileHold!;
    hold(true);
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: true, reason: "rendering" });
    hold(false);
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: false, reason: "rendering" });
    // The console's pause is a different message, so a hold never resumes it nor it the hold.
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: true } });
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: true });
  });

  it("pauses an exported player's runtime for a hidden page under its own reason, so showing it keeps the console's pause", async () => {
    const { game, canvas, handle } = await fixture();
    const session = startPlayer({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    const pauses = () => worker.messages.flatMap(entry => entry.channel === "control" && entry.payload.type === "setPaused" ? [entry.payload] : []);
    const show = (shown: boolean) => window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: shown } }));
    show(false);
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: true, reason: "lifecycle" });
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: true } });
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: true });
    show(true);
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: false, reason: "lifecycle" });
    expect(handle.setPaused).toHaveBeenLastCalledWith(true);
    // Resumed while hidden, the game's own pause ends at once; the page's holds the view until it shows.
    show(false);
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: false } });
    expect(pauses().at(-1)).toEqual({ type: "setPaused", paused: false });
    expect(handle.setPaused).toHaveBeenLastCalledWith(true);
    show(true);
    expect(handle.setPaused).toHaveBeenLastCalledWith(false);
  });

  it("sends an exported player's held stick again when its Pause ends, with the held button still released", async () => {
    const { game, canvas, input } = await fixture();
    const session = startPlayer({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(frames.size).toBeGreaterThan(0));
    vi.stubGlobal("navigator", { getGamepads: () => [{ index: 0, axes: [1], buttons: [{ value: 1 }] }] });
    input().pollGamepads();
    input().ring.drain();
    // The runtime resets its input when the Pause starts; the steady pad has nothing new to send.
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: true } });
    input().pollGamepads();
    expect(input().ring.drain()).toEqual([]);
    worker.command({ channel: "command", payload: { type: "sessionPaused", paused: false } });
    input().pollGamepads();
    expect(input().ring.drain()).toEqual([{ kind: "gamepad", tick: 1, gamepadIndex: 0, axes: [1], buttons: [0] }]);
  });

  it("reopens a packed player's checkpoint through the real in-process fallback", async () => {
    const files = new Map<string, string>();
    const saveStorage: SaveGameStorage = { read: async (key) => files.get(key) ?? null,
      write: async (key, text) => { files.set(key, text); }, remove: async (key) => { files.delete(key); },
      list: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)), withLock: async (_key, work) => work() };
    const saveGame: SaveGameConfiguration = { projectId: "exported-progress", defaultProfile: "player-two", defaultSlot: "checkpoint",
      definition: { id: "progress", schemaVersion: 1, fields: [{ id: "coins-id", name: "Coins", type: "int", defaultValue: 3 }] } };
    TestWorker.failPost = true;
    const createRuntime = runtimes.createRuntimeFromLoad;
    const create = vi.spyOn(runtimes, "createRuntimeFromLoad").mockImplementation((...args) => {
      const runtime = createRuntime(...args);
      // This persistence test uses the driver's existing software backend;
      // loading a browser WASM physics engine is an independent boundary.
      vi.spyOn(runtime, "loadPhysics").mockResolvedValue(undefined);
      return runtime;
    });
    for (const restart of [false, true]) {
      const { game, canvas, root, fireEndFrame } = await fixture(false, saveGame);
      const commands: Array<{ type: string; [key: string]: unknown }> = [];
      const session = startPlayer({ game, canvas, saveStorage, onConsoleEvent: (command) => commands.push(command) });
      sessions.push(session);
      const runtime = create.mock.results.at(-1)!.value as runtimes.RuntimeDriver;
      const ready = vi.spyOn(runtime, "notifySceneModelsReady");
      await vi.waitFor(() => {
        flushFrames(2);
        fireEndFrame();
        if (!ready.mock.calls.length) throw new Error(JSON.stringify({ phase: root.dataset.sceneLoadPhase,
          commands: commands.map((command) => ({ type: command.type, message: command.message })) }));
      });
      expect(root.dataset.sceneLoading).toBe("false");
      const service = runtime.getSaveGameService()!;
      expect(service).toBeDefined();
      if (!restart) {
        service.getSaveData().Coins = 27;
        expect(await service.saveGame()).toMatchObject({ ok: true, value: { profile: "player-two", slot: "checkpoint" } });
      } else {
        expect(service.getSaveData().Coins).toBe(3);
        expect((await service.loadGame()).ok).toBe(true);
        expect(service.getSaveData().Coins).toBe(27);
      }
      session.stop();
      root.remove();
    }
    expect([...files.keys()].every((key) => key.startsWith("save-games/exported-progress/game/player-two/checkpoint/"))).toBe(true);
  });

  it("moves each character by a clip its script loads on demand as far as its own Model is large, whichever Model's file the clip is from", async () => {
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const model = (importScale: number) => encodePackedModelAsset({ importScale, materialSlots: [], skeletonGuid: "rig" }, new Uint8Array([0x67, 0x6c, 0x54, 0x46]));
    const graph = { ...createDefaultAnimGraph(), skeletonGuid: "rig" }, { nodes, edges } = graph.stateMachine.states[0]!.stateGraph;
    const toOutput = edges.find(({ target }) => target === ANIM_POSE_OUTPUT_NODE_ID)!;
    nodes.push({ id: "slot", type: "anim.pose.slot", position: { x: 0, y: 0 }, data: {} });
    edges.push({ ...toOutput, id: "slot-in", target: "slot", targetHandle: "source" });
    Object.assign(toOutput, { source: "slot", sourceHandle: "pose" });
    const hero = (id: string, assetGuid: string) => createActor(id, id, { classId: "Hero", components: [
      { id: `${id}-anim`, classId: "AnimationGraphComponent", properties: { graphGuid: "graph" } }, { id: `${id}-mesh`, classId: "MeshComponent", properties: { assetGuid } },
    ] });
    const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [{ assetGuid: "hero-class", classId: "Hero", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        source: 'export function onBeginPlay(ctx) { ctx.playSlotAnimation(ctx.self.components[0], "throw", "", 0, 0, 1, 1, 0); }' }],
      assets: [
        { guid: "world", type: "Scene", sceneGuid: "world", bytes: encode({ ...createDefaultScene(), actors: [hero("grown", "adult"), hero("small", "child")] }), requiredDependencies: ["adult", "child", "graph", "hero-class"], dependencies: ["throw"] },
        { guid: "hero-class", type: "Class", sceneGuid: "world", name: "Hero", bytes: encode({ nodes: [], edges: [] }), requiredDependencies: [] },
        { guid: "graph", type: "AnimationGraph3D", sceneGuid: "world", bytes: encode(graph), requiredDependencies: [] },
        { guid: "adult", type: "Model", sceneGuid: "world", bytes: model(100), requiredDependencies: [] },
        { guid: "child", type: "Model", sceneGuid: "world", bytes: model(50), requiredDependencies: [] },
        // A file that holds animations alone. Nothing loads it, or the clip in it, before the script asks.
        { guid: "clips", type: "Model", sceneGuid: "world", bytes: model(7), requiredDependencies: [] },
        { guid: "throw", type: "Animation", sceneGuid: "world", name: "Throw", requiredDependencies: ["clips"], bytes: encode({ clipName: "Throw", modelGuid: "clips", skeletonGuid: "rig", durationMs: 400,
          // It has arrived well before it ends.
          rootMotion: { bone: "hips", track: { durationMs: 400, stepMs: 100, x: [0, 0.5, 0.5, 0.5, 0.5], z: [0, -1, -1, -1, -1], yaw: [0, 0, 0, 0, 0] } } }) },
      ] });
    if (!packed.ok) throw new Error(packed.error);
    const game = await loadGameFromFiles(packed.value.files), { canvas, fireEndFrame } = await fixture();
    expect(packedContentFromGame(game).animClipCatalog.map(({ guid }) => guid).sort()).toEqual(["adult", "child"]);
    TestWorker.failPost = true;
    const createRuntime = runtimes.createRuntimeFromLoad;
    const create = vi.spyOn(runtimes, "createRuntimeFromLoad").mockImplementation((...args) => {
      const runtime = createRuntime(...args);
      vi.spyOn(runtime, "loadPhysics").mockResolvedValue(undefined);
      return runtime;
    });
    sessions.push(startPlayer({ game, canvas }));
    const runtime = create.mock.results.at(-1)!.value as runtimes.RuntimeDriver;
    const travelled = () => ["grown", "small"].map((id) => { const { x, z } = runtime.getWorld().findActor(id)!.transform.position; return [x, z].map((value) => Math.round(value * 1000) / 1000); });
    await vi.waitFor(() => {
      flushFrames(2);
      fireEndFrame();
      expect(travelled()).toEqual([[50, -100], [25, -50]]);
    }, { interval: 10 });
  });

  it("routes exported worker saves through the player's storage host with the same namespace", async () => {
    const files = new Map<string, string>();
    const saveStorage: SaveGameStorage = { read: async (key) => files.get(key) ?? null,
      write: async (key, text) => { files.set(key, text); }, remove: async (key) => { files.delete(key); },
      list: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)), withLock: async (_key, work) => work() };
    const config: SaveGameConfiguration = { projectId: "worker-progress", definition: { id: "progress", schemaVersion: 1,
      fields: [{ id: "coins-id", name: "Coins", type: "int", defaultValue: 0 }] } };
    const { game, canvas } = await fixture(false, config);
    sessions.push(startPlayer({ game, canvas, saveStorage }));
    const worker = TestWorker.instances[0]!;
    const load = worker.messages.find((message) => message.channel === "control" && message.payload.type === "load");
    if (load?.channel !== "control" || load.payload.type !== "load" || !load.payload.saveGame) throw new Error("Save configuration did not reach the worker");
    const client = createSaveStorageClient((request) => worker.command({ channel: "command", payload: { type: "saveStorageRequest", request } }));
    const post = worker.postMessage.bind(worker);
    vi.spyOn(worker, "postMessage").mockImplementation((message) => {
      post(message);
      if (message.channel === "control" && message.payload.type === "saveStorageResponse") client.receive(message.payload.response);
    });
    try {
      const saved = new SaveGameService({ ...load.payload.saveGame, storage: client.storage });
      saved.getSaveData().Coins = 41;
      expect((await saved.saveGame()).ok).toBe(true);
      const reopened = new SaveGameService({ ...config, storage: saveStorage });
      expect((await reopened.loadGame()).ok).toBe(true);
      expect(reopened.getSaveData().Coins).toBe(41);
      const preview = new SaveGameService({ ...config, storage: saveStorage, preview: true });
      expect(await preview.loadGame()).toMatchObject({ ok: false, error: { code: "missing" } });
    } finally { client.dispose(); }
  });

  it.each(["error", "messageerror"] as const)("reports an asynchronous worker %s and releases the player", async (kind) => {
    const { game, canvas, handle, owner } = await backendFixture();
    const onDiagnostic = vi.fn();
    const session = await startPlayerWithEngine({ game, canvas, onDiagnostic });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    if (kind === "error") worker.onerror?.(new ErrorEvent("error", { message: "Worker module could not load" }));
    else worker.onmessageerror?.(new MessageEvent("messageerror"));
    expect(onDiagnostic).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ code: "player.worker.failed", severity: "error" }),
    ]));
    expect(worker.terminated).toBe(true);
    expect(handle.dispose).toHaveBeenCalledOnce();
    await expectEngineReleased(owner);
    expect(frames.size).toBe(0);
    expect(session.stop().diagnostics).toContainEqual(expect.objectContaining({ code: "player.worker.failed" }));
    expect(owner.dispose).toHaveBeenCalledOnce();
  });

  it("shows the error screen with the worker's own stack when the worker fails", async () => {
    const { game, canvas } = await backendFixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.uncaught", severity: "error", frameId: 1,
      message: "<b>x</b> is not a function", stack: "TypeError: <b>x</b> is not a function\n    at tick (worker.js:3:4)" } });
    worker.onerror?.(new ErrorEvent("error", { message: "Uncaught TypeError: <b>x</b> is not a function" }));
    const screen = document.querySelector<HTMLElement>('[data-testid="player-error"]')!;
    expect(screen.hidden).toBe(false);
    expect([...screen.querySelectorAll("p")].map((line) => line.textContent))
      .toEqual(["The game stopped because of an error.", "Uncaught TypeError: <b>x</b> is not a function"]);
    expect(screen.querySelector("b")).toBeNull();
    expect(screen.querySelector('[data-testid="player-error-copy"]')?.textContent).toBe("Copy Error Details");
    expect(screen.querySelector('[data-testid="player-error-details"]')?.textContent)
      .toContain("Failed: game worker\nError: Uncaught TypeError: <b>x</b> is not a function\n");
    expect(screen.querySelector('[data-testid="player-error-details"]')?.textContent)
      .toContain("Worker stack:\nTypeError: <b>x</b> is not a function\n    at tick (worker.js:3:4)\n");
  });

  it("ends a game whose worker raises an error while it loads, with that error, though the worker had started", async () => {
    const { game, canvas, handle } = await backendFixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onDiagnostic = vi.fn();
    sessions.push(await startPlayerWithEngine({ game, canvas, onDiagnostic }));
    const worker = TestWorker.instances[0]!;
    // The worker answers once its module has evaluated, before it handles the start message it was sent.
    worker.onmessage?.({ data: { channel: "ready" } } as MessageEvent<BridgeWorkerMessage>);
    worker.onerror?.(new ErrorEvent("error", { message: "Uncaught Error: the start message is broken" }));
    expect(worker.terminated).toBe(true);
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(onDiagnostic.mock.lastCall![0]).toEqual([{ code: "player.worker.failed", severity: "error", message: "Uncaught Error: the start message is broken" }]);
    const screen = document.querySelector<HTMLElement>('[data-testid="player-error"]')!;
    expect(screen.hidden).toBe(false);
    expect(screen.textContent).toContain("the start message is broken");
  });

  it("reports an uncaught error of a running game's worker once and keeps the game running", async () => {
    const { game, canvas, handle } = await backendFixture();
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    worker.onmessage?.({ data: { channel: "ready" } } as MessageEvent<BridgeWorkerMessage>);
    for (const type of ["activeScene", "sceneRealized"] as const) worker.command({ channel: "command", payload: { type, sceneAssetGuid: "world", sceneLoadId: 1 } });
    // The startup Scene is ready: the game runs.
    await vi.waitFor(() => { flushFrames(1); expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "sceneModelsReady", sceneAssetGuid: "world", sceneLoadId: 1 } }); });
    // The worker's own listener reports the error first; the same error then reaches the page as a worker error event.
    worker.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.uncaught", severity: "error", frameId: 1, message: "late is not a function" } });
    worker.onerror?.(new ErrorEvent("error", { message: "Uncaught TypeError: late is not a function" }));
    expect(worker.terminated).toBe(false);
    expect(handle.dispose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="player-error"]:not([hidden])')).toBeNull();
    const reported = session.stop().diagnostics;
    expect(reported.map(({ code, message, count }) => [code, message, count ?? 1])).toEqual([["runtime.uncaught", "late is not a function", 1]]);
  });

  it.each([
    { name: "a debugger export writes them, each once", bundleDebugger: true, previewDiagnostics: false,
      written: { error: ['[Script] Class "Door" was not found.', "late is not a function", '[Render] No program for actor "Crate".'], warn: ["[Physics] Too many bodies.", "native"], log: ['[Script] opened Scene "Cave" (assets/Cave.scene.hasset)'] } },
    { name: "a release export stays silent, as an Unreal Shipping build does", bundleDebugger: false, previewDiagnostics: false, written: { error: [], warn: ["native"], log: [] } },
    { name: "a Preview Build leaves them to the editor's Output Log and Session Report", bundleDebugger: true, previewDiagnostics: true, written: { error: [], warn: ["native"], log: [] } },
  ])("what the game logs and gets wrong in the browser's console: $name", async ({ bundleDebugger, previewDiagnostics, written }) => {
    const { game, canvas } = await fixture();
    game.manifest.bundleDebugger = bundleDebugger;
    const cave = "7d0c1f52-9a3e-4b7c-8d21-5e6f708192a3";
    game.manifest.assets.push({ ...game.manifest.assets.find((entry) => entry.type === "Scene")!, guid: cave, name: "Cave", assetPath: "assets/Cave.scene.hasset" });
    const spies = { error: vi.spyOn(console, "error"), warn: vi.spyOn(console, "warn"), log: vi.spyOn(console, "log") };
    for (const spy of Object.values(spies)) spy.mockImplementation(() => {});
    sessions.push(startPlayer({ game, canvas, previewDiagnostics }));
    const worker = TestWorker.instances[0]!;
    const log = (severity: "log" | "warning" | "error", category: string, message: string) =>
      worker.command({ channel: "command", payload: { type: "log", severity, category, message, frameId: 1 } });
    log("error", "Script", 'Class "Door" was not found.');
    // The same error for the Session Report, which says that it was logged; and one that no log line went with.
    worker.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.log", severity: "error", message: 'Class "Door" was not found.', frameId: 1, logged: true } });
    worker.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.uncaught", severity: "error", message: "late is not a function", frameId: 1 } });
    log("warning", "Physics", "Too many bodies.");
    log("log", "Script", `opened ${cave}`);
    // The renderer names a mesh by its actor's slot, as on the error screen.
    log("error", "Render", 'No program for "actor-12|mesh-1".');
    // A console line of the game's own code, which the browser shows by itself: from the worker, and on the page.
    log("warning", "console", "from the worker's console");
    console.warn("native");
    expect(Object.fromEntries(Object.entries(spies).map(([method, spy]) => [method, spy.mock.calls.map(([line]) => line as unknown)]))).toEqual(written);
  });

  it("stops on a detected infinite loop and shows the script's stack", async () => {
    const { game, canvas, handle } = await backendFixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    TestWorker.instances[0]!.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.infinite_loop", severity: "error", frameId: 1,
      message: "Infinite loop detected in While Loop", stack: "Error: Infinite loop detected in While Loop\n    at loop (script.js:5:6)" } });
    expect(handle.dispose).toHaveBeenCalledOnce();
    const screen = document.querySelector<HTMLElement>('[data-testid="player-error"]')!;
    expect(screen.querySelectorAll("p")[1]?.textContent).toBe("Infinite loop detected in While Loop");
    expect(screen.querySelector('[data-testid="player-error-details"]')?.textContent)
      .toContain("Failed: game script\nError: Infinite loop detected in While Loop\nError stack:\nError: Infinite loop detected in While Loop\n    at loop (script.js:5:6)\n");
  });

  it("counts the page's memory in a game with the debugger, and never loads the counters in a plain one", async () => {
    const load = vi.spyOn(debugMemory, "loadDebugMemory").mockImplementation(() => import("./debug-memory"));
    const plain = ArrayBuffer, logs: string[] = [];
    const play = async (bundleDebugger: boolean) => {
      const { game, canvas } = await backendFixture();
      game.manifest.bundleDebugger = bundleDebugger;
      const session = await startPlayerWithEngine({ game, canvas, onConsoleEvent: (command) => { if (command.type === "log") logs.push(String(command.message)); } });
      sessions.push(session);
      const worker = TestWorker.instances.at(-1)!;
      for (const payload of [{ type: "setAllocationAccountDebug", enabled: true }, { type: "allocationReport", text: "the worker's table" }]) worker.command({ channel: "command", payload: payload as never });
      return session;
    };
    (await play(false)).stop();
    expect([load.mock.calls.length, logs]).toEqual([0, []]);
    const session = await play(true);
    await vi.waitFor(() => expect(logs).toContain("the worker's table"));
    expect([load.mock.calls.length, globalThis.ArrayBuffer === plain]).toEqual([1, false]);
    session.stop();
    // A stopped game leaves nothing of the counting behind.
    await vi.waitFor(() => expect(globalThis.ArrayBuffer).toBe(plain));
  });

  it("counts a repeated diagnostic on one entry, as Play's Session Report does", async () => {
    const { game, canvas } = await backendFixture();
    const onDiagnostic = vi.fn();
    const session = await startPlayerWithEngine({ game, canvas, onDiagnostic });
    sessions.push(session);
    const post = (frameId: number, nodeId: string) => TestWorker.instances[0]!.command({ channel: "command", payload: {
      type: "diagnostic", code: "runtime.nullAccess", message: `Target on ${nodeId} is empty`, assetGuid: "hero", graphId: "g", nodeId, frameId, severity: "error",
    } });
    for (let frame = 0; frame < 5; frame++) post(frame, "move");
    post(5, "turn");
    expect(onDiagnostic).toHaveBeenCalledTimes(6);
    expect(session.stop().diagnostics.map(({ nodeId, count }) => [nodeId, count ?? 1])).toEqual([["move", 5], ["turn", 1]]);
  });

  it("reports every worker diagnostic but retains a bounded list that keeps the first and newest", async () => {
    const { game, canvas } = await backendFixture();
    const onDiagnostic = vi.fn();
    const session = await startPlayerWithEngine({ game, canvas, onDiagnostic });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    const total = 5000;
    for (let i = 0; i < total; i++) {
      worker.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.uncaught", message: `tick ${i}`, frameId: i, severity: "error" } });
    }
    expect(onDiagnostic).toHaveBeenCalledTimes(total);
    const retained = session.stop().diagnostics.map((entry) => Number(entry.message.slice(5)));
    expect(retained.length).toBeLessThan(total);
    expect(retained[0]).toBe(0);
    expect(retained.at(-1)).toBe(total - 1);
    expect(retained).toEqual([...retained].sort((a, b) => a - b));
  });

  it.each(["confirmed", "quarantined"] as const)("keeps the backend Engine until a %s view release settles", async (outcome) => {
    const { game, canvas, handle, owner } = await backendFixture();
    let settle!: () => void;
    handle.whenReleased.mockReturnValue(new Promise<void>((resolve, reject) => {
      settle = outcome === "confirmed" ? resolve : () => reject(new Error("Native release timed out"));
    }));
    const onStopped = vi.fn();
    const session = await startPlayerWithEngine({ game, canvas, onStopped });
    sessions.push(session);
    session.stop();
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(onStopped).toHaveBeenCalledOnce();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(owner.dispose).not.toHaveBeenCalled();
    settle();
    await expectEngineReleased(owner);
  });

  it("reports a failed audio unlock from a gesture instead of leaving it unhandled", async () => {
    const { game, canvas, handle } = await fixture();
    vi.spyOn(handle, "unlockAudio").mockRejectedValue(new Error("AudioContext resume was rejected"));
    const commands: Array<{ type: string } & Record<string, unknown>> = [];
    sessions.push(startPlayer({ game, canvas, onConsoleEvent: (command) => commands.push(command) }));
    canvas.dispatchEvent(new Event("touchstart"));
    await vi.waitFor(() => expect(commands).toContainEqual({ type: "log", severity: "warning", message: "Audio could not start: AudioContext resume was rejected" }));
    // A key press on the page retries too, as browsers allow; the refusal is not reported again for every key.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Space" }));
    await vi.waitFor(() => expect(handle.unlockAudio).toHaveBeenCalledTimes(2));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(commands.filter((command) => command.message === "Audio could not start: AudioContext resume was rejected")).toHaveLength(1);
  });

  it.each([
    { traceByteBudget: undefined, retainedTicks: [1, 2, 3, 4, 5, 6, 7, 8] },
    { traceByteBudget: 1024, retainedTicks: [] },
  ])("records using the Preview session trace budget of $traceByteBudget", async ({ traceByteBudget, retainedTicks }) => {
    const { game, canvas } = await fixture();
    game.manifest.bundleDebugger = true;
    sessions.push(startPlayer({ game, canvas, traceByteBudget }));
    const message = TestWorker.instances[0]!.messages.find((entry) =>
      entry.channel === "control" && entry.payload.type === "load");
    if (message?.channel !== "control" || message.payload.type !== "load") throw new Error("Player did not load its runtime");
    const runtime = runtimes.createRuntimeFromLoad(message.payload, () => {});
    try {
      const world = runtime.getWorld();
      world.spawnActorNow(world.createActor({
        classId: "Actor", guid: "trace-probe", variables: { payload: "x".repeat(1024) },
      }));
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      for (let i = 0; i < 8; i++) runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      expect(runtime.stopTrace()?.frames.map((frame) => frame.tickIndex)).toEqual(retainedTicks);
      expect(runtime.stopTrace()?.retention).toMatchObject(traceByteBudget === undefined
        ? { complete: true, droppedFrames: 0, stopReason: "requested" }
        : { byteBudget: traceByteBudget, complete: false, droppedFrames: 1, stopReason: "oversized-frame" });
    } finally {
      runtime.stop();
    }
  });

  it("gives the worker the authored paths of the packaged assets for Asset Registry queries", async () => {
    const { game, canvas } = await fixture(true);
    sessions.push(startPlayer({ game, canvas }));
    const load = TestWorker.instances[0]!.messages.flatMap((message) =>
      message.channel === "control" && message.payload.type === "load" ? [message.payload] : [])[0];
    // The Water entry is a packaged asset without an authored path, so it is not listed.
    expect(load?.assetCatalog).toEqual([
      { guid: "world", name: "World", type: "Scene", path: "assets/Levels/World.scene.hasset", dependencies: [], requiredDependencies: ["water"] },
    ]);
  });

  it.each([true, false])("gives the worker the project's infinite loop settings in every build, with Bundle Debugger %s", async (bundleDebugger) => {
    const { game, canvas } = await fixture();
    Object.assign(game.manifest, { bundleDebugger, infiniteLoopDetection: false, loopCount: 1234 });
    sessions.push(startPlayer({ game, canvas }));
    const load = TestWorker.instances[0]!.messages.flatMap((message) => message.channel === "control" && message.payload.type === "load" ? [message.payload] : [])[0];
    expect(load).toMatchObject({ includeDebugCommands: bundleDebugger, infiniteLoopDetection: false, loopCount: 1234 });
  });

  it("starts the game with every catalog a later source refresh sends, Timeline Clips to create included", async () => {
    const { canvas } = await fixture();
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", scripts: [],
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), assets: [
        { guid: "world", type: "Scene", sceneGuid: "world", name: "World", requiredDependencies: ["swing"], bytes: encode({ ...createDefaultScene(), actors: [] }) },
        { guid: "swing", type: "TimelineClip3D", sceneGuid: "world", name: "Door Swing", requiredDependencies: [], bytes: encode({ timelineAsset: "story", length: 2, proxies: [], eventTracks: [] }) },
      ] });
    if (!packed.ok) throw new Error(packed.error);
    const game = await loadGameFromFiles(packed.value.files);
    sessions.push(startPlayer({ game, canvas }));
    const load = TestWorker.instances[0]!.messages.flatMap((message) =>
      message.channel === "control" && message.payload.type === "load" ? [message.payload] : [])[0]!;
    // What Create Timeline Clip finds in Begin Play and On Init, before any other source loads.
    expect(load.timelineClipAssets).toMatchObject([{ guid: "swing", type: "TimelineClip3D", name: "Door Swing", payload: { timelineAsset: "story", length: 2 } }]);
    const refresh = packedSourceControls(game).find((control) => control.type === "loadSceneContent")!;
    const catalogs = Object.keys(refresh).filter((key) => key !== "assetGuids");
    expect(Object.keys(load)).toEqual(expect.arrayContaining(catalogs));
  });

  it("holds Scene Layers for the layout fonts it measures after the load, and answers the worker's glyph requests", async () => {
    const { game, canvas } = await fixture();
    const fonts: Text2DLayoutFonts = { fontDefaultGuid: null, fontCssStack: "Body", fontCssStackByGuid: {}, fontPixelSize: 0, fontPixelSizeByGuid: {}, msdf: {}, table: { glyphs: { Body: [{ A: [50, 80, 20] }, {}, {}, {}] }, pixel: {} } };
    let measured!: (value: Text2DLayoutFonts | null) => void;
    vi.spyOn(rendering, "measureText2DLayoutFonts").mockReturnValue(new Promise((resolve) => { measured = resolve; }));
    const glyphs: Text2DFontMetricsTable = { glyphs: { Body: [{ "☃": [200, 80, 20] }, {}, {}, {}] }, pixel: {} };
    vi.spyOn(rendering, "measureText2DGlyphs").mockReturnValue(glyphs);
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const controls = () => worker.messages.flatMap((message) => message.channel === "control" ? [message.payload] : []);
    // The load says the fonts are coming, so its layers wait for them; they follow it once measured.
    expect(controls().find((control) => control.type === "load")).toMatchObject({ text2dLayoutFontsPending: true });
    expect(controls().some((control) => control.type === "loadText2DLayoutFonts")).toBe(false);
    measured(fonts);
    await vi.waitFor(() => expect(controls().filter((control) => control.type === "loadText2DLayoutFonts")).toEqual([{ type: "loadText2DLayoutFonts", fonts }]));
    const load = controls().findIndex((control) => control.type === "load");
    expect(controls().findIndex((control) => control.type === "loadText2DLayoutFonts")).toBeGreaterThan(load);
    worker.command({ channel: "command", payload: { type: "requestText2DGlyphs", requests: [{ stack: "Body", pixelSize: 0, ch: "☃", variant: 0 }] } });
    await vi.waitFor(() => expect(controls().filter((control) => control.type === "loadText2DGlyphs")).toEqual([{ type: "loadText2DGlyphs", table: glyphs }]));
    expect(vi.mocked(rendering.measureText2DGlyphs)).toHaveBeenCalledWith([{ stack: "Body", pixelSize: 0, ch: "☃", variant: 0 }]);
  });

  it("measures a Font that loads with a later Scene in its own face, and sends it before that Scene is ready", async () => {
    const { canvas } = await fixture();
    // The canvas draws the first loaded family of a stack, at that family's own width.
    const widths: Record<string, number> = { Body: 50, Title: 90, "sans-serif": 30 };
    const loaded = new Set<string>();
    vi.stubGlobal("FontFace", class { constructor(readonly family: string) {} async load() { loaded.add(this.family); return this; } });
    onTestFinished(() => { Reflect.deleteProperty(document, "fonts"); });
    Object.defineProperty(document, "fonts", { configurable: true, value: { add: () => undefined, delete: () => true } });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
      font: "",
      measureText(this: { font: string }) {
        const families = this.font.slice(this.font.indexOf("px") + 2).split(",").map((family) => family.trim().replaceAll('"', ""));
        return { width: widths[families.find((family) => family === "sans-serif" || loaded.has(family))!]!, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 };
      },
    })) as never);
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    // A Font's source loads with the texts that draw it.
    const scene = (fontAssetGuid: string) => {
      const text = createText2DComponent("label-text");
      return encode({ ...createDefaultScene(), actors: [createActor("label", "Label", { components: [{ ...text, properties: { ...text.properties, fontAssetGuid } }] })] });
    };
    const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", scripts: [], defaultFontGuid: "body",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), assets: [
        { guid: "world", type: "Scene", sceneGuid: "world", name: "World", requiredDependencies: ["body"], bytes: scene("body") },
        { guid: "arcade", type: "Scene", sceneGuid: "arcade", name: "Arcade", requiredDependencies: ["title"], bytes: scene("title") },
        { guid: "body", type: "Font", sceneGuid: "world", name: "Body", requiredDependencies: [], bytes: new Uint8Array([1, 2, 3]) },
        { guid: "title", type: "Font", sceneGuid: "arcade", name: "Title", requiredDependencies: [], bytes: new Uint8Array([4, 5, 6]) },
      ] });
    if (!packed.ok) throw new Error(packed.error);
    const measured = vi.spyOn(rendering, "measureText2DLayoutFonts");
    const game = await loadGameFromFiles(packed.value.files);
    // An acquisition still under way has brought the Title's atlas and not yet its source.
    game.fontMsdfJson.set("title", encode({ info: { size: 32 }, common: { scaleW: 64, scaleH: 64 }, chars: [{ id: 72, x: 0, y: 0, width: 20, height: 20, xoffset: 0, yoffset: 0, xadvance: 22 }] }));
    game.fontMsdfPng.set("title", new Blob([new Uint8Array([1])]));
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const controls = () => worker.messages.flatMap((message) => message.channel === "control" ? [message.payload] : []);
    const sent = () => controls().flatMap((control) => control.type === "loadText2DLayoutFonts" && control.fonts ? [control.fonts] : []);
    const body = '"Body", sans-serif', title = '"Title", "Body", sans-serif';
    /** The game worker's table: what it was sent, merged as it merges it. */
    const width = (stack: string) => {
      const table = sent().map((fonts) => structuredClone(fonts)).reduce((into, fonts) => mergeText2DLayoutFonts(into, fonts));
      return table.table.glyphs[stack]?.map((variant) => variant.H?.[0]);
    };
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(width(body)).toEqual([50, 50, 50, 50]);
    expect(sent()[0]!.fontCssStackByGuid).toEqual({ body, title });
    // The Title is not loaded yet: it has no measure, not the Body's.
    expect(width(title)).toBeUndefined();
    expect(sent()[0]!.msdf).toEqual({});

    const visit = async (requestId: number) => {
      worker.command({ channel: "command", payload: { type: "sceneSourceRequested", requestId, assetGuid: "arcade", consumer: "transition" } });
      await vi.waitFor(() => expect(controls().some((control) => control.type === "sceneSourceResponse" && control.requestId === requestId)).toBe(true));
    };
    await visit(1);
    const order = controls().map((control) => control.type);
    expect(order.lastIndexOf("loadText2DLayoutFonts")).toBeLessThan(order.indexOf("sceneSourceResponse"));
    expect(width(title)).toEqual([90, 90, 90, 90]);
    expect(sent().at(-1)!.msdf).toHaveProperty("title");
    expect(width(body)).toEqual([50, 50, 50, 50]);
    // A Font measured once is not measured again.
    const measures = measured.mock.calls.length;
    await visit(2);
    expect(measured).toHaveBeenCalledTimes(measures);
  });

  it("releases its held Scene Layers when it measures no layout fonts", async () => {
    const { game, canvas } = await fixture();
    vi.spyOn(rendering, "measureText2DLayoutFonts").mockRejectedValue(new Error("no faces"));
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(worker.messages.some((message) => message.channel === "control" && message.payload.type === "loadText2DLayoutFonts" && message.payload.fonts === null)).toBe(true));
  });

  it("keys the worker Class lookup by class id only", async () => {
    const { game, canvas } = await fixture();
    // A display name equal to another Class id must not take over that id.
    game.manifest.assets.push(
      { guid: "actor-class", type: "Class", classId: "Actor", encoding: "json" },
      { guid: "hero-class", type: "Class", classId: "Hero", name: "Actor", encoding: "json" },
      { guid: "door-class", type: "Class", assetPath: "assets/Door.class.hasset", encoding: "json" },
    );
    sessions.push(startPlayer({ game, canvas }));
    const load = TestWorker.instances[0]!.messages.flatMap((message) =>
      message.channel === "control" && message.payload.type === "load" ? [message.payload] : [])[0];
    expect(load?.classAssetGuids).toEqual({ Actor: "actor-class", Hero: "hero-class", Door: "door-class" });
  });

  it.each([
    { name: "a release export", bundleDebugger: false, previewDiagnostics: false, traceDebugDraw: false },
    { name: "a debugger export", bundleDebugger: true, previewDiagnostics: false, traceDebugDraw: true },
    { name: "Preview Build", bundleDebugger: true, previewDiagnostics: true, traceDebugDraw: true },
  ])("tells the runtime whether $name keeps Line Trace and Project Cursor debug lines", async ({ bundleDebugger, previewDiagnostics, traceDebugDraw }) => {
    const { game, canvas } = await fixture();
    game.manifest.bundleDebugger = bundleDebugger;
    sessions.push(startPlayer({ game, canvas, previewDiagnostics }));
    const load = TestWorker.instances[0]!.messages.flatMap((message) =>
      message.channel === "control" && message.payload.type === "load" ? [message.payload] : [])[0];
    expect(load?.traceDebugDraw).toBe(traceDebugDraw);
  });

  it.each([
    ["a locked pixel size", { customResolution: true, width: 320, height: 180, blackBars: true, upscaling: "pixelated" }, "publishSceneLayerSize"],
    ["a design size drawn no larger than it shows", { customResolution: true, width: 1920, height: 1080, blackBars: true, upscaling: "smooth" }, "setSize"],
  ] as const)("fits the canvas to a resized window before it tells a game of %s", async (_name, render, tells) => {
    const { game, canvas, handle } = await fixture();
    Object.assign(game.manifest.render, render);
    const resized: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resized.push(callback); } observe() {} disconnect() {} });
    const order: string[] = [];
    try {
      sessions.push(startPlayer({ game, canvas, layOutCanvas: () => { order.push("fits"); } }));
      order.length = 0;
      handle[tells].mockImplementation(() => { order.push("tells"); });
      for (const callback of resized) callback();
      expect(order).toEqual(["fits", "tells"]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("counts HUD ticks from the worker stats even when snapshots were dropped", async () => {
    const { game, canvas, handle } = await fixture();
    Object.assign(handle, { drawCalls: () => 0, accountedGeometryBytes: () => 0 });
    const onStats = vi.fn();
    sessions.push(startPlayer({ game, canvas, onStats }));
    TestWorker.instances[0]!.command({ channel: "command", payload: { type: "stats", frameId: 40, tickIndex: 40, scriptMs: 1, physicsMs: 1 } });
    expect(onStats).toHaveBeenLastCalledWith(expect.objectContaining({ ticks: 40 }));
  });

  it("judges the HUD's frame budget by the interval its view paces game frames at, or a self-clocked worker's own", async () => {
    const { game, canvas, handle } = await fixture();
    Object.assign(handle, { drawCalls: () => 0, accountedGeometryBytes: () => 0 });
    Object.assign(handle.scheduler, { gameFrameIntervalMs: () => 1000 / 120 });
    const onStats = vi.fn();
    sessions.push(startPlayer({ game, canvas, onStats }));
    const stats = { type: "stats" as const, frameId: 1, tickIndex: 1, scriptMs: 1, physicsMs: 1, framesPerSecond: 120, physicsStepsPerSecond: 60 };
    TestWorker.instances[0]!.command({ channel: "command", payload: stats });
    expect(onStats).toHaveBeenLastCalledWith(expect.objectContaining({ frameIntervalMs: 1000 / 120, framesPerSecond: 120, physicsStepsPerSecond: 60 }));
    TestWorker.instances[0]!.command({ channel: "command", payload: { ...stats, frameIntervalMs: 1000 / 90 } });
    expect(onStats).toHaveBeenLastCalledWith(expect.objectContaining({ frameIntervalMs: 1000 / 90 }));
  });

  it("keeps the first Scene's sources until an actor spawned from a Class they made ready holds it itself", async () => {
    const { game, canvas, handle } = await fixture(false, undefined, true);
    game.scenes.set("next", game.scenes.get("world")!);
    game.releaseStartup = vi.fn();
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const preload = (preloadId: string) =>
      worker.command({ channel: "command", payload: { type: "assetPreload", preloadId, ownerId: preloadId, assetGuids: ["jump"], priority: "gameplay" } });
    const loaded = (preloadId: string) => vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId, success: true, progress: 1 } }));
    preload("held");
    await loaded("held");
    let prepared!: () => void;
    handle.acquireSceneSources.mockImplementationOnce(() => new Promise<() => void>((resolve) => { prepared = () => resolve(() => {}); }));
    preload("card");
    await vi.waitFor(() => expect(prepared).toBeTypeOf("function"));
    worker.command({ channel: "command", payload: { type: "activeScene", sceneAssetGuid: "next", sceneLoadId: 2 } });
    expect(game.releaseStartup).not.toHaveBeenCalled();
    prepared();
    await loaded("card");
    expect(game.releaseStartup).toHaveBeenCalledTimes(1);
    worker.command({ channel: "command", payload: { type: "activeScene", sceneAssetGuid: "next", sceneLoadId: 3 } });
    expect(game.releaseStartup).toHaveBeenCalledTimes(2);
  });

  it("retries startup-required render sources for a later Scene after their startup upload failed", async () => {
    const { game, canvas, handle } = await fixture();
    game.systemAssetGuids = new Set(["world"]);
    handle.acquireSceneSources.mockRejectedValueOnce(new Error("Upload failed"));
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(handle.acquireSceneSources).toHaveBeenCalledOnce());
    await Promise.resolve();
    worker.command({ channel: "command", payload: { type: "sceneSourceRequested", requestId: 1, assetGuid: "world", consumer: "transition" } });
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "sceneSourceResponse", requestId: 1, scene: game.scenes.get("world") } }));
    expect(handle.acquireSceneSources).toHaveBeenCalledTimes(3);
  });

  it("tells the game worker how far a Scene's files and their preparation are, rising, before it answers with the Scene", async () => {
    const { game, canvas, handle } = await fixture();
    const acquired = game.acquireScene!;
    game.acquireScene = async (guid, request) => {
      for (const completed of [0, 1, 2, 4]) request.onProgress!({ completed, total: 4 });
      return acquired(guid, { consumer: request.consumer, signal: request.signal });
    };
    handle.acquireSceneSources.mockImplementation((async (_sources: unknown, options?: { onProgress?: (progress: number) => void }) => {
      for (const progress of [0.5, 1]) options?.onProgress?.(progress);
      return () => {};
    }) as never);
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "sceneSourceRequested", requestId: 7, assetGuid: "world", consumer: "transition" } });
    const controls = () => worker.messages.flatMap((message) => message.channel === "control" ? [message.payload] : []);
    await vi.waitFor(() => expect(controls().at(-1)).toMatchObject({ type: "sceneSourceResponse", requestId: 7 }));
    const progress = controls().flatMap((control) => control.type === "sceneSourceProgress" && control.requestId === 7 ? [control.progress] : []);
    // The files take 0 to 0.7, their preparation the rest.
    expect(progress.map((value) => Number(value.toFixed(3)))).toEqual([0.175, 0.35, 0.7, 0.85, 0.99]);
  });

  it("moves a preload's handle through its files and their preparation, and to 1 only once it is ready", async () => {
    const { game, canvas, handle } = await fixture();
    game.acquireAssets = async (_ids, request) => {
      for (const completed of [1, 2]) request.onProgress!({ completed, total: 2 });
      return { release() {} };
    };
    let prepared!: () => void;
    sessions.push(startPlayer({ game, canvas }));
    handle.acquireSceneSources.mockImplementation((async (_sources: unknown, options?: { onProgress?: (progress: number) => void }) => {
      for (const progress of [0.5, 1]) options?.onProgress?.(progress);
      await new Promise<void>((resolve) => { prepared = resolve; });
      return () => {};
    }) as never);
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "scene", ownerId: "actor", assetGuids: ["world"], priority: "preload" } });
    const progress = () => worker.messages.flatMap((message) => message.channel === "control" && message.payload.type === "assetPreloadResult" && message.payload.preloadId === "scene" && message.payload.success
      ? [Number(message.payload.progress?.toFixed(3))] : []);
    await vi.waitFor(() => expect(progress()).toEqual([0.35, 0.7, 0.85, 0.99]));
    prepared();
    await vi.waitFor(() => expect(progress()).toEqual([0.35, 0.7, 0.85, 0.99, 1]));
  });

  it("keeps the Default Font for text without a Font when later sources, such as Input Actions, do not hold it", async () => {
    const { canvas, handle } = await fixture();
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const text = createText2DComponent("label-text");
    const scene = { ...createDefaultScene(), actors: [createActor("label", "Label", { components: [text] })] };
    const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", scripts: [], defaultFontGuid: "face",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), assets: [
        { guid: "world", type: "Scene", sceneGuid: "world", name: "World", requiredDependencies: [], bytes: encode(scene) },
        { guid: "face", type: "Font", sceneGuid: "world", name: "Pixel Face", pixelSize: 8, requiredDependencies: [], bytes: new Uint8Array([1, 2, 3]) },
        { guid: "jump", type: "InputAction", sceneGuid: "world", name: "Jump", requiredDependencies: [], bytes: encode({ valueType: "digital", bindings: [] }) },
      ] });
    if (!packed.ok) throw new Error(packed.error);
    sessions.push(startPlayer({ game: await loadGameFromFiles(packed.value.files), canvas }));
    await vi.waitFor(() => expect(handle.acquireSceneSources).toHaveBeenCalledOnce());
    // The newest owner's default stack is the one the renderer installs (`SceneSourceRegistry`).
    const [sources] = handle.acquireSceneSources.mock.calls[0] as unknown as [{ assets: { fontCssStack: string; fontPixelSize: number }; fonts: unknown[] }];
    expect(sources.fonts).toEqual([]);
    expect(sources.assets).toMatchObject({ fontCssStack: '"Pixel Face", sans-serif', fontPixelSize: 8 });
  });

  it("does not rebuild or repost the source union when an acquire leaves the loaded sources unchanged", async () => {
    const { game, canvas } = await fixture();
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const contentPosts = () => worker.messages.filter((message) => message.channel === "control" && message.payload.type === "loadSceneContent").length;
    const preload = async (preloadId: string) => {
      worker.command({ channel: "command", payload: { type: "assetPreload", preloadId, ownerId: "actor", assetGuids: ["world"], priority: "preload" } });
      await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId, success: true, progress: 1 } }));
    };
    await preload("first");
    const posted = contentPosts();
    expect(posted).toBeGreaterThan(0);
    await preload("second");
    expect(contentPosts()).toBe(posted);
  });

  it("keeps the in-process pump running after a throwing tick and delivers a held Scene marker with the next pose", async () => {
    const { game, canvas, fireEndFrame } = await fixture();
    TestWorker.failPost = true;
    let throwTick = true;
    let failCopy = false;
    const createRuntime = runtimes.createRuntimeFromLoad;
    const create = vi.spyOn(runtimes, "createRuntimeFromLoad").mockImplementation((...args) => {
      const runtime = createRuntime(...args);
      vi.spyOn(runtime, "loadPhysics").mockResolvedValue(undefined);
      const frame = runtime.frame.bind(runtime);
      vi.spyOn(runtime, "frame").mockImplementation((elapsed, options) => {
        if (!throwTick) return frame(elapsed, options);
        throwTick = false;
        throw new Error("Tick failed");
      });
      const copy = runtime.copySnapshot.bind(runtime);
      vi.spyOn(runtime, "copySnapshot").mockImplementation((out) => {
        if (!failCopy) return copy(out);
        failCopy = false;
        return false;
      });
      return runtime;
    });
    // The realized marker's own pose copy misses once; the next frame's pose delivers it.
    sessions.push(startPlayer({ game, canvas, onConsoleEvent: (command) => { if (command.type === "sceneRealized") failCopy = true; } }));
    const runtime = create.mock.results.at(-1)!.value as runtimes.RuntimeDriver;
    const reported = vi.spyOn(runtime, "reportError");
    const ready = vi.spyOn(runtime, "notifySceneModelsReady");
    flushFrames(1);
    expect(reported).toHaveBeenCalledWith(expect.objectContaining({ message: "Tick failed" }));
    await vi.waitFor(() => {
      flushFrames(2);
      fireEndFrame();
      if (!ready.mock.calls.length) throw new Error("Scene readiness is still open");
    });
    expect(failCopy).toBe(false);
    expect(vi.mocked(runtime.frame).mock.calls.length).toBeGreaterThan(1);
  });

  it("delivers capture configuration and explicit requests from the worker to the renderer", async () => {
    const { game, canvas, handle } = await fixture();
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const configure = {
      type: "configureRenderTargetCapture" as const, actorGuid: "capture", slotId: 7,
      settings: { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "screen", captureEveryFrame: false },
    };
    worker.command({ channel: "command", payload: configure });
    worker.command({ channel: "command", payload: { type: "captureRenderTarget", actorGuid: "capture" } });
    expect(handle.applyCommand).toHaveBeenCalledWith(configure);
    expect(handle.applyCommand).toHaveBeenCalledWith({ type: "captureRenderTarget", actorGuid: "capture" });
  });

  it("acknowledges independent stream readiness and blocks effects without changing manual pause", async () => {
    const { game, canvas, handle } = await fixture();
    let finish!: () => void;
    handle.prepareSceneStream.mockImplementationOnce(async () => new Promise<void>((resolve) => { finish = resolve; }));
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const before = worker.messages.length;
    worker.command({ channel: "command", payload: { type: "simulationBlocking", blocking: true } });
    worker.command({ channel: "command", payload: { type: "sceneStreamLoading", actorGuid: "left", streamLoadId: 5 } });
    expect(handle.applyCommand).toHaveBeenCalledWith({ type: "sceneStreamLoading", actorGuid: "left", streamLoadId: 5 });
    worker.command({ channel: "command", payload: { type: "sceneStreamRealized", actorGuid: "left", streamLoadId: 5, slotIds: [7, 9] } });
    expect(handle.setSceneStreamingPaused).toHaveBeenCalledWith(true);
    expect(worker.messages.slice(before).some((message) => message.channel === "control" && message.payload.type === "setPaused")).toBe(false);
    expect(worker.messages.some((message) => message.channel === "control" && message.payload.type === "sceneStreamReady")).toBe(false);
    finish();
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "sceneStreamReady", actorGuid: "left", streamLoadId: 5 } }));
    expect(handle.loadScene).not.toHaveBeenCalled();
    worker.command({ channel: "command", payload: { type: "simulationBlocking", blocking: false } });
    expect(handle.setSceneStreamingPaused).toHaveBeenLastCalledWith(false);
    worker.command({ channel: "command", payload: { type: "sceneStreamRemoved", actorGuid: "left", streamLoadId: 5 } });
    expect(handle.applyCommand).toHaveBeenCalledWith({ type: "sceneStreamRemoved", actorGuid: "left", streamLoadId: 5 });
  });
  it("keeps preload state loading through native preparation and makes failed native preparation retryable", async () => {
    const { game, canvas, handle } = await fixture();
    let fail!: (error: Error) => void;
    handle.acquireSceneSources.mockImplementationOnce(() => new Promise<() => void>((_resolve, reject) => { fail = reject; }));
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const state = () => publishedState(worker, "world");
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "first", ownerId: "actor", assetGuids: ["world"], priority: "preload" } });
    await vi.waitFor(() => expect(fail).toBeTypeOf("function"));
    expect(game.assets?.getLoadState("world")).toBe("ready");
    expect(state()).toBe("loading");
    fail(new Error("Required native resource could not decode."));
    await vi.waitFor(() => expect(state()).toBe("failed"));
    expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "first", success: false, error: "Required native resource could not decode.", assetLabel: 'Scene "World"' } });
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "retry", ownerId: "actor", assetGuids: ["world"], priority: "preload" } });
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "retry", success: true, progress: 1 } }));
    expect(state()).toBe("ready");
  });
  it("keeps an asset a live actor holds ready while a second preload prepares it, and when that one fails", async () => {
    const { game, canvas, handle } = await fixture(false, undefined, true);
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    const preload = (preloadId: string) =>
      worker.command({ channel: "command", payload: { type: "assetPreload", preloadId, ownerId: preloadId, assetGuids: ["jump"], priority: "preload" } });
    preload("first");
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "first", success: true, progress: 1 } }));
    let fail!: (error: Error) => void;
    handle.acquireSceneSources.mockImplementationOnce(() => new Promise<() => void>((_resolve, reject) => { fail = reject; }));
    preload("second");
    await vi.waitFor(() => expect(fail).toBeTypeOf("function"));
    expect(publishedState(worker, "jump")).toBe("ready");
    fail(new Error("Device lost."));
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "second", success: false, error: "Device lost.", assetLabel: "Audio without a name" } }));
    expect(publishedState(worker, "jump")).toBe("ready");
  });
  it.each(["command source", "audio"] as const)("publishes the ready state when a %s load completes", async (path) => {
    const { game, canvas, handle } = await fixture(false, undefined, true);
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(publishedState(worker, "jump")).toBe("unloaded"));
    const request = { slotId: 1, consumer: "test", signal: new AbortController().signal };
    const load = () => path === "audio"
      ? vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.prepareAudioAsset!("jump", request)
      : handle.setCommandSourceLoader.mock.calls[0]![0]!(["jump"], request);
    const release = await load();
    expect(publishedState(worker, "jump")).toBe("ready");
    // Another voice of a ready Audio asset changes no state, so it posts none.
    const stateMessages = () => worker.messages.filter(entry => entry.channel === "control" && entry.payload.type === "assetLoadStates").length;
    const published = stateMessages();
    const releaseSecond = await load();
    expect(stateMessages()).toBe(published);
    releaseSecond();
    release();
  });
  it("reads only a sound's own load states while its Scene or another voice holds it, and keeps it once they go", async () => {
    const { game, canvas } = await fixture(false, undefined, "attenuated");
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(publishedState(worker, "jump")).toBe("unloaded"));
    const prepare = vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.prepareAudioAsset!;
    const request = { consumer: "voice", signal: new AbortController().signal };
    // The Scene's hold, as a preload's: its closure is jump, near and fade.
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "scene", ownerId: "scene", assetGuids: ["jump"], priority: "preload" } });
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "scene", success: true, progress: 1 } }));
    const reads = vi.spyOn(game.assets, "getLoadState");
    const statesRead = () => [...new Set(reads.mock.calls.splice(0).map(([guid]) => guid))].sort();
    const releaseFirst = await prepare("jump", request);
    const releaseSecond = await prepare("jump", request);
    expect(statesRead()).toEqual(["fade", "jump", "near"]);
    // The Scene goes, then the first voice: the second plays on from its own hold.
    worker.command({ channel: "command", payload: { type: "assetPreloadRelease", preloadId: "scene" } });
    reads.mock.calls.splice(0);
    releaseFirst();
    expect(statesRead()).toEqual(["fade", "jump", "near"]);
    expect(publishedState(worker, "jump")).toBe("ready");
    expect(game.audioPayloads.has("jump")).toBe(true);
    releaseSecond();
  });
  it("shares a held preload for command source loads it covers, holding its sources until the last of them goes", async () => {
    const { game, canvas, handle } = await fixture(false, undefined, "attenuated");
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(publishedState(worker, "jump")).toBe("unloaded"));
    // The Class preload: its closure is jump, near and fade.
    const releasePreloadSources = vi.fn();
    handle.acquireSceneSources.mockImplementationOnce(async () => releasePreloadSources);
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "class", ownerId: "actor", assetGuids: ["jump"], priority: "preload" } });
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "class", success: true, progress: 1 } }));
    const acquireAssets = vi.spyOn(game, "acquireAssets");
    const renderAcquires = handle.acquireSceneSources.mock.calls.length;
    const posted = worker.messages.length;
    const load = handle.setCommandSourceLoader.mock.calls[0]![0]!;
    const request = () => ({ slotId: 1, consumer: "item", signal: new AbortController().signal });
    // Items that never overlap, each assigning a part of the closure.
    for (let item = 0; item < 3; item += 1) (await load(["near"], request()))();
    expect(acquireAssets).not.toHaveBeenCalled();
    expect(handle.acquireSceneSources).toHaveBeenCalledTimes(renderAcquires);
    expect(worker.messages.length).toBe(posted);
    // The preload goes while an Item holds its sources: they stay until the Item goes.
    const releaseItem = await load(["near"], request());
    worker.command({ channel: "command", payload: { type: "assetPreloadRelease", preloadId: "class" } });
    expect(releasePreloadSources).not.toHaveBeenCalled();
    expect(publishedState(worker, "near")).toBe("ready");
    releaseItem();
    expect(releasePreloadSources).toHaveBeenCalledTimes(1);
    // Nothing holds them now: the next Item loads its own.
    (await load(["near"], request()))();
    expect(acquireAssets).toHaveBeenCalledTimes(1);
  });
  it("brings a Custom falloff's Float Curve to the renderer with the Audio that uses it", async () => {
    const { game, canvas, handle } = await fixture(false, undefined, "attenuated");
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    await vi.waitFor(() => expect(publishedState(worker, "jump")).toBe("unloaded"));
    const options = vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!;
    // Outside the startup closure: nothing of it is loaded before the Audio is.
    expect(options.audioLibrary?.attenuations.has("near")).toBe(false);
    const release = await options.prepareAudioAsset!("jump", { consumer: "test", signal: new AbortController().signal });
    const [sources] = handle.acquireSceneSources.mock.calls.at(-1) as unknown as [rendering.SceneSourceAssets];
    expect(sources.audioLibrary?.attenuations.get("near")).toMatchObject({ falloff: "custom", customCurve: FADE_CURVE });
    release();
  });
  it.each(["gameplay", "preload", "background"] as const)("schedules a %s priority asset load that way in the loader and the renderer", async priority => {
    const { game, canvas, handle } = await fixture();
    const acquireAssets = vi.fn(async () => ({ release() {} }));
    game.acquireAssets = acquireAssets;
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "load", ownerId: "actor", assetGuids: ["world"], priority } });
    await vi.waitFor(() => expect(handle.acquireSceneSources).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ prepare: true, priority })));
    expect(acquireAssets).toHaveBeenCalledWith(["world"], expect.objectContaining({ consumer: "the game's scripts", priority }));
  });
  it("waits for worker Class registration before completing a cold preload", async () => {
    const { game, canvas } = await fixture();
    const script = { assetGuid: "prefab", classId: "Prefab", source: "export function onBeginPlay() {}", anchors: [], entryPoints: [] };
    game.acquireAssets = async () => { game.scripts.push(script); return { release() {} }; };
    sessions.push(startPlayer({ game, canvas }));
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "assetPreload", preloadId: "cold", ownerId: "actor", assetGuids: ["world"], priority: "preload" } });
    await vi.waitFor(() => expect(worker.messages.some(message => message.channel === "control" && message.payload.type === "loadScripts" && message.payload.replace === true)).toBe(true));
    const message = worker.messages.find(message => message.channel === "control" && message.payload.type === "loadScripts" && message.payload.replace === true);
    if (message?.channel !== "control" || message.payload.type !== "loadScripts") throw new Error("Class source request was not sent");
    expect(message.payload.scripts).toEqual([script]);
    expect(worker.messages).not.toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "cold", success: true, progress: 1 } });
    worker.command({ channel: "command", payload: { type: "assetSourcesReady", requestId: message.payload.requestId!, success: true } });
    await vi.waitFor(() => expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "assetPreloadResult", preloadId: "cold", success: true, progress: 1 } }));
  });
  it.each([false, true])("loads the same Water definition into rendering and simulation (fallback=%s)", async (fallbackMode) => {
    const { game, canvas } = await fixture(true);
    TestWorker.failPost = fallbackMode;
    const registered = vi.fn();
    if (fallbackMode) vi.spyOn(runtimes, "createRuntimeFromLoad").mockImplementation((load, onCommand) => {
      const runtime = runtimes.createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: load.scene, onCommand });
      vi.spyOn(runtime, "registerWaterContent").mockImplementation(registered);
      return runtime;
    });
    sessions.push(startPlayer({ game, canvas }));
    const water = createDefaultWaterDefinition();
    expect(rendering.createGameEngine).toHaveBeenCalledWith(canvas, expect.objectContaining({ waterPayloads: new Map([["water", water]]) }));
    if (fallbackMode) expect(registered).toHaveBeenCalledWith(new Map([["water", water]]));
    else {
      const controls = TestWorker.instances[0]!.messages.filter((message) => message.channel === "control").map((message) => message.payload);
      expect(controls).toContainEqual({ type: "loadWater", waters: [{ guid: "water", document: water }] });
      expect(controls.findIndex((message) => message.type === "loadWater")).toBeLessThan(controls.findIndex((message) => message.type === "play"));
    }
  });
  describe("the end of a stopped game", () => {
    /** A game whose worker says itself when it has ended, with what it asks the save storage for. */
    async function stopping() {
      TestWorker.endsGame = false;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { game, canvas, handle } = await backendFixture();
      const write = vi.fn(async () => {});
      const saveStorage: SaveGameStorage = { read: async () => null, write, remove: async () => {}, list: async () => [], withLock: (_key, work) => work() };
      const onDiagnostic = vi.fn();
      const onConsoleEvent = vi.fn();
      const onStopped = vi.fn();
      const session = await startPlayerWithEngine({ game, canvas, saveStorage, onDiagnostic, onConsoleEvent, onStopped });
      sessions.push(session);
      const worker = TestWorker.instances[0]!;
      const say = (payload: CommandMessage) => worker.command({ channel: "command", payload });
      const controls = () => worker.messages.flatMap((message) => message.channel === "control" ? [message.payload.type] : []);
      return { session, worker, handle, say, controls, write, onDiagnostic, onConsoleEvent, onStopped };
    }
    afterEach(() => { vi.useRealTimers(); });

    it("runs in the worker after Stop has released the view, and its saves, logs and errors still arrive", async () => {
      const { session, worker, handle, say, controls, write, onDiagnostic, onConsoleEvent, onStopped } = await stopping();
      let ended = false;
      const result = session.stop();
      void result.ended.then(() => { ended = true; });
      expect(controls().at(-1)).toBe("stop");
      expect(handle.dispose).toHaveBeenCalledOnce();
      // The page keeps answering the game's saves until this settles.
      expect(onStopped).toHaveBeenCalledWith(result.ended);
      say({ type: "saveStorageRequest", request: { id: 1, operation: "write", key: "save-games/end", text: "saved" } });
      await vi.waitFor(() => expect(controls().at(-1)).toBe("saveStorageResponse"));
      expect(write).toHaveBeenCalledOnce();
      say({ type: "log", message: "goodbye", severity: "log", category: "game", frameId: 1 });
      expect(onConsoleEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: "log", message: "goodbye" }));
      say({ type: "diagnostic", code: "runtime.uncaught", severity: "error", message: "end failed", frameId: 1 });
      expect(onDiagnostic.mock.lastCall![0]).toEqual([expect.objectContaining({ message: "end failed" })]);
      // A Preview Build's console lists it too, as it does while the game runs.
      expect(onConsoleEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: "diagnostic", message: "end failed" }));
      expect(ended).toBe(false);
      expect(worker.terminate).not.toHaveBeenCalled();
      say({ type: "runtimeStopped" });
      await result.ended;
      expect(worker.terminate).toHaveBeenCalledOnce();
      expect(result.diagnostics).toEqual([expect.objectContaining({ message: "end failed" })]);
    });

    it("is cut off after the 3 seconds Play gives it", async () => {
      const { session, worker } = await stopping();
      const { ended } = session.stop();
      vi.advanceTimersByTime(2_999);
      expect(worker.terminate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      await ended;
      expect(worker.terminate).toHaveBeenCalledOnce();
    });

    it("does not run for a game that stopped because it failed", async () => {
      const { worker, say, controls } = await stopping();
      vi.spyOn(console, "error").mockImplementation(() => {});
      say({ type: "diagnostic", code: "runtime.infinite_loop", severity: "error", message: "Infinite loop detected", frameId: 1 });
      expect(worker.terminate).toHaveBeenCalledOnce();
      expect(controls()).not.toContain("stop");
    });
  });

  it("stops before the worker's first loading token and detaches late commands and input", async () => {
    const { game, canvas, handle, input, owner } = await backendFixture();
    const onStopped = vi.fn();
    const session = await startPlayerWithEngine({ game, canvas, onStopped });
    sessions.push(session);
    expect(rendering.createGameEngine).toHaveBeenCalledWith(
      canvas,
      expect.objectContaining({ renderSettings: game.manifest.render }),
    );
    const worker = TestWorker.instances[0]!;
    const staleMessage = worker.onmessage!;
    input().ring.drain();
    await session.stop().ended;
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.onmessage).toBeNull();
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(onStopped).toHaveBeenCalledOnce();
    await expectEngineReleased(owner);
    expect(document.querySelector("dialog")).toBeNull();
    session.stop();
    expect(owner.dispose).toHaveBeenCalledOnce();
    expect(onStopped).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
    expect(input().ring.drain()).toEqual([]);
    handle.applyCommand.mockClear();
    staleMessage({ data: { channel: "command", payload: { type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 } } } as MessageEvent<BridgeWorkerMessage>);
    expect(handle.applyCommand).not.toHaveBeenCalled();
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("releases the backend when host Stop interrupts a held load even when an inner cleanup fails", async () => {
    const { game, canvas, root, handle, input, owner } = await backendFixture();
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    const releaseInput = input().dispose;
    const failedDispose = vi.spyOn(input(), "dispose").mockImplementation(() => { releaseInput(); throw new Error("Input disposal failed"); });
    TestWorker.instances[0]!.command({ channel: "command", payload: { type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 } });
    expect(root.dataset.sceneLoading).toBe("true");
    expect(handle.scheduler.acquireObstruction).not.toHaveBeenCalled();
    expect(document.querySelector("dialog")).toBeNull();
    const result = session.stop();
    await expectEngineReleased(owner);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "player.cleanup.failed", message: expect.stringContaining("Input disposal failed") }));
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(document.querySelector("dialog")).toBeNull();
    expect(frames.size).toBe(0);
    session.stop();
    expect(failedDispose).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(owner.dispose).toHaveBeenCalledOnce();
  });

  it("reports loading on the player root without a dialog and clears it when the scene is ready", async () => {
    const { game, canvas, root, handle } = await backendFixture();
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 } });
    expect(root.dataset.sceneLoading).toBe("true");
    expect(root.dataset.sceneLoadPhase).toBe("Preparing Scene");
    expect(root.dataset.sceneLoadProgress).toBe("0");
    expect(root.dataset.sceneLoadId).toBe("1");
    expect(document.querySelector("dialog")).toBeNull();
    expect(handle.scheduler.acquireObstruction).not.toHaveBeenCalled();
    flushFrames(2);
    await vi.waitFor(() => {
      expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "sceneLoadingPainted", sceneAssetGuid: "world", sceneLoadId: 1 } });
    });
    worker.command({ channel: "command", payload: { type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 } });
    worker.command({ channel: "command", payload: { type: "sceneRealized", sceneAssetGuid: "world", sceneLoadId: 1 } });
    // The main Scene's models, textures and shaders, as Get Scene Loading Progress reads them.
    await vi.waitFor(() => {
      const progress = worker.messages.flatMap((message) => message.channel === "control" && message.payload.type === "sceneLoadProgress" ? [message.payload] : []);
      expect(progress.length).toBeGreaterThan(1);
      expect(progress[0]).toMatchObject({ sceneAssetGuid: "world", sceneLoadId: 1 });
      expect(progress.map((entry) => entry.progress)).toEqual(progress.map((entry) => entry.progress).sort((left, right) => left - right));
    });
    // Each readiness step awaits a paint that completes on end-frame or after
    // two animation frames; keep feeding frames while the chain advances.
    await vi.waitFor(() => {
      flushFrames(1);
      expect(handle.presentFirstFrame).toHaveBeenCalled();
    });
    await vi.waitFor(() => {
      flushFrames(1);
      expect(worker.messages).toContainEqual({ channel: "control", payload: { type: "sceneModelsReady", sceneAssetGuid: "world", sceneLoadId: 1 } });
    });
    expect(root.dataset.sceneLoading).toBe("false");
  });

  it("terminates a partially initialized worker before starting the real in-process fallback", async () => {
    const { game, canvas, handle } = await fixture();
    TestWorker.failPost = true;
    let fallback: runtimes.RuntimeDriver | undefined;
    vi.spyOn(runtimes, "createRuntimeFromLoad").mockImplementation((load, onCommand) => {
      expect(TestWorker.instances[0]!.terminated).toBe(true);
      fallback = runtimes.createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
        playScene: load.scene, playSceneGuid: load.sceneAssetGuid, deferSceneModelsReady: true,
        deferSceneLoadingPaint: true, cooperativeSceneLoading: true, onCommand });
      return fallback;
    });
    const session = startPlayer({ game, canvas });
    sessions.push(session);
    const stopped = vi.spyOn(fallback!, "stop");
    session.stop();
    await Promise.resolve();
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
    expect(stopped).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });

  it("rolls back the acquired scene when later startup setup throws", async () => {
    const { game, canvas, handle, owner } = await backendFixture();
    vi.spyOn(inputs, "attachInputCapture").mockImplementation(() => { throw new Error("Input setup failed"); });
    await expect(startPlayerWithEngine({ game, canvas })).rejects.toThrow("Input setup failed");
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledOnce();
    await expectEngineReleased(owner);
    expect(document.querySelector("dialog")).toBeNull();
    expect(frames.size).toBe(0);
  });

  it("detaches lifecycle listeners when the initial pause control fails after registration", async () => {
    const { game, canvas, handle } = await fixture();
    const postMessage = TestWorker.prototype.postMessage;
    const post = vi.spyOn(TestWorker.prototype, "postMessage").mockImplementation(function(this: TestWorker, message) {
      if (message.channel === "control" && message.payload.type === "setPaused") throw new Error("Initial pause transport failed");
      postMessage.call(this, message);
    });
    expect(() => startPlayer({ game, canvas })).toThrow("Initial pause transport failed");
    const commandsAtFailure = post.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } }));
    expect(post).toHaveBeenCalledTimes(commandsAtFailure);
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(document.querySelector("dialog")).toBeNull();
    expect(frames.size).toBe(0);
  });

  it("unwinds a loading failure even when the worker transport can no longer accept Stop", async () => {
    const { game, canvas, handle, owner } = await backendFixture();
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 } });
    expect(document.getElementById("player-root")?.dataset.sceneLoading).toBe("true");
    TestWorker.failPost = true;
    worker.command({ channel: "command", payload: { type: "sceneLoadFailed", sceneAssetGuid: "world", sceneLoadId: 1, message: "Owned scene realization failed" } });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledOnce();
    await expectEngineReleased(owner);
    expect(document.querySelector("dialog")).toBeNull();
    expect(session.stop().diagnostics).toContainEqual(expect.objectContaining({ code: "scene.loading.failed", assetGuid: "world" }));
    expect(owner.dispose).toHaveBeenCalledOnce();
  });

  it("shows the error screen with the failed scene and its load phase when a scene load fails", async () => {
    const { game, canvas } = await backendFixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const session = await startPlayerWithEngine({ game, canvas });
    sessions.push(session);
    const worker = TestWorker.instances[0]!;
    worker.command({ channel: "command", payload: { type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 } });
    // The last error the game code reported before goes into the report as well.
    for (const message of ["first is not a function", "last is not a function"])
      worker.command({ channel: "command", payload: { type: "diagnostic", code: "runtime.uncaught", severity: "error", frameId: 1, message } });
    worker.command({ channel: "command", payload: { type: "sceneLoadFailed", sceneAssetGuid: "world", sceneLoadId: 1,
      message: "Stalled compiling \"glow\" for \"actor-12|9ab1\"\nsecond line" } });
    const screen = document.querySelector<HTMLElement>('[data-testid="player-error"]')!;
    expect(screen.hidden).toBe(false);
    expect([...screen.querySelectorAll("p")].map((line) => line.textContent))
      .toEqual(["The game stopped because of an error.", 'Stalled compiling "glow" for actor "Crate"']);
    expect(screen.querySelector('[data-testid="player-error-copy"]')?.textContent).toBe("Copy Error Details");
    const report = screen.querySelector('[data-testid="player-error-details"]')?.textContent;
    expect(report).toContain('Failed: scene load\nScene: "World" (assets/Levels/World.scene.hasset)\nLoad phase: Preparing Scene\n');
    expect(report).toContain("Error stack:\n");
    expect(report).toContain("Worker error: last is not a function\n");
    expect(report).not.toContain("first is not a function");
    expect(report).toContain("Packaged for: web\n");
  });

  it.each([
    ["a failed load", new Error("First frame shader pipeline unavailable"), "scene.loading.failed"],
    ["a lost graphics context", new rendering.RenderingContextLostError("Rendering context was lost during scene loading."), "scene.loading.contextLost"],
  ] as const)("reports a Scene load that failed as Play does, with the Scene to open, for %s", async (_cause, failure, code) => {
    const { game, canvas, handle } = await backendFixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    handle.presentFirstFrame.mockRejectedValueOnce(failure);
    const onDiagnostic = vi.fn();
    sessions.push(await startPlayerWithEngine({ game, canvas, onDiagnostic }));
    for (const type of ["activeScene", "sceneRealized"] as const) TestWorker.instances[0]!.command({ channel: "command", payload: { type, sceneAssetGuid: "world", sceneLoadId: 1 } });
    await vi.waitFor(() => expect(onDiagnostic).toHaveBeenCalled());
    expect(onDiagnostic.mock.lastCall![0]).toEqual([{ code, assetGuid: "world", severity: "error", message: `Scene loading failed: ${failure.message}` }]);
  });

  describe("a graphics context lost in a scene load", () => {
    const lost = () => new rendering.RenderingContextLostError("Rendering context was lost during scene loading (textures held: 6, about 1 MB).");
    const errorScreen = () => document.querySelector<HTMLElement>('[data-testid="player-error"]');

    /** A game whose loads end as `presents` says, one entry per load, on a page that may or may not be the restart. */
    async function loading(presents: readonly (Error | null)[], restarted = false) {
      const { game, canvas, handle } = await backendFixture();
      vi.spyOn(console, "error").mockImplementation(() => {});
      for (const present of presents) handle.presentFirstFrame.mockImplementationOnce(async () => { if (present) throw present; });
      const startupRestart = { restarted, begin: vi.fn(), end: vi.fn() };
      sessions.push(await startPlayerWithEngine({ game, canvas, startupRestart }));
      const worker = TestWorker.instances[0]!;
      const load = async (sceneLoadId: number) => {
        for (const type of ["activeScene", "sceneRealized"] as const) worker.command({ channel: "command", payload: { type, sceneAssetGuid: "world", sceneLoadId } });
        await vi.waitFor(() => { flushFrames(1); expect(handle.presentFirstFrame).toHaveBeenCalledTimes(sceneLoadId); });
      };
      return { startupRestart, worker, handle, load };
    }

    it("stops the first start and begins the restart instead of showing the error screen", async () => {
      const { startupRestart, worker, handle, load } = await loading([lost()]);
      startupRestart.begin.mockImplementation(() => { expect(worker.terminated).toBe(true); });
      await load(1);
      await vi.waitFor(() => expect(startupRestart.begin).toHaveBeenCalledOnce());
      expect(handle.dispose).toHaveBeenCalledOnce();
      expect(errorScreen()).toBeNull();
      expect(startupRestart.end).not.toHaveBeenCalled();
    });

    it("stops with the error screen when the restart loses it too, and says the game had restarted", async () => {
      const { startupRestart, load } = await loading([lost()], true);
      await load(1);
      await vi.waitFor(() => expect(errorScreen()?.hidden).toBe(false));
      expect(errorScreen()!.querySelector('[data-testid="player-error-details"]')?.textContent)
        .toContain("Failed: scene load\nRestarted once before: the graphics context was lost while the startup Scene loaded\n");
      expect(startupRestart.begin).not.toHaveBeenCalled();
      expect(startupRestart.end).toHaveBeenCalledOnce();
    });

    it("never restarts for another failure of the startup load", async () => {
      const { startupRestart, load } = await loading([new Error("The scene did not present a frame before the loading deadline.")]);
      await load(1);
      await vi.waitFor(() => expect(errorScreen()?.hidden).toBe(false));
      expect(startupRestart.begin).not.toHaveBeenCalled();
    });

    it("stops with the error screen when a later Scene loses it", async () => {
      const { startupRestart, load } = await loading([null, lost()]);
      await load(1);
      await vi.waitFor(() => { flushFrames(1); expect(startupRestart.end).toHaveBeenCalledOnce(); });
      expect(errorScreen()).toBeNull();
      await load(2);
      await vi.waitFor(() => expect(errorScreen()?.hidden).toBe(false));
      expect(startupRestart.begin).not.toHaveBeenCalled();
    });
  });
});
