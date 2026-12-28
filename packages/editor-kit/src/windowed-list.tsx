import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useScaledHeight } from "./touch-ui";
import {
  HIDDEN_VIEWPORT_HEIGHT,
  WINDOWED_SLICE_OVERSCAN,
  windowedRowOffsets,
  windowedScrollTop,
  windowedSlice,
  windowedViewportHeight,
  type WindowedSliceInput,
} from "./windowed-slice";

/** Two-line catalog and Compiler Results rows, on every device. */
export const WINDOWED_LIST_TOUCH_ROW_HEIGHT = 44;

/** `WINDOWED_LIST_TOUCH_ROW_HEIGHT` at the current Touch Target Size. */
export function useTwoLineRowHeight(): number {
  return useScaledHeight(WINDOWED_LIST_TOUCH_ROW_HEIGHT);
}

/** 16rem — Tailwind `h-64`. Content-sized dialogs cannot grow `h-0 flex-1`. */
export const PICKER_LIST_MAX_HEIGHT_PX = 256;

/** Definite list height for SearchDialog pickers. */
export function pickerListHeightPx(itemCount: number, rowHeight = WINDOWED_LIST_TOUCH_ROW_HEIGHT): number {
  if (itemCount <= 0) return rowHeight;
  return Math.min(
    PICKER_LIST_MAX_HEIGHT_PX,
    itemCount * rowHeight,
  );
}

const VIEWPORT_SLOT = '[data-slot="scroll-area-viewport"]';

function isOverflowScroll(el: Element): boolean {
  const overflowY = getComputedStyle(el).overflowY;
  return (
    overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay"
  );
}

/** ScrollArea viewport if present; otherwise nearest overflow-y auto/scroll ancestor. */
function findWindowedListScrollParent(
  el: Element | null,
): HTMLElement | null {
  if (!el) return null;
  const viewport = el.closest(VIEWPORT_SLOT);
  if (viewport instanceof HTMLElement) return viewport;
  let current: Element | null = el.parentElement;
  while (current) {
    if (isOverflowScroll(current) && current instanceof HTMLElement) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/** How far `list` starts below the top of `viewport`'s content: what the scroll region shows above it. 0 before layout. */
function listOffset(list: HTMLElement | null, viewport: HTMLElement): number {
  const bounds = list?.getBoundingClientRect();
  if (!bounds || bounds.height === 0) return 0;
  return bounds.top - viewport.getBoundingClientRect().top + viewport.scrollTop;
}

export type WindowedListProps = {
  itemCount: number;
  /** One height for every row, or a per-row height (e.g. compact group headers). */
  rowHeight: number | ((index: number) => number);
  /** Keep a keyboard target mounted and reveal it without moving DOM focus. */
  activeIndex?: number;
  children: (index: number) => ReactNode;
};

export function WindowedList({
  itemCount,
  rowHeight,
  activeIndex = -1,
  children,
}: WindowedListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const fixedRowHeight = typeof rowHeight === "number" ? rowHeight : 0;
  // A stable per-row height function keeps the offsets across scroll renders.
  const rowOffsets = useMemo(
    () =>
      typeof rowHeight === "function"
        ? windowedRowOffsets(itemCount, rowHeight)
        : undefined,
    [itemCount, rowHeight],
  );
  const rowTop = (index: number) =>
    rowOffsets ? rowOffsets[index]! : index * fixedRowHeight;
  const rowSize = (index: number) =>
    rowOffsets ? rowOffsets[index + 1]! - rowOffsets[index]! : fixedRowHeight;
  const totalHeight = rowOffsets ? rowOffsets[itemCount]! : itemCount * fixedRowHeight;
  // `null` until measured: the first render windows by a typical height rather
  // than mounting every row (a remount per search query would otherwise do so).
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  // From the list's own top, so other content may come before it in the scroll region.
  const [scrollTop, setScrollTop] = useState(0);
  const sliceInput: Omit<WindowedSliceInput, "scrollTop"> = {
    itemCount,
    rowHeight: fixedRowHeight,
    viewportHeight: viewportHeight ?? HIDDEN_VIEWPORT_HEIGHT,
    overscan: WINDOWED_SLICE_OVERSCAN,
    rowOffsets,
  };
  // The scroll listener outlives renders; it windows by the latest rows and height.
  const sliceInputRef = useRef(sliceInput);
  useLayoutEffect(() => {
    sliceInputRef.current = sliceInput;
  });

  useLayoutEffect(() => {
    const viewport = findWindowedListScrollParent(listRef.current);
    if (!(viewport instanceof HTMLElement)) {
      setViewportHeight(0);
      return;
    }
    const read = () => {
      setViewportHeight((previous) =>
        windowedViewportHeight(viewport, previous ?? 0),
      );
      setScrollTop(viewport.scrollTop - listOffset(listRef.current, viewport));
    };
    read();
    // Commits only when the scroll changes the mounted rows.
    const onScroll = () => {
      const next = viewport.scrollTop - listOffset(listRef.current, viewport);
      setScrollTop((previous) => windowedScrollTop(previous, next, sliceInputRef.current));
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(viewport);
    // Content above the list that grows or shrinks moves it without a scroll.
    const contentObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onScroll);
    if (viewport.firstElementChild) contentObserver?.observe(viewport.firstElementChild);
    return () => {
      viewport.removeEventListener("scroll", onScroll);
      observer?.disconnect();
      contentObserver?.disconnect();
    };
  }, [itemCount]);

  useLayoutEffect(() => {
    if (activeIndex < 0 || activeIndex >= itemCount) return;
    const viewport = findWindowedListScrollParent(listRef.current);
    if (!viewport || viewport.clientHeight === 0) return;
    const listTop = listOffset(listRef.current, viewport);
    const top = listTop + rowTop(activeIndex);
    const bottom = top + rowSize(activeIndex);
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (bottom > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = bottom - viewport.clientHeight;
    setScrollTop(viewport.scrollTop - listTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- row geometry derives from rowHeight.
  }, [activeIndex, itemCount, rowHeight]);

  const { firstIndex, lastIndex } = windowedSlice({ ...sliceInput, scrollTop });

  const rows: number[] = [];
  for (let index = firstIndex; index < lastIndex; index++) {
    rows.push(index);
  }
  if (
    activeIndex >= 0 &&
    activeIndex < itemCount &&
    !rows.includes(activeIndex)
  ) {
    rows.push(activeIndex);
    rows.sort((a, b) => a - b);
  }

  return (
    <div
      ref={listRef}
      className="relative"
      style={{ height: totalHeight }}
    >
      {rows.map((index) => (
        <div
          key={index}
          className="absolute right-0 left-0 overflow-hidden touch-pan-y"
          style={{ top: rowTop(index), height: rowSize(index) }}
        >
          {children(index)}
        </div>
      ))}
    </div>
  );
}
