import { snapPositionToGrid } from "./graph-interaction-settings";

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

/** One cascade step between pastes that would land on each other, in flow units. */
export const PASTE_OFFSET = 40;
/** How far inside the canvas edge a paste aimed at a pointer outside it lands, in screen pixels. */
export const PASTE_EDGE_INSET_PX = 16;

/**
 * How far to move a pasted group so the box around `rects` is centred on
 * `target`, keeping the group's own layout. With Snapped Nodes (`grid` above 0)
 * the move is a whole number of grid steps, so nodes that sat on the grid stay
 * on it. An empty group does not move.
 */
export function pasteTranslation(rects: readonly Rect[], target: Point, grid?: number): Point {
  if (rects.length === 0) return { x: 0, y: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rect of rects) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  return snapPositionToGrid(
    { x: target.x - (minX + maxX) / 2, y: target.y - (minY + maxY) / 2 },
    grid,
  );
}

/**
 * Diagonal offset that keeps `positions` off `existing`: `start`, then one
 * step more each time a position would land within `PASTE_OFFSET` of an
 * existing node's position, so repeated pastes cascade instead of stacking.
 */
export function nonOverlappingOffset(
  positions: ReadonlyArray<Point>,
  existing: ReadonlyArray<{ position: Point }>,
  { start = PASTE_OFFSET, step = PASTE_OFFSET }: { start?: number; step?: number } = {},
): number {
  const overlaps = (offset: number) =>
    positions.some((position) =>
      existing.some(
        (node) =>
          Math.abs(node.position.x - (position.x + offset)) < PASTE_OFFSET &&
          Math.abs(node.position.y - (position.y + offset)) < PASTE_OFFSET,
      ),
    );
  let offset = start;
  while (overlaps(offset)) offset += step;
  return offset;
}

/** The cascade step on a `grid`: the whole grid steps nearest `PASTE_OFFSET`, at least one. */
export function pasteCascadeStep(grid?: number): number {
  if (!grid || grid <= 0) return PASTE_OFFSET;
  return Math.max(1, Math.round(PASTE_OFFSET / grid)) * grid;
}

/** `point` moved to the closest point at least `inset` inside `bounds`; the centre when `bounds` is narrower than that. */
export function clampPointToRect(
  point: Point,
  bounds: { left: number; top: number; right: number; bottom: number },
  inset = PASTE_EDGE_INSET_PX,
): Point {
  const axis = (value: number, low: number, high: number) =>
    high - low < inset * 2 ? (low + high) / 2 : Math.min(Math.max(value, low + inset), high - inset);
  return { x: axis(point.x, bounds.left, bounds.right), y: axis(point.y, bounds.top, bounds.bottom) };
}
