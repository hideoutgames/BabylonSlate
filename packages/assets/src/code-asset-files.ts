import {
  codeAssetSettings,
  codeSourcePathFor,
  isStorageNotFound,
  SourceRevisionChangedError,
  type CodeAssetSettings,
  type ProjectStorage,
  type ProjectStorageReader,
  type StorageReadOptions,
} from "@haptic/core";
import type { BlobStore } from "./blob-store";
import { DOCUMENT_CHUNK_ID } from "./document-chunk";
import type { HassetHeader } from "./hasset";
import { AccountedPayloadLoader, readAssetCatalog } from "./payload-loader";

/**
 * A Code asset is two sibling files: `<Name>.code.hasset` (header, Tick settings and defaults) and
 * `<Name>.ts` (the source, nothing else). Every reader and writer of a Code asset's files goes through
 * this module; nothing reads or writes the `.ts` file on its own.
 */

/** A `.ts` source as read: its text and the storage revision of the bytes it was read from. */
export interface CodeSourceRead {
  /** The file's text, a leading UTF-8 byte order mark removed; line endings as stored. */
  source: string;
  /** Opaque storage revision of the file read; another write changes it. */
  revision: string;
}

/** A Code asset as stored: its header, its settings, and its source (null when the `.ts` file is missing). */
export interface CodeAssetRead {
  header: HassetHeader;
  settings: CodeAssetSettings;
  source: string | null;
  sourceRevision: string | null;
}

const decoder = new TextDecoder("utf-8");
const encoder = new TextEncoder();
const UTF8_BOM = "﻿";

/** Source text from file bytes: UTF-8, with a byte order mark removed. */
export function decodeCodeSource(bytes: Uint8Array): string {
  // TextDecoder drops a leading BOM by default; a second strip covers text already decoded elsewhere.
  const text = decoder.decode(bytes);
  return text.startsWith(UTF8_BOM) ? text.slice(1) : text;
}

/**
 * The asset's `.ts` source, or null when the file does not exist. The text and revision come from one
 * read: a write landing during it is read again (three attempts).
 */
export async function readCodeSource(
  storage: ProjectStorageReader,
  assetPath: string,
  options: StorageReadOptions = {},
): Promise<CodeSourceRead | null> {
  const path = codeSourcePathFor(assetPath);
  for (let attempt = 1; ; attempt++) {
    try {
      const probe = await storage.readBinaryRange(path, 0, 0, undefined, options);
      const read = probe.totalSize === 0
        ? probe
        : await storage.readBinaryRange(path, 0, probe.totalSize, probe.revision, options);
      if (read.revision !== probe.revision || read.totalSize !== probe.totalSize) {
        throw new SourceRevisionChangedError(`Source changed while reading: ${path}`);
      }
      return { source: decodeCodeSource(read.bytes), revision: read.revision };
    } catch (error) {
      if (isStorageNotFound(error)) return null;
      if (!(error instanceof SourceRevisionChangedError) || attempt === 3) throw error;
    }
  }
}

/**
 * Reads a Code asset from storage: the header and settings from its `.code.hasset`, the source from its
 * `.ts`. A missing `.ts` reads as `source: null` (a broken asset); a missing `.code.hasset` fails.
 */
export async function readCodeAsset(
  storage: ProjectStorageReader,
  assetPath: string,
  options: { blobs?: BlobStore; signal?: AbortSignal } = {},
): Promise<CodeAssetRead> {
  const { header, locator } = await readAssetCatalog(storage, assetPath, { signal: options.signal });
  const entry = header.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID);
  const loader = new AccountedPayloadLoader(storage as ProjectStorage, { blobs: options.blobs });
  const body = entry ? await loader.loadChunk(locator, entry, undefined, undefined, { signal: options.signal }) : null;
  const stored = body ? JSON.parse(decoder.decode(body)) as unknown : header.payload;
  const source = await readCodeSource(storage, assetPath, { signal: options.signal });
  return {
    header,
    settings: codeAssetSettings(stored),
    source: source?.source ?? null,
    sourceRevision: source?.revision ?? null,
  };
}

/** What `writeCodeAsset` writes: the source when it changed, the `.code.hasset` when it changed. */
export interface CodeAssetWrite {
  /** The new source text; omitted when the source is unchanged (the `.ts` file is left alone). */
  source?: string;
  /**
   * Write the source only while the `.ts` is at this revision (the one the caller read; null: only while it is
   * missing). Otherwise nothing is written, the `.code.hasset` neither, and the write rejects with
   * `StorageWriteConflictError`. Omitted, the source replaces whatever the file holds.
   */
  expectedSourceRevision?: string | null;
  /** Writes the `.code.hasset` (callers encode it); omitted when it is unchanged. */
  writeAsset?: () => Promise<void>;
}

/**
 * Writes a Code asset's changed files: the `.ts` first, then the `.code.hasset`, so an interrupted
 * write never leaves an asset whose source is missing. Returns the revision the storage gave the
 * source it wrote (null when the source was not written): the bytes this write put there, never a
 * later write's.
 */
export async function writeCodeAsset(
  storage: ProjectStorage,
  assetPath: string,
  write: CodeAssetWrite,
): Promise<{ sourceRevision: string | null }> {
  let sourceRevision: string | null = null;
  if (write.source !== undefined) {
    // Beside the `.code.hasset`, whose folder the caller has made.
    const options = write.expectedSourceRevision === undefined ? {} : { expectedRevision: write.expectedSourceRevision };
    sourceRevision = (await storage.writeBinary(codeSourcePathFor(assetPath), encoder.encode(write.source), options)).revision;
  }
  await write.writeAsset?.();
  return { sourceRevision };
}

/** UTF-8 bytes of a source, as `writeCodeAsset` stores it (for pending writes and packages). */
export function encodeCodeSource(source: string): Uint8Array {
  return encoder.encode(source);
}
