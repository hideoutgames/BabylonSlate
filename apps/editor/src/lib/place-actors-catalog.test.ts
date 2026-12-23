import { describe, expect, it } from "vitest";
import { placeActorsForHost, uiElementForPlaceItem, type PlaceActorItem } from "./place-actors";
import { placeActorColumns, placeAssetDetail, placeAssetFolders, placeAssetTypes, searchPlaceActors } from "./place-actors-catalog";

const asset = (title: string, assetType: string, path: string): PlaceActorItem => ({
  id: `asset-${title}`,
  title,
  category: assetType === "Model" ? "Models" : "Project",
  kind: { type: "asset", name: title, guid: title, assetType, path },
});
const scene = placeActorsForHost({ overlay: false });
const layer = placeActorsForHost({ overlay: true });
const ids = (items: readonly PlaceActorItem[]) => items.map((item) => item.id);

describe("placeActorColumns", () => {
  it("shows every built-in actor of a Scene once, after the recently used", () => {
    const columns = placeActorColumns("actors", scene, [scene[5]!]);
    expect(columns.map((column) => column.map((group) => group.label))).toEqual([
      ["Recently Used", "Basic"], ["Shapes", "Lights"], ["Environment", "2D"], ["Water", "Gameplay"],
    ]);
    const listed = columns.flat().filter((group) => group.id !== "recent").flatMap((group) => ids(group.items));
    expect([...listed].sort()).toEqual(ids(scene).sort());
  });

  it("shows every 2D element of a Scene Layer once, and its other actors on their own page", () => {
    const elements = placeActorColumns("elements", layer).flat().flatMap((group) => ids(group.items));
    expect([...elements].sort()).toEqual(ids(layer.filter((item) => uiElementForPlaceItem(item))).sort());
    const actors = placeActorColumns("actors", layer.filter((item) => !uiElementForPlaceItem(item)));
    expect(actors.map((column) => column.map((group) => group.label))).toEqual([["Basic"], ["Shapes"], ["2D"], ["Gameplay"]]);
  });
});

describe("the project's assets", () => {
  const items = [
    asset("Tree 10", "Model", "assets/props/Tree10.model.hasset"),
    asset("Tree 2", "Model", "assets/props/Tree2.model.hasset"),
    asset("Hero", "Class", "assets/Hero.class.hasset"),
    asset("Smoke", "ParticleSystem", "plugins/Effects/Smoke.particle.hasset"),
  ];

  it("lists them by folder, each folder's by name, and one type at a time when asked", () => {
    expect(placeAssetFolders(items, null).map((folder) => [folder.label, folder.items.map((item) => item.title)])).toEqual([
      ["Content", ["Hero"]],
      ["Content / props", ["Tree 2", "Tree 10"]],
      ["plugins / Effects", ["Smoke"]],
    ]);
    expect(placeAssetFolders(items, "Model").map((folder) => folder.label)).toEqual(["Content / props"]);
  });

  it("counts them by type", () => {
    expect(placeAssetTypes(items).map(({ label, count }) => `${label} ${count}`)).toEqual(["Classes 1", "Models 2", "Particle Systems 1"]);
    expect(placeAssetDetail(items[3]!)).toBe("Particle System in plugins / Effects");
  });
});

describe("searchPlaceActors", () => {
  it("lists the best title matches first, then what a keyword or description finds", () => {
    const results = ids(searchPlaceActors([...scene, asset("Box Crate", "Model", "assets/props/Crate.model.hasset")], "box"));
    expect(results.slice(0, 2)).toEqual(["shape-box", "asset-Box Crate"]);
    expect(results).toContain("blocking-volume");
    expect(ids(searchPlaceActors(scene, "sun"))).toEqual(["light-directional"]);
  });

  it("finds an asset by its type and folder", () => {
    const tree = asset("Tree", "Model", "assets/props/Tree.model.hasset");
    expect(ids(searchPlaceActors([...scene, tree], "props"))).toEqual(["asset-Tree"]);
  });

  it("lists a Scene Layer's 2D elements before assets and other actors that match as well", () => {
    const results = ids(searchPlaceActors([...layer, asset("Text Bubble", "Prefab", "assets/ui/Text.prefab.hasset")], "text"));
    // Title prefixes (ignoring "2D") first, in catalog order, then a later title word.
    expect(results.slice(0, 5)).toEqual(["2d-text", "2d-texture", "2d-text-input", "asset-Text Bubble", "2d-rich-text"]);
    expect(results.indexOf("text3d")).toBeGreaterThan(results.indexOf("2d-rich-text"));
    expect(ids(searchPlaceActors(layer, "widget switcher"))).toEqual(["scene-layer-switcher"]);
    expect(searchPlaceActors(layer, "  ")).toEqual([]);
  });
});
