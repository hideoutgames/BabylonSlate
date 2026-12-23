import { isStorageNotFound } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  PendingWrites,
  ProjectFolderHandle,
  ProjectStorage,
  ProjectStorageReader,
  StorageRangeRead,
  StorageReadMetrics,
  StorageReadOptions,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";
import { checkStorageRevision, checkWriteRevision, validateStorageRange } from "./storage-range";
import { byName } from "./project-path";

interface PendingEntry {
  readonly bytes: Uint8Array;
  readonly mtime: number;
  readonly revision: string;
}

/** What `flush` wrote, and each path it could not write (still pending). */
export interface PendingFlushResult {
  written: string[];
  /** For each file written, the pending revision readers saw and the one the inner storage now reports. */
  revisions: { path: string; pending: string; revision: string }[];
  failed: { path: string; error: unknown }[];
}

type Reader = Pick<ProjectStorageReader, "readBinary" | "readBinaryRange" | "exists" | "readdir" | "stat">;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Project-relative form: no leading `./` or `/`, no empty or `.` segments; `..` is refused. */
function normalizePath(path: string): string {
  const parts = path.split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.includes("..")) throw new Error(`Path escapes project root: ${path}`);
  return parts.join("/");
}

function isBelow(path: string, folder: string): boolean {
  return folder === "" ? path !== "" : path.startsWith(`${folder}/`);
}

/**
 * A `ProjectStorage` over another that holds some files in memory until they
 * are flushed: unsaved new assets. Reads (`readBinary`, ranges, `exists`,
 * `stat`, `readdir`) answer pending paths from memory first, then the inner
 * storage; a write to a pending path replaces its pending bytes; `remove` of a
 * pending path (or a folder holding some) drops them. Every other write goes
 * through. Each pending write gets a new revision (`pending:<n>`), never one
 * the inner storage reports, so caches keyed by revision see every change.
 * Binding or releasing a project folder drops everything pending.
 */
export class PendingWriteStorage implements ProjectStorage, PendingWrites {
  private readonly entries = new Map<string, PendingEntry>();
  private readonly listeners = new Set<() => void>();
  private nextRevision = 0;
  readonly needsReconnect?: () => Promise<boolean>;
  readonly reconnectFolder?: (validate?: (candidate: ProjectStorage) => Promise<void>) => Promise<ProjectFolderHandle>;
  readonly deleteProject?: (handle: ProjectFolderHandle) => Promise<void>;
  readonly readStoredManifest?: (handle: ProjectFolderHandle) => Promise<string>;
  readonly withReadScope?: <T>(operation: (storage: ProjectStorageReader) => Promise<T>) => Promise<T>;
  readonly getReadMetrics?: () => StorageReadMetrics;
  readonly listStagedWrites?: (path: string) => Promise<DirEntry[]>;

  private readonly inner: ProjectStorage;

  constructor(inner: ProjectStorage) {
    this.inner = inner;
    if (inner.needsReconnect) this.needsReconnect = () => inner.needsReconnect!();
    if (inner.reconnectFolder) this.reconnectFolder = (validate) => inner.reconnectFolder!(validate);
    if (inner.deleteProject) this.deleteProject = (handle) => inner.deleteProject!(handle);
    if (inner.readStoredManifest) this.readStoredManifest = (handle) => inner.readStoredManifest!(handle);
    if (inner.getReadMetrics) this.getReadMetrics = () => inner.getReadMetrics!();
    if (inner.listStagedWrites) this.listStagedWrites = (path) => inner.listStagedWrites!(path);
    if (inner.withReadScope) {
      this.withReadScope = <T>(operation: (storage: ProjectStorageReader) => Promise<T>) =>
        inner.withReadScope!((reader) => operation(this.overlayReader(reader)));
    }
  }

  get hasStrongSourceRevisions(): boolean { return this.inner.hasStrongSourceRevisions === true; }
  get speculativeRangeReads(): boolean { return this.inner.speculativeRangeReads === true; }

  // Pending writes -----------------------------------------------------------

  stage(path: string, bytes: Uint8Array): void {
    const key = normalizePath(path);
    if (!key) throw new Error("Cannot write to root path");
    const added = !this.entries.has(key);
    this.entries.set(key, this.entry(bytes));
    if (added) this.emit();
  }

  isPending(path: string): boolean {
    return this.entries.has(normalizePath(path));
  }

  pendingPaths(): string[] {
    return [...this.entries.keys()].sort();
  }

  discard(paths?: readonly string[]): void {
    if (!paths) {
      if (this.entries.size === 0) return;
      this.entries.clear();
      this.emit();
      return;
    }
    let changed = false;
    for (const path of paths) {
      const key = normalizePath(path);
      for (const pending of [...this.entries.keys()]) {
        if (pending === key || isBelow(pending, key)) changed = this.entries.delete(pending) || changed;
      }
    }
    if (changed) this.emit();
  }

  /**
   * Write pending files (all, or those of `paths`) to the inner storage,
   * creating their folders, and stop holding each one written. A file whose
   * write fails stays pending and is reported; one written to again while
   * its write ran stays pending with the newer bytes.
   */
  async flush(paths?: readonly string[]): Promise<PendingFlushResult> {
    const listed = paths ? [...new Set(paths.map(normalizePath))].filter((path) => this.entries.has(path)) : this.pendingPaths();
    // Asset files last: the plain files beside one (a Code asset's `.ts` source) land first, so an
    // interrupted flush never leaves an asset on disk without them.
    const targets = [...listed.filter((path) => !path.endsWith(".hasset")), ...listed.filter((path) => path.endsWith(".hasset"))];
    const result: PendingFlushResult = { written: [], revisions: [], failed: [] };
    for (const path of targets) {
      const entry = this.entries.get(path);
      if (!entry) continue;
      let written: StorageWriteResult;
      try {
        const slash = path.lastIndexOf("/");
        if (slash > 0) await this.inner.mkdir(path.slice(0, slash), true);
        written = await this.inner.writeBinary(path, entry.bytes);
      } catch (error) {
        result.failed.push({ path, error });
        continue;
      }
      if (this.entries.get(path) === entry) {
        this.entries.delete(path);
        result.written.push(path);
        result.revisions.push({ path, pending: entry.revision, revision: written.revision });
      }
    }
    if (result.written.length > 0) this.emit();
    return result;
  }

  /** Called whenever the set of pending paths changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private entry(bytes: Uint8Array): PendingEntry {
    return { bytes: new Uint8Array(bytes), mtime: Date.now(), revision: `pending:${++this.nextRevision}` };
  }

  /** Pending children of `folder`: files by entry, folders that only pending files imply as null. */
  private pendingChildren(folder: string): Map<string, PendingEntry | null> {
    const children = new Map<string, PendingEntry | null>();
    for (const [path, entry] of this.entries) {
      if (!isBelow(path, folder)) continue;
      const rest = folder ? path.slice(folder.length + 1) : path;
      const slash = rest.indexOf("/");
      if (slash < 0) children.set(rest, entry);
      else if (!children.has(rest.slice(0, slash))) children.set(rest.slice(0, slash), null);
    }
    return children;
  }

  private holdsBelow(folder: string): boolean {
    for (const path of this.entries.keys()) if (isBelow(path, folder)) return true;
    return false;
  }

  // Project folders ----------------------------------------------------------

  async pickProjectFolder(): Promise<ProjectFolderHandle> {
    const handle = await this.inner.pickProjectFolder();
    this.discard();
    return handle;
  }

  async openDocumentsProject(name: string): Promise<ProjectFolderHandle> {
    const handle = await this.inner.openDocumentsProject(name);
    this.discard();
    return handle;
  }

  async openKnownFolder(handle: ProjectFolderHandle): Promise<ProjectFolderHandle> {
    const bound = await this.inner.openKnownFolder(handle);
    this.discard();
    return bound;
  }

  listProjects(): Promise<ProjectFolderHandle[]> { return this.inner.listProjects(); }
  getCurrentFolder(): ProjectFolderHandle | null { return this.inner.getCurrentFolder(); }

  async releaseFolder(): Promise<void> {
    this.discard();
    await this.inner.releaseFolder();
  }

  // Reads --------------------------------------------------------------------

  private overlayReader(base: Reader & Partial<ProjectStorageReader>): ProjectStorageReader {
    return {
      get hasStrongSourceRevisions() { return base.hasStrongSourceRevisions === true; },
      get speculativeRangeReads() { return base.speculativeRangeReads === true; },
      ...(base.getReadMetrics ? { getReadMetrics: () => base.getReadMetrics!() } : {}),
      readText: async (path, options) => textDecoder.decode(await this.readBinaryOver(base, path, options)),
      readBinary: (path, options) => this.readBinaryOver(base, path, options),
      readBinaryRange: (path, offset, length, revision, options) => this.readRangeOver(base, path, offset, length, revision, options),
      exists: (path) => this.existsOver(base, path),
      readdir: (path) => this.readdirOver(base, path),
      stat: (path) => this.statOver(base, path),
    };
  }

  private async readBinaryOver(base: Reader, path: string, options?: StorageReadOptions): Promise<Uint8Array> {
    const entry = this.entries.get(normalizePath(path));
    if (!entry) return base.readBinary(path, options);
    options?.signal?.throwIfAborted();
    return new Uint8Array(entry.bytes);
  }

  private async readRangeOver(base: Reader, path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions): Promise<StorageRangeRead> {
    const entry = this.entries.get(normalizePath(path));
    if (!entry) return base.readBinaryRange(path, offset, length, expectedRevision, options);
    options?.signal?.throwIfAborted();
    validateStorageRange(offset, length, entry.bytes.byteLength);
    checkStorageRevision(path, entry.revision, expectedRevision);
    return { bytes: entry.bytes.slice(offset, offset + length), totalSize: entry.bytes.byteLength, revision: entry.revision, actualBytesRead: length };
  }

  private async existsOver(base: Reader, path: string): Promise<boolean> {
    const key = normalizePath(path);
    if (this.entries.has(key) || (key && this.holdsBelow(key))) return true;
    return base.exists(path);
  }

  private async statOver(base: Reader, path: string): Promise<FileStat> {
    const key = normalizePath(path);
    const entry = this.entries.get(key);
    if (entry) return { isDir: false, size: entry.bytes.byteLength, mtime: entry.mtime };
    try {
      return await base.stat(path);
    } catch (error) {
      if (isStorageNotFound(error) && key && this.holdsBelow(key)) return { isDir: true, size: null, mtime: null };
      throw error;
    }
  }

  private async readdirOver(base: Reader, path: string): Promise<DirEntry[]> {
    const key = normalizePath(path);
    const pending = this.pendingChildren(key);
    let listed: DirEntry[];
    try {
      listed = await base.readdir(path);
    } catch (error) {
      if (!isStorageNotFound(error) || pending.size === 0) throw error;
      listed = [];
    }
    if (pending.size === 0) return listed;
    const merged = listed.filter((entry) => {
      const held = pending.get(entry.name);
      return held === undefined || (held === null && entry.isDir);
    });
    const present = new Set(merged.map((entry) => entry.name));
    for (const [name, entry] of pending) {
      if (present.has(name)) continue;
      merged.push(entry
        ? { name, isDir: false, size: entry.bytes.byteLength, mtime: entry.mtime }
        : { name, isDir: true, size: null, mtime: null });
    }
    return byName(merged);
  }

  readText(path: string, options?: StorageReadOptions): Promise<string> {
    const entry = this.entries.get(normalizePath(path));
    if (!entry) return this.inner.readText(path, options);
    return this.readBinaryOver(this.inner, path, options).then((bytes) => textDecoder.decode(bytes));
  }

  readBinary(path: string, options?: StorageReadOptions): Promise<Uint8Array> {
    return this.readBinaryOver(this.inner, path, options);
  }

  readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions): Promise<StorageRangeRead> {
    return this.readRangeOver(this.inner, path, offset, length, expectedRevision, options);
  }

  exists(path: string): Promise<boolean> { return this.existsOver(this.inner, path); }
  readdir(path: string): Promise<DirEntry[]> { return this.readdirOver(this.inner, path); }
  stat(path: string): Promise<FileStat> { return this.statOver(this.inner, path); }

  // Writes -------------------------------------------------------------------

  /** A pending file is compared and replaced in memory in one step; any other path goes to the inner storage, which compares. */
  async writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    const key = normalizePath(path);
    const pending = this.entries.get(key);
    if (pending) {
      checkWriteRevision(path, pending.revision, options);
      const entry = this.entry(data);
      this.entries.set(key, entry);
      return { revision: entry.revision, mtime: entry.mtime };
    }
    return this.inner.writeBinary(path, data, options);
  }

  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    if (this.entries.has(normalizePath(path))) return this.writeBinary(path, textEncoder.encode(data), options);
    return this.inner.writeText(path, data, options);
  }

  mkdir(path: string, recursive?: boolean): Promise<void> {
    return this.inner.mkdir(path, recursive);
  }

  /** A pending file is dropped; a folder is removed with every pending file in it. */
  async remove(path: string): Promise<void> {
    const key = normalizePath(path);
    if (this.entries.delete(key)) {
      this.emit();
      return;
    }
    if (key && this.holdsBelow(key)) {
      try {
        await this.inner.remove(path);
      } catch (error) {
        if (!isStorageNotFound(error)) throw error;
      }
      this.discard([key]);
      return;
    }
    await this.inner.remove(path);
  }
}
