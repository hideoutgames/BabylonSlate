import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachGraphTouchPinch, pinchViewport, type PinchViewport } from "./graph-touch-pinch";

const LIMITS = { minZoom: 0.1, maxZoom: 1.5 };

describe("pinchViewport", () => {
  const start: PinchViewport = { x: 40, y: -20, zoom: 0.5 };
  const graphPointAt = (viewport: PinchViewport, point: { x: number; y: number }) => ({
    x: (point.x - viewport.x) / viewport.zoom,
    y: (point.y - viewport.y) / viewport.zoom,
  });

  it("zooms by the change in spread and keeps the graph point under the midpoint under it", () => {
    const from = [{ x: 100, y: 200 }, { x: 200, y: 200 }];
    const to = [{ x: 60, y: 210 }, { x: 260, y: 210 }];
    const next = pinchViewport(start, from, to, LIMITS);
    expect(next.zoom).toBeCloseTo(1);
    const before = graphPointAt(start, { x: 150, y: 200 });
    const after = graphPointAt(next, { x: 160, y: 210 });
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("stops at the zoom limits and still keeps the midpoint's graph point", () => {
    const from = [{ x: 100, y: 100 }, { x: 110, y: 100 }];
    const wide = pinchViewport(start, from, [{ x: 0, y: 100 }, { x: 210, y: 100 }], LIMITS);
    expect(wide.zoom).toBe(LIMITS.maxZoom);
    const narrow = pinchViewport(start, [{ x: 0, y: 100 }, { x: 210, y: 100 }], [{ x: 104, y: 100 }, { x: 106, y: 100 }], LIMITS);
    expect(narrow.zoom).toBe(LIMITS.minZoom);
    const before = graphPointAt(start, { x: 105, y: 100 });
    expect(graphPointAt(narrow, { x: 105, y: 100 }).x).toBeCloseTo(before.x);
  });

  it("pans by one finger's move, and treats fingers that start together as a pan", () => {
    expect(pinchViewport(start, [{ x: 10, y: 10 }], [{ x: 25, y: 5 }], LIMITS)).toEqual({ x: 55, y: -25, zoom: 0.5 });
    const together = [{ x: 50, y: 50 }, { x: 50, y: 50 }];
    expect(pinchViewport(start, together, [{ x: 40, y: 50 }, { x: 80, y: 50 }], LIMITS)).toEqual({ x: 50, y: -20, zoom: 0.5 });
  });
});

type FakeTouch = { identifier: number; target: Element; clientX: number; clientY: number };

describe("attachGraphTouchPinch", () => {
  let wrapper: HTMLElement;
  let pane: HTMLElement;
  let node: HTMLElement;
  let pin: HTMLElement;
  let panel: HTMLElement;
  let viewport: PinchViewport;
  const setViewport = vi.fn((next: PinchViewport) => { viewport = next; });
  const onStart = vi.fn();
  const onEnd = vi.fn();
  const reactFlow = vi.fn();
  let down: FakeTouch[];
  let dispose: () => void;

  const fire = (type: string, target: Element, changed: FakeTouch[]): Event => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", { value: [...down] });
    Object.defineProperty(event, "changedTouches", { value: changed });
    target.dispatchEvent(event);
    return event;
  };
  const press = (identifier: number, target: Element, x: number, y: number) => {
    const touch = { identifier, target, clientX: x, clientY: y };
    down.push(touch);
    return fire("touchstart", target, [touch]);
  };
  const move = (moves: Record<number, { x: number; y: number }>) => {
    const changed = down.filter((touch) => moves[touch.identifier]);
    for (const touch of changed) {
      touch.clientX = moves[touch.identifier]!.x;
      touch.clientY = moves[touch.identifier]!.y;
    }
    return fire("touchmove", changed[0]!.target, changed);
  };
  const lift = (identifier: number) => {
    const touch = down.find((entry) => entry.identifier === identifier)!;
    down = down.filter((entry) => entry !== touch);
    return fire("touchend", touch.target, [touch]);
  };

  beforeEach(() => {
    document.body.innerHTML = `
      <div data-testid="wrapper">
        <div class="react-flow">
          <div class="react-flow__pane"></div>
          <div class="react-flow__node" data-id="a">
            <span data-testid="title">Print</span>
            <div class="react-flow__handle"></div>
          </div>
          <div class="react-flow__panel"><button>Zoom In</button></div>
        </div>
      </div>`;
    wrapper = document.querySelector('[data-testid="wrapper"]')!;
    pane = document.querySelector(".react-flow__pane")!;
    node = document.querySelector('[data-testid="title"]')!;
    pin = document.querySelector(".react-flow__handle")!;
    panel = document.querySelector(".react-flow__panel button")!;
    viewport = { x: 0, y: 0, zoom: 0.5 };
    down = [];
    for (const mock of [setViewport, onStart, onEnd, reactFlow]) mock.mockClear();
    for (const type of ["touchstart", "touchmove", "touchend"]) document.querySelector(".react-flow")!.addEventListener(type, reactFlow);
    dispose = attachGraphTouchPinch(wrapper, {
      getViewport: () => viewport,
      setViewport,
      limits: () => LIMITS,
      onStart,
      onEnd,
    }).dispose;
  });

  afterEach(() => dispose());

  it("takes a pinch that starts on a node: React Flow sees neither the second finger nor the moves", () => {
    press(0, node, 100, 100);
    expect(reactFlow).toHaveBeenCalledTimes(1);
    expect(press(1, node, 140, 100).defaultPrevented).toBe(true);
    expect(onStart).toHaveBeenCalledOnce();
    expect(move({ 0: { x: 80, y: 100 }, 1: { x: 160, y: 100 } }).defaultPrevented).toBe(true);
    expect(setViewport).toHaveBeenLastCalledWith({ x: -120, y: -100, zoom: 1 });
    expect(reactFlow).toHaveBeenCalledTimes(1);
  });

  it("takes a pinch with one finger on a pin and one on empty pane, whichever lands first", () => {
    press(0, pane, 10, 10);
    press(1, pin, 50, 10);
    expect(onStart).toHaveBeenCalledOnce();
    lift(1);
    lift(0);
    press(0, pin, 50, 10);
    press(1, pane, 10, 10);
    expect(onStart).toHaveBeenCalledTimes(2);
  });

  it("leaves two fingers on empty pane, and fingers on a canvas panel, to React Flow", () => {
    press(0, pane, 10, 10);
    press(1, pane, 50, 10);
    move({ 0: { x: 0, y: 10 }, 1: { x: 60, y: 10 } });
    expect(reactFlow).toHaveBeenCalledTimes(3);
    lift(0);
    lift(1);
    press(0, panel, 10, 10);
    press(1, node, 50, 10);
    expect(onStart).not.toHaveBeenCalled();
    expect(setViewport).not.toHaveBeenCalled();
  });

  it("lets releases reach React Flow, pans with the finger left, and ends when both lift", () => {
    press(0, node, 100, 100);
    press(1, node, 140, 100);
    reactFlow.mockClear();
    lift(0);
    expect(reactFlow).toHaveBeenCalledOnce();
    expect(onEnd).not.toHaveBeenCalled();
    move({ 1: { x: 150, y: 90 } });
    expect(setViewport).toHaveBeenLastCalledWith({ x: 10, y: -10, zoom: 0.5 });
    lift(1);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("ignores a third finger and takes the click the release makes", () => {
    press(0, node, 100, 100);
    press(1, node, 140, 100);
    reactFlow.mockClear();
    expect(press(2, pane, 300, 300).defaultPrevented).toBe(true);
    expect(reactFlow).not.toHaveBeenCalled();
    lift(2);
    lift(1);
    lift(0);
    const selects = vi.fn();
    node.addEventListener("click", selects);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    node.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(selects).not.toHaveBeenCalled();
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(selects).toHaveBeenCalledOnce();
  });
});
