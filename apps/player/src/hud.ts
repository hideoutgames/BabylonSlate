import {
  isStatGroup,
  nextStatGroups,
  STAT_GROUP_LABELS,
  STATS_GRAPH,
  STATS_GRAPH_WIDTH,
  STATS_HUD_CSS,
  statsGraphPaths,
  statsHudBlocks,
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
  audioUnlockHint,
  drawCallCeilingWarning,
  drawOcclusionOverlay,
  geometryByteCeilingWarning,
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

/** The graph's color for the number, shown before its name. */
const METRIC_KEY: Readonly<Record<string, string>> = { "script-ms": "script", "physics-ms": "physics" };

const SVG = "http://www.w3.org/2000/svg";

/** Stats' stylesheet (`STATS_HUD_CSS`), once in the page however often a game starts in it. */
function installHudStyle(doc: Document): void {
  if (doc.querySelector("style[data-stats-hud]")) return;
  const style = doc.createElement("style");
  style.dataset.statsHud = "";
  style.textContent = STATS_HUD_CSS;
  doc.head.append(style);
}

/** Writes only what a sample changed, so the lines that kept their text cost the page nothing. */
function write(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function arrange(parent: Element, children: readonly Element[]): void {
  if (parent.childNodes.length === children.length && children.every((child, index) => parent.childNodes[index] === child)) return;
  parent.replaceChildren(...children);
}

/**
 * Preview/export Stats, matching Play: the plain frame rate, or with a `stat <group>` section the tick against its budget
 * and the numbers too. Each element is made once and kept, so a sample writes texts instead of building the panel again.
 */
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
  installHudStyle(doc);
  // Panel styles live on a child so the host element's `hidden` still applies.
  const panel = doc.createElement("div");
  panel.className = "stats-hud";
  // The host's height, which the page gives it (`#player-stats`): its columns wrap where the room above the prints ends.
  panel.style.height = "100%";
  element.replaceChildren(panel);
  let groups: readonly StatGroup[] = [];
  let latest: PlayerHudStats = { ticks: 0, fps: 0, scriptMs: 0, physicsMs: 0, draws: 0, liveActors: 0, snapshotCapacity: 0 };
  let history: readonly StatsGraphSample[] = [];
  const kept = new Map<string, HTMLElement>();
  /** The element `key` names, made the first time. */
  const keep = (key: string, tag: string, className: string, make?: (element: HTMLElement) => void) => {
    let found = kept.get(key);
    if (!found) {
      found = doc.createElement(tag);
      found.className = className;
      make?.(found);
      kept.set(key, found);
    }
    return found;
  };
  /** A name with its number at the end of the line. */
  const line = (owner: string, { id, label, text, unit, warn }: StatsHudMetric, part = false) => {
    const key = `${owner}/${id}`;
    const row = keep(key, "div", `stats-hud-line${part ? " stats-hud-part" : ""}${label === undefined ? " stats-hud-prose" : ""}`, (made) => { made.dataset.metric = id; });
    row.toggleAttribute("data-warn", warn === true);
    if (label === undefined) {
      write(row, text);
      return row;
    }
    const name = keep(`${key}/label`, "span", "stats-hud-label", (made) => { if (METRIC_KEY[id]) made.dataset.key = METRIC_KEY[id]; });
    const number = keep(`${key}/text`, "span", "");
    const value = keep(`${key}/value`, "span", "stats-hud-value");
    write(name, label);
    write(number, text);
    if (unit) {
      const after = keep(`${key}/unit`, "span", "stats-hud-unit");
      write(after, unit);
      arrange(value, [number, after]);
    } else arrange(value, [number]);
    arrange(row, [name, value]);
    return row;
  };
  const lines = (owner: string, metrics: readonly StatsHudMetric[]) =>
    metrics.flatMap((metric) => [line(owner, metric), ...(metric.parts ?? []).map((item) => line(owner, item, true))]);
  const section = (group: StatGroup, metrics: readonly StatsHudMetric[]) => {
    const root = keep(group, "div", "stats-hud-section", (made) => { made.dataset.stat = group; });
    const title = keep(`${group}/title`, "div", "stats-hud-title", (made) => { made.textContent = STAT_GROUP_LABELS[group]; });
    const none = () => keep(`${group}/none`, "div", "stats-hud-none", (made) => { made.textContent = "Unavailable"; });
    arrange(root, statsHudBlocks(metrics).map((block, index) => {
      const made = keep(`${group}/block/${index === 0 ? "" : block[0]!.id}`, "div", "stats-hud-block");
      arrange(made, [...(index === 0 ? [title] : []), ...(metrics.length ? lines(group, block) : [none()])]);
      return made;
    }));
    return root;
  };
  /** Every recent tick against the dashed budget line, newest at the right. */
  const graph = doc.createElementNS(SVG, "svg");
  graph.setAttribute("viewBox", `0 0 ${STATS_GRAPH_WIDTH} ${STATS_GRAPH.height}`);
  graph.setAttribute("preserveAspectRatio", "none");
  graph.setAttribute("class", "stats-hud-graph");
  graph.dataset.stat = "graph";
  const bars = (["script", "physics", "over"] as const).map((name) => {
    const path = doc.createElementNS(SVG, "path");
    path.setAttribute("class", `stats-hud-${name}`);
    return { name, path };
  });
  const budgetLine = doc.createElementNS(SVG, "line");
  for (const [name, value] of Object.entries({ x1: 0, x2: STATS_GRAPH_WIDTH, y1: STATS_GRAPH.budgetY, y2: STATS_GRAPH.budgetY })) budgetLine.setAttribute(name, String(value));
  graph.append(...bars.map(({ path }) => path), budgetLine);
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
    const open = groups.length > 0;
    panel.toggleAttribute("data-open", open);
    const [frameTime, ...numbers] = model.frame;
    const fps = keep("fps", "span", "stats-hud-fps", (made) => { made.dataset.stat = "fps"; });
    if (model.pace === null) delete fps.dataset.pace;
    else if (fps.dataset.pace !== model.pace) fps.dataset.pace = model.pace;
    write(fps, `${stats.fps.toFixed(0)} FPS`);
    const time = keep("time", "span", "stats-hud-time");
    write(time, frameTime ? `${frameTime.text}${frameTime.unit ?? ""}` : "");
    const header = keep("header", "div", "stats-hud-header", (made) => made.append(fps, time));
    const main = keep("main", "div", "stats-hud-block stats-hud-main");
    if (open) {
      const paths = statsGraphPaths(history, model.budgetMs);
      for (const { name, path } of bars) path.setAttribute("d", paths[name]);
      const key = keep("numbers", "div", "", (made) => { made.dataset.stat = "numbers"; });
      arrange(key, lines("numbers", numbers));
      arrange(main, [header, graph, key]);
    } else arrange(main, [header]);
    arrange(panel, [main, ...model.rows.map(({ group, metrics }) => section(group, metrics))]);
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
  let raf = 0;
  // Sampling is cheap; the DOM changes only when an overlay's content does, so
  // empty overlays cost no layout work.
  let shownLightText: string | null = null;
  let shownDebugText: string | null = null;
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
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    debugEl.remove();
    lightsEl.remove();
    occlusionEl.remove();
  };
}

/** A Preview Build's audio hint, drawn as Play draws its own. Exported games never mount it. */
export function mountPreviewAudioHint(parent: HTMLElement): () => void {
  const hint = document.createElement("p");
  hint.dataset.testid = "play-audio-unlock-hint";
  hint.setAttribute("role", "status");
  hint.style.cssText =
    "position:fixed;z-index:40;bottom:calc(env(safe-area-inset-bottom) + 24px);left:50%;transform:translateX(-50%);box-sizing:border-box;max-width:calc(100% - 24px);margin:0;padding:6px 12px;border:1px solid rgba(255,255,255,0.2);border-radius:8px;background:rgba(17,17,17,0.86);color:#fff;font:500 14px/20px ui-sans-serif,system-ui,sans-serif;text-align:center;pointer-events:none;";
  let raf = 0;
  const tick = () => {
    const text = audioUnlockHint(audioStats);
    if (text === null) hint.remove();
    else {
      if (hint.textContent !== text) hint.textContent = text;
      if (!hint.parentNode) parent.appendChild(hint);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    hint.remove();
  };
}
