import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from "react";

/** Marks a tile's focusable element with its key in the grid's list. */
const KEY = "data-grid-key";
const TILE = `[${KEY}]`;
/** A tile far off is mounted a few frames after its place scrolled into view. */
const MOUNT_FRAMES = 30;

interface Tile {
  element: HTMLElement;
  rect: DOMRect;
}

/** The tile in the next or previous row nearest the current one's column, by where the mounted tiles sit. */
function acrossRows(tiles: Tile[], from: DOMRect, down: boolean): HTMLElement | null {
  const beyond = tiles.filter(({ rect }) => (down ? rect.top >= from.bottom - 1 : rect.bottom <= from.top + 1));
  if (beyond.length === 0) return null;
  const top = down ? Math.min(...beyond.map(({ rect }) => rect.top)) : Math.max(...beyond.map(({ rect }) => rect.top));
  const row = beyond.filter(({ rect }) => Math.abs(rect.top - top) < 1);
  return row.reduce((best, tile) => (Math.abs(tile.rect.left - from.left) < Math.abs(best.rect.left - from.left) ? tile : best)).element;
}

/**
 * One Tab stop for a windowed grid of tiles: arrow keys, Home and End move the focus from tile to tile, scrolling a
 * tile that is not mounted into being. `keys` lists every tile in order and `mounted` the ones on screen now, whose
 * stop is the tile last focused, else the first `preferred` one (a selected tile), else the first. Each tile's
 * focusable element carries `data-grid-key` and takes `tabIndex` 0 when its key is `stop`, else -1.
 */
export function useGridTabStop(
  scrollerRef: RefObject<HTMLElement | null>,
  keys: readonly string[],
  mounted: readonly string[],
  preferred: (key: string) => boolean,
) {
  const [active, setActive] = useState<string | null>(null);
  const stop = active !== null && mounted.includes(active) ? active : mounted.find(preferred) ?? mounted[0] ?? null;
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const focusKey = useCallback((key: string) => {
    cancelAnimationFrame(frame.current);
    let left = MOUNT_FRAMES;
    const attempt = () => {
      const tile = scrollerRef.current?.querySelector<HTMLElement>(`[${KEY}=${JSON.stringify(key)}]`);
      if (tile) tile.focus();
      else if (left-- > 0) frame.current = requestAnimationFrame(attempt);
    };
    attempt();
  }, [scrollerRef]);

  const onFocus = useCallback((event: FocusEvent) => {
    const key = event.target instanceof Element ? event.target.closest(TILE)?.getAttribute(KEY) : null;
    if (key != null) setActive(key);
  }, []);

  /** Handles a grid key pressed on a tile, or on the grid itself, which holds the focus after a rename. */
  const onKeyDown = (event: KeyboardEvent): void => {
    const scroller = scrollerRef.current;
    if (!scroller || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const onGrid = event.target === scroller;
    if (!onGrid && !(event.target instanceof Element && event.target.matches(TILE))) return;
    const current = onGrid ? stop : (event.target as Element).getAttribute(KEY);
    if (current === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (onGrid && event.key.startsWith("Arrow")) {
      focusKey(current);
    } else if (event.key === "Home" || event.key === "End") {
      scroller.scrollTop = event.key === "Home" ? 0 : scroller.scrollHeight;
      const key = event.key === "Home" ? keys[0] : keys.at(-1);
      if (key !== undefined) focusKey(key);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const key = keys[keys.indexOf(current) + (event.key === "ArrowLeft" ? -1 : 1)];
      if (key !== undefined) focusKey(key);
    } else {
      const tiles = [...scroller.querySelectorAll<HTMLElement>(TILE)].map((element) => ({ element, rect: element.getBoundingClientRect() }));
      const from = tiles.find(({ element }) => element.getAttribute(KEY) === current)?.rect;
      if (from) acrossRows(tiles, from, event.key === "ArrowDown")?.focus();
    }
  };
  return { stop, onFocus, onKeyDown };
}
