/** How far inside the canvas edge a dragged wire starts panning, in client px (XYFlow's band). */
export const CONNECT_AUTO_PAN_EDGE_PX = 40;
/** Pan per frame at the canvas edge, in client px (XYFlow's default `autoPanSpeed`). */
export const CONNECT_AUTO_PAN_SPEED_PX = 15;

type Point = { x: number; y: number };
type Bounds = { left: number; top: number; width: number; height: number };

function axisVelocity(value: number, size: number, band: number): number {
  if (value < band) return Math.min(Math.max(band - value, 1), band) / band;
  if (value > size - band) return -Math.min(Math.max(value - (size - band), 1), band) / band;
  return 0;
}

/**
 * The pan for one frame with the pointer at `pointer` (client px) over a canvas at `bounds`: zero outside the
 * edge band, growing to `speed` at the edge and beyond it, pointing away from the edge (XYFlow's `calcAutoPan`).
 */
export function connectAutoPanDelta(
  pointer: Point,
  bounds: Bounds,
  speed = CONNECT_AUTO_PAN_SPEED_PX,
  band = CONNECT_AUTO_PAN_EDGE_PX,
): Point {
  const x = axisVelocity(pointer.x - bounds.left, bounds.width, band) * speed;
  const y = axisVelocity(pointer.y - bounds.top, bounds.height, band) * speed;
  // `-0` would read as a pan to a caller comparing with `!== 0`.
  return { x: x || 0, y: y || 0 };
}

export type ConnectAutoPanInput =
  | { kind: "mouse" }
  | { kind: "touch"; identifier: number };

export type ConnectAutoPanOptions = {
  /** What drags the wire: the mouse (or a pen, which XYFlow reads as a mouse) or one touch. */
  input: ConnectAutoPanInput;
  /** Where the pointer is as the wire starts, in client px. */
  pointer: Point;
  /** The canvas's current client rect, read every frame so a resized or moved canvas is honoured. */
  bounds: () => Bounds | null;
  panBy: (delta: Point) => void;
  speed?: number;
  /** Where the gesture's events arrive; the default is the canvas's window. */
  target?: Window & typeof globalThis;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (id: number) => void;
};

export type ConnectAutoPanHandle = {
  /** Whether a pan frame is scheduled. */
  readonly panning: boolean;
  /** Ends the session: no frame runs after it. */
  stop: () => void;
};

function touchWithId(event: TouchEvent, identifier: number): Touch | undefined {
  return Array.from(event.changedTouches ?? []).find((touch) => touch.identifier === identifier);
}

/**
 * Pans the canvas while a dragged wire's pointer is in the edge band, for one wire drag. It replaces XYFlow's
 * connect auto-pan, whose frame loop pans from the last position its own document listeners saw and runs until
 * they see a move or a release: a pointer whose events stopped reaching them (a touch whose pin was unmounted,
 * a release outside the window, a blurred window, a wire cancelled under a resting finger) left it panning.
 * Here the pointer is read from window capture listeners, the canvas rect every frame, the loop runs only
 * while the pointer is in the band and the session ends on release, cancel, window blur, a hidden page, a
 * mouse move with no button held (its release was lost) or `stop`.
 */
export function startConnectAutoPan(options: ConnectAutoPanOptions): ConnectAutoPanHandle {
  const view = options.target ?? window;
  const requestFrame = options.requestFrame ?? ((callback: () => void) => view.requestAnimationFrame(callback));
  const cancelFrame = options.cancelFrame ?? ((id: number) => view.cancelAnimationFrame(id));
  const speed = options.speed ?? CONNECT_AUTO_PAN_SPEED_PX;
  const { input } = options;
  let pointer = options.pointer;
  let frame: number | null = null;
  let stopped = false;

  const deltaNow = (): Point | null => {
    const bounds = options.bounds();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    const delta = connectAutoPanDelta(pointer, bounds, speed);
    return delta.x === 0 && delta.y === 0 ? null : delta;
  };

  const tick = () => {
    frame = null;
    if (stopped) return;
    const delta = deltaNow();
    if (!delta) return;
    options.panBy(delta);
    frame = requestFrame(tick);
  };

  const follow = (next: Point) => {
    pointer = next;
    if (frame === null && !stopped && deltaNow()) frame = requestFrame(tick);
  };

  const onMouseMove = (event: Event) => {
    const mouse = event as MouseEvent;
    if (input.kind !== "mouse") return;
    if (event.type === "pointermove" && (event as PointerEvent).pointerType === "touch") return;
    // A move with no button held: the release happened where this page never heard it.
    if (mouse.buttons === 0) {
      stop();
      return;
    }
    follow({ x: mouse.clientX, y: mouse.clientY });
  };

  const onTouchMove = (event: Event) => {
    if (input.kind !== "touch") return;
    const touch = touchWithId(event as TouchEvent, input.identifier);
    if (touch) follow({ x: touch.clientX, y: touch.clientY });
  };

  const onMouseEnd = (event: Event) => {
    if (input.kind !== "mouse") return;
    if (event.type.startsWith("pointer") && (event as PointerEvent).pointerType === "touch") return;
    stop();
  };

  const onTouchEnd = (event: Event) => {
    if (input.kind !== "touch") return;
    if (touchWithId(event as TouchEvent, input.identifier)) stop();
  };

  const onHidden = () => {
    if (view.document.visibilityState === "hidden") stop();
  };

  const listeners: Array<[EventTarget, string, (event: Event) => void]> = [
    [view, "pointermove", onMouseMove],
    [view, "mousemove", onMouseMove],
    [view, "touchmove", onTouchMove],
    [view, "pointerup", onMouseEnd],
    [view, "mouseup", onMouseEnd],
    [view, "pointercancel", onMouseEnd],
    [view, "touchend", onTouchEnd],
    [view, "touchcancel", onTouchEnd],
    // The window's own blur, not focus leaving an element inside it.
    [view, "blur", (event) => {
      if (!(event.target instanceof view.Node)) stop();
    }],
    [view.document, "visibilitychange", onHidden],
  ];

  function stop() {
    if (stopped) return;
    stopped = true;
    if (frame !== null) cancelFrame(frame);
    frame = null;
    for (const [target, type, listener] of listeners) target.removeEventListener(type, listener, true);
  }

  for (const [target, type, listener] of listeners) {
    target.addEventListener(type, listener, { capture: true, passive: true });
  }
  // A wire that starts in the band pans at once, as a move there would.
  follow(pointer);

  return {
    get panning() {
      return frame !== null;
    },
    stop,
  };
}
