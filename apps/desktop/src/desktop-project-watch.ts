import { accessSync, constants, watch as watchFolder, type FSWatcher } from "node:fs";
import { basename } from "node:path";

/** Changes are reported once this long after the last one, so an IDE's save (several events) is one rescan. */
export const PROJECT_WATCH_DEBOUNCE_MS = 300;
/** A change to a file this window wrote less than this long ago is the window's own write, not an outside one. */
export const OWN_WRITE_WINDOW_MS = 2000;

/**
 * Whether a change to `path` (relative to the project folder, `/`-separated) can matter to the
 * editor's external-change rescan: an asset file, a Code source, a model file that a Model may
 * follow or `project.json`. Git's folder, blob folders, staged writes and everything else are left alone.
 */
export function isWatchedProjectPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  const name = parts.at(-1) ?? "";
  if (parts.some((part) => part === ".git" || part === ".blobs" || part === "node_modules")) return false;
  if (name.startsWith(".haptic-")) return false;
  return normalized === "project.json" || name.endsWith(".hasset") || /\.glb$/i.test(name) || (name.endsWith(".ts") && !name.endsWith(".d.ts"));
}

/**
 * Whether an event naming `path` says that the watched folder itself went (moved, deleted, no longer readable).
 * macOS names the folder by its own base name and Linux by an empty path. Something inside the folder may share
 * its name, so the event counts only while the folder cannot be read.
 */
function isRootGone(root: string, path: string): boolean {
  if (path !== "" && path !== basename(root)) return false;
  try {
    accessSync(root, constants.R_OK);
    return false;
  } catch {
    return true;
  }
}

interface Watched {
  root: string;
  watcher: FSWatcher;
  timer: ReturnType<typeof setTimeout> | null;
  ownWrites: Map<string, number>;
  notify: () => void;
}

export interface DesktopProjectWatchOptions {
  watch?: (root: string, listener: (filename: string | null) => void) => FSWatcher;
  now?: () => number;
  debounceMs?: number;
}

/**
 * Watches each editor window's open project folder (recursively, Node's own `fs.watch`: no extra
 * dependency) and tells the window, debounced, when a file the editor cares about changed outside
 * it, so an edit saved in an IDE is picked up while the editor is visible, and when the folder itself
 * went, so the editor says it is missing. The window's own writes (`noteOwnWrite`) are not reported.
 * The system reports nothing when a folder above the watched one moves, or on Windows when the watched
 * folder moves: the next save or window focus finds those.
 */
export class DesktopProjectWatcher {
  private readonly watched = new Map<number, Watched>();
  private readonly watch: NonNullable<DesktopProjectWatchOptions["watch"]>;
  private readonly now: () => number;
  private readonly debounceMs: number;

  constructor(options: DesktopProjectWatchOptions = {}) {
    this.watch = options.watch ?? ((root, listener) => watchFolder(root, { recursive: true }, (_event, filename) => listener(filename)));
    this.now = options.now ?? Date.now;
    this.debounceMs = options.debounceMs ?? PROJECT_WATCH_DEBOUNCE_MS;
  }

  /** Starts watching `root` for `owner`, replacing a watch of another folder. A folder that cannot be watched is not. */
  start(owner: number, root: string, notify: () => void): void {
    const current = this.watched.get(owner);
    if (current?.root === root) {
      current.notify = notify;
      return;
    }
    this.release(owner);
    let entry: Watched | undefined;
    try {
      const watcher = this.watch(root, (filename) => { if (entry) this.changed(entry, filename); });
      entry = { root, watcher, timer: null, ownWrites: new Map(), notify };
      watcher.on("error", () => { if (entry) this.failed(owner, entry); });
    } catch {
      return;
    }
    this.watched.set(owner, entry);
  }

  /** The window wrote or removed `path`: changes to it in the next moments are its own. */
  noteOwnWrite(owner: number, path: string): void {
    this.watched.get(owner)?.ownWrites.set(path.replace(/\\/g, "/"), this.now());
  }

  release(owner: number): void {
    const entry = this.watched.get(owner);
    if (!entry) return;
    this.watched.delete(owner);
    if (entry.timer) clearTimeout(entry.timer);
    entry.watcher.close();
  }

  /**
   * A watch that fails later (Windows, when the folder is deleted) stops, and says so once, in place of any change
   * still waiting to be reported. After that the focus and visibility rescans remain.
   */
  private failed(owner: number, entry: Watched): void {
    if (this.watched.get(owner) !== entry) return;
    this.release(owner);
    entry.notify();
  }

  private changed(entry: Watched, filename: string | null): void {
    // Some platforms omit the name; such a change might be anything.
    if (filename !== null) {
      const path = filename.replace(/\\/g, "/");
      if (!isWatchedProjectPath(path) && !isRootGone(entry.root, path)) return;
      const own = entry.ownWrites.get(path);
      if (own !== undefined && this.now() - own < OWN_WRITE_WINDOW_MS) return;
    }
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = null;
      entry.notify();
    }, this.debounceMs);
  }
}
