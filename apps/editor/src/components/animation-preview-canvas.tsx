import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { prefersReducedMotion } from "@haptic/editor-kit";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { ModelMaterialSlot, SkeletonKind } from "@haptic/assets";
import {
  applyPoseClip,
  attachMaterialPreviewGestures,
  attachSkeletonPreview,
  bindPoseClip,
  createModelPreviewScene,
  installPreviewEnvironment,
  setSceneRenderSettings,
  loadModelPreviewSource,
  poseRigFor,
  previewRigRoot,
  retargetAnimationGroupWithMeshProxy,
  type MaterialPreviewPresenter,
  type MaterialPreviewScene,
} from "@haptic/render";
import { useOptionalPlay } from "../context/play-context";
import { useProjectState } from "../context/document-context";
import { createEditorPreviewPresenter } from "../lib/editor-preview-presenter";
import type { AnimationPreviewClock } from "../lib/animation-preview-clock";
import { useModelSlotMaterials } from "../lib/use-model-slot-materials";
import { watchBlockingEditorOverlay } from "../lib/viewport-render-gate";
import { createPreviewFrameLoop, type PreviewFrameLoop } from "../lib/preview-loop";
import { useRenderSettings } from "../lib/device-render-settings";

/** The loaded clip: its length in its file's frames and, at the file's frame rate, in ms. */
export type AnimationPreviewClip = { frames: number; durationMs: number };

function previewClipOf(group: AnimationGroup): AnimationPreviewClip {
  const span = Math.max(0, group.to - group.from);
  const fps = group.targetedAnimations[0]?.animation.framePerSecond ?? 60;
  return { frames: Math.max(1, Math.round(span)), durationMs: fps > 0 ? (span / fps) * 1000 : 0 };
}

/**
 * The Animation preview's 3D view: the clip on its Model, posed at the clock's playhead on each frame by the pose
 * evaluator Play uses, so playing, pausing, stepping and scrubbing all go through the clock.
 */
export function AnimationPreviewCanvas({
  sourceBytes,
  materialSlots,
  clipName,
  clock,
  skeletonKind = null,
  showBones = false,
  sourceClipBytes = null,
  onBonesOnlyChange,
  onClip,
  active = true,
}: {
  sourceBytes: Uint8Array;
  /** The Model's slots, drawn with their Materials. */
  materialSlots: readonly ModelMaterialSlot[];
  clipName: string;
  clock: AnimationPreviewClock;
  skeletonKind?: SkeletonKind | null;
  showBones?: boolean;
  sourceClipBytes?: Uint8Array | null;
  /** Reports a Model with nothing to draw (an animation library), whose bones show whatever Show Bones says. */
  onBonesOnlyChange?: (bonesOnly: boolean) => void;
  /** The loaded clip; null while none is loaded. */
  onClip?: (clip: AnimationPreviewClip | null) => void;
  /** Whether the preview is on screen (`usePreviewLoopActive`); it requests no frames otherwise. */
  active?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const loopRef = useRef<PreviewFrameLoop | null>(null);
  const gesturesRef = useRef<ReturnType<typeof attachMaterialPreviewGestures> | null>(null);
  const zoomDrive = useCallback(() => gesturesRef.current?.zoomDrive, []);
  const play = useOptionalPlay();
  const { projectDocument } = useProjectState();
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  const [engine, setEngine] = useState<AbstractEngine | null>(null);
  const [previewGeneration, setPreviewGeneration] = useState(0);
  const [clipLoaded, setClipLoaded] = useState(false);
  const playback = useSyncExternalStore(clock.subscribe, clock.getPlayback, clock.getPlayback);
  const [bonesOnly, setBonesOnly] = useState(false);
  const [bonesAttached, setBonesAttached] = useState(false);
  const onBonesOnlyChangeRef = useRef(onBonesOnlyChange);
  onBonesOnlyChangeRef.current = onBonesOnlyChange;
  const onClipRef = useRef(onClip);
  onClipRef.current = onClip;
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const hostRef = useRef<MaterialPreviewScene | null>(null);
  const presenterRef = useRef<MaterialPreviewPresenter | null>(null);
  const bonesRef = useRef<{ dispose: () => void } | null>(null);
  const { release: releaseMaterials } = useModelSlotMaterials({
    hostRef,
    engine,
    slots: materialSlots,
    generation: previewGeneration,
    onApplied: () => presenterRef.current?.present({ force: true }),
  });
  useEffect(() => {
    const host = hostRef.current;
    if (host) {
      setSceneRenderSettings(host.scene, renderSettings ?? {});
      presenterRef.current?.present({ force: true });
    }
  }, [renderSettings, previewGeneration]);

  useEffect(() => {
    setEngine(play?.ensureSharedEngine() ?? null);
  }, [play]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !engine) return;
    let cancelled = false;
    let host: MaterialPreviewScene | null = null;
    let sourceHost: MaterialPreviewScene | null = null;
    let presenter: MaterialPreviewPresenter | null = null;
    let gestures: { dispose: () => void } | null = null;
    let loaded: Awaited<ReturnType<typeof loadModelPreviewSource>> = null;
    let sourceLoaded: { dispose: () => void; animationGroups: AnimationGroup[] } | null =
      null;
    let stopRestoreWatch: (() => void) | null = null;
    let loop: PreviewFrameLoop | null = null;
    const overlay = watchBlockingEditorOverlay();
    void (async () => {
      try {
        host = createModelPreviewScene(engine);
        installPreviewEnvironment(host.scene);
        loaded = await loadModelPreviewSource(host, sourceBytes);
        if (cancelled || !host || !loaded) {
          host?.dispose();
          loaded?.dispose();
          return;
        }
        let group: AnimationGroup | null = null;
        if (sourceClipBytes && sourceClipBytes.byteLength > 0) {
          sourceHost = createModelPreviewScene(engine);
          sourceLoaded = await loadModelPreviewSource(
            sourceHost,
            sourceClipBytes,
          );
          if (cancelled) {
            sourceLoaded?.dispose();
            sourceHost.dispose();
            return;
          }
          const sourceGroup = sourceLoaded?.animationGroups.find(
            (entry) => entry.name === clipName,
          );
          if (sourceGroup) {
            group = retargetAnimationGroupWithMeshProxy(
              sourceGroup,
              previewRigRoot(host),
            );
          }
          sourceLoaded?.dispose();
          sourceLoaded = null;
          sourceHost.dispose();
          sourceHost = null;
        } else {
          group = loaded.animationGroups.find((entry) => entry.name === clipName) ?? null;
        }
        // Bound before anything poses the Model, so the clip's channels rest at its bind pose.
        const clip = group ? bindPoseClip(group, undefined) : null;
        const rig = clip ? poseRigFor([clip]) : null;
        // The clock's ms of the pose last applied, which the next frame draws; null before the first.
        let appliedMs: number | null = null;
        presenter = createEditorPreviewPresenter(host, canvas, {
          maxFps: 30,
          staticContent: true,
          suspended: overlay.isOpen,
          drawnTime: () => appliedMs,
        });
        gestures = gesturesRef.current = attachMaterialPreviewGestures(canvas, host.camera, {
          zoomInstant: prefersReducedMotion,
          onChange: () => presenter?.present({ force: true }),
        });
        hostRef.current = host;
        presenterRef.current = presenter;
        // A settled frame is not redrawn by itself, so a restored WebGL context needs a forced one.
        const restored = engine.onContextRestoredObservable;
        const restoreObserver = restored?.add(() => presenter?.present({ force: true })) ?? null;
        stopRestoreWatch = () => restored?.remove(restoreObserver);
        presenter.present({ force: true });
        setClipLoaded(Boolean(group));
        onClipRef.current?.(group ? previewClipOf(group) : null);
        setBonesOnly(!loaded.hasMesh);
        onBonesOnlyChangeRef.current?.(!loaded.hasMesh);
        setPreviewGeneration((value) => value + 1);
        // Each frame poses the clip at the clock's playhead when it moved, then redraws. The clock
        // owns time, so a paused loop resumes at the playhead it holds.
        let applied = Number.NaN;
        let changes = clockRef.current.changes;
        const view = presenter;
        loop = loopRef.current = createPreviewFrameLoop(() => {
          const current = clockRef.current;
          const at = current.normalised();
          const force = current.changes !== changes;
          changes = current.changes;
          if (clip && rig && at !== applied) {
            applied = at;
            appliedMs = current.get();
            applyPoseClip(rig, clip, clip.from + at * (clip.to - clip.from));
            view.present({ motion: true, force });
          } else {
            view.present({ force });
          }
        }, () => view.present({ force: true }));
        loop.setActive(activeRef.current);
      } catch (error) {
        console.warn("[render] Animation preview failed", error);
        stopRestoreWatch?.();
        stopRestoreWatch = null;
        presenter?.dispose();
        gestures?.dispose();
        loaded?.dispose();
        sourceLoaded?.dispose();
        sourceHost?.dispose();
        host?.dispose();
        hostRef.current = null;
        presenterRef.current = null;
        setClipLoaded(false);
        onClipRef.current?.(null);
      }
    })();
    return () => {
      cancelled = true;
      loop?.dispose();
      if (loopRef.current === loop) loopRef.current = null;
      overlay.dispose();
      setClipLoaded(false);
      bonesRef.current?.dispose();
      bonesRef.current = null;
      releaseMaterials();
      stopRestoreWatch?.();
      stopRestoreWatch = null;
      gestures?.dispose();
      presenter?.dispose();
      loaded?.dispose();
      sourceLoaded?.dispose();
      sourceHost?.dispose();
      host?.dispose();
      hostRef.current = null;
      presenterRef.current = null;
    };
  }, [clipName, engine, sourceBytes, sourceClipBytes, releaseMaterials]);

  useEffect(() => loopRef.current?.setActive(active), [active]);

  useEffect(() => {
    const host = hostRef.current;
    bonesRef.current?.dispose();
    bonesRef.current = null;
    setBonesAttached(false);
    // A Model with no mesh has only its bones to show; its animated nodes are a hierarchy rig.
    const kind = skeletonKind ?? (bonesOnly ? "hierarchy" : null);
    if (!host || !(showBones || bonesOnly) || !kind) {
      presenterRef.current?.present({ force: true });
      return;
    }
    bonesRef.current = attachSkeletonPreview(
      previewRigRoot(host),
      host.scene,
      kind,
    );
    setBonesAttached(true);
    presenterRef.current?.present({ force: true });
  }, [bonesOnly, previewGeneration, showBones, skeletonKind]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none"
        data-testid="animation-preview-canvas"
        data-playing={clipLoaded && playback.playing ? "true" : "false"}
        data-bones-only={bonesOnly ? "true" : undefined}
        data-bones={bonesAttached ? "true" : "false"}
        data-looping={clipLoaded && playback.loop ? "true" : "false"}
      />
      <div className="pointer-events-none absolute bottom-3 right-3 z-10">
        <ViewportZoomControls drive={zoomDrive} testId="animation-preview-zoom-controls" />
      </div>
    </>
  );
}
