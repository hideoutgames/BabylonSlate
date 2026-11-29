import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type CDPSession, type Page } from "@playwright/test";
import type { FlyFrame, FlyThroughOptions, FlyThroughResult, FlyVec3 } from "../apps/editor/src/testing/flythrough-probe";
import {
  createFeatureTestProject,
  FEATURE_TEST_SCENES,
  openFeatureTestScene,
  seedEngineSettings,
  waitForTextureEncodes,
  waitForThumbnails,
  type FeatureTestSceneName,
} from "./feature-test-project";
import { clickPlayAndWaitForOverlay, runConsoleCommand } from "./play";
import { saveAllIfEnabled } from "./save-all";

/**
 * FeatureTest fly-through route for camera-motion stutter. Opt-in:
 * HAPTIC_PERF_FLYTHROUGH=1, through playwright.perf.config.ts only.
 *
 * Creates the Feature Test starter, then for each scene flies the editor
 * camera along a fixed path at fly speed (static warm-up, then the same path
 * HAPTIC_FLY_PASSES times) and records every rendered frame's discrete
 * events: new Effects, shader programs, buffers, texture uploads, material
 * and define invalidations, readiness probes, held frames, shadow-map churn,
 * shadow caster walks, enabled-light changes and visible-set churn. The report
 * ranks spike frames and the events they coincide with. Counts are
 * hardware-independent; times on software adapters are not device
 * performance. Never asserts frame rates. An editor flight starts once no
 * Content Browser thumbnail capture is queued or running (`waitForThumbnails`;
 * the wait is the flight's `thumbnailWaitMs`).
 *
 * Result shape, per flight (`scenes[<scene>]`, `scenes[<scene>:play]`; the raw
 * frames, log and totals under `raw`):
 * - Each frame (`FlyFrame`) is one Engine frame that drew the probed view. Its
 *   `c` counts only that frame's work for the view; `outside` counts the work
 *   since the previous frame outside the view's frames (between Engine frames,
 *   such as a command handler or a thumbnail capture on the shared Engine;
 *   Engine frames that did not draw the view; another FrameGraph, such as a
 *   capture's), never added to `c`. The visible set is the view's own graph's.
 *   `shadow.casterWalks` and `shadow.casterReads` count shadow caster walks
 *   and the casters they held, in whichever bucket they ran.
 * - `raw[...].totals` and `outsideTotals` sum the two buckets over the run; a
 *   phase summary's `totals` sums `c` and its `outside` sums `outside`.
 * - A log entry recorded outside the view's frames has `outside: true`; the
 *   grouped events list it under the phase `outside`.
 *
 * Env: HAPTIC_PERF_SCENES (comma list of main|world|lights|stress|2d; default main,world),
 *      HAPTIC_PERF_QUALITY (low|medium|high|ultra; default: the starter's High. Sets the project's Overall Quality in
 *        Project Settings. High and Ultra allow the starter's scene-wide Volumetric Lighting, which Medium skips),
 *      HAPTIC_RENDER_NATIVE_GPU=1 keeps the project's launch arguments (perf-gpu); otherwise the run launches
 *        with --enable-precise-memory-info alone,
 *      HAPTIC_FLY_SPEED (m/s, default 8, the editor's default fly speed), HAPTIC_FLY_PASSES (default 2),
 *      HAPTIC_FLY_WARMUP_MS (static hold before the first pass, default 5000), HAPTIC_PERF_SETTLE_MS (default 5000),
 *      HAPTIC_FLY_PATH (JSON array of [x, y, z] eye waypoints, applied to every selected scene),
 *      HAPTIC_FLY_PROFILE=1 (CDP CPU profile of the passes; the passes as a whole (frame i -1) and each spike frame
 *        list their hottest functions), HAPTIC_FLY_PROFILE_DIR (absolute directory that also receives each
 *        flight's raw `<scene>-<editor|play>.cpuprofile`, for DevTools),
 *      HAPTIC_FLY_VERIFY_SCOPED=1 (Play flights follow each scoped readiness probe with a whole one that must agree,
 *        counted as graph.scopedMismatches),
 *      HAPTIC_FLY_PLAY (comma list of the selected scenes to fly again in overlay Play with the free camera,
 *        `freecam`; main-scene Play does not finish loading on software GL),
 *      HAPTIC_PERF_VIEWPORT_CAP (Engine Settings viewport frame cap; default 60),
 *      HAPTIC_PERF_SCALING (Engine Settings hardware scaling level, e.g. 2 to cut software fill cost),
 *      HAPTIC_PERF_LABEL, HAPTIC_PERF_OUT (absolute path that also receives the JSON report).
 */
const ENABLED = process.env.HAPTIC_PERF_FLYTHROUGH === "1";
const number = (name: string, fallback: number, min = 0) => {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(value) && value >= min ? value : fallback;
};
const QUALITIES = ["low", "medium", "high", "ultra"] as const;
const QUALITY = QUALITIES.find((level) => level === process.env.HAPTIC_PERF_QUALITY) ?? null;
const NATIVE_GPU = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
const SPEED = number("HAPTIC_FLY_SPEED", 8, 0.5);
const PASSES = number("HAPTIC_FLY_PASSES", 2, 1);
const WARMUP_MS = number("HAPTIC_FLY_WARMUP_MS", 5_000);
const SETTLE_MS = number("HAPTIC_PERF_SETTLE_MS", 5_000);
const PROFILE = process.env.HAPTIC_FLY_PROFILE === "1";
/** The longest wait for the thumbnail queue before an editor flight. */
const THUMBNAIL_WAIT_MS = 20 * 60_000;
const PROFILE_DIR = process.env.HAPTIC_FLY_PROFILE_DIR ?? null;
const VERIFY_SCOPED = process.env.HAPTIC_FLY_VERIFY_SCOPED === "1";
const sceneList = (value: string) =>
  value
    .split(",")
    .map((scene) => scene.trim())
    .filter((scene): scene is FeatureTestSceneName => scene in FEATURE_TEST_SCENES);
const SCENES = sceneList(process.env.HAPTIC_PERF_SCENES ?? "main,world");
const PLAY_SCENES = sceneList(process.env.HAPTIC_FLY_PLAY ?? "");

/**
 * Eye paths at about 4 to 13 m over the ground, each 25 to 30 s at 8 m/s.
 * Main: east through every zone of the first row (Effects, Meshes And
 * Materials, hub, Lights And Shadows, Render Targets), then north-west into
 * Animation. World: south-west shore, hill, puddle, lake, up the river,
 * across the island to the moorings, the Ocean presents and the dry dock.
 * Lights: two loops around the 48-light grid.
 */
const DEFAULT_PATHS: Partial<Record<FeatureTestSceneName, FlyVec3[]>> = {
  main: [[-84, 4, -3], [84, 4, -3], [84, 5, 18], [40, 5, 30]],
  world: [[-60, 8, -40], [-36, 9, -22], [-28, 6, -8], [-10, 5, 14], [-30, 13, 26], [0, 8, 20], [30, 5, 6], [44, 5, -14], [20, 5, -26]],
  lights: [[-16, 3, -6], [16, 3, -6], [16, 3, 20], [-16, 3, 20], [-16, 3, -6], [16, 3, -6], [16, 3, 20], [-16, 3, 20], [-16, 3, -6]],
};

function pathFor(scene: FeatureTestSceneName): FlyVec3[] | null {
  if (process.env.HAPTIC_FLY_PATH) return JSON.parse(process.env.HAPTIC_FLY_PATH) as FlyVec3[];
  return DEFAULT_PATHS[scene] ?? null;
}

if (!NATIVE_GPU)
  test.use({
    launchOptions: {
      args: ["--enable-precise-memory-info"],
    },
  });

type ViewportHost = {
  __hapticViewportTest: {
    flyThrough: (options: FlyThroughOptions) => Promise<FlyThroughResult>;
  };
};
type PlayHost = {
  __hapticPlayTest?: {
    flyThrough: (options: FlyThroughOptions) => Promise<FlyThroughResult>;
    tickIndex: () => number;
    verifyScopedReadinessProbes: (enabled: boolean) => void;
  };
};

/** Project Settings > Rendering: the Overall Quality the run asks for. */
async function applyProjectRendering(page: Page): Promise<void> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-rendering").click();
  if (QUALITY) {
    const scalability = page.getByTestId("settings-modal").getByRole("button", { name: "Scalability", exact: true });
    if ((await scalability.getAttribute("aria-expanded")) !== "true") await scalability.click();
    await page.getByLabel("Overall Quality", { exact: true }).click();
    await page.getByRole("option", { name: QUALITY[0]!.toUpperCase() + QUALITY.slice(1), exact: true }).click();
  }
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

// ---------------------------------------------------------------------------
// Analysis (Node side, so changing it never rebuilds the editor bundle)

type Distribution = { samples: number; median: number | null; p95: number | null; max: number | null; mean: number | null };

function distribution(values: number[]): Distribution {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const at = (fraction: number) => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? null;
  const round = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);
  return {
    samples: sorted.length,
    median: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted.at(-1) ?? null),
    mean: round(sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null),
  };
}

type AnnotatedFrame = FlyFrame & { longTaskMs: number; heapDropMb: number };

function annotate(result: FlyThroughResult): AnnotatedFrame[] {
  let previousHeap: number | null = null;
  let previousSize: string | null = null;
  return result.frames.map((frame) => {
    let longTaskMs = 0;
    for (const [start, duration] of result.longTasks) {
      const overlap = Math.min(frame.end, start + duration) - Math.max(frame.begin, start);
      if (overlap > 0) longTaskMs += overlap;
    }
    const heapDropMb = previousHeap !== null && frame.heapMb !== null && frame.heapMb < previousHeap - 0.5 ? previousHeap - frame.heapMb : 0;
    if (frame.heapMb !== null) previousHeap = frame.heapMb;
    const counters = { ...frame.c };
    if (heapDropMb > 0) counters["heap.drop"] = 1;
    if (frame.activeAdded + frame.activeRemoved > 0) counters["visible.churn"] = frame.activeAdded + frame.activeRemoved;
    const size = `${frame.size[0]}x${frame.size[1]}@${frame.scaling}`;
    if (previousSize !== null && size !== previousSize) counters["size.changed"] = 1;
    previousSize = size;
    return { ...frame, c: counters, longTaskMs: Math.round(longTaskMs), heapDropMb: Math.round(heapDropMb * 10) / 10 };
  });
}

/** Counters that mark discrete work, as opposed to steady per-frame traffic. */
const EVENT_KEYS = [
  "effect.new", "gl.link", "gl.compile", "gl.createTexture",
  "gl.texUpload", "gl.createBuffer", "mat.dirty.light", "mat.dirty.texture", "mat.dirty.attributes", "mat.dirty.misc",
  "mat.markDirty", "defines.processed", "defines.light", "ready.false", "graph.strictChecks", "graph.builds", "view.held",
  "shadow.init", "shadow.dispose", "shadow.moved", "shadow.attached", "shadow.detached", "lights.changed", "heap.drop",
  "nodeMaterial.build", "defines.lightDisposed", "frameGraph.dispose", "frameGraph.buildAsync", "size.changed", "effect.release",
];

function summarizePhase(frames: AnnotatedFrame[]) {
  const totals: Record<string, number> = {};
  const framesWith: Record<string, number> = {};
  const outside: Record<string, number> = {};
  for (const frame of frames) {
    for (const [key, value] of Object.entries(frame.c)) {
      totals[key] = Math.round(((totals[key] ?? 0) + value) * 10) / 10;
      framesWith[key] = (framesWith[key] ?? 0) + 1;
    }
    for (const [key, value] of Object.entries(frame.outside)) outside[key] = Math.round(((outside[key] ?? 0) + value) * 10) / 10;
  }
  const seconds = frames.length > 1 ? (frames.at(-1)!.end - frames[0]!.begin) / 1000 : 0;
  return {
    frames: frames.length,
    seconds: Math.round(seconds * 10) / 10,
    fps: seconds > 0 ? Math.round((frames.length / seconds) * 10) / 10 : null,
    intervalMs: distribution(frames.flatMap((frame) => (frame.intervalMs === null ? [] : [frame.intervalMs]))),
    cpuMs: distribution(frames.map((frame) => frame.cpuMs)),
    copyMs: distribution(frames.map((frame) => frame.copyMs)),
    longTaskMs: Math.round(frames.reduce((sum, frame) => sum + frame.longTaskMs, 0)),
    activeMeshes: distribution(frames.map((frame) => frame.activeMeshes)),
    drawCalls: distribution(frames.map((frame) => frame.drawCalls)),
    heapMb: distribution(frames.flatMap((frame) => (frame.heapMb === null ? [] : [frame.heapMb]))),
    totals,
    framesWith,
    outside,
  };
}

/** Frames whose main-thread cost stands out from the phase median. */
function spikeFrames(frames: AnnotatedFrame[], limit = 15) {
  const median = distribution(frames.map((frame) => frame.cpuMs)).median ?? 0;
  const threshold = Math.max(median * 1.75, median + 25);
  return {
    medianCpuMs: median,
    thresholdMs: Math.round(threshold),
    count: frames.filter((frame) => frame.cpuMs > threshold).length,
    top: frames
      .filter((frame) => frame.cpuMs > threshold)
      .sort((a, b) => b.cpuMs - a.cpuMs)
      .slice(0, limit)
      .map((frame) => ({
        i: frame.i, phase: frame.phase, cpuMs: frame.cpuMs, intervalMs: frame.intervalMs, pos: frame.pos,
        longTaskMs: frame.longTaskMs, heapDropMb: frame.heapDropMb, activeMeshes: frame.activeMeshes,
        events: Object.fromEntries(Object.entries(frame.c).filter(([key]) => EVENT_KEYS.includes(key) || key.startsWith("view.") || key.startsWith("graph."))),
      })),
  };
}

/** For each event kind: frames carrying it, their mean cost against frames without it, and its share of spikes. */
function correlate(frames: AnnotatedFrame[]) {
  const median = distribution(frames.map((frame) => frame.cpuMs)).median ?? 0;
  const threshold = Math.max(median * 1.75, median + 25);
  const spikes = frames.filter((frame) => frame.cpuMs > threshold);
  const mean = (list: AnnotatedFrame[]) => (list.length ? Math.round(list.reduce((sum, frame) => sum + frame.cpuMs, 0) / list.length) : null);
  const rows: Record<string, { frames: number; meanCpuWith: number | null; meanCpuWithout: number | null; spikesWith: number }> = {};
  for (const key of EVENT_KEYS) {
    const withKey = frames.filter((frame) => (frame.c[key] ?? 0) > 0);
    if (!withKey.length) continue;
    rows[key] = {
      frames: withKey.length,
      meanCpuWith: mean(withKey),
      meanCpuWithout: mean(frames.filter((frame) => !(frame.c[key] ?? 0))),
      spikesWith: spikes.filter((frame) => (frame.c[key] ?? 0) > 0).length,
    };
  }
  return { spikes: spikes.length, quietSpikes: spikes.filter((frame) => !EVENT_KEYS.some((key) => (frame.c[key] ?? 0) > 0)).length, rows };
}

/** Effects group by shader family (digits folded: node materials name effects by build id). */
function logGroupKey(entry: FlyThroughResult["log"][number]): string {
  if (entry.kind === "effect" || entry.kind === "nodeMaterial.build" || entry.kind === "effect.release")
    return entry.detail.split(" @ ")[0]!.split(" #")[0]!.replace(/\d+/g, "#");
  // Light-define marks group by caller, which identifies what moved the light set.
  if (entry.kind === "defines.light") return `${entry.detail} ${(entry.stack ?? "").split(" | ").slice(0, 8).join(" | ")}`;
  return entry.detail;
}

/** Group log entries by kind and source, so repeated churn reads as one line with a count, its phases and frames. */
function groupLog(result: FlyThroughResult, frames: AnnotatedFrame[]) {
  const phaseOf = new Map(frames.map((frame) => [frame.i, frame.phase] as const));
  const groups = new Map<string, { kind: string; detail: string; count: number; phases: Record<string, number>; frames: number[]; stack?: string }>();
  for (const entry of result.log) {
    const key = `${entry.kind}\u0000${logGroupKey(entry)}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { kind: entry.kind, detail: entry.detail.slice(0, 400), count: 0, phases: {}, frames: [] }));
    group.count += 1;
    const phase = entry.outside ? "outside" : (phaseOf.get(entry.frame) ?? "outside");
    group.phases[phase] = (group.phases[phase] ?? 0) + 1;
    if (group.frames.length < 12) group.frames.push(entry.frame);
    if (!group.stack && entry.stack) group.stack = entry.stack;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------------------
// Optional CPU profile, aligned to page time with a named marker.

type CpuProfile = {
  nodes: Array<{ id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }; children?: number[] }>;
  startTime: number;
  samples: number[];
  timeDeltas: number[];
};

async function profileMarker(page: Page): Promise<number> {
  return page.evaluate(() => {
    const started = performance.now();
    function haptic_flythrough_profile_marker() {
      let sink = 0;
      while (performance.now() - started < 40) sink += Math.sqrt(sink + 1);
      return sink;
    }
    haptic_flythrough_profile_marker();
    return started;
  });
}

function profileHotspots(profile: CpuProfile, markerPageMs: number, windows: Array<{ i: number; begin: number; end: number }>) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node] as const));
  const parent = new Map<number, number>();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const times: number[] = [];
  let time = profile.startTime;
  for (const delta of profile.timeDeltas) times.push((time += delta));
  const label = (id: number) => {
    const frame = nodes.get(id)!.callFrame;
    const file = frame.url ? frame.url.replace(/^.*\//, "") : "";
    return `${frame.functionName || "(anonymous)"}${file ? ` ${file}:${frame.lineNumber + 1}:${frame.columnNumber + 1}` : ""}`;
  };
  const markerSample = profile.samples.findIndex((id) => {
    for (let current: number | undefined = id; current !== undefined; current = parent.get(current))
      if (nodes.get(current)?.callFrame.functionName === "haptic_flythrough_profile_marker") return true;
    return false;
  });
  if (markerSample < 0) return { aligned: false, frames: [] };
  // Profile microseconds → page milliseconds.
  const offset = times[markerSample]! / 1000 - markerPageMs;
  const frames = windows.map((window) => {
    const self = new Map<string, number>();
    const inclusive = new Map<string, number>();
    let total = 0;
    for (let index = 0; index < profile.samples.length; index += 1) {
      const at = times[index]! / 1000 - offset;
      if (at < window.begin || at > window.end) continue;
      const weight = (profile.timeDeltas[index + 1] ?? profile.timeDeltas[index] ?? 0) / 1000;
      total += weight;
      const leaf = profile.samples[index]!;
      self.set(label(leaf), (self.get(label(leaf)) ?? 0) + weight);
      const seen = new Set<string>();
      for (let current: number | undefined = leaf; current !== undefined; current = parent.get(current)) {
        const name = label(current);
        if (seen.has(name) || name.startsWith("(root)")) continue;
        seen.add(name);
        inclusive.set(name, (inclusive.get(name) ?? 0) + weight);
      }
    }
    const top = (map: Map<string, number>, count: number) =>
      [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, ms]) => `${Math.round(ms)}ms ${name}`);
    return { i: window.i, sampledMs: Math.round(total), self: top(self, 12), inclusive: top(inclusive, 25) };
  });
  return { aligned: true, frames };
}

// ---------------------------------------------------------------------------

async function flyScene(page: Page, cdp: CDPSession, scene: FeatureTestSceneName, host: "editor" | "play") {
  const waypoints = pathFor(scene);
  if (!waypoints) throw new Error(`No fly-through path for ${scene}; set HAPTIC_FLY_PATH.`);
  // Captures share the Engine; Play pauses them, so only an editor flight waits for the queue. A new project captures
  // every asset, which takes minutes on a software adapter.
  const thumbnailWaitMs = host === "editor" ? await waitForThumbnails(page, THUMBNAIL_WAIT_MS) : 0;
  const options: FlyThroughOptions = { waypoints, speed: SPEED, passes: PASSES, warmupMs: WARMUP_MS };
  let markerPageMs = 0;
  if (PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
    await cdp.send("Profiler.start");
    markerPageMs = await profileMarker(page);
  }
  const result = await page.evaluate(
    ({ flight, play }) =>
      play
        ? (globalThis as unknown as PlayHost).__hapticPlayTest!.flyThrough(flight)
        : (globalThis as unknown as ViewportHost).__hapticViewportTest.flyThrough(flight),
    { flight: options, play: host === "play" },
  );
  const profile = PROFILE ? ((await cdp.send("Profiler.stop")).profile as unknown as CpuProfile) : null;
  if (PROFILE) await cdp.send("Profiler.disable");
  if (profile && PROFILE_DIR) {
    mkdirSync(PROFILE_DIR, { recursive: true });
    writeFileSync(path.join(PROFILE_DIR, `${scene}-${host}.cpuprofile`), JSON.stringify(profile));
  }
  const frames = annotate(result);
  const phases = [...new Set(frames.map((frame) => frame.phase))];
  const passFrames = frames.filter((frame) => frame.phase.startsWith("pass"));
  const spikes = spikeFrames(passFrames);
  // The passes as one window (i -1): what every frame costs, beside what the spike frames add.
  const passWindow = passFrames.length ? [{ i: -1, begin: passFrames[0]!.begin, end: passFrames.at(-1)!.end }] : [];
  return {
    result,
    frames,
    summary: {
      thumbnailWaitMs,
      adapter: result.adapter,
      caps: result.caps,
      pathLength: result.pathLength,
      speed: result.speed,
      lights: result.lights,
      qualityLimitsBefore: result.qualityLimitsBefore,
      qualityLimitsAfter: result.qualityLimitsAfter,
      phases: Object.fromEntries(phases.map((phase) => [phase, summarizePhase(frames.filter((frame) => frame.phase === phase))])),
      spikes,
      correlation: correlate(passFrames),
      events: groupLog(result, frames).slice(0, 150),
      profile: profile
        ? profileHotspots(profile, markerPageMs, [...passWindow, ...spikes.top.map((spike) => frames.find((frame) => frame.i === spike.i)!)])
        : null,
      instrumented: result.instrumented,
    },
  };
}

/** Overlay Play with the free camera, flown along the editor path. */
async function flyPlay(page: Page, cdp: CDPSession, scene: FeatureTestSceneName) {
  const started = Date.now();
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("play-blocked-dialog")).toHaveCount(0);
  await expect(page.getByTestId("scene-loading-dialog")).toBeHidden({ timeout: 300_000 });
  await expect(page.getByTestId("play-canvas")).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.tickIndex() ?? -1), { timeout: 300_000 })
    .toBeGreaterThan(30);
  const playBootMs = Date.now() - started;
  await runConsoleCommand(page, "freecam");
  // Each scoped readiness probe is followed by a whole one that must agree (`graph.scopedMismatches`).
  if (VERIFY_SCOPED) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyScopedReadinessProbes(true));
  await page.waitForTimeout(SETTLE_MS);
  const flight = await flyScene(page, cdp, scene, "play");
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
  return { playBootMs, ...flight };
}

test.skip(!ENABLED, "FeatureTest fly-through route; set HAPTIC_PERF_FLYTHROUGH=1 to run it.");

test("FeatureTest fly-through route", async ({ page }, testInfo) => {
  test.setTimeout(30 * 60_000 + THUMBNAIL_WAIT_MS + (SCENES.length + PLAY_SCENES.length) * (PASSES * 60_000 + WARMUP_MS + SETTLE_MS + 300_000));
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await seedEngineSettings(page, (settings) => {
    // The route measures the editor viewport while it sits idle; full rate keeps runs comparable.
    settings.viewportIdleHalfRate = false;
    if (process.env.HAPTIC_PERF_VIEWPORT_CAP) settings.viewportFrameCap = number("HAPTIC_PERF_VIEWPORT_CAP", 60, 10);
    if (process.env.HAPTIC_PERF_SCALING) settings.hardwareScalingLevel = number("HAPTIC_PERF_SCALING", 1, 0.25);
    if (PLAY_SCENES.length) settings.debuggerDefaults.overlayConsole = true;
  });
  const cdp = await page.context().newCDPSession(page);
  const createToInteractiveMs = await createFeatureTestProject(page);
  await waitForTextureEncodes(page);
  if (QUALITY) {
    await applyProjectRendering(page);
    // The quality is a project setting: save it now, before any scene changes.
    await saveAllIfEnabled(page, 300_000);
  }

  const scenes: Record<string, unknown> = {};
  const raw: Record<string, unknown> = {};
  const report = () => ({
    qualification:
      "Per-frame event counts during a scripted editor fly-through. Counts are hardware-independent; times on software adapters are not device performance. Compare runs on the same machine and build only. No frame-rate assertion.",
    label: process.env.HAPTIC_PERF_LABEL ?? null,
    browserProject: testInfo.project.name,
    browserVersion: page.context().browser()?.version() ?? null,
    env: { SCENES, PLAY_SCENES, QUALITY, NATIVE_GPU, SPEED, PASSES, WARMUP_MS, SETTLE_MS, PROFILE,
      VIEWPORT_CAP: process.env.HAPTIC_PERF_VIEWPORT_CAP ?? null, SCALING: process.env.HAPTIC_PERF_SCALING ?? null },
    createToInteractiveMs,
    scenes,
    pageErrors,
  });
  // Written after every scene, so a later failure keeps the finished flights.
  const writeReport = () => {
    const body = JSON.stringify({ ...report(), raw }, null, 1);
    writeFileSync(testInfo.outputPath("feature-test-flythrough.json"), body);
    if (process.env.HAPTIC_PERF_OUT) {
      mkdirSync(path.dirname(process.env.HAPTIC_PERF_OUT), { recursive: true });
      writeFileSync(process.env.HAPTIC_PERF_OUT, body);
    }
  };
  for (const scene of SCENES) {
    // Save All would bake audio reverb on software GL for minutes, so edits a flight left behind are
    // discarded when the next scene opens.
    const { readyMs, loadRetries } = await openFeatureTestScene(page, scene, undefined, { discardUnsaved: true });
    await page.waitForTimeout(SETTLE_MS);
    const { frames, summary, result } = await flyScene(page, cdp, scene, "editor");
    scenes[scene] = { sceneReadyMs: readyMs, loadRetries, ...summary };
    raw[scene] = { frames, log: result.log, longTasks: result.longTasks, totals: result.totals, outsideTotals: result.outsideTotals };
    // Best effort: a screenshot of a directly presented view can stall on a software adapter.
    await page.getByTestId("viewport-canvas").screenshot({ path: testInfo.outputPath(`${scene}-flythrough-end.png`), timeout: 30_000 })
      .catch(() => undefined);
    if (PLAY_SCENES.includes(scene)) {
      const play = await flyPlay(page, cdp, scene);
      scenes[`${scene}:play`] = { playBootMs: play.playBootMs, ...play.summary };
      raw[`${scene}:play`] = { frames: play.frames, log: play.result.log, longTasks: play.result.longTasks, totals: play.result.totals, outsideTotals: play.result.outsideTotals };
    }
    writeReport();
  }

  writeReport();
  await testInfo.attach("feature-test-flythrough", { body: JSON.stringify(report(), null, 1), contentType: "application/json" });
  console.log(`[feature-test-flythrough] ${JSON.stringify(report())}`);

  expect(SCENES.length).toBeGreaterThan(0);
  expect(pageErrors).toEqual([]);
});
