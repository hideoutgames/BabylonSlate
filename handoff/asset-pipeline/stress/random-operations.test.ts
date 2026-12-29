// Copy into apps/editor/src/services to run (README): random overlapping operations with random storage delays.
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


const SEEDS = Number(process.env.RS_SEEDS ?? 200), FROM = Number(process.env.RS_FROM ?? 1);
it("random", async () => {
  const out: string[] = []; const rejections: string[] = []; const onRejection = (e: unknown) => rejections.push(String((e as Error)?.stack ?? e)); process.on("unhandledRejection", onRejection);
  let steps = 0, ops = 0;
  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    let n = seed * 7919; const rnd = () => { n = (n * 1664525 + 1013904223) >>> 0; return n / 4294967296; };
    const pick = <T,>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
    const { storage, service } = await openFolderProject();
    let slow = true, serial = 0;
    for (const method of ["readBinary", "readBinaryRange", "stat", "exists", "readdir", "writeBinary", "writeText", "mkdir", "remove"] as const) {
      const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
        if (slow) for (let i = Math.floor(rnd() * 4); i > 0; i--) await new Promise((r) => setImmediate(r));
        const result = await original(...args);
        if (slow && rnd() < 0.5) await new Promise((r) => setImmediate(r));
        return result;
      }) as never);
    }
    const reg = () => service.registry!;
    const assets = () => reg().list({ rootId: "project" }).filter((a) => !a.path.includes("Input") && !a.path.includes("main."));
    const folders = () => { const f: string[] = []; const walk = (node: { path: string; children: never[] }) => node.children.forEach((c: { path: string; children: never[]; name: string }) => { if (c.name !== "Input" && c.name !== ".blobs") { f.push(c.path.slice(7)); walk(c); } }); walk(reg().folderTree("project") as never); return f; };
    const notes = new Map<string, string>(), gone = new Set<string>(), log: string[] = [];
    const doc = (note: string) => ({ usage: "data", compressionState: "compressed", width: 4, height: 4, note });
    const OPS: Record<string, () => Promise<unknown>> = {
      save: async () => { const a = pick(assets().filter((x) => x.header.type === "Texture")); if (!a) return; const note = `n${++serial}`; const p = service.saveDocument("texture", a.path, doc(note)); order.push([a.header.guid, note, p]); await p; },
      encode: async () => { const a = pick(assets().filter((x) => x.header.type === "Texture")); if (a) await reg().setCompressionState(a.header.guid, pick(["pending", "encode_failed"] as const)!); },
      rename: async () => { const a = pick(assets()); if (a) await service.renameAsset(a.header.guid, `N${++serial}`); },
      move: async () => { const a = pick(assets()); if (!a) return; const to = pick(["", ...folders()])!; await reg().moveAsset(a.header.guid, "project", { folder: to }); },
      delete: async () => { const a = pick(assets()); if (!a || rnd() < 0.5) return; await reg().deleteAsset(a.header.guid); gone.add(a.header.guid); },
      duplicate: async () => { const a = pick(assets()); if (a && assets().length < 25) await reg().duplicateAsset(a.header.guid, "project", pick(["", ...folders()])!); },
      import: async () => { if (assets().length < 25) await reg().importFile("project", pick(["", ...folders()])!, "shared.hasset", await texture("shared")); },
      folder: async () => { if (folders().length < 8) await reg().createFolder("project", `${pick(["", ...folders().map((f) => `${f}/`)])}F${++serial}`); },
      moveFolder: async () => { const f = pick(folders()); if (!f) return; const parent = pick(["", ...folders()])!; await reg().moveFolder("project", f, parent, `M${++serial}`); },
      copyFolder: async () => { const f = pick(folders()); if (f && assets().length < 20) await reg().duplicateFolder("project", f); },
      deleteFolder: async () => { const f = pick(folders()); if (!f || rnd() < 0.5) return; const inside = assets().filter((a) => a.path.startsWith(`assets/${f}/`)).map((a) => a.header.guid); await reg().deleteFolder("project", f); for (const g of [...inside, ...notes.keys(), ...order.map(([id]) => id)]) if (!reg().getByGuid(g)) gone.add(g); },
      read: async () => { const a = pick(assets().filter((x) => x.header.type === "Texture")); if (!a) return; const { guid } = a.header; const bytes = await service.readAssetChunk(a.path, "pixels").catch((error: unknown) => { if (reg().getByGuid(guid)) throw error; }); if (!bytes && reg().getByGuid(guid)) throw new Error(`UNEXPECTED null pixels of ${a.path} now ${reg().getByGuid(guid)!.path}`); },
      document: async () => { const a = pick(assets().filter((x) => x.header.type === "Texture")); if (!a) return; const { guid } = a.header; try { await service.loadDocument("texture", a.path); } catch (error) { if (reg().getByGuid(guid)) throw new Error(`UNEXPECTED ${String(error)}`); } },
      rescan: () => service.remountRegistry(), reload: () => service.loadCurrentProject(),
      export: async () => { const zip = decodeProjectZip(await service.exportZip()).filter((f) => f.path.endsWith(".hasset")).map((f) => readHassetHeader(f.data).guid); if (new Set(zip).size !== zip.length) throw new Error("UNEXPECTED asset twice in the ZIP"); },
    };
    const order: Array<[string, string, Promise<unknown>]> = [];
    const FINE = /no longer in the project|closed or deleted before|deleted while it was copied|already exists|already there|into itself|Asset is unavailable|project changed during/i;
    for (let step = 0; step < 4; step++) {
      steps++; order.length = 0;
      const running = Array.from({ length: 2 + Math.floor(rnd() * 5) }, async () => {
        for (let i = Math.floor(rnd() * 30); i > 0; i--) await new Promise((r) => setImmediate(r));
        const name = pick(Object.keys(OPS))!; ops++; log.push(`>${name}`);
        await OPS[name]!().then(() => { log.push(`<${name}`); }, (error: unknown) => { const text = String((error as Error)?.message ?? error); log.push(`${name}: ${text.slice(0, 160)}`); if (!FINE.test(text)) out.push(`seed ${seed} step ${step} ${name}: ${String((error as Error)?.stack).slice(0, 500)}`); });
      });
      const done = await Promise.race([Promise.all(running).then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 9000))]);
      if (!done) { out.push(`seed ${seed} step ${step} DEADLOCK ${log.join(", ")}`); break; }
      slow = false;
      for (const [guid, note, p] of order) await p.then(() => notes.set(guid, note), () => {});
      try {
        await expectCatalogMatchesFiles(service, storage);
        for (const [guid, note] of notes) { const a = reg().getByGuid(guid); if (a && guid !== "shared" && a.header.payload.note !== note) throw new Error(`LOST EDIT ${a.path} ${String(a.header.payload.note)} for ${note}`); if (!a && !gone.has(guid)) throw new Error(`LOST ASSET ${guid}`); }
        for (const guid of gone) if (guid !== "shared" && reg().getByGuid(guid)) throw new Error(`CAME BACK ${guid}`);
        for (const { header, path } of assets()) if (header.type === "Texture" && !header.chunks.some((c) => c.id === "pixels")) throw new Error(`NO PIXELS ${path}`);
      } catch (error) { out.push(`seed ${seed} step ${step} BROKEN ${(error as Error).message.slice(0, 200)} folders ${JSON.stringify(folders())} disk ${JSON.stringify((await foldersOf(storage)).map((x) => x.slice(7)))} conflicts ${JSON.stringify(reg().listGuidConflicts())} :: ${log.join(", ")}`); break; }
      slow = true;
    }
    slow = false;
    vi.restoreAllMocks(); service.dispose();
  }
  await tick(); process.off("unhandledRejection", onRejection);
  const { mkdirSync, writeFileSync } = await import("node:fs"), OUT = new URL("../../../../test-results/handoff/stress/", import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}random-${FROM}.txt`, [`seeds ${SEEDS} from ${FROM}, steps ${steps}, operations ${ops}, rejections ${rejections.length}`, ...rejections.slice(0, 5), ...out].join("\n") + "\n");
}, 3_600_000);
