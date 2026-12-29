import { browserDeviceFacts, classIdForAssetPath, isClassAssetType, createSaveStorageServer, newGuid, newSessionSeed, resolvePlayFrameCap, risingProgress, sourceFilesProgress, sourcePreparationProgress, text2DLayoutTexts } from "@haptic/core";
import { createSaveGameStorage } from "@haptic/vfs/save-game-storage";
import type { ScalabilityAcknowledgement, RenderProjectSettings, RenderSettings, RuntimeAssetLoadState } from "@haptic/core";
import { buildMaterialParameterCatalog } from "@haptic/shader-graph";
import { buildParticleParameterCatalog, cookComplexCollisionMesh, materialParameterTextureAssetGuids } from "@haptic/assets";
import { captureShadowDiagnostics, isRenderingContextLostError, lightsDebugText, measureText2DGlyphs, measureText2DLayoutFonts, setGlobalParameterCatalog, unlockAudioOnUserActivation } from "@haptic/render";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { applySnapshotTick, createSessionBoundaryClient, endGameWorker, HostFrameDriver, snapshotFloatCount, type HostFrameTarget, type SessionBoundaryRequest, type SessionBoundaryResult } from "@haptic/bridge";
import { createMessageRateMeter } from "@haptic/debugger";
import { encodeInputEvents } from "@haptic/input";
import { attachInputCapture } from "@haptic/input/dom";
import { parseAnimGraphDocument } from "@haptic/anim-graph";
import {
  parseBehaviourTreeDocument,
  parseBlackboardDocument,
} from "@haptic/behaviour-tree";
import {
  applyRuntimeSourceControl,
  createSceneSourceHost,
  createPlayBootCoordinator,
  createPlayPauseGate,
  createRuntimeFromLoad,
  captureConsoleLogs,
  diagnosticSourceKey,
  ReliantLoads,
  type RuntimeDriver,
} from "@haptic/runtime";
import {
  attachLifecyclePause,
  createGameEngine,
  installModelSources,
  createSceneLoadReadiness,
  createSceneStreamingReadiness,
  sceneLoadFailure,
  navDebugBlockersFromActors,
  postProcessDiagnosticMessage,
  publishGameSceneLoading,
  selectedAudioMixerVolumes,
  waitForGameLoadingPaint,
  type EngineHandle,
  type SceneLoadProgress,
} from "@haptic/render";
import { spawnableLightsOfLoad } from "@haptic/render/spawnable-lights";
import { lockedWorldScale, nativeSceneLayerScale, playFramebufferFollowsContainer, playFramebufferSize, type SerializedScene } from "@haptic/core";
import { gameSourceSubset, packedBootControls, packedContentFromGame, packedSourceControls, requiredGameAssets, runtimeAssetCatalogFromManifest, type GameSourceContent, type GameManifest, type PackedGameContent } from "@haptic/exporter";
import { pageFileUrl } from "./build-id";
import { createPlayerWorkerHost, playerHavokWasmUrl, type PlayerWorkerHost } from "./worker-host";
import { playerCanUseWorkerDecoders, playerDecoderPaths } from "./decoder-paths";
import { manifestConsoleCommands } from "./console-catalog";
import {
  createGameAudioSourceLoader,
  createGameAudioStreamUrlResolver,
  type LoadedGame,
} from "./artifact";
import {
  applyPlayerActiveScene,
  applyPlayerEngineCommand,
} from "./engine-commands";
import { mountPlayerPrintOverlay } from "./print-overlay";
import {
  applyPlayerFpsSample,
  applyWorkerPlayerStats,
  type PlayerHudStats,
} from "./hud";
import {
  loopGuardLoadFields,
  shouldHaltPlayerOnDiagnostic,
} from "./debug-load";
import { packedFontCssStacks } from "./fonts";
import { createPlayerConsoleHost } from "./console-host";
import { createPlayerPauseState } from "./console-pause";
import type { DebugInspectSnapshot } from "@haptic/object-model";
import type { PlayerPreviewDiagnosticPorts } from "./player-diagnostic-types";
import { playerContainer } from "./layout";
import { showPlayerFatalError, webglRendererOf, type PlayerFailure } from "./fatal-error";
import type { StartupRestart } from "./startup-restart";

export type PlayerDiagnostic = {
  message: string;
  severity: string;
  code?: string;
  assetGuid?: string;
  graphId?: string;
  nodeId?: string;
  btNodeId?: string;
  bodyLine?: number;
  bodyColumn?: number;
  stack?: string;
  /** How often it was reported; absent once. */
  count?: number;
};

/**
 * Diagnostics kept for `stop()` and handed to every `onDiagnostic` call. A
 * repeat of one (`diagnosticSourceKey`, as in Play's Session Report) counts on
 * its entry. Past the cap the oldest entries after the first
 * `PINNED_DIAGNOSTICS` are dropped, so the list posted per diagnostic stays
 * bounded. `onDiagnostic` still runs once per diagnostic.
 */
const MAX_RETAINED_DIAGNOSTICS = 1000;
const PINNED_DIAGNOSTICS = 100;
/** The most often an unanswered frame signal is logged, as in Play. */
const FRAME_STALL_LOG_INTERVAL_MS = 10_000;

export type PlayerStopResult = { diagnostics: PlayerDiagnostic[]; ended: Promise<void> };

export type PlayerBootHandle = {
  previewDiagnostics?: PlayerPreviewDiagnosticPorts;
  ticks: () => number;
  rendering: () => ReturnType<EngineHandle["renderDiagnostics"]> | null;
  scalability: () => ScalabilityAcknowledgement | undefined;
  shadowDiagnostics: () => ReturnType<typeof captureShadowDiagnostics> | null;
  visuals: () => ReturnType<EngineHandle["playVisualStates"]>;
  meshMaterialNames: () => string[];
  text2dLayouts: () => ReturnType<EngineHandle["playText2DLayouts"]>;
  /** Active owned post-process/effect passes, or null once halted. */
  postProcessPassCount: () => number | null;
  /** Prepared FrameGraph task names, or null once halted. */
  renderTasks: () => string[] | null;
  /** Applies project render settings to the running scene (test hooks). */
  setRenderSettings: (settings: RenderSettings) => void;
  executeConsoleCommand: (
    line: string,
  ) => Promise<{ success: boolean; output: string }>;
  inspectWorld: () => Promise<DebugInspectSnapshot>;
  /**
   * Stops the game as editor Play's Stop does: the view goes at once, and Event On End runs. `ended` settles once the
   * game has ended and can write no more saves; `diagnostics` is live until then.
   */
  stop: () => PlayerStopResult;
};

/**
 * Browser qualification surface installed only in test-mode player builds.
 * `tickIndex` matches the editor Play hook, so sustained-window samplers read
 * a tick rate from either host.
 */
export type PlayerTestHandle = Pick<PlayerBootHandle,
  "visuals" | "meshMaterialNames" | "text2dLayouts" | "rendering" | "shadowDiagnostics" |
  "postProcessPassCount" | "renderTasks" | "setRenderSettings" | "executeConsoleCommand" | "scalability" | "stop"
> & { tickIndex: () => number };

export type PlayerBootOptions = {
  /** Only the editor-hosted Preview path grants the lazy diagnostic transport. */
  previewDiagnostics?: boolean;
  canvas: HTMLCanvasElement;
  game: LoadedGame;
  /** Preview iframes borrow the editor host's application-private storage. */
  saveStorage?: import("@haptic/core").SaveGameStorage;
  /** Preview host's trace budget; omitted by standalone games. */
  traceByteBudget?: number;
  sharedEngine?: AbstractEngine;
  content?: PackedGameContent;
  /**
   * The game worker the launch started before its download (`prewarmPlayerWorker`). The boot adopts
   * and then owns it, or terminates it and starts its own when it has failed.
   */
  worker?: PlayerWorkerHost;
  /**
   * Runs after every player resource has attempted cleanup, including startup
   * rollback. `viewReleased` is present once a view was created: a shared-Engine
   * view releases its Scene only after native work settles, so the shared
   * Engine must stay alive until that promise settles. `gameEnded` is present
   * when the game is still ending (`PlayerBootHandle.stop`): `saveStorage` must
   * answer until it settles.
   */
  onStopped?: (viewReleased?: Promise<void>, gameEnded?: Promise<void>) => void;
  onRenderOutputChanged?: (settings: RenderSettings) => void;
  onStats?: (stats: PlayerHudStats) => void;
  /** Whether the host's Stats show more than the frame rate; memory, object counts and render timings are read only then. */
  statsDetailed?: () => boolean;
  /** Set by a standalone game's page alone: a hosted Preview Build and the editor never load anything again. */
  startupRestart?: StartupRestart;
  onDiagnostic?: (diagnostics: readonly PlayerDiagnostic[]) => void;
  onConsoleEvent?: (
    command: { type: string } & Record<string, unknown>,
  ) => void;
};

export function startPlayer(options: PlayerBootOptions): PlayerBootHandle {
  const cleanups = new Set<() => void>();
  const own = (dispose: () => void) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      cleanups.delete(release);
      dispose();
    };
    cleanups.add(release);
    return release;
  };
  const releaseAll = () => {
    const errors: unknown[] = [];
    for (const release of [...cleanups].reverse()) {
      try { release(); } catch (error) { errors.push(error); }
    }
    return errors;
  };
  // First acquired, last released: the backend owner must outlive every view,
  // including a shared-Engine view's deferred Scene release.
  let viewReleased: Promise<void> | undefined;
  let gameEnded: Promise<void> | undefined;
  own(() => options.onStopped?.(viewReleased, gameEnded));
  try {
    return initializePlayer(options, own, releaseAll, (released) => { viewReleased = released; }, (ended) => { gameEnded = ended; });
  } catch (error) {
    const errors = releaseAll();
    if (errors.length) throw new AggregateError([error, ...errors], "Player startup and cleanup failed.", { cause: error });
    throw error;
  }
}

function initializePlayer(
  options: PlayerBootOptions,
  own: (cleanup: () => void) => () => void,
  releaseAll: () => unknown[],
  onViewReleased: (released: Promise<void>) => void,
  onGameEnding: (ended: Promise<void>) => void,
): PlayerBootHandle {
  const { canvas, game } = options;
  own(() => game.dispose?.());
  const manifest: GameManifest = game.manifest;
  const classAssetGuids = new Set(manifest.assets.flatMap((entry) => isClassAssetType(entry.type) ? [entry.guid] : []));
  /**
   * The light parts a load's Classes may spawn, and the generic kinds when it may spawn a Class it does not hold (a
   * Load on Demand one), as editor Play prepares them: `assets` are the load's catalog entries.
   */
  const spawnableLightsOf = (scripts: GameSourceContent["scripts"], assets: Iterable<{ guid: string; dependencies?: readonly string[] }>) =>
    spawnableLightsOfLoad({ scripts, assets, isClass: (guid) => classAssetGuids.has(guid) });
  const startup = manifest.startupSceneGuid;
  // The startup sources: the entry Scene's closure and the startup-required systems, as the artifact loads them.
  const startupAssets = requiredGameAssets(manifest, [startup, ...manifest.assets.flatMap((entry) => entry.startupRequired ? [entry.guid] : [])]);
  const scene: SerializedScene | undefined = game.scenes.get(startup);
  if (!scene) {
    throw new Error("Set Startup Scene in Project Settings.");
  }
  const content = options.content ?? packedContentFromGame(game);
  const diagnostics: PlayerDiagnostic[] = [];
  const diagnosticsBySource = new Map<string, PlayerDiagnostic>();
  const diagnosticKey = (diagnostic: PlayerDiagnostic) => diagnosticSourceKey({ ...diagnostic, code: diagnostic.code ?? "" });
  const recordDiagnostic = (diagnostic: PlayerDiagnostic): void => {
    const key = diagnosticKey(diagnostic);
    const existing = diagnosticsBySource.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + 1;
      return;
    }
    diagnosticsBySource.set(key, diagnostic);
    diagnostics.push(diagnostic);
    if (diagnostics.length > MAX_RETAINED_DIAGNOSTICS)
      for (const dropped of diagnostics.splice(PINNED_DIAGNOSTICS, 1)) diagnosticsBySource.delete(diagnosticKey(dropped));
  };
  const fontIds = new Set(manifest.assets.filter(entry => entry.type === "Font").map(entry => entry.guid));
  const fontFallbacks = new Map(manifest.assets.filter(entry => entry.type === "Font").map(entry => [entry.guid, entry.requiredDependencies?.filter(id => fontIds.has(id)) ?? []]));
  const fontPixelSizes = new Map(manifest.assets.flatMap(entry => entry.type === "Font" && (entry.pixelSize ?? 0) > 0 ? [[entry.guid, entry.pixelSize!] as const] : []));
  const fontCss = packedFontCssStacks(game.fontFamilies, manifest.globalFallback, manifest.defaultFontGuid, fontFallbacks, fontPixelSizes);

  let worker: PlayerWorkerHost | null = null;
  let runtime: RuntimeDriver | null = null;
  let diagnosticListeners: Set<(command: { type: string } & Record<string, unknown>) => void> | undefined;
  const diagnosticSessionId = options.previewDiagnostics ? newGuid() : "";
  let input: ReturnType<typeof attachInputCapture> | null = null;
  const resourceFailures = new Set<string>();
  const clearResourceFailures = (ids: Iterable<string>) => { for (const id of ids) resourceFailures.delete(id); };
  const consoleHost = createPlayerConsoleHost({
    execute: () =>
      runtime ? (line) => runtime!.executeConsoleCommandAsync(line) : undefined,
    inspect: () => (runtime ? () => runtime!.inspectWorld() : undefined),
    post: (command) => worker?.postControl(command),
  });

  own(() => consoleHost.dispose());
  const publishScalabilityStatus = (acknowledgement: ScalabilityAcknowledgement) => {
    if (worker) worker.postControl({ type: "scalabilityStatus", acknowledgement });
    else runtime?.applyScalabilityStatus(acknowledgement);
  };
  let runtimeOutput = manifest.render;
  const sessionFrameCap = resolvePlayFrameCap(manifest.playFrameCap);
  /** Set once the view exists: a runtime output change that extends the framebuffer resizes it. */
  let outputChanged: (output: RenderProjectSettings) => void = () => {};
  /** Set once the runtime's pause paths exist (below). */
  let compileHoldChanged: (held: boolean) => void = () => {};
  /** The game asked for device motion, perhaps before input capture was attached. */
  let deviceMotionRequested = false;
  const handle: EngineHandle = createGameEngine(canvas, {
    sharedEngine: options.sharedEngine,
    playMode: true,
    onCompileHold: (held) => compileHoldChanged(held),
    frameCap: sessionFrameCap.frameCap,
    renderSettings: manifest.render,
    spritePayloads: content.spritePayloads,
    spriteAnimations: content.spriteAnimationPayloads,
    waterPayloads: content.waterPayloads,
    tilemapPayloads: content.tilemapPayloads,
    tilesetPayloads: content.tilesetPayloads,
    pixelsPerUnit: content.pixelsPerUnit,
    sortingLayers: content.sortingLayers,
    pixelPerfect: content.pixelPerfect,
    nearestTextures: content.nearestTextures,
    textureSamplers: content.textureSamplers,
    touchMinTargetPx: manifest.touchMinTargetPx ?? 44,
    prepareAudioAsset: game.acquireAssets ? async (guid, request) => {
      const source = await game.acquireAssets!([guid], request);
      const closure = requiredClosure([guid]);
      let releaseRender: (() => void) | undefined;
      try {
        request.signal.throwIfAborted();
        releaseRender = await handle.acquireSceneSources(renderSources(gameSourceSubset(game, source.assetGuids ?? closure)), { signal: request.signal });
        request.signal.throwIfAborted();
        // A held scope that covers these sources (their Scene's, another voice's) has them loaded and published, and
        // keeps them, so a sound costs the same in a large game. The voice holds its own: it may outlast that scope.
        if (!coveringSources([guid], undefined)) {
          clearResourceFailures(closure);
          await refreshSourceContent();
          request.signal.throwIfAborted();
        }
        publishAssetStates(closure);
        return holdSources([guid], () => {
          releaseRender?.();
          source.release();
          if (halted) return;
          if (!coveringSources([guid], undefined)) refreshSourceContent();
          publishAssetStates(closure);
        });
      } catch (error) { releaseRender?.(); source.release(); throw error; }
    } : undefined,
    textureBytes: game.textureBytes,
    areaEmissions: game.areaEmissions,
    texturePixelSizes: content.texturePixelSizes,
    fontFacetypeBytes: game.fontFacetypeBytes,
    fontMsdfJson: game.fontMsdfJson,
    fontMsdfPng: game.fontMsdfPng,
    fontFaceEntries: [...game.fontBytes].map(([guid, bytes]) => ({ guid, family: game.fontFamilies.get(guid) ?? guid, bytes: bytes.slice().buffer })),
    fontDefaultGuid: fontCss.fontDefaultGuid,
    fontCssStack: fontCss.fontCssStack,
    fontCssStackByGuid: fontCss.fontCssStackByGuid,
    fontPixelSize: fontCss.fontPixelSize,
    fontPixelSizeByGuid: fontCss.fontPixelSizeByGuid,
    modelSources: game.modelBytes,
    modelPayloads: game.modelPayloads,
    modelClipAnimationGuids: content.modelClipAnimationGuids,
    retargetAnimationLoads: content.retargetAnimationLoads,
    audioBytes: game.audioBytes,
    loadAudioSourceBytes: createGameAudioSourceLoader(game),
    resolveAudioStreamUrl: createGameAudioStreamUrlResolver(game),
    audioLibrary: content.audioLibrary,
    particleLibrary: content.particleLibrary,
    audioReverbBytes: content.audioReverbBytes,
    audioProjectSettings: {
      occlusionEnabled: manifest.occlusionEnabled !== false,
      reverbWetScale: manifest.reverbWetScale ?? 1,
      reverbDecayScale: manifest.reverbDecayScale ?? 1,
      reverbDampingScale: manifest.reverbDampingScale ?? 1,
    },
    materialDocuments: content.materialDocuments,
    materialFunctions: content.materialFunctions,
    // What the startup sources' Classes may spawn.
    spawnableLights: spawnableLightsOf(game.scripts, manifest.assets.filter((entry) => startupAssets.has(entry.guid))),
    renderTargets: content.renderTargets,
    renderTargetTextures: content.renderTargetTextures,
    postProcessStack: content.postProcessStack,
    environmentColor: scene.settings.environmentColor,
    viewportMode: scene.viewportMode,
    navBlockers: navDebugBlockersFromActors(scene.actors, "static"),
    ...playerDecoderPaths(),
    workerDecoders: playerCanUseWorkerDecoders(),
    onPostProcessDiagnostic: (diagnostic) => {
      const message = postProcessDiagnosticMessage(diagnostic, (guid) => manifest.assets.find((entry) => entry.guid === guid)?.name);
      options.onConsoleEvent?.({
        type: "log",
        message,
        severity: "warning",
      });
      recordDiagnostic({
        message,
        severity: "warning",
        assetGuid: diagnostic.materialGuid,
        nodeId: diagnostic.nodeId,
      });
      options.onDiagnostic?.(diagnostics);
    },
    assetName: (guid) => manifest.assets.find((entry) => entry.guid === guid)?.name,
    onAudioDiagnostic: (diagnostic) => {
      options.onConsoleEvent?.({
        type: "log",
        message: diagnostic.message,
        severity: "warning",
      });
      recordDiagnostic({
        message: diagnostic.message,
        severity: "warning",
        code: diagnostic.code,
        assetGuid: diagnostic.assetGuid,
      });
      options.onDiagnostic?.(diagnostics);
    },
    onParticleDiagnostic: (diagnostic) => {
      options.onConsoleEvent?.({
        type: "log",
        message: diagnostic.message,
        severity: diagnostic.severity ?? "warning",
      });
      // Debug-level notes reach the console only.
      if (diagnostic.severity === "verbose") return;
      recordDiagnostic({
        message: diagnostic.message,
        severity: "warning",
        code: diagnostic.code,
        assetGuid: diagnostic.assetGuid,
        // Particle Graph problems name the node to focus in the editor.
        nodeId: diagnostic.nodeId,
      });
      options.onDiagnostic?.(diagnostics);
    },
    onMaterialDiagnostic: (diagnostic, assetGuid) => {
      options.onConsoleEvent?.({
        type: "log",
        message: diagnostic.message,
        severity: diagnostic.severity ?? "error",
      });
      recordDiagnostic({
        message: diagnostic.message,
        severity: diagnostic.severity ?? "error",
        code: diagnostic.code,
        assetGuid,
        nodeId: diagnostic.nodeId,
      });
      options.onDiagnostic?.(diagnostics);
    },
    onDeviceMotionRequest: () => {
      deviceMotionRequested = true;
      input?.enableMotion();
    },
    onTouchAxis: (controlId, value) => {
      if (options.previewDiagnostics) input?.setTouchAxis(controlId, value);
      // Stamped with the frame it travels in.
      else input?.ring.push({ kind: "touchAxis", controlId, value, tick: frames.serial + 1 });
    },
    onSceneLayerScroll: (event) => {
      const control = { type: "sceneLayerScroll" as const, ...event };
      if (worker) worker.postControl(control);
      else runtime?.applySceneLayerScroll(event.layerId, event.actorId, event.componentId, event.deltaX, event.deltaY);
    },
    onSceneLayerControl: (event) => {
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
      ticks = tickIndex;
    },
    onRuntimeOutputChanged: (settings) => { runtimeOutput = settings; outputChanged(settings); options.onRenderOutputChanged?.(settings); },
  });
  own(() => { try { handle.dispose(); } finally { onViewReleased(handle.whenReleased()); } });
  handle.applySceneEnvironment(scene);
  const releaseConsoleCapture = captureConsoleLogs(
    console,
    (message, severity) => {
      if (runtime) runtime.reportLog(message, severity);
      else options.onConsoleEvent?.({ type: "log", message, severity });
    },
  );
  const onWindowError = (event: ErrorEvent) =>
    options.onConsoleEvent?.({
      type: "log",
      message: event.error?.stack ?? event.message,
      severity: "error",
    });
  const onRejection = (event: PromiseRejectionEvent) =>
    options.onConsoleEvent?.({
      type: "log",
      message:
        event.reason instanceof Error
          ? (event.reason.stack ?? event.reason.message)
          : String(event.reason),
      severity: "error",
    });
  window.addEventListener("error", onWindowError);
  window.addEventListener("unhandledrejection", onRejection);
  const releaseConsole = () => {
    releaseConsoleCapture();
    window.removeEventListener("error", onWindowError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
  own(releaseConsole);
  handle.scheduler.invalidate("play");
  // Under Stats, in the page's overlay column (`index.html`).
  const printHud = mountPlayerPrintOverlay(document.getElementById("player-overlays") ?? canvas.parentElement ?? canvas);
  own(() => printHud.dispose());
  const pixelMatched = content.pixelPerfect === true && content.nearestTextures === true;
  /**
   * Locks the framebuffer the output settings ask for (one that follows the root's box again whenever that changes),
   * or sizes the backing store to the CSS-sized canvas.
   */
  const syncFramebuffer = (output: RenderProjectSettings) => {
    const container = playerContainer(canvas.parentElement ?? canvas);
    const framebuffer = playFramebufferSize(output, null, container);
    if (framebuffer) handle.setSize(framebuffer.width, framebuffer.height,
      nativeSceneLayerScale(output, framebuffer, container), lockedWorldScale(output, null, container, pixelMatched));
    else if (canvas.clientWidth > 0 && canvas.clientHeight > 0) handle.resize();
  };
  syncFramebuffer(manifest.render);
  outputChanged = (output) => { if (playFramebufferFollowsContainer(output)) syncFramebuffer(output); };

  // Without a locked framebuffer the canvas is CSS-sized, so the backing store
  // has to follow the element or the first frames draw at the wrong size.
  const resizeObserver =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (!playFramebufferSize(runtimeOutput) || playFramebufferFollowsContainer(runtimeOutput)) syncFramebuffer(runtimeOutput);
        });
  own(() => resizeObserver?.disconnect());
  resizeObserver?.observe(canvas.parentElement ?? canvas);

  const scenes = [...game.scenes.entries()].map(([guid, authored]) => ({
    guid,
    scene: authored,
  }));
  const sceneLayers = [...game.sceneLayers.entries()].map(([guid, layer]) => ({
    guid,
    layer,
  }));
  // The game's Global Parameter defaults, which its Materials and Particle Graphs draw until set.
  setGlobalParameterCatalog(content.globalParameterCatalog);
  const loadControl = {
    sessionMode: options.previewDiagnostics ? "preview" as const : "play" as const,
    sessionGeneration: 0,
    ...sessionFrameCap,
    // The view's game-frame cadence paces the worker (`HostFrameDriver`); in-process ignores it.
    frameSource: "host" as const,
    garbageCollectionIntervalSeconds: manifest.garbageCollectionIntervalSeconds,
    physicsRate: manifest.physicsRate,
    maxPhysicsStepsPerFrame: manifest.maxPhysicsStepsPerFrame,
    traceByteBudget: options.traceByteBudget,
    renderSettings: manifest.render,
    project: manifest.project,
    // Exported games and Preview Build run outside the editor; release exports leave Development Only nodes out.
    environment: { ...browserDeviceFacts(navigator), inEditor: false, developmentBuild: manifest.bundleDebugger },
    // Each run draws different random numbers until a graph sets the global seed.
    seed: newSessionSeed(),
    thirdPartyNoticesUrl: pageFileUrl("legal/THIRD-PARTY-NOTICES.txt"),
    saveGame: manifest.saveGame,
    type: "load" as const,
    sceneAssetGuid: startup,
    scene,
    physicsWorld: manifest.physicsWorld,
    inputAssets: manifest.inputAssets,
    dataAssets: content.dataAssets,
    curveAssets: content.curveAssets,
    cameraShakeAssets: content.cameraShakeAssets,
    timelineClipAssets: content.timelineClipAssets,
    globalParameterCatalog: content.globalParameterCatalog,
    assetCatalog: runtimeAssetCatalogFromManifest(manifest.assets),
    focusNavigation: manifest.focusNavigation,
    sceneLayerPostProcessStack: manifest.sceneLayerPostProcessStack,
    pixelsPerUnit: content.pixelsPerUnit,
    ...(pixelMatched ? { pixelMatchedCameras: true } : {}),
    texturePixelSizes: Object.fromEntries(content.texturePixelSizes),
    // This page measures the layout fonts once its Font faces load, after the game starts (below): layers wait for them.
    text2dLayoutFontsPending: true,
    gravity: scene.settings.gravity,
    collisionPresets: manifest.collisionPresets,
    colorPalettes: manifest.colorPalettes,
    audioMixer: selectedAudioMixerVolumes(content.audioLibrary),
    havokWasmUrl: playerHavokWasmUrl(),
    gameInstanceClass: manifest.gameInstanceClass,
    scenes,
    // Runtime Class lookups use the class id only, as in Editor Play.
    classAssetGuids: Object.fromEntries(manifest.assets.flatMap(entry => {
      const classId = isClassAssetType(entry.type) ? entry.classId ?? (entry.assetPath ? classIdForAssetPath(entry.assetPath) : undefined) : undefined;
      return classId ? [[classId, entry.guid]] : [];
    })),
    consoleCommands: manifestConsoleCommands(manifest, game.scripts),
    ...(manifest.extensionLibraries?.length ? { extensionLibraries: manifest.extensionLibraries } : {}),
    ...(game.acquireScene ? { sceneCatalog: manifest.assets.filter(entry => entry.type === "Scene").map(entry => ({ guid: entry.guid, name: entry.name ?? entry.guid })) } : {}),
    sceneLayers,
    sceneNavmeshBytes: Object.fromEntries(content.navmeshByScene),
    ...(content.componentChunks.size > 0 ? { sceneComponentChunks: Object.fromEntries(content.componentChunks) } : {}),
    ...loopGuardLoadFields(manifest),
    // Export compiles with stripDevelopmentOnly exactly when bundleDebugger is false: trace and cursor debug lines go with it.
    traceDebugDraw: manifest.bundleDebugger,
    audioAssetGuids: manifest.assets.filter(entry => entry.type === "Audio").map(entry => entry.guid),
    materialParameterCatalog: buildMaterialParameterCatalog(content.materialDocuments, content.materialFunctions),
    particleParameterCatalog: buildParticleParameterCatalog(content.particleLibrary),
    materialTextureAssetGuids: materialParameterTextureAssetGuids(game.textureBytes, content.renderTargetTextures),
    renderTargets: Object.fromEntries(content.renderTargets),
    renderTargetTextures: Object.fromEntries(content.renderTargetTextures),
    animClipCatalog: content.animClipCatalog,
  };

  let ticks = 0;
  let lastWorkerTickIndex = 0;
  let halted = false;
  /** A deliberate Stop runs the game's end: its saves, logs and diagnostics still arrive. Never set by a failure. */
  let ending = false;
  /** Settles once the stopped game can write no more saves. */
  let gameEnded: Promise<void> = Promise.resolve();
  let finishWorkerStop: (() => void) | undefined;
  let lifecyclePaused = false;
  /** The game's frames, one per presented frame of the view's game-frame cadence, with the input captured since the last. */
  const frames = new HostFrameDriver({
    takeInput: (serial) => {
      if (!input) return null;
      input.pollGamepads();
      const drained = input.ring.drain();
      // Events captured from now on travel with the next frame: the input stamp is the frame serial.
      input.setTick(serial + 1);
      return drained.length > 0 ? encodeInputEvents(drained) : null;
    },
    onStall: (serial, waitedMs) => {
      // Logged as editor Play logs it, and no session problem: one slow frame must not open the report at Stop.
      const now = performance.now();
      if (now - frameStallLoggedAt < FRAME_STALL_LOG_INTERVAL_MS) return;
      frameStallLoggedAt = now;
      options.onConsoleEvent?.({ type: "log", severity: "warning",
        message: `The game did not answer frame ${serial} within ${Math.round(waitedMs)} ms; it went on with the next frame.` });
    },
  });
  /** When an unanswered frame was last logged: a worker stuck for seconds logs once, not every 250 ms. */
  let frameStallLoggedAt = Number.NEGATIVE_INFINITY;
  let acknowledgedPaused = false;
  let editorInputSuppressed = false;
  let inputTransition = 0;
  let inputTransitionPending = false;
  let lastBoundaryId = 0;
  let issuedBoundaries = 0;
  let pendingBoundary: Promise<void> = Promise.resolve();
  const boundaryClient = options.previewDiagnostics ? createSessionBoundaryClient(0, request => {
    if (halted) throw new Error("Preview has stopped.");
    if (worker) worker.postControl({ type: "sessionBoundary", ...request });
    else if (runtime) void runtime.requestSessionBoundary(request).then(result => boundaryClient?.receive(result));
    else throw new Error("Preview runtime is unavailable.");
  }, 3000) : undefined;
  own(() => boundaryClient?.dispose());
  const applyInputOwnership = () => {
    const suppressed = editorInputSuppressed || inputTransitionPending || lifecyclePaused || acknowledgedPaused;
    input?.setSuppressed(suppressed);
    handle.setGameInputEnabled(!suppressed);
  };
  const requestBoundary = (action: SessionBoundaryRequest["action"]): Promise<void> => {
    const issued = ++issuedBoundaries;
    const request = boundaryClient!.request(action).then(result => {
      if (!result.success) throw new Error(result.reason ?? "Preview runtime rejected the boundary.");
      if (halted || result.requestId <= lastBoundaryId) return;
      lastBoundaryId = result.requestId;
      // A `rendering` hold keeps the view drawing and the input flowing; the Engine pauses its own game time for it.
      acknowledgedPaused = result.pauseReasons.some((reason) => reason !== "rendering");
      handle.setGameTimePaused(acknowledgedPaused);
      handle.setPaused(false);
      if (!result.paused) frames.resetClock();
      applyInputOwnership();
    });
    pendingBoundary = request;
    // Capture awaits the rejecting promise; background event owners also report
    // failure without leaking an unhandled rejection. The runtime's state is then
    // unknown, so the latest failed boundary releases the view freeze and the
    // input hold it placed; explicit editor suppression still applies.
    void request.catch(error => {
      // Stop rejects every pending boundary; that is no failure to report.
      if (halted) return;
      if (issued === issuedBoundaries) {
        handle.setPaused(false);
        applyInputOwnership();
      }
      options.onConsoleEvent?.({ type: "log", severity: "error", message: String(error) });
    });
    return request;
  };
  const setEditorInputSuppressed = async (suppressed: boolean) => {
    if (!boundaryClient) throw new Error("Editor input control is available only in Preview.");
    const transition = ++inputTransition;
    editorInputSuppressed = suppressed;
    inputTransitionPending = true;
    applyInputOwnership();
    input?.neutralize();
    try {
      await requestBoundary({ kind: "resetInput" });
    } finally {
      // A failed reset still ends the transition; it must not hold input forever.
      if (transition === inputTransition && !halted) {
        inputTransitionPending = false;
        applyInputOwnership();
      }
    }
  };
  const pauseState = createPlayerPauseState();
  let detachLifecycle = () => {};
  let pauseGate: ReturnType<typeof createPlayPauseGate> | null = null;
  let resetBoot = () => {};
  let hudStats: PlayerHudStats | undefined;
  let snapBuf = new Float32Array(snapshotFloatCount(256));
  // In-process Scene markers wait for a complete Actor pose, as the worker
  // transport holds them; a missed copy defers readiness instead of losing it.
  const heldRealized: Array<{ type: string } & Record<string, unknown>> = [];
  own(() => { halted = true; handle.attachGameFrames(null); frames.attach(null); });
  own(() => resetBoot());
  own(() => pauseGate?.reset());
  own(() => detachLifecycle());

  const bridgeRate = createMessageRateMeter(() => performance.now());
  const emitHudStats = (next: PlayerHudStats) => {
    const statsDetailed = manifest.bundleDebugger && options.statsDetailed?.() === true;
    const lights = manifest.bundleDebugger && handle.lightsDebugEnabled();
    const occlusion = manifest.bundleDebugger ? handle.occlusionOverlay() : null;
    // Rendering diagnostics scan the Scene, and each read keeps frame-phase timing on.
    const rendering = statsDetailed || lights || occlusion ? handle.renderDiagnostics() : undefined;
    const counts = statsDetailed ? handle.liveObjectCounts() : undefined;
    hudStats = {
      ...next,
      draws: handle.drawCalls(),
      geometryBytes: handle.accountedGeometryBytes(),
      lightsDebugText: lights && rendering ? lightsDebugText(rendering) : null,
      occlusionOverlay: occlusion && {
        buffer: occlusion.buffer,
        text: rendering?.occlusion
          ? `occlusion culled ${rendering.occlusion.culled}/${rendering.occlusion.tested}, ${rendering.occlusion.occluders} occluders${rendering.occlusion.idle ? ", idle" : ""}`
          : "occlusion culling off",
      },
      ...(statsDetailed ? {
        memoryBytes: handle.resourceCache.accountedBytes(),
        meshCount: counts?.meshes,
        textureCount: counts?.textures,
        rendering,
        bridgeMessagesPerSec: bridgeRate.perSecond(),
      } : {}),
    };
    options.onStats?.(hudStats);
  };

  const haltPlayback = () => {
    if (!halted) stopPlayer(true);
  };
  // The newest error the worker reported, with its stack: a worker that then dies has nothing better to say.
  let lastWorkerError: { message: string; stack?: string } | undefined;
  /** Stops for good and shows why, over the stopped game; the screen reads the Engine before it goes. */
  const haltWithError = (failure: Omit<PlayerFailure, "manifest" | "webglRenderer" | "restarted">) => {
    try {
      showPlayerFatalError({ ...failure, manifest, actorName: (slotId) => handle.actorName(slotId), webglRenderer: webglRendererOf(handle.engine), restarted: options.startupRestart?.restarted });
      options.startupRestart?.end();
    } finally { haltPlayback(); }
  };
  /** Until the first Scene is ready, nothing has been played that starting again would lose. */
  let startupLoading = true;
  /**
   * The startup load lost the graphics context: the page loads again, once, instead of showing the error screen. No save
   * is cut short: Save Game refuses until the main Scene has loaded.
   */
  const restartStartup = (error: unknown): boolean => {
    const restart = options.startupRestart;
    if (!restart || restart.restarted || !startupLoading || !isRenderingContextLostError(error)) return false;
    try { haltPlayback(); } finally { restart.begin(); }
    return true;
  };

  // No loading popup: authored Scene Layers present loading through Game
  // Instance events. The root attributes expose the transaction to tests and
  // embedders; the world stays withheld by the load admission, not obstruction.
  const loadingRoot = document.getElementById("player-root") ?? document.body;
  const publishSceneLoading = (state: SceneLoadProgress | null) =>
    publishGameSceneLoading(loadingRoot, state);
  let hostSceneGuid: string | null = startup;
  let receivedActiveScene = false;
  const sceneReadiness = createSceneLoadReadiness({
    handle,
    loading: {
      acquire: () => () => {},
      progress: publishSceneLoading,
      paint: (signal) => waitForGameLoadingPaint(handle.engine, signal),
      layerPainted: ({ layerId, layerLoadId }) => {
        worker?.postControl({ type: "sceneLayerLoadingPainted", layerId, layerLoadId });
        runtime?.notifySceneLayerLoadingPainted(layerId, layerLoadId);
      },
      painted: ({ sceneAssetGuid, sceneLoadId }) => {
        worker?.postControl({ type: "sceneLoadingPainted", sceneAssetGuid, sceneLoadId });
        runtime?.notifySceneLoadingPainted(sceneAssetGuid, sceneLoadId);
      },
    },
    activate: ({ sceneAssetGuid }) => {
      if (!applyPlayerActiveScene(handle, game.scenes, { type: "activeScene", sceneAssetGuid }, hostSceneGuid, receivedActiveScene, content.audioReverbByScene)) {
        throw new Error("The requested scene is not available in this build.");
      }
      if (game.acquireScene && sceneAssetGuid !== startup) reliant.after(() => { if (!halted) { handle.releaseInitialSources(); game.releaseStartup?.(); refreshSourceContent(); publishAssetStates(); } });
      hostSceneGuid = sceneAssetGuid;
      receivedActiveScene = true;
    },
    onProgress: ({ sceneAssetGuid, sceneLoadId }, progress) => {
      worker?.postControl({ type: "sceneLoadProgress", sceneAssetGuid, sceneLoadId, progress });
      runtime?.notifySceneLoadProgress(sceneAssetGuid, sceneLoadId, progress);
    },
    onReady: ({ sceneAssetGuid, sceneLoadId }) => {
      if (startupLoading) {
        startupLoading = false;
        options.startupRestart?.end();
      }
      worker?.postControl({ type: "sceneModelsReady", sceneAssetGuid, sceneLoadId });
      runtime?.notifySceneModelsReady(sceneAssetGuid, sceneLoadId);
    },
    onLayerReady: ({ layerId, layerLoadId }) => {
      worker?.postControl({ type: "sceneLayerReady", layerId, layerLoadId });
      runtime?.notifySceneLayerReady(layerId, layerLoadId);
    },
    onFailed: (scene, error) => {
      if (restartStartup(error)) return;
      // Standalone hosts have no parent preview channel. Keep the underlying
      // exception visible as well as the structured lifecycle diagnostic.
      console.error("[player] Scene loading failed.", error);
      recordDiagnostic({ ...sceneLoadFailure(scene, error), severity: "error" });
      const sceneLoadPhase = loadingRoot.dataset.sceneLoadPhase;
      try { options.onDiagnostic?.(diagnostics); }
      finally { haltWithError({ kind: "sceneLoad", error, sceneGuid: scene.sceneAssetGuid, sceneLoadPhase }); }
    },
  });
  own(() => sceneReadiness.dispose());
  const streamReadiness = createSceneStreamingReadiness({
    handle,
    onProgress: ({ actorGuid, streamLoadId }, progress) => {
      worker?.postControl({ type: "sceneStreamProgress", actorGuid, streamLoadId, progress });
      runtime?.notifySceneStreamProgress(actorGuid, streamLoadId, progress);
    },
    onReady: ({ actorGuid, streamLoadId }) => {
      worker?.postControl({ type: "sceneStreamReady", actorGuid, streamLoadId });
      runtime?.notifySceneStreamReady(actorGuid, streamLoadId);
    },
    onFailed: ({ actorGuid, streamLoadId }, error) => {
      const message = error instanceof Error ? error.message : String(error);
      worker?.postControl({ type: "sceneStreamFailed", actorGuid, streamLoadId, message });
      runtime?.notifySceneStreamFailed(actorGuid, streamLoadId, message);
    },
  });
  own(() => streamReadiness.dispose());
  const saveStorage = options.saveStorage ?? createSaveGameStorage();
  const saveServer = createSaveStorageServer(saveStorage, (response) => worker?.postControl({ type: "saveStorageResponse", response }));
  // The ending game disposes it once its worker has written its last save.
  own(() => { if (!finishWorkerStop) saveServer.dispose(); });
  const syncMap = <K, V>(target: Map<K, V>, source: ReadonlyMap<K, V>) => {
    target.clear();
    for (const [key, value] of source) target.set(key, value);
  };
  let nextSourceRequest = 0;
  let publishedScripts: readonly import("@haptic/bridge").ScriptBundleEntry[] | null = [...game.scripts];
  let sourcePublication: Promise<void> = Promise.resolve();
  const pendingSourceRequests = new Map<number, { resolve: () => void; reject: (error: unknown) => void }>();
  own(() => { for (const request of pendingSourceRequests.values()) request.reject(new DOMException("Player stopped", "AbortError")); pendingSourceRequests.clear(); });
  // Acquiring an already loaded source, or releasing one that stays retained,
  // leaves every loaded source in place: skip the rebuild and the source union.
  let loadedSources: unknown[] | null = null;
  const loadedSourcesChanged = () => {
    const next: unknown[] = [...game.payloads, ...(game.decodedPayloads ?? []), ...(game.complexMeshes ?? [])].flat();
    next.push(...game.scripts);
    const changed = !loadedSources || next.length !== loadedSources.length || next.some((value, index) => value !== loadedSources![index]);
    loadedSources = next;
    return changed;
  };
  const refreshSourceContent = () => {
    if (!loadedSourcesChanged() && publishedScripts) return sourcePublication;
    const next = packedContentFromGame(game);
    // The player reads `content` for the whole session: its maps take the complete
    // surviving union, so releasing one instance cannot break another.
    for (const key of Object.keys(content) as Array<keyof PackedGameContent>) {
      const current = content[key];
      const replacement = next[key];
      if (current instanceof Map && replacement instanceof Map) syncMap(current as Map<unknown, unknown>, replacement);
      else if (Array.isArray(current) && Array.isArray(replacement)) current.splice(0, current.length, ...replacement as never[]);
    }
    for (const key of ["audio", "mixers", "channels", "attenuations"] as const) syncMap(content.audioLibrary[key] as Map<unknown, unknown>, next.audioLibrary[key]);
    content.audioLibrary.sourceRevisions = next.audioLibrary.sourceRevisions;
    content.navmeshBytes = next.navmeshBytes;
    content.audioReverbBytes = next.audioReverbBytes;
    syncMap(content.particleLibrary.emitters as Map<unknown, unknown>, next.particleLibrary.emitters);
    syncMap(content.particleLibrary.systems as Map<unknown, unknown>, next.particleLibrary.systems);
    for (const control of packedSourceControls(game, content)) {
      if (control.type === "loadScripts") {
        if (publishedScripts && control.scripts.length === publishedScripts.length && control.scripts.every((script, index) => script === publishedScripts![index])) continue;
        const scheduledScripts = [...control.scripts];
        publishedScripts = scheduledScripts;
        sourcePublication = sourcePublication.catch(() => {}).then(async () => {
          if (halted) throw new DOMException("Player stopped", "AbortError");
          if (worker) {
            const requestId = ++nextSourceRequest;
            await new Promise<void>((resolve, reject) => {
              pendingSourceRequests.set(requestId, { resolve, reject });
              try { worker!.postControl({ ...control, requestId }); }
              catch (error) { pendingSourceRequests.delete(requestId); reject(error); }
            });
          } else if (runtime) await applyRuntimeSourceControl(runtime, control);
        });
        // Acquisition paths await this same promise; eviction-only refreshes
        // still report an actionable failure without an unhandled rejection.
        void sourcePublication.catch(error => {
          if (publishedScripts === scheduledScripts) publishedScripts = null;
          if (!halted) options.onConsoleEvent?.({ type: "log", severity: "error", message: error instanceof Error ? error.message : String(error) });
        });
        continue;
      }
      if (worker) worker.postControl(control);
      else if (runtime) void applyRuntimeSourceControl(runtime, control).catch(error => runtime?.reportError(error));
    }
    return sourcePublication;
  };
  // Scene Layer text in the game lays out from the packed Fonts as this page draws them: each is measured once it has
  // loaded, at boot or with a later acquisition, sent to the game, and kept for every later source publication. A page
  // that measures none, or fails to, sends null and its layers lay text out with the bundled face.
  const measuredFonts = new Set<string>();
  const atlasOnlyFonts = new Set(manifest.assets.flatMap((entry) => entry.type === "Font" && !entry.path ? [entry.guid] : []));
  let layoutFontWork: Promise<void> | undefined;
  const measureLayoutFonts = () => {
    const first = !layoutFontWork;
    return layoutFontWork = (layoutFontWork ?? Promise.resolve()).then(async () => {
      const faces = [...game.fontBytes].filter(([guid]) => !measuredFonts.has(guid));
      // An atlas counts once the rest of its Font is here, which another acquisition may still be loading.
      const fontMsdfJson = new Map([...game.fontMsdfJson].filter(([guid]) => game.fontMsdfPng.has(guid) && (game.fontBytes.has(guid) || atlasOnlyFonts.has(guid))));
      const fresh = [...faces.map(([guid]) => guid), ...[...fontMsdfJson.keys()].map((guid) => `msdf:${guid}`)].filter((key) => !measuredFonts.has(key));
      if (halted || !(first || fresh.length)) return;
      for (const key of fresh) measuredFonts.add(key);
      const fonts = await measureText2DLayoutFonts(
        { ...fontCss, fontMsdfJson, fontMsdfPng: game.fontMsdfPng },
        faces.map(([guid, bytes]) => ({ guid, family: game.fontFamilies.get(guid) ?? guid, bytes: bytes.slice().buffer })),
        [...game.sceneLayers.values()].flatMap((layer) => text2DLayoutTexts(layer.actors)),
      ).catch((error: unknown) => {
        recordDiagnostic({ code: "player.text.layoutFonts", severity: "warning", message: error instanceof Error ? error.message : String(error) });
        return null;
      });
      if (halted) return;
      if (fonts) (game.text2dLayoutFonts ??= new Map()).set(`${measuredFonts.size}`, fonts);
      if (worker) worker.postControl({ type: "loadText2DLayoutFonts", fonts });
      else runtime?.addText2DLayoutFonts(fonts);
    });
  };
  const renderSources = (sources: GameSourceContent) => {
    const prepared = packedContentFromGame(sources);
    return {
      assets: {
        textureBytes: sources.textureBytes, areaEmissions: sources.areaEmissions,
        modelSources: installModelSources({ modelBytes: sources.modelBytes }), modelPayloads: sources.modelPayloads,
        modelClipAnimationGuids: prepared.modelClipAnimationGuids, retargetAnimationLoads: prepared.retargetAnimationLoads,
        spritePayloads: prepared.spritePayloads, spriteAnimations: prepared.spriteAnimationPayloads,
        tilemaps: prepared.tilemapPayloads, tilesets: prepared.tilesetPayloads, waters: prepared.waterPayloads,
        renderTargets: prepared.renderTargets, renderTargetTextures: prepared.renderTargetTextures,
        texturePixelSizes: prepared.texturePixelSizes, pixelsPerUnit: prepared.pixelsPerUnit,
        fontFacetypeBytes: sources.fontFacetypeBytes, fontMsdfJson: sources.fontMsdfJson, fontMsdfPng: sources.fontMsdfPng,
        // Every Font's, not only the loaded ones': the newest owner's default stack wins in the renderer's source union.
        ...fontCss,
      },
      materialDocuments: prepared.materialDocuments, materialFunctions: prepared.materialFunctions,
      audioLibrary: prepared.audioLibrary, particleLibrary: prepared.particleLibrary,
      fonts: [...sources.fontBytes].map(([guid, bytes]) => ({ guid, family: sources.fontFamilies.get(guid) ?? guid, bytes: bytes.slice().buffer })),
      spawnableLights: spawnableLightsOf(sources.scripts, sources.manifest.assets),
    };
  };
  /**
   * The prepared source scopes (command sources, preloads, Scenes, voices) a command source load may share, each by the
   * required closure of its roots. A scope's release waits for every load sharing it.
   */
  type HeldSources = { closure: ReadonlySet<string>; scripts: readonly unknown[]; references: number; release: () => void };
  const heldSources = new Set<HeldSources>();
  const requiredClosures = new Map<string, ReadonlySet<string>>();
  const requiredClosure = (ids: readonly string[]): ReadonlySet<string> => {
    const key = [...ids].sort().join("\0");
    let closure = requiredClosures.get(key);
    if (!closure) requiredClosures.set(key, closure = requiredGameAssets(manifest, ids));
    return closure;
  };
  const dropHeldSources = (held: HeldSources) => {
    if (--held.references > 0) return;
    heldSources.delete(held);
    held.release();
  };
  /** Holds a prepared scope for sharing; the returned release is its owner's. */
  const holdSources = (ids: readonly string[], release: () => void): () => void => {
    const held: HeldSources = { closure: requiredClosure(ids), scripts: [...game.scripts], references: 1, release };
    heldSources.add(held);
    let released = false;
    return () => { if (!released) { released = true; dropHeldSources(held); } };
  };
  const modelIds = new Set(manifest.assets.flatMap(entry => entry.type === "Model" ? [entry.guid] : []));
  /**
   * A held scope that loaded and prepared everything a command source load of `ids` would: the load's required
   * closure is within the scope's, so the artifact's preparation of it acquires a subset of the scope's. Not for a
   * load that asks for Font representations or names a Font itself, which select representations a scope may not
   * hold, nor for Models once the Classes have changed since the scope prepared (which Models cook Complex
   * Collision follows them), nor for an asset whose load failed since.
   */
  const coveringSources = (ids: readonly string[], fontModes: ReadonlyMap<string, unknown> | undefined): HeldSources | null => {
    if (fontModes?.size || ids.some(id => fontIds.has(id))) return null;
    const closure = requiredClosure(ids);
    for (const id of closure) if (resourceFailures.has(id)) return null;
    const models = [...closure].some(id => modelIds.has(id));
    for (const held of heldSources) {
      if (models && (held.scripts.length !== game.scripts.length || held.scripts.some((script, index) => script !== game.scripts[index]))) continue;
      let covered = true;
      for (const id of closure) if (!held.closure.has(id)) { covered = false; break; }
      if (covered) return held;
    }
    return null;
  };
  if (game.acquireAssets) handle.setCommandSourceLoader?.(async (ids, request) => {
    // Sources a held scope covers stay loaded, prepared and published while it is held: share it.
    const covering = coveringSources(ids, request.fontModes);
    if (covering) {
      request.signal.throwIfAborted();
      covering.references += 1;
      let released = false;
      return () => { if (!released) { released = true; dropHeldSources(covering); } };
    }
    const source = await game.acquireAssets!([...ids], { ...request, priority: "gameplay" });
    let releaseRender: (() => void) | undefined;
    try {
      request.signal.throwIfAborted();
      releaseRender = await handle.acquireSceneSources(renderSources(gameSourceSubset(game, source.assetGuids ?? requiredGameAssets(manifest, ids))), { prepare: true, signal: request.signal });
      request.signal.throwIfAborted();
      clearResourceFailures(requiredGameAssets(manifest, ids));
      await refreshSourceContent();
      await measureLayoutFonts();
      request.signal.throwIfAborted();
      publishAssetStates();
      return holdSources(ids, () => { releaseRender?.(); source.release(); if (!halted) { refreshSourceContent(); publishAssetStates(); } });
    } catch (error) { releaseRender?.(); source.release(); throw error; }
  });
  const systemAssets = game.systemAssetGuids ?? requiredGameAssets(manifest, manifest.assets.filter(entry => entry.startupRequired).map(entry => entry.guid));
  // Startup-required render sources outlive the startup Scene's initial
  // sources. A failed upload is retried by the next Scene acquire instead of
  // rejecting every later one; until then the initial sources still hold them.
  let systemSources: Promise<void> | undefined;
  const acquireSystemSources = () => systemSources ??= handle.acquireSceneSources(renderSources(gameSourceSubset(game, systemAssets)))
    .then(release => { if (halted) release(); else own(release); }, (error: unknown) => { systemSources = undefined; throw error; });
  if (game.acquireScene && systemAssets.size) void acquireSystemSources().catch(() => {});
  const acquireScene = game.acquireScene ? async (guid: string, request: { consumer: string; signal: AbortSignal; onProgress?: (progress: number) => void }) => {
    const report = risingProgress(progress => request.onProgress?.(progress));
    const source = await game.acquireScene!(guid, { consumer: request.consumer, signal: request.signal,
      onProgress: ({ completed, total }) => report(sourceFilesProgress(completed / total)) });
    let releaseRender: (() => void) | undefined;
    try {
      if (systemAssets.size) await acquireSystemSources();
      request.signal.throwIfAborted();
      releaseRender = await handle.acquireSceneSources(renderSources(gameSourceSubset(game, source.assetGuids ?? requiredGameAssets(manifest, [guid]))), { prepare: true, signal: request.signal,
        onProgress: progress => report(sourcePreparationProgress(progress)) });
      request.signal.throwIfAborted();
      clearResourceFailures(requiredGameAssets(manifest, [guid]));
      await refreshSourceContent();
      await measureLayoutFonts();
      request.signal.throwIfAborted();
      publishAssetStates();
      return { scene: source.scene, release: holdSources([guid], () => { releaseRender?.(); source.release(); if (!halted) { refreshSourceContent(); publishAssetStates(); } }) };
    } catch (error) { releaseRender?.(); source.release(); if (!halted) refreshSourceContent(); throw error; }
  } : undefined;
  const sceneSources = acquireScene ? createSceneSourceHost({ acquireScene, send: control => worker?.postControl(control) }) : undefined;
  own(() => sceneSources?.dispose());
  const preloads = new Map<string, { controller: AbortController; release?: () => void }>();
  const preparingPreloads = new Map<string, Set<string>>();
  /** A global Scene Layer's actor outlives the first Scene, whose sources its own load may still rely on. */
  const reliant = new ReliantLoads();
  const preloadResult = (result: { preloadId: string; success: boolean; error?: string; progress?: number }) => {
    if (worker) worker.postControl({ type: "assetPreloadResult", ...result });
    else runtime?.notifyAssetPreloadResult(result);
  };
  // The runtime merges published states, so each publish posts only the states
  // that changed since the last one its current receiver accepted (every Audio
  // voice publishes its own assets', every command load all of them).
  let publishedStates = new Map<string, RuntimeAssetLoadState>();
  let publishedTo: PlayerWorkerHost | RuntimeDriver | null = null;
  const catalogGuids = manifest.assets.map(entry => entry.guid);
  /** Of `changed`, the assets a load or release touched, else of the whole catalog. */
  const publishAssetStates = (changed: Iterable<string> = catalogGuids) => {
    const target = worker ?? runtime;
    if (!target) return;
    if (target !== publishedTo) { publishedTo = target; publishedStates = new Map(); changed = catalogGuids; }
    const preparing = new Set([...preparingPreloads.values()].flatMap(ids => [...ids]));
    // An asset a held scope has prepared stays ready while a preload prepares it again.
    if (preparing.size) for (const held of heldSources) for (const id of held.closure) preparing.delete(id);
    const states: Array<{ guid: string; state: RuntimeAssetLoadState }> = [];
    for (const guid of changed) {
      const state = preparing.has(guid) ? "loading" : resourceFailures.has(guid) ? "failed" : game.assets.getLoadState(guid);
      if (publishedStates.get(guid) !== state) states.push({ guid, state });
    }
    if (!states.length) return;
    if (worker) worker.postControl({ type: "assetLoadStates", states });
    else runtime?.setAssetLoadStates(states);
    for (const { guid, state } of states) publishedStates.set(guid, state);
  };
  if (game.onSourcesChanged) own(game.onSourcesChanged(() => { if (!halted) { refreshSourceContent(); publishAssetStates(); } }));
  const releasePreload = (id: string) => {
    const request = preloads.get(id);
    if (!request) return;
    preloads.delete(id);
    preparingPreloads.delete(id);
    request.controller.abort();
    request.release?.();
    if (!halted) { refreshSourceContent(); publishAssetStates(); }
    reliant.settle(id);
  };
  own(() => { for (const id of preloads.keys()) releasePreload(id); });
  const receivePreload = (command: { type: string } & Record<string, unknown>): boolean => {
    if (command.type === "assetPreloadRelease") { releasePreload(String(command.preloadId)); return true; }
    if (command.type !== "assetPreload") return false;
    const preloadId = String(command.preloadId);
    const ids = Array.isArray(command.assetGuids) ? command.assetGuids.filter((id): id is string => typeof id === "string") : [];
    const priority = command.priority === "gameplay" || command.priority === "background" ? command.priority : "preload";
    releasePreload(preloadId);
    const request: { controller: AbortController; release?: () => void } = { controller: new AbortController() };
    preloads.set(preloadId, request);
    if (ids.length && ids.every(id => publishedStates.get(id) === "ready")) reliant.begin(preloadId);
    preparingPreloads.set(preloadId, requiredGameAssets(manifest, ids));
    clearResourceFailures(ids);
    publishAssetStates();
    const report = risingProgress(progress => { if (preloads.get(preloadId) === request) preloadResult({ preloadId, success: true, progress }); });
    void (async () => {
      if (!game.acquireAssets) throw new Error("This player does not provide demand-driven asset loading.");
      const source = await game.acquireAssets(ids, { consumer: "the game's scripts", signal: request.controller.signal, priority,
        // Progress changes no published state: the preload's closure stays loading until it settles.
        onProgress: ({ completed, total }) => report(sourceFilesProgress(completed / total)),
      });
      let releaseRender: (() => void) | undefined;
      try {
        request.controller.signal.throwIfAborted();
        // A preload is a latent spawn's (Spawn Actor, a Class load): it resolves with the actor's variants compiled.
        releaseRender = await handle.acquireSceneSources(renderSources(gameSourceSubset(game, source.assetGuids ?? requiredGameAssets(manifest, ids))), { prepare: true, warm: true, signal: request.controller.signal, priority,
          onProgress: progress => report(sourcePreparationProgress(progress)) });
        request.controller.signal.throwIfAborted();
        request.release = () => { releaseRender?.(); source.release(); };
        clearResourceFailures(requiredGameAssets(manifest, ids));
        await refreshSourceContent();
        await measureLayoutFonts();
        request.controller.signal.throwIfAborted();
        // Prepared: a command source load may share it past this preload's release, which then refreshes the content.
        request.release = holdSources(ids, () => { releaseRender?.(); source.release(); if (!halted) { refreshSourceContent(); publishAssetStates(); } });
        preparingPreloads.delete(preloadId);
        publishAssetStates();
        preloadResult({ preloadId, success: true, progress: 1 });
        reliant.settle(preloadId);
      } catch (error) { releaseRender?.(); source.release(); throw error; }
    })().catch((error: unknown) => {
      if (preloads.get(preloadId) !== request) return;
      for (const id of ids) if (![...heldSources].some(held => held.closure.has(id))) resourceFailures.add(id);
      releasePreload(preloadId);
      preloadResult({ preloadId, success: false, error: error instanceof Error ? error.message : String(error) });
    });
    return true;
  };
  // Runtime fallback for a Complex Collision Model the content scan missed. The
  // answer is asynchronous, so it never re-enters the requesting physics tick.
  const answerComplexCollision = (guid: string) => queueMicrotask(() => void (async () => {
    if (halted) return;
    let mesh: import("@haptic/core").CollisionTriangleMesh | null = null;
    try {
      const source = game.modelBytes.get(guid);
      mesh = game.cookComplexCollision ? await game.cookComplexCollision(guid)
        : source ? cookComplexCollisionMesh(source instanceof Blob ? new Uint8Array(await source.arrayBuffer()) : source, game.modelPayloads.get(guid)) : null;
    } catch (error) {
      options.onConsoleEvent?.({ type: "log", severity: "warning", message: `Complex Collision for ${guid}: ${error instanceof Error ? error.message : String(error)}` });
    }
    if (halted) return;
    const control: import("@haptic/bridge").ControlMessage = mesh
      ? { type: "loadComplexCollision", meshes: [{ guid, positions: mesh.positions, indices: mesh.indices }] }
      : { type: "loadComplexCollision", meshes: [], unavailable: [guid] };
    if (worker) worker.postControl(control);
    else if (runtime) void applyRuntimeSourceControl(runtime, control).catch(error => runtime?.reportError(error));
  })());
  // Glyphs Scene Layer text met that the layout fonts lack: measured after the requesting tick, as this page draws them.
  const answerText2DGlyphs = (requests: import("@haptic/core").Text2DGlyphRequest[]) => void Promise.resolve().then(() => {
    if (halted) return;
    const table = measureText2DGlyphs(requests);
    if (!table) return;
    const control: import("@haptic/bridge").ControlMessage = { type: "loadText2DGlyphs", table };
    if (worker) worker.postControl(control);
    else if (runtime) void applyRuntimeSourceControl(runtime, control).catch(error => runtime?.reportError(error));
  });
  /** Records a diagnostic the game reported, and returns its stack. */
  const receiveDiagnostic = (command: Record<string, unknown>): string | undefined => {
    const stack = typeof command.stack === "string" ? command.stack : undefined;
    recordDiagnostic({
      message: String(command.message ?? ""),
      severity: String(command.severity ?? "error"),
      code: typeof command.code === "string" ? command.code : undefined,
      assetGuid: command.assetGuid as string | undefined,
      graphId: command.graphId as string | undefined,
      nodeId: command.nodeId as string | undefined,
      btNodeId: command.btNodeId as string | undefined,
      bodyLine:
        typeof command.bodyLine === "number" ? command.bodyLine : undefined,
      bodyColumn: typeof command.bodyColumn === "number" ? command.bodyColumn : undefined,
      stack,
    });
    return stack;
  };
  const onCommand = (command: { type: string } & Record<string, unknown>) => {
    if (diagnosticListeners) for (const listener of diagnosticListeners) listener(command);
    // As in Play, only the end of a stopped game still counts: its saves, what it logs and what it reports.
    if (halted) {
      if (command.type === "saveStorageRequest") saveServer.receive(command.request as import("@haptic/core").SaveStorageRequest);
      else if (command.type === "runtimeStopped") finishWorkerStop?.();
      else if (ending && command.type === "log") options.onConsoleEvent?.(command);
      else if (ending && command.type === "diagnostic") {
        receiveDiagnostic(command);
        options.onDiagnostic?.(diagnostics);
      }
      return;
    }
    if (command.type === "sessionBoundaryResult") { boundaryClient?.receive(command as SessionBoundaryResult & { type: string }); return; }
    if (command.type === "assetSourcesReady") {
      const requestId = Number(command.requestId);
      const request = pendingSourceRequests.get(requestId);
      if (request) { pendingSourceRequests.delete(requestId); if (command.success === true) request.resolve(); else request.reject(new Error(String(command.error ?? "Compiled Class source preparation failed."))); }
      return;
    }
    if (receivePreload(command)) return;
    if (sceneSources?.receive(command as never)) return;
    if (command.type === "saveStorageRequest") { saveServer.receive(command.request as import("@haptic/core").SaveStorageRequest); return; }
    bridgeRate.note();
    if (command.type === "requestComplexCollision") { answerComplexCollision(String(command.assetGuid)); return; }
    if (command.type === "requestText2DGlyphs") { answerText2DGlyphs(command.requests as import("@haptic/core").Text2DGlyphRequest[]); return; }
    if (command.type === "simulationBlocking") handle.setSceneStreamingPaused(command.blocking === true);
    if (command.type === "sessionPaused") {
      if (boundaryClient) {
        // The console already changed its runtime reason. Read the effective
        // boundary rather than converting a lifecycle hold into a user pause.
        handle.setPaused(true);
        input?.setSuppressed(true);
        void requestBoundary({ kind: "resetInput" });
      } else {
        const consolePaused = command.paused === true;
        const paused = pauseState.setConsolePaused(consolePaused);
        handle.setPaused(pauseState.viewPaused());
        // The game's own pause alone: the runtime holds a hidden page's under its own reason.
        pauseGate?.setPaused(consolePaused);
        worker?.postControl({ type: "setPaused", paused: consolePaused });
        // The pause reset the runtime's input: send the pads again, so a held stick moves the game at once.
        if (!paused) input?.resyncGamepads();
      }
    }
    consoleHost.receive(command);
    options.onConsoleEvent?.(command);
    if (command.type === "snapshotLayout" && runtime)
      snapBuf = new Float32Array(snapshotFloatCount(Number(command.capacity)));
    if (command.type === "snapshotLayout")
      handle.applyCommand(command as never);
    applyPlayerEngineCommand(handle, command);
    const realized = (command.type === "sceneRealized" || command.type === "sceneLayerRealized" || command.type === "sceneStreamRealized" ||
      command.type === "sceneBegan" || command.type === "sceneStreamBegan") && runtime;
    if (realized && !runtime!.copySnapshot(snapBuf)) heldRealized.push(command);
    else {
      if (realized) handle.pushSnapshot(snapBuf);
      sceneReadiness.receive(command);
      streamReadiness.receive(command);
    }
    if (command.type === "print") {
      printHud.applyPrint({
        message: command.message,
        key: command.key,
        duration: command.duration,
        color: command.color,
      });
    }
    if (command.type === "stats") {
      emitHudStats(
        applyWorkerPlayerStats(hudStats, {
          // A dropped snapshot must not leave the count behind the simulation.
          ticks: typeof command.tickIndex === "number" ? command.tickIndex : lastWorkerTickIndex,
          fps: Number(command.fps ?? 0),
          scriptMs: Number(command.scriptMs ?? 0),
          physicsMs: Number(command.physicsMs ?? 0),
          // The budget follows the interval the view paces game frames at; a self-clocked worker reports its own.
          frameIntervalMs: typeof command.frameIntervalMs === "number" ? command.frameIntervalMs : handle.scheduler.gameFrameIntervalMs(),
          ...(typeof command.framesPerSecond === "number" ? { framesPerSecond: command.framesPerSecond } : {}),
          ...(typeof command.physicsStepsPerSecond === "number" ? { physicsStepsPerSecond: command.physicsStepsPerSecond } : {}),
          ...(typeof command.physicsStepMs === "number" ? { physicsStepMs: command.physicsStepMs } : {}),
          publishMs: Number(command.publishMs ?? 0),
          ...(Array.isArray(command.phaseMs) ? { phaseMs: command.phaseMs.map(Number) } : {}),
          liveActors: Number(command.liveActors ?? 0),
          snapshotCapacity: Number(command.snapshotCapacity ?? 0),
          ...(typeof command.collectableObjects === "number" ? { collectableObjects: command.collectableObjects } : {}),
          ...(typeof command.garbageCollectionMs === "number" ? { garbageCollectionMs: command.garbageCollectionMs } : {}),
        }),
      );
    }
    if (command.type === "diagnostic") {
      const stack = receiveDiagnostic(command);
      if (String(command.severity ?? "error") === "error") lastWorkerError = { message: String(command.message ?? ""), stack };
      try { options.onDiagnostic?.(diagnostics); } finally {
        if (shouldHaltPlayerOnDiagnostic(command.code)) {
          const error = new Error(String(command.message ?? "The game script stopped."));
          error.stack = stack ?? error.stack;
          haltWithError({ kind: "script", error });
        }
      }
    }
  };

  let releaseWorker = () => {};
  try {
    let prewarmed = options.worker;
    // A prewarmed worker that failed before any handler was attached would hang the boot: start another.
    if (prewarmed?.failed()) { prewarmed.terminate(); prewarmed = undefined; }
    const ownedWorker = prewarmed ?? createPlayerWorkerHost();
    worker = ownedWorker;
    releaseWorker = own(() => { if (!finishWorkerStop) ownedWorker.terminate(); });
    worker.onError((error) => {
      if (halted) return;
      recordDiagnostic({ code: "player.worker.failed", severity: "error", message: error.message });
      try { options.onDiagnostic?.(diagnostics); }
      finally { haltWithError({ kind: "worker", error, workerReport: lastWorkerError }); }
    });
    worker.onCommand((cmd) => onCommand(cmd as never));
    worker.onSnapshot((buffer) => {
      if (halted) return;
      lastWorkerTickIndex = applySnapshotTick(
        lastWorkerTickIndex,
        buffer,
      );
      ticks = lastWorkerTickIndex;
      handle.pushSnapshot(buffer);
    });
    worker.onSnapshotNotify?.((frameId) => {
      if (halted) return;
      handle.notifySharedSnapshot?.(frameId);
    });
    worker.onFrameDone((serial, frameId) => {
      if (halted) return;
      handle.releaseSnapshotFrame(frameId);
      frames.frameDone(serial);
    });
    worker.postControl(loadControl);
    publishAssetStates();
    for (const control of packedBootControls(content, game.scripts)) {
      worker.postControl(control);
    }
  } catch (error) {
    worker = null;
    const failures: unknown[] = [error];
    try { releaseWorker(); } catch (cleanupError) { failures.push(cleanupError); }
    if (failures.length > 1)
      throw new AggregateError(failures, "Player worker startup and termination failed.", { cause: error });
    const inProcess = createRuntimeFromLoad(loadControl, (command) =>
      onCommand(command as never),
      saveStorage,
      acquireScene ? { acquireScene } : undefined,
    );
    runtime = inProcess;
    publishAssetStates();
    own(() => inProcess.stop());
    pauseGate = createPlayPauseGate({
      pause: () => inProcess.pause(),
      resume: () => inProcess.resume(),
    });
    const boot = createPlayBootCoordinator();
    resetBoot = () => boot.reset();
    if (game.scripts.length > 0) {
      boot.queueScripts(inProcess, game.scripts, []);
    }
    for (const entry of content.animGraphs) {
      const document = parseAnimGraphDocument(entry.document);
      if (document) inProcess.registerAnimGraph(entry.guid, document);
    }
    for (const entry of content.behaviourTrees) {
      const document = parseBehaviourTreeDocument(entry.document);
      if (document) inProcess.registerBehaviourTree(entry.guid, document);
    }
    for (const entry of content.blackboards) {
      const document = parseBlackboardDocument(entry.document);
      if (document) inProcess.registerBlackboard(entry.guid, document);
    }
    inProcess.registerWaterContent(content.waterPayloads);
    if (content.tilemapPayloads.size > 0 || content.tilesetPayloads.size > 0) {
      inProcess.registerTileContent({
        tilemaps: content.tilemapPayloads,
        tilesets: content.tilesetPayloads,
        pixelsPerUnit: content.pixelsPerUnit,
      });
    }
    if (
      content.spritePayloads.size > 0 ||
      content.spriteAnimationPayloads.size > 0
    ) {
      inProcess.registerSpriteContent({
        sprites: content.spritePayloads,
        spriteAnimations: content.spriteAnimationPayloads,
        pixelsPerUnit: content.pixelsPerUnit,
      });
    }
    if (content.modelPayloads.size > 0) {
      inProcess.registerModelContent({
        models: content.modelPayloads,
        complexMeshes: content.complexMeshes,
      });
    }
    if (content.navmeshBytes && content.navmeshBytes.byteLength > 0) {
      boot.queueNavMesh(inProcess, content.navmeshBytes);
    }
    void pauseGate
      .beginPlay((onStarted) => boot.play(inProcess, onStarted))
      .catch((error: unknown) => {
        if (!halted) inProcess.reportError(error);
      });
  }
  // The load is marked `text2dLayoutFontsPending`, so no layer is ready before the first measure arrives.
  void measureLayoutFonts();
  // The view size too: two-finger drags, cursor projection and Scene Layers measure against it.
  handle.publishSceneLayerSize();
  const initialScalability = handle.scalabilityStatus?.();
  if (initialScalability) publishScalabilityStatus(initialScalability);

  if (halted) return playerHandle();
  input = attachInputCapture(canvas, {
    skipPointerAndKeyboard: () => handle.isFreeCamEnabled(),
    // The engine's canvas listeners, added by createGameEngine above, settle UI ownership first.
    ownsPointer: (pointerId) => handle.ownsGamePointer(pointerId),
    locksMouse: () => handle.locksMouse(),
  });
  if (deviceMotionRequested) input.enableMotion();
  if (options.previewDiagnostics) applyInputOwnership();
  own(() => input?.dispose());
  // The next gesture retries; a refusal is reported once, not left unhandled.
  const releaseUnlock = unlockAudioOnUserActivation(() => handle.unlockAudio(), {
    pointer: canvas,
    keys: (canvas.ownerDocument as Document | undefined)?.defaultView ?? null,
    onFailure: (error) => {
      if (!halted) options.onConsoleEvent?.({ type: "log", severity: "warning", message: `Audio could not start: ${error instanceof Error ? error.message : String(error)}` });
    },
  });
  own(releaseUnlock);
  let fpsWindowStart = performance.now();
  const sampleFrameStats = () => {
    const now = performance.now();
    if (now - fpsWindowStart < 1000) return;
    emitHudStats(applyPlayerFpsSample(hudStats, handle.scheduler.stats().renderedFps, handle.scheduler.gameFrameIntervalMs()));
    fpsWindowStart = now;
  };
  const frameTarget: HostFrameTarget = worker ? {
    synchronous: false,
    send: (signal) => {
      worker?.postFrame(signal);
      sampleFrameStats();
    },
  } : {
    synchronous: true,
    // In-process, the frame runs before the view samples: the frame shows the logic it just ran.
    send: (signal) => {
      const rt = runtime;
      if (halted || !rt) return;
      if (signal.input) rt.pushInputBuffer(signal.input);
      // Like the worker, a throwing frame is reported and the next frame still runs. A frame can also halt the
      // player, which disposes the view.
      try { rt.frame(signal.deltaSeconds, { frameTimeMs: signal.frameTimeMs }); }
      catch (error) { if (!halted) rt.reportError(error); }
      if (halted || runtime !== rt) return;
      if (rt.copySnapshot(snapBuf)) {
        lastWorkerTickIndex = applySnapshotTick(lastWorkerTickIndex, snapBuf);
        ticks = lastWorkerTickIndex;
        handle.pushSnapshot(snapBuf);
        for (const command of heldRealized.splice(0)) {
          sceneReadiness.receive(command);
          streamReadiness.receive(command);
        }
      }
      sampleFrameStats();
    },
  };
  input.setTick(frames.serial + 1);
  frames.attach(frameTarget);
  handle.attachGameFrames(frames);
  if (!halted) {
    detachLifecycle = attachLifecyclePause((paused) => {
      const wasPaused = lifecyclePaused;
      lifecyclePaused = paused;
      if (boundaryClient) {
        handle.setPaused(true);
        applyInputOwnership();
        void requestBoundary({ kind: "pause", reason: "lifecycle", paused });
      } else {
        const effectivePaused = pauseState.setLifecyclePaused(paused);
        handle.setPaused(pauseState.viewPaused());
        if (paused) runtime?.pause("lifecycle"); else runtime?.resume("lifecycle");
        worker?.postControl({ type: "setPaused", paused, reason: "lifecycle" });
        if (!effectivePaused) input?.resyncGamepads();
      }
      // The app in the background runs no frames; the first frame back carries no elapsed time.
      frames.setSuspended(paused);
      if (!paused && wasPaused) fpsWindowStart = performance.now();
    });
  }
  // While the view holds for shaders that are still compiling the game's time waits, as for a blocking load, but its input does not.
  compileHoldChanged = (held) => {
    if (halted) return;
    if (boundaryClient) {
      void requestBoundary({ kind: "pause", reason: "rendering", paused: held });
      return;
    }
    if (held) runtime?.pause("rendering"); else runtime?.resume("rendering");
    worker?.postControl({ type: "setPaused", paused: held, reason: "rendering" });
    if (!held) frames.resetClock();
  };

  /**
   * Releases the player. `failed` (the error screen, the startup restart) ends the worker at once; a deliberate Stop lets
   * the game run its end first, and only the worker and the save server wait for it.
   */
  function stopPlayer(failed = false): PlayerStopResult {
    if (!halted && !failed) {
      halted = ending = true;
      if (worker) {
        const stop = endGameWorker(worker, () => { finishWorkerStop = undefined; worker = null; saveServer.dispose(); });
        finishWorkerStop = stop.finish;
        gameEnded = stop.ended;
      } else if (runtime) {
        // Stopped by its own release, below: its last saves go straight to the storage.
        const stopping = runtime;
        gameEnded = Promise.resolve().then(() => stopping.savesSettled()).then(() => {}, () => {});
      }
      onGameEnding(gameEnded);
    }
    halted = true;
    const errors = releaseAll();
    if (!finishWorkerStop) worker = null;
    runtime = null;
    input = null;
    if (errors.length) {
      recordDiagnostic({ code: "player.cleanup.failed", severity: "error",
        message: `Player cleanup failed: ${errors.map((error) => error instanceof Error ? error.message : String(error)).join("; ")}` });
      options.onDiagnostic?.(diagnostics);
    }
    return { diagnostics, ended: gameEnded };
  }

  function playerHandle(): PlayerBootHandle {
    return {
      ...(options.previewDiagnostics && manifest.bundleDebugger ? { previewDiagnostics: {
        sessionGeneration: 0,
        identity: () => {
          const render = handle.scalabilityStatus()?.effective?.render ?? runtimeOutput;
          const frameCap = handle.scheduler.gateState().frameCap;
          return { sessionId: diagnosticSessionId, mode: "preview" as const,
            sourceSha: null, buildId: null, sceneId: hostSceneGuid ?? startup,
            runtimeHost: worker ? "worker" as const : "in-process" as const,
            quality: JSON.stringify(render), frameCap: Number.isFinite(frameCap) ? frameCap : null,
            frameIntervalMs: handle.scheduler.gameFrameIntervalMs() || null,
            enabledDiagnostics: ["performance"], gpuTiming: "unavailable" as const };
        },
        observeFrames: (listener) => handle.observePerformance(listener),
        observeGpuTiming: (listener, onError) => handle.observeGpuTiming(listener, onError),
        sampleMemory: () => ({ textureBytes: handle.resourceCache.accountedBytes(), geometryBytes: handle.accountedGeometryBytes() }),
        setEditorInputSuppressed,
        captureFrame: async (signal) => {
          const cancel = () => handle.cancelFrameCapture("Preview frame capture was cancelled.");
          signal.addEventListener("abort", cancel, { once: true });
          try { await pendingBoundary; signal.throwIfAborted(); return await handle.captureFrame(); }
          finally { signal.removeEventListener("abort", cancel); }
        },
        send: async (request) => {
          if (halted) throw new Error("Preview has stopped.");
          if (worker) { worker.postControl({ type: "diagnosticOperation", ...request }); return; }
          if (!runtime) throw new Error("Preview runtime is unavailable.");
          return runtime.requestDiagnosticOperation(request);
        },
        subscribe: (receive) => {
          (diagnosticListeners ??= new Set()).add(receive);
          return () => { diagnosticListeners?.delete(receive); if (!diagnosticListeners?.size) diagnosticListeners = undefined; };
        },
        own,
      } satisfies PlayerPreviewDiagnosticPorts } : {}),
      ticks: () => ticks,
      rendering: () => halted ? null : handle.renderDiagnostics(),
      scalability: () => handle.scalabilityStatus?.(),
      shadowDiagnostics: () => halted ? null : captureShadowDiagnostics(handle.scene, { host: "player", meshes: handle.scene.meshes }),
      visuals: () => handle.playVisualStates(),
      meshMaterialNames: () => handle.playMeshMaterialNames(),
      text2dLayouts: () => handle.playText2DLayouts(),
      postProcessPassCount: () =>
        halted ? null : handle.postProcessPassCount(),
      renderTasks: () => (halted ? null : handle.renderTaskNames()),
      setRenderSettings: (settings) => {
        if (!halted) handle.setRenderSettings(settings);
      },
      executeConsoleCommand: (line) => consoleHost.execute(line),
      inspectWorld: () => consoleHost.inspectWorld(),
      stop: () => stopPlayer(),
    };
  }
  return playerHandle();
}
