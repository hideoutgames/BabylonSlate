import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import type { AnimGraphDimension } from "@haptic/anim-graph";
import { PanelFrame, ToolbarStrip } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { PauseIcon, PlayIcon } from "lucide-react";
import { useRegistryState } from "../context/document-context";
import { useBlendSpaceEditing } from "../context/blend-space-editing-context";
import { animClipCatalogFromAssets } from "../lib/anim-clip-catalog";
import { blendSpaceNodeDataOf, blendSpacePreviewPoint } from "../lib/blend-space-editing";
import { BlendSpacePreviewSession } from "../lib/blend-space-preview-session";
import { useAnimPreviewModel } from "../lib/use-anim-preview-model";
import { usePreviewLoopActive } from "../lib/preview-loop";
import { AnimPreview3DView, AnimPreviewModelControls } from "./anim-preview-model-controls";
import { AnimSpriteFrameView } from "./anim-sprite-frame-view";
import { AnimEventFlashes } from "./anim-event-flashes";
import { useFiredEventFlashes } from "../lib/anim-event-flashes";
import { useBlendSpaceDocument, type BlendSpaceEditorPayload } from "./blend-space-editor";
import { PlaybackSpeedSelect } from "./playback-controls";

/** Play or Pause and Speed, with the cycle's position, which changes every frame. */
function BlendSpacePreviewTransport({ session, children }: { session: BlendSpacePreviewSession; children?: ReactNode }) {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return (
    <ToolbarStrip className="shrink-0 flex-wrap gap-1 py-1" data-testid="blend-space-preview-transport">
      <Button
        type="button"
        size="sm"
        variant={snapshot.playing ? "secondary" : "default"}
        data-testid={snapshot.playing ? "blend-space-preview-pause" : "blend-space-preview-play"}
        onClick={() => session.setPlaying(!snapshot.playing)}
      >
        {snapshot.playing ? <PauseIcon fill="currentColor" /> : <PlayIcon fill="currentColor" />}
        {snapshot.playing ? "Pause" : "Play"}
      </Button>
      <PlaybackSpeedSelect value={snapshot.speed} onChange={(speed) => session.setSpeed(speed)} data-testid="blend-space-preview-speed" />
      {children}
      <span className="min-w-24 flex-1 basis-0 truncate px-1 text-right text-xs tabular-nums text-muted-foreground" data-testid="blend-space-preview-cycle">
        {snapshot.state ? `${Math.round(snapshot.state.normalisedTime * 100)}% of ${snapshot.state.facts.durationSeconds.toFixed(2)} s` : ""}
      </span>
    </ToolbarStrip>
  );
}

/** The Sprite Blend Space's frame, which changes every frame it plays; every sample's Textures load up front. */
function SpriteFrame({ session, spriteAnimationGuids }: { session: BlendSpacePreviewSession; spriteAnimationGuids: readonly string[] }) {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return <AnimSpriteFrameView state={snapshot.state} spriteAnimationGuids={spriteAnimationGuids} data-testid="blend-space-preview-2d" />;
}

/**
 * Feeds the session the document's samples and the Grid's preview point, and real time while the window shows
 * (`usePreviewLoopActive`); a resumed clock starts from the frame it resumes on, so the pause adds no time.
 */
function usePreviewSession(dimension: AnimGraphDimension, payload: BlendSpaceEditorPayload, shown: boolean) {
  const { previewPoint } = useBlendSpaceEditing();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const [session] = useState(() => new BlendSpacePreviewSession(dimension));
  const clips = useMemo(() => {
    void registryEpoch;
    return new Map(animClipCatalogFromAssets(assetRegistry?.list({ type: dimension === "2d" ? "SpriteAnimation" : "Animation" }) ?? [])
      .map((entry) => [entry.guid, entry] as const));
  }, [assetRegistry, dimension, registryEpoch]);
  const nodeData = useMemo(() => blendSpaceNodeDataOf(payload, dimension, clips), [clips, dimension, payload]);
  const point = blendSpacePreviewPoint(payload, previewPoint);
  useEffect(() => session.setBlendSpace(nodeData), [nodeData, session]);
  useEffect(() => session.setPoint({ x: point.x, y: point.y }), [point.x, point.y, session]);
  useEffect(() => {
    if (!shown) return;
    let last = performance.now();
    let id = 0;
    const frame = (now: number) => {
      session.advanceRealTime((now - last) / 1000);
      last = now;
      id = window.requestAnimationFrame(frame);
    };
    id = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(id);
  }, [session, shown]);
  // The samples' clips, with the base clips the additive ones are read against.
  const animationGuids = useMemo(() => [...new Set(nodeData.samples.flatMap((sample) =>
    [sample.animationGuid, ...(sample.additive?.base === "clip" ? [sample.additive.clipAssetGuid] : [])]))], [nodeData]);
  return { session, animationGuids };
}

function BlendSpacePreview3D({ api }: { api: IDockviewPanelProps["api"] }) {
  const { payload, commit } = useBlendSpaceDocument();
  const active = usePreviewLoopActive(api);
  const { session, animationGuids } = usePreviewSession("3d", payload, active);
  const flashes = useFiredEventFlashes(session.subscribe, session.firedEvents);
  const [showBones, setShowBones] = useState(false);
  const preview = useAnimPreviewModel({
    skeletonGuid: payload.skeletonGuid ?? null,
    animationGuids,
    previewModelGuid: payload.previewModelGuid ?? null,
  });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BlendSpacePreviewTransport session={session}>
        <AnimPreviewModelControls
          preview={preview}
          onModelChange={(previewModelGuid) => commit({ ...payload, previewModelGuid })}
          showBones={showBones}
          onShowBonesChange={setShowBones}
          testIdPrefix="blend-space-preview"
        />
      </BlendSpacePreviewTransport>
<div className="relative flex min-h-0 flex-1 flex-col">
              <AnimPreview3DView
          preview={preview}
          showBones={showBones}
          getState={session.getState}
          subscribe={session.subscribe}
          changes={() => session.changes}
          emptyText={payload.skeletonGuid ? "No Model is on the Blend Space's Skeleton." : "Set the Blend Space's Skeleton to preview it."}
          active={active}
          data-testid="blend-space-preview-3d"
        />
        <AnimEventFlashes flashes={flashes} data-testid="blend-space-preview-events" />
      </div>
    </div>
  );
}

function BlendSpacePreview2D({ api }: { api: IDockviewPanelProps["api"] }) {
  const { payload } = useBlendSpaceDocument();
  const { session, animationGuids: spriteAnimationGuids } = usePreviewSession("2d", payload, usePreviewLoopActive(api));
  const flashes = useFiredEventFlashes(session.subscribe, session.firedEvents);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BlendSpacePreviewTransport session={session} />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <SpriteFrame session={session} spriteAnimationGuids={spriteAnimationGuids} />
        <AnimEventFlashes flashes={flashes} data-testid="blend-space-preview-events" />
      </div>
    </div>
  );
}

/**
 * A Blend Space's Preview: the blend at the Grid's preview point through the game's evaluator, with Play, Pause and
 * Speed: a Model on the Skeleton (3D), or the nearest sample's frames (Sprite Blend Space). Time runs only while the
 * window shows.
 */
export function BlendSpacePreviewPanel(props: IDockviewPanelProps) {
  const { dimension } = useBlendSpaceDocument();
  return (
    <PanelFrame data-testid="blend-space-preview-panel">
      {dimension === "2d" ? <BlendSpacePreview2D api={props.api} /> : <BlendSpacePreview3D api={props.api} />}
    </PanelFrame>
  );
}
