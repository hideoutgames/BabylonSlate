import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Diagnostic } from "@haptic/scripting";

/**
 * How a publisher's rows join the list. Without `replaces` they replace the
 * whole list (Play, Compile); with it they replace only the rows it matches,
 * so a document's live checks leave the rows Play or Compile reported for
 * other assets in place.
 */
export type DiagnosticsUpdate = {
  replaces?: (diagnostic: Diagnostic) => boolean;
  /**
   * A live check, which finds everything `replaces` matches: a row of those that another document's list holds (Play's
   * and Compile's list the rows of every asset they read) and this publish no longer reports leaves that list too, so
   * fixing a problem in its Class clears it from the Scene's Play results. One still reported is shown there as it is
   * now; one newly reported is not added.
   */
  settles?: boolean;
};

/**
 * A row's identity in any list, as Play and the live checks both report it: its place, or its message where it names
 * none. Not its line, which an edit above moves.
 */
const rowKey = (row: Diagnostic) => {
  const place = [row.nodeId ?? row.memberId, row.pinId, row.actorId, row.componentId];
  return [row.assetGuid, row.graphId, row.code, ...place, place.some(Boolean) ? "" : row.message].join("\u0000");
};

/** `listed` with the rows a live check covers (`checked`) as `live` reports them now, without those it no longer does. */
function settledRows(listed: readonly Diagnostic[], live: readonly Diagnostic[], checked: (row: Diagnostic) => boolean): Diagnostic[] {
  const current = new Map<string, Diagnostic[]>();
  for (const row of live) current.set(rowKey(row), [...(current.get(rowKey(row)) ?? []), row]);
  return listed.flatMap((row) => {
    if (!checked(row)) return [row];
    const now = current.get(rowKey(row))?.shift();
    return now ? [now] : [];
  });
}

/** An error, and the document whose list holds it. */
export type OpenError = { diagnostic: Diagnostic; scopeKey: string };

/** The errors of these lists, each once. Rows one list repeats under one key (two errors of a node) stay separate. */
function errorsOf(lists: Iterable<readonly [scopeKey: string, diagnostics: readonly Diagnostic[]]>): OpenError[] {
  const listed = new Map<string, number>();
  const errors: OpenError[] = [];
  for (const [scopeKey, diagnostics] of lists) {
    const here = new Map<string, number>();
    for (const diagnostic of diagnostics) {
      if (diagnostic.severity !== "error") continue;
      const key = rowKey(diagnostic);
      const count = (here.get(key) ?? 0) + 1;
      here.set(key, count);
      if (count <= (listed.get(key) ?? 0)) continue;
      listed.set(key, count);
      errors.push({ diagnostic, scopeKey });
    }
  }
  return errors;
}

type ValidationContextValue = {
  diagnostics: Diagnostic[];
  setDiagnostics: (d: Diagnostic[], update?: DiagnosticsUpdate) => void;
  focusDiagnostic: Diagnostic | null;
  /** A destination preserves explicit navigation across the next document switch. */
  setFocusDiagnostic: (d: Diagnostic | null, destinationScopeKey?: string) => void;
  /** The active document's own errors. */
  errorCount: number;
  /** The errors of every open document, each once: the active document's first, then in tab order. */
  openErrors: OpenError[];
};

const ValidationContext = createContext<ValidationContextValue | null>(null);

/** Every Diagnostic field; the Record type fails to compile when one is added. */
const DIAGNOSTIC_FIELDS = Object.keys({
  severity: true,
  code: true,
  message: true,
  assetGuid: true,
  graphId: true,
  nodeId: true,
  pinId: true,
  relatedNodeId: true,
  bodyLine: true,
  bodyColumn: true,
  bodyLength: true,
  actorId: true,
  componentId: true,
  source: true,
  memberId: true,
} satisfies Record<keyof Diagnostic, true>) as (keyof Diagnostic)[];

function sameDiagnostics(a: readonly Diagnostic[], b: readonly Diagnostic[]): boolean {
  return (
    a.length === b.length &&
    a.every((entry, index) =>
      DIAGNOSTIC_FIELDS.every((field) => entry[field] === b[index]![field]),
    )
  );
}

/** One document's list. A new generation starts on every visit, so publishers from an earlier visit stop writing. */
type ScopeSlot = { generation: object; diagnostics: Diagnostic[] };

const slotKey = (scopeKey: string | undefined) => scopeKey ?? "";
const NO_DIAGNOSTICS: Diagnostic[] = [];

/**
 * Compiler Results state, one list per document (`scopeKey`, the active
 * document). A document keeps its list while another is active, so results
 * Play reported in a Scene are still there after Open visits their Class.
 * `retainScopeKeys` (the open documents) drops the lists of closed ones.
 */
export function ValidationProvider({
  children,
  scopeKey,
  retainScopeKeys,
}: {
  children: ReactNode;
  scopeKey?: string;
  retainScopeKeys?: readonly string[];
}) {
  const [state, setState] = useState<{
    scopeKey?: string;
    slots: ReadonlyMap<string, ScopeSlot>;
    focusDiagnostic: Diagnostic | null;
    focusScopeKey?: string;
  }>(() => ({
    scopeKey,
    slots: new Map([[slotKey(scopeKey), { generation: {}, diagnostics: [] }]]),
    focusDiagnostic: null,
  }));
  // Switch lists before rendering consumers, so an unrelated asset never shows
  // another document's rows. Setters captured on an earlier visit are ignored.
  if (state.scopeKey !== scopeKey) {
    const slots = new Map(state.slots);
    slots.set(slotKey(scopeKey), {
      generation: {},
      diagnostics: state.slots.get(slotKey(scopeKey))?.diagnostics ?? [],
    });
    const focusDiagnostic = state.focusScopeKey === scopeKey ? state.focusDiagnostic : null;
    setState({ scopeKey, slots, focusDiagnostic, focusScopeKey: scopeKey });
  }
  const key = slotKey(scopeKey);
  const slot = state.slots.get(key);
  const generation = slot?.generation;
  const diagnostics = slot?.diagnostics ?? NO_DIAGNOSTICS;
  const focusDiagnostic = state.focusScopeKey === scopeKey ? state.focusDiagnostic : null;
  const setDiagnostics = useCallback((next: Diagnostic[], update?: DiagnosticsUpdate) => {
    setState((current) => {
      const target = current.slots.get(key);
      if (!target || target.generation !== generation) return current;
      const replaces = update?.replaces;
      const merged = replaces
        ? [...target.diagnostics.filter((entry) => !replaces(entry)), ...next]
        : next;
      let slots: Map<string, ScopeSlot> | null = null;
      if (!sameDiagnostics(target.diagnostics, merged)) {
        slots = new Map(current.slots);
        slots.set(key, { ...target, diagnostics: merged });
      }
      if (replaces && update.settles) {
        for (const [otherKey, other] of current.slots) {
          if (otherKey === key) continue;
          const settled = settledRows(other.diagnostics, next, replaces);
          if (sameDiagnostics(other.diagnostics, settled)) continue;
          slots ??= new Map(current.slots);
          slots.set(otherKey, { ...other, diagnostics: settled });
        }
      }
      return slots ? { ...current, slots } : current;
    });
  }, [generation, key]);
  const setFocusDiagnostic = useCallback((next: Diagnostic | null, destinationScopeKey?: string) => {
    setState((current) => {
      // Only the active document's current visit moves the focus.
      if (current.scopeKey !== scopeKey || current.slots.get(key)?.generation !== generation) return current;
      const focusScopeKey = destinationScopeKey ?? current.scopeKey;
      if (current.focusDiagnostic === next && current.focusScopeKey === focusScopeKey) return current;
      return { ...current, focusDiagnostic: next, focusScopeKey };
    });
  }, [generation, key, scopeKey]);
  // Closed documents' lists go; the active one stays even before its tab is listed.
  const retainKey = retainScopeKeys?.join("\u0000");
  useEffect(() => {
    if (retainKey === undefined) return;
    const keep = new Set(retainKey.split("\u0000"));
    setState((current) => {
      const active = slotKey(current.scopeKey);
      const stale = [...current.slots.keys()].filter((entry) => entry !== active && !keep.has(entry));
      if (stale.length === 0) return current;
      const slots = new Map(current.slots);
      for (const entry of stale) slots.delete(entry);
      return { ...current, slots };
    });
  }, [retainKey]);
  const { slots } = state;
  const openErrors = useMemo(() => {
    const open = retainKey === undefined ? [...slots.keys()] : retainKey.split("\u0000");
    return errorsOf([key, ...open.filter((entry) => entry !== key)].map((entry) => [entry, slots.get(entry)?.diagnostics ?? NO_DIAGNOSTICS] as const));
  }, [key, retainKey, slots]);
  const value = useMemo(
    () => ({
      diagnostics,
      setDiagnostics,
      focusDiagnostic,
      setFocusDiagnostic,
      errorCount: diagnostics.filter((d) => d.severity === "error").length,
      openErrors,
    }),
    [diagnostics, focusDiagnostic, openErrors, setDiagnostics, setFocusDiagnostic],
  );
  return <ValidationContext.Provider value={value}>{children}</ValidationContext.Provider>;
}

/** The Compiler Results state, or null outside a ValidationProvider. */
// eslint-disable-next-line react-refresh/only-export-components -- context module hook, like useValidation
export function useOptionalValidation(): ValidationContextValue | null {
  return useContext(ValidationContext);
}

export function useValidation(): ValidationContextValue {
  const ctx = useContext(ValidationContext);
  if (!ctx) {
    throw new Error("useValidation requires ValidationProvider");
  }
  return ctx;
}
