import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachGraphPanDrag, isPanDragTarget } from "./graph-pan-drag";

function pointer(target: Element, type: string, init: { x: number; y: number; pointerId?: number; button?: number }) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x,
    clientY: init.y,
    button: init.button ?? 0,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  target.dispatchEvent(event);
}

function touchMove(target: Element, touches: number): Event {
  const event = new Event("touchmove", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: Array.from({ length: touches }, () => ({})) });
  target.dispatchEvent(event);
  return event;
}

describe("attachGraphPanDrag", () => {
  let wrapper: HTMLElement;
  let node: HTMLElement;
  let pin: HTMLElement;
  let field: HTMLInputElement;
  let pane: HTMLElement;
  let active: boolean;
  const panBy = vi.fn();
  let dispose: () => void;

  beforeEach(() => {
    document.body.innerHTML = `
      <div data-testid="wrapper">
        <div class="react-flow">
          <div class="react-flow__pane"></div>
          <div class="react-flow__node" data-id="a">
            <span data-testid="title">Print</span>
            <div class="react-flow__handle nodrag nopan"></div>
            <input />
          </div>
        </div>
      </div>`;
    wrapper = document.querySelector('[data-testid="wrapper"]')!;
    node = document.querySelector('[data-testid="title"]')!;
    pin = document.querySelector(".react-flow__handle")!;
    field = document.querySelector("input")!;
    pane = document.querySelector(".react-flow__pane")!;
    active = true;
    panBy.mockClear();
    dispose = attachGraphPanDrag(wrapper, { active: () => active, panBy }).dispose;
  });

  afterEach(() => dispose());

  it("pans by the drag from a node and keeps React Flow's mouse and touch moves from it", () => {
    const reactFlowMoves = vi.fn();
    node.addEventListener("mousemove", reactFlowMoves);
    node.addEventListener("touchmove", reactFlowMoves);
    pointer(node, "pointerdown", { x: 100, y: 100 });
    // Within the tap slop nothing pans, but React Flow still sees no move to start a node drag.
    node.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 103, clientY: 100 }));
    pointer(node, "pointermove", { x: 103, y: 100 });
    expect(panBy).not.toHaveBeenCalled();
    pointer(node, "pointermove", { x: 130, y: 120 });
    pointer(node, "pointermove", { x: 70, y: 150 });
    expect(touchMove(node, 1).defaultPrevented).toBe(true);
    expect(panBy.mock.calls).toEqual([[{ x: 30, y: 20 }], [{ x: -60, y: 30 }]]);
    expect(reactFlowMoves).not.toHaveBeenCalled();
  });

  it("pans from a pin, so no wire starts", () => {
    const wireMoves = vi.fn();
    document.addEventListener("mousemove", wireMoves);
    pointer(pin, "pointerdown", { x: 10, y: 10 });
    document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 60, clientY: 10 }));
    pointer(pin, "pointermove", { x: 60, y: 10 });
    expect(panBy).toHaveBeenCalledExactlyOnceWith({ x: 50, y: 0 });
    expect(wireMoves).not.toHaveBeenCalled();
    document.removeEventListener("mousemove", wireMoves);
  });

  it("takes the click after a pan but leaves a click without a drag alone", () => {
    const clicks = vi.fn();
    node.addEventListener("click", clicks);
    pointer(node, "pointerdown", { x: 100, y: 100 });
    pointer(node, "pointerup", { x: 101, y: 101 });
    node.click();
    expect(clicks).toHaveBeenCalledOnce();
    pointer(node, "pointerdown", { x: 100, y: 100 });
    pointer(node, "pointermove", { x: 160, y: 100 });
    pointer(node, "pointerup", { x: 160, y: 100 });
    node.click();
    expect(clicks).toHaveBeenCalledOnce();
    // Only that one click: the next press clicks again.
    pointer(node, "pointerdown", { x: 100, y: 100 });
    pointer(node, "pointerup", { x: 100, y: 100 });
    node.click();
    expect(clicks).toHaveBeenCalledTimes(2);
  });

  it("leaves empty pane, text fields, other buttons and other modes to their own gestures", () => {
    const moves = vi.fn();
    document.addEventListener("mousemove", moves);
    const drag = (target: Element, button = 0) => {
      pointer(target, "pointerdown", { x: 0, y: 0, button });
      target.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 0 }));
      pointer(target, "pointermove", { x: 50, y: 0 });
      pointer(target, "pointerup", { x: 50, y: 0 });
    };
    drag(pane);
    drag(field);
    drag(node, 1);
    active = false;
    drag(node);
    expect(panBy).not.toHaveBeenCalled();
    expect(moves).toHaveBeenCalledTimes(4);
    document.removeEventListener("mousemove", moves);
  });

  it("ends at a second finger, leaving the pinch to React Flow", () => {
    pointer(node, "pointerdown", { x: 100, y: 100, pointerId: 1 });
    pointer(node, "pointermove", { x: 130, y: 100, pointerId: 1 });
    expect(touchMove(node, 1).defaultPrevented).toBe(true);
    pointer(pane, "pointerdown", { x: 300, y: 100, pointerId: 2 });
    expect(touchMove(node, 2).defaultPrevented).toBe(false);
    pointer(node, "pointermove", { x: 160, y: 100, pointerId: 1 });
    expect(panBy).toHaveBeenCalledOnce();
  });
});

describe("isPanDragTarget", () => {
  it("takes graph elements but not empty pane, text entry or chrome outside the canvas", () => {
    document.body.innerHTML = `
      <div class="toolbar"><button>Pan</button></div>
      <div class="react-flow">
        <div class="react-flow__pane"></div>
        <svg><g class="react-flow__edge"><path></path></g></svg>
        <div class="react-flow__node"><button class="nodrag nopan">Add Pin</button><textarea></textarea><div contenteditable="true"></div></div>
      </div>`;
    const at = (selector: string) => isPanDragTarget(document.querySelector(selector));
    expect(at(".react-flow__edge path")).toBe(true);
    expect(at(".react-flow__node button")).toBe(true);
    expect(at(".react-flow__pane")).toBe(false);
    expect(at("textarea")).toBe(false);
    expect(at("[contenteditable]")).toBe(false);
    expect(at(".toolbar button")).toBe(false);
  });
});
