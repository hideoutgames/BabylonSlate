import { describe, expect, it, vi } from "vitest";
import {
  AssetRegistry,
  createExtensionSettings,
  normalizeExtensionContributions,
  projectContentRoot,
  readCodeAsset,
  contentEntryNameError,
} from "@haptic/assets";
import { encodeHasset } from "@haptic/assets/hasset";
import { MemoryStorageAdapter, PendingWriteStorage } from "@haptic/vfs";
import type { IndexedAsset, ImportResult } from "@haptic/assets";
import type { SerializedScene } from "@haptic/core";
import { createExtensionAsset, createPickerAsset, createProjectAsset } from "./create-project-asset";
import { extensionAssetTypes } from "./extension-asset-types";
import { classIdFromClassAsset } from "./class-asset-lookup";
import { codeParentCatalog, resolveCodeParent } from "./code-header";

async function registryWith(
  files: Array<{ path: string; type: string; name: string; parentClass?: string }>,
  engineFiles: Array<{ path: string; type: string; name: string }> = [],
  /** Writable project plugin content roots (`plugins/Foo/assets`). */
  pluginRoots: string[] = [],
): Promise<AssetRegistry> {
  const write = async (
    storage: MemoryStorageAdapter,
    file: { path: string; type: string; name: string; parentClass?: string },
  ) => {
    await storage.mkdir(file.path.slice(0, file.path.lastIndexOf("/")), true);
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [], requiredVariableNames: [],
        guid: `guid-${file.path}`,
        type: file.type,
        name: file.name,
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: file.parentClass ?? null,
        payload: {},
      },
      chunks: [],
    });
    await storage.writeBinary(file.path, bytes);
  };
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  for (const file of files) await write(storage, file);
  // The editor's project storage: picker creations stay unsaved in its pending writes.
  const pending = new PendingWriteStorage(storage);
  const registry = new AssetRegistry(pending, { pendingWrites: pending });
  await registry.mountRoot(projectContentRoot());
  for (const pathPrefix of pluginRoots) {
    await storage.mkdir(pathPrefix, true);
    await registry.mountRoot({ id: `plugin:${pathPrefix}`, kind: "plugin", pathPrefix });
  }
  if (engineFiles.length > 0) {
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    for (const file of engineFiles) await write(engine, file);
    await registry.mountRoot({
      id: "plugin:engine-1",
      kind: "plugin",
      pathPrefix: "starter/assets",
      readOnly: true,
      storage: engine,
    });
  }
  return registry;
}

describe("createPickerAsset", () => {
  it("creates a Save Game definition through the standard asset registry, unsaved until Save All", async () => {
    const registry = await registryWith([]);
    const asset = await createPickerAsset({ registry, ownerPath: null, openDocuments: [], type: "SaveGame", name: "Player Progress" });
    expect(asset.path).toBe("assets/Player_Progress.savegame.hasset");
    expect(asset.header.name).toBe("Player Progress");
    expect(registry.isUnsaved(asset.path)).toBe(true);
    expect(asset.header.type).toBe("SaveGame");
    expect(asset.header.payload).toEqual({ id: asset.header.guid, schemaVersion: 1, fields: [] });
    expect(registry.getByGuid(asset.header.guid)).toBeDefined();
  });
  it("creates a uniquely named asset beside the owning document", async () => {
    const registry = await registryWith([
      { path: "assets/Levels/Main.scene.hasset", type: "Scene", name: "Main" },
      { path: "assets/Levels/NewMaterial.material.hasset", type: "Material", name: "NewMaterial" },
      { path: "assets/NewMaterial_1.material.hasset", type: "Material", name: "NewMaterial_1" },
    ]);

    const created = await createPickerAsset({
      registry,
      ownerPath: "assets/Levels/Main.scene.hasset",
      openDocuments: [],
      type: "Material",
    });
    const named = await createPickerAsset({
      registry,
      ownerPath: "assets/Levels/Main.scene.hasset",
      openDocuments: [],
      type: "Material",
      name: "Lava Glow",
    });

    expect(created.path).toBe("assets/Levels/NewMaterial_2.material.hasset");
    expect(created.header.name).toBe("NewMaterial 2");
    expect(named.path).toBe("assets/Levels/Lava_Glow.material.hasset");
    expect(named.header.name).toBe("Lava Glow");
    expect(registry.getByGuid(created.header.guid)?.path).toBe(created.path);
  });

  it("writes new Materials in the requested domain", async () => {
    const registry = await registryWith([]);

    const particle = await createPickerAsset({
      registry,
      ownerPath: null,
      openDocuments: [],
      type: "Material",
      materialDomain: "particle",
    });
    const userInterface = await createPickerAsset({
      registry,
      ownerPath: null,
      openDocuments: [],
      type: "Material",
      materialDomain: "ui",
    });
    const surface = await createPickerAsset({
      registry,
      ownerPath: null,
      openDocuments: [],
      type: "Material",
    });

    expect(particle.header.payload.domain).toBe("particle");
    expect(userInterface.header.payload.domain).toBe("ui");
    expect(surface.header.payload.domain).toBe("surface");
  });

  it("keeps Class ids unique across folders and engine classes", async () => {
    const registry = await registryWith([
      { path: "assets/Characters/Hero.class.hasset", type: "Class", name: "Hero", parentClass: "Actor" },
      { path: "assets/Game/GameInstance_1.class.hasset", type: "Class", name: "GameInstance_1", parentClass: "GameInstance" },
      { path: "assets/Game/Big_Boss.class.hasset", type: "Class", name: "Big_Boss", parentClass: "Actor" },
      { path: "assets/Levels/Main.scene.hasset", type: "Scene", name: "Main" },
    ]);
    const create = (name: string) =>
      createPickerAsset({
        registry,
        ownerPath: "assets/Levels/Main.scene.hasset",
        openDocuments: [],
        type: "Class",
        name,
        parentClass: "Hero",
      });

    const hero = await create("Hero");
    const spaced = await create(" Boss Fight! ");
    // Its class id `Big_Boss` is another folder's Class's.
    const sameId = await create("Big Boss");
    const engine = await create("Actor");
    const copy = await create("GameInstance_1");
    // Class ids compare without case.
    const lower = await create("hero");

    expect(hero.path).toBe("assets/Levels/Hero_2.class.hasset");
    expect(hero.header).toMatchObject({ name: "Hero", parentClass: "Hero" });
    expect(spaced.path).toBe("assets/Levels/Boss_Fight.class.hasset");
    expect(spaced.header.name).toBe("Boss Fight!");
    expect(sameId.path).toBe("assets/Levels/Big_Boss_2.class.hasset");
    expect(sameId.header.name).toBe("Big Boss");
    expect(engine.path).toBe("assets/Levels/Actor_2.class.hasset");
    expect(copy.path).toBe("assets/Levels/GameInstance_1_2.class.hasset");
    // `hero 2` would be `hero_2`, the first one's class id in another case.
    expect([lower.path, lower.header.name]).toEqual(["assets/Levels/hero_2_2.class.hasset", "hero 2"]);
    expect(new Set([hero, spaced, sameId, engine, copy, lower].map((asset) => classIdFromClassAsset(asset).toLowerCase())).size).toBe(6);
  });

  it("refuses Class parents that New Asset does not offer, before writing", async () => {
    const registry = await registryWith([
      { path: "assets/Layers/Fog.class.hasset", type: "Class", name: "Fog", parentClass: "SceneLayer" },
    ]);
    const before = registry.list().length;

    for (const parentClass of ["MeshComponent", "Fog"]) {
      await expect(
        createPickerAsset({
          registry,
          ownerPath: null,
          openDocuments: [],
          type: "Class",
          name: "Child",
          parentClass,
        }),
      ).rejects.toThrow(`cannot be a child of ${parentClass}`);
    }
    expect(registry.list()).toHaveLength(before);
  });

  it("creates in a project plugin's content root from its settings document", async () => {
    const registry = await registryWith([], [], ["plugins/Tools/assets"]);

    const created = await createPickerAsset({
      registry,
      ownerPath: "plugins/Tools/Tools.plugin.hasset",
      openDocuments: [],
      type: "Class",
      name: "Cleanup",
      parentClass: "EditorUtilityObject",
    });

    expect(created.rootId).toBe("plugin:plugins/Tools/assets");
    expect(created.path).toBe("plugins/Tools/assets/Cleanup.class.hasset");
  });

  it("falls back to the project assets root for read-only or missing owners", async () => {
    const registry = await registryWith(
      [],
      [{ path: "starter/assets/Demo/Intro.scene.hasset", type: "Scene", name: "Intro" }],
    );

    const fromPlugin = await createPickerAsset({
      registry,
      ownerPath: "starter/assets/Demo/Intro.scene.hasset",
      openDocuments: [],
      type: "RenderTarget",
    });
    const fromNothing = await createPickerAsset({
      registry,
      ownerPath: undefined,
      openDocuments: [],
      type: "RenderTarget",
    });

    expect(fromPlugin.rootId).toBe("project");
    expect(fromPlugin.path).toBe("assets/NewRenderTarget.rendertarget.hasset");
    expect(fromNothing.path).toBe("assets/NewRenderTarget_2.rendertarget.hasset");
    expect(fromNothing.header.name).toBe("NewRenderTarget 2");
  });
});

describe("createProjectAsset", () => {
  it.each([
    // [type, typed name, file, header name, payload name (none for a kind without one)]
    ["Sprite", "Player Sprite", "assets/Player_Sprite.sprite.hasset", "Player Sprite", undefined],
    ["Material", "My Material", "assets/My_Material.material.hasset", "My Material", "My Material"],
    ["Class", "My Hero", "assets/My_Hero.class.hasset", "My Hero", undefined],
    ["GlobalEvent", "  Score Changed  ", "assets/Score_Changed.globalevent.hasset", "Score Changed", "Score Changed"],
  ] as const)("names a new %s's file by the file-name rule and keeps %j as its display name", async (type, typed, path, name, payloadName) => {
    const registry = await registryWith([]);
    const created = await createProjectAsset({ registry, rootId: "project", folderRelative: "", type, name: typed });
    expect({ path: created.path, name: created.header.name, payloadName: (created.header.payload as { name?: unknown }).name })
      .toEqual({ path, name, payloadName });
  });

  it("writes every typed name to a safe ASCII file, numbered on a collision in any case, and keeps the name as typed", async () => {
    const registry = await registryWith([
      { path: "assets/Names/Dup.hasset", type: "Enum", name: "Dup" },
      { path: "assets/Names/Cafe.hasset", type: "Enum", name: "Cafe" },
    ]);
    const create = async (name: string) => {
      try {
        const asset = await createProjectAsset({ registry, rootId: "project", folderRelative: "Names", type: "Enum", name });
        return [asset.path, asset.header.name];
      } catch (error) {
        return [(error as Error).message];
      }
    };
    const rows: Array<[string, ...string[]]> = [];
    for (const typed of [
      "Hero Ship", "Café", "Москва", "日本", "名前", "Hero 🤖", "🤖", "★", "CON", " ..hidden ", "x".repeat(300), "dup", "Dup", "",
    ]) rows.push([typed, ...(await create(typed))]);
    expect(rows).toEqual([
      ["Hero Ship", "assets/Names/Hero_Ship.hasset", "Hero Ship"],
      // `Cafe` is another asset's file: the transliterated stem is numbered.
      ["Café", "assets/Names/Cafe_2.hasset", "Café"],
      ["Москва", "assets/Names/Moskva.hasset", "Москва"],
      // Letters the table cannot transliterate stay in the file name.
      ["日本", "assets/Names/日本.hasset", "日本"],
      ["名前", "assets/Names/名前.hasset", "名前"],
      ["Hero 🤖", "assets/Names/Hero.hasset", "Hero 🤖"],
      // Nothing left: a usable stem, unique for the second such name.
      ["🤖", "assets/Names/Asset.hasset", "🤖"],
      ["★", "assets/Names/Asset_2.hasset", "★"],
      ["CON", "assets/Names/CON_.hasset", "CON"],
      // Leading dots and outer spaces never reach the file (a trailing period is refused, as for folders).
      [" ..hidden ", "assets/Names/hidden.hasset", "..hidden"],
      ["x".repeat(300), `assets/Names/${"x".repeat(64)}.hasset`, "x".repeat(300)],
      // A name another asset of the kind shows, in any case, is refused; the file never decides.
      ["dup", 'An asset named "dup" already exists in this folder.'],
      ["Dup", 'An asset named "Dup" already exists in this folder.'],
      ["", "Enter a name."],
    ]);
  });

  it("keeps a Japanese Class's file name and gives it an ASCII class id; a Code asset declares that id", async () => {
    const registry = await registryWith([]);
    const hero = await createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "勇者" });
    expect([hero.path, hero.header.name, classIdFromClassAsset(hero)]).toEqual(["assets/勇者.class.hasset", "勇者", "Class_95b257"]);
    const door = await createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Code", name: "勇者 Door", parentClass: "Actor" });
    expect([door.path, classIdFromClassAsset(door)]).toEqual(["assets/勇者_Door.code.hasset", "Door_4a3e6b"]);
    const read = await readCodeAsset(registry.storageFor("project"), door.path);
    expect(read.source).toMatch(/^export default class Door_4a3e6b extends Actor \{/);
  });

  it("derives a spaced Class's class id from its safe file stem", async () => {
    const registry = await registryWith([]);
    const created = await createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "My Hero" });
    expect(classIdFromClassAsset(created)).toBe("My_Hero");
  });

  it.each([
    ["", "Enter a name."],
    ["   ", "Enter a name."],
    ["..", "Choose a name other than . or ...",],
    ["Sky/Box", "Names cannot contain path separators or these characters: : * ? \" < > |."],
    ["Rain:Heavy", "Names cannot contain path separators or these characters: : * ? \" < > |."],
    ["Later.", "Names cannot end with a period."],
  ])("refuses %j with the message Rename shows, writing nothing", async (typed, message) => {
    const createAsset = vi.fn();
    await expect(createProjectAsset({ registry: { createAsset }, rootId: "project", folderRelative: "", type: "Sprite", name: typed }))
      .rejects.toThrow(message);
    expect(contentEntryNameError(typed)).toBe(message);
    expect(createAsset).not.toHaveBeenCalled();
  });

  it("refuses a Class parent at the inheritance depth limit before writing", async () => {
    const createAsset = vi.fn();
    const parentOf = (id: string) => {
      const depth = Number(id.slice(1));
      return depth > 0 ? `C${depth - 1}` : null;
    };

    await expect(
      createProjectAsset({
        registry: { createAsset },
        rootId: "project",
        folderRelative: "",
        type: "Class",
        name: "TooDeep",
        parentClass: "C15",
        classParentOf: parentOf,
      }),
    ).rejects.toThrow(/at most 16 levels/);
    expect(createAsset).not.toHaveBeenCalled();
  });

  it("frames a new Scene's Layer Camera bounds as the project's scene camera framing says, with no camera actor", async () => {
    const createAsset = vi.fn(async (_rootId: string, _path: string, result: ImportResult) => ({ header: { payload: result.payload } }) as unknown as IndexedAsset);
    const scene = async (sceneCameraFraming?: { orthographicSize: number; cameraBounds2D: { width: number; height: number } }) => {
      createAsset.mockClear();
      await createProjectAsset({ registry: { createAsset }, rootId: "project", folderRelative: "", type: "Scene", name: "Level", sceneCameraFraming });
      const payload = createAsset.mock.calls[0]![2].payload as unknown as SerializedScene;
      return { bounds: payload.settings.cameraBounds2D, actors: payload.actors.length };
    };
    expect(await scene({ orthographicSize: 1.8, cameraBounds2D: { width: 6.4, height: 3.6 } })).toEqual({ bounds: { width: 6.4, height: 3.6 }, actors: 0 });
    expect(await scene()).toEqual({ bounds: { width: 1600, height: 900 }, actors: 0 });
  });
});

describe("createProjectAsset for Code", () => {
  const create = async (name: string, parentClass: string, classParentOf?: (id: string) => string | null) => {
    const createAsset = vi.fn(async (_rootId: string, _path: string, result: ImportResult) => ({ header: { payload: result.payload } }) as unknown as IndexedAsset);
    await createProjectAsset({ registry: { createAsset }, rootId: "project", folderRelative: "Doors", type: "Code", name, parentClass, classParentOf });
    return createAsset.mock.calls[0]!;
  };

  it("writes the Class Name's class with its parent's lifecycle, named after it", async () => {
    const [, path, result] = await create("SlidingDoor", "Door", (id) => (id === "Door" ? "Actor" : null));
    expect(path).toBe("Doors/SlidingDoor.code.hasset");
    expect(result).toMatchObject({ type: "Code", name: "SlidingDoor", parentClass: "Door" });
    expect(result.payload).toEqual({
      source: "export default class SlidingDoor extends Door {\n  constructor() {\n    super();\n    this.tickEnabled = true;\n  }\n\n  override beginPlay() {\n    super.beginPlay();\n  }\n\n  override tick(deltaSeconds: number) {\n    super.tick(deltaSeconds);\n  }\n\n  override destroyed() {\n    super.destroyed();\n  }\n}\n",
      // Its header names the class from the start, so other Code finds it, and does after a rename, before its first edit.
      codeClassName: "SlidingDoor",
    });
  });

  it("stays unsaved in memory, and reads and compiles from there, until Save All", async () => {
    const registry = await registryWith([]);
    const created = await createProjectAsset({ registry, pending: true, rootId: "project", folderRelative: "", type: "Code", name: "Door", parentClass: "Actor" });
    expect(registry.isUnsaved(created.path)).toBe(true);
    expect(created.header.payload).toMatchObject({ codeClassName: "Door" });
    // The `.ts` is the only copy of the source.
    expect(created.header.payload).not.toHaveProperty("source");
    // The settings from the unsaved `.code.hasset`, the source from its unsaved `.ts`.
    const read = await readCodeAsset(registry.storageFor("project"), created.path);
    expect(read.source).toContain("export default class Door extends Actor");
    const { compileCodeDocuments } = await import("../services/code-compiler");
    const { bundles, diagnostics } = await compileCodeDocuments(
      [{ path: created.path, content: { ...read.settings, source: read.source }, parentClassId: "Actor" }],
      { parentOf: () => null, codeClassIds: new Set(["Door"]) },
    );
    expect(diagnostics).toEqual([]);
    expect(bundles.map((bundle) => [bundle.classId, bundle.entryPoints.map((point) => point.name)]))
      .toEqual([["Door", ["__define", "onBeginPlay", "onTick", "onDestroyed"]]]);
  });

  it("names a Code parent in extends by the class its source declares (Create Child Code)", async () => {
    const createAsset = vi.fn(async (_rootId: string, _path: string, result: ImportResult) => ({ header: { payload: result.payload } }) as unknown as IndexedAsset);
    const list = () => [{ path: "assets/Door.code.hasset", header: { type: "Code", name: "Door", parentClass: "Actor", payload: { codeClassName: "DoorClass" } } }] as unknown as IndexedAsset[];
    await createProjectAsset({ registry: { createAsset, list }, rootId: "project", folderRelative: "", type: "Code", name: "Sliding", parentClass: "Door",
      classParentOf: (id) => (id === "Door" ? "Actor" : null) });
    const [, , result] = createAsset.mock.calls[0]!;
    expect(result.parentClass).toBe("Door");
    expect(String(result.payload.source)).toMatch(/^export default class Sliding extends DoorClass \{\n {2}constructor\(\) \{/);
  });

  it("names a Code parent never edited since it was made by the class New Asset wrote (Create Child Code)", async () => {
    const createAsset = vi.fn(async (_rootId: string, _path: string, result: ImportResult) => ({ header: { payload: result.payload } }) as unknown as IndexedAsset);
    // Its header has no class name: only an edited document's save reads its source.
    const parent = { path: "assets/2D_Door.code.hasset", header: { type: "Code", name: "2D Door", parentClass: "Actor", payload: {} } } as unknown as IndexedAsset;
    await createProjectAsset({ registry: { createAsset, list: () => [parent] }, rootId: "project", folderRelative: "", type: "Code", name: "Glass Door", parentClass: "2D_Door",
      classParentOf: (id) => (id === "2D_Door" ? "Actor" : null) });
    expect(String(createAsset.mock.calls[0]![2].payload.source)).toMatch(/^export default class Glass_Door extends _2D_Door \{/);
    // Other Code finds it by the same name.
    expect(resolveCodeParent("_2D_Door", codeParentCatalog([parent]), "Glass_Door")).toEqual({ parentClassId: "2D_Door" });
  });

  it("takes any display name: the class is its safe file stem, an identifier in the source", async () => {
    const [, spacedPath, spaced] = await create("Sliding Door", "Actor");
    expect([spacedPath, spaced.name]).toEqual(["Doors/Sliding_Door.code.hasset", "Sliding Door"]);
    expect(String(spaced.payload.source)).toMatch(/^export default class Sliding_Door extends Actor \{/);
    const [, digitPath, digit] = await create("2D Door", "Actor");
    expect(digitPath).toBe("Doors/2D_Door.code.hasset");
    expect(String(digit.payload.source)).toMatch(/^export default class _2D_Door extends Actor \{/);
    // Without the registry's numbering (a bare write), an engine class id is refused.
    await expect(create("Actor", "Actor")).rejects.toThrow('"Actor" is an engine class name. Choose another name.');
  });
});

describe("createExtensionAsset", () => {
  it("writes a plain .hasset of the extension's type holding every field's default", async () => {
    const registry = await registryWith([]);
    const [type] = extensionAssetTypes([{
      extensionGuid: "weather", folderName: "weather", folderPath: "extensions/weather", settingsPath: "extensions/weather/extension.json",
      contentPath: "extensions/weather/assets", source: "project", readOnly: false,
      settings: { ...createExtensionSettings("Weather", "weather"), contributes: normalizeExtensionContributions({ assetTypes: [{
        id: "preset", title: "Weather Preset", sections: [{ id: "sky", title: "Sky", fields: [
          { id: "rain", label: "Rain", type: "number", default: 2 },
          { id: "kind", label: "Kind", type: "choice", options: [{ value: "drizzle", label: "Drizzle" }, { value: "storm", label: "Storm" }] },
        ] }],
      }] }) },
    }]);

    const asset = await createExtensionAsset({ registry, rootId: projectContentRoot().id, folderRelative: "Weather", type: type!, name: " Rain Storm " });

    expect(asset.path).toBe("assets/Weather/Rain_Storm.hasset");
    expect(asset.header.type).toBe("extension.weather.preset");
    // Opening requires the current format version, so a new asset must not be version 0.
    expect(asset.header.version).toBe(1);
    expect(asset.header.name).toBe("Rain Storm");
    expect(asset.header.payload).toEqual({ rain: 2, kind: "drizzle" });
  });

  it("starts an asset of a graph type with its fields' defaults and an empty graph", async () => {
    const registry = await registryWith([]);
    const [type] = extensionAssetTypes([{
      extensionGuid: "dialogue", folderName: "dialogue", folderPath: "extensions/dialogue", settingsPath: "extensions/dialogue/extension.json",
      contentPath: "extensions/dialogue/assets", source: "project", readOnly: false,
      settings: { ...createExtensionSettings("Dialogue", "dialogue"), contributes: { assetTypes: [{
        id: "dialogue", title: "Dialogue", editorOnly: false, graph: "dialogue",
        sections: normalizeExtensionContributions({ assetTypes: [{ id: "d", title: "D", sections: [{ id: "main", title: "Main", fields: [
          { id: "title", label: "Title", type: "text", default: "Intro" },
        ] }] }] }).assetTypes![0]!.sections,
      }], graphTypes: [{ id: "dialogue", displayName: "Dialogue", pinTypes: [], nodes: [] }] } },
    }]);

    const asset = await createExtensionAsset({ registry, rootId: projectContentRoot().id, folderRelative: "", type: type!, name: "Intro" });

    expect(asset.header.type).toBe("extension.dialogue.dialogue.graph");
    expect(asset.header.payload).toEqual({ title: "Intro", graph: { nodes: expect.any(Array), edges: [] } });
  });
});
