/**
 * How much a canvas's nodes draw: `full`, or `compact` once a graph of at least `GRAPH_COMPACT_MIN_NODES` nodes is
 * zoomed out so far that pin names could not be read.
 * Compact nodes keep their title bar, pins, wires, error count, breakpoint and selection, but stop painting pin
 * names, inline value fields, pin group headings and host bodies; those keep their place in the layout, so a node's
 * box and its pins' positions are the same in both modes and no wire moves when the mode changes.
 */
export type GraphDetail = "full" | "compact";

/** A pin name's font size at 100% zoom (`text-base` in `PinRow`), in CSS px. */
export const GRAPH_PIN_LABEL_PX = 16;
/** Compact once a pin name is drawn smaller than this many screen px. */
export const GRAPH_COMPACT_BELOW_LABEL_PX = 5.6;
/** Full again only once a pin name is drawn at least this large, so zooming about one threshold cannot flip it. */
export const GRAPH_FULL_FROM_LABEL_PX = 6.4;

/**
 * A graph with fewer nodes than this always draws full detail: compact drawing saves nothing there, and Size Graph To
 * Fit in a short pane can zoom one tall node below the threshold, where its pins would lose their names and fields.
 */
export const GRAPH_COMPACT_MIN_NODES = 40;

/**
 * The detail a canvas of `nodeCount` nodes shown at `zoom` draws, coming from `current` (hysteresis between the two
 * zoom thresholds).
 */
export function nextGraphDetail(current: GraphDetail, zoom: number, nodeCount: number): GraphDetail {
  if (nodeCount < GRAPH_COMPACT_MIN_NODES) return "full";
  const label = GRAPH_PIN_LABEL_PX * zoom;
  if (current === "full") return label < GRAPH_COMPACT_BELOW_LABEL_PX ? "compact" : "full";
  return label >= GRAPH_FULL_FROM_LABEL_PX ? "full" : "compact";
}

/** The detail a canvas of `nodeCount` nodes first shown at `zoom` draws. */
export function initialGraphDetail(zoom: number, nodeCount: number): GraphDetail {
  return nextGraphDetail("full", zoom, nodeCount);
}
