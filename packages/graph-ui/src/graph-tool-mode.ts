import { useSyncExternalStore } from "react";

/**
 * How a plain drag behaves, chosen on the graph's tool rail (one exclusive group):
 * - `pointer`: a drag on empty canvas pans, a hold then drag draws the selection box.
 * - `dragSelect`: a primary-button or one-finger drag on empty canvas draws the selection box at once.
 * - `pan`: every primary-button or one-finger drag pans, held or not, wherever it
 *   starts: empty canvas, a node, a pin, a wire or a knot (`attachGraphPanDrag`). It
 *   never moves a node, starts a wire, draws a selection box or cuts a link.
 * - `cutLinks`: a primary-button or one-finger drag on empty canvas draws the blade at once,
 *   and what it crosses is cut on release; a click or tap on a wire, a pin or a Reroute knot
 *   cuts it.
 * Clicks and taps on nodes and the canvas, wheel and pinch zoom, and two-finger or
 * middle-button pans are the same in every mode; outside Pan, drags that start on a node or
 * a pin move or wire it (Cut Links wires nothing).
 */
export type GraphToolMode = "pointer" | "dragSelect" | "pan" | "cutLinks";

// One choice for the whole editor session: every graph reads it, switching tabs keeps it,
// and it is never saved. `beforeCutLinks` is the mode leaving Cut Links returns to.
let current: GraphToolMode = "pointer";
let beforeCutLinks: Exclude<GraphToolMode, "cutLinks"> = "pointer";
const listeners = new Set<() => void>();

export function graphToolMode(): GraphToolMode {
  return current;
}

export function setGraphToolMode(mode: GraphToolMode): void {
  if (mode === current) return;
  if (current !== "cutLinks") beforeCutLinks = current;
  current = mode;
  for (const listener of [...listeners]) listener();
}

/** Leaves Cut Links for the mode chosen before it (Escape, One Use, the keybind's second press). */
export function leaveGraphCutLinks(): void {
  if (current === "cutLinks") setGraphToolMode(beforeCutLinks);
}

/** The Cut Links keybind: into Cut Links, or back to the mode chosen before it. */
export function toggleGraphCutLinks(): void {
  if (current === "cutLinks") leaveGraphCutLinks();
  else setGraphToolMode("cutLinks");
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The session's graph tool mode, shared by every graph editor. */
export function useGraphToolMode(): GraphToolMode {
  return useSyncExternalStore(subscribe, graphToolMode, graphToolMode);
}
