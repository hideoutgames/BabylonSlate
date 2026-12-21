import { mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { StorageNotFoundError } from "@haptic/core";
import { ElectronStorageAdapter, type ElectronProjectBridge } from "@haptic/vfs";
import { NodeStorageAdapter } from "@haptic/vfs/node";
import { isFolderUnreachableError, moveRecentProject, ProjectFolderPresence, STILL_MISSING_MESSAGE, type ProjectFolderPort } from "./project-folder-presence";

/** A project folder that is there until `there` is set false; `pick` decides what Choose Folder… does. */
function folder(options: { canChoose?: boolean; pick?: () => Promise<void> } = {}) {
  const port = {
    there: true,
    open: true as boolean,
    probe: vi.fn(async () => port.there),
    folderName: () => (port.open ? "My Game" : null),
    canChooseFolder: () => options.canChoose ?? false,
    chooseFolder: vi.fn(options.pick ?? (async () => {})),
  };
  const onBack = vi.fn();
  const presence = new ProjectFolderPresence(port satisfies ProjectFolderPort, onBack);
  const changes = vi.fn();
  presence.subscribe(changes);
  return { port, presence, onBack, changes };
}

describe("project folder presence", () => {
  it("goes missing on a failed save whose error says the folder cannot be reached, once, and back when Try Again finds it", async () => {
    const { port, presence, onBack, changes } = folder();
    port.there = false;
    expect(await presence.noteFailure(new StorageNotFoundError("project.json"))).toBe(true);
    expect(presence.getSnapshot()).toEqual({ missing: true, folderName: "My Game", canChooseFolder: false, busy: false, problem: null });
    // More failures while it is missing raise nothing new: one banner, no notice per save.
    const notices = changes.mock.calls.length;
    const probes = port.probe.mock.calls.length;
    expect(await presence.noteFailure(new StorageNotFoundError("assets/Hero.class.hasset"))).toBe(true);
    expect(await presence.noteFailure(Object.assign(new Error("denied"), { name: "NotAllowedError" }))).toBe(true);
    expect(changes.mock.calls.length).toBe(notices);
    expect(port.probe.mock.calls.length).toBe(probes);

    expect(await presence.tryAgain()).toBe(false);
    expect(presence.getSnapshot()).toMatchObject({ missing: true, busy: false, problem: STILL_MISSING_MESSAGE });
    expect(onBack).not.toHaveBeenCalled();

    port.there = true;
    expect(await presence.tryAgain()).toBe(true);
    expect(presence.getSnapshot()).toEqual({ missing: false });
    expect(onBack).toHaveBeenCalledTimes(1);
    // A later check of a folder that is there brings nothing back again.
    await presence.check();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("changes nothing a screen reader would announce again when a check or another Try Again finds it still gone", async () => {
    const { port, presence } = folder();
    port.there = false;
    await presence.check();
    const missing = presence.getSnapshot();
    // Window focus and foreground rescans probe again: no new state, no notice.
    await presence.check();
    await presence.check();
    expect(presence.getSnapshot()).toBe(missing);
    await presence.tryAgain();
    const pending = presence.tryAgain();
    // While it checks again, the shown result stays as it was.
    expect(presence.getSnapshot()).toMatchObject({ busy: true, problem: STILL_MISSING_MESSAGE });
    await pending;
    expect(presence.getSnapshot()).toMatchObject({ busy: false, problem: STILL_MISSING_MESSAGE });
  });

  it("leaves any other failure to the save that had it, and a missing file whose folder is there", async () => {
    const { port, presence, changes } = folder();
    expect(await presence.noteFailure(new Error("Disk full"))).toBe(false);
    expect(await presence.noteFailure(Object.assign(new Error("quota"), { name: "QuotaExceededError" }))).toBe(false);
    expect(port.probe).not.toHaveBeenCalled();
    // One file not found, the folder still there: the save's own failure.
    expect(await presence.noteFailure(new StorageNotFoundError("assets/Gone.hasset"))).toBe(false);
    expect(port.probe).toHaveBeenCalledTimes(1);
    expect(presence.missing).toBe(false);
    expect(changes).not.toHaveBeenCalled();
  });

  it("goes missing when a check finds the folder gone, or finds it cannot be read, and not for another read error", async () => {
    const gone = folder();
    gone.port.there = false;
    expect(await gone.presence.check()).toBe(false);
    expect(gone.presence.missing).toBe(true);

    const revoked = folder();
    revoked.port.probe.mockRejectedValueOnce(Object.assign(new Error("EACCES"), { code: "EACCES" }));
    expect(await revoked.presence.check()).toBe(false);
    expect(revoked.presence.missing).toBe(true);

    const flaky = folder();
    flaky.port.probe.mockRejectedValueOnce(new Error("I/O error"));
    expect(await flaky.presence.check()).toBe(true);
    expect(flaky.presence.missing).toBe(false);
  });

  it("checks nothing and stays reachable with no project open", async () => {
    const { port, presence } = folder();
    port.open = false;
    port.there = false;
    expect(await presence.check()).toBe(true);
    expect(await presence.noteFailure(new StorageNotFoundError("project.json"))).toBe(false);
    expect(presence.missing).toBe(false);
    expect(port.probe).not.toHaveBeenCalled();
  });

  it("Choose Folder… takes this project's folder and comes back; a different project's is refused with why, and it stays missing", async () => {
    let pickResult: () => Promise<void> = async () => { throw new Error('That folder holds a different project. Choose the folder of "My Game".'); };
    const { port, presence, onBack } = folder({ canChoose: true, pick: () => pickResult() });
    port.there = false;
    await presence.check();
    expect(presence.getSnapshot()).toMatchObject({ missing: true, canChooseFolder: true });

    expect(await presence.chooseFolder()).toBe(false);
    expect(presence.getSnapshot()).toMatchObject({ missing: true, busy: false, problem: 'That folder holds a different project. Choose the folder of "My Game".' });
    expect(onBack).not.toHaveBeenCalled();

    pickResult = async () => { port.there = true; };
    expect(await presence.chooseFolder()).toBe(true);
    expect(presence.getSnapshot()).toEqual({ missing: false });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("offers no Choose Folder… where storage cannot pick one", async () => {
    const { port, presence } = folder({ canChoose: false });
    port.there = false;
    await presence.check();
    expect(await presence.chooseFolder()).toBe(false);
    expect(port.chooseFolder).not.toHaveBeenCalled();
  });

  it("forgets a missing folder when the project closes, and a check begun before then changes nothing", async () => {
    const { port, presence, onBack } = folder();
    port.there = false;
    await presence.check();
    let finish: (there: boolean) => void = () => {};
    port.probe.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = presence.tryAgain();
    presence.reset();
    finish(true);
    await pending;
    expect(presence.getSnapshot()).toEqual({ missing: false });
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe("project folder presence over the desktop bridge", () => {
  /** Main's storage as the window reaches it: a rejected call keeps only Electron's message, not its type or code. */
  function overIpc(main: Pick<NodeStorageAdapter, "mkdir" | "exists">): ElectronStorageAdapter {
    const invoke = <T,>(channel: string, result: Promise<T>): Promise<T> => result.catch((error: unknown) => {
      throw new Error(`Error invoking remote method '${channel}': ${String(error)}`);
    });
    return new ElectronStorageAdapter({
      mkdir: (path, recursive) => invoke("project:mkdir", main.mkdir(path, recursive)),
      exists: (path) => invoke("project:exists", main.exists(path)),
    } satisfies Partial<ElectronProjectBridge> as unknown as ElectronProjectBridge);
  }

  function presenceOf(storage: ElectronStorageAdapter): ProjectFolderPresence {
    return new ProjectFolderPresence({
      probe: () => storage.exists("project.json"),
      folderName: () => "Game",
      canChooseFolder: () => true,
      chooseFolder: async () => {},
    }, () => {});
  }

  it("goes missing on the first call of a save (mkdir) once the folder was moved", async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "haptic-presence-")));
    try {
      const main = new NodeStorageAdapter(home);
      await main.openDocumentsProject("Game");
      await main.writeText("project.json", "{}");
      const storage = overIpc(main);
      const presence = presenceOf(storage);
      expect(await presence.check()).toBe(true);

      await rename(join(home, "Game"), join(home, "Moved"));
      const error = await storage.mkdir("assets").catch((failure: unknown) => failure);
      expect(await presence.noteFailure(error)).toBe(true);
      expect(presence.getSnapshot()).toMatchObject({ missing: true, folderName: "Game" });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it("goes missing when the folder's permission was withdrawn: the save and the check are both refused", async () => {
    const denied = (syscall: string) => async () => {
      throw Object.assign(new Error(`EACCES: permission denied, ${syscall} '/p/Game/project.json'`), { code: "EACCES" });
    };
    const storage = overIpc({ mkdir: denied("mkdir"), exists: denied("stat") });
    const presence = presenceOf(storage);
    expect(await presence.noteFailure(await storage.mkdir("assets").catch((failure: unknown) => failure))).toBe(true);
    expect(presence.missing).toBe(true);
  });
});

describe("isFolderUnreachableError", () => {
  it.each([
    [new StorageNotFoundError("project.json"), true],
    [Object.assign(new Error("x"), { name: "NotAllowedError" }), true],
    [Object.assign(new Error("x"), { name: "NotFoundError" }), true],
    [Object.assign(new Error("x"), { code: "EPERM" }), true],
    [Object.assign(new Error("x"), { code: "ACCESS_REVOKED" }), true],
    [Object.assign(new Error("x"), { code: "ENOSPC" }), false],
    [new Error("Damaged file"), false],
    ["text", false],
    [null, false],
  ])("%s is %s", (error, unreachable) => {
    expect(isFolderUnreachableError(error)).toBe(unreachable);
  });
});

describe("moveRecentProject", () => {
  type Recent = { id: string; name: string; tier: "documents" | "external" | "opfs"; lastOpenedAt: string };
  const recents: Recent[] = [
    { id: "node:/old/Game", name: "Game", tier: "documents", lastOpenedAt: "2026-12-01" },
    { id: "opfs:Other", name: "Other", tier: "opfs", lastOpenedAt: "2026-11-01" },
  ];

  it("moves the project's entry to its new folder in place, keeping its name and dates", () => {
    expect(moveRecentProject(recents, { id: "node:/old/Game" }, { id: "node:/moved/Game", tier: "external" })).toEqual([
      { id: "node:/moved/Game", name: "Game", tier: "external", lastOpenedAt: "2026-12-01" },
      recents[1],
    ]);
  });

  it("lists the project once when the new folder was listed already, and changes nothing for an unlisted project", () => {
    const listed: Recent[] = [...recents, { id: "node:/moved/Game", name: "Game", tier: "external", lastOpenedAt: "2026-10-01" }];
    expect(moveRecentProject(listed, { id: "node:/old/Game" }, { id: "node:/moved/Game", tier: "external" }).map((recent) => recent.id))
      .toEqual(["node:/moved/Game", "opfs:Other"]);
    expect(moveRecentProject(recents, { id: "node:/elsewhere" }, { id: "node:/moved/Game", tier: "external" })).toEqual(recents);
  });
});
