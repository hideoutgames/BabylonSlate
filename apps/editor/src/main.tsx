import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@haptic/ui/styles/globals.css";
import "@haptic/editor-kit/styles/context-menu.css";
import {
  defaultCompactMode,
  initializeCapacitorAudioLifecycle,
  initializeCapacitorLifecycle,
  isTestModeEnabled,
} from "@haptic/vfs";
import { setTouchUi } from "@haptic/editor-kit";
import App from "./App";
import { installPreloadErrorReload } from "./lib/preload-error-reload";
import { unfinishedCheckPage } from "./lib/feature-test-check-record";
import { installPageErrorTrail } from "./lib/page-error-trail";
import { startSessionTrail } from "./lib/session-trail-record";

// First: whatever follows may be where a page that freezes or is killed stops.
startSessionTrail(undefined, unfinishedCheckPage);
installPageErrorTrail();
initializeCapacitorLifecycle();
initializeCapacitorAudioLifecycle();
installPreloadErrorReload();
// First paint uses the platform's Compact Mode; settings may change it once loaded.
setTouchUi(!defaultCompactMode());

if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("latticeDeformerCost")) {
  void import("./testing/lattice-deformer-cost").then(({ runLatticeDeformerCost }) => Object.assign(window, { __latticeDeformerCost: runLatticeDeformerCost }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("latticeDeformerProof")) {
  void import("./testing/lattice-deformer-proof").then(({ runLatticeDeformerProof }) => Object.assign(window, { __latticeDeformerProof: runLatticeDeformerProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("horizonHazeProof")) {
  void import("./testing/horizon-haze-proof").then(({ runHorizonHazeProof }) => Object.assign(window, { __horizonHazeProof: runHorizonHazeProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("gpuPickProof")) {
  void import("./testing/gpu-pick-proof").then(({ runGpuPickProof }) => Object.assign(window, { __gpuPickProof: runGpuPickProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("fsrUpscalingProof")) {
  void import("./testing/fsr-upscaling-proof").then(({ runFsrUpscalingProof }) => Object.assign(window, { __fsrUpscalingProof: runFsrUpscalingProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("renderTargetProof")) {
  void import("./testing/render-target-proof").then(({ runRenderTargetProof }) => Object.assign(window, { __renderTargetProof: runRenderTargetProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("renderTargetQualityProof")) {
  void import("./testing/render-target-quality-proof").then(({
    runRenderTargetMonitorProof, runRenderTargetQualityProof, runRenderTargetQualityCost, runRenderTargetShadowProof,
  }) =>
    Object.assign(window, {
      __renderTargetQualityProof: runRenderTargetQualityProof, __renderTargetQualityCost: runRenderTargetQualityCost,
      __renderTargetShadowProof: runRenderTargetShadowProof, __renderTargetMonitorProof: runRenderTargetMonitorProof,
    }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("spatialEffectsProof")) {
  void import("./testing/spatial-effects-proof").then(({ runSpatialEffectsProof }) => Object.assign(window, { __spatialEffectsProof: runSpatialEffectsProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("shadowAtlasProof")) {
  void import("./testing/shadow-atlas-proof").then(({ runShadowAtlasProof }) => Object.assign(window, { __shadowAtlasProof: runShadowAtlasProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("largeWorldProof")) {
  void import("./testing/large-world-proof").then(({ runLargeWorldProof }) => Object.assign(window, { __largeWorldProof: runLargeWorldProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("geometryPassLightingProof")) {
  void import("./testing/geometry-pass-lighting-proof").then(({ runGeometryPassLightingProof }) => Object.assign(window, { __geometryPassLightingProof: runGeometryPassLightingProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("effectsComposeProof")) {
  void import("./testing/effects-compose-proof").then(({ runEffectsComposeProof }) => Object.assign(window, { __effectsComposeProof: runEffectsComposeProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("gpuTargetsProof")) {
  void import("./testing/gpu-targets-proof").then(({ runBloomFormatProof, runGpuTargetsProof }) => Object.assign(window, { __gpuTargetsProof: runGpuTargetsProof, __bloomFormatProof: runBloomFormatProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("mainPassExactnessProof")) {
  void import("./testing/main-pass-exactness-proof").then(({ runMainPassExactnessProof }) => Object.assign(window, { __mainPassExactnessProof: runMainPassExactnessProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("colorGradingProof")) {
  void import("./testing/color-grading-proof").then(({ runColorGradingProof, runDisplayColorProof }) => Object.assign(window, { __colorGradingProof: runColorGradingProof, __displayColorProof: runDisplayColorProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("antiAliasingProof")) {
  void import("./testing/anti-aliasing-proof").then(({ runAntiAliasingProof, runAntiAliasingHaloProof }) => Object.assign(window, { __antiAliasingProof: runAntiAliasingProof, __antiAliasingHaloProof: runAntiAliasingHaloProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("hapticLightProof")) {
  void import("./testing/haptic-light-proof").then(({ runHapticLightProof }) => Object.assign(window, { __hapticLightProof: runHapticLightProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("surfaceLightingProof")) {
  void import("./testing/surface-lighting-proof").then(({ runSurfaceLightingProof }) => Object.assign(window, { __surfaceLightingProof: runSurfaceLightingProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("unlitParityProof")) {
  void import("./testing/unlit-parity-proof").then(({ runUnlitParityProof }) => Object.assign(window, { __unlitParityProof: runUnlitParityProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("lightLoopProof")) {
  void import("./testing/light-loop-proof").then(({ runLightCullingParity, runLightLoopProof }) =>
    Object.assign(window, { __lightLoopProof: runLightLoopProof, __lightCullingParity: runLightCullingParity }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("hapticContactShadowProof")) {
  void import("./testing/haptic-contact-shadow-proof").then(({ runHapticContactShadowProof }) => Object.assign(window, { __hapticContactShadowProof: runHapticContactShadowProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("cascadeBorderProof")) {
  void import("./testing/shadow-cascade-border-proof").then(({ runCascadeBorderProof, runCascadeReadsProof }) => Object.assign(window, { __cascadeBorderProof: runCascadeBorderProof, __cascadeReadsProof: runCascadeReadsProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("cascadeShimmerProof")) {
  void import("./testing/cascade-shimmer-proof").then(({ runCascadeShimmerProof }) => Object.assign(window, { __cascadeShimmerProof: runCascadeShimmerProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("occlusionCullingProof")) {
  void import("./testing/occlusion-culling-proof").then(({ runOcclusionCullingProof }) => Object.assign(window, { __occlusionCullingProof: runOcclusionCullingProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("materialCopiesProof")) {
  void import("./testing/material-copies-proof").then(({ runMaterialCopiesProof }) => Object.assign(window, { __materialCopiesProof: runMaterialCopiesProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("instanceParametersProof")) {
  void import("./testing/instance-parameters-proof").then(({ runInstanceParametersProof, runInstanceRandomProof }) => Object.assign(window, { __instanceParametersProof: runInstanceParametersProof, __instanceRandomProof: runInstanceRandomProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("pooledLodProof")) {
  void import("./testing/pooled-lod-proof").then(({ runFoliageWindingProof, runPooledLodProof, runPrimitiveLodProof, runSharedLodProof }) =>
    Object.assign(window, { __pooledLodProof: runPooledLodProof, __primitiveLodProof: runPrimitiveLodProof, __sharedLodProof: runSharedLodProof, __foliageWindingProof: runFoliageWindingProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("sceneLayerBatchingProof")) {
  void import("./testing/scene-layer-batching-proof").then(({ runSceneLayerBatchingProof, runSceneLayerBatchingRandom }) => Object.assign(window, { __sceneLayerBatchingProof: runSceneLayerBatchingProof, __sceneLayerBatchingRandom: runSceneLayerBatchingRandom }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("sceneLayerChangesProof")) {
  void import("./testing/scene-layer-changes-proof").then(({ runSceneLayerChangesProof }) => Object.assign(window, { __sceneLayerChangesProof: runSceneLayerChangesProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("textChangesProof")) {
  void import("./testing/text-changes-proof").then(({ runTextChangesProof }) => Object.assign(window, { __textChangesProof: runTextChangesProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("textEdgeProof")) {
  void import("./testing/text-edge-proof").then(({ runInkWeightProof, runItalicInkProof, runOutlineGapProof, runPixelGlyphProof, runTextEdgeProof }) =>
    Object.assign(window, {
      __textEdgeProof: runTextEdgeProof, __inkWeightProof: runInkWeightProof, __italicInkProof: runItalicInkProof, __outlineGapProof: runOutlineGapProof, __pixelGlyphProof: runPixelGlyphProof,
    }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("textParityProof")) {
  void import("./testing/text-renderer-parity-proof").then(({ runTextParityProof }) => Object.assign(window, { __textParityProof: runTextParityProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("worldSpriteBatchingProof")) {
  void import("./testing/world-sprite-batching-proof").then(({ runWorldSpriteBatchingProof }) => Object.assign(window, { __worldSpriteBatchingProof: runWorldSpriteBatchingProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("spriteOrderProof")) {
  void import("./testing/sprite-order-proof").then(({ runSpriteOrderProof }) => Object.assign(window, { __spriteOrderProof: runSpriteOrderProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("triplanarProof")) {
  void import("./testing/triplanar-proof").then(({ runTriplanarProof }) => Object.assign(window, { __triplanarProof: runTriplanarProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("contextRestoreProof")) {
  void import("./testing/context-restore-proof").then(({ runContextRestoreProof }) => Object.assign(window, { __contextRestoreProof: runContextRestoreProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("instancingParityProof")) {
  void import("./testing/instancing-parity-proof").then(({ runInstancingParityProof, runMovingCrowdProof }) => Object.assign(window, { __instancingParityProof: runInstancingParityProof, __movingCrowdProof: runMovingCrowdProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("shadowFilterProof")) {
  void import("./testing/shadow-filter-proof").then(({ runShadowFilterProof }) => Object.assign(window, { __shadowFilterProof: runShadowFilterProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("poseBoundsProof")) {
  void import("./testing/pose-bounds-proof").then(({ runPoseBoundsProof }) => Object.assign(window, { __poseBoundsProof: runPoseBoundsProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("retainedShadowProof")) {
  void import("./testing/retained-shadow-proof").then(({ runRetainedShadowProof }) => Object.assign(window, { __retainedShadowProof: runRetainedShadowProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("shadowParticipationProof")) {
  void import("./testing/shadow-participation-proof").then(({ runShadowParticipationProof }) => Object.assign(window, { __shadowParticipationProof: runShadowParticipationProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("hapticScreenShadowsProof")) {
  void import("./testing/haptic-screen-shadows-proof").then(({ runHapticScreenShadowsProof }) => Object.assign(window, { __hapticScreenShadowsProof: runHapticScreenShadowsProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("pixelArtProof")) {
  void import("./testing/pixel-art-shimmer-proof").then((proof) => Object.assign(window, { __pixelArtProof: proof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("nearestTexturesProof")) {
  void import("./testing/nearest-textures-proof").then(({ runNearestTexturesProof }) => Object.assign(window, { __nearestTexturesProof: runNearestTexturesProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("bloomThresholdProof")) {
  void import("./testing/bloom-threshold-proof").then(({ runBloomThresholdProof }) => Object.assign(window, { __bloomThresholdProof: runBloomThresholdProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterCutProof")) {
  void import("./testing/water-cut-proof").then(({ runWaterCutProof }) => Object.assign(window, { __waterCutProof: runWaterCutProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterCoverageProof")) {
  void import("./testing/water-coverage-proof").then(({ runWaterCoverageProof }) => Object.assign(window, { __waterCoverageProof: runWaterCoverageProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("sceneColorProof")) {
  void import("./testing/scene-color-proof").then(({ runSceneColorProof }) => Object.assign(window, { __sceneColorProof: runSceneColorProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("depthFadeProof")) {
  void import("./testing/depth-fade-proof").then(({ runDepthFadeProof }) => Object.assign(window, { __depthFadeProof: runDepthFadeProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("postProcessBuffersProof")) {
  void import("./testing/post-process-buffers-proof").then(({ runPostProcessBuffersProof, runPostProcessPictureProof }) =>
    Object.assign(window, { __postProcessBuffersProof: runPostProcessBuffersProof, __postProcessPictureProof: runPostProcessPictureProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("materialOcclusionProof")) {
  void import("./testing/material-occlusion-proof").then(({ runMaterialOcclusionProof }) => Object.assign(window, { __materialOcclusionProof: runMaterialOcclusionProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("materialValuesProof")) {
  void import("./testing/material-values-proof").then(({ runMaterialValuesProof }) => Object.assign(window, { __materialValuesProof: runMaterialValuesProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("materialOverflowProof")) {
  void import("./testing/material-overflow-proof").then(({ runMaterialOverflowProof, runBloomExtractProof }) => Object.assign(window, { __materialOverflowProof: runMaterialOverflowProof, __bloomExtractProof: runBloomExtractProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("worldTangentProof")) {
  void import("./testing/world-tangent-proof").then(({ runWorldTangentProof }) => Object.assign(window, { __worldTangentProof: runWorldTangentProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("disposedInstanceProof")) {
  void import("./testing/disposed-instance-proof").then(({ runDisposedInstanceProof }) => Object.assign(window, { __disposedInstanceProof: runDisposedInstanceProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("twoSidedProof")) {
  void import("./testing/two-sided-proof").then(({ runTwoSidedProof }) => Object.assign(window, { __twoSidedProof: runTwoSidedProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("unlitGeometryNormalProof")) {
  void import("./testing/unlit-geometry-normal-proof").then(({ runUnlitNormalCaptureProof, runUnlitNormalReaderProof, runUnlitSurfaceNormalsProof }) => Object.assign(window, { __unlitSurfaceNormalsProof: runUnlitSurfaceNormalsProof, __unlitNormalReaderProof: runUnlitNormalReaderProof, __unlitNormalCaptureProof: runUnlitNormalCaptureProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("normalMapTangentProof")) {
  void import("./testing/normal-map-tangent-proof").then(({ runHalfCagedProof, runLatticeShadowProof, runLatticeSwapProof, runNormalMapLitProof, runNormalMapTangentProof, runOneSidedLatticeProof, runTwoSidedLatticeProof, runUnlitGeometryNormalProof }) => Object.assign(window, { __halfCagedProof: runHalfCagedProof, __latticeShadowProof: runLatticeShadowProof, __latticeSwapProof: runLatticeSwapProof, __normalMapTangentProof: runNormalMapTangentProof, __normalMapLitProof: runNormalMapLitProof, __oneSidedLatticeProof: runOneSidedLatticeProof, __twoSidedLatticeProof: runTwoSidedLatticeProof, __unlitGeometryNormalProof: runUnlitGeometryNormalProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("materialSwitchProof")) {
  void import("./testing/material-switch-proof").then(({ runMaterialSwitchProof }) => Object.assign(window, { __materialSwitchProof: runMaterialSwitchProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("particleValuesProof")) {
  void import("./testing/particle-values-proof").then(({ runFirstPlaceProof, runParticleBirthsProof, runParticleRandomsProof, runParticleValuesProof }) => Object.assign(window, { __firstPlaceProof: runFirstPlaceProof, __particleBirthsProof: runParticleBirthsProof, __particleRandomsProof: runParticleRandomsProof, __particleValuesProof: runParticleValuesProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("particleLaunchProof")) {
  void import("./testing/particle-launch-proof").then(({ runParticleFacingProof, runParticleGravityProof, runParticleLaunchProof }) => Object.assign(window, { __particleFacingProof: runParticleFacingProof, __particleLaunchProof: runParticleLaunchProof, __particleGravityProof: runParticleGravityProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterDepthProof")) {
  void import("./testing/water-depth-proof").then(({ runWaterDepthProof }) => Object.assign(window, { __waterDepthProof: runWaterDepthProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterSeamProof")) {
  void import("./testing/water-seam-proof").then(({ runWaterJunctionProof, runWaterSeamProof }) => Object.assign(window, { __waterSeamProof: runWaterSeamProof, __waterJunctionProof: runWaterJunctionProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterReflectionProof")) {
  void import("./testing/water-reflection-proof").then(({ runWaterReflectionProof }) => Object.assign(window, { __waterReflectionProof: runWaterReflectionProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterTemplateProof")) {
  void import("./testing/water-template-proof").then(({ runWaterTemplateProof }) => Object.assign(window, { __waterTemplateProof: runWaterTemplateProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("waterStyleProof")) {
  void import("./testing/water-style-proof").then(({ runWaterStyleProof }) => Object.assign(window, { __waterStyleProof: runWaterStyleProof }));
} else if (import.meta.env.VITE_TEST_MODE === "true" && new URLSearchParams(location.search).has("variantSwapProof")) {
  void import("./testing/variant-swap-proof").then(({ runVariantSwapProof }) => Object.assign(window, { __hapticVariantSwapProof: runVariantSwapProof }));
} else if (
  import.meta.env.VITE_TEST_MODE === "true" &&
  new URLSearchParams(location.search).has("sharedOutlineProof")
) {
  void import("./testing/shared-outline-proof").then(({ runSharedOutlineProof }) => {
    Object.assign(window, { __hapticSharedOutlineProof: runSharedOutlineProof });
  });
} else if (
  import.meta.env.VITE_TEST_MODE === "true" &&
  new URLSearchParams(location.search).has("framegraphForwardProof")
) {
  void import("./testing/framegraph-forward-proof").then(
    ({ runFrameGraphForwardProof }) => {
      Object.assign(window, {
        __hapticFrameGraphForwardProof: runFrameGraphForwardProof,
      });
    },
  );
} else {
  const mount = () =>
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  if (isTestModeEnabled()) {
    // Pixel probes read view canvases; a directly presented view writes its image into its canvas first.
    // Loaded on demand so the render package stays out of the entry chunk, and installed before mount. Through its
    // own entry point: a dynamic import of the package's main entry makes the bundler keep that whole barrel as one
    // chunk, which ties render modules into editor chunks in an import cycle (architecture.md, bundle rules).
    void import("@haptic/render/direct-view-presentation").then(({ installDirectViewReadSync }) => installDirectViewReadSync()).finally(mount);
  } else {
    mount();
  }
}
