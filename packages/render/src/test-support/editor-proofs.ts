/**
 * Render internals the editor's in-browser proofs (`apps/editor/src/testing`) drive directly. The proofs run only
 * in test-mode builds; production code imports render through its other exports.
 */
import type { Scene } from "@babylonjs/core/scene";
import { findWorldSpriteBatcher } from "../world-sprite-batcher";
export { applyAnimStateToScene, sceneAnimHostFromBinding } from "../anim-apply";
export { antiAliasingSettingsFor } from "./anti-aliasing-mode";
export { setRectLightEmission } from "../area-emission-array";
export { retainAreaLightLookup } from "../area-light-resources";
export { whenAreaLightTableSettled } from "../area-light-table";
export { OwnedRectAreaLight } from "../area-rect-light";
export { CameraShakeView } from "../camera-shake-view";
export { checkedShader } from "../checked-shader";
export { cullSceneByWhatShows } from "../cull-accuracy";
export { clearDecals, sceneDecalStats, setDecalMaterialSource, spawnDynamicDecal, upsertDecals } from "../decal-pass";
export { noteModelFile } from "../mesh-file-axes";
export { createDepthTextureTarget } from "../depth-texture-target";
export { setTileBasedGpu } from "../device-profile";
export { readEngineDrawCalls } from "../draw-calls";
export { pendingDriverEffects } from "../driver-compile";
export { applyEnvironmentLighting, isEnvironmentLightingReady } from "../environment-lighting";
export { retainFilteredEnvironment } from "../environment-prefilter";
export { LogicalGeometryTask } from "../framegraph-logical-buffers";
export { ManagedShadowObjectRendererTask } from "../framegraph-managed-shadows";
export { fullTargetClear } from "../full-target-clear";
export { drawGeometryDepthSeed } from "../geometry-depth-seed";
export { hasOwnerNotifiedGeometry } from "../geometry-revision";
export { GEOMETRY_PASS_WITHOUT_COLOR } from "../geometry-surface-output-block";
export { GlSignatureRecorder, installGlSignature } from "../gpu-frame-probe";
export { HapticLightingBlock, setHapticLightLoopProof } from "../haptic-lighting-block";
export { HAPTIC_LIGHTING_FUNCTIONS_GLSL, hapticLightingGlsl } from "../haptic-lighting-shader";
export { setHapticLightCulling } from "../haptic-lights";
export { instanceParameterOf, nameVisual, prepareInstanceParameters, setMeshInstanceParameters } from "../instance-parameters";
export { plantRandoms, visualRandom } from "../instance-random";
export { createFoliageMesh, foliagePreparation } from "../foliage-mesh";
export { createLandscapeMesh } from "../landscape-mesh";
export { sceneInstancePool, setSceneInstancing } from "../instance-pool";
export { isForwardLightExcluded, setAuthoredLightEnabled } from "../light-policy";
export { add2DLight, add2DOccluder, setScene2DLighting } from "../lights-2d";
export { compileMaterialPlan } from "../material-compiler";
export { ownedVisualTexturePreparation } from "../mesh-assets";
export { createMirrorSurfaceMesh, mirrorDiagnostics } from "../mirrors";
export {
  LEVEL_TEXELS_A_FRAME, pixelArtTextureLevelStats, setPixelArtLevelFilter, setPixelArtTextureFilter, setPixelArtTextures, type PixelArtLevelFilter,
  type PixelArtTextureLevelStats,
} from "../nearest-textures";
export { setPixelArtResolveTuning, type PixelArtResolveTuning } from "../pixel-art-tasks";
export { createPortalSurfaceMesh } from "../portals";
export { describeShortfalls, sceneRenderTargetShortfalls } from "../render-target-shortfall";
export { loadModelContainer } from "../model-container";
export { attachModelLods, generateModelLods, peekAutoLodLevel, provideTemplateLods } from "../model-lod";
export { createBackgroundBlurMesh } from "../overlay-background-blur";
export { applyOverlayUnlitMaterial } from "../overlay-texture-quad";
export { OverlayLayoutRenderer } from "../overlay-layout-render";
export { sceneImagePages, setSceneDrawBatching, setSceneImagePages } from "../overlay-draw-batcher";
export { applyOverlayVisualStyle, enableOverlayVisualMaterial, overlayVisualStyle } from "../overlay-visual-style";
export { encodeRgbaPng } from "../png-encode";
export { poolModelLeaves } from "../pooled-model-leaves";
export { createPooledPrimitiveVisual, setScenePrimitiveLods } from "../pooled-primitive-visual";
export { pooledLeafOf, setActorMeshMaterial, setDrawnMaterial } from "../pooled-visuals";
export { followPose, followsPose, setScenePoseBounds } from "../pose-bounds";
export { sceneReflectionProbes } from "../reflection-probes";
export { ResourceCache } from "../resource-cache";
export { isRevealPending } from "../reveal-pending";
export { SceneLayerCompositor } from "../scene-layer-compositor";
export { setDiscardSamples } from "../sample-discard";
export { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "../scene-layer-hud-fixture";
export { setSceneOutputScale } from "../scene-output-scale";
export { setSceneRenderSettings } from "../scene-render-mode";
export { SCREEN_SHADOW_LEVELS } from "../screen-shadows";
export { AtlasCascadedShadowGenerator, AtlasShadowGenerator, discardParkedShadowAtlas, isAtlasShadow, shadowAtlasDrawCounts, shadowAtlasRenderTarget, shadowAtlasTexture, shadowTileSize } from "../shadow-atlas";
export { findSceneShadowController, sceneShadowController, SceneShadowController } from "../shadow-controller";
export { ShadowMapRefresh } from "../shadow-map-refresh";
export { type ShadowParticipation } from "../shadow-mesh-policy";
export { type RetainedShadowDiagnostics, setRetainedShadowCasters } from "../shadow-retained-casters";
export { setSceneStaticMeshes } from "../scene-static-meshes";
export { createSkyboxMesh, resolveSkyboxCubeTexture } from "../skybox";
export { applyAssignMesh, applySnapshotToScene, createSnapshotSceneBinding, disposeSnapshotBinding } from "../snapshot-apply";
export { skinnedRig, skinnedStrip } from "../skinned-test-fixtures";
export { applyWorldVisualGroup, RENDERING_GROUP } from "../sorting";
export { type SpatialEffectsGraph } from "../spatial-effects-graph";
export { warmSpawnables } from "../spawnable-warm";
export { createSpriteQuad, setSpriteQuadSize, setSpriteQuadUvs } from "../sprite-quad";
export { forgetRasterizedGlyphs } from "../text2d-bitmap";
export { createText2DMesh, text2DRedraw } from "../text2d-mesh";
export { createTilemapMeshes } from "../tilemap-mesh";
export { createUIControl2DMesh, uiControl2DMesh } from "../ui-controls2d-mesh";
export { UnlitSurfaceBlock } from "../unlit-material-blocks";
export { atlasImageProcessing, setUnlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "../unlit-material";
export { setSceneBindsPreviousEffects } from "../variant-swaps";
export { allowSceneOcclusionCulling } from "../view-occlusion";
export { sceneWaterStylePending, settleSceneWater } from "../water-mesh";
export { retainWaterPlanarReflections } from "../water-planar-reflection";
export { setSceneWorldDebug } from "../world-debug";
export { ejectBatchedSprite, setSceneWorldSpriteBatching, worldSpriteBatchStats } from "../world-sprite-batcher";
export { LayerComponentQuad } from "../layer-component-hosts";
export { createPainter2DMesh } from "../painter2d-mesh";
export { engineGlyphAtlasTextures } from "../text2d-glyph-atlas";
export { upsertFogVolumes } from "../fog-volumes";
export { noteReflectiveMaterial } from "../reflective-materials";
export { SHARED_OUTLINE_TILES_SHADER } from "../shared-outline-shaders";

/** Has the Scene's batcher make its next batches anew, as in a game in which it gave none back yet. */
export function dropPooledSpriteBatches(scene: Scene): void {
  const batcher = findWorldSpriteBatcher(scene) as unknown as Record<"freeNormal" | "freeMirrored", { take(): unknown }> | undefined;
  if (batcher) for (const pool of [batcher.freeNormal, batcher.freeMirrored]) while (pool.take());
}
