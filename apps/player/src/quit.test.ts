import { describe, expect, it } from "vitest";
import type { BuildPlatform } from "@haptic/core";
import { endGameOnQuit } from "./quit";

describe("endGameOnQuit", () => {
  it.each<[BuildPlatform, string[]]>([
    // The desktop and Android hosts end the app when the page closes its window.
    ["windows", ["stop", "close"]],
    ["macos", ["stop", "close"]],
    ["linux", ["stop", "close"]],
    ["android", ["stop", "close"]],
    // iOS apps never quit themselves; a browser keeps the tab: the game stops and the page stays.
    ["ios", ["stop"]],
    ["web", ["stop"]],
  ])("on %s: %j", (platform, expected) => {
    const calls: string[] = [];
    endGameOnQuit(platform, { stop: () => calls.push("stop"), closeWindow: () => calls.push("close") });
    expect(calls).toEqual(expected);
  });

  it("still closes the window when stopping the game throws", () => {
    const calls: string[] = [];
    expect(() => endGameOnQuit("windows", {
      stop: () => { calls.push("stop"); throw new Error("cleanup failed"); },
      closeWindow: () => calls.push("close"),
    })).toThrow("cleanup failed");
    expect(calls).toEqual(["stop", "close"]);
  });
});
