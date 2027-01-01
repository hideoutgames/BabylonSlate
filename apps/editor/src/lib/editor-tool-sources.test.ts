import { expect, it } from "vitest";
import { editorToolSourcePaths, toolSourcesChanged, type ToolSourceAsset, type ToolSourceSnapshot } from "./editor-tool-sources";

const asset = (name: string, type: string, dependencies: string[] = [], parentClass = "Actor"): ToolSourceAsset =>
  ({ path: `assets/${name}.${type.toLowerCase()}.hasset`, header: { guid: name, type, name, dependencies, ...(type === "Class" || type === "Code" ? { parentClass } : {}), payload: {} } }) as unknown as ToolSourceAsset;
const ASSETS = [
  asset("Tools", "Class", ["Colors", "Stats", "Walker", "Picture"], "EditorUtilityObject"), asset("Colors", "Enum"), asset("Stats", "Structure", ["Rank"]), asset("Rank", "Enum"),
  asset("Walker", "Class", ["Loco", "Sword", "Boots"]), asset("Loco", "AnimationGraph3D", ["Stance"]), asset("Stance", "Enum"), asset("Sword", "Class"), asset("Boots", "Structure"),
  asset("Picture", "Texture"), asset("Hero", "Class"), asset("Mood", "Enum"),
];
const at = (open: Record<string, unknown> = {}, assets: readonly ToolSourceAsset[] = ASSETS): ToolSourceSnapshot => ({ open: new Map(Object.entries(open)), assets });
const path = (name: string) => ASSETS.find((entry) => entry.header.guid === name)!.path;
const names = (paths: readonly string[]) => paths.map((entry) => ASSETS.find((candidate) => candidate.path === entry)!.header.guid).sort();

it("lists the tools' files, the types they use, and a Class they name with its Animation Graph, but nothing else of the game", () => {
  expect(names(editorToolSourcePaths([{ path: path("Tools"), content: null }], at()))).toEqual(["Colors", "Loco", "Rank", "Stance", "Stats", "Tools", "Walker"]);
});

it("tells an edit of one of them from every other edit", () => {
  const sources = editorToolSourcePaths([{ path: path("Tools"), content: null }], at());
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
  expect(toolSourcesChanged(before, before, null)).toBe(true);
});
