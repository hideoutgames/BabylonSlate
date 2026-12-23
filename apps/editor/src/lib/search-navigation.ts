import type { SearchEntry, SearchEntryKind, SearchOpenTarget, SearchScriptOwner } from "@haptic/assets";
import {
  documentKindForAssetType,
  type AssetDocumentKind,
} from "@haptic/core";
import {
  engineParentOf,
  resolveActorTypeVisual,
  resolveTypeVisual,
  walkAncestry,
  type TypeVisual,
} from "@haptic/editor-kit";

const SEARCH_RESULT_GROUPS: Array<{ kind: SearchEntryKind; label: string }> = [
  { kind: "asset", label: "Assets" },
  { kind: "actor", label: "Actors" },
  { kind: "component", label: "Components" },
  { kind: "function", label: "Functions" },
  { kind: "variable", label: "Variables" },
  { kind: "dispatcher", label: "Event Dispatchers" },
  { kind: "graph-node", label: "Graph Nodes" },
  { kind: "class", label: "Classes" },
];

/** The document kind that edits a script: a Class's own tab, or the Scene or Scene Layer that holds it. */
const SCRIPT_DOCUMENT_KIND = { Class: "graph", Scene: "scene", SceneLayer: "scene-layer" } as const satisfies Record<SearchScriptOwner, AssetDocumentKind>;

export type SearchDocumentOpen =
  | { kind: AssetDocumentKind; path: string }
  | { kind: "content-browser"; path: string };

export function documentOpenForTarget(target: SearchOpenTarget): SearchDocumentOpen {
  switch (target.kind) {
    case "asset": {
      const kind = documentKindForAssetType(target.assetType);
      if (kind) return { kind, path: target.path };
      return { kind: "content-browser", path: target.path };
    }
    case "scene-actor":
    case "scene-component":
      return { kind: SCRIPT_DOCUMENT_KIND[target.sceneType], path: target.scenePath };
    case "graph-node":
    case "member":
      return { kind: SCRIPT_DOCUMENT_KIND[target.graphType], path: target.graphPath };
    case "class":
      if (target.path) {
        return { kind: "graph", path: target.path };
      }
      return { kind: "content-browser", path: "" };
  }
}

export function revealAssetFromTarget(
  target: SearchOpenTarget,
): { guid: string; path: string } | null {
  if (target.kind === "asset") {
    if (documentKindForAssetType(target.assetType)) return null;
    return { guid: target.guid, path: target.path };
  }
  if (target.kind === "class" && target.guid && target.path) {
    return { guid: target.guid, path: target.path };
  }
  return null;
}

export function groupSearchEntries(
  entries: SearchEntry[],
): Array<{ kind: SearchEntryKind; label: string; entries: SearchEntry[] }> {
  return SEARCH_RESULT_GROUPS.map((group) => ({
    ...group,
    entries: entries.filter((entry) => entry.kind === group.kind),
  })).filter((group) => group.entries.length > 0);
}

export function graphFocusNodeId(target: SearchOpenTarget): string | null {
  return (target.kind === "graph-node" || target.kind === "member" ? target.nodeId : undefined) ?? null;
}

/** The member the opened script selects, when the target names no node to focus instead. */
export function scriptFocusMemberId(target: SearchOpenTarget): string | null {
  return target.kind === "member" && !target.nodeId ? target.memberId : null;
}

/** Whether the target lies in a Scene's or Scene Layer's script, which shows in Script mode. */
export function opensScriptMode(target: SearchOpenTarget): boolean {
  return (target.kind === "graph-node" || target.kind === "member") && target.graphType !== "Class";
}

export function sceneFocusActorId(target: SearchOpenTarget): string | null {
  if (target.kind === "scene-actor" || target.kind === "scene-component") {
    return target.actorId;
  }
  return null;
}

export function visualForSearchEntry(entry: SearchEntry): TypeVisual {
  const { target } = entry;
  if (target.kind === "asset") {
    return resolveTypeVisual({ assetType: target.assetType });
  }
  if (target.kind === "class") {
    const parent = entry.description?.startsWith("extends ")
      ? entry.description.slice("extends ".length)
      : null;
    return resolveTypeVisual({
      assetType: "Class",
      classId: target.classId,
      parentClass: parent,
      ancestry: parent
        ? walkAncestry(parent, (id) => engineParentOf(id) ?? null)
        : undefined,
    });
  }
  if (entry.kind === "actor") {
    const classId = entry.description?.split(", ")[0];
    return resolveActorTypeVisual({ classId });
  }
  if (entry.kind === "component") {
    return resolveTypeVisual({ classId: entry.label });
  }
  if (target.kind === "graph-node" || target.kind === "member") {
    return resolveTypeVisual({ assetType: "Graph" });
  }
  return resolveTypeVisual({});
}
