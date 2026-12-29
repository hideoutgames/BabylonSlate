import type { PendingWrites, ProjectStorage, StorageReadOptions, StorageWriteResult } from "@haptic/core";
import { assetTypeLabel, classIdForAssetPath, codeSourcePathFor, ENGINE_VERSION, isClassAssetType, isCodeAssetPath, isStorageNotFound, nextAssetCopyName, SourceRevisionChangedError, uniqueAssetFileStem, foldNameCase, caseOnlyNameMessage, portablePathError } from "@haptic/core";
import type { HassetHeader } from "./hasset";
import { ASSET_DEPENDENCY_METADATA_VERSION } from "./asset-dependencies";
import { createVfsBlobStore, type BlobStore } from "./blob-store";
import { contentRootBlobFolder, isProjectFolderRoot, type ContentRoot } from "./content-root";
import type { OwnAssetSetChange } from "./mtime-diff";
import { BLOBS_DIR } from "./hproject";
import type { EncodeJobGuard, EncodeJobResult, EncodeQueue } from "./encode-queue";
import type { HdrEnvironmentConverter } from "./hdr-environment";
import {
  importByExtension,
  type ImportResult,
  type ImportRunner,
} from "./importers";
import { AccountedPayloadLoader, readAssetCatalog, validateAssetSourceLocator, writtenAssetCatalog, type AssetCatalogRead, type AssetSourceLocator } from "./payload-loader";
import { DOCUMENT_CHUNK_ID, type AssetDocument } from "./asset-document";
import type { ImageSize } from "./image-size";
import {
  DEFAULT_TEXTURE_ENCODE_SETTINGS,
  type TextureCompressionState,
  type TextureEncodeSettings,
} from "./texture-compression";
import type { AreaEmissionProgress } from "./area-emission";
import { buildClassAliasIndex, resolveDependenciesWithClassAliases, type ClassAliasIndex } from "./catalog-class-dependencies";
import { followModelFile, type FollowedModelFile, type FollowModelFileOptions } from "./registry-model-source";
import type { ModelSourceEntry } from "./model-source-file";
import type { FileMove, MoveNotes } from "./move-notes";
import { newAssetGuid } from "./guid";
import { createAssetUnlocked, detachFromExistingAsset, importFile, linkImportedAssets, type CreateAssetOptions, type ImportFileExtras, type ImportLinks } from "./registry-import";
import { withoutFontMsdfAtlas } from "./font-payload";
import { FONT_MSDF_CHUNK_ID, FONT_MSDF_PNG_CHUNK_ID } from "./importers/font";
import { copyFolder, duplicateAssetUnlocked, remapFolderCopyReferences } from "./registry-copy";
import { createFolderUnlocked, deleteFolderUnlocked, folderDeleteError, moveFolderUnlocked, portableSubtreeError } from "./registry-folders";
import { isAssetSourceMissing, isAssetSourceRevisionChanged } from "./asset-loading-service";
import { MISSING_ASSET, moveAssetUnlocked, renameAssetUnlocked, renameTarget } from "./registry-asset-moves";
import { combinedCodeMtime, companionPathFor, headerFollowingCodeSource, removeCompanion } from "./registry-companions";
import {
  encodeCopiedTextures,
  isTextureAlignmentStale,
  reconcileTextureAlignment,
  requeueUncompressedTextures,
  retryTextureEncoding,
  type RequeueUncompressedOptions,
  type TextureAlignmentOptions,
} from "./registry-texture-encoding";
import { commitCompressedTexture, prepareAreaEmission, reconvertHdrEnvironment, setCompressionState } from "./registry-texture-rewrite";
import { walkRoot } from "./registry-scan";
import { adoptRootScan, ChangedPaths, NotedMap, NotedSet, rootCatalog } from "./registry-rescan";
import { AtlasReferrerIndex } from "./registry-atlas";
import { assetFileSuffix } from "./unique-names";
import { buildFolderTree, isWithinFolder, joinRelative, joinRootPath, parentPath } from "./registry-paths";
import {
  ASSET_WRITE_WAIT_MS,
  RegistryGenerationClock,
  type AreaEmissionProcessor,
  type AssetCopyOptions,
  type AssetImportControl,
  type AssetRegistryOptions,
  type FileStamp,
  type FolderNode,
  type GuidConflict,
  type IndexedAsset,
  type OwnAssetWrite,
  type RegistryHost,
  type ThumbnailWriter,
  type UnreadableAsset,
} from "./registry-types";

export { FOLDER_MARKER_NAME, RegistryGenerationClock } from "./registry-types";
export { createImportLinks, type ImportLinks } from "./registry-import";
export type {
  AreaEmissionProcessor,
  AssetCopyOptions,
  AssetImportControl,
  AssetRegistryOptions,
  FolderNode,
  GuidConflict,
  IndexedAsset,
  OwnAssetWrite,
  ThumbnailWriter,
  UnreadableAsset,
} from "./registry-types";
export { contentEntryNameError } from "./registry-paths";

const textDecoder = new TextDecoder();

/** Why `AssetRegistry.close` refuses a write. */
const PROJECT_CLOSED = "The project was closed before this change was written.";

/**
 * Content-root-aware asset registry (.agents/reference/architecture/asset-registry.md).
 * Scanning and browsing only ever call `readHassetHeader`; payload bytes
 * load on demand through `payloadLoader`.
 */
/** Whether two catalog reads describe the same stored bytes. */
function sameLocator(a: AssetSourceLocator, b: AssetSourceLocator): boolean {
  return a.path === b.path && a.revision === b.revision && a.storageRevision === b.storageRevision &&
    a.totalSize === b.totalSize && a.payloadOffset === b.payloadOffset;
}

export class AssetRegistry {
  private readonly storage: ProjectStorage;
  private readonly blobs: BlobStore;
  private readonly loader: AccountedPayloadLoader;
  private readonly roots = new Map<string, ContentRoot>();
  private readonly byGuid = new Map<string, IndexedAsset>();
  private readonly indexChanges = new ChangedPaths();
  private readonly byPath = new NotedMap<IndexedAsset>(this.indexChanges, (path, asset) => this.assetEntered(path, asset));
  private readonly locatorRequests = new Map<string, { asset: IndexedAsset; promise: Promise<AssetSourceLocator> }>();
  /** Empty (or marker-backed) folders discovered during scan, keyed by storage path. */
  private readonly knownFolders = new NotedSet(this.indexChanges);
  /** Scanned files left unindexed because another file has their guid, by path. */
  private readonly guidConflicts = new Map<string, GuidConflict>();
  private readonly unreadableAssets = new Map<string, UnreadableAsset>();
  /**
   * Code source files (`.ts`) the scans found and the registry's own operations wrote, by path: a Code
   * asset whose `.ts` is not here is broken, and a `.ts` here takes its name from a new Code asset.
   */
  private readonly sourceFiles = new NotedSet(this.indexChanges);
  /** Model files (`.glb`) the scans listed, by path. */
  private readonly modelFiles = new Map<string, ModelSourceEntry>();
  /** guid -> guids of assets whose header `dependencies[]` names it. */
  private readonly inbound = new Map<string, Set<string>>();
  private encodeQueue: EncodeQueue | null = null;
  private encodeSettings: TextureEncodeSettings = {
    ...DEFAULT_TEXTURE_ENCODE_SETTINGS,
  };
  private thumbnailWriter: ThumbnailWriter | null = null;
  private readonly textureWriteChain = new Map<string, Promise<void>>();
  private folderWriteChain: Promise<void> = Promise.resolve();
  private readonly creationWrites = new Set<Promise<void>>();
  /**
   * Destination paths a create, duplicate, move or rename is writing right
   * now, case-folded as `moveStorageFile` treats spellings that alias. Each
   * operation claims its path synchronously with its index check, so two
   * overlapping writers cannot both pass the check before either indexes.
   */
  private readonly pathReservations = new Set<string>();
  /** Textures the indexed atlas referrers (Tileset, Sprite, Sprite Animation) sample. */
  private readonly atlas = new AtlasReferrerIndex(() => this.changed());
  private ownWriteListener: ((write: OwnAssetWrite) => void) | null = null;
  private ownSetChangeListener: ((change: OwnAssetSetChange) => void) | null = null;
  private createdTextureListener: ((asset: IndexedAsset) => void) | null = null;
  /**
   * Textures an alignment check is requeuing right now. Imports and
   * Duplicates run the pass outside the editor's serialized passes, so a
   * concurrent one skips them rather than queue a second copy.
   */
  private readonly alignmentRequeues: Set<string>;
  private readonly importingGuids = new Set<string>();
  /** Folder moves and deletes that run or wait. */
  private readonly folderWrites = new Set<Promise<void>>();
  /** What `withOperation` runs. */
  private readonly operations = new Set<Promise<void>>();
  private closed = false;
  private readonly clock: RegistryGenerationClock;
  private readonly runImport: ImportRunner;
  /** This registry as its `registry-*.ts` operation modules reach it (`createHost`). */
  private readonly host: RegistryHost;
  /** Class alias index of the catalog as of `generation`; dropped when any index change advances it. */
  private classAliasMemo: { generation: number; index: ClassAliasIndex } | null = null;
  /** Symbolic inbound references of the catalog as of `generation`; dropped like `classAliasMemo`. */
  private symbolicInboundMemo: { generation: number; index: ReadonlyMap<string, readonly string[]> } | null = null;
  /** Cached `list()` results as of `generation`; dropped whenever any index change advances it. */
  private listMemo: { generation: number; all: IndexedAsset[]; filtered: Map<string, IndexedAsset[]> } | null = null;

  /** New assets held in memory until saved (`createAsset`'s `pending`). */
  private readonly pendingWrites: PendingWrites | null;
  private readonly storedValueTypes: AssetRegistryOptions["storedValueTypes"];
  private readonly writeRefusal: AssetRegistryOptions["writeRefusal"];
  private readonly scansFor: AssetRegistryOptions["scansFor"];
  private readonly moveNotes?: () => MoveNotes | null;
  /** The roots whose scan has finished, each with the mount it belongs to: unmounting ends it. */
  private readonly mounts = new Map<string, symbol>();
  /** The last rescan asked for of each root: one runs at a time, or an older one's result could land last. */
  private readonly rescans = new Map<string, Promise<void>>();
  /** Running `rescanning` calls, and those that read every file. */
  private quietRescans = 0;
  private rereads = 0;

  constructor(storage: ProjectStorage, options: AssetRegistryOptions = {}) {
    this.storage = storage;
    this.blobs = options.blobs ?? createVfsBlobStore(storage);
    this.loader =
      options.payloadLoader ?? new AccountedPayloadLoader(storage, { blobs: this.blobs });
    this.alignmentRequeues = options.alignmentRequeues ?? new Set();
    this.clock = options.generationClock ?? new RegistryGenerationClock();
    this.runImport = options.runImport ?? importByExtension;
    this.pendingWrites = options.pendingWrites ?? null;
    this.storedValueTypes = options.storedValueTypes;
    this.writeRefusal = options.writeRefusal;
    this.scansFor = options.scansFor;
    this.moveNotes = options.moveNotes;
    this.host = this.createHost();
  }

  /**
   * Built once the constructor has set every field it passes on. Methods
   * call through `this` when they run, so they read reassigned fields then
   * and reach a public method replaced on the instance; never `.bind`.
   */
  private createHost(): RegistryHost {
    return {
      byGuid: this.byGuid,
      byPath: this.byPath,
      roots: this.roots,
      knownFolders: this.knownFolders,
      guidConflicts: this.guidConflicts,
      unreadableAssets: this.unreadableAssets,
      modelFiles: this.modelFiles,
      sourceFiles: this.sourceFiles,
      alignmentRequeues: this.alignmentRequeues,
      importingGuids: this.importingGuids,
      textureWriteChain: this.textureWriteChain,
      loader: this.loader,
      storedValueTypes: this.storedValueTypes,
      encodeQueue: () => this.encodeQueue,
      encodeSettings: () => this.encodeSettings,
      thumbnailWriter: () => this.thumbnailWriter,
      writeThumbnail: (assetGuid, bytes) => this.thumbnailWriter!(assetGuid, bytes),
      reportOwnWrite: (write) => this.ownWriteListener?.(write),
      reportOwnSetChange: (removed, added) => this.reportOwnSetChange(removed, added),
      runImport: (...args) => this.runImport(...args),
      list: (...args) => this.list(...args),
      readChunk: (...args) => this.readChunk(...args),
      getAssetLocator: (...args) => this.getAssetLocator(...args),
      isAtlasTexture: (...args) => this.isAtlasTexture(...args),
      withAssetWrite: (...args) => this.withAssetWrite(...args),
      createAsset: (...args) => this.createAsset(...args),
      deleteAsset: (...args) => this.deleteAsset(...args),
      createFolder: (...args) => this.createFolder(...args),
      withFolderWrite: (work) => this.withFolderWrite(work),
      setCompressionState: (...args) => this.setCompressionState(...args),
      retryTextureEncoding: (...args) => this.retryTextureEncoding(...args),
      reconcileTextureAlignment: (...args) => this.reconcileTextureAlignment(...args),
      changed: () => this.changed(),
      addKnownFolder: (path) => this.addKnownFolder(path),
      removeKnownFolder: (path) => this.removeKnownFolder(path),
      isPathReserved: (path) => this.isPathReserved(path),
      reservePath: (path, conflict) => this.reservePath(path, conflict),
      withReservedPath: (path, conflict, work, own) => this.withReservedPath(path, conflict, work, own),
      newAssetPath: (...args) => this.newAssetPath(...args),
      isAssetNameTaken: (...args) => this.isAssetNameTaken(...args),
      freeAssetName: (...args) => this.freeAssetName(...args),
      withCreationWrite: (work) => this.withCreationWrite(work),
      withCopyWrite: (guid, work) => this.withCopyWrite(guid, work),
      withOperation: (work) => this.withOperation(work),
      indexHeader: (...args) => this.indexHeader(...args),
      indexCreatedHeader: (...args) => this.indexCreatedHeader(...args),
      indexScannedHeader: (rootId, path, header, mtime, locator, scanned) => this.indexHeader(rootId, path, header, false, mtime, locator, false, scanned),
      removeFromIndex: (asset, preserveInbound) => this.removeFromIndex(asset, preserveInbound),
      previousCatalog: (root, path, stamp) => this.previousCatalog(root, path, stamp),
      scannedWriteSettled: async (path) => {
        if (!this.scansFor) return false;
        const { registry, changed } = this.scansFor;
        await registry.pathWritesSettled(path);
        return changed.has(path);
      },
      notedMove: (move, storages, work) => this.notedMove(move, storages, work),
      repathUnlistedFiles: (map) => this.repathUnlistedFiles(map),
      deleteAssetUnlocked: (guid) => this.deleteAssetUnlocked(guid),
      getRootOrThrow: (rootId) => this.getRootOrThrow(rootId),
      assertWritable: (root) => this.assertWritable(root),
      assertAssetWritable: (asset) => this.assertAssetWritable(asset),
      storageOf: (root) => this.storageOf(root),
      pendingOf: (root) => this.pendingOf(root),
      blobsOf: (root) => this.blobsOf(root),
      storageForAsset: (asset) => this.storageForAsset(asset),
      blobsForAsset: (asset) => this.blobsForAsset(asset),
      statMtime: (storage, path, written) => this.statMtime(storage, path, written),
      noteCompanion: (path, present) => this.noteCompanion(path, present),
      noteModelFile: (file) => { this.modelFiles.set(file.path, file); },
    };
  }

  /**
   * Monotonic change counter: it advances whenever what `list`, `getByGuid`,
   * `getByPath`, `folderTree`, `listRoots`, `showReferences` or
   * `isAtlasTexture` report may have changed (a header indexed or removed, a
   * move, a folder or root change, a Texture's compression state or committed
   * encode). Reads never advance it. Index entries are replaced, never
   * mutated, so memos keyed on it see every change. Registries sharing a
   * `generationClock` report the clock's latest value.
   */
  get generation(): number {
    return this.clock.value;
  }

  private changed(): void {
    this.clock.advance();
  }

  /** What the index holds of a path besides its asset, once it has one. */
  private assetEntered(path: string, { rootId, placeholder }: IndexedAsset): void {
    if (placeholder) return;
    // A scan met the file while a move was making it, and took it for a second one of its asset.
    if (this.guidConflicts.delete(path)) this.changed();
    // A write makes the folders it needs, also again after they were deleted, and they stay when the asset leaves.
    const prefix = this.roots.get(rootId)?.pathPrefix;
    for (let folder = parentPath(path); prefix !== undefined && folder.length > prefix.length && !this.knownFolders.has(folder); folder = parentPath(folder)) this.addKnownFolder(folder);
  }

  private addKnownFolder(path: string): void {
    if (this.knownFolders.has(path)) return;
    this.knownFolders.add(path);
    this.changed();
  }

  private removeKnownFolder(path: string): void {
    if (this.knownFolders.delete(path)) this.changed();
  }

  private isPathReserved(path: string): boolean {
    return this.pathReservations.has(foldNameCase(path)) || this.isPathTakenIgnoringCase(path);
  }

  /**
   * Whether an indexed asset, a known folder or a Code source holds `path` in any letter case (macOS,
   * Windows and iOS disks fold case, so `dup` and `Dup` are one name there). `own` (the asset or folder
   * a rename moves) does not count.
   */
  private isPathTakenIgnoringCase(path: string, own?: string): boolean {
    return this.pathHolderIgnoringCase(path, own) !== null;
  }

  /** The indexed asset, known folder or Code source that holds `path` in any letter case (not `own`), or null. */
  private pathHolderIgnoringCase(path: string, own?: string): { path: string; folder: boolean } | null {
    const key = foldNameCase(path);
    const holds = (other: string) => other !== own && foldNameCase(other) === key;
    for (const other of this.byPath.keys()) if (holds(other)) return { path: other, folder: false };
    for (const other of this.knownFolders) if (holds(other)) return { path: other, folder: true };
    for (const other of this.sourceFiles) if (holds(other)) return { path: other, folder: false };
    return null;
  }

  /**
   * Claim `path` for one write; the returned release is idempotent. Throws
   * `conflict` when another operation holds it or an asset, folder or Code
   * source has that path in any letter case (other than `own`, the entry a
   * rename moves). Call it before the operation's first await on that path.
   */
  private reservePath(path: string, conflict: string, own?: string): () => void {
    // A path Windows cannot hold is refused on every host (`portablePathProblem`).
    const portable = portablePathError(path);
    if (portable) throw new Error(portable);
    const key = foldNameCase(path);
    const holder = this.pathHolderIgnoringCase(path, own);
    // Another name in another letter case: one entry on macOS, Windows and iOS disks.
    if (holder && holder.path !== path && !this.pathReservations.has(key)) {
      throw new Error(caseOnlyNameMessage(holder.folder ? "folder" : "file", holder.path.slice(holder.path.lastIndexOf("/") + 1)));
    }
    if (this.pathReservations.has(key) || (this.byPath.has(path) && path !== own) || holder) throw new Error(conflict);
    this.pathReservations.add(key);
    let held = true;
    return () => {
      if (held) this.pathReservations.delete(key);
      held = false;
    };
  }

  /** Reserve synchronously, then hold `path` until `work` settles. */
  private async withReservedPath<T>(path: string, conflict: string, work: () => Promise<T>, own?: string): Promise<T> {
    const release = this.reservePath(path, conflict, own);
    try {
      return await work();
    } finally {
      release();
    }
  }

  /** Index a file this registry just created; never evicts another asset's entry. */
  private indexCreatedHeader(rootId: string, path: string, header: HassetHeader, mtime: number | null = null, locator?: AssetSourceLocator): IndexedAsset {
    const existing = this.byPath.get(path);
    if (existing && existing.header.guid !== header.guid) {
      throw new Error(`Asset already exists: ${path} (indexed as ${existing.header.guid})`);
    }
    const indexed = this.indexHeader(rootId, path, header, false, mtime, locator);
    return this.byGuid.get(header.guid) === indexed ? this.reportCreatedTexture(indexed) : indexed;
  }

  /** Bind the §3.5 encode scheduler (ProjectService owns the queue lifetime). */
  setEncodePipeline(
    queue: EncodeQueue | null,
    settings: TextureEncodeSettings = DEFAULT_TEXTURE_ENCODE_SETTINGS,
  ): void {
    this.encodeQueue = queue;
    this.encodeSettings = { ...DEFAULT_TEXTURE_ENCODE_SETTINGS, ...settings };
  }

  /**
   * Report the paths the registry's own operations add to or remove from the
   * index (create, import, duplicate, copy, move, delete, of an asset or a
   * folder), with their mtimes, so they are not mistaken for external changes.
   * Only roots in the project folder (`isProjectFolderRoot`); never a root
   * scan, mount or unmount.
   */
  setOwnSetChangeListener(listener: ((change: OwnAssetSetChange) => void) | null): void {
    this.ownSetChangeListener = listener;
  }

  private reportOwnSetChange(removed: readonly IndexedAsset[], added: readonly IndexedAsset[]): void {
    const listener = this.ownSetChangeListener;
    if (!listener) return;
    const reported = (asset: IndexedAsset) => {
      const root = this.roots.get(asset.rootId);
      return !asset.placeholder && root !== undefined && isProjectFolderRoot(root);
    };
    const change: OwnAssetSetChange = { added: {}, removed: {} };
    for (const asset of removed) if (reported(asset)) change.removed[asset.path] = asset.mtime ?? null;
    for (const asset of added) if (reported(asset)) change.added[asset.path] = asset.mtime ?? null;
    if (Object.keys(change.added).length > 0 || Object.keys(change.removed).length > 0) listener(change);
  }

  /** Report the registry's own file rewrites, so they are not mistaken for external changes. */
  setOwnWriteListener(listener: ((write: OwnAssetWrite) => void) | null): void {
    this.ownWriteListener = listener;
  }

  /**
   * Report each Texture the registry creates with a KTX2 encode already
   * committed (a `.hasset` import, a Duplicate or Copy): a new file, so its
   * committed encode is this session's own. Called as it is indexed, before
   * any alignment check sees it.
   */
  setCreatedTextureListener(listener: ((asset: IndexedAsset) => void) | null): void {
    this.createdTextureListener = listener;
  }

  private reportCreatedTexture(asset: IndexedAsset): IndexedAsset {
    const { header } = asset;
    if (header.type === "Texture" && header.chunks.some((chunk) => chunk.id === header.payload.ktx2ChunkId)) {
      this.createdTextureListener?.(asset);
    }
    return asset;
  }

  /** Write CB thumbnails into derived data (ProjectService supplies storage). */
  setThumbnailWriter(writer: ThumbnailWriter | null): void {
    this.thumbnailWriter = writer;
  }

  get payloadLoader(): AccountedPayloadLoader {
    return this.loader;
  }

  get accountedPayloadBytes(): number {
    return this.loader.accountedPayloadBytes;
  }

  /** Resolve a catalog snapshot without touching any payload. */
  async getAssetLocator(guid: string, options: StorageReadOptions = {}): Promise<AssetSourceLocator> {
    options.signal?.throwIfAborted();
    const asset = this.byGuid.get(guid);
    if (!asset || asset.placeholder) throw new Error(`Asset is unavailable: ${guid}`);
    const storage = this.storageForAsset(asset);
    if (asset.locator && storage.hasStrongSourceRevisions) {
      const current = await storage.readBinaryRange(asset.path, 0, 0, undefined, options);
      options.signal?.throwIfAborted();
      // Another read or a save may have re-indexed the entry meanwhile: what counts is whether the bytes just read are
      // the ones the current entry describes.
      const now = this.byGuid.get(guid);
      if (now !== asset) {
        if (now?.locator && now.path === asset.path && current.revision === now.locator.storageRevision && current.totalSize === now.locator.totalSize) return now.locator;
        throw new SourceRevisionChangedError(`Asset changed while resolving its catalog entry: ${guid}`);
      }
      if (current.revision === asset.locator.storageRevision && current.totalSize === asset.locator.totalSize) return asset.locator;
    }
    // Only unsignaled metadata refreshes share this promise. A scoped request
    // owns its transport signal; canceling it must not abort another consumer.
    const pending = options.signal ? undefined : this.locatorRequests.get(guid);
    if (pending?.asset === asset) return pending.promise;
    const promise = (async () => {
      const { header: stored, locator } = await readAssetCatalog(this.storageForAsset(asset), asset.path, options);
      // A Code header's dependencies come from its `.ts` now, as at every other indexing.
      const header = await headerFollowingCodeSource(this.storageForAsset(asset), asset.path, stored);
      options.signal?.throwIfAborted();
      const now = this.byGuid.get(guid);
      if (header.guid !== guid) throw new SourceRevisionChangedError(`Asset changed while resolving its catalog entry: ${guid}`);
      if (now !== asset) {
        // A concurrent read or save indexed this same catalog: accept it; anything else changed under the read.
        if (now?.locator && now.path === asset.path && sameLocator(now.locator, locator)) return now.locator;
        throw new SourceRevisionChangedError(`Asset changed while resolving its catalog entry: ${guid}`);
      }
      if (asset.locator?.revision === locator.revision && asset.locator.totalSize === locator.totalSize) return asset.locator;
      this.indexHeader(asset.rootId, asset.path, header, false, asset.mtime, locator);
      return locator;
    })();
    if (options.signal) return promise;
    this.locatorRequests.set(guid, { asset, promise });
    try { return await promise; }
    finally { if (this.locatorRequests.get(guid)?.promise === promise) this.locatorRequests.delete(guid); }
  }

  /** Load only the selected representation, with the catalog revision checked. */
  async readChunk(guid: string, chunkId: string, expectedRevision?: string, options: StorageReadOptions = {}): Promise<Uint8Array> {
    const locator = await this.getAssetLocator(guid, options);
    options.signal?.throwIfAborted();
    return this.readResolvedChunk(guid, chunkId, locator, expectedRevision, options);
  }

  /**
   * Read a chunk of a catalog snapshot the caller resolved earlier, without
   * resolving it again. A load of several chunks resolves once: every read is
   * still followed by a storage check against `locator`, so a save between two
   * chunks fails the read after it.
   */
  async readLocatedChunk(guid: string, chunkId: string, locator: AssetSourceLocator, expectedRevision?: string, options: StorageReadOptions = {}): Promise<Uint8Array> {
    options.signal?.throwIfAborted();
    const asset = this.byGuid.get(guid);
    if (!asset || asset.placeholder) throw new Error(`Asset is unavailable: ${guid}`);
    return this.readResolvedChunk(guid, chunkId, locator, expectedRevision, options);
  }

  private async readResolvedChunk(guid: string, chunkId: string, locator: AssetSourceLocator, expectedRevision: string | undefined, options: StorageReadOptions): Promise<Uint8Array> {
    if (expectedRevision !== undefined && locator.revision !== expectedRevision) throw new SourceRevisionChangedError(`Asset changed before reading chunk ${chunkId}: ${guid}`);
    const asset = this.byGuid.get(guid);
    if (!asset || asset.locator !== locator) throw new SourceRevisionChangedError(`Asset changed while preparing chunk ${chunkId}: ${guid}`);
    const entry = asset.header.chunks.find((chunk) => chunk.id === chunkId);
    if (!entry) throw new Error(`Missing chunk ${chunkId} in asset ${guid} (${asset.path})`);
    return this.loader.loadChunk(locator, entry, this.blobsForAsset(asset), this.storageForAsset(asset), options);
  }

  /** Size a chunk of a catalog snapshot the caller has just resolved, without refreshing it again. */
  async chunkByteLength(guid: string, chunkId: string, locator: AssetSourceLocator, expectedRevision?: string): Promise<number> {
    if (expectedRevision !== undefined && locator.revision !== expectedRevision) throw new SourceRevisionChangedError(`Asset changed before estimating chunk ${chunkId}: ${guid}`);
    const asset = this.byGuid.get(guid);
    if (!asset || asset.locator !== locator) throw new SourceRevisionChangedError(`Asset changed while estimating chunk ${chunkId}: ${guid}`);
    const entry = asset?.header.chunks.find((chunk) => chunk.id === chunkId);
    if (!asset || !entry) throw new Error(`Missing chunk ${chunkId} in asset ${guid}`);
    return entry.byteLength;
  }

  /** Document opening does not pull in retained originals or derived representations. */
  async readAssetDocument(guid: string, options: StorageReadOptions = {}): Promise<AssetDocument> {
    const locator = await this.getAssetLocator(guid, options);
    options.signal?.throwIfAborted();
    const asset = this.byGuid.get(guid);
    if (!asset || asset.placeholder) throw new Error(`Asset is unavailable: ${guid}`);
    const { header } = asset;
    const body = header.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID);
    const payload = body
      ? JSON.parse(textDecoder.decode(await this.readChunk(guid, body.id, locator.revision, options))) as Record<string, unknown>
      : header.payload;
    if (!body) await validateAssetSourceLocator(this.storageForAsset(asset), locator, options);
    options.signal?.throwIfAborted();
    if (this.byGuid.get(guid) !== asset) throw new Error(`Asset changed while reading document: ${guid}`);
    if (!body && Object.keys(payload).length === 0 && header.type !== "Audio") {
      throw new Error(`Asset ${guid} is missing its "${DOCUMENT_CHUNK_ID}" chunk or header payload`);
    }
    return { guid, type: header.type, name: header.name, version: header.version, payload };
  }

  /**
   * What the registry this one scans for read of a file its listing still shows as `stamp`. Only on storage whose
   * revisions tell every write apart: each payload read then checks the locator, and reads the catalog again if a write
   * kept both.
   */
  private previousCatalog(root: ContentRoot, path: string, stamp: FileStamp): AssetCatalogRead | null {
    if (!this.scansFor || this.scansFor.reread) return null;
    const { registry } = this.scansFor, known = registry.byPath.get(path), storage = this.storageOf(root);
    if (!known?.locator || known.placeholder || !known.scanned || !storage.hasStrongSourceRevisions) return null;
    if (known.scanned.size !== stamp.size || known.scanned.mtime !== stamp.mtime || registry.storageForAsset(known) !== storage) return null;
    return { header: known.header, locator: known.locator };
  }

  /**
   * Scan a root into the index. A folder that cannot be listed fails the mount and leaves the root unmounted: a
   * partial index would hide the folder's assets, and deleting that folder would remove them unseen. A root that is
   * mounted already is scanned again in place (`rescanRoot`).
   */
  async mountRoot(root: ContentRoot): Promise<void> {
    const mounted = this.roots.get(root.id);
    if (mounted && this.mounts.has(root.id) && mounted.pathPrefix === root.pathPrefix && this.storageOf(mounted) === this.storageOf(root)) return this.rescanRoot(root);
    if (mounted) this.unmountRoot(root.id);
    this.roots.set(root.id, root);
    this.changed();
    try {
      await this.walk(root);
    } catch (error) {
      // A remount of this id meanwhile owns the root now.
      if (this.roots.get(root.id) === root) this.unmountRoot(root.id);
      throw error;
    }
    if (this.roots.get(root.id) === root) this.mounts.set(root.id, Symbol());
  }

  private async walk(root: ContentRoot): Promise<void> {
    const storage = this.storageOf(root);
    if (storage.withReadScope) await storage.withReadScope((reader) => walkRoot(this.host, root, root.pathPrefix, reader));
    else await walkRoot(this.host, root, root.pathPrefix, storage);
  }

  /**
   * Scans a mounted root again. The registry goes on reading and writing meanwhile: the scan fills a registry of its
   * own, whose result is taken over in one step (`adoptRootScan`), so running and queued writes keep their order and
   * what they change is not lost to an older read. A scan that fails leaves the index as it was.
   */
  private rescanRoot(root: ContentRoot): Promise<void> {
    const mount = this.mounts.get(root.id), reread = this.rereads > 0;
    const rescan = (this.rescans.get(root.id) ?? Promise.resolve()).then(async () => {
      if (this.mounts.get(root.id) !== mount) return;
      const { paths: changed, stop } = this.indexChanges.watch();
      try {
        const scan = new AssetRegistry(this.storage, { blobs: this.blobs, scansFor: { registry: this, reread, changed } });
        await scan.mountRoot(root);
        if (this.mounts.get(root.id) !== mount) return;
        this.roots.set(root.id, root);
        const adopt = () => adoptRootScan(this.host, root, rootCatalog(scan.host, root), new Set(changed));
        if (this.quietRescans > 0) this.atlas.quietly(adopt);
        else adopt();
      } finally {
        stop();
      }
    });
    const settled = rescan.then(() => undefined, () => undefined);
    this.rescans.set(root.id, settled);
    void settled.then(() => { if (this.rescans.get(root.id) === settled) this.rescans.delete(root.id); });
    return rescan;
  }

  /**
   * Runs `work`, a rescan of the roots after something outside may have changed them. What it finds is on disk already,
   * so the atlas status listener is not told of it. `reread` reads every file, not only those the listing shows changed.
   */
  async rescanning<T>(work: () => Promise<T>, options: { reread?: boolean } = {}): Promise<T> {
    const reread = Number(options.reread === true);
    this.quietRescans += 1;
    this.rereads += reread;
    try { return await work(); }
    finally {
      this.quietRescans -= 1;
      this.rereads -= reread;
    }
  }

  /**
   * Asset files the scans left out of the index because an already indexed
   * file has the same guid. They stay on disk; a folder holding one cannot be
   * deleted here until the copy gets its own guid or is removed.
   */
  listGuidConflicts(): GuidConflict[] {
    return [...this.guidConflicts.values()];
  }

  /**
   * Asset files the scans left out of the index because their catalog cannot
   * be read. They stay on disk untouched; a folder holding one cannot be
   * deleted or moved to another root here until the file is fixed or removed.
   */
  listUnreadableAssets(): UnreadableAsset[] {
    return [...this.unreadableAssets.values()];
  }

  unmountRoot(rootId: string): void {
    const root = this.roots.get(rootId);
    this.mounts.delete(rootId);
    if (this.roots.delete(rootId)) this.changed();
    for (const asset of [...this.byGuid.values()]) {
      if (asset.rootId === rootId) {
        // Assets of other roots still name it: a remount of this root does not index them again.
        this.removeFromIndex(asset, true);
      }
    }
    for (const [path, conflict] of [...this.guidConflicts]) {
      if (conflict.rootId === rootId) this.guidConflicts.delete(path);
    }
    for (const [path, unreadable] of [...this.unreadableAssets]) {
      if (unreadable.rootId === rootId) this.unreadableAssets.delete(path);
    }
    for (const [path, file] of [...this.modelFiles]) {
      if (file.rootId === rootId) this.modelFiles.delete(path);
    }
    if (!root) return;
    for (const path of [...this.sourceFiles]) {
      if (isWithinFolder(path, root.pathPrefix)) this.noteCompanion(path, false);
    }
    // A remount walks storage again; folders removed meanwhile must not linger.
    const remaining = [...this.roots.values()];
    for (const folder of [...this.knownFolders]) {
      if (
        isWithinFolder(folder, root.pathPrefix) &&
        !remaining.some((other) => isWithinFolder(folder, other.pathPrefix))
      ) {
        this.removeKnownFolder(folder);
      }
    }
  }

  getRoot(rootId: string): ContentRoot | undefined {
    return this.roots.get(rootId);
  }

  listRoots(): ContentRoot[] {
    return [...this.roots.values()];
  }

  storageFor(rootId: string): ProjectStorage {
    return this.roots.get(rootId)?.storage ?? this.storage;
  }

  blobsFor(rootId: string): BlobStore {
    const root = this.roots.get(rootId);
    return root ? this.blobsOf(root) : this.blobs;
  }

  indexPlaceholder(guid: string): IndexedAsset {
    const existing = this.byGuid.get(guid);
    if (existing && !existing.placeholder) return existing;
    const header: HassetHeader = {
      chunks: [],
      dependencies: [],
      dependencyMetadataVersion: ASSET_DEPENDENCY_METADATA_VERSION,
      engineVersion: ENGINE_VERSION,
      guid,
      mode: "thin",
      name: "Missing Asset",
      parentClass: null,
      payload: {},
      requiredDependencies: [],
      type: "Unresolved",
      version: 0,
    };
    return this.indexHeader("unresolved", `__unresolved__/${guid}`, header, true);
  }

  getByGuid(guid: string): IndexedAsset | undefined {
    return this.byGuid.get(guid);
  }

  /** Full authored graph, including symbolic class references from old authoring contexts. */
  dependenciesFor(guid: string, header = this.byGuid.get(guid)?.header): string[] {
    return header ? resolveDependenciesWithClassAliases(header, () => this.classAliases()) : [];
  }

  /**
   * Required class identities resolve entirely from the mounted metadata catalog. `unresolved` is told of each Class no
   * asset, or more than one, answers to; without it, the first one throws.
   */
  requiredDependenciesFor(guid: string, header = this.byGuid.get(guid)?.header, unresolved?: (classId: string, ambiguous: boolean) => void): string[] {
    if (!header) throw new Error(`Required asset is missing: ${guid}`);
    return resolveDependenciesWithClassAliases(header, () => this.classAliases(), true, unresolved);
  }

  private classAliases(): ClassAliasIndex {
    const generation = this.generation;
    if (this.classAliasMemo?.generation !== generation) {
      this.classAliasMemo = { generation, index: buildClassAliasIndex(this.byGuid.values()) };
    }
    return this.classAliasMemo.index;
  }

  /**
   * Guid of each asset -> guids of the assets whose symbolic Class references resolve to it,
   * from the catalog as of `generation`. One pass over the catalog answers `showReferences`
   * for every asset, instead of one pass per asset asked about.
   */
  private symbolicInbound(): ReadonlyMap<string, readonly string[]> {
    const generation = this.generation;
    if (this.symbolicInboundMemo?.generation !== generation) {
      const index = new Map<string, string[]>();
      for (const asset of this.byGuid.values()) {
        if (!asset.header.classReferences?.length) continue;
        // `resolveDependenciesWithClassAliases` returns each target once.
        for (const target of resolveDependenciesWithClassAliases({ ...asset.header, dependencies: [] }, () => this.classAliases())) {
          const referrers = index.get(target);
          if (referrers) referrers.push(asset.header.guid);
          else index.set(target, [asset.header.guid]);
        }
      }
      this.symbolicInboundMemo = { generation, index };
    }
    return this.symbolicInboundMemo.index;
  }

  getByPath(path: string): IndexedAsset | undefined {
    return this.byPath.get(path);
  }

  list(filter?: { rootId?: string; type?: string }): IndexedAsset[] {
    const generation = this.generation;
    if (this.listMemo?.generation !== generation) {
      this.listMemo = { generation, all: [...this.byGuid.values()], filtered: new Map() };
    }
    const rootId = filter?.rootId;
    const type = filter?.type;
    if (!rootId && !type) return this.listMemo.all;
    const key = `${rootId ?? ""}\0${type ?? ""}`;
    let out = this.listMemo.filtered.get(key);
    if (!out) {
      out = this.listMemo.all.filter((asset) =>
        (!rootId || asset.rootId === rootId) && (!type || asset.header.type === type),
      );
      this.listMemo.filtered.set(key, out);
    }
    return out;
  }

  folderTree(rootId: string): FolderNode {
    const root = this.getRootOrThrow(rootId);
    return buildFolderTree(root, this.knownFolders, this.list({ rootId }));
  }

  /** Resolve symbolic classes alongside GUID edges without reading any payloads. */
  showReferences(guid: string): { outbound: string[]; inbound: string[] } {
    const symbolicInbound = this.byGuid.has(guid) ? this.symbolicInbound().get(guid) ?? [] : [];
    return {
      outbound: this.dependenciesFor(guid),
      inbound: [...new Set([
        ...(this.inbound.get(guid) ?? []),
        ...symbolicInbound,
      ])].sort(),
    };
  }

  /**
   * With `pending`, the new file is held in the storage's pending writes
   * instead of written: it is indexed, read, moved and deleted like any
   * other, and reaches disk when those writes are flushed (Save All).
   */
  async createAsset(
    rootId: string,
    relativePath: string,
    result: ImportResult,
    options: CreateAssetOptions = {},
  ): Promise<IndexedAsset> {
    return this.withCreationWrite(() => createAssetUnlocked(this.host, rootId, relativePath, result, options));
  }

  /**
   * Drop a discarded unsaved asset from the index without touching storage
   * (its pending file is already gone). Files on disk are deleted with `deleteAsset`.
   */
  forgetUnsavedAsset(guid: string): void {
    const asset = this.byGuid.get(guid);
    if (!asset || this.pendingWrites?.isPending(asset.path)) return;
    this.removeFromIndex(asset);
    this.reportOwnSetChange([asset], []);
  }

  /** True while `path` is a new asset held in memory, never saved (`createAsset`'s `pending`). */
  isUnsaved(path: string): boolean {
    return this.pendingWrites?.isPending(path) ?? false;
  }

  /** Re-read a .hasset header (one changed outside the editor, say) so catalog fields stay current; null for a missing file. */
  async reindexPath(path: string): Promise<IndexedAsset | null> {
    const rootId = this.rootIdForAsset(path);
    if (!rootId) return null;
    const storage = this.storageFor(rootId);
    let catalog: AssetCatalogRead;
    try {
      catalog = await readAssetCatalog(storage, path, {}, this.byPath.get(path)?.locator?.totalSize);
    } catch (error) {
      // Some hosts also report a file they cannot open as not found.
      if (isStorageNotFound(error) && !(await storage.exists(path))) return null;
      throw error;
    }
    return this.indexCatalog(rootId, storage, path, catalog);
  }

  /**
   * Index the `.hasset` an in-place save just wrote. From its own `bytes` where the write says what it left (its `mtime`):
   * storage is not read again, and another program's write in between is never taken for this one, as its revision and
   * mtime differ. Read back where it does not, since a separate `stat` could be of that other write.
   */
  async indexWrittenPath(path: string, bytes: Uint8Array, written: StorageWriteResult): Promise<IndexedAsset | null> {
    if (written.mtime === undefined) return this.reindexPath(path);
    const rootId = this.rootIdForAsset(path);
    if (!rootId) return null;
    const storage = this.storageFor(rootId);
    return this.indexCatalog(rootId, storage, path, await writtenAssetCatalog(storage, path, bytes, written), written);
  }

  /** The root indexing the asset at `path`; companion files (a Code asset's `.ts`) are never indexed. */
  private rootIdForAsset(path: string): string | undefined {
    if (!path.endsWith(".hasset")) return undefined;
    return this.byPath.get(path)?.rootId ?? [...this.roots.values()].find(
      (root) => path === root.pathPrefix || path.startsWith(`${root.pathPrefix}/`),
    )?.id;
  }

  private async indexCatalog(rootId: string, storage: ProjectStorage, path: string, { header: stored, locator }: AssetCatalogRead,
    written?: StorageWriteResult): Promise<IndexedAsset> {
    const header = await headerFollowingCodeSource(storage, path, stored);
    return this.indexHeader(rootId, path, header, false, await this.statMtime(storage, path, written), locator);
  }

  async deleteAsset(guid: string): Promise<void> {
    return this.withAssetWrite(guid, () => this.deleteAssetUnlocked(guid));
  }

  private async deleteAssetUnlocked(guid: string): Promise<void> {
    const asset = this.byGuid.get(guid);
    if (!asset) return;
    if (asset.placeholder) {
      this.removeFromIndex(asset);
      return;
    }
    const root = this.roots.get(asset.rootId);
    if (root) this.assertWritable(root);
    const storage = this.storageForAsset(asset);
    try {
      await storage.remove(asset.path);
    } catch (error) {
      // Another program deleted the file since the last scan: what was asked for is so.
      if (!isStorageNotFound(error) || await storage.exists(asset.path)) throw error;
    }
    this.removeFromIndex(asset);
    this.reportOwnSetChange([asset], []);
    // After the asset file: an interrupted delete leaves a stray `.ts`, never an asset without its source.
    await removeCompanion(this.host, storage, asset.path);
  }

  /**
   * Whether `asset` is gone once the writes queued on it finish. A delete closes the asset's tab and removes its file
   * before the index drops it, so whoever read the closed tab's file meanwhile fails on an asset that is no more.
   */
  async isDeletedAfterWrites(asset: IndexedAsset): Promise<boolean> {
    const { guid } = asset.header;
    await Promise.all([this.textureWriteChain.get(guid), this.folderWriteChain]);
    return !this.byGuid.has(guid);
  }

  /**
   * Why `deleteFolder(rootId, relativeFolder)` would refuse now (the folder holds a file the index does not list), or
   * null. Delete checks it before it closes a tab or rewrites a reference.
   */
  folderDeleteError(rootId: string, relativeFolder: string): string | null {
    return folderDeleteError(this.host, rootId, joinRootPath(this.getRootOrThrow(rootId), relativeFolder));
  }

  async deleteFolder(rootId: string, relativeFolder: string): Promise<void> {
    return this.withFolderWrite(() => deleteFolderUnlocked(this.host, rootId, relativeFolder));
  }

  async createFolder(rootId: string, relativeFolder: string): Promise<void> {
    return this.withCreationWrite(() => createFolderUnlocked(this.host, rootId, relativeFolder));
  }

  /** Moves an asset to a root-relative path, or into a folder, by the name its file has once the asset's writes are done (`movedAssetPath`). */
  async moveAsset(
    guid: string,
    rootId: string,
    to: string | { folder: string },
  ): Promise<IndexedAsset> {
    return this.withAssetWrite(guid, () => moveAssetUnlocked(this.host, guid, rootId, typeof to === "string" ? to : this.movedAssetPath(guid, rootId, to.folder)));
  }

  private async notedMove<T>(move: FileMove, storages: readonly ProjectStorage[], work: (id: string) => Promise<T>): Promise<T> {
    const notes = storages.every((storage) => storage === this.storage) ? this.moveNotes?.() : null;
    // Something in the way is refused by the move itself, and is never the move's own to clear up.
    const free = foldNameCase(move.from) === foldNameCase(move.to) || !(await this.storage.exists(move.to));
    if (!notes || !free) return work(newAssetGuid());
    return notes.during(this.storage, move, work);
  }

  /**
   * Runs `work`, which moves `items` (assets, and folders by their path in their root) into `folder` of `rootId` one
   * after another, with one note for all of them where each would write its own (`AssetRegistryOptions.moveNotes`). An
   * item that goes elsewhere than it would have gone at first, as when another asset took its file name, has its own.
   * One whose place is taken on disk is in none (`notedMove`): an open would take what is there for the move's own.
   */
  async notingSelection<T>(items: ReadonlyArray<{ guid: string } | { rootId: string; folder: string }>, rootId: string, folder: string, work: () => Promise<T>): Promise<T> {
    const notes = items.length > 1 ? this.moveNotes?.() : null, target = this.roots.get(rootId);
    if (!notes || !target || this.storageOf(target) !== this.storage) return work();
    const place = joinRootPath(target, folder), moves: FileMove[] = [];
    let there: Array<{ name: string }>;
    try { there = await this.storage.readdir(place); }
    catch { return work(); }
    const taken = new Set(there.map(({ name }) => foldNameCase(`${place}/${name}`)));
    for (const item of items) {
      const move = this.plannedMove(item, target, folder);
      if (!move || foldNameCase(move.from) === foldNameCase(move.to) || taken.has(foldNameCase(move.to))) continue;
      taken.add(foldNameCase(move.to));
      moves.push(move);
    }
    return moves.length > 1 ? notes.duringSelection(moves, work) : work();
  }

  /** The move of an item into `folder` of `target` as it would be made now; null for one that changes no file or is refused. */
  private plannedMove(item: { guid: string } | { rootId: string; folder: string }, target: ContentRoot, folder: string): FileMove | null {
    const asset = "guid" in item ? this.byGuid.get(item.guid) : undefined, source = this.roots.get("guid" in item ? asset?.rootId ?? "" : item.rootId);
    if (!source || this.storageOf(source) !== this.storage) return null;
    if (!("guid" in item)) {
      const name = item.folder.slice(item.folder.lastIndexOf("/") + 1);
      return { kind: "folder", name, from: joinRootPath(source, item.folder), to: joinRootPath(target, joinRelative(folder, name)) };
    }
    if (!asset || asset.placeholder || this.pendingWrites?.isPending(asset.path)) return null;
    try { return { kind: "asset", guid: item.guid, name: asset.header.name, from: asset.path, to: joinRootPath(target, this.movedAssetPath(item.guid, target.id, folder)) }; }
    catch { return null; }
  }

  /** Keep recorded guid conflicts and unreadable files pointing at files a move relocated. */
  private repathUnlistedFiles(map: (path: string) => string): void {
    for (const [path, conflict] of [...this.guidConflicts]) {
      const next = { ...conflict, path: map(conflict.path), indexedPath: map(conflict.indexedPath) };
      if (next.path === conflict.path && next.indexedPath === conflict.indexedPath) continue;
      this.guidConflicts.delete(path);
      // A rescan in the middle of the move met the file in both places: it is one file now.
      if (next.path !== next.indexedPath) this.guidConflicts.set(next.path, next);
    }
    for (const [path, unreadable] of [...this.unreadableAssets]) {
      const next = { ...unreadable, path: map(unreadable.path) };
      if (next.path === unreadable.path) continue;
      this.unreadableAssets.delete(path);
      this.unreadableAssets.set(next.path, next);
    }
  }

  /**
   * Why `moveFolder(rootId, relativeFolder, newParentRelative, newName)` would refuse now because of the portable path
   * rule (the folder or anything in it), or null. Rename shows it before anything is written.
   */
  folderMoveError(rootId: string, relativeFolder: string, newParentRelative: string, newName?: string): string | null {
    const root = this.getRootOrThrow(rootId);
    const fromPath = joinRootPath(root, relativeFolder);
    const folderName = newName?.trim() || relativeFolder.slice(relativeFolder.lastIndexOf("/") + 1);
    return portableSubtreeError(this.host, fromPath, joinRootPath(root, joinRelative(newParentRelative, folderName)));
  }

  /** The path `renameAsset(guid, newName, options)` would move the asset to now; throws what it would refuse. */
  renamedAssetPath(guid: string, newName: string, options: { classIdTaken?: (classId: string) => boolean } = {}): string {
    const asset = this.byGuid.get(guid);
    if (!asset) throw new Error(MISSING_ASSET);
    return renameTarget(this.host, asset, newName, options.classIdTaken).path;
  }

  /**
   * Give an asset a new display name (its header name) and the file name that name's safe stem gives
   * (`newAssetPath`). `classIdTaken` refuses class ids outside the registry (engine classes) for a Class.
   */
  async renameAsset(guid: string, newName: string, options: { classIdTaken?: (classId: string) => boolean } = {}): Promise<IndexedAsset> {
    return this.withAssetWrite(guid, () => renameAssetUnlocked(this.host, guid, newName, options.classIdTaken));
  }

  /** With `signal`, an abort before the copy is written throws and writes nothing. */
  async duplicateAsset(
    guid: string,
    rootId: string,
    targetFolderRelative = "",
    options: AssetCopyOptions = {},
  ): Promise<IndexedAsset> {
    options.signal?.throwIfAborted();
    const source = this.byGuid.get(guid);
    // First the copy is written with new member ids for a Class (`renewClassMemberIds`: its own calls follow them);
    // then its references to its source asset (a variable of its own type) are pointed at the copy, as a folder
    // copy's are, with the same member id map so nothing names an original member.
    const memberIds = new Map<string, string>();
    return this.withOperation(async () => {
      const duplicate = await this.withCopyWrite(guid, () => duplicateAssetUnlocked(this.host, guid, rootId, targetFolderRelative, options.signal, memberIds));
      const [copy] = source ? await remapFolderCopyReferences(this.host, [{ source, copy: duplicate }], memberIds) : [duplicate];
      await encodeCopiedTextures(this.host, [copy!]);
      options.onCopied?.(guid, copy!.header.guid);
      return copy!;
    });
  }

  /** Copy into a folder (same as duplicate with an explicit destination folder). */
  async copyAsset(
    guid: string,
    rootId: string,
    targetFolderRelative: string,
    options: AssetCopyOptions = {},
  ): Promise<IndexedAsset> {
    return this.duplicateAsset(guid, rootId, targetFolderRelative, options);
  }

  /**
   * With `signal`, an abort stops the copy between files and deletes the
   * partly written copy before throwing, so a canceled copy leaves nothing.
   */
  copyFolder(
    rootId: string,
    relativeFolder: string,
    targetParentRelative: string,
    options: AssetCopyOptions = {},
  ): Promise<string> {
    return this.withOperation(() => copyFolder(this.host, rootId, relativeFolder, targetParentRelative, options));
  }

  async duplicateFolder(
    rootId: string,
    relativeFolder: string,
    options: AssetCopyOptions = {},
  ): Promise<string> {
    const parent = relativeFolder.includes("/")
      ? relativeFolder.slice(0, relativeFolder.lastIndexOf("/"))
      : "";
    return this.copyFolder(rootId, relativeFolder, parent, options);
  }

  /**
   * Move a folder of `rootId` under `newParentRelative` of `targetRootId`
   * (the same root unless given), optionally renaming it.
   */
  async moveFolder(
    rootId: string,
    relativeFolder: string,
    newParentRelative: string,
    newName?: string,
    targetRootId = rootId,
  ): Promise<void> {
    return this.withFolderWrite(() => moveFolderUnlocked(this.host, rootId, relativeFolder, newParentRelative, newName, targetRootId));
  }

  importFile(
    rootId: string,
    folderRelative: string,
    fileName: string,
    bytes: Uint8Array,
    extras?: ImportFileExtras,
  ): Promise<IndexedAsset[]> {
    return importFile(this.host, rootId, folderRelative, fileName, bytes, extras);
  }

  /** The model files (`.glb`) that lie among the assets of writable roots, as the last scan listed them. */
  modelSourceFiles(): ModelSourceEntry[] {
    return [...this.modelFiles.values()];
  }

  /**
   * Imports a model file that lies among the assets, or, given the Model that follows it (`matchModelSources`), updates
   * that Model and what came with it to the version in `bytes`. Null when the Model has that version already.
   */
  followModelFile(
    file: Pick<ModelSourceEntry, "rootId" | "path">,
    modelGuid: string | null,
    bytes: Uint8Array,
    options?: FollowModelFileOptions,
  ): Promise<FollowedModelFile | null> {
    return followModelFile(this.host, file, modelGuid, bytes, options);
  }

  /** Points the assets of files imported with the same `links` at each other, once every file is in. */
  linkImportedAssets(links: ImportLinks): Promise<void> {
    return linkImportedAssets(this.host, links);
  }

  /**
   * Removes a Font's MSDF atlas: its `msdf-atlas` and `msdf-atlas-png` chunks and the representation flags they set,
   * in the header and a saved document chunk. Its source and facetype stay.
   */
  removeFontMsdfAtlas(guid: string): Promise<void> {
    return detachFromExistingAsset(this.host, guid, [FONT_MSDF_CHUNK_ID, FONT_MSDF_PNG_CHUNK_ID], withoutFontMsdfAtlas);
  }

  /**
   * Convert an environment Texture's kept `.hdr` again with another Face
   * Size, replacing its cube. Resolves false when nothing was written (the
   * Texture is read-only, gone, or its `.hdr` changed meanwhile). Throws when
   * it keeps no `.hdr` (imported before sources were kept, or from DDS/ENV).
   */
  reconvertHdrEnvironment(
    guid: string,
    faceSize: number,
    convert: HdrEnvironmentConverter,
    control: AssetImportControl = {},
  ): Promise<boolean> {
    return reconvertHdrEnvironment(this.host, guid, faceSize, convert, control);
  }

  /**
   * `canWrite`, when set, is asked right before the write with the header of
   * the file on disk it would replace; false skips it.
   */
  setCompressionState(
    guid: string,
    state: TextureCompressionState,
    options?: { error?: string; canWrite?: (guid: string, current: HassetHeader) => boolean },
  ): Promise<void> {
    return setCompressionState(this.host, guid, state, options);
  }

  /**
   * Store an encode under its chunk id and record what was committed:
   * `ktx2Width` / `ktx2Height` from the KTX2 header, and `ktx2BlockAlign`
   * whenever padding was requested (a no-op for a size already on the grid),
   * plus `ktx2Sha256`, the committed bytes these describe. The alignment pass
   * reads these instead of the chunk while that sha256 still matches.
   *
   * An encode on the grid for a Texture no atlas uses also drops older KTX2
   * chunks off the grid: the resolver binds a retained chunk whose id it
   * prefers, or the first one when none matches, which could be one off the
   * grid. An atlas keeps them (its own-size encode, should a Particle
   * Usage be switched back). Resolves false when nothing was written (the
   * Texture is gone or in a read-only root, or the job may not write the file
   * on disk now: `encodeJobMayWrite`).
   */
  commitCompressedTexture(result: EncodeJobResult): Promise<boolean> {
    return commitCompressedTexture(this.host, result);
  }

  /** Explicit asset processing/build work. Gameplay only consumes the committed chunk. */
  prepareAreaEmission(guid: string, process: AreaEmissionProcessor, options: { signal?: AbortSignal; onProgress?: (value: AreaEmissionProgress) => void } = {}): Promise<Uint8Array> {
    return prepareAreaEmission(this.host, guid, process, options);
  }

  /**
   * Re-encode a Texture. `payload` is an open tab's: its Usage, Downsample and
   * Compression Quality replace the saved header's, so a Details edit that has
   * not been saved yet encodes with its new settings.
   * Every job carries its source's sha256, so its commit writes nothing once
   * the file's source pixels changed. A `guard`ed re-encode (the alignment
   * pass) also writes no state before its commit, and its guard is asked
   * again when the job starts and before each write. A Texture in a
   * read-only root is never queued. A Texture has one job: repeating the
   * request it already has queues nothing, a request with changed settings
   * supersedes the older job (`EncodeQueue.enqueue`), and a guarded request
   * gives way to any job. Resolves false when nothing was requested (including
   * that last case), true when the Texture is queued, running or about to be
   * committed for this request. A `background` request waits behind every
   * other job (`EncodeJob.background`); `skip`, asked when the job starts, drops
   * it unencoded; an aborted `signal` queues nothing.
   */
  retryTextureEncoding(
    guid: string,
    options?: { maxDimension?: number; force?: boolean; payload?: Record<string, unknown>; guard?: EncodeJobGuard; background?: boolean; skip?: (path: string) => boolean; signal?: AbortSignal },
  ): Promise<boolean> {
    return retryTextureEncoding(this.host, guid, options);
  }

  /**
   * Re-queue textures whose `pending` job an earlier session left behind. A
   * Texture the queue already holds a job for is left to it (a remount rescans).
   * They wait behind every other job, and a failed one is left to the user.
   */
  requeueUncompressedTextures(options?: RequeueUncompressedOptions): Promise<number> {
    return requeueUncompressedTextures(this.host, options);
  }

  /** Paths of Scene and Class assets for ProjectDocument reconciliation. */
  listDocumentPaths(filter?: { rootId?: string }): { scenes: string[]; graphs: string[] } {
    const scenes: string[] = [];
    const graphs: string[] = [];
    for (const asset of this.byGuid.values()) {
      if (asset.placeholder || asset.header.type === "Unresolved") continue;
      if (filter?.rootId && asset.rootId !== filter.rootId) continue;
      if (asset.header.type === "Scene") scenes.push(asset.path);
      else if (asset.header.type === "Class") graphs.push(asset.path);
    }
    return { scenes: scenes.sort(), graphs: graphs.sort() };
  }

  /** A Tileset, Sprite or Sprite Animation samples this texture as an atlas. */
  isAtlasTexture(guid: string): boolean {
    return this.atlas.isAtlasTexture(guid);
  }

  /**
   * Report textures whose atlas status changed (a referrer saved, deleted,
   * duplicated, imported, or a plugin root mounted). Set after the initial
   * scan.
   */
  setAtlasStatusListener(listener: ((textureGuids: string[]) => void) | null): void {
    this.atlas.setListener(listener);
  }

  /**
   * Requeue `compressed` textures whose committed encode no longer matches
   * the alignment policy: a non-atlas encode off the 4-texel grid, or an atlas
   * encode that was padded. Particle is always aligned. Skips read-only roots
   * and textures `canWrite` refuses (the editor's rule for background
   * re-encodes). An aligned texture is never requeued. Returns the requeued
   * guids.
   */
  reconcileTextureAlignment(options: TextureAlignmentOptions = {}): Promise<string[]> {
    return reconcileTextureAlignment(this.host, options);
  }

  /**
   * Whether `reconcileTextureAlignment` would requeue this Texture, whatever
   * the editor's `canWrite`: its committed encode is stale for the alignment
   * policy, and no encode for it waits or runs. Texture Details offers
   * **Retry Encoding** for it, the user's own re-encode.
   */
  isTextureAlignmentStale(
    guid: string,
    options: { usage?: string; ktx2SizeCache?: Map<string, ImageSize | null> } = {},
  ): Promise<boolean> {
    return isTextureAlignmentStale(this.host, guid, options);
  }

  /** Serialize read/modify/write with derived chunks, document saves and moves. */
  withAssetWrite<T>(guid: string, work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error(PROJECT_CLOSED));
    const next = Promise.all([this.textureWriteChain.get(guid), this.folderWriteChain]).then(work);
    const settled = next.then(() => undefined, () => undefined);
    this.textureWriteChain.set(guid, settled);
    void settled.then(() => {
      if (this.textureWriteChain.get(guid) === settled) this.textureWriteChain.delete(guid);
    });
    return next;
  }

  /**
   * Resolves when the writes now running or queued on these assets have ended, whatever came of them, or after
   * `ASSET_WRITE_WAIT_MS`, or when `signal` aborts. A write changes the file and then its catalog entry, over a second
   * or more for a large Texture, and fails every read meanwhile: whoever retries such a read waits here first.
   */
  async assetWritesSettled(guids: Iterable<string>, signal?: AbortSignal): Promise<void> {
    await settled([...this.folderWrites, ...[...guids].flatMap((guid) => this.textureWriteChain.get(guid) ?? [])], signal);
  }

  /**
   * Whether a read of these assets that failed with `error` may succeed when it is made again after
   * `assetWritesSettled`: their source changed while it was read, or was gone from where the catalog had it because a
   * rename or move is taking it elsewhere, or has since the catalog was at `generation`.
   */
  isReadWorthRetrying(error: unknown, guids: Iterable<string>, generation: number): boolean {
    if (isAssetSourceRevisionChanged(error)) return true;
    if (!isAssetSourceMissing(error)) return false;
    const read = [...guids];
    return read.every((guid) => this.byGuid.has(guid)) &&
      (generation !== this.generation || this.folderWrites.size > 0 || read.some((guid) => this.textureWriteChain.has(guid)));
  }

  /** `assetWritesSettled` for whatever asset is at `path`; where there is none yet, for the files being created. */
  private async pathWritesSettled(path: string): Promise<void> {
    const guid = this.byPath.get(path)?.header.guid;
    await (guid === undefined ? settled([...this.creationWrites]) : this.assetWritesSettled([guid]));
  }

  /** New GUIDs are not in the asset queue yet, but their files belong in a pending move. */
  private withCreationWrite<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error(PROJECT_CLOSED));
    const next = this.folderWriteChain.then(work);
    this.trackCreation(next);
    return next;
  }

  /** A creation that reads the asset `guid`, whose own writes (a rename, an encode) end first and wait for it after. */
  private withCopyWrite<T>(guid: string, work: () => Promise<T>): Promise<T> {
    const next = this.withAssetWrite(guid, work);
    this.trackCreation(next);
    return next;
  }

  private trackCreation(write: Promise<unknown>): void {
    const settled = write.then(() => undefined, () => undefined);
    this.creationWrites.add(settled);
    void settled.then(() => this.creationWrites.delete(settled));
  }

  /**
   * Fence leaf writes before enumerating a tree; later writes enter after relocation. Save All writes the
   * unsaved assets under it too: an asset deleted or moved while its file is written would come back there.
   */
  withFolderWrite<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error(PROJECT_CLOSED));
    const pending = [this.folderWriteChain, ...this.textureWriteChain.values(), ...this.creationWrites];
    const next = Promise.all(pending).then(work);
    const settled = this.folderWriteChain = next.then(() => undefined, () => undefined);
    this.folderWrites.add(settled);
    void settled.then(() => this.folderWrites.delete(settled));
    return next;
  }

  /**
   * Reads files together (an export of the project) between writes: once the operations that run are done, an import
   * or a copy as a whole, and before later ones.
   */
  async withSettledFiles<T>(read: () => Promise<T>): Promise<T> {
    while (this.operations.size > 0) await Promise.all(this.operations);
    return this.withFolderWrite(read);
  }

  /** Several writes that belong together (a file's import, a folder's copy), which `close` lets finish. */
  private withOperation<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error(PROJECT_CLOSED));
    const next = work();
    this.trackOperation(next.then(() => undefined, () => undefined));
    return next;
  }

  private trackOperation(settled: Promise<void>): void {
    this.operations.add(settled);
    void settled.then(() => this.operations.delete(settled));
  }

  /**
   * Ends the registry with its project. What is being written, or waits for that, ends first, an import or a folder
   * copy as a whole; a write that comes later (an import that was still converting its file) is refused, so nothing
   * is cut short and nothing reaches the project that the storage holds next.
   */
  async close(): Promise<void> {
    for (;;) {
      const running = [...this.operations, ...this.folderWrites, ...this.creationWrites, ...this.textureWriteChain.values()];
      if (running.length === 0) break;
      await Promise.all(running);
    }
    this.closed = true;
  }

  private storageOf(root: ContentRoot): ProjectStorage {
    return root.storage ?? this.storage;
  }

  private pendingOf(root: ContentRoot): PendingWrites | null {
    return this.storageOf(root) === this.storage ? this.pendingWrites : null;
  }

  private blobsOf(root: ContentRoot): BlobStore {
    const storage = this.storageOf(root);
    const dir = contentRootBlobFolder(root);
    if (storage === this.storage && dir === BLOBS_DIR) return this.blobs;
    return createVfsBlobStore(storage, dir);
  }

  private assertWritable(root: ContentRoot): void {
    if (root.readOnly) {
      throw new Error(`${root.label ?? root.id} is read-only.`);
    }
  }

  private assertAssetWritable(asset: IndexedAsset): void {
    this.assertWritable(this.getRootOrThrow(asset.rootId));
    const refusal = this.writeRefusal?.(asset.path);
    if (refusal) throw new Error(`Can't change the ${assetTypeLabel(asset.header.type)} ${asset.header.name}. ${refusal}`);
  }

  private storageForAsset(asset: IndexedAsset): ProjectStorage {
    return this.storageFor(asset.rootId);
  }

  private blobsForAsset(asset: IndexedAsset): BlobStore {
    return this.blobsFor(asset.rootId);
  }

  private async statMtime(
    storage: ProjectStorage,
    path: string,
    written?: StorageWriteResult,
  ): Promise<number | null> {
    let mtime: number | null;
    try {
      mtime = written?.mtime !== undefined ? written.mtime : (await storage.stat(path)).mtime;
    } catch {
      mtime = null;
    }
    if (!isCodeAssetPath(path)) return mtime;
    // A Code asset changes when its `.ts` source does: its mtime is the later of the two files'.
    const source = codeSourcePathFor(path);
    let sourceMtime: number | null = null;
    let present = true;
    try {
      sourceMtime = (await storage.stat(source)).mtime;
    } catch {
      present = false;
    }
    this.noteCompanion(source, present);
    return combinedCodeMtime(mtime, present ? sourceMtime : undefined);
  }

  private noteCompanion(path: string, present: boolean): void {
    if (present === this.sourceFiles.has(path)) return;
    if (present) this.sourceFiles.add(path);
    else this.sourceFiles.delete(path);
    this.changed();
  }

  /** Whether the Code asset at `path` has no `.ts` source file (a broken asset). */
  isCodeSourceMissing(path: string): boolean {
    const asset = this.byPath.get(path);
    return !!asset && !asset.placeholder && isCodeAssetPath(path) && !this.sourceFiles.has(codeSourcePathFor(path));
  }

  /**
   * Every Code source (`.ts`) file the registry knows of, its Code assets' and stray ones alike. A new
   * Code asset whose `.ts` path is listed here would take another file's name.
   */
  sourceFilePaths(): ReadonlySet<string> {
    return this.sourceFiles;
  }

  /**
   * The root-relative path an asset named `name` gets in `folderRelative`: its safe file stem
   * (`uniqueAssetFileStem`) plus `suffix`, numbered (`_2`, `_3`) until no asset, folder, Code source or
   * held reservation has that path in any letter case and, for a Class or Code asset (`classAsset`),
   * no other Class or Code asset has that class id in any case and `classIdTaken` (engine classes)
   * does not refuse it. `except` is the asset a rename names again, whose own path stays free to it.
   */
  newAssetPath(
    rootId: string,
    folderRelative: string,
    name: string,
    suffix: string,
    options: { except?: string; classAsset?: boolean; classIdTaken?: (classId: string) => boolean } = {},
  ): string {
    const root = this.getRootOrThrow(rootId);
    const { except } = options;
    const exceptSource = except ? companionPathFor(except) ?? undefined : undefined;
    const taken = (path: string, own?: string) =>
      (this.pathReservations.has(foldNameCase(path)) && foldNameCase(path) !== (own === undefined ? undefined : foldNameCase(own))) || this.isPathTakenIgnoringCase(path, own);
    const classIds = options.classAsset
      ? new Set([...this.byGuid.values()]
        .filter((asset) => !asset.placeholder && asset.path !== except && isClassAssetType(asset.header.type))
        .map((asset) => foldNameCase(classIdForAssetPath(asset.path))))
      : null;
    const stem = uniqueAssetFileStem(name, (candidate) => {
      const path = joinRootPath(root, joinRelative(folderRelative, `${candidate}${suffix}`));
      if (taken(path, except)) return true;
      const source = companionPathFor(path);
      if (source && taken(source, exceptSource)) return true;
      if (!classIds) return false;
      // A Class's class id comes from its stem (`classIdForAssetPath`): ASCII stems are their own id.
      const classId = classIdForAssetPath(path);
      return classIds.has(foldNameCase(classId)) || options.classIdTaken?.(classId) === true;
    }, { suffix });
    const relative = joinRelative(folderRelative, `${stem}${suffix}`);
    // Numbering only lengthens a name: a path Windows cannot hold is refused, never shortened silently.
    const portable = portablePathError(joinRootPath(root, relative));
    if (portable) throw new Error(portable);
    return relative;
  }

  /**
   * Whether another asset of `type` in `folderRelative` is shown as `name` (letter case ignored): New Asset,
   * Rename and Move refuse a second asset of one name and type in a folder. Assets of different types share a
   * name; `newAssetPath` numbers their files.
   */
  isAssetNameTaken(rootId: string, folderRelative: string, name: string, type: string, exceptGuid?: string): boolean {
    return this.assetNamesIn(rootId, folderRelative, type, exceptGuid).has(foldNameCase(name.trim()));
  }

  /**
   * What a copy or import named `name` is shown as in `folderRelative`: that name, or the first numbered one (`Rock 2`)
   * no other asset of `type` is shown as there.
   */
  freeAssetName(rootId: string, folderRelative: string, name: string, type: string): string {
    const taken = this.assetNamesIn(rootId, folderRelative, type);
    return nextAssetCopyName(name, (candidate) => taken.has(foldNameCase(candidate)));
  }

  /**
   * The root-relative path a move gives an asset in `folderRelative`: its own file name, or, where another
   * asset, folder or reservation has that, the one `newAssetPath` numbers for its shown name. Refuses a folder
   * where another asset of its type shows its name. A Class or Code asset always keeps its file name, which is
   * its class id, so the move itself refuses a taken one.
   */
  private movedAssetPath(guid: string, rootId: string, folderRelative: string): string {
    const asset = this.byGuid.get(guid);
    if (!asset) throw new Error(MISSING_ASSET);
    const fileName = asset.path.slice(asset.path.lastIndexOf("/") + 1);
    const kept = joinRelative(folderRelative, fileName);
    const path = joinRootPath(this.getRootOrThrow(rootId), kept);
    if (path === asset.path) return kept;
    const { name, type } = asset.header;
    if (this.isAssetNameTaken(rootId, folderRelative, name, type, guid)) {
      throw new Error(`An asset named "${name}" already exists in this folder.`);
    }
    if (isClassAssetType(type) || !this.isPathReserved(path)) return kept;
    return this.newAssetPath(rootId, folderRelative, name, assetFileSuffix(fileName));
  }

  /** The names assets of `type` in `folderRelative` are shown as, letter case folded. */
  private assetNamesIn(rootId: string, folderRelative: string, type: string, exceptGuid?: string): Set<string> {
    const folder = joinRootPath(this.getRootOrThrow(rootId), folderRelative);
    const names = new Set<string>();
    for (const asset of this.byGuid.values()) {
      if (asset.placeholder || asset.header.guid === exceptGuid || parentPath(asset.path) !== folder) continue;
      if (asset.header.type === type) names.add(foldNameCase(asset.header.name.trim()));
    }
    return names;
  }

  private getRootOrThrow(rootId: string): ContentRoot {
    const root = this.roots.get(rootId);
    if (!root) {
      throw new Error(`Unknown content root: ${rootId}`);
    }
    return root;
  }

  private indexHeader(
    rootId: string,
    path: string,
    header: HassetHeader,
    placeholder = false,
    mtime: number | null = null,
    locator?: AssetSourceLocator,
    /** False for a root scan: what it indexes is on disk already, not the registry's own change. */
    own = true,
    scanned?: FileStamp,
  ): IndexedAsset {
    const indexed: IndexedAsset = { rootId, path, header, placeholder, mtime, locator, scanned };
    // A write that finishes after its root was unmounted leaves the index alone.
    if (!placeholder && !this.roots.has(rootId)) return indexed;
    // A file read (or written) whole again is no longer unreadable.
    if (!placeholder && this.unreadableAssets.delete(path)) this.changed();
    // The same catalog indexed again (a save's re-index after a read already indexed its bytes) keeps the entry: its
    // identity is what in-flight reads check for a change, so replacing it would fail them for nothing. A locator's
    // revision digests the header, so an equal locator means an equal header, unless a Code asset's dependencies
    // followed its `.ts` (`codeHeaderWithSourceReferences`), which the locator does not cover.
    const same = this.byGuid.get(header.guid);
    if (!placeholder && same && !same.placeholder && same.rootId === rootId && same.path === path &&
      this.byPath.get(path) === same && same.locator && locator && sameLocator(same.locator, locator) &&
      sameList(same.header.dependencies, header.dependencies) && sameList(same.header.requiredDependencies, header.requiredDependencies)) {
      if (mtime !== null) same.mtime = mtime;
      if (scanned) same.scanned = scanned;
      return same;
    }
    const existingAtPath = this.byPath.get(path);
    if (existingAtPath) this.removeFromIndex(existingAtPath, existingAtPath.header.guid === header.guid);
    const existingByGuid = this.byGuid.get(header.guid);
    if (existingByGuid) this.removeFromIndex(existingByGuid, true);
    // A new path joins the index, and the same asset at another path (a move) leaves it; re-indexing a path in place
    // changes no path, and its rewrite reports itself (`reportOwnWrite`) or is a save.
    const left = existingByGuid && existingByGuid.path !== path && !this.byPath.has(existingByGuid.path) ? [existingByGuid] : [];
    if (own) this.reportOwnSetChange(left, existingAtPath ? [] : [indexed]);

    this.byGuid.set(header.guid, indexed);
    this.byPath.set(path, indexed);
    this.changed();
    for (const dep of header.dependencies) {
      let set = this.inbound.get(dep);
      if (!set) {
        set = new Set();
        this.inbound.set(dep, set);
      }
      set.add(header.guid);
    }
    if (!placeholder) this.atlas.indexReferrer(header);
    return indexed;
  }

  private removeFromIndex(asset: IndexedAsset, preserveInbound = false): void {
    this.byGuid.delete(asset.header.guid);
    // By asset id: a rescan may have indexed the same file again while an operation held on to `asset`.
    if (this.byPath.get(asset.path)?.header.guid === asset.header.guid) this.byPath.delete(asset.path);
    this.changed();
    this.atlas.setReferrer(asset.header.guid, []);
    for (const dep of asset.header.dependencies) {
      const set = this.inbound.get(dep);
      set?.delete(asset.header.guid);
      if (set && set.size === 0) this.inbound.delete(dep);
    }
    // Remaining referrers are rewritten to None by Content Browser delete
    // (`ProjectService.clearDeletedAssetReferences`), not here — Skybox
    // Creator replace deletes then recreates the same guid.
    if (!preserveInbound) this.inbound.delete(asset.header.guid);
  }
}

function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  return a === b || (!!a && !!b && a.length === b.length && a.every((entry, index) => entry === b[index]));
}

/** Resolves when `writes`, none of which rejects, have ended, or after `ASSET_WRITE_WAIT_MS`, or when `signal` aborts. */
async function settled(writes: readonly Promise<void>[], signal?: AbortSignal): Promise<void> {
  if (!writes.length || signal?.aborted) return;
  let stop!: () => void;
  const stopped = new Promise<void>((resolve) => { stop = resolve; });
  const timer = setTimeout(stop, ASSET_WRITE_WAIT_MS);
  signal?.addEventListener("abort", stop, { once: true });
  try { await Promise.race([Promise.all(writes), stopped]); }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
