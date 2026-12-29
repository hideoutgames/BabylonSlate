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
async function project({ insensitive, pebble }: Pick<Move, "insensitive" | "pebble"> = {}) {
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
  // Of another type than the other Rock, so both may be in one folder, where the second file takes another name.
  if (pebble) await storage.writeBinary("assets/box/Rock.hasset", await asset("pebble", "Rock", "Texture"));
  await storage.mkdir("assets/shelf");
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

type Move = { run: (registry: AssetRegistry) => Promise<unknown>; insensitive?: boolean; pebble?: boolean };
/** Moves a selection as the Content Browser does: one item after another, and none after one that failed. */
const select = (registry: AssetRegistry, items: Array<string | { rootId: string; folder: string }>, rootId: string, folder: string) =>
  registry.notingSelection(items.map((item) => typeof item === "string" ? { guid: item } : item), rootId, folder, async () => {
    for (const item of items) {
      if (typeof item === "string") await registry.moveAsset(item, rootId, { folder });
      else await registry.moveFolder(item.rootId, item.folder, folder, undefined, rootId);
    }
  });
const BOX = { rootId: "project", folder: "box" };
const moves: Record<string, Move> = {
  "a rename": { run: (registry) => registry.renameAsset("rock", "Stone") },
  "a move": { run: (registry) => registry.moveAsset("rock", "project", { folder: "box" }) },
  "a move into a plugin": { run: (registry) => registry.moveAsset("mover", ROOTS[1]!.id, { folder: "" }) },
  "a Code asset's rename": { run: (registry) => registry.renameAsset("mover", "Runner") },
  "a Code asset's move": { run: (registry) => registry.moveAsset("mover", "project", { folder: "box" }) },
  "a folder's move": { run: (registry) => registry.moveFolder("project", "box", "", "crate") },
  "a folder's move into a plugin": { run: (registry) => registry.moveFolder("project", "box", "", undefined, ROOTS[1]!.id) },
  "a selection's move": { run: (registry) => select(registry, ["mover", "rock", "wall"], "project", "shelf") },
  "a selection's move with a folder": { run: (registry) => select(registry, ["rock", BOX, "mover"], "project", "shelf") },
  "a selection's move into a plugin": { run: (registry) => select(registry, [BOX, "rock", "mover"], ROOTS[1]!.id, "") },
  "a selection's move where a file takes another name": { run: (registry) => select(registry, ["wall", "rock", "pebble", "kit"], "project", "shelf"), pebble: true },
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
  const { run, pebble } = moves[name]!;
  const at = await project(moves[name]), page = new LeavingPage(last, refuses);
  const places = (registry: AssetRegistry) => Object.fromEntries(["rock", "mover", "wall", "kit", ...pebble ? ["pebble"] : []].map((guid) => [guid, registry.getByGuid(guid)!.path]));
  const before = places(await registryOf(at.storage, notesIn(at.derived)));
  const done = await project(moves[name]), whole = await registryOf(done.storage, notesIn(done.derived));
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
  }, 30_000);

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
    expect(settled).toEqual([{ message: 'Moving "Rock" had been cut short, and it is at neither assets/Rock.hasset nor assets/Stone.hasset any more.', gone: true }]);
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

  it.each([["a move, whose file stays as it is,", 0, "a move"], ["a rename, which writes another header,", 2, "a rename"]])("%s reads through its bytes no more often than it needs", async (_case, times, name) => {
    const { storage, derived } = await project(), registry = await registryOf(storage, notesIn(derived));
    const digest = vi.spyOn(crypto.subtle, "digest"), size = (await storage.readBinary("assets/Rock.hasset")).byteLength;
    onTestFinished(() => digest.mockRestore());
    await moves[name]!.run(registry);
    // Chunks are hashed on their own; a file is as long as all of it.
    expect(digest.mock.calls.filter(([, data]) => Math.abs(data.byteLength - size) < 8)).toHaveLength(times);
  });

  const three = ["mover", "rock", "wall"];
  const names = (at: { storage: ProjectStorage }) => files(at.storage).then((all) => all.filter((path) => /(Mover|Rock|Wall)\./.test(path)).sort());

  it("tells of a whole selection in one note, and says in one line how far it came", async () => {
    const at = await project(), page = new LeavingPage();
    const registry = await registryOf(at.storage, notesIn(page.uses(at.derived)));
    await select(registry, three, "project", "shelf");
    // Written before the first move, removed after the last.
    expect(page.changes).toBe(2);
    expect(await names(at)).toEqual(["assets/shelf/Mover.code.hasset", "assets/shelf/Mover.ts", "assets/shelf/Rock.hasset", "assets/shelf/Wall.hasset"]);

    const { changes } = await cutShort("a selection's move", Infinity), said = new Set<string>();
    for (let last = 0; last <= changes; last++) {
      const { at: left } = await cutShort("a selection's move", last);
      for (const { message } of (await notesIn(left.derived).settle(left.storage)).settled) said.add(message ?? "");
    }
    expect([...said].sort()).toEqual([
      'Finished moving "Wall" to assets/shelf/Wall.hasset, which had been cut short.',
      'Moving "Mover" to assets/shelf/Mover.code.hasset had been cut short; it is still at assets/Mover.code.hasset.',
      "Moving 3 items to assets/shelf had been cut short: 1 is there, and 2 are still where they were.",
      "Moving 3 items to assets/shelf had been cut short: 2 are there, and 1 is still where it was.",
    ]);
  });

  it("keeps the note for the one file of a selection that changed in both places, and settles the others", async () => {
    const { changes } = await cutShort("a selection's move", Infinity);
    for (let last = 1; last < changes; last++) {
      const { at } = await cutShort("a selection's move", last), { storage } = at, notes = notesIn(at.derived);
      if (!(await storage.exists("assets/Rock.hasset")) || !(await storage.exists("assets/shelf/Rock.hasset"))) continue;
      await storage.writeBinary("assets/shelf/Rock.hasset", await asset("rock", "Edited"));
      const twice = { message: expect.stringMatching(/^Moving "Rock" had been cut short, and both of its files are whole but not the same/), twice: true };
      expect((await notes.settle(storage)).settled).toEqual([{ message: "Moving 3 items to assets/shelf had been cut short: 1 is there, and 1 is still where it was." }, twice]);
      expect((await notes.settle(storage)).settled).toEqual([twice]);
      expect(await names(at)).toEqual(["assets/Rock.hasset", "assets/box/Wall.hasset", "assets/shelf/Mover.code.hasset", "assets/shelf/Mover.ts", "assets/shelf/Rock.hasset"]);
      await storage.remove("assets/shelf/Rock.hasset");
      expect((await notes.settle(storage)).settled).toEqual([]);
      return;
    }
    throw new Error("Never both");
  });

  it("takes nothing that was already where a selection goes for the move's own", async () => {
    const taken = async (last: number) => {
      const at = await project(), page = new LeavingPage(last), registry = await registryOf(page.uses(at.storage), notesIn(page.uses(at.derived)));
      // Made outside the editor since the scan: a copy of an asset that is to come, and a folder of another's name.
      await at.storage.writeBinary("assets/shelf/Rock.hasset", await at.storage.readBinary("assets/Rock.hasset"));
      await at.storage.writeText("assets/shelf/box/other.txt", "Another folder's.");
      const before = (await files(at.storage)).filter((path) => !path.includes("Mover"));
      const running = select(registry, ["mover", BOX, "rock"], "project", "shelf").catch((error: unknown) => error);
      const result = await Promise.race([running, page.gone]);
      await notesIn(at.derived).settle(at.storage);
      expect((await files(at.storage)).filter((path) => !path.includes("Mover")), `after ${last} changes`).toEqual(before);
      return { result, changes: page.changes };
    };
    const { result, changes } = await taken(Infinity);
    expect(String(result)).toMatch(/already/);
    for (let last = 0; last <= changes; last++) await taken(last);
  });

  it.each([
    ["renamed", (registry: AssetRegistry) => registry.renameAsset("wall", "Fence")],
    ["moved with its folder", (registry: AssetRegistry) => registry.moveFolder("project", "box", "", "crate")],
  ])("loses sight of no asset of a selection that is %s while the others move", async (_case, meanwhile) => {
    const at = await project(), page = new LeavingPage(Infinity), registry = await registryOf(page.uses(at.storage), notesIn(page.uses(at.derived)));
    const running = registry.notingSelection(three.map((guid) => ({ guid })), "project", "shelf", async () => {
      await registry.moveAsset("rock", "project", { folder: "shelf" });
      await meanwhile(registry);
      // The page goes here, for good.
      page.last = page.changes;
      await registry.moveAsset("mover", "project", { folder: "shelf" });
    });
    await Promise.race([running, page.gone]);
    const { settled } = await notesIn(at.derived).settle(at.storage);
    expect(settled.map(({ message }) => message).filter((message) => /neither/.test(message ?? ""))).toEqual([]);
    const reopened = await registryOf(at.storage, notesIn(at.derived));
    expect(three.map((guid) => reopened.getByGuid(guid)?.path)).toEqual(["assets/Mover.code.hasset", "assets/shelf/Rock.hasset", registry.getByGuid("wall")!.path]);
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
