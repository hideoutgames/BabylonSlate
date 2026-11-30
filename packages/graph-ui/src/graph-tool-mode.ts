import { useSyncExternalStore } from "react";

/**
 * How a plain drag on empty canvas behaves, chosen on the graph's tool rail:
 * - `pointer`: a drag pans, a hold then drag draws the selection box.
 * - `dragSelect`: a primary-button or one-finger drag draws the selection box at once.
 * - `pan`: every primary-button or one-finger drag pans, held or not, wherever it
 *   starts: empty canvas, a node, a pin, a wire or a knot (`attachGraphPanDrag`). It
 *   never moves a node, starts a wire, draws a selection box or cuts a link, so Cut
 *   Links turns off in Pan, and turning it on goes back to Pointer.
 * Clicks and taps, wheel and pinch zoom, and two-finger or middle-button pans are the
 * same in every mode; outside Pan, drags that start on a node or a pin move or wire it.
 */
export type GraphToolMode = "pointer" | "dragSelect" | "pan";

// One choice for the whole editor session: every graph reads it, switching tabs keeps it,
// and it is never saved.
let current: GraphToolMode = "pointer";
const listeners = new Set<() => void>();

export function graphToolMode(): GraphToolMode {
  return current;
}

export function setGraphToolMode(mode: GraphToolMode): void {
  if (mode === current) return;
  current = mode;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The session's graph tool mode, shared by every graph editor. */
export function useGraphToolMode(): GraphToolMode {
  return useSyncExternalStore(subscribe, graphToolMode, graphToolMode);
}
