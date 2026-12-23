import { assetTypeLabel, displayNodeTitle, type ProjectStorage } from "@haptic/core";
import { readStoredAssetDocument, type AssetDocument } from "./asset-document";
import type { BlobStore } from "./blob-store";
import { isExtensionGeneratedRootId } from "./content-root";
import type { AssetRegistry, IndexedAsset } from "./registry";

export const DEFAULT_SEARCH_LIMIT = 80;
const MAX_INDEXED_STRING = 200;
/** Document reads a rebuild keeps in flight ahead of the asset it is indexing. */
const REBUILD_READ_CONCURRENCY = 4;
const SKIP_PAYLOAD_KEYS = new Set(["body", "code", "source", "__pins"]);
const DOCUMENT_TYPES = new Set(["Scene", "SceneLayer", "Class"]);
/** The node each function graph starts from; a function is found there. */
const FUNCTION_INPUT_NODE_TYPE = "flow.function.input";
/** Members listed by their own name. A custom event is its node in the Event Graph, listed as one. */
const MEMBER_ENTRY_KINDS = ["function", "variable", "dispatcher"] as const;

export type SearchEntryKind =
  | "asset"
  | "actor"
  | "component"
  | "graph-node"
  | "function"
  | "variable"
  | "dispatcher"
  | "class";

/** The asset types that hold a script: a Class's graphs, or a Scene's or Scene Layer's own (`payload.script`). */
export type SearchScriptOwner = "Class" | "Scene" | "SceneLayer";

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
    }
  | { kind: "graph-node"; graphPath: string; graphType: SearchScriptOwner; nodeId: string }
  /** `nodeId`: the Input node of the function it is, or is local to; without one, the member itself is selected. */
  | { kind: "member"; graphPath: string; graphType: SearchScriptOwner; memberId: string; nodeId?: string }
  | { kind: "class"; classId: string; path?: string; guid?: string };

export interface SearchEntry {
  id: string;
  kind: SearchEntryKind;
  label: string;
  description?: string;
  keywords: string[];
  target: SearchOpenTarget;
  sourceGuid?: string;
  sourcePath?: string;
}

export interface ProjectSearchIndexOptions {
  blobs?: BlobStore;
  catalogClassIds?: readonly string[];
  nodeTitles?: Readonly<Record<string, string>>;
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
}

/**
 * Project-wide text index layered on the header-only asset registry.
 * Reads only the header and document chunk of Scene, Scene Layer and Class
 * files; never loads binary payloads.
 */
export class ProjectSearchIndex {
  private readonly storage: ProjectStorage;
  private readonly blobs: BlobStore | undefined;
  private readonly catalogClassIds: readonly string[];
  private readonly nodeTitles: Readonly<Record<string, string>>;
  private readonly extensionAssetTypeTitle: ((type: string) => string | undefined) | undefined;
  private readonly limit: number;
  private records: SearchRecord[] = [];
  private rebuildRevision = 0;

  constructor(storage: ProjectStorage, options: ProjectSearchIndexOptions = {}) {
    this.storage = storage;
    this.blobs = options.blobs;
    this.catalogClassIds = options.catalogClassIds ?? [];
    this.nodeTitles = options.nodeTitles ?? {};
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
      nodeTitles: this.nodeTitles,
      extensionAssetTypeTitle: this.extensionAssetTypeTitle,
      limit: this.limit,
    });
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
   * Case-insensitive substring query. Hits rank by match tier (exact label,
   * label prefix, label, description, keyword), then label collation, then
   * index order; the first `limit` are selected without sorting every hit.
   */
  query(needle: string, limit = this.limit): SearchEntry[] {
    const normalized = needle.trim().toLowerCase();
    if (!normalized) return [];

    const tiers: SearchEntry[][] = Array.from({ length: MATCH_TIERS }, () => []);
    for (const record of this.records) {
      const tier = matchTier(record, normalized);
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

  private add(entry: SearchEntry): void {
    this.records.push(searchRecord(entry));
  }

  private async indexAsset(
    asset: IndexedAsset,
    registry?: AssetRegistry,
    read?: Promise<AssetDocument>,
  ): Promise<void> {
    this.addHeaderEntries(asset);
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
    return readStoredAssetDocument(storage, asset.path, { blobs });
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
    this.add({
      id: `class:${header.name}`,
      kind: "class",
      label: header.name,
      description: header.parentClass
        ? `extends ${header.parentClass}`
        : "Class",
      keywords: [header.parentClass ?? "", path, header.guid],
      target: {
        kind: "class",
        classId: header.name,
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
      this.addScriptEntries(asset, "Class", payload);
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
      const classId = stringField(actor.classId);
      this.add({
        id: `actor:${asset.header.guid}:${actorId}`,
        kind: "actor",
        label: name,
        description: `${classId || "Actor"}, ${asset.path}`,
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
        const componentClass = stringField(component.classId);
        const propertyStrings = collectStringLeaves(component.properties);
        this.add({
          id: `component:${asset.header.guid}:${actorId}:${componentId}`,
          kind: "component",
          label: componentClass || componentId,
          description: `${name}, ${asset.path}`,
          keywords: [componentId, actorId, name, ...propertyStrings],
          target: {
            kind: "scene-component",
            scenePath: asset.path,
            sceneType,
            actorId,
            componentId,
          },
          sourceGuid: asset.header.guid,
          sourcePath: asset.path,
        });
      }
    }
  }

  /**
   * A script's functions, variables and Event Dispatchers, then the nodes of its Event Graph and of every function
   * graph (`functionGraphs`). What belongs to a function names it; the editor opens a node's own tab.
   */
  private addScriptEntries(
    asset: IndexedAsset,
    graphType: SearchScriptOwner,
    script: Record<string, unknown>,
  ): void {
    const functionGraphs = isRecord(script.functionGraphs) ? script.functionGraphs : {};
    const members = recordsOf(script.members);
    const functionNames = new Map(
      members.filter((member) => member.kind === "function").map((member) => [stringField(member.id), stringField(member.name)]),
    );
    const source = { sourceGuid: asset.header.guid, sourcePath: asset.path };
    const place = (functionId: string | undefined) => {
      const name = functionId && functionNames.get(functionId);
      return name ? `${name}, ${asset.path}` : asset.path;
    };

    for (const member of members) {
      const kind = MEMBER_ENTRY_KINDS.find((entry) => entry === member.kind);
      const memberId = stringField(member.id), name = stringField(member.name);
      if (!kind || !memberId || !name) continue;
      const functionId = kind === "function" ? memberId : stringField(member.functionId);
      const nodeId = functionId
        ? stringField(graphNodesOf(functionGraphs[functionId]).find((node) => node.type === FUNCTION_INPUT_NODE_TYPE)?.id)
        : "";
      this.add({
        id: `member:${asset.header.guid}:${memberId}`,
        kind,
        label: name,
        description: place(kind === "function" ? undefined : functionId),
        keywords: [memberId, asset.header.name],
        target: { kind: "member", graphPath: asset.path, graphType, memberId, ...(nodeId ? { nodeId } : {}) },
        ...source,
      });
    }

    this.addNodeEntries(asset, graphType, graphNodesOf(script), asset.path);
    for (const [functionId, graph] of Object.entries(functionGraphs)) {
      this.addNodeEntries(asset, graphType, graphNodesOf(graph), place(functionId));
    }
  }

  private addNodeEntries(
    asset: IndexedAsset,
    graphType: SearchScriptOwner,
    nodes: readonly Record<string, unknown>[],
    description: string,
  ): void {
    for (const node of nodes) {
      const nodeId = stringField(node.id);
      if (!nodeId) continue;
      const typeId = stringField(node.type);
      const data = isRecord(node.data) ? node.data : {};
      // A Reroute knot (the editor's `__reroute` marker, saved with the node) has nothing to find.
      if (data.__reroute === true) continue;
      const catalogTitle = this.nodeTitles[typeId] ?? "";
      this.add({
        id: `graph-node:${asset.header.guid}:${nodeId}`,
        kind: "graph-node",
        // As its canvas titles it: `Get Lives`, `Call Take Damage`, `Event Begin Play`.
        label: displayNodeTitle(typeId, stringField(data.title).trim() || catalogTitle, stringField(data.eventQualifier)) || nodeId,
        description,
        keywords: [nodeId, typeId, catalogTitle, ...collectStringLeaves(data)],
        target: { kind: "graph-node", graphPath: asset.path, graphType, nodeId },
        sourceGuid: asset.header.guid,
        sourcePath: asset.path,
      });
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
        label: classId,
        description: "Engine class",
        keywords: ["engine"],
        target: { kind: "class", classId },
      });
      existing.add(classId);
    }
  }
}

/** Header-only assets (placeholders, unresolved, non-document types) have no chunk to read, and an extension's generated Classes no graph to open. */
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

function recordsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function graphNodesOf(graph: unknown): Record<string, unknown>[] {
  return isRecord(graph) ? recordsOf(graph.nodes) : [];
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
  label: string;
  description: string;
  keywords: string[];
}

function searchRecord(entry: SearchEntry): SearchRecord {
  return {
    entry,
    label: entry.label.toLowerCase(),
    description: (entry.description ?? "").toLowerCase(),
    keywords: entry.keywords.map((keyword) => keyword.toLowerCase()),
  };
}

const MATCH_TIERS = 5;

function matchTier(record: SearchRecord, needle: string): number | null {
  if (record.label === needle) return 0;
  if (record.label.startsWith(needle)) return 1;
  if (record.label.includes(needle)) return 2;
  if (record.description.includes(needle)) return 3;
  if (record.keywords.some((keyword) => keyword.includes(needle))) return 4;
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
