import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeStorageAdapter } from "@haptic/vfs/node";
import { LIBRARY_FOLDERS } from "@haptic/vfs/library-folders";
import { deleteDesktopProject, DesktopLibraries, DesktopProjectRelocation, libraryIpcHandlers, windowWithProject } from "./desktop-storage-ipc";
import { knownProjectFolder, validateIpcArguments } from "./packaged-security";

let userData: string;
let projectsHome: string;
let librariesHome: string;
let handlers: ReturnType<typeof libraryIpcHandlers>;

/** As main's `handle`: validate the arguments, then run the channel's listener for one document. */
async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  validateIpcArguments(channel, args);
  const listener = handlers[channel];
  if (!listener) throw new Error(`No handler for ${channel}`);
  const [scope, ...rest] = args;
  return listener(1, scope, ...rest);
}

beforeEach(async () => {
  userData = await realpath(await mkdtemp(join(tmpdir(), "haptic-libraries-")));
  projectsHome = join(userData, "projects");
  librariesHome = join(userData, "libraries");
  await mkdir(projectsHome);
  await mkdir(librariesHome);
  handlers = libraryIpcHandlers(new DesktopLibraries(librariesHome));
});

afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

describe("desktop user library IPC", () => {
  it("stores each allowlisted library as its own folder under userData/libraries", async () => {
    await invoke("library:writeBinary", "__haptic_templates__", "Starter.zip", new Uint8Array([1, 2, 3]).buffer, undefined);
    await invoke("library:writeBinary", "__haptic_engine_plugins__", "catalog.json", new TextEncoder().encode("{}").buffer, undefined);

    expect(await readFile(join(librariesHome, "__haptic_templates__", "Starter.zip"))).toEqual(Buffer.from([1, 2, 3]));
    expect(new Uint8Array(await invoke("library:readBinary", "__haptic_templates__", "Starter.zip") as ArrayBuffer))
      .toEqual(new Uint8Array([1, 2, 3]));
    expect(await invoke("library:readBinaryRange", "__haptic_templates__", "Starter.zip", 1, 2, undefined))
      .toMatchObject({ totalSize: 3, actualBytesRead: 2 });
    expect(await invoke("library:exists", "__haptic_engine_plugins__", "Starter.zip")).toBe(false);
    expect(await invoke("library:readdir", "__haptic_engine_extensions__", "")).toEqual([]);
    await invoke("library:remove", "__haptic_templates__", "Starter.zip");
    expect(await readdir(join(librariesHome, "__haptic_templates__"))).toEqual([]);
  });

  it("writes conditionally in main: the revision it returns is the file's, and another program's save is never overwritten", async () => {
    const scope = "__haptic_templates__";
    const file = join(librariesHome, scope, "Mover.ts");
    const created = await invoke("library:writeBinary", scope, "Mover.ts", new TextEncoder().encode("mine").buffer, null) as { revision: string };
    expect(created.revision).toBe((await invoke("library:readBinaryRange", scope, "Mover.ts", 0, 0, undefined) as { revision: string }).revision);

    await writeFile(file, "your");
    const refused = await invoke("library:writeBinary", scope, "Mover.ts", new TextEncoder().encode("lost").buffer, created.revision)
      .catch((error: unknown) => error);
    // Electron carries only the message across, as `<name>: <message>`, which the renderer turns back into the type.
    expect(String(refused)).toBe("StorageWriteConflictError: File changed on disk: Mover.ts");
    expect(await readFile(file, "utf8")).toBe("your");
    await expect(invoke("library:writeBinary", scope, "Mover.ts", new ArrayBuffer(1), null)).rejects.toThrow("File changed on disk");

    const seen = (await invoke("library:readBinaryRange", scope, "Mover.ts", 0, 0, undefined) as { revision: string }).revision;
    const saved = await invoke("library:writeBinary", scope, "Mover.ts", new TextEncoder().encode("kept").buffer, seen) as { revision: string };
    expect(saved.revision).not.toBe(seen);
    expect(await readFile(file, "utf8")).toBe("kept");
  });

  it("keeps libraries out of the project list and project reopen", async () => {
    for (const scope of LIBRARY_FOLDERS) await invoke("library:mkdir", scope, "entries", true);

    expect(await new NodeStorageAdapter(projectsHome).listProjects()).toEqual([]);
    await expect(knownProjectFolder(`node:${join(librariesHome, "__haptic_templates__")}`, projectsHome, async () => []))
      .rejects.toThrow("folder picker");
  });

  it("refuses scopes outside the allowlist and paths that leave the library", async () => {
    for (const scope of ["projects", "__haptic_derived__", "../projects", "__haptic_templates__/..", "", "/etc", {}, null]) {
      await expect(invoke("library:exists", scope, "project.json")).rejects.toThrow("Invalid desktop request");
    }
    for (const path of ["../__haptic_engine_plugins__/catalog.json", "../../projects/Game/project.json", "/etc/passwd", "C:\\secret", "a/../../b"]) {
      await expect(invoke("library:writeBinary", "__haptic_templates__", path, new ArrayBuffer(1), undefined)).rejects.toThrow("Invalid desktop request");
    }
    // The bind itself also refuses a scope that skipped validation.
    await expect(handlers["library:exists"]!(1, "projects", "project.json")).rejects.toThrow("Invalid desktop request");
    expect(await readdir(librariesHome)).toEqual([]);
    expect(await readdir(projectsHome)).toEqual([]);
  });

  it("offers no project-only channel for a library and no scope on project channels", async () => {
    for (const [channel, args] of [
      ["library:pickFolder", ["__haptic_templates__"]],
      ["library:openKnown", ["__haptic_templates__", { id: `node:${projectsHome}`, name: "Game", tier: "external" }]],
      ["library:list", ["__haptic_templates__"]],
      ["library:openDocuments", ["__haptic_templates__", "Game"]],
      ["library:release", ["__haptic_templates__"]],
      ["project:readBinary", ["__haptic_templates__", "Starter.zip"]],
    ] as Array<[string, unknown[]]>) {
      expect(handlers[channel]).toBeUndefined();
      await expect(invoke(channel, ...args)).rejects.toThrow("Invalid desktop request");
    }
  });

  it("refuses a library folder replaced by a link out of the libraries home", async () => {
    const outside = join(userData, "outside");
    await mkdir(outside);
    // Junctions need no privilege on Windows; other hosts create directory links.
    await symlink(outside, join(librariesHome, "__haptic_engine_extensions__"), "junction");

    await expect(invoke("library:writeBinary", "__haptic_engine_extensions__", "x.zip", new ArrayBuffer(1), undefined))
      .rejects.toThrow("not inside the libraries home");
    expect(await readdir(outside)).toEqual([]);
  });
});

describe("desktop project deletion", () => {
  it("deletes a Projects Folder project unless another window has it open", async () => {
    const mine = new NodeStorageAdapter(projectsHome);
    const other = new NodeStorageAdapter(projectsHome);
    const documents = new Map([[1, mine], [2, other]]);
    const game = await other.openDocumentsProject("Game");
    await other.writeText("project.json", "{}");

    validateIpcArguments("project:delete", [game]);
    await expect(deleteDesktopProject(documents, 1, mine, game)).rejects.toThrow("open in another window");
    expect(await readdir(projectsHome)).toEqual(["Game"]);

    await other.releaseFolder();
    await mine.openKnownFolder(game);
    await deleteDesktopProject(documents, 1, mine, game);
    expect(await readdir(projectsHome)).toEqual([]);
    expect(mine.getCurrentFolder()).toBeNull();
  });
});

describe("a project open in another window", () => {
  it("names the window that has the folder open, through any spelling of its path, and none once it is released", async () => {
    const mine = new NodeStorageAdapter(projectsHome);
    const other = new NodeStorageAdapter(projectsHome);
    const documents = new Map([[1, mine], [2, other]]);
    await other.openDocumentsProject("Game");
    await mine.openDocumentsProject("Other");

    expect(await windowWithProject(documents, 1, join(projectsHome, "Game"))).toBe(2);
    expect(await windowWithProject(documents, 1, join(projectsHome, "Other", "..", "Game"))).toBe(2);
    // A window's own project, and a folder no window has, are no other window's.
    expect(await windowWithProject(documents, 2, join(projectsHome, "Game"))).toBeNull();
    expect(await windowWithProject(documents, 1, join(projectsHome, "Missing"))).toBeNull();

    await other.releaseFolder();
    expect(await windowWithProject(documents, 1, join(projectsHome, "Game"))).toBeNull();
  });
});

describe("desktop project relocation (Choose Folder… for a missing project folder)", () => {
  it("keeps the picked folder for its window only, hands back its project.json, and binds it once", async () => {
    const relocation = new DesktopProjectRelocation();
    const read = async (folder: string) => (folder === "/moved/Game" ? '{"guid":"g"}' : null);
    expect(await relocation.pick(1, async () => "/moved/Game", read)).toEqual({ manifest: '{"guid":"g"}' });
    // Another window has no pick to bind.
    expect(() => relocation.take(2)).toThrow("Choose the project folder first.");
    expect(relocation.take(1)).toBe("/moved/Game");
    // Once: a second bind needs a new pick.
    expect(() => relocation.take(1)).toThrow("Choose the project folder first.");
  });

  it("keeps nothing for a cancelled pick or one whose manifest cannot be read, and forgets a pick on release", async () => {
    const relocation = new DesktopProjectRelocation();
    await relocation.pick(1, async () => "/first", async () => null);
    await expect(relocation.pick(1, async () => null, async () => null)).rejects.toThrow("Folder picker cancelled");
    expect(() => relocation.take(1)).toThrow("Choose the project folder first.");
    await expect(relocation.pick(1, async () => "/big", async () => { throw new Error("too large"); })).rejects.toThrow("too large");
    expect(() => relocation.take(1)).toThrow("Choose the project folder first.");
    expect(await relocation.pick(1, async () => "/empty", async () => null)).toEqual({ manifest: null });
    relocation.release(1);
    expect(() => relocation.take(1)).toThrow("Choose the project folder first.");
  });

  it("takes no argument from the window on either channel", () => {
    for (const channel of ["project:pickRelocation", "project:commitRelocation"]) {
      expect(() => validateIpcArguments(channel, [])).not.toThrow();
      expect(() => validateIpcArguments(channel, ["/etc"])).toThrow();
    }
  });
});
