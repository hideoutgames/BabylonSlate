import { GRAPH_DEFAULT_ZOOM } from "./graph-viewport";

/** The smallest factor: far out a connection distance keeps half its size, so it stays usable on touch. */
export const GRAPH_DISTANCE_MIN_SCALE = 0.5;
/** The largest factor (at the zoom ceiling, 1.5). */
export const GRAPH_DISTANCE_MAX_SCALE = 3;

/**
 * Snap radius (client px at the default zoom) of a dragged wire onto a pin under it, before `graphDistanceScale`.
 * XYFlow's own `connectionRadius` default is 20 graph units, 10 px at the default zoom.
 */
export const GRAPH_CONNECTION_RADIUS_PX = 24;

/**
 * The factor a graph's connection distances (pin-drag break and Add Node, snap-connect, the Node Connection
 * Assistant, wire insertion, the wire's pin snap) take at `zoom`: 1 at the default zoom, growing with the nodes
 * on screen, clamped to `GRAPH_DISTANCE_MIN_SCALE`..`GRAPH_DISTANCE_MAX_SCALE`. Each distance is its base in client
 * px times this.
 */
export function graphDistanceScale(zoom: number): number {
  const scale = zoom / GRAPH_DEFAULT_ZOOM;
  if (!Number.isFinite(scale)) return 1;
  return Math.min(GRAPH_DISTANCE_MAX_SCALE, Math.max(GRAPH_DISTANCE_MIN_SCALE, scale));
}

/** XYFlow's `connectionRadius` (graph units) that puts the wire's pin snap `GRAPH_CONNECTION_RADIUS_PX` scaled away on screen. */
export function graphConnectionRadius(zoom: number): number {
  return (GRAPH_CONNECTION_RADIUS_PX * graphDistanceScale(zoom)) / zoom;
}

/**
 * The pin snap (graph units) where a wire goes onto a whole node, whose side the release point picks
 * (`GraphEditorProps.connectDraggedToNode`): less than a quarter of a state card's height (88), so a wire released in
 * its middle does not snap to its top or bottom.
 */
export const GRAPH_WHOLE_NODE_PIN_SNAP = 20;

/**
 * Cancel zone (client px at the default zoom, scaled by `graphDistanceScale`): a pin-drag release closer than this to
 * the source pin or a compatible pin breaks the dragged pin's wires instead of opening Add Node, and the live wire
 * hides its Add Node hint.
 */
export const CONNECT_END_CANCEL_PX = 40;

/**
 * Snap radius (client px at the default zoom, scaled like the cancel zone): in `zone-add-node` mode a release this
 * close to a compatible pin on another node connects, and a value dragged in from outside the canvas snaps to an input
 * this close (`nearestValueDropTarget`). It stays wider than the cancel zone, so a release near a target pin connects
 * rather than breaking wires.
 */
export const CONNECT_END_SNAP_PX = 96;

/** The cancel zone's on-screen radius at `zoom`. */
export function connectEndCancelPx(zoom: number): number {
  return CONNECT_END_CANCEL_PX * graphDistanceScale(zoom);
}

/** The zone-add-node snap radius on screen at `zoom`. */
export function connectEndSnapPx(zoom: number): number {
  return CONNECT_END_SNAP_PX * graphDistanceScale(zoom);
}
