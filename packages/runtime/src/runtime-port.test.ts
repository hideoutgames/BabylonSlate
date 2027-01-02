import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ControlMessage } from "@haptic/bridge";
import type { RuntimeDriver } from "./driver";
import { readinessToRuntime, runtimePort, viewToRuntimeCallbacks } from "./runtime-port";

const view = { width: 320, height: 180, center: [1, 2] as const };
const gameView = { position: [0, 1, 2] } as never;
const acknowledgement = { revision: 4 } as never;
const visible = new Uint32Array([5]), inside = new Uint32Array([6]);
const insets = { left: 0, right: 0, top: 44, bottom: 34 };
const scene = { sceneAssetGuid: "level", sceneLoadId: 3 }, layer = { layerId: "hud", layerLoadId: 2 }, stream = { actorGuid: "door", streamLoadId: 7 };
const pointer = { layerId: "hud", actorGuid: "button", event: "onClick" as const };
const control = { layerId: "hud", actorId: "slider", componentId: "value", value: 0.5 } as never;
const ragdoll = { type: "ragdollPoseCaptured" as const, slotId: 1, requestId: "r1", bones: [] };

type Callbacks = ReturnType<typeof viewToRuntimeCallbacks> & ReturnType<typeof readinessToRuntime>;
/** Each callback with what it is given, the one message a worker takes and the one call an in-process runtime takes. */
const cases: { [Name in keyof Callbacks]: [args: Parameters<Callbacks[Name]>, message: unknown, method: keyof RuntimeDriver, call: unknown[]] } = {
  onSceneLayerScroll: [[{ layerId: "hud", actorId: "list", componentId: "box", deltaX: 1, deltaY: -2 }],
    { type: "sceneLayerScroll", layerId: "hud", actorId: "list", componentId: "box", deltaX: 1, deltaY: -2 }, "applySceneLayerScroll", ["hud", "list", "box", 1, -2]],
  onSceneLayerControl: [[control], { type: "sceneLayerControl", ...(control as object) }, "applySceneLayerControl", [{ type: "sceneLayerControl", ...(control as object) }]],
  onSceneLayerFocusNavigate: [[true], { type: "sceneLayerFocusNavigate", reverse: true }, "applySceneLayerFocusNavigate", [true]],
  onSceneLayerPointer: [[pointer], { type: "sceneLayerPointer", ...pointer }, "applySceneLayerPointer", [{ type: "sceneLayerPointer", ...pointer }]],
  onSceneLayerView: [["hud", view], { type: "sceneLayerView", layerId: "hud", view: { width: 320, height: 180, center: [1, 2] } }, "applySceneLayerView", ["hud", view]],
  onSceneLayerResize: [[{ outputWidth: 1920, outputHeight: 1080, canvasWidth: 960, canvasHeight: 540, safeAreaInsets: insets }],
    { type: "sceneLayerResize", outputWidth: 1920, outputHeight: 1080, canvasWidth: 960, canvasHeight: 540, safeAreaInsets: insets }, "applySceneLayerResize", [1920, 1080, 960, 540, insets]],
  onGameView: [[gameView], { type: "gameView", view: gameView }, "applyGameView", [gameView]],
  onAudioVoiceEnded: [["voice", true], { type: "audioVoiceEnded", voiceId: "voice", dropped: true }, "applyAudioVoiceEnded", [{ type: "audioVoiceEnded", voiceId: "voice", dropped: true }]],
  onParticlePlaybackEnded: [[{ slotId: 9 } as never], { type: "particlePlaybackEnded", slotId: 9 }, "applyParticlePlaybackEnded", [{ type: "particlePlaybackEnded", slotId: 9 }]],
  onScalabilityApplied: [[acknowledgement], { type: "scalabilityStatus", acknowledgement }, "applyScalabilityStatus", [acknowledgement]],
  onRagdollPoseCaptured: [[ragdoll], ragdoll, "applyRagdollPoseCaptured", [ragdoll]],
  onAnimVisibility: [[visible, 40], { type: "animVisibility", visible, maxSlotId: 40 }, "setAnimVisibility", [visible, 40]],
  onInsideFrustum: [[inside, 12, 8], { type: "insideFrustum", inside, maxWatchId: 12, serial: 8 }, "applyInsideFrustum", [inside, 8]],
  onPortalsInView: [[[["door/portal", 1024]]], { type: "portalsInView", portals: [["door/portal", 1024]] }, "applyPortalsInView", [[["door/portal", 1024]]]],
  painted: [[scene], { type: "sceneLoadingPainted", ...scene }, "notifySceneLoadingPainted", ["level", 3]],
  progress: [[scene, 0.25], { type: "sceneLoadProgress", ...scene, progress: 0.25 }, "notifySceneLoadProgress", ["level", 3, 0.25]],
  ready: [[scene], { type: "sceneModelsReady", ...scene }, "notifySceneModelsReady", ["level", 3]],
  layerPainted: [[layer], { type: "sceneLayerLoadingPainted", ...layer }, "notifySceneLayerLoadingPainted", ["hud", 2]],
  layerReady: [[layer], { type: "sceneLayerReady", ...layer }, "notifySceneLayerReady", ["hud", 2]],
  streamProgress: [[stream, 0.5], { type: "sceneStreamProgress", ...stream, progress: 0.5 }, "notifySceneStreamProgress", ["door", 7, 0.5]],
  streamReady: [[stream], { type: "sceneStreamReady", ...stream }, "notifySceneStreamReady", ["door", 7]],
  streamFailed: [[stream, new Error("gone")], { type: "sceneStreamFailed", ...stream, message: "gone" }, "notifySceneStreamFailed", ["door", 7, "gone"]],
};

/** An in-process runtime that only records what it is called with. */
function recordingRuntime() {
  const calls: unknown[][] = [];
  const runtime = new Proxy({}, { get: (_target, method) => (...args: unknown[]) => { calls.push([method, ...args]); } }) as RuntimeDriver;
  return { calls, runtime };
}

/** The runtime the game worker's next `load` makes. */
const loaded = vi.hoisted(() => ({ runtime: null as unknown }));
vi.mock("./play-load", () => ({ createRuntimeFromLoad: () => loaded.runtime }));

const workerScope: { onmessage?: (event: unknown) => void } = {};
beforeAll(async () => {
  vi.stubGlobal("self", Object.assign(workerScope, { addEventListener: () => {}, setTimeout, clearTimeout }));
  vi.stubGlobal("postMessage", () => {});
  await import("./worker-entry");
  // The worker's whole module graph, which a cold CI runner takes many times longer to load.
}, 60_000);
afterAll(() => { vi.unstubAllGlobals(); });

/** What the game worker calls on its runtime once it takes `message`. */
function inWorker(message: unknown) {
  const { calls, runtime } = recordingRuntime();
  loaded.runtime = runtime;
  workerScope.onmessage!({ data: { channel: "control", payload: { type: "load", sceneAssetGuid: "level" } } });
  calls.length = 0;
  workerScope.onmessage!({ data: { channel: "control", payload: structuredClone(message) } });
  // `nextTask` marks every message, whatever it holds.
  return calls.filter(([method]) => method !== "nextTask");
}

describe("what the view tells the game", () => {
  it.each(Object.entries(cases))("%s reaches a worker and an in-process runtime alike", (name, [args, message, method, call]) => {
    const posted: ControlMessage[] = [];
    const inProcess = recordingRuntime();
    const fire = (worker: { postControl(control: ControlMessage): void } | null) => {
      const port = runtimePort(() => worker, () => worker ? null : inProcess.runtime);
      const callbacks = { ...viewToRuntimeCallbacks(port), ...readinessToRuntime(port) } as unknown as Record<string, (...args: unknown[]) => void>;
      callbacks[name]!(...args as unknown[]);
    };
    fire({ postControl: (control) => posted.push(control) });
    expect(posted).toEqual([message]);
    expect(inProcess.calls).toEqual([]);
    fire(null);
    expect(inProcess.calls).toEqual([[method, ...call]]);
    expect(inWorker(posted[0])).toEqual([[method, ...call]]);
  });

  it("goes nowhere before a session has a game, and after it", () => {
    expect(() => viewToRuntimeCallbacks(runtimePort(() => null, () => null)).onSceneLayerFocusNavigate(false)).not.toThrow();
  });
});
