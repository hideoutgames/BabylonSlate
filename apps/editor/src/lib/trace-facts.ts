import type { TraceDocumentEntry } from "@haptic/assets";

/** What a list says of a trace: when it was recorded, how long it runs and its ticks. */
export function traceFacts(entry: Pick<TraceDocumentEntry, "recordedAt" | "durationMs" | "ticks" | "fileName">): { when: string; length: string; ticks: string } {
  return {
    when: entry.recordedAt === null ? entry.fileName : new Date(entry.recordedAt).toLocaleString(undefined, {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }),
    length: entry.durationMs === null ? "" : `${(entry.durationMs / 1000).toFixed(1)} s`,
    ticks: entry.ticks === null ? "" : `${entry.ticks} ${entry.ticks === 1 ? "tick" : "ticks"}`,
  };
}
