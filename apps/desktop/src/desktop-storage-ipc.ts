import { realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isStorageNotFound, SourceRevisionChangedError, type ProjectFolderHandle } from "@haptic/core";
import { ipcArrayBuffer } from "@haptic/vfs/ipc-bytes";
import { isLibraryFolder, type LibraryFolder } from "@haptic/vfs/library-folders";
import { NodeStorageAdapter } from "@haptic/vfs/node";
import { LIBRARY_FILE_OPERATIONS, MAX_IPC_BYTES } from "./packaged-security";

type FileOperation = (typeof LIBRARY_FILE_OPERATIONS)[number];
type StorageOperation = (storage: NodeStorageAdapter, ...args: unknown[]) => Promise<unknown>;

/**
 * File operations behind both the `project:*` and `library:*` channels.
 * Arguments have already passed `validateIpcArguments`.
 */
export const STORAGE_OPERATIONS: Record<FileOperation, StorageOperation> = {
  async readBinary(storage, path) {
    // Whole-file reads share the ranged-read and write cap; larger files use ranges.
    const { size } = await storage.stat(String(path));
    if (size !== null && size > MAX_IPC_BYTES) throw new Error(`File is too large to read at once: ${String(path)}`);
    // Node's reads allocate exactly the file's bytes, so IPC clones that buffer without another copy.
    return ipcArrayBuffer(await storage.readBinary(String(path)));
  },
  async readBinaryRange(storage, path, offset, length, revision) {
    try {
      const result = await storage.readBinaryRange(String(path), Number(offset), Number(length), revision as string | undefined);
      return { ...result, bytes: ipcArrayBuffer(result.bytes) };
    } catch (error) {
      // Electron only transports Error.message for rejected invokes. Return a
      // structured failure so reads discarded by revision checks remain visible.
      return { bytes: new ArrayBuffer(0), totalSize: 0, revision: "", error: error instanceof Error ? error.message : String(error),
        ...(error instanceof SourceRevisionChangedError || isStorageNotFound(error) ? { errorCode: error.code } : {}),
        actualBytesRead: (error as { actualBytesRead?: number } | null)?.actualBytesRead ?? 0 };
    }
  },
  // A conditional write's compare runs here, beside the rename (`NodeStorageAdapter.writeBinary`).
  writeBinary: (storage, path, data, expectedRevision) => storage.writeBinary(String(path), new Uint8Array(data as ArrayBuffer),
    expectedRevision === undefined ? {} : { expectedRevision: expectedRevision as string | null }),
  exists: (storage, path) => storage.exists(String(path)),
  readdir: (storage, path) => storage.readdir(String(path)),
  listStagedWrites: (storage, path) => storage.listStagedWrites(String(path)),
  mkdir: (storage, path, recursive) => storage.mkdir(String(path), recursive !== false),
  remove: (storage, path) => storage.remove(String(path)),
  stat: (storage, path) => storage.stat(String(path)),
};

/** Shown in the window that asked, when another window already has the project open and is brought to the front. */
export const OPEN_IN_OTHER_WINDOW_MESSAGE = "This project is open in another window, which is now in front.";

/**
 * The editor document other than `owner` whose adapter has the project folder at `folder` open (compared
 * by real path), or null. A project is open in one window at a time: an open of one another window has
 * focuses that window instead (main), so two windows never write the same project.
 */
export async function windowWithProject(
  documents: ReadonlyMap<number, NodeStorageAdapter>,
  owner: number,
  folder: string,
): Promise<number | null> {
  const target = await realpath(folder).catch(() => resolve(folder));
  for (const [other, adapter] of documents) {
    if (other !== owner && adapter.rootPath() === target) return other;
  }
  return null;
}

/**
 * Deletes a Projects Folder project for one editor document. A project
 * another document has open is refused.
 */
export async function deleteDesktopProject(
  documents: ReadonlyMap<number, NodeStorageAdapter>,
  owner: number,
  storage: NodeStorageAdapter,
  handle: ProjectFolderHandle,
): Promise<void> {
  for (const [other, adapter] of documents) {
    if (other !== owner && adapter.getCurrentFolder()?.id === handle.id) {
      throw new Error("This project is open in another window. Close it there and try again.");
    }
  }
  await storage.deleteProject(handle);
}

/**
 * The app-owned user libraries (imported Templates, Engine Plugins and Engine
 * Extensions) as real folders under the canonical `userData/libraries` home,
 * next to (never inside) `userData/projects`. Each editor document owns one
 * adapter per allowlisted scope, dropped with the document like its project.
 */
export class DesktopLibraries {
  private readonly owners = new Map<number, Map<LibraryFolder, Promise<NodeStorageAdapter>>>();

  /** `home` must already be canonical (`realpath`). */
  constructor(private readonly home: string) {}

  storage(owner: number, scope: unknown): Promise<NodeStorageAdapter> {
    // Main validates every request; this guard keeps the allowlist local too.
    if (!isLibraryFolder(scope)) return Promise.reject(new Error("Invalid desktop request"));
    let scopes = this.owners.get(owner);
    if (!scopes) this.owners.set(owner, scopes = new Map());
    let storage = scopes.get(scope);
    if (!storage) {
      storage = this.bind(scope);
      scopes.set(scope, storage);
      storage.catch(() => { if (this.owners.get(owner)?.get(scope) === storage) scopes.delete(scope); });
    }
    return storage;
  }

  releaseOwner(owner: number): void {
    this.owners.delete(owner);
  }

  private async bind(scope: LibraryFolder): Promise<NodeStorageAdapter> {
    const storage = new NodeStorageAdapter(this.home);
    await storage.openDocumentsProject(scope);
    // A link in place of the folder would bind a root outside the libraries home.
    if (dirname(await realpath(join(this.home, scope))) !== this.home) {
      throw new Error(`Library folder is not inside the libraries home: ${scope}`);
    }
    return storage;
  }
}

/** `library:<operation>` listeners, keyed by channel, for an owner (sender id) and scope. */
export function libraryIpcHandlers(
  libraries: DesktopLibraries,
): Record<string, (owner: number, scope: unknown, ...args: unknown[]) => Promise<unknown>> {
  return Object.fromEntries(LIBRARY_FILE_OPERATIONS.map(operation => [
    `library:${operation}`,
    async (owner: number, scope: unknown, ...args: unknown[]) =>
      STORAGE_OPERATIONS[operation](await libraries.storage(owner, scope), ...args),
  ]));
}

/** The most `project.json` text a relocation hands the window to check (the manifest holds no pictures). */
export const MAX_RELOCATION_MANIFEST_BYTES = 1024 * 1024;

/**
 * **Choose Folder…** for a window whose project folder went missing (moved or renamed outside the editor): `pick`
 * shows the folder picker (the same open-folder dialog Open uses) and keeps the chosen folder for that window only,
 * handing back its `project.json` text (null when it has none) so the window can check it is the same project;
 * `take` then gives the folder to bind, once. The window never names a path: only a folder the person picked here
 * can be bound, so this adds nothing a window could not already open with Open.
 */
export class DesktopProjectRelocation {
  private readonly pending = new Map<number, string>();

  /**
   * `choose` shows the picker and resolves the picked folder's real path, or null when cancelled (then this rejects
   * and nothing is kept); `readManifest` reads its `project.json`, null when there is none.
   */
  async pick(
    owner: number,
    choose: () => Promise<string | null>,
    readManifest: (folder: string) => Promise<string | null>,
  ): Promise<{ manifest: string | null }> {
    this.pending.delete(owner);
    const folder = await choose();
    if (!folder) throw new Error("Folder picker cancelled");
    const manifest = await readManifest(folder);
    this.pending.set(owner, folder);
    return { manifest };
  }

  /** The folder `owner` picked last, removed: binding it twice, or without a pick, is refused. */
  take(owner: number): string {
    const folder = this.pending.get(owner);
    if (folder === undefined) throw new Error("Choose the project folder first.");
    this.pending.delete(owner);
    return folder;
  }

  /** The window went or released its project: a pick it never bound is forgotten. */
  release(owner: number): void {
    this.pending.delete(owner);
  }
}
