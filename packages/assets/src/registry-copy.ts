import { classIdForAssetPath, CODE_ASSET_TYPE, FALLBACK_FOLDER_NAME, foldNameCase, isClassAssetType, uniqueAssetFileStem } from "@haptic/core";
import { readCodeSource } from "./code-asset-files";
import { codeHeaderWithSourceReferences } from "./code-asset-references";
import { collectAssetDependencyMetadata } from "./asset-dependencies";
import { DOCUMENT_CHUNK_ID, renamedAssetHeader } from "./asset-document";
import { stableStringify } from "./bytes";
import { replaceClassAssetReferences, type ClassAssetReplacement, type StoredValueTypes } from "./class-asset-refs";
import { declaredClassMemberIds, declaredTypeMemberIds, remapClassMemberIds } from "./class-copy-ids";
import type { DataDefinitionFieldsResolver } from "./data-asset-refs";
import { newAssetGuid } from "./guid";
import { withoutModelSource } from "./model-source-file";
import { decodeHasset, encodeHasset, readHassetHeader, type ChunkInput, type HassetHeader } from "./hasset";
import { applyImportGuidRemap, type ImportResult } from "./importers";
import { deleteFolderUnlocked, portableSubtreeError, writeCreatedFolder } from "./registry-folders";
import { isWithinFolder, joinRelative, joinRootPath } from "./registry-paths";
import { encodeCopiedTextures } from "./registry-texture-encoding";
import type { AssetCopyOptions, IndexedAsset, RegistryHost } from "./registry-types";
import { assetFileSuffix, stripAssetFileSuffix } from "./unique-names";
import { companionPathFor, companionSource, readCompanion, withNewCompanion, withStoredCodeReferences } from "./registry-companions";
import { MISSING_ASSET } from "./registry-asset-moves";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * `memberIds` collects a Class copy's member ids (original → copy), so a folder copy can point the other copies'
 * references at them; `together` holds the guids of the assets copied with this one.
 */
export async function duplicateAssetUnlocked(
  host: RegistryHost,
  guid: string,
  rootId: string,
  targetFolderRelative: string,
  signal?: AbortSignal,
  memberIds: Map<string, string> = new Map(),
  together: ReadonlySet<string> = new Set(),
): Promise<IndexedAsset> {
  signal?.throwIfAborted();
  const asset = host.byGuid.get(guid);
  if (!asset) throw new Error(MISSING_ASSET);
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  const sourceStorage = host.storageForAsset(asset);
  const sourceBlobs = host.blobsForAsset(asset);
  const destStorage = host.storageOf(root);
  const destBlobs = host.blobsOf(root);
  const fileBytes = await sourceStorage.readBinary(asset.path);
  const decoded = await decodeHasset(fileBytes, (sha256) =>
    sourceBlobs.readBlob(sha256),
  );
  signal?.throwIfAborted();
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
  const newGuid = newAssetGuid();
  const fileName = asset.path.includes("/")
    ? asset.path.slice(asset.path.lastIndexOf("/") + 1)
    : asset.path;
  const suffix = assetFileSuffix(fileName);
  // The copy's display name follows the source's (`Hero` → `Hero 2`); its file takes that name's safe stem.
  const sourceName = decoded.header.name?.trim() || stripAssetFileSuffix(fileName) || "Asset";
  const uniqueName = host.freeAssetName(rootId, targetFolderRelative, sourceName, decoded.header.type);
  // Pick and claim the copy's path together. A path holding a file the index does not know (on disk, or a
  // Code copy's `.ts`) stays reserved while the next one is picked, so the rule numbers past it.
  const skipped: Array<() => void> = [];
  let candidate: string;
  let release: () => void;
  try {
    for (;;) {
      candidate = joinRootPath(root, host.newAssetPath(rootId, targetFolderRelative, uniqueName, suffix, { classAsset: isClassAssetType(decoded.header.type) }));
      release = host.reservePath(candidate, `Asset already exists: ${candidate}`);
      let free = false;
      try {
        const companion = companionPathFor(candidate);
        free = !(await destStorage.exists(candidate)) && !(companion && await destStorage.exists(companion));
      } finally {
        if (!free) skipped.push(release);
      }
      if (free) break;
    }
  } finally {
    for (const skip of skipped) skip();
  }
  try {
    const { chunks, ...copiedHeader } = decoded.header;
    void chunks;
    const headerRest = renamedAssetHeader(chunksById, renewMemberIds(chunksById, unbindTimelineClips(chunksById, copiedHeader, together), memberIds, {
      from: classIdForAssetPath(asset.path),
      to: classIdForAssetPath(candidate),
    }), uniqueName);
    // A Code asset's `.ts`, read once: what the copy gets and what its dependencies come from.
    const companion = await readCompanion(sourceStorage, asset.path);
    const source = companionSource(companion);
    const encoded = await encodeHasset({
      header: withStoredCodeReferences({ ...headerRest, guid: newGuid, payload: withoutModelSource(headerRest.payload) }, source),
      chunks: [...chunksById.values()],
      writeBlob: (sha256, data) => destBlobs.writeBlob(sha256, data),
    });
    signal?.throwIfAborted();
    // A copy of an unsaved asset is unsaved too, while it stays on the same storage.
    const sourceRoot = host.roots.get(asset.rootId);
    const destPending = host.pendingOf(root);
    const unsaved = !!destPending && !!sourceRoot && host.pendingOf(sourceRoot)?.isPending(asset.path) === true;
    // The copy's source first, as a create writes it.
    await withNewCompanion(host, { storage: destStorage, pending: unsaved ? destPending : null, assetPath: candidate }, companion, async () => {
      if (unsaved) destPending!.stage(candidate, encoded);
      else await destStorage.writeBinary(candidate, encoded);
    });
    return host.indexCreatedHeader(rootId, candidate, codeHeaderWithSourceReferences(readHassetHeader(encoded), source), await host.statMtime(destStorage, candidate));
  } finally {
    release();
  }
}

/**
 * A Scene or Scene Layer copy's Timeline Clips leave their Timeline, as a copied clip does: it holds one clip of a name,
 * and the original keeps it. A clip whose Timeline is copied with it (`together`) goes to that copy.
 */
function unbindTimelineClips<H extends Pick<HassetHeader, "type" | "payload" | "dependencies" | "requiredDependencies">>(
  chunks: Map<string, ChunkInput>,
  header: H,
  together: ReadonlySet<string>,
): H {
  if (header.type !== "Scene" && header.type !== "SceneLayer") return header;
  const chunk = chunks.get(DOCUMENT_CHUNK_ID);
  let document: Record<string, unknown>;
  try {
    document = chunk ? JSON.parse(textDecoder.decode(chunk.data)) as Record<string, unknown> : header.payload;
  } catch {
    return header;
  }
  const left = new Set<string>();
  const unbound = (payload: Record<string, unknown>): Record<string, unknown> => Array.isArray(payload.timelineClips) ? {
    ...payload,
    timelineClips: payload.timelineClips.map((clip: Record<string, unknown>) => {
      if (typeof clip?.timelineAsset !== "string" || together.has(clip.timelineAsset)) return clip;
      const { timelineAsset, ...rest } = clip;
      left.add(timelineAsset as string);
      return rest;
    }),
  } : payload;
  const next = unbound(document), payload = unbound(header.payload);
  if (left.size === 0) return header;
  if (chunk) chunks.set(DOCUMENT_CHUNK_ID, { ...chunk, data: textEncoder.encode(JSON.stringify(next)) });
  // Its script may still use a Timeline that no clip is bound to any more.
  const used = new Set(collectAssetDependencyMetadata(header.type, next).dependencies);
  const kept = (guids: string[]) => guids.filter((guid) => !left.has(guid) || used.has(guid));
  return { ...header, payload, dependencies: kept(header.dependencies), ...(header.requiredDependencies ? { requiredDependencies: kept(header.requiredDependencies) } : {}) };
}

/**
 * A copy's own ids for the members its document declares, a Class's (and its own references to them) or an Enum's, or
 * for a Structure's or Data Definition's fields; other types keep `header` as it is. `memberIds` collects them, so the
 * assets copied or imported together follow.
 */
export function renewMemberIds<H extends { type: string; payload: Record<string, unknown> }>(
  chunks: Map<string, ChunkInput>,
  header: H,
  memberIds: Map<string, string>,
  selfClass: { from: string; to: string },
): H {
  if (header.type === "Class") return renewClassMemberIds(chunks, header, memberIds, selfClass);
  if (header.type === "Enum" || header.type === "Structure" || header.type === "DataDefinition") return renewTypeMemberIds(chunks, header, memberIds);
  return header;
}

/** A Class copy's own member ids, renewed in its document and header (see `class-copy-ids.ts`). */
function renewClassMemberIds<H extends { payload: Record<string, unknown> }>(
  chunks: Map<string, ChunkInput>,
  header: H,
  memberIds: Map<string, string>,
  selfClass: { from: string; to: string },
): H {
  const chunk = chunks.get(DOCUMENT_CHUNK_ID);
  let document: unknown;
  try {
    document = chunk ? JSON.parse(textDecoder.decode(chunk.data)) : header.payload;
  } catch {
    return header;
  }
  const own = new Map<string, string>();
  for (const id of declaredClassMemberIds(document)) {
    const renewed = crypto.randomUUID();
    own.set(id, renewed);
    memberIds.set(id, renewed);
  }
  if (chunk) {
    const next = remapClassMemberIds(document, own, selfClass);
    if (next !== document) chunks.set(DOCUMENT_CHUNK_ID, { ...chunk, data: textEncoder.encode(JSON.stringify(next)) });
  }
  return { ...header, payload: remapClassMemberIds(header.payload, own, selfClass) };
}

/** An Enum copy's member ids or a Structure or Data Definition copy's field ids, renewed in its document and header. */
function renewTypeMemberIds<H extends { payload: Record<string, unknown> }>(
  chunks: Map<string, ChunkInput>,
  header: H,
  memberIds: Map<string, string>,
): H {
  const chunk = chunks.get(DOCUMENT_CHUNK_ID);
  let document: unknown;
  try {
    document = chunk ? JSON.parse(textDecoder.decode(chunk.data)) : header.payload;
  } catch {
    return header;
  }
  const own = new Map<string, string>();
  for (const id of declaredTypeMemberIds(document)) {
    const renewed = crypto.randomUUID();
    own.set(id, renewed);
    memberIds.set(id, renewed);
  }
  if (own.size === 0) return header;
  if (chunk) {
    const next = remapClassMemberIds(document, own);
    if (next !== document) chunks.set(DOCUMENT_CHUNK_ID, { ...chunk, data: textEncoder.encode(JSON.stringify(next)) });
  }
  return { ...header, payload: remapClassMemberIds(header.payload, own) };
}

/** See `AssetRegistry.copyFolder`. */
export async function copyFolder(
  host: RegistryHost,
  rootId: string,
  relativeFolder: string,
  targetParentRelative: string,
  options: AssetCopyOptions = {},
): Promise<string> {
  const { signal, onProgress, onCopied } = options;
  signal?.throwIfAborted();
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  const storage = host.storageOf(root);
  const fromPath = joinRootPath(root, relativeFolder);
  if (
    !host.knownFolders.has(fromPath) &&
    !(await storage.exists(fromPath))
  ) {
    throw new Error(`The folder ${relativeFolder} is no longer in the project. Refresh the Content Browser and try again.`);
  }
  const folderName = relativeFolder.includes("/")
    ? relativeFolder.slice(relativeFolder.lastIndexOf("/") + 1)
    : relativeFolder;
  const destParentPath = joinRootPath(root, targetParentRelative);
  const siblingNames: string[] = [];
  for (const folder of host.knownFolders) {
    const parent = folder.includes("/")
      ? folder.slice(0, folder.lastIndexOf("/"))
      : "";
    if (parent === destParentPath) {
      siblingNames.push(folder.slice(folder.lastIndexOf("/") + 1));
    }
  }
  if (isWithinFolder(destParentPath, fromPath)) {
    throw new Error("Cannot copy a folder into itself");
  }
  // Pick and claim the copy's name together, skipping names another copy
  // holds and folders on disk the index does not know (made outside the
  // editor since the scan), as Duplicate does for files.
  let destRelative: string;
  let destPath: string;
  let release: () => void;
  for (;;) {
    // Folders follow the file-name rule (`Props` → `Props_2`; a name from before it is made safe).
    const uniqueName = uniqueAssetFileStem(folderName, (candidate) => siblingNames.some((name) => foldNameCase(name) === foldNameCase(candidate)), { fallback: FALLBACK_FOLDER_NAME });
    siblingNames.push(uniqueName);
    destRelative = joinRelative(targetParentRelative, uniqueName);
    destPath = joinRootPath(root, destRelative);
    if (host.isPathReserved(destPath) || host.knownFolders.has(destPath)) continue;
    release = host.reservePath(destPath, `Folder already exists: ${destPath}`);
    let free = false;
    try {
      free = !(await storage.exists(destPath));
    } finally {
      if (!free) release();
    }
    if (free) break;
  }
  try {
    // The copy and everything in it fit the portable path rule, checked before anything is written.
    const portable = portableSubtreeError(host, fromPath, destPath);
    if (portable) throw new Error(portable);
    const conflict = `Folder already exists: ${destPath}`;
    await host.withCreationWrite(() => writeCreatedFolder(host, root, destPath, conflict));
  } finally {
    release();
  }

  const assets = [...host.byGuid.values()].filter(
    (asset) =>
      asset.rootId === rootId && isWithinFolder(asset.path, fromPath),
  );
  const copies: Array<{ source: IndexedAsset; copy: IndexedAsset }> = [];
  const folders = new Set([destPath]);
  try {
    const nested = [...host.knownFolders].filter(
      (folder) => folder !== fromPath && isWithinFolder(folder, fromPath),
    );
    nested.sort((a, b) => a.length - b.length);
    for (const folder of nested) {
      signal?.throwIfAborted();
      const suffix = folder.slice(fromPath.length + 1);
      await host.createFolder(rootId, joinRelative(destRelative, suffix));
      folders.add(`${destPath}/${suffix}`);
    }

    // Every copied Class's member ids, original → copy: one copy's references to another's members follow.
    const memberIds = new Map<string, string>(), together = new Set(assets.map((asset) => asset.header.guid));
    onProgress?.(0, assets.length);
    for (const [index, asset] of assets.entries()) {
      const parent = asset.path.includes("/")
        ? asset.path.slice(0, asset.path.lastIndexOf("/"))
        : "";
      const suffix =
        parent === fromPath ? "" : parent.slice(fromPath.length + 1);
      const destFolder = suffix
        ? joinRelative(destRelative, suffix)
        : destRelative;
      // One deleted since the copy began is not in the folder any more; a folder deleted with it leaves nothing to copy.
      const copy = await host.withCopyWrite(asset.header.guid, async () => host.byGuid.has(asset.header.guid)
        ? duplicateAssetUnlocked(host, asset.header.guid, rootId, destFolder, signal, memberIds, together) : null);
      if (!copy && !host.knownFolders.has(fromPath)) throw new Error(`The folder ${relativeFolder} was deleted while it was copied.`);
      if (copy) copies.push({ source: asset, copy });
      onProgress?.(index + 1, assets.length);
    }
    signal?.throwIfAborted();
    const remapped = await remapFolderCopyReferences(host, copies, memberIds);
    // After the remap, so a copied Sprite or Tileset already samples its copied Texture.
    await encodeCopiedTextures(host, remapped);
    for (const { source, copy } of copies) onCopied?.(source.header.guid, copy.header.guid);
  } catch (error) {
    // Canceled or failed, nothing of the copy stays: its references are pointed at its own assets last, so a part of
    // it would still use the originals. What was put into it meanwhile does stay, with the folder.
    const left = await host.withFolderWrite(async () => {
      for (const { copy } of copies) await host.deleteAssetUnlocked(copy.header.guid);
      if ([...host.byPath.keys(), ...host.knownFolders].some((path) => isWithinFolder(path, destPath) && !folders.has(path))) return;
      await deleteFolderUnlocked(host, rootId, destRelative);
    }).then(() => null, (reason: unknown) => ({ reason }));
    if (!left) throw error;
    const text = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));
    throw new Error(`${text(error)} The unfinished copy in ${destPath} could not be removed: ${text(left.reason)}`, { cause: error });
  }
  return destRelative;
}

/** An asset copied or imported, and what it was where it came from: its path gives the class id it had. */
export interface AssetCopy {
  source: { path: string; header: Pick<HassetHeader, "guid" | "type"> };
  copy: IndexedAsset;
}

/**
 * Point each folder copy's references to another asset in the copied folder
 * at that asset's copy (guids, and Class ids, which follow the copies' file
 * stems), as those of assets imported together are (`linkImportedAssets`).
 * References to assets outside the folder are left as they were.
 * `referrers` are the copies that may hold such references.
 */
export async function remapFolderCopyReferences(
  host: RegistryHost,
  copies: readonly AssetCopy[],
  memberIds: ReadonlyMap<string, string>,
  referrers: readonly IndexedAsset[] = copies.map(({ copy }) => copy),
): Promise<IndexedAsset[]> {
  const guids = new Map(copies.map(({ source, copy }) => [source.header.guid, copy.header.guid]));
  const classes: ClassAssetReplacement[] = copies
    .filter(({ source }) => isClassAssetType(source.header.type))
    .map(({ source, copy }) => ({
      guid: source.header.guid,
      classId: classIdForAssetPath(source.path),
      replacement: { guid: copy.header.guid, classId: classIdForAssetPath(copy.path) },
    }));
  const classIds = new Map(classes.map((entry) => [entry.classId, entry.replacement!.classId]));
  // Definitions keep a header snapshot of their fields; the copies' Data
  // values name originals until remapped and copies after.
  const definitionFields: DataDefinitionFieldsResolver = (guid) => {
    const header = host.byGuid.get(guid)?.header;
    return header && (header.type === "DataDefinition" || header.type === "Structure") && Array.isArray(header.payload.fields)
      ? header.payload.fields : undefined;
  };
  // The catalog as it will be: each copy with its new parent, so a copied Class has the variables its copied parents declare.
  const newGuids = new Set(guids.values());
  const catalog = host.list().map((asset) => {
    const parentClass = asset.header.parentClass && newGuids.has(asset.header.guid) ? classIds.get(asset.header.parentClass) : undefined;
    return parentClass ? { ...asset, header: { ...asset.header, parentClass } } : asset;
  });
  const typesOf = host.storedValueTypes?.({ list: () => catalog, getByPath: (path) => host.byPath.get(path) });
  // Class ids are replaced last, so a document asks by the originals'; its guids and member ids are the copies' by then.
  const valueTypes = ({ path, header }: IndexedAsset): StoredValueTypes => {
    const types = typesOf?.(path);
    return {
      ...types,
      definitionFields: (guid) => (types?.definitionFields ?? definitionFields)(guids.get(guid) ?? guid),
      classVariables: (classId) => types?.classVariables?.(classIds.get(classId) ?? classId) ?? [],
      parentClass: header.parentClass,
    };
  };
  const remapped: IndexedAsset[] = [];
  for (const copy of referrers) {
    const guid = copy.header.guid;
    remapped.push(await host.withAssetWrite(guid, () => rewriteCopiedReferences(host, guid, guids, classes, classIds, definitionFields, valueTypes, memberIds)));
  }
  return remapped;
}

async function rewriteCopiedReferences(
  host: RegistryHost,
  guid: string,
  guids: ReadonlyMap<string, string>,
  classes: readonly ClassAssetReplacement[],
  classIds: ReadonlyMap<string, string>,
  definitionFields: DataDefinitionFieldsResolver,
  valueTypes: (asset: IndexedAsset) => StoredValueTypes,
  memberIds: ReadonlyMap<string, string>,
): Promise<IndexedAsset> {
  const asset = host.byGuid.get(guid);
  if (!asset) throw new Error(MISSING_ASSET);
  const storage = host.storageForAsset(asset);
  const blobs = host.blobsForAsset(asset);
  const decoded = await decodeHasset(await storage.readBinary(asset.path), (sha256) => blobs.readBlob(sha256));
  const { chunks: entries, ...header } = decoded.header;
  const chunks: ChunkInput[] = entries.flatMap((entry) => {
    const data = decoded.chunks.get(entry.id);
    return data ? [{ id: entry.id, kind: entry.kind, mime: entry.mime, data }] : [];
  });
  let result: ImportResult;
  try {
    [result] = applyImportGuidRemap([{
      type: header.type,
      name: header.name,
      guid: header.guid,
      version: header.version,
      dependencies: header.dependencies,
      requiredDependencies: header.requiredDependencies,
      classReferences: header.classReferences,
      requiredClassReferences: header.requiredClassReferences,
      payload: header.payload,
      chunks,
    }], guids, definitionFields) as [ImportResult];
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Copied ${asset.path}, but could not point its references at the assets that came with it: ${reason}`, { cause: error });
  }
  // Class ids follow the copies, and so do member ids: a copy naming another copied Class's member names its copy's.
  const types = valueTypes(asset);
  const replaceClasses = <T>(value: T): T => {
    const own = remapClassMemberIds(value, memberIds);
    return classes.length > 0 ? replaceClassAssetReferences(own, classes, types).value : own;
  };
  const classIdsOf = (entries: readonly string[] | undefined) => entries?.map((entry) => classIds.get(entry) ?? entry);
  // A Code copy's `.ts` is not rewritten: its references, stored and indexed, stay the ones its text names.
  const source = header.type === CODE_ASSET_TYPE ? (await readCodeSource(storage, asset.path))?.source ?? null : null;
  const remapped: Omit<HassetHeader, "chunks"> = {
    ...header,
    dependencies: result.dependencies,
    ...(result.requiredDependencies ? { requiredDependencies: result.requiredDependencies } : {}),
    ...(result.classReferences ? { classReferences: classIdsOf(result.classReferences) } : {}),
    ...(result.requiredClassReferences ? { requiredClassReferences: classIdsOf(result.requiredClassReferences) } : {}),
    ...(header.parentClass != null ? { parentClass: replaceClasses({ parentClass: header.parentClass }).parentClass } : {}),
    payload: replaceClasses(result.payload),
  };
  const next = withStoredCodeReferences(remapped, source);
  let changed = stableStringify(next) !== stableStringify(header);
  const nextChunks = result.chunks.map((chunk, index) => {
    if (chunk.id !== DOCUMENT_CHUNK_ID) return chunk;
    const original = chunks[index]!;
    const decode = (data: Uint8Array): unknown => JSON.parse(textDecoder.decode(data));
    const document = replaceClasses(decode(chunk.data));
    // Keep the copied bytes when nothing in the document named the folder's assets.
    if (stableStringify(document) === stableStringify(decode(original.data))) return original;
    changed = true;
    return { ...chunk, data: textEncoder.encode(JSON.stringify(document)) };
  });
  if (!changed) return asset;
  const encoded = await encodeHasset({
    header: next,
    chunks: nextChunks,
    writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
  });
  const previousMtime = await host.statMtime(storage, asset.path);
  await storage.writeBinary(asset.path, encoded);
  const mtime = await host.statMtime(storage, asset.path);
  host.reportOwnWrite({ path: asset.path, previousMtime, mtime });
  return host.indexHeader(asset.rootId, asset.path, codeHeaderWithSourceReferences(readHassetHeader(encoded), source), false, mtime);
}
