import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { STAT_GROUPS } from "@haptic/debugger";
import type { RenderDiagnostics } from "@haptic/render";
import { mountPlayerHud } from "player/hud";
import { StatsHud, type StatsHudProps } from "./stats-hud";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const graph = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-testid="stats-hud-graph"]')!;
/** What each line reads, a part of the line above it set in. */
const texts = (root: Element) => Array.from(root.querySelectorAll(".stats-hud-title, .stats-hud-line"), (line) =>
  `${line.classList.contains("stats-hud-part") ? "  " : ""}${line.textContent}`);

describe("StatsHud", () => {
  it("is the plain frame rate and frame time until its arrow or a section opens the panel, as the exported player's until a section does", () => {
    const onExpandedChange = vi.fn();
    const onDetailsToggle = vi.fn();
    const hud = (props: Partial<StatsHudProps> = {}) => (
      <StatsHud fps={60} scriptMs={1} physicsMs={2} memoryBytes={2048} onExpandedChange={onExpandedChange} onDetailsToggle={onDetailsToggle} {...props} />
    );
    const view = render(hud());
    const element = document.createElement("div");
    const player = mountPlayerHud(element, { bundleDebugger: true });
    player.setStats({ ticks: 1, fps: 60, scriptMs: 1, physicsMs: 2, draws: 0 });
    expect(view.getByTestId("stats-hud").textContent).toBe("60 FPS16.7 ms");
    expect(element.textContent).toBe("60 FPS16.7 ms");
    fireEvent.click(view.getByRole("button", { name: "Show Timings" }));
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);

    view.rerender(hud({ expanded: true }));
    expect(view.getByTestId("stats-hud-numbers").textContent).toContain("Script1.00 ms");
    fireEvent.click(view.getByRole("button", { name: "Show FPS Only" }));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(onDetailsToggle).not.toHaveBeenCalled();

    // A section the console added opens the panel too; the arrow puts both away.
    view.rerender(hud({ groups: ["memory"] }));
    player.applyCommand({ type: "setStat", name: "memory", enabled: true });
    expect(view.getByTestId("stats-hud-numbers")).toBeTruthy();
    expect(element.querySelector('[data-stat="numbers"]')).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Show FPS Only" }));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(onDetailsToggle).toHaveBeenLastCalledWith(false);
    player.applyCommand({ type: "setStat", name: "memory", enabled: false });
    expect(element.textContent).toBe("60 FPS16.7 ms");
  });

  it("samples the budget graph only while Stats is visible, behind the plain frame rate too", () => {
    const hud = (visible: boolean, expanded = true) => <StatsHud fps={60} scriptMs={1} physicsMs={2} visible={visible} expanded={expanded} />;
    const view = render(hud(false));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(graph(view.container).dataset.samples).toBe("1");

    view.rerender(hud(true));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(graph(view.container).dataset.samples).toBe("6");

    view.rerender(hud(false));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(graph(view.container).dataset.samples).toBe("6");

    // The opened panel shows what just happened.
    view.rerender(hud(true, false));
    act(() => { vi.advanceTimersByTime(1000); });
    view.rerender(hud(true));
    expect(graph(view.container).dataset.samples).toBe("11");
  });

  it("draws the slowest tick of each sample, red past the budget, and nothing while the game is paused", () => {
    const hud = (ticks: number, worst: number) => <StatsHud fps={60} scriptMs={3} physicsMs={1} ticks={ticks} worstTick={{ scriptMs: worst, physicsMs: 1 }} frameIntervalMs={1000 / 60} expanded />;
    const view = render(hud(12, 4));
    const over = () => graph(view.container).querySelector("[data-over]") !== null;
    // Paused: the samples stay those of the ticks that ran.
    act(() => { vi.advanceTimersByTime(1000); });
    expect([graph(view.container).dataset.samples, over()]).toEqual(["1", false]);
    // One of these twelve ticks took 31 ms, though they took 4 ms on average.
    view.rerender(hud(24, 30));
    act(() => { vi.advanceTimersByTime(1000); });
    expect([graph(view.container).dataset.samples, over()]).toEqual(["2", true]);
  });

  it("shows and hides every section from Details, which leaves the panel open, and has no buttons where only the console adds sections", () => {
    const onDetailsToggle = vi.fn();
    const onExpandedChange = vi.fn();
    const view = render(<StatsHud fps={60} scriptMs={1} physicsMs={2} expanded onExpandedChange={onExpandedChange} onDetailsToggle={onDetailsToggle} />);
    const button = view.getByRole("button", { name: "Details" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(onDetailsToggle).toHaveBeenLastCalledWith(true);
    expect(onExpandedChange).not.toHaveBeenCalled();
    // A section the console added over the plain frame rate is a detail to hide.
    view.rerender(<StatsHud fps={60} scriptMs={1} physicsMs={2} groups={["memory"]} memoryBytes={2048} onExpandedChange={onExpandedChange} onDetailsToggle={onDetailsToggle} />);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button);
    expect(onDetailsToggle).toHaveBeenLastCalledWith(false);
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    view.rerender(<StatsHud fps={60} scriptMs={1} physicsMs={2} groups={["memory"]} />);
    expect(view.queryByRole("button")).toBeNull();
    expect(view.getByRole("region", { name: "Memory" })).toBeTruthy();
  });

  it("shows the same rows as the exported player for the same stats", () => {
    const rendering = {
      cpuMs: 1.5, gpuMs: 2.25, gpuStatus: "available", width: 1280, height: 720, shadowDrawCalls: 6,
      readbackMs: 0.5, autoLod: { meshes: 10, reduced: 3 }, qualityLimits: ["shadows off"], drawPasses: { objects: 400, shadows: 50 },
    };
    const stats = {
      fps: 120, scriptMs: 5, physicsMs: 4, frameIntervalMs: 1000 / 120, framesPerSecond: 120, physicsStepsPerSecond: 60, physicsStepMs: 8,
      publishMs: 0.5, phaseMs: [0.5, 0.25, 2, 1, 0, 4, 0.75, 0.5, 0], memoryBytes: 2048, geometryBytes: 600 * 1024 * 1024,
      draws: 450, meshCount: 12, textureCount: 4, bridgeMessagesPerSec: 42, liveActors: 300, snapshotCapacity: 512, ticks: 1200,
    };
    const hostMemory = { jsHeapBytes: 3 * 1024 * 1024, appAvailableBytes: 900 * 1024 * 1024 };
    const editor = render(
      <StatsHud {...stats} hostMemory={hostMemory} rendering={rendering as unknown as RenderDiagnostics} groups={STAT_GROUPS} />,
    );
    const element = document.createElement("div");
    const player = mountPlayerHud(element, { bundleDebugger: true });
    for (const group of STAT_GROUPS) player.applyCommand({ type: "setStat", name: group, enabled: true });
    player.setStats({ ...stats, ...hostMemory, rendering });

    const editorRows = Object.fromEntries([
      ["numbers", texts(editor.getByTestId("stats-hud-numbers"))],
      ...STAT_GROUPS.map((group) => [group, texts(editor.getByTestId(`stats-hud-group-${group}`))]),
    ]);
    const playerRows = Object.fromEntries(["numbers", ...STAT_GROUPS].map((group) => [group, texts(element.querySelector(`[data-stat="${group}"]`)!)]));
    expect(editorRows).toEqual(playerRows);
    expect(editorRows.threads).toEqual(["Threads", "Messages42/s", "Actors300 / 512", "Ticks1200"]);
    expect(editorRows.numbers).toEqual(["Script5.00 ms", "Physics4.00 ms", "Render1.50 ms", "GPU2.25 ms", "Draws450", "Memory600.0 MB"]);
    expect(editorRows.draws!.slice(-5)).toEqual(["Passes", "  Objects400", "  Shadows50", "Reduced Quality", "  shadows off"]);
    // Both judge 9 ms against the 120 Hz frame's 7.33 ms, and draw the same graph of it.
    expect(editorRows.unit).toEqual(expect.arrayContaining(["Over Budget9.00 / 7.33", "Frames120/s", "Steps60/s", "Step Time8.00", "Actors2.00"]));
    expect(editor.getByTestId("stats-hud").dataset.budgetMs).toBe(element.dataset.budgetMs);
    const bars = (svg: Element) => Array.from(svg.querySelectorAll("path"), (path) => path.getAttribute("d"));
    expect(bars(graph(editor.container))).toEqual(bars(element.querySelector('[data-stat="graph"]')!));
    expect(editor.getByTestId("play-fps").textContent).toBe("120 FPS");
    expect(element.querySelector('[data-stat="fps"]')!.textContent).toBe("120 FPS");
  });

  it("marks ticks past the budget of the interval the game is paced at", () => {
    const hud = (frameIntervalMs: number) => (
      <StatsHud fps={1000 / frameIntervalMs} scriptMs={6} physicsMs={3} frameIntervalMs={frameIntervalMs} expanded />
    );
    const over = (container: HTMLElement) => graph(container).querySelector("[data-over]") !== null;
    const scriptWarns = () => view.getByTestId("play-script-ms").hasAttribute("data-warn");
    const view = render(hud(1000 / 60));
    expect(view.getByTestId("stats-hud").dataset.budgetMs).toBe("15.67");
    expect(over(view.container)).toBe(false);
    expect(scriptWarns()).toBe(false);
    view.rerender(hud(1000 / 144));
    expect(view.getByTestId("stats-hud").dataset.budgetMs).toBe("5.94");
    expect(over(view.container)).toBe(true);
    expect(scriptWarns()).toBe(true);
  });
});
