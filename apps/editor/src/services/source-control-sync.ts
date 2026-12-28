import { isStorageNotFound, PROJECT_FILE, type ProjectFolderHandle, type ProjectStorage, type SourceControlProjectSettings } from "@haptic/core";
import {
  isSyncError,
  throwIfCancelled,
  withLfsRule,
  type CommitAuthor,
  type CommitInfo,
  type FileChange,
  type FileLock,
  type LogOptions,
  type LogPage,
  type PullChoices,
  type PullResult,
  type SwitchResult,
  type SyncErrorCode,
  type SyncErrorKind,
  type SyncPort,
  type SyncStatus,
} from "@haptic/source-control";
import { editorQuiet, subscribeEditorQuiet } from "../lib/editor-quiet";
import { folderBoundStorage } from "../lib/folder-bound-storage";
import { TransferBytes } from "../lib/transfer-bytes";
import { CommitHistory } from "./source-control-history";
import { commitPaths, groupChanges, sameChangeRows, withCodeCompanion, withWorkingHeaders, type ChangeLookup, type ChangeRow } from "../lib/source-control-changes";
import { asksAdoption, branchSettingsRefusal, integratedBlocker, type IntegratedBlocker } from "../lib/source-control-mode";

/** One status after a burst of editor saves. Status is stat based and cheap; this only coalesces the burst. */
export const STATUS_DEBOUNCE_MS = 800;

/** Network transfer of the operation running now, for its progress display. */
export interface TransferMonitor {
  /** Bytes one request sent and received. */
  bytes(count: number): void;
}

export interface SyncPortRequest {
  /** Bound to the project folder: refuses every call once another folder is open. */
  storage: ProjectStorage;
  folderId: string;
  repositoryUrl: string;
  /**
   * The branch a new working copy starts on (Clone, Publish, a test-mode copy
   * opened for the first time). An existing copy stays on its own branch.
   */
  branch: string;
  testMode: boolean;
  transfer: TransferMonitor;
}

/**
 * Opens the Git client for a project folder: the Git core on iOS, Android and
 * desktop, `FakeSync` in test mode. The editor loads it (with isomorphic-git)
 * only for an Integrated project; tests pass their own.
 */
export interface SyncPortFactory {
  open(request: SyncPortRequest): Promise<SyncPort>;
  /** A new working copy with no commits, for Publish; `replace` replaces a `.git` an interrupted Publish left. */
  init(request: SyncPortRequest & { replace: boolean }): Promise<SyncPort>;
  /** Who commits: the repository host's account on this device. */
  author(repositoryUrl: string, testMode: boolean): Promise<CommitAuthor>;
  /**
   * Whether this device made Haptic the Git client of the working copy in the
   * folder `storage` is bound to (`haptic.integrated` in its `.git/config`).
   * Asked only on desktop (`asksAdoption`); it loads the Git core.
   */
  readAdoption(storage: ProjectStorage): Promise<boolean>;
  /** Records or clears it; nothing in `project.json` changes. */
  setAdoption(storage: ProjectStorage, adopted: boolean): Promise<void>;
}

/** Lock checks around a push, from the lock service. */
export interface SyncLocks {
  /**
   * Locks someone else holds on any of `paths` of `branch`, the branch the
   * push sends; empty where the host has no locking. Rejects when the check fails.
   */
  theirs(paths: readonly string[], branch: string): Promise<FileLock[]>;
  /** Releases this device's locks on `paths`, except documents with unsaved edits. Rejects naming the ones still held. */
  releaseOwn(paths: readonly string[]): Promise<void>;
}

export type SyncOperationKind = "fetch" | "commit" | "pull" | "push" | "publish" | "switch";

/** The running operation; its bytes are in `SourceControlSyncService.transfer`, which only transfer labels read. */
export interface SyncOperation {
  kind: SyncOperationKind;
}

export interface SyncProblem {
  /** What failed, as a title: `Could Not Push`. */
  title: string;
  message: string;
  kind: SyncErrorKind | null;
  code: SyncErrorCode | null;
  /** Push refused: the locks other people hold on what it would push. */
  holders: readonly FileLock[];
}

export interface SyncSnapshot {
  /** Integrated mode runs Haptic's Git client in this folder. */
  readonly active: boolean;
  /** The project's mode is Integrated but this folder cannot run it. */
  readonly blocked: IntegratedBlocker | null;
  /**
   * The working copy's checked-out branch (Git's HEAD), not the project's
   * default branch; `""` while the repository is not open (a detached HEAD
   * opens nothing), shown as `branchLabel` names it.
   */
  readonly branch: string;
  /** The branch's commit (HEAD), null before the first commit. */
  readonly head: string | null;
  /** The remote branch's commit as last fetched, null when it has none. */
  readonly remoteHead: string | null;
  /** Changed assets and files, as the Changes window lists them; a status that finds the same rows keeps this array. */
  readonly rows: readonly ChangeRow[];
  /** Committed symbolic links the working copy leaves out (never created or followed), sorted; one array until it changes. */
  readonly skippedLinks: readonly string[];
  readonly statusReady: boolean;
  /**
   * Counts finished status reads. A reader that acts on every one follows it
   * (the Diff checks its working files, which a save changes without changing
   * a row); the rows themselves change only when a row does.
   */
  readonly statusReads: number;
  readonly ahead: number;
  readonly behind: number;
  /** The newest commits to pull, newest first. */
  readonly incoming: readonly CommitInfo[];
  /** When the last fetch finished (ms), null before the first. */
  readonly lastFetchAt: number | null;
  readonly operation: SyncOperation | null;
  readonly problem: SyncProblem | null;
}

export interface SyncConfigureInput {
  settings: SourceControlProjectSettings;
  folder: ProjectFolderHandle | null;
  storage: ProjectStorage;
  /**
   * The project as the editor reads it, unsaved new assets included
   * (`ProjectService.assetReadStorage`): Remove Unused Files takes the asset
   * references that keep a blob from it, so a blob only an unsaved asset
   * names stays. Defaults to `storage`.
   */
  assetStorage?: ProjectStorage;
  platform: string;
  testMode: boolean;
  /** The registry's view of a changed `.hasset`, for names, icons and blob grouping. */
  lookup: ChangeLookup;
  locks: SyncLocks;
  /**
   * Runs `work` as the project's only writer (`ProjectService.withExclusiveWrites`),
   * handing it the project storage past the write barrier; the sync binds it
   * to the folder. Refused while another operation holds project writes.
   */
  exclusiveWrites: <T>(reason: string, work: (storage: ProjectStorage) => Promise<T>, signal: AbortSignal, options?: { queueWrites?: boolean }) => Promise<T>;
  /**
   * Resolves once the project's queued background writers are done
   * (`ProjectService.textureEncodesIdle`: no Texture encode waits or runs);
   * `signal` ends the wait. Publish waits for it before its commit.
   */
  backgroundWritesIdle: (signal: AbortSignal) => Promise<void>;
  /** Defaults to the lazily loaded Git client. */
  factory?: SyncPortFactory;
}

/** Blob files Remove Unused Files found or removed, and their size on disk. */
export interface UnusedFiles {
  readonly paths: readonly string[];
  readonly bytes: number;
  /** Nothing was judged: a blob folder is, sits under or holds a symbolic link, so its files may have two paths. */
  readonly linkedBlobFolders?: true;
}

/** Why saves and imports are refused while unused files are removed. */
const REMOVING_UNUSED_REASON = "Read-only while removing unused files";
/** Why saves and imports are refused while a commit reads the changes and records them. */
const COMMITTING_REASON = "Read-only while committing";
const PUBLISHING_REASON = "Read-only while publishing";
const PULLING_REASON = "Read-only while pulling";
const SWITCHING_REASON = "Read-only while switching branch";
const REVERTING_REASON = "Read-only while reverting";

const STORAGE_WRITES = new Set<PropertyKey>(["writeText", "writeBinary", "mkdir", "remove"]);

/** `storage`, whose writes go to `writer()` while it names one (the Git client's own writes while it holds the project's writes). */
/** Where Remove Unused Files reads asset references: the editor's view (unsaved assets included) bound to the folder, else `storage`. */
function assetReferences(input: SyncConfigureInput, storage: ProjectStorage): ProjectStorage {
  return input.assetStorage && input.folder ? folderBoundStorage(input.assetStorage, input.folder.id) : storage;
}

function writesThrough(storage: ProjectStorage, writer: () => ProjectStorage | null): ProjectStorage {
  return new Proxy(storage, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (!STORAGE_WRITES.has(key)) return value.bind(target);
      return (...args: unknown[]) => {
        const own = writer();
        return own ? Reflect.apply(Reflect.get(own, key, own) as (...values: unknown[]) => unknown, own, args) : Reflect.apply(value, target, args);
      };
    },
  });
}

const IDLE: SyncSnapshot = {
  active: false,
  blocked: null,
  branch: "",
  head: null,
  remoteHead: null,
  rows: [],
  skippedLinks: [],
  statusReady: false,
  statusReads: 0,
  ahead: 0,
  behind: 0,
  incoming: [],
  lastFetchAt: null,
  operation: null,
  problem: null,
};

/** What keeps a client open: the folder and repository (the branch is the working copy's own). */
function identityOf(folderId: string, repositoryUrl: string, testMode: boolean): string {
  return [folderId, repositoryUrl, testMode ? "t" : ""].join("\n");
}

/** `wait`, rejecting as a `cancelled` `SyncError` once `signal` aborts. */
async function waitCancellable(wait: Promise<void>, signal: AbortSignal): Promise<void> {
  try {
    await wait;
  } catch (error) {
    throwIfCancelled(signal);
    throw error;
  }
}

function loadFactory(): Promise<SyncPortFactory> {
  return import("./source-control-sync-port").then((module) => module.syncPortFactory);
}

/** A push refused before it started: someone else locks part of what it would send. */
class LockedByOthersError extends Error {
  readonly holders: readonly FileLock[];

  constructor(holders: readonly FileLock[]) {
    super(`Locked by someone else: ${holders.map((lock) => `${lock.path} (${lock.ownerName})`).join(", ")}.`);
    this.name = "LockedByOthersError";
    this.holders = holders;
  }
}

function problemFrom(title: string, error: unknown): SyncProblem {
  return {
    title,
    message: error instanceof Error ? error.message : String(error),
    kind: isSyncError(error) ? error.kind : null,
    code: isSyncError(error) ? error.code ?? null : null,
    holders: error instanceof LockedByOthersError ? error.holders : [],
  };
}

/** What an operation works with: everything belongs to the project it started in. */
interface Operation {
  port: SyncPort;
  input: SyncConfigureInput;
  /** The project folder's storage; refuses every call once another folder is open. */
  storage: ProjectStorage;
  /** Aborts when the project closes or changes mode. */
  signal: AbortSignal;
  /** Merges `patch` into the snapshot while the operation's project is still open; a late result changes nothing. */
  update: (patch: Partial<SyncSnapshot>) => void;
}

/**
 * The open project's Git sync in Integrated mode: one `SyncPort` per project
 * folder, opened lazily, and a stable snapshot for the Source Control tab,
 * the status bar and the phone's More Tools. Off and Manual load and request
 * nothing. Status is recomputed after editor saves (debounced) and on
 * foreground, the remote is fetched on open, foreground, Refresh and after a
 * push; nothing polls. Each operation belongs to the project it started in:
 * its port works on that folder only, its results reach the snapshot only
 * while the project is open, and a close cancels its transfer.
 */
export class SourceControlSyncService {
  private snapshot: SyncSnapshot = IDLE;
  private readonly listeners = new Set<() => void>();
  private port: SyncPort | null = null;
  /** The open folder's storage, bound to it. */
  private storage: ProjectStorage | null = null;
  private identity = "";
  /** Advances on every stop: operations of an earlier revision change nothing. */
  private revision = 0;
  private input: SyncConfigureInput | null = null;
  private factory: SyncPortFactory | null = null;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  /** The app is in the background. */
  private hidden = false;
  /** A status came due while away; it runs once the editor and the app are back. */
  private statusHeld = false;
  private wake: (() => void) | null = null;
  /**
   * The project's only writer while an operation of `revision` commits
   * (`asOnlyWriter`), bound to its folder: the Git client of that revision
   * writes `.git` through it, past the barrier that holds everyone else's writes.
   */
  private writer: { revision: number; storage: ProjectStorage } | null = null;
  /** Operations run one at a time, so the snapshot always follows the last one. */
  private queue: Promise<unknown> = Promise.resolve();
  /** The running operation's cancel. */
  private running: AbortController | null = null;
  /** Bytes the running operation has sent and received, apart from the snapshot: only transfer labels read it. */
  readonly transfer = new TransferBytes();
  /** The commit lists History and the Diff's version pickers share, read a page at a time. */
  readonly commitHistory: CommitHistory = new CommitHistory(this);

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): SyncSnapshot => this.snapshot;

  /** True while a debounced or held status waits; tests check that nothing is left scheduled. */
  get statusPending(): boolean {
    return this.statusTimer !== null || this.statusHeld;
  }

  /**
   * Off and Manual return before loading anything. Integrated opens the
   * folder's Git client once per folder and repository, then reads status
   * and fetches; a blocked folder (`integratedBlocker`, with a desktop
   * working copy's adoption read first) opens nothing. The checked-out
   * branch is the working copy's own, so the project's default branch
   * (`sourceControl.branch`, committed and shared) never reopens it.
   */
  async configure(input: SyncConfigureInput): Promise<void> {
    const { settings, folder } = input;
    if (settings.mode !== "integrated" || !folder) {
      if (this.identity !== "" || this.input || this.snapshot !== IDLE) this.stop();
      return;
    }
    const identity = identityOf(folder.id, settings.repositoryUrl, input.testMode);
    // The same folder and repository keep their client (and a Publish in progress).
    if (identity === this.identity) {
      this.input = input;
      return;
    }
    this.stop();
    const revision = this.revision;
    this.identity = identity;
    this.input = input;
    const storage = folderBoundStorage(input.storage, folder.id);
    const hasGit = input.testMode || (await storage.exists(".git/HEAD").catch(() => false));
    if (revision !== this.revision) return;
    const where = { platform: input.platform, testMode: input.testMode, tier: folder.tier, hasGit };
    let port: SyncPort;
    try {
      // Only a desktop working copy asks first. Its answer is in its Git config, so reading it loads the Git core, as opening it would.
      const adopted = asksAdoption(where) && (await (await this.factoryFor(input)).readAdoption(storage));
      if (revision !== this.revision) return;
      const blocked = integratedBlocker({ ...where, adopted });
      if (blocked) {
        this.set({ ...IDLE, blocked });
        return;
      }
      port = await (await this.factoryFor(input)).open(this.request(input, storage, revision));
    } catch (error) {
      if (revision !== this.revision) return;
      // Not opened: Refresh, foreground or the next configure tries again. No branch is
      // checked out here (a detached HEAD opens nothing), so none is shown, not the default.
      this.identity = "";
      this.set({ ...IDLE, active: true, problem: problemFrom("Could Not Open the Repository", error) });
      return;
    }
    if (revision !== this.revision) return;
    this.port = port;
    this.storage = storage;
    this.set({ ...IDLE, active: true, branch: port.branch });
    await this.refresh();
  }

  /**
   * Records whether this device lets Haptic run Git in the open folder's
   * working copy: the answer to the one-Git-app warning on desktop, kept in
   * the working copy's own Git config (`project.json` is untouched). No
   * operation of the folder's client runs while it is written. In Integrated
   * mode the folder then decides again: accepting opens the client, Stop
   * Using closes it and shows the blocker. Rejects when it cannot be written.
   */
  async setAdopted(input: SyncConfigureInput, adopted: boolean): Promise<void> {
    const { folder } = input;
    if (!folder) return;
    this.stop();
    await this.settled();
    try {
      await (await this.factoryFor(input)).setAdoption(folderBoundStorage(input.storage, folder.id), adopted);
    } finally {
      if (input.settings.mode === "integrated") {
        // A configure that ran meanwhile read the folder before the write; read it again.
        this.stop();
        await this.configure(input);
      }
    }
  }

  /**
   * Back to nothing: the project closed, or its mode is no longer Integrated.
   * The running operation's transfer is cancelled and nothing still running
   * reaches the snapshot; await `settled()` before releasing the folder.
   */
  stop(): void {
    this.revision += 1;
    this.running?.abort();
    this.running = null;
    this.clearTimer();
    this.dropHeldStatus();
    this.port = null;
    this.storage = null;
    this.identity = "";
    this.input = null;
    this.transfer.reset();
    this.set(IDLE);
  }

  /** Resolves once every operation started so far has ended (after `stop()`, soon: transfers are cancelled). */
  settled(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  dispose(): void {
    this.stop();
  }

  /**
   * An editor save changed files: one status once the burst settles. While a
   * game covers the editor (`editorQuiet`) or the app is hidden, the status
   * waits and runs once on return.
   */
  noteSaved(): void {
    if (!this.port) return;
    if (this.away()) {
      this.holdStatus();
      return;
    }
    this.clearTimer();
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      if (this.away()) this.holdStatus();
      else void this.refreshStatus();
    }, STATUS_DEBOUNCE_MS);
  }

  /** The app went to the background or came back (the editor-quiet flag is read directly). */
  setHidden(hidden: boolean): void {
    // In the background the system may reclaim the app: the Git client's caches go at once (not queued behind
    // a running transfer), and the next status reads them again.
    if (hidden && !this.hidden) this.port?.releaseCaches();
    this.hidden = hidden;
    this.resumeStatus();
  }

  /** Status from file stats; unchanged files are never read. */
  async refreshStatus(): Promise<void> {
    this.clearTimer();
    this.dropHeldStatus();
    await this.run(null, "Could Not Read Changes", async ({ port, input, update }) => {
      const status = await port.status();
      update({ branch: status.branch, head: status.head, rows: groupChanges(status.changes, input.lookup).rows, skippedLinks: this.linksOf(status), statusReady: true, statusReads: this.snapshot.statusReads + 1 });
    });
  }

  /** Refresh, foreground and opening the project: status, then what the remote has. A client that could not open opens again. */
  async refresh(): Promise<void> {
    if (!this.port && this.identity === "" && this.input?.settings.mode === "integrated") {
      await this.configure(this.input);
      return;
    }
    await this.refreshStatus();
    await this.fetch();
  }

  /** Counts the commits on each side and lists the incoming ones. */
  fetch(): Promise<void> {
    return this.fetchFor(this.revision);
  }

  /**
   * Commits the chosen rows (each asset with its blobs) with `message`, then
   * pushes when asked. Returns whether the commit was made.
   */
  async commit({ rowIds, message, push }: { rowIds: ReadonlySet<string>; message: string; push: boolean }): Promise<boolean> {
    const revision = this.revision;
    let committed = false;
    await this.run("commit", "Could Not Commit", async ({ port, input, storage, signal }) => {
      const author = await this.author(input);
      // As the project's only writer: an asset and the blobs its header names are read and committed as one version.
      await this.asOnlyWriter(input, revision, COMMITTING_REASON, signal, async () => {
        const status = await port.status();
        const lookup = await withWorkingHeaders(input.lookup, status.changes, rowIds, (path) => storage.readBinary(path));
        const paths = commitPaths(groupChanges(status.changes, lookup), rowIds, lookup);
        if (paths.length === 0) throw new Error("Choose the assets to commit.");
        await port.commit({ paths, message, author });
      });
      committed = true;
    }, revision);
    if (!committed) return false;
    await this.readLocal(revision);
    // Only while the project that committed is open: never another project's push.
    if (push) await this.pushFor(revision);
    return true;
  }

  /**
   * Pulls (fetch first). Without a choice for every asset changed on both
   * sides nothing changes and the conflicts come back. The caller saves or
   * discards unsaved documents first, runs it in the project write queue and
   * reloads `changedPaths` afterwards. The counts come from what the pull
   * fetched; nothing asks the remote again.
   */
  async pull(choices?: PullChoices): Promise<PullResult | null> {
    const revision = this.revision;
    let result: PullResult | null = null;
    await this.run("pull", "Could Not Pull", async ({ port, input, signal, update }) => {
      const author = await this.author(input);
      await this.asOnlyWriter(input, revision, PULLING_REASON, signal, async () => {
        result = await port.pull({ author, signal, ...(choices ? { choices } : {}) });
      });
      update({ lastFetchAt: Date.now() });
    }, revision);
    if (result) await this.readLocal(revision);
    return result;
  }

  /**
   * Checks the locks on what the push sends and refuses paths someone else
   * holds; then uploads the LFS objects and moves the remote branch. Each step
   * after a push that went through has its own problem title, so none of them
   * reports the push as failed: the counts and changes from local refs, then,
   * with Release Locks After Push, this device's locks on pushed assets that
   * have no further change, then a fetch.
   */
  push(): Promise<void> {
    return this.pushFor(this.revision);
  }

  /** The push of the project open at `revision`; nothing runs once another is open. */
  private async pushFor(revision: number): Promise<void> {
    let pushed: string[] | null = null;
    await this.run("push", "Could Not Push", async ({ port, input, signal }) => {
      // A Code asset is locked by its `.code.hasset`, also when only its `.ts` goes out.
      const outgoing = [...new Set((await port.outgoing({ signal })).flatMap(withCodeCompanion))];
      // The port's branch, not the snapshot's: a switch or new branch moves it before the snapshot reads it again.
      const holders = await input.locks.theirs(outgoing, port.branch);
      if (holders.length > 0) throw new LockedByOthersError(holders);
      await port.push({ signal });
      pushed = outgoing;
    }, revision);
    if (!pushed) {
      // Measuring what it sends brought the remote branches up to date, so the counts follow even when it was refused.
      await this.readLocal(revision);
      return;
    }
    const outgoing: readonly string[] = pushed;
    const rows = await this.readLocal(revision);
    // Without the changes it cannot tell which pushed assets changed again, so it releases nothing.
    if (rows) {
      await this.run(null, "Could Not Release Locks", async ({ input }) => {
        if (!input.settings.releaseLocksAfterPush) return;
        const changed = new Set(rows.flatMap((row) => row.paths).flatMap(withCodeCompanion));
        await input.locks.releaseOwn(outgoing.filter((path) => !changed.has(path)));
      }, revision);
    }
    await this.fetchFor(revision);
  }

  private async fetchFor(revision: number): Promise<void> {
    await this.run("fetch", "Could Not Check for Changes", async ({ port, signal, update }) => {
      const remote = await port.fetch({ signal });
      update({ head: remote.local, remoteHead: remote.remote, ahead: remote.ahead, behind: remote.behind, incoming: remote.incoming, lastFetchAt: Date.now() });
    }, revision);
  }

  /**
   * A file as `commit` holds it (null when it has none), for a diff's base.
   * Not queued: the Git client runs one operation at a time on its own, and a
   * read changes nothing. Rejects once the project is closed.
   */
  async readFileAt(path: string, commit: string): Promise<Uint8Array | null> {
    return this.openPort().readFile(path, commit);
  }

  /** A `.blobs` object a version references: the working copy's file, else downloaded; never written. */
  async readLfsObject(path: string, size: number, signal?: AbortSignal): Promise<Uint8Array> {
    return this.openPort().readLfsObject(path, size, signal ? { signal } : {});
  }

  /**
   * A page of the branch's commits (of `path` only, when given, with a Code asset's source), newest
   * first, for History. A plain read is not queued, as `readFileAt`.
   * `deepen` (Load Older History) downloads older history when this shallow
   * copy's ends, which writes `.git` and moves the remote-tracking branch: it
   * runs in the queue (a close waits for it and cancels its download), and
   * the counts are read again from local refs after it. Rejects with what
   * failed, or when the project closed.
   */
  async history({ path, ...rest }: Omit<LogOptions, "paths"> & { path?: string }): Promise<LogPage> {
    const options: LogOptions = path ? { ...rest, paths: withCodeCompanion(path) } : rest;
    if (!options.deepen) return this.openPort().log(options);
    const revision = this.revision;
    let page: LogPage | null = null;
    const ran = await this.run(null, "Could Not Load Older History", async ({ port, signal }) => {
      page = await port.log({ ...options, signal });
    }, revision, { rethrow: true });
    if (!ran || !page) throw new Error("The project closed while loading older history.");
    await this.readLocal(revision);
    return page;
  }

  /** The files a commit changed against its parent; null when this shallow copy lacks the parent. */
  async commitChanges(commit: string): Promise<FileChange[] | null> {
    return this.openPort().commitChanges(commit);
  }

  /** This working copy's branches. Reads no network. */
  async localBranches(): Promise<string[]> {
    return this.openPort().localBranches();
  }

  /** The remote's branches, from its Git ref advertisement (one request). */
  async remoteBranches(signal?: AbortSignal): Promise<string[]> {
    return this.openPort().remoteBranches(signal ? { signal } : {});
  }

  /**
   * Starts `name` at HEAD and checks it out (no file changes); the next push
   * creates it on the remote. Rejects with why it was refused.
   */
  async createBranch(name: string): Promise<void> {
    const revision = this.revision;
    const ran = await this.run(null, "Could Not Create the Branch", async ({ port }) => {
      await port.createBranch(name);
    }, revision, { rethrow: true });
    if (!ran) throw new Error("The project closed before the branch was created.");
    await this.readLocal(revision);
  }

  /**
   * Checks out `name` (fetched first when only the remote has it). Files that
   * differ between the branches are rewritten; uncommitted changes to other
   * files stay. Rejects (`uncommitted-changes`, with the paths) when a file it
   * would replace has uncommitted changes, and, before anything is checked
   * out, when the branch's `project.json` does not keep Integrated mode with
   * this repository (`branchSettingsRefusal`); nothing changes then. The caller
   * saves or discards unsaved documents first, holds them read-only, runs it
   * in the project write queue and reloads `changedPaths`. The counts come
   * from local refs at once; a fetch follows.
   */
  async switchBranch(name: string): Promise<SwitchResult> {
    const revision = this.revision;
    let result: SwitchResult | null = null;
    await this.run("switch", "Could Not Switch Branch", async ({ port, input, signal }) => {
      // The reload installs the branch's own project.json: one that leaves Integrated mode (or this
      // repository) would stop the Git client here, with no way back on iOS and Android.
      const commit = await port.branchCommit(name, { signal });
      const refusal = commit ? branchSettingsRefusal(name, await port.readFile(PROJECT_FILE, commit), input.settings.repositoryUrl) : null;
      if (refusal) throw new Error(refusal);
      await this.asOnlyWriter(input, revision, SWITCHING_REASON, signal, async () => {
        result = await port.switchBranch(name, { signal });
      });
    }, revision, { rethrow: true });
    if (!result) throw new Error("The project closed while switching branch.");
    await this.readLocal(revision);
    // The branch's remote may have moved since this copy last fetched it; the reload does not wait for that.
    void this.fetchFor(revision);
    return result;
  }

  /**
   * Writes the asset at `path` as `commit` holds it into the working copy,
   * with the blobs it references (downloaded first when the copy lacks them;
   * blobs are written before the asset), or removes it when `commit` has none.
   * Queued with the other operations, so it never meets a pull. The caller
   * holds the documents read-only and reloads the returned paths
   * (`applyPulledChanges`). Rejects with what failed; nothing is written then
   * unless the blobs were. `project.json` is written only from a version the
   * project can reopen in Integrated mode with this repository
   * (`revertSettingsRefusal`), never removed.
   */
  async revert(path: string, commit: string | null): Promise<string[]> {
    const revision = this.revision;
    let written: string[] = [];
    const ran = await this.run(null, "Could Not Revert", async ({ port, input, signal }) => {
      if (path === PROJECT_FILE) {
        const { revertSettingsRefusal } = await import("../lib/project-settings-revert");
        const refusal = revertSettingsRefusal(commit ? commit.slice(0, 7) : "That version", commit ? await port.readFile(PROJECT_FILE, commit) : null, input.settings.repositoryUrl);
        if (refusal) throw new Error(refusal);
      }
      const { restoreVersion } = await import("./source-control-restore");
      await this.asOnlyWriter(input, revision, REVERTING_REASON, signal, async (storage) => {
        written = await restoreVersion({ port, storage, path, commit, signal });
      });
    }, revision, { rethrow: true });
    if (!ran) throw new Error("The project closed while reverting.");
    await this.refreshStatus();
    return written;
  }

  /**
   * The working copy's `.blobs` files nothing needs, for **Remove Unused
   * Files**: untracked, held by no unpushed commit of any local branch and
   * named by no committed asset whose commit lacks them
   * (`SyncPort.removableLfsObjects` with `committedBlobNames`; an unpushed
   * commit's objects exist only here, and so does a blob another Git app
   * committed an asset without), in a content root's own blob folder and referenced by no asset
   * header on disk in that root, with their size. An open document needs no
   * other: a save writes its document blob from memory and carries every
   * other blob from the header on disk. Queued; reads listings, the headers
   * of the roots concerned and stats, never a blob, and fetches nothing.
   * Rejects with what failed.
   */
  async findUnusedFiles(): Promise<UnusedFiles> {
    const revision = this.revision;
    let found: UnusedFiles | null = null;
    const ran = await this.run(null, "Could Not Find Unused Files", async ({ port, input, storage, signal }) => {
      const { committedBlobNames, unusedLfsObjects } = await import("./source-control-unused-files");
      found = await unusedLfsObjects(assetReferences(input, storage), await port.removableLfsObjects({ signal, references: committedBlobNames }), signal);
    }, revision, { rethrow: true });
    if (!ran || !found) throw new Error("The project closed while finding unused files.");
    return found;
  }

  /**
   * Removes those of `paths` (what `findUnusedFiles` found, confirmed) that
   * nothing needs still: the repository's answer is read again (only this
   * queue's own operations change it), then, as the project's only writer,
   * the asset headers, so an asset written since the confirmation keeps its
   * blob. Never a tracked file. Queued; a close cancels it. `signal` (the
   * user's **Cancel**) ends it, as a `cancelled` `SyncError` and no problem,
   * until the first file goes: while it waits for its turn and for the
   * project's other writers (a Texture encode may take minutes), and while it
   * reads; `onRemoving` says when files start to go, after which only a close
   * stops it. The status is read again after. Resolves to what it removed;
   * rejects with what failed.
   */
  async removeUnusedFiles(paths: readonly string[], options: { signal?: AbortSignal; onRemoving?: () => void } = {}): Promise<UnusedFiles> {
    throwIfCancelled(options.signal);
    const revision = this.revision;
    let removed: UnusedFiles | null = null;
    const ran = await this.run(null, "Could Not Remove Unused Files", async ({ port, input, storage, signal }) => {
      const waiting = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
      throwIfCancelled(waiting);
      const { committedBlobNames, removeUnusedLfsObjects } = await import("./source-control-unused-files");
      const confirmed = new Set(paths);
      const candidates = (await port.removableLfsObjects({ signal: waiting, references: committedBlobNames })).filter((path) => confirmed.has(path));
      const folder = input.folder!.id;
      let started = false;
      const onRemoving = () => {
        started = true;
        options.onRemoving?.();
      };
      try {
        removed = await input.exclusiveWrites(
          REMOVING_UNUSED_REASON,
          (writer) => removeUnusedLfsObjects(assetReferences(input, storage), folderBoundStorage(writer, folder), candidates, { reading: waiting, removing: signal, onRemoving }),
          waiting,
        );
      } catch (error) {
        // The wait for other writers ends with the signal's own reason.
        if (!started) throwIfCancelled(waiting);
        throw error;
      }
    }, revision, { rethrow: true });
    if (!ran || !removed) throw new Error("The project closed while removing unused files.");
    await this.refreshStatus();
    return removed;
  }

  /**
   * The working copy's `paths` as their stats give them (size and time, or
   * absence; never their bytes), with the newest time; null when storage
   * keeps no times, so an unchanged file cannot be told apart.
   */
  async workingStamp(paths: readonly string[]): Promise<{ key: string; newest: number } | null> {
    const storage = this.storage;
    if (!storage) throw new Error("The project's repository is not open.");
    const parts: string[] = [];
    let newest = 0;
    for (const path of paths) {
      try {
        const stat = await storage.stat(path);
        if (stat.mtime === null) return null;
        newest = Math.max(newest, stat.mtime);
        parts.push(`${path}\t${stat.size}\t${stat.mtime}`);
      } catch (error) {
        if (!isStorageNotFound(error)) throw error;
        parts.push(`${path}\t-`);
      }
    }
    return { key: parts.join("\n"), newest };
  }

  /** The repository the open project's settings name; empty while none is configured. */
  get repositoryUrl(): string {
    return this.input?.settings.repositoryUrl ?? "";
  }

  /** The working copy's file (null when it has none), from the project folder only. */
  async readWorking(path: string): Promise<Uint8Array | null> {
    const storage = this.storage;
    if (!storage) throw new Error("The project's repository is not open.");
    try {
      return await storage.readBinary(path);
    } catch (error) {
      if (isStorageNotFound(error)) return null;
      throw error;
    }
  }

  /** The open client; the readers above are async, so this throw reaches their callers as a rejection. */
  private openPort(): SyncPort {
    if (!this.port) throw new Error("The project's repository is not open.");
    return this.port;
  }

  /**
   * Adds the `.blobs` rule to `.gitattributes` and commits only that file, so
   * asset blobs can be committed in a repository Haptic did not publish.
   */
  async addLfsRule(): Promise<void> {
    const revision = this.revision;
    let committed = false;
    await this.run("commit", "Could Not Add the Git LFS Rule", async ({ port, input, storage }) => {
      const exists = await storage.exists(".gitattributes");
      const text = exists ? await storage.readText(".gitattributes") : "";
      await storage.writeText(".gitattributes", withLfsRule(text));
      await port.commit({ paths: [".gitattributes"], message: "Store asset blobs with Git LFS", author: await this.author(input) });
      committed = true;
    }, revision);
    if (committed) await this.readLocal(revision);
  }

  /**
   * Publish: makes the open folder a new working copy of `repositoryUrl` and
   * holds it, so the Integrated mode that `beforeCommit` then saves finds it
   * open; commits every file and pushes. The caller has created the empty
   * repository and written `.gitattributes` and `.gitignore`. `replace`
   * replaces a `.git` an interrupted Publish left (the mode rules decide).
   * A commit or push that fails rejects, leaving its problem in the snapshot
   * and the counts read from local refs, so Push offers an unpushed commit.
   */
  async publish(request: {
    input: SyncConfigureInput;
    repositoryUrl: string;
    branch: string;
    replace: boolean;
    beforeCommit: () => Promise<void>;
  }): Promise<void> {
    const { input, repositoryUrl, branch } = request;
    if (!input.folder) throw new Error("Open the project first.");
    this.stop();
    const revision = this.revision;
    const live = { ...input, settings: { ...input.settings, mode: "integrated" as const, repositoryUrl, branch } };
    this.input = live;
    this.identity = identityOf(input.folder.id, repositoryUrl, input.testMode);
    const storage = folderBoundStorage(input.storage, input.folder.id);
    let port: SyncPort;
    try {
      const factory = await this.factoryFor(input);
      // In the queue, so a close waits for the new `.git` to be written.
      port = await this.enqueue(() => factory.init({ ...this.request(live, storage, revision), replace: request.replace }));
    } catch (error) {
      if (revision === this.revision) this.stop();
      throw error;
    }
    if (revision !== this.revision) throw new Error("The project closed while publishing.");
    this.port = port;
    this.storage = storage;
    this.set({ ...IDLE, active: true, branch });
    await request.beforeCommit();
    let published: boolean;
    try {
      published = await this.run("publish", "Could Not Publish", async ({ port: open, input: current, signal }) => {
        const author = await this.author(current);
        // The project as it settles: encodes still queued or running (a new project's imports) land first, so
        // the first commit holds them rather than leaving them as changes.
        await waitCancellable(current.backgroundWritesIdle(signal), signal);
        await this.asOnlyWriter(current, revision, PUBLISHING_REASON, signal, async () => {
          const status = await open.status();
          if (status.changes.length === 0) throw new Error("There is nothing to publish.");
          await open.commit({ paths: status.changes.map((change) => change.path), message: "Publish project", author });
        });
        await open.push({ signal });
      }, revision, { rethrow: true });
    } catch (error) {
      // As after a refused push: a commit that did not reach the remote counts as ahead.
      await this.readLocal(revision);
      throw error;
    }
    if (!published) throw new Error("The project closed while publishing.");
    await this.readLocal(revision);
    await this.fetchFor(revision);
  }

  /**
   * Runs `work` (a status read and the commit that follows it, or a pull,
   * a branch switch or a revert, which rewrite files) as the
   * project's only writer (`exclusiveWrites`): writes admitted before it
   * (saves, imports, a Texture encode and its commit) finish first, later
   * ones wait until it returns and then run (`queueWrites`; a Save All shows
   * its spinner meanwhile, a Texture encode starting then is held,
   * `ProjectTextureEncoding`), and the Git client writes past that barrier
   * meanwhile, as `work` does through the storage it is given. So nothing
   * lands between the status and the commit, and no encode that read a file
   * before a pull replaced it writes the old one back. Cancelled while it
   * waits, it rejects as a `cancelled` `SyncError`.
   */
  private async asOnlyWriter(input: SyncConfigureInput, revision: number, reason: string, signal: AbortSignal, work: (storage: ProjectStorage) => Promise<void>): Promise<void> {
    const folder = input.folder!.id;
    let entered = false;
    try {
      await input.exclusiveWrites(reason, async (writer) => {
        entered = true;
        const storage = folderBoundStorage(writer, folder);
        this.writer = { revision, storage };
        try {
          await work(storage);
        } finally {
          this.writer = null;
        }
      }, signal, { queueWrites: true });
    } catch (error) {
      // The wait for other writers ends with the signal's own reason.
      if (!entered) throwIfCancelled(signal);
      throw error;
    }
  }

  private request(input: SyncConfigureInput, storage: ProjectStorage, revision: number): SyncPortRequest {
    return {
      storage: writesThrough(storage, () => (this.writer?.revision === revision ? this.writer.storage : null)),
      folderId: input.folder!.id,
      repositoryUrl: input.settings.repositoryUrl,
      branch: input.settings.branch,
      testMode: input.testMode,
      transfer: {
        bytes: (count) => {
          if (revision === this.revision && this.snapshot.operation) this.transfer.add(count);
        },
      },
    };
  }

  /** The Git client module (loaded on first use), or the one the input names. */
  private async factoryFor(input: SyncConfigureInput): Promise<SyncPortFactory> {
    this.factory = input.factory ?? await loadFactory();
    return this.factory;
  }

  private author(input: SyncConfigureInput): Promise<CommitAuthor> {
    return this.factory!.author(input.settings.repositoryUrl, input.testMode);
  }

  /**
   * The changes and the counts from local refs, after a commit, pull or push
   * (no network): its own step, so a failure here never reports the
   * operation before it as failed. Resolves to the rows, or null when it failed.
   */
  private async readLocal(revision: number): Promise<readonly ChangeRow[] | null> {
    let rows: readonly ChangeRow[] | null = null;
    await this.run(null, "Could Not Read Changes", async ({ port, input, update }) => {
      const status = await port.status();
      const remote = await port.remoteState();
      rows = groupChanges(status.changes, input.lookup).rows;
      update({ branch: status.branch, head: status.head, remoteHead: remote.remote, rows, skippedLinks: this.linksOf(status), statusReady: true, statusReads: this.snapshot.statusReads + 1, ahead: remote.ahead, behind: remote.behind, incoming: remote.incoming });
    }, revision);
    return rows;
  }

  /** The status's skipped links, keeping the snapshot's array while they are the same. */
  private linksOf(status: SyncStatus): readonly string[] {
    const links = status.skippedLinks ?? [];
    const current = this.snapshot.skippedLinks;
    return links.length === current.length && links.every((path, index) => path === current[index]) ? current : links;
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * Runs `work` after the operations before it, if `revision` is still the
   * open project's. Its failure becomes the snapshot's problem under `title`;
   * its success clears a problem with that title. Resolves to whether it ran
   * and succeeded (`rethrow` rejects with the failure instead).
   */
  private run(
    kind: SyncOperationKind | null,
    title: string,
    work: (operation: Operation) => Promise<void>,
    revision = this.revision,
    options: { rethrow?: boolean } = {},
  ): Promise<boolean> {
    return this.enqueue(async () => {
      const { port, input, storage } = this;
      if (!port || !input || !storage || revision !== this.revision) return false;
      const controller = new AbortController();
      this.running = controller;
      const update = (patch: Partial<SyncSnapshot>) => {
        if (revision === this.revision) this.set({ ...this.snapshot, ...patch });
      };
      // Starting a commit, pull, push or publish replaces the last problem; a fetch keeps it.
      if (kind) {
        this.transfer.reset();
        update({ operation: { kind }, ...(kind === "fetch" ? {} : { problem: null }) });
      }
      try {
        await work({ port, input, storage, signal: controller.signal, update });
        if (this.snapshot.problem?.title === title) update({ problem: null });
        return true;
      } catch (error) {
        // Cancelled: the user's Cancel, or a close (whose revision no longer updates the snapshot).
        if (!(isSyncError(error) && error.kind === "cancelled")) update({ problem: problemFrom(title, error) });
        if (options.rethrow && revision === this.revision) throw error;
        return false;
      } finally {
        if (this.running === controller) this.running = null;
        if (kind) update({ operation: null });
      }
    });
  }

  private clearTimer(): void {
    if (this.statusTimer !== null) clearTimeout(this.statusTimer);
    this.statusTimer = null;
  }

  private away(): boolean {
    return this.hidden || editorQuiet();
  }

  /** A status came due while away: no timer runs; it waits for the editor and the app to be back. */
  private holdStatus(): void {
    this.clearTimer();
    this.statusHeld = true;
    this.wake ??= subscribeEditorQuiet(() => this.resumeStatus());
  }

  private resumeStatus(): void {
    if (!this.statusHeld || this.away()) return;
    this.dropHeldStatus();
    this.noteSaved();
  }

  private dropHeldStatus(): void {
    this.statusHeld = false;
    this.wake?.();
    this.wake = null;
  }

  private set(next: SyncSnapshot): void {
    if (next === this.snapshot) return;
    // Rows read again but unchanged keep their array, so readers of the rows alone (the Content Browser) re-render nothing.
    if (next.rows !== this.snapshot.rows && sameChangeRows(next.rows, this.snapshot.rows)) next = { ...next, rows: this.snapshot.rows };
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
