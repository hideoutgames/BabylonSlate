import { checkStorageRevision, checkWriteRevision, rethrowStorageReadFailure, StorageReadCounter, validateStorageRange } from "./storage-range";
import { listenForProjectCloseRequests, notifyProjectTaken, ProjectTakenError, projectSessionLockName } from "./project-close-request";
import { isStorageNotFound, PROJECT_FILE, ProjectOpenElsewhereError, SourceRevisionChangedError, StorageNotFoundError } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
  ProjectStorage,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";
import { createOpfsFileOps, navigatorOpfsRoot, OpfsFailure, opfsRevision, type OpfsFileOps, type OpfsFileStat, type OpfsRangeRead } from "./opfs-file-ops";
import { opfsWorkerSupported, sharedOpfsWorkerOps } from "./opfs-worker-client";
import { isTestModeEnabled, TEST_PROJECT_NAME } from "./test-mode";
import { requestPersistentStorage } from "./persistent-storage";
import { byName, projectRelativePath } from "./project-path";

const META_KEY = "haptic:opfs-meta";
/**
 * Write counters per `${projectId}/${path}`. Values come from one sequence and
 * are never reused, so a removed path's entry can be dropped: a rewrite cannot
 * reproduce a revision string a reader still holds. Entries are dropped only
 * once the removal succeeds, so a file that stays keeps its revision.
 */
const writeRevisions = new Map<string, number>();
let writeSequence = 0;

/** Write counters of `key` and every path below it, taken before a removal. */
function writeRevisionsUnder(key: string): Map<string, number> {
  return new Map([...writeRevisions].filter(([cached]) => cached === key || cached.startsWith(`${key}/`)));
}

/**
 * Drop the counters of removed files. A counter that a write changed during
 * the removal stays, because that write may have created the file again.
 */
function forgetRemovedRevisions(removed: Map<string, number>): void {
  for (const [key, value] of removed) {
    if (writeRevisions.get(key) === value) writeRevisions.delete(key);
  }
}

const lifecycleQueues = new Map<string, Promise<void>>();
const directoryNames = new Map<string, Promise<string>>();

/**
 * The storage port's error for a file-operation failure, the same whether the
 * operation ran here or in the storage worker (whose errors arrive as their
 * name and message).
 */
function storageError(failure: OpfsFailure, folder: ProjectFolderHandle): unknown {
  const cause = failure.reason();
  const options = cause === undefined ? undefined : { cause };
  switch (failure.kind) {
    case "not-found":
      return failure.project
        ? new StorageNotFoundError(folder.name, { cause, message: `Project folder not found: ${folder.name}` })
        : new StorageNotFoundError(failure.path, options);
    case "failed":
      return new Error(failure.project ? `Could not open project ${folder.name}: ${failure.message}` : failure.message, options);
    case "revision-changed":
      return Object.assign(new SourceRevisionChangedError(failure.message), options);
    case "range":
      return new RangeError(failure.message);
    case "interrupted":
      return new Error(failure.message);
    case "error":
      return cause;
  }
}

/** The browser's own error for a write (storage is full, access was taken back) names no file: this one does, and keeps the error's name. */
function unwritten(path: string, cause: unknown): Error {
  const { name = "Error", message = String(cause) } = (cause ?? {}) as { name?: string; message?: string };
  return Object.assign(new Error(`Could not write ${path}: ${message}`, { cause }), { name });
}

/** Serialize binding and deletion across adapters and, with Web Locks, browser tabs. */
function withProjectLifecycle<T>(id: string, work: () => Promise<T>): Promise<T> {
  const previous = lifecycleQueues.get(id) ?? Promise.resolve();
  const next = previous.then(() => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    return locks ? locks.request(`haptic:opfs:${id}`, work) : work();
  });
  const settled = next.then(() => undefined, () => undefined);
  lifecycleQueues.set(id, settled);
  void settled.then(() => {
    if (lifecycleQueues.get(id) === settled) lifecycleQueues.delete(id);
  });
  return next;
}

/** A tab's claim on a project it has bound; the browser frees it when the tab goes away. */
interface ProjectSession {
  readonly id: string;
  /** Settles once the browser has released the lock, so the project can be claimed again at once. */
  release(): Promise<void>;
}

/**
 * Hold the project's session lock until the session is released. It is a
 * different lock from the lifecycle one, which only covers a bind or a delete.
 * Locks die with their document, so a reload or a crash frees the project.
 * Resolves to null when another tab holds it; without Web Locks nothing can be
 * told, so the claim always succeeds. Another tab can take the lock (Open Here
 * after this tab did not answer its request): the held request then rejects
 * with `AbortError`, and `onTaken` runs once, at once.
 */
function claimSession(id: string, onTaken: () => void): Promise<ProjectSession | null> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return Promise.resolve({ id, release: async () => {} });
  return new Promise((resolve, reject) => {
    // Held from the grant until this tab releases the lock or another tab takes it.
    let held = false;
    let stopListening = () => {};
    const done = locks.request(projectSessionLockName(id), { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(null);
        return undefined;
      }
      held = true;
      // Only the holder hears another tab ask it to close the project.
      stopListening = listenForProjectCloseRequests(id, () => held);
      return new Promise<void>((end) => {
        resolve({
          id,
          release: () => {
            held = false;
            stopListening();
            end();
            return done.then(() => undefined, () => undefined);
          },
        });
      });
    });
    done.catch((error: unknown) => {
      if (!held) {
        reject(error);
        return;
      }
      held = false;
      stopListening();
      if (error instanceof DOMException && error.name === "AbortError") onTaken();
    });
  });
}

/** The origin's project list. Which project a tab has open is the tab's own state, never stored here. */
interface OpfsMeta {
  projects: Array<{ id: string; name: string }>;
}

function loadMeta(): OpfsMeta {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) return JSON.parse(raw) as OpfsMeta;
  } catch {
    /* ignore */
  }
  return { projects: [] };
}

function saveMeta(meta: OpfsMeta): void {
  localStorage.setItem(META_KEY, JSON.stringify(meta));
}

/** Keep different projects' metadata merges atomic across tabs as well. */
function updateMeta(mutate: (meta: OpfsMeta) => void): Promise<void> {
  const update = () => {
    const meta = loadMeta();
    mutate(meta);
    saveMeta(meta);
  };
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? locks.request("haptic:opfs-meta", update) : Promise.resolve().then(update);
}

export interface OpfsStorageOptions {
  /**
   * App-owned libraries and derived data bind without joining the project
   * list or becoming the project a new adapter restores.
   */
  library?: boolean;
  /**
   * File operations to use instead of the realm's storage worker (or, where
   * there is none, this adapter's own main-thread operations); tests drive the
   * worker client through it.
   */
  files?: OpfsFileOps;
}

/**
 * Durable browser storage. Hosts without OPFS must report the failure to the caller.
 * File operations run in the storage worker where there is one; metadata, locks,
 * write counters and read metrics stay here.
 */
export class OpfsStorageAdapter implements ProjectStorage {
  readonly speculativeRangeReads = true;
  readonly hasStrongSourceRevisions = true;
  private readonly reads = new StorageReadCounter();
  getReadMetrics() { return this.reads.snapshot(); }

  private folder: ProjectFolderHandle | null = null;
  private readonly library: boolean;
  private readonly files: OpfsFileOps;
  /** Held while a project is bound; libraries are shared app data and take none. */
  private session: ProjectSession | null = null;
  /**
   * The bound project whose session lock another tab took: it stays bound for
   * reading, and every write is refused (`ProjectTakenError`) until it is released.
   */
  private taken: string | null = null;

  /** Another tab took `session`'s lock: stop writing at once, then tell the editor. */
  private readonly sessionTaken = (id: string) => () => {
    if (this.session?.id !== id) return;
    this.session = null;
    this.taken = id;
    notifyProjectTaken(id);
  };

  /** Writes stop the moment another tab takes the project. */
  private assertNotTaken(): void {
    if (this.taken !== null && this.taken === this.folder?.id) throw new ProjectTakenError();
  }

  constructor(options: OpfsStorageOptions = {}) {
    this.library = options.library === true;
    this.files = options.files ?? (opfsWorkerSupported() ? sharedOpfsWorkerOps() : createOpfsFileOps(navigatorOpfsRoot()));
  }

  private async remember(handle: ProjectFolderHandle): Promise<ProjectFolderHandle> {
    await updateMeta((meta) => {
      if (!meta.projects.some((project) => project.id === handle.id)) {
        meta.projects.push({ id: handle.id, name: handle.name });
      }
    });
    this.folder = handle;
    return handle;
  }

  /** Binding creates the project folder; later file operations never recreate it. */
  private async ensureProjectDir(handle: ProjectFolderHandle): Promise<void> {
    const dirName = await directoryName(handle.id);
    try { await this.files.ensureProjectDir(dirName); }
    catch (error) { throw error instanceof OpfsFailure ? storageError(error, handle) : error; }
  }

  private async bind(name: string): Promise<ProjectFolderHandle> {
    if (!this.library) requestPersistentStorage();
    const handle: ProjectFolderHandle = { id: `opfs:${name}`, name, tier: "opfs" };
    return withProjectLifecycle(handle.id, async () => {
      if (this.library) {
        await this.ensureProjectDir(handle);
        this.folder = handle;
        return handle;
      }
      // A refused bind changes nothing: the previous project stays bound.
      const previous = this.session;
      const session = previous?.id === handle.id ? previous : await claimSession(handle.id, this.sessionTaken(handle.id));
      if (!session) throw new ProjectOpenElsewhereError();
      try {
        await this.ensureProjectDir(handle);
        await this.remember(handle);
      } catch (error) {
        if (session !== previous) await session.release();
        throw error;
      }
      this.session = session;
      this.taken = null;
      if (previous && previous !== session) await previous.release();
      return handle;
    });
  }

  async pickProjectFolder(): Promise<ProjectFolderHandle> {
    let name = "MyGame";
    if (isTestModeEnabled()) {
      name = TEST_PROJECT_NAME;
    } else if (typeof globalThis.prompt === "function") {
      try {
        name = globalThis.prompt("Project folder name", "MyGame") ?? "MyGame";
      } catch {
        name = "MyGame";
      }
    }
    return this.bind(name);
  }

  async openDocumentsProject(name: string): Promise<ProjectFolderHandle> {
    return this.bind(name);
  }

  async openKnownFolder(
    handle: ProjectFolderHandle,
  ): Promise<ProjectFolderHandle> {
    if (handle.tier !== "opfs") {
      throw new Error(`OPFS adapter cannot open tier ${handle.tier}`);
    }
    const known = loadMeta().projects.find((project) => project.id === handle.id);
    const name = known?.name ?? (handle.id.startsWith("opfs:") ? handle.id.slice(5) : handle.name);
    return this.bind(name);
  }

  async listProjects(): Promise<ProjectFolderHandle[]> {
    return loadMeta().projects.map((p) => ({
      id: p.id,
      name: p.name,
      tier: "opfs" as const,
    }));
  }

  /** A read needs no session lock, so a project another tab has open is read as well. */
  async readStoredManifest(handle: ProjectFolderHandle): Promise<string> {
    if (handle.tier !== "opfs") throw new Error(`OPFS adapter cannot read tier ${handle.tier}`);
    try {
      return new TextDecoder().decode(await this.files.readBinary(await directoryName(handle.id), PROJECT_FILE));
    } catch (error) {
      throw error instanceof OpfsFailure ? storageError(error, handle) : error;
    }
  }

  /** Only a project this adapter bound, and so holds the session lock of: a new tab starts with none. */
  getCurrentFolder(): ProjectFolderHandle | null {
    return this.folder;
  }

  async releaseFolder(): Promise<void> {
    this.folder = null;
    this.taken = null;
    const session = this.session;
    this.session = null;
    await session?.release();
  }

  async deleteProject(handle: ProjectFolderHandle): Promise<void> {
    return withProjectLifecycle(handle.id, () => this.deleteProjectUnlocked(handle));
  }

  private async deleteProjectUnlocked(handle: ProjectFolderHandle): Promise<void> {
    if (handle.tier !== "opfs") {
      throw new Error(`OPFS adapter cannot delete tier ${handle.tier}`);
    }
    if (!loadMeta().projects.some((project) => project.id === handle.id)) return;
    // Deleting needs the session as much as opening does: another tab's project must stay.
    const owned = this.session?.id === handle.id;
    const session = owned ? this.session : await claimSession(handle.id, () => {});
    if (!session) throw new ProjectOpenElsewhereError();
    let spent = !owned;
    try {
      const revisions = writeRevisionsUnder(handle.id);
      try { await this.files.removeProjectDir(await directoryName(handle.id)); }
      catch (error) {
        if (!(error instanceof OpfsFailure)) throw error;
        if (error.kind !== "not-found") throw storageError(error, handle);
      }
      forgetRemovedRevisions(revisions);
      // Another adapter may have registered or selected a project during disk I/O.
      await updateMeta((latest) => {
        latest.projects = latest.projects.filter((project) => project.id !== handle.id);
      });
      if (this.folder?.id === handle.id) {
        this.folder = null;
      }
      if (owned) {
        this.session = null;
        spent = true;
      }
    } finally {
      // A failed deletion leaves this adapter's own project bound, and so locked.
      if (spent) await session.release();
    }
  }

  private assertFolder(): ProjectFolderHandle {
    const folder = this.getCurrentFolder();
    if (!folder) {
      throw new Error("No project folder selected");
    }
    return folder;
  }

  /** The write counter key of `path`; an invalid path fails here, before any file operation. */
  private revisionKey(folder: ProjectFolderHandle, path: string): string {
    return `${folder.id}/${projectRelativePath(path, true)}`;
  }

  /** Run a file operation on the bound project, mapping its failure to the storage port's error. */
  private async run<T>(path: string, work: (dirName: string) => Promise<T>): Promise<T> {
    const folder = this.assertFolder();
    projectRelativePath(path, true);
    const dirName = await directoryName(folder.id);
    try { return await work(dirName); }
    catch (error) { throw error instanceof OpfsFailure ? storageError(error, folder) : error; }
  }

  async readBinary(path: string): Promise<Uint8Array> {
    const bytes = await this.run(path, (dirName) => this.files.readBinary(dirName, path));
    this.reads.record("full", bytes.byteLength);
    return bytes;
  }

  /**
   * The write counter is part of the revision and lives here, so the read
   * takes its current value and the counter is checked again afterwards: a
   * write staged or committed during the read changes the revision.
   */
  async readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string) {
    validateStorageRange(offset, length);
    const folder = this.assertFolder();
    const key = this.revisionKey(folder, path);
    const counter = writeRevisions.get(key) ?? 0;
    let result: OpfsRangeRead;
    try {
      result = await this.files.readRange(await directoryName(folder.id), path, offset, length, counter, expectedRevision);
    } catch (error) {
      if (!(error instanceof OpfsFailure)) throw error;
      if (error.read !== undefined) this.reads.record("range", length, error.read);
      if (error.kind === "range") validateStorageRange(offset, length, error.totalSize);
      const failure = error.recheck && (writeRevisions.get(key) ?? 0) !== counter
        ? Object.assign(new SourceRevisionChangedError(`Source revision changed: ${path}`), { cause: error.reason() })
        : storageError(error, folder);
      if (error.actualBytesRead !== undefined) rethrowStorageReadFailure(failure, error.actualBytesRead);
      throw failure;
    }
    this.reads.record("range", length, result.actualBytesRead);
    try {
      checkStorageRevision(path, String(writeRevisions.get(key) ?? 0), String(counter));
      return result;
    } catch (error) { rethrowStorageReadFailure(error, result.actualBytesRead); }
  }

  /**
   * A conditional write compares the file's revision just before it stages the bytes. The origin's
   * files are private to it and a bound project is held by one tab (its session lock), so nothing
   * but this adapter's own calls writes them between the compare and the write.
   */
  async writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    this.assertNotTaken();
    const key = this.revisionKey(this.assertFolder(), path);
    return this.run(path, async (dirName) => {
      if (options?.expectedRevision !== undefined) checkWriteRevision(path, await this.revisionNow(dirName, path, key), options);
      // Taken while the revision was read: the bytes never leave this tab.
      this.assertNotTaken();
      // Ranges read while the write is staged see a changed revision.
      const before = writeRevisions.get(key);
      const staged = ++writeSequence;
      writeRevisions.set(key, staged);
      let file: OpfsFileStat | null;
      try {
        file = await this.files.writeBinary(dirName, path, data);
      } catch (error) {
        if (error instanceof OpfsFailure && error.kind === "interrupted") {
          // The bytes may have changed, so no revision read before or during the write may match them.
          writeRevisions.set(key, ++writeSequence);
        } else if (writeRevisions.get(key) === staged) {
          // The committed bytes are unchanged, so readers holding their revision stay valid.
          if (before === undefined) writeRevisions.delete(key);
          else writeRevisions.set(key, before);
        }
        throw error instanceof OpfsFailure && error.kind === "error" ? unwritten(path, error.reason()) : error;
      }
      const written = ++writeSequence;
      writeRevisions.set(key, written);
      file ??= await this.files.stat(dirName, path);
      return { revision: opfsRevision(file.mtime ?? 0, file.size ?? 0, written), mtime: file.mtime };
    });
  }

  /** The range revision of `path` now (as `readBinaryRange` composes it), or null when it is missing. */
  private async revisionNow(dirName: string, path: string, key: string): Promise<string | null> {
    try {
      const file = await this.files.stat(dirName, path);
      return file.isDir ? null : opfsRevision(file.mtime ?? 0, file.size ?? 0, writeRevisions.get(key) ?? 0);
    } catch (error) {
      if (error instanceof OpfsFailure && error.kind === "not-found") return null;
      if (isStorageNotFound(error)) return null;
      throw error;
    }
  }

  async readText(path: string): Promise<string> {
    return new TextDecoder().decode(await this.readBinary(path));
  }

  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.writeBinary(path, new TextEncoder().encode(data), options);
  }

  async exists(path: string): Promise<boolean> {
    return this.run(path, (dirName) => this.files.exists(dirName, path));
  }

  async readdir(path: string): Promise<DirEntry[]> {
    return byName(await this.run(path, (dirName) => this.files.readdir(dirName, path)));
  }

  /** What a page that went while it wrote left behind (`NodeStorageAdapter.listStagedWrites`). */
  async listStagedWrites(path: string): Promise<DirEntry[]> {
    return byName(await this.run(path, (dirName) => this.files.listStagedWrites(dirName, path)));
  }

  async mkdir(path: string, recursive = true): Promise<void> {
    this.assertNotTaken();
    await this.run(path, (dirName) => this.files.mkdir(dirName, path, recursive));
  }

  async remove(path: string): Promise<void> {
    this.assertNotTaken();
    const key = this.revisionKey(this.assertFolder(), path);
    const revisions = writeRevisionsUnder(key);
    await this.run(path, (dirName) => this.files.remove(dirName, path));
    forgetRemovedRevisions(revisions);
  }

  async stat(path: string): Promise<FileStat> {
    return this.run(path, (dirName) => this.files.stat(dirName, path));
  }
}

/** Every path resolution needs it, so the digest of a project id is computed once. */
function directoryName(id: string): Promise<string> {
  const cached = directoryNames.get(id);
  if (cached) return cached;
  const pending = digestDirectoryName(id);
  directoryNames.set(id, pending);
  // A failed digest is retried by the next call rather than remembered.
  pending.catch(() => { if (directoryNames.get(id) === pending) directoryNames.delete(id); });
  return pending;
}

/** Fixed-length, Unicode-safe identity independent of filesystem filename folding. */
async function digestDirectoryName(id: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(id)));
  return `project-v2-${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
