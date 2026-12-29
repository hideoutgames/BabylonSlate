import { describe, expect, it, onTestFinished, vi } from "vitest";
import { MemoryStorageAdapter, PendingWriteStorage } from "@haptic/vfs";
import { encodeAssetDocument, decodeAssetDocument } from "./asset-document";
import { encodeHasset, readHassetHeader } from "./hasset";
import { SPECULATIVE_CATALOG_READ_BYTES } from "./payload-loader";
import { createVfsBlobStore } from "./blob-store";
import { projectContentRoot, type ContentRoot } from "./content-root";
import { encodeGlbJsonBin } from "./importers/glb-parse";
import { buildMinimalGlbFixture } from "./test-support/glb-fixtures";
import { importHasset } from "./importers/hasset";
import { EncodeQueue } from "./encode-queue";
import { AssetRegistry, createImportLinks, RegistryGenerationClock } from "./registry";
import { ThumbnailDecodeLru } from "./thumbnails";
import { SourceRevisionChangedError, StorageNotFoundError, type ProjectStorageReader, type StorageReadOptions } from "@haptic/core";
import { createFontPayload } from "./font-payload";

async function createStorage(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  return storage;
}

/** Case-preserving filesystem boundary, as on common Windows/macOS project volumes. */
class CaseInsensitiveStorage extends MemoryStorageAdapter {
  private async diskPath(path: string): Promise<string> {
    let resolved = "";
    for (const part of path.split("/").filter((part) => part && part !== ".")) {
      const entries = await super.readdir(resolved).catch(() => []);
      const name = entries.find((entry) => entry.name.toLowerCase() === part.toLowerCase())?.name ?? part;
      resolved = resolved ? `${resolved}/${name}` : name;
    }
    return resolved;
  }
  override async readBinary(path: string) { return super.readBinary(await this.diskPath(path)); }
  override async readBinaryRange(path: string, offset: number, length: number, revision?: string) { return super.readBinaryRange(await this.diskPath(path), offset, length, revision); }
  override async writeBinary(path: string, data: Uint8Array) { return super.writeBinary(await this.diskPath(path), data); }
  override async exists(path: string) { return super.exists(await this.diskPath(path)); }
  override async readdir(path: string) { return super.readdir(await this.diskPath(path)); }
  override async mkdir(path: string, recursive = true) { return super.mkdir(await this.diskPath(path), recursive); }
  override async remove(path: string) { return super.remove(await this.diskPath(path)); }
  override async stat(path: string) { return super.stat(await this.diskPath(path)); }
}

/** Every storage call from now on, by name: each costs milliseconds on disk, and more over a native bridge. */
function storageCalls(storage: MemoryStorageAdapter): string[] {
  const calls: string[] = [];
  for (const name of ["exists", "stat", "mkdir", "readdir", "readBinary", "readBinaryRange", "writeBinary", "remove"] as const) {
    const call = (storage[name] as (...args: unknown[]) => Promise<unknown>).bind(storage);
    vi.spyOn(storage, name).mockImplementation(((...args: unknown[]) => { calls.push(name); return call(...args); }) as never);
  }
  return calls;
}

const readHeader = {
  dependencyMetadataVersion: 1, requiredDependencies: [], requiredVariableNames: [], engineVersion: "0.0.0", version: 1,
  mode: "thin" as const, dependencies: [], parentClass: null, payload: {},
};

async function writeAsset(
  storage: MemoryStorageAdapter,
  path: string,
  options: {
    guid: string;
    type: string;
    name: string;
    dependencies?: string[];
    payloadBytes?: Uint8Array;
  },
): Promise<void> {
  const payload = options.payloadBytes ?? new Uint8Array([1, 2, 3, 4]);
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (dir) await storage.mkdir(dir, true);
  const bytes = await encodeHasset({
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [], requiredVariableNames: [],
      guid: options.guid,
      type: options.type,
      name: options.name,
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: options.dependencies ?? [],
      parentClass: null,
      payload: {},
    },
    chunks: [
      {
        id: "payload",
        kind: "payload",
        mime: "application/octet-stream",
        data: payload,
      },
    ],
  });
  await storage.writeBinary(path, bytes);
}

describe("AssetRegistry", () => {
  it("duplicates and renames data assets without changing entry identities, hierarchy, or sharing stored values", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await storage.writeBinary("assets/Item.datadefinition.hasset", await encodeAssetDocument({
      guid: "definition", type: "DataDefinition", name: "Item", version: 1,
      payload: { kind: "dataDefinition", fields: [{ id: "damage", name: "Damage", typeId: "float" }] },
    }));
    const payload = { kind: "dataTree", defaultDefinitionGuid: "definition", entries: [
      { id: "weapons", parentId: null, name: "Weapons", values: {} },
      { id: "sword", parentId: "weapons", name: "Sword", values: { Damage: 12 } },
    ] };
    await storage.writeBinary("assets/Items.datatree.hasset", await encodeAssetDocument({
      guid: "items", type: "DataTree", name: "Items", version: 1, payload,
    }, { dependencies: ["definition"] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const definition = await registry.duplicateAsset("definition", "project", "");
    expect(definition.path).toBe("assets/Item_2.datadefinition.hasset");
    const copy = await registry.duplicateAsset("items", "project", "");
    expect(copy.path).toBe("assets/Items_2.datatree.hasset");
    expect(copy.header.guid).not.toBe("items");
    const renamed = await registry.renameAsset(copy.header.guid, "Equipment");
    expect(renamed.path).toBe("assets/Equipment.datatree.hasset");
    await registry.deleteAsset("items");
    expect((await decodeAssetDocument(await storage.readBinary(renamed.path))).payload).toEqual(payload);
    expect(registry.showReferences("definition").inbound).toEqual([copy.header.guid]);
  });
  it("resolves a saved asset for concurrent readers while the save re-indexes it, and fails them only for a real change", async () => {
    const storage = await createStorage();
    const path = "assets/main.scene.hasset";
    await writeAsset(storage, path, { guid: "scene-1", type: "Scene", name: "Main", payloadBytes: new Uint8Array([1]) });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.getAssetLocator("scene-1");
    // Play saves the open Scene, then prepares it: its catalog reads (each with its own signal, so not shared) run while
    // the save's own re-index of the same bytes lands.
    await writeAsset(storage, path, { guid: "scene-1", type: "Scene", name: "Main", payloadBytes: new Uint8Array([1, 2]) });
    const signal = new AbortController().signal;
    const [first, second, reindexed] = await Promise.all([
      registry.getAssetLocator("scene-1", { signal }),
      registry.getAssetLocator("scene-1", { signal }),
      registry.reindexPath(path),
    ]);
    expect(second).toEqual(first);
    expect(reindexed?.locator).toEqual(first);
    // Indexing the same bytes again keeps the entry that readers hold.
    const entry = registry.getByGuid("scene-1");
    await registry.reindexPath(path);
    expect(registry.getByGuid("scene-1")).toBe(entry);
    // A real change under a read still fails it: the read's storage probe sees the bytes before another save, which
    // lands and is indexed before the read resumes.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const probe = storage.readBinaryRange.bind(storage);
    const spy = vi.spyOn(storage, "readBinaryRange").mockImplementationOnce(async (...args) => { const bytes = await probe(...args); await gate; return bytes; });
    const read = registry.getAssetLocator("scene-1", { signal });
    await writeAsset(storage, path, { guid: "scene-1", type: "Scene", name: "Renamed", payloadBytes: new Uint8Array([3]) });
    await registry.reindexPath(path);
    release();
    await expect(read).rejects.toBeInstanceOf(SourceRevisionChangedError);
    spy.mockRestore();
  });

  it("indexes the saved header when a save lands between a scan's header reads", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("SaveDuringScan");
    const path = "assets/Wood.hasset";
    // A header longer than the scan's first read, so the rest is a second read.
    const document = (name: string) => encodeHasset({
      header: {
        guid: "wood", type: "Material", name, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [],
        requiredDependencies: [], dependencyMetadataVersion: 1, payload: { note: "n".repeat(SPECULATIVE_CATALOG_READ_BYTES) },
      },
      chunks: [],
    });
    await storage.writeBinary(path, await document("Before"));
    const saved = await document("After saving");
    const read = storage.readBinaryRange.bind(storage);
    let saving = true;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (rangePath, offset, length, revision, options) => {
      if (rangePath === path && offset > 0 && saving) {
        saving = false;
        await storage.writeBinary(path, saved);
      }
      return read(rangePath, offset, length, revision, options);
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(saving).toBe(false);
    expect(registry.getByGuid("wood")?.header.name).toBe("After saving");
  });
  it.each(["rename", "move"])("preserves an asset after a case-only %s on a case-insensitive filesystem", async (operation) => {
    const storage = new CaseInsensitiveStorage();
    await storage.openDocumentsProject("CaseSensitiveNames");
    await storage.writeBinary("assets/Wood.hasset", await encodeAssetDocument({
      guid: "wood", type: "Material", name: "Wood", version: 1, payload: { roughness: 0.4 },
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    if (operation === "rename") await registry.renameAsset("wood", "wood");
    else await registry.moveAsset("wood", "project", "wood.hasset");
    expect((await storage.readdir("assets")).map((entry) => entry.name)).toEqual(["wood.hasset"]);
    expect((await decodeAssetDocument(await storage.readBinary("assets/wood.hasset"))).payload).toEqual({ roughness: 0.4 });
    const reopened = new AssetRegistry(storage);
    await reopened.mountRoot(projectContentRoot());
    expect(reopened.getByGuid("wood")?.path).toBe("assets/wood.hasset");
  });

  it("restores the original asset when a case-only rename cannot write its destination", async () => {
    const storage = new CaseInsensitiveStorage();
    await storage.openDocumentsProject("FailedRename");
    await writeAsset(storage, "assets/Wood.hasset", { guid: "wood", name: "Wood", type: "Material" });
    const original = await storage.readBinary("assets/Wood.hasset");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === "assets/wood.hasset") throw new Error("Disk full");
      return write(path, bytes);
    });
    await expect(registry.renameAsset("wood", "wood")).rejects.toThrow("Disk full");
    expect(await storage.readBinary("assets/Wood.hasset")).toEqual(original);
    expect(registry.getByGuid("wood")?.path).toBe("assets/Wood.hasset");
  });

  it.each(["case-only", "new-parent"])("moves unindexed files and empty folders along with assets (%s)", async (operation) => {
    const storage = new CaseInsensitiveStorage();
    await storage.openDocumentsProject("MoveTree");
    await writeAsset(storage, "assets/Source/wood.hasset", { guid: "wood", name: "wood", type: "Material" });
    await storage.writeText("assets/Source/source.png", "original input");
    await storage.writeText("assets/Source/.hidden", "sidecar");
    await storage.mkdir("assets/Source/empty/nested", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const parent = operation === "case-only" ? "" : "archive";
    await registry.moveFolder("project", "Source", parent, "source");
    const destination = `assets/${parent ? `${parent}/` : ""}source`;
    expect(await storage.readText(`${destination}/source.png`)).toBe("original input");
    expect(await storage.readText(`${destination}/.hidden`)).toBe("sidecar");
    expect((await storage.stat(`${destination}/empty/nested`)).isDir).toBe(true);
    expect(registry.getByGuid("wood")?.path).toBe(`${destination}/wood.hasset`);
    expect((await storage.readdir(`assets${parent ? `/${parent}` : ""}`)).map((entry) => entry.name)).toContain("source");
    const reopened = new AssetRegistry(storage);
    await reopened.mountRoot(projectContentRoot());
    expect(reopened.getByGuid("wood")?.path).toBe(`${destination}/wood.hasset`);
  });

  it("refuses a folder move into an aliased descendant on a case-insensitive volume", async () => {
    const storage = new CaseInsensitiveStorage();
    await storage.openDocumentsProject("RecursiveMove");
    await storage.writeText("assets/Source/source.png", "source");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await expect(registry.moveFolder("project", "Source", "source/nested")).rejects.toThrow("into itself");
    expect(await storage.readText("assets/Source/source.png")).toBe("source");
  });

  it("keeps a source folder intact if copying any unindexed file fails", async () => {
    const storage = await createStorage();
    await storage.writeText("assets/source/notes.txt", "important notes");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === "assets/moved/notes.txt") throw new Error("Disk full");
      return write(path, bytes);
    });
    await expect(registry.moveFolder("project", "source", "", "moved")).rejects.toThrow("Disk full");
    expect(await storage.readText("assets/source/notes.txt")).toBe("important notes");
    expect(await storage.exists("assets/moved")).toBe(false);
  });

  it("includes a creation already writing when a folder move is requested", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/source/existing.hasset", { guid: "existing", name: "existing", type: "Material" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    let entered!: () => void;
    let release!: () => void;
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === "assets/source/new.hasset") { entered(); await gate; }
      return write(path, bytes);
    });
    const creation = registry.createAsset("project", "source/new.hasset", {
      guid: "new", type: "Material", name: "new", version: 1, dependencies: [], payload: { roughness: 0.5 }, chunks: [],
    });
    await writing;
    const moving = registry.moveFolder("project", "source", "", "moved");
    release();
    await Promise.all([creation, moving]);
    expect(registry.getByGuid("new")?.path).toBe("assets/moved/new.hasset");
    expect(await storage.exists("assets/moved/new.hasset")).toBe(true);
    expect(await storage.exists("assets/source")).toBe(false);
  });

  it("creates an asset with one lookup and one write, and indexes it as a read of the file would", async () => {
    const storage = await createStorage();
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const calls = storageCalls(storage);
    const created = await registry.createAsset("project", "Fresh/Rock.hasset", {
      guid: "rock", type: "Material", name: "Rock", version: 1, dependencies: [], payload: { roughness: 0.5 }, chunks: [],
    });
    expect(calls).toEqual(["exists", "writeBinary"]);
    const read = new AssetRegistry(storage);
    await read.mountRoot(projectContentRoot());
    expect(created).toEqual(read.getByGuid("rock"));
  });

  it("indexes a save from its own bytes, never another program's write that followed it", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Rock.hasset", { guid: "rock", name: "Rock", type: "Material" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const encoded = (name: string) => encodeHasset({
      header: { ...readHeader, guid: "rock", type: "Material", name }, chunks: [],
    });
    const saved = await encoded("Saved");
    const written = await storage.writeBinary("assets/Rock.hasset", saved);
    await storage.writeBinary("assets/Rock.hasset", await encoded("Outside"));
    const calls = storageCalls(storage);
    const indexed = await registry.indexWrittenPath("assets/Rock.hasset", saved, written);
    expect(calls).toEqual([]);
    expect(indexed?.header.name).toBe("Saved");
    // The index names the write it is of, so a read finds that the file is not it any more.
    expect(indexed?.locator?.storageRevision).toBe(written.revision);
    expect((await registry.reindexPath("assets/Rock.hasset"))?.header.name).toBe("Outside");
    await storage.remove("assets/Rock.hasset");
    expect(await registry.reindexPath("assets/Rock.hasset")).toBeNull();
  });

  it("reads a save back where storage does not say what the write left, and never locates a new asset by a later stat", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Rock.hasset", { guid: "rock", name: "Rock", type: "Material" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const encoded = (name: string) => encodeHasset({
      header: { ...readHeader, guid: "rock", type: "Material", name }, chunks: [],
    });
    const saved = await encoded("Saved");
    const { revision } = await storage.writeBinary("assets/Rock.hasset", saved);
    await storage.writeBinary("assets/Rock.hasset", await encoded("Outside"));
    const indexed = await registry.indexWrittenPath("assets/Rock.hasset", saved, { revision });
    expect(indexed?.header.name).toBe("Outside");
    expect(indexed?.mtime).toBe((await storage.stat("assets/Rock.hasset")).mtime);

    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, data, options) => ({ revision: (await write(path, data, options)).revision }));
    const created = await registry.createAsset("project", "Pebble.hasset", {
      guid: "pebble", type: "Material", name: "Pebble", version: 1, dependencies: [], payload: {}, chunks: [],
    });
    expect(created.locator).toBeUndefined();
    expect(created.mtime).toBe((await storage.stat("assets/Pebble.hasset")).mtime);
  });

  it("reports a file storage has but cannot open, rather than dropping it as deleted", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Rock.hasset", { guid: "rock", name: "Rock", type: "Material" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    vi.spyOn(storage, "readBinaryRange").mockImplementation((path) => Promise.reject(new StorageNotFoundError(path)));
    await expect(registry.reindexPath("assets/Rock.hasset")).rejects.toThrow("File not found");
  });

  describe("unsaved new assets (pending creation)", () => {
    const material = (guid: string) => ({
      guid, type: "Material", name: guid, version: 1, dependencies: [], payload: { roughness: 0.25 }, chunks: [],
    });

    async function pendingRegistry() {
      const disk = await createStorage();
      await disk.mkdir("assets/Group", true);
      const storage = new PendingWriteStorage(disk);
      const registry = new AssetRegistry(storage, { pendingWrites: storage });
      await registry.mountRoot(projectContentRoot());
      const writes = vi.spyOn(disk, "writeBinary");
      return { disk, storage, registry, writes };
    }

    it("indexes the asset and reads it without writing a file", async () => {
      const { disk, registry, writes } = await pendingRegistry();

      const created = await registry.createAsset("project", "Group/Rock.hasset", material("rock"), { pending: true });

      expect(writes).not.toHaveBeenCalled();
      expect(await disk.exists("assets/Group/Rock.hasset")).toBe(false);
      expect(created.path).toBe("assets/Group/Rock.hasset");
      expect(registry.getByGuid("rock")?.path).toBe("assets/Group/Rock.hasset");
      expect(registry.isUnsaved("assets/Group/Rock.hasset")).toBe(true);
      expect((await registry.readAssetDocument("rock")).payload).toEqual({ roughness: 0.25 });
    });

    it("leaves a folder it needs uncreated until flushed, so discarding it leaves nothing", async () => {
      const { disk, storage, registry } = await pendingRegistry();
      await registry.createAsset("project", "Fresh/Rock.hasset", material("rock"), { pending: true });
      await registry.createAsset("project", "Other/Gem.hasset", material("gem"), { pending: true });

      expect(await disk.exists("assets/Fresh")).toBe(false);
      expect(await storage.exists("assets/Fresh")).toBe(true);
      storage.discard(["assets/Other/Gem.hasset"]);
      await storage.flush();

      expect(readHassetHeader(await disk.readBinary("assets/Fresh/Rock.hasset")).guid).toBe("rock");
      expect(await disk.exists("assets/Other")).toBe(false);
    });

    it("becomes an ordinary asset once flushed", async () => {
      const { disk, storage, registry } = await pendingRegistry();
      await registry.createAsset("project", "Rock.hasset", material("rock"), { pending: true });

      await storage.flush();

      expect(registry.isUnsaved("assets/Rock.hasset")).toBe(false);
      expect(readHassetHeader(await disk.readBinary("assets/Rock.hasset")).guid).toBe("rock");
      // A fresh scan of the disk alone finds it.
      const rescanned = new AssetRegistry(disk);
      await rescanned.mountRoot(projectContentRoot());
      expect(rescanned.getByGuid("rock")?.path).toBe("assets/Rock.hasset");
    });

    it("keeps an unsaved asset unsaved through rename, move, duplicate and folder moves, and deletes it from memory", async () => {
      const { disk, storage, registry, writes } = await pendingRegistry();
      await registry.createAsset("project", "Rock.hasset", material("rock"), { pending: true });

      await registry.renameAsset("rock", "Stone");
      await registry.moveAsset("rock", "project", "Group/Stone.hasset");
      const copy = await registry.duplicateAsset("rock", "project", "Group");
      await registry.moveFolder("project", "Group", "", "Moved");

      expect(writes.mock.calls.map(([path]) => path).filter((path) => path.endsWith(".hasset"))).toEqual([]);
      expect(storage.pendingPaths()).toEqual(["assets/Moved/Stone.hasset", `assets/Moved/${copy.path.split("/").at(-1)}`].sort());
      expect(registry.getByGuid("rock")?.path).toBe("assets/Moved/Stone.hasset");
      expect((await registry.readAssetDocument("rock")).name).toBe("Stone");
      expect(await disk.exists("assets/Group")).toBe(false);

      await registry.deleteAsset("rock");
      expect(registry.getByGuid("rock")).toBeUndefined();
      expect(storage.pendingPaths()).toEqual([`assets/Moved/${copy.path.split("/").at(-1)}`]);
    });

    it("tells a reader that lost a race with a delete, of the asset or its folder, from one whose asset stays", async () => {
      const registry = new AssetRegistry(await createStorage());
      await registry.mountRoot(projectContentRoot());
      const [rock, stone, moss] = [
        await registry.createAsset("project", "Rock.hasset", material("rock")),
        await registry.createAsset("project", "Group/Stone.hasset", material("stone")),
        await registry.createAsset("project", "Moss.hasset", material("moss")),
      ];
      const deletes = [registry.deleteAsset("rock"), registry.deleteFolder("project", "Group")];
      expect(await Promise.all([rock, stone, moss].map((asset) => registry.isDeletedAfterWrites(asset)))).toEqual([true, true, false]);
      await Promise.all(deletes);
    });

    it("refuses a pending creation where the storage holds no pending writes", async () => {
      const storage = await createStorage();
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      await expect(registry.createAsset("project", "Rock.hasset", material("rock"), { pending: true })).rejects.toThrow(/cannot be held unsaved/);
      expect(await storage.exists("assets/Rock.hasset")).toBe(false);
    });
  });

  describe("overlapping writes to one destination path", () => {
    /** Hold the first write to a matching path until the returned release is called. */
    function holdFirstWrite(storage: MemoryStorageAdapter, path: RegExp) {
      let entered!: () => void;
      let release!: () => void;
      const writing = new Promise<void>((resolve) => { entered = resolve; });
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const write = storage.writeBinary.bind(storage);
      let held = false;
      vi.spyOn(storage, "writeBinary").mockImplementation(async (target, bytes) => {
        if (path.test(target) && !held) { held = true; entered(); await gate; }
        return write(target, bytes);
      });
      return { writing, release };
    }

    const material = (guid: string) => ({
      guid, type: "Material", name: guid, version: 1, dependencies: [], payload: { owner: guid }, chunks: [],
    });

    async function guidOnDisk(storage: MemoryStorageAdapter, path: string): Promise<string> {
      return readHassetHeader(await storage.readBinary(path)).guid;
    }

    it("lets exactly one of two creations at the same path succeed", async () => {
      const storage = await createStorage();
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      const { writing, release } = holdFirstWrite(storage, /^assets\/Rock\.hasset$/);
      const first = registry.createAsset("project", "Rock.hasset", material("first"));
      await writing;
      const second = registry.createAsset("project", "Rock.hasset", material("second"));
      release();
      const [firstResult, secondResult] = await Promise.allSettled([first, second]);
      expect(firstResult.status).toBe("fulfilled");
      expect(secondResult).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: expect.stringMatching(/already exists/) }) });
      expect(registry.getByGuid("first")?.path).toBe("assets/Rock.hasset");
      expect(registry.getByGuid("second")).toBeUndefined();
      expect(await guidOnDisk(storage, "assets/Rock.hasset")).toBe("first");
    });

    it("gives overlapping duplicates distinct names and keeps an unindexed file at a copy name", async () => {
      const storage = await createStorage();
      await writeAsset(storage, "assets/Rock.hasset", { guid: "rock", type: "Material", name: "Rock" });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      await storage.writeText("assets/Rock_1.hasset", "not yet scanned");
      const { writing, release } = holdFirstWrite(storage, /^assets\/Rock_\d+\.hasset$/);
      const first = registry.duplicateAsset("rock", "project");
      await writing;
      const second = registry.duplicateAsset("rock", "project");
      release();
      const copies = await Promise.all([first, second]);
      expect(copies.map((copy) => copy.path).sort()).toEqual(["assets/Rock_2.hasset", "assets/Rock_3.hasset"]);
      for (const copy of copies) {
        expect(registry.getByGuid(copy.header.guid)?.path).toBe(copy.path);
        expect(await guidOnDisk(storage, copy.path)).toBe(copy.header.guid);
      }
      expect(await storage.readText("assets/Rock_1.hasset")).toBe("not yet scanned");
    });

    it("numbers a rename past a path a creation is still writing", async () => {
      const storage = await createStorage();
      await writeAsset(storage, "assets/Stone.hasset", { guid: "stone", type: "Material", name: "Stone" });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      const { writing, release } = holdFirstWrite(storage, /^assets\/Rock\.hasset$/);
      const creation = registry.createAsset("project", "Rock.hasset", material("rock"));
      await writing;
      // The rename settles while the creation's file is not on disk yet.
      const renamed = await registry.renameAsset("stone", "Rock");
      expect([renamed.path, renamed.header.name]).toEqual(["assets/Rock_2.hasset", "Rock"]);
      release();
      await creation;
      expect(registry.getByGuid("rock")?.path).toBe("assets/Rock.hasset");
      expect(await guidOnDisk(storage, "assets/Rock.hasset")).toBe("rock");
      expect(await guidOnDisk(storage, "assets/Rock_2.hasset")).toBe("stone");
    });
  });

  it("preserves an in-flight Font representation attachment through a folder move", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/source/Ui.hasset", { guid: "font", name: "Ui", type: "Font" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    let entered!: () => void;
    let release!: () => void;
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === "assets/source/Ui.hasset") { entered(); await gate; }
      return write(path, bytes);
    });
    const attaching = registry.importFile("project", "source", "Ui.facetype.json", new TextEncoder().encode('{"glyphs":[]}'), { attachToGuid: "font" });
    await writing;
    const moving = registry.moveFolder("project", "source", "", "moved");
    release();
    await Promise.all([attaching, moving]);
    expect(registry.getByGuid("font")?.path).toBe("assets/moved/Ui.hasset");
    expect(registry.getByGuid("font")?.header.chunks.some((chunk) => chunk.id === "facetype-glyphs")).toBe(true);
    expect(await storage.exists("assets/source")).toBe(false);
  });

  it("does not index a retained recovery folder after a successful case-only move", async () => {
    const storage = new CaseInsensitiveStorage();
    await storage.openDocumentsProject("RetainedBackup");
    await writeAsset(storage, "assets/Source/item.hasset", { guid: "item", name: "item", type: "Material" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const remove = storage.remove.bind(storage);
    vi.spyOn(storage, "remove").mockImplementation(async (path) => {
      if (path.startsWith("assets/.haptic-move-")) throw new Error("Cleanup denied");
      return remove(path);
    });
    await registry.moveFolder("project", "Source", "", "source");
    expect((await storage.readdir("assets")).some((entry) => entry.name.startsWith(".haptic-move-"))).toBe(true);
    const readdir = storage.readdir.bind(storage);
    // Filesystem enumeration order must not decide which copy of a GUID is live.
    vi.spyOn(storage, "readdir").mockImplementation(async (path) => (await readdir(path)).reverse());
    const reopened = new AssetRegistry(storage);
    await reopened.mountRoot(projectContentRoot());
    expect(reopened.getByGuid("item")?.path).toBe("assets/source/item.hasset");
    expect(reopened.folderTree("project").children.map((folder) => folder.name)).toEqual(["source"]);
  });

  it("retains incoming references while reindexing or renaming a referenced asset", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/material.hasset", { guid: "material", type: "Material", name: "material", dependencies: ["texture"] });
    await writeAsset(storage, "assets/texture.hasset", { guid: "texture", type: "Texture", name: "texture", dependencies: ["old"] });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await writeAsset(storage, "assets/texture.hasset", { guid: "texture", type: "Texture", name: "texture", dependencies: ["new"] });
    await registry.reindexPath("assets/texture.hasset");
    expect(registry.showReferences("texture").inbound).toEqual(["material"]);
    expect(registry.showReferences("old").inbound).toEqual([]);
    expect(registry.showReferences("new").inbound).toEqual(["texture"]);
    await registry.renameAsset("texture", "Renamed");
    expect(registry.showReferences("texture").inbound).toEqual(["material"]);
    expect(registry.showReferences("new").inbound).toEqual(["texture"]);
  });

  it("uses one read scope throughout recursive root indexing", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/a.hasset", { guid: "a", type: "Texture", name: "A" });
    await writeAsset(storage, "assets/nested/b.hasset", { guid: "b", type: "Texture", name: "B" });
    const paths: string[] = [];
    let closed = false;
    const scoped = Object.assign(storage, {
      async withReadScope<T>(operation: (reader: ProjectStorageReader) => Promise<T>): Promise<T> {
        const reader: ProjectStorageReader = {
          readText: (path) => storage.readText(path), exists: (path) => storage.exists(path), stat: (path) => storage.stat(path),
          readdir: async (path) => { paths.push(`dir:${path}`); return storage.readdir(path); },
          readBinary: async (path) => { paths.push(`file:${path}`); return storage.readBinary(path); },
          readBinaryRange: async (path, offset, length, revision) => { paths.push(`range:${path}`); return storage.readBinaryRange(path, offset, length, revision); },
        };
        try { return await operation(reader); } finally { closed = true; }
      },
    });
    const registry = new AssetRegistry(scoped);
    await registry.mountRoot(projectContentRoot());
    expect(registry.list().map((entry) => entry.header.guid).sort()).toEqual(["a", "b"]);
    expect(paths.sort()).toEqual(["dir:assets", "dir:assets/nested", "range:assets/a.hasset", "range:assets/a.hasset", "range:assets/nested/b.hasset", "range:assets/nested/b.hasset"]);
    expect(closed).toBe(true);
  });
  it("mounts the project root and indexes headers only", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", {
      guid: "tex-1",
      type: "Texture",
      name: "tex",
      payloadBytes: new Uint8Array(1024).fill(9),
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    expect(registry.getByGuid("tex-1")?.header.name).toBe("tex");
    expect(registry.accountedPayloadBytes).toBe(0);
  });

  it("reindexes a saved header payload without remounting", async () => {
    const storage = await createStorage();
    const path = "assets/hero.sprite.hasset";
    const dir = "assets";
    await storage.mkdir(dir, true);
    const write = async (name: string) => {
      const bytes = await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "sprite-1",
          type: "Sprite",
          name,
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: [],
          parentClass: null,
          payload: { name },
        },
        chunks: [
          {
            id: "payload",
            kind: "payload",
            mime: "application/octet-stream",
            data: new Uint8Array([1]),
          },
        ],
      });
      await storage.writeBinary(path, bytes);
    };
    await write("Hero");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.getByGuid("sprite-1")?.header.payload.name).toBe("Hero");
    await write("Walk");
    await registry.reindexPath(path);
    expect(registry.getByGuid("sprite-1")?.header.payload.name).toBe("Walk");
  });

  it("mounts a second synthetic root and resolves references across roots", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
      dependencies: ["plugin-tex"],
    });
    await writeAsset(storage, "synthetic-root/assets/tex.hasset", {
      guid: "plugin-tex",
      type: "Texture",
      name: "Shared",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const synthetic: ContentRoot = {
      id: "synth",
      kind: "synthetic",
      pathPrefix: "synthetic-root/assets",
    };
    await registry.mountRoot(synthetic);

    expect(registry.listRoots()).toHaveLength(2);
    expect(registry.getByGuid("plugin-tex")?.rootId).toBe("synth");
    expect(registry.showReferences("plugin-tex").inbound).toEqual(["scene-1"]);
    expect(registry.showReferences("scene-1").outbound).toEqual(["plugin-tex"]);
  });

  it("keeps accounted payload bytes near zero for hundreds of assets until loadChunk", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const fat = new Uint8Array(256).fill(7);
    for (let i = 0; i < 200; i++) {
      await writeAsset(storage, `assets/a${i}.hasset`, {
        guid: `guid-${i}`,
        type: "Texture",
        name: `a${i}`,
        payloadBytes: fat,
      });
    }

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.list()).toHaveLength(200);
    expect(registry.accountedPayloadBytes).toBe(0);

    const first = registry.getByGuid("guid-0");
    expect(first).toBeDefined();
    await registry.readChunk(first!.header.guid, first!.header.chunks[0]!.id);
    expect(registry.accountedPayloadBytes).toBe(256);
  });

  it("keeps an imported file's name as the display name and writes the safe file name, numbered on a second import", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const [texture] = await registry.importFile("project", "", "Héro Texture.png", png);
    const [again] = await registry.importFile("project", "", "Héro Texture.png", png);
    expect([texture!.path, texture!.header.name, again!.path, again!.header.name]).toEqual([
      "assets/Hero_Texture.hasset", "Héro Texture", "assets/Hero_Texture_2.hasset", "Héro Texture 2",
    ]);
  });

  it("imports PNG and GLB and keeps them after remount", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    const textures = await registry.importFile(
      "project",
      "",
      "hero.png",
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );
    expect(textures).toHaveLength(1);
    expect(textures[0]!.header.type).toBe("Texture");
    expect(textures[0]!.header.payload.compressionState).toBe("pending");

    const models = await registry.importFile(
      "project",
      "models",
      "crate.glb",
      buildMinimalGlbFixture(),
    );
    expect(models.some((asset) => asset.header.type === "Model")).toBe(true);

    const scaled = await registry.importFile(
      "project",
      "models",
      "statue.glb",
      buildMinimalGlbFixture(),
      { modelImportScale: 7 },
    );
    const statue = scaled.find((asset) => asset.header.type === "Model");
    expect(statue?.header.payload.importScale).toBe(7);

    const remounted = new AssetRegistry(storage);
    await remounted.mountRoot(projectContentRoot());
    expect(remounted.list({ type: "Texture" }).length).toBeGreaterThanOrEqual(1);
    expect(remounted.list({ type: "Model" }).length).toBeGreaterThanOrEqual(1);
  });

  it("puts a second file with the same rig on the first file's Skeleton, and saves the bones a larger rig adds", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const rig = (joints: string[], clip: string) => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      nodes: [
        ...joints.map((name, index) => ({ name, translation: [0, 0.5, 0], ...(index + 1 < joints.length ? { children: [index + 1] } : {}) })),
        { name: "Body", mesh: 0, skin: 0 },
      ],
      meshes: [{ primitives: [] }],
      skins: [{ joints: joints.map((_, index) => index) }],
      animations: [{ name: clip, channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }], samplers: [{ input: 0 }] }],
      accessors: [{ max: [1] }],
    }));
    const knight = await registry.importFile("project", "", "knight.gltf", rig(["Hips", "Spine"], "Walk"));
    const skeleton = knight.find((asset) => asset.header.type === "Skeleton")!;
    const rogue = await registry.importFile("project", "", "rogue.gltf", rig(["Hips", "Spine", "Head"], "Run"));
    expect(rogue.some((asset) => asset.header.type === "Skeleton")).toBe(false);
    expect(rogue.find((asset) => asset.header.type === "Model")!.header.payload.skeletonGuid).toBe(skeleton.header.guid);
    expect(rogue.find((asset) => asset.header.type === "Animation")!.header.payload.skeletonGuid).toBe(skeleton.header.guid);
    const updated = registry.getByGuid(skeleton.header.guid)!;
    expect((updated.header.payload.bones as Array<{ name: string }>).map((bone) => bone.name)).toEqual(["Hips", "Spine", "Head"]);
    expect(registry.list({ type: "Skeleton" })).toHaveLength(1);
  });

  it("keeps the bones of both when two imports that overlap add to one Skeleton", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const rig = (extra?: string) => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      nodes: [
        { name: "Hips", children: [1] }, { name: "Spine", translation: [0, 0.5, 0], ...(extra ? { children: [3] } : {}) },
        { name: "Body", mesh: 0, skin: 0 }, ...(extra ? [{ name: extra, translation: [0, 0.5, 0] }] : []),
      ],
      meshes: [{ primitives: [] }],
      skins: [{ joints: [0, 1, ...(extra ? [3] : [])] }],
    }));
    const skeleton = (await registry.importFile("project", "", "knight.gltf", rig())).find((asset) => asset.header.type === "Skeleton")!;
    await Promise.all(["Head", "Tail"].map((bone) => registry.importFile("project", "", `${bone}.gltf`, rig(bone))));
    expect((registry.getByGuid(skeleton.header.guid)!.header.payload.bones as Array<{ name: string }>).map(({ name }) => name).sort()).toEqual(["Head", "Hips", "Spine", "Tail"]);
  });

  it("imports nothing from a file that would add to an asset whose file must not be written, such as one a teammate locked", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const locked = new Set<string>();
    const registry = new AssetRegistry(storage, { writeRefusal: (path) => (locked.has(path) ? "Locked by Kari." : null) });
    await registry.mountRoot(projectContentRoot());
    const rig = (joints: string[]) => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      nodes: [
        ...joints.map((name, index) => ({ name, translation: [0, 0.5, 0], ...(index + 1 < joints.length ? { children: [index + 1] } : {}) })),
        { name: "Body", mesh: 0, skin: 0 },
      ],
      meshes: [{ primitives: [] }],
      skins: [{ joints: joints.map((_, index) => index) }],
    }));
    const skeleton = (await registry.importFile("project", "", "knight.gltf", rig(["Hips", "Spine"])))
      .find((asset) => asset.header.type === "Skeleton")!;
    locked.add(skeleton.path);
    const before = { files: registry.list().map((asset) => asset.path), bytes: await storage.readBinary(skeleton.path) };

    await expect(registry.importFile("project", "", "rogue.gltf", rig(["Hips", "Spine", "Head"])))
      .rejects.toThrow("Can't change the Skeleton knight_Skeleton. Locked by Kari.");
    expect(await storage.readBinary(skeleton.path)).toEqual(before.bytes);
    expect(registry.list().map((asset) => asset.path)).toEqual(before.files);

    // The same bones leave the Skeleton's file alone, so its lock does not matter.
    const squire = await registry.importFile("project", "", "squire.gltf", rig(["Hips", "Spine"]));
    expect(squire.find((asset) => asset.header.type === "Model")!.header.payload.skeletonGuid).toBe(skeleton.header.guid);

    locked.clear();
    await registry.importFile("project", "", "rogue.gltf", rig(["Hips", "Spine", "Head"]));
    expect((registry.getByGuid(skeleton.header.guid)!.header.payload.bones as unknown[]).length).toBe(3);
  });

  it("removes a file's assets already written when its import is cancelled partway", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const controller = new AbortController();
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const writeBinary = storage.writeBinary.bind(storage);
    // The cancel lands after the GLB's first asset file is written.
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      const written = await writeBinary(path, bytes);
      if (path.endsWith(".hasset")) controller.abort();
      return written;
    });

    await expect(registry.importFile("project", "", "crate.glb", buildMinimalGlbFixture(), { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });

    expect(registry.list()).toEqual([]);
    expect((await storage.readdir("assets")).filter((entry) => entry.name.endsWith(".hasset"))).toEqual([]);
  });

  it("writes nothing for an import cancelled during its conversion", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const controller = new AbortController();
    const registry = new AssetRegistry(storage, {
      runImport: async (fileName, bytes, options) => {
        controller.abort();
        return (await import("./importers")).importByExtension(fileName, bytes, options);
      },
    });
    await registry.mountRoot(projectContentRoot());

    await expect(registry.importFile("project", "", "crate.glb", buildMinimalGlbFixture(), { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(registry.list()).toEqual([]);
  });

  it("embeds importFile sidecars onto a Kenney-style GLB and enqueues encode", async () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
      0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00,
      0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: 0 }],
        images: [{ name: "colormap", uri: "Textures/colormap.png" }],
        textures: [{ source: 0 }],
        materials: [
          {
            name: "colormap",
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
          },
        ],
      },
      new Uint8Array(0),
    );
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    const completed: string[] = [];
    const queue = new EncodeQueue({
      onComplete: async (result) => {
        completed.push(result.assetGuid);
        await registry.commitCompressedTexture(result);
      },
    });
    registry.setEncodePipeline(queue);
    await registry.mountRoot(projectContentRoot());

    const created = await registry.importFile(
      "project",
      "",
      "tree.glb",
      glb,
      { sidecars: { "Textures/colormap.png": png, "colormap.png": png } },
    );
    const texture = created.find((asset) => asset.header.type === "Texture");
    expect(texture).toBeDefined();
    expect(texture!.header.payload.compressionState).toBe("pending");
    await vi.waitFor(() => {
      expect(completed).toContain(texture!.header.guid);
      expect(
        registry.getByGuid(texture!.header.guid)!.header.payload.compressionState,
      ).toBe("compressed");
    });
  });

  it("passes the pixel chunk MIME into thumbnail generation", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    registry.setThumbnailWriter(async () => undefined);
    const createImageBitmap = vi.fn<(image: Blob) => Promise<ImageBitmap>>(
      async () => {
        throw new Error("stop-after-blob");
      },
    );
    vi.stubGlobal("createImageBitmap", createImageBitmap);
    try {
      await registry.importFile(
        "project",
        "",
        "photo.jpg",
        new Uint8Array([0xff, 0xd8, 0xff]),
      );
      expect(createImageBitmap).toHaveBeenCalled();
      const firstCall = createImageBitmap.mock.calls[0];
      expect(firstCall).toBeDefined();
      if (!firstCall) return;
      const [blob] = firstCall;
      expect(blob.type).toBe("image/jpeg");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("remaps colliding guids when importing a .hasset", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/existing.hasset", {
      guid: "shared-guid",
      type: "Texture",
      name: "Existing",
    });
    const incoming = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "shared-guid",
        type: "Texture",
        name: "Incoming",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: {},
      },
      chunks: [
        {
          id: "pixels",
          kind: "pixels",
          mime: "image/png",
          data: new Uint8Array([1]),
        },
      ],
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const created = await registry.importFile(
      "project",
      "",
      "incoming.hasset",
      incoming,
    );
    expect(created).toHaveLength(1);
    expect(created[0]!.header.guid).not.toBe("shared-guid");
    expect(registry.getByGuid("shared-guid")?.header.name).toBe("Existing");
  });

  it("points Classes imported together at each other when the project has another Class by one's name", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const graph = (payload: object) => ({ members: [], nodes: [], edges: [], ...payload });
    const file = (name: string, guid: string, payload: object, parentClass = "Actor") =>
      encodeAssetDocument({ type: "Class", name, guid, version: 1, payload: graph(payload) }, { parentClass });
    await storage.writeBinary("assets/Enemy.class.hasset", await file("Enemy", "own-enemy", {}));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    // From another project, whose Enemy is another Class: one that spawns it, itself, and a child of it.
    const files: Array<[string, Uint8Array]> = [
      ["Spawner.class.hasset", await file("Spawner", "spawner", { nodes: [{ id: "spawn", type: "actor.spawn", position: { x: 0, y: 0 }, data: { "default:classId": "Enemy" } }] })],
      ["Enemy.class.hasset", await file("Enemy", "enemy", {
        members: [{ id: "fn-heal", kind: "function", name: "Heal", pins: [] }, { id: "var-target", kind: "variable", name: "Target", typeId: "object", typeClassId: "Enemy" }],
        nodes: [{ id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { memberId: "fn-heal", functionName: "Heal", classId: "Enemy", implicitSelf: true } }],
      })],
      ["Boss.class.hasset", await file("Boss", "boss", {}, "Enemy")],
    ];
    const links = createImportLinks(files.map(([name]) => name));
    for (const [name, bytes] of files) await registry.importFile("project", "", name, bytes, { links });
    await registry.linkImportedAssets(links);

    const document = async (guid: string) => (await decodeAssetDocument(await storage.readBinary(registry.getByGuid(guid)!.path))).payload as {
      members: Array<Record<string, unknown>>; nodes: Array<{ data: Record<string, unknown> }>;
    };
    expect(registry.getByGuid("enemy")!.path).toBe("assets/Enemy_2.hasset");
    expect((await document("spawner")).nodes[0]!.data).toEqual({ "default:classId": "Enemy_2" });
    const enemy = await document("enemy");
    expect(enemy.members[1]!.typeClassId).toBe("Enemy_2");
    // Members keep their ids: the project has no other Class with them.
    expect(enemy.nodes[0]!.data).toMatchObject({ classId: "Enemy_2", memberId: "fn-heal" });
    expect(registry.getByGuid("boss")!.header.parentClass).toBe("Enemy_2");
    for (const guid of ["spawner", "enemy", "boss"]) expect(registry.getByGuid(guid)!.header.dependencies, guid).not.toContain("own-enemy");
    // Its own call and variable type name it too; nothing names the project's Enemy.
    expect(registry.showReferences("enemy").inbound).toEqual(["boss", "enemy", "spawner"]);
    expect(registry.showReferences("own-enemy").inbound).toEqual([]);
  });

  it("imports copies of the project's own assets with member ids of their own, which the others follow", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const team = { kind: "enum", guid: "team", name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }] };
    const hero = {
      members: [{ id: "var-side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-blue" }, { id: "fn-heal", kind: "function", name: "Heal", pins: [] }],
      nodes: [], edges: [],
    };
    const caller = { members: [], edges: [], nodes: [{ id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { memberId: "fn-heal", functionName: "Heal", classId: "Hero" } }] };
    const files: Array<[string, Uint8Array]> = [
      ["Caller.class.hasset", await encodeAssetDocument({ type: "Class", name: "Caller", guid: "caller", version: 1, payload: caller }, { parentClass: "Actor", dependencies: ["hero"] })],
      ["Hero.class.hasset", await encodeAssetDocument({ type: "Class", name: "Hero", guid: "hero", version: 1, payload: hero }, { parentClass: "Actor", dependencies: ["team"] })],
      ["Team.hasset", await encodeAssetDocument({ type: "Enum", name: "Team", guid: "team", version: 1, payload: team })],
    ];
    for (const [name, bytes] of files) await storage.writeBinary(`assets/${name}`, bytes);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const links = createImportLinks(files.map(([name]) => name));
    const guids: string[] = [];
    for (const [name, bytes] of files) guids.push((await registry.importFile("project", "", name, bytes, { links }))[0]!.header.guid);
    await registry.linkImportedAssets(links);

    const document = async <T,>(guid: string) => (await decodeAssetDocument(await storage.readBinary(registry.getByGuid(guid)!.path))).payload as T;
    const [callerCopy, heroCopy, teamCopy] = guids as [string, string, string];
    const members = (await document<typeof hero>(heroCopy)).members;
    const blue = (await document<typeof team>(teamCopy)).members[1]!.id;
    expect(blue).not.toBe("m-blue");
    expect(members[0]).toMatchObject({ typeClassId: teamCopy, defaultValue: blue });
    expect(members[1]!.id).not.toBe("fn-heal");
    expect((await document<typeof caller>(callerCopy)).nodes[0]!.data).toMatchObject({ classId: "Hero_2", memberId: members[1]!.id });
    // The project's own keep theirs.
    expect((await document<typeof caller>("caller")).nodes[0]!.data).toMatchObject({ classId: "Hero", memberId: "fn-heal" });
    expect((await document<typeof hero>("hero")).members[0]).toMatchObject({ typeClassId: "team", defaultValue: "m-blue" });
  });

  it.each(["imported again", "copied with their folder"])("keeps pins, overrides and generated classes naming the assets %s with them", async (how) => {
    const storage = await createStorage();
    await storage.mkdir("assets/Pack", true);
    const position = { x: 0, y: 0 };
    const file = (type: string, name: string, guid: string, payload: Record<string, unknown>, parentClass?: string, dependencies: string[] = []) =>
      encodeAssetDocument({ type, name, guid, version: 1, payload }, { dependencies, ...(parentClass ? { parentClass } : {}) });
    const members = [{ id: "m-red", name: "Red", value: 0 }];
    const health = { id: "health", classId: "Health", properties: {}, parentId: null };
    const files: Array<[string, Uint8Array]> = [
      ["Team.hasset", await file("Enum", "Team", "team", { kind: "enum", guid: "team", name: "Team", members })],
      ["Intro.hasset", await file("Timeline", "Intro", "intro", {})],
      ["Loot.hasset", await file("DataDefinition", "Loot", "loot", { kind: "dataDefinition", fields: [{ id: "f-coins", name: "Coins", typeId: "int" }] })],
      ["Health.class.hasset", await file("Class", "Health", "health", { members: [{ id: "v-max", kind: "variable", name: "Max", typeId: "int", defaultValue: 100 }], nodes: [], edges: [] }, "ActorComponent")],
      ["Flag.class.hasset", await file("Class", "Flag", "flag", {
        members: [{ id: "v-intro", kind: "variable", name: "Intro", typeId: "object", typeClassId: "Timeline:intro" }],
        components: [{ ...health, variables: { "v-max": 100 } }],
        nodes: [
          { id: "switch", type: "enum.switch", position, data: { enumGuid: "team", members } },
          { id: "select", type: "enum.select", position, data: { enumGuid: "team", members, "default:option:m-red": 5 } },
          { id: "cast", type: "casting.cast", position, data: { "default:class": "Scene:yard" } },
          { id: "coins", type: "saveGame.getField", position, data: { fieldId: "f-coins", fieldName: "Coins", typeId: "int" } },
        ],
        edges: [{ id: "e", source: "switch", sourceHandle: "case:m-red", target: "select", targetHandle: "option:m-red" }],
      }, "Actor", ["team", "intro", "health", "loot"])],
      ["Yard.hasset", await file("Scene", "Yard", "yard", { actors: [{ id: "boss", classId: "Flag", components: [
        { ...health, id: "boss-Health-1", sourceId: "health", variables: { "v-max": 300 }, overrideKeys: ["var:v-max"] },
      ] }] }, undefined, ["flag", "health"])],
    ];
    for (const [name, bytes] of files) await storage.writeBinary(`assets/Pack/${name}`, bytes);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    if (how === "imported again") {
      await registry.createFolder("project", "Pack_2");
      const links = createImportLinks(files.map(([name]) => name));
      for (const [name, bytes] of files) await registry.importFile("project", "Pack_2", name, bytes, { links });
      await registry.linkImportedAssets(links);
    } else expect(await registry.copyFolder("project", "Pack", "")).toBe("Pack_2");

    const copy = async <T,>(type: string) => {
      const asset = registry.list().find((entry) => entry.path.startsWith("assets/Pack_2/") && entry.header.type === type && entry.header.name !== "Health")!;
      return { guid: asset.header.guid, value: (await registry.readAssetDocument(asset.header.guid)).payload as T };
    };
    const flag = (await copy<{ members: Array<{ typeClassId: string }>; components: Array<{ variables: object }>; nodes: Array<{ data: Record<string, unknown> }>; edges: Array<Record<string, string>> }>("Class")).value;
    const red = (await copy<{ members: Array<{ id: string }> }>("Enum")).value.members[0]!.id;
    const yard = await copy<{ actors: Array<{ components: Array<{ variables: object; overrideKeys: string[] }> }> }>("Scene");
    expect(red).not.toBe("m-red");
    expect(flag.edges[0]).toMatchObject({ sourceHandle: `case:${red}`, targetHandle: `option:${red}` });
    expect(flag.nodes[1]!.data).toMatchObject({ [`default:option:${red}`]: 5 });
    expect(flag.members[0]!.typeClassId).toBe(`Timeline:${(await copy("Timeline")).guid}`);
    expect(flag.nodes[2]!.data["default:class"]).toBe(`Scene:${yard.guid}`);
    // The placed copy's 300 stays its own value of the copied Health's Max.
    const [max] = Object.keys(flag.components[0]!.variables);
    expect(max).not.toBe("v-max");
    expect(yard.value.actors[0]!.components[0]).toMatchObject({ variables: { [max!]: 300 }, overrideKeys: [`var:${max}`] });
    // Save nodes read the project's Save Game, which goes by the original Definition.
    expect((await copy<{ fields: Array<{ id: string }> }>("DataDefinition")).value.fields[0]!.id).not.toBe("f-coins");
    expect(flag.nodes[3]!.data.fieldId).toBe("f-coins");
  });

  it("deletes assets and updates inbound references", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", {
      guid: "tex-1",
      type: "Texture",
      name: "tex",
    });
    await writeAsset(storage, "assets/mat.hasset", {
      guid: "mat-1",
      type: "Material",
      name: "mat",
      dependencies: ["tex-1"],
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.showReferences("tex-1").inbound).toEqual(["mat-1"]);

    await registry.deleteAsset("tex-1");
    expect(registry.getByGuid("tex-1")).toBeUndefined();
    expect(await storage.exists("assets/tex.hasset")).toBe(false);
    expect(registry.showReferences("tex-1").inbound).toEqual([]);
  });

  it("preserves folder assets and references when storage deletion fails, then permits retry", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", {
      guid: "spark-1", type: "Texture", name: "Spark",
    });
    await writeAsset(storage, "assets/fx-extra/material.hasset", {
      guid: "mat-1", type: "Material", name: "Material", dependencies: ["spark-1"],
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.createFolder("project", "fx/empty");
    const remove = vi.spyOn(storage, "remove").mockRejectedValueOnce(new Error("Storage unavailable"));

    await expect(registry.deleteFolder("project", "fx")).rejects.toThrow("Storage unavailable");

    expect(registry.getByGuid("spark-1")?.path).toBe("assets/fx/spark.hasset");
    expect(registry.showReferences("spark-1").inbound).toEqual(["mat-1"]);
    expect(registry.folderTree("project").children.find((folder) => folder.name === "fx")?.children.some((folder) => folder.name === "empty")).toBe(true);
    expect(await storage.exists("assets/fx/spark.hasset")).toBe(true);

    remove.mockRestore();
    await registry.deleteFolder("project", "fx");

    expect(registry.getByGuid("spark-1")).toBeUndefined();
    expect(registry.showReferences("spark-1").inbound).toEqual([]);
    expect(registry.folderTree("project").children.map((folder) => folder.name)).toEqual(["fx-extra"]);
    expect(await storage.exists("assets/fx/spark.hasset")).toBe(false);
    expect(registry.getByGuid("mat-1")?.path).toBe("assets/fx-extra/material.hasset");
  });

  it("keeps showing a folder that an asset was written into once that asset is deleted, as the folder is still there", async () => {
    const storage = await createStorage();
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.createAsset("project", "new/inner/Rock.hasset", { type: "Material", name: "Rock", guid: "rock", version: 1, dependencies: [], payload: {}, chunks: [] });
    await registry.deleteAsset("rock");
    const [folder] = registry.folderTree("project").children;
    expect([folder?.path, ...folder?.children.map(({ path }) => path) ?? []]).toEqual(["assets/new", "assets/new/inner"]);
    expect(await storage.exists("assets/new/inner")).toBe(true);
  });

  it("fails the mount, leaving nothing of the root, when a folder cannot be listed", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/top.hasset", { guid: "top", type: "Material", name: "Top" });
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark-1", type: "Texture", name: "Spark" });
    const readdir = storage.readdir.bind(storage);
    vi.spyOn(storage, "readdir").mockImplementation(async (path) => {
      if (path === "assets/fx") throw new Error("Permission denied");
      return readdir(path);
    });
    const registry = new AssetRegistry(storage);

    await expect(registry.mountRoot(projectContentRoot())).rejects.toThrow("Permission denied");
    expect(registry.listRoots()).toEqual([]);
    expect(registry.list()).toEqual([]);
    await expect(registry.deleteFolder("project", "fx")).rejects.toThrow(/Unknown content root/);
    expect(await storage.exists("assets/fx/spark.hasset")).toBe(true);
  });

  it("keeps a remount when the scan it replaced fails", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/top.hasset", { guid: "top", type: "Material", name: "Top" });
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark-1", type: "Texture", name: "Spark" });
    const readdir = storage.readdir.bind(storage);
    let failFirst!: (error: Error) => void;
    let blocked = true;
    vi.spyOn(storage, "readdir").mockImplementation(async (path) => {
      if (path === "assets" && blocked) {
        blocked = false;
        return new Promise((_, reject) => { failFirst = reject; });
      }
      return readdir(path);
    });
    const registry = new AssetRegistry(storage);
    const first = registry.mountRoot(projectContentRoot());
    await registry.mountRoot(projectContentRoot());
    failFirst(new Error("Permission denied"));

    await expect(first).rejects.toThrow("Permission denied");
    expect(registry.listRoots().map((root) => root.id)).toEqual(["project"]);
    expect(registry.getByGuid("top")).toBeDefined();
    expect(registry.getByGuid("spark-1")).toBeDefined();
  });

  it("does not index a scan superseded by a remount", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "old/assets/a.hasset", { guid: "old-a", type: "Material", name: "Old" });
    await writeAsset(storage, "new/assets/b.hasset", { guid: "new-b", type: "Material", name: "New" });
    const readdir = storage.readdir.bind(storage);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(storage, "readdir").mockImplementation(async (path) => {
      if (path === "old/assets") await gate;
      return readdir(path);
    });
    const registry = new AssetRegistry(storage);
    const first = registry.mountRoot({ id: "plugin:p", kind: "plugin", pathPrefix: "old/assets" });
    await registry.mountRoot({ id: "plugin:p", kind: "plugin", pathPrefix: "new/assets" });
    release();
    await first;

    expect(registry.getByGuid("old-a")).toBeUndefined();
    expect(registry.getByGuid("new-b")?.rootId).toBe("plugin:p");
  });

  it("does not index a header a superseded scan finishes reading after the remount", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "old/assets/a.hasset", { guid: "old-a", type: "Material", name: "Old" });
    await writeAsset(storage, "new/assets/b.hasset", { guid: "new-b", type: "Material", name: "New" });
    const readBinaryRange = storage.readBinaryRange.bind(storage);
    let release!: () => void;
    let reading!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { reading = resolve; });
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (...args: Parameters<typeof storage.readBinaryRange>) => {
      if (args[0] === "old/assets/a.hasset") { reading(); await gate; }
      return readBinaryRange(...args);
    });
    const registry = new AssetRegistry(storage);
    const first = registry.mountRoot({ id: "plugin:p", kind: "plugin", pathPrefix: "old/assets" });
    await started;
    await registry.mountRoot({ id: "plugin:p", kind: "plugin", pathPrefix: "new/assets" });
    release();
    await first;

    expect(registry.getByGuid("old-a")).toBeUndefined();
    expect(registry.getByGuid("new-b")?.rootId).toBe("plugin:p");
  });

  it("keeps the first file indexed when a copy made outside the editor has its guid, and will not delete the copy unseen", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/a/hero.hasset", { guid: "hero", type: "Material", name: "Hero" });
    await storage.mkdir("assets/b", true);
    await storage.writeBinary("assets/b/hero.hasset", await storage.readBinary("assets/a/hero.hasset"));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    expect(registry.getByGuid("hero")?.path).toBe("assets/a/hero.hasset");
    expect(registry.getByPath("assets/a/hero.hasset")?.header.guid).toBe("hero");
    expect(registry.listGuidConflicts()).toEqual([
      { rootId: "project", path: "assets/b/hero.hasset", guid: "hero", indexedPath: "assets/a/hero.hasset" },
    ]);
    await expect(registry.deleteFolder("project", "b")).rejects.toThrow(/assets\/b\/hero\.hasset/);
    expect(await storage.exists("assets/b/hero.hasset")).toBe(true);

    await registry.moveFolder("project", "b", "", "copies");
    expect(registry.listGuidConflicts().map((conflict) => conflict.path)).toEqual(["assets/copies/hero.hasset"]);
    await expect(registry.deleteFolder("project", "copies")).rejects.toThrow(/copies\/hero\.hasset/);
  });

  describe("an unreadable asset file", () => {
    /** The bytes `writeAsset` writes for a Material. */
    async function materialBytes(): Promise<Uint8Array> {
      const scratch = await createStorage();
      await writeAsset(scratch, "material.hasset", { guid: "edited", type: "Material", name: "Edited" });
      return scratch.readBinary("material.hasset");
    }

    /** A Material file with its header JSON replaced (prefix: magic, format version, header length). */
    async function withHeaderJson(edit: (header: Record<string, unknown>) => string): Promise<Uint8Array> {
      const bytes = await materialBytes();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const length = view.getUint32(8, true);
      const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length))) as Record<string, unknown>;
      const json = new TextEncoder().encode(edit(header));
      const out = new Uint8Array(12 + json.byteLength);
      out.set(bytes.subarray(0, 8));
      new DataView(out.buffer).setUint32(8, json.byteLength, true);
      out.set(json, 12);
      return out;
    }

    const cases: Array<[string, () => Promise<Uint8Array>, string]> = [
      ["an empty file", async () => new Uint8Array(), "the file is empty"],
      ["a file cut short inside its header", async () => (await materialBytes()).slice(0, 40), "the file ends inside its header"],
      ["a header that is not JSON", () => withHeaderJson((header) => JSON.stringify(header).slice(0, 30)), "its header is not valid JSON"],
      ["a Git LFS pointer", async () => new TextEncoder().encode("version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n"), "this file is a Git LFS pointer; fetch LFS files"],
      ["a header without its guid", () => withHeaderJson((header) => JSON.stringify({ ...header, guid: undefined })), "Invalid .hasset header: guid must be a string"],
    ];

    it.each(cases)("indexes the other assets and records %s with its path and reason", async (_label, make, reason) => {
      const storage = await createStorage();
      const bad = await make();
      await writeAsset(storage, "assets/a/good.hasset", { guid: "good", type: "Material", name: "Good" });
      await storage.mkdir("assets/b", true);
      await storage.writeBinary("assets/b/bad.hasset", bad);
      await writeAsset(storage, "assets/b/later.hasset", { guid: "later", type: "Material", name: "Later" });
      const registry = new AssetRegistry(storage);

      await registry.mountRoot(projectContentRoot());

      expect(registry.list().map((asset) => asset.path).sort()).toEqual(["assets/a/good.hasset", "assets/b/later.hasset"]);
      expect(registry.listUnreadableAssets()).toEqual([{ rootId: "project", path: "assets/b/bad.hasset", reason }]);
      // The file stays as it was on disk.
      expect(await storage.readBinary("assets/b/bad.hasset")).toEqual(bad);
    });

    it("names the file when its header is read again", async () => {
      const storage = await createStorage();
      await writeAsset(storage, "assets/hero.hasset", { guid: "hero", type: "Material", name: "Hero" });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      await storage.writeBinary("assets/hero.hasset", new TextEncoder().encode("version https://git-lfs.github.com/spec/v1\n"));

      await expect(registry.reindexPath("assets/hero.hasset"))
        .rejects.toThrow("Cannot read assets/hero.hasset: this file is a Git LFS pointer; fetch LFS files");
    });

    it("will not delete or carry off a folder holding the file unseen, and follows it when its folder moves", async () => {
      const storage = await createStorage();
      await storage.mkdir("assets/b", true);
      await storage.writeBinary("assets/b/bad.hasset", new Uint8Array());
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());

      await expect(registry.deleteFolder("project", "b"))
        .rejects.toThrow("Cannot delete assets/b: it holds assets/b/bad.hasset, which could not be read (the file is empty). Fix or remove that file outside the editor first.");
      expect(await storage.exists("assets/b/bad.hasset")).toBe(true);

      await registry.moveFolder("project", "b", "", "moved");
      expect(registry.listUnreadableAssets()).toEqual([{ rootId: "project", path: "assets/moved/bad.hasset", reason: "the file is empty" }]);
      await expect(registry.deleteFolder("project", "moved")).rejects.toThrow(/assets\/moved\/bad\.hasset/);
    });

    it("leaves the list when the file becomes readable and is read again", async () => {
      const storage = await createStorage();
      await storage.writeBinary("assets/hero.hasset", new Uint8Array());
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      await writeAsset(storage, "assets/hero.hasset", { guid: "hero", type: "Material", name: "Hero" });

      await registry.reindexPath("assets/hero.hasset");

      expect(registry.listUnreadableAssets()).toEqual([]);
      expect(registry.getByGuid("hero")?.path).toBe("assets/hero.hasset");
    });
  });

  it("scans a folder's files concurrently within a bound yet resolves a shared guid in directory order", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/copy-a.hasset", { guid: "shared", type: "Material", name: "First" });
    await writeAsset(storage, "assets/copy-b.hasset", { guid: "shared", type: "Material", name: "Second" });
    for (let index = 0; index < 20; index++) {
      await writeAsset(storage, `assets/item-${String(index).padStart(2, "0")}.hasset`, { guid: `item-${index}`, type: "Material", name: `Item ${index}` });
    }
    const listed = (await storage.readdir("assets")).map((entry) => `assets/${entry.name}`);
    const firstCopy = listed.find((path) => path.includes("copy-"))!;
    // The file listed first for the shared guid answers last, so a scan that indexes in completion order would keep the other copy.
    const read = storage.readBinaryRange.bind(storage);
    let inFlight = 0;
    let peak = 0;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (path, ...rest) => {
      peak = Math.max(peak, ++inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, path === firstCopy ? 40 : 2));
        return await read(path, ...rest);
      } finally { inFlight--; }
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    const secondCopy = listed.find((path) => path.includes("copy-") && path !== firstCopy)!;
    expect(registry.getByGuid("shared")?.path).toBe(firstCopy);
    expect(registry.listGuidConflicts().map((conflict) => [conflict.path, conflict.indexedPath])).toEqual([[secondCopy, firstCopy]]);
    expect(registry.list()).toHaveLength(21);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it("does not read headers ahead across a subfolder it has yet to walk", async () => {
    const storage = await createStorage();
    // Name order (every adapter lists by name): a1, a2, a3-sub/, b1, b2.
    await writeAsset(storage, "assets/a1.hasset", { guid: "a1", type: "Material", name: "A1" });
    await writeAsset(storage, "assets/a2.hasset", { guid: "a2", type: "Material", name: "A2" });
    await writeAsset(storage, "assets/a3-sub/s1.hasset", { guid: "s1", type: "Material", name: "S1" });
    await writeAsset(storage, "assets/b1.hasset", { guid: "b1", type: "Material", name: "B1" });
    await writeAsset(storage, "assets/b2.hasset", { guid: "b2", type: "Material", name: "B2" });
    expect((await storage.readdir("assets")).map((entry) => entry.name)).toEqual(["a1.hasset", "a2.hasset", "a3-sub", "b1.hasset", "b2.hasset"]);
    const read = storage.readBinaryRange.bind(storage);
    const events: string[] = [];
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (path, ...rest) => {
      events.push(`start ${path}`);
      // The subfolder's file answers slowly, so any read begun meanwhile would show.
      if (path === "assets/a3-sub/s1.hasset") await new Promise((resolve) => setTimeout(resolve, 30));
      try { return await read(path, ...rest); } finally { events.push(`end ${path}`); }
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    expect(registry.list().map((asset) => asset.header.guid).sort()).toEqual(["a1", "a2", "b1", "b2", "s1"]);
    const firstStartOfB = events.findIndex((event) => event === "start assets/b1.hasset");
    const lastEndInSub = events.map((event, index) => event === "end assets/a3-sub/s1.hasset" ? index : -1).reduce((a, b) => Math.max(a, b));
    expect(firstStartOfB).toBeGreaterThan(lastEndInSub);
  });

  it("writes nothing of an import that is still converting its file when the project closes, and refuses later writes", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/rock.hasset", { guid: "rock", name: "rock", type: "Material" });
    let converted!: () => void;
    const conversion = new Promise<void>((resolve) => { converted = resolve; });
    const registry = new AssetRegistry(storage, {
      runImport: async (_fileName, bytes, options) => { await conversion; return importHasset(bytes, options); },
    });
    await registry.mountRoot(projectContentRoot());
    const importing = registry.importFile("project", "", "moss.hasset", await storage.readBinary("assets/rock.hasset"));
    importing.catch(() => {});
    await registry.close();
    await storage.openDocumentsProject("NextProject");
    converted();
    await expect(importing).rejects.toThrow("The project was closed");
    await expect(registry.createFolder("project", "late")).rejects.toThrow("The project was closed");
    await expect(registry.deleteFolder("project", "late")).rejects.toThrow("The project was closed");
    await expect(registry.renameAsset("rock", "late")).rejects.toThrow("The project was closed");
    // A read that fails late still learns whether its asset was deleted.
    expect(await registry.isDeletedAfterWrites(registry.getByGuid("rock")!)).toBe(false);
    expect(await storage.readdir(".")).toEqual([]);
  });

  describe("a rescan of a mounted root", () => {
    const DAY = 86_400_000;
    /** Files last written a day ago, as the clock then says, and a scan of them now. */
    async function openedProject() {
      vi.useFakeTimers({ toFake: ["Date"], now: DAY });
      onTestFinished(() => { vi.useRealTimers(); });
      const storage = await createStorage();
      await writeAsset(storage, "assets/kept.hasset", { guid: "kept", type: "Material", name: "Kept" });
      await writeAsset(storage, "assets/fx/edited.hasset", { guid: "edited", type: "Material", name: "Before" });
      await writeAsset(storage, "assets/fx/removed.hasset", { guid: "removed", type: "Material", name: "Removed" });
      vi.setSystemTime(2 * DAY);
      const opened = new AssetRegistry(storage);
      await opened.mountRoot(projectContentRoot());
      const read = storage.readBinaryRange.bind(storage), reads = vi.spyOn(storage, "readBinaryRange");
      /** Scans again; the files it read. */
      const rescan = async (reread = false) => {
        reads.mockClear();
        await opened.rescanning(() => opened.mountRoot(projectContentRoot()), { reread });
        return [...new Set(reads.mock.calls.map(([path]) => path))].sort();
      };
      return { storage, registry: opened, rescan, read, reads };
    }

    it("reads only the files whose size or mtime changed, and indexes what is on disk now", async () => {
      const { storage, registry, rescan } = await openedProject();
      // The same length as before: only the mtime tells.
      await writeAsset(storage, "assets/fx/edited.hasset", { guid: "edited", type: "Material", name: "After!" });
      await writeAsset(storage, "assets/fx/added.hasset", { guid: "added", type: "Material", name: "Added" });
      await storage.remove("assets/fx/removed.hasset");

      expect(await rescan()).toEqual(["assets/fx/added.hasset", "assets/fx/edited.hasset"]);
      expect(registry.list().map(({ path, header }) => [path, header.name]).sort()).toEqual([
        ["assets/fx/added.hasset", "Added"], ["assets/fx/edited.hasset", "After!"], ["assets/kept.hasset", "Kept"],
      ]);
      // Its payload reads check storage, as ever: the kept locator is one a chunk read accepts.
      expect((await registry.getAssetLocator("kept")).path).toBe("assets/kept.hasset");
      expect(await rescan(true)).toHaveLength(3);
    });

    it("reads a file changed just before the last scan again, since a second write may share its mtime", async () => {
      const { storage, registry, rescan } = await openedProject();
      await writeAsset(storage, "assets/kept.hasset", { guid: "kept", type: "Material", name: "One." });
      await rescan();
      // Within the clock's tick and of the same length.
      await writeAsset(storage, "assets/kept.hasset", { guid: "kept", type: "Material", name: "Two." });
      vi.setSystemTime(3 * DAY);

      expect(await rescan()).toEqual(["assets/kept.hasset"]);
      expect(registry.getByGuid("kept")?.header.name).toBe("Two.");
      expect(await rescan()).toEqual([]);
    });

    it("reads every file on storage whose revisions cannot tell writes apart", async () => {
      const { storage, rescan } = await openedProject();
      Object.defineProperty(storage, "hasStrongSourceRevisions", { value: undefined });
      expect(await rescan()).toHaveLength(3);
    });

    it("leaves out a file deleted between the folder's listing and its own read", async () => {
      const { storage, registry, rescan, read, reads } = await openedProject();
      await writeAsset(storage, "assets/kept.hasset", { guid: "kept", type: "Material", name: "Again" });
      reads.mockImplementation(async (path, ...rest) => {
        if (path === "assets/kept.hasset" && await storage.exists(path)) await storage.remove(path);
        return read(path, ...rest);
      });
      await rescan();
      expect(registry.list().map(({ path }) => path).sort()).toEqual(["assets/fx/edited.hasset", "assets/fx/removed.hasset"]);
    });

    it("waits for the write of a file it finds changing instead of failing", async () => {
      const { storage, registry, rescan, read, reads } = await openedProject();
      let finish!: () => void, writing = true, attempts = 0;
      const held = new Promise<void>((resolve) => { finish = resolve; });
      const written = registry.withAssetWrite("kept", async () => {
        await held;
        await writeAsset(storage, "assets/kept.hasset", { guid: "kept", type: "Material", name: "Written" });
        writing = false;
        await registry.reindexPath("assets/kept.hasset");
      });
      reads.mockImplementation(async (path, ...rest) => {
        if (path !== "assets/kept.hasset" || !writing) return read(path, ...rest);
        attempts++;
        throw new SourceRevisionChangedError(`Source revision changed: ${path}`);
      });
      const scan = rescan(true);
      scan.catch(() => {});
      await vi.waitFor(() => expect(attempts).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(attempts).toBe(1);
      finish();
      await Promise.all([scan, written]);
      expect(registry.getByGuid("kept")?.header.name).toBe("Written");
    });

    it.each(["while the scan reads it", "later"])("takes a file that was created empty, as a browser does, for the new asset whose bytes land %s", async (when) => {
      const { storage, registry, rescan, read, reads } = await openedProject();
      const path = "assets/fx/new.hasset", write = storage.writeBinary.bind(storage);
      let land!: () => void;
      const landing = new Promise<void>((resolve) => { land = resolve; });
      vi.spyOn(storage, "writeBinary").mockImplementation(async (...args) => {
        if (args[0] !== path) return write(...args);
        await write(path, new Uint8Array());
        await landing;
        return write(...args);
      });
      const created = registry.createAsset("project", "fx/new.hasset", { type: "Material", name: "New", guid: "new", version: 1, dependencies: [], parentClass: null, payload: {}, chunks: [] });
      await vi.waitFor(async () => expect(await storage.exists(path)).toBe(true));
      if (when === "while the scan reads it") reads.mockImplementation((...args) => read(...args).catch((error: unknown) => { if (args[0] === path) land(); throw error; }));
      else setTimeout(land, 20);
      await rescan();
      expect(registry.listUnreadableAssets()).toEqual([]);
      await created;
      expect(registry.getByPath(path)?.header.guid).toBe("new");
    });

    it("leaves out what came and went again while it read the folders", async () => {
      const { storage, registry, rescan } = await openedProject();
      await registry.createFolder("project", "zz");
      const readdir = storage.readdir.bind(storage), met: string[] = [];
      vi.spyOn(storage, "readdir").mockImplementation(async (path) => {
        if (met.includes(path)) return readdir(path);
        met.push(path);
        if (path === "assets") {
          await registry.createFolder("project", "brief");
          await registry.duplicateAsset("kept", "project", "brief");
          await registry.moveAsset("edited", "project", "brief/edited.hasset");
        }
        if (path === "assets/zz") {
          await registry.moveAsset("edited", "project", "fx/edited.hasset");
          await registry.deleteFolder("project", "brief");
        }
        return readdir(path);
      });
      await rescan();
      expect(met).toContain("assets/brief");
      expect(registry.list().map(({ path }) => path).sort()).toEqual(["assets/fx/edited.hasset", "assets/fx/removed.hasset", "assets/kept.hasset"]);
      expect(registry.folderTree("project").children.map(({ name }) => name)).toEqual(["fx", "zz"]);
      expect(registry.listGuidConflicts()).toEqual([]);
    });

    it("reads a file again when another took its place while the scan read it", async () => {
      const { storage, registry, rescan, read, reads } = await openedProject();
      const path = "assets/fx/edited.hasset";
      await writeAsset(storage, path, { guid: "edited", type: "Material", name: "After!" });
      reads.mockImplementationOnce(async () => { throw new StorageNotFoundError(path); }).mockImplementation(read);
      await rescan();
      expect(registry.getByPath(path)?.header.name).toBe("After!");
    });

    it("forgets the second file of an asset it met halfway through a move once the move is done", async () => {
      const { storage, registry, rescan, read, reads } = await openedProject();
      /** Holds the next `method` of `path` until `release`. */
      const hold = (method: "remove" | "stat" | "readBinaryRange", path: string) => {
        const original = (method === "readBinaryRange" ? read : storage[method].bind(storage)) as (...args: unknown[]) => Promise<unknown>;
        let release!: () => void, reached!: () => void, held = false;
        const entered = new Promise<void>((resolve) => { reached = resolve; }), released = new Promise<void>((resolve) => { release = resolve; });
        (method === "readBinaryRange" ? reads : vi.spyOn(storage, method)).mockImplementation((async (...args: unknown[]) => {
          if (!held && args[0] === path) { held = true; reached(); await released; }
          return original(...args);
        }) as never);
        return { entered, release };
      };
      // The scan reads both files, and is done between the move's last write and its new catalog entry.
      const removed = hold("remove", "assets/fx/edited.hasset"), stamped = hold("stat", "assets/moved.hasset"), lastRead = hold("readBinaryRange", "assets/zz.hasset");
      const moving = registry.moveAsset("edited", "project", "moved.hasset");
      await removed.entered;
      await writeAsset(storage, "assets/zz.hasset", { guid: "last", type: "Material", name: "Last" });
      const scan = rescan();
      await lastRead.entered;
      removed.release();
      await stamped.entered;
      lastRead.release();
      await scan;
      stamped.release();
      await moving;
      expect(registry.listGuidConflicts()).toEqual([]);
      expect(registry.getByGuid("edited")?.path).toBe("assets/moved.hasset");
    });

    it("ends although a file it finds gone is there again a moment later, which the next rescan reads", async () => {
      const { storage, registry, rescan, read, reads } = await openedProject();
      const path = "assets/fx/edited.hasset";
      await writeAsset(storage, path, { guid: "edited", type: "Material", name: "After!" });
      const exists = storage.exists.bind(storage);
      let gone = true;
      reads.mockImplementationOnce(async () => { throw new StorageNotFoundError(path); }).mockImplementation(read);
      vi.spyOn(storage, "exists").mockImplementation(async (asked) => {
        if (asked === path && gone) { gone = false; return false; }
        return exists(asked);
      });
      await rescan();
      await rescan();
      expect(registry.getByPath(path)?.header.name).toBe("After!");
    });

    it("keeps an asset id with the root mounted first when both hold it", async () => {
      const { storage, registry, rescan } = await openedProject();
      await writeAsset(storage, "plugin/assets/own.hasset", { guid: "shared", type: "Material", name: "Plugin" });
      const plugin = { id: "plugin:p", kind: "plugin" as const, pathPrefix: "plugin/assets" };
      await registry.mountRoot(plugin);
      await writeAsset(storage, "assets/copy.hasset", { guid: "shared", type: "Material", name: "Project" });
      await rescan();
      await registry.mountRoot(plugin);
      expect(registry.getByGuid("shared")?.path).toBe("assets/copy.hasset");
      expect(registry.listGuidConflicts()).toEqual([{ rootId: "plugin:p", path: "plugin/assets/own.hasset", guid: "shared", indexedPath: "assets/copy.hasset" }]);
      // Once the copy is gone, the plugin's own is found again.
      await storage.remove("assets/copy.hasset");
      await rescan();
      await registry.mountRoot(plugin);
      expect(registry.getByGuid("shared")?.path).toBe("plugin/assets/own.hasset");
      expect(registry.listGuidConflicts()).toEqual([]);
    });
  });

  it("lets every header read it started settle before a failed scan returns", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    // The first file in directory order cannot be read from storage; the files after it are read ahead of it and answer slowly.
    await writeAsset(storage, "assets/a-broken.hasset", { guid: "broken", type: "Material", name: "Broken" });
    for (let index = 0; index < 5; index++) await writeAsset(storage, `assets/item-${index}.hasset`, { guid: `item-${index}`, type: "Material", name: `Item ${index}` });
    const read = storage.readBinaryRange.bind(storage);
    let inFlight = 0;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (path, ...rest) => {
      inFlight++;
      try {
        if (path === "assets/a-broken.hasset") throw new Error("Device not ready");
        await new Promise((resolve) => setTimeout(resolve, 30));
        return await read(path, ...rest);
      } finally { inFlight--; }
    });
    const registry = new AssetRegistry(storage);

    await expect(registry.mountRoot(projectContentRoot())).rejects.toThrow("Device not ready");

    expect(inFlight).toBe(0);
    expect(registry.listRoots()).toEqual([]);
  });

  it("reads a moved asset's chunks from its new path on storage whose revisions follow content", async () => {
    class ContentRevisionStorage extends MemoryStorageAdapter {
      override async readBinaryRange(path: string, offset: number, length: number, revision?: string, options?: StorageReadOptions) {
        const read = await super.readBinaryRange(path, offset, length, undefined, options);
        const contentRevision = `size:${read.totalSize}`;
        if (revision !== undefined && revision !== contentRevision) throw new SourceRevisionChangedError(`Changed: ${path}`);
        return { ...read, revision: contentRevision };
      }
    }
    const storage = new ContentRevisionStorage("documents");
    await storage.openDocumentsProject("MoveLocator");
    const payload = new Uint8Array([4, 3, 2, 1]);
    await writeAsset(storage, "assets/tex.hasset", { guid: "tex", type: "Texture", name: "tex", payloadBytes: payload });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(await registry.readChunk("tex", "payload")).toEqual(payload);

    await registry.moveAsset("tex", "project", "moved/tex.hasset");
    expect(await registry.readChunk("tex", "payload")).toEqual(payload);
    await registry.moveFolder("project", "moved", "", "again");
    expect(await registry.readChunk("tex", "payload")).toEqual(payload);
  });

  it("leaves a copied Scene's Timeline Clips unbound, as a copied clip is, unless their Timeline is copied with it", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets/Level", true);
    const clip = (id: string, timelineAsset: string) => ({ id, name: id, timelineAsset, objects: [], eventTracks: [] });
    const clips = [clip("Intro", "near"), clip("Outro", "far")];
    const write = (path: string, guid: string, type: string, payload: Record<string, unknown>, headerMeta?: Record<string, unknown>) => encodeAssetDocument(
      { guid, type, name: guid, version: 1, payload }, headerMeta ? { headerMeta } : undefined).then((bytes) => storage.writeBinary(path, bytes));
    await write("assets/Level/main.scene.hasset", "scene", "Scene", { actors: [], timelineClips: clips },
      { timelineClips: clips.map(({ id, name, timelineAsset }) => ({ id, name, timelineAsset })) });
    await write("assets/Level/near.timeline.hasset", "near", "Timeline", {});
    await write("assets/far.timeline.hasset", "far", "Timeline", {});
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const bound = async (path: string) => {
      const { header } = registry.getByPath(path)!;
      const { payload } = await decodeAssetDocument(await storage.readBinary(path));
      const of = (value: unknown) => (value as { timelineClips: { timelineAsset?: string }[] }).timelineClips.map((entry) => entry.timelineAsset);
      return { document: of(payload), header: of(header.payload), dependencies: header.dependencies };
    };

    const copy = await registry.duplicateAsset("scene", "project", "Level");
    expect(await bound(copy.path)).toEqual({ document: [undefined, undefined], header: [undefined, undefined], dependencies: [] });

    await registry.copyFolder("project", "Level", "");
    const near = registry.getByPath("assets/Level_2/near.timeline.hasset")!.header.guid;
    expect(await bound("assets/Level_2/scene.scene.hasset")).toEqual({ document: [near, undefined], header: [near, undefined], dependencies: [near] });
    expect((await bound("assets/Level/main.scene.hasset")).document).toEqual(["near", "far"]);
  });

  it("copies a folder past a destination name already on disk but not indexed", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark", type: "Material", name: "spark" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await storage.mkdir("assets/fx_1", true);

    const copied = await registry.copyFolder("project", "fx", "");
    expect(copied).toBe("fx_2");
    expect(registry.list().some((asset) => asset.path === "assets/fx_2/spark.hasset")).toBe(true);
  });

  it("stops a canceled folder copy between files and deletes the partial copy", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark", type: "Material", name: "spark" });
    await writeAsset(storage, "assets/fx/smoke.hasset", { guid: "smoke", type: "Material", name: "smoke" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const controller = new AbortController();
    const progress: number[] = [];

    const copying = registry.copyFolder("project", "fx", "", {
      signal: controller.signal,
      onProgress: (copied) => {
        progress.push(copied);
        if (copied === 1) controller.abort();
      },
    });
    await expect(copying).rejects.toThrow();
    expect(progress).toEqual([0, 1]);
    expect(registry.list().map((asset) => asset.path).sort()).toEqual(["assets/fx/smoke.hasset", "assets/fx/spark.hasset"]);
    expect(await storage.exists("assets/fx_2")).toBe(false);
  });

  it.each(["a file", "the references"] as const)("deletes the partial copy when writing %s of a folder copy fails", async (stage) => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/smoke.hasset", { guid: "smoke", type: "Material", name: "smoke" });
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark", type: "Material", name: "spark", dependencies: ["smoke"] });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const write = storage.writeBinary.bind(storage);
    let copies = 0;
    // The two copies are written, then the one that names the other again with its new reference.
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, data) => {
      if (path.startsWith("assets/fx_2/") && (copies += 1) === (stage === "a file" ? 2 : 3)) throw new Error("The disk is full.");
      return write(path, data);
    });

    await expect(registry.copyFolder("project", "fx", "")).rejects.toThrow("The disk is full.");
    expect(copies).toBe(stage === "a file" ? 2 : 3);
    expect(registry.list().map((asset) => asset.path).sort()).toEqual(["assets/fx/smoke.hasset", "assets/fx/spark.hasset"]);
    expect(await storage.exists("assets/fx_2")).toBe(false);
    // The name is free again, and the next copy uses its own assets.
    expect(await registry.copyFolder("project", "fx", "")).toBe("fx_2");
    const copied = (name: string) => registry.getByPath(`assets/fx_2/${name}.hasset`)!.header;
    expect(copied("spark").dependencies).toEqual([copied("smoke").guid]);
  });

  it("writes nothing for an asset copy canceled before it starts", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/rock.hasset", { guid: "rock", type: "Material", name: "rock" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    await expect(registry.duplicateAsset("rock", "project", "", { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(registry.list()).toHaveLength(1);
  });

  it("does not index a Texture rewrite that finishes after its root was unmounted", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "plugin/assets/tex.hasset", { guid: "plugin-tex", type: "Texture", name: "tex" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot({ id: "plugin:p", kind: "plugin", pathPrefix: "plugin/assets" });
    let entered!: () => void;
    let release!: () => void;
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // A state write reads only the header of the file it replaces.
    const read = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (...args) => {
      if (args[0] === "plugin/assets/tex.hasset") { entered(); await gate; }
      return read(...args);
    });
    const write = registry.setCompressionState("plugin-tex", "encode_failed", { error: "boom" });
    await reading;
    registry.unmountRoot("plugin:p");
    release();
    await write;

    expect(registry.getByGuid("plugin-tex")).toBeUndefined();
    expect(registry.list()).toEqual([]);
  });

  it("refuses to attach a representation to a Font in a read-only root", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await writeAsset(storage, "plugin/assets/ui.hasset", { guid: "font-ui", type: "Font", name: "Ui" });
    const before = await storage.readBinary("plugin/assets/ui.hasset");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot({ id: "plugin:fonts", kind: "plugin", pathPrefix: "plugin/assets", readOnly: true });

    await expect(registry.importFile("project", "", "Ui.facetype.json", new TextEncoder().encode("{\"glyphs\":{}}"), {
      attachToGuid: "font-ui",
    })).rejects.toThrow(/read-only/i);
    expect(await storage.readBinary("plugin/assets/ui.hasset")).toEqual(before);
  });

  it("builds a folder tree with nested assets", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/root.hasset", {
      guid: "r1",
      type: "Texture",
      name: "root",
    });
    await writeAsset(storage, "assets/fx/spark.hasset", {
      guid: "r2",
      type: "Texture",
      name: "spark",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const tree = registry.folderTree("project");
    expect(tree.assets).toContain("r1");
    const fx = tree.children.find((child) => child.name === "fx");
    expect(fx?.assets).toContain("r2");
  });

  it("lists Scene documents and Class assets as graph documents", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/main.scene.hasset", {
      guid: "s1",
      type: "Scene",
      name: "Main",
    });
    await writeAsset(storage, "assets/hero.class.hasset", {
      guid: "c1",
      type: "Class",
      name: "Hero",
    });
    await writeAsset(storage, "assets/main.class.hasset", {
      guid: "g1",
      type: "Class",
      name: "Main",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.listDocumentPaths()).toEqual({
      scenes: ["assets/main.scene.hasset"],
      graphs: ["assets/hero.class.hasset", "assets/main.class.hasset"],
    });
  });

  it("creates empty folders with a git-visible marker", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    await registry.createFolder("project", "fx/vfx");
    expect(await storage.exists("assets/fx/vfx/.haptic-folder")).toBe(true);

    const remounted = new AssetRegistry(storage);
    await remounted.mountRoot(projectContentRoot());
    const tree = remounted.folderTree("project");
    const fx = tree.children.find((child) => child.name === "fx");
    expect(fx).toBeDefined();
    expect(fx?.children.some((child) => child.name === "vfx")).toBe(true);
  });

  it("moves an asset without changing its guid", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", {
      guid: "tex-1",
      type: "Texture",
      name: "tex",
    });
    await writeAsset(storage, "assets/mat.hasset", {
      guid: "mat-1",
      type: "Material",
      name: "mat",
      dependencies: ["tex-1"],
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const moved = await registry.moveAsset("tex-1", "project", "textures/tex.hasset");
    expect(moved.header.guid).toBe("tex-1");
    expect(moved.path).toBe("assets/textures/tex.hasset");
    expect(await storage.exists("assets/tex.hasset")).toBe(false);
    expect(await storage.exists("assets/textures/tex.hasset")).toBe(true);
    expect(registry.showReferences("tex-1").inbound).toEqual(["mat-1"]);
  });

  it("duplicates an asset with a new guid", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", {
      guid: "tex-1",
      type: "Texture",
      name: "tex",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("tex-1", "project", "copies");
    expect(copy.header.guid).not.toBe("tex-1");
    expect(copy.path).toBe("assets/copies/tex.hasset");
    expect(registry.getByGuid("tex-1")).toBeDefined();
    expect(registry.getByGuid(copy.header.guid)).toBeDefined();
    expect(copy.header.name).toBe("tex");
  });

  it("names a same-folder duplicate after its display name, whose underscores are no copy number", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Duplicate_1.hasset", {
      guid: "dup-1",
      type: "Texture",
      name: "Duplicate_1",
    });
    await writeAsset(storage, "assets/Duplicate_2.hasset", {
      guid: "dup-2",
      type: "Texture",
      name: "Duplicate_2",
    });
    await writeAsset(storage, "assets/Duplicate.hasset", {
      guid: "dup-0",
      type: "Texture",
      name: "Duplicate",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("dup-1", "project", "");
    expect(copy.path).toBe("assets/Duplicate_1_2.hasset");
    expect(copy.header.name).toBe("Duplicate_1 2");
    expect(copy.header.guid).not.toBe("dup-1");
  });

  it("names a duplicate after its display name (Name 2) with that name's safe file name, keeping class ids unique", async () => {
    const storage = await createStorage();
    // Named before the rule: the file keeps its spaced name until renamed, and copies follow the rule.
    await writeAsset(storage, "assets/Player Sprite.sprite.hasset", { guid: "sprite", type: "Sprite", name: "Player Sprite" });
    await writeAsset(storage, "assets/My_Hero.class.hasset", { guid: "hero", type: "Class", name: "My Hero" });
    // `My_Hero_2` is another folder's Class's class id.
    await writeAsset(storage, "assets/b/my_hero_2.class.hasset", { guid: "hero-2", type: "Class", name: "Other" });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const sprite = await registry.duplicateAsset("sprite", "project", "");
    const again = await registry.duplicateAsset("sprite", "project", "");
    const hero = await registry.duplicateAsset("hero", "project", "");
    expect([sprite.path, sprite.header.name, again.path, again.header.name, hero.path, hero.header.name]).toEqual([
      "assets/Player_Sprite_2.sprite.hasset", "Player Sprite 2",
      "assets/Player_Sprite_3.sprite.hasset", "Player Sprite 3",
      "assets/My_Hero_2_2.class.hasset", "My Hero 2",
    ]);
  });

  it("lets assets of different types share a name and numbers their files, whichever way they arrive", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Rock.hasset", { guid: "enum", type: "Enum", name: "Rock" });
    await writeAsset(storage, "assets/Stone.hasset", { guid: "structure", type: "Structure", name: "Stone" });
    await writeAsset(storage, "assets/b/Rock.hasset", { guid: "model", type: "Model", name: "Rock" });
    await writeAsset(storage, "assets/b/Other.hasset", { guid: "enum-b", type: "Enum", name: "rock" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const bytes = await storage.readBinary("assets/Rock.hasset");

    const renamed = await registry.renameAsset("structure", "Rock");
    const [imported] = await registry.importFile("project", "", "Rock.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    const path = registry.newAssetPath("project", "", "Rock", ".hasset");
    expect(registry.isAssetNameTaken("project", "", "Rock", "ScriptInterface")).toBe(false);
    const created = await registry.createAsset("project", path, { type: "ScriptInterface", name: "Rock", guid: "interface", version: 1, dependencies: [], payload: {}, chunks: [] });
    const moved = await registry.moveAsset("model", "project", { folder: "" });
    const copy = await registry.copyAsset("enum", "project", "b");
    const duplicate = await registry.duplicateAsset("enum", "project", "");
    expect([renamed, imported!, created, moved, copy, duplicate].map((asset) => [asset.path, asset.header.name])).toEqual([
      ["assets/Rock_2.hasset", "Rock"], ["assets/Rock_3.hasset", "Rock"], ["assets/Rock_4.hasset", "Rock"],
      ["assets/Rock_5.hasset", "Rock"], ["assets/b/Rock_2.hasset", "Rock 2"], ["assets/Rock_2_2.hasset", "Rock 2"],
    ]);
    // Nothing was written over the first Rock, and every asset kept a file of its own.
    expect(await storage.readBinary("assets/Rock.hasset")).toEqual(bytes);
    expect(new Set(registry.list().map((asset) => asset.path)).size).toBe(registry.list().length);
    // A second one of the type is still refused.
    await expect(registry.moveAsset("enum-b", "project", { folder: "" })).rejects.toThrow('An asset named "rock" already exists in this folder.');
    await expect(registry.renameAsset("structure", "Rock")).resolves.toMatchObject({ path: "assets/Rock_2.hasset" });
  });

  it("refuses a new path that differs from an existing asset's only by case, as macOS, Windows and iOS disks do", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Names/Dup.hasset", { guid: "dup", type: "Enum", name: "Dup" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const result = { type: "Enum", name: "dup", guid: "dup-lower", version: 1, dependencies: [], payload: {}, chunks: [] };
    await expect(registry.createAsset("project", "Names/dup.hasset", result)).rejects.toThrow('A file named "Dup.hasset" already exists here. Names that differ only by letter case cannot share a folder.');
    // The file-name rule numbers past it instead.
    expect(registry.newAssetPath("project", "Names", "dup", ".hasset")).toBe("Names/dup_2.hasset");
    await expect(registry.createFolder("project", "names")).rejects.toThrow('A folder named "Names" already exists here. Names that differ only by letter case cannot share a folder.');
  });

  describe("the portable (Windows) path rule", () => {
    /** A folder path under assets/ of exactly `length` characters (with `assets/`). */
    const folderOf = (length: number) => "f".repeat(length - "assets/".length);

    it("refuses Rename, New Asset and Duplicate whose file path would pass 160 characters, before writing", async () => {
      const storage = await createStorage();
      // assets/<folder>/Rock.hasset is 160 characters: it fits; a longer name does not.
      const folder = folderOf(160 - "/Rock.hasset".length);
      await writeAsset(storage, `assets/${folder}/Rock.hasset`, { guid: "rock", type: "Texture", name: "Rock" });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      expect(registry.getByGuid("rock")!.path).toHaveLength(160);
      expect(() => registry.newAssetPath("project", folder, "Rocks", ".hasset")).toThrow("would be 161 characters long");
      await expect(registry.renameAsset("rock", "Rocks")).rejects.toThrow(
        `The path assets/${folder}/Rocks.hasset would be 161 characters long. Project paths stay within 160 characters so the project opens on Windows. Choose a shorter name, or a folder nearer the top of the project.`,
      );
      // A copy's number lengthens the name: refused, never shortened.
      await expect(registry.duplicateAsset("rock", "project", folder)).rejects.toThrow("would be 162 characters long");
      expect(await storage.readdir(`assets/${folder}`)).toEqual([expect.objectContaining({ name: "Rock.hasset" })]);
      expect(registry.getByGuid("rock")!.path).toBe(`assets/${folder}/Rock.hasset`);
    });

    it("refuses a folder move, rename or copy that would take anything in it past the limit, naming the longest", async () => {
      const storage = await createStorage();
      // 150 characters now; under a 20-character parent it would be 171.
      const deep = `assets/Props/${"d".repeat(150 - "assets/Props/".length - "/Rock.hasset".length)}/Rock.hasset`;
      await writeAsset(storage, deep, { guid: "rock", type: "Texture", name: "Rock" });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      await registry.createFolder("project", "LongParentFolderName");
      const moved = deep.replace("assets/Props/", "assets/LongParentFolderName/Props/");
      expect(registry.folderMoveError("project", "Props", "LongParentFolderName")).toBe(
        `The path ${moved} would be ${moved.length} characters long. Project paths stay within 160 characters so the project opens on Windows. Choose a shorter name, or a folder nearer the top of the project.`,
      );
      await expect(registry.moveFolder("project", "Props", "LongParentFolderName")).rejects.toThrow(`would be ${moved.length} characters long`);
      await expect(registry.moveFolder("project", "Props", "", "PropsWithAMuchLongerName")).rejects.toThrow("characters long");
      await expect(registry.copyFolder("project", "Props", "LongParentFolderName")).rejects.toThrow("characters long");
      // Nothing moved or was copied.
      expect(registry.getByGuid("rock")!.path).toBe(deep);
      expect(await storage.exists("assets/LongParentFolderName/Props")).toBe(false);
      // A rename that keeps every path within the limit goes through.
      expect(registry.folderMoveError("project", "Props", "", "Prop")).toBeNull();
    });

    it("refuses New Folder and a move into a folder whose name differs from one there only by case, naming it", async () => {
      const storage = await createStorage();
      await writeAsset(storage, "assets/Textures/Rock.hasset", { guid: "rock", type: "Texture", name: "Rock" });
      await writeAsset(storage, "assets/Other/Stone.hasset", { guid: "stone", type: "Texture", name: "Stone" });
      await writeAsset(storage, "assets/Ünïcode/Leaf.hasset", { guid: "leaf", type: "Texture", name: "Leaf" });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      const clash = 'A folder named "Textures" already exists here. Names that differ only by letter case cannot share a folder.';
      await expect(registry.createFolder("project", "TEXTURES")).rejects.toThrow(clash);
      await expect(registry.moveFolder("project", "Other", "", "textures")).rejects.toThrow(clash);
      // Non-ASCII letters fold too, composed or not.
      await expect(registry.createFolder("project", "U\u0308NI\u0308CODE")).rejects.toThrow('A folder named "Ünïcode" already exists here.');
      // Its own name in another case is a case-only rename of it, not a clash.
      await registry.moveFolder("project", "Other", "", "OTHER");
      expect(registry.getByGuid("stone")!.path).toBe("assets/OTHER/Stone.hasset");
    });

    it("refuses an import whose file path would pass the limit", async () => {
      const storage = await createStorage();
      const folder = folderOf(150);
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      await registry.createFolder("project", folder);
      await expect(registry.importFile("project", folder, "LongTextureName.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).rejects.toThrow("characters long");
      expect(registry.list()).toEqual([]);
    });
  });

  it("compares kept non-Latin letters without case too, and numbers within the byte limit", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Names/ամառ.hasset", { guid: "summer", type: "Enum", name: "ամառ" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.newAssetPath("project", "Names", "Ամառ", ".hasset")).toBe("Names/Ամառ_2.hasset");
    expect(registry.newAssetPath("project", "Names", "名前", ".hasset")).toBe("Names/名前.hasset");
  });

  it("never gives a copied or duplicated Class another Class's class id", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/a/Hero.class.hasset", { guid: "hero", type: "Class", name: "Hero" });
    await writeAsset(storage, "assets/b/Hero_1.class.hasset", { guid: "hero-1", type: "Class", name: "Hero_1" });
    await writeAsset(storage, "assets/c/Rock.hasset", { guid: "rock", type: "Texture", name: "Rock" });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    // Copy to Folder keeps the name and a free stem for other types, but Hero and Hero_1 are taken class ids.
    expect((await registry.copyAsset("rock", "project", "d")).path).toBe("assets/d/Rock.hasset");
    const copy = await registry.copyAsset("hero", "project", "d");
    expect(copy.path).toBe("assets/d/Hero_2.class.hasset");
    expect(copy.header.name).toBe("Hero");
    // `Hero 2` would be `Hero_2`, the copy's class id.
    const duplicate = await registry.duplicateAsset("hero", "project", "a");
    expect([duplicate.path, duplicate.header.name]).toEqual(["assets/a/Hero_2_2.class.hasset", "Hero 2"]);
  });

  it("gives a duplicated Class its own member ids, its references to its own members following, and points its reference to itself at the copy", async () => {
    const storage = await createStorage();
    const hero = {
      members: [
        { id: "var-health", kind: "variable", name: "Health", typeId: "float" },
        { id: "fn-heal", kind: "function", name: "Heal", pins: [] },
        { id: "ev-hit", kind: "event", name: "Hit", pins: [] },
        // A variable of its own type, defaulting to itself.
        { id: "var-next", kind: "variable", name: "Next", typeId: "asset", typeClassId: "Class", defaultValue: "hero" },
      ],
      nodes: [
        { id: "ev-hit", type: "flow.event.custom", position: { x: 0, y: 0 }, data: { name: "Hit", pins: [] } },
        { id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { memberId: "fn-heal", functionName: "Heal", classId: "Hero", implicitSelf: true } },
        // A Base member the copy reaches as Hero does: its id and Class stay.
        { id: "base-get", type: "variables.get", position: { x: 0, y: 0 }, data: { variableId: "base-armor", variableName: "Armor", classId: "Base" } },
      ],
      edges: [{ id: "e", source: "ev-hit", sourceHandle: "execOut", target: "call", targetHandle: "exec" }],
      functionGraphs: {
        "fn-heal": { nodes: [{ id: "get", type: "variables.get", position: { x: 0, y: 0 }, data: { variableId: "var-health", variableName: "Health" } }], edges: [] },
      },
    };
    await storage.mkdir("assets", true);
    await storage.writeBinary("assets/Hero.class.hasset", await encodeAssetDocument(
      { type: "Class", name: "Hero", guid: "hero", version: 1, payload: hero },
      { parentClass: "Base", headerMeta: { functions: [{ id: "fn-heal", name: "Heal", pins: [] }] } },
    ));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("hero", "project", "");
    const doc = (await decodeAssetDocument(await storage.readBinary(copy.path))).payload as typeof hero;
    const ids = doc.members.map((member) => member.id);
    expect(ids.some((id) => ["var-health", "fn-heal", "ev-hit", "var-next"].includes(id))).toBe(false);
    const [health, heal, hit] = ids;
    // Member ids are renewed while the copy is written, then the self reference is repointed with the same map.
    expect([copy.path, copy.header.name]).toEqual(["assets/Hero_2.class.hasset", "Hero 2"]);
    expect((doc.members[3] as { defaultValue?: unknown }).defaultValue).toBe(copy.header.guid);
    expect(doc.nodes.map((node) => [node.id, node.data])).toEqual([
      [hit, { name: "Hit", pins: [] }],
      ["call", { memberId: heal, functionName: "Heal", classId: "Hero_2", implicitSelf: true }],
      ["base-get", { variableId: "base-armor", variableName: "Armor", classId: "Base" }],
    ]);
    expect(doc.edges[0]).toMatchObject({ source: hit, target: "call" });
    expect(Object.keys(doc.functionGraphs)).toEqual([heal]);
    expect((doc.functionGraphs as Record<string, typeof hero.functionGraphs["fn-heal"]>)[heal!]!.nodes[0]!.data.variableId).toBe(health);
    expect(copy.header.payload.functions).toEqual([{ id: heal, name: "Heal", pins: [] }]);
    // The original keeps its ids.
    const original = (await decodeAssetDocument(await storage.readBinary("assets/Hero.class.hasset"))).payload as typeof hero;
    expect(original.members.map((member) => member.id)).toEqual(["var-health", "fn-heal", "ev-hit", "var-next"]);
  });

  it("duplicate an Enum asset: the copy's members get their own ids, and a folder copy's values follow its copied Enum", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets/kit", true);
    const team = { kind: "enum", guid: "team", name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }] };
    await storage.writeBinary("assets/kit/Team.hasset", await encodeAssetDocument({ type: "Enum", name: "Team", guid: "team", version: 1, payload: team }));
    const holder = { nodes: [], edges: [], members: [{ id: "var-side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-blue" }] };
    await storage.writeBinary("assets/kit/Holder.class.hasset", await encodeAssetDocument(
      { type: "Class", name: "Holder", guid: "holder", version: 1, payload: holder }, { parentClass: "Actor", dependencies: ["team"] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("team", "project", "kit");
    const members = ((await decodeAssetDocument(await storage.readBinary(copy.path))).payload as typeof team).members;
    expect(members.map((member) => member.name)).toEqual(["Red", "Blue"]);
    expect(members.some((member) => member.id === "m-red" || member.id === "m-blue")).toBe(false);
    expect(new Set(members.map((member) => member.id)).size).toBe(2);
    // The original keeps its ids, and so do values naming them.
    const original = (await decodeAssetDocument(await storage.readBinary("assets/kit/Team.hasset"))).payload as typeof team;
    expect(original.members.map((member) => member.id)).toEqual(["m-red", "m-blue"]);

    expect(await registry.copyFolder("project", "kit", "")).toBe("kit_2");
    const copiedTeam = registry.list().find((entry) => entry.path === "assets/kit_2/Team.hasset")!;
    const copiedBlue = ((await decodeAssetDocument(await storage.readBinary(copiedTeam.path))).payload as typeof team).members
      .find((member) => member.name === "Blue")!.id;
    expect(copiedBlue).not.toBe("m-blue");
    const copiedHolder = registry.list().find((entry) => entry.header.type === "Class" && entry.path.startsWith("assets/kit_2/"))!;
    const side = ((await decodeAssetDocument(await storage.readBinary(copiedHolder.path))).payload as typeof holder).members[0]!;
    expect(side).toMatchObject({ typeClassId: copiedTeam.header.guid, defaultValue: copiedBlue });
  });

  it("duplicate a Data Definition: the copy's fields get their own ids, and a folder copy's Data Tree entries follow its copied Definition", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets/kit", true);
    const item = { kind: "dataDefinition", fields: [{ id: "f-damage", name: "Damage", typeId: "float" }] };
    await storage.writeBinary("assets/kit/Item.datadefinition.hasset", await encodeAssetDocument({ guid: "item", type: "DataDefinition", name: "Item", version: 1, payload: item }));
    const tree = { kind: "dataTree", defaultDefinitionGuid: "item", entries: [
      { id: "sword", parentId: null, name: "Sword", values: { "f-damage": 12 }, schema: [{ id: "f-damage", name: "Damage", typeId: "float" }] },
    ] };
    await storage.writeBinary("assets/kit/Items.datatree.hasset", await encodeAssetDocument({ guid: "items", type: "DataTree", name: "Items", version: 1, payload: tree }, { dependencies: ["item"] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("item", "project", "kit");
    const fields = ((await decodeAssetDocument(await storage.readBinary(copy.path))).payload as typeof item).fields;
    expect(fields.map((field) => field.name)).toEqual(["Damage"]);
    expect(fields[0]!.id).not.toBe("f-damage");
    expect(((await decodeAssetDocument(await storage.readBinary("assets/kit/Item.datadefinition.hasset"))).payload as typeof item).fields[0]!.id).toBe("f-damage");

    expect(await registry.copyFolder("project", "kit", "")).toBe("kit_2");
    const copiedItem = registry.list().find((entry) => entry.path === "assets/kit_2/Item.datadefinition.hasset")!;
    const copiedDamage = ((await decodeAssetDocument(await storage.readBinary(copiedItem.path))).payload as typeof item).fields[0]!.id;
    expect(copiedDamage).not.toBe("f-damage");
    const copiedTree = registry.list().find((entry) => entry.path === "assets/kit_2/Items.datatree.hasset")!;
    const [entry] = ((await decodeAssetDocument(await storage.readBinary(copiedTree.path))).payload as typeof tree).entries;
    expect(entry).toMatchObject({ values: { [copiedDamage]: 12 }, schema: [{ id: copiedDamage, name: "Damage" }] });
    // The original tree keeps the original Definition's ids.
    expect(((await decodeAssetDocument(await storage.readBinary("assets/kit/Items.datatree.hasset"))).payload as typeof tree).entries[0]!.values).toEqual({ "f-damage": 12 });
  });

  it("duplicate a Structure asset: the copy's fields get their own ids, and a folder copy's values and pins follow its copied Structure", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets/kit", true);
    const stats = { kind: "structure", guid: "stats", name: "Stats", fields: [{ id: "f-speed", name: "Speed", typeId: "float" }] };
    await storage.writeBinary("assets/kit/Stats.hasset", await encodeAssetDocument({ type: "Structure", name: "Stats", guid: "stats", version: 1, payload: stats }));
    const holder = {
      nodes: [{ id: "make", type: "struct.make", position: { x: 0, y: 0 }, data: { structGuid: "stats", "default:f-speed": 3 } }],
      edges: [{ id: "e", source: "make", sourceHandle: "out", target: "x", targetHandle: "in" }, { id: "w", source: "y", sourceHandle: "out", target: "make", targetHandle: "f-speed" }],
      members: [{ id: "var-stats", kind: "variable", name: "Stats", typeId: "struct", typeClassId: "stats", defaultValue: { "f-speed": 2 } }],
    };
    await storage.writeBinary("assets/kit/Holder.class.hasset", await encodeAssetDocument(
      { type: "Class", name: "Holder", guid: "holder", version: 1, payload: holder }, { parentClass: "Actor", dependencies: ["stats"] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("stats", "project", "kit");
    const fields = ((await decodeAssetDocument(await storage.readBinary(copy.path))).payload as typeof stats).fields;
    expect(fields.map((field) => field.name)).toEqual(["Speed"]);
    expect(fields[0]!.id).not.toBe("f-speed");
    const original = (await decodeAssetDocument(await storage.readBinary("assets/kit/Stats.hasset"))).payload as typeof stats;
    expect(original.fields[0]!.id).toBe("f-speed");

    expect(await registry.copyFolder("project", "kit", "")).toBe("kit_2");
    const copiedStats = registry.list().find((entry) => entry.path === "assets/kit_2/Stats.hasset")!;
    const copiedSpeed = ((await decodeAssetDocument(await storage.readBinary(copiedStats.path))).payload as typeof stats).fields[0]!.id;
    expect(copiedSpeed).not.toBe("f-speed");
    const copiedHolder = registry.list().find((entry) => entry.header.type === "Class" && entry.path.startsWith("assets/kit_2/"))!;
    const payload = (await decodeAssetDocument(await storage.readBinary(copiedHolder.path))).payload as typeof holder;
    expect(payload.members[0]).toMatchObject({ typeClassId: copiedStats.header.guid, defaultValue: { [copiedSpeed]: 2 } });
    expect(payload.nodes[0]!.data).toEqual({ structGuid: copiedStats.header.guid, [`default:${copiedSpeed}`]: 3 });
    expect(payload.edges[1]!.targetHandle).toBe(copiedSpeed);
  });

  it("preserves .scene.hasset when duplicating a scene", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await storage.writeBinary(
      "assets/main.scene.hasset",
      await encodeAssetDocument({
        type: "Scene",
        name: "main",
        guid: "scene-1",
        version: 1,
        payload: { name: "Main", actors: [] },
      }),
    );

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const copy = await registry.duplicateAsset("scene-1", "project", "");
    expect(copy.path).toBe("assets/main_2.scene.hasset");
    expect(copy.header.name).toBe("main 2");
    const copyBytes = await storage.readBinary(copy.path);
    const copyDoc = await decodeAssetDocument(copyBytes);
    expect(copyDoc.payload.name).toBe("main 2");
  });

  it("rewrites scene payload name when renaming a Scene asset", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const bytes = await encodeAssetDocument({
      type: "Scene",
      name: "main",
      guid: "scene-rename",
      version: 1,
      payload: { name: "Main", actors: [] },
    });
    await storage.writeBinary("assets/main.scene.hasset", bytes);

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const renamed = await registry.renameAsset("scene-rename", "Arena");
    expect(renamed.header.name).toBe("Arena");
    const renamedDoc = await decodeAssetDocument(
      await storage.readBinary(renamed.path),
    );
    expect(renamedDoc.payload.name).toBe("Arena");
  });

  it.each([
    ["Material", ".material.hasset", undefined],
    // Pickers and catalogs read these closed: a save keeps what they need, the name included, in the header's payload.
    ["GlobalEvent", ".event.hasset", { name: "Old", fields: [] }],
    ["Enum", ".enum.hasset", { name: "Old", members: [] }],
  ])("rewrites the payload name when renaming and duplicating a %s", async (type, suffix, headerPayload) => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await storage.writeBinary(
      `assets/Old${suffix}`,
      await encodeAssetDocument({ type, name: "Old", guid: "doc-1", version: 1, payload: { name: "Old", nodes: [] } }, { headerMeta: headerPayload }),
    );
    await storage.writeBinary(
      `assets/Plain${suffix}`,
      await encodeAssetDocument({ type, name: "Plain", guid: "doc-2", version: 1, payload: { nodes: [] } }),
    );

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const renamed = await registry.renameAsset("doc-1", "Fresh");
    const renamedBytes = await storage.readBinary(renamed.path);
    expect((await decodeAssetDocument(renamedBytes)).payload).toEqual({ name: "Fresh", nodes: [] });
    const named = (name: string) => headerPayload ? { ...headerPayload, name } : {};
    expect([renamed.header.payload, readHassetHeader(renamedBytes).payload]).toEqual([named("Fresh"), named("Fresh")]);
    const copy = await registry.duplicateAsset("doc-1", "project", "");
    const copyBytes = await storage.readBinary(copy.path);
    expect((await decodeAssetDocument(copyBytes)).payload).toEqual({ name: copy.header.name, nodes: [] });
    expect(copy.header.name).not.toBe("Fresh");
    expect([copy.header.payload, readHassetHeader(copyBytes).payload]).toEqual([named(copy.header.name), named(copy.header.name)]);

    // A payload without a name keeps none: the header holds the asset's name.
    const plain = await registry.renameAsset("doc-2", "Smooth");
    const plainDoc = await decodeAssetDocument(await storage.readBinary(plain.path));
    expect(plainDoc.payload).toEqual({ nodes: [] });
  });

  it("refuses to overwrite an existing asset path", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", {
      guid: "tex-1",
      type: "Texture",
      name: "tex",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await expect(
      registry.createAsset("project", "tex.hasset", {
        type: "Texture",
        name: "tex",
        guid: "tex-2",
        version: 1,
        dependencies: [],
        parentClass: null,
        payload: {},
        chunks: [],
      }),
    ).rejects.toThrow(/already exists/i);
    expect(registry.getByGuid("tex-1")?.header.guid).toBe("tex-1");
  });

  it("refuses to create a folder that already exists", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.createFolder("project", "fx");
    await expect(registry.createFolder("project", "fx")).rejects.toThrow(
      /already exists/i,
    );
  });

  it("renames an asset path while keeping the guid", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/old.hasset", {
      guid: "tex-1",
      type: "Texture",
      name: "old",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const renamed = await registry.renameAsset("tex-1", "shiny");
    expect(renamed.header.guid).toBe("tex-1");
    expect(renamed.path).toBe("assets/shiny.hasset");
    expect(renamed.header.name).toBe("shiny");
  });

  it.each([
    ["SceneLayer", ".scenelayer.hasset"],
    ["MaterialInstance", ".matinst.hasset"],
    ["BehaviourTree", ".bt.hasset"],
    ["Blackboard", ".blackboard.hasset"],
    ["Water", ".water.hasset"],
  ])("retains the %s editor identity when renaming and duplicating", async (type, suffix) => {
    const storage = await createStorage();
    await writeAsset(storage, `assets/Original${suffix}`, { guid: "original", type, name: "Original" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const renamed = await registry.renameAsset("original", "Renamed");
    expect(renamed.path).toBe(`assets/Renamed${suffix}`);
    const duplicate = await registry.duplicateAsset("original", "project");
    expect(duplicate.path).toBe(`assets/Renamed_2${suffix}`);
    expect(duplicate.header.type).toBe(type);
  });

  it("renames the display name as typed and the file to its safe name, refusing a name the folder already shows", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Player.class.hasset", { guid: "player", type: "Class", name: "Player" });
    await writeAsset(storage, "assets/Other.class.hasset", { guid: "other", type: "Class", name: "Other" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const renamed = await registry.renameAsset("player", "Hero 🤖 Ünïcødé");
    expect([renamed.path, renamed.header.name]).toEqual(["assets/Hero_Unicode.class.hasset", "Hero 🤖 Ünïcødé"]);
    expect(await storage.exists("assets/Player.class.hasset")).toBe(false);
    await expect(registry.renameAsset("other", "hero 🤖 ünïcødé")).rejects.toThrow('An asset named "hero 🤖 ünïcødé" already exists in this folder.');
    await expect(registry.renameAsset("player", "../Other")).rejects.toThrow(/path separators/);
    // A different name with the same safe file name is numbered.
    const numbered = await registry.renameAsset("other", "Hero Unicode");
    expect([numbered.path, numbered.header.name]).toEqual(["assets/Hero_Unicode_2.class.hasset", "Hero Unicode"]);
    // A case-only change of the name changes the file's case, never numbers it against itself.
    const recased = await registry.renameAsset("other", "hero unicode");
    expect([recased.path, recased.header.name]).toEqual(["assets/hero_unicode_2.class.hasset", "hero unicode"]);
    const fresh = new AssetRegistry(storage);
    await fresh.mountRoot(projectContentRoot());
    expect([fresh.getByGuid("player")?.path, fresh.getByGuid("player")?.header.name]).toEqual(["assets/Hero_Unicode.class.hasset", "Hero 🤖 Ünïcødé"]);
  });

  it("moves a folder and all assets under it", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", {
      guid: "spark-1",
      type: "Texture",
      name: "spark",
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.moveFolder("project", "fx", "effects");
    expect(registry.getByGuid("spark-1")?.path).toBe(
      "assets/effects/fx/spark.hasset",
    );
    expect(await storage.exists("assets/fx/spark.hasset")).toBe(false);
  });

  it("duplicates a folder as a sibling with new asset guids", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", {
      guid: "spark-1",
      type: "Texture",
      name: "spark",
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.createFolder("project", "fx/nested");

    const pairs: string[][] = [];
    const copied = await registry.duplicateFolder("project", "fx", { onCopied: (...pair) => pairs.push(pair) });
    expect(copied).toBe("fx_2");
    expect(pairs).toEqual([["spark-1", registry.getByPath("assets/fx_2/spark.hasset")!.header.guid]]);
    expect(registry.folderTree("project").children.map((c) => c.name).sort()).toEqual(
      ["fx", "fx_2"],
    );
    const copyAsset = registry.list().find((a) => a.path === "assets/fx_2/spark.hasset");
    expect(copyAsset).toBeDefined();
    expect(copyAsset?.header.guid).not.toBe("spark-1");
    expect(copyAsset?.header.name).toBe("spark");
    expect(registry.getByGuid("spark-1")?.path).toBe("assets/fx/spark.hasset");
    const nested = registry
      .folderTree("project")
      .children.find((c) => c.path === "assets/fx_2")
      ?.children.find((c) => c.name === "nested");
    expect(nested).toBeDefined();
  });

  it("points a copied folder's references at the copies inside it and keeps references to outside assets", async () => {
    const storage = await createStorage();
    const writeDocument = async (path: string, type: string, guid: string, payload: Record<string, unknown>, metadata: {
      parentClass?: string;
      dependencies?: string[];
      classReferences?: string[];
      headerMeta?: Record<string, unknown>;
    } = {}) => {
      const name = path.slice(path.lastIndexOf("/") + 1).replace(/(\.class|\.scene|\.datadefinition|\.datatree)?\.hasset$/, "");
      await storage.mkdir(path.slice(0, path.lastIndexOf("/")), true);
      await storage.writeBinary(path, await encodeAssetDocument({ type, name, guid, version: 1, payload }, {
        parentClass: metadata.parentClass ?? null,
        headerMeta: metadata.headerMeta,
        dependencyMetadata: {
          dependencyMetadataVersion: 1,
          dependencies: metadata.dependencies ?? [],
          requiredDependencies: metadata.dependencies ?? [],
          ...(type === "Class" ? { requiredVariableNames: [] } : {}),
          ...(metadata.classReferences ? { classReferences: metadata.classReferences, requiredClassReferences: metadata.classReferences } : {}),
        },
      }));
    };
    // Outside the copied folder.
    await writeAsset(storage, "assets/shared/stone.hasset", { guid: "tex-stone", type: "Texture", name: "stone" });
    await writeAsset(storage, "assets/Base.class.hasset", { guid: "class-base", type: "Class", name: "Base" });
    const loot = { kind: "dataDefinition", fields: [{ id: "icon", name: "Icon", typeId: "asset" }] };
    await writeDocument("assets/defs/Loot.datadefinition.hasset", "DataDefinition", "def-loot", loot, { headerMeta: loot });
    // Inside: Texture -> Material -> Class prefab -> Scene, a Class deriving from a copied Class, and a nested Sprite.
    await writeAsset(storage, "assets/kit/brick.hasset", { guid: "tex-brick", type: "Texture", name: "brick" });
    await writeDocument("assets/kit/wall.hasset", "Material", "mat-wall", {
      nodes: [
        { id: "albedo", type: "texture", properties: { texture: "tex-brick" } },
        { id: "detail", type: "texture", properties: { texture: "tex-stone" } },
      ],
    }, { dependencies: ["tex-brick", "tex-stone"] });
    await writeDocument("assets/kit/Enemy.class.hasset", "Class", "class-enemy", {
      prefab: { components: [{ id: "mesh", classId: "MeshComponent", properties: { materialGuid: "mat-wall" } }] },
    }, { parentClass: "Base", dependencies: ["mat-wall", "class-base"], classReferences: ["Base"] });
    await writeDocument("assets/kit/Boss.class.hasset", "Class", "class-boss", { members: [] }, {
      parentClass: "Enemy", dependencies: ["class-enemy"], classReferences: ["Enemy"],
    });
    await writeDocument("assets/kit/levels/arena.scene.hasset", "Scene", "scene-arena", {
      name: "arena",
      actors: [
        { id: "a1", classId: "Enemy", components: [{ id: "mesh", classId: "MeshComponent", properties: { materialGuid: "mat-wall" } }] },
        { id: "a2", classId: "Base", components: [{ id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "tex-stone" } }] },
      ],
    }, { dependencies: ["class-enemy", "mat-wall", "class-base", "tex-stone"], classReferences: ["Enemy", "Base"] });
    // Its Definition is outside the folder: only that schema says Icon is an asset reference.
    await writeDocument("assets/kit/drops.datatree.hasset", "DataTree", "tree-drops", {
      kind: "dataTree", entries: [{ id: "coin", definitionGuid: "def-loot", values: { icon: "tex-brick" } }],
    }, { dependencies: ["def-loot", "tex-brick"] });
    await writeDocument("assets/kit/sprites/hero.hasset", "Sprite", "sprite-hero", { textureGuid: "tex-brick" }, { dependencies: ["tex-brick"] });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(await registry.copyFolder("project", "kit", "")).toBe("kit_2");

    const copyAt = (path: string) => {
      const asset = registry.list().find((entry) => entry.path === path);
      expect(asset, path).toBeDefined();
      return asset!;
    };
    const documentAt = async (path: string) => (await decodeAssetDocument(await storage.readBinary(path))).payload;
    const brick = copyAt("assets/kit_2/brick.hasset").header.guid;
    const wall = copyAt("assets/kit_2/wall.hasset");
    // Class ids come from file stems and stay unique, so the copies are Enemy_2 and Boss_2.
    const enemy = copyAt("assets/kit_2/Enemy_2.class.hasset");
    const boss = copyAt("assets/kit_2/Boss_2.class.hasset");
    const arena = copyAt("assets/kit_2/levels/arena.scene.hasset");
    const hero = copyAt("assets/kit_2/sprites/hero.hasset");

    expect(await documentAt(wall.path)).toEqual({
      nodes: [
        { id: "albedo", type: "texture", properties: { texture: brick } },
        { id: "detail", type: "texture", properties: { texture: "tex-stone" } },
      ],
    });
    expect(wall.header.dependencies).toEqual([brick, "tex-stone"]);

    expect(await documentAt(enemy.path)).toEqual({
      prefab: { components: [{ id: "mesh", classId: "MeshComponent", properties: { materialGuid: wall.header.guid } }] },
    });
    expect(enemy.header.parentClass).toBe("Base");
    expect(enemy.header.dependencies).toEqual([wall.header.guid, "class-base"]);

    expect(boss.header.parentClass).toBe("Enemy_2");
    expect(boss.header.dependencies).toEqual([enemy.header.guid]);
    expect(boss.header.classReferences).toEqual(["Enemy_2"]);

    expect(await documentAt(arena.path)).toEqual({
      name: "arena",
      actors: [
        { id: "a1", classId: "Enemy_2", components: [{ id: "mesh", classId: "MeshComponent", properties: { materialGuid: wall.header.guid } }] },
        { id: "a2", classId: "Base", components: [{ id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "tex-stone" } }] },
      ],
    });
    expect(arena.header.dependencies).toEqual([enemy.header.guid, wall.header.guid, "class-base", "tex-stone"]);
    expect(arena.header.classReferences).toEqual(["Enemy_2", "Base"]);

    expect(await documentAt(hero.path)).toEqual({ textureGuid: brick });
    expect(await documentAt(copyAt("assets/kit_2/drops.datatree.hasset").path)).toEqual({
      kind: "dataTree", entries: [{ id: "coin", definitionGuid: "def-loot", values: { icon: brick } }],
    });
    expect(hero.header.payload.atlasTextures).toEqual([brick]);

    // The originals keep pointing at each other, and only the copies use the copied Texture.
    expect(await documentAt("assets/kit/levels/arena.scene.hasset")).toMatchObject({
      actors: [{ classId: "Enemy", components: [{ properties: { materialGuid: "mat-wall" } }] }, { classId: "Base" }],
    });
    expect(registry.getByGuid("class-boss")?.header.parentClass).toBe("Enemy");
    expect(registry.showReferences("tex-brick").inbound).toEqual(["mat-wall", "sprite-hero", "tree-drops"]);
    expect(registry.showReferences(brick).inbound).toEqual(
      [hero.header.guid, wall.header.guid, copyAt("assets/kit_2/drops.datatree.hasset").header.guid].sort(),
    );
  });

  it("renames a folder in place through moveFolder with a new name", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", {
      guid: "spark-1",
      type: "Texture",
      name: "spark",
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.moveFolder("project", "fx", "", "vfx");
    expect(registry.getByGuid("spark-1")?.path).toBe(
      "assets/vfx/spark.hasset",
    );
    expect(await storage.exists("assets/fx/spark.hasset")).toBe(false);
  });

  it("copies a folder into another parent", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", {
      guid: "spark-1",
      type: "Texture",
      name: "spark",
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.createFolder("project", "effects");
    const copied = await registry.copyFolder("project", "fx", "effects");
    expect(copied).toBe("effects/fx");
    expect(registry.list().some((a) => a.path === "assets/effects/fx/spark.hasset")).toBe(
      true,
    );
    expect(registry.getByGuid("spark-1")?.path).toBe("assets/fx/spark.hasset");
  });

  it("uses a root's own storage and refuses writes on read-only roots", async () => {
    const project = await createStorage();
    await writeAsset(project, "assets/main.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
    });
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await writeAsset(engine, "starter/assets/hero.class.hasset", {
      guid: "hero-1",
      type: "Class",
      name: "StarterActor",
    });

    const registry = new AssetRegistry(project);
    await registry.mountRoot(projectContentRoot());
    const pluginRoot: ContentRoot = {
      id: "plugin:engine-1",
      kind: "plugin",
      pathPrefix: "starter/assets",
      readOnly: true,
      storage: engine,
    };
    await registry.mountRoot(pluginRoot);

    expect(registry.storageFor("plugin:engine-1")).toBe(engine);
    expect(registry.getByGuid("hero-1")?.rootId).toBe("plugin:engine-1");
    expect(registry.listDocumentPaths({ rootId: "project" })).toEqual({
      scenes: ["assets/main.scene.hasset"],
      graphs: [],
    });
    await expect(
      registry.createAsset("plugin:engine-1", "extra.class.hasset", {
        guid: "extra-1",
        type: "Class",
        name: "Extra",
        version: 1,
        dependencies: [],
        parentClass: "Actor",
        payload: {},
        chunks: [],
      }),
    ).rejects.toThrow(/read-only/i);
  });

  it("records DirEntry mtime on indexed assets", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", {
      guid: "tex-mtime",
      type: "Texture",
      name: "tex",
    });
    const expected = (await storage.stat("assets/tex.hasset")).mtime;
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.getByGuid("tex-mtime")?.mtime).toBe(expected);
  });

  it("records the written file's mtime after a rename, a duplicate and a Font attach", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", { guid: "tex", type: "Texture", name: "tex" });
    await writeAsset(storage, "assets/Ui.hasset", { guid: "font", type: "Font", name: "Ui" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.renameAsset("tex", "Renamed");
    const copy = await registry.duplicateAsset("tex", "project");
    await registry.importFile("project", "", "Ui.facetype.json", new TextEncoder().encode('{"glyphs":{}}'));
    expect(registry.getByGuid("font")!.header.chunks.some((chunk) => chunk.id === "facetype-glyphs")).toBe(true);
    for (const guid of ["tex", copy.header.guid, "font"]) {
      const asset = registry.getByGuid(guid)!;
      expect(asset.mtime).not.toBeNull();
      expect(asset.mtime).toBe((await storage.stat(asset.path)).mtime);
    }
  });

  it("attaches a representation to the Font of its name in the import folder, and to no Font when the name is ambiguous", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/a/Ui.hasset", { guid: "font-a", type: "Font", name: "Ui" });
    await writeAsset(storage, "assets/b/Ui.hasset", { guid: "font-b", type: "Font", name: "Ui" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const glyphs = () => new TextEncoder().encode('{"glyphs":{}}');
    const hasGlyphs = (guid: string) => registry.getByGuid(guid)!.header.chunks.some((chunk) => chunk.id === "facetype-glyphs");

    expect(await registry.importFile("project", "a", "Ui.facetype.json", glyphs())).toEqual([]);
    expect([hasGlyphs("font-a"), hasGlyphs("font-b")]).toEqual([true, false]);
    // Two Fonts named Ui and neither in this folder: the import makes its own.
    const created = await registry.importFile("project", "c", "Ui.facetype.json", glyphs());
    expect(created.map((asset) => [asset.header.type, asset.path])).toEqual([["Font", "assets/c/Ui.hasset"]]);
    expect(hasGlyphs("font-b")).toBe(false);
  });

  it("attaches MSDF into a saved Font's document, keeping its source and fallbacks", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    // Saved from the Font editor: the payload lives in the document chunk.
    await storage.writeBinary("assets/Ui.hasset", await encodeAssetDocument({
      type: "Font", name: "Ui", guid: "font", version: 1,
      payload: createFontPayload("Ui", { fallbackGuids: ["fallback"], representations: { source: true } }) as unknown as Record<string, unknown>,
    }, { extraChunks: [{ id: "source", kind: "font", mime: "font/ttf", data: new Uint8Array([1, 2, 3]) }] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    const json = new TextEncoder().encode(JSON.stringify({ pages: ["Ui-msdf.png"], chars: [] }));
    await registry.importFile("project", "", "Ui-msdf.json", json, { sidecars: { "Ui-msdf.png": new Uint8Array([9]) } });
    const expected = {
      family: "Ui",
      fallbackGuids: ["fallback"],
      representations: { source: true, facetype: false, msdfJson: true, msdfPng: true, msdf: true },
    };
    expect((await decodeAssetDocument(await storage.readBinary("assets/Ui.hasset"))).payload).toMatchObject(expected);
    expect(registry.getByGuid("font")!.header.payload).toMatchObject(expected);

    // Removing the atlas drops both chunks and both flags from the document and the header, and keeps the rest.
    await registry.removeFontMsdfAtlas("font");
    const removed = { ...expected, representations: { source: true, facetype: false, msdfJson: false, msdfPng: false, msdf: false } };
    expect((await decodeAssetDocument(await storage.readBinary("assets/Ui.hasset"))).payload).toMatchObject(removed);
    expect(registry.getByGuid("font")!.header.payload).toMatchObject(removed);
    expect(registry.getByGuid("font")!.header.chunks.map((chunk) => chunk.id).sort()).toEqual(["document", "source"]);
    expect(await registry.readChunk("font", "source")).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("fails a pending Texture's encode that has no source pixels instead of leaving it pending", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await storage.writeBinary("assets/tex.hasset", await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "tex", type: "Texture", name: "tex", engineVersion: "0.0.0", version: 1, mode: "thin",
        dependencies: [], parentClass: null, payload: { usage: "albedo", compressionState: "pending" },
      },
      chunks: [],
    }));
    const registry = new AssetRegistry(storage);
    registry.setEncodePipeline(new EncodeQueue({ onComplete: async () => {} }));
    await registry.mountRoot(projectContentRoot());

    expect(await registry.requeueUncompressedTextures()).toBe(0);
    expect(registry.getByGuid("tex")!.header.payload).toMatchObject({
      compressionState: "encode_failed",
      encodeError: "The Texture has no source pixels to encode.",
    });
  });

  it("gives overlapping copies of one folder different names", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark", type: "Texture", name: "spark" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());

    const copies = await Promise.all([registry.duplicateFolder("project", "fx"), registry.duplicateFolder("project", "fx")]);
    expect(copies.sort()).toEqual(["fx_2", "fx_3"]);
    for (const copy of copies) expect(registry.getByPath(`assets/${copy}/spark.hasset`)).toBeDefined();
  });
});

describe("AssetRegistry generation", () => {
  /** Every read the editor derives registry views from; none may advance the generation. */
  function readEverything(registry: AssetRegistry): void {
    registry.list();
    registry.list({ type: "Texture" });
    registry.getByGuid("tex-1");
    registry.getByPath("assets/tex.hasset");
    registry.folderTree("project");
    registry.listRoots();
    registry.showReferences("tex-1");
    registry.listDocumentPaths();
    registry.isAtlasTexture("tex-1");
  }

  it("advances on every index, folder, root and compression change, and never on reads", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", { guid: "tex-1", type: "Texture", name: "tex" });
    await writeAsset(storage, "assets/fx/spark.hasset", { guid: "spark-1", type: "Texture", name: "spark" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const plugin: ContentRoot = { id: "plugin:p", kind: "plugin", pathPrefix: "plugin/assets", readOnly: true };

    const mutations: Array<[string, () => Promise<unknown> | unknown]> = [
      ["create", () => registry.createAsset("project", "mat.hasset", {
        guid: "mat-1", type: "Material", name: "mat", version: 1, dependencies: ["tex-1"], payload: {}, chunks: [],
      })],
      ["reindex a saved file", async () => {
        await writeAsset(storage, "assets/tex.hasset", { guid: "tex-1", type: "Texture", name: "saved" });
        await registry.reindexPath("assets/tex.hasset");
      }],
      ["compression state", () => registry.setCompressionState("tex-1", "encode_failed", { error: "boom" })],
      ["rename", () => registry.renameAsset("mat-1", "shiny")],
      ["move", () => registry.moveAsset("mat-1", "project", "materials/shiny.hasset")],
      ["create folder", () => registry.createFolder("project", "empty")],
      ["move folder", () => registry.moveFolder("project", "empty", "", "renamed")],
      ["delete folder", () => registry.deleteFolder("project", "renamed")],
      ["placeholder", () => registry.indexPlaceholder("missing-1")],
      ["delete", () => registry.deleteAsset("spark-1")],
      ["mount root", () => registry.mountRoot(plugin)],
      ["unmount root", () => registry.unmountRoot("plugin:p")],
    ];

    let previous = registry.generation;
    for (const [label, mutate] of mutations) {
      await mutate();
      const after = registry.generation;
      expect(after, label).toBeGreaterThan(previous);
      readEverything(registry);
      expect(registry.generation, `reads after ${label}`).toBe(after);
      previous = after;
    }
    expect(registry.getByGuid("tex-1")?.header.payload.compressionState).toBe("encode_failed");
    expect(registry.getByGuid("mat-1")?.path).toBe("assets/materials/shiny.hasset");
  });

  it("never moves backwards or repeats when a remount replaces the registry", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/tex.hasset", { guid: "tex-1", type: "Texture", name: "tex" });
    const clock = new RegistryGenerationClock();
    const first = new AssetRegistry(storage, { generationClock: clock });
    await first.mountRoot(projectContentRoot());
    await first.createFolder("project", "a");
    await first.createFolder("project", "b");
    const seen = first.generation;

    // A fresh scan of fewer entries than the old registry ever indexed.
    await storage.remove("assets/a");
    await storage.remove("assets/b");
    const second = new AssetRegistry(storage, { generationClock: clock });
    await second.mountRoot(projectContentRoot());
    expect(second.generation).toBeGreaterThan(seen);

    // A write still landing on the replaced registry is not lost either.
    const beforeLateWrite = second.generation;
    await first.setCompressionState("tex-1", "pending");
    expect(second.generation).toBeGreaterThan(beforeLateWrite);
  });

  it("resolves symbolic class references against the catalog as it is after a rename", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const dependencyMetadata = { dependencyMetadataVersion: 1, dependencies: [], requiredDependencies: [], requiredVariableNames: [] };
    await storage.writeBinary("assets/Goblin.class.hasset", await encodeAssetDocument(
      { type: "Class", name: "Goblin", guid: "class-goblin", version: 1, payload: { members: [] } },
      { parentClass: null, dependencyMetadata },
    ));
    await storage.writeBinary("assets/level.scene.hasset", await encodeAssetDocument(
      { type: "Scene", name: "level", guid: "scene", version: 1, payload: { name: "level", actors: [{ id: "a", classId: "Goblin", components: [] }] } },
      { parentClass: null, dependencyMetadata: { ...dependencyMetadata, classReferences: ["Goblin"], requiredClassReferences: ["Goblin"] } },
    ));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.dependenciesFor("scene")).toEqual(["class-goblin"]);
    expect(registry.requiredDependenciesFor("scene")).toEqual(["class-goblin"]);
    expect(registry.showReferences("class-goblin").inbound).toEqual(["scene"]);

    await registry.renameAsset("class-goblin", "Orc");
    expect(registry.dependenciesFor("scene")).toEqual([]);
    expect(() => registry.requiredDependenciesFor("scene")).toThrow("requires missing Class Goblin");
    expect(() => registry.requiredDependenciesFor("scene")).toThrow("requires missing Class Goblin");
    expect(registry.showReferences("class-goblin").inbound).toEqual([]);

    await registry.renameAsset("class-goblin", "Goblin");
    expect(registry.requiredDependenciesFor("scene")).toEqual(["class-goblin"]);
    expect(registry.showReferences("class-goblin").inbound).toEqual(["scene"]);
  });

  it("reports each Class's symbolic referrers together and follows referrers that are removed or added", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const base = { dependencyMetadataVersion: 1, dependencies: [], requiredDependencies: [], requiredVariableNames: [] };
    const writeClass = async (name: string, guid: string) => storage.writeBinary(`assets/${name}.class.hasset`, await encodeAssetDocument(
      { type: "Class", name, guid, version: 1, payload: { members: [] } }, { parentClass: null, dependencyMetadata: base },
    ));
    const writeScene = async (guid: string, classes: string[]) => storage.writeBinary(`assets/${guid}.scene.hasset`, await encodeAssetDocument(
      { type: "Scene", name: guid, guid, version: 1, payload: { name: guid, actors: classes.map((classId, index) => ({ id: `a${index}`, classId, components: [] })) } },
      { parentClass: null, dependencyMetadata: { ...base, classReferences: classes, requiredClassReferences: classes } },
    ));
    await writeClass("Goblin", "class-goblin");
    await writeClass("Orc", "class-orc");
    await writeScene("scene-b", ["Goblin"]);
    await writeScene("scene-a", ["Goblin", "Orc"]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.showReferences("class-goblin").inbound).toEqual(["scene-a", "scene-b"]);
    expect(registry.showReferences("class-orc").inbound).toEqual(["scene-a"]);
    expect(registry.showReferences("scene-a").inbound).toEqual([]);

    await registry.deleteAsset("scene-a");
    expect(registry.showReferences("class-goblin").inbound).toEqual(["scene-b"]);
    expect(registry.showReferences("class-orc").inbound).toEqual([]);
    await writeScene("scene-c", ["Orc"]);
    await registry.reindexPath("assets/scene-c.scene.hasset");
    expect(registry.showReferences("class-orc").inbound).toEqual(["scene-c"]);
  });
});

describe("AssetRegistry moves between content roots", () => {
  const PLUGIN = "plugins/tools/assets";
  const pluginRoot: ContentRoot = { id: "plugin:tools", kind: "plugin", pathPrefix: PLUGIN };
  /** Above the blob threshold, so the chunk lives in its root's blob store. */
  const bigPayload = new Uint8Array(70 * 1024).map((_, index) => index % 251);

  async function writeBlobAsset(storage: MemoryStorageAdapter, path: string, options: { guid: string; type: string; name: string }): Promise<string> {
    await storage.mkdir(path.slice(0, path.lastIndexOf("/")), true);
    const blobs = createVfsBlobStore(storage, "assets/.blobs");
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [], requiredVariableNames: [],
        guid: options.guid, type: options.type, name: options.name, engineVersion: "0.0.0",
        version: 1, mode: "thin", dependencies: [], parentClass: null, payload: {},
      },
      chunks: [{ id: "payload", kind: "payload", mime: "application/octet-stream", data: bigPayload }],
      writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
    });
    await storage.writeBinary(path, bytes);
    const locator = readHassetHeader(bytes).chunks[0]!.locator;
    if (!("blob" in locator)) throw new Error("The fixture chunk was stored inline");
    return locator.blob;
  }

  async function mountBoth(storage: MemoryStorageAdapter): Promise<AssetRegistry> {
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot(pluginRoot);
    return registry;
  }

  it("moves an asset into a plugin with its blob chunks, keeping its guid and the references to it", async () => {
    const storage = await createStorage();
    const blob = await writeBlobAsset(storage, "assets/Rock.hasset", { guid: "rock", type: "Texture", name: "Rock" });
    await writeAsset(storage, "assets/main.scene.hasset", { guid: "scene", type: "Scene", name: "main", dependencies: ["rock"] });
    const registry = await mountBoth(storage);
    const original = await storage.readBinary("assets/Rock.hasset");

    const moved = await registry.moveAsset("rock", "plugin:tools", "Textures/Rock.hasset");

    expect(moved).toMatchObject({ rootId: "plugin:tools", path: `${PLUGIN}/Textures/Rock.hasset` });
    expect(moved.header.guid).toBe("rock");
    expect(registry.getByGuid("rock")).toBe(moved);
    expect(registry.getByPath(moved.path)).toBe(moved);
    expect(registry.getByPath("assets/Rock.hasset")).toBeUndefined();
    expect(registry.list({ rootId: "project" }).map((asset) => asset.header.guid)).toEqual(["scene"]);
    expect(await storage.exists("assets/Rock.hasset")).toBe(false);
    expect(await storage.readBinary(moved.path)).toEqual(original);
    expect(await storage.exists(`${PLUGIN}/.blobs/${blob}`)).toBe(true);
    expect(registry.showReferences("rock").inbound).toEqual(["scene"]);
    expect(await registry.readChunk("rock", "payload")).toEqual(bigPayload);

    // Without the project's copy of the blob, a fresh scan still reads it from the plugin.
    await storage.remove(`assets/.blobs/${blob}`);
    const rescanned = await mountBoth(storage);
    expect(rescanned.getByGuid("rock")?.rootId).toBe("plugin:tools");
    expect(await rescanned.readChunk("rock", "payload")).toEqual(bigPayload);
  });

  it("moves a Scene out of the project's document list and back into it", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Level.scene.hasset", { guid: "level", type: "Scene", name: "Level" });
    const registry = await mountBoth(storage);

    await registry.moveAsset("level", "plugin:tools", "Level.scene.hasset");
    expect(registry.listDocumentPaths({ rootId: "project" }).scenes).toEqual([]);

    const back = await registry.moveAsset("level", "project", "Levels/Level.scene.hasset");
    expect(back.rootId).toBe("project");
    expect(registry.listDocumentPaths({ rootId: "project" }).scenes).toEqual(["assets/Levels/Level.scene.hasset"]);
    expect(await storage.exists(`${PLUGIN}/Level.scene.hasset`)).toBe(false);
  });

  it("refuses to move into or out of a read-only root and leaves both roots as they were", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Wood.hasset", { guid: "wood", type: "Material", name: "Wood" });
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await writeAsset(engine, "starter/assets/Hero.class.hasset", { guid: "hero", type: "Class", name: "Hero" });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot({ id: "plugin:starter", kind: "plugin", pathPrefix: "starter/assets", readOnly: true, storage: engine });
    await registry.createFolder("project", "Props");

    await expect(registry.moveAsset("wood", "plugin:starter", "Wood.hasset")).rejects.toThrow(/read-only/i);
    await expect(registry.moveAsset("hero", "project", "Hero.class.hasset")).rejects.toThrow(/read-only/i);
    await expect(registry.moveFolder("project", "Props", "", undefined, "plugin:starter")).rejects.toThrow(/read-only/i);

    expect(registry.getByGuid("wood")?.path).toBe("assets/Wood.hasset");
    expect(registry.getByGuid("hero")?.rootId).toBe("plugin:starter");
    expect(await storage.exists("assets/Wood.hasset")).toBe(true);
    expect(await storage.exists("assets/Props")).toBe(true);
    expect(await storage.exists("assets/Hero.class.hasset")).toBe(false);
    expect(await engine.exists("starter/assets/Hero.class.hasset")).toBe(true);
    expect(await engine.exists("starter/assets/Wood.hasset")).toBe(false);
  });

  it("refuses to replace a file or folder already at the destination, even one the index does not list", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/Wood.hasset", { guid: "wood", type: "Material", name: "Wood" });
    const registry = await mountBoth(storage);
    await storage.mkdir(PLUGIN, true);
    await storage.writeBinary(`${PLUGIN}/Wood.hasset`, new Uint8Array([7]));
    await registry.createFolder("project", "Props");
    await registry.createFolder("plugin:tools", "Props");

    await expect(registry.moveAsset("wood", "plugin:tools", "Wood.hasset")).rejects.toThrow(`"Wood" cannot go to ${PLUGIN}/Wood.hasset: a file of that name is already there. Choose another name or folder.`);
    await expect(registry.moveFolder("project", "Props", "", undefined, "plugin:tools")).rejects.toThrow(`The folder cannot go to ${PLUGIN}/Props: something of that name is already there. Choose another name or folder.`);

    expect(await storage.readBinary(`${PLUGIN}/Wood.hasset`)).toEqual(new Uint8Array([7]));
    expect(registry.getByGuid("wood")).toMatchObject({ rootId: "project", path: "assets/Wood.hasset" });
    expect(await storage.exists("assets/Wood.hasset")).toBe(true);
    expect(await storage.exists("assets/Props")).toBe(true);
  });

  it("refuses to move an asset whose blob is missing and writes nothing into the target root", async () => {
    const storage = await createStorage();
    const blob = await writeBlobAsset(storage, "assets/Rock.hasset", { guid: "rock", type: "Texture", name: "Rock" });
    const registry = await mountBoth(storage);
    await storage.remove(`assets/.blobs/${blob}`);

    await expect(registry.moveAsset("rock", "plugin:tools", "Rock.hasset")).rejects.toThrow(blob);

    expect(await storage.exists(`${PLUGIN}/Rock.hasset`)).toBe(false);
    expect(await storage.exists("assets/Rock.hasset")).toBe(true);
    expect(registry.getByGuid("rock")).toMatchObject({ rootId: "project", path: "assets/Rock.hasset" });
  });

  it("moves a folder into a plugin with its subfolders, empty folders and blob chunks", async () => {
    const storage = await createStorage();
    const blob = await writeBlobAsset(storage, "assets/Characters/Hero.hasset", { guid: "hero", type: "Texture", name: "Hero" });
    await writeAsset(storage, "assets/Characters/Armor/Plate.hasset", { guid: "plate", type: "Material", name: "Plate", dependencies: ["hero"] });
    await writeAsset(storage, "assets/main.scene.hasset", { guid: "scene", type: "Scene", name: "main", dependencies: ["plate"] });
    const registry = await mountBoth(storage);
    await registry.createFolder("project", "Characters/Empty");

    await registry.moveFolder("project", "Characters", "", undefined, "plugin:tools");

    expect(registry.getByGuid("hero")).toMatchObject({ rootId: "plugin:tools", path: `${PLUGIN}/Characters/Hero.hasset` });
    expect(registry.getByGuid("plate")).toMatchObject({ rootId: "plugin:tools", path: `${PLUGIN}/Characters/Armor/Plate.hasset` });
    expect(registry.showReferences("plate").inbound).toEqual(["scene"]);
    expect(registry.showReferences("hero").inbound).toEqual(["plate"]);
    expect(await storage.exists("assets/Characters")).toBe(false);
    expect(registry.folderTree("project").children).toEqual([]);
    const subfolders = (registry: AssetRegistry) =>
      registry.folderTree("plugin:tools").children.find((child) => child.name === "Characters")?.children.map((child) => child.name).sort();
    expect(subfolders(registry)).toEqual(["Armor", "Empty"]);

    await storage.remove(`assets/.blobs/${blob}`);
    const rescanned = await mountBoth(storage);
    expect(rescanned.getByGuid("hero")?.rootId).toBe("plugin:tools");
    expect(await rescanned.readChunk("hero", "payload")).toEqual(bigPayload);
    expect(subfolders(rescanned)).toEqual(["Armor", "Empty"]);
  });

  it("moves an asset and a folder into a writable root that keeps its own storage", async () => {
    const storage = await createStorage();
    const blob = await writeBlobAsset(storage, "assets/Rock.hasset", { guid: "rock", type: "Texture", name: "Rock" });
    await writeAsset(storage, "assets/Props/Crate.hasset", { guid: "crate", type: "Material", name: "Crate" });
    const other = new MemoryStorageAdapter("opfs");
    await other.openDocumentsProject("other");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot({ id: "extra", kind: "synthetic", pathPrefix: "extra/assets", storage: other });
    await registry.createFolder("project", "Props/Empty");

    await registry.moveAsset("rock", "extra", "Rock.hasset");
    await registry.moveFolder("project", "Props", "", undefined, "extra");

    expect(await other.exists(`extra/assets/.blobs/${blob}`)).toBe(true);
    expect(await other.exists("extra/assets/Props/Crate.hasset")).toBe(true);
    expect(await other.exists("extra/assets/Props/Empty")).toBe(true);
    expect(await storage.exists("assets/Rock.hasset")).toBe(false);
    expect(await storage.exists("assets/Props")).toBe(false);
    expect(registry.getByGuid("crate")).toMatchObject({ rootId: "extra", path: "extra/assets/Props/Crate.hasset" });
    expect(await registry.readChunk("rock", "payload")).toEqual(bigPayload);
  });

  it("will not carry a folder's unlisted copy of another file's guid to another root, and follows the listed file when it moves", async () => {
    const storage = await createStorage();
    await writeAsset(storage, "assets/a/hero.hasset", { guid: "hero", type: "Material", name: "Hero" });
    await storage.mkdir("assets/b", true);
    await storage.writeBinary("assets/b/hero.hasset", await storage.readBinary("assets/a/hero.hasset"));
    const registry = await mountBoth(storage);
    expect(registry.listGuidConflicts().map((conflict) => conflict.path)).toEqual(["assets/b/hero.hasset"]);

    await expect(registry.moveFolder("project", "b", "", undefined, "plugin:tools")).rejects.toThrow(/assets\/b\/hero\.hasset/);
    expect(await storage.exists("assets/b/hero.hasset")).toBe(true);
    expect(await storage.exists(`${PLUGIN}/b`)).toBe(false);

    await registry.moveFolder("project", "a", "", undefined, "plugin:tools");
    expect(registry.listGuidConflicts()).toEqual([
      { rootId: "project", path: "assets/b/hero.hasset", guid: "hero", indexedPath: `${PLUGIN}/a/hero.hasset` },
    ]);
  });
});

describe("ThumbnailDecodeLru", () => {
  it("evicts the oldest entry when over capacity", () => {
    const lru = new ThumbnailDecodeLru(2);
    lru.set("a", new Uint8Array([1]));
    lru.set("b", new Uint8Array([2]));
    lru.set("c", new Uint8Array([3]));
    expect(lru.get("a")).toBeUndefined();
    expect(lru.get("b")).toEqual(new Uint8Array([2]));
    expect(lru.size).toBe(2);
  });

  it("deletes a cached key so a later get reloads", () => {
    const lru = new ThumbnailDecodeLru(4);
    lru.set("hero", new Uint8Array([9]));
    expect(lru.delete("hero")).toBe(true);
    expect(lru.get("hero")).toBeUndefined();
    expect(lru.size).toBe(0);
    expect(lru.delete("missing")).toBe(false);
  });
});
