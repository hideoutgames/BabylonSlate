import { EventEmitter } from "node:events";
import { rmSync, type FSWatcher } from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopProjectWatcher, isWatchedProjectPath, OWN_WRITE_WINDOW_MS, PROJECT_WATCH_DEBOUNCE_MS } from "./desktop-project-watch";

/** A watch whose changes and failure the test reports itself. */
function fakeWatch() {
  const watchers: Array<{ root: string; emit: (filename: string | null) => void; fail: () => void; closed: boolean }> = [];
  const watch = (root: string, listener: (filename: string | null) => void) => {
    const emitter = new EventEmitter() as EventEmitter & { close(): void };
    const fail = () => { emitter.emit("error", Object.assign(new Error("EPERM: operation not permitted, watch"), { code: "EPERM" })); };
    const entry = { root, emit: listener, fail, closed: false };
    watchers.push(entry);
    emitter.close = () => { entry.closed = true; };
    return emitter as unknown as FSWatcher;
  };
  return { watch, watchers };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("isWatchedProjectPath", () => {
  it("watches asset files, Code sources, model files and project.json, and nothing Git, blobs or staged writes touch", () => {
    expect(["assets/Code/Mover.ts", "assets/Code/Mover.code.hasset", "project.json", "plugins/p/assets/A.ts", "assets/Props/Rock.glb", "assets/ROCK.GLB"].map(isWatchedProjectPath))
      .toEqual([true, true, true, true, true, true]);
    expect([".git/index", "assets/.blobs/ab", "assets/.haptic-1234.tmp", "haptic.d.ts", "tsconfig.json", "assets/x.png", "node_modules/a/b.ts"]
      .map(isWatchedProjectPath)).toEqual([false, false, false, false, false, false, false]);
  });
});

describe("DesktopProjectWatcher", () => {
  it("reports an outside change once, debounced, and not the window's own writes", () => {
    vi.useFakeTimers();
    const { watch, watchers } = fakeWatch();
    let now = 1000;
    const watcher = new DesktopProjectWatcher({ watch, now: () => now });
    const notify = vi.fn();
    watcher.start(7, "/projects/Game", notify);
    expect(watchers.map((entry) => entry.root)).toEqual(["/projects/Game"]);

    // An IDE's save: several events for one file.
    watchers[0]!.emit("assets/Code/Mover.ts");
    watchers[0]!.emit("assets\\Code\\Mover.ts");
    vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(notify).toHaveBeenCalledTimes(1);

    // The editor's own save of the same file, and a change nothing reads.
    watcher.noteOwnWrite(7, "assets/Code/Mover.ts");
    watchers[0]!.emit("assets/Code/Mover.ts");
    watchers[0]!.emit(".git/index");
    vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
    expect(notify).toHaveBeenCalledTimes(1);

    // Later, the same file changed outside again.
    now += OWN_WRITE_WINDOW_MS;
    watchers[0]!.emit("assets/Code/Mover.ts");
    vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
    expect(notify).toHaveBeenCalledTimes(2);

    watcher.release(7);
    expect(watchers[0]!.closed).toBe(true);
  });

  it("replaces the watch when the window opens another folder", () => {
    const { watch, watchers } = fakeWatch();
    const watcher = new DesktopProjectWatcher({ watch });
    watcher.start(1, "/projects/A", () => {});
    watcher.start(1, "/projects/A", () => {});
    watcher.start(1, "/projects/B", () => {});
    expect(watchers.map((entry) => [entry.root, entry.closed])).toEqual([["/projects/A", true], ["/projects/B", false]]);
    watcher.release(1);
  });

  it.each([
    ["its own name, as macOS does", "Game"],
    ["an empty path, as Linux does", ""],
  ])("reports the project folder itself moved or deleted, named by %s", (_platform, filename) => {
    vi.useFakeTimers();
    const { watch, watchers } = fakeWatch();
    const watcher = new DesktopProjectWatcher({ watch });
    const notify = vi.fn();
    watcher.start(1, "/haptic-no-such-folder/Game", notify);

    watchers[0]!.emit("Other");
    vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
    expect(notify).not.toHaveBeenCalled();

    watchers[0]!.emit(filename);
    vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
    expect(notify).toHaveBeenCalledTimes(1);
    watcher.release(1);
  });

  it("takes the folder's own name for a file or folder inside it while the project folder is there", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "haptic-watch-")));
    vi.useFakeTimers();
    const { watch, watchers } = fakeWatch();
    const watcher = new DesktopProjectWatcher({ watch });
    const notify = vi.fn();
    try {
      watcher.start(1, root, notify);
      watchers[0]!.emit(basename(root));
      vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
      expect(notify).not.toHaveBeenCalled();

      rmSync(root, { recursive: true });
      watchers[0]!.emit(basename(root));
      vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      watcher.release(1);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a watch that fails (Windows, when the folder is deleted) once, then lets it go", () => {
    vi.useFakeTimers();
    const { watch, watchers } = fakeWatch();
    const watcher = new DesktopProjectWatcher({ watch });
    const notify = vi.fn();
    watcher.start(1, "/projects/Game", notify);
    // The deleted files were reported just before: still one report.
    watchers[0]!.emit("project.json");
    watchers[0]!.fail();
    vi.advanceTimersByTime(PROJECT_WATCH_DEBOUNCE_MS);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(watchers[0]!.closed).toBe(true);

    // The folder is back and opened again: watched anew, and the failed watch no longer counts.
    watcher.start(1, "/projects/Game", notify);
    watchers[0]!.fail();
    expect(watchers.map((entry) => entry.closed)).toEqual([true, false]);
    expect(notify).toHaveBeenCalledTimes(1);
    watcher.release(1);
  });

  it("sees a file written in a real project folder", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "haptic-watch-")));
    const watcher = new DesktopProjectWatcher({ debounceMs: 20 });
    try {
      const changed = new Promise<void>((resolve) => watcher.start(1, root, resolve));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await writeFile(join(root, "Mover.ts"), "export default class Mover extends Actor {}\n");
      await expect(changed).resolves.toBeUndefined();
    } finally {
      watcher.release(1);
      await rm(root, { recursive: true, force: true });
    }
  }, 10_000);

  // Windows reports nothing for a watched folder that moves (Node's documented limit), only for one deleted.
  it.skipIf(process.platform === "win32")("sees a real project folder moved away", async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "haptic-watch-")));
    const root = join(home, "Game");
    await mkdir(root);
    const watcher = new DesktopProjectWatcher({ debounceMs: 20 });
    try {
      const changed = new Promise<void>((resolve) => watcher.start(1, root, resolve));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rename(root, join(home, "Moved"));
      await expect(changed).resolves.toBeUndefined();
    } finally {
      watcher.release(1);
      await rm(home, { recursive: true, force: true });
    }
  }, 10_000);
});
