import { CODE_ASSET_TYPE, codeSourcePathFor, isCodeAssetPath, isStorageNotFound, type PendingWrites, type ProjectStorage, type ProjectStorageReader } from "@haptic/core";
import { readCodeSource } from "./code-asset-files";
import { withCodeSourceReferences } from "./code-asset-references";
import type { HassetHeader } from "./hasset";
import type { RegistryHost } from "./registry-types";
import { moveStorageFile } from "./storage-move";

/**
 * Companion files: plain files that belong to one asset and travel with it. A Code asset's `.ts`
 * source (`<Name>.ts` beside `<Name>.code.hasset`) is the only kind. The registry never indexes a
 * companion; every file operation on the asset carries it (create, rename, move, duplicate, delete;
 * folder moves and deletes carry it with the tree).
 */
export function companionPathFor(assetPath: string): string | null {
  return isCodeAssetPath(assetPath) ? codeSourcePathFor(assetPath) : null;
}

/**
 * Refuses a destination whose companion path already holds a file (a stray `.ts` the user keeps
 * there), with the operation's usual "already exists" message, before anything is written.
 */
export async function assertCompanionFree(storage: ProjectStorage, assetPath: string, conflict: (path: string) => string): Promise<void> {
  const companion = companionPathFor(assetPath);
  if (companion && await storage.exists(companion)) throw new Error(conflict(companion));
}

/** The companion's bytes, or null when it is missing (a broken Code asset carries nothing). */
export async function readCompanion(storage: ProjectStorage, assetPath: string): Promise<Uint8Array | null> {
  const companion = companionPathFor(assetPath);
  if (!companion) return null;
  try {
    return await storage.readBinary(companion);
  } catch (error) {
    if (isStorageNotFound(error)) return null;
    throw error;
  }
}

/**
 * Moves an asset's companion to sit beside `newAssetPath`, before the asset file itself moves. An
 * unsaved companion moves in memory; a missing one is skipped.
 */
export async function moveCompanion(
  host: RegistryHost,
  from: { storage: ProjectStorage; pending: PendingWrites | null; assetPath: string },
  to: { storage: ProjectStorage; pending: PendingWrites | null; assetPath: string },
): Promise<void> {
  const source = companionPathFor(from.assetPath);
  const target = companionPathFor(to.assetPath);
  if (!source || !target || source === target) return;
  const bytes = await readCompanion(from.storage, from.assetPath);
  if (!bytes) return;
  if (from.pending?.isPending(source) && to.pending) {
    to.pending.stage(target, bytes);
    from.pending.discard([source]);
  } else if (to.storage === from.storage) {
    await moveStorageFile(from.storage, source, target, bytes);
  } else {
    await to.storage.writeBinary(target, bytes);
    await from.storage.remove(source);
  }
  host.noteCompanion(source, false);
  host.noteCompanion(target, true);
}

/** Writes a copy of an asset's companion beside `copyAssetPath` (unsaved when `pending`), before the copy itself. */
export async function copyCompanion(
  host: RegistryHost,
  from: { storage: ProjectStorage; assetPath: string },
  to: { storage: ProjectStorage; pending: PendingWrites | null; assetPath: string },
): Promise<void> {
  const target = companionPathFor(to.assetPath);
  if (!target) return;
  const bytes = await readCompanion(from.storage, from.assetPath);
  if (!bytes) return;
  if (to.pending) to.pending.stage(target, bytes);
  else await to.storage.writeBinary(target, bytes);
  host.noteCompanion(target, true);
}

/** Removes an asset's companion after the asset file is gone; a missing one is already removed. */
export async function removeCompanion(host: RegistryHost, storage: ProjectStorage, assetPath: string): Promise<void> {
  const companion = companionPathFor(assetPath);
  if (!companion) return;
  try {
    await storage.remove(companion);
  } catch (error) {
    if (!isStorageNotFound(error)) throw error;
  }
  host.noteCompanion(companion, false);
}

/**
 * A Code asset's mtime from its two files: the later one's, so an edit to either is a change. With the `.ts`
 * missing (`sourceMtime` undefined) half a millisecond is added, so deleting or restoring the source alone is a
 * change too, even when the `.code.hasset` is the newer file.
 */
export function combinedCodeMtime(mtime: number | null, sourceMtime: number | null | undefined): number | null {
  if (sourceMtime === undefined) return mtime === null ? null : mtime + 0.5;
  return mtime === null ? sourceMtime : sourceMtime === null ? mtime : Math.max(mtime, sourceMtime);
}

/**
 * A Code asset's header as the registry indexes it: its dependencies follow the references its `.ts` names now
 * (`withCodeSourceReferences`), so editing the file outside the editor changes them at the next scan. Every other
 * header, and a Code asset whose `.ts` is missing, is returned as read.
 */
export async function headerFollowingCodeSource(storage: ProjectStorageReader, path: string, header: HassetHeader): Promise<HassetHeader> {
  if (!isCodeAssetPath(path) || header.type !== CODE_ASSET_TYPE) return header;
  const source = await readCodeSource(storage, path);
  return source ? withCodeSourceReferences(header, source.source) : header;
}
