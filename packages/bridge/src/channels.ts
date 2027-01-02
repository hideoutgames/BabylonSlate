import type { FramePacing, FramePhase } from "./frame-signal";
import type { ScalabilityTransaction, ScalabilityAcknowledgement, RenderSettings, ScenePostProcessEntry, MaterialParameterCatalog, MaterialParameterValue, LayerCameraState, GpuDebugPart, ShadowDebugPart, WaterDebugPart, WorldDebugPart } from "@haptic/core";
/** Reliable ordered channel message types (never through the snapshot buffer). */

import type { ActorDefaults, CollisionTriangleMesh, GameInstanceDefaults, SerializedComponent, SerializedScene, SerializedSceneLayer, TrustGatedNode } from "@haptic/core";

/** Rest-pose Complex Collision triangles for one Model; typed arrays clone as one memcpy. */
export type CookedCollisionMeshEntry = { guid: string } & CollisionTriangleMesh;

/** Serializable runtime override of one named Material Graph parameter. */
export type { MaterialParameterValue } from "@haptic/core";

/** One Post-Processing Panel of a Scene Layer instance (`sceneLayerPostProcessPanels`). */
export interface SceneLayerPostProcessPanelPayload {
  slotId: number;
  componentId: string;
  materialGuid: string;
  parameters: Record<string, MaterialParameterValue>;
  contentSlotIds: number[];
  parentSlotId: number | null;
}

/** A place and turn on a voice's emitter, in the emitter's axes and not scaled with it. */
export type VoiceOffset = { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number };

export type GameSessionMode = "play" | "simulate" | "preview";
/** `rendering`: the view holds its last image while shaders it needs compile. */
export type SessionPauseReason = "user" | "lifecycle" | "loading" | "rendering";
/**
 * What a Simulation paused on: the diagnostic that first came from its node (`pauseOnErrors`), or a
 * breakpoint (code `BREAKPOINT_PAUSE_CODE`).
 */
export type SessionPauseCause = {
  code: string;
  message: string;
  assetGuid?: string;
  graphId?: string;
  nodeId?: string;
  btNodeId?: string;
  bodyLine?: number;
  bodyColumn?: number;
  /** A breakpoint's event or function entry node, in the same graph. */
  entryNodeId?: string;
  /** The object a breakpoint stopped on, and its name as the Debug Instance list shows it. */
  instanceId?: string;
  instanceLabel?: string;
  /** What a Behaviour Tree or State Machine breakpoint stopped on. */
  breakpointEvent?: BreakpointEvent;
};
/** `SessionPauseCause.code` of a breakpoint stop. */
export const BREAKPOINT_PAUSE_CODE = "runtime.breakpoint";
/**
 * A node breakpoint: editor state sent to the session, never stored in the asset. In a Behaviour Tree
 * (`graphId` "behaviour-tree") `nodeId` is a tree node; in an Animation Graph's State Machine
 * (`ANIM_STATE_MACHINE_DEBUG_GRAPH_ID`, "state-machine") it is a state or a transition.
 */
export type BreakpointLocation = { assetGuid: string; graphId: string; nodeId: string };
/** How a condition compares a value: `isValid` and `isNotValid` test for an object and take no operand. */
export type BreakpointConditionOp = "==" | "!=" | "<" | "<=" | ">" | ">=" | "isValid" | "isNotValid";
/**
 * One comparison on one data pin of a Class graph node: an input the node reads through a wire, as it
 * reads it, or an output, as the node produces it. Numbers compare as the script holds them, never the
 * rounded text the editor shows.
 */
export type BreakpointCondition = {
  pinId: string;
  direction: "in" | "out";
  op: BreakpointConditionOp;
  /** What the value is compared with; none for `isValid` and `isNotValid`. */
  value?: number | string | boolean;
};
/**
 * A breakpoint as the session checks it. With a condition, a run counts only when the value meets it.
 * With a hit count, only the run that brings the count to it stops; counting starts with the session
 * and starts over when the breakpoint changes.
 */
export type Breakpoint = BreakpointLocation & { condition?: BreakpointCondition; hitCount?: number };
/** A tree node started running or failed; a state machine entered a state or took a transition. */
export type BreakpointEvent = "started" | "failed" | "entered" | "taken";
export type SessionBoundaryRequest = {
  sessionGeneration: number;
  /** Strictly increasing within this session; acknowledgments never use FIFO correlation. */
  requestId: number;
  /** `step` runs one tick of a session paused only by the user, which stays paused after it. */
  action: { kind: "pause"; reason: SessionPauseReason; paused: boolean } | { kind: "resetInput" } | { kind: "step" };
};
export type SessionBoundaryResult = {
  sessionGeneration: number;
  requestId: number;
  success: boolean;
  reason?: string;
  paused: boolean;
  pauseReasons: SessionPauseReason[];
  tickIndex: number;
  sceneAssetGuid: string;
  sceneLoadId: number;
  commandRevision: number;
};

export interface PlayLightProperties {
  color: [number, number, number];
  intensity: number;
  enabled: boolean;
  range?: number;
  innerAngle?: number;
  outerAngle?: number;
  castShadows?: boolean;
  shadowPriority?: number;
  groundColor?: [number, number, number];
}

export interface PlayCameraProperties {
  projectionMode?: "perspective" | "orthographic";
  fieldOfView?: number;
  orthographicSize?: number;
  nearClip?: number;
  farClip?: number;
}

/** Source anchor mapping a generated line back to a graph node. */
export type ScriptAnchorPayload = {
  line: number;
  column: number;
  assetGuid: string;
  graphId: string;
  nodeId: string;
  bodyLine?: number;
  /**
   * A Code asset's line: the authored column of each column of the compiled line (`map[column - 1]`), so a stack
   * frame's column names the column as written; empty when the strip moved no column on the line.
   */
  bodyColumnMap?: number[];
};

export type ScriptConsoleCommand = {
  name: string;
  description: string;
  category: string;
  parameters: Array<{
    name: string;
    type: "string" | "float" | "int" | "bool" | "enum";
    optional?: boolean;
    defaultValue?: unknown;
    enumValues?: string[];
  }>;
};

/** One compiled graph asset shipped to the runtime for a class. */
export type ScriptBundleEntry = {
  /** Owning catalog asset identity, independent of the source's authoring path. */
  assetGuid: string;
  classId: string;
  /** The Class's display name, for diagnostics such as the Profiler's Scripts view. */
  className?: string;
  source: string;
  anchors: ScriptAnchorPayload[];
  entryPoints: Array<{
    name: string;
    event?: string;
    isAsync: boolean;
    componentId?: string;
    /**
     * A Code class's component event method: the entry runs for the event of any component of its object (the
     * actor's own, or a Code Component's owner's), and for an invoke without a component only with `unboundToo`.
     * Never set with `componentId`.
     */
    anyComponent?: boolean;
    /** An `anyComponent` entry that also runs for an invoke naming no component, as an unbound event node does. */
    unboundToo?: boolean;
    /** The entry node and its graph, so a diagnostic can open it. */
    nodeId?: string;
    graphId?: string;
    /** The entry node's canvas title (`Event Tick`), or the function's name. */
    title?: string;
    /** A graph function's input and output pin names, in order: Code calls it with positional arguments. */
    inputs?: string[];
    outputs?: string[];
    /** A custom event's name as authored, with its inputs in `inputs`: Code calls it by the name's camelCase. */
    customEvent?: string;
  }>;
  /** Present when the graph is a DebugCommand OnCommandRun handler. */
  command?: ScriptConsoleCommand;
  /**
   * Trust-gated nodes (Execute Script, Open URL, Extension nodes) whose code `source` carries, as
   * the compiler reported them (omitted for none). The editor refuses to run or package such a script
   * in a project this computer does not trust; the runtime ignores it, and exports leave it out.
   */
  trustGatedNodes?: TrustGatedNode[];
  /** Class registry parent; omitted scripts default to Actor at load. */
  parentClassId?: string;
  /** ScriptInterface asset guids this class implements. */
  implementedInterfaces?: string[];
  /** Class variable defaults applied at spawn when the caller omits them. */
  variables?: Array<{
    /** The member id stored values name it by (`VariableDef.id`). */
    id?: string;
    name: string;
    type: string;
    typeClassId?: string;
    defaultValue?: unknown;
    container?: "single" | "array" | "map";
    keyTypeId?: string;
    keyTypeClassId?: string;
  }>;
  /**
   * The Event Dispatchers the class declares (its own, not its parents'), by display name, with their inputs' types in
   * order: Code reaching a dispatcher on another object finds it here, and a value it leaves out is its type's default,
   * as a Call pin with nothing connected.
   */
  dispatchers?: ScriptBundleDispatcher[];
  /** Function exports that implement ScriptInterface methods. */
  interfaceImplementations?: Array<{
    interfaceGuid: string;
    method: string;
    exportName: string;
  }>;
  /** Omitted flags inherit from the parent Class; engine bases are enabled. */
  actorDefaults?: ActorDefaults;
  /**
   * The Class's own defaults for variables it inherits, by member id (`SerializedGraph.classDefaults`); the runtime
   * resolves each id to the inherited variable's name when it registers the Class.
   */
  classDefaults?: Record<string, unknown>;
  /** Game Instance class defaults; omitted flags inherit from the parent Class. */
  gameInstanceDefaults?: GameInstanceDefaults;
  /** Effective prefab component templates for runtime Spawn Actor. */
  components?: SerializedComponent[];
  /**
   * In a project with Code, each of those components as a member Code reads on the Class's objects: its Get node's name
   * in camelCase and its template id.
   */
  componentMembers?: Array<{ name: string; componentId: string }>;
  /**
   * Present for a compiled Code asset: its module exports `__define(Parent)`, which returns the class
   * its source declares, and each declared class field is backed by the object's variable `variable`.
   */
  code?: {
    fields: Array<{ field: string; variable: string }>;
    /** Its public methods a graph's Call reaches (not engine members), which other Code reaches on its objects too. */
    methods?: string[];
    /**
     * The engine members its module installs on the engine bases (`this.getActorLocation()`) and on the engine component
     * classes, whose references have them (`movement.jump()`).
     */
    engineMembers?: string[];
    /** The property names it assigns on objects other than `this`, so a component without one reports the write. */
    assigned?: string[];
    /** Its Event Dispatcher fields: each field, and the dispatcher (in `dispatchers`) it is, by display name. */
    dispatchers?: Array<{ field: string; name: string }>;
  };
};

/** An Event Dispatcher a class declares: its display name and its inputs' types, in order. */
export type ScriptBundleDispatcher = {
  name: string;
  pins: Array<{ name: string; typeId: string; typeClassId?: string; container?: "array" | "map"; keyTypeId?: string }>;
};

/** Complete currently owned source metadata; omitted collections become empty. */
export interface RuntimeSceneContent {
  assetGuids: string[];
  /** `normalizeSceneLayer` output: the runtime creates layers from these as they are. */
  sceneLayers?: Array<{ guid: string; layer: SerializedSceneLayer }>;
  sceneNavmeshBytes?: Record<string, Uint8Array>;
  /** Binary Landscape (HPLD) and Foliage (HPFG) component chunks keyed by `<sceneGuid>:<chunkId>`, decoded once on component realization. */
  sceneComponentChunks?: Record<string, Uint8Array>;
  dataAssets?: import("@haptic/core").DataAssetCatalogEntry[];
  /** Float, Vector and Color Curve assets of the current sources; `Get <Type> Curve Object` reads them. */
  curveAssets?: import("@haptic/core").CurveAssetCatalogEntry[];
  /** Camera Shake assets of the current sources; Play Camera Shake reads them. */
  cameraShakeAssets?: import("@haptic/core").CameraShakeCatalogEntry[];
  /** 2D and 3D Timeline Clip assets of the current sources, without their Editor Preview; Create makes instances of them. */
  timelineClipAssets?: import("@haptic/core").TimelineClipAssetCatalogEntry[];
  audioAssetGuids?: string[];
  materialParameterCatalog?: MaterialParameterCatalog;
  /** Each Particle System's parameters (`buildParticleParameterCatalog`), for Get, Set and Reset Particle Parameter. */
  particleParameterCatalog?: import("@haptic/core").ParticleParameterCatalog;
  /** Every Global Parameter Collection's parameters by collection guid; values set earlier in the session are kept. */
  globalParameterCatalog?: import("@haptic/core").GlobalParameterCatalog;
  materialTextureAssetGuids?: string[];
  materialCubeTextureAssetGuids?: string[];
  renderTargets?: Record<string, import("@haptic/core").RenderTargetPayload>;
  renderTargetTextures?: Record<string, import("@haptic/core").RenderTargetTexturePayload>;
  animClipCatalog?: Array<{ guid: string; type: string; name: string; clipName?: string; durationMs?: number; skeletonGuid?: string | null; modelGuid?: string; importScale?: number }>;
}

export type ControlMessage =
  | ({ type: "quiesceSimulation" } & import("./simulation-capture").SimulationQuiesceRequest)
  | ({ type: "captureSimulationState" } & import("./simulation-capture").SimulationCaptureRequest)
  | ({ type: "runtimeMaterialEditPrepared" | "runtimeMaterialEditApplied" } & import("./runtime-material-edit").RuntimeMaterialEditResponse)
  | ({ type: "diagnosticOperation" } & import("./diagnostic-operation").DiagnosticOperationRequest)
  | ({ type: "runtimeInspector" } & import("./runtime-inspector").RuntimeInspectorRequest)
  | { type: "cancelRuntimeInspector"; sessionGeneration: number; requestId: number }
  | ({ type: "sessionBoundary" } & SessionBoundaryRequest)
  | ({ type: "loadSceneContent" } & RuntimeSceneContent)
  | { type: "saveStorageResponse"; response: import("@haptic/core").SaveStorageResponse }
  /**
   * Before `load`: start loading the physics engine a `physicsWorld` Scene runs on, so a worker
   * started during Play preparation compiles it meanwhile. The session's `load` reuses it.
   */
  | { type: "preloadPhysics"; physicsWorld: "3d" | "2d"; havokWasmUrl?: string }
  /**
   * World-space bones for a `captureRagdollPose`, with the world position its actor was drawn at: frames later than the
   * request and earlier than this reply, so the runtime moves the bones by how far the actor has gone since.
   */
  | {
      type: "ragdollPoseCaptured"; slotId: number; requestId: string; bones?: import("@haptic/core").RagdollBonePose[];
      actorPosition?: { x: number; y: number; z: number }; error?: string;
    }
  | {
      type: "load";
      sessionGeneration?: number;
      sessionMode?: GameSessionMode;
      deferMaterialEdits?: boolean;
      simulationAssetGuids?: string[];
      saveGame?: import("@haptic/core").SaveGameConfiguration;
      dataAssets?: import("@haptic/core").DataAssetCatalogEntry[];
      curveAssets?: import("@haptic/core").CurveAssetCatalogEntry[];
      cameraShakeAssets?: import("@haptic/core").CameraShakeCatalogEntry[];
      timelineClipAssets?: import("@haptic/core").TimelineClipAssetCatalogEntry[];
      /** Packaged authored assets for the Asset Registry nodes, snapshotted when the session starts. */
      assetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
      /** Editor Play only: project assets the packaged set leaves out, so a query that misses them warns. */
      unpackagedAssetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
      /** Game libraries of enabled gameplay Extensions, dependencies first; evaluated before any script. */
      extensionLibraries?: import("@haptic/core").ExtensionGameLibrary[];
      /** Initial session frame cap, shared with the renderer for console readback; 0 follows the display. */
      frameCap?: number;
      /** `frameCap` is what the project's Automatic Play Frame Cap gave this device; the page resolves it (`resolvePlayFrameCap`). */
      frameCapAutomatic?: boolean;
      /**
       * What paces the worker's frames. `host`: the page's frame driver sends one `frame` signal per presented frame
       * (with that frame's input) and the worker runs only those. `self` (the default, for hosts without a
       * main-thread frame source): the worker's own animation frame, or a timer, drives it.
       */
      frameSource?: "host" | "self";
      /** Project Garbage Collection Interval, in real seconds. */
      garbageCollectionIntervalSeconds?: number;
      /** Project Physics Rate in Hz (fixed physics steps per second); omitted: 60. */
      physicsRate?: number;
      /** Project Max Physics Steps per Frame; omitted: 4. With the rate it sets the longest Delta Seconds. */
      maxPhysicsStepsPerFrame?: number;
      /** Serialized trace retention budget in bytes for this session. */
      traceByteBudget?: number;
  /** The project's rendering settings with the Scalability the session starts from. */
  renderSettings?: RenderSettings;
      project?: { name: string; version: string; buildNumber: number };
      /** URL of the game's `legal/THIRD-PARTY-NOTICES.txt` (same origin), for Get Third-Party Notices. */
      thirdPartyNoticesUrl?: string;
      sceneAssetGuid: string;
      /** Authored Input Action / Input Axis assets; omitted loads use the starter controls. */
      inputAssets?: import("@haptic/core").InputAssetDefinition[];
      focusNavigation?: import("@haptic/core").FocusNavigationSettings;
      /** Project Scene Layer post-processing: the passes the shared layer stack starts with. */
      sceneLayerPostProcessStack?: import("@haptic/core").SceneLayerPostProcessEntry[];
      pixelsPerUnit?: number;
      /** Pixel-Perfect Mode with Nearest Texture Filtering: orthographic cameras are pixel-matched (`pixelMatchedView`). */
      pixelMatchedCameras?: boolean;
      texturePixelSizes?: Record<string, { width: number; height: number }>;
      /** The 2D Text layout fonts the host measured for this load, so Scene Layer layout measures text as the renderer draws it. */
      text2dLayoutFonts?: import("@haptic/core").Text2DLayoutFonts;
      /**
       * The host measures the layout fonts after this load and sends them in `loadText2DLayoutFonts` (an exported
       * player, whose Font faces load once it starts): Scene Layers hold readiness until it does.
       */
      text2dLayoutFontsPending?: boolean;
      /** Authored scene document. When present, Play instantiates these actors. */
      scene?: SerializedScene;
      seed?: number;
      /** Scene physics world; defaults to 3d when omitted. */
      physicsWorld?: "3d" | "2d";
      gravity?: [number, number, number];
      /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`). */
      collisionPresets?: import("@haptic/core").CollisionPreset[];
      /** Project color palettes (`ProjectSettings.colorPalettes`): Palette Color values resolve against them. */
      colorPalettes?: import("@haptic/core").ColorPalette[];
      /** The selected Audio Mixer's volumes (Project Settings), which Get Global Volume and Get Channel Volume read. */
      audioMixer?: { globalVolume: number; channels: Array<{ channelGuid: string; volume: number }> } | null;
      /** Worker-resolvable URL for HavokPhysics.wasm (3d Play). */
      havokWasmUrl?: string;
      /** Session GameInstance class id from the scene/project picker. */
      gameInstanceClass?: string;
      /** Extra authored scenes `changescene` can instantiate by guid or name. */
      scenes?: Array<{ guid: string; scene: SerializedScene }>;
      /** Metadata-only scene catalog. Documents and dependencies are acquired from the host on demand. */
      sceneCatalog?: Array<{ guid: string; name: string }>;
      classAssetGuids?: Record<string, string>;
      consoleCommands?: Array<import("@haptic/core").ConsoleCommandMetadata & { classId: string; assetGuid: string }>;
      /** Baked navigation by canonical scene guid, selected before Begin Play. */
      sceneNavmeshBytes?: Record<string, Uint8Array>;
      /** Binary Landscape (HPLD) and Foliage (HPFG) component chunks keyed by `<sceneGuid>:<chunkId>`, decoded once on component realization. */
      sceneComponentChunks?: Record<string, Uint8Array>;
      /** Overlay documents the session compositor can instantiate by guid or name, already `normalizeSceneLayer` output. */
      sceneLayers?: Array<{ guid: string; layer: SerializedSceneLayer }>;
      /** Where the session runs: device platform, touch, editor and development build (the System nodes read it). */
      environment?: import("@haptic/core").GameEnvironment;
      /** When false, debug-tier console commands are stripped in the player. */
      includeDebugCommands?: boolean;
      /** Debugging aid: check every snapshot publish against a whole-World pass (`stats` `snapshotMismatches`). */
      verifySnapshotPublishes?: boolean;
      /** False strips the debug lines of Line Trace and Project Cursor to Scene, even for an explicit `drawDebug: true`. True when omitted; release players send false. */
      traceDebugDraw?: boolean;
      infiniteLoopDetection?: boolean;
      loopCount?: number;
      /** Simulation: pause the first time each node reports an error, and send `sessionPaused` with its cause. */
      pauseOnErrors?: boolean;
      /** Node breakpoints set when the session starts; scripts must be compiled with `instrumentExecutionTrace`. */
      breakpoints?: Breakpoint[];
      /** Audio asset guids in the Play library (BT PlaySound fail-on-missing). */
      audioAssetGuids?: string[];
      /** Fully lowered root parameter metadata, generated by the content host. */
      materialParameterCatalog?: MaterialParameterCatalog;
      /** Each Particle System's parameters (`buildParticleParameterCatalog`), for Get, Set and Reset Particle Parameter. */
      particleParameterCatalog?: import("@haptic/core").ParticleParameterCatalog;
      /** Every Global Parameter Collection's parameters by collection guid; values start at their defaults. */
      globalParameterCatalog?: import("@haptic/core").GlobalParameterCatalog;
      /** Loaded 2D Texture assets, and the loaded cubes: what a Material's texture parameters can be set to (`materialParameterTextures`). */
      materialTextureAssetGuids?: string[];
      materialCubeTextureAssetGuids?: string[];
      renderTargets?: Record<string, import("@haptic/core").RenderTargetPayload>;
      renderTargetTextures?: Record<string, import("@haptic/core").RenderTargetTexturePayload>;
      /** Animation / Sprite Animation clip metadata for BT Play Animation. */
      animClipCatalog?: Array<{
        guid: string;
        type: string;
        name: string;
        clipName?: string;
        durationMs?: number;
        skeletonGuid?: string | null;
        modelGuid?: string;
        importScale?: number;
      }>;
    }
  | {
      type: "loadScripts";
      scripts: ScriptBundleEntry[];
      /** Complete source union, including every surviving owner. */
      replace?: boolean;
      /**
       * With `replace`: keys (`compiledScriptKey`) of scripts the runtime already holds that stay in the
       * union unchanged. `scripts` then carries only the new or changed ones.
       */
      retain?: string[];
      /** Request readiness only after evaluation and class registration finish. */
      requestId?: number;
      /** Explicit boot spawn requests. Omitted or empty only loads the classes. */
      spawn?: Array<{ classId: string; variables?: Record<string, unknown> }>;
    }
  | {
      type: "loadAnimGraphs";
      graphs: Array<{ guid: string; document: unknown }>;
    }
  | {
      type: "loadBehaviourTrees";
      trees: Array<{ guid: string; document: unknown }>;
      blackboards?: Array<{ guid: string; document: unknown }>;
    }
  | {
      type: "loadWater";
      waters: Array<{ guid: string; document: unknown }>;
    }
  /**
   * A source acquisition's 2D Text layout fonts, added to those the load carried (`SceneLayerTextLayout.add`); null
   * when a host that marked the load `text2dLayoutFontsPending` measures none, so its layers stop waiting.
   */
  | {
      type: "loadText2DLayoutFonts";
      fonts: import("@haptic/core").Text2DLayoutFonts | null;
    }
  /** The host's answer to `requestText2DGlyphs`: the glyphs it could measure, merged into the session's table. */
  | {
      type: "loadText2DGlyphs";
      table: import("@haptic/core").Text2DFontMetricsTable;
    }
  | {
      type: "loadTilemaps";
      tilemaps: Array<{ guid: string; document: unknown }>;
      tilesets: Array<{ guid: string; document: unknown }>;
      pixelsPerUnit?: number;
    }
  | {
      type: "loadSprites";
      sprites: Array<{ guid: string; document: unknown }>;
      spriteAnimations: Array<{ guid: string; document: unknown }>;
      pixelsPerUnit?: number;
    }
  | {
      type: "loadModels";
      models: Array<{ guid: string; document: unknown }>;
      /** Up-front cooked meshes for Models the content scan marks as Complex Collision. */
      complexMeshes?: CookedCollisionMeshEntry[];
    }
  | {
      /** Host answer to `requestComplexCollision`; kept beside `loadModels` meshes for the session. */
      type: "loadComplexCollision";
      meshes: CookedCollisionMeshEntry[];
      /** Requested Models the host could not cook (source not loaded, no triangles, or Draco or meshopt geometry). */
      unavailable?: string[];
    }
  | {
      /**
       * Host answer to `requestModelTriangles`: the Model's rest-pose triangles, which the host transfers, so they must be a
       * private copy. Null when it has none it can read.
       */
      type: "loadModelTriangles";
      assetGuid: string;
      mesh: CollisionTriangleMesh | null;
    }
  | {
      type: "loadNavMesh";
      /**
       * The Play scene's baked navmesh. A host may transfer it, so it must be a private
       * copy. Omit it when `load.sceneNavmeshBytes` already carries the Play
       * scene's mesh: the worker then imports that catalog entry instead of a second copy.
       */
      bytes?: ArrayBuffer;
    }
  | { type: "play" }
  | { type: "step" }
  | { type: "stop" }
  /**
   * Pauses the game, or resumes it. `reason: "rendering"` is the host's render hold (the view waits for
   * GPU work): it stops time only, so held input stays held; otherwise the pause also resets input.
   * `"lifecycle"` is a hidden page's or background app's; omitted, the user's Pause.
   */
  | { type: "setPaused"; paused: boolean; reason?: "rendering" | "lifecycle" }
  /**
   * The editor's graph debugger watches `target` (null stops) and follows `instanceId` (null follows
   * nothing). The runtime publishes `debugRoster` for the target and, only for the followed instance,
   * a per-tick `executionTrace` (and, for a Behaviour Tree, its `btState`). Each message replaces the
   * previous request. `tagPaths` names the project's tags by their ids, for the text of variables that hold some.
   */
  | { type: "debugObserve"; target: DebugObserveTarget | null; instanceId: string | null; tagPaths?: ReadonlyArray<readonly [id: number, path: string]> }
  /** Replaces the session's node breakpoints. */
  | { type: "setBreakpoints"; breakpoints: Breakpoint[] }
  /**
   * The editor's Global Parameter Collections after an edit during Play: each listed collection
   * replaces its own, so new defaults apply to every parameter the session has not set.
   */
  | { type: "setGlobalParameterCatalog"; catalog: import("@haptic/core").GlobalParameterCatalog }
  | { type: "console"; line: string }
  | { type: "inspect" }
  | { type: "sceneLayerFocusNavigate"; reverse: boolean }
  | {
      type: "sceneLayerControl";
      layerId: string;
      actorGuid: string;
      componentId: string;
      /** `activate`: Space or Enter on the focused control, whose own change is sent before it. `expand` and `collapse`: the player opened or closed a Dropdown's list. */
      action: "change" | "commit" | "focus" | "blur" | "activate" | "expand" | "collapse";
      value?: number | boolean | string;
      /** Range slider's upper value; value carries its lower value. */
      secondaryValue?: number;
      /**
       * The number of a value or text the player gave, or of a `blur`, which the control waits to have answered by
       * `setUIControl2D.answers`: always, also when the game refuses it.
       */
      serial?: number;
      /** With a `blur`: the newest `setUIControl2D.focusCount` the view had heard of. A focus the game gave after that stays. */
      focusCount?: number;
      /** The host takes no input for the game now (a Simulation that is paused or in Edit mode): the game refuses it. */
      refused?: true;
    }
  | { type: "sceneLayerScroll"; layerId: string; actorId: string; componentId: string; deltaX: number; deltaY: number }
  /** A Desired Scene Layer's view after the compositor measured its content (`sceneLayerView`). */
  | { type: "sceneLayerView"; layerId: string; view: { width: number; height: number; center: [number, number] } }
  /** The view the last Play world draw went through a possessed camera, when it changed (`DrawnCameraView`). */
  | { type: "gameView"; view: import("@haptic/core").DrawnCameraView }
  | {
      type: "sceneLayerPointer";
      layerId: string;
      actorGuid: string;
      event:
        | "onMouseEnter"
        | "onMouseLeave"
        | "onClick"
        | "onPressStart"
        | "onPressEnd";
      componentId?: string;
    }
  | {
      type: "sceneLayerResize";
      /** The output in design pixels (`sceneLayerOutputDesignSize`): what a Fullscreen canvas fills. */
      outputWidth: number;
      outputHeight: number;
      canvasWidth?: number;
      canvasHeight?: number;
      /** Browser safe-area insets in CSS pixels. */
      safeAreaInsets?: Partial<import("@haptic/core").OverlaySafeAreaInsets>;
    }
  /**
   * A voice the runtime started is no longer playing: it played to its end, or (`dropped`) it never
   * started or was stolen at the voice cap, which runs no Event On Audio Finished.
   */
  | { type: "audioVoiceEnded"; voiceId: string; dropped?: boolean }
  /**
   * A ParticleComponent stopped playing on the render host: its drain completed after a
   * Once system finished (`finished`) or after Stop (`stopped`), or its bundle has no
   * playable slot (`failed`). `generation` echoes the Play that started it, so the
   * worker drops reports that a later Play made stale.
   */
  | {
      type: "particlePlaybackEnded";
      actorGuid: string;
      componentId: string;
      generation: number;
      reason: import("@haptic/core").ParticlePlaybackEndReason;
    }
  /** A load request's progress or result; a failure names the requested assets and where its cause lies. */
  | ({ type: "assetPreloadResult" } & import("@haptic/core").RuntimeAssetPreloadHostResult)
  | { type: "assetLoadStates"; states: Array<{ guid: string; state: import("@haptic/core").RuntimeAssetLoadState }> }
  | { type: "sceneLoadingPainted"; sceneAssetGuid: string; sceneLoadId: number }
  | { type: "sceneLayerLoadingPainted"; layerId: string; layerLoadId: number }
  | { type: "sceneLayerReady"; layerId: string; layerLoadId: number }
  | { type: "sceneModelsReady"; sceneAssetGuid: string; sceneLoadId: number }
  /** The realized main Scene's models, textures, shaders and first frame, 0 to 1; `sceneModelsReady` ends them. */
  | { type: "sceneLoadProgress"; sceneAssetGuid: string; sceneLoadId: number; progress: number }
  | { type: "sceneStreamReady"; actorGuid: string; streamLoadId: number }
  | { type: "sceneStreamProgress"; actorGuid: string; streamLoadId: number; progress: number }
  | { type: "sceneStreamFailed"; actorGuid: string; streamLoadId: number; message: string }
  /** How much of the requested Scene's files is read and prepared, 0 to 1; `sceneSourceResponse` ends them. */
  | { type: "sceneSourceProgress"; requestId: number; progress: number }
  | { type: "sceneSourceResponse"; requestId: number; scene?: SerializedScene; error?: string }
  | { type: "scalabilityStatus"; acknowledgement: ScalabilityAcknowledgement }
  /**
   * Main → worker visibility bitset for `whenVisible` Animation Graph actors:
   * bit `slotId` is 1 when a camera or shadow reach can see that slot, 0 when off-screen.
   * Sent only when any tracked `whenVisible` slot's bit changes.
   */
  | { type: "animVisibility"; visible: Uint32Array; maxSlotId: number }
  /**
   * Main → worker answer to `watchInsideFrustum`: bit `watchId` is 1 while that watch's visual meets the frustum of the
   * camera Play draws the world through. `serial` is the newest watch the renderer had taken when it measured, so a
   * recycled watch id reads nothing until a report covers it. Sent only when a bit or the serial changed.
   */
  | { type: "insideFrustum"; inside: Uint32Array; maxWatchId: number; serial: number }
  /**
   * Main → worker: the `streamed` Portals of `portalLinks` that Play's view sees, also through other Portals, whether or
   * not their Scene is there, with the share of the picture each covers (the nearest power of two). One that covers
   * less than a ten-thousandth is left out. Sent only when it changes.
   */
  | { type: "portalsInView"; portals: Array<[key: string, size: number]> };

export type DebugColliderPrimitive = {
  id: string;
  shape: "box" | "sphere" | "circle" | "polyline" | "capsule" | "capsule2d" | "cylinder" | "convex" | "mesh";
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  halfExtents?: { x: number; y: number; z: number };
  radius?: number;
  halfHeight?: number;
  height?: number;
  points?: Array<{ x: number; y: number; z: number }>;
  indices?: number[];
};

export type DebugDrawVec3 = { x: number; y: number; z: number };
export type DebugDrawColor = { x: number; y: number; z: number; w: number };
export type DebugDrawRotator = { pitch: number; yaw: number; roll: number };

export type DebugDrawKind =
  | "line"
  | "point"
  | "box"
  | "sphere"
  | "circle"
  | "rectangle"
  | "square"
  | "cone"
  | "cylinder"
  | "arrow"
  | "frustum"
  | "coordinateSystem";

export type DebugDrawCommand = {
  type: "debugDraw";
  kind: DebugDrawKind;
  duration: number;
  color: DebugDrawColor;
  frameId: number;
  start?: DebugDrawVec3;
  end?: DebugDrawVec3;
  thickness?: number;
  position?: DebugDrawVec3;
  size?: number;
  center?: DebugDrawVec3;
  extent?: DebugDrawVec3;
  rotation?: DebugDrawRotator;
  radius?: number;
  segments?: number;
  width?: number;
  height?: number;
  origin?: DebugDrawVec3;
  direction?: DebugDrawVec3;
  length?: number;
  angle?: number;
  fov?: number;
  aspect?: number;
  near?: number;
  far?: number;
  scale?: number;
};

export type DebugNavAgent = {
  actorGuid: string;
  actorName: string;
  position: DebugDrawVec3;
  velocity: DebugDrawVec3;
  radius: number;
  height: number;
  target: DebugDrawVec3 | null;
  /** Current crowd corridor corners in scene coordinates, starting at the agent. */
  path: DebugDrawVec3[];
  state: string;
};

/** A Dynamic NavMesh Blocker's volume in the world: a unit box or cylinder under this transform. */
export type DebugNavBlocker = {
  actorGuid: string;
  kind: "box" | "cylinder";
  position: DebugDrawVec3;
  rotation: DebugDrawVec3 & { w: number };
  scale: DebugDrawVec3;
};

export type DebugBehaviourTree = {
  actorGuid: string;
  actorName: string;
  treeGuid: string;
  treeName: string;
  slotId: number;
  status: "success" | "failure" | "running" | "idle";
  btNodeId: string | null;
  lastResults: Record<string, string>;
  blackboard: Record<string, unknown>;
  /** Declared types preserve Tag identities and collection shapes in inspection. */
  blackboardTypes?: Record<string, string>;
  stack: Array<{ nodeId: string; childIndex: number; opened: boolean }>;
  nodes: Array<{
    id: string;
    kind: string;
    classId: string;
    children: string[];
    decorators: Array<{ id: string; classId: string }>;
    services: Array<{ id: string; classId: string }>;
  }>;
};

/**
 * What the editor's graph debugger watches while a Simulation runs.
 * - `class`: the live instances whose class is exactly `classId`.
 * - `behaviourTree`: the Behaviour Tree components that run the tree asset `assetGuid`.
 * - `animationGraph`: the Animation Graph components that run the graph asset `assetGuid`; the same
 *   instances serve its State Machine and its Animation Object graph.
 */
export type DebugObserveTarget =
  | { kind: "class"; classId: string }
  | { kind: "behaviourTree"; assetGuid: string }
  | { kind: "animationGraph"; assetGuid: string };

/** One live object a graph can be debugged against. */
export type DebugInstance = {
  /** Guid of the actor, component, Game Instance, subsystem, Scene or Scene Layer. */
  id: string;
  kind: "actor" | "component" | "gameInstance" | "subsystem" | "scene" | "sceneLayer";
  /** The object's name, else its class id. */
  label: string;
  /** A component's owning actor, by the same rule. */
  ownerLabel?: string;
};

/**
 * What ran in one graph for the observed instance during one tick. A compiled graph names its asset
 * as script diagnostics do (a Class or Animation Graph asset path). A graph the runtime evaluates
 * itself names its asset by guid.
 */
export type DebugGraphTrace = {
  assetGuid: string;
  /** `event-graph`, a function graph's export name, `animation-object`, `state-machine` or `behaviour-tree`. */
  graphId: string;
  /**
   * Nodes that ran, in first-visit order. A Behaviour Tree reports the nodes its evaluation entered,
   * resumed or ticked; an Animation Graph's State Machine the states it sampled, including one a
   * blend is leaving.
   */
  nodes: string[];
  /**
   * Wires taken: exec wires, the parent-child links a Behaviour Tree evaluation went down, or an
   * Animation Graph transition (as the id of the edge the canvas draws for it).
   */
  edges: string[];
  /** Values that changed since the last report: node id, pin id, whether read or produced, display text. */
  values: Array<[nodeId: string, pinId: string, direction: "in" | "out", text: string]>;
};

/**
 * One visit of an exec node by the followed instance, in run order: its graph (an index into the
 * `executionTrace`'s `graphs`), the node, the exec wire taken into it, and the values of that graph's
 * nodes read and produced from this visit until the graph's next one. A value is listed the first time
 * in a tick its text is seen, so a tick's steps replay on their own.
 */
export type DebugStep = [graph: number, nodeId: string, via: string | null, values: DebugGraphTrace["values"]];

/** Sizes of what a game session holds, for diagnosing one that slows down with time (the `stats` command). */
export interface RuntimeLiveCounts {
  /** Every actor of the World, Scene Layers' and those without a render slot included. */
  actors: number;
  components: number;
  /** Physics bodies of every world, and the dynamic and kinematic ones whose pose the last step changed. */
  bodies: number;
  movedBodies: number;
  timers: number;
  /** Waiting Delay nodes, running tweens, and script frames waiting on any latent node. */
  delays: number;
  tweens: number;
  latentFrames: number;
  /** Sounds the runtime holds as playing. */
  voices: number;
}

export type CommandMessage =
  | { type: "simulationRetentionUnavailable"; sessionGeneration: number; reason: string }
  | ({ type: "simulationQuiesced" } & SessionBoundaryResult)
  | { type: "simulationCaptureChunk"; sessionGeneration: number; requestId: number; sequence: number; bytes: Uint8Array }
  | { type: "simulationCaptureResult"; sessionGeneration: number; requestId: number; result: import("./simulation-capture").SimulationCaptureSummary }
  | ({ type: "prepareRuntimeMaterialEdit" } & import("./runtime-material-edit").RuntimeMaterialEditPreparation)
  | { type: "releaseRuntimeMaterialPreparation"; sessionGeneration: number; editToken: string; committed: boolean }
  | ({ type: "diagnosticOperationResult" } & import("./diagnostic-operation").DiagnosticOperationResult)
  | ({ type: "performanceTicks" } & import("./diagnostic-operation").PerformanceTickChunk)
  | { type: "diagnosticOperationStopped"; sessionGeneration: number; recordingId: string; kind: "profile" | "frame"; reason: "requested" | "duration" | "budget" | "session-ended" }
  | ({ type: "runtimeInspectorResult" } & import("./runtime-inspector").RuntimeInspectorResult)
  | ({ type: "sessionBoundaryResult" } & SessionBoundaryResult)
  | { type: "saveStorageRequest"; request: import("@haptic/core").SaveStorageRequest }
  | { type: "setUIControl2D"; slotId: number; componentId: string; uiControl: { classId: string; properties: import("@haptic/core").UIControl2DProperties }; focused?: boolean;
      /** With `focused: true`: how many times a form control had been given the focus by then, this time included. */
      focusCount?: number;
      /** The control was pressed and may not take the focus: it draws as unfocused and leaves the keys to the game. */
      focusRefused?: true;
      /** Asks the host for the field's native editor: `select` opens it with its text selected (Tab), `caret` with the caret at the end (Begin Editing), `end` confirms and closes it, whether or not the field has the focus (End Editing), `toggle` opens it as `select` does, or confirms the one that is open (a gamepad's activation). */
      editing?: "select" | "caret" | "end" | "toggle";
      /** Opens or closes a Dropdown's list, as focus navigation's activation does. */
      expanded?: boolean;
      /** The `sceneLayerControl` serial this is the outcome of. */
      answers?: number }
  | { type: "setPainter2D"; slotId: number; componentId: string; painter: import("@haptic/core").Painter2DProperties }
  | { type: "dynamicMeshUpdate"; meshId: number; update: import("@haptic/core").DynamicMeshUpdate }
  /** Cable records: ID, count, start/end actor slots, two actor-local anchors, world xyz particles. */
  | { type: "cableFrame"; frameId: number; data: Float32Array }
  /**
   * Spring Arm Camera Probe lengths that changed this tick: where each arm's
   * children attach, or null when its probe is off (back to Arm Length).
   */
  | { type: "springArmProbe"; frameId: number; arms: Array<{ slotId: number; componentId: string; length: number | null }> }
  /**
   * Where every Portal leads, open or closed, by the keys their `assignMesh` parts name. `streamed` has those that lead
   * into a streamed Scene, loaded or not, and whether that is there: until then the Portal is closed and shows its last
   * image.
   * Left out without any. Sent when either changes, and anew with each main Scene.
   */
  | { type: "portalLinks"; links: Array<[key: string, link: string | null]>; streamed?: Array<[key: string, ready: boolean]> }
  /**
   * The actors that may reach through an opening (`near`), and always the one the game's camera belongs to (`view`): its
   * slot, the middle of its collision in its own axes, and the slots of it and what is attached to it.
   */
  | { type: "portalTravelers"; frameId: number; view: number | null; travelers: Array<{ slotId: number; middle: [number, number, number]; slots: number[]; near: boolean }> }
  /**
   * An actor went into one Portal and came out of another: its snapshot rows from this frame on (`slots`: it and what is
   * attached to it) are the old ones turned by `rotation`, then moved by `translation`.
   */
  | {
      type: "portalTravel"; frameId: number; slotId: number; slots: number[]; into: string; out: string;
      rotation: [number, number, number, number]; translation: [number, number, number];
    }
  | { type: "captureRenderTarget"; actorGuid: string }
  | {
      type: "configureRenderTargetCapture";
      actorGuid: string;
      slotId: number;
      settings: import("@haptic/core").RenderTargetCaptureProperties | null;
      transform?: import("@haptic/core").Transform;
    }
  | { type: "captureRagdollPose"; slotId: number; requestId: string; boneNames: string[] }
  /**
   * An active ragdoll's shown bone poses in world space: 7 numbers per bone (position x, y, z, rotation x, y, z, w),
   * in the order of the bones the `ragdollPoseCaptured` reply listed. Sent at activation, then at most once per frame
   * while the display blend changes, never while the ragdoll rests. The worker reuses the buffer: copy it on receipt.
   */
  | { type: "setRagdollPose"; slotId: number; requestId: string; poses: Float64Array }
  | { type: "clearRagdollPose"; slotId: number; requestId: string }
  /** Simulated water time the main physics step evaluated, for the snapshot frame that step publishes. */
  | { type: "waterTime"; seconds: number; frameId: number }
  | { type: "setActorOutlines"; slotId: number; actorId: string; outlines: import("@haptic/core").OutlineBinding[] }
  | { type: "setActorDeformers"; slotId: number; actorId: string; revision: number; deformers: import("@haptic/core").DeformerBinding[] }
  | { type: "setFogVolumes"; slotId: number; actorId: string; volumes: import("@haptic/core").FogVolumeBinding[] }
  | { type: "setDecals"; slotId: number; actorId: string; decals: import("@haptic/core").DecalBinding[] }
  | { type: "spawnDecal"; decal: import("@haptic/core").DynamicDecalSpawnRequest }
  | { type: "setReflectionProbes"; slotId: number; actorId: string; probes: import("@haptic/core").ReflectionProbeBinding[] }
  /** Recapture every reflection probe of the play world once its scene settles. */
  | { type: "recaptureReflectionProbes" }
  | { type: "setAreaLights"; slotId: number; lights: import("@haptic/core").AreaRectLightBinding[] }
  | { type: "setLights2D"; slotId: number; lights: import("@haptic/core").Light2DBinding[] }
  /** An actor's 2D light shadow casters (its light-blocking Collider, Sprite and tile shapes) in its own frame before its world scale, which the renderer applies with its pose; empty clears them. */
  | {
      type: "setOccluders2D";
      slotId: number;
      shapes: Array<{ closed: boolean; points: number[]; tiles?: "solid" | "hole" }>;
      /** Casters already in the body's frame and scale (Movement's capsule, a Blocking Volume): posed, never scaled. */
      bodyShapes?: Array<{ closed: boolean; points: number[] }>;
    }
  | {
      type: "snapshotLayout";
      capacity: number;
      generation: number;
      /** SharedArrayBuffer snapshot pair attached when `crossOriginIsolated` enables lock-free main-thread reads. */
      shared?: import("./seq-lock").SharedSnapshotBuffers;
    }
  | {
      type: "spawn";
      runtimeIdentity?: import("./runtime-inspector").RuntimeObjectIdentity;
      slotId: number;
      actorGuid: string;
      classId: string;
      /** The actor's name, its class for an unnamed one: what messages about its slot call it. */
      actorName?: string;
      /** Live overlay instance id when this actor belongs to a SceneLayer. */
      sceneLayerId?: string | null;
      /** Loading stream ownership is available before asynchronous visual assignment. */
      sceneStreamActorGuid?: string;
      streamLoadId?: number;
    }
  /** `serial`: the publish serial (`SeqLockSnapshotPair`) of the last snapshot written, which still lists the slot as this actor's. `place`: where the actor was, if a sound attached to it goes on there. */
  | { type: "despawn"; slotId: number; actorGuid: string; serial?: number; place?: VoiceOffset }
  /**
   * Inside Frustum: from now on, report (`insideFrustum`) whether this component's visual meets the frustum of the
   * camera Play draws the world through. Sent on a script's first read only, so nothing is measured for components no
   * script reads. A watch ends with its slot's despawn; `serial` increases with every watch.
   */
  | { type: "watchInsideFrustum"; watchId: number; serial: number; slotId: number; componentId: string }
  | {
      /** Update component poses without recreating their visual resources. */
      type: "setComponentTransforms";
      slotId: number;
      parts: Array<{
        componentId: string;
        parentId?: string | null;
        transform: import("@haptic/core").Transform;
        /** Nonvisual ancestors, nearest first, as in assignMesh. */
        parentTransforms?: import("@haptic/core").Transform[];
        /** Their component ids, in the same order. */
        parentIds?: string[];
      }>;
    }
  | {
      /** Render the actor's local TRS relative to a target bone; null clears it, or with `keepPlace` leaves the actor where it was last drawn. */
      type: "attachToBone";
      slotId: number;
      targetSlotId: number | null;
      boneName: string;
      keepPlace?: true;
    }
  | {
      type: "assignMesh";
      runtimeComponentTokens?: Array<{ componentGuid: string; componentToken: number }>;
      slotId: number;
      meshAssetGuid: string | null;
      /** SceneLayer instance id; tags the slot as HUD overlay before spawn. */
      sceneLayerId?: string | null;
      /** Overlay actor guid for HitTest / pointer events. */
      actorGuid?: string | null;
      /** Stable component identity when one visual uses the optimized actor mesh. */
      primaryComponentId?: string;
      /** Set Visibility turned that component off, as `hidden` says of one of `parts`. */
      hidden?: boolean;
      overlayStyle?: import("@haptic/core").OverlayVisualStyle;
      /** Overlay HitTest for the actor visual (`ignore` is not pickable). */
      hitTest?: "ignore" | "block" | "passThrough";
      /** Overlay actor has a `2DButtonComponent`. */
      hasButton?: boolean;
      /** Prefab / live guid of the sole `2DButtonComponent` when there is one. */
      buttonComponentId?: string;
      /** The actor that button is clicked on, where it is not this one: a parent whose button holds this actor, which is off. */
      buttonActorGuid?: string;
      /** Its Visibility, or that of something holding it, takes no pointer input: a form control or joystick, which has no Hit Test, takes none either. */
      notHitTestable?: true;
      /** It is a form control or joystick in a 2D Button, off by its own Enabled or by a button's that holds it: the button takes the pointer in its place. */
      disabledInButton?: true;
      /** It is a form control or joystick that a 2D Button holds which is off: it is off with it, whatever its own Enabled says. */
      turnedOff?: true;
      /** Primitive mesh kind from MeshComponent (`box`, `sphere`, …). */
      meshKind?: string | null;
      /** Sprite / tilemap sorting layer name (project `twoD.sortingLayers`). */
      sortingLayer?: string;
      /** Sprite / tilemap order within that sorting layer. */
      orderInLayer?: number;
      /** Sprite / tilemap Shading Mode; absent is 2D. */
      shadingMode?: import("@haptic/core").SurfaceShadingMode;
      /** A Sprite's Tint, Flip X and Flip Y; absent is white and unflipped. */
      spriteLook?: import("@haptic/core").SpriteLook;
      /** The optimized actor mesh's shadow participation (no `parts`): its component's resolved Cast/Receive Shadows. */
      castShadows?: boolean;
      receiveShadows?: boolean;
      /** The optimized actor mesh's Occluder (no `parts`), as a part's `occluder`. */
      occluder?: "auto" | "always" | "never";
      light?: PlayLightProperties;
      camera?: PlayCameraProperties;
      /** Extra renderable components parented to the actor origin mesh. */
      parts?: Array<{
        /** A 2D Panel part's own slicing and destination (each panel of an actor slices for its own drawn size). */
        overlayPanel?: {
          source: "texture" | "material";
          textureGuid: string | null;
          materialGuid: string | null;
          marginLeft: number;
          marginRight: number;
          marginTop: number;
          marginBottom: number;
          hitTest?: "ignore" | "block" | "passThrough";
          destWidth?: number;
          destHeight?: number;
        };
        light?: PlayLightProperties;
        camera?: PlayCameraProperties;
        joystick?: import("@haptic/core").Joystick2DProperties;
        uiControl?: { classId: string; properties: import("@haptic/core").UIControl2DProperties };
        painter?: import("@haptic/core").Painter2DProperties;
        /** A 2D Background Blur part's Blur Strength and Corner Radius. */
        backgroundBlur?: import("@haptic/core").BackgroundBlurProperties;
        dynamicMesh?: { meshId: number; update: import("@haptic/core").DynamicMeshUpdate };
        /** Nonvisual ancestors between this component and its nearest visual parent, nearest first. */
        parentTransforms?: import("@haptic/core").Transform[];
        /** Their component ids, in the same order: a layout box's render transform draws on its node. */
        parentIds?: string[];
        cable?: import("@haptic/core").CableProperties & { simulationId?: number };
        /** Mirror surface on `mirror` parts. */
        mirror?: import("@haptic/core").MirrorProperties;
        /** Portal surface on `portal` parts: its key names it in `portalLinks`. */
        portal?: { key: string; properties: import("@haptic/core").PortalProperties };
        water?: import("@haptic/core").WaterBodyProperties;
        /** Water Removal Volume shape; Play keeps an invisible mesh that cuts water. */
        waterRemoval?: import("@haptic/core").WaterRemovalProperties;
        landscape?: import("@haptic/core").LandscapeProperties;
        foliage?: import("@haptic/core").FoliageProperties;
        componentId: string;
        /** Set Visibility turned this component off: it keeps its place (children still follow it) but draws nothing. */
        hidden?: boolean;
        /** How this component takes a hit and which 2D Button it clicks, where that is not what `hitTest`, `hasButton` and `buttonComponentId` say of the actor. */
        pick?: { hitTest: "ignore" | "block" | "passThrough"; hasButton: boolean; buttonComponentId?: string; buttonActorGuid?: string; notHitTestable?: true; disabledInButton?: true; turnedOff?: true };
        overlayStyle?: import("@haptic/core").OverlayVisualStyle;
        castShadows?: boolean;
        receiveShadows?: boolean;
        /** A MeshComponent's Occluder: "auto" (absent), "always" or "never". */
        occluder?: "auto" | "always" | "never";
        meshKind?: string | null;
        meshAssetGuid?: string | null;
        parentId?: string | null;
        position: [number, number, number];
        rotation: [number, number, number, number];
        scale: [number, number, number];
        hitTest?: "ignore" | "block" | "passThrough";
        /** Present on `springarm` parts; children attach to the arm socket. */
        springArm?: {
          armLength: number;
          enableLocationLag: boolean;
          locationLagSpeed: number;
          maxLocationLagDistance: number;
          enableRotationLag: boolean;
          rotationLagSpeed: number;
          drawDebugLag: boolean;
        };
        text3d?: {
          text: string;
          size: number;
          color: [number, number, number];
          fontAssetGuid: string | null;
          alignment: "left" | "center" | "right";
        };
        text2d?: {
          appearModes?: import("@haptic/core").Text2DProperties["appearModes"];
          appearTransition?: import("@haptic/core").Text2DProperties["appearTransition"];
          appearInterval?: number;
          appearDuration?: number;
          appearStart?: import("@haptic/core").Text2DProperties["appearStart"];
          appearSizeToRevealed?: boolean;
          appearProgress?: number;
          letterPoses?: Float32Array | number[];
          text: string;
          materialGuid?: string | null;
          materialUv?: "text" | "glyph";
          size: number;
          /** A pixel font's whole-number Scale. */
          pixelScale?: number;
          color: [number, number, number];
          fontAssetGuid: string | null;
          renderer: "bitmap" | "msdf";
          outline: number;
          outlineColor: [number, number, number];
          alignment: "left" | "center" | "right";
          verticalAlignment: "top" | "center" | "bottom";
          bold: boolean;
          italic: boolean;
          underline: boolean;
          wrapWidth: number;
          wrapHeight: number;
          overflowPolicy?: import("@haptic/core").Text2DOverflowPolicy;
          /** Where lines break when not at Wrap Width (`TEXT2D_LINE_WRAP_KEY`), pixels. */
          layoutLineWrap?: number | null;
        };
        sortingLayer?: string;
        orderInLayer?: number;
        /** Sprite / tilemap Shading Mode; absent is 2D. */
        shadingMode?: import("@haptic/core").SurfaceShadingMode;
        /** A Sprite's Tint, Flip X and Flip Y; absent is white and unflipped. */
        spriteLook?: import("@haptic/core").SpriteLook;
      }>;
      skybox?: import("@haptic/core").SkyboxProperties;
      text3d?: {
        text: string;
        size: number;
        color: [number, number, number];
        fontAssetGuid: string | null;
        alignment: "left" | "center" | "right";
      };
      text2d?: {
        appearModes?: import("@haptic/core").Text2DProperties["appearModes"];
        appearTransition?: import("@haptic/core").Text2DProperties["appearTransition"];
        appearInterval?: number;
        appearDuration?: number;
        appearStart?: import("@haptic/core").Text2DProperties["appearStart"];
        appearSizeToRevealed?: boolean;
        appearProgress?: number;
        letterPoses?: Float32Array | number[];
        text: string;
        materialGuid?: string | null;
        materialUv?: "text" | "glyph";
        size: number;
        /** A pixel font's whole-number Scale. */
        pixelScale?: number;
        color: [number, number, number];
        fontAssetGuid: string | null;
        renderer: "bitmap" | "msdf";
        outline: number;
        outlineColor: [number, number, number];
        alignment: "left" | "center" | "right";
        verticalAlignment: "top" | "center" | "bottom";
        bold: boolean;
        italic: boolean;
        underline: boolean;
        wrapWidth: number;
        wrapHeight: number;
        overflowPolicy?: import("@haptic/core").Text2DOverflowPolicy;
        /** Where lines break when not at Wrap Width (`TEXT2D_LINE_WRAP_KEY`), pixels. */
        layoutLineWrap?: number | null;
      };
      overlayPanel?: {
        source: "texture" | "material";
        textureGuid: string | null;
        materialGuid: string | null;
        marginLeft: number;
        marginRight: number;
        marginTop: number;
        marginBottom: number;
        hitTest?: "ignore" | "block" | "passThrough";
        destWidth?: number;
        destHeight?: number;
      };
    }
  /**
   * View through `slotId`'s camera (null: the main Scene's Layer Camera): its actor's first Camera component, or the one
   * `componentId` names. With `blend`, Possess Camera With Blend: the view eases from where it was to the new camera
   * over `seconds`, shaped by an Easing Curve member (`curve`).
   */
  | { type: "possessCamera"; slotId: number | null; componentId?: string; blend?: { seconds: number; curve: string } }
  /**
   * Replaces the renderer realm's custom easing curves (`setCustomEasingCurves` in core): each Class deriving from
   * Custom Easing Curve, by Class id, as `CUSTOM_EASING_CURVE_SAMPLES` values baked when scripts loaded. Sent on every
   * script load and replacement, empty when there are none.
   */
  | { type: "setCustomEasingCurves"; curves: Record<string, number[]> }
  | { type: "sceneLoading"; sceneAssetGuid: string; sceneLoadId: number }
  | { type: "sceneStreamLoading"; actorGuid: string; streamLoadId: number }
  /** A blocking Scene load or asset load holds the simulation; the host pauses render game time to match. */
  | { type: "simulationBlocking"; blocking: boolean }
  /** `priority` orders the host's source and native preparation work. */
  | { type: "assetPreload"; preloadId: string; ownerId: string; assetGuids: string[]; priority: import("@haptic/core").RuntimeAssetSchedulerPriority }
  | { type: "assetPreloadRelease"; preloadId: string }
  | { type: "assetSourcesReady"; requestId: number; success: boolean; error?: string }
  /**
   * Scene Layer text met glyphs, faces or variants its layout fonts lack and estimated them; the host measures them as
   * its renderer draws and answers with `loadText2DGlyphs`. Each glyph is asked once per session.
   */
  | { type: "requestText2DGlyphs"; requests: import("@haptic/core").Text2DGlyphRequest[] }
  /** A Complex Collision Model had no cooked mesh; the host answers with `loadComplexCollision`. */
  | { type: "requestComplexCollision"; assetGuid: string }
  /** A Dynamic NavMesh counts the Model as ground; the host answers with `loadModelTriangles`. Asked once while it is in use. */
  | { type: "requestModelTriangles"; assetGuid: string }
  | { type: "sceneStreamRealized"; actorGuid: string; streamLoadId: number; slotIds: number[] }
  | {
      /** The streamed Scene's first tick after its Begin Play ended, behind that tick's pose and commands: its actors may show. */
      type: "sceneStreamBegan";
      actorGuid: string;
      streamLoadId: number;
    }
  | { type: "sceneStreamRemoved"; actorGuid: string; streamLoadId: number }
  | { type: "sceneSourceRequested"; requestId: number; assetGuid: string; consumer: string; streamActorGuid?: string; streamLoadId?: number }
  | { type: "sceneSourceReleased"; requestId: number }
  | { type: "sceneLoadFailed"; sceneAssetGuid: string; sceneLoadId: number; message: string }
  | { type: "sceneLayerLoading"; layerId: string; assetGuid: string; layerLoadId: number }
  | { type: "sceneLayerLoadFailed"; layerId: string; layerLoadId: number; message: string }
  | { type: "sceneLayerRealized"; layerId: string; layerLoadId: number }
  | {
      /** Canonical scene after `changescene` / `ctx.changeScene`. */
      type: "activeScene";
      sceneAssetGuid: string;
      /** Positive monotonically increasing ID, unique within this runtime session. */
      sceneLoadId: number;
    }
  | {
      /** All world/owned-layer resource commands for this load have been emitted. */
      type: "sceneRealized";
      sceneAssetGuid: string;
      sceneLoadId: number;
    }
  /** The presented Scene begins only once the Scenes its Auto Load wants from the start have streamed in (`held`), or may now. */
  | { type: "sceneBeginHeld"; sceneLoadId: number; held: boolean }
  | {
      /**
       * The main Scene's first tick after Begin Play ended, behind that tick's pose, camera and animation, or the game
       * was paused before one: the world may show.
       */
      type: "sceneBegan";
      sceneAssetGuid: string;
      sceneLoadId: number;
    }
  | {
      /**
       * Bind a Material asset to a spawned actor. `componentId` targets one
       * visual component; omitting it overrides the whole actor.
       */
      type: "assignMaterial";
      preparedEditToken?: string;
      slotId: number;
      materialAssetGuid: string | null;
      componentId?: string | null;
    }
  | {
      type: "setMaterialParameter";
      preparedEditToken?: string;
      slotId: number;
      componentId?: string | null;
      /** Captured assignment prevents stale writes reaching a replacement. */
      materialAssetGuid: string;
      parameterName: string;
      parameter: MaterialParameterValue;
    }
  | {
      type: "setPostProcessMaterialParameter";
      /** The main Scene's stack (for that load), or the Scene Layer stack every layer shares. */
      owner: { kind: "scene"; sceneAssetGuid: string; sceneLoadId: number }
        | { kind: "sceneLayers" };
      entryId: string;
      materialAssetGuid: string;
      parameterName: string;
      parameter: MaterialParameterValue;
    }
  | {
      type: "log";
      severity: "verbose" | "log" | "warning" | "error";
      category: string;
      message: string;
      frameId: number;
    }
  | {
      type: "diagnostic";
      code: string;
      message: string;
      assetGuid?: string;
      graphId?: string;
      nodeId?: string;
      btNodeId?: string;
      bodyLine?: number;
      /** The authored column (1-based) on `bodyLine` a Code asset's error was thrown at. */
      bodyColumn?: number;
      stack?: string;
      frameId: number;
      severity: "error" | "warning";
      /** Its message reached the log as a `log` command, now or the first time it happened: hosts print it no more. */
      logged?: true;
    }
  | {
      type: "stats";
      frameId: number;
      tickIndex: number;
      /** Mean script milliseconds per game frame since the last command. */
      scriptMs: number;
      /** Mean physics milliseconds per game frame (all of its steps) since the last command. */
      physicsMs: number;
      /** Game frames (logic) and physics steps run per second since the last command; absent on the first. */
      framesPerSecond?: number;
      physicsStepsPerSecond?: number;
      /** Mean physics milliseconds per step since the last command; absent when no step ran. */
      physicsStepMs?: number;
      /**
       * The interval a `self`-clocked worker's frames run at (its smoothed refresh interval), set by the worker only
       * then; a host-paced game's host knows its own and leaves this unset.
       */
      frameIntervalMs?: number;
      /** Mean milliseconds per timed phase and game frame since the last command, in `TICK_TIMING_PHASES` order (`@haptic/debugger`). */
      phaseMs?: number[];
      /** The tick since the last command whose script and physics together took longest: a mean hides a single slow one. */
      worstTick?: { scriptMs: number; physicsMs: number };
      /** Most recent snapshot publish: overlay layout and removal pass, world composition and buffer write. */
      publishMs?: number;
      /** Published frames that differed from a whole-World pass; only while snapshot verification is on, and must stay 0. */
      snapshotMismatches?: number;
      fps?: number;
      liveActors?: number;
      snapshotCapacity?: number;
      /** Create Object objects alive now. */
      collectableObjects?: number;
      /** What Persistent State keeps of unloaded streamed Scenes, about; unset while it keeps none. */
      keptSceneBytes?: number;
      /** The last object collection pass, in milliseconds; absent before the first. */
      garbageCollectionMs?: number;
      /** What the session holds that can grow; the runtime reads the sizes only when it sends this command. */
      live?: RuntimeLiveCounts;
    }
  | {
      type: "print";
      message: string;
      key: string;
      duration: number;
      color: { x: number; y: number; z: number; w: number };
      frameId: number;
    }
  | DebugDrawCommand
  | {
      type: "setCursorVisible";
      visible: boolean;
      frameId: number;
    }
  /**
   * Set Input Mode took effect: Scene Only keeps pointer, key and gamepad input away from Scene Layers (the host lets
   * go of what they held); the runtime itself keeps Layers Only's input away from the Scene. Sent on a change only;
   * every session starts in Scene & Layers.
   */
  | { type: "setInputMode"; mode: import("@haptic/core").InputMode; frameId: number }
  /**
   * Whether the mouse may lock to the game view: as Set Mouse Lock last said, or else whether an Input Axis reads its
   * movement. Sent on a change, and with `ask` whenever a script turns it on; false until then. The host locks at a press
   * while the cursor is hidden, or for `ask` at once where the browser allows it (`play-mouse-lock.ts`).
   */
  | { type: "setMouseLock"; allowed: boolean; ask?: boolean; frameId: number }
  /** Whether something on a Scene Layer has the focus, so the host knows whose Tab is: on a change, and as the answer to each `sceneLayerFocusNavigate`; false until then. */
  | { type: "sceneLayerFocusHeld"; held: boolean }
  /** The worker finished its `stop` phase (End Play, On Game End and their save writes). */
  | { type: "runtimeStopped" }
  /** The runtime stopped itself (console `quit`); the host ends the session as its Stop control does. */
  | { type: "sessionEnded" }
  /**
   * The game reads tilt or device motion. Sent once per session: the host
   * starts motion input, asking permission on the next tap where required.
   */
  | { type: "requestDeviceMotion"; frameId: number }
  /** Vibrate the phone or tablet for `durationMs` (0 stops it); ignored where the browser cannot. */
  | { type: "vibrateDevice"; durationMs: number; frameId: number }
  /** Copy to Clipboard: write `text` to the system clipboard; ignored where the browser refuses. */
  | { type: "copyToClipboard"; text: string; frameId: number }
  /** Open URL: open an http or https address in a new browser tab or the system browser; ignored where refused. */
  | { type: "openUrl"; url: string; frameId: number }
  /** Rumble a pad by its Gamepad API index: intensity 0..1; zero intensity or duration stops it. */
  | {
      type: "setGamepadRumble";
      gamepadIndex: number;
      intensity: number;
      durationMs: number;
      frameId: number;
    }
  | {
      type: "consoleResult";
      success: boolean;
      output: string;
    }
  | {
      type: "inspectSnapshot";
      snapshot: {
        tickIndex: number;
        nodes: Array<{
          id: string;
          kind: "gameInstance" | "subsystem" | "actor" | "component";
          label: string;
          classId: string;
          parentId: string | null;
          transform?: {
            position: [number, number, number];
            rotation: [number, number, number, number];
            scale: [number, number, number];
          };
          variables: Record<string, unknown>;
          variableTypes?: Record<string, string>;
        }>;
      };
    }
    /** A trace recording started. `trace` ends it. */
    | { type: "traceStarted" }
    | {
      type: "trace";
      payload: Record<string, unknown>;
    }
  | {
      type: "setText2DAppear";
      slotId: number;
      componentId: string;
      progress: number;
    }
  /**
   * The built-in letter effects of an actor's 2D Rich Texts hold, or go on where they were: they hold while the game is
   * paused (Set Game Paused) unless the actor ticks on pause. Sent when that changes; a slot starts with them going.
   */
  | { type: "setText2DEffectsPaused"; slotId: number; paused: boolean }
  /** Scripted Rich Text letter poses (`TEXT2D_LETTER_POSE_STRIDE` numbers per reveal character); empty puts every letter at rest. */
  | {
      type: "setText2DLetterPoses";
      slotId: number;
      componentId: string;
      poses: Float32Array | number[];
    }
  | {
      /**
       * Set Tile in Play: cells of one Tilemap component's session copy, each a layer id, a cell and the global tile id
       * it now holds (0 empty). The asset and other actors drawing it keep their cells.
       */
      type: "setTilemapCells";
      slotId: number;
      componentId: string;
      assetGuid: string;
      writes: Array<{ layerId: string; x: number; y: number; gid: number }>;
    }
  | {
      /** A Sprite's Tint, Flip X or Flip Y written in Play: its visual draws with them, unrebuilt. */
      type: "setSpriteLook";
      slotId: number;
      componentId: string;
      look: import("@haptic/core").SpriteLook;
    }
  | {
      /**
       * A Light or Hemispheric Fill Light component's properties written in Play (a flicker, a Timeline): its light
       * shines with them and nothing of its actor's visual is built or compared again. Sent once per tick, and only
       * when they differ from those last sent.
       */
      type: "setLight";
      slotId: number;
      componentId: string;
      light: PlayLightProperties;
    }
  | {
      type: "setOverlayVisualStyle";
      slotId: number;
      componentId: string;
      style: import("@haptic/core").OverlayVisualStyle;
    }
  | {
      /** A 2D Background Blur's Blur Strength or Corner Radius written in Play: its quad blurs with them, unrebuilt. */
      type: "setBackgroundBlur";
      slotId: number;
      componentId: string;
      properties: import("@haptic/core").BackgroundBlurProperties;
    }
  | {
      /**
       * A Scene Layer actor slot's whole render transform state, drawn only (never laid out or picked): its actor
       * transform, the slot whose actor-level transforms it follows (its nearest ancestor with an actor transform or
       * followed boxes; Play's actor roots are flat), its components' transforms (a layout box's with its laid-out
       * `size` in its local units, since it has no visual of its own) and the layout boxes of its parent actor it is
       * placed in (`boxes`, innermost first). Every field absent clears the slot.
       */
      type: "setRenderTransforms";
      slotId: number;
      actor?: import("@haptic/core").RenderTransform2D;
      inheritSlotId?: number;
      /**
       * `wholeActor`: a Post-Processing Panel's, which turns its whole actor (child actors following) about the panel,
       * so the panel's processed picture turns as one.
       */
      components?: Array<{ componentId: string; transform: import("@haptic/core").RenderTransform2D; size?: [number, number]; wholeActor?: true }>;
      boxes?: Array<{
        componentId: string;
        transform: import("@haptic/core").RenderTransform2D;
        /** The parent actor's slot, whose root's laid-out frame the poses are in. */
        slotId: number;
        /** The box's local pose, then each ancestor component's, nearest first, up to the parent actor. */
        poses: import("@haptic/core").Transform[];
        /** The box's laid-out size in its local units. */
        size: [number, number];
      }>;
    }
  | {
      /**
       * A Scene Layer actor slot's place in its layer's 2D paint order (`overlayPaintOrder`), which breaks Z-Order ties:
       * its actor's rank (parents before children, siblings in authored order) and its component ids in their order.
       */
      type: "setOverlayPaintOrder";
      slotId: number;
      rank: number;
      components: string[];
    }
  | {
      /**
       * A Scene Layer actor slot's inherited Opacity (`overlayInheritedOpacity`): per visual component id, what its
       * ancestors multiply its own Opacity by. Sent only when a value changed.
       */
      type: "setOverlayInheritedOpacity";
      slotId: number;
      components: Record<string, number>;
    }
  | {
      type: "tilemapAnimationTime";
      elapsedMs: number;
      /** The snapshot frame the time belongs to, so the renderer shows it with that frame's poses; 0 at a load. */
      frameId: number;
    }
  | {
      type: "animState";
      slotId: number;
      stateId: string;
      normalisedTime: number;
      blendWeights: Record<string, number>;
      clipName?: string;
      clipKind?: "animation" | "sprite";
      clipAssetGuid?: string;
      justFinished?: boolean;
      justLooped?: boolean;
      layers?: Array<{
        stateId: string;
        clipAssetGuid: string;
        clipName: string;
        clipKind: "animation" | "sprite";
        normalisedTime: number;
        weight: number;
        /** A sprite layer mirrored by Flip Frame. */
        flipX?: boolean;
        flipY?: boolean;
        /** The Layered Blend per Bone inputs the layer plays under, outermost first. */
        masks?: import("@haptic/core").AnimLayerMaskRef[];
        /** Under an Apply Additive's Additive input: the clip adds its change from its base pose to the pose beneath. */
        additive?: boolean;
        /** An additive clip's base pose when it is not the rest pose. */
        additiveBase?: import("@haptic/core").AnimAdditiveBase;
        /** A root motion clip's root bone, which render holds in place across the ground. */
        rootMotionBone?: string;
      }>;
      /** The Layered Blend per Bone nodes the layers' `masks` index. */
      layerBlends?: import("@haptic/core").AnimLayerBlend[];
      /** Skeletal control changes, applied in order after the layers blend. */
      boneModifiers?: import("@haptic/core").AnimBoneModifier[];
      /** Animation Tick Mode When Visible: render poses the actor only while a camera (or a shadow) can see it. */
      whenVisible?: boolean;
    }
  /**
   * Compact steady-state animation clock/weight updates for slots whose structural `animState`
   * (state, clips, topology, modifiers) did not change this tick. Packed per slot as:
   * `[slotId, stateNormalisedTime, layerCount, normTime0, weight0, ...]`.
   */
  | {
      type: "animClocks";
      data: Float32Array;
    }
  /**
   * The followed Behaviour Tree's live state: sent when it changes, and once as the follow starts.
   * A debug view like `executionTrace`: it carries no scene state.
   */
  | {
      type: "btState";
      /** The followed Behaviour Tree component. */
      instanceId: string;
      slotId: number;
      status: "success" | "failure" | "running";
      btNodeId: string | null;
      lastResults: Record<string, string>;
      blackboard: Record<string, unknown>;
      stack: Array<{ nodeId: string; childIndex: number; opened: boolean }>;
    }
  /**
   * The live instances of an observed target: the whole list when `reset`, else the changes. An
   * `added` entry replaces any entry with its id. The list is capped; later instances join as earlier ones go.
   */
  | { type: "debugRoster"; target: DebugObserveTarget; reset: boolean; added: DebugInstance[]; removed: string[] }
  /**
   * What the followed instance ran during one tick; sent only when something ran. `steps` lists its visits
   * in order, up to a limit per tick (`stepsTruncated` when visits past it were left out).
   */
  | {
      type: "executionTrace";
      target: DebugObserveTarget;
      instanceId: string;
      tickIndex: number;
      graphs: DebugGraphTrace[];
      steps?: DebugStep[];
      stepsTruncated?: boolean;
    }
  /**
   * The followed instance's declared variables (its Class's and inherited), as display text: all of them
   * when the follow starts, then those whose text changed, at the end of a tick in which any changed. A
   * Class target only. A debug view like `executionTrace`.
   */
  | { type: "debugVariables"; target: DebugObserveTarget; instanceId: string; tickIndex: number; values: Array<[name: string, text: string]> }
  | {
      type: "playSound";
      assetGuid: string;
      volume: number;
      frameId: number;
      emitterActorGuid?: string | null;
      /** The emitter has no place in the world (a Game Instance, a Scene, a Scene Layer): a spatial sound cannot come from it. */
      unplaced?: true;
      /** Play Sound 2D: played with no place and no attenuation, whatever Sound Attenuation the Audio asset has. */
      nonSpatial?: true;
      /** Play Sound Attached: where the sound is on its emitter; at the emitter itself when omitted. */
      emitterOffset?: VoiceOffset;
      /** Where the emitter was as the sound was played: its place until a snapshot has one, and when it is gone before the page heard of it. */
      emitterPlace?: VoiceOffset;
      /** A bone or socket of the emitter's model that the sound follows; `emitterOffset` is then from it. Without that bone, from the emitter. */
      emitterBone?: string;
      /** With a bone, in place of `emitterOffset`: the point of the world where the sound starts, from which it goes with the bone. */
      emitterWorld?: VoiceOffset;
      loop?: boolean;
      voiceId?: string;
      /**
       * The runtime's uniform [0, 1) draws for the weighted clip and the random pitch, from the
       * session seed, so traces record the choice. Omitted draws are random on the host.
       */
      clipRoll?: number;
      pitchRoll?: number;
      /** Play Sound at Location: a fixed world position for a spatial voice, used instead of the emitter's pose. */
      location?: { x: number; y: number; z: number } | null;
      /** The play call's pitch multiplier on the Audio asset's pitch; 1 when omitted. */
      pitch?: number;
    }
  | { type: "stopSound"; voiceId: string }
  | { type: "setVoiceGain"; voiceId: string; volume: number }
  /**
   * Camera shake: the summed offset of the shakes playing on the main Scene's view (`sceneLayerId` null) or a Scene
   * Layer's, in the view's own axes (X right, Y up, Z forward; rotation and Field of View in degrees). Null: unshaken.
   */
  | {
      type: "setCameraShake";
      sceneLayerId: string | null;
      offset: { x: number; y: number; z: number; pitch: number; yaw: number; roll: number; fov: number } | null;
    }
  /** Set Sound Pitch: replaces the voice's play-call pitch multiplier. */
  | { type: "setVoicePitch"; voiceId: string; pitch: number }
  /** Play Sound Attached: the voice is now there on its emitter; null leaves it in the world where it is, its emitter no longer followed. */
  | { type: "setVoiceOffset"; voiceId: string; offset: VoiceOffset | null }
  /** Game pause: hold or release one voice whose owner does not tick while the game is paused. */
  | { type: "setVoicePaused"; voiceId: string; paused: boolean }
  | { type: "setChannelVolume"; channelGuid: string; volume: number }
  /** The session's master volume over the Audio Mixer's; null returns to the Audio Mixer's own. */
  | { type: "setGlobalVolume"; volume: number | null }
  | {
      type: "assignParticle";
      slotId: number;
      actorGuid: string;
      componentId: string;
      particleSystemGuid: string | null;
      play?: boolean;
      sortingLayer?: string;
      orderInLayer?: number;
      /** What a Play does while a run is still on screen; omitted means overlap. */
      retrigger?: import("@haptic/core").ParticleRetrigger;
      /** The worker's Play generation, echoed by `particlePlaybackEnded`; previews omit it (0). */
      generation?: number;
      /** The component is hidden (`setParticleHidden`). */
      hidden?: boolean;
      /**
       * The component's current parameter values by name (its overrides merged with runtime
       * sets), so a reassignment or respawn starts with them.
       */
      parameters?: Record<string, number[]>;
    }
  | {
      type: "setParticlePlaying";
      actorGuid: string;
      componentId?: string;
      playing: boolean;
      /** Restart Particles: cut whatever is on screen and play from the start, whatever the component's Retrigger. */
      restart?: boolean;
      /** The worker's Play generation, echoed by `particlePlaybackEnded`. */
      generation?: number;
    }
  /** Set Visibility on a ParticleComponent: a hidden one draws and emits nothing, as one of a hidden actor. */
  | { type: "setParticleHidden"; slotId: number; actorGuid: string; componentId: string; hidden: boolean }
  /**
   * Emit Particle Burst: `count` extra particles from a playing component (every ParticleComponent
   * of the actor without `componentId`), from every slot or only the System's emitter at `slot`.
   */
  | {
      type: "emitParticleBurst";
      actorGuid: string;
      componentId?: string;
      count: number;
      /** Index in the Particle System's emitter list; omitted or -1 for every slot. */
      slot?: number;
    }
  /**
   * Set Particle Parameter: one parameter of a ParticleComponent (every one of the actor without
   * `componentId`). `value` null drops the component's value, so the System or emitter default applies.
   */
  | {
      type: "setParticleParameter";
      actorGuid: string;
      componentId?: string;
      name: string;
      value: number[] | null;
    }
  /**
   * Set Global <Type> Parameter: the session's value of one Global Parameter Collection
   * parameter, sized to its type. Every Material and Particle Graph that reads it follows;
   * `value` null drops the session's value, so the collection's default applies.
   */
  | { type: "setGlobalParameter"; collectionGuid: string; parameterId: string; value: number[] | null }
  | { type: "sessionPaused"; paused: boolean; cause?: SessionPauseCause }
  /**
   * The session's simulation time dilation (`slomo`): render-side simulation that runs on its own
   * clock (particles) runs at this rate. Sent at session start and when it changes.
   */
  | { type: "setSimulationTimeScale"; scale: number }
  | { type: "setScalability"; transaction: ScalabilityTransaction }
  | { type: "setLightsDebug"; enabled: boolean }
  /** Debug: the occlusion overlay (`showocclusion`) and frozen occlusion (`freezeocclusion`); an absent field stays as it is. */
  | { type: "setOcclusionDebug"; show?: boolean; freeze?: boolean }
  /** Debug: the Play view's post-processing as a whole (the `postprocessing` console command). */
  | { type: "setPostProcessingDebug"; enabled: boolean }
  /** Debug: whether every-frame Render Target Captures draw (the `rendertargets` console command). */
  | { type: "setRenderTargetCapturesDebug"; enabled: boolean }
  /** Debug: switch one part of water off or back on (the `waterdebug` console command). */
  | { type: "setWaterDebug"; part: WaterDebugPart; enabled: boolean }
  /** Debug: switch one share of the world's main colour pass off or back on (the `worlddebug` console command). */
  | { type: "setWorldDebug"; part: WorldDebugPart; enabled: boolean }
  /** Debug: switch one of the frame's GPU savings off or back on (the `gpudebug` console command). */
  | { type: "setGpuDebug"; part: GpuDebugPart; enabled: boolean }
  /** Debug: switch one part of shadow drawing off or back on (the `shadowdebug` console command). */
  | { type: "setShadowDebug"; part: ShadowDebugPart; enabled: boolean }
  /** Debug: discard multisampled samples after a frame's last resolve of them (the default), or keep them (the `discardsamples` console command). */
  | { type: "setDiscardSamplesDebug"; enabled: boolean }
  /** Debug: keep the Play view's frames that repeat the last one from the GPU, or submit every one (the `holdframes` console command). */
  | { type: "setHoldFramesDebug"; enabled: boolean }
  /** Debug: start or stop the page's allocation account (the `allocations` console command); the worker runs its own. */
  | { type: "setAllocationAccountDebug"; enabled: boolean }
  /** Debug: the worker's allocation account since its last report, as text for the session's log. */
  | { type: "allocationReport"; text: string }
  /** Debug: start or stop counting the page's garbage collections (the `collections` console command); the worker counts its own. */
  | { type: "setCollectionCountDebug"; enabled: boolean }
  /** Debug: lead the browser to a full collection of the page's heap that frees something (`collections nudge`). */
  | { type: "nudgeCollectionsDebug" }
  /** Debug: the worker's garbage collections since its count started, sent when the count starts and after each. */
  | { type: "collectionCount"; counts: { all: number; full: number; fullAtMs: number[] } }
  /** Debug: composite Play's Scene Layers, or hide them all so the backbuffer is the world's size (the `scenelayers` console command). */
  | { type: "setSceneLayersDebug"; enabled: boolean }
  /**
   * Debug: where the Play view's effect chain ends its upscale (the `fsrdebug` console command): at the output (the
   * device's resolution under Scene Layers), or at the view's own size with one copy filling the output.
   */
  | { type: "setFsrDebug"; output: "device" | "view" }
  /** Debug: whether a Scene Layer drawn over the world clears depth and stencil before it draws (the `layerdebug` console command). */
  | { type: "setLayerDebug"; part: "clears" | "skipclears" | "mixtextures"; enabled: boolean }
  /** Debug: rebuild the view's frame graph, reallocate its shadow maps, or render nothing for 3 s (the `renderreset` console command). */
  | { type: "resetRenderingDebug"; what: "graph" | "shadows" | "idle" }
  /** Debug: start (restart) or stop measuring GPU-busy time per Engine frame (the `gpubusy` console command). */
  | { type: "setGpuBusyProbeDebug"; enabled: boolean }
  /**
   * Debug: the Feature Test Check's GPU probes (the `gpuprobe` console command): start (restart) the passive window
   * (GL call signature, shadow map counters, `requestAnimationFrame` rate), stop it, run the serialised frames with
   * stage fences and the synthetic load, time each stage and pass on the GPU with timer queries over a few frames, or
   * fence a burst of frames submitted without waiting for their unquantised period.
   */
  | { type: "setGpuProbeDebug"; action: "on" | "off" | "serial" | "timers" | "burst" }
  /** Debug: when the playing view's Engine runs its frames; null: as Play does by itself (the `framephase` console command). */
  | { type: "setFramePhaseDebug"; phase: FramePhase | null }
  /** Debug: how the playing view waits for its next frame under a frame cap; null: as Play does by itself (the `framepacing` console command). */
  | { type: "setFramePacingDebug"; pacing: FramePacing | null }
  /** Debug: units of a fixed GPU load drawn in every rendered frame, 0 for none (the `gpuload` console command). */
  | { type: "setGpuLoadDebug"; units: number }
  /** Debug: how many rendered frames the Engine may queue on the GPU (the `framesinflight` console command; default 2). */
  | { type: "setFramesInFlightDebug"; mode: "off" | 2 | 3 }
  /** Debug: store whether the next project Engine keeps its drawing buffer (the `preservebuffer` console command). */
  | { type: "setPreserveDrawingBufferDebug"; enabled: boolean }
  | { type: "setFreeCam"; enabled: boolean }
  | { type: "setShowFps"; enabled: boolean }
  | { type: "setStat"; name: string; enabled: boolean }
  | { type: "setWireframe"; enabled: boolean }
  | { type: "setShowBounds"; enabled: boolean }
  | { type: "setShowCollision"; enabled: boolean }
  /** `navmesh` is the baked navmesh of the Scene in play, or null when it has none. */
  | { type: "setShowNav"; enabled: boolean; navmesh: Uint8Array | null }
  /** Every live Dynamic NavMesh Blocker where it is now, sent while Show Nav is on. */
  | { type: "debugNavBlockers"; blockers: readonly DebugNavBlocker[] }
  | { type: "setShowPathfinding"; enabled: boolean }
  | { type: "setShowNavAgent"; enabled: boolean }
  /** `plane` is the one the loaded navmesh was baked on. */
  | { type: "debugNavigation"; agents: readonly DebugNavAgent[]; plane: "xz" | "xy" }
  | { type: "setBehaviourTreeDebug"; enabled: boolean }
  | { type: "behaviourTreeSnapshot"; trees: readonly DebugBehaviourTree[] }
  | { type: "setShowAudioDebug"; enabled: boolean }
  | {
      type: "debugColliders";
      colliders: readonly DebugColliderPrimitive[];
      /** The Scene Layer instance whose own world (and overlay scene) these colliders belong to; absent for the main world. */
      layerId?: string;
    }
  | {
      type: "sceneLayerCreate";
      layerId: string;
      assetGuid: string;
      zOrder: number;
      ownerSceneGuid: string | null;
      /** The asset's canvas design and its rectangle in layer units (for Desired, the Fullscreen stand-in until measured). */
      canvas: {
        design: import("@haptic/core").SceneLayerCanvasDesign;
        rect: { width: number; height: number; center: [number, number] };
      };
      /** The instance's Layer Camera pose at creation (the asset's Camera Location); absent is the default pose. */
      camera?: LayerCameraState;
      /** A Layer Component's hosted layer: how and where the renderer shows it, instead of over the world as a HUD layer. */
      host?: import("@haptic/core").LayerComponentHost;
    }
  /** A hosted layer's Layer Component changed what or where it shows (a property, visibility or the owner's slot). */
  | { type: "sceneLayerHost"; layerId: string; host: import("@haptic/core").LayerComponentHost }
  /** Request Redraw: a World Layer Component's canvas draws again on the next frame, Manual Redraw or not. */
  | { type: "layerComponentRedraw"; layerId: string }
  | { type: "sceneLayerRemove"; layerId: string }
  | { type: "sceneLayerClear" }
  /**
   * Layer elements that were laid out since the last one of these, each in place of the one of its actor and component
   * (`overlayLayoutKey`), and the keys of those that are gone. The first of a layer holds them all.
   */
  | {
      type: "sceneLayerLayout";
      layerId: string;
      entries: Array<import("@haptic/core").OverlayLayoutEntry & {
        slotId: number;
        transform?: import("@haptic/core").SerializedTransform;
        /** A scrolling box's place in the layer's layout order, whatever came in between: its top-level actor's, then its own under it. */
        scrollOrder?: readonly [tree: number, place: number];
      }>;
      removed?: string[];
    }
  /**
   * The Scene Layer post-processing every layer shares: sent before the session's first `sceneLayerCreate` (the
   * Project Setting's passes) and after Register or Unregister Scene Layer Post-Processing.
   */
  | { type: "sceneLayerPostProcess"; postProcessStack: ScenePostProcessEntry[] }
  /**
   * A Scene Layer instance's Post-Processing Panels with a Material, enabled, inner panels before the panels holding
   * them: each one's actor slot, component, Material, parameter values (the authored instance overrides and script
   * writes so far), the slots whose actors draw into it (its own actor and the descendants no nearer panel holds) and
   * the nearest panel holding it. Sent when the list changes; empty when the layer has none left.
   */
  | { type: "sceneLayerPostProcessPanels"; layerId: string; panels: SceneLayerPostProcessPanelPayload[] }
  /** The current Scene's post-process passes after Register or Unregister Scene Post-Processing. */
  | { type: "scenePostProcess"; postProcessStack: ScenePostProcessEntry[] }
  /** A Scene Layer instance's camera moved, turned or zoomed (scripts only; `sceneLayerCreate` carries its start pose). */
  | { type: "sceneLayerCamera"; layerId: string; camera: LayerCameraState }
  /** A Scene Layer instance's Z-Order changed (Set Scene Layer Z-Order; `sceneLayerCreate` carries its first one). */
  | { type: "sceneLayerZOrder"; layerId: string; zOrder: number }
  /**
   * The main Scene's Layer Camera: its pose and its Layer Camera Width ×
   * Height. Sent when each main Scene starts (on its Layer Camera Location)
   * and whenever a script moves, turns or zooms it. `poseTimeMs` is the pose time of the tick that moved it
   * (`SnapshotHeader.poseTimeMs`), so the renderer moves it between ticks with the actors it frames; 0 (a Scene
   * start, a write outside a tick) shows it at once.
   */
  | { type: "sceneCamera"; camera: LayerCameraState; bounds: { width: number; height: number }; poseTimeMs: number };

export type BridgeHostMessage =
  | { channel: "control"; payload: ControlMessage }
  /**
   * One game frame, sent once per presented frame by the host's frame driver (`frame-signal.ts`) to a worker loaded
   * with `frameSource: "host"`. `frameTimeMs` is the epoch time the frame stands for (`SnapshotHeader.poseTimeMs`),
   * `deltaSeconds` the smoothed real time since the previous signal, and `input` the encoded input events captured
   * since then (transferred; null when there were none). The worker runs one `RuntimeDriver.frame` and answers
   * `frameDone` with the same serial, whatever it ran.
   */
  | { channel: "frame"; serial: number; frameTimeMs: number; deltaSeconds: number; input: ArrayBuffer | null }
  | { channel: "snapshotLayoutAck"; generation: number }
  /** The memory of a layout said to be shared arrived as a copy (`isSharedSnapshot`): the host installed nothing, and the worker announces the layout again and transfers its poses. */
  | { channel: "snapshotLayoutRefused"; generation: number }
  /** Hands a consumed transferable snapshot buffer back for reuse (no per-frame alloc). */
  | { channel: "recycleSnapshot"; payload: ArrayBuffer };

export type BridgeWorkerMessage =
  | { channel: "command"; payload: CommandMessage }
  /** Plain commands emitted since the worker's last post, in emission order; hosts dispatch each as a lone `command`. */
  | { channel: "commands"; payload: CommandMessage[] }
  | { channel: "snapshot"; payload: ArrayBuffer; generation: number }
  /**
   * Wake-up when a shared-memory snapshot is published outside a frame (while paused, a Step, before held markers).
   * `frameId` is the runtime's frame id then: the host may now read shared poses up to it, as after `frameDone`.
   */
  | { channel: "snapshotNotify"; generation: number; frameId: number }
  /**
   * The answer to a `frame` signal, posted after every command and pose that frame produced, also when it ran no
   * logic (paused, loading, a Save Game boundary) or threw. `frameId` is the runtime's frame id after it: a host
   * reading shared-memory poses accepts none newer, so a pose never shows before its frame's commands.
   */
  | { channel: "frameDone"; serial: number; frameId: number }
  /** Posted once when the worker's module has evaluated: a host that never receives it reports the worker as not started. */
  | { channel: "ready" };
