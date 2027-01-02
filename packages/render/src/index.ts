export { sceneContentBounds, type SceneContentSizes } from "./scene-content-bounds";
export { authoredActorTransformUnder, authoredActorWorldTransform } from "./authored-transform-matrices";
export * from "./editor-clear-color";
export * from "./create-engine";
export { createEngine } from "./editor-engine";
export { authoredComponentRelativeTransform } from "./authored-transform-matrices";
export { editorEngineFeatures, type EditorEngineFeatures } from "./editor-engine-features";
export * from "./context-lost-error";
export {
  currentGlobalParameterCatalog,
  globalParameterDefaults,
  setGlobalParameterCatalog,
  type GlobalParameterValueSource,
} from "./global-parameter-values";
export { installDirectViewReadSync, setDirectViewPresentationEnabled, syncDirectViewCanvas } from "./direct-view-presentation";
export { applyClipboardWrite, applyOpenUrl } from "./browser-requests";
export { sceneRenderTargetCaptures, RenderTargetCaptures } from "./render-target-capture";
export { setSceneRenderSettings } from "./scene-render-mode";
export { renderLayoutWorldMatrix, syncSceneRenderTransforms } from "./render-transform";
export type { RenderShadingSettings } from "./render-settings";
export { sceneWaterQuality, sceneWaterQualityRevision, sceneWaterQualityDeviceClamp } from "./render-settings";
export { clampWaterQualityToDevice, type WaterQualityDeviceClamp, type WaterDeviceCapabilities, type WaterDeviceView } from "./water-quality-device";
export { waterPlanarReflectionDiagnostics, waterPlanarReflectionForCamera, type WaterPlanarReflection, type WaterPlanarReflectionDiagnostics } from "./water-planar-reflection";
export {
  mirrorDiagnostics, verifyMirrorContentPolls, verifyMirrorFootprintCrops, verifyMirrorSharedCulls, walkMirrorCullsUnshared, redrawMirrorReflections, type MirrorDiagnostics,
} from "./mirrors";
export { forceClusterRebuilds, verifyLightClusterSlots } from "./haptic-lights";
export { verifyCaptureActorLists } from "./render-target-capture-state";
export { setPlanarFootprintCulling } from "./planar-mirror";
export { portalDiagnostics, type PortalDiagnostics } from "./portals";
export * from "./canvas-drawing-buffer";
export * from "./draw-calls";
export { DRAW_PASSES, type DrawPass, type DrawPassCounts } from "./draw-passes";
export type { OverlayAloneReason, OverlayBatchStats, OverlayBatchWork } from "./overlay-draw-batcher";
export type { LayerFrameStats } from "./layer-frame-stats";
export { verifyRetainedOverlayBatches } from "./overlay-draw-batcher";
export { drawLayersFullPath, verifyLayerDrawLists } from "./layer-draw-list";
export type { InstancePoolDiagnostics, InstancingIneligibility } from "./instance-pool";
export * from "./hosted-file";
export * from "./ktx2-transcoder";
export * from "./gltf-mesh-decoders";
export * from "./scene-loader";
export * from "./viewport";
export * from "./perf-ceilings";
export * from "./resource-cache";
export { engineSharedInternalTextures } from "./engine-shared-textures";
export { parkedShadowAtlasTextures } from "./shadow-atlas";
export { discardParkedFilteredEnvironments, parkedFilteredEnvironmentTextures } from "./environment-prefilter";
export * from "./scene-texture-references";
export * from "./render-scheduler";
export * from "./snapshot-sync";
export * from "./snapshot-apply";
export { createCableMesh, applyCableFrame } from "./cable-mesh";
export * from "./hardware-scaling";
export * from "./play-free-cam";
export * from "./play-console-viz";
export * from "./play-debug-draw";
export * from "./play-cursor";
export * from "./picking";
export * from "./gpu-object-id-picker";
export * from "./pick-coords";
export * from "./editor-camera";
export * from "./editor-camera-state";
export * from "./actor-framing";
export * from "./editor-place";
export * from "./editor-surface-placement";
export * from "./editor-grid";
export * from "./editor-scene-sync";
export * from "./viewport-shading-mode";
export * from "./gizmo-host";
export * from "./gizmo-multi-select";
export * from "./overlay-transform-box";
export * from "./viewport-gestures";
export * from "./viewport-fly-keys";
export * from "./viewport-zoom-drive";
export type { ViewFrameSource } from "./view-frames";
export * from "./two-d";
export * from "./sorting";
export * from "./pixel-perfect";
export { nearestTexturesEnabled, observeNearestTextures, setNearestTextures, setTextureSamplers, setTextureSizes, textureSamplerIdentity } from "./nearest-textures";
export type { PixelArtResolveMode } from "./pixel-art-shaders";
export * from "./flip-read-pixels";
export * from "./font-registry";
export * from "./sprite-quad";
export type { WorldSpriteBatchStats } from "./world-sprite-batcher";
export * from "./overlay-texture-quad";
export * from "./overlay-panel-mesh";
export * from "./tilemap-mesh";
export * from "./mesh-assets";
export * from "./glb-anim";
export * from "./model-mesh";
export * from "./model-preview";
export * from "./model-thumbnail";
export * from "./asset-thumbnail";
export type { ThumbnailCaptureResult } from "./thumbnail-capture";
export { SCENE_CAPTURE_RETRY_CEILING_MS } from "./stall-deadline";
export * from "./png-encode";
export * from "./scene-illumination";
export * from "./skybox";
export * from "./text3d-mesh";
export * from "./text2d-layout";
export * from "./text2d-mesh";
export * from "./text2d-bitmap";
export * from "./text2d-layout-fonts";
export * from "./default-typeface";
export * from "./default-material";
export * from "./material-block-registry";
export * from "./material-compiler";
export * from "./material-library";
export * from "./material-preview";
export * from "./camera-shake-preview";
export * from "./preview-environment";
export * from "./post-process-material";
export * from "./scene-layer-compositor";
export * from "./scene-layer-pointer";
export * from "./overlay-touch-target";
export * from "./overlay-layout-render";
export * from "./anim-apply";
export * from "./anim-pose";
export * from "./collider-visual";
export * from "./editor-debug-overlay";
export * from "./editor-billboard";
export * from "./editor-volume";
export * from "./default-billboard/urls";
export * from "./nav-bake-geometry";
export * from "./nav-debug-overlay";
export * from "./audio-buffer-cache";
export * from "./audio-playback-backend";
export * from "./audio-lifecycle";
export * from "./lifecycle-pause";
export * from "./audio-service";
export * from "./audio-debug";
export * from "./audio-unlock";
export { BabylonAudioPlaybackBackend } from "./babylon-audio-backend";
export * from "./particle-service";
export * from "./particle-graph-realize";
export * from "./particle-system-factory";
export * from "./particle-emission-driver";
export * from "./particle-render-modes";
export * from "./particle-preview";
export * from "./node-rig";
export type { FramePressureSample, RenderDiagnostics } from "./render-diagnostics";
export type { SceneReadinessDirtyReason } from "./scene-readiness-signal";
export { verifyScopedReadinessProbes } from "./readiness-scope";
export { renderChangeJournalStats, verifyRenderChangeJournal } from "./render-change-journal";
export { verifyLeanPreparation, type LeanPreparationWork } from "./lean-render-preparation";
export type { PresentedImageSample } from "./presented-image";
export type { WebGlCallGroup, WebGlCallTotals } from "./webgl-call-timer";
export { activeRenderFrameCapture } from "./render-frame-report";
export { parseRenderFrameReport, serializeRenderFrameReport } from "./render-frame-report-file";
export type { RenderFrameReport, RenderFrameReportDraft, RenderFrameStage, RenderFrameTaskDescription, RenderFrameResource } from "./render-frame-report";
export type { RenderPerformanceSample } from "./render-performance";

export { engineAdapterInfo, lightsDebugText } from "./render-diagnostics";
export { drawOcclusionOverlay } from "./occlusion-overlay";
export { composeSpatialEffectsApart, displayColorHalfFloat, drawWholeSpatialGeometry } from "./render-settings";
export { forceOcclusionEveryFrame, verifyKeptOcclusionBuffers } from "./view-occlusion";
export { estimateTextureMemory } from "./texture-memory-estimate";
export { prewarmModelMaterial } from "./model-material-prewarm";
export { aimOrbitCamera, drawnTexts2D, liveEngineCount, meshViewFraction } from "./viewport-probe";
export { stageWaterPreview } from "./water-preview";
export { isEngineRenderLoop, isRenderingContextLost, sceneHoldings, shaderHoldings, textureHoldings } from "./engine-holdings";
export { formatGlErrorTrace, glErrorTraceActive, glErrorTraceEntries, installGlErrorTrace, type GlErrorTraceEntry } from "./gl-error-trace";
export { captureShadowDiagnostics, type ShadowDiagnosticOptions, type ShadowDiagnostics } from "./shadow-diagnostics";
export { shadowCasterWalks } from "./shadow-controller";
export { createSceneLoadReadiness, sceneLoadFailure, waitForSceneLoadingPaint, type SceneLoadIdentity, type SceneLayerLoadIdentity, type SceneLoadPhase, type SceneLoadProgress, type SceneLoadCount } from "./scene-load-readiness";
export { observeFrameTasks } from "./engine-frame-phase";
export { publishGameSceneLoading, waitForGameLoadingPaint, type GameSceneLoadingState } from "./game-scene-loading";
export { createSceneStreamingReadiness, type SceneStreamIdentity } from "./scene-streaming-readiness";
export type { SceneSourceAssets } from "./scene-source-assets";
export { spawnableLightsFromScripts, spawnableLightsOfLoad, spawnsLights2D, spawnsUnseenClasses, type SpawnableLight, type SpawnableLightLoad } from "./spawnable-lights";
export { NativePreparationScheduler, nativePreparationForEngine } from "./native-preparation";
export type { NativePreparationLimits, NativePreparationPriority, NativePreparationRequest } from "./native-preparation";
export { createEngineSession, type EngineSession, type EngineSessionOptions } from "./engine-session";
export { createHeadlessEngine, largeWorldEngineOptions, PAGE_MATRIX_PRECISION } from "./large-world";

export * from "./shared-outline";
export { CommandSourcePreparation, commandSourceGuids, type CommandSourceLoader, type CommandFontMode, type CommandFontModes } from "./command-source-preparation";
export * from "./shared-outline-task";
export * from "./lattice-deformer";
export * from "./scene-deformer-host";
export { createWaterMesh, setSceneWaterDebug, setSceneWaterTime, updateSceneWater, updateWaterMeshBody, updateWaterMeshDefinition, waterMeshBody } from "./water-mesh";
export { builtInWaterMaterial } from "./water-template";
export { waterFftDiagnostics, waterFftForSurface, type WaterFftDiagnostics, type WaterFftResult } from "./water-fft";
export { waterFftCycle, waterFftSynthesize, waterSpectrumInitial, waterSpectrumLayout, type WaterFftLayout } from "./water-fft-spectrum";
export { createWaterRemovalMesh, sceneWaterRemovals, waterRemovalOutline } from "./water-removal-mesh";
export { waterSceneCopyForPass, type WaterSceneCopy } from "./water-scene-copy";
export { WaterField, distanceTransform } from "./water-field";
export { WaterContactField, isWaterContactMesh } from "./water-contact-field";
export { createWaterHandles, dragWaterHandle, insertRiverPoint, removeRiverPoint, waterHandles, waterOutline, type WaterHandle, type WaterHandleTarget, type WaterShapeEdit } from "./water-handles";
export { createSplineMesh, splineMeshBody, updateSplineMeshBody } from "./spline-mesh";
export { createSplineHandles, dragSplineHandle, insertSplinePoint, removeSplinePoint, splineHandles, type SplineHandle } from "./spline-handles";
export type { ComponentShapeEdit, ShapeHandlesOptions, ShapeHandleTarget } from "./shape-handles";
export { attachSceneBrushInput, type SceneBrushState } from "./scene-brush-input";

export type { RuntimeTapTarget, RuntimeTransformTools, RuntimeTransformToolsOptions, RuntimeTransformChange } from "./runtime-transform-tools";

export { observeEngineGpuTiming, type EngineGpuTimingSample, type EngineGpuTimingObservation } from "./engine-gpu-timing";
export {
  SceneDecalHost,
  FrameGraphDecalTask,
  sceneDecalHost,
  sceneHasDecals,
  sceneDecalStats,
  sceneDecalsPending,
  setDecalMaterialSource,
  setDecalPendingListener,
  refreshDecalMaterials,
  warmDecalMaterials,
  upsertDecals,
  setDecalsVisible,
  removeDecals,
  clearDecals,
  spawnDynamicDecal,
  maxDynamicDecalsForScene,
  type DecalMaterialInstance,
  type DecalMaterialSource,
  type SceneDecalStats,
} from "./decal-pass";
export { createDecalGuide } from "./decal-guide";
export { updateFoliageDistances, attachFoliageLodSet } from "./foliage-mesh";
export { updateLandscapeLods, LANDSCAPE_LOD_DISTANCES } from "./landscape-mesh";

