import { Profiler } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Engine } from "@babylonjs/core";
import { audioStats, type RenderDiagnostics } from "@haptic/render";
import { playTools } from "../lib/play-tools";
import { startPlaySession, type PlaySession } from "../services/play-session";
import { PLAY_PROBE_KEY, playProbes } from "../services/runtime-probes";
import { PlayOverlay } from "./play-overlay";

vi.mock("../services/play-session", () => ({ startPlaySession: vi.fn() }));
vi.mock("../context/play-context", () => ({
  usePlay: () => {
    // The overlay root is the only caller in its tree, so this counts its renders.
    overlayRenders.count += 1;
    return {};
  },
}));
const { overlayRenders } = vi.hoisted(() => ({ overlayRenders: { count: 0 } }));
vi.mock("../context/app-settings-context", () => ({
  useAppSettings: () => ({ settings: {} }),
}));
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  createAppSettingsStore: () => ({ load: () => new Promise(() => {}) }),
  getHostMemoryStats: () => Promise.resolve(null),
}));
vi.mock("@haptic/render/lifecycle-pause", () => ({ attachLifecyclePause: () => () => {} }));

const polls: Array<() => void> = [];
/** Pending animation frames by id; the test steps them. */
const frames = new Map<number, FrameRequestCallback>();
let frameRequests = 0;

beforeEach(() => {
  polls.length = 0;
  frames.clear();
  frameRequests = 0;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // A real animation frame between steps could re-render the overlay on a slow runner.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frameRequests += 1;
    frames.set(frameRequests, callback);
    return frameRequests;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  // The 200 ms HUD poll runs only when the test steps it.
  const setInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
    if (delay !== 200) return setInterval(handler, delay, ...args) as unknown as ReturnType<typeof globalThis.setInterval>;
    polls.push(handler as () => void);
    return 0 as unknown as ReturnType<typeof globalThis.setInterval>;
  });
});
afterEach(() => {
  cleanup();
  playTools.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  audioStats.debugVoices = undefined;
});

function diagnostics(lights: boolean, cpuMs = 1.25): RenderDiagnostics {
  return {
    cpuMs, gpuMs: null, gpuStatus: "pending", width: 640, height: 360, shadowDrawCalls: 0,
    readbackMs: null, autoLod: { meshes: 0, reduced: 0 }, qualityLimits: [],
    shadowLights: lights ? [{ name: "Sun", illumination: "included", status: "active", mapSize: 1024, passes: 1, cascades: [] }] : [],
  } as unknown as RenderDiagnostics;
}

/** `testMode` mirrors a test build: the e2e data attributes only exist and update there. */
async function openPlay(onRender?: () => void, testMode = true) {
  window.history.replaceState(null, "", testMode ? "/?test=1" : "/");
  const state = { lights: false, occlusion: false, guids: ["actor-a"], ys: [1], passes: 0, materials: [] as string[], cpuMs: 1.25, moveX: null as number | null };
  const renderDiagnostics = vi.fn(() => diagnostics(state.lights, state.cpuMs));
  const testHooks = {
    postProcessPassCount: vi.fn(() => state.passes),
    assignedMaterialGuids: vi.fn(() => [...state.materials]),
    spawnedActorGuids: vi.fn(() => [...state.guids]),
    lastActorPositions: vi.fn(() => state.ys.map((y) => ({ slotId: 0, x: 0, y, z: 0 }))),
  };
  vi.mocked(startPlaySession).mockReturnValue({
    handle: {
      resize() {}, setSize() {}, scheduler: { setResizing() {} },
      renderDiagnostics,
      lightsDebugEnabled: () => state.lights,
      occlusionOverlay: () => state.occlusion ? { buffer: null } : null,
      postProcessPassCount: testHooks.postProcessPassCount,
      assignedMaterialGuids: testHooks.assignedMaterialGuids,
      isFreeCamEnabled: () => false,
      accountedGeometryBytes: () => 0,
    },
    lastMoveX: () => state.moveX,
    spawnedActorGuids: testHooks.spawnedActorGuids,
    lastActorPositions: testHooks.lastActorPositions,
    accountedBytes: () => 0,
    liveObjectCounts: () => ({ meshes: 0, textures: 0 }),
    drawCalls: () => 0,
    bridgeMessagesPerSec: () => 0,
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    stop: () => ({}),
  } as unknown as PlaySession);
  const overlay = <PlayOverlay sharedEngine={{} as Engine} onClose={() => {}} />;
  render(onRender ? <Profiler id="play" onRender={onRender}>{overlay}</Profiler> : overlay);
  await act(async () => {});
  return { state, renderDiagnostics, testHooks, callbacks: vi.mocked(startPlaySession).mock.lastCall![0] };
}

const poll = () => act(() => { polls[0]!(); });
const stepFrames = () => act(() => {
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) callback(performance.now());
});

it("reads rendering diagnostics only for Stats opened to its panel, while keeping the other poll outputs live", async () => {
  const { state, renderDiagnostics, callbacks } = await openPlay();
  state.guids = ["actor-a", "actor-b"];
  state.ys = [1, 2];
  state.passes = 2;
  state.materials = ["mat-1", "mat-2"];
  await poll();
  expect(renderDiagnostics).not.toHaveBeenCalled();
  const overlay = screen.getByTestId("play-overlay");
  expect(overlay.dataset.postProcessPasses).toBe("2");
  expect(overlay.dataset.assignedMaterials).toBe("mat-1,mat-2");
  expect(screen.getByTestId("play-actor-guids").dataset.guids).toBe("actor-a,actor-b");
  expect(screen.getByTestId("play-actor-y").dataset.ys).toBe("1,2");

  // The plain frame rate measures nothing else.
  fireEvent.click(screen.getByTestId("play-stats-toggle"));
  await poll();
  expect(renderDiagnostics).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Show Timings" }));
  await poll();
  expect(renderDiagnostics).toHaveBeenCalled();
  expect(screen.getByTestId("stats-hud-numbers").textContent).toContain("Render1.25 ms");
  fireEvent.click(screen.getByRole("button", { name: "Show FPS Only" }));
  renderDiagnostics.mockClear();
  await poll();
  expect(renderDiagnostics).not.toHaveBeenCalled();

  act(() => callbacks.onStatHighlight?.("draws", true));
  await poll();
  expect(renderDiagnostics).toHaveBeenCalled();
  expect(screen.getByTestId("stats-hud").textContent).toContain("1.25 ms");

  fireEvent.click(screen.getByTestId("play-stats-toggle"));
  renderDiagnostics.mockClear();
  await poll();
  expect(renderDiagnostics).not.toHaveBeenCalled();

  // `stat draws off` leaves hidden Stats hidden.
  act(() => callbacks.onStatHighlight?.("draws", false));
  expect(screen.getByTestId("stats-hud").closest("[hidden]")).not.toBeNull();
  act(() => callbacks.onStatHighlight?.("draws", true));
  expect(screen.getByTestId("stats-hud").closest("[hidden]")).toBeNull();
});

it("shows the lights overlay while lights debug is on, with Stats closed, and drops it when it turns off", async () => {
  const { state, renderDiagnostics } = await openPlay();
  expect(screen.queryByTestId("lights-debug-overlay")).toBeNull();
  state.lights = true;
  await poll();
  expect(screen.getByTestId("lights-debug-overlay").textContent).toContain("Sun");

  state.lights = false;
  renderDiagnostics.mockClear();
  await poll();
  expect(screen.queryByTestId("lights-debug-overlay")).toBeNull();
  expect(renderDiagnostics).not.toHaveBeenCalled();
});

it("shows the occlusion overlay while showocclusion is on, with its caption, and drops it when it turns off", async () => {
  const { state } = await openPlay();
  expect(screen.queryByTestId("occlusion-debug-overlay")).toBeNull();
  state.occlusion = true;
  await poll();
  // The diagnostics carry no occlusion: culling is off, so the overlay says so and draws no buffer.
  expect(screen.getByTestId("occlusion-debug-overlay").textContent).toBe("occlusion culling off");
  expect(screen.getByTestId("occlusion-debug-overlay").querySelector("canvas")).toBeNull();
  state.occlusion = false;
  await poll();
  expect(screen.queryByTestId("occlusion-debug-overlay")).toBeNull();
});

it("leaves the e2e data attributes out and skips their reads outside a test build", async () => {
  const { state, testHooks } = await openPlay(undefined, false);
  state.guids = ["actor-a", "actor-b"];
  state.passes = 2;
  await poll();
  const overlay = screen.getByTestId("play-overlay");
  expect(overlay.dataset.postProcessPasses).toBeUndefined();
  expect(overlay.dataset.assignedMaterials).toBeUndefined();
  expect(screen.queryByTestId("play-move-x")).toBeNull();
  expect(screen.queryByTestId("play-actor-guids")).toBeNull();
  expect(screen.queryByTestId("play-actor-y")).toBeNull();
  for (const read of Object.values(testHooks)) expect(read).not.toHaveBeenCalled();
});

it("keeps the FeatureTest probe current while Stats is hidden, without drawing it", async () => {
  const onRender = vi.fn();
  const { callbacks } = await openPlay(onRender, false);
  const stats = (fps: number) => ({ fps, scriptMs: 1, physicsMs: 2, publishMs: 3, frameId: 1 });
  const renders = overlayRenders.count;
  onRender.mockClear();
  act(() => callbacks.onStats?.(stats(58)));
  expect(playProbes.get(PLAY_PROBE_KEY)?.runtimeFps()).toBe(58);
  expect(screen.getByTestId("play-fps").dataset.fps).toBe("0");
  expect(overlayRenders.count).toBe(renders);
  expect(onRender).not.toHaveBeenCalled();

  // Hiding a group of a closed Stats does not open it.
  act(() => callbacks.onStatHighlight?.("draws", false));
  act(() => callbacks.onStats?.(stats(60)));
  expect(screen.getByTestId("play-fps").dataset.fps).toBe("0");

  act(() => callbacks.onStatHighlight?.("draws", true));
  act(() => callbacks.onStats?.(stats(61)));
  expect(screen.getByTestId("play-fps").dataset.fps).toBe("61");
  expect(playProbes.get(PLAY_PROBE_KEY)?.runtimeFps()).toBe(61);
});

it("draws every slow tick of the game in the Stats graph, also of two messages that arrive at once", async () => {
  const { callbacks } = await openPlay();
  const stats = (ticks: number, worst: number) => ({ fps: 60, scriptMs: 3, physicsMs: 1, publishMs: 0, frameId: ticks, ticks, frameIntervalMs: 1000 / 60, worstTick: { scriptMs: worst, physicsMs: 1 } });
  act(() => callbacks.onStatHighlight?.("draws", true));
  act(() => {
    callbacks.onStats?.(stats(12, 30));
    callbacks.onStats?.(stats(24, 4));
  });
  const graph = screen.getByTestId("stats-hud-graph");
  expect([graph.dataset.samples, graph.querySelector("[data-over]") !== null]).toEqual(["2", true]);
});

it("does not re-render the overlay when a poll finds nothing new", async () => {
  const onRender = vi.fn();
  await openPlay(onRender);
  await poll();
  onRender.mockClear();
  await poll();
  await poll();
  expect(onRender).not.toHaveBeenCalled();
});

it("keeps the open Stats HUD and the e2e move readout current without re-rendering the Play overlay", async () => {
  const { state, callbacks } = await openPlay();
  act(() => callbacks.onStatHighlight?.("draws", true));
  await poll();
  const rendersWithHudOpen = overlayRenders.count;
  for (let index = 0; index < 5; index += 1) {
    state.cpuMs = 2 + index;
    state.moveX = index;
    act(() => callbacks.onStats?.({ fps: 50 + index, scriptMs: 1, physicsMs: 2, publishMs: 3, frameId: index }));
    await poll();
  }
  expect(overlayRenders.count).toBe(rendersWithHudOpen);
  expect(screen.getByTestId("play-fps").dataset.fps).toBe("54");
  expect(screen.getByTestId("stats-hud").textContent).toContain("6.00 ms");
  expect(screen.getByTestId("play-move-x").dataset.moveX).toBe("4");
});

it("runs the audio debug readout's per-frame loop only while audio debug is on, without re-rendering the overlay", async () => {
  await openPlay();
  await poll();
  // One-shot layout frames run out; nothing on screen keeps a frame loop going.
  await stepFrames();
  await stepFrames();
  expect(frames.size).toBe(0);
  expect(screen.queryByTestId("audio-debug-overlay")).toBeNull();

  const voice = { assetGuid: "sfx-guid", name: "sfx", clipName: null, gain: 0.5, pitch: 1, loop: false, spatial: false,
    distance: null, innerRadius: null, maxRadius: null, insideRadius: null, attenuation: null };
  audioStats.debugVoices = [voice];
  await poll();
  await stepFrames();
  expect(screen.getByTestId("audio-debug-overlay").textContent).toBe("sfx gain 0.50 pitch 1.00 inside n/a");
  const rendersWithReadout = overlayRenders.count;
  for (let frame = 1; frame <= 5; frame += 1) {
    audioStats.debugVoices = [{ ...voice, gain: frame / 10 }];
    await stepFrames();
  }
  expect(screen.getByTestId("audio-debug-overlay").textContent).toBe("sfx gain 0.50 pitch 1.00 inside n/a");
  audioStats.debugVoices = [{ ...voice, gain: 0.75 }];
  await stepFrames();
  expect(screen.getByTestId("audio-debug-overlay").textContent).toBe("sfx gain 0.75 pitch 1.00 inside n/a");
  expect(overlayRenders.count).toBe(rendersWithReadout);

  audioStats.debugVoices = undefined;
  await poll();
  await stepFrames();
  expect(screen.queryByTestId("audio-debug-overlay")).toBeNull();
  expect(frames.size).toBe(0);
});
