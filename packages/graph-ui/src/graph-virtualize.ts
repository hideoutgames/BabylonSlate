import { addPinOf, isRerouteNodeData } from "./graph-types";

export const GRAPH_VIRTUALIZE_OVERSCAN_PX = 400;
/**
 * A node mounted for being near the view stays mounted until it is this far outside it (screen px), so a pan or
 * zoom that moves back and forth does not unmount and mount the same nodes again.
 */
export const GRAPH_VIRTUALIZE_KEEP_OVERSCAN_PX = 800;
/** The keep margin while the user pans or zooms; the nodes past the usual one unmount when the gesture ends. */
export const GRAPH_VIRTUALIZE_GESTURE_KEEP_PX = 3200;
/**
 * The most the gesture's keep margin reaches in flow units: about two views at the 10% minimum zoom, so panning a
 * whole far-out graph away and back mounts nothing again.
 */
export const GRAPH_VIRTUALIZE_GESTURE_MAX_MARGIN_FLOW = 30000;
/**
 * The most either margin reaches in flow units. Screen-px margins cover ten times as much graph at the 10% minimum
 * zoom as at 100%, so far out they would mount most of a large graph that is nowhere near the view.
 */
export const GRAPH_VIRTUALIZE_MAX_MARGIN_FLOW = 1000;
/** A Reroute knot at Large Pins 1 with a mouse (`.graph-reroute-knot` in graph-editor.css). */
export const REROUTE_KNOT_SIZE = { width: 80, height: 35 } as const;
/** Blueprint node shells are at least `min-w-80` wide. */
export const GRAPH_NODE_FALLBACK_WIDTH = 320;
/** An unmeasured node whose pins are unknown (a host node type without `__pins`). */
export const GRAPH_NODE_FALLBACK_HEIGHT = 120;
// Pin node geometry at Large Pins 1, as measured in the editor (`PinNode` in graph-nodes.tsx): a 42px title bar,
// then the pin list (`py-1` plus the 1px border) holding one 44px row per pin pair, so a pure node with one row is 96
// tall with its handles 69 below its top, and each further row adds 44.
/** The title bar, where header pins sit. */
export const GRAPH_NODE_TITLE_HEIGHT = 42;
/** From a node's top edge to the top of its first pin row. */
export const GRAPH_PIN_LIST_TOP = 47;
/** From the bottom of the last pin row (or the Add Pin row) to the node's bottom edge. */
export const GRAPH_PIN_LIST_BOTTOM = 5;
/** One pin row (`PinRow`, `min-h-[var(--touch-target,44px)]`); the Add Pin control takes one more. */
export const GRAPH_PIN_ROW_HEIGHT = 44;

/** From an unmeasured node's top edge to the centre of pin row `row` (0 is the first), where its handles sit. */
export function graphPinRowCenterY(row: number): number {
  return GRAPH_PIN_LIST_TOP + row * GRAPH_PIN_ROW_HEIGHT + GRAPH_PIN_ROW_HEIGHT / 2;
}

export type GraphVirtualizeViewport = {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
};

export type GraphVirtualizeNode = {
  id: string;
  position: { x: number; y: number };
  width?: number | null;
  height?: number | null;
  measured?: { width?: number; height?: number };
  data?: unknown;
};

export type GraphVirtualizeEdge = {
  id?: string;
  source: string;
  target: string;
  selected?: boolean;
};

/**
 * Size of a node that has never been measured (never mounted). Input and
 * output pins share rows, so the longer of the two columns sets the height
 * (header pins sit in the title bar); an Add Pin control (`__addPin`) is one
 * more row below them. Unknown pins take the fallback height.
 */
export function estimateGraphNodeSize(
  pins?: ReadonlyArray<{ direction?: string; placement?: string }>,
  data?: Record<string, unknown>,
): { width: number; height: number } {
  if (isRerouteNodeData(data)) return { ...REROUTE_KNOT_SIZE };
  if (!pins) return { width: GRAPH_NODE_FALLBACK_WIDTH, height: GRAPH_NODE_FALLBACK_HEIGHT };
  let inputs = 0;
  let outputs = 0;
  for (const pin of pins) {
    if (pin.placement === "header") continue;
    if (pin.direction === "out") outputs += 1;
    else inputs += 1;
  }
  const rows = Math.max(inputs, outputs) + (addPinOf(data) ? 1 : 0);
  return {
    width: GRAPH_NODE_FALLBACK_WIDTH,
    height: GRAPH_PIN_LIST_TOP + rows * GRAPH_PIN_ROW_HEIGHT + GRAPH_PIN_LIST_BOTTOM,
  };
}

function nodePins(
  node: GraphVirtualizeNode,
): ReadonlyArray<{ direction?: string }> | undefined {
  const pins = (node.data as { __pins?: unknown } | undefined)?.__pins;
  return Array.isArray(pins) ? pins : undefined;
}

/** Measured size, else the pin-row estimate for a node that never mounted. */
export function graphNodeSize(
  node: GraphVirtualizeNode,
): { width: number; height: number } {
  const width = node.measured?.width || node.width;
  const height = node.measured?.height || node.height;
  if (width && height) return { width, height };
  const estimate = estimateGraphNodeSize(nodePins(node), node.data as Record<string, unknown> | undefined);
  return { width: width || estimate.width, height: height || estimate.height };
}

/** World-space box around every node; unmeasured nodes use their estimated size. */
export function graphNodesBounds(
  nodes: readonly GraphVirtualizeNode[],
): { x: number; y: number; width: number; height: number } | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const { width, height } = graphNodeSize(node);
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * How far the culling box may move in world space, along each axis, before any
 * node's test against it can change: an open interval per axis. Inside it, the
 * same viewport size and zoom over the same nodes, wires and kept ids mounts
 * exactly what the last cull mounted.
 */
export type GraphCullHold = { minDx: number; maxDx: number; minDy: number; maxDy: number };

/**
 * One axis of a node against the culling box moved by d along it: the node's
 * `low`..`high` overlaps `boxLow + d`..`boxHigh + d` while `high >= boxLow + d`
 * (d <= `reachesLow`) and `low <= boxHigh + d` (d >= `reachesHigh`).
 */
function axisReach(low: number, high: number, boxLow: number, boxHigh: number) {
  const reachesLow = high - boxLow;
  const reachesHigh = low - boxHigh;
  return { reachesLow, reachesHigh, overlaps: reachesLow >= 0 && reachesHigh <= 0 };
}

/** Narrows `range` to the moves that keep an overlapping axis overlapping. */
function keepOverlap(range: [number, number], axis: ReturnType<typeof axisReach>): void {
  range[0] = Math.max(range[0], axis.reachesHigh);
  range[1] = Math.min(range[1], axis.reachesLow);
}

/** Narrows `range` to the moves that keep a separated axis separated. */
function keepApart(range: [number, number], axis: ReturnType<typeof axisReach>): void {
  if (axis.reachesLow < 0) range[0] = Math.max(range[0], axis.reachesLow);
  else range[1] = Math.min(range[1], axis.reachesHigh);
}

/** How far a separated axis can move before it overlaps. */
function apartBy(axis: ReturnType<typeof axisReach>): number {
  return axis.reachesLow < 0 ? -axis.reachesLow : axis.reachesHigh;
}

/**
 * Narrows the hold so the node's mounted state survives the move: a mounted
 * node keeps both axes overlapping the box that keeps it; an unmounted one
 * keeps one separated axis separated from the box that would mount it (the
 * farther one, when both are), which is enough to stay out.
 */
function narrowHold(
  holdX: [number, number],
  holdY: [number, number],
  mounted: boolean,
  x: ReturnType<typeof axisReach>,
  y: ReturnType<typeof axisReach>,
): void {
  if (mounted) {
    keepOverlap(holdX, x);
    keepOverlap(holdY, y);
  } else if (!x.overlaps && (y.overlaps || apartBy(x) >= apartBy(y))) {
    keepApart(holdX, x);
  } else {
    keepApart(holdY, y);
  }
}

/** The flow box around the viewport, `margin` screen px out but at most `maxMargin` flow units. */
function cullBox(viewport: GraphVirtualizeViewport, margin: number, maxMargin: number) {
  const zoom = viewport.zoom;
  const flowMargin = Math.min(margin / zoom, maxMargin);
  return {
    minX: -viewport.x / zoom - flowMargin,
    minY: -viewport.y / zoom - flowMargin,
    maxX: (-viewport.x + viewport.width) / zoom + flowMargin,
    maxY: (-viewport.y + viewport.height) / zoom + flowMargin,
  };
}

/**
 * Mount nodes near the flow viewport (plus overscan) and edges that touch
 * them. `keepIds` (focus / search / selection) and both ends of a selected
 * edge stay mounted even when off-screen so `fitView`, Copy / Delete, and
 * the next selection change still resolve them. A 0×0 viewport (jsdom /
 * first paint) returns the full lists. `hold` says how far a pan may move
 * the viewport before the result can change (`cullStillHolds`).
 *
 * `previous` is the last result's `near` (the nodes mounted for being near
 * the view): those stay mounted until they leave the larger `keepOverscan`
 * margin, so moving back and forth across the edge does not remount them.
 */
export function selectVisibleGraphElements<
  N extends GraphVirtualizeNode,
  E extends GraphVirtualizeEdge,
>(
  nodes: readonly N[],
  edges: readonly E[],
  viewport: GraphVirtualizeViewport,
  overscan = GRAPH_VIRTUALIZE_OVERSCAN_PX,
  keepIds: readonly string[] = [],
  previous?: ReadonlySet<string>,
  keepOverscan = GRAPH_VIRTUALIZE_KEEP_OVERSCAN_PX,
  maxMargin = GRAPH_VIRTUALIZE_MAX_MARGIN_FLOW,
  keepMaxMargin?: number,
): { nodes: N[]; edges: E[]; hold?: GraphCullHold; near?: ReadonlySet<string> } {
  if (viewport.width <= 0 || viewport.height <= 0 || viewport.zoom <= 0) {
    return { nodes: [...nodes], edges: [...edges] };
  }
  const mount = cullBox(viewport, overscan, maxMargin);
  // The keep margin is capped in the same proportion as it exceeds the overscan.
  const keepMargin = Math.max(overscan, keepOverscan);
  const keep = cullBox(viewport, keepMargin, keepMaxMargin ?? (overscan > 0 ? (maxMargin * keepMargin) / overscan : maxMargin));
  const nearIds = new Set<string>(keepIds);
  for (const edge of edges) {
    if (!edge.selected) continue;
    nearIds.add(edge.source);
    nearIds.add(edge.target);
  }
  const near = new Set<string>();
  const holdX: [number, number] = [-Infinity, Infinity];
  const holdY: [number, number] = [-Infinity, Infinity];
  for (const node of nodes) {
    const { width, height } = graphNodeSize(node);
    const right = node.position.x + width;
    const bottom = node.position.y + height;
    let x = axisReach(node.position.x, right, mount.minX, mount.maxX);
    let y = axisReach(node.position.y, bottom, mount.minY, mount.maxY);
    let isNear = x.overlaps && y.overlaps;
    if (previous?.has(node.id)) {
      const keepX = axisReach(node.position.x, right, keep.minX, keep.maxX);
      const keepY = axisReach(node.position.y, bottom, keep.minY, keep.maxY);
      if (keepX.overlaps && keepY.overlaps) {
        isNear = true;
        x = keepX;
        y = keepY;
      }
    } else if (isNear && previous) {
      // Mounted from now on, so the next cull keeps it until it leaves the larger box.
      x = axisReach(node.position.x, right, keep.minX, keep.maxX);
      y = axisReach(node.position.y, bottom, keep.minY, keep.maxY);
    }
    narrowHold(holdX, holdY, isNear, x, y);
    if (isNear) {
      near.add(node.id);
      nearIds.add(node.id);
    }
  }
  const mountedIds = new Set(nearIds);
  for (const edge of edges) {
    if (nearIds.has(edge.source)) mountedIds.add(edge.target);
    if (nearIds.has(edge.target)) mountedIds.add(edge.source);
  }
  return {
    nodes: nodes.filter((node) => mountedIds.has(node.id)),
    edges: edges.filter(
      (edge) => mountedIds.has(edge.source) && mountedIds.has(edge.target),
    ),
    hold: { minDx: holdX[0], maxDx: holdX[1], minDy: holdY[0], maxDy: holdY[1] },
    near,
  };
}

/** Margin, in world units, that keeps float rounding of the box from deciding a node on its edge. */
const HOLD_EPSILON = 1e-6;

/**
 * Whether culling the same nodes, wires and kept ids at `next` mounts exactly
 * what the cull at `previous` (whose `hold` it returned) mounted: the size and
 * zoom are unchanged and the pan stays strictly inside the hold, so the
 * rescan can be skipped.
 */
export function cullStillHolds(
  previous: GraphVirtualizeViewport,
  next: GraphVirtualizeViewport,
  hold: GraphCullHold | undefined,
): boolean {
  if (!hold || next.zoom !== previous.zoom || next.width !== previous.width || next.height !== previous.height) return false;
  // The box's world origin is -viewport / zoom, so a pan moves it by the opposite of the viewport's change.
  const dx = (previous.x - next.x) / next.zoom;
  const dy = (previous.y - next.y) / next.zoom;
  return (
    dx > hold.minDx + HOLD_EPSILON && dx < hold.maxDx - HOLD_EPSILON &&
    dy > hold.minDy + HOLD_EPSILON && dy < hold.maxDy - HOLD_EPSILON
  );
}
