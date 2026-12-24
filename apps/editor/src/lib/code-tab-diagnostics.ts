import { useEffect } from "react";
import type { Diagnostic } from "@haptic/scripting";
import { useOptionalValidation } from "../context/validation-context";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

/**
 * Publishes an open Code tab's live problems into Compiler Results while its tab is the active document, replacing
 * only its own rows (its asset's, or its document's, but never the Project Files rows about its files, which the
 * Compiler Results panel keeps, nor those only Play finds). A Code tab stays mounted behind other tabs, so publishing
 * while hidden, or replacing the whole list, would overwrite the rows the active document's graph published.
 */
export function usePublishCodeTabDiagnostics(options: {
  active: boolean;
  documentId: string;
  path: string;
  diagnostics: readonly Diagnostic[];
}): void {
  const setDiagnostics = useOptionalValidation()?.setDiagnostics;
  const { active, documentId, path, diagnostics } = options;
  useEffect(() => {
    if (!active) return;
    setDiagnostics?.([...diagnostics], {
      replaces: (entry) => !entry.source && entry.graphId !== PROJECT_FILES_GRAPH_ID && (entry.assetGuid === path || entry.graphId === documentId),
    });
  }, [active, diagnostics, documentId, path, setDiagnostics]);
}
