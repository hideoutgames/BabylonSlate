import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AssetLoadError } from "@haptic/assets";
import {
  areaEmissionTextureGuids,
  normalizeSceneLayerActorDesign,
  requestEditorDrop,
  sceneLayerActorFrameBounds,
  SCENE_LAYER_EDITOR_GRID,
  sceneLayerDesignResolution,
  type SceneLayerActorDesign,
  type SerializedGraph,
} from "@haptic/core";
import {
  createEngine,
  EDITOR_CANVAS_COLOR_SCHEME,
  editorOverlayLayoutOptions,
  applyViewportJoystickSteer,
  syncEditorPlayState,
  syncSceneRenderTransforms,
  type EditorCameraBounds2D,
  type EngineHandle,
} from "@haptic/render";
import { isTestModeEnabled } from "@haptic/vfs";
import { ViewportToolbar } from "../components/viewport-toolbar";
import { ViewportFpsCounter } from "../components/viewport-fps-counter";
import { ViewportJoystickOverlay } from "../components/viewport-joystick";
import { layerFramePose } from "../lib/layer-frame-pose";
import { useLayerComponentPreviews } from "../lib/use-layer-component-previews";
import { ViewportZoomControls } from "../components/viewport-zoom-controls";
import { SceneLayerActorFrameControls } from "../components/scene-layer-actor-frame-controls";
import { usePrefabEditing } from "../context/prefab-editing-context";
import { useGraphEditing } from "../context/graph-editing-context";
import { usePlay } from "../context/play-context";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import {
  materialViewportTestSnapshot,
  type MaterialViewportTestSnapshot,
} from "../lib/material-viewport-test-snapshot";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { prefersReducedMotion, walkAncestry } from "@haptic/editor-kit";
import {
  classIdFromClassAsset,
  classParentLookup,
} from "../lib/content-browser-helpers";
import { useSceneEditing } from "../context/scene-editing-context";
import { attachViewportRenderGate } from "../lib/viewport-render-gate";
import { useEditorViewportPrefs } from "../lib/viewport-engine-prefs";
import { useEditorAudioDebug } from "../lib/use-editor-audio-debug";
import { useViewportFocus } from "../lib/use-viewport-focus";
import {
  documentComponentClassId,
  scaleLinkKey,
  useLinkedScale,
} from "../lib/linked-scale";
import {
  previewSceneFor,
  PREFAB_ROOT_ID,
  prefabPreviewLoadKey,
  prefabPreviewTransformKey,
  prefabSelectedActorIds,
  prefabSelectedIdFromPick,
} from "../lib/prefab-preview";
import { nestedPreviewDoubleTaps, nestedPreviewKey, previewPickOwner } from "../lib/scene-layer-nested-preview";
import { useOpenClassAsset } from "../lib/use-open-class-asset";
import { usePrefabNestedPreview } from "../lib/use-scene-layer-nested-preview";
import {
  editorDracoPublicBase,
  editorKtx2PublicBase,
  editorMeshoptPublicBase,
} from "../lib/public-engine-assets";
import { createCanvasResizeGuard } from "../lib/canvas-resize-guard";
import {
  materialInstanceTextureGuidsFromScenes,
  modelSlotMaterialGuidsFromPayloads,
  overlayTextureGuidsFromScene,
  skyboxFaceGuidsFromScene,
} from "../lib/play-content";
import { fontGuidsForSceneRepresentation, fontMsdfMapsFromPairs } from "../lib/play-fonts";
import { savedMaterialLibraryKey } from "../lib/material-asset-revision";
import { overlayOwnSizeResize } from "../lib/overlay-size-rows";
import { sceneViewportRootGuids, VIEWPORT_WORKING_DOCUMENT_KINDS, viewportWorkingDocumentKey } from "../lib/scene-viewport-assets";
import { savedAreaEmissionKey } from "../lib/collect-area-emissions";
import { prepareReferencedAreaEmissions } from "../lib/area-emission-preparation";
import { sceneStreamingEditorComponents } from "../lib/scene-streaming-editor-labels";
import {
  MATERIAL_DOCUMENT_KINDS,
  useOpenDocumentsOfKinds,
} from "../lib/use-open-documents-of-kinds";
import { physicsWorldFromOpenDocuments } from "./add-component-catalog";
import { useRenderSettings } from "../lib/device-render-settings";

/**
 * Full-size Prefab viewport for class documents. Sibling of Graph in the
 * center Dockview group so selecting the tab fills the workspace.
 */
const WORLD_KINDS = ["scene", "scene-layer"] as const;

/** World Prefabs keep the fixed 16:9 game-camera guide. */
const WORLD_PREFAB_FRAME: EditorCameraBounds2D = { width: 16, height: 9 };

/** The grid's tiles: a SceneLayerActor's in design pixels (`SCENE_LAYER_EDITOR_GRID`), another Prefab's the Grid Size preference. */
function prefabGridTiles(layer: boolean, gridSize: number): { tileSize: number; tileSubdivisions: number } {
  return layer
    ? { tileSize: SCENE_LAYER_EDITOR_GRID.tileSize, tileSubdivisions: SCENE_LAYER_EDITOR_GRID.tileSubdivisions }
    : { tileSize: gridSize, tileSubdivisions: 4 };
}


export function PrefabViewportPanel(_props: IDockviewPanelProps) {
  void _props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const focusOnPress = useViewportFocus();
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const zoomDrive = useCallback(() => engineRef.current?.editor?.zoomDrive, []);
  const dropViewportId = useId();
  const [dropReady, setDropReady] = useState<{
    handle: EngineHandle;
    loadKey: string;
  } | null>(null);
  const joystickLeaseRef = useRef<(() => void) | null>(null);
  const {
    components,
    selectedId,
    selectedIds,
    setSelectedId,
    commitComponentGizmo,
    commitComponentProperties,
    commitComponentTransforms,
    applyPivotTransform,
    previewRootScale,
    rootScaleEditable,
  } = usePrefabEditing();
  const audioLibrary = useEditorAudioDebug(components.some((component) =>
    component.classId === "AudioComponent" && selectedIds.includes(component.id),
  ));
  const {
    collectPlaySpritePayloads,
    collectPlayWaterContent,
    collectPlayRenderTargets,
    collectPlayTilemapContent,
    collectPlayTextureBytes,
    collectPlayTexturePixelSizes,
    collectPlayFontFacetypeBytes,
    collectPlayAreaEmissions,
    prepareAreaEmission,
    collectPlayFontMsdfPair,
    collectPlayFontFaceEntries,
    collectPlayFontCssStacks,
    collectPlayModelBytes,
    collectPlayModelPayloads,
    collectPlayMaterialLibrary,
  } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const { applyGraphChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  // The open world Scene or Scene Layer sets the preview's physics world.
  const worldDocuments = useOpenDocumentsOfKinds(WORLD_KINDS);
  const previewComponents = useMemo(() => sceneStreamingEditorComponents(components, (guid) => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const asset = assetRegistry?.getByGuid?.(guid);
    return asset?.header.type === "Scene" ? asset.header.name : undefined;
  }), [components, assetRegistry, registryEpoch]);
  const { documentId } = useDocumentWorkspace();
  const openDocument = useOpenDocument(documentId);
  const documentPath = openDocument?.ref.path;
  const linkedScale = useLinkedScale();
  // The gizmo scales the selected component (its preview actor), or the Prefab Root's Root Scale, linked as its
  // Inspector Scale row.
  const scaleLinkedId =
    selectedId &&
    (selectedId === PREFAB_ROOT_ID
      ? rootScaleEditable && documentPath !== undefined && linkedScale.isLinked(scaleLinkKey.prefabRoot(documentPath))
      : linkedScale.isLinked(scaleLinkKey.classComponent(documentComponentClassId(openDocument?.ref), selectedId)))
      ? selectedId
      : null;
  const classGraph = openDocument?.ref.kind === "graph" ? (openDocument.content as SerializedGraph | null) : null;
  const overlayPrefab = useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const listed = assetRegistry?.list() ?? [];
    const indexed = listed.find((asset) => asset.path === documentPath);
    if (!indexed) return false;
    return walkAncestry(
      classIdFromClassAsset(indexed),
      classParentLookup(listed),
    ).includes("SceneLayerActor");
  }, [assetRegistry, documentPath, registryEpoch]);
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const prefabPhysicsWorld = overlayPrefab
    ? "2d"
    : physicsWorldFromOpenDocuments(worldDocuments);
  const prefabPhysicsWorldRef = useRef(prefabPhysicsWorld);
  prefabPhysicsWorldRef.current = prefabPhysicsWorld;
  const previewRootScaleRef = useRef(previewRootScale);
  previewRootScaleRef.current = previewRootScale;
  const overlayPrefabRef = useRef(overlayPrefab);
  overlayPrefabRef.current = overlayPrefab;
  // A SceneLayerActor Class draws the nested content Play realizes in its instances (its Switcher's entry, its
  // lists' items) as generated actors after its stand-ins; picks on them select their owner.
  const previewBaseScene = useMemo(() => previewSceneFor(previewComponents, prefabPhysicsWorld, previewRootScale), [previewComponents, prefabPhysicsWorld, previewRootScale]);
  const nestedPreview = usePrefabNestedPreview(overlayPrefab ? previewBaseScene.actors : null, components,
    { documentId, classId: documentComponentClassId(openDocument?.ref), layoutOptions: useSceneEditing().overlayLayoutOptions });
  const nestedPreviewRef = useRef(nestedPreview);
  nestedPreviewRef.current = nestedPreview;
  const [nestedDoubleTaps] = useState(nestedPreviewDoubleTaps);
  const openNestedClass = useOpenClassAsset();
  const openNestedClassRef = useRef(openNestedClass);
  openNestedClassRef.current = openNestedClass;
  const previewScene = useMemo(() => nestedPreview && nestedPreview.actors !== previewBaseScene.actors
    ? { ...previewBaseScene, actors: [...nestedPreview.actors] } : previewBaseScene, [nestedPreview, previewBaseScene]);
  const previewSceneRef = useRef(previewScene);
  previewSceneRef.current = previewScene;
  // A Layer Component previews its source's content on its quad; its actors join the asset collection only.
  const layerPreviews = useLayerComponentPreviews(overlayPrefab ? null : previewScene.actors);
  const layerPreviewsRef = useRef(layerPreviews);
  layerPreviewsRef.current = layerPreviews;
  const layerPreviewLoadKey = useMemo(() => JSON.stringify((layerPreviews?.contentActors ?? []).map((actor) => [actor.id, actor.components])),
    [layerPreviews]);
  // Changes only when generated actors do; their components' payload keys what their assets load.
  const nestedSceneKey = nestedPreviewKey(nestedPreview);
  const nestedLoadKey = useMemo(() => prefabPreviewLoadKey([...new Set(nestedPreview?.generated.map((actor) => actor.components) ?? [])].flat()),
    [nestedPreview]);
  const overlayDesign = useMemo(
    () => overlayPrefab ? normalizeSceneLayerActorDesign(classGraph?.overlayDesign) : null,
    [classGraph?.overlayDesign, overlayPrefab],
  );
  const setOverlayDesign = (next: SceneLayerActorDesign) => {
    if (classGraph) void applyGraphChange(documentId, { ...classGraph, overlayDesign: next });
  };
  const [contentBounds, setContentBounds] = useState<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
  const defaultFontGuid = projectDocument?.settings.fonts.defaultFontGuid ?? null;
  const resolution = sceneLayerDesignResolution(projectDocument?.settings.render);
  const frameBounds = useMemo(
    () => overlayDesign
      ? sceneLayerActorFrameBounds(overlayDesign, { resolution: { width: resolution.width, height: resolution.height } }, contentBounds)
      : WORLD_PREFAB_FRAME,
    [contentBounds, overlayDesign, resolution.width, resolution.height],
  );
  const frameBoundsRef = useRef(frameBounds);
  frameBoundsRef.current = frameBounds;
  const {
    gizmoTool,
    gizmoSpace,
    snapEnabled,
    viewportMode,
    gridVisible,
    saveEditorCameraPose,
    loadEditorCameraPose,
    registerLiveEditorCamera,
    pivotAroundCenter,
    viewportShadingMode,
    setFrameActorHandler,
    collisionsVisible,
    outlinesVisible,
    setOverlayLayoutOptions,
  } = useSceneEditing();
  const {
    flySpeed,
    cameraPreviewFrameRate,
    gridSize,
    snapTranslate,
    snapRotateDeg,
    snapScale,
    dropDistance,
    editorTextureLodEnabled,
    editorTextureLodQuality,
  } = useEditorViewportPrefs();
  const flySpeedRef = useRef(flySpeed);
  flySpeedRef.current = flySpeed;
  const cameraPreviewFrameRateRef = useRef(cameraPreviewFrameRate);
  cameraPreviewFrameRateRef.current = cameraPreviewFrameRate;
  const {
    registerScheduler,
    playing,
    preparing,
    editorViewsPaused,
    ensureSharedEngine,
    sharedEngineGeneration,
  } = usePlay();
  const [sharedEngine, setSharedEngine] = useState<AbstractEngine | null>(null);
  const [engineEpoch, setEngineEpoch] = useState(0);
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  useEffect(() => {
    if (renderSettings) engineRef.current?.setRenderSettings(renderSettings);
  }, [renderSettings, engineEpoch]);
  const { setSelectedMemberId, setSelectedNodeIds } = useGraphEditing();
  // A picked component or Prefab Root takes the Inspector, so it also leaves
  // the canvas and Class member selection, as a pick in the Components tree does.
  const selectPicked = (id: string | null) => {
    setSelectedId(id);
    if (id) {
      setSelectedMemberId(null);
      setSelectedNodeIds([]);
    }
  };
  const selectPickedRef = useRef(selectPicked);
  selectPickedRef.current = selectPicked;
  const componentsRef = useRef(components);
  componentsRef.current = components;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const commitComponentGizmoRef = useRef(commitComponentGizmo);
  commitComponentGizmoRef.current = commitComponentGizmo;
  const commitComponentPropertiesRef = useRef(commitComponentProperties);
  commitComponentPropertiesRef.current = commitComponentProperties;
  const applyPivotTransformRef = useRef(applyPivotTransform);
  applyPivotTransformRef.current = applyPivotTransform;

  useEffect(() => {
    setSharedEngine(ensureSharedEngine());
  }, [ensureSharedEngine, sharedEngineGeneration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sharedEngine) return;
    const handle = createEngine(canvas, {
      editor: true,
      editorViewportId: dropViewportId,
      previewLighting: !overlayPrefab,
      sharedEngine,
      present: "rtt",
      viewportMode,
      overlayTransformBox: overlayPrefab,
      colorScheme: EDITOR_CANVAS_COLOR_SCHEME,
      ktx2BasePath: editorKtx2PublicBase(),
      dracoBasePath: editorDracoPublicBase(),
      meshoptBasePath: editorMeshoptPublicBase(),
      onPickActor: (actorId, pick) => {
        const ids = new Set(
          componentsRef.current.map((component) => component.id),
        );
        selectPickedRef.current(prefabSelectedIdFromPick(previewPickOwner(nestedPreviewRef.current, actorId), ids));
        const nestedClass = nestedDoubleTaps(nestedPreviewRef.current, actorId, pick?.at ?? performance.now());
        if (nestedClass) openNestedClassRef.current?.(nestedClass);
      },
      onGizmoDragEnd: () => {
        const lives =
          engineRef.current?.editor?.selectedActorTransforms() ?? [];
        const selected = selectedIdRef.current;
        const live =
          lives.find((entry) => entry.actorId === selected) ??
          engineRef.current?.editor?.attachedActorTransform();
        if (!live || !selected) return;
        const transform = {
          position: live.position,
          rotation: live.rotation,
          scale: live.scale,
        };
        if (selected === PREFAB_ROOT_ID) {
          // A SceneLayerActor Root is fixed to the frame pivot.
          if (!overlayPrefabRef.current) applyPivotTransformRef.current(transform);
          return;
        }
        if (live.text2dWrap) {
          commitComponentGizmoRef.current(selected, transform, { wrapWidth: live.text2dWrap.wrapWidth, wrapHeight: live.text2dWrap.wrapHeight });
          return;
        }
        // A resize writes what the component's Size row writes: its own Width and Height where it has them, else its scale.
        const component = componentsRef.current.find((entry) => entry.id === selected);
        const resized = component ? overlayOwnSizeResize(component, component.transform?.scale ?? [1, 1, 1], live.scale) : null;
        commitComponentGizmoRef.current(selected, resized ? { ...transform, scale: resized.scale } : transform, resized?.size);
      },
      onComponentShapeEdit: (edit) => {
        commitComponentPropertiesRef.current(edit.componentId, edit.properties);
      },
      editorFlySpeed: () => flySpeedRef.current,
      editorZoomInstant: prefersReducedMotion,
      cameraPreviewFrameRate: () => cameraPreviewFrameRateRef.current,
    });
    engineRef.current = handle;
    setEngineEpoch((epoch) => epoch + 1);
    handle.editor?.setGridSettings({
      ...prefabGridTiles(overlayPrefabRef.current, gridSize),
      cameraBounds2D: frameBoundsRef.current ?? WORLD_PREFAB_FRAME,
      showGrid: gridVisible,
    });
    if (!frameBoundsRef.current) handle.editor?.grid.setCameraBounds(null);
    // A SceneLayerActor Prefab opened for the first time frames its frame: its units are design pixels.
    const savedPose = loadEditorCameraPose();
    const layerFrame = !savedPose && overlayPrefabRef.current && frameBoundsRef.current && "center" in frameBoundsRef.current
      ? frameBoundsRef.current as { width: number; height: number; center: readonly [number, number] } : null;
    handle.editor?.camera.importSessionState(savedPose ?? (layerFrame ? layerFramePose(layerFrame, canvas) : null));
    const unregisterLiveCamera = handle.editor ? registerLiveEditorCamera(handle.editor.camera) : () => {};
    handle.editor?.setPreviewCanvas(previewCanvasRef.current);
    const unregisterScheduler = registerScheduler({
      setAlwaysRender: (v) => handle.scheduler.setAlwaysRender(v),
      setPaused: (v) => handle.setPaused(v),
      holdFrames: () => handle.scheduler.acquireObstruction(),
    });
    const detachRenderGate = attachViewportRenderGate({
      canvas,
      scheduler: handle.scheduler,
      scaling: handle.scaling,
      setLocalQualityOverrides: (overrides) => handle.setLocalQualityOverrides(overrides),
      setPostProcessingEnabled: (enabled) =>
        handle.setPostProcessingEnabled(enabled),
      setTextureBudget: (bytes, enabled) =>
        handle.setTextureBudget(bytes, enabled),
      setAudioBudget: (bytes, enabled) => handle.setAudioBudget(bytes, enabled),
      setMaxVoices: (maxVoices) => handle.setMaxVoices(maxVoices),
    });
    const resizeIfSized = createCanvasResizeGuard(() => handle.resize(), {
      onHoldChange: (holding) => handle.scheduler.setResizing(holding),
    });
    resizeIfSized(canvas);
    const resizeObserver = new ResizeObserver(() => resizeIfSized(canvas));
    resizeObserver.observe(canvas);
    return () => {
      resizeIfSized.dispose();
      resizeObserver.disconnect();
      detachRenderGate();
      unregisterScheduler();
      unregisterLiveCamera();
      joystickLeaseRef.current?.();
      joystickLeaseRef.current = null;
      if (handle.editor) {
        saveEditorCameraPose(handle.editor.camera.exportSessionState());
      }
      handle.dispose();
      engineRef.current = null;
    };
    // Mode/tool changes are pushed below; remount when the app Engine swaps
    // or when overlay vs world manipulator kind is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedEngine, overlayPrefab, dropViewportId]);

  useEffect(() => {
    if (engineRef.current) {
      syncEditorPlayState(engineRef.current, editorViewsPaused);
    }
  }, [editorViewsPaused]);

  const previewLoadKey = useMemo(() => prefabPreviewLoadKey(previewComponents), [previewComponents]);
  const previewTransformKey = useMemo(() => prefabPreviewTransformKey(previewComponents, previewRootScale), [previewComponents, previewRootScale]);
  const materialLibraryKey = useMemo(() => {
    void registryEpoch;
    return savedMaterialLibraryKey(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);
  const areaTextureGuids = useMemo(() => areaEmissionTextureGuids(components), [components]);
  const areaEmissionKey = savedAreaEmissionKey(areaTextureGuids, (guid) => assetRegistry?.getByGuid(guid));
  // An assigned emission Texture without prepared data would leave its light off.
  useEffect(() => {
    if (assetRegistry) prepareReferencedAreaEmissions(areaTextureGuids, (guid) => assetRegistry.getByGuid(guid), (guid) => prepareAreaEmission(guid));
  }, [areaTextureGuids, areaEmissionKey, assetRegistry, prepareAreaEmission]);
  const textureLodKey = `${editorTextureLodEnabled}:${editorTextureLodQuality}`;
  // Unsaved edits of the assets the components read, at any depth (a Material Instance's parent Material), reach the
  // preview as they are made: the collectors read open tabs over saved files.
  const workingDocuments = useOpenDocumentsOfKinds(VIEWPORT_WORKING_DOCUMENT_KINDS);
  const workingDocumentKey = useMemo(() => {
    void registryEpoch;
    return viewportWorkingDocumentKey(
      sceneViewportRootGuids(previewScene), assetRegistry?.list() ?? [], workingDocuments);
  }, [assetRegistry, previewScene, registryEpoch, workingDocuments]);
  const dropLoadKey = JSON.stringify([
    previewLoadKey,
    nestedLoadKey,
    workingDocumentKey,
    prefabPhysicsWorld,
    materialLibraryKey,
    areaEmissionKey,
    textureLodKey,
  ]);
  const dropActorIds = selectedIds.filter(
    (id) =>
      id !== PREFAB_ROOT_ID &&
      components.some((component) => component.id === id),
  );
  const dropDisabled =
    dropActorIds.length === 0 ||
    playing ||
    preparing ||
    !engineRef.current?.editor ||
    dropReady?.handle !== engineRef.current ||
    dropReady?.loadKey !== dropLoadKey;

  const dropSelection = () => {
    if (dropDisabled) return;
    const transforms = requestEditorDrop(
      dropViewportId,
      dropActorIds,
      dropDistance,
    );
    if (transforms.length === 0) return;
    commitComponentTransforms(
      transforms.map(({ actorId, position, rotation, scale }) => ({
        componentId: actorId,
        transform: { position, rotation, scale },
      })),
    );
  };

  useEffect(() => {
    engineRef.current?.loadScene(previewSceneRef.current);
  }, [previewLoadKey, previewTransformKey, nestedSceneKey, sharedEngine, prefabPhysicsWorld]);

  useEffect(() => {
    const handle = engineRef.current;
    if (!handle) return;
    setDropReady(null);
    const shown = previewSceneRef.current;
    const previewActors = layerPreviewsRef.current?.contentActors ?? [];
    const scene = previewActors.length ? { ...shown, actors: [...shown.actors, ...previewActors] } : shown;
    let cancelled = false;
    void (async () => {
      try {
        const sprites = await collectPlaySpritePayloads(scene);
        const tileContent = await collectPlayTilemapContent(scene);
        const waters = await collectPlayWaterContent();
        const renderTargetAssets = await collectPlayRenderTargets();
        const modelBytes = await collectPlayModelBytes(scene);
        const modelPayloads = await collectPlayModelPayloads(scene);
        const materials = await collectPlayMaterialLibrary(
          scene,
          [],
          [...modelSlotMaterialGuidsFromPayloads(modelPayloads), ...[...waters.values()].flatMap((water) => water.materialGuid ? [water.materialGuid] : [])],
        );
        const extraTextureGuids = [
          ...materials.textureGuids,
          // A component's own Material Instance values (a Mesh's or a Decal's) may sample other Textures.
          ...materialInstanceTextureGuidsFromScenes([scene]),
          ...skyboxFaceGuidsFromScene(scene),
          ...overlayTextureGuidsFromScene(scene),
        ];
        const textureBytes = await collectPlayTextureBytes(
          sprites,
          tileContent.tilesets,
          extraTextureGuids,
        );
        const texturePixelSizes = collectPlayTexturePixelSizes(
          sprites,
          tileContent.tilesets,
          extraTextureGuids,
        );
        const fontFacetypeBytes = await collectPlayFontFacetypeBytes(scene);
        const areaEmissions = await collectPlayAreaEmissions([scene]);
        const msdf = fontMsdfMapsFromPairs(
          await collectPlayFontMsdfPair(scene),
        );
        // Only the faces this Prefab's texts draw with (their Fonts, fallbacks and the Default Font for an empty
        // Font), so opening a Prefab never reads every Font's bytes, built-in ones included.
        const fontSources = (assetRegistry?.list({ type: "Font" }) ?? []).map((asset) => ({
          guid: asset.header.guid, path: asset.path, type: asset.header.type, payload: asset.header.payload,
        }));
        const fontFaceEntries = await collectPlayFontFaceEntries(
          new Set(fontGuidsForSceneRepresentation([scene], fontSources, "source", defaultFontGuid)),
        );
        const fontCss = collectPlayFontCssStacks();
        if (cancelled || engineRef.current !== handle) return;
        handle.setMaterialDocuments(materials.documents, materials.functions);
        await handle.registerFonts(fontFaceEntries);
        if (cancelled || engineRef.current !== handle) return;
        const assets = {
          resourceCache: handle.resourceCache,
          spritePayloads: sprites,
          tilemaps: tileContent.tilemaps,
          waters,
          ...renderTargetAssets,
          tilesets: tileContent.tilesets,
          textureBytes,
          texturePixelSizes,
          fontFacetypeBytes,
          areaEmissions,
          fontMsdfJson: msdf.json,
          fontMsdfPng: msdf.png,
          fontDefaultGuid: fontCss.fontDefaultGuid,
          fontCssStack: fontCss.fontCssStack,
          fontCssStackByGuid: fontCss.fontCssStackByGuid,
          fontPixelSize: fontCss.fontPixelSize,
          fontPixelSizeByGuid: fontCss.fontPixelSizeByGuid,
          modelBytes,
          modelPayloads,
          pixelsPerUnit: projectDocument?.settings.twoD.pixelsPerUnit,
          // A SceneLayerActor's units are design pixels: its Sprites and Tilemaps draw one per texel.
          layerSpace: overlayPrefabRef.current === true,
          sortingLayers: projectDocument?.settings.twoD.sortingLayers,
        };
        handle.setMeshAssets(assets);
        // Fonts are registered: the Inspector lays the stand-ins out with what the preview now installs.
        setOverlayLayoutOptions(editorOverlayLayoutOptions(assets));
        await handle.whenEditorModelsReady();
        if (cancelled || engineRef.current !== handle) return;
        setDropReady({ handle, loadKey: dropLoadKey });
      } catch (error) {
        // A superseded effect or a disposed load scope cancels its own requests.
        if (cancelled || engineRef.current !== handle) return;
        if (error instanceof AssetLoadError && error.code === "cancelled") return;
        console.error("[prefab] failed to load mesh assets", error);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Key on authored payload + Engine identity, not `components` array
    // identity. PrefabEditing rebuilds that list on edits that leave the
    // authored payload unchanged, which would cancel in-flight material binds.
  }, [
    previewLoadKey,
    nestedLoadKey,
    layerPreviewLoadKey,
    workingDocumentKey,
    materialLibraryKey,
    areaEmissionKey,
    textureLodKey,
    dropLoadKey,
    prefabPhysicsWorld,
    sharedEngine,
    collectPlaySpritePayloads,
    collectPlayWaterContent,
    collectPlayRenderTargets,
    collectPlayTilemapContent,
    collectPlayTextureBytes,
    collectPlayTexturePixelSizes,
    collectPlayFontFacetypeBytes,
    collectPlayAreaEmissions,
    collectPlayFontMsdfPair,
    collectPlayFontFaceEntries,
    collectPlayFontCssStacks,
    collectPlayModelBytes,
    collectPlayModelPayloads,
    collectPlayMaterialLibrary,
    projectDocument?.settings.twoD.pixelsPerUnit,
    projectDocument?.settings.twoD.sortingLayers,
    assetRegistry,
    defaultFontGuid,
    setOverlayLayoutOptions,
  ]);

  useEffect(() => {
    const handle = engineRef.current;
    if (!handle) return;
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const byPath = new Map(
      (assetRegistry?.list() ?? []).filter((asset) => asset.header.type === "Material" || asset.header.type === "MaterialInstance").map((asset) => [
        asset.path,
        asset.header.guid,
      ]),
    );
    const guids = new Set<string>();
    for (const doc of materialDocuments) {
      const guid = byPath.get(doc.ref.path);
      if (guid) guids.add(guid);
    }
    handle.setEditingMaterialGuids(guids);
  }, [materialDocuments, assetRegistry, registryEpoch, sharedEngine]);

  useEffect(() => {
    engineRef.current?.editor?.setViewportMode(viewportMode);
  }, [viewportMode]);

  useEffect(() => {
    engineRef.current?.editor?.setViewportShadingMode(viewportShadingMode);
  }, [viewportShadingMode, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.setDrawMeshCollision(collisionsVisible);
  }, [collisionsVisible, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.setShowOutlines(outlinesVisible);
  }, [outlinesVisible, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.camera.setPivotAroundCenter(pivotAroundCenter);
  }, [pivotAroundCenter, engineEpoch]);
  useEffect(() => {
    engineRef.current?.editor?.setLayerPreviews(layerPreviews?.entries ?? []);
  }, [layerPreviews, engineEpoch]);

  useEffect(() => {
    setFrameActorHandler((actorId) => {
      engineRef.current?.editor?.frameActor(actorId);
    });
    return () => setFrameActorHandler(null);
  }, [setFrameActorHandler]);

  useEffect(() => {
    engineRef.current?.editor?.gizmos.setTool(gizmoTool);
  }, [gizmoTool, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.gizmos.setSpace(gizmoSpace);
  }, [gizmoSpace, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.setLinkedScaleActors(scaleLinkedId ? [scaleLinkedId] : []);
  }, [scaleLinkedId, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.gizmos.setSnap({
      enabled: snapEnabled,
      translate: snapTranslate,
      rotateDeg: snapRotateDeg,
      scale: snapScale,
    });
    engineRef.current?.editor?.setGridSettings({
      ...prefabGridTiles(overlayPrefab, gridSize),
      cameraBounds2D: frameBounds ?? WORLD_PREFAB_FRAME,
      showGrid: gridVisible,
    });
    // Desired with no drawn content has no frame.
    if (!frameBounds) engineRef.current?.editor?.grid.setCameraBounds(null);
  }, [
    frameBounds,
    overlayPrefab,
    snapEnabled,
    gridSize,
    snapTranslate,
    snapRotateDeg,
    snapScale,
    gridVisible,
    engineEpoch,
  ]);

  useEffect(() => {
    engineRef.current?.editor?.grid.setVisible(gridVisible);
  }, [gridVisible]);

  // Desired wraps the drawn content, measured once the visuals have loaded and after each move.
  const measureContent = overlayDesign?.sizeMode === "desired";
  useEffect(() => {
    if (!measureContent) return;
    const handle = engineRef.current;
    if (!handle?.editor) return;
    const frame = requestAnimationFrame(() => {
      const ids = [...componentsRef.current.map((component) => component.id), ...(nestedPreviewRef.current?.generated.map((actor) => actor.id) ?? [])];
      const next = handle.editor?.visualBounds2D(ids) ?? null;
      setContentBounds((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    });
    return () => cancelAnimationFrame(frame);
  }, [measureContent, dropReady, previewLoadKey, previewTransformKey, engineEpoch]);

  useEffect(() => {
    const handle = engineRef.current;
    if (!handle?.editor) return;
    // A SceneLayerActor Root has no transform box: it stays on the frame pivot.
    const selectedActors = prefabSelectedActorIds(
      overlayPrefab && selectedId === PREFAB_ROOT_ID ? null : selectedId,
    );
    handle.editor.setSelectedActors(selectedActors);
    const scene = previewSceneFor(components, prefabPhysicsWorld, previewRootScale);
    handle.editor.syncSelectionDebug({
      sceneData: scene,
      selectedActorIds: selectedIds,
      audioLibrary,
      selectedComponentIds: selectedIds.includes(PREFAB_ROOT_ID)
        ? components.map((component) => component.id)
        : selectedIds.length > 0
          ? selectedIds
          : undefined,
    });
  }, [components, selectedId, selectedIds, prefabPhysicsWorld, previewRootScale, engineEpoch, audioLibrary, overlayPrefab]);

  useEffect(() => {
    if (!isTestModeEnabled()) return;
    const host = globalThis as {
      __hapticPrefabViewportTest?: {
        diagnostics: () => unknown;
        visuals: () => Array<
          MaterialViewportTestSnapshot & {
            actorId: string;
            position: [number, number, number];
            materialName: string | null;
          }
        >;
        /** Where a component's stand-in centre falls in the canvas, as 0-1 fractions (top-left origin), for a test to click it. */
        actorCanvasFraction: (componentId: string) => { x: number; y: number } | null;
      };
    };
    host.__hapticPrefabViewportTest = {
      actorCanvasFraction: (componentId) => {
        const mesh = engineRef.current?.editor?.sync.meshForActor(componentId);
        const camera = mesh?.getScene().activeCamera;
        if (!mesh || !camera) return null;
        // As the next frame draws it: render transforms are synced before every frame, not on each pose change.
        syncSceneRenderTransforms(mesh.getScene());
        mesh.computeWorldMatrix(true);
        const ndc = Vector3.TransformCoordinates(
          mesh.getBoundingInfo().boundingBox.centerWorld,
          camera.getViewMatrix().multiply(camera.getProjectionMatrix()),
        );
        return { x: (ndc.x + 1) / 2, y: (1 - ndc.y) / 2 };
      },
      diagnostics: () => {
        const handle = engineRef.current;
        if (!handle) return null;
        const scene = handle.scene;
        return {
          frames: handle.scheduler.stats(),
          pendingModels: handle.modelLoadCount(),
          camera: scene.activeCamera && { name: scene.activeCamera.name, position: scene.activeCamera.position.asArray() },
          activeMeshes: scene.getActiveMeshes().data.slice(0, scene.getActiveMeshes().length).map((mesh) => mesh.name),
          meshes: scene.meshes.map((mesh) => ({
            name: mesh.name, enabled: mesh.isEnabled(), visible: mesh.isVisible, visibility: mesh.visibility,
            vertices: mesh.getTotalVertices(), position: mesh.getAbsolutePosition().asArray(),
            material: mesh.material?.name, parent: mesh.parent?.name,
          })),
          textures: scene.textures.map((texture) => ({ name: texture.name, ready: texture.isReady(), error: texture.loadingError })),
        };
      },
      visuals: () => {
        const sync = engineRef.current?.editor?.sync;
        if (!sync) return [];
        return previewSceneFor(
          componentsRef.current,
          prefabPhysicsWorldRef.current,
          previewRootScaleRef.current,
        ).actors.flatMap((actor) => {
          const visual = sync.visualMeshesForActor(actor.id)[0];
          if (!visual) return [];
          visual.computeWorldMatrix(true);
          const position = visual.getAbsolutePosition();
          return [
            {
              ...materialViewportTestSnapshot(visual),
              actorId: actor.id,
              position: [position.x, position.y, position.z],
              materialName: visual.material?.name ?? null,
            },
          ];
        });
      },
    };
    return () => {
      delete host.__hapticPrefabViewportTest;
    };
  }, []);

  return (
    <div
      className="relative flex h-full min-h-0 min-w-0 w-full flex-col bg-background"
      data-testid="prefab-viewport-panel"
    >
      <ViewportToolbar
        testIdPrefix="prefab-"
        showDragSelect={false}
        showViewportModeToggle={!overlayPrefab}
        showGameCamera={!overlayPrefab}
        showGizmoTools={!overlayPrefab}
        onDrop={dropSelection}
        dropDisabled={dropDisabled}
        onResetCamera={() => engineRef.current?.editor?.camera.reset()}
        resetCameraDisabled={playing || preparing}
        extra={overlayDesign ? (
          <SceneLayerActorFrameControls
            design={overlayDesign}
            disabled={!classGraph}
            onChange={setOverlayDesign}
          />
        ) : undefined}
        fps={<ViewportFpsCounter scheduler={() => engineRef.current?.scheduler} testId="prefab-viewport-fps" />}
      />
      <canvas
        ref={canvasRef}
        className="h-full min-h-0 min-w-0 w-full flex-1 touch-none outline-none"
        {...focusOnPress}
        data-testid="prefab-preview-canvas"
      />
      {/* Zoom buttons rest in the corner and sit above the Game Camera preview while it shows. */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col items-end gap-2">
        <ViewportZoomControls
          drive={zoomDrive}
          disabled={playing || preparing}
          testId="prefab-viewport-zoom-controls"
        />
        <canvas
          ref={previewCanvasRef}
          hidden
          data-testid="camera-preview"
          className="pointer-events-none h-[180px] w-[320px] shrink-0 rounded-md border border-border bg-black object-contain"
        />
      </div>
      <ViewportJoystickOverlay
        speed={flySpeed}
        onFly={(forward, right) => {
          const camera = engineRef.current?.editor?.camera;
          if (camera) applyViewportJoystickSteer(camera, forward, right);
        }}
        onActiveChange={(active) => {
          const scheduler = engineRef.current?.scheduler;
          if (!scheduler) return;
          if (active) {
            joystickLeaseRef.current ??=
              scheduler.acquireContinuous("viewport-joystick");
          } else {
            joystickLeaseRef.current?.();
            joystickLeaseRef.current = null;
          }
        }}
      />
    </div>
  );
}
