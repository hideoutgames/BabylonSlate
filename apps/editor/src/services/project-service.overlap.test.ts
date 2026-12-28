import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS, defaultScalabilitySettings, type SerializedScene } from "@haptic/core";
import { FakeRemote, FakeSync } from "@haptic/source-control/fake-sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExtensionSettings, decodeProjectZip, writeProjectExtension } from "@haptic/assets";
import { encodeHasset, readHassetHeader } from "@haptic/assets/hasset";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { exportProjectGameArtifact } from "./export-game-artifact";
import { ProjectService } from "./project-service";
import { SourceControlSyncService } from "./source-control-sync";
import { INTEGRATED_REPOSITORY, projectJsonWith } from "../testing/integrated-sync";
import { pauseTextureEncodes } from "../testing/texture-encode-queue";

const services: ProjectService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.dispose();
  vi.restoreAllMocks();
});

/** A compressed Texture whose Usage a tab edits; its state and encode belong to the encode pipeline. */
const texture = (guid: string, note = "before") => encodeHasset({
  header: {
    dependencyMetadataVersion: 1, requiredDependencies: [], guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
    payload: { usage: "data", compressionState: "compressed", width: 4, height: 4, note },
  },
  chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1, 2, 3]) }],
});

async function openProject(...guids: string[]) {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Overlap.hproject");
  await installMinimalProject(storage);
  for (const guid of guids) await storage.writeBinary(`assets/${guid}.hasset`, await texture(guid));
  const service = new ProjectService(storage);
  services.push(service);
  await service.loadCurrentProject();
  pauseTextureEncodes(service);
  return { storage, service };
}

/** Holds the first call of `method` on `path` before (or, with `after`, once) it has run, until `release`. */
function hold<K extends "writeBinary" | "readBinaryRange" | "readBinary" | "remove" | "readdir" | "stat">(storage: MemoryStorageAdapter, method: K, path: string, after = false) {
  const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<unknown>;
  let release!: () => void, reached!: () => void, used = false;
  const released = new Promise<void>((resolve) => { release = resolve; }), entered = new Promise<void>((resolve) => { reached = resolve; });
  vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
    if (used || args[0] !== path) return original(...args);
    used = true;
    if (!after) { reached(); await released; return original(...args); }
    const result = await original(...args);
    reached();
    await released;
    return result;
  }) as never);
  return { entered, release };
}

const edited = (note: string) => ({ usage: "data", compressionState: "compressed", width: 4, height: 4, note });
const payloadOf = async (service: ProjectService, path: string) => (await service.loadDocument("texture", path)) as unknown as Record<string, unknown>;
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a rescan while the project is written", () => {
  it("saves a document queued behind another write of its asset when the catalog is replaced", async () => {
    const { storage, service } = await openProject("a");
    const commit = hold(storage, "writeBinary", "assets/a.hasset");
    const encoded = service.registry!.setCompressionState("a", "pending");
    await commit.entered;
    const saved = service.saveDocument("texture", "assets/a.hasset", { ...(await payloadOf(service, "assets/a.hasset")), note: "edited" });
    saved.catch(() => {});
    await service.remountRegistry();
    commit.release();
    await encoded;
    await saved;
    expect(await payloadOf(service, "assets/a.hasset")).toMatchObject({ note: "edited", compressionState: "pending" });
  });

  it("keeps both a save and an encode's write that overlap across the replaced catalog", async () => {
    const { storage, service } = await openProject("a");
    const before = await payloadOf(service, "assets/a.hasset");
    const commit = hold(storage, "writeBinary", "assets/a.hasset");
    const encoded = service.registry!.setCompressionState("a", "pending");
    await commit.entered;
    await service.remountRegistry();
    const saved = service.saveDocument("texture", "assets/a.hasset", { ...before, note: "edited" });
    saved.catch(() => {});
    await tick();
    commit.release();
    await Promise.all([encoded, saved]);
    expect(await payloadOf(service, "assets/a.hasset")).toMatchObject({ note: "edited", compressionState: "pending" });
  });

  it("a write that ends after the catalog was replaced shows in the new one", async () => {
    const { storage, service } = await openProject("a");
    const commit = hold(storage, "writeBinary", "assets/a.hasset");
    const encoded = service.registry!.setCompressionState("a", "pending");
    await commit.entered;
    await service.remountRegistry();
    commit.release();
    await encoded;
    expect(service.registry!.getByGuid("a")?.header.payload.compressionState).toBe("pending");
  });

  it.each(["save", "create", "delete", "move", "folder"] as const)("shows a %s made while the scan ran", async (kind) => {
    const { storage, service } = await openProject("a", "b", "zz");
    const scan = hold(storage, "readBinaryRange", "assets/zz.hasset");
    const old = service.registry!;
    const remounted = service.remountRegistry();
    await scan.entered;
    await tick();
    if (kind === "save") await service.saveDocument("texture", "assets/a.hasset", edited("edited"));
    if (kind === "create") await old.duplicateAsset("a", "project");
    if (kind === "delete") await old.deleteAsset("a");
    if (kind === "move") await old.renameAsset("a", "moved");
    if (kind === "folder") await old.createFolder("project", "new");
    scan.release();
    await remounted;
    const registry = service.registry!, files = (await storage.readdir("assets")).map(({ name }) => name).filter((name) => name.endsWith(".hasset")).map((name) => `assets/${name}`).sort();
    expect(registry.list({ rootId: "project" }).map(({ path }) => path).filter((path) => !path.slice(7).includes("/")).sort()).toEqual(files);
    if (kind === "save") expect(registry.getByGuid("a")?.header.payload.note).toBe("edited");
    if (kind === "folder") expect(registry.folderTree("project").children.map(({ name }) => name)).toContain("new");
  });
});

const MUTATIONS = ["writeBinary", "writeText", "mkdir", "remove"] as const;

/** Stops the storage after its `at`-th write from now on, until `release`; without `at` it only counts them. */
function pauseAfterWrite(storage: MemoryStorageAdapter, at?: number) {
  let count = 0, release!: () => void, reached!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; }), entered = new Promise<void>((resolve) => { reached = resolve; });
  for (const method of MUTATIONS) {
    const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<unknown>;
    let nested = 0;
    vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
      if (nested) return original(...args);
      nested++;
      let result: unknown;
      try { result = await original(...args); } finally { nested--; }
      if (++count === at) { reached(); await released; }
      return result;
    }) as never);
  }
  return { entered, release, count: () => count };
}

/** Saves as Save All does: a document whose asset has been deleted has no tab any more. */
async function saveEdit(service: ProjectService, guid: string) {
  const asset = service.registry!.getByGuid(guid);
  if (!asset) throw new Error("The asset is no longer in the project.");
  await service.saveDocument("texture", asset.path, edited("edited"));
}

/** Every operation on the project's files, over `a` and `b` at the root and `c` in the folder `box`, each on the asset where it is by then. */
const OPERATIONS: Record<string, (service: ProjectService) => Promise<unknown>> = {
  "save a": (service) => saveEdit(service, "a"),
  "save c": (service) => saveEdit(service, "c"),
  "encode a": (service) => service.registry!.setCompressionState("a", "pending"),
  "encode c": (service) => service.registry!.setCompressionState("c", "pending"),
  "duplicate a": (service) => service.registry!.duplicateAsset("a", "project"),
  "duplicate c": (service) => service.registry!.duplicateAsset("c", "project", "box"),
  "delete a": (service) => service.registry!.deleteAsset("a"),
  "delete c": (service) => service.registry!.deleteAsset("c"),
  "rename a": (service) => service.registry!.renameAsset("a", "renamed"),
  "rename c": (service) => service.registry!.renameAsset("c", "renamed"),
  "move a": (service) => service.registry!.moveAsset("a", "project", "box/a.hasset"),
  "move c": (service) => service.registry!.moveAsset("c", "project", "c.hasset"),
  "import": async (service) => service.registry!.importFile("project", "box", "shared.hasset", await texture("shared")),
  "create folder": (service) => service.registry!.createFolder("project", "new"),
  "move folder": (service) => service.registry!.moveFolder("project", "box", "", "crate"),
  "copy folder": (service) => service.registry!.duplicateFolder("project", "box"),
  "delete folder": (service) => service.registry!.deleteFolder("project", "box"),
};

/** The project's `.hasset` files on disk, by path, with their guid. */
async function filesOf(storage: MemoryStorageAdapter, dir = "assets"): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const { name, isDir } of await storage.readdir(dir)) {
    const path = `${dir}/${name}`;
    if (isDir) for (const [inner, guid] of await filesOf(storage, path)) files.set(inner, guid);
    else if (name.endsWith(".hasset")) files.set(path, readHassetHeader(await storage.readBinary(path)).guid);
  }
  return files;
}

async function foldersOf(storage: MemoryStorageAdapter, dir = "assets"): Promise<string[]> {
  const inner = await Promise.all((await storage.readdir(dir)).filter(({ name, isDir }) => isDir && name !== ".blobs").map(({ name }) => foldersOf(storage, `${dir}/${name}`)));
  return [dir, ...inner.flat()];
}

/** The catalog lists every file once, as it is, and nothing else. */
async function expectCatalogMatchesFiles(service: ProjectService, storage: MemoryStorageAdapter) {
  const registry = service.registry!, files = await filesOf(storage);
  const assets = registry.list({ rootId: "project" });
  expect(new Map(assets.map(({ path, header }) => [path, header.guid] as const).sort())).toEqual(new Map([...files].sort()));
  expect(new Set(files.values()).size).toBe(files.size);
  for (const [path, guid] of files) {
    expect(registry.getByPath(path)?.header.guid).toBe(guid);
    expect(registry.getByGuid(guid)?.path).toBe(path);
    expect(registry.getByPath(path)?.header).toEqual(readHassetHeader(await storage.readBinary(path)));
  }
  expect(registry.listGuidConflicts()).toEqual([]);
  expect(registry.listUnreadableAssets()).toEqual([]);
  const listed: string[] = [], collect = (nodes: Array<{ path: string; children: never[] }>) => nodes.forEach((node) => { listed.push(node.path); collect(node.children); });
  collect([registry.folderTree("project") as never]);
  expect(listed.sort()).toEqual((await foldersOf(storage)).sort());
}

const openFolderProject = async () => {
  const opened = await openProject("a", "b");
  await opened.storage.writeBinary("assets/box/c.hasset", await texture("c"));
  await opened.storage.writeBinary("assets/Kit.code.hasset", await encodeHasset({
    header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "kit", type: "Code", name: "Kit", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: {} },
    chunks: [],
  }));
  await opened.storage.writeText("assets/Kit.ts", "export class Kit {}");
  await opened.service.remountRegistry();
  return opened;
};

/** What an operation may answer when the other one deleted, moved or made the same thing first. */
const OVERTAKEN = /is no longer in the project|was closed or deleted before|was deleted while it was copied|already exists/;

describe("two operations that overlap", () => {
  const beside: typeof OPERATIONS = { ...OPERATIONS, rescan: (service) => service.remountRegistry(), reload: (service) => service.loadCurrentProject() };

  it.each(Object.keys(beside))("%s, stopped after each of its writes, and every other one", async (first) => {
    const counted = await openFolderProject(), counter = pauseAfterWrite(counted.storage);
    await beside[first]!(counted.service);
    const writes = counter.count();
    await expectCatalogMatchesFiles(counted.service, counted.storage);
    vi.restoreAllMocks();
    for (const second of Object.keys(beside)) for (let at = Math.min(1, writes); at <= writes; at++) {
      const { storage, service } = await openFolderProject(), paused = at ? pauseAfterWrite(storage, at) : null;
      const attempt = async (name: string) => beside[name]!(service).then(() => null, (error: unknown) => String(error));
      const running = attempt(first);
      await paused?.entered;
      const other = attempt(second);
      for (let turn = 0; turn < 6; turn++) await new Promise((resolve) => setImmediate(resolve));
      paused?.release();
      const failed = { [second]: await other, [first]: await running };
      try {
        for (const failure of Object.values(failed)) if (failure) expect(failure).toMatch(OVERTAKEN);
        const done = (name: string) => (name === first || name === second) && failed[name] === null;
        for (const guid of ["a", "c"]) {
          const asset = service.registry!.getByGuid(guid);
          if (done(`delete ${guid}`) || (guid === "c" && done("delete folder") && asset?.path.startsWith("assets/box/"))) expect(asset).toBeUndefined();
          if (!asset) continue;
          if (done(`save ${guid}`)) expect(asset.header.payload.note).toBe("edited");
          if (done(`encode ${guid}`)) expect(asset.header.payload.compressionState).toBe("pending");
          if (done(`rename ${guid}`)) expect(asset.header.name).toBe("renamed");
        }
        await expectCatalogMatchesFiles(service, storage);
      } catch (error) { throw new Error(`${second} after write ${at} of ${writes} of ${first}`, { cause: error }); }
      vi.restoreAllMocks();
    }
  });
});

describe("operations that overlap", () => {
  it.each(["rename", "move folder"] as const)("copies an asset whose %s is running", async (kind) => {
    const { storage, service } = await openFolderProject();
    const guid = kind === "rename" ? "a" : "c", paused = pauseAfterWrite(storage, kind === "rename" ? 2 : 3);
    const moving = kind === "rename" ? service.registry!.renameAsset("a", "renamed") : service.registry!.moveFolder("project", "box", "", "crate");
    await paused.entered;
    const copying = service.registry!.duplicateAsset(guid, "project");
    copying.catch(() => {});
    await tick();
    paused.release();
    await moving;
    await copying;
    await expectCatalogMatchesFiles(service, storage);
  });

  it("copies what a folder holds while one of its assets is being deleted", async () => {
    const { storage, service } = await openFolderProject();
    await service.registry!.duplicateAsset("c", "project", "box");
    const paused = pauseAfterWrite(storage, 1);
    const deleting = service.registry!.deleteAsset("c");
    await paused.entered;
    const copying = service.registry!.duplicateFolder("project", "box");
    copying.catch(() => {});
    await tick();
    paused.release();
    await deleting;
    expect(await copying).toBe("box_2");
    expect([...(await filesOf(storage)).keys()].filter((path) => path.startsWith("assets/box"))).toEqual(["assets/box/c_2.hasset", "assets/box_2/c_2.hasset"]);
    await expectCatalogMatchesFiles(service, storage);
  });

  it("keeps what was put into the copy of a folder when the copy is cancelled", async () => {
    const { storage, service } = await openFolderProject(), registry = service.registry!;
    await registry.duplicateAsset("c", "project", "box");
    const cancel = new AbortController();
    const copying = registry.duplicateFolder("project", "box", {
      signal: cancel.signal,
      onProgress: (done) => { if (done === 1) void Promise.all([registry.moveAsset("a", "project", { folder: "box_2" }), registry.createFolder("project", "box_2/mine")]).then(() => cancel.abort()); },
    });
    // The second asset of the folder is copied once the cancel is there.
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, ...rest) => {
      if (path === "assets/box_2/c_2.hasset") await vi.waitFor(() => expect(cancel.signal.aborted).toBe(true));
      return write(path, ...rest);
    });
    await expect(copying).rejects.toThrow();
    expect([...await filesOf(storage)].filter(([path]) => path.startsWith("assets/box_2/"))).toEqual([["assets/box_2/a.hasset", "a"]]);
    expect(await foldersOf(storage)).toContain("assets/box_2/mine");
    await expectCatalogMatchesFiles(service, storage);
  });

  it("ends a rescan that Reload Project overtakes without an error", async () => {
    const { storage, service } = await openProject("a", "zz");
    const scan = hold(storage, "readdir", "assets");
    const rescanned = service.remountRegistry();
    await scan.entered;
    const reloaded = service.loadCurrentProject();
    await tick();
    scan.release();
    await reloaded;
    expect((await rescanned).getByGuid("a")).toBeDefined();
  });

  it("removes a Font's atlas once a commit that holds the project's writes is done, instead of failing", async () => {
    const { storage, service } = await openProject();
    await storage.writeBinary("assets/Ui.hasset", await encodeHasset({
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "ui", type: "Font", name: "Ui", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: {} },
      chunks: ["msdf-atlas", "msdf-atlas-png"].map((id) => ({ id, kind: "msdf", mime: "application/octet-stream", data: new Uint8Array([1]) })),
    }));
    await service.remountRegistry();
    let commit!: () => void, entered!: () => void;
    const holding = new Promise<void>((resolve) => { entered = resolve; });
    const committed = service.withExclusiveWrites("Read-only while committing", () => { entered(); return new Promise<void>((resolve) => { commit = resolve; }); }, undefined, { queueWrites: true });
    await holding;
    const removed = service.registry!.removeFontMsdfAtlas("ui");
    removed.catch(() => {});
    await tick();
    commit();
    await committed;
    await removed;
    expect(readHassetHeader(await storage.readBinary("assets/Ui.hasset")).chunks).toEqual([]);
  });

  describe.each(["move", "delete"] as const)("while an operation rewrites every asset that uses another, a %s of one of them", (change) => {
    const SCENE = "00000000-0000-4000-8000-000000000001", CLASS = "00000000-0000-4000-8000-000000000002";
    const [BEFORE, MOVED] = ["assets/main.scene.hasset", "assets/box/main.scene.hasset"];

    it.each(["a Class rename", "a member delete", "a delete's repair"] as const)("is followed by %s", async (name) => {
      const { storage, service } = await openFolderProject();
      const changeScene = () => change === "move" ? service.registry!.moveAsset(SCENE, "project", "box/main.scene.hasset") : service.registry!.deleteAsset(SCENE);
      if (name === "a delete's repair") {
        const scene = await service.loadDocument("scene", BEFORE) as SerializedScene;
        await service.saveDocument("scene", BEFORE, { ...scene, settings: { ...scene.settings, environmentTextureGuid: "deleted-sky" } });
        const onProgress = async (path: string) => { if (path === BEFORE) await changeScene(); };
        expect(await service.clearDeletedAssetReferences(new Set(["deleted-sky"]), { onProgress })).toEqual([]);
      } else {
        // The Class is written first; the scene, read before, is moved or deleted then.
        const first = hold(storage, "writeBinary", name === "a Class rename" ? "assets/Hero.class.hasset" : "assets/main.class.hasset", true);
        const rewriting = name === "a Class rename" ? service.renameAsset(CLASS, "Hero")
          : service.rewriteAssetDocuments([CLASS, SCENE], (content) => ({ ...content, name: "Edited" }) as never);
        await first.entered;
        await changeScene();
        first.release();
        await rewriting;
      }
      await expectCatalogMatchesFiles(service, storage);
      expect(await storage.exists(BEFORE)).toBe(false);
      expect(service.registry!.getByGuid(SCENE)?.path).toBe(change === "move" ? MOVED : undefined);
      if (change === "delete") return;
      const scene = JSON.stringify(await service.loadDocument("scene", MOVED));
      if (name === "a delete's repair") expect(scene).not.toContain("deleted-sky");
      else expect(scene).toContain(name === "a Class rename" ? '"classId":"Hero"' : '"Edited"');
    });
  });

  describe("a move of a Class and of an asset that uses it, while a rename of the Class", () => {
    const [SCENE, CLASS] = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
    /** Renames the Class and moves both just before the rename's `at`-th storage call of one of `methods`; returns how many it made. */
    async function renameAndMove(methods: ReadonlyArray<"readBinary" | "readBinaryRange" | "writeBinary" | "remove">, at: number): Promise<number> {
      const { storage, service } = await openFolderProject(), registry = service.registry!;
      let count = 0, moves: Promise<unknown> | undefined;
      for (const method of methods) {
        const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<unknown>;
        vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
          if (!moves && ++count === at) {
            moves = Promise.all([CLASS, SCENE].map((guid) => registry.moveAsset(guid, "project", { folder: "box" })));
            for (let turn = 0; turn < 6; turn++) await new Promise((resolve) => setImmediate(resolve));
          }
          return original(...args);
        }) as never);
      }
      await service.renameAsset(CLASS, "Hero");
      await moves;
      vi.restoreAllMocks();
      await expectCatalogMatchesFiles(service, storage);
      const folder = moves ? "assets/box" : "assets";
      expect([CLASS, SCENE].map((guid) => service.registry!.getByGuid(guid)?.path)).toEqual([`${folder}/Hero.class.hasset`, `${folder}/main.scene.hasset`]);
      expect(JSON.stringify(await service.loadDocument("scene", `${folder}/main.scene.hasset`))).toContain('"classId":"Hero"');
      return count;
    }

    it.each([["reads a file", ["readBinary", "readBinaryRange"]], ["writes a file", ["writeBinary", "remove"]]] as const)("%s, leaves both in the folder and the Class with its new name", async (_, methods) => {
      const calls = await renameAndMove(methods, 0);
      expect(calls).toBeGreaterThan(1);
      for (let at = 1; at <= calls; at++) await renameAndMove(methods, at).catch((error: unknown) => { throw new Error(`Call ${at} of ${calls}`, { cause: error }); });
    });
  });

  it("says that a Class is gone when it is deleted while its rename reads the project", async () => {
    const CLASS = "00000000-0000-4000-8000-000000000002", { storage, service } = await openFolderProject();
    const reading = hold(storage, "readBinary", "assets/main.class.hasset");
    const renaming = service.renameAsset(CLASS, "Hero").then(() => null, (error: unknown) => String(error));
    await reading.entered;
    await service.registry!.deleteAsset(CLASS);
    reading.release();
    expect(await renaming).toBe('Error: "Main" is no longer in the project.');
    await expectCatalogMatchesFiles(service, storage);
  });

  it("keeps a Class and what uses it when another Class takes the new name while the rename reads the project", async () => {
    const CLASS = "00000000-0000-4000-8000-000000000002", { storage, service } = await openFolderProject();
    const before = await filesOf(storage), scene = await storage.readBinary("assets/main.scene.hasset");
    const reading = hold(storage, "readBinary", "assets/main.class.hasset");
    const renaming = service.renameAsset(CLASS, "Hero").then(() => null, (error: unknown) => String(error));
    await reading.entered;
    await service.registry!.createAsset("project", "box/Hero.class.hasset", { type: "Class", name: "Hero", guid: "other", version: 1, dependencies: [], payload: {}, chunks: [] });
    reading.release();
    expect(await renaming).toContain("Another Class took the name Hero");
    expect(await filesOf(storage)).toEqual(new Map([...before, ["assets/box/Hero.class.hasset", "other"]]));
    expect(await storage.readBinary("assets/main.scene.hasset")).toEqual(scene);
    await expectCatalogMatchesFiles(service, storage);
  });

  it("gives one of two overlapping imports of a file its own asset id", async () => {
    const { storage, service } = await openProject();
    const bytes = await texture("shared");
    const imported = await Promise.all([1, 2].map(() => service.registry!.importFile("project", "", "shared.hasset", bytes.slice())));
    expect(new Set(imported.map(([asset]) => asset!.header.guid)).size).toBe(2);
    await expectCatalogMatchesFiles(service, storage);
  });

  it("keeps an encode's write and a save on both sides of Reload Project", async () => {
    const { storage, service } = await openProject("a");
    const before = await payloadOf(service, "assets/a.hasset");
    const commit = hold(storage, "writeBinary", "assets/a.hasset");
    const encoded = service.registry!.setCompressionState("a", "pending");
    await commit.entered;
    const reloading = service.loadCurrentProject();
    await tick();
    const saved = service.saveDocument("texture", "assets/a.hasset", { ...before, note: "edited" }).catch((error: unknown) => error);
    await tick();
    commit.release();
    await Promise.all([encoded, reloading]);
    const refused = await saved;
    if (refused instanceof Error) await service.saveDocument("texture", "assets/a.hasset", { ...before, note: "edited" });
    expect(await payloadOf(service, "assets/a.hasset")).toMatchObject({ note: "edited", compressionState: "pending" });
    await expectCatalogMatchesFiles(service, storage);
  });
});

describe("a read of an asset beside", () => {
  const moves: typeof OPERATIONS = { ...OPERATIONS, reload: (service) => service.loadCurrentProject() };

  it.each(["save c", "encode c", "rename c", "move c", "move folder", "duplicate c", "reload"])("%s gets it, wherever the file is by then", async (name) => {
    const counted = await openFolderProject(), counter = pauseAfterWrite(counted.storage);
    await moves[name]!(counted.service);
    const writes = counter.count();
    vi.restoreAllMocks();
    for (let at = Math.min(1, writes); at <= writes; at++) for (const first of ["read", "operation"]) {
      const { storage, service } = await openFolderProject(), paused = at ? pauseAfterWrite(storage, at) : null;
      const read = () => Promise.all([payloadOf(service, "assets/box/c.hasset"), service.readAssetChunk("assets/box/c.hasset", "pixels")]);
      const early = first === "read" ? read() : null;
      const operation = moves[name]!(service);
      await paused?.entered;
      const reading = early ?? read();
      reading.catch(() => {});
      for (let turn = 0; turn < 6; turn++) await new Promise((resolve) => setImmediate(resolve));
      paused?.release();
      await operation;
      const [document, pixels] = await reading;
      expect(document.usage).toBe("data");
      expect(pixels).toEqual(new Uint8Array([1, 2, 3]));
      vi.restoreAllMocks();
    }
  });
});

describe("a package whose Texture an encode is writing", () => {
  async function openWithPackage(kind: "plugin" | "extension") {
    const { storage, service } = await openProject();
    let guid: string, folder: string, exported: () => Promise<Uint8Array>;
    if (kind === "plugin") {
      const { pluginGuid, folderPath } = await service.createProjectPlugin("Pack");
      await service.applyPluginOverrides({ [pluginGuid]: { enabled: true } });
      [guid, folder, exported] = [pluginGuid, folderPath, () => service.exportPlugin(pluginGuid)];
    } else {
      const { extensionGuid, folderPath } = await writeProjectExtension(storage, "Pack", { ...createExtensionSettings("Pack"), editorOnly: false }, "export function activate() {}");
      await storage.writeText(`${folderPath}/game.ts`, "export default {};");
      await service.extensions.refresh({ [extensionGuid]: { enabled: true } }, true);
      [guid, folder, exported] = [extensionGuid, folderPath, () => service.extensions.export(extensionGuid)];
    }
    const path = `${folder}/assets/a.hasset`;
    await storage.writeBinary(path, await texture("a", "new"));
    const incoming = await exported();
    await storage.writeBinary(path, await texture("a", "old"));
    await service.remountRegistry();
    return { storage, service, guid, folder, path, incoming };
  }

  it.each(["plugin", "extension"] as const)("%s: replacing it keeps the new file, and deleting it leaves none", async (kind) => {
    for (const change of ["replace", "delete"] as const) {
      const { storage, service, guid, folder, path, incoming } = await openWithPackage(kind);
      expect(service.registry!.getByPath(path)?.header.payload.note).toBe("old");
      const commit = hold(storage, "writeBinary", path);
      const encoded = service.registry!.setCompressionState("a", "pending");
      await commit.entered;
      const changed = change === "delete"
        ? kind === "plugin" ? service.deleteProjectPlugin(guid) : service.extensions.remove(guid)
        : kind === "plugin" ? service.importPlugin(incoming, "replace") : service.extensions.import(incoming, true);
      await tick();
      commit.release();
      await Promise.all([encoded, changed]);
      if (change === "delete") expect(await storage.exists(folder)).toBe(false);
      else expect(readHassetHeader(await storage.readBinary(path)).payload).toMatchObject({ note: "new", compressionState: "compressed" });
      vi.restoreAllMocks();
    }
  });
});

describe("Export Project beside", () => {
  it.each(["rename a", "move folder", "delete a", "copy folder", "import"])("%s packs the project before or after it, never in between", async (name) => {
    const guidsIn = async (zip: Uint8Array) => decodeProjectZip(zip).filter(({ path }) => path.endsWith(".hasset")).map(({ path, data }) => `${path} ${readHassetHeader(data).guid}`).sort();
    const counted = await openFolderProject(), before = await guidsIn(await counted.service.exportZip()), counter = pauseAfterWrite(counted.storage);
    await OPERATIONS[name]!(counted.service);
    const writes = counter.count(), after = await guidsIn(await counted.service.exportZip());
    vi.restoreAllMocks();
    for (let at = 1; at <= writes; at++) {
      const { storage, service } = await openFolderProject(), paused = pauseAfterWrite(storage, at);
      const operation = OPERATIONS[name]!(service);
      await paused.entered;
      const exporting = service.exportZip();
      exporting.catch(() => {});
      await tick();
      paused.release();
      await operation;
      const paths = (entries: string[]) => entries.map((entry) => entry.split(" ")[0]);
      expect([paths(before), paths(after)]).toContainEqual(paths(await guidsIn(await exporting)));
      vi.restoreAllMocks();
    }
  });
});

describe("a game export beside", () => {
  it.each(["the rename", "the move of the folder"])("%s of an asset it packs", async (name) => {
    const SCENE = "00000000-0000-4000-8000-000000000001";
    // However far the export has come when the asset is at its new place.
    for (let turns = 0; turns < 24; turns += 2) {
      const { storage, service } = await openFolderProject(), registry = service.registry!;
      await registry.moveAsset(SCENE, "project", "box/main.scene.hasset");
      const { document } = await service.loadCurrentProject();
      const paused = pauseAfterWrite(storage, 1);
      const changing = name === "the rename" ? registry.renameAsset(SCENE, "Start") : registry.moveFolder("project", "box", "", "crate");
      await paused.entered;
      const exporting = exportProjectGameArtifact(service, document, {
        platform: "web", scalability: defaultScalabilitySettings(), playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new Uint8Array()]]),
      });
      for (let turn = 0; turn < turns; turn++) await new Promise((resolve) => setImmediate(resolve));
      paused.release();
      await changing;
      const result = await exporting;
      expect(result.ok ? null : `${turns}: ${result.error}`).toBeNull();
      vi.restoreAllMocks();
    }
  });
});

describe("source control that rewrites a file an encode is writing", () => {
  const PATH = "assets/a.hasset";

  /** The open project as a working copy of `main`, with a branch `art` and a newer commit on the remote that each hold another `a`. */
  async function openWorkingCopy() {
    const { storage, service } = await openProject("a");
    const remote = new FakeRemote();
    const seed = await storage.readBinary(PATH);
    remote.commit({ "project.json": projectJsonWith() }, "Settings");
    const first = remote.commit({ [PATH]: await texture("a", "first") }, "First");
    const head = remote.commit({ [PATH]: seed }, "Seed");
    remote.branches.set("art", remote.commit({ [PATH]: await texture("a", "art") }, "Art"));
    remote.branches.set("main", head);
    const sync = new SourceControlSyncService();
    await sync.configure({
      settings: { ...DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS, mode: "integrated", repositoryUrl: INTEGRATED_REPOSITORY, branch: "main" },
      folder: service.storagePort.getCurrentFolder(), storage: service.storagePort, platform: "web", testMode: true, lookup: () => null,
      locks: { theirs: async () => [], releaseOwn: async () => {} },
      exclusiveWrites: (reason, work, signal, options) => service.withExclusiveWrites(reason, work, signal, options),
      backgroundWritesIdle: async () => {},
      factory: {
        open: async (request) => FakeSync.clone({ storage: request.storage, remote, branch: "main" }), init: async () => { throw new Error("Not asked."); },
        author: async () => ({ name: "ada", email: "" }), readAdoption: async () => false, setAdoption: async () => {},
      },
    });
    remote.commit({ [PATH]: await texture("a", "theirs") }, "Newer");
    return { storage, service, sync, first };
  }

  it.each(["pull", "switch", "revert"] as const)("a %s waits for the encode's write", async (kind) => {
    const { storage, service, sync, first } = await openWorkingCopy();
    const commit = hold(storage, "writeBinary", PATH);
    const encoded = service.registry!.setCompressionState("a", "pending");
    await commit.entered;
    const rewriting = kind === "pull" ? sync.pull() : kind === "switch" ? sync.switchBranch("art") : sync.revert(PATH, first);
    const answer = rewriting.then((result) => (result && "kind" in result ? result.kind : "done"), (error: unknown) => (error as { code?: string }).code);
    await tick();
    commit.release();
    await encoded;
    // The encode changed the file, so Git asks about it (pull), refuses (switch) or replaces it as told (revert), but never loses either.
    expect(await answer).toBe({ pull: "conflicts", switch: "uncommitted-changes", revert: "done" }[kind]);
    expect(readHassetHeader(await storage.readBinary(PATH)).payload).toMatchObject(kind === "revert" ? { note: "first", compressionState: "compressed" } : { note: "before", compressionState: "pending" });
  });
});

describe("Close Project in the middle of", () => {
  it.each(Object.keys(OPERATIONS))("%s lets it finish in its own folder", async (name) => {
    const counted = await openFolderProject(), counter = pauseAfterWrite(counted.storage);
    await OPERATIONS[name]!(counted.service);
    const finished = await filesOf(counted.storage), writes = counter.count();
    vi.restoreAllMocks();
    for (let at = 1; at <= writes; at++) {
      const { storage, service } = await openFolderProject(), paused = pauseAfterWrite(storage, at);
      const operation = OPERATIONS[name]!(service);
      operation.catch(() => {});
      await paused.entered;
      const closed = service.closeProject();
      await tick();
      paused.release();
      await closed;
      await storage.openDocumentsProject("Next.hproject");
      await operation;
      expect(await storage.readdir(".")).toEqual([]);
      await storage.openDocumentsProject("Overlap.hproject");
      expect([...(await filesOf(storage)).keys()].sort()).toEqual([...finished.keys()].sort());
      vi.restoreAllMocks();
    }
  });
});

describe("a storage fault", () => {
  /** With a Code asset's, which are two files. Deletes are left out: what they removed before the fault stays gone. */
  const operations: typeof OPERATIONS = {
    ...Object.fromEntries(Object.entries(OPERATIONS).filter(([name]) => !name.startsWith("delete"))),
    "rename code": (service) => service.registry!.renameAsset("kit", "Renamed"),
    "move code": (service) => service.registry!.moveAsset("kit", "project", "box/Kit.code.hasset"),
    "duplicate code": (service) => service.registry!.duplicateAsset("kit", "project"),
  };

  /** Fails the `at`-th write from now on or, on a full disk, that one and every later one but removals. */
  function failWrites(storage: MemoryStorageAdapter, at: number, full: boolean) {
    let count = 0, nested = false;
    for (const method of MUTATIONS) {
      const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
        if (nested) return original(...args);
        count++;
        if (full ? count >= at && method !== "remove" : count === at) throw new Error(`Could not write ${String(args[0])}: the disk is full.`);
        nested = true;
        try { return await original(...args); } finally { nested = false; }
      }) as never);
    }
    return () => count;
  }

  /** Every file and folder below `dir`, with the files' bytes. */
  async function contents(storage: MemoryStorageAdapter, dir = "assets"): Promise<Record<string, string>> {
    const found: Record<string, string> = {};
    for (const { name, isDir } of await storage.readdir(dir)) {
      const path = `${dir}/${name}`;
      if (isDir) Object.assign(found, { [path]: "" }, await contents(storage, path));
      else found[path] = Buffer.from(await storage.readBinary(path)).toString("base64");
    }
    return found;
  }

  it.each(Object.keys(operations))("in each write of %s leaves what was there, and the next try works", async (name) => {
    const counted = await openFolderProject(), writes = failWrites(counted.storage, Infinity, false);
    await operations[name]!(counted.service);
    vi.restoreAllMocks();
    for (const full of [false, true]) for (let at = 1; at <= writes(); at++) {
      const { storage, service } = await openFolderProject(), before = await contents(storage);
      failWrites(storage, at, full);
      const error = await operations[name]!(service).then(() => null, (reason: unknown) => String(reason));
      vi.restoreAllMocks();
      try {
        await expectCatalogMatchesFiles(service, storage);
        if (error === null) continue;
        expect(error).toMatch(/Could not write assets\/[\w./-]+: the disk is full/);
        expect(await contents(storage)).toEqual(before);
        await operations[name]!(service);
        await expectCatalogMatchesFiles(service, storage);
      } catch (cause) { throw new Error(`write ${at} of ${writes()}${full ? " and all later ones" : ""}`, { cause }); }
    }
  });

  it.each(["another program", "the editor"] as const)("refuses to save a Texture whose file %s deleted, instead of writing one without its pixels, and saves it once the file is back", async (who) => {
    const { storage, service } = await openProject("a"), path = "assets/a.hasset";
    const file = await storage.readBinary(path), content = { ...(await payloadOf(service, path)), note: "edited" };
    if (who === "the editor") await service.registry!.deleteAsset("a");
    else await storage.remove(path);
    await expect(service.saveDocument("texture", path, content)).rejects.toThrow("assets/a.hasset was not saved: its file is gone, and the imported content with it.");
    expect(await storage.exists(path)).toBe(false);
    await storage.writeBinary(path, file);
    await service.saveDocument("texture", path, content);
    const saved = readHassetHeader(await storage.readBinary(path));
    expect([saved.payload.note, saved.chunks.map(({ id }) => id)]).toEqual(["edited", ["pixels"]]);
  });

  it("keeps a folder whole when its move cannot remove all of the old one", async () => {
    const { storage, service } = await openFolderProject();
    await service.registry!.duplicateAsset("c", "project", "box");
    const before = await contents(storage), remove = storage.remove.bind(storage);
    vi.spyOn(storage, "remove").mockImplementationOnce(async (path) => {
      await remove(`${path}/c.hasset`);
      throw new Error(`Could not remove ${path}: it is in use.`);
    });
    await expect(service.registry!.moveFolder("project", "box", "", "crate")).rejects.toThrow("Could not remove assets/box");
    expect(await contents(storage)).toEqual(before);
    await expectCatalogMatchesFiles(service, storage);
  });

  it.each(["deleteAsset", "deleteFolder"] as const)("that took the file away already does not fail %s", async (kind) => {
    const { storage, service } = await openFolderProject();
    await storage.remove("assets/box/c.hasset");
    await (kind === "deleteAsset" ? service.registry!.deleteAsset("c") : service.registry!.deleteFolder("project", "box"));
    await expectCatalogMatchesFiles(service, storage);
  });
});
