import { createActor, createDefaultScene, MAIN_SCENE_FILE, PROJECT_FILE, type ProjectStorage, type SerializedScene } from "@haptic/core";
import { decodeAssetDocument, encodeAssetDocument, readAssetDocumentHeader } from "@haptic/assets";
import { LeavingPage } from "@haptic/assets/test-support/leaving-page";
import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectService } from "./project-service";

const services: ProjectService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.dispose();
  vi.restoreAllMocks();
});

async function open(storage: ProjectStorage, derived: ProjectStorage) {
  const service = new ProjectService(storage, { derivedStorage: async () => derived });
  services.push(service);
  return { service, loaded: await service.loadCurrentProject() };
}

const DOOR = "export default class Door extends Actor {}\n";
/** What names the Class `id`: a Scene's actor, a Class that extends it and keeps its id as a value, and a project setting. */
const CLASSES = { Hero: "assets/Hero.class.hasset", Door: "assets/Door.code.hasset" };
type Renamed = keyof typeof CLASSES;

const assetFiles = async (storage: ProjectStorage) => (await storage.readdir("assets")).map(({ name }) => name).sort();

async function project() {
  const storage = new MemoryStorageAdapter("documents"), derived = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Renames.hproject");
  await derived.openDocumentsProject("Derived");
  await installMinimalProject(storage);
  const { service, loaded } = await open(storage, derived);
  await service.saveDocument("graph", CLASSES.Hero, { nodes: [], edges: [] }, { parentClass: "Actor" });
  await service.saveDocument("code", CLASSES.Door, { source: DOOR });
  for (const id of ["Hero", "Door"]) {
    await service.saveDocument("graph", `assets/${id}Child.class.hasset`, { nodes: [], edges: [], properties: { "default:classId": id } }, { parentClass: id });
  }
  await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" }), createActor("door", "Door", { classId: "Door" })] });
  await service.saveProject({ ...loaded.document, settings: { ...loaded.document.settings, gameInstanceClass: "Hero" } }, loaded.layouts);
  const guids = { Hero: service.guidForPath(CLASSES.Hero)!, Door: service.guidForPath(CLASSES.Door)! };
  await service.closeProject();
  await storage.openDocumentsProject("Renames.hproject");
  return { storage, derived, guids, files: await assetFiles(storage) };
}
type Project = Awaited<ReturnType<typeof project>>;
const NEW_NAME = { Hero: "Champion", Door: "Gate" };

/** Renames the Class in a page that goes, or loses its access, after `last` changes; `prepare` runs once the project is open. */
async function cutShort(name: Renamed, last: number, refuses = false, prepare?: (storage: MemoryStorageAdapter) => void) {
  const at = await project(), page = new LeavingPage(last, refuses);
  page.counts = false;
  const { service } = await open(page.uses(at.storage), page.uses(at.derived, true));
  prepare?.(at.storage);
  page.counts = true;
  const renaming = service.renameAsset(at.guids[name], NEW_NAME[name]).then(() => "renamed", (error: unknown) => String(error));
  const ended = await Promise.race([renaming, page.gone]);
  vi.restoreAllMocks();
  return { at, ended, changes: page.changes };
}

/** Opens the project again: the Class is there once, under its old name or its new one, and everything names that. */
async function expectOne({ storage, derived, guids, files }: Project, name: Renamed) {
  const { service, loaded } = await open(storage, derived);
  const asset = service.registry!.getByGuid(guids[name])!;
  const id = asset.path.slice("assets/".length).split(".")[0]!;
  expect([name, NEW_NAME[name]]).toContain(id);
  expect(asset.header.name).toBe(id);
  const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
  const child = `assets/${name}Child.class.hasset`;
  expect({
    actor: scene.actors.find((actor) => actor.id === name.toLowerCase())?.classId,
    value: (await service.loadDocument("graph", child) as { properties?: Record<string, unknown> }).properties?.["default:classId"],
    parent: readAssetDocumentHeader(await storage.readBinary(child)).parentClass,
    setting: loaded.document.settings.gameInstanceClass,
    stored: (JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: { gameInstanceClass?: string } }).settings.gameInstanceClass,
  }).toEqual({ actor: id, value: id, parent: id, setting: name === "Hero" ? id : "Hero", stored: name === "Hero" ? id : "Hero" });
  expect(await assetFiles(storage)).toEqual(files.map((file) => file.replace(new RegExp(`^${name}\\.`), `${id}.`)).sort());
  if (name === "Door") expect(await storage.readText(`assets/${id}.ts`)).toBe(DOOR);
  expect([service.registry!.listGuidConflicts(), service.registry!.listUnreadableAssets()]).toEqual([[], []]);
  // Nothing is left to settle.
  const diagnostics = service.sessionDiagnostics.length;
  await service.loadCurrentProject();
  expect(service.sessionDiagnostics.length).toBe(diagnostics);
  return { service, id };
}

const at = (last: number, changes: number) => (cause: unknown) => { throw new Error(`after ${last} of ${changes} changes`, { cause }); };

describe("a Class rename that is cut short", () => {
  it.each(["Hero", "Door"] as const)("%s: the next open finds one Class, and everything names it, after a page that goes at any of its changes", async (name) => {
    const { changes, ended } = await cutShort(name, Infinity);
    expect(ended).toBe("renamed");
    const ids = new Set<string>();
    for (let last = 0; last <= changes; last++) ids.add((await expectOne((await cutShort(name, last)).at, name).catch(at(last, changes))).id);
    expect([...ids].sort()).toEqual([name, NEW_NAME[name]].sort());
  });

  it.each(["Hero", "Door"] as const)("%s: or after its access to the folder was lost at any of them", async (name) => {
    const { changes } = await cutShort(name, Infinity);
    for (let last = 0; last < changes; last++) await expectOne((await cutShort(name, last, true)).at, name).catch(at(last, changes));
  });

  it.each(["Hero", "Door"] as const)("%s: or when the page of the next open goes too, at any of its own changes", async (name) => {
    const { changes } = await cutShort(name, Infinity);
    for (let last = 1; last < changes; last++) {
      for (let second = 0; ; second++) {
        const { at: left } = await cutShort(name, last), page = new LeavingPage(second);
        const opened = await Promise.race([open(page.uses(left.storage), page.uses(left.derived)).then(() => true), page.gone]);
        await expectOne(left, name).catch(at(last, changes)).catch(at(second, page.changes));
        if (opened) break;
      }
    }
  });

  it.each(["Hero", "Door"] as const)("%s: or while it puts everything back after a write that failed", async (name) => {
    const fails = (storage: MemoryStorageAdapter) => {
      const write = storage.writeBinary.bind(storage);
      let failed = false;
      vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
        if (path !== MAIN_SCENE_FILE || failed) return write(path, bytes);
        failed = true;
        throw new Error("Disk full");
      });
    };
    const { at: whole, changes, ended } = await cutShort(name, Infinity, false, fails);
    expect(ended).toBe("Error: Disk full");
    // Put back in full, it leaves the next open nothing to do.
    expect(await whole.derived.readdir((await whole.derived.readdir("derived")).map((entry) => `derived/${entry.name}/moves`)[0]!)).toEqual([]);
    expect((await expectOne(whole, name)).id).toBe(name);
    for (let last = 0; last < changes; last++) await expectOne((await cutShort(name, last, false, fails)).at, name).catch(at(last, changes));
  });

  it("says what it finished, and leaves the old name to another Class that has it by then", async () => {
    const { changes } = await cutShort("Hero", Infinity);
    // Its files are renamed after the note, the copy and the removal, each of the two under a note of its own.
    const renamedBy = async (at: Project) => await at.storage.exists("assets/Champion.class.hasset") && !(await at.storage.exists(CLASSES.Hero));
    let last = 0;
    while (last < changes && !(await renamedBy((await cutShort("Hero", last)).at))) last++;
    const { at: left } = await cutShort("Hero", last + 1);
    const { service } = await expectOne(left, "Hero");
    expect(service.sessionDiagnostics).toEqual(["Renaming Hero to Champion had been cut short: 3 files that still named Hero now name Champion."]);

    const { at: taken } = await cutShort("Hero", last + 1);
    const other = await taken.storage.readBinary("assets/HeroChild.class.hasset");
    await taken.storage.remove("assets/HeroChild.class.hasset");
    await taken.storage.writeBinary(CLASSES.Hero, other);
    const { service: reopened } = await open(taken.storage, taken.derived);
    expect(reopened.sessionDiagnostics).toEqual(["Renaming Hero to Champion had been cut short, and another Class is named Hero now: what still names Hero was left as it is."]);
    expect((await reopened.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).actors[0]?.classId).toBe("Hero");
  });

  it("names both files, and the one that is hidden, when each has a change the other lacks", async () => {
    const { changes } = await cutShort("Hero", Infinity);
    for (let last = 1; last < changes; last++) {
      const { at: left } = await cutShort("Hero", last);
      if (!(await left.storage.exists(CLASSES.Hero)) || !(await left.storage.exists("assets/Champion.class.hasset"))) continue;
      // Another app writes the old file before the project is opened again.
      const edited = await decodeAssetDocument(await left.storage.readBinary(CLASSES.Hero));
      await left.storage.writeBinary(CLASSES.Hero, await encodeAssetDocument({ ...edited, payload: { ...edited.payload, properties: { label: "Edited" } } }, { parentClass: "Actor" }));
      const { service } = await open(left.storage, left.derived);
      const [hidden] = service.registry!.listGuidConflicts();
      expect(service.sessionDiagnostics.slice(0, 2)).toEqual([
        expect.stringMatching(/^Moving "Hero" had been cut short, .*assets\/Hero\.class\.hasset and assets\/Champion\.class\.hasset/),
        expect.stringContaining(`${hidden!.path} is hidden: it has the same asset id as ${hidden!.indexedPath}.`),
      ]);
      expect((await assetFiles(left.storage)).filter((file) => /^(Hero|Champion)\./.test(file))).toEqual(["Champion.class.hasset", "Hero.class.hasset"]);
      return;
    }
    throw new Error("Never both");
  });

  it("tells the Output Log, which starts to listen only once the project is open, and never the next project's", async () => {
    const { changes } = await cutShort("Hero", Infinity);
    const { at: left } = await cutShort("Hero", changes - 2);
    const { service } = await open(left.storage, left.derived), said = [...service.sessionDiagnostics];
    expect(said).toHaveLength(1);
    const lines: string[] = [];
    // As an effect that React runs twice subscribes: each line is told once.
    service.onDiagnostic((line) => lines.push(line))();
    const stop = service.onDiagnostic((line) => lines.push(line));
    expect(lines).toEqual(said);
    stop();
    await service.closeProject();

    const broken = await project();
    await broken.storage.writeBinary("assets/Broken.material.hasset", new Uint8Array());
    const next = new ProjectService(broken.storage, { derivedStorage: async () => broken.derived });
    services.push(next);
    await next.loadCurrentProject();
    await next.closeProject();
    await broken.storage.openDocumentsProject("Renames.hproject");
    await broken.storage.remove("assets/Broken.material.hasset");
    await next.loadCurrentProject();
    const later: string[] = [];
    next.onDiagnostic((line) => later.push(line));
    expect(later).toEqual([]);
  });

  it("settles a rename in a project that was made in the page that goes", async () => {
    const storage = new MemoryStorageAdapter("documents"), derived = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Made.hproject");
    await derived.openDocumentsProject("Derived");
    const page = new LeavingPage(2);
    page.counts = false;
    const made = new ProjectService(page.uses(storage), { derivedStorage: async () => page.uses(derived) });
    services.push(made);
    await made.createEmptyProject("Made");
    const guid = made.guidForPath(MAIN_SCENE_FILE)!;
    page.counts = true;
    // The note and the copy, not the removal.
    await Promise.race([made.registry!.renameAsset(guid, "Arena"), page.gone]);
    const { service } = await open(storage, derived);
    expect([service.registry!.getByGuid(guid)?.path, service.registry!.listGuidConflicts()]).toEqual(["assets/Arena.scene.hasset", []]);
  });
});

it("a selection moved together, by a page that goes at any of its changes, is there once after the next open, with one line in the Output Log at most", async () => {
  const stems = ["Hero", "Door", "HeroChild", "DoorChild"], logs = new Set<string>();
  for (let last = 0, whole = false; !whole; last++) {
    const { storage, derived } = await project(), page = new LeavingPage(last);
    page.counts = false;
    const { service } = await open(page.uses(storage), page.uses(derived)), registry = service.registry!;
    await registry.createFolder("project", "Classes");
    const guids = registry.list().filter(({ path }) => stems.includes(path.slice("assets/".length).split(".")[0]!)).map(({ header }) => header.guid);
    page.counts = true;
    const moving = registry.notingSelection(guids.map((guid) => ({ guid })), "project", "Classes", async () => {
      for (const guid of guids) await registry.moveAsset(guid, "project", { folder: "Classes" });
    });
    whole = await Promise.race([moving.then(() => true), page.gone]);
    const { service: reopened } = await open(storage, derived), files = [...await assetFiles(storage), ...await storage.readdir("assets/Classes").then((entries) => entries.map(({ name }) => name))];
    expect([reopened.registry!.listGuidConflicts(), reopened.registry!.listUnreadableAssets()]).toEqual([[], []]);
    expect(files.filter((name) => /^(Hero|Door)/.test(name)).sort(), `after ${last} changes`).toEqual(["Door.code.hasset", "Door.ts", "DoorChild.class.hasset", "Hero.class.hasset", "HeroChild.class.hasset"]);
    expect(guids.map((guid) => reopened.registry!.getByGuid(guid) !== undefined)).toEqual([true, true, true, true]);
    expect(reopened.sessionDiagnostics.length).toBeLessThan(2);
    for (const line of reopened.sessionDiagnostics) logs.add(line);
    if (whole) expect((await derived.readdir((await derived.readdir("derived")).map(({ name }) => `derived/${name}/moves`)[0]!))).toEqual([]);
  }
  expect([...logs]).toContain("Moving 4 items to assets/Classes had been cut short: 2 are there, and 2 are still where they were.");
});
