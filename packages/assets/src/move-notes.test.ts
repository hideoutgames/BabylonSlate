import type { ProjectStorage } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { caseInsensitiveStorage } from "@haptic/vfs/test-support/case-insensitive-storage";
import { pluginContentRoot, projectContentRoot } from "./content-root";
import { encodeHasset, readHassetHeader } from "./hasset";
import { MoveNotes } from "./move-notes";
import { AssetRegistry } from "./registry";
import { LeavingPage } from "./test-support/leaving-page";

const ROOTS = [projectContentRoot(), pluginContentRoot({ id: "plugin:tools", pathPrefix: "plugins/Tools/assets" })];

const asset = (guid: string, name: string, type = "Material", dependencies: string[] = []) => encodeHasset({
  header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, type, name, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies, parentClass: null, payload: {} },
  chunks: [{ id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode("{}") }],
});

/** A project with an asset, a Code asset, and a folder that holds both kinds and an asset that uses the first. */
async function project(insensitive = false) {
  const memory = new MemoryStorageAdapter("documents"), derived = new MemoryStorageAdapter("documents");
  await memory.openDocumentsProject("Moves");
  await derived.openDocumentsProject("Derived");
  const storage: ProjectStorage = insensitive ? caseInsensitiveStorage(memory) : memory;
  await storage.writeBinary("assets/Rock.hasset", await asset("rock", "Rock"));
  await storage.writeBinary("assets/Mover.code.hasset", await asset("mover", "Mover", "Code"));
  await storage.writeText("assets/Mover.ts", "export class Mover {}");
  await storage.writeBinary("assets/box/Wall.hasset", await asset("wall", "Wall", "Material", ["rock"]));
  await storage.writeBinary("assets/box/deep/Kit.code.hasset", await asset("kit", "Kit", "Code"));
  await storage.writeText("assets/box/deep/Kit.ts", "export class Kit {}");
  await storage.writeText("assets/box/notes.txt", "Kept with the folder.");
  await storage.mkdir("plugins/Tools/assets");
  return { storage, derived };
}

const notesIn = (derived: ProjectStorage) => new MoveNotes(derived, "project-guid", "documents:Moves");
async function registryOf(storage: ProjectStorage, notes: MoveNotes) {
  const registry = new AssetRegistry(storage, { moveNotes: () => notes });
  for (const root of ROOTS) await registry.mountRoot(root);
  return registry;
}
async function files(storage: ProjectStorage, folder = "."): Promise<string[]> {
  const found: string[] = [];
  for (const { name, isDir } of await storage.readdir(folder)) {
    const path = folder === "." ? name : `${folder}/${name}`;
    if (isDir) found.push(...await files(storage, path));
    else found.push(path);
  }
  return found;
}

type Move = { run: (registry: AssetRegistry) => Promise<unknown>; insensitive?: boolean };
const moves: Record<string, Move> = {
  "a rename": { run: (registry) => registry.renameAsset("rock", "Stone") },
  "a move": { run: (registry) => registry.moveAsset("rock", "project", { folder: "box" }) },
  "a move into a plugin": { run: (registry) => registry.moveAsset("mover", ROOTS[1]!.id, { folder: "" }) },
  "a Code asset's rename": { run: (registry) => registry.renameAsset("mover", "Runner") },
  "a Code asset's move": { run: (registry) => registry.moveAsset("mover", "project", { folder: "box" }) },
  "a folder's move": { run: (registry) => registry.moveFolder("project", "box", "", "crate") },
  "a folder's move into a plugin": { run: (registry) => registry.moveFolder("project", "box", "", undefined, ROOTS[1]!.id) },
  "a rename that changes only letter case": { run: (registry) => registry.renameAsset("rock", "ROCK"), insensitive: true },
  "a Code asset's rename that changes only letter case": { run: (registry) => registry.renameAsset("mover", "MOVER"), insensitive: true },
  "a folder's rename that changes only letter case": { run: (registry) => registry.moveFolder("project", "box", "", "BOX"), insensitive: true },
};

/** Opens the project again: everything is there once, whole, where it was or where it was going, and nothing else is. */
async function expectWhole({ storage, derived }: Awaited<ReturnType<typeof project>>, places: Record<string, string[]>) {
  const notes = notesIn(derived);
  const { settled } = await notes.settle(storage);
  expect(settled.filter(({ twice }) => twice)).toEqual([]);
  expect(await notes.settle(storage)).toEqual({ settled: [], classes: [] });
  const registry = await registryOf(storage, notes);
  expect([registry.listGuidConflicts(), registry.listUnreadableAssets()]).toEqual([[], []]);
  const expected = ["notes.txt"];
  for (const [guid, paths] of Object.entries(places)) {
    const found = registry.getByGuid(guid)!;
    expect(paths.map((path) => path.toLowerCase())).toContain(found.path.toLowerCase());
    expect(readHassetHeader(await storage.readBinary(found.path)).name).toBe(found.header.name);
    expected.push(found.path);
    if (found.header.type === "Code") {
      expect(registry.isCodeSourceMissing(found.path)).toBe(false);
      expected.push(found.path.replace(".code.hasset", ".ts"));
    }
  }
  expect((await files(storage)).filter((path) => !path.endsWith("notes.txt")).map((path) => path.toLowerCase()).sort())
    .toEqual(expected.filter((path) => path !== "notes.txt").map((path) => path.toLowerCase()).sort());
  expect((await files(storage)).filter((path) => path.endsWith("notes.txt"))).toHaveLength(1);
  expect(registry.showReferences("rock").inbound).toEqual(["wall"]);
}

/** Runs `move` in a page that goes, or loses its access, after `last` changes; how many it made, and where each asset may be then. */
async function cutShort(name: string, last: number, refuses = false) {
  const { run, insensitive } = moves[name]!;
  const at = await project(insensitive), page = new LeavingPage(last, refuses);
  const places = (registry: AssetRegistry) => Object.fromEntries(["rock", "mover", "wall", "kit"].map((guid) => [guid, registry.getByGuid(guid)!.path]));
  const before = places(await registryOf(at.storage, notesIn(at.derived)));
  const done = await project(insensitive), whole = await registryOf(done.storage, notesIn(done.derived));
  await run(whole);
  const after = places(whole);
  const running = run(await registryOf(page.uses(at.storage), notesIn(page.uses(at.derived, true)))).then(() => "done", (error: unknown) => String(error));
  await Promise.race([running, page.gone]);
  return { at, changes: page.changes, places: Object.fromEntries(Object.keys(before).map((guid) => [guid, [before[guid]!, after[guid]!]])) };
}

describe("a move that is cut short", () => {
  it.each(Object.keys(moves))("%s, by a page that goes after any of its changes, is finished or undone by the next open", async (name) => {
    const { changes } = await cutShort(name, Infinity);
    expect(changes).toBeGreaterThan(3);
    for (let last = 0; last <= changes; last++) {
      const { at, places } = await cutShort(name, last);
      await expectWhole(at, places).catch((cause: unknown) => { throw new Error(`after ${last} of ${changes} changes`, { cause }); });
    }
  });

  it.each(Object.keys(moves))("%s, by storage that is lost after any of its changes, is finished or undone once it is back", async (name) => {
    const { changes } = await cutShort(name, Infinity);
    for (let last = 0; last < changes; last++) {
      const { at, places } = await cutShort(name, last, true);
      await expectWhole(at, places).catch((cause: unknown) => { throw new Error(`after ${last} of ${changes} changes`, { cause }); });
    }
  });

  it.each(Object.keys(moves))("%s settles the same when the open that settles it is cut short too", async (name) => {
    const { changes } = await cutShort(name, Infinity);
    for (let last = 1; last < changes; last++) for (let second = 0; second < 40; second++) {
      const { at, places } = await cutShort(name, last), page = new LeavingPage(second);
      const settled = await Promise.race([notesIn(page.uses(at.derived, true)).settle(page.uses(at.storage)).then(() => true), page.gone]);
      await expectWhole(at, places).catch((cause: unknown) => { throw new Error(`after ${last} of ${changes} changes, and ${second} of the open's`, { cause }); });
      if (settled) break;
    }
  });

  /** The project after the rename or move wrote its copy and before it removed the old file, with what `change` does to it then. */
  async function betweenBoth(name: string, change: (storage: ProjectStorage) => Promise<unknown>) {
    const { changes } = await cutShort(name, Infinity);
    for (let last = 1; last < changes; last++) {
      const { at } = await cutShort(name, last);
      if (!(await at.storage.exists("assets/Rock.hasset")) || !(await at.storage.exists("assets/Stone.hasset"))) continue;
      await change(at.storage);
      const before = await files(at.storage), notes = notesIn(at.derived);
      return { ...at, notes, before, settled: (await notes.settle(at.storage)).settled };
    }
    throw new Error("Never both");
  }

  it("leaves both files alone when one has changed since, and says so at every open until one is gone", async () => {
    const { storage, notes, before, settled } = await betweenBoth("a rename", async (at) => at.writeBinary("assets/Stone.hasset", await asset("rock", "Edited")));
    expect(settled).toEqual([{ message: expect.stringMatching(/both of its files are whole but not the same.*assets\/Rock\.hasset and assets\/Stone\.hasset/), twice: true }]);
    expect(await files(storage)).toEqual(before);
    expect((await notes.settle(storage)).settled).toEqual(settled);
    await storage.remove("assets/Rock.hasset");
    expect((await notes.settle(storage)).settled).toEqual([{ message: null }]);
    expect((await notes.settle(storage)).settled).toEqual([]);
  });

  it.each([
    ["the copy is cut short", "assets/Stone.hasset", ["assets/Rock.hasset"], "had been cut short; it is still at assets/Rock.hasset."],
    ["the old file is cut short", "assets/Rock.hasset", ["assets/Rock.hasset", "assets/Stone.hasset"], null],
  ])("keeps the only whole file: %s", async (_case, broken, kept, message) => {
    const { storage, settled } = await betweenBoth("a rename", async (at) => at.writeBinary(broken, (await at.readBinary(broken)).slice(0, -1)));
    expect((await files(storage)).filter((path) => /Rock|Stone/.test(path)).sort()).toEqual(kept);
    if (message) expect(settled[0]!.message).toContain(message);
  });

  it("says once that an asset is gone when neither file is there", async () => {
    const { storage, notes, settled } = await betweenBoth("a rename", async (at) => { await at.remove("assets/Rock.hasset"); await at.remove("assets/Stone.hasset"); });
    expect(settled).toEqual([{ message: 'Moving "Rock" had been cut short, and it is at neither assets/Rock.hasset nor assets/Stone.hasset any more.' }]);
    expect((await notes.settle(storage)).settled).toEqual([]);
  });

  it("never takes away another asset that is at the place by then, or was there before", async () => {
    const { storage } = await betweenBoth("a rename", async (at) => at.writeBinary("assets/Stone.hasset", await asset("other", "Stone")));
    expect(readHassetHeader(await storage.readBinary("assets/Stone.hasset")).guid).toBe("other");
    const at = await project(), registry = await registryOf(at.storage, notesIn(at.derived));
    // Made outside the editor since the scan: the same asset, so nothing but the note could tell it from the move's own.
    await at.storage.writeBinary("assets/box/Rock.hasset", await at.storage.readBinary("assets/Rock.hasset"));
    await expect(registry.moveAsset("rock", "project", { folder: "box" })).rejects.toThrow("already");
    expect((await files(at.storage)).filter((path) => path.endsWith("Rock.hasset"))).toEqual(["assets/Rock.hasset", "assets/box/Rock.hasset"]);
  });

  it.each([["a move, whose file stays as it is,", 1, "a move"], ["a rename, which writes another header,", 2, "a rename"]])("%s reads through its bytes no more often than it needs", async (_case, times, name) => {
    const { storage, derived } = await project(), registry = await registryOf(storage, notesIn(derived));
    const digest = vi.spyOn(crypto.subtle, "digest"), size = (await storage.readBinary("assets/Rock.hasset")).byteLength;
    onTestFinished(() => digest.mockRestore());
    await moves[name]!.run(registry);
    // Chunks are hashed on their own; a file is as long as all of it.
    expect(digest.mock.calls.filter(([, data]) => Math.abs(data.byteLength - size) < 8)).toHaveLength(times);
  });

  it("settles only the moves of the folder it opens, and none that still runs", async () => {
    const { changes } = await cutShort("a rename", Infinity), { at } = await cutShort("a rename", changes - 2);
    expect(await new MoveNotes(at.derived, "project-guid", "a copy of the project").settle(at.storage)).toEqual({ settled: [], classes: [] });
    const notes = notesIn(at.derived);
    await notes.settle(at.storage);
    const registry = await registryOf(at.storage, notes), guid = "wall";
    let during: unknown;
    const remove = at.storage.remove.bind(at.storage);
    at.storage.remove = async (path) => { during ??= (await notes.settle(at.storage)).settled; return remove(path); };
    await registry.renameAsset(guid, "Fence");
    expect(during).toEqual([]);
    expect(registry.getByGuid(guid)?.path).toBe("assets/box/Fence.hasset");
  });
});
