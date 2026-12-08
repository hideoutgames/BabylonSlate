import { CONTEXT_MENU_MOVE_TOLERANCE_PX } from "@haptic/editor-kit";

export type GraphPanDragHandle = {
  dispose: () => void;
};

/** Anything drawn on the graph: a press there is not on empty pane. */
export const GRAPH_ELEMENT_SELECTOR = [
  ".react-flow__node",
  ".react-flow__edge",
  ".react-flow__handle",
  ".react-flow__nodesselection",
  ".react-flow__edgelabel-renderer",
].join(", ");

const TEXT_ENTRY_SELECTOR = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/** How long after a panning release its click is still taken (a touch release may send none). */
const CLICK_SUPPRESS_MS = 400;

function pointerIdOf(event: PointerEvent): number {
  return typeof event.pointerId === "number" ? event.pointerId : 1;
}

/**
 * Whether a press is one Pan mode takes over: on a node, a pin, a wire or anything else drawn
 * on the graph, but not on empty pane (React Flow pans from there itself) and not in a text
 * field (its drag selects text).
 */
export function isPanDragTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (!target.closest(".react-flow")) return false;
  if (!target.closest(GRAPH_ELEMENT_SELECTOR)) return false;
  return !target.closest(TEXT_ENTRY_SELECTOR);
}

/**
 * Pan mode's drag: a primary-button or one-finger drag that starts on a node, a pin, a wire,
 * a knot or a comment pans the canvas through `panBy` (screen pixels), so it never moves a
 * node, starts a wire or drags a link. React Flow drags and connects from mouse and touch
 * moves, so those are swallowed for the press; pointer moves still reach the page, so a
 * long-press menu cancels as usual. A press that never moves stays a click (select, buttons,
 * pin taps); the click after a pan is taken. A second pointer ends the drag and leaves the
 * pinch to React Flow. `active` is read at each press.
 */
export function attachGraphPanDrag(
  wrapper: HTMLElement,
  options: {
    active: () => boolean;
    panBy: (delta: { x: number; y: number }) => void;
  },
): GraphPanDragHandle {
  let drag: {
    pointerId: number;
    start: { x: number; y: number };
    applied: { x: number; y: number };
    moved: boolean;
  } | null = null;
  let suppressClickUntil = 0;

  const onDown = (event: PointerEvent) => {
    suppressClickUntil = 0;
    if (drag) {
      // A second finger pinches or pans with React Flow; the same pointer pressing again
      // (its release never came) starts over.
      const secondPointer = pointerIdOf(event) !== drag.pointerId;
      drag = null;
      if (secondPointer) return;
    }
    if (event.isPrimary === false || (event.button ?? 0) !== 0) return;
    if (!wrapper.contains(event.target as Node | null)) return;
    if (!options.active() || !isPanDragTarget(event.target)) return;
    const start = { x: event.clientX, y: event.clientY };
    drag = { pointerId: pointerIdOf(event), start, applied: { x: 0, y: 0 }, moved: false };
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!drag || pointerIdOf(event) !== drag.pointerId) return;
    const total = { x: event.clientX - drag.start.x, y: event.clientY - drag.start.y };
    if (!drag.moved && Math.hypot(total.x, total.y) <= CONTEXT_MENU_MOVE_TOLERANCE_PX) return;
    drag.moved = true;
    const delta = { x: total.x - drag.applied.x, y: total.y - drag.applied.y };
    drag.applied = total;
    if (delta.x !== 0 || delta.y !== 0) options.panBy(delta);
  };

  // React Flow's node drag, wire drag and pane pan read these, never pointer moves.
  const swallowMove = (event: Event) => {
    if (!drag) return;
    const touches = (event as TouchEvent).touches;
    if (touches && touches.length > 1) return;
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onUp = (event: PointerEvent) => {
    if (!drag || pointerIdOf(event) !== drag.pointerId) return;
    if (drag.moved) suppressClickUntil = performance.now() + CLICK_SUPPRESS_MS;
    drag = null;
  };

  const onClick = (event: MouseEvent) => {
    if (suppressClickUntil === 0) return;
    const suppress = performance.now() <= suppressClickUntil;
    suppressClickUntil = 0;
    if (!suppress) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const touchMoveOptions: AddEventListenerOptions = { capture: true, passive: false };
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("mousemove", swallowMove, true);
  window.addEventListener("touchmove", swallowMove, touchMoveOptions);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onUp, true);
  window.addEventListener("click", onClick, true);
  return {
    dispose: () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("mousemove", swallowMove, true);
      window.removeEventListener("touchmove", swallowMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("click", onClick, true);
      drag = null;
    },
  };
}
