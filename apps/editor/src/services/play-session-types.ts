import type {
  AudioProjectSettings,
  createSessionSaveStorage,
  RenderSettings,
  SerializedScene,
  SerializedSceneLayer,
} from "@haptic/core";
import type { AnimClipCatalogEntry } from "@haptic/anim-graph";
import type { RuntimeDriver, SessionReportEntry } from "@haptic/runtime";
import type { CollectionCounts, GameStats } from "@haptic/debugger";
import type { DebugInspectSnapshot } from "@haptic/object-model";
import type {
  SpriteAnimationPayload,
  SpritePayload,
  TilemapPayload,
  TilesetPayload,
  ModelPayload,
  RetargetAnimationLoad,
} from "@haptic/assets";
import type {
  MaterialDocument,
  MaterialFunctionDocument,
} from "@haptic/shader-graph";
import type {
  SceneLoadProgress,
  AudioLibrary,
  EngineHandle,
  ParticleLibrary,
  PlayActorPosition,
  SceneSourceAssets,
} from "@haptic/render";
import type { SpawnableLight } from "@haptic/render/spawnable-lights";
import type {
  CommandMessage,
  ControlMessage,
  DebugObserveTarget,
  ScriptBundleEntry,
  SessionPauseCause,
  Breakpoint,
} from "@haptic/bridge";
import type { RuntimeInspectionAction, RuntimeInspectionWriteOptions } from "./runtime-inspector-client";
import type { GameWorkerHost } from "./game-worker-host";
import type { PlayPhysicsSettings } from "./play-physics";
import type {
  PerformanceProfile,
  SessionDiagnostics,
  TracePayload,
} from "@haptic/debugger";

export interface PlaySessionResult {
  diagnostics: SessionReportEntry[];
  droppedDiagnostics: number;
  /**
   * The whole report once the stopped worker finished, when its End Play raised diagnostics after `diagnostics` was
   * read; null when it raised none. In process, `diagnostics` holds them already. Never rejects.
   */
  lateDiagnostics?: Promise<{ diagnostics: SessionReportEntry[]; droppedDiagnostics: number } | null>;
  textureCountBefore: number;
  /**
   * Settles after the shared-Engine teardown confirms actual release and a
   * stopped worker was terminated, then measures the texture cache.
   * `quarantined` is true when release never confirmed; the promise never
   * rejects.
   */
  released: Promise<{
    textureCountAfter: number;
    /** True when textures created during Play outlived its release. */
    textureLeak: boolean;
    quarantined: boolean;
    /** When `textureLeak`: the retained textures by name, size, references and owner. */
    textureLeakDetail?: string;
  }>;
  /**
   * Settles once the session's view confirms its native release, before the worker's End Play finishes: true when it
   * confirmed. The editor's released Scene viewports rebuild from then on. Never rejects.
   */
  viewReleased: Promise<boolean>;
  /** Which runtime host was used. */
  runtimeMode: "worker" | "in-process";
  liveObjectCounts?: { meshes: number; textures: number };
  /**
   * The recorder payload `snapshot start` began this session, finalized by `snapshot stop` or by the runtime's own stop
   * phase: settles once the stopped runtime finished (null without a recording). Never rejects.
   */
  lastTrace: Promise<TracePayload | null>;
}

export interface PlaySession {
  canvas: HTMLCanvasElement;
  handle: EngineHandle;
  runtime: RuntimeDriver | null;
  worker: GameWorkerHost | null;
  runtimeMode: "worker" | "in-process";
  diagnostics: SessionDiagnostics<import("@haptic/render").RenderFrameReport>;
  setPaused: (paused: boolean) => void;
  setPauseReason: (reason: import("@haptic/bridge").SessionPauseReason, paused: boolean) => Promise<import("@haptic/bridge").SessionBoundaryResult>;
  setInputMode: (mode: "game" | "edit") => Promise<void>;
  /**
   * Point the graph debugger at the live instances of `target` (null stops) and follow
   * `instanceId`. The runtime answers with `onDebugRoster` and, for the followed instance
   * only, `onExecutionTrace` each tick (and a Behaviour Tree's `onBtState`).
   */
  observeGraphDebug: (target: DebugObserveTarget | null, instanceId: string | null) => void;
  /** Replace the node breakpoints a Simulation stops at (its scripts check them). */
  setBreakpoints: (breakpoints: Breakpoint[]) => void;
  /** Global Parameter Collection defaults edited during Play reach parameters the session has not set. */
  setGlobalParameterCatalog: (catalog: import("@haptic/core").GlobalParameterCatalog) => void;
  requestPausedRedraw: () => { accepted: boolean; reason?: string };
  /** Last resolved Move.x from the in-process runtime; null on the worker path. */
  lastMoveX: () => number | null;
  /** Latest snapshot actor positions for e2e collision / motion. */
  lastActorPositions: () => readonly PlayActorPosition[];
  /** Latest sim tick (in-process World clock, else last published snapshot). */
  lastTickIndex: () => number;
  /**
   * Published frames that differed from a whole-World pass, which must stay 0; null unless the session started with
   * snapshot verification (`snapshot-verification-setting.ts`). The runtime reports it with its throttled `stats`.
   */
  snapshotMismatches: () => number | null;
  /** The newest table of each thread the `allocations` console command accounts for, by thread. */
  allocationReports: () => Readonly<Record<string, string>>;
  /** Session-only Play/Preview fps cap; does not write `project.json`. */
  setFrameCap: (fps: number) => void;
  /** Actor guids spawned this session (authored scene + explicit runtime spawns); kept in test builds only, else empty. */
  spawnedActorGuids: () => readonly string[];
  executeConsoleCommand: (
    line: string,
  ) => Promise<{ success: boolean; output: string }>;
  inspectWorld: () => Promise<DebugInspectSnapshot>;
  /** Correlated typed selection and live edits; continuous drafts are coalesced. */
  requestRuntimeInspection: (action: RuntimeInspectionAction, options?: RuntimeInspectionWriteOptions) => Promise<import("@haptic/bridge").RuntimeInspectorResult>;
  /** Complete final canonical scene, captured before destructive Stop/End Play. */
  captureSimulationScene: (maxBytes?: number) => Promise<import("@haptic/runtime").SimulationSceneCaptureResult>;
  /** Advance one simulation tick while paused. */
  step: () => void;
  /**
   * Simulation's Step: one tick of a session paused only by the user, acknowledged through the
   * session boundary after the tick's commands, so the paused view can redraw the result.
   */
  stepPaused: () => Promise<import("@haptic/bridge").SessionBoundaryResult>;
  /**
   * Settles true once the runtime completes a game tick after this call, with that tick's commands (a
   * `sessionPaused` it raised included) already delivered; false if the session stops first. A frame
   * that runs no tick (paused, held for loading or shaders) does not count.
   */
  afterNextTick: () => Promise<boolean>;
  lastTrace: () => TracePayload | null;
  accountedBytes: () => number;
  liveObjectCounts: () => { meshes: number; textures: number };
  whenModelsReady: () => Promise<void>;
  modelLoadCount: () => number;
  drawCalls: () => number;
  bridgeMessagesPerSec: () => number;
  gameThread: () => PlayGameThread;
  stop: () => PlaySessionResult;
}

export interface PlaySourceCoverage {
  /**
   * What each asset of `required` requires by the registry. `required` also holds what only a document as Play reads it
   * names, without an edge here: the Fonts of its texts, the project's lookup Texture, and assets of any type that a
   * placed instance takes from its Class or Prefab since the document was saved. A load of the document itself is covered
   * by what loaded it, which read the same document, so these are there; none of them is looked at for the Model and
   * Font rules, which ask about the assets a command names and their edges.
   */
  dependencies: ReadonlyMap<string, readonly string[]>;
  /** How a message names assets, by type and name. */
  describe(guids: readonly string[]): string;
  /** The type of an asset of `required`, from the registry. */
  typeOf(guid: string): string | undefined;
  /**
   * Whether the registry still has every asset at the revision read. It does not see a Code asset's `.ts` saved on its
   * own: the loads that ask are an actor's Textures, Materials, Models and particles, which no source is part of.
   */
  current(): boolean;
}
export type PlaySourcePreparation = {
  sources: SceneSourceAssets;
  controls?: ControlMessage[];
  getControls?: () => ControlMessage[];
  release(): void;
  controlsAfterRelease?: () => ControlMessage[];
  required?: ReadonlySet<string>;
  /** What a further load needs to know to use these instead of its own. */
  coverage: PlaySourceCoverage;
};
export type PlaySceneSourceLoader = (guid: string, options: {
  consumer: string; signal: AbortSignal;
  /** The share of the Scene's files read so far, 0 to 1. */
  onProgress?: (progress: number) => void;
}) => Promise<PlaySourcePreparation & { scene: SerializedScene; /** The Scene's baked reverb field, if any. */ audioReverb: Uint8Array | null }>;
export type PlayAssetSourceLoader = (guids: string[], options: {
  consumer: string; signal: AbortSignal; onProgress?: (progress: number) => void;
  /** The assets asked for and everything they require, as soon as that is known and before their files are read. */
  onRequired?: (guids: ReadonlySet<string>) => void;
  /** Orders this load's source reads against other queued work; default gameplay. */
  priority?: import("@haptic/core").RuntimeAssetSchedulerPriority;
  fontModes?: import("@haptic/render").CommandFontModes;
}) => Promise<PlaySourcePreparation>;

/** One Print node message as the HUD and console show it. */
export interface PlayPrintEntry {
  message: string;
  key: string;
  duration: number;
  color: string;
}

export type PlayHudStats = Pick<GameStats, "fps" | "scriptMs" | "physicsMs" | "publishMs"> & Partial<GameStats> & {
  frameId: number;
  /** What the runtime holds that can grow (the `stats` command's `live`). */
  live?: import("@haptic/bridge").RuntimeLiveCounts;
};

/** The game thread as the page sees it (`PlayProbe.gameThread`). */
export interface PlayGameThread {
  /** The runtime's latest `stats`, five a second; null before the first. */
  stats: PlayHudStats | null;
  /** `HostFrameDriver.pace`. */
  pace: { ticks: number; busyTicks: number; answerMs: number };
  /** Frames the game left unanswered past the watchdog so far. */
  unanswered: number;
  /** Each thread's garbage collections since `collections on`; null while off. No worker: the game runs in the page. */
  collections?: { page: CollectionCounts; worker: CollectionCounts | null } | null;
}

/** What `startPlaySession` takes. The session works on its own shallow copy, which releasing the initial sources prunes. */
export type PlaySessionOptions = {
  /** Preview uses the packaged player, never this in-process presentation host. */
  mode?: "play" | "simulate";
  sessionGeneration?: number;
  /** Transfer the preparation overlay, including wipe-on-start, to this owner. */
  simulationSaveStorage?: ReturnType<typeof createSessionSaveStorage>;
  /** Authoring asset identities admitted by preparation; this does not load assets. */
  simulationAssetGuids?: readonly string[];
  onRetentionUnavailable?: (reason: string) => void;
  saveGame?: import("@haptic/core").SaveGameConfiguration;
  /** The project's rendering settings with this device's Scalability: the session's starting values. */
  renderSettings?: import("@haptic/core").RenderSettings;
  /** `renderSettings` with the editor's Rendering Overrides (Engine Settings), as the session's console reads them back. */
  consoleRenderSettings?: import("@haptic/core").RenderSettings;
  canvas: HTMLCanvasElement;
  sharedEngine: EngineHandle["engine"];
  injectFixtureThrow?: boolean;
  /**
   * At Stop, keep the textures Play leased uploaded for the next Play (`retainTexturesForNextPlay`): set while the
   * editor's world stays loaded during Play, never under Drop Editor World During Simulation and Play.
   */
  retainTexturesForNextPlay?: boolean;
  /** Scene physics world and gravity from the open scene document. */
  physics?: PlayPhysicsSettings;
  /** Compiled project graphs to run for this session. */
  scripts?: readonly ScriptBundleEntry[];
  /** Game libraries of enabled gameplay Extensions, evaluated before the session's scripts. */
  extensionLibraries?: readonly import("@haptic/core").ExtensionGameLibrary[];
  /** The light parts the startup sources may spawn (`spawnableLightsOfLoad`); defaults to those of `scripts`. */
  spawnableLights?: ReadonlyMap<string, SpawnableLight>;
  /** Authored scene instantiated in the worker. */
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
  /** Whether what Play started with is still as it was read; false once one of its assets was saved. */
  initialSourcesCurrent?: () => boolean;
  releaseInitialSources?: () => void | ControlMessage[];
  sessionSources?: SceneSourceAssets;
  getAssetLoadState?: (guid: string) => import("@haptic/core").RuntimeAssetLoadState;
  /** Has `listener` called each time the storage no longer says that a load failed; what comes back ends it. */
  onAssetFailuresForgotten?: (listener: () => void) => () => void;
  getSourceControls?: () => ControlMessage[];
  sceneLayers?: Array<{ guid: string; layer: SerializedSceneLayer }>;
  onStats?: (stats: PlayHudStats) => void;
  onLog?: (message: string, severity: string) => void;
  /** Each log the runtime raises (Log nodes included), with its category; the host's Output Log feed. */
  onRuntimeLog?: (entry: { category: string; severity: string; message: string }) => void;
  onPrint?: (entry: PlayPrintEntry) => void;
  /** The project's Play Frame Cap (`playFrameCap`), resolved for this device as the session starts; omitted: Automatic. */
  frameCap?: import("@haptic/core").PlayFrameCap;
  /** Project Garbage Collection Interval in real seconds; omitted → 1. */
  garbageCollectionIntervalSeconds?: number;
  /** Project Physics Rate in Hz; omitted → 60. */
  physicsRate?: number;
  /** Project Max Physics Steps per Frame; omitted → 4. */
  maxPhysicsStepsPerFrame?: number;
  /** Engine Settings trace retention budget, captured when Play starts. */
  traceByteBudget?: number;
  onProfile?: (profile: PerformanceProfile) => void;
  /** AnimationGraph documents for `loadAnimGraphs` / `registerAnimGraph`. */
  animGraphs?: ReadonlyArray<{ guid: string; document: unknown }>;
  /** BehaviourTree / Blackboard documents for worker load. */
  behaviourTrees?: ReadonlyArray<{ guid: string; document: unknown }>;
  blackboards?: ReadonlyArray<{ guid: string; document: unknown }>;
  /** Sprite payloads keyed by asset guid for Play clip UV seeks. */
  spritePayloads?: ReadonlyMap<string, SpritePayload>;
  /** Sprite Animation clips referenced by loaded Animation Graphs. */
  spriteAnimationPayloads?: ReadonlyMap<string, SpriteAnimationPayload>;
  /** Tilemap / tileset payloads for Play chunk meshes and Rapier chains. */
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
  fontFaceEntries?: readonly import("@haptic/render").FontAssetEntry[];
  fontDefaultGuid?: string | null;
  fontCssStack?: string;
  fontCssStackByGuid?: ReadonlyMap<string, string>;
  fontPixelSize?: number;
  fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  /** The 2D Text layout fonts measured at preparation: they reach the game worker in its `load`, before any layout. */
  text2dLayoutFonts?: import("@haptic/core").Text2DLayoutFonts;
  modelBytes?: ReadonlyMap<string, Uint8Array>;
  modelPayloads?: ReadonlyMap<string, ModelPayload>;
  /** Complex Collision meshes cooked during source preparation; Play never re-cooks them. */
  complexMeshes?: ReadonlyMap<string, import("@haptic/core").CollisionTriangleMesh>;
  /** Answers the runtime's `requestComplexCollision` for a Model the content scan missed. */
  cookComplexCollision?: (assetGuid: string) => Promise<import("@haptic/core").CollisionTriangleMesh | null>;
  modelClipAnimationGuids?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  retargetAnimationLoads?: ReadonlyMap<
    string,
    readonly RetargetAnimationLoad[]
  >;
  loadAudioSourceBytes?: import("@haptic/render").AudioSourceBytesLoader;
  audioLibrary?: AudioLibrary;
  /** Animation / Sprite Animation clip metadata for BT Play Animation. */
  animClipCatalog?: readonly AnimClipCatalogEntry[];
  particleLibrary?: ParticleLibrary;
  /** Baked Scene `audioReverb` bytes; Play imports and never generates. */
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
  materialDocuments?: ReadonlyMap<string, MaterialDocument>;
  materialFunctions?: ReadonlyMap<string, MaterialFunctionDocument>;
  /** Reads bake assets (project registry or packed container). */
  postProcessingEnabled?: boolean;
  hardwareScalingLevel?: number;
  pixelsPerUnit?: number;
  /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`). */
  collisionPresets?: readonly import("@haptic/core").CollisionPreset[];
  /** Project color palettes (`ProjectSettings.colorPalettes`), read only during Play. */
  colorPalettes?: readonly import("@haptic/core").ColorPalette[];
  /** The project's tags (`ProjectSettings.tags`), for the debugger's text of variables that hold some. */
  tags?: import("@haptic/core").TagRegistry;
  sortingLayers?: readonly string[];
  pixelPerfect?: boolean;
  /** Pixel-Perfect Mode with Nearest Texture Filtering (`pixelMatchedCameras`), for the runtime's camera rays. */
  pixelMatchedCameras?: boolean;
  /** Overlay 2DButton pick floor in CSS pixels. */
  touchMinTargetPx?: number;
  /** Baked Scene navmesh bytes; Play imports and never generates. */
  navmeshBytes?: Uint8Array | null;
  sceneNavmeshBytes?: ReadonlyMap<string, Uint8Array>;
  sceneComponentChunks?: ReadonlyMap<string, Uint8Array>;
  audioReverbByScene?: ReadonlyMap<string, Uint8Array>;
  infiniteLoopDetection?: boolean;
  /** Simulation: pause the first time each node reports an error (Engine Settings, Pause on Errors). */
  pauseOnErrors?: boolean;
  /** Simulation: the enabled node breakpoints when it starts; `setBreakpoints` changes them. */
  breakpoints?: Breakpoint[];
  loopCount?: number;
  inputAssets?: import("@haptic/core").InputAssetDefinition[];
  dataAssets?: import("@haptic/core").DataAssetCatalogEntry[];
  /** The Curves, Camera Shakes and Timeline Clips scripts read, from the Game Instance's On Init on. */
  curveAssets?: import("@haptic/core").CurveAssetCatalogEntry[];
  cameraShakeAssets?: import("@haptic/core").CameraShakeCatalogEntry[];
  timelineClipAssets?: import("@haptic/core").TimelineClipAssetCatalogEntry[];
  /** Global Parameter Collection defaults for Set and Get Global Parameter. */
  globalParameterCatalog?: import("@haptic/core").GlobalParameterCatalog;
  /** Packaged authored assets the Asset Registry nodes query, snapshotted when Play starts. */
  assetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
  /** Project assets the packaged set leaves out, so an Asset Registry query that misses them warns. */
  unpackagedAssetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
  focusNavigation?: import("@haptic/core").FocusNavigationSettings;
  /** Project Scene Layer post-processing, snapshotted when Play starts. */
  sceneLayerPostProcessStack?: import("@haptic/core").SceneLayerPostProcessEntry[];
  /** Called when a session-fatal diagnostic (infinite loop) arrives. */
  onFatalDiagnostic?: () => void;
  /** Called when the runtime ended its own session (console `quit`); the host stops as for its Stop control. */
  onSessionEnded?: () => void;
  /** When true, pause after Play boot so `boot.play`'s resume cannot undo it. */
  pauseOnPlay?: boolean;
  onSceneLoading?: (state: SceneLoadProgress | null) => void;
  /** A scene load failed; it stays pending until the session stops, and the session reports a fatal diagnostic next. */
  onSceneLoadFailed?: () => void;
  onSessionPaused?: (paused: boolean, cause?: SessionPauseCause) => void;
  onShowFps?: (enabled: boolean) => void;
  onStatHighlight?: (name: string, enabled: boolean) => void;
  onFreeCam?: (enabled: boolean) => void;
  onSetRenderResolution?: (width: number, height: number) => void;
  onRenderOutputChanged?: (settings: RenderSettings) => void;
  onBehaviourTreeDebug?: (enabled: boolean) => void;
  onBehaviourTreeSnapshot?: (
    trees: readonly import("@haptic/bridge").DebugBehaviourTree[],
  ) => void;
  onDebugRoster?: (roster: Extract<CommandMessage, { type: "debugRoster" }>) => void;
  onExecutionTrace?: (trace: Extract<CommandMessage, { type: "executionTrace" }>) => void;
  /** A trace recording started, whoever asked for it. */
  onTraceStarted?: () => void;
  /** A trace recording ended while the session runs; one still recording at Stop arrives with `lastTrace`. */
  onTrace?: (trace: TracePayload) => void;
  onDebugVariables?: (report: Extract<CommandMessage, { type: "debugVariables" }>) => void;
  onBtState?: (state: Extract<CommandMessage, { type: "btState" }>) => void;
};
