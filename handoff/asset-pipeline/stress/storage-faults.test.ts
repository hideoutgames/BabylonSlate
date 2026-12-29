// Copy into apps/editor/src/services to run (README): every write of every operation refused once, and from there on.
import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeHasset, readHassetHeader } from "@haptic/assets/hasset";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { ProjectService } from "./project-service";
import { pauseTextureEncodes } from "../testing/texture-encode-queue";

const services: ProjectService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.dispose();
  vi.restoreAllMocks();
});

/** A compressed Texture whose Usage a tab edits; its state and encode belong to the encode pipeline. */
const texture = (guid: string) => encodeHasset({
  header: {
    dependencyMetadataVersion: 1, requiredDependencies: [], guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
    payload: { usage: "data", compressionState: "compressed", width: 4, height: 4, note: "before" },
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
  "rename code": (service) => service.registry!.renameAsset("k", "Renamed"),
  "move code": (service) => service.registry!.moveAsset("k", "project", "box/Kit.code.hasset"),
  "duplicate code": (service) => service.registry!.duplicateAsset("k", "project"),
  "delete code": (service) => service.registry!.deleteAsset("k"),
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
  await opened.storage.writeBinary("assets/Kit.code.hasset", await encodeHasset({ header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "k", type: "Code", name: "Kit", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: {} }, chunks: [] }));
  await opened.storage.writeText("assets/Kit.ts", "export class Kit {}");
  await opened.service.remountRegistry();
  return opened;
};


const out: string[] = [];
type Mode = "once" | "full" | "readonly" | "gone";
/** From the `at`-th write on the storage refuses: once, every write but removals (a full disk), or everything written (permission lost). */
function failWrites(storage: MemoryStorageAdapter, at: number, mode: Mode) {
  let count = 0, broken = false;
  const spies = MUTATIONS.map((method) => {
    const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<unknown>;
    let nested = 0;
    return vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
      if (nested) return original(...args);
      count++;
      if (count === at) broken = true;
      const refuse = broken && (mode === "once" ? count === at : mode === "full" ? method !== "remove" : true);
      if (refuse) throw new Error(`Could not ${method === "remove" ? "remove" : "write"} ${String(args[0])}: ${mode === "readonly" ? "NotAllowedError" : "QuotaExceededError"}`);
      nested++;
      try { return await original(...args); } finally { nested--; }
    }) as never);
  });
  return { restore: () => spies.forEach((spy) => spy.mockRestore()), count: () => count };
}
const all = async (storage: MemoryStorageAdapter, dir = "assets"): Promise<string[]> => (await Promise.all((await storage.readdir(dir)).map(async ({ name, isDir }) => isDir ? [`${dir}/${name}/`, ...await all(storage, `${dir}/${name}`)] : [`${dir}/${name}`]))).flat().sort();
const bytesOf = async (storage: MemoryStorageAdapter) => Object.fromEntries(await Promise.all((await all(storage)).filter((p) => !p.endsWith("/")).map(async (p) => [p, Buffer.from(await storage.readBinary(p)).toString("base64")])));
it("faults", async () => {
  const rejections: unknown[] = []; const onRejection = (e: unknown) => rejections.push(e); process.on("unhandledRejection", onRejection);
  let scenarios = 0;
  for (const name of Object.keys(OPERATIONS)) {
    const counted = await openFolderProject(), counter = failWrites(counted.storage, -1, "once");
    await OPERATIONS[name]!(counted.service);
    const writes = counter.count(); counter.restore();
    for (const mode of ["once", "full", "readonly"] as const) for (let at = 1; at <= writes; at++) {
      scenarios++;
      const key = `${name} ${mode} ${at}/${writes}`;
      const { storage, service } = await openFolderProject();
      const before = await bytesOf(storage), foldersBefore = (await all(storage)).filter((p) => p.endsWith("/"));
      const fault = failWrites(storage, at, mode);
      const error = await OPERATIONS[name]!(service).then(() => null, (e: unknown) => String(e));
      fault.restore();
      if (error === null) out.push(`${key}: succeeded despite the fault`);
      const after = await bytesOf(storage), foldersAfter = (await all(storage)).filter((p) => p.endsWith("/"));
      if (error && JSON.stringify(after) !== JSON.stringify(before)) out.push(`${key}: files changed: -[${Object.keys(before).filter((p) => !(p in after))}] +[${Object.keys(after).filter((p) => !(p in before))}] ~[${Object.keys(after).filter((p) => p in before && after[p] !== before[p])}] (${error})`);
      if (error && JSON.stringify(foldersAfter) !== JSON.stringify(foldersBefore)) out.push(`${key}: folders ${foldersAfter} (${error})`);
      try { await expectCatalogMatchesFiles(service, storage); } catch (e) { out.push(`${key}: INVARIANT ${(e as Error).message.split("\n")[0]}`); }
      const again = await OPERATIONS[name]!(service).then(() => null, (e: unknown) => String(e));
      if (again) out.push(`${key}: RETRY failed ${again}`);
      try { await expectCatalogMatchesFiles(service, storage); } catch (e) { out.push(`${key}: INVARIANT after retry ${(e as Error).message.split("\n")[0]}`); }
      vi.restoreAllMocks();
    }
  }
  await tick();
  process.off("unhandledRejection", onRejection);
  const { mkdirSync, writeFileSync } = await import("node:fs"), OUT = new URL("../../../../test-results/handoff/stress/", import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}faults.txt`, [`SCENARIOS ${scenarios} unhandled ${rejections.length}`, ...out].join("\n") + "\n");
}, 600_000);
