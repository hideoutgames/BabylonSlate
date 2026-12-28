import type { ContentRoot } from "./content-root";
import type { ModelSourceEntry } from "./model-source-file";
import { isWithinFolder } from "./registry-paths";
import type { GuidConflict, IndexedAsset, RegistryHost, UnreadableAsset } from "./registry-types";

/**
 * The paths the index changes while scans run. What a scan met of such a path may be older than the index, also of one
 * that came and went again meanwhile, which the index before and after the scan would not tell.
 */
export class ChangedPaths {
  private readonly watching = new Set<Set<string>>();

  /** The paths changed from now on, until `stop`. */
  watch(): { paths: ReadonlySet<string>; stop: () => void } {
    const paths = new Set<string>();
    this.watching.add(paths);
    return { paths, stop: () => { this.watching.delete(paths); } };
  }

  note(path: string): void {
    for (const paths of this.watching) paths.add(path);
  }
}

/** Index entries by path, whose changes `changes` notes; `entered` runs once an entry is set. */
export class NotedMap<T> extends Map<string, T> {
  private readonly changes: ChangedPaths;
  private readonly entered: (path: string, entry: T) => void;
  constructor(changes: ChangedPaths, entered: (path: string, entry: T) => void) {
    super();
    this.changes = changes;
    this.entered = entered;
  }
  override set(path: string, entry: T): this {
    this.changes.note(path);
    super.set(path, entry);
    this.entered(path, entry);
    return this;
  }
  override delete(path: string): boolean {
    this.changes.note(path);
    return super.delete(path);
  }
}

/** Paths of the index, whose changes `changes` notes. */
export class NotedSet extends Set<string> {
  private readonly changes: ChangedPaths;
  constructor(changes: ChangedPaths) {
    super();
    this.changes = changes;
  }
  override add(path: string): this {
    this.changes.note(path);
    return super.add(path);
  }
  override delete(path: string): boolean {
    this.changes.note(path);
    return super.delete(path);
  }
}

/** What the index holds of one content root, by path. */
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

/** `scanned`, but each path the registry changed itself (`own`) as it is `now`. */
function withOwnChanges<T>(scanned: ReadonlyMap<string, T>, own: ReadonlySet<string>, now: ReadonlyMap<string, T>): Map<string, T> {
  const merged = new Map(scanned);
  for (const path of own) {
    const current = now.get(path);
    if (current === undefined) merged.delete(path);
    else merged.set(path, current);
  }
  return merged;
}

/**
 * Takes over what `scanned` found of a mounted root, in one step. The scan read the files one after another while the
 * registry went on writing them, so what it says of a path the registry `changed` meanwhile may be older: there the
 * registry's own entry stays, as does that of an asset a write is running on now, whose end indexes it.
 */
export function adoptRootScan(host: RegistryHost, root: ContentRoot, scanned: RootCatalog, changed: ReadonlySet<string>): void {
  const now = rootCatalog(host, root), own = new Set(changed);
  const assets = withOwnChanges(scanned.assets, own, now.assets);
  for (const [path, asset] of now.assets) {
    if (own.has(path) || !host.textureWriteChain.has(asset.header.guid)) continue;
    own.add(path);
    assets.set(path, asset);
  }
  // An asset the registry has elsewhere now: the scan met its file where a move took it from, or on its way.
  const ownGuids = new Set([...own].flatMap((path) => assets.get(path)?.header.guid ?? []));
  for (const [path, asset] of assets) if (!own.has(path) && ownGuids.has(asset.header.guid)) assets.delete(path);

  for (const [path, asset] of now.assets) if (assets.get(path)?.header.guid !== asset.header.guid) host.removeFromIndex(asset, true);
  const rank = [...host.roots.keys()], conflicts = withOwnChanges(scanned.conflicts, own, now.conflicts);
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
    for (const [path, entry] of by) if (!host.byPath.has(path)) entries.set(path, entry);
  };
  // Of a file whose asset the registry has moved meanwhile, where that is now.
  for (const [path, conflict] of conflicts) {
    const indexedPath = host.byGuid.get(conflict.guid)?.path;
    if (indexedPath !== undefined && indexedPath !== conflict.indexedPath) conflicts.set(path, { ...conflict, indexedPath });
  }
  replace(host.guidConflicts, now.conflicts, conflicts);
  replace(host.unreadableAssets, now.unreadable, withOwnChanges(scanned.unreadable, own, now.unreadable));
  for (const path of now.models.keys()) host.modelFiles.delete(path);
  for (const [path, file] of scanned.models) host.modelFiles.set(path, file);
  const folders = withOwnChanges(scanned.folders, own, now.folders), sources = withOwnChanges(scanned.sources, own, now.sources);
  for (const path of now.folders.keys()) if (!folders.has(path)) host.removeKnownFolder(path);
  for (const path of folders.keys()) host.addKnownFolder(path);
  for (const path of now.sources.keys()) if (!sources.has(path)) host.noteCompanion(path, false);
  for (const path of sources.keys()) host.noteCompanion(path, true);
  // A scan counts as a change of the catalog, whatever it found.
  host.changed();
}
