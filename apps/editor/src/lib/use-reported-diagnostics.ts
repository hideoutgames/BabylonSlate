import { useEffect, useMemo } from "react";
import type { Diagnostic } from "@haptic/scripting";
import { useActiveDocumentId, useOpenDocumentTabs } from "../context/document-context";
import { useOptionalValidation } from "../context/validation-context";
import { isGraphDocumentKind } from "../services/open-graph-checks";
import { belongsToDocument, ownsGraphRow } from "./graph-diagnostics-scope";

/** A row's content, so one that several lists hold is taken once. */
const contentOf = (row: Diagnostic) => JSON.stringify(Object.entries(row).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * A graph opened after Play found problems in it shows them on its nodes and in its own Compiler Results, as one that
 * was open does: its list takes the rows of its graphs that other open documents' lists hold. From then on its live
 * check clears what is fixed, in every list. A compile that covered the document has listed them itself.
 */
export function useReportedDiagnostics(): void {
  const validation = useOptionalValidation();
  const activeId = useActiveDocumentId();
  const tabs = useOpenDocumentTabs();
  const reported = useMemo(() => {
    const document = tabs.find((entry) => entry.id === activeId);
    if (!validation || !document || !isGraphDocumentKind(document.ref.kind) || validation.compileCheckOf(document.id)) return null;
    const { id, ref: { path } } = document;
    const listed = new Set(validation.diagnosticsOf(id).map(contentOf));
    const rows = tabs.flatMap((entry) => entry.id === id ? [] : validation.diagnosticsOf(entry.id)).filter((row) => {
      if (!ownsGraphRow(row, id, path) && !(row.source === "play" && belongsToDocument(row, id, path))) return false;
      const key = contentOf(row);
      return !listed.has(key) && listed.add(key);
    });
    return rows.length > 0 ? rows : null;
  }, [activeId, tabs, validation]);
  const setDiagnostics = validation?.setDiagnostics;
  useEffect(() => {
    // Added to the document's list; nothing of it is replaced.
    if (reported) setDiagnostics?.(reported, { replaces: () => false });
  }, [reported, setDiagnostics]);
}
