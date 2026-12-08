import { useCallback, useLayoutEffect, useRef } from "react";

/** Keys one ScrollMemory keeps before it forgets the least recently used. */
export const SCROLL_MEMORY_LIMIT = 200;
/** Scopes the session registry keeps before it forgets the least recently used. */
const SESSION_SCOPE_LIMIT = 100;
/**
 * How long after a view change (or after the scroller is shown again) a restore keeps waiting for content tall
 * enough to reach the saved offset. Afterwards content growth never moves the scroll.
 */
const RESTORE_WINDOW_MS = 2000;
/** Input that means the person is scrolling: a pending restore gives way to it. */
const USER_SCROLL_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Saved scroll offsets by view key, in memory only, keeping the most recently used `limit` keys. */
export class ScrollMemory {
  private readonly offsets = new Map<string, number>();
  private readonly limit: number;

  constructor(limit = SCROLL_MEMORY_LIMIT) {
    this.limit = limit;
  }

  get(key: string): number | undefined {
    const top = this.offsets.get(key);
    if (top !== undefined) this.touch(key, top);
    return top;
  }

  set(key: string, top: number): void {
    this.touch(key, top);
    while (this.offsets.size > this.limit) {
      const oldest = this.offsets.keys().next().value as string;
      this.offsets.delete(oldest);
    }
  }

  private touch(key: string, top: number): void {
    this.offsets.delete(key);
    this.offsets.set(key, top);
  }
}

const sessionMemories = new Map<string, ScrollMemory>();

/**
 * The editor session's ScrollMemory for one scope (a panel of one document tab). It outlives the panel, so a tab that
 * unmounts and mounts again finds its offsets; nothing is saved to disk.
 */
export function sessionScrollMemory(scope: string): ScrollMemory {
  let memory = sessionMemories.get(scope);
  if (memory) sessionMemories.delete(scope);
  else memory = new ScrollMemory();
  sessionMemories.set(scope, memory);
  while (sessionMemories.size > SESSION_SCOPE_LIMIT) {
    sessionMemories.delete(sessionMemories.keys().next().value as string);
  }
  return memory;
}

/** A scroller's memory and the key of the view it shows now; a `null` key leaves the scroll alone. */
export interface ScrollMemoryBinding {
  memory: ScrollMemory;
  key: string | null;
}

interface ScrollMemoryState {
  element: HTMLElement | null;
  /** The element, memory and key the last restore was for. */
  boundElement: HTMLElement | null;
  memory: ScrollMemory | null;
  key: string | null;
  /** The offset a restore still waits to reach, or null when none is pending. */
  target: number | null;
  /** When the pending restore gives up; set at its first attempt on a shown scroller. */
  deadline: number | null;
  shown: boolean;
}

/**
 * Remembers a scroller's offset per view key. Returns a ref for the scrolling element. Scrolling records the offset
 * under the current key; when the key changes, the incoming view's saved offset (0 when never seen) is applied in a
 * layout effect, so the new content never paints at the old offset. Content that lays out late (async rows, sections
 * expanding after mount) gets the offset once it is tall enough, until the person scrolls or the restore window ends.
 * A scroller hidden and shown again (a background tab, the phone Window picker) gets its view's offset back. A
 * re-render with the same key never moves the scroll.
 */
export function useScrollMemory(
  memory: ScrollMemory | null,
  key: string | null,
): (element: HTMLElement | null) => () => void {
  const stateRef = useRef<ScrollMemoryState>({
    element: null,
    boundElement: null,
    memory: null,
    key: null,
    target: null,
    deadline: null,
    shown: false,
  });

  const ref = useCallback((element: HTMLElement | null) => {
    const state = stateRef.current;
    state.element = element;
    if (!element) return () => {};
    state.shown = element.clientHeight > 0;
    const onScroll = () => {
      // A hidden scroller reads 0, and a pending restore's clamped steps are not the person's offset.
      if (element.clientHeight === 0) return;
      if (state.target !== null) {
        if (state.deadline === null || performance.now() <= state.deadline) return;
        state.target = null;
      }
      if (state.memory && state.key !== null) state.memory.set(state.key, element.scrollTop);
    };
    const onUserScroll = () => {
      state.target = null;
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    for (const type of USER_SCROLL_EVENTS) element.addEventListener(type, onUserScroll, { passive: true });
    const resize = new ResizeObserver(() => {
      const shown = element.clientHeight > 0;
      if (shown && !state.shown && state.memory && state.key !== null) {
        state.target = state.memory.get(state.key) ?? 0;
        state.deadline = null;
      }
      state.shown = shown;
      applyPendingScroll(state);
    });
    const observeChildren = () => {
      for (const child of Array.from(element.children)) resize.observe(child);
    };
    resize.observe(element);
    observeChildren();
    const children = new MutationObserver(observeChildren);
    children.observe(element, { childList: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      for (const type of USER_SCROLL_EVENTS) element.removeEventListener(type, onUserScroll);
      resize.disconnect();
      children.disconnect();
      if (state.element === element) state.element = null;
    };
  }, []);

  useLayoutEffect(() => {
    const state = stateRef.current;
    if (state.memory === memory && state.key === key && state.boundElement === state.element) return;
    state.memory = memory;
    state.key = key;
    state.boundElement = state.element;
    state.target = memory && key !== null ? (memory.get(key) ?? 0) : null;
    state.deadline = null;
    applyPendingScroll(state);
  });

  return ref;
}

/** Moves the scroller toward the pending offset, clamped to its range; done once the offset is reachable. */
function applyPendingScroll(state: ScrollMemoryState): void {
  const element = state.element;
  if (!element || state.target === null || element.clientHeight === 0) return;
  const now = performance.now();
  state.deadline ??= now + RESTORE_WINDOW_MS;
  if (now > state.deadline) {
    state.target = null;
    return;
  }
  const max = Math.max(0, element.scrollHeight - element.clientHeight);
  const top = Math.min(state.target, max);
  if (Math.abs(element.scrollTop - top) >= 1) element.scrollTop = top;
  if (state.target <= max) state.target = null;
}
