import { CODE_ASSET_TYPE, foldNameCase, isClassAssetType, SourceRevisionChangedError, type PendingWrites, type ProjectStorage } from "@haptic/core";
import { renamedAssetHeader } from "./asset-document";
import type { BlobStore } from "./blob-store";
import { sha256Hex } from "./bytes";
import { decodeHasset, encodeHasset, readHassetHeader, type ChunkInput, type HassetHeader } from "./hasset";
import { contentEntryNameError, joinRootPath, parentPath } from "./registry-paths";
import { assetFileSuffix } from "./unique-names";
import type { FileMove } from "./move-notes";
import type { IndexedAsset, RegistryHost } from "./registry-types";
import { moveStorageFile, removeMovedFile } from "./storage-move";
import { codeHeaderWithSourceReferences } from "./code-asset-references";
import { assertCompanionFree, companionSource, readCompanion, syncStoredCodeReferences, withMovedCompanion, withStoredCodeReferences } from "./registry-companions";

/** An asset move or rename's refusals name the asset as the Content Browser does, never its guid. */
export const MISSING_ASSET = "The asset is no longer in the project. Refresh the Content Browser and try again.";
const takenPath = (asset: IndexedAsset, path: string) =>
  `"${asset.header.name}" cannot go to ${path}: a file of that name is already there. Choose another name or folder.`;

export async function moveAssetUnlocked(host: RegistryHost, guid: string, rootId: string, newRelativePath: string): Promise<IndexedAsset> {
  const asset = host.byGuid.get(guid);
  if (!asset) throw new Error(MISSING_ASSET);
  if (asset.rootId !== rootId) return moveAssetAcrossRoots(host, asset, rootId, newRelativePath);
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  const storage = host.storageOf(root);
  const newPath = joinRootPath(root, newRelativePath);
  if (newPath === asset.path) return asset;
  return host.withReservedPath(newPath, takenPath(asset, newPath), async () => {
    const bytes = await storage.readBinary(asset.path);
    const pending = host.pendingOf(root);
    if (foldNameCase(newPath) !== foldNameCase(asset.path)) {
      await assertCompanionFree(storage, newPath, (path) => takenPath(asset, path));
    }
    const companion = await readCompanion(storage, asset.path);
    await movedAsset(host, asset, { path: newPath, storage, pending }, { from: bytes, to: bytes }, companion);
    host.repathUnlistedFiles((path) => path === asset.path ? newPath : path);
    if (asset.header.type === CODE_ASSET_TYPE) {
      // A Code asset's dependencies are its `.ts`'s as moved, edits made outside the editor included, in the index and the stored copy.
      const source = companionSource(companion);
      const stored = await syncStoredCodeReferences(storage, host.blobsOf(root), newPath, bytes, source);
      return host.indexHeader(rootId, newPath, codeHeaderWithSourceReferences(stored, source), false, await host.statMtime(storage, newPath));
    }
    // The moved file's own time, which the next scan reads too.
    const mtime = await host.statMtime(storage, newPath);
    // Keep inbound refs: guid identity is unchanged, only the storage path moves.
    if (host.byPath.get(asset.path)?.header.guid === guid) host.byPath.delete(asset.path);
    // A locator names the old path; the next read resolves the moved file.
    const moved: IndexedAsset = { ...asset, path: newPath, locator: undefined, scanned: undefined, mtime };
    host.byGuid.set(guid, moved);
    host.byPath.set(newPath, moved);
    host.changed();
    host.reportOwnSetChange([asset], [moved]);
    return moved;
  }, asset.path);
}

/**
 * Move a file into another writable content root, keeping its guid so every
 * reference to it still resolves. The bytes are copied as they are; first
 * every chunk is verified and each blob chunk is written to the target
 * root's blob store, so no blob locator dangles there. Then the copy is
 * written, the source removed and the index entry moved to the new root.
 * Blobs stay in the source store, where other assets may share them.
 */
async function moveAssetAcrossRoots(host: RegistryHost, asset: IndexedAsset, rootId: string, newRelativePath: string): Promise<IndexedAsset> {
  if (asset.placeholder) throw new Error(`"${asset.header.name}" cannot be moved: its file is missing. Restore the file, or delete the asset.`);
  const source = host.getRootOrThrow(asset.rootId);
  const target = host.getRootOrThrow(rootId);
  // A move removes the source file, so both roots must take writes.
  host.assertWritable(source);
  host.assertWritable(target);
  const newPath = joinRootPath(target, newRelativePath);
  const conflict = takenPath(asset, newPath);
  return host.withReservedPath(newPath, conflict, async () => {
    const sourceStorage = host.storageOf(source);
    const targetStorage = host.storageOf(target);
    if (await targetStorage.exists(newPath)) throw new Error(conflict);
    const bytes = await sourceStorage.readBinary(asset.path);
    const header = await copyBlobChunks(bytes, host.blobsOf(source), host.blobsOf(target));
    if (header.guid !== asset.header.guid) {
      throw new SourceRevisionChangedError(`"${asset.header.name}" changed on disk before it could be moved. Try the move again.`);
    }
    await assertCompanionFree(targetStorage, newPath, (path) => takenPath(asset, path));
    const sourcePending = host.pendingOf(source);
    const targetPending = host.pendingOf(target);
    const companion = await readCompanion(sourceStorage, asset.path);
    const move = () => withMovedCompanion(host, { storage: sourceStorage, pending: sourcePending, assetPath: asset.path },
      { storage: targetStorage, pending: targetPending, assetPath: newPath }, companion, async () => {
        if (sourcePending?.isPending(asset.path) && targetPending) {
          // An unsaved asset stays unsaved; a target on other storage gets it written.
          targetPending.stage(newPath, bytes);
        } else await targetStorage.writeBinary(newPath, bytes);
        await removeMovedFile(sourceStorage, asset.path, targetStorage, newPath);
      });
    if (sourcePending?.isPending(asset.path)) await move();
    else await host.notedMove(await assetMove(asset, newPath, { from: bytes, to: bytes }), [sourceStorage, targetStorage], move);
    host.repathUnlistedFiles((path) => path === asset.path ? newPath : path);
    const text = companionSource(companion);
    const stored = header.type === CODE_ASSET_TYPE ? await syncStoredCodeReferences(targetStorage, host.blobsOf(target), newPath, bytes, text) : header;
    return host.indexHeader(target.id, newPath, codeHeaderWithSourceReferences(stored, text), false, await host.statMtime(targetStorage, newPath));
  });
}

/**
 * Where a rename of `asset` to `newName` puts it: the trimmed name (its display name) and the path of its
 * safe stem (`newAssetPath`; its own path stays free to it, so a name with the file's stem in any case
 * keeps the file or changes only its case). Refuses a name `contentEntryNameError` refuses and a name
 * another asset of its type in the folder shows.
 */
export function renameTarget(host: RegistryHost, asset: IndexedAsset, newName: string, classIdTaken?: (classId: string) => boolean): { name: string; path: string } {
  const error = contentEntryNameError(newName);
  if (error) throw new Error(error);
  const name = newName.trim();
  const root = host.roots.get(asset.rootId);
  if (!root) return { name, path: asset.path };
  const folder = parentPath(asset.path);
  const suffix = assetFileSuffix(asset.path.slice(folder.length + 1));
  const relativeFolder = folder === root.pathPrefix ? "" : folder.slice(root.pathPrefix.length + 1);
  if (host.isAssetNameTaken(root.id, relativeFolder, name, asset.header.type, asset.header.guid)) {
    throw new Error(`An asset named "${name}" already exists in this folder.`);
  }
  const relative = host.newAssetPath(root.id, relativeFolder, name, suffix, { except: asset.path, classAsset: isClassAssetType(asset.header.type), classIdTaken });
  return { name, path: joinRootPath(root, relative) };
}

export async function renameAssetUnlocked(host: RegistryHost, guid: string, newName: string, classIdTaken?: (classId: string) => boolean): Promise<IndexedAsset> {
  const asset = host.byGuid.get(guid);
  if (!asset) throw new Error(MISSING_ASSET);
  const root = host.roots.get(asset.rootId);
  if (root) host.assertWritable(root);
  const { name, path: newPath } = renameTarget(host, asset, newName, classIdTaken);
  if (newPath === asset.path) return rewriteRenamedAsset(host, asset, name, newPath);
  return host.withReservedPath(newPath, takenPath(asset, newPath), () => rewriteRenamedAsset(host, asset, name, newPath), asset.path);
}

async function rewriteRenamedAsset(host: RegistryHost, asset: IndexedAsset, safe: string, newPath: string): Promise<IndexedAsset> {
  const storage = host.storageForAsset(asset);
  const blobs = host.blobsForAsset(asset);
  const fileBytes = await storage.readBinary(asset.path);
  const decoded = await decodeHasset(fileBytes, (sha256) =>
    blobs.readBlob(sha256),
  );
  const chunksById = new Map<string, ChunkInput>();
  for (const entry of decoded.header.chunks) {
    const data = decoded.chunks.get(entry.id);
    if (data) {
      chunksById.set(entry.id, {
        id: entry.id,
        kind: entry.kind,
        mime: entry.mime,
        data,
      });
    }
  }
  const { chunks, ...headerRest } = decoded.header;
  void chunks;
  const renamed = renamedAssetHeader(chunksById, headerRest, safe);
  // A Code asset's `.ts`, read once: what moves with it and what its dependencies come from.
  const companion = await readCompanion(storage, asset.path);
  const source = companionSource(companion);
  const encoded = await encodeHasset({
    header: withStoredCodeReferences(renamed, source),
    chunks: [...chunksById.values()],
    writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
  });
  if (newPath !== asset.path) {
    const root = host.roots.get(asset.rootId);
    const pending = root ? host.pendingOf(root) : null;
    // A rename moves a Code asset's `.ts` with it; the source text (its class name) is left as written.
    if (foldNameCase(newPath) !== foldNameCase(asset.path)) {
      await assertCompanionFree(storage, newPath, (path) => takenPath(asset, path));
    }
    await movedAsset(host, asset, { path: newPath, storage, pending }, { from: fileBytes, to: encoded }, companion);
    host.repathUnlistedFiles((path) => path === asset.path ? newPath : path);
    return host.indexHeader(asset.rootId, newPath, codeHeaderWithSourceReferences(readHassetHeader(encoded), source), false, await host.statMtime(storage, newPath));
  }
  const previousMtime = await host.statMtime(storage, asset.path);
  await storage.writeBinary(asset.path, encoded);
  const mtime = await host.statMtime(storage, asset.path);
  host.reportOwnWrite({ path: asset.path, previousMtime, mtime });
  return host.indexHeader(asset.rootId, asset.path, codeHeaderWithSourceReferences(readHassetHeader(encoded), source), false, mtime);
}

/** What the note of a move says; a rename, which writes another header, says by their digests which bytes it leaves. */
async function assetMove(asset: IndexedAsset, to: string, bytes: { from: Uint8Array; to: Uint8Array }): Promise<FileMove> {
  const move = { kind: "asset" as const, guid: asset.header.guid, name: asset.header.name, from: asset.path, to };
  return bytes.to === bytes.from ? move : { ...move, digests: { from: await sha256Hex(bytes.from), to: await sha256Hex(bytes.to) } };
}

/** Moves an asset's file, `bytes` as it is and as it becomes, and its companion to `to` in the same root. */
async function movedAsset(host: RegistryHost, asset: IndexedAsset, to: { path: string; storage: ProjectStorage; pending: PendingWrites | null }, bytes: { from: Uint8Array; to: Uint8Array }, companion: Uint8Array | null): Promise<void> {
  const { path, storage, pending } = to;
  const move = (id?: string) => withMovedCompanion(host, { storage, pending, assetPath: asset.path }, { storage, pending, assetPath: path }, companion, async () => {
    if (pending?.isPending(asset.path)) movePendingFile(pending, asset.path, path, bytes.to);
    else await moveStorageFile(storage, asset.path, path, bytes.from, bytes.to, id);
  }, id);
  if (pending?.isPending(asset.path)) await move();
  else await host.notedMove(await assetMove(asset, path, bytes), [storage], move);
}

/** An unsaved asset moves in memory: nothing is written, and the old path stops existing. */
function movePendingFile(pending: PendingWrites, from: string, to: string, bytes: Uint8Array): void {
  pending.stage(to, bytes);
  pending.discard([from]);
}

/**
 * Verify every chunk of an asset file read from a root using `from` and write
 * each blob chunk to `to`, so the same bytes read in full from a root using
 * `to`. Returns the file's header. Throws, before any file is written, when a
 * chunk is missing or does not match its recorded length and sha256.
 */
export async function copyBlobChunks(bytes: Uint8Array, from: BlobStore, to: BlobStore): Promise<HassetHeader> {
  const decoded = await decodeHasset(bytes, (sha256) => from.readBlob(sha256));
  for (const entry of decoded.header.chunks) {
    if ("blob" in entry.locator) await to.writeBlob(entry.locator.blob, decoded.chunks.get(entry.id)!);
  }
  return decoded.header;
}
