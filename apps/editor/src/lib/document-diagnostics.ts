import { useEffect, useMemo } from "react";
import type { Diagnostic } from "@haptic/scripting";
import { useActiveDocumentId, useDocumentActions } from "../context/document-context";
import { useOptionalValidation } from "../context/validation-context";
import type { DrawerResults } from "../shell/results-drawer";
import { primaryDockPanel, type DockviewDocumentKind } from "../shell/window-catalog";
import { assetGraphDiagnostics, type AssetGraphRow } from "./asset-graph-rows";
import { ownsGraphRow } from "./graph-diagnostics-scope";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

/**
 * Publishes an open Code document's live problems into its Compiler Results list while its tab is the active document,
 * replacing only its own rows (its asset's, or its document's, but never the Project Files rows about its files, which
 * the Compiler Results panel keeps, nor those only Play finds). A tab stays mounted behind other tabs, so publishing
 * while hidden, or replacing the whole list, would overwrite the rows the active document's graph published. A problem
 * it no longer finds leaves the lists Play reported it into, too, so a check that cannot tell yet, or stopped early, must
 * say so.
 */
export function usePublishDocumentDiagnostics(options: {
  active: boolean;
  documentId: string;
  path: string;
  /** Null while what the check reads still loads: nothing is published. */
  diagnostics: readonly Diagnostic[] | null;
  /** The check stopped at a problem that hides others (a source that does not parse): other lists keep their rows. */
  partial?: boolean;
}): void {
  const setDiagnostics = useOptionalValidation()?.setDiagnostics;
  const { active, documentId, path, diagnostics, partial = false } = options;
  useEffect(() => {
    if (!active || !diagnostics) return;
    setDiagnostics?.([...diagnostics], {
      replaces: (entry) => !entry.source && entry.graphId !== PROJECT_FILES_GRAPH_ID && (entry.assetGuid === path || entry.graphId === documentId),
      settles: !partial,
    });
  }, [active, diagnostics, documentId, partial, path, setDiagnostics]);
}

/** A listed row as an asset graph's canvas and Compiler Results window show it. */
export type ShownGraphRow = Diagnostic & { line?: number };

const withLines = (rows: readonly Diagnostic[]): ShownGraphRow[] => rows.map((row) => ({ ...row, line: row.bodyLine }));

/** What `useResultsDrawer` follows of a document's list, so new problems open its Compiler Results window. */
export function useDrawerResults(documentId: string | undefined): DrawerResults {
  const arrivals = useOptionalValidation()?.problemArrivalsOf(documentId ?? "");
  return { documentId, arrivals };
}

/** Rows a compile has shown of `documentId`'s own graph, from its list in Compiler Results; none without a ValidationProvider. */
export function useShownGraphRows(documentId: string, path: string | undefined): ShownGraphRow[] {
  const listed = useOptionalValidation()?.diagnosticsOf(documentId);
  return useMemo(
    () => withLines((listed ?? []).filter((row) => ownsGraphRow(row, documentId, path ?? ""))),
    [documentId, listed, path],
  );
}

/**
 * For an editor with a Compiler Results window of its own (a Behaviour Tree, Material, Particle Graph or extension
 * graph): checks the document while it is the active one, which clears what an edit fixed and holds back what it broke
 * until a compile, and focuses the node of a row opened from another tab, with the graph brought forward. Returns the
 * rows to show, on the canvas and in the window.
 */
export function useAssetGraphDiagnostics({ documentId, kind, path, rows, previewRows, live = true, focusNode }: {
  documentId: string;
  kind: DockviewDocumentKind;
  /** Undefined until the document is open. */
  path: string | undefined;
  /** Null while what the check reads (a Blackboard, Material Functions) still loads. */
  rows: readonly AssetGraphRow[] | null;
  /** The problems the editor's preview found building the graph as it is now; null until it has, which keeps the ones shown. */
  previewRows?: readonly AssetGraphRow[] | null;
  /** False for a document without a graph (a Material Instance), whose problems show as they are found. */
  live?: boolean;
  focusNode: (nodeId: string) => void;
}): ShownGraphRow[] {
  const active = useActiveDocumentId() === documentId;
  const setDiagnostics = useOptionalValidation()?.setDiagnostics;
  const found = useMemo(() => path === undefined || !rows ? null : [
    ...assetGraphDiagnostics(rows, documentId, path),
    ...assetGraphDiagnostics(previewRows ?? [], documentId, path, "preview"),
  ], [documentId, path, previewRows, rows]);
  useEffect(() => {
    if (!active || path === undefined || !found) return;
    setDiagnostics?.(found, {
      replaces: (row) => ownsGraphRow(row, documentId, path) && (row.source !== "preview" || Boolean(previewRows)),
      settles: true,
      live,
    });
  }, [active, documentId, found, live, path, previewRows, setDiagnostics]);
  const { activateDockPanel } = useDocumentActions();
  const focus = useOptionalValidation()?.focusDiagnostic;
  useEffect(() => {
    if (!active || !focus?.nodeId) return;
    activateDockPanel(primaryDockPanel(kind));
    focusNode(focus.nodeId);
  }, [activateDockPanel, active, focus, focusNode, kind]);
  const shown = useShownGraphRows(documentId, path);
  // Play and a compile replace the active document's list and check no document without a graph, so it lists its own.
  return useMemo(() => live ? shown : withLines(found ?? []), [found, live, shown]);
}
