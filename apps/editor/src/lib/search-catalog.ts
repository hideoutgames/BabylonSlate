import type { IndexedAsset } from "@haptic/assets";
import { titleForBtClassId } from "@haptic/behaviour-tree";
import { displayNodeTitle, isBuiltinBehaviourTreeClassId, type SerializedGraph } from "@haptic/core";
import {
  ENGINE_BASE_CLASSES,
  ENGINE_BT_BUILTIN_CLASSES,
  ENGINE_COMPONENT_CLASS_IDS,
  sceneAssetClassId,
  sceneLayerAssetClassId,
} from "@haptic/object-model";
import { variableAccessTitle } from "@haptic/scripting";
import { isGlobalEventNodeType } from "@haptic/scripting-nodes";
import { defaultNodeRegistry } from "../services/graph-hydration";
import { applyGlobalEventPins, hydratedNodeTitle } from "../services/graph-node-refresh";
import { stampMemberReferences } from "../services/member-reference-stamp";
import { classIdForGraphPath } from "../services/script-compiler";
import type { OpenDocument } from "../services/document-service";
import { classIdFromClassAsset, classParentLookup } from "./class-asset-lookup";
import { engineClassDisplayName } from "./code-members";
import { collectGlobalEventCatalog } from "./global-event-catalog";
import { collectClassGraphsForPalette, collectScriptInterfacesForPalette } from "./logic-graph-document";

/** Engine class ids indexed as catalog hits: base classes, built-in BT nodes, SceneLayer and every engine component. */
export const SEARCH_CATALOG_CLASS_IDS: readonly string[] = [
  ...ENGINE_BASE_CLASSES,
  ...ENGINE_BT_BUILTIN_CLASSES.map((entry) => entry.id),
  "SceneLayer",
  ...ENGINE_COMPONENT_CLASS_IDS,
];

const CATALOG_CLASSES = new Set(SEARCH_CATALOG_CLASS_IDS);

/**
 * A class as search names it: an engine class as the class pickers do (`Save Game Component`), a built-in Behaviour
 * Tree node as its palette does (`Play Sound`), a project Class by its id.
 */
export function searchClassLabel(classId: string): string {
  if (isBuiltinBehaviourTreeClassId(classId)) return titleForBtClassId(classId);
  return CATALOG_CLASSES.has(classId) ? engineClassDisplayName(classId) : classId;
}

/** A stored graph node's title as its canvas shows it: a Call its function's name, a Get its variable's. */
export function searchNodeTitle(typeId: string, data: Record<string, unknown>): string {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  const variable = text(data.variableName);
  const title = (variable && variableAccessTitle(typeId, variable)) ??
    hydratedNodeTitle(typeId, data, text(data.title), defaultNodeRegistry().get(typeId)?.title ?? "");
  return displayNodeTitle(typeId, title, text(data.eventQualifier));
}

/**
 * Names the members and Global Events a script's stored nodes refer to as they are called now, as its canvas does: a
 * rename leaves the documents that use it as they are. For `ProjectSearchIndex.rebuild`.
 */
export function currentSearchScript(assets: readonly IndexedAsset[], openDocuments: readonly OpenDocument[]) {
  const context = {
    otherClassGraphs: collectClassGraphsForPalette({ assets, openDocuments, classIdForPath: classIdForGraphPath }),
    parentOf: classParentLookup(assets),
    scriptInterfaces: collectScriptInterfacesForPalette({ assets, openDocuments }),
  };
  const globalEvents = collectGlobalEventCatalog(assets, openDocuments);
  const withEventNames = (nodes: SerializedGraph["nodes"]) => nodes.map((node) => {
    if (!isGlobalEventNodeType(node.type)) return node;
    const data = { ...node.data };
    applyGlobalEventPins(data, { globalEvents });
    return { ...node, data };
  });
  return (asset: IndexedAsset, script: Record<string, unknown>): Record<string, unknown> => {
    if (!Array.isArray(script.nodes)) return script;
    const { type, guid } = asset.header;
    const classId = type === "Scene" ? sceneAssetClassId(guid) : type === "SceneLayer" ? sceneLayerAssetClassId(guid) : classIdFromClassAsset(asset);
    const graph = stampMemberReferences(script as unknown as SerializedGraph, { ...context, classId });
    return {
      ...graph,
      nodes: withEventNames(graph.nodes),
      functionGraphs: Object.fromEntries(Object.entries(graph.functionGraphs ?? {}).map(([id, slice]) => [id, { ...slice, nodes: withEventNames(slice.nodes) }])),
    };
  };
}
