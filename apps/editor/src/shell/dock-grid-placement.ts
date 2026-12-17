import type { PanelPlacement } from "@haptic/core";
import type { DockWindowDirection } from "./window-catalog";

/*
 * Where a hidden dock window was, and how to put it back there, read from and
 * written into DockView's serialized grid (`api.toJSON().grid`). Closing a
 * window gives its space to the window before it in its row or column (else
 * the one after it), every other window keeping its size (the patched
 * `Sizing.Absorb`, `dock-window-close.test.ts`). Showing it again is the
 * inverse: it returns beside that neighbour, on the same side, and takes its
 * size back from it, so every other window keeps its size again.
 */

/** Smallest width and height of a dock window: an Inspector keeps its labels and controls. */
export const DOCK_WINDOW_MINIMUM_WIDTH = 160;
export const DOCK_WINDOW_MINIMUM_HEIGHT = 100;

type Axis = "HORIZONTAL" | "VERTICAL";

export interface DockGridLeaf {
  type: "leaf";
  data: { views: string[]; activeView?: string; id: string; [key: string]: unknown };
  size: number;
  visible?: boolean;
}

export interface DockGridBranch {
  type: "branch";
  data: DockGridNode[];
  size: number;
  visible?: boolean;
}

export type DockGridNode = DockGridLeaf | DockGridBranch;

export interface DockGrid {
  root: DockGridNode;
  width: number;
  height: number;
  orientation: Axis;
}

const orthogonal = (axis: Axis): Axis => (axis === "HORIZONTAL" ? "VERTICAL" : "HORIZONTAL");
const directionAxis = (direction: DockWindowDirection): Axis =>
  direction === "left" || direction === "right" ? "HORIZONTAL" : "VERTICAL";
const directionIsAfter = (direction: DockWindowDirection) => direction === "right" || direction === "below";

/** The nodes from the root down to the leaf showing `panelId`, or null. */
function chainTo(node: DockGridNode, panelId: string): DockGridNode[] | null {
  if (node.type === "leaf") return node.data.views.includes(panelId) ? [node] : null;
  for (const child of node.data) {
    const chain = chainTo(child, panelId);
    if (chain) return [node, ...chain];
  }
  return null;
}

/** The axis a node at `depth` (the root is 0) lays its children along. */
function axisAt(grid: DockGrid, depth: number): Axis {
  return depth % 2 === 0 ? grid.orientation : orthogonal(grid.orientation);
}

/**
 * The window to return beside inside `node` and how many levels its leaf sits
 * below `node`: the shallowest leaf, preferring `preferred` ids in order.
 */
function referenceIn(node: DockGridNode, preferred: readonly string[]): { id: string; depth: number } | null {
  let level: Array<{ node: DockGridNode; depth: number }> = [{ node, depth: 0 }];
  while (level.length > 0) {
    const leaves = level.flatMap((entry) => (entry.node.type === "leaf" ? [entry] : []));
    if (leaves.length > 0) {
      const ids = leaves.flatMap((entry) => {
        const data = (entry.node as DockGridLeaf).data;
        const first = data.activeView && data.views.includes(data.activeView) ? data.activeView : data.views[0];
        return first ? [{ id: first, all: data.views, depth: entry.depth }] : [];
      });
      for (const id of preferred) {
        const match = ids.find((entry) => entry.all.includes(id));
        if (match) return { id, depth: match.depth };
      }
      if (ids[0]) return { id: ids[0].id, depth: ids[0].depth };
    }
    level = level.flatMap((entry) =>
      entry.node.type === "branch" ? entry.node.data.map((child) => ({ node: child, depth: entry.depth + 1 })) : [],
    );
  }
  return null;
}

/**
 * Where `panelId` sits in `grid`, as the neighbour that takes its space when it
 * closes: tabbed with another window (`within` at its tab index), else beside
 * the node before it in its row or column (else the one after it). A
 * neighbour that is itself a split is named by one of its windows and
 * `referenceDepth`, the levels from that window up to the neighbour. Null for
 * the dock's only window.
 */
export function gridPanelPlacement(
  grid: DockGrid,
  panelId: string,
  preferred: readonly string[] = [],
): PanelPlacement | null {
  const chain = chainTo(grid.root, panelId);
  if (!chain) return null;
  const leaf = chain[chain.length - 1] as DockGridLeaf;
  const views = leaf.data.views;
  if (views.length > 1) {
    const index = views.indexOf(panelId);
    const others = views.filter((id) => id !== panelId);
    const reference =
      leaf.data.activeView && leaf.data.activeView !== panelId ? leaf.data.activeView : (views[index - 1] ?? views[index + 1])!;
    return { referencePanelId: others.includes(reference) ? reference : others[0]!, direction: "within", index };
  }
  if (chain.length < 2) return null;
  const parent = chain[chain.length - 2] as DockGridBranch;
  const axis = axisAt(grid, chain.length - 2);
  const index = parent.data.indexOf(leaf);
  const horizontal = axis === "HORIZONTAL";
  const size = horizontal
    ? { width: leaf.size, height: parent.size }
    : { width: parent.size, height: leaf.size };
  const sides: Array<{ node: DockGridNode | undefined; direction: DockWindowDirection }> = [
    { node: parent.data[index - 1], direction: horizontal ? "right" : "below" },
    { node: parent.data[index + 1], direction: horizontal ? "left" : "above" },
  ];
  for (const side of sides) {
    if (!side.node) continue;
    const reference = referenceIn(side.node, preferred);
    if (!reference) continue;
    return {
      referencePanelId: reference.id,
      direction: side.direction,
      ...(reference.depth > 0 ? { referenceDepth: reference.depth } : {}),
      ...size,
    };
  }
  return null;
}

/** The least extent `node` can take along `axis` when it lays its children along `nodeAxis`. */
function minimumExtent(node: DockGridNode, axis: Axis, nodeAxis: Axis): number {
  if (node.type === "leaf") return axis === "HORIZONTAL" ? DOCK_WINDOW_MINIMUM_WIDTH : DOCK_WINDOW_MINIMUM_HEIGHT;
  const children = node.data.map((child) => minimumExtent(child, axis, orthogonal(nodeAxis)));
  return nodeAxis === axis ? children.reduce((sum, value) => sum + value, 0) : Math.max(0, ...children);
}

/**
 * Sets a node's extent along its parent's axis. Its children span that extent
 * across, so the grandchildren laid along it scale with it.
 */
function resizeNode(node: DockGridNode, size: number): void {
  const factor = node.size > 0 ? size / node.size : 1;
  node.size = size;
  if (node.type !== "branch" || factor === 1) return;
  for (const child of node.data) {
    if (child.type !== "branch") continue;
    for (const grandchild of child.data) resizeNode(grandchild, grandchild.size * factor);
  }
}

/**
 * Inserts `leaf` into `siblings` (laid along `axis`) at `index`, taking its
 * size from the sibling at `donorIndex` first and then from the nearest
 * others, none below its minimum. False when they cannot spare a window's
 * minimum.
 */
function insertTakingSpace(
  siblings: DockGridNode[],
  axis: Axis,
  index: number,
  donorIndex: number,
  leaf: DockGridLeaf,
  requested: number | undefined,
): boolean {
  const childAxis = orthogonal(axis);
  const spare = (node: DockGridNode) => Math.max(0, node.size - minimumExtent(node, axis, childAxis));
  const available = siblings.reduce((sum, node) => sum + spare(node), 0);
  const minimum = minimumExtent(leaf, axis, childAxis);
  if (available < minimum) return false;
  const size = Math.min(Math.max(requested ?? siblings[donorIndex]!.size / 2, minimum), available);
  const order = siblings
    .map((node, i) => ({ node, distance: Math.abs(i - donorIndex), before: i < donorIndex }))
    .sort((a, b) => a.distance - b.distance || Number(b.before) - Number(a.before));
  let needed = size;
  for (const { node } of order) {
    if (needed <= 0) break;
    const take = Math.min(spare(node), needed);
    if (take > 0) resizeNode(node, node.size - take);
    needed -= take;
  }
  siblings.splice(index, 0, { ...leaf, size });
  return true;
}

/**
 * `grid` with a new group showing `panelId` placed by `placement`, beside the
 * node named by its reference window and `referenceDepth`: inside that node's
 * row or column when it runs the placement's way, else at the near end of the
 * node when it does, else splitting the node. The new window's size comes from
 * the node beside it, every other window keeping its size. Null when the
 * reference is not docked, the placement is `within`, or there is no room.
 */
export function insertPanelIntoGrid(
  grid: DockGrid,
  placement: PanelPlacement,
  panelId: string,
  groupId: string,
): DockGrid | null {
  if (placement.direction === "within") return null;
  const next = structuredClone(grid);
  const chain = chainTo(next.root, placement.referencePanelId);
  if (!chain) return null;
  const targetIndex = Math.max(0, chain.length - 1 - (placement.referenceDepth ?? 0));
  const target = chain[targetIndex]!;
  const axis = directionAxis(placement.direction);
  const after = directionIsAfter(placement.direction);
  const requested = axis === "HORIZONTAL" ? placement.width : placement.height;
  const leaf: DockGridLeaf = { type: "leaf", data: { views: [panelId], activeView: panelId, id: groupId }, size: 0 };
  const parent = targetIndex > 0 ? (chain[targetIndex - 1] as DockGridBranch) : undefined;
  if (parent && axisAt(next, targetIndex - 1) === axis) {
    const index = parent.data.indexOf(target);
    return insertTakingSpace(parent.data, axis, index + (after ? 1 : 0), index, leaf, requested) ? next : null;
  }
  if (target.type === "branch" && axisAt(next, targetIndex) === axis) {
    const edge = after ? target.data.length - 1 : 0;
    return insertTakingSpace(target.data, axis, after ? target.data.length : 0, edge, leaf, requested) ? next : null;
  }
  // A window split the other way: it and the new window share its extent along the placement.
  if (!parent || target.type !== "leaf") return null;
  const extent = parent.size;
  const minimum = minimumExtent(leaf, axis, orthogonal(axis));
  const available = extent - minimumExtent(target, axis, orthogonal(axis));
  if (available < minimum) return null;
  const size = Math.min(Math.max(requested ?? extent / 2, minimum), available);
  const split: DockGridBranch = {
    type: "branch",
    size: target.size,
    data: after
      ? [{ ...target, size: extent - size }, { ...leaf, size }]
      : [{ ...leaf, size }, { ...target, size: extent - size }],
  };
  parent.data[parent.data.indexOf(target)] = split;
  return next;
}

/**
 * For a catalog default position (`left` of the Viewport): the levels from
 * the reference window up to the outermost split that holds it and lies in a
 * row or column running the placement's way, so the window spans that split
 * (the whole height beside a Viewport over an Output Log), as a new
 * document's layout does. 0 when no such row or column holds it.
 */
export function outermostReferenceDepth(grid: DockGrid, referencePanelId: string, direction: DockWindowDirection): number {
  const chain = chainTo(grid.root, referencePanelId);
  if (!chain || direction === "within") return 0;
  const axis = directionAxis(direction);
  for (let parent = chain.length - 2; parent >= 0; parent--) {
    if (axisAt(grid, parent) === axis) return chain.length - 1 - (parent + 1);
  }
  return 0;
}

/** A group id for `panelId` that no group of `grid` uses. */
export function unusedGroupId(grid: DockGrid, panelId: string): string {
  const used = new Set<string>();
  const visit = (node: DockGridNode) => {
    if (node.type === "leaf") used.add(node.data.id);
    else node.data.forEach(visit);
  };
  visit(grid.root);
  let id = `${panelId}-group`;
  for (let n = 2; used.has(id); n++) id = `${panelId}-group-${n}`;
  return id;
}

interface ConstrainableDock {
  groups: ReadonlyArray<DockConstrainableGroup>;
  onDidAddGroup: (listener: (group: DockConstrainableGroup) => void) => { dispose: () => void };
}
interface DockConstrainableGroup {
  api: { setConstraints: (value: { minimumWidth: number; minimumHeight: number }) => void };
}

/**
 * Holds every docked group of `api`, now and later, to the dock window
 * minimums, so no split, resize or restored layout squeezes a window below
 * them; a loaded layout that does is relaid by DockView to fit.
 */
export function keepDockWindowMinimums(api: ConstrainableDock): { dispose: () => void } {
  const apply = (group: DockConstrainableGroup) =>
    group.api.setConstraints({ minimumWidth: DOCK_WINDOW_MINIMUM_WIDTH, minimumHeight: DOCK_WINDOW_MINIMUM_HEIGHT });
  for (const group of api.groups) apply(group);
  return api.onDidAddGroup(apply);
}
