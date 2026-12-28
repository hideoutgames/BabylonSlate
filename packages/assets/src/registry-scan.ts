import { codeAssetPathForSource, codeSourcePathFor, isCodeAssetPath, isStorageNotFound, SourceRevisionChangedError, type ProjectStorageReader } from "@haptic/core";
import { combinedCodeMtime, headerFollowingCodeSource } from "./registry-companions";
import { createReadAhead } from "./bounded-concurrency";
import type { ContentRoot } from "./content-root";
import { isModelSourceFileName } from "./model-source-file";
import { readAssetCatalog, UnreadableAssetError } from "./payload-loader";
import { FILE_STAMP_SETTLE_MS, FOLDER_MARKER_NAME, type FileStamp, type RegistryHost } from "./registry-types";
import { STORAGE_MOVE_BACKUP_PREFIX } from "./storage-move";

/** Header reads requested at once within a run of files while a root is scanned (a folder being walked has one such run active). */
const SCAN_CATALOG_READS = 8;

const BLOBS_DIR_NAME = ".blobs";

/** Index the asset files and folders of `root` under `dir`, walking each subfolder in turn. */
export async function walkRoot(host: RegistryHost, root: ContentRoot, dir: string, storage: ProjectStorageReader): Promise<void> {
  const listedAt = Date.now();
  let entries;
  try {
    entries = await storage.readdir(dir);
  } catch (error) {
    // Missing (a root without content yet, or a folder removed since its
    // parent was listed) is empty. Any other failure fails the scan.
    if (isStorageNotFound(error)) return;
    throw error;
  }
  // The header reads of a run of files overlap (bounded), but each result is consumed in
  // directory order. Guid-conflict resolution (the first indexed file keeps a shared guid),
  // folder registration and the first scan error therefore stay those of a serial scan.
  // A run ends at a subfolder that will be walked: reads never start ahead across that walk,
  // so a header is not read long before it is indexed (a `reindexPath` in between would
  // otherwise be overwritten by the older header).
  const slots: Array<{ run: string[]; index: number }> = [];
  const sizes = new Map<string, number | null | undefined>();
  let run: string[] = [];
  for (const entry of entries) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDir) {
      if (!(entry.name === BLOBS_DIR_NAME || entry.name.startsWith(STORAGE_MOVE_BACKUP_PREFIX))) run = [];
    } else if (entry.name !== FOLDER_MARKER_NAME && path.endsWith(".hasset")) {
      run.push(path);
      sizes.set(path, entry.size);
      slots.push({ run, index: run.length - 1 });
    }
  }
  // Code sources (`<Name>.ts`) are companions, never indexed; a Code asset's mtime folds in its source's.
  const sourceMtimes = new Map<string, number | null>();
  for (const entry of entries) {
    const path = `${dir}/${entry.name}`;
    // Model files another app keeps here are no assets either: their Models follow them (`model-source-file.ts`).
    if (!entry.isDir && !root.readOnly && isModelSourceFileName(entry.name)) {
      host.noteModelFile({ rootId: root.id, path, size: entry.size ?? null, mtime: entry.mtime ?? null });
    }
    if (!entry.isDir && codeAssetPathForSource(path)) {
      sourceMtimes.set(path, entry.mtime ?? null);
      host.noteCompanion(path, true);
    }
  }
  const scannedMtime = (path: string, mtime: number | null): number | null => {
    if (!isCodeAssetPath(path)) return mtime;
    const source = codeSourcePathFor(path);
    if (!sourceMtimes.has(source)) {
      host.noteCompanion(source, false);
      return combinedCodeMtime(mtime, undefined);
    }
    return combinedCodeMtime(mtime, sourceMtimes.get(source) ?? null);
  };
  // What the listing says of each file a later scan may compare by it. A Code asset's catalog also follows its `.ts`.
  const stamps = new Map<string, FileStamp>();
  for (const { name, size, mtime } of entries) {
    const path = `${dir}/${name}`;
    if (typeof size === "number" && typeof mtime === "number" && listedAt - mtime >= FILE_STAMP_SETTLE_MS && sizes.has(path) && !isCodeAssetPath(path)) stamps.set(path, { size, mtime });
  }
  const readCatalog = createReadAhead(SCAN_CATALOG_READS, async (path: string) => {
    const stamp = stamps.get(path);
    return (stamp && host.previousCatalog(root, path, stamp)) ?? readScannedCatalog(host, storage, path, sizes.get(path));
  });
  let nextSlot = 0;
  try {
    for (const entry of entries) {
      // A remount of this id replaced the root: its own scan indexes the folder.
      if (host.roots.get(root.id) !== root) break;
      const path = `${dir}/${entry.name}`;
      if (entry.isDir) {
        if (entry.name === BLOBS_DIR_NAME || entry.name.startsWith(STORAGE_MOVE_BACKUP_PREFIX)) continue;
        host.addKnownFolder(path);
        await walkRoot(host, root, path, storage);
        continue;
      }
      if (entry.name === FOLDER_MARKER_NAME) {
        host.addKnownFolder(dir);
        continue;
      }
      if (!path.endsWith(".hasset")) continue;
      const slot = slots[nextSlot++]!;
      let catalog;
      try {
        catalog = await readCatalog(slot.run, slot.index);
      } catch (error) {
        // Deleted or moved since its folder was listed.
        if (isStorageNotFound(error) && !(await storage.exists(path))) continue;
        if (!(error instanceof UnreadableAssetError)) throw error;
        if (host.roots.get(root.id) !== root) break;
        // One broken file (empty, cut short, a Git LFS pointer) must not hide the rest of the project.
        host.unreadableAssets.set(path, { rootId: root.id, path, reason: error.reason });
        host.changed();
        continue;
      }
      if (!catalog) continue;
      const { header, locator } = catalog;
      if (host.roots.get(root.id) !== root) break;
      const indexed = host.byGuid.get(header.guid);
      if (indexed && !indexed.placeholder && indexed.path !== path) {
        // A second file with an indexed guid (a copy made outside the editor)
        // must not evict the first one's entry; it is recorded instead.
        host.guidConflicts.set(path, { rootId: root.id, path, guid: header.guid, indexedPath: indexed.path });
        host.changed();
        continue;
      }
      host.indexScannedHeader(root.id, path, header, scannedMtime(path, entry.mtime ?? null), locator, stamps.get(path));
    }
  } finally {
    // Reads left running must not outlive the scan: the read scope ends when it returns.
    await readCatalog.settle();
  }
}

/**
 * A save can land between a scan's bounded header reads; read that file again once it is done. Null for a file that the
 * registry this scan is for has written itself since: its own entry stays, whatever the scan reads.
 */
async function readScannedCatalog(host: RegistryHost, storage: ProjectStorageReader, path: string, sizeHint: number | null | undefined) {
  for (let attempt = 1; ; attempt++) {
    // The listing's size is a hint for the first attempt only: a retry follows a change.
    try {
      const catalog = await readAssetCatalog(storage, path, {}, attempt === 1 ? sizeHint : undefined);
      return { ...catalog, header: await headerFollowingCodeSource(storage, path, catalog.header) };
    }
    catch (error) {
      // Gone though it is there: another file took its place meanwhile. Some hosts also report one they cannot open so.
      const replaced = isStorageNotFound(error) && await storage.exists(path);
      // Unreadable now, it may be an asset that is being created, whose file a browser makes empty first.
      if (!(replaced || error instanceof SourceRevisionChangedError || error instanceof UnreadableAssetError)) throw error;
      if (await host.scannedWriteSettled(path)) return null;
      if (error instanceof UnreadableAssetError) throw error;
      if (attempt === 3) throw error;
    }
  }
}
