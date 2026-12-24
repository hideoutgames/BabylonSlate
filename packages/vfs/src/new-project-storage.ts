import { isStorageWriteConflict, mapWithConcurrency } from "@haptic/core";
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
import { byName, projectRelativePath } from "./project-path";

/** Files written at once: more than any adapter works on in parallel, so a write's round trip is not waited for. */
const STORE_CONCURRENCY = 8;

/** A file `storeHeld` wrote: the revision it had while held, what the write answered, and an asset file's bytes. */
export interface StoredFile {
  path: string;
  /** Null for any file but a `.hasset`, whose bytes the asset index is made from. */
  bytes: Uint8Array | null;
  heldRevision: string;
  written: StorageWriteResult;
}

/**
 * What a filling put in the inner storage. `unsure`: the bytes of files whose write failed, which the host may have
 * stored all the same (it wrote the file, then could not answer for it).
 */
type Created = { files: Set<string>; folders: Set<string>; unsure: Map<string, Uint8Array> };

const nothingCreated = (): Created => ({ files: new Set(), folders: new Set(), unsure: new Map() });

/**
 * A `ProjectStorage` over another that can fill a new, empty project folder in memory and store it in one go. A starter
 * writes hundreds of files, each looked up and read back on the way, and every storage call costs milliseconds (more
 * over a native bridge); while writes are held (`holdWrites`) none of them reaches the inner storage, which then gets
 * each finished file once, several at a time (`storeHeld`). Everything else goes straight through.
 */
export class NewProjectStorage implements ProjectStorage {
  /** The project's files while they are held. */
  private held: MemoryStorageAdapter | null = null;
  /** Folders of the project root that are not held (`holdWrites`). */
  private through: readonly string[] = [];
  private created: Created = nothingCreated();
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
    if (inner.listStagedWrites) this.listStagedWrites = (path) => this.isHeld(path) ? Promise.resolve([]) : inner.listStagedWrites!(path);
    if (inner.withReadScope) {
      this.withReadScope = <T>(operation: (storage: ProjectStorageReader) => Promise<T>) =>
        this.held ? operation(this) : inner.withReadScope!(operation);
    }
  }

  // The inner storage's while files are held too: what is read of them is kept beyond the store.
  get hasStrongSourceRevisions(): boolean { return this.inner.hasStrongSourceRevisions === true; }
  get speculativeRangeReads(): boolean { return this.inner.speculativeRangeReads === true; }

  private isHeld(path: string): boolean {
    if (!this.held) return false;
    const [top] = projectRelativePath(path, true).split("/");
    return !this.through.includes(top!);
  }

  private filesAt(path: string): ProjectStorage {
    return this.isHeld(path) ? this.held! : this.inner;
  }

  // Held files ---------------------------------------------------------------

  /**
   * From here on the bound folder, which must be empty, is read and written in memory only. `through` names folders of
   * its root that are not: what they get is of any size (a user's plugins), and is not to be in memory all at once.
   */
  async holdWrites(through: readonly string[] = []): Promise<void> {
    const held = new MemoryStorageAdapter();
    await held.openDocumentsProject("held");
    this.held = held;
    this.through = through;
    this.created = nothingCreated();
  }

  /**
   * Stores the held files: the folders, then the files, with `manifest` after every other, so a project that has it is
   * complete and one cut short is no project. A file some other program put there meanwhile is not replaced. Returns
   * what each write answered, since a file has another revision in the inner storage than it had in memory. Rejects when
   * one could not be stored; the rest are still held then, until `dropHeld`.
   */
  async storeHeld(manifest: string): Promise<StoredFile[]> {
    const { held, created } = this;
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
          else if (path !== manifest) paths.push(path);
        }
      };
      await list("");
      const stored: StoredFile[] = [];
      const store = async (path: string): Promise<void> => {
        const [bytes, { revision }] = await Promise.all([held.readBinary(path), held.readBinaryRange(path, 0, 0)]);
        // Another folder was bound meanwhile (`bind`): none of these files is for it.
        if (this.held !== held) throw new Error("Another project folder was opened before the new project was stored.");
        let written: StorageWriteResult;
        try {
          written = await this.inner.writeBinary(path, bytes, { expectedRevision: null });
        } catch (error) {
          if (!isStorageWriteConflict(error)) created.unsure.set(path, bytes);
          throw error;
        }
        created.files.add(path);
        stored.push({ path, bytes: path.endsWith(".hasset") ? bytes : null, heldRevision: revision, written });
      };
      // One after another: some hosts create a second folder of one name for two writes that need it at once.
      for (const folder of folders) {
        if (this.held !== held) break;
        await this.inner.mkdir(folder, true);
        created.folders.add(folder);
      }
      await mapWithConcurrency(paths, STORE_CONCURRENCY, store);
      if (await held.exists(manifest)) await store(manifest);
      this.release();
      return stored;
    } finally {
      this.storing = null;
      finished();
    }
  }

  /** Forgets the held files; what is in the inner storage stays. */
  dropHeld(): void {
    this.release();
    this.created = nothingCreated();
  }

  /**
   * Removes the files this filling put in the inner storage and the folders that leaves empty, as far as it can: a
   * creation that failed leaves the folder as it found it, for the next one. The last file stored goes first, so
   * the manifest never outlives another file.
   */
  async undo(): Promise<void> {
    const { files, folders, unsure } = this.created;
    for (const [path, bytes] of [...unsure].reverse()) {
      const stored = await this.inner.readBinary(path).catch(() => null);
      // Another program's file, put there meanwhile, stays.
      if (stored && sameBytes(stored, bytes)) files.add(path);
    }
    for (const path of [...files].reverse()) await this.inner.remove(path).catch(() => undefined);
    const all = new Set<string>();
    for (const path of [...files, ...[...folders].map((folder) => `${folder}/`)]) {
      const parts = path.split("/").slice(0, -1);
      for (let depth = 1; depth <= parts.length; depth++) all.add(parts.slice(0, depth).join("/"));
    }
    // The deepest first; one that holds something else stays.
    for (const folder of [...all].sort((a, b) => b.split("/").length - a.split("/").length)) {
      try {
        if ((await this.inner.readdir(folder)).length === 0) await this.inner.remove(folder);
      } catch { /* Gone already, or not removable: the creation's own failure is the one to report. */ }
    }
  }

  private release(): void {
    this.held = null;
    this.through = [];
  }

  private async change<T>(path: string, change: (files: ProjectStorage) => Promise<T>, note?: (created: Created, path: string) => void): Promise<T> {
    while (this.storing) await this.storing;
    const { held, created } = this;
    const done = await change(this.filesAt(path));
    if (held && note && !this.isHeld(path)) note(created, projectRelativePath(path, true));
    return done;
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

  async readText(path: string, options?: StorageReadOptions): Promise<string> { return this.filesAt(path).readText(path, options); }
  async readBinary(path: string, options?: StorageReadOptions): Promise<Uint8Array> { return this.filesAt(path).readBinary(path, options); }
  async readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions): Promise<StorageRangeRead> {
    return this.filesAt(path).readBinaryRange(path, offset, length, expectedRevision, options);
  }
  async exists(path: string): Promise<boolean> { return this.filesAt(path).exists(path); }
  async stat(path: string): Promise<FileStat> { return this.filesAt(path).stat(path); }
  async readdir(path: string): Promise<DirEntry[]> {
    const listed = await this.filesAt(path).readdir(path);
    if (!this.through.length || projectRelativePath(path, true) !== "") return listed;
    const beside = (await this.inner.readdir(path)).filter((entry) => this.through.includes(entry.name));
    return byName([...listed, ...beside]);
  }
  writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.change(path, (files) => files.writeBinary(path, data, options), noteFile);
  }
  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.change(path, (files) => files.writeText(path, data, options), noteFile);
  }
  mkdir(path: string, recursive?: boolean): Promise<void> {
    return this.change(path, (files) => files.mkdir(path, recursive), noteFolder);
  }
  remove(path: string): Promise<void> { return this.change(path, (files) => files.remove(path)); }
}

const noteFile = (created: Created, path: string) => { created.files.add(path); };
const noteFolder = (created: Created, path: string) => { created.folders.add(path); };

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}
