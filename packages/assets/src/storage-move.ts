import { StorageNotFoundError, type ProjectStorage } from "@haptic/core";
import { newAssetGuid } from "./guid";

export const STORAGE_MOVE_BACKUP_PREFIX = ".haptic-move-";

/** Resolve the spelling on disk before deciding whether two existing paths alias. */
async function storedPath(storage: ProjectStorage, path: string): Promise<string> {
  let parent = "";
  for (const segment of path.split("/")) {
    const entries = await storage.readdir(parent || ".");
    const entry = entries.find((item) => item.name === segment) ??
      entries.find((item) => item.name.toLowerCase() === segment.toLowerCase());
    if (!entry) throw new StorageNotFoundError(path);
    parent = parent ? `${parent}/${entry.name}` : entry.name;
  }
  return parent;
}

async function targetAliasesSource(storage: ProjectStorage, from: string, to: string): Promise<boolean> {
  if (!(await storage.exists(to))) return false;
  if (await storedPath(storage, from) === await storedPath(storage, to)) return true;
  throw new Error(`A file is already at ${to}. Choose another name or folder.`);
}

/** Where the move `id` keeps what is at `path` while a name that is the same file there makes room; a Code asset's `.ts` has its own. */
export function moveBackupPath(path: string, id: string): string {
  const slash = path.lastIndexOf("/");
  return `${slash < 0 ? "" : path.slice(0, slash + 1)}${STORAGE_MOVE_BACKUP_PREFIX}${id}${path.endsWith(".ts") ? ".ts" : ""}`;
}

async function removeBackup(storage: ProjectStorage, path: string): Promise<void> {
  try { await storage.remove(path); } catch { /* A retained backup must not undo a successful move. */ }
}

/**
 * Copy before removing the source, including empty directories and unindexed
 * files. `target` receives the copy when it is another storage. `skip` leaves
 * out an entry by its path in `from`, a folder with everything in it.
 */
export async function copyStorageTree(storage: ProjectStorage, from: string, to: string, target: ProjectStorage = storage, skip?: (relative: string) => boolean): Promise<string[]> {
  const folders: string[] = [];
  async function walk(relative: string): Promise<void> {
    const source = relative ? `${from}/${relative}` : from;
    const destination = relative ? `${to}/${relative}` : to;
    const entries = await storage.readdir(source);
    await target.mkdir(destination, true);
    folders.push(relative);
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (skip?.(child)) continue;
      if (entry.isDir) await walk(child);
      else await target.writeBinary(`${to}/${child}`, await storage.readBinary(`${from}/${child}`));
    }
  }
  await walk("");
  return folders;
}

/**
 * The last step of a file's move, once its copy is written: removes the source. Where that fails the copy goes again,
 * so the project keeps one file and the move can be tried again; it stays only while the source cannot be looked for.
 */
export async function removeMovedFile(source: ProjectStorage, from: string, target: ProjectStorage, to: string): Promise<void> {
  try { await source.remove(from); }
  catch (error) {
    if (!(await source.exists(from).catch(() => { throw error; }))) return;
    await removeBackup(target, to);
    throw error;
  }
}

export async function filesIn(storage: ProjectStorage, folder: string, relative = ""): Promise<string[]> {
  const files: string[] = [];
  for (const { name, isDir } of await storage.readdir(relative ? `${folder}/${relative}` : folder)) {
    const child = relative ? `${relative}/${name}` : name;
    if (isDir) files.push(...await filesIn(storage, folder, child));
    else files.push(child);
  }
  return files;
}

/** `removeMovedFile` for a folder, whose removal can stop partway: what is gone by then comes back from the copy first. */
export async function removeMovedTree(source: ProjectStorage, from: string, target: ProjectStorage, to: string): Promise<void> {
  try { await source.remove(from); }
  catch (error) {
    const failures: unknown[] = [error];
    try {
      if (!(await source.exists(from))) return;
      const kept = new Set(await filesIn(source, from));
      if ((await filesIn(target, to)).some((file) => !kept.has(file))) await copyStorageTree(target, to, from, source, (relative) => kept.has(relative));
    } catch (restoreError) {
      failures.push(restoreError);
    }
    if (failures.length > 1) throw new AggregateError(failures, `Move failed; the folder is preserved at ${to}`, { cause: error });
    await removeBackup(target, to);
    throw error;
  }
}

/** A portable case-only rename must first vacate the filesystem's existing spelling. */
export async function moveStorageFile(
  storage: ProjectStorage,
  from: string,
  to: string,
  original: Uint8Array,
  replacement = original,
  id = newAssetGuid(),
): Promise<void> {
  const aliases = await targetAliasesSource(storage, from, to);
  if (!aliases) {
    await storage.writeBinary(to, replacement);
    await removeMovedFile(storage, from, storage, to);
    return;
  }
  const backup = moveBackupPath(from, id);
  await storage.writeBinary(backup, original);
  try {
    await storage.remove(from);
    await storage.writeBinary(to, replacement);
  } catch (error) {
    const failures: unknown[] = [error];
    try { await storage.writeBinary(from, original); }
    catch (restoreError) { failures.push(restoreError); }
    if (failures.length > 1)
      throw new AggregateError(failures, `Rename failed; the original is preserved at ${backup}`, { cause: error });
    await removeBackup(storage, backup);
    throw error;
  }
  await removeBackup(storage, backup);
}

export async function moveStorageTree(storage: ProjectStorage, from: string, to: string, id = newAssetGuid()): Promise<string[]> {
  const source = await storedPath(storage, from);
  let ancestor = to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "";
  while (ancestor && !(await storage.exists(ancestor))) {
    ancestor = ancestor.includes("/") ? ancestor.slice(0, ancestor.lastIndexOf("/")) : "";
  }
  if (ancestor) {
    const destinationParent = await storedPath(storage, ancestor);
    if (destinationParent === source || destinationParent.startsWith(`${source}/`)) {
      throw new Error("Cannot move a folder into itself");
    }
  }
  const aliases = await targetAliasesSource(storage, from, to);
  if (!aliases) {
    let folders: string[];
    try { folders = await copyStorageTree(storage, from, to); }
    catch (error) {
      await removeBackup(storage, to);
      throw error;
    }
    await removeMovedTree(storage, from, storage, to);
    return folders;
  }
  const backup = moveBackupPath(from, id);
  let folders: string[];
  try { folders = await copyStorageTree(storage, from, backup); }
  catch (error) { await removeBackup(storage, backup); throw error; }
  try {
    await storage.remove(from);
    await copyStorageTree(storage, backup, to);
  } catch (error) {
    const failures: unknown[] = [error];
    try {
      // A partial destination may still have the old spelling on this host.
      if (await storage.exists(to)) await storage.remove(to);
      await copyStorageTree(storage, backup, from);
    } catch (restoreError) {
      failures.push(restoreError);
    }
    if (failures.length > 1)
      throw new AggregateError(failures, `Move failed; the original is preserved at ${backup}`, { cause: error });
    await removeBackup(storage, backup);
    throw error;
  }
  await removeBackup(storage, backup);
  return folders;
}
