import { useEffect, useMemo, useRef, useState, type FocusEvent } from "react";

/**
 * The rows of a table edited in place, held as they are while one of its cells has focus: an edit changes the values the
 * table sorts and filters by, and the entry being typed in must neither move nor drop out from under its field. `rows`
 * apply again when focus leaves. Spread `rowsProps` on the element around the rows, and key each row by its entry.
 */
export function useHeldRows<T extends { id: string }>(rows: T[], byId: ReadonlyMap<string, T> | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<readonly string[] | null>(null);
  const shown = useMemo(() => (held ? held.flatMap<T>((id) => byId?.get(id) ?? []) : rows), [byId, held, rows]);
  // A focused row that goes away (Undo) sends no blur.
  useEffect(() => {
    if (held && !ref.current?.contains(document.activeElement)) setHeld(null);
  }, [held, shown]);
  return {
    rows: shown,
    rowsProps: {
      ref,
      onFocus: () => setHeld((current) => current ?? shown.map((row) => row.id)),
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHeld(null);
      },
    },
  };
}
