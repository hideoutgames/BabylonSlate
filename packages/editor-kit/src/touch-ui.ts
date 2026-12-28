import { useSyncExternalStore } from "react";

/**
 * Root class for the touch layout: finger-sized press areas over controls that
 * stay near the desktop's size on a tablet and fill the press area on a phone. The editor sets it from the Compact Mode
 * application setting; the `pointer-coarse:` Tailwind variant and touch CSS
 * read it. Gestures (long-press, hold-to-drag) follow the real pointer instead.
 */
const TOUCH_UI_CLASS = "touch-ui";

/** Narrow windows and phones held in landscape; full-size tablets keep their docked windows. */
export const PHONE_LAYOUT_QUERY =
  "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";

/** A list or tree row on a phone in the touch layout: a whole press area. */
export const TOUCH_ROW_HEIGHT = 44;
/** A list row in the touch layout on a tablet, as `--touch-control`. */
const TABLET_ROW_HEIGHT = 32;
const ROW_HEIGHT = 28;

const listeners = new Set<() => void>();

export function isTouchUi(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains(TOUCH_UI_CLASS);
}

export function setTouchUi(enabled: boolean): void {
  if (typeof document === "undefined" || isTouchUi() === enabled) return;
  document.documentElement.classList.toggle(TOUCH_UI_CLASS, enabled);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the touch layout is on; re-renders when Compact Mode changes. */
export function useTouchUi(): boolean {
  return useSyncExternalStore(subscribe, isTouchUi, () => false);
}

function subscribeRows(listener: () => void): () => void {
  const unsubscribe = subscribe(listener);
  if (typeof window.matchMedia !== "function") return unsubscribe;
  const media = window.matchMedia(PHONE_LAYOUT_QUERY);
  media.addEventListener("change", listener);
  return () => {
    unsubscribe();
    media.removeEventListener("change", listener);
  };
}

let touchTargetScale = 1;

/** Touch Target Size, for rows scripts position; CSS reads `--touch-scale`. */
export function setTouchTargetScale(scale: number): void {
  if (scale === touchTargetScale) return;
  touchTargetScale = scale;
  for (const listener of listeners) listener();
}

/** What Touch Target Size multiplies control and row heights by: 1 outside the touch layout, as `--density-scale`. */
export function densityScale(): number {
  return isTouchUi() ? touchTargetScale : 1;
}

/** `densityScale`, re-rendering as it changes. */
export function useDensityScale(): number {
  return useSyncExternalStore(subscribe, densityScale, () => 1);
}

/** `height` px, a control's or a row's a script positions, at the current Touch Target Size. */
export function useScaledHeight(height: number): number {
  return Math.round(height * useDensityScale());
}

function listRowHeight(): number {
  if (!isTouchUi()) return ROW_HEIGHT;
  const phone = typeof window.matchMedia === "function" && window.matchMedia(PHONE_LAYOUT_QUERY).matches;
  return Math.round((phone ? TOUCH_ROW_HEIGHT : TABLET_ROW_HEIGHT) * touchTargetScale);
}

/** Height of a one-line list row whose list positions its rows by script; CSS sizes others by `--touch-control`. */
export function useListRowHeight(): number {
  return useSyncExternalStore(subscribeRows, listRowHeight, () => ROW_HEIGHT);
}
