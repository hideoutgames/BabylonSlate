import type { ProjectStorage, ProjectStorageReader, StorageRangeRead, StorageReadOptions, StorageWriteResult } from "@haptic/core";
import { isStorageNotFound, SourceRevisionChangedError } from "@haptic/core";
import {
  HASSET_PREFIX_BYTES,
  readHassetHeader,
  readHassetHeaderLength,
  type HassetHeader,
  type ChunkEntry,
} from "./hasset";
import { concatBytes, sha256Hex } from "./bytes";
import { createVfsBlobStore, type BlobStore } from "./blob-store";

/** A file snapshot. A save invalidates this locator even if the path is unchanged. */
export interface AssetSourceLocator {
  path: string;
  /** Header digest plus the adapter token: safe for retained-resource cache keys. */
  revision: string;
  /** Adapter token used only for bounded storage reads. It may be metadata-derived. */
  storageRevision: string;
  totalSize: number;
  payloadOffset: number;
}

export interface AssetCatalogRead {
  header: HassetHeader;
  locator: AssetSourceLocator;
}

/**
 * Bytes a catalog read with a size hint asks for at once: the prefix, the
 * header and (for a header that fits) the start of the payload, in one range
 * read instead of two. Typical headers are about a kilobyte; on the Capacitor
 * bridge, which base64-encodes every read, 8 KiB is about 11 KB of transfer,
 * cheaper than a second bridge round trip.
 */
export const SPECULATIVE_CATALOG_READ_BYTES = 8192;

/**
 * Read only the bounded prefix and JSON header; never allocate an inline payload.
 * With `sizeHint` (the file size a directory listing reported) on storage
 * with `speculativeRangeReads`, the first read
 * asks for up to `SPECULATIVE_CATALOG_READ_BYTES` (never past the hinted end,
 * since a range read never reads past the end of a file), and a second read
 * fetches only what of the header that did not cover. A hint the file no
 * longer matches is harmless: a shorter file fails that read, which is then
 * made again as two reads without one.
 * A file that is not a readable `.hasset` (empty, cut short, a Git LFS
 * pointer, an invalid header) rejects with {@link UnreadableAssetError}.
 */
export async function readAssetCatalog(
  storage: ProjectStorageReader,
  path: string,
  options: StorageReadOptions = {},
  sizeHint?: number | null,
): Promise<AssetCatalogRead> {
  return (await readAssetCatalogStart(storage, path, options, sizeHint)).catalog;
}

/** {@link readAssetCatalog} with the file's first bytes its read already holds: the header, and what a hinted read got past it. */
async function readAssetCatalogStart(
  storage: ProjectStorageReader,
  path: string,
  options: StorageReadOptions,
  sizeHint: number | null | undefined,
): Promise<{ catalog: AssetCatalogRead; start: Uint8Array }> {
  options.signal?.throwIfAborted();
  const speculative = storage.speculativeRangeReads === true && typeof sizeHint === "number" && Number.isSafeInteger(sizeHint)
    ? Math.min(sizeHint, SPECULATIVE_CATALOG_READ_BYTES)
    : 0;
  let prefix: StorageRangeRead | undefined;
  if (speculative > HASSET_PREFIX_BYTES) {
    try {
      prefix = await storage.readBinaryRange(path, 0, speculative, undefined, options);
    } catch (error) {
      // Not every bridge keeps the range error's class, so any failure is
      // retried as the exact reads below, which fail as they always have.
      options.signal?.throwIfAborted();
      if (error instanceof SourceRevisionChangedError || isStorageNotFound(error)) throw error;
    }
  }
  prefix ??= await readCatalogPrefix(storage, path, options);
  options.signal?.throwIfAborted();
  const headerLength = await unreadableUnless(storage, path, prefix, options, () => readHassetHeaderLength(prefix.bytes));
  const payloadOffset = HASSET_PREFIX_BYTES + headerLength;
  if (payloadOffset > prefix.totalSize) throw new UnreadableAssetError(path, CUT_SHORT_HEADER);
  let headerBytes: Uint8Array;
  if (payloadOffset <= prefix.bytes.byteLength) {
    headerBytes = prefix.bytes.subarray(0, payloadOffset);
  } else {
    const have = prefix.bytes.byteLength;
    const body = await storage.readBinaryRange(path, have, payloadOffset - have, prefix.revision, options);
    options.signal?.throwIfAborted();
    if (body.totalSize !== prefix.totalSize || body.revision !== prefix.revision) throw new SourceRevisionChangedError(`Asset changed while reading its header: ${path}`);
    if (body.bytes.byteLength !== payloadOffset - have) throw new UnreadableAssetError(path, CUT_SHORT_HEADER);
    headerBytes = concatBytes([prefix.bytes, body.bytes]);
  }
  const header = await unreadableUnless(storage, path, prefix, options, () => readHassetHeader(headerBytes));
  const catalog = await catalogOf(storage, path, header, headerBytes, prefix);
  options.signal?.throwIfAborted();
  return { catalog, start: prefix.bytes.byteLength > headerBytes.byteLength ? prefix.bytes : headerBytes };
}

/**
 * A stored asset's header and its chunk `chunkId` (null when it has none), verified and from one version of the file.
 * With `sizeHint` a small file takes one read: the chunk is mostly in what the header's read brought.
 */
export async function readStoredAssetChunk(
  storage: ProjectStorage,
  path: string,
  chunkId: string,
  options: { blobs?: BlobStore; sizeHint?: number | null } = {},
): Promise<{ header: HassetHeader; data: Uint8Array | null }> {
  const { catalog: { header, locator }, start } = await readAssetCatalogStart(storage, path, {}, options.sizeHint);
  const entry = header.chunks.find((chunk) => chunk.id === chunkId);
  if (!entry) return { header, data: null };
  if ("inline" in entry.locator) {
    const from = locator.payloadOffset + entry.locator.inline.offset;
    const data = start.slice(from, from + entry.byteLength);
    if (data.byteLength === entry.byteLength) {
      if (await sha256Hex(data) !== entry.sha256) throw new Error(`Hash mismatch for chunk ${entry.id} in ${path}`);
      return { header, data };
    }
  }
  return { header, data: await new AccountedPayloadLoader(storage, { blobs: options.blobs }).loadChunk(locator, entry) };
}

/**
 * What `readAssetCatalog` would read of the `.hasset` a write just stored: its own `bytes`, at the revision the write
 * returned. Anything that writes the file afterwards has another revision, so this never passes for its content.
 */
export function writtenAssetCatalog(storage: ProjectStorageReader, path: string, bytes: Uint8Array, written: StorageWriteResult): Promise<AssetCatalogRead> {
  const headerBytes = bytes.subarray(0, HASSET_PREFIX_BYTES + readHassetHeaderLength(bytes));
  return catalogOf(storage, path, readHassetHeader(headerBytes), headerBytes, { revision: written.revision, totalSize: bytes.byteLength });
}

/** The catalog of a file whose header (`headerBytes`) was read at `source`'s revision. */
async function catalogOf(storage: ProjectStorageReader, path: string, header: AssetCatalogRead["header"], headerBytes: Uint8Array,
  source: Pick<StorageRangeRead, "revision" | "totalSize">): Promise<AssetCatalogRead> {
  // Strong-revision storage guarantees distinct storage revisions on every write, so
  // the adapter token itself uniquely identifies the catalog without hashing the header.
  const revision = storage.hasStrongSourceRevisions
    ? source.revision
    : JSON.stringify([source.revision, await sha256Hex(headerBytes)]);
  const locator = {
    path,
    revision,
    storageRevision: source.revision,
    totalSize: source.totalSize,
    payloadOffset: headerBytes.byteLength,
  };
  for (const entry of header.chunks) validateChunkBounds(locator, entry);
  return { header, locator };
}

/**
 * A `.hasset` file whose catalog cannot be read: empty, cut short, not a
 * `.hasset` at all (such as a Git LFS pointer left in its place) or with an
 * invalid header. `reason` says which, for the person who has to fix the file.
 */
export class UnreadableAssetError extends Error {
  override readonly name = "UnreadableAssetError";
  readonly path: string;
  readonly reason: string;
  constructor(path: string, reason: string, options?: ErrorOptions) {
    super(`Cannot read ${path}: ${reason}`, options);
    this.path = path;
    this.reason = reason;
  }
}

const CUT_SHORT_HEADER = "the file ends inside its header";
/** The first line of a Git LFS pointer file, which a clone without LFS leaves in place of the file. */
const GIT_LFS_POINTER = new TextEncoder().encode("version https://git-lfs.github.com/spec/");

/** The fixed prefix; a file shorter than it (which a range read refuses) is unreadable. */
async function readCatalogPrefix(storage: ProjectStorageReader, path: string, options: StorageReadOptions): Promise<StorageRangeRead> {
  try {
    return await storage.readBinaryRange(path, 0, HASSET_PREFIX_BYTES, undefined, options);
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof SourceRevisionChangedError || isStorageNotFound(error)) throw error;
    const { totalSize } = await storage.readBinaryRange(path, 0, 0, undefined, options);
    if (totalSize === 0) throw new UnreadableAssetError(path, "the file is empty", { cause: error });
    if (totalSize < HASSET_PREFIX_BYTES) throw new UnreadableAssetError(path, CUT_SHORT_HEADER, { cause: error });
    // Its bytes landed between the two reads: a browser creates a new file empty.
    if (error instanceof RangeError) throw Object.assign(new SourceRevisionChangedError(`Source revision changed: ${path}`), { cause: error });
    throw error;
  }
}

/** Run a parse of bytes already read; its failure is the file's, so it names the file and why. */
async function unreadableUnless<T>(storage: ProjectStorageReader, path: string, prefix: StorageRangeRead, options: StorageReadOptions, parse: () => T): Promise<T> {
  try {
    return parse();
  } catch (error) {
    if (await isGitLfsPointer(storage, path, prefix, options)) {
      throw new UnreadableAssetError(path, "this file is a Git LFS pointer; fetch LFS files", { cause: error });
    }
    const reason = error instanceof SyntaxError ? "its header is not valid JSON" : error instanceof Error ? error.message : String(error);
    throw new UnreadableAssetError(path, reason, { cause: error });
  }
}

async function isGitLfsPointer(storage: ProjectStorageReader, path: string, prefix: StorageRangeRead, options: StorageReadOptions): Promise<boolean> {
  const length = GIT_LFS_POINTER.byteLength;
  if (prefix.totalSize < length) return false;
  // Bytes already read that differ settle it without another read.
  for (let index = 0; index < Math.min(length, prefix.bytes.byteLength); index++) {
    if (prefix.bytes[index] !== GIT_LFS_POINTER[index]) return false;
  }
  const bytes = prefix.bytes.byteLength >= length
    ? prefix.bytes
    : (await storage.readBinaryRange(path, 0, length, prefix.revision, options)).bytes;
  return GIT_LFS_POINTER.every((byte, index) => bytes[index] === byte);
}

/** Weak timestamp/size tokens require a bounded header check before publication. */
export async function validateAssetSourceLocator(storage: ProjectStorageReader, asset: AssetSourceLocator, options: StorageReadOptions = {}): Promise<void> {
  options.signal?.throwIfAborted();
  if (storage.hasStrongSourceRevisions) {
    const current = await storage.readBinaryRange(asset.path, 0, 0, asset.storageRevision, options);
    options.signal?.throwIfAborted();
    if (current.revision === asset.storageRevision && current.totalSize === asset.totalSize) return;
  } else {
    const { locator } = await readAssetCatalog(storage, asset.path, options);
    if (locator.revision === asset.revision && locator.totalSize === asset.totalSize) return;
  }
  throw new SourceRevisionChangedError(`Asset changed during loading: ${asset.path}`);
}

function validateChunkBounds(asset: AssetSourceLocator, entry: ChunkEntry): void {
  if (!("inline" in entry.locator)) return;
  const { offset, length } = entry.locator.inline;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 ||
    !Number.isSafeInteger(asset.payloadOffset + offset + length) ||
    asset.payloadOffset + offset + length > asset.totalSize ||
    entry.byteLength !== length) {
    throw new UnreadableAssetError(asset.path, `chunk ${entry.id} lies outside the file, which may be cut short`);
  }
}

export interface AccountedPayloadLoaderOptions {
  blobs?: BlobStore;
}

export interface PayloadChunkRequest {
  id: number;
  path: string;
  chunkId: string;
  revision: string;
  status: "loading" | "succeeded" | "failed";
  requestedBytes: number;
  /** Bytes returned to this request, including bytes rejected by validation. */
  payloadBytes: number;
  error?: string;
}

export interface PayloadLoaderSnapshot {
  requests: number;
  succeeded: number;
  failed: number;
  pending: number;
  /** Successful bytes since resetAccounting; actual storage I/O is separate. */
  accountedPayloadBytes: number;
  /** At most 128 recent requests; contains no payload or decoded object references. */
  recentRequests: PayloadChunkRequest[];
}

/**
 * Reads one selected chunk from a catalog snapshot. This counter describes
 * successfully validated payload requests; actual I/O belongs to storage
 * diagnostics, and retained bytes belong to the session loading service.
 */
const MAX_VERIFIED_INLINE_CHUNKS = 4096;
const MAX_VERIFIED_BLOBS = 4096;

export class AccountedPayloadLoader {
  private readonly blobs: BlobStore;
  private readonly storage: ProjectStorage;
  private accounted = 0;
  private requests = 0;
  private succeeded = 0;
  private failed = 0;
  private readonly recentRequests: PayloadChunkRequest[] = [];
  /** Session-verified inline chunks keyed by `(path, storageRevision, chunkId, sha256)`. */
  private readonly verifiedInlineChunks = new Set<string>();
  /**
   * Session-verified externalized blobs per BlobStore, keyed by `(blobId, blobRevision, byteLength, sha256)`.
   * Bound to the blob file's strong storage revision so an in-place overwrite always re-verifies SHA-256.
   */
  private readonly verifiedBlobs = new WeakMap<BlobStore, Set<string>>();

  constructor(storage: ProjectStorage, options: AccountedPayloadLoaderOptions = {}) {
    this.storage = storage;
    this.blobs = options.blobs ?? createVfsBlobStore(storage);
  }

  /** Record a chunk already hashed by this session (e.g. just written) so immediate read-back skips re-hashing. */
  markInlineChunkVerified(path: string, storageRevision: string, chunkId: string, sha256: string): void {
    const key = `${path}\0${storageRevision}\0${chunkId}\0${sha256}`;
    if (this.verifiedInlineChunks.has(key)) return;
    if (this.verifiedInlineChunks.size >= MAX_VERIFIED_INLINE_CHUNKS) {
      const oldest = this.verifiedInlineChunks.values().next().value;
      if (oldest !== undefined) this.verifiedInlineChunks.delete(oldest);
    }
    this.verifiedInlineChunks.add(key);
  }

  private markBlobVerified(blobs: BlobStore, key: string): void {
    let table = this.verifiedBlobs.get(blobs);
    if (!table) this.verifiedBlobs.set(blobs, table = new Set());
    if (table.has(key)) return;
    if (table.size >= MAX_VERIFIED_BLOBS) {
      const oldest = table.values().next().value;
      if (oldest !== undefined) table.delete(oldest);
    }
    table.add(key);
  }

  async loadChunk(
    asset: AssetSourceLocator,
    entry: ChunkEntry,
    blobs: BlobStore = this.blobs,
    storage: ProjectStorageReader = this.storage,
    options: StorageReadOptions = {},
  ): Promise<Uint8Array> {
    const request: PayloadChunkRequest = {
      id: ++this.requests,
      path: asset.path,
      chunkId: entry.id,
      revision: asset.revision,
      status: "loading",
      requestedBytes: entry.byteLength,
      payloadBytes: 0,
    };
    this.recentRequests.push(request);
    if (this.recentRequests.length > 128) this.recentRequests.shift();
    try {
      const data = await this.loadValidatedChunk(asset, entry, blobs, storage, request, options);
      request.status = "succeeded";
      this.succeeded += 1;
      return data;
    } catch (cause) {
      request.status = "failed";
      request.error = (cause instanceof Error ? cause.message : String(cause)).slice(0, 512);
      this.failed += 1;
      throw cause;
    }
  }

  private async loadValidatedChunk(
    asset: AssetSourceLocator,
    entry: ChunkEntry,
    blobs: BlobStore,
    storage: ProjectStorageReader,
    request: PayloadChunkRequest,
    options: StorageReadOptions,
  ): Promise<Uint8Array> {
    options.signal?.throwIfAborted();
    validateChunkBounds(asset, entry);
    let data: Uint8Array;
    let blobCacheKey: string | null = null;
    if ("inline" in entry.locator) {
      const { offset, length } = entry.locator.inline;
      const result = await storage.readBinaryRange(asset.path, asset.payloadOffset + offset, length, asset.storageRevision, options);
      request.payloadBytes = result.bytes.byteLength;
      options.signal?.throwIfAborted();
      if (result.totalSize !== asset.totalSize || result.revision !== asset.storageRevision) throw new SourceRevisionChangedError(`Asset changed while reading chunk ${entry.id}: ${asset.path}`);
      if (result.bytes.byteLength !== length) throw new Error(`Length mismatch for chunk ${entry.id} in ${asset.path}`);
      data = result.bytes;
    } else {
      if (blobs.readBlobWithRevision && storage.hasStrongSourceRevisions === true) {
        const result = await blobs.readBlobWithRevision(entry.locator.blob, entry.byteLength, options);
        data = result.data;
        blobCacheKey = `${entry.locator.blob}\0${result.revision}\0${entry.byteLength}\0${entry.sha256}`;
      } else {
        if (blobs.blobByteLength &&
          await blobs.blobByteLength(entry.locator.blob, options) !== entry.byteLength) {
          throw new Error(`Length mismatch for chunk ${entry.id} in ${asset.path}`);
        }
        options.signal?.throwIfAborted();
        data = await blobs.readBlob(entry.locator.blob, options);
      }
    }
    request.payloadBytes = data.byteLength;
    options.signal?.throwIfAborted();
    if (data.byteLength !== entry.byteLength) {
      throw new Error(`Length mismatch for chunk ${entry.id} in ${asset.path}`);
    }
    const isInline = "inline" in entry.locator;
    const strongInline = isInline && storage.hasStrongSourceRevisions === true;
    const inlineCacheKey = strongInline ? `${asset.path}\0${asset.storageRevision}\0${entry.id}\0${entry.sha256}` : null;
    const alreadyVerified = inlineCacheKey
      ? this.verifiedInlineChunks.has(inlineCacheKey)
      : blobCacheKey !== null && (this.verifiedBlobs.get(blobs)?.has(blobCacheKey) ?? false);
    if (!alreadyVerified) {
      const hash = await sha256Hex(data);
      options.signal?.throwIfAborted();
      if (hash !== entry.sha256) {
        throw new Error(`Hash mismatch for chunk ${entry.id} in ${asset.path}`);
      }
      if (inlineCacheKey) this.markInlineChunkVerified(asset.path, asset.storageRevision, entry.id, entry.sha256);
      else if (blobCacheKey) this.markBlobVerified(blobs, blobCacheKey);
    }
    // For inline chunks on strong-revision storage, readBinaryRange already asserted
    // result.revision === asset.storageRevision && result.totalSize === asset.totalSize atomically.
    // Blobs and weak-revision storage still validate the locator after the read.
    if (!strongInline) {
      await validateAssetSourceLocator(storage, asset, options);
    }
    this.accounted += data.byteLength;
    return data;
  }

  get accountedPayloadBytes(): number {
    return this.accounted;
  }

  snapshot(): PayloadLoaderSnapshot {
    return {
      requests: this.requests,
      succeeded: this.succeeded,
      failed: this.failed,
      pending: this.requests - this.succeeded - this.failed,
      accountedPayloadBytes: this.accounted,
      recentRequests: this.recentRequests.map((request) => ({ ...request })),
    };
  }

  resetAccounting(): void {
    this.accounted = 0;
  }
}
