import { caseOnlyNameMessage, CODE_ASSET_TYPE, foldNameCase, portablePathError, SourceRevisionChangedError, type PendingWrites, type ProjectStorage } from "@haptic/core";
import { readCodeSource } from "./code-asset-files";
import { codeHeaderWithSourceReferences } from "./code-asset-references";
import type { BlobStore } from "./blob-store";
import type { ContentRoot } from "./content-root";
import type { HassetHeader } from "./hasset";
import { copyBlobChunks } from "./registry-asset-moves";
import { syncStoredCodeReferences } from "./registry-companions";
import { isWithinFolder, joinRelative, joinRootPath } from "./registry-paths";
import { FOLDER_MARKER_NAME, type IndexedAsset, type RegistryHost } from "./registry-types";
import { copyStorageTree, moveStorageTree, removeMovedTree } from "./storage-move";

/** A file under `folderPath` the index leaves out, described for an error ("it holds …"), or null. */
function unlistedFileIn(host: RegistryHost, rootId: string, folderPath: string): string | null {
  const conflict = [...host.guidConflicts.values()].find((entry) => entry.rootId === rootId && isWithinFolder(entry.path, folderPath));
  if (conflict) return `${conflict.path}, which is not listed because ${conflict.indexedPath} has the same asset id. Remove that file outside the editor first.`;
  const unreadable = [...host.unreadableAssets.values()].find((entry) => entry.rootId === rootId && isWithinFolder(entry.path, folderPath));
  if (unreadable) return `${unreadable.path}, which could not be read (${unreadable.reason}). Fix or remove that file outside the editor first.`;
  return null;
}

/**
 * Why the folder at `fromPath` cannot move or be copied to `toPath`: the first path it or anything in it would get
 * that breaks the portable path rule (`portablePathProblem`), longest first, as a refusal; null when every one fits.
 */
export function portableSubtreeError(host: RegistryHost, fromPath: string, toPath: string): string | null {
  const own = portablePathError(toPath);
  if (own) return own;
  const inside = [...host.byPath.keys(), ...host.knownFolders, ...host.sourceFiles]
    .filter((path) => path !== fromPath && isWithinFolder(path, fromPath))
    .map((path) => `${toPath}${path.slice(fromPath.length)}`)
    .sort((a, b) => b.length - a.length);
  for (const path of inside) {
    const error = portablePathError(path);
    if (error) return error;
  }
  return null;
}

/** Why the folder cannot be deleted: the recursive remove would also delete a file the index does not show. Null when it can. */
export function folderDeleteError(host: RegistryHost, rootId: string, folderPath: string): string | null {
  const hidden = unlistedFileIn(host, rootId, folderPath);
  return hidden ? `Cannot delete ${folderPath}: it holds ${hidden}` : null;
}

export async function deleteFolderUnlocked(host: RegistryHost, rootId: string, relativeFolder: string): Promise<void> {
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  const storage = host.storageOf(root);
  const folderPath = joinRootPath(root, relativeFolder);
  const refusal = folderDeleteError(host, rootId, folderPath);
  if (refusal) throw new Error(refusal);
  for (const asset of [...host.byGuid.values()]) {
    if (asset.rootId === rootId && isWithinFolder(asset.path, folderPath)) {
      await host.deleteAssetUnlocked(asset.header.guid);
    }
  }
  // Deleted meanwhile, here or by another program: what was asked for is so, as with an asset.
  if (await storage.exists(folderPath)) await storage.remove(folderPath);
  for (const known of [...host.knownFolders]) {
    if (isWithinFolder(known, folderPath)) {
      host.removeKnownFolder(known);
    }
  }
  relocateSourceFiles(host, folderPath, null);
}

/** Code sources under `from` moved with their folder to `to`, or were removed with it (`to` null). */
function relocateSourceFiles(host: RegistryHost, from: string, to: string | null): void {
  for (const path of [...host.sourceFiles]) {
    if (!isWithinFolder(path, from)) continue;
    host.noteCompanion(path, false);
    if (to !== null) host.noteCompanion(`${to}${path.slice(from.length)}`, true);
  }
}

export async function createFolderUnlocked(host: RegistryHost, rootId: string, relativeFolder: string): Promise<void> {
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  const folderPath = joinRootPath(root, relativeFolder);
  if (!relativeFolder.replace(/^\/+|\/+$/g, "")) {
    throw new Error("Cannot create the assets root folder");
  }
  const conflict = `Folder already exists: ${folderPath}`;
  if (host.knownFolders.has(folderPath)) throw new Error(conflict);
  return host.withReservedPath(folderPath, conflict, () => writeCreatedFolder(host, root, folderPath, conflict));
}

export async function writeCreatedFolder(host: RegistryHost, root: ContentRoot, folderPath: string, conflict: string): Promise<void> {
  const storage = host.storageOf(root);
  if (await storage.exists(folderPath)) throw new Error(conflict);
  await storage.mkdir(folderPath, true);
  try {
    await storage.writeText(
      `${folderPath}/${FOLDER_MARKER_NAME}`,
      "# Haptic folder marker\n",
    );
  } catch (error) {
    // Left there, the folder would refuse the next try. A file another operation wrote into it meanwhile keeps it.
    try {
      if ((await storage.readdir(folderPath)).every(({ name }) => name === FOLDER_MARKER_NAME)) await storage.remove(folderPath);
    } catch { /* The write's own failure is the one to report. */ }
    throw error;
  }
  host.addKnownFolder(folderPath);
  // Ensure parent folders are visible even without their own markers.
  let parent = folderPath.includes("/")
    ? folderPath.slice(0, folderPath.lastIndexOf("/"))
    : "";
  while (parent && parent.startsWith(root.pathPrefix)) {
    host.addKnownFolder(parent);
    if (parent === root.pathPrefix) break;
    parent = parent.includes("/")
      ? parent.slice(0, parent.lastIndexOf("/"))
      : "";
  }
}

export async function moveFolderUnlocked(host: RegistryHost, rootId: string, relativeFolder: string, newParentRelative: string, newName: string | undefined, targetRootId: string): Promise<void> {
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  if (targetRootId !== rootId) {
    return moveFolderAcrossRoots(host, root, host.getRootOrThrow(targetRootId), relativeFolder, newParentRelative, newName);
  }
  const storage = host.storageOf(root);
  const fromPath = joinRootPath(root, relativeFolder);
  const currentName = relativeFolder.includes("/")
    ? relativeFolder.slice(relativeFolder.lastIndexOf("/") + 1)
    : relativeFolder;
  const folderName = newName?.trim() || currentName;
  const toRelative = joinRelative(newParentRelative, folderName);
  const toPath = joinRootPath(root, toRelative);
  if (fromPath === toPath) return;
  if (isWithinFolder(toPath, fromPath)) {
    throw new Error("Cannot move a folder into itself");
  }
  if (!host.knownFolders.has(fromPath) && !(await storage.exists(fromPath))) {
    throw new Error(`The folder ${relativeFolder} is no longer in the project. Refresh the Content Browser and try again.`);
  }
  // Folder names keep their case as typed, but two that differ only by case are one folder on macOS, Windows and iOS.
  const folded = foldNameCase(toPath);
  const holder = folded === foldNameCase(fromPath) ? undefined : [...host.knownFolders].find((folder) => foldNameCase(folder) === folded);
  if (holder !== undefined) {
    throw new Error(holder === toPath ? `Folder already exists: ${toPath}` : caseOnlyNameMessage("folder", holder.slice(holder.lastIndexOf("/") + 1)));
  }
  const portable = portableSubtreeError(host, fromPath, toPath);
  if (portable) throw new Error(portable);

  const assets = [...host.byGuid.values()].filter(
    (asset) =>
      asset.rootId === rootId && isWithinFolder(asset.path, fromPath),
  );
  const relocate = (path: string) => isWithinFolder(path, fromPath) ? `${toPath}${path.slice(fromPath.length)}` : path;
  const held = await takePendingFiles(storage, host.pendingOf(root), fromPath);
  let folders: string[];
  try {
    folders = await host.notedMove({ kind: "folder", name: currentName, from: fromPath, to: toPath }, [storage], (id) => moveStorageTree(storage, fromPath, toPath, id));
  } catch (error) {
    held.restore((path) => path);
    throw error;
  }
  held.restore(relocate);
  relocateSourceFiles(host, fromPath, toPath);
  // The moved files' own times, which the next scan reads too.
  const mtimes = new Map<string, number | null>();
  for (const asset of assets) mtimes.set(asset.path, await host.statMtime(storage, relocate(asset.path)));
  const movedAssets: IndexedAsset[] = [];
  for (const asset of assets) {
    const path = relocate(asset.path);
    host.byPath.delete(asset.path);
    // A locator names the old path; the next read resolves the moved file.
    const moved = { ...asset, path, locator: undefined, scanned: undefined, mtime: mtimes.get(asset.path) ?? null };
    host.byGuid.set(asset.header.guid, moved);
    host.byPath.set(path, moved);
    movedAssets.push(moved);
  }
  host.reportOwnSetChange(assets, movedAssets);
  host.repathUnlistedFiles(relocate);
  if (assets.length > 0) host.changed();
  await indexMovedCodeAssets(host, root.id, storage, host.blobsOf(root), assets.map((asset) => ({ asset, path: relocate(asset.path) })));
  for (const folder of [...host.knownFolders]) {
    if (isWithinFolder(folder, fromPath)) host.removeKnownFolder(folder);
  }
  for (const folder of folders) host.addKnownFolder(folder ? `${toPath}/${folder}` : toPath);
}

/**
 * A folder move into another root: the blob chunks of every listed asset
 * in the folder are verified and written to the target root's blob store,
 * then the whole tree (markers and unlisted files included) is copied and
 * the source removed. Guids stay unchanged. A failed copy removes the
 * partial destination and leaves the source as it was.
 */
async function moveFolderAcrossRoots(host: RegistryHost, source: ContentRoot, target: ContentRoot, relativeFolder: string, newParentRelative: string, newName?: string): Promise<void> {
  host.assertWritable(target);
  const relative = relativeFolder.replace(/^\/+|\/+$/g, "");
  if (!relative) throw new Error("Cannot move the assets root folder");
  const fromPath = joinRootPath(source, relative);
  const folderName = newName?.trim() || relative.slice(relative.lastIndexOf("/") + 1);
  const toPath = joinRootPath(target, joinRelative(newParentRelative, folderName));
  // The copy would carry an unlisted file: one whose guid another file holds, or one that cannot be read.
  const hidden = unlistedFileIn(host, source.id, fromPath);
  if (hidden) throw new Error(`Cannot move ${fromPath} to another content root: it holds ${hidden}`);
  const sourceStorage = host.storageOf(source);
  const targetStorage = host.storageOf(target);
  if (!host.knownFolders.has(fromPath) && !(await sourceStorage.exists(fromPath))) {
    throw new Error(`The folder ${relativeFolder} is no longer in the project. Refresh the Content Browser and try again.`);
  }
  if (host.isPathReserved(toPath) || host.knownFolders.has(toPath) || await targetStorage.exists(toPath)) {
    throw new Error(`The folder cannot go to ${toPath}: something of that name is already there. Choose another name or folder.`);
  }
  const portable = portableSubtreeError(host, fromPath, toPath);
  if (portable) throw new Error(portable);
  const assets = [...host.byGuid.values()].filter(
    (asset) => asset.rootId === source.id && isWithinFolder(asset.path, fromPath),
  );
  const sourceBlobs = host.blobsOf(source);
  const targetBlobs = host.blobsOf(target);
  const headers = new Map<string, HassetHeader>();
  for (const asset of assets) {
    const header = await copyBlobChunks(await sourceStorage.readBinary(asset.path), sourceBlobs, targetBlobs);
    if (header.guid !== asset.header.guid) {
      throw new SourceRevisionChangedError(`"${asset.header.name}" changed on disk before it could be moved. Try the move again.`);
    }
    // Indexed at once with the names its members show; the source is read again after the move.
    headers.set(asset.path, codeHeaderWithSourceReferences(header, null));
  }
  const relocate = (path: string) => isWithinFolder(path, fromPath) ? `${toPath}${path.slice(fromPath.length)}` : path;
  // Unsaved assets stay unsaved when the target root holds pending writes; otherwise the copy writes them.
  const targetPending = host.pendingOf(target);
  const held = targetPending
    ? await takePendingFiles(sourceStorage, host.pendingOf(source), fromPath)
    : { restore: () => {} };
  let folders: string[];
  try {
    folders = await host.notedMove({ kind: "folder", name: folderName, from: fromPath, to: toPath }, [sourceStorage, targetStorage], async () => {
      let copied: string[];
      try {
        copied = await copyStorageTree(sourceStorage, fromPath, toPath, targetStorage);
      } catch (error) {
        try { await targetStorage.remove(toPath); } catch { /* The source is intact; a leftover copy is only clutter. */ }
        throw error;
      }
      await removeMovedTree(sourceStorage, fromPath, targetStorage, toPath);
      return copied;
    });
  } catch (error) {
    held.restore((path) => path);
    throw error;
  }
  held.restore(relocate, targetPending ?? undefined);
  relocateSourceFiles(host, fromPath, toPath);
  for (const asset of assets) {
    const path = relocate(asset.path);
    host.indexHeader(target.id, path, headers.get(asset.path)!, false, await host.statMtime(targetStorage, path));
  }
  host.repathUnlistedFiles(relocate);
  await indexMovedCodeAssets(host, target.id, targetStorage, targetBlobs, assets.map((asset) => ({ asset, path: relocate(asset.path) })));
  for (const folder of [...host.knownFolders]) {
    if (isWithinFolder(folder, fromPath)) host.removeKnownFolder(folder);
  }
  for (const folder of folders) host.addKnownFolder(folder ? `${toPath}/${folder}` : toPath);
}

/**
 * Re-indexes the Code assets a folder move relocated from their `.ts` as it is now (an edit made outside the editor
 * since the last write included), rewriting a stored reference copy that differs, as a single asset's move does.
 */
async function indexMovedCodeAssets(
  host: RegistryHost,
  rootId: string,
  storage: ProjectStorage,
  blobs: BlobStore,
  moved: ReadonlyArray<{ asset: { header: HassetHeader }; path: string }>,
): Promise<void> {
  for (const { asset, path } of moved) {
    if (asset.header.type !== CODE_ASSET_TYPE) continue;
    const source = (await readCodeSource(storage, path))?.source ?? null;
    const stored = await syncStoredCodeReferences(storage, blobs, path, await storage.readBinary(path), source);
    host.indexHeader(rootId, path, codeHeaderWithSourceReferences(stored, source), false, await host.statMtime(storage, path));
  }
}

/**
 * Takes the unsaved files under `folder` out of `pending`, so a tree move or
 * copy on disk neither writes them nor finds them; `restore` holds them again
 * at `relocate(path)` (in `into`, else where they were).
 */
async function takePendingFiles(storage: ProjectStorage, pending: PendingWrites | null, folder: string): Promise<{ restore: (relocate: (path: string) => string, into?: PendingWrites) => void }> {
  const paths = pending?.pendingPaths().filter((path) => isWithinFolder(path, folder)) ?? [];
  if (!pending || paths.length === 0) return { restore: () => {} };
  const files = await Promise.all(paths.map(async (path) => [path, await storage.readBinary(path)] as const));
  pending.discard(paths);
  return {
    restore: (relocate, into = pending) => {
      for (const [path, bytes] of files) into.stage(relocate(path), bytes);
    },
  };
}
