import { MemoryStorageAdapter } from "@haptic/vfs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectService } from "../services/project-service";
import { editorToolSources, toolSourcesChanged, toolSourceSnapshot, type ToolSourceAsset, type ToolSourceSnapshot } from "./editor-tool-sources";

const asset = (name: string, type: string, dependencies: string[] = [], parentClass = "Actor"): ToolSourceAsset =>
  ({ path: `assets/${name}.${type.toLowerCase()}.hasset`, header: { guid: name, type, name, dependencies, ...(type === "Class" || type === "Code" ? { parentClass } : {}), payload: {} } }) as unknown as ToolSourceAsset;
const ASSETS = [
  asset("Tools", "Class", ["Colors", "Stats", "Walker", "Picture"], "EditorUtilityObject"), asset("Colors", "Enum"), asset("Stats", "Structure", ["Rank"]), asset("Rank", "Enum"),
  asset("Walker", "Class", ["Loco", "Sword", "Boots"]), asset("Loco", "AnimationGraph3D", ["Stance"]), asset("Stance", "Enum"), asset("Sword", "Class"), asset("Boots", "Structure"),
  asset("Picture", "Texture"), asset("Hero", "Class"), asset("Mood", "Enum"),
];
const at = (open: Record<string, unknown> = {}, assets: readonly ToolSourceAsset[] = ASSETS): ToolSourceSnapshot =>
  toolSourceSnapshot(Object.entries(open).map(([path, content]) => ({ ref: { path }, content })), assets);
const path = (name: string) => ASSETS.find((entry) => entry.header.guid === name)!.path;
const names = (guids: readonly string[]) => [...guids].sort();

it("lists the tools' files, the types they use, and a Class they name with its Animation Graph, but nothing else of the game", () => {
  expect(names(editorToolSources([{ path: path("Tools"), content: null }], at()))).toEqual(["Colors", "Loco", "Rank", "Stance", "Stats", "Tools", "Walker"]);
});

it("tells an edit of one of them from every other edit", () => {
  const sources = editorToolSources([{ path: path("Tools"), content: null }], at());
  const [tools, hero, mood] = [{ nodes: [] }, { nodes: [] }, { members: [] }];
  const before = at({ [path("Tools")]: tools, [path("Hero")]: hero });
  const changed = (now: ToolSourceSnapshot) => toolSourcesChanged(before, now, sources);
  expect(changed(at({ [path("Tools")]: tools, [path("Hero")]: { nodes: [1] }, [path("Mood")]: mood }))).toBe(false);
  expect(changed(at({ [path("Tools")]: { nodes: [1] }, [path("Hero")]: hero }))).toBe(true);
  expect(changed(at({ [path("Tools")]: tools, [path("Colors")]: { members: [] } }))).toBe(true);
  const resaved = (name: string) => ASSETS.map((entry) => entry.header.guid === name ? { ...entry, header: { ...entry.header } } : entry);
  const open = { [path("Tools")]: tools, [path("Hero")]: hero };
  // A save, or a Texture whose encode ends, gives the registry a new list.
  for (const name of ["Hero", "Picture", "Mood", "Boots"]) expect(changed(at(open, resaved(name))), name).toBe(false);
  for (const name of ["Stats", "Stance", "Walker"]) expect(changed(at(open, resaved(name))), name).toBe(true);
  // The tab's content is what compiles: saving it changes nothing.
  expect(changed(at(open, resaved("Tools")))).toBe(false);
  // A Class that comes may be one a tool was waiting for.
  expect(changed(at(open, [...ASSETS, asset("New", "Code")]))).toBe(true);
  expect(changed(at(open, [...ASSETS, asset("New", "Texture")]))).toBe(false);
  // Not known sources: whatever changed counts, and nothing when nothing did.
  expect(toolSourcesChanged(before, before, null)).toBe(false);
  expect(toolSourcesChanged(before, at(open, resaved("Mood")), null)).toBe(true);
});

describe("what the editor does to the files", () => {
  let service: ProjectService;
  let storage: MemoryStorageAdapter;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Tools");
    service = new ProjectService(storage);
    await service.loadCurrentProject();
    for (const [name, parentClass] of [["Base", "EditorUtilityObject"], ["Other", "EditorUtilityObject"], ["Tool", "Base"], ["Hero", "Actor"], ["Last", "Actor"]]) await saveClass(name!, parentClass!);
  });
  afterEach(async () => { await service.closeProject(); vi.useRealTimers(); });
  const file = (name: string) => `assets/${name}.class.hasset`;
  let saves = 0;
  const saveClass = (name: string, parentClass: string) => {
    saves += 1;
    return service.saveDocument("graph", file(name), { nodes: [], edges: [], members: [{ id: "v", kind: "variable", name: "V", typeId: "float", defaultValue: saves }] }, { parentClass });
  };
  const snapshot = (open: Record<string, unknown> = {}) => at(open, service.registry!.list());
  const guidOf = (name: string) => service.registry!.list().find((entry) => entry.header.name === name)!.header.guid;
  const sourcesOf = (before: ToolSourceSnapshot, ...tools: string[]) => editorToolSources(tools.map((name) => ({ path: file(name), content: before.open.get(file(name)) ?? null })), before);

  it("counts no save of a file the tools do not come from, though the registry lists it last from then on", async () => {
    const before = snapshot();
    const sources = sourcesOf(before, "Tool", "Base");
    await saveClass("Hero", "Actor");
    expect(service.registry!.list().at(-1)!.header.guid).toBe(guidOf("Hero"));
    expect(toolSourcesChanged(before, snapshot(), sources)).toBe(false);
    await saveClass("Base", "EditorUtilityObject");
    expect(toolSourcesChanged(before, snapshot(), sources)).toBe(true);
  });

  it("counts a new Parent Class of a tool, of its parent, or of a Class that becomes one they start with", async () => {
    // Tool is open: its tab's content is the same before and after.
    const open = { [file("Tool")]: { nodes: [] } };
    for (const [name, parent] of [["Tool", "Other"], ["Base", "Other"], ["Hero", "EditorFunctionLibrary"]]) {
      // Already last in the list, so its place does not change either.
      await saveClass(name!, service.registry!.list().find((entry) => entry.header.name === name)!.header.parentClass!);
      const before = snapshot(open);
      await saveClass(name!, parent!);
      expect(toolSourcesChanged(before, snapshot(open), sourcesOf(before, "Tool", "Base")), name).toBe(true);
    }
  });

  it("follows a type a tool uses by its id when it moves, is renamed, edited there and deleted", async () => {
    let members = 0;
    const saveEnum = (path: string) => service.saveDocument("enum", path, { kind: "enum", members: [{ id: "m", name: "Red", value: members++ }] });
    await saveEnum("assets/Colors.enum.hasset");
    const colors = service.registry!.getByPath("assets/Colors.enum.hasset")!.header.guid;
    const open = { [file("Tool")]: { nodes: [], edges: [], members: [{ id: "c", kind: "variable", name: "C", typeId: "enum", typeClassId: colors }] } };
    const sources = sourcesOf(snapshot(open), "Tool", "Base");
    const counts = async (change: () => Promise<unknown>) => {
      const before = snapshot(open);
      await change();
      return toolSourcesChanged(before, snapshot(open), sources);
    };
    const registry = service.registry!;
    const path = () => registry.getByGuid(colors)!.path;
    expect(await counts(() => registry.renameAsset(colors, "Tints"))).toBe(true);
    expect(await counts(() => saveEnum(path()))).toBe(true);
    expect(await counts(() => registry.moveAsset(colors, "project", "Types/Tints.enum.hasset"))).toBe(true);
    expect(path()).toBe("assets/Types/Tints.enum.hasset");
    expect(await counts(() => saveEnum(path()))).toBe(true);
    // Open at its new place, its tab is what counts.
    const before = snapshot({ ...open, [path()]: { kind: "enum" } });
    expect(toolSourcesChanged(before, snapshot({ ...open, [path()]: { kind: "enum" } }), sources)).toBe(true);
    expect(await counts(() => saveClass("Hero", "Actor"))).toBe(false);
    expect(await counts(() => registry.deleteAsset(colors))).toBe(true);
  });

  it.each(["tool", "parent", "library"] as const)("counts a closed Code %s whose .ts alone was written outside the editor", async (changed) => {
    const pathOf = (name: string) => `assets/${name}.code.hasset`;
    const files = { parent: ["CodedBase", "EditorUtilityObject"], library: ["CodedLib", "EditorFunctionLibrary"], tool: ["Coded", "CodedBase"] } as const;
    const source = (name: string, parent: string, text: string) => `export default class ${name} extends ${parent} {\n  ${parent === "EditorFunctionLibrary" ? "static say()" : "override editorStartup()"} { console.log("${text}"); }\n}\n`;
    for (const [name, parent] of Object.values(files)) await service.saveDocument("code", pathOf(name), { source: source(name, parent, "before") }, { parentClass: parent });
    const before = snapshot();
    const sources = editorToolSources(Object.values(files).map(([name, parent]) => ({ path: pathOf(name), content: { source: source(name, parent, "before") } })), before);
    expect(toolSourcesChanged(before, snapshot(), sources)).toBe(false);
    // Past the time the file system keeps for the first write.
    vi.setSystemTime(Date.now() + 5000);
    const [name, parent] = files[changed];
    await storage.writeText(`assets/${name}.ts`, source(name, parent, "after!"));
    await service.remountRegistry();
    expect(toolSourcesChanged(before, snapshot(), sources)).toBe(true);
    expect(toolSourcesChanged(snapshot(), snapshot(), sources)).toBe(false);
  });

  it("counts a Script Interface that comes or gets another name, which a Code tool names in its source", async () => {
    const before = snapshot();
    const sources = sourcesOf(before, "Tool", "Base");
    await service.saveDocument("script-interface", "assets/Opens.interface.hasset", { methods: [] });
    const created = snapshot();
    expect(toolSourcesChanged(before, created, sources)).toBe(true);
    await service.registry!.renameAsset(service.registry!.getByPath("assets/Opens.interface.hasset")!.header.guid, "Closes");
    expect(toolSourcesChanged(created, snapshot(), sources)).toBe(true);
  });
});
