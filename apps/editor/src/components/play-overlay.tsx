import { useDiagnosticResultsStore } from "../context/diagnostic-results-context";
import type { DiagnosticResultsStore } from "../services/diagnostic-results-store";
import type { SimulationSession } from "../services/simulation-session";
import { SimulationRetentionDialog, SimulationRetentionHint } from "./simulation-retention-dialog";
import { SimulationTransformToolbar } from "./simulation-transform-toolbar";
import type { GizmoTool, RuntimeTransformTools } from "@haptic/render";
import { useSimulationInspectionStore } from "../context/simulation-inspection-context";
import { useGraphDebugStore } from "../context/graph-debug-context";
import { usePublishSimulationControls } from "../context/simulation-controls-context";
import { escapeStopsPlay, escapeUnlocksMouse } from "../lib/play-escape";
import { attachDoubleTapStop } from "../lib/play-double-tap";
import { useAppSettings } from "../context/app-settings-context";
import { scaleGizmoLinked, scaleLinkKey, useLinkedScale } from "../lib/linked-scale";
import {
  captureShadowDiagnostics, currentGlobalParameterCatalog, drawOcclusionOverlay, globalParameterDefaults, lightsDebugText, verifyRenderChangeJournal, verifyRetainedOverlayBatches,
  verifyCaptureActorLists, verifyLayerDrawLists, verifyMirrorContentPolls, verifyMirrorFootprintCrops, verifyScopedReadinessProbes, verifySharedOutlineCulls,
  verifyLeanPreparation, drawLayersFullPath, forceClusterRebuilds, verifyLightClusterSlots, verifyMirrorSharedCulls, walkMirrorCullsUnshared,
  verifyKeptOcclusionBuffers, forceOcclusionEveryFrame, drawWholeSpatialGeometry, composeSpatialEffectsApart, displayColorHalfFloat, redrawMirrorReflections, publishGameSceneLoading,
} from "@haptic/render";
import { CopyDetailsButton } from "./scene-loading-dialog";
import { useBlockingSceneLoad } from "../lib/blocking-scene-loads";
import { PLAY_PROBE_KEY, playProbes } from "../services/runtime-probes";
import { beginPlayStopTimings, markPlayBootPhase, snapshotPlayBootTimings, type PlayBootTimings } from "../services/play-boot-timings";
import { clipText } from "../lib/diagnostic-info";
import { formatRuntimeLogLine } from "../lib/output-log-line";
import { formatSceneLoadReport, hostMemoryLine, textureMemoryLine, worldLoadLine } from "../lib/scene-load-report";
import { nextGraphHistory, nextStatGroups, STAT_GROUPS, type StatGroup, type StatsGraphHistory, type TracePayload } from "@haptic/debugger";
import type { GameSceneLoadingState, SpawnableLight } from "@haptic/render";
import type { RenderDiagnostics } from "@haptic/render";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  clampRenderResolution,
  lockedWorldScale,
  nativeSceneLayerScale,
  pixelatedUpscaling,
  playFramebufferFollowsContainer,
  playFramebufferSize,
  resolveRenderingQuality,
  DEFAULT_PLAY_FRAME_CAP,
  DEFAULT_PLAY_PREVIEW_PROJECT_SETTINGS,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  normalizeRenderSettings,
  type PlayFrameCap,
  type PlayPreviewProjectSettings,
  type RenderSettings,
  type AudioProjectSettings,
  type SerializedScene,
  type SerializedSceneLayer,
  type CollisionTriangleMesh,
  type CollisionPreset,
  type ColorPalette,
  type TagRegistry,
} from "@haptic/core";
import { cn } from "@haptic/ui/lib/utils";
import { SelectableText } from "@haptic/editor-kit";
import type { AnimClipCatalogEntry } from "@haptic/anim-graph";
import { applyInspectSelectionToConsoleLine } from "@haptic/runtime";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { createAppSettingsStore } from "@haptic/vfs";
import {
  startPlaySession,
  type PlaySession,
  type PlaySessionResult,
  type PlaySceneSourceLoader,
  type PlayAssetSourceLoader,
} from "../services/play-session";
import type { PlayGameThread } from "../services/play-session-types";
import type { GameSessionOwner, GameSessionTicket } from "../services/game-session-owner";
import { finishPlaySession } from "../lib/play-trace-spill";
import { recordErrorScreen } from "../lib/page-error-trail";
import { attachLifecyclePause } from "@haptic/render/lifecycle-pause";
import {
  applyLiveEngineSettings,
  canvasIsEditorVisible,
  localRenderingQualityOverrides,
  type LiveEngineSettings,
} from "../lib/viewport-render-gate";
import { createCanvasResizeGuard } from "../lib/canvas-resize-guard";
import { PrintHud, type PrintHudPrint } from "./print-overlay";
import { PlayDebugConsole } from "./play-debug-console";
import { DebugBehaviourTreeDialog } from "./debug-behaviour-tree-dialog";
import type { DebugBehaviourTree } from "@haptic/bridge";
import { ConnectedDebugInspectDialog } from "./debug-inspect-dialog";
import { PlayOverlayChrome } from "./play-overlay-chrome";
import { playTools, usePlayTools } from "../lib/play-tools";
import { usePlayToolPanel } from "../lib/use-play-tool-panel";
import { PlayFreeCamJoystick } from "./play-freecam-joystick";
import { StatsHud, type StatsHudProps } from "./stats-hud";
import { useLiveValue, useLiveValueOwner, type LiveValue } from "../lib/live-value";
import { useBreakpointStore } from "../context/breakpoints-context";
import { playConsoleCommands } from "../lib/play-console";
import { profileDefaultsFromSettings } from "../lib/play-debugger-defaults";
import { runProfilerConsoleCommand, withProfilerHelp } from "../lib/profiler-console";
import type { ScriptBundleEntry, SessionPauseCause } from "@haptic/bridge";
import { applyPlayPreviewCanvasLayout, playOverlayContainer } from "../lib/play-preview-aspect";
import type { PlayPhysicsSettings } from "../services/play-physics";
import type {
  SpriteAnimationPayload,
  SpritePayload,
  TilemapPayload,
  TilesetPayload,
  ModelPayload,
  ParticleLibrary,
  RetargetAnimationLoad,
} from "@haptic/assets";
import type { PlayAudioLibrary } from "../lib/play-audio";
import type {
  MaterialDocument,
  MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { isTestModeEnabled } from "@haptic/vfs";
import {
  ENGINE_SETTINGS_CHANGED_EVENT,
  getHostMemoryStats,
  latestHostMemoryStats,
} from "@haptic/vfs";
import {
  audioDebugOverlayText,
  audioStats,
  type FontAssetEntry,
} from "@haptic/render";
import { PLAY_BREAK_RESUME_FALLBACK_MS, PlayBreakResume } from "../lib/play-break-resume";
import { useInspectWorldPoll } from "../lib/use-inspect-world-poll";
import { useDebugConsoleLogs } from "../lib/use-debug-console-logs";
import { usePlay } from "../context/play-context";

/** Play without a project's settings (tests, a closed project): the defaults with the default Scalability. */
const DEFAULT_PLAY_RENDER_SETTINGS = normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS);
export interface PlayOverlayProps {
  /** What the Behaviour Tree Debugger calls a custom task, decorator or service, as the tree's editor does. */
  treeClassTitle?: (classId: string) => string;
  sessionOwner?: GameSessionOwner<PlaySessionResult>;
  sessionTicket?: GameSessionTicket;
  embedded?: boolean;
  simulationSession?: SimulationSession;
  simulationAssetGuids?: readonly string[];
  simulationSaveStorage?: Parameters<typeof startPlaySession>[0]["simulationSaveStorage"];
  saveGame?: import("@haptic/core").SaveGameConfiguration;
  sharedEngine: AbstractEngine;
  injectFixtureThrow?: boolean;
  scripts?: readonly ScriptBundleEntry[];
  /** Game libraries of enabled gameplay Extensions, fixed for the session. */
  extensionLibraries?: readonly import("@haptic/core").ExtensionGameLibrary[];
  physics?: PlayPhysicsSettings;
  sceneAssetGuid?: string;
  scene?: SerializedScene;
  project?: { name: string; version: string; buildNumber: number };
  gameInstanceClass?: string;
  scenes?: Array<{ guid: string; scene: SerializedScene }>;
  sceneCatalog?: Array<{ guid: string; name: string }>;
  classAssetGuids?: Record<string, string>;
  consoleCommands?: Array<import("@haptic/core").ConsoleCommandMetadata & { classId: string; assetGuid: string }>;
  audioAssetGuids?: string[];
  acquireSceneSources?: PlaySceneSourceLoader;
  acquireAssetSources?: PlayAssetSourceLoader;
  sessionSources?: import("@haptic/render").SceneSourceAssets;
  getAssetLoadState?: (guid: string) => import("@haptic/core").RuntimeAssetLoadState;
  onAssetFailuresForgotten?: (listener: () => void) => () => void;
  getSourceControls?: () => import("@haptic/bridge").ControlMessage[];
  initialSourcesCurrent?: () => boolean;
  releaseInitialSources?: () => void | import("@haptic/bridge").ControlMessage[];
  sceneLayers?: Array<{ guid: string; layer: SerializedSceneLayer }>;
  /** Project `playFrameCap` applied once when the session starts. */
  frameCap?: PlayFrameCap;
  /** Project Garbage Collection Interval, applied when the session starts. */
  garbageCollectionIntervalSeconds?: number;
  /** Project Physics Rate and Max Physics Steps per Frame, applied when the session starts. */
  physicsRate?: number;
  maxPhysicsStepsPerFrame?: number;
  infiniteLoopDetection?: boolean;
  loopCount?: number;
  inputAssets?: import("@haptic/core").InputAssetDefinition[];
  dataAssets?: import("@haptic/core").DataAssetCatalogEntry[];
  curveAssets?: import("@haptic/core").CurveAssetCatalogEntry[];
  cameraShakeAssets?: import("@haptic/core").CameraShakeCatalogEntry[];
  timelineClipAssets?: import("@haptic/core").TimelineClipAssetCatalogEntry[];
  globalParameterCatalog?: import("@haptic/core").GlobalParameterCatalog;
  assetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
  /** Project assets the packaged set leaves out; Asset Registry queries that miss them warn. */
  unpackagedAssetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
  focusNavigation?: import("@haptic/core").FocusNavigationSettings;
  /** Project Scene Layer post-processing; snapshotted when the session starts. */
  sceneLayerPostProcessStack?: import("@haptic/core").SceneLayerPostProcessEntry[];
  /** Project Play Preview letterbox; snapshotted when the session starts. */
  playPreview?: PlayPreviewProjectSettings;
  /**
   * The project's rendering settings with this device's Scalability (`useRenderSettings`); snapshotted when the
   * session starts, so a later Engine Settings change reaches the next session.
   */
  render?: RenderSettings;
  animGraphs?: ReadonlyArray<{ guid: string; document: unknown }>;
  behaviourTrees?: ReadonlyArray<{ guid: string; document: unknown }>;
  blackboards?: ReadonlyArray<{ guid: string; document: unknown }>;
  spritePayloads?: ReadonlyMap<string, SpritePayload>;
  spriteAnimationPayloads?: ReadonlyMap<string, SpriteAnimationPayload>;
  renderTargets?: ReadonlyMap<string, import("@haptic/core").RenderTargetPayload>;
  renderTargetTextures?: ReadonlyMap<string, import("@haptic/core").RenderTargetTexturePayload>;
  waterPayloads?: ReadonlyMap<string, import("@haptic/core").WaterDefinition>;
  tilemapPayloads?: ReadonlyMap<string, TilemapPayload>;
  tilesetPayloads?: ReadonlyMap<string, TilesetPayload>;
  textureBytes?: ReadonlyMap<string, Uint8Array>;
  areaEmissions?: ReadonlyMap<string, import("@haptic/assets").AreaEmissionPixels>;
  texturePixelSizes?: ReadonlyMap<string, { width: number; height: number }>;
  fontFacetypeBytes?: ReadonlyMap<string, Uint8Array>;
  fontMsdfJson?: ReadonlyMap<string, Uint8Array>;
  fontMsdfPng?: ReadonlyMap<string, Uint8Array>;
  fontFaceEntries?: readonly FontAssetEntry[];
  fontDefaultGuid?: string | null;
  fontCssStack?: string;
  fontCssStackByGuid?: ReadonlyMap<string, string>;
  fontPixelSize?: number;
  fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  /** The 2D Text layout fonts the startup sources measured; the game worker lays Scene Layer text out from them. */
  text2dLayoutFonts?: import("@haptic/core").Text2DLayoutFonts;
  modelBytes?: ReadonlyMap<string, Uint8Array>;
  modelPayloads?: ReadonlyMap<string, ModelPayload>;
  /** Complex Collision meshes already cooked by source preparation. */
  complexMeshes?: ReadonlyMap<string, CollisionTriangleMesh>;
  /** On-demand cook for a Model the content scan did not mark. */
  cookComplexCollision?: (assetGuid: string) => Promise<CollisionTriangleMesh | null>;
  modelClipAnimationGuids?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  retargetAnimationLoads?: ReadonlyMap<
    string,
    readonly RetargetAnimationLoad[]
  >;
  loadAudioSourceBytes?: import("@haptic/render").AudioSourceBytesLoader;
  audioLibrary?: PlayAudioLibrary;
  animClipCatalog?: readonly AnimClipCatalogEntry[];
  particleLibrary?: ParticleLibrary;
  materialDocuments?: ReadonlyMap<string, MaterialDocument>;
  materialFunctions?: ReadonlyMap<string, MaterialFunctionDocument>;
  /** The light parts the startup sources may spawn. */
  spawnableLights?: ReadonlyMap<string, SpawnableLight>;
  postProcessingEnabled?: boolean;
  hardwareScalingLevel?: number;
  pixelsPerUnit?: number;
  /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`). */
  collisionPresets?: readonly CollisionPreset[];
  /** Project color palettes (`ProjectSettings.colorPalettes`), read only during Play. */
  colorPalettes?: readonly ColorPalette[];
  /** The project's tags (`ProjectSettings.tags`), for the debugger's text of variables that hold some. */
  tags?: TagRegistry;
  sortingLayers?: readonly string[];
  pixelPerfect?: boolean;
  /** Pixel-Perfect Mode with Nearest Texture Filtering (`pixelMatchedCameras`): the runtime's rays follow it. */
  pixelMatchedCameras?: boolean;
  touchMinTargetPx?: number;
  navmeshBytes?: Uint8Array | null;
  sceneNavmeshBytes?: ReadonlyMap<string, Uint8Array>;
  sceneComponentChunks?: ReadonlyMap<string, Uint8Array>;
  audioReverbByScene?: ReadonlyMap<string, Uint8Array>;
  audioReverbBytes?: Uint8Array | null;
  audioProjectSettings?: Partial<
    Pick<
      AudioProjectSettings,
      | "occlusionEnabled"
      | "reverbWetScale"
      | "reverbDecayScale"
      | "reverbDampingScale"
    >
  >;
  pauseOnPlay?: boolean;
  /** Off, Play hides its toolbar, and a double tap of a finger on the game stops it as Escape does. */
  playToolbar?: boolean;
  /** Pause the first time each node reports an error. */
  pauseOnErrors?: boolean;
  /** The session paused itself, on an error or at a breakpoint: show where. */
  onPausedAt?: (cause: SessionPauseCause) => void;
  /** A trace recording ended while the game runs. */
  onTrace?: (trace: TracePayload) => void;
  /**
   * Editor Play stopped at a breakpoint or an error and hid its view behind the editor (the cause),
   * or returned to the game (null). The session stays, paused, while hidden.
   */
  onPlayBreak?: (cause: SessionPauseCause | null) => void;
  onClose: (result: PlaySessionResult, ticket?: GameSessionTicket) => void;
}

/**
 * Tracks what a poll last set, so it sets state only for values that changed. Setting state to an
 * unchanged value can still re-render the whole overlay before React skips its children, and the
 * poll runs five times a second. Arrays compare by their items.
 */
function polledValues() {
  const last = new Map<string, unknown>();
  return <T,>(key: string, value: T, set: (value: T) => void) => {
    const previous = last.get(key);
    const same = last.has(key) && (Array.isArray(value) && Array.isArray(previous)
      ? previous.length === value.length && previous.every((item, index) => Object.is(item, value[index]))
      : Object.is(previous, value));
    if (same) return;
    last.set(key, value);
    set(value);
  };
}

/** The Stats HUD's streamed and polled values, apart from its rendering diagnostics. */
type PlayHudReadout = Omit<StatsHudProps, "rendering" | "groups">;

const EMPTY_GRAPH: StatsGraphHistory = { samples: [] };
const EMPTY_HUD_READOUT: PlayHudReadout = {
  fps: 0, scriptMs: 0, physicsMs: 0, publishMs: 0, memoryBytes: 0, hostMemory: null,
  geometryBytes: 0, meshCount: 0, textureCount: 0, draws: 0, bridgeMessagesPerSec: 0,
};

/** Replaces the readout only when a field changed, so an idle poll renders nothing. */
function patchHudReadout(hud: LiveValue<PlayHudReadout>, patch: Partial<PlayHudReadout>) {
  const current = hud.get();
  for (const key of Object.keys(patch) as Array<keyof PlayHudReadout>) {
    if (!Object.is(current[key], patch[key])) {
      hud.set({ ...current, ...patch });
      return;
    }
  }
}

/**
 * The Stats HUD fed from live values: stats ticks and polls render it alone,
 * not the Play overlay around it.
 */
function LiveStatsHud({ hud, rendering, ...props }: {
  hud: LiveValue<PlayHudReadout>;
  rendering: LiveValue<RenderDiagnostics | undefined>;
  groups: readonly StatGroup[];
  onDetailsToggle: (open: boolean) => void;
}) {
  const { statsExpanded } = usePlayTools();
  return <StatsHud {...useLiveValue(hud)} rendering={useLiveValue(rendering)} expanded={statsExpanded} onExpandedChange={playTools.setStatsExpanded} {...props} />;
}

function LightsDebugReadout({ rendering }: { rendering: LiveValue<RenderDiagnostics | undefined> }) {
  const diagnostics = useLiveValue(rendering);
  const text = diagnostics ? lightsDebugText(diagnostics) : null;
  if (!text) return null;
  return (
    <pre className="play-debug-readout pointer-events-none absolute top-14 right-3 m-0 max-h-64 max-w-xl overflow-hidden whitespace-pre-wrap" data-testid="lights-debug-overlay">
      <SelectableText>{text}</SelectableText>
    </pre>
  );
}

function OcclusionDebugReadout({ rendering, canvasRef }: {
  rendering: LiveValue<RenderDiagnostics | undefined>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  const occlusion = useLiveValue(rendering)?.occlusion;
  return (
    <div className="play-debug-readout pointer-events-none absolute bottom-3 left-3 z-20 m-0" data-testid="occlusion-debug-overlay">
      {occlusion ? <canvas ref={canvasRef} className="block h-32 w-64 [image-rendering:pixelated]" /> : null}
      <SelectableText>
        {occlusion
          ? `occlusion culled ${occlusion.culled}/${occlusion.tested}, ${occlusion.occluders} occluders${occlusion.idle ? ", idle" : ""}`
          : "occlusion culling off"}
      </SelectableText>
    </div>
  );
}

/**
 * The `audiodebug` voice list, refreshed every frame while it shows and the
 * Play view is on screen; each frame renders this readout alone.
 */
function AudioDebugReadout({ running }: { running: boolean }) {
  const [text, setText] = useState(() => audioDebugOverlayText(audioStats));
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = () => {
      setText(audioDebugOverlayText(audioStats));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);
  if (text === null) return null;
  return (
    <pre
      className="play-debug-readout pointer-events-none absolute bottom-3 right-3 z-20 m-0 max-h-48 max-w-md overflow-hidden whitespace-pre"
      data-testid="audio-debug-overlay"
    >
      <SelectableText>{text}</SelectableText>
    </pre>
  );
}

/** The e2e readouts of a test build, out of the layout; the Play session's stats ticks render them alone. */
function PlayTestReadouts({ moveX, actorGuids, actorYs }: {
  moveX: LiveValue<number | null>;
  actorGuids: LiveValue<readonly string[]>;
  actorYs: LiveValue<readonly number[]>;
}) {
  const x = useLiveValue(moveX);
  const guids = useLiveValue(actorGuids);
  const ys = useLiveValue(actorYs);
  return (
    <>
      <span
        data-testid="play-move-x"
        data-move-x={x === null ? "" : String(x)}
        className="sr-only"
      >
        <SelectableText>
          move.x={x === null ? "—" : x.toFixed(2)}
        </SelectableText>
      </span>
      <span
        data-testid="play-actor-guids"
        data-guids={guids.join(",")}
        className="sr-only"
      />
      <span data-testid="play-actor-y" data-ys={ys.join(",")} className="sr-only" />
    </>
  );
}

function emptyPlayResult(): PlaySessionResult {
  return {
    diagnostics: [],
    droppedDiagnostics: 0,
    textureCountBefore: 0,
    released: Promise.resolve({
      textureCountAfter: 0,
      textureLeak: false,
      quarantined: false,
    }),
    viewReleased: Promise.resolve(true),
    runtimeMode: "in-process",
    lastTrace: Promise.resolve(null),
  };
}

function PlayOverlayView({
  treeClassTitle,
  sessionOwner,
  sessionTicket,
  embedded = false,
  simulationSaveStorage,
  simulationSession,
  simulationAssetGuids,
  saveGame,
  sharedEngine,
  injectFixtureThrow,
  scripts,
  extensionLibraries,
  physics,
  sceneAssetGuid,
  scene,
  project,
  gameInstanceClass,
  scenes,
  sceneCatalog,
  classAssetGuids,
  consoleCommands,
  audioAssetGuids,
  acquireSceneSources,
  acquireAssetSources,
  sessionSources,
  getAssetLoadState,
  onAssetFailuresForgotten,
  getSourceControls,
  initialSourcesCurrent,
  releaseInitialSources,
  sceneLayers,
  frameCap = DEFAULT_PLAY_FRAME_CAP,
  garbageCollectionIntervalSeconds,
  physicsRate,
  maxPhysicsStepsPerFrame,
  infiniteLoopDetection,
  loopCount,
  inputAssets,
  dataAssets,
  curveAssets,
  cameraShakeAssets,
  timelineClipAssets,
  globalParameterCatalog,
  assetCatalog,
  unpackagedAssetCatalog,
  focusNavigation,
  sceneLayerPostProcessStack,
  playPreview = DEFAULT_PLAY_PREVIEW_PROJECT_SETTINGS,
  render = DEFAULT_PLAY_RENDER_SETTINGS,
  animGraphs,
  behaviourTrees,
  blackboards,
  spritePayloads,
  spriteAnimationPayloads,
  waterPayloads,
  renderTargets,
  renderTargetTextures,
  tilemapPayloads,
  tilesetPayloads,
  textureBytes,
  areaEmissions,
  texturePixelSizes,
  fontFacetypeBytes,
  fontMsdfJson,
  fontMsdfPng,
  fontFaceEntries,
  fontDefaultGuid,
  fontCssStack,
  fontCssStackByGuid,
  fontPixelSize,
  fontPixelSizeByGuid,
  text2dLayoutFonts,
  modelBytes,
  modelPayloads,
  complexMeshes,
  cookComplexCollision,
  modelClipAnimationGuids,
  retargetAnimationLoads,
  loadAudioSourceBytes,
  audioLibrary,
  animClipCatalog,
  particleLibrary,
  materialDocuments,
  materialFunctions,
  spawnableLights,
  postProcessingEnabled,
  hardwareScalingLevel,
  pixelsPerUnit,
  collisionPresets,
  colorPalettes,
  tags,
  sortingLayers,
  pixelPerfect,
  pixelMatchedCameras,
  touchMinTargetPx,
  navmeshBytes,
  sceneNavmeshBytes,
  sceneComponentChunks,
  audioReverbByScene,
  audioReverbBytes,
  audioProjectSettings,
  pauseOnPlay = false,
  playToolbar = true,
  pauseOnErrors = false,
  onPausedAt,
  onTrace,
  onPlayBreak,
  onClose,
}: PlayOverlayProps) {
  const { appendLog } = usePlay();
  const simulating = sessionTicket?.mode === "simulate";
  const inspectionStore = useSimulationInspectionStore();
  const graphDebug = useGraphDebugStore();
  const breakpointStore = useBreakpointStore();
  const diagnosticStore = useDiagnosticResultsStore();
  const diagnosticDetachRef = useRef<(() => void) | null>(null);
  const inspectionDetachRef = useRef<(() => void) | null>(null);
  const transformToolsRef = useRef<RuntimeTransformTools | null>(null);
  const transformConsumerRef = useRef<(() => void) | null>(null);
  const transformDetachRef = useRef<(() => void) | null>(null);
  const transformEditableRef = useRef(false);
  const syncTransformVisibilityRef = useRef<() => void>(() => {});
  // The scale gizmo follows the selection's Simulation Inspector Scale link.
  const linkedScale = useLinkedScale();
  const linkedScaleRef = useRef(linkedScale);
  const syncLinkedScaleRef = useRef<() => void>(() => {});
  useEffect(() => {
    linkedScaleRef.current = linkedScale;
    syncLinkedScaleRef.current();
  }, [linkedScale]);
  const [transformTool, setTransformTool] = useState<GizmoTool>("translate");
  const overlayRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<PlaySession | null>(null);
  // Stats ticks and polls write these live values; only the readouts that show them render.
  const hudReadout = useLiveValueOwner(EMPTY_HUD_READOUT);
  /** Latest nonzero runtime FPS; the Stats HUD readout above only updates while the HUD is visible. */
  const runtimeFpsRef = useRef<number | null>(null);
  const renderingReadout = useLiveValueOwner<RenderDiagnostics | undefined>(undefined);
  // Lines reach the console through the feed, not this component's state, so a printing game
  // does not re-render the overlay every frame.
  const logFeed = useDebugConsoleLogs();
  const pushLog = logFeed.push;
  const [treeOpen, setTreeOpen] = useState(false);
  const [trees, setTrees] = useState<readonly DebugBehaviourTree[]>([]);
  // Test builds (or `?test`) expose e2e hooks as data attributes; other builds skip their polling.
  const testMode = useMemo(() => isTestModeEnabled(), []);
  const moveXReadout = useLiveValueOwner<number | null>(null);
  const actorGuidsReadout = useLiveValueOwner<readonly string[]>([]);
  const actorYsReadout = useLiveValueOwner<readonly number[]>([]);
  const [audioDebugShown, setAudioDebugShown] = useState(false);
  const [freeCamEnabled, setFreeCamEnabled] = useState(false);
  const [paused, setPaused] = useState(pauseOnPlay);
  /** What the tools' panel pauses and steps with, where it covers the toolbar. */
  const panelPause = useMemo(() => ({
    toggle: () => pauseRef.current("user", !userPausedRef.current),
    step: () => (simulating ? stepRef.current() : sessionRef.current?.step()),
  }), [simulating]);
  // Simulate's world has its own Inspector in the editor, and nothing records it.
  const { tool, toggle: toggleTools, hide: hideTools, close: closeTool } = usePlayToolPanel({
    inspector: !simulating,
    profiler: !simulating && diagnosticStore !== null,
    diagnostics: diagnosticStore,
    gameView: canvasRef,
    paused,
    pause: panelPause,
  });
  const consoleOpen = tool === "console";
  const inspectorOpen = tool === "inspector";
  /** The breakpoint or error the session stopped at, until it resumes or stops elsewhere. */
  const [stoppedAt, setStoppedAt] = useState<SessionPauseCause | null>(null);
  /** Editor Play stopped at a breakpoint or an error: its view hides until Resume. */
  const [playBreak, setPlayBreak] = useState<SessionPauseCause | null>(null);
  const playBreakRef = useRef(playBreak);
  playBreakRef.current = playBreak;
  /**
   * Resumed from a Play stop, the session runs one tick behind the editor before its view shows again
   * (`PlayBreakResume`): a breakpoint that tick hits moves the stop with no frame of the game in between.
   */
  const [resumingFromBreak, setResumingFromBreak] = useState(false);
  const [breakResume] = useState(() => new PlayBreakResume());
  /** The running session, for the graph debugger's requests. */
  const [graphDebugSession, setGraphDebugSession] = useState<PlaySession | null>(null);
  const [pausePending, setPausePending] = useState(false);
  const [inputMode, setInputMode] = useState<"game" | "edit">("game");
  const [inputPending, setInputPending] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  // The red message under Play's controls: recorded for the next report as it shows.
  useEffect(() => { if (controlError) recordErrorScreen("Play controls", controlError); }, [controlError]);
  const inputModeRef = useRef<"game" | "edit">("game");
  const inputSequenceRef = useRef(0);
  const [statsOpen, setStatsOpen] = useState(false);
  const statsOpenRef = useRef(false);
  statsOpenRef.current = statsOpen;
  const [lightsDebug, setLightsDebug] = useState(false);
  const [occlusionShown, setOcclusionShown] = useState(false);
  const occlusionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [statGroups, setStatGroups] = useState<readonly StatGroup[]>([]);
  const statGroupsRef = useRef(statGroups);
  statGroupsRef.current = statGroups;
  /** Through the game, as typed in the Console, so both agree on which sections show. */
  const toggleStatDetails = useCallback((open: boolean) => {
    for (const group of STAT_GROUPS) void sessionRef.current?.executeConsoleCommand(`stat ${group} ${open ? "on" : "off"}`);
  }, []);
  const inspectSelectionRef = useRef<string | null>(null);
  const hostMemoryInFlight = useRef(false);
  const userPausedRef = useRef(pauseOnPlay);
  const [postProcessPasses, setPostProcessPasses] = useState(0);
  const [assignedMaterials, setAssignedMaterials] = useState("");
  // Play shows no loading popup: authored Scene Layers present loading through Game Instance events, as in Preview
  // Build and exported players. The load is published as data on the overlay root for tests, probes and Copy Details.
  // The Worker can take time to initialize before its first scene token arrives.
  const [sceneLoading, setSceneLoading] = useState<GameSceneLoadingState | null>({
    phase: "Preparing Scene",
    progress: 0,
  });
  // A failed load stays pending until Play stops, which the failure starts: it
  // stops pausing background captures at once.
  const [sceneLoadFailed, setSceneLoadFailed] = useState(false);
  // A load in progress holds background captures on the shared Engine, whose shader compiles would count as its own.
  useBlockingSceneLoad(sceneLoading !== null && !sceneLoadFailed);
  // Publishes the state as mounted; the session's updates are published as they arrive, as the player does, so a phase
  // that a later one replaces in the same task is still seen by the root's observers.
  useLayoutEffect(() => {
    if (overlayRef.current) publishGameSceneLoading(overlayRef.current, sceneLoading);
  }, [sceneLoading]);
  const onSceneLoading = useCallback((state: GameSceneLoadingState | null) => {
    if (overlayRef.current) publishGameSceneLoading(overlayRef.current, state);
    setSceneLoading(state);
  }, []);
  const printRef = useRef<PrintHudPrint | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closedRef = useRef(false);
  const finishSessionRef = useRef<() => void>(() => {});
  const detachInspection = () => {
    transformDetachRef.current?.();
    transformDetachRef.current = null;
    inspectionDetachRef.current?.();
    inspectionDetachRef.current = null;
  };
  finishSessionRef.current = () => {
    if (closedRef.current) return;
    if (sessionOwner && sessionTicket) {
      void sessionOwner.stop(sessionTicket).then((result) => {
        // A refused retention gate leaves the runtime and its controls available.
        if (!result && sessionOwner.canStart()) onCloseRef.current(emptyPlayResult(), sessionTicket);
      });
      return;
    }
    closedRef.current = true;
    detachInspection();
    const session = sessionRef.current;
    sessionRef.current = null;
    void (async () => {
      const result = session ? await finishPlaySession(session) : emptyPlayResult();
      diagnosticDetachRef.current?.();
      diagnosticDetachRef.current = null;
      onCloseRef.current(result);
    })();
  };
  const changeInputModeRef = useRef<(mode: "game" | "edit") => void>(() => {});
  changeInputModeRef.current = (mode) => {
    const session = sessionRef.current;
    if (!session || !simulating || closedRef.current) return;
    const sequence = ++inputSequenceRef.current;
    const previousMode = inputModeRef.current;
    const previousEditable = transformEditableRef.current;
    inputModeRef.current = mode;
    transformEditableRef.current = false;
    syncTransformVisibilityRef.current();
    setInputPending(true);
    setControlError(null);
    void session.setInputMode(mode).then(() => {
      if (sessionRef.current !== session || inputSequenceRef.current !== sequence) return;
      inputModeRef.current = mode;
      setInputMode(mode);
      // Game input is owned by the focused canvas; the chrome button just took focus.
      if (mode === "game") canvasRef.current?.focus({ preventScroll: true });
      transformEditableRef.current = mode === "edit";
      syncTransformVisibilityRef.current();
      session.requestPausedRedraw();
    }, (error: unknown) => {
      if (sessionRef.current !== session || inputSequenceRef.current !== sequence) return;
      // The session keeps its previous mode after a failed reset; so do Tab and the transform tools.
      inputModeRef.current = previousMode;
      transformEditableRef.current = previousEditable;
      syncTransformVisibilityRef.current();
      setControlError(String(error));
    }).finally(() => {
      if (sessionRef.current === session && inputSequenceRef.current === sequence) setInputPending(false);
    });
  };
  /** Resumed Play shows its view once a tick ran without stopping again, or after the fallback. */
  const showPlayAfterTick = (session: PlaySession, mark: number) => {
    let settled = false;
    const show = (ticked: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(fallback);
      // Stopped during the wait (Stop, Escape, the session ended): the overlay closes as it is.
      if (!ticked || sessionRef.current !== session || closedRef.current || !breakResume.settle(mark)) return;
      setResumingFromBreak(false);
      setStoppedAt(null);
      // Play shows its view again; the canvas takes game input once it is laid out (see below).
      setPlayBreak(null);
    };
    // Only for ticks that never come: the session reports each one it completes.
    const fallback = window.setTimeout(() => show(true), PLAY_BREAK_RESUME_FALLBACK_MS);
    void session.afterNextTick().then(show, () => show(true));
  };
  const pauseRef = useRef<(reason: "user" | "lifecycle", next: boolean) => void>(() => {});
  pauseRef.current = (reason, next) => {
    const session = sessionRef.current;
    if (!session || closedRef.current) return;
    if (reason === "user") setPausePending(true);
    setControlError(null);
    const resumeMark = breakResume.mark();
    void session.setPauseReason(reason, next).then((result) => {
      if (sessionRef.current !== session) return;
      if (!result.success) { setControlError(result.reason ?? "Pause could not reach a completed runtime boundary."); return; }
      userPausedRef.current = result.pauseReasons.includes("user");
      setPaused(result.paused);
      if (result.paused) {
        // Paused again while resuming from a stop: Play stays stopped where it was.
        if (breakResume.cancel()) setResumingFromBreak(false);
      } else if (simulating || !playBreakRef.current) {
        setStoppedAt(null);
        setPlayBreak(null);
      } else if (breakResume.begin(resumeMark)) {
        // Resumed from a Play stop: the stop stays presented while the game runs one tick behind the editor.
        // Its graphs stay held, but a step review ends: the next stop shows the tick that made it.
        graphDebug?.endReview();
        setResumingFromBreak(true);
        showPlayAfterTick(session, resumeMark);
      }
      // Otherwise Play stopped again before this Resume completed: that stop stands.
      if (sessionOwner && sessionTicket) sessionOwner.acknowledgePaused(sessionTicket, result.paused);
      if (result.paused) session.requestPausedRedraw();
      // Resumed, the game takes the keyboard back from the toolbar's button, unless the debug tools' panel resumed it
      // (closing that returns it). Pause keeps Simulation's input mode.
      else if (inputModeRef.current === "game" && !playBreakRef.current && (simulating || reason === "user") && !document.activeElement?.closest("[data-tool]"))
        canvasRef.current?.focus({ preventScroll: true });
    }, (error: unknown) => {
      if (sessionRef.current === session) setControlError(String(error));
    }).finally(() => { if (sessionRef.current === session && reason === "user") setPausePending(false); });
  };

  const [stepPending, setStepPending] = useState(false);
  const stepRef = useRef<() => void>(() => {});
  stepRef.current = () => {
    const session = sessionRef.current;
    if (!session || closedRef.current || !userPausedRef.current) return;
    setStepPending(true);
    setControlError(null);
    // The stop stays named while stepping on from it; a breakpoint the tick hits replaces it.
    void session.stepPaused().then((result) => {
      if (sessionRef.current !== session) return;
      if (!result.success) { setControlError(result.reason ?? "Step could not reach a completed runtime boundary."); return; }
      // The view stays frozen while paused; draw the stepped tick.
      session.requestPausedRedraw();
    }, (error: unknown) => {
      if (sessionRef.current === session) setControlError(String(error));
    }).finally(() => { if (sessionRef.current === session) setStepPending(false); });
  };

  // The global toolbar presents Simulation's Pause, Step, Stop and input mode, and stopped Play's Resume.
  const simulationKeepChanges = simulationSession?.keepChanges ?? false;
  const simulationControls = useMemo(
    () => simulating || playBreak
      ? {
          mode: simulating ? "simulate" as const : "play" as const,
          // Resuming from a Play stop still presents the stop, its Resume and stepping pending, until the view shows.
          paused: paused || resumingFromBreak,
          pausePending: pausePending || resumingFromBreak,
          stepPending: stepPending || resumingFromBreak,
          inputMode,
          inputPending,
          keepChanges: simulationKeepChanges,
          stoppedAt,
          togglePause: () => pauseRef.current("user", !userPausedRef.current),
          step: () => stepRef.current(),
          setInputMode: (mode: "game" | "edit") => changeInputModeRef.current(mode),
        }
      : null,
    [simulating, playBreak, paused, pausePending, stepPending, resumingFromBreak, inputMode, inputPending, simulationKeepChanges, stoppedAt],
  );
  // While a Simulation, or Play at a stop, is paused, its graphs keep what ran last lit. Resuming from a Play
  // stop keeps them held until the view shows: a stop in that tick lights its own trace in place of the last.
  const debuggingPaused = (paused || resumingFromBreak) && (simulating || playBreak !== null);
  useEffect(() => {
    graphDebug?.setHeld(debuggingPaused);
  }, [graphDebug, debuggingPaused]);
  usePublishSimulationControls(simulationControls);
  const onPlayBreakRef = useRef(onPlayBreak);
  onPlayBreakRef.current = onPlayBreak;
  const playBreakShownRef = useRef(false);
  useEffect(() => {
    onPlayBreakRef.current?.(playBreak);
    if (playBreak) { playBreakShownRef.current = true; return; }
    if (!playBreakShownRef.current) return;
    playBreakShownRef.current = false;
    // Back from a stop, shown again (the overlay's resize observer lays the view out): game input returns to the canvas.
    canvasRef.current?.focus({ preventScroll: true });
  }, [playBreak]);
  useEffect(() => () => onPlayBreakRef.current?.(null), []);
  // A Simulation, and Play while it is stopped, ask the runtime to watch the focused graph's instances.
  // Play that runs behind its view watches nothing.
  const graphDebugging = simulating || playBreak !== null;
  useEffect(() => {
    if (!graphDebug || !graphDebugSession || !graphDebugging) return;
    const unsubscribe = graphDebug.subscribeRequest((request) => graphDebugSession.observeGraphDebug(request.target, request.instanceId));
    return () => {
      unsubscribe();
      // Back in the game: stop watching.
      if (!simulating) graphDebugSession.observeGraphDebug(null, null);
    };
  }, [graphDebug, graphDebugSession, graphDebugging, simulating]);

  // Escape stops Play, Simulation and stopped Play alike, through the Stop button's path. Only an
  // Escape nothing else claimed (`escapeStopsPlay`): the window's bubble phase runs after popups,
  // the console, field editors and canvases have taken theirs. Editor input capture and SceneLayer
  // UI leave Escape to it (`input-capture.ts`, `hostOwnsEscape`), so the game never reads it here.
  useEffect(() => {
    const stopOnEscape = (event: KeyboardEvent) => {
      if (!escapeStopsPlay(event)) { escapeUnlocksMouse(event); return; }
      event.preventDefault();
      finishSessionRef.current();
    };
    window.addEventListener("keydown", stopOnEscape);
    return () => window.removeEventListener("keydown", stopOnEscape);
  }, []);

  // Only while Stop is not in reach: a Simulation has it in the global toolbar, a paused game in its own.
  const doubleTapStops = !playToolbar && !simulating && !paused;
  useEffect(() => {
    if (doubleTapStops && overlayRef.current) return attachDoubleTapStop(overlayRef.current, () => finishSessionRef.current());
  }, [doubleTapStops]);

  // Only the toolbar's Game / Edit toggle and Tab from the game switch Simulation input.
  // Pointer presses never do: the viewport's are game input, and the debug toolbar, the console
  // and editor chrome keep the mode (the game reads keys only while its canvas has focus).
  useEffect(() => {
    if (!simulating) return;
    // Tab while the game holds the keyboard releases it to Edit. Tab in the console or any other
    // field is theirs. Focus events are not gestures: dialogs restoring focus as the session
    // starts must not release it.
    const tab = (event: KeyboardEvent) => {
      if (inputModeRef.current === "game" && event.key === "Tab" && event.target === canvasRef.current) {
        changeInputModeRef.current("edit");
      }
    };
    document.addEventListener("keydown", tab, true);
    return () => document.removeEventListener("keydown", tab, true);
  }, [simulating]);

  const scriptsRef = useRef(scripts);
  scriptsRef.current = scripts;
  const extensionLibrariesRef = useRef(extensionLibraries);
  extensionLibrariesRef.current = extensionLibraries;
  const animGraphsRef = useRef(animGraphs);
  animGraphsRef.current = animGraphs;
  const behaviourTreesRef = useRef(behaviourTrees);
  behaviourTreesRef.current = behaviourTrees;
  const blackboardsRef = useRef(blackboards);
  blackboardsRef.current = blackboards;
  const spritePayloadsRef = useRef(spritePayloads);
  spritePayloadsRef.current = spritePayloads;
  const spriteAnimationPayloadsRef = useRef(spriteAnimationPayloads);
  spriteAnimationPayloadsRef.current = spriteAnimationPayloads;
  const renderTargetsRef = useRef(renderTargets);
  renderTargetsRef.current = renderTargets;
  const renderTargetTexturesRef = useRef(renderTargetTextures);
  renderTargetTexturesRef.current = renderTargetTextures;
  const waterPayloadsRef = useRef(waterPayloads);
  waterPayloadsRef.current = waterPayloads;
  const tilemapPayloadsRef = useRef(tilemapPayloads);
  tilemapPayloadsRef.current = tilemapPayloads;
  const tilesetPayloadsRef = useRef(tilesetPayloads);
  tilesetPayloadsRef.current = tilesetPayloads;
  const textureBytesRef = useRef(textureBytes);
  const areaEmissionsRef = useRef(areaEmissions);
  areaEmissionsRef.current = areaEmissions;
  textureBytesRef.current = textureBytes;
  const texturePixelSizesRef = useRef(texturePixelSizes);
  texturePixelSizesRef.current = texturePixelSizes;
  const fontFacetypeBytesRef = useRef(fontFacetypeBytes);
  fontFacetypeBytesRef.current = fontFacetypeBytes;
  const fontMsdfJsonRef = useRef(fontMsdfJson);
  fontMsdfJsonRef.current = fontMsdfJson;
  const fontMsdfPngRef = useRef(fontMsdfPng);
  fontMsdfPngRef.current = fontMsdfPng;
  const fontFaceEntriesRef = useRef(fontFaceEntries);
  fontFaceEntriesRef.current = fontFaceEntries;
  const fontDefaultGuidRef = useRef(fontDefaultGuid);
  fontDefaultGuidRef.current = fontDefaultGuid;
  const fontCssStackRef = useRef(fontCssStack);
  fontCssStackRef.current = fontCssStack;
  const fontCssStackByGuidRef = useRef(fontCssStackByGuid);
  fontCssStackByGuidRef.current = fontCssStackByGuid;
  const fontPixelSizeRef = useRef(fontPixelSize);
  fontPixelSizeRef.current = fontPixelSize;
  const fontPixelSizeByGuidRef = useRef(fontPixelSizeByGuid);
  fontPixelSizeByGuidRef.current = fontPixelSizeByGuid;
  const text2dLayoutFontsRef = useRef(text2dLayoutFonts);
  text2dLayoutFontsRef.current = text2dLayoutFonts;
  const modelBytesRef = useRef(modelBytes);
  modelBytesRef.current = modelBytes;
  const modelPayloadsRef = useRef(modelPayloads);
  modelPayloadsRef.current = modelPayloads;
  const complexMeshesRef = useRef(complexMeshes);
  complexMeshesRef.current = complexMeshes;
  const cookComplexCollisionRef = useRef(cookComplexCollision);
  cookComplexCollisionRef.current = cookComplexCollision;
  const modelClipAnimationGuidsRef = useRef(modelClipAnimationGuids);
  modelClipAnimationGuidsRef.current = modelClipAnimationGuids;
  const retargetAnimationLoadsRef = useRef(retargetAnimationLoads);
  retargetAnimationLoadsRef.current = retargetAnimationLoads;
  const loadAudioSourceBytesRef = useRef(loadAudioSourceBytes);
  loadAudioSourceBytesRef.current = loadAudioSourceBytes;
  const audioLibraryRef = useRef(audioLibrary);
  audioLibraryRef.current = audioLibrary;
  const animClipCatalogRef = useRef(animClipCatalog);
  animClipCatalogRef.current = animClipCatalog;
  const particleLibraryRef = useRef(particleLibrary);
  particleLibraryRef.current = particleLibrary;
  const materialDocumentsRef = useRef(materialDocuments);
  materialDocumentsRef.current = materialDocuments;
  const materialFunctionsRef = useRef(materialFunctions);
  materialFunctionsRef.current = materialFunctions;
  const spawnableLightsRef = useRef(spawnableLights);
  spawnableLightsRef.current = spawnableLights;
  const navmeshBytesRef = useRef(navmeshBytes);
  navmeshBytesRef.current = navmeshBytes;
  const sceneNavmeshBytesRef = useRef(sceneNavmeshBytes);
  sceneNavmeshBytesRef.current = sceneNavmeshBytes;
  const sceneComponentChunksRef = useRef(sceneComponentChunks);
  sceneComponentChunksRef.current = sceneComponentChunks;
  const audioReverbBySceneRef = useRef(audioReverbByScene);
  audioReverbBySceneRef.current = audioReverbByScene;
  const audioReverbBytesRef = useRef(audioReverbBytes);
  audioReverbBytesRef.current = audioReverbBytes;
  const audioProjectSettingsRef = useRef(audioProjectSettings);
  audioProjectSettingsRef.current = audioProjectSettings;
  const sortingLayersRef = useRef(sortingLayers);
  sortingLayersRef.current = sortingLayers;
  const pixelsPerUnitRef = useRef(pixelsPerUnit);
  pixelsPerUnitRef.current = pixelsPerUnit;
  const collisionPresetsRef = useRef(collisionPresets);
  collisionPresetsRef.current = collisionPresets;
  const colorPalettesRef = useRef(colorPalettes);
  colorPalettesRef.current = colorPalettes;
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const touchMinTargetPxRef = useRef(touchMinTargetPx);
  touchMinTargetPxRef.current = touchMinTargetPx;
  const pixelPerfectRef = useRef(pixelPerfect);
  pixelPerfectRef.current = pixelPerfect;
  const pixelMatchedCamerasRef = useRef(pixelMatchedCameras);
  pixelMatchedCamerasRef.current = pixelMatchedCameras;
  const physicsRef = useRef(physics);
  physicsRef.current = physics;
  const sceneRef = useRef({
    sceneAssetGuid,
    scene,
    project,
    saveGame,
    gameInstanceClass,
    scenes,
    sceneCatalog,
    classAssetGuids,
    consoleCommands,
    audioAssetGuids,
    acquireSceneSources,
    acquireAssetSources,
    sessionSources,
    getAssetLoadState,
    onAssetFailuresForgotten,
    getSourceControls,
    initialSourcesCurrent,
    releaseInitialSources,
    sceneLayers,
  });
  sceneRef.current = {
    sceneAssetGuid,
    scene,
    project,
    saveGame,
    gameInstanceClass,
    scenes,
    sceneCatalog,
    classAssetGuids,
    consoleCommands,
    audioAssetGuids,
    acquireSceneSources,
    acquireAssetSources,
    sessionSources,
    getAssetLoadState,
    onAssetFailuresForgotten,
    getSourceControls,
    initialSourcesCurrent,
    releaseInitialSources,
    sceneLayers,
  };
  const initialFrameCapRef = useRef(frameCap);
  const initialGarbageCollectionIntervalRef = useRef(garbageCollectionIntervalSeconds);
  const initialPhysicsTimingRef = useRef({ physicsRate, maxPhysicsStepsPerFrame });
  const initialPauseOnPlayRef = useRef(pauseOnPlay);
  const initialPauseOnErrorsRef = useRef(pauseOnErrors);
  const onPausedAtRef = useRef(onPausedAt);
  onPausedAtRef.current = onPausedAt;
  const onTraceRef = useRef(onTrace);
  onTraceRef.current = onTrace;
  const initialInfiniteLoopDetectionRef = useRef(infiniteLoopDetection);
  const initialLoopCountRef = useRef(loopCount);
  const initialInputAssetsRef = useRef(inputAssets);
  const initialDataAssetsRef = useRef({ dataAssets, curveAssets, cameraShakeAssets, timelineClipAssets });
  const initialGlobalParameterCatalogRef = useRef(globalParameterCatalog);
  const initialAssetCatalogRef = useRef({ assetCatalog, unpackagedAssetCatalog });
  const initialFocusNavigationRef = useRef(focusNavigation);
  const initialSceneLayerPostProcessRef = useRef(sceneLayerPostProcessStack);
  const initialPlayPreviewRef = useRef(playPreview);
  const { settings: localEngineSettings } = useAppSettings();
  const initialTraceByteBudgetRef = useRef(localEngineSettings.traceByteBudget);
  const initialDropEditorWorldRef = useRef(localEngineSettings.dropEditorWorldDuringPlay);
  const initialRenderRef = useRef(render);
  const runtimeRenderRef = useRef(render);
  const initialConsoleRenderRef = useRef({ ...render, quality: resolveRenderingQuality(render, {}, localRenderingQualityOverrides(localEngineSettings)) });
  const liveSizeRef = useRef<{ width: number; height: number } | null>(null);
  const commands = useMemo(() => playConsoleCommands(scripts ?? []), [scripts]);
  // Polled snapshots go to a store the console and inspector read themselves,
  // so each poll re-renders them, not this overlay.
  const inspectStore = useInspectWorldPoll(
    consoleOpen || inspectorOpen,
    () =>
      sessionRef.current?.inspectWorld() ??
      Promise.resolve({ tickIndex: 0, nodes: [] }),
  );

  useEffect(() => {
    const overlay = overlayRef.current;
    const canvas = canvasRef.current;
    if (!overlay || !canvas) return;
    if (sessionOwner && sessionTicket && !sessionOwner.isCurrent(sessionTicket)) return;
    markPlayBootPhase("overlayMountedMs");
    // StrictMode probes effects with setup/cleanup/setup. Defer acquisition so
    // the abandoned setup cannot allocate a second shared-Engine consumer.
    let cancelled = false;
    let disposePresentation: (() => void) | undefined;
    queueMicrotask(() => {
      if (cancelled || closedRef.current || (sessionOwner && sessionTicket && !sessionOwner.isCurrent(sessionTicket))) return;
      const layoutPlay = () => {
        applyPlayPreviewCanvasLayout({
          overlay,
          canvas,
          ...initialPlayPreviewRef.current,
          render: runtimeRenderRef.current,
          liveSize: liveSizeRef.current,
        });
      };
      const holdWhileResizing = {
        onHoldChange: (holding: boolean) => {
          sessionRef.current?.handle.scheduler.setResizing(holding);
        },
      };
      const resizeIfSized = createCanvasResizeGuard(() => {
        sessionRef.current?.handle.resize();
      }, holdWhileResizing);
      const lockIfSized = createCanvasResizeGuard(() => {
        if (sessionRef.current) syncFramebuffer(sessionRef.current.handle);
      }, holdWhileResizing);
      const syncFramebuffer = (sessionHandle: {
        setSize: (w: number, h: number, nativeLayerScale?: number, worldScale?: number) => void;
        resize: () => void;
      }) => {
        const container = playOverlayContainer(overlay);
        const framebuffer = playFramebufferSize(
          runtimeRenderRef.current,
          liveSizeRef.current,
          container,
        );
        if (framebuffer) {
          sessionHandle.setSize(framebuffer.width, framebuffer.height,
            nativeSceneLayerScale(runtimeRenderRef.current, framebuffer, container),
            lockedWorldScale(runtimeRenderRef.current, liveSizeRef.current, container, pixelMatchedCamerasRef.current === true));
          return;
        }
        resizeIfSized(canvas);
      };
      layoutPlay();
      userPausedRef.current = initialPauseOnPlayRef.current;
      setPaused(initialPauseOnPlayRef.current);
      let session: PlaySession;
      // eslint-disable-next-line prefer-const -- the Stop closure above may read it before startup assigns it.
      let diagnosticLease: ReturnType<DiagnosticResultsStore["bindSession"]> | undefined;
      if (sessionOwner && sessionTicket && !sessionOwner.attach(sessionTicket, async () => {
        beginPlayStopTimings();
        closedRef.current = true;
        transformDetachRef.current?.();
        transformDetachRef.current = null;
        inspectionDetachRef.current?.();
        inspectionDetachRef.current = null;
        sessionRef.current = null;
        const result = await finishPlaySession(session);
        diagnosticLease?.release();
        diagnosticDetachRef.current = null;
        onCloseRef.current(result, sessionTicket);
        return result;
      })) return;
      try {
        session = startPlaySession({
          canvas,
          sharedEngine,
          mode: sessionTicket?.mode === "simulate" ? "simulate" : "play",
          sessionGeneration: sessionTicket?.generation,
          simulationSaveStorage,
          simulationAssetGuids,
          onProfile: profile => diagnosticLease?.publishProfile(profile),
          onRetentionUnavailable: reason => simulationSession?.reportRetentionUnavailable(reason),
          injectFixtureThrow,
          retainTexturesForNextPlay: !initialDropEditorWorldRef.current,
          scripts: scriptsRef.current,
          ...(extensionLibrariesRef.current?.length ? { extensionLibraries: extensionLibrariesRef.current } : {}),
          physics: physicsRef.current,
          sceneAssetGuid: sceneRef.current.sceneAssetGuid,
          scene: sceneRef.current.scene,
          project: sceneRef.current.project,
          saveGame: sceneRef.current.saveGame,
          gameInstanceClass: sceneRef.current.gameInstanceClass,
          scenes: sceneRef.current.scenes,
          sceneCatalog: sceneRef.current.sceneCatalog,
          classAssetGuids: sceneRef.current.classAssetGuids,
          consoleCommands: sceneRef.current.consoleCommands,
          audioAssetGuids: sceneRef.current.audioAssetGuids,
          acquireSceneSources: sceneRef.current.acquireSceneSources,
          acquireAssetSources: sceneRef.current.acquireAssetSources,
          sessionSources: sceneRef.current.sessionSources,
          getAssetLoadState: sceneRef.current.getAssetLoadState,
          onAssetFailuresForgotten: sceneRef.current.onAssetFailuresForgotten,
          getSourceControls: sceneRef.current.getSourceControls,
          initialSourcesCurrent: sceneRef.current.initialSourcesCurrent,
          releaseInitialSources: sceneRef.current.releaseInitialSources,
          sceneLayers: sceneRef.current.sceneLayers,
          frameCap: initialFrameCapRef.current,
          garbageCollectionIntervalSeconds: initialGarbageCollectionIntervalRef.current,
          physicsRate: initialPhysicsTimingRef.current.physicsRate,
          maxPhysicsStepsPerFrame: initialPhysicsTimingRef.current.maxPhysicsStepsPerFrame,
          traceByteBudget: initialTraceByteBudgetRef.current,
          infiniteLoopDetection: initialInfiniteLoopDetectionRef.current,
          loopCount: initialLoopCountRef.current,
          inputAssets: initialInputAssetsRef.current,
          ...initialDataAssetsRef.current,
          globalParameterCatalog: initialGlobalParameterCatalogRef.current,
          assetCatalog: initialAssetCatalogRef.current.assetCatalog,
          unpackagedAssetCatalog: initialAssetCatalogRef.current.unpackagedAssetCatalog,
          focusNavigation: initialFocusNavigationRef.current,
          sceneLayerPostProcessStack: initialSceneLayerPostProcessRef.current,
          animGraphs: animGraphsRef.current,
          behaviourTrees: behaviourTreesRef.current,
          blackboards: blackboardsRef.current,
          spritePayloads: spritePayloadsRef.current,
          spriteAnimationPayloads: spriteAnimationPayloadsRef.current,
          waterPayloads: waterPayloadsRef.current,
          renderTargets: renderTargetsRef.current,
          renderTargetTextures: renderTargetTexturesRef.current,
          tilemapPayloads: tilemapPayloadsRef.current,
          tilesetPayloads: tilesetPayloadsRef.current,
          textureBytes: textureBytesRef.current,
          areaEmissions: areaEmissionsRef.current,
          texturePixelSizes: texturePixelSizesRef.current,
          fontFacetypeBytes: fontFacetypeBytesRef.current,
          fontMsdfJson: fontMsdfJsonRef.current,
          fontMsdfPng: fontMsdfPngRef.current,
          fontFaceEntries: fontFaceEntriesRef.current,
          fontDefaultGuid: fontDefaultGuidRef.current,
          fontCssStack: fontCssStackRef.current,
          fontCssStackByGuid: fontCssStackByGuidRef.current,
          fontPixelSize: fontPixelSizeRef.current,
          fontPixelSizeByGuid: fontPixelSizeByGuidRef.current,
          text2dLayoutFonts: text2dLayoutFontsRef.current,
          modelBytes: modelBytesRef.current,
          modelPayloads: modelPayloadsRef.current,
          complexMeshes: complexMeshesRef.current,
          cookComplexCollision: (assetGuid) => cookComplexCollisionRef.current?.(assetGuid) ?? Promise.resolve(null),
          modelClipAnimationGuids: modelClipAnimationGuidsRef.current,
          retargetAnimationLoads: retargetAnimationLoadsRef.current,
          loadAudioSourceBytes: loadAudioSourceBytesRef.current,
          audioLibrary: audioLibraryRef.current,
          animClipCatalog: animClipCatalogRef.current,
          particleLibrary: particleLibraryRef.current,
          materialDocuments: materialDocumentsRef.current,
          materialFunctions: materialFunctionsRef.current,
          spawnableLights: spawnableLightsRef.current,
          postProcessingEnabled,
          renderSettings: initialRenderRef.current,
          consoleRenderSettings: initialConsoleRenderRef.current,
          hardwareScalingLevel,
          pixelsPerUnit: pixelsPerUnitRef.current,
          collisionPresets: collisionPresetsRef.current,
          colorPalettes: colorPalettesRef.current,
          tags: tagsRef.current,
          sortingLayers: sortingLayersRef.current,
          touchMinTargetPx: touchMinTargetPxRef.current,
          pixelPerfect: pixelPerfectRef.current,
          pixelMatchedCameras: pixelMatchedCamerasRef.current,
          navmeshBytes: navmeshBytesRef.current,
          sceneNavmeshBytes: sceneNavmeshBytesRef.current,
          sceneComponentChunks: sceneComponentChunksRef.current,
          audioReverbByScene: audioReverbBySceneRef.current,
          audioReverbBytes: audioReverbBytesRef.current,
          audioProjectSettings: audioProjectSettingsRef.current,
          pauseOnPlay: initialPauseOnPlayRef.current,
          pauseOnErrors: initialPauseOnErrorsRef.current,
          breakpoints: breakpointStore?.enabledBreakpoints(),
          onSceneLoading,
          onSceneLoadFailed: () => setSceneLoadFailed(true),
          onSessionPaused: (next, cause) => {
            userPausedRef.current = next;
            setPaused(next);
            if (!next) {
              breakResume.cancel();
              setResumingFromBreak(false);
              setStoppedAt(null);
              setPlayBreak(null);
            }
            if (!cause) return;
            // A stop while resuming from the last one replaces it; the view never shows in between.
            breakResume.stopped();
            setResumingFromBreak(false);
            setStoppedAt(cause);
            // The graph shows the object a breakpoint stopped on, from the frame it stopped in (the runtime sends that frame).
            if (cause.instanceId) graphDebug?.follow(cause.instanceId);
            // Play hides its view and shows the editor at the stop; the session stays, paused.
            if (!simulating) setPlayBreak(cause);
            // The debug tools' panel goes with the view, and never covers the graph the editor opens.
            if (!simulating || playTools.getSnapshot().fullScreen) hideTools();
            // The runtime paused itself on an error or at a breakpoint: take the user pause through
            // the session boundary so Resume and Step treat it like Pause, then show where it stopped.
            pauseRef.current("user", true);
            onPausedAtRef.current?.(cause);
          },
          onShowFps: (enabled) => {
            setStatsOpen(enabled);
          },
          onFreeCam: (enabled) => {
            setFreeCamEnabled(enabled);
          },
          onStatHighlight: (name, enabled) => {
            if (enabled) setStatsOpen(true);
            setStatGroups((groups) => nextStatGroups(groups, name, enabled));
          },
          onStats: (stats) => {
            // The FeatureTest probe reads the latest FPS even while the Stats HUD is hidden.
            if (stats.fps > 0) runtimeFpsRef.current = stats.fps;
            if (statsOpenRef.current) {
              hudReadout.set({
                ...hudReadout.get(),
                fps: stats.fps, scriptMs: stats.scriptMs, physicsMs: stats.physicsMs, publishMs: stats.publishMs,
                frameIntervalMs: stats.frameIntervalMs, framesPerSecond: stats.framesPerSecond,
                physicsStepsPerSecond: stats.physicsStepsPerSecond, physicsStepMs: stats.physicsStepMs,
                ticks: stats.ticks, liveActors: stats.liveActors, snapshotCapacity: stats.snapshotCapacity, phaseMs: stats.phaseMs, graph: nextGraphHistory(hudReadout.get().graph ?? EMPTY_GRAPH, stats),
                collectableObjects: stats.collectableObjects, garbageCollectionMs: stats.garbageCollectionMs,
              });
            }
            if (testMode) moveXReadout.set(sessionRef.current?.lastMoveX() ?? null);
          },
          onLog: (message, severity) => pushLog(severity, message),
          onRuntimeLog: (entry) => appendLog(formatRuntimeLogLine(entry)),
          onPrint: (entry) => {
            printRef.current?.(entry);
            pushLog("print", entry.message);
          },
          onBehaviourTreeDebug: (enabled) => {
            setTreeOpen(enabled);
            if (enabled) closeTool("console");
          },
          onBehaviourTreeSnapshot: setTrees,
          // The store reads these off the render path; Play observes nothing until it stops.
          onBtState: (state) => graphDebug?.receiveBtState(state),
          onDebugRoster: (roster) => graphDebug?.receiveRoster(roster),
          onExecutionTrace: (trace) => graphDebug?.receiveTrace(trace),
          onTraceStarted: () => diagnosticLease?.publishTraceStarted(),
          onTrace: (trace) => {
            diagnosticLease?.publishTraceEnded();
            onTraceRef.current?.(trace);
          },
          onDebugVariables: (report) => graphDebug?.receiveVariables(report),
          onRenderOutputChanged: (settings) => {
            runtimeRenderRef.current = settings;
            liveSizeRef.current = null;
            layoutPlay();
            // The view sizes a framebuffer that follows the window (extended to fill it, or a Native Resolution Scene
            // Layers backbuffer); the Engine cannot measure the overlay.
            const current = sessionRef.current;
            if (current && playFramebufferFollowsContainer(settings)) syncFramebuffer(current.handle);
          },
          onSetRenderResolution: (width, height) => {
            liveSizeRef.current = {
              width: clampRenderResolution(width),
              height: clampRenderResolution(height),
            };
            layoutPlay();
            const current = sessionRef.current;
            if (current) syncFramebuffer(current.handle);
          },
          onFatalDiagnostic: () => finishSessionRef.current(),
          onSessionEnded: () => finishSessionRef.current(),
        });
      } catch (error) {
        // Closed here: a later Stop must not stop or close this session again.
        closedRef.current = true;
        if (sessionOwner && sessionTicket) sessionOwner.fail(sessionTicket, error, true);
        // This view and its console close now: the Output Log and the Session Report keep the reason.
        const message = `${simulating ? "Simulation" : "Play"} startup failed: ${error instanceof Error ? error.message : String(error)}`;
        appendLog(message);
        onCloseRef.current({ ...emptyPlayResult(), diagnostics: [
          { code: "play.startup_failed", severity: "error", message, frameId: 0, count: 1, firstFrameId: 0, lastFrameId: 0 },
        ] }, sessionTicket);
        return;
      }
      sessionRef.current = session;
      setGraphDebugSession(session);
      // Game input is owned by the focused canvas, which the session has made focusable.
      canvas.focus({ preventScroll: true });
      // Breakpoints set, removed or switched off while the session runs apply from its next run of the node.
      const unsubscribeBreakpoints = breakpointStore?.subscribe(() => session.setBreakpoints(breakpointStore.enabledBreakpoints()));
      // Global Parameter Collection defaults edited while it runs reach the session's Class graphs.
      const unsubscribeGlobalParameters = globalParameterDefaults.subscribe(() => session.setGlobalParameterCatalog(currentGlobalParameterCatalog()));
      if (simulationSession && sessionOwner && sessionTicket) {
        sessionOwner.setBeforeStop(sessionTicket, () => simulationSession.resolveStop(() => session.captureSimulationScene()));
      }
      const recorderCommand = async (line: string) => {
        const result = await session.executeConsoleCommand(line);
        if (!result.success) throw new Error(result.output);
      };
      diagnosticLease = diagnosticStore?.bindSession({
        mode: simulating ? "simulate" : "play",
        startProfile: async options => {
          const result = await session.diagnostics.startProfile(options);
          if (!result.success) throw new Error(result.reason ?? "Performance recording is unavailable.");
        },
        stopProfile: () => session.diagnostics.stopProfile(),
        captureFrame: () => session.diagnostics.captureFrame(),
        startTrace: () => recorderCommand("snapshot start"),
        stopTrace: () => recorderCommand("snapshot stop"),
      });
      diagnosticDetachRef.current = diagnosticLease?.release ?? null;
      if (simulating && inspectionStore) {
        inspectionDetachRef.current = inspectionStore.attach((action, options) => session.requestRuntimeInspection(action, options));
        const tools = session.handle.attachRuntimeTransformTools({
          onPick: tapped => { void inspectionStore.pick(tapped).catch(error => setControlError(String(error))); },
          onTransform: ({ target, transform, space, phase }) => inspectionStore.request({ kind: "setTransform", target, transform, space },
            phase === "commit" ? { final: true } : { continuous: true }),
          onSelectionLost: (target, reason) => inspectionStore.selectionUnavailable(target, reason),
          onError: reason => setControlError(reason),
        });
        transformToolsRef.current = tools;
        const syncLinkedScale = () => {
          const selected = inspectionStore.getSnapshot().selected;
          tools.setLinkedScale(scaleGizmoLinked(linkedScaleRef.current, selected ? [scaleLinkKey.runtime(selected)] : []));
        };
        syncLinkedScaleRef.current = syncLinkedScale;
        const syncSelection = () => {
          const state = inspectionStore.getSnapshot();
          const detail = state.selection;
          tools.setSelection(state.selected, { slotId: detail?.renderSlotId,
            worldTransform: detail?.worldTransform, writable: detail?.transformCapability === "live" });
          syncLinkedScale();
        };
        const unsubscribe = inspectionStore.subscribe(syncSelection);
        syncSelection();
        const syncToolsVisibility = () => {
          const enabled = transformEditableRef.current && canvasIsEditorVisible(canvas, true);
          tools.setEnabled(enabled);
          if (enabled && !transformConsumerRef.current) transformConsumerRef.current = inspectionStore.consume("selection");
          if (!enabled) { transformConsumerRef.current?.(); transformConsumerRef.current = null; }
        };
        syncTransformVisibilityRef.current = syncToolsVisibility;
        const visibility = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(syncToolsVisibility);
        visibility?.observe(canvas);
        syncToolsVisibility();
        transformDetachRef.current = () => {
          visibility?.disconnect();
          syncTransformVisibilityRef.current = () => {};
          syncLinkedScaleRef.current = () => {};
          unsubscribe();
          transformConsumerRef.current?.();
          transformConsumerRef.current = null;
          transformToolsRef.current = null;
          tools.dispose();
        };
      }
      void createAppSettingsStore()
        .load()
        .then((settings) => {
          if (sessionRef.current !== session) return;
          applyLiveEngineSettings(
            session.handle,
            {
              editorResolutionScale: settings.editorResolutionScale,
              editorPostProcessing: settings.editorPostProcessing,
              editorTextureByteBudget: settings.editorTextureByteBudget,
              audioBudgetEnabled: settings.audioBudgetEnabled,
              audioByteCeiling: settings.audioByteCeiling,
              audioMaxVoices: settings.audioMaxVoices,
            },
            { applyFrameCap: false },
          );
        });
      if (initialPauseOnPlayRef.current) pauseRef.current("user", true);
      syncFramebuffer(session.handle);
      const resizeObserver = new ResizeObserver(() => {
        layoutPlay();
        syncTransformVisibilityRef.current();
        // A locked size keeps its framebuffer, unless what it draws follows the window: a design size extended to fill
        // it, a Native Resolution Scene Layers backbuffer, or a world drawn no larger than Black Bars show it.
        const render = runtimeRenderRef.current;
        if (!playFramebufferSize(render, liveSizeRef.current) || pixelatedUpscaling(render)) syncFramebuffer(session.handle);
        else if (playFramebufferFollowsContainer(render, liveSizeRef.current)) lockIfSized(canvas);
      });
      resizeObserver.observe(overlay);
      const detachLifecycle = attachLifecyclePause((hidden) => {
        pauseRef.current("lifecycle", hidden);
      });
      const update = polledValues();
      const movePoll = window.setInterval(() => {
        const current = sessionRef.current;
        if (testMode) {
          moveXReadout.set(current?.lastMoveX() ?? null);
          update("guids", [...(current?.spawnedActorGuids() ?? [])], (guids) => actorGuidsReadout.set(guids));
          update("ys", (current?.lastActorPositions() ?? []).map((entry) => entry.y), (ys) => actorYsReadout.set(ys));
        }
        // `audiodebug` is on while the audio service publishes voices; its readout then refreshes per frame.
        update("audioDebug", audioStats.debugVoices !== undefined, setAudioDebugShown);
        if (current) {
          // The plain frame rate measures nothing else: only Stats opened to its panel shows the numbers read here.
          const statsPanel = statsOpenRef.current && (playTools.getSnapshot().statsExpanded || statGroupsRef.current.length > 0);
          // Rendering diagnostics scan the Scene's meshes and lights, and the first read keeps
          // frame-phase timing on. Only that panel and the debug overlays show them.
          const lights = current.handle.lightsDebugEnabled();
          update("lights", lights, setLightsDebug);
          // `showocclusion`: a 2D canvas of the occlusion buffer over the view; it compiles nothing.
          const occlusion = current.handle.occlusionOverlay();
          update("occlusion", occlusion !== null, setOcclusionShown);
          if (occlusion?.buffer && occlusionCanvasRef.current) drawOcclusionOverlay(occlusionCanvasRef.current, occlusion.buffer);
          if (statsPanel || lights || occlusion) renderingReadout.set(current.handle.renderDiagnostics());
          if (testMode) {
            update("passes", current.handle.postProcessPassCount(), setPostProcessPasses);
            update("materials", current.handle.assignedMaterialGuids().join(","), setAssignedMaterials);
          }
          update("freeCam", current.handle.isFreeCamEnabled(), setFreeCamEnabled);
          if (statsPanel) {
            if (!hostMemoryInFlight.current) {
              hostMemoryInFlight.current = true;
              void getHostMemoryStats()
                .then((hostMemory) => patchHudReadout(hudReadout, { hostMemory }))
                .catch(() => patchHudReadout(hudReadout, { hostMemory: null }))
                .finally(() => {
                  hostMemoryInFlight.current = false;
                });
            }
            const counts = current.liveObjectCounts();
            patchHudReadout(hudReadout, {
              memoryBytes: current.accountedBytes(),
              geometryBytes: current.handle.accountedGeometryBytes(),
              meshCount: counts.meshes,
              textureCount: counts.textures,
              draws: current.drawCalls(),
              bridgeMessagesPerSec: current.bridgeMessagesPerSec(),
            });
          }
        }
      }, 200);
      const onSettings = (event: Event) => {
        const detail = (event as CustomEvent<LiveEngineSettings>).detail;
        if (!detail) return;
        applyLiveEngineSettings(session.handle, detail, { applyFrameCap: false });
        if (testMode) setPostProcessPasses(session.handle.postProcessPassCount());
      };
      window.addEventListener(ENGINE_SETTINGS_CHANGED_EVENT, onSettings);
      disposePresentation = () => {
        window.removeEventListener(ENGINE_SETTINGS_CHANGED_EVENT, onSettings);
        resizeIfSized.dispose();
        lockIfSized.dispose();
        resizeObserver.disconnect();
        window.clearInterval(movePoll);
        detachLifecycle();
        setGraphDebugSession(null);
        unsubscribeBreakpoints?.();
        unsubscribeGlobalParameters();
        graphDebug?.setHeld(false);
        graphDebug?.setTarget(null);
        finishSessionRef.current();
      };
    });
    return () => { cancelled = true; disposePresentation?.(); };
  }, [sharedEngine, injectFixtureThrow, pushLog, appendLog, sessionOwner, sessionTicket, simulating, simulationSaveStorage, simulationAssetGuids, inspectionStore, graphDebug, breakpointStore, simulationSession, diagnosticStore, testMode,
    hudReadout, renderingReadout, moveXReadout, actorGuidsReadout, actorYsReadout, onSceneLoading, breakResume, closeTool, hideTools]);

  useEffect(() => {
    if (!isTestModeEnabled()) return;
    const host = globalThis as {
      __hapticPlayTest?: {
        actorPositions: () => readonly {
          slotId: number;
          x: number;
          y: number;
          z: number;
        }[];
        visuals: () => ReturnType<PlaySession["handle"]["playVisualStates"]>;
        text2dLayouts: () => ReturnType<PlaySession["handle"]["playText2DLayouts"]>;
        liveObjectCounts: () => { meshes: number; textures: number } | null;
        whenModelsReady: () => Promise<void>;
        modelLoadCount: () => number;
        tickIndex: () => number;
        /** Runs a console command without the console, whose clicks wait for Play's frames on a slow GPU. */
        executeConsoleCommand: PlaySession["executeConsoleCommand"];
        /** Published frames that differed from a whole-World pass (must stay 0); null unless the session verifies them. */
        snapshotMismatches: () => number | null;
        allocationReports: () => Readonly<Record<string, string>>;
        /** Each thread's garbage collections since `collections on`; null while off. */
        collections: () => PlayGameThread["collections"];
        inspectWorld: PlaySession["inspectWorld"];
        runtimeMode: () => PlaySession["runtimeMode"] | null;
        /** Play's error and warning log lines (the Debug Console's), oldest first. */
        problemLogs: () => Array<{ severity: string; message: string }>;
        rendering: () => ReturnType<PlaySession["handle"]["renderDiagnostics"]> | null;
        /** The next presented frame as the player sees it, downsampled (`samplePresentedImage`). */
        presentedImage: () => ReturnType<PlaySession["handle"]["samplePresentedImage"]>;
        /** Turns the game view's draws into no-ops or back, as a Check's measurement does (`stubWebGlDraws`). */
        stubWebGlDraws: (on: boolean) => boolean;
        /** Has every Scene Layer frame take Babylon's full path, to compare its picture and picks with the retained path's. */
        drawLayersFullPath: (enabled: boolean) => void;
        /** Points in pick space over the Scene Layers' interactive controls, and the overlay hits at given points. */
        sceneLayerHitTargets: () => Array<{ layerId: string; mesh: string; x: number; y: number }>;
        sceneLayerPickHits: (points: ReadonlyArray<{ x: number; y: number }>) => string[][];
        scalability: () => ReturnType<PlaySession["handle"]["scalabilityStatus"]>;
        renderTasks: () => string[];
        /** Every Render Target capture output, with what shows it. */
        captures: () => ReturnType<PlaySession["handle"]["renderTargetCaptureDiagnostics"]>;
        shadowDiagnostics: () => ReturnType<typeof captureShadowDiagnostics> | null;
        setRenderSettings: PlaySession["handle"]["setRenderSettings"];
        materialDefines: () => ReturnType<PlaySession["handle"]["playMeshMaterialDefines"]>;
        /** Play's load-time warm-up of what it may spawn. */
        spawnableWarm: () => ReturnType<PlaySession["handle"]["spawnableWarmStats"]>;
        /** Sub-phase millisecond breakdown of Play launch from click to first snapshot. */
        bootTimings: () => PlayBootTimings | null;
        /** Follows every scoped readiness probe with a probe of every mesh, which must agree (`rendererWork.scopedReadinessMismatches`). */
        verifyScopedReadinessProbes: (enabled: boolean) => void;
        /**
         * Checks every Scene Layer pass that kept its draw batches' work against the full path (`layerWork[].batching.mismatches`),
         * and each layer's drawable mesh list against a full filter (`layerWork[].drawable.mismatches`).
         */
        verifyRetainedOverlayBatches: (enabled: boolean) => void;
        /**
         * Has every fourth frame of each Scene Layer take Babylon's full path and compare its sorted lists with the
         * layer's retained draw list (`layerWork[].drawList.mismatches`).
         */
        verifyLayerDrawLists: (enabled: boolean) => void;
        /** Follows every shadow caster walk of the change journal with the full walk, which must find nothing more (`rendererWork.shadowJournal.mismatches`). */
        verifyRenderChangeJournal: (enabled: boolean) => void;
        /** Has Mirror surfaces also ask what changed on every render, as before a moved view skipped it (`rendererWork.mirrorPolls.mismatches`). */
        verifyMirrorContentPolls: (enabled: boolean) => void;
        /** Has Capture Only Actors captures also list by the walk of every mesh, which must agree (`rendererWork.captureActorLists.mismatches`). */
        verifyCaptureActorLists: (enabled: boolean) => void;
        /** Has each cropped Mirror cull also cull with the whole mirrored frustum and count what the crop left out within reach (`rendererWork.mirrorCrop.misses`). */
        verifyMirrorFootprintCrops: (enabled: boolean) => void;
        /** Has each strict outline cull also cull the full way, which must agree (`rendererWork.outlineCull.mismatches`). */
        verifySharedOutlineCulls: (enabled: boolean) => void;
        /**
         * Has each Mirror cull from its render's shared candidates also walk the whole Scene (`rendererWork.mirrorCulls.mismatches`),
         * and each light cluster block kept across another camera's turn also build afresh (`rendererWork.lightClusters.mismatches`).
         */
        verifyMirrorSharedWork: (enabled: boolean) => void;
        /** Has Mirror culls walk the whole Scene each and light clusters build at every camera's turn, as before they were shared. */
        unshareMirrorWork: (enabled: boolean) => void;
        /** Has every Mirror surface draw its reflection again on its next render (paused parity checks). */
        redrawMirrorReflections: () => void;
        /** Has each lean object and geometry pass also run Babylon's preparation, whose queues it must match (`rendererWork.leanPreparation.mismatches`). */
        verifyLeanPreparation: (enabled: boolean) => void;
        /** Has each world view frame that keeps its occlusion buffer also draw the occluders again and filter once more, which must agree (`occlusion.keptMismatches`). */
        verifyKeptOcclusionBuffers: (enabled: boolean) => void;
        /** Has the world view run its occlusion filter on every frame instead of backing off while it culls nothing (comparisons). */
        forceOcclusionEveryFrame: (enabled: boolean) => void;
        /** Has the world view plan reflections whatever its Materials and draw every mesh in its geometry pass (comparisons). */
        drawWholeSpatialGeometry: (enabled: boolean) => void;
        /** Has the world view compose its spatial effects in a pass of their own, before bloom (comparisons). */
        composeSpatialEffectsApart: (enabled: boolean) => void;
        /** Has the world view's Display Color pass keep a half-float target of its own (comparisons). */
        displayColorHalfFloat: (enabled: boolean) => void;
        /** Test builds only: the played world's Scene, for a measurement that hides or patches what no command reaches. */
        measuredScene: () => PlaySession["handle"]["scene"] | null;
        /** Draws one frame of the paused session's view (`requestPausedRedraw`), as after a render-only change. */
        requestPausedRedraw: () => { accepted: boolean; reason?: string } | null;
        /** Fly Play's free camera along a path and record per-frame render events (perf routes only). */
        flyThrough: (
          options: import("../testing/flythrough-probe").FlyThroughOptions,
        ) => Promise<import("../testing/flythrough-probe").FlyThroughResult>;
      };
    };
    host.__hapticPlayTest = {
      actorPositions: () => sessionRef.current?.lastActorPositions() ?? [],
      rendering: () => sessionRef.current?.handle.renderDiagnostics() ?? null,
      presentedImage: () => sessionRef.current?.handle.samplePresentedImage() ?? Promise.resolve(null),
      stubWebGlDraws: (on) => sessionRef.current?.handle.stubWebGlDraws(on) ?? false,
      drawLayersFullPath,
      sceneLayerHitTargets: () => sessionRef.current?.handle.sceneLayerHitTargets() ?? [],
      sceneLayerPickHits: (points) => sessionRef.current?.handle.sceneLayerPickHits(points) ?? [],
      scalability: () => sessionRef.current?.handle.scalabilityStatus(),
      renderTasks: () => sessionRef.current?.handle.renderTaskNames() ?? [],
      captures: () => sessionRef.current?.handle.renderTargetCaptureDiagnostics() ?? [],
      shadowDiagnostics: () => {
        const handle = sessionRef.current?.handle;
        return handle ? captureShadowDiagnostics(handle.scene, { host: "play", meshes: handle.scene.meshes }) : null;
      },
      setRenderSettings: (settings) => sessionRef.current?.handle.setRenderSettings(settings),
      materialDefines: () => sessionRef.current?.handle.playMeshMaterialDefines() ?? [],
      spawnableWarm: () => sessionRef.current?.handle.spawnableWarmStats() ?? null,
      bootTimings: () => snapshotPlayBootTimings(),
      verifyScopedReadinessProbes,
      verifyRetainedOverlayBatches,
      verifyLayerDrawLists,
      verifyRenderChangeJournal,
      verifyMirrorContentPolls,
      verifyCaptureActorLists,
      verifyMirrorFootprintCrops,
      verifySharedOutlineCulls,
      verifyMirrorSharedWork: (enabled: boolean) => { verifyMirrorSharedCulls(enabled); verifyLightClusterSlots(enabled); },
      unshareMirrorWork: (enabled: boolean) => { walkMirrorCullsUnshared(enabled); forceClusterRebuilds(enabled); },
      redrawMirrorReflections,
      verifyLeanPreparation,
      verifyKeptOcclusionBuffers,
      forceOcclusionEveryFrame,
      drawWholeSpatialGeometry: (enabled) => {
        const scene = sessionRef.current?.handle.scene;
        if (scene) drawWholeSpatialGeometry(scene, enabled);
      },
      composeSpatialEffectsApart: (enabled) => {
        const scene = sessionRef.current?.handle.scene;
        if (scene) composeSpatialEffectsApart(scene, enabled);
      },
      displayColorHalfFloat: (enabled) => {
        const scene = sessionRef.current?.handle.scene;
        if (scene) displayColorHalfFloat(scene, enabled);
      },
      measuredScene: () => import.meta.env.VITE_TEST_MODE === "true" ? sessionRef.current?.handle.scene ?? null : null,
      requestPausedRedraw: () => sessionRef.current?.handle.requestPausedRedraw() ?? null,
      visuals: () => sessionRef.current?.handle.playVisualStates() ?? [],
      text2dLayouts: () => sessionRef.current?.handle.playText2DLayouts() ?? [],
      liveObjectCounts: () => sessionRef.current?.liveObjectCounts() ?? null,
      whenModelsReady: () =>
        sessionRef.current?.whenModelsReady() ?? Promise.resolve(),
      modelLoadCount: () => sessionRef.current?.modelLoadCount() ?? 0,
      tickIndex: () => sessionRef.current?.lastTickIndex() ?? 0,
      executeConsoleCommand: (line) => sessionRef.current?.executeConsoleCommand(line)
        ?? Promise.resolve({ success: false, output: "Play is not running." }),
      snapshotMismatches: () => sessionRef.current?.snapshotMismatches() ?? null,
      allocationReports: () => sessionRef.current?.allocationReports() ?? {},
      collections: () => sessionRef.current?.gameThread().collections ?? null,
      inspectWorld: () => sessionRef.current?.inspectWorld() ?? Promise.resolve({ tickIndex: 0, nodes: [] }),
      runtimeMode: () => sessionRef.current?.runtimeMode ?? null,
      problemLogs: () => playProbes.get(PLAY_PROBE_KEY)?.problemLogs() ?? [],
      flyThrough: async (options) => {
        if (import.meta.env.VITE_TEST_MODE !== "true") throw new Error("Fly-through requires a test build.");
        const handle = sessionRef.current?.handle;
        if (!handle) throw new Error("No Play session for the fly-through");
        return (await import("../testing/flythrough-probe")).runFlyThrough(handle, options);
      },
    };
    return () => {
      delete host.__hapticPlayTest;
    };
  }, []);

  const playStartedRef = useRef(performance.now());
  // Copy Details builds its text inside the tap, so it reports the last sample: keep one fresh while loading.
  const loadingWithDetails = sceneLoading !== null && localEngineSettings.debugMode;
  useEffect(() => {
    if (!loadingWithDetails) return;
    const sample = () => { void getHostMemoryStats().catch(() => null); };
    sample();
    const id = window.setInterval(sample, 2000);
    return () => window.clearInterval(id);
  }, [loadingWithDetails]);

  const copyLoadDetails = () => {
    const session = sessionRef.current;
    const rendering = (() => { try { return session?.handle.renderDiagnostics() ?? null; } catch { return null; } })();
    const problems = logFeed.getSnapshot().filter((entry) => entry.severity === "error" || entry.severity === "warning" || entry.severity === "warn").slice(-15);
    return formatSceneLoadReport({
      surface: "Play",
      scene: sceneAssetGuid ? `${sceneCatalog?.find((entry) => entry.guid === sceneAssetGuid)?.name ?? "Scene"} (${sceneAssetGuid})` : null,
      phase: sceneLoading?.phase ?? "Preparing Scene",
      progress: sceneLoading?.progress ?? null,
      failed: false,
      elapsedMs: performance.now() - playStartedRef.current,
      gpu: rendering?.adapter ?? null,
      details: [
        `Play: ${session ? `${session.runtimeMode} runtime, tick ${session.lastTickIndex()}, models loaded ${session.modelLoadCount()}` : "session not started"}`,
        ...(rendering ? [`Render: ${rendering.width}x${rendering.height}, draws ${rendering.drawCalls}, meshes ${rendering.resources.meshes}, textures ${rendering.resources.textures}${rendering.qualityLimits.length ? `, limits ${clipText(rendering.qualityLimits.join("; "), 200)}` : ""}`] : []),
        ...(rendering?.worldLoad ? [worldLoadLine(rendering.worldLoad)] : []),
        ...(rendering?.textureMemory ? [textureMemoryLine(rendering.textureMemory)] : []),
        ...(() => { const memory = latestHostMemoryStats(); return memory ? [hostMemoryLine(memory.stats, performance.now() - memory.at)] : []; })(),
        problems.length ? `Play log errors and warnings (last ${problems.length}):` : "Play log errors and warnings: none",
        ...problems.map((entry) => `  [${entry.severity}] ${clipText(entry.message, 300)}`),
      ],
    });
  };

  const probeStateRef = useRef({ sceneLoading, paused });
  probeStateRef.current = { sceneLoading, paused };
  useEffect(() => playProbes.register(PLAY_PROBE_KEY, {
    loadingPhase: () => probeStateRef.current.sceneLoading,
    tickIndex: () => sessionRef.current?.lastTickIndex() ?? 0,
    paused: () => probeStateRef.current.paused,
    runtimeFps: () => runtimeFpsRef.current,
    gameThread: () => sessionRef.current?.gameThread() ?? null,
    snapshot: () => {
      const session = sessionRef.current;
      const counts = session?.liveObjectCounts();
      return {
        drawCalls: session?.drawCalls() ?? 0,
        meshes: counts?.meshes ?? 0,
        textures: counts?.textures ?? 0,
        accountedBytes: session?.accountedBytes() ?? 0,
        rendering: session?.handle.renderDiagnostics() ?? null,
      };
    },
    observeTimedFrames: (onFrame) => {
      const scheduler = sessionRef.current?.handle.scheduler;
      if (scheduler?.activeFramePacing() !== "timer") return null;
      scheduler.onDrawn = onFrame;
      return () => { if (scheduler.onDrawn === onFrame) scheduler.onDrawn = null; };
    },
    problemLogs: () => logFeed.getSnapshot()
      .filter((entry) => entry.severity === "error" || entry.severity === "warning" || entry.severity === "warn")
      .map(({ severity, message }) => ({ severity, message })),
    samplePresentedImage: () => sessionRef.current?.handle.samplePresentedImage() ?? Promise.resolve(null),
    presentedPicture: () => sessionRef.current?.handle.presentedPicture() ?? Promise.resolve(null),
    stubWebGlDraws: (on) => sessionRef.current?.handle.stubWebGlDraws(on) ?? false,
    timeWebGlCalls: (on) => sessionRef.current?.handle.timeWebGlCalls(on) ?? false,
    webGlCallTotals: () => sessionRef.current?.handle.webGlCallTotals() ?? null,
    executeConsoleCommand: (line) => sessionRef.current?.executeConsoleCommand(line)
      ?? Promise.resolve({ success: false, output: "Play is not running." }),
    stop: () => finishSessionRef.current(),
  }), [logFeed]);

  return (
    <div
      ref={overlayRef}
      className={cn(
        embedded ? "absolute inset-0 z-20 flex flex-col" : "fixed inset-0 z-50 flex flex-col",
        playPreview.followSystem
          ? "bg-background"
          : "items-center justify-center bg-black",
        // Stopped Play stays mounted, paused and sized, behind the editor.
        playBreak && "hidden",
      )}
      data-testid="play-overlay"
      data-mode={simulating ? "simulate" : "play"}
      data-play-break={playBreak ? "" : undefined}
      data-scene-guid={sceneAssetGuid ?? ""}
      data-post-process-passes={testMode ? String(postProcessPasses) : undefined}
      data-assigned-materials={testMode ? assignedMaterials : undefined}
    >
      {simulationSession ? <SimulationRetentionDialog session={simulationSession} onStop={() => finishSessionRef.current()} /> : null}
      <PlayOverlayChrome
        paused={paused}
        statsOpen={statsOpen}
        tool={tool}
        pausePending={pausePending}
        simulating={simulating}
        toolbar={playToolbar}
        onPauseToggle={() => pauseRef.current("user", !userPausedRef.current)}
        onStatsToggle={() => setStatsOpen((open) => !open)}
        onToolsToggle={toggleTools}
        onStep={simulating ? undefined : () => sessionRef.current?.step()}
        onClose={() => finishSessionRef.current()}
        stats={
          <LiveStatsHud
            hud={hudReadout}
            rendering={renderingReadout}
            groups={statGroups}
            onDetailsToggle={toggleStatDetails}
          />
        }
        extras={
          <>
            <PrintHud printRef={printRef} />
            {loadingWithDetails && !sceneLoadFailed ? (
              <CopyDetailsButton label="Copy Load Details" build={copyLoadDetails} variant="ghost" size="xs"
                className="pointer-events-auto self-start text-muted-foreground hover:text-foreground" />
            ) : null}
            {simulationSession ? <SimulationRetentionHint session={simulationSession} /> : null}
            {controlError ? <p role="alert" className="pointer-events-auto text-xs text-destructive">{controlError}</p> : null}
            {simulating && inputMode === "edit" ? <>
              <SimulationTransformToolbar tool={transformTool} onToolChange={tool => { setTransformTool(tool); transformToolsRef.current?.setTool(tool); }} />
            </> : null}
            {testMode ? <PlayTestReadouts moveX={moveXReadout} actorGuids={actorGuidsReadout} actorYs={actorYsReadout} /> : null}
          </>
        }
      />
      <canvas
        ref={canvasRef}
        className={cn(
          // On black, as an exported game's (`applyPlayerLayout`): the editor does not show through where a frame is a little see-through.
          "touch-none bg-black",
          playPreview.followSystem && "h-full w-full",
        )}
        data-testid="play-canvas"
      />
      <PlayFreeCamJoystick
        enabled={freeCamEnabled}
        onFly={(forward, right) =>
          sessionRef.current?.handle.steerPlayFreeCam(forward, right)
        }
      />
      {lightsDebug ? <LightsDebugReadout rendering={renderingReadout} /> : null}
      {occlusionShown ? <OcclusionDebugReadout rendering={renderingReadout} canvasRef={occlusionCanvasRef} /> : null}
      {/* A Play stopped at a breakpoint hides the view, so the readout stops its frame loop. */}
      {audioDebugShown ? <AudioDebugReadout running={!playBreak} /> : null}
      <PlayDebugConsole
        open={consoleOpen}
        onOpenChange={(open) => { if (!open) closeTool("console"); }}
        commands={commands}
        logFeed={logFeed}
        inspectStore={inspectStore}
        sceneAssetGuid={sceneAssetGuid}
        scene={scene}
        scenes={scenes}
        onExecute={async (line) => {
          // Profiler commands run here, where the Profiler records; every other line goes to the game.
          const profiler = await runProfilerConsoleCommand(
            line,
            diagnosticStore,
            () => profileDefaultsFromSettings(localEngineSettings.debuggerDefaults),
          );
          if (profiler) return profiler;
          const result = await (sessionRef.current?.executeConsoleCommand(
            applyInspectSelectionToConsoleLine(
              line,
              inspectSelectionRef.current,
            ),
          ) ?? Promise.resolve({ success: false, output: "not playing" }));
          return withProfilerHelp(line, result);
        }}
      />
      <DebugBehaviourTreeDialog
        open={treeOpen}
        onOpenChange={(open) => {
          setTreeOpen(open);
          if (!open)
            void sessionRef.current?.executeConsoleCommand(
              "behaviourtreedebug off",
            );
        }}
        trees={trees}
        classTitle={treeClassTitle}
      />
      <ConnectedDebugInspectDialog
        open={inspectorOpen}
        onOpenChange={(open) => { if (!open) closeTool("inspector"); }}
        store={inspectStore}
        assets={initialAssetCatalogRef.current.assetCatalog}
        onExecute={(line) => sessionRef.current?.executeConsoleCommand(line)
          ?? Promise.resolve({ success: false, output: "Not Playing" })}
        onSelectedIdChange={(id) => {
          inspectSelectionRef.current = id;
        }}
      />
    </div>
  );
}

/**
 * The provider re-renders for every document edit and thumbnail capture. The
 * props of a running game (its session Scene, physics and registry lists) keep
 * their identity across those, so the overlay skips them and renders for its
 * own state only.
 */
export const PlayOverlay = memo(PlayOverlayView);
