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
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const setInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) =>
    (delay === 200 ? 0 : setInterval(handler, delay, ...args)) as unknown as ReturnType<typeof globalThis.setInterval>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const sessionResult = (): PlaySessionResult => ({
  diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
  released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
  runtimeMode: "worker", lastTrace: null,
});

/** A loaded Play or Simulation overlay whose session records its input mode changes and its stop. */
async function startOverlay(mode: "play" | "simulate", extra?: ReactNode, setInputMode = vi.fn<PlaySession["setInputMode"]>().mockResolvedValue(undefined)) {
  const stop = vi.fn(sessionResult);
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setInputMode,
    requestPausedRedraw() {},
    stop,
  } as unknown as PlaySession);
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin(mode)!;
  const ownerStop = vi.spyOn(owner, "stop");
  render(<>
    <PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket} onClose={() => {}} />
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
    runtimeMode: "worker", lastTrace: null,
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
  await press(screen.getByTestId("play-console-open"));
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
  await press(screen.getByTestId("play-console-open"));
  await press(screen.getByTestId("play-canvas"));
  await act(async () => { controls!.setInputMode("game"); });
  expect(setInputMode.mock.calls).toEqual([["edit"], ["game"]]);
  expect(controls!.inputMode).toBe("game");
  expect(ownerStop).not.toHaveBeenCalled();

  // With the console open, its Escape closes it and Play continues; the next Escape stops.
  await press(screen.getByTestId("play-console-open"));
  await act(async () => { fireEvent.keyDown(await screen.findByTestId("debug-console-input"), { key: "Escape" }); });
  await waitFor(() => expect(screen.queryByTestId("debug-console")).toBeNull());
  expect(ownerStop).not.toHaveBeenCalled();
  await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
  expect(ownerStop.mock.calls).toEqual([[ticket]]);
});

it("takes a Simulation's pause on an error as the user's pause and opens the error's source", async () => {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", lastTrace: null,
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
  render(<PlayOverlay sharedEngine={{} as Engine} sessionOwner={owner} sessionTicket={ticket}
    pauseOnErrors onPausedAt={onPausedAt} onClose={() => {}} />);
  await act(async () => {});
  const options = vi.mocked(startPlaySession).mock.lastCall![0];
  expect(options.pauseOnErrors).toBe(true);

  const cause = { code: "runtime.assert", message: "Assertion failed", assetGuid: "Hero.class", graphId: "event-graph", nodeId: "check" };
  await act(async () => { options.onSessionPaused?.(true, cause); });
  expect(setPauseReason).toHaveBeenCalledWith("user", true);
  expect(onPausedAt).toHaveBeenCalledWith(cause);
});

it("starts a Simulation with the enabled breakpoints and sends it each change", async () => {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", lastTrace: null,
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

it("stops editor Play at a breakpoint behind the editor, and Resume returns to the game", async () => {
  const result: PlaySessionResult = {
    diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
    released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
    runtimeMode: "worker", lastTrace: null,
  };
  const boundary = (paused: boolean) => ({
    sessionGeneration: 0, requestId: 1, success: true, paused, pauseReasons: paused ? ["user" as const] : [],
    tickIndex: 3, sceneAssetGuid: "scene", sceneLoadId: 0, commandRevision: 0,
  });
  const setPauseReason = vi.fn<PlaySession["setPauseReason"]>(async (_reason, paused) => boundary(paused));
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    setPauseReason,
    setBreakpoints() {},
    observeGraphDebug() {},
    requestPausedRedraw() {},
    stop: () => result,
  } as unknown as PlaySession);
  let controls: SimulationControls | null = null;
  function Toolbar() {
    controls = useSimulationControls();
    return null;
  }
  const at = { assetGuid: "Content/Hero.class", graphId: "event-graph", nodeId: "print" };
  const store = new BreakpointStore();
  store.toggle(at, { className: "Hero", graphName: "Event Graph", nodeTitle: "Print" });
  const owner = new GameSessionOwner<PlaySessionResult>();
  const ticket = owner.begin("play")!;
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
  // Play runs with the breakpoints and Pause On Errors, as a Simulation does.
  const options = vi.mocked(startPlaySession).mock.lastCall![0];
  expect(options.breakpoints).toEqual([at]);
  expect(options.pauseOnErrors).toBe(true);
  expect(controls).toBeNull();

  const cause = { code: BREAKPOINT_PAUSE_CODE, message: "Breakpoint", ...at, instanceId: "hero", instanceLabel: "Hero" };
  await act(async () => { options.onSessionPaused?.(true, cause); });
  const overlay = screen.getByTestId("play-overlay");
  expect(setPauseReason).toHaveBeenLastCalledWith("user", true);
  expect(onPausedAt).toHaveBeenCalledWith(cause);
  expect(onPlayBreak).toHaveBeenLastCalledWith(cause);
  expect(overlay.classList.contains("hidden")).toBe(true);
  expect(controls).toMatchObject({ mode: "play", paused: true, stoppedAt: cause });

  await act(async () => { controls!.togglePause(); });
  expect(setPauseReason).toHaveBeenLastCalledWith("user", false);
  expect(onPlayBreak).toHaveBeenLastCalledWith(null);
  expect(overlay.classList.contains("hidden")).toBe(false);
  expect(controls).toBeNull();
});
