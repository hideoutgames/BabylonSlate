import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { OverlayLayoutOptions, ViewportMode } from "@haptic/core";
import type {
  EditorCameraController,
  EditorCameraSessionState,
  GizmoSpace,
  GizmoTool,
  SurfacePlacement,
  SurfaceRest,
  ViewportShadingMode,
} from "@haptic/render";
import { useEditorSessionState } from "./editor-session-state-context";
import { DocumentActionsContext } from "./document-context-hooks";

export type ViewportDropApi = {
  containsClientPoint(clientX: number, clientY: number): boolean;
  /**
   * Where a new actor dropped at a client point goes: with Place on Surfaces in
   * 3D, the surface, else the grid, a trace from the camera hits within the
   * Placement Trace Distance (or the trace's end); otherwise the view plane. Null without a
   * laid-out viewport.
   */
  placementAtClient(clientX: number, clientY: number): SurfacePlacement | null;
  /** Where a new actor placed without a pointer (Place Actors) goes, traced along the middle of the view. */
  placementAtViewCenter(): SurfacePlacement;
  /**
   * After the viewport has built the placed actors, rest their bounds on the
   * surfaces they hit and commit that under `mergeKey`, the key their
   * placement was committed with, so both are one Undo step.
   */
  restOnSurface(rests: readonly SurfaceRest[], mergeKey: string): void;
};

export const FALLBACK_PLACE_POSITION: [number, number, number] = [0, 0, 0];


export type SceneShapeEditTarget = { actorId: string; componentId: string };

export interface SceneEditingContextValue {
  /**
   * Actor ids selected in the viewport, outliner and details panel; the first is
   * the primary selection the Inspector shows. Actors that leave the document
   * (Undo, Redo, delete, external reload) leave it too.
   */
  selectedActorIds: string[];
  selectActor: (actorId: string | null, additive?: boolean) => void;
  setSelectedActorIds: (actorIds: string[]) => void;
  /**
   * Counts actor selections made through `selectActor` and
   * `setSelectedActorIds`, a repeat of the current selection included; the
   * pruning of removed actors does not count. Timeline mode's Inspector reads it
   * to tell which surface was selected last (`SceneTools.timelineInspectorSubject`).
   */
  actorSelectionVersion: number;
  /** Session-only component whose shape handles override the selected actor's default. */
  shapeEditTarget: SceneShapeEditTarget | null;
  setShapeEditTarget: (target: SceneShapeEditTarget | null) => void;
  gizmoTool: GizmoTool;
  setGizmoTool: (tool: GizmoTool) => void;
  /** Move/rotate handle orientation; scale always uses local axes. */
  gizmoSpace: GizmoSpace;
  setGizmoSpace: (space: GizmoSpace) => void;
  snapEnabled: boolean;
  setSnapEnabled: (enabled: boolean) => void;
  gridVisible: boolean;
  setGridVisible: (visible: boolean) => void;
  /** Live viewport navmesh overlay; persisted via `settings.showNavmesh`. */
  navmeshVisible: boolean;
  setNavmeshVisible: (visible: boolean) => void;
  /** Session-only MeshComponent collision dashes. Default off. */
  collisionsVisible: boolean;
  setCollisionsVisible: (visible: boolean) => void;
  /** Session-only selection outlines (3D silhouettes and 2D bounds rectangles). Default on. */
  outlinesVisible: boolean;
  setOutlinesVisible: (visible: boolean) => void;
  /**
   * Session-only: whether the viewport shows the world as Pixel Art where the project or the Scene turns it on.
   * Default on; off draws the world at the screen's resolution, to edit by.
   */
  pixelArtVisible: boolean;
  setPixelArtVisible: (visible: boolean) => void;
  /** One-shot Drag Select; unpresses after the next tap or marquee. */
  dragSelectActive: boolean;
  setDragSelectActive: (active: boolean) => void;
  /** Live viewport mode; the scene document holds the per-scene default. */
  viewportMode: ViewportMode;
  setViewportMode: (mode: ViewportMode) => void;
  /** Session-only Game Camera preview of the named Default Camera. */
  previewGameCamera: boolean;
  setPreviewGameCamera: (enabled: boolean) => void;
  /** Session-only 3D orbit around the current look-at point. */
  pivotAroundCenter: boolean;
  setPivotAroundCenter: (enabled: boolean) => void;
  /** Session-only actor shading overlay (PBR / Unlit / Wireframe). */
  viewportShadingMode: ViewportShadingMode;
  setViewportShadingMode: (mode: ViewportShadingMode) => void;
  /** Frame the box around all the given actors in the viewport. */
  frameActor: (...actorIds: string[]) => void;
  setFrameActorHandler: (handler: ((actorIds: readonly string[]) => void) | null) => void;
  /** Scene viewport hit-test and screen-to-world for Outliner drop / Place Actors. */
  viewportDropApi: ViewportDropApi;
  setViewportDropApi: (api: ViewportDropApi | null) => void;
  /**
   * Editor camera pose across viewport remounts (Focus, Windows, idle-unmount,
   * closing and reopening the tab) for the rest of the project session, and
   * remembered for the document's asset in `layout.json` so it opens there
   * again after the project is reopened.
   */
  saveEditorCameraPose: (state: EditorCameraSessionState) => void;
  loadEditorCameraPose: () => EditorCameraSessionState | null;
  /**
   * A mounted viewport's live camera, which `layout.json` remembers on Save All,
   * closing the project and the camera layout writer; its moves are reported
   * to that writer. Returns its removal.
   */
  registerLiveEditorCamera: (camera: EditorCameraController) => () => void;
  /**
   * The asset inputs (fonts, Texture pixel sizes, Pixels per Unit) the viewport lays this Scene Layer or SceneLayerActor
   * Prefab out with (`editorOverlayLayoutOptions`), set once its fonts are registered; null until then. The Inspector
   * lays the current document out with them, so its laid-out sizes never wait for the viewport.
   */
  overlayLayoutOptions: OverlayLayoutOptions | null;
  setOverlayLayoutOptions: (options: OverlayLayoutOptions | null) => void;
}

const SceneEditingContext = createContext<SceneEditingContextValue | null>(null);

/**
 * Keep live viewport mode aligned with the scene document so undo/redo of
 * SetViewportModeCommand restores the camera, not only the serialized field.
 */
function resolveDocumentViewportMode(
  mode: ViewportMode | undefined | null,
): ViewportMode {
  return mode === "2d" ? "2d" : "3d";
}

/** Drop a newly locked actor from the live selection; unlock does not reselect. */
export function selectionAfterLockChange(
  selectedActorIds: readonly string[],
  actorId: string,
  locked: boolean,
): string[] {
  if (!locked) return [...selectedActorIds];
  return selectedActorIds.filter((id) => id !== actorId);
}

/**
 * The selection without the actors that left the document between two of its
 * versions. Ids the earlier version did not have stay: a placement selects its
 * actors before they join the document. Returns `selected` itself when nothing
 * left.
 */
export function selectionAfterActorsChange(
  selected: readonly string[],
  previousActors: readonly { id: string }[],
  nextActors: readonly { id: string }[],
): readonly string[] {
  if (selected.length === 0) return selected;
  const remaining = new Set(nextActors.map((actor) => actor.id));
  const removed = new Set(previousActors.filter((actor) => !remaining.has(actor.id)).map((actor) => actor.id));
  return selected.some((id) => removed.has(id)) ? selected.filter((id) => !removed.has(id)) : selected;
}

export function SceneEditingProvider({
  children,
  documentId,
  documentActors,
  initialViewportMode = "3d",
  initialViewportShadingMode = "pbr",
  documentViewportMode,
  documentSnapEnabled,
  documentGridVisible,
  documentNavmeshVisible,
  initialOverlayLayoutOptions = null,
}: {
  children: ReactNode;
  /** Layout inputs before a viewport sets them (tests and previews without a viewport). */
  initialOverlayLayoutOptions?: OverlayLayoutOptions | null;
  /**
   * When set, the camera pose is kept in the project session store for this
   * document; without it the pose lives only as long as this provider.
   */
  documentId?: string;
  initialViewportMode?: ViewportMode;
  initialViewportShadingMode?: ViewportShadingMode;
  /**
   * The Scene or Scene Layer document's actors. Whenever a new version drops
   * selected actors, they leave the selection here, the one place that prunes it.
   */
  documentActors?: readonly { id: string }[];
  /** When the scene document's viewportMode changes (undo/redo/load), sync live mode. */
  documentViewportMode?: ViewportMode;
  /** When the scene document's grid.snapEnabled changes, sync the toolbar toggle. */
  documentSnapEnabled?: boolean;
  /** When the scene document's grid.showGrid changes, sync the toolbar toggle. */
  documentGridVisible?: boolean;
  /** When the scene document's showNavmesh changes, sync the toolbar toggle. */
  documentNavmeshVisible?: boolean;
}) {
  const [selectedActorIds, setSelectionState] = useState<string[]>([]);
  const [actorSelectionVersion, setActorSelectionVersion] = useState(0);
  // Pruned while rendering the new document version, so no panel ever sees a
  // removed actor as selected (the Inspector shows the first id).
  const [actorsSeen, setActorsSeen] = useState(documentActors);
  if (actorsSeen !== documentActors) {
    setActorsSeen(documentActors);
    if (actorsSeen && documentActors) {
      const pruned = selectionAfterActorsChange(selectedActorIds, actorsSeen, documentActors);
      if (pruned !== selectedActorIds) setSelectionState([...pruned]);
    }
  }
  const [shapeEditTarget, setShapeEditTarget] = useState<SceneShapeEditTarget | null>(null);
  const [gizmoTool, setGizmoTool] = useState<GizmoTool>("translate");
  const [gizmoSpace, setGizmoSpace] = useState<GizmoSpace>("world");
  const [snapEnabled, setSnapEnabled] = useState(
    documentSnapEnabled ?? false,
  );
  const [gridVisible, setGridVisible] = useState(
    documentGridVisible ?? true,
  );
  const [navmeshVisible, setNavmeshVisible] = useState(
    documentNavmeshVisible ?? false,
  );
  const [collisionsVisible, setCollisionsVisible] = useState(false);
  const [outlinesVisible, setOutlinesVisible] = useState(true);
  const [pixelArtVisible, setPixelArtVisible] = useState(true);
  const [dragSelectActive, setDragSelectActive] = useState(false);
  const [viewportMode, setViewportMode] = useState<ViewportMode>(
    resolveDocumentViewportMode(documentViewportMode ?? initialViewportMode),
  );
  const [previewGameCamera, setPreviewGameCamera] = useState(false);
  const [pivotAroundCenter, setPivotAroundCenter] = useState(false);
  const [viewportShadingMode, setViewportShadingMode] =
    useState<ViewportShadingMode>(initialViewportShadingMode);
  const [overlayLayoutOptions, setOverlayLayoutOptions] = useState<OverlayLayoutOptions | null>(initialOverlayLayoutOptions);
  const frameActorHandlerRef = useRef<((actorIds: readonly string[]) => void) | null>(
    null,
  );
  const viewportDropApiRef = useRef<ViewportDropApi | null>(null);
  const sessionState = useEditorSessionState();
  const localCameraPoseRef = useRef<EditorCameraSessionState | null>(null);

  useEffect(() => {
    if (documentViewportMode === undefined) return;
    setViewportMode(resolveDocumentViewportMode(documentViewportMode));
  }, [documentViewportMode]);

  useEffect(() => {
    if (documentSnapEnabled === undefined) return;
    setSnapEnabled(documentSnapEnabled);
  }, [documentSnapEnabled]);

  useEffect(() => {
    if (documentGridVisible === undefined) return;
    setGridVisible(documentGridVisible);
  }, [documentGridVisible]);

  useEffect(() => {
    if (documentNavmeshVisible === undefined) return;
    setNavmeshVisible(documentNavmeshVisible);
  }, [documentNavmeshVisible]);

  const setSelectedActorIds = useCallback((actorIds: string[]) => {
    setSelectionState(actorIds);
    setActorSelectionVersion((version) => version + 1);
  }, []);
  const selectActor = useCallback(
    (actorId: string | null, additive = false) => {
      setActorSelectionVersion((version) => version + 1);
      setSelectionState((current) => {
        if (actorId === null) return [];
        if (!additive) return [actorId];
        return current.includes(actorId)
          ? current.filter((id) => id !== actorId)
          : [...current, actorId];
      });
    },
    [],
  );

  const setFrameActorHandler = useCallback(
    (handler: ((actorIds: readonly string[]) => void) | null) => {
      frameActorHandlerRef.current = handler;
    },
    [],
  );

  const frameActor = useCallback((...actorIds: string[]) => {
    frameActorHandlerRef.current?.(actorIds);
  }, []);

  const setViewportDropApi = useCallback((api: ViewportDropApi | null) => {
    viewportDropApiRef.current = api;
  }, []);

  const viewportDropApi = useMemo<ViewportDropApi>(
    () => ({
      containsClientPoint: (clientX, clientY) =>
        viewportDropApiRef.current?.containsClientPoint(clientX, clientY) ??
        false,
      placementAtClient: (clientX, clientY) =>
        viewportDropApiRef.current?.placementAtClient(clientX, clientY) ??
        null,
      placementAtViewCenter: () =>
        viewportDropApiRef.current?.placementAtViewCenter() ??
        { position: FALLBACK_PLACE_POSITION, normal: null },
      restOnSurface: (rests, mergeKey) =>
        viewportDropApiRef.current?.restOnSurface(rests, mergeKey),
    }),
    [],
  );

  // Absent in isolated tests without a DocumentProvider: the pose then lives in this session only.
  const documentActions = useContext(DocumentActionsContext);
  // A viewport saves on engine release, which can run after this workspace
  // was renamed; the session store forwards that write to the new id.
  const saveEditorCameraPose = useCallback(
    (state: EditorCameraSessionState) => {
      if (!documentId) {
        localCameraPoseRef.current = state;
        return;
      }
      sessionState.saveCameraPose(documentId, state);
      documentActions?.rememberEditorCamera(documentId, state);
    },
    [documentActions, documentId, sessionState],
  );

  // This session's pose first (it is the newer one), else the one `layout.json` remembers for the asset.
  const loadEditorCameraPose = useCallback(
    () =>
      documentId
        ? sessionState.loadCameraPose(documentId) ?? documentActions?.rememberedEditorCamera(documentId) ?? null
        : localCameraPoseRef.current,
    [documentActions, documentId, sessionState],
  );

  const registerLiveEditorCamera = useCallback((camera: EditorCameraController) => {
    if (!documentId || !documentActions) return () => {};
    const unregister = documentActions.registerEditorCameraSource(documentId, () => camera.exportSessionState());
    // The view matrix changes only when the camera moves; the layout writer debounces these.
    const moved = camera.camera.onViewMatrixChangedObservable.add(() => documentActions.noteEditorCameraMoved());
    return () => {
      unregister();
      camera.camera.onViewMatrixChangedObservable.remove(moved);
    };
  }, [documentActions, documentId]);

  const value = useMemo<SceneEditingContextValue>(
    () => ({
      selectedActorIds,
      selectActor,
      setSelectedActorIds,
      actorSelectionVersion,
      shapeEditTarget,
      setShapeEditTarget,
      gizmoTool,
      setGizmoTool,
      gizmoSpace,
      setGizmoSpace,
      snapEnabled,
      setSnapEnabled,
      gridVisible,
      setGridVisible,
      navmeshVisible,
      setNavmeshVisible,
      collisionsVisible,
      setCollisionsVisible,
      outlinesVisible,
      setOutlinesVisible,
      pixelArtVisible,
      setPixelArtVisible,
      dragSelectActive,
      setDragSelectActive,
      viewportMode,
      setViewportMode,
      previewGameCamera,
      setPreviewGameCamera,
      pivotAroundCenter,
      setPivotAroundCenter,
      viewportShadingMode,
      setViewportShadingMode,
      frameActor,
      setFrameActorHandler,
      viewportDropApi,
      setViewportDropApi,
      saveEditorCameraPose,
      loadEditorCameraPose,
      registerLiveEditorCamera,
      overlayLayoutOptions,
      setOverlayLayoutOptions,
    }),
    [
      overlayLayoutOptions,
      dragSelectActive,
      frameActor,
      gizmoSpace,
      gizmoTool,
      gridVisible,
      loadEditorCameraPose,
      registerLiveEditorCamera,
      navmeshVisible,
      collisionsVisible,
      outlinesVisible,
      pixelArtVisible,
      saveEditorCameraPose,
      selectActor,
      selectedActorIds,
      actorSelectionVersion,
      setSelectedActorIds,
      shapeEditTarget,
      setFrameActorHandler,
      setViewportDropApi,
      snapEnabled,
      viewportDropApi,
      viewportMode,
      previewGameCamera,
      pivotAroundCenter,
      viewportShadingMode,
    ],
  );

  return (
    <SceneEditingContext.Provider value={value}>
      {children}
    </SceneEditingContext.Provider>
  );
}

// Context modules intentionally export the provider plus consumer hooks.
/* eslint-disable react-refresh/only-export-components -- context module */
export function useSceneEditing(): SceneEditingContextValue {
  const context = useContext(SceneEditingContext);
  if (!context) {
    throw new Error("useSceneEditing must be used within SceneEditingProvider");
  }
  return context;
}

export function useOptionalSceneEditing(): SceneEditingContextValue | null {
  return useContext(SceneEditingContext);
}
/* eslint-enable react-refresh/only-export-components */
