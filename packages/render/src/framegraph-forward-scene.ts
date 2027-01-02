// Its FrameGraph work needs Babylon's engine extensions on any Engine, including one a caller made without createEngine.
import "./babylon-registrations";
import { recordShortfalls, warnShortfalls, type RenderTargetShortfall } from "./render-target-shortfall";
import { ownSceneFrameGraph, releaseSceneFrameGraph } from "./scene-frame-graphs";
import type { Material } from "@babylonjs/core/Materials/material";
import { isEditorHelperMesh } from "./helper-mesh";
import { atmosphereSkyOf } from "./atmosphere-sky";
import { rewriteRenderList } from "./observed-render-list";
import { activeRenderFrameCapture } from "./render-frame-report";
import { pausedSceneRedrawIssue, renderSceneWithGameTime } from "./scene-game-time";
import { PostProcessRetirement } from "./post-process-retirement";
import { captureActorListDiagnostics, renderTargetCaptureDrawing } from "./render-target-capture-state";
import { createScenePostProcessGraph, type ScenePostProcessGraph } from "./scene-post-process-graph";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { FrameGraphCopyToTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToTextureTask";
import { ScenePostProcessOwner } from "./scene-post-process-owner";
import { SceneEffectsGraph } from "./scene-effects-graph";
import { FrameGraphFsr1UpscaleTask } from "./fsr1-tasks";
import { displayEncodingEffects, planWithoutScreenEffects, upscaledRenderSize, withoutIdleStages, type SceneEffectsPlan } from "./scene-effects";
import { scaledOutputSize, sceneOutputScale, setSceneWorldRenderSize } from "./scene-output-scale";
import { pixelArtGrid, type PixelArtGrid } from "@haptic/core";
import { beginProjectionOverscan, endProjectionOverscan, projectionOverscan, type ProjectionOverscan } from "./pixel-art-overscan";
import { SceneOutputCopyTask } from "./scene-output-copy";
import { liveSceneEffectsKey } from "./spatial-effects";
import type { SpatialEffectsGraph } from "./spatial-effects-graph";
import { anyReflectsNow, couldReflect, mayReflectNow } from "./reflective-materials";
import type { SharedOutlineGroup, SharedOutlineView } from "./shared-outline";
import { writesSceneDepth } from "./shared-outline-occluders";
import { FrameGraphSharedOutlineTask, sharedOutlineTargetBytes } from "./shared-outline-task";
import { isSelectionVariant, selectionVariantCount } from "./selection-variants";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import { endAlphaToCoverage, guardAlphaToCoverageBlending } from "./alpha-to-coverage";
import {
  gpuDebugOff, sceneDrawsAsLayer, sceneMultisampleCount, sceneRenderingSettings, sceneWaterQualityRevision, setScenePixelArtDrawing, setScenePixelArtGrid,
} from "./render-settings";
import { isBuiltInWaterMesh } from "./water-mesh";
import { sceneWaterSamplesCopy, WaterSceneCopyGraph, waterSceneCopyDemand } from "./water-scene-copy";
import { sceneHasColorMaterials } from "./material-scene-color";
import { LateSurfaces, sceneHasDepthMaterials } from "./material-scene-depth";
import { DecalSplitGraph, FrameGraphDecalTask, sceneDecalHost, sceneHasDecals } from "./decal-pass";
import { MultisamplePresentTask, presentsMultisampleByBlit } from "./multisample-present";
import type { AttachedPostProcessStack, AttachPostProcessStackOptions } from "./post-process-material";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import type { Light } from "@babylonjs/core/Lights/light";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Observable, Observer } from "@babylonjs/core/Misc/observable";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Scene } from "@babylonjs/core/scene";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import {
  backbufferColorTextureHandle,
  backbufferDepthStencilTextureHandle,
} from "@babylonjs/core/FrameGraph/frameGraphTypes";
import { FrameGraphCullObjectsTask } from "@babylonjs/core/FrameGraph/Tasks/Misc/cullObjectsTask";
import { settlePlayViewCulling } from "./play-view-culling";
import { ViewOcclusion, type ViewOcclusionDiagnostics } from "./view-occlusion";
import { RetainedFrustumCull } from "./retained-frustum-cull";
import { FrameGraphClearTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/clearTextureTask";
import { HasStencilAspect } from "@babylonjs/core/Materials/Textures/textureHelper.functions";
import { isSceneFrameReady, readinessChecksPass, type SceneReadinessDirtyReason, withSceneReadinessState } from "./scene-perf";
import { noteSceneReadinessChange } from "./scene-readiness-signal";
import type { SceneReadinessScope } from "./scene-readiness-signal";
import { lastProbedMesh, verifiesScopedReadinessProbes, withReadinessProbeScope } from "./readiness-scope";
import { journalFollows, openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { collectReadinessBlockers, noteReadinessBlocker } from "./readiness-blockers";
import { drawingMesh } from "./instance-source";
import { isParticleOwnTexture, particleOwnTextureCount } from "./particle-own-textures";
import { admittedSceneMeshes, admittedSceneParticles } from "./scene-stream-admission";
import { layerDrawableMeshes } from "./layer-drawable-meshes";
import { attachLayerDrawList, type LayerDrawList } from "./layer-draw-list";
import { findSceneShadowController } from "./shadow-controller";
import { mirrorDiagnostics } from "./mirrors";
import { emissiveLightStats } from "./emissive-light";
import { lightClusterDiagnostics } from "./haptic-lights";
import { sceneLightingSettledWithoutLights, syncSceneLighting } from "./scene-lighting";
import { compileAheadBudget, DriverCompileWatch } from "./driver-compile";
import { collectEffectRequests } from "./effect-requests";
import { collectSwappingMeshes, probeVariantSwaps, variantSwapCount, variantSwapsTolerated, withSteadyParticleChecks } from "./variant-swaps";
import { successorRound } from "./material-successor";
import { hasRevealPending, isRevealPending, revealRound } from "./reveal-pending";
import { withFirstDrawRound } from "./variant-first-draws";
import { LogicalGeometryTask } from "./framegraph-logical-buffers";
import { attachLeanPreparation, leanPreparationDiagnostics } from "./lean-render-preparation";
import { computeOnlyUnsettledPoses } from "./settled-poses";
import { stepGpuParticles } from "./particle-system-factory";
import { SCENE_PREPARATION_CEILING_MS, SCENE_THREAD_HELD_BUDGET_MS } from "./stall-deadline";
import { whenPresentationFenceClear } from "./presented-frame";
import {
  availableManagedRenderBytes, beginManagedRenderAllocation,
  type ManagedRenderCategory, type ManagedRenderLease,
} from "./managed-render-resources";
import { managedRenderTextureResource, renderTargetAllocationBytes } from "./render-target-resource-cost";
import { drawSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { drawOnlySeamlessArea, planForSeamlessView, SeamlessOutputTask, type SeamlessView } from "./seamless-view";
import { sceneSamplesMaterialTextures, setPixelArtTextureFilter } from "./nearest-textures";
import { enterDrawPass, leaveDrawPass, observeTaskDrawPass, type DrawPass } from "./draw-passes";
import { worldDebugOff } from "./world-debug";
import { timeParticleAnimation } from "./particle-animation-pass";
import { installSampleDiscard, markSampleWriters } from "./sample-discard";
import { startFullScreenPassesWithClear } from "./full-target-clear";
import { installInstanceUploads } from "./instance-uploads";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import {
  ManagedShadowObjectRendererTask,
  ManagedShadowsTask,
  unsupportedManagedShadows,
} from "./framegraph-managed-shadows";

const NO_MESHES: ReadonlySet<AbstractMesh> = new Set();

/** The FrameGraph is the only scene renderer; a frame it cannot draw is skipped. */
/** `drewOutput`: the graph ran this frame, so its output (the backbuffer, for a view that draws into it) was written. */
/** The outline groups Pixel Art draws in game pixels, and the one an editor's selection keeps at the output's size. */
const GAME_OUTLINE_GROUPS: readonly SharedOutlineGroup[] = ["strict", "through"];
const SELECTION_OUTLINE_GROUPS: readonly SharedOutlineGroup[] = ["selection"];
function drawsGameOutlines(view: SharedOutlineView): boolean {
  return GAME_OUTLINE_GROUPS.some((group) => view.groupActive(group));
}

export type ForwardSceneGraphResult = { readonly path: "frameGraph"; readonly drewOutput?: true };
/** What most frames answer, the same object each time: nobody writes to an answer. */
const DREW = { path: "frameGraph", drewOutput: true } as const, SKIPPED_GRAPH = { path: "frameGraph" } as const;
const DREW_STALE = { path: "frameGraph", drewOutput: true, rendered: false } as const, SKIPPED_STALE = { path: "frameGraph", rendered: false } as const;
const ADMITTED = { path: "frameGraph", ready: true } as const, NOT_ADMITTED = { path: "frameGraph", ready: false } as const;

/** Where a view draws: its size, the scale of the picture it shows, and its target's attachments. */
interface SceneOutput { width: number; height: number; scale: number; color: InternalTexture | null; depth: InternalTexture | null }
const emptyOutput = (): SceneOutput => ({ width: 0, height: 0, scale: 1, color: null, depth: null });
type FrameCapture = NonNullable<ReturnType<typeof activeRenderFrameCapture>>;
type ForwardSceneFrameGraphOptions = {
  /**
   * An auxiliary view (a High or Full Quality Render Target Capture) drawn inside the
   * scene's own view frame. It executes its graph without Scene.render, so no
   * animation, particle step or render observer runs twice; it never admits
   * lights or shadows (the scene's view does, for its camera), but draws its
   * own sun maps fitted to its camera (SceneShadowController.attachView); it
   * draws only `objects`, the owner's candidate list; and it draws the scene
   * into its own targets, writing the camera's output (colour only) in a final
   * copy, so a material in view may sample that output without a feedback loop.
   * `screenEffects: false` (a High Quality capture) leaves bloom, the vignette, the
   * LUT and the tone curve, exposure, contrast and white balance to the view that
   * shows the image (`planWithoutScreenEffects`); the owner attaches no authored stack.
   */
  auxiliary?: {
    objects: FrameGraphObjectList;
    screenEffects?: boolean;
    /** It stands in for part of the view that shows it (`seamless-view.ts`): a Portal's view. */
    seamless?: SeamlessView;
  };
  /**
   * A world view (the editor's, Play's, the player's): its camera's list leaves out meshes hidden behind occluders
   * while the scene culls by occlusion (`view-occlusion.ts`). Never with `auxiliary`.
   */
  occlusion?: boolean;
  /**
   * A game's world view (Play's, the player's): its passes that draw the scene again only for its depth start from
   * the depth the object pass stored, where that is a texture, and draw only what it lacks. The strict outline mask
   * draws the outlined meshes and the occluders that depth lacks (`FrameGraphSharedOutlineTask.sceneDepthTexture`); the
   * spatial geometry pass draws the meshes it lacks and those that may reflect (`SpatialEffectsGraph.seeded`), unless
   * Screen-Space Shadows need it before the objects draw.
   * Not the editor's viewport, whose depth also holds its helper visuals. Never with `auxiliary`.
   */
  seedsFromSceneDepth?: boolean;
  /**
   * A view that draws every frame and never tolerates a variant swap (a Scene Layer): its strict probes are limited to
   * the meshes the marks since its last passing probe named, as a world view's steady probes are (`probeScope`). Every
   * other mesh is as that probe found it, ready. A mark that names no mesh, and the view's preparation, still ask all.
   */
  scopedStrictProbes?: boolean;
  /**
   * A game's world view (Play's, the player's): its object pass and geometry passes keep the per-mesh answers of
   * their preparation between frames (`attachLeanPreparation`). Never with `auxiliary`.
   */
  leanPreparation?: boolean;
};
/**
 * Graph renders and camera assignments in progress, per scene. Babylon clears
 * and restores activeCamera inside a graph render, and auxiliary views swap it
 * inside the scene view's frame: none of those writes is an authored change
 * for any graph of the scene.
 */
const graphCameraWrites = new WeakMap<Scene, number>();

/**
 * What a view knows of a mesh, as it last read it (`followDrawable`). One record in one WeakMap, not a table for each
 * fact: WebKit walks every entry of every WeakMap at each of its collections, the small ones between two frames too.
 */
interface FollowedMesh {
  /** The Scene's mesh this graph has marked or been told of. */
  known: boolean;
  /**
   * While no pass draws it (disabled, invisible or without geometry): the count of passing whole probes when this view
   * found it so. A probe passes over it, so one that passed meanwhile leaves its variants unasked: the frame it becomes
   * drawable asks it.
   */
  undrawnSince: number | undefined;
  /** A passing scoped probe named it while it was undrawn: it must be asked when it becomes drawable. */
  passedOver: boolean;
  /** Whether its visibility was below 1. */
  translucent: boolean | undefined;
  /** Its first sub-mesh, and the vertex attribute kinds it drew with. */
  subMesh: SubMesh | undefined;
  vertexKinds: string | undefined;
}
function beginGraphCameraWrite(scene: Scene): void {
  graphCameraWrites.set(scene, (graphCameraWrites.get(scene) ?? 0) + 1);
}
function endGraphCameraWrite(scene: Scene): void {
  const writes = (graphCameraWrites.get(scene) ?? 1) - 1;
  if (writes > 0) graphCameraWrites.set(scene, writes);
  else graphCameraWrites.delete(scene);
}
export type ForwardSceneGraphReadiness = ForwardSceneGraphResult & {
  ready: boolean;
  /** Why the scene cannot draw yet, or at all. */
  reason?: string;
  /** Missing or stale resources need preparation; a temporary shader/scene
   * readiness failure on an already prepared path only needs another probe. */
  preparationRequired?: true;
};
/** Bound on the readiness loop without readiness or compile progress (`DriverCompileWatch`). */
const READINESS_STALL_MS = 10_000;
/** Babylon 9.40 keeps private the render context whose copy effects FrameGraph.isReady checks first. */
type FrameGraphContextInternals = { _renderContext?: { _isReady?: () => boolean } };
const outlineAttachments = new WeakMap<SharedOutlineView, ForwardSceneFrameGraph>();
/** Readiness-relevant collection sizes, compared in place each frame. */
const membershipCounts: readonly ((scene: Scene) => number)[] = [
  (scene) => scene.meshes.length,
  // Not the variants only a selection pass draws with, which asks for them itself.
  (scene) => scene.materials.length - selectionVariantCount(scene),
  (scene) => scene.lights.length,
  // Not the ones only particle systems read: no mesh draws with one.
  (scene) => scene.textures.length - particleOwnTextureCount(scene),
  (scene) => scene.cameras.length,
  (scene) => scene.skeletons.length,
  (scene) => scene.particleSystems.length,
  (scene) => scene.customRenderTargets.length,
  (scene) => scene.layers.length,
  (scene) => scene.effectLayers?.length ?? 0,
  (scene) => scene.proceduralTextures?.length ?? 0,
  // Custom readiness checks register without any observable.
  (scene) => (scene as unknown as { _isReadyChecks?: { length: number }[] })
    ._isReadyChecks?.length ?? 0,
];

/** Where `membershipCounts` counts the Scene's meshes, particle systems and custom readiness checks. */
const MESH_COUNT = 0;
const PARTICLE_SYSTEM_COUNT = 6;
const READINESS_CHECK_COUNT = 11;

const NO_CULLED_MESHES: readonly AbstractMesh[] = [];

/** How many Effects the Engine holds: a probe that asks for a variant no Effect exists for adds one. */
function compiledEffectCount(engine: object): number {
  return Object.keys((engine as { _compiledEffects?: object })._compiledEffects ?? {}).length;
}

/** Scoped-probe disagreements described at most (`rendererWork.scopedReadinessMismatchCauses`). */
const MAX_SCOPED_MISMATCH_CAUSES = 8;
/** Effects named per described disagreement. */
const MAX_NAMED_REQUESTS = 3;

/**
 * An Effect as a disagreement names it: the mesh whose check asked for it and its Material, the shader name, whether
 * it is ready, and the start of its defines.
 */
function describeRequestedEffect(effect: unknown): string {
  const mesh = lastProbedMesh();
  const asker = mesh ? `${mesh.name} [${mesh.material?.name ?? "no material"}] ` : "";
  const { name, defines, isReady } = effect as { name?: unknown; defines?: unknown; isReady?: () => boolean };
  const shader = typeof name === "string" ? name
    : name && typeof name === "object"
      ? String((name as Record<string, unknown>).fragmentElement ?? (name as Record<string, unknown>).fragment ?? (name as Record<string, unknown>).vertex ?? "?")
      : "?";
  const ready = typeof isReady === "function" ? isReady.call(effect) : false;
  return `${asker}${shader} (${ready ? "ready" : "pending"}; ${typeof defines === "string" ? defines.replace(/#define /g, "").replace(/\s+/g, " ").slice(0, 160) : ""})`;
}

/**
 * Whether `effect` is the one the mesh whose check asked for it (`lastProbedMesh`) already draws with in the pass
 * being probed: its only sub-mesh's draw wrapper for that pass holds it (Babylon sets the new Effect after the
 * request). A request that cannot be told apart so (no mesh named, several sub-meshes, an Effect kept on the Material)
 * is not idle.
 */
function drawsAlready(engine: object, effect: unknown): boolean {
  const mesh = lastProbedMesh();
  const subMeshes = mesh ? drawingMesh(mesh).subMeshes : undefined;
  if (subMeshes?.length !== 1) return false;
  const pass = (engine as { currentRenderPassId: number }).currentRenderPassId;
  return subMeshes[0]!._getDrawWrapper(pass)?.effect === effect;
}

/**
 * Runs `run` and counts how many times it asked the Engine for an Effect, one it already holds included, and how many
 * of those asked for the Effect the asking sub-mesh already draws with in that pass (`drawsAlready`: idle, a dirty flag
 * that changed no variant). `named` receives the first of the others as `describeRequestedEffect` gives them.
 */
function countEffectRequests(engine: object, run: () => void, named?: string[]): { requests: number; idle: number } {
  const target = engine as { createEffect(...args: unknown[]): unknown };
  const own = Object.prototype.hasOwnProperty.call(target, "createEffect");
  const create = target.createEffect;
  let count = 0;
  let idle = 0;
  const counting = function (this: unknown, ...args: unknown[]) {
    count += 1;
    const effect = create.apply(this, args);
    if (drawsAlready(engine, effect)) idle += 1;
    else if (named && named.length < MAX_NAMED_REQUESTS) named.push(describeRequestedEffect(effect));
    return effect;
  };
  target.createEffect = counting;
  try {
    run();
  } finally {
    // A hook installed meanwhile wraps this one and stays.
    if (target.createEffect === counting) {
      if (own) target.createEffect = create;
      else delete (target as { createEffect?: unknown }).createEffect;
    }
  }
  return { requests: count, idle };
}
/**
 * Whether `material` is a Text or User Interface Material: its fragment output writes the colour alone, never the
 * geometry targets, so a multi-target geometry pass drawing it leaves active draw buffers without an output (a GL error).
 */
const writesColourOnly = (material: Material | null): boolean => {
  const domain = (material?.metadata as { materialDomain?: unknown } | null | undefined)?.materialDomain;
  return domain === "text" || domain === "ui" ||
    ((material as { subMaterials?: (Material | null)[] } | null)?.subMaterials?.some(writesColourOnly) ?? false);
};
/**
 * What a geometry pass draws of a view's culled meshes: everything but editor and Play helper visuals, and the
 * Scene Layer visuals of a layer's editor view (Text and User Interface Materials), which write no geometry targets.
 */
const isWorldMesh = (mesh: AbstractMesh): boolean => !isEditorHelperMesh(mesh) && !writesColourOnly(mesh.material) && (mesh.isAnInstance || !atmosphereSkyOf(mesh));
/** What a spatial geometry pass seeded from the scene's depth draws of them: the meshes that depth lacks. */
const isWorldMeshSceneDepthLacks = (mesh: AbstractMesh): boolean => isWorldMesh(mesh) && !writesSceneDepth(mesh);
/** With reflections in the plan, those that may reflect now too: only their own draws give their normals and reflectivity. */
const isWorldMeshReflectionsNeed = (mesh: AbstractMesh): boolean => isWorldMesh(mesh) && (mayReflectNow(mesh) || !writesSceneDepth(mesh));
/** What that pass's readiness asks for: those a script may have reflect in any later frame are ready to draw in it. */
const isWorldMeshReflectionsMayNeed = (mesh: AbstractMesh): boolean => isWorldMesh(mesh) && (couldReflect(mesh) || !writesSceneDepth(mesh));
const isShown = (mesh: AbstractMesh): boolean => !isRevealPending(mesh);

/** Native camera frustum calculation reads the currently bound target's aspect. */
/** The cull's output while `worlddebug world` is off. */
const NO_WORLD_MESHES: AbstractMesh[] = [];

/** What `spatial`'s geometry pass draws of the culled meshes. */
const spatialGeometryFilter = (spatial: SpatialEffectsGraph | null | undefined): ((mesh: AbstractMesh) => boolean) =>
  !spatial?.seeded ? isWorldMesh : spatial.reflections ? isWorldMeshReflectionsNeed : isWorldMeshSceneDepthLacks;

/** Fills `list` with the candidates a pass `draws`, for a readiness probe that asks for no variant the pass never draws. */
function probeObjects(list: FrameGraphObjectList, candidates: FrameGraphObjectList, draws: (mesh: AbstractMesh) => boolean): FrameGraphObjectList {
  const meshes = list.meshes!;
  meshes.length = 0;
  for (const mesh of candidates.meshes ?? NO_CULLED_MESHES) if (draws(mesh)) meshes.push(mesh);
  list.particleSystems = candidates.particleSystems;
  return list;
}

class CameraOutputCullTask extends FrameGraphCullObjectsTask {
  /** The output list without hidden meshes when culling is off (its output is then the input list itself). */
  private readonly shown: AbstractMesh[] = [];
  private readonly world: AbstractMesh[] = [];
  /**
   * The output without editor and Play helper visuals (`isEditorHelperMesh`): what the spatial geometry pass draws, so a
   * collider outline or grid neither darkens ambient occlusion, reflects, nor blocks Screen-Space Shadows' march.
   */
  readonly worldObjectList: FrameGraphObjectList = { meshes: this.world, particleSystems: null };
  /** Whether a spatial geometry pass draws `worldObjectList`; without one the cull builds no world list. */
  publishesWorld = false;
  private readonly postProcessed: AbstractMesh[] = [];
  /**
   * The output's world meshes, whatever a spatial geometry pass draws of them: what the geometry pass of Post-Process
   * Materials draws, so Scene Depth and Scene Normal hold the scene and none of the editor's icons, grid or lines.
   */
  readonly postProcessObjectList: FrameGraphObjectList = { meshes: this.postProcessed, particleSystems: null };
  /** Whether that pass draws `postProcessObjectList`; without one the cull builds no such list. */
  publishesPostProcess = false;
  /** The view's spatial effects: their geometry pass's list and `reflectsInView` follow each cull, then `syncIdle`. */
  spatial: SpatialEffectsGraph | null = null;
  /** A world view's occlusion culling, and the colour pass whose first draws keep a mesh in the list. */
  occlusion: { view: ViewOcclusion; colourPass: () => number } | null = null;
  /** A Scene Layer's retained draw list (`layer-draw-list.ts`): a frame drawn from it culls no mesh. */
  drawList: LayerDrawList | null = null;
  /** The view's frustum cull over retained bounds (`retained-frustum-cull.ts`), which runs Babylon's pass where it cannot. */
  retained: RetainedFrustumCull | null = null;

  /** Babylon's frustum pass, run through the view's retained cull when it has one. */
  override record(): void {
    super.record();
    const pass = this.passes[0] as unknown as { _executeFunc?: (context: never) => void; setExecuteFunc(func: (context: never) => void): void };
    const stock = pass?._executeFunc;
    if (this.passes.length !== 1 || typeof stock !== "function")
      throw new Error("Unsupported Babylon cull task layout: one object list pass with an execute function expected.");
    pass.setExecuteFunc((context: never) => {
      if (this.retained) this.retained.execute(this, () => stock(context));
      else stock(context);
    });
  }

  /**
   * The whole cull is the `cull` pass: Babylon's frustum cull, the hidden-mesh and occlusion filters, the world list.
   * The GPU particle systems whose emitter it kept then take the frame's step, before any pass that draws them.
   */
  override _execute(): void {
    const engine = this.camera.getEngine();
    enterDrawPass(engine, "cull");
    try {
      this.cullFrame();
      // Babylon has updated cameras, animations and world matrices by now, and every spatial task follows the cull: the
      // stages' demand is this frame's.
      this.spatial?.syncIdle();
    } finally {
      leaveDrawPass(engine);
    }
    enterDrawPass(engine, "particles");
    try {
      stepGpuParticles(this.camera.getScene(), this.camera, this.outputObjectList.meshes);
    } finally {
      leaveDrawPass(engine);
    }
  }

  private cullFrame(): void {
    const scene = this.camera.getScene();
    // `worlddebug world off`: the view's passes draw no world mesh (clears, effects over nothing, layers and presentation stay).
    if (worldDebugOff(scene, "world")) {
      // Nothing is culled meanwhile: the retained cull stops following the Scene, and reads it in full when it resumes.
      this.retained?.release();
      this.outputObjectList.meshes = NO_WORLD_MESHES;
      this.outputObjectList.particleSystems = null;
      this.world.length = 0;
      this.worldObjectList.particleSystems = null;
      this.postProcessed.length = 0;
      this.postProcessObjectList.particleSystems = null;
      if (this.spatial) this.spatial.reflectsInView = false;
      return;
    }
    // Play: the meshes added since the last cull leave Intermediate's always-drawn mark first (`play-view-culling.ts`).
    settlePlayViewCulling(scene);
    // A Scene Layer's drawable meshes, which its scene objects hold, brought up to date in place as the cull reads them.
    layerDrawableMeshes(scene);
    if (this.drawList?.retainsFrame()) {
      // The objects pass draws the retained lists: its render list is what the batcher draws.
      this.outputObjectList.meshes = this.drawList.outputMeshes;
      this.outputObjectList.particleSystems = this.objectList.particleSystems;
      this.outputObjectList.spriteManagers = this.objectList.spriteManagers;
      return;
    }
    const target = this.camera.outputRenderTarget?.renderTarget;
    if (!target) {
      super._execute();
      this.leaveOutHidden();
      this.occlude();
      this.publishWorld();
      return;
    }
    const engine = this.camera.getEngine();
    // Every preceding graph render pass restores the backbuffer. Bind only for
    // the official cull task, without clearing or invoking RTT render observers.
    try {
      engine.bindFramebuffer(target);
      this.camera.getViewMatrix();
      this.camera.getProjectionMatrix(true);
      super._execute();
    } finally {
      engine.restoreDefaultFramebuffer();
    }
    this.leaveOutHidden();
    this.occlude();
    this.publishWorld();
  }

  /** Leaves out the meshes hidden behind occluders, into the view's own list (the frustum's output stays as it was). */
  private occlude(): void {
    const occlusion = this.occlusion, meshes = this.outputObjectList.meshes;
    if (!occlusion || !meshes) return;
    // The retained cull's list comes with the world boxes it holds of its meshes, so the filter need not ask them.
    const bounds = meshes === this.retained?.output ? this.retained.outputBounds() : undefined;
    this.outputObjectList.meshes = occlusion.view.filter(meshes, this.camera, occlusion.colourPass(), bounds) as AbstractMesh[];
  }

  private publishWorld(): void {
    if (this.publishesPostProcess) rewriteRenderList(this.postProcessed, this.outputObjectList.meshes ?? NO_CULLED_MESHES, isWorldMesh);
    else this.postProcessed.length = 0;
    this.postProcessObjectList.particleSystems = this.publishesPostProcess ? this.outputObjectList.particleSystems : null;
    const world = this.world;
    // Only a spatial geometry pass reads the list: without one it stays empty and keeps no culled mesh alive.
    if (!this.publishesWorld) {
      world.length = 0;
      this.worldObjectList.particleSystems = null;
      return;
    }
    // The geometry pass's renderer observes this list, so a frame's cull must not empty and refill it.
    const spatial = this.spatial;
    rewriteRenderList(world, this.outputObjectList.meshes ?? NO_CULLED_MESHES, spatialGeometryFilter(spatial));
    // The seeded list is the shorter one, and holds every mesh that may reflect.
    if (spatial?.reflections) spatial.reflectsInView = anyReflectsNow(this.camera.getScene(), world);
    this.worldObjectList.particleSystems = this.outputObjectList.particleSystems;
  }

  /**
   * A mesh whose first variant is still compiling (`isRevealPending`) is not drawn in any pass this list feeds (the
   * object passes and their depth pre-passes, geometry and spatial effects, the water split). The probes walk the
   * input list, so they still find it and reveal it on its first ready frame.
   */
  private leaveOutHidden(): void {
    const output = this.outputObjectList.meshes;
    // O(1) while the Scene hides nothing, as in almost every frame.
    if (!output || !hasRevealPending(this.camera.getScene()) || !output.some(isRevealPending)) return;
    if (output === this.objectList.meshes) {
      // The object passes observe the list they drew last frame, which this one is while a reveal lasts.
      this.outputObjectList.meshes = rewriteRenderList(this.shown, output, isShown);
      return;
    }
    // The retained cull's list keeps the boxes of the meshes it keeps beside them.
    if (output === this.retained?.output) {
      this.retained.keepOutput(isShown);
      return;
    }
    let kept = 0;
    for (const mesh of output) if (!isRevealPending(mesh)) output[kept++] = mesh;
    output.length = kept;
  }
}

/**
 * Gives `scene` the camera list it had before Babylon's render or readiness check took it. Babylon observes a list afresh
 * at each write, the same one too, by wrapping its methods; so an empty list, which Babylon reads as it reads none and
 * every Scene starts with, stays away: a Scene Layer would otherwise wrap and unwrap one in every frame.
 */
function restoreCameras(scene: Scene, cameras: Scene["activeCameras"]): void {
  const kept = cameras?.length ? cameras : null;
  if (scene.activeCameras !== kept) scene.activeCameras = kept;
}

/**
 * The scene renderer: a Forward FrameGraph drawing to the backbuffer or an
 * explicit 2D color target (with or without depth). The caller retains its existing frame
 * scheduler and calls render instead of Scene.render, exactly once per frame.
 * prepare only builds/probes effects; it never presents or consumes a frame.
 * A scene the graph cannot draw fails preparation; there is no native fallback.
 */
export class ForwardSceneFrameGraph {
  private measureWork = false;
  private readonly work = { graphBuilds: 0, shadowAdmissions: 0, shadowAdmissionMs: 0, readinessProbeMs: 0 };
  /** Effects this graph's readiness probes requested and that were not ready when their probe ended. */
  readonly requestedEffects = new Set<Effect>();

  /**
   * Why the strict probes ran, counted while measuring (`measureWork`): each probe counts once for every reason marked
   * since the last passing probe; one with none, run only because a variant swap was pending, counts a swap recheck.
   */
  private readonly probeReasons: Partial<Record<SceneReadinessDirtyReason, number>> = {};
  private readonly markedReasons = new Set<SceneReadinessDirtyReason>();
  /** `recheckVariantSwaps` re-armed the probe since the last passing one. */
  private swapRecheckMarked = false;
  private swapRechecks = 0;
  private failedProbes = 0;
  /** Strict probes that asked only the meshes marked since the last passing probe (`probeScope`). */
  private scopedProbes = 0;
  /** Scoped probes a whole probe disagreed with, counted while verifying (`verifyScopedReadinessProbes`). */
  private scopedMismatches = 0;
  /** Requests the verifying whole probes made for the Effect a sub-mesh already draws with in that pass (`wholeProbeAgrees`). */
  private scopedIdleRequests = 0;
  /** Why the first of them disagreed (`wholeProbeAgrees`); at most `MAX_SCOPED_MISMATCH_CAUSES`. */
  private readonly scopedMismatchCauses: string[] = [];
  /** What the strict probe running names as unready (`collectReadinessBlockers`), while measuring. */
  private readonly probeBlockers: string[] = [];
  /** What the last strict probe that failed named; kept until the next one fails. */
  private failedBlockers: string[] = [];

  diagnostics() {
    this.measureWork = true;
    const shadowJournal = findSceneShadowController(this.scene)?.journalDiagnostics();
    const mirrors = mirrorDiagnostics(this.scene);
    const captureLists = captureActorListDiagnostics(this.scene);
    const leanPreparation = leanPreparationDiagnostics(this.scene);
    const lightClusters = lightClusterDiagnostics(this.scene);
    const emissiveLight = emissiveLightStats(this.scene);
    return {
      ...(captureLists ? { captureActorLists: { ...captureLists } } : {}),
      ...(shadowJournal ? { shadowJournal } : {}),
      ...(mirrors ? { mirrorPolls: { skipped: mirrors.skippedPolls, mismatches: mirrors.pollMismatches } } : {}),
      ...(mirrors ? { mirrorCrop: { checks: mirrors.cropChecks, misses: mirrors.cropMisses } } : {}),
      ...(mirrors ? { mirrorCulls: { checks: mirrors.cullChecks, mismatches: mirrors.cullMismatches, culls: mirrors.culls, walks: mirrors.candidateWalks, draws: mirrors.draws } } : {}),
      ...(lightClusters ? { lightClusters } : {}),
      ...(emissiveLight ? { emissiveLight } : {}),
      ...(this.outlineView ? { outlineCull: this.outlineView.cullDiagnostics() } : {}),
      ...(leanPreparation ? { leanPreparation } : {}),
      ...(this.frustumCull ? { frustumCull: { ...this.frustumCull.work } } : {}),
      ...this.work, strictReadinessChecks: this.strictReadinessChecks, outlineReadinessChecks: this.outlineChecks,
      readinessProbeReasons: { ...this.probeReasons }, readinessSwapRechecks: this.swapRechecks,
      failedReadinessProbes: this.failedProbes, scopedReadinessProbes: this.scopedProbes,
      scopedReadinessMismatches: this.scopedMismatches, scopedReadinessIdleRequests: this.scopedIdleRequests,
      scopedReadinessMismatchCauses: [...this.scopedMismatchCauses],
      readinessBlockers: [...this.failedBlockers],
    };
  }
  private graph: FrameGraph | undefined;
  private readonly retainedGraphs = new Map<FrameGraph, { count: number; release?: () => void }>();
  /** Retains on prepared graphs that preparations replaced, held until one of their replacements prepares (`prepareGraph`). */
  private readonly replacedGraphs: Array<() => void> = [];
  /**
   * The last Display Color program a released graph drew the outline stroke with, and the last it drew without one,
   * under one effects key, one reference each. The stroke is a define of that pass, so a view whose
   * outlines come and go (an editor selection) switches between two programs; kept, each links once instead of at every
   * toggle once the graph that drew it is gone. Dropped when the effects key changes, with the view and, as the Engine's
   * other kept Effects are (`effect-bridge.ts`), with a lost context: a WebGL2 restore relinks every Effect left in the
   * Engine's cache, and the rebuilt graph links again only what it draws.
   */
  private displayColorPrograms: { key: string; effects: Map<boolean, Effect>; lost: Observer<AbstractEngine> } | undefined;
  private postProcessOwner: ScenePostProcessOwner | undefined;
  private postProcessGraph: ScenePostProcessGraph | undefined;
  private effectsGraph: SceneEffectsGraph | undefined;
  private outlineView: SharedOutlineView | undefined;
  private preparedOutlineView: SharedOutlineView | undefined;
  private outlineTask: FrameGraphSharedOutlineTask | undefined;
  private observedOutlineRevision = -1;
  private outputCopy: FrameGraphTask | undefined;
  private postProcessRevision = 0;
  private preparedPostProcessRevision = -1;
  private preparedEffectsKey: string | undefined;
  /** Water quality the graph's water-owned passes were planned for. */
  private preparedWaterRevision = -1;
  /** waterSceneCopyDemand when the graph was planned; -1 before any plan. */
  private preparedWaterDemand = -1;
  private water: WaterSceneCopyGraph | undefined;
  /** sceneHasDecals when the graph was planned. */
  private preparedDecalDemand = false;
  /** sceneHasDepthMaterials when the graph was planned. */
  private preparedDepthDemand = false;
  /** The Materials that read the scene's depth, drawn by whichever split the view has. */
  private late: LateSurfaces | undefined;
  private decalSplit: DecalSplitGraph | undefined;
  private decalTask: FrameGraphDecalTask | undefined;
  /** Copy-sampling water draws only in the water split's pass: the camera and main object pass probes skip it. */
  private readonly skipLateOnly = (mesh: AbstractMesh): boolean => this.water?.drawsInCopyPass(mesh) === true || this.late?.drawsWhole(mesh) === true;
  private retirement: Promise<void> | undefined;
  private released: Promise<void> | undefined;
  private readonly postProcessRetirement = new PostProcessRetirement();
  private cleanupFailure: unknown;
  private objects: ManagedShadowObjectRendererTask | undefined;
  private shadows: ManagedShadowsTask | undefined;
  private cull: CameraOutputCullTask | undefined;
  /** A world view's occlusion culling; kept across graph rebuilds. */
  private readonly occlusion: ViewOcclusion | undefined;
  /** The frustum cull over retained bounds of a view culling a list of the Scene's own; kept across graph rebuilds. */
  private readonly frustumCull: RetainedFrustumCull | undefined;
  private readonly seedsFromSceneDepth: boolean;
  /** `ForwardSceneFrameGraphOptions.scopedStrictProbes`. */
  private readonly scopedStrictProbes: boolean;
  /** `ForwardSceneFrameGraphOptions.leanPreparation`. */
  private readonly leanPreparation: boolean;
  /** The candidates a seeded spatial geometry pass's readiness probe asks (`seededGeometryObjects`). */
  private readonly seededProbeList: FrameGraphObjectList = { meshes: [], particleSystems: null };
  private readonly postProcessProbeList: FrameGraphObjectList = { meshes: [], particleSystems: null };
  private clear: FrameGraphClearTextureTask | undefined;
  /** The clear colour of a Scene Linear view, decoded each frame; undefined for a display-space one. */
  private linearClearColor: Color4 | undefined;
  /** What the graph being built leaves out for lack of room, and what the last built one did. */
  private plannedShortfalls: readonly RenderTargetShortfall[] = [];
  private shortfalls: readonly RenderTargetShortfall[] = [];
  private preparedWidth = 0;
  private preparedHeight = 0;
  /** The output scale (`sceneOutputScale`) the graph was built for. */
  private preparedScale = 1;
  /**
   * Pixel Art as the prepared graph draws it: the grid its output takes, and how far the picture reaches past the
   * output, for the camera's projection to cover while the world's passes draw (null where it does not).
   */
  private pixelArt: { grid: PixelArtGrid; overscan: ProjectionOverscan | null; gameOutlines: boolean } | undefined;
  /**
   * An editor view's selection outline while its world draws as Pixel Art: masks at the output's size, composed onto the
   * enlarged picture, so the selection stays as sharp as the gizmos. The picture's own lines are `outlineTask`'s.
   */
  private selectionOutlineTask: FrameGraphSharedOutlineTask | undefined;
  private outputColor: InternalTexture | null = null;
  private outputDepth: InternalTexture | null = null;
  private pending: Promise<ForwardSceneGraphResult> | undefined;
  private disposed = false;
  private failure: string | undefined;
  private failedOutput: ReturnType<ForwardSceneFrameGraph["output"]> & { camera: Camera } | undefined;
  private renderingCamera: Camera | undefined;
  private readonly auxiliary: ForwardSceneFrameGraphOptions["auxiliary"];
  /** An auxiliary view's own scene targets, charged to the shared ledger. */
  private ownScene: {
    color: FrameGraphTextureHandle; depth: FrameGraphTextureHandle; lease: ManagedRenderLease; committed: boolean; samples: number;
    colorType: number;
  } | undefined;
  private readinessDirtyFlag = true;
  /**
   * What the marks since the last passing probe can have touched: any mesh (`unscopedMark`, also before the first
   * probe), or only `scopedMeshes`, each with the source that draws it.
   */
  private unscopedMark = true;
  private readonly scopedMeshes = new Set<AbstractMesh>();
  /** What this view knows of each mesh it has met. One record a mesh: see `FollowedMesh`. */
  private readonly followed = new WeakMap<AbstractMesh, FollowedMesh>();
  /** Undrawn meshes whose writes the render change journal does not hear (`journalFollows`): polled each frame. */
  private readonly polledUndrawn = new Set<AbstractMesh>();
  private wholeProbesPassed = 0;
  /** The last passing probe was limited to `scopedMeshes` (`isReady`); any other passing probe counts as whole. */
  private scopedProbePassed = false;
  /** The enabled, visibility and geometry writes of the Scene's meshes (`followDrawable`). */
  private readonly drawableChanges: RenderChangeReader;
  private readonly visitDrawableChange = (node: unknown): void => {
    // Only the Scene's meshes: a draw batch's slot mesh, refilled as its batch changes, is in no probe's list.
    if (node instanceof AbstractMesh && this.followed.get(node)?.known) this.followDrawable(node);
  };
  /**
   * The meshes an auxiliary view heard change since it last drew, to follow when it next does. Its Scene draws on while
   * it does not (a capture nothing shows, a manual one after its image), so it reads the journal every Scene frame: left
   * unread, every other change of the Scene (each moving mesh, each frame) would wait for it, up to the journal's
   * limit, past which it would ask every variant of the Scene again to draw once more.
   */
  private readonly heardDrawable = new Set<AbstractMesh>();
  /** It fell behind before it heard: every mesh is followed again. */
  private lostDrawable = false;
  private readonly hearDrawableChange = (node: unknown): void => {
    if (node instanceof AbstractMesh && !node.isDisposed()) this.heardDrawable.add(node);
  };
  /**
   * The last passing probe tolerated a mesh drawing its previous Effect while its new variant compiles. Steady frames
   * probe again each frame until every swap is drawn (`recheckVariantSwaps`); a probe that tolerates none re-probes.
   */
  private variantSwaps = false;
  /** Whether the latest scene or graph probe found a swap, and whether it tolerated swaps (read inside its scope). */
  private probeSwapped = false;
  /**
   * The meshes the latest probe found swapping, and whether they are all it found. The next steady frame's probe then
   * asks them with what was marked since, not every mesh: a spawn is hidden, probed and revealed in one round, and a
   * game that spawns every frame would otherwise ask its whole Scene every frame.
   */
  private readonly swappingMeshes = new Set<AbstractMesh>();
  private swapsNamed = false;
  /** The last passing probe's swaps are all in `scopedMeshes`. */
  private swapsScoped = false;
  private probeTolerated = false;
  /** The readiness revision and Engine frame of the last passing probe that tolerated a swap. */
  private swapProbe: { revision: number; frame: number } | undefined;
  /** Only outline membership or style changed; the prepared graph's other tasks stay admitted. */
  private outlineDirtyFlag = false;
  /** The view's instance-source revision as of the last full graph probe. */
  private probedOutlineSources = 0;
  private outlineChecks = 0;
  private readinessRevision = 0;
  /** The readiness revision as the current `render`'s graph finished drawing (`endDraw`); undefined until it has. */
  private drawnRevision: number | undefined;
  private readonly membership: number[] = [];
  private membershipRecorded = false;
  /** Meshes the membership count found, and marked, before Babylon announced them. */
  private readonly foundBeforeAnnounced = new WeakSet<AbstractMesh>();
  /** Mesh removals Babylon announced since the last membership count (it announces a removal at once). */
  private removedMeshes = 0;
  /** The Scene's particle systems this graph has seen. */
  private readonly knownParticleSystems = new WeakSet<object>();
  private strictChecks = 0;
  // One-shot record of readiness()'s admission for an immediately following
  // render. Any invalidation bumps the revision; a strict probe bumps checks.
  private admittedCamera: Camera | undefined;
  private admittedRevision = -1;
  private admittedChecks = -1;
  // render()'s per-frame scratch; probeReadiness keeps its own snapshot.
  private readonly shadowLights: Light[] = [];
  private readonly shadowFlags: boolean[] = [];
  /** Readiness probe scratch; taken while a probe runs so a nested one never shares it. */
  private probeLights: Light[] | undefined = [];
  private probeFlags: boolean[] | undefined = [];
  private readonly sceneObjects: FrameGraphObjectList = { meshes: null, particleSystems: null };
  private readonly currentOutput = emptyOutput();
  private graphRender: Scene["customRenderFunction"];
  // Scene.render already updates the selected camera. The pinned graph
  // function would update every scene camera a second time if passed true.
  // The before-render stage (camera updates, then every onBeforeRenderObservable observer) is the `observers` pass; it
  // ends where Babylon starts its render targets (`beforeRenderTargets`).
  private readonly pinnedGraphRender = (_update: boolean, ignoreAnimations: boolean) => {
    enterDrawPass(this.scene.getEngine(), "observers");
    this.observersOpen = true;
    try {
      this.graphRender!.call(this.scene, false, ignoreAnimations);
    } finally {
      this.closeObservers();
    }
    this.endDraw();
  };
  private observersOpen = false;
  private readonly readinessDetach: (() => void)[] = [];
  private readonly meshMaterialObservers = new Map<AbstractMesh, Observer<AbstractMesh>>();
  private readonly lightEnabledObservers = new Map<Light, Observer<boolean>>();
  private readonly beforeRender: Observer<Scene> | null;
  private readonly beforeRenderTargets: Observer<Scene> | null;
  private readonly onDispose: Observer<Scene>;
  private readonly scene: Scene;

  constructor(scene: Scene, options: ForwardSceneFrameGraphOptions = {}) {
    this.scene = scene;
    this.auxiliary = options.auxiliary;
    this.occlusion = options.occlusion && !options.auxiliary ? new ViewOcclusion() : undefined;
    this.frustumCull = options.auxiliary ? undefined : new RetainedFrustumCull(scene);
    this.seedsFromSceneDepth = options.seedsFromSceneDepth === true && !options.auxiliary;
    this.scopedStrictProbes = options.scopedStrictProbes === true && !options.auxiliary;
    this.leanPreparation = options.leanPreparation === true && !options.auxiliary;
    // A batch drawn again with the instance data its buffers already hold this frame uploads nothing.
    installInstanceUploads(scene);
    // Strict readiness probes rebuild every light/material variant. Cache the
    // result and re-probe only after scene or rendering-definition changes.
    const mark = (reason: SceneReadinessDirtyReason) => () => this.markReadinessDirty(reason);
    const watch = <T>(observable: Observable<T>, notify: (event: T) => void) => {
      const observer = observable.add(notify);
      this.readinessDetach.push(() => observable.remove(observer));
    };
    this.drawableChanges = openRenderChangeReader(scene, RenderChange.Enabled | RenderChange.Visibility | RenderChange.Geometry);
    watch(scene.onNewMeshAddedObservable, (mesh) => {
      // Babylon announces an added mesh on a later task: one that left the Scene before then (a visual replaced or
      // despawned in the frame it was made) was removed already, and following it would keep it for the session.
      if (mesh.isDisposed() || scene.meshes.indexOf(mesh) < 0) {
        this.foundBeforeAnnounced.delete(mesh);
        return;
      }
      this.watchMesh(mesh);
      this.followDrawable(mesh);
      // Babylon announces an added mesh on a later task: a frame drawn before then found it by the Scene's mesh count
      // and marked it, and its probe has run.
      if (this.foundBeforeAnnounced.delete(mesh)) return;
      this.follow(mesh).known = true;
      if (!this.waitsUndrawn(mesh)) this.markReadinessDirty("meshAdded", [mesh]);
    });
    watch(scene.onMeshRemovedObservable, (mesh) => {
      this.unwatchMesh(mesh);
      const followed = this.followed.get(mesh);
      if (followed) {
        followed.undrawnSince = undefined;
        followed.known = false;
      }
      this.polledUndrawn.delete(mesh);
      this.heardDrawable.delete(mesh);
      this.foundBeforeAnnounced.delete(mesh);
      this.removedMeshes += 1;
      // A mesh that leaves needs nothing compiled. An instance's source can: its batch may draw with another variant
      // once the instance is gone (its last one, so it draws without instancing again; a pool group's warm-up stand-in).
      if (mesh.isAnInstance) this.markReadinessDirty("meshRemoved", [(mesh as InstancedMesh).sourceMesh]);
    });
    if (this.auxiliary) watch(scene.onBeforeRenderObservable, () => this.hearDrawable());
    // No mesh draws with a selection pass's own variant outside that pass (`selection-variants.ts`).
    watch(scene.onNewMaterialAddedObservable, (material) => {
      if (!isSelectionVariant(material)) this.markReadinessDirty("materialAdded");
    });
    watch(scene.onMaterialRemovedObservable, (material) => {
      if (!isSelectionVariant(material)) this.markReadinessDirty("materialRemoved");
    });
    watch(scene.onNewLightAddedObservable, (light) => { this.watchLight(light); this.markReadinessDirty("lightAdded"); });
    watch(scene.onLightRemovedObservable, (light) => { this.unwatchLight(light); this.markReadinessDirty("lightRemoved"); });
    // No mesh draws with a particle system's own textures (`particle-own-textures.ts`).
    watch(scene.onNewTextureAddedObservable, (texture) => {
      if (!isParticleOwnTexture(texture)) this.markReadinessDirty("textureAdded");
    });
    watch(scene.onTextureRemovedObservable, (texture) => {
      if (!isParticleOwnTexture(texture)) this.markReadinessDirty("textureRemoved");
    });
    watch(scene.onNewCameraAddedObservable, mark("cameraAdded"));
    watch(scene.onCameraRemovedObservable, mark("cameraRemoved"));
    // Babylon clears and restores activeCamera inside its own graph render;
    // the coordinator also pins it per frame. Only authored changes count.
    watch(scene.onActiveCameraChanged, () => {
      if (!graphCameraWrites.has(scene) && !renderTargetCaptureDrawing.has(scene)) this.markReadinessDirty("activeCamera");
    });
    watch(scene.onNewSkeletonAddedObservable, mark("skeletonAdded"));
    watch(scene.onSkeletonRemovedObservable, mark("skeletonRemoved"));
    for (const mesh of scene.meshes) {
      this.watchMesh(mesh);
      this.follow(mesh).known = true;
      this.followDrawable(mesh);
    }
    for (const system of scene.particleSystems) this.knownParticleSystems.add(system);
    for (const light of scene.lights) this.watchLight(light);
    // Babylon 9.40 clears activeCamera at the start of its graph render method.
    // Restore it before existing lighting/floating-origin/lifecycle observers.
    // An auxiliary view never runs Scene.render.
    this.beforeRender = this.auxiliary ? null : scene.onBeforeRenderObservable.add(
      () => {
        if (this.renderingCamera) scene.activeCamera = this.renderingCamera;
      },
      -1,
      true,
    );
    // Right after the last before-render observer and before Babylon animates particles: ends the `observers` pass and
    // brackets the particle systems it finds (an observer may have spawned them).
    this.beforeRenderTargets = this.auxiliary ? null : scene.onBeforeRenderTargetsRenderObservable.add(() => {
      this.closeObservers();
      timeParticleAnimation(scene);
    }, -1, true);
    this.onDispose = scene.onDisposeObservable.add(() => this.dispose());
  }

  private closeObservers(): void {
    if (!this.observersOpen) return;
    this.observersOpen = false;
    leaveDrawPass(this.scene.getEngine());
  }

  attachPostProcess(options: AttachPostProcessStackOptions, invalidate: () => void): AttachedPostProcessStack {
    if (this.disposed || options.scene !== this.scene) throw new Error("Post-process owner is not a live matching Scene.");
    this.releasePostProcessOwner();
    const owner = new ScenePostProcessOwner(options);
    this.postProcessOwner = owner;
    this.postProcessRevision += 1;
    this.failure = undefined;
    invalidate();
    if (!this.pending) this.releaseGraph();
    const current = () => !this.disposed && this.postProcessOwner === owner;
    return {
      whenDisposed: () => owner.whenDisposed(),
      whenReleased: () => owner.whenReleased(),
      setParameter: (id, name, value) => current() && owner.setParameter(id, name, value),
      getParameter: (id, name) => current() ? owner.getParameter(id, name) : null,
      resetParameter: (id, name) => current() && owner.resetParameter(id, name),
      refreshMaterials: () => !current() || owner.refreshMaterials(),
      dispose: () => {
        if (!current()) return;
        this.releasePostProcessOwner();
        this.postProcessOwner = undefined;
        this.postProcessRevision += 1;
        this.failure = undefined;
        invalidate();
        if (!this.pending) this.releaseGraph();
      },
    };
  }

  /** A view contributes explicitly; the graph borrows its CPU membership.
   * Attaching does not enable outlines or allocate any outline GPU resources. */
  attachSharedOutline(view: SharedOutlineView, invalidate: () => void): () => void {
    if (this.disposed) throw new Error("Shared outline coordinator is disposed.");
    if (view.isDisposed) throw new Error("Shared outline view is disposed.");
    if (view.scene !== this.scene) throw new Error("Shared outline view belongs to another Scene.");
    if (this.outlineView) throw new Error("This rendering view already has a shared outline owner.");
    if (outlineAttachments.has(view)) throw new Error("Shared outline view is already attached to another coordinator.");
    outlineAttachments.set(view, this);
    this.outlineView = view;
    this.observedOutlineRevision = -1;
    this.probedOutlineSources = view.sourceRevision;
    if (view.planned) {
      invalidate();
      if (!this.pending) this.releaseGraph();
    }
    return () => {
      if (this.outlineView !== view) return;
      const wasActive = view.planned || this.preparedOutlineView === view;
      outlineAttachments.delete(view);
      this.outlineView = undefined;
      this.observedOutlineRevision = -1;
      if (wasActive && !this.disposed) {
        invalidate();
        if (!this.pending) this.releaseGraph();
      }
    };
  }

  /** The last frame's occlusion culling; null for a view that does not cull by occlusion. */
  occlusionDiagnostics(): Readonly<ViewOcclusionDiagnostics> | null {
    return this.occlusion?.diagnostics ?? null;
  }

  /** The meshes occlusion left out of the last frame; empty for a view that does not cull by occlusion. */
  occludedMeshes(): ReadonlySet<AbstractMesh> {
    return this.occlusion?.culled ?? NO_MESHES;
  }

  postProcessPassCount(): number {
    if (this.disposed) return 0;
    const stackPasses = this.postProcessGraph
      ? this.postProcessGraph.postProcessTasks.filter((task) => task.isActive).length
      : 0;
    const graphEffects =
      this.effectsGraph?.tasks.filter((task) => task !== this.outlineTask && !task.disabled).length ?? 0;
    // The outlines' own composition is a pass of its own, disabled while nothing is outlined; a Display Color pass that
    // composites the stroke is counted already.
    return stackPasses + graphEffects + (this.outlineTask?.view.active && !this.outlineTask.externalCompose ? 1 : 0);
  }

  /**
   * Counts each task's draws to its pass (`RenderDiagnostics.drawPasses`): the shadow maps, the geometry pass and Screen
   * Shadows, the outline, the post-process stages (and their output copy), the object passes, the water scene copy's
   * own tasks; clears and a chainless output copy are `other`. `Forward cull` brackets itself (`cull`, with the occlusion
   * filter that runs after Babylon's cull, which a task observer would end before) and its task observer is `cull` too,
   * so Babylon's frustum test inside it is not `other`; the readiness work around the
   * draw, the before-render stage and particle animation are bracketed outside the graph (`readiness`, `observers`,
   * `particles`).
   */
  private observeDrawPasses(): void {
    const engine = this.scene.getEngine();
    const spatial = this.effectsGraph?.spatial;
    const geometry = new Set<FrameGraphTask>([
      ...this.postProcessGraph?.geometryTasks ?? [],
      ...spatial?.geometry ? [spatial.geometry, ...spatial.geometryProbe ? [spatial.geometryProbe] : [], ...spatial.screenShadows ? [spatial.screenShadows.task] : []] : [],
    ]);
    const post = new Set<FrameGraphTask>([...this.postProcessGraph?.postProcessTasks ?? [], ...this.effectsGraph?.tasks ?? []]);
    if (this.outputCopy && (this.postProcessGraph || this.effectsGraph)) post.add(this.outputCopy);
    const water = new Set<FrameGraphTask>(this.water ? [this.water.split, ...this.water.afterObjects] : []);
    const pass = (task: FrameGraphTask): DrawPass => {
      if (task === this.cull) return "cull";
      if (task === this.shadows) return "shadows";
      if (task === this.outlineTask || task === this.selectionOutlineTask) return "outlines";
      if (geometry.has(task)) return "geometry";
      if (post.has(task)) return "post";
      if (task instanceof FrameGraphObjectRendererTask) return "objects";
      return water.has(task) ? "water" : "other";
    };
    // The frame's tail starts where the view's output is first written at its full size: the FSR upscale (its sharpening
    // writes the output), else the task that writes the output (the chain's stage that draws into it, which the outline
    // composition may follow, or the output copy).
    const effectTasks = this.effectsGraph?.tasks ?? [];
    const tail = effectTasks.find((task) => task instanceof FrameGraphFsr1UpscaleTask)
      ?? this.outputCopy
      ?? this.effectsGraph?.outputWriter;
    for (const task of this.graph!.tasks) observeTaskDrawPass(task, engine, pass(task), task === tail);
  }

  /** Prepared graph task names in record order, for diagnostics and tests. */
  taskNames(): string[] {
    return this.graph?.tasks.map((task) => task.name) ?? [];
  }

  /** The outlines' render passes and the copies of the scene's depth they draw. */
  sharedOutlineDiagnostics(): { drawingPassCount: number; depthCopies: number } {
    return {
      drawingPassCount: (this.outlineTask?.drawingPassCount ?? 0) + (this.selectionOutlineTask?.drawingPassCount ?? 0),
      depthCopies: (this.outlineTask?.depthCopies ?? 0) + (this.selectionOutlineTask?.depthCopies ?? 0),
    };
  }

  /** The prepared graph's water scene copy plan and per-frame work; null when no copy is planned. */
  waterSceneCopyDiagnostics(): ReturnType<WaterSceneCopyGraph["diagnostics"]> | null {
    return this.water?.diagnostics() ?? null;
  }

  /** How this view's Materials read the scene's depth; null when it draws none late. */
  lateSurfacesDiagnostics(): ReturnType<LateSurfaces["diagnostics"]> | null {
    return this.late?.diagnostics() ?? null;
  }

  /**
   * Hold the current valid graph's tasks while the view prepares a replacement; a replaced graph's render targets are
   * freed when it is replaced (`releaseGraphResources`). Superseded candidates are not retained.
   */
  retainResources(): () => void {
    const graph = this.graph;
    if (!graph || this.disposed) return () => {};
    const retained: { count: number; release?: () => void } = this.retainedGraphs.get(graph) ?? { count: 0 };
    this.retainedGraphs.set(graph, retained);
    retained.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this.retainedGraphs.get(graph) !== retained) return;
      if (--retained.count === 0) {
        this.retainedGraphs.delete(graph);
        retained.release?.();
      }
    };
  }

  /**
   * Frees the prepared graph's tasks and render targets while nothing draws the view (an editor view under Play); the
   * next readiness asks for preparation again. A preparation in flight keeps them.
   */
  releaseResources(): void {
    if (this.disposed || this.pending) return;
    // A view paused between a superseded replacement and the next (mid splitter drag) holds no replaced graph either.
    this.releaseReplacedGraphs();
    this.releaseGraph();
  }

  /** Settle CPU ownership before a host releases a borrowed output target. */
  retire(): Promise<void> {
    if (this.retirement) return this.retirement;
    try { this.dispose(); }
    catch (error) { this.retirement = Promise.reject(error); return this.retirement; }
    this.retirement = (async () => {
      // Cancellation rejects preparation; its cleanup still runs before this continuation.
      try { await this.pending; } catch { /* preparation failure is not cleanup failure */ }
      if (this.cleanupFailure) throw this.cleanupFailure;
      this.releaseGraph();
      await this.postProcessRetirement.whenDisposed();
    })();
    return this.retirement;
  }

  /** Confirm actual CPU/native release even after a bounded cleanup timeout. */
  whenReleased(): Promise<void> {
    if (this.released) return this.released;
    try { this.dispose(); }
    catch (error) { this.released = Promise.reject(error); return this.released; }
    this.released = (async () => {
      try { await this.pending; } catch { /* cancellation still finishes owned cleanup */ }
      if (this.cleanupFailure) throw this.cleanupFailure;
      this.releaseGraph();
      await this.postProcessRetirement.whenReleased();
      if (this.cleanupFailure) throw this.cleanupFailure;
    })();
    return this.released;
  }

  invalidate(): void {
    this.failure = undefined;
    this.failedOutput = undefined;
    this.markReadinessDirty("invalidate");
  }

  /** Releases the graph, and the next preparation builds it again, with nothing changed (`SceneRenderCoordinator.rebuildGraph`). */
  rebuildGraph(): void {
    this.postProcessRevision += 1;
    if (!this.pending) this.releaseGraph();
  }

  /** Steady-state frames skip the strict probe until a change marks it dirty. */
  get readinessDirty(): boolean {
    // Deferred entity observables may not have fired yet; membership diffs are
    // the synchronous backstop for mesh/material/light/texture changes.
    this.syncMembership();
    return this.readinessDirtyFlag || this.outlineDirtyFlag;
  }

  /**
   * A steady frame re-probes while swaps are pending, so each Material draws its new variant on the first frame it is
   * ready (a frozen one would keep its previous Effect). Inputs did not change, so admission stays.
   */
  recheckVariantSwaps(): void {
    if (!this.variantSwaps) return;
    this.readinessDirtyFlag = true;
    if (this.measureWork) this.swapRecheckMarked = true;
  }

  /**
   * A probe that tolerates no swap cannot trust a pass that tolerated one. When a steady frame's probe found a swap
   * pending this frame or the last, with no input changed since, the answer is "not ready" without walking every
   * mesh again (Play asks once more at each frame's end); otherwise it probes again.
   */
  private swapsStillPending(): boolean {
    if (!this.variantSwaps || variantSwapsTolerated()) return false;
    const probe = this.swapProbe;
    if (probe && probe.revision === this.readinessRevision && this.scene.getEngine().frameId - probe.frame <= 1) return true;
    this.readinessDirtyFlag = true;
    return false;
  }

  /**
   * `reason` is for diagnostics only, recorded only while measuring (`diagnostics`). `scope` names the only meshes
   * whose variants the change can have touched; without one, any mesh's.
   */
  markReadinessDirty(reason: SceneReadinessDirtyReason = "other", scope?: SceneReadinessScope): void {
    if (this.measureWork) this.markedReasons.add(reason);
    if (!scope) this.unscopedMark = true;
    else for (const mesh of scope) {
      this.scopedMeshes.add(mesh);
      // An instance draws in its source's batch, whose variant its arrival or departure changes.
      this.scopedMeshes.add(drawingMesh(mesh));
    }
    this.readinessDirtyFlag = true;
    this.readinessRevision += 1;
    // Owners outside the graph follow the Scene's count (`sceneReadinessRevision`): what the Scene's own view hears, of
    // changes a mesh draws with. An auxiliary view hears the same Scene and marks for its own preparations besides.
    if (!this.auxiliary && (!scope || scope.length > 0)) noteSceneReadinessChange(this.scene, scope);
    // A changed input can change the variants of meshes already probed ahead: their passes probe them ahead again.
    for (const task of this.graph?.tasks ?? [])
      if (task instanceof ManagedShadowObjectRendererTask || task instanceof LogicalGeometryTask || task instanceof FrameGraphSharedOutlineTask)
        task.forgetCompilesAhead();
  }

  private markOutlineDirty(): void {
    this.outlineDirtyFlag = true;
    // A frame whose callbacks changed the outline is still held, as for any invalidation.
    this.readinessRevision += 1;
  }

  /** A graph-level probe passed: it covers the outline task along with every other task. */
  private markGraphProbed(): void {
    // What the probe passed over stays unasked until it becomes drawable: a scoped probe the undrawn meshes it named,
    // any other every undrawn mesh.
    if (!this.scopedProbePassed) this.wholeProbesPassed += 1;
    else for (const mesh of this.scopedMeshes) {
      const followed = this.followed.get(mesh);
      if (followed && followed.undrawnSince !== undefined) followed.passedOver = true;
    }
    this.scopedProbePassed = false;
    this.readinessDirtyFlag = false;
    this.unscopedMark = false;
    this.scopedMeshes.clear();
    this.swapsScoped = this.probeSwapped && this.swapsNamed;
    if (this.swapsScoped) for (const mesh of this.swappingMeshes) {
      if (mesh.isDisposed()) continue;
      this.scopedMeshes.add(mesh);
      this.scopedMeshes.add(drawingMesh(mesh));
    }
    this.swappingMeshes.clear();
    this.markedReasons.clear();
    this.swapRecheckMarked = false;
    this.variantSwaps = this.probeSwapped;
    // A preparation marks its probe after the probe's tolerance scope closed.
    this.swapProbe = this.probeSwapped && this.probeTolerated
      ? { revision: this.readinessRevision, frame: this.scene.getEngine().frameId }
      : undefined;
    this.outlineDirtyFlag = false;
    this.probedOutlineSources = this.outlineView?.sourceRevision ?? 0;
  }

  /** Clear a latched failure so a corrected outline contribution can retry; stales no readiness. */
  clearFailure(): void {
    this.failure = undefined;
    this.failedOutput = undefined;
  }

  /** Strict scene/graph probe invocations; steady-state frames add none. */
  get strictReadinessChecks(): number {
    return this.strictChecks;
  }

  /**
   * Babylon defers its entity add/remove observables to a later task. Compare
   * the readiness-relevant collection sizes each frame so a membership change
   * still invalidates the cache before the very next render.
   */
  private syncMembership(afterDraw = false): void {
    // What draws is read as the next probe will find it: a mesh shown only for the draw (a Fog Volume's pass, enabled
    // while it renders) is never drawable to a probe, and marking it at the draw's end would hold every frame.
    if (!afterDraw) this.syncDrawable();
    const outlineRevision = this.outlineView?.revision ?? -1;
    if (outlineRevision !== this.observedOutlineRevision) {
      this.observedOutlineRevision = outlineRevision;
      // Membership and style feed only the outline task's own passes, so a
      // prepared task needs only its own re-probe. A gained or lost instance
      // source dirties that mesh's attributes in the scene's draw too, and
      // without a prepared outline task nothing narrower exists to probe.
      const sourcesChanged = (this.outlineView?.sourceRevision ?? 0) !== this.probedOutlineSources;
      if (sourcesChanged || !this.outlineTask) this.markReadinessDirty("outline");
      else this.markOutlineDirty();
    }
    const membership = this.membership;
    // What changed: a collection any mesh's variants can depend on, or only ones whose members are probed for
    // themselves (new meshes; particle systems and readiness checks, which every probe asks).
    let anyMesh = false;
    let own = false;
    let newMeshes = false;
    for (let index = 0; index < membershipCounts.length; index += 1) {
      const count = membershipCounts[index]!(this.scene);
      const previous = membership[index];
      membership[index] = count;
      if (index === PARTICLE_SYSTEM_COUNT) {
        // A particle system that left needs nothing compiled, and Babylon takes a disposed one out of the Scene
        // without announcing it: a changed count counts only when it holds a system not seen before.
        // A steady frame's probe passes over a system that is not ready (`isSceneFrameReady`), so it needs no probe there.
        if (count !== previous && (this.holdsNewParticleSystem() || previous === undefined) && !variantSwapsTolerated()) own = true;
        continue;
      }
      // Meshes that left need nothing compiled either: a count that fell by exactly the removals announced since the
      // last one holds no addition (one that fell by fewer does, added in the same frame).
      const removed = index === MESH_COUNT ? this.removedMeshes : 0;
      if (previous !== undefined && count === previous - removed) continue;
      if (index === MESH_COUNT) newMeshes = true;
      else if (index === READINESS_CHECK_COUNT) own = true;
      else anyMesh = true;
    }
    this.removedMeshes = 0;
    // The first call only records the sizes.
    if ((anyMesh || own || newMeshes) && this.membershipRecorded) {
      // Babylon will announce these meshes on a later task: this mark stands for that one.
      const found: AbstractMesh[] = [];
      for (const mesh of this.scene.meshes) {
        const followed = this.follow(mesh);
        if (followed.known) continue;
        followed.known = true;
        this.foundBeforeAnnounced.add(mesh);
        // A Material it is given before Babylon announces it marks too.
        this.watchMesh(mesh);
        this.followDrawable(mesh);
        if (!this.waitsUndrawn(mesh)) found.push(mesh);
      }
      if (anyMesh || own || found.length) this.markReadinessDirty("membership", anyMesh ? undefined : found);
    }
    this.membershipRecorded = true;
  }

  /**
   * Reads the meshes whose enabled state, visibility or geometry changed since the last frame (the render change
   * journal's writes), and those it cannot hear that are undrawn. Runs before every probe, not at a draw's end, so
   * what a probe found drawable is what it asked. A frame that shows or hides nothing marks nothing.
   */
  private syncDrawable(): void {
    let heard: boolean;
    if (this.auxiliary) {
      this.hearDrawable();
      heard = !this.lostDrawable;
      this.lostDrawable = false;
      if (this.heardDrawable.size > 0) {
        if (heard) for (const mesh of this.heardDrawable) this.visitDrawableChange(mesh);
        this.heardDrawable.clear();
      }
    } else heard = this.drawableChanges.drain(this.visitDrawableChange);
    if (!heard) {
      // Fell too far behind: the changes it lost may have made any undrawn mesh drawable.
      for (const mesh of this.scene.meshes) this.followDrawable(mesh);
      this.markReadinessDirty("drawable");
    }
    if (this.polledUndrawn.size > 0) for (const mesh of this.polledUndrawn) this.followDrawable(mesh);
  }

  /** Moves what the journal names into `heardDrawable`. */
  private hearDrawable(): void {
    if (this.drawableChanges.pending() && !this.drawableChanges.drain(this.hearDrawableChange)) this.lostDrawable = true;
  }

  private follow(mesh: AbstractMesh): FollowedMesh {
    let followed = this.followed.get(mesh);
    if (!followed) this.followed.set(mesh, (followed = { known: false, undrawnSince: undefined, passedOver: false, translucent: undefined, subMesh: undefined, vertexKinds: undefined }));
    return followed;
  }

  /**
   * Follows whether any pass can draw `mesh` (Babylon's object renderers pass over a disabled or invisible mesh and
   * one without geometry). A mesh that becomes drawable after a passing probe passed over it marks itself: the next
   * frame asks its variants before it draws, as the probe that consumed its earlier mark could not.
   */
  private followDrawable(mesh: AbstractMesh): void {
    // Editor guides and Play helpers are shown and hidden as selection changes, without a probe
    // (render.md, Editor selection): they are editor chrome, never a game's visuals.
    if (isEditorHelperMesh(mesh)) return;
    // Babylon blends a mesh whose visibility is below 1 (`needAlphaBlendingForMesh`): crossing it changes its variant,
    // as a glyph revealed from 0 or a fade that ends does.
    const translucent = mesh.visibility < 1;
    const followed = this.follow(mesh);
    const wasTranslucent = followed.translucent;
    followed.translucent = translucent;
    if (wasTranslucent !== undefined && wasTranslucent !== translucent) this.markReadinessDirty("meshVisibility", [mesh]);
    // New geometry with its indices (a redrawn text's `applyToMesh`) rebuilds the sub-meshes, whose draw wrappers hold
    // no variant for any pass yet; vertex updates in place keep them.
    const subMesh = mesh.subMeshes?.[0];
    const drewWith = followed.subMesh;
    const kinds = (mesh as { getVerticesDataKinds?: () => string[] }).getVerticesDataKinds?.().sort().join() ?? "";
    const drewKinds = followed.vertexKinds;
    if (subMesh) {
      followed.subMesh = subMesh;
      followed.vertexKinds = kinds;
    }
    if (subMesh && drewWith && subMesh !== drewWith) {
      // Other vertex attributes can change its variant: it is asked before it draws. The same ones draw the variant
      // the Engine holds, so the next probe asks it with whatever runs it, and a text redrawn each frame probes nothing.
      if (kinds !== drewKinds) this.markReadinessDirty("meshGeometry", [mesh]);
      else {
        this.scopedMeshes.add(mesh);
        this.scopedMeshes.add(drawingMesh(mesh));
      }
    }
    const since = followed.undrawnSince;
    if (!mesh.isEnabled() || !mesh.isVisible || !mesh.subMeshes?.length) {
      if (since !== undefined) return;
      followed.undrawnSince = this.wholeProbesPassed;
      if (!journalFollows(mesh)) this.polledUndrawn.add(mesh);
      return;
    }
    if (since === undefined) return;
    followed.undrawnSince = undefined;
    this.polledUndrawn.delete(mesh);
    const passedOver = followed.passedOver;
    followed.passedOver = false;
    if (passedOver || since < this.wholeProbesPassed) this.markReadinessDirty("drawable", [mesh]);
  }

  /**
   * Whether a new mesh no pass draws (a spawned particle effect's place in the world, an actor's root) can wait: a probe
   * would pass over it, so none is asked for, and the frame it becomes drawable asks it (`followDrawable`).
   */
  private waitsUndrawn(mesh: AbstractMesh): boolean {
    const followed = this.followed.get(mesh);
    if (!followed || followed.undrawnSince === undefined) return false;
    followed.passedOver = true;
    return true;
  }

  /** Whether the Scene holds a particle system this graph has not seen; every one it holds counts as seen afterwards. */
  private holdsNewParticleSystem(): boolean {
    let found = false;
    for (const system of this.scene.particleSystems) {
      if (this.knownParticleSystems.has(system)) continue;
      this.knownParticleSystems.add(system);
      found = true;
    }
    return found;
  }

  /** Assign activeCamera without tripping any graph's readiness-dirty subscription. */
  private setActiveCamera(camera: Camera | null): void {
    beginGraphCameraWrite(this.scene);
    try {
      this.scene.activeCamera = camera;
    } finally {
      endGraphCameraWrite(this.scene);
    }
  }

  /**
   * Strict scene probe gated by the dirty flag: a clean cache reports the last
   * admitted result; a dirty one re-probes and re-arms only on success. A
   * current prepared graph re-runs the full task probe; otherwise the
   * scene-level probe gates preparation.
   */
  sceneStrictlyReady(camera: Camera): boolean {
    const engine = this.scene.getEngine();
    enterDrawPass(engine, "readiness");
    try {
      return this.probeSceneStrictly(camera);
    } finally {
      leaveDrawPass(engine);
    }
  }

  private probeSceneStrictly(camera: Camera): boolean {
    if (this.unavailable(camera)) return false;
    this.syncMembership();
    if (this.swapsStillPending()) return false;
    // What admission stales (a caster that joined or left, a light capacity that changed) is staled before the probe:
    // `readiness` admits right after it, and would otherwise probe every mesh a second time in the same frame.
    if (this.readinessDirtyFlag) this.syncShadowAdmission(camera);
    // A settings change stales a prepared graph like a stack revision; with
    // no graph yet there is no baked chain to re-key.
    if (!this.readinessDirtyFlag &&
      (!this.graph || this.preparedEffectsKey === this.effectsKey(camera) && this.outlineMatches() && this.waterMatches(camera) && this.splitMatches())) {
      // Outline membership or style alone: probe the outline task, not the scene.
      if (!this.graph || !this.outlineDirtyFlag) return true;
      if (!this.pending && this.outlineTask) {
        this.assignCamera(camera);
        this.syncSceneInputs();
        if (!this.isOutlineReady()) return false;
        this.outlineDirtyFlag = false;
        return true;
      }
    }
    if (
      this.graph && !this.pending &&
      this.preparedPostProcessRevision === this.postProcessRevision &&
      this.preparedEffectsKey === this.effectsKey(camera) && this.outlineMatches() && this.waterMatches(camera) && this.splitMatches()
    ) {
      this.assignCamera(camera);
      this.syncSceneInputs();
      if (!this.isReady()) return false;
    } else {
      this.strictChecks += 1;
      this.noteStrictProbe();
      this.scopedProbePassed = false;
      // Built-in water is left out: which variant it draws depends on the plan the next preparation makes from the
      // current demand, and that preparation's own probe compiles it under the pass that draws it.
      // An auxiliary view draws only inside the scene view's ready frames, and
      // the scene probe would bind (refit) shadow maps for its camera.
      if (!this.auxiliary && !this.probeScene()) {
        this.noteFailedProbe();
        return false;
      }
      // A graph that is pending or stale is fully probed when its preparation finishes.
    }
    this.markGraphProbed();
    return true;
  }

  /** The Scene's own probe, which few frames need: here, since what its closures capture is made at every call of the function that holds them. */
  private probeScene(): boolean {
    return this.timedProbe(() => this.collectingEffects(() => isSceneFrameReady(this.scene, [], isBuiltInWaterMesh)));
  }

  /** A strict probe runs: count why, while measuring. */
  private noteStrictProbe(): void {
    if (!this.measureWork) return;
    if (!this.markedReasons.size) {
      if (this.swapRecheckMarked) this.swapRechecks += 1;
      return;
    }
    for (const reason of this.markedReasons) this.probeReasons[reason] = (this.probeReasons[reason] ?? 0) + 1;
  }

  private noteFailedProbe(): void {
    if (this.measureWork) this.failedProbes += 1;
  }

  /**
   * Runs a strict readiness check (each counts in `strictChecks`). Once a reader asked (`diagnostics`), its time is
   * added and a check that fails leaves what it named as unready (`readinessBlockers`).
   */
  private timedProbe(probe: () => boolean): boolean {
    if (!this.measureWork) return probe();
    const started = performance.now();
    let passed = false;
    try {
      passed = collectReadinessBlockers(this.probeBlockers, probe);
      return passed;
    } finally {
      this.work.readinessProbeMs += performance.now() - started;
      if (!passed) this.failedBlockers = [...this.probeBlockers];
    }
  }

  private watchMesh(mesh: AbstractMesh): void {
    if (this.meshMaterialObservers.has(mesh)) return;
    this.meshMaterialObservers.set(
      mesh,
      mesh.onMaterialChangedObservable.add(() => this.markReadinessDirty("meshMaterial", [mesh])),
    );
  }

  private unwatchMesh(mesh: AbstractMesh): void {
    const observer = this.meshMaterialObservers.get(mesh);
    if (!observer) return;
    mesh.onMaterialChangedObservable.remove(observer);
    this.meshMaterialObservers.delete(mesh);
  }

  private watchLight(light: Light): void {
    if (this.lightEnabledObservers.has(light)) return;
    this.lightEnabledObservers.set(
      light,
      light.onEnabledStateChangedObservable.add(() => this.markReadinessDirty("lightEnabled")),
    );
  }

  private unwatchLight(light: Light): void {
    const observer = this.lightEnabledObservers.get(light);
    if (!observer) return;
    light.onEnabledStateChangedObservable.remove(observer);
    this.lightEnabledObservers.delete(light);
  }

  private refreshFailure(camera: Camera): void {
    if (!this.failedOutput) return;
    const output = this.output(camera);
    if (this.failedOutput.camera !== camera ||
      output.width !== this.failedOutput.width || output.height !== this.failedOutput.height ||
      output.color !== this.failedOutput.color || output.depth !== this.failedOutput.depth) this.invalidate();
  }

  /** Build or resize the persistent tasks and await actual object/effect readiness. */
  /** `tolerateVariantSwaps`: probe as a steady frame does (a preparation a steady frame requested). */
  prepare(camera: Camera, assertCurrent: () => void = () => {}, tolerateVariantSwaps = false): Promise<ForwardSceneGraphResult> {
    assertCurrent();
    this.markReadinessDirty("prepare");
    if (this.pending) return this.pending.then((result) => { assertCurrent(); return result; });
    if (!this.unavailable(camera)) {
      // First, so the lights' maps are admitted into the room the replaced graph's targets give back.
      this.replaceStaleGraph(camera);
      this.syncShadowAdmission(camera);
    }
    this.refreshFailure(camera);
    const reason = this.unsupported(camera) ?? this.failure;
    if (reason) {
      this.releaseGraph();
      this.releaseReplacedGraphs();
      return Promise.reject(new Error(`Scene cannot render: ${reason}`));
    }
    const work = this.prepareGraph(camera, assertCurrent, tolerateVariantSwaps);
    this.pending = work;
    const settled = () => {
      this.pending = undefined;
      if (this.disposed) {
        try { this.releaseGraph(); }
        catch (error) { this.cleanupFailure = error; }
      }
    };
    void work.then(settled, settled);
    return work;
  }

  /**
   * Preparation reports an unsupported scene or a failed build as an error.
   * `probe` false: the caller's `sceneStrictlyReady` just failed, so the frame is not drawn whatever a second probe
   * would find. The graph is admitted and its need of a preparation reported, without probing every mesh again.
   */
  readiness(camera: Camera, probe = true): ForwardSceneGraphReadiness {
    const engine = this.scene.getEngine();
    enterDrawPass(engine, "readiness");
    try {
      return this.admitReadiness(camera, probe);
    } finally {
      leaveDrawPass(engine);
    }
  }

  private admitReadiness(camera: Camera, probe: boolean): ForwardSceneGraphReadiness {
    this.admittedCamera = undefined;
    const unavailable = this.unavailable(camera);
    if (unavailable) return { path: "frameGraph", reason: unavailable, ready: false };
    this.syncMembership();
    this.syncShadowAdmission(camera);
    this.restaleChangedShadows();
    this.admittedCamera = camera;
    this.admittedRevision = this.readinessRevision;
    this.admittedChecks = this.strictChecks;
    this.refreshFailure(camera);
    // Preparation rejects with this reason, so the owner surfaces it.
    const reason = this.unsupported(camera) ?? this.failure;
    if (reason) return { path: "frameGraph", reason, ready: false, preparationRequired: true };
    const outputCurrent = this.outputCurrent(camera);
    if (this.graph && !outputCurrent) this.markReadinessDirty("output");
    if (this.pending) return { path: "frameGraph", ready: false };
    if (!this.graph || this.preparedPostProcessRevision !== this.postProcessRevision ||
      this.preparedEffectsKey !== this.effectsKey(camera) || !this.outlineMatches() || !this.waterMatches(camera) ||
      !this.splitMatches() || !outputCurrent)
      return { path: "frameGraph", ready: false, preparationRequired: true };
    this.assignCamera(camera);
    this.syncSceneInputs();
    return probe && this.probeDirty() ? ADMITTED : NOT_ADMITTED;
  }

  /** What `render` does before it draws (its `readiness` pass): the frame's skip, or undefined once it may draw. */
  private admitFrame(camera: Camera, reuseAdmission: boolean): (ForwardSceneGraphResult & { rendered?: false; reason?: string }) | undefined {
    const admitted = this.admittedCamera;
    this.admittedCamera = undefined;
    // An auxiliary view steps no animation or particles, so a paused scene can draw it.
    const unavailable = this.unavailable(camera) ?? (this.auxiliary ? undefined : pausedSceneRedrawIssue(this.scene));
    if (unavailable) return { path: "frameGraph", reason: unavailable, rendered: false };
    this.syncMembership();
    if (!reuseAdmission || admitted !== camera || this.admittedRevision !== this.readinessRevision ||
      this.admittedChecks !== this.strictChecks)
      this.syncShadowAdmission(camera);
    this.refreshFailure(camera);
    const outputCurrent = this.outputCurrent(camera);
    const reason =
      this.unsupported(camera) ??
      this.failure ??
      (this.pending ||
      !this.graph || this.preparedPostProcessRevision !== this.postProcessRevision ||
      this.preparedEffectsKey !== this.effectsKey(camera) || !this.outlineMatches() || !this.waterMatches(camera) ||
      !this.splitMatches() || !outputCurrent
        ? "FrameGraph preparation is required."
        : undefined);
    if (this.graph && !outputCurrent) this.markReadinessDirty("output");
    // The scene's view keeps its camera active; an auxiliary view leaves the owner's in place.
    if (!this.auxiliary) this.setActiveCamera(camera);
    if (reason) return { path: "frameGraph", reason, rendered: false };

    this.restaleChangedShadows();
    this.assignCamera(camera);
    this.syncSceneInputs();
    if (!this.probeDirty()) return { path: "frameGraph", reason: "FrameGraph is not ready.", rendered: false };
    return undefined;
  }

  /** Render one scene frame, or skip it with the reason it cannot draw yet.
   * reuseAdmission is for a caller that invokes readiness() immediately before
   * with no scene work between; any invalidation or strict probe re-admits. */
  render(camera: Camera, updateCameras = true, reuseAdmission = false): ForwardSceneGraphResult & { rendered?: false; reason?: string } {
    const engine = this.scene.getEngine();
    enterDrawPass(engine, "readiness");
    let skipped: ForwardSceneGraphResult & { rendered?: false; reason?: string } | undefined;
    try {
      skipped = this.admitFrame(camera, reuseAdmission);
    } finally {
      leaveDrawPass(engine);
    }
    if (skipped) return skipped;
    // A view that draws no Pixel Art picture (another world view of the Engine, a preview, a capture's own view, a
    // Scene Layer with Materials of its own) samples nearest textures as without the mode. A Scene Layer of 2D
    // content samples none of them, and leaves the picture's filter where the world's next frame needs it. What shows
    // through a Portal is drawn as the view that shows it.
    if (!this.auxiliary?.seamless && !(this.pixelArt && this.effectsGraph?.pixelArtWorldEnd) && (!sceneDrawsAsLayer(this.scene) || sceneSamplesMaterialTextures(this.scene)))
      setPixelArtTextureFilter(engine, false);

    const graph = this.graph!;
    const previousCamera = this.scene.activeCamera;
    const cameras = this.scene.activeCameras;
    const ubo = this.scene.getSceneUniformBuffer();
    const renderPass = engine.currentRenderPassId;
    const oit = this.scene._depthPeelingRenderer;
    const intermediate = this.scene._intermediateRendering;
    const lights = this.scene.lights;
    const shadowLights = this.shadowLights;
    const shadowFlags = this.shadowFlags;
    // Overwrite, then truncate: clearing to zero would drop the backing store.
    for (let index = 0; index < lights.length; index += 1) {
      shadowLights[index] = lights[index]!;
      shadowFlags[index] = lights[index]!.shadowEnabled;
    }
    shadowLights.length = shadowFlags.length = lights.length;
    beginGraphCameraWrite(this.scene);
    try {
      this.renderingCamera = camera;
      const revision = this.readinessRevision;
      this.drawnRevision = undefined;
      const capture = activeRenderFrameCapture(engine);
      if (this.auxiliary) {
        // Inside the owning view's frame: its Scene.render already stepped
        // animation and particles and ran the render observers this frame.
        this.scene.activeCamera = camera;
        if (capture) this.captureAuxiliary(capture, graph);
        else this.drawAuxiliary(graph);
      } else {
        this.scene.frameGraph = graph;
        this.scene.activeCamera = camera;
        this.graphRender = this.scene.customRenderFunction!;
        this.scene.customRenderFunction = this.pinnedGraphRender;
        if (capture) this.captureScene(capture, graph, updateCameras);
        else renderSceneWithGameTime(this.scene, updateCameras);
      }
      // What Scene.render's after-render observers changed stales the next frame's probe, not this frame.
      this.syncMembershipTimed();
      // A Scene.render that never ran the graph's render function has no draw end: the whole call is the window.
      const ran = this.drawnRevision !== undefined;
      const drawn = this.drawnRevision ?? this.readinessRevision;
      return revision === drawn ? ran ? DREW : SKIPPED_GRAPH : ran ? DREW_STALE : SKIPPED_STALE;
    } finally {
      if (!this.auxiliary) this.scene.frameGraph = null;
      this.scene.activeCamera = this.auxiliary ? previousCamera : camera;
      restoreCameras(this.scene, cameras);
      this.scene.setSceneUniformBuffer(ubo);
      this.scene._depthPeelingRenderer = oit;
      this.scene._intermediateRendering = intermediate;
      engine.currentRenderPassId = renderPass;
      for (let index = 0; index < shadowLights.length; index += 1)
        shadowLights[index]!.shadowEnabled = shadowFlags[index]!;
      this.renderingCamera = undefined;
      if (this.pixelArt && !this.auxiliary) {
        // Also after a frame that threw in the middle of the picture's passes.
        setScenePixelArtDrawing(this.scene, false);
        if (this.pixelArt.overscan) {
          // The world's passes left the Scene the picture's projection: it holds the output's again, as the camera does,
          // for what reads it between frames (a projection to the screen).
          endProjectionOverscan(camera);
          this.scene.setTransformMatrix(camera.getViewMatrix(), camera.getProjectionMatrix(true));
        }
      }
      endGraphCameraWrite(this.scene);
    }
  }

  private drawAuxiliary(graph: FrameGraph): void {
    graph.execute();
    this.endDraw();
  }

  // A frame report's own steps: a closure's variables are made at every call of the one that holds it.
  private captureAuxiliary(capture: FrameCapture, graph: FrameGraph): void {
    capture.frameGraph(this.scene, graph, this.work.graphBuilds, () => { this.drawAuxiliary(graph); });
  }

  private captureScene(capture: FrameCapture, graph: FrameGraph, updateCameras: boolean): void {
    capture.frameGraph(this.scene, graph, this.work.graphBuilds, () => renderSceneWithGameTime(this.scene, updateCameras));
  }

  /**
   * The graph has drawn this frame's image. A readiness change from here to the end of `render` (Scene.render's
   * after-render observers: a Spawn Emitter creating or disposing its Emitters, a drained effect retiring) cannot alter
   * that image, so the frame stays rendered; it still marks readiness dirty, so the next frame probes before it draws.
   * Babylon defers the observables of an added mesh or Material, so membership is compared here: what was added before
   * or during the draw holds the frame.
   */
  private endDraw(): void {
    this.syncMembershipTimed();
    this.drawnRevision = this.readinessRevision;
  }

  /** `syncMembership` after the draw, as part of the frame's `readiness` pass. */
  private syncMembershipTimed(): void {
    const engine = this.scene.getEngine();
    enterDrawPass(engine, "readiness");
    try {
      this.syncMembership(true);
    } finally {
      leaveDrawPass(engine);
    }
  }

  /** Releases only this coordinator's tasks and graph, never the scene/Engine. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.requestedEffects.clear();
    if (this.outlineView) outlineAttachments.delete(this.outlineView);
    this.outlineView = undefined;
    const retained = [...this.retainedGraphs.values()];
    this.retainedGraphs.clear();
    this.replacedGraphs.length = 0;
    for (const entry of retained) entry.release?.();
    this.releasePostProcessOwner();
    for (const detach of this.readinessDetach) detach();
    this.readinessDetach.length = 0;
    this.drawableChanges.dispose();
    this.heardDrawable.clear();
    this.frustumCull?.dispose();
    this.polledUndrawn.clear();
    for (const [mesh, observer] of this.meshMaterialObservers)
      mesh.onMaterialChangedObservable.remove(observer);
    this.meshMaterialObservers.clear();
    for (const [light, observer] of this.lightEnabledObservers)
      light.onEnabledStateChangedObservable.remove(observer);
    this.lightEnabledObservers.clear();
    this.scene.onBeforeRenderObservable.remove(this.beforeRender);
    this.scene.onBeforeRenderTargetsRenderObservable.remove(this.beforeRenderTargets);
    this.scene.onDisposeObservable.remove(this.onDispose);
    if (!this.pending) this.releaseGraph();
    this.releaseDisplayColorPrograms();
  }

  /** Keeps `effect`, the Display Color program of a released graph (`displayColorPrograms`). */
  private keepDisplayColorProgram(key: string, outline: boolean, effect: Effect): void {
    if (this.displayColorPrograms?.key !== key) this.releaseDisplayColorPrograms();
    const engine = this.scene.getEngine();
    const programs = this.displayColorPrograms ??= {
      key, effects: new Map(), lost: engine.onContextLostObservable.add(() => this.releaseDisplayColorPrograms()),
    };
    const kept = programs.effects.get(outline);
    if (kept === effect) return;
    effect._refCount += 1;
    programs.effects.set(outline, effect);
    if (kept && !kept.isDisposed) kept.dispose();
  }

  private releaseDisplayColorPrograms(): void {
    const programs = this.displayColorPrograms;
    if (!programs) return;
    this.displayColorPrograms = undefined;
    this.scene.getEngine().onContextLostObservable.remove(programs.lost);
    for (const effect of programs.effects.values()) if (!effect.isDisposed) effect.dispose();
  }

  private unavailable(camera: Camera): string | undefined {
    if (this.disposed || this.scene.isDisposed)
      return "FrameGraph coordinator is disposed.";
    if (camera.getScene() !== this.scene || camera.isDisposed())
      return "Camera does not belong to this live scene.";
    if (
      camera.outputRenderTarget &&
      (camera.outputRenderTarget.getScene() !== this.scene ||
        !camera.outputRenderTarget.getInternalTexture())
    )
      return "Render target does not belong to this live scene.";
    return undefined;
  }

  private unsupported(camera: Camera): string | undefined {
    const scene = this.scene;
    const unavailable = this.unavailable(camera);
    if (unavailable) return unavailable;
    // An auxiliary view executes inside the owning view's frame.
    if (!this.auxiliary && (scene.frameGraph || scene.customRenderFunction))
      return "Scene already has a render owner.";
    if (scene.activeCameras?.length || camera.cameraRigMode !== 0)
      return "Multiple and rig cameras are not supported.";
    if (this.auxiliary && !camera.outputRenderTarget)
      return "An auxiliary view requires an output render target.";
    // Native freezing retains a submesh/LOD render queue, not just mesh
    // membership. A new ObjectRenderer would re-filter it for the new camera.
    if (scene._activeMeshesFrozen)
      return "Frozen active-mesh queues are not supported.";
    // FrameGraph restores the default framebuffer around execution. Only take
    // a camera's explicit output from an otherwise unbound frame boundary.
    if (scene.getEngine()._currentRenderTarget)
      return "A caller-bound render target is not supported.";
    const target = camera.outputRenderTarget;
    // An output without a depth texture (an auxiliary view's, a post-processed
    // SceneLayer's) is drawn through a chain's scene targets or the view's own,
    // which the output copy leaves as colour only.
    if (target && (target.isCube || target.is2DArray || target.samples !== 1))
      return "FrameGraph output requires a single-sample 2D color texture.";
    // Post-processing runs as graph tasks attached through attachPostProcess.
    if (camera._postProcesses.some(Boolean) || scene.postProcesses.length)
      return "Native camera post-processes are not supported; attach them to the render coordinator.";
    if (
      scene.customRenderTargets.length ||
      scene.environmentTexture?.isRenderTarget
    )
      return "Scene custom render targets are not supported.";
    return unsupportedManagedShadows(scene);
  }

  private syncShadowAdmission(camera: Camera): void {
    // Light and shadow admission is scene-wide and ranks by camera. Only the
    // scene's own view admits, so an auxiliary camera never churns it (or
    // every material's light defines) once per frame.
    if (this.auxiliary) return;
    const controller = findSceneShadowController(this.scene);
    // Nothing to admit: no light, a light block the last sync left current (`sceneLightingSettledWithoutLights`: no
    // Material joined and no flag changed since) and no shadow owner or one with nothing to admit (`admitsNothing`: no
    // light registered, no caster or unseen mesh, no map, the same camera and settings), as a Scene Layer's steady
    // frames are. Both syncs below would change nothing, so the readiness state around them (matrices, viewport, the
    // cached Material) is not saved and restored either. A light, a caster or a mesh that appears takes the full path
    // on that same call.
    if (!this.scene.lights.length && sceneLightingSettledWithoutLights(this.scene) && (!controller || controller.admitsNothing())) return;
    this.admitShadows(camera, controller);
  }

  private admitShadows(camera: Camera, controller: ReturnType<typeof findSceneShadowController>): void {
    const started = this.measureWork ? performance.now() : 0;
    if (this.measureWork) this.work.shadowAdmissions += 1;
    withSceneReadinessState(this.scene, () => {
      this.setActiveCamera(camera);
      // Admit the conventional prefix before shadows spend shared texture units.
      syncSceneLighting(this.scene);
      // Admission needs no caster state; ManagedShadowsTask walks the casters
      // once, right before it consumes each map's refresh.
      // Allocation/participation changes alter the material shadow layout.
      // Commit that layout before probing effects, so onBeforeRender cannot
      // invalidate the variants we just declared ready for the first frame.
      // An admission that changed neither leaves the first sync current.
      if (controller?.sync("admission")) syncSceneLighting(this.scene);
    });
    if (this.measureWork) this.work.shadowAdmissionMs += performance.now() - started;
  }

  /**
   * Releases a graph the view's settings, targets or size have left behind.
   *
   * A prepared graph this preparation replaces keeps its tasks, and the Effects and reference-counted pass variants
   * (outline masks, authored capture and shadow variants) they hold, until a replacement has prepared
   * (`retainResources`, `replacedGraphs`). Released first, a resize would dispose every outline mask variant and build each
   * again, holding the view's last image for seconds; retained, the replacement takes them back ready. A replacement
   * superseded before it prepared (each size of a splitter drag) hands the retain on to the next, which would
   * otherwise find nothing to take back; a preparation that fails lets them go. Its render targets, and their
   * reservations, go now either way: the replacement never needs room beside them.
   */
  private replaceStaleGraph(camera: Camera): void {
    if (!this.graph) return;
    const output = this.output(camera);
    const resized = this.preparedWidth !== output.width || this.preparedHeight !== output.height;
    const stale = this.preparedPostProcessRevision !== this.postProcessRevision ||
      this.preparedEffectsKey !== this.effectsKey(camera) || !this.outlineMatches() || !this.waterMatches(camera) ||
      !this.splitMatches() ||
      this.outputColor !== output.color || this.outputDepth !== output.depth || this.preparedScale !== output.scale ||
      ((this.postProcessGraph || this.effectsGraph || this.outlineTask || this.ownScene || this.late) && resized);
    // A water scene copy follows a backbuffer resize in place: like the
    // default graph, the rebuild keeps every task and render pass id.
    const water = this.renderSizes(output).renderSize;
    if (!stale && !(this.water && resized && !this.water.resize(water.width, water.height))) return;
    if (this.preparedWidth > 0) this.replacedGraphs.push(this.retainResources());
    this.releaseGraph();
  }

  /**
   * Everything drawn into an FSR chain, water copy included, runs at its internal size (`renderSize`): the output's at the
   * Scene's output scale (`viewSize`), then the FSR render scale. The chain's single output pass fills the whole output.
   * Pixel Art draws its picture's samples instead (`grid`), whatever the output scale: that scale then only says what the
   * same view draws without it (`viewSize`), which the samples stay within.
   */
  private renderSizes(output: ReturnType<ForwardSceneFrameGraph["output"]>) {
    const viewSize = scaledOutputSize(output.width, output.height, output.scale);
    const art = this.viewEffectsPlan()?.pixelArt;
    const grid = art ? pixelArtGrid(output, art.height, art.samples, viewSize) : null;
    const renderSize = grid ? { width: grid.width * grid.samples, height: grid.height * grid.samples }
      : upscaledRenderSize(this.viewEffectsPlan(), viewSize.width, viewSize.height);
    return { viewSize, renderSize, grid };
  }

  /** What the selection's outline targets take of graphics memory at the size the view draws now, whether its graph has them or not. */
  selectionTargetBytes(camera: Camera): number {
    const output = this.output(camera), { renderSize, grid } = this.renderSizes(output);
    // Pixel Art draws them over its enlarged picture, any other view over its picture before that is enlarged.
    const { width, height } = grid ? output : renderSize;
    return sharedOutlineTargetBytes(width, height, SELECTION_OUTLINE_GROUPS.length);
  }

  private async prepareGraph(camera: Camera, assertCurrent: () => void, tolerateVariantSwaps: boolean): Promise<ForwardSceneGraphResult> {
    const scene = this.scene;
    let superseded = false;
    try {
      assertCurrent();
      const output = this.output(camera);
      const { viewSize, renderSize, grid } = this.renderSizes(output);
      // Record the inputs the tasks are built from; a change during the awaits
      // below must leave this graph stale.
      const postProcessRevision = this.postProcessRevision;
      const effectsKey = this.effectsKey(camera);
      const waterRevision = sceneWaterQualityRevision(scene);
      const waterDemand = waterSceneCopyDemand(scene, camera);
      const decalDemand = sceneHasDecals(scene);
      const depthDemand = sceneHasDepthMaterials(scene);
      /** Decals and Materials that read the scene's depth split the objects by themselves where no water does. */
      const splitDemand = decalDemand || depthDemand;
      if (!this.graph) {
        if (this.displayColorPrograms && this.displayColorPrograms.key !== effectsKey) this.releaseDisplayColorPrograms();
        this.graph = new FrameGraph(scene);
        this.preparedOutlineView = this.outlineView?.planned ? this.outlineView : undefined;
        // Explicit owner: Scene.dispose must not race an asynchronous build.
        ownSceneFrameGraph(scene, this.graph);
        this.outputColor = output.color;
        this.outputDepth = output.depth;
        const textures = this.graph.textureManager;
        const color = output.color && !this.auxiliary?.seamless
          ? textures.importTexture("Forward output color", output.color)
          : backbufferColorTextureHandle;
        const depth = output.depth
          ? textures.importTexture("Forward output depth", output.depth)
          : backbufferDepthStencilTextureHandle;
        if (output.depth) {
          const borrowedDepth = output.depth;
          const createTarget = textures.createRenderTarget.bind(textures);
          // Babylon 9.40 retains imported color attachments for its wrappers,
          // but not depth. Each owned wrapper must retain borrowed depth too,
          // since wrapper.dispose releases both. Scope this to this graph only.
          textures.createRenderTarget = (...args) => {
            const target = createTarget(...args);
            if (
              target.renderTargetWrapper?.depthStencilTexture === borrowedDepth
            )
              borrowedDepth.incrementReferences();
            return target;
          };
        }
        const effectsState = sceneRenderingSettings(scene);
        const effectsPlan = this.viewEffectsPlan();
        // MSAA: the objects draw into multisampled scene colour and depth, which resolve when their passes end (colour
        // averaged, depth by sample, never blended), so every later reader samples resolved, single-sample textures. In
        // a frame that water or decals split, the colour resolves after the last of its passes, and before that only for
        // the water's scene copy (`resolveMSAAColors`): another reader between them must ask for its own.
        // Auxiliary views (captures, previews) stay single-sample, but a seamless one takes the showing view's samples.
        const shortfalls: RenderTargetShortfall[] = [];
        const sceneColorType = effectsPlan ? effectsPlan.sceneLinear ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE : this.ownColorType();
        const sceneBytes = (count: number) => ownSceneBytes(renderSize.width, renderSize.height, sceneColorType, count);
        const seamless = this.auxiliary?.seamless;
        let samples = this.auxiliary && !seamless ? 1 : sceneMultisampleCount(scene);
        const free = availableManagedRenderBytes(scene.getEngine());
        if (samples > 1 && sceneBytes(samples) > free) {
          shortfalls.push({ features: ["multisampling"], bytes: sceneBytes(samples), free });
          samples = 1;
        }
        const postProcessOwner = this.postProcessOwner;
        if (postProcessOwner) {
          postProcessOwner.useGraph();
          const plan = postProcessOwner.plan();
          for (const diagnostic of plan.diagnostics) postProcessOwner.options.onDiagnostic?.(diagnostic);
          const result = createScenePostProcessGraph({
            frameGraph: this.graph, plan, library: postProcessOwner.options.library,
            camera, width: renderSize.width, height: renderSize.height,
            resolutionScale: postProcessOwner.options.resolutionScale,
            // Authored passes run inside the Scene Linear stage; their
            // intermediates stay half-float so HDR reaches the display stage.
            sceneColorType: effectsPlan?.sceneLinear
              ? Constants.TEXTURETYPE_HALF_FLOAT
              : undefined,
            samples,
            onDiagnostic: postProcessOwner.options.onDiagnostic,
          });
          this.postProcessGraph = result.owner ?? undefined;
          // Without room for its targets the view draws without the authored passes.
          if (result.ok === false && result.refused) shortfalls.push({ features: ["postProcessPasses"], ...result.refused });
          else if (result.ok === false) throw new Error(result.reason);
          if (this.postProcessGraph) postProcessOwner.useGraph(this.postProcessGraph);
        }
        // Pixel Art draws the world's outlines (CEL's or its own, and Outline components') in game pixels from masks of
        // the picture's samples, and an editor's selection apart, at the output's size.
        const gameOutlines = !!grid && !!this.preparedOutlineView && drawsGameOutlines(this.preparedOutlineView);
        this.pixelArt = grid ? { grid, overscan: projectionOverscan(output, grid), gameOutlines } : undefined;
        if (!this.auxiliary && !output.color) {
          setScenePixelArtGrid(scene, grid, viewSize.height, camera);
          setSceneWorldRenderSize(scene, grid ? renderSize : null);
        }
        const outlineTask = (externalCompose: boolean) => {
          const task = new FrameGraphSharedOutlineTask("Shared outlines", this.graph!, this.preparedOutlineView!,
            { externalCompose, groups: grid ? GAME_OUTLINE_GROUPS : undefined });
          this.outlineTask = task;
          task.camera = camera;
          return task;
        };
        // An auxiliary view without a chain still draws offscreen: only the
        // final copy writes its output, which a material in view may sample.
        // So does a scaled view (the copy fills its full-size output), a multisampled one (the output, the
        // backbuffer created without antialiasing, is single-sample), one whose output target has no depth,
        // and one with projected decals or Materials sampling opaque scene depth when the output has no sampleable
        // non-stencil depth.
        const splitNeedsOwnTargets = splitDemand && !(output.color && output.depth && !HasStencilAspect(output.depth.format));
        if ((this.auxiliary || output.scale !== 1 || samples > 1 || (output.color && !output.depth) || splitNeedsOwnTargets) && !this.postProcessGraph && !effectsPlan)
          this.ownScene = this.declareOwnSceneTargets(this.graph, renderSize.width, renderSize.height, samples);
        const engine = scene.getEngine();
        /** Whether the view's own multisampled colour presents by one blit to the backbuffer (`MultisamplePresentTask`). */
        const presentsByBlit = (own: { samples: number; colorType: number }, laterReaders: boolean) => presentsMultisampleByBlit({
          webGl2: (engine as { webGLVersion?: number }).webGLVersion === 2, samples: own.samples, colorType: own.colorType,
          backbuffer: !output.color, outputSized: renderSize.width === output.width && renderSize.height === output.height,
          laterReaders,
        });
        // The outline composition only blends onto its target and never samples the colour beneath, so where the own
        // pair presents by one blit (nothing else reads the scene colour after the objects pass) it composes onto the
        // backbuffer after that blit: no resolve and no output copy.
        const outlineOnOutput = !!this.preparedOutlineView && !effectsPlan && !this.postProcessGraph && !!this.ownScene &&
          presentsByBlit(this.ownScene, waterDemand > 0 || splitDemand);
        // A scene view whose backbuffer is larger than the view ends its chain at the view's size (`fsrdebug output
        // device` ends it at the backbuffer's).
        const chainAtView = !grid && sceneRenderingSettings(scene).fsrOutputAtView && !this.auxiliary && !output.color &&
          (viewSize.width !== output.width || viewSize.height !== output.height);
        if (effectsPlan) {
          this.effectsGraph = new SceneEffectsGraph({
            frameGraph: this.graph,
            plan: withoutIdleStages(effectsPlan, { authoredInput: this.postProcessGraph !== undefined }),
            effects: this.auxiliary?.screenEffects === false ? displayEncodingEffects(effectsState.effects) : effectsState.effects,
            camera,
            authoredOutputTexture: this.postProcessGraph?.outputTexture,
            width: renderSize.width,
            height: renderSize.height,
            outputWidth: chainAtView ? viewSize.width : output.width,
            outputHeight: chainAtView ? viewSize.height : output.height,
            samples,
            geometryOverSceneDepth: this.seedsFromSceneDepth ? { authoredDepthTexture: this.postProcessGraph?.depthTexture ?? undefined } : undefined,
            authoredDepthTexture: this.postProcessGraph?.depthTexture ?? undefined,
            authoredOutputReduced: this.postProcessGraph?.outputReduced,
            // The outlines land on the chain's display image before antialiasing: composited by its Display Color pass
            // where it has one, else blended onto that image by their own pass, onto the view's output itself when no
            // FXAA or FSR follows and the stage before them can draw into it (`SceneEffectsGraph.outputWriter`).
            outlines: this.preparedOutlineView && (!grid || gameOutlines) ? outlineTask : undefined,
            // Ending at the view's size, the chain never writes the larger output: the output copy below fills it.
            outputTarget: chainAtView || seamless ? undefined : color,
            pixelArt: grid ? { grid } : undefined,
          });
          if (this.effectsGraph.shortfall) shortfalls.push(this.effectsGraph.shortfall);
          if (this.effectsGraph.pixelArtShortfall) shortfalls.push(this.effectsGraph.pixelArtShortfall);
          if (grid && this.preparedOutlineView?.plansGroup("selection")) {
            const selection = new FrameGraphSharedOutlineTask("Selection outlines", this.graph, this.preparedOutlineView, { groups: SELECTION_OUTLINE_GROUPS });
            selection.camera = camera;
            selection.targetTexture = this.effectsGraph.outputTexture;
            this.selectionOutlineTask = selection;
          }
        } else if (this.preparedOutlineView) {
          outlineTask(false).targetTexture =
            this.postProcessGraph?.outputTexture ?? (outlineOnOutput ? undefined : this.ownScene?.color) ?? color;
        }
        // The scene colour and depth the objects draw into. The view's clear settings: the objects pass clears them as
        // it starts, unless the water split's own-pair form runs this as a task of its own (below).
        const drawColor = this.postProcessGraph?.sceneColorTexture ?? this.effectsGraph?.sceneColorTexture ?? this.ownScene?.color ?? color;
        const drawDepth = this.postProcessGraph?.depthTexture ?? this.effectsGraph?.depthTexture ?? this.ownScene?.depth ?? depth;
        this.clear = new FrameGraphClearTextureTask(
          "Forward clear",
          this.graph,
        );
        this.clear.targetTexture = drawColor;
        this.clear.depthTexture = drawDepth;
        // Every auxiliary path, and every one into a target without depth (own targets, an authored or a settings
        // chain), has its own depth: the backbuffer's is not the target's.
        if ((this.auxiliary || (output.color && !output.depth)) && drawDepth === depth)
          throw new Error("A view drawing into a target without depth requires its own scene depth.");
        // The authored clear color is display-space; a Scene Linear scene
        // color holds linear HDR that the Display Color stage encodes once.
        this.linearClearColor = effectsPlan?.sceneLinear ? new Color4() : undefined;
        this.cull = new CameraOutputCullTask(
          "Forward cull",
          this.graph,
          scene,
        );
        const occlusion = this.occlusion;
        if (occlusion) this.cull.occlusion = { view: occlusion, colourPass: () => this.objects!.objectRenderer.renderPassId };
        this.cull.spatial = this.effectsGraph?.spatial ?? null;
        this.objects = new ManagedShadowObjectRendererTask(
          "Forward objects",
          this.graph,
          scene,
          // The pinned graph initializes ObjectRenderer before binding its
          // target. Recompute projection after binding, as Scene.render does.
          { doNotChangeAspectRatio: false },
        );
        this.objects.targetTexture = drawColor;
        this.objects.depthTexture = drawDepth;
        this.objects.isMainObjectRenderer = true;
        // Alpha-tested draws turn alpha-to-coverage on for themselves (`alpha-to-coverage.ts`); nothing after the pass keeps it.
        guardAlphaToCoverageBlending(scene.getEngine());
        this.objects.objectRenderer.onFinishRenderingObservable.add(() => endAlphaToCoverage(scene.getEngine()));
        this.objects.spreadsFirstDraws = !this.auxiliary;
        // The strict outline mask reads the scene's depth after this pass where a chain or the view's own pair holds
        // it as a texture (the backbuffer's cannot be read): resolved by sample where the pass is multisampled.
        const outlineDepth = this.outlineTask && this.seedsFromSceneDepth
          ? this.postProcessGraph?.depthTexture ?? this.effectsGraph?.depthTexture ?? this.ownScene?.depth : undefined;
        if (this.outlineTask && outlineDepth !== undefined) {
          this.outlineTask.sceneDepthTexture = outlineDepth;
          if (samples > 1) this.objects.resolveMSAADepth = true;
        }
        // A seeded spatial geometry pass samples it too, and occlusion read from it.
        const spatialReadsDepth = !!(this.effectsGraph?.spatial?.seeded || this.effectsGraph?.spatial?.readsSceneDepth);
        if (spatialReadsDepth && samples > 1) this.objects.resolveMSAADepth = true;
        if (decalDemand && samples > 1) this.objects.resolveMSAADepth = true;
        if (depthDemand) {
          this.late = LateSurfaces.create({
            frameGraph: this.graph, objects: this.objects, depth: drawDepth, samples, width: renderSize.width, height: renderSize.height,
          }, (bytes, free) => shortfalls.push({ features: ["sceneDepth"], bytes, free }));
        }
        if (waterDemand > 0) {
          // Sample the chain's scene targets or an imported output directly;
          // only the backbuffer (or a stencil depth) needs an own pair.
          const sceneColor = this.postProcessGraph?.sceneColorTexture ?? this.effectsGraph?.sceneColorTexture ?? this.ownScene?.color;
          const sceneDepth = this.postProcessGraph?.depthTexture ?? this.effectsGraph?.depthTexture ?? this.ownScene?.depth;
          const sampleable = sceneColor != null && sceneDepth != null
            ? { color: sceneColor, depth: sceneDepth }
            : output.color && output.depth && !HasStencilAspect(output.depth.format) ? { color, depth } : undefined;
          let extraSplitDemand: (() => boolean) | undefined;
          if (decalDemand && sampleable) {
            const decalTask = new FrameGraphDecalTask("Forward decals", this.graph);
            decalTask.camera = camera;
            decalTask.targetTexture = sampleable.color;
            decalTask.depthTexture = sampleable.depth;
            decalTask.disabled = true;
            decalTask.colorIsSampled = () => this.water?.copiesScene === true;
            this.decalTask = decalTask;
            extraSplitDemand = () => {
              const active = sceneDecalHost(scene).prepare(decalTask.camera);
              decalTask.disabled = !active;
              return active;
            };
          }
          this.water = WaterSceneCopyGraph.create({
            multisampled: samples > 1,
            frameGraph: this.graph, camera, scale: waterDemand, width: renderSize.width, height: renderSize.height,
            clear: this.clear, cull: this.cull, objects: this.objects, scene: sampleable,
            output: { color, texture: Boolean(output.color) },
            extraSplitDemand,
            late: this.late,
          }, (bytes, free) => shortfalls.push({ features: [...sceneWaterSamplesCopy(scene) ? ["waterSceneCopy"] as const : [], ...sceneHasColorMaterials(scene) ? ["sceneColor"] as const : []], bytes, free }));
        }
        if ((decalDemand || this.late) && !this.water) {
          // No water to split for, or its copy was refused: the decals and late Materials split the objects by themselves.
          this.decalTask?.dispose();
          this.decalTask = undefined;
          this.decalSplit = new DecalSplitGraph({
            frameGraph: this.graph,
            camera,
            cull: this.cull,
            objects: this.objects,
            targetColor: drawColor,
            targetDepth: drawDepth,
            decals: decalDemand,
            late: this.late,
          });
        }
        // Water and other blended surfaces with a depth of their own draw in the split's later pass. Whatever reads the
        // scene's depth after both needs that one resolved too: until then the water is missing from it.
        const blended = this.water?.transparent ?? this.decalSplit?.transparent;
        if (blended && samples > 1 && (outlineDepth !== undefined || (spatialReadsDepth && !gpuDebugOff(scene, "blendeddepth")))) blended.resolveMSAADepth = true;
        this.water?.transparent.objectRenderer.onFinishRenderingObservable.add(() => endAlphaToCoverage(scene.getEngine()));
        this.decalSplit?.transparent.objectRenderer.onFinishRenderingObservable.add(() => endAlphaToCoverage(scene.getEngine()));
        this.objects.neverDraws = this.water || this.late ? this.skipLateOnly : undefined;
        // Screen-Space Shadows draw before the objects, which read them (as does the water split's own opaque pass, which
        // draws through the objects' renderer and so its render pass).
        const screenShadows = this.effectsGraph?.spatial?.screenShadows;
        if (screenShadows) {
          screenShadows.registerPass(this.objects.objectRenderer.renderPassId);
          this.objects.setOwnedTextureDependencies("screenShadows", [screenShadows.output]);
          this.water?.readsInOpaquePass(screenShadows.output);
          // The geometry pass holds a solid Material that reads the scene's depth, so it takes them as well.
          if (this.late && blended) {
            screenShadows.registerPass(blended.objectRenderer.renderPassId);
            blended.setOwnedTextureDependencies("screenShadows", [screenShadows.output]);
          }
        }
        this.shadows = new ManagedShadowsTask(this.graph, scene, this.objects, { view: this.auxiliary ? camera : undefined });
        for (const receiver of this.water?.shadowReceivers ?? []) this.shadows.addReceiver(receiver);
        for (const receiver of this.decalSplit?.shadowReceivers ?? []) this.shadows.addReceiver(receiver);
        // The scene view draws its auxiliary views here: after Babylon's
        // evaluation and its own shadow maps, before its own objects.
        if (!this.auxiliary) {
          this.shadows.onAfterTaskExecute.add(() => drawSceneAuxiliaryViews(scene, "captures", { camera: this.objects!.camera, ...renderSize }));
          this.cull.onAfterTaskExecute.add(() =>
            drawSceneAuxiliaryViews(scene, "portals", { camera: this.objects!.camera, ...renderSize, occluded: this.occludedMeshes() }));
        }
        this.graph.addTask(this.shadows);
        if (this.water?.splitsClear) {
          // The own-pair split switches the output clear, a task of its own then: decide before it runs.
          this.graph.addTask(this.cull);
          this.graph.addTask(this.water.split);
          this.graph.addTask(this.clear);
        } else {
          // Nothing reads or draws the scene targets before the objects pass: it clears them as it starts, so a
          // tile-based GPU neither stores a cleared target nor loads it again.
          this.objects.startClear = this.clear;
          this.graph.addTask(this.cull);
        }
        for (const task of this.postProcessGraph?.geometryTasks ?? []) this.graph.addTask(task);
        const spatialGeometry = this.effectsGraph?.spatial;
        // A geometry pass seeded from the scene's depth follows the passes that write it; any other precedes the
        // objects, which read Screen-Space Shadows.
        if (spatialGeometry?.geometry && !spatialGeometry.seeded) {
          if (spatialGeometry.geometryProbe) this.graph.addTask(spatialGeometry.geometryProbe);
          this.graph.addTask(spatialGeometry.geometry);
          if (spatialGeometry.screenShadows) this.graph.addTask(spatialGeometry.screenShadows.task);
        }
        if (this.water && !this.water.splitsClear) this.graph.addTask(this.water.split);
        if (this.decalSplit) this.graph.addTask(this.decalSplit.split);
        this.graph.addTask(this.objects);
        // Projected decals run right after opaque+alpha-test objects and before water copy / transparents.
        if (this.decalTask) this.graph.addTask(this.decalTask);
        // The opaque copy and transparent pass precede every chain and the output copy.
        for (const task of this.water?.afterObjects ?? []) this.graph.addTask(task);
        for (const task of this.decalSplit?.afterObjects ?? []) this.graph.addTask(task);
        if (spatialGeometry?.geometry && spatialGeometry.seeded) {
          if (spatialGeometry.geometryProbe) this.graph.addTask(spatialGeometry.geometryProbe);
          this.graph.addTask(spatialGeometry.geometry);
        }
        for (const task of this.postProcessGraph?.postProcessTasks ?? []) this.graph.addTask(task);
        for (const task of this.effectsGraph?.tasks ?? []) this.graph.addTask(task);
        if (this.outlineTask && !this.effectsGraph && !outlineOnOutput) this.graph.addTask(this.outlineTask);
        // The single output owner: every authored or settings-driven chain
        // feeds this copy; nothing else writes the view's output.
        const chainOutput =
          this.effectsGraph?.outputTexture ??
          (this.postProcessGraph ? this.outlineTask?.outputTexture ?? this.postProcessGraph.outputTexture : undefined) ??
          (this.ownScene ? this.outlineTask?.outputTexture ?? this.ownScene.color : undefined);
        const own = this.ownScene;
        if (own && (outlineOnOutput || (!this.outlineTask && presentsByBlit(own, this.water !== undefined || splitDemand)))) {
          // The objects pass is the scene colour's last writer and nothing samples its resolve: one blit from the
          // multisampled colour to the backbuffer replaces the resolve and the output copy.
          this.objects.resolveMSAAColors = false;
          const present = new MultisamplePresentTask("Multisample present", this.graph);
          present.sourceTexture = own.color;
          this.outputCopy = present;
          this.graph.addTask(present);
          // Then the outlines blend onto the presented colour.
          if (outlineOnOutput) this.graph.addTask(this.outlineTask!);
        } else if (chainOutput && !this.effectsGraph?.rendersToOutput) {
          // A chain whose last stage drew the output needs no copy.
          if (seamless) {
            const store = new SeamlessOutputTask("Seamless output", this.graph, seamless);
            store.sourceTexture = chainOutput;
            this.outputCopy = store;
          } else if (output.color) {
            const copy = new FrameGraphCopyToTextureTask(this.ownScene ? this.ownScene.samples > 1 ? "Multisample output" : "Capture output" : "Scene post-process output", this.graph);
            copy.sourceTexture = chainOutput;
            copy.targetTexture = color;
            this.outputCopy = copy;
          } else {
            // A world drawn below the backbuffer's size enlarges here, nearest-neighbour when its output asks for it.
            const copy = new SceneOutputCopyTask((this.ownScene?.samples ?? 1) > 1 ? "Multisample output" : "Scene post-process output", this.graph, scene);
            copy.sourceTexture = chainOutput;
            this.outputCopy = copy;
          }
          this.graph.addTask(this.outputCopy);
        }
        // Over the enlarged picture, at the output's own size.
        if (this.selectionOutlineTask) this.graph.addTask(this.selectionOutlineTask);
        const worldEnd = this.effectsGraph?.pixelArtWorldEnd;
        if (this.pixelArt && worldEnd && !this.auxiliary && !output.color) {
          const overscan = this.pixelArt.overscan, engine = scene.getEngine();
          // The camera's projection covers the whole picture from the graph's first task, so the shadow maps are fitted
          // to it and reach the strip past the output's right and bottom edge, part of which shows. The Scene's other
          // views, drawn by the shadows task's first observer (`drawSceneAuxiliaryViews`), have cameras of their own.
          if (overscan) this.shadows.onBeforeTaskExecute.add(() => beginProjectionOverscan(this.objects!.camera, overscan));
          // The picture's own passes: from after the shadow maps and those other views to the last pass that reads the
          // world's samples. Only within them do Material textures take the picture's bias. Nearest-sampled ones read
          // their mip levels there: the filter is set where it is not, and stays until something that must draw as
          // without the mode puts the plain one back (`setPixelArtTextureFilter`), so a frame with no such view
          // changes no filter.
          this.shadows.onAfterTaskExecute.add(() => {
            setScenePixelArtGrid(scene, this.pixelArt!.grid, viewSize.height, this.objects!.camera);
            setScenePixelArtDrawing(scene, true);
            setPixelArtTextureFilter(engine, true);
          });
          worldEnd.onAfterTaskExecute.add(() => {
            if (overscan) endProjectionOverscan(this.objects!.camera);
            setScenePixelArtDrawing(scene, false);
          });
        }
        if (seamless) {
          for (const task of [this.objects, this.water?.transparent, this.decalSplit?.transparent]) if (task) drawOnlySeamlessArea(task, seamless, scene.getEngine());
          this.shadows.onBeforeTaskExecute.add(() => seamless.fitsShadows(true));
          this.shadows.onAfterTaskExecute.add(() => seamless.fitsShadows(false));
        }
        this.plannedShortfalls = shortfalls;
        // A Scene Layer draws from its retained draw list when the objects pass alone reads the cull. The list is the
        // layer view's: an auxiliary view of the same Scene (a Post-Processing Panel's) draws its own objects and never
        // takes it over.
        this.cull.drawList = this.auxiliary ? null : attachLayerDrawList(scene, this.graph, this.objects.objectRenderer, () => this.cull?.camera,
          !this.water && !this.decalSplit && !this.effectsGraph && !occlusion && !this.outlineTask && !this.postProcessGraph?.geometryTasks.length);
        // A view whose frames skip the cull (a Scene Layer's, drawn from its retained draw list) keeps no retained one.
        this.cull.retained = this.cull.drawList ? null : this.frustumCull ?? null;
        this.observeDrawPasses();
        if (this.leanPreparation) {
          computeOnlyUnsettledPoses(scene);
          // The water split's opaque pass draws through the objects' renderer; its transparent pass keeps Babylon's.
          for (const task of this.graph.tasks) {
            if (task === this.objects) attachLeanPreparation(this.objects.objectRenderer, "objects");
            else if (task instanceof LogicalGeometryTask) attachLeanPreparation(task.objectRenderer, "geometry");
          }
        }
      }
      this.assignCamera(camera);
      this.syncSceneInputs();
      const { width, height } = output;
      if (width !== this.preparedWidth || height !== this.preparedHeight) {
        // Babylon buildAsync preserves External entries, including the old
        // default-backbuffer dimensions. Refresh them through the public API
        // before tasks record their viewport dimensions for the resized frame.
        this.graph.textureManager.resetBackBufferTextures();
        // Native buildAsync awaits imports before recording/allocating. Check
        // this owner again at that boundary, before it can touch a removed
        // Scene's borrowed targets or disposed ObjectRenderer.
        const tasks = this.graph.tasks;
        const restore = tasks.map((task) => {
          const record = task.record;
          const guarded = () => {
            if (this.disposed || scene.isDisposed) throw new Error("FrameGraph coordinator is disposed.");
            assertCurrent(); record.call(task); assertCurrent();
          };
          task.record = guarded;
          return () => { if (task.record === guarded) task.record = record; };
        });
        try { this.work.graphBuilds += 1; await this.graph.buildAsync(false); }
        finally { for (const action of restore) action(); }
        assertCurrent();
        this.postProcessGraph?.reconcile();
        this.effectsGraph?.spatial?.reconcile();
        this.outlineTask?.reconcileResources();
        this.selectionOutlineTask?.reconcileResources();
        // The outlines ask for their room as they record.
        const shortfalls = [...this.plannedShortfalls, ...[this.outlineTask, this.selectionOutlineTask].flatMap((task) => task?.shortfall ? [task.shortfall] : [])];
        warnShortfalls(shortfalls, this.shortfalls);
        this.shortfalls = shortfalls;
        if (!this.auxiliary) recordShortfalls(scene, shortfalls);
        this.water?.reconcile();
        this.late?.reconcile();
        this.commitOwnSceneTargets();
        // Which passes write each multisampled target, so its last writer in a frame discards the samples.
        const textures = this.graph.textureManager;
        const captureDepth = this.unreadCaptureDepth();
        installSampleDiscard(scene.getEngine());
        markSampleWriters(this.graph.tasks, (handle) => {
          const texture = textures.getTextureFromHandle(handle);
          return texture && (texture.samples > 1 || texture === captureDepth) ? texture : null;
        }, (task) => task instanceof FrameGraphObjectRendererTask || task instanceof FrameGraphDecalTask);
        // Full-screen passes start from a clear of their colour target, not a load of it (`full-target-clear.ts`).
        startFullScreenPassesWithClear(this.graph.tasks);
      }
      // Unlike Babylon whenReadyAsync cancellation, disposal settles our waiter.
      const started = performance.now();
      let deadline = started + READINESS_STALL_MS;
      // Created after the first fence wait: it asks every Engine effect for readiness.
      let compiles: DriverCompileWatch | undefined;
      let creditLeft = SCENE_THREAD_HELD_BUDGET_MS;
      const engine = scene.getEngine();
      // Pending Effects requested by the previous probe iteration; while every one is still
      // compiling and compile-ahead budget has not opened up, re-walking every mesh in the
      // Scene cannot pass or queue new compiles and only starves driver completion callbacks.
      let waitedEffects: Effect[] = [];
      let waitedBudget = 0;
      for (;;) {
        // Readiness probes finalise effects; a synchronous GL query waits behind
        // an outstanding presentation fence's driver compile, so defer them.
        deadline += await whenPresentationFenceClear(engine, assertCurrent);
        compiles ??= new DriverCompileWatch(engine, started);
        const stillWaitingOnSameEffects =
          !this.disposed &&
          !this.warmsVariants &&
          waitedEffects.length > 0 &&
          waitedEffects.every((effect) => !effect.isReady() && !effect.isDisposed && !effect.getCompilationError()) &&
          compileAheadBudget(engine) <= waitedBudget;
        let ready = false;
        if (!stillWaitingOnSameEffects) {
          const probeStart = performance.now();
          ready = this.disposed || probeVariantSwaps(tolerateVariantSwaps, () => this.isReady());
          // Where links are synchronous (SwiftShader) the probe links
          // every effect before it returns: the time inside it is compiling, not
          // waiting. It extends the bound up to a budget, so a scene that never
          // becomes ready still fails.
          const grant = Math.min(performance.now() - probeStart, creditLeft);
          creditLeft -= grant;
          deadline += grant;
          if (!ready && !this.disposed) {
            waitedEffects = [...this.requestedEffects].filter(
              (effect) => !effect.isReady() && !effect.isDisposed && !effect.getCompilationError(),
            );
            waitedBudget = compileAheadBudget(engine);
          }
        }
        if (ready) break;
        assertCurrent();
        // A failed shader never becomes ready; report it instead of timing out.
        const compileFailure = this.effectsGraph?.spatial?.compileFailure.message ?? this.outlineTask?.compileFailure.message ??
          this.selectionOutlineTask?.compileFailure.message ??
          this.effectsGraph?.compileFailure;
        if (compileFailure) throw new Error(compileFailure);
        const now = performance.now();
        if (now >= deadline || now >= compiles.ceiling) {
          // Shaders that finished compiling since the last renewal, or a driver
          // still compiling (it reports completion only), renew the bound.
          if (!compiles.renew(now)) {
            const limit = now >= compiles.ceiling
              ? `its ${SCENE_PREPARATION_CEILING_MS / 1000} s limit` : `${READINESS_STALL_MS / 1000} s without progress`;
            throw new Error(`Forward FrameGraph readiness timed out after ${limit}. ${compiles.describe()}`);
          }
          deadline = now + READINESS_STALL_MS;
        }
        await waitForEffectsOrTimeout(waitedEffects, 16);
      }
      if (this.disposed) throw new Error("FrameGraph coordinator is disposed.");
      this.markGraphProbed();
      assertCurrent();
      this.preparedPostProcessRevision = postProcessRevision;
      this.preparedEffectsKey = effectsKey;
      this.preparedWaterRevision = waterRevision;
      this.preparedWaterDemand = waterDemand;
      this.preparedDecalDemand = decalDemand;
      this.preparedDepthDemand = depthDemand;
      this.preparedWidth = width;
      this.preparedHeight = height;
      this.preparedScale = output.scale;
      this.failure = undefined;
      return { path: "frameGraph" };
    } catch (error) {
      this.releaseGraph();
      // Cancellation belongs to the old loading owner. Validate before latching
      // a failure so a superseded build cannot poison its replacement.
      try { assertCurrent(); }
      catch (cancelled) { superseded = true; throw cancelled; }
      this.failure = error instanceof Error ? error.message : String(error);
      this.failedOutput = { ...this.output(camera), camera };
      throw new Error(`FrameGraph preparation failed: ${this.failure}`, { cause: error });
    } finally {
      if (!superseded) this.releaseReplacedGraphs();
    }
  }

  /** Ends the retains `prepareGraph` took on the prepared graphs its replacements replaced. */
  private releaseReplacedGraphs(): void {
    for (const release of this.replacedGraphs.splice(0)) release();
  }

  /** The materials' own encoding: linear half-float where an image-processing pass encodes for display, else display bytes. */
  private ownColorType(): number {
    return this.scene.imageProcessingConfiguration.applyByPostProcess ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
  }

  /**
   * An auxiliary view's offscreen colour and depth, reserved in the shared
   * ledger before the graph allocates them. Colour keeps the materials'
   * display or linear encoding; depth is sampleable for the water scene copy.
   */
  private declareOwnSceneTargets(graph: FrameGraph, width: number, height: number, samples: number) {
    const engine = this.scene.getEngine();
    const colorType = this.ownColorType();
    const lease = beginManagedRenderAllocation(engine, ownSceneBytes(width, height, colorType, samples));
    if (!lease) throw new Error("Capture scene targets exceed the shared rendering budget.");
    const target = (name: string, type: number, format: number) => graph.textureManager.createRenderTargetTexture(name, {
      size: { width, height },
      sizeIsPercentage: false,
      options: { createMipMaps: false, types: [type], formats: [format], samples, useSRGBBuffers: [false] },
    });
    const prefix = samples > 1 ? "Multisample" : this.auxiliary ? "Capture" : "Scaled";
    return {
      color: target(`${prefix} scene color`, colorType, Constants.TEXTUREFORMAT_RGBA),
      depth: target(`${prefix} scene Z`, Constants.TEXTURETYPE_FLOAT, Constants.TEXTUREFORMAT_DEPTH32_FLOAT),
      lease,
      committed: false,
      samples,
      colorType,
    };
  }

  /**
   * An auxiliary view's single-sample scene depth when no pass of its graph samples it, so its last writer discards it.
   * A pass names what it samples as a dependency: the graph reuses a texture's storage after its last dependent pass.
   */
  private unreadCaptureDepth(): InternalTexture | null {
    const textures = this.graph!.textureManager, handle = this.objects?.depthTexture;
    const depth = this.auxiliary && handle !== undefined && !textures.isBackbuffer(handle) ? textures.getTextureFromHandle(handle) : null;
    if (!depth || depth.samples !== 1) return null;
    const used = new Set<FrameGraphTextureHandle>();
    for (const task of this.graph!.tasks) for (const pass of [...task.passes, ...task.passesDisabled] as Partial<FrameGraphRenderPass>[]) {
      used.clear();
      pass.collectDependencies?.(used);
      for (const read of used) if (read !== pass.renderTargetDepth && !textures.isBackbuffer(read) && textures.getTextureFromHandle(read) === depth) return null;
    }
    return depth;
  }

  /** Charge the built graph's actual own-target allocations. */
  private commitOwnSceneTargets(): void {
    const own = this.ownScene;
    if (!own || own.committed) return;
    const textures = this.graph!.textureManager;
    const resource = (handle: FrameGraphTextureHandle, category: ManagedRenderCategory) => {
      const texture = textures.getTextureFromHandle(handle);
      if (!texture) throw new Error("Capture scene target is not allocated.");
      return managedRenderTextureResource(texture, category, { samples: own.samples, allocatedMipLevels: 1 });
    };
    own.lease.commit([resource(own.color, "sceneColor"), resource(own.depth, "depth")]);
    own.committed = true;
  }

  /** The Scene's effects plan as this view draws it: without screen effects for an auxiliary view that leaves them out. */
  private viewEffectsPlan(): SceneEffectsPlan | null {
    // Only the world's own view draws Pixel Art: a capture, a mirror or a preview of the Scene draws as without it.
    const settings = sceneRenderingSettings(this.scene);
    const plan = this.auxiliary ? settings.plainEffectsPlan : settings.effectsPlan;
    if (this.auxiliary?.seamless) return planForSeamlessView(plan);
    return this.auxiliary?.screenEffects === false ? planWithoutScreenEffects(plan) : plan;
  }

  /** The live settings key baked into the prepared graph's effect tasks. The
   * cached value only changes when updateSceneRenderingSettings runs, so a
   * steady-state frame compares strings without serializing the block. */
  private effectsKey(camera: Camera): string {
    return liveSceneEffectsKey(this.scene, camera);
  }

  /** Membership and style revisions update the fixed tasks in place. Only
   * activation, a group the task has no targets for becoming active, or an
   * attached-view change alters the graph structure. */
  private outlineMatches(): boolean {
    if (this.preparedOutlineView !== (this.outlineView?.planned ? this.outlineView : undefined)) return false;
    // Pixel Art built its game-pixel outlines, or its selection outline, only if the view had them then.
    const view = this.preparedOutlineView;
    if (this.pixelArt && view && ((drawsGameOutlines(view) && !this.pixelArt.gameOutlines) ||
      (view.plansGroup("selection") && !this.selectionOutlineTask))) return false;
    return (this.outlineTask?.coversActiveGroups() ?? true) && (this.selectionOutlineTask?.coversActiveGroups() ?? true);
  }

  /** Water-owned passes (scene copy, planar, FFT) are planned with the graph,
   * so a project Water quality change, or a change in scene-copy demand
   * (copy-sampling water added or removed, group clears, output), re-plans it.
   * Number compares per frame, with no allocation. */
  private waterMatches(camera: Camera): boolean {
    return this.preparedWaterRevision === sceneWaterQualityRevision(this.scene) &&
      this.preparedWaterDemand === waterSceneCopyDemand(this.scene, camera);
  }

  private splitMatches(): boolean {
    return this.preparedDecalDemand === sceneHasDecals(this.scene) && this.preparedDepthDemand === sceneHasDepthMaterials(this.scene);
  }

  /** Every camera-bound task of the prepared graph follows the frame's camera. */
  private assignCamera(camera: Camera): void {
    this.objects!.camera = camera;
    this.cull!.camera = camera;
    this.water?.setCamera(camera);
    this.decalSplit?.setCamera(camera);
    if (this.decalTask) this.decalTask.camera = camera;
    this.effectsGraph?.setCamera(camera);
  }

  private output(camera: Camera): SceneOutput {
    return this.readOutput(camera, emptyOutput());
  }

  private readOutput(camera: Camera, output: SceneOutput): SceneOutput {
    const target = camera.outputRenderTarget;
    const size = target?.getSize();
    const engine = this.scene.getEngine();
    output.width = size?.width ?? engine.getRenderWidth(true);
    output.height = size?.height ?? engine.getRenderHeight(true);
    // Only a scene view drawing into the backbuffer scales.
    output.scale = target || this.auxiliary ? 1 : sceneOutputScale(this.scene);
    output.color = target?.getInternalTexture() ?? null;
    output.depth = target?.depthStencilTexture ?? null;
    return output;
  }

  /** Whether the prepared graph was built for this exact output size, scale and attachments. */
  private outputMatches(output: SceneOutput): boolean {
    return this.preparedWidth === output.width && this.preparedHeight === output.height && this.preparedScale === output.scale &&
      // A seamless view stores each picture in the target its owner names, which its graph never imports.
      (this.auxiliary?.seamless !== undefined || (this.outputColor === output.color && this.outputDepth === output.depth));
  }

  /** `outputMatches` of `camera`'s output as it is now, which every frame asks twice: read into a kept object. */
  private outputCurrent(camera: Camera): boolean {
    const output = this.readOutput(camera, this.currentOutput), current = this.outputMatches(output);
    // It holds no target between frames.
    output.color = output.depth = null;
    return current;
  }

  /**
   * Runs a readiness probe and records the Effects it requests (`requestedEffects`), so the owner can tell its
   * own compiles from those of previews and thumbnails on the shared Engine. Ready ones leave the set.
   */
  private collectingEffects<T>(probe: () => T): T {
    const swaps = variantSwapCount();
    this.probeTolerated = variantSwapsTolerated();
    let result!: T;
    this.swapsNamed = false;
    try {
      this.swapsNamed = collectSwappingMeshes(this.swappingMeshes, () => {
        result = collectEffectRequests(this.scene.getEngine(), this.requestedEffects, probe);
      });
      return result;
    } finally {
      this.probeSwapped = variantSwapCount() !== swaps;
      for (const effect of this.requestedEffects) if (effect.isReady()) this.requestedEffects.delete(effect);
    }
  }

  /**
   * Set by the view once it draws steady frames: its readiness rounds then make the Effects they request first cold
   * (`variant-first-draws.ts`), strict ones included.
   */
  warmsVariants = false;

  /** One readiness round: hidden meshes whose every variant its passes probed is ready are revealed at its end. */
  private isReady(): boolean {
    const round = () => this.timedProbe(() => withFirstDrawRound(this.scene.getEngine(), this.warmsVariants,
      () => revealRound(() => successorRound(() => this.collectingEffects(() => this.probeReady())))));
    const scope = this.probeScope();
    this.scopedProbePassed = false;
    if (!scope) return round();
    if (scope.size === 0 && this.asksNothing()) {
      this.probeSwapped = false;
      this.scopedProbePassed = true;
      return true;
    }
    if (this.measureWork) this.scopedProbes += 1;
    if (!withReadinessProbeScope(scope, round)) return false;
    // A mark for any mesh made by the probe itself is not covered by it: the next probe asks them all.
    if (this.unscopedMark) {
      this.noteFailedProbe();
      return false;
    }
    if (verifiesScopedReadinessProbes() && !this.wholeProbeAgrees(round)) this.scopedMismatches += 1;
    this.scopedProbePassed = true;
    return true;
  }

  /**
   * Whether a steady frame leaves out the round of a probe limited to no mesh: its marks say that a particle effect began
   * or ended its preparation, or that the Scene's readiness checks changed. It passes over particle systems, so it asks
   * only the checks their owners did not mark as tolerated. The round also waited for what made no mark of its own: a
   * Model file still being read into the Scene (`getWaitingItemsCount`), a texture uploaded again in place, a pass's lost
   * program. Every frame was then held until that was done, though only because an effect had started: without a mark no
   * frame asks. Such a frame is drawn now. A swap that waits, or changed outlines, still run the round, and so does
   * verification, which compares it with a probe of every mesh. So do a load and a preparation: neither is a steady frame.
   */
  private asksNothing(): boolean {
    if (!variantSwapsTolerated() || this.variantSwaps || this.outlineDirtyFlag || verifiesScopedReadinessProbes()) return false;
    return readinessChecksPass(this.scene);
  }

  /**
   * Verification: a probe of every mesh right after a scoped one that passed must pass too and ask the Engine for no
   * Effect. One it creates is a variant the scoped probe left uncompiled; one it asks for again is a mesh outside the
   * scope whose variant changed, even to an Effect the Engine held. One that returns the Effect the asking sub-mesh
   * already draws with in that pass changed no variant (a dirty flag the scoped probe left unread, as a scrolled texture
   * matrix sets): it is counted as idle (`scopedReadinessIdleRequests`), not as a disagreement. A scoped probe that
   * found a swap pending left a variant unadopted, which every probe asks for again: then only a new Effect counts. The
   * first disagreements say which of the three it was, with the reasons marked for the scoped probe and the Effects the
   * whole probe asked for (`scopedReadinessMismatchCauses`).
   */
  private wholeProbeAgrees(round: () => boolean): boolean {
    const engine = this.scene.getEngine();
    const swapped = this.probeSwapped;
    const effects = compiledEffectCount(engine);
    const describes = this.scopedMismatchCauses.length < MAX_SCOPED_MISMATCH_CAUSES;
    const reasons = describes ? [...this.markedReasons].join("+") : "";
    const scoped = describes ? this.scopedMeshes.size : 0;
    const named: string[] | undefined = describes ? [] : undefined;
    let passed = false;
    const { requests: asked, idle } = countEffectRequests(engine, () => { passed = round(); }, named);
    this.scopedIdleRequests += idle;
    const requests = asked - idle;
    const compiled = compiledEffectCount(engine) - effects;
    const agrees = passed && compiled === 0 && (swapped || requests === 0);
    if (!agrees && named) {
      const what = !passed ? "the whole probe failed" : compiled ? `the whole probe compiled ${compiled}` : `the whole probe asked for ${requests}`;
      this.scopedMismatchCauses.push(`${what} after ${reasons || "no reason"} (${scoped} scoped)${named.length ? `: ${named.join("; ")}` : ""}`);
    }
    return agrees;
  }

  /**
   * The meshes the next probe may be limited to, or undefined for all of them. Only a world view's steady frame is
   * limited, or any probe of a view that asked for it (`scopedStrictProbes`: a Scene Layer); another probe that
   * tolerates no swap asks every mesh. Only when every mark since the last passing probe named its meshes, and every
   * swap that probe left pending is in the scope: a hidden mesh outside it would be revealed by no round.
   */
  private probeScope(): ReadonlySet<AbstractMesh> | undefined {
    if (this.unscopedMark || (this.variantSwaps && !(this.swapsScoped && variantSwapsTolerated()))) return undefined;
    return variantSwapsTolerated() || this.scopedStrictProbes ? this.scopedMeshes : undefined;
  }

  /** `candidates` narrowed to what a seeded spatial geometry pass draws, so its probe compiles no variant it never draws. */
  private seededGeometryObjects(candidates: FrameGraphObjectList): FrameGraphObjectList {
    return probeObjects(this.seededProbeList, candidates,
      this.effectsGraph?.spatial?.reflections ? isWorldMeshReflectionsMayNeed : isWorldMeshSceneDepthLacks);
  }

  private probeReady(): boolean {
    this.strictChecks += 1;
    this.noteStrictProbe();
    const cameras = this.scene.activeCameras;
    const objectList = this.objects!.objectList;
    const geometry = this.postProcessGraph?.geometryTask;
    const geometryObjects = geometry?.objectList;
    const spatial = this.effectsGraph?.spatial?.geometry;
    const spatialObjects = spatial?.objectList;
    const lights = this.scene.lights;
    const probeLights = this.probeLights ?? [];
    const probeFlags = this.probeFlags ?? [];
    this.probeLights = this.probeFlags = undefined;
    for (let index = 0; index < lights.length; index += 1) {
      probeLights[index] = lights[index]!;
      probeFlags[index] = lights[index]!.shadowEnabled;
    }
    probeLights.length = probeFlags.length = lights.length;
    try {
      // The previous frame's culled list may omit a newly visible mesh. Probe
      // all current candidates before presenting; culling itself never draws.
      this.objects!.objectList = this.cull!.objectList;
      if (geometry) geometry.objectList = probeObjects(this.postProcessProbeList, this.cull!.objectList, isWorldMesh);
      if (spatial) spatial.objectList = spatial.seed ? this.seededGeometryObjects(this.cull!.objectList) : this.cull!.objectList;
      this.water?.beginProbe(this.cull!.objectList);
      this.decalSplit?.beginProbe(this.cull!.objectList);
      const passed = withSceneReadinessState(this.scene, () => {
        const camera = this.objects!.camera;
        // Keep scene-owned camera/material/pass readiness alongside the task's
        // own render-pass variants, without waiting on unrelated Engine effects.
        this.scene._activeCamera = camera;
        this.scene.getEngine().currentRenderPassId = camera.renderPassId;
        const sources = this.outlineView?.sourceRevision ?? 0;
        // An auxiliary view's own passes are its readiness; the scene view gates the scene.
        // The shadow task's probe below asks the maps it binds; the scene probe leaves them to it.
        const shadows = this.shadows;
        const cameraReady = this.auxiliary ||
          isSceneFrameReady(this.scene, [], this.water || this.late ? this.skipLateOnly : undefined, shadows && ((map) => shadows.probesMap(map)));
        // The scene probe above decides about particle systems; the passes' own particle checks would hold a steady
        // frame for a spawned system that is still preparing, which draws nothing until it is ready.
        const ready = withSteadyParticleChecks(this.scene, () => this.graphReady()) && cameraReady;
        // A mask admitting an instance source late dirties attributes that the
        // earlier probes already accepted; the next probe sees the final state.
        return ready && (this.outlineView?.sourceRevision ?? 0) === sources;
      });
      if (!passed) this.noteFailedProbe();
      return passed;
    } finally {
      this.decalSplit?.endProbe();
      this.water?.endProbe();
      this.objects!.objectList = objectList;
      if (geometry && geometryObjects) geometry.objectList = geometryObjects;
      if (spatial && spatialObjects) spatial.objectList = spatialObjects;
      // ObjectRenderer's shadow toggles also lack finally around readiness
      // hooks. The common guard owns camera/matrices/UBO/Engine state.
      restoreCameras(this.scene, cameras);
      for (let index = 0; index < probeLights.length; index += 1)
        probeLights[index]!.shadowEnabled = probeFlags[index]!;
      probeLights.length = probeFlags.length = 0;
      this.probeLights = probeLights;
      this.probeFlags = probeFlags;
    }
  }

  /**
   * Babylon 9.40's FrameGraph.isReady: its render context's copy effects, then
   * each task in order. Babylon stops at the first unready task, so a pass would
   * start linking only once every earlier pass is ready; while the compile-ahead
   * budget lasts (parallel-compile drivers only), the later tasks are probed too,
   * and their own scans request ahead in turn. Only the in-order result counts.
   */
  private graphReady(): boolean {
    const graph = this.graph!;
    const engine = this.scene.getEngine();
    const context = (graph as unknown as FrameGraphContextInternals)._renderContext;
    if (typeof context?._isReady !== "function")
      throw new Error("Unsupported Babylon frame graph readiness layout: _renderContext._isReady is missing.");
    let ready = context._isReady();
    if (!ready) noteReadinessBlocker(() => "the frame graph's copy effects");
    for (const task of graph.tasks) {
      if (ready) {
        ready = task.isReady();
        if (!ready) noteReadinessBlocker(() => `task "${task.name}"`);
      } else if (compileAheadBudget(engine) > 0) task.isReady();
      else break;
    }
    return ready;
  }

  /**
   * A changed shadow set (a map allocated, released or moved, or changed during the last frame) needs no new tasks:
   * the next probe binds it to the receivers, and a steady frame keeps drawing while a new map's casters compile.
   */
  private restaleChangedShadows(): void {
    if (this.shadows?.needsPreparation()) this.markReadinessDirty("shadowRestale");
  }

  /** Re-probe what the pending invalidations stale: the whole graph, or only the outline task. */
  private probeDirty(): boolean {
    if (this.swapsStillPending()) return false;
    if (!this.readinessDirty) return true;
    if (this.readinessDirtyFlag) {
      if (!this.isReady()) return false;
      this.markGraphProbed();
    } else {
      if (!this.isOutlineReady()) return false;
      this.outlineDirtyFlag = false;
    }
    return true;
  }

  /**
   * The outline task's own passes and programs, for a change that touches
   * nothing else the graph draws. Unlike isReady it neither probes the scene's
   * meshes, lights and shadows nor rebuilds a material variant; groups whose
   * members were already probed are skipped.
   */
  private isOutlineReady(): boolean {
    return this.collectingEffects(() => this.probeOutlineReady());
  }

  private probeOutlineReady(): boolean {
    const task = this.outlineTask;
    if (!task && !this.selectionOutlineTask) return true;
    this.outlineChecks += 1;
    const cameras = this.scene.activeCameras;
    const lights = this.scene.lights;
    const probeLights = this.probeLights ?? [];
    const probeFlags = this.probeFlags ?? [];
    this.probeLights = this.probeFlags = undefined;
    for (let index = 0; index < lights.length; index += 1) {
      probeLights[index] = lights[index]!;
      probeFlags[index] = lights[index]!.shadowEnabled;
    }
    probeLights.length = probeFlags.length = lights.length;
    try {
      const ready = withSceneReadinessState(this.scene, () => {
        const camera = this.objects!.camera;
        this.scene._activeCamera = camera;
        this.scene.getEngine().currentRenderPassId = camera.renderPassId;
        // Both, so each starts its own compiles.
        const selectionReady = this.selectionOutlineTask?.isReadyAfterOutlineChange() ?? true;
        return (task?.isReadyAfterOutlineChange() ?? true) && selectionReady;
      });
      // A mask admitting an instance source late changes the scene's own draw state.
      if (this.outlineView && this.outlineView.sourceRevision !== this.probedOutlineSources) {
        this.markReadinessDirty("outline");
        return false;
      }
      return ready;
    } finally {
      // Same guard as isReady: readiness hooks must not leak camera or light state.
      restoreCameras(this.scene, cameras);
      for (let index = 0; index < probeLights.length; index += 1)
        probeLights[index]!.shadowEnabled = probeFlags[index]!;
      probeLights.length = probeFlags.length = 0;
      this.probeLights = probeLights;
      this.probeFlags = probeFlags;
    }
  }

  private syncSceneInputs(): void {
    if (this.outlineTask) this.outlineTask.camera = this.objects!.camera;
    if (this.selectionOutlineTask) this.selectionOutlineTask.camera = this.objects!.camera;
    const clearColor = this.scene.clearColor;
    // Decoded here: the clear task's own conversion is a 2.2 power, whatever curve the Engine encodes with.
    if (this.linearClearColor) clearColor.toLinearSpaceToRef(this.linearClearColor, this.scene.getEngine().useExactSrgbConversions);
    this.clear!.color = this.linearClearColor ?? clearColor;
    this.clear!.clearColor = this.scene.autoClear;
    this.clear!.clearDepth = this.scene.autoClearDepthAndStencil;
    this.clear!.clearStencil = this.scene.autoClearDepthAndStencil;
    // Reference the live scene arrays; membership changes do not rebuild tasks.
    // An auxiliary view draws its owner's candidates (no editor helpers); a Scene Layer its drawable meshes, which the
    // cull reads again as it runs.
    const objects = this.auxiliary?.objects;
    this.sceneObjects.meshes = objects?.meshes ?? admittedSceneMeshes(this.scene) ?? layerDrawableMeshes(this.scene) ?? this.scene.meshes;
    this.sceneObjects.particleSystems = objects?.particleSystems ?? admittedSceneParticles(this.scene) ?? this.scene.particleSystems;
    this.cull!.objectList = this.sceneObjects;
    this.objects!.objectList = this.cull!.outputObjectList;
    this.water?.syncInputs();
    const geometry = this.postProcessGraph?.geometryTask;
    this.cull!.publishesPostProcess = !!geometry;
    if (geometry) {
      geometry.objectList = this.cull!.postProcessObjectList;
      geometry.camera = this.objects!.camera;
    }
    const spatialGeometry = this.effectsGraph?.spatial?.geometry;
    this.cull!.publishesWorld = !!spatialGeometry;
    if (spatialGeometry) {
      spatialGeometry.objectList = this.cull!.worldObjectList;
      spatialGeometry.camera = this.objects!.camera;
    }
  }

  private releasePostProcessOwner(): void {
    try {
      if (this.postProcessOwner) {
        this.postProcessOwner.dispose();
        this.postProcessRetirement.add(this.postProcessOwner);
        this.postProcessOwner = undefined;
      }
    }
    catch (error) { this.cleanupFailure = error; throw error; }
  }

  private releaseGraph(): void {
    try { this.releaseGraphResources(); }
    catch (error) { this.cleanupFailure = error; throw error; }
  }

  private releaseGraphResources(): void {
    this.admittedCamera = undefined;
    // Babylon FrameGraph.clear/dispose reset tasks without disposing their
    // ObjectRenderer, OIT renderer and render-pass resources.
    this.postProcessOwner?.clearGraph();
    const { graph, postProcessGraph, effectsGraph, outlineTask, selectionOutlineTask, outputCopy, objects, shadows, clear, cull, water, ownScene, decalSplit, decalTask, late } = this;
    // Only a compiled program of a prepared graph: one still linking, or one that failed, is nobody's to keep.
    if (!this.disposed && effectsGraph && this.preparedEffectsKey !== undefined)
      for (const [outline, effect] of effectsGraph.displayColorPrograms)
        if (effect.isReady()) this.keepDisplayColorProgram(this.preparedEffectsKey, outline, effect);
    // Once the graph has freed its textures (a throw before that keeps the reservations): before anything awaits, so what
    // the view builds next has their room, whatever program of these tasks still links.
    const releaseTargets = () => {
      postProcessGraph?.releaseTargets();
      effectsGraph?.spatial?.releaseTargets();
      outlineTask?.releaseTargets();
      selectionOutlineTask?.releaseTargets();
      water?.releaseTargets();
      late?.releaseTargets();
      ownScene?.lease.release();
    };
    const release = () => {
      postProcessGraph?.disposeTasks();
      effectsGraph?.disposeTasks();
      // Unregisters the transparent pass id together with the tasks that used it.
      water?.disposeTasks();
      outlineTask?.dispose();
      selectionOutlineTask?.dispose();
      outputCopy?.dispose(); objects?.dispose(); shadows?.dispose(); clear?.dispose(); cull?.dispose();
      // The decal split's transparent pass is an object renderer too (its OIT renderer's quad, its scene uniform buffer
      // and render pass ids); undisposed, each rebuild of a view with decals kept one for the session.
      decalSplit?.dispose(); decalTask?.dispose();
      late?.disposeTasks();
      graph?.dispose();
      releaseTargets();
      if (graph) releaseSceneFrameGraph(this.scene, graph);
      if (postProcessGraph) this.postProcessRetirement.add(postProcessGraph);
      if (effectsGraph) this.postProcessRetirement.add(effectsGraph);
      void postProcessGraph?.releaseAfterGraphDisposal().catch((error: unknown) => { this.cleanupFailure = error; });
      void effectsGraph?.spatial?.releaseAfterGraphDisposal().catch((error: unknown) => { this.cleanupFailure = error; });
      void outlineTask?.releaseAfterGraphDisposal().catch((error: unknown) => { this.cleanupFailure = error; });
      if (outlineTask) this.postProcessRetirement.add(outlineTask);
      void selectionOutlineTask?.releaseAfterGraphDisposal().catch((error: unknown) => { this.cleanupFailure = error; });
      if (selectionOutlineTask) this.postProcessRetirement.add(selectionOutlineTask);
      if (water) this.postProcessRetirement.add(water);
      void water?.releaseAfterGraphDisposal().catch((error: unknown) => { this.cleanupFailure = error; });
      void late?.releaseAfterGraphDisposal().catch((error: unknown) => { this.cleanupFailure = error; });
    };
    const retained = graph && this.retainedGraphs.get(graph);
    if (retained && !this.disposed) {
      // Replaced, the graph never executes again, and the view keeps its last image without it: its passes' render
      // targets and every texture it allocated go now, so the replacement allocates into their room instead of beside
      // them. Its tasks, and the Effects their draw wrappers and passes hold, stay until the retain ends, so the
      // replacement's identical programs come from the Effect cache instead of compiling again.
      graph.clear();
      releaseTargets();
      retained.release = release;
    } else release();
    this.postProcessGraph = undefined;
    this.effectsGraph = undefined;
    this.outlineTask = undefined;
    this.selectionOutlineTask = undefined;
    this.pixelArt = undefined;
    this.outlineDirtyFlag = false;
    this.preparedOutlineView = undefined;
    this.preparedEffectsKey = undefined;
    this.preparedWaterRevision = -1;
    this.preparedWaterDemand = -1;
    this.water = undefined;
    this.preparedDecalDemand = false;
    this.preparedDepthDemand = false;
    this.late = undefined;
    this.decalSplit = undefined;
    this.decalTask = undefined;
    this.ownScene = undefined;
    this.outputCopy = undefined;
    this.objects = undefined;
    this.shadows = undefined;
    this.clear = undefined;
    this.cull = undefined;
    this.graph = undefined;
    this.outputColor = this.outputDepth = null;
    this.preparedWidth = this.preparedHeight = 0;
    this.preparedScale = 1;
  }
}

/** A view's own scene colour and depth, at `samples` per pixel. */
function ownSceneBytes(width: number, height: number, colorType: number, samples: number): number {
  return renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type: colorType, samples }) +
    renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT, type: Constants.TEXTURETYPE_FLOAT, samples });
}

/**
 * Waits up to `timeoutMs`, waking early as soon as any pending `Effect` finishes compiling or errors.
 * All listeners and the fallback timer are cleaned up unconditionally on settle.
 */
function waitForEffectsOrTimeout(effects: readonly Effect[], timeoutMs: number): Promise<void> {
  if (effects.length === 0) return new Promise<void>((resolve) => setTimeout(resolve, timeoutMs));
  for (const effect of effects) {
    if (effect.isReady() || effect.isDisposed || effect.getCompilationError()) return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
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
    const timer = setTimeout(finish, timeoutMs);
    for (const effect of effects) {
      const onCompile = effect.onCompileObservable?.addOnce(finish);
      if (onCompile) cleanups.push(() => effect.onCompileObservable?.remove(onCompile));
      const onError = effect.onErrorObservable?.addOnce(finish);
      if (onError) cleanups.push(() => effect.onErrorObservable?.remove(onError));
    }
  });
}
