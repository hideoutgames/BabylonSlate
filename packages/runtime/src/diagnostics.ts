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
 * What makes two diagnostics the same error: its code, asset and node (graph or behaviour-tree), and the written line
 * and column it was thrown at: a Code asset's errors all name the one node that holds its source, and an Execute Script
 * has lines of its own. A diagnostic with neither is told apart by its message. The Session Report merges on it, and Pause on Errors pauses once per key.
 */
export function diagnosticSourceKey(diag: Pick<RuntimeDiagnostic, "code" | "message" | "assetGuid" | "nodeId" | "btNodeId" | "bodyLine" | "bodyColumn">): string {
  const node = diag.nodeId ?? diag.btNodeId;
  const line = diag.bodyLine !== undefined ? `line:${diag.bodyLine}:${diag.bodyColumn ?? ""}` : "";
  const where = node !== undefined ? `node:${node}|${line}` : line || `message:${diag.message}`;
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

  entries(): SessionReportEntry[] {
    return [...this.map.values()];
  }

  droppedCount(): number {
    return this.dropped;
  }
}
