import { buildDataTreeIndex, fnv1a, inheritedDataDefinition, isDataTreeAsset, normalizeDataTreeAsset, type DataEntryPaths, type SerializedGraph } from "@haptic/core";
import { dataDefinitionPinGuid } from "@haptic/scripting-nodes";

type DataGraphMetadata = {
  title: string; operation: string; required: boolean; schema?: false;
  assetPin?: "tree"; assetType?: "DataTree";
  pathPins?: readonly { pinId: string; root: boolean }[];
  definitionPath?: string;
  /** The Definition is a literal on the node's Data Definition pin: no per-Definition rows, title or inference. */
  definitionPin?: true;
};

/** Metadata shared by graph hydration, validation and both default editors. */
export const DATA_GRAPH_NODES = {
  "data.readEntryAsync": { title: "Read Unknown Data Entry (Async)", operation: "Read", required: true, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }], definitionPath: "entryPath", definitionPin: true },
  "data.readEntry": { title: "Read Data Entry", operation: "Read", required: true, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }], definitionPath: "entryPath" },
  "data.readUnknownEntry": { title: "Read Unknown Data Entry", operation: "Read", required: true, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }], definitionPath: "entryPath", definitionPin: true },
  "data.getChildren": { title: "Get Data Children", operation: "Get", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: true }] },
  "data.getDescendants": { title: "Get Data Descendants", operation: "Get", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: true }] },
  "data.getParent": { title: "Get Data Parent", operation: "Get", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }] },
  "editorData.listTrees": { title: "List Data Trees", operation: "List", required: false },
  "editorData.readTree": { title: "Read Editable Data Tree", operation: "Read Editable", required: false, schema: false, assetPin: "tree", assetType: "DataTree" },
  "editorData.readEntry": { title: "Read Editable Data Entry", operation: "Read Editable", required: true, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }], definitionPath: "entryPath" },
  "editorData.getChildren": { title: "Get Editable Data Children", operation: "Get", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: true }] },
  "editorData.getDescendants": { title: "Get Editable Data Descendants", operation: "Get", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: true }] },
  "editorData.getParent": { title: "Get Editable Data Parent", operation: "Get", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }] },
  "editorData.createTree": { title: "Create Data Tree", operation: "Create", required: false },
  "editorData.addEntry": { title: "Add Data Entry", operation: "Add", required: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "parentPath", root: true }] },
  "editorData.updateEntry": { title: "Update Data Entry", operation: "Update", required: true, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }], definitionPath: "entryPath" },
  "editorData.removeEntry": { title: "Remove Data Entry", operation: "Remove", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }] },
  "editorData.moveEntry": { title: "Move Data Entry", operation: "Move", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "entryPath", root: false }, { pinId: "newParentPath", root: true }] },
  "editorData.reorderChildren": { title: "Reorder Data Children", operation: "Reorder", required: false, schema: false, assetPin: "tree", assetType: "DataTree", pathPins: [{ pinId: "parentPath", root: true }] },
} as const satisfies Record<string, DataGraphMetadata>;
export type DataGraphNodeType = keyof typeof DATA_GRAPH_NODES;
export function isDataGraphNode(typeId: string): typeId is DataGraphNodeType {
  return Object.prototype.hasOwnProperty.call(DATA_GRAPH_NODES, typeId);
}
export function dataGraphMetadata(typeId: string): DataGraphMetadata | undefined {
  return isDataGraphNode(typeId) ? DATA_GRAPH_NODES[typeId] : undefined;
}
/** The Definition a data node reads or writes: its pin literal on Unknown reads, else its `definitionGuid`. */
export function dataGraphDefinitionGuid(typeId: string, properties: Record<string, unknown>): string {
  if (dataGraphMetadata(typeId)?.definitionPin) return dataDefinitionPinGuid(properties);
  return typeof properties.definitionGuid === "string" ? properties.definitionGuid.trim() : "";
}

export function dataGraphNodeTitle(typeId: DataGraphNodeType, definitionName?: string): string {
  const node = dataGraphMetadata(typeId)!;
  if (!definitionName || node.schema === false || node.definitionPin) return node.title;
  return node.title.replace("Data Entry", `${definitionName} Data`).replace("Data Tree", `${definitionName} Data Tree`);
}
export type DataGraphTreeEntry = { id: string; path: string; parentPath: string; effectiveDefinitionGuid: string | null };
export type DataGraphAssetEntry = { guid: string; name: string; type: "DataTree"; defaultDefinitionGuid?: string | null; entries: readonly DataGraphTreeEntry[]; invalid?: boolean };

type DataTreeSummary = Pick<DataGraphAssetEntry, "defaultDefinitionGuid" | "entries" | "invalid">;

// A DataTree payload is replaced when its tree is edited or saved, never changed in place, so
// its hierarchy is indexed once per payload object. This runs on every graph keystroke.
const summaries = new WeakMap<object, DataTreeSummary>();

/** What an Add Data Entry under `parentPath` ("" for the tree root) inherits; undefined when the parent is not in the tree. */
export function inheritedDataGraphDefinition(tree: DataGraphAssetEntry | undefined, parentPath: string): string | null | undefined {
  if (!tree) return undefined;
  const byPath = (path: string) => path === "" ? undefined : tree.entries.find((entry) => entry.path === path);
  const parent = byPath(parentPath);
  if (parentPath !== "" && !parent) return undefined;
  return inheritedDataDefinition(parent, (entry) => entry.effectiveDefinitionGuid, (entry) => byPath(entry.parentPath), null) ?? tree.defaultDefinitionGuid;
}

function summarizeDataTree(payload: unknown): DataTreeSummary {
  const key = typeof payload === "object" && payload !== null ? payload : null;
  const cached = key ? summaries.get(key) : undefined;
  if (cached) return cached;
  let summary: DataTreeSummary;
  try {
    const tree = isDataTreeAsset(payload) ? payload : normalizeDataTreeAsset(payload);
    const { index } = buildDataTreeIndex(tree);
    summary = index
      ? { defaultDefinitionGuid: tree.defaultDefinitionGuid, entries: index.orderedEntries.map((entry) => ({
          id: entry.id, path: index.pathById.get(entry.id)!,
          parentPath: entry.parentId ? index.pathById.get(entry.parentId)! : "",
          effectiveDefinitionGuid: index.effectiveDefinitionById.get(entry.id) ?? null,
        })) }
      : { entries: [], invalid: true };
  } catch {
    summary = { entries: [], invalid: true };
  }
  if (key) summaries.set(key, summary);
  return summary;
}

/** One shared hierarchy pass indexes live unsaved trees for graph consumers. */
export function collectDataGraphAssets(
  assets: readonly { path: string; header: { guid: string; name: string; type: string; payload?: unknown } }[],
  documents: readonly { ref: { path: string }; content?: unknown }[] = [],
): DataGraphAssetEntry[] {
  const open = new Map(documents.map((doc) => [doc.ref.path, doc.content]));
  return assets.flatMap((asset): DataGraphAssetEntry[] => {
    const { type, guid, name } = asset.header;
    if (type !== "DataTree") return [];
    return [{ guid, name, type, ...summarizeDataTree(open.get(asset.path) ?? asset.header.payload) }];
  });
}

// Memoized per list, and per tree within it: a summary's entries are kept while its payload is.
const pathsOfTrees = new WeakMap<object, { paths: DataEntryPaths | undefined }>();
const pathsOfEntries = new WeakMap<object, Readonly<Record<string, string>>>();

/** Where the entries of `trees` are now, for Data Tree Entry values (`TypeSchemas.dataEntryPaths`); undefined without a readable tree. */
export function dataEntryPathsOf(trees: readonly DataGraphAssetEntry[] | undefined): DataEntryPaths | undefined {
  if (!trees) return undefined;
  const cached = pathsOfTrees.get(trees);
  if (cached) return cached.paths;
  const readable = trees.filter((tree) => !tree.invalid);
  const paths = readable.length === 0 ? undefined : Object.fromEntries(readable.map((tree) => {
    let byId = pathsOfEntries.get(tree.entries);
    if (!byId) pathsOfEntries.set(tree.entries, byId = Object.fromEntries(tree.entries.map((entry) => [entry.id, entry.path])));
    return [tree.guid, { name: tree.name, paths: byId }];
  }));
  pathsOfTrees.set(trees, { paths });
  return paths;
}

const digests = new WeakMap<object, string>();

/** A short fingerprint of `index`, for cache keys. Each tree's paths are written out once, however many indexes hold them. */
export function dataEntryPathsDigest(index: DataEntryPaths | undefined): string {
  if (!index) return "";
  const text = Object.entries(index).sort(([a], [b]) => (a < b ? -1 : 1)).map(([guid, tree]) => {
    let digest = digests.get(tree.paths);
    if (digest === undefined) {
      const written = JSON.stringify(tree.paths);
      digests.set(tree.paths, digest = `${written.length}:${fnv1a(written)}`);
    }
    return `${guid}\0${tree.name}\0${digest}`;
  }).join("\n");
  return `${text.length}:${fnv1a(text)}`;
}

/** Whether two indexes name the same trees with the same entries. Only a tree whose own entries were read anew is compared entry by entry. */
export function sameDataEntryPaths(a: DataEntryPaths | undefined, b: DataEntryPaths | undefined): boolean {
  if (a === b) return true;
  const guids = a && b ? Object.keys(a) : [];
  return Boolean(a && b) && guids.length === Object.keys(b!).length && guids.every((guid) => {
    const [left, right] = [a![guid]!, Object.hasOwn(b!, guid) ? b![guid] : undefined];
    if (!right || left.name !== right.name) return false;
    if (left.paths === right.paths) return true;
    const ids = Object.keys(left.paths);
    return ids.length === Object.keys(right.paths).length && ids.every((id) => left.paths[id] === right.paths[id]);
  });
}

export function selectedDataGraphEntry(typeId: string, properties: Record<string, unknown>, assets: readonly DataGraphAssetEntry[]) {
  const metadata = dataGraphMetadata(typeId);
  if (!metadata?.definitionPath) return undefined;
  return assets.find((asset) => asset.guid === properties["default:tree"])?.entries
    .find((entry) => entry.path === properties[`default:${metadata.definitionPath}`]);
}

/** Creating a tree from a typed read seeds only its default Definition. */
export function dataGraphAssetCreateOptions(typeId: string, pinId: string, properties: Record<string, unknown>): { defaultDefinitionGuid: string } | undefined {
  const metadata = dataGraphMetadata(typeId);
  if (metadata?.assetPin !== pinId || metadata.schema === false || (typeId === "editorData.addEntry" && properties.definitionMode === "none")) return undefined;
  const guid = dataGraphDefinitionGuid(typeId, properties);
  return guid ? { defaultDefinitionGuid: guid } : undefined;
}

/** Explicit tree or path selection may update the typed read's expected schema. */
export function dataGraphAssetPickPatch(typeId: string, pinId: string, value: string | null, assets: readonly DataGraphAssetEntry[], current: Record<string, unknown> = {}, wired: (pinId: string) => boolean = () => false): Record<string, unknown> {
  const patch: Record<string, unknown> = { [`default:${pinId}`]: value ?? "" };
  const metadata = dataGraphMetadata(typeId);
  if (!metadata?.definitionPath || metadata.definitionPin || (pinId !== metadata.assetPin && pinId !== metadata.definitionPath)) return patch;
  if (wired("tree") || wired(metadata.definitionPath)) return patch;
  const selected = selectedDataGraphEntry(typeId, { ...current, ...patch }, assets);
  if (selected) {
    patch.definitionGuid = selected.effectiveDefinitionGuid ?? "";
    if (current.definitionGuid !== patch.definitionGuid) {
      patch["default:values"] = undefined;
      patch.dataSchema = undefined;
    }
  }
  return patch;
}

/** Inline tree and path edits carry schema changes through the same undoable commit. */
export function applyDataGraphAssetPicks(previous: SerializedGraph, next: SerializedGraph, assets: readonly DataGraphAssetEntry[]): SerializedGraph {
  const previousById = new Map(previous.nodes.map((node) => [node.id, node]));
  let changed = false;
  const nodes = next.nodes.map((node) => {
    const before = previousById.get(node.id);
    if (!before || before.data === node.data) return node;
    const typeId = typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;
    const metadata = dataGraphMetadata(typeId);
    if (!metadata?.assetPin || !metadata.definitionPath || metadata.definitionPin) return node;
    if (next.edges.some((edge) => edge.target === node.id && [metadata.assetPin, metadata.definitionPath].includes(edge.targetHandle ?? ""))) return node;
    const pinId = [metadata.definitionPath, metadata.assetPin].find((pin) => before.data[`default:${pin}`] !== node.data[`default:${pin}`]);
    if (!pinId || typeof node.data[`default:${pinId}`] !== "string") return node;
    const patch = dataGraphAssetPickPatch(typeId, pinId, node.data[`default:${pinId}`] as string, assets, node.data);
    if (!Object.hasOwn(patch, "definitionGuid")) return node;
    changed = true;
    return { ...node, data: { ...node.data, ...patch } };
  });
  return changed ? { ...next, nodes } : next;
}

/** Persist hydrated schema metadata with authored defaults, including functions. */
export function patchDataGraphNode(
  graph: SerializedGraph,
  selected: SerializedGraph["nodes"][number],
  patch: Record<string, unknown>,
  functionId?: string | null,
): SerializedGraph {
  const nextPatch = { ...patch };
  const value = patch["default:values"];
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const authored = selected.data["default:values"];
    nextPatch["default:values"] = {
      ...(authored && typeof authored === "object" && !Array.isArray(authored) ? authored : {}),
      ...value,
    };
  }
  return patchInspectedGraphNode(graph, selected.id, {
    definitionGuid: selected.data.definitionGuid, dataSchema: selected.data.dataSchema, ...nextPatch,
  }, functionId);
}

/**
 * Merge `patch` into node `nodeId` of the graph the Inspector shows (a key set
 * to undefined is removed): function
 * `functionId` when it has a graph, otherwise the Event Graph. Node ids are
 * unique per graph, not per Class, so a function node must not be looked up
 * in the Event Graph.
 */
export function patchInspectedGraphNode(
  graph: SerializedGraph,
  nodeId: string,
  patch: Record<string, unknown>,
  functionId?: string | null,
): SerializedGraph {
  const patchNodes = (nodes: SerializedGraph["nodes"]) => nodes.map((node) => {
    if (node.id !== nodeId) return node;
    const data = { ...node.data, ...patch };
    for (const [key, value] of Object.entries(patch)) if (value === undefined) delete data[key];
    return { ...node, data };
  });
  const slice = functionId ? graph.functionGraphs?.[functionId] : undefined;
  if (slice && functionId) {
    return { ...graph, functionGraphs: { ...graph.functionGraphs, [functionId]: { ...slice, nodes: patchNodes(slice.nodes) } } };
  }
  return { ...graph, nodes: patchNodes(graph.nodes) };
}
