import { useRef } from "react";
import type { SerializedScene } from "@haptic/core";
import type { OpenSceneDocument } from "./timeline-asset-index";

/**
 * The open Scenes' and Scene Layers' Timeline Clips, as `projectTimelineClips` takes them: the same array until one of
 * them opens, closes, moves or changes its clips, so what is made from the clips is not made again for every other edit.
 */
export function useOpenSceneClips(documents: readonly OpenSceneDocument[]): readonly OpenSceneDocument[] {
  const kept = useRef<readonly OpenSceneDocument[]>([]);
  const clipsOf = (doc: OpenSceneDocument) => (doc.content as SerializedScene | null | undefined)?.timelineClips;
  const next = documents.filter((doc) => doc.content);
  const same = next.length === kept.current.length && next.every((doc, index) => {
    const before = kept.current[index]!;
    return before.ref.kind === doc.ref.kind && before.ref.path === doc.ref.path && clipsOf(before) === clipsOf(doc);
  });
  if (!same) kept.current = next.map((doc) => ({ ref: { kind: doc.ref.kind, path: doc.ref.path }, content: { timelineClips: clipsOf(doc) } }));
  return kept.current;
}
