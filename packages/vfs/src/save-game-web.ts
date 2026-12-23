import type { SaveGameStorage } from "@haptic/core";
import { decodeSaveGameSegment, encodeSaveGameSegment, isSaveGameMissing, saveGameSegments } from "./save-game-path";
import { withSaveGameWebLock } from "./save-game-web-lock";
import { createOpfsFileOps, navigatorOpfsRoot, OpfsFailure, type OpfsFileOps } from "./opfs-file-ops";
import { opfsWorkerSupported, sharedOpfsWorkerOps } from "./opfs-worker-client";

const SAVE_FOLDER = "haptic-game-saves";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

type DirectoryEntries = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
};

async function navigatorSaveRoot(): Promise<FileSystemDirectoryHandle> {
  if (!globalThis.navigator?.storage?.getDirectory) {
    throw new Error("Save storage is unavailable: this browser has no origin private file system, as in a private window.");
  }
  return navigator.storage.getDirectory();
}

/**
 * OPFS is independent of project folders and never falls back to volatile storage. Every web-family host (browsers,
 * exported desktop, Android and iOS games) keeps saves in this one OPFS folder; only how a file is written depends on
 * the browser, so a save written one way is read back the same way on every launch. Writes go through the project
 * file operations (`writeBinary`): `createWritable` where file handles have it, else a staged file written with a
 * sync access handle in the storage worker and moved over the target (WebKit before Safari 26).
 */
export class WebSaveGameStorage implements SaveGameStorage {
  private readonly getRoot: () => Promise<FileSystemDirectoryHandle>;
  private readonly files: OpfsFileOps;
  /**
   * `getRoot` and `files` name the same OPFS root; tests pass a root and get file operations on it in this realm.
   * The page's default writes from the shared storage worker, where sync access handles exist.
   */
  constructor(getRoot?: () => Promise<FileSystemDirectoryHandle>, files?: OpfsFileOps) {
    this.getRoot = getRoot ?? navigatorSaveRoot;
    this.files = files ?? (getRoot ? createOpfsFileOps(getRoot)
      : opfsWorkerSupported() ? sharedOpfsWorkerOps() : createOpfsFileOps(navigatorOpfsRoot()));
  }

  private async directory(parts: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
    let directory = await (await this.getRoot()).getDirectoryHandle(SAVE_FOLDER, { create });
    for (const part of parts) directory = await directory.getDirectoryHandle(encodeSaveGameSegment(part), { create });
    return directory;
  }

  async read(key: string): Promise<string | null> {
    const parts = saveGameSegments(key);
    try {
      const directory = await this.directory(parts.slice(0, -1), false);
      const handle = await directory.getFileHandle(encodeSaveGameSegment(parts.at(-1)!));
      // A generation always holds bytes: an empty file is one whose first write never committed (the page went away).
      return textDecoder.decode(await (await handle.getFile()).arrayBuffer()) || null;
    } catch (error) {
      if (isSaveGameMissing(error)) return null;
      throw error;
    }
  }

  async write(key: string, text: string): Promise<void> {
    const path = saveGameSegments(key).map(encodeSaveGameSegment).join("/");
    // Missing OPFS fails here with the save storage's own message.
    await this.getRoot();
    // Either write method replaces the committed generation only once the new bytes are complete.
    try {
      await this.files.ensureProjectDir(SAVE_FOLDER);
      await this.files.writeBinary(SAVE_FOLDER, path, textEncoder.encode(text));
    } catch (error) {
      throw saveWriteError(error, path, key);
    }
  }

  async remove(key: string): Promise<void> {
    const parts = saveGameSegments(key);
    try {
      const directory = await this.directory(parts.slice(0, -1), false);
      await directory.removeEntry(encodeSaveGameSegment(parts.at(-1)!));
    } catch (error) { if (!isSaveGameMissing(error)) throw error; }
  }

  async list(prefix: string): Promise<string[]> {
    const parts = saveGameSegments(prefix, true);
    let root: FileSystemDirectoryHandle;
    try { root = await this.directory(parts, false); }
    catch (error) { if (isSaveGameMissing(error)) return []; throw error; }
    const result: string[] = [];
    const walk = async (directory: FileSystemDirectoryHandle, path: string[]): Promise<void> => {
      for await (const [name, handle] of (directory as DirectoryEntries).entries()) {
        const decoded = decodeSaveGameSegment(name);
        if (decoded === null) continue; // Includes uncommitted Chromium swap files.
        const next = [...path, decoded];
        if (handle.kind === "directory") await walk(handle as FileSystemDirectoryHandle, next);
        else result.push(next.join("/"));
      }
    };
    await walk(root, parts);
    return result.sort();
  }

  withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    saveGameSegments(key);
    return withSaveGameWebLock(key, operation);
  }

  async requestPersistence(): Promise<boolean> {
    return await globalThis.navigator?.storage?.persist?.() ?? false;
  }
}

/**
 * A write failure the save service can classify: the storage's own error keeps its name (QuotaExceededError is
 * `storage-full`), and every message names the save key rather than the encoded OPFS path.
 */
function saveWriteError(error: unknown, path: string, key: string): unknown {
  if (!(error instanceof OpfsFailure)) return error;
  const named = (message: string, name?: string) =>
    Object.assign(new Error(message.split(path).join(key), { cause: error }), name ? { name } : {});
  if (error.kind === "error" && error.cause) return named(`Could not write ${key}: ${error.cause.message}`, error.cause.name);
  return named(error.message, error.cause?.name);
}
