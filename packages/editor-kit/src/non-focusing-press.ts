import { useCallback, useRef, type MouseEvent, type PointerEvent, type TouchEvent } from "react";
import { CONTEXT_MENU_MOVE_TOLERANCE_PX } from "./use-context-menu";

/** The handlers {@link useNonFocusingPress} gives one control. */
export interface NonFocusingPressHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onMouseDown: (event: MouseEvent<HTMLElement>) => void;
  onTouchStart: (event: TouchEvent<HTMLElement>) => void;
  onTouchMove: (event: TouchEvent<HTMLElement>) => void;
  onTouchEnd: (event: TouchEvent<HTMLElement>) => void;
  onTouchCancel: () => void;
  onClick: () => void;
}

/**
 * Presses that never take focus from the text field being typed in: keys of an
 * on-screen key bar, suggestions above a field. Focus moving even for an
 * instant closes the on-screen keyboard (iOS does not reopen it when focus
 * returns), and a cancelled `pointerdown` does not stop the focus change a
 * touch makes in WebKit. So a touch acts on `touchend` and cancels it (no
 * mouse events, focus change or click follow), unless the finger moved more
 * than the tap tolerance (a scroll of the row or list, which acts on
 * nothing); a mouse or pen acts on `click` with its `mousedown` cancelled.
 * Returns a function giving one control's handlers; one hook serves a whole
 * row, since only one touch presses at a time.
 */
export function useNonFocusingPress(): (action: () => void, disabled?: boolean) => NonFocusingPressHandlers {
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  // A touch that acted (or panned) already; the click a browser may still send is not a second press.
  const touchHandled = useRef(false);
  return useCallback((action: () => void, disabled = false): NonFocusingPressHandlers => ({
    onPointerDown: (event) => {
      event.preventDefault();
      if (event.pointerType !== "touch") touchHandled.current = false;
    },
    onMouseDown: (event) => event.preventDefault(),
    onTouchStart: (event) => {
      const point = event.touches[0];
      touch.current = point && event.touches.length === 1 ? { x: point.clientX, y: point.clientY, moved: false } : null;
      touchHandled.current = false;
    },
    onTouchMove: (event) => {
      const start = touch.current;
      const point = event.touches[0];
      if (start && point && Math.hypot(point.clientX - start.x, point.clientY - start.y) > CONTEXT_MENU_MOVE_TOLERANCE_PX) start.moved = true;
    },
    onTouchEnd: (event) => {
      const start = touch.current;
      touch.current = null;
      if (!start) return;
      const point = event.changedTouches[0];
      const moved = start.moved || (point !== undefined &&
        Math.hypot(point.clientX - start.x, point.clientY - start.y) > CONTEXT_MENU_MOVE_TOLERANCE_PX);
      if (event.cancelable) event.preventDefault();
      touchHandled.current = true;
      if (!moved && !disabled) action();
    },
    onTouchCancel: () => {
      touch.current = null;
    },
    onClick: () => {
      if (touchHandled.current) {
        touchHandled.current = false;
        return;
      }
      if (!disabled) action();
    },
  }), []);
}
