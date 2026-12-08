import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectAutoPanDelta, startConnectAutoPan, type ConnectAutoPanHandle } from "./graph-connect-auto-pan";

// A 1000 x 600 canvas at (100, 50): the 40px band starts at x 140 / 1060 and y 90 / 610.
const BOUNDS = { left: 100, top: 50, width: 1000, height: 600 };

function mouse(type: string, x: number, y: number, buttons = 1) {
  window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, buttons, bubbles: true }));
}

function touch(type: string, identifier: number, x: number, y: number) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "changedTouches", { value: [{ identifier, clientX: x, clientY: y }] });
  window.dispatchEvent(event);
}

describe("connectAutoPanDelta", () => {
  it.each([
    ["the middle", { x: 600, y: 350 }, { x: 0, y: 0 }],
    ["just inside the band's inner edge", { x: 1061, y: 350 }, { x: -15 / 40, y: 0 }],
    ["halfway into the right band", { x: 1080, y: 350 }, { x: -7.5, y: 0 }],
    ["on the right edge", { x: 1100, y: 350 }, { x: -15, y: 0 }],
    ["past the right edge", { x: 1400, y: 350 }, { x: -15, y: 0 }],
    ["past the left edge", { x: 0, y: 350 }, { x: 15, y: 0 }],
    ["the bottom-left corner", { x: 120, y: 630 }, { x: 7.5, y: -7.5 }],
    ["above the top edge", { x: 600, y: 10 }, { x: 0, y: 15 }],
  ])("pans away from the edge at %s", (_name, pointer, expected) => {
    expect(connectAutoPanDelta(pointer, BOUNDS)).toEqual(expected);
  });
});

describe("startConnectAutoPan", () => {
  let frames: Map<number, () => void>;
  let nextFrame: number;
  let panBy: ReturnType<typeof vi.fn<(delta: { x: number; y: number }) => void>>;
  let bounds: typeof BOUNDS | null;
  let session: ConnectAutoPanHandle | null;

  const runFrames = (count: number) => {
    for (let index = 0; index < count; index += 1) {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback();
    }
  };

  const start = (input: Parameters<typeof startConnectAutoPan>[0]["input"], pointer = { x: 600, y: 350 }) => {
    session = startConnectAutoPan({
      input,
      pointer,
      bounds: () => bounds,
      panBy,
      requestFrame: (callback) => {
        nextFrame += 1;
        frames.set(nextFrame, callback);
        return nextFrame;
      },
      cancelFrame: (id) => void frames.delete(id),
    });
    return session;
  };

  beforeEach(() => {
    frames = new Map();
    nextFrame = 0;
    panBy = vi.fn<(delta: { x: number; y: number }) => void>();
    bounds = { ...BOUNDS };
    session = null;
  });

  afterEach(() => session?.stop());

  it("pans each frame while the pointer is in the edge band, and stops on the frame after it leaves", () => {
    const pan = start({ kind: "mouse" });
    runFrames(3);
    expect(panBy).not.toHaveBeenCalled();
    mouse("mousemove", 1100, 350);
    expect(pan.panning).toBe(true);
    runFrames(3);
    expect(panBy.mock.calls).toEqual([[{ x: -15, y: 0 }], [{ x: -15, y: 0 }], [{ x: -15, y: 0 }]]);
    mouse("mousemove", 600, 350);
    runFrames(3);
    expect(panBy).toHaveBeenCalledTimes(3);
    expect(pan.panning).toBe(false);
    expect(frames.size).toBe(0);
  });

  it("follows pointer moves that page listeners stop from propagating, since it listens on the window first", () => {
    const swallow = (event: Event) => event.stopPropagation();
    document.addEventListener("mousemove", swallow, true);
    try {
      start({ kind: "mouse" });
      mouse("mousemove", 1100, 350);
      runFrames(1);
      expect(panBy).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("mousemove", swallow, true);
    }
  });

  it("reads the canvas rect every frame, so a canvas that moved under a still pointer stops panning", () => {
    start({ kind: "mouse" });
    mouse("mousemove", 1100, 350);
    runFrames(1);
    expect(panBy).toHaveBeenCalledTimes(1);
    bounds = { ...BOUNDS, width: 1400 };
    runFrames(3);
    expect(panBy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["mouseup", () => mouse("mouseup", 1100, 350, 0)],
    ["pointerup", () => mouse("pointerup", 1100, 350, 0)],
    ["pointercancel", () => mouse("pointercancel", 1100, 350, 0)],
    ["a move with no button held", () => mouse("mousemove", 1100, 350, 0)],
    ["the window losing focus", () => window.dispatchEvent(new FocusEvent("blur"))],
  ])("ends a mouse drag's panning on %s", (_name, end) => {
    const pan = start({ kind: "mouse" });
    mouse("mousemove", 1100, 350);
    runFrames(1);
    end();
    runFrames(3);
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(pan.panning).toBe(false);
    // Later moves start nothing.
    mouse("mousemove", 1100, 350);
    runFrames(2);
    expect(panBy).toHaveBeenCalledTimes(1);
  });

  it("keeps panning when focus moves between elements of the page", () => {
    start({ kind: "mouse" });
    mouse("mousemove", 1100, 350);
    const field = document.createElement("input");
    document.body.append(field);
    field.dispatchEvent(new FocusEvent("blur"));
    runFrames(2);
    expect(panBy).toHaveBeenCalledTimes(2);
    field.remove();
  });

  it("ends when the page is hidden", () => {
    start({ kind: "mouse" });
    mouse("mousemove", 1100, 350);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockRestore();
    runFrames(2);
    expect(panBy).not.toHaveBeenCalled();
  });

  it("follows only its own touch and ends on that touch's end or cancel", () => {
    const pan = start({ kind: "touch", identifier: 7 });
    touch("touchmove", 3, 1100, 350);
    expect(pan.panning).toBe(false);
    touch("touchmove", 7, 600, 60);
    runFrames(1);
    expect(panBy).toHaveBeenLastCalledWith({ x: 0, y: 11.25 });
    // A mouse or another touch's release does not end it.
    mouse("mouseup", 600, 60, 0);
    touch("touchend", 3, 600, 60);
    runFrames(1);
    expect(panBy).toHaveBeenCalledTimes(2);
    touch("touchcancel", 7, 600, 60);
    runFrames(2);
    expect(panBy).toHaveBeenCalledTimes(2);
    expect(pan.panning).toBe(false);
  });

  it("pans at once for a wire that starts in the edge band, before any later move", () => {
    start({ kind: "mouse" }, { x: 120, y: 350 });
    runFrames(2);
    expect(panBy.mock.calls).toEqual([[{ x: 7.5, y: 0 }], [{ x: 7.5, y: 0 }]]);
  });

  it("stops at once on stop(), with no frame left to run", () => {
    const pan = start({ kind: "mouse" }, { x: 1100, y: 350 });
    expect(pan.panning).toBe(true);
    pan.stop();
    runFrames(3);
    expect(panBy).not.toHaveBeenCalled();
    mouse("mousemove", 1090, 350);
    expect(pan.panning).toBe(false);
  });
});
