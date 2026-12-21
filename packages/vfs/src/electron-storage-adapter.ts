import { rethrowStorageReadFailure, StorageReadCounter, validateStorageRange, validateStorageRangeResult } from "./storage-range";
import { PROJECT_FILE, SourceRevisionChangedError, StorageNotFoundError, StorageWriteConflictError } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
  ProjectStorage,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";
import {
  getElectronLibraryBridge,
  getElectronProjectBridge,
  type ElectronLibraryBridge,
  type ElectronProjectBridge,
} from "./platform";
import type { LibraryFolder } from "./library-folders";

import { ipcArrayBuffer } from "./ipc-bytes";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** All a rejected invoke says: Electron's prefix, then main's error as a string (`<name>: <message>`). */
const REMOTE_FAILURE = /^Error invoking remote method '[^']*': (?:(\w*Error)(?: \[\w+\])?: )?([^]*)$/;
/** A Node system error's message: `<code>: <description>, <syscall>`, then the paths it was called with. */
const SYSTEM_ERROR = /^(E[A-Z0-9]+): [^,]+, \w+(?: '|$)/;

/** Main's failure from its message alone, with the `code` a system error's message names (`EACCES`, `ENOENT`, `ENOSPC`). */
function mainError(message: string, options?: ErrorOptions): Error {
  const error = new Error(message, options);
  const code = SYSTEM_ERROR.exec(message)?.[1];
  return code ? Object.assign(error, { code }) : error;
}

/**
 * Every call to main goes through here. Electron passes on only the text of main's error, so this restores what
 * callers test (the not-found and write-conflict types, a system error's `code`) and drops Electron's prefix, since
 * people read the message. `path` is the project path the call was about, `""` for the project folder itself.
 */
async function remote<T>(path: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const failure = REMOTE_FAILURE.exec(error instanceof Error ? error.message : "");
    // Raised in the window (a library refusing a project call), so it is whole.
    if (!failure) throw error;
    const [, name, message = ""] = failure;
    if (name === "StorageNotFoundError") throw new StorageNotFoundError(path, { cause: error, message });
    if (name === "StorageWriteConflictError") throw Object.assign(new StorageWriteConflictError(path, message), { cause: error });
    throw mainError(message, { cause: error });
  }
}

/**
 * A picked folder as `reconnectFolder`'s check sees it: its project.json and nothing else. Every other read or any
 * write is refused, since the folder is not bound yet.
 */
function manifestOnlyStorage(manifest: string | null): ProjectStorage {
  const refuse = async () => { throw new Error("Only the picked folder's project.json can be read before it is bound."); };
  const candidate: Partial<ProjectStorage> = {
    exists: async (path) => path === PROJECT_FILE && manifest !== null,
    readText: async (path) => {
      if (path !== PROJECT_FILE || manifest === null) throw new StorageNotFoundError(path);
      return manifest;
    },
  };
  return new Proxy(candidate, { get: (target, key) => (key in target ? target[key as keyof ProjectStorage] : refuse) }) as ProjectStorage;
}

/**
 * Renderer-side ProjectStorage over the Electron preload IPC bridge.
 * The main process backs this with `NodeStorageAdapter`.
 */
export class ElectronStorageAdapter implements ProjectStorage {
  readonly speculativeRangeReads = true;
  readonly hasStrongSourceRevisions = true;
  private readonly reads = new StorageReadCounter();
  getReadMetrics() { return this.reads.snapshot(); }

  private folder: ProjectFolderHandle | null = null;
  private readonly bridge: ElectronProjectBridge | null;

  constructor(bridge: ElectronProjectBridge | null = getElectronProjectBridge()) {
    this.bridge = bridge;
  }

  private requireBridge(): ElectronProjectBridge {
    if (!this.bridge) {
      throw new Error("Electron project bridge is not installed");
    }
    return this.bridge;
  }

  async pickProjectFolder(): Promise<ProjectFolderHandle> {
    const bridge = this.requireBridge();
    const handle = await remote("", () => bridge.pickProjectFolder());
    this.folder = handle;
    return handle;
  }

  /**
   * **Choose Folder…** for a missing project folder: main shows the open-folder dialog and keeps the pick; `validate`
   * sees only the picked folder's project.json (the same-project check), and only once it passes is the project bound
   * there, in place. A refusal leaves the current binding as it was.
   */
  async reconnectFolder(validate?: (candidate: ProjectStorage) => Promise<void>): Promise<ProjectFolderHandle> {
    const bridge = this.requireBridge();
    const { manifest } = await remote("", () => bridge.pickRelocation());
    await validate?.(manifestOnlyStorage(manifest));
    const handle = await remote("", () => bridge.commitRelocation());
    this.folder = handle;
    return handle;
  }

  async openDocumentsProject(name: string): Promise<ProjectFolderHandle> {
    const bridge = this.requireBridge();
    const handle = await remote("", () => bridge.openDocumentsProject(name));
    this.folder = handle;
    return handle;
  }

  async openKnownFolder(handle: ProjectFolderHandle): Promise<ProjectFolderHandle> {
    const bridge = this.requireBridge();
    const next = await remote("", () => bridge.openKnownFolder(handle));
    this.folder = next;
    return next;
  }

  async listProjects(): Promise<ProjectFolderHandle[]> {
    const bridge = this.requireBridge();
    return remote("", () => bridge.listProjects());
  }

  /** Main's refusal (open in another window, a locked file) reaches the Homepage as its own message. */
  async deleteProject(handle: ProjectFolderHandle): Promise<void> {
    const bridge = this.requireBridge();
    await remote("", () => bridge.deleteProject(handle));
    if (this.folder?.id === handle.id) this.folder = null;
  }

  getCurrentFolder(): ProjectFolderHandle | null {
    return this.folder;
  }

  async releaseFolder(): Promise<void> {
    const bridge = this.requireBridge();
    await remote("", () => bridge.releaseFolder());
    this.folder = null;
  }

  async readBinary(path: string): Promise<Uint8Array> {
    const bridge = this.requireBridge();
    const bytes = new Uint8Array(await remote(path, () => bridge.readBinary(path)));
    this.reads.record("full", bytes.byteLength);
    return bytes;
  }

  async readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string) {
    validateStorageRange(offset, length);
    const bridge = this.requireBridge();
    const result = await this.reads.range(length, () => remote(path, () => bridge.readBinaryRange(path, offset, length, expectedRevision)));
    try {
      if (result.error !== undefined) {
        throw result.errorCode === "source-revision-changed"
          ? new SourceRevisionChangedError(result.error)
          : result.errorCode === "not-found"
            ? new StorageNotFoundError(path, { message: result.error })
            : mainError(result.error);
      }
      return validateStorageRangeResult(path, offset, length, { ...result, bytes: new Uint8Array(result.bytes) }, expectedRevision);
    } catch (error) { rethrowStorageReadFailure(error, result.actualBytesRead); }
  }

  /** Main compares and writes (`NodeStorageAdapter.writeBinary`); a conflict arrives as `StorageWriteConflictError`. */
  async writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    const bridge = this.requireBridge();
    return remote(path, () => bridge.writeBinary(path, ipcArrayBuffer(data), options?.expectedRevision));
  }

  async readText(path: string): Promise<string> {
    return textDecoder.decode(await this.readBinary(path));
  }

  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.writeBinary(path, textEncoder.encode(data), options);
  }

  async exists(path: string): Promise<boolean> {
    const bridge = this.requireBridge();
    return remote(path, () => bridge.exists(path));
  }

  async readdir(path: string): Promise<DirEntry[]> {
    const bridge = this.requireBridge();
    return remote(path, () => bridge.readdir(path));
  }

  async listStagedWrites(path: string): Promise<DirEntry[]> {
    const bridge = this.requireBridge();
    return remote(path, () => bridge.listStagedWrites(path));
  }

  async mkdir(path: string, recursive = true): Promise<void> {
    const bridge = this.requireBridge();
    await remote(path, () => bridge.mkdir(path, recursive));
  }

  async remove(path: string): Promise<void> {
    const bridge = this.requireBridge();
    await remote(path, () => bridge.remove(path));
  }

  async stat(path: string): Promise<FileStat> {
    const bridge = this.requireBridge();
    return remote(path, () => bridge.stat(path));
  }
}

/**
 * The project bridge surface of one user library: file operations carry the
 * library scope, it opens only under its own name, and picking, listing or
 * reopening or deleting project folders is refused in the renderer as well as in main.
 */
function libraryProjectBridge(folder: LibraryFolder, library: ElectronLibraryBridge): ElectronProjectBridge {
  const handle: ProjectFolderHandle = { id: `library:${folder}`, name: folder, tier: "documents" };
  const projectOnly = async (): Promise<never> => {
    throw new Error(`Library storage ${folder} cannot open, list or delete project folders`);
  };
  return {
    pickProjectFolder: projectOnly,
    pickRelocation: projectOnly,
    commitRelocation: projectOnly,
    openKnownFolder: projectOnly,
    listProjects: projectOnly,
    deleteProject: projectOnly,
    openDocumentsProject: async (name) => {
      if (name !== folder) return projectOnly();
      return handle;
    },
    releaseFolder: async () => {},
    readBinary: (path) => library.readBinary(folder, path),
    readBinaryRange: (path, offset, length, revision) => library.readBinaryRange(folder, path, offset, length, revision),
    writeBinary: (path, data, expectedRevision) => library.writeBinary(folder, path, data, expectedRevision),
    exists: (path) => library.exists(folder, path),
    readdir: (path) => library.readdir(folder, path),
    // Libraries hold no blob folder a sweep reclaims.
    listStagedWrites: async () => [],
    mkdir: (path, recursive) => library.mkdir(folder, path, recursive),
    remove: (path) => library.remove(folder, path),
    stat: (path) => library.stat(folder, path),
  };
}

/**
 * Renderer storage for one app-owned user library on desktop. The main
 * process binds each allowlisted folder to `userData/libraries/<folder>` per
 * editor document; only file operations cross the `library:*` IPC channels.
 */
export class ElectronLibraryStorageAdapter extends ElectronStorageAdapter {
  constructor(folder: LibraryFolder, library: ElectronLibraryBridge | null = getElectronLibraryBridge()) {
    super(library && libraryProjectBridge(folder, library));
  }
}
