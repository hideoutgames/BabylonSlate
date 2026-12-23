import { beforeEach, describe, expect, it, vi } from "vitest";
import { isStorageNotFound, isStorageWriteConflict, SourceRevisionChangedError } from "@haptic/core";
import { ElectronLibraryStorageAdapter, ElectronStorageAdapter } from "./electron-storage-adapter";
import type { ElectronLibraryBridge, ElectronProjectBridge } from "./platform";
import { createMountedProjectStorage } from "./mounted-storage";

function fakeProjectBridge(): ElectronProjectBridge {
  const files = new Map<string, Uint8Array>();
  let folder: { id: string; name: string; tier: "documents" } | null = null;
  return {
    pickProjectFolder: vi.fn(async () => {
      folder = { id: "electron:/tmp/picked", name: "Picked", tier: "documents" };
      return folder;
    }),
    openDocumentsProject: vi.fn(async (name: string) => {
      folder = { id: `electron:/docs/${name}`, name, tier: "documents" };
      return folder;
    }),
    openKnownFolder: vi.fn(async (handle) => {
      folder = { id: handle.id, name: handle.name, tier: "documents" };
      return folder;
    }),
    pickRelocation: vi.fn(async () => ({ manifest: '{"guid":"same"}' })),
    commitRelocation: vi.fn(async () => {
      folder = { id: "electron:/moved/Game", name: "Game", tier: "documents" };
      return folder;
    }),
    listProjects: vi.fn(async () => (folder ? [folder] : [])),
    readStoredManifest: vi.fn(async () => "{}"),
    deleteProject: vi.fn(async () => {}),
    releaseFolder: vi.fn(async () => {
      folder = null;
    }),
    readBinary: vi.fn(async (path: string) => {
      const bytes = files.get(path);
      if (!bytes) throw new Error(`missing ${path}`);
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
    }),
    readBinaryRange: vi.fn(async (path, offset, length) => {
      const bytes = files.get(path);
      if (!bytes) throw new Error(`missing ${path}`);
      return { bytes: bytes.slice(offset, offset + length).buffer, totalSize: bytes.length, revision: "1", actualBytesRead: length };
    }),
    writeBinary: vi.fn(async (path: string, data: ArrayBuffer) => {
      files.set(path, new Uint8Array(data));
      return { revision: "written" };
    }),
    exists: vi.fn(async (path: string) => files.has(path)),
    readdir: vi.fn(async () => []),
    listStagedWrites: vi.fn(async () => []),
    mkdir: vi.fn(async () => {}),
    remove: vi.fn(async (path: string) => {
      files.delete(path);
    }),
    stat: vi.fn(async () => ({ isDir: false, size: 0, mtime: 0 })),
  };
}

describe("ElectronStorageAdapter", () => {
  beforeEach(() => {
    delete (globalThis as { haptic?: unknown }).haptic;
  });

  it("Choose Folder… shows the check only the picked project.json, and binds the folder only once the check passes", async () => {
    const bridge = fakeProjectBridge();
    const storage = new ElectronStorageAdapter(bridge);
    await storage.openDocumentsProject("Game");
    const seen: Array<[boolean, string, boolean]> = [];
    const handle = await storage.reconnectFolder(async (candidate) => {
      seen.push([await candidate.exists("project.json"), await candidate.readText("project.json"), await candidate.exists("assets")]);
      // Nothing else of the unbound folder can be read or written.
      await expect(candidate.readBinary("assets/Hero.hasset")).rejects.toThrow("Only the picked folder's project.json");
      await expect(candidate.writeText("project.json", "{}")).rejects.toThrow("Only the picked folder's project.json");
    });
    expect(seen).toEqual([[true, '{"guid":"same"}', false]]);
    expect(bridge.commitRelocation).toHaveBeenCalledTimes(1);
    expect(handle.id).toBe("electron:/moved/Game");
    expect(storage.getCurrentFolder()?.id).toBe("electron:/moved/Game");
  });

  it("Choose Folder… binds nothing when the check refuses the picked folder, or the folder holds no project.json", async () => {
    const bridge = fakeProjectBridge();
    const storage = new ElectronStorageAdapter(bridge);
    await storage.openDocumentsProject("Game");
    await expect(storage.reconnectFolder(async () => { throw new Error("That folder holds a different project."); }))
      .rejects.toThrow("That folder holds a different project.");
    vi.mocked(bridge.pickRelocation).mockResolvedValueOnce({ manifest: null });
    await expect(storage.reconnectFolder(async (candidate) => {
      expect(await candidate.exists("project.json")).toBe(false);
      expect(isStorageNotFound(await candidate.readText("project.json").catch((error: unknown) => error))).toBe(true);
      throw new Error("That folder holds no Haptic project.");
    })).rejects.toThrow("no Haptic project");
    expect(bridge.commitRelocation).not.toHaveBeenCalled();
    expect(storage.getCurrentFolder()?.id).toBe("electron:/docs/Game");
  });

  it("round-trips project files through the preload bridge", async () => {
    const bridge = fakeProjectBridge();
    const storage = new ElectronStorageAdapter(bridge);
    const handle = await storage.openDocumentsProject("Game.hproject");
    expect(handle.name).toBe("Game.hproject");
    await storage.writeBinary("assets/a.bin", new Uint8Array([1, 2, 3]));
    expect(await storage.readBinary("assets/a.bin")).toEqual(new Uint8Array([1, 2, 3]));
    expect(await storage.exists("assets/a.bin")).toBe(true);
    await storage.releaseFolder();
    expect(storage.getCurrentFolder()).toBeNull();
  });

  it("hands IPC a whole array's own buffer and copies only a slice of a larger one", async () => {
    const bridge = fakeProjectBridge();
    const storage = new ElectronStorageAdapter(bridge);
    await storage.openDocumentsProject("Game");
    const whole = new Uint8Array([1, 2, 3]);
    await storage.writeBinary("whole.bin", whole);
    expect(vi.mocked(bridge.writeBinary).mock.calls[0]![1]).toBe(whole.buffer);

    const backing = new Uint8Array([9, 4, 5, 9]);
    await storage.writeBinary("slice.bin", backing.subarray(1, 3));
    const sent = vi.mocked(bridge.writeBinary).mock.calls[1]![1];
    expect(sent).not.toBe(backing.buffer);
    expect(new Uint8Array(sent)).toEqual(new Uint8Array([4, 5]));
  });

  it("sends a conditional write's revision to main and restores main's write conflict", async () => {
    const bridge = fakeProjectBridge();
    const storage = new ElectronStorageAdapter(bridge);
    await storage.openDocumentsProject("Game");
    expect(await storage.writeText("Mover.ts", "a", { expectedRevision: "seen" })).toEqual({ revision: "written" });
    expect(vi.mocked(bridge.writeBinary).mock.calls[0]![2]).toBe("seen");
    await storage.writeText("New.ts", "b", { expectedRevision: null });
    expect(vi.mocked(bridge.writeBinary).mock.calls[1]![2]).toBeNull();
    await storage.writeText("Plain.ts", "c");
    expect(vi.mocked(bridge.writeBinary).mock.calls[2]![2]).toBeUndefined();

    vi.mocked(bridge.writeBinary).mockRejectedValueOnce(new Error(
      "Error invoking remote method 'project:writeBinary': StorageWriteConflictError: File changed on disk: Mover.ts"));
    const error = await storage.writeText("Mover.ts", "d", { expectedRevision: "seen" }).catch((failure: unknown) => failure);
    expect(isStorageWriteConflict(error)).toBe(true);
    expect((error as Error).message).toBe("File changed on disk: Mover.ts");
  });

  it("deletes through main and forgets only a deleted bound folder", async () => {
    const bridge = fakeProjectBridge();
    const storage = new ElectronStorageAdapter(bridge);
    const game = await storage.openDocumentsProject("Game");
    await storage.deleteProject({ id: "electron:/docs/Other", name: "Other", tier: "documents" });
    expect(storage.getCurrentFolder()).toEqual(game);
    await storage.deleteProject(game);
    expect(bridge.deleteProject).toHaveBeenLastCalledWith(game);
    expect(storage.getCurrentFolder()).toBeNull();
  });

  it("shows main's delete refusal without Electron's invoke prefix", async () => {
    const bridge = fakeProjectBridge();
    vi.mocked(bridge.deleteProject).mockRejectedValue(new Error(
      "Error invoking remote method 'project:delete': Error: This project is open in another window. Close it there and try again.",
    ));
    const storage = new ElectronStorageAdapter(bridge);
    const game = await storage.openDocumentsProject("Game");
    const refused = await storage.deleteProject(game).catch((error: unknown) => error);
    expect((refused as Error).message).toBe("This project is open in another window. Close it there and try again.");
    expect(storage.getCurrentFolder()).toEqual(game);
  });

  it("accounts bytes discarded after native revision validation without publishing them", async () => {
    const bridge = fakeProjectBridge();
    vi.mocked(bridge.readBinaryRange).mockResolvedValue({ bytes: new ArrayBuffer(0), totalSize: 0, revision: "",
      actualBytesRead: 12, error: "Source revision changed", errorCode: "source-revision-changed" });
    const storage = new ElectronStorageAdapter(bridge);
    const mounted = createMountedProjectStorage([{ path: "plugin", storage, sourcePath: "" }]);
    await expect(mounted.readBinaryRange("plugin/asset.hasset", 0, 12)).rejects.toBeInstanceOf(SourceRevisionChangedError);
    expect(storage.getReadMetrics()).toMatchObject({ actualBytesRead: 12, rangeReads: 1, fullReads: 0 });
    expect(mounted.getReadMetrics!()).toMatchObject({ actualBytesRead: 12, rangeReads: 1, fullReads: 0 });
  });

  it.each(["File not found", "Source revision changed"])("does not classify an untyped native failure as retryable: %s", async (message) => {
    const bridge = fakeProjectBridge();
    vi.mocked(bridge.readBinaryRange).mockResolvedValue({
      bytes: new ArrayBuffer(0), totalSize: 0, revision: "", actualBytesRead: 0, error: message,
    });
    const storage = new ElectronStorageAdapter(bridge);
    const failure = await storage.readBinaryRange("asset.hasset", 0, 12).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(SourceRevisionChangedError);
    expect(failure).toMatchObject({ message });
    expect(storage.getReadMetrics()).toMatchObject({ actualBytesRead: 0, rangeReads: 1 });
  });

  /** Every project call and the channel it crosses; a bridge call missing here fails the typecheck. */
  const PROJECT_CALLS: Record<keyof ElectronProjectBridge, [channel: string, call: (storage: ElectronStorageAdapter) => Promise<unknown>]> = {
    pickProjectFolder: ["project:pickFolder", (storage) => storage.pickProjectFolder()],
    pickRelocation: ["project:pickRelocation", (storage) => storage.reconnectFolder()],
    commitRelocation: ["project:commitRelocation", (storage) => storage.reconnectFolder()],
    openDocumentsProject: ["project:openDocuments", (storage) => storage.openDocumentsProject("Game")],
    openKnownFolder: ["project:openKnown", (storage) => storage.openKnownFolder({ id: "node:/p/Game", name: "Game", tier: "external" })],
    listProjects: ["project:list", (storage) => storage.listProjects()],
    readStoredManifest: ["project:readStoredManifest", (storage) => storage.readStoredManifest({ id: "node:/p/Game", name: "Game", tier: "documents" })],
    deleteProject: ["project:delete", (storage) => storage.deleteProject({ id: "node:/p/Game", name: "Game", tier: "documents" })],
    releaseFolder: ["project:release", (storage) => storage.releaseFolder()],
    readBinary: ["project:readBinary", (storage) => storage.readBinary("a.hasset")],
    readBinaryRange: ["project:readBinaryRange", (storage) => storage.readBinaryRange("a.hasset", 0, 1)],
    writeBinary: ["project:writeBinary", (storage) => storage.writeBinary("a.hasset", new Uint8Array([1]))],
    exists: ["project:exists", (storage) => storage.exists("a.hasset")],
    readdir: ["project:readdir", (storage) => storage.readdir("assets")],
    listStagedWrites: ["project:listStagedWrites", (storage) => storage.listStagedWrites("assets")],
    mkdir: ["project:mkdir", (storage) => storage.mkdir("assets")],
    remove: ["project:remove", (storage) => storage.remove("a.hasset")],
    stat: ["project:stat", (storage) => storage.stat("a.hasset")],
  };

  it.each(Object.entries(PROJECT_CALLS))("%s restores what Electron strips from main's failure", async (method, [channel, call]) => {
    const bridge = fakeProjectBridge();
    /** Electron's renderer sees only this message for a rejected invoke. */
    const failure = async (thrown: string) => {
      vi.mocked(bridge[method as keyof ElectronProjectBridge] as () => Promise<unknown>)
        .mockRejectedValueOnce(new Error(`Error invoking remote method '${channel}': ${thrown}`));
      return call(new ElectronStorageAdapter(bridge)).catch((error: unknown) => error);
    };

    const missing = await failure("StorageNotFoundError: The project folder /p/Game is missing: it was deleted or moved outside Haptic.");
    expect(isStorageNotFound(missing)).toBe(true);
    expect(missing).toMatchObject({ message: "The project folder /p/Game is missing: it was deleted or moved outside Haptic." });

    const denied = await failure("Error: EACCES: permission denied, stat '/p/Game/project.json'");
    expect(isStorageNotFound(denied)).toBe(false);
    expect(denied).toMatchObject({ code: "EACCES", message: "EACCES: permission denied, stat '/p/Game/project.json'" });

    const plain = await failure("Error: This project is open in another window, which is now in front.");
    expect(plain).toBeInstanceOf(Error);
    expect(plain).toMatchObject({ message: "This project is open in another window, which is now in front." });
    expect(plain).not.toHaveProperty("code");
  });

  it.each([
    ["Error: EPERM: operation not permitted, rename '/p/.haptic-1.tmp' -> '/p/a.hasset'", "EPERM", "EPERM: operation not permitted, rename '/p/.haptic-1.tmp' -> '/p/a.hasset'"],
    ["Error: ENOENT: no such file or directory, open '/p/a.hasset'", "ENOENT", "ENOENT: no such file or directory, open '/p/a.hasset'"],
    ["Error: ENOSPC: no space left on device, write", "ENOSPC", "ENOSPC: no space left on device, write"],
    ["TypeError: Invalid desktop request", undefined, "Invalid desktop request"],
    ["Error: ERROR: the project, folder and files are busy", undefined, "ERROR: the project, folder and files are busy"],
    ["Error: Could not read EACCES: permission denied, stat '/p'", undefined, "Could not read EACCES: permission denied, stat '/p'"],
  ])("reads a system error's code only from Node's own message shape: %s", async (thrown, code, message) => {
    const bridge = fakeProjectBridge();
    vi.mocked(bridge.writeBinary).mockRejectedValueOnce(new Error(`Error invoking remote method 'project:writeBinary': ${thrown}`));
    const error = await new ElectronStorageAdapter(bridge).writeBinary("a.hasset", new Uint8Array([1])).catch((failure: unknown) => failure);
    expect(isStorageNotFound(error)).toBe(false);
    expect(error).toMatchObject({ message });
    expect((error as { code?: unknown }).code).toBe(code);
  });

  it("restores the code of a range read's failure, which main returns instead of rejecting", async () => {
    const bridge = fakeProjectBridge();
    vi.mocked(bridge.readBinaryRange).mockResolvedValue({ bytes: new ArrayBuffer(0), totalSize: 0, revision: "", actualBytesRead: 0,
      error: "EACCES: permission denied, open '/p/a.hasset'" });
    await expect(new ElectronStorageAdapter(bridge).readBinaryRange("a.hasset", 0, 1))
      .rejects.toMatchObject({ code: "EACCES", message: "EACCES: permission denied, open '/p/a.hasset'" });
  });
});

/** Main-process stand-in: one file tree per library scope. */
function fakeLibraryBridge(): ElectronLibraryBridge & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const key = (scope: string, path: string) => `${scope}/${path}`;
  return {
    files,
    readBinary: vi.fn(async (scope, path) => {
      const bytes = files.get(key(scope, path));
      if (!bytes) throw new Error(`Error invoking remote method 'library:readBinary': StorageNotFoundError: File not found: ${path}`);
      return bytes.slice().buffer;
    }),
    readBinaryRange: vi.fn(async (scope, path, offset, length) => {
      const bytes = files.get(key(scope, path))!;
      return { bytes: bytes.slice(offset, offset + length).buffer, totalSize: bytes.length, revision: "1", actualBytesRead: length };
    }),
    writeBinary: vi.fn(async (scope, path, data) => { files.set(key(scope, path), new Uint8Array(data)); return { revision: "written" }; }),
    exists: vi.fn(async (scope, path) => files.has(key(scope, path))),
    readdir: vi.fn(async () => []),
    mkdir: vi.fn(async () => {}),
    remove: vi.fn(async (scope, path) => { files.delete(key(scope, path)); }),
    stat: vi.fn(async () => ({ isDir: false, size: 0, mtime: 0 })),
  };
}

describe("ElectronLibraryStorageAdapter", () => {
  it("keeps each library's files in its own main-process scope", async () => {
    const bridge = fakeLibraryBridge();
    const templates = new ElectronLibraryStorageAdapter("__haptic_templates__", bridge);
    const plugins = new ElectronLibraryStorageAdapter("__haptic_engine_plugins__", bridge);
    expect(await templates.openDocumentsProject("__haptic_templates__")).toMatchObject({ name: "__haptic_templates__" });
    await templates.writeBinary("Starter.zip", new Uint8Array([1, 2, 3]));

    expect([...bridge.files.keys()]).toEqual(["__haptic_templates__/Starter.zip"]);
    expect(await templates.readBinary("Starter.zip")).toEqual(new Uint8Array([1, 2, 3]));
    expect((await templates.readBinaryRange("Starter.zip", 1, 2)).bytes).toEqual(new Uint8Array([2, 3]));
    expect(await plugins.exists("Starter.zip")).toBe(false);
    const missing = await plugins.readBinary("Starter.zip").catch((error: unknown) => error);
    expect(isStorageNotFound(missing)).toBe(true);
  });

  it("refuses project folder operations and other folder names", async () => {
    const bridge = fakeLibraryBridge();
    const storage = new ElectronLibraryStorageAdapter("__haptic_templates__", bridge);
    await expect(storage.openDocumentsProject("Game")).rejects.toThrow("cannot open, list or delete project folders");
    await expect(storage.pickProjectFolder()).rejects.toThrow("cannot open, list or delete project folders");
    await expect(storage.listProjects()).rejects.toThrow("cannot open, list or delete project folders");
    await expect(storage.openKnownFolder({ id: "node:/elsewhere", name: "Elsewhere", tier: "external" }))
      .rejects.toThrow("cannot open, list or delete project folders");
    await expect(storage.deleteProject({ id: "node:/projects/Game", name: "Game", tier: "documents" }))
      .rejects.toThrow("cannot open, list or delete project folders");
    expect(storage.getCurrentFolder()).toBeNull();
  });

  it("reports a missing desktop library bridge", async () => {
    const storage = new ElectronLibraryStorageAdapter("__haptic_templates__", null);
    await expect(storage.exists("Starter.zip")).rejects.toThrow("bridge is not installed");
  });
});
