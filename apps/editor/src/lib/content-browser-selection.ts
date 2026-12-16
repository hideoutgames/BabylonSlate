/**
 * Content Browser grid and tree selection: exclusive, additive and range
 * selects, and Select mode's Select All.
 * `content-browser-helpers.ts` re-exports the names its importers use.
 */
import { rangeSelectTreeIds } from "@haptic/editor-kit";
import { parentFolderPath, type ContentBrowserTreeRow } from "./content-browser-tree";

type TileHit =
  | { kind: "asset"; guid: string }
  | { kind: "folder"; path: string };

export type ContentBrowserSelection = {
  guids: Set<string>;
  folderPaths: Set<string>;
};

/** True when a double-click landed on empty Content Browser grid space, not a tile. */
export function isContentBrowserEmptyGridDoubleClickTarget(
  target: EventTarget | null,
): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("[data-asset-path], [data-folder-path]")) return false;
  return Boolean(
    target.closest('[data-testid="content-browser-asset-grid"]'),
  );
}

/** Single tap / click replaces the whole Content Browser selection with one asset. */
export function exclusiveSelectAsset(guid: string): ContentBrowserSelection {
  return { guids: new Set([guid]), folderPaths: new Set() };
}

/** Single tap / click replaces the whole Content Browser selection with one folder. */
export function exclusiveSelectFolder(path: string): ContentBrowserSelection {
  return { guids: new Set(), folderPaths: new Set([path]) };
}

function tileHitKey(hit: TileHit): string {
  return hit.kind === "asset" ? `a:${hit.guid}` : `f:${hit.path}`;
}

function hitFromKey(
  key: string,
  ordered: readonly TileHit[],
): TileHit | null {
  return (
    ordered.find((hit) => tileHitKey(hit) === key) ??
    (key.startsWith("a:")
      ? { kind: "asset", guid: key.slice(2) }
      : key.startsWith("f:")
        ? { kind: "folder", path: key.slice(2) }
        : null)
  );
}

/**
 * Grid card select: exclusive replace, Ctrl/Meta toggle, or Shift range across
 * the visible ordered tiles (same order as the asset grid).
 */
export function applyContentBrowserTileSelect(
  hit: TileHit,
  options: { additive?: boolean; range?: boolean } | undefined,
  orderedHits: readonly TileHit[],
  current: {
    selectedGuids: ReadonlySet<string>;
    selectedFolderPaths: ReadonlySet<string>;
    anchorKey?: string | null;
  },
): ContentBrowserSelection & { anchorKey: string } {
  const key = tileHitKey(hit);
  if (options?.range) {
    const keys = orderedHits.map(tileHitKey);
    const range = rangeSelectTreeIds(keys, current.anchorKey ?? null, key);
    const selectedGuids = new Set<string>();
    const selectedFolderPaths = new Set<string>();
    for (const id of range) {
      const entry = hitFromKey(id, orderedHits);
      if (!entry) continue;
      if (entry.kind === "asset") selectedGuids.add(entry.guid);
      else selectedFolderPaths.add(entry.path);
    }
    return {
      guids: selectedGuids,
      folderPaths: selectedFolderPaths,
      anchorKey: current.anchorKey ?? key,
    };
  }
  if (options?.additive) {
    const selectedGuids = new Set(current.selectedGuids);
    const selectedFolderPaths = new Set(current.selectedFolderPaths);
    if (hit.kind === "asset") {
      if (selectedGuids.has(hit.guid)) selectedGuids.delete(hit.guid);
      else selectedGuids.add(hit.guid);
    } else if (selectedFolderPaths.has(hit.path)) {
      selectedFolderPaths.delete(hit.path);
    } else {
      selectedFolderPaths.add(hit.path);
    }
    return { guids: selectedGuids, folderPaths: selectedFolderPaths, anchorKey: key };
  }
  if (hit.kind === "asset") {
    return {
      ...exclusiveSelectAsset(hit.guid),
      anchorKey: key,
    };
  }
  return {
    ...exclusiveSelectFolder(hit.path),
    anchorKey: key,
  };
}

/** Exclusive folder tap sets the grid folder; additive/range keep it. */
export function applyContentBrowserTreeSelect(
  rowId: string,
  options: { additive?: boolean; range?: boolean } | undefined,
  rows: readonly ContentBrowserTreeRow[],
  current: {
    selectedGuids: ReadonlySet<string>;
    selectedFolderPaths: ReadonlySet<string>;
    selectedFolderPath: string;
    anchorId?: string | null;
  },
): {
  selectedGuids: Set<string>;
  selectedFolderPaths: Set<string>;
  selectedFolderPath: string;
} {
  const row = rows.find((entry) => entry.id === rowId);
  if (!row) {
    return {
      selectedGuids: new Set(current.selectedGuids),
      selectedFolderPaths: new Set(current.selectedFolderPaths),
      selectedFolderPath: current.selectedFolderPath,
    };
  }
  if (options?.range) {
    const range = rangeSelectTreeIds(
      rows.map((entry) => entry.id),
      current.anchorId ?? null,
      rowId,
    );
    const selectedGuids = new Set<string>();
    const selectedFolderPaths = new Set<string>();
    for (const id of range) {
      const entry = rows.find((item) => item.id === id);
      if (!entry) continue;
      if (entry.kind === "folder") selectedFolderPaths.add(entry.path);
      else if (entry.guid) selectedGuids.add(entry.guid);
    }
    return {
      selectedGuids,
      selectedFolderPaths,
      selectedFolderPath: current.selectedFolderPath,
    };
  }
  if (options?.additive) {
    const selectedGuids = new Set(current.selectedGuids);
    const selectedFolderPaths = new Set(current.selectedFolderPaths);
    if (row.kind === "folder") {
      if (selectedFolderPaths.has(row.path)) selectedFolderPaths.delete(row.path);
      else selectedFolderPaths.add(row.path);
    } else if (row.guid) {
      if (selectedGuids.has(row.guid)) selectedGuids.delete(row.guid);
      else selectedGuids.add(row.guid);
    }
    return {
      selectedGuids,
      selectedFolderPaths,
      selectedFolderPath: current.selectedFolderPath,
    };
  }
  if (row.kind === "folder") {
    return {
      selectedGuids: new Set(),
      selectedFolderPaths: new Set(),
      selectedFolderPath: row.path,
    };
  }
  return {
    selectedGuids: row.guid ? new Set([row.guid]) : new Set(),
    selectedFolderPaths: new Set(),
    selectedFolderPath: parentFolderPath(row.path),
  };
}

/** True when every listed grid tile is in the selection (and at least one is listed). */
export function allContentBrowserTilesSelected(
  hits: readonly TileHit[],
  selectedGuids: ReadonlySet<string>,
  selectedFolderPaths: ReadonlySet<string>,
): boolean {
  return hits.length > 0 && hits.every((hit) =>
    hit.kind === "asset" ? selectedGuids.has(hit.guid) : selectedFolderPaths.has(hit.path),
  );
}

/**
 * Select mode's Select All: adds every listed grid tile to the selection or,
 * when all of them are already selected, removes them. Selected items the grid
 * does not list are kept either way.
 */
export function toggleAllContentBrowserTiles(
  hits: readonly TileHit[],
  selectedGuids: ReadonlySet<string>,
  selectedFolderPaths: ReadonlySet<string>,
): ContentBrowserSelection {
  const remove = allContentBrowserTilesSelected(hits, selectedGuids, selectedFolderPaths);
  const guids = new Set(selectedGuids);
  const folderPaths = new Set(selectedFolderPaths);
  for (const hit of hits) {
    const set: Set<string> = hit.kind === "asset" ? guids : folderPaths;
    const key = hit.kind === "asset" ? hit.guid : hit.path;
    if (remove) set.delete(key);
    else set.add(key);
  }
  return { guids, folderPaths };
}
