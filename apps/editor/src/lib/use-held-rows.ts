import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from "react";

/**
 * The rows of a table edited in place, held as they are while one of its cells has focus: an edit changes the values the
 * table sorts and filters by, and the entry being typed in must neither move nor drop out from under its field. `rows`
 * apply again when focus leaves. When a press takes it, they wait for that press's click, which a browser sends only to
 * a row still there on release. Spread `rowsProps` on the element around the rows, and key each row by its entry.
 */
export function useHeldRows<T extends { id: string }>(rows: T[], byId: ReadonlyMap<string, T> | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  const [held, setHeld] = useState<readonly string[] | null>(null);
  const shown = useMemo(() => (held ? held.flatMap<T>((id) => byId?.get(id) ?? []) : rows), [byId, held, rows]);
  const releaseUnfocused = useCallback(() => {
    if (!pressing.current && !ref.current?.contains(ref.current.ownerDocument.activeElement)) setHeld(null);
  }, []);
  // A focused row that goes away (Undo) sends no blur.
  useEffect(() => {
    if (held) releaseUnfocused();
  }, [held, releaseUnfocused, shown]);
  // Mouse events, not pointer events: a press moves focus on `mousedown`, which for a finger comes after its `pointerup`.
  useEffect(() => {
    const view = held ? ref.current?.ownerDocument.defaultView : null;
    if (!view) return;
    let clicked: ReturnType<typeof setTimeout> | undefined;
    const down = () => {
      clearTimeout(clicked);
      pressing.current = true;
    };
    const up = () => {
      clicked = setTimeout(() => {
        pressing.current = false;
        releaseUnfocused();
      });
    };
    view.addEventListener("mousedown", down, true);
    view.addEventListener("mouseup", up, true);
    return () => {
      clearTimeout(clicked);
      pressing.current = false;
      view.removeEventListener("mousedown", down, true);
      view.removeEventListener("mouseup", up, true);
    };
  }, [held, releaseUnfocused]);
  return {
    rows: shown,
    rowsProps: {
      ref,
      onFocus: () => setHeld((current) => current ?? shown.map((row) => row.id)),
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!pressing.current && !event.currentTarget.contains(event.relatedTarget)) setHeld(null);
      },
    },
  };
}
