import { describe, expect, it } from "vitest";
import { attachPreviewLifecycle } from "./preview-lifecycle";

it("replays native state when the preview finishes booting and removes listeners on cleanup", () => {
  const host = new EventTarget();
  const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let frame: EventTarget | null = null;
  const bridge = attachPreviewLifecycle(() => frame, host, visibility);
  host.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } }));
  host.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "began" } }));
  frame = new EventTarget();
  const states: unknown[] = [];
  frame.addEventListener("haptic:appstate", (event) => states.push((event as CustomEvent).detail));
  frame.addEventListener("haptic:audiointerruption", (event) => states.push((event as CustomEvent).detail));
  bridge.sync();
  expect(states).toEqual([{ isActive: false }, { type: "began" }]);
  bridge.dispose();
  host.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } }));
  expect(states).toHaveLength(2);
});

it("replays only an interruption still in force to a preview that boots later", () => {
  const host = new EventTarget();
  const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const frame = new EventTarget();
  const interruptions: unknown[] = [];
  frame.addEventListener("haptic:audiointerruption", (event) => interruptions.push((event as CustomEvent).detail));
  const bridge = attachPreviewLifecycle(() => frame, host, visibility);
  // iOS posts a "began" with no "ended" for an app it suspended; the app is active again afterwards.
  host.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "began" } }));
  host.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } }));
  interruptions.length = 0;
  bridge.sync();
  expect(interruptions).toEqual([]);
  host.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "began" } }));
  host.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "ended", shouldResume: true } }));
  interruptions.length = 0;
  bridge.sync();
  expect(interruptions).toEqual([]);
  bridge.dispose();
});

describe("preview visibility", () => {
  it("keeps a hidden preview inactive when native foreground arrives", () => {
    const host = new EventTarget();
    const visibility = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    const frame = new EventTarget();
    const states: boolean[] = [];
    frame.addEventListener("haptic:appstate", (event) => states.push((event as CustomEvent).detail.isActive));
    const bridge = attachPreviewLifecycle(() => frame, host, visibility);
    host.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } }));
    expect(states).toEqual([false]);
    bridge.dispose();
  });
});
