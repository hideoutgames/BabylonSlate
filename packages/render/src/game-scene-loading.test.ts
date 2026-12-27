// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AbstractEngine } from "@babylonjs/core";
import { playFramePhase } from "./engine-frame-phase";
import {
  publishGameSceneLoading,
  waitForGameLoadingPaint,
} from "./game-scene-loading";

const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
let endFrame: Set<() => void>;
const engine = {
  onEndFrameObservable: {
    add: (callback: () => void) => (endFrame.add(callback), callback),
    remove: (callback: () => void) => {
      endFrame.delete(callback);
    },
  },
} as unknown as AbstractEngine;

beforeEach(() => {
  endFrame = new Set();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
});

afterEach(() => {
  frames.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function flush(count: number) {
  for (let i = 0; i < count; i++) {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(performance.now());
  }
}

describe("game host scene loading state", () => {
  it("publishes phase, progress and identity on the root and clears loading", () => {
    const root = document.createElement("div");
    publishGameSceneLoading(root, {
      sceneAssetGuid: "world",
      sceneLoadId: 3,
      phase: "Compiling Shaders",
      progress: 70.4,
    });
    expect(root.dataset.sceneLoading).toBe("true");
    expect(root.dataset.sceneLoadPhase).toBe("Compiling Shaders");
    expect(root.dataset.sceneLoadProgress).toBe("70");
    expect(root.dataset.sceneLoadId).toBe("3");
    publishGameSceneLoading(root, null);
    expect(root.dataset.sceneLoading).toBe("false");
    expect(root.dataset.sceneLoadPhase).toBeUndefined();
    expect(root.dataset.sceneLoadProgress).toBeUndefined();
    expect(root.dataset.sceneLoadId).toBe("3");
  });

  it("publishes a host phase reported before the first Scene token without a load id", () => {
    const root = document.createElement("div");
    publishGameSceneLoading(root, { phase: "Preparing Scene", progress: 0 });
    expect(root.dataset.sceneLoading).toBe("true");
    expect(root.dataset.sceneLoadPhase).toBe("Preparing Scene");
    expect(root.dataset.sceneLoadProgress).toBe("0");
    expect("sceneLoadId" in root.dataset).toBe(false);
  });

  it("acknowledges paint after one engine end-frame", async () => {
    let resolved = false;
    const paint = waitForGameLoadingPaint(engine, new AbortController().signal)
      .then(() => {
        resolved = true;
      });
    expect(resolved).toBe(false);
    for (const callback of [...endFrame]) callback();
    await paint;
    expect(resolved).toBe(true);
    expect(endFrame.size).toBe(0);
  });

  it("acknowledges paint at the animation frame that shows a frame drawn after the browser's update", async () => {
    vi.stubGlobal("MessageChannel", class { port1 = { onmessage: null, close() {} }; port2 = { postMessage() {} }; });
    const played = Object.assign(Object.create(engine) as AbstractEngine, {
      customAnimationFrameRequester: null, _frameHandler: 0, onDisposeObservable: { addOnce() {} },
    });
    const lease = playFramePhase(played);
    let resolved = false;
    const paint = waitForGameLoadingPaint(played, new AbortController().signal).then(() => { resolved = true; });
    for (const callback of [...endFrame]) callback();
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(frames.size).toBe(1);
    flush(1);
    await paint;
    expect(endFrame.size).toBe(0);
    lease.release();
  });

  it("falls back to two animation frames when no end-frame fires", async () => {
    let resolved = false;
    const paint = waitForGameLoadingPaint(engine, new AbortController().signal)
      .then(() => {
        resolved = true;
      });
    flush(1);
    expect(resolved).toBe(false);
    flush(1);
    await paint;
    expect(resolved).toBe(true);
    expect(endFrame.size).toBe(0);
  });

  it("rejects on abort and cancels its pending frame", async () => {
    const controller = new AbortController();
    const paint = waitForGameLoadingPaint(engine, controller.signal);
    const rejected = expect(paint).rejects.toThrow();
    controller.abort();
    await rejected;
    expect(frames.size).toBe(0);
    expect(endFrame.size).toBe(0);
  });
});
