import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { applyTimelineClipToScene, type SerializedScene } from "@haptic/core";
import { useDocumentActions, useDocumentSceneMode } from "../context/document-context";
import { useOptionalSceneTools } from "../context/scene-tools-context";
import { useTimelinePropertyContext } from "../context/use-timeline-clip";
import { timelineInspectorEdit } from "./timeline-transform-edit";

const NO_SUBSCRIPTION = () => () => {};
const AT_START = () => 0;

/**
 * The actor Inspector's scene and its edit path. In Timeline mode, while a
 * selected actor is animated by the selected clip, the Inspector shows the
 * scene as the viewport previews it (the clip at the playhead with the unkeyed
 * values) and `commit` routes edits through `timelineInspectorEdit`: animated
 * properties key or preview as the gizmo and the Timeline Inspector do, the rest
 * edit the document. Otherwise the scene is the document and `commit` applies
 * it. Only then does the Inspector follow the playhead.
 */
export function useTimelineActorInspector(
  documentId: string,
  authored: SerializedScene | null,
  selectedActorIds: readonly string[],
): { scene: SerializedScene | null; commit: (next: SerializedScene) => void } {
  const { applySceneChange } = useDocumentActions();
  const mode = useDocumentSceneMode(documentId);
  const tools = useOptionalSceneTools();
  const context = useTimelinePropertyContext();
  const clip = mode === "timeline" && authored && tools?.timelineClipId
    ? authored.timelineClips?.find((entry) => entry.id === tools.timelineClipId) ?? null
    : null;
  const animated = Boolean(clip?.objects.some((object) => selectedActorIds.includes(object.actorId)));
  const playhead = animated ? tools?.timelinePlayhead : undefined;
  const time = useSyncExternalStore(playhead?.subscribe ?? NO_SUBSCRIPTION, playhead?.get ?? AT_START, playhead?.get ?? AT_START);
  const unkeyed = tools?.timelineUnkeyed;
  const scene = useMemo(
    () => (animated && authored && clip ? applyTimelineClipToScene(authored, clip, Math.min(clip.length, Math.max(0, time)), unkeyed) : authored),
    [animated, authored, clip, time, unkeyed],
  );
  const state = useRef({ animated, authored, scene, clip, tools, context });
  state.current = { animated, authored, scene, clip, tools, context };
  const commit = useCallback((next: SerializedScene) => {
    const { animated: active, authored: document, scene: shown, clip: shownClip, tools: sceneTools, context: properties } = state.current;
    if (!active || !document || !shown || !shownClip || !sceneTools) {
      void applySceneChange(documentId, next);
      return;
    }
    const edit = timelineInspectorEdit(document, shown, next, shownClip, Math.min(shownClip.length, Math.max(0, sceneTools.timelinePlayhead.get())), {
      autoKey: sceneTools.timelineAutoKey,
      unkeyed: sceneTools.timelineUnkeyed,
      newId: () => crypto.randomUUID(),
      context: { graphs: properties.graphs, parentOf: properties.parentOf },
    });
    if (edit.unkeyed.size || [...edit.keyed].some((trackId) => sceneTools.timelineUnkeyed.has(trackId))) {
      sceneTools.setTimelineUnkeyed((current) => {
        const rest = new Map([...current].filter(([trackId]) => !edit.keyed.has(trackId)));
        for (const [trackId, value] of edit.unkeyed) rest.set(trackId, value);
        return rest;
      });
    }
    if (edit.scene !== document) void applySceneChange(documentId, edit.scene);
  }, [applySceneChange, documentId]);
  return { scene, commit };
}
