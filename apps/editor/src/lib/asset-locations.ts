import type { AssetRegistry } from "@haptic/assets";
import { assetFolderOfPath, normalizeAssetFolderPath } from "@haptic/core";
import { folderTreePaths } from "./content-browser-tree";

/** The folders and asset paths of every mounted root, for checking the paths Asset Registry nodes name. */
export interface AssetLocations {
  /** Every folder that holds an asset or that the registry knows (empty folders included), and its ancestors. */
  folders: ReadonlySet<string>;
  /** Every authored asset's storage path. */
  paths: ReadonlySet<string>;
  /** Each mounted root's top folder (`assets`, `plugins/<folder>/assets`). */
  roots: readonly string[];
  /** Equal for equal locations, so caches of what was checked against them can key on it. */
  key: string;
}

const cache = new WeakMap<object, { generation: number; locations: AssetLocations }>();

/** The registry's locations, rebuilt when its generation changes. */
export function assetLocations(
  registry: Pick<AssetRegistry, "list" | "listRoots" | "folderTree" | "generation">,
): AssetLocations {
  const cached = cache.get(registry);
  if (cached && cached.generation === registry.generation) return cached.locations;
  const folders = new Set<string>();
  const addFolder = (folder: string) => {
    for (let path = normalizeAssetFolderPath(folder); path !== ""; path = assetFolderOfPath(path)) folders.add(path);
  };
  const paths = new Set<string>();
  for (const asset of registry.list()) {
    if (asset.placeholder) continue;
    paths.add(normalizeAssetFolderPath(asset.path));
    addFolder(assetFolderOfPath(asset.path));
  }
  const roots: string[] = [];
  for (const root of registry.listRoots()) {
    const tree = registry.folderTree(root.id);
    if (tree.path) roots.push(normalizeAssetFolderPath(tree.path));
    for (const path of folderTreePaths(tree)) addFolder(path);
  }
  const key = JSON.stringify([[...folders].sort(), [...paths].sort(), roots]);
  const locations = { folders, paths, roots, key };
  cache.set(registry, { generation: registry.generation, locations });
  return locations;
}

/**
 * Why a literal folder (or, with `asset`, an asset path) an Asset Registry node names finds nothing, with the
 * nearest valid spelling when there is one: the same path under a root (`Foo` → `assets/Foo`) or a different case.
 * Null when it exists, or for an empty folder (every folder).
 */
export function missingAssetLocation(locations: AssetLocations, value: string, asset = false): string | null {
  const normalized = normalizeAssetFolderPath(value);
  if (!normalized) return null;
  const known = asset ? locations.paths : locations.folders;
  if (known.has(normalized)) return null;
  const subject = asset ? `Asset path "${value}"` : `Folder "${value}"`;
  const lower = (path: string) => path.toLowerCase();
  const candidates = [normalized, ...locations.roots.map((root) => `${root}/${normalized}`)];
  let suggestion = candidates.slice(1).find((candidate) => known.has(candidate));
  if (!suggestion) {
    const wanted = new Set(candidates.map(lower));
    suggestion = [...known].find((path) => wanted.has(lower(path)));
  }
  return suggestion
    ? `${subject} does not exist. Did you mean "${suggestion}"?`
    : `${subject} does not exist. Paths are full storage paths that start with their root, such as "${asset ? "assets/Weapons/Rifle.class.hasset" : "assets/Weapons"}".`;
}
