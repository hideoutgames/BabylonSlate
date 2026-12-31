import { CODE_REFERENCES_META, codeAssetReferences, codeHeaderWithSourceReferences } from "./code-asset-references";
import { CODE_ASSET_FILE_SUFFIX, CODE_ASSET_TYPE, classIdForAssetPath, codeAssetSettings, codeSourcePathFor, ENGINE_VERSION, isClassAssetType, safeAssetFileStem, type PendingWrites, type StorageWriteResult } from "@haptic/core";
import { encodeCodeSource } from "./code-asset-files";
import { collectAssetDependencyMetadata, type AssetDependencyClass } from "./asset-dependencies";
import { DOCUMENT_CHUNK_ID } from "./asset-document";
import { executeScriptInImportResults, UnconfirmedExecuteScriptError } from "./execute-script-scan";
import { releaseBytes, stableStringify } from "./bytes";
import type { ContentRoot } from "./content-root";
import { mergeFontAttachPayload } from "./font-payload";
import { normalizeSkeletonPayload } from "./skeleton-payload";
import { decodeHasset, encodeHasset, readHassetHeader, type ChunkInput } from "./hasset";
import { animationHeaderSummary } from "./animation-payload";
import { modelHeaderSummary } from "./model-payload";
import { remapImportResultGuids, type ImportOptions, type ImportResult } from "./importers";
import { remapFolderCopyReferences, renewMemberIds, type AssetCopy } from "./registry-copy";
import { withNewCompanion } from "./registry-companions";
import { joinRelative, joinRootPath, parentPath } from "./registry-paths";
import { writtenAssetCatalog } from "./payload-loader";
import { alignCreatedTextures, maybeEnqueueTextureEncode } from "./registry-texture-encoding";
import type { AssetImportControl, IndexedAsset, RegistryHost } from "./registry-types";
import { DEFAULT_THUMBNAIL_MAX_EDGE, generateThumbnailBytes } from "./thumbnails";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface CreateAssetOptions {
  /** Hold the file in the storage's pending writes instead of writing it. */
  pending?: boolean;
  /** Class ids of the assets imported with this one (`ImportLinks.classIds`): not resolved to the project's Classes. */
  importedClassIds?: ReadonlySet<string>;
}

export async function createAssetUnlocked(host: RegistryHost, rootId: string, relativePath: string, result: ImportResult, options: CreateAssetOptions = {}): Promise<IndexedAsset> {
  const root = host.getRootOrThrow(rootId);
  host.assertWritable(root);
  const pending = options.pending ? host.pendingOf(root) : null;
  if (options.pending && !pending) throw new Error(`New assets cannot be held unsaved in ${root.pathPrefix}.`);
  const path = joinRootPath(root, relativePath);
  const conflict = `Asset already exists: ${path}`;
  return host.withReservedPath(path, conflict, () => writeCreatedAsset(host, root, path, result, conflict, pending, options.importedClassIds));
}

/**
 * With `pending`, the file is held there instead of written, and a folder it
 * needs is not created either: the pending file implies it until the flush
 * writes both, so a discarded asset leaves no empty folder. Indexed from the
 * bytes written, which are not read back.
 */
async function writeCreatedAsset(host: RegistryHost, root: ContentRoot, path: string, result: ImportResult, conflict: string, pending: PendingWrites | null = null, importedClassIds?: ReadonlySet<string>): Promise<IndexedAsset> {
  const storage = host.storageOf(root);
  if (await storage.exists(path)) throw new Error(conflict);
  // A Code asset's source goes to its `.ts` file, whose name must be free too.
  const code = result.type === CODE_ASSET_TYPE ? splitCodeResult(result) : null;
  if (code) {
    result = code.result;
    if (await storage.exists(codeSourcePathFor(path))) throw new Error(`Asset already exists: ${codeSourcePathFor(path)}`);
  }

  const body = result.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID);
  const storedPayload = body
    ? JSON.parse(textDecoder.decode(body.data)) as Record<string, unknown>
    : result.payload;
  const classes = dependencyClasses(host).filter((entry) => !importedClassIds?.has(entry.classId));
  // A Code asset's stored payload holds no source, so its stored dependencies leave out the source's references:
  // those are indexed from its `.ts` (`codeHeaderWithSourceReferences`).
  const dependencies = collectAssetDependencyMetadata(result.type, storedPayload, {
    dependencies: result.dependencies, parentClass: result.parentClass, classes,
  });
  if (result.dependencyMetadataVersion === dependencies.dependencyMetadataVersion && result.requiredVariableNames) {
    dependencies.requiredVariableNames = [...new Set([...(dependencies.requiredVariableNames ?? []), ...result.requiredVariableNames])].sort();
  }
  if (result.dependencyMetadataVersion === dependencies.dependencyMetadataVersion && result.requiredDependencies) {
    dependencies.requiredDependencies = [...new Set([...dependencies.requiredDependencies, ...result.requiredDependencies])].sort();
    dependencies.dependencies = [...new Set([...dependencies.dependencies, ...result.requiredDependencies])].sort();
  }

  // A Model's collision hulls, an Animation's root motion track and an imported Material's graph go into the document
  // chunk; the header keeps a summary.
  const split = !body ? importedHeaderSplit(result.type, result.payload) : null;
  const bytes = await encodeHasset({
    header: {
      guid: result.guid,
      type: result.type,
      name: result.name,
      engineVersion: ENGINE_VERSION,
      version: result.version,
      mode: "thin",
      ...dependencies,
      parentClass: result.parentClass ?? null,
      payload: {
        ...(split ? split.header : result.payload),
        // What stands in for the `.ts` while it is missing (`CODE_REFERENCES_META`).
        ...(code?.source !== undefined ? { [CODE_REFERENCES_META]: codeAssetReferences(code.source) } : {}),
      },
    },
    chunks: split ? [split.document, ...result.chunks] : result.chunks,
    writeBlob: (sha256, data) => host.blobsOf(root).writeBlob(sha256, data),
  });
  // The source first, so an interrupted create never leaves a Code asset without it. The write creates the folder too.
  let written: StorageWriteResult | undefined;
  await withNewCompanion(host, { storage, pending, assetPath: path }, code?.source === undefined ? null : encodeCodeSource(code.source), async () => {
    if (pending) pending.stage(path, bytes);
    else written = await storage.writeBinary(path, bytes);
  });
  // Located by what the write left only where it says so: the `stat` below may already be of another program's write.
  const catalog = written?.mtime !== undefined ? await writtenAssetCatalog(storage, path, bytes, written) : null;
  // Indexed from the source just written as its `.ts`.
  const header = codeHeaderWithSourceReferences(catalog?.header ?? readHassetHeader(bytes), code?.source ?? null);
  const mtime = await host.statMtime(storage, path, written);
  return host.indexCreatedHeader(root.id, path, header, mtime, catalog?.locator);
}

/** The project's Classes, as an asset's dependencies resolve them. */
export function dependencyClasses(host: Pick<RegistryHost, "list">): AssetDependencyClass[] {
  return host.list()
    .filter((asset) => isClassAssetType(asset.header.type))
    .map((asset) => ({
      guid: asset.header.guid,
      classId: typeof asset.header.payload.classId === "string" ? asset.header.payload.classId
        : classIdForAssetPath(asset.path),
      parentClassId: asset.header.parentClass,
      requiredVariableNames: asset.header.requiredVariableNames,
      members: Array.isArray(asset.header.payload.members) ? asset.header.payload.members as AssetDependencyClass["members"] : undefined,
    }));
}

/**
 * A Code result's source, taken out of its document (in-memory documents carry it), and the result
 * storing only the settings. `source` is undefined when the result has none (a `.code.hasset` imported
 * without its `.ts`): the asset is created without a source file.
 */
function splitCodeResult(result: ImportResult): { result: ImportResult; source: string | undefined } {
  const index = result.chunks.findIndex((chunk) => chunk.id === DOCUMENT_CHUNK_ID);
  const document = index >= 0 ? JSON.parse(textDecoder.decode(result.chunks[index]!.data)) as Record<string, unknown> : result.payload;
  const source = typeof document.source === "string" ? document.source : undefined;
  if (index < 0) return { result: { ...result, payload: { ...codeAssetSettings(document) } }, source };
  const chunks = [...result.chunks];
  chunks[index] = { ...chunks[index]!, data: textEncoder.encode(JSON.stringify(codeAssetSettings(document))) };
  const { source: _inTheTsFile, ...payload } = result.payload;
  void _inTheTsFile;
  return { result: { ...result, payload, chunks }, source };
}

/** What `importFile` takes besides the file: its importer's options, progress and cancellation. */
export type ImportFileExtras = AssetImportControl & {
  /** See `ImportOptions.ownsBytes`: the import empties `bytes`, and what it made of them, as soon as it is done with them. */
  ownsBytes?: boolean;
  modelImportScale?: number;
  sidecars?: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>;
  attachToGuid?: string;
  /** Largest cube face for an `.hdr` panorama (128, 256 or 512). */
  hdrFaceSize?: number;
  /** The project's Nearest Texture Filtering (`ImportOptions.nearestTextures`). */
  nearestTextures?: boolean;
  /**
   * The user confirmed this file's Execute Script (the Content Browser's disclosure). Without it, a
   * file whose assets hold an Execute Script body imports nothing (`UnconfirmedExecuteScriptError`).
   */
  allowExecuteScript?: boolean;
  /** Shared by the files imported together, which `linkImportedAssets` then points at each other; without it, a file's own assets are. */
  links?: ImportLinks;
};

/** What the `.hasset` files of one import were and what they became (`createImportLinks`, `linkImportedAssets`). */
export interface ImportLinks {
  /** The class ids their Classes had: a reference to one means the imported Class, whatever Class the project has by that id. */
  readonly classIds: ReadonlySet<string>;
  readonly copies: AssetCopy[];
  /** Member ids of copies (`ImportResult.copyOf`): the file's → the copy's. */
  readonly memberIds: Map<string, string>;
}

const isHassetFile = (fileName: string): boolean => /\.hasset$/i.test(fileName);

/** For files imported together: given to each one's `importFile`, then to `linkImportedAssets`. */
export function createImportLinks(fileNames: readonly string[]): ImportLinks {
  return { classIds: new Set(fileNames.filter(isHassetFile).map(classIdForAssetPath)), copies: [], memberIds: new Map() };
}

/**
 * Points assets imported together at each other, as a copied folder's are: a reference to one that took another guid,
 * class id or member ids, because the project had its own taken, follows it. One to an asset not among them keeps
 * naming the project's.
 */
export async function linkImportedAssets(host: RegistryHost, { copies, memberIds }: ImportLinks): Promise<void> {
  const renamed = copies.some(({ source, copy }) => source.header.guid !== copy.header.guid ||
    (isClassAssetType(source.header.type) && classIdForAssetPath(source.path) !== classIdForAssetPath(copy.path)));
  if (!renamed) return;
  const assets = copies.map(({ copy }) => copy);
  // One whose header names no other asset (most Textures and sounds) is not read again.
  await remapFolderCopyReferences(host, copies, memberIds, assets.filter(({ header }) =>
    header.dependencies.length > 0 || (header.classReferences?.length ?? 0) > 0 || header.parentClass != null));
  // A Sprite or Tileset now samples the Texture imported with it.
  await alignCreatedTextures(host, assets);
}

export async function importFile(
  host: RegistryHost,
  rootId: string,
  folderRelative: string,
  fileName: string,
  bytes: Uint8Array,
  extras?: ImportFileExtras,
): Promise<IndexedAsset[]> {
  if (!extras?.ownsBytes) return importFileBytes(host, rootId, folderRelative, fileName, bytes, extras);
  const owned = new Set([bytes]);
  try {
    return await importFileBytes(host, rootId, folderRelative, fileName, bytes, extras, owned);
  } finally {
    for (const data of owned) releaseBytes(data);
  }
}

/** `owned` collects the bytes the import made, for `importFile` to empty. */
async function importFileBytes(
  host: RegistryHost,
  rootId: string,
  folderRelative: string,
  fileName: string,
  bytes: Uint8Array,
  extras?: ImportFileExtras,
  owned?: Set<Uint8Array>,
): Promise<IndexedAsset[]> {
  const signal = extras?.signal;
  signal?.throwIfAborted();
  host.assertWritable(host.getRootOrThrow(rootId));
  const options: ImportOptions = {
    fileName,
    existingGuids: new Set(host.byGuid.keys()),
    fontGuidsByName: fontGuidsByName(host, rootId, folderRelative),
    skeletons: importSkeletons(host, rootId),
    modelImportScale: extras?.modelImportScale,
    sidecars: extras?.sidecars,
    attachToGuid: extras?.attachToGuid,
    hdrFaceSize: extras?.hdrFaceSize,
    nearestTextures: extras?.nearestTextures,
    ownsBytes: extras?.ownsBytes,
    signal,
    onProgress: extras?.onProgress,
  };
  const rawResults = await host.runImport(fileName, bytes, options);
  if (owned) {
    const sidecars = new Set(extras?.sidecars instanceof Map ? extras.sidecars.values() : Object.values(extras?.sidecars ?? {}));
    for (const { chunks } of rawResults) for (const { data } of chunks) if (!sidecars.has(data)) owned.add(data);
  }
  // Nothing is written for an import cancelled during its conversion.
  signal?.throwIfAborted();
  // Asked again after the conversion: another import, which may still be writing, can have taken the file's ids meanwhile.
  const results = remapImportResultGuids(rawResults, new Set([...host.byGuid.keys(), ...host.importingGuids])).map(
    (result) =>
      extras?.attachToGuid
        ? { ...result, attachToGuid: extras.attachToGuid, guid: extras.attachToGuid }
        : result,
  );
  // Foreign code is disclosed before it is written: an unconfirmed file writes nothing.
  if (!extras?.allowExecuteScript) {
    const executeScript = executeScriptInImportResults(results, joinRelative(folderRelative, fileName));
    if (executeScript.length > 0) throw new UnconfirmedExecuteScriptError(executeScript);
  }

  const links = extras?.links ?? createImportLinks([fileName]);
  const guids = results.flatMap((result) => result.attachToGuid ? [] : [result.guid]);
  for (const guid of guids) host.importingGuids.add(guid);
  return host.withOperation(async () => {
    const { created, memberIds } = await writeImportResults(host, rootId, folderRelative, fileName, results, { links, signal });
    for (const notice of results.flatMap((result) => result.notices ?? [])) extras?.onNotice?.(notice);
    const assets = created.map(({ asset }) => asset);
    if (!isHassetFile(fileName)) return assets;
    links.copies.push(...created.map(({ asset, source }) => ({ source, copy: asset })));
    for (const [from, to] of memberIds) links.memberIds.set(from, to);
    if (extras?.links) return assets;
    await linkImportedAssets(host, links);
    return assets.map((asset) => host.byGuid.get(asset.header.guid) ?? asset);
  }).finally(() => { for (const guid of guids) host.importingGuids.delete(guid); });
}

/** An asset an import made, with the result it was made from. */
export interface CreatedImport {
  asset: IndexedAsset;
  result: ImportResult;
  source: AssetCopy["source"];
}

/**
 * Creates the assets of one file's results in a folder, all or none, and adds the results for an asset the project has
 * (`attachToGuid`) to it. Thumbnails and Texture encodes are queued once everything is written.
 */
export async function writeImportResults(
  host: RegistryHost,
  rootId: string,
  folderRelative: string,
  fileName: string,
  results: readonly ImportResult[],
  { links, signal }: { links: ImportLinks; signal?: AbortSignal },
): Promise<{ created: CreatedImport[]; memberIds: Map<string, string> }> {
  const memberIds = new Map<string, string>();
  const created: CreatedImport[] = [];
  try {
    for (const [index, result] of results.entries()) {
      if (result.attachToGuid) {
        await attachToExistingAsset(host, result.attachToGuid, result);
        continue;
      }
      // The imported name is the display name (a second `Rock` in the folder is `Rock 2`); the file takes its
      // safe stem by the rule New Asset uses (`newAssetPath`). A Code asset's suffix names its `.ts` and class id.
      const suffix = result.type === CODE_ASSET_TYPE ? CODE_ASSET_FILE_SUFFIX : ".hasset";
      const name = host.freeAssetName(rootId, folderRelative, result.name.trim() || "Asset", result.type);
      const relativePath = host.newAssetPath(rootId, folderRelative, name, suffix, { classAsset: isClassAssetType(result.type) });
      // An asset nested in the file has no file name of its own to take its class id from.
      const sourcePath = index === 0 ? fileName : `${safeAssetFileStem(result.name)}${suffix}`;
      const chunks = new Map<string, ChunkInput>(result.chunks.map((chunk) => [chunk.id, chunk]));
      const own = result.copyOf === undefined ? result
        : renewMemberIds(chunks, result, memberIds, { from: classIdForAssetPath(sourcePath), to: classIdForAssetPath(relativePath) });
      created.push({
        asset: await host.createAsset(rootId, relativePath, { ...own, name, chunks: [...chunks.values()] }, { importedClassIds: links.classIds }),
        result,
        source: { path: sourcePath, header: { guid: result.copyOf ?? result.guid, type: result.type } },
      });
      signal?.throwIfAborted();
    }
  } catch (error) {
    // A file imports whole or not at all: a cancel or failure partway removes its assets.
    for (const { asset } of created.reverse()) {
      try { await host.deleteAsset(asset.header.guid); } catch { /* Already gone or unwritable; the import still fails. */ }
    }
    throw error;
  }
  for (const { asset, result } of created) {
    await maybeWriteThumbnail(host, asset, result);
    await maybeEnqueueTextureEncode(host, asset);
  }
  // After every result is indexed, so a bundled Tileset counts.
  await alignCreatedTextures(host, created.map(({ asset }) => asset));
  return { created, memberIds };
}

export async function maybeWriteThumbnail(
  host: RegistryHost,
  asset: IndexedAsset,
  result: ImportResult,
): Promise<void> {
  if (!host.thumbnailWriter()) return;
  if (asset.header.type !== "Texture") return;
  const pixels = result.chunks.find(
    (chunk) => chunk.id === "pixels" || chunk.kind === "pixels",
  );
  if (!pixels?.data?.byteLength) return;
  const thumb = await generateThumbnailBytes(
    pixels.data,
    DEFAULT_THUMBNAIL_MAX_EDGE,
    pixels.mime,
  );
  if (!thumb) return;
  // Derived data: without it the asset keeps its type icon (Generate Thumbnail makes it), and its import stands.
  await host.writeThumbnail(asset.header.guid, thumb).catch(() => {});
}

/**
 * The Font each family name attaches an imported representation to: the
 * Font of that name in the import folder, else the only one in the import's
 * root. A name several Fonts there share attaches to none, so the import
 * makes its own Font rather than joining whichever one the index lists last.
 */
function fontGuidsByName(host: RegistryHost, rootId: string, folderRelative: string): Map<string, string> {
  const root = host.roots.get(rootId);
  const folder = root ? joinRootPath(root, folderRelative) : null;
  const byName = new Map<string, IndexedAsset[]>();
  for (const asset of host.byGuid.values()) {
    if (asset.placeholder || asset.header.type !== "Font" || asset.rootId !== rootId) continue;
    const fonts = byName.get(asset.header.name) ?? [];
    fonts.push(asset);
    byName.set(asset.header.name, fonts);
  }
  const map = new Map<string, string>();
  for (const [name, fonts] of byName) {
    const local = fonts.filter((font) => parentPath(font.path) === folder);
    const font = local.length > 0 ? (local.length === 1 ? local[0] : undefined) : fonts.length === 1 ? fonts[0] : undefined;
    if (font) map.set(name, font.header.guid);
  }
  return map;
}

/** The Skeletons an imported rig may join: those in the import's own root, by name then guid so a tie is stable. */
export function importSkeletons(host: RegistryHost, rootId: string): NonNullable<ImportOptions["skeletons"]> {
  return [...host.byGuid.values()]
    .filter((asset) => !asset.placeholder && asset.header.type === "Skeleton" && asset.rootId === rootId)
    .map((asset) => ({ guid: asset.header.guid, name: asset.header.name, payload: normalizeSkeletonPayload(asset.header.payload) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.guid.localeCompare(b.guid));
}

/** Attach a representation chunk to an existing asset: a Font's facetype or msdf, or the bones a rig adds to its Skeleton. */
async function attachToExistingAsset(host: RegistryHost, guid: string, result: ImportResult): Promise<void> {
  return host.withAssetWrite(guid, () => attachToExistingAssetUnlocked(host, guid, result));
}

async function attachToExistingAssetUnlocked(host: RegistryHost, guid: string, result: ImportResult): Promise<void> {
  const asset = host.byGuid.get(guid);
  if (!asset || asset.placeholder) {
    throw new Error("The asset this import adds to (a Font or Skeleton) is no longer in the project. Import it again on its own.");
  }
  // The target's own root and lock decide, whatever root the import was started in.
  host.assertAssetWritable(asset);
  const storage = host.storageForAsset(asset);
  const blobs = host.blobsForAsset(asset);
  const previousMtime = await host.statMtime(storage, asset.path);
  const fileBytes = await storage.readBinary(asset.path);
  const decoded = await decodeHasset(fileBytes, (sha256) => blobs.readBlob(sha256));

  const chunksById = new Map<string, ChunkInput>();
  for (const entry of decoded.header.chunks) {
    const data = decoded.chunks.get(entry.id);
    if (data) {
      chunksById.set(entry.id, { id: entry.id, kind: entry.kind, mime: entry.mime, data });
    }
  }
  for (const chunk of result.chunks) {
    chunksById.set(chunk.id, chunk);
  }

  const { chunks, ...headerRest } = decoded.header;
  void chunks;
  // A Font saved from its editor keeps its payload in the document chunk,
  // which readers prefer: merge into that payload and store it there too.
  const documentChunk = chunksById.get(DOCUMENT_CHUNK_ID);
  const current = documentChunk
    ? JSON.parse(textDecoder.decode(documentChunk.data)) as Record<string, unknown>
    : headerRest.payload;
  const familyFallback = typeof current.family === "string" ? current.family : asset.header.name;
  const rewrite = (payload: Record<string, unknown>) =>
    asset.header.type === "Font"
      ? (mergeFontAttachPayload(payload, result.payload, familyFallback) as unknown as Record<string, unknown>)
      : asset.header.type === "Skeleton" ? withImportedBones(payload, result.payload) : { ...payload, ...result.payload };
  const merged = rewrite(current);
  if (documentChunk) {
    chunksById.set(DOCUMENT_CHUNK_ID, { ...documentChunk, data: textEncoder.encode(stableStringify(merged)) });
  }
  const bytes = await encodeHasset({
    // Header readers (font stacks, an open Font editor) see the same payload.
    header: { ...headerRest, payload: { ...headerRest.payload, ...merged } },
    chunks: [...chunksById.values()],
    writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
  });
  await storage.writeBinary(asset.path, bytes);
  const header = readHassetHeader(bytes);
  const mtime = await host.statMtime(storage, asset.path);
  host.indexHeader(asset.rootId, asset.path, header, false, mtime);
  host.reportOwnWrite({ path: asset.path, previousMtime, mtime, rewrite });
}

/** A rig joined the Skeleton as it was when its import began: the bones another import added since stay. */
function withImportedBones(stored: Record<string, unknown>, imported: Record<string, unknown>): Record<string, unknown> {
  const current = normalizeSkeletonPayload(stored), { bones, kind } = normalizeSkeletonPayload(imported);
  const names = new Set(bones.map(({ name }) => name));
  return { ...stored, bones: [...bones, ...current.bones.filter(({ name }) => !names.has(name))], kind: current.kind === "skin" ? "skin" : kind };
}

/**
 * Removes chunks an import attached (a Font's MSDF pair) and rewrites the payload with `updatePayload`, in the header
 * and in a saved `document` chunk alike, as attaching merges into both. Chunks the asset lacks are ignored.
 */
export async function detachFromExistingAsset(
  host: RegistryHost,
  guid: string,
  chunkIds: readonly string[],
  updatePayload: (payload: Record<string, unknown>, familyFallback: string) => Record<string, unknown>,
): Promise<void> {
  return host.withAssetWrite(guid, async () => {
    const asset = host.byGuid.get(guid);
    if (!asset || asset.placeholder) throw new Error("The asset to remove the imported data from is no longer in the project.");
    host.assertAssetWritable(asset);
    const storage = host.storageForAsset(asset);
    const blobs = host.blobsForAsset(asset);
    const previousMtime = await host.statMtime(storage, asset.path);
    const decoded = await decodeHasset(await storage.readBinary(asset.path), (sha256) => blobs.readBlob(sha256));
    const removed = new Set(chunkIds);
    const chunksById = new Map<string, ChunkInput>();
    for (const entry of decoded.header.chunks) {
      const data = decoded.chunks.get(entry.id);
      if (data && !removed.has(entry.id)) chunksById.set(entry.id, { id: entry.id, kind: entry.kind, mime: entry.mime, data });
    }
    const { chunks, ...headerRest } = decoded.header;
    void chunks;
    const documentChunk = chunksById.get(DOCUMENT_CHUNK_ID);
    const current = documentChunk
      ? JSON.parse(textDecoder.decode(documentChunk.data)) as Record<string, unknown>
      : headerRest.payload;
    const rewrite = (payload: Record<string, unknown>) => updatePayload(payload, asset.header.name);
    const updated = rewrite(current);
    if (documentChunk) chunksById.set(DOCUMENT_CHUNK_ID, { ...documentChunk, data: textEncoder.encode(stableStringify(updated)) });
    const bytes = await encodeHasset({
      header: { ...headerRest, payload: { ...headerRest.payload, ...updated } },
      chunks: [...chunksById.values()],
      writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
    });
    await storage.writeBinary(asset.path, bytes);
    const mtime = await host.statMtime(storage, asset.path);
    host.indexHeader(asset.rootId, asset.path, readHassetHeader(bytes), false, mtime);
    host.reportOwnWrite({ path: asset.path, previousMtime, mtime, rewrite });
  });
}

/**
 * The header summary and document chunk of an imported asset whose full payload is too heavy to hold in every
 * scanned header, or null for a type that keeps its payload in the header.
 */
export function importedHeaderSplit(type: string, payload: Record<string, unknown>): { header: Record<string, unknown>; document: ChunkInput } | null {
  let header: Record<string, unknown>;
  if (type === "Model") header = modelHeaderSummary(payload);
  else if (type === "Animation") header = animationHeaderSummary(payload);
  else if (type === "Material") header = { domain: typeof payload.domain === "string" ? payload.domain : "surface" };
  else return null;
  return {
    header,
    document: { id: DOCUMENT_CHUNK_ID, kind: "document", mime: "application/json", data: textEncoder.encode(stableStringify(payload)) },
  };
}
