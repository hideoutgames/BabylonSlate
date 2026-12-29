import { holdsSearchWords, searchWords } from "@haptic/core";
import { formatStatBytes, type TracePayload } from "@haptic/debugger";

export const TRACE_LOG_WINDOW_FRAMES = 30;

export type TraceLogLine = {
  id: string;
  frameIndex: number;
  tickIndex: number;
  kind: "log" | "print";
  severity: string;
  category: string;
  key?: string;
  text: string;
};

export function asTracePayload(content: unknown): TracePayload | null {
  if (!content || typeof content !== "object") return null;
  const record = content as Record<string, unknown>;
  if (
    !Number.isFinite(record.seed) ||
    !validTraceRetention(record.retention) ||
    (record.frameIntervalMs !== undefined && !(typeof record.frameIntervalMs === "number" && record.frameIntervalMs > 0 && Number.isFinite(record.frameIntervalMs))) ||
    !Array.isArray(record.frames) ||
    !record.frames.every((frame: unknown) => {
      if (!frame || typeof frame !== "object") return false;
      const row = frame as Record<string, unknown>;
      return (
        Number.isInteger(row.tickIndex) &&
        Number.isFinite(row.deltaSeconds) &&
        Number.isInteger(row.physicsSteps) &&
        typeof row.physicsAlpha === "number" && row.physicsAlpha >= 0 && row.physicsAlpha <= 1 &&
        Number.isFinite(row.timeDilation) &&
        Number.isFinite(row.scriptMs) &&
        Number.isFinite(row.physicsMs) &&
        (row.publishMs === undefined || Number.isFinite(row.publishMs)) &&
        Array.isArray(row.logs) &&
        row.logs.every(
          (log: unknown) =>
            !!log &&
            typeof log === "object" &&
            typeof (log as Record<string, unknown>).message === "string",
        ) &&
        Array.isArray(row.prints) &&
        row.prints.every(
          (log: unknown) =>
            !!log &&
            typeof log === "object" &&
            typeof (log as Record<string, unknown>).message === "string",
        ) &&
        (row.snapshotText === undefined || typeof row.snapshotText === "string")
      );
    })
  ) {
    return null;
  }
  return content as TracePayload;
}

function validTraceRetention(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.byteBudget === "number" &&
    Number.isSafeInteger(record.byteBudget) && record.byteBudget > 0 &&
    typeof record.droppedFrames === "number" &&
    Number.isSafeInteger(record.droppedFrames) && record.droppedFrames >= 0 &&
    typeof record.complete === "boolean" &&
    (!record.complete || record.droppedFrames === 0) &&
    (record.stopReason === "requested" || record.stopReason === "session-ended" ||
      record.stopReason === "oversized-frame")
  );
}

/** How the recording ended and what it kept, for the trace's details. */
export function traceRetentionSummary(payload: TracePayload): string {
  const { byteBudget, stopReason } = payload.retention;
  const reason = {
    requested: "stopped by you",
    "session-ended": "ended with the game",
    "oversized-frame": "stopped by a tick larger than its memory budget",
  }[stopReason];
  return `Seed ${payload.seed}. Up to ${formatStatBytes(byteBudget)}, ${reason}.`;
}

/** The part of a trace its memory budget did not keep, or null when it holds every tick. */
export function traceLoss(payload: TracePayload): string | null {
  const { complete, droppedFrames } = payload.retention;
  if (complete) return null;
  return droppedFrames ? `First ${droppedFrames} ${droppedFrames === 1 ? "tick" : "ticks"} not kept` : "Incomplete";
}

export function collectTraceLogWindow(
  payload: TracePayload,
  frameIndex: number,
  windowFrames = TRACE_LOG_WINDOW_FRAMES,
): TraceLogLine[] {
  if (payload.frames.length === 0) return [];
  const end = Math.min(Math.max(0, frameIndex), payload.frames.length - 1);
  const start = Math.max(0, end - windowFrames + 1);
  const lines: TraceLogLine[] = [];
  for (let i = start; i <= end; i++) {
    const frame = payload.frames[i];
    if (!frame) continue;
    for (const [entryIndex, entry] of frame.logs.entries()) {
      lines.push({
        id: `${i}:log:${entryIndex}`,
        frameIndex: i,
        tickIndex: frame.tickIndex,
        kind: "log",
        severity: entry.severity ?? "log",
        category: entry.category ?? "",
        text: entry.message,
      });
    }
    for (const [entryIndex, entry] of frame.prints.entries()) {
      lines.push({
        id: `${i}:print:${entryIndex}`,
        frameIndex: i,
        tickIndex: frame.tickIndex,
        kind: "print",
        severity: "print",
        category: "Print",
        key: entry.key,
        text: entry.message,
      });
    }
  }
  return lines;
}

export function validTraceIndex(
  next: number,
  length: number,
  previous = 0,
): number {
  return Math.min(
    Math.max(0, length - 1),
    Math.max(0, Number.isInteger(next) ? next : previous),
  );
}

/** Which lines show: all, or only the errors or the warnings. */
export type TraceLogFilter = "all" | "errors" | "warnings";

export function matchesTraceLogFilter(line: Pick<TraceLogLine, "severity">, filter: TraceLogFilter): boolean {
  if (filter === "all") return true;
  return filter === "errors" ? line.severity === "error" : line.severity === "warn" || line.severity === "warning";
}

export function filterTraceLogs(lines: TraceLogLine[], query: string, filter: TraceLogFilter): TraceLogLine[] {
  const words = searchWords(query);
  return lines.filter(
    (line) =>
      matchesTraceLogFilter(line, filter) &&
      holdsSearchWords(`${line.tickIndex} ${line.kind} ${line.severity} ${line.category} ${line.key ?? ""} ${line.text}`.toLowerCase(), words),
  );
}

export function frameTickMs(frame: {
  scriptMs: number;
  physicsMs: number;
}): number {
  return frame.scriptMs + frame.physicsMs;
}
