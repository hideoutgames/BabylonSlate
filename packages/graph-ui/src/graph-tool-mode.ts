import { useSyncExternalStore } from "react";

/**
 * How a plain drag on empty canvas behaves, chosen on the graph's tool rail:
 * - `pointer`: a drag pans, a hold then drag draws the selection box.
 * - `dragSelect`: a primary-button or one-finger drag draws the selection box at once.
 * - `pan`: a drag pans, a hold then drag pans too (no selection box).
 * Drags that start on a node or a pin, wheel and pinch zoom, and two-finger or
 * middle-button pans are the same in every mode.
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
