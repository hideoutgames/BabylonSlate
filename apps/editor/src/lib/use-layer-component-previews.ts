import { useEffect, useMemo, useRef, useState } from "react";
import {
  editorSceneToSceneLayer,
  LAYER_COMPONENT_CLASS_ID,
  layerComponentSource,
  normalizeSceneLayer,
  parseLayerComponentProperties,
  type SerializedActor,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import { classParentLookup } from "./content-browser-helpers";
import { layerComponentPreviews } from "./layer-component-previews";
import { sceneLayerPreviewClasses } from "./scene-layer-nested-preview";
import { useClassGraphs } from "./use-class-graphs";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";

const SCENE_LAYER_KINDS = ["scene-layer"] as const;

/** A Scene Layer document as a tab holds it (its editor Scene) or as storage does. */
function sceneLayerOf(content: unknown): SerializedSceneLayer | null {
  if (!content || typeof content !== "object") return null;
  return "viewportMode" in content ? editorSceneToSceneLayer(content as SerializedScene) : normalizeSceneLayer(content);
}

/**
 * The Layer Component previews for `actors` (a Scene's actors or a Prefab's stand-ins) from the Classes and Scene
 * Layers as the editor shows them: open tabs' unsaved content first, closed Scene Layers loaded once each. A Class
 * edit or an open Scene Layer edit reaches every component showing it.
 */
export function useLayerComponentPreviews(actors: readonly SerializedActor[] | null | undefined) {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { loadAssetDocument } = useDocumentActions();
  const classGraphs = useClassGraphs();
  const openLayers = useOpenDocumentsOfKinds(SCENE_LAYER_KINDS);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, SerializedSceneLayer | null>>(new Map());
  const loading = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // A save or a new asset may change what a closed Scene Layer holds: load again.
  useEffect(() => {
    loading.current.clear();
    setLoaded(new Map());
  }, [registryEpoch]);
  const parentOf = useMemo(() => {
    void registryEpoch;
    return classParentLookup(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);
  const assetGuids = useMemo(() => [...new Set((actors ?? []).flatMap((actor) => actor.components.flatMap((component) => {
    if (component.classId !== LAYER_COMPONENT_CLASS_ID) return [];
    const source = layerComponentSource(parseLayerComponentProperties(component.properties));
    return source?.kind === "asset" ? [source.assetGuid] : [];
  })))].sort(), [actors]);
  const openByGuid = useMemo(() => {
    void registryEpoch;
    const byPath = new Map(openLayers.map((doc) => [doc.ref.path, doc.content]));
    return new Map(assetGuids.flatMap((guid) => {
      const path = assetRegistry?.getByGuid?.(guid)?.path;
      const content = path ? byPath.get(path) : undefined;
      const layer = content ? sceneLayerOf(content) : null;
      return layer ? [[guid, layer] as const] : [];
    }));
  }, [assetGuids, assetRegistry, openLayers, registryEpoch]);
  useEffect(() => {
    const missing = assetGuids.filter((guid) => !openByGuid.has(guid) && !loaded.has(guid) && !loading.current.has(guid));
    for (const guid of missing) {
      loading.current.add(guid);
      const asset = assetRegistry?.getByGuid?.(guid);
      if (!asset || asset.header.type !== "SceneLayer") {
        setLoaded((previous) => new Map(previous).set(guid, null));
        continue;
      }
      void loadAssetDocument("scene-layer", asset.path).then((content) => {
        loading.current.delete(guid);
        if (mounted.current) setLoaded((previous) => new Map(previous).set(guid, sceneLayerOf(content)));
      }, () => {
        loading.current.delete(guid);
        if (mounted.current) setLoaded((previous) => new Map(previous).set(guid, null));
      });
    }
  }, [assetGuids, assetRegistry, loadAssetDocument, loaded, openByGuid]);
  return useMemo(() => {
    if (!actors?.some((actor) => actor.components.some((component) => component.classId === LAYER_COMPONENT_CLASS_ID))) return null;
    return layerComponentPreviews(actors, {
      classOf: sceneLayerPreviewClasses(classGraphs, parentOf),
      layerDocument: (guid) => openByGuid.get(guid) ?? loaded.get(guid) ?? null,
    });
  }, [actors, classGraphs, loaded, openByGuid, parentOf]);
}
