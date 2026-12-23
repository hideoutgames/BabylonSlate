import { describe, expect, it } from "vitest";
import {
  applyPrintHudCommand,
  nextPrintHudTimeoutMs,
  printHudCssColor,
  printHudDurationMs,
  visiblePrintHudEntries,
} from "./print-hud";

describe("printHudDurationMs", () => {
  it("defaults to two seconds and treats non-positive duration as one frame", () => {
    expect(printHudDurationMs(undefined)).toBe(2000);
    expect(printHudDurationMs(2)).toBe(2000);
    expect(printHudDurationMs(0)).toBe(16);
    expect(printHudDurationMs(-1)).toBe(16);
  });
});

describe("printHudCssColor", () => {
  it("uses opaque white when color is missing or fully transparent", () => {
    expect(printHudCssColor(undefined)).toBe("rgba(255, 255, 255, 1)");
    expect(printHudCssColor({ x: 0, y: 0, z: 0, w: 0 })).toBe(
      "rgba(255, 255, 255, 1)",
    );
    expect(printHudCssColor({ x: 1, y: 0, z: 0, w: 0.5 })).toBe(
      "rgba(255, 0, 0, 0.5)",
    );
  });
});

describe("applyPrintHudCommand", () => {
  it("replaces an existing key in place and expires with duration", () => {
    const first = applyPrintHudCommand(
      [],
      { message: "one", key: "hp", duration: 2, color: { x: 1, y: 1, z: 1, w: 1 } },
      1_000,
    );
    const second = applyPrintHudCommand(
      first,
      { message: "two", key: "hp", duration: 1, color: { x: 0, y: 1, z: 0, w: 1 } },
      1_500,
    );
    expect(second).toEqual([
      {
        key: "hp",
        message: "two",
        color: "rgba(0, 255, 0, 1)",
        expiresAt: 2_500,
      },
    ]);
    expect(visiblePrintHudEntries(second, 2_400)).toHaveLength(1);
    expect(visiblePrintHudEntries(second, 2_500)).toHaveLength(0);
  });
});

describe("applyPrintHudCommand order", () => {
  it("keeps a visible keyed print in its slot while others append", () => {
    let entries = applyPrintHudCommand([], { message: "hp 10", key: "hp", duration: 5 }, 0);
    entries = applyPrintHudCommand(entries, { message: "hello", duration: 5 }, 10);
    entries = applyPrintHudCommand(entries, { message: "hp 9", key: "hp", duration: 5 }, 20);
    expect(entries.map((entry) => entry.message)).toEqual(["hp 9", "hello"]);
  });
});

describe("applyPrintHudCommand expiry", () => {
  it("drops expired prints so a print every frame stays bounded", () => {
    let entries = applyPrintHudCommand([], { message: "keep", key: "hp", duration: 60 }, 0);
    for (let frame = 0; frame < 1_000; frame += 1) {
      entries = applyPrintHudCommand(entries, { message: `tick ${frame}`, duration: 0 }, frame * 16);
    }
    // Only this frame's print and the still-live keyed one remain.
    expect(entries.map((entry) => entry.message)).toEqual(["keep", "tick 999"]);
    expect(visiblePrintHudEntries(entries, 999 * 16).map((entry) => entry.message)).toEqual([
      "tick 999",
      "keep",
    ]);
  });

  it("draws the newest prints of a script that prints every frame, and the older ones again once those expire", () => {
    let entries = applyPrintHudCommand([], { message: "keep", key: "hp", duration: 60 }, 0);
    for (let frame = 1; frame <= 500; frame += 1) entries = applyPrintHudCommand(entries, { message: `tick ${frame}`, duration: 30 }, frame);
    const drawn = visiblePrintHudEntries(entries, 500).map((entry) => entry.message);
    expect(drawn).toHaveLength(100);
    expect([drawn[0], drawn[99]]).toEqual(["tick 500", "tick 401"]);
    expect(visiblePrintHudEntries(entries, 40_000).map((entry) => entry.message)).toEqual(["keep"]);
  });
});

describe("nextPrintHudTimeoutMs", () => {
  it("handles more visible prints than a spread argument list allows", () => {
    const entries = Array.from({ length: 300_000 }, (_, index) => ({
      key: `k${index}`,
      message: "",
      color: "",
      expiresAt: 2_000 + index,
    }));
    expect(nextPrintHudTimeoutMs(entries, 1_000)).toBe(1_000);
  });

  it("returns the delay until the soonest visible expiry", () => {
    const entries = applyPrintHudCommand(
      [],
      { message: "flash", key: "a", duration: 0 },
      1_000,
    );
    expect(nextPrintHudTimeoutMs(entries, 1_000)).toBe(16);
    expect(nextPrintHudTimeoutMs(entries, 1_016)).toBeNull();
  });
});
