import { refreshJoystick2DMaterials } from "./joystick2d-mesh";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Material } from "@babylonjs/core/Materials/material";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { applyMaterialBounds } from "./material-bounds";
import { renewBuildOrder, sortBuiltSince } from "./mesh-build-order";
import { pooledLeafOf, setDrawnMaterial } from "./pooled-visuals";
import { isPoolMember } from "./instance-pool";
import { withNetMaterialChanges } from "./material-change-batch";
import { componentTurnedOff, editorButtonMaterial } from "./scene-visual-classify";
import {
  DEFAULT_SORTING_LAYERS, componentRenderTransformOf, isIdentityRenderTransform, isOverlaySlotBoxClass, normalizeOverlayLayoutSlot, overlayActorRootBox, overlayNamedSlotComponent, POST_PROCESSING_PANEL_CLASS_ID,
  overlayInheritedOpacity, overlayPaintOrder, serializedOverlayOpacityActor, supportsOverlayVisualStyle, resolveOverlayLayout, type OverlayLayoutCanvas, type OverlayLayoutOptions,
  isUIControl2DClass, OVERLAY_SURFACE_SIZE, UI_CONTROL_2D_MATERIAL_KEYS, waterKindForClass,
} from "@haptic/core";
import { renderLayoutWorldMatrix, setNodeRenderTransform, type RenderTransformBoxFollow } from "./render-transform";
import { editorOverlayLayoutOptions } from "./text2d-layout-fonts";
import { applyEditorLayoutClips } from "./overlay-layout-render";
import { overlayPaintKeysByName, sceneOverlayPaintOrder } from "./overlay-paint-order";
import { replaceOverlayInheritedOpacity } from "./overlay-visual-style";
import { acceptsUserInterfaceMaterial, restoreUserInterfaceFallback } from "./user-interface-material";
import { samePose } from "./scene-transform-edit";
import type {
  SerializedActor,
  SerializedComponent,
  SerializedScene,
} from "@haptic/core";
import type { RenderScheduler } from "./render-scheduler";
import {
  ownedVisualTexturePreparation,
  installModelSources,
  installTextureBytes,
  meshAssetKeys,
  modelAssetFingerprint,
  modelSlotFingerprint,
  PayloadFingerprints,
  refreshAlbedoTextures,
  type MeshAssetContext,
} from "./mesh-assets";
import { changedMeshAssets, draws2DText, drawsChangedAsset } from "./mesh-asset-changes";
import { applyModelMaterialSlots } from "./model-preview";
import { beginSlotModelAnimLoad, isEditorModelPlaceholder, type ModelAnimLoadBinding } from "./glb-anim";
import {
  actorIdFromMeshName,
  actorVisualFingerprint,
  applyActorTransform,
  applyActorComponentSorting,
  applyAuthoredActorMaterialInstances,
  applyComponentChildTransforms,
  createActorMesh,
  EDITOR_ACTOR_MESH_PREFIX,
  isOtherEditorVisual,
  editorComponentMeshName,
  editorMeshName,
  editorModelLoadTarget,
  modelMeshComponentsOf,
  freezeStaticActorWorldMatrix,
  isEditorActorOrigin,
  SceneActorIndex,
  syncMeshCollisionDashes,
  syncEditorCablePreviews,
  visualMeshesOfActorRoot,
} from "./scene-loader";
import { syncAuthoredIlluminationSteps } from "./scene-illumination";
import { findSceneReflectionProbes } from "./reflection-probes";
import { runSceneWork, type SceneWorkOptions } from "./scene-work";
import { applyEditorBillboardFromActor } from "./editor-billboard";
import { isColliderVisualMesh, isColliderVisualTree } from "./collider-visual";
import { visualMeshes } from "./visual-meshes";
import { isTilemapChunkMesh } from "./tilemap-mesh";
import { isLayoutBoxPlane, patchTilemapComponentMesh } from "./scene-component-mesh";
import { currentTilemap, normalizeTilemapPayload, type TilemapPayload } from "@haptic/assets";
import { BitmapAllocationLimitError, rasterizedGlyphGeneration } from "./text2d-bitmap";
import { refreshText2DMaterials, text2DBitmapBytes } from "./text2d-mesh";
import { refreshUIControl2DMaterials } from "./ui-controls2d-mesh";
import { rebindWaterMeshMaterial } from "./water-mesh";
import { waterVariantBase } from "./material-compiler";
import { pruneEditorCables } from "./cable-mesh";
import { authoredMaterialInstancePreparation } from "./authored-material-instance";
import type { NativePreparationPriority } from "./native-preparation";
import { updateLandscapeMesh } from "./landscape-mesh";
import { applyFoliageDistances, refreshFoliageMaterials, showEveryFoliageCell } from "./foliage-mesh";

export type EditorSceneSyncOptions = {
  resolveMaterial?: MeshAssetContext["resolveMaterial"];
  releaseMaterialInstance?: MeshAssetContext["releaseMaterialInstance"];
  validateMaterialParameter?: MeshAssetContext["validateMaterialParameter"];
  /** Preview maintenance yields native model preparation to active gameplay. */
  preparationPriority?: NativePreparationPriority;
  /** Fired after meshes/materials are bound so overlays can re-apply. */
  onAfterApply?: () => void;
  /** Editor views: a Layer Component's preview of its source (`EditorLayerPreviews.texture`). */
  layerPreviewTexture?: MeshAssetContext["layerPreviewTexture"];
};

/** The Materials a refresh covers: the actors using these guids, or every actor (`null`). */
type MaterialScope = ReadonlySet<string> | null;

function mergeMaterialScopes(current: MaterialScope | undefined, next: MaterialScope): MaterialScope {
  if (current === undefined) return next;
  if (current === null || next === null) return null;
  return new Set([...current, ...next]);
}

/** Component classes whose authored pose is synced by `syncAuthoredIlluminationSteps`. */
const ILLUMINATION_POSE_COMPONENTS = new Set([
  "LightComponent",
  "HemisphericFillLightComponent",
  "AreaRectLightComponent",
  "Light2DComponent",
  "CameraComponent",
  "ReflectionProbeComponent",
  "MirrorComponent",
  "PortalComponent",
  "RenderTargetCaptureComponent",
  "SpriteComponent",
  "ColliderComponent",
  "TilemapComponent",
]);

function actorAffectsIlluminationOnMove(actor: SerializedActor): boolean {
  for (const component of actor.components) {
    if (ILLUMINATION_POSE_COMPONENTS.has(component.classId)) return true;
  }
  return false;
}

/**
 * Applies scene document edits to the Babylon editor scene incrementally, so a
 * gizmo drag touches one mesh instead of rebuilding the scene, and marks the
 * viewport dirty for the render-on-demand loop (engineplan §2.4).
 */
export class EditorSceneSync {
  private readonly meshes = new Map<string, Mesh>();
  /** Per actor, the meshes `applyRenderTransforms` gave a render transform. */
  private readonly renderTransformNodes = new Map<string, Set<Mesh>>();
  /**
   * Each registered actor root with its actor id and its place in `meshes`'
   * insertion order, so a root's child actors are found through Babylon's own
   * child list rather than by visiting every root. See `registerActorMesh`.
   */
  private readonly rootEntries = new Map<Mesh, { actorId: string; rank: number }>();
  private nextRootRank = 0;
  /**
   * What each actor's visual was built from: its fingerprint, its actor for the assets it draws, and the
   * `rasterizedGlyphGeneration` its texts drew. A visual without an entry is rebuilt by the next apply.
   */
  private readonly builtVisuals = new Map<string, { kind: string; actor: SerializedActor; glyphs: number }>();
  private readonly rejectedVisuals = new Map<string, string>();
  private readonly pendingVisuals = new Map<string, Mesh>();
  private readonly pendingTextureLoads = new Set<Promise<void>>();
  /** Model loads not yet settled; finished and failed ones stay in `slotAnimLoads` for readiness. */
  private readonly modelLoadsInFlight = new Set<Promise<void>>();
  private applyGeneration = 0;
  private pendingApply: AbortController | null = null;
  private realization: Promise<void> | null = null;
  private applyingScene: SerializedScene | null = null;
  private materialRefreshGeneration: number | null = null;
  /** What the refresh owed once the running apply completes covers (see `refreshMaterialScope`). */
  private owedMaterialRefresh: MaterialScope | undefined;
  private materialsRefreshable = false;
  private materialRefreshTurn = false;
  /** What the publications after a turn's first cover, refreshed together once the turn ends. */
  private deferredMaterialRefresh: MaterialScope | undefined;
  /**
   * The Material guids each actor's last binding resolved, and the actors that
   * resolved each guid, so a Material that finished compiling rebinds only its
   * users (see `actorsToRefresh`). Maintained by `recordMaterialUses`.
   */
  private readonly actorMaterials = new Map<string, Set<string>>();
  private readonly materialActors = new Map<string, Set<string>>();
  private materialSession: { actorId: string; found: Set<string> } | null = null;
  private disposed = false;

  private readonly scene: Scene;
  private readonly scheduler?: Pick<RenderScheduler, "invalidate">;
  private readonly resolveMaterial?: MeshAssetContext["resolveMaterial"];
  private readonly releaseMaterialInstance?: MeshAssetContext["releaseMaterialInstance"];
  private readonly validateMaterialParameter?: MeshAssetContext["validateMaterialParameter"];
  private readonly onAfterApply?: () => void;
  private readonly preparationPriority?: NativePreparationPriority;
  private readonly constructionMaterials = new WeakMap<AbstractMesh, Material | null>();
  private sortingLayers: string[] = [...DEFAULT_SORTING_LAYERS];
  /** The live actors of the last apply, in document order: the order their visuals were built in. */
  private liveOrder: readonly string[] = [];
  /** An apply that moves kept visuals to a new build order has begun and not finished (`reorderedActors`). */
  private buildOrderOwed = false;
  private assets: MeshAssetContext | undefined;
  private readonly layerPreviewTexture: MeshAssetContext["layerPreviewTexture"];
  /** Remembers the serialized Sprite, Tilemap, Tileset and Water payloads by revision, across installs. */
  private readonly payloadFingerprints = new PayloadFingerprints();
  /** `meshAssetKeys(this.assets)`, kept with the assets. */
  private assetKeys = meshAssetKeys(undefined);
  private lastModelFingerprint: string | null = null;
  /** Advances with every install that changed something, after which a rejected visual is tried again. */
  private assetRevision = 0;
  /**
   * Open Tilemap documents shown as edited (`setLiveTilemap`), by guid: their
   * working content and the revision it carries. An install takes them over
   * a collected payload of another revision, so a collection that ran during
   * an edit never shows the map as it was.
   */
  private readonly liveTilemaps = new Map<string, { content: unknown; revision?: string }>();
  /** A live edit changed `assets` since their keys were taken; the next install takes them again first. */
  private assetKeysStale = false;
  /** Live edits that arrived during a realization, applied once it completes. */
  private liveTilemapsOwed = new Set<string>();
  private lastModelSlotKey = "";
  /** An install changed what some visuals draw, and no apply has completed since. */
  private assetsNeedRebuild = false;
  private lastScene: SerializedScene | null = null;
  /** The actors of the Scene applied last, or being applied, for what one of them says of another. */
  private actorIndex: SceneActorIndex | undefined;
  /** The Scene Layer tab's Preview Size (`setOverlayCanvas`); null lays the layer out on its canvas. */
  private overlayCanvas: OverlayLayoutCanvas | null = null;
  private lastSceneActors: { actors: SerializedActor[]; length: number; byId: Map<string, SerializedActor> } | null = null;
  /** The elements Size to Content sized in the last applied layout (`OverlayLayoutResult.contentSized`). */
  private lastContentSized: ReadonlySet<string> = new Set();
  private stealActiveCamera = false;
  private restoreCamera: Camera | null = null;
  private drawMeshCollision = false;
  private selectedActorIds = new Set<string>();
  private selectedComponentIds = new Set<string>();
  private modelLoadSlot = 0;
  private readonly modelLoadBinding: ModelAnimLoadBinding = {
    slotAnimEpoch: new Map<number, number>(),
    slotPoseClips: new Map(),
    slotAnimLoads: new Map<number, Promise<void>>(),
  };

  constructor(
    scene: Scene,
    scheduler?: Pick<RenderScheduler, "invalidate">,
    options?: EditorSceneSyncOptions,
  ) {
    this.scene = scene;
    // Editor views show every foliage cell: distances apply in Play.
    showEveryFoliageCell(scene);
    this.scheduler = scheduler;
    this.resolveMaterial = options?.resolveMaterial;
    this.releaseMaterialInstance = options?.releaseMaterialInstance;
    this.validateMaterialParameter = options?.validateMaterialParameter;
    this.onAfterApply = options?.onAfterApply;
    this.preparationPriority = options?.preparationPriority;
    this.layerPreviewTexture = options?.layerPreviewTexture;
  }

  /** The assets this sync realizes with (installed by its last load), for views that draw the same content elsewhere. */
  meshAssets(): MeshAssetContext | undefined {
    return this.assets;
  }

  /** Ordered sorting layers from project settings, back to front. */
  setSortingLayers(layers: readonly string[]): void {
    const next = layers.length > 0 ? [...layers] : [...DEFAULT_SORTING_LAYERS];
    if (JSON.stringify(next) === JSON.stringify(this.sortingLayers)) return;
    this.sortingLayers = next;
    if (this.lastScene) this.apply(this.lastScene);
  }

  /**
   * Swap sprite/tilemap/model bytes. Returns true when the visuals that draw a
   * changed asset were disposed and rebuilt; the others keep their meshes.
   * Equivalent payloads (new Maps, same guids/sizes) are a no-op so a gizmo
   * transform commit does not drop selection.
   */
  setMeshAssets(assets: MeshAssetContext | undefined, options?: { deferApply?: boolean; onReapplyDeferred?: () => void }): boolean {
    const change = this.installAssets(assets);
    if (change.reapply && this.lastScene) {
      if (options?.deferApply) options.onReapplyDeferred?.();
      else this.apply(this.lastScene);
    }
    return change.rebuild;
  }

  /**
   * Swap the stored encoding (PNG to KTX2) of installed Textures whose pixels,
   * sampler and settings did not change, without rebuilding any mesh. Owned
   * albedo bindings take a successor lease that replaces the working one once
   * ready, and Materials re-resolve through the library, which keeps the
   * previous generation until its replacement compiles. `textureBytes` is the
   * complete installed map: later `setMeshAssets` calls compare against it, so
   * an install carrying the same bytes stays a no-op.
   */
  replaceTextureEncodings(textureBytes: NonNullable<MeshAssetContext["textureBytes"]>, guids: readonly string[]): void {
    if (this.disposed || !this.assets) return;
    const assets: MeshAssetContext = { ...this.assets, textureBytes };
    this.assets = assets;
    this.assetKeys = meshAssetKeys(assets, this.payloadFingerprints);
    this.assetRevision += 1;
    const changed = new Set(guids);
    const pending: Promise<void>[] = [];
    for (const root of this.meshes.values()) {
      if (!root.isDisposed()) pending.push(...refreshAlbedoTextures(root, assets, changed));
    }
    this.refreshMaterials();
    this.scheduler?.invalidate("asset");
    // A successor publishes when its upload is ready, which no scene event announces.
    if (pending.length > 0) {
      void Promise.allSettled(pending).then(() => {
        if (!this.disposed && !this.scene.isDisposed) this.scheduler?.invalidate("asset");
      });
    }
  }

  private installAssets(assets: MeshAssetContext | undefined): { rebuild: boolean; reapply: boolean } {
    if (assets) assets = this.withLiveTilemaps({
      ...assets,
      modelSources: installModelSources(assets),
      textureBytes: installTextureBytes(assets.textureBytes),
      fontMsdfPng: installTextureBytes(assets.fontMsdfPng),
    });
    if (this.assetKeysStale) {
      // What the viewport shows since live edits, so an install of the same content changes nothing.
      this.assetKeysStale = false;
      this.assetKeys = meshAssetKeys(this.assets, this.payloadFingerprints);
    }
    // Serialize the sprite, tilemap, tileset and water payloads once per install,
    // and not at all when the host reports their revisions unchanged.
    const keys = meshAssetKeys(assets, this.payloadFingerprints);
    const change = changedMeshAssets(this.assetKeys, keys, assets);
    const modelFingerprint = modelAssetFingerprint(assets);
    const slotKey = modelSlotFingerprint(assets?.modelPayloads);
    const layers = assets?.sortingLayers
      ? [...(assets.sortingLayers.length > 0 ? assets.sortingLayers : DEFAULT_SORTING_LAYERS)]
      : this.sortingLayers;
    // A host registers its Fonts before it installs assets, but an edit can have built a text before its face loaded.
    const glyphs = rasterizedGlyphGeneration();
    const stale = [...this.builtVisuals].filter(([, built]) =>
      (change && drawsChangedAsset(built.actor, change)) || (built.glyphs !== glyphs && draws2DText(built.actor)));
    for (const [actorId] of stale) this.builtVisuals.delete(actorId);
    const rebuild = stale.length > 0;
    const reapply = rebuild || change !== null || modelFingerprint !== this.lastModelFingerprint || slotKey !== this.lastModelSlotKey || JSON.stringify(layers) !== JSON.stringify(this.sortingLayers);
    this.assetsNeedRebuild ||= rebuild;
    if (reapply) this.assetRevision += 1;
    this.assets = assets;
    this.sortingLayers = layers;
    this.assetKeys = keys;
    this.lastModelFingerprint = modelFingerprint;
    this.lastModelSlotKey = slotKey;
    return { rebuild, reapply };
  }

  /**
   * Show an open Tilemap document's working content (or stop, with `null`),
   * without a Scene rebuild: each actor drawing that Tilemap rebuilds only
   * the chunk meshes whose cells changed, and only an edit to what every chunk
   * draws with (tile size, chunk size, Tilesets, layers) rebuilds that actor's
   * visual. `revision` names the content as the host's payload revisions do,
   * so the next install of the same content is no change. A Tilemap no actor
   * of the installed assets draws waits for an install. Play, Simulate and
   * Preview Build never come here.
   */
  setLiveTilemap(guid: string, content: unknown | null, revision?: string): void {
    if (this.disposed) return;
    if (content === null) {
      this.liveTilemaps.delete(guid);
      this.liveTilemapsOwed.delete(guid);
      return;
    }
    this.liveTilemaps.set(guid, { content, revision });
    if (this.applyingScene || this.pendingApply) {
      this.liveTilemapsOwed.add(guid);
      return;
    }
    this.applyLiveTilemap(guid);
  }

  /** `assets` with each live Tilemap's content over a collected payload of another revision. */
  private withLiveTilemaps(assets: MeshAssetContext): MeshAssetContext {
    if (this.liveTilemaps.size === 0 || !assets.tilemaps) return assets;
    let tilemaps: Map<string, TilemapPayload> | null = null;
    let revisions: Map<string, string> | null = null;
    for (const [guid, live] of this.liveTilemaps) {
      if (!assets.tilemaps.has(guid) || (live.revision !== undefined && assets.payloadRevisions?.get(guid) === live.revision)) continue;
      tilemaps ??= new Map(assets.tilemaps);
      revisions ??= new Map(assets.payloadRevisions ?? []);
      tilemaps.set(guid, this.liveTilemapPayload(live.content, assets));
      if (live.revision === undefined) revisions.delete(guid);
      else revisions.set(guid, live.revision);
    }
    return tilemaps ? { ...assets, tilemaps, payloadRevisions: revisions! } : assets;
  }

  /** A Tilemap document's content as an install would hold it: normalized, and current with the installed Tilesets. */
  private liveTilemapPayload(content: unknown, assets: MeshAssetContext): TilemapPayload {
    return currentTilemap(normalizeTilemapPayload(content), assets.tilesets ?? new Map());
  }

  private applyLiveTilemap(guid: string): void {
    const live = this.liveTilemaps.get(guid);
    const assets = this.assets;
    const previous = assets?.tilemaps?.get(guid);
    if (!live || !assets || !previous) return;
    const next = this.liveTilemapPayload(live.content, assets);
    if (next === previous) return;
    const tilemaps = new Map(assets.tilemaps);
    tilemaps.set(guid, next);
    const payloadRevisions = new Map(assets.payloadRevisions ?? []);
    if (live.revision === undefined) payloadRevisions.delete(guid);
    else payloadRevisions.set(guid, live.revision);
    this.assets = { ...assets, tilemaps, payloadRevisions };
    this.assetKeysStale = true;
    const scene = this.lastScene;
    if (!scene) return;
    let rebuilt = false;
    let patched = false;
    // The actors as their layout places and shows them, which the stored document does not say.
    for (const actor of resolveOverlayLayout(scene.actors, this.overlayLayoutOptions()).actors) {
      const components = actor.components.filter(
        (component) => component.classId === "TilemapComponent" && component.properties.assetGuid === guid,
      );
      const root = components.length > 0 ? this.meshes.get(actor.id) : undefined;
      if (!root || root.isDisposed()) continue;
      const parts = [root, ...root.getChildMeshes(false)];
      const ok = components.every((component) => {
        const mesh = parts.find((part) => part.metadata?.tilemapAssetGuid === guid &&
          (part === root || part.name === editorComponentMeshName(actor.id, component.id)));
        return mesh instanceof Mesh && patchTilemapComponentMesh(mesh, component, previous, next, this.assets!);
      });
      // A replacement still loading was built from the map as it was before this edit.
      if (!ok || this.pendingVisuals.has(actor.id)) {
        // This actor's visual is rebuilt whole by the pass below; no other actor is retired.
        this.builtVisuals.delete(actor.id);
        rebuilt = true;
      }
      if (!ok) continue;
      patched = true;
      for (const mesh of [root, ...visualMeshesOfActorRoot(root)]) if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
      this.prepareActorVisual(actor, root);
      freezeStaticActorWorldMatrix(root);
    }
    if (rebuilt) this.apply(scene);
    else if (patched) {
      this.onAfterApply?.();
      this.scheduler?.invalidate("asset");
    }
  }

  /**
   * The design canvas and the view a Scene Layer tab previews its layer at (its Preview Size), or null for the canvas
   * itself: top-level elements follow the view by their Canvas slots, as Play lays them out. Session state only.
   */
  setOverlayCanvas(canvas: OverlayLayoutCanvas | null): void {
    if (JSON.stringify(canvas) === JSON.stringify(this.overlayCanvas)) return;
    this.overlayCanvas = canvas;
    if (this.lastScene) this.apply(this.lastScene);
  }

  setGameCameraPreview(enabled: boolean, restoreCamera?: Camera | null): void {
    this.stealActiveCamera = enabled;
    if (restoreCamera !== undefined) this.restoreCamera = restoreCamera;
    if (this.lastScene) this.apply(this.lastScene);
  }

  /**
   * Session collision dashes (default off). 2D MeshComponent dashes stay off.
   * Toggling syncs existing actors without a full mesh rebuild.
   */
  setDrawMeshCollision(enabled: boolean): void {
    if (this.drawMeshCollision === enabled) return;
    this.drawMeshCollision = enabled;
    if (!this.applyingScene) this.syncExistingMeshCollisionDashes();
  }

  /** Collider helpers stay visible for the selected object and its children. */
  setCollisionSelection(options: {
    selectedActorIds: readonly string[];
    selectedComponentIds?: readonly string[];
  }): void {
    this.selectedActorIds = new Set(options.selectedActorIds);
    this.selectedComponentIds = new Set(options.selectedComponentIds ?? []);
    if (!this.applyingScene && this.lastScene && this.syncCollisionVisibility(this.lastScene)) {
      this.scheduler?.invalidate("selection");
    }
  }

  apply(sceneData: SerializedScene): void {
    this.pendingApply?.abort(new Error("Scene realization was superseded."));
    this.pendingApply = null;
    this.realization = null;
    const generation = ++this.applyGeneration;
    this.materialRefreshGeneration = null;
    this.owedMaterialRefresh = undefined;
    this.materialsRefreshable = false;
    this.resetModelReadiness();
    this.applyingScene = sceneData;
    try {
      for (const _progress of this.applySteps(sceneData)) {
        // Gizmos and other immediate consumers retain synchronous behavior.
        void _progress;
      }
      while (this.materialRefreshGeneration === generation) {
        this.materialRefreshGeneration = null;
        for (const _progress of this.materialRefreshSteps(sceneData, this.takeOwedMaterialRefresh())) void _progress;
      }
      this.completeApply(sceneData, generation);
    } finally {
      if (generation === this.applyGeneration) this.applyingScene = null;
    }
  }

  /**
   * Applies a transform-only edit of the last applied Scene (`isTransformOnlySceneEdit`) to the actors whose pose
   * changed, instead of re-realizing every actor: those take the full per-actor pass of `apply`, the actor roots under
   * them refreeze their world matrices, and the Scene-wide cable and illumination passes run as in `apply`. Returns
   * false, changing nothing, when the edit needs `apply`: a realization, visual replacement or model load still in
   * flight, an overlay layout (which can move other actors), or a moved actor whose visual depends on its pose (a 2D
   * Panel's scale) or that has no visual yet.
   */
  applyPoses(sceneData: SerializedScene): boolean {
    const previous = this.lastScene;
    if (!previous || previous.actors.length !== sceneData.actors.length) return false;
    if (this.applyingScene || this.pendingApply || !this.materialsRefreshable || this.assetsNeedRebuild ||
      this.pendingVisuals.size > 0 || this.pendingTextureLoads.size > 0 || this.modelLoadsInFlight.size > 0) return false;
    const layoutOptions = this.overlayLayoutOptions();
    if (resolveOverlayLayout(sceneData.actors, layoutOptions).actors !== sceneData.actors) return false;
    const actorIndex = this.actorIndex = new SceneActorIndex(sceneData.actors);
    const assets = this.meshAssetsForScene(sceneData);
    const moved: Array<{ actor: SerializedActor; mesh: Mesh }> = [];
    for (let index = 0; index < sceneData.actors.length; index++) {
      const actor = sceneData.actors[index]!;
      const before = previous.actors[index]!;
      if (actor === before || samePose(actor, before)) continue;
      const mesh = this.meshes.get(actor.id);
      if (!mesh || mesh.isDisposed() || actorVisualFingerprint(actor, assets, actorIndex) !== this.builtVisuals.get(actor.id)?.kind) return false;
      moved.push({ actor, mesh });
    }
    this.applyingScene = sceneData;
    try {
      // A reorder in the Outliner changes no pose.
      this.syncPaintOrder(sceneData);
      if (moved.length === 0) {
        this.lastScene = sceneData;
        this.lastSceneActors = null;
        this.onAfterApply?.();
        return true;
      }
      for (const { actor, mesh } of moved) {
        this.beginEditorModelLoad(actor, mesh);
        this.trackFoliagePreparation(actor, mesh);
        this.prepareActorVisual(actor, mesh);
      }
      // Actor roots under a moved actor keep frozen world matrices of its old pose.
      // Traverse only the moved roots' subtrees in parent-before-child order using
      // Babylon's direct child lists and `this.rootEntries` (O(subtree) instead of O(scene)).
      const affected: Mesh[] = [];
      const visited = new Set<Node>();
      let needsIlluminationSync = findSceneReflectionProbes(this.scene) !== null;
      const visitSubtree = (node: Node) => {
        if (visited.has(node)) return;
        visited.add(node);
        if (node instanceof Mesh) {
          const entry = this.rootEntries.get(node);
          if (entry) {
            if (node.isWorldMatrixFrozen) node.unfreezeWorldMatrix();
            affected.push(node);
            if (!needsIlluminationSync) {
              const actor = actorIndex.find(entry.actorId);
              if (actor && actorAffectsIlluminationOnMove(actor)) needsIlluminationSync = true;
            }
          }
        }
        for (const child of node.getChildren(undefined, true)) {
          visitSubtree(child);
        }
      };
      // Start from moved roots that are not themselves nested under another moved root
      // so parents are always visited before their children.
      const movedRootSet = new Set<Node>(moved.map(({ mesh }) => mesh));
      const topMoved: Mesh[] = [];
      for (const { mesh } of moved) {
        let nested = false;
        for (let ancestor = mesh.parent; ancestor; ancestor = ancestor.parent) {
          if (movedRootSet.has(ancestor)) {
            nested = true;
            break;
          }
        }
        if (!nested) topMoved.push(mesh);
      }
      for (const mesh of topMoved) visitSubtree(mesh);
      syncEditorCablePreviews(this.scene, sceneData.actors, {
        rootForActor: (actorId) => this.meshes.get(actorId) ?? null,
        gravity: sceneData.settings.gravity,
        simulate: true,
      });
      if (needsIlluminationSync) {
        for (const progress of syncAuthoredIlluminationSteps(this.scene, sceneData, {
          stealActiveCamera: this.stealActiveCamera,
          restoreCamera: this.restoreCamera,
          assets: this.assets,
        })) void progress;
      }
      // `affected` is already parents-first, so each root freezes under its parent's new world matrix.
      for (const mesh of affected) freezeStaticActorWorldMatrix(mesh);
      // A Material published during the pass is owed to this edit, as in `apply`.
      while (this.materialRefreshGeneration === this.applyGeneration) {
        this.materialRefreshGeneration = null;
        for (const _progress of this.materialRefreshSteps(sceneData, this.takeOwedMaterialRefresh())) void _progress;
      }
      this.lastScene = sceneData;
      this.lastSceneActors = null;
      this.onAfterApply?.();
      this.scheduler?.invalidate("asset");
    } finally {
      this.applyingScene = null;
    }
    return true;
  }

  /** A Scene Layer view's paint order: the document's hierarchy order, by mesh name, so a rebuilt visual keeps it. */
  private syncPaintOrder(sceneData: SerializedScene): void {
    sceneOverlayPaintOrder(this.scene)?.replace(overlayPaintKeysByName(overlayPaintOrder(sceneData.actors), editorMeshName, editorComponentMeshName));
    this.syncInheritedOpacity(sceneData);
  }

  /**
   * Each 2D visual's inherited Opacity (`overlayInheritedOpacity`), by mesh name: every visual component's, and the
   * actor root's for an actor its root draws (its first visual's, as `applyActorTransform` styles it). Every visual
   * holds its value, 1 included, so none reads an ancestor's in its place.
   */
  private syncInheritedOpacity(sceneData: SerializedScene): void {
    const inherited = overlayInheritedOpacity(sceneData.actors.map(serializedOverlayOpacityActor));
    const values = new Map<string, number>();
    for (const actor of sceneData.actors) {
      const components = inherited.get(actor.id);
      let first = true;
      for (const component of actor.components) {
        if (!supportsOverlayVisualStyle(component.classId)) continue;
        const value = components?.get(component.id) ?? 1;
        values.set(editorComponentMeshName(actor.id, component.id), value);
        if (first) values.set(editorMeshName(actor.id), value);
        first = false;
      }
    }
    replaceOverlayInheritedOpacity(this.scene, values);
  }

  async applyAsync(sceneData: SerializedScene, options: SceneWorkOptions & { assets?: MeshAssetContext }): Promise<void> {
    this.pendingApply?.abort(new Error("Scene realization was superseded."));
    const controller = new AbortController();
    const generation = ++this.applyGeneration;
    this.materialRefreshGeneration = null;
    this.owedMaterialRefresh = undefined;
    this.materialsRefreshable = false;
    this.resetModelReadiness();
    this.pendingApply = controller;
    const abort = () => controller.abort(options.signal.reason);
    options.signal.addEventListener("abort", abort, { once: true });
    if (options.signal.aborted) abort();
    this.applyingScene = sceneData;
    try {
      // Install the readiness latch before setup, progress callbacks or actor
      // work can fail. Even a pre-aborted replacement owns a failed latch.
      this.realization = Promise.resolve().then(async () => {
        controller.signal.throwIfAborted();
        if (options.assets) this.installAssets(options.assets);
        const work = { ...options, signal: controller.signal };
        await runSceneWork(this.applySteps(sceneData), work);
        while (this.materialRefreshGeneration === generation) {
          this.materialRefreshGeneration = null;
          await runSceneWork(this.materialRefreshSteps(sceneData, this.takeOwedMaterialRefresh()), work);
        }
        controller.signal.throwIfAborted();
        this.completeApply(sceneData, generation);
        controller.signal.throwIfAborted();
      });
      await this.realization;
    } finally {
      options.signal.removeEventListener("abort", abort);
      if (generation === this.applyGeneration) {
        this.pendingApply = null;
        this.applyingScene = null;
        this.materialRefreshGeneration = null;
        this.owedMaterialRefresh = undefined;
        this.flushOwedLiveTilemaps();
      }
    }
  }

  private *applySteps(sceneData: SerializedScene): Generator<number, void, unknown> {
    const layout = resolveOverlayLayout(sceneData.actors, this.overlayLayoutOptions());
    this.lastContentSized = layout.contentSized;
    sceneData = { ...sceneData, actors: layout.actors };
    // One lazily built lookup answers the per-actor visual rules (streaming
    // labels, 2D buttons) instead of each actor scanning the Scene's actors.
    const actorIndex = this.actorIndex = new SceneActorIndex(sceneData.actors);
    const assets = this.meshAssetsForScene(sceneData);
    const liveIds = new Set<string>();
    const nextKinds = new Map<string, string>();
    const retired = new Set<string>();
    const oldMeshes = [...this.meshes];
    const actorCount = Math.max(1, sceneData.actors.length);
    let index = 0;
    const order: string[] = [];
    for (const actor of sceneData.actors) {
      liveIds.add(actor.id);
      order.push(actor.id);
      const kind = actorVisualFingerprint(actor, assets, actorIndex);
      nextKinds.set(actor.id, kind);
      if (this.builtVisuals.get(actor.id)?.kind !== kind) retired.add(actor.id);
      yield 0.1 * ++index / actorCount;
    }
    const reordered = this.reorderedActors(sceneData, order, liveIds);
    const builtSince = this.scene.getUniqueId();
    index = 0;
    for (const [actorId] of oldMeshes) {
      if (!liveIds.has(actorId)) retired.add(actorId);
      yield 0.1 + 0.05 * ++index / Math.max(1, oldMeshes.length);
    }
    // Babylon recursively disposes descendants. Detach surviving actor roots
    // before retiring a removed/replaced parent; component children stay owned.
    index = 0;
    for (const [, mesh] of oldMeshes) {
      const parentId = mesh.parent ? actorIdFromMeshName(mesh.parent.name) : null;
      if (parentId && retired.has(parentId)) mesh.parent = null;
      yield 0.15 + 0.05 * ++index / Math.max(1, oldMeshes.length);
    }
    index = 0;
    for (const actor of sceneData.actors) {
      if (!liveIds.has(actor.id)) continue;
      let mesh = this.meshes.get(actor.id);
      let prepared = false;
      const kind = nextKinds.get(actor.id)!;
      const descriptor = `${kind}|${this.assetRevision}|${this.scene.getEngine().getCaps().maxTextureSize}`;
      if ((!mesh || retired.has(actor.id) || mesh.isDisposed()) && this.rejectedVisuals.get(actor.id) !== descriptor) {
        let replacement: Mesh | undefined;
        try {
          replacement = createActorMesh(this.scene, actor, {
            ...assets, retainedTextBitmapBytes: text2DBitmapBytes(mesh),
          }, actorIndex);
          const built = { kind, actor, glyphs: rasterizedGlyphGeneration() };
          const previous = mesh;
          this.prepareActorVisual(actor, replacement);
          const modelGuids = modelMeshComponentsOf(actor).map((model) => model.guid);
          const textureReady = ownedVisualTexturePreparation(replacement);
          if (previous && !previous.isDisposed() && (modelGuids.length > 0 || textureReady)) {
            // Exact texture preparation includes upload and budget admission.
            // Models keep their existing material/animation transaction too.
            replacement.setEnabled(false);
            const candidate = replacement;
            const generation = this.applyGeneration;
            const signal = this.pendingApply?.signal;
            // With no model source to load, the staged replacement could never adopt; keep the previous visual.
            if (modelGuids.length > 0 && modelGuids.every((guid) => !this.assets?.modelSources?.has(guid))) {
              candidate.dispose();
              void textureReady?.catch(() => {});
            } else {
              this.pendingVisuals.set(actor.id, candidate);
              const ownsLoad = () => generation === this.applyGeneration && !signal?.aborted &&
                !this.disposed && !this.scene.isDisposed && !candidate.isDisposed() &&
                this.pendingVisuals.get(actor.id) === candidate && this.meshes.get(actor.id) === previous;
              const onAdopted = () => {
                if (!ownsLoad()) return;
                // Ownership pins this load to the current apply generation.
                // Its actor is already arranged; the stored document keeps the
                // authored pose and must not undo that arrangement on adoption.
                this.prepareActorVisual(actor, candidate);
                candidate.parent = previous.parent;
                this.moveChildActors(previous, candidate);
                this.registerActorMesh(actor.id, candidate);
                this.builtVisuals.set(actor.id, built);
                this.rejectedVisuals.delete(actor.id);
                this.pendingVisuals.delete(actor.id);
                candidate.setEnabled(true);
                previous.dispose();
                const actorsById = new Map(sceneData.actors.map((entry) => [entry.id, entry]));
                this.applyRenderTransforms(actor, actorsById);
                for (const step of this.collisionVisibilitySteps([actor], actorsById)) void step;
                applyEditorLayoutClips(this.scene, layout.entries);
                freezeStaticActorWorldMatrix(candidate);
                if (!this.applyingScene) {
                  this.scheduler?.invalidate("asset");
                  this.onAfterApply?.();
                }
              };
              let failedFoliage = false;
              const load = (textureReady ?? Promise.resolve()).then(async () => {
                if (!ownsLoad()) return;
                if (modelGuids.length > 0) await this.beginEditorModelLoad(actor, candidate, { ownsLoad, onAdopted });
                else onAdopted();
              }, (error: unknown) => {
                if (ownsLoad()) this.rejectedVisuals.set(actor.id, descriptor);
                if (actor.components.some((component) => component.classId === "FoliageComponent") && ownsLoad()) {
                  failedFoliage = true;
                  throw error;
                }
                // The exact texture owner reports preparation failure once.
              }).finally(() => {
                if (this.pendingVisuals.get(actor.id) === candidate) this.pendingVisuals.delete(actor.id);
                if (this.meshes.get(actor.id) !== candidate) candidate.dispose();
                // Keep a settled rejection observable until the next scene generation.
                if (!failedFoliage) this.pendingTextureLoads.delete(load);
              });
              this.pendingTextureLoads.add(load);
              void load.catch((error: unknown) => console.warn(`[render] Visual publication failed: ${String(error)}`));
            }
            applyActorTransform(previous, actor);
            yield 0.2 + 0.3 * ++index / actorCount;
            continue;
          }
          // Initial creation retains the existing immediate placeholder path.
          // Factories own failure cleanup; this observer prevents an abandoned aggregate.
          void textureReady?.catch(() => {});
          mesh = replacement;
          prepared = true;
          this.registerActorMesh(actor.id, mesh);
          this.builtVisuals.set(actor.id, built);
          this.rejectedVisuals.delete(actor.id);
          previous?.dispose();
        } catch (error) {
          if (replacement && replacement !== this.meshes.get(actor.id)) replacement.dispose();
          const ownsTexture = actor.components.some((component) =>
            component.classId === "SkyboxComponent" || component.classId === "SpriteComponent" || component.classId === "TilemapComponent");
          if ((!ownsTexture && !(error instanceof BitmapAllocationLimitError)) || !mesh || mesh.isDisposed()) throw error;
          this.rejectedVisuals.set(actor.id, descriptor);
          console.warn(error instanceof BitmapAllocationLimitError
            ? `[render] ${error.code}: ${error.message}`
            : `[render] Visual replacement failed: ${String(error)}`);
        }
      }
      if (!mesh) continue;
      // Kept (one built or staged again above has its place already, and ends this iteration or is `prepared`).
      if (!prepared && reordered.has(actor.id)) renewBuildOrder(this.ownMeshesOfActor(mesh));
      this.beginEditorModelLoad(actor, mesh);
      this.trackFoliagePreparation(actor, mesh);
      if (!prepared) this.prepareActorVisual(actor, mesh);
      yield 0.2 + 0.3 * ++index / actorCount;
    }
    if (reordered.size > 0) sortBuiltSince(this.scene, builtSince);
    this.buildOrderOwed = false;
    index = 0;
    for (const [actorId, mesh] of oldMeshes) {
      if (!liveIds.has(actorId)) {
        mesh.dispose();
        this.unregisterActorMesh(actorId);
        this.forgetMaterialUses(actorId);
        this.builtVisuals.delete(actorId);
        this.rejectedVisuals.delete(actorId);
      }
      yield 0.5 + 0.1 * ++index / Math.max(1, oldMeshes.length);
    }
    index = 0;
    for (const actor of sceneData.actors) {
      const mesh = this.meshes.get(actor.id);
      if (mesh) {
        const parentId = actor.parentId !== actor.id ? actor.parentId : null;
        const parent = parentId ? this.meshes.get(parentId) ?? null : null;
        if (mesh.parent !== parent) mesh.parent = parent;
      }
      yield 0.6 + 0.1 * ++index / actorCount;
    }
    this.syncPaintOrder(sceneData);
    // Render transforms after parenting, so each pivot reads its laid-out world scale before the freeze below.
    const actorsById = new Map(sceneData.actors.map((actor) => [actor.id, actor]));
    for (const actor of sceneData.actors) this.applyRenderTransforms(actor, actorsById);
    // Editor cables simulate per frame from the live actor roots (no collision).
    syncEditorCablePreviews(this.scene, sceneData.actors, {
      rootForActor: (actorId) => this.meshes.get(actorId) ?? null,
      gravity: sceneData.settings.gravity,
      simulate: true,
    });
    applyEditorLayoutClips(this.scene, layout.entries);
    for (const progress of syncAuthoredIlluminationSteps(this.scene, sceneData, {
      stealActiveCamera: this.stealActiveCamera,
      restoreCamera: this.restoreCamera,
      assets: this.assets,
    })) yield 0.7 + 0.2 * progress;
    index = 0;
    for (const changed of this.collisionVisibilitySteps(sceneData.actors, actorsById)) {
      void changed;
      yield 0.9 + 0.04 * ++index / actorCount;
    }
    index = 0;
    for (const actor of sceneData.actors) {
      const mesh = this.meshes.get(actor.id);
      if (mesh) freezeStaticActorWorldMatrix(mesh);
      yield 0.94 + 0.05 * ++index / actorCount;
    }
  }

  private completeApply(sceneData: SerializedScene, generation: number): void {
    this.lastScene = sceneData;
    this.lastSceneActors = null;
    this.assetsNeedRebuild = false;
    this.onAfterApply?.();
    if (generation !== this.applyGeneration) return;
    this.applyingScene = null;
    this.materialsRefreshable = true;
    this.scheduler?.invalidate("asset");
    this.flushOwedLiveTilemaps();
  }

  /** Live edits that arrived while a realization ran land on it once it is done; a realization still running keeps them. */
  private flushOwedLiveTilemaps(): void {
    if (this.liveTilemapsOwed.size === 0) return;
    queueMicrotask(() => {
      if (this.disposed || this.applyingScene || this.pendingApply) return;
      const owed = [...this.liveTilemapsOwed];
      this.liveTilemapsOwed.clear();
      for (const guid of owed) this.applyLiveTilemap(guid);
    });
  }

  /**
   * Rebinds the Materials of every actor. A material publication belongs to the
   * current load, not a new document edit.
   */
  refreshMaterials(): void {
    this.refreshMaterialScope(null);
  }

  /**
   * `refreshMaterials` for Material publications, which arrive one at a time and
   * each used to cost a pass over every actor. A publication names the Material
   * that finished compiling, and only the actors that resolved it are rebound.
   * The first publication of a microtask turn refreshes at once; those settling
   * in the same turn share one more pass, run after them, so the last
   * publication's binding still lands. Without a guid every actor is rebound.
   */
  refreshMaterialsCoalesced(guid?: string): void {
    const scope: MaterialScope = guid === undefined ? null : new Set([guid]);
    if (this.materialRefreshTurn) {
      this.deferredMaterialRefresh = mergeMaterialScopes(this.deferredMaterialRefresh, scope);
      return;
    }
    this.materialRefreshTurn = true;
    queueMicrotask(() => {
      this.materialRefreshTurn = false;
      const deferred = this.deferredMaterialRefresh;
      if (deferred === undefined) return;
      this.deferredMaterialRefresh = undefined;
      this.refreshMaterialScope(deferred);
    });
    this.refreshMaterialScope(scope);
  }

  private refreshMaterialScope(scope: MaterialScope): void {
    if (this.disposed || this.scene.isDisposed || this.pendingApply?.signal.aborted) return;
    if (this.applyingScene) {
      this.materialRefreshGeneration = this.applyGeneration;
      this.owedMaterialRefresh = mergeMaterialScopes(this.owedMaterialRefresh, scope);
      return;
    }
    // An aborted/failed apply retains partial roots for the next reconciliation.
    // Late material publication must not reactivate that partial generation.
    if (!this.materialsRefreshable || !this.lastScene) return;
    for (const _progress of this.materialRefreshSteps(this.lastScene, scope)) void _progress;
    this.onAfterApply?.();
    this.scheduler?.invalidate("asset");
  }

  private takeOwedMaterialRefresh(): MaterialScope {
    const owed = this.owedMaterialRefresh ?? null;
    this.owedMaterialRefresh = undefined;
    return owed;
  }

  private *materialRefreshSteps(sceneData: SerializedScene, scope: MaterialScope): Generator<number, void, unknown> {
    const only = scope && this.actorsToRefresh(scope);
    for (const actor of sceneData.actors) {
      if (only && !only.has(actor.id)) continue;
      const root = this.meshes.get(actor.id);
      if (root && !root.isDisposed()) {
        this.recordMaterialUses(actor.id, () => {
          this.refreshEnvironmentComponents(actor, root, () => this.meshAssetsForScene(sceneData));
          this.bindActorMaterials(actor, root);
        });
      }
      yield 0.99;
    }
  }

  /**
   * The actors to rebind when these Materials finished compiling: those whose
   * last binding resolved one, plus every actor in the same tree of roots.
   *
   * A binding assigns Materials to every mesh beneath the visual it binds, and
   * that can include a child actor's meshes (a parent that is its own single
   * visual). A full pass puts a child's Materials back when the child, bound
   * after its parent in Scene order, restores or overrides them. A refresh that
   * rebound the parent alone would leave the child with the parent's Material,
   * so a user's whole tree (the topmost registered ancestor and everything
   * beneath it) is rebound, in Scene order like a full pass.
   */
  private actorsToRefresh(guids: ReadonlySet<string>): Set<string> {
    const actors = new Set<string>();
    const walked = new Set<Mesh>();
    for (const guid of guids) {
      for (const actorId of this.materialActors.get(guid) ?? []) {
        let top = this.meshes.get(actorId);
        if (!top || top.isDisposed()) continue;
        for (let node = top.parent; node; node = node.parent) {
          if (node instanceof Mesh && this.rootEntries.has(node)) top = node;
        }
        if (walked.has(top)) continue;
        walked.add(top);
        for (const root of [top, ...top.getChildMeshes(false)]) {
          const entry = root instanceof Mesh ? this.rootEntries.get(root) : undefined;
          if (entry) actors.add(entry.actorId);
        }
      }
    }
    return actors;
  }

  /**
   * Runs one actor's binding and records the Material guids it resolved,
   * replacing what the actor's previous binding recorded. A guid resolved after
   * the binding returned (an asynchronous continuation of it) is added to the
   * record as it happens.
   */
  private recordMaterialUses(actorId: string, bind: () => void): void {
    const outer = this.materialSession;
    const session = { actorId, found: new Set<string>() };
    this.materialSession = session;
    try {
      bind();
    } finally {
      this.materialSession = outer;
      const previous = this.actorMaterials.get(actorId);
      if (previous) for (const guid of previous) if (!session.found.has(guid)) this.unindexMaterialUse(guid, actorId);
      for (const guid of session.found) if (!previous?.has(guid)) this.indexMaterialUse(guid, actorId);
      this.actorMaterials.set(actorId, session.found);
    }
  }

  private noteMaterialUse(actorId: string, guid: string): void {
    if (this.materialSession?.actorId === actorId) {
      this.materialSession.found.add(guid);
      return;
    }
    const known = this.actorMaterials.get(actorId);
    if (known && !known.has(guid)) {
      known.add(guid);
      this.indexMaterialUse(guid, actorId);
    }
  }

  private indexMaterialUse(guid: string, actorId: string): void {
    const actors = this.materialActors.get(guid);
    if (actors) actors.add(actorId);
    else this.materialActors.set(guid, new Set([actorId]));
  }

  private unindexMaterialUse(guid: string, actorId: string): void {
    const actors = this.materialActors.get(guid);
    if (!actors?.delete(actorId) || actors.size > 0) return;
    this.materialActors.delete(guid);
  }

  private forgetMaterialUses(actorId: string): void {
    const guids = this.actorMaterials.get(actorId);
    if (!guids) return;
    for (const guid of guids) this.unindexMaterialUse(guid, actorId);
    this.actorMaterials.delete(actorId);
  }

  /** `resolve`, noting each guid it is asked for as one `actorId` resolved. */
  private notingUses(actorId: string, resolve: MeshAssetContext["resolveMaterial"]): MeshAssetContext["resolveMaterial"] {
    return resolve && ((guid, options) => {
      this.noteMaterialUse(actorId, guid);
      return resolve(guid, options);
    });
  }

  /** This sync's resolver, then the installed assets', noting each guid as one `actorId` resolved. */
  private resolverFor(actorId: string): NonNullable<MeshAssetContext["resolveMaterial"]> {
    return (guid, options) => {
      this.noteMaterialUse(actorId, guid);
      return this.resolveMaterial?.(guid, options) ?? this.assets?.resolveMaterial?.(guid, options) ?? null;
    };
  }

  serializedScene(): SerializedScene | null {
    return this.lastScene;
  }

  /** The installed Sprite payloads and pixels per unit, for bakes that place Sprite Collision shapes. */
  spriteCollisionAssets(): Pick<MeshAssetContext, "spritePayloads" | "texturePixelSizes" | "textureBytes" | "pixelsPerUnit" | "layerSpace"> {
    return {
      spritePayloads: this.assets?.spritePayloads, texturePixelSizes: this.assets?.texturePixelSizes, textureBytes: this.assets?.textureBytes,
      pixelsPerUnit: this.assets?.pixelsPerUnit, layerSpace: this.assets?.layerSpace,
    };
  }

  /** The options this sync lays a Scene Layer out with (`resolveOverlayLayout`). */
  overlayLayoutOptions(): OverlayLayoutOptions {
    const options = editorOverlayLayoutOptions(this.assets);
    return this.overlayCanvas ? { ...options, canvas: this.overlayCanvas } : options;
  }

  /** Whether Size to Content sized `actorId`'s element in the last applied layout: it asks to and holds content. */
  overlayContentSized(actorId: string): boolean {
    return this.lastContentSized.has(actorId);
  }

  meshForActor(actorId: string): Mesh | null {
    return this.meshes.get(actorId) ?? null;
  }

  /**
   * `lastScene.actors.find` for an id, through an index built once per applied
   * Scene so per-actor consumers (deformers, brushes, gizmo selection roots) do
   * not scan every actor.
   * Applying drops the index, so a document edited in place between applies is
   * read again; the actors array identity and length also guard it. The first
   * actor with an id wins, like `find`.
   */
  lastSceneActor(actorId: string): SerializedActor | undefined {
    const actors = this.lastScene?.actors;
    if (!actors) return undefined;
    let index = this.lastSceneActors;
    if (index?.actors !== actors || index.length !== actors.length) {
      const byId = new Map<string, SerializedActor>();
      for (const actor of actors) if (!byId.has(actor.id)) byId.set(actor.id, actor);
      index = this.lastSceneActors = { actors, length: actors.length, byId };
    }
    return index.byId.get(actorId);
  }

  /** Exact authored component visual; asset consumers never infer identity from mesh order. */
  meshForComponent(actorId: string, componentId: string): Mesh | null {
    const actor = this.lastSceneActor(actorId);
    const component = actor?.components.find((entry) => entry.id === componentId);
    const root = this.meshes.get(actorId);
    return root && component && ["MeshComponent", "LandscapeComponent", "FoliageComponent"].includes(component.classId)
      ? visualForMeshComponent(root, actorId, componentId) : null;
  }

  /** Authored visual boundaries, including attached non-Mesh components.
   * Imported subparts and another actor's visuals retain their own ownership. */
  visualComponentRootsForActor(actorId: string): Mesh[] {
    const actor = this.lastSceneActor(actorId);
    const root = this.meshes.get(actorId);
    if (!actor || !root) return [];
    if (!isEditorActorOrigin(root)) return [root];
    const names = new Set(actor.components.map((component) => editorComponentMeshName(actorId, component.id)));
    return visualMeshesOfActorRoot(root).filter((mesh) => names.has(mesh.name));
  }

  visualMeshesForActor(actorId: string): AbstractMesh[] {
    const mesh = this.meshes.get(actorId);
    if (!mesh) return [];
    const roots = visualMeshesOfActorRoot(mesh);
    const drawn: AbstractMesh[] = [];
    for (const root of roots) {
      if (isColliderVisualMesh(root)) continue;
      const parts = visualMeshes(root).filter((part) => {
        // A child actor has its own authored identity even when its transform
        // parent is this actor. Imported model parts retain their actor root.
        for (let node: Node | null = part; node && node !== mesh; node = node.parent) {
          if (!(node instanceof Mesh)) continue;
          const owner = this.actorForMesh(node.name);
          if (owner && owner !== actorId && this.meshes.get(owner) === node) return false;
        }
        return true;
      });
      if (parts.length > 0) {
        drawn.push(...parts);
        continue;
      }
      if (!isEditorModelPlaceholder(root)) {
        drawn.push(root);
      }
    }
    return drawn.length > 0 ? drawn : roots;
  }

  /**
   * The meshes whose bounds a selected actor is outlined, framed and tapped by: its visuals, except that a layout box is
   * its own rectangle, not what its nested components, boxes included, take up, which may be smaller or reach past it.
   */
  selectionMeshesForActor(actorId: string): AbstractMesh[] {
    const mesh = this.meshes.get(actorId);
    const planes = mesh ? visualMeshesOfActorRoot(mesh).filter(isLayoutBoxPlane) : [];
    const boxes = planes.filter((box) => !planes.some((outer) => box.isDescendantOf(outer)));
    if (boxes.length === 0) return this.visualMeshesForActor(actorId);
    return [...boxes, ...this.visualMeshesForActor(actorId).filter((part) => !boxes.some((box) => part === box || part.isDescendantOf(box)))];
  }

  actorForMesh(meshName: string): string | null {
    const actorId = actorIdFromMeshName(meshName);
    return actorId && this.meshes.has(actorId) ? actorId : null;
  }

  actorCount(): number {
    return this.meshes.size;
  }

  /**
   * Registers an actor's root. A replacement keeps the id's place in `meshes`
   * (a `Map` keeps a key's position when its value changes), and so its rank.
   */
  private registerActorMesh(actorId: string, mesh: Mesh): void {
    const previous = this.meshes.get(actorId);
    const rank = (previous ? this.rootEntries.get(previous)?.rank : undefined) ?? this.nextRootRank++;
    if (previous) this.rootEntries.delete(previous);
    this.rootEntries.set(mesh, { actorId, rank });
    this.meshes.set(actorId, mesh);
  }

  private unregisterActorMesh(actorId: string): void {
    const mesh = this.meshes.get(actorId);
    if (mesh) this.rootEntries.delete(mesh);
    this.meshes.delete(actorId);
  }

  /**
   * Re-parents every registered actor root beneath `from` onto `to`, in the
   * order the roots were registered, as a pass over all roots would. The
   * children come from Babylon's own child list, which the `parent` setter keeps
   * current, so the cost follows the number of children, not of actors.
   */
  private moveChildActors(from: Mesh, to: Mesh): void {
    const children: Array<{ mesh: Mesh; rank: number }> = [];
    for (const child of from.getChildren(undefined, true)) {
      if (!(child instanceof Mesh)) continue;
      const entry = this.rootEntries.get(child);
      if (entry) children.push({ mesh: child, rank: entry.rank });
    }
    children.sort((a, b) => a.rank - b.rank);
    for (const { mesh } of children) mesh.parent = to;
  }

  async whenEditorModelsReady(): Promise<void> {
    await this.realization;
    await Promise.all([...(this.modelLoadBinding.slotAnimLoads?.values() ?? []), ...this.pendingTextureLoads]);
    // A Model's saved Material values start to prepare once it is in place.
    await Promise.all([...this.meshes.values()].flatMap((root) => [root, ...root.getChildMeshes()])
      .map((mesh) => authoredMaterialInstancePreparation(mesh as Mesh)));
  }

  private resetModelReadiness(): void {
    // Prior waiters retain their promises, but a replacement waits only for its
    // own submissions. Generation ownership prevents obsolete adoption.
    this.modelLoadBinding.slotAnimLoads?.clear();
    this.modelLoadBinding.slotAnimEpoch?.clear();
    for (const candidate of this.pendingVisuals.values()) candidate.dispose();
    this.pendingVisuals.clear();
    this.pendingTextureLoads.clear();
    this.modelLoadsInFlight.clear();
  }

  private trackFoliagePreparation(actor: SerializedActor, root: Mesh): void {
    if (!actor.components.some((component) => component.classId === "FoliageComponent")) return;
    const ready = ownedVisualTexturePreparation(root);
    if (!ready) return;
    const generation = this.applyGeneration;
    const signal = this.pendingApply?.signal;
    const load = ready.then(() => {
      if (generation !== this.applyGeneration || signal?.aborted || this.disposed || root.isDisposed() || this.meshes.get(actor.id) !== root) return;
      // This generation's actor includes the resolved layout pose. The stored
      // scene remains authored and must not overwrite it after preparation.
      this.prepareActorVisual(actor, root);
      freezeStaticActorWorldMatrix(root);
      if (!this.applyingScene) {
        this.scheduler?.invalidate("asset");
        this.onAfterApply?.();
      }
    });
    // Retain failures in the generation's readiness set for the loading dialog;
    // a finished preparation leaves it, so it no longer holds the pose fast path off.
    this.pendingTextureLoads.add(load);
    void load.then(() => { this.pendingTextureLoads.delete(load); }, () => {});
    void load.catch((error: unknown) => console.warn(`[render] Foliage preparation failed: ${String(error)}`));
  }

  private refreshEnvironmentComponents(actor: SerializedActor, root: Mesh, assets: () => MeshAssetContext | undefined): void {
    for (const component of actor.components) {
      const visual = visualForMeshComponent(root, actor.id, component.id);
      if (!visual) continue;
      if (component.classId !== "LandscapeComponent" && component.classId !== "FoliageComponent") continue;
      const installed = assets();
      const context = { ...installed, resolveMaterial: this.notingUses(actor.id, this.resolveMaterial ?? installed?.resolveMaterial) };
      if (component.classId === "LandscapeComponent") updateLandscapeMesh(visual, component.properties, context);
      else {
        refreshFoliageMaterials(visual, context);
        applyFoliageDistances(visual, component.properties);
      }
    }
  }

  /**
   * The layout boxes of its parent actor that place `actor` (the Named Slot it asks for, else its root box, and the boxes holding that) and have a
   * render transform, innermost first, read from the boxes' own (invisible) visuals.
   */
  private boxFollows(actor: SerializedActor, actorsById: ReadonlyMap<string, SerializedActor>): RenderTransformBoxFollow[] {
    // Its spatial parent, as layout reads it.
    const parent = actor.parentId && actor.parentId !== actor.id ? actorsById.get(actor.parentId) : undefined;
    if (!parent) return [];
    const owner = parent;
    const box = overlayNamedSlotComponent(owner.components, normalizeOverlayLayoutSlot(actor.layoutSlot)?.slotName) ?? overlayActorRootBox(owner);
    const root = box ? this.meshes.get(owner.id) : undefined;
    if (!box || !root || root.isDisposed() || !isEditorActorOrigin(root)) return [];
    const parts = visualMeshesOfActorRoot(root);
    const byId = new Map(owner.components.map((component) => [component.id, component]));
    const follows: RenderTransformBoxFollow[] = [];
    const visited = new Set<string>();
    for (let component: SerializedComponent | undefined = box; component && !visited.has(component.id); component = component.parentId ? byId.get(component.parentId) : undefined) {
      visited.add(component.id);
      if (!isOverlaySlotBoxClass(component.classId)) continue;
      const transform = componentRenderTransformOf(component);
      if (isIdentityRenderTransform(transform)) continue;
      const name = editorComponentMeshName(owner.id, component.id);
      const mesh = parts.find((part) => part.name === name);
      if (!mesh) continue;
      const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
      follows.push({
        transform, rect: { minX: minimum.x, maxX: maximum.x, minY: minimum.y, maxY: maximum.y },
        frame: (out) => mesh.isDisposed() ? null : renderLayoutWorldMatrix(mesh, out),
      });
    }
    return follows;
  }

  /**
   * The actor's render transform on its root (carried to its components and child actors through Babylon parenting),
   * the boxes of its parent that place it (also on its root), and its components' on their own visuals
   * (`render-transform.ts`; a layout box's invisible visual carries what it holds); nodes that no longer have one are
   * cleared.
   */
  private applyRenderTransforms(actor: SerializedActor, actorsById: ReadonlyMap<string, SerializedActor>): void {
    const root = this.meshes.get(actor.id);
    const previous = this.renderTransformNodes.get(actor.id);
    const next = new Set<Mesh>();
    if (root && !root.isDisposed()) {
      const origin = isEditorActorOrigin(root);
      const parts = origin ? visualMeshesOfActorRoot(root) : [root];
      const names = new Set(actor.components.map((component) => editorComponentMeshName(actor.id, component.id)));
      const visuals = origin ? parts.filter((mesh) => names.has(mesh.name)) : parts;
      const actorTransform = actor.renderTransform && !isIdentityRenderTransform(actor.renderTransform) ? actor.renderTransform : null;
      const boxes = this.boxFollows(actor, actorsById);
      // A Post-Processing Panel's transform turns the whole actor, its picture, about the panel's square.
      let wholeActorComponent: RenderTransformBoxFollow | null = null;
      const panel = origin ? actor.components.find((component) => component.classId === POST_PROCESSING_PANEL_CLASS_ID &&
        !isIdentityRenderTransform(componentRenderTransformOf(component))) : undefined;
      const panelMesh = panel && parts.find((part) => part.name === editorComponentMeshName(actor.id, panel.id));
      if (panel && panelMesh) {
        wholeActorComponent = {
          transform: componentRenderTransformOf(panel), rect: { minX: -OVERLAY_SURFACE_SIZE / 2, maxX: OVERLAY_SURFACE_SIZE / 2, minY: -OVERLAY_SURFACE_SIZE / 2, maxY: OVERLAY_SURFACE_SIZE / 2 },
          frame: (out) => panelMesh.isDisposed() ? null : renderLayoutWorldMatrix(panelMesh, out),
        };
      }
      if (actorTransform || boxes.length || wholeActorComponent) {
        setNodeRenderTransform(root, { actor: actorTransform, wholeActorComponent, boxes, actorRectSources: () => visuals.filter((mesh) => !mesh.isDisposed()) });
        next.add(root);
      }
      for (const component of origin ? actor.components : []) {
        if (component.classId === POST_PROCESSING_PANEL_CLASS_ID) continue;
        const transform = componentRenderTransformOf(component);
        if (isIdentityRenderTransform(transform)) continue;
        const mesh = parts.find((part) => part.name === editorComponentMeshName(actor.id, component.id));
        if (!mesh) continue;
        setNodeRenderTransform(mesh, { component: transform });
        next.add(mesh);
      }
    }
    for (const node of previous ?? []) if (!next.has(node) && !node.isDisposed()) setNodeRenderTransform(node, null);
    if (next.size) this.renderTransformNodes.set(actor.id, next);
    else this.renderTransformNodes.delete(actor.id);
  }

  private prepareActorVisual(actor: SerializedActor, mesh: Mesh): void {
    this.recordMaterialUses(actor.id, () => {
      this.refreshEnvironmentComponents(actor, mesh, () => this.assets);
      applyActorTransform(mesh, actor);
      applyComponentChildTransforms(mesh, actor);
      applyEditorBillboardFromActor(mesh, actor);
      for (const child of visualMeshesOfActorRoot(mesh)) applyEditorBillboardFromActor(child, actor);
      applyActorComponentSorting(mesh, actor, this.sortingLayers);
      this.bindActorMaterials(actor, mesh);
    });
  }

  /**
   * Construction, model slot, override and saved-instance Materials assign in
   * turn; observers hear only the net result, so an unchanged actor announces
   * nothing and does not make the renderer re-probe its shader variants.
   */
  private bindActorMaterials(actor: SerializedActor, root: Mesh): void {
    this.noteDeclaredMaterials(actor);
    withNetMaterialChanges([root, ...root.getChildMeshes(false)], () => {
      this.restoreMeshComponentConstruction(actor, root);
      this.applyModelSlots(actor, root);
      this.bindActorMeshMaterials(actor, root);
    });
  }

  /**
   * The Materials the actor's document names, noted even where the binding does
   * not get as far as resolving them (a visual or model not built yet, a saved
   * instance still preparing), so a Material that finishes compiling in the
   * meantime still reaches the actor.
   */
  private noteDeclaredMaterials(actor: SerializedActor): void {
    for (const component of actor.components) {
      const guid = authoredMaterialGuid(component.properties.materialGuid);
      if (guid) this.noteMaterialUse(actor.id, guid);
    }
    for (const { guid } of modelMeshComponentsOf(actor)) {
      for (const slot of this.assets?.modelPayloads?.get(guid)?.materialSlots ?? []) {
        if (slot.materialGuid) this.noteMaterialUse(actor.id, slot.materialGuid);
      }
    }
  }

  /**
   * Visuals at the same depth draw in the order they were built (opaque by mesh `uniqueId`, blended by dispatch order),
   * and Play builds them in document order. So when the document order of actors that already have visuals changes
   * (an Outliner move or reparent, an undo or redo of one, an undone delete, a paste or duplicate inserted between
   * them), every actor from the first place the order differs on takes the build order it would have if it were built
   * again, in document order (`mesh-build-order.ts`), and the tab draws ties as Play will. Its visual itself is kept.
   * Actors added at the end, and removals, keep the others' order. Model actors keep their place: a model draws with
   * depth, where build order cannot change what shows.
   */
  private reorderedActors(sceneData: SerializedScene, order: readonly string[], liveIds: ReadonlySet<string>): ReadonlySet<string> {
    const previous = this.liveOrder;
    this.liveOrder = order;
    const reordered = new Set<string>();
    let kept = 0, at = 0;
    // An apply superseded part way left some visuals in its order: every actor takes its place again.
    if (!this.buildOrderOwed) {
      for (; at < order.length; at++) {
        while (kept < previous.length && !liveIds.has(previous[kept]!)) kept++;
        if (kept >= previous.length || previous[kept] !== order[at]) break;
        kept++;
      }
      if (at >= order.length || kept >= previous.length) return reordered;
    }
    this.buildOrderOwed = true;
    const byId = new Map(sceneData.actors.map((actor) => [actor.id, actor]));
    for (let i = at; i < order.length; i++) {
      const id = order[i]!;
      const actor = byId.get(id);
      if (this.meshes.has(id) && actor && modelMeshComponentsOf(actor).length === 0) reordered.add(id);
    }
    return reordered;
  }

  /** The actor root and the meshes under it, less its child actors'. */
  private ownMeshesOfActor(root: Mesh): AbstractMesh[] {
    const own: AbstractMesh[] = [root];
    const visit = (node: Node) => {
      for (const child of node.getChildren(undefined, true)) {
        if (child instanceof Mesh && this.rootEntries.has(child)) continue;
        if (child instanceof AbstractMesh) own.push(child);
        visit(child);
      }
    };
    visit(root);
    return own;
  }

  pendingModelLoadCount(): number {
    return this.modelLoadBinding.slotAnimLoads?.size ?? 0;
  }

  /**
   * Bind `MeshComponent.materialGuid` onto editor visuals every apply so a
   * Details edit or a late Material-document load does not need a mesh rebuild.
   * Pivot markers and non-mesh visuals stay on their construction materials.
   */
  private meshAssetsForScene(sceneData: SerializedScene): MeshAssetContext {
    return {
      ...(this.assets ?? {}),
      drawMeshCollision:
        this.drawMeshCollision && sceneData.settings.physicsWorld !== "2d",
      resolveMaterial: (guid, options) =>
        this.resolveMaterial?.(guid, options) ??
        this.assets?.resolveMaterial?.(guid, options) ??
        null,
      releaseMaterialInstance: this.releaseMaterialInstance ?? this.assets?.releaseMaterialInstance,
      validateMaterialParameter: this.validateMaterialParameter ?? this.assets?.validateMaterialParameter,
      layerPreviewTexture: this.layerPreviewTexture,
    };
  }

  private syncExistingMeshCollisionDashes(): void {
    const sceneData = this.lastScene;
    if (!sceneData) return;
    const assets = this.meshAssetsForScene(sceneData);
    for (const actor of sceneData.actors) {
      const root = this.meshes.get(actor.id);
      if (!root) continue;
      for (const component of actor.components) {
        if (component.classId !== "MeshComponent") continue;
        const visual =
          visualForMeshComponent(root, actor.id, component.id) ?? root;
        syncMeshCollisionDashes(visual, component, assets);
      }
    }
    this.syncCollisionVisibility(sceneData);
    this.scheduler?.invalidate("asset");
  }

  private syncCollisionVisibility(sceneData: SerializedScene): boolean {
    let changed = false;
    for (const actorChanged of this.collisionVisibilitySteps(sceneData.actors)) changed ||= actorChanged;
    return changed;
  }

  /** `shown`'s collision outlines shown or hidden; `actors` holds the whole Scene's, whose selection theirs follows. */
  private *collisionVisibilitySteps(
    shown: readonly SerializedActor[],
    actors: ReadonlyMap<string, SerializedActor> = new Map(shown.map((actor) => [actor.id, actor])),
  ): Generator<boolean, void, unknown> {
    let changed = false;
    for (const actor of shown) {
      const root = this.meshes.get(actor.id);
      if (!root) { yield false; continue; }
      const actorSelected = hasSelectedAncestor(
        actor.id,
        this.selectedActorIds,
        (id) => actors.get(id)?.parentId,
      );
      const components = new Map(
        actor.components.map((component) => [component.id, component]),
      );
      for (const component of actor.components) {
        if (component.classId === "MeshComponent") {
          const visual = visualForMeshComponent(root, actor.id, component.id);
          for (const collision of visual?.getChildMeshes(true) ?? []) {
            if (!(collision.metadata as { meshCollisionDash?: boolean } | null)?.meshCollisionDash) {
              continue;
            }
            if (collision.isEnabled(false) === actor.visible) continue;
            collision.setEnabled(actor.visible);
            changed = true;
          }
        }
        if (component.classId !== "ColliderComponent") continue;
        const visual = visualForMeshComponent(root, actor.id, component.id);
        if (!visual) continue;
        const enabled =
          actor.visible &&
          (this.drawMeshCollision ||
            actorSelected ||
            hasSelectedAncestor(
              component.id,
              this.selectedComponentIds,
              (id) => components.get(id)?.parentId,
            ));
        // Component visuals may be parented below the collider. Only its own
        // dash segments are helpers; disabling the root hides those meshes too.
        for (const dash of visual.getChildMeshes(true)) {
          if (!dash.name.startsWith(`${visual.name}:dash:`)) continue;
          if (dash.isEnabled(false) === enabled) continue;
          dash.setEnabled(enabled);
          changed = true;
        }
      }
      yield changed;
    }
  }

  private applyModelSlots(actor: SerializedActor, root: Mesh): void {
    const resolve = this.notingUses(actor.id, this.resolveMaterial);
    for (const { component, guid } of modelMeshComponentsOf(actor)) {
      const payload = this.assets?.modelPayloads?.get(guid);
      if (!payload) continue;
      const target = editorModelLoadTarget(root, actor, component);
      applyModelMaterialSlots(
        target,
        payload.materialSlots,
        (materialGuid) => resolve?.(materialGuid) ?? null,
        { has: (mesh) => isOtherEditorVisual(mesh, target) },
      );
    }
  }

  /**
   * Loads every Model MeshComponent of the actor into its own placeholder. A
   * staged replacement (`publication`) adopts once, after its last model publishes.
   */
  private beginEditorModelLoad(actor: SerializedActor, root: Mesh, publication?: {
    ownsLoad: () => boolean;
    onAdopted: () => void;
  }): Promise<void> | undefined {
    const models = modelMeshComponentsOf(actor).flatMap(({ component, guid }) => {
      const bytes = this.assets?.modelSources?.get(guid);
      return bytes ? [{ component, guid, bytes }] : [];
    });
    if (models.length === 0) return;
    this.modelLoadBinding.modelBytes = this.assets?.modelBytes;
    this.modelLoadBinding.modelSources = this.assets?.modelSources;
    this.modelLoadBinding.modelPayloads = this.assets?.modelPayloads;
    this.modelLoadBinding.modelClipAnimationGuids =
      this.assets?.modelClipAnimationGuids;
    this.modelLoadBinding.retargetAnimationLoads =
      this.assets?.retargetAnimationLoads;
    const generation = this.applyGeneration;
    const signal = this.pendingApply?.signal;
    let unpublished = models.length;
    const loads = models.map(({ component, guid, bytes }) => {
      const placeholder = editorModelLoadTarget(root, actor, component);
      const ownsLoad = () => generation === this.applyGeneration && !signal?.aborted &&
        !root.isDisposed() && !placeholder.isDisposed() && (publication ? publication.ownsLoad() : this.meshes.get(actor.id) === root);
      const load = beginSlotModelAnimLoad(
        this.scene,
        this.modelLoadBinding,
        ++this.modelLoadSlot,
        guid,
        bytes,
        placeholder,
        () => {
          if (!ownsLoad()) return;
          if (publication && --unpublished > 0) return;
          // Adopting a staged replacement binds it whole; in place, the visual now holds what its saved values go to.
          if (publication) publication.onAdopted();
          else this.applySavedMaterialValues(actor, root);
          const wasFrozen = root.isWorldMatrixFrozen;
          applyActorTransform(root, actor);
          // Adoption may land at a yield after this actor's final freeze step.
          // Restore that matrix without announcing a partially realized scene.
          if (wasFrozen || !this.applyingScene) freezeStaticActorWorldMatrix(root);
          if (!this.applyingScene) {
            this.scheduler?.invalidate("asset");
            this.onAfterApply?.();
          }
        },
        ownsLoad,
        (prepared) => {
          if (!ownsLoad()) return;
          // The prepared instance is this component's model alone, so only its own slots and override apply; its saved
          // values wait for the visual, which outlives it.
          this.bindActorMaterials({ ...actor, components: [{ ...component, materialInstance: undefined }] }, prepared);
        },
        this.preparationPriority,
      );
      this.modelLoadsInFlight.add(load);
      void load.finally(() => this.modelLoadsInFlight.delete(load)).catch(() => {});
      return load;
    });
    if (loads.length === 1) return loads[0];
    // Discarding callers rely on readiness to report a failure, as beginSlotModelAnimLoad's own promise does.
    const all = Promise.all(loads).then(() => undefined);
    void all.catch(() => {});
    return all;
  }

  private restoreMeshComponentConstruction(
    actor: SerializedActor,
    root: Mesh,
  ): void {
    for (const component of actor.components) {
      if (component.classId !== "MeshComponent" && component.classId !== "CableComponent" && component.classId !== "MirrorComponent" && component.classId !== "PortalComponent") continue;
      if (meshKindOf(component) === "pivot") continue;
      if (authoredMaterialGuid(component.properties.materialGuid)) continue;
      const visual = visualForMeshComponent(root, actor.id, component.id);
      if (!visual) continue;
      for (const target of meshAndDescendantMeshes(visual)) {
        if (isColliderVisualTree(target) || isTilemapChunkMesh(target)) continue;
        if (!this.constructionMaterials.has(target)) continue;
        assignActorMeshMaterial(target, this.constructionMaterials.get(target) ?? null);
      }
    }
  }

  private bindActorMeshMaterials(actor: SerializedActor, root: Mesh): void {
    const resolveMaterial = this.resolverFor(actor.id);
    refreshJoystick2DMaterials(root, { resolveMaterial });
    refreshText2DMaterials(root, { resolveMaterial });
    for (const component of actor.components) {
      if (isUIControl2DClass(component.classId)) {
        const visual = UI_CONTROL_2D_MATERIAL_KEYS.some((key) => authoredMaterialGuid(component.properties[key]))
          ? visualForMeshComponent(root, actor.id, component.id) : null;
        if (visual) refreshUIControl2DMaterials(visual, { ...this.assets, resolveMaterial });
        continue;
      }
      if (waterKindForClass(component.classId)) {
        // Its Water asset's Custom Material, for a surface built before that one compiled.
        const guid = authoredMaterialGuid(this.assets?.waters?.get(String(component.properties.assetGuid))?.materialGuid);
        const material = guid ? resolveMaterial(guid, { scene: this.scene }) : null;
        const visual = material ? visualForMeshComponent(root, actor.id, component.id) : null;
        if (material && visual && waterVariantBase(visual.material) !== material) rebindWaterMeshMaterial(visual, material);
        continue;
      }
      if (component.classId === "2DMaterialComponent" || component.classId === "2DPanelComponent" || component.classId === "2DButtonComponent") {
        if (component.classId === "2DPanelComponent" && component.properties.source !== "material") continue;
        // The component's own surface only: never the actor's other components or its child actors.
        const visual = visualForMeshComponent(root, actor.id, component.id);
        if (!visual) continue;
        this.bindMaterialOverride(
          actor.id,
          visual,
          // A button shows its Normal Material, or its Disabled one while it is off.
          authoredMaterialGuid(component.classId === "2DButtonComponent" ? editorButtonMaterial(component, componentTurnedOff(actor, component, this.actorIndex)) : component.properties.materialGuid),
          { unlit: true, userInterface: true },
        );
        continue;
      }
      if (component.classId !== "MeshComponent" && component.classId !== "CableComponent" && component.classId !== "MirrorComponent" && component.classId !== "PortalComponent") continue;
      if (meshKindOf(component) === "pivot") continue;
      const visual = visualForMeshComponent(root, actor.id, component.id);
      if (!visual) continue;
      if (
        component.properties.materialSource === "override" &&
        !authoredMaterialGuid(component.properties.materialGuid)
      ) {
        for (const target of meshAndDescendantMeshes(visual)) {
          if (isColliderVisualTree(target) || isTilemapChunkMesh(target)) continue;
          assignActorMeshMaterial(target, null);
        }
        continue;
      }
      this.bindMaterialOverride(
        actor.id,
        visual,
        authoredMaterialGuid(component.properties.materialGuid),
      );
    }
    this.applySavedMaterialValues(actor, root);
  }

  /** Gives the actor's visuals the Material values their components save (`SerializedComponent.materialInstance`). */
  private applySavedMaterialValues(actor: SerializedActor, root: Mesh): void {
    applyAuthoredActorMaterialInstances(root, actor, {
      ...this.assets,
      resolveMaterial: this.resolverFor(actor.id),
      releaseMaterialInstance: this.releaseMaterialInstance ?? this.assets?.releaseMaterialInstance,
      validateMaterialParameter: this.validateMaterialParameter ?? this.assets?.validateMaterialParameter,
    }, () => {
      this.scheduler?.invalidate("asset");
      this.onAfterApply?.();
    });
  }

  private bindMaterialOverride(
    actorId: string,
    visual: Mesh,
    guid: string | null,
    options?: { unlit?: boolean; userInterface?: boolean },
  ): void {
    if (!guid) return;
    const targets = (options?.userInterface ? ownVisualMeshes(visual) : meshAndDescendantMeshes(visual)).filter(
      (target) => !isTilemapChunkMesh(target) && !target.metadata?.text2d && !target.metadata?.text2dGlyph && !target.metadata?.overlayJoystickMeshName && !target.metadata?.joystick2DThumb,
    );
    for (const target of targets) {
      if (isColliderVisualTree(target)) continue;
      if (!this.constructionMaterials.has(target)) {
        this.constructionMaterials.set(target, target.material);
      }
    }
    this.noteMaterialUse(actorId, guid);
    const { userInterface, ...resolveOptions } = options ?? {};
    const material =
      this.resolveMaterial?.(guid, { ...resolveOptions, scene: this.scene }) ?? null;
    if (!material) return;
    // A 2D Material or Panel draws only a User Interface Material; any other leaves its fallback look.
    if (userInterface && !acceptsUserInterfaceMaterial(material)) {
      for (const target of targets) restoreUserInterfaceFallback(target);
      return;
    }
    for (const target of targets) {
      if (isColliderVisualTree(target)) continue;
      assignActorMeshMaterial(target, material, this.constructionMaterials);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.materialsRefreshable = false;
    this.materialRefreshGeneration = null;
    this.owedMaterialRefresh = undefined;
    this.pendingApply?.abort(new Error("Scene realization was disposed."));
    this.pendingApply = null;
    this.realization = null;
    ++this.applyGeneration;
    this.applyingScene = null;
    this.resetModelReadiness();
    for (const mesh of this.meshes.values()) {
      mesh.dispose();
    }
    this.meshes.clear();
    this.rootEntries.clear();
    this.actorMaterials.clear();
    this.materialActors.clear();
    this.builtVisuals.clear();
    // The bytes, payloads and documents the last apply held: nothing reads them once disposed.
    this.assets = undefined;
    this.modelLoadBinding.modelBytes = undefined;
    this.modelLoadBinding.modelSources = undefined;
    this.modelLoadBinding.modelPayloads = undefined;
    this.modelLoadBinding.slotPoseClips?.clear();
    this.lastScene = null;
    this.lastSceneActors = null;
    this.liveTilemaps.clear();
    this.liveTilemapsOwed.clear();
    this.rejectedVisuals.clear();
    this.deferredMaterialRefresh = undefined;
    pruneEditorCables(this.scene);
  }
}

function hasSelectedAncestor(
  id: string,
  selected: ReadonlySet<string>,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  const seen = new Set<string>();
  let current: string | null | undefined = id;
  while (current && !seen.has(current)) {
    if (selected.has(current)) return true;
    seen.add(current);
    current = parentOf(current);
  }
  return false;
}

function meshKindOf(component: SerializedComponent): string | null {
  return typeof component.properties.meshKind === "string"
    ? component.properties.meshKind
    : null;
}

function authoredMaterialGuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const guid = value.trim();
  return guid.length > 0 ? guid : null;
}

function visualForMeshComponent(
  root: Mesh,
  actorId: string,
  componentId: string,
): Mesh | null {
  if (!isEditorActorOrigin(root)) return root;
  const name = editorComponentMeshName(actorId, componentId);
  return visualMeshesOfActorRoot(root).find((mesh) => mesh.name === name) ?? null;
}

/**
 * Draws `target` with `material`: a pooled visual or a static model's pooled leaf through its group or, for a
 * Material no group draws, a mesh of its own (`setDrawnMaterial`), which inherits `target`'s construction Material so
 * a restore reaches what draws.
 */
function assignActorMeshMaterial(target: AbstractMesh, material: Material | null, construction?: WeakMap<AbstractMesh, Material | null>): void {
  const drawn = setDrawnMaterial(target, material);
  if (!target.isDisposed()) applyMaterialBounds(target);
  if (drawn === target) return;
  applyMaterialBounds(drawn);
  if (construction?.has(target)) construction.set(drawn, construction.get(target) ?? null);
}

/**
 * A 2D surface's own meshes: `visual` and its descendants, but not another actor's root or another component's visual
 * parented under it (a child actor's 2D Texture, a second component), nor anything beneath those.
 */
function ownVisualMeshes(visual: Mesh): AbstractMesh[] {
  const own: AbstractMesh[] = [visual];
  const walk = (node: Node) => {
    for (const child of node.getChildren()) {
      if (child.name.startsWith(EDITOR_ACTOR_MESH_PREFIX)) continue;
      if (child instanceof AbstractMesh && !(child instanceof Mesh && child.isBlocked)) own.push(child);
      walk(child);
    }
  };
  walk(visual);
  return own;
}

/**
 * `root` and the meshes under it whose Material the editor writes: a static model's pooled leaves among them, not a
 * pooled primitive's leaf, which follows its root, nor another actor or component attached there.
 */
function meshAndDescendantMeshes(root: Mesh): AbstractMesh[] {
  const own: AbstractMesh[] = [root];
  const walk = (node: Node) => {
    for (const child of node.getChildren()) {
      if (isOtherEditorVisual(child, root)) continue;
      // Automatic LOD levels are blocked meshes that mirror their master's material.
      if (child instanceof Mesh) {
        if (!child.isBlocked) own.push(child);
      } else if (child instanceof AbstractMesh && isPoolMember(child) && (!child.parent || pooledLeafOf(child.parent as AbstractMesh) !== child)) own.push(child);
      walk(child);
    }
  };
  walk(root);
  return own;
}
