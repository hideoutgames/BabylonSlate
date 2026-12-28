import type { ContentRoot } from "./content-root";
import type { ModelSourceEntry } from "./model-source-file";
import { isWithinFolder } from "./registry-paths";
import type { GuidConflict, IndexedAsset, RegistryHost, UnreadableAsset } from "./registry-types";

/** What the index holds of one content root, by path. Entries are replaced, never changed, so two of these compare by identity. */
export interface RootCatalog {
  assets: Map<string, IndexedAsset>;
  folders: Map<string, true>;
  sources: Map<string, true>;
  conflicts: Map<string, GuidConflict>;
  unreadable: Map<string, UnreadableAsset>;
  models: Map<string, ModelSourceEntry>;
}

export function rootCatalog(host: RegistryHost, root: ContentRoot): RootCatalog {
  const ofRoot = <T extends { rootId: string }>(entries: ReadonlyMap<string, T>) => new Map([...entries].filter(([, entry]) => entry.rootId === root.id));
  const present = (paths: ReadonlySet<string>) => new Map([...paths].filter((path) => isWithinFolder(path, root.pathPrefix)).map((path) => [path, true as const]));
  return {
    assets: ofRoot(host.byPath), folders: present(host.knownFolders), sources: present(host.sourceFiles),
    conflicts: ofRoot(host.guidConflicts), unreadable: ofRoot(host.unreadableAssets), models: ofRoot(host.modelFiles),
  };
}

/** `scanned`, but each path the registry changed itself since `before` as it is `now`; `changed` collects those paths. */
function withOwnChanges<T>(scanned: ReadonlyMap<string, T>, before: ReadonlyMap<string, T>, now: ReadonlyMap<string, T>, changed = new Set<string>()): Map<string, T> {
  const merged = new Map(scanned);
  for (const path of new Set([...before.keys(), ...now.keys()])) {
    const current = now.get(path);
    if (current === before.get(path)) continue;
    changed.add(path);
    if (current === undefined) merged.delete(path);
    else merged.set(path, current);
  }
  return merged;
}

/**
 * Takes over what `scanned` found of a mounted root, in one step. The scan read the files one after another while the
 * registry went on writing them, so what it says of a path the registry changed since `before` may be older: there the
 * registry's own entry stays, as does that of an asset a write is running on now, whose end indexes it.
 */
export function adoptRootScan(host: RegistryHost, root: ContentRoot, scanned: RootCatalog, before: RootCatalog): void {
  const now = rootCatalog(host, root), own = new Set<string>();
  const assets = withOwnChanges(scanned.assets, before.assets, now.assets, own);
  for (const [path, asset] of now.assets) {
    if (own.has(path) || !host.textureWriteChain.has(asset.header.guid)) continue;
    own.add(path);
    assets.set(path, asset);
  }
  // An asset the registry has elsewhere now: the scan met its file where a move took it from, or on its way.
  const ownGuids = new Set([...own].flatMap((path) => assets.get(path)?.header.guid ?? []));
  for (const [path, asset] of assets) if (!own.has(path) && ownGuids.has(asset.header.guid)) assets.delete(path);

  for (const [path, asset] of now.assets) if (assets.get(path)?.header.guid !== asset.header.guid) host.removeFromIndex(asset, true);
  const rank = [...host.roots.keys()], conflicts = withOwnChanges(scanned.conflicts, before.conflicts, now.conflicts);
  for (const [path, { header, mtime, locator, scanned: stamp }] of assets) {
    if (own.has(path)) continue;
    const holder = host.byGuid.get(header.guid);
    // Of two roots that hold one asset id, the one mounted first keeps it, as when the project opens.
    if (holder && !holder.placeholder && holder.rootId !== root.id) {
      if (rank.indexOf(holder.rootId) < rank.indexOf(root.id)) {
        conflicts.set(path, { rootId: root.id, path, guid: header.guid, indexedPath: holder.path });
        continue;
      }
      host.removeFromIndex(holder, true);
      host.guidConflicts.set(holder.path, { rootId: holder.rootId, path: holder.path, guid: header.guid, indexedPath: path });
    }
    host.indexScannedHeader(root.id, path, header, mtime ?? null, locator!, stamp);
  }

  const replace = <T>(entries: Map<string, T>, of: ReadonlyMap<string, T>, by: ReadonlyMap<string, T>) => {
    for (const path of of.keys()) entries.delete(path);
    for (const [path, entry] of by) if (!own.has(path)) entries.set(path, entry);
  };
  replace(host.guidConflicts, now.conflicts, conflicts);
  replace(host.unreadableAssets, now.unreadable, withOwnChanges(scanned.unreadable, before.unreadable, now.unreadable));
  for (const path of now.models.keys()) host.modelFiles.delete(path);
  for (const [path, file] of scanned.models) host.modelFiles.set(path, file);
  const folders = withOwnChanges(scanned.folders, before.folders, now.folders), sources = withOwnChanges(scanned.sources, before.sources, now.sources);
  for (const path of now.folders.keys()) if (!folders.has(path)) host.removeKnownFolder(path);
  for (const path of folders.keys()) host.addKnownFolder(path);
  for (const path of now.sources.keys()) if (!sources.has(path)) host.noteCompanion(path, false);
  for (const path of sources.keys()) host.noteCompanion(path, true);
  // A scan counts as a change of the catalog, whatever it found.
  host.changed();
}
