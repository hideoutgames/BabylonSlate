import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { STAT_GROUPS } from "@haptic/debugger";
import type { RenderDiagnostics } from "@haptic/render";
import { mountPlayerHud } from "player/hud";
import { StatsHud } from "./stats-hud";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const graph = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-testid="stats-hud-graph"]')!;
const texts = (elements: Iterable<Element>) => Array.from(elements, (part) => part.textContent);

describe("StatsHud", () => {
  it("samples the budget graph only while it is visible", () => {
    const hud = (visible: boolean) => <StatsHud fps={60} scriptMs={1} physicsMs={2} visible={visible} />;
    const view = render(hud(false));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(graph(view.container).dataset.samples).toBe("1");

    view.rerender(hud(true));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(graph(view.container).dataset.samples).toBe("6");

    view.rerender(hud(false));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(graph(view.container).dataset.samples).toBe("6");
  });

  it("shows and hides the details from its button, and has none where only the console adds sections", () => {
    const onDetailsToggle = vi.fn();
    const view = render(<StatsHud fps={60} scriptMs={1} physicsMs={2} onDetailsToggle={onDetailsToggle} />);
    const button = view.getByRole("button", { name: "Show Details" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(onDetailsToggle).toHaveBeenLastCalledWith(true);
    // A section the console added is a detail to hide.
    view.rerender(<StatsHud fps={60} scriptMs={1} physicsMs={2} groups={["memory"]} memoryBytes={2048} onDetailsToggle={onDetailsToggle} />);
    fireEvent.click(view.getByRole("button", { name: "Hide Details" }));
    expect(onDetailsToggle).toHaveBeenLastCalledWith(false);
    view.rerender(<StatsHud fps={60} scriptMs={1} physicsMs={2} groups={["memory"]} />);
    expect(view.queryByRole("button")).toBeNull();
    expect(view.getByRole("region", { name: "Memory" })).toBeTruthy();
  });

  it("shows the same rows as the exported player for the same stats", () => {
    const rendering = {
      cpuMs: 1.5, gpuMs: 2.25, gpuStatus: "available", width: 1280, height: 720, shadowDrawCalls: 6,
      readbackMs: 0.5, autoLod: { meshes: 10, reduced: 3 }, qualityLimits: ["shadows off"],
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
      ["numbers", texts(editor.getByTestId("stats-hud-numbers").children)],
      ...STAT_GROUPS.map((group) => {
        const section = editor.getByTestId(`stats-hud-group-${group}`);
        return [group, [section.children[0]!.textContent, ...texts(section.children[1]!.children)]];
      }),
    ]);
    const playerRows = Object.fromEntries([
      ["numbers", texts(element.querySelector('[data-stat="numbers"]')!.children)],
      ...STAT_GROUPS.map((group) => {
        const section = element.querySelector(`[data-stat="${group}"]`)!;
        return [group, [section.children[0]!.textContent, ...texts(section.children[1]!.children)]];
      }),
    ]);
    expect(editorRows).toEqual(playerRows);
    expect(editorRows.threads).toEqual(["Threads", "Messages42/s", "Actors300 / 512", "Ticks1200"]);
    expect(editorRows.numbers).toEqual(["Script5.00 ms", "Physics4.00 ms", "Render1.50 ms", "GPU2.25 ms", "Draws450", "Memory600.0 MB"]);
    // Both judge 9 ms against the 120 Hz frame's 7.33 ms, and draw the same graph of it.
    expect(editorRows.unit).toEqual(expect.arrayContaining(["Over Budget9.00 of 7.33", "Frames120/s", "Steps60/s", "Step Time8.00", "Actors2.00"]));
    expect(editor.getByTestId("stats-hud").dataset.budgetMs).toBe(element.dataset.budgetMs);
    const bars = (svg: Element) => Array.from(svg.querySelectorAll("path"), (path) => path.getAttribute("d"));
    expect(bars(graph(editor.container))).toEqual(bars(element.querySelector('[data-stat="graph"]')!));
    expect(editor.getByTestId("play-fps").textContent).toBe("120FPS");
    expect(element.querySelector('[data-stat="fps"]')!.textContent).toBe("120FPS");
  });

  it("marks ticks past the budget of the interval the game is paced at", () => {
    const hud = (frameIntervalMs: number) => (
      <StatsHud fps={1000 / frameIntervalMs} scriptMs={6} physicsMs={3} frameIntervalMs={frameIntervalMs} />
    );
    const over = (container: HTMLElement) => graph(container).querySelector("[data-over]") !== null;
    const script = () => view.getByTestId("stats-hud-numbers").firstElementChild!.innerHTML;
    const view = render(hud(1000 / 60));
    expect(view.getByTestId("stats-hud").dataset.budgetMs).toBe("15.67");
    expect(over(view.container)).toBe(false);
    expect(script()).not.toContain("text-destructive");
    view.rerender(hud(1000 / 144));
    expect(view.getByTestId("stats-hud").dataset.budgetMs).toBe("5.94");
    expect(over(view.container)).toBe(true);
    expect(script()).toContain("text-destructive");
  });
});
