import { useMemo, useState } from "react";
import type { SerializedGraph } from "@haptic/core";
import { useRegistryState } from "../context/document-context";
import { classIdForGraphPath } from "../services/script-compiler";
import { collectClassHeaderGraphs, withEngineClassGraphs, withOpenClassGraphs } from "./logic-graph-document";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";
import { createSceneLayerScriptGraphsSelector, type SceneLayerScriptGraphs } from "./scene-layer-script-graphs";

// Code tabs too: a graph child reads an open Code parent's unsaved members as it does an open Class's.
const CLASS_KINDS = ["graph", "code"] as const;

/** Closed Class header graphs by class id, parsed again only when the registry changes. */
export function useClassHeaderGraphs(): Readonly<Record<string, SerializedGraph>> {
  const { assetRegistry, registryEpoch } = useRegistryState();
  return useMemo(() => {
    void registryEpoch;
    return collectClassHeaderGraphs({ assets: assetRegistry?.list() ?? [], classIdForPath: classIdForGraphPath });
  }, [assetRegistry, registryEpoch]);
}

/**
 * Every Class graph by class id (`collectClassGraphsForPalette`): the header
 * graphs with the open Class documents over them. A Class edit lays the open
 * documents over again without parsing any header. Each change is a fresh
 * record, but it is shared by the caller's renders: copy it before adding to it.
 */
export function useClassGraphs(): Readonly<Record<string, SerializedGraph>> {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const headerGraphs = useClassHeaderGraphs();
  const classDocuments = useOpenDocumentsOfKinds(CLASS_KINDS);
  // The headers an open Code tab's header resolves against; the registry keeps the list while its catalog is unchanged.
  const assets = useMemo(() => {
    void registryEpoch;
    return assetRegistry?.list() ?? [];
  }, [assetRegistry, registryEpoch]);
  return useMemo(
    () => withOpenClassGraphs(headerGraphs, classDocuments, classIdForGraphPath, assets),
    [assets, classDocuments, headerGraphs],
  );
}

/**
 * `useClassGraphs` plus the engine bases' overridable functions as parent graphs (`withEngineClassGraphs`), for the
 * views that resolve parent functions: My Class and the graph editor.
 */
export function useClassGraphsWithEngineBases(): Readonly<Record<string, SerializedGraph>> {
  const graphs = useClassGraphs();
  return useMemo(() => withEngineClassGraphs(graphs), [graphs]);
}

const SCENE_LAYER_KINDS = ["scene-layer"] as const;

/**
 * The SceneLayerScripts' members as class graphs keyed by `SceneLayer:<guid>`,
 * with each layer's name, for the graph editor's Add Node rows and member
 * symbols. The identity holds while no layer's members or name change.
 */
export function useSceneLayerScriptGraphs(): SceneLayerScriptGraphs {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const layerDocuments = useOpenDocumentsOfKinds(SCENE_LAYER_KINDS);
  const [select] = useState(createSceneLayerScriptGraphsSelector);
  return useMemo(() => {
    void registryEpoch;
    return select(assetRegistry?.list() ?? [], layerDocuments);
  }, [assetRegistry, layerDocuments, registryEpoch, select]);
}
