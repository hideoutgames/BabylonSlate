import type { SceneMode } from "../shell/scene-document-layout";
import type { TimelinePlayhead } from "../lib/timeline-playhead";
import { timelineTransformEdit } from "../lib/timeline-transform-edit";
import { timelineKeyedAssetActors } from "../lib/timeline-keyed-assets";
import { useSceneTools } from "../context/scene-tools-context";
import { attachSceneBrushInput, type SceneBrushState } from "@haptic/render";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ContextMenuOverlay, useContextMenu, useEditorReadOnly } from "@haptic/editor-kit";
import { FocusIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import {
  applyViewportJoystickSteer,
  type NavMeshDebugOverlay,
  syncEditorPlayState,
  engineAdapterInfo,
  type EngineHandle,
  type SurfaceRest,
} from "@haptic/render";
import { type SerializedScene, applyTimelineClipToScene, isSceneWorkspaceKind, requestEditorDrop, engineCommandBus, sceneEnvironmentTextureGuid } from "@haptic/core";
import {
  useActiveDocumentId,
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useOpenDocument,
  useDocumentSceneMode,
} from "../context/document-context";
import { useKeybindChord, useKeybindCommand } from "../context/keybind-context";
import { getAppSettingsSnapshot, useDebugMode } from "../context/app-settings-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import {
  FALLBACK_PLACE_POSITION,
  useSceneEditing,
} from "../context/scene-editing-context";
import { usePlay } from "../context/play-context";
import { AreaEmissionPreparer } from "../components/area-emission-preparer";
import { ViewportToolbar } from "../components/viewport-toolbar";
import { SceneLayerPreviewSizeControls } from "../components/scene-layer-preview-size-controls";
import { useEditorSessionState, useLayerPreviewSize } from "../context/editor-session-state-context";
import { ViewportFpsCounter } from "../components/viewport-fps-counter";
import { useExtensionMenuItems } from "../components/use-extension-menu-items";
import { ViewportJoystickOverlay } from "../components/viewport-joystick";
import { ViewportZoomControls } from "../components/viewport-zoom-controls";
import { SceneLoadingDialog } from "../components/scene-loading-dialog";
import { isTestModeEnabled } from "@haptic/vfs";
import { useEditorViewportPrefs } from "../lib/viewport-engine-prefs";
import { useEditorAudioDebug } from "../lib/use-editor-audio-debug";
import { useViewportFocus } from "../lib/use-viewport-focus";
import {
  applyLiveGizmoToActor,
  type LiveGizmoTransform,
  withGizmoDesignPoses,
  takeGizmoDragScene,
} from "../lib/gizmo-drag-commit";
import { sceneStreamingEditorScene } from "../lib/scene-streaming-editor-labels";
import {
  sceneViewportRenderSettingsKey,
  sceneViewportRenderSettings,
} from "../lib/scene-viewport-load";
import { viewportProbes } from "../services/runtime-probes";
import { clipText } from "../lib/diagnostic-info";
import { useRenderSettings } from "../lib/device-render-settings";
import { formatSceneLoadReport } from "../lib/scene-load-report";
import { useViewportNavmesh } from "./use-viewport-navmesh";
import { useViewportEngine } from "./use-viewport-engine";
import { useRenderingUpdatesHeld } from "../lib/rendering-update-holds";
import {
  useViewportSceneLoad,
  type ViewportDropReady,
  type ViewportSceneLoadState,
} from "./use-viewport-scene-load";
import { useViewportEditorSync } from "./use-viewport-editor-sync";
import { useNestedPreviewExpander } from "../lib/use-scene-layer-nested-preview";
import { sceneWithNestedPreview } from "../lib/scene-layer-nested-preview";
import { useLayerComponentPreviews } from "../lib/use-layer-component-previews";
import { useOpenClassAsset } from "../lib/use-open-class-asset";
import { useSceneActorCommands } from "../lib/use-scene-actor-commands";
import {
  installViewportTestHost,
  publishViewportRenderDiagnostics,
} from "./viewport-test-host";

/** Twice the Hold Time: viewport touch gestures such as the 2D hold-then-drag marquee begin with a stationary hold. */
const VIEWPORT_MENU_HOLD_SCALE = 2;

/** What the viewport does differently per Scene mode: brushes, the Timeline preview, else Design (Script too). */
function viewportSceneMode(mode: SceneMode | undefined): "design" | "landscape" | "foliage" | "timeline" {
  return mode === "landscape" || mode === "foliage" || mode === "timeline" ? mode : "design";
}

export function ViewportPanel(_props: IDockviewPanelProps) {
  void _props;
  const readOnly = useEditorReadOnly();
  const dropViewportId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const zoomDrive = useCallback(() => engineRef.current?.editor?.zoomDrive, []);
  const releaseEngineRef = useRef<(() => void) | null>(null);
  const simulationDetachedRef = useRef(false);
  const navDebugRef = useRef<NavMeshDebugOverlay | null>(null);
  const sceneRef = useRef<SerializedScene | null>(null);
  const dragStartSceneRef = useRef<SerializedScene | null>(null);
  const { documentId } = useDocumentWorkspace();
  const { applySceneChange, getOpenDocuments } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const activeDocumentId = useActiveDocumentId();
  const {
    selectedActorIds,
    setFrameActorHandler,
    setViewportDropApi,
    setOverlayLayoutOptions,
    overlayLayoutOptions,
  } = useSceneEditing();
  const {
    flySpeed,
    cameraPreviewFrameRate,
    dropDistance,
    placeOnSurfaces,
    placementDistance,
    editorTextureLodEnabled,
    editorTextureLodQuality,
  } = useEditorViewportPrefs();
  const placementPrefsRef = useRef({ placeOnSurfaces, placementDistance });
  useEffect(() => {
    placementPrefsRef.current = { placeOnSurfaces, placementDistance };
  }, [placeOnSurfaces, placementDistance]);
  /** Placements waiting for this viewport to build their actors before resting them on their surfaces. */
  const pendingRestsRef = useRef<Array<{ rests: readonly SurfaceRest[]; mergeKey: string }>>([]);
  const [restRequests, setRestRequests] = useState(0);
  const {
    registerSimulationViewport,
    playing,
    preparing,
    editorViewsPaused,
    ensureSharedEngine,
    reportSceneViewportLoading,
  } = usePlay();
  const [engineEpoch, setEngineEpoch] = useState(0);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [navOverlayGeneration, setNavOverlayGeneration] = useState(0);
  const joystickLeaseRef = useRef<(() => void) | null>(null);
  const engineGenerationRef = useRef(0);
  const appliedRenderSettingsRef = useRef<string | null>(null);
  const loadTransitionRef = useRef(0);
  const blockingLoadRef = useRef<AbortController | null>(null);
  const [sceneLoad, setSceneLoad] = useState<ViewportSceneLoadState>({ open: false, progress: 0, phase: "Preparing Scene" });
  const [sceneReady, setSceneReady] = useState(false);
  // Play shares the project Engine; it waits for a blocking load to settle.
  const sceneLoading = sceneLoad.open && sceneLoad.failed !== true;
  useEffect(() => {
    if (!sceneLoading || !documentId || !reportSceneViewportLoading) return;
    reportSceneViewportLoading(documentId, true);
    return () => reportSceneViewportLoading(documentId, false);
  }, [documentId, reportSceneViewportLoading, sceneLoading]);
  const [dropReady, setDropReady] = useState<ViewportDropReady>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let sized = canvas.clientWidth > 0 && canvas.clientHeight > 0;
    let retryWhenVisible = false;
    const observer = new ResizeObserver(() => {
      const nextSized = canvas.clientWidth > 0 && canvas.clientHeight > 0;
      if (sized && !nextSized && blockingLoadRef.current) {
        const loading = blockingLoadRef.current;
        blockingLoadRef.current = null;
        retryWhenVisible = true;
        loading.abort();
        setSceneReady(false);
        setDropReady(null);
        setSceneLoad({ open: false, progress: 0, phase: "Preparing Scene" });
        // Disposal rejects an outstanding first-frame promise immediately.
        // Completed inactive viewports retain their handle and resources.
        releaseEngineRef.current?.();
      } else if (!sized && nextSized && retryWhenVisible) {
        retryWhenVisible = false;
        setReloadVersion((version) => version + 1);
      }
      sized = nextSized;
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const frameSelection = () => {
    engineRef.current?.editor?.frameActors(selectedActorIds);
  };
  const frameChord = useKeybindChord("viewport.frameSelection");
  useKeybindCommand("viewport.frameSelection", frameSelection, {
    enabled: selectedActorIds.length > 0,
    scopeRef: panelRef,
  });
  const focusOnPress = useViewportFocus();
  // Copy, Paste, Duplicate and Delete act on the selection with focus in the viewport (a press focuses its canvas), as
  // in the Outliner, but not while a pointer is down: a gizmo, box or marquee drag is moving the actors they edit.
  const pointerDownRef = useRef(false);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const down = () => { pointerDownRef.current = true; };
    const up = () => { pointerDownRef.current = false; };
    panel.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      panel.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  const { deleteDialog: deleteActorsDialog } = useSceneActorCommands({
    focusWithinRef: panelRef,
    enabled: () => !pointerDownRef.current && !playing && !preparing,
  });
  // Filled in once the open scene is known below; extension entries read it when they run.
  const extensionContextRef = useRef<{ path: string | null; scene: SerializedScene | null; selected: readonly string[] }>({ path: null, scene: null, selected: [] });
  const viewportExtensionItems = useExtensionMenuItems("viewport", useCallback(() => {
    const { path, scene: current, selected } = extensionContextRef.current;
    const selectedIds = new Set(selected);
    return {
      scene: path,
      actors: (current?.actors ?? []).filter((actor) => selectedIds.has(actor.id))
        .map((actor) => ({ id: actor.id, name: actor.name, classId: actor.classId })),
    };
  }, []));
  const { menu, closeMenu, bind } = useContextMenu({
    holdScale: VIEWPORT_MENU_HOLD_SCALE,
    items: [
      {
        id: "reload-scene",
        label: "Reload Scene",
        icon: <RefreshCwIcon />,
        onSelect: () => {
          setReloadVersion((version) => version + 1);
        },
      },
      {
        id: "frame-selection",
        label: "Frame Selection",
        icon: <FocusIcon />,
        shortcut: frameChord,
        onSelect: frameSelection,
      },
      ...viewportExtensionItems,
    ],
  });

  const doc = useOpenDocument(documentId);
  // The viewport is a Design, Landscape, Foliage or Timeline window (Timeline edits as Design); Script mode hides it
  // and the viewport stays as Design left it. Only a change of this mode re-renders it: the layout is not content.
  const documentMode = useDocumentSceneMode(documentId, viewportSceneMode);
  const sceneMode = documentMode === "timeline" || doc?.ref.kind !== "scene" ? "design" : documentMode;
  const sceneTools = useSceneTools();
  const overlayTransformBox = doc?.ref.kind === "scene-layer";
  const scene = isSceneWorkspaceKind(doc?.ref.kind)
    ? (doc.content as SerializedScene)
    : null;
  extensionContextRef.current = { path: doc?.ref.path ?? null, scene, selected: selectedActorIds };
  // Timeline mode: the selected clip, which the viewport shows at the playhead.
  const timelineClip = documentMode === "timeline"
    ? scene?.timelineClips?.find((clip) => clip.id === sceneTools.timelineClipId) ?? null
    : null;
  const { timelinePlayhead, timelineUnkeyed, timelineAutoKey, setTimelineUnkeyed } = sceneTools;
  useEffect(() => {
    const host = panelRef.current;
    if (!host || doc?.ref.kind !== "scene" || !registerSimulationViewport) return;
    return registerSimulationViewport({
      documentId,
      host,
      async suspend(options) {
        simulationDetachedRef.current = true;
        blockingLoadRef.current?.abort();
        loadTransitionRef.current += 1;
        // An abandoned load reports nothing more, so its dialog would stay open, modal
        // and holding background captures, over the whole Simulation.
        setSceneLoad((current) => current.open ? { open: false, progress: 0, phase: "Preparing Scene" } : current);
        const handle = engineRef.current;
        if (options?.handOverTextures) handle?.handOverTextures();
        releaseEngineRef.current?.();
        if (handle) await handle.whenReleased();
      },
      restore() {
        simulationDetachedRef.current = false;
        setReloadVersion((version) => version + 1);
      },
    });
  }, [doc?.ref.kind, documentId, registerSimulationViewport]);

  const editorScene = useMemo(() => scene && sceneStreamingEditorScene(scene, (guid) => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const asset = assetRegistry?.getByGuid?.(guid);
    return asset?.header.type === "Scene" ? asset.header.name : undefined;
  }), [scene, assetRegistry, registryEpoch]);
  // The previewed scene, at the playhead when the document or the unkeyed changes change; playback
  // and scrubbing apply it directly below. The document is never written.
  const shownScene = useMemo(() => editorScene && timelineClip
    ? applyTimelineClipToScene(editorScene, timelineClip, Math.min(timelineClip.length, timelinePlayhead.get()), timelineUnkeyed)
    : editorScene, [editorScene, timelineClip, timelinePlayhead, timelineUnkeyed]);
  // A Scene Layer draws the nested content Play realizes in it (Switcher entries, list items) as generated actors
  // after the document's: the viewport lays them out and draws them as Play's, and the document never holds them.
  const expandNested = useNestedPreviewExpander({ documentId, layoutOptions: overlayLayoutOptions });
  const expandNestedRef = useRef(expandNested);
  expandNestedRef.current = expandNested;
  const shown = useMemo(() => shownScene && overlayTransformBox ? sceneWithNestedPreview(shownScene, expandNested) : null,
    [shownScene, overlayTransformBox, expandNested]);
  const nestedPreview = shown?.preview ?? null;
  // Picks map through what the viewport last loaded: the rendered scene's preview, or a Timeline frame's.
  const nestedPreviewRef = useRef(nestedPreview);
  nestedPreviewRef.current = nestedPreview;
  const viewportScene = shown?.scene ?? shownScene;
  const openNestedClass = useOpenClassAsset();
  const openNestedClassRef = useRef(openNestedClass);
  openNestedClassRef.current = openNestedClass;
  // Layer Components preview their sources' content on their quads; its actors join the asset collection only, as do
  // the assets Timeline Clips key.
  const layerPreviews = useLayerComponentPreviews(overlayTransformBox ? null : scene?.actors);
  const contentScene = useMemo(() => {
    if (!scene) return scene;
    const extra = [
      ...(nestedPreview?.generated ?? []), ...(layerPreviews?.contentActors ?? []), ...timelineKeyedAssetActors(scene, timelineUnkeyed),
    ];
    return extra.length > 0 ? { ...scene, actors: [...scene.actors, ...extra] } : scene;
  }, [scene, nestedPreview, layerPreviews, timelineUnkeyed]);
  const brushStateRef = useRef<SceneBrushState | null>(null);
  const group = scene?.settings.foliageGroups?.find((entry) => entry.id === sceneTools.groupId);
  brushStateRef.current = {
    ...sceneTools, scene, mode: sceneMode,
    enabled: !readOnly && activeDocumentId === documentId && sceneReady && !sceneLoad.open && !playing && !preparing,
    group: group ? { ...group, models: group.models.filter((model) => assetRegistry?.getByGuid?.(model.modelGuid)?.header.type === "Model") } : undefined,
  };
  useEffect(() => {
    const handle = engineRef.current; const canvas = canvasRef.current;
    if (!handle || !canvas || sceneMode === "design" || activeDocumentId !== documentId || playing || preparing) return;
    // The document itself, which holds an edit before this panel renders with it.
    const currentScene = () => (getOpenDocuments().find((open) => open.id === documentId)?.content ?? null) as SerializedScene | null;
    return attachSceneBrushInput(handle, canvas, {
      getState: () => ({ ...brushStateRef.current!, scene: currentScene() }),
      commit: (next, before) => currentScene() === before ? applySceneChange(documentId, next) : Promise.resolve(false),
      onError: (error) => engineCommandBus.dispatch({ type: "log", message: `Scene brush could not apply: ${String(error)}` }),
    });
  }, [engineEpoch, sceneMode, sceneTools.landscapeTool, sceneTools.foliageTool, documentId, activeDocumentId, playing, preparing, applySceneChange, getOpenDocuments]);
  // Each render tests every actor against the selection: a set, not a scan of the id list per actor.
  const selectedActorIdSet = useMemo(() => new Set(selectedActorIds), [selectedActorIds]);
  const audioLibrary = useEditorAudioDebug(Boolean(scene?.actors.some((actor) =>
    selectedActorIdSet.has(actor.id) &&
    actor.components.some((component) => component.classId === "AudioComponent"),
  )));
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  const requestedRenderSettingsKey = sceneViewportRenderSettingsKey(
    renderSettings,
    scene?.settings.celShading,
    scene?.settings.shadowOverrides,
    scene?.settings.environmentLighting,
    scene?.settings.environmentSource === "skybox" ? "skybox" : scene ? sceneEnvironmentTextureGuid(scene.settings) : null,
    scene?.settings.effectsOverrides,
    scene?.settings.pixelArt,
    scene?.settings.water,
  );
  const environmentSettingsKey = JSON.stringify(projectDocument?.settings.render.environmentLighting ?? {});
  const environmentSettingsRef = useRef(projectDocument?.settings.render.environmentLighting);
  environmentSettingsRef.current = projectDocument?.settings.render.environmentLighting;
  const [renderSettingsKey, setRenderSettingsKey] = useState(requestedRenderSettingsKey);
  // Shading changes replace compiled material ownership. Other rendering settings
  // are reconciled by the existing scene quality, lighting and material controllers.
  const renderMode = useMemo(
    () => (JSON.parse(renderSettingsKey) as { mode: "pbr" | "cel" }).mode,
    [renderSettingsKey],
  );
  // An open settings window holds the update (rendering-update-holds.ts): its
  // blocking dialog would otherwise open over the modal that made the change.
  const renderingUpdatesHeld = useRenderingUpdatesHeld();
  useEffect(() => {
    if (renderingUpdatesHeld) return;
    const timer = window.setTimeout(() => setRenderSettingsKey(requestedRenderSettingsKey), 150);
    return () => window.clearTimeout(timer);
  }, [requestedRenderSettingsKey, renderingUpdatesHeld]);

  useEffect(() => {
    if (requestedRenderSettingsKey !== renderSettingsKey || appliedRenderSettingsRef.current !== renderSettingsKey) return;
    engineRef.current?.setRenderSettings(sceneViewportRenderSettings(renderSettingsKey, environmentSettingsRef.current));
  }, [environmentSettingsKey, requestedRenderSettingsKey, renderSettingsKey, engineEpoch]);

  useEffect(() => {
    sceneRef.current = scene;
  }, [scene]);

  useViewportNavmesh({ engineRef, sceneRef, navDebugRef, navOverlayGeneration, doc, scene });

  const timelineRef = useRef<{
    clipId: string;
    playhead: TimelinePlayhead;
    autoKey: boolean;
    unkeyed: ReadonlyMap<string, unknown>;
    setUnkeyed: (unkeyed: ReadonlyMap<string, unknown>) => void;
  } | null>(null);
  timelineRef.current = timelineClip
    ? { clipId: timelineClip.id, playhead: timelinePlayhead, autoKey: timelineAutoKey, unkeyed: timelineUnkeyed, setUnkeyed: setTimelineUnkeyed }
    : null;
  /**
   * Commits moved actors while the viewport previews a clip, whose animated channels are never stored on them.
   * False when no clip is previewed.
   */
  const commitPreviewedTransforms = useCallback((current: SerializedScene, lives: readonly LiveGizmoTransform[]) => {
    const timeline = timelineRef.current;
    const clip = timeline && current.timelineClips?.find((entry) => entry.id === timeline.clipId);
    if (!timeline || !clip) return false;
    // Tracked channels take keys (Auto Key) or unkeyed values; the rest edit the document.
    const edit = timelineTransformEdit(current, clip, Math.min(clip.length, timeline.playhead.get()), lives, {
      autoKey: timeline.autoKey,
      unkeyed: timeline.unkeyed,
      newId: () => crypto.randomUUID(),
    });
    if (edit.unkeyed.size) timeline.setUnkeyed(new Map([...timeline.unkeyed, ...edit.unkeyed]));
    if (edit.scene !== current) void applySceneChange(documentId, edit.scene);
    return true;
  }, [applySceneChange, documentId]);
  /** Turn the mesh state a gizmo drag left behind into one scene command. */
  const commitGizmoTransform = useCallback(() => {
    const handle = engineRef.current;
    const current = takeGizmoDragScene(dragStartSceneRef);
    const lives = handle?.editor?.selectedActorTransforms() ?? [];
    if (!handle || !current || lives.length === 0) return;
    if (commitPreviewedTransforms(current, lives)) return;
    // A top-level Scene Layer element's mesh is where layout drew it for the Preview Size's view, at its centre; its
    // stored pose is its design pose (Position at its Canvas Alignment point), so the drag is stored as the design pose
    // layout draws exactly there. The layout options are the viewport's own, its Preview Size included.
    const layoutOptions = current.overlayEditor ? handle.editor?.overlayLayoutOptions?.() ?? overlayLayoutOptions : null;
    const next: SerializedScene = { ...current, actors: withGizmoDesignPoses(current.actors, lives, layoutOptions) };
    void applySceneChange(documentId, next);
  }, [applySceneChange, commitPreviewedTransforms, documentId, overlayLayoutOptions]);
  /** A paused Game Camera pilot gesture becomes one undoable move of the camera actor. */
  const commitPilotedActor = useCallback((live: LiveGizmoTransform) => {
    const current = sceneRef.current;
    if (!current || commitPreviewedTransforms(current, [live])) return;
    void applySceneChange(documentId, {
      ...current,
      actors: current.actors.map((entry) => entry.id === live.actorId ? applyLiveGizmoToActor(entry, live) : entry),
    });
  }, [applySceneChange, commitPreviewedTransforms, documentId]);
  /** A released shape handle becomes one undoable component property change. */
  const commitComponentShape = useCallback((edit: { actorId: string; componentId: string; properties: Record<string, unknown> }) => {
    const current = sceneRef.current;
    if (!current) return;
    void applySceneChange(documentId, {
      ...current,
      actors: current.actors.map((actor) => actor.id !== edit.actorId ? actor : {
        ...actor,
        components: actor.components.map((component) => component.id !== edit.componentId ? component : {
          ...component,
          properties: { ...component.properties, ...edit.properties },
        }),
      }),
    });
  }, [applySceneChange, documentId]);

  const dropDisabled = readOnly || !sceneReady || dropReady?.scene !== scene ||
    dropReady?.handle !== engineRef.current || playing || preparing || !scene?.actors.some(
    (actor) => !actor.locked && selectedActorIdSet.has(actor.id),
  );
  const dropSelection = () => {
    const current = sceneRef.current;
    if (dropDisabled || !current) return;
    const actorIds = current.actors
      .filter((actor) => !actor.locked && selectedActorIdSet.has(actor.id))
      .map((actor) => actor.id);
    const transforms = requestEditorDrop(dropViewportId, actorIds, dropDistance);
    if (transforms.length === 0 || commitPreviewedTransforms(current, transforms)) return;
    const byId = new Map(transforms.map((transform) => [transform.actorId, transform]));
    void applySceneChange(documentId, {
      ...current,
      actors: current.actors.map((actor) => {
        const transform = byId.get(actor.id);
        return transform ? applyLiveGizmoToActor(actor, transform) : actor;
      }),
    });
  };

  const { marqueeRect } = useViewportEngine({
    dropViewportId,
    canvasRef,
    previewCanvasRef,
    engineRef,
    releaseEngineRef,
    simulationDetachedRef,
    engineGenerationRef,
    loadTransitionRef,
    blockingLoadRef,
    appliedRenderSettingsRef,
    environmentSettingsRef,
    navDebugRef,
    sceneRef,
    dragStartSceneRef,
    joystickLeaseRef,
    nestedPreviewRef,
    openNestedClassRef,
    renderSettingsKey,
    renderMode,
    reloadVersion,
    overlayTransformBox,
    flySpeed,
    cameraPreviewFrameRate,
    commitGizmoTransform,
    commitPilotedActor,
    commitComponentShape,
    setSceneLoad,
    setSceneReady,
    setDropReady,
    setEngineEpoch,
    setNavOverlayGeneration,
    setReloadVersion,
  });

  useEffect(() => {
    setFrameActorHandler((actorIds) => {
      engineRef.current?.editor?.frameActors(actorIds);
    });
    return () => setFrameActorHandler(null);
  }, [setFrameActorHandler]);

  useEffect(() => {
    setViewportDropApi({
      containsClientPoint: (clientX, clientY) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return false;
        return (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        );
      },
      placementAtClient: (clientX, clientY) => {
        const editor = engineRef.current?.editor;
        if (!editor) return null;
        const { placeOnSurfaces, placementDistance } = placementPrefsRef.current;
        if (placeOnSurfaces) return editor.surfacePlacementAtClient(clientX, clientY, placementDistance);
        const position = editor.worldPositionAtClient(clientX, clientY);
        return position ? { position, normal: null } : null;
      },
      placementAtViewCenter: () => {
        const editor = engineRef.current?.editor;
        if (!editor) return { position: FALLBACK_PLACE_POSITION, normal: null };
        const { placeOnSurfaces, placementDistance } = placementPrefsRef.current;
        return placeOnSurfaces
          ? editor.surfacePlacementAtViewCenter(placementDistance)
          : { position: editor.worldPositionAtViewCenter(), normal: null };
      },
      restOnSurface: (rests, mergeKey) => {
        pendingRestsRef.current.push({ rests, mergeKey });
        setRestRequests((count) => count + 1);
      },
    });
    return () => setViewportDropApi(null);
  }, [setViewportDropApi]);

  // Once the viewport has built a placement's actors (models included), rest
  // their bounds on the surfaces they hit, in the placement's Undo step. An
  // actor moved or removed since its placement keeps what the user did.
  useEffect(() => {
    const handle = engineRef.current;
    const current = sceneRef.current;
    if (pendingRestsRef.current.length === 0 || !handle?.editor || !current) return;
    if (dropReady?.handle !== handle || dropReady.scene !== current) return;
    const pending = pendingRestsRef.current;
    pendingRestsRef.current = [];
    let next = current;
    for (const { rests, mergeKey } of pending) {
      const placed = rests.filter((rest) => {
        const actor = next.actors.find((entry) => entry.id === rest.actorId);
        return actor?.transform.position.every((value, index) => value === rest.point[index]) === true;
      });
      const transforms = placed.length > 0 ? handle.editor.restActorsOnSurface(placed) : [];
      if (transforms.length === 0) continue;
      const byId = new Map(transforms.map((transform) => [transform.actorId, transform]));
      next = {
        ...next,
        actors: next.actors.map((actor) => {
          const transform = byId.get(actor.id);
          return transform ? applyLiveGizmoToActor(actor, transform) : actor;
        }),
      };
      void applySceneChange(documentId, next, { mergeKey });
    }
  }, [applySceneChange, documentId, dropReady, restRequests]);

  useEffect(() => {
    if (engineRef.current) {
      // Paused, not released, while Play keeps it (`keepEditorViewsForPlay`): Stop shows it again at once.
      syncEditorPlayState(engineRef.current, editorViewsPaused);
      // Keep the view registered so its loading permit can present one frame.
      if (!sceneReady) engineRef.current.setPaused(true);
    }
  }, [editorViewsPaused, sceneReady, engineEpoch]);

  const { areaTextureGuids } = useViewportSceneLoad({
    scene,
    setOverlayLayoutOptions,
    contentScene,
    editorScene: viewportScene,
    scenePath: doc?.ref.path,
    requestedRenderSettingsKey,
    renderSettingsKey,
    renderingUpdatesHeld,
    engineEpoch,
    dropReady,
    editorTextureLodEnabled,
    editorTextureLodQuality,
    canvasRef,
    engineRef,
    releaseEngineRef,
    simulationDetachedRef,
    blockingLoadRef,
    loadTransitionRef,
    engineGenerationRef,
    appliedRenderSettingsRef,
    environmentSettingsRef,
    setDropReady,
    setSceneReady,
    setSceneLoad,
  });

  useViewportEditorSync({ engineRef, engineEpoch, scene, sceneMode, audioLibrary, documentId });
  const sessionState = useEditorSessionState();
  const layerPreviewSize = useLayerPreviewSize(doc?.ref.kind === "scene-layer" ? documentId : null);
  useEffect(() => {
    engineRef.current?.editor?.setLayerPreviews(layerPreviews?.entries ?? []);
  }, [engineEpoch, layerPreviews, sceneReady]);

  // Scrubbing and playback re-apply the preview without React state, so the pose path keeps up.
  const previewRef = useRef({ editorScene, timelineClip, timelineUnkeyed, sceneReady });
  previewRef.current = { editorScene, timelineClip, timelineUnkeyed, sceneReady };
  const sceneAssetGuidRef = useRef<string | undefined>(undefined);
  sceneAssetGuidRef.current = doc?.ref.path ? assetRegistry?.getByPath?.(doc.ref.path)?.header.guid : undefined;
  const previewing = timelineClip !== null;
  const overlayRef = useRef(overlayTransformBox);
  overlayRef.current = overlayTransformBox;
  useEffect(() => {
    if (!previewing) return;
    return timelinePlayhead.subscribe(() => {
      const { editorScene: base, timelineClip: clip, timelineUnkeyed: unkeyed, sceneReady: ready } = previewRef.current;
      const handle = engineRef.current;
      if (!handle || !base || !clip || !ready || dragStartSceneRef.current || simulationDetachedRef.current) return;
      let frame = applyTimelineClipToScene(base, clip, Math.min(clip.length, timelinePlayhead.get()), unkeyed);
      // The frame's own nested preview: a list a track scrolls shows the items of this frame's window.
      if (overlayRef.current) {
        const framed = sceneWithNestedPreview(frame, expandNestedRef.current);
        frame = framed.scene;
        nestedPreviewRef.current = framed.preview;
      }
      handle.loadScene(frame, { sceneAssetGuid: sceneAssetGuidRef.current });
    });
  }, [previewing, timelinePlayhead]);

  useEffect(() => {
    if (!isTestModeEnabled()) return;
    return installViewportTestHost({ engineRef, canvasRef, sceneRef, dragStartSceneRef, commitGizmoTransform, ensureSharedEngine });
  }, [commitGizmoTransform, ensureSharedEngine]);

  useEffect(() => {
    // Explicitly opt in for Computer Use's read-only DOM inspection. Ordinary
    // editor sessions and performance fixtures do not serialize diagnostics.
    if (import.meta.env.VITE_TEST_MODE !== "true" || !isTestModeEnabled() ||
      new URLSearchParams(location.search).get("renderDiagnostics") !== "1") return;
    const panel = panelRef.current;
    const canvas = canvasRef.current;
    const handle = engineRef.current;
    if (!panel || !canvas || !handle || !sceneReady || sceneLoad.open ||
      requestedRenderSettingsKey !== renderSettingsKey) return;
    return publishViewportRenderDiagnostics({ panel, canvas, handle, engineRef, requestedRenderSettingsKey });
  }, [engineEpoch, sceneReady, sceneLoad.open, requestedRenderSettingsKey, renderSettingsKey]);

  const debugMode = useDebugMode();
  const loadStartedRef = useRef<number | null>(null);
  useEffect(() => {
    loadStartedRef.current = sceneLoad.open ? (loadStartedRef.current ?? performance.now()) : null;
  }, [sceneLoad.open]);
  /** Read lazily: a failed or disposed Engine may no longer report its adapter. */
  const viewportAdapter = () => {
    const engine = engineRef.current?.engine;
    try { return engine ? engineAdapterInfo(engine) : null; } catch { return null; }
  };
  const copyLoadDetails = () => {
    const render = renderSettings;
    const appSettings = getAppSettingsSnapshot().settings;
    return formatSceneLoadReport({
      surface: "Scene Viewport",
      scene: doc?.ref.path ?? null,
      phase: sceneLoad.phase,
      progress: sceneLoad.failed ? null : sceneLoad.progress,
      failed: sceneLoad.failed === true,
      rendering: sceneLoad.rendering,
      elapsedMs: loadStartedRef.current === null ? null : performance.now() - loadStartedRef.current,
      error: sceneLoad.error,
      gpu: sceneLoad.gpu ?? viewportAdapter(),
      details: [
        `Rendering: Scalability ${clipText(JSON.stringify(render?.quality ?? "default"), 160)}, mode ${render?.mode ?? "default"}`,
        `Engine Settings: resolution scale ${appSettings.editorResolutionScale ?? "from Scalability"}, post-processing ${appSettings.editorPostProcessing ?? true ? "on" : "off"}, viewport cap ${appSettings.viewportFrameCap} fps, half rate when idle ${appSettings.viewportIdleHalfRate ? "on" : "off"}`,
        `Scene: ${scene?.actors.length ?? 0} actors`,
      ],
    });
  };

  const probeStateRef = useRef({ sceneReady, sceneLoad });
  probeStateRef.current = { sceneReady, sceneLoad };
  useEffect(() => documentId ? viewportProbes.register(documentId, {
    ready: () => probeStateRef.current.sceneReady && !probeStateRef.current.sceneLoad.open,
    failed: () => probeStateRef.current.sceneLoad.failed === true,
    phase: () => probeStateRef.current.sceneLoad.open ? probeStateRef.current.sceneLoad.phase : null,
    error: () => probeStateRef.current.sceneLoad.error,
    gpu: () => probeStateRef.current.sceneLoad.gpu ?? viewportAdapter(),
  }) : undefined, [documentId]);

  return (
    <div
      ref={panelRef}
      className="relative flex h-full min-h-0 min-w-0 w-full flex-col bg-background"
      data-testid="viewport-panel"
      aria-busy={requestedRenderSettingsKey !== renderSettingsKey || sceneLoad.open}
      data-scene-ready={sceneReady ? "true" : "false"}
      {...bind}
    >
      <AreaEmissionPreparer guids={areaTextureGuids} />
      <ViewportToolbar
        onDrop={dropSelection}
        dropDisabled={dropDisabled}
        onResetCamera={() => engineRef.current?.editor?.camera.reset()}
        resetCameraDisabled={!sceneReady || playing || preparing}
        showViewportModeToggle={doc?.ref.kind !== "scene-layer"}
        showGameCamera={doc?.ref.kind !== "scene-layer"}
        showPixelArt={doc?.ref.kind === "scene"}
        showGizmoTools={!overlayTransformBox}
        extra={doc?.ref.kind === "scene-layer" ? (
          <SceneLayerPreviewSizeControls
            size={layerPreviewSize}
            disabled={playing || preparing}
            onChange={(next) => sessionState.saveLayerPreviewSize(documentId, next)}
          />
        ) : undefined}
        brush={sceneMode === "landscape" || sceneMode === "foliage" ? { mode: sceneMode, scene, disabled: readOnly || !sceneReady || playing || preparing } : null}
        fps={<ViewportFpsCounter scheduler={() => engineRef.current?.scheduler} />}
      />
      <canvas
        ref={canvasRef}
        // A view paused for a session (kept under Play, shown again when Play stops at a breakpoint) takes no pointer
        // input: a pick or gizmo drag would change what it shows while it draws nothing and the documents are locked.
        className="h-full min-h-0 min-w-0 w-full flex-1 touch-none outline-none"
        {...focusOnPress}
        style={editorViewsPaused ? { pointerEvents: "none" } : undefined}
        data-testid="viewport-canvas"
      />
      {sceneLoad.failed && !sceneLoad.open ? (
        // The failed load released the Engine; keep Retry reachable after Close.
        <Empty
          className="absolute inset-0 rounded-none border-0 bg-background"
          data-testid="viewport-load-failed"
        >
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlertIcon />
            </EmptyMedia>
            <EmptyTitle>{sceneLoad.rendering ? "Rendering Update Failed" : "Scene Loading Failed"}</EmptyTitle>
            <EmptyDescription>
              {sceneLoad.phase === "Loading Document"
                ? "The scene document could not be read."
                : "The viewport could not finish loading. Adjust the scene or rendering settings, then retry."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]"
              data-testid="viewport-load-retry"
              onClick={() => setReloadVersion((version) => version + 1)}
            >
              Retry
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}
      {marqueeRect ? (
        <div
          data-testid="viewport-marquee"
          className="pointer-events-none absolute z-10 border border-dashed border-primary bg-primary/15"
          style={{
            left: marqueeRect.x,
            top: marqueeRect.y,
            width: marqueeRect.width,
            height: marqueeRect.height,
          }}
        />
      ) : null}
      {/* Zoom buttons rest in the corner and sit above the Game Camera preview while it shows. */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col items-end gap-2">
        {/* The failed-load placeholder covers the viewport; the buttons would sit on top of it. */}
        {sceneLoad.failed && !sceneLoad.open ? null : (
          <ViewportZoomControls drive={zoomDrive} disabled={!sceneReady || playing || preparing} />
        )}
        <canvas
          ref={previewCanvasRef}
          hidden
          data-testid="camera-preview"
          className="pointer-events-none h-[180px] w-[320px] shrink-0 rounded-md border border-border bg-black object-contain"
        />
      </div>
      <ViewportJoystickOverlay
        speed={flySpeed}
        frames={() => engineRef.current?.editor?.frames}
        onFly={(forward, right) => {
          const navigation = engineRef.current?.editor?.navigation;
          if (navigation) applyViewportJoystickSteer(navigation, forward, right);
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
      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
      {deleteActorsDialog}
      <SceneLoadingDialog
        open={sceneLoad.open}
        progress={sceneLoad.progress}
        phase={sceneLoad.phase}
        count={sceneLoad.count}
        failed={sceneLoad.failed}
        rendering={sceneLoad.rendering}
        onRetry={() => setReloadVersion((version) => version + 1)}
        onDismiss={() => setSceneLoad((current) => ({ ...current, open: false }))}
        onCopyDetails={debugMode ? copyLoadDetails : undefined}
      />
    </div>
  );
}
