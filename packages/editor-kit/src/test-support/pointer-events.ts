/**
 * jsdom implements no PointerEvent, and testing-library's `fireEvent.pointerX`
 * degrades to a bare Event with clientX, pointerId and pointerType all
 * undefined -- which silently makes pointer-gesture assertions vacuous. These
 * helpers dispatch a MouseEvent (so coordinates are real) with the pointer
 * fields defined on top, so the gesture logic is actually exercised.
 */
export interface PointerInit {
  pointerId?: number;
  pointerType?: "touch" | "mouse" | "pen";
  /** As a browser has it by default: whether no pointer of its type with a lower id is pressed. */
  isPrimary?: boolean;
  clientX?: number;
  clientY?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
  /** As a browser has it by default: the button held from this pointer's press to its release. */
  buttons?: number;
  /** When the event happened, for a gesture that measures between its events; now without it. */
  timeStamp?: number;
}

/** The pointers pressed now, with the target and `buttons` mask of each press. A target that has gone presses nothing. */
const pressed = new Map<number, { target: Element; pointerType: string; buttons: number }>();
const BUTTON_MASKS: readonly number[] = [1, 4, 2];

export function dispatchPointerEvent(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  init: PointerInit = {},
): void {
  const {
    pointerId = 1,
    pointerType = "touch",
    clientX = 0,
    clientY = 0,
    ctrlKey = false,
    metaKey = false,
    shiftKey = false,
    altKey = false,
    button = 0,
    timeStamp,
  } = init;
  for (const [id, press] of pressed) if (!press.target.isConnected) pressed.delete(id);
  const {
    isPrimary = ![...pressed].some(([id, press]) => id < pointerId && press.pointerType === pointerType),
  } = init;
  if (type === "pointerdown") pressed.set(pointerId, { target, pointerType, buttons: BUTTON_MASKS[button] ?? 1 });
  else if (type !== "pointermove") pressed.delete(pointerId);
  const { buttons = pressed.get(pointerId)?.buttons ?? 0 } = init;

  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    ctrlKey,
    metaKey,
    shiftKey,
    altKey,
    button,
    buttons,
  });

  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "isPrimary", { value: isPrimary });
  if (timeStamp !== undefined) Object.defineProperty(event, "timeStamp", { value: timeStamp });

  target.dispatchEvent(event);
}

export interface TouchInit {
  identifier?: number;
  clientX?: number;
  clientY?: number;
}

/**
 * Dispatches a single-finger TouchEvent. Browsers fire these after the
 * matching pointer event, and some widgets (Base UI Slider) act on them.
 */
export function dispatchTouchEvent(
  target: Element,
  type: "touchstart" | "touchmove" | "touchend",
  init: TouchInit = {},
): void {
  const { identifier = 1, clientX = 0, clientY = 0 } = init;
  const touch = { identifier, clientX, clientY, target } as unknown as Touch;
  const active = type === "touchend" ? [] : [touch];
  target.dispatchEvent(
    new TouchEvent(type, {
      bubbles: true,
      cancelable: true,
      touches: active,
      targetTouches: active,
      changedTouches: [touch],
    }),
  );
}

/**
 * jsdom implements no pointer capture, which Base UI Slider calls on press.
 * Installs no-op capture methods and returns a function that removes them.
 */
export function stubPointerCapture(): () => void {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.setPointerCapture === "function") return () => {};
  proto.setPointerCapture = () => {};
  proto.releasePointerCapture = () => {};
  proto.hasPointerCapture = () => false;
  return () => {
    delete proto.setPointerCapture;
    delete proto.releasePointerCapture;
    delete proto.hasPointerCapture;
  };
}
