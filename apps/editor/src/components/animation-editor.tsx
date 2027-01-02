import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AssetPicker,
  PanelFrame,
  PropertyGrid,
  ToolbarStrip,
  assetRowIdentity,
  type PropertyRow,
} from "@haptic/editor-kit";
import { UNITS_PER_METRE } from "@haptic/core";
import { isGltfModelBytes } from "@haptic/render";
import {
  animationClipModelGuid,
  normalizeAnimationPayload,
  normalizeModelPayload,
  type AnimationAdditive,
  type AnimationRootMotion,
  normalizeSkeletonPayload,
  type AnimationPayload,
  type ModelMaterialSlot,
  type SkeletonKind,
} from "@haptic/assets";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { Button } from "@haptic/ui/components/button";
import { Toggle } from "@haptic/ui/components/toggle";
import { PauseIcon, PlayIcon, RepeatIcon, RotateCcwIcon, StepForwardIcon } from "lucide-react";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useOptionalAnimationEditing } from "../context/animation-editing-context";
import { AnimationEventsEditor } from "./animation-events-editor";

import { AnimEventFlashes } from "./anim-event-flashes";
import { useClockEventFlashes } from "../lib/anim-event-flashes";
import { AnimationPreviewCanvas, type AnimationPreviewClip } from "./animation-preview-canvas";
import { IconActionButton } from "./icon-action-button";
import { PlaybackScrubber, PlaybackSpeedSelect } from "./playback-controls";
import { ModelSourceReadError } from "./model-editor";
import { asRecord } from "../lib/as-record";
import { AnimationPreviewClock, animationPreviewFrameAt } from "../lib/animation-preview-clock";
import { usePreviewLoopActive } from "../lib/preview-loop";
import { useModelSourceBytes } from "../lib/use-model-source-bytes";
import { animationRootMotionFrom, retargetedRootMotionFrom } from "../lib/animation-root-motion";

/** A Skeleton asset's bone and socket names, for the Spawn Particle System Bone row. */
function skeletonAttachPointLists(payload: unknown): { bones: string[]; sockets: string[] } {
  const skeleton = normalizeSkeletonPayload(payload ?? {});
  return { bones: skeleton.bones.map((bone) => bone.name), sockets: skeleton.sockets.map((socket) => socket.name) };
}

export function AnimationPreviewPanel(props: IDockviewPanelProps) {
  const active = usePreviewLoopActive(props.api);
  const { documentId } = useDocumentWorkspace();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const content = asRecord(doc?.content);
  const animation = useMemo(() => normalizeAnimationPayload(content), [content]);
  const model = useMemo(() => {
    void registryEpoch;
    return animation.modelGuid ? assetRegistry?.getByGuid(animation.modelGuid) : undefined;
  }, [animation.modelGuid, assetRegistry, registryEpoch]);
  const source = useModelSourceBytes(model?.path);
  const modelPayload = model?.header.type === "Model" ? model.header.payload : undefined;
  const materialSlots = useMemo<ModelMaterialSlot[]>(
    () => (modelPayload !== undefined ? normalizeModelPayload(modelPayload ?? {}).materialSlots : []),
    [modelPayload],
  );
  const sourceAnim = useMemo(() => {
    void registryEpoch;
    return animation.sourceAnimationGuid ? assetRegistry?.getByGuid(animation.sourceAnimationGuid) : undefined;
  }, [animation.sourceAnimationGuid, assetRegistry, registryEpoch]);
  const sourceAnimPayload = sourceAnim?.header.type === "Animation" ? sourceAnim.header.payload : undefined;
  const sourceModelGuid = useMemo(
    () => (sourceAnimPayload !== undefined ? normalizeAnimationPayload(sourceAnimPayload ?? {}).modelGuid : null),
    [sourceAnimPayload],
  );
  const sourceClip = useModelSourceBytes(
    sourceModelGuid ? assetRegistry?.getByGuid(sourceModelGuid)?.path : undefined,
  );
  const skeleton = useMemo(() => {
    void registryEpoch;
    return animation.skeletonGuid ? assetRegistry?.getByGuid(animation.skeletonGuid) : undefined;
  }, [animation.skeletonGuid, assetRegistry, registryEpoch]);
  const skeletonPayload = skeleton?.header.payload;
  const skeletonKind = useMemo<SkeletonKind | null>(
    () => (skeletonPayload !== undefined ? normalizeSkeletonPayload(skeletonPayload ?? {}).kind : null),
    [skeletonPayload],
  );
  const [showBones, setShowBones] = useState(false);
  return (
    <PanelFrame data-testid="animation-preview-panel">
      <AnimationPreview
        payload={animation}
        sourceBytes={source.bytes}
        sourceError={source.error ?? sourceClip.error}
        materialSlots={materialSlots}
        sourceClipBytes={sourceClip.bytes}
        skeletonKind={skeletonKind}
        showBones={showBones}
        onShowBonesChange={setShowBones}
        active={active}
      />
    </PanelFrame>
  );
}

export function AnimationDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  return (
    <PanelFrame data-testid="animation-details-panel">
      <AnimationEditor
        payload={asRecord(doc?.content)}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

/** Preview time for a clip whose length is not known yet. */
const UNKNOWN_DURATION_MS = 1000;

/** One pass of the clip in the preview: the authored Duration, else the clip's length in its file. */
function previewDurationMs(payload: AnimationPayload, clip: AnimationPreviewClip | null): number {
  return payload.durationMs ?? payload.clipDurationMs ?? clip?.durationMs ?? UNKNOWN_DURATION_MS;
}

/** Advances the clock by real time on each frame while the preview is shown and playing. */
function usePreviewPlayback(clock: AnimationPreviewClock, active: boolean) {
  const { playing } = useSyncExternalStore(clock.subscribe, clock.getPlayback, clock.getPlayback);
  useEffect(() => {
    if (!active || !playing) return;
    let last = performance.now();
    let id = 0;
    const frame = (now: number) => {
      clock.advance(now - last);
      last = now;
      id = window.requestAnimationFrame(frame);
    };
    id = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(id);
  }, [active, clock, playing]);
}

/** Play or Pause, Step, Restart, Loop and Speed for the Animation preview. */
function AnimationPreviewTransport({
  clock,
  frameMs,
  children,
}: {
  clock: AnimationPreviewClock;
  frameMs: number;
  children?: ReactNode;
}) {
  const playback = useSyncExternalStore(clock.subscribe, clock.getPlayback, clock.getPlayback);
  return (
    <ToolbarStrip className="shrink-0 flex-wrap gap-1 py-1" data-testid="animation-preview-toolbar">
      <Button
        type="button"
        size="sm"
        variant={playback.playing ? "secondary" : "default"}
        data-testid={playback.playing ? "animation-preview-pause" : "animation-preview-play"}
        onClick={() => clock.setPlaying(!playback.playing)}
      >
        {playback.playing ? <PauseIcon fill="currentColor" /> : <PlayIcon fill="currentColor" />}
        {playback.playing ? "Pause" : "Play"}
      </Button>
      <IconActionButton label="Step" variant="ghost" data-testid="animation-preview-step" onClick={() => clock.step(frameMs)}>
        <StepForwardIcon />
      </IconActionButton>
      <IconActionButton label="Restart" variant="ghost" data-testid="animation-preview-restart" onClick={() => clock.restart()}>
        <RotateCcwIcon />
      </IconActionButton>
      <Toggle
        size="sm"
        variant="outline"
        pressed={playback.loop}
        aria-label="Loop"
        data-testid="animation-preview-loop"
        onPressedChange={(loop) => clock.setLoop(loop)}
      >
        <RepeatIcon />
        Loop
      </Toggle>
      <PlaybackSpeedSelect value={playback.speed} onChange={(speed) => clock.setSpeed(speed)} data-testid="animation-preview-speed" />
      {children}
    </ToolbarStrip>
  );
}

export function AnimationPreview({
  payload,
  sourceBytes = null,
  sourceError = null,
  materialSlots,
  sourceClipBytes = null,
  skeletonKind = null,
  showBones = false,
  onShowBonesChange,
  active = true,
}: {
  payload: AnimationPayload;
  sourceBytes?: Uint8Array | null;
  /** Why the Model source or the retarget source clip could not be read, shown instead of a mesh. */
  sourceError?: string | null;
  materialSlots: readonly ModelMaterialSlot[];
  sourceClipBytes?: Uint8Array | null;
  skeletonKind?: SkeletonKind | null;
  showBones?: boolean;
  onShowBonesChange?: (value: boolean) => void;
  /** Whether the preview is on screen (`usePreviewLoopActive`); time advances and frames draw only then. */
  active?: boolean;
}) {
  // A Model with nothing to draw (an animation library) always shows its bones.
  const [bonesOnly, setBonesOnly] = useState(false);
  const [clip, setClip] = useState<AnimationPreviewClip | null>(null);
  const durationMs = previewDurationMs(payload, clip);
  // In the Animation editor the Timeline scrubs this clock too.
  const editing = useOptionalAnimationEditing();
  const [ownClock] = useState(() => new AnimationPreviewClock(durationMs));
  const clock = editing?.clock ?? ownClock;
  useEffect(() => clock.setDuration(durationMs), [clock, durationMs]);
  usePreviewPlayback(clock, active);
  // The clip's Animation Events flash their names as playback passes them.
  const flashes = useClockEventFlashes(clock, payload.events ?? [], durationMs);
  const frameCount = clip?.frames ?? 1;
  if (sourceError) {
    return (
      <div className="flex h-full flex-col p-3" data-testid="animation-preview">
        <ModelSourceReadError error={sourceError} />
      </div>
    );
  }
  if (!sourceBytes || !isGltfModelBytes(sourceBytes)) {
    return (
      <div className="flex h-full flex-col p-3" data-testid="animation-preview">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No Mesh</EmptyTitle>
            <EmptyDescription>
              Open the owning Model to preview this clip.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="animation-preview"
    >
      <AnimationPreviewTransport clock={clock} frameMs={durationMs / frameCount}>
        <Toggle
          size="sm"
          variant="outline"
          className="ml-auto"
          pressed={showBones || bonesOnly}
          disabled={bonesOnly}
          aria-label="Show Bones"
          data-testid="animation-show-bones"
          onPressedChange={(pressed) => onShowBonesChange?.(pressed)}
        >
          Show Bones
        </Toggle>
      </AnimationPreviewTransport>
      <div className="relative min-h-0 flex-1">
        <AnimEventFlashes flashes={flashes} data-testid="animation-preview-events" />
        <AnimationPreviewCanvas
          sourceBytes={sourceBytes}
          materialSlots={materialSlots}
          clipName={payload.clipName}
          clock={clock}
          skeletonKind={skeletonKind}
          showBones={showBones}
          onBonesOnlyChange={setBonesOnly}
          onClip={setClip}
          active={active}
          sourceClipBytes={
            payload.sourceAnimationGuid ? sourceClipBytes : null
          }
        />
      </div>
      <div className="flex shrink-0 min-w-0 items-center gap-3 border-t border-border bg-panel-header px-2 py-2">
        <PlaybackScrubber
          time={clock}
          durationMs={durationMs}
          frameCount={frameCount}
          frameAt={(timeMs) => animationPreviewFrameAt(timeMs, durationMs, frameCount)}
          onSeek={(timeMs) => clock.seek(timeMs)}
          testIdPrefix="animation-preview"
        />
      </div>
    </div>
  );
}

/** What the root motion moves the Animation's own Model by over one pass, for the row's status. */
function rootMotionStatus(motion: AnimationRootMotion | undefined, modelPayload: unknown): string | undefined {
  if (!motion) return undefined;
  const metres = modelPayload === undefined ? 1 : normalizeModelPayload(modelPayload).importScale / UNITS_PER_METRE;
  const { x, z, yaw } = motion.track;
  const last = x.length - 1;
  return `Moves ${(Math.hypot(x[last]!, z[last]!) * metres).toFixed(2)} m and turns ${Math.round(yaw[last]!)}° each pass`;
}

/** What an Animation's Additive row offers: not additive, or a change relative to one of its base poses. */
const ADDITIVE_OPTIONS: Array<{ value: AnimationAdditive["base"] | "none"; label: string }> = [
  { value: "none", label: "None" },
  { value: "restPose", label: "Relative to Rest Pose" },
  { value: "firstFrame", label: "Relative to First Frame" },
  { value: "animation", label: "Relative to Animation" },
];

/**
 * An Animation's Additive rows: whether it is additive and its base pose, with the base Animation (one on its
 * Skeleton) and the time in it when that is the base.
 */
function additiveRows(
  animation: AnimationPayload,
  baseAnimation: { header: { name: string } } | undefined,
  onAdditive: ((additive: AnimationAdditive | undefined, mergeKey?: string) => void) | undefined,
  onPickBase: () => void,
): PropertyRow[] {
  const additive = animation.additive;
  const rows: PropertyRow[] = [{
    id: "additive",
    kind: "enum",
    label: "Additive",
    value: additive?.base ?? "none",
    defaultValue: "none",
    options: ADDITIVE_OPTIONS,
    verbatim: true,
    disabled: !onAdditive,
    onChange: (base) => onAdditive?.(
      base === "none" ? undefined : base === "animation" ? { base, timeMs: 0 } : { base: base as AnimationAdditive["base"] },
    ),
  }];
  if (additive?.base !== "animation") return rows;
  rows.push(
    {
      id: "additiveAnimation",
      kind: "asset",
      label: "Base Animation",
      value: additive.animationGuid ?? null,
      placeholder: "None",
      assetTypes: ["Animation"],
      disabled: !onAdditive,
      onPick: onPickBase,
      onChange: (guid) => onAdditive?.({ ...additive, ...(guid ? { animationGuid: guid } : { animationGuid: undefined }) }),
      ...assetRowIdentity(baseAnimation ? { name: baseAnimation.header.name, type: "Animation" } : undefined),
    },
    {
      id: "additiveTimeMs",
      kind: "number",
      label: "Base Time",
      unit: "ms",
      min: 0,
      value: additive.timeMs ?? 0,
      defaultValue: 0,
      disabled: !onAdditive,
      onChange: (timeMs) => onAdditive?.({ ...additive, timeMs: Math.max(0, timeMs) }, "animation:additiveTimeMs"),
    },
  );
  return rows;
}

export function AnimationEditor({
  payload,
  onChange,
}: {
  payload: Record<string, unknown>;
  /** Omitted: every row is read-only. */
  onChange?: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const animation = useMemo(() => normalizeAnimationPayload(payload), [payload]);
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { readAssetChunk } = useDocumentActions();
  const [pickingBase, setPickingBase] = useState(false);
  const [rootMotionError, setRootMotionError] = useState<string | null>(null);
  const latest = useRef({ content: { ...payload, ...animation }, onChange });
  useLayoutEffect(() => {
    latest.current = { content: { ...payload, ...animation }, onChange };
  });
  const rootMotionRequest = useRef(0);
  useEffect(() => () => { rootMotionRequest.current += 1; }, []);
  // In the Animation editor, events selected on the Timeline open here and Add Event uses its playhead.
  const editing = useOptionalAnimationEditing();
  const model = useMemo(() => {
    void registryEpoch;
    return animation.modelGuid ? assetRegistry?.getByGuid(animation.modelGuid) : undefined;
  }, [animation.modelGuid, assetRegistry, registryEpoch]);
  const skeleton = useMemo(() => {
    void registryEpoch;
    return animation.skeletonGuid ? assetRegistry?.getByGuid(animation.skeletonGuid) : undefined;
  }, [animation.skeletonGuid, assetRegistry, registryEpoch]);
  const baseAnimationGuid = animation.additive?.base === "animation" ? animation.additive.animationGuid : undefined;
  const baseAnimation = useMemo(() => {
    void registryEpoch;
    return baseAnimationGuid ? assetRegistry?.getByGuid(baseAnimationGuid) : undefined;
  }, [assetRegistry, baseAnimationGuid, registryEpoch]);
  const skeletonPayload = skeleton?.header.payload;
  const attachPoints = useMemo(
    () => (skeletonPayload !== undefined ? skeletonAttachPointLists(skeletonPayload) : undefined),
    [skeletonPayload],
  );
  const baseAssets = useMemo(() => {
    void registryEpoch;
    if (!pickingBase) return [];
    return (assetRegistry?.list() ?? [])
      .filter((asset) => asset.header.type === "Animation" &&
        normalizeAnimationPayload(asset.header.payload ?? {}).skeletonGuid === animation.skeletonGuid)
      .map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path }));
  }, [animation.skeletonGuid, assetRegistry, pickingBase, registryEpoch]);
  const rows: PropertyRow[] = [
    {
      id: "clipName",
      kind: "text",
      label: "Clip Name",
      value: animation.clipName,
      disabled: true,
      onChange: () => {},
    },
    {
      id: "model",
      kind: "asset",
      label: "Model",
      value: animation.modelGuid || null,
      placeholder: "None",
      disabled: true,
      onPick: () => {},
      onChange: () => {},
      ...assetRowIdentity(
        model ? { name: model.header.name, type: "Model" } : undefined,
      ),
    },
    {
      id: "skeleton",
      kind: "asset",
      label: "Skeleton",
      value: animation.skeletonGuid,
      placeholder: "None",
      disabled: true,
      onPick: () => {},
      onChange: () => {},
      ...assetRowIdentity(
        skeleton
          ? { name: skeleton.header.name, type: "Skeleton" }
          : undefined,
      ),
    },
  ];
  if (animation.durationMs !== undefined) {
    rows.push({
      id: "durationMs",
      kind: "number",
      label: "Duration",
      unit: "ms",
      value: animation.durationMs,
      defaultValue: animation.clipDurationMs,
      // The imported clip's, until it has its own.
      inherits: animation.clipDurationMs !== undefined,
      min: 1,
      disabled: !onChange,
      onChange: (durationMs) =>
        onChange?.(
          { ...payload, ...animation, durationMs: Math.max(1, durationMs) },
          "animation:durationMs",
        ),
    });
  }
  const setAdditive = onChange
    ? (additive: AnimationAdditive | undefined, mergeKey?: string) => {
        const { additive: _previous, ...rest } = { ...payload, ...animation };
        void _previous;
        onChange(additive ? { ...rest, additive } : rest, mergeKey);
      }
    : undefined;
  rows.push(...additiveRows(animation, baseAnimation, setAdditive, () => setPickingBase(true)));
  // Root motion samples the clip from the Model file that holds it, for the bone chosen (or the first that travels).
  const skeletonBones = attachPoints?.bones ?? [];
  const setRootMotion = onChange
    ? async (enabled: boolean, bone?: string) => {
        const request = ++rootMotionRequest.current;
        if (!enabled) {
          const { rootMotion: _previous, ...rest } = { ...payload, ...animation };
          void _previous;
          setRootMotionError(null);
          onChange(rest);
          return;
        }
        const clipModelGuid = animationClipModelGuid(animation, (guid) => {
          const source = assetRegistry?.getByGuid(guid);
          return source && normalizeAnimationPayload(source.header.payload ?? {});
        });
        const read = async (guid: string | null) => {
          const path = guid ? assetRegistry?.getByGuid(guid)?.path : undefined;
          return path ? readAssetChunk(path, "source").catch(() => null) : null;
        };
        // A retargeted clip travels as far as suits the size of this Animation's own Model.
        const retargeted = clipModelGuid !== animation.modelGuid;
        const [bytes, ownBytes] = await Promise.all([read(clipModelGuid), retargeted ? read(animation.modelGuid) : null]);
        // A newer choice, or closing the panel, ends this one.
        if (request !== rootMotionRequest.current) return;
        const readable = bytes && (!retargeted || ownBytes);
        const motion = !readable ? null
          : ownBytes ? retargetedRootMotionFrom(bytes, ownBytes, animation.clipName, skeletonBones, bone)
            : animationRootMotionFrom(bytes, animation.clipName, skeletonBones, bone);
        if (!motion) {
          setRootMotionError(
            !readable ? "The Animation's Model file could not be read."
              : skeletonBones.length === 0 ? "The Animation has no Skeleton to take a Root Bone from."
                : "The clip has no keys on that bone.",
          );
          return;
        }
        setRootMotionError(null);
        // Into the Animation as it is now: other rows may have changed while the file loaded.
        latest.current.onChange?.({ ...latest.current.content, rootMotion: motion });
      }
    : undefined;
  rows.push({
    id: "rootMotion",
    kind: "boolean",
    label: "Root Motion",
    value: animation.rootMotion !== undefined,
    disabled: !setRootMotion,
    description: "Moves the actor by the root bone's travel across the ground and its turn, and holds the bone in place.",
    ...(rootMotionError ? { error: rootMotionError } : {}),
    onChange: (enabled) => void setRootMotion?.(enabled),
  });
  if (animation.rootMotion) {
    const bone = animation.rootMotion.bone;
    rows.push({
      id: "rootMotionBone",
      kind: "enum",
      label: "Root Bone",
      value: bone,
      options: (skeletonBones.includes(bone) ? skeletonBones : [bone, ...skeletonBones]).map((name) => ({ value: name, label: name })),
      verbatim: true,
      disabled: !setRootMotion,
      ...((status) => (status ? { status } : {}))(rootMotionStatus(animation.rootMotion, model?.header.payload)),
      onChange: (next) => void setRootMotion?.(true, next),
    });
  }
  return (
    <div data-testid="animation-editor">
      <PropertyGrid rows={rows} />
      <AssetPicker
        open={pickingBase}
        onOpenChange={setPickingBase}
        assets={baseAssets}
        allowedTypes={["Animation"]}
        title="Pick Base Animation"
        allowNone
        onPick={(guid) => {
          if (animation.additive?.base === "animation") {
            setAdditive?.({ ...animation.additive, ...(guid ? { animationGuid: guid } : { animationGuid: undefined }) });
          }
          setPickingBase(false);
        }}
        data-testid="animation-additive-base-picker"
      />
      <AnimationEventsEditor
        events={animation.events ?? []}
        timed
        bones
        attachPoints={attachPoints}
        newEventTimeMs={editing?.clock.get}
        selectedIds={editing?.selectedEventIds}
        mergeKeyPrefix="animation:event"
        onChange={
          onChange
            ? (events, mergeKey) =>
                onChange(
                  { ...payload, ...animation, events: events.map((event) => ({ ...event, timeMs: event.timeMs ?? 0, durationMs: event.durationMs ?? 0 })) },
                  mergeKey,
                )
            : undefined
        }
        data-testid="animation-events"
      />
    </div>
  );
}
