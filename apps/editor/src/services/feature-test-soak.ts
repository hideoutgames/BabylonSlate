import type { QualityLevel } from "@haptic/core";
import type { HostDeviceState } from "@haptic/vfs";
import type { FeatureTestCheckDeps, FeatureTestCheckCommandResult, FrameStats } from "./feature-test-check";
import type { PlayProbe } from "./runtime-probes";

/**
 * The Feature Test Check's Soak: one scene played for minutes at one quality tier and the project's frame cap, a row at
 * a time, so a report shows when the device heats up and what that costs. It measures only: nothing here reacts to heat.
 */
export interface FeatureTestSoakOptions {
  minutes: number;
  /** From one row to the next: its window and then its probes. */
  rowSeconds: number;
  /** The tier it plays at; null runs no tier command (the session's own). */
  quality: QualityLevel | null;
}

export const FEATURE_TEST_SOAK_DEFAULTS: FeatureTestSoakOptions = { minutes: 15, rowSeconds: 30, quality: null };
export const FEATURE_TEST_SOAK_DEFAULT_SCENE = "main";
export const SOAK_MIN_MINUTES = 1;
export const SOAK_MAX_MINUTES = 60;
export const SOAK_MIN_ROW_SECONDS = 10;

export interface FeatureTestSoakRow {
  /** When the row's window ended, from the start of the soak. */
  atMs: number;
  frames: FrameStats | null;
  /** Medians over the window: the CPU frame cost, and the GPU-busy time per frame from fences (null without them). */
  cpuMs: number | null;
  gpuBusyMs: number | null;
  /**
   * The Profile's two fixed synthetic loads, run after the window: how fast each processor ran then, whatever the scene
   * asked of it. The CPU's fastest repeat, and the GPU's median warm draw; null where not measured.
   */
  cpuSyntheticMs: number | null;
  gpuSyntheticMs: number | null;
  /** How long both loads kept the row from sampling. */
  probeMs: number;
  /** The device as the row ended; null where the host reports nothing. */
  device: HostDeviceState | null;
  /** How much more the app may allocate (iOS); null where unreported. */
  appAvailableBytes: number | null;
  /** The device's free and inactive memory, which falls as the page's own process grows (iOS); null where unreported. */
  deviceAvailableBytes: number | null;
  /** What every Engine's Scenes hold as the row ended; null where unread. */
  sceneObjects: { meshes: number; materials: number; textures: number } | null;
  /**
   * Their render change journals as the row ended: entries, and how far the slowest reader is behind; `peakLag` the most
   * it was behind at any half-second reading of the window. Null where there is none.
   */
  changeJournal: { entries: number; maxLag: number; peakLag: number } | null;
  /** The world's render size and scaling level. */
  resolution: string | null;
}

export interface FeatureTestSoakResult {
  options: FeatureTestSoakOptions;
  /** When the soak started, from the start of the check: what `FeatureTestDeviceStates.changes` is timed from. */
  startMs: number;
  /** Play's frame cap (`framecap`), which the soak leaves as it is; null unread. */
  frameCap: number | null;
  rows: FeatureTestSoakRow[];
  /** Why it stopped before its time; null when it ran to its end (or was cancelled). */
  ended: string | null;
}

/** What the runner measures a soak with, from its own samplers (`feature-test-check.ts`). */
export interface FeatureTestSoakTools {
  play: PlayProbe;
  deps: Pick<FeatureTestCheckDeps, "now" | "onProgress" | "cpuSyntheticLoad" | "hostState" | "hostMemory" | "sceneHoldings" | "renderingContextLost">;
  run: (line: string) => Promise<FeatureTestCheckCommandResult>;
  /** Samples frames and the CPU cost for `ms`; `onRead` runs with every half-second reading, and `stop` ends it early. */
  sample: (ms: number, stop: AbortSignal, onRead: () => void) => Promise<{ frames: FrameStats | null; cpuMs: number | null }>;
  /** Waits for the view to draw a changed tier; what went wrong, or null. */
  settle: () => Promise<string | null>;
  /** Runs one GPU synthetic load (`gpuprobe serial`) and returns its warm median. */
  gpuSyntheticMs: () => Promise<number | null>;
  /** Whether the Play session closed by itself. */
  playClosed: () => boolean;
}

/** Minutes and seconds: `2:05`. */
export function soakClock(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** How many rows a soak plans: its length over the row spacing, at least one. */
export function soakRowCount(options: Pick<FeatureTestSoakOptions, "minutes" | "rowSeconds">): number {
  return Math.max(1, Math.round((options.minutes * 60) / options.rowSeconds));
}

/**
 * Plays on for the soak's minutes, adding each row to `result` as it finishes. A lost graphics context or a Play that
 * closed ends it with the rows so far (`result.ended`). Rows keep to their grid: a row's window gives up the time its
 * probes are expected to take. Returns what failed besides.
 */
export async function runSoak(sceneName: string, result: FeatureTestSoakResult, tools: FeatureTestSoakTools): Promise<string[]> {
  const { play, deps, run } = tools;
  const { options } = result;
  const problems: string[] = [];
  const losses = () => play.snapshot().rendering?.presentation?.contextLosses ?? 0;
  const lossesBefore = losses();
  const stopReason = (): string | null => {
    if (deps.renderingContextLost?.() || losses() > lossesBefore) return "the graphics context was lost";
    return tools.playClosed() ? "Play closed" : null;
  };
  const cap = /(\d+)/.exec((await run("framecap")).output)?.[1];
  result.frameCap = cap ? Number(cap) : null;
  if (options.quality) {
    const line = `quality ${options.quality}`;
    deps.onProgress?.(`${sceneName}: running ${line}`);
    const command = await run(line);
    if (!command.success) problems.push(`Command ${line} failed: ${command.output || "no output"}`);
    const unsettled = await tools.settle();
    if (unsettled) problems.push(unsettled);
  }
  const rowMs = options.rowSeconds * 1000;
  const count = soakRowCount(options);
  const started = deps.now();
  let probeMs = 0;
  for (let index = 1; index <= count; index++) {
    deps.onProgress?.(`${sceneName}: soaking, row ${index} of ${count}`);
    // Restarted per row, so its median is this window's.
    const gpuBusy = (await run("gpubusy on")).success;
    const windowMs = Math.max(rowMs / 2, started + index * rowMs - deps.now() - probeMs);
    const stop = new AbortController();
    let ended = stopReason();
    let peakLag = 0;
    const sampled = ended ? null : await tools.sample(windowMs, stop.signal, () => {
      ended ??= stopReason();
      peakLag = Math.max(peakLag, deps.sceneHoldings?.().changeJournal?.maxLag ?? 0);
      if (ended) stop.abort();
    });
    ended ??= stopReason();
    if (!sampled || ended) {
      result.ended = `${ended} ${soakClock(deps.now() - started)} into the soak`;
      problems.push(`The soak ended early: ${result.ended}; ${result.rows.length} of ${count} rows were measured.`);
      return problems;
    }
    const atMs = deps.now() - started;
    const rendering = play.snapshot().rendering;
    const holdings = deps.sceneHoldings?.();
    const journal = holdings?.changeJournal;
    const memory = await deps.hostMemory?.().catch(() => null) ?? null;
    const device = await deps.hostState?.() ?? null;
    const probesStarted = deps.now();
    const gpuSyntheticMs = await tools.gpuSyntheticMs();
    const cpuSyntheticMs = deps.cpuSyntheticLoad?.().minMs ?? null;
    probeMs = deps.now() - probesStarted;
    result.rows.push({
      atMs, frames: sampled.frames, cpuMs: sampled.cpuMs, gpuBusyMs: gpuBusy ? rendering?.gpuBusy?.medianMs ?? null : null,
      cpuSyntheticMs, gpuSyntheticMs, probeMs, device, appAvailableBytes: memory?.appAvailableBytes ?? null, deviceAvailableBytes: memory?.deviceAvailableBytes ?? null,
      sceneObjects: holdings?.sceneObjects ?? null, changeJournal: journal ? { ...journal, peakLag: Math.max(peakLag, journal.maxLag) } : null,
      resolution: rendering ? `${rendering.width}x${rendering.height}@${rendering.scalingLevel.toFixed(2)}` : null,
    });
  }
  // The last row's step ends here, so it reaches the crash record too.
  deps.onProgress?.(`${sceneName}: soaked for ${soakClock(deps.now() - started)}`);
  await run("gpubusy off");
  return problems;
}

/** A value over a soak's first rows and its last ones, and its change in percent of the first. */
export interface SoakTrend {
  first: number;
  last: number;
  percent: number;
}

export interface SoakSummary {
  /** Rows on each side: three, or fewer where a short soak has not six. */
  rows: number;
  fps: SoakTrend | null;
  /** Synthetic loads in ms; `percent` is the change of speed (work per time), so a load that takes longer is negative. */
  gpuSynthetic: SoakTrend | null;
  cpuSynthetic: SoakTrend | null;
  /** The row with the fewest frames a second. */
  lowest: FeatureTestSoakRow | null;
}

/** Rows each side of a soak's comparison averages. */
const SUMMARY_ROWS = 3;

/** A soak's start against its end (`SoakSummary`), over the rows that sampled frames; a trend is null without two sides. */
export function soakSummary(rows: readonly FeatureTestSoakRow[]): SoakSummary {
  const measured = rows.filter((row) => row.frames);
  const side = Math.min(SUMMARY_ROWS, measured.length >> 1);
  const trend = (value: (row: FeatureTestSoakRow) => number | null, change: (first: number, last: number) => number): SoakTrend | null => {
    if (!side) return null;
    const mean = (part: readonly FeatureTestSoakRow[]) => {
      const values = part.flatMap((row) => value(row) ?? []);
      return values.length ? values.reduce((sum, entry) => sum + entry, 0) / values.length : null;
    };
    const first = mean(measured.slice(0, side)), last = mean(measured.slice(-side));
    return first === null || last === null || first <= 0 || last <= 0 ? null : { first, last, percent: change(first, last) };
  };
  const speed = (first: number, last: number) => (first / last - 1) * 100;
  return {
    rows: side,
    fps: trend((row) => row.frames!.fps, (first, last) => (last / first - 1) * 100),
    gpuSynthetic: trend((row) => row.gpuSyntheticMs, speed),
    cpuSynthetic: trend((row) => row.cpuSyntheticMs, speed),
    lowest: measured.reduce<FeatureTestSoakRow | null>((low, row) => !low || row.frames!.fps < low.frames!.fps ? row : low, null),
  };
}
