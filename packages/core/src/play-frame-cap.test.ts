import { afterEach, describe, expect, it, vi } from "vitest";
import { resolvePlayFrameCap } from "./play-frame-cap";

const IPAD = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)", maxTouchPoints: 5 };
const ANDROID = { userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", maxTouchPoints: 5 };
const MAC = { ...IPAD, maxTouchPoints: 0 };

describe("resolvePlayFrameCap", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([["an iPad", IPAD], ["an Android phone", ANDROID], ["a Mac", MAC]])("follows the display for Automatic on %s, and keeps an explicit value", (_name, navigator) => {
    vi.stubGlobal("navigator", navigator);
    // A setting that was never stored, or cannot be read, is Automatic.
    for (const setting of ["automatic", undefined, "30"]) expect(resolvePlayFrameCap(setting)).toEqual({ frameCap: 0, frameCapAutomatic: true });
    for (const cap of [0, 24, 30, 60, 120]) expect(resolvePlayFrameCap(cap)).toEqual({ frameCap: cap, frameCapAutomatic: false });
  });
});
