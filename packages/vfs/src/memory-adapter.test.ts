import { afterEach, describe, expect, it } from "vitest";
import { MemoryStorageAdapter } from "./memory-adapter";
import { expectConditionalWrites } from "./test-support/conditional-write-contract";

describe("memory storage adapter", () => {
  afterEach(async () => {
    /* each test creates its own adapter */
  });

  it("round-trips binary and text", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Demo.hproject");
    const bytes = new Uint8Array([1, 2, 3, 255]);
    await storage.writeBinary("assets/tex.bin", bytes);
    expect(await storage.readBinary("assets/tex.bin")).toEqual(bytes);
    await storage.writeText("project.json", '{"ok":true}');
    expect(await storage.readText("project.json")).toBe('{"ok":true}');
  });

  it("supports remove, stat, and listProjects", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("A.hproject");
    await storage.writeText("a.txt", "x");
    expect((await storage.stat("a.txt")).size).toBe(1);
    await storage.remove("a.txt");
    expect(await storage.exists("a.txt")).toBe(false);
    const listed = await storage.listProjects();
    expect(listed.some((p) => p.name === "A.hproject")).toBe(true);
  });

  it("keeps returned ranges independent and invalidates equal-sized writes", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Ranges");
    await storage.writeBinary("asset", new Uint8Array([1, 2, 3, 4]));
    const selected = await storage.readBinaryRange("asset", 1, 2);
    expect(selected.bytes).toEqual(new Uint8Array([2, 3]));
    selected.bytes.fill(0);
    expect((await storage.readBinaryRange("asset", 1, 2, selected.revision)).bytes).toEqual(new Uint8Array([2, 3]));
    await storage.writeBinary("asset", new Uint8Array([5, 6, 7, 8]));
    await expect(storage.readBinaryRange("asset", 1, 2, selected.revision)).rejects.toThrow(/revision/i);
    // Also when the new file is too short for the range, so a reader knows to start over.
    await storage.writeBinary("asset", new Uint8Array([9]));
    await expect(storage.readBinaryRange("asset", 1, 2, selected.revision)).rejects.toThrow(/revision/i);
    await expect(storage.readBinaryRange("asset", Number.MAX_SAFE_INTEGER, 1)).rejects.toThrow(/range/i);
    expect(storage.getReadMetrics()).toMatchObject({ actualBytesRead: 4, fullReads: 0 });
  });

  it("returns each write's revision and replaces only the revision a conditional write names", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Writes");
    await expectConditionalWrites(storage);
  });

  it("refuses to replace a directory with a file or to leave the project", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Paths");
    await storage.writeText("assets/hero.hasset", "hero");
    await expect(storage.writeText("assets", "file")).rejects.toThrow(/directory/);
    expect(await storage.readText("assets/hero.hasset")).toBe("hero");
    await expect(storage.writeText("assets/../escape.json", "{}")).rejects.toThrow(/escapes project root/);
    expect(await storage.readdir(".")).toEqual([expect.objectContaining({ name: "assets", isDir: true })]);
  });

  it("releases the current folder", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder("X.hproject");
    expect(storage.getCurrentFolder()).not.toBeNull();
    await storage.releaseFolder();
    expect(storage.getCurrentFolder()).toBeNull();
  });

  it("deleteProject drops the root so a rebind does not keep old files", async () => {
    const storage = new MemoryStorageAdapter("opfs");
    const handle = await storage.pickProjectFolder("Game");
    await storage.writeText("project.json", '{"old":true}');
    await storage.deleteProject(handle);
    expect(await storage.listProjects()).toEqual([]);
    expect(storage.getCurrentFolder()).toBeNull();
    await storage.openKnownFolder(handle);
    expect(await storage.exists("project.json")).toBe(false);
  });
});
