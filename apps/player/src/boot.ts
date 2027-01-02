import { browserDeviceFacts, classIdForAssetPath, isClassAssetType, createSaveStorageServer, newGuid, newSessionSeed, resolvePlayFrameCap, risingProgress, sourceFilesProgress, sourcePreparationProgress, text2DLayoutTexts } from "@haptic/core";
import { createSaveGameStorage } from "@haptic/vfs/save-game-storage";
import type { ScalabilityAcknowledgement, RenderProjectSettings, RenderSettings, RuntimeAssetSchedulerPriority } from "@haptic/core";
import { buildMaterialParameterCatalog } from "@haptic/shader-graph";
import { buildParticleParameterCatalog, cookComplexCollisionMesh, materialParameterTextures } from "@haptic/assets";
import { captureShadowDiagnostics, isRenderingContextLostError, lightsDebugText, measureText2DGlyphs, measureText2DLayoutFonts, setGlobalParameterCatalog, unlockAudioOnUserActivation } from "@haptic/render";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { createSessionBoundaryClient, endGameWorker, gameLoadControl, type SessionBoundaryRequest, type SessionBoundaryResult } from "@haptic/bridge";
import { createMessageRateMeter, type PageMemoryCounters, type StatsGraphSample } from "@haptic/debugger";
import { attachInputCapture } from "@haptic/input/dom";
import {
  applyRuntimeSourceControl,
  bootRuntimeInProcess,
  createAssetPreloadHost,
  createAssetStatePublisher,
  createGameFramePump,
  createGameSnapshots,
  createSceneSourceHost,
  createScriptUnion,
  createSourceScopes,
  createRuntimeFromLoad,
  captureConsoleLogs,
  diagnosticSourceKey,
  readinessToRuntime,
  runtimePort,
  keepEndedWaitsQuiet,
  tellsRejection,
  viewToRuntimeCallbacks,
  type LoadedSources,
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
  type CommandFontModes,
  type EngineHandle,
  type SceneLoadProgress,
} from "@haptic/render";
import { spawnableLightsOfLoad } from "@haptic/render/spawnable-lights";
import { lockedWorldScale, nativeSceneLayerScale, playFramebufferFollowsContainer, playFramebufferSize, type SerializedScene } from "@haptic/core";
import { gameSourceSubset, packedBootControls, packedContentFromGame, packedSourceControls, requiredGameAssets, runtimeAssetCatalogFromManifest, type GameSourceContent, type GameManifest, type PackedGameContent } from "@haptic/exporter";
import { pageFileUrl } from "./build-id";
import { loadFailureReason, requestedAssetNames, type PlayerNames } from "./asset-names";
import { browserConsoleWriter } from "./browser-log";
import { loadDebugMemory } from "./debug-memory-loader";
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
  /** Fits the canvas to its container for `output`: at each new output and each resize of the container, before the game hears of it. */
  layOutCanvas?: (output: RenderProjectSettings) => void;
  onStats?: (stats: PlayerHudStats) => void;
  /** Whether the host's Stats show more than the frame rate; memory, object counts and render timings are read only then. */
  statsDetailed?: () => boolean;
  /** Set by the player's own page, an exported game's and a Preview Build's alike; editor Play never loads anything again. */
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

/** What the runtime sends for `allocations` and `collections`. */
const MEMORY_COMMANDS: ReadonlySet<string> = new Set(["setAllocationAccountDebug", "allocationReport", "setCollectionCountDebug", "collectionCount", "nudgeCollectionsDebug"]);

function initializePlayer(
  { onConsoleEvent: tellHost, ...given }: PlayerBootOptions,
  own: (cleanup: () => void) => () => void,
  releaseAll: () => unknown[],
  onViewReleased: (released: Promise<void>) => void,
  onGameEnding: (ended: Promise<void>) => void,
): PlayerBootHandle {
  const { canvas, game } = given;
  own(() => game.dispose?.());
  const manifest: GameManifest = game.manifest;
  /** What the renderer calls the actor in a slot: set once the view exists. */
  let actorName: NonNullable<PlayerNames["actorName"]> = () => undefined;
  const toBrowserConsole = manifest.bundleDebugger && !given.previewDiagnostics
    ? browserConsoleWriter({ assets: manifest.assets, actorName: (slotId) => actorName(slotId) }) : null;
  const options: PlayerBootOptions = {
    ...given,
    onConsoleEvent: manifest.bundleDebugger ? (command) => {
      tellHost?.(command);
      toBrowserConsole?.(command);
      countMemory(command);
    } : tellHost,
  };
  /** `allocations` and `collections` of a game with the debugger: the page counts from the first of them on. */
  let memoryCounters: Promise<PageMemoryCounters> | undefined, memoryEnded = false;
  const countMemory = (command: { type: string }) => {
    if (!MEMORY_COMMANDS.has(command.type)) return;
    memoryCounters ??= loadDebugMemory().then(({ createPageMemoryCounters }) =>
      createPageMemoryCounters((message) => options.onConsoleEvent?.({ type: "log", message, severity: "log" })));
    memoryCounters.then((counters) => { if (!memoryEnded) counters.receive(command); }, (error: unknown) => console.warn("The memory counters could not load.", error));
  };
  own(() => {
    memoryEnded = true;
    void memoryCounters?.then((counters) => counters.stop(), () => {});
  });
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
  const port = runtimePort(() => worker, () => runtime);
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
        if (!sourceScopes.covers([guid])) {
          clearResourceFailures(closure);
          await refreshSourceContent();
          request.signal.throwIfAborted();
        }
        publishAssetStates(closure);
        return holdSources([guid], () => {
          releaseRender?.();
          source.release();
          if (halted) return;
          if (!sourceScopes.covers([guid])) refreshSourceContent();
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
      else input?.ring.push({ kind: "touchAxis", controlId, value, tick: frames.nextSerial });
    },
    ...viewToRuntimeCallbacks(port),
    onSharedSnapshotTick: (tickIndex) => snapshots.noteTick(tickIndex),
    onRuntimeOutputChanged: (settings) => { runtimeOutput = settings; outputChanged(settings); },
  });
  own(() => { try { handle.dispose(); } finally { onViewReleased(handle.whenReleased()); } });
  actorName = (slotId) => handle.actorName(slotId);
  handle.applySceneEnvironment(scene);
  const releaseConsoleCapture = captureConsoleLogs(
    console,
    (message, severity) => {
      if (runtime) runtime.reportLog(message, severity);
      else options.onConsoleEvent?.({ type: "log", message, severity, native: true });
    },
  );
  const onWindowError = (event: ErrorEvent) =>
    options.onConsoleEvent?.({
      type: "log",
      message: event.error?.stack ?? event.message,
      severity: "error",
      native: true,
    });
  const onRejection = (event: PromiseRejectionEvent) => {
    if (tellsRejection(event)) options.onConsoleEvent?.({
      type: "log",
      message:
        event.reason instanceof Error
          ? (event.reason.stack ?? event.reason.message)
          : String(event.reason),
      severity: "error",
      native: true,
    });
  };
  // Stop ends every wait, after the two below are gone.
  keepEndedWaitsQuiet(window);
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
  /** The container or the output changed. The canvas is fitted first: screen and cursor positions count in its CSS pixels. */
  const fitOutput = (output: RenderProjectSettings, follows: boolean) => {
    options.layOutCanvas?.(output);
    if (follows) syncFramebuffer(output);
    // A locked framebuffer stays as it is, shown larger or smaller.
    else handle.publishSceneLayerSize();
  };
  outputChanged = (output) => fitOutput(output, playFramebufferFollowsContainer(output));

  // Without a locked framebuffer the canvas is CSS-sized, so the backing store
  // has to follow the element or the first frames draw at the wrong size.
  const resizeObserver =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => fitOutput(runtimeOutput, !playFramebufferSize(runtimeOutput) || playFramebufferFollowsContainer(runtimeOutput)));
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
  const loadControl = gameLoadControl({
    sessionMode: options.previewDiagnostics ? "preview" : "play",
    sessionGeneration: 0,
    frameCap: sessionFrameCap.frameCap,
    frameCapAutomatic: sessionFrameCap.frameCapAutomatic,
    // The view's game-frame cadence paces the worker (`HostFrameDriver`); in-process ignores it.
    frameSource: "host",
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
    pixelMatchedCameras: pixelMatched || undefined,
    texturePixelSizes: Object.fromEntries(content.texturePixelSizes),
    // This page measures the layout fonts once its Font faces load, after the game starts (below): layers wait for them.
    text2dLayoutFonts: undefined,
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
    extensionLibraries: manifest.extensionLibraries?.length ? manifest.extensionLibraries : undefined,
    sceneCatalog: game.acquireScene ? manifest.assets.filter(entry => entry.type === "Scene").map(entry => ({ guid: entry.guid, name: entry.name ?? entry.guid })) : undefined,
    sceneLayers,
    sceneNavmeshBytes: Object.fromEntries(content.navmeshByScene),
    sceneComponentChunks: content.componentChunks.size > 0 ? Object.fromEntries(content.componentChunks) : undefined,
    includeDebugCommands: manifest.bundleDebugger,
    infiniteLoopDetection: manifest.infiniteLoopDetection,
    loopCount: manifest.loopCount,
    // Export compiles with stripDevelopmentOnly exactly when bundleDebugger is false: trace and cursor debug lines go with it.
    traceDebugDraw: manifest.bundleDebugger,
    audioAssetGuids: manifest.assets.filter(entry => entry.type === "Audio").map(entry => entry.guid),
    materialParameterCatalog: buildMaterialParameterCatalog(content.materialDocuments, content.materialFunctions),
    particleParameterCatalog: buildParticleParameterCatalog(content.particleLibrary),
    ...materialParameterTextures(game.textureBytes, content.renderTargetTextures),
    renderTargets: Object.fromEntries(content.renderTargets),
    renderTargetTextures: Object.fromEntries(content.renderTargetTextures),
    animClipCatalog: content.animClipCatalog,
    // Editor sessions only: Simulation's edits, errors and breakpoints, what the package leaves out, and a debugging aid.
    deferMaterialEdits: undefined,
    simulationAssetGuids: undefined,
    pauseOnErrors: undefined,
    breakpoints: undefined,
    unpackagedAssetCatalog: undefined,
    verifySnapshotPublishes: undefined,
  });

  let halted = false;
  /** A deliberate Stop runs the game's end: its saves, logs and diagnostics still arrive. Never set by a failure. */
  let ending = false;
  /** Settles once the stopped game can write no more saves. */
  let gameEnded: Promise<void> = Promise.resolve();
  let finishWorkerStop: (() => void) | undefined;
  let lifecyclePaused = false;
  /** The game's frames, one per presented frame of the view's game-frame cadence, with the input captured since the last. */
  const frames = createGameFramePump({
    view: handle,
    worker: () => worker,
    runtime: () => runtime,
    input: () => input,
    snapshots: { showFrame: (source) => snapshots.showFrame(source) },
    stopped: () => halted,
    // Logged as editor Play logs it, and no session problem: one slow frame must not open the report at Stop.
    logStall: (message) => options.onConsoleEvent?.({ type: "log", severity: "warning", message }),
    onSecond: () => emitHudStats(applyPlayerFpsSample(hudStats, handle.scheduler.stats().renderedFps, handle.scheduler.gameFrameIntervalMs())),
  });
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
  let pauseGate: ReturnType<typeof bootRuntimeInProcess>["pauseGate"] | null = null;
  let resetBoot = () => {};
  let hudStats: PlayerHudStats | undefined;
  /** What the game shows: every snapshot goes to the view, and an in-process load is ready with the pose that shows it. */
  const snapshots = createGameSnapshots<{ type: string } & Record<string, unknown>>({
    view: handle,
    deliver: (command) => {
      sceneReadiness.receive(command);
      streamReadiness.receive(command);
    },
  });
  own(() => { halted = true; frames.stop(); });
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
      showPlayerFatalError({ ...failure, manifest, actorName, webglRenderer: webglRendererOf(handle.engine), restarted: options.startupRestart?.restarted });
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
  const tellGame = readinessToRuntime(port);
  const sceneReadiness = createSceneLoadReadiness({
    handle,
    loading: {
      acquire: () => () => {},
      progress: publishSceneLoading,
      paint: (signal) => waitForGameLoadingPaint(handle.engine, signal),
      layerPainted: tellGame.layerPainted,
      painted: tellGame.painted,
    },
    activate: ({ sceneAssetGuid }) => {
      if (!applyPlayerActiveScene(handle, game.scenes, { type: "activeScene", sceneAssetGuid }, hostSceneGuid, receivedActiveScene, content.audioReverbByScene)) {
        throw new Error("The requested scene is not available in this build.");
      }
      if (game.acquireScene && sceneAssetGuid !== startup) preloads.afterReliant(() => { if (!halted) { handle.releaseInitialSources(); game.releaseStartup?.(); refreshSourceContent(); publishAssetStates(); } });
      hostSceneGuid = sceneAssetGuid;
      receivedActiveScene = true;
    },
    onProgress: tellGame.progress,
    onReady: (scene) => {
      if (startupLoading) {
        startupLoading = false;
        // From here on the game runs: an uncaught error is reported, and the game goes on.
        worker?.gameRunning();
        options.startupRestart?.end();
      }
      tellGame.ready(scene);
    },
    onLayerReady: tellGame.layerReady,
    onFailed: (scene, error) => {
      if (restartStartup(error)) return;
      // Standalone hosts have no parent preview channel. Keep the underlying
      // exception visible as well as the structured lifecycle diagnostic.
      console.error("[player] Scene loading failed.", error);
      recordDiagnostic({ ...sceneLoadFailure(scene, error), severity: "error" });
      const sceneLoadPhase = loadingRoot.dataset.sceneLoadPhase;
      try { options.onDiagnostic?.(diagnostics); }
      finally { haltWithError({ kind: "sceneLoad", error, sceneGuid: scene.sceneAssetGuid, sceneLoadPhase, workerReport: lastWorkerError }); }
    },
  });
  own(() => sceneReadiness.dispose());
  const streamReadiness = createSceneStreamingReadiness({
    handle,
    onProgress: tellGame.streamProgress,
    onReady: tellGame.streamReady,
    onFailed: tellGame.streamFailed,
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
  /** What the game holds: a load sends only the scripts that changed, so a large game is not copied to its worker again. */
  const scriptUnion = createScriptUnion(game.scripts);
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
        // A copy: the game's own list goes on changing while a delivery is under way.
        const scheduledScripts = [...control.scripts];
        const union = { ...control, scripts: scheduledScripts };
        publishedScripts = scheduledScripts;
        sourcePublication = sourcePublication.catch(() => {}).then(async () => {
          if (halted) throw new DOMException("Player stopped", "AbortError");
          // Read once every earlier delivery has settled.
          const delta = scriptUnion.delta(union);
          if (!delta) return;
          if (worker) {
            const requestId = ++nextSourceRequest;
            await new Promise<void>((resolve, reject) => {
              pendingSourceRequests.set(requestId, { resolve, reject });
              try { worker!.postControl({ ...delta, requestId }); }
              catch (error) { pendingSourceRequests.delete(requestId); reject(error); }
            });
          } else if (runtime) await applyRuntimeSourceControl(runtime, delta);
          scriptUnion.delivered(union);
        });
        // Acquisition paths await this same promise; eviction-only refreshes
        // still report an actionable failure without an unhandled rejection.
        void sourcePublication.catch(error => {
          if (publishedScripts === scheduledScripts) publishedScripts = null;
          scriptUnion.forget();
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
  const requiredClosures = new Map<string, ReadonlySet<string>>();
  const requiredClosure = (ids: readonly string[]): ReadonlySet<string> => {
    const key = [...ids].sort().join("\0");
    let closure = requiredClosures.get(key);
    if (!closure) requiredClosures.set(key, closure = requiredGameAssets(manifest, ids));
    return closure;
  };
  const modelIds = new Set(manifest.assets.flatMap(entry => entry.type === "Model" ? [entry.guid] : []));
  /** The game's scripts as they were last looked at: its own list changes in place. */
  let classes: readonly unknown[] = [];
  /** The prepared sources of the game's Scenes, preloads, voices and command loads, each by the required closure of its roots. */
  const sourceScopes = createSourceScopes({
    closure: requiredClosure,
    isFont: (guid) => fontIds.has(guid),
    isModel: (guid) => modelIds.has(guid),
    failed: (guid) => resourceFailures.has(guid),
    classes: () => {
      if (classes.length !== game.scripts.length || classes.some((script, index) => script !== game.scripts[index])) classes = [...game.scripts];
      return classes;
    },
    // After what the game waits for, such as the Scene it is changing to.
    load: (ids, signal) => loadSources(ids, { consumer: "what the game still uses", signal, priority: "background" }),
    loadFailed: (ids, error) => {
      const names = requestedAssetNames(ids, (guid) => manifest.assets.find((entry) => entry.guid === guid));
      console.warn(`[player] What was loaded with ${names} stays loaded, as a load without the rest failed: ${loadFailureReason(error, manifest.assets)}`);
    },
  });
  own(() => sourceScopes.dispose());
  const holdSources = (ids: readonly string[], release: () => void) => sourceScopes.hold({ scope: { holds: requiredClosure(ids) }, release });
  /** Loads `ids` for the renderer and the game to use as what they name is drawn. Nothing holds it yet. */
  const loadSources = async (
    ids: readonly string[],
    request: { consumer: string; signal: AbortSignal; priority: RuntimeAssetSchedulerPriority; fontModes?: CommandFontModes },
  ): Promise<LoadedSources> => {
    const source = await game.acquireAssets!([...ids], request);
    let releaseRender: (() => void) | undefined;
    try {
      request.signal.throwIfAborted();
      releaseRender = await handle.acquireSceneSources(renderSources(gameSourceSubset(game, source.assetGuids ?? requiredGameAssets(manifest, ids))), { prepare: true, signal: request.signal, priority: request.priority });
      request.signal.throwIfAborted();
      clearResourceFailures(requiredGameAssets(manifest, ids));
      await refreshSourceContent();
      await measureLayoutFonts();
      request.signal.throwIfAborted();
      publishAssetStates();
      return { scope: { holds: requiredClosure(ids) }, release: () => { releaseRender?.(); source.release(); if (!halted) { refreshSourceContent(); publishAssetStates(); } } };
    } catch (error) { releaseRender?.(); source.release(); throw error; }
  };
  if (game.acquireAssets) handle.setCommandSourceLoader?.(async (ids, request) => {
    // Sources a held scope covers stay loaded, prepared and published while it is held: share it.
    request.signal.throwIfAborted();
    return sourceScopes.share(ids, request.fontModes) ?? sourceScopes.hold(await loadSources(ids, { ...request, priority: "gameplay" }));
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
  const preparingPreloads = new Map<string, Set<string>>();
  const catalogGuids = manifest.assets.map(entry => entry.guid);
  // Every Audio voice publishes its own assets' states, every command load all of them.
  const assetStates = createAssetStatePublisher({ worker: () => worker, runtime: () => runtime, catalog: catalogGuids });
  /** Of `changed`, the assets a load or release touched, else of the whole catalog. */
  const publishAssetStates = (changed: Iterable<string> = catalogGuids) => {
    const preparing = new Set([...preparingPreloads.values()].flatMap(ids => [...ids]));
    // An asset a held scope has prepared stays ready while a preload prepares it again.
    for (const id of preparing) if (sourceScopes.holds(id)) preparing.delete(id);
    assetStates.publish(changed, (guid) => {
      if (preparing.has(guid)) return "loading";
      if (resourceFailures.has(guid)) return "failed";
      const state = game.assets.getLoadState(guid);
      // The storage says how the newest load of it goes. One that a held scope has prepared is ready whatever that comes to.
      return (state === "loading" || state === "failed") && sourceScopes.holds(guid) ? "ready" : state;
    });
  };
  if (game.onSourcesChanged) own(game.onSourcesChanged(() => { if (!halted) { refreshSourceContent(); publishAssetStates(); } }));
  const preloads = createAssetPreloadHost({
    worker: () => worker,
    runtime: () => runtime,
    ready: (guid) => assetStates.told(guid) === "ready",
    unavailable: "This player does not provide demand-driven asset loading.",
    load: game.acquireAssets ? async ({ assetGuids, signal, priority, filesRead, prepared }) => {
      const ids = [...assetGuids];
      const source = await game.acquireAssets!(ids, { consumer: "the game's scripts", signal, priority,
        // Progress changes no published state: the preload's closure stays loading until it settles.
        onProgress: ({ completed, total }) => filesRead(completed / total),
      });
      let releaseRender: (() => void) | undefined;
      try {
        signal.throwIfAborted();
        // A preload is a latent spawn's (Spawn Actor, a Class load): it resolves with the actor's variants compiled.
        releaseRender = await handle.acquireSceneSources(renderSources(gameSourceSubset(game, source.assetGuids ?? requiredGameAssets(manifest, ids))), { prepare: true, warm: true, signal, priority, onProgress: prepared });
        signal.throwIfAborted();
        clearResourceFailures(requiredGameAssets(manifest, ids));
        await refreshSourceContent();
        await measureLayoutFonts();
        signal.throwIfAborted();
        // Prepared: a command source load may share it past this preload's release, which then refreshes the content.
        return holdSources(ids, () => { releaseRender?.(); source.release(); if (!halted) { refreshSourceContent(); publishAssetStates(); } });
      } catch (error) { releaseRender?.(); source.release(); throw error; }
    } : null,
    failure: (error, { assetGuids }) => {
      const find = (guid: string) => manifest.assets.find(entry => entry.guid === guid);
      return { error: loadFailureReason(error, manifest.assets), assetLabel: requestedAssetNames(assetGuids, find) };
    },
    started: ({ preloadId, assetGuids }) => {
      preparingPreloads.set(preloadId, requiredGameAssets(manifest, [...assetGuids]));
      clearResourceFailures(assetGuids);
      publishAssetStates();
    },
    loaded: ({ preloadId }) => { preparingPreloads.delete(preloadId); publishAssetStates(); },
    failing: ({ assetGuids }) => { for (const id of assetGuids) if (!sourceScopes.holds(id)) resourceFailures.add(id); },
    dropped: ({ preloadId }) => {
      preparingPreloads.delete(preloadId);
      if (!halted) { refreshSourceContent(); publishAssetStates(); }
    },
    repeated: "restart",
    waitersFirst: false,
  });
  own(() => preloads.dispose());
  // The triangles of a Model that a Dynamic NavMesh counts as ground, or of a Complex Collision Model the content scan
  // missed. The answer is asynchronous, so it never re-enters the requesting tick.
  const answerModelTriangles = (guid: string, type: "loadComplexCollision" | "loadModelTriangles") => queueMicrotask(() => void (async () => {
    if (halted) return;
    let mesh: import("@haptic/core").CollisionTriangleMesh | null = null;
    try {
      const source = game.modelBytes.get(guid);
      mesh = game.cookComplexCollision ? await game.cookComplexCollision(guid)
        : source ? cookComplexCollisionMesh(source instanceof Blob ? new Uint8Array(await source.arrayBuffer()) : source, game.modelPayloads.get(guid)) : null;
    } catch (error) {
      options.onConsoleEvent?.({ type: "log", severity: "warning", message: `${type === "loadComplexCollision" ? "Complex Collision" : "Dynamic NavMesh ground"} for ${guid}: ${error instanceof Error ? error.message : String(error)}` });
    }
    if (halted) return;
    const control: import("@haptic/bridge").ControlMessage = type === "loadModelTriangles"
      // Copies: these are handed over, and the game may keep its own.
      ? { type, assetGuid: guid, mesh: mesh && { positions: mesh.positions.slice(), indices: mesh.indices.slice() } }
      : mesh ? { type: "loadComplexCollision", meshes: [{ guid, positions: mesh.positions, indices: mesh.indices }] }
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
        options.onConsoleEvent?.(command);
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
    if (preloads.receive(command as never)) return;
    if (sceneSources?.receive(command as never)) return;
    if (command.type === "saveStorageRequest") { saveServer.receive(command.request as import("@haptic/core").SaveStorageRequest); return; }
    bridgeRate.note();
    if (command.type === "requestComplexCollision") { answerModelTriangles(String(command.assetGuid), "loadComplexCollision"); return; }
    if (command.type === "requestModelTriangles") { answerModelTriangles(String(command.assetGuid), "loadModelTriangles"); return; }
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
        if (!paused) {
          // The pause reset the runtime's input: send the pads again, so a held stick moves the game at once.
          input?.resyncGamepads();
          // The game's time stood still: the first frame back carries none, as in Play.
          frames.resetClock();
        }
      }
    }
    consoleHost.receive(command);
    options.onConsoleEvent?.(command);
    if (command.type === "snapshotLayout" && runtime) snapshots.resize(Number(command.capacity));
    if (command.type === "snapshotLayout")
      handle.applyCommand(command as never);
    applyPlayerEngineCommand(handle, command);
    const realized = (command.type === "sceneRealized" || command.type === "sceneLayerRealized" || command.type === "sceneStreamRealized" ||
      command.type === "sceneBegan" || command.type === "sceneStreamBegan") && runtime;
    if (realized) snapshots.mark(runtime!, command);
    else {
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
          ticks: typeof command.tickIndex === "number" ? command.tickIndex : snapshots.tick,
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
          ...(command.worstTick ? { worstTick: command.worstTick as StatsGraphSample } : {}),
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
      snapshots.receive(buffer);
    });
    frames.listen(worker);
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
    ({ pauseGate, resetBoot } = bootRuntimeInProcess(inProcess, packedBootControls(content, game.scripts), () => halted));
  }
  // The load is marked `text2dLayoutFontsPending`, so no layer is ready before the first measure arrives.
  void measureLayoutFonts();
  // The view size too: two-finger drags, cursor projection and Scene Layers measure against it.
  handle.publishSceneLayerSize();
  const initialScalability = handle.scalabilityStatus?.();
  if (initialScalability) port.send({ type: "scalabilityStatus", acknowledgement: initialScalability });

  if (halted) return playerHandle();
  input = attachInputCapture(canvas, {
    skipPointerAndKeyboard: () => handle.isFreeCamEnabled(),
    // The engine's canvas listeners, added by createGameEngine above, settle UI ownership first.
    ownsPointer: (pointerId) => handle.ownsGamePointer(pointerId),
    locksMouse: () => handle.locksMouse(),
  });
  // A page around this one that takes the keyboard (Preview Build's console) takes the focus off the canvas too, and
  // gives it back to this page alone: nothing but a field in use keeps it from the game.
  const focusGame = () => { if (document.activeElement === document.body) canvas.focus({ preventScroll: true }); };
  window.addEventListener("focus", focusGame);
  own(() => window.removeEventListener("focus", focusGame));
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
  frames.start();
  if (!halted) {
    detachLifecycle = attachLifecyclePause((paused) => {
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
      ticks: () => snapshots.tick,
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
