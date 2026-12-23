export type StorageTier = "documents" | "external" | "opfs";

export interface ProjectFolderHandle {
  id: string;
  name: string;
  tier: StorageTier;
}

export interface DirEntry {
  name: string;
  isDir: boolean;
  size?: number | null;
  mtime?: number | null;
  /**
   * A symbolic link, listed as what it points to (`isDir`, size). Only hosts
   * whose folders can hold links (desktop) set it; the link shows its
   * target's files under its own path too.
   */
  link?: boolean;
}

export interface FileStat {
  isDir: boolean;
  size: number | null;
  mtime: number | null;
}

/** Exact bounded read. A revision is opaque and scoped to a project and path. */
export interface StorageRangeRead {
  bytes: Uint8Array;
  totalSize: number;
  revision: string;
  /** Bytes actually returned by the underlying filesystem/transport, before slicing. */
  actualBytesRead: number;
}

/** Retryable snapshot invalidation; malformed files and invalid ranges use other errors. */
export class SourceRevisionChangedError extends Error {
  readonly code = "source-revision-changed";
  constructor(message: string) {
    super(message);
    this.name = "SourceRevisionChangedError";
  }
}

/** What a write requires of the file it replaces. */
export interface StorageWriteOptions {
  /**
   * Write only while the file is still at this revision (as `readBinaryRange` reports it), or, with `null`,
   * only while it does not exist. Otherwise the write rejects with `StorageWriteConflictError` and leaves
   * the file as it is. Omitted, the write replaces whatever is there.
   */
  expectedRevision?: string | null;
}

/** A finished write. */
export interface StorageWriteResult {
  /** The revision `readBinaryRange` reports for the bytes just written, until anything writes the file again. */
  revision: string;
  /** What `stat` reports as the written file's `mtime`; omitted by an adapter that would have to ask for it, by when it may be of another write. */
  mtime?: number | null;
}

/** A conditional write found the file at another revision than expected (`StorageWriteOptions.expectedRevision`); nothing was written. */
export class StorageWriteConflictError extends Error {
  readonly code = "write-conflict";
  readonly path: string;
  constructor(path: string, message = `File changed on disk: ${path}`) {
    super(message);
    this.name = "StorageWriteConflictError";
    this.path = path;
  }
}

/** True for a conditional write that wrote nothing because the file had changed; read the type, never the message. */
export function isStorageWriteConflict(error: unknown): error is StorageWriteConflictError {
  if (error instanceof StorageWriteConflictError) return true;
  const candidate = error as { name?: unknown; code?: unknown } | null;
  return typeof candidate === "object" && candidate !== null &&
    candidate.name === "StorageWriteConflictError" && candidate.code === "write-conflict";
}

/**
 * The path, or one of its parent directories, does not exist. Permission,
 * I/O, quota, stale-handle and invalid-path failures use other errors, so only
 * this error may be read as "absent".
 */
export class StorageNotFoundError extends Error {
  readonly code = "not-found";
  readonly path: string;
  constructor(path: string, options?: { cause?: unknown; message?: string }) {
    super(options?.message ?? `File not found: ${path}`, options && "cause" in options ? { cause: options.cause } : undefined);
    this.name = "StorageNotFoundError";
    this.path = path;
  }
}

/** True only for a genuine missing path; every other storage failure must propagate. */
export function isStorageNotFound(error: unknown): error is StorageNotFoundError {
  if (error instanceof StorageNotFoundError) return true;
  const candidate = error as { name?: unknown; code?: unknown } | null;
  return typeof candidate === "object" && candidate !== null &&
    candidate.name === "StorageNotFoundError" && candidate.code === "not-found";
}

/**
 * A browser project is bound by one tab at a time. Raised when another tab
 * already has the project open; its message is shown to the user as is.
 */
export class ProjectOpenElsewhereError extends Error {
  readonly code = "project-open-elsewhere";
  constructor() {
    super("This project is open in another tab. Close it there and try again.");
    this.name = "ProjectOpenElsewhereError";
  }
}

/** True for a project another tab holds open; read the type, never the message. */
export function isProjectOpenElsewhere(error: unknown): error is ProjectOpenElsewhereError {
  return error instanceof ProjectOpenElsewhereError;
}

export interface StorageReadMetrics {
  operations: number;
  fullReads: number;
  rangeReads: number;
  requestedBytes: number;
  actualBytesRead: number;
}

export interface StorageReadOptions {
  /** Abort network transport and body consumption. Non-interruptible local I/O settles before its caller releases reservations. */
  signal?: AbortSignal;
}

/** Read-only view whose path lookup cache may live for one caller operation. */
export type ProjectStorageReader = Pick<ProjectStorage, "readText" | "readBinary" | "readBinaryRange" | "hasStrongSourceRevisions" | "speculativeRangeReads" | "getReadMetrics" | "exists" | "readdir" | "stat">;

/**
 * Binary-capable project filesystem. UI never calls Capacitor directly.
 * Reads, `readdir`, `stat` and `remove` of a missing path reject with
 * `StorageNotFoundError` (message `File not found: <path>`).
 * @see .agents/reference/architecture/vfs.md
 */
export interface ProjectStorage {
  /** Opt-in external folder (picker) or web OPFS project creation. */
  pickProjectFolder(): Promise<ProjectFolderHandle>;
  /** Default iPad / desktop Documents tier — no picker. */
  openDocumentsProject(name: string): Promise<ProjectFolderHandle>;
  /**
   * Rebind a previously known folder (Documents / OPFS / external bookmark)
   * without showing a picker. Picker is only for first bind / Reconnect.
   */
  openKnownFolder(handle: ProjectFolderHandle): Promise<ProjectFolderHandle>;
  /** Enumerate known projects on the default Documents / OPFS tier. */
  listProjects(): Promise<ProjectFolderHandle[]>;
  /**
   * The `project.json` text of a project `listProjects` enumerates, without
   * opening it: the bound folder stays, and a project another tab or window has
   * open can be read. Rejects as not found for a folder that holds none.
   */
  readStoredManifest?(handle: ProjectFolderHandle): Promise<string>;
  getCurrentFolder(): ProjectFolderHandle | null;
  /** Release the current folder handle (Close Project). */
  releaseFolder(): Promise<void>;
  /** True when an external bookmark can no longer be resolved. */
  needsReconnect?(): Promise<boolean>;
  /** Validate a picked candidate before replacing a stale external binding. */
  reconnectFolder?(validate?: (candidate: ProjectStorage) => Promise<void>): Promise<ProjectFolderHandle>;
  /**
   * Permanently remove a project in the app's own storage (OPFS, mobile
   * Documents, the desktop Projects Folder). A chosen (`external`) folder is
   * refused: Homepage only drops its recent.
   */
  deleteProject?(handle: ProjectFolderHandle): Promise<void>;

  /** Optional directory-lookup reuse for scans; not a transactional file snapshot. */
  withReadScope?<T>(operation: (storage: ProjectStorageReader) => Promise<T>): Promise<T>;

  readText(path: string, options?: StorageReadOptions): Promise<string>;
  /** UTF-8 `data`, as `writeBinary` writes bytes. */
  writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult>;
  readBinary(path: string, options?: StorageReadOptions): Promise<Uint8Array>;
  /** Read exactly length bytes; reject invalid bounds or a changed expected revision. Never fall back to a full read. */
  readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions): Promise<StorageRangeRead>;
  /**
   * True only when range revisions cannot alias different file contents (for
   * example immutable catalog hashes or owned in-memory write generations).
   * Filesystem timestamps alone do not establish this, regardless of precision.
   * Readers of mutable catalogs must refresh bounded metadata when omitted/false.
   */
  readonly hasStrongSourceRevisions?: boolean;
  /**
   * True when a few kilobytes more in one range read cost less than a second
   * read (local files, a native bridge), so a catalog read may ask for more
   * than the header it needs. Omitted where each read is costly per byte or
   * per stored part (an HTTP catalog fetches every part it overlaps).
   */
  readonly speculativeRangeReads?: boolean;
  /** Cumulative I/O at this adapter's boundary; counters do not measure retained memory. */
  getReadMetrics?(): StorageReadMetrics;
  /**
   * Replaces the file (creating parents) and returns the revision of what it wrote. With
   * `expectedRevision`, a file changed since that revision is left alone (`StorageWriteConflictError`).
   * Adapters compare as close to the replacement as their platform allows (see vfs.md).
   */
  writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult>;
  /** False only for a missing path; rejects on permission, I/O or invalid-path failures. */
  exists(path: string): Promise<boolean>;
  readdir(path: string): Promise<DirEntry[]>;
  /**
   * The staged write files (`.haptic-<uuid>.tmp`) directly in `path`, with
   * their stats: what `readdir` leaves out. A killed app or native transfer
   * can leave one; reclaiming them (blob folders) is its only use. Adapters
   * that never leave one, or cannot list them, omit it.
   */
  listStagedWrites?(path: string): Promise<DirEntry[]>;
  mkdir(path: string, recursive?: boolean): Promise<void>;
  /** Rejects with `StorageNotFoundError` when the path is already missing. */
  remove(path: string): Promise<void>;
  stat(path: string): Promise<FileStat>;
}

/**
 * Files a project storage holds in memory instead of writing them (assets
 * created in the editor and not yet saved). Every read of the storage that
 * owns them sees them; a write to a pending path stays pending.
 * @see .agents/reference/architecture/vfs.md#pending-writes
 */
export interface PendingWrites {
  /** Hold `bytes` for `path` in memory; replaces the path's pending bytes. */
  stage(path: string, bytes: Uint8Array): void;
  isPending(path: string): boolean;
  /** Every pending path, sorted. */
  pendingPaths(): string[];
  /** Drop pending paths (all when omitted, and the descendants of a folder path); nothing is written. */
  discard(paths?: readonly string[]): void;
}
