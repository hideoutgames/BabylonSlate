import { mapWithConcurrency } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
  ProjectStorage,
  ProjectStorageReader,
  StorageRangeRead,
  StorageReadMetrics,
  StorageReadOptions,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";
import { MemoryStorageAdapter } from "./memory-adapter";

/** Files written at once: more than any adapter works on in parallel, so a write's round trip is not waited for. */
const STORE_CONCURRENCY = 8;

/** A file `storeHeld` wrote: its bytes, the revision it had while held, and what the write answered. */
export interface StoredFile {
  path: string;
  bytes: Uint8Array;
  heldRevision: string;
  written: StorageWriteResult;
}

/**
 * A `ProjectStorage` over another that can fill a new, empty project folder in memory and store it in one go. A starter
 * writes hundreds of files, each looked up and read back on the way, and every storage call costs milliseconds (more
 * over a native bridge); while writes are held (`holdWrites`) none of them reaches the inner storage, which then gets
 * each finished file once, several at a time (`storeHeld`). Everything else goes straight through.
 */
export class NewProjectStorage implements ProjectStorage {
  /** The project's files while they are held. */
  private held: MemoryStorageAdapter | null = null;
  /** Ends once the held files are stored: a change made meanwhile waits for it, and goes to the inner storage. */
  private storing: Promise<void> | null = null;
  private readonly inner: ProjectStorage;
  readonly needsReconnect?: () => Promise<boolean>;
  readonly reconnectFolder?: ProjectStorage["reconnectFolder"];
  readonly deleteProject?: (handle: ProjectFolderHandle) => Promise<void>;
  readonly readStoredManifest?: (handle: ProjectFolderHandle) => Promise<string>;
  readonly withReadScope?: <T>(operation: (storage: ProjectStorageReader) => Promise<T>) => Promise<T>;
  readonly getReadMetrics?: () => StorageReadMetrics;
  readonly listStagedWrites?: (path: string) => Promise<DirEntry[]>;

  constructor(inner: ProjectStorage) {
    this.inner = inner;
    if (inner.needsReconnect) this.needsReconnect = () => inner.needsReconnect!();
    if (inner.reconnectFolder) this.reconnectFolder = (validate) => inner.reconnectFolder!(validate);
    if (inner.deleteProject) this.deleteProject = (handle) => inner.deleteProject!(handle);
    if (inner.readStoredManifest) this.readStoredManifest = (handle) => inner.readStoredManifest!(handle);
    if (inner.getReadMetrics) this.getReadMetrics = () => inner.getReadMetrics!();
    if (inner.listStagedWrites) this.listStagedWrites = (path) => this.held ? Promise.resolve([]) : inner.listStagedWrites!(path);
    if (inner.withReadScope) {
      this.withReadScope = <T>(operation: (storage: ProjectStorageReader) => Promise<T>) =>
        this.held ? operation(this.held) : inner.withReadScope!(operation);
    }
  }

  get hasStrongSourceRevisions(): boolean { return this.files.hasStrongSourceRevisions === true; }
  get speculativeRangeReads(): boolean { return this.files.speculativeRangeReads === true; }

  private get files(): ProjectStorage { return this.held ?? this.inner; }

  // Held files ---------------------------------------------------------------

  /** From here on the bound folder, which must be empty, is read and written in memory only. */
  async holdWrites(): Promise<void> {
    const held = new MemoryStorageAdapter();
    await held.openDocumentsProject("held");
    this.held = held;
  }

  /**
   * Stores the held files: the folders, then the files, `lastPath` after every other, so a project that has it is
   * complete. A file some other program put there meanwhile is not replaced. Returns what each write answered, since a
   * file has another revision in the inner storage than it had in memory. Rejects when one could not be stored; the
   * rest are still held then, until `dropHeld`.
   */
  async storeHeld(lastPath: string): Promise<StoredFile[]> {
    const held = this.held;
    if (!held) return [];
    let finished!: () => void;
    this.storing = new Promise((resolve) => { finished = resolve; });
    try {
      const folders: string[] = [];
      const paths: string[] = [];
      const list = async (folder: string): Promise<void> => {
        const entries = await held.readdir(folder);
        // Creating a folder creates its parents.
        if (folder && !entries.some((entry) => entry.isDir)) folders.push(folder);
        for (const entry of entries) {
          const path = folder ? `${folder}/${entry.name}` : entry.name;
          if (entry.isDir) await list(path);
          else if (path !== lastPath) paths.push(path);
        }
      };
      await list("");
      // One after another: some hosts create a second folder of one name for two writes that need it at once.
      for (const folder of folders) await this.inner.mkdir(folder, true);
      const stored: StoredFile[] = [];
      const store = async (path: string): Promise<void> => {
        const [bytes, { revision }] = await Promise.all([held.readBinary(path), held.readBinaryRange(path, 0, 0)]);
        stored.push({ path, bytes, heldRevision: revision, written: await this.inner.writeBinary(path, bytes, { expectedRevision: null }) });
      };
      await mapWithConcurrency(paths, STORE_CONCURRENCY, store);
      if (await held.exists(lastPath)) await store(lastPath);
      this.held = null;
      return stored;
    } finally {
      this.storing = null;
      finished();
    }
  }

  /** Forgets the held files; what `storeHeld` wrote stays. */
  dropHeld(): void {
    this.held = null;
  }

  private async change<T>(change: (files: ProjectStorage) => Promise<T>): Promise<T> {
    while (this.storing) await this.storing;
    return change(this.files);
  }

  // Project folders: another one has none of the held files --------------------

  private async bind<T>(bind: () => Promise<T>): Promise<T> {
    const bound = await bind();
    this.dropHeld();
    return bound;
  }

  pickProjectFolder(): Promise<ProjectFolderHandle> { return this.bind(() => this.inner.pickProjectFolder()); }
  openDocumentsProject(name: string): Promise<ProjectFolderHandle> { return this.bind(() => this.inner.openDocumentsProject(name)); }
  openKnownFolder(handle: ProjectFolderHandle): Promise<ProjectFolderHandle> { return this.bind(() => this.inner.openKnownFolder(handle)); }
  listProjects(): Promise<ProjectFolderHandle[]> { return this.inner.listProjects(); }
  getCurrentFolder(): ProjectFolderHandle | null { return this.inner.getCurrentFolder(); }
  releaseFolder(): Promise<void> { return this.bind(() => this.inner.releaseFolder()); }

  // Files --------------------------------------------------------------------

  readText(path: string, options?: StorageReadOptions): Promise<string> { return this.files.readText(path, options); }
  readBinary(path: string, options?: StorageReadOptions): Promise<Uint8Array> { return this.files.readBinary(path, options); }
  readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions): Promise<StorageRangeRead> {
    return this.files.readBinaryRange(path, offset, length, expectedRevision, options);
  }
  exists(path: string): Promise<boolean> { return this.files.exists(path); }
  readdir(path: string): Promise<DirEntry[]> { return this.files.readdir(path); }
  stat(path: string): Promise<FileStat> { return this.files.stat(path); }
  writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.change((files) => files.writeBinary(path, data, options));
  }
  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.change((files) => files.writeText(path, data, options));
  }
  mkdir(path: string, recursive?: boolean): Promise<void> { return this.change((files) => files.mkdir(path, recursive)); }
  remove(path: string): Promise<void> { return this.change((files) => files.remove(path)); }
}
