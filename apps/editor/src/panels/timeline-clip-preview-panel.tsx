import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AssetLoadError } from "@haptic/assets";
import { applyTimelineClipToScene, sceneLayerCameraFrame, sceneLayerDesignResolution, type SerializedScene } from "@haptic/core";
import { applyViewportJoystickSteer, createEngine, EDITOR_CANVAS_COLOR_SCHEME, syncEditorPlayState, type EngineHandle } from "@haptic/render";
import { isTestModeEnabled } from "@haptic/vfs";
import { ViewportJoystickOverlay } from "../components/viewport-joystick";
import { ViewportToolbar } from "../components/viewport-toolbar";
import { ViewportFpsCounter } from "../components/viewport-fps-counter";
import { ViewportZoomControls } from "../components/viewport-zoom-controls";
import { prefersReducedMotion, useEditorReadOnly } from "@haptic/editor-kit";
import { selectProxies, selectProxy, TimelineClipAssetSource, useSelectedProxies, useTimelineClipAsset } from "../components/timeline-clip-asset-editor";
import { usePlay } from "../context/play-context";
import { useProjectState, useRegistryState } from "../context/document-context";
import { SceneEditingProvider, useSceneEditing } from "../context/scene-editing-context";
import { useTimelineClip } from "../context/use-timeline-clip";
import { attachViewportRenderGate } from "../lib/viewport-render-gate";
import { useEditorViewportPrefs } from "../lib/viewport-engine-prefs";
import { useViewportFocus } from "../lib/use-viewport-focus";
import { editorDracoPublicBase, editorKtx2PublicBase, editorMeshoptPublicBase } from "../lib/public-engine-assets";
import { createCanvasResizeGuard } from "../lib/canvas-resize-guard";
import { collectViewportAssets, viewportMeshAssets } from "../lib/collect-viewport-assets";
import { useViewportAssetCollectors } from "../lib/use-viewport-asset-collectors";
import { timelineKeyedAssetActors } from "../lib/timeline-keyed-assets";
import { composeTimelineProxyPreview, timelineProxyGizmoEdit, timelineProxyPreviewScene } from "../lib/timeline-proxy-scene";
import { useRenderSettings } from "../lib/device-render-settings";

/**
 * Viewport window of a 2D or 3D Timeline Clip asset: an editor-only preview
 * of its proxies, each drawn by its Editor Preview representation and
 * animated by the clip at the Timeline playhead. It renders to a texture on
 * the shared Engine like the Prefab viewport. Tapping a proxy selects it in
 * Proxies and the Inspector (Shift or Ctrl adds it); a 2D hold-and-drag or
 * Drag Select marquees several. The gizmo keys the proxies' transform tracks
 * (Auto Key) or sets unkeyed values, and moves its preview placement where it
 * has no track (`timelineProxyGizmoEdit`). With Joystick on in the viewport's
 * settings, an on-screen stick flies its camera.
 */
export function TimelineClipPreviewPanel(props: IDockviewPanelProps) {
  const { id, twoD } = useTimelineClipAsset();
  return <SceneEditingProvider
    documentId={id}
    initialViewportMode={twoD ? "2d" : "3d"}
    documentViewportMode={twoD ? "2d" : "3d"}
    initialViewportShadingMode={twoD ? "unlit" : "pbr"}
  >
    <TimelineClipAssetSource><ClipPreview {...props} /></TimelineClipAssetSource>
  </SceneEditingProvider>;
}

/** The scene the viewport loads: every asset a representation draws, so a scrub never re-collects them. */
function previewLoadKey(scene: SerializedScene): string {
  return JSON.stringify(scene.actors.map((actor) => [actor.id, actor.components.map((component) => [component.id, component.classId, component.properties, component.materialInstance])]));
}

function ClipPreview(_props: IDockviewPanelProps) {
  void _props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const focusOnPress = useViewportFocus();
  const engineRef = useRef<EngineHandle | null>(null);
  const zoomDrive = useCallback(() => engineRef.current?.editor?.zoomDrive, []);
  const joystickLeaseRef = useRef<(() => void) | null>(null);
  const viewportId = useId();
  const { id: documentId, payload, twoD, commit } = useTimelineClipAsset();
  const { scene, clip, tools } = useTimelineClip();
  const selectedProxies = useSelectedProxies(documentId);
  const {
    viewportMode, gridVisible, saveEditorCameraPose, loadEditorCameraPose, registerLiveEditorCamera, viewportShadingMode, pivotAroundCenter,
    gizmoTool, gizmoSpace, snapEnabled, dragSelectActive, setDragSelectActive,
  } = useSceneEditing();
  const dragSelectActiveRef = useRef(dragSelectActive);
  dragSelectActiveRef.current = dragSelectActive;
  const setDragSelectActiveRef = useRef(setDragSelectActive);
  setDragSelectActiveRef.current = setDragSelectActive;
  // The marquee a 2D hold-and-drag or Drag Select draws, in canvas CSS pixels.
  const [marqueeRect, setMarqueeRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const { flySpeed, gridSize, snapTranslate, snapRotateDeg, snapScale } = useEditorViewportPrefs();
  const flySpeedRef = useRef(flySpeed);
  flySpeedRef.current = flySpeed;
  const { registerScheduler, playing, preparing, editorViewsPaused, ensureSharedEngine, sharedEngineGeneration } = usePlay();
  const { projectDocument } = useProjectState();
  const defaultFontGuid = projectDocument?.settings.fonts.defaultFontGuid ?? null;
  const { assetRegistry } = useRegistryState();
  const collectors = useViewportAssetCollectors();
  const [sharedEngine, setSharedEngine] = useState<AbstractEngine | null>(null);
  const [engineEpoch, setEngineEpoch] = useState(0);

  // The proxies as drawn, before the clip moves them.
  const base = useMemo(() => (scene ? timelineProxyPreviewScene(scene, payload, twoD) : null), [payload, scene, twoD]);
  // What the proxies draw, with every asset the clip keys on them.
  const content = useMemo(() => base && { ...base, actors: [...base.actors, ...timelineKeyedAssetActors(base, tools.timelineUnkeyed)] },
    [base, tools.timelineUnkeyed]);
  const loadKey = useMemo(() => (content ? previewLoadKey(content) : ""), [content]);
  const shown = (time: number) => (base && clip
    ? composeTimelineProxyPreview(applyTimelineClipToScene(base, clip, Math.min(clip.length, Math.max(0, time)), tools.timelineUnkeyed), payload)
    : base);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // A gizmo drag holds the proxies it moves: the clip playing on, or an edit, would put them back under it.
  const gizmoDraggingRef = useRef(false);
  const showAtPlayhead = useCallback(() => {
    const next = gizmoDraggingRef.current ? null : shownRef.current(tools.timelinePlayhead.get());
    if (next) engineRef.current?.loadScene(next);
  }, [tools.timelinePlayhead]);

  // A released gizmo: keys, unkeyed values or a moved placement, in one undo step.
  const commitGizmo = () => {
    const handle = engineRef.current;
    const lives = handle?.editor?.selectedActorTransforms() ?? [];
    if (!handle || !scene || !clip) return;
    if (lives.length === 0) {
      showAtPlayhead();
      return;
    }
    const time = Math.min(clip.length, Math.max(0, tools.timelinePlayhead.get()));
    const edit = timelineProxyGizmoEdit(payload, scene, time, lives, {
      autoKey: tools.timelineAutoKey, unkeyed: tools.timelineUnkeyed, newId: () => crypto.randomUUID(),
    });
    if (edit.unkeyed.size) tools.setTimelineUnkeyed(new Map([...tools.timelineUnkeyed, ...edit.unkeyed]));
    if (edit.payload !== payload) {
      commit(edit.payload, `timeline-clip-asset:gizmo:${crypto.randomUUID()}`);
      return;
    }
    if (edit.unkeyed.size) return;
    // Nothing holds the change: the proxy returns to where the clip puts it.
    // The engine re-poses only actors whose loaded pose changed, so it first learns where the gizmo left them.
    const current = shownRef.current(time);
    if (!current) return;
    const live = new Map(lives.map((entry) => [entry.actorId, entry]));
    handle.loadScene({ ...current, actors: current.actors.map((actor) => {
      const moved = live.get(actor.id);
      return moved ? { ...actor, transform: { position: moved.position, rotation: moved.rotation, scale: moved.scale } } : actor;
    }) });
    handle.loadScene(current);
  };
  const commitGizmoRef = useRef(commitGizmo);
  commitGizmoRef.current = commitGizmo;

  useEffect(() => {
    setSharedEngine(ensureSharedEngine());
  }, [ensureSharedEngine, sharedEngineGeneration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sharedEngine) return;
    const handle = createEngine(canvas, {
      editor: true,
      editorViewportId: viewportId,
      previewLighting: !twoD,
      sharedEngine,
      present: "rtt",
      viewportMode: twoD ? "2d" : "3d",
      overlayTransformBox: twoD,
      colorScheme: EDITOR_CANVAS_COLOR_SCHEME,
      ktx2BasePath: editorKtx2PublicBase(),
      dracoBasePath: editorDracoPublicBase(),
      meshoptBasePath: editorMeshoptPublicBase(),
      onPickActor: (actorId, pick) => selectProxy(documentId, actorId, { additive: pick?.additive === true }),
      onMarqueeSelect: (actorIds) => selectProxies(documentId, actorIds),
      onMarqueeMove: (rect) => setMarqueeRect(rect),
      dragSelectActive: () => dragSelectActiveRef.current,
      onDragSelectEnd: () => {
        setDragSelectActiveRef.current(false);
        setMarqueeRect(null);
      },
      onGizmoDragStart: () => { gizmoDraggingRef.current = true; },
      onGizmoDragEnd: () => {
        gizmoDraggingRef.current = false;
        commitGizmoRef.current();
      },
      editorFlySpeed: () => flySpeedRef.current,
      editorZoomInstant: prefersReducedMotion,
    });
    engineRef.current = handle;
    setEngineEpoch((epoch) => epoch + 1);
    handle.editor?.camera.importSessionState(loadEditorCameraPose());
    const unregisterLiveCamera = handle.editor ? registerLiveEditorCamera(handle.editor.camera) : () => {};
    const unregisterScheduler = registerScheduler({
      setAlwaysRender: (value) => handle.scheduler.setAlwaysRender(value),
      setPaused: (value) => handle.setPaused(value),
      holdFrames: () => handle.scheduler.acquireObstruction(),
    });
    const detachRenderGate = attachViewportRenderGate({
      canvas,
      scheduler: handle.scheduler,
      setLocalQualityOverrides: (overrides) => handle.setLocalQualityOverrides(overrides),
      setPostProcessingEnabled: (enabled) => handle.setPostProcessingEnabled(enabled),
      setSelectionWarmUpLimit: (bytes) => handle.editor?.setSelectionWarmUpLimit(bytes),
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
      if (handle.editor) saveEditorCameraPose(handle.editor.camera.exportSessionState());
      handle.dispose();
      engineRef.current = null;
      gizmoDraggingRef.current = false;
    };
    // Mode, grid and selection are pushed below; remount when the app Engine swaps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedEngine, twoD, viewportId, documentId]);

  useEffect(() => {
    if (engineRef.current) syncEditorPlayState(engineRef.current, editorViewsPaused);
  }, [editorViewsPaused, engineEpoch]);

  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  useEffect(() => {
    if (renderSettings) engineRef.current?.setRenderSettings(renderSettings);
  }, [renderSettings, engineEpoch]);

  // The document or an unkeyed change: the proxies at the playhead.
  useEffect(() => {
    showAtPlayhead();
  }, [base, clip, showAtPlayhead, tools.timelineUnkeyed, engineEpoch]);

  // Scrubbing and playback move the proxies without React state.
  useEffect(() => tools.timelinePlayhead.subscribe(showAtPlayhead), [showAtPlayhead, tools.timelinePlayhead]);

  // Everything the representations draw with and the clip's keys set.
  useEffect(() => {
    const handle = engineRef.current;
    if (!handle || !content) return;
    let cancelled = false;
    void (async () => {
      try {
        // A proxy draws its components alone, so nothing else its Class uses is read.
        const drawn = { ...content, actors: content.actors.map((actor) => ({ ...actor, classId: "Actor" })) };
        const viewportAssets = await collectViewportAssets(drawn, { collectors, catalog: assetRegistry?.list() ?? [], defaultFontGuid });
        const { materials } = viewportAssets;
        if (cancelled || engineRef.current !== handle) return;
        handle.setMaterialDocuments(materials.documents, materials.functions);
        await handle.registerFonts(viewportAssets.fontFaceEntries);
        if (cancelled || engineRef.current !== handle) return;
        handle.setMeshAssets({
          resourceCache: handle.resourceCache,
          ...viewportMeshAssets(viewportAssets, collectors.collectEditorFontCssStacks()),
          pixelsPerUnit: projectDocument?.settings.twoD.pixelsPerUnit,
          // A 2D clip's units are design pixels, as in a Scene Layer: its Sprites and Tilemaps draw one per texel.
          layerSpace: twoD,
          sortingLayers: projectDocument?.settings.twoD.sortingLayers,
        });
      } catch (error) {
        if (cancelled || engineRef.current !== handle) return;
        if (error instanceof AssetLoadError && error.code === "cancelled") return;
        console.error("[timeline clip] failed to load preview assets", error);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Keyed on what the representations draw, not on the scene's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, engineEpoch, defaultFontGuid, projectDocument?.settings.twoD.pixelsPerUnit, projectDocument?.settings.twoD.sortingLayers]);

  useEffect(() => {
    engineRef.current?.editor?.setSelectedActors([...selectedProxies]);
  }, [selectedProxies, engineEpoch, loadKey]);

  // Test builds: where each proxy is drawn, and the playhead, for browser specs.
  useEffect(() => {
    if (import.meta.env.VITE_TEST_MODE !== "true" || !isTestModeEnabled()) return;
    const host = globalThis as unknown as { __hapticClipPreviewTest?: unknown };
    host.__hapticClipPreviewTest = {
      proxyPositions: () => {
        const sync = engineRef.current?.editor?.sync;
        const out: Record<string, { root: [number, number, number] | null; visual: [number, number, number] | null }> = {};
        for (const actor of base?.actors ?? []) {
          const root = sync?.meshForActor(actor.id) ?? null;
          const visual = sync?.visualMeshesForActor(actor.id)[0] ?? null;
          visual?.computeWorldMatrix(true);
          const at = visual?.getAbsolutePosition();
          out[actor.id] = {
            root: root ? [root.position.x, root.position.y, root.position.z] : null,
            visual: at ? [at.x, at.y, at.z] : null,
          };
        }
        return out;
      },
      setPlayhead: (time: number) => tools.timelinePlayhead.set(time),
      // A gizmo drag of one proxy by (dx, dy, dz), scaled by `scale`, released.
      nudgeProxy: (actorId: string, dx: number, dy: number, dz: number, scale = 1) => {
        const handle = engineRef.current;
        const mesh = handle?.editor?.sync.meshForActor(actorId);
        if (!handle?.editor || !mesh) return false;
        selectProxy(documentId, actorId);
        handle.editor.setSelectedActors([actorId]);
        mesh.position.x += dx;
        mesh.position.y += dy;
        mesh.position.z += dz;
        mesh.scaling.scaleInPlace(scale);
        commitGizmoRef.current();
        return true;
      },
      // The 2D transform box's centre and size, as laid out now.
      overlayBox: () => {
        const util = engineRef.current?.editor?.gizmos.layer.utilityLayerScene;
        const root = util?.getTransformNodeByName("overlay-box-root");
        const size = util?.getTransformNodeByName("overlay-box-scale");
        if (!root || !size || !root.isEnabled()) return null;
        return { center: [root.position.x, root.position.y], size: [size.scaling.x, size.scaling.y] };
      },
      // A proxy's drawn bounds, centre and size.
      proxyBounds: (actorId: string) => {
        const meshes = engineRef.current?.editor?.sync.visualMeshesForActor(actorId) ?? [];
        if (meshes.length === 0) return null;
        let min = [Infinity, Infinity];
        let max = [-Infinity, -Infinity];
        for (const mesh of meshes) {
          mesh.computeWorldMatrix(true);
          const box = mesh.getBoundingInfo().boundingBox;
          min = [Math.min(min[0]!, box.minimumWorld.x), Math.min(min[1]!, box.minimumWorld.y)];
          max = [Math.max(max[0]!, box.maximumWorld.x), Math.max(max[1]!, box.maximumWorld.y)];
        }
        return { center: [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2], size: [max[0]! - min[0]!, max[1]! - min[1]!] };
      },
    };
    return () => { delete host.__hapticClipPreviewTest; };
  }, [base, documentId, engineEpoch, tools.timelinePlayhead]);

  useEffect(() => {
    engineRef.current?.editor?.setViewportMode(viewportMode);
  }, [viewportMode, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.gizmos.setTool(gizmoTool);
  }, [gizmoTool, engineEpoch]);

  const readOnly = useEditorReadOnly();
  useEffect(() => {
    engineRef.current?.editor?.setReadOnly(readOnly);
  }, [readOnly, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.gizmos.setSpace(gizmoSpace);
  }, [gizmoSpace, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.gizmos.setSnap({ enabled: snapEnabled, translate: snapTranslate, rotateDeg: snapRotateDeg, scale: snapScale });
  }, [snapEnabled, snapTranslate, snapRotateDeg, snapScale, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.setViewportShadingMode(viewportShadingMode);
  }, [viewportShadingMode, engineEpoch]);

  useEffect(() => {
    engineRef.current?.editor?.camera.setPivotAroundCenter(pivotAroundCenter);
  }, [pivotAroundCenter, engineEpoch]);

  // A Scene Layer's canvas (a Desired one, measured only in its Design view, shows none here).
  const frame = base?.overlayEditor
    ? sceneLayerCameraFrame(base, { context: { resolution: sceneLayerDesignResolution(projectDocument?.settings.render) } })
    : base?.settings.cameraBounds2D ?? { width: 16, height: 9 };
  const frameKey = JSON.stringify(frame);
  useEffect(() => {
    const bounds = JSON.parse(frameKey) as typeof frame;
    engineRef.current?.editor?.setGridSettings({
      tileSize: gridSize,
      tileSubdivisions: 4,
      cameraBounds2D: bounds,
      showGrid: gridVisible,
    });
    if (!twoD || !bounds) engineRef.current?.editor?.grid.setCameraBounds(null);
  }, [frameKey, gridSize, gridVisible, twoD, engineEpoch]);

  return (
    <div className="relative flex h-full min-h-0 min-w-0 w-full flex-col bg-background" data-testid="timeline-clip-preview-panel">
      {/* The proxies move with the clip; the gizmo keys them or moves their preview placement. */}
      <ViewportToolbar
        testIdPrefix="timeline-clip-"
        showViewportModeToggle={false}
        showGameCamera={false}
        onResetCamera={() => engineRef.current?.editor?.camera.reset()}
        resetCameraDisabled={playing || preparing}
        fps={<ViewportFpsCounter scheduler={() => engineRef.current?.scheduler} testId="timeline-clip-viewport-fps" />}
      />
      {marqueeRect ? <div
        data-testid="timeline-clip-viewport-marquee"
        className="pointer-events-none absolute z-10 border border-dashed border-primary bg-primary/15"
        style={{ left: marqueeRect.x, top: marqueeRect.y, width: marqueeRect.width, height: marqueeRect.height }}
      /> : null}
      <canvas
        ref={canvasRef}
        className="h-full min-h-0 min-w-0 w-full flex-1 touch-none outline-none"
        {...focusOnPress}
        data-testid="timeline-clip-preview-canvas"
      />
      <div className="pointer-events-none absolute bottom-3 right-3 z-10">
        <ViewportZoomControls drive={zoomDrive} disabled={playing || preparing} testId="timeline-clip-zoom-controls" />
      </div>
      <ViewportJoystickOverlay
        speed={flySpeed}
        frames={() => engineRef.current?.editor?.frames}
        onFly={(forward, right) => {
          const camera = engineRef.current?.editor?.camera;
          if (camera) applyViewportJoystickSteer(camera, forward, right);
        }}
        onActiveChange={(active) => {
          const scheduler = engineRef.current?.scheduler;
          if (!scheduler) return;
          if (active) joystickLeaseRef.current ??= scheduler.acquireContinuous("viewport-joystick");
          else {
            joystickLeaseRef.current?.();
            joystickLeaseRef.current = null;
          }
        }}
      />
    </div>
  );
}
