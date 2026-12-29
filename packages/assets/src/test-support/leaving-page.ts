import type { ProjectStorage } from "@haptic/core";

/**
 * A page that goes after `last` changes to the storages it uses (none after that ever ends), or that loses its access
 * to the project then (`refuses`), while its derived storage still takes changes.
 */
export class LeavingPage {
  changes = 0;
  /** Off, it neither counts changes nor goes: for what comes before the operation under test. */
  counts = true;
  /** Ends once it has gone. */
  readonly gone: Promise<false>;
  private leave!: (gone: false) => void;
  /** After how many changes it goes. */
  last: number;
  private readonly refuses: boolean;
  constructor(last = Infinity, refuses = false) {
    this.last = last;
    this.refuses = refuses;
    this.gone = new Promise((resolve) => { this.leave = resolve; });
  }
  uses(storage: ProjectStorage, derived = false): ProjectStorage {
    const change = async (run: () => Promise<unknown>) => {
      if (!this.counts) return run();
      if (this.changes >= this.last && !(this.refuses && derived)) {
        if (this.refuses) throw new Error("Access to the folder was lost.");
        this.leave(false);
        return new Promise(() => {});
      }
      this.changes++;
      return run();
    };
    /** As a disk does: file by file, so it can stop anywhere in a folder. */
    const remove = async (path: string): Promise<unknown> => {
      if ((await storage.stat(path)).isDir) for (const { name } of await storage.readdir(path)) await remove(`${path}/${name}`);
      return change(() => storage.remove(path));
    };
    return new Proxy(storage, {
      get: (target, property) => {
        const value = Reflect.get(target, property) as unknown;
        if (typeof value !== "function") return value;
        const call = (value as (...args: unknown[]) => Promise<unknown>).bind(target);
        if (property === "remove") return remove;
        return ["writeBinary", "writeText", "mkdir"].includes(String(property)) ? (...args: unknown[]) => change(() => call(...args)) : call;
      },
    });
  }
}
