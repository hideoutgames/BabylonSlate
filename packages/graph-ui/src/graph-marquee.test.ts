import { afterEach, describe, expect, it, vi } from "vitest";
import { DRAG_ARM_MS } from "@haptic/editor-kit";
import {
  attachGraphPaneMarquee,
  clientPointFromEvent,
  nodesIntersectingMarquee,
  resolvePaneMarqueePhase,
  screenRectRelativeTo,
  type MarqueeNode,
  type ScreenRect,
} from "./graph-marquee";

const node = (
  id: string,
  x: number,
  y: number,
  size?: { width: number; height: number },
): MarqueeNode => ({
  id,
  position: { x, y },
  ...size,
});

describe("resolvePaneMarqueePhase", () => {
  it("stays pending while the pointer is still before the arm delay", () => {
    expect(
      resolvePaneMarqueePhase({ elapsedMs: DRAG_ARM_MS - 1, moved: false }),
    ).toBe("pending");
  });

  it("becomes pan if the pointer moves before the arm delay", () => {
    expect(
      resolvePaneMarqueePhase({ elapsedMs: 40, moved: true }),
    ).toBe("pan");
  });

  it("arms after a stationary hold, then marquees once the pointer moves", () => {
    expect(
      resolvePaneMarqueePhase({ elapsedMs: DRAG_ARM_MS, moved: false }),
    ).toBe("armed");
    expect(
      resolvePaneMarqueePhase({
        elapsedMs: DRAG_ARM_MS + 20,
        moved: true,
        armed: true,
      }),
    ).toBe("marquee");
  });

  it("does not marquee on a tap that never moved", () => {
    expect(
      resolvePaneMarqueePhase({
        elapsedMs: DRAG_ARM_MS + 80,
        moved: false,
        armed: true,
      }),
    ).toBe("armed");
  });
});

describe("clientPointFromEvent", () => {
  it("reads client coordinates from a pointer or mouse event", () => {
    const event = new MouseEvent("pointermove", { clientX: 40, clientY: 80 });
    expect(clientPointFromEvent(event)).toEqual({ x: 40, y: 80 });
  });

  it("reads client coordinates from touches[0] when the event has no clientX", () => {
    const event = new Event("touchmove");
    Object.defineProperty(event, "touches", {
      value: [{ clientX: 220, clientY: 150 }],
    });
    expect(clientPointFromEvent(event)).toEqual({ x: 220, y: 150 });
  });

  it("returns null when neither clientX nor a touch sample is present", () => {
    expect(clientPointFromEvent(new Event("touchmove"))).toBeNull();
  });
});

describe("screenRectRelativeTo", () => {
  it("subtracts the overlay origin so a drag in an offset panel is not at 0,0", () => {
    expect(
      screenRectRelativeTo(
        { x: 100, y: 60 },
        { x: 220, y: 150 },
        { left: 80, top: 40 },
      ),
    ).toEqual({ x: 20, y: 20, width: 120, height: 90 });
  });
});

describe("nodesIntersectingMarquee", () => {
  it("selects nodes whose boxes intersect the flow-space rect", () => {
    const nodes = [
      node("a", 0, 0, { width: 100, height: 50 }),
      node("b", 400, 0, { width: 100, height: 50 }),
      node("c", 50, 200, { width: 100, height: 50 }),
    ];
    expect(
      nodesIntersectingMarquee(nodes, { x: 0, y: 0, width: 120, height: 60 }),
    ).toEqual(["a"]);
    expect(
      nodesIntersectingMarquee(nodes, { x: 40, y: 0, width: 400, height: 40 }),
    ).toEqual(["a", "b"]);
  });

  it("sizes a never-measured node from its pin rows, like the painted body", () => {
    const pins = Array.from({ length: 6 }, (_, index) => ({
      id: `in${index}`,
      direction: "in",
    }));
    const nodes: MarqueeNode[] = [
      { ...node("tall", 0, 0), data: { __pins: pins } },
    ];
    // Six 44px rows under the title reach 316px (47 above, 5 below); the lower pins are hit.
    expect(
      nodesIntersectingMarquee(nodes, { x: 250, y: 250, width: 40, height: 40 }),
    ).toEqual(["tall"]);
    expect(
      nodesIntersectingMarquee(nodes, { x: 321, y: 0, width: 20, height: 20 }),
    ).toEqual([]);
    expect(
      nodesIntersectingMarquee(nodes, { x: 0, y: 317, width: 20, height: 20 }),
    ).toEqual([]);
  });
});

function dispatchPointer(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  clientY: number,
  pointerId = 1,
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  target.dispatchEvent(event);
}

function dispatchBubbling(
  target: Element,
  type: "touchmove" | "mousemove",
  clientX: number,
  clientY: number,
): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  target.dispatchEvent(event);
  return event;
}

function mountEmptyPane(): { wrapper: HTMLDivElement; pane: HTMLDivElement } {
  const wrapper = document.createElement("div");
  const pane = document.createElement("div");
  pane.className = "react-flow__pane";
  wrapper.appendChild(pane);
  document.body.appendChild(wrapper);
  wrapper.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 }) as DOMRect;
  return { wrapper, pane };
}

describe("attachGraphPaneMarquee", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("emits a screen rect after a stationary hold then move on the empty pane", () => {
    const wrapper = document.createElement("div");
    const pane = document.createElement("div");
    pane.className = "react-flow__pane";
    wrapper.appendChild(pane);
    document.body.appendChild(wrapper);
    wrapper.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 }) as DOMRect;

    const rects: Array<ScreenRect | null> = [];
    const ends: Array<{ start: { x: number; y: number }; end: { x: number; y: number } }> =
      [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: (start, end) => ends.push({ start, end }),
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    dispatchPointer(pane, "pointermove", 140, 110);
    expect(rects.at(-1)).toEqual({ x: 20, y: 20, width: 120, height: 90 });

    dispatchPointer(pane, "pointerup", 140, 110);
    expect(ends).toEqual([
      { start: { x: 20, y: 20 }, end: { x: 140, y: 110 } },
    ]);
    handle.dispose();
  });

  it("does not marquee when the pointer moves before the arm delay", () => {
    const wrapper = document.createElement("div");
    const pane = document.createElement("div");
    pane.className = "react-flow__pane";
    wrapper.appendChild(pane);
    document.body.appendChild(wrapper);

    const rects: Array<ScreenRect | null> = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: () => {
        throw new Error("should not end a marquee");
      },
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    dispatchPointer(pane, "pointermove", 140, 110);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    expect(rects.filter((rect) => rect !== null)).toEqual([]);
    handle.dispose();
  });

  it("lets pane touchmove through before the hold arms so one-finger pan still works", () => {
    const { wrapper, pane } = mountEmptyPane();
    const paneTouch = vi.fn();
    pane.addEventListener("touchmove", paneTouch);
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: () => {},
      onMarqueeEnd: () => {},
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    const event = dispatchBubbling(pane, "touchmove", 140, 110);

    expect(paneTouch).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(false);
    handle.dispose();
  });

  it("stops pane touchmove and mousemove after a stationary hold so React Flow cannot pan", () => {
    const { wrapper, pane } = mountEmptyPane();
    const paneMoves = vi.fn();
    pane.addEventListener("touchmove", paneMoves);
    pane.addEventListener("mousemove", paneMoves);
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: () => {},
      onMarqueeEnd: () => {},
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    const touch = dispatchBubbling(pane, "touchmove", 140, 110);
    const mouse = dispatchBubbling(pane, "mousemove", 140, 110);

    expect(paneMoves).not.toHaveBeenCalled();
    expect(touch.defaultPrevented).toBe(true);
    expect(mouse.defaultPrevented).toBe(true);
    handle.dispose();
  });

  it("emits a wrapper-relative rect when the graph panel is not at the viewport origin", () => {
    const { wrapper, pane } = mountEmptyPane();
    wrapper.getBoundingClientRect = () =>
      ({
        left: 80,
        top: 40,
        right: 480,
        bottom: 440,
        width: 400,
        height: 400,
      }) as DOMRect;

    const rects: Array<ScreenRect | null> = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: () => {},
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 100, 60);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    dispatchPointer(pane, "pointermove", 220, 150);
    expect(rects.at(-1)).toEqual({ x: 20, y: 20, width: 120, height: 90 });
    handle.dispose();
  });

  it("updates the overlay from a TouchEvent that only has touches[0]", () => {
    const { wrapper, pane } = mountEmptyPane();
    wrapper.getBoundingClientRect = () =>
      ({
        left: 80,
        top: 40,
        right: 480,
        bottom: 440,
        width: 400,
        height: 400,
      }) as DOMRect;

    const rects: Array<ScreenRect | null> = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: () => {},
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 100, 60);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    const touch = new Event("touchmove", { bubbles: true, cancelable: true });
    Object.defineProperty(touch, "touches", {
      value: [{ clientX: 220, clientY: 150 }],
    });
    window.dispatchEvent(touch);
    expect(rects.at(-1)).toEqual({ x: 20, y: 20, width: 120, height: 90 });
    handle.dispose();
  });

  it("does not reset the overlay to the origin when a swallowed touchmove has no client point", () => {
    const { wrapper, pane } = mountEmptyPane();
    const rects: Array<ScreenRect | null> = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: () => {},
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    dispatchPointer(pane, "pointermove", 140, 110);
    expect(rects.at(-1)).toEqual({ x: 20, y: 20, width: 120, height: 90 });

    window.dispatchEvent(new Event("touchmove", { bubbles: true, cancelable: true }));
    expect(rects.at(-1)).toEqual({ x: 20, y: 20, width: 120, height: 90 });
    expect(rects.filter((rect) => rect && (rect.x === 0 || Number.isNaN(rect.x)))).toEqual(
      [],
    );
    handle.dispose();
  });

  it("notifies when the hold arms and when the gesture ends", () => {
    const { wrapper, pane } = mountEmptyPane();
    const armed: boolean[] = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: () => {},
      onMarqueeEnd: () => {},
      onArmedChange: (next) => armed.push(next),
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    expect(armed).toEqual([]);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    expect(armed).toEqual([true]);
    dispatchPointer(pane, "pointerup", 20, 20);
    expect(armed).toEqual([true, false]);
    handle.dispose();
  });

  it("ends an armed hold when a second finger lands, so the pane pans again", () => {
    const { wrapper, pane } = mountEmptyPane();
    const armed: boolean[] = [];
    const rects: Array<ScreenRect | null> = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: () => {
        throw new Error("should not end a marquee");
      },
      onArmedChange: (next) => armed.push(next),
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20, 1);
    vi.advanceTimersByTime(DRAG_ARM_MS);
    dispatchPointer(pane, "pointerdown", 200, 200, 2);
    expect(armed).toEqual([true, false]);
    // The pinch's moves reach React Flow instead of drawing a marquee.
    const move = dispatchBubbling(pane, "touchmove", 120, 120);
    expect(move.defaultPrevented).toBe(false);
    dispatchPointer(pane, "pointerup", 200, 200, 2);
    dispatchPointer(pane, "pointerup", 120, 120, 1);
    expect(armed).toEqual([true, false]);
    expect(rects.filter((rect) => rect !== null)).toEqual([]);
    handle.dispose();
  });

  it("draws the box from a plain drag when arming is immediate (Drag Select)", () => {
    const { wrapper, pane } = mountEmptyPane();
    const paneMoves = vi.fn();
    pane.addEventListener("mousemove", paneMoves);
    const ends: Array<{ start: { x: number; y: number }; end: { x: number; y: number } }> = [];
    const rects: Array<ScreenRect | null> = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: (rect) => rects.push(rect),
      onMarqueeEnd: (start, end) => ends.push({ start, end }),
      arming: () => "immediate",
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    // No hold: the first move already draws, and React Flow never sees it to pan.
    const move = dispatchBubbling(pane, "mousemove", 140, 110);
    expect(paneMoves).not.toHaveBeenCalled();
    expect(move.defaultPrevented).toBe(true);
    expect(rects.at(-1)).toEqual({ x: 20, y: 20, width: 120, height: 90 });
    dispatchPointer(pane, "pointerup", 140, 110);
    expect(ends).toEqual([{ start: { x: 20, y: 20 }, end: { x: 140, y: 110 } }]);
    handle.dispose();
  });

  it("keeps a middle-button drag a pan when arming is immediate", () => {
    const { wrapper, pane } = mountEmptyPane();
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: () => {},
      onMarqueeEnd: () => {
        throw new Error("should not end a marquee");
      },
      arming: () => "immediate",
    });

    vi.useFakeTimers();
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 1 });
    Object.defineProperty(down, "pointerId", { value: 1 });
    pane.dispatchEvent(down);
    const move = dispatchBubbling(pane, "mousemove", 140, 110);
    expect(move.defaultPrevented).toBe(false);
    dispatchPointer(pane, "pointerup", 140, 110);
    handle.dispose();
  });

  it("never arms when arming is off (Pan), so a held drag still pans", () => {
    const { wrapper, pane } = mountEmptyPane();
    const armed: boolean[] = [];
    const handle = attachGraphPaneMarquee(wrapper, {
      onMarqueeRect: () => {},
      onMarqueeEnd: () => {
        throw new Error("should not end a marquee");
      },
      onArmedChange: (next) => armed.push(next),
      arming: () => "off",
    });

    vi.useFakeTimers();
    dispatchPointer(pane, "pointerdown", 20, 20);
    vi.advanceTimersByTime(DRAG_ARM_MS * 4);
    const move = dispatchBubbling(pane, "touchmove", 140, 110);
    expect(move.defaultPrevented).toBe(false);
    dispatchPointer(pane, "pointerup", 140, 110);
    expect(armed).toEqual([]);
    handle.dispose();
  });
});
