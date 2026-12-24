import { checkStorageRevision, checkWriteRevision, StorageReadCounter, validateStorageRange } from "./storage-range";
import type { BigIntStats, Dirent, Stats } from "node:fs";
import { lstat, open, mkdir, readdir, readFile, readlink, realpath, rename, rm, stat, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { byName, projectFolderMissingMessage, projectFolderName, projectRelativePath } from "./project-path";
import { isStagedWrite, stagedWriteName } from "./staged-write";
import { isStorageNotFound, mapWithConcurrency, PROJECT_FILE, StorageNotFoundError } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
  ProjectStorage,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Monotonic in-process write generations per real target path (links resolved). Combined with
 * `dev:ino:size:mtimeNs:ctimeNs`, this guarantees rapid same-size rewrites on
 * coarse-mtime filesystems always yield distinct revisions.
 */
const nodeWriteRevisions = new Map<string, number>();
let nodeWriteSequence = 0;

/** Entries of one listing looked up at once. */
const LISTING_STATS = 16;

/** Staged writes are renamed over their file; listings hide one a crash left behind. */

/** A file's range revision: its identity and times, and this process's write generation of it. */
function nodeRevision(value: BigIntStats, gen: number): string {
  return `${value.dev}:${value.ino}:${value.size}:${value.mtimeNs}:${value.ctimeNs}:${gen}`;
}

function errorCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

/** Only a missing entry (or a file in place of a parent directory) means "not found". */
function nodeStorageError(error: unknown, path: string): unknown {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR" ? new StorageNotFoundError(path, { cause: error }) : error;
}

interface NodeRoot {
  /** As opened; project paths are joined to it. */
  path: string;
  /** With symbolic links resolved: every file the adapter touches must be inside it. */
  real: string;
}

/**
 * Node filesystem adapter for the Electron main process, CI and tooling.
 */
export class NodeStorageAdapter implements ProjectStorage {
  readonly speculativeRangeReads = true;
  readonly hasStrongSourceRevisions = true;
  private readonly reads = new StorageReadCounter();
  getReadMetrics() { return this.reads.snapshot(); }

  private folder: ProjectFolderHandle | null = null;
  private root: NodeRoot | null = null;
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
  }
  async pickProjectFolder(): Promise<ProjectFolderHandle> {
    return this.openDocumentsProject("MyGame");
  }

  async openDocumentsProject(name: string): Promise<ProjectFolderHandle> {
    const root = confinedPath(resolve(this.baseDir), projectFolderName(name));
    await mkdir(root, { recursive: true });
    return this.bind(root, { id: `node:${root}`, name, tier: "documents" });
  }

  async openAbsoluteFolder(
    absPath: string,
    name?: string,
    tier: ProjectFolderHandle["tier"] = "external",
  ): Promise<ProjectFolderHandle> {
    const root = resolve(absPath);
    await mkdir(root, { recursive: true });
    return this.bind(root, {
      id: `node:${root}`,
      name: name ?? root.split(/[\\/]/).pop() ?? "Project",
      tier,
    });
  }

  /**
   * Reopens an existing Documents project by its id. Picked folders are
   * reopened by the host with `openAbsoluteFolder` after its own grant check.
   */
  async openKnownFolder(
    handle: ProjectFolderHandle,
  ): Promise<ProjectFolderHandle> {
    const base = resolve(this.baseDir);
    const root = handle.id.startsWith("node:") ? resolve(handle.id.slice("node:".length)) : null;
    if (handle.tier !== "documents" || !root || dirname(root) !== base) {
      throw new Error(`Node adapter cannot open project ${handle.id}`);
    }
    const name = projectFolderName(basename(root));
    let info: Stats;
    try {
      info = await stat(root);
    } catch (error) {
      throw nodeStorageError(error, name);
    }
    if (!info.isDirectory()) throw new Error(`Project folder is not a directory: ${name}`);
    return this.bind(root, { id: `node:${root}`, name, tier: "documents" });
  }

  private async bind(root: string, handle: ProjectFolderHandle): Promise<ProjectFolderHandle> {
    const real = await realpath(root);
    this.root = { path: root, real };
    this.folder = handle;
    return handle;
  }

  async listProjects(): Promise<ProjectFolderHandle[]> {
    await mkdir(this.baseDir, { recursive: true });
    const entries = await readdir(this.baseDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => ({
        id: `node:${resolve(this.baseDir, e.name)}`,
        name: e.name,
        tier: "documents" as const,
      }));
  }

  /** Read through an adapter of its own: `openKnownFolder` accepts only a folder directly in the base folder. */
  async readStoredManifest(handle: ProjectFolderHandle): Promise<string> {
    const reader = new NodeStorageAdapter(this.baseDir);
    await reader.openKnownFolder(handle);
    return reader.readText(PROJECT_FILE);
  }

  /**
   * Permanently deletes a Documents project: a folder directly in the base
   * folder, never a picked one. A link in its place is removed, not followed;
   * a missing folder is done.
   */
  async deleteProject(handle: ProjectFolderHandle): Promise<void> {
    const base = resolve(this.baseDir);
    const root = handle.id.startsWith("node:") ? resolve(handle.id.slice("node:".length)) : null;
    if (handle.tier !== "documents" || !root || dirname(root) !== base) {
      throw new Error(`Node adapter cannot delete project ${handle.id}`);
    }
    projectFolderName(basename(root));
    // Retries ride out a brief Windows lock (antivirus, indexing); a file held open still fails, and deleting again finishes.
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    if (this.root?.path === root) {
      this.folder = null;
      this.root = null;
    }
  }

  getCurrentFolder(): ProjectFolderHandle | null {
    return this.folder;
  }

  /** The bound project folder's absolute path (links resolved), or null: for a host that watches it. */
  rootPath(): string | null {
    return this.root?.real ?? null;
  }

  async releaseFolder(): Promise<void> {
    this.folder = null;
    this.root = null;
  }

  private assertRoot(): NodeRoot {
    if (!this.root) {
      throw new Error("No project folder selected");
    }
    return this.root;
  }

  /**
   * Confine `path` lexically, then check where its existing part really is:
   * a symbolic link inside the project must not reach files outside it.
   * `followFinal: false` checks only the parent, for operations that act on
   * the link itself.
   */
  private async resolvePath(path: string, allowRoot = false, followFinal = true): Promise<{ full: string; root: NodeRoot }> {
    const root = this.assertRoot();
    const full = confinedPath(root.path, projectRelativePath(path, allowRoot));
    let candidate = followFinal ? full : dirname(full);
    for (let hops = 0; hops < 40; hops++) {
      let real: string | null = null;
      try {
        real = await realpath(candidate);
      } catch (error) {
        const code = errorCode(error);
        if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      }
      if (real !== null) {
        if (escapes(root.real, real)) throw new Error(`Path escapes project root: ${path}`);
        return { full, root };
      }
      // A missing root holds no links; the operation itself reports it.
      if (candidate === root.path) return { full, root };
      // Writing through a dangling link would create its target wherever it points.
      const link = await lstat(candidate).then((info) => info.isSymbolicLink(), () => false);
      candidate = link ? resolve(dirname(candidate), await readlink(candidate)) : dirname(candidate);
    }
    throw new Error(`Too many symbolic links: ${path}`);
  }

  /**
   * The absolute file `path` names inside the project, confined as every
   * operation here is (a link inside the project is followed, and may not
   * lead out of it), for a host that streams the file itself.
   */
  async filePath(path: string): Promise<string> {
    const { full } = await this.resolvePath(path);
    // As `writeBinary`: a link inside the project keeps pointing at its (checked) target.
    return realpath(full).catch(() => full);
  }

  async readBinary(path: string): Promise<Uint8Array> {
    const { full } = await this.resolvePath(path);
    let buf: Buffer;
    try {
      buf = await readFile(full);
    } catch (error) {
      throw nodeStorageError(error, path);
    }
    this.reads.record("full", buf.byteLength);
    return new Uint8Array(buf);
  }

  async readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string) {
    validateStorageRange(offset, length);
    const { full } = await this.resolvePath(path);
    const handle = await open(full, "r").catch((error: unknown) => { throw nodeStorageError(error, path); });
    let actualBytesRead = 0;
    try {
      const target = await realpath(full).catch(() => full);
      const beforeGen = nodeWriteRevisions.get(target) ?? 0;
      const before = await handle.stat({ bigint: true });
      if (!before.isFile()) throw new Error(`Not a file: ${path}`);
      const revisionOf = nodeRevision;
      const revision = revisionOf(before, beforeGen);
      checkStorageRevision(path, revision, expectedRevision);
      const totalSize = Number(before.size);
      validateStorageRange(offset, length, totalSize);
      if (length === 0) {
        return { bytes: new Uint8Array(0), totalSize, revision, actualBytesRead: 0 };
      }
      const bytes = new Uint8Array(length);
      while (actualBytesRead < length) {
        const read = await handle.read(bytes, actualBytesRead, length - actualBytesRead, offset + actualBytesRead);
        if (read.bytesRead === 0) throw new Error(`Unexpected end of file: ${path}`);
        actualBytesRead += read.bytesRead;
      }
      const afterGen = nodeWriteRevisions.get(target) ?? 0;
      checkStorageRevision(path, revisionOf(await handle.stat({ bigint: true }), afterGen), revision);
      // An atomic replacement leaves the old descriptor valid; reject it too.
      checkStorageRevision(path, revisionOf(await stat(full, { bigint: true }), afterGen), revision);
      return { bytes, totalSize, revision, actualBytesRead };
    } catch (error) {
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { actualBytesRead });
    } finally {
      this.reads.record("range", length, actualBytesRead);
      await handle.close();
    }
  }

  /**
   * Stage the bytes beside the file, flush them, then rename over it, so a
   * crash leaves either the previous or the new file, never a truncated one.
   * A conditional write compares the file's revision after staging, right
   * before the rename: POSIX has no compare-and-rename, so another program
   * replacing the file inside that window (microseconds) is not caught. The
   * returned revision is read from the staged file's own descriptor after the
   * rename, so a write landing just after this one never passes for it.
   */
  async writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    const { full, root } = await this.resolvePath(path);
    // A link inside the project keeps pointing at its (checked) target.
    const target = await realpath(full).catch(() => full);
    const conditional = options?.expectedRevision !== undefined;
    // A conditional write creates no folder for a file that is not there.
    if (conditional) checkWriteRevision(path, await this.currentRevision(path, target), options);
    await requireRoot(root, path);
    await mkdir(dirname(target), { recursive: true });
    const staged = join(dirname(target), stagedWriteName());
    try {
      const file = await open(staged, "wx");
      try {
        await file.writeFile(data);
        await file.sync();
        if (conditional) checkWriteRevision(path, await this.currentRevision(path, target), options);
        await rename(staged, target);
        const gen = ++nodeWriteSequence;
        // Keyed by the real path reads look up: a file this write created had none before it, and the
        // project folder may have been opened through a link (macOS's temporary folder is one).
        nodeWriteRevisions.set(await realpath(target).catch(() => target), gen);
        const [exact, info] = await Promise.all([file.stat({ bigint: true }), file.stat()]);
        return { revision: nodeRevision(exact, gen), mtime: info.mtimeMs };
      } finally {
        await file.close();
      }
    } catch (error) {
      await unlink(staged).catch(() => {});
      throw error;
    }
  }

  /** The range revision of the resolved file `target` now, or null when it is missing. */
  private async currentRevision(path: string, target: string): Promise<string | null> {
    try {
      const info = await stat(target, { bigint: true });
      if (!info.isFile()) throw new Error(`Not a file: ${path}`);
      return nodeRevision(info, nodeWriteRevisions.get(target) ?? 0);
    } catch (error) {
      const code = errorCode(error);
      if (code === "ENOENT" || code === "ENOTDIR") return null;
      throw error;
    }
  }

  async readText(path: string): Promise<string> {
    return textDecoder.decode(await this.readBinary(path));
  }

  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    return this.writeBinary(path, textEncoder.encode(data), options);
  }

  async exists(path: string): Promise<boolean> {
    try {
      await this.stat(path);
      return true;
    } catch (error) {
      if (isStorageNotFound(error)) return false;
      throw error;
    }
  }

  async readdir(path: string): Promise<DirEntry[]> {
    const { full, root } = await this.resolvePath(path, true);
    let entries: Dirent[];
    try {
      entries = await readdir(full, { withFileTypes: true });
    } catch (error) {
      throw nodeStorageError(error, path);
    }
    let ancestors: Promise<string[]> | null = null;
    const listed = async (e: Dirent): Promise<DirEntry | null> => {
      const entryPath = join(full, e.name);
      let s: Stats;
      try {
        const target = e.isSymbolicLink() ? await realpath(entryPath) : null;
        // A link that resolves outside the project root is not part of the project.
        if (target !== null && escapes(root.real, target)) return null;
        s = await stat(entryPath);
        // A link to a directory on the path being listed (or one containing it)
        // would lead every recursive walk back here without end.
        if (target !== null && s.isDirectory()) {
          ancestors ??= realAncestors(root, full);
          if ((await ancestors).some((dir) => !escapes(target, dir))) return null;
        }
      } catch (error) {
        // Removed after it was listed, or a dangling link.
        if (errorCode(error) === "ENOENT") return null;
        throw error;
      }
      // Pipes, sockets and devices are not project files.
      if (!s.isFile() && !s.isDirectory()) return null;
      return {
        name: e.name,
        isDir: s.isDirectory(),
        size: s.isFile() ? s.size : null,
        mtime: s.mtimeMs,
        ...(e.isSymbolicLink() ? { link: true } : {}),
      };
    };
    const out: DirEntry[] = [];
    await mapWithConcurrency(entries.filter((e) => !isStagedWrite(e.name)), LISTING_STATS, async (e) => {
      const entry = await listed(e);
      if (entry) out.push(entry);
    });
    return byName(out);
  }

  /** Staged write files directly in `path` (regular files only, never a link), which `readdir` leaves out. */
  async listStagedWrites(path: string): Promise<DirEntry[]> {
    const { full } = await this.resolvePath(path, true);
    let entries: Dirent[];
    try {
      entries = await readdir(full, { withFileTypes: true });
    } catch (error) {
      throw nodeStorageError(error, path);
    }
    const out: DirEntry[] = [];
    for (const e of entries) {
      if (!e.isFile() || !isStagedWrite(e.name)) continue;
      try {
        const s = await stat(join(full, e.name));
        out.push({ name: e.name, isDir: false, size: s.size, mtime: s.mtimeMs });
      } catch (error) {
        // Renamed into place or removed after it was listed.
        if (errorCode(error) !== "ENOENT") throw error;
      }
    }
    return out;
  }

  async mkdir(path: string, recursive = true): Promise<void> {
    const { full, root } = await this.resolvePath(path);
    await requireRoot(root, path);
    await mkdir(full, { recursive });
  }

  async remove(path: string): Promise<void> {
    // Removing a link removes the link, not its target.
    const { full } = await this.resolvePath(path, false, false);
    try {
      await rm(full, { recursive: true, force: false });
    } catch (error) {
      throw nodeStorageError(error, path);
    }
  }

  async stat(path: string): Promise<FileStat> {
    const { full } = await this.resolvePath(path, true);
    let s: Stats;
    try {
      s = await stat(full);
    } catch (error) {
      throw nodeStorageError(error, path);
    }
    return {
      isDir: s.isDirectory(),
      size: s.isFile() ? s.size : null,
      mtime: s.mtimeMs,
    };
  }
}

/**
 * Real locations of the root and of each directory on the path down to
 * `full`, as reached through any links along it.
 */
async function realAncestors(root: NodeRoot, full: string): Promise<string[]> {
  const reals = [root.real];
  let current = root.path;
  for (const part of relative(root.path, full).split(sep)) {
    if (!part) continue;
    current = join(current, part);
    reals.push(await realpath(current));
  }
  return reals;
}

/**
 * Rejects as not found when the project folder itself is gone (deleted, or moved in Finder or Explorer),
 * so a save never creates a new, partial project where it was: the folders a write makes are below it.
 */
async function requireRoot(root: NodeRoot, path: string): Promise<void> {
  const missing = (cause?: unknown) => new StorageNotFoundError(path, { cause, message: projectFolderMissingMessage(root.path) });
  const info = await stat(root.path).catch((error: unknown) => {
    const code = errorCode(error);
    throw code === "ENOENT" || code === "ENOTDIR" ? missing(error) : error;
  });
  if (!info.isDirectory()) throw missing();
}

function escapes(root: string, full: string): boolean {
  const within = relative(root, full);
  return isAbsolute(within) || within === ".." || within.startsWith(`..${sep}`);
}

function confinedPath(root: string, path: string): string {
  const full = resolve(root, path);
  if (escapes(root, full)) {
    throw new Error(`Path escapes project root: ${path}`);
  }
  return full;
}
