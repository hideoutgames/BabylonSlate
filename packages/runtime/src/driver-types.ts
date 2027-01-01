import type {
  CommandMessage,
  ControlMessage,
  DebugObserveTarget,
  Breakpoint,
  DiagnosticOperationRequest,
  DiagnosticOperationResult,
  GameSessionMode,
  RuntimeInspectorRequest,
  RuntimeInspectorResult,
  RuntimeSceneContent,
  SessionBoundaryRequest,
  SessionBoundaryResult,
  SessionPauseReason,
  SimulationCaptureRequest,
  SimulationQuiesceRequest,
} from "@haptic/bridge";
import type { AnimClipCatalogEntry, AnimGraphDocument } from "@haptic/anim-graph";
import type { ModelPayload, SpriteAnimationPayload, SpritePayload, TilemapPayload, TilesetPayload } from "@haptic/assets";
import type { BehaviourTreeDocument, BlackboardDocument } from "@haptic/behaviour-tree";
import type {
  GameEnvironment,
  CollisionTriangleMesh,
  DrawnCameraView,
  FocusNavigationSettings,
  InputAssetDefinition,
  MaterialParameterCatalog,
  ParticleParameterCatalog,
  OverlaySafeAreaInsets,
  RenderSettings,
  RenderTargetPayload,
  RenderTargetTexturePayload,
  RuntimeAssetLoadState,
  SaveGameService,
  ScalabilityAcknowledgement,
  ScalabilityRequest,
  ScalabilityResult,
  ScalabilitySnapshot,
  SceneStreamingState,
  SerializedScene,
  SerializedSceneLayer,
  Transform,
  WaterDefinition,
} from "@haptic/core";
import type { RegisteredCommand, TracePayload } from "@haptic/debugger";
import type { InputBindingControls, RawInputEvent, ResolvedInputTick } from "@haptic/input";
import type { NavObstacleKind, NavPoint } from "@haptic/navigation";
import type { Actor, EngineObject, DebugInspectSnapshot, Scene, SceneLayer, World } from "@haptic/object-model";
import type { RegisteredPostProcess } from "./scene-post-process";
import type { PhysicsWorldKind } from "@haptic/physics";
import type { RuntimeDiagnostic, SessionDiagnosticAggregator } from "./diagnostics";
import type { LogSeverity } from "./log-ring";
import type { FrameOptions } from "./tick-pipeline";
import type { PhysicsWorldSync } from "./physics-sync";
import type { PhysicsPose } from "./physics-interpolation";
import type { CooperativeSceneLoadingOptions } from "./scene-realization-work";
import type { AcquireRuntimeScene } from "./scene-source";
import type { CompiledScript } from "./script-host";
import type { RuntimeSaveGameOptions } from "./session-boundaries";
import type { SimulationSceneCaptureResult } from "./simulation-scene-capture";
import type { AnchorEntry } from "./stack-map";
import type { DebugTagPaths } from "./script-debug";

// The runtime driver's public types. `driver.ts` and the package index
// re-export them, so existing imports keep working.

export interface RuntimeDriverOptions {
  sessionGeneration?: number;
  /** Real seconds between object collection passes (Project Settings › Garbage Collection Interval). */
  garbageCollectionIntervalSeconds?: number;
  sessionMode?: GameSessionMode;
  /** Catalog identity only; registering an available class never reads its source. */
  classAssetGuids?: Readonly<Record<string, string>>;
  consoleCommands?: ReadonlyArray<import("@haptic/core").ConsoleCommandMetadata & { classId: string; assetGuid: string }>;
  /** JSON data and shared Structures snapshotted at session startup. */
  dataAssets?: import("@haptic/core").DataAssetCatalogEntry[];
  /** Curve assets of the initial sources; later sources replace them with `registerSceneContent`. */
  curveAssets?: import("@haptic/core").CurveAssetCatalogEntry[];
  /** Camera Shake assets of the initial sources; later sources replace them with `registerSceneContent`. */
  cameraShakeAssets?: import("@haptic/core").CameraShakeCatalogEntry[];
  /** 2D and 3D Timeline Clip assets of the initial sources; later sources replace them with `registerSceneContent`. */
  timelineClipAssets?: import("@haptic/core").TimelineClipAssetCatalogEntry[];
  /** Packaged authored assets the Asset Registry nodes query; omitted means an empty catalog. */
  assetCatalog?: readonly import("@haptic/core").RuntimeAssetCatalogEntry[];
  /**
   * Editor Play only: project assets that are not packaged. Queries still exclude them; a query
   * that would have matched one warns once per folder (`runtime.assetRegistryUnpackaged`).
   */
  unpackagedAssetCatalog?: readonly import("@haptic/core").RuntimeAssetCatalogEntry[];
  /** The project's rendering settings with the Scalability the session starts from (`RenderSettings`). */
  renderSettings?: RenderSettings;
  /** Initial render cap for console readback; does not change the simulation step. */
  frameCap?: number;
  /** `frameCap` is what the project's Automatic Play Frame Cap gave this device (`resolvePlayFrameCap`). */
  frameCapAutomatic?: boolean;
  /** Serialized trace retention budget in bytes for this session. */
  traceByteBudget?: number;
  project?: { name: string; version: string; buildNumber: number };
  /** Where the session runs (the System nodes read it); `DEFAULT_GAME_ENVIRONMENT` when omitted. */
  environment?: GameEnvironment;
  /** URL of the game's `legal/THIRD-PARTY-NOTICES.txt` (same origin); Get Third-Party Notices fails without one. */
  thirdPartyNoticesUrl?: string;
  /** Game libraries of enabled gameplay Extensions, dependencies first (`extensions.<libraryName>` in scripts). */
  extensionLibraries?: readonly import("@haptic/core").ExtensionGameLibrary[];
  seed: number;
  /** The fixed physics step in seconds, 1 / Physics Rate (Project Settings › Physics); default 1/60. */
  dt?: number;
  /** Max Physics Steps per Frame (Project Settings › Physics), 1..8; default 4. With `dt` it sets the frame clamp. */
  maxPhysicsStepsPerFrame?: number;
  maxActors?: number;
  onCommand?: (command: CommandMessage) => void;
  /** Authored Input Action / Input Axis assets; the starter controls when omitted. */
  inputAssets?: InputAssetDefinition[];
  focusNavigation?: Partial<FocusNavigationSettings>;
  /** Project Scene Layer post-processing: the passes the session's shared layer stack starts with (normalized there). */
  sceneLayerPostProcessStack?: readonly import("@haptic/core").ScenePostProcessEntry[];
  /** Scene physics world kind (defaults to 3d). */
  physicsWorld?: PhysicsWorldKind;
  gravity?: [number, number, number];
  /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`); omitted: every collider is Custom. */
  collisionPresets?: readonly import("@haptic/core").CollisionPreset[];
  /** Project color palettes (`ProjectSettings.colorPalettes`), read only; omitted: every Palette Color is unresolved. */
  colorPalettes?: readonly import("@haptic/core").ColorPalette[];
  /** The project's Audio Mixer (Project Settings), whose volumes Get Global Volume and Get Channel Volume read until a script sets its own; omitted: none is selected. */
  audioMixer?: import("@haptic/assets").AudioMixerPayload | null;
  /** Worker-resolvable URL for HavokPhysics.wasm (3d Play). */
  havokWasmUrl?: string;
  /** Skip wasm backends (tests / CI without wasm). */
  preferSoftwarePhysics?: boolean;
  /** Authored scene to instantiate on `realizePlayWorld`. */
  playScene?: SerializedScene;
  playSceneGuid?: string;
  /** Class id for the session GameInstance singleton. */
  gameInstanceClass?: string;
  /** Extra authored scenes `changescene` can instantiate by guid or name. */
  sceneLibrary?: Readonly<Record<string, SerializedScene>>;
  /** Cold source preparation; ownership lasts until the consuming instance retires. */
  acquireScene?: AcquireRuntimeScene;
  /** Baked navigation keyed by canonical scene guid, selected before Begin Play. */
  sceneNavmeshBytes?: Readonly<Record<string, Uint8Array>>;
  /** Binary Landscape (HPLD) and Foliage (HPFG) component chunks keyed by `<sceneGuid>:<chunkId>`, decoded once on component realization. */
  sceneComponentChunks?: Readonly<Record<string, Uint8Array>>;
  /** Display name or library key → canonical scene asset guid. */
  sceneGuidByKey?: Readonly<Record<string, string>>;
  /**
   * Overlay documents the session compositor can instantiate by guid or name. Each is already
   * `normalizeSceneLayer` output (Play and the player normalize as they read); the runtime reads it as is.
   */
  sceneLayerLibrary?: Readonly<Record<string, SerializedSceneLayer>>;
  /** When false, debug-tier console commands are stripped (non-debug export stand-in). */
  includeDebugCommands?: boolean;
  /**
   * Check every snapshot publish against a whole-World pass (`snapshot-verification.ts`), reported as `stats`
   * `snapshotMismatches`, which must stay 0. Omitted: the module switch `verifySnapshotPublishes`.
   */
  verifySnapshotPublishes?: boolean;
  /**
   * False strips the debug lines of Line Trace and Project Cursor to Scene,
   * even for an explicit `drawDebug: true`; the release player sets it. True
   * or omitted (Play, Preview Build) keeps their Draw Debug rules.
   * `ctx.drawDebug` is unaffected.
   */
  traceDebugDraw?: boolean;
  /** Ends the session when its scripts exceed `loopCount` loop iterations in one tick. */
  infiniteLoopDetection?: boolean;
  /** Iterations in one tick that count as infinite when detection is on. */
  loopCount?: number;
  /**
   * Simulation: the first error from each node (by code, asset and node, as the session report
   * groups them) pauses the session at the end of the tick and sends `sessionPaused` with its cause.
   */
  pauseOnErrors?: boolean;
  /**
   * Node breakpoints from the first run on: in Class graphs (scripts compiled with `instrumentExecutionTrace`),
   * Behaviour Trees and State Machines. A hit (a run that meets the breakpoint's condition and hit count)
   * pauses the session at the end of the tick and sends `sessionPaused` with its location and object.
   */
  breakpoints?: readonly Breakpoint[];
  /** Audio asset guids known to this Play session (BT PlaySound fail-on-missing). */
  audioAssetGuids?: readonly string[];
  materialParameterCatalog?: MaterialParameterCatalog;
  /** Each Particle System's parameters, for Get, Set and Reset Particle Parameter. */
  particleParameterCatalog?: ParticleParameterCatalog;
  /** Every Global Parameter Collection's parameters by collection guid. */
  globalParameterCatalog?: import("@haptic/core").GlobalParameterCatalog;
  materialTextureAssetGuids?: readonly string[];
  materialCubeTextureAssetGuids?: readonly string[];
  renderTargets?: Readonly<Record<string, RenderTargetPayload>>;
  renderTargetTextures?: Readonly<Record<string, RenderTargetTexturePayload>>;
  /** Animation / Sprite Animation clip metadata for BT Play Animation. */
  animClipCatalog?: readonly AnimClipCatalogEntry[];
  /** AnimationGraph documents keyed by asset guid (worker `loadAnimGraphs`). */
  animGraphs?: Readonly<Record<string, AnimGraphDocument>>;
  /** BehaviourTree documents keyed by asset guid (worker `loadBehaviourTrees`). */
  behaviourTrees?: Readonly<Record<string, BehaviourTreeDocument>>;
  blackboards?: Readonly<Record<string, BlackboardDocument>>;
  tilemaps?: Readonly<Record<string, TilemapPayload>>;
  waters?: Readonly<Record<string, WaterDefinition>>;
  tilesets?: Readonly<Record<string, TilesetPayload>>;
  sprites?: Readonly<Record<string, SpritePayload>>;
  spriteAnimations?: Readonly<Record<string, SpriteAnimationPayload>>;
  models?: Readonly<Record<string, ModelPayload>>;
  complexMeshes?: Readonly<Record<string, CollisionTriangleMesh>>;
  pixelsPerUnit?: number;
  /**
   * Pixel-Perfect Mode with Nearest Texture Filtering: orthographic cameras are pixel-matched (`pixelMatchedView`), so
   * the camera rays and view size reads follow the same framing the renderer draws.
   */
  pixelMatchedCameras?: boolean;
  texturePixelSizes?: Readonly<Record<string, { width: number; height: number }>>;
  /** The 2D Text layout fonts the host measured at load: Scene Layer layout measures text from them (`SceneLayerTextLayout`). */
  text2dLayoutFonts?: import("@haptic/core").Text2DLayoutFonts;
  /** The host measures the layout fonts after the load and sends them (`addText2DLayoutFonts`); Scene Layers hold readiness until then. */
  text2dLayoutFontsPending?: boolean;
  /**
   * Hold OnSceneFinishLoading until `notifySceneModelsReady`. Every worker
   * `load` sets this; in-process tests leave it false.
   */
  deferSceneModelsReady?: boolean;
  deferMaterialEdits?: boolean;
  simulationAssetGuids?: string[];
  /** Wait for the host Loading UI to paint before retiring or realizing a Scene; every worker `load` sets this. */
  deferSceneLoadingPaint?: boolean;
  /** Real Play/player yield actor work; immediate harnesses keep the default. */
  cooperativeSceneLoading?: boolean | CooperativeSceneLoadingOptions;
}

export interface RuntimeDriver {
  notifyAssetPreloadResult(result: import("@haptic/core").RuntimeAssetPreloadHostResult): void;
  setAssetLoadStates(states: readonly { guid: string; state: RuntimeAssetLoadState }[]): void;
  configureSaveGame(options: RuntimeSaveGameOptions): SaveGameService;
  getSaveGameService(): SaveGameService | undefined;
  registerSaveActor(actor: EngineObject, persistentId?: string): void;
  readonly inputBindings: InputBindingControls;
  start(): void;
  stop(): void;
  /**
   * The host starts a task of its own (a worker message): what a breakpoint or a step let run on has finished, and a
   * pause holds everything from here. A runtime nobody tells finds out in a timer.
   */
  nextTask(): void;
  /** Every save requested so far, Event On End's included, has been written, or has failed and was reported. */
  savesSettled(): Promise<void>;
  pause(reason?: SessionPauseReason): void;
  resume(reason?: SessionPauseReason): void;
  requestSessionBoundary(request: SessionBoundaryRequest): Promise<SessionBoundaryResult>;
  requestRuntimeInspector(request: RuntimeInspectorRequest): Promise<RuntimeInspectorResult>;
  cancelRuntimeInspector(request: { sessionGeneration: number; requestId: number }): void;
  requestDiagnosticOperation(request: DiagnosticOperationRequest): Promise<DiagnosticOperationResult>;
  quiesceSimulation(request: SimulationQuiesceRequest): Promise<SessionBoundaryResult>;
  captureSimulationState(request: SimulationCaptureRequest): Promise<SimulationSceneCaptureResult>;
  applyRuntimeMaterialEditResult(message: Extract<ControlMessage, { type: "runtimeMaterialEditPrepared" | "runtimeMaterialEditApplied" }>): void;
  tick(): void;
  /**
   * One frame of game logic for `realDeltaSeconds` of host time (clamped to four fixed steps), running the fixed
   * physics steps the accumulated real time owes. `frameTimeMs` is the host clock the frame stands for, in epoch
   * milliseconds (`performance.timeOrigin` plus the frame clock), carried as `SnapshotHeader.poseTimeMs`;
   * `physicsSteps` forces the step count (trace replay). `tick()` is one fixed-step frame with one physics step.
   */
  frame(realDeltaSeconds: number, options?: FrameOptions): void;
  pushInput(events: readonly RawInputEvent[]): void;
  pushInputBuffer(buffer: ArrayBuffer): void;
  /** Most recent resolved input tick (empty before the first tick). */
  getResolvedInput(): ResolvedInputTick;
  copySnapshot(out: Float32Array): boolean;
  /** SharedArrayBuffer snapshot pair for lock-free cross-thread reads, or null when unavailable. */
  sharedSnapshotBuffers(): import("@haptic/bridge").SharedSnapshotBuffers | null;
  /** Update the main-thread visibility bitset for `whenVisible` Animation Graph actors. */
  setAnimVisibility(visible: Uint32Array, maxSlotId: number): void;
  /** The render slot commands about this actor name, such as `captureRagdollPose`; undefined without one. */
  actorSlot(actor: Actor): number | undefined;
  /** The renderer's Inside Frustum report (`insideFrustum` control); the runtime owns `inside` from now on. */
  applyInsideFrustum(inside: Uint32Array, serial: number): void;
  /** The Portals into Scenes with Auto Load that Play's view sees (`portalsInView` control). */
  applyPortalsInView(portals: readonly (readonly [key: string, size: number])[]): void;
  readonly snapshotCapacity: number;
  readonly snapshotGeneration: number;
  /**
   * Counts the snapshots written; equal across two reads when no tick, edit or realization wrote a newer pose
   * between them, so a transport posts a pose only when it moved.
   */
  readonly snapshotSerial: number;
  /** Frames run so far: the `frameId` the next snapshot write carries, and what a `frameDone` answer reports. */
  readonly frameId: number;
  getWorld(): World;
  getDiagnostics(): SessionDiagnosticAggregator;
  /** Add a host/native console message to both live output and dumplog. */
  reportLog(message: string, severity?: LogSeverity, category?: string): void;
  registerAnchors(assetGuid: string, anchors: readonly AnchorEntry[]): void;
  reportError(
    error: unknown,
    frameId?: number,
    hint?: { btNodeId?: string; assetGuid?: string },
  ): RuntimeDiagnostic | null;
  /** Load compiled graph modules and register their source anchors. */
  loadScripts(scripts: readonly CompiledScript[]): Promise<void>;
  /** Replace the script union with `scripts` plus the held scripts `retain` names (by `compiledScriptKey`). */
  replaceScriptSources(scripts: readonly CompiledScript[], retain?: readonly string[]): Promise<void>;
  /** Spawn an actor whose lifecycle hooks run its class's compiled graphs. */
  spawnScriptedActor(options: {
    classId: string;
    variables?: Record<string, unknown>;
    implementedInterfaces?: string[];
    transform?: Transform;
  }): Actor | null;
  /**
   * Instantiate `playScene` with compiled script hooks. Idempotent. Call after
   * `loadScripts` so Begin Play binds on spawn.
   */
  realizePlayWorld(): void | Promise<void>;
  /** Start Game Instance during cooperative boot, with scene phases suspended. */
  beginPlayLoading(): boolean;
  finishPlayLoading(): void;
  /** How far the host is through the matching deferred load's models, textures, shaders and first frame, 0 to 1. */
  notifySceneLoadProgress(sceneAssetGuid: string, sceneLoadId: number, progress: number): void;
  /** Complete the matching deferred load after the host presents its ready frame. */
  notifySceneModelsReady(sceneAssetGuid: string, sceneLoadId: number): void;
  loadSceneStream(target: unknown, blocking?: boolean): Promise<void>;
  /** Resolve a cold Scene before replacing the current, still-valid Scene. */
  changeSceneAsync(sceneKey: string): Promise<void>;
  unloadSceneStream(target: unknown, blocking?: boolean): Promise<void>;
  getTargetSceneName(target: unknown): string;
  getSceneState(target: unknown): SceneStreamingState;
  getSceneLoadProgress(target: unknown): number;
  notifySceneStreamReady(actorGuid: string, streamLoadId: number): void;
  notifySceneStreamProgress(actorGuid: string, streamLoadId: number, progress: number): void;
  notifySceneStreamFailed(actorGuid: string, streamLoadId: number, message: string): void;
  notifySceneLoadingPainted(sceneAssetGuid: string, sceneLoadId: number): void;
  notifySceneLayerReady(layerId: string, layerLoadId: number): void;
  notifySceneLayerLoadingPainted(layerId: string, layerLoadId: number): void;
  /** Start downloading and compiling the native engines `loadPhysics` will install. */
  preloadPhysics(): void;
  /** Upgrade from software to Havok/Rapier when available. */
  loadPhysics(): Promise<void>;
  getPhysicsSync(): PhysicsWorldSync | null;
  /**
   * The actor's true local pose, as the latest physics step left it, while display interpolation shows it at a blend
   * of its last two steps (`actor.transform`); null when the actor shows its true pose. Save Game and replication
   * read this, never the displayed pose.
   */
  physicsPose(actor: Actor): PhysicsPose | null;
  /** A Scene Layer instance's own physics world; null when the layer did not enable physics. */
  getSceneLayerPhysicsSync(layerGuid: string): PhysicsWorldSync | null;
  createSceneLayer(
    assetGuid: string,
    zOrder?: number,
    ownerSceneGuid?: string | null,
  ): SceneLayer | null;
  removeSceneLayer(layerGuid: string): void;
  clearSceneLayers(): void;
  /** Register Scene Post-Processing on the current Scene. */
  registerScenePostProcess(materialGuid: string): RegisteredPostProcess<Scene> | null;
  /** Unregister Scene Post-Processing on the current Scene. */
  unregisterScenePostProcess(materialGuid: string): void;
  /** Register Scene Layer Post-Processing on the stack every Scene Layer shares. */
  registerSceneLayerPostProcess(materialGuid: string): void;
  /** Unregister Scene Layer Post-Processing from the stack every Scene Layer shares. */
  unregisterSceneLayerPostProcess(
    materialGuid: string,
  ): void;
  applySceneLayerResize(
    outputWidth: number,
    outputHeight: number,
    canvasWidth?: number,
    canvasHeight?: number,
    safeAreaInsets?: Partial<OverlaySafeAreaInsets>,
  ): void;
  applySceneLayerPointer(
    message: Extract<ControlMessage, { type: "sceneLayerPointer" }>,
  ): void;
  applySceneLayerControl(message: Extract<ControlMessage, { type: "sceneLayerControl" }>): void;
  applySceneLayerFocusNavigate(reverse: boolean): void;
  /** The compositor measured a Desired Scene Layer's content: its view. */
  applySceneLayerView(layerId: string, view: { width: number; height: number; center: readonly [number, number] }): void;
  /** The view Play's last world draw went through a possessed camera; cursor and touch projection cast through it. */
  applyGameView(view: DrawnCameraView): void;
  /**
   * The editor's graph debugger watches `target` and follows `instanceId`: publish `debugRoster` for
   * the target and, for that instance only, a per-tick `executionTrace` (and a Behaviour Tree's
   * `btState`, starting with its current state). Null `target` stops. `tagPaths` are the project's tags by id.
   */
  applyDebugObserve(target: DebugObserveTarget | null, instanceId: string | null, tagPaths?: DebugTagPaths): void;
  /** Replaces the node breakpoints. */
  applyBreakpoints(breakpoints: readonly Breakpoint[]): void;
  /** Global Parameter Collections edited during Play: each listed collection replaces its own. */
  applyGlobalParameterCatalog(catalog: unknown): void;
  applySceneLayerScroll(layerId: string, actorId: string, componentId: string, deltaX: number, deltaY: number): void;
  applyAudioVoiceEnded(
    message: Extract<ControlMessage, { type: "audioVoiceEnded" }>,
  ): void;
  applyParticlePlaybackEnded(
    message: Extract<ControlMessage, { type: "particlePlaybackEnded" }>,
  ): void;
  applyRagdollPoseCaptured(message: Extract<ControlMessage, { type: "ragdollPoseCaptured" }>): void;
  applyScalabilityStatus(acknowledgement: ScalabilityAcknowledgement): void;
  requestScalability(request: ScalabilityRequest): ScalabilityResult;
  getScalability(): ScalabilitySnapshot;
  executeConsoleCommand(command: string): { success: boolean; output: string };
  executeConsoleCommandAsync(command: string): Promise<{ success: boolean; output: string }>;
  inspectWorld(): DebugInspectSnapshot;
  invokeScriptEvent(
    classId: string,
    event: string,
    self?: EngineObject | null,
    args?: Record<string, unknown>,
  ): void;
  listConsoleCommands(): readonly RegisteredCommand[];
  stopTrace(): TracePayload | null;
  /** Time dilation (`slomo`) from the next tick, clamped to `0..8`; non-finite rates are ignored. */
  setTimeDilation(rate: number): void;
  /**
   * Game pause (Set Game Paused), from the next tick: only what ticks on pause runs (`runtime-game-pause.ts`).
   * Unlike `pause`, the session keeps ticking.
   */
  setGamePaused(paused: boolean): void;
  isGamePaused(): boolean;
  registerAnimGraph(guid: string, document: AnimGraphDocument): void;
  registerBehaviourTree(guid: string, document: BehaviourTreeDocument): void;
  registerBlackboard(guid: string, document: BlackboardDocument): void;
  registerSceneContent(content: RuntimeSceneContent): void;
  registerWaterContent(content: ReadonlyMap<string, WaterDefinition> | Readonly<Record<string, WaterDefinition>>): void;
  /** Add a source acquisition's 2D Text layout fonts (null: the host measures none); Scene Layer text lays out again from them. */
  addText2DLayoutFonts(fonts: import("@haptic/core").Text2DLayoutFonts | null): void;
  /** Add glyphs the host measured on `requestText2DGlyphs`; Scene Layer text lays out again from them. */
  addText2DGlyphs(table: import("@haptic/core").Text2DFontMetricsTable): void;
  registerTileContent(options: {
    tilemaps: Readonly<Record<string, TilemapPayload>> | ReadonlyMap<string, TilemapPayload>;
    tilesets: Readonly<Record<string, TilesetPayload>> | ReadonlyMap<string, TilesetPayload>;
    pixelsPerUnit?: number;
  }): void;
  registerSpriteContent(options: {
    sprites: Readonly<Record<string, SpritePayload>> | ReadonlyMap<string, SpritePayload>;
    spriteAnimations:
      | Readonly<Record<string, SpriteAnimationPayload>>
      | ReadonlyMap<string, SpriteAnimationPayload>;
    pixelsPerUnit?: number;
  }): void;
  registerModelContent(options: {
    models: Readonly<Record<string, ModelPayload>> | ReadonlyMap<string, ModelPayload>;
    complexMeshes?:
      | Readonly<Record<string, CollisionTriangleMesh>>
      | ReadonlyMap<string, CollisionTriangleMesh>;
  }): void;
  /** Install host answers to `requestComplexCollision`; they survive later `loadModels` replacements. */
  registerComplexCollisionMeshes(meshes: ReadonlyMap<string, CollisionTriangleMesh>, unavailable?: readonly string[]): void;
  /** Host answer to `requestModelTriangles`. Takes over the arrays. */
  receiveModelTriangles(assetGuid: string, mesh: CollisionTriangleMesh | null): void;
  /** Import a baked Scene navmesh chunk. Without `bytes`, the Play scene mesh `load` catalogued. Never generates. */
  loadNavMesh(bytes?: Uint8Array): Promise<void>;
  setNavAgentTarget(actorGuid: string, target: NavPoint): boolean;
  findNavPath(from: NavPoint, to: NavPoint): NavPoint[];
  addNavObstacle(kind: NavObstacleKind, pose: NavPoint, size: NavPoint): string;
  stopNavAgent(actorGuid: string): void;
  readonly lastScriptMs: number;
  readonly lastPhysicsMs: number;
}

export type { RuntimeSaveGameOptions } from "./session-boundaries";
