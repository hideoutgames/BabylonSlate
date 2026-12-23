import { checkStorageRevision, checkWriteRevision, StorageReadCounter, validateStorageRange } from "./storage-range";
import { isStagedWrite } from "./staged-write";
import { byName, projectRelativePath } from "./project-path";
import { isStorageNotFound, PROJECT_FILE, StorageNotFoundError } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
  ProjectStorage,
  StorageReadOptions,
  StorageTier,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";

interface MemoryNode {
  kind: "file";
  data: Uint8Array;
  mtime: number;
  revision: string;
}

interface MemoryDir {
  kind: "dir";
  children: Map<string, MemoryNode | MemoryDir>;
  mtime: number;
}

function now(): number {
  return Date.now();
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Explicit in-memory ProjectStorage for tests and transient engine content.
 */
export class MemoryStorageAdapter implements ProjectStorage {
  readonly hasStrongSourceRevisions: boolean = true;
  readonly speculativeRangeReads = true;
  private readonly reads = new StorageReadCounter();
  private nextRevision = 0;
  getReadMetrics() { return this.reads.snapshot(); }

  private folder: ProjectFolderHandle | null = null;
  private readonly roots = new Map<string, MemoryDir>();
  private readonly tier: StorageTier;

  constructor(tier: StorageTier = "opfs") {
    this.tier = tier;
  }

  async pickProjectFolder(name = "MyGame"): Promise<ProjectFolderHandle> {
    return this.bindProject(name, this.tier === "documents" ? "documents" : "opfs");
  }

  async openDocumentsProject(name: string): Promise<ProjectFolderHandle> {
    return this.bindProject(name, "documents");
  }

  async openKnownFolder(
    handle: ProjectFolderHandle,
  ): Promise<ProjectFolderHandle> {
    return this.bindProject(handle.name, handle.tier);
  }

  async listProjects(): Promise<ProjectFolderHandle[]> {
    return [...this.roots.keys()].map((id) => {
      const name = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
      return { id, name, tier: this.tier };
    });
  }

  async readStoredManifest(handle: ProjectFolderHandle): Promise<string> {
    const node = this.roots.get(handle.id)?.children.get(PROJECT_FILE);
    if (node?.kind !== "file") throw new StorageNotFoundError(PROJECT_FILE);
    return textDecoder.decode(node.data);
  }

  getCurrentFolder(): ProjectFolderHandle | null {
    return this.folder;
  }

  async releaseFolder(): Promise<void> {
    this.folder = null;
  }

  async deleteProject(handle: ProjectFolderHandle): Promise<void> {
    this.roots.delete(handle.id);
    if (this.folder?.id === handle.id) {
      this.folder = null;
    }
  }

  private bindProject(name: string, tier: StorageTier): ProjectFolderHandle {
    const id = `${tier}:${name}`;
    if (!this.roots.has(id)) {
      this.roots.set(id, { kind: "dir", children: new Map(), mtime: now() });
    }
    this.folder = { id, name, tier };
    return this.folder;
  }

  private assertFolder(): ProjectFolderHandle {
    if (!this.folder) {
      throw new Error("No project folder selected");
    }
    return this.folder;
  }

  private root(): MemoryDir {
    const folder = this.assertFolder();
    const root = this.roots.get(folder.id);
    if (!root) {
      throw new Error(`Missing root for ${folder.id}`);
    }
    return root;
  }

  private split(path: string): string[] {
    const clean = projectRelativePath(path, true);
    return clean ? clean.split("/") : [];
  }

  private walk(
    parts: string[],
    createDirs: boolean,
  ): { parent: MemoryDir; name: string | null } {
    let dir = this.root();
    if (parts.length === 0) {
      return { parent: dir, name: null };
    }
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!;
      let child = dir.children.get(seg);
      if (!child) {
        if (!createDirs) {
          throw new StorageNotFoundError(parts.join("/"));
        }
        child = { kind: "dir", children: new Map(), mtime: now() };
        dir.children.set(seg, child);
      }
      if (child.kind !== "dir") {
        // A file in place of a parent directory: lookups find nothing (ENOTDIR).
        if (!createDirs) throw new StorageNotFoundError(parts.join("/"));
        throw new Error(`Not a directory: ${parts.slice(0, i + 1).join("/")}`);
      }
      dir = child;
    }
    return { parent: dir, name: parts[parts.length - 1]! };
  }

  async readBinary(path: string, options?: StorageReadOptions): Promise<Uint8Array> {
    options?.signal?.throwIfAborted();
    const parts = this.split(path);
    const { parent, name } = this.walk(parts, false);
    if (!name) {
      throw new StorageNotFoundError(path);
    }
    const node = parent.children.get(name);
    if (!node || node.kind !== "file") {
      throw new StorageNotFoundError(path);
    }
    this.reads.record("full", node.data.byteLength);
    return new Uint8Array(node.data);
  }

  async readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions) {
    options?.signal?.throwIfAborted();
    validateStorageRange(offset, length);
    const { parent, name } = this.walk(this.split(path), false);
    const node = name ? parent.children.get(name) : undefined;
    if (!node || node.kind !== "file") throw new StorageNotFoundError(path);
    validateStorageRange(offset, length, node.data.byteLength);
    checkStorageRevision(path, node.revision, expectedRevision);
    const bytes = node.data.slice(offset, offset + length);
    this.reads.record("range", length);
    return { bytes, totalSize: node.data.byteLength, revision: node.revision, actualBytesRead: length };
  }

  /** The compare and the replacement run in one synchronous step, so a conditional write is atomic here. */
  async writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    const parts = this.split(path);
    if (parts.length === 0) throw new Error(`Cannot write to root path`);
    if (options?.expectedRevision !== undefined) {
      // A conditional write creates no folder for a file that is not there.
      let current: MemoryNode | MemoryDir | undefined;
      try {
        const { parent, name } = this.walk(parts, false);
        current = parent.children.get(name!);
      } catch (error) {
        if (!isStorageNotFound(error)) throw error;
      }
      checkWriteRevision(path, current?.kind === "file" ? current.revision : null, options);
    }
    const { parent, name } = this.walk(parts, true);
    // Like a real filesystem, a file write never replaces a directory and its contents.
    if (parent.children.get(name!)?.kind === "dir") throw new Error(`Is a directory: ${path}`);
    const revision = String(++this.nextRevision);
    const mtime = now();
    parent.children.set(name!, {
      kind: "file",
      data: new Uint8Array(data),
      revision,
      mtime,
    });
    parent.mtime = now();
    return { revision, mtime };
  }

  async readText(path: string, options?: StorageReadOptions): Promise<string> {
    return textDecoder.decode(await this.readBinary(path, options));
  }

  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.writeBinary(path, textEncoder.encode(data), options);
  }

  async exists(path: string): Promise<boolean> {
    const parts = this.split(path);
    this.root();
    if (parts.length === 0) return true;
    try {
      const { parent, name } = this.walk(parts, false);
      return name !== null && parent.children.has(name);
    } catch (error) {
      if (isStorageNotFound(error)) return false;
      throw error;
    }
  }

  /** Leaves out staged write files, as the disk adapters do (`listStagedWrites` lists them). */
  async readdir(path: string): Promise<DirEntry[]> {
    return byName((await this.listAll(path)).filter((entry) => !isStagedWrite(entry.name)));
  }

  async listStagedWrites(path: string): Promise<DirEntry[]> {
    return (await this.listAll(path)).filter((entry) => !entry.isDir && isStagedWrite(entry.name));
  }

  private async listAll(path: string): Promise<DirEntry[]> {
    const parts = this.split(path);
    let dir = this.root();
    for (const seg of parts) {
      const child = dir.children.get(seg);
      if (!child || child.kind !== "dir") {
        throw new StorageNotFoundError(path);
      }
      dir = child;
    }
    return [...dir.children.entries()].map(([name, node]) => ({
      name,
      isDir: node.kind === "dir",
      size: node.kind === "file" ? node.data.byteLength : null,
      mtime: node.mtime,
    }));
  }

  async mkdir(path: string, recursive = true): Promise<void> {
    const parts = this.split(path);
    if (parts.length === 0) return;
    let dir = this.root();
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i]!;
      let child = dir.children.get(seg);
      if (!child) {
        if (!recursive && i < parts.length - 1) {
          throw new StorageNotFoundError(parts.slice(0, i + 1).join("/"));
        }
        child = { kind: "dir", children: new Map(), mtime: now() };
        dir.children.set(seg, child);
      } else if (child.kind !== "dir") {
        throw new Error(`Not a directory: ${parts.slice(0, i + 1).join("/")}`);
      }
      dir = child;
    }
  }

  async remove(path: string): Promise<void> {
    const parts = this.split(path);
    const { parent, name } = this.walk(parts, false);
    if (!name) {
      throw new Error(`Cannot remove root`);
    }
    if (!parent.children.has(name)) {
      throw new StorageNotFoundError(path);
    }
    parent.children.delete(name);
    parent.mtime = now();
  }

  async stat(path: string): Promise<FileStat> {
    const parts = this.split(path);
    if (parts.length === 0) {
      const root = this.root();
      return { isDir: true, size: null, mtime: root.mtime };
    }
    const { parent, name } = this.walk(parts, false);
    if (!name) {
      throw new StorageNotFoundError(path);
    }
    const node = parent.children.get(name);
    if (!node) {
      throw new StorageNotFoundError(path);
    }
    return {
      isDir: node.kind === "dir",
      size: node.kind === "file" ? node.data.byteLength : null,
      mtime: node.mtime,
    };
  }
}
