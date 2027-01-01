import { TICK_TIMING_PHASE_LABELS, TICK_TIMING_PHASES, type TickTimingPhase } from "./performance-recorder";

/** What a game frame leaves of its frame interval for the browser, compositor and host (engine plan). */
export const FRAME_BUDGET_HEADROOM_MS = 1;
/** The least budget a frame gets, however short its interval. */
export const MIN_FRAME_BUDGET_MS = 2;
/** The interval a budget assumes before the game's frame rate is known: the 60 Hz baseline display. */
export const UNMEASURED_FRAME_INTERVAL_MS = 1000 / 60;

/** Play/export HUD stats channel rate so measuring does not perturb the tick. */
export const STATS_COMMAND_INTERVAL_MS = 200;

/**
 * What a game frame's logic and physics steps may spend, in milliseconds: the interval the game is paced at less
 * `FRAME_BUDGET_HEADROOM_MS` (15.67 at 60 Hz, 7.33 at 120 Hz), at least `MIN_FRAME_BUDGET_MS`. An interval that is
 * not known yet (0, null, not finite) counts as `UNMEASURED_FRAME_INTERVAL_MS`.
 */
export function gameFrameBudgetMs(frameIntervalMs: number | null | undefined): number {
  const interval = frameIntervalMs != null && frameIntervalMs > 0 && Number.isFinite(frameIntervalMs)
    ? frameIntervalMs : UNMEASURED_FRAME_INTERVAL_MS;
  return Math.max(MIN_FRAME_BUDGET_MS, interval - FRAME_BUDGET_HEADROOM_MS);
}

/** A frame's script plus physics time is past its budget (`gameFrameBudgetMs`). */
export function isFrameOverBudget(scriptMs: number, physicsMs: number, budgetMs: number): boolean {
  return scriptMs + physicsMs > budgetMs;
}

/** First sample always; then at most one stats command per interval. */
export function shouldEmitStatsCommand(nowMs: number, lastEmitMs: number | null): boolean {
  if (lastEmitMs === null) return true;
  return nowMs - lastEmitMs >= STATS_COMMAND_INTERVAL_MS;
}

/** What every host shows of a game's `stats` commands, with the frame rate the page itself measures. */
export interface GameStats {
  /** The rendered frame rate, which only the page knows. */
  fps: number;
  /** The game's tick index. */
  ticks: number;
  /** Mean script time per game frame. */
  scriptMs: number;
  /** Mean physics time per game frame, all of its steps. */
  physicsMs: number;
  /** The interval the game's frames are paced at (0 until measured), which sets the frame budget. */
  frameIntervalMs: number;
  /** Game frames and physics steps per second, and physics time per step, once the worker reports them. */
  framesPerSecond?: number;
  physicsStepsPerSecond?: number;
  physicsStepMs?: number;
  /** Snapshot publish time, apart from the tick's script and physics budget. */
  publishMs: number;
  /** Mean milliseconds per timed phase (`TICK_TIMING_PHASES`) and game frame, when the worker reports them. */
  phaseMs?: readonly number[];
  /** The slowest tick since the last command, which the budget graph draws. */
  worstTick?: StatsGraphSample;
  liveActors: number;
  snapshotCapacity: number;
  collectableObjects?: number;
  /** What Persistent State keeps of unloaded streamed Scenes, about; unset while it keeps none. */
  keptSceneBytes?: number;
  garbageCollectionMs?: number;
}

/** The parts of a `stats` command every host reads; `frameIntervalMs` is the host's. Its `fps` is the worker's own and never shown. */
export type GameStatsCommand = Pick<GameStats, "scriptMs" | "physicsMs" | "frameIntervalMs"> & Partial<GameStats>;

const known = <T extends object>(values: T): Partial<T> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<T>;

/** The game's own rates and object counts, each absent until reported. */
const reportedStats = (stats: Partial<GameStats> | undefined) => known({
  framesPerSecond: stats?.framesPerSecond,
  physicsStepsPerSecond: stats?.physicsStepsPerSecond,
  physicsStepMs: stats?.physicsStepMs,
  collectableObjects: stats?.collectableObjects,
  keptSceneBytes: stats?.keptSceneBytes,
  garbageCollectionMs: stats?.garbageCollectionMs,
  worstTick: stats?.worstTick,
});

/** Worker `stats` commands are the source of truth for the game's timings; the measured frame rate stays. */
export function mergeStatsCommand(previous: Partial<GameStats> | undefined, command: GameStatsCommand): GameStats {
  return {
    fps: previous?.fps ?? 0,
    ticks: command.ticks ?? previous?.ticks ?? 0,
    scriptMs: command.scriptMs,
    physicsMs: command.physicsMs,
    frameIntervalMs: command.frameIntervalMs,
    ...reportedStats(previous),
    ...reportedStats(command),
    publishMs: command.publishMs ?? 0,
    ...(command.phaseMs ? { phaseMs: command.phaseMs } : {}),
    liveActors: command.liveActors ?? previous?.liveActors ?? 0,
    snapshotCapacity: command.snapshotCapacity ?? previous?.snapshotCapacity ?? 0,
  };
}

/** The page's frame rate sample, with the frame interval it paces the game at, must not zero the worker's timings. */
export function mergeFpsSample(previous: Partial<GameStats> | undefined, fps: number, frameIntervalMs: number): GameStats {
  return {
    fps,
    ticks: previous?.ticks ?? 0,
    scriptMs: previous?.scriptMs ?? 0,
    physicsMs: previous?.physicsMs ?? 0,
    frameIntervalMs,
    ...reportedStats(previous),
    publishMs: previous?.publishMs ?? 0,
    ...(previous?.phaseMs ? { phaseMs: previous.phaseMs } : {}),
    liveActors: previous?.liveActors ?? 0,
    snapshotCapacity: previous?.snapshotCapacity ?? 0,
  };
}

/** Optional Stats sections enabled with `stat <group>`; the frame rate and frame time always show. */
export const STAT_GROUPS = ["unit", "memory", "draws", "threads"] as const;
export type StatGroup = (typeof STAT_GROUPS)[number];

export const STAT_GROUP_LABELS: Readonly<Record<StatGroup, string>> = {
  unit: "Timing (ms)",
  memory: "Memory",
  draws: "Rendering",
  threads: "Threads",
};

export function isStatGroup(name: unknown): name is StatGroup {
  return typeof name === "string" && (STAT_GROUPS as readonly string[]).includes(name);
}

/** Groups after `stat <name> on|off`, in display order; unknown names change nothing. */
export function nextStatGroups(
  groups: readonly StatGroup[],
  name: unknown,
  enabled: boolean,
): readonly StatGroup[] {
  if (!isStatGroup(name)) return groups;
  return STAT_GROUPS.filter((group) => group === name ? enabled : groups.includes(group));
}

/** The render timings Stats shows; a render package `RenderDiagnostics` satisfies it. */
export type StatsHudRendering = {
  cpuMs: number;
  /** The mean of the last rendered frames' CPU time, which `cpu` shows where present. */
  cpuMeanMs?: number | null;
  gpuMs: number | null;
  gpuStatus: string;
  width: number;
  height: number;
  shadowDrawCalls: number;
  readbackMs: number | null;
  autoLod: { meshes: number; reduced: number };
  /** The world view's last frame culled by occlusion; null or absent while it does not. */
  occlusion?: { tested: number; culled: number; triangles: number; ms: number; idle?: boolean; backOff?: number } | null;
  /** The last frame's Portals: the views it drew, and those seen but not drawn; null or absent without any. */
  portals?: { portals: number; views: number; nested: number; held: number; culled: Readonly<Record<string, number>> } | null;
  qualityLimits: readonly string[];
  /** Play: shaders first drawn since the scene presented, the frames that held them, and the programs its load compiled. */
  firstDraws?: { draws: number; loadCompiled: number; loadPrograms?: number; stalls: number; worstFrameMs: number } | null;
  /** The Engine's programs now, and the Material builds against the distinct programs they share. */
  programs?: { programs: number; materials: { builds: number; programs: number } } | null;
  /** The Engine's GPU backpressure: its `framesinflight` mode, frames queued now and renders skipped so far. */
  frameBackpressure?: { mode: "off" | 2 | 3; inFlight: number; skipped: number } | null;
  /** The world view's last drawn frame's draw calls by what drew them (objects, shadows, post, …), in display order. */
  drawPasses?: Readonly<Record<string, number>> | null;
};

/** What a host knows; an absent value leaves its metric out. */
export type StatsHudInput = {
  fps: number;
  /** Mean script time per game frame. */
  scriptMs: number;
  /** Mean physics time per game frame, over every step the frame ran. */
  physicsMs: number;
  /**
   * The interval the game's frames are paced at, in milliseconds (the frame cap on whole refresh intervals, else the
   * display's refresh interval); 0 or absent while it is not measured. Sets the budget (`gameFrameBudgetMs`).
   */
  frameIntervalMs?: number;
  /** Game frames (logic) run per second. */
  framesPerSecond?: number;
  /** Physics steps run per second: the Physics Rate while frames keep up. */
  physicsStepsPerSecond?: number;
  /** Mean physics time per step. */
  physicsStepMs?: number;
  /** Snapshot publish ms, apart from the script/physics tick budget. */
  publishMs?: number;
  /** Mean ms per timed phase, in `TICK_TIMING_PHASES` order; `stat unit` lists them. */
  phaseMs?: readonly number[];
  /** Accounted texture bytes in the resource cache. */
  memoryBytes?: number;
  jsHeapBytes?: number;
  appFootprintBytes?: number;
  appAvailableBytes?: number;
  systemAvailableBytes?: number;
  /** Desktop app: the GPU process (WebGL resources) and this window's renderer process. */
  gpuProcessBytes?: number;
  rendererProcessBytes?: number;
  geometryBytes?: number;
  /** Geometry bytes are past the render package's ceiling warning. */
  geometryHigh?: boolean;
  draws?: number;
  /** Draw calls are past the render package's ceiling warning. */
  drawsHigh?: boolean;
  meshCount?: number;
  textureCount?: number;
  rendering?: StatsHudRendering;
  bridgeMessagesPerSec?: number;
  liveActors?: number;
  snapshotCapacity?: number;
  ticks?: number;
  /** Create Object objects alive now (`stat memory`). */
  collectableObjects?: number;
  /** What Persistent State keeps of unloaded streamed Scenes, about; unset while it keeps none. */
  keptSceneBytes?: number;
  /** The last object collection pass (`stat memory`). */
  garbageCollectionMs?: number;
};

export type StatsHudMetric = {
  /** Stable across hosts; renderers derive their test hooks from it. */
  id: string;
  /** Before the number, at the line's start; a metric without one is a sentence, which wraps. */
  label?: string;
  text: string;
  /** Written right after `text`, quieter, with the space before it if it has one: ` ms`, ` MB`, `/s`. */
  unit?: string;
  /** The number behind `text`, for hooks that read it. */
  raw?: number;
  warn?: boolean;
  /** What belongs to this metric, on lines of their own set in under it. */
  parts?: readonly StatsHudMetric[];
};

export type StatsHudRow = {
  group: StatGroup;
  /** Empty when the host has nothing for the group; renderers show "unavailable". */
  metrics: readonly StatsHudMetric[];
};

export type StatsHudModel = {
  /** The frame rate against the rate the game is paced at; null until a frame rate is measured. */
  pace: "on-time" | "slow" | "late" | null;
  /** What a frame's script and physics may spend (`gameFrameBudgetMs` of `frameIntervalMs`). */
  budgetMs: number;
  overBudget: boolean;
  /** The frame time, which always stands beside the frame rate, then the opened panel's six numbers that say where it goes. */
  frame: readonly StatsHudMetric[];
  /** `stat <group>` sections in display order. */
  rows: readonly StatsHudRow[];
};

export function formatStatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ms = (value: number) => ({ text: value.toFixed(2), unit: " ms" });

/** Fewer decimals the longer it is, so a number beside another still fits its line in a frame that took seconds. */
const shortMs = (value: number) => value.toFixed(value < 100 ? 2 : value < 1000 ? 1 : 0);

/** The bytes with their unit apart from the number. */
function byteText(bytes: number): { text: string; unit: string } {
  const [text, unit] = formatStatBytes(bytes).split(" ") as [string, string];
  return { text, unit: ` ${unit}` };
}

function present(metrics: readonly (StatsHudMetric | null)[]): StatsHudMetric[] {
  return metrics.filter((metric): metric is StatsHudMetric => metric !== null);
}

function bytesMetric(id: string, label: string, bytes: number | undefined, warn?: boolean): StatsHudMetric | null {
  return bytes == null ? null : { id, label, ...byteText(bytes), raw: bytes, ...(warn ? { warn } : {}) };
}

/** A host's lower-case word as Stats writes it: `unsupported` → `Unsupported`. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Why a Portal's view was not drawn, by the renderer's reason. */
const PORTAL_CULL_LABELS: Readonly<Record<string, string>> = {
  closed: "Unlinked", behind: "Facing Away", outside: "Out of View", distant: "Too Far", small: "Too Small", occluded: "Hidden",
};

/** The passes that drew in the last frame, with their draw calls; null when none drew or the host has no split. */
function drawPassesMetric(passes: StatsHudRendering["drawPasses"]): StatsHudMetric | null {
  const drawn = Object.entries(passes ?? {}).filter(([, draws]) => draws > 0);
  if (!drawn.length) return null;
  return { id: "draw-passes", label: "Passes", text: "", parts: drawn.map(([pass, draws]) => ({ id: `draw-pass-${pass}`, label: sentence(pass), text: String(draws), raw: draws })) };
}

/** The main thread's time to draw a frame: the mean of the last ones where the host has it. */
const renderCpuMs = (rendering: StatsHudRendering) => rendering.cpuMeanMs ?? rendering.cpuMs;

/** What the last frame cost and drew, as the host's renderer reports it. */
function renderingMetrics(rendering: StatsHudRendering): (StatsHudMetric | null)[] {
  return [
    { id: "cpu", label: "CPU", ...ms(renderCpuMs(rendering)), raw: renderCpuMs(rendering) },
    { id: "gpu", label: "GPU", ...(rendering.gpuMs === null ? { text: sentence(rendering.gpuStatus) } : { ...ms(rendering.gpuMs), raw: rendering.gpuMs }) },
    { id: "shadows", label: "Shadows", text: String(rendering.shadowDrawCalls), raw: rendering.shadowDrawCalls },
    { id: "resolution", label: "Resolution", text: `${rendering.width} × ${rendering.height}` },
    rendering.readbackMs === null ? null : { id: "readback", label: "Readback", ...ms(rendering.readbackMs), raw: rendering.readbackMs },
    rendering.autoLod.meshes ? { id: "lod", label: "Reduced LOD", text: `${rendering.autoLod.reduced} / ${rendering.autoLod.meshes}` } : null,
    ...(rendering.frameBackpressure ? [
      { id: "frames-in-flight", label: "Frames in Flight", text: `${rendering.frameBackpressure.inFlight} / ${rendering.frameBackpressure.mode}` },
      { id: "frames-skipped", label: "Frames Skipped", text: String(rendering.frameBackpressure.skipped), raw: rendering.frameBackpressure.skipped },
    ] : []),
    drawPassesMetric(rendering.drawPasses),
    rendering.occlusion ? {
      id: "occlusion",
      label: "Occlusion",
      // Idle: backing off, as its last runs culled nothing; the counts are the last run's.
      text: rendering.occlusion.idle ? "Idle" : "On",
      parts: present([
        { id: "occlusion-culled", label: "Culled", text: `${rendering.occlusion.culled} / ${rendering.occlusion.tested}`, raw: rendering.occlusion.culled },
        { id: "occlusion-triangles", label: "Triangles", text: String(rendering.occlusion.triangles), raw: rendering.occlusion.triangles },
        { id: "occlusion-ms", label: "Time", ...ms(rendering.occlusion.ms), raw: rendering.occlusion.ms },
        rendering.occlusion.idle ? { id: "occlusion-runs", label: "Runs", text: `1 in ${(rendering.occlusion.backOff ?? 0) + 1}` } : null,
      ]),
    } : null,
    rendering.portals ? {
      id: "portals",
      label: "Portals",
      text: String(rendering.portals.portals),
      raw: rendering.portals.portals,
      parts: present([
        { id: "portals-views", label: "Views Drawn", text: String(rendering.portals.views), raw: rendering.portals.views },
        rendering.portals.nested ? { id: "portals-nested", label: "Through Others", text: String(rendering.portals.nested), raw: rendering.portals.nested } : null,
        rendering.portals.held ? { id: "portals-held", label: "Past the Limit", text: String(rendering.portals.held), raw: rendering.portals.held } : null,
        ...Object.entries(rendering.portals.culled).filter(([, count]) => count > 0).map(([reason, count]) => (
          { id: `portals-${reason}`, label: PORTAL_CULL_LABELS[reason] ?? reason, text: String(count), raw: count })),
      ]),
    } : null,
    rendering.firstDraws ? {
      id: "first-draws",
      label: "First Draws",
      text: String(rendering.firstDraws.draws),
      raw: rendering.firstDraws.draws,
      warn: rendering.firstDraws.stalls > 0,
      parts: present([
        { id: "first-draws-prepared", label: "Prepared at Load", text: String(rendering.firstDraws.loadCompiled), raw: rendering.firstDraws.loadCompiled },
        rendering.firstDraws.loadPrograms === undefined ? null
          : { id: "load-programs", label: "Load Programs", text: String(rendering.firstDraws.loadPrograms), raw: rendering.firstDraws.loadPrograms },
        { id: "first-draws-worst", label: "Worst Frame", text: rendering.firstDraws.worstFrameMs.toFixed(0), unit: " ms", raw: rendering.firstDraws.worstFrameMs, warn: rendering.firstDraws.stalls > 0 },
      ]),
    } : null,
    rendering.programs ? {
      id: "programs",
      label: "Programs",
      text: String(rendering.programs.programs),
      raw: rendering.programs.programs,
      parts: [
        { id: "material-builds", label: "Material Builds", text: String(rendering.programs.materials.builds), raw: rendering.programs.materials.builds },
        { id: "material-programs", label: "Material Programs", text: String(rendering.programs.materials.programs), raw: rendering.programs.materials.programs },
      ],
    } : null,
    rendering.qualityLimits.length ? {
      id: "quality-limits",
      label: "Reduced Quality",
      text: "",
      warn: true,
      parts: rendering.qualityLimits.map((limit, index) => ({ id: `quality-limit-${index}`, text: limit, warn: true })),
    } : null,
  ];
}

/** The phases Stats names shorter than a trace does, as its other lines are. */
const SHORT_PHASE_LABELS: Partial<Record<TickTimingPhase, string>> = { gameInstance: "Game", sceneSubsystems: "Subsystems", sceneSystems: "Systems", garbageCollection: "GC" };

function groupMetrics(group: StatGroup, input: StatsHudInput, budgetMs: number, overBudget: boolean): StatsHudMetric[] {
  switch (group) {
    case "unit":
      return present([
        { id: overBudget ? "over-budget" : "budget", label: overBudget ? "Over Budget" : "Budget",
          text: `${shortMs(input.scriptMs + input.physicsMs)} / ${budgetMs.toFixed(2)}`, raw: budgetMs, warn: overBudget },
        input.framesPerSecond == null ? null
          : { id: "frames-per-second", label: "Frames", text: String(Math.round(input.framesPerSecond)), unit: "/s", raw: input.framesPerSecond },
        input.physicsStepsPerSecond == null ? null
          : { id: "steps-per-second", label: "Steps", text: String(Math.round(input.physicsStepsPerSecond)), unit: "/s", raw: input.physicsStepsPerSecond },
        input.physicsStepMs == null ? null : { id: "step-ms", label: "Step Time", text: input.physicsStepMs.toFixed(2), raw: input.physicsStepMs },
        // Physics already stands among the leading numbers, beside the script time these phases add up to.
        ...(input.phaseMs?.length === TICK_TIMING_PHASES.length
          ? TICK_TIMING_PHASES.flatMap((phase, index) => {
            const value = input.phaseMs![index]!;
            return phase === "physics" ? [] : [{ id: `phase-${phase}`, label: SHORT_PHASE_LABELS[phase] ?? TICK_TIMING_PHASE_LABELS[phase], text: value.toFixed(2), raw: value }];
          })
          : []),
        input.publishMs == null ? null : { id: "publish-ms", label: "Snapshot", text: input.publishMs.toFixed(2), raw: input.publishMs },
      ]);
    case "memory":
      return present([
        bytesMetric("memory", "Textures", input.memoryBytes),
        bytesMetric("js-heap", "JS Heap", input.jsHeapBytes),
        bytesMetric("app-footprint", "App", input.appFootprintBytes),
        bytesMetric("app-headroom", "Headroom", input.appAvailableBytes),
        bytesMetric("system-memory", "Free", input.systemAvailableBytes),
        bytesMetric("renderer-process", "Renderer", input.rendererProcessBytes),
        bytesMetric("gpu-process", "GPU Process", input.gpuProcessBytes),
        bytesMetric("geo", "Geometry", input.geometryBytes, input.geometryHigh),
        bytesMetric("kept-scenes", "Kept Scenes", input.keptSceneBytes),
        input.collectableObjects == null ? null
          : { id: "objects", label: "Objects", text: String(input.collectableObjects), raw: input.collectableObjects },
        input.garbageCollectionMs == null ? null
          : { id: "gc", label: "GC", ...ms(input.garbageCollectionMs), raw: input.garbageCollectionMs },
      ]);
    case "draws":
      return present([
        input.draws == null ? null : { id: "draws", label: "Draw Calls", text: String(input.draws), raw: input.draws, warn: input.drawsHigh === true },
        input.meshCount == null ? null : { id: "meshes", label: "Meshes", text: String(input.meshCount), raw: input.meshCount },
        input.textureCount == null ? null : { id: "textures", label: "Textures", text: String(input.textureCount), raw: input.textureCount },
        ...(input.rendering ? renderingMetrics(input.rendering) : []),
      ]);
    case "threads":
      return present([
        input.bridgeMessagesPerSec == null ? null : { id: "bridge", label: "Messages", text: String(input.bridgeMessagesPerSec), unit: "/s", raw: input.bridgeMessagesPerSec },
        input.liveActors == null ? null : {
          id: "actors",
          label: "Actors",
          text: input.snapshotCapacity == null ? String(input.liveActors) : `${input.liveActors} / ${input.snapshotCapacity}`,
          raw: input.liveActors,
        },
        input.ticks == null ? null : { id: "ticks", label: "Ticks", text: String(input.ticks), raw: input.ticks },
      ]);
  }
}

/** Under nine tenths of the rate the game is paced at a frame rate is slow, and under six tenths late. */
function framePace(fps: number, frameIntervalMs: number | undefined): StatsHudModel["pace"] {
  const target = 1000 / (frameIntervalMs && frameIntervalMs > 0 ? frameIntervalMs : UNMEASURED_FRAME_INTERVAL_MS);
  if (fps <= 0) return null;
  if (fps >= target * 0.9) return "on-time";
  return fps >= target * 0.6 ? "slow" : "late";
}

/** Stats as every host shows it: the frame rate, the numbers that say where a frame goes, then one section per enabled `stat` group. */
export function statsHudModel(input: StatsHudInput, groups: readonly StatGroup[]): StatsHudModel {
  const budgetMs = gameFrameBudgetMs(input.frameIntervalMs);
  const overBudget = isFrameOverBudget(input.scriptMs, input.physicsMs, budgetMs);
  const { rendering } = input;
  /** What the game's textures and geometry take. */
  const assets = input.memoryBytes == null && input.geometryBytes == null ? null : (input.memoryBytes ?? 0) + (input.geometryBytes ?? 0);
  return {
    pace: framePace(input.fps, input.frameIntervalMs),
    budgetMs,
    overBudget,
    frame: present([
      { id: "frame-ms", text: input.fps > 0 ? (1000 / input.fps).toFixed(1) : "–", unit: " ms" },
      { id: "script-ms", label: "Script", ...ms(input.scriptMs), raw: input.scriptMs, warn: overBudget },
      { id: "physics-ms", label: "Physics", ...ms(input.physicsMs), raw: input.physicsMs, warn: overBudget },
      { id: "render-ms", label: "Render", ...(rendering ? ms(renderCpuMs(rendering)) : { text: "–" }) },
      { id: "gpu-ms", label: "GPU", ...(rendering?.gpuMs == null ? { text: "–" } : ms(rendering.gpuMs)) },
      { id: "key-draws", label: "Draws", text: input.draws == null ? "–" : String(input.draws), warn: input.drawsHigh === true },
      { id: "key-memory", label: "Memory", ...(assets === null ? { text: "–" } : byteText(assets)), warn: input.geometryHigh === true },
    ]),
    rows: STAT_GROUPS.filter((group) => groups.includes(group))
      .map((group) => ({ group, metrics: groupMetrics(group, input, budgetMs, overBudget) })),
  };
}

/**
 * A section's metrics as the blocks a renderer keeps whole when it breaks a column: those of a single line first, then
 * each metric with its parts.
 */
export function statsHudBlocks(metrics: readonly StatsHudMetric[]): readonly (readonly StatsHudMetric[])[] {
  const [lines, whole] = [metrics.filter((metric) => !metric.parts), metrics.filter((metric) => metric.parts)];
  return [lines, ...whole.map((metric) => [metric])];
}

/** One sample of the budget graph. */
export type StatsGraphSample = { scriptMs: number; physicsMs: number };

/** The budget graph's size in its own units: a bar per sample, its budget line below the top so an overrun shows. */
export const STATS_GRAPH = { samples: 52, step: 4, bar: 3, height: 24, budgetY: 6 } as const;
export const STATS_GRAPH_WIDTH = STATS_GRAPH.samples * STATS_GRAPH.step - (STATS_GRAPH.step - STATS_GRAPH.bar);
/** The graph's samples and the tick of the last one. */
export type StatsGraphHistory = { samples: readonly StatsGraphSample[]; ticks?: number };

/**
 * The history once `stats` arrived: with its slowest tick, since a single slow one is lost in the mean, and as it was
 * when no tick ran since, as in a pause or for a frame rate sample.
 */
export function nextGraphHistory(history: StatsGraphHistory, { worstTick, scriptMs, physicsMs, ticks }: Pick<GameStats, "worstTick" | "scriptMs" | "physicsMs"> & { ticks?: number }): StatsGraphHistory {
  if (ticks !== undefined && ticks === history.ticks) return history;
  return { samples: withGraphSample(history.samples, worstTick ?? { scriptMs, physicsMs }), ticks };
}

/** The graph's samples with `next` added, the oldest dropped once it is full. */
export function withGraphSample(samples: readonly StatsGraphSample[], next: StatsGraphSample): StatsGraphSample[] {
  return [...samples.slice(-(STATS_GRAPH.samples - 1)), next];
}

/**
 * The budget graph as SVG paths, newest sample at the right: each tick's script with its physics on top, or one bar
 * in `over` when they took more than the budget.
 */
export function statsGraphPaths(samples: readonly StatsGraphSample[], budgetMs: number): { script: string; physics: string; over: string } {
  const paths = { script: "", physics: "", over: "" };
  const { step, bar, height, budgetY } = STATS_GRAPH;
  const scale = (height - budgetY) / budgetMs;
  samples.forEach((sample, index) => {
    const x = (STATS_GRAPH.samples - samples.length + index) * step;
    const top = (value: number) => Number(Math.max(0, height - Math.max(0, value) * scale).toFixed(2));
    const total = sample.scriptMs + sample.physicsMs;
    const rect = (from: number, to: number) => (from > to ? `M${x} ${from}V${to}h${bar}V${from}z` : "");
    // A tick that took next to nothing still leaves a mark.
    const reach = Math.min(top(total), height - 1);
    if (total > budgetMs) paths.over += rect(height, reach);
    else {
      const split = Math.max(reach, Math.min(top(sample.scriptMs), height));
      paths.script += rect(height, split);
      paths.physics += rect(split, reach);
    }
  });
  return paths;
}

/** Shortest window the bridge message rate is measured over. */
const MESSAGE_RATE_WINDOW_MS = 200;

/** Bridge messages per second, re-measured over windows of at least `MESSAGE_RATE_WINDOW_MS`. */
export function createMessageRateMeter(now: () => number): {
  note: () => void;
  perSecond: () => number;
} {
  let count = 0;
  let windowStart = now();
  let rate = 0;
  const roll = () => {
    const time = now();
    const elapsed = time - windowStart;
    if (elapsed < MESSAGE_RATE_WINDOW_MS) return;
    rate = (count * 1000) / elapsed;
    count = 0;
    windowStart = time;
  };
  return {
    note() {
      count += 1;
      roll();
    },
    perSecond() {
      roll();
      return Math.round(rate);
    },
  };
}
