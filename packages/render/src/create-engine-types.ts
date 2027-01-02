import type { EngineGpuTimingObservation, EngineGpuTimingSample } from "./engine-gpu-timing";
import type { RuntimeMaterialPreparationRequest, RuntimeMaterialCommitCommand } from "./runtime-material-edit";
import type { RuntimeTransformTools, RuntimeTransformToolsOptions } from "./runtime-transform-tools";
import type { RenderFrameReport } from "./render-frame-report";
import type { AudioLibrary, AudioSelectionLibrary } from "./audio-service";
import type { ParticleLibrary } from "./particle-service";
import type { AudioPlaybackBackend } from "./audio-playback-backend";
import type { RagdollCaptureResult } from "./ragdoll-pose";
import type { RenderSettings, ScalabilityAcknowledgement } from "@haptic/core";
import type { SceneOutlineSelection } from "./scene-outline-host";
import type { SceneLayerLoadIdentity, SceneLoadCount } from "./scene-load-readiness";
import type { SceneStreamIdentity } from "./scene-streaming-readiness";
import type { SceneSourceAssets } from "./scene-source-assets";
import type { NativePreparationPriority } from "./native-preparation";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderDiagnostics } from "./render-diagnostics";
import type { PresentedImageSample } from "./presented-image";
import type { WebGlCallTotals } from "./webgl-call-timer";
import type { RenderPerformanceSample } from "./render-performance";
import type { Scene } from "@babylonjs/core/scene";
import type { GameFrameSource } from "@haptic/bridge";
import type {
  AudioProjectSettings,
  OverlayLayoutCanvas,
  OverlayLayoutOptions,
  SerializedScene,
  ViewportMode,
} from "@haptic/core";
import type {
  SpriteAnimationPayload,
  SpritePayload,
  TilemapPayload,
  TilesetPayload,
} from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import type {
  MaterialDocument,
  MaterialFunctionDocument,
} from "@haptic/shader-graph";
import type { EditorCameraController } from "./editor-camera";
import type { ViewFrameSource } from "./view-frames";
import type { ViewportZoomDrive } from "./viewport-zoom-drive";
import type { EditorCameraBounds2D, EditorGrid } from "./editor-grid";
import type { EditorSceneSync } from "./editor-scene-sync";
import type { EditorDropTransform } from "./editor-drop";
import type { SurfacePlacement, SurfaceRest } from "./editor-surface-placement";
import type { ViewportShadingMode } from "./viewport-shading-mode";
import type { GizmoHost } from "./gizmo-host";
import type { ComponentShapeEdit } from "./shape-handles";
import type { EditorColorScheme } from "./editor-clear-color";
import type { RenderScheduler } from "./render-scheduler";
import type { CommandSourceLoader } from "./command-source-preparation";
import type { TextureResources } from "./resource-cache";
import type { HardwareScalingController } from "./hardware-scaling";
import type { NavDebugBlockerPose } from "./nav-debug-overlay";
import type { MeshAssetContext } from "./mesh-assets";
import type { FontAssetEntry } from "./font-registry";
import type { SceneLayerControlEvent } from "./ui-controls2d-input";
import type {
  PostProcessStackDiagnostic,
  PostProcessStackInput,
} from "./post-process-material";

export interface EditorSceneLoadOptions {
  signal: AbortSignal;
  assets?: MeshAssetContext;
  materialDocuments?: ReadonlyMap<string, MaterialDocument>;
  materialFunctions?: ReadonlyMap<string, MaterialFunctionDocument>;
  /** Project asset guid of the loaded Scene document. */
  sceneAssetGuid?: string;
  onProgress?: (progress: number) => void;
  /** Cooperative slice time budget in ms for chunked realization (defaults to 8 ms). */
  budgetMs?: number;
}

export interface EngineHandle {
  engine: AbstractEngine;
  scene: Scene;
  scheduler: RenderScheduler;
  resourceCache: TextureResources;
  scaling: HardwareScalingController;
  dispose: () => void;
  /**
   * Confirmed native release of every retired owner (native stack generations,
   * world renderer, layer compositor). Resolves after `dispose()` once actual
   * release is confirmed; rejects when release never confirmed and the shared
   * owners are quarantined.
   */
  whenReleased: () => Promise<void>;
  /**
   * Hand this view's textures over to the Engine's next world view: once `dispose()` has released them, the
   * ResourceCache holds what the view leased instead of flushing it. The next world view keeps what its texture
   * sources name and flushes the rest before it allocates, then flushes what it left unleased at its first presented
   * frame (`ResourceCache.claimHandover`). For a transition that loads another world view at once (Play starting or
   * stopping); a view on its own Engine hands nothing over.
   */
  handOverTextures: () => void;
  /**
   * Keep what this view leases at `dispose()` uploaded for the Engine's next Play past the handover's claim window
   * (`ResourceCache.retainForNextPlay`, bounded): for a stopping Play whose editor world stayed loaded, so the next Play
   * finds its own textures (those the editor does not sample) on the GPU still.
   */
  retainTexturesForNextPlay?: () => void;
  resize: () => void;
  /**
   * Locks Play's framebuffer at `width` x `height`. `nativeLayerScale` (Native Resolution Scene Layers,
   * `nativeSceneLayerScale`) makes the backbuffer that many device pixels per locked pixel while Scene Layers draw:
   * the world keeps the locked size, enlarged nearest-neighbour. 1 (the default) keeps the backbuffer the locked size.
   * `worldScale` (`lockedWorldScale`, 1 by default) draws the world alone at that share of the locked size, times the
   * Resolution Scale: everything measured in the locked size's pixels stays.
   */
  setSize: (width: number, height: number, nativeLayerScale?: number, worldScale?: number) => void;
  loadScene: (
    sceneData: SerializedScene,
    options?: { sceneAssetGuid?: string },
  ) => void;
  /** Blocking editor realization; callers keep the view obstructed until readiness. */
  loadSceneAsync: (sceneData: SerializedScene, options: EditorSceneLoadOptions) => Promise<void>;
  /** Push a worker snapshot and invalidate the viewport. */
  pushSnapshot: (buffer: Float32Array) => void;
  /**
   * The worker published a shared-memory snapshot outside a frame (a paused Step, a realized barrier): poses up to
   * frame `frameId` may now be read, and the pair is polled at once.
   */
  notifySharedSnapshot?: (frameId: number) => void;
  /** The worker answered a frame (`frameDone`): shared-memory poses up to frame `frameId` may now be read. */
  releaseSnapshotFrame: (frameId: number) => void;
  /**
   * Play: drive `source` from this view's game-frame cadence (the frame cap on the frame clock, apart from draw
   * admission): each tick calls `beforeSample`, samples the snapshot, then `afterSample`, before the frame draws. A
   * paired frame shows the newest pose as it is. Null detaches it.
   */
  attachGameFrames: (source: GameFrameSource | null) => void;
  /** Apply a structural command (spawn/assignMesh) from the game worker. */
  applyCommand: (command: CommandMessage) => void;
  prepareRuntimeMaterialEdit: (request: RuntimeMaterialPreparationRequest) => Promise<void>;
  commitRuntimeMaterialEdit: (command: RuntimeMaterialCommitCommand) => { success: boolean; reason?: string };
  releaseRuntimeMaterialPreparation: (editToken: string) => void;
  /** Keep-only: drain accepted render owners after the correlated runtime command fence. */
  quiesceAuthoringRevision: (commandRevision: number, signal: AbortSignal) => Promise<{ commandRevision: number }>;
  /** Cold authored assignment sources prepare before replacing a live visual. */
  setCommandSourceLoader?: (loader: CommandSourceLoader | null) => void;
  setPaused: (paused: boolean) => void;
  /** Freeze render-owned game time independently of presentation/input pause reasons. */
  setGameTimePaused: (paused: boolean) => void;
  /** SceneLayer input gate, independent of Simulation Edit and pause ownership. */
  setGameInputEnabled: (enabled: boolean) => void;
  /**
   * True while a SceneLayer joystick, 2D control or active scroll drag owns
   * the pointer, so game input capture must not report it. Settled by the
   * engine's own canvas listeners, which run before a later-attached capture.
   */
  ownsGamePointer: (pointerId: number) => boolean;
  /** True while the view has the mouse locked or has asked for it, so a mouse that loses its capture is not lost. */
  locksMouse: () => boolean;
  /**
   * Send the current Scene Layer and canvas size through `onSceneLayerResize`
   * again. Hosts call it once their runtime exists: the report `createEngine`
   * makes comes before there is a runtime to receive it.
   */
  publishSceneLayerSize: () => void;
  /** Use the existing debug camera while preserving the possessed game camera/listener. */
  setSimulationEditMode: (enabled: boolean) => void;
  /** Request one supported render-only frame; unsupported owners retain the last image. */
  requestPausedRedraw: () => { accepted: boolean; reason?: string };
  /** Streaming owns a separate pause, so releasing it cannot resume manual Pause. */
  setSceneStreamingPaused: (paused: boolean) => void;
  /** Enable or disable this canvas's `registerView` client (overlay Play). */
  setRegisterViewEnabled: (enabled: boolean) => void;
  /**
   * Free the world view's prepared graph and its render targets while nothing draws it (an editor view under overlay
   * Play); its next drawn frame prepares them again. A view still preparing keeps them.
   */
  releaseViewResources: () => void;
  /** Live Babylon mesh/texture counts for Play leak assertions. */
  liveObjectCounts: () => { meshes: number; textures: number };
  /** Last rendered frame's Babylon draw-call count (`_drawCalls.current`). */
  drawCalls: () => number;
  renderDiagnostics: () => RenderDiagnostics;
  /** Whether `lightsdebug` is on, so hosts read `renderDiagnostics().shadowLights` only while it is. */
  lightsDebugEnabled: () => boolean;
  /**
   * While `showocclusion` is on, the world view's occlusion buffer for `drawOcclusionOverlay` (`sceneOcclusionBuffer`;
   * null while it does not cull); null while the overlay is off.
   */
  occlusionOverlay: () => { buffer: { width: number; height: number; depth: Float32Array } | null } | null;
  /** Explicit CPU timing only; host controls finite capture, session mode and result retention. */
  observePerformance: (onFrame: (sample: RenderPerformanceSample) => void) => () => void;
  /** Explicit unpaired engine-wide GPU queries; an Engine without them explains why. */
  observeGpuTiming: (onSample: (sample: EngineGpuTimingSample) => void, onError?: (error: unknown) => void) => EngineGpuTimingObservation;
  /**
   * The next presented frame (not a loading or held one) as the player sees it, downsampled (`presented-image.ts`): the
   * Engine canvas while this view presents directly, else the view canvas. Null after a context loss or disposal, and
   * where the canvas cannot be read.
   */
  samplePresentedImage: () => Promise<PresentedImageSample | null>;
  /** The next presented frame as the player sees it, as a JPEG (`presentedPicture`); null as `samplePresentedImage`. */
  presentedPicture: () => Promise<Blob | null>;
  /**
   * A Check's measurement (`webgl-draw-stub.ts`): turns the Engine's draws, clears and uniform uploads into no-ops
   * (`true`) or back, so a frame's CPU time without them can be read beside its normal one; whether it did. False
   * after a context loss or disposal, which end it.
   */
  stubWebGlDraws: (on: boolean) => boolean;
  /**
   * A Check's measurement (`webgl-call-timer.ts`): times every call on the Engine's context by what it does (`true`) or
   * stops and puts the context back (`false`); whether it did. False while the draws are stubbed, after a context loss
   * or disposal, which end it.
   */
  timeWebGlCalls: (on: boolean) => boolean;
  /** The timed calls' totals since the timing started (`WebGlCallTotals`); null while not timed. */
  webGlCallTotals: () => WebGlCallTotals | null;
  /**
   * Test builds: points in pick space over the Scene Layers' interactive controls (`SceneLayerCompositor.hitTargets`),
   * and what the overlay pick finds at each (layer, actor, component or control part, Hit Test), as a pointer would.
   */
  sceneLayerHitTargets: () => Array<{ layerId: string; mesh: string; x: number; y: number }>;
  sceneLayerPickHits: (points: ReadonlyArray<{ x: number; y: number }>) => string[][];
  /** Explicit next coherent game presentation; rejects concurrent profiling. */
  captureFrame: () => Promise<RenderFrameReport>;
  cancelFrameCapture: (reason?: string) => void;
  /** Existing gizmos/selection overlay adapted to exact runtime identities. */
  attachRuntimeTransformTools: (options: RuntimeTransformToolsOptions) => RuntimeTransformTools;
  scalabilityStatus: () => ScalabilityAcknowledgement | undefined;
  /** Accounted GPU vertex+index bytes of this Scene's geometries and GLB cache; walks them all. */
  accountedGeometryBytes: () => number;
  /** Editor camera, gizmos, grid, outline and scene sync; null in Play views. */
  editor: EditorTools | null;
  /** Latest snapshot actor positions (Play), for e2e collision / motion. */
  lastActorPositions: () => PlayActorPosition[];
  /** Snapshot-driven Babylon visuals for Play/Preview parity assertions. */
  playVisualStates: () => Array<{
    slotId: number;
    name: string;
    visible: boolean;
    position: [number, number, number];
    worldMatrixPosition: [number, number, number];
    materialName: string | null;
  }>;
  /** Material names on Play meshes and GLB descendants (Preview e2e). */
  playMeshMaterialNames: () => string[];
  /** Laid-out width in pixels and CSS stack of each Play 2D Text mesh (cold-load font e2e). */
  playText2DLayouts: () => Array<{ slotId: number; name: string; renderer: string; fontStack: string; width: number }>;
  /** Compiled effect defines per Play mesh (e2e shader-state readout). */
  playMeshMaterialDefines: () => Array<{
    mesh: string;
    material: string | null;
    defines: string;
  }>;
  /** Sprite/tilemap textures and GLB bytes for editor + Play mesh builders. */
  setMeshAssets: (assets: MeshAssetContext) => void;
  /**
   * Editor viewports: show an open Tilemap document's working content as it is
   * edited (`null` stops), rebuilding only the changed chunk meshes of the
   * actors that draw it; `revision` is the content's payload revision, so the
   * next `setMeshAssets` of the same content changes nothing. Play does not use it.
   */
  setLiveTilemap: (guid: string, content: unknown | null, revision?: string) => void;
  /**
   * Swap the stored encoding (PNG to KTX2) of Textures already installed with
   * `setMeshAssets`, when their pixels, sampler and settings are unchanged.
   * Editor meshes and Materials stay alive; a guid whose installed bytes are
   * already identical is left as it is, and a guid never installed is ignored.
   * Returns the guids whose installed bytes match the given bytes afterwards:
   * the replaced ones and the already-identical ones. A guid that is not
   * returned still needs `setMeshAssets`, or a retry once it is installed.
   * Content edits go through `setMeshAssets`.
   */
  replaceTextureBytes: (textureBytes: ReadonlyMap<string, Uint8Array | Blob>) => string[];
  /** Retain prepared source maps until the consuming runtime instance is retired. */
  /**
   * `prepare` loads the sources' textures, Materials and models before resolving; `warm` (a latent spawn's preload:
   * Spawn Actor, a Class load) then also compiles them against the current lighting (`warmSpawnables`). A scene's
   * sources leave `warm` off: its load compiles once its lighting is final.
   */
  acquireSceneSources: (sources: SceneSourceAssets, options?: { prepare?: boolean; warm?: boolean; signal?: AbortSignal; priority?: NativePreparationPriority; /** With `prepare`, the share of the sources prepared so far, 0 to 1. */ onProgress?: (progress: number) => void }) => Promise<() => void>;
  /** Play's last load-time warm-up of what it may spawn (`warmSpawnables`): what it compiled for, and how long it took. */
  spawnableWarmStats: () => { materials: number; models: number; ms: number } | null;
  /** Release startup source ownership after its actors have retired. */
  releaseInitialSources: () => void;
  /** The project's rendering settings with this device's Scalability (`resolveRenderSettings`); Scene overrides stay independent. */
  setRenderSettings: (settings: RenderSettings) => void;
  /**
   * An editor view's camera previews and frustum guides frame orthographic cameras pixel-matched over the design
   * resolution (`setScenePixelMatchedLens`), or with null at their Orthographic Size. Play frames its own from its
   * options and output.
   */
  setPixelMatchedCameras: (lens: { design: { width: number; height: number }; pixelsPerUnit: number } | null) => void;
  /** Register FontFace source bytes before Bitmap 2D Text paints. */
  registerFonts: (entries: readonly FontAssetEntry[]) => Promise<void>;
  /** Play/editor environment (clear, fog, IBL) without rebuilding actor meshes. */
  applySceneEnvironment: (sceneData: SerializedScene) => void;
  /** Overlay Play SceneLayer scenes, back to front, with their layer ids. Test seam: production code does not call it. */
  sceneLayerScenes: () => Array<{
    layerId: string;
    scene: Scene;
    zOrder: number;
  }>;
  /**
   * Every Scene this view owns that is still alive: the world Scene and everything the SceneLayer
   * compositor built (layer Scenes and their output-blit Scenes, retired generations still releasing).
   */
  ownedScenes: () => Scene[];
  /** Authored camera post-process passes currently attached. */
  postProcessPassCount: () => number;
  /** Prepared FrameGraph task names in record order, or [] before preparation. */
  renderTaskNames: () => string[];
  /** Rendering state of every Render Target capture output (`RenderTargetCaptures.diagnostics`). Test seam. */
  renderTargetCaptureDiagnostics: () => import("./render-target-capture").RenderTargetCaptureDiagnostics[];
  /** Unique Material guids currently assigned to Play meshes. */
  assignedMaterialGuids: () => string[];
  /** Local Engine Settings gate. Does not mutate the scene document. */
  setPostProcessingEnabled: (enabled: boolean) => void;
  /** Explicit local quality preferences; runtime commands take precedence. */
  setLocalQualityOverrides: (overrides: import("@haptic/core").QualityOverrides) => void;
  /** Live Engine Settings decoded-PCM LRU (Play only). */
  setAudioBudget: (bytes: number, enabled: boolean) => void;
  /** Live Engine Settings max concurrent voices (Play only). */
  setMaxVoices: (maxVoices: number) => void;
  /** Test seam: replace the post-process stack directly. Production replaces it through the `scenePostProcess` command and scene loads. */
  setPostProcessStack: (stack: readonly PostProcessStackInput[]) => void;
  setMaterialDocuments: (
    documents: ReadonlyMap<string, MaterialDocument>,
    functions?: ReadonlyMap<string, MaterialFunctionDocument>,
  ) => void;
  /**
   * Coalesce `setMaterialDocuments`, `setMeshAssets`, and `loadScene` called inside `run`
   * into a single `EditorSceneSync.apply` pass for incremental editor updates.
   */
  batchEditorApply?: (run: () => void) => void;
  /** Material asset guids whose editor tab is open — those stay unfrozen. */
  setEditingMaterialGuids: (guids: ReadonlySet<string>) => void;
  /** Compile shaders before the first editor draw (scene-load warm). */
  /** `onProgress` counts the warm-up's units (a Material variant for one mesh) as they compile. */
  prewarmSceneMaterials: (owner?: SceneLayerLoadIdentity, onProgress?: (count: SceneLoadCount) => void) => Promise<void>;
  /** The name of the actor in a render slot, for errors that call its meshes by the slot (`actor-12|<component id>`). */
  actorName: (slotId: number) => string | undefined;
  /** Present one loading frame without resuming normal paused/obstructed drawing. */
  presentFirstFrame: (owner?: SceneLayerLoadIdentity) => Promise<void>;
  /**
   * Settles once a frame that shows this load's world was presented: in Play that is after `presentFirstFrame`, whose
   * frame keeps the world covered until its game has begun. Settles as well, and never rejects, when a newer load
   * replaces this one, the load fails or the view closes, and at once for a load that is not the view's current one or a
   * view that is not Play's.
   */
  whenWorldShown: (sceneLoadId: number) => Promise<void>;
  /** Unlock AudioV2 after a user gesture and drain the pre-unlock queue. */
  unlockAudio: () => Promise<void>;
  /** Another Scene became active: the last one's reverb goes. The game stops the sounds that end with it. */
  startAudioScene: () => void;
  /** Replace the active scene's baked audio field; null restores dry acoustics. */
  setAudioReverbField: (bytes: Uint8Array | null) => void;
  /** Dispose live particle systems (scene change / Play stop). GPU stop still draws leftovers. */
  resetParticleSession: () => void;
  /** Debug free camera is the Play active camera. */
  isFreeCamEnabled: () => boolean;
  /** Fly the Play free camera; no-op while it is off. */
  steerPlayFreeCam: (forward: number, right: number) => void;
  /** Resolves when editor or Play GLB instantiations from the last apply have finished. */
  whenEditorModelsReady: (owner?: SceneLayerLoadIdentity, onProgress?: (count: SceneLoadCount) => void) => Promise<void>;
  /** Resolves when library NodeMaterials can sample authored textures (or timeout). */
  whenMaterialTexturesReady: (owner?: SceneLayerLoadIdentity, onProgress?: (count: SceneLoadCount) => void) => Promise<void>;
  /** Additive runtime readiness, restricted to the streamed instance's actor slots. */
  prepareSceneStream: (slotIds: readonly number[], signal: AbortSignal, onProgress?: (progress: number) => void, owner?: SceneStreamIdentity) => Promise<void>;
  /** Snapshot/editor GLB loads currently tracked (including settled promises). */
  modelLoadCount: () => number;
}

export interface CreateEngineOptions {
  /** Existing app-lifetime engine; when set, this canvas is registerView'd. */
  sharedEngine?: AbstractEngine;
  /**
   * How a `sharedEngine` canvas is presented.
   * `registerView` (default) is the Play overlay blit of the engine framebuffer.
   * `rtt` renders this Scene into an RTT and 2D-blits the canvas — Prefab
   * Preview must use this so it does not steal Scene/Play's default framebuffer.
   */
  present?: "registerView" | "rtt";
  /** When true, use Play scene performance settings. */
  playMode?: boolean;
  /**
   * Editor Play: Escape belongs to the host, which stops Play. SceneLayer UI still takes it while it
   * has something open to close (an expanded Dropdown); otherwise it passes the canvas untouched.
   * The exported player leaves this off, so its focused controls keep Escape.
   */
  hostOwnsEscape?: boolean;
  /**
   * A Play view decodes Draco meshes and transcodes KTX2 on the main thread by default: the packed player and the
   * Preview Build iframe cannot load the decoders' wasm from a blob Worker. A Play view in a page whose workers load
   * them (the editor's) passes true to keep decoding off the main thread.
   */
  workerDecoders?: boolean;
  /**
   * The world view started (true) or stopped (false) holding its last image
   * while effects the driver still compiles are needed, for
   * `COMPILE_HOLD_PAUSE_DELAY_MS`; the release is immediate. Play hosts pause the game runtime's time for the hold (pause
   * reason `rendering`, which leaves input alone), as for a blocking load; this
   * Engine already pauses its own game time, audio and particles. Disposing the
   * Engine ends a hold.
   */
  onCompileHold?: (held: boolean) => void;
  /** Attach the editor camera, gizmos, grid, selection and scene sync. */
  editor?: boolean;
  /** Document viewport identity for scoped editor commands. */
  editorViewportId?: string;
  /** Session-only studio lights for isolated editor asset previews. */
  previewLighting?: boolean;
  viewportMode?: ViewportMode;
  /**
   * Actor id under an explicit tap, or null when the tap missed. Reported after the pick reads back; `at` is when the
   * tap was released (`performance.now()` clock), for double-tap timing.
   */
  onPickActor?: (
    actorId: string | null,
    options?: { additive?: boolean; at?: number },
  ) => void;
  /** Actors inside a one-finger marquee drag (2D hold, or Drag Select). */
  onMarqueeSelect?: (actorIds: string[]) => void;
  /** Live marquee overlay rect in CSS canvas pixels; null to hide. */
  onMarqueeMove?: (
    rect: { x: number; y: number; width: number; height: number } | null,
  ) => void;
  /** True while the viewport Drag Select tool is armed. */
  dragSelectActive?: () => boolean;
  /** Fired when an armed drag-select gesture ends so the tool can unpress. */
  onDragSelectEnd?: () => void;
  /** Gizmo drag lifecycle so the editor can coalesce one undo entry. */
  onGizmoDragStart?: () => void;
  onGizmoDragEnd?: () => void;
  /** A component shape handle was released; merge properties as one undoable change. */
  onComponentShapeEdit?: (edit: ComponentShapeEdit) => void;
  /**
   * SceneLayer / overlay-prefab viewports: 2D transform box instead of
   * Position/Rotation/Scale gizmos. World 2D scenes stay on axis gizmos.
   */
  overlayTransformBox?: boolean;
  /** When false, WASD does not fly the editor camera (Play overlay) and Game Camera is not piloted. */
  editorFlyEnabled?: () => boolean;
  /**
   * Game Camera piloting paused: write the Default Camera actor's local
   * transform to the document as one undoable edit.
   */
  onPilotedActorMoveEnd?: (transform: {
    actorId: string;
    position: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
  }) => void;
  /** World units/s for WASD. Read each tick so Engine Settings apply live. */
  editorFlySpeed?: () => number;
  /** True makes a zoom button tap jump its whole step instead of gliding (Reduce Motion). */
  editorZoomInstant?: () => boolean;
  /** Selected camera or capture lens preview redraws per second. Read each tick so Engine Settings apply live. */
  cameraPreviewFrameRate?: () => number;
  /** Viewport clear color scheme; defaults from `html.dark` when present. */
  colorScheme?: EditorColorScheme;
  /** Play `clearColor` from scene `settings.environmentColor`. */
  environmentColor?: readonly [number, number, number];
  /** Optional fps cap. Play sessions pass the project's, resolved for this device (`resolvePlayFrameCap`): 0 follows the display, a cap paces at an even division of it. */
  frameCap?: number;
  /**
   * The project's rendering settings with this device's (or the packaged game's) Scalability. Absent only for a view
   * with no project, which draws at the renderer's defaults.
   */
  renderSettings?: RenderSettings;
  onScalabilityApplied?: (acknowledgement: ScalabilityAcknowledgement) => void;
  onRagdollPoseCaptured?: (result: RagdollCaptureResult) => void;
  /** Reports changes to the visibility bitset of `whenVisible` animated actors so the worker can skip sending clocks for poses nobody sees. */
  onAnimVisibility?: (visible: Uint32Array, maxSlotId: number) => void;
  /** Inside Frustum: the watched components' bitset (`insideFrustum` control), when an answer or the newest watch changed. */
  onInsideFrustum?: (inside: Uint32Array, maxWatchId: number, serial: number) => void;
  /** The Portals into Scenes with Auto Load that the game's view sees (`portalsInView` control), when that changed. */
  onPortalsInView?: (portals: [key: string, size: number][]) => void;
  /** Reports the tick index polled from an attached shared-memory snapshot pair (for worker input stamping). */
  onSharedSnapshotTick?: (tickIndex: number) => void;
  onRuntimeOutputChanged?: (settings: RenderSettings) => void;
  /** Sprite asset payloads keyed by guid so Play can bake clip UVs from animState. */
  spritePayloads?: ReadonlyMap<string, SpritePayload>;
  waterPayloads?: ReadonlyMap<string, import("@haptic/core").WaterDefinition>;
  spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>;
  /** Tilemap / tileset payloads for Play chunk meshes. */
  tilemapPayloads?: ReadonlyMap<string, TilemapPayload>;
  tilesetPayloads?: ReadonlyMap<string, TilesetPayload>;
  pixelsPerUnit?: number;
  sortingLayers?: readonly string[];
  /** The least size of a button or form control for a finger, in CSS pixels (Engine Settings `touchMinTargetPx`). A mouse or pen hits what is drawn. */
  touchMinTargetPx?: number;
  /** Project `twoD.pixelPerfect` — snap the Play camera, not the editor camera. */
  pixelPerfect?: boolean;
  /**
   * Nearest Texture Filtering (`nearestTextureFiltering`) for the whole Engine, set when given (the player's view);
   * the editor switches it on its shared Engine with `setNearestTextures`.
   */
  nearestTextures?: boolean;
  /** The sampler settings of the Texture assets that have any, for the whole Engine, set when given (`setTextureSamplers`). */
  textureSamplers?: ReadonlyMap<string, import("@haptic/assets").TextureSampler>;
  /** Texture pixels keyed by Texture asset guid. */
  textureBytes?: ReadonlyMap<string, Uint8Array | Blob>;
  renderTargets?: MeshAssetContext["renderTargets"];
  renderTargetTextures?: MeshAssetContext["renderTargetTextures"];
  areaEmissions?: MeshAssetContext["areaEmissions"];
  /** Authored Texture source pixels for overlay 2DTexture world size. */
  texturePixelSizes?: ReadonlyMap<string, { width: number; height: number }>;
  /** Facetype JSON bytes keyed by Font asset guid (3D Text). */
  fontFacetypeBytes?: ReadonlyMap<string, Uint8Array>;
  /** MSDF bmfont JSON keyed by Font asset guid (overlay 2D Text). */
  fontMsdfJson?: ReadonlyMap<string, Uint8Array>;
  /** MSDF atlas PNG keyed by Font asset guid, raw or already installed (`installTextureBytes`). */
  fontMsdfPng?: ReadonlyMap<string, Uint8Array | Blob>;
  /** The project's Default Font, which a 2D Text without a Font draws with (`MeshAssetContext.fontDefaultGuid`). */
  fontDefaultGuid?: string | null;
  /** CSS font stack when no Font is picked. */
  fontCssStack?: string;
  /** Per-Font compiled CSS stacks for Bitmap 2D Text. */
  fontCssStackByGuid?: ReadonlyMap<string, string>;
  /** The project default Font's Pixel Size (0 when it is no pixel font), for 2D Text with no Font picked. */
  fontPixelSize?: number;
  /** Each pixel Font's Pixel Size; a Font missing here is no pixel font. */
  fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  /** FontFace source bytes for Bitmap 2D Text. */
  fontFaceEntries?: readonly FontAssetEntry[];
  /** Model source bytes keyed by Model asset guid. */
  modelBytes?: ReadonlyMap<string, Uint8Array>;
  /** The same Model sources already installed (`installModelSources`), which the view then does not install again. */
  modelSources?: ReadonlyMap<string, Blob>;
  /** Model payloads (material slots / clip names) keyed by Model asset guid. */
  modelPayloads?: ReadonlyMap<
    string,
    import("@haptic/assets").ModelPayload
  >;
  /** Native clipName → Animation guid, keyed by Model guid. */
  modelClipAnimationGuids?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Retargeted Animation loads keyed by the actor (target) Model guid. */
  retargetAnimationLoads?: ReadonlyMap<
    string,
    readonly import("@haptic/assets").RetargetAnimationLoad[]
  >;
  /** Self-hosted KTX2 transcoder directory. Editor uses `/ktx2/`; the player uses a relative folder. */
  ktx2BasePath?: string;
  /** Self-hosted Draco glTF decoder directory. Editor uses `/draco/`. */
  dracoBasePath?: string;
  /** Self-hosted meshopt glTF decoder directory. Editor uses `/meshopt/`. */
  meshoptBasePath?: string;
  /** Self-hosted directory of the rectangular lights' table. Editor uses `/area-lights/`. */
  areaLightsBasePath?: string;
  /** Compiled Material documents keyed by asset guid. */
  materialDocuments?: ReadonlyMap<string, MaterialDocument>;
  /** Material Function documents keyed by asset guid. */
  materialFunctions?: ReadonlyMap<string, MaterialFunctionDocument>;
  /**
   * The light parts the startup sources' Classes may spawn, with the generic kinds when they may spawn a Class they do
   * not hold (`spawnableLightsOfLoad`). With any, Play's load draws its starting state (`createStartingStateDraw`);
   * later sources add theirs through `acquireSceneSources`.
   */
  spawnableLights?: SceneSourceAssets["spawnableLights"];
  /** Authored scene post-process stack. */
  postProcessStack?: readonly PostProcessStackInput[];
  /**
   * Local Engine Settings gate (default on). Skips attaching the authored
   * stack without mutating scene documents.
   */
  postProcessingEnabled?: boolean;
  /** The level until the first quality applies: 1 / Resolution Scale. 1 is native. */
  hardwareScalingLevel?: number;
  /**
   * An editor view of a Scene Layer document: it draws at its canvas's device
   * pixels and full quality (`pinFullRenderQuality`), whatever the quality tier,
   * render scale or Engine Settings scaling.
   */
  fullQuality?: boolean;
  /** Stack skip / compile messages (exported player and Play overlay). */
  onPostProcessDiagnostic?: (diagnostic: PostProcessStackDiagnostic) => void;
  /** Injected playback backend (tests). Browser Play uses AudioV2. */
  audioBackend?: AudioPlaybackBackend;
  /** Packed or collected Audio source bytes keyed by asset guid. */
  audioBytes?: ReadonlyMap<string, Uint8Array>;
  /** Load clip bytes on first `playSound` (overlay Play / player lazy path). */
  loadAudioSourceBytes?: import("./audio-service").AudioSourceBytesLoader;
  /** Resolve a direct streamable URL for a streamed Audio clip (exported stream sidecars). */
  resolveAudioStreamUrl?: import("./audio-service").AudioStreamUrlResolver;
  prepareAudioAsset?: import("./audio-service").AudioAssetPreparer;
  /** Mixer / channel / attenuation / Audio payloads for gain routing. */
  audioLibrary?: AudioLibrary;
  /** Particle Emitter / Particle System payloads for Play. */
  particleLibrary?: ParticleLibrary;
  /** Scene `audioReverb` chunk; dry when missing. */
  audioReverbBytes?: Uint8Array | null;
  /** Project Settings Audio (occlusion master and reverb scales). */
  audioProjectSettings?: Partial<
    Pick<
      AudioProjectSettings,
      | "occlusionEnabled"
      | "reverbWetScale"
      | "reverbDecayScale"
      | "reverbDampingScale"
    >
  >;
  /** An asset's name by guid, so audio and particle messages name the asset rather than leave it unnamed. */
  assetName?: (guid: string) => string | undefined;
  onAudioDiagnostic?: (diagnostic: {
    code: string;
    message: string;
    assetGuid?: string;
  }) => void;
  onAudioAssetReady?: (guid: string) => void;
  /** Particle Graph problems also name the graph node (and pin) to focus. */
  onParticleDiagnostic?: (diagnostic: {
    code: string;
    message: string;
    /** `verbose`: a debug-level note; otherwise a warning. */
    severity?: "verbose";
    assetGuid?: string;
    nodeId?: string;
    pinId?: string;
  }) => void;
  onMaterialDiagnostic?: (diagnostic: {
    code: string;
    message: string;
    severity?: string;
    nodeId?: string;
  }, assetGuid: string) => void;
  /** The first Scene's NavMesh Blocker volumes, drawn with Play `shownav`; a loaded Scene brings its own. */
  navBlockers?: readonly NavDebugBlockerPose[] | null;
  /** Authored SceneLayer joystick input for the host input ring. */
  onTouchAxis?: (controlId: string, value: number) => void;
  /** The game reads tilt or device motion (`requestDeviceMotion`); the host starts motion input. */
  onDeviceMotionRequest?: () => void;
  /** Overlay 2DButton graph events (Play compositor). */
  onSceneLayerPointer?: (event: {
    layerId: string;
    actorGuid: string;
    event:
      | "onMouseEnter"
      | "onMouseLeave"
      | "onClick"
      | "onPressStart"
      | "onPressEnd";
    componentId?: string;
  }) => void;
  onSceneLayerControl?: (event: SceneLayerControlEvent) => void;
  onSceneLayerFocusNavigate?: (reverse: boolean) => void;
  onSceneLayerScroll?: (event: { layerId: string; actorId: string; componentId: string; deltaX: number; deltaY: number }) => void;
  /** A Desired Scene Layer's view changed after the compositor measured its content. */
  onSceneLayerView?: (layerId: string, view: { width: number; height: number; center: readonly [number, number] }) => void;
  /** The output in design pixels (`sceneLayerOutputDesignSize`), the pointer canvas and its safe-area insets. */
  onSceneLayerResize?: (size: {
    outputWidth: number;
    outputHeight: number;
    canvasWidth: number;
    canvasHeight: number;
    safeAreaInsets?: { left: number; right: number; top: number; bottom: number };
  }) => void;
  /**
   * The view a Play world draw went through a possessed camera, whenever it changed (`DrawnCameraViewReporter`):
   * Project Cursor and Touch to Scene cast through it, so they trace through what the player sees.
   */
  onGameView?: (view: import("@haptic/core").DrawnCameraView) => void;
  /** Finished non-looping AudioComponent voice (Play graph On Audio Finished). */
  onAudioVoiceEnded?: (voiceId: string, dropped?: boolean) => void;
  /** A ParticleComponent stopped playing (Play graph On Particles Finished and Is Playing). */
  onParticlePlaybackEnded?: (report: import("./particle-service").ParticlePlaybackEndedReport) => void;
}

export interface EditorTools {
  camera: EditorCameraController;
  /**
   * The camera controller viewport input should steer: the editor camera, or
   * the Default Camera actor while Game Camera is on and that actor can move.
   */
  navigation: EditorCameraController;
  /** Zoom buttons' drive: steers `navigation` about the view centre; ignored while Game Camera shows a camera that cannot move. */
  zoomDrive: ViewportZoomDrive;
  /** The view's own drawn frames, for a camera control the host draws (the camera stick) to step in while held. */
  frames: ViewFrameSource | null;
  gizmos: GizmoHost;
  grid: EditorGrid;
  selection: SceneOutlineSelection;
  sync: EditorSceneSync;
  setViewportMode: (mode: ViewportMode) => void;
  /** Session overlay: PBR / Unlit / Wireframe. */
  setViewportShadingMode: (mode: ViewportShadingMode) => void;
  /**
   * Show Outlines (default on): the selection's outlines, 3D silhouettes and 2D bounds rectangles, the 2D box's frame
   * and the yellow guide frames (the grid's camera frame, Screen space Layer Component outlines). Off draws none of
   * them and runs no selection outline pass; gizmos, handles, the grid and picking are unchanged.
   */
  setShowOutlines: (visible: boolean) => void;
  /**
   * The most graphics memory this view may hold ahead of a selection (the selection's outline targets at the size it
   * draws), or null for any (default). A view that would hold more prepares nothing: its first selection takes longer,
   * and so does the next after none.
   */
  setSelectionWarmUpLimit: (bytes: number | null) => void;
  /** Session MeshComponent collision dashes (default off). */
  setDrawMeshCollision: (enabled: boolean) => void;
  /** The Layer Component sources the document shows, as their previews' content (`EditorLayerPreviews.set`). */
  setLayerPreviews: (entries: readonly import("./editor-layer-previews").EditorLayerPreviewEntry[]) => void;
  /** Session: the viewport culls by occlusion whatever the project setting (default off). */
  setOcclusionCulling: (enabled: boolean) => void;
  /**
   * Session: whether this view shows its world as Pixel Art where the project or the Scene turns it on (default on).
   * Off, the view draws at the screen's resolution, to edit by.
   */
  setPixelArtShown: (shown: boolean) => void;
  /**
   * Pixel-Perfect Mode in a 2D view (project 2D unit settings), or null to leave it off. While on, this view draws at
   * device pixels, as a Scene Layer's editor view does (other views of a shared Engine keep their level), and its
   * zoom steps through whole device pixels per texel.
   */
  setPixelPerfect: (settings: { pixelsPerUnit: number } | null) => void;
  /** Ordered sorting layers from project settings, back to front. */
  setSortingLayers: (layers: readonly string[]) => void;
  /** Tile grid, subdivision and 2D game camera bounds from scene settings. */
  setGridSettings: (settings: {
    tileSize: number;
    tileSubdivisions: number;
    /** The orange frame, or null for none; `center` offsets it from the origin (Layer Camera Location, SceneLayerActor Prefab Root pivot). */
    cameraBounds2D: EditorCameraBounds2D | null;
    showGrid?: boolean;
  }) => void;
  /**
   * A Scene Layer tab's Preview Size: the design canvas and the view its layer is laid out for (layer units), or null for
   * the canvas itself. Top-level elements follow the view by their Canvas slots and stay editable in it: a gesture's
   * commit turns where it left them back into design poses (`overlayCanvasDesignPoses` with `overlayLayoutOptions`).
   */
  setOverlayCanvas: (canvas: OverlayLayoutCanvas | null) => void;
  /** The layout options the viewport lays its Scene Layer out with: its fonts and Sprite sizes, and its Preview Size's canvas. */
  overlayLayoutOptions: () => OverlayLayoutOptions;
  /**
   * Non-interactive Canvas guides drawn over a Scene Layer (layer units): `frames` (a Preview Size's view frame) and
   * `anchors`, the selected elements' anchor points `[x, y]`, each marked by a cross in the selection colour that keeps
   * `CANVAS_ANCHOR_TICK_PX` on screen at every zoom.
   */
  setCanvasGuides: (guides: { frames: readonly EditorCameraBounds2D[]; anchors: ReadonlyArray<readonly [number, number]> }) => void;
  /** Select actors by id; passing an empty list clears the selection. */
  setSelectedActors: (actorIds: string[]) => void;
  /**
   * Actors whose Inspector Scale is linked. The scale gizmo and the 2D box
   * keep the selection's proportions when every selected root is linked; in a
   * partly linked selection each linked root keeps its own while the others
   * change only the dragged axis.
   */
  setLinkedScaleActors: (actorIds: readonly string[]) => void;
  /** The Scene shown takes no edit: actors are still picked and outlined, with no gizmo, shape handle or piloted camera. */
  setReadOnly: (readOnly: boolean) => void;
  /** Reattaches the selection gizmo when a selected actor's root or visual meshes were replaced (a loaded texture or model). */
  refreshSelectionGizmo: () => void;
  /** Pure collision query; the caller commits the resulting authored transforms. */
  dropSelectedActors: (actorIds: readonly string[], maxDistance?: number) => EditorDropTransform[];
  /** Frustum / light / audio debug + 1 Hz Camera or Render Target Capture preview for the current selection. */
  syncSelectionDebug: (options: {
    sceneData: SerializedScene | null;
    selectedActorIds: readonly string[];
    selectedComponentIds?: readonly string[];
    audioLibrary?: AudioSelectionLibrary;
  }) => void;
  setPreviewCanvas: (canvas: HTMLCanvasElement | null) => void;
  /** Frame the box around all of `actorIds`: centre it and zoom to fit it. */
  frameActors: (actorIds: readonly string[]) => void;
  /** XY world bounds of the drawn visuals of `actorIds`; null when none draw. */
  visualBounds2D: (actorIds: readonly string[]) => { minX: number; minY: number; maxX: number; maxY: number } | null;
  /** Live local TRS of each selection-root mesh after a gizmo drag. */
  selectedActorTransforms: () => Array<{
    actorId: string;
    position: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
    text2dWrap?: { wrapWidth: number; wrapHeight: number };
  }>;
  /** Live transform of the gizmo-attached mesh, for turning a drag into a command. */
  attachedActorTransform: () => {
    actorId: string;
    position: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
    text2dWrap?: { wrapWidth: number; wrapHeight: number };
  } | null;
  /** Preview the named Default Camera without replacing the stored orbit pose. */
  setPreviewGameCamera: (enabled: boolean) => void;
  /**
   * World point under a client coordinate on this viewport canvas, or null when
   * the canvas has no layout size.
   */
  worldPositionAtClient: (
    clientX: number,
    clientY: number,
  ) => [number, number, number] | null;
  /** World point in the middle of this viewport, in front of the editor camera. */
  worldPositionAtViewCenter: () => [number, number, number];
  /**
   * Placement under a client coordinate: in 3D a trace from the camera through
   * the point against visible world meshes, then the grid, up to `maxDistance`;
   * null when the canvas has no layout size. 2D keeps `worldPositionAtClient`.
   */
  surfacePlacementAtClient: (clientX: number, clientY: number, maxDistance: number) => SurfacePlacement | null;
  /** Placement traced along the middle of the view, as `surfacePlacementAtClient`. */
  surfacePlacementAtViewCenter: (maxDistance: number) => SurfacePlacement;
  /** Transforms that rest placed actors' visual bounds on their surfaces (the caller commits them). */
  restActorsOnSurface: (rests: readonly SurfaceRest[]) => EditorDropTransform[];
}

export type PlayActorPosition = {
  slotId: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
};
