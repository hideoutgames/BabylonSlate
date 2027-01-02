import { useEffect, useMemo, useRef, useState } from "react";
import { normalizeSceneStreamingProperties, type SerializedScene } from "@haptic/core";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import type { StreamedPortalLookup, StreamedPortalSource } from "./portal-links";
import { sceneActorDisplayNames } from "./scene-actor-names";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";

const SCENE_KINDS = ["scene"] as const;

/** The Scene each Scene Streaming actor of `scene` streams, by the actor's id. */
export function streamedSceneGuids(scene: SerializedScene | null): Map<string, string> {
  return new Map((scene?.actors ?? []).flatMap((actor) => {
    const streaming = actor.components.find((component) => component.classId === "SceneStreamingComponent");
    const guid = streaming ? normalizeSceneStreamingProperties(streaming.properties).sceneGuid : "";
    return guid ? [[actor.id, guid] as const] : [];
  }));
}

/**
 * The Portals in the Scenes that `scene`'s Scene Streaming actors stream, as those are open, or else as they are saved;
 * only the Scenes of the actors in `wanted` are read.
 */
export function useStreamedPortals(
  scene: SerializedScene | null, names: ReadonlyMap<string, string>, wanted: ReadonlySet<string>,
): { sources: readonly StreamedPortalSource[]; lookup: StreamedPortalLookup } {
  const { loadAssetDocument } = useDocumentActions(), { assetRegistry, registryEpoch } = useRegistryState();
  const openScenes = useOpenDocumentsOfKinds(SCENE_KINDS);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, SerializedScene | null>>(new Map());
  const streamed = !wanted.size ? [] : [...streamedSceneGuids(scene)].filter(([actorId]) => wanted.has(actorId));
  const targets = JSON.stringify(streamed.map(([actorId, guid]) => [actorId, guid, assetRegistry?.getByGuid?.(guid)?.path ?? null]));
  // Kept while the same Scenes are open unchanged: an edit of `scene` itself is none of these.
  const openRef = useRef(openScenes);
  const open = useMemo(() => {
    const paths = new Set((JSON.parse(targets) as [string, string, string | null][]).map(([, , path]) => path));
    const next = openScenes.filter((doc) => paths.has(doc.ref.path)), last = openRef.current;
    return openRef.current = next.length === last.length && next.every((doc, index) => doc === last[index]) ? last : next;
  }, [openScenes, targets]);
  const openPaths = JSON.stringify(open.map((doc) => doc.ref.path));
  useEffect(() => {
    const opened = new Set(JSON.parse(openPaths) as string[]);
    const paths = new Set((JSON.parse(targets) as [string, string, string | null][]).flatMap(([, , path]) => path && !opened.has(path) ? [path] : []));
    if (!paths.size) return;
    let canceled = false;
    void Promise.all([...paths].map(async (path) => [path, await loadAssetDocument("scene", path).catch(() => null) as SerializedScene | null] as const))
      .then((scenes) => { if (!canceled) setLoaded(new Map(scenes)); });
    return () => { canceled = true; };
    // A saved Scene advances the registry epoch, so its Portals are read again.
  }, [targets, openPaths, loadAssetDocument, registryEpoch]);
  return useMemo(() => {
    const byActor = new Map((JSON.parse(targets) as [string, string, string | null][]).map(([actorId, , path]) => {
      const opened = path ? open.find((doc) => doc.ref.path === path) : undefined;
      const document = !path ? null : opened ? opened.content as SerializedScene | null : loaded.get(path);
      const source: StreamedPortalSource | "reading" | null = document === undefined ? "reading" : document && Array.isArray(document.actors)
        ? { streamingActorId: actorId, name: names.get(actorId) ?? actorId, actors: document.actors, names: sceneActorDisplayNames(document) } : null;
      return [actorId, source] as const;
    }));
    return {
      sources: [...byActor.values()].filter((source): source is StreamedPortalSource => source !== null && source !== "reading"),
      lookup: (actorId) => byActor.has(actorId) ? byActor.get(actorId)! : null,
    };
  }, [targets, open, loaded, names]);
}
