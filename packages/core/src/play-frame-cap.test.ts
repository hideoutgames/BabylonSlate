import { describe, expect, it } from "vitest";
import { resolvePlayFrameCap } from "./play-frame-cap";

const IPAD_APP = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)", maxTouchPoints: 5 };
const IPAD_NAMED = { userAgent: "Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", maxTouchPoints: 5 };
const IPHONE = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15", maxTouchPoints: 5 };
const ANDROID = { userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", maxTouchPoints: 5 };
const MAC = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", maxTouchPoints: 0 };
const TOUCH_PC = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", maxTouchPoints: 10 };

describe("resolvePlayFrameCap", () => {
  it.each([
    ["an iPad that reports a Mac", IPAD_APP, 30], ["an iPad that names itself", IPAD_NAMED, 30], ["an iPhone", IPHONE, 30], ["an Android phone", ANDROID, 30],
    ["a Mac", MAC, 0], ["a PC with a touch screen", TOUCH_PC, 0], ["no navigator facts", {}, 0],
  ])("gives Automatic on %s", (_name, nav, frameCap) => {
    expect(resolvePlayFrameCap("automatic", nav)).toEqual({ frameCap, frameCapAutomatic: true });
    // A setting that was never stored, or cannot be read, is Automatic.
    expect(resolvePlayFrameCap(undefined, nav)).toEqual({ frameCap, frameCapAutomatic: true });
  });

  it.each([0, 24, 30, 60, 120])("keeps an explicit %s on every device", (cap) => {
    for (const nav of [IPAD_APP, IPHONE, ANDROID, MAC, TOUCH_PC]) expect(resolvePlayFrameCap(cap, nav)).toEqual({ frameCap: cap, frameCapAutomatic: false });
  });
});
