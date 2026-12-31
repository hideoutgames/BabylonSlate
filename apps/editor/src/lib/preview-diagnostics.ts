import type { SessionReportEntry } from "@haptic/runtime";
import type { PreviewDiagnosticsMessage } from "@haptic/exporter";

export function sessionEntriesFromPreviewDiagnostics(
  diagnostics: PreviewDiagnosticsMessage["diagnostics"],
): SessionReportEntry[] {
  return diagnostics.map((entry) => ({
    severity: entry.severity === "warning" ? "warning" : "error",
    code: entry.code?.trim() ? entry.code : "preview",
    message: entry.message,
    assetGuid: entry.assetGuid,
    graphId: entry.graphId,
    nodeId: entry.nodeId,
    btNodeId: entry.btNodeId,
    bodyLine: entry.bodyLine,
    bodyColumn: entry.bodyColumn,
    stack: entry.stack,
    frameId: 0,
    count: entry.count ?? 1,
    firstFrameId: 0,
    lastFrameId: 0,
  }));
}
