import { describe, expect, it, vi } from "vitest";
import { isStorageNotFound, isStorageWriteConflict, SourceRevisionChangedError } from "@haptic/core";
import { MemoryStorageAdapter } from "./memory-adapter";
import { PendingWriteStorage } from "./pending-write-storage";
import { expectConditionalWrites } from "./test-support/conditional-write-contract";

const bytes = (...values: number[]) => new Uint8Array(values);

async function setup() {
  const inner = new MemoryStorageAdapter("opfs");
  await inner.openDocumentsProject("game");
  await inner.writeBinary("assets/Saved.hasset", bytes(1));
  const storage = new PendingWriteStorage(inner);
  return { inner, storage };
}

describe("PendingWriteStorage", () => {
  it("answers reads of a pending file from memory and never writes it", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/New.hasset", bytes(7, 8, 9));

    expect(await storage.readBinary("assets/New.hasset")).toEqual(bytes(7, 8, 9));
    expect(await storage.exists("assets/New.hasset")).toBe(true);
    expect(await storage.stat("assets/New.hasset")).toMatchObject({ isDir: false, size: 3 });
    const range = await storage.readBinaryRange("assets/New.hasset", 1, 2);
    expect(range).toMatchObject({ bytes: bytes(8, 9), totalSize: 3, actualBytesRead: 2 });
    // Files on disk still read through.
    expect(await storage.readBinary("assets/Saved.hasset")).toEqual(bytes(1));
    expect(await inner.exists("assets/New.hasset")).toBe(false);
  });

  it("lists pending files beside the folder's files and the folders they imply", async () => {
    const { storage } = await setup();
    storage.stage("assets/New.hasset", bytes(1, 2));
    storage.stage("assets/Fresh/Deep.hasset", bytes(3));

    const names = (await storage.readdir("assets")).map((entry) => `${entry.name}:${entry.isDir ? "dir" : entry.size}`).sort();
    expect(names).toEqual(["Fresh:dir", "New.hasset:2", "Saved.hasset:1"]);
    expect(await storage.readdir("assets/Fresh")).toEqual([expect.objectContaining({ name: "Deep.hasset", isDir: false, size: 1 })]);
    expect(await storage.exists("assets/Fresh")).toBe(true);
    expect(await storage.stat("assets/Fresh")).toMatchObject({ isDir: true });

    await storage.remove("assets/New.hasset");
    expect((await storage.readdir("assets")).map((entry) => entry.name).sort()).toEqual(["Fresh", "Saved.hasset"]);
    await expect(storage.readBinary("assets/New.hasset")).rejects.toSatisfy(isStorageNotFound);
  });

  it("keeps a write to a pending path pending, with a new revision", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/New.hasset", bytes(1));
    const before = (await storage.readBinaryRange("assets/New.hasset", 0, 1)).revision;

    await storage.writeBinary("assets/New.hasset", bytes(2, 3));

    const after = await storage.readBinaryRange("assets/New.hasset", 0, 2);
    expect(after.bytes).toEqual(bytes(2, 3));
    expect(after.revision).not.toBe(before);
    await expect(storage.readBinaryRange("assets/New.hasset", 0, 1, before)).rejects.toBeInstanceOf(SourceRevisionChangedError);
    await expect(storage.readBinaryRange("assets/New.hasset", 0, 9, before)).rejects.toBeInstanceOf(SourceRevisionChangedError);
    expect(await inner.exists("assets/New.hasset")).toBe(false);
    // Writes to other paths go through.
    await storage.writeText("assets/Other.txt", "on disk");
    expect(await inner.readText("assets/Other.txt")).toBe("on disk");
  });

  it("compares a conditional write to a pending file with its pending revision, and passes others to the disk", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/New.ts", bytes(1));
    const staged = (await storage.readBinaryRange("assets/New.ts", 0, 0)).revision;
    const written = await storage.writeBinary("assets/New.ts", bytes(2), { expectedRevision: staged });
    expect(written.revision).toBe((await storage.readBinaryRange("assets/New.ts", 0, 0)).revision);
    await expect(storage.writeBinary("assets/New.ts", bytes(3), { expectedRevision: staged })).rejects.toSatisfy(isStorageWriteConflict);
    expect(await storage.readBinary("assets/New.ts")).toEqual(bytes(2));
    expect(await inner.exists("assets/New.ts")).toBe(false);

    await expectConditionalWrites(storage);
    expect(await inner.readText("assets/Code/Mover.ts")).toBe("three");
  });

  it("drops the pending files of a removed folder", async () => {
    const { inner, storage } = await setup();
    await inner.mkdir("assets/Group", true);
    storage.stage("assets/Group/A.hasset", bytes(1));
    storage.stage("assets/Group/Sub/B.hasset", bytes(2));
    storage.stage("assets/Kept.hasset", bytes(3));

    await storage.remove("assets/Group");

    expect(storage.pendingPaths()).toEqual(["assets/Kept.hasset"]);
    expect(await inner.exists("assets/Group")).toBe(false);
  });

  it("flush writes the exact pending bytes, creates folders and stops holding them", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/Fresh/New.hasset", bytes(4, 5, 6));
    const revision = (await storage.readBinaryRange("assets/Fresh/New.hasset", 0, 1)).revision;

    const result = await storage.flush();

    const onDisk = (await storage.readBinaryRange("assets/Fresh/New.hasset", 0, 1)).revision;
    // Each file written names the pending revision readers saw and the disk file's, which a reader holding the
    // pending one moves to.
    expect(result).toEqual({ written: ["assets/Fresh/New.hasset"], revisions: [{ path: "assets/Fresh/New.hasset", pending: revision, revision: onDisk }], failed: [] });
    expect(await inner.readBinary("assets/Fresh/New.hasset")).toEqual(bytes(4, 5, 6));
    expect(storage.isPending("assets/Fresh/New.hasset")).toBe(false);
    // The disk file's revision is not the pending one, so a cache keyed on it rereads.
    expect(onDisk).not.toBe(revision);
  });

  it("flushes only the paths it is given", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/A.hasset", bytes(1));
    storage.stage("assets/B.hasset", bytes(2));

    await storage.flush(["assets/B.hasset"]);

    expect(storage.pendingPaths()).toEqual(["assets/A.hasset"]);
    expect(await inner.exists("assets/A.hasset")).toBe(false);
    expect(await inner.exists("assets/B.hasset")).toBe(true);
  });

  it("keeps a file whose write fails pending and reports it", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/A.hasset", bytes(1));
    storage.stage("assets/B.hasset", bytes(2));
    const failure = new Error("disk full");
    const write = inner.writeBinary.bind(inner);
    vi.spyOn(inner, "writeBinary").mockImplementation((path, data) =>
      path === "assets/A.hasset" ? Promise.reject(failure) : write(path, data));

    const result = await storage.flush();

    expect(result).toEqual({
      written: ["assets/B.hasset"],
      revisions: [{ path: "assets/B.hasset", pending: expect.stringMatching(/^pending:/), revision: expect.not.stringMatching(/^pending:/) }],
      failed: [{ path: "assets/A.hasset", error: failure }],
    });
    expect(storage.pendingPaths()).toEqual(["assets/A.hasset"]);
    expect(await storage.readBinary("assets/A.hasset")).toEqual(bytes(1));
  });

  it("discard drops pending files without writing anything", async () => {
    const { inner, storage } = await setup();
    storage.stage("assets/A.hasset", bytes(1));
    storage.stage("assets/Folder/B.hasset", bytes(2));
    storage.stage("assets/C.hasset", bytes(3));

    storage.discard(["assets/A.hasset", "assets/Folder"]);
    expect(storage.pendingPaths()).toEqual(["assets/C.hasset"]);
    storage.discard();
    expect(storage.pendingPaths()).toEqual([]);
    expect(await inner.readdir("assets")).toEqual([expect.objectContaining({ name: "Saved.hasset" })]);
  });

  it("reports changes to the pending set", async () => {
    const { storage } = await setup();
    const listener = vi.fn();
    const unsubscribe = storage.subscribe(listener);

    storage.stage("assets/A.hasset", bytes(1));
    expect(listener).toHaveBeenCalledTimes(1);
    // New bytes for a path already pending leave the set as it was.
    await storage.writeBinary("assets/A.hasset", bytes(2));
    expect(listener).toHaveBeenCalledTimes(1);
    await storage.flush();
    expect(listener).toHaveBeenCalledTimes(2);
    storage.stage("assets/B.hasset", bytes(1));
    storage.discard();
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    storage.stage("assets/C.hasset", bytes(1));
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it("drops everything pending when the project folder is released", async () => {
    const { storage } = await setup();
    storage.stage("assets/A.hasset", bytes(1));

    await storage.releaseFolder();

    expect(storage.pendingPaths()).toEqual([]);
  });
});
