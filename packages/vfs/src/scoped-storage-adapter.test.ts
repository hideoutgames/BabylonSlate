import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BabylonSlateScopedStoragePlugin } from "./capacitor-scoped-storage";
import type { ProjectStorageReader } from "@haptic/core";
import { isStorageWriteConflict, SourceRevisionChangedError } from "@haptic/core";
import { ScopedStorageAdapter } from "./scoped-storage-adapter";
import { createMountedProjectStorage } from "./mounted-storage";

const prefs = new Map<string, string>();

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({
      value: prefs.get(key) ?? null,
    })),
    set: vi.fn(
      async ({ key, value }: { key: string; value: string }) => {
        prefs.set(key, value);
      },
    ),
    remove: vi.fn(async ({ key }: { key: string }) => {
      prefs.delete(key);
    }),
  },
}));

function createMockPlugin(): BabylonSlateScopedStoragePlugin {
  return {
    pickFolder: vi.fn(),
    openFolder: vi.fn(),
    releaseFolder: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn(),
    readFileRange: vi.fn(),
    writeFile: vi.fn(),
    mkdir: vi.fn(),
    deleteFile: vi.fn(),
    rmdir: vi.fn(),
    readdir: vi.fn(),
    stat: vi.fn(),
    exists: vi.fn(),
  } as unknown as BabylonSlateScopedStoragePlugin;
}

describe("ScopedStorageAdapter", () => {
  beforeEach(() => {
    prefs.clear();
  });

  it("validates native range responses and keeps scan read accounting on the owning adapter", async () => {
    const plugin = createMockPlugin();
    plugin.beginReadScope = vi.fn().mockResolvedValue({ readScope: "scan" });
    plugin.endReadScope = vi.fn().mockResolvedValue(undefined);
    vi.mocked(plugin.pickFolder).mockResolvedValue({ folder: { id: "folder", name: "Game", supportsReadScope: true } });
    vi.mocked(plugin.readFileRange).mockResolvedValue({ data: btoa("ab"), totalSize: 1024, revision: "one", actualBytesRead: 2 });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.pickProjectFolder();
    const selected = await adapter.withReadScope(reader => reader.readBinaryRange("large.hasset", 10, 2));
    expect(selected.bytes).toEqual(new Uint8Array([97, 98]));
    expect(adapter.getReadMetrics()).toMatchObject({ actualBytesRead: 2, rangeReads: 1, fullReads: 0 });
    const mounted = createMountedProjectStorage([{ path: "plugin", storage: adapter, sourcePath: "" }]);
    await expect(mounted.readBinaryRange("plugin/large.hasset", 10, 2, "old")).rejects.toBeInstanceOf(SourceRevisionChangedError);
    vi.mocked(plugin.readFileRange).mockResolvedValue({ data: btoa("a"), totalSize: 1024, revision: "one", actualBytesRead: 1 });
    await expect(mounted.readBinaryRange("plugin/large.hasset", 10, 2)).rejects.toThrow(/range response/i);
    vi.mocked(plugin.readFileRange).mockRejectedValue({ code: "NOT_FOUND", data: { actualBytesRead: 1 } });
    await expect(mounted.readBinaryRange("plugin/large.hasset", 10, 2)).rejects.toThrow(/not found/i);
    expect(adapter.getReadMetrics().actualBytesRead).toBe(6);
    expect(mounted.getReadMetrics!()).toMatchObject({ actualBytesRead: 4, rangeReads: 3 });
    expect(plugin.readFile).not.toHaveBeenCalled();
  });

  it("classifies native revision invalidation without treating unrelated failures as retryable", async () => {
    const plugin = createMockPlugin();
    vi.mocked(plugin.pickFolder).mockResolvedValue({ folder: { id: "folder", name: "Game" } });
    vi.mocked(plugin.readFileRange).mockRejectedValue({ code: "REVISION_CHANGED", data: { actualBytesRead: 3 } });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.pickProjectFolder();
    await expect(adapter.readBinaryRange("asset.hasset", 0, 4)).rejects.toBeInstanceOf(SourceRevisionChangedError);
    const unrelated = Object.assign(new Error("Source revision changed"), { code: "UNREACHABLE" });
    vi.mocked(plugin.readFileRange).mockRejectedValue(unrelated);
    await expect(adapter.readBinaryRange("asset.hasset", 0, 4)).rejects.toBe(unrelated);
    expect(adapter.getReadMetrics()).toMatchObject({ rangeReads: 2, actualBytesRead: 3, fullReads: 0 });
    expect(await adapter.needsReconnect()).toBe(false);
  });

  it("isolates concurrent read scopes, closes failed scans and keeps ordinary reads uncached", async () => {
    const plugin = createMockPlugin();
    plugin.beginReadScope = vi.fn()
      .mockResolvedValueOnce({ readScope: "scan-one" })
      .mockResolvedValueOnce({ readScope: "scan-two" });
    plugin.endReadScope = vi.fn().mockResolvedValue(undefined);
    vi.mocked(plugin.pickFolder).mockResolvedValue({ folder: { id: "folder", name: "Game", supportsReadScope: true } });
    vi.mocked(plugin.readFile).mockImplementation(async ({ path, readScope }) => ({ data: `${path}:${readScope ?? "ordinary"}` }));
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.pickProjectFolder();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let escaped: ProjectStorageReader | undefined;
    const first = adapter.withReadScope(async (reader) => {
      escaped = reader;
      await gate;
      return reader.readText("one.txt");
    });
    try {
      await expect(adapter.withReadScope(async (reader) => {
        expect(await reader.readText("two.txt")).toBe("two.txt:scan-two");
        throw new Error("Scan failed");
      })).rejects.toThrow("Scan failed");
      expect(await adapter.readText("plain.txt")).toBe("plain.txt:ordinary");
      expect(plugin.endReadScope).toHaveBeenCalledWith({ readScope: "scan-two" });
    } finally { release(); }
    expect(await first).toBe("one.txt:scan-one");
    expect(plugin.endReadScope).toHaveBeenCalledWith({ readScope: "scan-one" });
    await expect(escaped!.readText("one.txt")).rejects.toThrow("Read scope is closed");
  });

  it("uses ordinary reads on hosts without native read scopes", async () => {
    const plugin = createMockPlugin();
    vi.mocked(plugin.pickFolder).mockResolvedValue({ folder: { id: "folder", name: "Game" } });
    vi.mocked(plugin.readFile).mockResolvedValue({ data: "content" });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.pickProjectFolder();
    expect(await adapter.withReadScope((reader) => reader.readText("file.txt"))).toBe("content");
    expect(plugin.readFile).toHaveBeenCalledWith({ folder: "folder", path: "file.txt", encoding: "utf8" });
  });

  it("loads a persisted folder on init", async () => {
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "folder-1", name: "My Game" }),
    );
    const plugin = createMockPlugin();
    const adapter = new ScopedStorageAdapter(plugin);

    await adapter.init();

    expect(adapter.getCurrentFolder()).toEqual({
      id: "folder-1",
      name: "My Game",
      tier: "external",
    });
    expect(plugin.openFolder).not.toHaveBeenCalled();
  });

  it("picks a folder and stores a stable folder handle", async () => {
    const plugin = createMockPlugin();
    vi.mocked(plugin.pickFolder).mockResolvedValue({
      folder: { id: "uuid-2", name: "World" },
    });
    const adapter = new ScopedStorageAdapter(plugin);

    const handle = await adapter.pickProjectFolder();

    expect(handle).toEqual({
      id: "uuid-2",
      name: "World",
      tier: "external",
    });
    expect(prefs.get("haptic:scoped-folder")).toBe(
      JSON.stringify({ id: "uuid-2", name: "World" }),
    );
    expect(adapter.getCurrentFolder()).toEqual(handle);
  });

  it("ends the native folder access when the folder is released", async () => {
    const plugin = createMockPlugin();
    vi.mocked(plugin.pickFolder).mockResolvedValue({ folder: { id: "uuid-2", name: "World" } });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.pickProjectFolder();

    await adapter.releaseFolder();
    await adapter.releaseFolder();

    expect(plugin.releaseFolder).toHaveBeenCalledTimes(1);
    expect(plugin.releaseFolder).toHaveBeenCalledWith({ folder: "uuid-2" });
    expect(adapter.getCurrentFolder()).toBeNull();
    expect(prefs.has("haptic:scoped-folder")).toBe(false);
  });

  it("retains the failed recent folder as the reconnect target", async () => {
    prefs.set("haptic:scoped-folder", JSON.stringify({ id: "previous", name: "Previous" }));
    const plugin = createMockPlugin();
    vi.mocked(plugin.openFolder).mockRejectedValue({ code: "NOT_FOUND" });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();
    await expect(adapter.openKnownFolder({ id: "missing", name: "Cloud", tier: "external" })).rejects.toThrow(/reconnect/i);
    expect(adapter.getCurrentFolder()?.id).toBe("missing");
    expect(await adapter.needsReconnect()).toBe(true);
    await expect(adapter.writeText("project.json", "unsafe")).rejects.toThrow(/reconnect/i);
  });

  it("keeps the expired folder and reconnect action when a picked replacement fails validation", async () => {
    prefs.set("haptic:scoped-folder", JSON.stringify({ id: "original", name: "Cloud" }));
    prefs.set("haptic:scoped-stale", "1");
    const plugin = createMockPlugin();
    vi.mocked(plugin.pickFolder).mockResolvedValue({ folder: { id: "empty", name: "Empty" } });
    vi.mocked(plugin.exists).mockResolvedValue({ exists: false, isDirectory: false });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();
    await expect(adapter.reconnectFolder(async (candidate) => {
      if (!(await candidate.exists("project.json"))) throw new Error("No project in selected folder");
    })).rejects.toThrow("No project");
    expect(adapter.getCurrentFolder()?.id).toBe("original");
    expect(await adapter.needsReconnect()).toBe(true);
    expect(JSON.parse(prefs.get("haptic:scoped-folder")!).id).toBe("original");
    expect(plugin.exists).toHaveBeenCalledWith({ folder: "empty", path: "project.json" });
  });

  it.each(["{broken", "null", '{"id":42}', '{"name":"Game"}'])("ignores malformed persisted folder data: %s", async (value) => {
    prefs.set("haptic:scoped-folder", value);
    const adapter = new ScopedStorageAdapter(createMockPlugin());
    await adapter.init();
    expect(adapter.getCurrentFolder()).toBeNull();
  });

  it("throws CANCELLED when picking is cancelled", async () => {
    const plugin = createMockPlugin();
    vi.mocked(plugin.pickFolder).mockRejectedValue({ code: "CANCELLED" });
    const adapter = new ScopedStorageAdapter(plugin);

    await expect(adapter.pickProjectFolder()).rejects.toEqual({
      code: "CANCELLED",
    });
  });

  it("opens a known external folder and clears stale state", async () => {
    prefs.set(
      "haptic:scoped-stale",
      "1",
    );
    const plugin = createMockPlugin();
    vi.mocked(plugin.openFolder).mockResolvedValue({
      folder: { id: "uuid-3", name: "Reopened" },
    });
    const adapter = new ScopedStorageAdapter(plugin);

    const handle = await adapter.openKnownFolder({
      id: "uuid-3",
      name: "Old",
      tier: "external",
    });

    expect(plugin.openFolder).toHaveBeenCalledWith({ id: "uuid-3" });
    expect(handle).toEqual({
      id: "uuid-3",
      name: "Reopened",
      tier: "external",
    });
    expect(adapter.getCurrentFolder()).toEqual(handle);
    await expect(adapter.needsReconnect()).resolves.toBe(false);
  });

  it("reads text from the current external folder", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-4", name: "Game" }),
    );
    vi.mocked(plugin.readFile).mockResolvedValue({ data: "hello" });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    const text = await adapter.readText("notes.txt");

    expect(text).toBe("hello");
    expect(plugin.readFile).toHaveBeenCalledWith({
      folder: "uuid-4",
      path: "notes.txt",
      encoding: "utf8",
    });
  });

  it("writes text to the current external folder", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-5", name: "Game" }),
    );
    vi.mocked(plugin.writeFile).mockResolvedValue(undefined);
    vi.mocked(plugin.readFileRange).mockResolvedValue({ data: "", totalSize: 5, revision: "r1", actualBytesRead: 0 });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    // Another app saved the file since revision r0: checked before the native write, nothing is written.
    await expect(adapter.writeText("notes.txt", "mine", { expectedRevision: "r0" })).rejects.toSatisfy(isStorageWriteConflict);
    expect(plugin.writeFile).not.toHaveBeenCalled();

    expect(await adapter.writeText("notes.txt", "hello", { expectedRevision: "r1" })).toEqual({ revision: "r1" });
    expect(plugin.writeFile).toHaveBeenCalledWith({
      folder: "uuid-5",
      path: "notes.txt",
      data: "hello",
      encoding: "utf8",
    });
  });

  it("reads and writes binary as base64", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-6", name: "Game" }),
    );
    const bytes = new Uint8Array([0x00, 0x7f, 0xff]);
    vi.mocked(plugin.readFile).mockResolvedValue({
      data: btoa(String.fromCharCode(...bytes)),
    });
    vi.mocked(plugin.writeFile).mockResolvedValue(undefined);
    vi.mocked(plugin.readFileRange).mockResolvedValue({ data: "", totalSize: 3, revision: "r1", actualBytesRead: 0 });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await adapter.writeBinary("data.bin", bytes);
    const read = await adapter.readBinary("data.bin");

    expect(read).toEqual(bytes);
    expect(plugin.writeFile).toHaveBeenCalledWith({
      folder: "uuid-6",
      path: "data.bin",
      data: btoa(String.fromCharCode(...bytes)),
      encoding: "base64",
    });
    expect(plugin.readFile).toHaveBeenCalledWith({
      folder: "uuid-6",
      path: "data.bin",
      encoding: "base64",
    });
  });

  it("lists entries from the plugin, maps isDir and leaves out staged replacements", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-7", name: "Game" }),
    );
    vi.mocked(plugin.readdir).mockResolvedValue({
      entries: [
        { name: "assets", isDir: true },
        { name: ".haptic-0f8e2a4c-6b1d-4e3f-9a7b-2c5d8e1f4a6b.tmp", isDir: false, size: 3 },
        { name: "main.ts", isDir: false, size: 12, mtime: 1_700_000_000_000 },
      ],
    });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    const entries = await adapter.readdir("src");

    expect(entries).toEqual([
      { name: "assets", isDir: true, size: null, mtime: null },
      {
        name: "main.ts",
        isDir: false,
        size: 12,
        mtime: 1_700_000_000_000,
      },
    ]);
  });

  it("lists the project root with the portable dot spelling used by project exports", async () => {
    const plugin = createMockPlugin();
    prefs.set("haptic:scoped-folder", JSON.stringify({ id: "export-root", name: "Game" }));
    vi.mocked(plugin.readdir).mockImplementation(async ({ path }) => {
      if (path !== "") throw new Error("Wrong native root path");
      return { entries: [{ name: "project.json", isDir: false, size: 2 }] };
    });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();
    expect((await adapter.readdir(".")).map((entry) => entry.name)).toEqual(["project.json"]);
  });

  it("maps NOT_FOUND plugin errors to a clear file message", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-8", name: "Game" }),
    );
    vi.mocked(plugin.readFile).mockRejectedValue({
      code: "NOT_FOUND",
      message: "missing",
    });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await expect(adapter.readText("gone.txt")).rejects.toThrow(
      "File not found: gone.txt",
    );
  });

  it("marks the folder stale and persists the flag on STALE", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-9", name: "Game" }),
    );
    vi.mocked(plugin.readFile).mockRejectedValue({
      code: "STALE",
      message: "bookmark stale",
    });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await expect(adapter.readText("x")).rejects.toEqual({
      code: "STALE",
      message: "bookmark stale",
    });
    await expect(adapter.needsReconnect()).resolves.toBe(true);
    expect(prefs.get("haptic:scoped-stale")).toBe("1");
  });

  it("marks the folder stale when native security-scoped access is revoked", async () => {
    const plugin = createMockPlugin();
    prefs.set("haptic:scoped-folder", JSON.stringify({ id: "uuid-revoked", name: "Game" }));
    vi.mocked(plugin.readFile).mockRejectedValue({ code: "ACCESS_REVOKED", message: "access revoked" });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await expect(adapter.readText("x")).rejects.toMatchObject({ code: "ACCESS_REVOKED" });
    await expect(adapter.needsReconnect()).resolves.toBe(true);
    expect(prefs.get("haptic:scoped-stale")).toBe("1");
  });

  it("rejects project-root mutation and traversal before invoking the plugin", async () => {
    const plugin = createMockPlugin();
    prefs.set("haptic:scoped-folder", JSON.stringify({ id: "uuid-paths", name: "Game" }));
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await expect(adapter.remove("")).rejects.toThrow("project root");
    await expect(adapter.readText("../outside.txt")).rejects.toThrow("escapes project root");
    await expect(adapter.writeText("audio\\song.wav", "x")).rejects.toThrow("backslash");
    expect(plugin.deleteFile).not.toHaveBeenCalled();
    expect(plugin.readFile).not.toHaveBeenCalled();
    expect(plugin.writeFile).not.toHaveBeenCalled();
  });

  it("removes files with deleteFile and directories with rmdir", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-10", name: "Game" }),
    );
    vi.mocked(plugin.exists)
      .mockResolvedValueOnce({ exists: true, isDirectory: false })
      .mockResolvedValueOnce({ exists: true, isDirectory: true })
      .mockResolvedValueOnce({ exists: true, isDirectory: false });
    vi.mocked(plugin.deleteFile).mockResolvedValue(undefined);
    vi.mocked(plugin.rmdir).mockResolvedValue(undefined);
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await adapter.remove("file.txt");
    await adapter.remove("dir");

    expect(plugin.deleteFile).toHaveBeenCalledWith({
      folder: "uuid-10",
      path: "file.txt",
    });
    expect(plugin.rmdir).toHaveBeenCalledWith({
      folder: "uuid-10",
      path: "dir",
      recursive: true,
    });
  });

  it("throws a plain message when removing a missing path", async () => {
    const plugin = createMockPlugin();
    prefs.set(
      "haptic:scoped-folder",
      JSON.stringify({ id: "uuid-11", name: "Game" }),
    );
    vi.mocked(plugin.exists).mockResolvedValue({
      exists: false,
      isDirectory: false,
    });
    const adapter = new ScopedStorageAdapter(plugin);
    await adapter.init();

    await expect(adapter.remove("missing")).rejects.toThrow(
      "File not found: missing",
    );
  });
});
