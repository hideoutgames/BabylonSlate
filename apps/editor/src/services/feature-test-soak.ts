import type { QualityLevel } from "@haptic/core";
import type { HostDeviceState } from "@haptic/vfs";
import type { FeatureTestCheckDeps, FeatureTestCheckCommandResult, FrameStats } from "./feature-test-check";
import type { DrawPass } from "@haptic/render";
import { TICK_TIMING_PHASES, type CollectionCounts, type TickTimingPhase } from "@haptic/debugger";
import type { RuntimeLiveCounts } from "@haptic/bridge";
import type { FrameAttribution, LongFrameAttribution } from "./frame-attribution";
import type { PlayGameThread } from "./play-session-types";
import type { PlayProbe } from "./runtime-probes";
import { framePacingWindow, type FramePacingWindow } from "./frame-pacing-window";

/**
 * The Feature Test Check's Soak: one scene played for minutes at one quality tier and the session's frame cap, a row at
 * a time, so a report shows when the device heats up and what that costs. It measures only: nothing here reacts to heat.
 */
export interface FeatureTestSoakOptions {
  minutes: number;
  /** From one row to the next: its window and then its probes. */
  rowSeconds: number;
  /** The tier it plays at; null runs no tier command (the session's own). */
  quality: QualityLevel | null;
  /**
   * False leaves out what the soak itself runs on the GPU and CPU: the GPU-busy fences, polled through the whole
   * soak, and both synthetic loads. To tell a slowdown from what measuring it costs.
   */
  probes?: boolean;
  /** Stops Play and starts it again at the first row past this many minutes, in the same page: a state of Play's ends with it. */
  restartPlayAtMinutes?: number;
}

export const FEATURE_TEST_SOAK_DEFAULTS: FeatureTestSoakOptions = { minutes: 15, rowSeconds: 30, quality: null };
export const FEATURE_TEST_SOAK_DEFAULT_SCENE = "main";
export const SOAK_MIN_MINUTES = 1;
export const SOAK_MAX_MINUTES = 60;
export const SOAK_MIN_ROW_SECONDS = 10;

/** A figure over a row's half-second readings. */
export interface SoakSpread {
  median: number;
  p95: number;
}

/**
 * The game thread over a row's window. Its times are the runtime's own means over a fifth of a second (`stats`), read
 * every half second, so a p95 is of those means, not of single ticks.
 */
export interface FeatureTestSoakGame {
  ticksPerSecond: number | null;
  scriptMs: SoakSpread;
  physicsMs: SoakSpread;
  publishMs: SoakSpread;
  /** Medians per timed tick phase; absent phases took no time. */
  phaseMs: Partial<Record<TickTimingPhase, number>>;
  /** From a frame's signal to the game's answer. The page never blocks on it: a late answer only leaves an older pose. */
  answerMs: SoakSpread;
  /** The share of the page's game frames that found the game still on an earlier one. */
  busyShare: number | null;
  /** Frames the game left unanswered past the watchdog in the window. */
  unanswered: number;
  live: RuntimeLiveCounts | null;
  collectableObjects: number | null;
  garbageCollectionMs: number | null;
}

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
  /**
   * Each thread's garbage collections as the row ended, with the times of the full ones from the start of the soak: in
   * WebKit only a full one frees what has grown old. The page's are counted from before its scene opened, so those of the
   * load have negative times; the game's from the start of the soak (or of Play, started again). Null where not counted.
   */
  collections: { page: CollectionCounts; worker: CollectionCounts | null } | null;
  /** What every Engine's Scenes hold as the row ended; null where unread. */
  sceneObjects: { meshes: number; materials: number; textures: number } | null;
  /**
   * Their render change journals as the row ended: entries, and how far the slowest reader is behind; `peakLag` the most
   * it was behind at any half-second reading of the window. Null where there is none.
   */
  changeJournal: { entries: number; maxLag: number; peakLag: number } | null;
  /** The game thread's cost, pace and live counts over the window; null where the session reports none. */
  game: FeatureTestSoakGame | null;
  /** Each pass's median main-thread ms per frame (`RenderDiagnostics.drawPassMs`); null where untimed. */
  passMs: Partial<Record<DrawPass, number>> | null;
  /** What ran in the long frames of the window's last seconds (`SOAK_ATTRIBUTION_MS`); null where unmeasured. */
  longFrames: LongFrameAttribution | null;
  /** How Play waited for its frames over the window; null where unread. */
  pacing?: FramePacingWindow | null;
  /** The world's render size and scaling level. */
  resolution: string | null;
}

export interface FeatureTestSoakResult {
  options: FeatureTestSoakOptions;
  /** When the soak started, from the start of the check: what `FeatureTestDeviceStates.changes` is timed from. */
  startMs: number;
  rows: FeatureTestSoakRow[];
  /** When Play was stopped and started again (`restartPlayAtMinutes`), from the start of the soak, and how long it took. */
  restart?: { atMs: number; ms: number };
  /** When the scene was opened, Play started and Play loaded, from the start of the soak: all negative. */
  load?: { openedMs: number; playStartedMs: number; playLoadedMs: number };
  /** Why it stopped before its time; null when it ran to its end (or was cancelled). */
  ended: string | null;
}

/** What the runner measures a soak with, from its own samplers (`feature-test-check.ts`). */
export interface FeatureTestSoakTools {
  /** The session playing now: another after `restartPlay`. */
  play: () => PlayProbe;
  /** Stops Play and starts it again in the same page; what went wrong, or null. */
  restartPlay: () => Promise<string | null>;
  /** When the scene was opened, Play started and Play loaded, on `deps.now`'s clock. */
  load?: { openedAt: number; playStartedAt: number; playLoadedAt: number };
  deps: Pick<FeatureTestCheckDeps, "now" | "onProgress" | "cpuSyntheticLoad" | "hostState" | "hostMemory" | "sceneHoldings" | "attributeFrames" | "renderingContextLost">;
  run: (line: string) => Promise<FeatureTestCheckCommandResult>;
  /** Samples frames and the CPU cost for `ms`; `onRead` runs with every half-second reading, and `stop` ends it early. */
  sample: (ms: number, stop: AbortSignal, onRead: () => void) => Promise<{ frames: FrameStats | null; cpuMs: number | null; passMs: Partial<Record<DrawPass, number>> | null }>;
  /** Waits for the view to draw a changed tier; what went wrong, or null. */
  settle: () => Promise<string | null>;
  /** Runs one GPU synthetic load (`gpuprobe serial`) and returns its warm median. */
  gpuSyntheticMs: () => Promise<number | null>;
  /** The page's garbage collections, counted from before its scene opened, with times on `deps.now`'s clock. */
  pageCollections?: () => CollectionCounts;
  /** Whether the Play session closed by itself. */
  playClosed: () => boolean;
}

/** The end of each row's window whose long frames are attributed: the wrappers never run through the whole soak. */
const SOAK_ATTRIBUTION_MS = 10_000;

function spread(values: readonly number[]): SoakSpread {
  if (!values.length) return { median: 0, p95: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
  return { median: at(0.5), p95: at(0.95) };
}

/** A row's game thread from its readings, oldest first; null with fewer than two that hold the runtime's stats. */
export function soakGame(readings: readonly PlayGameThread[], windowMs: number): FeatureTestSoakGame | null {
  const measured = readings.filter((reading) => reading.stats);
  if (measured.length < 2) return null;
  const first = measured[0]!, last = measured.at(-1)!;
  const stats = measured.map((reading) => reading.stats!);
  const ticks = (last.stats!.ticks ?? 0) - (first.stats!.ticks ?? 0);
  const frames = last.pace.ticks - first.pace.ticks;
  const phases = TICK_TIMING_PHASES.flatMap((phase, index) => {
    const { median } = spread(stats.map((entry) => entry.phaseMs?.[index] ?? 0));
    return median > 0 ? [[phase, median] as const] : [];
  });
  return {
    ticksPerSecond: windowMs > 0 ? (ticks * 1000) / windowMs : null,
    scriptMs: spread(stats.map((entry) => entry.scriptMs)),
    physicsMs: spread(stats.map((entry) => entry.physicsMs)),
    publishMs: spread(stats.map((entry) => entry.publishMs)),
    phaseMs: Object.fromEntries(phases),
    answerMs: spread(measured.map((reading) => reading.pace.answerMs)),
    busyShare: frames > 0 ? (last.pace.busyTicks - first.pace.busyTicks) / frames : null,
    unanswered: last.unanswered - first.unanswered,
    live: last.stats!.live ?? null,
    collectableObjects: last.stats!.collectableObjects ?? null,
    garbageCollectionMs: last.stats!.garbageCollectionMs ?? null,
  };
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
  const { deps, run } = tools;
  const { options } = result;
  const problems: string[] = [];
  const losses = () => tools.play().snapshot().rendering?.presentation?.contextLosses ?? 0;
  let lossesBefore = losses();
  const stopReason = (): string | null => {
    if (deps.renderingContextLost?.() || losses() > lossesBefore) return "the graphics context was lost";
    return tools.playClosed() ? "Play closed" : null;
  };
  const setQuality = async () => {
    if (!options.quality) return;
    const line = `quality ${options.quality}`;
    deps.onProgress?.(`${sceneName}: running ${line}`);
    const command = await run(line);
    if (!command.success) problems.push(`Command ${line} failed: ${command.output || "no output"}`);
    const unsettled = await tools.settle();
    if (unsettled) problems.push(unsettled);
  };
  await setQuality();
  await run("collections on");
  const probes = options.probes !== false;
  const rowMs = options.rowSeconds * 1000;
  const count = soakRowCount(options);
  const started = deps.now();
  if (tools.load) result.load = { openedMs: tools.load.openedAt - started, playStartedMs: tools.load.playStartedAt - started, playLoadedMs: tools.load.playLoadedAt - started };
  const collections = (): FeatureTestSoakRow["collections"] => {
    const counted = tools.play().gameThread?.()?.collections ?? null, page = tools.pageCollections?.();
    return page ? { page: { ...page, fullAtMs: page.fullAtMs.map((at) => Math.round(at - started)) }, worker: counted?.worker ?? null } : counted;
  };
  let probeMs = 0;
  for (let index = 1; index <= count; index++) {
    if (options.restartPlayAtMinutes !== undefined && !result.restart && deps.now() - started >= options.restartPlayAtMinutes * 60_000) {
      deps.onProgress?.(`${sceneName}: starting Play again, before row ${index} of ${count}`);
      const restartedAt = deps.now();
      const failure = await tools.restartPlay();
      result.restart = { atMs: restartedAt - started, ms: deps.now() - restartedAt };
      if (failure) {
        result.ended = `${failure} ${soakClock(deps.now() - started)} into the soak`;
        problems.push(`The soak ended early: ${result.ended}; ${result.rows.length} of ${count} rows were measured.`);
        return problems;
      }
      // A session counts its own losses, and starts at its own tier.
      lossesBefore = losses();
      await setQuality();
      await run("collections on");
    }
    deps.onProgress?.(`${sceneName}: soaking, row ${index} of ${count}`);
    // Restarted per row, so its median is this window's.
    const gpuBusy = probes && (await run("gpubusy on")).success;
    const windowMs = Math.max(rowMs / 2, started + index * rowMs - deps.now() - probeMs);
    const stop = new AbortController();
    let ended = stopReason();
    let peakLag = 0;
    const game: PlayGameThread[] = [];
    const windowStarted = deps.now();
    const loopBefore = tools.play().snapshot().rendering?.engineLoop;
    let lastReadAt = windowStarted;
    const attribution: { from: number; log: FrameAttribution | null } = { from: 0, log: null };
    const sampled = ended ? null : await tools.sample(windowMs, stop.signal, () => {
      ended ??= stopReason();
      peakLag = Math.max(peakLag, deps.sceneHoldings?.().changeJournal?.maxLag ?? 0);
      const thread = tools.play().gameThread?.();
      if (thread) game.push(thread);
      lastReadAt = deps.now();
      if (!attribution.from && windowStarted + windowMs - lastReadAt <= SOAK_ATTRIBUTION_MS) {
        attribution.from = lastReadAt;
        try { attribution.log = deps.attributeFrames?.() ?? null; } catch { /* A browser that refuses the wrappers: unmeasured. */ }
      }
      if (ended) stop.abort();
    }).finally(() => { attribution.log?.stop(); });
    const longFrames = attribution.log?.read(attribution.from, deps.now()) ?? null;
    ended ??= stopReason();
    if (!sampled || ended) {
      result.ended = `${ended} ${soakClock(deps.now() - started)} into the soak`;
      problems.push(`The soak ended early: ${result.ended}; ${result.rows.length} of ${count} rows were measured.`);
      return problems;
    }
    const atMs = deps.now() - started;
    const rendering = tools.play().snapshot().rendering;
    const holdings = deps.sceneHoldings?.();
    const journal = holdings?.changeJournal;
    const memory = await deps.hostMemory?.().catch(() => null) ?? null;
    const device = await deps.hostState?.() ?? null;
    const probesStarted = deps.now();
    const gpuSyntheticMs = probes ? await tools.gpuSyntheticMs() : null;
    const cpuSyntheticMs = probes ? deps.cpuSyntheticLoad?.().minMs ?? null : null;
    probeMs = deps.now() - probesStarted;
    result.rows.push({
      atMs, frames: sampled.frames, cpuMs: sampled.cpuMs, gpuBusyMs: gpuBusy ? rendering?.gpuBusy?.medianMs ?? null : null,
      cpuSyntheticMs, gpuSyntheticMs, probeMs, device, appAvailableBytes: memory?.appAvailableBytes ?? null, deviceAvailableBytes: memory?.deviceAvailableBytes ?? null,
      collections: collections(),
      sceneObjects: holdings?.sceneObjects ?? null, changeJournal: journal ? { ...journal, peakLag: Math.max(peakLag, journal.maxLag) } : null,
      game: soakGame(game, lastReadAt - windowStarted), passMs: sampled.passMs, longFrames, pacing: framePacingWindow(loopBefore, rendering?.engineLoop),
      resolution: rendering ? `${rendering.width}x${rendering.height}@${rendering.scalingLevel.toFixed(2)}` : null,
    });
  }
  // The last row's step ends here, so it reaches the crash record too.
  deps.onProgress?.(`${sceneName}: soaked for ${soakClock(deps.now() - started)}`);
  await run("collections off");
  if (probes) await run("gpubusy off");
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
