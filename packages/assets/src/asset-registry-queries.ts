import { normalizeAssetFolderPath, type AssetFolderQuery, type AssetPackageQuery } from "@haptic/core";

type Row = Record<string, unknown>;

/** Make Array's item count when its node stores none (`array.make` in scripting-nodes). */
const MAKE_ARRAY_DEFAULT_ITEMS = 1;

/** A graph node as the dependency scan sees it: its id, type and stored properties. */
export interface QueryGraphNode {
  id: string;
  nodeType: string;
  properties: Row;
}

/** Reads one slice (a graph or function graph) of nodes and edges. */
export interface QueryGraphSlice {
  /** The node wired into `pinId` of node `id`, or undefined when the pin is not wired. */
  source(id: string, pinId: string): QueryGraphNode | undefined;
  /** Whether anything is wired into `pinId` of node `id`. */
  wired(id: string, pinId: string): boolean;
}

const literal = (node: QueryGraphNode, pinId: string, fallback: unknown): unknown => {
  const value = node.properties[`default:${pinId}`];
  return value === undefined ? fallback : value;
};
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const textList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

/**
 * A boolean pin: its literal, or on when something is wired into it, the widest reading,
 * since the query still asks only within its literal folder.
 */
function flag(slice: QueryGraphSlice, node: QueryGraphNode, pinId: string, fallback: boolean): boolean {
  if (slice.wired(node.id, pinId)) return true;
  const value = literal(node, pinId, fallback);
  return typeof value === "boolean" ? value : fallback;
}

/**
 * The text typed for a string pin: its own literal, or a wired Make String's typed In (how a user feeds a
 * typed path into a pin that takes none, such as Make Array's items). Null when anything else feeds it.
 */
function literalText(slice: QueryGraphSlice, node: QueryGraphNode, pinId: string): string | null {
  const source = slice.source(node.id, pinId);
  if (!source) return slice.wired(node.id, pinId) ? null : text(literal(node, pinId, ""));
  return source.nodeType === "literal.makeString" ? literalText(slice, source, "in") : null;
}

/** The literal folder on `pinId`, or null when it is built at runtime. */
function literalFolder(slice: QueryGraphSlice, node: QueryGraphNode, pinId = "folder"): string | null {
  const folder = literalText(slice, node, pinId);
  return folder === null ? null : normalizeAssetFolderPath(folder);
}

/**
 * The value a struct field or array pin is given when every input is a literal: the
 * pin's own literal, a wired Make Array of literal items, or null when anything feeding
 * it is computed.
 */
function literalList(slice: QueryGraphSlice, node: QueryGraphNode, pinId: string, fallback: unknown): string[] | null {
  const source = slice.source(node.id, pinId);
  if (!source) return textList(literal(node, pinId, fallback));
  if (source.nodeType !== "array.make") return null;
  const items: string[] = [];
  // Make Array's `count` property, as `makeArrayItemCount` reads it (one item by default).
  const raw = Number(source.properties.count ?? MAKE_ARRAY_DEFAULT_ITEMS);
  const count = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  for (let index = 0; index < count; index++) {
    const item = literalText(slice, source, `item${index}`);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}

/**
 * The Asset Filter Find Assets reads, when it is a literal: the pin's own value, or a
 * Make Structure node whose Folders are literal (a literal list or a Make Array of
 * literal strings). Computed Types, Classes or Name Contains widen to no constraint and
 * computed Recursive or Include Subclasses to on, so the packaged set covers whatever
 * the game asks within the literal folders. Null when the folders are computed.
 */
function literalFilter(slice: QueryGraphSlice, node: QueryGraphNode): Row | null {
  const source = slice.source(node.id, "filter");
  if (!source) {
    const value = literal(node, "filter", {});
    return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
  }
  if (source.nodeType !== "struct.make" || source.properties.structGuid !== "engine:AssetFilter") return null;
  const fields = new Map<string, unknown>();
  for (const field of Array.isArray(source.properties.fields) ? source.properties.fields as Row[] : []) {
    if (field && typeof field.name === "string") fields.set(field.name, field.defaultValue);
  }
  const folders = literalList(slice, source, "Folders", fields.get("Folders"));
  if (!folders) return null;
  // A computed constraint over every root would ship the whole project; Always Package Folders covers it.
  const everyRoot = folders.every((folder) => normalizeAssetFolderPath(folder) === "");
  if (everyRoot && ["Types", "Classes", "NameContains"].some((name) => slice.wired(source.id, name))) return null;
  const list = (name: string) => slice.wired(source.id, name) ? [] : literalList(slice, source, name, fields.get(name)) ?? [];
  const value = (name: string, widest: unknown) => slice.wired(source.id, name) ? widest : literal(source, name, fields.get(name));
  return {
    Folders: folders,
    Recursive: value("Recursive", true),
    Types: list("Types"),
    Classes: list("Classes"),
    IncludeSubclasses: value("IncludeSubclasses", true),
    NameContains: value("NameContains", ""),
  };
}

/** Find Assets' reading of a filter, as `RuntimeAssetCatalog.findAssets` applies it. */
function filterQuery(filter: Row): AssetFolderQuery {
  const folders = textList(filter.Folders).map(normalizeAssetFolderPath).filter((folder) => folder !== "");
  return {
    folders: folders.length > 0 ? folders : [""],
    recursive: folders.length > 0 ? filter.Recursive !== false : true,
    types: textList(filter.Types).filter((type) => type !== ""),
    classes: textList(filter.Classes).filter((classId) => classId !== ""),
    includeSubclasses: filter.IncludeSubclasses !== false,
    nameContains: text(filter.NameContains),
  };
}

/**
 * What an Asset Registry node asks with literal arguments, for `packageQueries`: the
 * export closure and Editor Play's catalog package every asset it matches. A node whose
 * folder or path is wired (built at runtime) asks nothing here; Always Package Folders
 * covers those, and Editor Play warns when such a query misses project assets.
 */
export function assetRegistryPackageQuery(slice: QueryGraphSlice, node: QueryGraphNode): AssetPackageQuery | null {
  switch (node.nodeType) {
    case "assetRegistry.getAssetByPath": {
      const path = normalizeAssetFolderPath(literalText(slice, node, "path") ?? "");
      return path ? { path } : null;
    }
    case "assetRegistry.getAssetsByPath":
    case "assetRegistry.folderHasAssets": {
      const folder = literalFolder(slice, node);
      if (folder === null) return null;
      return { folders: [folder], recursive: flag(slice, node, "recursive", node.nodeType === "assetRegistry.folderHasAssets") };
    }
    // Sub-folders come from the assets below the folder at any depth, so all of them ship.
    case "assetRegistry.getSubFolders": {
      const folder = literalFolder(slice, node);
      return folder === null ? null : { folders: [folder], recursive: true };
    }
    case "assetRegistry.getAssetsByType": {
      const folder = literalFolder(slice, node);
      if (folder === null) return null;
      const typeWired = slice.wired(node.id, "type");
      // A computed type over every root would ship the whole project; Always Package Folders covers it.
      if (typeWired && folder === "") return null;
      const type = typeWired ? "" : text(literal(node, "type", ""));
      if (!typeWired && !type) return null;
      return { folders: [folder], recursive: flag(slice, node, "recursive", true), ...(type ? { types: [type] } : {}) };
    }
    case "assetRegistry.getAssetsByClass": {
      const folder = literalFolder(slice, node);
      if (folder === null) return null;
      const classWired = slice.wired(node.id, "class");
      if (classWired && folder === "") return null;
      const classId = classWired ? "" : text(literal(node, "class", ""));
      if (!classWired && !classId) return null;
      return {
        folders: [folder],
        recursive: flag(slice, node, "recursive", true),
        ...(classId ? { classes: [classId], includeSubclasses: flag(slice, node, "includeSubclasses", true) } : {}),
      };
    }
    case "assetRegistry.findAssets": {
      const filter = literalFilter(slice, node);
      return filter ? filterQuery(filter) : null;
    }
    default:
      return null;
  }
}
