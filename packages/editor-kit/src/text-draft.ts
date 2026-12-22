import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from "react";
import { flushSync } from "react-dom";
import { holdDelayMs } from "./gesture-timing";
import { CONTEXT_MENU_MOVE_TOLERANCE_PX } from "./use-context-menu";

/** What ends typing while focus stays in the field: Save All (or a close), or a press elsewhere. */
export type DraftFlushCause = "save" | "press";

/** The flush of every mounted field that holds a draft, for `flushTextDrafts`. */
const mountedDrafts = new Set<(cause: DraftFlushCause) => boolean>();

/**
 * Commits every mounted field's pending draft now, as each field's own blur would, while focus stays where it is.
 * Save All, a tab close, Close Project and leaving the page run it first, so text still being typed (focus in the
 * field, as with Ctrl/Cmd+S) is part of what they save or ask about. A draft its field would refuse is left as that
 * field's blur leaves it. Returns whether any field committed an edit.
 */
export function flushTextDrafts(cause: DraftFlushCause = "save"): boolean {
  let committed = false;
  for (const flush of [...mountedDrafts]) committed = flush(cause) || committed;
  return committed;
}

const DRAFT_AREA = "data-draft-area";

/** Whether `target` belongs to the field being typed in, which has focus: the field, its `draftArea`, or a list it opened. */
function isOwnPress(target: Element): boolean {
  const field = document.activeElement;
  if (!field || field === document.body) return false;
  const list = field.getAttribute("aria-controls");
  return (field.closest(`[${DRAFT_AREA}]`) ?? field).contains(target) ||
    Boolean(list && document.getElementById(list)?.contains(target));
}

/** Whether the browser may scroll with this press: a mouse only by a scrollbar, which presses the scroll region itself. */
function mayScroll(target: Element, mouse: boolean): boolean {
  for (let element: Element | null = target; element; element = mouse ? null : element.parentElement) {
    const { touchAction, overflowX, overflowY } = getComputedStyle(element);
    if (!mouse && touchAction === "none") return false;
    if (/auto|scroll/.test(`${overflowX} ${overflowY}`)) return true;
  }
  return false;
}

/** Rendered at once, so what was pressed starts from the committed value. */
function endTyping(): void {
  flushSync(() => { flushTextDrafts("press"); });
}

/**
 * A press outside the field being typed in commits its draft before anything pressed reacts: what reacts may select
 * something else, which the field would then edit, or work on from the document. Losing focus is too late for that: a
 * mouse moves it after `pointerdown`, a finger once it has lifted, and on a canvas that cancels `touchstart` never.
 *
 * Where the browser may scroll with a finger, a scroll leaves the draft alone, as a wheel does, and a tap leaves it to
 * the focus it moves. A hold or a drag that the page makes of the touch ends typing just before the menu or the drop.
 */
function onPress(event: PointerEvent): void {
  const { target, pointerId, clientX, clientY } = event;
  if (mountedDrafts.size === 0 || !(target instanceof Element) || isOwnPress(target)) return;
  if (target.closest('[data-slot="slider-thumb"]')) {
    // The slider first measures where its thumb was grabbed, which the committed value can move.
    window.addEventListener("pointerdown", endTyping, { once: true });
    return;
  }
  const mouse = event.pointerType === "mouse";
  if (!mayScroll(target, mouse)) {
    endTyping();
    return;
  }
  if (mouse) return;
  const hold = setTimeout(endTyping, holdDelayMs());
  const onEnd = (end: PointerEvent) => {
    if (end.pointerId !== pointerId) return;
    clearTimeout(hold);
    window.removeEventListener("pointerup", onEnd, true);
    window.removeEventListener("pointercancel", onEnd, true);
    const moved = Math.hypot(end.clientX - clientX, end.clientY - clientY) > CONTEXT_MENU_MOVE_TOLERANCE_PX;
    if (moved && end.type === "pointerup") endTyping();
  };
  window.addEventListener("pointerup", onEnd, true);
  window.addEventListener("pointercancel", onEnd, true);
}

// On the window and before any component mounts, so it hears a press first: the end of the Undo step included, which
// keeps the typed edit out of the step that the press starts.
if (typeof window !== "undefined") window.addEventListener("pointerdown", onPress, true);

/**
 * A local draft of `value` that commits once, not per keystroke. `commit`
 * calls `onCommit(draft)` when the draft differs from `value` (and was not just
 * committed); a `value` that changes from outside (Undo, another editor, a
 * reload) replaces the draft, even while the user is in the field. A pending
 * draft commits on unmount, and on `flushTextDrafts`.
 */
export function useTextDraft(value: string, onCommit: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setDraft(value);
  }
  const latest = useRef({ draft, value, onCommit });
  // The draft last handed to `onCommit` while `value` has not caught up yet.
  const committed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (latest.current.value !== value) committed.current = null;
    latest.current = { draft, value, onCommit };
  });
  const commit = useCallback(() => {
    const current = latest.current;
    if (current.draft === current.value || current.draft === committed.current) return false;
    committed.current = current.draft;
    current.onCommit(current.draft);
    return true;
  }, []);
  useEffect(() => {
    mountedDrafts.add(commit);
    return () => {
      mountedDrafts.delete(commit);
      commit();
    };
  }, [commit]);
  return { draft, setDraft, commit };
}

/**
 * Adds a field that keeps its own draft until blur or Enter to what `flushTextDrafts` and a press elsewhere commit
 * while the field is mounted. `flush` does what the field's blur does to a pending draft (commit a valid one; restore
 * or keep a refused one by the field's own rule) and ends the draft, so the blur that follows adds nothing; it returns
 * whether it committed an edit. Until the field renders again a second flush does nothing, so two flushes in one turn
 * (Save All, then a tab close) commit once. Every shared field that holds a draft (`CommitTextInput`, `NumberField`,
 * `NumericDragField`, `MarginField`, `ColorField`, `InlineRenameInput`, the Inspector's text row, graph pin
 * literals) registers itself; build new fields from them. Unlike `useTextDraft`, unmounting commits nothing.
 */
export function useDraftFlush(flush: (cause: DraftFlushCause) => boolean): void {
  const latest = useRef<((cause: DraftFlushCause) => boolean) | null>(flush);
  useLayoutEffect(() => {
    latest.current = flush;
  });
  useEffect(() => {
    const run = (cause: DraftFlushCause) => {
      const current = latest.current;
      if (!current || !current(cause)) return false;
      latest.current = null;
      return true;
    };
    mountedDrafts.add(run);
    return () => {
      mountedDrafts.delete(run);
    };
  }, []);
}

/**
 * Props for the element around a `useTextDraft` editor and what belongs to it (a label row, a key bar, a problem list):
 * focus or a press that leaves the element commits, one that stays inside does not.
 */
export function draftArea(commit: () => void) {
  return {
    [DRAFT_AREA]: "",
    onBlur: (event: FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget;
      if (next instanceof Node && event.currentTarget.contains(next)) return;
      commit();
    },
  };
}
