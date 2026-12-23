import type { GraphSessionViewport } from "./graph-viewport";

/** Clear space kept around what is selected when a smaller graph pans it back into view, in pixels. */
export const SELECTION_VIEW_MARGIN = 24;

type Size = { width: number; height: number };
type Box = Size & { x: number; y: number };

/** Along one axis: enough to show the end again, never so far that the start leaves the view. */
function panAlong(start: number, end: number, view: number): number {
  return end <= view ? 0 : Math.max(0, Math.min(end + SELECTION_VIEW_MARGIN - view, start - SELECTION_VIEW_MARGIN));
}

/**
 * How far, in pixels, a graph that went from `before` to a smaller `after` pans so that what is selected (`boxes`, in
 * flow units) still shows. A selection that was out of view stays there, and one that still shows moves nothing.
 */
export function panForSmallerView(
  boxes: readonly Box[],
  { x, y, zoom }: GraphSessionViewport,
  before: Size,
  after: Size,
): { x: number; y: number } {
  const seen = boxes
    .map((box) => ({ left: x + box.x * zoom, top: y + box.y * zoom, right: x + (box.x + box.width) * zoom, bottom: y + (box.y + box.height) * zoom }))
    .filter((box) => box.right > 0 && box.bottom > 0 && box.left < before.width && box.top < before.height);
  if (seen.length === 0) return { x: 0, y: 0 };
  const left = Math.min(...seen.map((box) => box.left)), right = Math.max(...seen.map((box) => box.right));
  const top = Math.min(...seen.map((box) => box.top)), bottom = Math.max(...seen.map((box) => box.bottom));
  return {
    x: after.width < before.width ? panAlong(left, right, after.width) : 0,
    y: after.height < before.height ? panAlong(top, bottom, after.height) : 0,
  };
}
