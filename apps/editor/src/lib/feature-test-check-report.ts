import type { FramePacingWindow } from "../services/frame-pacing-window";
import {
  ADD_ONE_CAP_MS,
  BENCHMARK_FRAME_CAP,
  breakdownAdditivity,
  breakdownDelta,
  breakdownOverCap,
  breakdownSaturation,
  breakdownStep,
  breakdownWarmupDrift,
  FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD,
  counterStats,
  FEATURE_TEST_BENCHMARK_PROFILES,
  frameBound,
  heldShare,
  isBreakdownBaseline,
  livePreserve,
  meanFrameMs,
  profileComparison,
  profileCpuSlow,
  profileCpuSyntheticDrift,
  profileDrift,
  profileFrameState,
  PROFILE_CPU_SLOW_SHARE,
  profileRanking,
  profileStep,
  PROFILE_CONTROL_VIEW,
  PROFILE_HOLD_MARGIN,
  PROFILE_HOLD_WINDOW_MS,
  SATURATED_SHARE,
  settingsChanges,
  type BaselineDelta,
  type FeatureTestBreakdownInfo,
  type FeatureTestBreakdownMethod,
  type FeatureTestBenchmarkSample,
  type FeatureTestCheckReport,
  type FeatureTestCheckResources,
  type FeatureTestCheckSceneResult,
  type FeatureTestStoppedSession,
  type FeatureTestAutomationInfo,
  type FeatureTestCheckNarrowing,
  type FeatureTestDeviceStates,
  type FeatureTestFrameCap,
  type ProfileComparison,
  type SampledGpuProbe,
  type CounterStats,
  type FrameStats,
  type PlayCounters,
  type PlayPresentation,
  type WebGlCallSample,
} from "../services/feature-test-check";
import type { HostDeviceState } from "@haptic/vfs";
import { soakClock, soakRowCount, soakSummary, type FeatureTestSoakResult, type FeatureTestSoakRow, type SoakSpread, type SoakTrend } from "../services/feature-test-soak";
import { DRAW_PASSES, type OverlayAloneReason, type RenderDiagnostics, type SceneReadinessDirtyReason, type WebGlCallGroup } from "@haptic/render";
import { clipText, formatDiagnosticEnvironment, type DiagnosticEnvironment } from "./diagnostic-info";
import { LONG_FRAME_CAUSES, type LongFrameAttribution, type LongFrameCause } from "../services/frame-attribution";

export type FeatureTestCheckEnvironment = DiagnosticEnvironment;

const LONG_FRAME_LABELS: Record<LongFrameCause, string> = {
  render: "render", frame: "other rAF", timer0: "timer 0", timer16: "timer 16", timer250: "timer 250", timer500: "timer 500",
  timer2000: "timer 2000", timer: "other timer", worker: "worker", port: "port", commit: "DOM commit", none: "none of ours",
};

/**
 * A window's long frames a second, of about three display intervals and of four or more, each split by what ran in
 * them: `3x 0.4/s (none of ours 0.3, render 0.1); 4+x 5.2/s (none of ours 4.8, timer 250 0.4)`.
 */
export function longFramesText(longFrames: LongFrameAttribution): string {
  const seconds = longFrames.ms / 1000;
  const rate = (count: number) => (seconds > 0 ? count / seconds : 0).toFixed(1);
  const part = (counts: LongFrameAttribution["three"]) => {
    const causes = LONG_FRAME_CAUSES.filter((cause) => counts[cause]);
    const total = causes.reduce((sum, cause) => sum + counts[cause]!, 0);
    return total ? `${rate(total)}/s (${causes.map((cause) => `${LONG_FRAME_LABELS[cause]} ${rate(counts[cause]!)}`).join(", ")})` : "0/s";
  };
  return `3x ${part(longFrames.three)}; 4+x ${part(longFrames.four)}`;
}

/** The legend of a long frames line. */
const LONG_FRAMES_LEGEND = "long frames = animation frames a second lasting about 3 (3x), and 4 or more (4+x), 60 Hz display intervals, each counted under the callbacks of ours that ran longest in it (render = the Engine's render callback; other rAF = other animation frame callbacks; timer 0/16/250/500/2000 = timer callbacks by their delay in ms; other timer = any other delay; worker = the game worker's messages; port = other message ports, the GPU probes' among them) when ours ran at least half of its time past one interval; else under DOM commit when the page's DOM changed in it (React's commits, which are not wrapped); else under none of ours (garbage collection, the browser's own work, or a main thread waiting on the GPU process or another process). Callbacks are timed only while the Check runs, without allocating; Safari's clock steps in about 1 ms, so each callback's time is read to the millisecond";
type FirstDraws = NonNullable<FeatureTestCheckSceneResult["play"]["firstDraws"]>;
type LongFrame = FirstDraws["longest"][number];

const MAX_LOG_LINES = 8;
const MAX_LONG_FRAMES = 4;
const MODE_LABELS = { quick: "Quick", full: "Full", benchmark: "Benchmark", breakdown: "Breakdown", profile: "Profile", soak: "Soak" } as const;

const clip = clipText;

function s(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Counts by pass, most first: `shadows 12, objects 5`; empty without any. */
function firstDrawPasses(passes: FirstDraws["passes"] | null | undefined): string {
  return Object.entries(passes ?? {}).map(([pass, count]) => [pass, Math.round(count)] as const).filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]).map(([pass, count]) => `${pass} ${count}`).join(", ");
}

type Programs = NonNullable<FeatureTestBenchmarkSample["programs"]>;

/**
 * The Engine's programs: each one cost a compile, and one never drawn cost it for nothing so far. `by first pass` says
 * which of a view's passes the drawn ones belong to. Then the Material compiler's builds against the distinct programs
 * they share, the builds that adopted another's program and the rebuilds that compiled their own program again.
 */
function programsText(programs: Programs): string {
  const passes = firstDrawPasses(programs.passes);
  const materials = programs.materials;
  return `${programs.programs} on the Engine; ${programs.neverDrawn} never drawn; ${programs.shaders} shaders, at most ${programs.mostVariants} programs of one${passes ? `; by first pass: ${passes}` : ""}` +
    `; Material builds ${materials.builds} on ${materials.programs} programs (${materials.adopted} adopted one, ${materials.sameShaderRebuilds} rebuilt unchanged)`;
}

/**
 * A frame's CPU time with its draws, clears and uniform uploads stubbed, against the normal frame's: how much of a
 * frame is the engine's own work and the state it sets, and, per draw call, what each side costs. Null where it was
 * not measured.
 */
function cpuWithoutDrawsText(counters: PlayCounters | null | undefined): string | null {
  const without = counters?.cpuMsWithoutDraws?.median, cpu = counters?.cpuMs?.median;
  if (without === undefined || cpu === undefined || cpu <= 0) return null;
  const draws = counters?.draws?.median ?? 0;
  const perDraw = draws > 0
    ? `; per draw call ${Math.round(without / draws * 1000)} µs without and ${Math.round(Math.max(0, cpu - without) / draws * 1000)} µs for the draw`
    : "";
  return `${without.toFixed(1)} ms of ${cpu.toFixed(1)} ms a frame (${Math.round(without / cpu * 100)}%); draws, clears and uniform uploads take the rest${perDraw}`;
}

/** A frame's CPU time with the Engine's frame-end fence off, against the normal frame's; null where not measured. */
function cpuWithoutFrameFenceText(counters: PlayCounters | null | undefined): string | null {
  const without = counters?.cpuMsWithoutFrameFence?.median, cpu = counters?.cpuMs?.median;
  if (without === undefined || cpu === undefined) return null;
  return `${without.toFixed(1)} ms of ${cpu.toFixed(1)} ms (framesinflight off for ${counters!.cpuMsWithoutFrameFence!.samples} reads, then restored)`;
}

/** How each WebGL call group reads in a report. */
const WEBGL_GROUP_LABELS: Record<WebGlCallGroup, string> = {
  fenceSync: "fenceSync", clientWaitSync: "clientWaitSync", getSyncParameter: "getSyncParameter", getError: "getError",
  checkFramebufferStatus: "checkFramebufferStatus", readPixels: "readPixels", getParameter: "getParameter",
  reads: "other reads", draws: "draws", clears: "clears+blits", uniforms: "uniforms", uploads: "uploads", other: "other",
};

/**
 * Where a frame's main-thread time went inside WebGL: `9.8 ms a frame in WebGL of 31.4 ms cpu (3 windows, 40 frames
 * each); fenceSync 2.10 (1); ...`, each group's ms (calls) per frame; groups with no call left out.
 */
export function webGlCallsText(sample: WebGlCallSample): string {
  const groups = (Object.keys(WEBGL_GROUP_LABELS) as WebGlCallGroup[]).flatMap((group) => {
    const entry = sample.groups[group];
    if (!entry || entry.calls <= 0) return [];
    return [`${WEBGL_GROUP_LABELS[group]} ${entry.ms.toFixed(2)} (${entry.calls >= 10 ? Math.round(entry.calls) : entry.calls.toFixed(1)})`];
  });
  const cpu = sample.cpuMs !== null ? ` of ${sample.cpuMs.toFixed(1)} ms cpu` : "";
  return `${sample.totalMs.toFixed(1)} ms a frame in WebGL${cpu} (${sample.windows} windows, ${Math.round(sample.frames)} frames each); ${groups.join("; ")}`;
}

/** The legend of a WebGL calls line. */
const WEBGL_CALLS_LEGEND = "WebGL calls: every call on the game view's context timed on the main thread, ms (calls) per rendered frame: each window of at least 1 s summed and divided by its frames, the median of the windows (Safari's clock steps in about 1 ms, so only sums are read); a call that returns a value waits in WebKit until the GPU process has taken every earlier call; other reads = the other get*, is* and check* calls; uploads = buffer and texture data and storage; other = every other call (binds, state, creates); the end-of-frame present is not a context call and is not counted; the timing's own cost is in the cpu figure";

/** When the Engine drew Play's frames (`RenderDiagnostics.engineLoop.framePhase`), after "frames drawn". */
const FRAME_PHASE_TEXT = { afterUpdate: "after the browser's update", animationFrame: "in the animation frame" } as const;

/** `timer, 16.67 ms, 0 changes, 30.1/s, late 1.2 ms (0%)`: how Play waited for its frames (`PACING_LEGEND`); `-` unread. */
export function pacingText(pacing: FramePacingWindow | null | undefined): string {
  if (!pacing) return "-";
  const parts = [pacing.pacing === "timer" ? "timer" : "every frame", pacing.refreshMs > 0 ? `${pacing.refreshMs.toFixed(2)} ms` : "unmeasured", `${pacing.replaced} changes`];
  if (pacing.askedPerSecond !== null) parts.push(`${pacing.askedPerSecond.toFixed(1)}/s`);
  if (pacing.timerLateMs !== null) parts.push(`late ${pacing.timerLateMs.toFixed(1)} ms (${Math.round((pacing.lateTimerShare ?? 0) * 100)}%)`);
  return parts.join(", ");
}

const PACING_LEGEND = "pacing = how Play waited for its frames as the window ended (timer: under a frame cap, for one animation frame each; every frame), the display's refresh interval it paces a cap on, how often that was replaced in the window, the animation frames it asked for per second, and how late its timers came on average (the share over 8 ms late); under timer fps and intervals are of the frames Play drew, else of animation frames";

/** Shares of frames lasting 1, 2, 3 and 4 or more display intervals: `12/70/10/8%`; `-` unsampled. */
export function intervalsText(stats: FrameStats | null): string {
  return stats ? `${stats.vsync.map((share) => Math.round(share * 100)).join("/")}%` : "-";
}

type LayerBatches = NonNullable<RenderDiagnostics["layerBatches"]>;
/** Why a Scene Layer visual drew on its own, as a report names each reason. */
const ALONE_LABELS: Record<OverlayAloneReason, string> = {
  unmatched: "nothing else drew the same",
  transform: "mirrored",
  material: "another Material",
  vertexColor: "vertex colours",
  single: "only draw of its pass",
  other: "other",
};

/**
 * A frame's Scene Layers: the draws their visuals took, how many of them drew in batches, and why the rest each took a
 * draw of their own, most first.
 */
function layerBatchesText(stats: LayerBatches): string {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : noun.endsWith("h") ? "es" : "s"}`;
  const alone = (Object.keys(ALONE_LABELS) as OverlayAloneReason[]).map((reason) => [stats.alone[reason], ALONE_LABELS[reason]] as const)
    .filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).map(([n, label]) => `${n} ${label}`).join(", ");
  return `${count(stats.visuals, "visual")} in ${count(stats.draws, "draw")}; ${stats.batched} in ${count(stats.batches, "batch")}${stats.uncovered ? `; ${stats.uncovered} out of sight, not drawn` : ""}${alone ? `; alone: ${alone}` : ""}`;
}

type LayerFrame = NonNullable<RenderDiagnostics["layerFrame"]>;
/**
 * A frame's Scene Layer work: the layer Scenes rendered and the layer pass's time, split into its batched passes and
 * the per-Scene work around them; the clears, framebuffer changes and uploads in that pass after the world; the work
 * done before the world; and the backbuffer's depth-stencil clears, the world's included, and those left out.
 */
function layerFrameText(stats: LayerFrame): string {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : noun.endsWith("h") ? "es" : "s"}`;
  const before = stats.beforeWorld;
  return `${count(stats.scenes, "scene")} in ${stats.ms.toFixed(2)} ms (${stats.batchMs.toFixed(2)} in batched passes, ` +
    `${Math.max(0, stats.ms - stats.batchMs).toFixed(2)} per-Scene work); ${count(stats.clears, "clear")} (${stats.depthClears} of depth); ` +
    `${count(stats.targetSwitches, "target switch")}; ${count(stats.uploads, "upload")}; ` +
    `before the world: ${before.ms.toFixed(2)} ms, ${count(before.uploads, "upload")}, ${count(before.targetSwitches, "target switch")}; ` +
    `backbuffer: ${count(stats.backbuffer.depthClears, "depth-stencil clear")}, ${stats.backbuffer.elided} left out as already cleared`;
}

type RetainedShadows = NonNullable<RenderDiagnostics["shadowRetained"]>;
/**
 * The shadow casters the maps draw from one shared buffer and the geometry parts they draw (a map layer draws each
 * part once, its casters as instances), how many caster draws a draw has stood for since the Scene's first map, and the
 * layers that uploaded rows inside the shadow stage.
 */
function retainedShadowsText(stats: RetainedShadows): string {
  const each = stats.calls ? `; ${(stats.drawn / stats.calls).toFixed(1)} caster draws a draw` : "";
  const late = stats.lateUploads ? `; ${stats.lateUploads} late row uploads` : "";
  return `${stats.casters} drawn from the shared buffer in ${stats.parts} part${stats.parts === 1 ? "" : "s"}${each}${late}`;
}

/** How many causes a report names; the rest are counted. */
const PROGRAM_SPLITS_SHOWN = 8;
/**
 * What a shader's further programs are for: each define that differs between programs of one shader with the shaders
 * it splits, most first (`+n`: that many other defines always differ with it). Null where every shader has one program.
 */
function programSplitsText(programs: Programs): string | null {
  if (!programs.splitBy.length) return null;
  const shown = programs.splitBy.slice(0, PROGRAM_SPLITS_SHOWN)
    .map((split) => `${split.define}${split.with.length ? ` (+${split.with.length})` : ""} ${split.shaders}`);
  const more = programs.splitBy.length - shown.length;
  return `${shown.join("; ")}${more > 0 ? `; ${more} more` : ""}`;
}

/** The draws-per-pass table of a sweep's samples, in the frame's pass order; `Draws per pass: unreported` without any. */
function drawPassTable(samples: readonly FeatureTestBenchmarkSample[], column: string, width: number): string[] {
  // Only the passes some row drew in.
  const passes = DRAW_PASSES.filter((pass) => samples.some((sample) => (sample.drawPasses?.[pass] ?? 0) > 0));
  if (!passes.length) return ["  Draws per pass: unreported"];
  const lines = ["  Draws per pass (median per frame):", `    ${pad(column, width)}${passes.map((pass) => pad(pass, Math.max(pass.length + 1, 7))).join("")}`.trimEnd()];
  for (const sample of samples) {
    if (!sample.drawPasses) continue;
    lines.push(`    ${pad(sample.label, width)}${passes.map((pass) => pad(String(Math.round(sample.drawPasses![pass] ?? 0)), Math.max(pass.length + 1, 7))).join("")}`.trimEnd());
  }
  return lines;
}

/** Pass times under this many ms a report leaves out: they print as 0.0. */
const MIN_PASS_MS = 0.05;

/** Main-thread ms by pass, most first: `mirrors 8.2 ms, objects 6.3 ms`; empty without any. */
function cpuPassText(passMs: Partial<Record<string, number>> | null | undefined): string {
  return Object.entries(passMs ?? {}).filter(([, ms]) => (ms ?? 0) >= MIN_PASS_MS).sort((a, b) => b[1]! - a[1]!)
    .map(([pass, ms]) => `${pass} ${ms!.toFixed(1)} ms`).join(", ");
}

/**
 * The CPU-per-pass table of a sweep's samples, laid out as `drawPassTable`, over the passes some row spent time in;
 * nothing without a timed sample.
 */
function cpuPassTable(samples: readonly FeatureTestBenchmarkSample[], column: string, width: number): string[] {
  const passes = DRAW_PASSES.filter((pass) => samples.some((sample) => (sample.drawPassMs?.[pass] ?? 0) >= MIN_PASS_MS));
  if (!passes.length) return [];
  const lines = ["  CPU per pass (median ms per frame):", `    ${pad(column, width)}${passes.map((pass) => pad(pass, Math.max(pass.length + 1, 7))).join("")}`.trimEnd()];
  for (const sample of samples) {
    if (!sample.drawPassMs) continue;
    lines.push(`    ${pad(sample.label, width)}${passes.map((pass) => pad((sample.drawPassMs![pass] ?? 0).toFixed(1), Math.max(pass.length + 1, 7))).join("")}`.trimEnd());
  }
  return lines;
}

/** A long frame and what it held; time outside the Engine's frame is scripts, layout, garbage collection or waiting. */
function longFrame(frame: LongFrame): string {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const passes = firstDrawPasses(frame.passes);
  return `${frame.ms.toFixed(0)} ms (engine ${frame.engineMs.toFixed(0)} ms, ${count(frame.firstDraws, "first draw")}${passes ? `: ${passes}` : ""}, ${count(frame.compiles, "compile")})`;
}

/** The two report lines of a first-draw reading: the first draws, then the long frames, each named `when`. */
function firstDrawLines(first: FirstDraws, when: string): string[] {
  const passes = firstDrawPasses(first.passes);
  return [
    `  First draws ${when}: ${first.draws} (${first.loadCompiled} compiled by the load, of ${first.loadPrograms} it compiled) in ${first.frames} frame${first.frames === 1 ? "" : "s"}; ${first.stalls} over 100 ms; worst ${first.worstFrameMs.toFixed(0)} ms; most ${first.mostInFrame} in a frame${passes ? `; by pass: ${passes}` : ""}`,
    `  Long frames ${when}: ${first.longFrames} over 100 ms${first.longest.length ? `; longest ${first.longest.slice(0, MAX_LONG_FRAMES).map(longFrame).join(", ")}` : ""}`,
  ];
}

/** How many of a failed readiness probe's blockers a report line names. */
const MAX_NAMED_BLOCKERS = 3;

/**
 * The Scene readiness probes while Play was sampled: how many of the frames the view drew ran one, and what they
 * cost. A probe walks every mesh, and runs again after anything joins or leaves the Scene.
 */
function readinessText(sampled: NonNullable<FeatureTestCheckSceneResult["play"]["work"]>): string {
  const { strictReadinessChecks: probes, readinessProbeMs: ms } = sampled.work;
  if (!probes) return `none in ${sampled.drawn} drawn frames`;
  const perFrame = sampled.drawn > 0 ? `; ${(ms / sampled.drawn).toFixed(1)} ms per drawn frame` : "";
  const causes = readinessCauses(sampled.work);
  const { scopedReadinessProbes: scoped, scopedReadinessMismatches: mismatches } = sampled.work;
  const narrowed = scoped ? ` (${scoped} asked only the changed meshes)` : "";
  const disagreed = mismatches ? `; ${mismatches} of those DISAGREED with a probe of every mesh` : "";
  // What the last probe that failed while sampled found unready: a view that holds its picture names what it waits for.
  const blockers = sampled.work.readinessBlockers;
  const waited = blockers.length ? `; the last failed one waited for ${blockers.slice(0, MAX_NAMED_BLOCKERS).join("; ")}` : "";
  return `${probes} in ${sampled.drawn} drawn frames${narrowed}; ${(ms / probes).toFixed(1)} ms each${perFrame}${causes ? `; causes: ${causes}` : ""}${disagreed}${waited}`;
}

/** Plain words for each reason a readiness probe ran (`RenderDiagnostics.rendererWork.readinessProbeReasons`). */
const READINESS_REASON_WORDS: Record<SceneReadinessDirtyReason, string> = {
  meshAdded: "mesh added", meshRemoved: "mesh removed", materialAdded: "material added",
  materialRemoved: "material removed", lightAdded: "light added", lightRemoved: "light removed",
  lightEnabled: "light enabled change", textureAdded: "texture added", textureRemoved: "texture removed",
  cameraAdded: "camera added", cameraRemoved: "camera removed", activeCamera: "active camera",
  skeletonAdded: "skeleton added", skeletonRemoved: "skeleton removed", membership: "membership count",
  meshMaterial: "mesh material change", drawable: "mesh became drawable", meshVisibility: "mesh visibility crossed 1", meshGeometry: "mesh sub-meshes rebuilt", outline: "outline", shadowRestale: "shadow set change",
  prepare: "preparation", invalidate: "invalidation", output: "output change", shadowCasters: "shadow casters",
  shadowMap: "shadow map", particleBind: "particle bind", particleCancel: "particle cancel",
  particlePreparation: "particle preparation", particlePrepared: "particle prepared", layerStyle: "layer style",
  instanceRekey: "instance rekey", renderSettings: "render settings", environmentLighting: "environment lighting",
  reflectionProbes: "reflection probes", materialLibrary: "material library", materialParameters: "material parameters",
  materialInstance: "material instance", meshAssets: "mesh assets", blendChange: "blend change", lattice: "lattice",
  sceneLighting: "scene lighting", streamAdmission: "stream admission", foliageFade: "foliage fade", other: "other",
};

/** The most readiness probe causes a report line lists. */
const MAX_READINESS_CAUSES = 6;

/**
 * Why the sampled readiness probes ran, most frequent first: each marked reason, the probes that only rechecked a
 * pending variant swap, and the probes that failed. Empty when nothing was counted.
 */
function readinessCauses(work: NonNullable<FeatureTestCheckSceneResult["play"]["work"]>["work"]): string {
  const causes: [string, number][] = Object.entries(work.readinessProbeReasons)
    .map(([reason, count]) => [READINESS_REASON_WORDS[reason as SceneReadinessDirtyReason], count ?? 0]);
  causes.push(["swap recheck", work.readinessSwapRechecks], ["failed", work.failedReadinessProbes]);
  return causes.filter(([, count]) => count > 0)
    .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .slice(0, MAX_READINESS_CAUSES).map(([words, count]) => `${words} ${count}`).join(", ");
}

function frames(stats: FrameStats | null): string {
  if (!stats) return "no frames sampled";
  return `${stats.fps.toFixed(0)} fps (p95 ${stats.p95Ms.toFixed(0)} ms, max ${stats.maxMs.toFixed(0)} ms, ${stats.stalls} stalls >100 ms)`;
}

/** `30 fps, from Automatic`: a rate at the cap is the setting's, not the device's limit. */
function frameCapText(cap: FeatureTestFrameCap | null | undefined): string {
  if (!cap) return "unknown";
  return `${cap.fps > 0 ? `${cap.fps} fps` : "the display's refresh rate"}${cap.automatic ? ", from Automatic" : ""}`;
}

/** A report's Breakdown method; reports without one ran add-one. */
function reportMethod(report: FeatureTestCheckReport): FeatureTestBreakdownMethod {
  return report.breakdown?.method ?? FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD;
}

/**
 * A scene's Breakdown verdicts: NON-ADDITIVE when a remove-one view's step savings sum past its first baseline,
 * SATURATED when most baseline frames took 4+ intervals, OVER CAP when an add-one baseline passed `ADD_ONE_CAP_MS`.
 */
function breakdownVerdicts(
  scene: FeatureTestCheckSceneResult, method: FeatureTestBreakdownMethod,
): { nonAdditive: string[]; saturated: string | null; overCap: string | null } {
  const samples = scene.play.benchmark;
  const over = method === "add-one" ? breakdownOverCap(samples) : [];
  const nonAdditive = breakdownAdditivity(scene.name, samples, method).filter((entry) => entry.nonAdditive).map((entry) =>
    `${entry.view ? `${entry.view}: ` : ""}step savings sum to ${entry.savingsMs.toFixed(1)} ms, past the first baseline's ${entry.baselineMs.toFixed(1)} ms ${entry.basis === "gpu" ? "gpu busy" : "mean frame"}`);
  const share = breakdownSaturation(samples);
  return {
    nonAdditive,
    saturated: share !== null && share > SATURATED_SHARE ? `${(share * 100).toFixed(0)}% of baseline frames lasted 4+ display intervals` : null,
    overCap: over.length
      ? `${over.map((entry) => `${entry.label} ${entry.ms.toFixed(1)} ms${entry.basis === "frame" ? " mean frame" : ""}`).join(", ")} past the ${ADD_ONE_CAP_MS} ms add-one cap`
      : null,
  };
}

/**
 * Held frames by reason, the most first, as `20 Scene is not ready to render; 3 other`; past `limit` reasons, the rest
 * as `+N more`. Empty without one.
 */
function heldReasonsText(reasons: Readonly<Record<string, number>>, limit = Number.POSITIVE_INFINITY): string {
  const entries = Object.entries(reasons).filter(([, count]) => count > 0).sort(([, a], [, b]) => b - a);
  const shown = entries.slice(0, limit).map(([reason, count]) => `${count} ${reason.replace(/\.$/, "")}`);
  const rest = entries.length - shown.length;
  return [...shown, ...rest > 0 ? [`+${rest} more`] : []].join("; ");
}

/** Frames drawn, held (and why) and skipped while sampled, context losses, and each image sample's near-black share. */
function presentationText(presentation: PlayPresentation): string {
  const frames = presentation.frames;
  const reasons = frames ? heldReasonsText(frames.heldReasons) : "";
  const counts = frames
    ? `drawn ${frames.drawn}; held ${frames.held}${reasons ? ` (${reasons})` : ""}; skipped ${frames.skipped} (frames in flight)`
    : "no frame counts";
  const images = presentation.imageBlack.map((share) => share === null ? "no frame" : `${Math.round(share * 100)}%`).join(", ");
  return `${counts}; context losses ${presentation.contextLosses}; image near-black ${images || "not sampled"}`;
}

/** A device's thermal state and Low Power Mode, each where the host tells: `thermal fair, low power off`. */
function deviceText(state: HostDeviceState | null | undefined): string {
  if (!state) return "";
  return [
    ...(state.thermal !== null ? [`thermal ${state.thermal}`] : []),
    ...(state.lowPowerMode !== null ? [`low power ${state.lowPowerMode ? "on" : "off"}`] : []),
  ].join(", ");
}

/** `84%, charging`; empty where the host reports no battery. */
function batteryText(state: HostDeviceState | null | undefined): string {
  if (!state || state.batteryLevel === null) return "";
  return `${Math.round(state.batteryLevel * 100)}%${state.charging ? ", charging" : ""}`;
}

/** What changed between two device states: `thermal nominal > fair, low power off > on`. */
function deviceChangeText({ from, to }: FeatureTestDeviceStates["changes"][number]): string {
  const power = (on: boolean | null) => (on === null ? "?" : on ? "on" : "off");
  return [
    ...(from.thermal !== to.thermal ? [`thermal ${from.thermal ?? "?"} > ${to.thermal ?? "?"}`] : []),
    ...(from.lowPowerMode !== to.lowPowerMode ? [`low power ${power(from.lowPowerMode)} > ${power(to.lowPowerMode)}`] : []),
  ].join(", ");
}

/** The header's device lines: the state at the start, then every change with its time into the check. */
function deviceStateLines(states: FeatureTestDeviceStates): string[] {
  if (!states.atStart && !states.changes.length) return ["Thermal state and Low Power Mode: not reported by this host"];
  const battery = batteryText(states.atStart);
  return [
    `Device state at start: ${deviceText(states.atStart) || "unknown"}${battery ? `; battery ${battery}` : ""}`,
    `Device state changes (m:ss into the check): ${states.changes.map((change) => `${clock(change.atMs)} ${deviceChangeText(change)}`).join("; ") || "none"}`,
  ];
}

/** `; INTERRUPTED: not on screen from 1:05 for 12 s`; empty for a run that stayed on screen. */
function hiddenText(hidden: FeatureTestAutomationInfo["hidden"]): string {
  if (!hidden.length) return "";
  return `; INTERRUPTED: not on screen ${hidden.map(({ atMs, ms }) => `from ${clock(atMs)} ${ms === null ? "on" : `for ${Math.round(ms / 1000)} s`}`).join(", ")} (m:ss into the run)`;
}

/** What makes the run no plain check of its mode: never compared with one. */
function narrowingLine({ scenes, tiers, commands }: FeatureTestCheckNarrowing): string {
  return `NOT A PLAIN CHECK: ${[
    ...(scenes ? [`scenes ${scenes.join(", ")}`] : []), ...(tiers ? [`tiers ${tiers.join(", ")}`] : []),
    ...(commands ? [`commands ${commands.map((line) => `"${line}"`).join(", ")}`] : []),
  ].join("; ")}`;
}

/** A Benchmark row's fixed loads, a narrowed one's own commands with their answers, and its GPU probes: time per stage and the frame's passes. */
function narrowedRowLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  return samples.flatMap((sample) => [
    ...(sample.frames?.halfSeconds?.length ? [`    ${sample.label} fps by half second: ${sample.frames.halfSeconds.map((rate) => rate.toFixed(0)).join(", ")}`] : []),
    ...(sample.cpuSynthetic || sample.gpuSynthetic ? [`    ${sample.label} fixed loads after the window (longer = a slower device): cpu ${ms(sample.cpuSynthetic?.minMs ?? null)}; gpu ${ms(sample.gpuSynthetic?.ms ?? null)}${sample.gpuSynthetic?.coldMs != null ? ` (first run ${ms(sample.gpuSynthetic.coldMs)})` : ""}`] : []),
    ...(sample.commands ?? []).map((command) => `    ${sample.label} > ${command.line}: ${command.success ? "ok" : "FAILED"}${command.output ? `; ${clip(command.output.replace(/\s*\n\s*/g, " / "))}` : ""}`),
    ...(sample.gpuProbe?.serial ? [`    ${sample.label} GPU per stage, ms: whole frame ${ms(sample.gpuProbe.serial.frameMs)}; ${sample.gpuProbe.serial.stages.map((stage) => `${stage.stage} ${stage.ms.toFixed(1)}${stage.censored ? " or less" : ""}`).join(", ")}`] : []),
    ...(sample.gpuProbe?.burst?.periodMs ? [`    ${sample.label} GPU frame period with frames queued: ${ms(sample.gpuProbe.burst.periodMs)}`] : []),
    ...(sample.gpuProbe?.signature?.structures[0]?.passes ?? []).map((pass, index) => `    ${sample.label} pass ${index + 1}: ${pass}`),
  ]);
}

/** The automated run a check belongs to, and how long it waited for the device to cool. */
function automationLine(automation: FeatureTestAutomationInfo): string {
  const wait = automation.thermalWait;
  const waited = !wait ? "no wait for a thermal state"
    : wait.outcome === "unreported" ? `asked to wait for thermal ${wait.target}, which this host does not report, so it started at once`
      : `waited ${clock(wait.waitedMs)} for thermal ${wait.target}: ${wait.startedAt ?? "?"} > ${wait.endedAt ?? "?"}${wait.outcome === "timed-out" ? " (its limit passed first)" : ""}`;
  const drop = automation.dropEditorWorldDuringPlay;
  const world = drop === undefined ? "" : `; Drop Editor World During Simulation and Play ${drop ? "on" : "off"}`;
  return `Automated run ${automation.id}: ${automation.project === "created" ? "made its project" : "used the project it found"}; ${waited}${world}${hiddenText(automation.hidden)}`;
}

/** The first rows against the last: `52.0 > 31.0 (-40%)`. */
function trendText(trend: SoakTrend | null, unit = "", what = ""): string {
  if (!trend) return "unmeasured";
  return `${trend.first.toFixed(1)} > ${trend.last.toFixed(1)}${unit} (${what}${trend.percent >= 0 ? "+" : ""}${trend.percent.toFixed(0)}%)`;
}

/** A Soak's game thread, pass times and long frames by row, under its main table; none where no row measured them. */
function soakThreadLines(rows: readonly FeatureTestSoakRow[]): string[] {
  const lines: string[] = [];
  const both = ({ median, p95 }: SoakSpread) => `${median.toFixed(1)} (${p95.toFixed(1)})`;
  const games = rows.filter((row) => row.game);
  if (games.length) {
    lines.push(
      "  Game thread: ticks/s; script, physics, publish = ms per game frame, median (p95) of the runtime's means over 0.2 s; answer = ms from a frame's signal to the game's answer, median (p95), which the page never waits for; busy = page frames that found the game still on an earlier one; lost = frames unanswered past the watchdog; actors/comp = live actors / components; bodies = physics bodies (moved in the last step); timers/delays/tweens/latent = waiting script timing; voices = playing sounds; gc = collectable objects (last pass ms)",
      `    ${pad("at", 7)}${pad("ticks/s", 9)}${pad("script", 13)}${pad("physics", 13)}${pad("publish", 12)}${pad("answer", 14)}${pad("busy", 6)}${pad("lost", 6)}${pad("actors/comp", 13)}${pad("bodies", 11)}${pad("timers/delays/tweens/latent", 29)}${pad("voices", 8)}gc`,
    );
    for (const { atMs, game } of games) {
      const { live } = game!;
      lines.push(`    ${pad(clock(atMs), 7)}${pad(game!.ticksPerSecond?.toFixed(1) ?? "-", 9)}${pad(both(game!.scriptMs), 13)}${pad(both(game!.physicsMs), 13)}${pad(both(game!.publishMs), 12)}${pad(both(game!.answerMs), 14)}${pad(game!.busyShare === null ? "-" : `${Math.round(game!.busyShare * 100)}%`, 6)}${pad(String(game!.unanswered), 6)}${pad(live ? `${live.actors}/${live.components}` : "-", 13)}${pad(live ? `${live.bodies} (${live.movedBodies})` : "-", 11)}${pad(live ? `${live.timers}/${live.delays}/${live.tweens}/${live.latentFrames}` : "-", 29)}${pad(live ? String(live.voices) : "-", 8)}${game!.collectableObjects ?? "-"}${game!.garbageCollectionMs === null ? "" : ` (${game!.garbageCollectionMs.toFixed(1)})`}`);
    }
  }
  const timed = rows.filter((row) => row.passMs);
  const passes = DRAW_PASSES.filter((pass) => timed.some((row) => (row.passMs![pass] ?? 0) >= MIN_PASS_MS));
  if (passes.length) {
    lines.push("  CPU per pass, median ms per frame:", `    ${pad("at", 7)}${passes.map((pass) => pad(pass, Math.max(pass.length + 1, 7))).join("")}`.trimEnd());
    for (const row of timed) lines.push(`    ${pad(clock(row.atMs), 7)}${passes.map((pass) => pad((row.passMs![pass] ?? 0).toFixed(1), Math.max(pass.length + 1, 7))).join("")}`.trimEnd());
  }
  const long = rows.filter((row) => row.longFrames);
  if (long.length) {
    lines.push("  Long frames in the last seconds of each row:", `  (${LONG_FRAMES_LEGEND})`);
    for (const row of long) lines.push(`    ${pad(clock(row.atMs), 7)}${longFramesText(row.longFrames!)}`);
  }
  return lines;
}

/** A Soak's section: how it ran, its rows, and what changed from its first rows to its last. */
function soakLines(soak: FeatureTestSoakResult, frameCap: FeatureTestFrameCap | null | undefined, states: FeatureTestDeviceStates | undefined): string[] {
  const { options, rows } = soak;
  const reported = rows.some((row) => row.device);
  const one = (value: number | null) => (value === null ? "-" : value.toFixed(1));
  const columns: { title: string; width: number; text: (row: FeatureTestSoakRow) => string }[] = [
    { title: "at", width: 7, text: (row) => clock(row.atMs) },
    { title: "fps", width: 6, text: (row) => row.frames ? row.frames.fps.toFixed(1) : "-" },
    { title: "mean", width: 7, text: (row) => one(meanFrameMs(row.frames)) },
    { title: "p95", width: 6, text: (row) => row.frames ? row.frames.p95Ms.toFixed(0) : "-" },
    { title: "intervals 1/2/3/4+", width: 19, text: (row) => intervalsText(row.frames) },
    { title: "cpu", width: 7, text: (row) => one(row.cpuMs) },
    { title: "gpu busy", width: 9, text: (row) => one(row.gpuBusyMs) },
    { title: "gpu synth", width: 10, text: (row) => one(row.gpuSyntheticMs) },
    { title: "cpu synth", width: 10, text: (row) => one(row.cpuSyntheticMs) },
    { title: "probes", width: 8, text: (row) => row.probeMs.toFixed(0) },
    ...(reported ? [
      { title: "thermal", width: 10, text: (row: FeatureTestSoakRow) => row.device?.thermal ?? "-" },
      { title: "low power", width: 10, text: (row: FeatureTestSoakRow) => row.device?.lowPowerMode === null || !row.device ? "-" : row.device.lowPowerMode ? "on" : "off" },
      { title: "battery", width: 15, text: (row: FeatureTestSoakRow) => batteryText(row.device) || "-" },
    ] : []),
    ...(rows.some((row) => row.appAvailableBytes !== null)
      ? [{ title: "headroom", width: 10, text: (row: FeatureTestSoakRow) => mb(row.appAvailableBytes) ?? "-" }] : []),
    ...(rows.some((row) => row.deviceAvailableBytes !== null)
      ? [{ title: "device free", width: 13, text: (row: FeatureTestSoakRow) => mb(row.deviceAvailableBytes) ?? "-" }] : []),
    ...(rows.some((row) => row.collections)
      ? [{ title: "full GC page/game", width: 19, text: (row: FeatureTestSoakRow) => row.collections ? `${row.collections.page.full}/${row.collections.worker?.full ?? "-"}` : "-" }] : []),
    ...(rows.some((row) => row.sceneObjects)
      ? [{ title: "mesh/mat/tex", width: 14, text: (row: FeatureTestSoakRow) => row.sceneObjects ? `${row.sceneObjects.meshes}/${row.sceneObjects.materials}/${row.sceneObjects.textures}` : "-" }] : []),
    ...(rows.some((row) => row.changeJournal)
      ? [{ title: "journal lag (peak)", width: 21, text: (row: FeatureTestSoakRow) => row.changeJournal ? `${row.changeJournal.maxLag} (${row.changeJournal.peakLag})` : "-" }] : []),
    ...(rows.some((row) => row.pacing)
      ? [{ title: "pacing", width: 56, text: (row: FeatureTestSoakRow) => pacingText(row.pacing) }] : []),
    { title: "world", width: 0, text: (row) => row.resolution ?? "-" },
  ];
  const line = (texts: string[]) => `    ${texts.map((text, index) => pad(text, columns[index]!.width)).join("")}`.trimEnd();
  const summary = soakSummary(rows);
  const changes = (states?.changes ?? []).filter((change) => change.atMs >= soak.startMs);
  return [
    `  Soak: ${options.minutes} min, a row every ${options.rowSeconds} s, ${options.quality ? `at quality ${options.quality}` : "at the session's quality tier"}, the session's frame cap (${frameCapText(frameCap)})`,
    ...(options.probes === false ? ["  Without its own probes: no GPU-busy fences and no synthetic loads"] : []),
    ...(soak.restart ? [`  Play was stopped and started again at ${clock(soak.restart.atMs)} (${(soak.restart.ms / 1000).toFixed(1)} s), in the same page`] : []),
    ...(soak.ended ? [`  ENDED EARLY: ${soak.ended}; ${rows.length} of ${soakRowCount(options)} rows measured`] : []),
    "  Legend: at = m:ss into the soak as the row's window ended; mean, p95 = frame time in ms; intervals 1/2/3/4+ = % of the window's frames lasting 1, 2, 3, 4 or more 60 Hz display intervals; cpu = median CPU frame cost in ms; gpu busy = median GPU time per frame from fences in ms; gpu synth, cpu synth = a fixed load that draws or computes the same every time, run on each processor after the window, in ms: longer means the device itself slowed down, whatever the scene asked (Safari's clock steps in about 1 ms, so a change of one step says nothing); probes = how long both loads held the row, in ms (outside its window); mesh/mat/tex = what every Scene holds; journal lag = how many render changes the slowest reader had not read as the row ended (the most during it); world = the world's render size @ its scaling level",
    ...(rows.some((row) => row.pacing) ? [`  (${PACING_LEGEND})`] : []),
    line(columns.map((column) => column.title)),
    ...rows.map((row) => line(columns.map((column) => column.text(row)))),
    ...soakThreadLines(rows),
    ...(soak.load ? [`  Before the soak: scene opened ${soakClock(-soak.load.openedMs)}, Play started ${soakClock(-soak.load.playStartedMs)} and loaded ${soakClock(-soak.load.playLoadedMs)} before its start`] : []),
    ...(rows.at(-1)?.collections ? [`  Full garbage collections of the page, from the soak's start: ${rows.at(-1)!.collections!.page.fullAtMs.map((at) => at < 0 ? `-${soakClock(-at)}` : soakClock(at)).join(", ") || "none"}`] : []),
    ...(reported ? [`  Changes during the soak: ${changes.map((change) => `${clock(change.atMs - soak.startMs)} ${deviceChangeText(change)}`).join("; ") || "none"}`] : []),
    summary.rows
      ? `  First ${summary.rows} rows > last ${summary.rows}: fps ${trendText(summary.fps)}; gpu synth ${trendText(summary.gpuSynthetic, " ms", "speed ")}; cpu synth ${trendText(summary.cpuSynthetic, " ms", "speed ")}`
      : "  First rows > last: unmeasured (fewer than two rows)",
    ...(summary.lowest ? [`  Lowest row: ${summary.lowest.frames!.fps.toFixed(1)} fps at ${clock(summary.lowest.atMs)}${deviceText(summary.lowest.device) ? `, ${deviceText(summary.lowest.device)}` : ""}`] : []),
  ];
}

function sceneLines(scene: FeatureTestCheckSceneResult, report: FeatureTestCheckReport): string[] {
  const mode = report.mode;
  const lines = [`[${scene.passed ? "PASS" : "FAIL"}] ${scene.name}`];
  for (const problem of scene.problems) lines.push(`  ! ${problem}`);
  const editor = scene.editor;
  lines.push(editor.status === "ready"
    ? `  Editor: ready in ${s(editor.ms)}; ${frames(editor.frames)}`
    : `  Editor: ${editor.status} after ${s(editor.ms)}${editor.phase ? ` at ${editor.phase}` : ""}`);
  if (editor.error) lines.push("  Editor error:", ...editor.error.map((line) => `    ${line}`));
  const play = scene.play;
  if (play.status === "loaded") {
    const phase = play.snapshot?.rendering?.engineLoop?.framePhase;
    lines.push(`  Play: loaded in ${s(play.ms)}; frame cap ${frameCapText(play.frameCap)}; ${frames(play.frames)}${play.frames ? `; intervals 1/2/3/4+: ${intervalsText(play.frames)} (of ${play.pacing?.pacing === "timer" ? "drawn" : "animation"} frames, each rounded to whole 60 Hz display intervals)` : ""}${play.runtimeFps !== null ? `; render loop ${play.runtimeFps.toFixed(0)} fps (last second)` : ""}${phase ? `; frames drawn ${FRAME_PHASE_TEXT[phase]}` : ""}${typeof play.ticksPerSecond === "number" ? `; game ${play.ticksPerSecond.toFixed(0)} ticks/s` : ""}${play.pacing ? `; pacing ${pacingText(play.pacing)}` : ""}`);
    if (play.longFrames) lines.push(`  Long frames: ${longFramesText(play.longFrames)}`, `  (${LONG_FRAMES_LEGEND})`);
    const snap = play.snapshot;
    if (snap) {
      const r = snap.rendering;
      const counters = play.counters;
      const cpu = counters?.cpuMs ? `${rangeText(counters.cpuMs, 1)} ms` : r ? `${r.cpuMs.toFixed(1)} ms` : null;
      const gpu = counters?.gpuMs ? `${rangeText(counters.gpuMs, 1)} ms` : r ? r.gpuMs === null ? r.gpuStatus : `${r.gpuMs.toFixed(1)} ms` : null;
      lines.push(`  Render: draws ${counters?.draws ? rangeText(counters.draws, 0) : snap.drawCalls}; meshes ${snap.meshes}; textures ${snap.textures}; memory ${Math.round(snap.accountedBytes / 1048576)} MB${r ? `; cpu ${cpu}; gpu ${gpu}; ${r.width}x${r.height} @${r.scalingLevel.toFixed(2)}` : ""}`);
      if (r?.qualityLimits.length) lines.push(`  Quality limits: ${clip(r.qualityLimits.join("; "))}`);
      const passes = firstDrawPasses(counters?.drawPasses ?? r?.drawPasses);
      if (passes) lines.push(`  Draws per pass: ${passes}`);
      const passMs = cpuPassText(counters?.drawPassMs ?? r?.drawPassMs);
      if (passMs) lines.push(`  CPU per pass: ${passMs}`);
      if (r?.layerBatches?.visuals) lines.push(`  Scene Layers: ${layerBatchesText(r.layerBatches)}`);
      if (r?.layerFrame?.scenes) lines.push(`  Scene Layer work: ${layerFrameText(r.layerFrame)}`);
      if (r?.shadowRetained?.casters) lines.push(`  Shadow casters: ${retainedShadowsText(r.shadowRetained)}`);
      const withoutDraws = cpuWithoutDrawsText(counters);
      if (withoutDraws) lines.push(`  CPU without draws: ${withoutDraws}`);
      const withoutFence = cpuWithoutFrameFenceText(counters);
      if (withoutFence) lines.push(`  CPU with no frame-end fence: ${withoutFence}`);
      if (counters?.webGl) lines.push(`  WebGL calls: ${webGlCallsText(counters.webGl)}`, `  (${WEBGL_CALLS_LEGEND}; cpu is the view's render callback, which ends before the Engine's frame end where the fence is submitted)`);
      if (r?.programs) {
        lines.push(`  Programs: ${programsText(r.programs)}`);
        const splits = programSplitsText(r.programs);
        if (splits) lines.push(`  Shaders split by define: ${splits}`);
      }
    }
    if (play.presentation) lines.push(`  Presentation: ${presentationText(play.presentation)}`);
    if (play.work) lines.push(`  Readiness probes: ${readinessText(play.work)}`);
    const first = play.firstDraws;
    const beforeSweep = play.firstDrawsBeforeSweep;
    // A sweep's quality changes first draw programs of their own: told apart from what Play first drew after its load.
    if (beforeSweep) lines.push(...firstDrawLines(beforeSweep, "after load, before the sweep"));
    if (first) lines.push(...firstDrawLines(first, beforeSweep ? "in the whole session, the sweep's quality changes included" : "after load"));
  } else if (play.status !== "not-started") {
    lines.push(`  Play: ${play.status} after ${s(play.ms)}${play.phase ? ` at ${play.phase}` : ""}`);
  }
  for (const command of play.commands) {
    lines.push(`  > ${command.line}: ${command.success ? "ok" : "FAILED"} in ${s(command.ms)}${command.output ? `; ${clip(command.output, 160)}` : ""}`);
  }
  if (play.benchmark.length && mode === "breakdown") {
    const method = reportMethod(report);
    const first = play.benchmark.find(isBreakdownBaseline);
    const timed = play.benchmark.find((sample) => sample.gpuBusy);
    const verdicts = breakdownVerdicts(scene, method);
    const drift = breakdownWarmupDrift(play.benchmark);
    lines.push(
      `  Breakdown ${method} (60 fps cap; warm-up until steady, then a baseline before and after every step; each sampled once no shader is first drawn or compiling):`,
      `  preserveDrawingBuffer: ${preserveText(first?.settings?.["presentation.preserve"])} (live)`,
      `  Base: ${report.breakdown?.tier ?? "unknown"}`,
      `  Frames in flight: ${framesInFlightText(play.benchmark)}`,
      drift
        ? `  Warm-up drift: first window ${drift.firstMs.toFixed(1)} ms, steady ${drift.steadyMs.toFixed(1)} ms (${drift.percent >= 0 ? "+" : ""}${drift.percent.toFixed(0)}%) over ${drift.windows} windows${drift.basis === "frame" ? " (mean frame)" : " (gpu busy)"}`
        : "  Warm-up drift: unmeasured (fewer than two windows)",
      ...verdicts.nonAdditive.map((text) => `  NON-ADDITIVE: ${text}; the changes do not add up, so do not sum them`),
      ...(verdicts.saturated ? [`  SATURATED: ${verdicts.saturated}; the GPU is saturated, so a change is not that feature's own cost`] : []),
      ...(verdicts.overCap ? [`  OVER CAP: ${verdicts.overCap}; the GPU may change speed there, so changes are not costs`] : []),
      `  Legend: gpu busy = median (p95) GPU time per frame from fences, unaffected by display pacing; change = gpu busy against the baselines of the same camera around the step (a baseline's: against that camera's first; ${method === "add-one" ? "a step's is the feature's cost" : "a step's is what the feature saves"}), or mean frame time where gpu busy is missing (marked *); vsync 1/2/3/4+ = % of frames lasting 1, 2, 3, 4+ display intervals; bound = gpu (frames over 1.5x the CPU cost), vsync (at the cap) or cpu; notes = settings the step changed and occlusion culled/tested; occluder tris; culling ms; the device's thermal state and Low Power Mode as the sample ended, where the host reports them; UNEXPECTED, NOT RESTORED, COMPILING (shaders first drawn or compiling while sampled), RESTORE LINKED (a later baseline whose restore gained programs) and OVER mark a sample not to trust`,
      `  Timing: ${timed?.gpuBusy ? `gpu busy read as each Engine frame starts, every ${timed.gpuBusy.pollMs.toFixed(1)} ms (completion read at frame granularity: a frame whose GPU work ends before the next frame starts reads at least the time to that start)` : "no gpu busy (no fences)"}`,
      `    ${pad("Step", 22)}${pad("fps", 5)}${pad("mean", 8)}${pad("p95", 7)}${pad("vsync 1/2/3/4+", 16)}${pad("gpu busy", 14)}${pad("change", 18)}${pad("cpu", 8)}${pad("bound", 6)}${pad("draws", 14)}notes`);
    for (const sample of play.benchmark) {
      const delta = breakdownDelta(play.benchmark, sample);
      const change = delta
        ? `${delta.ms >= 0 ? "+" : ""}${delta.ms.toFixed(1)}ms ${delta.percent >= 0 ? "+" : ""}${delta.percent.toFixed(0)}%${delta.basis === "frame" ? "*" : ""}`
        : "-";
      const mean = meanFrameMs(sample.frames);
      const vsync = sample.frames?.vsync.map((share) => (share * 100).toFixed(0)).join("/") ?? "-";
      const busy = sample.gpuBusy ? `${sample.gpuBusy.medianMs.toFixed(1)} (${sample.gpuBusy.p95Ms.toFixed(0)})` : "-";
      const viewFirst = play.benchmark.find((entry) => isBreakdownBaseline(entry) && entry.view === sample.view) ?? first;
      const notes = [
        sample.warmup ? "warm-up" : "", breakdownNotes(scene.name, method, play.benchmark, sample, viewFirst), occlusionText(sample), deviceText(sample.device),
      ].filter(Boolean).join("; ");
      lines.push(`    ${pad(sample.label, 22)}${pad(sample.frames ? sample.frames.fps.toFixed(0) : "-", 5)}${pad(mean !== null ? `${mean.toFixed(1)}ms` : "-", 8)}${pad(sample.frames ? `${sample.frames.p95Ms.toFixed(0)}ms` : "-", 7)}${pad(vsync, 16)}${pad(busy, 14)}${pad(change, 18)}${pad(ms(sample.cpuMs), 8)}${pad(frameBound(sample.frames, sample.cpuMs) ?? "-", 6)}${pad(sample.skipped ? "-" : sample.draws ? rangeText(sample.draws, 0) : String(sample.drawCalls), 14)}${notes}`.trimEnd());
    }
  } else if (play.benchmark.length && mode === "profile") {
    lines.push(...profileLines(scene));
  } else if (play.soak) {
    lines.push(...soakLines(play.soak, play.frameCap, report.deviceStates));
  } else if (play.benchmark.length) {
    // The device's column only where the host reports it: the header says so once where it does not.
    const reported = play.benchmark.some((sample) => sample.device);
    lines.push(`  Benchmark (frame cap lifted to ${BENCHMARK_FRAME_CAP}):`, `  Frames in flight: ${framesInFlightText(play.benchmark)}`, `    ${pad("Profile", 18)}${pad("fps", 6)}${pad("p95", 8)}${pad("cpu", 20)}${pad("gpu", 20)}${pad("draws", 14)}${reported ? `${pad("resolution", 20)}device` : "resolution"}`);
    for (const sample of play.benchmark) {
      lines.push(`    ${pad(sample.label, 18)}${pad(sample.frames ? sample.frames.fps.toFixed(0) : "-", 6)}${pad(sample.frames ? `${sample.frames.p95Ms.toFixed(0)}ms` : "-", 8)}${pad(msText(sample.cpu), 20)}${pad(msText(sample.gpu), 20)}${pad(sample.draws ? rangeText(sample.draws, 0) : String(sample.drawCalls), 14)}${reported ? `${pad(sample.resolution ?? "-", 20)}${deviceText(sample.device) || "-"}` : sample.resolution ?? "-"}`);
    }
    lines.push(`  Highest tier at 60 fps: ${bestProfile([play.benchmark], SMOOTH) ?? "none"}; at 30 fps: ${bestProfile([play.benchmark], PLAYABLE) ?? "none"}`);
    lines.push(...narrowedRowLines(play.benchmark));
    // What each tier draws, and what it compiled: a tier that draws as much as another scales pixels only.
    lines.push(...drawPassTable(play.benchmark, "Profile", 18), ...cpuPassTable(play.benchmark, "Profile", 18));
    const programs = play.benchmark.filter((sample) => sample.programs);
    if (programs.length) lines.push(`  Programs after each profile: ${programs.map((sample) => `${sample.label} ${sample.programs!.programs} (${sample.programs!.neverDrawn} never drawn)`).join("; ")}`);
  }
  const session = scene.session;
  if (session) {
    const textures = session.textures;
    lines.push(`  Session: ${session.runtimeMode ?? "unknown"} runtime; ${session.diagnostics.length} report entr${session.diagnostics.length === 1 ? "y" : "ies"}${session.droppedDiagnostics ? ` (+${session.droppedDiagnostics} dropped)` : ""}${textures ? `; textures ${textures.before}→${textures.after ?? "?"}${textures.leak ? " LEAK" : ""}` : ""}`);
    for (const entry of session.diagnostics.slice(0, MAX_LOG_LINES)) {
      lines.push(`    [${entry.severity}] ${entry.code} x${entry.count}: ${clip(entry.message)}${entry.assetGuid ? ` @${entry.assetGuid}` : ""}${entry.nodeId ? `/${entry.nodeId}` : ""}`);
    }
  }
  const logs = play.logs.slice(-MAX_LOG_LINES);
  if (logs.length) {
    lines.push(`  Play log (last ${logs.length} of ${play.logs.length} errors/warnings):`);
    for (const entry of logs) lines.push(`    [${entry.severity}] ${clip(entry.message)}`);
  }
  return lines;
}

function mb(bytes: number | null): string | null {
  return bytes === null ? null : `${Math.round(bytes / 1048576)} MB`;
}

/** One resource sample: time into the check, what the Engines held, and the step it was at. */
function resourceLine(sample: FeatureTestCheckResources): string {
  const memory = [
    `${sample.effects} shaders${sample.compiling ? ` (${sample.compiling} compiling)` : ""}`,
    ...(sample.playFrames ? [`Play drawn ${sample.playFrames.drawn}, held ${sample.playFrames.held}${sample.playFrames.contextLosses ? `, CONTEXT LOST ${sample.playFrames.contextLosses}x` : ""}`] : []),
    `${sample.textures} textures (${mb(sample.textureBytes)})`,
    ...(sample.jsHeapBytes !== null ? [`JS heap ${mb(sample.jsHeapBytes)}`] : []),
    ...(sample.appFootprintBytes !== null ? [`app ${mb(sample.appFootprintBytes)}`] : []),
    ...(sample.deviceAvailableBytes != null ? [`device free ${mb(sample.deviceAvailableBytes)}`] : []),
    ...(sample.appAvailableBytes != null ? [`app headroom ${mb(sample.appAvailableBytes)}`] : []),
    ...(deviceText(sample.device) ? [deviceText(sample.device)] : []),
    ...(sample.sceneObjects ? [`Scenes ${sample.sceneObjects.meshes} meshes, ${sample.sceneObjects.materials} materials, ${sample.sceneObjects.textures} textures`] : []),
    ...(sample.changeJournal ? [`change journal ${sample.changeJournal.entries} (lag ${sample.changeJournal.maxLag})`] : []),
    ...(sample.recordChars != null ? [`record ${Math.round(sample.recordChars / 1024)} KB`] : []),
  ];
  return `  ${pad(s(sample.atMs), 9)}${memory.join("; ")}; ${clip(sample.step, 80)}`;
}

function pad(text: string, width: number): string {
  return text.length >= width ? `${text} ` : text.padEnd(width);
}

/** A live preserveDrawingBuffer value (`presentation.preserve`) as on, off or unknown. */
function preserveText(value: string | undefined): string {
  if (value === undefined) return "unknown";
  return value === "true" ? "on" : value === "false" ? "off" : value;
}

/**
 * A measured sample's flags: shaders first drawn or compiling while it sampled, and the settings it changed against the
 * first baseline of its camera (UNEXPECTED for a field outside its step's `fields`; a baseline or warm-up window that
 * differs was NOT RESTORED), or that it changed nothing (its setting already had that value).
 */
function settingNotes(
  sample: FeatureTestBenchmarkSample, first: FeatureTestBenchmarkSample | undefined, fields: readonly string[],
): string[] {
  const notes: string[] = [];
  const unsettled = sample.unsettled;
  if (unsettled && (unsettled.firstDraws > 0 || unsettled.compiling > 0))
    notes.push(`COMPILING: ${unsettled.firstDraws} first drawn, ${unsettled.compiling} compiling`);
  // What its commands compiled before the window, apart from the window's frames.
  const switched = sample.switched;
  if (switched && (switched.firstDraws > 0 || (switched.programs ?? 0) !== 0))
    notes.push(`switch: ${switched.firstDraws} first drawn (${switched.stalls} long), programs ${switched.programs === null ? "?" : `${switched.programs >= 0 ? "+" : ""}${switched.programs}`}, ${(switched.ms / 1000).toFixed(1)} s`);
  // A baseline after its view's first (whose `enter` commands may draw what the view shows for the first time) returns
  // to a state already drawn: a restore that still gained programs linked them right before its window (a program the
  // Engine already had, made again), so its frames are not the state's. `programs` is the net change: a link and a
  // release in the same switch read +0.
  if (isBreakdownBaseline(sample) && !/(^| )baseline 1$/.test(sample.label) && (switched?.programs ?? 0) > 0)
    notes.push(`RESTORE LINKED: programs +${switched!.programs}`);
  if (first?.settings && sample.settings && sample !== first) {
    const changes = settingsChanges(first.settings, sample.settings);
    const field = (change: string) => change.slice(0, change.indexOf("="));
    if (isBreakdownBaseline(sample) || sample.warmup) {
      if (changes.length) notes.push(`NOT RESTORED: ${changes.join(", ")}`);
    } else {
      const own = changes.filter((change) => fields.includes(field(change)));
      const other = changes.filter((change) => !fields.includes(field(change)));
      if (own.length) notes.push(own.join(", "));
      else notes.push("no setting changed");
      if (other.length) notes.push(`UNEXPECTED: ${other.join(", ")}`);
    }
  }
  return notes;
}

/**
 * A Breakdown step's flags (`settingNotes`), or why it was skipped; for a water detail step the FFT grid it ran, for an
 * add-one step that includes another its cost beyond that one, and an add-one step past the cap.
 */
function breakdownNotes(
  sceneName: string,
  method: FeatureTestBreakdownMethod,
  samples: readonly FeatureTestBenchmarkSample[],
  sample: FeatureTestBenchmarkSample,
  first: FeatureTestBenchmarkSample | undefined,
): string {
  if (sample.skipped) return `skipped (${sample.skipped})`;
  const step = isBreakdownBaseline(sample) || sample.warmup ? undefined : breakdownStep(sceneName, sample.label, method);
  const notes = settingNotes(sample, first, step?.fields ?? []);
  // The FFT grid a water detail step ran: resolution-independent work the detail may change.
  if (step?.fields?.includes("water.fft") && sample.settings?.["water.fft"]) notes.push(`fft ${sample.settings["water.fft"]}`);
  if (step?.includes) {
    const label = sample.view ? `${sample.view} ${step.includes}` : step.includes;
    const included = samples.find((entry) => entry.label === label && entry.view === sample.view && !entry.skipped);
    const own = breakdownDelta(samples, sample);
    const part = included ? breakdownDelta(samples, included) : null;
    if (own && part && own.basis === part.basis) {
      const ms = own.ms - part.ms;
      notes.push(`own ${ms >= 0 ? "+" : ""}${ms.toFixed(1)}ms beyond ${step.includes}`);
    }
  }
  if (method === "add-one" && !sample.warmup && !isBreakdownBaseline(sample)) {
    const value = sample.gpuBusy?.medianMs ?? null;
    if (value !== null && value > ADD_ONE_CAP_MS) notes.push(`OVER ${ADD_ONE_CAP_MS} ms: the GPU may have changed speed`);
  }
  return notes.join("; ");
}

/** A change against baselines as `-1.2ms -5%`, or `-`. */
function deltaText(delta: BaselineDelta | null): string {
  if (!delta) return "-";
  return `${delta.ms >= 0 ? "+" : ""}${delta.ms.toFixed(1)}ms ${delta.percent >= 0 ? "+" : ""}${delta.percent.toFixed(0)}%`;
}

/** Occlusion culling while sampled, as `stat draws` shows it. */
function occlusionText(sample: FeatureTestBenchmarkSample): string {
  return sample.occlusion
    ? `occlusion culled ${sample.occlusion.culled}/${sample.occlusion.tested}; ${sample.occlusion.triangles} tris; ${sample.occlusion.ms.toFixed(2)} ms${
      sample.occlusion.idle ? `; idle ${Math.round(sample.occlusion.idle * 100)}%` : ""}`
    : "";
}

/**
 * A Profile row's world renderer work per drawn frame while sampled (`work`): strict readiness checks, outline-only
 * checks and shadow admissions with their time, and the graph builds in the window; the counters that grew.
 */
function workText(sample: FeatureTestBenchmarkSample): string {
  const work = sample.work;
  const drawn = sample.presentation?.drawn;
  if (!work || !drawn) return "";
  const perFrame = (value: number) => (value / drawn).toFixed(1);
  const parts = [
    work.strictReadinessChecks ? `${perFrame(work.strictReadinessChecks)} readiness checks (${perFrame(work.readinessProbeMs)} ms)` : "",
    work.outlineReadinessChecks ? `${perFrame(work.outlineReadinessChecks)} outline checks` : "",
    work.shadowAdmissions ? `${perFrame(work.shadowAdmissions)} shadow admissions (${perFrame(work.shadowAdmissionMs)} ms)` : "",
  ].filter(Boolean);
  const builds = work.graphBuilds ? `${work.graphBuilds} graph ${work.graphBuilds === 1 ? "build" : "builds"}` : "";
  return [parts.length ? `work/frame: ${parts.join(", ")}` : "", builds].filter(Boolean).join("; ");
}

/** A Profile row's native memory counters as it ended (`memory`): the device's free memory and the app's headroom. */
function memoryText(sample: FeatureTestBenchmarkSample): string {
  const memory = sample.memory;
  if (!memory) return "";
  return [
    memory.deviceAvailableBytes !== null ? `device free ${mb(memory.deviceAvailableBytes)}` : "",
    memory.appAvailableBytes !== null ? `app headroom ${mb(memory.appAvailableBytes)}` : "",
  ].filter(Boolean).join("; ");
}

/** Reasons a Profile row prints for its held frames. */
const PROFILE_ROW_HELD_REASONS = 2;

/** The shadow atlas and its maps as a row ended: `atlas 4096; maps 2048x3, 1024x6` (map size x tiles). */
function shadowAtlasText(sample: FeatureTestBenchmarkSample): string {
  const atlas = sample.shadowAtlas;
  if (!atlas) return "";
  if (!atlas.edge) return "no shadow atlas";
  return `atlas ${atlas.edge}${atlas.maps.length ? `; maps ${atlas.maps.map((map) => `${map.mapSize}x${map.passes}`).join(", ")}` : ""}`;
}

/**
 * A Profile row's flags (`settingNotes`), `no setting changed` for a step whose setting already had its value, overlaps,
 * UNSETTLED where its baselines differ by more than its own change, a shadow step's atlas and maps, its change beyond
 * the step it includes, and why it held frames while sampled (its top reasons).
 */
function profileNotes(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample, first: FeatureTestBenchmarkSample | undefined): string {
  if (sample.skipped) return `no setting changed (${sample.skipped})`;
  const step = isBreakdownBaseline(sample) || sample.warmup ? undefined : profileStep(sample.label);
  const comparison = profileComparison(samples, sample);
  const reasons = sample.presentation?.held ? heldReasonsText(sample.presentation.heldReasons, PROFILE_ROW_HELD_REASONS) : "";
  const included = step?.includes
    ? samples.find((entry) => entry.view === sample.view && entry.label === `${sample.view ? `${sample.view} ` : ""}${step.includes}`)
    : undefined;
  const part = included ? profileComparison(samples, included) : null;
  const beyond = comparison && part && comparison.basis === part.basis ? comparison.change.ms - part.change.ms : null;
  const shadows = step?.fields?.some((field) => field.startsWith("shadows")) || (isBreakdownBaseline(sample) && sample === first);
  return [
    sample.warmup ? "warm-up" : "", profileCpuSlow(samples, sample) ? "CPU SLOW" : "", ...settingNotes(sample, first, step?.fields ?? []), step?.overlaps ? "overlaps" : "",
    comparison?.unsettled ? `UNSETTLED: its baselines differ by ${comparison.spread!.toFixed(1)} ms, more than its change` : "",
    comparison && comparison.after === null ? "one baseline" : "",
    comparison?.straddles ? "STRADDLES A STATE CHANGE: its baselines are in different states" : "",
    structureNote(samples, sample),
    beyond !== null ? `${beyond >= 0 ? "+" : ""}${beyond.toFixed(1)}ms beyond ${step!.includes}` : "",
    shadows ? shadowAtlasText(sample) : "",
    occlusionText(sample), workText(sample), memoryText(sample), deviceText(sample.device), reasons ? `held: ${reasons}` : "",
  ].filter(Boolean).join("; ");
}

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** The share of its attempts a sample's view held while sampled, as `23%`, or `-` unmeasured. */
function heldShareText(sample: FeatureTestBenchmarkSample): string {
  const share = sample.presentation ? heldShare(sample.presentation) : null;
  return share === null ? "-" : percent(share);
}

/** The scene's own hold rate from a Profile's warm-up, and what each step's wait allows against it. */
function holdRateText(rate: NonNullable<FeatureTestCheckSceneResult["play"]["profile"]>["holdRate"]): string {
  if (!rate) return "unmeasured (no presentation counts)";
  return `the warm-up held ${rate.heldPerSecond.toFixed(1)} frames/s, ${percent(rate.share)} of attempts; each step waits for a ${PROFILE_HOLD_WINDOW_MS / 1000} s window holding at most ${percent(rate.share + PROFILE_HOLD_MARGIN)} (+${Math.round(PROFILE_HOLD_MARGIN * 100)} points)`;
}

/** The instance pool line: groups, pooled members and retained empty groups. */
function instancePoolText(pool: NonNullable<FeatureTestCheckSceneResult["play"]["profile"]>["instancePool"]): string {
  if (!pool) return "unreported";
  return `${pool.groups} groups; ${pool.pooled} pooled; ${pool.retained} retained empty`;
}

/** The resolution a Profile held for every row (`profileResolutionPin`). */
function heldResolutionText(held: NonNullable<FeatureTestCheckSceneResult["play"]["profile"]>["resolution"] | null): string {
  if (!held) return "not pinned";
  const before = held.levelBefore === null ? "" : `; Play was at scaling level ${held.levelBefore.toFixed(2)} before`;
  return `scale ${held.scale} (level ${(1 / held.scale).toFixed(2)}) for every row, the session's own scale${before}`;
}

/** Minutes and seconds into the sweep: `2:05`. */
function clock(ms: number | null): string {
  return ms === null ? "?" : soakClock(ms);
}

/** The control view's visits (`profileDrift`), and its change from the first visit to the last in GPU busy and CPU. */
function driftLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const visits = profileDrift(samples);
  if (!visits.length) return [`  Drift (${PROFILE_CONTROL_VIEW} view, revisited unchanged): no visit measured`];
  const value = (ms: number | null) => (ms === null ? "-" : ms.toFixed(1));
  const firstGpu = visits.find((visit) => visit.gpuMs !== null)?.gpuMs ?? null;
  const lastGpu = visits.findLast((visit) => visit.gpuMs !== null)?.gpuMs ?? null;
  const firstCpu = visits.find((visit) => visit.cpuMs !== null)?.cpuMs ?? null;
  const lastCpu = visits.findLast((visit) => visit.cpuMs !== null)?.cpuMs ?? null;
  const firstNormalised = visits.find((visit) => visit.cpuNormalisedMs !== null)?.cpuNormalisedMs ?? null;
  const lastNormalised = visits.findLast((visit) => visit.cpuNormalisedMs !== null)?.cpuNormalisedMs ?? null;
  const synthetic = profileCpuSyntheticDrift(samples);
  const change = (from: number | null, to: number | null) =>
    from === null || to === null || from === 0 ? "-" : `${to - from >= 0 ? "+" : ""}${(to - from).toFixed(1)}ms ${to - from >= 0 ? "+" : ""}${(((to - from) / from) * 100).toFixed(0)}%`;
  return [
    `  Drift (${PROFILE_CONTROL_VIEW} view, revisited unchanged; at m:ss into the sweep, gpu busy / cpu ms (cpu normalised to the run's fastest synthetic CPU load)): ${visits.map((visit) => `${visit.label} ${clock(visit.atMs)} ${value(visit.gpuMs)}/${value(visit.cpuMs)} (${value(visit.cpuNormalisedMs)})`).join("; ")}`,
    `  Drift first to last visit: gpu busy ${change(firstGpu, lastGpu)}; cpu ${change(firstCpu, lastCpu)}; cpu normalised ${change(firstNormalised, lastNormalised)} (what remains once the CPU's own speed is taken out is ours); discount a step's change by the drift around it`,
    synthetic
      ? `  CPU synthetic load first to last: ${synthetic.percent >= 0 ? "+" : ""}${synthetic.percent.toFixed(0)}% (${synthetic.firstMs.toFixed(1)} > ${synthetic.lastMs.toFixed(1)} ms, fastest repeat of the fixed load after each row's window)`
      : "  CPU synthetic load first to last: unmeasured",
  ];
}

/** A row's synthetic CPU load as fastest/median repeat in ms (`6.1/6.3`), or `-` where not run. */
function cpuSyntheticText(sample: FeatureTestBenchmarkSample): string {
  const load = sample.cpuSynthetic;
  return load ? `${load.minMs.toFixed(1)}/${load.medianMs.toFixed(1)}` : "-";
}

function serialFrameText(sample: FeatureTestBenchmarkSample): string {
  const frame = sample.gpuProbe?.serial?.frameMs;
  return frame === null || frame === undefined ? "-" : frame.toFixed(1);
}

/** The structure most frames of a row had (`GlSignatureStats.modal`); null where unrecorded. */
function modalStructure(sample: FeatureTestBenchmarkSample | undefined): string | null {
  return sample?.gpuProbe?.signature?.modal ?? null;
}

/** A row whose frames mostly had another pass structure than its view's first baseline: the engine submitted different passes. */
function structureNote(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample): string {
  const own = modalStructure(sample);
  const reference = modalStructure(samples.find((entry) => isBreakdownBaseline(entry) && entry.view === sample.view && modalStructure(entry) !== null));
  return own !== null && reference !== null && own !== reference ? `STRUCTURE ${own}, not its view's first baseline's ${reference}` : "";
}

/** Texels in millions: `67.1M`. */
function texelsText(texels: number): string {
  return `${(texels / 1e6).toFixed(texels >= 1e7 ? 0 : 1)}M`;
}

const PROBE_STAGES = ["other", "shadows", "captures", "main", "effects", "tail"] as const;
type ProbeStage = (typeof PROBE_STAGES)[number];

function stageOf(probe: SampledGpuProbe | undefined, stage: ProbeStage) {
  return probe?.serial?.stages.find((entry) => entry.stage === stage);
}

/** A serial stage's time, `<=` before an upper bound (a stage done before the frame's first poll). */
function stageText(probe: SampledGpuProbe | undefined, stage: ProbeStage): string {
  const entry = stageOf(probe, stage);
  return entry ? `${entry.censored ? "<=" : ""}${entry.ms.toFixed(1)}` : "-";
}

/**
 * The GPU probes of every row that has them: the serial probe's frame, cold frame, submission and stages and its
 * synthetic load, then the window's GL signature, shadow counters and `requestAnimationFrame` rate.
 */
function gpuProbeLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const rows = samples.filter((sample) => sample.gpuProbe);
  if (!rows.length) return ["  GPU probes: none (the Engine reports none)"];
  const lines = [
    "  GPU probes. Serial (after each row's window, rendering held until the GPU finished, then frames one at a time, median of the warm ones, ms): frame = first fence submitted to last done; cold = the first frame after the drain; sub = CPU submission (the frame cannot read below it); f-sub = frame less sub; burst = then frames submitted unpaced, frames in flight unlimited: the median time between consecutive frames' GPU completions, max(GPU frame, CPU submission) unrounded to display intervals but floored by the animation frame rate; other, shadows, captures (with mirrors and probes), main (objects, water, outlines), effects (geometry and post), tail (from the output's upscale or copy on: Scene Layers, the held image) = each stage's completion less the later of its submission and the stage before, <= where it was done before the frame's first poll (an upper bound); synth = the fixed synthetic load, warm (cold). Window (medians per frame): structure = hash of the ordered passes without draw counts, its share of the frames / distinct structures; passes, clears, blits, draws = GL calls; cleared, covered = texels cleared and texels of every pass's viewports; maps = shadow maps redrawn/kept/redrawing every frame; sh texels = shadow texels redrawn (tiles); atlas = edge and generation (how many atlases the Scene has made); rAF = animation frames per second, rendered or not",
    `    ${pad("Step", 28)}${pad("frame", 7)}${pad("cold", 7)}${pad("sub", 6)}${pad("f-sub", 7)}${pad("burst", 7)}${PROBE_STAGES.map((stage) => pad(stage, 9)).join("")}${pad("synth", 12)}${pad("structure", 20)}${pad("passes", 7)}${pad("clears", 7)}${pad("blits", 6)}${pad("draws", 6)}${pad("cleared", 8)}${pad("covered", 8)}${pad("maps", 9)}${pad("sh texels", 12)}${pad("atlas", 11)}${pad("rAF", 5)}notes`,
  ];
  const one = (value: number | null | undefined) => value === null || value === undefined ? "-" : value.toFixed(1);
  for (const sample of rows) {
    const probe = sample.gpuProbe!;
    const { signature, shadows, serial } = probe;
    const generation = shadows ? shadows.generationFirst === shadows.generationLast ? `g${shadows.generationLast}` : `g${shadows.generationFirst}>${shadows.generationLast}` : "";
    const strangers = serial && signature ? [...new Set(serial.hashes.filter((hash) => hash !== signature.modal))] : [];
    const notes = [
      serial?.failed ? `serial stopped: ${serial.failed} (${serial.frames} frames)` : "",
      serial?.splits ? `${serial.splits} fences split a pass` : "",
      strangers.length ? `serial frames drew ${strangers.join(", ")}` : "",
    ].filter(Boolean).join("; ");
    lines.push(`    ${pad(sample.label, 28)}${pad(one(serial?.frameMs), 7)}${pad(one(serial?.coldMs), 7)}${pad(one(serial?.cpuMs), 6)}${pad(serial && serial.frameMs !== null && serial.cpuMs !== null ? one(serial.frameMs - serial.cpuMs) : "-", 7)}${pad(one(probe.burst?.periodMs), 7)}${PROBE_STAGES.map((stage) => pad(stageText(probe, stage), 9)).join("")}${pad(serial && serial.syntheticMs !== null ? `${serial.syntheticMs.toFixed(1)} (${one(serial.syntheticColdMs)})` : "-", 12)}${pad(signature ? `${signature.modal} ${Math.round(signature.modalShare * 100)}%/${signature.distinct}` : "-", 20)}${pad(signature ? String(signature.passes) : "-", 7)}${pad(signature ? String(signature.clears) : "-", 7)}${pad(signature ? String(signature.blits) : "-", 6)}${pad(signature ? String(signature.draws) : "-", 6)}${pad(signature ? texelsText(signature.texelsCleared) : "-", 8)}${pad(signature ? texelsText(signature.texelsCovered) : "-", 8)}${pad(shadows ? `${shadows.redrawn}/${shadows.cached}/${shadows.continuous}` : "-", 9)}${pad(shadows ? `${texelsText(shadows.texels)} (${shadows.tiles})` : "-", 12)}${pad(shadows ? `${shadows.atlasEdge} ${generation}` : "-", 11)}${pad(probe.raf ? probe.raf.perSecond.toFixed(0) : "-", 5)}${notes}`.trimEnd());
  }
  return lines;
}

/**
 * Each serial-probed row's CPU submission per stage: `other 1.1; shadows 6.4; ...`, so the stage whose calls the
 * context makes the page wait for shows.
 */
function serialSubmissionLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const rows = samples.filter((sample) => sample.gpuProbe?.serial?.stages.length);
  if (!rows.length) return [];
  return [
    "  Serial submission by stage (ms, median over the warm serial frames): from the return of the fence before the stage (the frame's start fence for the first) to the return of its own fenceSync, which in WebKit waits until the GPU process has taken the stage's calls; each frame's stages sum to its sub; Safari's clock steps in about 1 ms, so read differences over 1 ms",
    ...rows.map((sample) => `    ${pad(sample.label, 28)}${PROBE_STAGES.flatMap((stage) => {
      const entry = stageOf(sample.gpuProbe, stage);
      return entry ? [`${stage} ${entry.subMs.toFixed(1)}`] : [];
    }).join("; ")}`),
  ];
}

/** Each Profile view's first baseline's WebGL calls (`FeatureTestBenchmarkSample.webGl`). */
function webGlRowLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const rows = samples.filter((sample) => sample.webGl);
  if (!rows.length) return [];
  return [
    `  ${WEBGL_CALLS_LEGEND}; sampled after each view's first baseline, its window and probes done, gpubusy on as in every row:`,
    ...rows.map((sample) => `    ${pad(sample.label, 28)}${webGlCallsText(sample.webGl!)}`),
  ];
}

/** Passes a row lists in its pass timers: those over this many ms, largest first. */
const TIMER_PASS_MS = 0.1;

/**
 * Each row's pass timers (`gpuprobe timers`): its GPU frame, each stage and the passes over `TIMER_PASS_MS`; one line
 * where the context had no timer queries.
 */
function passTimerLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const rows = samples.filter((sample) => sample.gpuProbe?.timers);
  if (!rows.length) return [];
  if (rows.every((sample) => !sample.gpuProbe!.timers!.available)) return ["  GPU pass timers: absent (the context has no timer queries, EXT_disjoint_timer_query_webgl2)"];
  const one = (value: number | null | undefined) => value === null || value === undefined ? "-" : value.toFixed(1);
  const lines = [
    `  GPU pass timers (timer queries after each row's window, each frame given a GPU head start outlasting its CPU submission so a pass holds GPU work alone; median ms per frame): frame = every pass; stages as the serial probe's; head = the head start's GPU ms / frames dropped as it ended too soon; passes = each frame graph task or owner pass over ${TIMER_PASS_MS} ms, largest first`,
    `    ${pad("Step", 28)}${pad("frame", 7)}${PROBE_STAGES.map((stage) => pad(stage, 9)).join("")}${pad("head", 10)}passes`,
  ];
  for (const sample of rows) {
    const timers = sample.gpuProbe!.timers!;
    const stage = (name: ProbeStage) => timers.stages.find((entry) => entry.stage === name)?.ms;
    const passes = timers.passes.filter((entry) => entry.ms >= TIMER_PASS_MS).sort((a, b) => b.ms - a.ms)
      .map((entry) => `${entry.label} ${entry.ms.toFixed(2)}`).join(", ");
    const note = timers.failed ? ` (stopped: ${timers.failed}, ${timers.frames} frames)` : "";
    lines.push(`    ${pad(sample.label, 28)}${pad(one(timers.frameMs), 7)}${PROBE_STAGES.map((name) => pad(one(stage(name)), 9)).join("")}${pad(timers.headStart ? `${one(timers.headStart.ms)}/${timers.headStart.starved}` : "-", 10)}${passes}${note}`.trimEnd());
  }
  return lines;
}

/** Every distinct pass structure the rows recorded, once, with the rows it was the usual one of and its pass list. */
function frameStructureLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const structures = new Map<string, { passes: string[]; modalOf: string[]; frames: number }>();
  for (const sample of samples) {
    const signature = sample.gpuProbe?.signature;
    if (!signature) continue;
    for (const structure of signature.structures) {
      let entry = structures.get(structure.hash);
      if (!entry) structures.set(structure.hash, entry = { passes: structure.passes, modalOf: [], frames: 0 });
      entry.frames += structure.frames;
      if (structure.hash === signature.modal) entry.modalOf.push(sample.label);
    }
  }
  if (!structures.size) return [];
  const lines = ["  Frame structures (each pass: its framebuffer, D the backbuffer and F1, F2... others by first use in the frame; v its viewports; clears as buffers@area, c colour, d depth, s stencil; blits as b size; x draws; inv invalidates; as its first frame drew it):"];
  for (const [hash, entry] of structures) {
    const rows = entry.modalOf.length > 4 ? `${entry.modalOf.slice(0, 4).join(", ")} and ${entry.modalOf.length - 4} more` : entry.modalOf.join(", ");
    lines.push(`    ${hash}: ${entry.frames} frames, ${entry.modalOf.length ? `usual in ${entry.modalOf.length} rows (${rows})` : "never the usual one"}`);
    for (const pass of entry.passes) lines.push(`      ${pass}`);
  }
  return lines;
}

/** A comparison's A, B, A values in its basis: `30.1 > 25.0 > 30.5`. */
function abaText(comparison: ProfileComparison): string {
  return `${comparison.before.toFixed(1)} > ${comparison.step.toFixed(1)} > ${comparison.after === null ? "-" : comparison.after.toFixed(1)}`;
}

/**
 * A Profile's section: settings, pool, restore check, drift, the rows, their draws per pass, and per view the steps
 * ranked by their change in GPU busy.
 */
function profileLines(scene: FeatureTestCheckSceneResult): string[] {
  const samples = scene.play.benchmark;
  const profile = scene.play.profile;
  const first = samples.find(isBreakdownBaseline);
  const drift = breakdownWarmupDrift(samples);
  const timed = samples.find((sample) => sample.gpuBusy);
  const lines = [
    `  Profile at the session's quality tier and frame cap (${frameCapText(scene.play.frameCap)}), about 14 minutes on a desktop: a short warm-up at the control view, then at fixed camera views every step twice between baselines, A B A B A, the camera held between them; each step and baseline sampled 3 s with gpubusy and the passive GPU probes once no shader is first drawn or compiling for 1 s, then probed with serialised frames, a burst, the pass timers and the synthetic CPU load before it is restored (GPU probes, below):`,
    `  Settings: ${first?.settings ? Object.entries(first.settings).map(([field, value]) => `${field} ${value}`).join("; ") : "unknown"}`,
    `  Frames in flight: ${framesInFlightText(samples)}`,
    `  Resolution held: ${heldResolutionText(profile?.resolution ?? null)}`,
    drift
      ? `  Warm-up drift: first window ${drift.firstMs.toFixed(1)} ms, steady ${drift.steadyMs.toFixed(1)} ms (${drift.percent >= 0 ? "+" : ""}${drift.percent.toFixed(0)}%) over ${drift.windows} windows${drift.basis === "frame" ? " (mean frame)" : " (gpu busy)"}`
      : "  Warm-up drift: unmeasured (fewer than two windows)",
    ...driftLines(samples),
    `  Instance pool: ${instancePoolText(profile?.instancePool ?? null)}`,
    `  Hold rate: ${holdRateText(profile?.holdRate ?? null)}`,
    profile?.endChanges
      ? profile.endChanges.length ? `  NOT RESTORED at the end: ${profile.endChanges.join(", ")}` : "  Restored: every setting as before the first step"
      : "  Restored: not checked",
    "  Legend: step labels start with their view (light: few draws; heavy: many draws, no Mirror on screen, the control view; mirror: Mirrors and capture monitors on screen); mean, p95 = frame time (it lands on whole display intervals: read gpu busy); intervals 1/2/3/4+ = % of the window's animation frames (rAF callbacks, held and skipped renders included) lasting 1, 2, 3, 4 or more display intervals, each rounded to the nearest whole interval of 16.7 ms (60 Hz): an even 40 fps reads about 50/50/0/0, 60 fps broken by long frames mostly 1 with a 3 or 4+ tail; cpu = median CPU frame cost; cpu synth = the fixed synthetic CPU load run on the main thread after the row's window, fastest/median of its repeats in ms: the CPU's own speed then (CPU SLOW in notes = more than " + `${Math.round(PROFILE_CPU_SLOW_SHARE * 100)}` + "% slower than the run's fastest); gpu busy = median (p95) GPU time per frame from fences (with a frame already queued it equals the frame period, in whole display intervals: a step's change in it is then not a cost); serial = the serial probe's whole-frame GPU time, each frame rendered alone after the GPU finished the last; bound = gpu (frames over 1.5x the CPU cost), vsync (at 60 Hz) or cpu; draws = median (range) per frame; held = share of the view's attempts it held while sampled (notes: the top reasons); change = gpu busy against the baselines of its view around the step (a baseline's: against its view's first), or mean frame time where gpu busy is missing (marked *); cpu change = the same in CPU cost; work/frame = the world renderer's strict readiness checks, outline checks and shadow admissions (their ms) per drawn frame, and its graph builds while sampled; device free, app headroom = the device's free and inactive memory and what the app process may still allocate, as the sample ended; thermal, low power = the device's thermal state and Low Power Mode then; world / backbuffer = the world's render size @ its scaling level, and the backbuffer's size (Scene Layers and the output's upscale draw there); atlas, maps = the shadow atlas edge and each map's size x tiles; overlaps = its saving is part of another step's; UNEXPECTED, NOT RESTORED, COMPILING and UNSETTLED (its two baselines differ by more than its change) mark a row not to trust",
    `  Timing: ${timed?.gpuBusy ? `gpu busy read as each Engine frame starts, every ${timed.gpuBusy.pollMs.toFixed(1)} ms (completion read at frame granularity: a frame whose GPU work ends before the next frame starts reads at least the time to that start)` : "no gpu busy (no fences)"}`,
    `    ${pad("Step", 28)}${pad("fps", 5)}${pad("mean", 8)}${pad("p95", 7)}${pad("intervals 1/2/3/4+", 19)}${pad("cpu", 8)}${pad("cpu synth", 11)}${pad("gpu busy", 14)}${pad("serial", 8)}${pad("bound", 6)}${pad("draws", 14)}${pad("held", 6)}${pad("state", 6)}${pad("change", 16)}${pad("cpu change", 16)}${pad("world / backbuffer", 26)}notes`,
  ];
  for (const sample of samples) {
    const mean = meanFrameMs(sample.frames);
    const busy = sample.gpuBusy ? `${sample.gpuBusy.medianMs.toFixed(1)} (${sample.gpuBusy.p95Ms.toFixed(0)})` : "-";
    const change = sample.warmup ? null : breakdownDelta(samples, sample);
    const cpu = profileComparison(samples, sample)?.cpu ?? (isBreakdownBaseline(sample) ? breakdownCpuDelta(samples, sample) : null);
    lines.push(`    ${pad(sample.label, 28)}${pad(sample.frames ? sample.frames.fps.toFixed(0) : "-", 5)}${pad(mean !== null ? `${mean.toFixed(1)}ms` : "-", 8)}${pad(sample.frames ? `${sample.frames.p95Ms.toFixed(0)}ms` : "-", 7)}${pad(intervalsText(sample.frames), 19)}${pad(ms(sample.cpuMs), 8)}${pad(cpuSyntheticText(sample), 11)}${pad(busy, 14)}${pad(serialFrameText(sample), 8)}${pad(frameBound(sample.frames, sample.cpuMs) ?? "-", 6)}${pad(sample.skipped ? "-" : sample.draws ? rangeText(sample.draws, 0) : String(sample.drawCalls), 14)}${pad(heldShareText(sample), 6)}${pad(profileFrameState(samples, sample) ?? "-", 6)}${pad(`${deltaText(change)}${change?.basis === "frame" ? "*" : ""}`, 16)}${pad(deltaText(cpu), 16)}${pad(sample.resolution ? `${sample.resolution} / ${sample.backbuffer ?? "?"}` : "-", 26)}${profileNotes(samples, sample, first)}`.trimEnd());
  }
  lines.push(...drawPassTable(samples, "Step", 28), ...cpuPassTable(samples, "Step", 28), ...longFrameLines(samples));
  lines.push(...gpuProbeLines(samples), ...serialSubmissionLines(samples), ...passTimerLines(samples), ...frameStructureLines(samples));
  lines.push(...webGlRowLines(samples));
  lines.push("  Ranked by change at each view against baselines at its own GPU speed (synthetic load within 15%), the mean of its repeats (baseline > step > baseline), in the burst period where every row is GPU-bound (burst over 1.2x both its serial submission and the display interval; marked b), else the serial probe's frame time where the step and both its baselines have one and no serial frame stalled (submitted past 1.5x the window's CPU cost plus 2 ms; marked s), else gpu busy (* = mean frame time where gpu busy is missing); norm = the same with every row scaled to the run's fastest synthetic load; CPU SLOW = the step or a baseline around it ran the synthetic CPU load more than 15% slower than the run's fastest, so its cpu change is partly the device's; OTHER SPEED = no baseline ran at its speed, so the nearest were taken (a step that lightens the GPU's load can lower its clock by itself); ADDS WORK = the step adds work (the geometry pass drawn twice), ranked after the savings, largest first: its positive change is what that work costs:");
  const ranking = profileRanking(samples);
  for (const group of ranking) {
    lines.push(`    ${group.view ?? "scene camera"}:`);
    group.steps.forEach((entry, index) => lines.push(
      `      ${index + 1}. ${entry.state ? `[${entry.state}] ` : ""}${entry.cpuSlow ? "[CPU SLOW] " : ""}${entry.label}: ${deltaText(entry.change)}${entry.basis === "frame" ? "*" : entry.basis === "serial" ? " s" : entry.basis === "burst" ? " b" : ""} (${abaText(entry)}${entry.repeats > 1 ? `, mean of ${entry.repeats}` : ""})${entry.normalised ? `; norm ${deltaText(entry.normalised.change)}` : ""}${entry.speedMatched ? "" : "; OTHER SPEED"}; cpu ${deltaText(entry.cpu)}${entry.overlaps ? "; overlaps" : ""}${entry.adds ? "; ADDS WORK: + is its cost" : ""}${entry.unsettled ? "; UNSETTLED" : ""}${entry.after === null ? "; one baseline" : ""}`,
    ));
  }
  if (!ranking.length) lines.push("    none measured");
  const straddling = samples.flatMap((sample) => profileComparison(samples, sample)?.straddles ? [sample.label] : []);
  lines.push(`  Not ranked, straddling a state change: ${straddling.length ? straddling.join(", ") : "none"}`);
  return lines;
}

/** Each sampled Profile row's long frames by what ran in them (`longFramesText`); none where no row measured them. */
function longFrameLines(samples: readonly FeatureTestBenchmarkSample[]): string[] {
  const measured = samples.filter((sample) => sample.longFrames);
  if (!measured.length) return [];
  return [
    `  Long frames per row (${LONG_FRAMES_LEGEND}; samplers off = the row sampled with the GPU busy probe not polling, no GPU probe and no half-second diagnostics reads, so it has frames and long frames only):`,
    ...measured.map((sample) => `    ${pad(sample.label, 28)}${longFramesText(sample.longFrames!)}`),
  ];
}

/** A baseline's CPU cost against its view's first baseline. */
function breakdownCpuDelta(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample): BaselineDelta | null {
  const firstOfView = samples.find((entry) => isBreakdownBaseline(entry) && entry.view === sample.view && entry.cpuMs !== null);
  if (!firstOfView || firstOfView === sample || sample.cpuMs === null || firstOfView.cpuMs === null || firstOfView.cpuMs === 0) return null;
  const msChange = sample.cpuMs - firstOfView.cpuMs;
  return { ms: msChange, percent: (msChange / firstOfView.cpuMs) * 100 };
}

/** A counter's median over the sample, with its range when the samples differ. */
function rangeText(stats: CounterStats, digits: number): string {
  const text = (value: number) => value.toFixed(digits);
  return stats.min === stats.max ? text(stats.median) : `${text(stats.median)} (${text(stats.min)}-${text(stats.max)})`;
}

/** A frame cost's median and range in ms, or "-" where it was not measured. */
function msText(stats: CounterStats | null | undefined): string {
  return stats ? `${rangeText(stats, 1)}ms` : "-";
}

function ms(value: number | null): string {
  return value === null ? "-" : `${value.toFixed(1)}ms`;
}

type FrameTarget = { fps: number; p95Ms: number };
/** 60 fps with headroom for vsync jitter, and a steady 30 fps. */
const SMOOTH: FrameTarget = { fps: 55, p95Ms: 25 };
const PLAYABLE: FrameTarget = { fps: 28, p95Ms: 45 };

function meets(sample: FeatureTestBenchmarkSample | undefined, target: FrameTarget): boolean {
  return Boolean(sample?.frames && !sample.failed.length && sample.frames.fps >= target.fps && sample.frames.p95Ms <= target.p95Ms);
}

/** Highest quality tier that meets `target` in every sweep, or null. */
function bestProfile(sweeps: ReadonlyArray<readonly FeatureTestBenchmarkSample[]>, target: FrameTarget): string | null {
  let best: string | null = null;
  for (const { label } of FEATURE_TEST_BENCHMARK_PROFILES) {
    if (sweeps.every((sweep) => meets(sweep.find((sample) => sample.label === label), target))) best = label;
  }
  return best;
}

/**
 * The preserveDrawingBuffer A/B's comparison: per scene and camera, the median of the baselines' GPU-busy medians in
 * the scenes measured with it on (live) against those measured with it off; null unless both were measured.
 */
function preserveComparison(scenes: readonly FeatureTestCheckSceneResult[]): string | null {
  const groups = new Map<string, { on: number[]; off: number[] }>();
  const seen = { on: false, off: false };
  for (const scene of scenes) {
    const live = livePreserve([scene]);
    if (live !== "true" && live !== "false") continue;
    const side = live === "true" ? "on" : "off";
    seen[side] = true;
    for (const sample of scene.play.benchmark) {
      if (!isBreakdownBaseline(sample) || !sample.gpuBusy) continue;
      const key = sample.view ? `${scene.name} ${sample.view}` : scene.name;
      const group = groups.get(key) ?? { on: [], off: [] };
      group[side].push(sample.gpuBusy.medianMs);
      groups.set(key, group);
    }
  }
  if (!seen.on || !seen.off) return null;
  const median = (values: number[]) => counterStats(values)?.median ?? null;
  const entries = [...groups].map(([key, group]) => {
    const on = median(group.on);
    const off = median(group.off);
    if (on === null || off === null) return `${key} ${on?.toFixed(1) ?? "-"} vs ${off?.toFixed(1) ?? "-"} ms`;
    const diff = off - on;
    const sign = diff >= 0 ? "+" : "";
    return `${key} ${on.toFixed(1)} vs ${off.toFixed(1)} ms (off ${sign}${diff.toFixed(1)} ms, ${sign}${((diff / on) * 100).toFixed(0)}%)`;
  });
  return `preserveDrawingBuffer on vs off, median baseline gpu busy: ${entries.length ? entries.join("; ") : "no gpu busy (no fences)"}`;
}

/** A Breakdown's header lines: its tier and the A/B's passes, the on/off comparison, and how the A/B ended. */
function breakdownHeader(report: FeatureTestCheckReport, breakdown: FeatureTestBreakdownInfo): string[] {
  const passes = breakdown.passes.map((entry, index) => `pass ${index + 1} ${entry.preserveDrawingBuffer ? "on" : "off"}`).join(", ");
  if (!breakdown.ab) {
    const stored = breakdown.passes[0]?.preserveDrawingBuffer;
    return [
      `Breakdown: ${breakdown.method}; base ${breakdown.tier}; preserveDrawingBuffer ${stored === undefined ? "unknown" : stored ? "on" : "off"} (stored setting; no A/B)`,
      ...breakdown.notes,
    ];
  }
  const lines = [`Breakdown: ${breakdown.method}; base ${breakdown.tier}; preserveDrawingBuffer A/B: ${passes || "no pass"} (stored setting; each pass's live value below)`];
  const comparison = preserveComparison(report.scenes);
  if (comparison) lines.push(comparison);
  else if (breakdown.passes.length > 1) {
    const live = livePreserve(report.scenes);
    if (live !== undefined) lines.push(`preserveDrawingBuffer on vs off: no comparison, every measured pass ran with it ${preserveText(live)} (live)`);
  }
  lines.push(...breakdown.notes);
  return lines;
}

/** Plain-text report sized for pasting into a chat or issue. */
export function formatFeatureTestCheckReport(report: FeatureTestCheckReport, environment: FeatureTestCheckEnvironment): string {
  const passed = report.scenes.filter((scene) => scene.passed).length;
  // Play reports its adapter; an editor-only failure still names the viewport's.
  const adapter = report.scenes.map((scene) => scene.play.snapshot?.rendering?.adapter).find(Boolean)
    ?? report.scenes.map((scene) => scene.editor.gpu).find(Boolean);
  const breakdown = report.mode === "breakdown" ? report.breakdown : undefined;
  const verdicts = report.mode === "breakdown" ? report.scenes.map((scene) => breakdownVerdicts(scene, reportMethod(report))) : [];
  const flags = [
    ...(report.scenes.some((scene) => scene.play.profile?.endChanges?.length) ? ["; NOT RESTORED"] : []),
    ...(verdicts.some((entry) => entry.nonAdditive.length) ? ["; NON-ADDITIVE"] : []),
    ...(verdicts.some((entry) => entry.saturated) ? ["; SATURATED"] : []),
    ...(verdicts.some((entry) => entry.overCap) ? ["; OVER CAP"] : []),
  ].join("");
  const lines = [
    `Haptic Feature Test Check (${MODE_LABELS[report.mode]}); ${new Date(report.startedAt).toISOString()}`,
    `Result: ${passed}/${report.scenes.length} scenes passed${report.cancelled ? "; CANCELLED" : ""}${report.unfinished ? "; DID NOT FINISH" : ""}${flags}; took ${s(report.durationMs)}`,
    ...(report.unfinished ? [unfinishedLine(report)] : []),
    ...(breakdown?.warmMinutes !== null && breakdown?.warmMinutes !== undefined
      ? [`WARM DEVICE: previous run ended ${breakdown.warmMinutes} min ago`] : []),
    ...formatDiagnosticEnvironment(environment),
    `GPU: ${adapter ? `${adapter.vendor ?? "?"}; ${adapter.renderer ?? "?"}` : "unknown (no viewport or Play engine reported one)"}`,
    ...(report.deviceStates ? deviceStateLines(report.deviceStates) : []),
    ...(report.automation ? [automationLine(report.automation)] : []),
    ...(report.narrowing ? [narrowingLine(report.narrowing)] : []),
  ];
  const sweeps = report.scenes.map((scene) => scene.play.benchmark).filter((sweep) => sweep.length);
  if (report.mode === "benchmark") {
    lines.push(sweeps.length
      ? `Benchmark: highest tier every benchmarked scene holds at 60 fps: ${bestProfile(sweeps, SMOOTH) ?? "none"}; at 30 fps: ${bestProfile(sweeps, PLAYABLE) ?? "none"} (${sweeps.length}/${report.scenes.length} scenes benchmarked)`
      : "Benchmark: no scene reached Play");
  }
  if (breakdown) lines.push(...breakdownHeader(report, breakdown));
  lines.push("");
  const passes = breakdown?.passes.length ?? 0;
  let pass: number | undefined;
  for (const scene of report.scenes) {
    if (passes > 1 && scene.pass !== undefined && scene.pass !== pass) {
      pass = scene.pass;
      const live = livePreserve(report.scenes.filter((entry) => entry.pass === pass));
      const stored = breakdown!.passes[pass - 1]?.preserveDrawingBuffer;
      lines.push(`Pass ${pass} of ${passes}; preserveDrawingBuffer ${live !== undefined ? `${preserveText(live)} (live)` : stored !== undefined ? `${stored ? "on" : "off"} (stored)` : "unknown"}`, "");
    }
    lines.push(...sceneLines(scene, report), "");
  }
  if (report.pageErrors.length) {
    lines.push(`Page errors (${report.pageErrors.length}):`);
    for (const error of report.pageErrors.slice(0, MAX_LOG_LINES)) lines.push(`  ${clip(error)}`);
  }
  if (report.unfinished?.resources.length) {
    lines.push("", `Resources before it stopped (last ${report.unfinished.resources.length} samples, oldest first):`);
    for (const sample of report.unfinished.resources) lines.push(resourceLine(sample));
  }
  for (const session of report.stoppedSessions ?? []) lines.push("", ...stoppedSessionLines(session));
  return lines.join("\n").trimEnd();
}

/** Stages of a stopped session's trail a report lists: its last ones. */
const MAX_TRAIL_LINES = 24;
/** An event this long before the last sign of life is no cause of the stop: the page ran on after it. */
const CAUSE_WINDOW_MS = 15_000;
const NOTHING_RECORDED = "nothing recorded";

/** The "Did not finish" line: the step it reached and, from its page's trail, the most specific cause recorded. */
function unfinishedLine(report: FeatureTestCheckReport): string {
  const unfinished = report.unfinished!;
  const session = unfinished.page ? report.stoppedSessions?.find((entry) => entry.page === unfinished.page) : undefined;
  if (unfinished.stoppedBy) {
    // What the shell knows is what ended the page; the trail may still say what led to it.
    const recorded = session ? stopCause(session) : NOTHING_RECORDED;
    return `Did not finish: the app stopped while ${unfinished.step}: ${unfinished.stoppedBy}${recorded.startsWith(NOTHING_RECORDED) ? "" : `; recorded before it: ${recorded}`}.`;
  }
  if (!session) return `Did not finish: the app stopped (a crash or reload) while ${unfinished.step}; its page left no trail to say why.`;
  return `Did not finish: the app stopped while ${unfinished.step}: ${stopCause(session)}.`;
}

/** Whether a trail ended with the page's being hidden or closed in the ordinary way. */
function endedOrdinarily(session: FeatureTestStoppedSession): boolean {
  const last = session.marks.at(-1)?.stage;
  return last === "page: hidden" || last === "page: closed";
}

/** Event kinds (`SessionTrailEventKind`) by how specifically each says why a page stopped, most specific first. */
const CAUSES: ReadonlyArray<{ kind: string; text: (detail: string) => string }> = [
  { kind: "reload", text: (detail) => `the editor reloaded the page itself (${detail})` },
  { kind: "context lost", text: (detail) => `the WebGL context was lost (${detail})` },
  { kind: "error screen", text: (detail) => `an error screen was shown: ${detail}` },
  { kind: "game worker", text: (detail) => `the game worker failed: ${detail}` },
  { kind: "uncaught error", text: (detail) => `an uncaught error: ${detail}` },
  { kind: "unhandled rejection", text: (detail) => `an unhandled rejection: ${detail}` },
  { kind: "resource failed to load", text: (detail) => `a resource failed to load: ${detail}` },
  { kind: "storage", text: (detail) => `browser storage failed: ${detail}` },
];

/**
 * The most specific cause a stopped page's trail recorded within `CAUSE_WINDOW_MS` of its last sign of life, with how
 * long before it, or what its lifecycle says: a page that recorded no close, hide or reload of its own was stopped by
 * the system (a WebKit content process killed for memory, or a crash). What came after the page began to unload
 * (`beforeunload`) is its consequence (WebKit fails in-flight imports then), unless a reload of ours began it.
 */
export function stopCause(session: FeatureTestStoppedSession): string {
  const before = (at: number) => `, ${s(Math.max(0, session.lastAliveAt - at))} before the last sign of life`;
  const lastEvents = session.events.filter((event) => session.lastAliveAt - event.at <= CAUSE_WINDOW_MS);
  const unloading = lastEvents.findIndex((event) => event.kind === "page" && event.detail.startsWith("unloading"));
  const recent = unloading >= 0 ? lastEvents.slice(0, unloading) : lastEvents;
  const chunk = recent.findLast((event) => event.kind === "chunk import failed");
  if (chunk) {
    const reloaded = lastEvents.some((event) => event.kind === "reload" && event.at >= chunk.first);
    return `a failed chunk import (${chunk.detail})${reloaded ? ", then the page reloaded itself" : ""}${before(chunk.at)}`;
  }
  for (const cause of CAUSES) {
    const event = recent.findLast((entry) => entry.kind === cause.kind);
    if (event) return `${cause.text(event.detail)}${before(event.at)}`;
  }
  if (unloading >= 0) {
    return `the page was reloaded or navigated away by the browser or the user (beforeunload${before(lastEvents[unloading]!.at)}), with no reload of the editor's own`;
  }
  const last = session.marks.at(-1)?.stage;
  const close = lastEvents.findLast((event) => event.kind === "page" && event.detail.startsWith("closed"));
  if (last === "page: closed" || close) {
    return `the page was closed, reloaded or navigated away by the browser or the user (${close ? close.detail : "page: closed"}), with no reload of the editor's own`;
  }
  if (last === "page: hidden") return "the page was put away (hidden) and did not come back";
  // A hang the page came back from is no stop; one shortly before the end tells what the page went through.
  const stall = lastEvents.findLast((event) => event.kind === "stall");
  return `${NOTHING_RECORDED}: the system stopped the page (no error, reload, close or hide was recorded before it; a WebKit content process killed for memory, or a crash, looks like this)${stall ? `; it had hung shortly before (${stall.detail}${before(stall.at)})` : ""}`;
}

/** An event as a stopped session lists it, with how often and since when it repeated. */
function eventText(event: FeatureTestStoppedSession["events"][number], lastAliveAt: number): string {
  const repeats = event.count > 1 ? ` (${event.count}x, first ${s(Math.max(0, lastAliveAt - event.first))} before)` : "";
  return `${event.kind}: ${event.detail}${repeats}`;
}

/**
 * A session that stopped: when it was last alive, the stages it passed through last, each with how long before that
 * moment it was reached, and what it recorded (errors, failed imports, reloads, error screens, lost contexts, the
 * page's lifecycle), in time order with the same lead.
 */
function stoppedSessionLines(session: FeatureTestStoppedSession): string[] {
  const marks = session.marks.slice(-MAX_TRAIL_LINES);
  const omitted = session.marks.length - marks.length;
  const ago = (at: number) => s(Math.max(0, session.lastAliveAt - at)).padStart(8);
  const alive = new Date(session.lastAliveAt).toISOString();
  return [
    endedOrdinarily(session)
      ? `A session ended with its page closed or put away (a reload counts), last alive ${alive}.`
      : `A session stopped without closing (a freeze, a crash or a force close), last alive ${alive}.`,
    `Why: ${stopCause(session)}.`,
    ...(session.failedWrites
      ? [`${session.failedWrites} writes of its trail failed (browser storage full or unavailable): it may have run on after its last sign of life.`]
      : []),
    `Its last stages, each with how long before that it was reached${omitted ? ` (${omitted} earlier omitted)` : ""}:`,
    ...marks.map((mark) => `  ${ago(mark.at)}  ${clip(mark.stage)}`),
    ...(session.events.length
      ? ["What it recorded (errors, reloads, error screens, contexts, the page's lifecycle), each with how long before that it happened:",
        ...session.events.map((event) => `  ${ago(event.at)}  ${clip(eventText(event, session.lastAliveAt), 400)}`)]
      : ["It recorded no error, reload, error screen, lost context or page event."]),
  ];
}

/** The GPU backpressure mode the samples ran under (`framesinflight`) and the renders it skipped while they sampled. */
function framesInFlightText(samples: readonly { framesInFlight?: { mode: "off" | 2 | 3; skipped: number } }[]): string {
  const measured = samples.filter((sample) => sample.framesInFlight);
  if (!measured.length) return "not measured";
  const modes = [...new Set(measured.map((sample) => String(sample.framesInFlight!.mode)))];
  const skipped = measured.reduce((sum, sample) => sum + sample.framesInFlight!.skipped, 0);
  return `${modes.join(", ")} (${skipped} renders skipped while sampling)`;
}
