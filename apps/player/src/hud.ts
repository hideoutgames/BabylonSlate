import {
  isStatGroup,
  nextStatGroups,
  STAT_GROUP_LABELS,
  STATS_GRAPH,
  STATS_GRAPH_WIDTH,
  statsGraphPaths,
  statsHudModel,
  withGraphSample,
  type StatGroup,
  type StatsGraphSample,
  type StatsHudMetric,
  type StatsHudRendering,
} from "@haptic/debugger";
import {
  audioDebugOverlayText,
  audioStats,
  drawCallCeilingWarning,
  drawOcclusionOverlay,
  geometryByteCeilingWarning,
  PLAY_AUDIO_UNLOCK_HINT,
  shouldShowPlayAudioUnlockHint,
} from "@haptic/render";

export type PlayerHudStats = {
  lightsDebugText?: string | null;
  /** `showocclusion`: the occlusion buffer to draw (null while culling is off) and its caption; null while off. */
  occlusionOverlay?: { buffer: { width: number; height: number; depth: Float32Array } | null; text: string } | null;
  ticks: number;
  fps: number;
  /** Mean script time per game frame. */
  scriptMs: number;
  /** Mean physics time per game frame, all of its steps. */
  physicsMs: number;
  /** The interval the game's frames are paced at (0 until measured), which sets the frame budget. */
  frameIntervalMs?: number;
  framesPerSecond?: number;
  physicsStepsPerSecond?: number;
  physicsStepMs?: number;
  /** Snapshot publish ms from the worker, apart from the script/physics tick. */
  publishMs?: number;
  /** The last tick's ms per timed phase, for `stat unit`. */
  phaseMs?: readonly number[];
  draws: number;
  geometryBytes?: number;
  /** Accounted texture bytes; sampled only while Stats shows. */
  memoryBytes?: number;
  meshCount?: number;
  textureCount?: number;
  /** Sampled only while Stats shows. */
  rendering?: StatsHudRendering;
  bridgeMessagesPerSec?: number;
  liveActors?: number;
  snapshotCapacity?: number;
  collectableObjects?: number;
  garbageCollectionMs?: number;
  /** Real JS heap (Chromium/Electron); absent on WKWebView. */
  jsHeapBytes?: number;
  /** Host app-process footprint on iOS; excludes the WebContent process. */
  appFootprintBytes?: number;
  /** Bytes until jetsam would kill the app process (iOS). */
  appAvailableBytes?: number;
  /** Device-wide free + inactive + purgeable memory (iOS). */
  systemAvailableBytes?: number;
};

function frameRates(framesPerSecond: number | undefined, physicsStepsPerSecond: number | undefined, physicsStepMs: number | undefined) {
  return {
    ...(framesPerSecond === undefined ? {} : { framesPerSecond }),
    ...(physicsStepsPerSecond === undefined ? {} : { physicsStepsPerSecond }),
    ...(physicsStepMs === undefined ? {} : { physicsStepMs }),
  };
}

function lifetimeStats(collectableObjects: number | undefined, garbageCollectionMs: number | undefined) {
  return {
    ...(collectableObjects === undefined ? {} : { collectableObjects }),
    ...(garbageCollectionMs === undefined ? {} : { garbageCollectionMs }),
  };
}

/** Worker `stats` commands are the source of truth for script/physics/publish ms; `frameIntervalMs` is the host's. */
export function applyWorkerPlayerStats(
  previous: PlayerHudStats | undefined,
  command: {
    ticks?: number;
    fps?: number;
    scriptMs: number;
    physicsMs: number;
    frameIntervalMs: number;
    framesPerSecond?: number;
    physicsStepsPerSecond?: number;
    physicsStepMs?: number;
    publishMs?: number;
    phaseMs?: readonly number[];
    liveActors?: number;
    snapshotCapacity?: number;
    collectableObjects?: number;
    garbageCollectionMs?: number;
  },
): PlayerHudStats {
  return {
    ticks: command.ticks ?? previous?.ticks ?? 0,
    fps: previous?.fps ?? 0,
    scriptMs: command.scriptMs,
    physicsMs: command.physicsMs,
    frameIntervalMs: command.frameIntervalMs,
    ...frameRates(command.framesPerSecond ?? previous?.framesPerSecond, command.physicsStepsPerSecond ?? previous?.physicsStepsPerSecond,
      command.physicsStepMs ?? previous?.physicsStepMs),
    publishMs: command.publishMs ?? 0,
    ...(command.phaseMs ? { phaseMs: command.phaseMs } : {}),
    draws: previous?.draws ?? 0,
    geometryBytes: previous?.geometryBytes,
    liveActors: command.liveActors ?? previous?.liveActors ?? 0,
    snapshotCapacity:
      command.snapshotCapacity ?? previous?.snapshotCapacity ?? 0,
    ...lifetimeStats(command.collectableObjects ?? previous?.collectableObjects, command.garbageCollectionMs ?? previous?.garbageCollectionMs),
    jsHeapBytes: previous?.jsHeapBytes,
    appFootprintBytes: previous?.appFootprintBytes,
    appAvailableBytes: previous?.appAvailableBytes,
    systemAvailableBytes: previous?.systemAvailableBytes,
  };
}

/** Main-thread FPS sample (with the host's paced frame interval) must not zero worker timings. */
export function applyPlayerFpsSample(
  previous: PlayerHudStats | undefined,
  fps: number,
  frameIntervalMs: number,
): PlayerHudStats {
  return {
    ticks: previous?.ticks ?? 0,
    fps,
    scriptMs: previous?.scriptMs ?? 0,
    physicsMs: previous?.physicsMs ?? 0,
    frameIntervalMs,
    ...frameRates(previous?.framesPerSecond, previous?.physicsStepsPerSecond, previous?.physicsStepMs),
    publishMs: previous?.publishMs ?? 0,
    ...(previous?.phaseMs ? { phaseMs: previous.phaseMs } : {}),
    draws: previous?.draws ?? 0,
    geometryBytes: previous?.geometryBytes,
    liveActors: previous?.liveActors ?? 0,
    snapshotCapacity: previous?.snapshotCapacity ?? 0,
    ...lifetimeStats(previous?.collectableObjects, previous?.garbageCollectionMs),
    jsHeapBytes: previous?.jsHeapBytes,
    appFootprintBytes: previous?.appFootprintBytes,
    appAvailableBytes: previous?.appAvailableBytes,
    systemAvailableBytes: previous?.systemAvailableBytes,
  };
}

const HUD_STYLE = "display:flex;flex-flow:column wrap;align-content:flex-start;gap:6px;max-height:calc(100dvh - 24px);";
const WIDE = "width:240px;";
const CARD = "box-sizing:border-box;max-width:calc(100vw - 16px);padding:6px 10px;border:1px solid rgba(255,255,255,0.1);border-radius:8px;background:rgba(16,16,16,0.85);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);color:#eee;font:11px/16px system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;";
const GRID = "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:12px;";
const MUTED = "color:rgba(238,238,238,0.6);";
const WARN = "color:#f87171;";

const PACE_COLORS = { "on-time": "inherit", slow: "#fbbf24", late: "#f87171" } as const;
const GRAPH_COLORS = { script: "#6d9df5", physics: "#c4568c", over: "#f87171" } as const;

/** Preview/export Stats, matching Play: the plain frame rate, or with a `stat <group>` section the tick against its budget and the numbers too. */
export function mountPlayerHud(
  element: HTMLElement,
  options: { bundleDebugger: boolean; visible?: boolean },
): {
  setStats: (stats: PlayerHudStats) => void;
  applyCommand: (command: { type: string; enabled?: unknown; name?: unknown }) => boolean;
  /** Whether Stats shows more than the plain frame rate, so the host reads the rest only then. */
  detailed: () => boolean;
} {
  if (!options.bundleDebugger) {
    element.hidden = true;
    return { setStats: () => {}, applyCommand: () => false, detailed: () => false };
  }
  element.hidden = options.visible === false;
  const doc = element.ownerDocument;
  // Panel styles live on a child so the host element's `hidden` still applies.
  const panel = doc.createElement("div");
  panel.style.cssText = HUD_STYLE;
  element.replaceChildren(panel);
  let groups: readonly StatGroup[] = [];
  let latest: PlayerHudStats = { ticks: 0, fps: 0, scriptMs: 0, physicsMs: 0, draws: 0, liveActors: 0, snapshotCapacity: 0 };
  let history: readonly StatsGraphSample[] = [];
  /** A name with its number at the end of its half of the line, or of the whole line. */
  const metric = ({ id, label, text, warn, span }: StatsHudMetric) => {
    const line = doc.createElement("div");
    line.style.cssText = `display:flex;min-width:0;column-gap:6px;${span ? "grid-column:span 2;" : ""}${span === "text" ? "flex-direction:column;white-space:normal;" : "align-items:baseline;justify-content:space-between;"}${warn ? WARN : ""}`;
    line.dataset.metric = id;
    if (label) {
      const name = doc.createElement("span");
      name.style.cssText = `overflow:hidden;text-overflow:ellipsis;${warn ? "" : MUTED}`;
      const swatch = id === "script-ms" ? GRAPH_COLORS.script : id === "physics-ms" ? GRAPH_COLORS.physics : null;
      if (swatch) {
        const mark = doc.createElement("span");
        mark.style.cssText = `display:inline-block;width:6px;height:6px;margin-right:4px;border-radius:1px;vertical-align:middle;background:${swatch};`;
        name.append(mark);
      }
      name.append(label);
      line.append(name);
    }
    const value = doc.createElement("span");
    value.style.cssText = span === "text" ? "" : "flex-shrink:0;";
    value.textContent = text;
    line.append(value);
    return line;
  };
  const section = (group: StatGroup, metrics: readonly StatsHudMetric[]) => {
    const block = doc.createElement("div");
    block.dataset.stat = group;
    block.style.cssText = CARD + WIDE;
    const name = doc.createElement("div");
    name.style.cssText = "font-weight:600;";
    name.textContent = STAT_GROUP_LABELS[group];
    block.append(name);
    if (metrics.length) {
      const grid = doc.createElement("div");
      grid.style.cssText = GRID;
      grid.append(...metrics.map(metric));
      block.append(grid);
    } else {
      const none = doc.createElement("div");
      none.style.cssText = MUTED;
      none.textContent = "Unavailable";
      block.append(none);
    }
    return block;
  };
  /** Every recent tick against the dashed budget line, newest at the right. */
  const graph = (budgetMs: number) => {
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${STATS_GRAPH_WIDTH} ${STATS_GRAPH.height}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.style.cssText = "display:block;width:100%;height:24px;margin:4px 0;";
    svg.dataset.stat = "graph";
    const paths = statsGraphPaths(history, budgetMs);
    for (const key of ["script", "physics", "over"] as const) {
      const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", paths[key]);
      path.setAttribute("fill", GRAPH_COLORS[key]);
      svg.append(path);
    }
    const budget = doc.createElementNS("http://www.w3.org/2000/svg", "line");
    for (const [name, value] of Object.entries({
      x1: 0, x2: STATS_GRAPH_WIDTH, y1: STATS_GRAPH.budgetY, y2: STATS_GRAPH.budgetY,
      stroke: "rgba(255,255,255,0.35)", "stroke-dasharray": "3 3", "vector-effect": "non-scaling-stroke",
    })) budget.setAttribute(name, String(value));
    svg.append(budget);
    return svg;
  };
  // A hidden panel keeps sampling but builds nothing until it is shown.
  const render = () => {
    if (element.hidden) return;
    const stats = latest;
    const model = statsHudModel({
      ...stats,
      geometryHigh: stats.geometryBytes != null && geometryByteCeilingWarning(stats.geometryBytes) !== null,
      drawsHigh: drawCallCeilingWarning(stats.draws) !== null,
    }, groups);
    element.dataset.fps = String(Math.round(stats.fps));
    element.dataset.ticks = String(stats.ticks);
    element.dataset.groups = groups.join(" ");
    element.dataset.budgetMs = model.budgetMs.toFixed(2);
    const header = doc.createElement("div");
    header.style.cssText = "display:flex;align-items:baseline;justify-content:space-between;column-gap:12px;";
    const fps = doc.createElement("span");
    fps.dataset.stat = "fps";
    const fpsValue = doc.createElement("span");
    fpsValue.style.cssText = `margin-right:4px;font-size:16px;line-height:20px;font-weight:600;color:${PACE_COLORS[model.pace]};`;
    fpsValue.textContent = stats.fps.toFixed(0);
    const fpsUnit = doc.createElement("span");
    fpsUnit.style.cssText = MUTED;
    fpsUnit.textContent = "FPS";
    fps.append(fpsValue, fpsUnit);
    const [frameTime, ...numbers] = model.frame;
    header.append(fps);
    if (frameTime) {
      const time = metric(frameTime);
      time.style.cssText += MUTED;
      header.append(time);
    }
    const key = doc.createElement("div");
    key.dataset.stat = "numbers";
    key.style.cssText = GRID;
    key.append(...numbers.map(metric));
    const main = doc.createElement("div");
    // The plain frame rate, or with a section its card.
    main.style.cssText = CARD + (groups.length ? WIDE : "width:fit-content;");
    main.append(header, ...(groups.length ? [graph(model.budgetMs), key] : []));
    panel.replaceChildren(main, ...model.rows.map(({ group, metrics }) => section(group, metrics)));
  };
  const setStats = (stats: PlayerHudStats) => {
    latest = stats;
    history = withGraphSample(history, { scriptMs: stats.scriptMs, physicsMs: stats.physicsMs });
    render();
  };
  render();
  return {
    setStats,
    detailed: () => !element.hidden && groups.length > 0,
    applyCommand(command) {
      if (command.type === "setShowFps") {
        element.hidden = command.enabled !== true;
        render();
        return true;
      }
      if (command.type === "setStat" && isStatGroup(command.name)) {
        groups = nextStatGroups(groups, command.name, command.enabled === true);
        if (command.enabled === true) element.hidden = false;
        render();
        return true;
      }
      return false;
    },
  };
}

export function mountPlayerDebuggerOverlays(
  parent: HTMLElement,
  options: {
    bundleDebugger: boolean;
    lightsDebugText?: () => string | null;
    occlusionOverlay?: () => PlayerHudStats["occlusionOverlay"];
  },
): () => void {
  if (!options.bundleDebugger) return () => {};
  const debugEl = document.createElement("pre");
  debugEl.dataset.testid = "audio-debug-overlay";
  debugEl.style.cssText =
    "position:fixed;bottom:8px;right:8px;margin:0;max-width:28rem;max-height:12rem;overflow:hidden;color:#fff;font:12px/1.4 ui-monospace,monospace;pointer-events:none;white-space:pre;background:rgba(0,0,0,0.55);padding:8px;border-radius:6px;";
  const lightsEl = document.createElement("pre");
  lightsEl.dataset.testid = "lights-debug-overlay";
  lightsEl.style.cssText = debugEl.style.cssText + "top:48px;bottom:auto;white-space:pre-wrap;";
  // `showocclusion`: a 2D canvas of the occlusion buffer and its caption; it compiles nothing.
  const occlusionEl = document.createElement("div");
  occlusionEl.dataset.testid = "occlusion-debug-overlay";
  occlusionEl.style.cssText = debugEl.style.cssText + "left:8px;right:auto;";
  const occlusionCanvas = document.createElement("canvas");
  occlusionCanvas.style.cssText = "display:block;width:256px;height:128px;image-rendering:pixelated;";
  const occlusionCaption = document.createElement("div");
  occlusionEl.append(occlusionCanvas, occlusionCaption);
  const hint = document.createElement("p");
  hint.dataset.testid = "play-audio-unlock-hint";
  hint.style.cssText =
    "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);margin:0;color:#fff;font:12px/1.4 ui-sans-serif,system-ui,sans-serif;pointer-events:none;display:none;";
  parent.appendChild(hint);
  let raf = 0;
  // Sampling is cheap; the DOM changes only when an overlay's content does, so
  // empty overlays cost no layout work.
  let shownLightText: string | null = null;
  let shownDebugText: string | null = null;
  let shownHint = false;
  const tick = () => {
    const lightText = options.lightsDebugText?.() ?? null;
    if (lightText !== shownLightText) {
      shownLightText = lightText;
      if (lightText === null) lightsEl.remove();
      else { lightsEl.textContent = lightText; if (!lightsEl.parentNode) parent.appendChild(lightsEl); }
    }
    const occlusion = options.occlusionOverlay?.() ?? null;
    if (!occlusion) occlusionEl.remove();
    else {
      if (occlusion.buffer) drawOcclusionOverlay(occlusionCanvas, occlusion.buffer);
      occlusionCanvas.style.display = occlusion.buffer ? "block" : "none";
      if (occlusionCaption.textContent !== occlusion.text) occlusionCaption.textContent = occlusion.text;
      if (!occlusionEl.parentNode) parent.appendChild(occlusionEl);
    }
    const debugText = audioDebugOverlayText(audioStats);
    if (debugText !== shownDebugText) {
      shownDebugText = debugText;
      if (debugText === null) {
        debugEl.remove();
        debugEl.textContent = "";
      } else {
        debugEl.textContent = debugText;
        if (!debugEl.parentNode) parent.appendChild(debugEl);
      }
    }
    const showHint = shouldShowPlayAudioUnlockHint(audioStats);
    if (showHint !== shownHint) {
      shownHint = showHint;
      hint.style.display = showHint ? "block" : "none";
      hint.textContent = showHint ? PLAY_AUDIO_UNLOCK_HINT : "";
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    debugEl.remove();
    lightsEl.remove();
    occlusionEl.remove();
    hint.remove();
  };
}
