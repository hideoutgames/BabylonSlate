import { resolvePixelsPerUnit } from "@haptic/core";
import { DiagnosticResultsProvider, useDiagnosticResultsStore } from "./diagnostic-results-context";
import { createPortal } from "react-dom";
import { SimulationInspectionProvider } from "./simulation-inspection-context";
import { createStoredDocumentMemo } from "../services/stored-document-memo";
import { prepareSaveGameConfiguration } from "../services/save-game-configuration";
import { projectTypeSchemas, requireSaveGameDefinition, runtimeSaveGameDefinition } from "../lib/save-game-catalog";
import { createSaveGameStorage, editorBuildPlatform, isTestModeEnabled } from "@haptic/vfs";
import { acquirePlayStartupSources, playDocumentOverrides, requiredProjectAssets, type PlayAssetSourceHost } from "../services/play-asset-sources";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { setNearestTextures, setTextureSamplers, setTextureSizes } from "@haptic/render";
import {
  DEFAULT_INFINITE_LOOP_DETECTION,
  DEFAULT_LOOP_COUNT,
  DEFAULT_PLAY_FRAME_CAP,
  DEFAULT_PLAY_PREVIEW_PROJECT_SETTINGS,
  engineCommandBus,
  isExtensionDocumentKind,
  nearestTextureFiltering,
  parseDocumentId,
  pixelMatchedCameras,
  type ExtensionGameLibrary,
} from "@haptic/core";
import type { TracePayload } from "@haptic/debugger";
import type { SessionReportEntry } from "@haptic/runtime";
import { BREAKPOINT_PAUSE_CODE, type ScriptBundleEntry, type SessionPauseCause } from "@haptic/bridge";
import type { Diagnostic } from "@haptic/scripting";
import type { PlayAudioSourceLoader } from "../lib/play-audio";
import { appendOutputLogLines, OUTPUT_LOG_RING_CAP } from "../lib/output-log-ring";
import { createFrameFlush } from "../lib/use-debug-console-logs";
import { PlayFailedDialog, PlayPrepareDialog } from "../components/play-prepare-dialog";
import { PlayUnsavedDialog } from "../components/play-unsaved-dialog";
import { PlayBlockedDialog } from "../components/play-blocked-dialog";
import { describePlayAssetForMessage, playBlockedWording, playFailureDiagnostics, playRequiredAssetErrorOf } from "../services/play-asset-problems";
import { SimulationControlsProvider } from "./simulation-controls-context";
import { GraphDebugProvider } from "./graph-debug-context";
import { PlayOverlay, type PlayOverlayProps } from "../components/play-overlay";
import { PreparingPreviewDialog } from "../components/preparing-preview-dialog";
import { PreviewBuildOverlay } from "../components/preview-build-overlay";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { startupSceneAdvice } from "../lib/startup-scene-advice";
import { simulationDefaultsFromSettings } from "../lib/play-debugger-defaults";
import {
  useActiveDocumentId,
  useCompileState,
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useSaveState,
} from "./document-context";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { useRenderSettings } from "../lib/device-render-settings";
import type { GraphCheck } from "../services/open-graph-checks";
import { useValidation } from "./validation-context";
import { PreviewSessionReport } from "../components/preview-session-report";
import { behaviourTreeClassTitles } from "../lib/behaviour-tree-classes";
import type { SessionReportLocationSources } from "../lib/session-report-locations";
import type { PlaySessionResult } from "../services/play-session";
import { SimulationSession } from "../services/simulation-session";
import { simulationSceneDocument, type SimulationViewport } from "../services/simulation-viewport";
import type { DocumentTransition } from "../services/document-transition-gate";
import { GameSessionOwner, transitionClosesSessionSource, type GameSessionState, type GameSessionTicket } from "../services/game-session-owner";
import { automatedSessionReportingHeld, publishPlaySessionClosed } from "../services/runtime-probes";
import { disposePrewarmedGameWorker, preloadPrewarmedGameWorkerPhysics, prewarmGameWorker } from "../services/game-worker-host";
import { keepEditorViewsForPlay, watchEditorViewsContextLoss } from "../lib/editor-views-during-play";
import { beginPlayBootTimings, markPlayBootPhase, markPlayStopPhase } from "../services/play-boot-timings";
import {
  canonicalPlaySceneGuid,
  editorHavokWasmUrl,
  playPhysicsFromOpenDocuments,
  playPhysicsFromSceneSettings,
  playSceneFromOpenDocuments,
  playSceneRefFromOpenDocuments,
  playIsEnabled,
  resolvePlayScene,
  resolvePreviewStartupGuid,
  type PlaySceneLoad,
} from "../services/play-physics";
import {
  navigateToSessionReportEntry,
  type SessionReportNavigationHost,
  type SessionReportNavigationResult,
} from "../services/diagnostic-navigation";
import { requestDocumentFocus } from "../lib/document-focus-request";
import { readStoredAssetDocument, shippedTextureSizes, textureSamplers } from "@haptic/assets";
import { attachLifecyclePause } from "@haptic/render/lifecycle-pause";
import { setEncodeQueuePauseReason } from "../services/encode-queue-pause";
import { setEditorQuiet } from "../lib/editor-quiet";
import { subscribeEditorViewportFrameHold } from "../lib/editor-frame-hold";
import {
  EditorSchedulerRegistry,
  type EditorLoopHandle,
} from "../lib/editor-scheduler-registry";
import { planPlayPreviewPrepare } from "../services/play-preview-prepare";
import { projectHasBlockingErrors } from "../services/graph-validation";
import type { PlayPreparePhase } from "../components/play-prepare-dialog";
import { playRegistryViews } from "../lib/play-registry-views";
import { useAppSettings } from "./app-settings-context";
import { EditorRouteReady } from "../components/launcher-transition";
import { ProjectRenderingDialog } from "../components/project-rendering-dialog";
import {
  OutputLogContext,
  PlayContext,
  PlayDiagnosticsActionsContext,
  PlayFocusedNodeIdContext,
  PlaySimulationDocumentIdContext,
  type PlayContextValue,
  type PlayDiagnosticsActions,
  type PlayOptions,
  type PlayRequestInputs,
  type PlayUnsavedPrompt,
  readOnlyRefusal,
} from "./play-context-hooks";
import { unsavedWorkLabels } from "../lib/dirty-document-prompts";
import { usePlayDebuggerDefaults } from "./use-play-debugger-defaults";
import { playAudioAndNavigation, preparedPlayContent, usePlayContent, type PlayContent } from "./use-play-content";
import { usePlayAssetSources } from "./use-play-asset-sources";
import { usePreviewBuild } from "./use-preview-build";
import { useProjectRendering } from "./use-project-rendering";

// Context modules intentionally export the provider plus consumer hooks.
/* eslint-disable react-refresh/only-export-components -- context module */
export {
  useOptionalPlay,
  useOutputLog,
  useOutputLogWindow,
  usePlay,
  usePlayDiagnosticsActions,
  usePlayFocusedNodeId,
  usePlaySimulationDocumentId,
} from "./play-context-hooks";
/* eslint-enable react-refresh/only-export-components */

/** The kinds Play and Simulation find their open Scene among (see `play-physics`). */
const PLAY_SCENE_KINDS = ["scene"] as const;

/** The longest `onIdle` waits for an idle period: spawning a worker costs the main thread little. */
const IDLE_WORK_TIMEOUT_MS = 200;

/** A state update to an empty list that keeps a list already empty, so it renders nothing. */
const emptyList = <T,>(previous: T[]): T[] => (previous.length === 0 ? previous : []);

/**
 * Run `work` on idle time, or after `IDLE_WORK_TIMEOUT_MS` on a main thread that is never idle (a viewport drawing every
 * frame): a Play soon after Stop must still find its worker ready. Returns the cancel.
 */
function onIdle(work: () => void): () => void {
  const host = globalThis as {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (host.requestIdleCallback && host.cancelIdleCallback) {
    const handle = host.requestIdleCallback(work, { timeout: IDLE_WORK_TIMEOUT_MS });
    return () => host.cancelIdleCallback!(handle);
  }
  const timer = setTimeout(work, 0);
  return () => clearTimeout(timer);
}

/** High-frequency updates must not rerender the session owner or its overlays. */
function PlayDiagnosticsProvider({ children }: { children: ReactNode }) {
  const [logLines, setLogLines] = useState<string[]>([]);
  const outputLogWindows = useRef(0);
  // A burst of lines (engine logs, session diagnostics) commits once per frame, in arrival order.
  const [logFeed] = useState(() => {
    let pending: string[] = [];
    const commit = () => {
      const batch = pending;
      pending = [];
      if (batch.length > 0) setLogLines((previous) => appendOutputLogLines(previous, batch));
    };
    const frame = createFrameFlush(commit);
    return {
      push(line: string) {
        pending.push(line);
        // Only the newest lines can show, and a hidden tab flushes slowly.
        if (pending.length > OUTPUT_LOG_RING_CAP * 2) pending.splice(0, pending.length - OUTPUT_LOG_RING_CAP);
        frame.schedule();
      },
      flush() {
        frame.cancel();
        commit();
      },
      /** Empties the log, with the lines not shown yet. */
      clear() {
        frame.cancel();
        pending = [];
        setLogLines([]);
      },
    };
  });
  useEffect(() => () => logFeed.flush(), [logFeed]);
  const appendLog = logFeed.push;
  const actions = useMemo<PlayDiagnosticsActions>(
    () => ({
      appendLog,
      showOutputLogWindow: () => {
        outputLogWindows.current += 1;
        return () => { outputLogWindows.current -= 1; };
      },
      outputLogWindowVisible: () => outputLogWindows.current > 0,
    }),
    [appendLog],
  );
  const outputLog = useMemo(() => ({ lines: logLines, clear: logFeed.clear }), [logLines, logFeed]);
  return (
    <PlayDiagnosticsActionsContext.Provider value={actions}>
      <OutputLogContext.Provider value={outputLog}>
        {children}
      </OutputLogContext.Provider>
    </PlayDiagnosticsActionsContext.Provider>
  );
}

function PlayValueContexts({
  simulationDocumentId,
  focusedNodeId,
  children,
}: {
  simulationDocumentId: string | null;
  focusedNodeId: string | null;
  children: ReactNode;
}) {
  return (
    <PlaySimulationDocumentIdContext.Provider value={simulationDocumentId}>
      <PlayFocusedNodeIdContext.Provider value={focusedNodeId}>
        {children}
      </PlayFocusedNodeIdContext.Provider>
    </PlaySimulationDocumentIdContext.Provider>
  );
}

export function PlayProvider({ children }: { children: ReactNode }) {
  return (
    <DiagnosticResultsProvider>
      <PlayDiagnosticsProvider>
        <GraphDebugProvider>
          <PlaySessionProvider>{children}</PlaySessionProvider>
        </GraphDebugProvider>
      </PlayDiagnosticsProvider>
    </DiagnosticResultsProvider>
  );
}

function PlaySessionProvider({ children }: { children: ReactNode }) {
  const { appendLog, outputLogWindowVisible } = useContext(PlayDiagnosticsActionsContext)!;
  const { settings: appSettings, updateDebuggerDefaults } = useAppSettings();
  const {
    previewBuild,
    setPreviewBuild,
    playFromScene,
    setPlayFromScene,
    pauseOnPlay,
    setPauseOnPlay,
    postProcessingEnabled,
    hardwareScalingLevel,
  } = usePlayDebuggerDefaults({ appSettings, updateDebuggerDefaults });
  const providerMountRef = useRef(0);
  const schedulerRegistryRef = useRef(new EditorSchedulerRegistry());
  const preparingRef = useRef(false);
  const pendingPlayOptionsRef = useRef<PlayOptions | undefined>(undefined);
  const pendingScriptsRef = useRef<ScriptBundleEntry[] | null>(null);
  const [sessionOwner] = useState(() => new GameSessionOwner<PlaySessionResult>());
  const sessionState = useSyncExternalStore(sessionOwner.subscribe, sessionOwner.getSnapshot);
  const sessionTicketRef = useRef<GameSessionTicket | null>(null);
  /** The open Scene document the current session was started from, if any. */
  const sessionSourceDocumentRef = useRef<string | null>(null);
  const [playOpen, setPlayOpen] = useState(false);
  const simulationViewports = useRef(new Map<string, SimulationViewport>());
  const [simulationViewportRevision, setSimulationViewportRevision] = useState(0);
  const [simulationHost, setSimulationHost] = useState<HTMLElement | null>(null);
  const simulationRef = useRef<SimulationSession | null>(null);
  /** Scene viewports Play or Preview Build released, restored once the session ends. */
  const releasedViewportsRef = useRef<SimulationViewport[]>([]);
  // Presentation may close immediately; editor owners remain held until release.
  const playing = playOpen || sessionState.lifecycle === "running" || sessionState.lifecycle === "paused" ||
    sessionState.lifecycle === "stopping" || sessionState.quarantined;
  const [simulationAssetGuids, setSimulationAssetGuids] = useState<readonly string[] | undefined>();
  const [playSaveGame, setPlaySaveGame] = useState<import("@haptic/core").SaveGameConfiguration>();
  const [preparing, setPreparing] = useState(false);
  // Play disposes its view before its overlay closes: the editor's views draw again from then on, while its worker
  // finishes End Play. Other sessions hold them for as long as they hold the editor.
  const editorViewsPaused = preparing || playOpen || sessionState.lifecycle === "preparing" ||
    (sessionState.mode === "play" ? sessionState.quarantined : playing);
  const [prepareState, setPrepareState] = useState<{
    phase: PlayPreparePhase;
    dirtyNames: string[];
  } | null>(null);
  const [playBlockedOpen, setPlayBlockedOpen] = useState(false);
  const [blockedDiagnostics, setBlockedDiagnostics] = useState<Diagnostic[]>([]);
  // Play's blocked dialog names compile errors and content errors apart (`playBlockedWording`).
  const [blockedWording, setBlockedWording] = useState(() => playBlockedWording([], []));
  /** A Play or Simulation that did not start: a refusal, or a preparation failure the Output Log would not show. */
  const [playFailure, setPlayFailure] = useState<{ title: string; description?: string; reason: string; sources?: Diagnostic[] } | null>(null);
  /** Required assets Play could not resolve: rows that go to what uses each one. Play cannot run past them. */
  /**
   * Problems that stop Play or Simulation with no Play Anyway: missing required assets, or compile errors stopping a
   * Simulation. Outlives the session it stopped.
   */
  const [assetProblems, setAssetProblems] = useState<{ simulating: boolean; diagnostics: Diagnostic[]; description?: string } | null>(null);
  const [injectThrow, setInjectThrow] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportEntries, setReportEntries] = useState<SessionReportEntry[]>([]);
  const [dropped, setDropped] = useState(0);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [lastRuntimeMode, setLastRuntimeMode] = useState<
    "worker" | "in-process" | null
  >(null);
  const [scripts, setScripts] = useState<ScriptBundleEntry[]>([]);
  /** Game libraries of enabled gameplay Extensions, linked when Play is prepared. */
  const [extensionLibraries, setExtensionLibraries] = useState<ExtensionGameLibrary[]>([]);
  const [sessionPlayScene, setSessionPlayScene] = useState<PlaySceneLoad | null>(
    null,
  );
  const [startupAlertOpen, setStartupAlertOpen] = useState(false);
  const [unsavedPrompt, setUnsavedPrompt] = useState<PlayUnsavedPrompt | null>(null);
  const [playContent, playContentActions] = usePlayContent();
  const {
    playSourceHostRef,
    playSourceLifetimeRef,
    playSourceSetsRef,
    initialPlaySourceRef,
    mergedSourceControls,
    sessionSources,
    setSessionSources,
    acquireAssetSources,
    acquireSceneSources,
    initialSourcesCurrent,
    releaseInitialSources,
    cookPlayComplexCollision,
    releaseAllSources,
  } = usePlayAssetSources({ resetContent: playContentActions.reset, setSessionPlayScene });
  const verifiedPlayRevisionsRef = useRef<{
    registry: unknown;
    generation: number;
    map: Map<string, string>;
  } | null>(null);
  const releasePlaySources = useCallback(() => {
    releaseAllSources();
    // Lists already empty stay as they are, so a release with nothing to release renders nothing.
    setPlayInputAssets(emptyList);
    setPlayAudioSourceLoader(undefined);
    setScripts(emptyList);
    setExtensionLibraries(emptyList);
    pendingScriptsRef.current = null;
  }, [releaseAllSources]);
  const [playAudioSourceLoader, setPlayAudioSourceLoader] =
    useState<PlayAudioSourceLoader | undefined>(undefined);
  const [playInputAssets, setPlayInputAssets] = useState<import("@haptic/core").InputAssetDefinition[]>([]);
  const {
    beginSimulationDocument,
    collectPlayInputAssets,
    compileGameScripts,
    checkPlayContent,
    checkOpenGraphs,
    createAssetLoadScope,
    exportGameArtifact,
    getAssetLoadState,
    onAssetFailuresForgotten,
    getAuthoringLock,
    getOpenDocuments,
    loadAssetDocument,
    lockAuthoring,
    lockAuthoringWrites,
    onSessionDiagnostic,
    openDocument,
    saveRecordedTrace,
    openRecordedTrace,
    listRecentTraces,
    openTraceDocument,
    registerBeforeTransition,
    saveAll,
    setActiveDocument,
    setSceneMode,
    stagedSceneAudioReverb,
  } = useDocumentActions();
  const activeDocumentId = useActiveDocumentId();
  const { projectDocument } = useProjectState();
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  // One object per identity, so an unrelated document edit does not re-render the running game's overlay.
  const projectName = projectDocument?.metadata.name;
  const projectVersion = projectDocument?.metadata.version;
  const projectBuildNumber = projectDocument?.settings.appIdentity?.buildNumber ?? 1;
  const playProject = useMemo(
    () => (projectName === undefined || projectVersion === undefined
      ? undefined
      : { name: projectName, version: projectVersion, buildNumber: projectBuildNumber }),
    [projectBuildNumber, projectName, projectVersion],
  );
  const { assetRegistry, registryEpoch, projectGuid, extensionService } = useRegistryState();
  const { dirtyDocuments, unsavedAssets, projectDirty } = useSaveState();
  const { graphsNeedCompile } = useCompileState();
  // Edits of other kinds leave this list alone; the save, compile and shell
  // slices above still re-render this provider whenever they change.
  const sceneDocuments = useOpenDocumentsOfKinds(PLAY_SCENE_KINDS);
  const projectOpen = projectDocument != null;
  const { setDiagnostics, revealDiagnostics, focusDiagnostic, setFocusDiagnostic } = useValidation();
  // First indexed asset per path; rebuilt only when the registry reports a change.
  const guidByPath = useMemo(() => {
    void registryEpoch;
    const guids = new Map<string, string>();
    for (const asset of assetRegistry?.list() ?? []) {
      if (!guids.has(asset.path)) guids.set(asset.path, asset.header.guid);
    }
    return guids;
  }, [assetRegistry, registryEpoch]);
  const guidForPath = (path: string) => guidByPath.get(path) ?? null;
  /** What a Behaviour Tree's editor shows a custom task, decorator or service by, for the debugger and report rows. */
  const treeClassTitles = useMemo(() => {
    void registryEpoch;
    return behaviourTreeClassTitles(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);
  const latestTreeClassTitles = useRef(treeClassTitles);
  latestTreeClassTitles.current = treeClassTitles;
  // Session report names: open tabs supply working content, closed assets are read on demand.
  const reportLocationSources = useMemo<SessionReportLocationSources>(() => {
    const indexed = (ref: string) => {
      const asset = assetRegistry?.getByGuid(ref) ?? assetRegistry?.getByPath(ref);
      return asset && !asset.placeholder ? asset : undefined;
    };
    return {
      findAsset: (ref) => {
        const asset = indexed(ref);
        return asset
          ? { guid: asset.header.guid, path: asset.path, name: asset.header.name, type: asset.header.type }
          : undefined;
      },
      openContent: (asset) =>
        getOpenDocuments().find((doc) => doc.ref.path === asset.path)?.content ?? undefined,
      readContent: async (asset) => {
        const found = indexed(asset.guid);
        if (!assetRegistry || !found) throw new Error(`Asset is unavailable: ${asset.guid}`);
        const document = await readStoredAssetDocument(assetRegistry.storageFor(found.rootId), found.path, {
          blobs: assetRegistry.blobsFor(found.rootId),
          sizeHint: found.locator?.totalSize,
        });
        return document.payload;
      },
      // Read as a row is titled: new sources for each registry change would read every closed asset again.
      classTitle: (classId) => latestTreeClassTitles.current(classId),
    };
  }, [assetRegistry, getOpenDocuments]);
  // This provider renders for every Scene edit, so it identifies the Scene
  // Play would run without normalizing it (every actor, on every render); the
  // Scene itself is read only while a game is presented.
  const openPlayScene = playSceneRefFromOpenDocuments(
    sceneDocuments,
    activeDocumentId,
  );
  const openPlaySceneGuid = openPlayScene
    ? canonicalPlaySceneGuid(openPlayScene, guidForPath)
    : null;
  const projectStartupGuid =
    projectDocument?.settings.startupSceneGuid?.trim() ?? "";
  const startupAsset = projectStartupGuid
    ? assetRegistry?.getByGuid(projectStartupGuid)
    : undefined;
  const hasStartupScene = startupAsset?.header.type === "Scene", startupAdvice = startupSceneAdvice(projectStartupGuid);
  // A running session's own Scene, else the open one while Play from Scene is on.
  const playSceneRef = sessionPlayScene ?? (playFromScene ? openPlayScene : null);
  const playSceneGuid = playSceneRef
    ? canonicalPlaySceneGuid(playSceneRef, guidForPath)
    : undefined;
  const canPlay = !sessionState.quarantined && playIsEnabled(sceneDocuments, activeDocumentId, {
    previewBuild,
    playFromScene,
    hasStartupScene,
  });
  const simulationDocument = simulationSceneDocument(sceneDocuments, activeDocumentId);
  const simulationUnavailableReason = !simulationDocument ? "Open a world Scene to simulate" :
    !simulationViewports.current.has(simulationDocument.id) ? "Open the Scene Viewport to simulate" :
    sessionState.quarantined ? "Reload the editor after the previous session release failure" : null;
  const simulationDocumentId = simulationRef.current?.baseline.id ?? (sessionState.mode === "simulate" ? simulationDocument?.id ?? null : null);
  const canSimulate = simulationUnavailableReason === null && sessionOwner.canStart();

  useEffect(() => {
    // Keyed to the session's own source: the resolved Play scene follows the active tab once boot sources are released.
    const endsSession = (transition: DocumentTransition) => !sessionOwner.canStart() &&
      transitionClosesSessionSource(transition, simulationRef.current?.baseline.id ?? sessionSourceDocumentRef.current);
    return registerBeforeTransition?.((transition) => {
      if (!endsSession(transition)) return true;
      return sessionOwner.stop().then(async result => {
        if (result) await result.released;
        return sessionOwner.canStart();
      }).catch(error => { appendLog(`Could not release the game session before changing documents: ${String(error)}`); return false; });
    }, endsSession);
  }, [registerBeforeTransition, sessionOwner, appendLog]);
  void simulationViewportRevision;
  // The game's Scene and physics, normalized only while it is presented. A
  // session carries its own Scene, so its props depend on that alone and keep
  // their identity across unrelated edits (the memoized overlay then skips
  // them); only a game presented without a session Scene follows the open
  // Scene documents, and re-renders with them by design.
  const sessionPresentation = useMemo(
    () =>
      sessionPlayScene
        ? {
            scene: sessionPlayScene.scene,
            physics: playPhysicsFromSceneSettings(sessionPlayScene.scene.settings),
          }
        : null,
    [sessionPlayScene],
  );
  const openPresentation = useMemo(() => {
    if (!playOpen || sessionPlayScene) return null;
    const scene = resolvePlayScene({
      documents: sceneDocuments,
      activeDocumentId,
      playFromScene,
    });
    return {
      scene: scene?.scene,
      physics: scene
        ? playPhysicsFromSceneSettings(scene.scene.settings)
        : playPhysicsFromOpenDocuments(sceneDocuments, activeDocumentId),
    };
  }, [activeDocumentId, sceneDocuments, playFromScene, playOpen, sessionPlayScene]);
  const presentedPlay = sessionPresentation ?? openPresentation;

  // Play requests read documents, dirty state and project state as they are
  // when Play is pressed. Keeping that per-edit state out of the callbacks'
  // dependencies keeps the Play context value stable while documents change.
  const playRequestInputs: PlayRequestInputs = {
    activeDocumentId,
    assetRegistry,
    extensionService,
    projectGuid,
    projectDocument,
    dirtyDocuments,
    unsavedAssets,
    projectDirty,
    graphsNeedCompile,
    sceneDocuments,
    openPlaySceneGuid,
    openPlaySceneDocumentId: openPlayScene?.sceneAssetGuid ?? null,
    hasStartupScene,
  };
  const playRequestInputsRef = useRef<PlayRequestInputs>(playRequestInputs);
  useLayoutEffect(() => {
    playRequestInputsRef.current = playRequestInputs;
  });
  /** The Save Game definition as stored at the last Play, read again only once it changed (`createStoredDocumentMemo`). */
  const saveGameDocumentMemo = useMemo(() => createStoredDocumentMemo(), []);
  /** Loads the project's Save Game definition from the documents as they are when Play reads it. */
  const loadSaveGameDefinition = useCallback(async (guid: string) => {
    const registry = playRequestInputsRef.current.assetRegistry;
    const asset = registry?.getByGuid(guid);
    if (!registry || !asset) throw new Error("The default Save Game definition is missing.");
    const openDocuments = getOpenDocuments();
    const open = openDocuments.some((document) => document.ref.kind === "save-game" && document.ref.path === asset.path);
    const stored = await saveGameDocumentMemo(registry, guid, open, (path) => loadAssetDocument("save-game", path));
    const schemas = projectTypeSchemas(registry.list(), openDocuments);
    // The game reads Enum values by member name.
    return runtimeSaveGameDefinition(requireSaveGameDefinition(stored, schemas), schemas);
  }, [getOpenDocuments, loadAssetDocument, saveGameDocumentMemo]);

  useEffect(
    () => onSessionDiagnostic(appendLog),
    [appendLog, onSessionDiagnostic],
  );

  useEffect(() => {
    return engineCommandBus.subscribe((command) => {
      if (command.type === "log") {
        appendLog(`[Engine] ${command.message}`);
      }
    });
  }, [appendLog]);

  const registerScheduler = useCallback((scheduler: EditorLoopHandle) => {
    return schedulerRegistryRef.current.register(scheduler);
  }, []);

  const [loadingSceneViewports, setLoadingSceneViewports] = useState<ReadonlySet<string>>(() => new Set());
  const reportSceneViewportLoading = useCallback((documentId: string, loading: boolean) => {
    setLoadingSceneViewports((current) => {
      if (current.has(documentId) === loading) return current;
      const next = new Set(current);
      if (loading) next.add(documentId);
      else next.delete(documentId);
      return next;
    });
  }, []);

  useEffect(() => {
    return attachLifecyclePause((paused) => {
      schedulerRegistryRef.current.setPaused(paused);
      setEncodeQueuePauseReason("visibility", paused);
    });
  }, []);

  // Save All holds the editor viewports' frames; game views are never registered here.
  useEffect(() => {
    const registry = schedulerRegistryRef.current;
    const unsubscribe = subscribeEditorViewportFrameHold((held) => registry.setFramesHeld(held));
    return () => {
      unsubscribe();
      registry.setFramesHeld(false);
    };
  }, []);

  /** Editor Play stopped at a breakpoint or an error, its view hidden behind the editor until Resume. */
  const [playBreak, setPlayBreak] = useState<SessionPauseCause | null>(null);
  const playStopped = playBreak !== null;
  // Play and Preview Build cover the editor, so its background work waits, from their preparation on: thumbnail
  // captures, previews and autosave would otherwise compete with it for the main thread. A Simulation runs inside the
  // editor, and stopped Play shows it.
  const gameCoversEditor = (playOpen || preparing || sessionState.lifecycle === "preparing") && sessionState.mode !== null &&
    sessionState.mode !== "simulate" && !playStopped && !playBlockedOpen;
  // A layout effect: background work stops in the commit that starts the preparation, before its first await.
  useLayoutEffect(() => {
    setEditorQuiet(gameCoversEditor);
  }, [gameCoversEditor]);
  useEffect(() => () => setEditorQuiet(false), []);
  // Stopped Play leaves the editor read-only, as a running Simulation does; breakpoints can still change.
  useEffect(() => (playStopped ? lockAuthoring("Read-only while Play is stopped") : undefined), [lockAuthoring, playStopped]);

  useEffect(() => {
    if (projectDocument) return;
    void sessionOwner.stop();
    preparingRef.current = false;
    setPreparing(false);
    setScripts([]);
    setPlayOpen(false);
    setSessionPlayScene(null);
    setPrepareState(null);
    setPlayBlockedOpen(false);
    setBlockedDiagnostics([]);
    pendingScriptsRef.current = null;
    pendingPlayOptionsRef.current = undefined;
  }, [projectDocument, sessionOwner]);

  const {
    engineRef,
    ownedEngineRef,
    projectEngine,
    projectEngineState,
    sharedEngineGeneration,
    registerSharedEngine,
    ensureEngine,
    retryRendering,
    renderingRetrying,
    renderingRetryFailure,
    renderingFailureDismissed,
    setRenderingFailureDismissed,
  } = useProjectRendering({
    projectOpen,
    projectGuid,
    largeWorldRendering: projectDocument?.settings.render.largeWorldRendering === true,
    sessionOwner,
    sessionState,
    appendLog,
  });
  /** The project's Engine starts, on open or again, under its own Updating Rendering. */
  const renderingStarting = projectOpen && (projectEngineState.phase === "preparing" || projectEngineState.phase === "initializing");
  // Also while the project's Engine starts again: the views load right after it.
  const sceneViewportLoading = loadingSceneViewports.size > 0 || renderingStarting;

  // Nearest Texture Filtering is the shared Engine's: every editor view and overlay Play draws with it.
  const nearestTextures = projectDocument ? nearestTextureFiltering(projectDocument.settings.twoD) : false;
  useEffect(() => {
    const engine = engineRef.current;
    if (engine) setNearestTextures(engine, nearestTextures);
  }, [engineRef, nearestTextures, sharedEngineGeneration]);
  // So are the Textures' own sampler settings, which every Material samples them with.
  useEffect(() => {
    const engine = engineRef.current;
    if (engine) setTextureSamplers(engine, textureSamplers(assetRegistry?.list() ?? []));
  }, [engineRef, assetRegistry, registryEpoch, sharedEngineGeneration]);
  // Texture Size gives a Texture's size in the game, also where the editor loads a smaller one (Editor Texture LOD, or a
  // Downsample that no encode has applied yet).
  useEffect(() => {
    const engine = engineRef.current;
    if (engine) setTextureSizes(engine, shippedTextureSizes(assetRegistry?.list() ?? []));
  }, [engineRef, assetRegistry, registryEpoch, sharedEngineGeneration]);
  // A lost context means memory pressure: Play releases the editor's views on that Engine from then on.
  useEffect(() => {
    const engine = engineRef.current;
    return engine ? watchEditorViewsContextLoss(engine) : undefined;
  }, [engineRef, sharedEngineGeneration]);

  // The next session's game worker, with the open Scene's physics engine, loads on idle time once a project is open
  // and again after each session ends, so Play never waits for it; not while a Scene viewport loads (a rebuild after
  // Stop), which it would slow. A closed project ends it.
  useEffect(() => {
    if (!projectOpen || !sessionOwner.canStart() || sceneViewportLoading) return;
    return onIdle(() => {
      prewarmGameWorker();
      const { sceneDocuments: scenes, activeDocumentId: active } = playRequestInputsRef.current;
      if (scenes.some((document) => document.content)) {
        preloadPrewarmedGameWorkerPhysics(playPhysicsFromOpenDocuments(scenes, active).physicsWorld, editorHavokWasmUrl());
      }
    });
  }, [projectOpen, sessionOwner, sessionState, sceneViewportLoading]);
  useEffect(() => {
    if (!projectOpen) disposePrewarmedGameWorker();
  }, [projectOpen]);
  useEffect(() => () => disposePrewarmedGameWorker(), []);

  useEffect(() => {
    const mount = ++providerMountRef.current;
    return () => {
      queueMicrotask(() => {
        if (providerMountRef.current !== mount) return;
        simulationRef.current?.discardChanges("Simulation host closed; changes discarded.");
        void sessionOwner.stop().then(async (result) => {
          if (result) await result.released;
          if (!sessionOwner.canStart()) return;
          releasePlaySources();
          const simulation = simulationRef.current;
          simulationRef.current = null;
          simulation?.dispose(false);
          if (sessionOwner.getSnapshot().quarantined) return;
          projectEngine.dispose();
          ownedEngineRef.current = null;
          engineRef.current = null;
        });
      });
    };
  }, [projectEngine, sessionOwner, releasePlaySources, ownedEngineRef, engineRef]);

  useEffect(() => {
    if (sessionOwner.canStart()) {
      releasePlaySources();
      // A Play Blocked prompt belongs to the preparation that just ended.
      setPlayBlockedOpen(false);
      setEncodeQueuePauseReason("play", false);
      if (sessionState.mode === null) {
        setPlayOpen(false);
        preparingRef.current = false;
        setPreparing(false);
        setPrepareState(null);
      }
    }
  }, [sessionOwner, sessionState, releasePlaySources]);

  const registerSimulationViewport = useCallback((viewport: SimulationViewport) => {
    simulationViewports.current.set(viewport.documentId, viewport);
    setSimulationViewportRevision((revision) => revision + 1);
    return () => {
      if (simulationViewports.current.get(viewport.documentId) !== viewport) return;
      simulationViewports.current.delete(viewport.documentId);
      setSimulationViewportRevision((revision) => revision + 1);
      if (simulationRef.current?.viewport === viewport) void sessionOwner.stop(simulationRef.current.ticket);
    };
  }, [sessionOwner]);

  /** Play or Simulation ended because a Scene viewport did not release: nothing can run until a reload, so say why. */
  const showViewportNotReleased = useCallback((mode: GameSessionTicket["mode"], error: unknown) => {
    const title = mode === "simulate" ? "Simulation Failed" : "Play Failed";
    const reason = `A Scene Viewport was not released. Reload the editor before starting another session. ${error instanceof Error ? error.message : String(error)}`;
    appendLog(`${title}: ${reason}`);
    setPrepareState(null);
    setPlayFailure({ title, reason });
  }, [appendLog]);

  /**
   * Preview Build always, and Play when it does not keep them (`keepEditorViewsForPlay`: Drop Editor World During
   * Simulation and Play, a lost context), release every open Scene viewport's authoring Scene, as such a Simulation
   * releases its own: their GPU memory (shadow maps, probe cubes) is then never held beside the game's. Stop rebuilds
   * them. Play, on the same Engine, takes over the textures it shares with them; Preview Build's own Engine takes none.
   * Otherwise Play keeps them, paused (`editorViewsPaused`), and Stop shows them again at once. False when the session
   * ended or the release failed.
   */
  const releaseSceneViewports = useCallback(async (ticket: GameSessionTicket): Promise<boolean> => {
    // A viewport opened since an earlier release of this session's preparation is released too.
    const viewports = [...simulationViewports.current.values()].filter((viewport) => !releasedViewportsRef.current.includes(viewport));
    if (!viewports.length) return true;
    releasedViewportsRef.current.push(...viewports);
    const handOverTextures = ticket.mode === "play";
    const release = Promise.all(viewports.map((viewport) => viewport.suspend({ handOverTextures }))).then(() => undefined);
    sessionOwner.holdRelease(ticket, release.then(() => ({ quarantined: false }), () => ({ quarantined: true })));
    try {
      await sessionOwner.awaitCurrent(ticket, release);
      return true;
    } catch (error) {
      if (sessionOwner.isCurrent(ticket)) {
        sessionOwner.fail(ticket, error, true);
        // Preview Build says so in its own dialog.
        if (ticket.mode === "play") showViewportNotReleased(ticket.mode, error);
      }
      return false;
    }
  }, [sessionOwner, showViewportNotReleased]);
  /** The release a Play preparation started beside its content (`requestPlay`), which its launch then awaits. */
  const playViewportReleaseRef = useRef<{ ticket: GameSessionTicket; released: Promise<boolean> } | null>(null);

  /** Rebuild the Scene viewports a session released that are still open. */
  const restoreReleasedViewports = useCallback(() => {
    for (const viewport of releasedViewportsRef.current.splice(0)) {
      if (simulationViewports.current.get(viewport.documentId) === viewport) viewport.restore();
    }
  }, []);

  useEffect(() => {
    // A game that halted (a fatal diagnostic) ends its session while its presentation stays up for Stop.
    if (playOpen || !sessionOwner.canStart()) return;
    markPlayStopPhase("idleMs");
    if (!releasedViewportsRef.current.length) return;
    // As for Simulation: a quarantined release leaves them released.
    if (sessionState.quarantined) { releasedViewportsRef.current.length = 0; return; }
    markPlayStopPhase("editorRestoreStartMs");
    restoreReleasedViewports();
  }, [playOpen, sessionOwner, sessionState, restoreReleasedViewports]);

  useEffect(() => {
    const simulation = simulationRef.current;
    if (!simulation || !sessionOwner.canStart()) return;
    simulationRef.current = null;
    simulation.dispose(!sessionState.quarantined);
    setSimulationHost(null);
  }, [sessionOwner, sessionState]);

  const presentPlay = useCallback(
    async (options?: PlayOptions & { scripts?: ScriptBundleEntry[] }) => {
      // Only the preparation that still owns the session presents it: a ticket stopped meanwhile
      // (device loss, its source document closed) released the sources this launch would use.
      const ticket = sessionTicketRef.current;
      const launchable = () => Boolean(ticket && sessionOwner.isCurrent(ticket) && ticket.mode !== "preview" &&
        sessionOwner.getSnapshot().lifecycle === "preparing");
      if (!ticket || !launchable()) return;
      // Simulation released its own viewport while it prepared; Play released them beside its content, if at all.
      if (ticket.mode === "play") {
        const started = playViewportReleaseRef.current;
        if (started?.ticket === ticket && (!await started.released || !await releaseSceneViewports(ticket) || !launchable())) return;
      }
      markPlayBootPhase("viewportsReleasedMs");
      if (!ensureEngine()) {
        appendLog("Play failed: could not create Engine.");
        sessionOwner.fail(ticket, "Play could not create Engine.");
        releasePlaySources();
        return;
      }
      setEncodeQueuePauseReason("play", true);
      setInjectThrow(Boolean(options?.injectFixtureThrow));
      if (options?.scripts) setScripts(options.scripts);
      if (ticket.mode === "simulate") setSimulationHost(simulationRef.current?.viewport.host ?? null);
      setPlayOpen(true);
    },
    [appendLog, ensureEngine, sessionOwner, releasePlaySources, releaseSceneViewports],
  );
  const launchPlay = useCallback(
    (options?: PlayOptions & { scripts?: ScriptBundleEntry[] }) => { void presentPlay(options); },
    [presentPlay],
  );

  const showPreviewReport = useCallback((entries: SessionReportEntry[]) => {
    setDropped(0);
    setReportEntries(entries);
    setReportOpen(true);
  }, []);
  const {
    previewOpen,
    previewSrc,
    previewIframeRef,
    previewError,
    previewPhase,
    previewFailure,
    previewCanCancel,
    closePreview,
    registerPreviewBeforeStop,
    requestPreviewBuild,
    cancelPreviewPreparation,
    onPreviewDetached,
  } = usePreviewBuild({
    sessionOwner,
    sessionTicketRef,
    sessionSourceDocumentRef,
    preparingRef,
    playRequestInputsRef,
    saveAll,
    getAuthoringLock,
    exportGameArtifact,
    setPreparing,
    setPlayOpen,
    setSessionPlayScene,
    setStartupAlertOpen,
    setUnsavedPrompt,
    appendLog,
    showPreviewReport,
    loadSaveGameDefinition,
    playFromScene,
    traceByteBudget: appSettings.traceByteBudget,
    projectOpen,
    releaseSceneViewports,
  });

  const requestPlay = useCallback(
    async (options?: PlayOptions) => {
      const simulating = options?.mode === "simulate";
      if (previewBuild && !simulating) {
        await requestPreviewBuild(options?.saveChoice === "save");
        return;
      }
      if (!sessionOwner.canStart() || preparingRef.current) return;
      // An editor operation holds the documents (a Pull until its files are reloaded): the content is about to change.
      const authoring = getAuthoringLock();
      if (authoring.readOnly) {
        appendLog(`${simulating ? "Simulation" : "Play"} did not start: ${authoring.reason}.`);
        setPlayFailure({ title: `${simulating ? "Simulation" : "Play"} Could Not Start`, description: "The documents are read-only.",
          reason: readOnlyRefusal(authoring.reason) });
        return;
      }
      // Read at call time (see playRequestInputsRef); shadows the render values.
      const {
        activeDocumentId, assetRegistry, dirtyDocuments, unsavedAssets, extensionService, graphsNeedCompile,
        projectDirty, projectDocument, sceneDocuments,
        hasStartupScene,
        openPlaySceneGuid,
        openPlaySceneDocumentId,
      } = playRequestInputsRef.current;
      const simulationTarget = simulating ? simulationSceneDocument(sceneDocuments, activeDocumentId) : null;
      const simulationViewport = simulationTarget ? simulationViewports.current.get(simulationTarget.id) : undefined;
      if (simulating && (!simulationTarget || !simulationViewport)) {
        appendLog("Open a world Scene and its Scene Viewport to simulate.");
        setPlayFailure({ title: "Simulation Could Not Start", description: "Simulation runs in an open Scene Viewport.",
          reason: "Open a world Scene and its Scene Viewport, then press Simulate." });
        return;
      }
      if (!simulating && (
        !playIsEnabled(sceneDocuments, activeDocumentId, {
          playFromScene,
          hasStartupScene,
        })
      )) {
        if (!hasStartupScene) setStartupAlertOpen(true);
        return;
      }
      pendingPlayOptionsRef.current = options;
      const inject = Boolean(options?.injectFixtureThrow);
      // Play Without Saving runs the open in-memory documents as they are.
      const skipSave = simulating || options?.saveChoice === "skip";
      // Never-saved new assets are listed and saved like dirty documents; Play Without Saving reads them from memory.
      const dirtyLabels = unsavedWorkLabels({ dirtyDocuments, unsavedAssets, projectDirty });
      const plan = planPlayPreviewPrepare({
        dirtyDocuments: skipSave ? [] : dirtyLabels.map((label) => ({ label })),
        scriptsStale: graphsNeedCompile,
      });

      const dirtyNames = plan.action === "prepare" ? plan.dirtyNames : dirtyLabels;
      // Ask before writing anything to disk.
      if (!skipSave && options?.saveChoice !== "save" && dirtyNames.length > 0) {
        setUnsavedPrompt({ dirtyNames, previewBuild: false, options });
        return;
      }

      const ticket = sessionOwner.begin(simulating ? "simulate" : "play");
      if (!ticket) return;
      sessionTicketRef.current = ticket;
      beginPlayBootTimings();
      // Normally ready since the editor went idle; otherwise it loads while the content is prepared.
      prewarmGameWorker();
      markPlayBootPhase("workerReadyMs");
      // Kept, the editor's Scene viewports only pause (`editorViewsPaused`); with Drop Editor World During Simulation And
      // Play they are released, Play's beside the content's preparation once its saves are written.
      const keepViews = keepEditorViewsForPlay(engineRef.current, appSettings.dropEditorWorldDuringPlay);
      const releaseViewports = !simulating && !keepViews;
      playViewportReleaseRef.current = null;
      sessionSourceDocumentRef.current = simulating ? simulationTarget?.id ?? null : playFromScene ? openPlaySceneDocumentId : null;
      pendingScriptsRef.current = null;
      let presentationRequested = false;
      /** The open graphs' own problems, checked beside the content's preparation. */
      let graphsChecked: Promise<readonly GraphCheck[]> | null = null;
      if (!simulating) setSimulationAssetGuids(undefined);
      const current = <T,>(pending: Promise<T>) => sessionOwner.awaitCurrent(ticket, pending);
      preparingRef.current = true;
      setPreparing(true);
      try {
        if (simulating && simulationTarget && simulationViewport) {
          setPrepareState({ phase: "compiling", dirtyNames: [] });
          const simulation = await SimulationSession.prepare({
            ticket, viewport: simulationViewport, source: { lockAuthoringWrites, beginSimulationDocument }, backingStorage: createSaveGameStorage(),
            keepChanges: simulationDefaultsFromSettings(appSettings.debuggerDefaults).keepChanges,
          });
          if (!sessionOwner.isCurrent(ticket)) { simulation.dispose(false); return; }
          simulationRef.current = simulation;
          setSimulationAssetGuids((assetRegistry?.list() ?? []).map(asset => asset.header.guid));
          setActiveDocument(simulation.baseline.id);
        }
        if (plan.action === "prepare") {
          setPrepareState({
            phase: plan.needsSave ? "saving" : "compiling",
            dirtyNames: plan.dirtyNames,
          });
          if (plan.needsSave) {
            const outcome = await current(saveAll("play"));
            if (outcome !== "saved") {
              setPrepareState(null);
              // A document someone else has locked stays unsaved: Save Failed says Play did not start.
              return;
            }
          }
          setPrepareState({
            phase: "compiling",
            dirtyNames: plan.dirtyNames,
          });
        }

        if (!assetRegistry || !projectDocument) throw new Error("No project catalog is available.");
        const baselineScene = simulating && simulationRef.current
          ? playSceneFromOpenDocuments([simulationRef.current.baseline], simulationRef.current.baseline.id) : null;
        const effectiveGuid = resolvePreviewStartupGuid({
          playFromScene: simulating || playFromScene,
          openSceneGuid: baselineScene ? canonicalPlaySceneGuid(baselineScene, path => assetRegistry.getByPath(path)?.header.guid ?? null) : openPlaySceneGuid,
          startupSceneGuid: projectDocument.settings.startupSceneGuid ?? null,
        });
        if (!effectiveGuid) { setStartupAlertOpen(true); return; }
        // Not awaited here: a release that fails or ends with the session leaves the launch below to stop.
        if (releaseViewports) playViewportReleaseRef.current = { ticket, released: releaseSceneViewports(ticket) };
        releasePlaySources();
        const lifetime = new AbortController();
        const sourceSignal = AbortSignal.any([lifetime.signal, ticket.signal]);
        playSourceLifetimeRef.current = lifetime;
        const sourceDocuments = getOpenDocuments().map(document => ({
          ...(simulationRef.current?.baseline.id === document.id ? simulationRef.current.baseline : document),
        }));
        // An open Scene names its physics world now; a closed one once it is prepared below.
        const effectivePath = assetRegistry.getByGuid(effectiveGuid)?.path;
        const openScene = sourceDocuments.find((document) => document.ref.kind === "scene" && document.ref.path === effectivePath);
        if (openScene?.content) {
          preloadPrewarmedGameWorkerPhysics(playPhysicsFromOpenDocuments([openScene], openScene.id).physicsWorld, editorHavokWasmUrl());
        }
        const registryGeneration = typeof assetRegistry.generation === "number" ? assetRegistry.generation : -1;
        const strongProjectStorage =
          typeof assetRegistry.storageFor === "function" &&
          assetRegistry.storageFor("project")?.hasStrongSourceRevisions === true;
        let verifiedRevisions: Map<string, string>;
        if (strongProjectStorage && registryGeneration >= 0) {
          const cached = verifiedPlayRevisionsRef.current;
          if (cached && cached.registry === assetRegistry && cached.generation === registryGeneration) {
            verifiedRevisions = cached.map;
          } else {
            verifiedRevisions = new Map();
            verifiedPlayRevisionsRef.current = { registry: assetRegistry, generation: registryGeneration, map: verifiedRevisions };
          }
        } else {
          verifiedRevisions = new Map();
        }
        const sourceHost: PlayAssetSourceHost = {
          registry: assetRegistry,
          documentOverrides: playDocumentOverrides(assetRegistry, sourceDocuments),
          project: projectDocument,
          // What a session released stays cached by revision, so the next Play reads only what changed.
          createScope: (owner) => createAssetLoadScope(owner, { keep: true }),
          // Reuse verified revisions across Play launches while the registry generation holds on strong storage.
          verifiedRevisions,
          // Editor Play and Simulation compile with the breakpoint check and the graph debugger's probes,
          // each a null check per node while nothing is set or followed. Preview Build and exports compile neither.
          traceExecution: true,
          compile: (required, storedDocuments) => compileGameScripts(required, sourceDocuments, projectDocument, { traceExecution: true, storedDocuments, checkAnimGraphs: true }),
          checkContent: checkPlayContent,
          // Workspace Trust, read at each acquisition: Play, Simulate and every Scene, Class or preload slot of the session.
          assertTrustGatedNodesAllowed: (findings) => extensionService.assertTrustGatedNodesAllowed(findings),
          offExtensionWith: (ref) => extensionService.offExtensionWith(ref),
          // An opened Scene's reverb is baked in memory until a Save writes it to the file.
          stagedSceneReverb: stagedSceneAudioReverb,
        };
        playSourceHostRef.current = sourceHost;
        // The extension libraries and the Save Game configuration need none of the content, so they prepare beside it.
        // Linked from the files as they are now, so edits made in another editor play too, for this
        // editor's platform; extension assets open in tabs play with their unsaved values.
        const openExtensionAssets = new Map(getOpenDocuments().flatMap((doc) =>
          isExtensionDocumentKind(doc.ref.kind) && doc.content && typeof doc.content === "object"
            ? [[doc.ref.path, doc.content as Record<string, unknown>] as const] : []));
        const libraries = extensionService.gameLibraries(
          { platform: editorBuildPlatform(), editor: true },
          projectDocument.settings.extensionOverrides, projectDocument.settings.extensionSettings,
          (path) => openExtensionAssets.get(path));
        const prepareSaveGame = () => prepareSaveGameConfiguration({
          storage: simulating ? simulationRef.current?.storage : undefined,
          projectId: playRequestInputsRef.current.projectGuid,
          settings: projectDocument.settings.saveGame,
          loadDefinition: loadSaveGameDefinition,
        });
        // Wipe on Play resets the preview saves: that waits until the content has prepared, so a Play that fails or is
        // stopped before then keeps them.
        const saveGame = projectDocument.settings.saveGame?.wipeOnPlay ? null : prepareSaveGame();
        // Awaited below, after the content: a failure there comes first, and these are then moot.
        void libraries.catch(() => undefined);
        void saveGame?.catch(() => undefined);
        graphsChecked = checkOpenGraphs().catch((error: unknown) => {
          console.error("[compile] could not check the open graphs", error);
          return [];
        });
        const projectAssets = requiredProjectAssets(assetRegistry, projectDocument);
        const { prepared, persistent } = await acquirePlayStartupSources(sourceHost, effectiveGuid, projectAssets,
          { consumer: `Play ${describePlayAssetForMessage(assetRegistry, effectiveGuid)}`, signal: sourceSignal });
        markPlayBootPhase("sourcesAcquiredMs");
        if (!sessionOwner.isCurrent(ticket) || playSourceHostRef.current !== sourceHost) {
          persistent?.release();
          prepared.release();
          throw new DOMException("Session changed during Play preparation", "AbortError");
        }
        if (persistent) playSourceSetsRef.current.add(persistent);
        playSourceSetsRef.current.add(prepared);
        initialPlaySourceRef.current = prepared;
        const { game } = prepared;
        const scene = game.scenes.get(effectiveGuid);
        if (!scene) throw new Error(`${describePlayAssetForMessage(assetRegistry, effectiveGuid)} did not produce a Scene document.`);
        preloadPrewarmedGameWorkerPhysics(playPhysicsFromSceneSettings(scene.settings).physicsWorld, editorHavokWasmUrl());
        const nextScripts = game.scripts;
        const nextDiagnostics: Diagnostic[] = [...prepared.diagnostics];
        const marked = <T,>(phase: "librariesMs" | "inputAssetsMs" | "saveGameMs", pending: Promise<T>) =>
          pending.then((value) => { markPlayBootPhase(phase); return value; });
        const [nextLibraries, nextInputAssets, nextSaveGame] = await current(Promise.all([
          marked("librariesMs", libraries),
          marked("inputAssetsMs", collectPlayInputAssets(prepared.game.decodedPayloads)),
          marked("saveGameMs", saveGame ?? prepareSaveGame()),
        ]));
        // Published together, so every Play consumer renders the prepared session once.
        if (persistent) setSessionSources(persistent.sources);
        setSessionPlayScene({ sceneAssetGuid: effectiveGuid, scene, path: assetRegistry.getByGuid(effectiveGuid)?.path });
        setExtensionLibraries(nextLibraries);
        setScripts(nextScripts);
        setDiagnostics(nextDiagnostics);
        // The problems of every open graph show on its nodes too, after the list above took the place of this document's.
        revealDiagnostics(await current(graphsChecked));
        playContentActions.setPrepared(preparedPlayContent(prepared, {
          registry: assetRegistry,
          settings: projectDocument.settings,
          sceneGuid: effectiveGuid,
          // Working documents count as the Play closure counts them: a query added since the last save ships too.
          documentOverrides: sourceHost.documentOverrides,
        }));
        setPlayInputAssets(nextInputAssets);
        playContentActions.setAudioAndNavigation(playAudioAndNavigation(prepared, effectiveGuid));
        setPlayAudioSourceLoader(() => async ({ assetGuid, chunkId }: Parameters<PlayAudioSourceLoader>[0]) => {
          for (const entry of playSourceSetsRef.current) {
            const bytes = entry.audioChunks.get(assetGuid)?.get(chunkId);
            if (bytes) return bytes;
          }
          throw new Error(`${describePlayAssetForMessage(assetRegistry, assetGuid)} (${chunkId}) is not prepared for an active consumer.`);
        });
        setPlaySaveGame(nextSaveGame);
        setPrepareState(null);

        if (!inject && projectHasBlockingErrors(nextDiagnostics)) {
          const wording = playBlockedWording(nextDiagnostics, prepared.contentDiagnostics);
          if (simulating) {
            // Simulation has no Play Anyway: the dialog lists what to fix.
            appendLog(wording.simulationLog);
            setAssetProblems({ simulating, diagnostics: nextDiagnostics, description: wording.simulationDescription });
            return;
          }
          pendingScriptsRef.current = nextScripts;
          setBlockedWording(wording);
          setBlockedDiagnostics(nextDiagnostics);
          setPlayBlockedOpen(true);
          return;
        }

        if (simulating) {
          setPrepareState({ phase: "releasing", dirtyNames: [] });
          await simulationRef.current!.suspendAuthoring(sessionOwner, { release: !keepViews });
        }
        setPrepareState(null);
        presentationRequested = true;
        markPlayBootPhase("contentPreparedMs");
        launchPlay({ injectFixtureThrow: inject, scripts: nextScripts });
      } catch (error) {
        if (!sessionOwner.isCurrent(ticket)) {
          // `suspendAuthoring` ended the Simulation itself, where Play's release has already said why.
          if (simulating && sessionOwner.owns(ticket) && sessionOwner.getSnapshot().quarantined) showViewportNotReleased(ticket.mode, error);
          return;
        }
        const failure = `${simulating ? "Simulation" : "Play"} preparation failed`;
        const assets = playRequiredAssetErrorOf(error);
        if (assets) {
          // Each problem names its asset and what uses it; Compiler Results and the dialog go to it.
          const { diagnostics } = assets;
          for (const problem of diagnostics) appendLog(`${failure}: ${problem.message}`);
          setDiagnostics(diagnostics);
          setAssetProblems({ simulating, diagnostics });
        } else {
          const reason = error instanceof Error ? error.message : String(error);
          appendLog(`${failure}: ${reason}`);
          // With no Output Log window visible, the log line alone would go unseen.
          if (!outputLogWindowVisible()) setPlayFailure({
            title: simulating ? "Simulation Failed" : "Play Failed", reason,
            sources: assetRegistry ? playFailureDiagnostics(error, assetRegistry) : undefined,
          });
        }
        if (graphsChecked) void graphsChecked.then(revealDiagnostics);
        setPrepareState(null);
        setScripts([]);
        setExtensionLibraries([]);
      } finally {
        if (sessionOwner.owns(ticket)) {
          preparingRef.current = false;
          setPreparing(false);
          if (!presentationRequested && !pendingScriptsRef.current) void sessionOwner.stop(ticket);
        }
      }
    },
    [
      appendLog,
      outputLogWindowVisible,
      launchPlay,
      playFromScene,
      sessionOwner,
      previewBuild,
      requestPreviewBuild,
      appSettings.debuggerDefaults,
      appSettings.dropEditorWorldDuringPlay,
      releasePlaySources,
      releaseSceneViewports,
      showViewportNotReleased,
      engineRef,
      setDiagnostics,
      revealDiagnostics,
      checkOpenGraphs,
      loadSaveGameDefinition,
      playContentActions,
      playSourceLifetimeRef,
      playSourceHostRef,
      playSourceSetsRef,
      initialPlaySourceRef,
      setSessionSources,
      beginSimulationDocument,
      collectPlayInputAssets,
      compileGameScripts,
      checkPlayContent,
      createAssetLoadScope,
      getAuthoringLock,
      getOpenDocuments,
      lockAuthoringWrites,
      saveAll,
      setActiveDocument,
      stagedSceneAudioReverb,
    ],
  );

  const requestSimulate = useCallback(() => requestPlay({ mode: "simulate", saveChoice: "skip" }), [requestPlay]);

  useEffect(() => {
    if (!isTestModeEnabled()) return;
    const host = globalThis as typeof globalThis & {
      __hapticSimulationTest?: { start: () => Promise<void>; stop: () => Promise<unknown>; state: () => GameSessionState };
    };
    host.__hapticSimulationTest = { start: requestSimulate, stop: () => sessionOwner.stop(), state: sessionOwner.getSnapshot };
    return () => { delete host.__hapticSimulationTest; };
  }, [requestSimulate, sessionOwner]);

  const handleClose = useCallback(
    (result: PlaySessionResult, ticket?: GameSessionTicket) => {
      if (ticket && sessionOwner.getSnapshot().generation !== ticket.generation) return;
      playSourceLifetimeRef.current?.abort();
      markPlayStopPhase("overlayClosedMs");
      setPlayOpen(false);
      setSessionPlayScene(null);
      const showReport = ({ diagnostics, droppedDiagnostics }: Pick<PlaySessionResult, "diagnostics" | "droppedDiagnostics">) => {
        setDropped(droppedDiagnostics);
        setReportEntries(diagnostics);
        if (diagnostics.length > 0 && !automatedSessionReportingHeld()) setReportOpen(true);
      };
      showReport(result);
      const { generation } = sessionOwner.getSnapshot();
      void result.lateDiagnostics?.then((late) => {
        if (late && sessionOwner.getSnapshot().generation === generation) showReport(late);
      });
      setLastRuntimeMode(result.runtimeMode);
      publishPlaySessionClosed(result);
      appendLog(`Play ended (${result.runtimeMode})`);
      // Released Scene viewports rebuild once Play's view has released its own, while its worker still runs End Play.
      void result.viewReleased.then((confirmed) => {
        if (!confirmed || !releasedViewportsRef.current.length) return;
        markPlayStopPhase("editorRestoreStartMs");
        restoreReleasedViewports();
      });
      void result.released.then(({ textureCountAfter, textureLeak, quarantined, textureLeakDetail }) => {
        if (quarantined) appendLog("Game resources did not confirm release. Reload the editor before starting another session.");
        appendLog(
          `Play textures ${result.textureCountBefore}→${textureCountAfter}`,
        );
        if (textureLeak && !quarantined) {
          appendLog(
            `Texture leak detected: ${result.textureCountBefore} → ${textureCountAfter}${textureLeakDetail ? `: ${textureLeakDetail}` : ""}`,
          );
        }
      });
      void result.lastTrace.then((trace) => {
        if (trace) void openRecordedTrace(trace, { keep: appSettings.tracesKept });
      });
    },
    [appSettings.tracesKept, appendLog, openRecordedTrace, sessionOwner, playSourceLifetimeRef, restoreReleasedViewports],
  );

  // Built after the value below; read when a source is opened, so it is always the latest.
  const sourceNavigationRef = useRef<SessionReportNavigationHost | null>(null);
  const sourceOpenCount = useRef(0);
  const openSessionSource = useCallback(
    (entry: Parameters<typeof navigateToSessionReportEntry>[0]): Promise<SessionReportNavigationResult> => {
      const host = sourceNavigationRef.current;
      return host
        ? navigateToSessionReportEntry(entry, host)
        : Promise.resolve({ opened: false, message: "The editor is not ready to open it yet." });
    },
    [],
  );
  const openPlayFailureSource = useCallback(async (title: string, source: Diagnostic) => {
    setPlayFailure(null);
    const opening = openSessionSource(source);
    const request = sourceOpenCount.current;
    const result = await opening;
    if (result.opened || request !== sourceOpenCount.current) return;
    // A Scene or Scene Layer that does not open has a dialog of its own; anything else would fail unseen.
    const type = sourceNavigationRef.current?.findAsset(source.assetGuid)?.type;
    if (type !== "Scene" && type !== "SceneLayer") setPlayFailure({ title, description: "The cause could not be opened.", reason: result.message });
  }, [openSessionSource]);
  // A paused session opens its source, if the error names one. Stable, so the memoized overlay skips this provider's renders.
  const onPausedAt = useCallback((cause: SessionPauseCause) => {
    if (!cause.assetGuid) return;
    void openSessionSource({ severity: cause.code === BREAKPOINT_PAUSE_CODE ? "info" : "error", ...cause });
  }, [openSessionSource]);
  // The Profiler's Scripts view opens an entry's graph the same way.
  const diagnosticResults = useDiagnosticResultsStore();
  useEffect(() => {
    if (!diagnosticResults) return;
    diagnosticResults.setSourceOpener(async (location) => {
      const result = await openSessionSource({ severity: "info", code: "editor.profilerScript", message: "Profiled Script", ...location });
      return result.opened ? null : result.message;
    });
    return () => diagnosticResults.setSourceOpener(null);
  }, [diagnosticResults, openSessionSource]);
  useEffect(() => {
    if (!diagnosticResults) return;
    diagnosticResults.traces = { list: listRecentTraces, open: openTraceDocument };
    return () => { diagnosticResults.traces = null; };
  }, [diagnosticResults, listRecentTraces, openTraceDocument]);
  /** Each trace is kept as its recording ends, so a session can record several; the last one opens when it stops. */
  const { tracesKept } = appSettings;
  const keepTrace = useCallback((trace: TracePayload) => {
    void saveRecordedTrace(trace, { keep: tracesKept }).then(
      () => diagnosticResults?.noteTraceSaved(),
      (error: unknown) => appendLog(`The trace could not be saved: ${error instanceof Error ? error.message : String(error)}`),
    );
  }, [appendLog, diagnosticResults, saveRecordedTrace, tracesKept]);
  const value = useMemo<PlayContextValue>(
    () => ({
      sessionState,
      sessionOwner,
      requestSimulate,
      canSimulate,
      simulationUnavailableReason,
      simulationDocumentId,
      registerSimulationViewport,
      playing,
      preparing,
      editorViewsPaused,
      requestPlay,
      canPlay,
      startupSceneAdvice: startupAdvice,
      previewBuild,
      setPreviewBuild,
      playFromScene,
      setPlayFromScene,
      pauseOnPlay,
      setPauseOnPlay,
      launchPlay,
      registerSharedEngine,
      ensureSharedEngine: ensureEngine,
      sharedEngineGeneration,
      registerScheduler,
      sceneViewportLoading,
      reportSceneViewportLoading,
      focusedNodeId,
      clearFocusedNode: () => setFocusedNodeId(null),
      appendLog,
      openSessionSource,
      reportLocationSources,
    }),
    [
      sessionState,
      sessionOwner,
      requestSimulate,
      canSimulate,
      simulationUnavailableReason,
      simulationDocumentId,
      registerSimulationViewport,
      playing,
      preparing,
      editorViewsPaused,
      requestPlay,
      canPlay,
      startupAdvice,
      previewBuild,
      setPreviewBuild,
      playFromScene,
      setPlayFromScene,
      pauseOnPlay,
      setPauseOnPlay,
      launchPlay,
      registerSharedEngine,
      ensureEngine,
      sharedEngineGeneration,
      registerScheduler,
      sceneViewportLoading,
      reportSceneViewportLoading,
      focusedNodeId,
      appendLog,
      openSessionSource,
      reportLocationSources,
    ],
  );

  // The running game's registry lists: rebuilt when the registry changes, not
  // on every render of this provider, and only while a game is open.
  const registryViews = useMemo(() => {
    if (!playOpen) return null;
    void registryEpoch; // Registry headers mutate without replacing the registry.
    return playRegistryViews(assetRegistry?.list() ?? []);
  }, [assetRegistry, playOpen, registryEpoch]);

  // Session report rows and a Simulation paused on an error open their source the same way.
  const sessionReportNavigationHost: SessionReportNavigationHost = {
    openCount: sourceOpenCount,
    findAsset: reportLocationSources.findAsset,
    currentFocus: () => focusDiagnostic,
    setFocusDiagnostic,
    setFocusedNodeId,
    openDocument,
    isDocumentOpen: (id) =>
      getOpenDocuments().some((doc) => doc.id === id && doc.content !== null),
    setActiveDocument,
    setSceneMode,
    requestDocumentFocus,
    log: appendLog,
  };
  sourceNavigationRef.current = sessionReportNavigationHost;

  const gamePresentation = playOpen && !previewOpen && engineRef.current && sessionTicketRef.current && sessionTicketRef.current.mode !== "preview" ? (
          <PlayOverlay
            treeClassTitle={reportLocationSources.classTitle}
            sessionOwner={sessionOwner}
            sessionTicket={sessionTicketRef.current}
            simulationSaveStorage={simulationRef.current?.storage}
            simulationSession={simulationRef.current ?? undefined}
            simulationAssetGuids={simulationAssetGuids}
            embedded={sessionTicketRef.current.mode === "simulate"}
            sharedEngine={engineRef.current}
            injectFixtureThrow={injectThrow}
            scripts={scripts}
            extensionLibraries={extensionLibraries}
            physics={presentedPlay?.physics}
            sceneAssetGuid={playSceneGuid}
            scene={presentedPlay?.scene}
            project={playProject}
            saveGame={playSaveGame}
            gameInstanceClass={projectDocument?.settings.gameInstanceClass ?? undefined}
            // Each content field is the overlay prop of the same name; `satisfies` rejects a field
            // that is not, which the spread alone would drop without an error.
            {...(playContent satisfies Pick<PlayOverlayProps, keyof PlayContent>)}
            sceneCatalog={registryViews?.sceneCatalog}
            classAssetGuids={registryViews?.classAssetGuids}
            consoleCommands={registryViews?.consoleCommands}
            audioAssetGuids={registryViews?.audioAssetGuids}
            getAssetLoadState={getAssetLoadState}
            onAssetFailuresForgotten={onAssetFailuresForgotten}
            getSourceControls={mergedSourceControls}
            acquireSceneSources={acquireSceneSources}
            acquireAssetSources={acquireAssetSources}
            initialSourcesCurrent={initialSourcesCurrent}
            releaseInitialSources={releaseInitialSources}
            sessionSources={sessionSources}
            cookComplexCollision={cookPlayComplexCollision}
            loadAudioSourceBytes={playAudioSourceLoader}
            postProcessingEnabled={postProcessingEnabled}
            hardwareScalingLevel={hardwareScalingLevel}
            pauseOnPlay={pauseOnPlay}
            playToolbar={appSettings.debuggerDefaults.playToolbar}
            pauseOnErrors={simulationDefaultsFromSettings(appSettings.debuggerDefaults).pauseOnErrors}
            // A breakpoint stop opens its node like an error does, but is not an error.
            onPlayBreak={setPlayBreak}
            onPausedAt={onPausedAt}
            onTrace={keepTrace}
            audioProjectSettings={projectDocument?.settings.audio}
            inputAssets={playInputAssets}
            focusNavigation={projectDocument?.settings.focusNavigation}
            sceneLayerPostProcessStack={projectDocument?.settings.sceneLayerPostProcessStack}
            sortingLayers={projectDocument?.settings.twoD.sortingLayers}
            pixelsPerUnit={
              resolvePixelsPerUnit(projectDocument?.settings.twoD.pixelsPerUnit)
            }
            collisionPresets={projectDocument?.settings.physics.collisionPresets}
            colorPalettes={projectDocument?.settings.colorPalettes}
            tags={projectDocument?.settings.tags}
            pixelPerfect={projectDocument?.settings.twoD.pixelPerfect === true}
            pixelMatchedCameras={projectDocument ? pixelMatchedCameras(projectDocument.settings.twoD) : false}
            touchMinTargetPx={
              projectDocument?.settings.touchMinTargetPx ?? 44
            }
            frameCap={
              projectDocument?.settings.playFrameCap ?? DEFAULT_PLAY_FRAME_CAP
            }
            garbageCollectionIntervalSeconds={projectDocument?.settings.garbageCollectionIntervalSeconds}
            physicsRate={projectDocument?.settings.physics.physicsRate}
            maxPhysicsStepsPerFrame={projectDocument?.settings.physics.maxPhysicsStepsPerFrame}
            infiniteLoopDetection={
              projectDocument?.settings.infiniteLoopDetection ??
              DEFAULT_INFINITE_LOOP_DETECTION
            }
            loopCount={
              projectDocument?.settings.loopCount ?? DEFAULT_LOOP_COUNT
            }
            playPreview={
              projectDocument?.settings.playPreview ??
              DEFAULT_PLAY_PREVIEW_PROJECT_SETTINGS
            }
            render={renderSettings}
            onClose={handleClose}
          />
  ) : null;

  return (
    <PlayContext.Provider value={value}>
      <SimulationInspectionProvider>
        <SimulationControlsProvider>
        <PlayValueContexts simulationDocumentId={simulationDocumentId} focusedNodeId={focusedNodeId}>
          {children}
        </PlayValueContexts>
        {/* The project card covers the editor until its Engine has started or failed, so Updating Rendering never flashes on open. */}
        {renderingStarting ? null : <EditorRouteReady />}
        {renderingStarting || (projectOpen && (projectEngineState.phase === "failed" || renderingRetryFailure) && !renderingFailureDismissed) ? (
          <ProjectRenderingDialog
            state={renderingRetryFailure
              ? { ...projectEngineState, phase: "failed", error: renderingRetryFailure.error, retryable: renderingRetryFailure.retryable }
              : projectEngineState}
            retrying={renderingRetrying}
            onRetry={() => { void retryRendering(); }}
            onDismiss={() => setRenderingFailureDismissed(true)} />
        ) : null}
        {previewPhase || previewFailure ? (
          <PreparingPreviewDialog
            open
            phase={previewFailure ? previewFailure.phase : previewPhase}
            error={previewFailure?.reason}
            canCancel={previewCanCancel}
            // After a release that failed no session starts until the editor reloads, as the error says.
            onRetry={sessionState.quarantined ? undefined : () => { void requestPreviewBuild(); }}
            onCancel={cancelPreviewPreparation}
          />
        ) : null}
        <AlertDialog open={startupAlertOpen} onOpenChange={setStartupAlertOpen}>
          <AlertDialogContent data-testid="startup-scene-alert">
            <AlertDialogHeader>
              <AlertDialogTitle>Startup Scene Required</AlertDialogTitle>
              <AlertDialogDescription>
                {startupAdvice}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction
                data-testid="startup-scene-alert-ok"
                onClick={() => setStartupAlertOpen(false)}
              >
                OK
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <PlayUnsavedDialog
          open={unsavedPrompt !== null}
          dirtyNames={unsavedPrompt?.dirtyNames ?? []}
          purpose={unsavedPrompt?.previewBuild ? "preview" : "play"}
          onCancel={() => setUnsavedPrompt(null)}
          onChoose={(saveChoice) => {
            const prompt = unsavedPrompt;
            setUnsavedPrompt(null);
            if (!prompt) return;
            if (prompt.previewBuild) void requestPreviewBuild(saveChoice === "save");
            else void requestPlay({ ...prompt.options, saveChoice });
          }}
        />
        {prepareState ? (
          <PlayPrepareDialog
            open
            phase={prepareState.phase}
            dirtyNames={prepareState.dirtyNames}
            title={sessionState.mode === "simulate" ? "Preparing Simulation" : undefined}
            onCancel={() => {
              void sessionOwner.stop(sessionTicketRef.current ?? undefined);
              preparingRef.current = false;
              setPreparing(false);
              setPrepareState(null);
            }}
          />
        ) : null}
        {playFailure ? (
          <PlayFailedDialog
            title={playFailure.title}
            description={playFailure.description}
            reason={playFailure.reason}
            sources={playFailure.sources}
            locationSources={reportLocationSources}
            onNavigate={(source) => void openPlayFailureSource(playFailure.title, source)}
            onClose={() => setPlayFailure(null)}
          />
        ) : null}
        <PlayBlockedDialog
          open={assetProblems !== null}
          diagnostics={assetProblems?.diagnostics ?? []}
          title={assetProblems?.simulating ? "Simulation Could Not Start" : "Play Could Not Start"}
          description={assetProblems?.description ?? "Required assets are missing or cannot be read. Choose a row to go to what uses it."}
          locationSources={reportLocationSources}
          onOpenChange={(open) => { if (!open) setAssetProblems(null); }}
          onNavigate={(d) => {
            setAssetProblems(null);
            void openSessionSource(d);
          }}
        />
        <PlayBlockedDialog
          open={playBlockedOpen}
          diagnostics={blockedDiagnostics}
          title={blockedWording.title}
          description={blockedWording.description}
          locationSources={reportLocationSources}
          onOpenChange={(open) => {
            setPlayBlockedOpen(open);
            if (!open && pendingScriptsRef.current) {
              pendingScriptsRef.current = null;
              void sessionOwner.stop(sessionTicketRef.current ?? undefined);
            }
          }}
          onNavigate={(d) => {
            setPlayBlockedOpen(false);
            pendingScriptsRef.current = null;
            void sessionOwner.stop(sessionTicketRef.current ?? undefined);
            // Opens the asset at the node, open or not, as a Compiler Results row of another asset does.
            void openSessionSource({ ...d, assetGuid: d.assetGuid || parseDocumentId(d.graphId)?.path });
          }}
          onPlayAnyway={() => {
            setPlayBlockedOpen(false);
            const preparedScripts = pendingScriptsRef.current ?? scripts;
            pendingScriptsRef.current = null;
            launchPlay({
              injectFixtureThrow: pendingPlayOptionsRef.current?.injectFixtureThrow,
              scripts: preparedScripts,
            });
          }}
        />
        {sessionTicketRef.current?.mode === "simulate"
          ? simulationHost && gamePresentation ? createPortal(gamePresentation, simulationHost) : null
          : gamePresentation}
        {previewOpen ? (
          <PreviewBuildOverlay
            src={previewSrc}
            treeClassTitle={reportLocationSources.classTitle}
            iframeRef={previewIframeRef}
            onDetached={onPreviewDetached}
            error={previewError}
            onClose={closePreview}
            registerBeforeStop={registerPreviewBeforeStop}
            onTrace={keepTrace}
            onLastTrace={(trace) => void openRecordedTrace(trace, { keep: appSettings.tracesKept })}
            onOutputLog={appendLog}
          />
        ) : null}
        <PreviewSessionReport
          // A game that covers the editor hides the report instead of closing it; it returns when the game stops.
          open={reportOpen && !previewOpen && !(playOpen && sessionTicketRef.current?.mode !== "simulate")}
          entries={reportEntries}
          dropped={dropped}
          onOpenChange={setReportOpen}
          locationSources={reportLocationSources}
          // Rows open their source beside the report; only its own close actions dismiss it.
          onNavigate={(entry) => navigateToSessionReportEntry(entry, sessionReportNavigationHost)}
        />
        {/* Focus marker for Playwright / graph navigation hook. */}
        {focusedNodeId ? (
          <span
            className="sr-only"
            data-testid="focused-graph-node"
            data-node-id={focusedNodeId}
          >
            {focusedNodeId}
          </span>
        ) : null}
        {lastRuntimeMode ? (
          <span
            className="sr-only"
            data-testid="play-last-runtime"
            data-mode={lastRuntimeMode}
          >
            {lastRuntimeMode}
          </span>
        ) : null}
        </SimulationControlsProvider>
      </SimulationInspectionProvider>
    </PlayContext.Provider>
  );
}

