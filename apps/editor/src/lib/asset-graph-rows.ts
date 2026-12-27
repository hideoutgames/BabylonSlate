import type { Diagnostic } from "@haptic/scripting";

/** A problem as an asset graph's own checks report it: a Behaviour Tree's, Material's, Particle Graph's or extension graph's. */
export type AssetGraphRow = Pick<Diagnostic, "code" | "message" | "nodeId" | "pinId"> & { severity: "error" | "warning" | "info"; line?: number };

/** The rows as Compiler Results lists them, the same for an editor's live check and for a compile. */
export function assetGraphDiagnostics(rows: readonly AssetGraphRow[], documentId: string, path: string, source?: Diagnostic["source"]): Diagnostic[] {
  return rows.map(({ severity, code, message, nodeId, pinId, line }) => ({
    severity, code, message, assetGuid: path, graphId: documentId, nodeId, pinId, bodyLine: line, ...(source ? { source } : {}),
  }));
}
