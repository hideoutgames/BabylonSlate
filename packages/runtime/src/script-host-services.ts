import type { CollisionPreset, ColorPalette, CurveAssetCatalogEntry, GameEnvironment, GlobalParameterType, OverlayLayoutRect } from "@haptic/core";
import type {
  AssetLoadHandleState,
  InputTypeValue,
  InputValueState,
  RenderTargetMode,
  RuntimeAssetLoadState,
  RuntimeAssetPreloadOptions,
  RuntimeAssetPreloadResult,
  SaveGameService,
  ScalabilityRequest,
  ScalabilityResult,
  ScalabilitySnapshot,
  SceneStreamingState,
  WaterSample,
} from "@haptic/core";
import type { MaterialParameterValue } from "@haptic/bridge";
import type { SoundAttachment } from "./runtime-attached-sounds";
import type { DestroyedAccess, CodeMistake, NullAccess } from "./destroyed-access";
import type { AnchorEntry } from "./stack-map";
import type {
  Actor,
  ActorComponent,
  ClassRegistry,
  EngineObject,
  InterfaceRegistry,
  LayerCamera,
  MaterialInstanceObject,
  PostProcessMaterialObject,
  PostProcessOwner,
  Scene,
  SceneCameraManager,
  SceneLayer,
  SceneLayerPostProcessing,
  TimelineClipInstance,
  TimelineClipObject,
  TimelineObject,
  WorldInputProvider,
  World,
} from "@haptic/object-model";
import type {
  ColliderShape,
  HitResult,
  LineTraceOptions,
  OverlapResult,
  PhysicsTransform,
  TeleportOptions,
  Vec3,
} from "@haptic/physics";
import type { InputBindingControls } from "@haptic/input";
import type { EditorDataApi, MoveToResult } from "@haptic/scripting";
import type { RuntimeAssetCatalog } from "./asset-catalog";
import type { RuntimeDataApi } from "./data-catalog";
import type { SavedValueSchemas } from "./save-game-typed-values";
import type { LogSeverity } from "./log-ring";
import type { TweenRequest } from "./tween-runtime";
import type { RegisteredPostProcess } from "./scene-post-process";
import type { Text2DAppearOperation } from "./text2d-appear-runtime";


/** A compiled script node, as diagnostics locate it. */
export type ScriptNodeLocation = Pick<AnchorEntry, "assetGuid" | "graphId" | "nodeId" | "bodyLine">;

/** A script diagnostic for the host to log and attach to `location` (none: the Output Log line alone). */
export interface ScriptDiagnosticReport {
  severity: "warning" | "error";
  code: string;
  category: string;
  message: string;
  location: ScriptNodeLocation | null;
}

/** One Play Slot Animation waiting for its clip: whether it still waits, and what runs once the load settles. */
export interface SlotClipLoad {
  /** False once a later request on the slot, a stop, or the graph's end superseded the play. */
  current(): boolean;
  ready(): void;
  failed(): void;
}

/** Loads the clip a Play Slot Animation names when its owner did not load it (`ScriptAssetLoads`). */
export interface SlotClipLoader {
  needsLoad(guid: string): boolean;
  loadSlotClip(component: ActorComponent, guid: string, play: SlotClipLoad): void;
}

export type AnimGraphSlotPlayRequest = {
  animation: string;
  slot: string;
  blendInSeconds: number;
  blendOutSeconds: number;
  playRate: number;
  loopCount: number;
  startSeconds: number;
};

export type AnimGraphTargetControl = {
  getCurrentState(target: unknown): { id: string; name: string } | null;
  jumpToState(target: unknown, state: string): void;
  playSlotAnimation(target: unknown, request: AnimGraphSlotPlayRequest, clips?: SlotClipLoader): number;
  stopSlotAnimation(target: unknown, slot: string, blendOutSeconds: number): void;
  isSlotActive(target: unknown, slot: string): boolean;
  /** The Animation Graph a component runs, by name, with its declared variable names; undefined when it runs none. */
  /** A graph variable of the component: its default until something sets it. */
  readVariable?(component: ActorComponent, name: string): unknown;
  variableNames?(target: unknown): { graph: string; names: readonly string[] } | undefined;
  /** Why a component's graph variable cannot take a value: it is no member of the variable's Enum. Undefined when it can. */
  refusedEnumValue?(target: unknown, name: string, value: unknown): { graph: string; members: readonly string[] } | undefined;
};

export type AnimGraphControl = {
  getVariable(name: string): unknown;
  setVariable(name: string, value: unknown): void;
  getCurrentState(): { id: string; name: string } | null;
  jumpToState(state: string): void;
  /**
   * Play Slot Animation: queues the play for the next evaluation, or, when `clips` must load its clip first, once it
   * has loaded; its handle, or 0 when it cannot play.
   */
  playSlotAnimation(request: AnimGraphSlotPlayRequest, clips?: SlotClipLoader): number;
  stopSlotAnimation(slot: string, blendOutSeconds: number): void;
  isSlotActive(slot: string): boolean;
};

export type ScriptColor = { x: number; y: number; z: number; w: number };

/** How a load handle settled: Loaded succeeds; a Failed handle carries its error. */
export type ScriptAssetLoadResult = Pick<RuntimeAssetPreloadResult, "success" | "errorMessage">;
/** `values`: Expose on Spawn values by variable name, set before the actor's Begin Play over its class defaults. */
export type SpawnActorOptions = { values?: Readonly<Record<string, unknown>> };

/**
 * Engine services a compiled graph calls through `ctx`. The host implements the
 * subsystems that exist today; the rest are inert stubs so a graph that uses a
 * node from a later phase runs instead of throwing.
 */
/** Where a screen point lands on a Layer Component's canvas (`RuntimeCamera.projectCursorToLayerComponent`). */
export type LayerComponentProjection = {
  hit: boolean;
  layerLocation: { x: number; y: number };
  canvasPosition: { x: number; y: number };
  distance: number;
};

export interface ScriptHostServices {
  saveGame?: SaveGameService;
  registerSaveActor?(actor: EngineObject, persistentId?: string): void;
  /** The project's Structures as the game keys them, which name the Map fields in a Save Data Structure. */
  savedValueSchemas?(): SavedValueSchemas;
  getSaveActorId?(actor: Actor): string;
  resolveSaveActor?(id: string): Actor | undefined;
  /** Read-only session data, shared by runtime and editor utility graphs. */
  data?: RuntimeDataApi;
  /** Curve assets of the current sources, by guid; a missing entry means the asset is not loaded. */
  curves?: ReadonlyMap<string, CurveAssetCatalogEntry>;
  /** The project's color palettes (Project Settings), read only: Palette Color values resolve against them. */
  colorPalettes?: readonly ColorPalette[];
  /** Explicit editor-only capability; absent in every game runtime. */
  editorData?: EditorDataApi;
  /** Session seed shared with the world and trace metadata. */
  seed?: number;
  /** Whether an object may receive authored calls during its owner's load. */
  canRunOwner?(owner: EngineObject): boolean;
  /**
   * An actor spawned during a tick phase enters the world as the phase ends. Whether `object` (such an actor, its
   * component or its material) waits for that; `call` then runs right after its Begin Play, in the order of these calls,
   * and not at all when the actor is destroyed first.
   */
  runOnceSpawned?(object: EngineObject, call: () => void): boolean;
  inputBindings?: InputBindingControls;
  /** The state `owner` reads for `input`: idle while the input mode gives `owner`'s side no input (`RuntimeInputMode`). */
  getInputState?: (input: InputTypeValue, owner?: EngineObject | null) => InputValueState | null;
  /**
   * Whether `owner` gets input events this tick: not while the game is paused and it does not tick on pause, nor while
   * the input mode gives its side no input. Input polling reads nothing for an owner that would get none.
   */
  receivesInput?(owner: EngineObject | null): boolean;
  /** What each object reads of the device's keys, cursor, touches, motion and pad connections under the input mode; absent: everything. */
  deviceInput?: Pick<import("./runtime-input-mode").RuntimeInputMode, "receives" | "keyDown" | "pressedKeys" | "cursor" | "touches" | "touchEvents" | "motion" | "gamepadConnections">;
  /** Set Input Mode, from the next tick; Get Input Mode reads the request. Absent outside a simulation. */
  setInputMode?(mode: unknown): void;
  getInputMode?(): string;
  /** Set Mouse Lock and Is Mouse Locked. Absent outside a simulation. */
  setMouseLock?(enabled: boolean): void;
  isMouseLocked?(): boolean;
  /**
   * The session's device input: cursor, touches, keys, motion, rumble and vibration. A script reads it
   * from any call, not only one a tick dispatched.
   */
  input?: WorldInputProvider;
  getProjectName?(): string;
  getProjectVersion?(): string;
  /** Project Settings > Export > App Identity > Build Number of the running project or package. */
  getBuildNumber?(): number;
  /** The current frame's Delta Seconds: its real delta × time dilation. Absent outside a simulation. */
  getDeltaSeconds?(): number;
  /** Whether a frame is running, as opposed to a Scene load ending or an input event between two frames. */
  frameRunning?(): boolean;
  /** Logic frames finished since the session started. Absent outside a simulation. */
  getFrameCount?(): number;
  getTimeDilation?(): number;
  /** Clamped to 0..8 like `slomo`; applies from the next frame. */
  setTimeDilation?(rate: number): void;
  getGameTimeSeconds?(): number;
  getRealTimeSeconds?(): number;
  /** Get Frames per Second (`FrameRateMeter`). */
  getFramesPerSecond?(): number;
  /** Set Game Paused: from the next tick only what ticks on pause runs. Absent outside a simulation. */
  setGamePaused?(paused: boolean): void;
  isGamePaused?(): boolean;
  /** A save is being restored now (`GameLoading`). */
  isLoading?(): boolean;
  /** Quit Game: end the session as the `quit` console command does. Absent where nothing can end. */
  quitGame?(): void;
  /** Where the session runs; `DEFAULT_GAME_ENVIRONMENT` when absent. */
  environment?: GameEnvironment;
  /** Gameplay Extension libraries, evaluated with the first script load; compiled modules see them as `extensions`. */
  extensionLibraries?: readonly import("@haptic/core").ExtensionGameLibrary[];
  /** The game view's size in CSS pixels, the space cursor and touch positions use. */
  getViewportSize?(): { width: number; height: number };
  /** Ask the host to write the clipboard; validated text only. */
  copyToClipboard?(text: string): void;
  /** Ask the host to open an http or https address the member already validated. */
  openUrl?(url: string): void;
  /** The game's third-party notices text; rejects when the host has none or cannot read them. */
  getThirdPartyNotices?(): Promise<string>;
  /** When set, `ctx.callInterface` uses P3 dispatch (pin defaults on miss). */
  interfaceRegistry?: InterfaceRegistry;
  /** Live-object `ctx.isA` uses ClassRegistry ancestry, not string equality. */
  classRegistry?: ClassRegistry;
  /** World actors in deterministic spawn order for class queries. */
  getActors?(): readonly Actor[];
  /**
   * The live world `getActors` lists, when the host runs one: class queries then answer from its component index
   * instead of walking every actor and component. A host that only lists actors leaves it out.
   */
  getWorld?(): World;
  /** Tells which of them are not in the game yet, their Scene still loading; null while no Scene loads. */
  loadingActors?(): ((actor: Actor) => boolean) | null;
  /** Live Scene instance for the active Play scene, if any. */
  getSceneReference?(owner?: EngineObject | null): Scene | null;
  /** Refresh Text: runs the Rich Text Decorators of a 2D Rich Text's text again and sends it when that changed it. */
  refreshRichText?(component: ActorComponent): void;
  /**
   * Get Tag Value: the tag value `key` has for Letter Effect `self`'s current `onUpdateLetters` call, or for Rich Text
   * Decorator `self`'s current Decorate; "" outside both.
   */
  richTextTagValue?(self: EngineObject | null, key: string): string;
  /**
   * `Get <Subsystem>`: the live (never ended) GameSubsystem, or the current
   * main Scene's SceneSubsystem, whose class isA `classId`. Compiled graphs
   * call it at every use, so it must be cheap and side-effect free. Hosts
   * without subsystems (Editor Utility) omit it and the node reads null.
   */
  getSubsystem?(classId: string): EngineObject | null;
  /** `Get Game Instance`: the session Game Instance, if the host has one. */
  getGameInstance?(): EngineObject | null;
  /**
   * The packaged asset list the Asset Registry nodes query. Read each time a
   * graph touches `ctx.assetRegistry`, so a host may rebuild it when its
   * source changes. Hosts without one answer every query with nothing.
   */
  getAssetCatalog?(): RuntimeAssetCatalog | null;
  getTargetSceneName?(target: unknown): string;
  loadScene?(target: unknown, blocking: boolean): Promise<void>;
  unloadScene?(target: unknown, blocking: boolean): Promise<void>;
  /** A consumer's on-demand load of cold assets; `releaseAcquiredAssets` ends its ownership. */
  acquireAssets?(assets: readonly string[], owner: EngineObject | null): Promise<RuntimeAssetPreloadResult>;
  releaseAcquiredAssets?(preloadId: string): void;
  prepareAssets?(assets: readonly string[], owner: EngineObject | null): Promise<void>;
  /** The host-published state of one asset. */
  getAssetLoadState?(assetGuid: string): RuntimeAssetLoadState;
  /**
   * Load handles scripts request, wait on, query and release. A host that
   * omits them fails every load with an "unavailable in this host" error.
   */
  requestAssetLoad?(assets: readonly string[], owner: EngineObject | null, options?: RuntimeAssetPreloadOptions): string;
  requestClassLoad?(classId: string, owner: EngineObject | null, options?: RuntimeAssetPreloadOptions): string;
  /** A blocking wait holds the simulation (like Load Scene (Blocking)) until the handle settles. */
  waitForAssetLoad?(handle: string, owner: EngineObject | null, blocking: boolean): Promise<ScriptAssetLoadResult>;
  releaseAssetLoad?(handle: string): void;
  unloadAsset?(assetGuid: string, owner: EngineObject | null, options?: Pick<RuntimeAssetPreloadOptions, "sessionWide">): void;
  getAssetLoadHandleState?(handle: string): AssetLoadHandleState;
  getAssetLoadHandleProgress?(handle: string): number;
  isSceneLoaded?(target: unknown): boolean;
  getSceneLoadProgress?(target: unknown): number;
  getSceneState?(target: unknown): SceneStreamingState;
  resolveInstanceId?(owner: EngineObject | null, id: string): string;
  waitForSimulation?(owner: EngineObject | null): Promise<void>;
  /** Scene load progress in 0..1. */
  getSceneLoadingProgress?(): number;
  log(severity: LogSeverity, category: string, message: string): void;
  /**
   * A script read, wrote or called a destroyed object and got nothing: the host reports it once per location and
   * member. A host without it logs the message as an error.
   */
  reportDestroyedAccess?(access: DestroyedAccess): void;
  /**
   * A compiled node skipped itself because an object input it acts on was empty: the host reports it once per node,
   * counting later ones. A host without it logs the message as an error.
   */
  reportNullAccess?(access: NullAccess): void;
  /**
   * A call or write in Code did nothing because it names a member the component does not have: the host reports it once
   * per line of code, counting later ones. A host without it logs the message.
   */
  reportCodeMistake?(mistake: CodeMistake): void;
  /** The compiled node running now, mapped from the stack; null outside compiled script code. */
  locateScriptNode?(): ScriptNodeLocation | null;
  /** Logs a script warning or error and records it as a diagnostic at its node. Without it, the message is logged. */
  reportScriptDiagnostic?(report: ScriptDiagnosticReport): void;
  /** A failed Assert node: an error for the node that ran it. Without it, the failure is an Error log. */
  assertFailed?(message: string): void;
  /**
   * The Tilemap nodes: a Tilemap component's cells (its Set Tile copy, else its asset's), the world size of one tile in
   * its local space, and the installed Tilesets; `write` sets one cell of the component's copy (`runtime-tilemap-cells.ts`).
   */
  tilemapCells?: {
    read(component: ActorComponent): { map: import("@haptic/assets").TilemapPayload; tileWidth: number; tileHeight: number;
      tilesets: ReadonlyMap<string, import("@haptic/assets").TilesetPayload> } | null;
    write(component: ActorComponent, layerId: string, x: number, y: number, gid: number): void;
  };
  /** The physics world an actor's colliders are in: 2D for a Scene Layer actor, else the main Scene's. */
  physicsWorldKindOf?(actor: Actor): "3d" | "2d";
  /** Remove Component on a live, attached component. */
  removeComponent?(component: ActorComponent): void;
  addComponent?(
    actor: Actor | null | undefined,
    classId: string,
    transform?: unknown,
  ): unknown;
  animGraphs?: AnimGraphTargetControl;
  /** Get and Set Blackboard Value: a Behaviour Tree component's Blackboard (`BehaviourTreeRuntime`). */
  behaviourTrees?: {
    blackboardValue(component: ActorComponent, key: string): { found: boolean; value: unknown };
    setBlackboardValue(component: ActorComponent, key: string, value: unknown): void;
  };
  /** Play Slot Animation's waits: true once the play blends out, or for `completed` once it has played through, and false as soon as it will not. */
  waitSlotAnimation?(handle: number, phase: "blendOut" | "completed", owner?: EngineObject | null): PromiseLike<boolean> | boolean;
  spawnActor?(classId: string, transform?: unknown, owner?: EngineObject | null): Actor | null;
  /** Create Object: a collectable instance of a plain Object class, or null. `values` (Expose on Spawn inputs) are set before its On Init. */
  createObject?(classId: string, values?: Readonly<Record<string, unknown>>): EngineObject | null;
  /** Collect Garbage: request a collection pass at the end of the tick. */
  collectGarbage?(): void;
  /**
   * Spawn Actor: the actor at once when its Class is prepared, else a Promise of it once the Class has prepared while
   * the simulation was held. A Scene Layer Actor Class spawns into the owner's Scene Layer instance.
   */
  spawnActorAsync?(classId: string, transform?: unknown, owner?: EngineObject | null, options?: SpawnActorOptions): Actor | null | Promise<Actor | null>;
  /** Spawn Actor Deferred: the prepared actor outside the World, without Begin Play, until `finishDeferredSpawn`. */
  beginDeferredSpawnAsync?(classId: string, transform?: unknown, owner?: EngineObject | null, options?: SpawnActorOptions): Actor | null | Promise<Actor | null>;
  /** Finish Deferred Spawn Actor: spawns a `beginDeferredSpawnAsync` actor, running its Begin Play; null when it was discarded. */
  finishDeferredSpawn?(actor: Actor): Actor | null;
  /** Emit a bone attachment (or detach with a null target); false when the renderer cannot address either actor. */
  attachToBone?(actor: Actor, target: Actor | null, boneName: string): boolean;
  print(
    message: string,
    key: string,
    duration: number,
    color: ScriptColor,
  ): void;
  drawDebug?(payload: Record<string, unknown>): void;
  /** False strips Line Trace's debug lines whatever `drawDebug` says; true when omitted. */
  traceDebugDraw?: boolean;
  setCursorVisible?(visible: boolean): void;
  destroyActor(actor: Actor | null | undefined): void;
  executeConsoleCommand(command: string): { success: boolean; output: string };
  executeConsoleCommandAsync?(command: string): Promise<{ success: boolean; output: string }>;
  /** A `TickWait` in a simulation, which resumes its graph inside the tick the wait ends in. */
  delay(seconds: number, owner?: EngineObject | null): PromiseLike<void>;
  /** Resolves in the next tick, counted like `delay` while the owner may run. */
  delayOneTick?(owner?: EngineObject | null): PromiseLike<void>;
  /** Restarts `key`'s wait for `owner`; the earlier wait rejects with a `retriggered` cancellation. */
  retriggerableDelay?(key: string, seconds: number, owner?: EngineObject | null): PromiseLike<void>;
  /** Set Timer by Event and the Timer Handle nodes (`ScriptTimers`). */
  timers?: import("./runtime-host-timing").ScriptTimerService;
  tween?(request: TweenRequest): PromiseLike<boolean>;
  isTweenSessionActive?(): boolean;
  reportError(error: unknown): void;
  /** Debugger loop guard; omitted in release players. */
  checkInfiniteLoop?(): void;
  /** Shared mutable loop-guard counter for inline fast-path checks in compiled scripts. */
  loopGuard?: import("@haptic/debugger").InfiniteLoopCounter;
  /**
   * Resolve a backend physics actor id to a live Actor. Missing / destroyed
   * actors must return undefined so query nodes never surface string ids.
   */
  findActor?(actorId: string): Actor | undefined;
  /*
   * Scene queries take the object whose script calls them (`caller`: the
   * actor, component or Scene Layer running the script, null outside one) so
   * the host can answer from that object's physics world.
   */
  sampleWater?(position: Vec3, actorId: string | null, caller?: EngineObject | null): WaterSample & { actorId: string | null; waterDepth: number };
  lineTrace?(start: Vec3, end: Vec3, options?: LineTraceOptions & { channel?: string }, caller?: EngineObject | null): HitResult;
  /**
   * The half-height an orthographic camera with `orthographicSize` shows over the design resolution: the size itself,
   * or with pixel-matched cameras its whole ratio's (`pixelMatchedDesignFrame`), stable through Set Orthographic Size.
   */
  cameraViewHalfHeight?(orthographicSize: number): number;
  /** Project World to Screen through the main Scene's view, in game view CSS pixels (`RuntimeCamera`). */
  projectWorldToScreen?(worldLocation: Vec3): { screenPosition: { x: number; y: number }; behindCamera: boolean };
  /** Deproject Screen to World through the main Scene's view (`RuntimeCamera`). */
  deprojectScreenToWorld?(screenPosition: { x: number; y: number }): { worldOrigin: Vec3; worldDirection: Vec3; worldLocation: Vec3 };
  projectCursorToScene?(
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
    caller?: EngineObject | null,
  ): HitResult & {
    worldOrigin: Vec3;
    worldDirection: Vec3;
  };
  projectTouchToScene?(
    finger: number,
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
    caller?: EngineObject | null,
  ): HitResult & {
    worldOrigin: Vec3;
    worldDirection: Vec3;
  };
  sphereOverlap?(center: Vec3, radius: number, channel?: string, caller?: EngineObject | null): OverlapResult;
  shapeSweep?(
    shape: ColliderShape,
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions & { channel?: string },
    caller?: EngineObject | null,
  ): HitResult;
  /**
   * Every actor along a line (`shape` null) or a linear shape sweep, nearest first, one hit per actor, at most
   * `MAX_MULTI_TRACE_HITS`.
   */
  multiTrace?(
    shape: ColliderShape | null,
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions & { channel?: string },
    caller?: EngineObject | null,
  ): HitResult[];
  /** Actors whose shapes `shape` at `pose` overlaps, nearest first. */
  shapeOverlap?(
    shape: ColliderShape,
    pose: PhysicsTransform,
    options?: LineTraceOptions & { channel?: string },
    caller?: EngineObject | null,
  ): OverlapResult;
  /**
   * `node` is the title of the node that pushes (`Add Impulse`): on a Static body the push does nothing, and the
   * first one from each node warns once per actor. The same `node` on the calls below.
   */
  addImpulse?(
    actor: Actor | null | undefined,
    impulse: Vec3,
    strength?: number,
    node?: string,
  ): void;
  /** A world impulse at a world point on the actor's body. */
  addImpulseAtPoint?(actor: Actor, impulse: Vec3, point: Vec3, node?: string): void;
  /** The actor's body velocity at its center of mass (angular in radians/second); null without a body. */
  physicsVelocity?(actor: Actor): { linear: Vec3; angular: Vec3; centerOfMass: Vec3 } | null;
  /** Replace the supplied velocities of the actor's dynamic body (angular in radians/second). */
  setPhysicsVelocity?(actor: Actor, velocity: { linear?: Vec3; angular?: Vec3 }, node?: string): void;
  setActorCollisionEnabled?(actor: Actor, enabled: boolean): void;
  isActorCollisionEnabled?(actor: Actor): boolean;
  moveCharacter?(
    actor: Actor | null | undefined,
    translation: Vec3,
    dt: number,
    offset?: number,
    collider?: ActorComponent | null,
  ): void;
  /** Publish an explicit authored transform to its owning physics world. */
  teleportActor?(actor: Actor, options?: TeleportOptions): void;
  /** The actor's new pose is a jump (the Teleport node): renderers show it at once, never interpolating to it. */
  notePoseJump?(actor: Actor): void;
  changeScene?(scene: string): void;
  createSceneLayer?(
    assetGuid: string,
    zOrder?: number,
  ): SceneLayer | null;
  createSceneLayerAsync?(assetGuid: string, zOrder: number, owner: EngineObject | null): Promise<SceneLayer | null>;
  removeSceneLayer?(layerGuid: string): void;
  /** Set Scene Layer Z-Order: the live layer instance draws, takes pointer hits and owns focus in its new order. */
  setSceneLayerZOrder?(layerGuid: string, zOrder: number): void;
  clearSceneLayers?(): void;
  switchSceneLayerActor?(target: unknown, index: unknown): Actor | null;
  /** A Scene or Scene Layer copy's Timeline Clip (`Get <Name> Timeline Clip`). */
  timelineClip?(owner: EngineObject | null, clipId: string): TimelineClipObject | null;
  /** A Timeline Clip control node (`timelineClip.play`, `timelineClip.setPosition`, ...). */
  timelineClipControl?(clip: TimelineClipObject, action: string, args: Record<string, unknown>): void;
  /** A Timeline Asset's Timeline object for the session (Get Timeline Object Reference From Timeline Asset). */
  timeline?(asset: unknown): TimelineObject | null;
  /** The Timeline's loaded scene clips, main Scene first; `only` picks one document's clip. */
  timelineClips?(timeline: TimelineObject, only?: { documentGuid: string; clipId: string }): TimelineClipObject[];
  /** A new instance of a clip asset on its Timeline (`Create <Name> Timeline Clip`). */
  createTimelineClip?(timeline: TimelineObject, assetGuid: string, inputs: Record<string, unknown>, creator: EngineObject | null): TimelineClipObject | null;
  /** A Timeline Proxy node on a clip asset instance (Bind Actor or Component to Timeline Proxy, Unbind, Unbind All). */
  timelineProxy?(instance: TimelineClipInstance, action: string, proxyId: string, args: Record<string, unknown>): void;
  /** Get Timeline Proxy: the objects bound to the proxy, in bind order. */
  timelineProxyGet?(instance: TimelineClipInstance, proxyId: string): EngineObject[];
  getCurrentSceneLayerActor?(target: unknown): Actor | null;
  /** A script changed what a Scene Layer element's layout reads without a component property write (its Visibility, an actor's slot). `slotted`: an actor whose slot it wrote, which may have moved it to another Named Slot. */
  requestSceneLayerLayout?(slotted?: Actor): void;
  /** A live Scene Layer actor's laid-out rectangle for the current view (its layout entry's), in layer units; null for anything else or before its first layout. */
  sceneLayerLayoutRect?(target: unknown): OverlayLayoutRect | null;
  /** A design canvas place as a live Scene Layer actor's layout draws it (`drawn`), or back (`SceneLayerOverlay.convertCanvasLocation`); null for anything else. */
  convertCanvasLocation?(target: unknown, location: { x: number; y: number; z: number }, drawn: boolean): { x: number; y: number; z: number } | null;
  /** Where a scrolling Scene Layer box stands, within what it holds now; null for any other component or before its first layout. */
  sceneLayerScrollOffset?(component: ActorComponent): { x: number; y: number } | null;
  /** A Layer Component's Scene Layer Actor (a Class source's root actor). */
  getLayerActor?(component: ActorComponent): Actor | null;
  /** A Layer Component's hosted Scene Layer, for either source. */
  getLayerComponentSceneLayer?(component: ActorComponent): SceneLayer | null;
  /** Request Redraw on a World Layer Component. */
  requestLayerRedraw?(component: ActorComponent): void;
  /** Project Cursor to Layer Component. */
  projectCursorToLayerComponent?(component: ActorComponent): LayerComponentProjection;
  /** Project Touch to Layer Component. */
  projectTouchToLayerComponent?(component: ActorComponent, finger: number): LayerComponentProjection;
  setFocusTarget?(target: unknown): boolean;
  clearFocusTarget?(target: unknown): void;
  /** Focus a 2D Text Input and start editing it, as a tap on it does. False when it cannot take focus or is read-only. */
  beginTextEditing?(target: unknown): boolean;
  /** Confirm the edit of a 2D Text Input that is being edited, as Enter does. */
  endTextEditing?(target: unknown): void;
  /** Register Scene Layer Post-Processing: a new pass after the shared Scene Layer stack's passes. */
  registerSceneLayerPostProcess?(materialGuid: string): RegisteredPostProcess<SceneLayerPostProcessing> | null;
  /** Unregister Scene Layer Post-Processing: removes the shared stack's first pass using the Material. */
  unregisterSceneLayerPostProcess?(materialGuid: string): void;
  /** The session's Scene Layer post-processing, which every Scene Layer shares. */
  sceneLayerPostProcessing?(): SceneLayerPostProcessing;
  /** Register Scene Post-Processing on the current Scene. */
  registerScenePostProcess?(materialGuid: string): RegisteredPostProcess<Scene> | null;
  /** Unregister Scene Post-Processing on the current Scene. */
  unregisterScenePostProcess?(materialGuid: string): void;
  /**
   * Change any of a Layer Camera's centre, roll and zoom (a Scene Layer
   * instance's or the main Scene's); values that are not finite numbers keep
   * the current ones, and a destroyed camera ignores it.
   */
  setLayerCamera?(camera: LayerCamera, changes: { x?: unknown; y?: unknown; rotation?: unknown; zoom?: unknown }): void;
  /** A Scene Layer actor's or component's render transform was written: the next publish sends it. */
  noteRenderTransform?(object: Actor | ActorComponent): void;
  /** The session's Scene Camera Manager. */
  getSceneCameraManager?(): SceneCameraManager | null;
  /** The main Scene's Layer Camera; null between Scenes. */
  getMainSceneCamera?(): LayerCamera | null;
  /** The possessed actor the main Scene's view looks through; null while its Layer Camera is in view. */
  getCameraActor?(): Actor | null;
  /** That actor's Camera component in view; null while the Layer Camera is in view. */
  getCameraComponent?(): ActorComponent | null;
  /** The live Scene Layer an actor (or a component's actor) belongs to; null for world actors. */
  getOwningSceneLayer?(target: EngineObject | null): SceneLayer | null;
  playSound?(
    asset: string,
    volume?: number,
    options?: {
      emitterActorGuid?: string | null;
      /** The emitter has no place in the world: a Game Instance, a Scene, a Scene Layer. */
      unplaced?: boolean;
      /** Play Sound 2D: no place and no attenuation. */
      nonSpatial?: boolean;
      /** Play Sound Attached: what the sound follows, on the emitter. */
      attach?: SoundAttachment;
      loop?: boolean;
      voiceId?: string;
      /** Play Sound at Location's fixed spatial position. */
      location?: { x: number; y: number; z: number } | null;
      /** Pitch multiplier on the Audio asset's pitch. */
      pitch?: number;
    },
  ): void;
  stopSound?(voiceId: string): void;
  /** Play Camera Shake and its handle nodes; ids from 1, 0 for no shake (`CameraShakes`). */
  cameraShakes?: {
    play(asset: unknown, options: {
      target?: string | null;
      scale?: unknown;
      world?: { epicenter: Vec3; inner: number; outer: number; falloff: number } | null;
    }): number;
    stop(id: number, immediately: boolean): void;
    stopAll(immediately: boolean, target?: string | null): void;
    setPaused(id: number, paused: boolean): void;
    setScale(id: number, scale: unknown): void;
    isPlaying(id: number): boolean;
    isPaused(id: number): boolean;
  };
  /** A new script voice id, `script:<n>`; `n` is the voice's Sound Handle Id. */
  scriptVoiceId?(): string;
  /** Sound Handle nodes over the session's live voices, by voice id. */
  soundVoices?: {
    isPlaying(voiceId: string): boolean;
    /** The play-call volume of a playing voice, 0 otherwise. */
    volume(voiceId: string): number;
    setVolume(voiceId: string, volume: number): void;
    setPitch(voiceId: string, pitch: number): void;
    /** The play-call pitch multiplier of a playing voice, 0 otherwise. */
    pitch(voiceId: string): number;
    /** Whether Pause Sound holds the voice. */
    isPaused(voiceId: string): boolean;
    /** Pause Sound / Resume Sound. */
    setPaused(voiceId: string, paused: boolean): void;
    /** Ramp to `to` over `seconds` of real time, from `from` or the current volume, then stop when `stopAtEnd`. */
    fade(voiceId: string, seconds: number, to: number, options?: { from?: number; stopAtEnd?: boolean }): void;
  };
  /** `restart`: Restart Particles, which cuts the run on screen whatever the component's Retrigger. */
  setParticlePlaying?(
    actorGuid: string,
    playing: boolean,
    componentId?: string,
    restart?: boolean,
  ): void;
  /** Spawn Particles at Location / Attached: a transient effect actor, or null when it cannot spawn. */
  spawnParticleEffect?(request: import("./runtime-particle-effects").ParticleEffectRequest, owner: EngineObject | null): Actor | null;
  /** Spawn Decal: emit a pooled runtime decal at a world pose with optional lifetime and fade-out. */
  spawnDecal?(decal: import("@haptic/core").DynamicDecalSpawnRequest): void;
  /** Whether the component (or, without `componentId`, any ParticleComponent of the actor) is playing. */
  isParticlesPlaying?(actorGuid: string, componentId?: string): boolean;
  /** `count` extra particles from a playing ParticleComponent; `slot` -1 for every emitter slot. */
  emitParticleBurst?(actorGuid: string, count: number, slot: number, componentId?: string): void;
  /**
   * Sets a runtime parameter value on the actor's ParticleComponents (only `componentId` when
   * given) whose Particle System declares `name`. False when none does.
   */
  setParticleParameter?(actorGuid: string, name: string, value: readonly number[], componentId?: string): boolean;
  /** The first such component's value: runtime ?? override ?? default, sized to the parameter's type. */
  getParticleParameter?(actorGuid: string, name: string, componentId?: string): { found: boolean; value: number[] };
  /** Drops the runtime value, back to the component's override or the default. False when no System declares `name`. */
  resetParticleParameter?(actorGuid: string, name: string, componentId?: string): boolean;
  /**
   * Sets a Global Parameter Collection value for the session when `collection` declares `name`
   * with one of `types`, sized to its type. False (with one warning) otherwise.
   */
  setGlobalParameter?(collection: unknown, name: unknown, value: readonly number[], types: readonly GlobalParameterType[]): boolean;
  /** The value set this session, else the default; `found` false when it cannot be resolved. */
  getGlobalParameter?(collection: unknown, name: unknown, types: readonly GlobalParameterType[]): { found: boolean; value: number[] };
  setChannelVolume?(channelGuid: string, volume: number): void;
  setGlobalVolume?(volume: number): void;
  /** Get Channel Volume: the session's volume of the Audio Channel, else the Audio Mixer's; 1 when nothing scales it. */
  channelVolume?(channelGuid: string): number;
  /** Get Global Volume: the session's master volume, else the Audio Mixer's; 1 with no mixer. */
  globalVolume?(): number;
  getScalability?(): ScalabilitySnapshot | null;
  requestScalability?(request: ScalabilityRequest): ScalabilityResult;
  setMaterialParameter?(
    material: MaterialInstanceObject,
    parameterName: string,
    parameter: MaterialParameterValue,
  ): void;
  getPostProcessEntry?(owner: PostProcessOwner, entryId: string): PostProcessMaterialObject | null;
  /** Why the Texture `guid` cannot be set on the parameter, when it is of the wrong kind (`RuntimeMaterialParameters.refusedTextureKind`). */
  refusedMaterialTexture?(material: MaterialInstanceObject, name: string, guid: string): string | null;
  getMaterialParameter?(material: MaterialInstanceObject, name: string, kind: MaterialParameterValue["kind"]): MaterialParameterValue | null;
  resetMaterialParameter?(material: MaterialInstanceObject, name: string, kind: MaterialParameterValue["kind"]): boolean;
  possessCamera?(target: unknown, blend?: { seconds: number; curve: string }): void;
  getRenderTargetMode?(guid: string): RenderTargetMode;
  getRenderTargetTextureTarget?(guid: string): string | null;
  captureRenderTarget?(target: Actor): void;
  recaptureReflectionProbes?(): void;
  updateIllumination?(target: unknown): void;
  paint2D?(component: ActorComponent, operation: string, args: Record<string, unknown>): boolean;
  uiControlFunction?(component: ActorComponent, name: string, args: Record<string, unknown>): boolean;
  text2DAppear?(component: ActorComponent, operation: Text2DAppearOperation): void;
  text2DAppearProgress?(component: ActorComponent): number;
  /** A MeshComponent's Inside Frustum (`InsideFrustumWatches.read`); false where nothing renders. */
  insideFrustum?(component: ActorComponent): boolean;
  /** What a component's variable reads while nothing has set it: its class default (`component-authoring.ts`). */
  componentVariableDefault?(component: ActorComponent, name: string): unknown;
  /** The project Collision Preset that decides a component's Layer, Mask and Overlap Mask; none while it is Custom. */
  collisionPresetOf?(component: ActorComponent): Pick<CollisionPreset, "layer" | "mask" | "overlapMask"> | undefined;
  refreshComponent?(component: ActorComponent, propertyName?: string): void;
  dynamicMeshFunction?(component: ActorComponent, name: string, args: Record<string, unknown>): Record<string, unknown>;
  /** What `actor`'s Movement stood on as its last physics step ended; null in the air and without Movement. */
  movementBase?(actor: Actor): { actor: Actor; component: ActorComponent | null } | null;
  movementFunction?(component: ActorComponent, name: string, args: Record<string, unknown>): Record<string, unknown>;
  /** Apply live world-scene gravity from a Scene Gravity Set. */
  setWorldGravity?(gravity: { x: number; y: number; z: number }): void;
  findPathTo?(
    from: Vec3,
    to: Vec3,
  ): Vec3[];
  /** Move to: starts the move; with `track`, returns the handle `waitMoveTo` reports its end with, else 0. */
  moveTo?(actor: Actor | null | undefined, destination: Vec3, track?: boolean): number;
  /** Move to's On Finished: how move `handle` ended (Move to Result), in a later tick than the Move to. */
  waitMoveTo?(handle: number, owner?: EngineObject | null): PromiseLike<MoveToResult> | MoveToResult;
  stopMovement?(actor: Actor | null | undefined): void;
  isPathValid?(from: Vec3, to: Vec3): boolean;
  isNavigationBeingBuilt?(): boolean;
  getClosestNavigablePoint?(point: Vec3): Vec3 | null;
  getRandomPointInRadius?(center: Vec3, radius: number): Vec3 | null;
  addObstacle?(kind: string, pose: Vec3, size: Vec3): string;
  removeObstacle?(id: string): void;
}
