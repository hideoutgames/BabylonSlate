import { GRAPH_ELEMENT_SELECTOR } from "./graph-pan-drag";

export type GraphTouchPinchHandle = {
  dispose: () => void;
};

type Point = { x: number; y: number };
export type PinchViewport = { x: number; y: number; zoom: number };

/** How long after a pinch its release click is still taken. */
const CLICK_SUPPRESS_MS = 400;

/**
 * The viewport a two-finger gesture leads to: the graph point under the fingers' first midpoint
 * stays under their midpoint, and the zoom follows the change in their spread, within the limits.
 * One finger only pans. Points are relative to the canvas's top-left corner.
 */
export function pinchViewport(
  start: PinchViewport,
  from: readonly Point[],
  to: readonly Point[],
  limits: { minZoom: number; maxZoom: number },
): PinchViewport {
  const midpoint = (points: readonly Point[]): Point =>
    points.length > 1
      ? { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 }
      : points[0]!;
  const spread = (points: readonly Point[]): number =>
    points.length > 1 ? Math.hypot(points[1]!.x - points[0]!.x, points[1]!.y - points[0]!.y) : 0;
  const fromSpread = spread(from);
  const ratio = fromSpread > 0 && to.length > 1 ? spread(to) / fromSpread : 1;
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, start.zoom * ratio));
  const fromMid = midpoint(from);
  const toMid = midpoint(to);
  const anchor = { x: (fromMid.x - start.x) / start.zoom, y: (fromMid.y - start.y) / start.zoom };
  return { x: toMid.x - anchor.x * zoom, y: toMid.y - anchor.y * zoom, zoom };
}

/**
 * Two-finger pinch and pan from anywhere on a graph canvas. React Flow pinches only when the
 * finger that lands last is on empty pane: a touch on a node is its node drag's (and `nopan`),
 * so the pane's zoom never sees it. When a second finger lands on the canvas while another is
 * down, and either is on a node, a pin, a wire or another graph element, this takes the gesture:
 * `onStart` cancels whatever the first finger began, the fingers' moves never reach React Flow,
 * and the viewport follows them (`pinchViewport`); after one lifts, the other pans. Releases still
 * reach React Flow so its drags end, and the click a release makes is taken. Two fingers on empty
 * pane stay React Flow's own pinch.
 */
export function attachGraphTouchPinch(
  wrapper: HTMLElement,
  options: {
    getViewport: () => PinchViewport;
    setViewport: (viewport: PinchViewport) => void;
    limits: () => { minZoom: number; maxZoom: number };
    onStart: () => void;
    onEnd: () => void;
  },
): GraphTouchPinchHandle {
  let session: {
    canvas: Element;
    ids: number[];
    start: PinchViewport;
    from: Point[];
  } | null = null;
  let suppressClickUntil = 0;

  const canvasOf = (target: EventTarget | null): Element | null => {
    if (!(target instanceof Element) || !wrapper.contains(target)) return null;
    if (target.closest(".react-flow__panel")) return null;
    return target.closest(".react-flow");
  };

  const localPoints = (canvas: Element, ids: readonly number[], touches: TouchList): Point[] => {
    const box = canvas.getBoundingClientRect();
    const points: Point[] = [];
    for (const id of ids) {
      const touch = Array.from(touches).find((entry) => entry.identifier === id);
      if (touch) points.push({ x: touch.clientX - box.left, y: touch.clientY - box.top });
    }
    return points;
  };

  /** Starts over from where the fingers are now, as one lifts. */
  const anchor = (touches: TouchList) => {
    if (!session) return;
    session.ids = session.ids.filter((id) => Array.from(touches).some((touch) => touch.identifier === id));
    session.start = options.getViewport();
    session.from = localPoints(session.canvas, session.ids, touches);
  };

  const claim = (event: Event) => {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };

  const onTouchStart = (event: TouchEvent) => {
    if (session) {
      // A third finger joins nothing.
      claim(event);
      return;
    }
    const onCanvas = Array.from(event.touches ?? []).filter((touch) => canvasOf(touch.target) !== null);
    if (onCanvas.length < 2) return;
    const pair = onCanvas.slice(0, 2);
    const canvas = canvasOf(pair[0]!.target)!;
    if (canvasOf(pair[1]!.target) !== canvas) return;
    if (pair.every((touch) => !(touch.target as Element).closest(GRAPH_ELEMENT_SELECTOR))) return;
    claim(event);
    const ids = pair.map((touch) => touch.identifier);
    session = { canvas, ids, start: options.getViewport(), from: [] };
    session.from = localPoints(canvas, ids, event.touches);
    options.onStart();
  };

  const onTouchMove = (event: TouchEvent) => {
    if (!session) return;
    claim(event);
    const to = localPoints(session.canvas, session.ids, event.touches);
    if (to.length !== session.from.length || to.length === 0) return;
    options.setViewport(pinchViewport(session.start, session.from, to, options.limits()));
  };

  // Not claimed: React Flow's node drag, wire drag and pane pan end on their own release.
  const onTouchEnd = (event: TouchEvent) => {
    if (!session) return;
    if (event.cancelable) event.preventDefault();
    const remaining = Array.from(event.touches ?? []);
    if (remaining.some((touch) => session!.ids.includes(touch.identifier))) {
      anchor(event.touches);
      return;
    }
    if (remaining.length > 0) {
      session.ids = [];
      return;
    }
    session = null;
    suppressClickUntil = performance.now() + CLICK_SUPPRESS_MS;
    options.onEnd();
  };

  const onClick = (event: MouseEvent) => {
    if (suppressClickUntil === 0) return;
    const suppress = performance.now() <= suppressClickUntil;
    suppressClickUntil = 0;
    if (!suppress) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const touchOptions: AddEventListenerOptions = { capture: true, passive: false };
  wrapper.addEventListener("touchstart", onTouchStart, touchOptions);
  wrapper.addEventListener("touchmove", onTouchMove, touchOptions);
  wrapper.addEventListener("touchend", onTouchEnd, touchOptions);
  wrapper.addEventListener("touchcancel", onTouchEnd, touchOptions);
  window.addEventListener("click", onClick, true);
  return {
    dispose: () => {
      wrapper.removeEventListener("touchstart", onTouchStart, true);
      wrapper.removeEventListener("touchmove", onTouchMove, true);
      wrapper.removeEventListener("touchend", onTouchEnd, true);
      wrapper.removeEventListener("touchcancel", onTouchEnd, true);
      window.removeEventListener("click", onClick, true);
      if (session) options.onEnd();
      session = null;
    },
  };
}
