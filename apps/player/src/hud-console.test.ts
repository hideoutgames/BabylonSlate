// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mountPlayerHud } from "./hud";

describe("Player console HUD commands", () => {
  it("keeps sampled stats while hidden and adds rows for enabled stat groups", () => {
    const element = document.createElement("div");
    const hud = mountPlayerHud(element, { bundleDebugger: true });
    // The plain frame rate needs nothing else read for it.
    expect(hud.detailed()).toBe(false);
    expect(hud.applyCommand({ type: "setShowFps", enabled: false })).toBe(true);
    expect(element.hidden).toBe(true);
    hud.setStats({ ticks: 12, fps: 60, scriptMs: 2, physicsMs: 1, draws: 18, geometryBytes: 1048576 });
    expect(element.hidden).toBe(true);
    // Hidden: the sample is kept, but the panel is not rebuilt until shown.
    expect(element.textContent).not.toContain("60");
    expect(element.querySelector('[data-stat="memory"]')).toBeNull();
    expect(hud.applyCommand({ type: "setStat", name: "memory", enabled: true })).toBe(true);
    expect(element.hidden).toBe(false);
    expect(element.dataset.groups).toBe("memory");
    expect(hud.detailed()).toBe(true);
    expect(element.querySelector('[data-stat="memory"]')?.textContent).toContain("1.0 MB");
    expect(element.textContent).toContain("60");
    hud.applyCommand({ type: "setStat", name: "unit", enabled: true });
    expect(element.dataset.groups).toBe("unit memory");
    hud.applyCommand({ type: "setStat", name: "memory", enabled: false });
    expect(element.dataset.groups).toBe("unit");
    expect(element.querySelector('[data-stat="memory"]')).toBeNull();
    expect(hud.applyCommand({ type: "setWireframe", enabled: true })).toBe(false);
  });

  it("judges script and physics against the paced frame interval, as Play's Stats does", () => {
    const element = document.createElement("div");
    const hud = mountPlayerHud(element, { bundleDebugger: true });
    hud.applyCommand({ type: "setStat", name: "unit", enabled: true });
    const metric = (id: string) => element.querySelector(`[data-metric="${id}"]`)?.textContent ?? null;
    // 8 ms fits a 60 Hz frame (15.67 ms) but not a 120 Hz one (7.33 ms).
    hud.setStats({ ticks: 1, fps: 60, scriptMs: 5, physicsMs: 3, draws: 1, frameIntervalMs: 1000 / 60 });
    expect(element.dataset.budgetMs).toBe("15.67");
    expect(metric("budget")).toBe("Budget8.00 / 15.67");
    expect(metric("over-budget")).toBeNull();
    hud.setStats({ ticks: 2, fps: 120, scriptMs: 5, physicsMs: 3, draws: 1, frameIntervalMs: 1000 / 120 });
    expect(element.dataset.budgetMs).toBe("7.33");
    expect(metric("budget")).toBeNull();
    expect(metric("over-budget")).toBe("Over Budget8.00 / 7.33");
  });

  it("writes a new sample into the lines it already has, and adds and drops the ones that come and go", () => {
    const element = document.createElement("div");
    const hud = mountPlayerHud(element, { bundleDebugger: true });
    hud.applyCommand({ type: "setStat", name: "threads", enabled: true });
    const lines = () => Array.from(element.querySelectorAll<HTMLElement>('[data-stat="threads"] [data-metric]'));
    const threads = () => element.querySelector('[data-stat="threads"]')!.textContent;
    expect(threads()).toBe("ThreadsActors0 / 0Ticks0");
    const [actors, ticks] = lines();
    hud.setStats({ ticks: 7, fps: 60, scriptMs: 1, physicsMs: 1, draws: 0, bridgeMessagesPerSec: 42, liveActors: 5, snapshotCapacity: 256 });
    expect(threads()).toBe("ThreadsMessages42/sActors5 / 256Ticks7");
    expect(lines().slice(1)).toEqual([actors, ticks]);
    hud.setStats({ ticks: 8, fps: 60, scriptMs: 1, physicsMs: 1, draws: 0 });
    expect(threads()).toBe("ThreadsTicks8");
    expect(lines()).toEqual([ticks]);
    // A part with nothing to show says so until it has something.
    hud.applyCommand({ type: "setStat", name: "memory", enabled: true });
    const memory = () => element.querySelector('[data-stat="memory"]')!.textContent;
    expect(memory()).toBe("MemoryUnavailable");
    hud.setStats({ ticks: 9, fps: 60, scriptMs: 1, physicsMs: 1, draws: 0, memoryBytes: 2048 });
    expect(memory()).toBe("MemoryTextures2.0 KB");
  });

  it("colors the frame rate only once one is measured", () => {
    const element = document.createElement("div");
    const hud = mountPlayerHud(element, { bundleDebugger: true });
    const fps = element.querySelector<HTMLElement>('[data-stat="fps"]')!;
    expect([fps.textContent, fps.dataset.pace]).toEqual(["0 FPS", undefined]);
    const measure = (value: number) => hud.setStats({ ticks: 0, fps: value, scriptMs: 0, physicsMs: 0, draws: 0, frameIntervalMs: 1000 / 60 });
    measure(60);
    expect(fps.dataset.pace).toBe("on-time");
    measure(0);
    expect(fps.dataset.pace).toBeUndefined();
  });

  it("starts hidden when the host owns the Stats toggle", () => {
    const element = document.createElement("div");
    mountPlayerHud(element, { bundleDebugger: true, visible: false });
    expect(element.hidden).toBe(true);
  });

  it("does not expose the stats HUD in a build without the debugger", () => {
    const element = document.createElement("div");
    const hud = mountPlayerHud(element, { bundleDebugger: false });
    hud.applyCommand({ type: "setShowFps", enabled: true });
    hud.applyCommand({ type: "setStat", name: "unit", enabled: true });
    hud.setStats({ ticks: 1, fps: 60, scriptMs: 1, physicsMs: 1, draws: 1 });
    expect(element.hidden).toBe(true);
    expect(element.textContent).toBe("");
  });
});
