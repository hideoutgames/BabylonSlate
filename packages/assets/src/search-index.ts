import { assetTypeLabel, classIdForAssetPath, formatMemberName, isClassAssetType, type ProjectStorage, holdsSearchWords, searchWords } from "@haptic/core";
import { readStoredAssetDocument, type AssetDocument } from "./asset-document";
import type { BlobStore } from "./blob-store";
import { isExtensionGeneratedRootId } from "./content-root";
import type { AssetRegistry, IndexedAsset } from "./registry";

export const DEFAULT_SEARCH_LIMIT = 80;
const MAX_INDEXED_STRING = 200;
/** Document reads a rebuild keeps in flight ahead of the asset it is indexing. */
const REBUILD_READ_CONCURRENCY = 4;
const SKIP_PAYLOAD_KEYS = new Set(["body", "code", "source", "__pins"]);
/** The node a function's graph starts at. */
const FUNCTION_INPUT_NODE_TYPE = "flow.function.input";
const DOCUMENT_TYPES = new Set(["Scene", "SceneLayer", "Class", "ScriptInterface"]);

export type SearchEntryKind =
  | "asset"
  | "actor"
  | "component"
  | "function"
  | "graph-node"
  | "class"
  | "variable";

/** The asset types that hold a script: a Class, or a Scene's or Scene Layer's own (its `script`). */
export type SearchScriptHost = "Class" | "Scene" | "SceneLayer";

export type SearchOpenTarget =
  | { kind: "asset"; path: string; guid: string; assetType: string }
  /** `sceneType`: the asset type of the document holding the actor, which decides the tab it opens in. */
  | { kind: "scene-actor"; scenePath: string; sceneType: "Scene" | "SceneLayer"; actorId: string }
  | {
      kind: "scene-component";
      scenePath: string;
      sceneType: "Scene" | "SceneLayer";
      actorId: string;
      componentId: string;
      componentClass: string;
    }
  /** A component of a Class's own (its Prefab). */
  | { kind: "class-component"; graphPath: string; componentId: string; componentClass: string }
  /** A method a Code class declares, by its source name. */
  | { kind: "code-method"; path: string; method: string }
  | { kind: "graph-node"; graphPath: string; host: SearchScriptHost; nodeId: string }
  /**
   * A function, variable or Event Dispatcher a script declares. `nodeId`: the Input node of the function, or of the one
   * a local variable belongs to, which that graph opens at.
   */
  | { kind: "script-member"; graphPath: string; host: SearchScriptHost; memberId: string; nodeId?: string }
  | { kind: "class"; classId: string; path?: string; guid?: string };

export interface SearchEntry {
  id: string;
  kind: SearchEntryKind;
  label: string;
  description?: string;
  /** The Class the row names, with its id, where that is another text than its name. */
  tooltip?: string;
  /** The Class of an actor's row, or the parent of a Class's. */
  ofClass?: string;
  keywords: string[];
  target: SearchOpenTarget;
  sourceGuid?: string;
  sourcePath?: string;
}

export interface ProjectSearchIndexOptions {
  blobs?: BlobStore;
  catalogClassIds?: readonly string[];
  /** A graph node's title as its canvas shows it, from its type and stored data; its type id without this. */
  nodeTitle?: (typeId: string, data: Record<string, unknown>) => string;
  /** A node type's own title, such as `Get Variable`, which also finds the nodes whose canvas title names something else. */
  nodeTypeTitle?: (typeId: string) => string;
  /** A component class's name, such as `2D Text`; its id without this. */
  componentLabel?: (classId: string) => string;
  /** A class's name as the editor shows it (`Save Game Component`), an engine class's included; its id without this. */
  classLabel?: (classId: string) => string;
  /** The title an enabled extension declares for its asset type, so a row names it as the editor does. */
  extensionAssetTypeTitle?: (type: string) => string | undefined;
  limit?: number;
}

export interface ProjectSearchOpenDocument {
  path: string;
  payload: Record<string, unknown>;
}

export interface ProjectSearchRebuildOptions {
  signal?: AbortSignal;
  openDocuments?: readonly ProjectSearchOpenDocument[];
  /** A script with the members its nodes name as they are called now, whatever its document stored; the document's own without this. */
  currentScript?: (asset: IndexedAsset, script: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * Project-wide text index layered on the header-only asset registry.
 * Reads only the header and document chunk of Scene, Scene Layer, Class and
 * Script Interface files, and a Code asset's header alone, which lists its
 * methods; never loads binary payloads.
 */
export class ProjectSearchIndex {
  private readonly storage: ProjectStorage;
  private readonly blobs: BlobStore | undefined;
  private readonly catalogClassIds: readonly string[];
  private readonly nodeTitle: (typeId: string, data: Record<string, unknown>) => string;
  private readonly nodeTypeTitle: (typeId: string) => string;
  private readonly componentLabel: (classId: string) => string;
  private readonly classLabel: (classId: string) => string;
  private readonly extensionAssetTypeTitle: ((type: string) => string | undefined) | undefined;
  private readonly limit: number;
  private records: SearchRecord[] = [];
  /** The project's Classes by their ids, each under its asset's name; the first file of a shared id wins. */
  private classNames: ReadonlyMap<string, string> = new Map();
  private rebuildRevision = 0;
  private currentScript: ProjectSearchRebuildOptions["currentScript"];

  constructor(storage: ProjectStorage, options: ProjectSearchIndexOptions = {}) {
    this.storage = storage;
    this.blobs = options.blobs;
    this.catalogClassIds = options.catalogClassIds ?? [];
    this.nodeTitle = options.nodeTitle ?? ((typeId) => typeId);
    this.nodeTypeTitle = options.nodeTypeTitle ?? (() => "");
    this.componentLabel = options.componentLabel ?? ((classId) => classId);
    this.classLabel = options.classLabel ?? ((classId) => classId);
    this.extensionAssetTypeTitle = options.extensionAssetTypeTitle;
    this.limit = options.limit ?? DEFAULT_SEARCH_LIMIT;
  }

  get size(): number {
    return this.records.length;
  }

  clear(): void {
    this.rebuildRevision += 1;
    this.records = [];
  }

  async rebuild(
    registry: AssetRegistry,
    options: ProjectSearchRebuildOptions = {},
  ): Promise<void> {
    throwIfAborted(options.signal);
    const revision = ++this.rebuildRevision;
    const snapshot = new ProjectSearchIndex(this.storage, {
      blobs: this.blobs,
      catalogClassIds: this.catalogClassIds,
      nodeTitle: this.nodeTitle,
      nodeTypeTitle: this.nodeTypeTitle,
      componentLabel: this.componentLabel,
      classLabel: this.classLabel,
      extensionAssetTypeTitle: this.extensionAssetTypeTitle,
      limit: this.limit,
    });
    snapshot.currentScript = options.currentScript;
    const checkCurrent = () => {
      throwIfAborted(options.signal);
      if (revision !== this.rebuildRevision) {
        throw new DOMException("Search rebuild superseded", "AbortError");
      }
    };
    const overlays = new Map(
      (options.openDocuments ?? []).map((document) => [
        document.path,
        document.payload,
      ]),
    );
    await yieldSearchSlice();
    checkCurrent();
    let sliceStarted = performance.now();
    const assets = registry.list();
    const classNames = new Map<string, string>();
    for (const asset of assets) {
      const classId = isClassAssetType(asset.header.type) ? classIdForAssetPath(asset.path) : "";
      if (classId && !classNames.has(classId)) classNames.set(classId, asset.header.name);
    }
    snapshot.classNames = classNames;
    // Reads run ahead of the asset being indexed, but entries are still added
    // one asset at a time in registry order.
    const reads = new Map<IndexedAsset, Promise<AssetDocument>>();
    let readFrom = 0;
    const startReads = (current: number) => {
      readFrom = Math.max(readFrom, current);
      while (reads.size < REBUILD_READ_CONCURRENCY && readFrom < assets.length) {
        const upcoming = assets[readFrom++]!;
        if (overlays.get(upcoming.path) || !readsDocument(upcoming)) continue;
        const read = snapshot.readDocument(upcoming, registry);
        // A read abandoned by an abort or supersede is never awaited.
        read.catch(() => {});
        reads.set(upcoming, read);
      }
    };
    for (let index = 0; index < assets.length; index++) {
      const asset = assets[index]!;
      checkCurrent();
      startReads(index);
      const overlay = overlays.get(asset.path);
      if (overlay) {
        snapshot.addHeaderEntries(asset);
        snapshot.addDocumentEntries(asset, overlay);
      } else {
        const read = reads.get(asset);
        reads.delete(asset);
        await snapshot.indexAsset(asset, registry, read);
      }
      checkCurrent();
      if (performance.now() - sliceStarted >= 8) {
        await yieldSearchSlice();
        checkCurrent();
        sliceStarted = performance.now();
      }
    }
    snapshot.addCatalogClasses();
    checkCurrent();
    this.records = snapshot.records;
  }

  /**
   * Case-insensitive substring query. Hits rank by match tier (exact label or class id,
   * label prefix, label, description, keyword), then label collation, then
   * index order; the first `limit` are selected without sorting every hit.
   */
  query(needle: string, limit = this.limit): SearchEntry[] {
    const normalized = needle.trim().toLowerCase();
    if (!normalized) return [];

    const words = searchWords(normalized);
    const tiers: SearchEntry[][] = Array.from({ length: MATCH_TIERS }, () => []);
    for (const record of this.records) {
      const tier = matchTier(record, normalized, words);
      if (tier !== null) tiers[tier]!.push(record.entry);
    }
    const count = limit > 0 ? Math.floor(limit) : 0;
    const hits: SearchEntry[] = [];
    for (const tier of tiers) {
      const room = count - hits.length;
      if (room <= 0) break;
      for (const entry of firstByLabel(tier, room)) hits.push(entry);
    }
    return hits;
  }

  private className(classId: string): string {
    return this.classNames.get(classId) ?? this.classLabel(classId);
  }

  /** `matched`: the part of the description a query finds, where some of it only says where the row is. */
  private add(entry: SearchEntry, matched = entry.description): void {
    this.records.push(searchRecord(entry, matched));
  }

  private async indexAsset(
    asset: IndexedAsset,
    registry?: AssetRegistry,
    read?: Promise<AssetDocument>,
  ): Promise<void> {
    this.addHeaderEntries(asset);
    if (asset.header.type === "Code") this.addCodeEntries(asset, {});
    if (!readsDocument(asset)) return;
    try {
      const document = await (read ?? this.readDocument(asset, registry));
      this.addDocumentEntries(asset, document.payload);
    } catch {
      // Header-only fallback when the document chunk is missing or corrupt.
    }
  }

  private async readDocument(
    asset: IndexedAsset,
    registry?: AssetRegistry,
  ): Promise<AssetDocument> {
    const storage = registry?.storageFor(asset.rootId) ?? this.storage;
    const blobs = registry?.blobsFor(asset.rootId) ?? this.blobs;
    return readStoredAssetDocument(storage, asset.path, { blobs, sizeHint: asset.locator?.totalSize });
  }

  private addHeaderEntries(asset: IndexedAsset): void {
    const { header, path } = asset;
    const typeLabel = assetTypeLabel(header.type, this.extensionAssetTypeTitle?.(header.type));
    this.add({
      id: `asset:${header.guid}`,
      kind: "asset",
      label: header.name,
      description: `${typeLabel}, ${path}`,
      keywords: [
        header.type,
        path,
        header.guid,
        header.parentClass ?? "",
      ],
      target: {
        kind: "asset",
        path,
        guid: header.guid,
        assetType: header.type,
      },
      sourceGuid: header.guid,
      sourcePath: path,
    });

    if (header.type !== "Class") return;
    const classId = classIdForAssetPath(path);
    this.add({
      // By guid: two folders may hold Classes of one name.
      id: `class:${header.guid}`,
      kind: "class",
      label: header.name,
      description: header.parentClass
        ? `extends ${this.className(header.parentClass)}`
        : "Class",
      ...(header.name === classId ? {} : { tooltip: `${header.name} (${classId})` }),
      ...(header.parentClass ? { ofClass: header.parentClass } : {}),
      keywords: [header.parentClass ?? "", path, header.guid],
      target: {
        kind: "class",
        classId,
        path,
        guid: header.guid,
      },
      sourceGuid: header.guid,
      sourcePath: path,
    });
  }

  private addDocumentEntries(
    asset: IndexedAsset,
    payload: Record<string, unknown>,
  ): void {
    if (asset.header.type === "Scene" || asset.header.type === "SceneLayer") {
      this.addSceneEntries(asset, asset.header.type, payload);
      if (isRecord(payload.script)) this.addScriptEntries(asset, asset.header.type, payload.script);
      return;
    }
    if (asset.header.type === "Class") {
      this.addClassComponentEntries(asset, payload);
      this.addScriptEntries(asset, "Class", payload);
    } else if (asset.header.type === "Code") this.addCodeEntries(asset, payload);
    else if (asset.header.type === "ScriptInterface") this.addInterfaceEntries(asset, payload);
  }

  /** A Class's own components; the ones it inherits are its parent's. */
  private addClassComponentEntries(asset: IndexedAsset, payload: Record<string, unknown>): void {
    const { header: { guid }, path } = asset;
    for (const component of records(payload.components)) {
      const componentId = stringField(component.id);
      if (!componentId) continue;
      const { componentClass, typeLabel, label, keywords } = this.componentText(component);
      this.add({
        id: `component:${guid}:${componentId}`,
        kind: "component",
        label,
        description: label === typeLabel ? path : `${typeLabel}, ${path}`,
        keywords,
        target: { kind: "class-component", graphPath: path, componentId, componentClass },
        sourceGuid: guid,
        sourcePath: path,
      });
    }
  }

  /**
   * The methods a Code class adds, as its saved header lists them; an open Code document's unsaved ones when its
   * overlay brings them (`codeMethods`). A graph's name for one (`Heal Player`) finds it too.
   */
  private addCodeEntries(asset: IndexedAsset, payload: Record<string, unknown>): void {
    const { header: { guid }, path } = asset;
    for (const { name } of records(payload.codeMethods ?? asset.header.payload?.codeMethods)) {
      const method = stringField(name);
      if (!method) continue;
      this.add({
        id: `function:${guid}:${method}`,
        kind: "function",
        label: method,
        description: `Method, ${path}`,
        keywords: [formatMemberName(method)],
        target: { kind: "code-method", path, method },
        sourceGuid: guid,
        sourcePath: path,
      }, path);
    }
  }

  /** What a component is listed by: its own name, else its type's, and the words that find it. */
  private componentText(component: Record<string, unknown>) {
    const id = stringField(component.id);
    const componentClass = stringField(component.classId);
    const typeLabel = componentClass ? this.componentLabel(componentClass) : id;
    return {
      componentClass,
      typeLabel,
      label: stringField(component.name).trim() || typeLabel,
      keywords: [id, componentClass, ...collectStringLeaves(component.properties)],
    };
  }

  /** A Script Interface's functions, which open the interface. */
  private addInterfaceEntries(asset: IndexedAsset, payload: Record<string, unknown>): void {
    for (const method of records(payload.methods)) {
      const name = stringField(method.name);
      if (!name) continue;
      this.add({
        id: `function:${asset.header.guid}:${stringField(method.id) || name}`,
        kind: "function",
        label: name,
        description: `${asset.header.name}, ${asset.path}`,
        keywords: [],
        target: { kind: "asset", path: asset.path, guid: asset.header.guid, assetType: asset.header.type },
        sourceGuid: asset.header.guid,
        sourcePath: asset.path,
      });
    }
  }

  private addSceneEntries(
    asset: IndexedAsset,
    sceneType: "Scene" | "SceneLayer",
    payload: Record<string, unknown>,
  ): void {
    const actors = Array.isArray(payload.actors) ? payload.actors : [];
    for (const raw of actors) {
      if (!raw || typeof raw !== "object") continue;
      const actor = raw as Record<string, unknown>;
      const actorId = stringField(actor.id);
      if (!actorId) continue;
      const name = stringField(actor.name) || actorId;
      const classId = stringField(actor.classId) || "Actor";
      const className = this.className(classId);
      this.add({
        id: `actor:${asset.header.guid}:${actorId}`,
        kind: "actor",
        label: name,
        description: `${className}, ${asset.path}`,
        ...(className === classId ? {} : { tooltip: `${className} (${classId})` }),
        ofClass: classId,
        keywords: [actorId, classId, asset.path, asset.header.name],
        target: {
          kind: "scene-actor",
          scenePath: asset.path,
          sceneType,
          actorId,
        },
        sourceGuid: asset.header.guid,
        sourcePath: asset.path,
      });

      const components = Array.isArray(actor.components) ? actor.components : [];
      for (const rawComponent of components) {
        if (!rawComponent || typeof rawComponent !== "object") continue;
        const component = rawComponent as Record<string, unknown>;
        const componentId = stringField(component.id);
        if (!componentId) continue;
        const { componentClass, typeLabel, label, keywords } = this.componentText(component);
        this.add({
          id: `component:${asset.header.guid}:${actorId}:${componentId}`,
          kind: "component",
          label,
          description: `${label === typeLabel ? name : `${typeLabel} on ${name}`}, ${asset.path}`,
          keywords: [actorId, name, ...keywords],
          target: {
            kind: "scene-component",
            scenePath: asset.path,
            sceneType,
            actorId,
            componentId,
            componentClass,
          },
          sourceGuid: asset.header.guid,
          sourcePath: asset.path,
        });
      }
    }
  }

  /**
   * A script's members, the nodes of its Event Graph and those of every function graph (`functionGraphs`), each
   * naming the graph it is in; the editor opens a node's own tab.
   */
  private addScriptEntries(asset: IndexedAsset, host: SearchScriptHost, stored: Record<string, unknown>): void {
    const { header: { guid }, path } = asset;
    const script = this.currentScript?.(asset, stored) ?? stored;
    const functionGraphs = isRecord(script.functionGraphs) ? script.functionGraphs : {};
    const nodesOf = (graph: unknown) => (isRecord(graph) ? records(graph.nodes) : []);
    const names = new Map<string, string>();
    for (const member of records(script.members)) names.set(stringField(member.id), stringField(member.name));

    for (const member of records(script.members)) {
      const memberId = stringField(member.id);
      const name = stringField(member.name);
      if (!memberId || !name) continue;
      const kind = stringField(member.kind);
      if (kind !== "function" && kind !== "variable" && kind !== "dispatcher") continue;
      const ownerId = stringField(member.functionId);
      const owner = names.get(ownerId);
      const what = kind === "function" ? "Function" : kind === "dispatcher" ? "Event Dispatcher" : owner ? `Variable of ${owner}` : "Variable";
      const graph = functionGraphs[kind === "function" ? memberId : ownerId];
      const nodeId = stringField(nodesOf(graph).find((node) => nodeTypeId(node) === FUNCTION_INPUT_NODE_TYPE)?.id);
      this.add({
        id: `${kind}:${guid}:${memberId}`,
        kind: kind === "function" ? "function" : "variable",
        label: name,
        description: `${what}, ${path}`,
        keywords: [memberId],
        target: { kind: "script-member", graphPath: path, host, memberId, ...(nodeId ? { nodeId } : {}) },
        sourceGuid: guid,
        sourcePath: path,
      }, path);
    }

    this.addNodeEntries(asset, host, "Event Graph", nodesOf(script));
    for (const [functionId, graph] of Object.entries(functionGraphs)) {
      this.addNodeEntries(asset, host, names.get(functionId) || "Function", nodesOf(graph));
    }
  }

  private addNodeEntries(asset: IndexedAsset, host: SearchScriptHost, graphName: string, nodes: Record<string, unknown>[]): void {
    for (const node of nodes) {
      const nodeId = stringField(node.id);
      if (!nodeId) continue;
      const typeId = nodeTypeId(node);
      const data = isRecord(node.data) ? node.data : {};
      // A Reroute knot (the editor's `__reroute` marker, saved with the node) has nothing to find.
      if (data.__reroute === true) continue;
      this.add({
        id: `graph-node:${asset.header.guid}:${nodeId}`,
        kind: "graph-node",
        label: this.nodeTitle(typeId, data) || nodeId,
        description: `${graphName}, ${asset.path}`,
        keywords: [nodeId, typeId, this.nodeTypeTitle(typeId), ...collectStringLeaves(data)],
        target: { kind: "graph-node", graphPath: asset.path, host, nodeId },
        sourceGuid: asset.header.guid,
        sourcePath: asset.path,
        // A function's name finds the function and its Calls, not every node in it.
      }, asset.path);
    }
  }

  private addCatalogClasses(): void {
    const existing = new Set(
      this.records
        .filter(({ entry }) => entry.kind === "class")
        .map(({ entry }) =>
          entry.target.kind === "class" ? entry.target.classId : "",
        ),
    );
    for (const classId of this.catalogClassIds) {
      if (!classId || existing.has(classId)) continue;
      this.add({
        id: `class:${classId}`,
        kind: "class",
        label: this.classLabel(classId),
        description: "Engine class",
        // The name its component goes by (`2D Text`), for the ones that are components.
        keywords: ["engine", this.componentLabel(classId)],
        target: { kind: "class", classId },
      });
      existing.add(classId);
    }
  }
}

/**
 * Header-only assets (placeholders, unresolved, non-document types) have no chunk to read, and an extension's generated
 * Classes no graph to open.
 */
function readsDocument(asset: IndexedAsset): boolean {
  if (asset.placeholder || asset.header.type === "Unresolved" || isExtensionGeneratedRootId(asset.rootId)) return false;
  return DOCUMENT_TYPES.has(asset.header.type);
}

function yieldSearchSlice(): Promise<void> {
  // Yield a task, not one display frame per asset; also works in hidden windows.
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  const error = new Error("Aborted");
  error.name = "AbortError";
  throw error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** A node's catalog type: an open graph's nodes keep it beside the canvas type they draw as. */
function nodeTypeId(node: Record<string, unknown>): string {
  return (isRecord(node.data) ? stringField(node.data.__nodeType) : "") || stringField(node.type);
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function collectStringLeaves(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed && trimmed.length <= MAX_INDEXED_STRING) out.push(trimmed);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStringLeaves(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      if (SKIP_PAYLOAD_KEYS.has(key) || key.startsWith("__")) continue;
      collectStringLeaves(nested, out);
    }
  }
  return out;
}

/** An entry with the lowercased text a query matches, built once when indexed. */
interface SearchRecord {
  entry: SearchEntry;
  /** What the row goes by: its label, and a class's id, which code writes and a search may be typed as. */
  names: string[];
  description: string;
  keywords: string[];
}

function searchRecord(entry: SearchEntry, description = ""): SearchRecord {
  return {
    entry,
    names: [...new Set([entry.label, ...(entry.target.kind === "class" ? [entry.target.classId] : [])].map((name) => name.toLowerCase()))],
    description: description.toLowerCase(),
    keywords: entry.keywords.map((keyword) => keyword.toLowerCase()),
  };
}

const MATCH_TIERS = 6;

/** `needle` typed as one text ranks first; several words that the label holds apart or in another order come last. */
function matchTier(record: SearchRecord, needle: string, words: readonly string[]): number | null {
  if (record.names.includes(needle)) return 0;
  if (record.names.some((name) => name.startsWith(needle))) return 1;
  if (record.names.some((name) => name.includes(needle))) return 2;
  if (record.description.includes(needle)) return 3;
  if (record.keywords.some((keyword) => keyword.includes(needle))) return 4;
  if (words.length > 1 && holdsSearchWords(record.names[0]!, words)) return 5;
  return null;
}

/** Same order as `label.localeCompare(other)`. */
const LABEL_COLLATOR = new Intl.Collator();

function compareLabels(left: SearchEntry, right: SearchEntry): number {
  return LABEL_COLLATOR.compare(left.label, right.label);
}

/**
 * The first `count` entries of `entries` stably sorted by label: equal labels
 * keep their index order. A tier that fits is sorted; a larger one keeps a
 * bounded sorted buffer instead of sorting every hit.
 */
function firstByLabel(entries: SearchEntry[], count: number): SearchEntry[] {
  if (entries.length <= count) return entries.sort(compareLabels);
  const top: SearchEntry[] = [];
  for (const entry of entries) {
    if (top.length === count && compareLabels(entry, top[count - 1]!) >= 0) {
      continue;
    }
    // Insert after equal labels so earlier entries stay first.
    let low = 0;
    let high = top.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (compareLabels(entry, top[middle]!) < 0) high = middle;
      else low = middle + 1;
    }
    top.splice(low, 0, entry);
    if (top.length > count) top.pop();
  }
  return top;
}
