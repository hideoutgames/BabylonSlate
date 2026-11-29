import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter, PendingWriteStorage } from "@haptic/vfs";
import { decodeAssetDocument } from "./asset-document";
import { readCodeAsset, readCodeSource, writeCodeAsset } from "./code-asset-files";
import { projectContentRoot } from "./content-root";
import { executeScriptInImportFile, executeScriptInPluginFiles } from "./execute-script-scan";
import { decodeProjectZip, exportProjectZip } from "./hproject";
import { pairCodeSourceImports } from "./importers/hasset";
import type { ImportResult } from "./importers";
import { AssetRegistry } from "./registry";
import { readHassetHeader } from "./hasset";

const SOURCE = "export default class Mover extends Actor {\n  tick(deltaSeconds: number) {}\n}\n";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function createDisk(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("code.hproject");
  await storage.mkdir("assets/Code", true);
  return storage;
}

/** A Code asset as New Asset makes it: the in-memory document, source included. */
function codeResult(guid: string, name: string, source = SOURCE): ImportResult {
  const document = { source, tickEnabled: true, tickInterval: 0, defaults: { speed: 2 } };
  return {
    guid, type: "Code", name, version: 1, dependencies: [], parentClass: "Actor", payload: {},
    chunks: [{ id: "document", kind: "document", mime: "application/json", data: encoder.encode(JSON.stringify(document)) }],
  };
}

async function registryOn(storage: MemoryStorageAdapter | PendingWriteStorage, pending?: PendingWriteStorage) {
  const registry = new AssetRegistry(storage, pending ? { pendingWrites: pending } : {});
  await registry.mountRoot(projectContentRoot());
  return registry;
}

async function text(storage: MemoryStorageAdapter | PendingWriteStorage, path: string): Promise<string> {
  return decoder.decode(await storage.readBinary(path));
}

describe("readCodeAsset / writeCodeAsset", () => {
  it("round-trips: the source is the .ts file and the .code.hasset stores only the settings", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));

    expect(await text(disk, "assets/Code/Mover.ts")).toBe(SOURCE);
    const stored = await decodeAssetDocument(await disk.readBinary("assets/Code/Mover.code.hasset"));
    expect(stored.payload).toEqual({ tickEnabled: true, tickInterval: 0, defaults: { speed: 2 } });

    const read = await readCodeAsset(disk, "assets/Code/Mover.code.hasset");
    expect(read.header.guid).toBe("mover");
    expect(read.header.parentClass).toBe("Actor");
    expect(read.settings).toEqual({ tickEnabled: true, tickInterval: 0, defaults: { speed: 2 } });
    expect(read.source).toBe(SOURCE);
    expect(read.sourceRevision).toEqual((await disk.readBinaryRange("assets/Code/Mover.ts", 0, 0)).revision);
  });

  it("writes only the files it is given, the .ts before the .code.hasset", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));
    const writes = vi.spyOn(disk, "writeBinary");

    const sourceOnly = await writeCodeAsset(disk, "assets/Code/Mover.code.hasset", { source: "export default class Mover extends Actor {}\n" });
    expect(writes.mock.calls.map(([path]) => path)).toEqual(["assets/Code/Mover.ts"]);
    expect(sourceOnly.sourceRevision).toBe((await disk.readBinaryRange("assets/Code/Mover.ts", 0, 0)).revision);

    writes.mockClear();
    const order: string[] = [];
    await writeCodeAsset(disk, "assets/Code/Mover.code.hasset", { writeAsset: async () => { order.push("hasset"); } });
    expect(writes).not.toHaveBeenCalled();
    expect(order).toEqual(["hasset"]);

    writes.mockClear();
    await writeCodeAsset(disk, "assets/Code/Mover.code.hasset", {
      source: SOURCE,
      writeAsset: async () => { order.push(`hasset after ${writes.mock.calls.map(([path]) => path).join(",")}`); },
    });
    expect(order.at(-1)).toBe("hasset after assets/Code/Mover.ts");
  });

  it("strips a UTF-8 byte order mark and keeps line endings as stored", async () => {
    const disk = await createDisk();
    await disk.writeBinary("assets/Code/Mover.ts", new Uint8Array([0xef, 0xbb, 0xbf, ...encoder.encode("class A {}\r\nclass B {}\r\n")]));
    expect((await readCodeSource(disk, "assets/Code/Mover.code.hasset"))?.source).toBe("class A {}\r\nclass B {}\r\n");
  });

  it("reads a missing .ts as no source: the asset is broken, not unreadable", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));
    await disk.remove("assets/Code/Mover.ts");
    await registry.reindexPath("assets/Code/Mover.code.hasset");

    const read = await readCodeAsset(disk, "assets/Code/Mover.code.hasset");
    expect(read.source).toBeNull();
    expect(read.sourceRevision).toBeNull();
    expect(registry.isCodeSourceMissing("assets/Code/Mover.code.hasset")).toBe(true);
  });
});

describe("registry: a Code asset's .ts travels with it", () => {
  it("creates both files unsaved, writing nothing, and flushes the .ts first", async () => {
    const disk = await createDisk();
    const storage = new PendingWriteStorage(disk);
    const registry = await registryOn(storage, storage);
    const writes = vi.spyOn(disk, "writeBinary");

    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"), { pending: true });
    expect(storage.pendingPaths()).toEqual(["assets/Code/Mover.code.hasset", "assets/Code/Mover.ts"]);
    expect(writes).not.toHaveBeenCalled();
    expect(await disk.exists("assets/Code/Mover.ts")).toBe(false);
    expect(await text(storage, "assets/Code/Mover.ts")).toBe(SOURCE);

    await storage.flush();
    expect(writes.mock.calls.map(([path]) => path)).toEqual(["assets/Code/Mover.ts", "assets/Code/Mover.code.hasset"]);
    expect(await text(disk, "assets/Code/Mover.ts")).toBe(SOURCE);
  });

  it("indexes only the .code.hasset and folds the .ts mtime into the asset's", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));
    await disk.writeBinary("assets/Code/Helper.ts", encoder.encode("export const x = 1;\n"));
    const before = registry.getByGuid("mover")!.mtime!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await disk.writeBinary("assets/Code/Mover.ts", encoder.encode(SOURCE.replace("tick", "beginPlay() {}\n  tick")));

    const rescanned = await registryOn(disk);
    expect(rescanned.list().map((asset) => asset.path)).toEqual(["assets/Code/Mover.code.hasset"]);
    expect(rescanned.getByGuid("mover")!.mtime!).toBeGreaterThan(before);
    expect(rescanned.getByGuid("mover")!.mtime).toBe((await disk.stat("assets/Code/Mover.ts")).mtime);
    expect([...rescanned.sourceFilePaths()].sort()).toEqual(["assets/Code/Helper.ts", "assets/Code/Mover.ts"]);
    expect(rescanned.isCodeSourceMissing("assets/Code/Mover.code.hasset")).toBe(false);
  });

  it("renames, moves, duplicates and deletes the .ts with its asset, leaving the source text as written", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));

    await registry.renameAsset("mover", "Walker");
    expect(await disk.exists("assets/Code/Mover.ts")).toBe(false);
    expect(await text(disk, "assets/Code/Walker.ts")).toBe(SOURCE);

    await registry.moveAsset("mover", "project", "Moved/Walker.code.hasset");
    expect(await disk.exists("assets/Code/Walker.ts")).toBe(false);
    expect(await text(disk, "assets/Moved/Walker.ts")).toBe(SOURCE);

    const copy = await registry.duplicateAsset("mover", "project", "Moved");
    expect(copy.path).toBe("assets/Moved/Walker_1.code.hasset");
    expect(copy.header.guid).not.toBe("mover");
    expect(await text(disk, "assets/Moved/Walker_1.ts")).toBe(SOURCE);

    await registry.deleteAsset("mover");
    expect(await disk.exists("assets/Moved/Walker.code.hasset")).toBe(false);
    expect(await disk.exists("assets/Moved/Walker.ts")).toBe(false);
    expect(await disk.exists("assets/Moved/Walker_1.ts")).toBe(true);
    expect([...registry.sourceFilePaths()]).toEqual(["assets/Moved/Walker_1.ts"]);
  });

  it("keeps an unsaved asset's .ts unsaved through rename and move, and drops it on delete", async () => {
    const disk = await createDisk();
    const storage = new PendingWriteStorage(disk);
    const registry = await registryOn(storage, storage);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"), { pending: true });

    await registry.renameAsset("mover", "Walker");
    await registry.moveAsset("mover", "project", "Moved/Walker.code.hasset");
    expect(storage.pendingPaths()).toEqual(["assets/Moved/Walker.code.hasset", "assets/Moved/Walker.ts"]);
    expect(await disk.exists("assets/Moved")).toBe(false);

    await registry.deleteAsset("mover");
    expect(storage.pendingPaths()).toEqual([]);
  });

  it("moves the .ts with its folder", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));

    await registry.moveFolder("project", "Code", "", "Scripts");
    expect(registry.getByGuid("mover")!.path).toBe("assets/Scripts/Mover.code.hasset");
    expect(await text(disk, "assets/Scripts/Mover.ts")).toBe(SOURCE);
    expect([...registry.sourceFilePaths()]).toEqual(["assets/Scripts/Mover.ts"]);
    expect(registry.isCodeSourceMissing("assets/Scripts/Mover.code.hasset")).toBe(false);
  });

  it("refuses a new Code asset whose .ts name a stray file already has", async () => {
    const disk = await createDisk();
    await disk.writeBinary("assets/Code/Mover.ts", encoder.encode("// a helper the user keeps here\n"));
    const registry = await registryOn(disk);

    expect(registry.sourceFilePaths().has("assets/Code/Mover.ts")).toBe(true);
    await expect(registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover")))
      .rejects.toThrow("Asset already exists: assets/Code/Mover.ts");
    expect(await disk.exists("assets/Code/Mover.code.hasset")).toBe(false);
    expect(await text(disk, "assets/Code/Mover.ts")).toBe("// a helper the user keeps here\n");

    await registry.createAsset("project", "Code/Walker.code.hasset", codeResult("walker", "Walker"));
    await expect(registry.renameAsset("walker", "Mover")).rejects.toThrow("Target path already exists: assets/Code/Mover.ts");
  });

  it("imports a .code.hasset with the .ts beside it in the batch", async () => {
    const source = await createDisk();
    const sourceRegistry = await registryOn(source);
    await sourceRegistry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));
    const batch = pairCodeSourceImports<{ name: string; bytes: Uint8Array; sidecars?: Record<string, Uint8Array> }>([
      { name: "Mover.code.hasset", bytes: await source.readBinary("assets/Code/Mover.code.hasset") },
      { name: "Mover.ts", bytes: await source.readBinary("assets/Code/Mover.ts") },
    ]);
    expect(batch.map((file) => file.name)).toEqual(["Mover.code.hasset"]);

    const findings = await executeScriptInImportFile(batch[0]!.name, batch[0]!.bytes, batch[0]!.name, new Map(Object.entries(batch[0]!.sidecars!)));
    expect(findings.map((asset) => asset.nodes)).toEqual([[{ nodeId: "source", kind: "code", body: SOURCE }]]);

    const target = await createDisk();
    const registry = await registryOn(target);
    const [created] = await registry.importFile("project", "Imported", batch[0]!.name, batch[0]!.bytes, {
      sidecars: batch[0]!.sidecars, allowExecuteScript: true,
    });
    expect(created!.path).toBe("assets/Imported/Mover.code.hasset");
    expect(await text(target, "assets/Imported/Mover.ts")).toBe(SOURCE);
  });
});

describe("project and plugin packages carry the .ts", () => {
  it("includes the .ts in a project ZIP", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));
    const files = decodeProjectZip(await exportProjectZip(disk));
    const source = files.find((file) => file.path === "assets/Code/Mover.ts");
    expect(source && decoder.decode(source.data)).toBe(SOURCE);
    expect(files.some((file) => file.path === "assets/Code/Mover.code.hasset")).toBe(true);
  });

  it("discloses a plugin's Code source from its .ts", async () => {
    const disk = await createDisk();
    const registry = await registryOn(disk);
    await registry.createAsset("project", "Code/Mover.code.hasset", codeResult("mover", "Mover"));
    const files = [
      { path: "assets/Code/Mover.code.hasset", data: await disk.readBinary("assets/Code/Mover.code.hasset") },
      { path: "assets/Code/Mover.ts", data: await disk.readBinary("assets/Code/Mover.ts") },
    ];
    expect(readHassetHeader(files[0]!.data).payload.source).toBeUndefined();
    const found = await executeScriptInPluginFiles(files);
    expect(found).toEqual([{ guid: "mover", name: "Mover", type: "Code", path: "assets/Code/Mover.code.hasset",
      nodes: [{ nodeId: "source", kind: "code", body: SOURCE }] }]);
    expect(await executeScriptInPluginFiles(files.slice(0, 1))).toEqual([]);
  });
});
