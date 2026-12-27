import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseDocumentId } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { belongsToDocument, ownsGraphRow } from "../lib/graph-diagnostics-scope";
import type { GraphCheck } from "../services/open-graph-checks";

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
  /**
   * An editor's own check of a graph document while it is edited (with `replaces`). It settles this document's list too:
   * a listed problem it no longer finds goes at once, and one it newly finds is held back as pending until a compile
   * reveals it (`revealDiagnostics`). Every graph editor publishes this way, so none shows a problem before a compile.
   */
  live?: boolean;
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
    if (!now) return [];
    // An unchanged row keeps its object, so the row the editor is focused on stays selected.
    return [sameDiagnostic(row, now) ? row : now];
  });
}

/** The rows of `found` that `listed` does not hold, by their identity; a repeated one counts each time. */
function unlistedRows(found: readonly Diagnostic[], listed: readonly Diagnostic[]): Diagnostic[] {
  const counts = new Map<string, number>();
  for (const row of listed) counts.set(rowKey(row), (counts.get(rowKey(row)) ?? 0) + 1);
  return found.filter((row) => {
    const left = counts.get(rowKey(row)) ?? 0;
    counts.set(rowKey(row), left - 1);
    return left <= 0;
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

/** What the last compile that covered a document knows of it. */
/** `unseen`: its editor has found a problem since, or its preview has not built the content yet, so a compile could. */
export type CompileCheck = { content: unknown; unseen: boolean };

type ValidationContextValue = {
  diagnostics: Diagnostic[];
  /** Any open document's list, the active one or not. */
  diagnosticsOf: (scopeKey: string) => Diagnostic[];
  setDiagnostics: (d: Diagnostic[], update?: DiagnosticsUpdate) => void;
  /**
   * A compile checked these open documents: each one's list shows what it found, with the preview build problems the
   * document's editor holds back, in place of the rows of its own graphs listed before. `asked` when the user pressed
   * Compile, which shows Compiler Results for problems it listed already too.
   */
  revealDiagnostics: (checks: readonly GraphCheck[], options?: { asked?: boolean }) => void;
  /** A document's asset was renamed or moved: its list, and every row that names it, follow. */
  moveDocument: (oldId: string, newId: string) => void;
  /** Grows each time a compile brings an open document problems its Compiler Results window should show. */
  problemArrivalsOf: (scopeKey: string) => number;
  /**
   * An editor whose preview finds problems no check does registers how to build it now. Compile waits for `buildPreview`
   * before it reveals, so those problems are among the ones held back; it gives the errors the build found.
   */
  registerPreviewBuild: (scopeKey: string, build: () => Promise<number>) => () => void;
  buildPreview: (scopeKey: string) => Promise<number>;
  /** Whether that preview waits for `buildPreview` (or Render) to build the content as it is now. */
  setPreviewStale: (scopeKey: string, stale: boolean) => void;
  /** The content of a document the last compile checked, and whether its editor has found a problem since. */
  compileCheckOf: (scopeKey: string) => CompileCheck | null;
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

const sameDiagnostic = (a: Diagnostic, b: Diagnostic) => DIAGNOSTIC_FIELDS.every((field) => a[field] === b[field]);

function sameDiagnostics(a: readonly Diagnostic[], b: readonly Diagnostic[]): boolean {
  return a.length === b.length && a.every((entry, index) => sameDiagnostic(entry, b[index]!));
}

/** One document's list. A new generation starts on every visit, so publishers from an earlier visit stop writing. */
type ScopeSlot = {
  generation: object;
  diagnostics: Diagnostic[];
  /** Everything the document's live checks found last, listed or not. */
  pending: Diagnostic[];
  /** The content the last compile that covered the document checked. */
  checked?: { content: unknown };
  /** The editor's preview has not built the content as it is now (`setPreviewStale`). */
  previewStale?: boolean;
  /** Counts the times problems not listed before joined the list by a compile, or Compile was pressed and found some. */
  arrivals: number;
};

const slotKey = (scopeKey: string | undefined) => scopeKey ?? "";
const NO_DIAGNOSTICS: Diagnostic[] = [];
const EMPTY_LIST = { diagnostics: NO_DIAGNOSTICS, pending: NO_DIAGNOSTICS, arrivals: 0 };

/**
 * Compiler Results state, one list per document (`scopeKey`, the active
 * document). A document keeps its list while another is active, so results
 * Play reported in a Scene are still there after Open visits their Class.
 * A graph's problems enter a list only through a compile: an editor's live check
 * clears what is fixed and holds back what is new.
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
    slots: new Map([[slotKey(scopeKey), { generation: {}, ...EMPTY_LIST }]]),
    focusDiagnostic: null,
  }));
  // Switch lists before rendering consumers, so an unrelated asset never shows
  // another document's rows. Setters captured on an earlier visit are ignored.
  if (state.scopeKey !== scopeKey) {
    const slots = new Map(state.slots);
    slots.set(slotKey(scopeKey), { ...EMPTY_LIST, ...state.slots.get(slotKey(scopeKey)), generation: {} });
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
      const live = update?.live ? replaces : undefined;
      const merged = live
        ? settledRows(target.diagnostics, next, live)
        : replaces
          ? [...target.diagnostics.filter((entry) => !replaces(entry)), ...next]
          : next;
      // A check without preview rows means no build has seen this content: what an older one found is not held back.
      const found = live ? [...target.pending.filter((entry) => !live(entry) && entry.source !== "preview"), ...next] : target.pending;
      const pending = sameDiagnostics(target.pending, found) ? target.pending : found;
      let slots: Map<string, ScopeSlot> | null = null;
      const listChanged = !sameDiagnostics(target.diagnostics, merged);
      if (listChanged || pending !== target.pending) {
        slots = new Map(current.slots);
        // A whole list is Play's, or a compile's; a check of the document while it is edited brings nothing forward.
        const arrivals = !replaces && unlistedRows(next, target.diagnostics).length > 0 ? target.arrivals + 1 : target.arrivals;
        slots.set(key, { ...target, diagnostics: listChanged ? merged : target.diagnostics, pending, arrivals });
      }
      if (replaces && update?.settles) {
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
  const revealDiagnostics = useCallback((checks: readonly GraphCheck[], options?: { asked?: boolean }) => {
    if (checks.length === 0) return;
    setState((current) => {
      const slots = new Map(current.slots);
      for (const { documentId, path, content, rows } of checks) {
        const target = slots.get(documentId) ?? { generation: {}, ...EMPTY_LIST };
        const owns = (row: Diagnostic) => ownsGraphRow(row, documentId, path);
        // Only the editor's preview finds its build problems, so they come from what its live check held back: those of
        // the latest build of this content, if there is one.
        const found = [...rows, ...target.pending.filter((row) => row.source === "preview")];
        const kept = settledRows(target.diagnostics, found, owns);
        const added = unlistedRows(found, kept);
        const diagnostics = [...kept, ...added];
        const arrived = added.length > 0 || (options?.asked && diagnostics.some((row) => row.source === "play" || owns(row)));
        slots.set(documentId, {
          ...target,
          diagnostics: sameDiagnostics(target.diagnostics, diagnostics) ? target.diagnostics : diagnostics,
          pending: found,
          checked: { content },
          arrivals: arrived ? target.arrivals + 1 : target.arrivals,
        });
        for (const [otherKey, other] of slots) {
          if (otherKey === documentId) continue;
          const settled = settledRows(other.diagnostics, found, owns);
          if (!sameDiagnostics(other.diagnostics, settled)) slots.set(otherKey, { ...other, diagnostics: settled });
        }
      }
      return { ...current, slots };
    });
  }, []);
  const moveDocument = useCallback((oldId: string, newId: string) => {
    const oldPath = parseDocumentId(oldId)?.path, newPath = parseDocumentId(newId)?.path;
    if (oldId === newId || !oldPath || !newPath) return;
    const moved = (rows: Diagnostic[]) => {
      if (!rows.some((row) => belongsToDocument(row, oldId, oldPath) || row.graphId.startsWith(`${oldId}:`))) return rows;
      return rows.map((row): Diagnostic => ({
        ...row,
        assetGuid: row.assetGuid === oldPath ? newPath : row.assetGuid === oldId ? newId : row.assetGuid,
        graphId: row.graphId === oldId || row.graphId.startsWith(`${oldId}:`) ? newId + row.graphId.slice(oldId.length) : row.graphId,
      }));
    };
    setState((current) => ({
      ...current,
      slots: new Map([...current.slots].map(([entry, target]) =>
        [entry === oldId ? newId : entry, { ...target, diagnostics: moved(target.diagnostics), pending: moved(target.pending) }] as const)),
    }));
  }, []);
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
  const previewBuilds = useRef(new Map<string, () => Promise<number>>());
  const registerPreviewBuild = useCallback((entry: string, build: () => Promise<number>) => {
    previewBuilds.current.set(entry, build);
    return () => {
      if (previewBuilds.current.get(entry) === build) previewBuilds.current.delete(entry);
    };
  }, []);
  const buildPreview = useCallback(async (entry: string) => (await previewBuilds.current.get(entry)?.()) ?? 0, []);
  const setPreviewStale = useCallback((entry: string, stale: boolean) => setState((current) => {
    const target = current.slots.get(entry);
    if ((target?.previewStale ?? false) === stale) return current;
    return { ...current, slots: new Map(current.slots).set(entry, { ...(target ?? { generation: {}, ...EMPTY_LIST }), previewStale: stale }) };
  }), []);
  const { slots } = state;
  const diagnosticsOf = useCallback((entry: string) => slots.get(entry)?.diagnostics ?? NO_DIAGNOSTICS, [slots]);
  const problemArrivalsOf = useCallback((entry: string) => slots.get(entry)?.arrivals ?? 0, [slots]);
  const compileCheckOf = useCallback((entry: string): CompileCheck | null => {
    const target = slots.get(entry);
    return target?.checked
      ? { content: target.checked.content, unseen: target.previewStale === true || unlistedRows(target.pending, target.diagnostics).length > 0 }
      : null;
  }, [slots]);
  const openErrors = useMemo(() => {
    const open = retainKey === undefined ? [...slots.keys()] : retainKey.split("\u0000");
    return errorsOf([key, ...open.filter((entry) => entry !== key)].map((entry) => [entry, slots.get(entry)?.diagnostics ?? NO_DIAGNOSTICS] as const));
  }, [key, retainKey, slots]);
  const value = useMemo(
    () => ({
      diagnostics,
      diagnosticsOf,
      setDiagnostics,
      revealDiagnostics,
      registerPreviewBuild,
      buildPreview,
      setPreviewStale,
      compileCheckOf,
      problemArrivalsOf,
      moveDocument,
      focusDiagnostic,
      setFocusDiagnostic,
      errorCount: diagnostics.filter((d) => d.severity === "error").length,
      openErrors,
    }),
    [buildPreview, compileCheckOf, diagnostics, diagnosticsOf, focusDiagnostic, moveDocument, openErrors, problemArrivalsOf, registerPreviewBuild, revealDiagnostics, setDiagnostics, setFocusDiagnostic, setPreviewStale],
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
