import { mkdir, mkdtemp, readFile, realpath, rm, rename, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isStorageNotFound, isStorageWriteConflict } from "@haptic/core";
import { NewProjectStorage } from "./new-project-storage";
import { NodeStorageAdapter } from "./node-adapter";
import { expectConditionalWrites } from "./test-support/conditional-write-contract";

// Root ignores permission bits, so permission failures are injected at the fs boundary.
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, readFile: vi.fn(fs.readFile), rename: vi.fn(fs.rename), stat: vi.fn(fs.stat) };
});

describe("node storage adapter", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("round-trips binary files on disk", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game.hproject");
    const bytes = new Uint8Array([9, 8, 7]);
    await storage.writeBinary("assets/.blobs/abc", bytes);
    expect(await storage.readBinary("assets/.blobs/abc")).toEqual(bytes);
    expect((await storage.listProjects())[0]?.name).toBe("Game.hproject");
  });

  it("reads only the requested bytes and rejects a replaced source revision", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-range-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    const bytes = new Uint8Array(1024 * 1024);
    bytes.set([4, 5, 6], 32);
    await storage.writeBinary("large.hasset", bytes);
    const prefix = await storage.readBinaryRange("large.hasset", 32, 3);
    expect(prefix.bytes).toEqual(new Uint8Array([4, 5, 6]));
    expect(prefix.totalSize).toBe(1024 * 1024);
    expect(storage.getReadMetrics()).toMatchObject({ actualBytesRead: 3, fullReads: 0 });
    await writeFile(join(dir, "Game", "replacement"), bytes);
    await rename(join(dir, "Game", "replacement"), join(dir, "Game", "large.hasset"));
    await expect(storage.readBinaryRange("large.hasset", 32, 3, prefix.revision)).rejects.toThrow(/revision/i);
    await expect(storage.readBinaryRange("large.hasset", bytes.length, 1)).rejects.toThrow(/range/i);
    await expect(storage.readBinaryRange("large.hasset", -1, 1)).rejects.toThrow(/range/i);
    expect(storage.getReadMetrics().actualBytesRead).toBe(3);
  });

  it("reports only a missing path as absent and keeps permission and confinement failures", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    await storage.writeText("project.json", "{}");
    expect(await storage.exists("missing.json")).toBe(false);
    expect(await storage.exists("project.json/child")).toBe(false);
    // Start each operation only when its rejection is awaited, so none is unhandled meanwhile.
    for (const missing of [() => storage.readText("missing.json"), () => storage.stat("missing.json"), () => storage.remove("missing.json"), () => storage.readdir("missing")]) {
      const error = await missing().catch((caught: unknown) => caught);
      expect(isStorageNotFound(error)).toBe(true);
    }
    await expect(storage.readText("missing.json")).rejects.toThrow("File not found: missing.json");

    const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    vi.mocked(stat).mockRejectedValueOnce(denied);
    await expect(storage.exists("project.json")).rejects.toBe(denied);
    vi.mocked(readFile).mockRejectedValueOnce(denied);
    const read = await storage.readText("project.json").catch((caught: unknown) => caught);
    expect(read).toBe(denied);
    expect(isStorageNotFound(read)).toBe(false);
    await expect(storage.exists("../Game-copy/project.json")).rejects.toThrow(/escapes project root/);
  });

  it("opens an absolute folder outside the documents base", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    const external = await mkdtemp(join(tmpdir(), "haptic-ext-"));
    const handle = await storage.openAbsoluteFolder(external, "Picked");
    expect(handle.tier).toBe("external");
    await storage.writeText("project.json", "{}");
    expect(await storage.readText("project.json")).toBe("{}");
    await rm(external, { recursive: true, force: true });
  });

  it("keeps the previous file when a staged write cannot replace it", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    await storage.writeText("project.json", "saved");
    vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error("EIO: i/o error"), { code: "EIO" }));
    await expect(storage.writeText("project.json", "torn")).rejects.toThrow("EIO");
    expect(await storage.readText("project.json")).toBe("saved");
    expect((await storage.readdir(".")).map((entry) => entry.name)).toEqual(["project.json"]);
  });

  it("returns each write's revision and replaces only the revision a conditional write names", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    await storage.mkdir("assets/Code");
    await expectConditionalWrites(storage);
  });

  it("keeps one revision per file when the project is opened through a symbolic link to its folder", async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "haptic-node-")));
    const real = join(dir, "Game");
    await mkdir(join(real, "assets", "Code"), { recursive: true });
    // A junction on Windows needs no privilege; other systems ignore the type.
    await symlink(real, join(dir, "Linked"), "junction");
    const storage = new NodeStorageAdapter(dir);
    await storage.openAbsoluteFolder(join(dir, "Linked"));
    await expectConditionalWrites(storage);
  });

  it("refuses a conditional write over another program's save, in place or by rename, and writes nothing", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    const file = join(dir, "Game", "Mover.ts");
    const { revision } = await storage.writeText("Mover.ts", "mine");
    // An editor that writes the file in place: same inode, same size.
    await writeFile(file, "your");
    await expect(storage.writeText("Mover.ts", "lost", { expectedRevision: revision })).rejects.toSatisfy(isStorageWriteConflict);
    expect(await readFile(file, "utf8")).toBe("your");

    const seen = (await storage.readBinaryRange("Mover.ts", 0, 0)).revision;
    // An editor that saves by renaming a new file over it.
    await writeFile(join(dir, "Game", "Mover.ts.tmp"), "next");
    await rename(join(dir, "Game", "Mover.ts.tmp"), file);
    await expect(storage.writeText("Mover.ts", "lost", { expectedRevision: seen })).rejects.toSatisfy(isStorageWriteConflict);
    expect(await readFile(file, "utf8")).toBe("next");
    // No staged file is left behind.
    expect((await storage.readdir(".")).map((entry) => entry.name)).toEqual(["Mover.ts"]);
  });

  it("refuses symbolic links that leave the project and lists links inside it", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const outside = join(dir, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "secret.txt"), "secret");
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    await storage.writeText("assets/hero.hasset", "hero");
    const project = join(dir, "Game");
    await symlink(outside, join(project, "out"));
    await symlink(join(outside, "secret.txt"), join(project, "secret.json"));
    await symlink(join(outside, "missing.json"), join(project, "dangling.json"));
    await symlink(join(project, "assets"), join(project, "shared"));
    await expect(storage.readText("secret.json")).rejects.toThrow(/escapes project root/);
    await expect(storage.writeText("secret.json", "overwritten")).rejects.toThrow(/escapes project root/);
    await expect(storage.writeText("out/new.txt", "created")).rejects.toThrow(/escapes project root/);
    await expect(storage.writeText("dangling.json", "created")).rejects.toThrow(/escapes project root/);
    expect(await readFile(join(outside, "secret.txt"), "utf8")).toBe("secret");
    await expect(stat(join(outside, "missing.json"))).rejects.toThrow();
    expect((await storage.readdir(".")).map(({ name, isDir, link }) => [name, isDir, link === true]).sort()).toEqual([
      ["assets", true, false],
      ["shared", true, true],
    ]);
    await storage.writeText("shared/hero.hasset", "linked");
    expect(await storage.readText("assets/hero.hasset")).toBe("linked");
    await storage.remove("out");
    expect(await readFile(join(outside, "secret.txt"), "utf8")).toBe("secret");
  });

  it("leaves out links back up the listed path so a recursive walk ends", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    await storage.writeText("assets/hero.hasset", "hero");
    await storage.mkdir("levels");
    const project = join(dir, "Game");
    await symlink(project, join(project, "assets", "up"));
    // Each link alone points sideways; followed in turn they lead back.
    await symlink(join(project, "levels"), join(project, "assets", "levels"));
    await symlink(join(project, "assets"), join(project, "levels", "art"));
    const walk = async (path: string): Promise<string[]> => {
      const files: string[] = [];
      for (const entry of await storage.readdir(path)) {
        const child = path === "." ? entry.name : `${path}/${entry.name}`;
        files.push(...(entry.isDir ? await walk(child) : [child]));
      }
      return files;
    };
    expect((await walk(".")).sort()).toEqual(["assets/hero.hasset", "levels/art/hero.hasset"]);
  });

  it("reopens an existing Documents project by id only", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    await storage.writeText("project.json", "game");
    const [listed] = await storage.listProjects();
    await storage.releaseFolder();
    await storage.openKnownFolder(listed!);
    expect(await storage.readText("project.json")).toBe("game");
    await expect(storage.openKnownFolder({ id: "opfs:Game", name: "Game", tier: "documents" })).rejects.toThrow(/cannot open/);
    const missing = await storage.openKnownFolder({ id: `node:${join(dir, "Missing")}`, name: "Missing", tier: "documents" })
      .catch((error: unknown) => error);
    expect(isStorageNotFound(missing)).toBe(true);
    await expect(stat(join(dir, "Missing"))).rejects.toThrow();
  });

  it("confines direct reads, writes and removals even when a sibling shares the project prefix", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game-copy");
    await storage.writeText("notes.txt", "private sibling");
    await storage.openDocumentsProject("Game");
    await storage.writeText("project.json", "project");
    const outside = "../Game-copy/notes.txt";
    await expect(storage.readText(outside)).rejects.toThrow();
    await expect(storage.writeText(outside, "overwritten")).rejects.toThrow();
    await expect(storage.remove(outside)).rejects.toThrow();
    await expect(storage.openDocumentsProject("../outside")).rejects.toThrow();
    expect((await storage.readdir(".")).map((entry) => entry.name)).toEqual(["project.json"]);
    await storage.openDocumentsProject("Game-copy");
    expect(await storage.readText("notes.txt")).toBe("private sibling");
  });

  it("deletes only a project directly in the documents base, never a picked folder or the base itself", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const base = join(dir, "projects");
    const picked = join(dir, "Picked");
    await mkdir(picked, { recursive: true });
    await writeFile(join(picked, "project.json"), "picked");
    const storage = new NodeStorageAdapter(base);
    await storage.openDocumentsProject("Keep");
    await storage.writeText("project.json", "keep");
    await storage.openDocumentsProject("Gone");
    await storage.writeText("assets/a.bin", "gone");
    const gone = (await storage.listProjects()).find((project) => project.name === "Gone")!;

    // Reading a listed project's project.json is held to the same folders.
    await expect(storage.readStoredManifest({ id: `node:${picked}`, name: "Picked", tier: "documents" })).rejects.toThrow(/cannot open/);

    await storage.deleteProject(gone);
    await expect(stat(join(base, "Gone"))).rejects.toThrow();
    expect(storage.getCurrentFolder()).toBeNull();
    await expect(storage.deleteProject(gone)).resolves.toBeUndefined();

    for (const handle of [
      { id: `node:${picked}`, name: "Picked", tier: "external" as const },
      { id: `node:${picked}`, name: "Picked", tier: "documents" as const },
      { id: `node:${join(base, "Keep")}`, name: "Keep", tier: "external" as const },
      { id: `node:${base}`, name: "projects", tier: "documents" as const },
      { id: `node:${join(base, "Keep", "..", "..", "Picked")}`, name: "Picked", tier: "documents" as const },
      { id: `node:${join(base, "Keep", "assets")}`, name: "assets", tier: "documents" as const },
      { id: "documents:Keep", name: "Keep", tier: "documents" as const },
    ]) await expect(storage.deleteProject(handle), handle.id).rejects.toThrow(/cannot delete/);
    expect(await readFile(join(picked, "project.json"), "utf8")).toBe("picked");
    expect(await readFile(join(base, "Keep", "project.json"), "utf8")).toBe("keep");
  });

  it("removes a link in a project's place without touching its target", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-"));
    const base = join(dir, "projects");
    const outside = join(dir, "Outside");
    await mkdir(base, { recursive: true });
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "outside");
    await symlink(outside, join(base, "Linked"), "dir");
    const storage = new NodeStorageAdapter(base);
    await storage.openDocumentsProject("Open");

    await storage.deleteProject({ id: `node:${join(base, "Linked")}`, name: "Linked", tier: "documents" });
    await expect(stat(join(base, "Linked"))).rejects.toThrow();
    expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("outside");
    expect(storage.getCurrentFolder()?.name).toBe("Open");
  });

  it("answers a write with the revision and mtime of the file it left", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-written-"));
    const storage = new NodeStorageAdapter(dir);
    await storage.openDocumentsProject("Game");
    const written = await storage.writeBinary("deep/er/a.bin", new Uint8Array([1, 2]));
    expect(written.mtime).toBe((await storage.stat("deep/er/a.bin")).mtime);
    expect(written.revision).toBe((await storage.readBinaryRange("deep/er/a.bin", 0, 0)).revision);
  });

  it("stores a new project's files several at a time, each with the revision and time it is then read at", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-new-"));
    const disk = new NodeStorageAdapter(dir);
    const storage = new NewProjectStorage(disk);
    await storage.openDocumentsProject("Game");
    await storage.holdWrites();
    const paths = Array.from({ length: 40 }, (_, index) => `assets/Folder${index % 5}/${index}.hasset`);
    for (const path of paths) await storage.writeText(path, path);
    await storage.writeText("project.json", "{}");
    const stored = await storage.storeHeld("project.json", "last");
    expect(stored.map((file) => file.path).sort()).toEqual([...paths, "project.json"].sort());
    for (const { path, written } of stored) {
      expect(written.revision).toBe((await disk.readBinaryRange(path, 0, 0)).revision);
      expect(written.mtime).toBe((await disk.stat(path)).mtime);
      if (path !== "project.json") expect(await disk.readText(path)).toBe(path);
    }
    expect((await disk.readdir("assets")).map((entry) => entry.name)).toEqual(["Folder0", "Folder1", "Folder2", "Folder3", "Folder4"]);
  });

  it("reports distinct strong source revisions across rapid back-to-back same-size writes", async () => {
    dir = await mkdtemp(join(tmpdir(), "haptic-node-rev-"));
    const storage = new NodeStorageAdapter(dir);
    expect(storage.hasStrongSourceRevisions).toBe(true);
    await storage.openDocumentsProject("Game");
    await storage.writeBinary("a.bin", new Uint8Array([1, 2, 3, 4]));
    const first = await storage.readBinaryRange("a.bin", 0, 0);
    expect(first.bytes.byteLength).toBe(0);
    expect(first.totalSize).toBe(4);
    await storage.writeBinary("a.bin", new Uint8Array([5, 6, 7, 8]));
    const second = await storage.readBinaryRange("a.bin", 0, 0);
    expect(second.revision).not.toBe(first.revision);
    await expect(storage.readBinaryRange("a.bin", 0, 0, first.revision)).rejects.toThrow(/revision/i);
  });
});
