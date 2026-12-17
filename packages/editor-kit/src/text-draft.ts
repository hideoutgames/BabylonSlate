import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from "react";

/** The flush of every mounted field that holds a draft, for `flushTextDrafts`. */
const mountedDrafts = new Set<() => boolean>();

/**
 * Commits every mounted field's pending draft now, as each field's own blur would, while focus stays where it is.
 * Save All, a tab close, Close Project and leaving the page run it first, so text still being typed (focus in the
 * field, as with Ctrl/Cmd+S) is part of what they save or ask about. A draft its field would refuse is left as that
 * field's blur leaves it. Returns whether any field committed an edit.
 */
export function flushTextDrafts(): boolean {
  let committed = false;
  for (const flush of [...mountedDrafts]) committed = flush() || committed;
  return committed;
}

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
 * Adds a field that keeps its own draft until blur or Enter to what `flushTextDrafts` commits while the field is
 * mounted. `flush` does what the field's blur does to a pending draft (commit a valid one; restore or keep a refused
 * one by the field's own rule) and ends the draft, so the blur that follows adds nothing; it returns whether it
 * committed an edit. Until the field renders again a second flush does nothing, so two flushes in one turn (Save All,
 * then a tab close) commit once. Every shared field that holds a draft (`CommitTextInput`, `NumberField`,
 * `NumericDragField`, `MarginField`, `ColorField`, `InlineRenameInput`, the Inspector's text row, graph pin
 * literals) registers itself; build new fields from them. Unlike `useTextDraft`, unmounting commits nothing.
 */
export function useDraftFlush(flush: () => boolean): void {
  const latest = useRef<(() => boolean) | null>(flush);
  useLayoutEffect(() => {
    latest.current = flush;
  });
  useEffect(() => {
    const run = () => {
      const current = latest.current;
      if (!current || !current()) return false;
      latest.current = null;
      return true;
    };
    mountedDrafts.add(run);
    return () => {
      mountedDrafts.delete(run);
    };
  }, []);
}

/** A blur handler that ignores focus moving within the element (completion lists, tooltips). */
export function commitOnFocusLeave(commit: () => void) {
  return (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    commit();
  };
}
