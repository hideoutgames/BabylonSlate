import { useMemo, useRef, type PointerEvent } from "react";

/**
 * Props for a viewport's canvas that give it the keyboard when a press starts on it, so the keys pressed next act on
 * the viewport and not on the panel or field used before. A mouse takes it at once. A finger or pen takes it as it
 * lifts: that closes the on-screen keyboard, which can move the page, and under a finger still down it would drag a
 * gizmo along or miss the tap. A menu the held finger opened keeps it.
 */
export function useViewportFocus() {
  const focusedAtPress = useRef<Element | null>(null);
  return useMemo(() => ({
    tabIndex: -1,
    onPointerDownCapture: (event: PointerEvent<HTMLCanvasElement>) => {
      focusedAtPress.current = document.activeElement;
      if (event.pointerType === "mouse") event.currentTarget.focus({ preventScroll: true });
    },
    onPointerUpCapture: (event: PointerEvent<HTMLCanvasElement>) => {
      if (event.pointerType === "mouse") return;
      const focused = document.activeElement;
      if (focused === focusedAtPress.current || focused === document.body) event.currentTarget.focus({ preventScroll: true });
    },
  }), []);
}
