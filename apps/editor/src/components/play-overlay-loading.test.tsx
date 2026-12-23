import { StrictMode, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Engine } from "@babylonjs/core";
import { createDefaultScene, type CameraShakeCatalogEntry, type CurveAssetCatalogEntry, type TimelineClipAssetCatalogEntry } from "@haptic/core";
import { startPlaySession, type PlaySession, type PlaySessionResult } from "../services/play-session";
import { playSessionLoad } from "../services/play-session-boot";
import { PlayOverlay } from "./play-overlay";
import { blockingSceneLoadOpen } from "../lib/blocking-scene-loads";

vi.mock("../services/play-session", () => ({ startPlaySession: vi.fn() }));
vi.mock("../context/play-context", () => {
  const play = { appendLog: () => {} };
  return { usePlay: () => play };
});
// Stable: a new settings object each render would restart the session effect.
const appSettings = vi.hoisted(() => ({ settings: { debugMode: false } }));
vi.mock("../context/app-settings-context", () => ({
  useAppSettings: () => appSettings,
}));
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  // Keep persistent settings I/O outside the startup/failure UI contract.
  createAppSettingsStore: () => ({ load: () => new Promise(() => {}) }),
}));
vi.mock("@haptic/render/lifecycle-pause", () => ({ attachLifecyclePause: () => () => {} }));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // HUD polling is unrelated to the boot callback boundary exercised here.
  const setInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) =>
    (delay === 200 ? 0 : setInterval(handler, delay, ...args)) as unknown as ReturnType<typeof globalThis.setInterval>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); appSettings.settings.debugMode = false; });

async function openPendingPlay(strict = false) {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
  };
  const stop = vi.fn(() => result);
  vi.mocked(startPlaySession).mockImplementation((options) => {
    // The session's game input makes the canvas focusable.
    options.canvas.tabIndex = 0;
    return {
      handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
      executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
      stop,
    } as unknown as PlaySession;
  });
  const onClose = vi.fn();
  function Host() {
    const [closed, setClosed] = useState(false);
    return closed ? null : <PlayOverlay sharedEngine={{} as Engine} onClose={(value) => {
      onClose(value);
      setClosed(true);
    }} />;
  }
  render(strict ? <StrictMode><Host /></StrictMode> : <Host />);
  await act(async () => {});
  return { stop, result, onClose, callbacks: vi.mocked(startPlaySession).mock.lastCall![0] };
}

/** The load the overlay root publishes: `data-scene-loading`, phase and progress. */
function publishedLoad() {
  const root = screen.getByTestId("play-overlay");
  return { loading: root.dataset.sceneLoading, phase: root.dataset.sceneLoadPhase, progress: root.dataset.sceneLoadProgress };
}

it("shows no loading dialog from mount through the initial load and a Scene Layer spawned mid-game, publishing each on the root", async () => {
  const { callbacks } = await openPendingPlay();
  expect(screen.queryByTestId("scene-loading-dialog")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(publishedLoad()).toEqual({ loading: "true", phase: "Preparing Scene", progress: "0" });
  // A load in progress holds background captures on the shared Engine, as the dialog did.
  expect(blockingSceneLoadOpen()).toBe(true);
  act(() => callbacks.onSceneLoading?.({ sceneAssetGuid: "scene", sceneLoadId: 1, progress: 90, phase: "Presenting First Frame" }));
  expect(publishedLoad()).toEqual({ loading: "true", phase: "Presenting First Frame", progress: "90" });
  expect(screen.getByTestId("play-overlay").dataset.sceneLoadId).toBe("1");
  act(() => callbacks.onSceneLoading?.(null));
  expect(publishedLoad()).toEqual({ loading: "false", phase: undefined, progress: undefined });
  expect(blockingSceneLoadOpen()).toBe(false);

  // Create Scene Layer while the game runs.
  act(() => callbacks.onSceneLoading?.({ sceneAssetGuid: "hud", sceneLoadId: 1, layerId: "hud-layer", layerLoadId: 1,
    progress: 45, phase: "Loading Models" }));
  expect(publishedLoad()).toEqual({ loading: "true", phase: "Loading Models", progress: "45" });
  expect(screen.queryByTestId("scene-loading-dialog")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => callbacks.onSceneLoading?.(null));
  expect(publishedLoad().loading).toBe("false");
});

it("sends the runtime its Curves, Camera Shakes and Timeline Clips with the first load, before the Game Instance's On Init", async () => {
  vi.mocked(startPlaySession).mockImplementation((options) => {
    options.canvas.tabIndex = 0;
    return { handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } }, stop: () => ({}) } as unknown as PlaySession;
  });
  const curveAssets = [{ guid: "curve", type: "FloatCurve", name: "Ease", payload: { keys: [] } }] as unknown as CurveAssetCatalogEntry[];
  const cameraShakeAssets = [{ guid: "shake", name: "Bump", payload: {} }] as unknown as CameraShakeCatalogEntry[];
  const timelineClipAssets = [{ guid: "clip", name: "Door" }] as unknown as TimelineClipAssetCatalogEntry[];
  render(<PlayOverlay sharedEngine={{} as Engine} onClose={() => {}} scene={createDefaultScene()}
    curveAssets={curveAssets} cameraShakeAssets={cameraShakeAssets} timelineClipAssets={timelineClipAssets} />);
  await act(async () => {});
  const { loadControl } = playSessionLoad(vi.mocked(startPlaySession).mock.lastCall![0], false);
  expect(loadControl).toMatchObject({ curveAssets, cameraShakeAssets, timelineClipAssets });
});

it("publishes each phase as it arrives, even when a later phase replaces it in the same task", async () => {
  const { callbacks } = await openPendingPlay();
  act(() => callbacks.onSceneLoading?.(null));
  const phases: Array<string | null> = [];
  const observer = new MutationObserver((records) => phases.push(...records.map((record) => record.oldValue)));
  observer.observe(screen.getByTestId("play-overlay"), { attributes: true, attributeOldValue: true, attributeFilter: ["data-scene-load-phase"] });
  // Change Scene: the game acknowledges the paint at the end of the frame that began the load.
  act(() => {
    callbacks.onSceneLoading?.({ sceneAssetGuid: "scene", sceneLoadId: 2, progress: 0, phase: "Preparing Scene" });
    callbacks.onSceneLoading?.({ sceneAssetGuid: "scene", sceneLoadId: 2, progress: 10, phase: "Removing Previous Scene" });
  });
  await act(async () => {});
  observer.disconnect();
  expect(phases).toContain("Preparing Scene");
  expect(publishedLoad()).toEqual({ loading: "true", phase: "Removing Previous Scene", progress: "10" });
});

it.each([
  ["an instant", 0],
  ["a several-frame", 3],
])("gives game input to the canvas as the session starts and keeps it through %s load", async (_load, updates) => {
  // Debug Mode also shows Copy Load Details during the load, which must not take focus.
  appSettings.settings.debugMode = true;
  const { callbacks } = await openPendingPlay();
  const canvas = screen.getByTestId("play-canvas");
  expect(document.activeElement).toBe(canvas);
  for (let update = 0; update < updates; update += 1) {
    act(() => callbacks.onSceneLoading?.({ sceneAssetGuid: "scene", sceneLoadId: 1, progress: 30 * update, phase: "Loading Models" }));
    expect(document.activeElement).toBe(canvas);
  }
  act(() => callbacks.onSceneLoading?.(null));
  expect(screen.getByTestId("play-overlay").dataset.sceneLoading).toBe("false");
  expect(document.activeElement).toBe(canvas);
});

it("ends Play on a failed load: background captures resume and the session stops", async () => {
  const { callbacks, stop, result, onClose } = await openPendingPlay();
  act(() => callbacks.onSceneLoading?.({ sceneAssetGuid: "scene", sceneLoadId: 1, progress: 45, phase: "Loading Models" }));
  act(() => callbacks.onSceneLoadFailed?.());
  expect(blockingSceneLoadOpen()).toBe(false);
  expect(screen.queryByTestId("scene-loading-dialog")).toBeNull();
  act(() => callbacks.onFatalDiagnostic?.());
  await waitFor(() => expect(screen.queryByTestId("play-overlay")).toBeNull());
  expect(stop).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledExactlyOnceWith(result);
});

it.each([false, true])("offers Copy Load Details while loading only in Debug Mode (%s)", async (debugMode) => {
  appSettings.settings.debugMode = debugMode;
  const { callbacks } = await openPendingPlay();
  expect(screen.queryByTestId("scene-loading-copy")?.textContent ?? null).toBe(debugMode ? "Copy Load Details" : null);
  act(() => callbacks.onSceneLoading?.(null));
  expect(screen.queryByTestId("scene-loading-copy")).toBeNull();
});

it.each(["Stop", "failure", "quit"] as const)("closes pending startup on %s before the worker sends a scene token", async (action) => {
  const { callbacks, stop, result, onClose } = await openPendingPlay();
  if (action === "Stop") fireEvent.click(screen.getByTestId("play-overlay-close"));
  else if (action === "quit") act(() => callbacks.onSessionEnded?.());
  else act(() => callbacks.onFatalDiagnostic?.());
  await waitFor(() => expect(screen.queryByTestId("play-overlay")).toBeNull());
  expect(stop).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledExactlyOnceWith(result);
});

it("closes a failed startup once when Stop is pressed before the overlay unmounts", async () => {
  vi.mocked(startPlaySession).mockImplementationOnce(() => { throw new Error("Engine unavailable"); });
  const onClose = vi.fn();
  render(<PlayOverlay sharedEngine={{} as Engine} onClose={onClose} />);
  await act(async () => {});
  expect(onClose).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTestId("play-overlay-close"));
  await act(async () => {});
  expect(onClose).toHaveBeenCalledOnce();
});

it("does not allocate a second runtime during StrictMode effect probing", async () => {
  const before = vi.mocked(startPlaySession).mock.calls.length;
  const { stop } = await openPendingPlay(true);
  expect(vi.mocked(startPlaySession).mock.calls.length - before).toBe(1);
  cleanup();
  await act(async () => {});
  expect(stop).toHaveBeenCalledOnce();
});
