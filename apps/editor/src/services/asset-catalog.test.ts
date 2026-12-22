import { describe, expect, it } from "vitest";
import type { AssetRegistry, FolderNode, IndexedAsset } from "@haptic/assets";
import { normalizeProjectSettings, type AssetPackageQuery } from "@haptic/core";
import { collectAssetDependencyMetadata } from "@haptic/assets";
import { createRegistryCatalogSource, playAssetCatalog } from "./asset-catalog";

function indexed(
  path: string,
  type: string,
  extra: {
    guid?: string; name?: string; dependencies?: string[]; parentClass?: string; rootId?: string; placeholder?: boolean;
    packageQueries?: AssetPackageQuery[];
  } = {},
): IndexedAsset {
  const name = extra.name ?? path.split("/").pop()!.split(".")[0]!;
  return {
    rootId: extra.rootId ?? "project",
    path,
    ...(extra.placeholder ? { placeholder: true } : {}),
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      chunks: [], dependencies: extra.dependencies ?? [], engineVersion: "0", guid: extra.guid ?? `guid-${name}`, mode: "thin",
      name, parentClass: extra.parentClass ?? null, payload: {}, type, version: 1,
      ...(extra.packageQueries ? { packageQueries: extra.packageQueries } : {}),
    },
  };
}

const node = (path: string, children: FolderNode[] = []): FolderNode => ({ name: path.split("/").pop()!, path, children, assets: [] });

describe("playAssetCatalog", () => {
  const assets = [
    indexed("assets/Levels/Main.scene.hasset", "Scene", { dependencies: ["guid-Hero"] }),
    indexed("assets/Levels/Loot.scene.hasset", "Scene", { packageQueries: [{ folders: ["assets/Spare"], recursive: false }] }),
    indexed("assets/Levels/Bonus.scene.hasset", "Scene", { dependencies: ["guid-Gem"] }),
    indexed("assets/Hero.class.hasset", "Class", { parentClass: "Actor", dependencies: ["guid-hero-tex"] }),
    indexed("assets/Hero.texture.hasset", "Texture", { guid: "guid-hero-tex" }),
    indexed("assets/Gem.texture.hasset", "Texture", { guid: "guid-Gem" }),
    indexed("assets/Spare/Spare.texture.hasset", "Texture"),
    indexed("assets/Tools/Tool.class.hasset", "Class", { parentClass: "EditorUtilityObject" }),
    indexed("assets/Unused.texture.hasset", "Texture"),
    indexed("plugins/On/assets/Prop.class.hasset", "Class", { parentClass: "Actor", rootId: "plugin:on" }),
    indexed("__unresolved__/guid-Gone", "Unresolved", { placeholder: true }),
  ];
  const registry = { list: () => assets, listRoots: () => [{ id: "project" }, { id: "plugin:on" }] } as unknown as Pick<AssetRegistry, "list" | "listRoots">;
  const guids = (settings: Parameters<typeof normalizeProjectSettings>[0], sceneGuid: string) =>
    playAssetCatalog({ registry, settings: normalizeProjectSettings(settings), sceneGuid }).assetCatalog.map((entry) => entry.guid).sort();

  it("lists what an export from the same settings would ship, plus the Scene Play starts from", () => {
    expect(guids({ startupSceneGuid: "guid-Main" }, "guid-Main")).toEqual(["guid-Hero", "guid-Main", "guid-hero-tex"]);
    expect(guids({ startupSceneGuid: "guid-Main" }, "guid-Bonus")).toEqual(["guid-Bonus", "guid-Gem", "guid-Hero", "guid-Main", "guid-hero-tex"]);
    expect(guids({}, "guid-Bonus")).toEqual(["guid-Bonus", "guid-Gem"]);
  });

  it("adds Always Package Folders but never editor-only or disabled plugin assets", () => {
    expect(
      guids({ startupSceneGuid: "guid-Main", alwaysPackageFolders: ["assets/Spare", "assets/Tools", "plugins/On/assets", "plugins/Off/assets"] }, "guid-Main"),
    ).toEqual(["guid-Hero", "guid-Main", "guid-Prop", "guid-Spare", "guid-hero-tex"]);
  });

  it("describes each asset by its storage path and class id", () => {
    const hero = playAssetCatalog({ registry, settings: normalizeProjectSettings({ startupSceneGuid: "guid-Main" }), sceneGuid: "guid-Main" })
      .assetCatalog.find((entry) => entry.guid === "guid-Hero");
    expect(hero).toEqual({
      guid: "guid-Hero", name: "Hero", type: "Class", path: "assets/Hero.class.hasset", classId: "Hero", parentClass: "Actor",
      dependencies: ["guid-hero-tex"], requiredDependencies: [],
    });
  });

  it("adds what a literal Asset Registry query matches, from the saved header or an open document's working copy", () => {
    expect(guids({ startupSceneGuid: "guid-Loot" }, "guid-Loot")).toEqual(["guid-Loot", "guid-Spare"]);
    // Main's working copy, not yet saved, gained a Get Assets by Path on assets/Spare.
    const working = collectAssetDependencyMetadata("Scene", { actors: [], script: { edges: [], nodes: [
      { id: "query", type: "assetRegistry.getAssetsByPath", data: { "default:folder": "assets/Spare" } },
    ] } });
    const listed = playAssetCatalog({
      registry, settings: normalizeProjectSettings({ startupSceneGuid: "guid-Main" }), sceneGuid: "guid-Main",
      documentOverrides: new Map([["guid-Main", { metadata: working }]]),
    });
    expect(listed.assetCatalog.map((entry) => entry.guid).sort()).toEqual(["guid-Main", "guid-Spare"]);
  });

  it("lists no Model that is only an asset's preview, as a game would not hold it", () => {
    const look = collectAssetDependencyMetadata("Material", { nodes: [], edges: [], preview: { mesh: "custom", customMeshGuid: "statue" } });
    const scene = (dependencies: string[]) => ({ ...indexed("assets/Yard.scene.hasset", "Scene", { dependencies }) });
    const material = indexed("assets/Marble.material.hasset", "Material", { guid: "marble" });
    const listed = (saved: Partial<IndexedAsset["header"]>, dependencies: string[], documentOverrides?: Parameters<typeof playAssetCatalog>[0]["documentOverrides"]) => {
      const project = [scene(dependencies), { ...material, header: { ...material.header, ...saved } }, indexed("assets/Statue.model.hasset", "Model", { guid: "statue" })];
      const { assetCatalog, unpackagedAssetCatalog } = playAssetCatalog({
        registry: { list: () => project, listRoots: () => [{ id: "project" }] } as unknown as Pick<AssetRegistry, "list" | "listRoots">,
        settings: normalizeProjectSettings({ startupSceneGuid: "guid-Yard" }), sceneGuid: "guid-Yard", documentOverrides,
      });
      return { held: assetCatalog.map((entry) => entry.guid).sort(), left: unpackagedAssetCatalog.map((entry) => entry.guid),
        marble: assetCatalog.find((entry) => entry.guid === "marble")?.dependencies };
    };
    expect(listed(look, ["marble"])).toEqual({ held: ["guid-Yard", "marble"], left: ["statue"], marble: [] });
    // One the Scene places too is in the game, and the Material still does not use it.
    expect(listed(look, ["marble", "statue"])).toEqual({ held: ["guid-Yard", "marble", "statue"], left: [], marble: [] });
    // A preview chosen in an open Material that is not saved yet.
    expect(listed({}, ["marble"], new Map([["marble", { metadata: look }]]))).toEqual({ held: ["guid-Yard", "marble"], left: ["statue"], marble: [] });
  });

  it("lists the project's other assets as unpackaged, leaving out editor-only assets and placeholders", () => {
    const { unpackagedAssetCatalog } = playAssetCatalog({ registry, settings: normalizeProjectSettings({ startupSceneGuid: "guid-Main" }), sceneGuid: "guid-Main" });
    expect(unpackagedAssetCatalog.map((entry) => entry.guid).sort()).toEqual(
      ["guid-Bonus", "guid-Gem", "guid-Loot", "guid-Prop", "guid-Spare", "guid-Unused"],
    );
  });

  it("lists nothing when no Scene can start", () => {
    expect(guids({}, "missing")).toEqual([]);
  });
});

describe("createRegistryCatalogSource", () => {
  function fakeRegistry(assets: IndexedAsset[]) {
    const registry = {
      generation: 1,
      list: () => assets,
      listRoots: () => [{ id: "project" }],
      folderTree: () => node("assets", [node("assets/Empty"), node("assets/Weapons")]),
    };
    return registry as typeof registry & Pick<AssetRegistry, "list" | "listRoots" | "generation" | "folderTree">;
  }

  it("lists every registry asset, including editor-only ones, and the empty folders", () => {
    const registry = fakeRegistry([
      indexed("assets/Weapons/Rifle.class.hasset", "Class", { parentClass: "Actor" }),
      indexed("assets/Tools/Tool.class.hasset", "Class", { parentClass: "EditorUtilityObject" }),
      indexed("__unresolved__/guid-Gone", "Unresolved", { placeholder: true }),
    ]);
    const catalog = createRegistryCatalogSource(() => registry)()!;
    expect(catalog.getAssetsByClass("EditorUtilityObject", true, "", true).map((asset) => asset.Class)).toEqual(["Tool"]);
    expect(catalog.hasAsset("guid-Gone")).toBe(false);
    expect(catalog.getSubFolders("assets", false)).toEqual(["assets/Empty", "assets/Tools", "assets/Weapons"]);
  });

  it("keeps one catalog until the registry changes, then reflects the change", () => {
    const assets = [indexed("assets/A.texture.hasset", "Texture")];
    const registry = fakeRegistry(assets);
    const source = createRegistryCatalogSource(() => registry);
    const first = source()!;
    expect(source()).toBe(first);
    assets.push(indexed("assets/B.texture.hasset", "Texture"));
    expect(source()).toBe(first);
    registry.generation += 1;
    const second = source()!;
    expect(second).not.toBe(first);
    expect(second.getAssetsByType("Texture", "", true)).toHaveLength(2);
  });

  it("follows a different registry even at the same generation, and reports none without one", () => {
    let current: ReturnType<typeof fakeRegistry> | null = fakeRegistry([indexed("assets/A.texture.hasset", "Texture")]);
    const source = createRegistryCatalogSource(() => current);
    const first = source()!;
    current = fakeRegistry([indexed("assets/B.texture.hasset", "Texture")]);
    expect(source()!.hasAsset("guid-B")).toBe(true);
    expect(source()!.hasAsset("guid-A")).toBe(false);
    expect(first.hasAsset("guid-A")).toBe(true);
    current = null;
    expect(source()).toBeNull();
  });
});
