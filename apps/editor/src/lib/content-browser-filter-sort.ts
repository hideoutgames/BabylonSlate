/**
 * Content Browser grid search, type filter options and sort orders.
 * `content-browser-helpers.ts` re-exports the names its importers use.
 */
import type { FolderNode, IndexedAsset } from "@haptic/assets";
import { assetTypeLabel, holdsSearchWords, searchWords } from "@haptic/core";

type AssetSearchHaystack = {
  sourceName: string;
  sourcePath: string;
  sourceType: string;
  shownType: string;
  text: string;
};

/**
 * Lowercased search text per indexed asset, built on the first non-empty
 * search. The registry replaces an asset object when its name, path, or type
 * changes; the source strings still guard against an in-place edit.
 */
const assetSearchHaystacks = new WeakMap<IndexedAsset, AssetSearchHaystack>();

/** An asset's type as its tile names it: a Class by what it derives from (`TypeVisual.classKind`), any other by its type's name. */
type AssetTypeName = (asset: IndexedAsset) => string;
const storedTypeName: AssetTypeName = (asset) => assetTypeLabel(asset.header.type);

function assetSearchHaystack(asset: IndexedAsset, typeName: AssetTypeName): AssetSearchHaystack {
  const { name, type } = asset.header, shownType = typeName(asset);
  const cached = assetSearchHaystacks.get(asset);
  if (
    cached &&
    cached.sourceName === name &&
    cached.sourcePath === asset.path &&
    cached.sourceType === type &&
    cached.shownType === shownType
  ) {
    return cached;
  }
  const haystack: AssetSearchHaystack = {
    sourceName: name,
    sourcePath: asset.path,
    sourceType: type,
    shownType,
    // The header type, its name and what the tile shows, so "scene layer" finds a SceneLayer and "actor" a Class based on Actor.
    text: `${name} ${asset.path} ${type} ${assetTypeLabel(type)} ${shownType}`.toLowerCase(),
  };
  assetSearchHaystacks.set(asset, haystack);
  return haystack;
}

/**
 * Keeps the input order, so filtering a list already sorted by `sortAssets`
 * yields the same order as sorting the filtered list.
 */
export function filterAssets(
  assets: readonly IndexedAsset[],
  options: {
    folderGuids: Set<string> | null;
    typeFilters: string[] | null;
    search: string;
    typeName?: AssetTypeName;
  },
): IndexedAsset[] {
  const types = options.typeFilters ?? [];
  const words = searchWords(options.search);
  return assets.filter((asset) => {
    if (options.folderGuids && !options.folderGuids.has(asset.header.guid)) {
      return false;
    }
    if (types.length > 0 && !types.includes(asset.header.type)) {
      return false;
    }
    return words.length === 0 || holdsSearchWords(assetSearchHaystack(asset, options.typeName ?? storedTypeName).text, words);
  });
}

export type ContentBrowserSortMode =
  | "name-asc"
  | "name-desc"
  | "type-asc"
  | "type-desc"
  | "date-desc"
  | "date-asc";

export const CONTENT_BROWSER_SORT_OPTIONS: ReadonlyArray<{
  mode: ContentBrowserSortMode;
  label: string;
}> = [
  { mode: "name-asc", label: "Name A–Z" },
  { mode: "name-desc", label: "Name Z–A" },
  { mode: "type-asc", label: "Type A–Z" },
  { mode: "type-desc", label: "Type Z–A" },
  { mode: "date-desc", label: "Date Modified (Newest)" },
  { mode: "date-asc", label: "Date Modified (Oldest)" },
];

/**
 * Same ordering as `localeCompare(b, undefined, { numeric: true, sensitivity: "base" })`, so Run_2 comes before Run_10,
 * without building a collator per comparison.
 */
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const compareNames = NAME_COLLATOR.compare;

function compareAssetNames(a: IndexedAsset, b: IndexedAsset): number {
  return compareNames(a.header.name, b.header.name);
}

function assetMtime(asset: IndexedAsset): number {
  return asset.mtime ?? 0;
}

/**
 * Total order ending in a guid tiebreak, so sorting once and then filtering
 * matches filtering first and sorting the matches.
 */
export function sortAssets(
  assets: readonly IndexedAsset[],
  mode: ContentBrowserSortMode,
  typeName: AssetTypeName = storedTypeName,
): IndexedAsset[] {
  return [...assets].sort((left, right) => {
    let primary = 0;
    switch (mode) {
      case "name-asc":
      case "name-desc":
        primary = compareAssetNames(left, right);
        if (mode === "name-desc") primary = -primary;
        break;
      case "type-asc":
      case "type-desc":
        primary = compareNames(typeName(left), typeName(right));
        if (mode === "type-desc") primary = -primary;
        break;
      case "date-asc":
      case "date-desc":
        primary = assetMtime(left) - assetMtime(right);
        if (mode === "date-desc") primary = -primary;
        break;
    }
    if (primary !== 0) return primary;
    if (mode !== "name-asc" && mode !== "name-desc") {
      const byName = compareAssetNames(left, right);
      if (byName !== 0) return byName;
    }
    return left.header.guid.localeCompare(right.header.guid);
  });
}

export function sortChildFolders<T extends { name: string }>(
  folders: readonly T[],
  mode: ContentBrowserSortMode,
): T[] {
  const descending = mode === "name-desc";
  return [...folders].sort((left, right) => {
    const byName = compareNames(left.name, right.name);
    if (byName !== 0) return descending ? -byName : byName;
    return 0;
  });
}

/** `trees` with every folder's sub-folders in the grid's order; the content roots keep theirs. */
export function sortFolderTrees(trees: readonly FolderNode[], mode: ContentBrowserSortMode): FolderNode[] {
  return trees.map((tree) => ({ ...tree, children: sortFolderTrees(sortChildFolders(tree.children, mode), mode) }));
}

/** One Filter menu entry per asset type present, by the type's name (`typeLabel`, which knows extension titles). */
export function assetTypeFilterChips(
  assets: readonly IndexedAsset[],
  typeLabel: (type: string) => string,
): ContentBrowserTypeChip[] {
  return [...new Set(assets.map((asset) => asset.header.type))]
    .map((type) => ({ type, label: typeLabel(type) }))
    .sort((left, right) => left.label.localeCompare(right.label) || left.type.localeCompare(right.type));
}

export type ContentBrowserTypeChip = { type: string; label: string };
