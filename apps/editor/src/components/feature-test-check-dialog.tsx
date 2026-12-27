import { useCallback, useEffect, useRef, useState } from "react";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { CollectionCounter } from "@haptic/debugger";
import { markSessionTrail } from "@haptic/core";
import { estimateTextureMemory, isEngineContextLost, observeFrameTasks, renderChangeJournalStats } from "@haptic/render";
import { getHostDeviceState, getHostMemoryStats, holdScreenAwake, onHostDeviceStateChange, type HostMemoryStats } from "@haptic/vfs";
import { NumberField } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { Field, FieldLabel } from "@haptic/ui/components/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { Textarea } from "@haptic/ui/components/textarea";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { useActiveDocumentId, useDocumentActions, useEditorShellState, useProjectState } from "../context/document-context";
import { usePlay } from "../context/play-context";
import {
  clearUnfinishedCheck,
  loadCheckEnded,
  saveCheckEnded,
  saveUnfinishedCheckBody,
  saveUnfinishedCheckSample,
  unfinishedCheckChars,
  withStoppedSessions,
} from "../lib/feature-test-check-record";
import { claimAutomatedRun, type AutomatedRun } from "../lib/feature-test-automation";
import { savedCheck } from "../lib/feature-test-check-saved";
import {
  beginSecondPass,
  cancelPlannedReload,
  finishSecondPass,
  mergeBreakdownPasses,
  planSecondPass,
  secondPassInfo,
  type BreakdownProject,
  type BreakdownResumeMarker,
} from "../lib/feature-test-breakdown-ab";
import { FEATURE_TEST_AB_DEPS } from "../lib/feature-test-ab-deps";
import { reloadPage } from "../lib/preload-error-reload";
import { FEATURE_TEST_CHECK_SCENES } from "../services/feature-test-check-scenes";
import { FeatureTestCheckStatus } from "./feature-test-check-status";
import { installFrameAttribution } from "../services/frame-attribution";
import { runCpuSyntheticLoad } from "../lib/cpu-synthetic-load";
import { liveGameWorkers } from "../services/game-worker-host";
import { formatFeatureTestCheckReport } from "../lib/feature-test-check-report";
import { collectDiagnosticEnvironment, copyText } from "../lib/diagnostic-info";
import {
  FEATURE_TEST_BREAKDOWN_BASES,
  FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD,
  FEATURE_TEST_BREAKDOWN_METHODS,
  FEATURE_TEST_CHECK_MODES,
  type FeatureTestBreakdownMethod,
  FEATURE_TEST_PROFILE_SCENES,
  featureTestBreakdownScenes,
  frameStats,
  runFeatureTestCheck,
  warmDeviceMinutes,
  type FeatureTestBreakdownInfo,
  type FeatureTestCheckDeps,
  type FeatureTestCheckMode,
  type FeatureTestCheckNarrowing,
  type FeatureTestCheckReport,
  type FeatureTestCheckResources,
  type HostMemory,
} from "../services/feature-test-check";
import {
  FEATURE_TEST_SOAK_DEFAULT_SCENE, FEATURE_TEST_SOAK_DEFAULTS, SOAK_MAX_MINUTES, SOAK_MIN_MINUTES, type FeatureTestSoakOptions,
} from "../services/feature-test-soak";
import {
  PLAY_PROBE_KEY,
  holdAutomatedSessionReporting,
  onPlaySessionClosed,
  playProbes,
  viewportProbes,
} from "../services/runtime-probes";

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Whether an animation frame callback is an Engine's render loop (Babylon's bound render function). */
function isRenderCallback(callback: unknown): boolean {
  // Indexed: asked for every animation frame callback while a Check runs, so it makes no iterator.
  const engines = EngineStore.Instances;
  for (let index = 0; index < engines.length; index++) {
    if ((engines[index] as unknown as { _boundRenderFunction?: unknown })._boundRenderFunction === callback) return true;
  }
  return false;
}

/**
 * Frame intervals for `durationMs`: between Play's drawn frames while it waits for them on a timer (`observeTimedFrames`),
 * else between animation frames; a hidden page samples nothing.
 */
function sampleFrames(durationMs: number, signal: AbortSignal) {
  return new Promise<ReturnType<typeof frameStats>>((resolve) => {
    const intervals: number[] = [];
    let last: number | null = null;
    let frame = 0;
    let done = false;
    const started = performance.now();
    const finish = () => {
      done = true;
      cancelAnimationFrame(frame);
      clearTimeout(end);
      stopTimed?.();
      signal.removeEventListener("abort", finish);
      resolve(frameStats(intervals));
    };
    const tick = (time: number) => {
      if (done) return;
      if (last !== null) intervals.push(time - last);
      last = time;
      if (signal.aborted || time - started >= durationMs) finish();
      else if (!stopTimed) frame = requestAnimationFrame(tick);
    };
    const stopTimed = playProbes.get(PLAY_PROBE_KEY)?.observeTimedFrames?.(tick) ?? null;
    if (!stopTimed) frame = requestAnimationFrame(tick);
    // A Soak ends its window when the graphics context is lost, after which no frame may come.
    signal.addEventListener("abort", finish, { once: true });
    // Frames stop in a background tab; the timer still ends the sample.
    const end = setTimeout(finish, durationMs + 1000);
  });
}

const MODE_DESCRIPTIONS: Record<FeatureTestCheckMode, string> = {
  quick: "Checks the current scene in the editor and in Play on this device, then writes a report you can copy. About a minute.",
  full: "Checks every Feature Test scene in the editor and in Play and runs the ft_ console commands. A few minutes.",
  benchmark: "Plays every Feature Test scene and measures each quality tier with the frame cap lifted, to find the settings this device holds at 60 and 30 fps. About ten minutes; keep the device awake and plugged in.",
  profile: "Plays the main scene at this device's quality settings and turns one feature off at a time between unchanged baselines (the world, captures, Mirrors, shadow map passes for all lights, the sun or local lights, smaller shadow maps, the geometry pass and the effects that read it), then ranks what each saves in frame time and CPU cost, shows where the draw calls go and where a frame's time goes inside WebGL. About 12 minutes; keep the device awake and plugged in.",
  breakdown: "Plays FT_World and FT_Occlusion and measures each feature at 60 fps between baselines (anti-aliasing, shadow filter, post-processing effects, water, captures, resolution; occlusion culling from two cameras). Add One starts from a light Low base and turns one feature on at a time, so each change is that feature's own cost; Remove One turns one feature off at a time from the Medium tier. Water plays FT_World at the Medium tier at half resolution, so the GPU is not saturated, and turns off all water, then one part of water at a time (its depth pre-pass, lighting, shadows, waves and foam) and lowers each water setting, so each change is what that part costs. With Compare Preserve Drawing Buffer, the editor then reloads once and repeats it with preserveDrawingBuffer switched, and writes one report of both. About 10 minutes (20 with the comparison); keep the device awake and plugged in.",
  soak: "Plays one scene for the chosen minutes at this device's quality settings and the project's frame cap, with a row every 30 seconds of its frame rate, frame cost, the speed of a fixed test load on the CPU and the GPU, and the device's thermal state and battery where the app can read them, to show what heat costs over time. Keep the app in front.",
};

/** What a check measures: the dialog's choices, or an automated run's. */
interface CheckChoice {
  mode: FeatureTestCheckMode;
  method: FeatureTestBreakdownMethod;
  allScenes: boolean;
  /** Compare Preserve Drawing Buffer: a Breakdown's second pass after a reload. */
  ab: boolean;
  soakScene: string;
  soak: FeatureTestSoakOptions;
  /** An automated run's scenes, tiers and commands; the dialog offers none. */
  narrowing?: FeatureTestCheckNarrowing;
}

const DEFAULT_CHOICE: CheckChoice = {
  mode: "quick", method: FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD, allScenes: false, ab: false,
  soakScene: FEATURE_TEST_SOAK_DEFAULT_SCENE, soak: FEATURE_TEST_SOAK_DEFAULTS,
};

/** An automated run's choice; what its request leaves out is the dialog's default. It never reloads the editor. */
function automatedChoice({ request }: AutomatedRun): CheckChoice {
  const { breakdownMethod, allScenes, soak, scenes, tiers, commands } = request.options ?? {};
  return {
    ...(scenes || tiers || commands ? { narrowing: { ...(scenes ? { scenes } : {}), ...(tiers ? { tiers } : {}), ...(commands ? { commands } : {}) } } : {}),
    ...DEFAULT_CHOICE, mode: request.check, method: breakdownMethod ?? DEFAULT_CHOICE.method, allScenes: allScenes ?? false,
    soakScene: soak?.scene ?? DEFAULT_CHOICE.soakScene,
    soak: {
      minutes: soak?.minutes ?? FEATURE_TEST_SOAK_DEFAULTS.minutes, rowSeconds: soak?.rowSeconds ?? FEATURE_TEST_SOAK_DEFAULTS.rowSeconds,
      quality: soak?.quality ?? FEATURE_TEST_SOAK_DEFAULTS.quality,
      ...(soak?.probes === false ? { probes: false } : {}),
      ...(soak?.restartPlayAtMinutes !== undefined ? { restartPlayAtMinutes: soak.restartPlayAtMinutes } : {}),
    },
  };
}

const METHOD_LABELS: Record<FeatureTestBreakdownMethod, string> = { "add-one": "Add One", "remove-one": "Remove One", water: "Water", shadows: "Shadows" };

const AB_DEPS = FEATURE_TEST_AB_DEPS;
/** How long the status shows before the A/B's reload, so it can still be cancelled. */
const RELOAD_DELAY_MS = 3_000;
/** A page still here this long after the reload was asked for did not reload (the browser kept it, e.g. for unsaved changes). */
const RELOAD_WATCHDOG_MS = 20_000;
/** After the reopened project mounts the dialog, before the second pass starts: the project's own first scene open settles. */
const RESUME_DELAY_MS = 2_000;

/** How often a running check samples what the editor holds, so a crash's report shows memory climbing. */
const RESOURCE_SAMPLE_MS = 2_000;

/** Shader programs every Engine holds that are still compiling: a Breakdown step samples only once none are. */
function compilingEffects(): number {
  let compiling = 0;
  for (const engine of EngineStore.Instances) {
    const compiled = (engine as AbstractEngine & { _compiledEffects?: Record<string, Effect> })._compiledEffects ?? {};
    for (const effect of Object.values(compiled)) if (!effect.isReady()) compiling += 1;
  }
  return compiling;
}

/** Textures every Engine holds now, and their estimated GPU bytes. */
function engineTextureMemory(): { textures: number; bytes: number } {
  let textures = 0;
  let bytes = 0;
  for (const engine of EngineStore.Instances) {
    const memory = estimateTextureMemory(engine);
    textures += memory.textures;
    bytes += memory.bytes;
  }
  return { textures, bytes };
}

/** Shader programs, textures and memory every Engine holds now, and the Play view's drawn and held frames. */
async function sampleCheckResources(atMs: number, step: string): Promise<FeatureTestCheckResources> {
  let effects = 0;
  let compiling = 0;
  for (const engine of EngineStore.Instances) {
    // Babylon 9.40 keeps every compiled Effect in `_compiledEffects` until it is released.
    const compiled = (engine as AbstractEngine & { _compiledEffects?: Record<string, Effect> })._compiledEffects ?? {};
    for (const effect of Object.values(compiled)) {
      effects += 1;
      if (!effect.isReady()) compiling += 1;
    }
  }
  const { textures, bytes: textureBytes } = engineTextureMemory();
  const presentation = playProbes.get(PLAY_PROBE_KEY)?.snapshot().rendering?.presentation;
  const [host, device] = await Promise.all([getHostMemoryStats().catch(() => null), getHostDeviceState()]);
  return {
    atMs, step, effects, compiling, textures, textureBytes,
    playFrames: presentation ? { drawn: presentation.drawn, held: presentation.held, contextLosses: presentation.contextLosses } : null,
    jsHeapBytes: host?.jsHeapBytes ?? null,
    appFootprintBytes: host?.appFootprintBytes ?? null,
    ...hostMemoryOf(host),
    ...(device ? { device } : {}),
    ...sceneHoldings(),
    recordChars: unfinishedCheckChars(),
  };
}

/**
 * What every Engine's Scenes hold (their mesh, Material and texture lists' lengths) and their render change journals
 * (entries, and the slowest reader's lag): counts the sampler reads, no walk of the objects.
 */
function sceneHoldings(): Pick<FeatureTestCheckResources, "sceneObjects" | "changeJournal"> {
  const objects = { meshes: 0, materials: 0, textures: 0 };
  const journal = { entries: 0, maxLag: 0 };
  let scenes = 0;
  let journals = 0;
  for (const engine of EngineStore.Instances) {
    for (const scene of engine.scenes) {
      scenes += 1;
      objects.meshes += scene.meshes.length;
      objects.materials += scene.materials.length;
      objects.textures += scene.textures.length;
      const stats = renderChangeJournalStats(scene);
      if (!stats) continue;
      journals += 1;
      journal.entries += stats.entries;
      journal.maxLag = Math.max(journal.maxLag, stats.maxLag);
    }
  }
  return { sceneObjects: scenes ? objects : null, changeJournal: journals ? journal : null };
}

/** The native host's memory counters in a check's terms. */
function hostMemoryOf(host: HostMemoryStats | null): HostMemory {
  return { deviceAvailableBytes: host?.systemAvailableBytes ?? null, appAvailableBytes: host?.appAvailableBytes ?? null };
}

/** `done` without a report shows a stored record this build could not read, as it was stored. */
type Phase = { kind: "idle" } | { kind: "running"; message: string } | { kind: "done"; text: string; report: FeatureTestCheckReport | null };

/** What an earlier check left behind (`savedCheck`); idle without one. */
function savedPhase(): Phase {
  const saved = savedCheck();
  return saved ? { kind: "done", ...saved } : { kind: "idle" };
}

export interface FeatureTestCheckDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Runs the Feature Test scenes through the editor and Play on this device and
 * produces a plain-text report to paste into a chat or issue.
 */
export function FeatureTestCheckDialog({ open, onOpenChange }: FeatureTestCheckDialogProps) {
  const { openDocument } = useDocumentActions();
  const activeDocumentId = useActiveDocumentId();
  const { listedProjects } = useEditorShellState();
  const { projectName } = useProjectState();
  const { requestPlay, playFromScene, setPlayFromScene, sessionOwner } = usePlay();
  const [mode, setMode] = useState<FeatureTestCheckMode>("quick");
  const [breakdownAllScenes, setBreakdownAllScenes] = useState(false);
  const [breakdownAb, setBreakdownAb] = useState(false);
  const [breakdownMethod, setBreakdownMethod] = useState<FeatureTestBreakdownMethod>(FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD);
  const [soakScene, setSoakScene] = useState(FEATURE_TEST_SOAK_DEFAULT_SCENE);
  const [soakMinutes, setSoakMinutes] = useState(FEATURE_TEST_SOAK_DEFAULTS.minutes);
  const [phase, setPhase] = useState<Phase>(savedPhase);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const abortRef = useRef<AbortController | null>(null);
  /** What the status bar's Cancel does: stop the running check, or the A/B's pending reload. */
  const cancelRef = useRef<(() => void) | null>(null);
  const resumedRef = useRef(false);
  /** The automated run this dialog is doing, which its progress and report also go to. */
  const automatedRef = useRef<AutomatedRun | null>(null);
  const activeRef = useRef(activeDocumentId);
  activeRef.current = activeDocumentId;
  const playRef = useRef({ requestPlay, playFromScene, setPlayFromScene, sessionOwner });
  playRef.current = { requestPlay, playFromScene, setPlayFromScene, sessionOwner };
  const projectRef = useRef({ listedProjects, projectName });
  projectRef.current = { listedProjects, projectName };

  useEffect(() => () => abortRef.current?.abort(), []);

  /**
   * The open project's Homepage entry, to reopen after the A/B's reload: opening a project moves it to the top of the
   * list, so the first entry, when it has the project's name.
   */
  const currentProject = useCallback((): BreakdownProject | null => {
    const { listedProjects: listed, projectName: name } = projectRef.current;
    const entry = listed[0];
    return entry && entry.label === name ? { id: entry.id, name: entry.name, tier: entry.tier, label: entry.label } : null;
  }, []);

  /**
   * Runs one check, or one Breakdown pass, with the editor's own controls. `earlier` is the A/B's first pass, kept in
   * the crash record with this one so a crash reports both. Returns the report, and the error when the run threw.
   */
  const runCheck = useCallback(async (options: {
    mode: FeatureTestCheckMode;
    scenes: ReadonlyArray<{ name: string; path: string }>;
    breakdown?: FeatureTestBreakdownInfo;
    earlier?: FeatureTestCheckReport;
    soak?: FeatureTestSoakOptions;
    narrowing?: FeatureTestCheckNarrowing;
  }): Promise<{ report: FeatureTestCheckReport; error: string | null }> => {
    const { mode, scenes, breakdown, earlier, soak, narrowing } = options;
    const automation = automatedRef.current?.info;
    const controller = new AbortController();
    abortRef.current = controller;
    cancelRef.current = () => controller.abort();
    setCopied("idle");
    setPhase({ kind: "running", message: "Starting" });
    clearUnfinishedCheck();
    const startedAt = performance.now();
    const record: { step: string; report: FeatureTestCheckReport | null } = { step: "Starting", report: null };
    let running = true;
    const sample = async () => {
      const resources = await sampleCheckResources(Math.round(performance.now() - startedAt), record.step);
      if (!running || !record.report) return;
      // One small record: neither the earlier samples nor the report, which grows with the check, are written again.
      saveUnfinishedCheckSample(resources);
    };
    const sampler = setInterval(() => { void sample(); }, RESOURCE_SAMPLE_MS);
    const pageErrors: string[] = [];
    const onError = (event: ErrorEvent) => { pageErrors.push(event.message || String(event.error)); };
    const onRejection = (event: PromiseRejectionEvent) => {
      pageErrors.push(event.reason instanceof Error ? event.reason.message : String(event.reason));
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    const releaseReporting = holdAutomatedSessionReporting();
    // Checks take minutes without a touch, after which a tablet would turn its screen off.
    const awake = holdScreenAwake();
    const restorePlayFromScene = playRef.current.playFromScene;
    if (!restorePlayFromScene) playRef.current.setPlayFromScene(true);
    const deps: FeatureTestCheckDeps = {
      openScene: (path) => openDocument({ kind: "scene", path, label: path.split("/").pop()?.replace(".scene.hasset", "") ?? path }),
      activeDocumentId: () => activeRef.current,
      viewport: (documentId) => viewportProbes.get(documentId),
      startPlay: () => playRef.current.requestPlay({ saveChoice: "skip" }),
      play: () => playProbes.get(PLAY_PROBE_KEY),
      sessionIdle: () => playRef.current.sessionOwner.canStart(),
      renderingContextLost: () => EngineStore.Instances.some((engine) => !engine.isDisposed && isEngineContextLost(engine)),
      onSessionClosed: onPlaySessionClosed,
      sampleFrames,
      compiling: compilingEffects,
      hostMemory: async () => hostMemoryOf(await getHostMemoryStats()),
      sceneHoldings,
      ...(automatedRef.current ? { savePicture: (name: string, picture: Blob) => automatedRef.current!.savePicture(name, picture) } : {}),
      hostState: getHostDeviceState,
      onHostStateChange: onHostDeviceStateChange,
      textureBytes: () => engineTextureMemory().bytes,
      markTrail: (stage) => markSessionTrail(`check: ${stage}`),
      now: () => performance.now(),
      sleep,
      onProgress: (message) => {
        markSessionTrail(`check: ${message}`);
        setPhase({ kind: "running", message });
        automatedRef.current?.progress(message);
      },
      attributeFrames: () => installFrameAttribution({ isRenderCallback, observeFrameTasks, workers: liveGameWorkers }),
      ...(typeof FinalizationRegistry === "undefined" ? {} : { countCollections: () => new CollectionCounter() }),
      cpuSyntheticLoad: () => runCpuSyntheticLoad(() => performance.now()),
    };
    try {
      const report = await runFeatureTestCheck({
        mode, scenes, deps, signal: controller.signal, pageErrors: () => [...pageErrors], breakdown, soak, automation, narrowing,
        onStep: (step, partial) => {
          record.step = step;
          record.report = earlier ? mergeBreakdownPasses(earlier, partial) : partial;
          saveUnfinishedCheckBody(step, record.report);
          void sample();
        },
      });
      return { report, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        report: { mode, startedAt: Date.now(), durationMs: 0, cancelled: true, scenes: [], pageErrors: [message], ...(breakdown ? { breakdown } : {}), ...(automation ? { automation } : {}) },
        error: message,
      };
    } finally {
      running = false;
      clearInterval(sampler);
      clearUnfinishedCheck();
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      releaseReporting();
      void awake.then((release) => release());
      if (!restorePlayFromScene) playRef.current.setPlayFromScene(false);
      if (abortRef.current === controller) abortRef.current = null;
      cancelRef.current = null;
    }
  }, [openDocument]);

  /** Shows the final report and records when this check ended, for the next Breakdown's warm-device note. */
  const finish = useCallback((finished: FeatureTestCheckReport, error: string | null = null) => {
    saveCheckEnded(Date.now());
    // A report of a check that ran to its end also tells of the sessions that froze or crashed before it.
    const report = withStoppedSessions(finished, true);
    const text = error && !report.scenes.length ? `Haptic Feature Test Check failed to run: ${error}` : formatFeatureTestCheckReport(report, collectDiagnosticEnvironment());
    setPhase({ kind: "done", report, text });
    onOpenChange(true);
    const automated = automatedRef.current;
    automatedRef.current = null;
    void automated?.finish({ text, report, error });
  }, [onOpenChange]);

  /** The A/B's reload, shown for a moment so it can be cancelled; a page that outlives it did not reload. */
  const reloadForSecondPass = useCallback((marker: BreakdownResumeMarker) => {
    setPhase({ kind: "running", message: `Reloading the editor for pass 2 of 2 (preserveDrawingBuffer ${marker.originalPreserve ? "off" : "on"})` });
    let settled = false;
    const giveUp = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(reload);
      clearTimeout(watchdog);
      cancelRef.current = null;
      finish(cancelPlannedReload(marker, reason, AB_DEPS));
    };
    cancelRef.current = () => giveUp("cancelled before the reload");
    const reload = setTimeout(() => { if (!settled) reloadPage("the Breakdown's preserveDrawingBuffer A/B, for its second pass"); }, RELOAD_DELAY_MS);
    const watchdog = setTimeout(() => giveUp("the editor did not reload"), RELOAD_DELAY_MS + RELOAD_WATCHDOG_MS);
  }, [finish]);

  const start = useCallback(async (choice: CheckChoice) => {
    const { mode, method, soak, narrowing } = choice;
    const active = activeRef.current;
    const current = FEATURE_TEST_CHECK_SCENES.find((scene) => `scene:${scene.path}` === active);
    const scenes = mode === "quick" ? [current ?? FEATURE_TEST_CHECK_SCENES[0]]
      : mode === "profile" ? FEATURE_TEST_PROFILE_SCENES
        : mode === "breakdown" ? featureTestBreakdownScenes(method, choice.allScenes)
          : mode === "soak" ? FEATURE_TEST_CHECK_SCENES.filter((scene) => scene.name === choice.soakScene)
            : FEATURE_TEST_CHECK_SCENES.filter((scene) => !narrowing?.scenes || narrowing.scenes.includes(scene.name));
    if (mode !== "breakdown") {
      const { report, error } = await runCheck({ mode, scenes, ...(mode === "soak" ? { soak } : {}), narrowing });
      finish(report, error);
      return;
    }
    // Pass 1 at the stored setting; the warm-device note is decided once, before it.
    const breakdown: FeatureTestBreakdownInfo = {
      method,
      tier: FEATURE_TEST_BREAKDOWN_BASES[method].label,
      ab: choice.ab,
      warmMinutes: warmDeviceMinutes(Date.now(), loadCheckEnded()),
      passes: [{ preserveDrawingBuffer: AB_DEPS.preserve() }],
      notes: [],
    };
    const { report: first, error } = await runCheck({ mode, scenes, breakdown, narrowing });
    // Without the A/B: one pass at the stored setting, no reload.
    if (error || !choice.ab) { finish(first, error); return; }
    const plan = planSecondPass(first, { project: currentProject(), scenes }, AB_DEPS);
    if (plan.kind === "done") finish(plan.report);
    else reloadForSecondPass(plan.marker);
  }, [runCheck, finish, reloadForSecondPass, currentProject]);

  /** The A/B's second pass, in the project Home reopened after the reload: the same scenes, then one report of both. */
  const runSecondPass = useCallback(async (marker: BreakdownResumeMarker) => {
    setMode("breakdown");
    const { report: second, error } = await runCheck({
      mode: "breakdown", scenes: marker.scenes, breakdown: secondPassInfo(marker), earlier: marker.first,
    });
    finish(finishSecondPass(marker, second, AB_DEPS), error && !marker.first.scenes.length ? error : null);
  }, [runCheck, finish]);

  // A Breakdown waiting for its second pass, or the automated run Home opened this project for, starts once the
  // project mounts this dialog.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (resumedRef.current) return;
      const marker = beginSecondPass(projectRef.current.listedProjects[0]?.id ?? null, AB_DEPS);
      if (marker) {
        resumedRef.current = true;
        void runSecondPass(marker);
        return;
      }
      const automated = claimAutomatedRun();
      if (!automated) return;
      resumedRef.current = true;
      automatedRef.current = automated;
      const choice = automatedChoice(automated);
      setMode(choice.mode);
      void start(choice);
    }, RESUME_DELAY_MS);
    return () => clearTimeout(timer);
  }, [runSecondPass, start]);

  const copy = async (text: string) => {
    setCopied(await copyText(text) ? "copied" : "failed");
  };

  if (phase.kind === "running") {
    return (
      <FeatureTestCheckStatus message={phase.message} action={
        <Button size="sm" variant="secondary" data-testid="feature-test-check-cancel" onClick={() => cancelRef.current?.()}>
          Cancel
        </Button>
      } />
    );
  }

  const report = phase.kind === "done" ? phase.report : null;
  const passed = report?.scenes.filter((scene) => scene.passed).length ?? 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[min(40rem,85vh)] w-full sm:max-w-xl" bodyClassName="flex flex-col gap-3" data-testid="feature-test-check-dialog">
        <DialogHeader>
          <DialogTitle>Feature Test Check</DialogTitle>
          <DialogDescription>
            {phase.kind === "done" && !report
              ? "The last check's report was written by another build of the editor, which this build cannot read. Copy it as it was stored."
              : report?.unfinished
                ? `The last check did not finish: the app stopped while ${report.unfinished.step}. Copy its report and paste it into your chat or issue.`
                : report
                  ? `${passed} of ${report.scenes.length} scenes passed${report.cancelled ? " before the check was cancelled" : ""}. Copy the report and paste it into your chat or issue.`
                  : MODE_DESCRIPTIONS[mode]}
          </DialogDescription>
        </DialogHeader>
        {phase.kind === "done" ? (
          <Textarea
            readOnly
            value={phase.text}
            aria-label="Report"
            data-testid="feature-test-check-report"
            className="min-h-48 flex-1 font-mono text-xs"
          />
        ) : (
          <>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={1}
              className="flex-wrap"
              value={[mode]}
              onValueChange={(value) => { const next = FEATURE_TEST_CHECK_MODES.find((entry) => entry === value[0]); if (next) setMode(next); }}
              aria-label="Check Scope"
            >
              <ToggleGroupItem value="quick" data-testid="feature-test-check-quick">Quick (Current Scene)</ToggleGroupItem>
              <ToggleGroupItem value="full" data-testid="feature-test-check-full">Full (All Scenes)</ToggleGroupItem>
              <ToggleGroupItem value="benchmark" data-testid="feature-test-check-benchmark">Benchmark</ToggleGroupItem>
              <ToggleGroupItem value="breakdown" data-testid="feature-test-check-breakdown">Breakdown</ToggleGroupItem>
              <ToggleGroupItem value="profile" data-testid="feature-test-check-profile">Profile</ToggleGroupItem>
              <ToggleGroupItem value="soak" data-testid="feature-test-check-soak">Soak</ToggleGroupItem>
            </ToggleGroup>
            {mode === "soak" ? (
              <div className="flex flex-wrap items-center gap-3">
                <Field orientation="horizontal" className="w-auto items-center">
                  <FieldLabel htmlFor="feature-test-check-soak-scene" className="font-normal">Scene</FieldLabel>
                  <Select value={soakScene} onValueChange={(value) => { if (value) setSoakScene(value); }}>
                    <SelectTrigger id="feature-test-check-soak-scene" size="sm" className="w-40" data-testid="feature-test-check-soak-scene"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FEATURE_TEST_CHECK_SCENES.map((scene) => <SelectItem key={scene.name} value={scene.name}>{scene.name}</SelectItem>)}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field orientation="horizontal" className="w-auto items-center">
                  <FieldLabel htmlFor="feature-test-check-soak-minutes" className="font-normal">Minutes</FieldLabel>
                  <NumberField
                    id="feature-test-check-soak-minutes"
                    className="w-16"
                    integer
                    min={SOAK_MIN_MINUTES}
                    max={SOAK_MAX_MINUTES}
                    value={soakMinutes}
                    data-testid="feature-test-check-soak-minutes"
                    onChange={setSoakMinutes}
                  />
                </Field>
              </div>
            ) : null}
            {mode === "breakdown" ? (
              <ToggleGroup
                size="sm"
                spacing={1}
                value={[breakdownMethod]}
                onValueChange={(value) => {
                  const next = FEATURE_TEST_BREAKDOWN_METHODS.find((entry) => entry === value[0]);
                  if (next) setBreakdownMethod(next);
                }}
                aria-label="Breakdown Method"
              >
                {FEATURE_TEST_BREAKDOWN_METHODS.map((method) => (
                  <ToggleGroupItem key={method} value={method} data-testid={`feature-test-check-breakdown-${method}`}>
                    {METHOD_LABELS[method]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : null}
            {mode === "breakdown" ? (
              <Field orientation="horizontal" className="items-center">
                <Checkbox
                  id="feature-test-check-breakdown-all"
                  checked={breakdownAllScenes}
                  data-testid="feature-test-check-breakdown-all"
                  onCheckedChange={(checked) => setBreakdownAllScenes(checked === true)}
                />
                <FieldLabel htmlFor="feature-test-check-breakdown-all" className="flex-1 font-normal">All Scenes</FieldLabel>
              </Field>
            ) : null}
            {mode === "breakdown" ? (
              <Field orientation="horizontal" className="items-center">
                <Checkbox
                  id="feature-test-check-breakdown-ab"
                  checked={breakdownAb}
                  data-testid="feature-test-check-breakdown-ab"
                  onCheckedChange={(checked) => setBreakdownAb(checked === true)}
                />
                <FieldLabel htmlFor="feature-test-check-breakdown-ab" className="flex-1 font-normal">Compare Preserve Drawing Buffer (Reloads Once)</FieldLabel>
              </Field>
            ) : null}
          </>
        )}
        <DialogFooter>
          {phase.kind === "done" ? (
            <>
              <Button variant="outline" onClick={() => { clearUnfinishedCheck(); setPhase({ kind: "idle" }); }}>Run Again</Button>
              <Button variant="secondary" data-testid="feature-test-check-copy" onClick={() => void copy(phase.text)}>
                {copied === "copied" ? "Copied" : copied === "failed" ? "Copy Failed: Select the Text" : "Copy Report"}
              </Button>
            </>
          ) : (
            <Button data-testid="feature-test-check-start" onClick={() => {
              onOpenChange(false);
              void start({
                mode, method: breakdownMethod, allScenes: breakdownAllScenes, ab: breakdownAb,
                soakScene, soak: { ...FEATURE_TEST_SOAK_DEFAULTS, minutes: soakMinutes },
              });
            }}>
              Start
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
