import {
  WINDOWED_SLICE_OVERSCAN,
  windowedSlice,
} from "@haptic/editor-kit";

/** The narrowest tile: a row takes as many as fit and widens them to its width, as `repeat(auto-fill,minmax(9rem,1fr))` does. */
export const CONTENT_BROWSER_TILE_WIDTH_PX = 144;
/** A 116px picture plus a 52px title/type panel; statuses overlay the picture. */
export const CONTENT_BROWSER_TILE_HEIGHT_PX = 168;
/** Matches `gap-2`. */
export const CONTENT_BROWSER_GRID_GAP_PX = 8;
/** Matches `p-3`. */
export const CONTENT_BROWSER_GRID_PAD_PX = 12;

export type WindowedGridSliceInput = {
  itemCount: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollTop: number;
  overscan?: number;
};

export type WindowedGridSlice = {
  firstIndex: number;
  lastIndex: number;
  columnCount: number;
};

export function contentBrowserColumnCount(viewportWidth: number): number {
  const inner =
    viewportWidth -
    CONTENT_BROWSER_GRID_PAD_PX * 2 +
    CONTENT_BROWSER_GRID_GAP_PX;
  const stride = CONTENT_BROWSER_TILE_WIDTH_PX + CONTENT_BROWSER_GRID_GAP_PX;
  return Math.max(1, Math.floor(inner / stride));
}

function windowedGridSlice({
  itemCount,
  viewportWidth,
  viewportHeight,
  scrollTop,
  overscan = WINDOWED_SLICE_OVERSCAN,
}: WindowedGridSliceInput): WindowedGridSlice {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return { firstIndex: 0, lastIndex: itemCount, columnCount: 1 };
  }
  const columnCount = contentBrowserColumnCount(viewportWidth);
  const rowCount = Math.ceil(itemCount / columnCount);
  const { firstIndex: firstRow, lastIndex: lastRow } = windowedSlice({
    itemCount: rowCount,
    rowHeight: CONTENT_BROWSER_TILE_HEIGHT_PX + CONTENT_BROWSER_GRID_GAP_PX,
    scrollTop,
    viewportHeight,
    overscan,
  });
  return {
    firstIndex: firstRow * columnCount,
    lastIndex: Math.min(itemCount, lastRow * columnCount),
    columnCount,
  };
}

/**
 * The grid window for an unbounded item count. It changes only when the first
 * or last mounted row or the column count changes, so a scroll handler can keep
 * it as state and skip updates between row boundaries. Clamp with
 * `clampGridSlice` for a concrete item count.
 */
export function unboundedGridWindow(
  input: Omit<WindowedGridSliceInput, "itemCount">,
): WindowedGridSlice {
  return windowedGridSlice({ ...input, itemCount: Number.POSITIVE_INFINITY });
}

/** Same result as `windowedGridSlice` with the window's inputs and `itemCount`. */
export function clampGridSlice(
  gridWindow: WindowedGridSlice,
  itemCount: number,
): WindowedGridSlice {
  return {
    firstIndex: gridWindow.firstIndex,
    lastIndex: Math.min(itemCount, gridWindow.lastIndex),
    columnCount: gridWindow.columnCount,
  };
}

export function sameGridSlice(
  left: WindowedGridSlice,
  right: WindowedGridSlice,
): boolean {
  return (
    left.firstIndex === right.firstIndex &&
    left.lastIndex === right.lastIndex &&
    left.columnCount === right.columnCount
  );
}

export function contentBrowserGridHeight(
  itemCount: number,
  columnCount: number,
): number {
  const rows = Math.ceil(itemCount / Math.max(1, columnCount));
  if (rows === 0) return 0;
  return (
    CONTENT_BROWSER_GRID_PAD_PX * 2 +
    rows * CONTENT_BROWSER_TILE_HEIGHT_PX +
    (rows - 1) * CONTENT_BROWSER_GRID_GAP_PX
  );
}

/** Scrolls the grid just far enough to show the tile at `index`, which may be too far away to be mounted. */
export function scrollContentBrowserTileIntoView(scroller: HTMLElement, index: number): void {
  const row = Math.floor(index / contentBrowserColumnCount(scroller.clientWidth));
  const top = CONTENT_BROWSER_GRID_PAD_PX + row * (CONTENT_BROWSER_TILE_HEIGHT_PX + CONTENT_BROWSER_GRID_GAP_PX);
  const bottom = top + CONTENT_BROWSER_TILE_HEIGHT_PX;
  if (top < scroller.scrollTop) scroller.scrollTop = top - CONTENT_BROWSER_GRID_PAD_PX;
  else if (bottom > scroller.scrollTop + scroller.clientHeight) {
    scroller.scrollTop = bottom + CONTENT_BROWSER_GRID_PAD_PX - scroller.clientHeight;
  }
}

export function contentBrowserTileStyle(
  index: number,
  columnCount: number,
): {
  position: "absolute";
  left: string;
  top: number;
  width: string;
  height: number;
} {
  const columns = Math.max(1, columnCount);
  const col = index % columns;
  const row = Math.floor(index / columns);
  const width = `(100% - ${CONTENT_BROWSER_GRID_PAD_PX * 2 + (columns - 1) * CONTENT_BROWSER_GRID_GAP_PX}px) / ${columns}`;
  return {
    position: "absolute",
    left: `calc(${CONTENT_BROWSER_GRID_PAD_PX + col * CONTENT_BROWSER_GRID_GAP_PX}px + ${col} * ${width})`,
    top:
      CONTENT_BROWSER_GRID_PAD_PX +
      row * (CONTENT_BROWSER_TILE_HEIGHT_PX + CONTENT_BROWSER_GRID_GAP_PX),
    width: `calc(${width})`,
    height: CONTENT_BROWSER_TILE_HEIGHT_PX,
  };
}
