import { describe, expect, it } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import { AssetRegistry, createDefaultMigrationRegistry, encodeAssetDocument, projectContentRoot } from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import type { ExtensionAssetTypeDescriptor } from "./extension-asset-types";
import { createDefaultWaterDefinition, createSceneStreamingActor, labelFromPath, type SerializedGraph, type SerializedScene } from "@haptic/core";
import { mergedPrefabComponentsForClass } from "./prefab-instance-sync";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { createDefaultMaterialDocument, createWaterMaterialDocument } from "@haptic/shader-graph";
import {
  PARTICLE_OUTPUT_NODE_TYPE,
  normalizeParticleGraphDocument,
  validateParticleGraphDocument,
} from "@haptic/particle-graph";
import {
  CREATABLE_ASSET_TYPES,
  CREATABLE_ASSET_TYPE_GROUPS,
  buildParentClassTreeRows,
  isContentBrowserEmptyGridDoubleClickTarget,
  buildNewAssetResult,
  classDocumentShowsPrefab,
  contentBrowserSelectionMoves,
  contentBrowserTreeDropMoves,
  filterAssets,
  sortAssets,
  sortChildFolders,
  flattenContentBrowserForest,
  flattenFolderTree,
  withAutoCollapsedNestedFolders,
  filterFolderTreeRows,
  isFolderNameTaken,
  contentBrowserDeleteListNames,
  contentBrowserDeletingGuids,
  lastSceneClassDeleteLines,
  isFolderTreeRoot,
  takenNewAssetName,
  isRenameNameTaken,
  contentBrowserContextActions,
  buildMaterialInstanceAssetResult,
  buildSheetSpriteAnimationAssetResult,
  buildSpriteAnimationAssetResult,
  sheetAnimationCell,
  buildTilesetAssetResult,
  spriteAnimationNameFor,
  canRetargetSelectedAssets,
  guidsOutsideSelectedFolders,
  rootSelectedFolderPaths,
  newAssetFileName,
  remapPathAfterFolderMove,
  visualForIndexedAsset,
  materialAssetDependencies,
  isMaterialSamplerTextureAsset,
  materialPickerEntries,
  materialDomainsFromAssets,
  filterInspectorPinPickerAssets,
  classIdFromClassAsset,
  classParentLookup,
  toggleAllContentBrowserTiles,
  applyContentBrowserTreeSelect,
  applyContentBrowserTileSelect,
  runWithContentBrowserImportBusy,
  type ContentBrowserTreeRow,
} from "./content-browser-helpers";
import { assetHeaderDependencies, assetHeaderDependencyMetadata } from "./asset-header-dependencies";
import { ENGINE_BASE_CLASSES } from "@haptic/object-model";
import { registryClassParentLookup } from "./class-asset-lookup";
import { contentBrowserMoveFromDrop, isValidMoveDestination } from "./content-browser-moves";
import { exclusiveSelectAsset, exclusiveSelectFolder } from "./content-browser-selection";
import { collectFolderGuids, flattenContentBrowserTree, listChildFolders } from "./content-browser-tree";
import { materialHeaderMeta } from "./material-asset-filters";
import { engineParentOf, resolveTypeVisual } from "@haptic/editor-kit";

const shown = (path: string, name: string, type: string) => ({ path, header: { name, type } });

it("refuses a Rename to a name another asset of the same type in the folder shows, in any case", () => {
  const assets = [
    shown("assets/Hero.class.hasset", "Hero", "Class"),
    shown("assets/Hero_Unicode.class.hasset", "Hero 🤖 Ünïcødé", "Class"),
    shown("assets/Villain.material.hasset", "Villain", "Material"),
  ];
  expect(isRenameNameTaken(assets, assets[0]!, "hero 🤖 ünïcødé")).toBe(true);
  // Its own name, in another case, is free to it.
  expect(isRenameNameTaken(assets, assets[0]!, "HERO")).toBe(false);
  // Another type's name and a file stem nobody shows are free.
  expect(isRenameNameTaken(assets, assets[0]!, "Villain")).toBe(false);
  expect(isRenameNameTaken(assets, assets[0]!, "Hero_Unicode")).toBe(false);
  expect(isRenameNameTaken(assets, assets[0]!, "Hero/Villain")).toBe(false);
});

it("admits material sampler textures without admitting environment cubes, and the cubes alone where a cube is read", () => {
  expect(isMaterialSamplerTextureAsset({ type: "RenderTargetTexture" })).toBe(true);
  expect(isMaterialSamplerTextureAsset({ type: "Texture", payload: { dimension: "cube", container: "env" } })).toBe(false);
  expect(isMaterialSamplerTextureAsset({ type: "Texture", payload: {} })).toBe(true);
  expect(isMaterialSamplerTextureAsset({ type: "RenderTargetTexture" }, true)).toBe(false);
  expect(isMaterialSamplerTextureAsset({ type: "Texture", payload: { dimension: "cube", container: "env" } }, true)).toBe(true);
  expect(isMaterialSamplerTextureAsset({ type: "Texture", payload: {} }, true)).toBe(false);
  expect(isMaterialSamplerTextureAsset({ type: "Material", payload: { dimension: "cube", container: "env" } }, true)).toBe(false);
});

it("creates a Scene Streaming subclass with an authorable target and attached name marker", () => {
  const result = buildNewAssetResult({ type: "Class", name: "Room", guid: "room-class", parentClass: "SceneStreamingActor" });
  expect(result.parentClass).toBe("SceneStreamingActor");
  expect(result.payload?.components).toEqual([
    expect.objectContaining({ id: "prefab-scene-streaming", classId: "SceneStreamingComponent", properties: expect.objectContaining({ sceneGuid: "", sceneName: "" }) }),
    expect.objectContaining({ classId: "Text3DComponent", parentId: "prefab-scene-streaming", properties: expect.objectContaining({ text: "Unassigned Scene", editorOnly: true }) }),
  ]);
});

function asset(
  overrides: Partial<IndexedAsset["header"]> & {
    path?: string;
    guid?: string;
    type?: string;
    name?: string;
    mtime?: number | null;
  },
): IndexedAsset {
  return {
    rootId: "project",
    path: overrides.path ?? "assets/tex.hasset",
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: overrides.guid ?? "guid-1",
      type: overrides.type ?? "Texture",
      name: overrides.name ?? "tex",
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      parentClass: overrides.parentClass ?? null,
      payload: overrides.payload ?? {},
      chunks: [],
    },
    mtime: overrides.mtime,
  };
}

const multiMoveTree = {
  name: "assets",
  path: "assets",
  assets: ["hero-guid", "villain-guid"],
  children: [
    {
      name: "textures",
      path: "assets/textures",
      assets: ["dirt-guid"],
      children: [
        {
          name: "ui",
          path: "assets/textures/ui",
          assets: ["icon-guid"],
          children: [],
        },
      ],
    },
    {
      name: "fx",
      path: "assets/fx",
      assets: [],
      children: [],
    },
  ],
};

const multiMoveAssets = [
  asset({ guid: "hero-guid", name: "hero", path: "assets/hero.hasset" }),
  asset({
    guid: "villain-guid",
    name: "villain",
    path: "assets/villain.hasset",
  }),
  asset({
    guid: "dirt-guid",
    name: "dirt",
    path: "assets/textures/dirt.hasset",
  }),
  asset({
    guid: "icon-guid",
    name: "icon",
    path: "assets/textures/ui/icon.hasset",
  }),
];

describe("content-browser-helpers", () => {
  it("filters by search, type, and folder guids", () => {
    const items = [
      asset({ guid: "a", name: "Hero", type: "Texture", path: "assets/a.hasset" }),
      asset({ guid: "b", name: "Main", type: "Scene", path: "assets/main.scene.hasset" }),
    ];

    // Words match in any order, across the name, path and type.
    const found = (search: string) => filterAssets(items, { folderGuids: null, typeFilters: null, search }).map(({ header }) => header.guid);
    expect([found("texture hero"), found("scene main"), found("scene hero")]).toEqual([["a"], ["b"], []]);

    expect(
      filterAssets(items, {
        folderGuids: new Set(["a"]),
        typeFilters: null,
        search: "",
      }),
    ).toHaveLength(1);

    expect(
      filterAssets(items, {
        folderGuids: null,
        typeFilters: ["Scene"],
        search: "",
      }),
    ).toHaveLength(1);

    expect(
      filterAssets(items, {
        folderGuids: null,
        typeFilters: ["Scene", "Texture"],
        search: "",
      }),
    ).toHaveLength(2);

    expect(
      filterAssets(items, {
        folderGuids: null,
        typeFilters: [],
        search: "",
      }),
    ).toHaveLength(2);

    expect(
      filterAssets(items, {
        folderGuids: null,
        typeFilters: null,
        search: "hero",
      }),
    ).toHaveLength(1);
  });

  it("matches search across name, path, and type", () => {
    // Each needle occurs in exactly one field, so every field is checked.
    const item = asset({ name: "Crate", type: "Model", path: "assets/props/box.hasset" });
    const search = (query: string) => filterAssets([item], { folderGuids: null, typeFilters: null, search: query });
    expect(search("crate")).toHaveLength(1);
    expect(search("props")).toHaveLength(1);
    expect(search("model")).toHaveLength(1);
    expect(search("missing")).toHaveLength(0);
  });

  it("sorts assets by name case-insensitively", () => {
    const zebra = asset({ guid: "z", name: "Zebra.Texture" });
    const alpha = asset({ guid: "a", name: "alpha" });
    const beta = asset({ guid: "b", name: "Beta" });
    const items = [zebra, alpha, beta];

    expect(sortAssets(items, "name-asc").map((item) => item.header.guid)).toEqual([
      "a",
      "b",
      "z",
    ]);
    expect(sortAssets(items, "name-desc").map((item) => item.header.guid)).toEqual([
      "z",
      "b",
      "a",
    ]);
    expect(items.map((item) => item.header.guid)).toEqual(["z", "a", "b"]);
  });

  it("counts numbers in names, of assets and folders, as Create Animation orders its frames", () => {
    const run = (n: number) => asset({ guid: `r${n}`, name: `Run_${n}` });
    expect(sortAssets([run(10), run(2), run(1)], "name-asc").map((item) => item.header.name)).toEqual(["Run_1", "Run_2", "Run_10"]);
    expect(sortAssets([run(2), run(10), run(1)], "name-desc").map((item) => item.header.name)).toEqual(["Run_10", "Run_2", "Run_1"]);
    expect(sortChildFolders([{ name: "Level 12" }, { name: "Level 3" }], "name-asc").map((folder) => folder.name)).toEqual(["Level 3", "Level 12"]);
  });

  it("sorts and finds assets by the type their tile shows", () => {
    const shown: Record<string, string> = { hero: "Actor", flame: "Basic Particle Emitter", rock: "Material" };
    const items = [
      asset({ guid: "rock", name: "Rock", type: "Material" }),
      asset({ guid: "flame", name: "Flame", type: "ParticleEmitter" }),
      asset({ guid: "hero", name: "Hero", type: "Class" }),
    ];
    const typeName = (item: IndexedAsset) => shown[item.header.guid]!;
    expect(sortAssets(items, "type-asc", typeName).map((item) => item.header.guid)).toEqual(["hero", "flame", "rock"]);
    expect(filterAssets(items, { folderGuids: null, typeFilters: null, search: "actor", typeName }).map((item) => item.header.guid)).toEqual(["hero"]);
    // Its kind goes with its parent: the next search reads the new one.
    shown.hero = "Component";
    expect(filterAssets(items, { folderGuids: null, typeFilters: null, search: "actor", typeName })).toEqual([]);
  });

  it("sorts assets by type then name", () => {
    const sceneB = asset({ guid: "sb", name: "Beta", type: "Scene" });
    const texture = asset({ guid: "t", name: "Alpha", type: "Texture" });
    const sceneA = asset({ guid: "sa", name: "Alpha", type: "Scene" });

    expect(
      sortAssets([sceneB, texture, sceneA], "type-asc").map((item) => item.header.guid),
    ).toEqual(["sa", "sb", "t"]);
    expect(
      sortAssets([sceneB, texture, sceneA], "type-desc").map((item) => item.header.guid),
    ).toEqual(["t", "sa", "sb"]);
  });

  it("sorts assets by mtime and treats missing mtime as oldest", () => {
    const newest = asset({ guid: "n", name: "New", mtime: 300 });
    const older = asset({ guid: "o", name: "Old", mtime: 100 });
    const unknown = asset({ guid: "u", name: "Unknown", mtime: null });
    const missing = asset({ guid: "m", name: "Missing" });

    expect(
      sortAssets([newest, unknown, older, missing], "date-desc").map(
        (item) => item.header.guid,
      ),
    ).toEqual(["n", "o", "m", "u"]);
    expect(
      sortAssets([newest, unknown, older, missing], "date-asc").map(
        (item) => item.header.guid,
      ),
    ).toEqual(["m", "u", "o", "n"]);
  });

  it("breaks remaining sort ties with guid", () => {
    const first = asset({ guid: "aaa", name: "Same", type: "Scene", mtime: 10 });
    const second = asset({ guid: "zzz", name: "Same", type: "Scene", mtime: 10 });

    expect(sortAssets([second, first], "name-asc").map((item) => item.header.guid)).toEqual([
      "aaa",
      "zzz",
    ]);
    expect(sortAssets([second, first], "type-asc").map((item) => item.header.guid)).toEqual([
      "aaa",
      "zzz",
    ]);
    expect(sortAssets([second, first], "date-asc").map((item) => item.header.guid)).toEqual([
      "aaa",
      "zzz",
    ]);
  });

  it("sorts folder tiles by name only in name modes", () => {
    const folders = [
      { name: "Zed", path: "assets/Zed" },
      { name: "alpha", path: "assets/alpha" },
      { name: "Beta", path: "assets/Beta" },
    ];

    expect(sortChildFolders(folders, "name-asc").map((folder) => folder.name)).toEqual([
      "alpha",
      "Beta",
      "Zed",
    ]);
    expect(sortChildFolders(folders, "name-desc").map((folder) => folder.name)).toEqual([
      "Zed",
      "Beta",
      "alpha",
    ]);
    expect(sortChildFolders(folders, "type-desc").map((folder) => folder.name)).toEqual([
      "alpha",
      "Beta",
      "Zed",
    ]);
    expect(sortChildFolders(folders, "date-desc").map((folder) => folder.name)).toEqual([
      "alpha",
      "Beta",
      "Zed",
    ]);
    expect(folders.map((folder) => folder.name)).toEqual(["Zed", "alpha", "Beta"]);
  });

  it("collects only direct children unless the folder is recursive", () => {
    const tree = {
      path: "assets",
      assets: ["root"],
      children: [
        {
          path: "assets/textures",
          assets: ["child"],
          children: [
            {
              path: "assets/textures/ui",
              assets: ["nested"],
              children: [],
            },
          ],
        },
      ],
    };
    expect([...collectFolderGuids("assets/textures", tree)]).toEqual(["child"]);
    expect([...collectFolderGuids("assets", tree)]).toEqual(["root"]);
    expect([
      ...collectFolderGuids("assets/textures", tree, { recursive: true }),
    ]).toEqual(["child", "nested"]);
    expect(
      [...collectFolderGuids("assets", tree, { recursive: true })].sort(),
    ).toEqual(["child", "nested", "root"].sort());
  });

  it("lists only direct child folders of a path", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: [],
      children: [
        {
          name: "textures",
          path: "assets/textures",
          assets: [],
          children: [
            {
              name: "ui",
              path: "assets/textures/ui",
              assets: [],
              children: [],
            },
          ],
        },
        {
          name: "fx",
          path: "assets/fx",
          assets: [],
          children: [],
        },
      ],
    };
    expect(listChildFolders(tree, "assets")).toEqual([
      { name: "textures", path: "assets/textures" },
      { name: "fx", path: "assets/fx" },
    ]);
    expect(listChildFolders(tree, "assets/textures")).toEqual([
      { name: "ui", path: "assets/textures/ui" },
    ]);
    expect(listChildFolders(tree, "assets/missing")).toEqual([]);
  });

  it("flattens folders first then assets under each parent", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: ["hero-guid"],
      children: [
        {
          name: "textures",
          path: "assets/textures",
          assets: ["dirt-guid"],
          children: [
            {
              name: "ui",
              path: "assets/textures/ui",
              assets: ["icon-guid"],
              children: [],
            },
          ],
        },
      ],
    };
    const assets = [
      asset({
        guid: "hero-guid",
        name: "hero",
        path: "assets/hero.hasset",
      }),
      asset({
        guid: "dirt-guid",
        name: "dirt",
        path: "assets/textures/dirt.hasset",
      }),
      asset({
        guid: "icon-guid",
        name: "icon",
        path: "assets/textures/ui/icon.hasset",
      }),
    ];
    const rows = flattenContentBrowserTree(tree, assets);
    expect(rows.map((row) => ({ id: row.id, kind: row.kind, depth: row.depth }))).toEqual([
      { id: "assets", kind: "folder", depth: 0 },
      { id: "assets/textures", kind: "folder", depth: 1 },
      { id: "assets/textures/ui", kind: "folder", depth: 2 },
      { id: "assets/textures/ui/icon.hasset", kind: "asset", depth: 3 },
      { id: "assets/textures/dirt.hasset", kind: "asset", depth: 2 },
      { id: "assets/hero.hasset", kind: "asset", depth: 1 },
    ]);
    expect(rows[0]).toMatchObject({
      hasChildren: true,
      expanded: true,
      // The project's own folder, by the name the breadcrumbs and pickers give it.
      label: "Content",
    });
    expect(rows.find((row) => row.id === "assets/hero.hasset")).toMatchObject({
      kind: "asset",
      guid: "hero-guid",
      label: "hero",
      hasChildren: false,
    });
    const collapsed = flattenContentBrowserTree(
      tree,
      assets,
      new Set(["assets/textures"]),
    );
    expect(collapsed.map((row) => row.id)).toEqual([
      "assets",
      "assets/textures",
      "assets/hero.hasset",
    ]);
    expect(collapsed[1]).toMatchObject({
      hasChildren: true,
      expanded: false,
    });
  });

  it("auto-collapses nested folders so a Mannequin pack does not hide root assets", () => {
    const trees = [
      {
        name: "assets",
        path: "assets",
        assets: ["scene-guid"],
        children: [
          {
            name: "Mannequin",
            path: "assets/Mannequin",
            assets: ["idle-guid"],
            children: [],
          },
        ],
      },
      {
        name: "starter-content",
        path: "plugins/starter-content",
        assets: [],
        children: [
          {
            name: "assets",
            path: "plugins/starter-content/assets",
            assets: ["starter-guid"],
            children: [],
          },
        ],
      },
    ];
    const collapsed = withAutoCollapsedNestedFolders(new Set(), trees, new Set());
    const assets = [
      asset({
        guid: "scene-guid",
        name: "main",
        path: "assets/main.scene.hasset",
        type: "Scene",
      }),
      asset({
        guid: "idle-guid",
        name: "idle",
        path: "assets/Mannequin/mannequin_idle.hasset",
        type: "Animation",
      }),
      asset({
        guid: "starter-guid",
        name: "StarterActor",
        path: "plugins/starter-content/assets/StarterActor.class.hasset",
        type: "Class",
      }),
    ];
    const rows = flattenContentBrowserForest(trees, assets, collapsed);
    expect(rows.map((row) => row.id)).toEqual([
      "assets",
      "assets/Mannequin",
      "assets/main.scene.hasset",
      "plugins/starter-content",
      "plugins/starter-content/assets",
    ]);
    expect(collapsed.has("assets/Mannequin")).toBe(true);
    const userExpanded = withAutoCollapsedNestedFolders(
      new Set(),
      trees,
      new Set(["assets/Mannequin"]),
    );
    expect(userExpanded.has("assets/Mannequin")).toBe(false);
    const userCollapsed = withAutoCollapsedNestedFolders(
      new Set(["assets/Mannequin"]),
      trees,
      new Set(["assets/Mannequin"]),
    );
    expect(userCollapsed.has("assets/Mannequin")).toBe(true);
  });

  it("treats a folder with only assets as having children", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: ["hero-guid"],
      children: [],
    };
    const rows = flattenContentBrowserTree(tree, [
      asset({ guid: "hero-guid", name: "hero", path: "assets/hero.hasset" }),
    ]);
    expect(rows[0]?.hasChildren).toBe(true);
  });

  it("resolves a tree drop onto a folder or an asset parent", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: ["hero-guid"],
      children: [
        {
          name: "textures",
          path: "assets/textures",
          assets: ["dirt-guid"],
          children: [],
        },
        {
          name: "fx",
          path: "assets/fx",
          assets: [],
          children: [],
        },
      ],
    };
    const rows = flattenContentBrowserTree(tree, [
      asset({ guid: "hero-guid", name: "hero", path: "assets/hero.hasset" }),
      asset({
        guid: "dirt-guid",
        name: "dirt",
        path: "assets/textures/dirt.hasset",
      }),
    ]);
    expect(
      contentBrowserMoveFromDrop("assets/hero.hasset", "assets/textures", rows),
    ).toEqual({
      kind: "asset",
      sourcePath: "assets",
      destinationPath: "assets/textures",
      id: "assets/hero.hasset",
      guid: "hero-guid",
    });
    expect(
      contentBrowserMoveFromDrop(
        "assets/hero.hasset",
        "assets/textures/dirt.hasset",
        rows,
      ),
    ).toEqual({
      kind: "asset",
      sourcePath: "assets",
      destinationPath: "assets/textures",
      id: "assets/hero.hasset",
      guid: "hero-guid",
    });
    expect(contentBrowserMoveFromDrop("assets/textures", "assets/fx", rows)).toEqual({
      kind: "folder",
      sourcePath: "assets/textures",
      destinationPath: "assets/fx",
      id: "assets/textures",
    });
    expect(
      contentBrowserMoveFromDrop(
        "assets/textures/dirt.hasset",
        "assets/fx",
        rows,
        undefined,
        "before",
      ),
    ).toEqual({
      kind: "asset",
      sourcePath: "assets/textures",
      destinationPath: "assets",
      id: "assets/textures/dirt.hasset",
      guid: "dirt-guid",
    });
  });

  it("rejects illegal tree drops including dragging the assets root", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: ["hero-guid"],
      children: [
        {
          name: "textures",
          path: "assets/textures",
          assets: [],
          children: [
            {
              name: "ui",
              path: "assets/textures/ui",
              assets: [],
              children: [],
            },
          ],
        },
      ],
    };
    const rows = flattenContentBrowserTree(tree, [
      asset({ guid: "hero-guid", name: "hero", path: "assets/hero.hasset" }),
    ]);
    expect(contentBrowserMoveFromDrop("assets", "assets/textures", rows)).toBeNull();
    expect(contentBrowserMoveFromDrop("assets/textures", "assets", rows)).toBeNull();
    expect(
      contentBrowserMoveFromDrop("assets/textures", "assets/textures/ui", rows),
    ).toBeNull();
    expect(
      contentBrowserMoveFromDrop("assets/hero.hasset", "assets", rows),
    ).toBeNull();
    expect(
      contentBrowserMoveFromDrop("assets/hero.hasset", null, rows),
    ).toBeNull();
    expect(contentBrowserMoveFromDrop("missing", "assets/textures", rows)).toBeNull();
  });

  it("moves every selected sibling asset when one of them is dragged", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/hero.hasset",
        targetId: "assets/textures",
        rows,
        selectedGuids: new Set(["hero-guid", "villain-guid"]),
        selectedFolderPaths: new Set(),
      }),
    ).toEqual([
      {
        kind: "asset",
        sourcePath: "assets",
        destinationPath: "assets/textures",
        id: "assets/hero.hasset",
        guid: "hero-guid",
      },
      {
        kind: "asset",
        sourcePath: "assets",
        destinationPath: "assets/textures",
        id: "assets/villain.hasset",
        guid: "villain-guid",
      },
    ]);
  });

  it("moves only the folder when a selected child asset is also selected", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/textures",
        targetId: "assets/fx",
        rows,
        selectedGuids: new Set(["dirt-guid"]),
        selectedFolderPaths: new Set(["assets/textures"]),
      }),
    ).toEqual([
      {
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/fx",
        id: "assets/textures",
      },
    ]);
  });

  it("collapses nested selected folders to the ancestor on drop", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/textures/ui",
        targetId: "assets/fx",
        rows,
        selectedGuids: new Set(),
        selectedFolderPaths: new Set(["assets/textures", "assets/textures/ui"]),
      }),
    ).toEqual([
      {
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/fx",
        id: "assets/textures",
      },
    ]);
  });

  it("moves only the dragged row when it is not in the selection", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/textures/dirt.hasset",
        targetId: "assets/fx",
        rows,
        selectedGuids: new Set(["hero-guid"]),
        selectedFolderPaths: new Set(["assets/textures"]),
      }),
    ).toEqual([
      {
        kind: "asset",
        sourcePath: "assets/textures",
        destinationPath: "assets/fx",
        id: "assets/textures/dirt.hasset",
        guid: "dirt-guid",
      },
    ]);
  });

  it("drops onto a selected sibling folder by moving the rest into it", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/textures",
        targetId: "assets/fx",
        rows,
        selectedGuids: new Set(["hero-guid"]),
        selectedFolderPaths: new Set(["assets/textures", "assets/fx"]),
      }),
    ).toEqual([
      {
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/fx",
        id: "assets/textures",
      },
      {
        kind: "asset",
        sourcePath: "assets",
        destinationPath: "assets/fx",
        id: "assets/hero.hasset",
        guid: "hero-guid",
      },
    ]);
  });

  it("rejects dropping a selected folder onto its own descendant", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/textures",
        targetId: "assets/textures/ui",
        rows,
        selectedGuids: new Set(["hero-guid"]),
        selectedFolderPaths: new Set(["assets/textures"]),
      }),
    ).toEqual([]);
  });

  it("drops selected items from a writable plugin into the project, but leaves read-only plugin items where they are", () => {
    const lamp = asset({ guid: "lamp-guid", name: "lamp", path: "plugins/tools/assets/lamp.hasset" });
    const rows = [
      ...flattenContentBrowserTree(multiMoveTree, multiMoveAssets),
      ...flattenContentBrowserTree({ name: "assets", path: "plugins/tools/assets", assets: ["lamp-guid"], children: [] }, [lamp]),
    ];
    const drop = (readOnlyRootPaths: string[]) => contentBrowserTreeDropMoves({
      dragId: "assets/hero.hasset",
      targetId: "assets/textures",
      rows,
      selectedGuids: new Set(["hero-guid", "lamp-guid"]),
      selectedFolderPaths: new Set(),
      rootPaths: ["assets", "plugins/tools/assets"],
      readOnlyRootPaths,
    });
    const hero = {
      kind: "asset",
      sourcePath: "assets",
      destinationPath: "assets/textures",
      id: "assets/hero.hasset",
      guid: "hero-guid",
    };
    expect(drop([])).toEqual([hero, {
      kind: "asset",
      sourcePath: "plugins/tools/assets",
      destinationPath: "assets/textures",
      id: "plugins/tools/assets/lamp.hasset",
      guid: "lamp-guid",
    }]);
    expect(drop(["plugins/tools/assets"])).toEqual([hero]);
  });

  it("drops a project row into a writable plugin folder or root, never into read-only content", () => {
    const pluginTree = { name: "assets", path: "plugins/tools/assets", assets: [], children: [
      { name: "Props", path: "plugins/tools/assets/Props", assets: [], children: [] },
    ] };
    const rows = [
      ...flattenContentBrowserTree(multiMoveTree, multiMoveAssets),
      ...flattenContentBrowserTree(pluginTree, []),
    ];
    const rootPaths = ["assets", "plugins/tools/assets"];
    const drop = (targetId: string, placement: "into" | "after", readOnlyRootPaths: string[] = []) =>
      contentBrowserMoveFromDrop("assets/textures", targetId, rows, rootPaths, placement, readOnlyRootPaths);
    expect(drop("plugins/tools/assets/Props", "into")).toEqual({
      kind: "folder", sourcePath: "assets/textures", destinationPath: "plugins/tools/assets/Props", id: "assets/textures",
    });
    expect(drop("plugins/tools/assets", "after")?.destinationPath).toBe("plugins/tools/assets");
    expect(drop("plugins/tools/assets/Props", "into", ["plugins/tools/assets"])).toBeNull();
  });

  it("still moves other selected items when the dragged row is already in the destination", () => {
    const rows = flattenContentBrowserTree(multiMoveTree, multiMoveAssets);
    expect(
      contentBrowserTreeDropMoves({
        dragId: "assets/textures/dirt.hasset",
        targetId: "assets/textures",
        rows,
        selectedGuids: new Set(["dirt-guid", "hero-guid"]),
        selectedFolderPaths: new Set(),
      }),
    ).toEqual([
      {
        kind: "asset",
        sourcePath: "assets",
        destinationPath: "assets/textures",
        id: "assets/hero.hasset",
        guid: "hero-guid",
      },
    ]);
  });

  it("flattens a folder tree for the Move picker", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: [],
      children: [
        {
          name: "textures",
          path: "assets/textures",
          assets: [],
          children: [
            {
              name: "ui",
              path: "assets/textures/ui",
              assets: [],
              children: [],
            },
          ],
        },
      ],
    };
    const rows = flattenFolderTree(tree);
    expect(rows.map((row) => row.path)).toEqual([
      "assets",
      "assets/textures",
      "assets/textures/ui",
    ]);
    expect(rows[1]).toMatchObject({
      label: "textures",
      depth: 1,
      hasChildren: true,
      expanded: true,
    });
    const collapsed = flattenFolderTree(tree, new Set(["assets/textures"]));
    expect(collapsed.map((row) => row.path)).toEqual([
      "assets",
      "assets/textures",
    ]);
  });

  it("detects a New Asset name another asset of the type in the folder shows, in any case", () => {
    const assets = [
      shown("assets/main.scene.hasset", "main", "Scene"),
      shown("assets/Hero_Ship.class.hasset", "Hero Ship", "Class"),
      shown("assets/classes/hero.class.hasset", "hero", "Class"),
      shown("assets/Cafe.hasset", "Café", "Structure"),
    ];
    expect(takenNewAssetName(assets, "assets", "Scene", "Main")).toBe("main");
    expect(takenNewAssetName(assets, "assets", "Class", "hero ship")).toBe("Hero Ship");
    // The file stem is not a shown name: `Hero_Ship` is free (its file is numbered).
    expect(takenNewAssetName(assets, "assets", "Class", "Hero_Ship")).toBeNull();
    expect(takenNewAssetName(assets, "assets", "Class", "crate")).toBeNull();
    expect(takenNewAssetName(assets, "assets/classes", "Class", "HERO")).toBe("hero");
    expect(takenNewAssetName(assets, "assets/classes", "Class", "main")).toBeNull();
    // Types whose files share the plain suffix still have names of their own: an Enum may be named like a Structure.
    expect(takenNewAssetName(assets, "assets", "Structure", "café")).toBe("Café");
    expect(takenNewAssetName(assets, "assets", "Enum", "café")).toBeNull();
  });

  it("detects a folder name that already exists under the parent", () => {
    const folders = ["assets", "assets/textures", "assets/fx"];
    expect(isFolderNameTaken(folders, "assets", "textures")).toBe(true);
    expect(isFolderNameTaken(folders, "assets", "audio")).toBe(false);
    expect(isFolderNameTaken(folders, "assets/textures", "ui")).toBe(false);
  });

  it("allows copying a folder into its current parent", () => {
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets",
        operation: "copy",
      }),
    ).toBe(true);
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/textures",
        operation: "copy",
      }),
    ).toBe(false);
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/textures/ui",
        operation: "copy",
      }),
    ).toBe(false);
  });

  it("rejects a no-op asset move and accepts a different folder", () => {
    expect(
      isValidMoveDestination({
        kind: "asset",
        sourcePath: "assets/textures",
        destinationPath: "assets/textures",
      }),
    ).toBe(false);
    expect(
      isValidMoveDestination({
        kind: "asset",
        sourcePath: "assets/textures",
        destinationPath: "assets",
      }),
    ).toBe(true);
    expect(
      isValidMoveDestination({
        kind: "asset",
        sourcePath: "assets/textures",
        destinationPath: "assets/fx",
      }),
    ).toBe(true);
  });

  it("rejects moving a folder into itself, a descendant, or its current parent", () => {
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/textures",
      }),
    ).toBe(false);
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/textures/ui",
      }),
    ).toBe(false);
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets",
      }),
    ).toBe(false);
    expect(
      isValidMoveDestination({
        kind: "folder",
        sourcePath: "assets/textures",
        destinationPath: "assets/fx",
      }),
    ).toBe(true);
  });

  it("keeps matching folders and their ancestors when searching the Move tree", () => {
    const tree = {
      name: "assets",
      path: "assets",
      assets: [],
      children: [
        {
          name: "textures",
          path: "assets/textures",
          assets: [],
          children: [
            {
              name: "ui",
              path: "assets/textures/ui",
              assets: [],
              children: [],
            },
          ],
        },
        {
          name: "fx",
          path: "assets/fx",
          assets: [],
          children: [],
        },
      ],
    };
    const rows = flattenFolderTree(tree);
    expect(filterFolderTreeRows(rows, "  ").map((row) => row.path)).toEqual([
      "assets",
      "assets/textures",
      "assets/textures/ui",
      "assets/fx",
    ]);
    expect(filterFolderTreeRows(rows, "ui").map((row) => row.path)).toEqual([
      "assets",
      "assets/textures",
      "assets/textures/ui",
    ]);
    expect(filterFolderTreeRows(rows, "FX").map((row) => row.path)).toEqual([
      "assets",
      "assets/fx",
    ]);
    // The path as the pickers show it.
    expect(filterFolderTreeRows(rows, "Content/fx").map((row) => row.path)).toEqual(["assets", "assets/fx"]);
    // Every path is shown in Content, which must not match them all.
    expect(filterFolderTreeRows(rows, "ten").map((row) => row.path)).toEqual(["assets"]);
    // The words of a path in another order.
    expect(filterFolderTreeRows(rows, "ui textures").map((row) => row.path)).toEqual(["assets", "assets/textures", "assets/textures/ui"]);
  });

  it("remaps contained paths after a folder move", () => {
    expect(
      remapPathAfterFolderMove(
        "assets/textures/ui/hero.hasset",
        "assets/textures",
        "assets/fx/textures",
      ),
    ).toBe("assets/fx/textures/ui/hero.hasset");
    expect(
      remapPathAfterFolderMove(
        "assets/fx/boom.hasset",
        "assets/textures",
        "assets/fx/textures",
      ),
    ).toBe("assets/fx/boom.hasset");
    expect(
      remapPathAfterFolderMove(
        "assets/textures",
        "assets/textures",
        "assets/fx/textures",
      ),
    ).toBe("assets/fx/textures");
  });

  it("treats the registry tree root as immovable", () => {
    expect(isFolderTreeRoot("assets")).toBe(true);
    expect(isFolderTreeRoot("assets/textures")).toBe(false);
    expect(isFolderTreeRoot("content", "content")).toBe(true);
    expect(
      isFolderTreeRoot("plugins/pack/assets", [
        "assets",
        "plugins/pack/assets",
      ]),
    ).toBe(true);
    expect(
      isFolderTreeRoot("plugins/pack/assets/actors", [
        "assets",
        "plugins/pack/assets",
      ]),
    ).toBe(false);
  });

  it("resolves Class tiles to the parent engine icon", () => {
    const hero = asset({
      type: "Class",
      name: "MyHero",
      guid: "c1",
      path: "assets/my-hero.hasset",
      parentClass: "Actor",
    });
    const parentOf = classParentLookup([hero]);
    const visual = visualForIndexedAsset(hero, parentOf);
    expect(visual.colorVar).toBe("var(--asset-animation)");
    expect(visual.icon).toBe(resolveTypeVisual({ classId: "Actor" }).icon);
    expect(visual.icon).not.toBe(resolveTypeVisual({ classId: "Object" }).icon);
  });

  it("names an extension asset tile's kind by its type's title, never by its header type", () => {
    const guide = asset({ type: "extension.dialogue.speaker", name: "Guide", guid: "g1", path: "assets/Guide.hasset" });
    const speaker = { type: "extension.dialogue.speaker", title: "Speaker" } as ExtensionAssetTypeDescriptor;
    expect(visualForIndexedAsset(guide, classParentLookup([]), [speaker]).classKind).toBe("Speaker");
    // The extension is off: its type is unknown.
    expect(visualForIndexedAsset(guide, classParentLookup([])).classKind).toBe("Extension Asset");
  });

  it("parents Scene:{guid} types under engine Scene", () => {
    const parentOf = classParentLookup([]);
    expect(parentOf("Scene:scene-1")).toBe("Scene");
    expect(parentOf("Scene")).toBe("Object");
  });

  it("looks up Class parents by class id only, keeping the first Class for a shared id as the Parent Class tree does", () => {
    const assets = [
      { path: "assets/A/Rain_Weather.class.hasset", header: { type: "Class", name: "Rain_Weather", parentClass: "Actor" } },
      { path: "assets/Storm.class.hasset", header: { type: "Class", name: "Rain_Weather", parentClass: "BTTask" } },
      { path: "assets/B/Rain-Weather.class.hasset", header: { type: "Class", name: "Rain-Weather", parentClass: "GameInstance" } },
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Actor", parentClass: "GameInstance" } },
    ];
    const parentOf = classParentLookup(assets);
    expect(parentOf("Rain_Weather")).toBe("Actor");
    // A display name is not a class id, so it never replaces an engine class's parent.
    expect(parentOf("Actor")).toBe("Object");
    expect(buildParentClassTreeRows(assets).find((row) => row.id === "Rain_Weather")?.parentClassId).toBe("Actor");
  });

  it("lists a base's project Classes before its default actor classes in the parent tree", () => {
    const rows = buildParentClassTreeRows([{ path: "assets/Zeta.class.hasset", header: { type: "Class", name: "Zeta", parentClass: "Actor" } }]);
    const children = rows.filter((row) => row.parentClassId === "Actor").map((row) => row.id);
    expect(children.indexOf("Zeta")).toBeLessThan(children.indexOf("CameraActor"));
    expect(children.indexOf("SceneLayerActor")).toBeLessThan(children.indexOf("CameraActor"));
    expect(children).toContain("MeshActor");
  });

  it("answers a registry's Class parents from its current catalog after the catalog changes", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Lookup.hproject");
    await storage.mkdir("assets", true);
    await storage.writeBinary("assets/Hero.class.hasset", await encodeAssetDocument(
      { type: "Class", name: "Hero", guid: "hero", version: 1, payload: {} }, { parentClass: "Actor" },
    ));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const before = registryClassParentLookup(registry);
    expect(before("Hero")).toBe("Actor");

    await registry.renameAsset("hero", "Champion");
    const after = registryClassParentLookup(registry);
    expect(after("Champion")).toBe("Actor");
    expect(after("Hero")).toBeNull();
  });

  it("uses the file stem as the class id, or without a path the stem New Asset writes for the name", () => {
    expect(
      classIdFromClassAsset({
        path: "assets/Rain-Weather.class.hasset",
        header: { type: "Class", name: "Rain Weather" },
      }),
    ).toBe("Rain_Weather");
    // New Asset writes `Rain_Weather.class.hasset` and `main_class.class.hasset`.
    expect(classIdFromClassAsset({ header: { type: "Class", name: "Rain-Weather" } })).toBe("Rain_Weather");
    expect(classIdFromClassAsset({ header: { type: "Class", name: "main.class" } })).toBe("main_class");
  });

  it("offers behaviour-tree bases as Class parents", () => {
    expect(ENGINE_BASE_CLASSES).toContain("BTTask");
    expect(ENGINE_BASE_CLASSES).toContain("BTDecorator");
    expect(ENGINE_BASE_CLASSES).toContain("BTService");
    expect(ENGINE_BASE_CLASSES).not.toContain("BTComposite");
  });

  it("excludes SceneLayer descendants from Class creation", () => {
    const parentOf = (id: string) => id === "Overlay" ? "SceneLayer" : id === "SceneLayer" ? "Object" : null;
    expect(buildParentClassTreeRows([{ header: { type: "Class", name: "Overlay", parentClass: "SceneLayer" } }]).map((row) => row.id)).not.toContain("Overlay");
    expect(() => buildNewAssetResult({ type: "Class", name: "Child", guid: "child", parentClass: "Overlay", parentOf })).toThrow("Scene Layer");
  });

  it("offers the subsystem bases under Object and never the hidden Subsystem base", () => {
    const rows = buildParentClassTreeRows([
      {
        path: "assets/Inventory.class.hasset",
        header: { type: "Class", name: "Inventory", parentClass: "GameSubsystem" },
      },
      {
        path: "assets/Weather.class.hasset",
        header: { type: "Class", name: "Weather", parentClass: "SceneSubsystem" },
      },
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const base of ["GameSubsystem", "SceneSubsystem"]) {
      expect(byId.get(base)).toMatchObject({ depth: 1, group: "Engine", selectable: true });
    }
    expect(byId.get("Inventory")).toMatchObject({ depth: 2, group: "Project" });
    expect(byId.get("Weather")).toMatchObject({ depth: 2, group: "Project" });
    const ids = rows.map((row) => row.id);
    expect(ids).not.toContain("Subsystem");
    expect(ids.indexOf("Inventory")).toBe(ids.indexOf("GameSubsystem") + 1);
    expect(
      buildParentClassTreeRows([], { search: "subsystem" }).map((row) => row.id),
    ).toEqual(["Object", "GameSubsystem", "SceneSubsystem"]);
  });

  it("names engine bases as the editor shows them and finds one by that name or its class name", () => {
    for (const search of ["Scene Layer Actor S", "scenelayeractors", "switcher layer"]) {
      expect(buildParentClassTreeRows([], { search }).map((row) => row.label)).toEqual(["Object", "Actor", "Scene Layer Actor", "Scene Layer Actor Switcher"]);
    }
    // Every typed word, in any order.
    expect(buildParentClassTreeRows([], { search: "panel mask 2d" }).at(-1)?.label).toBe("2D Mask Panel Actor");
    expect(buildParentClassTreeRows([], { search: "2DPostProcessingPanelActor" }).at(-1)?.label).toBe("2D Post-Processing Panel Actor");
    // A project class keeps the name its author gave it, sorts by it, and is found by its id too.
    const assets = [["Level_c477a4", "日本 Level"], ["BigDoor", "BigDoor"], ["Zeta_2", "Alpha"]].map(([stem, name]) => ({ path: `assets/${stem}.class.hasset`, header: { type: "Class", name: name!, parentClass: "Actor" } }));
    const project = (search?: string) => buildParentClassTreeRows(assets, { search }).filter((row) => row.group === "Project").map((row) => row.label);
    expect([project(), project("level_c4"), project("日本")]).toEqual([["Alpha", "BigDoor", "日本 Level"], ["日本 Level"], ["日本 Level"]]);
  });

  it("shows the folder of each parent Class whose name another one has, also where a search leaves one of them", () => {
    const assets = [["Enemy", "Enemy"], ["Forest/Enemy_2", "Enemy"], ["Hero", "Hero"]].map(([stem, name]) => ({ path: `assets/${stem}.class.hasset`, header: { type: "Class", name: name!, parentClass: "Actor" } }));
    const project = (search?: string) => buildParentClassTreeRows(assets, { search }).filter((row) => row.group === "Project").map((row) => [row.label, row.tooltip]);
    expect(project()).toEqual([["Enemy (Content)", "Enemy (Enemy)"], ["Enemy (Content/Forest)", "Enemy (Enemy_2)"], ["Hero", undefined]]);
    expect(project("enemy_2")).toEqual([["Enemy (Content/Forest)", "Enemy (Enemy_2)"]]);
  });

  it.each(["GameSubsystem", "Subsystem", "SceneSubsystem", "Actor"])(
    "refuses a new Class named after the engine class %s",
    (name) => {
      expect(() =>
        buildNewAssetResult({ type: "Class", name, guid: "reserved", parentClass: "GameSubsystem" }),
      ).toThrow(`"${name}" is an engine class name`);
    },
  );

  it("starts a new Prefab and a new Actor Class empty, as an Empty Actor is placed", () => {
    expect(buildNewAssetResult({ type: "Prefab", name: "Crate", guid: "crate", parentClass: null }).payload.components).toEqual([]);
    const graph = buildNewAssetResult({ type: "Class", name: "Mover", guid: "mover", parentClass: "Actor" }).payload as unknown as SerializedGraph;
    // The Class tab's components, and the template the compiler hands Play's Spawn Actor.
    expect(graph.components).toEqual([]);
    expect(mergedPrefabComponentsForClass({ classId: "Mover", parentOf: (id) => (id === "Mover" ? "Actor" : null), graphs: { Mover: graph } })).toEqual([]);
  });

  it("authors no components on a new Class that inherits a parent Class's, or that is no world Actor", () => {
    const parentGraphs = { Hero: { nodes: [], edges: [], components: [{ id: "hero-sprite", classId: "SpriteComponent", properties: {} }] } } as unknown as Record<string, SerializedGraph>;
    const parentOf = (id: string) => (id === "Hero" ? "Actor" : engineParentOf(id) ?? null);
    const child = buildNewAssetResult({ type: "Class", name: "Villain", guid: "villain", parentClass: "Hero", parentOf, parentGraphs });
    expect(child.payload.components).toBeUndefined();
    expect(buildNewAssetResult({ type: "Class", name: "Rules", guid: "rules", parentClass: "Object" }).payload.components).toBeUndefined();
    expect(buildNewAssetResult({ type: "Class", name: "Badge", guid: "badge", parentClass: "SceneLayerActor" }).payload.components).toBeUndefined();
  });

  it("starts a new Scene empty: no actors, no sky, no Default Camera, a black background", () => {
    const result = buildNewAssetResult({ type: "Scene", name: "Level", guid: "level", parentClass: null });
    const scene = result.payload as unknown as SerializedScene;
    expect(scene.name).toBe("Level");
    expect(scene.viewportMode).toBe("3d");
    expect(scene.actors).toEqual([]);
    expect(scene.folders).toEqual([]);
    expect(scene.settings).toMatchObject({
      environmentSource: "skybox",
      environmentColor: [0, 0, 0],
      defaultCameraActorId: null,
    });
    // The stored document chunk is the same empty scene.
    const stored = JSON.parse(new TextDecoder().decode(result.chunks[0]!.data)) as SerializedScene;
    expect(stored.actors).toEqual([]);
    expect(stored.settings.environmentColor).toEqual([0, 0, 0]);
  });

  it("starts a new Scene in the project's Viewport and Physics World, without 3D fog in 2D", () => {
    const scene = buildNewAssetResult({ type: "Scene", name: "Level", guid: "level", parentClass: null,
      sceneDimension: { viewportMode: "2d", physicsWorld: "2d" } }).payload as unknown as SerializedScene;
    expect(scene).toMatchObject({ name: "Level", viewportMode: "2d", actors: [] });
    expect(scene.settings).toMatchObject({ physicsWorld: "2d", fogEnabled: false });
    const flat = buildNewAssetResult({ type: "Scene", name: "Level", guid: "level", parentClass: null,
      sceneDimension: { viewportMode: "2d", physicsWorld: "3d" } }).payload as unknown as SerializedScene;
    expect(flat.settings.physicsWorld).toBe("3d");
  });

  it("creates a GameSubsystem child whose name only contains an engine id", () => {
    const klass = buildNewAssetResult({
      type: "Class",
      name: "SaveGameSubsystem",
      guid: "save",
      parentClass: "GameSubsystem",
    });
    expect(klass.parentClass).toBe("GameSubsystem");
  });

  it("builds a searchable Parent Class tree with project Classes nested", () => {
    const rows = buildParentClassTreeRows([
      {
        path: "assets/Hero.class.hasset",
        header: { type: "Class", name: "Hero", parentClass: "Actor" },
      },
      {
        path: "plugins/pack/assets/PackActor.class.hasset",
        header: { type: "Class", name: "PackActor", parentClass: "Actor" },
      },
    ]);
    const hero = rows.find((row) => row.id === "Hero");
    const pack = rows.find((row) => row.id === "PackActor");
    const actor = rows.find((row) => row.id === "Actor");
    expect(actor?.depth).toBe(1);
    expect(hero?.depth).toBe(2);
    expect(hero?.group).toBe("Project");
    expect(pack?.group).toBe("Project");
    const filtered = buildParentClassTreeRows(
      [
        {
          path: "assets/Hero.class.hasset",
          header: { type: "Class", name: "Hero", parentClass: "Actor" },
        },
      ],
      { search: "hero" },
    );
    expect(filtered.map((row) => row.id)).toEqual(
      expect.arrayContaining(["Object", "Actor", "Hero"]),
    );
    expect(filtered.some((row) => row.id === "GameInstance")).toBe(false);
  });

  it("strips every creatable type's whole suffix from a file stem label", () => {
    // A suffix the label keeps would show `Player_Sprite.floatcurve` for a file without a display name.
    const kept = CREATABLE_ASSET_TYPES.filter((type) => labelFromPath(`assets/${newAssetFileName(type, " Player Sprite ")}`) !== "Player_Sprite");
    expect(kept).toEqual([]);
  });

  it("seeds P9 document assets with typed suffixes", () => {
    expect(newAssetFileName("Sprite", "Hero")).toBe("Hero.sprite.hasset");
    expect(newAssetFileName("SpriteAnimation", "Walk")).toBe(
      "Walk.spriteanim.hasset",
    );
    expect(newAssetFileName("AnimationGraph3D", "Loco")).toBe("Loco.anim3d.hasset");
    expect(newAssetFileName("Material", "Rock")).toBe("Rock.material.hasset");
    expect(newAssetFileName("MaterialFunction", "Tint")).toBe(
      "Tint.matfunc.hasset",
    );
    expect(newAssetFileName("Class", "Hero")).toBe("Hero.class.hasset");
    expect(newAssetFileName("Tileset", "Ground")).toBe(
      "Ground.tileset.hasset",
    );
    expect(newAssetFileName("Tilemap", "Overworld")).toBe(
      "Overworld.tilemap.hasset",
    );
    expect(newAssetFileName("BehaviourTree", "Patrol")).toBe(
      "Patrol.bt.hasset",
    );
    expect(newAssetFileName("Blackboard", "Guard")).toBe(
      "Guard.blackboard.hasset",
    );
    expect(newAssetFileName("AudioMixer", "Master")).toBe(
      "Master.mixer.hasset",
    );
    expect(newAssetFileName("AudioChannel", "SFX")).toBe("SFX.channel.hasset");
    expect(newAssetFileName("SoundAttenuation", "Near")).toBe(
      "Near.atten.hasset",
    );
    expect(newAssetFileName("ParticleEmitter", "Sparks")).toBe(
      "Sparks.emitter.hasset",
    );
    expect(newAssetFileName("ParticleGraph", "Embers")).toBe(
      "Embers.particlegraph.hasset",
    );
    expect(newAssetFileName("ParticleSystem", "Fire")).toBe(
      "Fire.particles.hasset",
    );
    expect(newAssetFileName("SkyboxCreator", "Day")).toBe(
      "Day.skyboxcreator.hasset",
    );
    expect(newAssetFileName("Scene", "")).toBe("");
    expect(newAssetFileName("Scene", "   ")).toBe("");
    expect(takenNewAssetName([shown("assets/NewAsset.scene.hasset", "NewAsset", "Scene")], "assets", "Scene", "")).toBeNull();
    const tileset = buildNewAssetResult({
      type: "Tileset",
      name: "Ground",
      guid: "ts-1",
      parentClass: null,
    });
    expect(tileset.type).toBe("Tileset");
    expect(tileset.payload.tileWidth).toBe(16);
    expect(tileset.chunks.some((chunk) => chunk.id === "document")).toBe(true);
    const tilemap = buildNewAssetResult({
      type: "Tilemap",
      name: "Overworld",
      guid: "tm-1",
      parentClass: null,
    });
    expect(tilemap.type).toBe("Tilemap");
    expect(tilemap.payload.chunkSize).toBe(32);
  });

  it("seeds Sprite Animation New Asset documents", () => {
    const walk = buildNewAssetResult({
      type: "SpriteAnimation",
      name: "Walk",
      guid: "sa-1",
      parentClass: null,
    });
    expect(walk.type).toBe("SpriteAnimation");
    expect(walk.payload.frames).toEqual([
      expect.objectContaining({
        textureGuid: "",
        durationMs: 100,
        pivot: { x: 0.5, y: 0.5 },
        collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }],
      }),
    ]);
  });

  it("seeds BehaviourTree and Blackboard New Asset documents", () => {
    const tree = buildNewAssetResult({
      type: "BehaviourTree",
      name: "Patrol",
      guid: "bt-1",
      parentClass: null,
    });
    expect(tree.type).toBe("BehaviourTree");
    expect(tree.payload.rootId).toBe("root");
    expect(
      (tree.payload.nodes as Array<{ kind: string }>).map((node) => node.kind),
    ).toEqual(["selector", "sequence", "task"]);
    const board = buildNewAssetResult({
      type: "Blackboard",
      name: "Guard",
      guid: "bb-1",
      parentClass: null,
    });
    expect(board.type).toBe("Blackboard");
    // A new Blackboard has no keys: you add each one yourself.
    expect(board.payload).toEqual({ name: "Guard", keys: [] });
  });

  it("seeds AudioMixer, AudioChannel, and SoundAttenuation New Asset documents", () => {
    const mixer = buildNewAssetResult({
      type: "AudioMixer",
      name: "Master",
      guid: "mix-1",
      parentClass: null,
    });
    expect(mixer.type).toBe("AudioMixer");
    expect(mixer.payload).toEqual({ globalVolume: 1, channels: [] });
    const channel = buildNewAssetResult({
      type: "AudioChannel",
      name: "SFX",
      guid: "ch-1",
      parentClass: null,
    });
    expect(channel.type).toBe("AudioChannel");
    expect(channel.payload).toMatchObject({
      parentChannelGuid: null,
      effects: [
        { kind: "environmentReverb", enabled: false },
        { kind: "muffleThroughWalls", enabled: false },
      ],
    });
    const atten = buildNewAssetResult({
      type: "SoundAttenuation",
      name: "Near",
      guid: "att-1",
      parentClass: null,
    });
    expect(atten.type).toBe("SoundAttenuation");
    expect(atten.payload).toMatchObject({
      innerRadius: 1000,
      maxRadius: 25000,
      falloff: "natural",
    });
  });

  it("seeds Particle Emitter and Particle System New Asset documents", () => {
    const emitter = buildNewAssetResult({
      type: "ParticleEmitter",
      name: "Sparks",
      guid: "em-1",
      parentClass: null,
    });
    expect(emitter.type).toBe("ParticleEmitter");
    expect(emitter.payload).toMatchObject({
      emitter: { capacity: 256 },
      render: { materialGuid: null, blendMode: "additive" },
    });
    const system = buildNewAssetResult({
      type: "ParticleSystem",
      name: "Fire",
      guid: "ps-1",
      parentClass: null,
    });
    expect(system.type).toBe("ParticleSystem");
    expect(system.payload).toEqual({
      emitterGuids: [],
      space: "world",
      previewSkybox: true,
      parameterDefaults: {},
    });
  });

  it("seeds a Particle Graph whose only issue is the missing Material", () => {
    const graph = buildNewAssetResult({
      type: "ParticleGraph",
      name: "Embers",
      guid: "pg-1",
      parentClass: null,
    });
    expect(graph.type).toBe("ParticleGraph");
    expect(graph.version).toBe(1);
    const saved = normalizeParticleGraphDocument(
      JSON.parse(new TextDecoder().decode(graph.chunks[0]!.data)),
    );
    expect(saved.name).toBe("Embers");
    expect(
      saved.nodes.filter((node) => node.type === PARTICLE_OUTPUT_NODE_TYPE),
    ).toHaveLength(1);
    expect(validateParticleGraphDocument(saved).map((row) => row.code)).toEqual([
      "particle.missingMaterial",
    ]);
  });

  it("seeds Skybox Creator New Asset documents", () => {
    const helper = buildNewAssetResult({
      type: "SkyboxCreator",
      name: "Day",
      guid: "sky-tool-1",
      parentClass: null,
    });
    expect(helper.type).toBe("SkyboxCreator");
    expect(helper.payload).toEqual({
      sourceTextureGuid: null,
      sourcePlacement: null,
      generatedFaces: {
        px: null,
        py: null,
        pz: null,
        nx: null,
        ny: null,
        nz: null,
      },
    });
    expect(newAssetFileName("SkyboxCreator", "Day")).toBe(
      "Day.skyboxcreator.hasset",
    );
  });

  it("offers Global Event in Scripting after Script Interface, as a .globalevent.hasset named after the asset", () => {
    const scripting = CREATABLE_ASSET_TYPE_GROUPS.find((group) => group.id === "scripting");
    expect(scripting?.types).toEqual(["Enum", "Structure", "ScriptInterface", "GlobalEvent", "SaveGame"]);
    expect(newAssetFileName("GlobalEvent", " Score Changed ")).toBe("Score_Changed.globalevent.hasset");
    const result = buildNewAssetResult({ type: "GlobalEvent", name: "Score Changed", guid: "ge-score", parentClass: null });
    expect([result.type, result.payload]).toEqual(["GlobalEvent", { name: "Score Changed", fields: [] }]);
    expect(JSON.parse(new TextDecoder().decode(result.chunks[0]!.data))).toEqual({ name: "Score Changed", fields: [] });
  });

  it("groups every creatable type exactly once", () => {
    const grouped = CREATABLE_ASSET_TYPE_GROUPS.flatMap((group) => [
      ...group.types,
    ]);
    expect([...grouped].sort()).toEqual([...CREATABLE_ASSET_TYPES].sort());
  });

  it("offers every creatable type as an Asset Type, so Find Assets can target it", () => {
    const targetable = mergeEngineTypeSchemas().enums["engine:AssetType"]!.members.map((member) => member.name);
    for (const type of CREATABLE_ASSET_TYPES) expect(targetable, type).toContain(type);
  });

  it("treats empty grid space as a new-asset double-click target, not tiles", () => {
    document.body.innerHTML = `
      <div data-testid="content-browser-asset-grid">
        <p data-testid="content-browser-empty-copy">No assets</p>
        <button data-asset-path="assets/main.scene.hasset">Scene</button>
        <button data-folder-path="assets/fx">Folder</button>
      </div>
      <div data-testid="outside">outside</div>
    `;
    const grid = document.querySelector(
      '[data-testid="content-browser-asset-grid"]',
    );
    const empty = document.querySelector(
      '[data-testid="content-browser-empty-copy"]',
    );
    const assetTile = document.querySelector("[data-asset-path]");
    const folderTile = document.querySelector("[data-folder-path]");
    const outside = document.querySelector('[data-testid="outside"]');
    expect(isContentBrowserEmptyGridDoubleClickTarget(grid)).toBe(true);
    expect(isContentBrowserEmptyGridDoubleClickTarget(empty)).toBe(true);
    expect(isContentBrowserEmptyGridDoubleClickTarget(assetTile)).toBe(false);
    expect(isContentBrowserEmptyGridDoubleClickTarget(folderTile)).toBe(false);
    expect(isContentBrowserEmptyGridDoubleClickTarget(outside)).toBe(false);
    expect(isContentBrowserEmptyGridDoubleClickTarget(null)).toBe(false);
  });

  it("creates Class assets with a logic graph and parent class", () => {
    const klass = buildNewAssetResult({
      type: "Class",
      name: "Hero",
      guid: "class-1",
      parentClass: "Actor",
    });
    expect(klass.type).toBe("Class");
    expect(klass.parentClass).toBe("Actor");
    expect(Array.isArray(klass.payload.nodes)).toBe(true);
    expect((klass.payload.nodes as unknown[]).length).toBeGreaterThan(0);
    expect(Array.isArray(klass.payload.edges)).toBe(true);
    expect(klass.chunks.some((chunk) => chunk.id === "document")).toBe(true);
  });

  it("does not create EditorUtilityInterface assets", () => {
    expect(CREATABLE_ASSET_TYPES).not.toContain("EditorUtilityInterface");
  });

  it("seeds a BTDecorator class with On Evaluate instead of Begin Play", () => {
    const klass = buildNewAssetResult({
      type: "Class",
      name: "Alert",
      guid: "class-2",
      parentClass: "BTDecorator",
    });
    const types = (klass.payload.nodes as Array<{ type?: string }>).map(
      (node) => node.type,
    );
    expect(types).toContain("bt.event.evaluate");
    expect(types).not.toContain("flow.event.beginPlay");
  });

  it("writes new Scene assets at the current migration schema version", () => {
    const scene = buildNewAssetResult({
      type: "Scene",
      name: "Arena",
      guid: "scene-1",
      parentClass: null,
    });
    expect(scene.type).toBe("Scene");
    expect(scene.version).toBe(
      createDefaultMigrationRegistry().currentVersion("Scene"),
    );
    expect(scene.payload.name).toBe("Arena");
    const decoded = JSON.parse(
      new TextDecoder().decode(scene.chunks[0]!.data),
    ) as { name?: string };
    expect(decoded.name).toBe("Arena");
  });

  it("writes new SceneLayer assets at the current migration schema version", () => {
    const layer = buildNewAssetResult({
      type: "SceneLayer",
      name: "HUD",
      guid: "layer-1",
      parentClass: null,
    });
    expect(layer.type).toBe("SceneLayer");
    expect(layer.version).toBe(
      createDefaultMigrationRegistry().currentVersion("SceneLayer"),
    );
    expect(layer.payload.name).toBe("HUD");
    expect(layer.payload.actors).toEqual([]);
    expect(newAssetFileName("SceneLayer", "HUD")).toBe(
      "HUD.scenelayer.hasset",
    );
  });

  it("shows Prefab only for Actor-lineage classes", () => {
    const hero = asset({
      type: "Class",
      name: "MyHero",
      path: "assets/MyHero.class.hasset",
      parentClass: "Actor",
    });
    const stats = asset({
      type: "Class",
      name: "GameStats",
      path: "assets/GameStats.class.hasset",
      parentClass: "Object",
    });
    const meshComp = asset({
      type: "Class",
      name: "MyMesh",
      path: "assets/MyMesh.class.hasset",
      parentClass: "ActorComponent",
    });
    const subclass = asset({
      type: "Class",
      name: "Boss",
      path: "assets/Boss.class.hasset",
      parentClass: "MyHero",
    });
    const parentOf = classParentLookup([hero, stats, meshComp, subclass]);
    expect(classDocumentShowsPrefab("Actor", parentOf)).toBe(true);
    expect(classDocumentShowsPrefab("MyHero", parentOf)).toBe(true);
    expect(classDocumentShowsPrefab("Boss", parentOf)).toBe(true);
    expect(classDocumentShowsPrefab("Object", parentOf)).toBe(false);
    expect(classDocumentShowsPrefab("GameStats", parentOf)).toBe(false);
    expect(classDocumentShowsPrefab("ActorComponent", parentOf)).toBe(false);
    expect(classDocumentShowsPrefab("MyMesh", parentOf)).toBe(false);
    expect(classDocumentShowsPrefab(null, parentOf)).toBe(false);
  });

  it("replaces the Content Browser selection with a single asset tap", () => {
    const selected = exclusiveSelectAsset("class-1");
    expect([...selected.guids]).toEqual(["class-1"]);
    expect([...selected.folderPaths]).toEqual([]);
  });

  it("replaces the Content Browser selection with a single folder tap", () => {
    const selected = exclusiveSelectFolder("assets/fx");
    expect([...selected.guids]).toEqual([]);
    expect([...selected.folderPaths]).toEqual(["assets/fx"]);
  });

  it("toggles and range-selects Content Browser grid tiles with modifiers", () => {
    const ordered = [
      { kind: "folder" as const, path: "assets/fx" },
      { kind: "asset" as const, guid: "a" },
      { kind: "asset" as const, guid: "b" },
    ];
    const first = applyContentBrowserTileSelect(
      { kind: "asset", guid: "a" },
      undefined,
      ordered,
      { selectedGuids: new Set(), selectedFolderPaths: new Set() },
    );
    expect([...first.guids]).toEqual(["a"]);
    expect(first.anchorKey).toBe("a:a");

    const toggled = applyContentBrowserTileSelect(
      { kind: "asset", guid: "b" },
      { additive: true },
      ordered,
      {
        selectedGuids: first.guids,
        selectedFolderPaths: first.folderPaths,
        anchorKey: first.anchorKey,
      },
    );
    expect([...toggled.guids].sort()).toEqual(["a", "b"]);

    const ranged = applyContentBrowserTileSelect(
      { kind: "asset", guid: "b" },
      { range: true },
      ordered,
      {
        selectedGuids: new Set(["a"]),
        selectedFolderPaths: new Set(),
        anchorKey: "a:a",
      },
    );
    expect([...ranged.guids].sort()).toEqual(["a", "b"]);
    expect([...ranged.folderPaths]).toEqual([]);
  });

  it("adds every listed tile with Select All, and removes only those once all are selected", () => {
    const listed = [
      { kind: "folder" as const, path: "assets/fx" },
      { kind: "asset" as const, guid: "a" },
      { kind: "asset" as const, guid: "b" },
    ];
    // "elsewhere" is selected but not listed (another folder's asset).
    const added = toggleAllContentBrowserTiles(listed, new Set(["a", "elsewhere"]), new Set());
    expect([...added.guids].sort()).toEqual(["a", "b", "elsewhere"]);
    expect([...added.folderPaths]).toEqual(["assets/fx"]);
    const removed = toggleAllContentBrowserTiles(listed, added.guids, added.folderPaths);
    expect([...removed.guids]).toEqual(["elsewhere"]);
    expect([...removed.folderPaths]).toEqual([]);
  });

  it("creates a Material Instance beside a Material", () => {
    expect(
      contentBrowserContextActions({ assetCount: 1, folderCount: 0, singleAssetType: "Material" }).slice(0, 2),
    ).toEqual(["open", "create-material-instance"]);
    expect(
      contentBrowserContextActions({ assetCount: 1, folderCount: 0, singleAssetType: "Texture" }),
    ).not.toContain("create-material-instance");
    const result = buildMaterialInstanceAssetResult(
      { guid: "rock", payload: { domain: "postProcess" } },
      "rock-inst",
      "Rock_Instance",
    );
    expect(result).toMatchObject({
      type: "MaterialInstance",
      dependencies: ["rock"],
      payload: { kind: "materialInstance", parentGuid: "rock", domain: "postProcess", overrides: {} },
    });
  });

  it("gathers Textures' 2D conversions in Convert to 2D, offers Create Sprite Animation with Sprites, and Create Tileset for one Texture", () => {
    const actions = (assetTypes: string[], folderCount = 0) =>
      contentBrowserContextActions({ assetCount: assetTypes.length, folderCount, assetTypes, singleAssetType: assetTypes.length === 1 ? assetTypes[0] : undefined });
    expect(actions(["Texture"])).toEqual(expect.arrayContaining(["convert-to-2d", "create-tileset"]));
    expect(actions(["Texture", "Texture"])).toContain("convert-to-2d");
    // Its submenu holds the Sprite and Sprite Animation actions, so they do not also stand alone.
    expect(actions(["Texture"])).not.toContain("create-sprite");
    expect(actions(["Texture"])).not.toContain("create-sprite-animation");
    expect(actions(["Texture", "Sprite"])).not.toContain("convert-to-2d");
    expect(actions(["Sprite"])).toContain("create-sprite-animation");
    expect(actions(["Sprite"])).not.toContain("create-tileset");
    expect(actions(["Texture", "Sprite", "Texture"])).toContain("create-sprite-animation");
    expect(actions(["Texture", "Texture"])).not.toContain("create-tileset");
    expect(actions(["Texture", "Material"])).not.toContain("create-sprite-animation");
    expect(actions(["Texture", "Material"])).not.toContain("convert-to-2d");
    expect(actions(["Texture"], 1)).not.toContain("convert-to-2d");
    expect(contentBrowserContextActions({ assetCount: 1, folderCount: 0 })).not.toContain("create-sprite-animation");
  });

  it("offers each Create action only for the selections it builds from", () => {
    const creates = (assetTypes: string[], extra: { canCreateChildClass?: boolean; folderCount?: number } = {}) =>
      contentBrowserContextActions({
        assetCount: assetTypes.length,
        folderCount: extra.folderCount ?? 0,
        assetTypes,
        singleAssetType: assetTypes.length === 1 ? assetTypes[0] : undefined,
        canCreateChildClass: extra.canCreateChildClass,
      }).filter((action) => action.startsWith("create-"));
    expect(creates(["Texture"])).toEqual(["create-tileset", "create-material"]);
    expect(creates(["Texture", "Texture"])).toEqual(["create-material"]);
    expect(creates(["Tileset", "Tileset"])).toEqual(["create-tilemap"]);
    expect(creates(["Model", "Model"])).toEqual(["create-prefab", "create-actor"]);
    expect(creates(["Model", "Sprite", "ParticleSystem"])).toEqual(["create-actor"]);
    expect(creates(["Sprite"])).toEqual(["create-sprite-animation", "create-actor"]);
    expect(creates(["ParticleEmitter", "ParticleGraph"])).toEqual(["create-particle-system"]);
    expect(creates(Array.from({ length: 9 }, () => "ParticleEmitter"))).toEqual([]);
    expect(creates(["Class"], { canCreateChildClass: true })).toEqual(["create-child-class"]);
    expect(creates(["Class"])).toEqual([]);
    expect(creates(["Structure"])).toEqual(["create-data-definition"]);
    expect(creates(["DataDefinition"])).toEqual(["create-data-tree", "create-linked-save-game"]);
    expect(creates(["RenderTarget"])).toEqual(["create-render-target-texture"]);
    expect(creates(["Skeleton"])).toEqual(["create-animation-graph", "create-blend-space"]);
    expect(creates(["Structure", "Structure"])).toEqual([]);
    expect(creates(["Model"], { folderCount: 1 })).toEqual([]);
  });

  it.each([
    ["a horizontal strip", 128, 32, { width: 32, height: 32 }],
    ["a vertical strip", 16, 64, { width: 16, height: 16 }],
    ["one square image", 40, 40, { width: 40, height: 40 }],
    ["an image that is no strip", 50, 30, { width: 50, height: 30 }],
    ["an unknown size", 0, 32, null],
  ])("starts a Sheet animation of %s with its cell", (_label, width, height, cell) => {
    expect(sheetAnimationCell(width, height)).toEqual(cell);
  });

  it("builds a Sheet Sprite Animation with a frame per cell of its Texture, in reading order", () => {
    const sheet = buildSheetSpriteAnimationAssetResult({ guid: "run", payload: { width: 96, height: 32 } }, "anim", "Run");
    expect(sheet).toMatchObject({
      type: "SpriteAnimation", dependencies: ["run"],
      payload: { source: "sheet", sheet: { textureGuid: "run", cellWidth: 32, cellHeight: 32, margin: 0, spacing: 0 }, durationMs: 300 },
    });
    expect((sheet.payload.frames as Array<{ cell: number }>).map((frame) => frame.cell)).toEqual([1, 2, 3]);
  });

  it("builds a Sprite Animation with a frame per Texture or Sprite, and a Tileset sized from its Texture", () => {
    const animation = buildSpriteAnimationAssetResult(
      [{ guid: "hero", type: "Sprite" }, { guid: "run-2", type: "Texture" }],
      "anim",
      "Hero_Animation",
    );
    expect(animation).toMatchObject({
      type: "SpriteAnimation",
      guid: "anim",
      name: "Hero_Animation",
      dependencies: ["run-2", "hero"],
      payload: { source: "frames", durationMs: 200, atlasTextures: ["run-2"] },
    });
    const frames = (animation.payload as { frames: Array<Record<string, unknown>> }).frames;
    expect(frames).toEqual([
      expect.objectContaining({ spriteGuid: "hero", textureGuid: "" }),
      expect.objectContaining({ textureGuid: "run-2" }),
    ]);
    expect(frames[1]?.spriteGuid).toBeUndefined();
    expect(["robot_walk0", "Run_01", "Run-2", "Hero 3", "tiles", "42"].map(spriteAnimationNameFor))
      .toEqual(["robot_walk", "Run", "Run", "Hero", "tiles", "42"]);
    const tileset = buildTilesetAssetResult({ guid: "tiles", payload: { width: 64, height: 32 } }, "set", "Tiles");
    expect(tileset).toMatchObject({
      type: "Tileset",
      dependencies: ["tiles"],
      payload: { textureGuid: "tiles", atlasWidth: 64, atlasHeight: 32, atlasTextures: ["tiles"] },
    });
    // 16 x 16 tiles: four across, two down.
    expect((tileset.payload as { tiles: unknown[] }).tiles).toHaveLength(8);
  });

  it("intersects tile menu actions by selection counts", () => {
    expect(
      contentBrowserContextActions({ assetCount: 1, folderCount: 0 }),
    ).toEqual([
      "open",
      "select",
      "duplicate",
      "rename",
      "move",
      "copy",
      "copy-asset-reference",
      "show-references",
      "delete",
    ]);
    expect(
      contentBrowserContextActions({ assetCount: 2, folderCount: 0 }),
    ).toEqual(["select", "duplicate", "move", "copy", "delete"]);
    expect(
      contentBrowserContextActions({ assetCount: 0, folderCount: 1 }),
    ).toEqual(["select", "duplicate", "rename", "move", "copy", "delete"]);
    expect(
      contentBrowserContextActions({ assetCount: 1, folderCount: 1 }),
    ).toEqual(["select", "duplicate", "move", "copy", "delete"]);
    expect(
      contentBrowserContextActions({ assetCount: 2, folderCount: 0, selecting: true }),
    ).toEqual(["duplicate", "move", "copy", "delete"]);
    expect(
      contentBrowserContextActions({ assetCount: 0, folderCount: 0 }),
    ).toEqual([]);
    expect(
      contentBrowserContextActions({
        assetCount: 2,
        folderCount: 0,
        canRetarget: true,
      }),
    ).toEqual(["select", "duplicate", "retarget", "move", "copy", "delete"]);
    // One Model with a Skeleton can move onto another Skeleton; a multi-selection cannot.
    expect(
      contentBrowserContextActions({ assetCount: 1, folderCount: 0, singleAssetType: "Model", canAssignSkeleton: true }),
    ).toContain("assign-skeleton");
    expect(
      contentBrowserContextActions({ assetCount: 2, folderCount: 0, canAssignSkeleton: true }),
    ).not.toContain("assign-skeleton");
    expect(
      contentBrowserContextActions({
        assetCount: 1,
        folderCount: 0,
        canRetarget: true,
      }),
    ).toEqual([
      "open",
      "select",
      "duplicate",
      "rename",
      "retarget",
      "move",
      "copy",
      "copy-asset-reference",
      "show-references",
      "delete",
    ]);
    expect(
      contentBrowserContextActions({
        assetCount: 1,
        folderCount: 1,
        canRetarget: true,
      }),
    ).toEqual(["select", "duplicate", "move", "copy", "delete"]);
    expect(
      contentBrowserContextActions({
        assetCount: 1,
        folderCount: 0,
        singleAssetType: "Font",
      }),
    ).toContain("import-msdf-atlas");
    // Generate MSDF Atlas… sits before Import for a Font that can have one, and is absent for one that cannot
    // (a pixel font, or a Font with no source font file).
    const fontActions = (canGenerateMsdfAtlas: boolean) =>
      contentBrowserContextActions({ assetCount: 1, folderCount: 0, singleAssetType: "Font", canGenerateMsdfAtlas })
        .filter((action) => action.endsWith("msdf-atlas"));
    expect(fontActions(true)).toEqual(["generate-msdf-atlas", "import-msdf-atlas"]);
    expect(fontActions(false)).toEqual(["import-msdf-atlas"]);
    expect(contentBrowserContextActions({ assetCount: 1, folderCount: 0, singleAssetType: "Texture", canGenerateMsdfAtlas: true }))
      .not.toContain("generate-msdf-atlas");
  });

  it("allows Retarget only when every selected asset is an Animation with a skeleton", () => {
    expect(
      canRetargetSelectedAssets([
        { type: "Animation", payload: { skeletonGuid: "skin-skel" } },
        { type: "Animation", payload: { skeletonGuid: "hier-skel" } },
      ]),
    ).toBe(true);
    expect(
      canRetargetSelectedAssets([
        { type: "Animation", payload: { clipName: "Spin", skeletonGuid: null } },
      ]),
    ).toBe(false);
    expect(
      canRetargetSelectedAssets([
        { type: "Animation", payload: { skeletonGuid: "skel-1" } },
        { type: "Model", payload: { skeletonGuid: "skel-1" } },
      ]),
    ).toBe(false);
    expect(canRetargetSelectedAssets([])).toBe(false);
  });

  it("rejects a move or copy destination that is any selected folder or a descendant", () => {
    const selection = { folderPaths: ["assets/textures", "assets/audio"], assetPaths: ["assets/hero.hasset"] };
    expect(contentBrowserSelectionMoves({ destinationPath: "assets/fx", ...selection }).error).toBeNull();
    expect(contentBrowserSelectionMoves({ destinationPath: "assets/textures", ...selection }).error)
      .toBe("A folder cannot be moved inside itself.");
    expect(contentBrowserSelectionMoves({ destinationPath: "assets/textures/ui", operation: "copy", ...selection }).error)
      .toBe("A folder cannot be copied inside itself.");
    expect(contentBrowserSelectionMoves({ destinationPath: "assets", operation: "move", ...selection }).error)
      .toBe("The selected items are already in this folder.");
    expect(contentBrowserSelectionMoves({ destinationPath: "assets", operation: "copy", ...selection }).moves)
      .toHaveLength(3);
  });

  it("moves only the items that change folder", () => {
    expect(contentBrowserSelectionMoves({
      destinationPath: "assets",
      folderPaths: [],
      assetPaths: ["assets/hero.hasset", "assets/textures/dirt.hasset"],
    }).moves).toEqual([
      { kind: "asset", sourcePath: "assets/textures", destinationPath: "assets", id: "assets/textures/dirt.hasset" },
    ]);
  });

  it("copies only within a content root, but moves between writable roots", () => {
    const rootPaths = ["assets", "plugins/tools/assets"];
    const selection = {
      destinationPath: "assets/fx",
      folderPaths: ["plugins/tools/assets/Props"],
      assetPaths: ["assets/hero.hasset", "plugins/tools/assets/lamp.hasset"],
      rootPaths,
    };
    expect(contentBrowserSelectionMoves({ ...selection, operation: "copy" })).toEqual({
      moves: [{ kind: "asset", sourcePath: "assets", destinationPath: "assets/fx", id: "assets/hero.hasset" }],
      error: null,
    });
    expect(contentBrowserSelectionMoves({ ...selection, assetPaths: ["plugins/tools/assets/lamp.hasset"], operation: "copy" }).error)
      .toBe("Items in another content root cannot be copied here.");
    expect(contentBrowserSelectionMoves(selection)).toEqual({
      moves: [
        { kind: "folder", sourcePath: "plugins/tools/assets/Props", destinationPath: "assets/fx", id: "plugins/tools/assets/Props" },
        { kind: "asset", sourcePath: "assets", destinationPath: "assets/fx", id: "assets/hero.hasset" },
        { kind: "asset", sourcePath: "plugins/tools/assets", destinationPath: "assets/fx", id: "plugins/tools/assets/lamp.hasset" },
      ],
      error: null,
    });
  });

  it("never moves read-only content or moves anything into it", () => {
    const rootPaths = ["assets", "plugins/starter/assets"];
    const readOnlyRootPaths = ["plugins/starter/assets"];
    expect(contentBrowserSelectionMoves({
      destinationPath: "plugins/starter/assets",
      folderPaths: [],
      assetPaths: ["assets/hero.hasset"],
      rootPaths,
      readOnlyRootPaths,
    }).error).toBe("Items cannot be moved into read-only content.");
    expect(contentBrowserSelectionMoves({
      destinationPath: "assets/fx",
      folderPaths: [],
      assetPaths: ["plugins/starter/assets/lamp.hasset"],
      rootPaths,
      readOnlyRootPaths,
    }).error).toBe("Read-only content cannot be moved.");
  });

  it("refuses a move onto an existing or shared name before anything moves", () => {
    const selection = { folderPaths: ["assets/textures"], assetPaths: ["assets/a/hero.hasset", "assets/b/hero.hasset"] };
    expect(contentBrowserSelectionMoves({ destinationPath: "assets/fx", ...selection }).error)
      .toBe('"hero.hasset" already exists in assets/fx.');
    expect(contentBrowserSelectionMoves({
      destinationPath: "assets/fx",
      folderPaths: ["assets/textures"],
      assetPaths: ["assets/a/hero.hasset"],
      existingPaths: new Set(["assets/fx/textures"]),
    }).error).toBe('"textures" already exists in assets/fx.');
    expect(contentBrowserSelectionMoves({ destinationPath: "assets/fx", operation: "copy", ...selection }).error).toBeNull();
  });

  it("refuses a move beside an asset of the same name and type, and lets another type share the name", () => {
    const move = (type: string, more: Array<ReturnType<typeof shown>> = []) => {
      const suffix = type === "Class" ? ".class.hasset" : ".hasset";
      return contentBrowserSelectionMoves({
        destinationPath: "assets/fx", folderPaths: [], assetPaths: [`assets/a/Rock${suffix}`, ...more.map(({ path }) => path)],
        existingPaths: new Set(["assets/fx/Rock.hasset", "assets/fx/Rock.class.hasset"]),
        assets: [shown(`assets/a/Rock${suffix}`, "Rock", type), shown("assets/fx/Rock.hasset", "rock", "Structure"), ...more],
      }).error;
    };
    expect(move("Structure")).toBe('"Rock" already exists in assets/fx.');
    expect(move("Enum")).toBeNull();
    expect(move("Enum", [shown("assets/b/Rock.hasset", "Rock", "Enum")])).toBe('"Rock" already exists in assets/fx.');
    expect(move("Enum", [shown("assets/b/Rock.hasset", "Rock", "Model")])).toBeNull();
    // A Class's file name is its class id, so it is never numbered.
    expect(move("Class")).toBe('"Rock.class.hasset" already exists in assets/fx.');
  });

  it("drops selected assets that already live under a selected folder", () => {
    expect(
      guidsOutsideSelectedFolders(
        ["tex-1", "scene-1"],
        ["assets/textures"],
        (guid) =>
          guid === "tex-1"
            ? "assets/textures/albedo.hasset"
            : "assets/main.scene.hasset",
      ),
    ).toEqual(["scene-1"]);
    expect(
      rootSelectedFolderPaths([
        "assets/textures",
        "assets/textures/ui",
        "assets/fx",
      ]),
    ).toEqual(["assets/textures", "assets/fx"]);
  });

  it("extracts Material texture and function guids for header.dependencies", () => {
    expect(
      materialAssetDependencies("Material", {
        domain: "surface",
        nodes: [
          {
            id: "tex",
            type: "texture.sample",
            properties: { textureGuid: "tex-albedo" },
          },
          {
            id: "call",
            type: "function.call",
            properties: { functionGuid: "fn-tint" },
          },
        ],
        edges: [],
      }),
    ).toEqual(["fn-tint", "tex-albedo"]);
    expect(materialAssetDependencies("Class", {})).toEqual([]);
  });

  it("records Class variable references in Class header dependencies", () => {
    const classes = ["SpawnChild", "SpawnBase", "Unused"].map((name) => ({
      path: `assets/${name}.class.hasset`,
      header: { type: "Class", name, guid: `guid-${name}` },
    }));
    expect(assetHeaderDependencies("Class", {
      members: [
        { id: "spawn", kind: "variable", name: "SpawnClass", typeId: "class", typeClassId: "SpawnChild", defaultValue: "SpawnChild" },
        { id: "choices", kind: "variable", name: "Choices", typeId: "class", typeClassId: "SpawnBase", container: "array", defaultValue: ["SpawnChild"] },
        { id: "name", kind: "variable", name: "Name", typeId: "string", defaultValue: "Unused" },
      ],
    }, classes)).toEqual(["guid-SpawnBase", "guid-SpawnChild"]);
  });

  it("records typed non-texture asset defaults in Class header dependencies", () => {
    expect(assetHeaderDependencies("Class", { members: [
      { id: "audio", kind: "variable", name: "Clip", typeId: "asset", typeClassId: "Audio", defaultValue: "clip" },
      { id: "name", kind: "variable", name: "Name", typeId: "string", defaultValue: "unused" },
    ] })).toEqual(["clip"]);
  });

  it("ships the clip a Play Slot Animation names by literal and loads it with its owner", () => {
    const metadata = assetHeaderDependencyMetadata("Class", {
      nodes: [{ id: "attack", type: "anim.actor.playSlotAnimation", data: { "default:animation": "throw-anim", "default:slotName": "UpperBody" } }],
      edges: [],
    });
    expect(metadata.dependencies).toEqual(["throw-anim"]);
    expect(metadata.requiredDependencies).toEqual(["throw-anim"]);
  });

  it.each(["Scene", "Class"])("retains cable material dependencies in %s assets", (type) => {
    const components = [{ id: "cable", classId: "CableComponent", properties: { materialGuid: "rope-material", targetActorId: "hook-actor" } }];
    const payload = type === "Scene" ? { actors: [{ id: "rope", classId: "Actor", components }] } : { components };
    expect(assetHeaderDependencies(type, payload)).toEqual(["rope-material"]);
  });

  it.each(["Scene", "Class"])("records streaming Scene targets in %s header dependencies", (type) => {
    const actor = createSceneStreamingActor("room", "scene-room", "Room");
    const unassigned = createSceneStreamingActor("unassigned");
    const payload = type === "Scene"
      ? { actors: [actor, { ...actor, id: "room-copy" }, unassigned] }
      : { nodes: [], edges: [], components: [...actor.components, ...unassigned.components] };
    expect(assetHeaderDependencies(type, payload)).toEqual(["scene-room"]);
  });

  it("extracts Audio mixer and channel guids for header.dependencies", () => {
    expect(
      assetHeaderDependencies("Audio", {
        volume: 1,
        audioChannelGuid: "ch-1",
        soundAttenuationGuid: "att-1",
      }),
    ).toEqual(["att-1", "ch-1"]);
    expect(
      assetHeaderDependencies("AudioMixer", {
        globalVolume: 1,
        channels: [{ channelGuid: "ch-sfx", volume: 0.5 }],
      }),
    ).toEqual(["ch-sfx"]);
    expect(
      assetHeaderDependencies("AudioChannel", {
        parentChannelGuid: "ch-master",
        effects: [],
      }),
    ).toEqual(["ch-master"]);
    expect(
      assetHeaderDependencies("SpriteAnimation", {
        frames: [
          { textureGuid: "tex-a" },
          { textureGuid: "tex-a" },
          { textureGuid: "tex-b" },
          { spriteGuid: "hero", textureGuid: "hero-tex" },
        ],
      }),
    ).toEqual(["hero", "tex-a", "tex-b"]);
    expect(
      assetHeaderDependencies("SpriteAnimation", {
        source: "sheet",
        sheet: { textureGuid: "sheet-tex" },
        frames: [{ cell: 1 }, { cell: 2 }],
      }),
    ).toEqual(["sheet-tex"]);
    expect(
      assetHeaderDependencies("ParticleEmitter", {
        textureGuid: "tex-p",
        render: { materialGuid: "mat-p" },
      }),
    ).toEqual(["mat-p"]);
    expect(
      assetHeaderDependencies("ParticleGraph", {
        name: "Embers",
        materialGuid: "mat-g",
        nodes: [],
        edges: [],
      }),
    ).toEqual(["mat-g"]);
    expect(
      assetHeaderDependencies("ParticleSystem", {
        emitterGuids: ["em-b", "em-a", "em-b"],
      }),
    ).toEqual(["em-a", "em-b"]);
    expect(
      assetHeaderDependencies("Model", {
        skeletonGuid: "skel-hero",
        materialSlots: [
          { index: 0, name: "Hero Mat", materialGuid: "mat-hero" },
          { index: 1, name: "Eyes", materialGuid: null },
          { index: 2, name: "Alt", materialGuid: "mat-alt" },
        ],
      }),
    ).toEqual(["mat-alt", "mat-hero", "skel-hero"]);
    expect(
      assetHeaderDependencies("Skeleton", {
        modelGuid: "model-1",
        kind: "hierarchy",
        bones: [{ name: "root", parent: null }],
      }),
    ).toEqual(["model-1"]);
    expect(
      assetHeaderDependencies("Animation", {
        clipName: "Walk",
        modelGuid: "model-1",
        skeletonGuid: "skel-1",
        sourceAnimationGuid: "anim-src",
      }),
    ).toEqual(["anim-src", "model-1", "skel-1"]);
    expect(
      assetHeaderDependencies("SkyboxCreator", {
        sourceTextureGuid: "src-1",
        generatedFaces: { px: "face-px", ny: "face-ny" },
      }),
    ).toEqual(["face-ny", "face-px", "src-1"]);
  });

  it("stores Material domain on the scanned header", () => {
    expect(materialHeaderMeta("Material", { domain: "postProcess" })).toEqual({
      domain: "postProcess",
    });
    expect(materialHeaderMeta("Material", { domain: "interface" })).toEqual({
      domain: "surface",
    });
    expect(materialHeaderMeta("Material", { domain: "particle" })).toEqual({
      domain: "particle",
    });
    expect(materialHeaderMeta("Material", { domain: "ui" })).toEqual({ domain: "ui" });
    expect(materialHeaderMeta("Material", {})).toEqual({ domain: "surface" });
    expect(materialHeaderMeta("Class", { domain: "postProcess" })).toBeUndefined();
  });

  it("lists a domain's Materials for a picker, an open Material document's domain over a stale header", () => {
    const bloom = asset({
      type: "Material",
      path: "assets/Bloom.material.hasset",
      guid: "pp-bloom",
      name: "Bloom",
      payload: { domain: "surface" },
    });
    const open = [{ ref: { kind: "material", path: "assets/Bloom.material.hasset" }, content: { domain: "postProcess" } }];
    expect(materialPickerEntries([bloom], open, "postProcess").map((entry) => entry.guid)).toEqual(["pp-bloom"]);
    expect(materialPickerEntries([bloom], [], "postProcess")).toEqual([]);
    expect(materialPickerEntries([bloom], [], "surface")).toEqual([
      { guid: "pp-bloom", name: "Bloom", type: "Material", path: "assets/Bloom.material.hasset" },
    ]);
  });

  it("maps Material guids to domains from headers and open documents", () => {
    const bloom = asset({
      guid: "bloom",
      type: "Material",
      path: "assets/Bloom.material.hasset",
      payload: { domain: "surface" },
    });
    const dirt = asset({
      guid: "dirt",
      type: "Texture",
      path: "assets/Dirt.texture.hasset",
    });
    expect(materialDomainsFromAssets([bloom, dirt], [])).toEqual({
      bloom: "surface",
    });
    expect(
      materialDomainsFromAssets([bloom, dirt], [
        {
          ref: { kind: "material", path: "assets/Bloom.material.hasset" },
          content: { domain: "postProcess" },
        },
      ]),
    ).toEqual({ bloom: "postProcess" });
  });

  it("filters Inspector pin pickers to postProcess Materials on Scene and SceneLayer PP nodes", () => {
    const bloom = asset({
      guid: "bloom",
      type: "Material",
      name: "Bloom",
      path: "assets/Bloom.material.hasset",
      payload: { domain: "postProcess" },
    });
    const albedo = asset({
      guid: "albedo",
      type: "Material",
      name: "Albedo",
      path: "assets/Albedo.material.hasset",
      payload: { domain: "surface" },
    });
    const picker = [
      { guid: "bloom", name: "Bloom", type: "Material", path: bloom.path },
      { guid: "albedo", name: "Albedo", type: "Material", path: albedo.path },
    ];
    for (const nodeType of ["scene-layer.registerPostProcess", "scene.registerPostProcess", "scene.unregisterPostProcess"]) {
      expect(
        filterInspectorPinPickerAssets(picker, [bloom, albedo], [], { nodeType }).map((entry) => entry.guid),
      ).toEqual(["bloom"]);
    }
    expect(
      filterInspectorPinPickerAssets(picker, [bloom, albedo], [], {
        nodeType: "audio.playAttached",
      }),
    ).toEqual(picker);
  });

  it("lists selected folders and assets for Delete confirm, not flattened contents", () => {
    expect(
      contentBrowserDeleteListNames({
        folderPaths: ["assets/fx"],
        assetNames: ["qa1"],
      }),
    ).toEqual(["assets/fx", "qa1"]);
    expect(
      contentBrowserDeleteListNames({
        folderPaths: ["assets/empty"],
        assetNames: [],
      }),
    ).toEqual(["assets/empty"]);
  });

  it("collects extra guids plus assets inside selected folders for last-Scene checks", () => {
    const assets = [
      asset({ guid: "s1", type: "Scene", name: "Main", path: "assets/fx/Main.scene.hasset" }),
      asset({ guid: "a1", type: "Enum", name: "qa1", path: "assets/qa1.hasset" }),
    ];
    expect(
      [...contentBrowserDeletingGuids({
        extraGuids: ["a1"],
        folderPaths: ["assets/fx"],
        assets,
      })].sort(),
    ).toEqual(["a1", "s1"]);
  });

  it("warns when deleting the last Scene and last Class", () => {
    const assets = [
      asset({ guid: "s1", type: "Scene", name: "Main" }),
      asset({ guid: "c1", type: "Class", name: "Hero" }),
      asset({ guid: "t1", type: "Texture", name: "Tex" }),
    ];
    expect(
      lastSceneClassDeleteLines(assets, new Set(["s1", "c1"])),
    ).toEqual([
      "This is the last Scene in the project.",
      "This is the last Class in the project.",
    ]);
    expect(lastSceneClassDeleteLines(assets, new Set(["s1"]))).toEqual([
      "This is the last Scene in the project.",
    ]);
    expect(
      lastSceneClassDeleteLines(
        [
          asset({ guid: "s1", type: "Scene", name: "Main" }),
          asset({ guid: "s2", type: "Scene", name: "Other" }),
        ],
        new Set(["s1"]),
      ),
    ).toEqual([]);
  });

  it("adds a tree row to the Content Browser selection without replacing the grid folder", () => {
    const rows: ContentBrowserTreeRow[] = [
      {
        id: "assets",
        kind: "folder",
        label: "assets",
        depth: 0,
        hasChildren: true,
        expanded: true,
        path: "assets",
      },
      {
        id: "assets/Hero.class.hasset",
        kind: "asset",
        label: "Hero",
        depth: 1,
        hasChildren: false,
        expanded: true,
        path: "assets/Hero.class.hasset",
        guid: "hero-1",
      },
      {
        id: "assets/fx",
        kind: "folder",
        label: "fx",
        depth: 1,
        hasChildren: false,
        expanded: true,
        path: "assets/fx",
      },
    ];
    const added = applyContentBrowserTreeSelect(
      "assets/fx",
      { additive: true },
      rows,
      {
        selectedGuids: new Set(["hero-1"]),
        selectedFolderPaths: new Set(),
        selectedFolderPath: "assets",
        anchorId: "assets/Hero.class.hasset",
      },
    );
    expect([...added.selectedGuids]).toEqual(["hero-1"]);
    expect([...added.selectedFolderPaths]).toEqual(["assets/fx"]);
    expect(added.selectedFolderPath).toBe("assets");

    const ranged = applyContentBrowserTreeSelect(
      "assets/fx",
      { range: true },
      rows,
      {
        selectedGuids: new Set(["hero-1"]),
        selectedFolderPaths: new Set(),
        selectedFolderPath: "assets",
        anchorId: "assets/Hero.class.hasset",
      },
    );
    expect([...ranged.selectedGuids]).toEqual(["hero-1"]);
    expect([...ranged.selectedFolderPaths]).toEqual(["assets/fx"]);
  });
});

describe("runWithContentBrowserImportBusy", () => {
  it("clears busy when convert/embed throws so Import stays enabled", async () => {
    let busy = false;
    let progressCleared = false;
    await expect(
      runWithContentBrowserImportBusy(
        (next) => {
          busy = next;
        },
        () => {
          progressCleared = true;
        },
        async () => {
          throw new Error("glTF import needs the matching .bin buffer");
        },
      ),
    ).rejects.toThrow(/\.bin buffer/i);
    expect(busy).toBe(false);
    expect(progressCleared).toBe(true);
  });
});


describe("Water asset authoring", () => {
  it("persists the defaults and its custom material dependency", () => {
    const result = buildNewAssetResult({ type: "Water", name: "Lagoon", guid: "water", parentClass: null });
    expect(result.payload).toEqual(createDefaultWaterDefinition());
    expect(result.chunks.some((chunk) => chunk.id === "document")).toBe(true);
    expect(assetHeaderDependencies("Water", { ...result.payload, materialGuid: "foam-material" })).toContain("foam-material");
  });

  it("starts a Surface Material as the starter water Material, and other domains as usual", () => {
    const water = buildNewAssetResult({ type: "Material", name: "Sea", guid: "sea", parentClass: null, waterMaterial: "realistic" });
    expect(water.payload).toEqual(createWaterMaterialDocument("Sea"));
    const particle = buildNewAssetResult({ type: "Material", name: "Spark", guid: "spark", parentClass: null, materialDomain: "particle", waterMaterial: "realistic" });
    expect(particle.payload).toEqual(createDefaultMaterialDocument("Spark", "particle"));
  });
});

it("creates editable render target documents and saves the texture's target dependency", () => {
  const target = buildNewAssetResult({ type: "RenderTarget", name: "Depth", guid: "target", parentClass: null });
  expect(target.type).toBe("RenderTarget");
  expect(JSON.parse(new TextDecoder().decode(target.chunks.find((chunk) => chunk.id === "document")!.data))).toMatchObject({ mode: "SceneColor", width: 512, height: 512 });
  const texture = buildNewAssetResult({ type: "RenderTargetTexture", name: "Depth Sample", guid: "texture", parentClass: null });
  expect(texture.payload).toEqual({ renderTargetGuid: null });
  expect(assetHeaderDependencies("RenderTargetTexture", { ...texture.payload, renderTargetGuid: "target" })).toEqual(["target"]);
});

it("creates a capture subclass with an editable capture component", () => {
  const result = buildNewAssetResult({ type: "Class", name: "Security Camera", guid: "capture-class", parentClass: "RenderTargetCapture" });
  expect(result.payload.components).toEqual([expect.objectContaining({ classId: "RenderTargetCaptureComponent", properties: expect.objectContaining({ captureOnlyActors: false, actorIds: [] }) })]);
  expect(buildParentClassTreeRows([]).some((row) => row.id === "RenderTargetCapture" && row.parentClassId === "Actor")).toBe(true);
});
