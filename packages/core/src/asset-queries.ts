import { assetFolderOfPath, isFolderWithin, normalizeAssetFolderPath } from "./asset-folders";
import { isClassAssetType } from "./code-asset";

/**
 * An Asset Registry folder query: the shape `RuntimeAssetCatalog` answers
 * and the shape a header's `packageQueries` records. Missing fields mean
 * "no constraint"; an empty folder is every root.
 */
export interface AssetFolderQuery {
  folders: string[];
  recursive: boolean;
  types?: string[];
  classes?: string[];
  includeSubclasses?: boolean;
  nameContains?: string;
}

/** One asset by its full storage path (Get Asset By Path). */
export interface AssetPathQuery {
  path: string;
}

/**
 * What an Asset Registry node asks with literal arguments. The export closure and
 * Editor Play's catalog package every asset it matches, so the node returns in a
 * game what it returns in the editor.
 */
export type AssetPackageQuery = AssetFolderQuery | AssetPathQuery;

/** The asset fields a query reads. */
export interface AssetQueryCandidate {
  path: string;
  type: string;
  name: string;
  /** Class and Code assets: the compile class id. */
  classId?: string;
}

export function isAssetPathQuery(query: AssetPackageQuery): query is AssetPathQuery {
  return typeof (query as AssetPathQuery).path === "string";
}

/**
 * Whether `asset` answers `query`: the folder (exact, case-sensitive, below it with
 * Recursive), the types, the Classes (through `lineage`, the class id first, or the
 * class id alone without Include Subclasses) and a case-insensitive name part.
 * Folders must already be normalized (`normalizeAssetFolderPath`).
 */
export function assetQueryMatches(
  asset: AssetQueryCandidate,
  query: AssetPackageQuery,
  lineage: (classId: string) => readonly string[],
): boolean {
  if (isAssetPathQuery(query)) return normalizeAssetFolderPath(asset.path) === query.path;
  const folder = normalizeAssetFolderPath(assetFolderOfPath(asset.path));
  if (!query.folders.some((root) => (query.recursive ? isFolderWithin(folder, root) : folder === root))) return false;
  const types = query.types ?? [];
  if (types.length > 0 && !types.includes(asset.type)) return false;
  const classes = query.classes ?? [];
  if (classes.length > 0) {
    if (!isClassAssetType(asset.type) || !asset.classId) return false;
    const chain = query.includeSubclasses === false ? [asset.classId] : lineage(asset.classId);
    if (!classes.some((classId) => classId !== "" && chain.includes(classId))) return false;
  }
  const needle = query.nameContains?.toLowerCase() ?? "";
  return !needle || asset.name.toLowerCase().includes(needle);
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

const sortedUnique = (values: readonly string[]): string[] => [...new Set(values)].sort();

/**
 * The stored form of a query: normalized folders and path, sorted unique lists,
 * and only the constraints that narrow it. Returns null for a value that is not
 * a query, or one that can match nothing (an empty path).
 */
export function normalizeAssetPackageQuery(value: unknown): AssetPackageQuery | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.path === "string") {
    const path = normalizeAssetFolderPath(raw.path);
    return path ? { path } : null;
  }
  if (!Array.isArray(raw.folders)) return null;
  const folders = sortedUnique(strings(raw.folders).map(normalizeAssetFolderPath));
  if (folders.length === 0) return null;
  const query: AssetFolderQuery = { folders, recursive: raw.recursive === true };
  const types = sortedUnique(strings(raw.types).filter((type) => type !== ""));
  if (types.length > 0) query.types = types;
  const classes = sortedUnique(strings(raw.classes).filter((classId) => classId !== ""));
  if (classes.length > 0) {
    query.classes = classes;
    if (raw.includeSubclasses === false) query.includeSubclasses = false;
  }
  if (typeof raw.nameContains === "string" && raw.nameContains !== "") query.nameContains = raw.nameContains;
  return query;
}

/** Normalized, de-duplicated queries in a stable order, as a header stores them. */
export function normalizeAssetPackageQueries(values: readonly unknown[]): AssetPackageQuery[] {
  const byKey = new Map<string, AssetPackageQuery>();
  for (const value of values) {
    const query = normalizeAssetPackageQuery(value);
    if (query) byKey.set(JSON.stringify(query), query);
  }
  return [...byKey.keys()].sort().map((key) => byKey.get(key)!);
}
