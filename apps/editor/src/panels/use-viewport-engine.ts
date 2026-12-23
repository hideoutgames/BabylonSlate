import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import {
  createEngine,
  EDITOR_CANVAS_COLOR_SCHEME,
  NavMeshDebugOverlay,
  type EngineHandle,
} from "@haptic/render";
import { sceneLayerCameraFrame, sceneLayerDesignResolution, type EnvironmentLightingSettings, type SceneLayerNestedPreview, type SerializedScene } from "@haptic/core";
import { prefersReducedMotion } from "@haptic/editor-kit";
import { useSceneEditing } from "../context/scene-editing-context";
import { useProjectState } from "../context/document-context";
import { usePlay } from "../context/play-context";
import { attachViewportRenderGate } from "../lib/viewport-render-gate";
import type { applyLiveGizmoToActor } from "../lib/gizmo-drag-commit";
import {
  editorDracoPublicBase,
  editorKtx2PublicBase,
  editorMeshoptPublicBase,
} from "../lib/public-engine-assets";
import { createCanvasResizeGuard, waitForCanvasSize } from "../lib/canvas-resize-guard";
import { waitForSceneLoadingPaint } from "@haptic/render/scene-load-readiness";
import { layerFramePose } from "../lib/layer-frame-pose";
import { sceneViewportRenderSettings } from "../lib/scene-viewport-load";
import { nestedPreviewDoubleTaps, previewPickOwner, withoutPreviewActors } from "../lib/scene-layer-nested-preview";
import type { ViewportDropReady, ViewportSceneLoadState } from "./use-viewport-scene-load";

export interface ViewportEngineDeps {
  /** The panel's `useId`, which Drop requests address this viewport by. */
  dropViewportId: string;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  previewCanvasRef: RefObject<HTMLCanvasElement | null>;
  engineRef: RefObject<EngineHandle | null>;
  releaseEngineRef: RefObject<(() => void) | null>;
  simulationDetachedRef: RefObject<boolean>;
  engineGenerationRef: RefObject<number>;
  loadTransitionRef: RefObject<number>;
  blockingLoadRef: RefObject<AbortController | null>;
  appliedRenderSettingsRef: RefObject<string | null>;
  environmentSettingsRef: RefObject<EnvironmentLightingSettings | undefined>;
  navDebugRef: RefObject<NavMeshDebugOverlay | null>;
  sceneRef: RefObject<SerializedScene | null>;
  dragStartSceneRef: RefObject<SerializedScene | null>;
  joystickLeaseRef: RefObject<(() => void) | null>;
  /** The Scene Layer's nested preview content: a pick on it selects its owner, a marquee leaves it out. */
  nestedPreviewRef: RefObject<SceneLayerNestedPreview | null>;
  /** Opens a nested preview Class for editing: a double tap on its content. */
  openNestedClassRef: RefObject<((classId: string) => void) | null>;
  /** Read when the Engine is created; a change alone does not recreate it. */
  renderSettingsKey: string;
  /** A change recreates the Engine, as do `reloadVersion` and `overlayTransformBox`. */
  renderMode: "pbr" | "cel";
  reloadVersion: number;
  overlayTransformBox: boolean;
  flySpeed: number;
  cameraPreviewFrameRate: number;
  commitGizmoTransform: () => void;
  commitPilotedActor: (live: Parameters<typeof applyLiveGizmoToActor>[1]) => void;
  commitComponentShape: (edit: { actorId: string; componentId: string; properties: Record<string, unknown> }) => void;
  setSceneLoad: Dispatch<SetStateAction<ViewportSceneLoadState>>;
  setSceneReady: Dispatch<SetStateAction<boolean>>;
  setDropReady: Dispatch<SetStateAction<ViewportDropReady>>;
  setEngineEpoch: Dispatch<SetStateAction<number>>;
  setNavOverlayGeneration: Dispatch<SetStateAction<number>>;
  setReloadVersion: Dispatch<SetStateAction<number>>;
}

/**
 * Creates the viewport's editor Engine view on the project's shared Engine and
 * releases it on remount: picking, marquee, gizmo and fly callbacks, the
 * navmesh overlay, the render gate and resize observers. Returns the marquee
 * rectangle to draw. React runs its effects in call order, so the panel calls
 * it where these effects have always run.
 */
export function useViewportEngine({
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
}: ViewportEngineDeps) {
  const {
    selectActor,
    setSelectedActorIds,
    viewportMode,
    gridVisible,
    dragSelectActive,
    setDragSelectActive,
    saveEditorCameraPose,
    loadEditorCameraPose,
    registerLiveEditorCamera,
  } = useSceneEditing();
  const {
    registerSharedEngine,
    registerScheduler,
    playing,
    editorViewsPaused,
    ensureSharedEngine,
    sharedEngineGeneration,
  } = usePlay();
  // A view paused under a game reloads after a context restore only once it may draw again: its load could not present
  // meanwhile, and would fail over the game.
  const editorViewsPausedRef = useRef(editorViewsPaused);
  editorViewsPausedRef.current = editorViewsPaused;
  const reloadWhenResumedRef = useRef(false);
  useEffect(() => {
    if (editorViewsPaused || !reloadWhenResumedRef.current) return;
    reloadWhenResumedRef.current = false;
    setReloadVersion((version) => version + 1);
  }, [editorViewsPaused, setReloadVersion]);
  const layerResolution = sceneLayerDesignResolution(useProjectState().projectDocument?.settings.render);
  const layerResolutionRef = useRef(layerResolution);
  layerResolutionRef.current = layerResolution;
  const flySpeedRef = useRef(flySpeed);
  flySpeedRef.current = flySpeed;
  const cameraPreviewFrameRateRef = useRef(cameraPreviewFrameRate);
  cameraPreviewFrameRateRef.current = cameraPreviewFrameRate;
  const [sharedEngine, setSharedEngine] = useState<AbstractEngine | null>(null);
  const [nestedDoubleTaps] = useState(nestedPreviewDoubleTaps);
  const selectActorRef = useRef(selectActor);
  selectActorRef.current = selectActor;
  const setSelectedActorIdsRef = useRef(setSelectedActorIds);
  setSelectedActorIdsRef.current = setSelectedActorIds;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [marqueeRect, setMarqueeRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const dragSelectActiveRef = useRef(dragSelectActive);
  dragSelectActiveRef.current = dragSelectActive;
  const setDragSelectActiveRef = useRef(setDragSelectActive);
  setDragSelectActiveRef.current = setDragSelectActive;
  const setMarqueeRectRef = useRef(setMarqueeRect);
  setMarqueeRectRef.current = setMarqueeRect;
  const commitGizmoTransformRef = useRef(commitGizmoTransform);
  commitGizmoTransformRef.current = commitGizmoTransform;
  const commitPilotedActorRef = useRef(commitPilotedActor);
  commitPilotedActorRef.current = commitPilotedActor;
  const commitComponentShapeRef = useRef(commitComponentShape);
  commitComponentShapeRef.current = commitComponentShape;

  useEffect(() => {
    setSharedEngine(ensureSharedEngine());
  }, [ensureSharedEngine, sharedEngineGeneration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!sharedEngine) {
      // The Engine is gone (a failed or replaced Engine, a closed project):
      // a failed load has nothing left to retry; the next Engine loads anew.
      setSceneReady(false);
      setSceneLoad({ open: false, progress: 0, phase: "Preparing Scene" });
      return;
    }
    if (!canvas || simulationDetachedRef.current) return;
    engineGenerationRef.current += 1;
    setSceneReady(false);
    setDropReady(null);
    setSceneLoad({ open: false, progress: 0, phase: "Preparing Scene" });
    const controller = new AbortController();
    blockingLoadRef.current = controller;
    const disposers: Array<() => void> = [];
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      for (const dispose of disposers.reverse()) dispose();
      // Without its Engine (released to Play or a Simulation, or after a failed load) the view is not ready; the
      // next load sets it again once it presents.
      setSceneReady(false);
      setDropReady(null);
    };
    releaseEngineRef.current = release;
    void (async () => {
      try {
        await waitForCanvasSize(canvas, controller.signal);
        controller.signal.throwIfAborted();
        setSceneLoad({ open: true, progress: 0, phase: "Preparing Scene" });
        await waitForSceneLoadingPaint(controller.signal);
        controller.signal.throwIfAborted();
        setSceneLoad({ open: true, progress: 10, phase: "Realizing Scene" });

        const handle = createEngine(canvas, {
          editor: true,
          renderSettings: sceneViewportRenderSettings(renderSettingsKey, environmentSettingsRef.current),
          editorViewportId: dropViewportId,
          sharedEngine,
          viewportMode,
          overlayTransformBox,
          // A Scene Layer document is the layer as Play draws it: device pixels and full quality on every tier.
          fullQuality: overlayTransformBox,
          colorScheme: EDITOR_CANVAS_COLOR_SCHEME,
          ktx2BasePath: editorKtx2PublicBase(),
          dracoBasePath: editorDracoPublicBase(),
          meshoptBasePath: editorMeshoptPublicBase(),
          onPickActor: (actorId, pick) => {
            selectActorRef.current(previewPickOwner(nestedPreviewRef.current, actorId), pick?.additive === true);
            const nestedClass = nestedDoubleTaps(nestedPreviewRef.current, actorId, pick?.at ?? performance.now());
            if (nestedClass) openNestedClassRef.current?.(nestedClass);
          },
          onMarqueeSelect: (actorIds) => setSelectedActorIdsRef.current(withoutPreviewActors(nestedPreviewRef.current, actorIds)),
          onMarqueeMove: (rect) => setMarqueeRectRef.current(rect),
          dragSelectActive: () => dragSelectActiveRef.current,
          onDragSelectEnd: () => {
            setDragSelectActiveRef.current(false);
            setMarqueeRectRef.current(null);
          },
          onGizmoDragStart: () => {
            dragStartSceneRef.current = sceneRef.current;
          },
          onGizmoDragEnd: () => commitGizmoTransformRef.current(),
          onComponentShapeEdit: (edit) => commitComponentShapeRef.current(edit),
          editorFlyEnabled: () => !playingRef.current,
          onPilotedActorMoveEnd: (live) => commitPilotedActorRef.current(live),
          editorFlySpeed: () => flySpeedRef.current,
          editorZoomInstant: prefersReducedMotion,
          cameraPreviewFrameRate: () => cameraPreviewFrameRateRef.current,
        });
        engineRef.current = handle;
        appliedRenderSettingsRef.current = renderSettingsKey;
        disposers.push(() => {
          joystickLeaseRef.current?.();
          joystickLeaseRef.current = null;
          if (handle.editor) {
            saveEditorCameraPose(handle.editor.camera.exportSessionState());
          }
          handle.dispose();
          if (engineRef.current === handle) engineRef.current = null;
        });
        handle.setPaused(true);
        setEngineEpoch((epoch) => epoch + 1);
        const gridScene = sceneRef.current;
        if (gridScene) {
          handle.editor?.setGridSettings({
            tileSize: gridScene.settings.grid.tileSize,
            tileSubdivisions: gridScene.settings.grid.tileSubdivisions,
            cameraBounds2D: sceneLayerCameraFrame(gridScene),
            showGrid: gridVisible,
          });
        }
        // A Scene Layer opened for the first time frames its canvas: its units are design pixels, which the default
        // 2D framing (a few world units across) would show a sliver of.
        const savedPose = loadEditorCameraPose();
        const layerFrame = !savedPose && gridScene?.overlayEditor
          ? sceneLayerCameraFrame(gridScene, { context: { resolution: layerResolutionRef.current } }) : null;
        handle.editor?.camera.importSessionState(savedPose ?? (layerFrame ? layerFramePose(layerFrame, canvas) : null));
        if (handle.editor) disposers.push(registerLiveEditorCamera(handle.editor.camera));
        const navDebug = new NavMeshDebugOverlay(handle.scene);
        navDebugRef.current = navDebug;
        disposers.push(() => {
          navDebug.dispose();
          if (navDebugRef.current === navDebug) navDebugRef.current = null;
        });
        setNavOverlayGeneration((generation) => generation + 1);
        handle.editor?.setPreviewCanvas(previewCanvasRef.current);
        registerSharedEngine(handle.engine);
        disposers.push(() => registerSharedEngine(null));
        const unregisterScheduler = registerScheduler({
          setAlwaysRender: (v) => handle.scheduler.setAlwaysRender(v),
          setPaused: (v) => handle.setPaused(v),
          holdFrames: () => handle.scheduler.acquireObstruction(),
        });
        disposers.push(unregisterScheduler);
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
        disposers.push(detachRenderGate);

        const resizeIfSized = createCanvasResizeGuard(() => handle.resize(), {
          onHoldChange: (holding) => handle.scheduler.setResizing(holding),
        });
        disposers.push(() => resizeIfSized.dispose());
        resizeIfSized(canvas);

        const resizeObserver = new ResizeObserver(() => {
          resizeIfSized(canvas);
        });
        disposers.push(() => resizeObserver.disconnect());
        resizeObserver.observe(canvas);

        const intersectionObserver = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              resizeIfSized(canvas);
            }
          }
        });
        disposers.push(() => intersectionObserver.disconnect());
        intersectionObserver.observe(canvas);

        const restoreObserver = handle.engine.onContextRestoredObservable.add(() => {
          if (released || controller.signal.aborted) return;
          if (editorViewsPausedRef.current) {
            reloadWhenResumedRef.current = true;
            return;
          }
          // Restoration is another blocking transition, including on the same Engine.
          setReloadVersion((version) => version + 1);
        });
        disposers.push(() => handle.engine.onContextRestoredObservable.remove(restoreObserver));
        if (!sceneRef.current) setSceneLoad({ open: false, progress: 0, phase: "Preparing Scene" });
      } catch (error) {
        release();
        if (controller.signal.aborted) return;
        console.error("[viewport] failed to create scene", error);
        setSceneLoad({ open: true, progress: 0, phase: "Realizing Scene", failed: true, error });
      } finally {
        // Keep construction covered until the scene-loading effect takes over.
        if (blockingLoadRef.current === controller && (!engineRef.current || !sceneRef.current)) {
          blockingLoadRef.current = null;
        }
      }
    })();

    return () => {
      controller.abort();
      loadTransitionRef.current += 1;
      release();
      if (releaseEngineRef.current === release) releaseEngineRef.current = null;
    };
    // Mode, selection and tool changes are pushed by useViewportEditorSync.
    // Remount when overlay vs world manipulator kind is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    dropViewportId,
    registerSharedEngine,
    registerScheduler,
    sharedEngine,
    overlayTransformBox,
    renderMode,
    reloadVersion,
  ]);

  return { marqueeRect };
}
