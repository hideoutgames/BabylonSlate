export const MANY_EXTERNAL_CHANGES = 8;

export type AssetMtimeMap = Record<string, number | null>;

export interface AssetMtimeDiff {
  changedPaths: string[];
  addedPaths: string[];
  removedPaths: string[];
}

export type ExternalChangeKind =
  | "none"
  | "reload-project"
  | "reload-clean"
  | "dirty-disk";

export interface ExternalChangeClassification {
  kind: ExternalChangeKind;
  changedPaths: string[];
  dirtyChangedPaths: string[];
  cleanChangedPaths: string[];
}

export function snapshotIndexedMtimes(
  assets: ReadonlyArray<{ path: string; mtime?: number | null }>,
): AssetMtimeMap {
  const out: AssetMtimeMap = {};
  for (const asset of assets) {
    out[asset.path] = asset.mtime ?? null;
  }
  return out;
}

/**
 * Fold the editor's own write of `path` into `snapshot`, so a later rescan
 * does not report it. Only when the file was unchanged since the snapshot
 * right before that write; otherwise an external change stays visible.
 */
export function applyOwnAssetWrite(
  snapshot: AssetMtimeMap,
  write: { path: string; previousMtime: number | null; mtime: number | null },
): void {
  if (write.path in snapshot && snapshot[write.path] === write.previousMtime) {
    snapshot[write.path] = write.mtime;
  }
}

/**
 * Assets the editor itself mounted or unmounted (a plugin or extension it
 * enabled, disabled, imported or deleted): `removed` with their indexed mtimes
 * before, `added` with their mtimes after.
 */
export interface OwnAssetSetChange {
  added: AssetMtimeMap;
  removed: AssetMtimeMap;
}

/**
 * Fold the editor's own mount change into `snapshot`, so a later rescan does
 * not report it. A path leaves only if the snapshot still holds its mtime from
 * before, and joins only if the snapshot does not hold it: a path the snapshot
 * holds at another time changed outside the editor and stays reported.
 */
export function applyOwnAssetSetChange(
  snapshot: AssetMtimeMap,
  change: OwnAssetSetChange,
): void {
  for (const [path, mtime] of Object.entries(change.removed)) {
    if (path in snapshot && snapshot[path] === mtime) delete snapshot[path];
  }
  for (const [path, mtime] of Object.entries(change.added)) {
    if (!(path in snapshot)) snapshot[path] = mtime;
  }
}

export function diffAssetMtimes(
  previous: AssetMtimeMap,
  next: AssetMtimeMap,
): AssetMtimeDiff {
  const changedPaths: string[] = [];
  const addedPaths: string[] = [];
  const removedPaths: string[] = [];
  for (const path of Object.keys(next)) {
    if (!(path in previous)) {
      addedPaths.push(path);
    } else if (previous[path] !== next[path]) {
      changedPaths.push(path);
    }
  }
  for (const path of Object.keys(previous)) {
    if (!(path in next)) {
      removedPaths.push(path);
    }
  }
  changedPaths.sort();
  addedPaths.sort();
  removedPaths.sort();
  return { changedPaths, addedPaths, removedPaths };
}

export function classifyExternalChanges(input: {
  previousAssets: AssetMtimeMap;
  nextAssets: AssetMtimeMap;
  previousProjectJsonMtime: number | null;
  nextProjectJsonMtime: number | null;
  openDocs: ReadonlyArray<{ path: string; dirty: boolean }>;
}): ExternalChangeClassification {
  const diff = diffAssetMtimes(input.previousAssets, input.nextAssets);
  const changedPaths = [
    ...diff.changedPaths,
    ...diff.addedPaths,
    ...diff.removedPaths,
  ];
  const projectJsonChanged =
    input.previousProjectJsonMtime !== input.nextProjectJsonMtime;
  // An open document's file deleted on disk changed under it too.
  const touched = new Set([...diff.changedPaths, ...diff.removedPaths]);
  const dirtyChangedPaths = input.openDocs
    .filter((doc) => doc.dirty && touched.has(doc.path))
    .map((doc) => doc.path);
  const cleanChangedPaths = input.openDocs
    .filter((doc) => !doc.dirty && touched.has(doc.path))
    .map((doc) => doc.path);

  let kind: ExternalChangeKind = "none";
  if (
    projectJsonChanged ||
    changedPaths.length >= MANY_EXTERNAL_CHANGES
  ) {
    kind = "reload-project";
  } else if (dirtyChangedPaths.length > 0) {
    kind = "dirty-disk";
  } else if (cleanChangedPaths.length > 0) {
    kind = "reload-clean";
  }

  return {
    kind,
    changedPaths: diff.changedPaths,
    dirtyChangedPaths,
    cleanChangedPaths,
  };
}
