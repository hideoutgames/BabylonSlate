import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { classParentLookup } from "../lib/class-asset-lookup";
import type { MemberReferenceTarget } from "../lib/member-references";
import { scanMemberReferences, type MemberReferenceRegistry } from "./member-reference-scan";
import { ProjectService } from "./project-service";

const getHealth = (id: string, classId?: string) => ({
  id,
  type: "variables.get",
  position: { x: 0, y: 0 },
  data: { variableId: "var-health", ...(classId ? { classId, implicitSelf: false } : {}) },
});
const graph = (...nodes: ReturnType<typeof getHealth>[]) => ({ nodes, edges: [] });

const asset = (guid: string, name: string, parentClass?: string): IndexedAsset =>
  ({ path: `assets/${name}.class.hasset`, rootId: "project", header: { guid, type: "Class", name, ...(parentClass ? { parentClass } : {}) } }) as unknown as IndexedAsset;

/** Hero is referenced by Enemy and Broken; Boss subclasses it; Unrelated has nothing to do with it. */
function fakeRegistry(payloads: Record<string, unknown>) {
  const assets = [asset("hero", "Hero"), asset("enemy", "Enemy"), asset("broken", "Broken"), asset("boss", "Boss", "Hero"), asset("unrelated", "Unrelated")];
  const inbound: Record<string, string[]> = { hero: ["broken", "enemy"] };
  const readAssetDocument = vi.fn(async (guid: string) => {
    if (!(guid in payloads)) throw new Error(`Unreadable ${guid}`);
    return { guid, type: "Class", name: guid, version: 1, payload: payloads[guid] as Record<string, unknown> };
  });
  const registry: MemberReferenceRegistry = {
    list: () => assets,
    getByGuid: (guid) => assets.find((entry) => entry.header.guid === guid),
    getByPath: (path) => assets.find((entry) => entry.path === path),
    showReferences: (guid) => ({ outbound: [], inbound: inbound[guid] ?? [] }),
    readAssetDocument: readAssetDocument as unknown as MemberReferenceRegistry["readAssetDocument"],
  };
  return { registry, readAssetDocument };
}

const parentOf = (id: string) => ({ Boss: "Hero" } as Record<string, string>)[id] ?? null;
const owner = { path: "assets/Hero.class.hasset", name: "Hero", content: graph(getHealth("own")), selfClassId: "Hero" };
const target = { kind: "variable" as const, classId: "Hero", variableId: "var-health" };

describe("scanMemberReferences", () => {
  it("reads the owner, open documents, referencing assets and subclasses, preferring unsaved open content", async () => {
    const { registry, readAssetDocument } = fakeRegistry({
      enemy: graph(),
      boss: graph(getHealth("boss-get")),
      unrelated: graph(getHealth("unrelated-get", "Hero")),
    });
    const result = await scanMemberReferences({
      owner,
      targets: [target],
      registry,
      // Enemy's unsaved edit uses Health; its saved payload does not.
      openDocuments: [{ ref: { path: "assets/Enemy.class.hasset" }, content: graph(getHealth("enemy-get", "Hero")) }],
      parentOf,
    });
    expect(result.byAsset.map((entry) => [entry.assetName, entry.count])).toEqual([["Hero", 1], ["Boss", 1], ["Enemy", 1]]);
    // Broken could not be read; it is reported, not fatal.
    expect(result.unchecked).toBe(1);
    expect(readAssetDocument.mock.calls.map(([guid]) => guid).sort()).toEqual(["boss", "broken"]);
  });

  it("answers at once from memory when no closed asset needs reading", () => {
    const result = scanMemberReferences({
      owner,
      targets: [target],
      registry: null,
      openDocuments: [{ ref: { path: "assets/Other.class.hasset", label: "Other" }, content: graph(getHealth("other", "Hero")) }],
      parentOf,
    });
    expect(result).toEqual({
      total: 2,
      byAsset: [
        { assetGuid: "assets/Hero.class.hasset", assetName: "Hero", count: 1, isThisAsset: true },
        { assetGuid: "assets/Other.class.hasset", assetName: "Other", count: 1, isThisAsset: false },
      ],
      unchecked: 0,
    });
  });

  it("reads nothing else for a target only its own asset can use", () => {
    const { registry, readAssetDocument } = fakeRegistry({});
    const result = scanMemberReferences({
      owner,
      targets: [{ ...target, variableId: "var-tmp", functionId: "fn" }],
      registry,
      openDocuments: [],
      parentOf,
    });
    expect(result).toEqual({ total: 0, byAsset: [], unchecked: 0 });
    expect(readAssetDocument).not.toHaveBeenCalled();
  });
});

/**
 * A project saved through the real save path, then opened again: the registry
 * holds only stored headers, and the Class that uses the types was never opened
 * in this session (at most a restored tab, which is metadata only until shown).
 */
describe("scanMemberReferences after the project is reopened", () => {
  const storage = new MemoryStorageAdapter("documents");
  let created: ProjectService;
  let reopened: ProjectService;
  const paths = {
    speed: "assets/Types/Speed.enum.hasset",
    config: "assets/Types/Config.structure.hasset",
    spinner: "assets/Spinner.class.hasset",
    probe: "assets/Probe.class.hasset",
    level: "assets/Level.scene.hasset",
    loadout: "assets/Types/Loadout.structure.hasset",
    armory: "assets/Armory.class.hasset",
    board: "assets/Board.blackboard.hasset",
    brain: "assets/Brain.bt.hasset",
    progress: "assets/Progress.savegame.hasset",
    cutscene: "assets/Cutscene.timelineclip3d.hasset",
  };
  let guids: Record<"speed" | "config" | "loadout", string>;

  beforeAll(async () => {
    created = new ProjectService(storage, { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
    await created.createEmptyProject("Reopen", { kind: "2d" });
    await created.saveDocument("enum", paths.speed, { kind: "enum", members: [{ name: "Slow", value: 0 }, { name: "Fast", value: 1 }] });
    await created.saveDocument("structure", paths.config, { kind: "structure", fields: [{ id: "rate", name: "Rate", typeId: "float" }] });
    const registry = created.registry!;
    guids = { speed: registry.getByPath(paths.speed)!.header.guid, config: registry.getByPath(paths.config)!.header.guid, loadout: "" };
    await created.saveDocument("structure", paths.loadout, { kind: "structure", fields: [
      { id: "speed", name: "Speed", typeId: "enum", typeClassId: guids.speed },
      { id: "config", name: "Config", typeId: "struct", typeClassId: guids.config },
    ] });
    guids.loadout = registry.getByPath(paths.loadout)!.header.guid;
    const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data: { ...data, __nodeType: type } });
    await created.saveDocument("graph", paths.spinner, {
      members: [
        { id: "mode", kind: "variable", name: "Mode", typeId: "enum", typeClassId: guids.speed, defaultValue: "Slow" },
        { id: "config", kind: "variable", name: "Config", typeId: "struct", typeClassId: guids.config, defaultValue: { rate: 2 } },
      ],
      nodes: [
        node("switch", "enum.switch", { enumGuid: guids.speed, members: [{ name: "Slow", value: 0 }, { name: "Fast", value: 1 }] }),
        node("print", "debug.print", {}),
      ],
      edges: [{ id: "e", source: "switch", target: "print", sourceHandle: "case:Fast", targetHandle: "execIn" }],
    }, { parentClass: "Actor" });
    // A Save Field node typed by its field, saved without a pin list.
    await created.saveDocument("graph", paths.probe, {
      members: [],
      nodes: [node("set", "saveGame.setField", { fieldId: "saved", fieldName: "Saved", typeId: "enum", typeClassId: guids.speed, "default:value": "Fast" })],
      edges: [],
    }, { parentClass: "Actor" });
    // An Array of a Structure (records keyed by field id) whose second entry holds Slow and sets Config's Rate.
    await created.saveDocument("graph", paths.armory, {
      members: [{ id: "loadouts", kind: "variable", name: "Loadouts", typeId: "struct", typeClassId: guids.loadout, container: "array",
        defaultValue: [{ speed: "Fast" }, { speed: "Slow", config: { rate: 1 } }] }],
      nodes: [],
      edges: [],
    }, { parentClass: "Actor" });
    await created.saveDocument("scene", paths.level, {
      actors: [{ id: "a", name: "Spinner", classId: "Spinner", parentId: null, components: [],
        // Its Class variables' values, by member id.
        properties: {}, variables: { mode: "Fast", config: { rate: 4 } }, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }],
      settings: {},
    });
    // Documents that hold a Speed value without naming Speed themselves: a Behaviour Tree's Set Blackboard value (typed
    // by its Blackboard's key), a Save Game's own Enum field and a Timeline Clip asset's key of its proxy's Mode.
    await created.saveDocument("blackboard", paths.board, { name: "Board", keys: [{ name: "Pace", type: { kind: "enumRef", guid: guids.speed } }] });
    await created.saveDocument("behaviour-tree", paths.brain, { blackboardGuid: registry.getByPath(paths.board)!.header.guid, rootId: "set",
      nodes: [{ id: "set", classId: "bt.task.setBlackboard", properties: { key: "Pace", value: "Fast" }, children: [], decorators: [], services: [] }] });
    await created.saveDocument("save-game", paths.progress, { id: "progress", schemaVersion: 1,
      fields: [{ id: "pace", name: "Pace", type: "enum", enumId: guids.speed, defaultValue: "Fast" }] });
    await created.saveDocument("timeline-clip-3d", paths.cutscene, { length: 2, frameRate: 30, playRate: 1, loopMode: "once", autoPlay: false,
      whenFinished: "keep", eventTracks: [], proxies: [{ id: "p", name: "Spinner", represents: "actor", classId: "Spinner",
        tracks: [{ id: "t", target: { kind: "variable", property: "Mode" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "Fast", Interpolation: "constant" }] }] }] });
    reopened = new ProjectService(storage, { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
    await reopened.loadCurrentProject();
  }, 120_000);

  afterAll(() => {
    created?.dispose();
    reopened?.dispose();
  });

  const scan = async (owner: string, target: MemberReferenceTarget) => {
    const registry = reopened.registry!;
    const stored = await registry.readAssetDocument(registry.getByPath(owner)!.header.guid);
    const result = await scanMemberReferences({
      owner: { path: owner, name: "Owner", content: stored.payload },
      targets: [target],
      registry,
      // The Spinner tab was restored with the project and has not been shown.
      openDocuments: [{ ref: { path: paths.spinner, label: "Spinner" }, content: null }],
      parentOf: classParentLookup(registry.list()),
    });
    return { byAsset: result.byAsset.map((entry) => [entry.assetName, entry.count]), unchecked: result.unchecked };
  };

  it("finds an Enum member in a closed Class (also inside an Array of Structures), a Save Field default and a placed actor's value", async () => {
    expect(await scan(paths.speed, { kind: "enumMember", enumGuid: guids.speed, memberId: "Fast" }))
      .toEqual({ byAsset: [["Armory", 1], ["Brain", 1], ["Cutscene", 1], ["Level", 1], ["Probe", 1], ["Progress", 1], ["Spinner", 1]], unchecked: 0 });
    expect(await scan(paths.speed, { kind: "enumMember", enumGuid: guids.speed, memberId: "Slow" }))
      .toEqual({ byAsset: [["Armory", 1], ["Spinner", 1]], unchecked: 0 });
  });

  it("finds a Structure field in a closed Class's default (also inside another Structure) and a placed actor's value", async () => {
    expect(await scan(paths.config, { kind: "structField", structGuid: guids.config, fieldId: "rate" }))
      .toEqual({ byAsset: [["Armory", 1], ["Level", 1], ["Spinner", 1]], unchecked: 0 });
  });
});
