import { useEffect, useMemo } from "react";
import type { Diagnostic } from "@haptic/scripting";
import { useActiveDocumentId, useDocumentActions } from "../context/document-context";
import { useOptionalValidation } from "../context/validation-context";
import { primaryDockPanel, type DockviewDocumentKind } from "../shell/window-catalog";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

/**
 * Publishes an open document's live problems into its Compiler Results list while its tab is the active document,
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

/**
 * For an editor whose Compiler Results window lists its own checks (a Behaviour Tree, Material, Particle Graph or
 * extension graph): publishes those rows, so its errors count on Play and in the status bar, and focuses the node of a
 * row opened from another tab, with the graph brought forward.
 */
export function useAssetGraphDiagnostics({ documentId, kind, path, rows, focusNode }: {
  documentId: string;
  kind: DockviewDocumentKind;
  /** Undefined until the document is open. */
  path: string | undefined;
  /** Null while what the check reads (a Blackboard, Material Functions) still loads. */
  rows: readonly (Pick<Diagnostic, "code" | "message" | "nodeId" | "pinId"> & { severity: "error" | "warning" | "info"; line?: number })[] | null;
  focusNode: (nodeId: string) => void;
}): void {
  const active = useActiveDocumentId() === documentId;
  const diagnostics = useMemo(() => rows?.map(({ severity, code, message, nodeId, pinId, line }): Diagnostic => ({
    severity, code, message, assetGuid: path ?? "", graphId: documentId, nodeId, pinId, bodyLine: line,
  })) ?? null, [documentId, path, rows]);
  usePublishDocumentDiagnostics({ active: active && path !== undefined, documentId, path: path ?? "", diagnostics });
  const { activateDockPanel } = useDocumentActions();
  const focus = useOptionalValidation()?.focusDiagnostic;
  useEffect(() => {
    if (!active || !focus?.nodeId) return;
    activateDockPanel(primaryDockPanel(kind));
    focusNode(focus.nodeId);
  }, [activateDockPanel, active, focus, focusNode, kind]);
}
