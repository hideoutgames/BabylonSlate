import { useSyncExternalStore } from "react";

/** Less than this is browser chrome sliding in or out, not an on-screen keyboard. */
export const MIN_KEYBOARD_INSET_PX = 60;

/**
 * What the on-screen keyboard covers, in CSS px of the layout viewport:
 * `bottom` is the strip under the keyboard's top edge, `top` the strip above
 * the visual viewport when the browser scrolled it down to reveal a focused
 * field (iOS). Both are 0 while no keyboard is open.
 */
export interface OnScreenKeyboardInset {
  top: number;
  bottom: number;
}

const CLOSED: OnScreenKeyboardInset = Object.freeze({ top: 0, bottom: 0 });

function measure(): OnScreenKeyboardInset {
  const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
  // A pinch zoom shrinks the visual viewport too; leave the layout alone then.
  if (!viewport || viewport.scale !== 1) return CLOSED;
  const bottom = Math.round(window.innerHeight - (viewport.height + viewport.offsetTop));
  if (bottom < MIN_KEYBOARD_INSET_PX) return CLOSED;
  return { top: Math.max(0, Math.round(viewport.offsetTop)), bottom };
}

let current: OnScreenKeyboardInset = CLOSED;
const listeners = new Set<() => void>();

function update(): void {
  const next = measure();
  if (next.top === current.top && next.bottom === current.bottom) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

let attached: VisualViewport | null | undefined;

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    const next = measure();
    if (next.top !== current.top || next.bottom !== current.bottom) current = next;
    // iOS (Safari and WKWebView) keeps the layout viewport and only shrinks or
    // scrolls the visual one; Android Chrome resizes both, so `window` reports too.
    attached = window.visualViewport;
    attached?.addEventListener("resize", update);
    attached?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    attached?.removeEventListener("resize", update);
    attached?.removeEventListener("scroll", update);
    attached = undefined;
    window.removeEventListener("resize", update);
  };
}

function getSnapshot(): OnScreenKeyboardInset {
  if (listeners.size === 0) {
    // Not listening yet: read now, keeping the same object while nothing changed.
    const next = measure();
    if (next.top !== current.top || next.bottom !== current.bottom) current = next;
  }
  return current;
}

/**
 * The on-screen keyboard's cover of the layout viewport, from
 * `window.visualViewport`: 0 without one, while pinch-zoomed, and for changes
 * under {@link MIN_KEYBOARD_INSET_PX}.
 */
export function useOnScreenKeyboardInset(): OnScreenKeyboardInset {
  return useSyncExternalStore(subscribe, getSnapshot, () => CLOSED);
}

/**
 * Sent (bubbling) to the focused element once a keyboard-aware area has
 * settled at a new size, so a code editor scrolls its caret back into view.
 */
export const REVEAL_CARET_EVENT = "haptic:reveal-caret";

/**
 * The part of the layout viewport that is on screen, in client coordinates:
 * the visual viewport where there is one, so a popup (a code editor's
 * completion list) placed inside it stays above the on-screen keyboard.
 */
export function visibleViewportRect(): { left: number; top: number; right: number; bottom: number } {
  const viewport = window.visualViewport;
  if (!viewport) return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  return {
    left: viewport.offsetLeft,
    top: viewport.offsetTop,
    right: viewport.offsetLeft + viewport.width,
    bottom: viewport.offsetTop + viewport.height,
  };
}
