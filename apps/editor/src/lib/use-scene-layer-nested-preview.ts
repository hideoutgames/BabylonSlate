import { useMemo, useState } from "react";
import {
  type OverlayLayoutOptions, type SceneLayerNestedPreview, type SceneLayerPreviewRoot, type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { useProjectState, useRegistryState } from "../context/document-context";
import { useSwitcherPreviewEntries } from "../context/editor-session-state-context";
import { classParentLookup } from "./class-asset-lookup";
import { nestedPreviewExpander, prefabPreviewSwitcherRoot, sceneLayerPreviewClasses } from "./scene-layer-nested-preview";
import { useClassGraphs } from "./use-class-graphs";

export type SceneLayerNestedPreviewTarget = {
  /** The document whose Switchers' Preview Entry choices apply. */
  documentId: string;
  /** A SceneLayerActor Class's own Switcher (its Prefab preview). */
  roots?: readonly SceneLayerPreviewRoot[];
  /** The Class a Prefab preview's stand-ins belong to. */
  ancestorClassIds?: readonly string[];
  /** The viewport's layout inputs once it has published them (`SceneEditingContext.overlayLayoutOptions`). */
  layoutOptions?: OverlayLayoutOptions | null;
};

/**
 * The function that gives a scene's actors (a Scene Layer's, or a SceneLayerActor Prefab's stand-ins) with the nested
 * content Play realizes in them generated after them (`expandSceneLayerNestedPreview`): each Switcher's Preview Entry
 * (else the one Play starts with) and the items each list shows, from the Classes as the editor shows them, so an
 * unsaved Class edit reaches every preview of it, laid out with the viewport's layout inputs once it has published
 * them. Every call, for the rendered scene or a Timeline frame, keeps the generated actors the last one made where they
 * hold the same data (`nestedPreviewExpander`). A new function when its inputs change.
 */
export function useNestedPreviewExpander(target: SceneLayerNestedPreviewTarget): (actors: readonly SerializedActor[]) => SceneLayerNestedPreview {
  const graphs = useClassGraphs();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const parentOf = useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    return classParentLookup(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);
  const classes = useMemo(() => sceneLayerPreviewClasses(graphs, parentOf), [graphs, parentOf]);
  const previewEntries = useSwitcherPreviewEntries(target.documentId);
  const published = target.layoutOptions ?? null;
  const pixelsPerUnit = useProjectState().projectDocument?.settings.twoD.pixelsPerUnit;
  const layout = useMemo<OverlayLayoutOptions>(() => published ?? { pixelsPerUnit }, [published, pixelsPerUnit]);
  const rootsKey = JSON.stringify([target.roots ?? [], target.ancestorClassIds ?? []]);
  const [memory] = useState<{ current: SceneLayerNestedPreview | null }>(() => ({ current: null }));
  return useMemo(() => {
    const [roots, ancestorClassIds] = JSON.parse(rootsKey) as [SceneLayerPreviewRoot[], string[]];
    return nestedPreviewExpander({ classOf: classes, previewEntry: (id) => previewEntries.get(id), layout, roots, ancestorClassIds }, memory);
  }, [classes, previewEntries, layout, rootsKey, memory]);
}

/** `actors` with their nested preview (`useNestedPreviewExpander`); null without `actors`. */
export function useSceneLayerNestedPreview(actors: readonly SerializedActor[] | null | undefined, target: SceneLayerNestedPreviewTarget): SceneLayerNestedPreview | null {
  const expand = useNestedPreviewExpander(target);
  return useMemo(() => actors ? expand(actors) : null, [actors, expand]);
}

/**
 * A SceneLayerActor Class's Prefab preview (`standIns`, its components' stand-ins) with the nested content Play
 * realizes in an instance of it: its own Switcher's entry, if it is a Switcher Class, and its lists' items.
 */
export function usePrefabNestedPreview(standIns: readonly SerializedActor[] | null | undefined, components: readonly SerializedComponent[],
  target: { documentId: string; classId: string; layoutOptions?: OverlayLayoutOptions | null }): SceneLayerNestedPreview | null {
  const { documentId, classId, layoutOptions } = target;
  const roots = useMemo(() => [prefabPreviewSwitcherRoot(classId, components)], [classId, components]);
  const ancestorClassIds = useMemo(() => [classId], [classId]);
  return useSceneLayerNestedPreview(standIns, { documentId, roots, ancestorClassIds, layoutOptions });
}
