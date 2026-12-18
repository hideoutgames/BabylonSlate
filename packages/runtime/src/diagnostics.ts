export interface RuntimeDiagnostic {
  code: string;
  message: string;
  severity: "error" | "warning";
  assetGuid?: string;
  graphId?: string;
  nodeId?: string;
  bodyLine?: number;
  /** The authored column on `bodyLine` a Code asset's error was thrown at. */
  bodyColumn?: number;
  btNodeId?: string;
  stack?: string;
  frameId: number;
  tickIndex?: number;
  count?: number;
}

export interface SessionReportEntry extends RuntimeDiagnostic {
  count: number;
  firstFrameId: number;
  lastFrameId: number;
}

const DEFAULT_CAP = 64;

/**
 * What makes two diagnostics the same error: its code, asset and node (graph or behaviour-tree). A diagnostic with no
 * node (a Code asset's error, a script's own log) is told apart by where it was thrown, its body line and column, or by
 * its message when it has no line. The Session Report merges on it, and Pause On Errors pauses once per key.
 */
export function diagnosticSourceKey(diag: Pick<RuntimeDiagnostic, "code" | "message" | "assetGuid" | "nodeId" | "btNodeId" | "bodyLine" | "bodyColumn">): string {
  const node = diag.nodeId ?? diag.btNodeId;
  const where = node !== undefined ? `node:${node}`
    : diag.bodyLine !== undefined ? `line:${diag.bodyLine}:${diag.bodyColumn ?? ""}`
    : `message:${diag.message}`;
  return `${diag.code}|${diag.assetGuid ?? ""}|${where}`;
}

export class SessionDiagnosticAggregator {
  private readonly cap: number;
  private readonly map = new Map<string, SessionReportEntry>();
  private dropped = 0;

  constructor(cap = DEFAULT_CAP) {
    this.cap = cap;
  }

  push(diag: RuntimeDiagnostic): void {
    const key = diagnosticSourceKey(diag);
    const existing = this.map.get(key);
    if (existing) {
      existing.count += 1;
      existing.lastFrameId = diag.frameId;
      return;
    }
    if (this.map.size >= this.cap) {
      this.dropped += 1;
      return;
    }
    this.map.set(key, {
      ...diag,
      count: 1,
      firstFrameId: diag.frameId,
      lastFrameId: diag.frameId,
    });
  }

  /** Whether a diagnostic from the same source (`diagnosticSourceKey`) is already listed. */
  has(diag: RuntimeDiagnostic): boolean {
    return this.map.has(diagnosticSourceKey(diag));
  }

  entries(): SessionReportEntry[] {
    return [...this.map.values()];
  }

  droppedCount(): number {
    return this.dropped;
  }
}
