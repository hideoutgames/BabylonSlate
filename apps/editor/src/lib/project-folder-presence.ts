import { isStorageNotFound } from "@haptic/core";

/**
 * Whether an error says the project folder itself cannot be reached, rather than one file: not found (the folder was
 * deleted, moved or its drive unplugged) or no longer permitted (a revoked browser or iOS folder grant, `EACCES`,
 * `EPERM`, a stale bookmark). Other errors (a damaged file, a full disk) are the save's own failure.
 */
export function isFolderUnreachableError(error: unknown): boolean {
  if (isStorageNotFound(error)) return true;
  const record = error as { name?: unknown; code?: unknown } | null;
  if (!record || typeof record !== "object") return false;
  return record.name === "NotAllowedError" || record.name === "SecurityError" || record.name === "NotFoundError" ||
    record.code === "EACCES" || record.code === "EPERM" || record.code === "ENOENT" ||
    record.code === "ACCESS_REVOKED" || record.code === "STALE" || record.code === "NOT_FOUND";
}

/** What `ProjectFolderPresence` needs from the open project. */
export interface ProjectFolderPort {
  /** True while the folder holds the open project's project.json; false when it is gone or cannot be reached. */
  probe(): Promise<boolean>;
  /** The open project's folder name, or null when no project is open. */
  folderName(): string | null;
  /** Whether this storage can choose the folder's new location (a picker that rebinds the open project). */
  canChooseFolder(): boolean;
  /** Picks the folder's new location; rejects with why when it is not this project's folder or the pick was cancelled. */
  chooseFolder(): Promise<void>;
}

export type ProjectFolderPresenceState =
  | { missing: false }
  | {
    missing: true;
    /** The folder's name, as the banner says it. */
    folderName: string;
    canChooseFolder: boolean;
    /** A check or a pick running. */
    busy: boolean;
    /** Why the last **Choose Folder…** did not take, or that **Try Again** still found nothing. */
    problem: string | null;
  };

const REACHABLE: ProjectFolderPresenceState = { missing: false };

/** Said when **Try Again** finds the folder still gone. */
export const STILL_MISSING_MESSAGE = "The folder is still missing. Put it back where it was, or choose its new location.";

/**
 * The open project's folder: reachable, or missing (moved, deleted, its drive unplugged, its permission revoked).
 * Missing is entered once, from a failed save whose error says the folder cannot be reached and a check
 * that confirms it (`noteFailure`), or a check that finds it gone (`check`, run when the window regains focus); while missing,
 * Auto-Save waits and the editor shows one banner. **Try Again** checks again; **Choose Folder…** rebinds the
 * project to the folder's new location where storage can pick one. Coming back calls `onBack` once: the waiting
 * saves resume. Nothing is ever written anywhere else meanwhile.
 */
export class ProjectFolderPresence {
  private state: ProjectFolderPresenceState = REACHABLE;
  private readonly listeners = new Set<() => void>();
  /** Advanced by `reset`, so a check that began for an earlier project changes nothing. */
  private generation = 0;

  private readonly port: ProjectFolderPort;
  private readonly onBack: () => void;

  constructor(port: ProjectFolderPort, onBack: () => void) {
    this.port = port;
    this.onBack = onBack;
  }

  readonly getSnapshot = (): ProjectFolderPresenceState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  get missing(): boolean {
    return this.state.missing;
  }

  /**
   * A save or read failed with `error`: true when the folder itself is missing, false when the failure is the save's
   * own. An error that says something cannot be reached is confirmed with one check (a single missing file is not a
   * missing folder); while the folder is already missing nothing is checked or raised again.
   */
  async noteFailure(error: unknown): Promise<boolean> {
    if (!isFolderUnreachableError(error)) return false;
    if (this.state.missing) return true;
    return !(await this.check());
  }

  /** Checks the folder now: resolves true when it is reachable (and was brought back if it was missing). */
  async check(): Promise<boolean> {
    if (this.port.folderName() === null) return true;
    const generation = this.generation;
    let reachable: boolean;
    try {
      reachable = await this.port.probe();
    } catch (error) {
      // Only an unreachable folder counts; another failure says nothing about where the folder is.
      reachable = !isFolderUnreachableError(error);
    }
    if (generation !== this.generation) return reachable;
    if (reachable) this.becomeReachable();
    else this.becomeMissing();
    return reachable;
  }

  /** **Try Again**: checks again; still gone says so under the banner. */
  async tryAgain(): Promise<boolean> {
    if (!this.state.missing || this.state.busy) return !this.state.missing;
    // The shown text stays while it checks, so the bar is not announced again for a check that finds nothing new.
    this.update({ ...this.state, busy: true });
    const reachable = await this.check();
    if (!reachable && this.state.missing) this.update({ ...this.state, busy: false, problem: STILL_MISSING_MESSAGE });
    return reachable;
  }

  /** **Choose Folder…**: the folder's new location, checked to be this project's before the project uses it. */
  async chooseFolder(): Promise<boolean> {
    if (!this.state.missing || this.state.busy || !this.state.canChooseFolder) return false;
    const generation = this.generation;
    this.update({ ...this.state, busy: true });
    try {
      await this.port.chooseFolder();
    } catch (error) {
      if (generation === this.generation && this.state.missing) {
        this.update({ ...this.state, busy: false, problem: error instanceof Error ? error.message : String(error) });
      }
      return false;
    }
    if (generation !== this.generation) return false;
    return this.check();
  }

  /** The project closed or another opened: reachable, with nothing waiting. */
  reset(): void {
    this.generation += 1;
    this.update(REACHABLE);
  }

  private becomeMissing(): void {
    const folderName = this.port.folderName();
    if (folderName === null) return;
    if (this.state.missing) {
      if (this.state.busy) this.update({ ...this.state, busy: false });
      return;
    }
    this.update({ missing: true, folderName, canChooseFolder: this.port.canChooseFolder(), busy: false, problem: null });
  }

  private becomeReachable(): void {
    if (!this.state.missing) return;
    this.update(REACHABLE);
    this.onBack();
  }

  private update(next: ProjectFolderPresenceState): void {
    if (next === this.state) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * The recent projects list after the open project's folder was chosen at a new location (`from` → `to`): its entry
 * keeps its place, picture and dates and takes the new folder's id and tier, so the Homepage reopens it there; an
 * entry already listed for the new location is dropped, so it is listed once.
 */
export function moveRecentProject<T extends { id: string; tier: string }>(
  recents: readonly T[],
  from: { id: string },
  to: { id: string; tier: T["tier"] },
): T[] {
  if (from.id === to.id || !recents.some((recent) => recent.id === from.id)) return [...recents];
  return recents
    .filter((recent) => recent.id !== to.id)
    .map((recent) => (recent.id === from.id ? { ...recent, id: to.id, tier: to.tier } : recent));
}
