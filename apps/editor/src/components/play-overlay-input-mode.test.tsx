import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Engine } from "@babylonjs/core";
import { GameSessionOwner } from "../services/game-session-owner";
import { startPlaySession, type PlaySession, type PlaySessionResult } from "../services/play-session";
import { PlayOverlay } from "./play-overlay";
import { BREAKPOINT_PAUSE_CODE } from "@haptic/bridge";
import { BreakpointStoreProvider } from "../context/breakpoints-context";
import { SimulationControlsProvider, useSimulationControls, type SimulationControls } from "../context/simulation-controls-context";
import { BreakpointStore } from "../services/breakpoint-store";
import { PLAY_BREAK_RESUME_FALLBACK_MS } from "../lib/play-break-resume";
import { playTools } from "../lib/play-tools";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { Dialog, DialogContent, DialogTitle } from "@haptic/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@haptic/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";

vi.mock("../services/play-session", () => ({ startPlaySession: vi.fn() }));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({}),
}));
// Stable: a new callback each render would restart the session effect.
vi.mock("../context/app-settings-context", () => ({
  useAppSettings: () => ({ settings: {} }),
}));
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  createAppSettingsStore: () => ({ load: () => new Promise(() => {}) }),
}));
vi.mock("@haptic/render/lifecycle-pause", () => ({ attachLifecyclePause: () => () => {} }));

beforeEach(() => {
  playTools.reset();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const setInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) =>
    (delay === 200 ? 0 : setInterval(handler, delay, ...args)) as unknown as ReturnType<typeof globalThis.setInterval>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const sessionResult = (): PlaySessionResult => ({
  diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
  released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
  runtimeMode: "worker", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
});

/** A loaded Play or Simulation overlay whose session records its input mode changes and its stop. */
async function startOverlay(mode: "play" | "simulate", extra?: ReactNode, setInputMode = vi.fn<PlaySession["setInputMode"]>().mockResolvedValue(undefined), props: { playToolbar?: boolean; pauseOnPlay?: boolean } = {}) {
  const stop = vi.fn(sessionResult);
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setInputMode,
    setPauseReason: () => Promise.resolve({ success: true, paused: true, pauseReasons: ["user"] }),
    requestPausedRedraw() {},
    stop,
  } as unknown as PlaySession);
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin(mode)!;
  const ownerStop = vi.spyOn(owner, "stop");
  render(<>
    <PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket} {...props} onClose={() => {}} />
    {extra}
  </>);
  await act(async () => {});
  act(() => vi.mocked(startPlaySession).mock.lastCall![0].onSceneLoading?.(null));
  expect(screen.getByTestId("play-overlay").dataset.sceneLoading).toBe("false");
  return { owner, ticket, ownerStop, stop, setInputMode, canvas: screen.getByTestId("play-canvas") };
}

it.each(["play", "simulate"] as const)("stops %s on Escape from the game through the Stop button's path, never switching input", async (mode) => {
  const { ticket, ownerStop, stop, setInputMode, canvas } = await startOverlay(mode);
  canvas.focus();
  const event = createEvent.keyDown(canvas, { key: "Escape", code: "Escape" });
  await act(async () => { fireEvent(canvas, event); });
  // The overlay's Stop (`play-overlay-close`) and the toolbar's both end the session through its owner.
  expect(ownerStop.mock.calls).toEqual([[ticket]]);
  await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  expect(event.defaultPrevented).toBe(true);
  expect(setInputMode).not.toHaveBeenCalled();
});

it("gives resumed Play the keyboard, as after it starts, but leaves it to Step and to the debug tools' panel", async () => {
  const { canvas } = await startOverlay("play");
  const session = vi.mocked(startPlaySession).mock.results.at(-1)!.value as PlaySession;
  session.setPauseReason = async (_reason, paused) => ({
    sessionGeneration: 0, requestId: 1, success: true, paused, pauseReasons: paused ? ["user" as const] : [],
    tickIndex: 1, sceneAssetGuid: "scene", sceneLoadId: 0, commandRevision: 0,
  });
  session.step = vi.fn() as never;
  const press = async (testId: string) => {
    const button = screen.getByTestId(testId);
    button.focus();
    await act(async () => { fireEvent.click(button); });
    return button;
  };
  // The session makes the canvas focusable.
  canvas.tabIndex = 0;
  canvas.focus();
  // Paused, the button keeps it: the next press resumes. So does Step, for the next step.
  await press("play-overlay-pause");
  expect(document.activeElement).toBe(screen.getByTestId("play-overlay-pause"));
  await press("play-overlay-step");
  expect(document.activeElement).toBe(screen.getByTestId("play-overlay-step"));
  await press("play-overlay-pause");
  expect(document.activeElement).toBe(canvas);
  await press("play-overlay-pause");
  await act(async () => { fireEvent.click(screen.getByTestId("play-tools-open")); });
  await press("play-panel-pause");
  expect(document.activeElement).toBe(screen.getByTestId("play-panel-pause"));
  expect(screen.getByTestId("play-panel-pause").getAttribute("aria-label")).toBe("Pause");
});

it("lets a locked mouse go on Escape, and stops Play only on the next one", async () => {
  const { ownerStop, canvas } = await startOverlay("play");
  let locked: Element | null = canvas;
  Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => locked });
  const originalExit = document.exitPointerLock;
  document.exitPointerLock = () => { locked = null; };
  try {
    await act(async () => { fireEvent.keyDown(canvas, { key: "Escape" }); });
    expect(locked).toBeNull();
    expect(ownerStop).not.toHaveBeenCalled();
    await act(async () => { fireEvent.keyDown(canvas, { key: "Escape" }); });
    expect(ownerStop).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(document, "pointerLockElement");
    document.exitPointerLock = originalExit;
  }
});

/** A finger's (or `type`'s) tap at a time, in the milliseconds of the event's own clock. */
function tap(target: Element, at: number, type: "touch" | "mouse" = "touch") {
  const where = { pointerType: type, clientX: 200, clientY: 120 } as const;
  dispatchPointerEvent(target, "pointerdown", { ...where, timeStamp: at });
  dispatchPointerEvent(target, "pointerup", { ...where, timeStamp: at + 40 });
  fireEvent.click(target);
}

it("stops Play on a double tap on the game while its toolbar is hidden, and Escape still does", async () => {
  const hidden = await startOverlay("play", null, undefined, { playToolbar: false });
  expect(screen.queryByTestId("play-overlay-close")).toBeNull();
  await act(async () => { tap(hidden.canvas, 1000, "mouse"); tap(hidden.canvas, 1150, "mouse"); });
  expect(hidden.ownerStop).not.toHaveBeenCalled();
  await act(async () => { tap(hidden.canvas, 2000); tap(hidden.canvas, 2150); });
  // The Stop button's own path.
  expect(hidden.ownerStop.mock.calls).toEqual([[hidden.ticket]]);
  cleanup();

  const escaped = await startOverlay("play", null, undefined, { playToolbar: false });
  await act(async () => { fireEvent.keyDown(escaped.canvas, { key: "Escape" }); });
  expect(escaped.ownerStop).toHaveBeenCalledTimes(1);
});

it("leaves a double tap to the game while Play has its toolbar, paused included, and to a Simulation always", async () => {
  const paused = await startOverlay("play", null, undefined, { playToolbar: false, pauseOnPlay: true });
  expect(screen.getByTestId("play-overlay-close")).toBeTruthy();
  await act(async () => { tap(paused.canvas, 1000); tap(paused.canvas, 1150); });
  expect(paused.ownerStop).not.toHaveBeenCalled();
  cleanup();

  const shown = await startOverlay("play");
  expect(screen.getByTestId("play-overlay-close")).toBeTruthy();
  await act(async () => { tap(shown.canvas, 1000); tap(shown.canvas, 1150); });
  expect(shown.ownerStop).not.toHaveBeenCalled();
  cleanup();

  const simulated = await startOverlay("simulate", null, undefined, { playToolbar: false });
  await act(async () => { tap(simulated.canvas, 1000); tap(simulated.canvas, 1150); });
  expect(simulated.ownerStop).not.toHaveBeenCalled();
});

it("stops Play on Escape from another editor panel, but leaves a text field and a held key alone", async () => {
  const { ownerStop } = await startOverlay("simulate", <>
    <input data-testid="panel-field" />
    <button type="button" data-testid="panel-button">Panel</button>
  </>);
  const field = screen.getByTestId("panel-field");
  field.focus();
  await act(async () => { fireEvent.keyDown(field, { key: "Escape" }); });
  const button = screen.getByTestId("panel-button");
  button.focus();
  await act(async () => { fireEvent.keyDown(button, { key: "Escape", repeat: true }); });
  await act(async () => { fireEvent.keyDown(button, { key: "Escape", shiftKey: true }); });
  expect(ownerStop).not.toHaveBeenCalled();
  await act(async () => { fireEvent.keyDown(button, { key: "Escape" }); });
  expect(ownerStop).toHaveBeenCalledTimes(1);
});

it("lets an open menu and an open dialog take Escape first; the next Escape stops Play", async () => {
  const { ownerStop } = await startOverlay("play", <>
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
      <DropdownMenuContent><DropdownMenuItem>Item</DropdownMenuItem></DropdownMenuContent>
    </DropdownMenu>
  </>);
  const menu = await screen.findByRole("menu");
  await act(async () => { fireEvent.keyDown(menu, { key: "Escape" }); });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(ownerStop).not.toHaveBeenCalled();
  cleanup();

  const dialog = await startOverlay("play", <Dialog defaultOpen>
    <DialogContent><DialogTitle>Settings</DialogTitle></DialogContent>
  </Dialog>);
  const content = await screen.findByRole("dialog");
  await act(async () => { fireEvent.keyDown(content, { key: "Escape" }); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(dialog.ownerStop).not.toHaveBeenCalled();
  await act(async () => { fireEvent.keyDown(dialog.canvas, { key: "Escape" }); });
  expect(dialog.ownerStop).toHaveBeenCalledTimes(1);
});

it("stops Play on an Escape that also closes a tooltip, which claims nothing", async () => {
  const { ownerStop } = await startOverlay("play", <Tooltip defaultOpen>
    <TooltipTrigger data-testid="hinted">Hinted</TooltipTrigger>
    <TooltipContent>Hint</TooltipContent>
  </Tooltip>);
  await screen.findByText("Hint");
  const trigger = screen.getByTestId("hinted");
  trigger.focus();
  await act(async () => { fireEvent.keyDown(trigger, { key: "Escape" }); });
  await waitFor(() => expect(screen.queryByText("Hint")).toBeNull());
  expect(ownerStop).toHaveBeenCalledTimes(1);
});

it("keeps Tab releasing Simulation game input after a failed release, without stopping", async () => {
  const setInputMode = vi.fn<PlaySession["setInputMode"]>()
    .mockRejectedValueOnce(new Error("Game input could not be reset"))
    .mockResolvedValue(undefined);
  const { ownerStop, canvas } = await startOverlay("simulate", null, setInputMode);
  await act(async () => { fireEvent.keyDown(canvas, { key: "Tab" }); });
  expect(screen.getByRole("alert").textContent).toContain("Game input could not be reset");
  // The session is still in Game Input, so Tab must retry the release.
  await act(async () => { fireEvent.keyDown(canvas, { key: "Tab" }); });
  expect(setInputMode.mock.calls).toEqual([["edit"], ["edit"]]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(ownerStop).not.toHaveBeenCalled();
});

it("keeps Simulation input through viewport presses, the debug toolbar and the console; only the toggle switches it", async () => {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
  };
  const setInputMode = vi.fn<PlaySession["setInputMode"]>().mockResolvedValue(undefined);
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setInputMode,
    requestPausedRedraw() {},
    stop: () => result,
  } as unknown as PlaySession);
  let controls: SimulationControls | null = null;
  function Toolbar() {
    controls = useSimulationControls();
    return null;
  }
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin("simulate")!;
  const ownerStop = vi.spyOn(owner, "stop");
  render(
    <SimulationControlsProvider>
      <PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket} onClose={() => {}} />
      <Toolbar />
    </SimulationControlsProvider>,
  );
  await act(async () => {});
  act(() => vi.mocked(startPlaySession).mock.lastCall![0].onSceneLoading?.(null));
  expect(screen.getByTestId("play-overlay").dataset.sceneLoading).toBe("false");
  const press = async (target: Element) => {
    await act(async () => {
      fireEvent.pointerDown(target);
      fireEvent.pointerUp(target);
      fireEvent.click(target);
    });
  };

  // The game view, the overlay around it, and editor chrome outside the viewport.
  await press(screen.getByTestId("play-canvas"));
  await press(screen.getByTestId("play-overlay"));
  await press(document.body);
  // The debug toolbar does what its buttons say.
  await press(screen.getByTestId("play-stats-toggle"));
  expect(screen.getByTestId("play-stats-toggle").getAttribute("aria-pressed")).toBe("true");
  await press(screen.getByTestId("play-tools-open"));
  const consoleInput = await screen.findByTestId("debug-console-input");
  // Tab completes and Escape closes in the console; neither is the game's keyboard, and Escape there does not stop.
  await act(async () => { fireEvent.keyDown(consoleInput, { key: "Tab" }); });
  await act(async () => { fireEvent.keyDown(consoleInput, { key: "Escape" }); });
  await waitFor(() => expect(screen.queryByTestId("debug-console")).toBeNull());
  expect(setInputMode).not.toHaveBeenCalled();
  expect(ownerStop).not.toHaveBeenCalled();
  expect(controls!.inputMode).toBe("game");

  await act(async () => { controls!.setInputMode("edit"); });
  expect(controls!.inputMode).toBe("edit");
  await press(screen.getByTestId("play-stats-toggle"));
  await press(screen.getByTestId("play-tools-open"));
  await screen.findByTestId("debug-console-input");
  await press(screen.getByTestId("play-canvas"));
  await act(async () => { controls!.setInputMode("game"); });
  expect(setInputMode.mock.calls).toEqual([["edit"], ["game"]]);
  expect(controls!.inputMode).toBe("game");
  expect(ownerStop).not.toHaveBeenCalled();

  // The console is still open, as only its button, Escape or Close closes it: its Escape does and Play continues; the
  // next Escape stops.
  expect(screen.getByTestId("play-tools-open").getAttribute("aria-pressed")).toBe("true");
  await act(async () => { fireEvent.keyDown(screen.getByTestId("debug-console-input"), { key: "Escape" }); });
  await waitFor(() => expect(screen.queryByTestId("debug-console")).toBeNull());
  expect(ownerStop).not.toHaveBeenCalled();
  await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
  expect(ownerStop.mock.calls).toEqual([[ticket]]);
});

it("takes a Simulation's pause on an error as the user's pause and opens the error's source", async () => {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
  };
  const setPauseReason = vi.fn<PlaySession["setPauseReason"]>().mockResolvedValue({
    sessionGeneration: 0, requestId: 1, success: true, paused: true, pauseReasons: ["user"],
    tickIndex: 3, sceneAssetGuid: "scene", sceneLoadId: 0, commandRevision: 0,
  });
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setPauseReason,
    requestPausedRedraw() {},
    stop: () => result,
  } as unknown as PlaySession);
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin("simulate")!;
  const onPausedAt = vi.fn();
  const controls: { current: SimulationControls | null } = { current: null };
  const Controls = () => { controls.current = useSimulationControls(); return null; };
  render(<SimulationControlsProvider>
    <PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket}
      pauseOnErrors onPausedAt={onPausedAt} onClose={() => {}} />
    <Controls />
  </SimulationControlsProvider>);
  await act(async () => {});
  const options = vi.mocked(startPlaySession).mock.lastCall![0];
  expect(options.pauseOnErrors).toBe(true);

  const cause = { code: "runtime.assert", message: "Assertion failed", assetGuid: "Hero.class", graphId: "event-graph", nodeId: "check" };
  await act(async () => { options.onSessionPaused?.(true, cause); });
  expect(setPauseReason).toHaveBeenCalledWith("user", true);
  expect(onPausedAt).toHaveBeenCalledWith(cause);
  // The toolbar says what the error is until the session resumes.
  expect(controls.current!.stoppedAt).toBe(cause);
  await act(async () => { options.onSessionPaused?.(false); });
  expect(controls.current!.stoppedAt).toBeNull();
});

it("starts a Simulation with the enabled breakpoints and sends it each change", async () => {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
  };
  const setBreakpoints = vi.fn<PlaySession["setBreakpoints"]>();
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setBreakpoints,
    requestPausedRedraw() {},
    stop: () => result,
  } as unknown as PlaySession);
  const label = { className: "Hero", graphName: "Event Graph", nodeTitle: "Print String" };
  const at = (nodeId: string) => ({ assetGuid: "Content/Hero.class", graphId: "event-graph", nodeId });
  const store = new BreakpointStore();
  store.toggle(at("on"), label);
  store.toggle(at("off"), label);
  store.setEnabled(at("off"), false);
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin("simulate")!;
  render(
    <BreakpointStoreProvider store={store}>
      <PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket} onClose={() => {}} />
    </BreakpointStoreProvider>,
  );
  await act(async () => {});
  expect(vi.mocked(startPlaySession).mock.lastCall![0].breakpoints).toEqual([at("on")]);

  act(() => store.setEnabled(at("off"), true));
  act(() => store.remove(at("on")));
  expect(setBreakpoints.mock.calls).toEqual([[[at("on"), at("off")]], [[at("off")]]]);
});

/**
 * Editor Play with breakpoints and Pause on Errors, inside the toolbar's controls. Its session's ticks are the
 * test's: `tick()` settles every `afterNextTick` waiting so far, as a completed runtime tick does.
 */
async function startStoppablePlay(mode: "play" | "simulate" = "play") {
  const boundary = (paused: boolean) => ({
    sessionGeneration: 0, requestId: 1, success: true, paused, pauseReasons: paused ? ["user" as const] : [],
    tickIndex: 3, sceneAssetGuid: "scene", sceneLoadId: 0, commandRevision: 0,
  });
  const setPauseReason = vi.fn<PlaySession["setPauseReason"]>(async (_reason, paused) => boundary(paused));
  const tickWaiters: Array<(ticked: boolean) => void> = [];
  const settleTicks = (ticked: boolean) => { for (const resolve of tickWaiters.splice(0)) resolve(ticked); };
  const afterNextTick = vi.fn<PlaySession["afterNextTick"]>(() => new Promise((resolve) => { tickWaiters.push(resolve); }));
  // The session ends any wait for a tick when it stops.
  const stop = vi.fn(() => { settleTicks(false); return sessionResult(); });
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setPauseReason,
    afterNextTick,
    setBreakpoints() {},
    observeGraphDebug() {},
    requestPausedRedraw() {},
    stop,
  } as unknown as PlaySession);
  const controls: { current: SimulationControls | null } = { current: null };
  function Toolbar() {
    controls.current = useSimulationControls();
    return null;
  }
  const at = (nodeId: string) => ({ assetGuid: "Content/Hero.class", graphId: "event-graph", nodeId });
  const store = new BreakpointStore();
  store.toggle(at("print"), { className: "Hero", graphName: "Event Graph", nodeTitle: "Print" });
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin(mode)!;
  const onPausedAt = vi.fn();
  const onPlayBreak = vi.fn();
  render(
    <SimulationControlsProvider>
      <BreakpointStoreProvider store={store}>
        <PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket}
          pauseOnErrors onPausedAt={onPausedAt} onPlayBreak={onPlayBreak} onClose={() => {}} />
      </BreakpointStoreProvider>
      <Toolbar />
    </SimulationControlsProvider>,
  );
  await act(async () => {});
  const options = vi.mocked(startPlaySession).mock.lastCall![0];
  act(() => options.onSceneLoading?.(null));
  await waitFor(() => expect(screen.queryByTestId("scene-loading-dialog")).toBeNull());
  const breakpointAt = (nodeId: string) =>
    ({ code: BREAKPOINT_PAUSE_CODE, message: "Breakpoint", ...at(nodeId), instanceId: "hero", instanceLabel: "Hero" });
  const overlay = screen.getByTestId("play-overlay");
  // The overlay root after each change of its class or its stop marker.
  const shown: string[] = [];
  const observer = new MutationObserver(() => shown.push(
    `${overlay.classList.contains("hidden") ? "hidden" : "shown"}${overlay.hasAttribute("data-play-break") ? "+break" : ""}`));
  observer.observe(overlay, { attributes: true, attributeFilter: ["class", "data-play-break"] });
  return {
    owner, ticket, options, at, breakpointAt, overlay, controls, onPausedAt, onPlayBreak,
    setPauseReason, afterNextTick, stop,
    // The game canvas takes input back when the view shows (jsdom cannot focus a canvas without a tab index).
    focusCanvas: vi.spyOn(screen.getByTestId("play-canvas"), "focus"),
    /** What the overlay told the Play provider from the first stop on (it reports no stop once it mounts). */
    playBreaks: () => {
      const values = onPlayBreak.mock.calls.map(([value]) => value as unknown);
      return values.slice(values.findIndex((value) => value !== null));
    },
    /** The overlay root's states so far, distinct in a row (MutationObserver records arrive one per attribute). */
    shown: async () => { await act(async () => {}); return shown.filter((state, index) => state !== shown[index - 1]); },
    tick: async () => { await act(async () => { settleTicks(true); }); },
  };
}

it("answers a Simulation the console paused or resumed with one press of Resume or Pause", async () => {
  const { options, controls, setPauseReason } = await startStoppablePlay("simulate");
  await act(async () => { options.onSessionPaused?.(true); });
  expect(controls.current).toMatchObject({ mode: "simulate", paused: true });
  await act(async () => { controls.current!.togglePause(); });
  expect(setPauseReason.mock.calls).toEqual([["user", false]]);
  await act(async () => { options.onSessionPaused?.(true); });
  await act(async () => { options.onSessionPaused?.(false); });
  await act(async () => { controls.current!.togglePause(); });
  expect(setPauseReason.mock.calls).toEqual([["user", false], ["user", true]]);
});

it.each([
  ["play", "over the whole screen", true, false],
  ["play", "beside the game", false, false],
  ["simulate", "over the whole screen", true, false],
  ["simulate", "beside the game", false, true],
] as const)("a stop in %s with the console open %s leaves the graph it opens uncovered", async (mode, _where, fullScreen, stays) => {
  const { options, breakpointAt } = await startStoppablePlay(mode);
  act(() => playTools.restore({ fullScreen, height: 0.5 }));
  await act(async () => { fireEvent.click(screen.getByTestId("play-tools-open")); });
  expect(await screen.findByTestId("debug-console")).toBeTruthy();
  await act(async () => { options.onSessionPaused?.(true, breakpointAt("print")); });
  if (stays) expect(screen.getByTestId("debug-console")).toBeTruthy();
  else await waitFor(() => expect(screen.queryByTestId("debug-console")).toBeNull());
});

it("stops editor Play at a breakpoint behind the editor, and Resume returns to the game after a tick that does not stop", async () => {
  const play = await startStoppablePlay();
  const { options, at, overlay, controls, onPausedAt, onPlayBreak, setPauseReason, afterNextTick, focusCanvas } = play;
  // Play runs with the breakpoints and Pause on Errors, as a Simulation does.
  expect(options.breakpoints).toEqual([at("print")]);
  expect(options.pauseOnErrors).toBe(true);
  expect(controls.current).toBeNull();

  const cause = play.breakpointAt("print");
  await act(async () => { options.onSessionPaused?.(true, cause); });
  expect(setPauseReason).toHaveBeenLastCalledWith("user", true);
  expect(onPausedAt).toHaveBeenCalledWith(cause);
  expect(onPlayBreak).toHaveBeenLastCalledWith(cause);
  expect(overlay.classList.contains("hidden")).toBe(true);
  expect(controls.current).toMatchObject({ mode: "play", paused: true, pausePending: false, stoppedAt: cause });

  await act(async () => { controls.current!.togglePause(); });
  expect(setPauseReason).toHaveBeenLastCalledWith("user", false);
  // The game runs one tick behind the editor, which still presents the stop with Resume and stepping pending.
  expect(afterNextTick).toHaveBeenCalledTimes(1);
  expect(overlay.classList.contains("hidden")).toBe(true);
  expect(play.playBreaks()).toEqual([cause]);
  expect(controls.current).toMatchObject({ mode: "play", paused: true, pausePending: true, stepPending: true, stoppedAt: cause });

  await play.tick();
  expect(play.playBreaks()).toEqual([cause, null]);
  expect(overlay.classList.contains("hidden")).toBe(false);
  expect(overlay.hasAttribute("data-play-break")).toBe(false);
  expect(focusCanvas).toHaveBeenCalledTimes(1);
  expect(controls.current).toBeNull();
  expect(await play.shown()).toEqual(["hidden+break", "shown"]);
});

it("tells the toolbar the error Play stopped on, until it resumes", async () => {
  const play = await startStoppablePlay();
  const { options, controls } = play;
  const cause = { code: "runtime.uncaught", message: "Front Door could not be loaded", assetGuid: "assets/Door.class.hasset" };
  await act(async () => { options.onSessionPaused?.(true, cause); });
  expect(controls.current).toMatchObject({ mode: "play", paused: true, stoppedAt: cause });
  await act(async () => { controls.current!.togglePause(); });
  await play.tick();
  expect(controls.current).toBeNull();
});

it("moves a Play stop to the breakpoint the tick after Resume hits, never showing the game in between", async () => {
  const play = await startStoppablePlay();
  const { options, overlay, controls, onPausedAt, setPauseReason, focusCanvas } = play;
  const first = play.breakpointAt("print");
  const second = play.breakpointAt("set-health");
  await act(async () => { options.onSessionPaused?.(true, first); });
  await act(async () => { controls.current!.togglePause(); });
  expect(setPauseReason).toHaveBeenLastCalledWith("user", false);

  // The tick stops at the next node: its pause arrives before the tick is reported complete.
  await act(async () => { options.onSessionPaused?.(true, second); });
  await play.tick();
  expect(setPauseReason).toHaveBeenLastCalledWith("user", true);
  expect(onPausedAt.mock.calls).toEqual([[first], [second]]);
  expect(play.playBreaks()).toEqual([first, second]);
  expect(await play.shown()).toEqual(["hidden+break"]);
  expect(overlay.classList.contains("hidden")).toBe(true);
  expect(focusCanvas).not.toHaveBeenCalled();
  expect(controls.current).toMatchObject({ mode: "play", paused: true, pausePending: false, stepPending: false, stoppedAt: second });

  // Resume from the second stop returns to the game as usual.
  await act(async () => { controls.current!.togglePause(); });
  await play.tick();
  expect(play.playBreaks()).toEqual([first, second, null]);
  expect(overlay.classList.contains("hidden")).toBe(false);
});

it("keeps stopped Play hidden when it ends while Resume waits for a tick", async () => {
  const play = await startStoppablePlay();
  const { options, owner, ticket, overlay, controls, stop } = play;
  const cause = play.breakpointAt("print");
  await act(async () => { options.onSessionPaused?.(true, cause); });
  await act(async () => { controls.current!.togglePause(); });
  // Stop before the tick: the session ends the wait, and the overlay closes as it is.
  await act(async () => { await owner.stop(ticket); });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(await play.shown()).toEqual(["hidden+break"]);
  expect(overlay.classList.contains("hidden")).toBe(true);
  expect(play.playBreaks()).toEqual([cause]);
});

it("shows resumed Play after a short wait when no tick is reported", async () => {
  const play = await startStoppablePlay();
  const { options, overlay, controls, onPlayBreak } = play;
  await act(async () => { options.onSessionPaused?.(true, play.breakpointAt("print")); });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => { controls.current!.togglePause(); });
    await act(async () => { vi.advanceTimersByTime(PLAY_BREAK_RESUME_FALLBACK_MS - 1); });
    expect(overlay.classList.contains("hidden")).toBe(true);
    await act(async () => { vi.advanceTimersByTime(1); });
  } finally {
    vi.useRealTimers();
  }
  expect(overlay.classList.contains("hidden")).toBe(false);
  expect(onPlayBreak).toHaveBeenLastCalledWith(null);
});
