import { TICK_TIMING_PHASE_LABELS, TICK_TIMING_PHASES } from "@haptic/debugger";
import { humanizePropertyLabel } from "@haptic/editor-kit";

/** Column names a recording writes, as the Profiler shows them; any other follows its key. */
const LABELS: Readonly<Record<string, string>> = {
  frameId: "Frame",
  tickId: "Tick",
  intervalMs: "Frame Time",
  elapsedMs: "Time",
  publishMs: "Snapshot",
  querySequence: "Query",
  textureBytes: "Textures",
  ...Object.fromEntries(TICK_TIMING_PHASES.map((phase) => [`${phase}Ms`, TICK_TIMING_PHASE_LABELS[phase]])),
};
const BYTES_PER_MIB = 1024 * 1024;

export type RecordedColumn = { label: string; unit: string; format: (value: number) => string };

/** How a recorded column reads: its name, its unit apart from the name, and its values rounded for reading. */
export function recordedColumn(column: string): RecordedColumn {
  const measured = /^(.*)(Ms|Bytes)$/.exec(column);
  const label = LABELS[column] ?? humanizePropertyLabel(measured?.[1] ?? column);
  if (measured?.[2] === "Ms") return { label, unit: "ms", format: (value) => value.toFixed(2) };
  if (measured?.[2] === "Bytes") return { label, unit: "MiB", format: (value) => (value / BYTES_PER_MIB).toFixed(1) };
  if (column === "loading") return { label, unit: "", format: (value) => (value ? "Yes" : "No") };
  return { label, unit: "", format: (value) => (Number.isInteger(value) ? String(value) : value.toFixed(2)) };
}

/** Where and when a sample was taken, which few readings need. */
const LAST = ["completedAtMs", "elapsedMs", "observedAtMs", "sampledAtMs", "width", "height", "resolutionScale", "loading", "sceneGeneration"];

/** The indexes of recorded columns in the order they read: which sample, what it cost, then where and when. */
export function readingOrder(columns: readonly string[]): number[] {
  const rank = (index: number) => LAST.indexOf(columns[index]!);
  return columns.map((_, index) => index).sort((a, b) => rank(a) - rank(b) || a - b);
}
