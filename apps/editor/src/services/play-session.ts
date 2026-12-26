import {
  createSaveStorageServer, createSessionSaveStorage, markSessionTrail, markSessionTrailStatus, recordSessionTrailEvent,
  SessionTrailEventKind,
} from "@haptic/core";
import { createSaveGameStorage, isTestModeEnabled } from "@haptic/vfs";
import type { ScalabilityAcknowledgement } from "@haptic/core";
import {
  type createPlayPauseGate,
  createRuntimeFromLoad,
  captureConsoleLogs,
  DESTROYED_ACCESS_DIAGNOSTIC_CODE,
  NULL_ACCESS_DIAGNOSTIC_CODE,
  SessionDiagnosticAggregator,
  type RuntimeDriver,
  type SessionReportEntry,
} from "@haptic/runtime";
import type { DebugInspectSnapshot } from "@haptic/object-model";
import {
  createEngine,
  materialDoesNotCompile,
  navDebugBlockersFromActors,
  postProcessDiagnosticMessage,
  unlockAudioOnUserActivation,
} from "@haptic/render";
import { spawnableLightsFromScripts } from "@haptic/render/spawnable-lights";
import { encodeInputEvents } from "@haptic/input";
import {
  applySnapshotTick,
  createSessionBoundaryClient,
  HostFrameDriver,
  snapshotFloatCount,
  type CommandMessage,
  type HostFrameTarget,
} from "@haptic/bridge";
import { attachInputCapture, type InputCaptureHandle } from "./input-capture";
import { RuntimeInspectorClient } from "./runtime-inspector-client";
import { RuntimeMaterialEditHost } from "./runtime-material-edit-host";
import { SimulationCaptureClient } from "./simulation-capture-client";
import { getBuildIdentity } from "../lib/build-identity";
import { observedMoveXFromEvents } from "../lib/play-input-observe";
import { createGameWorkerHost, type GameWorkerHost } from "./game-worker-host";
import { markPlayBootPhase, markPlayStopPhase } from "./play-boot-timings";
import { EDITOR_BUILD_REPLACED_CODE, editorBuildReplaced } from "../lib/build-staleness";
import {
  editorDracoPublicBase,
  editorKtx2PublicBase,
  editorMeshoptPublicBase,
} from "../lib/public-engine-assets";
import {
  ALLOCATION_REPORT_MS,
  AllocationAccount,
  CollectionCounter,
  formatCollections,
  nudgeCollector,
  type CollectionCounts,
  SessionDiagnostics,
  createDiagnosticOperationClient,
  createMessageRateMeter,
  formatAllocationReport,
  observeBrowserLongTasks,
  type TracePayload,
} from "@haptic/debugger";
import {
  applyPlayBreakpoints,
  applyPlayGlobalParameterCatalog,
  applyPlayFpsSample,
  applyPlayGraphDebugObserve,
  applyPlayHudConsoleCommand,
  applyPlaySessionPausedCommand,
  applyPlaySessionStep,
  applyWorkerPlayStats,
  createPlayTickWaiters,
  deliverInspectSnapshot,
  describeRetainedTextures,
  diagnosticFromCommand,
  isFatalPlayDiagnostic,
  printEntryFromCommand,
  resolvePlayFrameCap,
  shouldForwardPlayEngineCommand,
  texturesRetainedAfterPlay,
} from "./play-session-helpers";
import {
  bootInProcessPlay,
  playSessionLoad,
  playSessionWorkerControls,
  schedulePreviewFixtureThrow,
} from "./play-session-boot";
import { createPlaySourceTracker } from "./play-session-sources";
import { createPlaySceneReadiness } from "./play-scene-readiness";
import type {
  PlayHudStats,
  PlaySession,
  PlaySessionOptions,
  PlaySessionResult,
} from "./play-session-types";

// Play's helpers, types, boot and Scene readiness live in their own modules;
// importers keep this path, which re-exports their public names.
export {
  diagnosticFromCommand,
  inspectSnapshotFromCommand,
  deliverInspectSnapshot,
  isFatalPlayDiagnostic,
  applyPlaySessionPausedCommand,
  shouldForwardPlayEngineCommand,
  applyPlayHudConsoleCommand,
  applyPlaySessionStep,
  applyPlayGraphDebugObserve,
  texturesRetainedAfterPlay,
  resolvePlayFrameCap,
  printEntryFromCommand,
  applyWorkerPlayStats,
  applyPlayFpsSample,
} from "./play-session-helpers";
export { applyPlayActiveScene } from "./play-scene-readiness";
export { playSessionBootControls, previewFixtureThrowHint } from "./play-session-boot";
export type {
  PlaySessionResult,
  PlaySession,
  PlaySceneSourceLoader,
  PlayAssetSourceLoader,
  PlayHudStats,
} from "./play-session-types";

/** How long a stopped worker may take to run End Play and finish its save writes. */
const WORKER_STOP_TIMEOUT_MS = 3000;
/** How often a running session renews its status in the session trail. */
const PLAY_TRAIL_STATUS_MS = 5000;
/** The most often an unanswered frame signal is logged. */
const FRAME_STALL_LOG_INTERVAL_MS = 10_000;

/**
 * Start a fullscreen Play session. Prefers a dedicated game Worker; falls back
 * to in-process runtime. Own Scene on the shared app Engine via registerView.
 */
export function startPlaySession(options: PlaySessionOptions): PlaySession {
  options = { ...options };
  // Every host-side Play log (diagnostics, captured console output, uncaught
  // errors) reaches the Output Log as well as the Debug Console. Runtime log
  // commands carry their own category and report both themselves.
  const reportConsoleLog = options.onLog;
  const reportOutputLog = options.onRuntimeLog;
  if (reportConsoleLog || reportOutputLog)
    options.onLog = (message, severity) => {
      reportConsoleLog?.(message, severity);
      reportOutputLog?.({ category: "Play", severity, message });
    };
  const { canvas, sharedEngine } = options;
  const texturesBefore = new Set(sharedEngine.getLoadedTexturesCache());
  const textureCountBefore = texturesBefore.size;
  const liveBefore = {
    meshes: 0,
    textures: textureCountBefore,
  };

  const hostDiagnostics = new SessionDiagnosticAggregator();
  let worker: GameWorkerHost | null = null;
  let runtime: RuntimeDriver | null = null;
  // eslint-disable-next-line prefer-const -- runtime command handlers installed first may run before assignment.
  let performanceDiagnostics: SessionDiagnostics<import("@haptic/render").RenderFrameReport> | undefined;
  const diagnosticClient = createDiagnosticOperationClient({
    sessionGeneration: options.sessionGeneration ?? 0,
    send: async (request) => {
      if (worker) { worker.postControl({ type: "diagnosticOperation", ...request }); return; }
      if (!runtime) throw new Error("The game runtime is unavailable.");
      diagnosticClient.receive(await runtime.requestDiagnosticOperation(request));
    },
  });
  // Declared before any runtime callback can read them.
  let stopped = false;
  let stopResult: PlaySessionResult | null = null;
  /** Terminates the stopped worker; set while its stop phase runs. */
  let finishWorkerStop: (() => void) | null = null;
  let gameInputMode: "game" | "edit" = "game";
  let inputTransition = 0;
  let inputTransitionPending = false;
  /** Capture routes exclusively once anything took input away; it must also hear the return. */
  let inputExclusive = false;
  let acknowledgedPaused = false;
  let lastBoundaryId = 0;
  const requestedPauses = new Set<import("@haptic/bridge").SessionPauseReason>();
  /** Counts the host's own pause requests, so a console pause never overrules one made after it. */
  let pauseRequests = 0;
  const boundaryClient = createSessionBoundaryClient(options.sessionGeneration ?? 0, (request) => {
    if (worker) worker.postControl({ type: "sessionBoundary", ...request });
    else if (runtime) {
      pauseGate?.follow(request);
      void runtime.requestSessionBoundary(request).then((result) => boundaryClient.receive(result));
    }
    else throw new Error("The game runtime is unavailable");
  });
  const inspectorClient = new RuntimeInspectorClient({
    sessionGeneration: options.sessionGeneration ?? 0,
    cancel: request => {
      if (worker) worker.postControl({ type: "cancelRuntimeInspector", ...request });
      else runtime?.cancelRuntimeInspector(request);
    },
    send: async request => {
      if (worker) { worker.postControl({ type: "runtimeInspector", ...request }); return; }
      if (!runtime) throw new Error("The game runtime is unavailable");
      const owner = runtime;
      const result = await owner.requestRuntimeInspector(request);
      if (runtime !== owner || stopped) return;
      if (result.success && result.payload?.kind === "mutation") {
        // Apply the authoritative edited pose before acknowledging it. This is
        // snapshot publication only: paused edits never advance a game tick.
        if (!owner.copySnapshot(snapBuf)) throw new Error("The runtime edit applied, but its presentation snapshot is unavailable.");
        lastWorkerTickIndex = applySnapshotTick(lastWorkerTickIndex, snapBuf);
        handle.pushSnapshot(snapBuf);
        if (acknowledgedPaused) handle.requestPausedRedraw();
      }
      inspectorClient.receive(result);
    },
  });
  const suppressGameInput = () => {
    // A `rendering` hold stops game time only: it never neutralizes held input or exits pointer lock.
    const suppressed = inputTransitionPending || gameInputMode === "edit" || acknowledgedPaused ||
      [...requestedPauses].some((reason) => reason !== "rendering");
    const routed = options.mode === "simulate";
    // Ordinary Play keeps shared routing until something actually takes input
    // away; from then on the exclusive capture is told when input returns.
    if (input && (routed || suppressed || inputExclusive)) {
      input.setSuppressed(suppressed);
      inputExclusive = true;
    }
    if (routed) handle.setGameInputEnabled(!suppressed);
    return suppressed;
  };
  let pendingPauseBoundary: Promise<import("@haptic/bridge").SessionBoundaryResult> | null = null;
  const synchronizePauseBoundary = (action: import("@haptic/bridge").SessionBoundaryRequest["action"]) => {
    const work = boundaryClient.request(action).then(result => {
      if (result.success && result.requestId > lastBoundaryId) {
        lastBoundaryId = result.requestId;
        // A `rendering` hold keeps the view drawing and the input flowing; the Engine pauses its own game time for it.
        acknowledgedPaused = result.pauseReasons.some((reason) => reason !== "rendering");
        handle.setGameTimePaused(acknowledgedPaused);
        if (!result.paused) frames?.resetClock();
        suppressGameInput();
      }
      return result;
    });
    pendingPauseBoundary = work;
    return work;
  };
  const setPauseReason: PlaySession["setPauseReason"] = (reason, paused) => {
    if (paused) requestedPauses.add(reason); else requestedPauses.delete(reason);
    pauseRequests++;
    suppressGameInput();
    return synchronizePauseBoundary({ kind: "pause", reason, paused });
  };

  /** Stop leaves a pause it overtook unanswered, which is no error. */
  const reportPauseError = (error: unknown) => {
    if (!stopped) options.onLog?.(String(error), "error");
  };

  const publishScalabilityStatus = (acknowledgement: ScalabilityAcknowledgement) => {
    if (worker) worker.postControl({ type: "scalabilityStatus", acknowledgement });
    else runtime?.applyScalabilityStatus(acknowledgement);
  };

  markPlayBootPhase("sessionStartMs");
  const boot = playSessionLoad(options, options.acquireSceneSources !== undefined);
  const { loadControl, scripts, animGraphs } = boot;
  // The worker takes its boot content before the view is built, so its module, content parsing and physics
  // engine load while the Engine is created. Its messages arrive as tasks, after the handlers below are installed.
  let workerUnavailable: unknown = null;
  try {
    worker = createGameWorkerHost();
    for (const control of playSessionWorkerControls(options, boot)) worker.postControl(control);
    markPlayBootPhase("workerPostedMs");
  } catch (error) {
    // A worker that started but could not take its boot controls must not keep running beside the fallback.
    worker?.terminate();
    worker = null;
    workerUnavailable = error;
  }

  /** The game asked for device motion, perhaps before input capture was attached. */
  let deviceMotionRequested = false;
  const handle = createSessionEngine(() => createEngine(canvas, {
    renderSettings: options.consoleRenderSettings ?? options.renderSettings,
    sharedEngine,
    playMode: true,
    // Escape stops editor Play (`PlayOverlay`); SceneLayer UI keeps it only to close an open Dropdown.
    hostOwnsEscape: true,
    // The editor page loads the mesh decoders' and KTX2 transcoder's wasm in workers: Play keeps them there.
    workerDecoders: true,
    // While the view holds its image for shaders that are still compiling the game waits, as for a blocking load.
    onCompileHold: (held) => {
      if (stopped || (!worker && !runtime)) return;
      void setPauseReason("rendering", held).catch(reportPauseError);
    },
    frameCap: resolvePlayFrameCap(options.frameCap),
    spritePayloads: options.spritePayloads,
    spriteAnimations: options.spriteAnimationPayloads,
    waterPayloads: options.waterPayloads,
    renderTargets: options.renderTargets,
    renderTargetTextures: options.renderTargetTextures,
    tilemapPayloads: options.tilemapPayloads,
    tilesetPayloads: options.tilesetPayloads,
    textureBytes: options.textureBytes,
    areaEmissions: options.areaEmissions,
    texturePixelSizes: options.texturePixelSizes,
    fontFacetypeBytes: options.fontFacetypeBytes,
    fontMsdfJson: options.fontMsdfJson,
    fontMsdfPng: options.fontMsdfPng,
    fontFaceEntries: options.fontFaceEntries,
    fontDefaultGuid: options.fontDefaultGuid,
    fontCssStack: options.fontCssStack,
    fontCssStackByGuid: options.fontCssStackByGuid,
    fontPixelSize: options.fontPixelSize,
    fontPixelSizeByGuid: options.fontPixelSizeByGuid,
    modelBytes: options.modelBytes,
    modelPayloads: options.modelPayloads,
    modelClipAnimationGuids: options.modelClipAnimationGuids,
    retargetAnimationLoads: options.retargetAnimationLoads,
    loadAudioSourceBytes: options.loadAudioSourceBytes,
    prepareAudioAsset: options.acquireAssetSources ? async (guid, request) => {
      const prepared = await options.acquireAssetSources!([guid], request);
      return sourceTracker.prepareSources(prepared, request.signal);
    } : undefined,
    audioLibrary: options.audioLibrary,
    particleLibrary: options.particleLibrary,
    audioReverbBytes: options.audioReverbBytes,
    audioProjectSettings: options.audioProjectSettings,
    materialDocuments: options.materialDocuments,
    materialFunctions: options.materialFunctions,
    // What the startup sources' Classes may spawn, or the session's.
    spawnableLights: options.spawnableLights ?? spawnableLightsFromScripts(options.scripts ?? []),
    postProcessStack: options.scene?.settings.postProcessStack,
    postProcessingEnabled: options.postProcessingEnabled,
    hardwareScalingLevel: options.hardwareScalingLevel,
    pixelsPerUnit: options.pixelsPerUnit,
    sortingLayers: options.sortingLayers,
    pixelPerfect: options.pixelPerfect,
    touchMinTargetPx: options.touchMinTargetPx,
    environmentColor: options.scene?.settings.environmentColor,
    viewportMode: options.scene?.viewportMode,
    navBlockers: options.scene
      ? navDebugBlockersFromActors(options.scene.actors, "static")
      : undefined,
    ktx2BasePath: editorKtx2PublicBase(),
    dracoBasePath: editorDracoPublicBase(),
    meshoptBasePath: editorMeshoptPublicBase(),
    onPostProcessDiagnostic: (diagnostic) => {
      options.onLog?.(postProcessDiagnosticMessage(diagnostic, (guid) => options.assetCatalog?.find((entry) => entry.guid === guid)?.name), "warning");
    },
    assetName: (guid) => options.assetCatalog?.find((entry) => entry.guid === guid)?.name,
    onAudioDiagnostic: (diagnostic) => {
      options.onLog?.(diagnostic.message, "warning");
      if (diagnostic.assetGuid && ["audio.missing_source", "audio.decode_failed", "audio.budget_exceeded", "audio.play_failed", "audio.load_failed"].includes(diagnostic.code))
        sourceTracker.publishAssetStates([diagnostic.assetGuid], "failed");
    },
    onAudioAssetReady: (guid) => {
      sourceTracker.audioAssetReady(guid);
    },
    onParticleDiagnostic: (diagnostic) => {
      options.onLog?.(diagnostic.message, diagnostic.severity ?? "warning");
    },
    onMaterialDiagnostic: (diagnostic, assetGuid) => {
      // The game goes on with the checkerboard, so the Session Report is where the broken Material stands out.
      if (materialDoesNotCompile([diagnostic])) hostDiagnostics.push({ code: diagnostic.code, severity: "error", message: diagnostic.message, frameId: 0, assetGuid, nodeId: diagnostic.nodeId });
      options.onLog?.(
        diagnostic.message,
        diagnostic.severity === "error" ? "error" : "warning",
      );
    },
    // Virtual sticks share the capture's suppression and fresh-transition admission.
    onTouchAxis: (controlId, value) => input?.setTouchAxis(controlId, value),
    onDeviceMotionRequest: () => {
      deviceMotionRequested = true;
      input?.enableMotion();
    },
    onSceneLayerScroll: (event) => {
      if (options.mode === "simulate" && suppressGameInput()) return;
      const control = { type: "sceneLayerScroll" as const, ...event };
      if (worker) worker.postControl(control);
      else runtime?.applySceneLayerScroll(event.layerId, event.actorId, event.componentId, event.deltaX, event.deltaY);
    },
    onSceneLayerControl: (event) => {
      if (options.mode === "simulate" && suppressGameInput()) return;
      const control = { type: "sceneLayerControl" as const, ...event };
      if (worker) worker.postControl(control);
      else runtime?.applySceneLayerControl(control);
    },
    onSceneLayerFocusNavigate: (reverse) => {
      const control = { type: "sceneLayerFocusNavigate" as const, reverse };
      if (worker) worker.postControl(control);
      else runtime?.applySceneLayerFocusNavigate(reverse);
    },
    onSceneLayerPointer: (event) => {
      const control = { type: "sceneLayerPointer" as const, ...event };
      if (worker) worker.postControl(control);
      else runtime?.applySceneLayerPointer(control);
    },
    onSceneLayerView: (layerId, view) => {
      const control = { type: "sceneLayerView" as const, layerId, view: { width: view.width, height: view.height, center: [view.center[0], view.center[1]] as [number, number] } };
      if (worker) worker.postControl(control);
      else runtime?.applySceneLayerView(layerId, view);
    },
    onGameView: (view) => {
      if (worker) worker.postControl({ type: "gameView", view });
      else runtime?.applyGameView(view);
    },
    onSceneLayerResize: (size) => {
      const control = { type: "sceneLayerResize" as const, ...size };
      if (worker) worker.postControl(control);
      else
        runtime?.applySceneLayerResize(
          size.outputWidth,
          size.outputHeight,
          size.canvasWidth,
          size.canvasHeight,
          size.safeAreaInsets,
        );
    },
    onAudioVoiceEnded: (voiceId, dropped) => {
      const control = { type: "audioVoiceEnded" as const, voiceId, ...(dropped ? { dropped: true } : {}) };
      if (worker) worker.postControl(control);
      else runtime?.applyAudioVoiceEnded(control);
    },
    onParticlePlaybackEnded: (report) => {
      const control = { type: "particlePlaybackEnded" as const, ...report };
      if (worker) worker.postControl(control);
      else runtime?.applyParticlePlaybackEnded(control);
    },
    onScalabilityApplied: publishScalabilityStatus,
    onRagdollPoseCaptured: (result) => {
      if (worker) worker.postControl(result);
      else runtime?.applyRagdollPoseCaptured(result);
    },
    onAnimVisibility: (visible, maxSlotId) => {
      if (worker) worker.postControl({ type: "animVisibility", visible, maxSlotId });
      else runtime?.setAnimVisibility(visible, maxSlotId);
    },
    onInsideFrustum: (inside, maxWatchId, serial) => {
      if (worker) worker.postControl({ type: "insideFrustum", inside, maxWatchId, serial });
      else runtime?.applyInsideFrustum(inside, serial);
    },
    onSharedSnapshotTick: (tickIndex) => {
      lastWorkerTickIndex = tickIndex;
    },
    onRuntimeOutputChanged: (settings) => {
      if (options.onRenderOutputChanged) options.onRenderOutputChanged(settings);
      else options.onSetRenderResolution?.(settings.width, settings.height);
    },
  }), () => worker?.terminate());
  if (options.scene) {
    handle.applySceneEnvironment(options.scene);
  }
  handle.scheduler.invalidate("play");
  const releaseConsoleCapture = captureConsoleLogs(
    console,
    (message, severity) => {
      if (runtime) runtime.reportLog(message, severity);
      else options.onLog?.(message, severity);
    },
  );
  const onWindowError = (event: ErrorEvent) =>
    options.onLog?.(event.error?.stack ?? event.message, "error");
  const onRejection = (event: PromiseRejectionEvent) =>
    options.onLog?.(
      event.reason instanceof Error
        ? (event.reason.stack ?? event.reason.message)
        : String(event.reason),
      "error",
    );
  window.addEventListener("error", onWindowError);
  window.addEventListener("unhandledrejection", onRejection);
  liveBefore.meshes = handle.liveObjectCounts().meshes;

  let runtimeMode: "worker" | "in-process" = "in-process";
  let pauseGate: ReturnType<typeof createPlayPauseGate> | null = null;
  let resetBoot = () => {};
  // Aggregates diagnostics received over the command channel (Worker mode).
  // The in-process path already aggregates via `runtime.getDiagnostics()`.
  const workerDiagnostics = new SessionDiagnosticAggregator();

  // Every actor spawned this session, oldest first: a test build's readout. Elsewhere nothing reads it, so it is not
  // kept (a session that keeps spawning would grow it without end).
  const spawnedActorGuids: string[] = [];
  const recordSpawns = isTestModeEnabled();
  const sourceTracker = createPlaySourceTracker({
    options,
    handle,
    worker: () => worker,
    runtime: () => runtime,
    stopped: () => stopped,
    loadControl: () => loadControl,
  });
  const sceneLoads = createPlaySceneReadiness({
    handle,
    options,
    sources: sourceTracker,
    hostDiagnostics,
    worker: () => worker,
    runtime: () => runtime,
  });
  const consoleWaiters: Array<
    (result: { success: boolean; output: string }) => void
  > = [];
  const inspectWaiters: Array<(snapshot: DebugInspectSnapshot) => void> = [];
  let recordedTrace: TracePayload | null = null;
  /** A trace keeps the interval this view paced the game at, which its frames are judged by when it opens. */
  const withFrameInterval = <T extends TracePayload | null>(trace: T): T => {
    const frameIntervalMs = handle.scheduler.gameFrameIntervalMs();
    return trace && frameIntervalMs > 0 ? { ...trace, frameIntervalMs } : trace;
  };
  const bridgeRate = createMessageRateMeter(() => performance.now());
  let hudStats: PlayHudStats | undefined;
  /** The runtime's count of published frames that differed from a whole-World pass; null while verification is off. */
  let snapshotMismatches: number | null = null;
  let stopAllocationAccount: (() => void) | null = null;
  /** Each thread's newest table, for tests and routes. */
  const allocationReports: Record<string, string> = {};
  const reportAllocations = (thread: string, text: string) => {
    allocationReports[thread] = text;
    options.onLog?.(text, "log");
  };
  /** `allocations`: this page's own account; the worker sends its reports. */
  const accountPageAllocations = (enabled: boolean) => {
    stopAllocationAccount?.();
    stopAllocationAccount = null;
    if (!enabled) return;
    const account = new AllocationAccount(), collections = new CollectionCounter(), startedAt = performance.now();
    const timer = setInterval(() => reportAllocations("page",
      `${formatAllocationReport("page", account.report())}\n${formatCollections("page", collections.read(), (performance.now() - startedAt) / 1000)}`), ALLOCATION_REPORT_MS);
    stopAllocationAccount = () => {
      clearInterval(timer);
      account.stop();
      collections.stop();
    };
  };
  /** `collections`: this page's count, and the worker's as it last sent it. */
  let pageCollections: CollectionCounter | null = null, workerCollections: CollectionCounts | null = null;
  const countPageCollections = (enabled: boolean) => {
    pageCollections?.stop();
    pageCollections = enabled ? new CollectionCounter() : null;
    workerCollections = null;
  };
  let lastWorkerTickIndex = 0;
  /** The worker runtime's frame id (one per tick) as of the last frame it answered. */
  let answeredWorkerFrameId = 0;
  const tickWaiters = createPlayTickWaiters(() => runtime ? runtime.frameId : answeredWorkerFrameId);
  let input: InputCaptureHandle | null = null;
  /** The session's game frames, driven by the Play view's game-frame cadence once input capture exists. */
  let frames: HostFrameDriver | null = null;
  /** When an unanswered frame was last logged: a worker stuck for seconds logs once, not every 250 ms. */
  let frameStallLoggedAt = Number.NEGATIVE_INFINITY;
  let unansweredFrames = 0;
  const reportFrameStall = (serial: number, waitedMs: number) => {
    unansweredFrames += 1;
    recordSessionTrailEvent(SessionTrailEventKind.worker, `frame ${serial} unanswered after ${Math.round(waitedMs)} ms`);
    const now = performance.now();
    if (now - frameStallLoggedAt < FRAME_STALL_LOG_INTERVAL_MS) return;
    frameStallLoggedAt = now;
    options.onLog?.(`The game did not answer frame ${serial} within ${Math.round(waitedMs)} ms; Play went on with the next frame.`, "warning");
  };

  const emitHudStats = (next: PlayHudStats) => {
    hudStats = next;
    options.onStats?.(next);
  };

  const simulationSaveStorage = options.mode === "simulate"
    ? options.simulationSaveStorage ?? createSessionSaveStorage(createSaveGameStorage())
    : undefined;
  const saveStorage = simulationSaveStorage ?? createSaveGameStorage();
  const saveServer = createSaveStorageServer(saveStorage, (response) => worker?.postControl({ type: "saveStorageResponse", response }));
  let captureTask: Promise<import("@haptic/runtime").SimulationSceneCaptureResult> | null = null;
  let captureAbort: AbortController | null = null;
  let captureRequested = false;
  let captureFenceActive = false;
  let captureFenceChanged = false;
  const acceptQuiesced = (result: import("@haptic/bridge").SessionBoundaryResult) => {
    if (captureClient.receive({ type: "simulationQuiesced", ...result }) && result.success) {
      captureFenceActive = true;
      captureFenceChanged = false;
    }
  };
  const captureClient = new SimulationCaptureClient({
    generation: options.sessionGeneration ?? 0,
    quiesce: async request => {
      if (worker) { worker.postControl({ type: "quiesceSimulation", ...request }); return; }
      if (!runtime) throw new Error("The Simulation runtime is unavailable.");
      acceptQuiesced(await runtime.quiesceSimulation(request));
    },
    capture: async request => {
      if (worker) { worker.postControl({ type: "captureSimulationState", ...request }); return; }
      if (!runtime) throw new Error("The Simulation runtime is unavailable.");
      captureClient.receiveComplete(request, await runtime.captureSimulationState(request));
    },
  });
  const captureSimulationScene: PlaySession["captureSimulationScene"] = (maxBytes) => {
    if (options.mode !== "simulate" || stopped) return Promise.reject(new Error("A live Simulation session is required for final scene capture."));
    if (captureTask) return captureTask;
    captureRequested = true;
    captureFenceActive = false;
    inspectorClient.dispose();
    input?.neutralize();
    requestedPauses.add("loading");
    suppressGameInput();
    const abort = new AbortController();
    captureAbort = abort;
    const work = (async () => {
      const boundary = await captureClient.quiesce();
      if (!boundary.success) throw new Error(boundary.reason ?? "Simulation did not reach a final boundary.");
      abort.signal.throwIfAborted();
      acknowledgedPaused = true;
      handle.setGameTimePaused(true);
      const drainTimer = setTimeout(() => abort.abort(new Error("Final render-owned resources did not settle within 30 seconds. Retry or Discard the Simulation changes.")), 30_000);
      let rendered: { commandRevision: number };
      try { rendered = await handle.quiesceAuthoringRevision(boundary.commandRevision, abort.signal); }
      finally { clearTimeout(drainTimer); }
      if (captureFenceChanged) throw new Error("A render-owned property changed after the final Simulation boundary.");
      const result = await captureClient.capture(rendered.commandRevision, maxBytes);
      abort.signal.throwIfAborted();
      if (captureFenceChanged) throw new Error("A render-owned property changed while the final Simulation scene was transferring.");
      return result;
    })();
    captureTask = work.finally(() => {
      abort.abort();
      if (captureAbort === abort) captureAbort = null;
      captureTask = null;
    });
    return captureTask;
  };
  const materialEditHost = new RuntimeMaterialEditHost({
    sessionGeneration: options.sessionGeneration ?? 0,
    mode: options.mode ?? "play",
    prepare: request => handle.prepareRuntimeMaterialEdit(request),
    commit: command => handle.commitRuntimeMaterialEdit(command),
    release: token => handle.releaseRuntimeMaterialPreparation(token),
    respond: response => {
      if (worker) worker.postControl(response);
      else runtime?.applyRuntimeMaterialEditResult(response);
    },
  });
  // In-process, a completed Scene, layer or stream reaches readiness with the
  // snapshot that shows it. When none can be copied yet, the next pumped
  // snapshot delivers it, as the worker's scene snapshot delivery does.
  let realizedAwaitingSnapshot: CommandMessage[] = [];
  const deliverRealized = () => {
    const realized = realizedAwaitingSnapshot;
    realizedAwaitingSnapshot = [];
    for (const command of realized) {
      sceneLoads.receive(command);
    }
  };
  const reportRuntimeLog = (command: Extract<CommandMessage, { type: "log" }>) => {
    const severity = command.severity ?? "log";
    reportConsoleLog?.(command.message, severity);
    reportOutputLog?.({ category: command.category, severity, message: command.message });
  };
  // A script error log, failed assert or null or destroyed-object access already reached the Output Log as its log
  // line. A null or destroyed access repeats every time its node runs: only its first reaches the console, the rest
  // count in its Session Report entry.
  const reportDiagnosticLog = (command: Extract<CommandMessage, { type: "diagnostic" }>, repeat = false) => {
    const severity = command.severity ?? "error";
    const access = command.code === DESTROYED_ACCESS_DIAGNOSTIC_CODE || command.code === NULL_ACCESS_DIAGNOSTIC_CODE;
    if (command.code === "runtime.log" || command.code === "runtime.assert" || access) {
      if (!(access && repeat)) reportConsoleLog?.(command.message, severity);
    } else {
      options.onLog?.(command.message, severity);
    }
  };
  const receiveDiagnostic = (command: Extract<CommandMessage, { type: "diagnostic" }>) => {
    const diagnostic = diagnosticFromCommand(command);
    reportDiagnosticLog(command, diagnostic !== null && workerDiagnostics.has(diagnostic));
    if (diagnostic) workerDiagnostics.push(diagnostic);
  };
  /** The stopping worker raised diagnostics after Stop read the report. */
  let lateDiagnostics = false;
  const onCommand = (command: CommandMessage) => {
    // Diagnostics finish their final recording while the session stops.
    if (command.type === "diagnosticOperationResult") { diagnosticClient.receive(command); return; }
    if (command.type === "performanceTicks") {
      if (command.sessionGeneration === (options.sessionGeneration ?? 0)) performanceDiagnostics?.receiveTicks(command);
      return;
    }
    if (command.type === "diagnosticOperationStopped") {
      if (command.sessionGeneration === (options.sessionGeneration ?? 0)) performanceDiagnostics?.runtimeStopped(command);
      return;
    }
    // Stop released the presentation, preparation and every correlated client.
    // Output that was already queued, or the stop phase's own, reaches the log, and its diagnostics the Session Report.
    // The worker's stop phase may still write saves, then reports it is done.
    if (stopped) {
      if (command.type === "saveStorageRequest") saveServer.receive(command.request);
      // The stop phase finalizes a recording still running, before it reports stopped.
      else if (command.type === "trace") recordedTrace = withFrameInterval(command.payload as unknown as TracePayload);
      else if (command.type === "runtimeStopped") finishWorkerStop?.();
      else if (command.type === "log") reportRuntimeLog(command);
      else if (command.type === "diagnostic") {
        receiveDiagnostic(command);
        lateDiagnostics = worker !== null;
      }
      return;
    }
    if (command.type === "sessionEnded") {
      queueMicrotask(() => options.onSessionEnded?.());
      return;
    }
    if (command.type === "simulationRetentionUnavailable") {
      if (command.sessionGeneration === (options.sessionGeneration ?? 0)) options.onRetentionUnavailable?.(command.reason);
      return;
    }
    if (command.type === "simulationQuiesced") { acceptQuiesced(command); return; }
    if (command.type === "simulationCaptureChunk" || command.type === "simulationCaptureResult") { captureClient.receive(command); return; }
    // Debug views are not activity and never reach the renderer.
    if (command.type === "debugRoster") { options.onDebugRoster?.(command); return; }
    if (command.type === "executionTrace") { options.onExecutionTrace?.(command); return; }
    if (command.type === "debugVariables") { options.onDebugVariables?.(command); return; }
    if (command.type === "btState") { options.onBtState?.(command); return; }
    if (command.type === "setAllocationAccountDebug") { accountPageAllocations(command.enabled); return; }
    if (command.type === "setCollectionCountDebug") { countPageCollections(command.enabled); return; }
    if (command.type === "nudgeCollectionsDebug") {
      const startedAt = performance.now();
      void nudgeCollector(() => new Promise((resolve) => setTimeout(resolve, 16))).then(({ bytes, full, failed }) => options.onLog?.(
        `collections nudge: ${full} full after ${Math.round(bytes / 1048576)} MB of dropped buffers in ${Math.round(performance.now() - startedAt)} ms${failed ? "; the browser refused the next" : ""}`, "log"));
      return;
    }
    if (command.type === "collectionCount") { workerCollections = command.counts; return; }
    if (command.type === "allocationReport") { reportAllocations("worker", command.text); return; }
    if (captureFenceActive && shouldForwardPlayEngineCommand(command.type)) captureFenceChanged = true;
    if (materialEditHost.receive(command)) return;
    if (command.type === "sessionBoundaryResult") { boundaryClient.receive(command); return; }
    if (command.type === "runtimeInspectorResult") {
      if (command.success && command.payload?.kind === "mutation" && acknowledgedPaused) handle.requestPausedRedraw();
      inspectorClient.receive(command);
      return;
    }
    if (sourceTracker.receive(command)) return;
    if (command.type === "saveStorageRequest") { saveServer.receive(command.request); return; }
    bridgeRate.note();
    if (command.type === "activeScene") { inspectorClient.invalidateScene(); materialEditHost.invalidate(); }
    if (command.type === "despawn") { inspectorClient.invalidateActor(command.actorGuid); materialEditHost.invalidateActor(command.actorGuid); }
    if (command.type === "simulationBlocking") handle.setSceneStreamingPaused(command.blocking);
    if (command.type === "snapshotLayout" && runtime)
      snapBuf = new Float32Array(snapshotFloatCount(command.capacity));
    if (command.type === "spawn" && recordSpawns) spawnedActorGuids.push(command.actorGuid);
    if (
      command.type === "snapshotLayout" ||
      shouldForwardPlayEngineCommand(command.type)
    ) {
      handle.applyCommand(command);
    }
    if ((command.type === "sceneRealized" || command.type === "sceneLayerRealized" || command.type === "sceneStreamRealized") && runtime) {
      realizedAwaitingSnapshot.push(command);
      if (!runtime.copySnapshot(snapBuf)) return;
      handle.pushSnapshot(snapBuf);
      deliverRealized();
      return;
    }
    sceneLoads.receive(command);
    if (command.type === "log") reportRuntimeLog(command);
    const printEntry = printEntryFromCommand(command);
    if (printEntry) options.onPrint?.(printEntry);
    if (command.type === "stats") {
      if (command.snapshotMismatches !== undefined) snapshotMismatches = command.snapshotMismatches;
      emitHudStats(
        applyWorkerPlayStats(hudStats, {
          fps: command.fps,
          scriptMs: command.scriptMs ?? 0,
          physicsMs: command.physicsMs ?? 0,
          // The budget follows the interval the view paces game frames at; a self-clocked worker reports its own.
          frameIntervalMs: command.frameIntervalMs ?? handle.scheduler.gameFrameIntervalMs(),
          framesPerSecond: command.framesPerSecond,
          physicsStepsPerSecond: command.physicsStepsPerSecond,
          physicsStepMs: command.physicsStepMs,
          publishMs: command.publishMs,
          phaseMs: command.phaseMs,
          frameId: command.frameId ?? 0,
          // A dropped snapshot must not leave the count behind the simulation.
          ticks: command.tickIndex ?? lastWorkerTickIndex,
          liveActors: command.liveActors,
          live: command.live,
          snapshotCapacity: command.snapshotCapacity,
          collectableObjects: command.collectableObjects,
          garbageCollectionMs: command.garbageCollectionMs,
        }),
      );
    }
    if (command.type === "diagnostic") {
      receiveDiagnostic(command);
      if (isFatalPlayDiagnostic(command.code)) {
        recordSessionTrailEvent(SessionTrailEventKind.worker, `fatal ${command.code}: ${command.message}`);
        queueMicrotask(() => options.onFatalDiagnostic?.());
      }
    }
    if (command.type === "consoleResult") {
      const waiter = consoleWaiters.shift();
      waiter?.({ success: command.success, output: command.output });
    }
    deliverInspectSnapshot(inspectWaiters, command);
    if (command.type === "traceStarted") { options.onTraceStarted?.(); return; }
    if (command.type === "trace") {
      recordedTrace = withFrameInterval(command.payload as unknown as TracePayload);
      if (recordedTrace) options.onTrace?.(recordedTrace);
    }
    if (command.type === "sessionPaused") {
      // Console Pause/Resume already changed the runtime reason. Ask for its
      // completed boundary without rewriting another outstanding pause hold.
      const requests = pauseRequests;
      void synchronizePauseBoundary({ kind: "resetInput" }).then((result) => {
        if (!result.success || requests !== pauseRequests) return;
        // The game's own Pause or Resume is the user's: a Pause asked for here earlier no longer holds input back.
        if (result.pauseReasons.includes("user")) requestedPauses.add("user"); else requestedPauses.delete("user");
        suppressGameInput();
      }).catch(reportPauseError);
    }
    applyPlaySessionPausedCommand(command, options.onSessionPaused);
    applyPlayHudConsoleCommand(command, {
      onShowFps: options.onShowFps,
      onStat: options.onStatHighlight,
      onFreeCam: options.onFreeCam,
    });
    if (command.type === "setBehaviourTreeDebug")
      options.onBehaviourTreeDebug?.(command.enabled);
    if (command.type === "behaviourTreeSnapshot")
      options.onBehaviourTreeSnapshot?.(command.trees);
  };

  if (worker) {
    runtimeMode = "worker";
    // A worker that cannot run (failed to load or evaluate, never started) ends the session with its cause, as a
    // Scene that fails to load does: the load never completes, so it must not wait at Preparing Scene.
    worker.onFailure((cause) => {
      if (stopped) return;
      // A deploy deletes the previous build's chunks: an editor tab left open across one asks for a worker that is gone.
      // Whatever the check does, the session still ends: it only chooses the message.
      void editorBuildReplaced().catch(() => false).then((replaced) => {
        if (stopped) return;
        const message = replaced
          ? `This editor is out of date: a newer Preview replaced its files. Reload to continue. (${cause})`
          : cause;
        hostDiagnostics.push({ code: replaced ? EDITOR_BUILD_REPLACED_CODE : "runtime.worker.failed", severity: "error", message, frameId: 0 });
        try {
          options.onSceneLoadFailed?.();
          options.onLog?.(message, "error");
        } finally { queueMicrotask(() => options.onFatalDiagnostic?.()); }
      });
    });
    worker.onCommand((cmd) => {
      markPlayBootPhase("firstCommandMs");
      if (cmd.type === "sceneLoading") markPlayBootPhase("sceneLoadingStartMs");
      if (cmd.type === "sceneRealized") markPlayBootPhase("sceneLoadingEndMs", true);
      onCommand(cmd);
    });
    worker.onSnapshot((buffer) => {
      if (stopped) return;
      markPlayBootPhase("firstSnapshotMs");
      lastWorkerTickIndex = applySnapshotTick(lastWorkerTickIndex, buffer);
      handle.pushSnapshot(buffer);
    });
    worker.onSnapshotNotify?.((frameId) => {
      if (stopped) return;
      handle.notifySharedSnapshot?.(frameId);
    });
    worker.onFrameDone((serial, frameId) => {
      if (stopped) return;
      handle.releaseSnapshotFrame(frameId);
      frames?.frameDone(serial);
      // After the frame's commands and pose: a pause the tick raised has already been delivered.
      answeredWorkerFrameId = frameId;
      tickWaiters.completed(frameId);
    });
  } else {
    const err = workerUnavailable;
    runtimeMode = "in-process";
    runtime = createRuntimeFromLoad(loadControl, (command) =>
      onCommand(command),
      saveStorage,
      sourceTracker.acquireScene ? { acquireScene: sourceTracker.acquireScene } : undefined,
    );
    ({ pauseGate, resetBoot } = bootInProcessPlay(runtime, { options, scripts, animGraphs, stopped: () => stopped }));
    options.onLog?.(
      `Play worker unavailable (${err instanceof Error ? err.message : String(err)}); using in-process.`,
      "warning",
    );
  }
  // The view size too: two-finger drags, cursor projection and Scene Layers measure against it.
  markPlayBootPhase("engineCreatedMs");
  handle.publishSceneLayerSize();
  const initialScalability = handle.scalabilityStatus?.();
  if (initialScalability) publishScalabilityStatus(initialScalability);

  input = attachInputCapture(canvas, {
    skipPointerAndKeyboard: () => handle.isFreeCamEnabled(),
    // The engine's canvas listeners, added by createEngine above, settle UI ownership first.
    ownsPointer: (pointerId) => handle.ownsGamePointer(pointerId),
  });
  if (deviceMotionRequested) input.enableMotion();
  if (options.mode === "simulate") input.setSuppressed(false);

  // Keys count as the game reads them, anywhere in the page; a refusal is reported once.
  const releaseAudioUnlock = unlockAudioOnUserActivation(() => handle.unlockAudio(), {
    pointer: canvas,
    keys: (canvas.ownerDocument as Document | undefined)?.defaultView ?? null,
    onFailure: (error) => options.onLog?.(`Audio unlock: ${error instanceof Error ? error.message : String(error)}`, "warning"),
  });

  let snapBuf = new Float32Array(snapshotFloatCount(256));
  let fpsWindowStart = performance.now();
  let trailStatusAt = fpsWindowStart;
  let sessionDiagnostics: SessionReportEntry[] = [];
  let droppedDiagnostics = 0;
  let lastObservedMoveX: number | null = null;

  /** Once a second: the HUD's rendered rate, and the session trail's status (a session that freezes ends near when it did). */
  const sampleFrameStats = () => {
    const now = performance.now();
    if (now - fpsWindowStart < 1000) return;
    const { renderedFps } = handle.scheduler.stats();
    emitHudStats(applyPlayFpsSample(hudStats, renderedFps, handle.scheduler.gameFrameIntervalMs()));
    fpsWindowStart = now;
    if (now - trailStatusAt >= PLAY_TRAIL_STATUS_MS) {
      trailStatusAt = now;
      markSessionTrailStatus("play", `${options.mode ?? "play"}: running at tick ${lastWorkerTickIndex}, ${Math.round(renderedFps)} fps`);
    }
  };
  // The view's game-frame cadence sends one frame per presented frame, with the input captured since the last.
  frames = new HostFrameDriver({
    takeInput: (serial) => {
      input.pollGamepads();
      const drained = input.ring.drain();
      // Events captured from now on travel with the next frame: the input stamp is the frame serial.
      input.setTick(serial + 1);
      if (drained.length === 0) return null;
      lastObservedMoveX = observedMoveXFromEvents(drained, lastObservedMoveX);
      return encodeInputEvents(drained);
    },
    onStall: (serial, waited) => reportFrameStall(serial, waited),
  });
  input.setTick(frames.serial + 1);
  const frameTarget: HostFrameTarget = worker ? {
    synchronous: false,
    send: (signal) => {
      worker!.postFrame(signal);
      sampleFrameStats();
    },
  } : {
    synchronous: true,
    // In-process, the frame runs before the view samples: the frame shows the logic it just ran.
    send: (signal) => {
      const rt = runtime;
      if (!rt || stopped) return;
      if (signal.input) rt.pushInputBuffer(signal.input);
      try { rt.frame(signal.deltaSeconds, { frameTimeMs: signal.frameTimeMs }); }
      catch (error) { if (!stopped) rt.reportError(error); }
      if (!stopped && rt.copySnapshot(snapBuf)) {
        lastWorkerTickIndex = applySnapshotTick(lastWorkerTickIndex, snapBuf);
        handle.pushSnapshot(snapBuf);
        deliverRealized();
      }
      if (!stopped) tickWaiters.completed(rt.frameId);
      sampleFrameStats();
    },
  };
  frames.attach(frameTarget);
  handle.attachGameFrames(frames);

  schedulePreviewFixtureThrow({ options, runtime: () => runtime, worker: () => worker, workerDiagnostics });

  const diagnosticSessionId = `play:${options.sessionGeneration ?? 0}:${performance.now()}`;
  performanceDiagnostics = new SessionDiagnostics({
    mode: options.mode ?? "play",
    identity: () => {
      const build = getBuildIdentity();
      const render = handle.scalabilityStatus()?.effective?.render ?? options.consoleRenderSettings ?? options.renderSettings;
      const frameCap = handle.scheduler.gateState().frameCap;
      return { sessionId: diagnosticSessionId, mode: options.mode ?? "play", sourceSha: build?.sourceSha ?? null,
        buildId: build ? `${build.packageVersion}:${build.runNumber}.${build.runAttempt}` : null,
        sceneId: sceneLoads.currentSceneGuid() ?? options.sceneAssetGuid ?? "play-scene",
        runtimeHost: runtimeMode, quality: JSON.stringify(render ?? {}), frameCap: Number.isFinite(frameCap) ? frameCap : null,
        frameIntervalMs: handle.scheduler.gameFrameIntervalMs() || null,
        enabledDiagnostics: ["performance"], gpuTiming: "unavailable" };
    },
    observeFrames: (listener) => handle.observePerformance(listener),
    observeGpuTiming: (listener, onError) => handle.observeGpuTiming(listener, onError),
    sampleMemory: () => ({ textureBytes: handle.resourceCache.accountedBytes(), geometryBytes: handle.accountedGeometryBytes() }),
    observeLongTasks: observeBrowserLongTasks,
    runtimeOperation: (request) => diagnosticClient.request(request),
    captureFrame: async (signal) => {
      const cancel = () => handle.cancelFrameCapture("Frame capture was cancelled.");
      signal.addEventListener("abort", cancel, { once: true });
      try {
        // A paused report is render-only only after the requested game-clock
        // boundary has completed; a legacy caller-paused view is insufficient.
        let pending: typeof pendingPauseBoundary;
        do {
          pending = pendingPauseBoundary;
          if (pending) {
            const result = await pending;
            if (!result.success) throw new Error(result.reason ?? "Game pause did not reach its completed boundary.");
          }
          signal.throwIfAborted();
        } while (pending !== pendingPauseBoundary);
        return await handle.captureFrame();
      }
      finally { signal.removeEventListener("abort", cancel); }
    },
    onProfile: (profile) => options.onProfile?.(profile),
  });
  return {
    canvas,
    handle,
    runtime,
    worker,
    runtimeMode,
    diagnostics: performanceDiagnostics,
    setPaused: (paused: boolean) => {
      void setPauseReason("user", paused).catch(reportPauseError);
    },
    setPauseReason,
    setInputMode: async (mode) => {
      const transition = ++inputTransition;
      const previous = gameInputMode;
      inputTransitionPending = true;
      gameInputMode = mode;
      input.neutralize();
      suppressGameInput();
      let reset = false;
      try {
        const result = await boundaryClient.request({ kind: "resetInput" });
        if (!result.success) throw new Error(result.reason ?? "Game input could not be reset");
        reset = true;
      } finally {
        if (transition === inputTransition && !stopped) {
          // A failed reset keeps the previous mode instead of half-applying the new one.
          if (!reset) gameInputMode = previous;
          inputTransitionPending = false;
          suppressGameInput();
          if (reset) handle.setSimulationEditMode(mode === "edit");
        }
      }
    },
    observeGraphDebug: (target, instanceId) => {
      if (!stopped) applyPlayGraphDebugObserve({ worker, runtime }, target, instanceId);
    },
    setBreakpoints: (breakpoints) => {
      if (!stopped) applyPlayBreakpoints({ worker, runtime }, breakpoints);
    },
    setGlobalParameterCatalog: (catalog) => {
      if (!stopped) applyPlayGlobalParameterCatalog({ worker, runtime }, catalog);
    },
    requestPausedRedraw: () => handle.requestPausedRedraw(),
    lastMoveX: () => {
      if (runtime) {
        return runtime.getResolvedInput().axes2D.Move?.x ?? lastObservedMoveX;
      }
      return lastObservedMoveX;
    },
    lastActorPositions: () => handle.lastActorPositions(),
    lastTickIndex: () => runtime?.getWorld().clock.tickIndex ?? lastWorkerTickIndex,
    snapshotMismatches: () => snapshotMismatches,
    allocationReports: () => allocationReports,
    setFrameCap: (fps: number) => {
      handle.scheduler.setFrameCap(fps);
    },
    spawnedActorGuids: () => spawnedActorGuids,
    executeConsoleCommand: (line) => {
      if (captureRequested) return Promise.resolve({ success: false, output: "Simulation is resolving its final scene; choose Retry or Discard." });
      if (stopped)
        return Promise.resolve({
          success: false,
          output: "Play session stopped",
        });
      if (runtime) {
        return runtime.executeConsoleCommandAsync(line);
      }
      if (worker) {
        return new Promise((resolve) => {
          consoleWaiters.push(resolve);
          worker.postControl({ type: "console", line });
        });
      }
      return Promise.resolve({
        success: false,
        output: "runtime unavailable",
      });
    },
    inspectWorld: () => {
      if (runtime) {
        return Promise.resolve(runtime.inspectWorld());
      }
      if (worker) {
        return new Promise((resolve) => {
          inspectWaiters.push(resolve);
          worker.postControl({ type: "inspect" });
        });
      }
      return Promise.resolve({ tickIndex: 0, nodes: [] });
    },
    requestRuntimeInspection: (action, options) => inspectorClient.request(action, options),
    captureSimulationScene,
    step: () => {
      if (captureRequested) return;
      applyPlaySessionStep({ worker, runtime });
    },
    stepPaused: () => captureRequested
      ? Promise.reject(new Error("The Simulation is stopping."))
      : synchronizePauseBoundary({ kind: "step" }),
    afterNextTick: () => tickWaiters.wait(),
    lastTrace: () => recordedTrace ?? withFrameInterval(runtime?.stopTrace() ?? null),
    accountedBytes: () => handle.resourceCache.accountedBytes(),
    liveObjectCounts: () => handle.liveObjectCounts(),
    whenModelsReady: async () => { await sourceTracker.sessionSourcesReady; await handle.whenEditorModelsReady(); },
    modelLoadCount: () => handle.modelLoadCount(),
    drawCalls: () => handle.drawCalls(),
    bridgeMessagesPerSec: () => bridgeRate.perSecond(),
    gameThread: () => ({ collections: pageCollections && { page: pageCollections.read(), worker: workerCollections }, stats: hudStats ?? null, pace: frames?.pace ?? { ticks: 0, busyTicks: 0, answerMs: 0 }, unanswered: unansweredFrames }),
    stop: () => {
      if (stopped && stopResult) return stopResult;
      void performanceDiagnostics?.dispose().finally(() => diagnosticClient.dispose());
      resetBoot();
      pauseGate?.reset();
      sceneLoads.dispose();
      stopped = true;
      accountPageAllocations(false);
      countPageCollections(false);
      boundaryClient.dispose();
      inspectorClient.dispose();
      captureAbort?.abort();
      captureClient.dispose();
      materialEditHost.dispose();
      releaseConsoleCapture();
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onRejection);
      for (const resolve of consoleWaiters.splice(0))
        resolve({ success: false, output: "Play session stopped" });
      for (const resolve of inspectWaiters.splice(0))
        resolve({ tickIndex: 0, nodes: [] });
      tickWaiters.dispose();
      handle.attachGameFrames(null);
      frames?.attach(null);
      releaseAudioUnlock();
      input.dispose();
      if (runtime) {
        runtime.stop();
        sessionDiagnostics = runtime.getDiagnostics().entries();
        droppedDiagnostics = runtime.getDiagnostics().droppedCount();
      } else {
        sessionDiagnostics = workerDiagnostics.entries();
        droppedDiagnostics = workerDiagnostics.droppedCount();
      }
      sessionDiagnostics.push(...hostDiagnostics.entries());
      droppedDiagnostics += hostDiagnostics.droppedCount();
      // Settles once the stopped session can no longer write saves.
      let workerStopped: Promise<void> = Promise.resolve();
      if (worker) {
        // End Play and On Game End run in the worker's stop phase and may write
        // saves: keep the worker and its save server until it reports stopped.
        const stopping = worker;
        stopping.postControl({ type: "stop" });
        workerStopped = new Promise<void>((resolve) => {
          const timeout = setTimeout(() => finishWorkerStop?.(), WORKER_STOP_TIMEOUT_MS);
          finishWorkerStop = () => {
            finishWorkerStop = null;
            clearTimeout(timeout);
            saveServer.dispose();
            stopping.terminate();
            markPlayStopPhase("workerStoppedMs");
            markSessionTrail(`${options.mode ?? "play"}: game worker stopped`);
            resolve();
          };
        });
      } else {
        saveServer.dispose();
        workerStopped = runtime?.savesSettled() ?? workerStopped;
      }
      void workerStopped.then(() => simulationSaveStorage?.dispose());
      sourceTracker.dispose();
      const liveAfter = handle.liveObjectCounts();
      // The leak check runs once release confirms, when these Scenes are disposed. One that is not still owns what it holds.
      const playScenes = new Set(handle.ownedScenes());
      // The Engine's next world view (an editor view Play released, rebuilding, or the next Play) takes over the
      // textures it shares with this one; what no view claims is flushed after the claim window.
      if (options.mode !== "simulate") handle.handOverTextures();
      if (options.mode !== "simulate" && options.retainTexturesForNextPlay) handle.retainTexturesForNextPlay?.();
      handle.dispose();
      sourceTracker.releaseSessionSources();
      sourceTracker.releaseInitialSources();
      // Shared-Engine teardown defers Scene/library release until actual
      // native release confirms; measure the texture cache only then. A
      // rejected release quarantines the owners — retained textures are not a
      // leak, and the render layer already warns. The next session also waits
      // for the stopped worker, so its End Play saves cannot land in it.
      const viewReleased = handle.whenReleased().then(
        () => { markPlayStopPhase("viewReleasedMs"); return true; },
        () => false,
      );
      const released = Promise.all([viewReleased.then((confirmed) => !confirmed), workerStopped])
        .then(([quarantined]) => {
          markSessionTrail(`${options.mode ?? "play"}: view ${quarantined ? "did not confirm release" : "released"}`);
          const textureCountAfter =
            sharedEngine.getLoadedTexturesCache().length;
          const retained = texturesRetainedAfterPlay(sharedEngine, texturesBefore, playScenes);
          const textureLeak = retained.length > 0;
          const textureLeakDetail = textureLeak ? describeRetainedTextures(sharedEngine, retained) : undefined;
          if (textureLeak && !quarantined) {
            console.error(
              `[play] ${retained.length} texture(s) created during Play outlived it (cache ${textureCountBefore} → ${textureCountAfter}): ${textureLeakDetail}`,
            );
          }
          return { textureCountAfter, textureLeak, quarantined, textureLeakDetail };
        });
      stopResult = {
        diagnostics: sessionDiagnostics,
        droppedDiagnostics,
        lateDiagnostics: workerStopped.then(() => lateDiagnostics ? {
          diagnostics: [...workerDiagnostics.entries(), ...hostDiagnostics.entries()],
          droppedDiagnostics: workerDiagnostics.droppedCount() + hostDiagnostics.droppedCount(),
        } : null),
        textureCountBefore,
        released,
        viewReleased,
        runtimeMode,
        liveObjectCounts: liveAfter,
        // In process, `runtime.stop()` above finalized a running recording already; a worker sends it before it stops.
        lastTrace: workerStopped.then(() => recordedTrace ?? withFrameInterval(runtime?.stopTrace() ?? null)),
      };
      return stopResult;
    },
  };
}

/** Build the session's view; when that fails, `release` ends what the session started before it (its worker). */
function createSessionEngine<T>(create: () => T, release: () => void): T {
  try {
    return create();
  } catch (error) {
    release();
    throw error;
  }
}
