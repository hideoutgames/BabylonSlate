// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mountPlayerHud } from "./hud";

describe("Player console HUD commands", () => {
  it("keeps sampled stats while hidden and adds rows for enabled stat groups", () => {
    const element = document.createElement("div");
    const hud = mountPlayerHud(element, { bundleDebugger: true });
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
    const overBudget = () => element.querySelector('[data-metric="over-budget"]')?.textContent ?? null;
    // 8 ms fits a 60 Hz frame (15.67 ms) but not a 120 Hz one (7.33 ms).
    hud.setStats({ ticks: 1, fps: 60, scriptMs: 5, physicsMs: 3, draws: 1, frameIntervalMs: 1000 / 60 });
    expect(element.dataset.budgetMs).toBe("15.67");
    expect(overBudget()).toBeNull();
    expect(element.querySelector('[data-metric="frame-budget"]')?.textContent).toBe("Frame 8.00 / 15.67 ms");
    hud.setStats({ ticks: 2, fps: 120, scriptMs: 5, physicsMs: 3, draws: 1, frameIntervalMs: 1000 / 120 });
    expect(element.dataset.budgetMs).toBe("7.33");
    expect(overBudget()).toBe("Over 7.33 ms Budget");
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
