import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { liveHeapMegabytes, writeHeapSnapshot } from "./live-heap";
import type { SerializedScene } from "../packages/core/src/index.ts";
import { FEATURE_TEST_PROFILE_VIEWS } from "../apps/editor/src/lib/feature-test/layout";
import { glLiveObjects, installGlMemoryLedger, readGlMemoryLedger } from "./gl-memory-ledger";
import { replayFrames } from "./gl-frame-replay";
import { clickPlayAndWaitForOverlay, runConsoleCommand as sendConsoleCommand, waitForPlayLoaded } from "./play";
import { distribution, graphicsAdapter } from "./play-performance-fixture";
import { setPreviewScene } from "./preview-parity";
import { renderScaleWorkloads } from "./render-scale-workloads";
import {
  createFeatureTestProject,
  FEATURE_TEST_SCENES,
  openFeatureTestScene,
  reopenFeatureTestProject,
  seedEngineSettings,
  waitForTextureEncodes,
  type FeatureTestSceneName,
} from "./feature-test-project";

/**
 * Local FeatureTest performance route for agents. Opt-in: HAPTIC_PERF_FEATURE_TEST=1.
 * Creates the Feature Test starter through the real Create dialog, then for
 * each selected scene measures editor viewport frames and overlay Play
 * frames. It records one JSON report and asserts only that the route ran
 * cleanly; it never asserts a frame rate.
 *
 * Env: HAPTIC_PERF_SCENES (comma list of main|stress|world|lights|2d|sprites, default main,stress, or none with workloads),
 *      HAPTIC_PERF_WORKLOADS (comma list of `name:count`, e.g. `static:20000,crowd:200`: scenes built at that scale over a
 *      Feature Test scene's assets, `render-scale-workloads.ts`, each measured as a scene is),
 *      HAPTIC_PERF_SAMPLE_MS (default 15000), HAPTIC_PERF_SAMPLES (default 2),
 *      HAPTIC_PERF_EDITOR_SAMPLES (default HAPTIC_PERF_SAMPLES: the editor viewport's windows),
 *      HAPTIC_PERF_WARMUP_MS (default 10000), HAPTIC_PERF_SETTLE_MS (default 5000),
 *      HAPTIC_PERF_QUALITY (low|medium|high|ultra, applied with the Play console),
 *      HAPTIC_PERF_FRAMECAP (Play console `framecap`), HAPTIC_PERF_VIEWPORT_CAP (Engine Settings),
 *      HAPTIC_PERF_LARGE_WORLD=1 (turns the project's Large World Rendering on in Project Settings after creation,
 *      which rebuilds the project Engine before the first scene opens; the starter has it off),
 *      HAPTIC_PERF_COMMANDS (further Play console commands after the quality, separated by `;`),
 *      HAPTIC_PERF_PLAYS (default 1: Plays per scene, each after the editor's view is ready again),
 *      HAPTIC_PERF_REOPEN (default 1: also time reload + reopen), HAPTIC_PERF_LABEL,
 *      HAPTIC_PERF_OUT (absolute path that also receives the JSON report),
 *      HAPTIC_PERF_PROFILE=1 (with HAPTIC_PERF_OUT: a CPU profile of each scene's Play windows beside the report),
 *      HAPTIC_PERF_STUB_DRAWS=1 (Play's windows run with the game view's draws, clears and uniform uploads as no-ops, as a
 *      Feature Test Check's CPU measurement does: on a software renderer the frames then run at the frame cap, so
 *      `frameCpu`, `cpuMsPerPass` and the profile show the main thread's own warm cost, not the wait for the GPU),
 *      HAPTIC_PERF_VERIFY_SCOPED=1 (Play follows each scoped readiness probe with a whole one that must agree:
 *      `rendererWork.scopedReadinessMismatches`),
 *      HAPTIC_PERF_GPU_BUSY=1 (each Play window measures GPU-busy time per frame: `rendering.gpuBusy`),
 *      HAPTIC_PERF_VERIFY_BATCHES=1 (Play checks each Scene Layer pass whose draw batches kept their work against the
 *      full path: `layerWork[].batching.mismatches`, and each layer's drawable mesh list against a full filter every
 *      frame: `layerWork[].drawable.mismatches`),
 *      HAPTIC_PERF_VERIFY_DRAW_LISTS=1 (every fourth frame of each Scene Layer takes Babylon's full path, whose sorted
 *      lists must equal the layer's retained draw list: `layerWork[].drawList.mismatches`),
 *      HAPTIC_PERF_LAYER_PARITY=1 (after the windows, with the game paused, the play canvas and the overlay picks over the Scene
 *      Layers' interactive controls with the retained draw lists and with every layer frame on Babylon's full path, each
 *      frame redrawn after its switch (a paused view holds its picture) until the draw list counters show it took its
 *      path: `play.layerParity`, whose differing pixels and picks must be 0, `paths.*.took` true, else the step fails),
 *      HAPTIC_PERF_IDLE_HALF_RATE=1 (the editor viewport keeps Half Rate When Idle on; the route turns it off otherwise),
 *      HAPTIC_PERF_VERIFY_JOURNAL=1 (Play follows each shadow caster walk of the change journal with the full walk, which
 *      must find nothing more: `rendererWork.shadowJournal.mismatches` and `missedKinds`),
 *      HAPTIC_PERF_VERIFY_MIRRORS=1 (Play's Mirror surfaces also ask what changed on every render, as before a moved
 *      view skipped it, and count each render that would have decided otherwise: `rendererWork.mirrorPolls.mismatches`),
 *      HAPTIC_PERF_VERIFY_CAPTURES=1 (Play's Capture Only Actors captures also list by the walk of every mesh, which
 *      must agree with the list from their actors' meshes: `rendererWork.captureActorLists.mismatches`),
 *      HAPTIC_PERF_VERIFY_SNAPSHOTS=1 (Play's runtime checks every snapshot publish against a whole-World pass from the
 *      session's start: `snapshotMismatches` of each Play, which must be 0, else the step fails),
 *      HAPTIC_PERF_VERIFY_MIRROR_CROP=1 (each Mirror cull cropped to its surface's footprint also culls with the whole
 *      mirrored frustum and counts the meshes the crop left out within the widened footprint: `rendererWork.mirrorCrop.misses`),
 *      HAPTIC_PERF_VERIFY_OUTLINES=1 (each strict outline cull also culls the full way, splitting its candidates afresh and
 *      walking every occluder, and counts each that disagrees: `rendererWork.outlineCull.mismatches`),
 *      HAPTIC_PERF_VERIFY_PREPARATION=1 (each lean object and geometry pass in Play runs Babylon's own preparation, which
 *      draws, then the lean one into scratch, whose queues must match in order: `rendererWork.leanPreparation.mismatches`),
 *      HAPTIC_PERF_VERIFY_OCCLUSION=1 (each world view frame that keeps its occlusion buffer also draws the occluders again
 *      and filters once more, whose list must match in order: `occlusion.keptMismatches` of `keptChecks`),
 *      HAPTIC_PERF_OCCLUSION_EVERY_FRAME=1 (the world view runs its occlusion filter on every frame instead of backing off
 *      while it culls nothing: the comparison for `occlusion.skippedFrames`),
 *      HAPTIC_PERF_OCCLUSION_PARITY=1 (with HAPTIC_PERF_VIEWS, each held view, paused: the canvas drawn while occlusion
 *      backs off against one with the filter every frame, and a second backing-off frame as the control; each pair's
 *      `differing` must be 0: the view's step `occlusion parity`),
 *      HAPTIC_PERF_VERIFY_MIRROR_WORK=1 (each Mirror cull made from its render's shared candidates also walks the whole
 *      Scene, `rendererWork.mirrorCulls.mismatches`, and each light cluster block kept across another camera's turn is
 *      built afresh to compare, `rendererWork.lightClusters.mismatches`),
 *      HAPTIC_PERF_MIRROR_UNSHARED=1 (Play's Mirror culls each walk the whole Scene and light clusters build at every
 *      camera's turn, as before that work was shared: the old path, to measure against),
 *      HAPTIC_PERF_MIRROR_PARITY=1 (after the windows, held at the Profile mirror view with the game paused, the play canvas
 *      with the Mirrors' shared work and on the old path, compared pixel by pixel, each frame redrawn after its switch
 *      with every reflection drawn again; `paths.*` holds each frame's Mirror culls, candidate walks, reflection draws
 *      and cluster builds, and `took` must be true, else the step fails: `play.mirrorParity`),
 *      HAPTIC_PERF_DEVICE (`<width>x<height>@<scale>`, e.g. `1180x788@2`: the page's CSS viewport and device scale factor),
 *      HAPTIC_PERF_VIEWS (comma list of the Feature Test Check's Profile views, light|heavy|mirror, all in the main
 *      scene, or own for the camera any scene starts with: Play holds each in turn with `possess` instead of sampling the camera tour, and each view reports its GL pass structure and, with
 *      HAPTIC_PERF_GPU_PASSES=1, its GPU time per stage and pass from timer queries, `gpuprobe timers`),
 *      HAPTIC_PERF_VARIANTS (with HAPTIC_PERF_VIEWS: a JSON list of `{ label, commands?, restore?, hooks?, restoreHooks?, page?, restorePage? }`;
 *      `page` is the body of a page function given `scene` (the played world's), `hooks` (`__hapticPlayTest`) and `effects`
 *      (a patch over the render effects in use), such as `effects({ bloom: { enabled: false } })`; it may return a value
 *      for the step's `page`; `hooks` name boolean Play test hooks to call, such as `{ "unshareMirrorWork": true }`; each view measures its
 *      baseline, then each variant followed by its restore and the baseline again, A B A C A),
 *      HAPTIC_PERF_VARIANT_SHOTS (an absolute folder, with HAPTIC_PERF_VARIANTS: at each view, paused, the canvas on the
 *      baseline, again as the control, and on each variant (its `page` code included), saved as `<scene>-<view>-<label>.png`
 *      and compared pixel by pixel with the baseline (how many differ, the largest and the mean difference): the steps' `shots`),
 *      HAPTIC_PERF_SIGNATURE=0 (held views leave out their GL pass structure, to shorten a long list of variants),
 *      HAPTIC_PERF_REPLAY=frame|targets (each held view's GPU time per frame from replaying its recorded WebGL calls, and per
 *      target drawn into: `gl-frame-replay.ts`; run it with HAPTIC_PERF_COMMANDS="holdframes off"),
 *      HAPTIC_PERF_HOLD_MS (default 3000: each held view's measured window; it reports its animation frames' rate,
 *      `averageFps`, beside `drawnFps`, and the view's attempted, drawn and held frames, `view`),
 *      HAPTIC_PERF_MEMORY=1 (with HAPTIC_PERF_OUT: a memory timeline beside the report, `<out>.memory.json`: what the page
 *      asked WebGL to allocate every 250 ms (`gl-memory-ledger.ts`), each allocation or release of 4 MiB or more, the
 *      live objects at the phase marks, and the phase marks in epoch milliseconds; the editor settles again after the
 *      last Play; on Windows `perf-process-sampler.ps1` also samples the browser, GPU and renderer processes' dedicated GPU
 *      memory and private bytes into `<out>.gpu.csv`), HAPTIC_PERF_MEMORY_SAMPLER (another sampler script for it, started
 *      with `-Out <out>.gpu.csv -Stop <file> -Pids <pids> -IntervalMs 250` and stopped when the stop file appears).
 *
 * Each Play window reports the view's own frames (`view`, `drawnFps`: animation frames keep their cadence while the
 * view holds its picture), and from half-second readings its frame's main-thread time, draws, and both by pass
 * (`frameCpu`, `frameDraws`, `drawsPerPass`, `cpuMsPerPass`) and, where the Engine has timer queries, the frame's GPU
 * time (`frameGpu`). `settingsHoldMs` is how long the view took to draw again
 * after the console commands; `rendering.rendererWork.readinessBlockers` names what a failed readiness check waited for.
 *
 * Each Play also reports the WebGL programs linked from its click to its close (`programs`), keyed by their
 * shader sources: how many, how many while it loaded, how many distinct sources, and how many of those the
 * page had linked before that Play started (a repeat Play that keeps its programs links almost none of them).
 * After the windows (and after each held view's), a second of WebGL2 calls per drawn frame by name (`glCalls`:
 * `useProgram`, `bindBufferBase`, `bindBufferRange`, texture, vertex array and framebuffer binds, buffer writes, draws
 * and every `uniform*` call together), counted outside the timed windows.
 */
const ENABLED = process.env.HAPTIC_PERF_FEATURE_TEST === "1";

/** Runs a console command and waits until the console has closed: at a paced frame rate the next one otherwise finds it closing. */
async function runConsoleCommand(page: Page, command: string): Promise<void> {
  await sendConsoleCommand(page, command);
  await expect(page.locator("[data-tool]")).toBeHidden();
}

type EditorLoadHost = { __hapticEditorLoadTimings?: unknown; __perfMarkedEditorLoad?: unknown };
/** Marks the editor's last Scene viewport load before a Play. */
const markEditorLoad = (page: Page) => page.evaluate(() => {
  const host = globalThis as unknown as EditorLoadHost;
  host.__perfMarkedEditorLoad = host.__hapticEditorLoadTimings;
});
/** The load that rebuilt the editor's view after Stop, or null where Play kept the view and nothing reloaded. */
const editorReloadTimings = (page: Page) => page.evaluate(() => {
  const host = globalThis as unknown as EditorLoadHost;
  return host.__hapticEditorLoadTimings !== host.__perfMarkedEditorLoad ? host.__hapticEditorLoadTimings ?? null : null;
});
const number = (name: string, fallback: number, min = 0) => {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(value) && value >= min ? value : fallback;
};
const SAMPLE_MS = number("HAPTIC_PERF_SAMPLE_MS", 15_000, 1_000);
const SAMPLES = number("HAPTIC_PERF_SAMPLES", 2, 1);
const EDITOR_SAMPLES = number("HAPTIC_PERF_EDITOR_SAMPLES", SAMPLES, 0);
const WARMUP_MS = number("HAPTIC_PERF_WARMUP_MS", 10_000);
const SETTLE_MS = number("HAPTIC_PERF_SETTLE_MS", 5_000);
const QUALITY = process.env.HAPTIC_PERF_QUALITY ?? null;
const FRAMECAP = process.env.HAPTIC_PERF_FRAMECAP ?? null;
const LARGE_WORLD = process.env.HAPTIC_PERF_LARGE_WORLD === "1";
const COMMANDS = (process.env.HAPTIC_PERF_COMMANDS ?? "").split(";").map((command) => command.trim()).filter(Boolean);
const REOPEN = process.env.HAPTIC_PERF_REOPEN !== "0";
const PLAYS = number("HAPTIC_PERF_PLAYS", 1, 1);
/** A CPU profile of each scene's Play windows, beside `HAPTIC_PERF_OUT` (the measured frames carry its sampling cost). */
const PROFILE = process.env.HAPTIC_PERF_PROFILE === "1" && !!process.env.HAPTIC_PERF_OUT;
/** Play's windows run without their draws (`stubWebGlDraws`), so they time the main thread alone. */
const STUB_DRAWS = process.env.HAPTIC_PERF_STUB_DRAWS === "1";
/** Each scoped readiness probe in Play is followed by a whole one, which must agree (the measured frames carry its cost). */
const VERIFY_SCOPED = process.env.HAPTIC_PERF_VERIFY_SCOPED === "1";
/** Each Play window restarts the GPU-busy measurement (`gpubusy on`), so `rendering.gpuBusy` is that window's own. */
const GPU_BUSY = process.env.HAPTIC_PERF_GPU_BUSY === "1";
/** Each Scene Layer pass that keeps its batches' work is checked against the full path (the measured frames carry its cost). */
const VERIFY_BATCHES = process.env.HAPTIC_PERF_VERIFY_BATCHES === "1";
/** Every fourth Scene Layer frame takes Babylon's full path and checks the retained draw list against it (those frames carry its cost). */
const VERIFY_DRAW_LISTS = process.env.HAPTIC_PERF_VERIFY_DRAW_LISTS === "1";
/** After the windows, with the game paused: the Scene Layers' picture and picks with the retained draw list and on Babylon's full path. */
const LAYER_PARITY = process.env.HAPTIC_PERF_LAYER_PARITY === "1";
/** The world view runs its occlusion filter on every frame instead of backing off while it culls nothing. */
const OCCLUSION_EVERY_FRAME = process.env.HAPTIC_PERF_OCCLUSION_EVERY_FRAME === "1";
/** With HAPTIC_PERF_VIEWS, each held view, paused: the canvas with occlusion backing off and with it run every frame. */
const OCCLUSION_PARITY = process.env.HAPTIC_PERF_OCCLUSION_PARITY === "1";
/** Leaves Engine Settings' Half Rate When Idle on, to measure the idle editor viewport as a user has it by default. */
const IDLE_HALF_RATE = process.env.HAPTIC_PERF_IDLE_HALF_RATE === "1";
/** Each shadow caster walk of the change journal in Play is followed by the full walk (the measured frames carry its cost). */
const VERIFY_JOURNAL = process.env.HAPTIC_PERF_VERIFY_JOURNAL === "1";
/** Mirror surfaces in Play also ask what changed on every render (the measured frames carry its cost). */
const VERIFY_MIRRORS = process.env.HAPTIC_PERF_VERIFY_MIRRORS === "1";
/** Capture Only Actors captures in Play also list by the walk of every mesh (the measured frames carry its cost). */
const VERIFY_CAPTURES = process.env.HAPTIC_PERF_VERIFY_CAPTURES === "1";
/** Play's runtime checks every snapshot publish against a whole-World pass (the measured ticks carry its cost). */
const VERIFY_SNAPSHOTS = process.env.HAPTIC_PERF_VERIFY_SNAPSHOTS === "1";
/** Each cropped Mirror cull in Play also culls uncropped (the measured frames carry its cost). */
const VERIFY_MIRROR_CROP = process.env.HAPTIC_PERF_VERIFY_MIRROR_CROP === "1";
const VERIFY_OUTLINES = process.env.HAPTIC_PERF_VERIFY_OUTLINES === "1";
/** Each lean object and geometry pass in Play also runs Babylon's preparation (the measured frames carry its cost). */
const VERIFY_PREPARATION = process.env.HAPTIC_PERF_VERIFY_PREPARATION === "1";
/** Each world view frame that keeps its occlusion buffer also draws the occluders again (the measured frames carry its cost). */
const VERIFY_OCCLUSION = process.env.HAPTIC_PERF_VERIFY_OCCLUSION === "1";
/** Mirror culls from shared candidates and kept light cluster blocks are also made the old way (the measured frames carry its cost). */
const VERIFY_MIRROR_WORK = process.env.HAPTIC_PERF_VERIFY_MIRROR_WORK === "1";
/** Play runs the Mirrors' culls and the light clusters unshared, as before. */
const MIRROR_UNSHARED = process.env.HAPTIC_PERF_MIRROR_UNSHARED === "1";
/** After the windows: the paused mirror view with the shared Mirror work and on the old path. */
const MIRROR_PARITY = process.env.HAPTIC_PERF_MIRROR_PARITY === "1";
const DEVICE = /^(\d+)x(\d+)@(\d+(?:\.\d+)?)$/.exec(process.env.HAPTIC_PERF_DEVICE ?? "");
/** A Profile view of the main scene, or `own`: the camera the scene starts with, which any scene has. */
type ProfileViewName = keyof typeof FEATURE_TEST_PROFILE_VIEWS | "own";
const VIEWS = (process.env.HAPTIC_PERF_VIEWS ?? "").split(",").map((view) => view.trim())
  .filter((view): view is ProfileViewName => view === "own" || view in FEATURE_TEST_PROFILE_VIEWS);
const GPU_PASSES = process.env.HAPTIC_PERF_GPU_PASSES === "1";
/** Off: a held view leaves out its GL pass structure (`gpuprobe on`), about a third of a step's time in a long list of variants. */
const SIGNATURE = process.env.HAPTIC_PERF_SIGNATURE !== "0";
/** Each held view also replays its recorded frames (`gl-frame-replay.ts`): `frame` the whole frame, `targets` each target too. */
const REPLAY = process.env.HAPTIC_PERF_REPLAY === "frame" || process.env.HAPTIC_PERF_REPLAY === "targets" ? process.env.HAPTIC_PERF_REPLAY : null;
const HOLD_MS = number("HAPTIC_PERF_HOLD_MS", 3_000, 1_000);
type Variant = {
  label: string; commands?: string[]; restore?: string[]; hooks?: Record<string, boolean>; restoreHooks?: Record<string, boolean>;
  page?: string; restorePage?: string;
};
const VARIANTS = JSON.parse(process.env.HAPTIC_PERF_VARIANTS ?? "[]") as Variant[];
/** Where each variant's paused picture is saved beside its baseline's; none taken without it. */
const VARIANT_SHOTS = process.env.HAPTIC_PERF_VARIANT_SHOTS;
if (DEVICE) test.use({ viewport: { width: Number(DEVICE[1]), height: Number(DEVICE[2]) }, deviceScaleFactor: Number(DEVICE[3]) });
const MEMORY = process.env.HAPTIC_PERF_MEMORY === "1" && !!process.env.HAPTIC_PERF_OUT;
/** Each settled editor view and Play reports the page's live heap (`liveHeapMegabytes`); `snapshot` also writes both heaps beside the report. */
const LIVE_HEAP = process.env.HAPTIC_PERF_LIVE_HEAP === "1" || process.env.HAPTIC_PERF_LIVE_HEAP === "snapshot";
const HEAP_SNAPSHOT = process.env.HAPTIC_PERF_LIVE_HEAP === "snapshot" && !!process.env.HAPTIC_PERF_OUT;
/** Phase marks of the memory timeline, in epoch milliseconds, with the live WebGL objects of 4 MiB or more at some. */
const marks: Array<{ label: string; epochMs: number; live?: unknown }> = [];
async function mark(page: Page, label: string, live = false): Promise<void> {
  if (!MEMORY) return;
  marks.push({ label, epochMs: Date.now(), ...(live ? { live: await glLiveObjects(page, 4 * 1024 ** 2) } : {}) });
}
/** Scenes far larger than the starter's, measured as its scenes are (`render-scale-workloads.ts`). */
const WORKLOADS = renderScaleWorkloads(process.env.HAPTIC_PERF_WORKLOADS ?? "");
const SCENES = (process.env.HAPTIC_PERF_SCENES ?? (WORKLOADS.length ? "" : "main,stress"))
  .split(",")
  .map((scene) => scene.trim())
  .filter((scene): scene is FeatureTestSceneName => scene in FEATURE_TEST_SCENES);

type PlayHost = {
  __hapticPlayTest?: {
    tickIndex: () => number | null;
    snapshotMismatches: () => number | null;
    rendering: () => (Record<string, unknown> & {
      presentation?: { attempted: number; drawn: number; held: number; heldReasons: Record<string, number> };
    }) | null;
    scalability: () => { revision: number; status: string; message?: string } | undefined;
    liveObjectCounts: () => Record<string, number>;
    spawnableWarm: () => { materials: number; models: number; ms: number } | null;
    bootTimings?: () => Record<string, unknown> | null;
    stubWebGlDraws: (on: boolean) => boolean;
    verifyScopedReadinessProbes: (enabled: boolean) => void;
    verifyRetainedOverlayBatches: (enabled: boolean) => void;
    verifyLayerDrawLists: (enabled: boolean) => void;
    drawLayersFullPath: (enabled: boolean) => void;
    sceneLayerHitTargets: () => Array<{ layerId: string; mesh: string; x: number; y: number }>;
    sceneLayerPickHits: (points: ReadonlyArray<{ x: number; y: number }>) => string[][];
    verifyRenderChangeJournal: (enabled: boolean) => void;
    verifyMirrorContentPolls: (enabled: boolean) => void;
    verifyCaptureActorLists: (enabled: boolean) => void;
    verifyMirrorFootprintCrops: (enabled: boolean) => void;
    verifySharedOutlineCulls: (enabled: boolean) => void;
    verifyLeanPreparation: (enabled: boolean) => void;
    verifyKeptOcclusionBuffers: (enabled: boolean) => void;
    forceOcclusionEveryFrame: (enabled: boolean) => void;
    drawWholeSpatialGeometry: (enabled: boolean) => void;
    composeSpatialEffectsApart: (enabled: boolean) => void;
    displayColorHalfFloat: (enabled: boolean) => void;
    requestPausedRedraw: () => { accepted: boolean; reason?: string } | null;
    verifyMirrorSharedWork: (enabled: boolean) => void;
    unshareMirrorWork: (enabled: boolean) => void;
    redrawMirrorReflections: () => void;
  };
};

/** Calls each named boolean Play test hook (`__hapticPlayTest[name](value)`). */
async function callHooks(page: Page, hooks: Record<string, boolean> | undefined): Promise<void> {
  if (!hooks) return;
  await page.evaluate((entries) => {
    const host = (globalThis as unknown as { __hapticPlayTest: Record<string, (value: boolean) => void> }).__hapticPlayTest;
    for (const [name, value] of entries) host[name]!(value);
  }, Object.entries(hooks));
}

/**
 * Runs a variant's own page code (`Variant.page`) and returns what it returns: for what no console command switches,
 * such as one post effect of the project's or the meshes of one kind.
 */
async function runVariantCode(page: Page, body: string | undefined): Promise<unknown> {
  if (!body) return undefined;
  return page.evaluate(async (source) => {
    type Render = { effects: Record<string, unknown> } & Record<string, unknown>;
    type Hooks = {
      measuredScene(): unknown; setRenderSettings(settings: Render): void;
      scalability(): { effective: { render: Render } } | undefined;
    };
    const hooks = (globalThis as unknown as { __hapticPlayTest: Hooks }).__hapticPlayTest;
    const effects = (patch: Record<string, Record<string, unknown> | string | number>) => {
      const render = hooks.scalability()?.effective.render;
      if (!render) throw new Error("No render settings yet: run a quality command first.");
      const merged = Object.fromEntries(Object.entries(patch).map(([name, value]) =>
        [name, typeof value === "object" ? { ...(render.effects[name] as object), ...value } : value]));
      hooks.setRenderSettings({ ...render, effects: { ...render.effects, ...merged } });
    };
    const run = new Function("scene", "hooks", "effects", `return (async () => { ${source} })();`) as (...args: unknown[]) => Promise<unknown>;
    return run(hooks.measuredScene(), hooks, effects);
  }, body);
}

/** Snapshot verification stored before the editor boots (`snapshot-verification-setting.ts`), so every Play session starts with it. */
async function startWithSnapshotVerification(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("haptic:test:verifySnapshotPublishes", "on");
    } catch {
      /* No storage: each Play's check below fails the route. */
    }
  });
}

/** WebGL2 calls counted by name over a window (`glCallsPerFrame`): the Material record's binds and what they replace. */
const COUNTED_GL_CALLS = [
  "useProgram", "bindBufferBase", "bindBufferRange", "bindTexture", "bindVertexArray", "bindFramebuffer", "bufferSubData",
  "drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced", "texParameterf", "texParameteri",
] as const;

/**
 * The view's WebGL2 calls per drawn frame over `ms`, by name (`COUNTED_GL_CALLS`, and every `uniform*` call together as
 * `uniforms`; `kiloVertices` is what the draws hold), with the largest draws, counted by wrappers installed for the window alone, outside the timed windows.
 */
async function glCallsPerFrame(page: Page, ms: number) {
  return page.evaluate(async ([names, duration]) => {
    const proto = globalThis.WebGL2RenderingContext?.prototype as unknown as Record<string, unknown> | undefined;
    if (!proto) return null;
    const counts: Record<string, number> = { uniforms: 0 };
    const restore: Array<() => void> = [];
    // What the draws hold, in thousands of vertices: indices or vertices, times instances.
    const held: Record<string, (args: number[]) => number> = {
      drawElements: (args) => args[1]!, drawArrays: (args) => args[2]!,
      drawElementsInstanced: (args) => args[1]! * args[4]!, drawArraysInstanced: (args) => args[2]! * args[3]!,
    };
    counts.kiloVertices = 0;
    /** Vertices drawn by each distinct draw (its index or vertex count and instances), over the window. */
    const byDraw = new Map<string, number>();
    for (const name of Object.getOwnPropertyNames(proto)) {
      const counted = (names as readonly string[]).includes(name) ? name : /^uniform(\d|Matrix)/.test(name) ? "uniforms" : null;
      // Methods only: reading an accessor (`canvas`, `drawingBufferWidth`) off the prototype throws.
      const original = counted ? Object.getOwnPropertyDescriptor(proto, name)?.value : undefined;
      if (!counted || typeof original !== "function") continue;
      counts[counted] ??= 0;
      proto[name] = function (this: unknown, ...args: unknown[]) {
        counts[counted]! += 1;
        const vertices = held[name];
        if (vertices) {
          const drawn = vertices(args as number[]) / 1000;
          counts.kiloVertices! += drawn;
          const key = args.filter((_, index) => index > 0).join(" ");
          byDraw.set(`${name} ${key}`, (byDraw.get(`${name} ${key}`) ?? 0) + drawn);
        }
        return (original as (...values: unknown[]) => unknown).apply(this, args);
      };
      restore.push(() => { proto[name] = original; });
    }
    const host = (globalThis as unknown as { __hapticPlayTest?: { rendering(): { presentation?: { drawn: number } } | null } }).__hapticPlayTest;
    const before = host?.rendering()?.presentation?.drawn ?? 0;
    await new Promise((resolve) => setTimeout(resolve, duration));
    const frames = (host?.rendering()?.presentation?.drawn ?? 0) - before;
    for (const undo of restore) undo();
    const largestDraws = [...byDraw].sort((a, b) => b[1] - a[1]).slice(0, 16)
      .map(([draw, kiloVertices]) => ({ draw, kiloVertices: frames > 0 ? Math.round((kiloVertices / frames) * 10) / 10 : null }));
    return { frames, largestDraws, perFrame: Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, frames > 0 ? Math.round((count / frames) * 10) / 10 : null])) };
  }, [COUNTED_GL_CALLS, ms] as const);
}

/** Install long-task observation before the editor boots. */
async function recordLongTasks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const tasks: number[][] = [];
    (globalThis as unknown as { __ftLongTasks: number[][] }).__ftLongTasks = tasks;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) tasks.push([entry.startTime, entry.duration]);
      }).observe({ type: "longtask", buffered: true });
    } catch {
      /* Not supported: counts stay empty. */
    }
  });
}

/**
 * Record every WebGL program link with a hash of its shader sources, before the editor boots. Babylon's
 * `SHADER_NAME` line names the Effect (a NodeMaterial's build id), not the code, so it is left out.
 */
async function recordProgramLinks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const links: Array<[number, string]> = [];
    (globalThis as unknown as { __ftProgramLinks: Array<[number, string]> }).__ftProgramLinks = links;
    const SHADER_NAME = /^\s*(?:\/\/)?\s*#define\s+SHADER_NAME\b[^\n]*\n?/gm;
    const hash = (source: string) => {
      const text = source.replace(SHADER_NAME, "");
      let h = 0x811c9dc5;
      for (let index = 0; index < text.length; index++) h = Math.imul(h ^ text.charCodeAt(index), 0x01000193);
      return `${(h >>> 0).toString(36)}-${text.length}`;
    };
    for (const context of [globalThis.WebGL2RenderingContext, globalThis.WebGLRenderingContext]) {
      if (!context) continue;
      const link = context.prototype.linkProgram;
      context.prototype.linkProgram = function (this: WebGL2RenderingContext, program: WebGLProgram) {
        try {
          const sources = (this.getAttachedShaders(program) ?? []).map((shader) => this.getShaderSource(shader) ?? "");
          links.push([performance.now(), hash(sources.join("\u0000"))]);
        } catch {
          /* A lost context: the link is not counted. */
        }
        return link.call(this, program);
      };
    }
  });
}

/** The programs linked from `since` to `until`, and how many of their sources the page linked before `since`. */
async function programLinks(page: Page, since: number, loadedAt: number, until: number) {
  return page.evaluate(([from, loaded, to]) => {
    const links = (globalThis as unknown as { __ftProgramLinks?: Array<[number, string]> }).__ftProgramLinks ?? [];
    const earlier = new Set(links.filter(([at]) => at < from!).map(([, key]) => key));
    const window = links.filter(([at]) => at >= from! && at <= to!);
    const distinct = new Set(window.map(([, key]) => key));
    return {
      linked: window.length,
      duringLoad: window.filter(([at]) => at < loaded!).length,
      afterLoad: window.filter(([at]) => at >= loaded!).length,
      distinct: distinct.size,
      linkedEarlier: [...distinct].filter((key) => earlier.has(key)).length,
    };
  }, [since, loadedAt, until]);
}

async function longTasksSince(page: Page, since: number) {
  return page.evaluate((from) => {
    const tasks = ((globalThis as unknown as { __ftLongTasks?: number[][] }).__ftLongTasks ?? []).filter(
      ([start]) => start! >= from,
    );
    return { count: tasks.length, totalMs: tasks.reduce((sum, [, duration]) => sum + duration!, 0) };
  }, since);
}

async function pageNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now());
}

/** Main-thread busy fraction from CDP task time over wall time. */
async function busyFraction<T>(cdp: CDPSession, work: () => Promise<T>): Promise<{ result: T; busy: number | null }> {
  const metrics = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(metrics.map((metric) => [metric.name, metric.value])) as Record<string, number>;
  };
  const before = await metrics();
  const result = await work();
  const after = await metrics();
  const wall = (after.Timestamp ?? 0) - (before.Timestamp ?? 0);
  const task = (after.TaskDuration ?? 0) - (before.TaskDuration ?? 0);
  return { result, busy: wall > 0 ? task / wall : null };
}

type ViewportMeasurement = {
  elapsedMs: number;
  frameSamples: Array<{ intervalMs: number | null; cpuMs: number; documentVisible: boolean }>;
  resourceSamples: Array<{ sceneMeshes: number; estimatedTextureBytes: number; estimatedGeometryBytes: number }>;
};

async function measureViewport(page: Page, durationMs: number) {
  const measurement = await page.evaluate(
    (ms) =>
      (globalThis as unknown as {
        __hapticViewportTest: { measureRenderingBaseline: (ms: number) => Promise<unknown> };
      }).__hapticViewportTest.measureRenderingBaseline(ms),
    Math.min(durationMs, 30_000),
  ) as ViewportMeasurement;
  const frames = measurement.frameSamples;
  const resources = measurement.resourceSamples;
  const peak = (value: (sample: ViewportMeasurement["resourceSamples"][number]) => number) =>
    resources.length ? Math.max(...resources.map(value)) : null;
  return {
    elapsedMs: measurement.elapsedMs,
    hiddenFrameSamples: frames.filter((frame) => !frame.documentVisible).length,
    presentedIntervals: distribution(frames.flatMap((frame) => (frame.intervalMs === null ? [] : [frame.intervalMs]))),
    viewportRenderCpu: distribution(frames.map((frame) => frame.cpuMs)),
    peakViewportMeshes: peak((sample) => sample.sceneMeshes),
    peakEstimatedTextureBytes: peak((sample) => sample.estimatedTextureBytes),
    peakEstimatedGeometryBytes: peak((sample) => sample.estimatedGeometryBytes),
  };
}

/** Each pass's median over the readings (`RenderDiagnostics.drawPasses` or `drawPassMs`), passes that stayed at zero left out. */
function passMedians(readings: unknown[]): Record<string, number> | null {
  const byPass = new Map<string, number[]>();
  for (const reading of readings) {
    if (!reading || typeof reading !== "object") continue;
    for (const [pass, value] of Object.entries(reading))
      if (typeof value === "number") byPass.set(pass, [...(byPass.get(pass) ?? []), value]);
  }
  if (!byPass.size) return null;
  const medians: Record<string, number> = {};
  for (const [pass, values] of byPass) {
    const median = Math.round((distribution(values).medianMs ?? 0) * 100) / 100;
    if (median > 0) medians[pass] = median;
  }
  return medians;
}

/** requestAnimationFrame cadence and worker ticks during overlay Play. */
async function samplePlay(page: Page, durationMs: number) {
  const sample = await page.evaluate(async (ms) => {
    const host = globalThis as unknown as PlayHost;
    const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const tickStart = host.__hapticPlayTest?.tickIndex() ?? null;
    // The first reading starts the per-pass timing, so every later one holds a timed frame.
    const presentedAtStart = host.__hapticPlayTest?.rendering()?.presentation ?? null;
    const first = await frame();
    let previous = first;
    let read = first;
    const intervals: number[] = [];
    const readings: Array<Record<string, unknown>> = [];
    for (;;) {
      const now = await frame();
      intervals.push(now - previous);
      previous = now;
      if (now - read >= 500) {
        read = now;
        const rendering = host.__hapticPlayTest?.rendering();
        if (rendering) readings.push({ drawCalls: rendering.drawCalls, cpuMs: rendering.cpuMs, gpuMs: rendering.gpuMs, drawPasses: rendering.drawPasses, drawPassMs: rendering.drawPassMs });
      }
      if (now - first >= ms) break;
    }
    const tickEnd = host.__hapticPlayTest?.tickIndex() ?? null;
    const presentedAtEnd = host.__hapticPlayTest?.rendering()?.presentation ?? null;
    return {
      elapsedMs: previous - first,
      intervals,
      readings,
      // The view's own frames: animation frames keep their cadence while the view holds or skips its draws.
      view: presentedAtStart && presentedAtEnd
        ? {
            attempted: presentedAtEnd.attempted - presentedAtStart.attempted,
            drawn: presentedAtEnd.drawn - presentedAtStart.drawn,
            held: presentedAtEnd.held - presentedAtStart.held,
            heldReasons: presentedAtEnd.heldReasons,
          }
        : null,
      ticks: tickStart !== null && tickEnd !== null ? tickEnd - tickStart : null,
      scalability: host.__hapticPlayTest?.scalability() ?? null,
      visibility: document.visibilityState,
      rendering: host.__hapticPlayTest?.rendering() ?? null,
    };
  }, durationMs);
  const intervals = distribution(sample.intervals);
  const stalls = (thresholdMs: number) => sample.intervals.filter((value) => value > thresholdMs).length;
  const rendering = (sample.rendering ?? {}) as Record<string, unknown>;
  const draws = distribution(sample.readings.flatMap((reading) => (typeof reading.drawCalls === "number" ? [reading.drawCalls] : [])));
  return {
    elapsedMs: sample.elapsedMs,
    averageFps: intervals.samples && sample.elapsedMs > 0 ? (intervals.samples * 1000) / sample.elapsedMs : null,
    drawnFps: sample.view && sample.elapsedMs > 0 ? (sample.view.drawn * 1000) / sample.elapsedMs : null,
    view: sample.view,
    // The last quality change's acknowledgement: a failed one names what its preparation waited for.
    scalability: sample.scalability ? { revision: sample.scalability.revision, status: sample.scalability.status, message: sample.scalability.message } : null,
    intervals,
    stallsOver33Ms: stalls(33.4),
    stallsOver100Ms: stalls(100),
    tickHz: sample.ticks !== null && sample.elapsedMs > 0 ? (sample.ticks * 1000) / sample.elapsedMs : null,
    visibility: sample.visibility,
    // Half-second readings over the window: one frame's value says little where passes draw on alternate frames.
    frameCpu: distribution(sample.readings.flatMap((reading) => (typeof reading.cpuMs === "number" ? [reading.cpuMs] : []))),
    // The Engine's GPU frame time from timer queries (null without them: a view sharing its Engine's frame).
    frameGpu: distribution(sample.readings.flatMap((reading) => (typeof reading.gpuMs === "number" ? [reading.gpuMs] : []))),
    frameDraws: { median: draws.medianMs, max: draws.longestMs },
    drawsPerPass: passMedians(sample.readings.map((reading) => reading.drawPasses)),
    cpuMsPerPass: passMedians(sample.readings.map((reading) => reading.drawPassMs)),
    rendering: {
      drawCalls: rendering.drawCalls ?? null,
      cpuMs: rendering.cpuMs ?? null,
      gpuMs: rendering.gpuMs ?? null,
      gpuBusy: rendering.gpuBusy ?? null,
      frameBackpressure: rendering.frameBackpressure ?? null,
      settings: rendering.settings ?? null,
      rendererWork: rendering.rendererWork ?? null,
      layerWork: rendering.layerWork ?? null,
      layerBatches: rendering.layerBatches ?? null,
      layerFrame: rendering.layerFrame ?? null,
      shadowRetained: rendering.shadowRetained ?? null,
      shadowPasses: rendering.shadowPasses ?? null,
      occlusion: rendering.occlusion ?? null,
      instancePool: rendering.instancePool ?? null,
      width: rendering.width ?? null,
      height: rendering.height ?? null,
      scalingLevel: rendering.scalingLevel ?? null,
      resources: rendering.resources ?? null,
    },
  };
}

/** The live heap at `label`, or null unless `HAPTIC_PERF_LIVE_HEAP` asks for it. */
async function readLiveHeap(cdp: CDPSession, label: string): Promise<number | null> {
  if (!LIVE_HEAP) return null;
  const megabytes = await liveHeapMegabytes(cdp);
  if (HEAP_SNAPSHOT) await writeHeapSnapshot(cdp, `${process.env.HAPTIC_PERF_OUT}.${label}.heapsnapshot`);
  return megabytes;
}

async function measurePlay(page: Page, cdp: CDPSession, scene: string) {
  const started = Date.now();
  const linksSince = await pageNow(page);
  await mark(page, "play: click");
  await clickPlayAndWaitForOverlay(page);
  const overlayShownMs = Date.now() - started;
  await mark(page, "play: overlay shown");
  await expect(page.getByTestId("play-blocked-dialog")).toHaveCount(0);
  await waitForPlayLoaded(page, 180_000);
  const sceneLoadedMs = Date.now() - started;
  const loadedAt = await pageNow(page);
  await mark(page, "play: loaded", true);
  await expect(page.getByTestId("play-canvas")).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(
      () => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.tickIndex() ?? -1),
      { timeout: 180_000 },
    )
    .toBeGreaterThan(30);
  const playBootMs = Date.now() - started;
  const bootTimings = await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.bootTimings?.() ?? null);
  await mark(page, "play: ticking", true);
  const worldDebug = await page.evaluate(() => {
    const settings = (globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.settings as Record<string, string> | undefined;
    return settings?.["world.debug"] ?? null;
  });
  // The share of the boot spent compiling what Play may spawn, before the first frame.
  const spawnableWarm = await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.spawnableWarm() ?? null);
  if (VERIFY_SCOPED) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyScopedReadinessProbes(true));
  if (VERIFY_BATCHES) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyRetainedOverlayBatches(true));
  if (VERIFY_DRAW_LISTS) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyLayerDrawLists(true));
  if (VERIFY_JOURNAL) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyRenderChangeJournal(true));
  if (VERIFY_MIRRORS) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyMirrorContentPolls(true));
  if (VERIFY_CAPTURES) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyCaptureActorLists(true));
  if (VERIFY_MIRROR_CROP) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyMirrorFootprintCrops(true));
  if (VERIFY_OUTLINES) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifySharedOutlineCulls(true));
  if (VERIFY_PREPARATION) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyLeanPreparation(true));
  if (VERIFY_OCCLUSION) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyKeptOcclusionBuffers(true));
  if (OCCLUSION_EVERY_FRAME) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.forceOcclusionEveryFrame(true));
  if (VERIFY_MIRROR_WORK) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyMirrorSharedWork(true));
  if (MIRROR_UNSHARED) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.unshareMirrorWork(true));
  if (QUALITY) {
    await runConsoleCommand(page, `quality ${QUALITY}`);
  }
  if (FRAMECAP) await runConsoleCommand(page, `framecap ${FRAMECAP}`);
  for (const command of COMMANDS) await runConsoleCommand(page, command);
  // A quality change holds the last frame until its Material variants have compiled: the windows measure what follows.
  const settingsHoldMs = await waitForViewDrawing(page);
  if (STUB_DRAWS) expect(await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.stubWebGlDraws(true))).toBe(true);
  await page.waitForTimeout(WARMUP_MS);
  if (PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
    await cdp.send("Profiler.start");
  }
  const views = VIEWS.length ? await measureViews(page, scene) : null;
  const windows = [];
  for (let index = 0; index < (views ? 0 : SAMPLES); index += 1) {
    if (GPU_BUSY) await runConsoleCommand(page, "gpubusy on");
    const since = await pageNow(page);
    const { result, busy } = await busyFraction(cdp, () => samplePlay(page, SAMPLE_MS));
    windows.push({ ...result, mainThreadBusy: busy, longTasks: await longTasksSince(page, since) });
  }
  if (PROFILE) {
    const { profile } = await cdp.send("Profiler.stop");
    await cdp.send("Profiler.disable");
    writeFileSync(`${process.env.HAPTIC_PERF_OUT}.${scene}-play.cpuprofile`, JSON.stringify(profile));
  }
  if (STUB_DRAWS) await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.stubWebGlDraws(false));
  const parity = LAYER_PARITY ? await layerParity(page) : null;
  const mirror = MIRROR_PARITY ? await mirrorParity(page) : null;
  // The page's whole heap, the editor's own included: compare two counts of one workload.
  const jsHeapMegabytes = await page.evaluate(() =>
    Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1024 ** 2) || null);
  const playLiveHeapMegabytes = await readLiveHeap(cdp, `${scene}-play`);
  const liveObjects = await page.evaluate(
    () => (globalThis as unknown as PlayHost).__hapticPlayTest?.liveObjectCounts() ?? null,
  );
  // Null unless the session started verifying, so a switch that never reached the runtime fails too.
  const snapshotMismatches = await page.evaluate(
    () => (globalThis as unknown as PlayHost).__hapticPlayTest?.snapshotMismatches() ?? null,
  );
  if (VERIFY_SNAPSHOTS) expect(snapshotMismatches, "snapshot publishes that differed from a whole-World pass").toBe(0);
  const programs = await programLinks(page, linksSince, loadedAt, await pageNow(page));
  // The tour's GL calls per frame, after its windows (held views count their own).
  const glCalls = views ? null : await glCallsPerFrame(page, 1_000);
  await mark(page, "play: stop click", true);
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
  await mark(page, "play: closed", true);
  await expect(page.getByTestId("preview-session-report")).toHaveCount(0);
  return {
    playBootMs, overlayShownMs, sceneLoadedMs, bootTimings, settingsHoldMs, spawnableWarm, programs, windows, views, liveObjects, jsHeapMegabytes, liveHeapMegabytes: playLiveHeapMegabytes, worldDebug, glCalls, snapshotMismatches,
    ...(parity ? { layerParity: parity } : {}), ...(mirror ? { mirrorParity: mirror } : {}),
  };
}

const playDrawnFrames = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.presentation?.drawn ?? 0);

/**
 * Draws one frame of the paused view (`requestPausedRedraw`) and waits until it has drawn. A paused Play view holds its
 * picture: without this, a screenshot after a switch shows the frame drawn before it.
 */
async function pausedRedraw(page: Page): Promise<void> {
  const before = await playDrawnFrames(page);
  const request = await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.requestPausedRedraw());
  if (!request?.accepted) throw new Error(`paused redraw refused: ${request?.reason ?? "no session"}`);
  await expect.poll(() => playDrawnFrames(page), { timeout: 10_000, intervals: [50] }).toBeGreaterThan(before);
}

/** Frames the paused view drew by itself over `ms`: 0 shows it holds its picture until asked. */
async function drawnWhilePaused(page: Page, ms: number): Promise<number> {
  const before = await playDrawnFrames(page);
  await page.waitForTimeout(ms);
  return (await playDrawnFrames(page)) - before;
}

type DrawListCounts = Array<{ retained: number; full: number; checked: number; fallback: number } | null>;

/**
 * With the game paused: the play canvas twice with the Scene Layers' retained draw lists (the second shows what a paused
 * frame changes by itself), then with every layer frame on Babylon's full path, compared pixel by pixel; and the
 * overlay picks at points over every interactive control on both paths. Each screenshot follows a paused redraw whose
 * draw list counters show the path it took (every shown layer's frame retained, or every one on the full path); a frame on
 * another path (a periodic check, a fallback) is drawn again. The step fails if a path was never taken.
 */
async function layerParity(page: Page) {
  await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.verifyLayerDrawLists(false));
  await runConsoleCommand(page, "pause");
  await page.waitForTimeout(1500);
  const drawnUnasked = await drawnWhilePaused(page, 2000);
  const canvas = page.getByTestId("play-canvas");
  const counts = () => page.evaluate(() => {
    type Work = { drawList?: { retainedFrames: number; fullPathFrames: number; checkedFrames: number; fallbackFrames: number } | null };
    const layers = ((globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.layerWork ?? []) as Work[];
    return layers.map((layer) => layer.drawList
      ? { retained: layer.drawList.retainedFrames, full: layer.drawList.fullPathFrames, checked: layer.drawList.checkedFrames, fallback: layer.drawList.fallbackFrames }
      : null);
  }) as Promise<DrawListCounts>;
  const capture = async (path: "retained" | "full") => {
    let paths: DrawListCounts = [], took = false, redraws = 0;
    while (!took && redraws < 12) {
      const before = await counts();
      await pausedRedraw(page);
      const after = await counts();
      redraws += 1;
      paths = after.map((count, index) => {
        const was = before[index];
        return count && was ? { retained: count.retained - was.retained, full: count.full - was.full, checked: count.checked - was.checked, fallback: count.fallback - was.fallback } : null;
      });
      // A layer that is not shown (a loading screen that ended) draws no frame on any path.
      const layers = paths.filter((delta) => delta !== null && delta.retained + delta.full + delta.checked + delta.fallback > 0) as Array<NonNullable<DrawListCounts[number]>>;
      took = layers.length > 0 && layers.every((delta) => path === "retained"
        ? delta.retained > 0 && delta.full === 0 && delta.checked === 0 && delta.fallback === 0
        : delta.full > 0 && delta.retained === 0);
    }
    return { shot: (await canvas.screenshot()).toString("base64"), paths, took, redraws };
  };
  const retained = await capture("retained");
  const retainedAgain = await capture("retained");
  const targets = await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.sceneLayerHitTargets());
  const pick = () => page.evaluate((points) => (globalThis as unknown as PlayHost).__hapticPlayTest!.sceneLayerPickHits(points), targets);
  const retainedHits = await pick();
  await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.drawLayersFullPath(true));
  const full = await capture("full");
  const fullHits = await pick();
  await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.drawLayersFullPath(false));
  await runConsoleCommand(page, "resume");
  expect.soft({ retained: retained.took, retainedAgain: retainedAgain.took, full: full.took }, "layer parity: each compared frame took its path")
    .toEqual({ retained: true, retainedAgain: true, full: true });
  const compare = (a: string, b: string) => comparePixels(page, a, b);
  const pickDifferences = targets.flatMap((target, index) =>
    JSON.stringify(retainedHits[index]) === JSON.stringify(fullHits[index]) ? [] : [{ ...target, retained: retainedHits[index], full: fullHits[index] }]);
  return {
    retainedVsRetained: await compare(retained.shot, retainedAgain.shot),
    retainedVsFull: await compare(retained.shot, full.shot),
    drawnWhilePausedUnasked: drawnUnasked,
    paths: {
      retained: { took: retained.took, redraws: retained.redraws, layers: retained.paths },
      retainedAgain: { took: retainedAgain.took, redraws: retainedAgain.redraws, layers: retainedAgain.paths },
      full: { took: full.took, redraws: full.redraws, layers: full.paths },
    },
    targets: targets.length,
    controls: new Set(targets.map((target) => `${target.layerId}/${target.mesh}`)).size,
    pointsHit: retainedHits.filter((hits) => hits.length > 0).length,
    pickDifferences: pickDifferences.length,
    firstPickDifferences: pickDifferences.slice(0, 4),
  };
}

/**
 * Pixels whose colour differs between two PNG screenshots (base64), compared in the page, with the largest difference of a
 * channel and the mean over every channel (0 to 255).
 */
function comparePixels(page: Page, a: string, b: string) {
  return page.evaluate(async ([first, second]) => {
    const load = async (base64: string) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = surface.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      return context.getImageData(0, 0, bitmap.width, bitmap.height);
    };
    const [x, y] = await Promise.all([load(first!), load(second!)]);
    let differing = 0, largest = 0, sum = 0;
    for (let index = 0; index < x.data.length; index += 4) {
      const pixel = [0, 1, 2].map((channel) => Math.abs(x.data[index + channel]! - y.data[index + channel]!));
      const most = Math.max(...pixel);
      if (most > 0) differing += 1;
      largest = Math.max(largest, most);
      sum += pixel[0]! + pixel[1]! + pixel[2]!;
    }
    return { pixels: x.width * x.height, differing, largest, mean: sum / (x.width * x.height * 3) };
  }, [a, b]);
}

/**
 * Held at the Profile mirror view with the game paused: the play canvas twice on the path the Play runs (the second
 * shows what a paused frame changes by itself), then on the other one (`unshareMirrorWork`), compared pixel by pixel,
 * with the verifiers' counts as they stand then. Each screenshot follows a paused redraw in which every Mirror draws its
 * reflection again (`redrawMirrorReflections`); its counters show the path it took: the reflections drew, and unshared
 * every cull walked the Scene, while shared the culls walked it fewer times than they culled. The step fails otherwise.
 */
async function mirrorParity(page: Page) {
  await runConsoleCommand(page, `possess "${FEATURE_TEST_PROFILE_VIEWS.mirror.name}"`);
  await waitForViewDrawing(page);
  await page.waitForTimeout(SETTLE_MS);
  await runConsoleCommand(page, "pause");
  await page.waitForTimeout(1500);
  const drawnUnasked = await drawnWhilePaused(page, 2000);
  const canvas = page.getByTestId("play-canvas");
  const unshare = (enabled: boolean) => page.evaluate((value) => (globalThis as unknown as PlayHost).__hapticPlayTest!.unshareMirrorWork(value), enabled);
  const work = () => page.evaluate(() => {
    type Work = { mirrorCulls?: { culls: number; walks: number; draws: number }; lightClusters?: { builds: number } };
    const rendererWork = ((globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.rendererWork ?? {}) as Work;
    return {
      culls: rendererWork.mirrorCulls?.culls ?? 0, walks: rendererWork.mirrorCulls?.walks ?? 0, draws: rendererWork.mirrorCulls?.draws ?? 0,
      builds: rendererWork.lightClusters?.builds ?? 0,
    };
  });
  const capture = async (unshared: boolean) => {
    await unshare(unshared);
    await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.redrawMirrorReflections());
    const before = await work();
    await pausedRedraw(page);
    const after = await work();
    const delta = { culls: after.culls - before.culls, walks: after.walks - before.walks, draws: after.draws - before.draws, clusterBuilds: after.builds - before.builds };
    const took = delta.draws > 0 && delta.culls > 0 && (unshared ? delta.walks === delta.culls : delta.walks < delta.culls);
    return { shot: (await canvas.screenshot()).toString("base64"), unshared, delta, took };
  };
  const first = await capture(MIRROR_UNSHARED);
  const again = await capture(MIRROR_UNSHARED);
  const other = await capture(!MIRROR_UNSHARED);
  await unshare(MIRROR_UNSHARED);
  const rendererWork = await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.rendererWork ?? null) as Record<string, unknown> | null;
  await runConsoleCommand(page, "resume");
  expect.soft({ first: first.took, again: again.took, other: other.took }, "mirror parity: each compared frame took its path")
    .toEqual({ first: true, again: true, other: true });
  return {
    unshared: MIRROR_UNSHARED,
    sameVsSame: await comparePixels(page, first.shot, again.shot),
    sameVsOther: await comparePixels(page, first.shot, other.shot),
    drawnWhilePausedUnasked: drawnUnasked,
    paths: {
      first: { unshared: first.unshared, took: first.took, ...first.delta },
      again: { unshared: again.unshared, took: again.took, ...again.delta },
      other: { unshared: other.unshared, took: other.took, ...other.delta },
    },
    mirrorCulls: rendererWork?.mirrorCulls ?? null,
    lightClusters: rendererWork?.lightClusters ?? null,
  };
}

type GpuProbeReading = {
  signature?: unknown; serial?: { id: number } & Record<string, unknown> | null; timers?: { id: number } & Record<string, unknown> | null; burst?: { id: number } & Record<string, unknown> | null;
} | null;
const gpuProbeReading = (page: Page) =>
  page.evaluate(() => ((globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.gpuProbe ?? null) as GpuProbeReading);

/** One `gpuprobe timers` or `burst` run, once it reports. */
async function probeRun(page: Page, action: "timers" | "burst" | "serial") {
  // The last command's console may still be closing, and is then neither open nor reopened.
  await expect(page.locator("[data-tool]")).toBeHidden();
  const before = (await gpuProbeReading(page))?.[action]?.id ?? 0;
  await runConsoleCommand(page, `gpuprobe ${action}`);
  let result: GpuProbeReading = null;
  await expect.poll(async () => {
    result = await gpuProbeReading(page);
    return result?.[action]?.id ?? 0;
  }, { timeout: 60_000, intervals: [250] }).toBeGreaterThan(before);
  return (result as GpuProbeReading)?.[action] ?? null;
}

/** The view as it is now: its frame rate, the GL pass structure, and with GPU_PASSES its GPU time per pass. */
async function measureHeld(page: Page) {
  await waitForViewDrawing(page);
  await page.waitForTimeout(SETTLE_MS);
  const window = await samplePlay(page, HOLD_MS);
  if (SIGNATURE) {
    await runConsoleCommand(page, "gpuprobe on");
    await page.waitForTimeout(1_000);
  }
  const reading = SIGNATURE ? (await gpuProbeReading(page)) as (GpuProbeReading & { shadows?: unknown }) | null : null;
  const signature = reading?.signature ?? null;
  // The shadow maps' work per frame over the probe's second: maps held, redrawn and redrawing every frame, tiles, texels.
  const shadows = reading?.shadows ?? null;
  if (SIGNATURE) await runConsoleCommand(page, "gpuprobe off");
  const timers = GPU_PASSES ? [await probeRun(page, "timers"), await probeRun(page, "timers")] : null;
  const burst = GPU_PASSES ? await probeRun(page, "burst") : null;
  // A frame alone on the GPU, by stage, beside a fixed synthetic load: a GPU that clocked down for a light frame runs that slower too.
  const serial = GPU_PASSES ? await probeRun(page, "serial") : null;
  // The session's first draws so far (cumulative): consecutive steps' difference is what a step's commands first drew.
  const firstDraws = await page.evaluate(() => ((globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.firstDraws ?? null) as unknown);
  const replay = REPLAY ? await replayFrames(page, { rounds: 7, targets: REPLAY === "targets" }) : null;
  // Counted after the timed window and probes: the wrappers cost the frame.
  const glCalls = await glCallsPerFrame(page, 1_000);
  return {
    glCalls,
    averageFps: window.averageFps, drawnFps: window.drawnFps, view: window.view, frameCpu: window.frameCpu.medianMs, frameGpu: window.frameGpu.medianMs, frameDraws: window.frameDraws, drawsPerPass: window.drawsPerPass,
    cpuMsPerPass: window.cpuMsPerPass,
    width: window.rendering.width, height: window.rendering.height, settings: window.rendering.settings, signature, shadows,
    occlusion: window.rendering.occlusion, firstDraws, timers, burst, serial, replay,
  };
}

/**
 * With the game paused, the canvas of a paused frame drawn while occlusion backs off (an idle frame, or a running one
 * where the view culls) against one drawn with the filter run every frame, and a second backing-off frame as the control.
 * Backing off only adds hidden meshes to what draws, so every pair must match pixel for pixel.
 */
async function occlusionParity(page: Page) {
  type Occlusion = { idle: boolean; culled: number; tested: number; backOff: number } | null;
  await runConsoleCommand(page, "pause");
  await page.waitForTimeout(1500);
  const canvas = page.getByTestId("play-canvas");
  const frame = async (forced: boolean) => {
    await page.evaluate((value) => (globalThis as unknown as PlayHost).__hapticPlayTest!.forceOcclusionEveryFrame(value), forced);
    let occlusion: Occlusion = null, redraws = 0;
    for (; redraws < 48; redraws++) {
      await pausedRedraw(page);
      occlusion = await page.evaluate(() => ((globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.occlusion ?? null) as Occlusion);
      // Forced: a running frame; backing off: an idle frame, unless the view culls and so never idles.
      if (!occlusion || (forced ? !occlusion.idle : occlusion.idle || occlusion.culled > 0)) break;
    }
    return { shot: (await canvas.screenshot()).toString("base64"), occlusion, redraws: redraws + 1 };
  };
  const backingOff = await frame(false);
  const forced = await frame(true);
  const again = await frame(false);
  await page.evaluate((value) => (globalThis as unknown as PlayHost).__hapticPlayTest!.forceOcclusionEveryFrame(value), OCCLUSION_EVERY_FRAME);
  await runConsoleCommand(page, "resume");
  return {
    backingOffVsForced: await comparePixels(page, backingOff.shot, forced.shot),
    backingOffVsBackingOff: await comparePixels(page, backingOff.shot, again.shot),
    states: { backingOff: backingOff.occlusion, forced: forced.occlusion, again: again.occlusion },
    redraws: { backingOff: backingOff.redraws, forced: forced.redraws, again: again.redraws },
  };
}

/**
 * With the game paused, the canvas on the baseline, once more as the control, and on each variant: one moment of the
 * game, so what differs is what the variant draws otherwise.
 */
async function variantShots(page: Page, scene: string, view: string, directory: string) {
  await runConsoleCommand(page, "pause");
  await page.waitForTimeout(1500);
  const canvas = page.getByTestId("play-canvas");
  const shoot = async (label: string) => {
    // A changed plan prepares the view again before it draws, and refuses or drops requests meanwhile; the frames after
    // it settle what it first draws with.
    const before = await playDrawnFrames(page);
    await expect.poll(async () => {
      await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest!.requestPausedRedraw());
      return playDrawnFrames(page);
    }, { timeout: 90_000, intervals: [250] }).toBeGreaterThan(before + 3);
    const shot = await canvas.screenshot();
    writeFileSync(`${directory}/${scene}-${view}-${label.replace(/\W+/g, "-")}.png`, shot);
    return shot.toString("base64");
  };
  /** The last command's console may still be closing, and is then neither open nor reopened: the next would wait for it. */
  const run = async (command: string) => {
    await expect(page.locator("[data-tool]")).toBeHidden();
    await runConsoleCommand(page, command);
  };
  const baseline = await shoot("baseline");
  const shots: Record<string, unknown> = { control: await comparePixels(page, baseline, await shoot("control")) };
  for (const variant of VARIANTS) {
    for (const command of variant.commands ?? []) await run(command);
    await callHooks(page, variant.hooks);
    await runVariantCode(page, variant.page);
    shots[variant.label] = await comparePixels(page, baseline, await shoot(variant.label));
    for (const command of variant.restore ?? []) await run(command);
    await callHooks(page, variant.restoreHooks);
    await runVariantCode(page, variant.restorePage);
  }
  await run("resume");
  return shots;
}

/** Each Profile view held in turn, its baseline and each variant between baselines (A B A C A). */
async function measureViews(page: Page, scene: string) {
  const results: Record<string, unknown> = {};
  for (const view of VIEWS) {
    // The last command's console may still be closing, and is then neither open nor reopened.
    await expect(page.locator("[data-tool]")).toBeHidden();
    if (view !== "own") await runConsoleCommand(page, `possess "${FEATURE_TEST_PROFILE_VIEWS[view].name}"`);
    const steps: Array<{ label: string } & Record<string, unknown>> = [{ label: "baseline", ...await measureHeld(page) }];
    if (OCCLUSION_PARITY) steps.push({ label: "occlusion parity", ...await occlusionParity(page) });
    for (const variant of VARIANTS) {
      for (const command of variant.commands ?? []) await runConsoleCommand(page, command);
      await callHooks(page, variant.hooks);
      const returned = await runVariantCode(page, variant.page);
      steps.push({ label: variant.label, ...(returned === undefined ? {} : { page: returned }), ...await measureHeld(page) });
      for (const command of variant.restore ?? []) await runConsoleCommand(page, command);
      await callHooks(page, variant.restoreHooks);
      const restored = await runVariantCode(page, variant.restorePage);
      steps.push({ label: "baseline", ...(restored === undefined ? {} : { page: restored }), ...await measureHeld(page) });
      // A long list of variants that ends early keeps the steps it measured.
      if (process.env.HAPTIC_PERF_OUT) writeFileSync(`${process.env.HAPTIC_PERF_OUT}.partial.json`, JSON.stringify({ views: { ...results, [view]: steps } }, null, 2));
    }
    if (VARIANT_SHOTS) steps.push({ label: "shots", shots: await variantShots(page, scene, view, VARIANT_SHOTS) });
    results[view] = steps;
  }
  return results;
}

/** Waits until Play's view draws frames again, and returns how long that took. */
async function waitForViewDrawing(page: Page): Promise<number> {
  const started = Date.now();
  let last = -1, steady = 0;
  await expect
    .poll(async () => {
      const drawn = await page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest?.rendering()?.presentation?.drawn ?? 0);
      // Three half seconds in a row that each drew: a frame count would never pass on a machine that draws slowly.
      steady = last >= 0 && drawn > last ? steady + 1 : 0;
      last = drawn;
      return steady >= 3;
    }, { timeout: 360_000, intervals: [500] })
    .toBe(true);
  return Date.now() - started;
}

/** After Play closes, the editor's scene view loads again. */
async function waitForSceneView(page: Page): Promise<void> {
  const panel = page.getByTestId("viewport-panel");
  await expect(panel).toHaveAttribute("data-scene-ready", "true", { timeout: 180_000 });
  await expect(panel).toHaveAttribute("aria-busy", "false", { timeout: 180_000 });
}

/**
 * Reads the workload's actors from the open scene, then gives its content to FT_Lights and waits for the editor to draw
 * it: a second workload of the same source finds the source as the starter made it.
 */
async function buildWorkload(page: Page, workload: (typeof WORKLOADS)[number]): Promise<void> {
  const source = await page.evaluate(() =>
    (globalThis as unknown as { __hapticTest: { activeSceneContent(): SerializedScene | null } }).__hapticTest.activeSceneContent());
  if (!source) throw new Error(`No open scene to build ${workload.label} from.`);
  if (workload.source !== "lights") await openFeatureTestScene(page, "lights", undefined, { discardUnsaved: true });
  await setPreviewScene(page, workload.build(workload.count, source), 180_000);
  await waitForSceneView(page);
}

test.skip(!ENABLED, "FeatureTest performance route; set HAPTIC_PERF_FEATURE_TEST=1 to run it.");

/** Stops the process sampler and writes the memory timeline, `<out>.memory.json`. */
async function writeMemoryTimeline(page: Page, stopSampler: (() => Promise<void>) | null): Promise<void> {
  await stopSampler?.();
  const ledger = await readGlMemoryLedger(page, 0);
  writeFileSync(`${process.env.HAPTIC_PERF_OUT}.memory.json`, JSON.stringify({ marks, processes: samplerProcesses, ledger }));
}

/** The browser's processes the sampler watches, from the browser's own process list. */
let samplerProcesses: Array<{ type: string; id: number }> = [];

/**
 * Starts `HAPTIC_PERF_MEMORY_SAMPLER` (a PowerShell script) on the browser's processes, writing `<out>.gpu.csv`;
 * returns what stops it and waits for it to exit. Without the script, only the process list is recorded.
 */
async function startProcessSampler(page: Page): Promise<(() => Promise<void>) | null> {
  const browserCdp = await page.context().browser()!.newBrowserCDPSession();
  const { processInfo } = await browserCdp.send("SystemInfo.getProcessInfo");
  await browserCdp.detach();
  samplerProcesses = processInfo.map(({ type, id }) => ({ type, id }));
  const script = process.env.HAPTIC_PERF_MEMORY_SAMPLER ?? (process.platform === "win32" ? fileURLToPath(new URL("./perf-process-sampler.ps1", import.meta.url)) : null);
  if (!script || !existsSync(script)) return null;
  const out = `${process.env.HAPTIC_PERF_OUT}.gpu.csv`;
  const stop = `${process.env.HAPTIC_PERF_OUT}.gpu.stop`;
  const pids = samplerProcesses.filter(({ type }) => type === "browser" || type === "GPU" || type === "renderer").map(({ id }) => id);
  const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Out", out, "-Stop", stop, "-Pids", pids.join(","), "-IntervalMs", "250"], { stdio: "ignore" });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  return async () => {
    writeFileSync(stop, "");
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
  };
}


/** Project Settings > Rendering > Pipeline: Large World Rendering on, staged until Done. */
async function turnOnLargeWorldRendering(page: Page): Promise<void> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-rendering").click();
  const pipeline = page.getByTestId("settings-modal").getByRole("button", { name: "Pipeline", exact: true });
  if ((await pipeline.getAttribute("aria-expanded")) !== "true") await pipeline.click();
  const toggle = page.getByTestId("setting-render-large-world");
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Project Settings" })).toBeHidden();
}
test("FeatureTest performance route", async ({ page }, testInfo) => {
  // A step that hangs fails here, not at the test's own limit of many minutes: the machine's browser runs take turns.
  page.setDefaultTimeout(60_000);
  test.setTimeout(20 * 60_000 + (SCENES.length + WORKLOADS.length) * PLAYS * (SAMPLES * SAMPLE_MS * 2 + WARMUP_MS + SETTLE_MS + 5 * 60_000 +
    VIEWS.length * VARIANTS.length * 2 * (SETTLE_MS + HOLD_MS + 30_000)));
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // A failed load reports itself on the console, not as a page error: keep the last ones for the failure message.
  const consoleProblems: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warning") return;
    // SwiftShader's read-back performance notes say nothing about a failure.
    if (message.text().includes("GL Driver Message")) return;
    consoleProblems.push(`${message.type()}: ${message.text().slice(0, 500)}`);
    if (consoleProblems.length > 60) consoleProblems.shift();
  });
  // Babylon fetches a shader it does not find in its shader store: the shader name is in the URL.
  page.on("request", (request) => {
    if (/\.fx(?:$|\?)/.test(request.url())) consoleProblems.push(`shader fetched: ${request.url()}`);
  });
  await recordLongTasks(page);
  await recordProgramLinks(page);
  if (VERIFY_SNAPSHOTS) await startWithSnapshotVerification(page);
  if (MEMORY) await installGlMemoryLedger(page, 250);
  await seedEngineSettings(page, (settings) => {
    // The route measures the editor viewport while it sits idle; full rate keeps runs comparable.
    settings.viewportIdleHalfRate = IDLE_HALF_RATE;
    if (process.env.HAPTIC_PERF_VIEWPORT_CAP) settings.viewportFrameCap = number("HAPTIC_PERF_VIEWPORT_CAP", 60, 10);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");

  const createToInteractiveMs = await createFeatureTestProject(page);
  // After the page's first navigation, which may move it to another renderer process.
  const stopSampler = MEMORY ? await startProcessSampler(page) : null;
  if (LARGE_WORLD) await turnOnLargeWorldRendering(page);
  // The editor document starts at Homepage boot, so this covers boot plus creation.
  const bootAndCreateLongTasks = await longTasksSince(page, 0);
  const encodeWaitMs = await waitForTextureEncodes(page);
  const adapter = await graphicsAdapter(page);

  const scenes: Record<string, unknown> = {};
  const targets = [
    ...SCENES.map((scene) => ({ scene: scene as string, open: scene, workload: null })),
    ...WORKLOADS.map((workload) => ({ scene: workload.label, open: workload.source, workload })),
  ];
  for (const { scene, open, workload } of targets) {
    let step = "opening it";
    try {
      await mark(page, `${scene}: open`);
      const { readyMs: sceneReadyMs, loadRetries } = await openFeatureTestScene(page, open, undefined, { discardUnsaved: workload !== null });
      if (workload) await buildWorkload(page, workload);
      await mark(page, `${scene}: ready`);
      await page.waitForTimeout(SETTLE_MS);
      await mark(page, `${scene}: editor settled`, true);
      const viewport = [];
      for (let index = 0; index < EDITOR_SAMPLES; index += 1) {
        const { result, busy } = await busyFraction(cdp, () => measureViewport(page, SAMPLE_MS));
        viewport.push({ ...result, mainThreadBusy: busy });
      }
      await page.getByTestId("viewport-canvas").screenshot({ path: testInfo.outputPath(`${scene}-viewport.png`) });
      const editorLiveHeapMegabytes = await readLiveHeap(cdp, `${scene}-editor`);
      const plays = [];
      const editorRestoreMs: number[] = [];
      const editorRestoreTimings: unknown[] = [];
      for (let index = 0; index < PLAYS; index += 1) {
        if (index > 0) {
          step = `the editor's reload before Play ${index + 1}`;
          const restoreStarted = Date.now();
          await waitForSceneView(page);
          editorRestoreMs.push(Date.now() - restoreStarted);
          editorRestoreTimings.push(await editorReloadTimings(page));
          await mark(page, "editor: view ready after Play", true);
          await page.waitForTimeout(SETTLE_MS);
        }
        step = `Play ${index + 1}`;
        await markEditorLoad(page);
        plays.push(await measurePlay(page, cdp, scene));
        // What was measured survives a later step's failure.
        if (process.env.HAPTIC_PERF_OUT) writeFileSync(`${process.env.HAPTIC_PERF_OUT}.partial.json`, JSON.stringify({ scenes, [scene]: { plays, editorRestoreMs, editorRestoreTimings } }, null, 2));
      }
      // The next scene opens over the editor's view, kept under Play or rebuilt after it.
      step = "the editor's reload after the last Play";
      const restoreStarted = Date.now();
      await waitForSceneView(page);
      editorRestoreMs.push(Date.now() - restoreStarted);
      editorRestoreTimings.push(await editorReloadTimings(page));
      await mark(page, "editor: view ready after Play", true);
      if (MEMORY) {
        await page.waitForTimeout(SETTLE_MS);
        await mark(page, "editor: settled after Play", true);
      }
      scenes[scene] = { sceneReadyMs, loadRetries, viewport, editorLiveHeapMegabytes, play: plays[0], editorRestoreMs, editorRestoreTimings, ...(PLAYS > 1 ? { repeatPlays: plays.slice(1) } : {}) };
    } catch (error) {
      console.log(`[feature-test-perf] ${scene}: ${step} failed; last console problems:\n${consoleProblems.join("\n")}`);
      if (MEMORY) await writeMemoryTimeline(page, stopSampler).catch(() => {});
      throw error;
    }
  }

  if (MEMORY) await writeMemoryTimeline(page, stopSampler);
  const reopenToInteractiveMs = REOPEN ? await reopenFeatureTestProject(page) : null;
  const report = {
    qualification:
      "Local browser observation of the Feature Test starter on this machine's adapter; compare runs on the same machine and build only. Not device, Safari, thermal or A16 qualification. No frame-rate assertion.",
    label: process.env.HAPTIC_PERF_LABEL ?? null,
    browserProject: testInfo.project.name,
    browserVersion: page.context().browser()?.version() ?? null,
    viewportCss: page.viewportSize(),
    adapter,
    env: {
      SCENES, WORKLOADS: WORKLOADS.map(({ label }) => label), SAMPLE_MS, SAMPLES, EDITOR_SAMPLES, WARMUP_MS, SETTLE_MS, QUALITY, FRAMECAP, LARGE_WORLD, PLAYS, COMMANDS, GPU_BUSY, STUB_DRAWS, VERIFY_SCOPED, VERIFY_DRAW_LISTS,
      DEVICE: DEVICE?.[0] ?? null, VIEWS, GPU_PASSES, VARIANTS, VERIFY_SNAPSHOTS,
    },
    phases: { createToInteractiveMs, bootAndCreateLongTasks, encodeWaitMs, reopenToInteractiveMs },
    scenes,
    pageErrors,
    consoleProblems,
  };
  const body = JSON.stringify(report, null, 2);
  writeFileSync(testInfo.outputPath("feature-test-perf.json"), body);
  if (process.env.HAPTIC_PERF_OUT) writeFileSync(process.env.HAPTIC_PERF_OUT, body);
  await testInfo.attach("feature-test-perf", { body, contentType: "application/json" });
  console.log(`[feature-test-perf] ${JSON.stringify(report)}`);

  expect(targets.length).toBeGreaterThan(0);
  expect(pageErrors).toEqual([]);
});
