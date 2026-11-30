import { useEffect, useSyncExternalStore } from "react";

/**
 * Settings windows open in the editor (Project Settings, Engine Settings). While
 * one is open, views apply no rendering update: a change made in the window
 * (this device's Scalability saves at once) waits until it closes, so the
 * blocking **Updating Rendering** dialog never opens over the modal that made
 * the change, taking its focus, its open dropdown and its pointer input. The
 * window covers the views anyway; closing it applies every change in one update.
 */
let held = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** Hold rendering updates until the returned release runs (once). */
export function holdRenderingUpdates(): () => void {
  held += 1;
  if (held === 1) notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held -= 1;
    if (held === 0) notify();
  };
}

export function renderingUpdatesHeld(): boolean {
  return held > 0;
}

/** Called when the first hold starts and when the last one ends. */
export function subscribeRenderingUpdateHolds(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Holds rendering updates while `active`. */
export function useHoldRenderingUpdates(active: boolean): void {
  useEffect(() => (active ? holdRenderingUpdates() : undefined), [active]);
}

/** True while a settings window holds rendering updates. */
export function useRenderingUpdatesHeld(): boolean {
  return useSyncExternalStore(subscribeRenderingUpdateHolds, renderingUpdatesHeld, renderingUpdatesHeld);
}
