import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@haptic/editor-kit";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { AnimEvalState } from "@haptic/anim-graph";
import type { ModelMaterialSlot, SkeletonKind } from "@haptic/assets";
import {
  applyAnimStateToScene,
  attachSkeletalControlPreview,
  attachMaterialPreviewGestures,
  attachSkeletonPreview,
  bindAnimationGroupByName,
  bindGameplayAnimationGroup,
  createEditorGrid,
  createModelPreviewScene,
  installPreviewEnvironment,
  loadModelPreviewSource,
  previewRigRoot,
  retargetAnimationGroupWithMeshProxy,
  setSceneRenderSettings,
  type EditorGrid,
  type SkeletalControlPreviewHandle,
  type MaterialPreviewPresenter,
  type MaterialPreviewScene,
  type PoseClip,
} from "@haptic/render";
import { useOptionalPlay } from "../context/play-context";
import { useProjectState } from "../context/document-context";
import { createEditorPreviewPresenter } from "../lib/editor-preview-presenter";
import { useModelSlotMaterials } from "../lib/use-model-slot-materials";
import { watchBlockingEditorOverlay } from "../lib/viewport-render-gate";
import { createPreviewFrameLoop, type PreviewFrameLoop } from "../lib/preview-loop";
import { useRenderSettings } from "../lib/device-render-settings";

/**
 * Where an Animation the graph plays comes from on the preview Model: one of its own clips, a clip of another Model
 * on the same Skeleton (bound by bone name), or a retargeted clip of a Model on another Skeleton.
 */
export type AnimPreviewClip = {
  animationGuid: string;
  clipName: string;
  source: { kind: "own" } | { kind: "bind" | "retarget"; modelGuid: string };
};

/** A stable key for a clip list, so the canvas reloads only when the clips it binds change. */
function animPreviewClipsKey(clips: readonly AnimPreviewClip[]): string {
  return clips
    .map((clip) => [clip.animationGuid, clip.clipName, clip.source.kind, "modelGuid" in clip.source ? clip.source.modelGuid : ""].join(":"))
    .join("|");
}

/** The evaluation as Play's `animState` command, which `applyAnimStateToScene` poses the clips from. */
function animStateCommand(state: AnimEvalState) {
  const heaviest = state.layers.reduce<AnimEvalState["layers"][number] | undefined>(
    (best, layer) => (!best || layer.weight > best.weight ? layer : best),
    undefined,
  );
  return {
    type: "animState" as const,
    slotId: 0,
    stateId: state.stateId,
    normalisedTime: state.normalisedTime,
    blendWeights: state.blendWeights,
    clipName: heaviest?.clipName ?? "",
    clipKind: heaviest?.clipKind ?? "animation",
    clipAssetGuid: heaviest?.clipAssetGuid ?? "",
    justFinished: state.facts.justFinished,
    justLooped: state.facts.justLooped,
    layers: state.layers,
    ...(state.layerBlends ? { layerBlends: state.layerBlends } : {}),
    ...(state.boneModifiers ? { boneModifiers: state.boneModifiers } : {}),
  };
}

/**
 * The Animation Graph Preview's 3D view: the preview Model on a floor grid, playing the clip layers of each evaluation
 * the way Play seeks them, drawn on the project's shared Engine. Bones replace the mesh while `showBones` is on, with
 * a marker at each Look at target and Two Bone IK effector and Joint Target, and each Spring Bones collider.
 */
export function AnimGraphPreviewCanvas({
  modelBytes,
  materialSlots,
  importScale,
  clips,
  readModelBytes,
  skeletonKind,
  showBones,
  getState,
  subscribe,
  changes,
  active = true,
}: {
  modelBytes: Uint8Array;
  materialSlots: readonly ModelMaterialSlot[];
  importScale: number;
  clips: readonly AnimPreviewClip[];
  /** Another Model's file, for clips the preview Model does not hold itself. */
  readModelBytes: (modelGuid: string) => Promise<Uint8Array>;
  skeletonKind: SkeletonKind | null;
  showBones: boolean;
  getState: () => AnimEvalState | null;
  subscribe: (listener: () => void) => () => void;
  /** The session's count of what the person changed, against the preview playing on. */
  changes: () => number;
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
  const [generation, setGeneration] = useState(0);
  const [bonesAttached, setBonesAttached] = useState(false);
  const [boundClips, setBoundClips] = useState(0);
  const hostRef = useRef<MaterialPreviewScene | null>(null);
  const loadedRef = useRef<Awaited<ReturnType<typeof loadModelPreviewSource>>>(null);
  const presenterRef = useRef<MaterialPreviewPresenter | null>(null);
  const poseClipsRef = useRef<Array<PoseClip & { dispose(): void }>>([]);
  const ownClipsRef = useRef<Set<PoseClip>>(new Set());
  const forceReposeRef = useRef<(() => void) | null>(null);
  const bonesRef = useRef<{ dispose: () => void } | null>(null);
  const markersRef = useRef<SkeletalControlPreviewHandle | null>(null);
  const [markerCount, setMarkerCount] = useState(0);
  const [colliderCount, setColliderCount] = useState(0);
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const readRef = useRef(readModelBytes);
  readRef.current = readModelBytes;
  const stateRef = useRef({ getState, subscribe, changes });
  stateRef.current = { getState, subscribe, changes };
  const clipsKey = animPreviewClipsKey(clips);
  const { release: releaseMaterials } = useModelSlotMaterials({
    hostRef,
    engine,
    slots: materialSlots,
    generation,
    onApplied: () => presenterRef.current?.present({ force: true }),
  });

  useEffect(() => {
    setEngine(play?.ensureSharedEngine() ?? null);
  }, [play]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setSceneRenderSettings(host.scene, renderSettings ?? {});
    presenterRef.current?.present({ force: true });
  }, [renderSettings, generation]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !engine) return;
    let cancelled = false;
    let host: MaterialPreviewScene | null = null;
    let presenter: MaterialPreviewPresenter | null = null;
    let gestures: { dispose: () => void } | null = null;
    let grid: EditorGrid | null = null;
    let loaded: Awaited<ReturnType<typeof loadModelPreviewSource>> = null;
    let unsubscribe: (() => void) | null = null;
    let loop: PreviewFrameLoop | null = null;
    const overlay = watchBlockingEditorOverlay();
    const dispose = () => {
      loop?.dispose();
      if (loopRef.current === loop) loopRef.current = null;
      forceReposeRef.current = null;
      unsubscribe?.();
      for (const clip of poseClipsRef.current) {
        if (!ownClipsRef.current.has(clip)) clip.dispose();
      }
      poseClipsRef.current = [];
      ownClipsRef.current.clear();
      gestures?.dispose();
      presenter?.dispose();
      grid?.dispose();
      loaded?.dispose();
      host?.dispose();
      loadedRef.current = null;
      hostRef.current = null;
      presenterRef.current = null;
    };
    void (async () => {
      try {
        host = createModelPreviewScene(engine);
        installPreviewEnvironment(host.scene);
        grid = createEditorGrid(host.scene, { camera: host.camera });
        loaded = await loadModelPreviewSource(host, modelBytes, importScale);
        if (cancelled || !loaded) {
          dispose();
          return;
        }
        presenter = createEditorPreviewPresenter(host, canvas, {
          maxFps: 30,
          staticContent: true,
          suspended: overlay.isOpen,
        });
        gestures = gesturesRef.current = attachMaterialPreviewGestures(canvas, host.camera, {
          zoomInstant: prefersReducedMotion,
          onChange: () => presenter?.present({ force: true }),
        });
        hostRef.current = host;
        loadedRef.current = loaded;
        presenterRef.current = presenter;
        // Each evaluation poses the clips as Play does; the frame is redrawn once it lands.
        const animHost = { getPoseClips: () => poseClipsRef.current };
        let applied: AnimEvalState | null = null;
        let pending = true;
        let seenChanges = -1;
        let lastMarkerCount = -1;
        let lastColliderCount = -1;
        unsubscribe = stateRef.current.subscribe(() => {
          pending = true;
        });
        forceReposeRef.current = () => {
          applied = null;
          pending = true;
        };
        // The session owns time, so a paused loop resumes at the evaluation it holds.
        const view = presenter;
        const tick = () => {
          const state = stateRef.current.getState();
          const changed = stateRef.current.changes();
          const force = changed !== seenChanges;
          seenChanges = changed;
          if (pending && state && state !== applied) {
            applied = state;
            applyAnimStateToScene(animHost, animStateCommand(state));
            const markers = markersRef.current;
            if (markers) {
              markers.update(state.boneModifiers ?? []);
              if (markers.targetCount !== lastMarkerCount) {
                lastMarkerCount = markers.targetCount;
                setMarkerCount(lastMarkerCount);
              }
              if (markers.colliderCount !== lastColliderCount) {
                lastColliderCount = markers.colliderCount;
                setColliderCount(lastColliderCount);
              }
            }
            view.present({ motion: true, force });
          } else {
            grid?.sync();
            view.present({ force });
          }
          pending = false;
        };
        loop = loopRef.current = createPreviewFrameLoop(tick, () => view.present({ force: true }));
        loop.setActive(activeRef.current);
        setGeneration((value) => value + 1);
      } catch (error) {
        console.warn("[render] Animation Graph preview failed", error);
        dispose();
      }
    })();
    return () => {
      cancelled = true;
      overlay.dispose();
      bonesRef.current?.dispose();
      bonesRef.current = null;
      markersRef.current?.dispose();
      markersRef.current = null;
      releaseMaterials();
      dispose();
    };
  }, [engine, importScale, modelBytes, releaseMaterials]);

  useEffect(() => {
    const host = hostRef.current;
    const loaded = loadedRef.current;
    if (!host || !loaded || !engine) return;
    let cancelled = false;
    const bound: Array<PoseClip & { dispose(): void }> = [];
    const own = new Set<PoseClip>();
    const releaseBound = (list: Array<PoseClip & { dispose(): void }>, ownSet: ReadonlySet<PoseClip>) => {
      for (const clip of list) {
        if (!ownSet.has(clip)) clip.dispose();
      }
    };
    void (async () => {
      const rig = previewRigRoot(host);
      const externalModelGuids = new Set<string>();
      for (const clip of clipsRef.current) {
        if (clip.source.kind !== "own") externalModelGuids.add(clip.source.modelGuid);
      }
      // Read distinct external clip Model files in parallel before loading into throwaway scenes.
      const externalBytes = new Map<string, Uint8Array | null>();
      if (externalModelGuids.size > 0) {
        const entries = await Promise.all(
          [...externalModelGuids].map(async (modelGuid) => [
            modelGuid,
            await readRef.current(modelGuid).catch(() => null),
          ] as const),
        );
        for (const [modelGuid, bytes] of entries) externalBytes.set(modelGuid, bytes);
      }
      if (cancelled) return;
      const sources = new Map<string, { scene: MaterialPreviewScene; loaded: { dispose(): void; animationGroups: AnimationGroup[]; meshes: AbstractMesh[] } }>();
      try {
        for (const clip of clipsRef.current) {
          let group: AnimationGroup | null = null;
          if (clip.source.kind === "own") {
            group = loaded.animationGroups.find((entry) => entry.name === clip.clipName) ?? null;
          } else {
            let source = sources.get(clip.source.modelGuid);
            if (!source) {
              const bytes = externalBytes.get(clip.source.modelGuid) ?? null;
              if (!bytes) continue;
              const scene = createModelPreviewScene(engine);
              const sourceLoaded = await loadModelPreviewSource(scene, bytes);
              if (!sourceLoaded) {
                scene.dispose();
                continue;
              }
              source = { scene, loaded: sourceLoaded };
              sources.set(clip.source.modelGuid, source);
            }
            if (cancelled) break;
            const sourceGroup = source.loaded.animationGroups.find((entry) => entry.name === clip.clipName);
            if (sourceGroup) {
              group = clip.source.kind === "bind"
                ? bindAnimationGroupByName(sourceGroup, rig, source.loaded.meshes)
                : retargetAnimationGroupWithMeshProxy(sourceGroup, rig);
            }
          }
          if (!group) continue;
          const poseClip = bindGameplayAnimationGroup(group, clip.animationGuid);
          if (clip.source.kind === "own") own.add(poseClip);
          bound.push(poseClip);
        }
      } finally {
        for (const source of sources.values()) {
          source.loaded.dispose();
          source.scene.dispose();
        }
      }
      if (cancelled) {
        releaseBound(bound, own);
        return;
      }
      releaseBound(poseClipsRef.current, ownClipsRef.current);
      poseClipsRef.current = bound;
      ownClipsRef.current = own;
      setBoundClips(bound.length);
      forceReposeRef.current?.();
      presenterRef.current?.present({ force: true });
    })();
    return () => {
      cancelled = true;
    };
    // `clips` and `readModelBytes` are read through refs; the key says when the clip set changed.
  }, [clipsKey, engine, generation]);

  useEffect(() => loopRef.current?.setActive(active), [active]);

  useEffect(() => {
    const host = hostRef.current;
    bonesRef.current?.dispose();
    bonesRef.current = null;
    markersRef.current?.dispose();
    markersRef.current = null;
    setBonesAttached(false);
    setMarkerCount(0);
    setColliderCount(0);
    if (!host || !showBones || !skeletonKind) {
      presenterRef.current?.present({ force: true });
      return;
    }
    const rig = previewRigRoot(host);
    bonesRef.current = attachSkeletonPreview(rig, host.scene, skeletonKind);
    const markers = attachSkeletalControlPreview(rig, host.scene);
    markers.update(stateRef.current.getState()?.boneModifiers ?? []);
    markersRef.current = markers;
    setMarkerCount(markers.targetCount);
    setColliderCount(markers.colliderCount);
    setBonesAttached(true);
    presenterRef.current?.present({ force: true });
  }, [generation, showBones, skeletonKind]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none"
        data-testid="anim-preview-canvas"
        data-bones={bonesAttached ? "true" : "false"}
        data-ik-targets={String(markerCount)}
        data-spring-colliders={String(colliderCount)}
        data-clips={String(boundClips)}
      />
      <div className="pointer-events-none absolute bottom-3 right-3 z-10">
        <ViewportZoomControls drive={zoomDrive} testId="anim-graph-preview-zoom-controls" />
      </div>
    </>
  );
}
