import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PlayOverlayChrome } from "./play-overlay-chrome";
import { StatsHud } from "./stats-hud";
import { playTools, type PlayTool } from "../lib/play-tools";
import { DiagnosticResultsStore } from "../services/diagnostic-results-store";

const diagnostics = vi.hoisted(() => ({ store: null as DiagnosticResultsStore | null }));
vi.mock("../context/diagnostic-results-context", () => ({
  useDiagnosticResultsStore: () => diagnostics.store,
}));

afterEach(() => {
  cleanup();
  playTools.reset();
  diagnostics.store = null;
});

function offerTools(tools: readonly PlayTool[]) {
  playTools.register({ openers: Object.fromEntries(tools.map((tool) => [tool, () => {}])), shown: () => null, gameView: () => null });
}

function renderChrome(overrides: Partial<Parameters<typeof PlayOverlayChrome>[0]> = {}) {
  const handlers = { onPauseToggle: vi.fn(), onStatsToggle: vi.fn(), onToolsToggle: vi.fn(), onClose: vi.fn(), onStep: vi.fn() };
  const chrome = (props: Partial<Parameters<typeof PlayOverlayChrome>[0]>) => (
    <PlayOverlayChrome paused={false} statsOpen={false} tool={null} stats={<StatsHud fps={60} scriptMs={1} physicsMs={2} draws={4} />} {...handlers} {...props} />
  );
  const view = render(chrome(overrides));
  return { ...handlers, update: (props: Partial<Parameters<typeof PlayOverlayChrome>[0]>) => view.rerender(chrome({ ...overrides, ...props })) };
}

describe("PlayOverlayChrome", () => {
  it("shows the audio hint over the game, and lets clicks on it reach the game", () => {
    const { update } = renderChrome({ audioHint: "Click or Press a Key for Sound" });
    const hint = screen.getByTestId("play-audio-unlock-hint");
    expect(hint.textContent).toBe("Click or Press a Key for Sound");
    // In the area that ends above an open debug panel, as the toolbar and Stats are.
    const area = hint.closest(".pointer-events-none")!;
    expect(area.contains(screen.getByRole("toolbar", { name: "Play Controls" }))).toBe(true);
    expect(hint.closest(".pointer-events-auto")).toBeNull();
    update({ audioHint: null });
    expect(screen.queryByTestId("play-audio-unlock-hint")).toBeNull();
  });

  it("has one button for the session's debug tools, or the only tool's own", () => {
    offerTools(["console", "inspector", "profiler"]);
    const { onToolsToggle, update } = renderChrome();
    const tools = screen.getByRole("button", { name: "Debug Tools" });
    expect(tools.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(tools);
    expect(onToolsToggle).toHaveBeenCalledOnce();
    update({ tool: "inspector" });
    expect(tools.getAttribute("aria-pressed")).toBe("true");
    act(() => offerTools(["console"]));
    expect(screen.queryByRole("button", { name: "Debug Tools" })).toBeNull();
    expect(screen.getByRole("button", { name: "Console" })).toBeTruthy();
  });

  it("hides the toolbar over a running game when told to, keeping Stats, and shows it while the game is paused, which nothing else resumes", () => {
    const { update, onPauseToggle } = renderChrome({ toolbar: false, statsOpen: true });
    expect(screen.queryByRole("toolbar", { name: "Play Controls" })).toBeNull();
    expect(screen.getByTestId("play-fps").closest("[hidden]")).toBeNull();
    update({ paused: true });
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onPauseToggle).toHaveBeenCalledOnce();
    update({ paused: false });
    expect(screen.queryByRole("toolbar", { name: "Play Controls" })).toBeNull();
    // A Simulation has no other place for Stats and the Console.
    update({ simulating: true });
    expect(screen.getByRole("toolbar", { name: "Play Controls" })).toBeTruthy();
  });

  it("leaves the keyboard with the game when Stats or its panel is pressed", () => {
    renderChrome({ statsOpen: true, stats: <StatsHud fps={60} scriptMs={1} physicsMs={2} expanded onExpandedChange={() => {}} onDetailsToggle={() => {}} /> });
    for (const name of ["Stats", "Show FPS Only", "Details"]) {
      expect(fireEvent.mouseDown(screen.getByRole("button", { name })), name).toBe(false);
    }
  });

  it("names Resume and offers Step only while the game is paused, on the far side of the toolbar's growth", () => {
    const { onPauseToggle, onStep, update } = renderChrome();
    /** What stands between Pause and the toolbar's fixed right end: it must not change, or Pause moves under the pointer. */
    const afterPause = () => screen.getAllByRole("button").map((button) => button.dataset.testid).slice(screen.getAllByRole("button").indexOf(screen.getByTestId("play-overlay-pause")) + 1);
    const running = afterPause();
    expect(screen.getByTestId("play-overlay-pause").getAttribute("aria-label")).toBe("Pause");
    expect(screen.queryByTestId("play-overlay-step")).toBeNull();
    update({ paused: true });
    expect(afterPause()).toEqual(running);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onPauseToggle).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Step One Tick" }));
    expect(onStep).toHaveBeenCalledOnce();
  });

  it("leaves Pause, Step and Stop to the global toolbar during Simulation", () => {
    offerTools(["console"]);
    renderChrome({ paused: true, simulating: true });
    for (const testId of ["play-overlay-pause", "play-overlay-step", "play-overlay-close"]) {
      expect(screen.queryByTestId(testId)).toBeNull();
    }
    expect(screen.getByTestId("play-stats-toggle")).toBeTruthy();
    expect(screen.getByTestId("play-tools-open")).toBeTruthy();
  });

  it("hides Stats under a panel over the whole screen, not under one that leaves room", () => {
    offerTools(["console"]);
    const stats = () => screen.getByTestId("stats-hud").parentElement!;
    const { update } = renderChrome({ statsOpen: true });
    expect(stats().hidden).toBe(false);
    update({ tool: "console" });
    expect(stats().hidden).toBe(true);
    act(() => playTools.toggleFullScreen());
    expect(stats().hidden).toBe(false);
  });

  it("shows a running recording or trace whatever started it, and a press stops it and opens what it recorded", async () => {
    const store = new DiagnosticResultsStore();
    const ports = { stopProfile: vi.fn(async () => null), stopTrace: vi.fn(async () => {}) };
    const session = store.bindSession({
      mode: "play", ...ports,
      startProfile: async () => {},
      captureFrame: async () => { throw new Error("Unavailable"); },
      startTrace: async () => {},
    });
    diagnostics.store = store;
    const { update } = renderChrome();
    expect(screen.queryByTestId("play-profiler-recording")).toBeNull();

    await act(() => store.startProfile({ durationMs: 10_000, byteBudget: 1 << 20 }));
    expect(screen.getByRole("button", { name: "Stop Recording" }).textContent).toBe("0:00");
    // The open Profiler shows it itself.
    update({ tool: "profiler" });
    expect(screen.queryByTestId("play-profiler-recording")).toBeNull();
    update({ tool: null });
    fireEvent.click(screen.getByTestId("play-profiler-recording"));
    await waitFor(() => expect(screen.queryByTestId("play-profiler-recording")).toBeNull());
    expect(ports.stopProfile).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({ open: true, view: "summary" });

    act(() => session.publishTraceStarted());
    fireEvent.click(screen.getByRole("button", { name: "Stop Trace" }));
    expect(ports.stopTrace).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({ open: true, view: "traces" });
  });
});
