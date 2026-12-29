import { CODE_ASSET_TYPE, codeSourcePathFor, foldNameCase, isCodeAssetPath, isStorageNotFound, type PendingWrites, type ProjectStorage, type ProjectStorageReader } from "@haptic/core";
import type { BlobStore } from "./blob-store";
import { decodeCodeSource, readCodeSource } from "./code-asset-files";
import { CODE_REFERENCES_META, codeAssetReferences, codeHeaderWithSourceReferences, sameCodeReferences, storedCodeReferences } from "./code-asset-references";
import { decodeHasset, encodeHasset, readHassetHeader, type ChunkInput, type HassetHeader } from "./hasset";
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

type CompanionPlace = { storage: ProjectStorage; pending: PendingWrites | null; assetPath: string };

/**
 * Moves an asset with its companion, which sits beside `to` before `moveAsset` runs and leaves its old place after:
 * a move that fails or is cut short leaves the asset with its source, at worst with a stray copy of it. `bytes` are the
 * companion's as the caller read them (`readCompanion`), the same bytes its dependencies were taken from; a missing
 * one (null) is skipped. An unsaved companion moves in memory. `id` is the move's (`RegistryHost.notedMove`).
 */
export async function withMovedCompanion<T>(host: RegistryHost, from: CompanionPlace, to: CompanionPlace, bytes: Uint8Array | null, moveAsset: () => Promise<T>, id?: string): Promise<T> {
  const source = companionPathFor(from.assetPath);
  const target = companionPathFor(to.assetPath);
  if (!source || !target || source === target || !bytes) return moveAsset();
  const inMemory = from.pending?.isPending(source) && to.pending ? { from: from.pending, to: to.pending } : null;
  // Two names that are one file on some hosts have no place for a copy beside each other.
  const sameFile = !inMemory && to.storage === from.storage && foldNameCase(source) === foldNameCase(target);
  if (inMemory) inMemory.to.stage(target, bytes);
  else if (sameFile) await moveStorageFile(from.storage, source, target, bytes, bytes, id);
  else await to.storage.writeBinary(target, bytes);
  let moved: T;
  try {
    moved = await moveAsset();
  } catch (error) {
    if (inMemory) inMemory.to.discard([target]);
    else await (sameFile ? moveStorageFile(from.storage, target, source, bytes, bytes, id) : to.storage.remove(target))
      .catch(() => { /* The asset's own failure is the one to report. */ });
    throw error;
  }
  if (inMemory) inMemory.from.discard([source]);
  else if (!sameFile) {
    try { await from.storage.remove(source); }
    // The asset has moved with its source: a stray copy of that is no reason to fail.
    catch { host.noteCompanion(target, true); return moved; }
  }
  host.noteCompanion(source, false);
  host.noteCompanion(target, true);
  return moved;
}

/**
 * Writes a companion, `bytes` (null: nothing to write), beside `to` (unsaved when `pending`), before `writeAsset` writes
 * the asset it belongs to, and removes it where that fails.
 */
export async function withNewCompanion<T>(host: RegistryHost, to: CompanionPlace, bytes: Uint8Array | null, writeAsset: () => Promise<T>): Promise<T> {
  const target = companionPathFor(to.assetPath);
  if (!target || !bytes) return writeAsset();
  if (to.pending) to.pending.stage(target, bytes);
  else await to.storage.writeBinary(target, bytes);
  host.noteCompanion(target, true);
  try { return await writeAsset(); }
  catch (error) {
    if (to.pending) to.pending.discard([target]);
    else await to.storage.remove(target).catch(() => { /* The asset's own failure is the one to report. */ });
    host.noteCompanion(target, false);
    throw error;
  }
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
 * A header as the registry indexes it. A Code asset's dependencies follow the references its `.ts` names now
 * (`codeHeaderWithSourceReferences`), so an edit of the file outside the editor changes them at the next scan,
 * re-index or file operation; with the `.ts` missing, the references stored at the last write stand in. Every other
 * header is returned as read. Every registry path that (re)indexes a header goes through here or through
 * `codeHeaderWithSourceReferences` with the source bytes it carries.
 */
export async function headerFollowingCodeSource(storage: ProjectStorageReader, path: string, header: HassetHeader): Promise<HassetHeader> {
  if (!isCodeAssetPath(path) || header.type !== CODE_ASSET_TYPE) return header;
  const source = await readCodeSource(storage, path);
  return codeHeaderWithSourceReferences(header, source?.source ?? null);
}

/** The source text of companion bytes (`readCompanion`), or null for a missing companion. */
export function companionSource(bytes: Uint8Array | null): string | null {
  return bytes ? decodeCodeSource(bytes) : null;
}

/**
 * `header` (a header about to be written) with its stored source references (`CODE_REFERENCES_META`) those of
 * `source`, the `.ts` text the asset carries, so the stored copy a missing `.ts` falls back on never disagrees with
 * the file. Not a Code header, or no source (missing), returns `header`.
 */
export function withStoredCodeReferences<T extends Pick<HassetHeader, "type" | "payload">>(header: T, source: string | null): T {
  if (header.type !== CODE_ASSET_TYPE || source === null) return header;
  const references = codeAssetReferences(source);
  if (sameCodeReferences(storedCodeReferences(header), references)) return header;
  return { ...header, payload: { ...header.payload, [CODE_REFERENCES_META]: references } };
}

/**
 * Rewrites the Code asset file at `path` (its current bytes `fileBytes`) when its stored source references differ
 * from `source`, the `.ts` text beside it now (an edit made outside the editor since its last write), so stored copy
 * and index agree after a move. A pending file stays pending (the storage's overlay). Returns the header stored now.
 */
export async function syncStoredCodeReferences(
  storage: ProjectStorage,
  blobs: BlobStore,
  path: string,
  fileBytes: Uint8Array,
  source: string | null,
): Promise<HassetHeader> {
  const header = readHassetHeader(fileBytes);
  if (withStoredCodeReferences(header, source) === header) return header;
  const decoded = await decodeHasset(fileBytes, (sha256) => blobs.readBlob(sha256));
  const chunks: ChunkInput[] = decoded.header.chunks.flatMap((entry) => {
    const data = decoded.chunks.get(entry.id);
    return data ? [{ id: entry.id, kind: entry.kind, mime: entry.mime, data }] : [];
  });
  const { chunks: _entries, ...rest } = decoded.header;
  void _entries;
  const encoded = await encodeHasset({
    header: withStoredCodeReferences(rest, source),
    chunks,
    writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
  });
  await storage.writeBinary(path, encoded);
  return readHassetHeader(encoded);
}
