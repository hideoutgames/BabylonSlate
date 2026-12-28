import type { PendingWrites, ProjectStorage, StorageWriteResult } from "@haptic/core";
import type { AreaEmissionProgress } from "./area-emission";
import type { BlobStore } from "./blob-store";
import type { StoredValueTypes } from "./class-asset-refs";
import type { ContentRoot } from "./content-root";
import type { EncodeQueue } from "./encode-queue";
import type { HassetHeader } from "./hasset";
import type { ImportNotice, ImportRunner } from "./importers";
import type { ModelSourceEntry } from "./model-source-file";
import type { MoveNotes, NewMoveNote } from "./move-notes";
import type { AccountedPayloadLoader, AssetCatalogRead, AssetSourceLocator } from "./payload-loader";
import type { AssetRegistry } from "./registry";
import type { TextureEncodeSettings } from "./texture-compression";

export type AreaEmissionProcessor = (request: { source: Uint8Array; sourceHash: string; mime?: string }, signal: AbortSignal, onProgress?: (progress: AreaEmissionProgress) => void) => Promise<Uint8Array>;

/** Index entry: header-only, never a decoded payload (engineplan §2.4). */
/** Cancellation and progress for asset and folder copies. */
export interface AssetCopyOptions {
  signal?: AbortSignal;
  /** Folder copies only: files copied so far out of the folder's total. */
  onProgress?: (copied: number, total: number) => void;
  /** Each asset copied and its copy, once the whole copy is written. */
  onCopied?: (sourceGuid: string, copyGuid: string) => void;
}

export interface IndexedAsset {
  rootId: string;
  path: string;
  header: HassetHeader;
  /** Storage snapshot for bounded payload reads; populated on scan or first request. */
  locator?: AssetSourceLocator;
  /** Missing plugin/dependency guid kept so references do not drop. */
  placeholder?: boolean;
  /** Filesystem mtime in ms, from `DirEntry` / `stat` when known. */
  mtime?: number | null;
  /** What the folder listing said of the file before a scan read this catalog; only for a file old enough to compare by it (`FileStamp`). */
  scanned?: FileStamp;
}

/**
 * A listed file's size and mtime. A later scan that lists the same two takes the catalog as it is instead of reading
 * the file, which holds only while no write can hide behind them: a scan records none for a file changed in the last
 * `FILE_STAMP_SETTLE_MS`, since a second write inside one tick of a disk's clock leaves the mtime as it was.
 */
export interface FileStamp {
  size: number;
  mtime: number;
}

/** The coarsest mtime a disk Haptic opens projects from keeps (FAT, two seconds). */
export const FILE_STAMP_SETTLE_MS = 2_000;

/** The longest a reader waits for writes of its assets before it reads them again (`AssetRegistry.assetWritesSettled`). */
export const ASSET_WRITE_WAIT_MS = 10_000;

export type ThumbnailWriter = (
  assetGuid: string,
  bytes: Uint8Array,
) => Promise<void>;

/**
 * The registry rewrote an asset file itself (Texture encode state, committed
 * encode, derived chunk, an import added to it, a copy or imported asset
 * pointed at the others that came with it): its mtime just before and after
 * that write.
 */
export interface OwnAssetWrite {
  path: string;
  previousMtime: number | null;
  mtime: number | null;
  /** What the write changed in the asset's document, when a save of the open document would not keep it. */
  rewrite?: (payload: Record<string, unknown>) => Record<string, unknown>;
}

export { FOLDER_MARKER_NAME } from "./package-files";

export interface FolderNode {
  name: string;
  path: string;
  children: FolderNode[];
  assets: string[];
}

/**
 * An asset file a scan left out of the index because an already indexed file
 * (`indexedPath`) has the same guid, such as a copy made outside the editor.
 */
export interface GuidConflict {
  rootId: string;
  path: string;
  guid: string;
  indexedPath: string;
}

/**
 * An asset file a scan left out of the index because its catalog cannot be
 * read (`UnreadableAssetError`): empty, cut short, a Git LFS pointer or an
 * invalid header. The file stays on disk untouched; `reason` says why.
 */
export interface UnreadableAsset {
  rootId: string;
  path: string;
  reason: string;
}

/**
 * Change counter behind `AssetRegistry.generation`. Registries that share one
 * clock (every remount of a project) advance it together, so a registry that
 * replaces another never reports an earlier or repeated generation.
 */
export class RegistryGenerationClock {
  private current = 0;

  get value(): number {
    return this.current;
  }

  /** Record a change to what a registry sharing this clock reports. */
  advance(): void {
    this.current += 1;
  }
}

export interface AssetRegistryOptions {
  payloadLoader?: AccountedPayloadLoader;
  blobs?: BlobStore;
  /**
   * Shared change counter. Pass the same clock to every remount so the
   * generation keeps rising when a new registry replaces the previous one.
   */
  generationClock?: RegistryGenerationClock;
  /**
   * Textures an alignment check is requeuing right now. Pass the same set to
   * every remount that shares one encode queue, so a check on the previous
   * registry and one on the next skip each other's Texture.
   */
  alignmentRequeues?: Set<string>;
  /**
   * Runs each file's importer for `importFile`; defaults to
   * `importByExtension`. The editor passes one that imports slow, pure-CPU
   * formats on a Web Worker.
   */
  runImport?: ImportRunner;
  /**
   * Where `createAsset(..., { pending: true })` holds new assets until they
   * are saved: the pending writes of the storage passed to the constructor.
   */
  pendingWrites?: PendingWrites;
  /**
   * What types the values the document at a path stores apart from their
   * declaration, in the given catalog, so copies and assets imported together
   * follow each other in them. The editor passes its own, which knows the node
   * catalog; without one only Data Definitions and Structures type values.
   */
  storedValueTypes?: StoredValueTypesOf;
  /**
   * Why the file of an asset the project has must not be written now (a teammate's lock), or null. Asked before an
   * import adds to one (a Font's representation, the bones a rig adds to its Skeleton) or removes what it added.
   */
  writeRefusal?: (path: string) => string | null;
  /** Where a move or rename that runs is noted until it ends, so that the next open can settle one that was cut short; null while there is no such place. */
  moveNotes?: () => MoveNotes | null;
  /**
   * The registry this one scans a root for (`AssetRegistry.mountRoot`). The catalog of a file the listing shows unchanged
   * (`FileStamp`) comes from it instead of the file, unless `reread`, and a file it is writing is waited for. `changed`:
   * the paths it has changed itself since the scan began.
   */
  scansFor?: { registry: AssetRegistry; reread: boolean; changed: ReadonlySet<string> };
}

/** See `AssetRegistryOptions.storedValueTypes`. */
export type StoredValueTypesOf = (catalog: Pick<AssetRegistry, "list" | "getByPath">) => (path: string) => StoredValueTypes;

/** Progress and cancellation for one `importFile` or HDR reconversion. */
export interface AssetImportControl {
  /**
   * Abort before or during the conversion writes nothing; an abort that lands
   * while the file's assets are written deletes the ones already made.
   */
  signal?: AbortSignal;
  /** Fraction of the file's conversion done, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Called for each thing the file holds that its import left out, once its assets are written. */
  onNotice?: (notice: ImportNotice) => void;
}

/**
 * What the registry's operation modules (`registry-*.ts`) reach of the
 * `AssetRegistry` they work for. The maps and sets are the registry's own;
 * every method calls through the registry when it runs, so the modules see
 * the registry's current fields, and a public method replaced on the
 * instance (a test spy) also sees their calls.
 */
export interface RegistryHost extends Pick<
  AssetRegistry,
  | "list"
  | "readChunk"
  | "getAssetLocator"
  | "isAtlasTexture"
  | "withAssetWrite"
  | "createAsset"
  | "deleteAsset"
  | "createFolder"
  | "withFolderWrite"
  | "setCompressionState"
  | "retryTextureEncoding"
  | "reconcileTextureAlignment"
  | "newAssetPath"
  | "isAssetNameTaken"
  | "freeAssetName"
> {
  readonly byGuid: Map<string, IndexedAsset>;
  readonly byPath: Map<string, IndexedAsset>;
  readonly roots: ReadonlyMap<string, ContentRoot>;
  readonly knownFolders: ReadonlySet<string>;
  readonly guidConflicts: Map<string, GuidConflict>;
  readonly unreadableAssets: Map<string, UnreadableAsset>;
  /** Model files (`.glb`) the scans listed, by path. */
  readonly modelFiles: Map<string, ModelSourceEntry>;
  /** Code source files (`.ts`) known to exist (`noteCompanion`). */
  readonly sourceFiles: ReadonlySet<string>;
  readonly alignmentRequeues: Set<string>;
  /** The guids that running imports are giving to assets they have not all written yet. */
  readonly importingGuids: Set<string>;
  readonly textureWriteChain: ReadonlyMap<string, Promise<void>>;
  readonly loader: AccountedPayloadLoader;
  encodeQueue(): EncodeQueue | null;
  encodeSettings(): TextureEncodeSettings;
  thumbnailWriter(): ThumbnailWriter | null;
  /** Run the current thumbnail writer, which the caller checked is set. */
  writeThumbnail(assetGuid: string, bytes: Uint8Array): Promise<void>;
  /** The host's types of stored values, if it gave any (`AssetRegistryOptions.storedValueTypes`). */
  readonly storedValueTypes: StoredValueTypesOf | undefined;
  /** Tell the own-write listener, if any. */
  reportOwnWrite(write: OwnAssetWrite): void;
  /** Tell the own set-change listener, if any, that these entries left and joined the index (a move is both). */
  reportOwnSetChange(removed: readonly IndexedAsset[], added: readonly IndexedAsset[]): void;
  runImport(...args: Parameters<ImportRunner>): ReturnType<ImportRunner>;
  changed(): void;
  addKnownFolder(path: string): void;
  removeKnownFolder(path: string): void;
  isPathReserved(path: string): boolean;
  reservePath(path: string, conflict: string): () => void;
  /** `own`: the path a rename or move leaves, which may differ from `path` only in letter case. */
  withReservedPath<T>(path: string, conflict: string, work: () => Promise<T>, own?: string): Promise<T>;
  withCreationWrite<T>(work: () => Promise<T>): Promise<T>;
  /** A creation that reads the asset `guid`, inside that asset's own queue. */
  withCopyWrite<T>(guid: string, work: () => Promise<T>): Promise<T>;
  /** Several writes that belong together, which `AssetRegistry.close` lets finish. */
  withOperation<T>(work: () => Promise<T>): Promise<T>;
  indexHeader(
    rootId: string,
    path: string,
    header: HassetHeader,
    placeholder?: boolean,
    mtime?: number | null,
    locator?: AssetSourceLocator,
  ): IndexedAsset;
  indexCreatedHeader(rootId: string, path: string, header: HassetHeader, mtime?: number | null, locator?: AssetSourceLocator): IndexedAsset;
  /** Index a file a root scan found: what is on disk already, so never reported as the registry's own change. */
  indexScannedHeader(
    rootId: string,
    path: string,
    header: HassetHeader,
    mtime: number | null,
    locator: AssetSourceLocator,
    scanned?: FileStamp,
  ): IndexedAsset;
  /** Drops an entry from the index; `preserveInbound` keeps who refers to it, for an asset that is indexed again. */
  removeFromIndex(asset: IndexedAsset, preserveInbound?: boolean): void;
  /** What `AssetRegistryOptions.scansFor` read of a file still listed as `stamp`, or null. */
  previousCatalog(root: ContentRoot, path: string, stamp: FileStamp): AssetCatalogRead | null;
  /**
   * Waits, for a bounded time, for the write `AssetRegistryOptions.scansFor` runs on the file at `path`. Whether that
   * registry has changed the asset there since the scan began.
   */
  scannedWriteSettled(path: string): Promise<boolean>;
  /**
   * Runs a move of files between `storages` while a note says so (`AssetRegistryOptions.moveNotes`), once the place it
   * goes to is known to be free. `work` names what it keeps aside by the id it gets (`moveBackupPath`).
   */
  notedMove<T>(move: Exclude<NewMoveNote, { kind: "class" }>, storages: readonly ProjectStorage[], work: (id: string) => Promise<T>): Promise<T>;
  /** Keep recorded guid conflicts and unreadable files pointing at files a move relocated. */
  repathUnlistedFiles(map: (path: string) => string): void;
  deleteAssetUnlocked(guid: string): Promise<void>;
  getRootOrThrow(rootId: string): ContentRoot;
  assertWritable(root: ContentRoot): void;
  /** Rejects changing an asset's own file: its root is read-only, or `AssetRegistryOptions.writeRefusal` refuses it. */
  assertAssetWritable(asset: IndexedAsset): void;
  storageOf(root: ContentRoot): ProjectStorage;
  /** The pending writes of a root on the registry's own storage, else null. */
  pendingOf(root: ContentRoot): PendingWrites | null;
  blobsOf(root: ContentRoot): BlobStore;
  storageForAsset(asset: IndexedAsset): ProjectStorage;
  blobsForAsset(asset: IndexedAsset): BlobStore;
  /**
   * An asset file's mtime; for a Code asset the later of its `.code.hasset` and its `.ts` source,
   * whose presence it records (`noteCompanion`), so an edit to either counts as a change. `written`: the write that just
   * stored the file, whose own mtime is taken without asking storage again.
   */
  statMtime(storage: ProjectStorage, path: string, written?: StorageWriteResult): Promise<number | null>;
  /** Record that a companion file (a Code asset's `.ts`) exists at `path` now, or no longer does. */
  noteCompanion(path: string, present: boolean): void;
  /** Record a model file (`.glb`) a scan listed. */
  noteModelFile(file: ModelSourceEntry): void;
}
