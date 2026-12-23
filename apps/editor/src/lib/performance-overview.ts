import {
  summarizePerformanceColumn,
  summarizePerformanceColumns,
  TICK_TIMING_PHASE_LABELS,
  TICK_TIMING_PHASES,
  type PerformanceProfile,
  type PerformanceStream,
} from "@haptic/debugger";
import { frameBudget, recordedFrameIntervalMs, streamColumn, tickBudget } from "./performance-timeline-model";

export type TimePart = { id: string; label: string; ms: number };
/** What an average tick or frame spent, part by part in the order they run, beside what it could spend. */
export type TimeBreakdown = { parts: TimePart[]; totalMs: number; budgetMs: number };
type Rate = { fps: number; ms: number };

/** The figures a recording leads with. */
export type PerformanceOverview = {
  /** At the median frame time; null until two frames completed. */
  frameRate: Rate | null;
  /** The rate one frame in a hundred falls below. */
  lowFrameRate: Rate | null;
  slowFrames: { count: number; total: number; budgetMs: number };
  /** Script and physics of the median tick. */
  tick: { ms: number; budgetMs: number; slow: number; total: number } | null;
  /** The median GPU time, or why there is none. */
  gpu: { ms: number } | { reason: string };
  ticks: TimeBreakdown | null;
  frames: TimeBreakdown | null;
};

/** Parts under this share of the whole join one part, Other. */
const SMALL_PART = 0.05;
const FRAME_PARTS = [["preparationMs", "Preparation"], ["submissionMs", "Submission"], ["copyMs", "Copy"]] as const;

const rate = (ms: number | null): Rate | null => (ms ? { fps: 1000 / ms, ms } : null);

function average(stream: PerformanceStream, column: string): number {
  let sum = 0;
  let count = 0;
  for (const value of streamColumn(stream, column)) {
    if (!Number.isFinite(value)) continue;
    sum += value;
    count += 1;
  }
  return count ? sum / count : 0;
}

function breakdown(stream: PerformanceStream, columns: readonly (readonly [column: string, label: string])[], budgetMs: number): TimeBreakdown | null {
  if (!stream.count) return null;
  const all = columns.map(([column, label]) => ({ id: column, label, ms: average(stream, column) }));
  const totalMs = all.reduce((sum, part) => sum + part.ms, 0);
  const parts = all.filter((part) => part.ms > 0 && part.ms >= totalMs * SMALL_PART);
  const rest = totalMs - parts.reduce((sum, part) => sum + part.ms, 0);
  // Rounding alone leaves a rest that shows as 0.00.
  if (rest >= 0.005) parts.push({ id: "other", label: "Other", ms: rest });
  return { parts, totalMs, budgetMs };
}

export function performanceOverview(profile: PerformanceProfile): PerformanceOverview {
  const frameMs = frameBudget(profile);
  const tickMs = tickBudget(profile);
  const frame = summarizePerformanceColumn(profile.frames, "intervalMs", frameMs);
  const tick = summarizePerformanceColumns(profile.ticks, ["scriptMs", "physicsMs"], tickMs);
  const gpu = summarizePerformanceColumn(profile.gpu, "durationMs");
  const { gpuTiming, gpuReason } = profile.identity;
  return {
    frameRate: rate(frame.median),
    lowFrameRate: rate(frame.p99),
    slowFrames: { count: frame.overBudgetCount ?? 0, total: frame.count, budgetMs: frameMs },
    tick: tick.median === null ? null : { ms: tick.median, budgetMs: tickMs, slow: tick.overBudgetCount ?? 0, total: tick.count },
    gpu: gpu.median !== null ? { ms: gpu.median }
      : { reason: gpuTiming === "disabled" ? "Turn on GPU Timing in Engine Settings to measure it." : gpuReason ?? "This device does not measure it." },
    ticks: breakdown(profile.ticks, TICK_TIMING_PHASES.map((phase) => [`${phase}Ms`, TICK_TIMING_PHASE_LABELS[phase]] as const), tickMs),
    frames: breakdown(profile.frames, FRAME_PARTS, recordedFrameIntervalMs(profile)),
  };
}

/** What most likely holds the frame rate back. */
export type PerformanceLimit = "game" | "rendering" | "gpu";
/** Fewer late frames than this share are hitches, not a limit. */
const LIMITED_SHARE = 0.05;

/**
 * The slower of the two sides that run beside each other, when it alone takes more than a frame allows; else the GPU,
 * as frames came late with time left on both. Null while frames keep their pace.
 */
export function performanceLimit({ slowFrames, ticks, frames }: PerformanceOverview): PerformanceLimit | null {
  if (!slowFrames.total || slowFrames.count / slowFrames.total < LIMITED_SHARE) return null;
  const game = ticks ? ticks.totalMs / ticks.budgetMs : 0;
  const rendering = frames ? frames.totalMs / frames.budgetMs : 0;
  if (Math.max(game, rendering) <= 1) return "gpu";
  return game >= rendering ? "game" : "rendering";
}
