import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { PLAY_PANEL_HEIGHT, playTools } from "../lib/play-tools";
import { usePlayToolPanel } from "../lib/use-play-tool-panel";
import { DiagnosticResultsStore } from "../services/diagnostic-results-store";
import { PlayToolPanel } from "./play-tool-panel";

beforeEach(() => playTools.reset());
afterEach(cleanup);

const noGame = { current: null };
const panelHook = (diagnostics: DiagnosticResultsStore | null, options: { inspector?: boolean; profiler?: boolean } = {}) =>
  renderHook(() => usePlayToolPanel({ inspector: options.inspector ?? true, profiler: options.profiler ?? true, diagnostics, gameView: noGame }));

it("shows one tool at a time, the Profiler from the editor's own store among them", () => {
  const diagnostics = new DiagnosticResultsStore();
  const { result } = panelHook(diagnostics);
  expect(playTools.getSnapshot().tools).toEqual(["console", "inspector", "profiler"]);
  act(() => result.current.toggle());
  expect(result.current.tool).toBe("console");
  act(() => playTools.show("profiler"));
  expect(result.current.tool).toBe("profiler");
  expect(diagnostics.getSnapshot().open).toBe(true);
  act(() => playTools.show("inspector"));
  expect(result.current.tool).toBe("inspector");
  expect(diagnostics.getSnapshot().open).toBe(false);
  act(() => result.current.toggle());
  expect(result.current.tool).toBeNull();
  // The toolbar's button opens the last tool shown.
  act(() => result.current.toggle());
  expect(result.current.tool).toBe("inspector");
});

it("gives way to the Profiler when a recording ends and opens it", () => {
  const diagnostics = new DiagnosticResultsStore();
  const { result } = panelHook(diagnostics);
  act(() => result.current.toggle());
  act(() => diagnostics.open("summary"));
  expect(result.current.tool).toBe("profiler");
  act(() => diagnostics.close());
  expect(result.current.tool).toBeNull();
});

it("closes only the tool it is asked to, and offers nothing once the session is over", () => {
  const { result, unmount } = panelHook(null, { inspector: false, profiler: false });
  expect(playTools.getSnapshot().tools).toEqual(["console"]);
  act(() => result.current.toggle());
  act(() => result.current.close("inspector"));
  expect(result.current.tool).toBe("console");
  act(() => result.current.close("console"));
  expect(result.current.tool).toBeNull();
  unmount();
  expect(playTools.getSnapshot().tools).toEqual([]);
});

function offer(shown: () => "console" | "profiler" | null, show = vi.fn(), gameView: () => HTMLElement | null = () => null) {
  playTools.register({ openers: { console: () => show("console"), profiler: () => show("profiler") }, shown, gameView });
  return show;
}

it("switches to another tool from its tabs, and has none for the only tool", () => {
  const show = offer(() => "console");
  const view = render(<PlayToolPanel tool="console" open onOpenChange={() => {}}>Lines</PlayToolPanel>);
  expect(screen.getByRole("dialog", { name: "Console" })).toBeTruthy();
  expect(screen.getByTestId("play-panel-tab-console").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByTestId("play-panel-tab-console"));
  expect(show).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("play-panel-tab-profiler"));
  expect(show).toHaveBeenCalledExactlyOnceWith("profiler");
  // The Profiler after the game stopped: nothing to switch to.
  act(() => playTools.reset());
  view.rerender(<PlayToolPanel tool="profiler" open onOpenChange={() => {}}>Results</PlayToolPanel>);
  expect(screen.queryByRole("group", { name: "Debug Tool" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Profiler" })).toBeTruthy();
});

it("opens over the whole screen, and as it was last left after that", () => {
  offer(() => "console");
  const arranged = vi.fn();
  const stop = playTools.onArranged(arranged);
  const view = render(<PlayToolPanel tool="console" open onOpenChange={() => {}} data-testid="panel">Lines</PlayToolPanel>);
  expect(screen.getByTestId("panel").style.height).toBe("100dvh");
  expect(screen.queryByRole("separator", { name: "Panel Height" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Half Height" }));
  expect(playTools.getSnapshot()).toMatchObject({ fullScreen: false, height: 0.5 });
  expect(screen.getByTestId("panel").style.height).not.toBe("100dvh");
  expect(arranged).toHaveBeenLastCalledWith({ fullScreen: false, height: 0.5, statsExpanded: false });
  view.unmount();
  // What the editor kept decides how the next one opens.
  playTools.reset();
  playTools.restore({ fullScreen: false, height: 0.7 });
  offer(() => "console");
  render(<PlayToolPanel tool="console" open onOpenChange={() => {}}>Lines</PlayToolPanel>);
  expect(screen.getByRole("separator", { name: "Panel Height" }).getAttribute("aria-valuenow")).toBe("70");
  fireEvent.click(screen.getByRole("button", { name: "Full Screen" }));
  expect(arranged).toHaveBeenLastCalledWith({ fullScreen: true, height: 0.7, statsExpanded: false });
  stop();
});

it("takes its height from its top edge, within bounds, fills the screen past the largest, and keeps it once let go", () => {
  offer(() => "console");
  playTools.restore({ fullScreen: false, height: 0.5 });
  const arranged = vi.fn();
  const stop = playTools.onArranged(arranged);
  render(<PlayToolPanel tool="console" open onOpenChange={() => {}}>Lines</PlayToolPanel>);
  const handle = screen.getByRole("separator", { name: "Panel Height" });
  vi.stubGlobal("innerHeight", 1000);
  try {
    // The arrow keys move it in steps.
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(playTools.getSnapshot().height).toBeCloseTo(0.5 + PLAY_PANEL_HEIGHT.step);
    expect(arranged).toHaveBeenCalledOnce();
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 540 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 400 });
    expect(playTools.getSnapshot()).toMatchObject({ height: 0.6, fullScreen: false });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 990 });
    expect(playTools.getSnapshot().height).toBe(PLAY_PANEL_HEIGHT.min);
    expect(arranged).toHaveBeenCalledOnce();
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(arranged).toHaveBeenLastCalledWith({ fullScreen: false, height: PLAY_PANEL_HEIGHT.min, statsExpanded: false });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 400 });
    expect(playTools.getSnapshot().height).toBe(PLAY_PANEL_HEIGHT.min);
    fireEvent.pointerDown(handle, { pointerId: 2, clientY: 800 });
    fireEvent.pointerMove(handle, { pointerId: 2, clientY: 20 });
    expect(playTools.getSnapshot().fullScreen).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    stop();
  }
});

it("leaves the keyboard in the open tool when its size changes", () => {
  offer(() => "console");
  render(<PlayToolPanel tool="console" open onOpenChange={() => {}}><input aria-label="Command" /></PlayToolPanel>);
  act(() => screen.getByRole("textbox", { name: "Command" }).focus());
  // False: the press's default, which moves the focus to the button, is prevented.
  expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Half Height" }))).toBe(false);
});

it("pauses and steps the game from the whole screen, where it covers the toolbar that does", () => {
  const pause = { toggle: vi.fn(), step: vi.fn() };
  playTools.register({ openers: { console: () => {} }, shown: () => "console", gameView: () => null, pause });
  render(<PlayToolPanel tool="console" open onOpenChange={() => {}}>Lines</PlayToolPanel>);
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(pause.toggle).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Step One Tick" })).toBeNull();
  /** What stands between Pause and the row's fixed right end: it must not change, or Pause moves under the pointer. */
  const afterPause = () => { const names = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")); return names.slice(names.findIndex((name) => name === "Pause" || name === "Resume") + 1); };
  const running = afterPause();
  act(() => playTools.setPaused(true));
  expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
  expect(afterPause()).toEqual(running);
  fireEvent.click(screen.getByRole("button", { name: "Step One Tick" }));
  expect(pause.step).toHaveBeenCalledOnce();
  act(() => playTools.toggleFullScreen());
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

it("gives the game the keyboard back when it closes, but not when another tool takes its place", async () => {
  const shown = { tool: null as "console" | "profiler" | null };
  const panel = (open: boolean) => <>
    <canvas data-testid="game" tabIndex={0} />
    <button type="button">Elsewhere</button>
    <PlayToolPanel tool="console" open={open} onOpenChange={() => {}}><input aria-label="Command" /></PlayToolPanel>
  </>;
  offer(() => shown.tool, vi.fn(), () => screen.getByTestId("game"));
  const view = render(panel(true));
  act(() => screen.getByRole("textbox", { name: "Command" }).focus());
  view.rerender(panel(false));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("game")));

  view.rerender(panel(true));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Command" })).toBeTruthy());
  shown.tool = "profiler";
  act(() => screen.getByRole("button", { name: "Elsewhere" }).focus());
  view.rerender(panel(false));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" }));
});
