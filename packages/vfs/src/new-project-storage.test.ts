import { describe, expect, it, vi } from "vitest";
import { isStorageWriteConflict, type ProjectStorage } from "@haptic/core";
import { MemoryStorageAdapter } from "./memory-adapter";
import { NewProjectStorage } from "./new-project-storage";

const text = (value: string) => new TextEncoder().encode(value);

async function fixture() {
  const disk = new MemoryStorageAdapter("documents");
  const storage = new NewProjectStorage(disk);
  await storage.openDocumentsProject("Game");
  return { disk, storage };
}

/** Every file call that reached the disk. */
function diskCalls(disk: MemoryStorageAdapter): string[] {
  const calls: string[] = [];
  for (const name of ["exists", "stat", "mkdir", "readdir", "readBinary", "readBinaryRange", "readText", "writeBinary", "writeText", "remove"] as const) {
    const call = (disk[name] as (...args: unknown[]) => Promise<unknown>).bind(disk);
    vi.spyOn(disk, name).mockImplementation(((path: string, ...args: unknown[]) => { calls.push(`${name} ${path}`); return call(path, ...args); }) as never);
  }
  return calls;
}

describe("NewProjectStorage", () => {
  it("fills a project in memory and stores each file once, its folders first and project.json last", async () => {
    const { disk, storage } = await fixture();
    const calls = diskCalls(disk);
    await storage.holdWrites();
    await storage.writeText("project.json", "{}");
    await storage.mkdir("plugins", true);
    await storage.writeBinary("assets/A.hasset", text("first"));
    await storage.writeBinary("assets/A.hasset", text("second"));
    await storage.writeText("assets/Deep/B.hasset", "b");
    await storage.writeText("assets/gone.hasset", "gone");
    await storage.remove("assets/gone.hasset");
    expect(await storage.exists("assets/Deep")).toBe(true);
    expect(await storage.exists("assets/gone.hasset")).toBe(false);
    expect(await storage.readText("assets/A.hasset")).toBe("second");
    const held = (await storage.readBinaryRange("assets/A.hasset", 0, 0)).revision;
    expect(calls).toEqual([]);

    const stored = await storage.storeHeld("project.json");
    expect(calls).toEqual(["mkdir assets/Deep", "mkdir plugins", ...["assets/A.hasset", "assets/Deep/B.hasset", "project.json"].map((path) => `writeBinary ${path}`)]);
    const a = stored.find((file) => file.path === "assets/A.hasset")!;
    expect(a.heldRevision).toBe(held);
    // From here on every call goes to the disk, which knows the file by the revision its write answered.
    expect((await storage.readBinaryRange("assets/A.hasset", 0, 6, a.written.revision)).bytes).toEqual(text("second"));
    expect(await disk.readText("assets/A.hasset")).toBe("second");
    await storage.writeText("assets/later.hasset", "later");
    expect(await disk.exists("assets/later.hasset")).toBe(true);
  });

  it("stores several files at once", async () => {
    const { disk, storage } = await fixture();
    await storage.holdWrites();
    for (let index = 0; index < 20; index++) await storage.writeText(`assets/${index}.hasset`, "x");
    let running = 0, most = 0;
    const write = disk.writeBinary.bind(disk);
    vi.spyOn(disk, "writeBinary").mockImplementation(async (...args) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      try { return await write(...args); } finally { running -= 1; }
    });
    expect(await storage.storeHeld("project.json")).toHaveLength(20);
    expect(most).toBe(8);
  });

  it("never replaces a file that appeared in the folder meanwhile", async () => {
    const { disk, storage } = await fixture();
    await storage.holdWrites();
    await storage.writeText("assets/A.hasset", "mine");
    await storage.writeText("project.json", "{}");
    await disk.writeText("assets/A.hasset", "theirs");
    await expect(storage.storeHeld("project.json")).rejects.toSatisfy(isStorageWriteConflict);
    expect(await disk.readText("assets/A.hasset")).toBe("theirs");
    // The project is not complete, so it has no project.json; what was held is still there until it is dropped.
    expect(await disk.exists("project.json")).toBe(false);
    expect(await storage.readText("assets/A.hasset")).toBe("mine");
    storage.dropHeld();
    expect(await storage.readText("assets/A.hasset")).toBe("theirs");
  });

  it("reports a failed write once no other is still running, and writes no project.json", async () => {
    const { disk, storage } = await fixture();
    await storage.holdWrites();
    for (let index = 0; index < 12; index++) await storage.writeText(`assets/${index}.hasset`, "x");
    await storage.writeText("project.json", "{}");
    let running = 0;
    const write = disk.writeBinary.bind(disk);
    vi.spyOn(disk, "writeBinary").mockImplementation(async (path, ...args) => {
      if (path === "assets/1.hasset") throw new Error("disk full");
      running += 1;
      await new Promise((resolve) => setTimeout(resolve, 2));
      try { return await write(path, ...args); } finally { running -= 1; }
    });
    await expect(storage.storeHeld("project.json")).rejects.toThrow("disk full");
    expect(running).toBe(0);
    expect(await disk.exists("project.json")).toBe(false);
  });

  it("has a change made while the files are being stored wait, and then change the stored file", async () => {
    const { disk, storage } = await fixture();
    await storage.holdWrites();
    await storage.writeText("assets/A.hasset", "first");
    await storage.writeText("assets/B.hasset", "b");
    const storing = storage.storeHeld("project.json");
    const later = [storage.writeText("assets/A.hasset", "second"), storage.remove("assets/B.hasset")];
    await storing;
    await Promise.all(later);
    expect(await disk.readText("assets/A.hasset")).toBe("second");
    expect(await disk.exists("assets/B.hasset")).toBe(false);
  });

  it("drops the held files when another folder is bound, and passes everything through while none are held", async () => {
    const { disk, storage } = await fixture();
    await storage.holdWrites();
    await storage.writeText("a.txt", "held");
    await storage.openDocumentsProject("Other");
    expect(await storage.exists("a.txt")).toBe(false);
    expect(await storage.storeHeld("project.json")).toEqual([]);
    await storage.writeText("b.txt", "written");
    expect(await disk.readText("b.txt")).toBe("written");
    expect(storage.hasStrongSourceRevisions).toBe(true);
    expect(storage.getCurrentFolder()).toEqual(disk.getCurrentFolder());
  });

  it("reads held files through a read scope, and offers only what the storage under it offers", async () => {
    const inner = new MemoryStorageAdapter("documents");
    await inner.openDocumentsProject("Game");
    const plain: ProjectStorage = new NewProjectStorage(inner);
    expect(plain.withReadScope).toBeUndefined();
    const scoped = Object.assign(inner, { withReadScope: <T>(operation: (reader: ProjectStorage) => Promise<T>) => operation(inner) });
    const storage = new NewProjectStorage(scoped as ProjectStorage);
    await storage.holdWrites();
    await storage.writeText("a.txt", "held");
    expect(await storage.withReadScope!((reader) => reader.readText("a.txt"))).toBe("held");
    await storage.storeHeld("project.json");
    expect(await storage.withReadScope!((reader) => reader.readText("a.txt"))).toBe("held");
  });
});
