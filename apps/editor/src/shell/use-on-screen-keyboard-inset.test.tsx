import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOnScreenKeyboardInset, visibleViewportRect, type OnScreenKeyboardInset } from "./use-on-screen-keyboard-inset";

/** A `window.visualViewport` stand-in that counts its listeners. */
class FakeVisualViewport extends EventTarget {
  height = 844;
  offsetTop = 0;
  scale = 1;
  listeners = 0;
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    this.listeners += 1;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) {
    this.listeners -= 1;
    super.removeEventListener(...args);
  }
  /** The browser moved or resized the visible area. */
  set(next: Partial<Pick<FakeVisualViewport, "height" | "offsetTop" | "scale">>, event: "resize" | "scroll" = "resize") {
    Object.assign(this, next);
    act(() => {
      this.dispatchEvent(new Event(event));
    });
  }
}

let viewport: FakeVisualViewport;
let seen: OnScreenKeyboardInset | null = null;
function Probe() {
  seen = useOnScreenKeyboardInset();
  return null;
}

beforeEach(() => {
  viewport = new FakeVisualViewport();
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 844);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  seen = null;
});

describe("useOnScreenKeyboardInset", () => {
  it("follows the keyboard opening, the visual viewport scrolling and the keyboard closing", () => {
    render(<Probe />);
    expect(seen).toEqual({ top: 0, bottom: 0 });
    // iOS: the layout viewport keeps its height; the visual one shrinks above the keyboard.
    viewport.set({ height: 508 });
    expect(seen).toEqual({ top: 0, bottom: 336 });
    // It then scrolls the visual viewport down to reveal the caret.
    viewport.set({ offsetTop: 120 }, "scroll");
    expect(seen).toEqual({ top: 120, bottom: 216 });
    viewport.set({ height: 844, offsetTop: 0 });
    expect(seen).toEqual({ top: 0, bottom: 0 });
  });

  it("ignores browser chrome sliding in and a pinch zoom", () => {
    render(<Probe />);
    viewport.set({ height: 790 });
    expect(seen).toEqual({ top: 0, bottom: 0 });
    viewport.set({ height: 400, scale: 2 });
    expect(seen).toEqual({ top: 0, bottom: 0 });
    viewport.set({ height: 508, scale: 1 });
    expect(seen).toEqual({ top: 0, bottom: 336 });
  });

  it("reads a keyboard already open when it mounts and stops listening when the last reader unmounts", () => {
    viewport.height = 508;
    const first = render(<Probe />);
    const second = render(<Probe />);
    expect(seen).toEqual({ top: 0, bottom: 336 });
    expect(viewport.listeners).toBe(2);
    first.unmount();
    expect(viewport.listeners).toBe(2);
    second.unmount();
    expect(viewport.listeners).toBe(0);
  });

  it("reports nothing without a visual viewport", () => {
    vi.stubGlobal("visualViewport", undefined);
    render(<Probe />);
    expect(seen).toEqual({ top: 0, bottom: 0 });
  });
});

describe("visibleViewportRect", () => {
  it("is the visual viewport's area of the layout viewport, so a popup placed in it stays above the keyboard", () => {
    Object.assign(viewport, { width: 390, offsetLeft: 0 });
    viewport.set({ height: 508, offsetTop: 0 });
    expect(visibleViewportRect()).toEqual({ left: 0, top: 0, right: 390, bottom: 508 });
    // iOS scrolled the visual viewport down to reveal the caret.
    viewport.set({ height: 400, offsetTop: 120 });
    expect(visibleViewportRect()).toEqual({ left: 0, top: 120, right: 390, bottom: 520 });
  });

  it("is the whole window without a visual viewport", () => {
    vi.stubGlobal("visualViewport", undefined);
    vi.stubGlobal("innerWidth", 1024);
    expect(visibleViewportRect()).toEqual({ left: 0, top: 0, right: 1024, bottom: 844 });
  });
});
