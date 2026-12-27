export type DiagnosticSeverity = "error" | "warning" | "info";

export type Diagnostic = {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  assetGuid: string;
  graphId: string;
  nodeId?: string;
  pinId?: string;
  relatedNodeId?: string;
  bodyLine?: number;
  bodyColumn?: number;
  /** Characters from `bodyColumn` the problem covers, when it names one token; the code editor underlines them. */
  bodyLength?: number;
  actorId?: string;
  componentId?: string;
  /**
   * What made the row, when it is not the validation of its graph: the checks of its document's content (`content`), or
   * Play or a compile itself (`play`), which the graph's live validation cannot tell to be fixed, or the build of its
   * editor's own preview (`preview`: a Material's shader, a Particle Graph's systems), which no other check finds.
   */
  source?: "content" | "play" | "preview";
  /** The Class's own declaration (a variable, function or Event Dispatcher) the problem is in, when no node holds it. */
  memberId?: string;
};

export function diagnostic(
  partial: Omit<Diagnostic, "severity"> & { severity?: DiagnosticSeverity },
): Diagnostic {
  return {
    severity: partial.severity ?? "error",
    code: partial.code,
    message: partial.message,
    assetGuid: partial.assetGuid,
    graphId: partial.graphId,
    nodeId: partial.nodeId,
    pinId: partial.pinId,
    relatedNodeId: partial.relatedNodeId,
    bodyLine: partial.bodyLine,
    bodyColumn: partial.bodyColumn,
    ...(partial.bodyLength !== undefined ? { bodyLength: partial.bodyLength } : {}),
    actorId: partial.actorId,
    componentId: partial.componentId,
    ...(partial.source ? { source: partial.source } : {}),
    ...(partial.memberId !== undefined ? { memberId: partial.memberId } : {}),
  };
}

/**
 * Error codes that never stop Play or Simulation, though they stay errors in Compiler Results: a wire to a pin its
 * node no longer has (`ref.missing_pin`) carries nothing, so the graph still runs without it. The Feature Test gate
 * counts every error, these included.
 */
export const NON_BLOCKING_ERROR_CODES: ReadonlySet<string> = new Set(["ref.missing_pin"]);

/** Whether `d` stops Play: an error whose code is not in {@link NON_BLOCKING_ERROR_CODES}. */
export function isBlockingError(d: Pick<Diagnostic, "severity" | "code">): boolean {
  return d.severity === "error" && !NON_BLOCKING_ERROR_CODES.has(d.code);
}

export function hasBlockingErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some(isBlockingError);
}
