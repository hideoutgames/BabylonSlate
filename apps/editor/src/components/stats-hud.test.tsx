import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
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

const barCount = (container: HTMLElement) =>
  container.querySelector('[data-testid="stats-hud-graph"]')!.children.length;

describe("StatsHud", () => {
  it("samples the Unit graph only while it is visible", () => {
    const hud = (visible: boolean) => (
      <StatsHud fps={60} scriptMs={1} physicsMs={2} groups={["unit"]} visible={visible} />
    );
    const view = render(hud(false));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(barCount(view.container)).toBe(1);

    view.rerender(hud(true));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(barCount(view.container)).toBe(6);

    view.rerender(hud(false));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(barCount(view.container)).toBe(6);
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

    const texts = (elements: Iterable<Element>) => Array.from(elements, (part) => part.textContent);
    const editorRows = Object.fromEntries([
      ["frame", texts(editor.getByTestId("stats-hud").children[0]!.children)],
      ...STAT_GROUPS.map((group) => {
        const row = editor.getByTestId(`stats-hud-group-${group}`);
        return [group, [row.children[0]!.textContent, ...texts(row.children[1]!.children)]];
      }),
    ]);
    const playerRows = Object.fromEntries([
      ["frame", texts(element.firstElementChild!.children[0]!.children)],
      ...STAT_GROUPS.map((group) => [group, texts(element.querySelector(`[data-stat="${group}"]`)!.children)]),
    ]);
    expect(editorRows).toEqual(playerRows);
    expect(editorRows.threads).toEqual(["Threads", "bridge 42/s", "actors 300/512", "ticks 1200"]);
    expect(editorRows.unit).toContain("Actors 2.00 ms");
    // Both judge 9 ms against the 120 Hz frame's 7.33 ms.
    expect(editorRows.frame).toContain("Over 7.33 ms Budget");
    expect(editorRows.unit).toEqual(expect.arrayContaining(["Frame 9.00 / 7.33 ms", "Frames 120/s", "Steps 60/s", "Step 8.00 ms"]));
    expect(editor.getByTestId("stats-hud").dataset.budgetMs).toBe(element.dataset.budgetMs);
  });

  it("marks Unit graph bars past the budget of the interval the game is paced at", () => {
    const hud = (frameIntervalMs: number) => (
      <StatsHud fps={1000 / frameIntervalMs} scriptMs={6} physicsMs={3} frameIntervalMs={frameIntervalMs} groups={["unit"]} />
    );
    const over = (container: HTMLElement) => Array.from(container.querySelector('[data-testid="stats-hud-graph"]')!.children,
      (bar) => bar.classList.contains("bg-destructive"));
    const view = render(hud(1000 / 60));
    expect(view.getByTestId("stats-hud").dataset.budgetMs).toBe("15.67");
    expect(over(view.container)).toEqual([false]);
    expect(view.queryByTestId("stats-hud-over-budget")).toBeNull();
    view.rerender(hud(1000 / 144));
    expect(view.getByTestId("stats-hud").dataset.budgetMs).toBe("5.94");
    expect(over(view.container)).toEqual([true]);
    expect(view.getByTestId("stats-hud-over-budget").textContent).toBe("Over 5.94 ms Budget");
  });
});
