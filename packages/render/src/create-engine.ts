import "./babylon-registrations";
import { isEngineContextLost, isRenderingContextLostError, RenderingContextLostError } from "./context-lost-error";
import { existingSceneInstancePool, setSceneInstancing } from "./instance-pool";
import { setScenePrimitiveLods } from "./pooled-primitive-visual";
import { findWorldSpriteBatcher, setSceneWorldSpriteBatching } from "./world-sprite-batcher";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { ejectPooledLeaf } from "./pooled-visuals";
import { allowSceneOcclusionCulling, sceneOcclusionBuffer, setSceneOcclusionFrozen } from "./view-occlusion";
import { applyGamepadRumble } from "./gamepad-rumble";
import { acceptRefusedGamepads } from "./refused-gamepads";
import { applyDeviceVibration } from "./device-vibration";
import { applyClipboardWrite, applyOpenUrl } from "./browser-requests";
import { drainEngineAfterRelease } from "./idle-engine-drain";
import { acquireEngineGpuTiming, observeEngineGpuTiming, type EngineGpuTimingLease, type EngineGpuTimingObservation } from "./engine-gpu-timing";
import { RuntimeMaterialEditOwner } from "./runtime-material-edit";
import { drainFinalAuthoringResources } from "./final-authoring-drain";
import type { RuntimeTransformToolsOwner } from "./runtime-transform-tools";
import { beginRenderFrameCapture, RenderFrameReportFeed, type RenderFrameReportReceipt } from "./render-frame-report";
import { pausedSceneRedrawIssue, setSceneGameTimePaused } from "./scene-game-time";
import { applyDynamicRuntimeMeshUpdate } from "./dynamic-runtime-mesh";
import { PostProcessRetirement } from "./post-process-retirement";
import { OverlayLayoutRenderer } from "./overlay-layout-render";
import { sceneRenderTargetCaptures } from "./render-target-capture";
import { AudioService } from "./audio-service";
import { ParticleService } from "./particle-service";
import { acquireParticleMaterial } from "./particle-material";
import type { AudioPlaybackBackend, AudioPose } from "./audio-playback-backend";
import { FakeAudioPlaybackBackend } from "./audio-playback-backend";
import { BabylonAudioPlaybackBackend } from "./babylon-audio-backend";
import { createRttCanvasPresent } from "./rtt-canvas-present";
import { directViewPresentationAllowed } from "./direct-view-presentation";
import { admitRegisteredViewFrames, holdPresentedImage, registeredViewIsEnabled, retainOffscreenFrameDispatch, setRegisteredViewEnabled, VIEW_CANVAS_2D_ATTRIBUTES, viewCanvasHasLayoutBox, viewPresentedDirectly } from "./registered-view-admission";
import { configureCutoutSorting, configureEditorRenderingGroups, RENDERING_GROUP } from "./sorting";
import { fitOrthographicDepthBeforeRender } from "./ortho-depth-fit";
import { configureOverlayPaintOrder, OverlayPaintOrder } from "./overlay-paint-order";
import { nodeMaterialTexturesSampleReady } from "./material-compiler";
import { hasFogVolumes, removeFogVolumes, upsertFogVolumes } from "./fog-volumes";
import { clearDecals, refreshDecalMaterials, sceneDecalStats, removeDecals, setDecalMaterialSource, setDecalPendingListener, setDecalTimePaused, upsertDecals, warmDecalMaterials } from "./decal-pass";
import { findSceneReflectionProbes } from "./reflection-probes";
import { isFogVolumeOnlySceneEdit } from "./fog-volume-edit";
import { isFoliageDistanceOnlySceneEdit } from "./foliage-mesh";
import { isBuiltInWaterMesh, presentSceneWaterFrames, sceneWaterStylePending, setSceneWaterDebug, setSceneWaterTime, settleSceneWater } from "./water-mesh";
import { FramePairedValue } from "./frame-paired-value";
import { updateSceneTilemapAnimations } from "./tilemap-mesh";
import { waterDebugFingerprint } from "./water-debug";
import { setSceneWorldDebug, worldDebugFingerprint, worldDebugOff } from "./world-debug";
import { shadowDebugFingerprint } from "./shadow-debug";
import { discardsSamples, setDiscardSamples } from "./sample-discard";
import { RuntimeScalability } from "./runtime-scalability";
import { RagdollPoseController } from "./ragdoll-pose";
import { updateBoneAttachments } from "./bone-attachment";
import { normalizeRenderProjectSettings, normalizeRenderSettings, normalizeFrameCap, normalizeWaterProjectSettings, pixelatedExtend, pixelatedLensExtent, playFramebufferFollowsContainer, pixelatedUpscaling, wholeAspectScale, playFramebufferSize, fogVolumeBindings, decalBindings, outlineBindings, deformerBindings, reflectionProbeStaticActors, type RenderProjectSettings, type ResolutionQuality, type ScalabilityAcknowledgement } from "@haptic/core";
import { assetByteFingerprint } from "./asset-byte-fingerprint";
import { PostProcessParameterState } from "./post-process-parameter-state";
import { applyPostProcessParameterCommand } from "./post-process-parameter-command";
import { submitPresentedFrame } from "./presented-frame";
import { presentedPicture, samplePresentedImage, type PresentedImageSample } from "./presented-image";
import { stubWebGlDraws, webGlDrawsStubbed } from "./webgl-draw-stub";
import { timeWebGlCalls, webGlCallsTimed, webGlCallTotals } from "./webgl-call-timer";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { setSceneBindsPreviousEffects } from "./variant-swaps";
import { setSceneHonoursUpdateRates } from "./update-rate-gate";
import { SceneOutlineHost, isOutlineOnlySceneEdit } from "./scene-outline-host";
import { SceneDeformerHost, isDeformerOnlySceneEdit } from "./scene-deformer-host";
import { markLatticeComponentRoot } from "./lattice-deformer";
import { isTransformOnlySceneEdit } from "./scene-transform-edit";
import { isLightValueOnlySceneEdit } from "./light-edit";
import type { SceneLayerLoadIdentity, SceneLoadCount } from "./scene-load-readiness";
import { countFraction, latentPreparationProgress } from "./scene-resource-progress";
import { prepareSceneStream } from "./scene-stream-preparation";
import { captureMeshSourceAssets, type SceneSourceAssets } from "./scene-source-assets";
import { SceneSourceRegistry, type SceneSourceChange } from "./scene-source-registry";
import { ownInitialSourceOptions, releaseInitialSourceOptions } from "./initial-source-options";
import { acquireGlbContainer, releaseUnownedGlbSources } from "./glb-anim";
import { warmSpawnables } from "./spawnable-warm";
import { bridgeEngineEffects, holdCompiledEffects, keepPlayEffects, releaseBridgedEffects } from "./effect-bridge";
import { countEffectCompiles } from "./effect-requests";
import { installPlayViewCulling } from "./play-view-culling";
import { openFirstDrawStats, programInventory, trackFirstDraws } from "./first-draw-stats";
import { restoreGlCallSavings, saveGlCalls, setGlCallSaving } from "./gl-call-savings";
import { engineGpuBusyProbe, existingGpuBusyProbe } from "./gpu-busy-probe";
import { DEFAULT_FRAMES_IN_FLIGHT, engineFrameBackpressure } from "./frame-backpressure";
import { invalidateBackbufferDepthStencil } from "./backbuffer-invalidate";
import { engineFramePhase, engineFrameRequests, playFramePhase, viewFramePacing } from "./engine-frame-phase";
import { ViewFrames } from "./view-frames";
import { engineGpuProbe, existingGpuProbe } from "./gpu-probe-engine";
import { TrailingMean } from "./trailing-mean";
import { liveShadowAtlasEdge, shadowAtlasDrawCounts, shadowAtlasGeneration } from "./shadow-atlas";
import { HELD_FRAME_LABELS, HELD_FRAME_OTHER, HeldFrameReasons } from "./held-frames";
import { onAreaLightTable, requestAreaLightTable, setAreaLightTableBase } from "./area-light-table";
import { spawnsLights2D, spawnsLitVariants, spawnsRectLights, type SpawnableLight } from "./spawnable-lights";
import { createStartingStateDraw, type StartingStateDraw } from "./starting-state-draw";
import { estimateTextureMemory } from "./texture-memory-estimate";
import { preserveDrawingBufferSetting, setPreserveDrawingBufferSetting } from "./preserve-drawing-buffer-setting";
import { nativePreparationForEngine, prepareTogether } from "./native-preparation";
import { createSceneStreamAdmission, isSceneStreamSlotPending } from "./scene-stream-admission";
import type { EditorLayerPreviews } from "./editor-layer-previews";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { EngineView } from "@babylonjs/core/Engines/AbstractEngine/abstractEngine.views";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { EngineOptions } from "@babylonjs/core/Engines/thinEngine";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { parseEasingCurve, setCustomEasingCurves, qualitySettingsFingerprint, qualityValuesKey, resolveRenderingQuality, splitShadowOverrides, type ShadowOverrides } from "@haptic/core";
import { captureView, ViewBlend } from "./view-blend";
import { portalViewsPreparing, sceneHasPortals } from "./portals";
import { PlayPortals } from "./play-portals";
import { CameraShakeView } from "./camera-shake-view";
import { DrawnCameraViewReporter } from "./drawn-camera-view";
import { isEnvironmentLightingReady } from "./environment-lighting";
import { createRenderDiagnostics, type FramePressureSample, type GpuAttribution } from "./render-diagnostics";
import { RenderPerformanceFeed, type RenderPerformanceReceipt } from "./render-performance";
import { Engine } from "@babylonjs/core/Engines/engine";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { Scene, ScenePerformancePriority } from "@babylonjs/core/scene";
import type {
  QualityLevel,
  SerializedScene,
} from "@haptic/core";
import { engineCommandBus, isLayerOnlyMeshKind, markSessionTrail, resolvePixelsPerUnit, recordSessionTrailEvent, SessionTrailEventKind } from "@haptic/core";
import { setSceneRenderSettings } from "./scene-render-mode";
import { liveMeshCount } from "./model-lod";
import { spatialEffectsUnsupported } from "./spatial-effects";
import { allowEmissiveLight, emissiveLightPrepared, followEmissiveLightQuality, prepareEmissiveLight, settleEmissiveLight } from "./emissive-light";
import { texturesPastEmissiveLight } from "./haptic-lighting-block";
import { applyMaterialTextureAnisotropy, excludeSceneSpatialEffects, excludeSceneWorldPostEffects, followSceneRenderSettings, gpuDebugFingerprint, setSceneGpuDebug, pinFullRenderQuality, sceneMaterialQuality, sceneRenderingSettings, sceneWaterQualityDeviceClamp, sceneWaterQualityRevision, resolveSceneRenderingQuality, setSceneEffectsEnabled, setSceneFsrOutputDebug, allowSceneScreenShadows, sceneMultisampleCount } from "./render-settings";
import { cookComplexCollisionMesh, gltfGeometryDecodersReady, textureSourceBytes } from "@haptic/assets";
import {
  isPublishedSnapshot,
  readSnapshotHeader,
  type CommandMessage,
  type GameFrameSource,
} from "@haptic/bridge";
import type {
  MaterialDiagnostic,
  MaterialDocument,
  MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { materialFailureMessage } from "./material-failures";
import { applyCableFrame, stepEditorCables } from "./cable-mesh";
import { applySpringArmProbes } from "./snapshot-spring-arms";
import { createPreviewLighting } from "./preview-lighting";
import { DracoDecoder } from "@babylonjs/core/Meshes/Compression/dracoDecoder";
import { MeshoptCompression } from "@babylonjs/core/Meshes/Compression/meshoptCompression";
import {
  configureKtx2DecoderRuntime,
  configureKtx2Transcoder,
  type Ktx2DecoderRuntimeOptions,
} from "./ktx2-transcoder";
import { configureGltfMeshDecoders } from "./gltf-mesh-decoders";
import {
  documentEditorColorScheme,
  editorClearColor,
  sceneClearColor,
} from "./editor-clear-color";
import {
  accountedGeometryBytesForScene,
  holdSceneInstanceCompiles,
} from "./glb-anim";
import { cssCanvasPixelSize, snapCanvasDrawingBuffer } from "./canvas-drawing-buffer";
import {
  AUTHORED_LIGHT_PREFIX,
  applySceneEnvironment as applySerializedSceneEnvironment,
  cameraRenderAspect,
  refreshAuthoredCameraLenses,
  sceneCameraLensExtent,
  setSceneCameraLensExtent,
  setScenePixelMatchedLens,
} from "./scene-illumination";
import { setupDefaultViewport } from "./viewport";
import { createWorldLayerCamera } from "./world-layer-camera";
import { RenderScheduler } from "./render-scheduler";
import { RepeatedFrames, type RepeatedFramesEngine } from "./repeated-frames";
import { frameClockMs, frameEpochMs } from "./frame-clock";
import type { LayerCameraState } from "@haptic/core";
import { createCameraMotionProbe, observeViewInput } from "./view-activity";
import { CommandSourcePreparation } from "./command-source-preparation";
import {
  ALBEDO_2D_TEXTURE_SAMPLING,
  bindResourceCacheToHandle,
  acquireMaterialTexture,
  assetTextureSampling, environmentContainer, materialTextureSampling,
  releaseResourceCacheForEngine,
  ResourceCache,
  resourceCacheForEngine,
  type TextureSamplingOptions,
} from "./resource-cache";
import { largeWorldEngineOptions } from "./large-world";
import { shareEnvironmentBrdf } from "./shared-environment-brdf";
import { HardwareScalingController } from "./hardware-scaling";
import { scaledOutputSize, sceneViewRenderSize, setSceneOutputScale } from "./scene-output-scale";
import { drawnWaterStyling, scenePixelArt } from "./render-settings";
import {
  applyPlayFreeCamCommand,
  attachPlayFreeCamInput,
  createPlayFreeCamController,
  disablePlayFreeCam,
  type PlayFreeCamController,
  type PlayFreeCamInputHandle,
} from "./play-free-cam";
import {
  createPlayConsoleViz,
  type PlayConsoleVizController,
} from "./play-console-viz";
import { navDebugBlockersFromActors } from "./nav-debug-overlay";
import {
  createPlayDebugDraw,
  type PlayDebugDrawController,
} from "./play-debug-draw";
import { applyRenderTransformsCommand, forgetPlayRenderTransforms, hasPlayRenderTransforms, syncPlayRenderTransforms } from "./play-render-transforms";
import {
  SnapshotSampler,
  writeSampledAudioPoses,
  type SampledAudioPose,
} from "./snapshot-sync";
import {
  applySnapshotToScene,
  applyHostClockPoses,
  hasHostClockPoses,
  applyAssignMaterial,
  applyAttachToBone,
  applySetMaterialParameter,
  applyAssignMesh,
  hideWaitingComponents,
  rebuildSlotForLoadedClip,
  applyPainter2DCommand,
  applyUIControl2DCommand,
  applyText2DAppearCommand,
  applyText2DEffectsPausedCommand,
  applyText2DLetterPosesCommand,
  applyOverlayVisualStyleCommand,
  applyLightCommand,
  applySpriteLookCommand,
  firstLightOf,
  applyTilemapCellsCommand,
  applyBackgroundBlurCommand,
  applyComponentTransformsCommand,
  retainAssignMeshComponentTransforms,
  applyPossessCamera,
  PLAY_FREE_CAM_NAME,
  assignedMaterialGuids as listAssignedMaterialGuids,
  createSnapshotSceneBinding,
  disposeSnapshotBinding,
  disposeWorldOverlayLeftovers,
  refreshPlayActiveCamera,
  resolvePlayGameCamera,
  despawnPlaySlot,
  notePlaySnapshotReceived,
  retirePlayWorldSlots,
  migratePlaySlotVisual,
  meshForPlayComponent,
  isPlaySlotHidden,
  type SnapshotSceneBinding,
} from "./snapshot-apply";
import { albedo2DTextureGuids, applyAlbedoTexture, installModelSources, installTextureBytes, type MeshAssetContext } from "./mesh-assets";
import { nearestTexturesEnabled, nearestTexturesWaiting, noteSceneMaterialTextures, observeNearestTextures, setNearestTextures, setPixelArtTextures, setTextureSamplers, textureSamplerIdentity } from "./nearest-textures";
import { FontRegistry } from "./font-registry";
import { applyAnimStateToScene, ejectAllPlaySprites, onceMissingClip, sceneAnimHostFromBinding, type MissingAnimClipHandler } from "./anim-apply";
import { AnimVisibilityGate } from "./anim-visibility";
import { InsideFrustumWatches } from "./inside-frustum";
import { shareFootPlacementBounds } from "./anim-foot-placement";
import { applyBoneAttachmentAudioPoses, createBonePoses } from "./bone-attachment";
import { actorMeshSlot, isWorldSurface } from "./picking";
import { mapCanvasPointer } from "./pick-coords";
import { refreshJoystick2DMaterials } from "./joystick2d-mesh";
import { Joystick2DInput } from "./joystick2d-input";
import { refreshUIControl2DMaterials } from "./ui-controls2d-mesh";
import { UIControls2DInput } from "./ui-controls2d-input";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { attachPlayCursor } from "./play-cursor";
import {
  applyOverlayPointer,
  createOverlayPointerState,
  type OverlayPointerPhase,
} from "./scene-layer-pointer";
import {
  sceneLayerDesignResolution,
  sceneLayerOutputDesignSize,
  walkOverlayPointerHits,
} from "@haptic/core";
import type { EditorDebugOverlay } from "./editor-debug-overlay";
import { beginEngineDrawCallFrame, readEngineDrawCalls } from "./draw-calls";
import {
  beginDrawPassFrame, DrawPassFrame, endDrawPassFrame, enterDrawPass, leaveDrawPass, publishDrawPassFrame,
} from "./draw-passes";
import { copyOverlayBatchStats, countOverlayBatches, emptyOverlayBatchStats } from "./overlay-draw-batcher";
import { copyLayerFrameStats, emptyLayerFrameStats } from "./layer-frame-stats";
import { GlobalParameterSession, globalParameterDefaults } from "./global-parameter-values";
import { materialDoesNotCompile, MaterialLibrary } from "./material-library";
import { refreshText2DMaterials } from "./text2d-mesh";
import {
  normalizePostProcessStack,
  type AttachedPostProcessStack,
  type PostProcessStackInput,
} from "./post-process-material";
import {
  applyEditorMaterialFreeze,
  pendingSceneTextures,
  prewarmSceneMaterials as warmSceneMaterials,
  SCENE_LOOKUP_MAPS,
  SCENE_FIRST_FRAME_TIMEOUT_MS,
  SCENE_SHADER_WARM_TIMEOUT_MS,
} from "./scene-perf";
import { findSceneShadowController } from "./shadow-controller";
import { describeShortfalls, sceneRenderTargetShortfalls, withoutShortfalls } from "./render-target-shortfall";
import { createHeldThreadTimer, SCENE_DRIVER_COMPILE_TIMEOUT_MS, type HeldThreadTimer } from "./stall-deadline";
import { DriverCompileWatch, pendingDriverEffects } from "./driver-compile";

import type { EditorEngineFeatures } from "./editor-engine-features";
import { createPlayGameInput } from "./play-game-input";
import { createPlayMouseLock } from "./play-mouse-lock";
import { createPlayVisualBindings } from "./play-visual-bindings";
import { createPlayHandleInspection } from "./play-handle-inspection";
import type {
  CreateEngineOptions,
  EditorSceneLoadOptions,
  EditorTools,
  EngineHandle,
  PlayActorPosition,
} from "./create-engine-types";

export type {
  CreateEngineOptions,
  EditorSceneLoadOptions,
  EditorTools,
  EngineHandle,
  PlayActorPosition,
} from "./create-engine-types";
function positionsFromSample(
  sampled: {
    actorCount: number;
    actors: Array<{
      slotId: number;
      position: { x: number; y: number; z: number };
      rotation: { x: number; y: number; z: number; w: number };
    }>;
  },
  out: PlayActorPosition[],
): PlayActorPosition[] {
  const count = sampled.actorCount;
  for (let i = 0; i < count; i++) {
    const actor = sampled.actors[i]!;
    const row =
      out[i] ??
      (out[i] = {
        slotId: 0,
        x: 0,
        y: 0,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
      });
    row.slotId = actor.slotId;
    row.x = actor.position.x;
    row.y = actor.position.y;
    row.z = actor.position.z;
    row.qx = actor.rotation.x;
    row.qy = actor.rotation.y;
    row.qz = actor.rotation.z;
    row.qw = actor.rotation.w;
  }
  out.length = count;
  return out;
}

function createPlayAudioBackend(
  injected?: AudioPlaybackBackend,
): AudioPlaybackBackend {
  if (injected) return injected;
  const hasAudioContext =
    typeof globalThis !== "undefined" &&
    typeof (globalThis as { AudioContext?: unknown }).AudioContext ===
      "function";
  if (!hasAudioContext) return new FakeAudioPlaybackBackend();
  return new BabylonAudioPlaybackBackend();
}

/**
 * Creates an editor or Play view. Prefer one Engine for the open project and
 * pass it via `sharedEngine` + registerView for Scene / Play canvases.
 * ResourceCache is keyed on that Engine (`resourceCacheForEngine`); shared
 * handles release their retains on dispose and must not dispose the cache.
 *
 * `editorFeatures` supplies the editor-only subsystems (document sync, viewport tools, Play's
 * runtime transform tools). The exported game passes none (`createGameEngine`), so they stay out
 * of its bundle; the editor's `createEngine` (`editor-engine.ts`) passes them.
 */
export function createSceneEngine(
  canvas: HTMLCanvasElement,
  options: CreateEngineOptions,
  editorFeatures: EditorEngineFeatures | null,
): EngineHandle {
  const rollback: Array<() => void> = [];
  try {
    if (options.editor && !editorFeatures) throw new Error("An editor view needs the editor engine features.");
    return initializeEngine(canvas, options, editorFeatures, (cleanup) => rollback.push(cleanup));
  } catch (error) {
    // Construction can fail before a handle exists. Release every acquired
    // owner even if one cleanup also fails, preserving the construction error.
    const failures: unknown[] = [error];
    for (const cleanup of rollback.reverse()) {
      try { cleanup(); } catch (cleanupError) { failures.push(cleanupError); }
    }
    if (failures.length > 1) throw new AggregateError(failures, "Scene construction and rollback failed.", { cause: error });
    throw error;
  }
}

/** The exported game's view: the same setup as the editor's `createEngine`, without the editor-only subsystems. */
export function createGameEngine(canvas: HTMLCanvasElement, options: CreateEngineOptions = {}): EngineHandle {
  return createSceneEngine(canvas, options, null);
}

/** Rendered frames `RenderDiagnostics.cpuMeanMs` averages: half a second at 60 fps. */
const RENDER_CPU_MEAN_FRAMES = 30;
/** How long `renderreset idle` renders nothing. */
const RENDER_RESET_IDLE_MS = 3000;
/** Snapshot slots before the game runtime installs its layout (`SnapshotSampler.installLayout`). */
const INITIAL_SNAPSHOT_CAPACITY = 256;
/** Layer Camera poses further apart in time than this show at once, as snapshot poses do (`snapshot-sync.ts`). */
const LAYER_CAMERA_MAX_SPAN_MS = 250;
/** Render-loop passes (about ten seconds at 60 Hz) that frame-phase timing outlives its last `renderDiagnostics()` read. */
const FRAME_PHASE_LEASE_FRAMES = 600;
/**
 * How long a paused view keeps drawing once its restored graphics context compiles no more, in milliseconds: what comes
 * back without a compile, such as a Reflection Probe's capture and its filtering, takes a few frames.
 */
const RESTORED_CONTEXT_SETTLE_MS = 5000;
/**
 * The most of that wait one frame counts for, in milliseconds. A slow device's first restored frames take seconds each,
 * and a hidden page draws none: neither shows what the next frames bring back.
 */
const RESTORED_FRAME_MAX_MS = 250;
/**
 * A loaded Play view keeps its last picture until its game has begun (`worldCover`) or says that a blocking load keeps it
 * from beginning. This is only a guard against a case nobody thought of, in milliseconds: past it the view draws
 * whatever it waits for, so no fault can leave the picture standing.
 */
const WORLD_COVER_GUARD_MS = 3000;
/**
 * A compile hold (`onCompileHold`) pauses Play only once the view has held its image this long, so a
 * brief wait costs no stop; the release is immediate.
 */
export const COMPILE_HOLD_PAUSE_DELAY_MS = 250;
/**
 * The project Engine's construction options, for editor views and the app
 * Engine alike. A new object each time: Babylon writes resolved values back
 * into the options it is given, which must not reach the next Engine.
 */
function projectEngineOptions(largeWorldRendering: boolean): EngineOptions {
  return {
    preserveDrawingBuffer: preserveDrawingBufferSetting(),
    stencil: true,
    adaptToDeviceRatio: false,
    // MSAA draws into the world view's own multisampled targets (`sceneMultisampleCount`): the canvas never multisamples.
    antialias: false,
    ...largeWorldEngineOptions(largeWorldRendering),
    useExactSrgbConversions: true,
  };
}

/** A new project Engine built with `projectEngineOptions`. */
function newProjectEngine(canvas: HTMLCanvasElement, largeWorldRendering: boolean): Engine {
  acceptRefusedGamepads();
  const engine = new Engine(canvas, false, projectEngineOptions(largeWorldRendering));
  saveGlCalls(engine);
  return engine;
}

/** Frames with no layer still presenting share this set instead of building one. */
const NO_PRESENTING_LAYERS: ReadonlySet<string> = new Set();
/** A frame whose Scene Layers have drawn nothing yet. */
const NO_LAYER_BATCHES = emptyOverlayBatchStats();
const NO_LAYER_FRAME = emptyLayerFrameStats();

function initializeEngine(
  canvas: HTMLCanvasElement,
  options: CreateEngineOptions,
  editorFeatures: EditorEngineFeatures | null,
  onRollback: (cleanup: () => void) => void,
): EngineHandle {
  // This view owns its retained source references independently of the caller.
  options = { ...options };
  ownInitialSourceOptions(options);
  // Decoder statics are page-global. Overlay Play borrows the editor Engine,
  // so the page's last Play view returns later editor decodes to workers.
  // Retain before the Play configuration so any construction failure restores it.
  let ktx2Runtime: Pick<Ktx2DecoderRuntimeOptions, "caps" | "renderer"> | null = null;
  const releaseMainThreadDecoding = options.playMode && !options.workerDecoders
    ? retainMainThreadDecoding(() => {
        configureGltfMeshDecoders(DracoDecoder, MeshoptCompression, {
          dracoBasePath: options.dracoBasePath,
          meshoptBasePath: options.meshoptBasePath,
        });
        // Without an Engine this view never moved KTX2 decoding to the main thread.
        if (ktx2Runtime) configureKtx2DecoderRuntime(KhronosTextureContainer2, ktx2Runtime);
      })
    : null;
  onRollback(() => releaseMainThreadDecoding?.());
  // Views mounted while any Play view is live keep Play's main-thread decoding.
  const mainThreadDecoding = mainThreadDecodingViews > 0;
  configureKtx2Transcoder(KhronosTextureContainer2, options.ktx2BasePath);
  setAreaLightTableBase(options.areaLightsBasePath);
  configureGltfMeshDecoders(DracoDecoder, MeshoptCompression, {
    dracoBasePath: options.dracoBasePath,
    meshoptBasePath: options.meshoptBasePath,
    playMode: mainThreadDecoding,
  });

  const ownsEngine = !options.sharedEngine;
  /** How this view names itself in the session trail. */
  const trailView = options.playMode ? "play" : "editor view";
  const presentRtt = options.present === "rtt";
  // The visible bitmap must survive skipped/loading frames and backend RTT
  // work. Keep owned browser engines on a private constructor canvas, using
  // the same admitted native view copy as project-shared handles. The 2D
  // context is created here, before registerView, with the view attributes.
  const visibleContext = typeof canvas.getContext === "function" &&
    (options.sharedEngine || typeof document !== "undefined")
    ? canvas.getContext("2d", VIEW_CANVAS_2D_ATTRIBUTES) : null;
  const constructorCanvas = ownsEngine && visibleContext && typeof document !== "undefined"
    ? document.createElement("canvas") : canvas;
  const engine =
    options.sharedEngine ??
    newProjectEngine(constructorCanvas, options.renderSettings?.largeWorldRendering === true);
  if (ownsEngine) {
    engine.inputElement = canvas;
    onRollback(() => engine.dispose());
    onRollback(() => releaseResourceCacheForEngine(engine));
  }
  // Include utility scenes created inside helpers before those helpers return.
  const previousScenes = new Set([...engine.scenes, ...engine._virtualScenes]);
  onRollback(() => {
    const failures: unknown[] = [];
    for (const owned of [...engine.scenes, ...engine._virtualScenes]) {
      if (!previousScenes.has(owned) && !owned.isDisposed) {
        try { owned.dispose(); } catch (error) { failures.push(error); }
      }
    }
    if (failures.length) throw new AggregateError(failures, "Failed to release constructed scenes.");
  });
  const previousViews = new Map((engine.views ?? []).map((view) => [view, registeredViewIsEnabled(view)]));
  onRollback(() => {
    const failures: unknown[] = [];
    for (const view of [...(engine.views ?? [])]) {
      if (!previousViews.has(view)) {
        try { engine.unRegisterView(view.target); } catch (error) { failures.push(error); }
      }
    }
    for (const [view, enabled] of previousViews) setRegisteredViewEnabled(view, enabled);
    if (failures.length) throw new AggregateError(failures, "Failed to release constructed views.");
  });
  const previousScaling = engine.getHardwareScalingLevel();
  onRollback(() => engine.setHardwareScalingLevel(previousScaling));
  ktx2Runtime = {
    caps: engine.getCaps(),
    renderer: (
      engine as { getGlInfo?: () => { renderer?: string } }
    ).getGlInfo?.().renderer,
  };
  // Every view's draws count as drawn; Play counts what is first drawn after each world load presents.
  trackFirstDraws(engine);
  const firstDraws = options.playMode ? openFirstDrawStats(engine) : null;
  onRollback(() => firstDraws?.close());
  // World-view programs (Play and Editor on the shared Engine) outlive their view in the bounded LRU keep
  // so Play <-> Editor Stop/Restore transitions and rebuilds reuse compiled programs without re-linking.
  const stopKeepingEffects =
    !ownsEngine && !presentRtt && !options.previewLighting && (options.playMode || options.editor)
      ? keepPlayEffects(engine)
      : null;
  onRollback(() => stopKeepingEffects?.(true));
  configureKtx2DecoderRuntime(KhronosTextureContainer2, {
    mainThread: mainThreadDecoding,
    ...ktx2Runtime,
  });

  const sharedViewBlit = !presentRtt && visibleContext &&
    (options.sharedEngine || constructorCanvas !== canvas);
  // clearBeforeCopy: overlay is a 2D blit of the WebGL canvas; without a
  // clear, skipped render-on-demand frames composite additively.
  const registeredView = sharedViewBlit
    ? engine.registerView(canvas, undefined, true)
    : null;
  const releaseOffscreenDispatch = presentRtt ? retainOffscreenFrameDispatch(engine) : null;
  onRollback(() => releaseOffscreenDispatch?.());
  // Scene tabs stay mounted; Babylon _renderViews still setSize+blit every
  // enabled view. Disable them so overlay Play owns the framebuffer, and
  // re-enable only those afterwards (a hidden tab's view stays disabled).
  const heldEngineViews = registeredView && options.playMode ? holdOtherEngineViews(engine, canvas) : [];

  // Every Scene on the Engine (this one, its Scene Layers, previews) samples one environment BRDF table.
  shareEnvironmentBrdf(engine);
  const scene = new Scene(engine, SCENE_LOOKUP_MAPS);
  // The editor world view, Play and the exported player draw previous Effects while a changed variant compiles;
  // Prefab Preview (with its studio lights) waits for the new one.
  if (!presentRtt && !options.previewLighting) setSceneBindsPreviousEffects(scene);
  // Only a world view (the editor's, Play's, the player's) marches Screen-Space Shadows; previews keep them off.
  if (!presentRtt && !options.previewLighting) allowSceneScreenShadows(scene, () => !spatialEffectsUnsupported(scene));
  // Play's and the player's world view cull by occlusion while the Occlusion Culling setting is on; the editor's does not.
  if (!presentRtt && !options.previewLighting && options.playMode) allowSceneOcclusionCulling(scene, "setting");
  // A game draws the light of glowing Materials as its Scene's load decides; the editor's view from the first one on.
  if (!presentRtt && !options.previewLighting) allowEmissiveLight(scene, options.playMode ? "load" : "follow");
  // Mirrors and captures on a reduced Update Rate skip renders only in Play and the player; the editor draws them all.
  if (options.playMode) setSceneHonoursUpdateRates(scene);
  // Every view shares the same graph path for authored and selection outlines.
  // The graph owns its active queue; editor world matrices still freeze.
  // The world view draws every frame and presents only rendered ones, so it
  // reports a compile hold while its own effects still link.
  // A world view culls by occlusion while its scene does; previews never do.
  const worldRenderer = new SceneRenderCoordinator(scene, {
    compileHolds: true, occlusion: !presentRtt && !options.previewLighting,
    // A game's view only: the editor viewport's depth also holds its helper visuals.
    seedsFromSceneDepth: options.playMode === true,
    // World views (both editor viewport and Play/player) use lean render preparation.
    leanPreparation: !presentRtt && !options.previewLighting,
  });
  onRollback(() => worldRenderer.dispose());
  let disposed = false;
  let streamAdmission: ReturnType<typeof createSceneStreamAdmission> | undefined;
  let releasedHandle: Promise<void> | null = null;
  let contextLost = false;
  /**
   * While what a restored graphics context lost comes back over several frames (a layer's graph, a decal's program, a
   * Reflection Probe's capture): the time drawn since the last frame that found a program compiling or left a layer out,
   * a frame counting for at most `RESTORED_FRAME_MAX_MS`, and the frame clock at the last drawn frame (null before the
   * first). A paused view draws on until `RESTORED_CONTEXT_SETTLE_MS` passed so; null otherwise.
   */
  let restoredSettling: { drawnMs: number; lastFrame: number | null } | null = null;
  let loadGeneration = 0;
  /** The generations a context loss began: a load of the generation before one ended because of that loss. */
  const contextLossGenerations = new Set<number>();
  let worldLoading = false;
  let worldLoadId = 0;
  /**
   * Play: the loaded world draws but does not show until its game has begun, so nobody sees it as the load left it (rest
   * poses, the default camera). `begun` once `sceneBegan` came for this load: the frame that applies the pose sent before
   * it shows. A newer load covers its own world, a failed one shows none, and closing the view ends it. The view draws
   * no frame that could not lift the cover, unless a blocking load holds the game, the game waits for Scenes that stream in
   * before it begins (`held`, `sceneBeginHeld`), one of the `layers` the load began with
   * (the Scene's own, which the game waits for before it begins) still loads, or it is past `holdUntil`
   * (`performance.now()`, see `holdPictureForWorld`).
   */
  let worldCover: { sceneLoadId: number; begun: boolean; holdUntil: number; layers: Set<string>; held: boolean } | null = null;
  /**
   * The Scene's own layers (its HUD, its Layer Components' layers), which show when its world does: while the world loads or
   * waits under its cover they draw before the frame is cleared, so their programs are ready, and take no input until a
   * frame that shows them was presented. Those of a Scene the game leaves go with its world.
   */
  const worldLayers = new Set<string>();
  const worldLayersHidden = () => worldLoading || worldCover !== null;
  const layerHidden = (layerId: string) => worldLayers.has(layerId) && worldLayersHidden();
  /** Whether a frame that shows the current world load was presented, or that load failed: nothing waits for it any more. */
  let worldShownSettled = false;
  /** `whenWorldShown` callers of the current world load. */
  const worldShownWaiters: Array<() => void> = [];
  /** Whether a layer is there for the player to use: loaded, and in the presented picture where the Scene owns it. */
  const layerTakesInput = (layerId: string) => layerLoads.get(layerId)?.ready !== false &&
    !(worldLayers.has(layerId) && (worldLayersHidden() || !worldShownSettled));
  const settleWorldShown = () => {
    worldShownSettled = true;
    for (const resolve of worldShownWaiters.splice(0)) resolve();
  };
  /** The load whose world the frame being drawn shows without the cover, null for any other frame. */
  let frameShowsWorldLoad: number | null = null;
  /** The same for the last presented frame, until the Engine frame that presented it ends. */
  let presentedWorldLoad: number | null = null;
  let worldSceneAssetGuid: string | null = null;
  // A world load's model and foliage instances compile in its warm-up, under final lighting, not as they publish.
  // The editor's blocking load holds while its generation is current, Play's while its scene load is.
  let instanceCompileHold: (() => boolean) | null = null;
  holdSceneInstanceCompiles(scene, () => instanceCompileHold?.() ?? false);
  const layerLoads = new Map<string, { loadId: number; ready: boolean }>();
  type PendingPresentation = {
    promise: Promise<void>;
    resolve: () => void;
    reject: (error: Error) => void;
    /** The loading deadline: the first-frame budget, then the validated draw's completion budget. */
    timer: HeldThreadTimer;
    ready: boolean;
    attempts: number;
    rendered: boolean;
    owner?: SceneLayerLoadIdentity;
    submission: ReturnType<typeof submitPresentedFrame> | null;
    copied: boolean;
    completionStarted: boolean;
    errorsCleared: boolean;
    /** Restarts the loading deadline (progress that is not a compile: a starting-state frame). */
    restart?: () => void;
    /** The deadline found the view unable to present (hidden or resizing): its first frame once shown starts a full one. */
    waitedUnshown: boolean;
  };
  const pendingPresentations = new Map<string, PendingPresentation>();
  /**
   * Play's draw of its starting state without view culling (`starting-state-draw.ts`), in the world presentation's
   * loading frames before its first presented frame.
   */
  let startingDraw: StartingStateDraw | null = null;
  /**
   * WebGL2 Play loads: a program's first draw holds iPad WebKit and no probe sees it, so the spawn warm-up's staged
   * meshes stay, shown, until the starting-state draw has drawn them behind the loading screen
   * (`releaseStagedSpawnables`).
   */
  let releaseStagedSpawnables: (() => void) | null = null;
  const releaseStaged = () => {
    const release = releaseStagedSpawnables;
    releaseStagedSpawnables = null;
    release?.();
  };
  const endStartingDraw = () => {
    if (!startingDraw) return;
    startingDraw.cancel();
    // Its Effects go with its load: Play keeps one Scene across loads, which would otherwise keep every level's.
    startingDraw.release();
    startingDraw = null;
    particleService?.releaseSpawnableSystems();
  };
  const frameOwners = new Map<string, PendingPresentation>();
  const presentationKey = (owner?: SceneLayerLoadIdentity) => owner ? `layer:${owner.layerId}` : "world";
  /** Set by `handOverTextures`: disposal holds what this view leases for the Engine's next world view. */
  let handOverTexturesOnDispose = false;
  /** Set by `retainTexturesForNextPlay`: disposal keeps what this view leases uploaded for the Engine's next Play. */
  let retainTexturesOnDispose = false;
  /** Ends the texture handover this view claimed (`claimTextureHandover`), flushing what it left unleased. */
  let endClaimedTextureHandover: (() => void) | null = null;
  const endTextureHandover = () => {
    const end = endClaimedTextureHandover;
    endClaimedTextureHandover = null;
    end?.();
  };
  /** A superseded world load's successor still leases what a claimed handover holds. */
  const cancelPresentation = (error: Error, key?: string, superseded = false) => {
    for (const [id, pending] of pendingPresentations) {
      if (key !== undefined && id !== key) continue;
      if (id === "world") {
        endStartingDraw();
        releaseStaged();
        if (!superseded) { endTextureHandover(); settleWorldShown(); }
      }
      pendingPresentations.delete(id);
      pending.timer.cancel();
      pending.submission?.cancel();
      pending.reject(error);
    }
  };
  const expirePresentation = (key: string) => {
    const pending = pendingPresentations.get(key);
    if (!pending) return;
    cancelPresentation(withMaterialFailures(new Error(`The scene did not present a frame before the loading deadline. Ready: ${pending.ready}; draws: ${pending.attempts}; rendered: ${pending.rendered}; GPU pending: ${Boolean(pending.submission)}; copied: ${pending.copied}.`)), key);
  };
  /** Names the GPU memory the Engine held: a mobile browser loses the context under memory pressure. */
  const contextLostError = (cause?: unknown) => {
    const { bytes, textures } = estimateTextureMemory(engine);
    return new RenderingContextLostError(`Rendering context was lost during scene loading (textures held: ${textures}, about ${Math.round(bytes / 1048576)} MB).`,
      cause === undefined ? undefined : { cause });
  };
  /** Whether the graphics context went while `generation` was the current load, also once it is back; never for a load a newer one had replaced. */
  const contextWentDuring = (generation: number) => contextLossGenerations.has(generation + 1) ||
    (generation === loadGeneration && (contextLost || isEngineContextLost(engine)));
  const assertCurrent = (generation: number) => {
    // A loss begins a generation as a newer load does, so it is asked about first.
    if (!disposed && !scene.isDisposed && contextWentDuring(generation)) throw contextLostError();
    if (disposed || scene.isDisposed || generation !== loadGeneration) {
      throw new Error("Scene loading was superseded or disposed.");
    }
  };
  onRollback(() => {
    disposed = true;
    loadGeneration += 1;
    cancelPresentation(new Error("Scene construction failed."));
  });
  setSceneRenderSettings(scene, options.renderSettings ?? {});
  configureCutoutSorting(scene);
  // A Scene Layer document's view draws its 2D visuals in the background group, as Play does, in Play's paint order.
  if (options.overlayTransformBox && !options.playMode) configureOverlayPaintOrder(scene, new OverlayPaintOrder(), RENDERING_GROUP.background);
  scene.skipPointerMovePicking = true;
  scene.clearColor = options.environmentColor
    ? sceneClearColor(options.environmentColor)
    : editorClearColor(options.colorScheme ?? documentEditorColorScheme());
  if (options.playMode) {
    scene.performancePriority = ScenePerformancePriority.Intermediate;
    // Intermediate disables color clear (assumes a full-bleed skybox). Play
    // scenes often have none, so restore autoClear to avoid additive trails.
    scene.autoClear = true;
    // Intermediate also draws every mesh whatever the camera's view; Play culls the ones whose bounds hold.
    onRollback(installPlayViewCulling(scene));
    // Primitives that share geometry and Material draw as one batch of instances (`instance-pool.ts`).
    setSceneInstancing(scene, true);
    setScenePrimitiveLods(scene, true);
    configureEditorRenderingGroups(scene);
  } else {
    scene.performancePriority = ScenePerformancePriority.BackwardCompatible;
    // The editor viewport's primitives batch too: picking, visibility, Material and nav writes reach the drawn leaf.
    if (options.editor) {
      setSceneInstancing(scene, true);
      setScenePrimitiveLods(scene, true);
    }
  }
  if (options.editor && !options.playMode && options.previewLighting) {
    createPreviewLighting(scene);
  }
  if (presentRtt) {
    // RTT clear targets the preview buffer, not Scene/Play's framebuffer.
    scene.autoClear = true;
  }

  const rttPresent = presentRtt
    ? createRttCanvasPresent(scene, canvas, { name: "prefabPreview" })
    : null;
  onRollback(() => rttPresent?.dispose());

  const pointerCanvas = () => {
    if (presentRtt) {
      return (
        rttPresent?.canvasSize() ?? {
          width: Math.max(1, canvas.clientWidth || 1),
          height: Math.max(1, canvas.clientHeight || 1),
        }
      );
    }
    const rect = canvas.getBoundingClientRect();
    return {
      width: Math.max(1, rect.width || canvas.clientWidth || 1),
      height: Math.max(1, rect.height || canvas.clientHeight || 1),
    };
  };

  setupDefaultViewport(scene);

  const scheduler = new RenderScheduler();
  // A handle without a registered view draws into the same Engine frame as the
  // registered views; the sole-view gate counts it while its canvas is shown.
  const viewlessShown = registeredView ? null : () => !disposed && scheduler.isShown();
  const releaseViewless = viewlessShown ? retainViewlessRenderer(engine, viewlessShown) : null;
  onRollback(() => releaseViewless?.());
  let frameCopyReady = false;
  let frameWasLoading = false;
  const presentationStats = {
    attempted: 0, drawn: 0, repeated: 0, copied: 0, held: 0,
    preparationMs: 0, copyMs: 0,
    contextLosses: 0, contextRestorations: 0,
  };
  /** `presentationStats.held` by why the frame was held (`RenderDiagnostics.presentation.heldReasons`). */
  const heldFrames = new HeldFrameReasons();
  /** Frame failures already reported (`renderLoop`), so a failure that repeats every frame is said once. */
  const reportedFrameFailures = new Set<string>();
  /** `presentationStats.attempted` when the current view step began. */
  let attemptedAtStep = 0;
  /** `presentationStats.attempted` at the last Engine frame's end: unchanged, this view sat the Engine frame out. */
  let attemptedAtFrameEnd = 0;
  /** `samplePresentedImage` callers waiting for the next presented frame. */
  const presentedImageRequests: Array<(sample: PresentedImageSample | null) => void> = [];
  const answerPresentedImageRequests = (sample: PresentedImageSample | null) => {
    for (const resolve of presentedImageRequests.splice(0)) resolve(sample);
  };
  /** `presentedPicture` callers waiting for the next presented frame. */
  const pictureRequests: Array<(picture: Promise<Blob | null>) => void> = [];
  /** Rendered-loop passes of preparation timing left; each `renderDiagnostics()` read renews it so a closed HUD stops the timing. */
  let framePhaseLeaseFrames = 0;
  const performanceFeed = new RenderPerformanceFeed();
  const frameReportFeed = new RenderFrameReportFeed();
  let pendingFrameReportReceipt: RenderFrameReportReceipt | null = null;
  onRollback(() => frameReportFeed.cancel("Scene construction failed."));
  let pendingPerformanceReceipt: RenderPerformanceReceipt | null = null;
  let admissionPreparationMs = 0;
  onRollback(() => performanceFeed.dispose());
  const outlineHost = new SceneOutlineHost(scene, worldRenderer, () => scheduler.invalidate("selection"));
  onRollback(() => outlineHost.dispose());
  const deformerHost = new SceneDeformerHost(scene);
  onRollback(() => deformerHost.dispose());
  let lockedViewSize: { width: number; height: number } | null = null;
  /**
   * Native Resolution Scene Layers: device pixels per locked pixel the host passed with the locked size
   * (`nativeSceneLayerScale`), 1 otherwise. While Scene Layers composite, the backbuffer is the locked size times it
   * and the world draws at the locked size (`nativeScale`).
   */
  let lockedNativeScale = 1;
  /**
   * The share of the locked size the host shows it at, in CSS pixels, where the world need not draw it whole
   * (`lockedWorldScale`: Black Bars with Upscaling Smooth on a smaller screen); 1 otherwise.
   */
  let lockedShownScale = 1;
  /** Play's output settings (resolution, Black Bars, Upscaling) as the runtime last applied them. */
  let playOutput: RenderProjectSettings | null = options.playMode ? normalizeRenderProjectSettings(options.renderSettings) : null;
  /** Upscaling Pixelated draws the world at the full design size: Resolution Scale does not apply. */
  const effectiveResolution = (resolution: ResolutionQuality): ResolutionQuality =>
    pixelatedUpscaling(playOutput) ? { ...resolution, scale: 1 } : resolution;
  const scaledLockedViewSize = () => {
    if (!lockedViewSize) return null;
    const native = nativeScale();
    // Exact whole multiples: the world's output scale divides them back to the locked size.
    if (native > 1) return { width: lockedViewSize.width * native, height: lockedViewSize.height * native };
    return scaledOutputSize(lockedViewSize.width, lockedViewSize.height, 1 / engine.getHardwareScalingLevel());
  };
  /**
   * Play's world scale: the `HardwareScalingController` level (Resolution
   * Scale or Engine Settings). Without Scene Layers it is the
   * Engine's level, so the backbuffer is the world's size, as in the editor.
   * With Scene Layers (`composited`) the backbuffer is the full output, the
   * view's device pixels or the locked resolution, for the layers, and the
   * world renders at its own scale inside its graph (`setSceneOutputScale`),
   * whose output pass fills the backbuffer.
   */
  let worldLevel = options.hardwareScalingLevel ?? 1;
  let composited = false;
  let shownLevel = { asked: 1, width: 0, height: 0, level: 1 };
  /**
   * `worldLevel`, or, over a locked size shown smaller, the level that draws what is shown at it: at whole pixels on
   * both sides, so cameras keep the locked size's aspect.
   */
  const drawnLevel = () => {
    if (!lockedViewSize || lockedShownScale >= 1) return worldLevel;
    const asked = lockedShownScale / worldLevel, { width, height } = lockedViewSize;
    if (shownLevel.asked !== asked || shownLevel.width !== width || shownLevel.height !== height)
      shownLevel = { asked, width, height, level: 1 / wholeAspectScale(lockedViewSize, asked) };
    return shownLevel.level;
  };
  /**
   * Native Resolution Scene Layers in effect: the backbuffer's device pixels per locked pixel while Scene Layers
   * composite over a locked size, else 1. Without layers nothing needs the device pixels, so the backbuffer stays the
   * locked size as it is with the setting off.
   */
  const nativeScale = () => composited && lockedViewSize ? lockedNativeScale : 1;
  /**
   * Debug (`scenelayers off`): Play composites no Scene Layer, so the backbuffer is the world's size again and every
   * pass that ran at the device's resolution for the layers (their draws, the upscale to the output) is gone.
   */
  let layersHidden = false;
  /**
   * A Scene Layer's editor view draws at its canvas's device pixels and full
   * quality: its own level is 1 / the pixel ratio whatever the Engine-wide
   * level, and its scaling controller never writes the Engine's.
   */
  const fullQuality = options.fullQuality === true && !options.playMode && !presentRtt;
  if (fullQuality) {
    pinFullRenderQuality(scene);
    // Nor does it plan the world's effects or Anti-Aliasing: it draws as Play draws a layer, which neither reaches.
    excludeSceneSpatialEffects(scene);
    excludeSceneWorldPostEffects(scene);
  }
  /**
   * A 2D editor view with Pixel-Perfect Mode (`EditorTools.setPixelPerfect`) draws at device pixels too, so the
   * browser never resamples it, at its own level only: quality and the other views of the Engine are unchanged.
   */
  let devicePixels = false;
  /**
   * An editor view that draws its world as Pixel Art draws at device pixels as well: a game pixel is a whole number of
   * them, and the browser resamples nothing. Play's backbuffer is `syncPlayOutput`'s.
   */
  let pixelArtView = false;
  const deviceView = () => fullQuality || devicePixels || pixelArtView;
  const devicePixelRatio = () => canvas.ownerDocument?.defaultView?.devicePixelRatio || 1;
  const viewLevel = () => deviceView()
    ? 1 / devicePixelRatio()
    : engine.getHardwareScalingLevel();
  const fullQualityResize = () => {
    if (!viewCanvasHasLayoutBox(canvas)) return;
    const css = cssCanvasPixelSize(canvas);
    const level = viewLevel();
    const width = Math.max(1, Math.floor(css.width / level)), height = Math.max(1, Math.floor(css.height / level));
    if (engine.getRenderWidth(true) !== width || engine.getRenderHeight(true) !== height) engine.setSize(width, height);
  };
  const playPixelRatio = () => lockedViewSize ? 1 : canvas.ownerDocument?.defaultView?.devicePixelRatio || 1;
  /**
   * A locked size drawn as Pixel Art is fitted into its box with hard pixels, whatever Upscaling says: fitted smoothly,
   * every game pixel's edge would blur. The canvas's `image-rendering` is its host's (`presentedFramebufferStyle`), so
   * the override is marked important: what the host writes next replaces it whole, and the next frame takes it over
   * again. `hostFit` is the host's value to put back, null while nothing is overridden.
   */
  let hostFit: string | null = null;
  const syncHardPixelFit = (hard: boolean) => {
    const style = canvas.style as CSSStyleDeclaration | undefined;
    if (typeof style?.setProperty !== "function") return;
    const ours = style.getPropertyPriority("image-rendering") === "important";
    if (hard) {
      if (ours) return;
      hostFit = style.getPropertyValue("image-rendering");
      style.setProperty("image-rendering", "pixelated", "important");
    } else if (hostFit !== null) {
      if (ours) {
        if (hostFit) style.setProperty("image-rendering", hostFit);
        else style.removeProperty("image-rendering");
      }
      hostFit = null;
    }
  };
  const syncPlayOutput = () => {
    if (!options.playMode || presentRtt) return;
    const ratio = playPixelRatio();
    // Pixel Art keeps the backbuffer at the output's real pixels as Scene Layers do (device pixels, or the locked
    // size's), since a game pixel is a whole number of them. The world's scale is then no longer its size, which the
    // picture's grid decides, but what the same view would draw without Pixel Art, which the grid's samples stay within.
    const pixelArt = scenePixelArt(scene) !== null;
    setPixelArtTextures(engine, scene, pixelArt);
    // Left out for lack of render memory, the view draws its samples smoothly enlarged, as a plain view at their size
    // would: the fitting is the host's then.
    const drawn = pixelArt && !sceneRenderTargetShortfalls(scene).some(({ features }) => features.includes("pixelArt"));
    syncHardPixelFit(drawn && lockedViewSize !== null);
    const full = composited || pixelArt;
    // The Engine level maps CSS pixels onto the backbuffer, which picking reads.
    const level = full ? 1 / ratio : drawnLevel();
    if (engine.getHardwareScalingLevel() !== level) engine.setHardwareScalingLevel(level);
    // Native Resolution Scene Layers: the world draws at the locked size and its output pass enlarges it to the
    // device-pixel backbuffer by a whole multiple, nearest-neighbour, as CSS `image-rendering: pixelated` did.
    const native = nativeScale();
    setSceneOutputScale(scene, full ? 1 / (drawnLevel() * ratio * native) : 1, { nearest: native > 1 });
  };
  /** An editor view follows its Scene into and out of Pixel Art (`pixelArtView`): the backbuffer's size and what its world may cost. */
  const syncEditorPixelArt = () => {
    if (options.playMode || presentRtt || fullQuality || !registeredView) return;
    const next = scenePixelArt(scene) !== null;
    setPixelArtTextures(engine, scene, next);
    if (next !== pixelArtView) {
      pixelArtView = next;
      // A backbuffer floored from fractional device pixels is stretched by under a pixel: never smoothed.
      if (canvas.style) canvas.style.imageRendering = next || devicePixels ? "pixelated" : "";
      resize();
    }
    // What the view draws without Pixel Art: its CSS pixels at the Engine's level.
    setSceneOutputScale(scene, next ? viewLevel() / engine.getHardwareScalingLevel() : 1);
  };
  /**
   * A Play with its own Engine follows its Scene into and out of Pixel Art between frames (a script, a console command,
   * a Scene that overrides the project), as a registered view does at its admission: the backbuffer is the output's
   * real pixels while the mode draws, and the world's size without.
   */
  let playPixelArt = false;
  const syncPlayPixelArt = () => {
    if (!options.playMode || presentRtt) return;
    const next = scenePixelArt(scene) !== null;
    if (next === playPixelArt) return;
    playPixelArt = next;
    syncPlayOutput();
    // A locked size is resized by `syncLockedViewSize`, which follows.
    if (!lockedViewSize) resize();
  };
  const syncLockedViewSize = () => {
    const size = scaledLockedViewSize();
    if (size && (engine.getRenderWidth(true) !== size.width || engine.getRenderHeight(true) !== size.height)) engine.setSize(size.width, size.height);
  };
  let runtimeScalability: RuntimeScalability | undefined;
  let lastScalabilityStatus: ScalabilityAcknowledgement | undefined;
  // While a presentation fence is outstanding, no loading work may touch the GL
  // context: the strict readiness probe finalises effects, a retry draw queues
  // more driver compiles, and each synchronous query waits behind all of them.
  const presentationFenceWaiting = () => {
    for (const pending of pendingPresentations.values()) if (pending.submission?.fenceWaiting()) return true;
    return false;
  };
  const hasLoadingFrame = () => {
    if (presentationFenceWaiting()) return false;
    for (const pending of pendingPresentations.values()) {
      if (!pending.copied && presentationReady(pending)) return scheduler.canPresentLoadingFrame();
    }
    return false;
  };
  const hasPendingOwners = () => {
    if (worldLoading) return true;
    for (const layer of layerLoads.values()) if (!layer.ready) return true;
    return false;
  };
  const hasReadyContent = () => !worldLoading || (sceneLayerCompositor?.layers().some((layer) => layerLoads.get(layer.layerId)?.ready !== false) ?? false);
  // renderLoop passes the loading permit it already evaluated for this frame.
  const frameBackpressure = engineFrameBackpressure(engine);
  /** Whether a debug command of this view changed the Engine, which is the project's and outlives Play. */
  let engineDebugged = false;
  /** What the console changes lasts for the session. The probes go first: one that runs holds the frame limit and puts back what it found. */
  const restoreEngineDebug = () => {
    if (!engineDebugged) return;
    existingGpuProbe(engine)?.off();
    existingGpuProbe(engine)?.setLoad(0);
    existingGpuBusyProbe(engine)?.stop();
    setDiscardSamples(engine, true);
    frameBackpressure.setMode(DEFAULT_FRAMES_IN_FLIGHT);
  };
  /** Work that needs this view's frames at its full cap (Half Rate When Idle): loading, recordings, captures, readbacks. */
  const noteFrameDemand = () => {
    if (worldLoading || pendingPresentations.size > 0 || hasPendingOwners() || performanceFeed.active || frameReportFeed.active ||
      presentedImageRequests.length > 0) scheduler.noteActivity();
  };
  /** Frames of Play and of an idle editor view that repeat the last one, which submit nothing (`repeated-frames.ts`); null without WebGL2. */
  const followedContext = (options.playMode || options.editor) && !presentRtt && "webGLVersion" in engine && engine.webGLVersion === 2
    ? (engine as unknown as { _gl?: object })._gl ?? null : null;
  const repeatedFrames = followedContext ? new RepeatedFrames(followedContext, engine as unknown as RepeatedFramesEngine) : null;
  /** Whether the view's frames may be followed: Play's always, an editor's while it idles, so an edit never pays for it. */
  const mayRepeat = (now: number) => repeatedFrames !== null && (options.playMode === true || scheduler.isIdle(now));
  onRollback(() => repeatedFrames?.release());
  // A resize empties the drawing buffer, also one to the size it has, so the next frame must reach it.
  const repeatedFramesResize = repeatedFrames ? engine.onResizeObservable.add(() => repeatedFrames.release()) : null;
  onRollback(() => engine.onResizeObservable.remove(repeatedFramesResize));
  /** Whether the current view step's frame repeated the last one: its canvas already shows it. */
  let stepRepeated = false;
  /** Debug (`renderreset idle`): until then the view renders nothing, so the GPU idles with no resource changed. */
  let idleUntil = 0;
  /**
   * Play: the loaded world waits under its cover for the pose its game begins with, so a frame drawn now would take the
   * shown picture (a loading screen its game already removed) away with no world in its place. A blocking load started in
   * Begin Play keeps the game from beginning, and has a loading screen of its own to draw, so the picture waits only
   * before and after it.
   */
  const holdsPictureForWorld = () => worldCover !== null && !worldLoading && !sceneStreamingPaused && !worldCover.held &&
    !(worldCover.begun && appliedSnapshotIdentity) && performance.now() < worldCover.holdUntil && !worldLayersLoading();
  const worldLayersLoading = () => {
    for (const layerId of worldCover?.layers ?? []) if (layerLoads.get(layerId)?.ready === false) return true;
    return false;
  };
  /**
   * Starts the guard's time, as the last thing known to keep the game from beginning ends: the world or a layer of its
   * Scene presented, a blocking load settled, or the page, whose game stood still while hidden, shows again.
   */
  const holdPictureForWorld = () => {
    if (worldCover && !worldLoading) worldCover.holdUntil = performance.now() + WORLD_COVER_GUARD_MS;
  };
  /**
   * A Scene Layer went while the world is still covered. It may be the loading screen, of a game that took longer than the
   * guard to load: the picture is held anew, before a frame draws without it (during a blocking load, from that load's
   * end). Not when a lost context took the picture.
   */
  const holdPictureOfRemovedLayer = () => {
    if (worldCover?.holdUntil !== -Infinity) holdPictureForWorld();
  };
  const shouldRenderFrame = (now: number, loadingFrame?: boolean) => {
    if (now < idleUntil) return false;
    // Debug (`gpuprobe serial`): the probe renders its frames one at a time, each after the GPU finished the last.
    if (existingGpuProbe(engine)?.holding) return false;
    noteFrameDemand();
    return (worldLoading || runtimeScalability?.canPresent !== false) && !rttPresent?.isPresenting() && ((loadingFrame ?? hasLoadingFrame()) || (hasReadyContent() &&
      (hasPendingOwners() ? scheduler.shouldRenderReadyOwners(now, performance.now()) : scheduler.shouldRender(now, false, performance.now())))) &&
      // Last, so the scheduler still reads each check, and takes the time held here for no long frame.
      !holdsPictureForWorld();
  };
  /** Whether this view's canvas had a layout box at its last admission. */
  let laidOut = true;
  let onBlack = false;
  const releaseViewAdmission = registeredView ? admitRegisteredViewFrames(engine, registeredView, () =>
    {
      if (disposed || contextLost) return false;
      const preparationStart = performanceFeed.active ? performance.now() : 0;
      streamAdmission?.sync();
      if (!worldLoading) runtimeScalability?.advance();
      // Prepare against this view's private-buffer dimensions before Babylon
      // resizes its visible canvas. A pending graph must retain that bitmap.
      const css = cssCanvasPixelSize(canvas);
      syncPlayOutput();
      syncEditorPixelArt();
      const scale = viewLevel();
      const locked = scaledLockedViewSize();
      const size = locked ?? {
        width: Math.max(1, Math.floor(css.width / scale)),
        height: Math.max(1, Math.floor(css.height / scale)),
      };
      // A canvas with no layout box (a hidden dock tab) has nothing to present, yet the scheduler only learns
      // that from an IntersectionObserver callback a frame or more later. Until then, `css` floors to 1×1:
      // neither resize the shared Engine to that for it nor draw it, since a 1×1 frame re-plans the graph
      // (the water scene copy is off at that size) and compiles the variants it then draws. Direct
      // presentation does not count such a view either.
      const noLayout = !locked && !viewCanvasHasLayoutBox(canvas);
      if (!noLayout && scheduler.canPresentLoadingFrame()) {
        // Shown again: a first frame whose deadline found the view hidden gets a full budget from now.
        for (const pending of pendingPresentations.values()) {
          if (!pending.waitedUnshown) continue;
          pending.waitedUnshown = false;
          pending.restart?.();
        }
      }
      // A Simulation behind another editor tab keeps running, so a Scene Layer it creates starts without a drawn frame.
      if (!viewCanvasHasLayoutBox(canvas))
        for (const [key, pending] of pendingPresentations) if (pending.owner && !pending.submission) settlePresentation(key, pending);
      if (noLayout) laidOut = false;
      else if (!laidOut) {
        // Shown again (a dock tab reselected): `resize` skipped this view while hidden, so size the backbuffer, fit
        // the cameras and ask for a fresh frame now, before it draws, not when a resize observer reports back.
        laidOut = true;
        if (!locked) {
          resize();
          scheduler.invalidate("camera");
        }
      }
      if (!noLayout && (engine.getRenderWidth(true) !== size.width || engine.getRenderHeight(true) !== size.height)) {
        engine.setSize(size.width, size.height);
        // Another view of the Engine drew since this one: a camera or Scene Layer made meanwhile was fitted to its size.
        fitCamerasToOutput();
      }
      admittedSnapshot = prepareSnapshot();
      snapshotAdmitted = true;
      const loadingFrame = !noLayout && hasLoadingFrame();
      const admitted = !noLayout && shouldRenderFrame(frameClockMs(), loadingFrame) && frameBackpressure.admit(loadingFrame);
      if (performanceFeed.active) admissionPreparationMs = performance.now() - preparationStart;
      return admitted;
    }, {
      begin: () => { frameCopyReady = false; stepRepeated = false; attemptedAtStep = presentationStats.attempted; },
      canCopy: () => frameCopyReady && !disposed && !contextLost,
      // renderLoop counts an attempt once it passes shouldRenderFrame, before it touches the framebuffer.
      dirty: () => presentationStats.attempted !== attemptedAtStep && !stepRepeated,
      // A session created with `presentViewsDirectly` presents directly (the editor's project Engine, the exported
      // player's and Preview Build's); an Engine this view created for itself keeps copying into its view canvas.
      allowDirect: () => directViewPresentationAllowed(engine),
      // Play, which draws every frame, holds its image only before a frame it holds back (`holdPresentedImage` below).
      // So does an idle editor view: a copy after each frame would be a frame of its own to the GPU.
      holdsLazily: () => options.playMode === true || mayRepeat(frameClockMs()),
      copied: (milliseconds) => {
        if (!onBlack) {
          // A picture can be see-through, as a Post-Process Material leaves its own alpha: black lies behind it in every
          // view and every game, as behind the Engine's canvas where that one shows it, never the color of the page or
          // the editor. Before the first picture that color shows.
          onBlack = true;
          canvas.style.backgroundColor = "#000";
        }
        presentationStats.copyMs = milliseconds;
        acknowledgeFrameCopy(undefined, pendingPerformanceReceipt, milliseconds);
      },
    }) : null;
  onRollback(() => releaseViewAdmission?.());
  if (options.editor) {
    scheduler.setAlwaysRender(true);
  }
  // Half Rate When Idle applies to editor views only (the editor turns it on); their input and camera motion are
  // activity. Play holds a render lease and never halves.
  const editorActivity = options.editor === true && !options.playMode;
  const cameraMoved = editorActivity ? createCameraMotionProbe() : null;
  const viewFrames = editorActivity ? new ViewFrames(() => scheduler.noteActivity()) : null;
  const releaseViewInput = editorActivity ? observeViewInput(canvas, () => scheduler.noteActivity()) : null;
  onRollback(() => releaseViewInput?.());
  if (options.frameCap !== undefined) {
    scheduler.setFrameCap(options.frameCap);
  }
  const releasePlayLoop = options.playMode
    ? scheduler.acquireContinuous("play")
    : null;
  onRollback(() => releasePlayLoop?.());
  const sharedCache = resourceCacheForEngine(engine);
  const cacheBinding = bindResourceCacheToHandle(sharedCache);
  const resourceCache = cacheBinding.cache;
  const nativePreparation = nativePreparationForEngine(engine);
  onRollback(() => cacheBinding.dispose());
  onRollback(() => { if (!scene.isDisposed) scene.dispose(); });
  // A view that drew its world as Pixel Art no longer asks the Engine's textures for it.
  scene.onDisposeObservable.addOnce(() => setPixelArtTextures(engine, scene, false));
  const audioService = options.playMode
    ? new AudioService({
        backend: createPlayAudioBackend(options.audioBackend),
        onDiagnostic: options.onAudioDiagnostic,
        assetName: options.assetName,
        onVoiceEnded: options.onAudioVoiceEnded,
        onAssetReady: options.onAudioAssetReady,
        loadSourceBytes: options.loadAudioSourceBytes,
        resolveStreamUrl: options.resolveAudioStreamUrl,
        prepareAsset: options.prepareAudioAsset,
        preparation: nativePreparation,
      })
    : null;
  onRollback(() => audioService?.dispose());
  if (audioService) {
    if (options.audioLibrary) audioService.setLibrary(options.audioLibrary);
    for (const [guid, bytes] of options.audioBytes ?? []) {
      audioService.setSourceBytes(guid, bytes);
    }
    if (options.audioReverbBytes) {
      audioService.setReverbField(options.audioReverbBytes);
    }
    if (options.audioProjectSettings) {
      audioService.setProjectAudioSettings(options.audioProjectSettings);
    }
  }
  const settingsLevel = options.hardwareScalingLevel ?? 1;
  const scaling = new HardwareScalingController(engine, {
    initialLevel: settingsLevel,
    apply: options.playMode && !presentRtt ? (level) => {
      worldLevel = level;
      syncPlayOutput();
    } : (level) => {
      // A device-pixel view (a Scene Layer tab, a Pixel-Perfect 2D view) never writes the Engine-wide level.
      if (!deviceView()) engine.setHardwareScalingLevel(level);
    },
  });
  const snapshots = new SnapshotSampler(INITIAL_SNAPSHOT_CAPACITY);
  const binding: SnapshotSceneBinding = createSnapshotSceneBinding();
  let gameInputEnabled = true;
  let simulationEditMode = false;
  let callerPaused = false;
  let gameTimePaused = false;
  const acceptsGameInput = () => !disposed && gameInputEnabled && !simulationEditMode && !binding.paused;
  if (options.playMode) streamAdmission = createSceneStreamAdmission(scene, binding);
  onRollback(() => streamAdmission?.clear());
  onRollback(() => disposeSnapshotBinding(binding));
  if (options.playMode && options.onRagdollPoseCaptured) {
    binding.ragdoll = new RagdollPoseController(binding, options.onRagdollPoseCaptured, () => scheduler.invalidate("snapshot"));
    scene.onAfterAnimationsObservable.add(() => {
      binding.ragdoll?.update();
      updateBoneAttachments(binding);
    });
  }
  binding.tilemaps = options.tilemapPayloads;
  binding.waters = options.waterPayloads;
  if (options.playMode) setSceneWaterTime(scene, 0);
  binding.tilesets = options.tilesetPayloads;
  binding.pixelsPerUnit = options.pixelsPerUnit;
  binding.sortingLayers = options.sortingLayers;
  binding.pixelPerfect = options.pixelPerfect === true;
  // Play looks through the main Scene's Layer Camera until a camera actor is possessed.
  const worldLayerCamera = options.playMode ? createWorldLayerCamera(scene) : null;
  binding.layerCamera = worldLayerCamera?.camera ?? null;
  /**
   * The main Scene's Layer Camera between its last two script poses, each at the pose time of the tick that moved it
   * (`sceneCamera.poseTimeMs`): frames show it at the time they show the actors (`SnapshotSampler.shownPoseTime`), so
   * the view and what it frames move together. A pose with no time, other bounds, or far from the last shows at once.
   */
  const layerCameraFrom: LayerCameraState = { x: 0, y: 0, rotation: 0, zoom: 1 };
  const layerCameraTo: LayerCameraState = { x: 0, y: 0, rotation: 0, zoom: 1 };
  const layerCameraShown: LayerCameraState = { x: 0, y: 0, rotation: 0, zoom: 1 };
  let layerCameraFromTime = 0;
  let layerCameraToTime = 0;
  let layerCameraBounds = { width: 0, height: 0 };
  const setLayerCamera = (camera: LayerCameraState, bounds: { width: number; height: number }, poseTimeMs: number) => {
    const continuous = poseTimeMs > 0 && layerCameraToTime > 0 && poseTimeMs > layerCameraToTime
      && poseTimeMs - layerCameraToTime <= LAYER_CAMERA_MAX_SPAN_MS
      && bounds.width === layerCameraBounds.width && bounds.height === layerCameraBounds.height;
    Object.assign(layerCameraFrom, continuous ? layerCameraTo : camera);
    layerCameraFromTime = continuous ? layerCameraToTime : poseTimeMs;
    Object.assign(layerCameraTo, camera);
    layerCameraToTime = poseTimeMs;
    layerCameraBounds = { width: bounds.width, height: bounds.height };
    worldLayerCamera?.set(camera, bounds);
  };
  /** Tile animation time per snapshot frame (`tilemapAnimationTime`), shown at the poses' time. */
  const tilemapTimes = new FramePairedValue();
  const shownFrames = { from: 0, to: 0, fraction: 1 };
  /**
   * What the worker sends once per tick for a snapshot frame and the renderer draws by time, shown where this frame
   * shows the poses (`SnapshotSampler.shownFrames`): the water clock (Simulation Time, waves under floating bodies)
   * and tile animation. Runs after the frame's apply, which pairs them with the applied snapshot.
   */
  const presentFrameClocks = () => {
    snapshots.shownFrames(shownFrames);
    if (shownFrames.fraction === 1 && shownFrames.from === shownFrames.to) return;
    presentSceneWaterFrames(scene, shownFrames.from, shownFrames.to, shownFrames.fraction);
    const tileScenes = binding.tilemapAnimationScenes;
    if (!tilemapTimes.empty && tileScenes && tileScenes.size > 0) {
      const elapsedMs = tilemapTimes.shown(shownFrames.from, shownFrames.to, shownFrames.fraction);
      binding.tilemapAnimationTimeMs = elapsedMs;
      for (const animationScene of tileScenes) updateSceneTilemapAnimations(animationScene, elapsedMs);
    }
  };
  /** Pose the Layer Camera at the time this frame shows; it holds its set pose when nothing is shown between poses. */
  const presentLayerCamera = () => {
    if (!worldLayerCamera || layerCameraFromTime <= 0 || layerCameraFromTime >= layerCameraToTime) return;
    const shown = snapshots.shownPoseTime;
    if (shown <= 0) return;
    const span = layerCameraToTime - layerCameraFromTime;
    const t = Math.min(1, Math.max(0, (shown - layerCameraFromTime) / span));
    layerCameraShown.x = layerCameraFrom.x + (layerCameraTo.x - layerCameraFrom.x) * t;
    layerCameraShown.y = layerCameraFrom.y + (layerCameraTo.y - layerCameraFrom.y) * t;
    layerCameraShown.rotation = layerCameraFrom.rotation + (layerCameraTo.rotation - layerCameraFrom.rotation) * t;
    layerCameraShown.zoom = layerCameraFrom.zoom + (layerCameraTo.zoom - layerCameraFrom.zoom) * t;
    worldLayerCamera.show(layerCameraShown);
  };
  if (worldLayerCamera) scene.activeCamera = worldLayerCamera.camera;
  const fitWorldLayerCamera = () =>
    worldLayerCamera?.fit(cameraRenderAspect(engine.getRenderWidth(), engine.getRenderHeight()), sceneCameraLensExtent(scene));
  fitWorldLayerCamera();
  /** Refits the Scene's cameras and Scene Layers to the backbuffer's size as it is now. */
  const fitCamerasToOutput = () => {
    sceneLayerCompositor?.resize(true);
    refreshAuthoredCameraLenses(scene);
    fitWorldLayerCamera();
    syncPixelMatchedCameras();
  };
  if (options.nearestTextures !== undefined) setNearestTextures(engine, options.nearestTextures);
  if (options.textureSamplers) setTextureSamplers(engine, options.textureSamplers);
  // The Engine's other views (the editor's settings) switch it too: this view redraws with the new sampling.
  let textureSamplersChanged: (() => void) | null = null;
  const releaseNearestTextures = observeNearestTextures(engine, (assets) => {
    if (assets) textureSamplersChanged?.();
    syncPixelMatchedCameras();
    scheduler.invalidate("asset");
  });
  onRollback(releaseNearestTextures);
  binding.spritePayloads = options.spritePayloads;
  binding.spriteAnimations = options.spriteAnimations;
  binding.textureBytes = installTextureBytes(options.textureBytes);
  binding.renderTargets = options.renderTargets;
  binding.renderTargetTextures = options.renderTargetTextures;
  const renderTargetCaptures = sceneRenderTargetCaptures(scene);
  renderTargetCaptures.setAssets(binding.renderTargets, binding.renderTargetTextures);
  // High and Full Quality captures draw the scene's gameplay outlines, never the editor selection.
  renderTargetCaptures.setOutlines((renderer, includes) => outlineHost.attachCaptureView(renderer, includes));
  const captureActorSlots = new Map<number, string>();
  const runtimeActorIdentities = new Map<number, import("@haptic/bridge").RuntimeObjectIdentity>();
  const runtimeComponentTokens = new Map<number, Map<string, number>>();
  binding.areaEmissions = options.areaEmissions;
  binding.texturePixelSizes = options.texturePixelSizes;
  binding.fontFacetypeBytes = options.fontFacetypeBytes;
  binding.fontMsdfJson = options.fontMsdfJson;
  binding.fontMsdfPng = installTextureBytes(options.fontMsdfPng);
  // The world view that follows a released one on this Engine (Play after the editor's, the editor's after Play's)
  // claims the textures it held as soon as it installs its texture sources: at construction when its options carry
  // them, else at its first asset install. What it does not name is flushed before it allocates anything.
  const sharesWorldViewHandover = !ownsEngine && !presentRtt && !options.previewLighting && (options.editor === true || options.playMode === true);
  let textureHandoverClaimable = sharesWorldViewHandover;
  const claimTextureHandover = () => {
    if (!textureHandoverClaimable) return;
    textureHandoverClaimable = false;
    endClaimedTextureHandover = sharedCache.claimHandover([binding.textureBytes, binding.fontMsdfPng]);
  };
  if (options.textureBytes) claimTextureHandover();
  binding.fontDefaultGuid = options.fontDefaultGuid;
  binding.fontCssStack = options.fontCssStack;
  binding.fontCssStackByGuid = options.fontCssStackByGuid;
  binding.fontPixelSize = options.fontPixelSize;
  binding.fontPixelSizeByGuid = options.fontPixelSizeByGuid;
  const fontRegistry = new FontRegistry(undefined, { parkOnDispose: sharesWorldViewHandover });
  onRollback(() => fontRegistry.dispose());
  binding.modelBytes = options.modelBytes;
  binding.modelSources = installModelSources(options);
  binding.modelPayloads = options.modelPayloads;
  binding.modelClipAnimationGuids = options.modelClipAnimationGuids;
  binding.retargetAnimationLoads = options.retargetAnimationLoads;
  binding.resourceCache = resourceCache;
  binding.slotAnimReady = () => {
    appliedSnapshotIdentity = null;
    scheduler.invalidate("snapshot");
  };

  let runtimeTransformTools: RuntimeTransformToolsOwner | null = null;
  let runtimeTransformToolsEnabled = false;
  onRollback(() => runtimeTransformTools?.dispose());
  const playFreeCam: PlayFreeCamController | null = options.playMode
    ? createPlayFreeCamController(scene, {
        binding,
        mode: options.viewportMode ?? "3d",
        onChanged: () => {
          if (gameTimePaused) scheduler.requestPausedFrame();
          else scheduler.invalidate("camera");
        },
      })
    : null;
  onRollback(() => playFreeCam?.dispose());
  // Assigned once SceneLayer picking exists; a HUD control keeps its drag.
  let overlayBlocksPointer: (canvasX: number, canvasY: number, finger: boolean) => boolean = () => false;
  const playFreeCamInput: PlayFreeCamInputHandle | null = playFreeCam
    ? attachPlayFreeCamInput(canvas, playFreeCam, {
        mode: options.viewportMode ?? "3d",
        blockPointer: (x, y, finger) => (runtimeTransformTools?.blocksCameraPointer(x, y) ?? false) || overlayBlocksPointer(x, y, finger),
      })
    : null;
  onRollback(() => playFreeCamInput?.dispose());
  const playViz: PlayConsoleVizController | null = options.playMode
    ? createPlayConsoleViz(scene, {
        navBlockers: options.navBlockers,
        layerScene: (layerId) => sceneLayerCompositor?.layers().find((layer) => layer.layerId === layerId)?.scene,
      })
    : null;
  onRollback(() => playViz?.dispose());
  const playDebugDraw: PlayDebugDrawController | null = options.playMode
    ? createPlayDebugDraw(scene)
    : null;
  onRollback(() => playDebugDraw?.dispose());

  const materialDocuments = new Map<string, MaterialDocument>(
    options.materialDocuments ?? [],
  );
  const materialFunctions = new Map<string, MaterialFunctionDocument>(
    options.materialFunctions ?? [],
  );
  // The library memoizes lowered plans per functions record identity; every
  // accepted installMaterialDocuments replaces it.
  let materialFunctionRecord = Object.fromEntries(materialFunctions);
  /** Materials that failed to compile since the world last presented: a possible cause when a load or a presentation then fails. */
  const failedMaterials = new Map<string, readonly MaterialDiagnostic[]>();
  const materialFailure = (guid: string, diagnostics: readonly MaterialDiagnostic[], document = materialDocuments.get(guid)) => {
    const name = options.assetName?.(guid);
    return materialFailureMessage(name === undefined ? `Material ${guid}` : `Material "${name}"`, diagnostics, document, materialFunctionRecord);
  };
  /**
   * A failed load's or presentation's error, followed by the Materials that failed to compile before it. The error
   * itself leads: it may have another cause (a model, a lost context), which the Materials must not hide.
   */
  const withMaterialFailures = (error: unknown): Error => {
    const failure = error instanceof Error ? error : new Error(String(error));
    // An error that names the Material's failure already needs no second copy.
    const causes = [...failedMaterials].map(([guid, diagnostics]) => materialFailure(guid, diagnostics)).filter((cause) => !failure.message.includes(cause));
    if (!causes.length) return failure;
    return new Error(`${failure.message.replace(/\.$/, "")}. Failed to compile earlier: ${causes.join(". ")}`, { cause: failure });
  };
  const reportMaterialDiagnostic = (diagnostic: MaterialDiagnostic, assetGuid: string) => {
    const named = options.assetName?.(assetGuid) !== undefined;
    options.onMaterialDiagnostic?.(named ? { ...diagnostic, message: materialFailure(assetGuid, [diagnostic]) } : diagnostic, assetGuid);
  };
  /** The documents whose failure was reported: a Material is reported once, however many objects draw with it. */
  const reportedMaterials = new Map<string, string>();
  const materialDocumentSignatures = new WeakMap<object, string>();
  const documentJsonSignature = (doc: object): string => {
    let cached = materialDocumentSignatures.get(doc);
    if (cached === undefined) {
      cached = JSON.stringify(doc);
      materialDocumentSignatures.set(doc, cached);
    }
    return cached;
  };
  const editingMaterialGuids = new Set<string>();
  const freezeLibraryMaterials = (): void => {
    if (options.playMode) return;
    applyEditorMaterialFreeze(scene, editingMaterialGuids);
  };
  // Play reads its own session's global parameter values; editor views read the defaults.
  const globalParameterSession = options.playMode ? new GlobalParameterSession() : null;
  const globalParameters = globalParameterSession ?? globalParameterDefaults;
  // Uniforms read the values when they bind, so a change only needs a frame.
  const stopGlobalParameterRedraw = globalParameters.subscribe(() => scheduler.invalidate("asset"));
  const releaseGlobalParameters = () => { stopGlobalParameterRedraw(); globalParameterSession?.dispose(); };
  onRollback(releaseGlobalParameters);
  const materialLibrary = new MaterialLibrary({
    globalParameters,
    isCubeTexture: (guid) => { const source = binding.textureBytes?.get(guid); return source !== undefined && environmentContainer(source) !== null; },
    // A Render Target Texture is one texture whatever its asset says (`RenderTargetCaptures.acquireTexture`).
    textureIdentity: (guid) => { if (binding.renderTargetTextures?.has(guid)) return "renderTargetTexture"; const source = binding.textureBytes?.get(guid); return source ? `${assetByteFingerprint(source)}${textureSamplerIdentity(engine, guid)}` : undefined; },
    functions: () => materialFunctionRecord,
    acquireTexture: (guid, consumerScene, read) => {
      if (binding.renderTargetTextures?.has(guid)) {
        return renderTargetCaptures.acquireTexture(guid, consumerScene);
      }
      const bytes = binding.textureBytes?.get(guid);
      if (!bytes) return null;
      // A Scene Layer whose Materials sample textures draws them as without Pixel Art (`setPixelArtTextureFilter`).
      noteSceneMaterialTextures(consumerScene);
      return acquireMaterialTexture(resourceCache, guid, engine, bytes, materialTextureSampling(read));
    },
    textureReady: (guid, read) => {
      if (binding.renderTargetTextures?.has(guid)) return false;
      const bytes = binding.textureBytes?.get(guid);
      return bytes !== undefined && ResourceCache.hasReadyTexture(sharedCache, guid, engine, bytes, assetTextureSampling(engine, guid, materialTextureSampling(read)));
    },
    onTextureError: reportMaterialDiagnostic,
    warmReplacement: (materialScene, material) => warmDecalMaterials(materialScene, [material]),
    onMaterialFailure: (assetGuid, diagnostics) => {
      // Only a compile failure is kept as a possible cause: a missing Texture or a cancelled build is none.
      failedMaterials.set(assetGuid, diagnostics);
      // Decals hold the Material themselves: they ask again, for the checkerboard.
      refreshDecalMaterials(scene);
      scheduler.invalidate("asset");
      // Its shading variants and its Scenes (each Scene Layer's) fail apart: the first one's errors stand for all.
      const document = materialDocuments.get(assetGuid);
      const signature = document ? documentJsonSignature(document) : "";
      if (reportedMaterials.get(assetGuid) === signature) return;
      reportedMaterials.set(assetGuid, signature);
      for (const diagnostic of diagnostics) reportMaterialDiagnostic(diagnostic, assetGuid);
    },
    onMaterialReady: (materialScene, assetGuid) => {
      failedMaterials.delete(assetGuid);
      // Babylon completes deferred post-process effects on the attached pass.
      // Rebuilding here releases the ready material and starts compilation again.
      // Only the editor actors that resolved this Material are rebound.
      if (materialScene === scene) editorSync?.refreshMaterialsCoalesced(assetGuid);
      else layerPreviewsRef.current?.refreshMaterial(materialScene, assetGuid);
      // A published generation replaces the one the decals drew (disposed with its predecessor's last reference).
      refreshDecalMaterials(materialScene);
      for (const root of binding.meshes.values()) {
        if (root.getScene() === materialScene) { refreshText2DMaterials(root, binding); refreshJoystick2DMaterials(root, binding); refreshUIControl2DMaterials(root, binding); }
      }
      scheduler.invalidate("asset");
    },
  });
  onRollback(() => materialLibrary.dispose());
  const runtimeMaterialEdits = new RuntimeMaterialEditOwner(binding, materialLibrary);
  let finalAuthoringDrain: AbortController | null = null;
  onRollback(() => runtimeMaterialEdits.dispose());
  binding.resolveMaterial = (guid, options) => {
    const host = options?.scene ?? scene;
    const document = materialDocuments.get(guid);
    if (!document) return null;
    if (host === scene && document.emitLight?.enabled) noteLateEmissiveLight(guid);
    return materialLibrary.resolve(host, guid, document, options);
  };
  /** Once a game: a script brought the first Material with Emit Light after the Scene had loaded without one. */
  let lateEmissiveLight = false;
  const noteLateEmissiveLight = (guid: string) => {
    if (!options.playMode || worldLoading || worldLoadId === 0 || lateEmissiveLight || emissiveLightPrepared(scene)) return;
    lateEmissiveLight = true;
    reportMaterialDiagnostic({
      code: "material.emitLight.late", severity: "warning",
      message: "It has Emit Light on, but the Scene loaded without such a Material, so it glows and lights nothing. Place an object that uses one in the Scene, or spawn its Class with Preload Class on.",
    }, guid);
  };
  /** Once for each Material: it reads too many textures to take the light of glowing Materials as well. */
  const crowdedMaterials = new Set<string>();
  const reportMaterialsWithoutEmissiveLight = () => {
    if (!emissiveLightPrepared(scene) || !sceneRenderingSettings(scene).emissiveLight) return;
    for (const [guid, document] of materialDocuments) {
      if ((document.domain !== "surface" && document.domain !== "landscape" && document.domain !== "decal") || document.shadingModel === "unlit" || crowdedMaterials.has(guid)) continue;
      const material = binding.resolveMaterial?.(guid), past = material ? texturesPastEmissiveLight(material) : 0;
      if (!past) continue;
      crowdedMaterials.add(guid);
      const units = Number(material!.metadata.textureUnits);
      reportMaterialDiagnostic({
        code: "material.emitLight.textures", severity: "warning",
        message: `It reads ${units} textures, so it takes no light from Materials with Emit Light on: beside that light a Material has room for ${units - past}.`,
      }, guid);
    }
  };
  binding.releaseMaterialInstance = (key, assetGuid) =>
    materialLibrary.releaseInstance(key, assetGuid);
  binding.setMaterialInstanceParameter = (guid, options, name, value) =>
    materialLibrary.setParameter(options.scene, guid, name, value, options);
  binding.validateMaterialParameter = (guid, name, value) => {
    const document = materialDocuments.get(guid);
    return (
      !!document && materialLibrary.acceptsParameter(document, name, value)
    );
  };

  const particleService = options.playMode
    ? new ParticleService({
        scene,
        acquireMaterial: (guid, owner) => {
          const document = materialDocuments.get(guid);
          return document ? acquireParticleMaterial(materialLibrary, guid, document, owner) : null;
        },
        resolveEmitter: (slotId) => binding.meshes.get(slotId) ?? null,
        slotHidden: (slotId) => isPlaySlotHidden(binding, slotId),
        slotPosed: (slotId) => binding.liveSlots.has(slotId),
        acquireTexture: (guid) => {
          const bytes = binding.textureBytes?.get(guid);
          return bytes ? acquireMaterialTexture(resourceCache, guid, engine, bytes, { readable: true }) : null;
        },
        acquireModelGeometry: (guid) => {
          const source = binding.modelSources?.get(guid);
          return source ? Promise.all([source.arrayBuffer(), gltfGeometryDecodersReady()])
            .then(([buffer]) => cookComplexCollisionMesh(new Uint8Array(buffer), binding.modelPayloads?.get(guid))) : null;
        },
        onDiagnostic: options.onParticleDiagnostic,
        assetName: options.assetName,
        onPlaybackEnded: options.onParticlePlaybackEnded,
        sortingLayers: () => binding.sortingLayers,
        globalParameters,
      })
    : null;
  onRollback(() => particleService?.dispose());
  // One adapter per binding, shared by every animState replay: sprite sources
  // are read when a clip resolves, so applying a command allocates no host.
  const animHostOptions = (onMissingClip?: MissingAnimClipHandler): NonNullable<Parameters<typeof sceneAnimHostFromBinding>[1]> => ({
    get spritePayloads() { return binding.spritePayloads ?? options.spritePayloads; },
    get spriteAnimations() { return binding.spriteAnimations ?? options.spriteAnimations; },
    applyTexture: (mesh, guid) => applyAlbedoTexture(mesh, mesh.getScene(), guid, binding),
    onMissingClip,
  });
  const animHost = sceneAnimHostFromBinding(binding, animHostOptions());
  // Once per slot and clip for this Play session. A model whose clips are still loading is not
  // reported, so it does not use up the warning.
  const warnMissingClip = onceMissingClip((info) =>
    console.warn(`[render] ${commandSources.actorName(info.slotId) ?? `Slot ${info.slotId}`} has no ${info.clipKind} clip${info.clipName ? ` "${info.clipName}"` : ""} to show`));
  const animHostReportingMissing = sceneAnimHostFromBinding(binding, animHostOptions((info) => {
    const clips = binding.slotPoseClips?.get(info.slotId);
    if (info.clipKind === "animation" && (!clips || clips.length === 0)) return;
    // A clip loaded since the slot's Model was built (Play Slot Animation loads one on demand) binds once it is
    // built again; until then the slot keeps its pose and the clip is not missing.
    if (info.clipKind === "animation" && rebuildSlotForLoadedClip(binding, info.slotId, info.clipAssetGuid)) return true;
    warnMissingClip(info);
  }));
  // Each slot's latest animation state is posed before the next snapshot is applied and before each render, and an
  // unseen When Visible actor's waits until a camera can see it.
  const animVisibility = new AnimVisibilityGate(
    scene,
    binding,
    (command) => applyAnimStateToScene(animHostReportingMissing, command),
    options.onAnimVisibility,
  );
  // Registered with insertFirst after SceneRenderCoordinator so animations pose before updatePoseBounds and culling.
  scene.onBeforeRenderObservable.add(() => animVisibility.flush(), undefined, true);
  // Visuals adopted outside a snapshot apply get their slots' render transforms before the world and its layers draw.
  scene.onBeforeRenderObservable.add(() => { if (hasPlayRenderTransforms(binding)) syncPlayRenderTransforms(binding); });
  // Play world sprites batch into persistent thin-instanced quads, flushed after animVisibility and LayerImageAtlas.
  // Simulation Edit's transform tools pick and outline meshes, which a batch's sprites are not, and
  // `worlddebug spritebatching off` sizes what batching saves: both eject every sprite to a quad of its own (the
  // picture unchanged) and batch none built while they last.
  let spriteBatching = false;
  const syncWorldSpriteBatching = () => {
    const batch = !!options.playMode && !worldDebugOff(scene, "spritebatching") &&
      !(runtimeTransformTools && runtimeTransformToolsEnabled && simulationEditMode);
    if (batch === spriteBatching) return;
    spriteBatching = batch;
    if (!batch) ejectAllPlaySprites(binding);
    setSceneWorldSpriteBatching(scene, batch);
    scheduler.invalidate("asset");
  };
  syncWorldSpriteBatching();
  // Many actors place their feet each frame: they share one snapshot of the meshes' world bounds, dropped before each
  // render (after the flush above).
  shareFootPlacementBounds(scene);
  binding.slotVisualReady = (slotId, successor) => {
    // Move emitter nodes before recursive retirement of the old visual root.
    particleService?.bindSlot(slotId, successor);
    queueMicrotask(() => {
      if (successor.isDisposed() || binding.meshes.get(slotId) !== successor) return;
      appliedSnapshotIdentity = null;
      const pending = binding.pendingAnimState?.get(slotId);
      if (pending) applyAnimStateToScene(animHost, pending);
      scheduler.invalidate("snapshot");
    });
  };

  if (particleService && options.particleLibrary) {
    particleService.setLibrary(options.particleLibrary);
  }

  let postProcessingEnabled = options.postProcessingEnabled !== false;
  let postProcessStack = normalizePostProcessStack(
    options.postProcessStack ?? [],
  );
  const postProcessParameters = new PostProcessParameterState();
  let attachedStack: AttachedPostProcessStack | null = null;
  let materialDocumentsKey = "";
  let materialRevision = 0;
  let appliedPostProcessKey: string | undefined;
  let appliedPostProcessCamera: Camera | null = null;
  // Every retired native stack generation stays tracked until actual release,
  // not just the one current at teardown.
  const nativeRetirement = new PostProcessRetirement();
  const retireAttachedStack = () => {
    const stack = attachedStack;
    attachedStack = null;
    if (!stack) return;
    try {
      stack.dispose();
    } finally {
      nativeRetirement.add(stack);
    }
  };
  onRollback(retireAttachedStack);

  // Full Quality captures run the scene view's stack, with the parameter
  // writes made so far; later writes reach both through the parameter command.
  const attachCapturePostProcess = (camera: Camera | null, resolutionScale: number) => renderTargetCaptures.setPostProcess(
    postProcessingEnabled && camera ? (renderer, captureCamera) => renderer.attachPostProcess({
      scene, camera: captureCamera, library: materialLibrary, stack: postProcessParameters.effective(postProcessStack),
      documentFor: (guid) => materialDocuments.get(guid) ?? null, resolutionScale,
    }) : null);
  const rebuildPostProcessStack = () => {
    const camera = scene.activeCamera;
    const stack = postProcessParameters.effective(postProcessStack);
    const resolutionScale = fullQuality ? 1 : resolveSceneRenderingQuality(scene).postprocessing.resolutionScale;
    const key = JSON.stringify([postProcessingEnabled, stack, resolutionScale, materialRevision]);
    if (key === appliedPostProcessKey && camera === appliedPostProcessCamera) return;
    retireAttachedStack();
    appliedPostProcessKey = key;
    appliedPostProcessCamera = camera;
    attachCapturePostProcess(camera, resolutionScale);
    if (!postProcessingEnabled || !camera) return;
    attachedStack = worldRenderer.attachPostProcess({
      scene,
      camera,
      library: materialLibrary,
      stack,
      documentFor: (guid) => materialDocuments.get(guid) ?? null,
      resolutionScale,
      onDiagnostic: (diagnostic) => options.onPostProcessDiagnostic?.(diagnostic),
    });
  };
  /** `RenderDiagnostics.settings`: what the Feature Test Check's Breakdown and Profile steps change, as effective now. */
  const breakdownSettings = (): Record<string, string> => {
    const quality = resolveSceneRenderingQuality(scene);
    const { antiAliasing, occlusionCulling } = sceneRenderingSettings(scene);
    return {
      ...qualitySettingsFingerprint({ ...quality, water: sceneWaterQualityDeviceClamp(scene).quality }, { antiAliasing, occlusionCulling }),
      "post.samples": String(sceneMultisampleCount(scene)),
      "post.enabled": String(postProcessingEnabled),
      captures: renderTargetCaptures.isEveryFrameSuspended() ? "suspended" : "on",
      "water.debug": waterDebugFingerprint(scene),
      "world.debug": worldDebugFingerprint(scene),
      "gpu.debug": gpuDebugFingerprint(scene),
      "shadows.debug": shadowDebugFingerprint(scene),
      // Engine-wide and kept across Play sessions, so a change that is not undone shows.
      "presentation.framesInFlight": String(frameBackpressure.mode),
      // Engine-wide too: whether a frame's last multisampled resolve discards the samples (`discardsamples`).
      "msaa.discard": discardsSamples(engine) ? "on" : "off",
      // Whether Play composites its Scene Layers (`scenelayers`).
      layers: layersHidden ? "hidden" : "shown",
      // Where the effect chain's upscale ends (`fsrdebug output`): the output (the device's resolution) or the view's size.
      "upscale.output": sceneRenderingSettings(scene).fsrOutputAtView ? "view" : "device",
      // Whether a Scene Layer drawn over the world clears depth and stencil first (`layerdebug clears`).
      "layers.clears": sceneLayerCompositor?.depthClears === false ? "off" : "on",
      // Whether a layer leaves out a depth-stencil clear the backbuffer already holds (`layerdebug skipclears`).
      "layers.skipclears": sceneLayerCompositor?.skipClears === false ? "off" : "on",
      // Whether one draw of a layer samples several textures (`layerdebug mixtextures`).
      "layers.mixtextures": sceneLayerCompositor?.mixTextures ? "on" : "off",
    };
  };
  // `postprocessing off` stops drawing the post-processing passes' programs and the Material variants they draw; they
  // are held (`holdCompiledEffects`) until the view presents ready with post-processing on again, so turning it back on
  // links none of them again.
  let postProcessingPrograms: { release: () => void; releaseWhenReady: boolean } | null = null;
  const releasePostProcessingPrograms = () => {
    const held = postProcessingPrograms;
    postProcessingPrograms = null;
    held?.release();
  };
  onRollback(releasePostProcessingPrograms);
  const setPostProcessingEnabled = (enabled: boolean) => {
    // Unchanged: no stack rebuild (the Breakdown's add-one base turns it off again after every step).
    if (postProcessingEnabled === enabled) return;
    if (enabled) {
      if (postProcessingPrograms) postProcessingPrograms.releaseWhenReady = true;
    } else if (postProcessingPrograms) postProcessingPrograms.releaseWhenReady = false;
    else postProcessingPrograms = { release: holdCompiledEffects(engine), releaseWhenReady: false };
    postProcessingEnabled = enabled;
    setSceneEffectsEnabled(scene, enabled);
    rebuildPostProcessStack();
    sceneLayerCompositor?.refreshPostProcess();
    scheduler.invalidate("asset");
  };

  let appliedQuality: ReturnType<typeof resolveRenderingQuality> | undefined;
  let appliedEffectsKey: string | undefined;
  let appliedWaterRevision: number | undefined;
  let appliedProject: unknown;
  let appliedSceneOverrides: unknown;
  let appliedSessionOverrides: unknown;
  let appliedRuntimeOverrides: unknown;
  let appliedLocalOverrides: unknown;
  /** From the start, before anything is acquired: a change during the first load counts too. */
  let appliedMaterialQuality: QualityLevel = sceneMaterialQuality(scene);
  /** The level changed, and Materials that hold a Quality Switch may still be built for the one before. */
  let materialQualityStale = false;
  /** Has one more Material follow the level. A build is JavaScript, which a frame has room for once (`refreshQuality`). */
  const followMaterialQuality = () => {
    const quality = sceneMaterialQuality(scene);
    if (quality !== appliedMaterialQuality) {
      materialQualityStale = true;
      appliedMaterialQuality = quality;
      if (postProcessStack.some(({ materialGuid }) => {
        const document = materialDocuments.get(materialGuid);
        return document !== undefined && materialLibrary.followsQuality(scene, document);
      })) {
        if (!attachedStack || attachedStack.refreshMaterials())
          attachCapturePostProcess(scene.activeCamera, fullQuality ? 1 : resolveSceneRenderingQuality(scene).postprocessing.resolutionScale);
        else {
          materialRevision += 1;
          rebuildPostProcessStack();
        }
      }
    }
    if (!materialQualityStale) return;
    materialQualityStale = materialLibrary.refreshQuality() || particleService?.refreshMaterials(quality) === true;
    freezeLibraryMaterials();
    scheduler.invalidate("asset");
  };
  const applyTextureAnisotropy = (texture: BaseTexture) => {
    const anisotropy = fullQuality ? sceneRenderingSettings(scene).textureAnisotropy : appliedQuality?.textures.anisotropy ?? 4;
    applyMaterialTextureAnisotropy(texture, Math.min(anisotropy, engine.getCaps().maxAnisotropy ?? 1));
  };
  const applyQualitySettings = (state: ReturnType<typeof sceneRenderingSettings>) => {
    if (appliedRuntimeOverrides === state.runtimeOverrides && appliedProject === state.project && appliedSceneOverrides === state.shadowOverrides && appliedSessionOverrides === state.qualityOverrides && appliedLocalOverrides === state.localQualityOverrides) return;
    appliedRuntimeOverrides = state.runtimeOverrides;
    appliedProject = state.project;
    appliedSceneOverrides = state.shadowOverrides;
    appliedSessionOverrides = state.qualityOverrides;
    appliedLocalOverrides = state.localQualityOverrides;
    const quality = resolveSceneRenderingQuality(scene);
    const previous = appliedQuality;
    appliedQuality = quality;
    // By value: a level label alone (Custom, then the level again) changes nothing drawn, so it must not reapply the
    // Resolution Scale over a level set since (Engine Settings), which would rebuild the view's graph at another size.
    if (qualityValuesKey(previous?.resolution) !== qualityValuesKey(quality.resolution)) {
      scaling.configureQuality(effectiveResolution(quality.resolution));
      syncLockedViewSize();
    }
    if (qualityValuesKey(previous?.textures) !== qualityValuesKey(quality.textures)) {
      resourceCache.setByteCeiling(quality.textures.byteBudget);
      for (const texture of scene.textures) applyTextureAnisotropy(texture);
    }
    if (previous && previous.postprocessing.resolutionScale !== quality.postprocessing.resolutionScale) {
      rebuildPostProcessStack();
    }
  };
  const applyRenderingQuality = () => {
    const state = sceneRenderingSettings(scene);
    applyQualitySettings(state);
    void followEmissiveLightQuality(scene).catch((error: unknown) => console.warn(`[render] Emissive light could not load: ${String(error)}`));
    // Fog Volume presence, a published LUT and the effects toggle replan the
    // effects key without touching the quality inputs compared above.
    const effectsKey = state.effectsKey;
    if (appliedEffectsKey !== undefined && appliedEffectsKey !== effectsKey) {
      rebuildPostProcessStack();
      worldRenderer.invalidate();
    }
    appliedEffectsKey = effectsKey;
    // Each forward graph re-plans its water-owned passes (scene copy, planar,
    // FFT) when the revision it was built for is stale; this supersedes a
    // world preparation that is already under way.
    const waterRevision = sceneWaterQualityRevision(scene);
    if (appliedWaterRevision !== undefined && appliedWaterRevision !== waterRevision)
      worldRenderer.invalidate();
    appliedWaterRevision = waterRevision;
    followMaterialQuality();
  };
  // Apply at the host boundary below, never inside Scene.render.
  scene.onNewTextureAddedObservable.add(applyTextureAnisotropy);

  /**
   * The Play output in design pixels (`sceneLayerOutputDesignSize`): a pixelated framebuffer extended past the design
   * size is itself in design pixels; any other output is the design resolution widened to its aspect, so a high-density
   * window shows design pixels, not device pixels.
   */
  const sceneLayerOutput = () => {
    const resolution = sceneLayerDesignResolution(playOutput);
    const extended = pixelatedExtend(playOutput) && lockedViewSize !== null;
    return sceneLayerOutputDesignSize(
      resolution,
      extended ? lockedViewSize! : { width: Math.max(1, engine.getRenderWidth(true)), height: Math.max(1, engine.getRenderHeight(true)) },
      extended,
    );
  };
  const sceneLayerCompositor = options.playMode
    ? new SceneLayerCompositor({
        engine,
        // Layer units are design pixels: the screen is the output in design pixels.
        screen: sceneLayerOutput,
        onLayerView: (layerId, view) => options.onSceneLayerView?.(layerId, view),
        // Post-Processing Panels draw the meshes of their content actors' slots.
        slotRoot: (slotId) => binding.meshes.get(slotId),
        // Layer Components show from their component's node in the world, through the camera the world draws with.
        worldScene: scene,
        worldCamera: () => scene.frameGraph?.findMainCamera() ?? scene.activeCamera,
        hostNode: (slotId, componentId) => isSceneStreamSlotPending(scene, slotId) || isPlaySlotHidden(binding, slotId)
          ? null : meshForPlayComponent(binding, slotId, componentId),
        postProcessingEnabled: () => postProcessingEnabled,
        // Native Resolution Scene Layers: Screen Layer Components stay on the enlarged world's pixel grid.
        worldPixelGrid: () => nativeScale(),
        // Bitmap 2D Text in a layer rasterises at the locked multiple; not `nativeScale`, which waits for the first layer
        // to composite, after that layer's first text build.
        layerGlyphRasterScale: () => lockedNativeScale,
        // Upscaling Pixelated shows each framebuffer pixel as a square; Native Resolution Scene Layers draw at the device's
        // pixels instead, but not the world, nor a World Layer Component in it.
        enlargedPixels: (worldHost) => pixelatedUpscaling(playOutput) && (worldHost || lockedNativeScale === 1),
        isLayerReady: (layerId) => layerLoads.get(layerId)?.ready !== false,
        isLayerHidden: layerHidden,
        takesInput: layerTakesInput,
        // The Scene Layer post-processing passes' Scene follows the world's settings and keeps full quality, as layer Scenes do.
        preparePostProcessScene: (layerScene) => {
          followSceneRenderSettings(layerScene, scene);
          pinFullRenderQuality(layerScene);
        },
        attachLayerPostProcess: (layer, stack, renderer) => {
          return renderer.attachPostProcess({
            scene: layer.scene,
            camera: layer.camera,
            library: materialLibrary,
            stack: normalizePostProcessStack(stack),
            // Scene Layers keep full quality: their passes never follow the Post-Processing tier.
            resolutionScale: 1,
            documentFor: (guid) => materialDocuments.get(guid) ?? null,
            onDiagnostic: (diagnostic) =>
              options.onPostProcessDiagnostic?.(diagnostic),
          });
        },
      })
    : null;
  onRollback(() => sceneLayerCompositor?.dispose());
  /**
   * Play's orthographic cameras are pixel-matched with Pixel-Perfect Mode and Nearest Texture Filtering
   * (`pixel-matched-camera.ts`), over the same output in design pixels the Scene Layers fill, so world and layers agree.
   */
  const syncPixelMatchedCameras = () => {
    if (!options.playMode) return;
    const ppu = resolvePixelsPerUnit(binding.pixelsPerUnit);
    const lens = binding.pixelPerfect && nearestTexturesEnabled(engine)
      ? { design: sceneLayerDesignResolution(playOutput), output: sceneLayerOutput(), pixelsPerUnit: ppu }
      : null;
    worldLayerCamera?.pixelMatch(lens);
    setScenePixelMatchedLens(scene, lens);
  };
  syncPixelMatchedCameras();
  binding.sceneForSlot = (slotId) =>
    sceneLayerCompositor?.sceneForSlot(slotId) ?? null;
  binding.isOverlaySlot = (slotId) =>
    sceneLayerCompositor?.layerIdForSlot(slotId) != null;
  particleService?.setSceneForSlot(
    (slotId) => binding.isOverlaySlot?.(slotId)
      ? sceneLayerCompositor?.sceneForSlot(slotId) ?? null
      : scene,
  );
  const pendingOverlayAssign = new Map<
    number,
    Extract<CommandMessage, { type: "assignMesh" }>
  >();
  const commandSources = new CommandSourcePreparation({ onError: (error) => console.warn(`[render] ${error.message}`) });
  let applyingPreparedCommand = false;
  const worldPlaySlots = new Set<number>();
  const syncOverlaySlot = (slotId: number) => {
    if (!sceneLayerCompositor) return;
    const overlayScene = sceneLayerCompositor.sceneForSlot(slotId);
    if (!overlayScene) return;
    const pending = pendingOverlayAssign.get(slotId);
    if (pending) {
      applyAssignMesh(overlayScene, binding, pending);
      pendingOverlayAssign.delete(slotId);
    } else {
      migratePlaySlotVisual(overlayScene, binding, slotId);
    }
    disposeWorldOverlayLeftovers(scene, slotId);
    particleService?.bindSlot(slotId, binding.meshes.get(slotId) ?? null);
  };
  const syncOverlayLayer = (layerId: string) => {
    if (!sceneLayerCompositor) return;
    for (const slotId of sceneLayerCompositor.slotIdsForLayer(layerId)) {
      syncOverlaySlot(slotId);
    }
  };
  const overlayPointerState = createOverlayPointerState();
  const joysticks = new Joystick2DInput(
    id => !layerTakesInput(id) ? undefined : sceneLayerCompositor?.layers().find(layer => layer.layerId === id),
    pointerCanvas,
    (controlId, value) => options.onTouchAxis?.(controlId, value),
  );
  onRollback(() => joysticks.reset());
  const uiControls = new UIControls2DInput(
    () => (sceneLayerCompositor?.layers() ?? []).filter(layer => layerLoads.get(layer.layerId)?.ready !== false),
    pointerCanvas,
    event => { options.onSceneLayerControl?.(event); scheduler.invalidate("selection"); },
    canvas,
    options.onSceneLayerFocusNavigate,
    layerTakesInput,
  );
  onRollback(() => uiControls.reset());
  /** Lets go of every stick, control and scroll drag the player can no longer use: each frame, and at once where frames wait or a layer goes. */
  const refreshLayerInput = () => {
    joysticks.refresh();
    uiControls.refresh();
    refreshScrollDrag();
  };
  const overlayLayouts = new OverlayLayoutRenderer(id => sceneLayerCompositor?.layers().find(layer => layer.layerId === id)?.scene);
  onRollback(() => overlayLayouts.dispose());
  const playCursor = options.playMode ? attachPlayCursor(canvas) : null;
  onRollback(() => playCursor?.dispose());
  /** Let go by a pause, but not by a blocking load or a compile hold, after which play goes on as it was. */
  const mouseLock = options.playMode ? createPlayMouseLock({
    canvas,
    takesInput: () => !disposed && gameInputEnabled && !simulationEditMode && !callerPaused && !gameTimePaused && !playFreeCam?.enabled(),
    onLocked: () => releaseMouse(),
  }) : null;
  onRollback(() => mouseLock?.dispose());

  const notifyOverlayResize = () => {
    if (!sceneLayerCompositor) return;
    const output = sceneLayerOutput();
    const canvasSize = pointerCanvas();
    options.onSceneLayerResize?.({
      outputWidth: output.width,
      outputHeight: output.height,
      canvasWidth: canvasSize.width,
      canvasHeight: canvasSize.height,
      safeAreaInsets: sceneLayerSafeAreaInsets(canvas),
    });
  };
  notifyOverlayResize();

  const overlayPointerWalk = (canvasX: number, canvasY: number, finger: boolean) => {
    if (!sceneLayerCompositor || !acceptsGameInput()) return null;
    const mapped = mapCanvasPointer(scene, canvasX, canvasY, pointerCanvas());
    const canvasSize = pointerCanvas();
    return walkOverlayPointerHits(
      sceneLayerCompositor.pickHits(mapped.x, mapped.y, {
        minTargetPx: finger ? options.touchMinTargetPx ?? 44 : 0,
        canvasCssHeight: canvasSize.height,
      }),
    );
  };
  /** A blocking HUD hit owns the pointer, as it does for world input. */
  overlayBlocksPointer = (canvasX, canvasY, finger) => overlayPointerWalk(canvasX, canvasY, finger)?.blocked ?? false;

  const dispatchOverlayPointer = (
    phase: OverlayPointerPhase,
    canvasX: number,
    canvasY: number,
    pointerId: number,
    finger: boolean,
  ): boolean => {
    const walked = overlayPointerWalk(canvasX, canvasY, finger);
    if (!walked) return false;
    if (phase === "down" && !binding.paused) {
      if (uiControls.down(pointerId, walked.targets, canvasX, canvasY)) return true;
      if (joysticks.down(pointerId, walked.targets, canvasX, canvasY)) return true;
    }
    const events = applyOverlayPointer(
      overlayPointerState,
      phase,
      walked.targets,
      pointerId,
    );
    for (const event of events) {
      options.onSceneLayerPointer?.(event);
    }
    return walked.blocked;
  };

  const rebuildIfActiveCameraChanged = (
    previous: typeof scene.activeCamera,
  ) => {
    if (scene.activeCamera === previous) return;
    rebuildPostProcessStack();
  };

  /**
   * After the free camera turned on or off (the console's `setFreeCam` or Simulation): the post-process stack follows
   * the camera that now draws, the next snapshot applies again and a frame is drawn, even while game time is paused.
   */
  const afterPlayFreeCamToggle = (previous: typeof scene.activeCamera) => {
    // It takes the mouse from the game.
    mouseLock?.sync();
    appliedSnapshotIdentity = null;
    rebuildIfActiveCameraChanged(previous);
    if (gameTimePaused) scheduler.requestPausedFrame();
    else scheduler.invalidate("camera");
  };

  /**
   * Play Camera Shake on the world view: the camera the frame graph draws through (blends included), never the
   * free camera, which stays steady for inspection.
   */
  const worldShake = options.playMode ? new CameraShakeView(scene, () => {
    const camera = scene.frameGraph?.findMainCamera() ?? scene.activeCamera;
    return camera && camera.name !== PLAY_FREE_CAM_NAME ? camera : null;
  }) : null;
  // Portals move the drawn camera last, past its shake, and first among the observers that ask what it sees.
  const playPortals = options.playMode ? new PlayPortals(scene, binding, snapshots, () => worldShake?.apply(), options.onPortalsInView && {
    // What a free camera flies past brings no Scene.
    counts: (camera) => camera.name !== PLAY_FREE_CAM_NAME, report: options.onPortalsInView,
  }) : null;
  // Every orthographic 2D view (the editor's 2D camera, the Layer Camera, a 2D Scene's orthographic camera actor) draws
  // with its near and far planes fitted to the Scene's content, so no Z-Order is clipped. Added after the shake's, so
  // the fit holds the view as this draw shakes it, and before the drawn view's report, which carries the fitted planes.
  const releaseDepthFit = fitOrthographicDepthBeforeRender(scene, () => scene.frameGraph?.findMainCamera() ?? scene.activeCamera);
  // Added after the shake's, so it reads the camera as this draw shakes it.
  const drawnViews = options.playMode && options.onGameView ? new DrawnCameraViewReporter(options.onGameView) : null;
  const drawnViewObserver = drawnViews ? scene.onBeforeRenderObservable.add(() => {
    const slotId = binding.possessedCameraSlotId;
    const camera = scene.frameGraph?.findMainCamera() ?? scene.activeCamera;
    // The Layer Camera's view is the game's own; the free camera takes no game input.
    if (slotId === null || !camera || camera.name === PLAY_FREE_CAM_NAME) return;
    const update = () => drawnViews.update(camera, slotId);
    if (playPortals) playPortals.withGameCamera(update);
    else update();
  }) : null;
  // Inside Frustum: after each world render, the watched components against the camera the game draws through (the
  // game's own while the free camera looks, which takes no game input).
  const insideFrustum = options.playMode && options.onInsideFrustum ? new InsideFrustumWatches(binding, () => {
    const camera = scene.frameGraph?.findMainCamera() ?? scene.activeCamera;
    return camera && camera.name === PLAY_FREE_CAM_NAME ? resolvePlayGameCamera(scene, binding) : camera;
  }, options.onInsideFrustum) : null;
  const insideFrustumObserver = insideFrustum ? scene.onAfterRenderObservable.add(() => insideFrustum.flush()) : null;

  /** A running Possess Camera With Blend and the time of the last frame it advanced on. */
  let viewBlend: { blend: ViewBlend; lastFrame: number | null } | null = null;
  /** Advances the view blend by the time since the last rendered frame; at its end the game camera takes the view. */
  const stepViewBlend = (now: number) => {
    if (!viewBlend) return;
    const dt = viewBlend.lastFrame === null ? 0 : (now - viewBlend.lastFrame) / 1000;
    viewBlend.lastFrame = now;
    if (viewBlend.blend.update(dt, resolvePlayGameCamera(scene, binding))) {
      scheduler.invalidate("camera");
      return;
    }
    const previous = scene.activeCamera;
    const ended = viewBlend.blend;
    viewBlend = null;
    ended.dispose();
    // Another camera that took the view (the free camera) keeps it; otherwise the game camera returns.
    if (!scene.activeCamera) refreshPlayActiveCamera(scene, binding);
    rebuildIfActiveCameraChanged(previous);
    scheduler.invalidate("camera");
  };

  const viewportShading = options.editor && editorFeatures
    ? editorFeatures.createViewportShading(scene)
    : null;
  // Set once the editor tools exist; an apply can finish before then.
  const editorToolsRef: { current: EditorTools | null } = { current: null };
  // Layer Components' previews of their sources: offscreen 2D Scenes drawn into targets the viewport's quads sample.
  const layerPreviewsRef: { current: EditorLayerPreviews | null } = { current: null };
  const editorSync = options.editor && editorFeatures
    ? editorFeatures.createSceneSync(scene, scheduler, {
        layerPreviewTexture: (properties) => layerPreviewsRef.current?.texture(properties) ?? null,
        resolveMaterial: (guid, options) => binding.resolveMaterial?.(guid, options) ?? null,
        releaseMaterialInstance: (key, guid) => binding.releaseMaterialInstance?.(key, guid),
        validateMaterialParameter: (guid, name, value) => binding.validateMaterialParameter?.(guid, name, value) ?? false,
        onAfterApply: () => {
          viewportShading?.apply(); syncEditorDeformers(); syncEditorOutlines(); syncEditorFogVolumes(); syncEditorDecals();
          editorToolsRef.current?.refreshSelectionGizmo();
        },
      })
    : null;
  onRollback(() => editorSync?.dispose());
  const layerPreviews = editorSync && editorFeatures
    ? editorFeatures.createLayerPreviews(engine, () => editorSync.meshAssets(), () => scheduler.invalidate("asset"), {
        resolveMaterial: (guid, options) => binding.resolveMaterial?.(guid, options) ?? null,
        releaseMaterialInstance: (key, guid) => binding.releaseMaterialInstance?.(key, guid),
        validateMaterialParameter: (guid, name, value) => binding.validateMaterialParameter?.(guid, name, value) ?? false,
      })
    : null;
  layerPreviewsRef.current = layerPreviews;
  onRollback(() => layerPreviews?.dispose());
  const syncEditorDeformers = () => {
    const data = editorSync?.serializedScene();
    if (!editorSync || !data) return;
    // Mark every boundary before resolving cages: attached components/actors
    // remain separate deformation owners, even if they have no deformer.
    for (const actor of data.actors) {
      const root = editorSync.meshForActor(actor.id);
      if (root) markLatticeComponentRoot(root);
      for (const target of editorSync.visualComponentRootsForActor(actor.id)) markLatticeComponentRoot(target);
    }
    for (const actor of data.actors) {
      const bindings = deformerBindings(actor.id, actor.components);
      // A deformer reads its target's own vertices, which a pool group's batch does not have: a pooled target leaves
      // the pool first, as in Play (`play-visual-bindings.ts`).
      for (const binding of bindings) {
        const target = binding.enabled ? editorSync.meshForComponent(actor.id, binding.targetMeshComponentId) : null;
        if (target) ejectPooledLeaf(target);
      }
      deformerHost.setActor(actor.id, bindings, (id) => editorSync.meshForComponent(actor.id, id), true);
    }
    deformerHost.retainActors(new Set(data.actors.map((actor) => actor.id)));
  };
  const syncEditorOutlines = () => {
    const data = editorSync?.serializedScene();
    if (!editorSync || !data) return;
    outlineHost.replaceActors(data.actors.map((actor) => ({ id: actor.id,
      meshes: editorSync.visualMeshesForActor(actor.id), bindings: outlineBindings(actor.id, actor.components) })));
    outlineHost.refreshSettings();
  };
  const editorFogActors = new Set<string>();
  const syncEditorFogVolumes = () => {
    const data = editorSync?.serializedScene();
    if (!editorSync || !data) return;
    const retained = new Set<string>();
    for (const actor of data.actors) {
      const root = editorSync.meshForActor(actor.id);
      const volumes = actor.visible ? fogVolumeBindings(actor.components) : [];
      if (root && volumes.length) {
        upsertFogVolumes(scene, actor.id, root, volumes);
        retained.add(actor.id);
      }
    }
    for (const id of editorFogActors) if (!retained.has(id)) removeFogVolumes(scene, id);
    editorFogActors.clear();
    for (const id of retained) editorFogActors.add(id);
  };
  const editorDecalActors = new Set<string>();
  const syncEditorDecals = () => {
    const data = editorSync?.serializedScene();
    if (!editorSync || !data) return;
    const retained = new Set<string>();
    for (const actor of data.actors) {
      const root = editorSync.meshForActor(actor.id);
      const decals = actor.visible ? decalBindings(actor.components) : [];
      if (root && decals.length) {
        upsertDecals(scene, actor.id, root, decals);
        retained.add(actor.id);
      }
    }
    for (const id of editorDecalActors) if (!retained.has(id)) removeDecals(scene, id);
    editorDecalActors.clear();
    for (const id of retained) editorDecalActors.add(id);
  };
  // Decals draw their Decal Materials from the library, as meshes do: the asset's, or a component's private copy with
  // its own values. A decal whose Material is still compiling is skipped, and the view draws again once it links.
  setDecalMaterialSource(scene, {
    resolve: (guid, instance) => binding.resolveMaterial?.(guid, instance ? { instanceKey: instance.key, parameters: instance.parameters } : undefined) ?? null,
    release: (key, guid) => binding.releaseMaterialInstance?.(key, guid),
  });
  setDecalPendingListener(scene, () => scheduler.invalidate("asset"));
  scene.onDisposeObservable.addOnce(() => setDecalMaterialSource(scene, null));
  const playVisuals = createPlayVisualBindings({
    options,
    scene,
    binding,
    deformerHost,
    outlineHost,
    scheduler,
    worldRenderer,
    animVisibility,
    markSnapshotStale: () => { appliedSnapshotIdentity = null; },
  });

  let lastSceneAssetGuid: string | undefined;
  let lastRenderedSnapshotFrame: number | null = null;
  const installMeshAssets = (assets: MeshAssetContext): MeshAssetContext => {
      binding.resourceCache = assets.resourceCache ?? binding.resourceCache;
      binding.textureBytes = installTextureBytes(assets.textureBytes);
      binding.renderTargets = assets.renderTargets;
      binding.renderTargetTextures = assets.renderTargetTextures;
      renderTargetCaptures.setAssets(assets.renderTargets, assets.renderTargetTextures);
      binding.areaEmissions = assets.areaEmissions;
      let emissionChanged = false;
      for (const group of binding.areaLights.values())
        emissionChanged = group.refreshEmissions(assets.areaEmissions) || emissionChanged;
      if (emissionChanged) {
        worldRenderer.invalidate();
        scheduler.invalidate("asset");
      }
      binding.texturePixelSizes = assets.texturePixelSizes;
      binding.fontFacetypeBytes = assets.fontFacetypeBytes;
      binding.fontMsdfJson = assets.fontMsdfJson;
      binding.fontMsdfPng = installTextureBytes(assets.fontMsdfPng);
      binding.fontDefaultGuid = assets.fontDefaultGuid;
      binding.fontCssStack = assets.fontCssStack;
      binding.fontCssStackByGuid = assets.fontCssStackByGuid;
      binding.fontPixelSize = assets.fontPixelSize;
      binding.fontPixelSizeByGuid = assets.fontPixelSizeByGuid;
      binding.modelBytes = assets.modelBytes;
      binding.modelSources = installModelSources(assets);
      binding.modelPayloads = assets.modelPayloads;
      binding.modelClipAnimationGuids = assets.modelClipAnimationGuids;
      binding.retargetAnimationLoads = assets.retargetAnimationLoads;
      binding.spritePayloads = assets.spritePayloads ?? binding.spritePayloads;
      binding.spriteAnimations =
        assets.spriteAnimations ?? binding.spriteAnimations;
      binding.tilemaps = assets.tilemaps ?? binding.tilemaps;
      binding.waters = assets.waters ?? binding.waters;
      binding.tilesets = assets.tilesets ?? binding.tilesets;
      binding.sortingLayers = assets.sortingLayers ?? binding.sortingLayers;
      if (typeof assets.pixelsPerUnit === "number") {
        binding.pixelsPerUnit = assets.pixelsPerUnit;
      }
      claimTextureHandover();
      // A Material's generation follows its textures' bytes: the decals ask for theirs again.
      refreshDecalMaterials(scene);
      return { ...assets, modelSources: binding.modelSources, textureBytes: binding.textureBytes, fontMsdfPng: binding.fontMsdfPng };
  };
  const sameDocumentMap = <T extends object>(
    current: ReadonlyMap<string, T>,
    next: ReadonlyMap<string, T>,
  ): boolean => {
    if (current.size !== next.size) return false;
    for (const [guid, doc] of next) {
      if (current.get(guid) !== doc) return false;
    }
    return true;
  };
  const mapSignature = <T extends object>(map: ReadonlyMap<string, T>): string =>
    [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([guid, doc]) => `${guid}\0${documentJsonSignature(doc)}`)
      .join("\u0001");
  const installMaterialDocuments = (
    documents: ReadonlyMap<string, MaterialDocument>,
    functions?: ReadonlyMap<string, MaterialFunctionDocument>,
  ) => {
      const nextFunctions = functions ?? materialFunctions;
      if (
        materialDocumentsKey !== "" &&
        sameDocumentMap(materialDocuments, documents) &&
        sameDocumentMap(materialFunctions, nextFunctions)
      ) {
        return false;
      }
      const key = `${mapSignature(documents)}\u0002${mapSignature(nextFunctions)}`;
      if (key === materialDocumentsKey) return false;
      materialDocumentsKey = key;
      materialRevision += 1;
      materialDocuments.clear();
      for (const [guid, document] of documents) {
        materialDocuments.set(guid, document);
      }
      if (functions) {
        materialFunctions.clear();
        for (const [guid, document] of functions) {
          materialFunctions.set(guid, document);
        }
      }
      materialFunctionRecord = Object.fromEntries(materialFunctions);
      refreshDecalMaterials(scene);
      return true;
  };
  let batchingEditorApply = false;
  let deferredEditorApply = false;
  let deferredEditorReselect = false;
  let deferredRenderTargetRefresh = false;
  let deferredPreviewRefresh = false;
  /** After an install of assets or Materials, which Layer Components' previews draw too; a batch refreshes once. */
  const refreshLayerPreviews = () => {
    if (batchingEditorApply) deferredPreviewRefresh = true;
    else layerPreviews?.refresh();
  };
  /** Asks for every Material again after what they are built from changed: a document, a Function, a Texture's Smooth Filtering. */
  const reapplyMaterials = () => {
    for (const root of binding.meshes.values()) { refreshText2DMaterials(root, binding); refreshJoystick2DMaterials(root, binding); refreshUIControl2DMaterials(root, binding); }
    rebuildPostProcessStack();
    refreshLayerPreviews();
    if (batchingEditorApply) {
      deferredEditorApply = true;
      return;
    }
    const serialized = editorSync?.serializedScene();
    if (editorSync && serialized) editorSync.apply(serialized);
    freezeLibraryMaterials();
    scheduler.invalidate("asset");
  };
  // Another view of the Engine changed how Textures are sampled: what this view's Materials sample is another one.
  textureSamplersChanged = () => {
    materialRevision += 1;
    refreshDecalMaterials(scene);
    reapplyMaterials();
  };
  /** After an editor mesh rebuild, so a selected lens previews the live meshes; a batch refreshes once at its end. */
  const refreshEditorRenderTargets = () => {
    if (batchingEditorApply) deferredRenderTargetRefresh = true;
    else debugOverlay?.refreshRenderTargets();
  };

  // Every owner's render sources, kept per key: an acquire or release installs only what changes the union.
  const sourceRegistry = new SceneSourceRegistry();
  sourceRegistry.acquire(0, {
    assets: captureMeshSourceAssets(binding), materialDocuments: new Map(materialDocuments),
    materialFunctions: new Map(materialFunctions), audioLibrary: options.audioLibrary,
    particleLibrary: options.particleLibrary, fonts: options.fontFaceEntries, spawnableLights: options.spawnableLights,
  });
  /** The light parts the owned sources' Classes may spawn: with any, Play's load draws its starting state. */
  let spawnableLights: ReadonlyMap<string, SpawnableLight> = new Map(options.spawnableLights ?? []);
  /** Loads the tables of a rectangular light Play may spawn ahead, so the frame that shows it need not wait for them. */
  const prepareSpawnableRectLights = () => { if (spawnsRectLights(spawnableLights.values())) requestAreaLightTable(); };
  prepareSpawnableRectLights();
  // A view that draws on demand draws again once they are there.
  scene.onDisposeObservable.addOnce(onAreaLightTable(() => scheduler.invalidate("asset")));
  /**
   * How every environment application reads the Scene: Play lights Shading Mode 2D surfaces when a Class may spawn a
   * 2D Light. The hosts apply the environment again after each load, which must not undo what the load decided.
   */
  const environmentOptions = () => ({ assets: binding, spawnsLights2D: options.playMode === true && !options.editor && spawnsLights2D(spawnableLights.values()) });
  let nextSourceOwner = 0;
  let sourceFontGuids = new Set(options.fontFaceEntries?.map((font) => font.guid));
  /**
   * Installs the parts of the source union an acquire or release changed, and nothing for a change of none.
   * `released` is a released owner's sources: one that held Models sweeps the model sources no owner holds.
   */
  const installSourceChange = (change: SceneSourceChange, released?: SceneSourceAssets) => {
    const sweepModels = change.touches("assets.modelSources") || (released?.assets?.modelSources?.size ?? 0) > 0;
    if (change.keys.size === 0 && !sweepModels) return;
    const union = sourceRegistry.installed;
    if (change.touches("assets")) installMeshAssets(union.assets!);
    if (change.touches("materialDocuments") || change.touches("materialFunctions"))
      installMaterialDocuments(union.materialDocuments!, union.materialFunctions);
    if (change.touches("spawnableLights")) {
      spawnableLights = union.spawnableLights ?? new Map();
      prepareSpawnableRectLights();
    }
    if (sweepModels) {
      const models = new Set(binding.modelSources?.keys());
      releaseUnownedGlbSources(scene, models);
      for (const layer of sceneLayerCompositor?.layers() ?? []) releaseUnownedGlbSources(layer.scene, models);
    }
    if (change.touches("audio") && union.audioLibrary) audioService?.setLibrary(union.audioLibrary, true);
    if (change.touches("particles") && union.particleLibrary) particleService?.setLibrary(union.particleLibrary);
    if (change.touches("fonts")) {
      const fonts = new Set(union.fonts?.map((font) => font.guid));
      for (const guid of sourceFontGuids) if (!fonts.has(guid)) fontRegistry.unregister(guid);
      sourceFontGuids = fonts;
    }
    if (change.keys.size > 0) scheduler.invalidate("asset");
  };
  const releaseSceneSources = (owner: number) => {
    const released = sourceRegistry.release(owner);
    if (!released || disposed) return;
    installSourceChange(released.change, released.row);
  };
  const sourceRelease = (owner: number) => () => releaseSceneSources(owner);
  const releaseInitialSources = () => {
    releaseSceneSources(0);
    releaseInitialSourceOptions(options);
  };

  /** A scene document's cel shading, shadow and Post-Processing overrides, without project settings. */
  const applySceneDocumentRenderSettings = (sceneData: SerializedScene) =>
    setSceneRenderSettings(scene, undefined, sceneData.settings.celShading ?? {}, sceneData.settings.shadowOverrides ?? {},
      sceneData.settings.effectsOverrides ?? {}, sceneData.settings.pixelArt ?? {}, sceneData.settings.water ?? {});
  const loadSceneAsync = async (sceneData: SerializedScene, load: EditorSceneLoadOptions) => {
    load.signal.throwIfAborted();
    assertCurrent(loadGeneration);
    if (!editorSync) throw new Error("Chunked scene realization requires an editor scene.");
    frameReportFeed.cancel("The scene changed before frame capture completed.");
    const generation = ++loadGeneration;
    const hold = () => generation === loadGeneration;
    instanceCompileHold = hold;
    worldRenderer.invalidate();
    cancelPresentation(new Error("Scene loading was superseded."), "world", true);
    if (load.materialDocuments) installMaterialDocuments(load.materialDocuments, load.materialFunctions);
    const assets = load.assets ? installMeshAssets(load.assets) : undefined;
    applySceneDocumentRenderSettings(sceneData);
    postProcessParameters.clear();
    appliedPostProcessKey = undefined;
    postProcessStack = normalizePostProcessStack(sceneData.settings.postProcessStack);
    try {
      await editorSync.applyAsync(sceneData, { signal: load.signal, assets, onProgress: load.onProgress, budgetMs: load.budgetMs });
      load.signal.throwIfAborted();
      assertCurrent(generation);
    } catch (error) {
      // A failed or cancelled load never reaches the warm-up that ends its hold; a newer load's hold is not this one's to end.
      if (instanceCompileHold === hold) instanceCompileHold = null;
      throw error;
    }
    freezeLibraryMaterials();
    rebuildPostProcessStack();
    lastSceneAssetGuid = load.sceneAssetGuid;
    const reselect = selectedActorIds();
    if (reselect.length > 0) editor?.setSelectedActors(reselect);
    if (assets) debugOverlay?.refreshRenderTargets();
  };

  const loadScene = (
    sceneData: SerializedScene,
    loadOptions?: { sceneAssetGuid?: string },
  ) => {
    applyScene(sceneData, loadOptions);
    // Every editor path applies (and may rebuild) meshes, after its reselect.
    if (editorSync) refreshEditorRenderTargets();
  };
  const applyScene = (
    sceneData: SerializedScene,
    loadOptions?: { sceneAssetGuid?: string },
  ) => {
    assertCurrent(loadGeneration);
    // The registry can index a Scene after the viewport's first load, so the same editor
    // document may resolve its Asset GUID late. That is not a different Scene.
    let sameScene = loadOptions?.sceneAssetGuid === lastSceneAssetGuid;
    if (!sameScene && editorSync && lastSceneAssetGuid === undefined && loadOptions?.sceneAssetGuid !== undefined &&
      editorSync.serializedScene() !== null) {
      sameScene = true;
      lastSceneAssetGuid = loadOptions.sceneAssetGuid;
    }
    if (editorSync && sameScene && isTransformOnlySceneEdit(editorSync.serializedScene(), sceneData)) {
      // Only the moved actors re-realize; anything the fast path cannot cover takes the full apply.
      if (!editorSync.applyPoses(sceneData)) editorSync.apply(sceneData);
      return;
    }
    if (editorSync && sameScene &&
      (isDeformerOnlySceneEdit(editorSync.serializedScene(), sceneData) ||
        isFogVolumeOnlySceneEdit(editorSync.serializedScene(), sceneData))) {
      editorSync.apply(sceneData);
      return;
    }
    // A Foliage distance edit applies to the existing cells (`applyFoliageDistances`): no rebuild, no new variant.
    if (editorSync && sameScene && isFoliageDistanceOnlySceneEdit(editorSync.serializedScene(), sceneData)) {
      editorSync.apply(sceneData);
      return;
    }
    if (editorSync && sameScene &&
      isOutlineOnlySceneEdit(editorSync.serializedScene(), sceneData)) {
      applySceneDocumentRenderSettings(sceneData);
      editorSync.apply(sceneData);
      outlineHost.refreshSettings();
      return;
    }
    // A light value edit (Range, Intensity, Color, cone angles) changes uniforms, never a
    // shader variant, so it applies in place without restarting readiness. A presentation or
    // preparation in flight, or a latched failure, still takes the full path below.
    if (editorSync && sameScene &&
      pendingPresentations.size === 0 && !frameReportFeed.active && worldRenderer.settled &&
      isLightValueOnlySceneEdit(editorSync.serializedScene(), sceneData)) {
      editorSync.apply(sceneData);
      return;
    }
    loadGeneration += 1;
    frameReportFeed.cancel("The scene changed before frame capture completed.");
    worldRenderer.invalidate();
    cancelPresentation(new Error("Scene loading was superseded."), "world", true);
    applySceneDocumentRenderSettings(sceneData);
    const nextPostProcessStack = normalizePostProcessStack(
      sceneData.settings.postProcessStack,
    );
    // Re-attaching the post-process stack releases the prepared FrameGraph, and
    // rebuilding it holds the viewport's frames for seconds. An edit of the same
    // editor scene that leaves the stack alone (a light range, say) keeps it;
    // the key below still re-attaches for any other change to its inputs.
    const keepPostProcess = Boolean(editorSync) && sameScene &&
      JSON.stringify(nextPostProcessStack) === JSON.stringify(postProcessStack);
    postProcessParameters.clear();
    if (!keepPostProcess) appliedPostProcessKey = undefined;
    postProcessStack = nextPostProcessStack;
    lastSceneAssetGuid = loadOptions?.sceneAssetGuid;
    if (editorSync) {
      deferredEditorApply = false;
      editorSync.apply(sceneData);
      freezeLibraryMaterials();
      rebuildPostProcessStack();
      const reselect = selectedActorIds();
      if (deferredEditorReselect && reselect.length > 0) {
        deferredEditorReselect = false;
        editor?.setSelectedActors(reselect);
      }
      return;
    }
    if (options.playMode) {
      disablePlayFreeCam(playFreeCam);
      refreshPositions();
      snapshots.clear();
      appliedSnapshotIdentity = null;
      lastRenderedSnapshotFrame = null;
      retirePlayWorldSlots(binding);
      existingSceneInstancePool(scene)?.expireRetained();
      clearDecals(scene);
      commandSources.releaseSlots(worldPlaySlots);
      worldPlaySlots.clear();
      refreshPlayActiveCamera(scene, binding);
      if (simulationEditMode) playFreeCam?.setEnabled(true);
      playViz?.applyCommand({ type: "setShowNav", enabled: false, navmesh: null });
      playViz?.setNavBlockers(navDebugBlockersFromActors(sceneData.actors, "static"));
      // Play visuals come from assignMesh. Document illumination would plant a
      // second set of lights (`authoredLight:<actorId>`) on changescene.
      applySerializedSceneEnvironment(scene, sceneData, environmentOptions());
      rebuildPostProcessStack();
      scheduler.invalidate("asset");
      return;
    }
    // A game is always in Play mode: its meshes come from the runtime, never from the document.
    if (!editorFeatures) throw new Error("A game's view shows a Scene in Play mode only.");
    editorFeatures.applySceneDocument(scene, sceneData, binding);
    rebuildPostProcessStack();
    scheduler.invalidate("asset");
  };

  let editor: EditorTools | null = null;
  let debugOverlay: EditorDebugOverlay | null = null;
  let disposeInput: (() => void) | null = null;
  let selectedActorIds: () => string[] = () => [];
  let selectionWarmUp: ReturnType<EditorEngineFeatures["createViewportTools"]>["selectionWarmUp"] | null = null;
  if (options.editor && editorSync && editorFeatures) {
    ({ editor, debugOverlay, disposeInput, selectedActorIds, selectionWarmUp } = editorFeatures.createViewportTools({
      canvas,
      scene,
      options,
      editorSync,
      layerPreviews,
      scheduler,
      viewFrames,
      outlineHost,
      worldRenderer,
      binding,
      viewportShading,
      presentRtt,
      pointerCanvas,
      syncEditorOutlines,
      onRollback,
      setDevicePixels: (enabled) => {
        const next = enabled && registeredView !== null && !options.playMode;
        if (next !== devicePixels) {
          devicePixels = next;
          // Back at the Engine's level: the one this view's quality last asked for.
          if (!next && engine.getHardwareScalingLevel() !== scaling.getLevel()) engine.setHardwareScalingLevel(scaling.getLevel());
          // A backbuffer floored from fractional device pixels is stretched by under a pixel: never smoothed.
          if (canvas.style) canvas.style.imageRendering = next || pixelArtView ? "pixelated" : "";
          resize();
        }
        // Hidden, the view has no height yet: its next resize gives the camera one.
        const height = viewCanvasHasLayoutBox(canvas) ? Math.max(1, Math.floor(canvas.clientHeight / viewLevel())) : null;
        return { height, pixelRatio: 1 / viewLevel() };
      },
    }));
    editorToolsRef.current = editor;
  }

  // No scene is seeded: every view loads its own (the editor its document, Play its snapshot proxies), and a seeded
  // default scene would only fetch and upload its sky and build its sun's shadow map before being replaced.

  const resize = () => {
    if (registeredView && !registeredViewIsEnabled(registeredView)) {
      return;
    }
    // A canvas with no layout box (a hidden dock tab) measures 1×1: sizing the shared Engine to that would take the
    // view on screen with it, and fitting the cameras to it would leave a 2D camera's stored ortho bounds at aspect 1.
    // The resize guard resizes again once the canvas is shown.
    if ((registeredView || presentRtt) && !viewCanvasHasLayoutBox(canvas)) return;
    scheduler.noteActivity();
    lockedViewSize = null;
    lockedNativeScale = 1;
    lockedShownScale = 1;
    syncPlayOutput();
    if (presentRtt) {
      // Resize owned GPU targets while keeping the last completed canvas copy.
      rttPresent?.bind();
    } else if (registeredView) {
      // Babylon's own view resize divides by the Engine-wide level.
      registeredView.customResize = deviceView() ? fullQualityResize : undefined;
      const size = cssCanvasPixelSize(canvas);
      const scale = viewLevel();
      engine.setSize(Math.max(1, Math.floor(size.width / scale)), Math.max(1, Math.floor(size.height / scale)));
    } else if (options.sharedEngine) {
      const size = snapCanvasDrawingBuffer(canvas);
      engine.setSize(size.width, size.height);
    } else {
      snapCanvasDrawingBuffer(canvas);
      engine.resize();
    }
    const size = presentRtt
      ? (rttPresent?.canvasSize() ?? { width: 1, height: 1 })
      : {
          width: engine.getRenderWidth(),
          height: engine.getRenderHeight(),
        };
    const width = size.width;
    const height = size.height;
    if (height > 0) {
      editor?.camera.setCanvasHeight(height);
      editor?.camera.updateOrthoBounds(width / height);
    }
    sceneLayerCompositor?.resize();
    setSceneCameraLensExtent(scene, 1);
    refreshAuthoredCameraLenses(scene);
    fitWorldLayerCamera();
    syncPixelMatchedCameras();
    notifyOverlayResize();
  };

  /**
   * Composition starts with the first Scene Layer and ends with the last. A
   * registered view applies the new backbuffer size at its next admission,
   * before it draws; any other view resizes now.
   */
  const syncPlayComposition = () => {
    const next = !layersHidden && (sceneLayerCompositor?.layers().length ?? 0) > 0;
    if (next === composited) return;
    composited = next;
    syncPlayOutput();
    if (!registeredView) resize();
  };

  const setSize = (width: number, height: number, nativeLayerScale = 1, worldScale = 1) => {
      lockedViewSize = { width: Math.max(1, Math.floor(width)), height: Math.max(1, Math.floor(height)) };
      lockedNativeScale = Number.isFinite(nativeLayerScale) && nativeLayerScale > 1 ? Math.floor(nativeLayerScale) : 1;
      lockedShownScale = worldScale > 0 && worldScale < 1 ? worldScale : 1;
      syncPlayOutput();
      const { width: nextWidth, height: nextHeight } = scaledLockedViewSize()!;
      if (registeredView) {
        // Native view admission runs before this callback. Defer visible bitmap
        // writes until that frame can replace them, and retain the authored
        // locked resolution instead of letting native CSS sizing override it.
        registeredView.customResize = () => {
          const size = scaledLockedViewSize();
          if (!size) return;
          engine.setSize(size.width, size.height);
        };
      } else if (options.sharedEngine && !presentRtt) {
        canvas.width = nextWidth;
        canvas.height = nextHeight;
      }
      engine.setSize(nextWidth, nextHeight);
      // The compositor frames layers in design pixels of the locked size just set (`sceneLayerOutput`).
      sceneLayerCompositor?.resize(true);
      // A pixelated framebuffer extended past the design size shows more world in its extra rows, not a larger one.
      setSceneCameraLensExtent(scene, playOutput ? pixelatedLensExtent(playOutput, lockedViewSize) : 1);
      refreshAuthoredCameraLenses(scene);
      fitWorldLayerCamera();
      syncPixelMatchedCameras();
      notifyOverlayResize();
    };

  // Registered-view admission and renderLoop both prepare the same frame; apply
  // only when the sampled identity changes or a command invalidated it.
  let appliedSnapshotIdentity: { frameId: number; layoutGeneration: number } | null = null;
  // renderLoop reuses admission's sample until end-frame unless a push or
  // command invalidated the applied identity in between.
  let admittedSnapshot: ReturnType<typeof prepareSnapshot> = null;
  let snapshotAdmitted = false;
  const lastPositions: PlayActorPosition[] = [];
  // Debug readout (`lastActorPositions`): decoded on read, once per buffered snapshot, never per push or frame.
  // A snapshot that leaves nothing to sample (cleared) keeps the positions of the last one that did; the clears
  // read them first, so a read after a clear sees the snapshot buffered before it, as one after each push would.
  /**
   * Play's game frames (`attachGameFrames`) and the newest frame the worker answered or announced (`frameDone`,
   * `snapshotNotify`): while frames go to a worker, shared-memory poses of later frames wait, so a pose never shows
   * before its frame's commands.
   */
  let gameFrames: GameFrameSource | null = null;
  let releasedSnapshotFrame = 0;
  /** The frame clock of a game-frame tick whose `afterSample` waits for this frame's snapshot sample. */
  let gameFramePending: number | null = null;
  const sharedFrameLimit = () => gameFrames?.gatesSharedPoses ? releasedSnapshotFrame : Number.POSITIVE_INFINITY;
  const syncSharedSnapshot = (): boolean => {
    if (!snapshots.pollShared(sharedFrameLimit())) return false;
    notePlaySnapshotReceived(binding, snapshots.serial);
    appliedSnapshotIdentity = null;
    const tick = snapshots.latestTickIndex();
    if (tick !== null) {
      playDebugDraw?.noteSimTick(tick);
      options.onSharedSnapshotTick?.(tick);
    }
    const frameId = snapshots.latestFrameId();
    if (frameId !== null && frameId !== lastRenderedSnapshotFrame) scheduler.requestPausedFrame();
    scheduler.invalidate("snapshot");
    return true;
  };
  let positionsRevision = -1;
  const refreshPositions = () => {
    syncSharedSnapshot();
    if (positionsRevision === snapshots.revision) return;
    positionsRevision = snapshots.revision;
    const sampled = snapshots.sample();
    if (sampled) positionsFromSample(sampled, lastPositions);
  };
  const audioPoses: SampledAudioPose[] = [];
  const audioEmitterSlots = new Set<number>();
  const audioPoseRows = new Map<number, number>();
  if (audioService) {
    // A voice starting on an actor no snapshot has posed for audio yet is placed
    // from the sampled snapshot now instead of one snapshot later.
    const probeSlots = new Set<number>();
    const probeRows = new Map<number, number>();
    const probe: SampledAudioPose[] = [];
    audioService.setEmitterPoseSource((slotId) => {
      const sampled = snapshots.sample();
      if (!sampled) return undefined;
      probeSlots.clear();
      probeSlots.add(slotId);
      if (!writeSampledAudioPoses(sampled, probe, probeSlots, probeRows)) return undefined;
      applyBoneAttachmentAudioPoses(binding, probe);
      return probe[0]!.position;
    });
    audioService.setBonePoseSource(createBonePoses(binding));
  }
  let lastDrawCalls = 0;
  /** The view's frames' draws by pass (`RenderDiagnostics.drawPasses`); `last` is the last frame it drew. */
  const drawPasses = new DrawPassFrame(engine);
  /** How the view's Scene Layers drew (`RenderDiagnostics.layerBatches`): the frame being drawn, and the last one drawn. */
  const layerBatches = { current: emptyOverlayBatchStats(), last: emptyOverlayBatchStats() };
  /** The Scene Layer work of the last frame the view drew (`RenderDiagnostics.layerFrame`). */
  const layerFrame = emptyLayerFrameStats();
  /** `showocclusion`: hosts draw the world view's occlusion buffer over the view. */
  let occlusionOverlay = false;
  let lastRenderCpuMs = 0;
  /** `RenderDiagnostics.cpuMeanMs`: the mean of the last rendered frames' CPU time. */
  const renderCpuMean = new TrailingMean(RENDER_CPU_MEAN_FRAMES);
  // Frame cost sample: whether this view presented the current and previous
  // engine frames (non-loading), when the last presentation happened, and the
  // most recent pressure sample surfaced through diagnostics.
  let framePresented = false;
  let previousFramePresented = false;
  let lastPresentedAt = 0;
  /** Rewritten in place each presented frame; diagnostics read a copy. */
  const lastPressureSample: FramePressureSample = { presentationMs: null, cpuMs: 0, gpuMs: null };
  let pressureSampled = false;
  let rendererGpuLease: EngineGpuTimingLease | null = null;
  const gpuObservers = new Set<() => void>();
  onRollback(() => {
    for (const release of [...gpuObservers]) release();
    rendererGpuLease?.release();
    rendererGpuLease = null;
  });
  const soleRenderingView = () => {
    if (hasShownViewlessSibling(engine, viewlessShown)) return false;
    let enabled = 0;
    for (const view of engine.views ?? []) {
      if (registeredViewIsEnabled(view)) enabled += 1;
    }
    return registeredView ? enabled === 1 : enabled === 0;
  };
  const gpuAttribution = (): GpuAttribution => {
    if (!engine.getCaps().timerQuery) return "unavailable";
    if (!soleRenderingView()) return "shared-engine";
    return engine.getGPUFrameTimeCounter().count > 0 ? "view" : "unavailable";
  };
  // Engine-owned instrumentation is acquired only by a successfully returned handle.
  let readDiagnostics: ReturnType<typeof createRenderDiagnostics> | undefined;
  const worldLoadDiagnostics = () => {
    const world = pendingPresentations.get("world");
    return {
      presentation: world ? { ready: world.ready, draws: world.attempts, rendered: world.rendered, gpuPending: Boolean(world.submission), copied: world.copied } : null,
    };
  };
  const renderDiagnostics = () => {
    framePhaseLeaseFrames = FRAME_PHASE_LEASE_FRAMES;
    const source = engine.getRenderingCanvas();
    // Babylon 9.40 exposes loop scheduling fields but keeps the native context
    // loss flag protected; this snapshot never mutates native ownership.
    const native = engine as unknown as { _contextWasLost: boolean };
    // A diagnostics reader times the view's passes from its next frame on (`drawPassMs`).
    drawPasses.timePasses();
    const { assets, materialDocuments: heldMaterials } = sourceRegistry.installed;
    return { ...(readDiagnostics ??= createRenderDiagnostics(
      scene, () => lastRenderCpuMs, () => rttPresent?.readbackMs() ?? null,
      () => ({ sample: pressureSampled ? { ...lastPressureSample } : null, gpuAttribution: gpuAttribution() }),
    ))(), ...(options.playMode && !presentRtt ? { scalingLevel: worldLevel } : {}),
      cpuMeanMs: renderCpuMean.mean(),
      backbuffer: { width: engine.getRenderWidth(true), height: engine.getRenderHeight(true) }, firstDraws: firstDraws?.stats() ?? null, programs: programInventory(engine), settings: breakdownSettings(),
      drawPasses: { ...drawPasses.last }, drawPassMs: { ...drawPasses.lastMs }, layerBatches: copyOverlayBatchStats(layerBatches.last), layerFrame: copyLayerFrameStats(layerFrame),
      gpuBusy: existingGpuBusyProbe(engine)?.stats() ?? null, gpuProbe: existingGpuProbe(engine)?.snapshot() ?? null, frameBackpressure: engineFrameBackpressure(engine).stats(), repeatedFrames: repeatedFrames?.stats() ?? null,
      sources: { textures: assets?.textureBytes?.size ?? 0, models: (assets?.modelSources ?? assets?.modelBytes)?.size ?? 0, materials: heldMaterials?.size ?? 0 }, presentation: { ...presentationStats, heldReasons: heldFrames.snapshot(), direct: registeredView ? viewPresentedDirectly(engine, registeredView) : false }, rendererWork: worldRenderer.diagnostics(),
      layerWork: sceneLayerCompositor?.diagnostics() ?? [],
      frameAdmission: { ...scheduler.gateState(), worldLoading,
        pendingPresentations: pendingPresentations.size,
        registeredViewEnabled: registeredView?.enabled ?? null,
        registeredViewRequestedEnabled: registeredView ? registeredViewIsEnabled(registeredView) : null,
        rttPresenting: rttPresent?.isPresenting() ?? false, contextLost },
      worldLoad: worldLoading ? worldLoadDiagnostics() : null,
      selectionWarmUp: selectionWarmUp?.diagnostics() ?? null,
      textureMemory: estimateTextureMemory(engine),
      decals: sceneDecalStats(scene),
      engineLoop: { frameId: engine.frameId, activeLoops: engine.activeRenderLoops.length,
        ownsLoop: engine.activeRenderLoops.includes(renderLoop), frameHandler: engine._frameHandler,
        disposed: engine.isDisposed, contextLost: native._contextWasLost,
        windowIsBackground: engine._windowIsBackground, renderEvenInBackground: engine.renderEvenInBackground,
        skipFrameRender: engine.skipFrameRender, maxFPS: engine.maxFPS ?? null,
        framePhase: engineFramePhase(engine), framePacing: scheduler.activeFramePacing(),
        refreshIntervalMs: scheduler.displayRefreshIntervalMs, refreshReplacements: scheduler.refreshReplacements,
        frameRequests: ((requests) => requests && { ...requests })(engineFrameRequests(engine)),
        sourceSize: source ? [source.width, source.height] as [number, number] : null,
        now: performance.now() } };
  };
  const loadingScope = (owner?: SceneLayerLoadIdentity) => {
    const generation = loadGeneration;
    const losses = presentationStats.contextLosses;
    // A live Play scene change advances worldLoadId before the host reloads.
    const sceneLoadId = worldLoadId;
    const layer = owner ? layerLoads.get(owner.layerId) : undefined;
    const target = owner ? sceneLayerCompositor?.layers().find((entry) => entry.layerId === owner.layerId)?.scene : scene;
    const assert = () => {
      if (!owner) {
        assertCurrent(generation);
        if (sceneLoadId !== worldLoadId) throw new Error("Scene loading was superseded or disposed.");
        return;
      }
      if (disposed || !target || target.isDisposed || layerLoads.get(owner.layerId) !== layer || layer?.loadId !== owner.layerLoadId) {
        throw new Error("SceneLayer loading was superseded or disposed.");
      }
      if (contextLost) throw new RenderingContextLostError("Rendering context was lost during SceneLayer loading.");
    };
    assert();
    const contextWent = () => owner ? presentationStats.contextLosses !== losses || isEngineContextLost(engine) : contextWentDuring(generation);
    return { target: target!, assert, contextWent };
  };
  /**
   * Runs a load step. One that fails once the graphics context went failed because of that, whatever it met first (a
   * texture Babylon could not create, a program that did not link), so it reports the loss with that as its cause.
   */
  const runLoadStep = async (owner: SceneLayerLoadIdentity | undefined, step: (scope: ReturnType<typeof loadingScope>) => Promise<void>) => {
    const scope = loadingScope(owner);
    try {
      await step(scope);
    } catch (error) {
      if (isRenderingContextLostError(error) || !scope.contextWent()) throw error;
      throw contextLostError(error);
    }
  };
  let spawnableWarm: { materials: number; models: number; ms: number } | null = null;
  /**
   * Play's load compiles what it may spawn before its first frame (`warmSpawnables`), against the Scene's final
   * lighting: every Material document and model its sources hold, the Classes, Prefabs and spawnable actors of its
   * required closure included. A model that cannot load here fails when it spawns, as before.
   */
  /**
   * Starts loading the model containers Play's spawn warm-up stages (`warmPlaySpawnables`), so their decoding runs while
   * the Scene's own warm-up compiles. `ready` starts any model source installed since and resolves with every container
   * that loaded (a model that cannot load here fails when it spawns, as before); `release` lets go of every lease,
   * whether or not the warm-up ran.
   */
  const loadSpawnableContainers = () => {
    const leases: { release(): void }[] = [];
    const loads = new Map<string, { source: Blob; load: Promise<AssetContainer | null> }>();
    const start = () => {
      for (const [guid, source] of binding.modelSources ?? []) {
        if (loads.get(guid)?.source === source) continue;
        const lease = acquireGlbContainer(scene, guid, source);
        leases.push(lease);
        loads.set(guid, { source, load: lease.load.then((container) => container, () => null) });
      }
    };
    start();
    return {
      ready: async () => {
        start();
        return (await Promise.all([...loads.values()].map(({ load }) => load))).filter((container): container is AssetContainer => container !== null);
      },
      release: () => { for (const lease of leases.splice(0)) lease.release(); },
    };
  };
  const warmPlaySpawnables = async (assertCurrent: () => void, spawnableContainers: () => Promise<AssetContainer[]>) => {
    const started = performance.now();
    const materials: Material[] = [];
    // Surface Materials only: post-process, particle, text and landscape graphs never draw on a spawned mesh. Decal
    // Materials compile on the decal pass's own boxes (`warmDecalMaterials`).
    const decalMaterials: Material[] = [];
    for (const [guid, document] of materialDocuments) {
      if (document.domain !== "surface" && document.domain !== "decal") continue;
      const material = binding.resolveMaterial?.(guid);
      if (material) (document.domain === "decal" ? decalMaterials : materials).push(material);
    }
    const containers = await spawnableContainers();
    assertCurrent();
    releaseStaged();
    releaseStagedSpawnables = await warmSpawnables(scene, { materials, containers }, assertCurrent, { keepForFirstDraw: true });
    await warmDecalMaterials(scene, decalMaterials, assertCurrent);
    spawnableWarm = { materials: materials.length + decalMaterials.length, models: containers.length, ms: performance.now() - started };
  };
  /** `prewarmSceneMaterials` for a load: `spawnableContainers` for Play's world load (`loadSpawnableContainers`). */
  const prewarmLoadedScene = async (
    scope: ReturnType<typeof loadingScope>, owner: SceneLayerLoadIdentity | undefined,
    onProgress: ((count: SceneLoadCount) => void) | undefined, spawnableContainers: (() => Promise<AssetContainer[]>) | null,
  ) => {
    // Every instance the load published is in the Scene now; later ones compile as they publish.
    if (!owner) instanceCompileHold = null;
    // A previous load's starting-state draw stops first (its Effects go after the warm-ups below, which may share them).
    if (!owner) startingDraw?.cancel();
    applyRenderingQuality();
    // What the load built before its level changed is built again now, all at once: no frame waits for it here. What the
    // line above or an earlier change started is waited for too, or the warm-up would compile the level before.
    if (!owner) {
      await materialLibrary.followQuality();
      scope.assert();
    }
    // Water's blend and placement (flat) are otherwise first settled by the first frame's update, after the shader
    // warm-up and the graph's probes compiled every variant without them: each then compiles twice. Copy intent is
    // counted at creation and changes later only for water disabled through an ancestor or `setEnabled`.
    settleSceneWater(scope.target, true);
    // Built-in water compiles the variant its pass draws when the graph below prepares: which one that is depends on
    // the view's plan, so a warm-up here would compile one nothing draws, and wait for its link.
    let warmed = { done: 0, total: 0 };
    if (!owner) {
      // Before any lit program of the load compiles, so none compiles twice.
      await prepareEmissiveLight(scene, [...materialDocuments.values()].some(({ emitLight }) => emitLight?.enabled))
        .catch((error: unknown) => console.warn(`[render] Emissive light could not load: ${String(error)}`));
      scope.assert();
      if (options.playMode) reportMaterialsWithoutEmissiveLight();
    }
    await warmSceneMaterials(scope.target, scope.assert, isBuiltInWaterMesh,
      onProgress && ((count) => { warmed = count; onProgress(count); })).catch((error: unknown) => {
      scope.assert();
      throw withMaterialFailures(error);
    });
    scope.assert();
    // The graph's own passes (shadow depth, geometry, reflection probes, outlines, screen effects) compile programs
    // no warm-up unit counted, and on software GL they take longer than the warm-up: the count goes on through them.
    const stopCounting = onProgress
      ? countEffectCompiles(engine, ({ compiled, requested }) =>
        onProgress({ done: warmed.done + compiled, total: warmed.total + requested }))
      : null;
    try {
      if (spawnableContainers) await warmPlaySpawnables(scope.assert, spawnableContainers);
      freezeLibraryMaterials();
      outlineHost.refreshSettings();
      if (!owner) findWorldSpriteBatcher(scene)?.flush();
      if (owner) await sceneLayerCompositor?.prepare(owner.layerId, scope.assert);
      else await worldRenderer.prepare(scope.assert);
    } finally {
      stopCounting?.();
    }
    scope.assert();
    // Play draws its starting state without view culling in the world presentation's loading frames, before the
    // first presented one, when the Scene holds a light, Play may spawn one, the spawn warm-up staged meshes, a
    // particle component is to play (its systems draw their programs there, before gameplay starts them), or the Scene
    // has Portals (their views prepare from the first frame drawn: without it, that one is presented with them black).
    if (!owner && options.playMode) {
      endStartingDraw();
      // The systems a spawn may play draw their programs in it too, and are retired once it is done.
      particleService?.prepareSpawnableSystems();
      const draws = releaseStagedSpawnables !== null || spawnsLitVariants(spawnableLights.values()) || sceneHasPortals(scene) ||
        scene.lights.some((light) => light.name.startsWith(AUTHORED_LIGHT_PREFIX)) ||
        (particleService?.holdsPlayingComponents() ?? false);
      // High and Full Quality captures prepare their views in the starting state, so their variants share its Effects; manual
      // captures not yet requested are rehearsed in its frames, which draw again until they have drawn (a rehearsal
      // only draws inside the view's frame, so waiting for it without drawing would never end), as they do for a
      // spawnable system that became ready after the first.
      const draw = createStartingStateDraw(scene,
        // So does the view through the scene's Portals: the first to come into sight then shows at once.
        () => !renderTargetCaptures.preparing() && !portalViewsPreparing(scene) && !(particleService?.spawnableSystemsPending() ?? false),
        { draws, onDrawn: releaseStaged, drawAgain: () =>
          renderTargetCaptures.rehearsalPending() || (particleService?.spawnableSystemsUndrawn() ?? false) });
      startingDraw = draw;
      renderTargetCaptures.rehearseManualCaptures(() => !draw.done);
    } else if (!owner && options.editor) {
      // The editor's world view culls by view too, and its load compiled every mesh's programs without drawing
      // those outside the starting view: each would first draw when the camera first turns to it, a hold per
      // program on iPad WebKit WebGL2. It draws the loaded Scene once the same way, behind its loading dialog.
      endStartingDraw();
      startingDraw = createStartingStateDraw(scene, () => true, { draws: true });
    }
  };
  const presentationReady = (pending: PendingPresentation) => {
    try {
      if (!pending.owner && startingDraw && !startingDraw.done) startingDraw.check();
      if (!pending.owner && startingDraw?.done) particleService?.releaseSpawnableSystems();
      // The light block's path: each kind of shadow map's caster depth variants, ahead of its first shadow start, for
      // the casters as the starting state poses them.
      if (!pending.owner && options.playMode) findSceneShadowController(scene)?.warmCasterVariants();
      pending.ready = pending.owner ? sceneLayerCompositor?.isReady(pending.owner.layerId) === true : worldRenderer.isReady();
      return pending.ready;
    } catch (error) {
      cancelPresentation(error instanceof Error ? error : new Error(String(error)), presentationKey(pending.owner));
      return false;
    }
  };
  const finishPresentation = (key: string, pending: PendingPresentation) => {
    if (!pending.rendered || !pending.copied || pending.submission || pendingPresentations.get(key) !== pending) return;
    settlePresentation(key, pending);
  };
  function settlePresentation(key: string, pending: PendingPresentation) {
    pendingPresentations.delete(key);
    pending.timer.cancel();
    if (pending.owner) {
      const layer = layerLoads.get(pending.owner.layerId);
      if (layer?.loadId === pending.owner.layerLoadId) layer.ready = true;
    } else {
      worldLoading = false;
      // A game's world stays covered until its own pose is on screen, where Begin Play may have moved the camera far.
      if (!worldCover) settleEmissiveLight(scene);
      failedMaterials.clear();
      markSessionTrail(`${trailView}: first frame presented`);
      // An edited Scene's Materials come and go: the editor keeps the starting state's Effects only while it draws.
      if (options.editor) endStartingDraw();
      firstDraws?.resume();
      // Presented: what it draws holds its own Effects, so the closed view's that nothing uses can go.
      releaseBridgedEffects(engine);
      existingSceneInstancePool(scene)?.releaseExpired();
      // Likewise its textures: the handed-over ones it did not lease are flushed.
      endTextureHandover();
    }
    if (!pending.owner || worldCover?.layers.has(pending.owner.layerId)) holdPictureForWorld();
    pending.resolve();
  }
  function acknowledgeFrameCopy(owners = [...frameOwners], receipt = pendingPerformanceReceipt, copyMs = 0, frameReport = pendingFrameReportReceipt, showsWorldLoad = frameShowsWorldLoad) {
    presentationStats.copied += 1;
    if (showsWorldLoad !== null) presentedWorldLoad = showsWorldLoad;
    frameReportFeed.complete(frameReport, loadGeneration);
    if (receipt) performanceFeed.complete(receipt, copyMs, performance.now(), loadGeneration);
    if (!frameWasLoading) framePresented = true;
    for (const [key, pending] of owners) {
      if (pendingPresentations.get(key) !== pending) continue;
      pending.copied = true;
      finishPresentation(key, pending);
    }
  }
  /** Sample and apply the frame's snapshot; a game-frame tick then sends its signal, after the sample and before the draw. */
  function prepareSnapshot() {
    try {
      return prepareFrameSnapshot();
    } finally {
      signalGameFrame();
    }
  }
  function signalGameFrame(): void {
    const at = gameFramePending;
    if (at === null) return;
    gameFramePending = null;
    gameFrames?.afterSample(at);
  }
  function prepareFrameSnapshot() {
    syncSharedSnapshot();
    // What a snapshot places from the pose (bone attachments, the lights and cameras they carry) reads the latest one.
    // Defer visibility publication to onBeforeRenderObservable after applySnapshotToScene updates cameras and actors.
    animVisibility.flush(false);
    const sampled = snapshots.sample();
    if (!sampled) return null;
    const layoutGeneration = snapshots.layoutGeneration;
    // Actors that moved between the last two poses are posed at the time this frame shows, between them; a paused
    // session's frames show the newest pose, and so does a frame the game-frame driver paired with its logic frame.
    const presented = binding.paused ? null : snapshots.present(frameEpochMs(), gameFrames?.paired() === true);
    if (binding.paused) snapshots.settleCarries();
    else presentLayerCamera();
    if (
      appliedSnapshotIdentity &&
      appliedSnapshotIdentity.frameId === sampled.frameId &&
      appliedSnapshotIdentity.layoutGeneration === layoutGeneration
    ) {
      // A running frame that brings no new pose still moves the actors between poses, and what follows the host's
      // clock (animated bones, spring-arm lag); a paused session's frames hold it until the next pose.
      if (presented) {
        const previousCamera = scene.activeCamera;
        outlineHost.batch(() => applySnapshotToScene(scene, binding, presented));
        findWorldSpriteBatcher(scene)?.flush();
        rebuildIfActiveCameraChanged(previousCamera);
      } else if (!binding.paused && hasHostClockPoses(binding)) applyHostClockPoses(scene, binding);
      if (!binding.paused) presentFrameClocks();
      return sampled;
    }
    const previousCamera = scene.activeCamera;
    // The snapshot's spawns, rebuilt visuals and despawns publish their outlines once, not once each.
    outlineHost.batch(() => applySnapshotToScene(scene, binding, sampled));
    // A rebuilt or adopted visual draws its slot's render transforms again.
    syncPlayRenderTransforms(binding);
    findWorldSpriteBatcher(scene)?.flush();
    playViz?.refresh();
    rebuildIfActiveCameraChanged(previousCamera);
    if (!binding.paused) presentFrameClocks();
    // Pose/listener sync owns the applied snapshot, not render admission: a
    // capped or held frame must not leave spatial audio stale.
    if (audioService) {
      const camera = simulationEditMode ? resolvePlayGameCamera(scene, binding) : scene.activeCamera;
      let listener: AudioPose | null = null;
      // Paused game time holds the listener still, but a session that starts paused still needs its first pose:
      // until one arrives, spatial voices are silent.
      if (camera && (!gameTimePaused || !audioService.hasListener())) {
        // The Layer Camera hears from its centre on the XY plane, where 2D content lies, not from its depth.
        const pos = camera === worldLayerCamera?.camera
          ? { x: camera.position.x, y: camera.position.y, z: 0 }
          : camera.globalPosition ?? camera.position;
        const rot = camera.absoluteRotation;
        // A fresh object per snapshot: the service keeps the previous listener
        // for Doppler until the next one arrives.
        listener = {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          qx: rot.x,
          qy: rot.y,
          qz: rot.z,
          qw: rot.w,
        };
      }
      if (audioService.hasSpatialVoices()) {
        // Only the actors voices emit from are posed, not every actor.
        writeSampledAudioPoses(
          sampled,
          audioPoses,
          audioService.collectEmitterSlots(audioEmitterSlots),
          audioPoseRows,
        );
        applyBoneAttachmentAudioPoses(binding, audioPoses);
        // One refresh moves the voices and the listener together.
        audioService.syncSnapshot(audioPoses, listener);
      } else if (listener) {
        audioService.syncListener(listener);
      }
    }
    appliedSnapshotIdentity = {
      frameId: sampled.frameId,
      layoutGeneration,
    };
    return sampled;
  }
  /** What the last acknowledgement said the view leaves out (`sceneRenderTargetShortfalls`). */
  let confirmedShortfalls = sceneRenderTargetShortfalls(scene);
  if (options.playMode) {
    let appliedOutput = normalizeRenderSettings(options.renderSettings);
    runtimeScalability = new RuntimeScalability({ revision: 0, overrides: {}, settings: {
      render: appliedOutput, frameCap: normalizeFrameCap(options.frameCap),
    } }, {
      apply: (transaction) => {
        markSessionTrail(`play: quality change ${transaction.revision} applied`);
        const state = sceneRenderingSettings(scene);
        const { quality, shadows: allShadows, ...visual } = transaction.overrides;
        // The project's shadow fields are project-owned overrides, as the Anti-Aliasing Method and Occlusion Culling
        // are; the device's join the quality overrides.
        const { project: projectShadows, scalability: shadows } = splitShadowOverrides(allShadows as ShadowOverrides | undefined);
        state.runtimeOverrides = Object.keys(projectShadows).length ? { ...visual, shadows: projectShadows } : visual;
        state.qualityOverrides = { ...quality, ...(Object.keys(shadows).length ? { shadows } : {}) };
        const output = transaction.settings.render;
        // The session's output decides Upscaling Pixelated, which keeps FSR and anti-aliasing off.
        setSceneRenderSettings(scene, { ...state.project, customResolution: output.customResolution, upscaling: output.upscaling });
        outlineHost.refreshSettings();
        applyRenderingQuality();
        scheduler.setFrameCap(transaction.settings.frameCap);
        framePhase?.wake();
        if (["width", "height", "customResolution", "blackBars", "upscaling", "nativeResolutionSceneLayers"].some((key) => output[key as keyof RenderProjectSettings] !== appliedOutput[key as keyof RenderProjectSettings])) {
          const wasPixelated = pixelatedUpscaling(playOutput);
          playOutput = output;
          if (appliedQuality && wasPixelated !== pixelatedUpscaling(output)) scaling.configureQuality(effectiveResolution(appliedQuality.resolution));
          options.onRuntimeOutputChanged?.(output);
          // The host sizes a framebuffer that follows its box (it alone measures the box): one extended to fill it, a
          // Native Resolution Scene Layers backbuffer, whose multiple the box decides, and a design size fitted
          // smoothly, whose world draws no larger than shown.
          const followsHost = playFramebufferFollowsContainer(output);
          const framebuffer = followsHost ? null : playFramebufferSize(output);
          if (framebuffer) setSize(framebuffer.width, framebuffer.height);
          else if (!followsHost) resize();
          appliedOutput = output;
        }
        scheduler.invalidate("asset");
      },
      prepare: async (assertCurrent) => {
        assertCurrent();
        markSessionTrail("play: quality change preparing");
        // A failure latched by the settings before these must not refuse them.
        worldRenderer.clearFailure();
        sceneLayerCompositor?.clearFailures();
        await worldRenderer.prepare(assertCurrent);
        for (const layer of sceneLayerCompositor?.layers() ?? []) {
          if (layerLoads.get(layer.layerId)?.ready !== false) await sceneLayerCompositor?.prepare(layer.layerId, assertCurrent);
        }
        assertCurrent();
        markSessionTrail("play: quality change prepared");
      },
      read: (transaction) => {
        const state = sceneRenderingSettings(scene);
        const { shadows, ...quality } = resolveSceneRenderingQuality(scene);
        quality.textures = { ...quality.textures, anisotropy: state.textureAnisotropy };
        const requestedResolution = quality.resolution;
        quality.resolution = effectiveResolution(requestedResolution);
        const pixelatedFullResolution = quality.resolution !== requestedResolution &&
          JSON.stringify(quality.resolution) !== JSON.stringify(requestedResolution);
        const water = sceneWaterQualityDeviceClamp(scene);
        quality.water = { ...quality.water, ...water.quality };
        const shortfalls = confirmedShortfalls = sceneRenderTargetShortfalls(scene);
        const shadowRoom = findSceneShadowController(scene)?.roomLimit;
        const limits = [...water.limits,
          ...(shortfalls.length ? [describeShortfalls(shortfalls)] : []),
          ...(shadowRoom ? [shadowRoom] : []),
          ...(pixelatedFullResolution ? ["Upscaling Pixelated draws at full resolution: Resolution Scale does not apply."] : [])];
        return { revision: transaction.revision, status: transaction.clamped || limits.length || quality.textures.anisotropy !== transaction.settings.render.quality?.textures.anisotropy ? "clamped" : "applied",
          message: limits.join(" ") || (transaction.clamped ? "Clamped rendering settings presented." : "Rendering settings presented."),
          effective: { frameCap: transaction.settings.frameCap, render: withoutShortfalls({ ...transaction.settings.render,
            quality, shadows, cel: state.cel, mode: state.mode,
            environmentLighting: state.environmentLighting, effects: state.effects,
            water: { ...normalizeWaterProjectSettings(transaction.settings.render.water), ...drawnWaterStyling(scene) } }, shortfalls) } };
      },
      publish: (acknowledgement) => {
        lastScalabilityStatus = acknowledgement;
        options.onScalabilityApplied?.(acknowledgement);
      },
      invalidate: () => scheduler.invalidate("asset"),
      retainResources: () => {
        const world = worldRenderer.retainResources();
        const layers = sceneLayerCompositor?.retainResources();
        return () => { try { world(); } finally { layers?.(); } };
      },
    });
    onRollback(() => runtimeScalability?.dispose());
  }
  /** Why the paused view cannot draw a frame that leaves its game time alone; undefined when it can. */
  const pausedRedrawIssue = (): string | undefined => {
    const worldIssue = pausedSceneRedrawIssue(scene);
    if (worldIssue) return worldIssue;
    for (const layer of sceneLayerCompositor?.layers() ?? []) {
      const issue = pausedSceneRedrawIssue(layer.scene);
      if (issue) return issue;
    }
    return undefined;
  };
  /**
   * Asks for the next frame of a paused view whose restored context still settles (`restoredSettling`): it draws nothing
   * by itself, and the restored canvas is empty. A load presents its own frame.
   */
  const requestRestoredFrame = () => {
    if (restoredSettling !== null && binding.paused && !worldLoading && !pausedRedrawIssue()) scheduler.requestPausedFrame();
  };
  const layersDrawable = () => {
    try { return layersHidden || sceneLayerCompositor?.isReady() !== false; } catch { return false; }
  };
  const renderLoop = () => {
    if (disposed || contextLost || registeredView?.enabled === false) return;
    // Babylon invokes all render callbacks for each registered view. A loading
    // permit belongs to this canvas and must not draw into a sibling's blit.
    if (registeredView && engine.activeView && engine.activeView !== registeredView) return;
    frameCopyReady = false;
    pendingPerformanceReceipt = null;
    pendingFrameReportReceipt = null;
    frameShowsWorldLoad = null;
    frameOwners.clear();
    const measurePhases = framePhaseLeaseFrames > 0 || performanceFeed.active;
    if (framePhaseLeaseFrames > 0) framePhaseLeaseFrames--;
    const preparationStart = measurePhases ? performance.now() : 0;
    applyRenderingQuality();
    outlineHost.refreshSettings();
    if (!worldLoading) runtimeScalability?.advance();
    if (!registeredView) { syncPlayPixelArt(); syncLockedViewSize(); }
    const sampled = snapshotAdmitted && appliedSnapshotIdentity && !snapshots.hasNewShared(sharedFrameLimit()) ? admittedSnapshot : prepareSnapshot();
    streamAdmission?.sync();
    // The frame's own time paces the cap, view blends and cables; performance.now() also counts the frame's work so far.
    const frameStart = frameClockMs();
    const loadingFrame = hasLoadingFrame();
    // GPU backpressure last, so only a frame that would render can be skipped (`frame-backpressure.ts`); a loading
    // owner's presentation frame is never held behind the frames already queued.
    if (!shouldRenderFrame(frameStart, loadingFrame) || !frameBackpressure.admit(loadingFrame)) {
      return;
    }
    frameWasLoading = loadingFrame;
    existingGpuProbe(engine)?.frameStarted();
    stepViewBlend(frameStart);
    // Measure render cost only, not wall-clock gap since the previous
    // rendered frame — a frozen obstructed viewport can idle for seconds
    // between frames, and that gap would read as a catastrophic frame time.
    const renderStart = performance.now();
    presentationStats.attempted += 1;
    if (measurePhases) presentationStats.preparationMs = renderStart - preparationStart;
    const profileReceipt = performanceFeed.active ? performanceFeed.begin({
      frameId: engine.frameId, tickId: sampled?.tickIndex ?? 0, sceneGeneration: loadGeneration,
      preparationMs: presentationStats.preparationMs + (registeredView ? admissionPreparationMs : 0),
      submissionMs: 0, drawCalls: 0,
      width: sceneViewRenderSize(scene, scene.activeCamera?.outputRenderTarget).width,
      height: sceneViewRenderSize(scene, scene.activeCamera?.outputRenderTarget).height,
      resolutionScale: 1 / (options.playMode && !presentRtt ? worldLevel : engine.getHardwareScalingLevel()), loading: loadingFrame,
    }) : null;
    admissionPreparationMs = 0;
    let coherentFrame = true;
    /** Whether the world view's graph ran this frame, its output pass writing into the backbuffer. */
    let worldDrewOutput = false;
    /** Why the world made this frame incoherent, for `heldFrames`. */
    let holdReason: string | undefined;
    beginEngineDrawCallFrame(engine);
    beginDrawPassFrame(drawPasses);
    copyOverlayBatchStats(NO_LAYER_BATCHES, layerBatches.current);
    // Water created or enabled since the last update (an editor edit or drop, a Play spawn) settles before the world's
    // strict probes below request its variants, and counts in this frame's draw calls. A load frame that draws no world
    // leaves it to the load's own settle, so spawn batches arriving over frames never settle partial sets.
    if (!worldLoading || pendingPresentations.has("world")) settleSceneWater(scene);
    if (rttPresent) rttPresent.bind();
    // Animated tiles stay on their first frame in editor views; only Play's
    // runtime clock (`tilemapAnimationTime`) advances them.
    if (!options.playMode) {
      // Editor cables simulate only while this view renders (never in Play or
      // hidden/paused views); sleeping cables skip their anchor math.
      if (stepEditorCables(scene, frameStart)) scheduler.invalidate("asset");
    }
    const frameScope = frameReportFeed.active && (!worldLoading || pendingPresentations.has("world"))
      ? beginRenderFrameCapture(engine) : null;
    const frameReportReceipt = frameScope ? frameReportFeed.candidate({ ...frameScope.capture.report, frame: {
      renderFrameId: engine.frameId, snapshotFrameId: sampled?.frameId ?? 0, tickId: sampled?.tickIndex ?? 0,
      sceneGeneration: loadGeneration, sceneLoadId: worldLoadId, sceneAssetGuid: worldSceneAssetGuid ?? lastSceneAssetGuid, viewId: scene.uniqueId,
      width: sceneViewRenderSize(scene, scene.activeCamera?.outputRenderTarget).width,
      height: sceneViewRenderSize(scene, scene.activeCamera?.outputRenderTarget).height,
      backend: "webGLVersion" in engine && engine.webGLVersion === 2 ? "webgl2"
        : "webGLVersion" in engine && engine.webGLVersion === 1 ? "webgl1" : "unknown",
    } }) : null;
    // The Engine measures its own frames, which other views share and this one may sit out (a frame cap, GPU
    // backpressure): while this view draws, everything timed by the Engine's delta reads the view's own.
    const engineClock = engine as unknown as { _deltaTime: number };
    const engineDelta = engineClock._deltaTime;
    engineClock._deltaTime = scheduler.takeFrameDelta(engineDelta);
    // An editor view that idled holds its image from the first frame it is active again, which may fail or be held back.
    if (repeatedFrames && registeredView && !mayRepeat(frameStart)) holdPresentedImage(engine, registeredView);
    // Loads, first presentations, captures, recordings, read-backs and GPU probes need the frame on the GPU.
    repeatedFrames?.begin(frameStart, mayRepeat(frameStart) && !loadingFrame && !worldLoading && !pendingPresentations.size && !frameScope && !profileReceipt &&
      !presentedImageRequests.length && !existingGpuProbe(engine)?.active && !existingGpuBusyProbe(engine)?.measuring && !webGlCallsTimed(engine) && !webGlDrawsStubbed(engine));
    let repeated: boolean;
    // A layer whose effects still compile is left out of a frame, which the next one mends: a paused view has no next one.
    const everyLayerDraws = restoredSettling === null || layersDrawable();
    try {
      // Held camera controls step here, before anything reads the camera; one that throws holds the frame, as below.
      viewFrames?.run(frameStart);
      let presentingLayers = NO_PRESENTING_LAYERS;
      if (pendingPresentations.size) {
        const presenting = new Set<string>();
        for (const pending of pendingPresentations.values()) if (pending.owner) presenting.add(pending.owner.layerId);
        presentingLayers = presenting;
      }
      const drawOwner = (key: string, draw: () => boolean, fallback?: () => void) => {
        const pending = pendingPresentations.get(key);
        if (!pending) { draw(); return; }
        if (presentationFenceWaiting()) {
          // Its own attempt drew and is on screen while its fence waits: it draws again like any steady owner, with no
          // probe, so a new layer never leaves the screen for the frames between its first draw and its acknowledgement.
          if (pending.rendered && pending.submission && draw()) frameOwners.set(key, pending);
          return;
        }
        if (!presentationReady(pending)) {
          pending.rendered = false;
          pending.copied = false;
          fallback?.();
          return;
        }
        if (pending.rendered || pending.submission) {
          if (draw() && pending.rendered) frameOwners.set(key, pending);
          return;
        }
        if (key === "world" && startingDraw && !startingDraw.done) {
          // Drawn is enough: variants its post-draw probe requests draw in a later starting-state frame. Particle
          // systems that have not started draw in it too.
          const drawWorld = () => worldRenderer.render(true).rendered;
          let drew = false;
          startingDraw.frame(() => {
            drew = true;
            return particleService ? particleService.drawingUnstartedSystems(drawWorld) : drawWorld();
          });
          if (drew || !startingDraw.done) {
            // Never presented: the loading frame shows the clear colour, as the loading frames before it did.
            engine.clear(scene.clearColor, true, true, true);
            pending.restart?.();
            return;
          }
          // It ended without drawing in this frame (its last draw left nothing undrawn, or a budget ended it), so this
          // frame presents rather than show one more cleared loading frame. Readiness is asked again now that it is done:
          // its staged meshes and spawnable particle systems leave, which the presented frame must not draw.
          if (!presentationReady(pending)) {
            pending.rendered = false;
            pending.copied = false;
            fallback?.();
            return;
          }
        }
        // Staged meshes are shown only for the starting-state frames, which are never presented.
        if (key === "world") releaseStaged();
        pending.copied = false;
        const submission = submitPresentedFrame(engine, () => {
          pending.attempts += 1;
          const rendered = draw();
          pending.rendered = rendered && presentationReady(pending);
        }, { errorStateKnownClear: pending.errorsCleared });
        pending.submission = submission;
        // Unproven until this attempt's own fence-time read; a cancelled attempt leaves it unread.
        pending.errorsCleared = false;
        if (pending.rendered) {
          frameOwners.set(key, pending);
          // A validated draw is progress beyond shader readiness. Observed
          // software-GL completion can outlast that earlier budget even after
          // the canvas copy. Give completion its own bounded budget, without
          // acknowledging before both this owner's fence and copy finish. The
          // fence is polled without blocking, so this budget also spans the
          // driver compiling the draw's programs: the longest compile the
          // loading budgets already tolerate.
          if (!pending.completionStarted) {
            pending.completionStarted = true;
            pending.timer.restart(SCENE_DRIVER_COMPILE_TIMEOUT_MS);
          }
        }
        void submission.completed.then(() => {
          if (pending.submission !== submission) return;
          pending.submission = null;
          // The fence-time read left the error state cleared for this owner's next attempt.
          pending.errorsCleared = true;
          finishPresentation(key, pending);
        }, (error: unknown) => {
          if (pending.submission !== submission) return;
          if (pendingPresentations.get(key) === pending) cancelPresentation(withMaterialFailures(error), key);
        });
      };
      // Layer Component previews draw into their targets before the editor view samples them.
      if (layerPreviews) {
        layerPreviews.renderPending();
        if (layerPreviews.pending) scheduler.invalidate("asset");
      }
      // The layers' atlas uploads and cell copies, before the world, so none falls in the backbuffer's pass after it.
      if (sceneLayerCompositor && !layersHidden) {
        enterDrawPass(engine, "layers", true);
        try {
          // World Layer Components draw their targets here, each its own loading owner.
          sceneLayerCompositor.beforeWorld(presentingLayers, (layerId, draw, fallback) => drawOwner(`layer:${layerId}`, draw, fallback));
        } finally {
          leaveDrawPass(engine);
        }
      }
      // A frame that loads an owner or is captured for a frame report may turn incoherent after it wrote (a failed
      // presentation, a capture not ready to present): its shown image is held before anything writes, as before.
      if (registeredView && (pendingPresentations.size > 0 || frameScope)) holdPresentedImage(engine, registeredView);
      if (!worldLoading || pendingPresentations.has("world")) drawOwner("world", () => {
        const result = frameScope
          ? frameScope.capture.stage(scene, { name: "World output", kind: "composition", sceneId: lastSceneAssetGuid },
            () => worldRenderer.render(true))
          : worldRenderer.render(pendingPresentations.has("world"));
        worldDrewOutput = result.drewOutput === true;
        coherentFrame = result.rendered && (!frameScope || result.readyForPresentation);
        if (!coherentFrame) {
          holdReason = result.reason ?? (result.rendered ? HELD_FRAME_LABELS.unpresentable : HELD_FRAME_LABELS.invalidated);
        }
        syncCompileHold(worldRenderer.holdingForCompiles);
        return result.readyForPresentation;
      }, () => {
        // A newly bound output may invalidate admission between scheduling and
        // drawing. Only explicit world loading may present ready layers over a
        // clear; an active world must retain its last complete image.
        if (worldLoading) engine.clear(scene.clearColor, true, true, true);
        else {
          coherentFrame = false;
          holdReason = HELD_FRAME_LABELS.presentationNotReady;
        }
      });
      else engine.clear(scene.clearColor, true, true, true);
      // A frame held back before the world wrote its output: the backbuffer still holds the shown image, which the
      // layers are about to draw over, so it is held now and put back at the step's end. A steady frame whose world drew
      // its output and then turned incoherent (readiness changed during the draw) shows that whole frame instead
      // (`registered-view-admission.ts`).
      if (!coherentFrame && !worldDrewOutput && registeredView) holdPresentedImage(engine, registeredView);
      if (worldCover?.begun && !worldLoading && appliedSnapshotIdentity) { worldCover = null; settleEmissiveLight(scene); }
      if (worldLayersHidden()) {
        // The Scene's own layers draw with its world, where neither shows: the clear takes both.
        if (sceneLayerCompositor && !layersHidden) {
          enterDrawPass(engine, "layers", true);
          try {
            sceneLayerCompositor.renderHidden(presentingLayers, (layerId, draw, fallback) => drawOwner(`layer:${layerId}`, draw, fallback));
          } finally {
            leaveDrawPass(engine);
          }
        }
        // The other layers, a loading screen among them, show over the clear colour. Also in a frame found incoherent once
        // the world had drawn its output, which may reach the canvas.
        if (coherentFrame || worldDrewOutput) engine.clear(scene.clearColor, true, true, true);
      }
      refreshLayerInput();
      if (sceneLayerCompositor && !layersHidden) {
        enterDrawPass(engine, "layers", true);
        try {
          const compositor = sceneLayerCompositor;
          countOverlayBatches(layerBatches.current, () =>
            compositor.render(presentingLayers, (layerId, draw, fallback) => drawOwner(`layer:${layerId}`, draw, fallback)));
        } finally {
          leaveDrawPass(engine);
        }
      }
      if (!coherentFrame) {
        for (const pending of frameOwners.values()) {
          if (pending.copied) continue;
          // This candidate never reached the canvas. Its fence cannot certify
          // a later retry, which needs its own validation scope and submission.
          pending.rendered = false;
          const submission = pending.submission;
          pending.submission = null;
          submission?.cancel();
        }
        presentationStats.held += 1;
        heldFrames.count(holdReason ?? HELD_FRAME_OTHER);
        if (frameReportFeed.active) scheduler.requestPausedFrame();
        // A held frame (shaders compiling, an unready output) retries at the full cap.
        scheduler.noteActivity();
        return;
      }
      // The backbuffer's pass is still open here, after the frame's last draw into it: a frame whose layers cleared
      // depth and stencil before they read them leaves nothing the next frame reads (`backbuffer-invalidate.ts`).
      if (options.playMode && !rttPresent && sceneLayerCompositor && !layersHidden && sceneLayerCompositor.depthClears)
        invalidateBackbufferDepthStencil(engine);
      frameShowsWorldLoad = worldLoading || worldCover ? null : worldLoadId;
      if (rttPresent) {
        const showsWorldLoad = frameShowsWorldLoad;
        const owners = [...frameOwners];
        const copyStart = profileReceipt ? performance.now() : 0;
        void rttPresent.blit().then(() => {
          acknowledgeFrameCopy(owners, profileReceipt, profileReceipt ? performance.now() - copyStart : 0, frameReportReceipt, showsWorldLoad);
        }, (error: unknown) => {
          if (frameReportReceipt) frameReportFeed.cancel(`Frame presentation failed: ${String(error)}`);
          if (!owners.length && !disposed) console.warn(`[render] RTT presentation failed: ${String(error)}`);
          for (const [key, pending] of owners) {
            if (pendingPresentations.get(key) === pending) cancelPresentation(error instanceof Error ? error : new Error(String(error)), key);
          }
        });
      }
    } catch (error) {
      frameReportFeed.cancel(`Frame capture failed: ${String(error)}`);
      if (!pendingPresentations.size) {
        // Thrown out of this render callback, the error would end Babylon's frame before it queues the next one:
        // the shared Engine's loop, and every view on it, would stop for good. Hold the frame instead (the view keeps
        // its last image) and retry on the next; say so once per distinct failure, not every frame.
        const reason = `Frame failed: ${error instanceof Error ? error.message : String(error)}`;
        presentationStats.held += 1;
        heldFrames.count(reason);
        if (!reportedFrameFailures.has(reason)) {
          reportedFrameFailures.add(reason);
          // The stack in the message itself: a log reader that keeps only the text (a test harness, a session report)
          // still learns where the frame failed.
          console.error(`[render] A frame failed and was held; the view keeps its last image and retries. ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
        }
        scheduler.noteActivity();
        return;
      }
      cancelPresentation(error instanceof Error ? error : new Error(String(error)));
      return;
    } finally {
      repeated = repeatedFrames?.end() === true;
      engineClock._deltaTime = engineDelta;
      endDrawPassFrame(drawPasses);
      frameScope?.dispose();
      // Capture counters change during collection; receipt rows share the bounded arrays.
      if (frameScope && frameReportReceipt) Object.assign(frameReportReceipt.report, frameScope.capture.report);
    }
    pendingFrameReportReceipt = frameReportReceipt;
    if (sampled) lastRenderedSnapshotFrame = sampled.frameId;
    presentationStats.drawn += 1;
    if (repeated) {
      // Nothing was submitted: the canvas already shows this frame, so there is nothing to copy or to wait for.
      presentationStats.repeated += 1;
      stepRepeated = true;
      frameBackpressure.withdraw();
      framePresented = true;
    } else frameCopyReady = true;
    lastDrawCalls = readEngineDrawCalls(engine);
    publishDrawPassFrame(drawPasses);
    existingGpuProbe(engine)?.frameDrawn();
    copyOverlayBatchStats(layerBatches.current, layerBatches.last);
    copyLayerFrameStats(sceneLayerCompositor && !layersHidden ? sceneLayerCompositor.frameStats : NO_LAYER_FRAME, layerFrame);
    scheduler.noteRendered(frameStart, performance.now(), renderStart);
    // A paused game draws on while its next Water Style gets ready: the preparation goes by frames.
    if (sceneWaterStylePending(scene)) scheduler.requestPausedFrame();
    if (restoredSettling !== null) {
      const { lastFrame } = restoredSettling;
      restoredSettling.lastFrame = frameStart;
      if (lastFrame === null || !everyLayerDraws || pendingDriverEffects(engine).length > 0) restoredSettling.drawnMs = 0;
      else restoredSettling.drawnMs += Math.min(frameStart - lastFrame, RESTORED_FRAME_MAX_MS);
      if (restoredSettling.drawnMs >= RESTORED_CONTEXT_SETTLE_MS) restoredSettling = null;
      else requestRestoredFrame();
    }
    // After `noteRendered`, so camera motion counts as activity (Half Rate When Idle) though the frame drew it.
    if (cameraMoved?.(scene.frameGraph?.findMainCamera() ?? scene.activeCamera)) scheduler.noteActivity();
    lastRenderCpuMs = performance.now() - renderStart;
    renderCpuMean.add(lastRenderCpuMs);
    if (profileReceipt) {
      profileReceipt.sample.submissionMs = lastRenderCpuMs;
      profileReceipt.sample.drawCalls = lastDrawCalls;
      pendingPerformanceReceipt = profileReceipt;
    }
    if (!registeredView && !rttPresent && !loadingFrame) framePresented = true;
  };
  const presentationObserver = engine.onEndFrameObservable.add(() => {
    if (presentationStats.attempted === attemptedAtFrameEnd) {
      // The picture held for the world stands still, but the game may tick next: it must not read a stick that is gone.
      const holds = holdsPictureForWorld();
      if (holds) refreshLayerInput();
      const standsStill = contextLost || !laidOut || !hasReadyContent() || holds ||
        (registeredView !== null && !registeredViewIsEnabled(registeredView));
      scheduler.noteUndrawnFrame(engine.getDeltaTime(), standsStill);
    }
    attemptedAtFrameEnd = presentationStats.attempted;
    snapshotAdmitted = false;
    if (!registeredView && !rttPresent && frameCopyReady) acknowledgeFrameCopy();
    if (presentedWorldLoad !== null) {
      if (presentedWorldLoad === worldLoadId && !worldShownSettled) {
        settleWorldShown();
        // The Scene's own layers take input from here on: an edit the game opened in one of them opens.
        refreshLayerInput();
      }
      presentedWorldLoad = null;
    }
    if (framePresented) {
      if (pictureRequests.length) {
        const shown = registeredView && viewPresentedDirectly(engine, registeredView) ? engine.getRenderingCanvas() : canvas;
        let picture: Promise<Blob | null>;
        try { picture = shown ? presentedPicture(shown) : Promise.resolve(null); } catch { picture = Promise.resolve(null); }
        for (const resolve of pictureRequests.splice(0)) resolve(picture);
      }
      if (presentedImageRequests.length) {
        // What the player sees, read in the task that presented it: the Engine canvas while this view presents
        // directly, else the view canvas holding the copy.
        const shown = registeredView && viewPresentedDirectly(engine, registeredView) ? engine.getRenderingCanvas() : canvas;
        let sample: PresentedImageSample | null;
        try { sample = shown ? samplePresentedImage(shown) : null; } catch { sample = null; }
        answerPresentedImageRequests(sample);
      }
      // A strict probe walks the whole frame path (shadow admission, light block): only a frame that confirms a
      // scalability transaction or releases post-processing programs asks; steady frames probe in their own readiness.
      if (sceneRenderTargetShortfalls(scene) !== confirmedShortfalls) runtimeScalability?.reread();
      if ((runtimeScalability?.awaitsPresentation || postProcessingPrograms?.releaseWhenReady) && !worldLoading) {
        // A stored preparation failure rethrows until the coordinator's retry
        // succeeds. It must not escape endFrame and stop the shared Engine loop.
        let ready: boolean;
        try { ready = !sceneWaterStylePending(scene) && worldRenderer.isReady() && sceneLayerCompositor?.isReady() !== false; } catch { ready = false; }
        if (ready) {
          runtimeScalability?.presented();
          // The graphs drawn with post-processing on again hold their programs now.
          if (postProcessingPrograms?.releaseWhenReady) releasePostProcessingPrograms();
        }
      }
      const presentedAt = performance.now();
      // Only Play handles pace frames: their presented-frame interval measures
      // sustainable frame cost. Editor/prefab viewports are free-running, so
      // the same interval mostly measures host event-loop contention — they
      // report cpuMs only.
      const presentationSignals = options.playMode === true;
      // GPU timing only means this view when it owns the Engine's render —
      // siblings would fold their cost into the same counter.
      const sole = soleRenderingView();
      if (sole && presentationSignals && !rendererGpuLease && engine.getCaps().timerQuery) {
        rendererGpuLease = acquireEngineGpuTiming(engine);
      }
      const counter = presentationSignals && sole && engine.getCaps().timerQuery ? engine.getGPUFrameTimeCounter() : null;
      lastPressureSample.presentationMs = presentationSignals && previousFramePresented
        ? presentedAt - lastPresentedAt
        : null;
      lastPressureSample.cpuMs = lastRenderCpuMs;
      lastPressureSample.gpuMs = counter && counter.count > 0 ? counter.current / 1_000_000 : null;
      pressureSampled = true;
      lastPresentedAt = presentedAt;
      if (!registeredView) syncLockedViewSize();
      // After the loaded Scene's first frame has presented: what it waits for goes first.
      if (!worldLoading && pendingPresentations.size === 0) selectionWarmUp?.step();
    }
    previousFramePresented = framePresented;
    framePresented = false;
    frameCopyReady = false;
    pendingPerformanceReceipt = null;
    pendingFrameReportReceipt = null;
  });
  onRollback(() => engine.onEndFrameObservable.remove(presentationObserver));
  // Without a game: a view paces its cap on the display as Play does, measured first among the Engine's frame-start
  // observers, since views are admitted by later ones.
  const viewFrameStart = editorActivity
    ? engine.onBeginFrameObservable.add(() => { if (!disposed) scheduler.noteViewFrame(frameClockMs()); }, undefined, true) : null;
  onRollback(() => engine.onBeginFrameObservable.remove(viewFrameStart));
  // While a game plays on the Engine, its frames run right after the browser's rendering update. The editor's Play shares
  // the project Engine, whose own viewports it holds meanwhile: they are back in the animation frame once it is released.
  const framePhase = options.playMode ? playFramePhase(engine) : null;
  onRollback(() => framePhase?.release());
  // Under a cap that leaves refreshes out, the next animation frame is asked for just before its slot. A load goes by
  // Engine frames, so it keeps every one, as does a lost context.
  framePhase?.pace(() => {
    if (disposed || contextLost || pendingPresentations.size > 0 || hasPendingOwners()) return 0;
    const at = scheduler.nextAnimationFrameAt(gameFrames !== null);
    return at === Number.POSITIVE_INFINITY ? 0 : at;
  });
  /** Work that goes by the Engine's frames, not by the view's own: its probes poll at each, textures get their mip levels in turn. */
  const countsEngineFrames = () => existingGpuProbe(engine)?.active === true || existingGpuBusyProbe(engine)?.measuring === true ||
    nearestTexturesWaiting(engine);
  // Any other view: an editor view's next slot, or every animation frame while it loads or is no editor's; none while it
  // draws nothing, so an editor view held under Play leaves the game's pace alone. A load that waits for its view to be
  // shown needs no frames until then.
  const framePacing = options.playMode ? null : viewFramePacing(engine, () => {
    if (registeredView && !registeredViewIsEnabled(registeredView)) return Number.POSITIVE_INFINITY;
    if (contextLost || ((pendingPresentations.size > 0 || hasPendingOwners()) && scheduler.canPresentLoadingFrame())) return 0;
    const at = scheduler.nextAnimationFrameAt(false);
    if (at === Number.POSITIVE_INFINITY) return at;
    return !editorActivity || countsEngineFrames() ? 0 : at;
  });
  onRollback(() => framePacing?.release());
  if (framePacing) scheduler.onPacingChanged = framePacing.retime;
  onRollback(() => engine.stopRenderLoop(renderLoop));
  engine.runRenderLoop(renderLoop);

  // Play's game-frame cadence: first among the Engine's frame-start observers, so an in-process runtime runs its frame
  // before any view samples. The tick's signal leaves once this frame has sampled (`prepareSnapshot`), or at the
  // frame's end when nothing sampled (a view that does not draw this frame).
  const beginGameFrame = () => {
    if (disposed) return;
    const now = frameClockMs();
    // Every animation frame measures the display, which paces a frame cap at an even division of its refresh rate.
    scheduler.noteDisplayFrame(now);
    const source = gameFrames;
    if (!source) return;
    if (!scheduler.shouldRunGameFrame(now)) return;
    scheduler.noteGameFrame(now);
    gameFramePending = now;
    source.beforeSample(now);
  };
  const gameFrameStart = options.playMode ? engine.onBeginFrameObservable.add(beginGameFrame, undefined, true) : null;
  const gameFrameEnd = options.playMode ? engine.onEndFrameObservable.add(signalGameFrame) : null;
  onRollback(() => {
    engine.onBeginFrameObservable.remove(gameFrameStart);
    engine.onEndFrameObservable.remove(gameFrameEnd);
  });

  const onVisibility = () => {
    const hidden = document.visibilityState === "hidden";
    // Shown again: the first game frame carries no elapsed time (the game did not run while hidden).
    if (!hidden && !scheduler.gateState().documentVisible) {
      gameFrames?.resetClock();
      holdPictureForWorld();
    }
    // The system may drop a hidden page's canvas: the first frame shown again is submitted whatever it repeats.
    repeatedFrames?.release();
    scheduler.setDocumentVisible(!hidden);
    // A hidden page's timers run late: its one animation frame is asked for now and comes when it is shown.
    framePhase?.wake();
  };
  if (typeof document !== "undefined") {
    onRollback(() => document.removeEventListener("visibilitychange", onVisibility));
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
  }

  const contextLostObserver = engine.onContextLostObservable.add(() => {
    repeatedFrames?.release();
    if (disposed) return;
    contextLost = true;
    // The picture is gone with the context: nothing is left to hold.
    if (worldCover) worldCover.holdUntil = -Infinity;
    framePhase?.wake();
    framePacing?.retime();
    stubWebGlDraws(engine, false);
    timeWebGlCalls(engine, false);
    finalAuthoringDrain?.abort(new Error("The graphics context was lost during final scene capture."));
    runtimeMaterialEdits.cancelAll();
    frameReportFeed.cancel("The graphics context was lost before frame capture completed.");
    presentationStats.contextLosses += 1;
    answerPresentedImageRequests(null);
    for (const resolve of pictureRequests.splice(0)) resolve(Promise.resolve(null));
    loadGeneration += 1;
    contextLossGenerations.add(loadGeneration);
    cancelPresentation(contextLostError());
    markSessionTrail(`${trailView}: graphics context lost`);
    recordSessionTrailEvent(SessionTrailEventKind.contextLost, `${trailView}: loss ${presentationStats.contextLosses} of this view`);
    engineCommandBus.dispatch({ type: "log", message: "WebGL context lost" });
  });
  onRollback(() => engine.onContextLostObservable.remove(contextLostObserver));
  const contextRestoredObserver = engine.onContextRestoredObservable.add(() => {
    if (disposed) return;
    contextLost = false;
    presentationStats.contextRestorations += 1;
    markSessionTrail(`${trailView}: graphics context restored`);
    recordSessionTrailEvent(SessionTrailEventKind.contextRestored, `${trailView}: restoration ${presentationStats.contextRestorations} of this view`);
    engineCommandBus.dispatch({
      type: "log",
      message: "WebGL context restored",
    });
    // Every view prepares its graph again by itself (`SceneRenderCoordinator`); the layers forget what they drew too.
    sceneLayerCompositor?.invalidate();
    selectionWarmUp?.contextRestored();
    syncCompileHold(false);
    // Babylon rebuilds retained textures/material effects before notifying.
    // Releasing the shared cache here destroys those newly restored resources
    // and leaves other live clients holding disposed wrappers.
    scheduler.invalidate("manual");
    restoredSettling = { drawnMs: 0, lastFrame: null };
    requestRestoredFrame();
  });
  onRollback(() => engine.onContextRestoredObservable.remove(contextRestoredObserver));

  const {
    ownsGamePointer,
    refreshScrollDrag,
    resetJoysticks,
    releaseMouse,
    setInputMode,
    detach: detachGameInput,
  } = createPlayGameInput({
    canvas,
    scene,
    options,
    pointerCanvas,
    sceneLayerCompositor,
    layerTakesInput,
    overlayLayouts,
    acceptsGameInput,
    joysticks,
    uiControls,
    playCursor,
    mouseLock,
    dispatchOverlayPointer,
    overlayPointerState,
    onRollback,
  });

  rebuildPostProcessStack();

  const unsubscribeEditorDrop = engineCommandBus.subscribe((command) => {
    if (command.type !== "editor.drop" || !editor || !options.editorViewportId || command.viewportId !== options.editorViewportId) return;
    engineCommandBus.dispatch({ type: "editor.drop.result", viewportId: command.viewportId,
      requestId: command.requestId, transforms: editor.dropSelectedActors(command.actorIds, command.maxDistance) });
  });
  onRollback(unsubscribeEditorDrop);
  // FontFace registration publishes to the document, so start it only after
  // the synchronous construction steps that can still roll back have succeeded.
  // World readiness awaits it. Bitmap 2D Text rasterizes once when its mesh is
  // built and a late face does not re-rasterize it, so Play and the player gate
  // each text assignment on `acquireSceneSources`, which awaits its faces and
  // fails the slot when one cannot load.
  const initialFonts = options.fontFaceEntries && options.fontFaceEntries.length > 0
    ? fontRegistry.registerAll(options.fontFaceEntries).then(() => {
      if (!disposed && fontRegistry.consumeDirty()) scheduler.invalidate("asset");
    })
    : Promise.resolve();

  let sceneStreamingPaused = false;
  /** The world view holds its last image for effects still compiling
   * (`SceneRenderCoordinator.holdingForCompiles`). */
  let compileHold = false;
  /** Play pauses its game time, audio and particles while the view holds, as
   * for a blocking load, but keeps drawing: the frame that finds the
   * effects ready ends the hold. Resuming never consumes the held interval. */
  const heldForCompiles = () => compileHold && options.playMode === true;
  const applyPause = () => {
    const paused = callerPaused || sceneStreamingPaused || gameTimePaused;
    const held = heldForCompiles();
    setSceneGameTimePaused(scene, gameTimePaused || held);
    for (const layer of sceneLayerCompositor?.layers() ?? []) setSceneGameTimePaused(layer.scene, gameTimePaused || held);
    binding.paused = paused;
    if (paused) resetJoysticks();
    mouseLock?.sync();
    scheduler.setPaused(paused);
    debugOverlay?.setPaused(paused);
    audioService?.setPaused(paused || held);
    particleService?.setPaused(paused || held);
    setDecalTimePaused(scene, paused || held);
  };
  /** When the current run of held frames began, until the hold pauses or ends. */
  let holdSince: number | undefined;
  const syncCompileHold = (held: boolean) => {
    if (held) {
      if (compileHold) return;
      const now = performance.now();
      holdSince ??= now;
      if (now - holdSince < COMPILE_HOLD_PAUSE_DELAY_MS) return;
    } else holdSince = undefined;
    if (held === compileHold) return;
    compileHold = held;
    applyPause();
    options.onCompileHold?.(held);
  };

  const engineHandle: EngineHandle = {
    engine,
    scene,
    scheduler,
    resourceCache,
    scaling,
    editor,
    dispose: () => {
      if (disposed) return;
      markSessionTrail(`${trailView}: disposing`);
      // The Engine's next view (Play after the editor's, the editor's after Play) draws mostly these Effects.
      if (!ownsEngine) bridgeEngineEffects(engine);
      releasePostProcessingPrograms();
      stopKeepingEffects?.();
      // And, once released, the textures this view leases now (`handOverTextures`). A handover it claimed and has not
      // ended joins that hold; without one, it ends here.
      const handedOverTextures = handOverTexturesOnDispose && !ownsEngine ? resourceCache.leasedKeys() : undefined;
      // Before anything is released: disposing the Scene releases its Materials' textures.
      if (retainTexturesOnDispose && !ownsEngine) sharedCache.retainForNextPlay(resourceCache.leasedKeys());
      if (handedOverTextures) endClaimedTextureHandover = null;
      else endTextureHandover();
      resetJoysticks();
      playPortals?.dispose();
      worldShake?.dispose();
      releaseDepthFit();
      scene.onBeforeRenderObservable.remove(drawnViewObserver);
      scene.onAfterRenderObservable.remove(insideFrustumObserver);
      insideFrustum?.dispose();
      runtimeTransformTools?.dispose();
      runtimeTransformTools = null;
      disposed = true;
      // A measurement this view left running, or the frames it follows, must not outlive it on the shared Engine.
      repeatedFrames?.release();
      engine.onResizeObservable.remove(repeatedFramesResize);
      stubWebGlDraws(engine, false);
      timeWebGlCalls(engine, false);
      restoreEngineDebug();
      finalAuthoringDrain?.abort(new Error("The game view stopped during final scene capture."));
      runtimeMaterialEdits.dispose();
      performanceFeed.dispose();
      for (const release of [...gpuObservers]) release();
      rendererGpuLease?.release();
      rendererGpuLease = null;
      frameReportFeed.cancel("The game view was disposed.");
      answerPresentedImageRequests(null);
    for (const resolve of pictureRequests.splice(0)) resolve(Promise.resolve(null));
      pendingPerformanceReceipt = null;
      pendingFrameReportReceipt = null;
      commandSources.dispose();
      sourceRegistry.clear();
      streamAdmission?.clear();
      runtimeScalability?.dispose();
      loadGeneration += 1;
      cancelPresentation(new Error("Scene loading was disposed."));
      settleWorldShown();
      engine.onContextLostObservable.remove(contextLostObserver);
      engine.onContextRestoredObservable.remove(contextRestoredObserver);
      engine.onEndFrameObservable.remove(presentationObserver);
      engine.onBeginFrameObservable.remove(gameFrameStart);
      engine.onBeginFrameObservable.remove(viewFrameStart);
      engine.onEndFrameObservable.remove(gameFrameEnd);
      if (options.playMode) restoreGlCallSavings(engine);
      gameFrames = null;
      releaseNearestTextures();
      releaseViewInput?.();
      releaseViewAdmission?.();
      releaseOffscreenDispatch?.();
      releaseViewless?.();
      unsubscribeEditorDrop();
      releasePlayLoop?.();
      firstDraws?.close();
      releaseStaged();
      releaseMainThreadDecoding?.();
      engine.stopRenderLoop(renderLoop);
      framePhase?.release();
      scheduler.onPacingChanged = null;
      framePacing?.release();
      // Bounded cleanup reporting (`bounded`) stays separate from confirmed
      // actual native release (`actual`): an uncertain report never proves a
      // shared owner stopped being used.
      const bounded: Promise<void>[] = [];
      const actual: Promise<void>[] = [];
      const track = (list: Promise<void>[], report: () => Promise<void> | void) => {
        try {
          const result = report();
          if (result) list.push(result);
        } catch (error) {
          list.push(Promise.reject(error));
        }
      };
      track(bounded, () => retireAttachedStack());
      track(bounded, () => deformerHost.dispose());
      track(bounded, () => outlineHost.dispose());
      track(bounded, () => nativeRetirement.whenDisposed());
      track(bounded, () => worldRenderer.retire());
      track(bounded, () => sceneLayerCompositor?.dispose());
      // High and Full Quality captures own forward views and borrowed outputs.
      track(bounded, () => renderTargetCaptures.clear());
      track(actual, () => nativeRetirement.whenReleased());
      track(actual, () => worldRenderer.whenReleased());
      track(actual, () => renderTargetCaptures.whenReleased());
      track(actual, () => outlineHost.whenReleased());
      track(actual, () => sceneLayerCompositor?.whenReleased());
      // Their Scenes draw with this view's Materials.
      track(actual, () => layerPreviews?.dispose());
      const retired = Promise.all(bounded);
      const released = Promise.all(actual).then(() => {});
      releasedHandle = released;
      playFreeCamInput?.dispose();
      disposeInput?.();
      selectionWarmUp?.dispose();
      editor?.gizmos.dispose();
      editor?.grid.dispose();
      editor?.selection.dispose();
      editor?.sync.dispose();
      // Host-side timers and DOM stop now; the preview RTT and meshes wait
      // for native release with the Scene.
      debugOverlay?.stop();
      playCursor?.dispose();
      mouseLock?.dispose();
      detachGameInput();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      // Document FontFaces are host state; sibling views keep their own faces.
      fontRegistry.dispose();
      audioService?.dispose();
      const reportRetirementFailure = (error: unknown) => {
        console.warn(`[render] Scene resource cleanup report is uncertain: ${String(error)}`);
      };
      const reportReleaseFailure = (error: unknown) => {
        console.warn(`[render] Scene resource cleanup is quarantined: ${String(error)}`);
      };
      const releaseSceneResources = () => {
        playFreeCam?.dispose();
        playViz?.dispose();
        playDebugDraw?.dispose();
        debugOverlay?.dispose();
        debugOverlay = null;
        disposeSnapshotBinding(binding);
        particleService?.dispose();
        releaseGlobalParameters();
        materialLibrary.dispose();
        for (const key of Object.keys(captureMeshSourceAssets(binding)))
          delete (binding as unknown as Record<string, unknown>)[key];
        materialDocuments.clear();
        materialFunctions.clear();
        materialFunctionRecord = {};
        materialDocumentsKey = "";
        releaseInitialSources();
        markSessionTrail(`${trailView}: disposing its Scene`);
        scene.dispose();
        rttPresent?.dispose();
        cacheBinding.dispose(handedOverTextures);
        markSessionTrail(`${trailView}: Scene disposed`);
      };
      if (!ownsEngine) {
        // Pending native work may still borrow Scene, library and cache
        // resources. Stop the view immediately, but release these owners only
        // after actual release confirms; a rejected release quarantines them.
        void retired.catch(reportRetirementFailure);
        const sceneReleased = released.then(releaseSceneResources);
        void sceneReleased.catch(reportReleaseFailure);
        // Frame-gated releases and the Scene's deferred GPU destruction need end
        // frames even when this was the shared Engine's last rendering client.
        drainEngineAfterRelease(engine, sceneReleased);
      } else {
        void retired.catch(reportRetirementFailure);
        void released.catch(reportReleaseFailure);
        releaseSceneResources();
      }
      if (registeredView) {
        engine.unRegisterView(canvas);
        if (options.playMode) {
          // Play borrows the Engine-wide scale while sibling views are held.
          // Restore it before admitting their next native resize/copy. Their
          // unchanged quality snapshots otherwise leave Play's scale installed.
          if (engine.getHardwareScalingLevel() !== previousScaling) {
            engine.setHardwareScalingLevel(previousScaling);
          }
          for (const view of heldEngineViews) {
            if (engine.views?.includes(view)) setRegisteredViewEnabled(view, true);
          }
        }
      }
      if (ownsEngine) {
        releaseResourceCacheForEngine(engine);
        engine.dispose();
      }
      // No frame will ever end a hold the disposed view still has: a host that
      // keeps a `rendering` pause for it must not wait for one.
      if (compileHold) {
        compileHold = false;
        options.onCompileHold?.(false);
      }
      markSessionTrail(`${trailView}: disposed`);
    },
    whenReleased: () => releasedHandle ?? Promise.resolve(),
    handOverTextures: () => { handOverTexturesOnDispose = true; },
    retainTexturesForNextPlay: () => { retainTexturesOnDispose = true; },
    resize,
    setSize,
    loadScene,
    loadSceneAsync,
    prepareRuntimeMaterialEdit: (request) => {
      if (disposed || contextLost || worldLoading) return Promise.reject(new Error("The game view is unavailable or loading."));
      return runtimeMaterialEdits.prepare(request);
    },
    commitRuntimeMaterialEdit: (command) => {
      if (disposed || contextLost || worldLoading) return { success: false, reason: "The game view is unavailable or loading." };
      const result = runtimeMaterialEdits.commit(command);
      if (result.success) { appliedSnapshotIdentity = null; scheduler.invalidate("asset"); scheduler.requestPausedFrame(); }
      return result;
    },
    releaseRuntimeMaterialPreparation: (token) => runtimeMaterialEdits.release(token),
    quiesceAuthoringRevision: async (commandRevision, signal) => {
      if (!Number.isSafeInteger(commandRevision) || commandRevision < 0 || finalAuthoringDrain)
        throw new Error("The final render command fence is invalid or already pending.");
      if (!gameTimePaused || disposed || contextLost || worldLoading)
        throw new Error("Final scene capture requires a complete, paused game view.");
      const controller = new AbortController();
      const cancel = () => controller.abort(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      finalAuthoringDrain = controller;
      const generation = loadGeneration, sceneLoadId = worldLoadId;
      const assert = () => {
        controller.signal.throwIfAborted();
        if (disposed || contextLost || worldLoading || generation !== loadGeneration || sceneLoadId !== worldLoadId)
          throw new Error("The final scene render ownership changed during capture.");
      };
      try {
        // These commands were accepted before the correlated fence. Their cold
        // source preparation may complete while game progression remains held.
        await commandSources.whenReady(undefined, controller.signal);
        assert();
        await drainFinalAuthoringResources(scene, binding, materialLibrary, {
          signal: controller.signal, assertCurrent: assert,
          pendingParticles: (slots) => particleService?.pendingSlotPreparation(slots) ?? [],
          assetName: options.assetName,
        });
        assert();
        return { commandRevision };
      } finally {
        signal.removeEventListener("abort", cancel);
        if (finalAuthoringDrain === controller) finalAuthoringDrain = null;
      }
    },
    pushSnapshot: (buffer: Float32Array) => {
      // Deliveries already queued when the view stopped must not repose it.
      if (disposed) return;
      if (snapshots.push(buffer)) notePlaySnapshotReceived(binding, snapshots.serial);
      appliedSnapshotIdentity = null;
      // The header's frame id alone: the frame that draws it samples the rows, so a snapshot superseded before then is never decoded.
      const frameId = snapshots.latestFrameId();
      if (frameId !== null && frameId !== lastRenderedSnapshotFrame) scheduler.requestPausedFrame();
      if (isPublishedSnapshot(buffer)) {
        playDebugDraw?.noteSimTick(readSnapshotHeader(buffer).tickIndex);
      }
      scheduler.invalidate("snapshot");
    },
    notifySharedSnapshot: (frameId: number) => {
      if (disposed) return;
      releasedSnapshotFrame = frameId;
      syncSharedSnapshot();
    },
    releaseSnapshotFrame: (frameId: number) => {
      releasedSnapshotFrame = frameId;
    },
    attachGameFrames: (source: GameFrameSource | null) => {
      if (!options.playMode) return;
      gameFrames = source;
      gameFramePending = null;
    },
    applyCommand: (command: CommandMessage) => {
      // A stopped view keeps its Scene until native release; queued commands
      // must not spawn or rebind visuals in it.
      if (disposed) return;
      scheduler.noteActivity();
      if (!applyingPreparedCommand)
        finalAuthoringDrain?.abort(new Error(`Runtime render command ${command.type} arrived after the final capture fence.`));
      if (!applyingPreparedCommand && commandSources.receive(command, (prepared) => {
        applyingPreparedCommand = true;
        try { engineHandle.applyCommand(prepared); }
        finally { applyingPreparedCommand = false; }
      })) {
        // Hiding a component does not wait for what its actor loads.
        if (command.type === "assignMesh") hideWaitingComponents(binding, command);
        return;
      }
      streamAdmission?.receive(command);
      if (command.type === "snapshotLayout") {
        refreshPositions();
        // A new layout holds no snapshot yet, and counts them from 1 again.
        if (snapshots.installLayout(command.capacity, command.generation, command.shared)) binding.despawnedSlots.clear();
        appliedSnapshotIdentity = null;
        scheduler.invalidate("snapshot");
        return;
      }
      if (command.type === "setCustomEasingCurves") {
        // This realm's copy of the curves the runtime baked: camera blends and text reveals sample them here.
        setCustomEasingCurves(command.curves);
        scheduler.invalidate("asset");
        return;
      }
      if (!simulationEditMode || (command.type !== "possessCamera" && command.type !== "setFreeCam")) {
        const previous = scene.activeCamera;
        if (applyPlayFreeCamCommand(playFreeCam, command)) afterPlayFreeCamToggle(previous);
      }
      playViz?.applyCommand(command);
      playDebugDraw?.applyCommand(command);
      if (command.type === "setPainter2D") {
        applyPainter2DCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setUIControl2D") {
        const pending = pendingOverlayAssign.get(command.slotId);
        const part = pending?.parts?.find(entry => entry.componentId === command.componentId);
        if (part) part.uiControl = command.uiControl;
        // A visual prepared first may have taken its place since the last frame: it waits for this answer now.
        uiControls.renew();
        applyUIControl2DCommand(binding, command);
        const mesh = meshForPlayComponent(binding, command.slotId, command.componentId);
        // Also while the view takes no input: the next key goes to what has the focus by then. Only no field opens meanwhile.
        if (mesh) uiControls.receive(mesh, command, acceptsGameInput());
        scheduler.invalidate("asset");
      }
      if (command.type === "setText2DAppear") {
        const pending = pendingOverlayAssign.get(command.slotId);
        if (pending && Number.isFinite(command.progress)) {
          const progress = Math.max(0, Math.min(1, command.progress));
          const part = pending.parts?.find((entry) => entry.componentId === command.componentId && entry.meshKind === "2drichtext");
          if (part?.text2d) part.text2d.appearProgress = progress;
          if (pending.primaryComponentId === command.componentId && pending.meshKind === "2drichtext" && pending.text2d) {
            pending.text2d.appearProgress = progress;
          }
        }
        applyText2DAppearCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setText2DEffectsPaused") {
        applyText2DEffectsPausedCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setText2DLetterPoses") {
        const pending = pendingOverlayAssign.get(command.slotId);
        if (pending) {
          const part = pending.parts?.find((entry) => entry.componentId === command.componentId && entry.meshKind === "2drichtext");
          const texts = [part?.text2d, pending.primaryComponentId === command.componentId && pending.meshKind === "2drichtext" ? pending.text2d : undefined];
          for (const text2d of texts) {
            if (!text2d) continue;
            if (command.poses.length) text2d.letterPoses = command.poses;
            else delete text2d.letterPoses;
          }
        }
        applyText2DLetterPosesCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setTilemapCells") {
        applyTilemapCellsCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setSpriteLook") {
        const pending = pendingOverlayAssign.get(command.slotId);
        const part = pending?.parts?.find((entry) => entry.componentId === command.componentId);
        if (part) part.spriteLook = command.look;
        if (pending?.primaryComponentId === command.componentId) pending.spriteLook = command.look;
        applySpriteLookCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setLight") {
        const pending = pendingOverlayAssign.get(command.slotId);
        if (pending && firstLightOf(pending) === command.componentId) pending.light = command.light;
        const part = pending?.parts?.find((entry) => entry.componentId === command.componentId);
        if (part?.light) part.light = command.light;
        applyLightCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setOverlayVisualStyle") {
        const pending = pendingOverlayAssign.get(command.slotId);
        const part = pending?.parts?.find((entry) => entry.componentId === command.componentId);
        if (part) part.overlayStyle = command.style;
        if (pending?.primaryComponentId === command.componentId) pending.overlayStyle = command.style;
        applyOverlayVisualStyleCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setBackgroundBlur") {
        const part = pendingOverlayAssign.get(command.slotId)?.parts?.find((entry) => entry.componentId === command.componentId);
        if (part) part.backgroundBlur = command.properties;
        applyBackgroundBlurCommand(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setRenderTransforms") {
        applyRenderTransformsCommand(binding, command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setOverlayPaintOrder") {
        sceneLayerCompositor?.setPaintOrder(command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setOverlayInheritedOpacity") {
        sceneLayerCompositor?.setInheritedOpacity(command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setComponentTransforms") {
        const pending = pendingOverlayAssign.get(command.slotId);
        if (pending) retainAssignMeshComponentTransforms(pending, command);
        applyComponentTransformsCommand(binding, command);
        appliedSnapshotIdentity = null;
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setCursorVisible") {
        playCursor?.setVisible(command.visible);
        mouseLock?.setCursorVisible(command.visible);
      }
      if (command.type === "setInputMode") {
        setInputMode(command.mode);
        mouseLock?.setInputMode(command.mode);
      }
      if (command.type === "setMouseLock") mouseLock?.setAllowed(command.allowed, command.ask);
      if (command.type === "sceneLayerFocusHeld") uiControls.focusHeld = command.held;
      if (command.type === "setGamepadRumble") applyGamepadRumble(command);
      if (command.type === "vibrateDevice") applyDeviceVibration(command);
      if (command.type === "copyToClipboard") applyClipboardWrite(command);
      if (command.type === "openUrl") applyOpenUrl(command);
      if (command.type === "requestDeviceMotion") options.onDeviceMotionRequest?.();
      if (command.type === "spawn") {
        captureActorSlots.set(command.slotId, command.actorGuid);
        runtimeComponentTokens.delete(command.slotId);
        if (command.runtimeIdentity) runtimeActorIdentities.set(command.slotId, command.runtimeIdentity);
        else runtimeActorIdentities.delete(command.slotId);
        renderTargetCaptures.registerActor(command.actorGuid, () => binding.meshes.get(command.slotId) ?? null);
        appliedSnapshotIdentity = null;
        audioService?.noteActorSlot(command.actorGuid, command.slotId);
        if (command.sceneLayerId) {
          worldPlaySlots.delete(command.slotId);
          sceneLayerCompositor?.noteSpawn(
            command.slotId,
            command.sceneLayerId,
            command.actorGuid,
          );
          syncOverlaySlot(command.slotId);
        } else {
          worldPlaySlots.add(command.slotId);
          sceneLayerCompositor?.noteSpawn(
            command.slotId,
            undefined,
            command.actorGuid,
          );
          const pendingWorld = pendingOverlayAssign.get(command.slotId);
          if (pendingWorld) {
            applyAssignMesh(scene, binding, pendingWorld);
            pendingOverlayAssign.delete(command.slotId);
          }
        }
      }
      if (command.type === "despawn") {
        const actorGuid = captureActorSlots.get(command.slotId);
        if (actorGuid) runtimeTransformTools?.actorRemoved(actorGuid, command.slotId);
        if (actorGuid) renderTargetCaptures.removeActor(actorGuid);
        audioService?.forgetActorSlot(command.actorGuid, command.slotId, command.place);
        captureActorSlots.delete(command.slotId);
        runtimeActorIdentities.delete(command.slotId);
        runtimeComponentTokens.delete(command.slotId);
        appliedSnapshotIdentity = null;
        pendingOverlayAssign.delete(command.slotId);
        worldPlaySlots.delete(command.slotId);
        sceneLayerCompositor?.noteDespawn(command.slotId);
        forgetPlayRenderTransforms(binding, command.slotId);
        insideFrustum?.releaseSlot(command.slotId);
        const previousCamera = scene.activeCamera;
        snapshots.forgetSlot(command.slotId);
        despawnPlaySlot(binding, command.slotId, command.serial);
        refreshPlayActiveCamera(scene, binding);
        rebuildIfActiveCameraChanged(previousCamera);
      }
      if ((command.type === "sceneLoading" || command.type === "activeScene") && command.sceneLoadId > worldLoadId) {
        runtimeTransformTools?.clear();
        frameReportFeed.cancel("The runtime changed Scene before frame capture completed.");
        renderTargetCaptures.clear();
        captureActorSlots.clear();
        runtimeActorIdentities.clear();
        runtimeComponentTokens.clear();
        particleService?.retireSlots((slotId) => worldPlaySlots.has(slotId));
        appliedSnapshotIdentity = null;
        runtimeMaterialEdits.cancelAll();
        worldLoadId = command.sceneLoadId;
        worldSceneAssetGuid = command.sceneAssetGuid;
        postProcessParameters.clear();
        worldLoading = true;
        worldCover = options.playMode ? { sceneLoadId: command.sceneLoadId, begun: false, holdUntil: 0, layers: new Set(), held: false } : null;
        // Whoever waited for the load this one replaces waits no longer.
        settleWorldShown();
        worldShownSettled = false;
        firstDraws?.pause();
        const sceneLoadId = command.sceneLoadId;
        instanceCompileHold = () => worldLoading && sceneLoadId === worldLoadId;
        // The load prepares the view once its Scene, camera and quality are in. A preparation a frame of the world it
        // replaces asked for (the empty world before the first Scene) would be rebuilt for each of those.
        worldRenderer.supersedeRequestedPreparation();
        worldRenderer.invalidate();
        // A presented load's starting-state draw ends here: the next level keeps none of its Effects.
        endStartingDraw();
        releaseStaged();
        cancelPresentation(new Error("Scene loading was superseded."), "world", true);
      }
      // A failed load never reaches the warm-up that ends its hold, or the first frame that ends a texture handover.
      if (command.type === "sceneBegan" && worldCover?.sceneLoadId === command.sceneLoadId) {
        worldCover.begun = true;
        // The next frame applies the pose sent before this, also when it has the frame id of the load's own (a paused start).
        appliedSnapshotIdentity = null;
        scheduler.requestPausedFrame();
        scheduler.invalidate("snapshot");
      }
      if (command.type === "sceneBeginHeld" && worldCover?.sceneLoadId === command.sceneLoadId) {
        worldCover.held = command.held;
        if (!command.held) holdPictureForWorld();
      }
      if (command.type === "sceneStreamBegan") {
        scheduler.requestPausedFrame();
        scheduler.invalidate("snapshot");
      }
      if (command.type === "sceneLoadFailed" && command.sceneLoadId === worldLoadId) {
        worldCover = null;
        settleEmissiveLight(scene);
        settleWorldShown();
        instanceCompileHold = null;
        releaseStaged();
        endTextureHandover();
      }
      if (command.type === "sceneLayerLoading") {
        const previous = layerLoads.get(command.layerId);
        if (!previous || previous.loadId < command.layerLoadId) {
          particleService?.retireSlots((slotId) => sceneLayerCompositor?.layerIdForSlot(slotId) === command.layerId);
          cancelPresentation(new Error("SceneLayer loading was superseded."), `layer:${command.layerId}`);
          layerLoads.set(command.layerId, { loadId: command.layerLoadId, ready: false });
        }
      }
      if (command.type === "sceneLayerCreate") {
        // Those made once the world presented, in Begin Play, are none the game waits for.
        if (command.ownerSceneGuid !== null && command.ownerSceneGuid === worldSceneAssetGuid) {
          worldLayers.add(command.layerId);
          if (worldLoading) worldCover?.layers.add(command.layerId);
        }
        const layer = sceneLayerCompositor?.create(command);
        // Layers follow the world view's project settings (Water) but keep full
        // quality whatever the tier (`pinFullRenderQuality`).
        if (layer) {
          followSceneRenderSettings(layer.scene, scene);
          pinFullRenderQuality(layer.scene);
          setSceneGameTimePaused(layer.scene, gameTimePaused || heldForCompiles());
        }
        syncOverlayLayer(command.layerId);
        syncPlayComposition();
        scheduler.invalidate("snapshot");
      }
      if (command.type === "sceneLayerHost") {
        sceneLayerCompositor?.setHost(command.layerId, command.host);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "layerComponentRedraw") {
        sceneLayerCompositor?.requestRedraw(command.layerId);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "sceneLayerRemove") {
        overlayLayouts.remove(command.layerId);
        particleService?.retireSlots((slotId) => sceneLayerCompositor?.layerIdForSlot(slotId) === command.layerId);
        cancelPresentation(new Error("SceneLayer was removed."), `layer:${command.layerId}`);
        layerLoads.delete(command.layerId);
        worldLayers.delete(command.layerId);
        sceneLayerCompositor?.remove(command.layerId);
        holdPictureOfRemovedLayer();
        refreshLayerInput();
        syncPlayComposition();
        scheduler.invalidate("snapshot");
      }
      if (command.type === "sceneLayerClear") {
        // Clear Scene Layers leaves the Layer Components' hosted layers to their components.
        const hosted = (layerId: string | null | undefined) => !!layerId && sceneLayerCompositor?.isHosted(layerId) === true;
        for (const layerId of [...layerLoads.keys()]) {
          if (hosted(layerId)) continue;
          overlayLayouts.remove(layerId);
          cancelPresentation(new Error("SceneLayer was removed."), `layer:${layerId}`);
          layerLoads.delete(layerId);
          worldLayers.delete(layerId);
        }
        particleService?.retireSlots((slotId) => { const layerId = sceneLayerCompositor?.layerIdForSlot(slotId); return layerId != null && !hosted(layerId); });
        for (const slotId of [...pendingOverlayAssign.keys()]) if (!hosted(sceneLayerCompositor?.layerIdForSlot(slotId))) pendingOverlayAssign.delete(slotId);
        sceneLayerCompositor?.clear(true);
        holdPictureOfRemovedLayer();
        refreshLayerInput();
        syncPlayComposition();
        scheduler.invalidate("snapshot");
      }
      if (command.type === "scenePostProcess") {
        // Passes that stay keep their identity, so their parameter writes stay applied.
        postProcessStack = normalizePostProcessStack(command.postProcessStack);
        rebuildPostProcessStack();
        scheduler.invalidate("asset");
      }
      if (command.type === "sceneLayerPostProcess") {
        sceneLayerCompositor?.setPostProcess(command.postProcessStack);
        scheduler.invalidate("asset");
      }
      if (command.type === "sceneLayerPostProcessPanels") {
        sceneLayerCompositor?.setPostProcessPanels(command.layerId, command.panels);
        scheduler.invalidate("asset");
      }
      if (command.type === "sceneLayerLayout") {
        overlayLayouts.apply(command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setCameraShake") {
        if (command.sceneLayerId === null) worldShake?.set(command.offset);
        else sceneLayerCompositor?.setShake(command.sceneLayerId, command.offset);
        scheduler.invalidate("camera");
      }
      if (command.type === "sceneLayerCamera") {
        sceneLayerCompositor?.setCamera(command.layerId, command.camera);
        scheduler.invalidate("camera");
      }
      if (command.type === "sceneLayerZOrder") {
        sceneLayerCompositor?.setZOrder(command.layerId, command.zOrder);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "sceneCamera") {
        setLayerCamera(command.camera, command.bounds, command.poseTimeMs);
        scheduler.invalidate("camera");
      }
      audioService?.handleCommand(command);
      if (command.type === "configureRenderTargetCapture") {
        const transform = command.transform;
        renderTargetCaptures.configure(command.actorGuid, command.settings,
          () => isSceneStreamSlotPending(scene, command.slotId) ? null : binding.meshes.get(command.slotId) ?? null, transform ? {
            position: [transform.position.x, transform.position.y, transform.position.z],
            rotation: [transform.rotation.x, transform.rotation.y, transform.rotation.z, transform.rotation.w],
            scale: [transform.scale.x, transform.scale.y, transform.scale.z],
          } : undefined);
        scheduler.invalidate("asset");
      }
      if (command.type === "captureRenderTarget") {
        renderTargetCaptures.request(command.actorGuid);
        scheduler.invalidate("asset");
      }
      if (!playVisuals.applyCommand(command)) return;
      particleService?.handleCommand(command);
      if (command.type === "assignMesh") {
        if (command.runtimeComponentTokens) runtimeComponentTokens.set(command.slotId,
          new Map(command.runtimeComponentTokens.map((entry) => [entry.componentGuid, entry.componentToken])));
        else runtimeComponentTokens.delete(command.slotId);
        appliedSnapshotIdentity = null;
        if (command.sceneLayerId) {
          worldPlaySlots.delete(command.slotId);
          sceneLayerCompositor?.noteSpawn(
            command.slotId,
            command.sceneLayerId,
            command.actorGuid,
          );
          syncOverlaySlot(command.slotId);
        }
        const previousCamera = scene.activeCamera;
        const overlayScene = sceneLayerCompositor?.sceneForSlot(command.slotId);
        const overlayIdentity =
          Boolean(command.sceneLayerId) ||
          sceneLayerCompositor?.layerIdForSlot(command.slotId) != null ||
          (sceneLayerCompositor != null &&
            isLayerOnlyMeshKind(command.meshKind)) ||
          (sceneLayerCompositor != null &&
            isAmbiguousHudMeshKind(command.meshKind) &&
            !worldPlaySlots.has(command.slotId));
        if (overlayIdentity && !overlayScene) {
          pendingOverlayAssign.set(command.slotId, command);
        } else if (overlayIdentity && overlayScene) {
          applyAssignMesh(overlayScene, binding, command);
          disposeWorldOverlayLeftovers(scene, command.slotId);
          uiControls.renew();
        } else {
          applyAssignMesh(scene, binding, command);
        }
        rebuildIfActiveCameraChanged(previousCamera);
        particleService?.bindSlot(
          command.slotId,
          binding.meshes.get(command.slotId) ?? null,
        );
        const pending = binding.pendingAnimState?.get(command.slotId);
        if (pending) applyAnimStateToScene(animHost, pending);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "assignMaterial") {
        appliedSnapshotIdentity = null;
        applyAssignMaterial(scene, binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "attachToBone") {
        appliedSnapshotIdentity = null;
        applyAttachToBone(binding, command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "captureRagdollPose") {
        // The capture reads the pose: one held while unseen is posed first.
        animVisibility.flushSlot(command.slotId);
        binding.ragdoll?.capture(command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setRagdollPose") {
        binding.ragdoll?.setPose(command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "clearRagdollPose") {
        binding.ragdoll?.clear(command);
        const pending = binding.pendingAnimState?.get(command.slotId);
        if (pending) applyAnimStateToScene(animHost, pending);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "setMaterialParameter") {
        // A Post-Processing Panel's Material Object writes to its pass; any other to the slot's surface.
        const panelWrite = sceneLayerCompositor?.setPostProcessPanelParameter(command.slotId, command.componentId ?? undefined, command.materialAssetGuid,
          command.parameterName, command.parameter, () => {
            const document = materialDocuments.get(command.materialAssetGuid);
            return document?.domain === "postProcess" && materialLibrary.acceptsParameter(document, command.parameterName, command.parameter);
          }) ?? false;
        if (!panelWrite) applySetMaterialParameter(binding, command);
        scheduler.invalidate("asset");
      }
      if (command.type === "setGlobalParameter") {
        globalParameterSession?.set(command.collectionGuid, command.parameterId, command.value);
      }
      if (command.type === "setPostProcessMaterialParameter") {
        const validParameter = () => {
          const document = materialDocuments.get(command.materialAssetGuid);
          return document?.domain === "postProcess" && materialLibrary.acceptsParameter(document, command.parameterName, command.parameter);
        };
        const applied = applyPostProcessParameterCommand(command, {
          world: { sceneAssetGuid: worldSceneAssetGuid, sceneLoadId: worldLoadId, ready: !worldLoading },
          setWorld: (write) => {
            if (!postProcessStack.some((entry) => entry.id === write.entryId && entry.materialGuid === write.materialAssetGuid) || !validParameter() ||
              !postProcessParameters.set(postProcessStack, write.entryId, write.materialAssetGuid, write.parameterName, write.parameter)) return false;
            attachedStack?.setParameter(write.entryId, write.parameterName, write.parameter);
            renderTargetCaptures.setPostProcessParameter(write.entryId, write.parameterName, write.parameter);
            return true;
          },
          setLayers: (write) => sceneLayerCompositor?.setPostProcessParameter(write.entryId, write.materialAssetGuid, write.parameterName, write.parameter, validParameter) ?? false,
        });
        if (applied) scheduler.invalidate("asset");
      }
      if (command.type === "possessCamera") {
        const previousCamera = scene.activeCamera;
        // Possess Camera With Blend eases from the view as it is now, including from a blend still running.
        const blendFrom = command.blend && command.blend.seconds > 0 && previousCamera && previousCamera.name !== PLAY_FREE_CAM_NAME
          ? captureView(previousCamera) : null;
        if (viewBlend) {
          viewBlend.blend.dispose();
          viewBlend = null;
        }
        applyPossessCamera(scene, binding, command.slotId, command.componentId);
        const target = scene.activeCamera;
        if (blendFrom && command.blend && target && target !== previousCamera && target.mode === blendFrom.mode) {
          const blend = new ViewBlend(scene, blendFrom, command.blend.seconds, parseEasingCurve(command.blend.curve));
          scene.activeCamera = blend.camera;
          blend.update(0, target);
          viewBlend = { blend, lastFrame: null };
        }
        rebuildIfActiveCameraChanged(previousCamera);
        scheduler.invalidate("camera");
      }
      if (command.type === "setScalability" && options.playMode) runtimeScalability?.enqueue(command.transaction);
      if (command.type === "setLightsDebug")
        sceneRenderingSettings(scene).lightsDebug = command.enabled;
      if (command.type === "setOcclusionDebug") {
        if (command.show !== undefined) occlusionOverlay = command.show;
        if (command.freeze !== undefined) setSceneOcclusionFrozen(scene, command.freeze);
      }
      if (command.type === "setPostProcessingDebug") setPostProcessingEnabled(command.enabled);
      if (command.type === "setPreserveDrawingBufferDebug") setPreserveDrawingBufferSetting(command.enabled);
      if (command.type === "setFramesInFlightDebug") {
        frameBackpressure.setMode(command.mode);
        engineDebugged = true;
      }
      if (command.type === "setDiscardSamplesDebug" && setDiscardSamples(engine, command.enabled)) {
        engineDebugged = true;
        scheduler.invalidate("asset");
      }
      if (command.type === "setHoldFramesDebug") repeatedFrames?.setEnabled(command.enabled);
      if (command.type === "resetRenderingDebug") {
        if (command.what === "graph") worldRenderer.rebuildGraph();
        else if (command.what === "shadows") findSceneShadowController(scene)?.resetAllocations();
        else idleUntil = performance.now() + RENDER_RESET_IDLE_MS;
        scheduler.invalidate("asset");
      }
      if (command.type === "setSceneLayersDebug" && layersHidden === command.enabled) {
        layersHidden = !command.enabled;
        syncPlayComposition();
        scheduler.invalidate("asset");
      }
      if (command.type === "setGpuBusyProbeDebug") {
        // Measured per rendered frame: a capped, held or skipped Engine frame submitted nothing of its own.
        const probe = engineGpuBusyProbe(engine, () => frameBackpressure.renderedThisFrame());
        if (command.enabled) probe?.start(); else probe?.stop();
        engineDebugged = true;
      }
      if (command.type === "setLayerDebug" && sceneLayerCompositor) {
        const key = command.part === "clears" ? "depthClears" : command.part === "skipclears" ? "skipClears" : "mixTextures";
        if (sceneLayerCompositor[key] !== command.enabled) {
          sceneLayerCompositor[key] = command.enabled;
          scheduler.invalidate("asset");
        }
      }
      if (command.type === "setFsrDebug" && setSceneFsrOutputDebug(scene, command.output)) scheduler.invalidate("asset");
      if (command.type === "setFramePhaseDebug") framePhase?.force(command.phase);
      if (command.type === "setFramePacingDebug") {
        scheduler.setFramePacing(command.pacing);
        framePhase?.wake();
      }
      if (command.type === "setGpuLoadDebug" && (command.units > 0 || existingGpuProbe(engine))) {
        engineGpuProbe(engine).setLoad(command.units);
        engineDebugged = true;
        scheduler.invalidate("asset");
      }
      if (command.type === "setGpuProbeDebug") {
        if (command.action === "off") existingGpuProbe(engine)?.off();
        else {
          const probe = engineGpuProbe(engine);
          engineDebugged = true;
          // The shadow counters read the Scene of the view the command reached.
          probe.setShadowSource(() => {
            if (scene.isDisposed) return null;
            const census = findSceneShadowController(scene)?.refreshCensus() ?? { maps: 0, continuous: 0 };
            const drawn = shadowAtlasDrawCounts(scene);
            return {
              ...census, drawnMaps: drawn.maps, drawnTiles: drawn.tiles, drawnTexels: drawn.texels,
              atlasEdge: liveShadowAtlasEdge(scene), atlasGeneration: shadowAtlasGeneration(scene),
            };
          });
          if (command.action === "on") probe.on();
          else if (command.action === "timers") probe.passTimers();
          else if (command.action === "burst") probe.burst();
          else probe.serial();
          // The probe's frames render whatever else asks for none.
          scheduler.invalidate("asset");
        }
      }
      if (command.type === "setRenderTargetCapturesDebug") {
        renderTargetCaptures.setEveryFrameSuspended(!command.enabled);
        scheduler.invalidate("asset");
      }
      if (command.type === "setWaterDebug" && setSceneWaterDebug(scene, command.part, command.enabled)) scheduler.invalidate("asset");
      if (command.type === "setWorldDebug" && setSceneWorldDebug(scene, command.part, command.enabled)) {
        syncWorldSpriteBatching();
        scheduler.invalidate("asset");
      }
      if (command.type === "setGpuDebug" && setSceneGpuDebug(scene, command.part, command.enabled)) {
        setGlCallSaving(engine, command.part, command.enabled);
        scheduler.invalidate("asset");
      }
      if (command.type === "setShadowDebug" && findSceneShadowController(scene)?.setDebug(command.part, command.enabled)) scheduler.invalidate("asset");
      if (command.type === "tilemapAnimationTime") {
        binding.tilemapAnimationTimeMs = command.elapsedMs;
        if (command.frameId > 0) tilemapTimes.set(command.frameId, command.elapsedMs);
        else tilemapTimes.clear();
        scheduler.invalidate("snapshot");
      }
      if (command.type === "waterTime") {
        setSceneWaterTime(scene, command.seconds, command.frameId);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "cableFrame") {
        applyCableFrame(scene, command.data, command.frameId);
        scheduler.invalidate("snapshot");
      }
      if (playPortals?.apply(command)) scheduler.invalidate("snapshot");
      if (command.type === "springArmProbe") {
        applySpringArmProbes(binding, command.arms);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "dynamicMeshUpdate") {
        applyDynamicRuntimeMeshUpdate(scene, command.meshId, command.update);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "animState") {
        appliedSnapshotIdentity = null;
        if (!binding.pendingAnimState) binding.pendingAnimState = new Map();
        binding.pendingAnimState.set(command.slotId, command);
        animVisibility.offer(command);
        scheduler.invalidate("snapshot");
      }
      if (command.type === "watchInsideFrustum") insideFrustum?.watch(command);
      if (command.type === "animClocks") {
        const data = command.data;
        const pendingMap = binding.pendingAnimState;
        if (pendingMap && data.length > 0) {
          let any = false;
          for (let offset = 0; offset + 3 <= data.length; ) {
            const slotId = data[offset]!;
            const stateNormTime = data[offset + 1]!;
            const layerCount = data[offset + 2]!;
            offset += 3;
            const end = offset + layerCount * 2;
            if (end > data.length) break;
            const pending = pendingMap.get(slotId);
            if (pending) {
              pending.normalisedTime = stateNormTime;
              pending.justFinished = false;
              pending.justLooped = false;
              const layers = pending.layers;
              if (layers && layers.length === layerCount) {
                for (let i = 0; i < layerCount; i++) {
                  const layer = layers[i]!;
                  layer.normalisedTime = data[offset + i * 2]!;
                  layer.weight = data[offset + i * 2 + 1]!;
                }
              }
              animVisibility.offer(pending);
              any = true;
            }
            offset = end;
          }
          if (any) {
            appliedSnapshotIdentity = null;
            scheduler.invalidate("snapshot");
          }
        }
      }
    },
    setPaused: (paused: boolean) => {
      callerPaused = paused;
      applyPause();
      requestRestoredFrame();
    },
    setGameTimePaused: (paused: boolean) => {
      if (disposed) return;
      gameTimePaused = paused;
      applyPause();
      requestRestoredFrame();
    },
    setGameInputEnabled: (enabled: boolean) => {
      if (disposed || gameInputEnabled === enabled) return;
      resetJoysticks();
      gameInputEnabled = enabled;
      mouseLock?.sync();
    },
    ownsGamePointer: (pointerId: number) => !disposed && ownsGamePointer(pointerId),
    locksMouse: () => mouseLock?.engaged() ?? false,
    publishSceneLayerSize: () => { if (!disposed) notifyOverlayResize(); },
    setSimulationEditMode: (enabled: boolean) => {
      if (disposed || !playFreeCam || simulationEditMode === enabled) return;
      resetJoysticks();
      playFreeCamInput?.reset();
      simulationEditMode = enabled;
      syncWorldSpriteBatching();
      runtimeTransformTools?.setEnabled(enabled && runtimeTransformToolsEnabled);
      const previous = scene.activeCamera;
      playFreeCam.setEnabled(enabled);
      afterPlayFreeCamToggle(previous);
    },
    requestPausedRedraw: () => {
      if (disposed) return { accepted: false, reason: "The view has been disposed." };
      if (!gameTimePaused) return { accepted: false, reason: "Render-only redraw requires paused game time." };
      const reason = pausedRedrawIssue();
      if (reason) return { accepted: false, reason };
      scheduler.requestPausedFrame();
      return { accepted: true };
    },
    setSceneStreamingPaused: (paused: boolean) => {
      if (sceneStreamingPaused && !paused) holdPictureForWorld();
      sceneStreamingPaused = paused;
      applyPause();
    },
    setRegisterViewEnabled: (enabled: boolean) => {
      if (!registeredView) return;
      setRegisteredViewEnabled(registeredView, enabled);
      framePacing?.retime();
    },
    releaseViewResources: () => {
      // The shadow maps go with the graph that draws them; the atlas is parked for Play's Scene to take.
      if (disposed) return;
      selectionWarmUp?.release();
      if (worldRenderer.releaseResources()) findSceneShadowController(scene)?.releaseMaps();
    },
    liveObjectCounts: () => ({
      meshes: liveMeshCount(scene),
      textures: engine.getLoadedTexturesCache().length,
    }),
    drawCalls: () => lastDrawCalls,
    renderDiagnostics,
    lightsDebugEnabled: () => sceneRenderingSettings(scene).lightsDebug,
    occlusionOverlay: () => occlusionOverlay ? { buffer: sceneOcclusionBuffer(scene) } : null,
    observePerformance: (onFrame) => {
      if (frameReportFeed.active) throw new Error("Stop frame capture before recording performance.");
      return performanceFeed.subscribe(onFrame);
    },
    observeGpuTiming: (onSample, onError) => {
      if (disposed || contextLost) return { status: "unavailable", reason: "The game graphics context is unavailable.", release() {} };
      // eslint-disable-next-line prefer-const -- release may run from a synchronous onError.
      let observation: EngineGpuTimingObservation | undefined;
      const release = () => { gpuObservers.delete(release); observation?.release(); };
      observation = observeEngineGpuTiming(engine, onSample, { onError: error => { release(); onError?.(error); } });
      if (observation.status === "unavailable") return observation;
      gpuObservers.add(release);
      return { ...observation, release };
    },
    samplePresentedImage: () => disposed || contextLost
      ? Promise.resolve(null)
      : new Promise<PresentedImageSample | null>((resolve) => { presentedImageRequests.push(resolve); scheduler.noteActivity(); }),
    presentedPicture: () => disposed || contextLost
      ? Promise.resolve(null)
      : new Promise<Blob | null>((resolve) => { pictureRequests.push(resolve); }),
    // The two measurements never overlap: each puts back the context calls it found.
    stubWebGlDraws: (on) => !disposed && !contextLost && !(on && webGlCallsTimed(engine)) && stubWebGlDraws(engine, on),
    timeWebGlCalls: (on) => !disposed && !contextLost && !(on && webGlDrawsStubbed(engine)) && timeWebGlCalls(engine, on),
    webGlCallTotals: () => webGlCallTotals(engine),
    sceneLayerHitTargets: () => sceneLayerCompositor?.hitTargets() ?? [],
    sceneLayerPickHits: (points) => points.map(({ x, y }) => (sceneLayerCompositor?.pickHits(x, y, {
      minTargetPx: options.touchMinTargetPx ?? 44, canvasCssHeight: pointerCanvas().height,
    }) ?? []).map((hit) => `${hit.layerId}/${hit.actorGuid}/${hit.componentId ?? ""}/${hit.controlMeshName ?? hit.joystickMeshName ?? ""}/${hit.hitTest}`)),
    captureFrame: () => {
      if (disposed || contextLost) return Promise.reject(new Error("The game view is unavailable."));
      if (performanceFeed.active) return Promise.reject(new Error("Stop performance recording before capturing a frame."));
      if (binding.paused && !gameTimePaused)
        return Promise.reject(new Error("Paused frame capture requires the game-time pause boundary."));
      const reason = gameTimePaused ? pausedRedrawIssue() : undefined;
      if (reason) return Promise.reject(new Error(reason));
      const result = frameReportFeed.arm(loadGeneration);
      scheduler.requestPausedFrame();
      scheduler.invalidate("manual");
      return result;
    },
    cancelFrameCapture: (reason) => frameReportFeed.cancel(reason),
    attachRuntimeTransformTools: (callbacks) => {
      if (disposed || !options.playMode || options.editor || runtimeTransformTools || !editorFeatures)
        throw new Error("Runtime transform tools require a live, unattached game view.");
      const owner = editorFeatures.createRuntimeTransformTools(scene, canvas, {
        mode: options.viewportMode ?? "3d", scheduler,
        requestRedraw: () => {
          if (gameTimePaused) scheduler.requestPausedFrame();
          else scheduler.invalidate("gizmo");
        },
        pointerCanvas,
        cameraGestureActive: () => playFreeCamInput?.isInteracting() ?? false,
        forwardPointers: !!options.sharedEngine || presentRtt,
        registerOverlay: (draw) => worldRenderer.attachEditorOverlay(draw),
        selectVisuals: (meshes) => outlineHost.selection.set(meshes),
        resolve: (identity, slotId) => {
          if (slotId === undefined || !Number.isSafeInteger(slotId) || binding.isOverlaySlot?.(slotId)) return null;
          const slot = slotId;
          const matches = () => {
            const owner = runtimeActorIdentities.get(slot);
            return owner?.actorGuid === identity.actorGuid && owner.actorToken === identity.actorToken &&
              owner.sceneInstanceId === identity.sceneInstanceId &&
              (!identity.componentGuid || runtimeComponentTokens.get(slot)?.get(identity.componentGuid) === identity.componentToken);
          };
          if (!matches()) return null;
          const root = binding.meshes.get(slot) ?? null;
          const mesh = identity.componentGuid ? meshForPlayComponent(binding, slot, identity.componentGuid) : root;
          return { slotId: slot, mesh, visuals: mesh ? [mesh, ...mesh.getChildMeshes()] : [],
            isCurrent: () => matches() && (binding.meshes.get(slot) ?? null) === root && !root?.isDisposed() &&
              (!identity.componentGuid || meshForPlayComponent(binding, slot, identity.componentGuid) === mesh),
          };
        },
        pick: async (x, y) => {
          const mapped = mapCanvasPointer(scene, x, y, pointerCanvas());
          // Whose actors these are: a slot another actor takes while the pick waits is not the one tapped.
          const tapped = new Map(captureActorSlots);
          // Play creates its meshes unpickable (`performancePriority`), so a tap tests what is drawn instead. A Text2D's
          // pick plane is undrawn and says itself that it is pickable.
          const slotId = actorMeshSlot(await editorFeatures.pickActorMeshName(scene, mapped.x, mapped.y, (mesh) => mesh.isPickable || isWorldSurface(mesh)));
          const actorGuid = slotId === null ? undefined : captureActorSlots.get(slotId);
          return slotId !== null && actorGuid && tapped.get(slotId) === actorGuid ? { actorGuid, slotId } : null;
        },
      }, callbacks);
      runtimeTransformTools = owner;
      runtimeTransformToolsEnabled = false;
      return {
        setSelection: owner.setSelection, setTool: owner.setTool, setSnap: owner.setSnap,
        setLinkedScale: owner.setLinkedScale,
        setEnabled: (enabled) => {
          if (runtimeTransformTools !== owner) return;
          runtimeTransformToolsEnabled = enabled;
          syncWorldSpriteBatching();
          owner.setEnabled(enabled && simulationEditMode);
        },
        dispose: () => {
          if (runtimeTransformTools !== owner) return;
          owner.dispose(); runtimeTransformTools = null; runtimeTransformToolsEnabled = false;
          syncWorldSpriteBatching();
        },
      };
    },
    scalabilityStatus: () => lastScalabilityStatus,
    accountedGeometryBytes: () => accountedGeometryBytesForScene(scene),
    lastActorPositions: () => { refreshPositions(); return lastPositions; },
    ...createPlayHandleInspection(binding),
    registerFonts: async (entries) => {
      await fontRegistry.registerAll(entries);
      if (fontRegistry.consumeDirty()) scheduler.invalidate("asset");
    },
    setMeshAssets: (assets: MeshAssetContext) => {
      const installed = installMeshAssets(assets);
      const rebuilt =
        editorSync?.setMeshAssets(installed, {
          deferApply: batchingEditorApply,
          onReapplyDeferred: () => { deferredEditorApply = true; },
        }) === true;
      refreshLayerPreviews();
      if (batchingEditorApply) {
        if (rebuilt) deferredEditorReselect = true;
        // The rebuild runs at the batch's apply: the batch refreshes the lens after it.
        deferredRenderTargetRefresh = true;
        return;
      }
      const reselect = selectedActorIds();
      if (rebuilt && reselect.length > 0) {
        editor?.setSelectedActors(reselect);
      }
      // After any mesh rebuild, so a resized target re-parents to live meshes.
      debugOverlay?.refreshRenderTargets();
    },
    setLiveTilemap: (guid, content, revision) => {
      editorSync?.setLiveTilemap(guid, content, revision);
    },
    replaceTextureBytes: (textureBytes) => {
      const current = binding.textureBytes;
      if (!current) return [];
      const next = new Map(current);
      const changed: string[] = [];
      const settled: string[] = [];
      for (const [guid, source] of installTextureBytes(textureBytes) ?? []) {
        const previous = current.get(guid);
        // A Texture that was never installed changes what meshes sample: setMeshAssets owns that.
        if (!previous) continue;
        settled.push(guid);
        // Already stored this way: nothing to apply, and nothing left to retry.
        if (assetByteFingerprint(previous) === assetByteFingerprint(source)) continue;
        next.set(guid, source);
        changed.push(guid);
      }
      if (changed.length === 0) return settled;
      // Before the sync call: the Material library reads these bytes for its texture identity.
      binding.textureBytes = next;
      editorSync?.replaceTextureEncodings(next, changed);
      return settled;
    },
    acquireSceneSources: async (sources, preparation) => {
      if (disposed) throw new Error("The render Scene is disposed.");
      preparation?.signal?.throwIfAborted();
      const owner = ++nextSourceOwner;
      const nativeReleases: Array<() => void> = [];
      // The Particle Systems the library holds before this scope's: a warm preparation prepares only those it adds.
      const heldParticleSystems = new Set(sourceRegistry.installed.particleLibrary?.systems.keys() ?? []);
      const acquired = sourceRegistry.acquire(owner, { ...sources, assets: sources.assets ? {
        ...sources.assets, textureBytes: installTextureBytes(sources.assets.textureBytes),
        modelBytes: undefined, modelSources: installModelSources(sources.assets),
        fontMsdfPng: installTextureBytes(sources.assets.fontMsdfPng),
      } : undefined });
      const cancel = () => {
        for (const release of nativeReleases.splice(0)) release();
        releaseSceneSources(owner);
      };
      preparation?.signal?.addEventListener("abort", cancel, { once: true });
      try {
        installSourceChange(acquired.change);
        // Each group (fonts, textures, Materials, models) is scheduled at once: the
        // Engine's queue, shared by simultaneous source scopes and scene-specific
        // model containers, bounds its concurrency and temporary memory. A job
        // pushes its release before it first awaits, and a group settles before it
        // rethrows, so `cancel` always sees every release a failed scope acquired.
        // Entries already live and ready in the registry/cache take their leases
        // directly without queuing behind cold decode/compile admission slots.
        const fonts = (sources.fonts ?? []).filter((font) => !fontRegistry.isRegistered(font));
        if (fonts.length) await prepareTogether(preparation?.signal, fonts.map((font) => (signal) => nativePreparation.schedule({
          label: `Font ${font.guid}`, temporaryBytes: Math.max(1024, font.bytes.byteLength * 4), signal, priority: preparation?.priority,
        }, async () => {
          if (await fontRegistry.registerAll([font])) return;
          const reason = [...fontRegistry.getWarnings()].reverse().find((warning) => warning.guid === font.guid)?.message;
          throw new Error(`${(reason ?? `Font "${font.family}" failed to load`).replace(/\.?$/, ".")} Inspect the source and family of Font ${font.guid}.`);
        })));
        if (preparation?.prepare) {
          preparation.signal?.throwIfAborted();
          const prepared = acquired.row;
          const check = () => { preparation.signal?.throwIfAborted(); if (disposed) throw new Error("The render Scene is disposed."); };
          // The samplings the scope's Materials take each texture in (`MaterialTextureRead`).
          const materialSamplings = new Map<string, Map<string, TextureSamplingOptions>>();
          for (const [, document] of prepared.materialDocuments ?? []) {
            const lowered = materialLibrary.planFor(scene, document);
            if (!lowered.ok) continue;
            for (const binding of lowered.plan.textures) {
              let samplings = materialSamplings.get(binding.textureGuid);
              if (!samplings) materialSamplings.set(binding.textureGuid, samplings = new Map());
              samplings.set(binding.read ?? "linear", assetTextureSampling(engine, binding.textureGuid, materialTextureSampling(binding.read)));
            }
          }
          // The textures the scope's Sprites, Sprite Animations and Tilesets draw, in the sampling their quads lease.
          // The scope holds that variant, so a spawned sprite finds it ready, and the last sprite's release never
          // retires a sampling a later spawn needs again.
          const albedo2D = albedo2DTextureGuids(prepared.assets);
          type TexturePreparation = { guid: string; bytes: Uint8Array | Blob; isCube: boolean; sampling: TextureSamplingOptions };
          const textures = [...prepared.assets?.textureBytes ?? []].flatMap(([guid, bytes]): TexturePreparation[] => {
            const isCube = environmentContainer(bytes) !== null;
            if (isCube) return [{ guid, bytes, isCube, sampling: { isCube } as TextureSamplingOptions }];
            const samplings = [...materialSamplings.get(guid)?.values() ?? []];
            if (albedo2D.has(guid)) samplings.push(ALBEDO_2D_TEXTURE_SAMPLING);
            if (samplings.length) return samplings.map((sampling) => ({ guid, bytes, isCube, sampling }));
            // Neither a Material nor a 2D albedo here samples it: its consumer (a 2D image, a Material of another scope)
            // takes its own sampling. One already on the GPU in any sampling is decoded and uploaded: preparing it in a
            // sampling nobody may take would upload it again. Otherwise warm the sampling Materials take.
            if (ResourceCache.hasAnyReadyTexture(sharedCache, guid, bytes)) return [];
            return [{ guid, bytes, isCube, sampling: assetTextureSampling(engine, guid, materialTextureSampling("linearColor")) }];
          });
          let done = 0;
          const total = textures.length + (prepared.materialDocuments?.size ?? 0) + (prepared.assets?.modelSources?.size ?? 0);
          const warm = Boolean(options.playMode && preparation.warm);
          const completed = () => preparation.onProgress?.(warm ? latentPreparationProgress("sources", ++done / total) : ++done / total);
          if (textures.length) check();
          await prepareTogether(preparation.signal, textures.map(({ guid, bytes, isCube, sampling }) => (signal) => {
            const size = prepared.assets?.texturePixelSizes?.get(guid);
            const sourceSize = textureSourceBytes(bytes)?.byteLength ?? (bytes as Blob).size;
            if (ResourceCache.hasReadyTexture(sharedCache, guid, engine, bytes, sampling)) {
              check();
              const lease = resourceCache.acquireTexture(guid, engine, bytes, sampling);
              nativeReleases.push(() => lease.release());
              return lease.ready ?? Promise.resolve();
            }
            return nativePreparation.schedule({ label: `Texture ${guid}`, signal, priority: preparation.priority,
              temporaryBytes: sourceSize + (size ? size.width * size.height * 8 * (isCube ? 6 : 1) : Math.max(1024 * 1024, sourceSize * 16)),
            }, async () => {
              check();
              // Materials sample a 2D Texture unflipped: preparing that sampling warms the upload they bind, not a second one.
              const lease = resourceCache.acquireTexture(guid, engine, bytes, sampling);
              nativeReleases.push(() => lease.release());
              await lease.ready;
            });
          }), completed);
          const materials = [...prepared.materialDocuments ?? []];
          if (materials.length) check();
          const acquirePreparedMaterial = async (guid: string, document: MaterialDocument) => {
            check();
            const material = materialLibrary.acquire(scene, guid, document);
            if (material.ok) nativeReleases.push(() => materialLibrary.release(scene, guid));
            const diagnostics = material.ok ? await material.ready : material.diagnostics;
            // One Material that does not compile never fails its Scene: the library reported it, and its checkerboard draws.
            const failed = materialDoesNotCompile(diagnostics);
            if (!failed && diagnostics.some((entry) => entry.severity === "error"))
              throw new Error(materialFailure(guid, diagnostics, document));
            if (document.domain !== "surface") return null;
            return material.ok && !failed ? material.material : materialLibrary.fallbackFor(scene, guid, document.domain);
          };
          const spawnableMaterials = (await prepareTogether(preparation.signal, materials.map(([guid, document]) => (signal) =>
            // Compiled here, or prepared on the Engine with its textures uploaded: a JavaScript build, never queued.
            materialLibrary.isPreparedOnEngine(scene, guid, document)
              ? acquirePreparedMaterial(guid, document)
              : nativePreparation.schedule(
                  { label: `Material ${guid}`, signal, priority: preparation.priority, temporaryBytes: 1024 * 1024 },
                  () => acquirePreparedMaterial(guid, document),
                )), completed)).flatMap((material) => material ? [material] : []);
          const models = [...prepared.assets?.modelSources ?? []];
          if (models.length) check();
          const spawnableContainers: AssetContainer[] = await prepareTogether(preparation.signal, models.map(([guid, source]) => (signal) => {
            const lease = acquireGlbContainer(scene, guid, source, preparation.priority);
            nativeReleases.push(() => lease.release());
            // A failed or cancelled group stops waiting: releasing a model no other scope holds retires its decode.
            signal.addEventListener("abort", () => lease.release(), { once: true });
            // Levels never gate a source: they generate on the held lease, and spawns attach them once ready.
            if (prepared.assets?.modelPayloads?.get(guid)?.autoLod !== false) void lease.lods();
            return lease.load;
          }), completed);
          // What a latent spawn (Spawn Actor, a Class load) prepared compiles now, against the current lighting,
          // so it resolves with the actor's variants ready; anything this misses is hidden per mesh until it compiles.
          if (warm) {
            await warmSpawnables(scene, { materials: spawnableMaterials, containers: spawnableContainers }, check,
              { onProgress: (count) => preparation.onProgress?.(latentPreparationProgress("shaders", countFraction(count))) });
            // Its Particle Systems too: each the library gained with it is prepared unstarted and drawn, in steady
            // frames within the first-draw budget, so a spawn neither builds, links nor first-draws its programs. They
            // stay compiled until this scope and every other holder let go.
            const systems = [...prepared.particleLibrary?.systems.keys() ?? []];
            if (particleService && systems.length) {
              const warmOwner = {};
              nativeReleases.push(() => particleService.releaseWarmSystems(warmOwner));
              await particleService.warmSpawnableSystems(warmOwner, systems,
                new Set(systems.filter((guid) => !heldParticleSystems.has(guid))),
                (count) => preparation.onProgress?.(latentPreparationProgress("particles", countFraction(count))));
              check();
            }
          }
          if (prepared.audioLibrary?.audio.size && audioService)
            nativeReleases.push(await audioService.preload([...prepared.audioLibrary.audio.keys()], preparation.priority));
          check();
        }
        if (disposed) throw new Error("The render Scene was disposed during source preparation.");
        preparation?.signal?.throwIfAborted();
        const releaseSources = sourceRelease(owner);
        return () => { for (const release of nativeReleases.splice(0)) release(); releaseSources(); };
      } catch (error) {
        cancel();
        throw error;
      } finally {
        preparation?.signal?.removeEventListener("abort", cancel);
      }
    },
    spawnableWarmStats: () => spawnableWarm,
    releaseInitialSources,
    applySceneEnvironment: (sceneData: SerializedScene) => {
      if (!options.editor) {
        playVisuals.setStaticActors(reflectionProbeStaticActors(sceneData.actors));
        findSceneReflectionProbes(scene)?.markDirty(true);
      }
      applySceneDocumentRenderSettings(sceneData);
      outlineHost.refreshSettings();
      applySerializedSceneEnvironment(scene, sceneData, environmentOptions());
      audioService?.setTwoDScene(sceneData.viewportMode === "2d");
      scheduler.invalidate("asset");
    },
    setPixelMatchedCameras: (lens) => {
      if (options.playMode) return;
      setScenePixelMatchedLens(scene, lens);
      scheduler.invalidate("camera");
    },
    setRenderSettings: (settings) => {
      setSceneRenderSettings(scene, settings);
      viewportShading?.apply();
      outlineHost.refreshSettings();
      scheduler.invalidate("asset");
    },
    postProcessPassCount: () => worldRenderer.postProcessPassCount(),
    renderTaskNames: () => worldRenderer.taskNames(),
    renderTargetCaptureDiagnostics: () => renderTargetCaptures.diagnostics(),
    sceneLayerScenes: () =>
      (sceneLayerCompositor?.sortedLayers() ?? []).map((layer) => ({
        layerId: layer.layerId,
        scene: layer.scene,
        zOrder: layer.zOrder,
      })),
    ownedScenes: () => [scene, ...(sceneLayerCompositor?.ownedScenes() ?? [])],
    assignedMaterialGuids: () => listAssignedMaterialGuids(binding),
    setPostProcessingEnabled,
    setLocalQualityOverrides: (overrides) => {
      sceneRenderingSettings(scene).localQualityOverrides = overrides;
      setSceneRenderSettings(scene);
      applyRenderingQuality();
      scheduler.invalidate("asset");
    },
    setAudioBudget: (bytes: number, enabled: boolean) => {
      audioService?.setAudioBudget(bytes, enabled);
    },
    setMaxVoices: (maxVoices: number) => {
      audioService?.setMaxVoices(maxVoices);
    },
    setPostProcessStack: (stack: readonly PostProcessStackInput[]) => {
      postProcessStack = normalizePostProcessStack(stack);
      rebuildPostProcessStack();
      scheduler.invalidate("asset");
    },
    setMaterialDocuments: (
      documents: ReadonlyMap<string, MaterialDocument>,
      functions?: ReadonlyMap<string, MaterialFunctionDocument>,
    ) => {
      if (installMaterialDocuments(documents, functions)) reapplyMaterials();
    },
    batchEditorApply: (run) => {
      if (batchingEditorApply) {
        run();
        return;
      }
      batchingEditorApply = true;
      deferredEditorApply = false;
      deferredEditorReselect = false;
      deferredRenderTargetRefresh = false;
      deferredPreviewRefresh = false;
      try {
        run();
        if (deferredEditorApply && editorSync) {
          const serialized = editorSync.serializedScene();
          if (serialized) {
            editorSync.apply(serialized);
            freezeLibraryMaterials();
            const reselect = selectedActorIds();
            if (deferredEditorReselect && reselect.length > 0) {
              editor?.setSelectedActors(reselect);
            }
            scheduler.invalidate("asset");
          }
        }
        // After any mesh rebuild in the batch, so a resized target re-parents to live meshes.
        if (deferredRenderTargetRefresh) debugOverlay?.refreshRenderTargets();
        if (deferredPreviewRefresh) layerPreviews?.refresh();
      } finally {
        batchingEditorApply = false;
        deferredEditorApply = false;
        deferredEditorReselect = false;
        deferredRenderTargetRefresh = false;
        deferredPreviewRefresh = false;
      }
    },
    setEditingMaterialGuids: (guids) => {
      editingMaterialGuids.clear();
      for (const guid of guids) editingMaterialGuids.add(guid);
      freezeLibraryMaterials();
      scheduler.invalidate("asset");
    },
    prewarmSceneMaterials: (owner, onProgress) => runLoadStep(owner, async (scope) => {
      // Play's spawn warm-up stages its models after the Scene's warm-up; their containers load meanwhile.
      const spawnableContainers = !owner && options.playMode ? loadSpawnableContainers() : null;
      try {
        await prewarmLoadedScene(scope, owner, onProgress, spawnableContainers?.ready ?? null);
      } finally {
        spawnableContainers?.release();
      }
    }),
    whenMaterialTexturesReady: (owner, onProgress) => runLoadStep(owner, async (scope) => {
      let most = 0;
      // Measure stalls of the pending set, not total load time: a slow host
      // that keeps finishing uploads stays in budget; a hung upload fails.
      let lastProgress = Date.now();
      let previous: string | null = null;
      // The RGBD decode behind the environment BRDF texture waits for its post-process effect, which can sit
      // behind long driver compiles; like the other loading budgets, renew while the driver is compiling.
      const compiles = new DriverCompileWatch(engine);
      for (;;) {
        const pending = pendingSceneTextureWork(scope.target);
        if (pending.length === 0) break;
        most = Math.max(most, pending.length);
        onProgress?.({ done: most - pending.length, total: most });
        scope.assert();
        const key = pending.join("\n");
        const now = Date.now();
        if (key !== previous) {
          lastProgress = now;
        } else if (now - lastProgress >= SCENE_SHADER_WARM_TIMEOUT_MS) {
          if (!compiles.renew()) {
            // An asset's texture is named by its upload address.
            const waiting = pending.slice(0, 8).map((work) => work.replace(/"((?:blob|haptic-buffer):[^"]+)"/g,
              (_name, url: string) => `"${resourceCache.resourceKey(url).split("\0", 1)[0]}"`));
            throw new Error(
              `Material textures did not become ready before the loading deadline. Still waiting for ${pending.length}: ${waiting.join(", ")}${pending.length > 8 ? ", …" : ""}.`,
            );
          }
          lastProgress = now;
        }
        previous = key;
        await waitForSceneTextureProgress(scope.target);
      }
      scope.assert();
    }),
    presentFirstFrame: (owner) => runLoadStep(owner, () => {
      if (registeredView && !registeredViewIsEnabled(registeredView)) {
        return Promise.reject(new Error("The loading viewport is not active."));
      }
      const key = presentationKey(owner);
      const previous = pendingPresentations.get(key);
      if (previous) return previous.promise;
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
      // The first draws' readiness probes can still be linking (one at a time
      // where links are synchronous) or building on a parallel-compile driver,
      // which reports completion only; renew the budget while shaders progress.
      // A first use of programs that are already linked (a closed view's Effects
      // reused, `effect-bridge.ts`) shows no such progress, yet can hold the
      // thread past the whole budget on software GL: held time is not charged.
      const compiles = new DriverCompileWatch(engine);
      const timer = createHeldThreadTimer(
        SCENE_FIRST_FRAME_TIMEOUT_MS,
        () => { if (pendingPresentations.get(key) === pending) expirePresentation(key); },
        // A view that cannot present (a Simulation behind another editor tab, a hidden page) is not late: its budget
        // runs again in full once it is shown.
        (now) => {
          if (pending.completionStarted) return false;
          if (compiles.renew(now)) return true;
          // A hidden dock tab's canvas has no layout box before the scheduler hears it is not shown.
          if (scheduler.canPresentLoadingFrame() && (!(registeredView || presentRtt) || viewCanvasHasLayoutBox(canvas))) {
            // Shown since the last check without an admission to restart it (no registered view): one more budget.
            if (!pending.waitedUnshown) return false;
            pending.waitedUnshown = false;
            return true;
          }
          pending.waitedUnshown = true;
          return true;
        },
      );
      const pending: PendingPresentation = { promise, resolve, reject, timer, ready: false, attempts: 0, rendered: false, owner, submission: null, copied: false, completionStarted: false, errorsCleared: false, waitedUnshown: false };
      pending.restart = () => {
        if (pending.completionStarted || pendingPresentations.get(key) !== pending) return;
        pending.timer.restart();
      };
      pendingPresentations.set(key, pending);
      framePacing?.retime();
      return promise;
    }),
    whenWorldShown: (sceneLoadId) => !options.playMode || disposed || worldShownSettled || sceneLoadId !== worldLoadId
      ? Promise.resolve() : new Promise<void>((resolve) => { worldShownWaiters.push(resolve); }),
    unlockAudio: () => audioService?.unlockAsync() ?? Promise.resolve(),
    startAudioScene: () => {
      audioService?.startScene();
    },
    setAudioReverbField: (bytes) => {
      audioService?.setReverbField(bytes);
    },
    resetParticleSession: () => {
      particleService?.resetSession();
    },
    isFreeCamEnabled: () => playFreeCam?.enabled() ?? false,
    steerPlayFreeCam: (forward, right) => {
      playFreeCam?.fly(forward, right);
    },
    whenEditorModelsReady: (owner, onProgress) => runLoadStep(owner, async (scope) => {
      if (!owner) { await initialFonts; scope.assert(); }
      await commandSources.whenReady(commandSources.pendingSlotIds().filter((slotId) =>
        (sceneLayerCompositor?.layerIdForSlot(slotId) ?? undefined) === owner?.layerId));
      scope.assert();
      if (!owner) await (editorSync?.whenEditorModelsReady() ?? Promise.resolve());
      const playLoads = [...(binding.slotAnimLoads?.entries() ?? [])]
        .filter(([slotId]) => (sceneLayerCompositor?.layerIdForSlot(slotId) ?? undefined) === owner?.layerId)
        .map(([, pending]) => pending);
      let done = 0;
      await Promise.all(playLoads.map(async (load) => {
        await load;
        onProgress?.({ done: ++done, total: playLoads.length });
      }));
      scope.assert();
    }),
    prepareSceneStream: async (slotIds, signal, onProgress, owner) => {
      if (!options.playMode) return Promise.reject(new Error("Scene streaming is available only during Play."));
      const generation = loadGeneration;
      await commandSources.whenReady(slotIds, signal);
      assertCurrent(generation);
      await prepareSceneStream(scene, binding, slotIds, {
        signal, onProgress,
        assertCurrent: () => assertCurrent(generation),
        pendingParticles: (slots) => particleService?.pendingSlotPreparation(slots) ?? [],
      });
      signal.throwIfAborted();
      assertCurrent(generation);
      if (streamAdmission?.publish(slotIds, owner) === false)
        throw new Error("Scene streaming publication was superseded.");
      // Published roots are enabled now (the water update skips water held disabled until here): settle it before the
      // fog preparation below probes its variants.
      settleSceneWater(scene);
      if (slotIds.some((slot) => {
        const fog = binding.fogVolumes.get(slot);
        return fog && hasFogVolumes(scene, fog.actorId);
      })) {
        // Fog can introduce the shared effects pipeline. Its graph and actor
        // geometry must be ready before the runtime acknowledges Loaded.
        // Preparation belongs to the renderer, so one canceled stream cannot
        // reject a sibling waiting for the same graph generation.
        let cancel!: () => void;
        const cancelled = new Promise<never>((_, reject) => {
          cancel = () => reject(signal.reason);
          signal.addEventListener("abort", cancel, { once: true });
        });
        try {
          await Promise.race([worldRenderer.prepare(() => assertCurrent(generation)), cancelled]);
        } finally {
          signal.removeEventListener("abort", cancel);
        }
        signal.throwIfAborted();
        assertCurrent(generation);
      }
      particleService?.startPreparedSlots(slotIds);
      if (owner) streamAdmission?.cover(slotIds, owner);
      appliedSnapshotIdentity = null;
      scheduler.invalidate("snapshot");
    },
    modelLoadCount: () =>
      (editorSync?.pendingModelLoadCount() ?? 0) +
      (binding.slotAnimLoads?.size ?? 0),
    actorName: (slotId) => commandSources.actorName(slotId),
    setCommandSourceLoader: (loader) => commandSources.setLoader(loader),
  };
  return engineHandle;
}

/**
 * Pause the editor viewport while Play is open. Disable this canvas's
 * registerView so Babylon `_renderViews` cannot setSize from the dock while
 * the overlay owns the framebuffer, and free the view's render targets (its
 * multisampled scene colour and depth, effect and water targets) for Play's
 * on the shared Engine. On close, restore the view, engine size, and
 * invalidate so render-on-demand redraws the docked view, preparing them again.
 */
export function syncEditorPlayState(
  handle: EngineHandle,
  playing: boolean,
): void {
  handle.setPaused(playing);
  handle.setRegisterViewEnabled(!playing);
  if (playing) handle.releaseViewResources();
  else {
    handle.resize();
    handle.scheduler.invalidate("play");
  }
}

/** Wait until any unready texture settles or a short fallback tick elapses (for RGBD/BRDF post-process decodes). */
function waitForSceneTextureProgress(scene: Scene): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const cleanups: Array<() => void> = [];
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
      resolve();
    };
    const timer = setTimeout(finish, 32);
    // Work no texture event reports (an RGBD decode, environment prefiltering) progresses on Engine frames: check again
    // after the next one rather than only at the fallback tick.
    const engine = scene.getEngine();
    const frame = engine.onEndFrameObservable.addOnce(finish);
    if (frame) cleanups.push(() => engine.onEndFrameObservable.remove(frame));
    const watch = (texture: BaseTexture) => {
      if (texture.isRenderTarget || texture.isReady()) return;
      const withLoad = texture as BaseTexture & { onLoadObservable?: BaseTexture["onDisposeObservable"] };
      if (withLoad.onLoadObservable) {
        const loadObs = withLoad.onLoadObservable.addOnce(finish);
        if (loadObs) cleanups.push(() => loadObs.remove(true));
      }
      const disposeObs = texture.onDisposeObservable.addOnce(finish);
      if (disposeObs) cleanups.push(() => disposeObs.remove(true));
    };
    for (const texture of scene.textures) watch(texture);
    for (const material of scene.materials) {
      for (const texture of material.getActiveTextures()) watch(texture);
    }
  });
}

/** Texture work the first frame still waits on, named for loading diagnostics. */
function pendingSceneTextureWork(scene: Scene): string[] {
  // Native RGBD environment/BRDF decoding outlives the texture load event and
  // can render asynchronously even when no current material samples the map.
  const pending = pendingSceneTextures(scene);
  if (!isEnvironmentLightingReady(scene)) pending.push("environment lighting");
  for (const material of scene.materials) {
    if (material instanceof NodeMaterial && !nodeMaterialTexturesSampleReady(material)) {
      pending.push(`material "${material.name}" samples`);
    }
    for (const texture of material.getActiveTextures()) {
      // A disposed texture never becomes ready, and nothing draws it: waiting on it could only end at the deadline.
      if (!texture.isReady() && !isDisposedGpuTexture(texture)) pending.push(`material "${material.name}" texture "${texture.name}"`);
    }
  }
  return pending;
}

/** World scenes also use these kinds; hold off until spawn classifies the slot. */
function isAmbiguousHudMeshKind(meshKind: string | null | undefined): boolean {
  return meshKind === "sprite" || meshKind === "tilemap";
}

/** Live Play views on every Engine in this page; decoder statics are page-global. */
let mainThreadDecodingViews = 0;

/** Hold main-thread decoding for one Play view; the page's last release restores workers. */
function retainMainThreadDecoding(restoreWorkers: () => void): () => void {
  mainThreadDecodingViews += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    mainThreadDecodingViews -= 1;
    if (mainThreadDecodingViews === 0) restoreWorkers();
  };
}

/** Disable every other enabled view; returns the views to re-enable later. */
function holdOtherEngineViews(
  engine: AbstractEngine,
  except: HTMLCanvasElement,
): EngineView[] {
  const held: EngineView[] = [];
  for (const view of engine.views ?? []) {
    if (view.target === except || !registeredViewIsEnabled(view)) continue;
    setRegisteredViewEnabled(view, false);
    held.push(view);
  }
  return held;
}

// Handles without a registered view (RTT previews) still draw into their
// Engine's frame. Each entry reports whether that handle's canvas is shown.
const viewlessRenderers = new WeakMap<AbstractEngine, Set<() => boolean>>();

function retainViewlessRenderer(engine: AbstractEngine, shown: () => boolean): () => void {
  let renderers = viewlessRenderers.get(engine);
  if (!renderers) viewlessRenderers.set(engine, renderers = new Set());
  renderers.add(shown);
  return () => {
    renderers.delete(shown);
    if (!renderers.size && viewlessRenderers.get(engine) === renderers) viewlessRenderers.delete(engine);
  };
}

/** Whether a viewless handle other than `except` may draw into this Engine's frame. */
function hasShownViewlessSibling(engine: AbstractEngine, except: (() => boolean) | null): boolean {
  for (const shown of viewlessRenderers.get(engine) ?? []) {
    if (shown !== except && shown()) return true;
  }
  return false;
}

/** Create the project-lifetime Engine (no scene). */
export function createAppEngine(
  canvas: HTMLCanvasElement,
  options: Pick<
    CreateEngineOptions,
    "ktx2BasePath" | "dracoBasePath" | "meshoptBasePath" | "areaLightsBasePath"
  > = {},
  /** The project's Large World Rendering (`RenderProjectSettings.largeWorldRendering`): fixed for the Engine's life. */
  largeWorldRendering = false,
): Engine {
  configureKtx2Transcoder(KhronosTextureContainer2, options.ktx2BasePath);
  setAreaLightTableBase(options.areaLightsBasePath);
  configureGltfMeshDecoders(DracoDecoder, MeshoptCompression, {
    dracoBasePath: options.dracoBasePath,
    meshoptBasePath: options.meshoptBasePath,
  });
  const engine = newProjectEngine(canvas, largeWorldRendering);
  configureKtx2DecoderRuntime(KhronosTextureContainer2, {
    caps: engine.getCaps(),
    renderer: (
      engine as { getGlInfo?: () => { renderer?: string } }
    ).getGlInfo?.().renderer,
  });
  return engine;
}

/** CSS safe-area insets are measured in viewport pixels, then intersected with the canvas. */
function sceneLayerSafeAreaInsets(canvas: HTMLCanvasElement): { left: number; right: number; top: number; bottom: number } {
  const doc = canvas.ownerDocument;
  const view = doc?.defaultView;
  if (!doc?.body || !view) return { left: 0, right: 0, top: 0, bottom: 0 };
  const probe = doc.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);";
  doc.body.append(probe);
  const style = view.getComputedStyle(probe);
  const rect = canvas.getBoundingClientRect();
  const inset = (value: string, offset: number) => Math.max(0, (Number.parseFloat(value) || 0) - offset);
  const result = { left: inset(style.paddingLeft, rect.left), right: inset(style.paddingRight, view.innerWidth - rect.right),
    top: inset(style.paddingTop, rect.top), bottom: inset(style.paddingBottom, view.innerHeight - rect.bottom) };
  probe.remove();
  return result;
}
