import { describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createSkyboxComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import {
  collectAssetDependencyMetadata,
  createDefaultParticleEmitterPayload,
  createDefaultParticleSystemPayload,
} from "@haptic/assets";
import { collectExportReachability, collectHeaderReachability, startupAssets } from "./closure";
import { MISSING_STARTUP_SCENE_MESSAGE } from "./constants";
import type { ExportIndexedAsset } from "./types";

function asset(
  partial: Partial<ExportIndexedAsset> &
    Pick<ExportIndexedAsset, "guid" | "type" | "name">,
): ExportIndexedAsset {
  return {
    dependencies: [],
    rootId: "project",
    parentClass: null,
    // A Class's compile id is its file stem; fixtures name the file after the Class.
    ...(partial.type === "Class" ? { path: `assets/${partial.name}.class.hasset` } : {}),
    ...partial,
  };
}

describe("startupAssets", () => {
  const parents: Record<string, string> = { Base: "GameSubsystem", System: "Base", Session: "GameInstance", Tag: "RichText2DDecorator" };
  const start = (settings: Partial<Parameters<typeof startupAssets>[0]> = {}) => startupAssets({
    pluginEnabledGuids: new Set(["on"]), parentOf: (id) => parents[id], ...settings,
    assets: [
      ...Object.entries(parents).map(([name, parentClass]) => asset({ guid: name.toLowerCase(), type: "Class", name, parentClass })),
      asset({ guid: "hero", type: "Class", name: "Hero", parentClass: "Actor" }),
      asset({ guid: "jump", type: "InputAction", name: "Jump" }),
      asset({ guid: "off-jump", type: "InputAction", name: "Off", rootId: "plugin:off" }),
    ],
  });
  it("lists the Input assets, subsystem Classes with their bases, Classes named only by text and what the settings name", () => {
    expect(start({ gameInstanceClass: "Session", audioMixerGuid: "mixer", renderAssetGuids: ["lut"] })).toEqual({
      inputAssets: ["jump"], subsystemClasses: ["base", "system"], namedClasses: ["tag"], gameInstance: "session", settingAssets: ["mixer", "lut"],
    });
  });
  it("has no Game Instance when no Class asset is the one the project names", () => {
    expect(start({ gameInstanceClass: "Vanished" }).gameInstance).toBeNull();
    expect(start().gameInstance).toBeNull();
  });
});

describe("collectExportReachability", () => {
  it("packs the assets a Code class loads, and the Global Events it calls, by a literal Asset Reference, as its saved dependencies list them", () => {
    const source = "export default class Door extends Actor {\n  beginPlay() { Engine.Assets.loadAsset<Texture>(\"assets/Rock.texture.hasset#rock\"); }\n" +
      "  open() { Engine.GlobalEvents.call(\"assets/Opened.globalevent.hasset#opened\", {}); }\n}\n";
    const metadata = collectAssetDependencyMetadata("Code", { source }, { parentClass: "Actor" });
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      assets: [
        asset({ guid: "scene", name: "Scene", type: "Scene", dependencies: ["door"] }),
        asset({ guid: "door", name: "Door", type: "Code", path: "assets/Door.code.hasset", ...metadata }),
        asset({ guid: "rock", name: "Rock", type: "Texture" }),
        asset({ guid: "opened", name: "Opened", type: "GlobalEvent" }),
        asset({ guid: "unused", name: "Unused", type: "Texture" }),
      ],
      sceneByGuid: () => null, graphByGuid: () => null,
    });
    expect(result.ok && result.value.guids).toEqual(["door", "opened", "rock", "scene"]);
  });
  it.each<[string, Record<string, unknown>]>([
    ["Material", { domain: "surface", nodes: [], edges: [], preview: { mesh: "custom", customMeshGuid: "statue" } }],
    ["AnimationGraph3D", { previewModelGuid: "statue", stateMachine: { states: [], transitions: [] } }],
    ["BlendSpace", { previewModelGuid: "statue", samples: [] }],
    ["Skeleton", { modelGuid: "statue", kind: "skin", bones: [] }],
  ])("leaves out the Model a %s is only previewed on, and packs one the game uses too", (type, payload) => {
    const guids = (sceneDependencies: string[]) => {
      const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => null,
        assets: [
          asset({ guid: "scene", name: "Scene", type: "Scene", dependencies: ["look", ...sceneDependencies] }),
          asset({ guid: "look", name: "Look", type, dependencies: collectAssetDependencyMetadata(type, payload).dependencies }),
          asset({ guid: "statue", name: "Statue", type: "Model", dependencies: ["marble"] }),
          asset({ guid: "marble", name: "Marble", type: "Texture" }),
        ],
        sceneByGuid: () => null, graphByGuid: () => null, payloadByGuid: (guid) => guid === "look" ? payload : null,
      });
      return result.ok && result.value.guids;
    };
    expect(guids([])).toEqual(["look", "scene"]);
    expect(guids(["statue"])).toEqual(["look", "marble", "scene", "statue"]);
  });
  it("includes registered debug commands and their deferred resources without requiring scene references", () => {
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => null,
      assets: [asset({ guid: "scene", name: "Scene", type: "Scene" }),
        asset({ guid: "command", name: "Teleport", type: "Class", parentClass: "DebugCommand", dependencies: ["later"],
          consoleCommand: { name: "teleport", category: "game", description: "", parameters: [] } }),
        asset({ guid: "later", name: "Later", type: "Scene" })],
      sceneByGuid: () => null, graphByGuid: () => null,
    });
    expect(result.ok && result.value.guids).toEqual(["command", "later", "scene"]);
    // A command loads when it runs, not when the game starts.
    expect(result.ok && [...result.value.startupGuids]).toEqual([]);
  });
  it("packs owned entries, their definition and typed nested dependencies without packing entry paths or text", () => {
    const schema = [
      { id: "assetGuid", name: "assetGuid", typeId: "string" },
      { id: "Spawn", name: "Spawn", typeId: "class", typeClassId: "Hero" },
      { id: "Stats", name: "Stats", typeId: "struct", typeClassId: "stats", fields: [
        { id: "Icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
        { id: "classId", name: "classId", typeId: "string" },
        { id: "Grade", name: "Grade", typeId: "enum", typeClassId: "grade" },
      ] },
    ];
    const payloads: Record<string, unknown> = {
      tree: { kind: "dataTree", defaultDefinitionGuid: "weapon", entries: [{ id: "local-entry-id", parentId: null, name: "unused", values: {
        assetGuid: "unused", Stats: { Icon: "texture", classId: "unused", Grade: "Common" }, Spawn: "Hero",
      }, schema }, { id: "second", parentId: "local-entry-id", name: "Second", values: { icon: "fallback-texture", label: "unused" } },
      { id: "override-entry", parentId: null, name: "Override", definitionGuid: "override", values: { icon: "override-texture" } },
      { id: "group", parentId: "override-entry", name: "Group", definitionGuid: null, values: { icon: "unused" } }] },
      weapon: { kind: "dataDefinition", fields: [
        { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
        { id: "label", name: "Label", typeId: "string" },
      ] },
      override: { kind: "dataDefinition", fields: [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" }] },
    };
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      assets: [
        asset({ guid: "scene", name: "Scene", type: "Scene", dependencies: ["host"] }),
        asset({ guid: "host", name: "Host", type: "Class" }),
        asset({ guid: "tree", name: "Weapons", type: "DataTree" }),
        asset({ guid: "weapon", name: "Weapon", type: "DataDefinition" }),
        asset({ guid: "stats", name: "Stats", type: "Structure" }),
        asset({ guid: "grade", name: "Grade", type: "Enum" }),
        asset({ guid: "hero", name: "Hero", type: "Class" }),
        asset({ guid: "texture", name: "Icon", type: "Texture" }),
        asset({ guid: "fallback-texture", name: "Fallback", type: "Texture" }),
        asset({ guid: "override", name: "Override", type: "DataDefinition" }),
        asset({ guid: "override-texture", name: "Override Icon", type: "Texture" }),
        asset({ guid: "unused", name: "Unreferenced", type: "Texture" }),
      ], sceneByGuid: () => createDefaultScene(), graphByGuid: (guid) => guid === "host" ? { edges: [], nodes: [
        { id: "read", type: "data.readEntry", position: { x: 0, y: 0 }, data: { properties: { "default:tree": "tree", "default:entryPath": "unused" } } },
        { id: "list", type: "data.getChildren", position: { x: 0, y: 0 }, data: { properties: { "default:tree": "tree" } } },
      ] } : null, payloadByGuid: (guid) => payloads[guid] ?? null });
    expect(result).toMatchObject({ ok: true, value: { guids: ["fallback-texture", "grade", "hero", "host", "override", "override-texture", "scene", "stats", "texture", "tree", "weapon"] } });
  });
  it("packs the Data Tree a Save Game's Data Tree Entry field names, as it packs an asset field's value", () => {
    const ref = (Tree: string) => ({ Tree, Entry: "Weapons/Sword", EntryId: "e-sword" });
    const field = { type: "struct", structId: "engine:DataTreeEntry" };
    const progress = { id: "progress", schemaVersion: 1, fields: [
      { id: "one", name: "One", ...field, defaultValue: ref("items") },
      { id: "many", name: "Many", ...field, container: "array", defaultValue: [ref("armor"), ref("")] },
      { id: "badge", name: "Badge", type: "asset", defaultValue: "badge" },
    ] };
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => null,
      assets: [
        asset({ guid: "scene", name: "Scene", type: "Scene", dependencies: ["save"] }),
        asset({ guid: "save", name: "Progress", type: "SaveGame" }),
        asset({ guid: "badge", name: "Badge", type: "Texture" }),
        ...["items", "armor", "unused"].map((guid) => asset({ guid, name: guid, type: "DataTree" })),
      ],
      sceneByGuid: () => null, graphByGuid: () => null, payloadByGuid: (guid) => guid === "save" ? progress : null,
    });
    expect(result.ok && result.value.guids).toEqual(["armor", "badge", "items", "save", "scene"]);
  });

  it("resolves a class reference by the compile id of the Class file, never by a display name", () => {
    const scene = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "main" })] };
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      assets: [
        asset({ guid: "scene", name: "Start", type: "Scene" }),
        asset({ guid: "main-class", name: "main.class", type: "Class", path: "assets/main.class.hasset" }),
        asset({ guid: "named-main", name: "main", type: "Class", path: "assets/Other.class.hasset" }),
        asset({ guid: "main-scene", name: "main", type: "Scene" }),
      ], sceneByGuid: (guid) => guid === "scene" ? scene : null, graphByGuid: () => null });
    expect(result).toMatchObject({ ok: true, value: { guids: ["main-class", "scene"] } });
  });
  it("exports nested definition default assets when entries and nested snapshots are absent", () => {
    const payloads: Record<string, unknown> = {
      tree: { kind: "dataTree", defaultDefinitionGuid: "parent", entries: [] },
      parent: { kind: "dataDefinition", fields: [{ id: "child-field", name: "Child", typeId: "struct", typeClassId: "child", defaultValue: { icon: "texture", label: "unused" } }] },
      child: { kind: "dataDefinition", fields: [
        { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", defaultValue: "" },
        { id: "label", name: "Label", typeId: "string", defaultValue: "" },
      ] },
    };
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => null,
      assets: [asset({ guid: "scene", name: "Scene", type: "Scene", dependencies: ["tree"] }),
        asset({ guid: "tree", name: "Tree", type: "DataTree" }), asset({ guid: "parent", name: "Parent", type: "DataDefinition" }),
        asset({ guid: "child", name: "Child", type: "DataDefinition" }), asset({ guid: "texture", name: "Icon", type: "Texture" }),
        asset({ guid: "unused", name: "Unused", type: "Texture" })],
      sceneByGuid: () => createDefaultScene(), graphByGuid: () => null, payloadByGuid: (guid) => payloads[guid] ?? null });
    expect(result).toMatchObject({ ok: true, value: { guids: ["child", "parent", "scene", "texture", "tree"] } });
  });
  it("packs non-texture variable assets and their transitive dependencies", () => {
    const graph: SerializedGraph = { nodes: [], edges: [], members: [
      { id: "clips", kind: "variable", name: "Clips", typeId: "asset", typeClassId: "Audio", container: "array", defaultValue: ["clip"] },
      { id: "name", kind: "variable", name: "Name", typeId: "string", defaultValue: "unused" },
    ] };
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      assets: [
        asset({ guid: "scene", name: "Scene", type: "Scene", dependencies: ["host"] }),
        asset({ guid: "host", name: "Host", type: "Class" }),
        asset({ guid: "clip", name: "Clip", type: "Audio", dependencies: ["channel"] }),
        asset({ guid: "channel", name: "Channel", type: "AudioChannel" }),
        asset({ guid: "unused", name: "Unused", type: "Audio" }),
      ], sceneByGuid: () => createDefaultScene(), graphByGuid: (guid) => guid === "host" ? graph : null });
    expect(result).toMatchObject({ ok: true, value: { guids: ["channel", "clip", "host", "scene"] } });
  });
  it("packs nested streamed scenes and their assets without requiring a Change Scene node", () => {
    const stream = (id: string, target: string) => createActor(id, id, { classId: "SceneStreamingActor", components: [
      { id: `${id}-component`, classId: "SceneStreamingComponent", properties: { sceneGuid: target, sceneName: target } },
    ] });
    const scenes: Record<string, SerializedScene> = {
      parent: { ...createDefaultScene(), actors: [stream("left", "child"), stream("right", "child")] },
      child: { ...createDefaultScene(), actors: [stream("nested", "leaf")] },
      leaf: { ...createDefaultScene(), actors: [createActor("mesh", "Mesh", { components: [
        { ...createMeshComponent("model", "model"), properties: { meshKind: "model", assetGuid: "model-asset" } },
      ] })] },
    };
    const result = collectExportReachability({ startupSceneGuid: "parent", pluginEnabledGuids: new Set(), parentOf: () => null,
      assets: [
        ...Object.keys(scenes).map((guid) => asset({ guid, type: "Scene", name: guid })),
        asset({ guid: "model-asset", type: "Model", name: "Model" }),
        asset({ guid: "unused", type: "Scene", name: "Unused" }),
      ], sceneByGuid: (guid) => scenes[guid] ?? null, graphByGuid: () => null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(["child", "leaf", "model-asset", "parent"]);
    expect([...result.value.bySceneGuid.get("leaf")!].sort()).toEqual(["leaf", "model-asset"]);
  });
  it("packs capture targets through material samplers and typed graph references", () => {
    const scene = { ...createDefaultScene(), actors: [createActor("screen", "Screen", {
      classId: "Monitor", components: [{ ...createMeshComponent("mesh"), properties: { materialGuid: "material" } }],
    })] };
    const result = collectExportReachability({
      startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      assets: [
        asset({ guid: "scene", type: "Scene", name: "Scene" }),
        asset({ guid: "class", type: "Class", name: "Monitor" }),
        asset({ guid: "material", type: "Material", name: "Screen" }),
        asset({ guid: "image", type: "RenderTargetTexture", name: "Image" }),
        asset({ guid: "depth", type: "RenderTarget", name: "Depth" }),
        asset({ guid: "normals", type: "RenderTarget", name: "Normals" }),
        asset({ guid: "unused", type: "RenderTarget", name: "Unused" }),
      ],
      sceneByGuid: (guid) => guid === "scene" ? scene : null,
      graphByGuid: (guid) => guid === "class" ? { nodes: [
        { id: "mode", type: "render-target.getMode", position: { x: 0, y: 0 }, data: { "default:target": "normals" } },
      ], edges: [], members: [{ id: "name", kind: "variable", name: "Label", typeId: "string", defaultValue: "unused" }] } : null,
      payloadByGuid: (guid) => guid === "material" ? { nodes: [{ type: "texture.sample", properties: { textureGuid: "image" } }] }
        : guid === "image" ? { renderTargetGuid: "depth" } : null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(["class", "depth", "image", "material", "normals", "scene"]);
  });

  it("packs Class variable constraints and defaults without scanning ordinary strings", () => {
    const graph: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        { id: "scalar", kind: "variable", name: "SpawnClass", typeId: "class", typeClassId: "SpawnBase", defaultValue: "SpawnChild" },
        { id: "array", kind: "variable", name: "Choices", typeId: "class", typeClassId: "Actor", container: "array", defaultValue: ["ArrayChild", { ignored: "Unused" }] },
        { id: "map", kind: "variable", name: "LocalChoices", functionId: "spawn", typeId: "class", typeClassId: "Actor", container: "map", keyTypeId: "string", defaultValue: [{ key: "Unused", value: "MapChild" }] },
        { id: "keys", kind: "variable", name: "Names", typeId: "string", container: "map", keyTypeId: "class", keyTypeClassId: "KeyBase", defaultValue: [{ key: "KeyChild", value: "Unused" }] },
        { id: "ordinary", kind: "variable", name: "Name", typeId: "string", defaultValue: "Unused" },
      ],
    };
    const model = createMeshComponent("prefab-mesh", "model");
    model.properties.assetGuid = "model-child";
    const result = collectExportReachability({
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        ...[
          ["class-host", "Host"],
          ["class-base", "SpawnBase"],
          ["class-spawn", "SpawnChild"],
          ["class-array", "ArrayChild"],
          ["class-map", "MapChild"],
          ["class-key-base", "KeyBase"],
          ["class-key", "KeyChild"],
          ["class-unused", "Unused"],
        ].map(([guid, name]) => asset({ guid: guid!, name: name!, type: "Class", parentClass: "Actor" })),
        asset({ guid: "model-child", type: "Model", name: "Child Model" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => "Actor",
      sceneByGuid: () => ({ ...createDefaultScene(), actors: [createActor("host", "Host", { classId: "Host" })] }),
      graphByGuid: (guid) => guid === "class-host"
        ? graph
        : guid === "class-spawn"
          ? { nodes: [], edges: [], components: [model] }
          : null,
    });
    expect(result).toMatchObject({
      ok: true,
      value: { guids: ["class-array", "class-base", "class-host", "class-key", "class-key-base", "class-map", "class-spawn", "model-child", "scene-main"] },
    });
  });

  it("packs Texture setter literals and typed variable defaults without scanning ordinary strings", () => {
    const graph: SerializedGraph = {
      members: [
        { id: "class-texture", kind: "variable", name: "Surface", typeId: "asset", typeClassId: "Texture", defaultValue: "tex-class" },
        { id: "local-textures", kind: "variable", name: "Choices", typeId: "asset", typeClassId: "Texture", functionId: "tint", container: "map", keyTypeId: "string", defaultValue: [{ key: "tex-unused", value: "tex-local" }] },
        { id: "ordinary-name", kind: "variable", name: "Name", typeId: "string", defaultValue: "tex-unused" },
      ],
      nodes: [], edges: [], functionGraphs: { tint: {
        nodes: [{ id: "texture", type: "material.setTextureParameter", position: { x: 0, y: 0 }, data: { "default:value": "tex-runtime", "default:name": "tex-unused" } }], edges: [],
      } },
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        asset({ guid: "class-hero", type: "Class", name: "Hero", parentClass: "Actor" }),
        asset({ guid: "tex-runtime", type: "Texture", name: "Tint" }),
        asset({ guid: "tex-class", type: "Texture", name: "Class Default" }),
        asset({ guid: "tex-local", type: "Texture", name: "Local Default" }),
        asset({ guid: "tex-unused", type: "Texture", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      sceneByGuid: () => ({ ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] }),
      graphByGuid: (guid) => guid === "class-hero" ? graph : null,
    });
    expect(result).toMatchObject({ ok: true, value: { guids: ["class-hero", "scene-main", "tex-class", "tex-local", "tex-runtime"] } });
  });
  it("reports per-scene reachability with deterministic shared dependency ownership inputs", () => {
    const assets = [
      asset({ guid: "scene-start", type: "Scene", name: "Start" }),
      asset({ guid: "scene-z", type: "Scene", name: "Zed" }),
      asset({ guid: "scene-a", type: "Scene", name: "Alpha" }),
      asset({ guid: "boot-only", type: "Texture", name: "Boot" }),
      asset({ guid: "shared", type: "Texture", name: "Shared" }),
    ];
    const scenes: Record<string, SerializedScene> = {
      "scene-start": {
        ...createDefaultScene(),
        settings: {
          ...createDefaultScene().settings,
          environmentTextureGuid: "boot-only",
          sceneLayers: [
            { assetGuid: "scene-z", zOrder: 0, enabled: true },
            { assetGuid: "scene-a", zOrder: 1, enabled: true },
          ],
        },
      },
      "scene-z": {
        ...createDefaultScene(),
        settings: {
          ...createDefaultScene().settings,
          environmentTextureGuid: "shared",
        },
      },
      "scene-a": {
        ...createDefaultScene(),
        settings: {
          ...createDefaultScene().settings,
          environmentTextureGuid: "shared",
        },
      },
    };
    const run = (registry: ExportIndexedAsset[]) =>
      collectExportReachability({
        startupSceneGuid: "scene-start",
        assets: registry,
        pluginEnabledGuids: new Set(),
        parentOf: () => null,
        sceneByGuid: (guid) => scenes[guid] ?? null,
        graphByGuid: () => null,
      });
    const first = run(assets);
    const reversed = run([...assets].reverse());
    expect(first.ok).toBe(true);
    expect(reversed.ok).toBe(true);
    if (!first.ok || !reversed.ok) return;
    const stable = (result: typeof first.value) =>
      [...result.bySceneGuid].map(([guid, refs]) => [guid, [...refs].sort()]);
    expect(stable(first.value)).toEqual(stable(reversed.value));
    expect(first.value.bySceneGuid.get("scene-start")).toEqual(
      new Set(["scene-start", "boot-only"]),
    );
    expect(first.value.bySceneGuid.get("scene-a")).toEqual(
      new Set(["scene-a", "shared"]),
    );
    expect(first.value.bySceneGuid.get("scene-z")).toEqual(
      new Set(["scene-z", "shared"]),
    );
  });

  it("does not infer dependencies from GUID text in ordinary strings", () => {
    const scene = createDefaultScene();
    scene.actors = [
      createActor("actor", "Narrator", {
        components: [
          {
            id: "text",
            classId: "2DTextComponent",
            properties: { text: "The secret id is unused-guid." },
          },
        ],
      }),
    ];
    const result = collectExportReachability({
      startupSceneGuid: "scene",
      assets: [
        asset({ guid: "scene", type: "Scene", name: "Main" }),
        asset({ guid: "unused-guid", type: "Texture", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result).toMatchObject({ ok: true, value: { guids: ["scene"] } });
  });
  it("fails when startupSceneGuid is missing", () => {
    const result = collectExportReachability({
      startupSceneGuid: null,
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => null,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe(MISSING_STARTUP_SCENE_MESSAGE);
  });

  it("fails when the startup scene guid is stale", () => {
    const result = collectExportReachability({
      startupSceneGuid: "missing-scene",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => null,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe(MISSING_STARTUP_SCENE_MESSAGE);
  });

  it("includes the GameInstance class and scene component asset guids", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      settings: {
        ...createDefaultScene().settings,
        environmentTextureGuid: "ibl-1",
      },
      actors: [
        createActor("hero", "Hero", {
          classId: "Hero",
          components: [
            {
              ...createMeshComponent("mesh-1", "box"),
              properties: { meshKind: "box", assetGuid: "model-1" },
            },
            {
              id: "sprite-1",
              classId: "SpriteComponent",
              properties: { assetGuid: "sprite-1" },
            },
          ],
        }),
      ],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      gameInstanceClass: "MyGame",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "class-game",
          type: "Class",
          name: "MyGame",
          parentClass: "GameInstance",
        }),
        asset({
          guid: "class-hero",
          type: "Class",
          name: "Hero",
          parentClass: "Actor",
        }),
        asset({ guid: "ibl-1", type: "Texture", name: "IBL" }),
        asset({ guid: "model-1", type: "Model", name: "HeroMesh" }),
        asset({ guid: "sprite-1", type: "Sprite", name: "HeroSprite" }),
        asset({ guid: "unused", type: "Texture", name: "Unused" }),
        asset({
          guid: "euo-1",
          type: "Class",
          name: "LevelTools",
          parentClass: "EditorUtilityObject",
        }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: (id) => {
        if (id === "MyGame") return "GameInstance";
        if (id === "Hero") return "Actor";
        if (id === "LevelTools") return "EditorUtilityObject";
        if (id === "EditorUtilityObject") return "Object";
        return null;
      },
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids.sort()).toEqual(
      [
        "class-game",
        "class-hero",
        "ibl-1",
        "model-1",
        "scene-1",
        "sprite-1",
      ].sort(),
    );
    expect(result.value.guids).not.toContain("unused");
    expect(result.value.guids).not.toContain("euo-1");
    // The Game Instance Class loads at startup by its class id; the Scene's own references load with it.
    expect([...result.value.startupGuids]).toEqual(["class-game"]);
  });

  it("follows sprite payload textureGuid when header.dependencies is empty", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          components: [
            {
              id: "sprite-comp",
              classId: "SpriteComponent",
              properties: { assetGuid: "sprite-1" },
            },
          ],
        }),
      ],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "sprite-1",
          type: "Sprite",
          name: "Hero",
          dependencies: [],
        }),
        asset({ guid: "tex-atlas", type: "Texture", name: "Atlas" }),
        asset({ guid: "unused-tex", type: "Texture", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) =>
        guid === "sprite-1" ? { textureGuid: "tex-atlas" } : null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "sprite-1", "tex-atlas"]),
    );
    expect(result.value.guids).not.toContain("unused-tex");
  });

  it("follows Sprite Animation frame textureGuids when header.dependencies is empty", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          components: [
            {
              id: "anim-comp",
              classId: "AnimationGraphComponent",
              properties: { graphGuid: "loco-1" },
            },
          ],
        }),
      ],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "loco-1",
          type: "AnimationGraph3D",
          name: "Loco",
          dependencies: [],
        }),
        asset({
          guid: "walk-anim",
          type: "SpriteAnimation",
          name: "Walk",
          dependencies: [],
        }),
        asset({ guid: "tex-walk", type: "Texture", name: "WalkTex" }),
        asset({ guid: "unused-tex", type: "Texture", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) => {
        if (guid === "loco-1") {
          return {
            clips: [{ kind: "sprite", assetGuid: "walk-anim" }],
          };
        }
        if (guid === "walk-anim") {
          return { frames: [{ textureGuid: "tex-walk", durationMs: 100 }] };
        }
        return null;
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "loco-1", "walk-anim", "tex-walk"]),
    );
    expect(result.value.guids).not.toContain("unused-tex");
  });

  it("keeps a Behaviour Tree Play Animation clipAssetGuid in the closure", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("guard", "Guard", {
          components: [
            {
              id: "bt-1",
              classId: "BehaviourTreeComponent",
              properties: { treeGuid: "tree-1" },
            },
          ],
        }),
      ],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "tree-1",
          type: "BehaviourTree",
          name: "Guard",
          dependencies: [],
        }),
        asset({
          guid: "idle-1",
          type: "SpriteAnimation",
          name: "Idle",
          dependencies: [],
        }),
        asset({ guid: "unused-anim", type: "SpriteAnimation", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) => {
        if (guid === "tree-1") {
          return {
            nodes: [
              {
                classId: "bt.task.playAnimation",
                properties: { clipKind: "sprite", clipAssetGuid: "idle-1" },
              },
            ],
          };
        }
        return null;
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "tree-1", "idle-1"]),
    );
    expect(result.value.guids).not.toContain("unused-anim");
  });

  it("follows graph pin guids and header dependencies", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "n1",
          type: "audio.playAttached",
          position: { x: 0, y: 0 },
          data: { properties: { assetGuid: "sfx-1" } },
        },
      ],
      edges: [],
    };
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [createActor("a", "Pawn", { classId: "Pawn" })],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "class-pawn",
          type: "Class",
          name: "Pawn",
          parentClass: "Actor",
          dependencies: ["iface-1"],
        }),
        asset({ guid: "sfx-1", type: "Audio", name: "Jump" }),
        asset({ guid: "iface-1", type: "ScriptInterface", name: "Damageable" }),
        asset({ guid: "other-scene", type: "Scene", name: "Other" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => "Actor",
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: (guid) => (guid === "class-pawn" ? graph : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "class-pawn", "sfx-1", "iface-1"]),
    );
    expect(result.value.guids).not.toContain("other-scene");
  });

  it("omits disabled plugin roots", () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("a", "Starter", { classId: "StarterActor" })];
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "plug-class",
          type: "Class",
          name: "StarterActor",
          parentClass: "Actor",
          rootId: "plugin:plug-1",
        }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => "Actor",
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(["scene-1"]);
  });

  it("keeps enabled plugin assets in the closure", () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("a", "Starter", { classId: "StarterActor" })];
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "plug-class",
          type: "Class",
          name: "StarterActor",
          parentClass: "Actor",
          rootId: "plugin:plug-1",
        }),
      ],
      pluginEnabledGuids: new Set(["plug-1"]),
      parentOf: () => "Actor",
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "plug-class"]),
    );
  });

  it("strips PluginSettings and EditorUtilityInterface types", () => {
    const scene = createDefaultScene();
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({
          guid: "scene-1",
          type: "Scene",
          name: "Main",
          dependencies: ["plug-settings", "eui-1"],
        }),
        asset({ guid: "plug-settings", type: "PluginSettings", name: "Tools" }),
        asset({ guid: "eui-1", type: "EditorUtilityInterface", name: "Dock" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(["scene-1"]);
  });

  it("strips SkyboxCreator helpers and keeps referenced skybox face Textures", () => {
    const skybox = createSkyboxComponent("sky-1");
    skybox.properties.faces = {
      px: "face-px",
      py: "face-py",
      pz: "face-pz",
      nx: "face-nx",
      ny: "face-ny",
      nz: "face-nz",
    };
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("sky", "Skybox", {
          components: [skybox],
        }),
      ],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({
          guid: "scene-1",
          type: "Scene",
          name: "Main",
          dependencies: ["helper-1"],
        }),
        asset({
          guid: "helper-1",
          type: "SkyboxCreator",
          name: "Day",
          dependencies: ["src-tex", "face-px"],
        }),
        asset({ guid: "src-tex", type: "Texture", name: "Source" }),
        asset({ guid: "face-px", type: "Texture", name: "Day_px" }),
        asset({ guid: "face-py", type: "Texture", name: "Day_py" }),
        asset({ guid: "face-pz", type: "Texture", name: "Day_pz" }),
        asset({ guid: "face-nx", type: "Texture", name: "Day_nx" }),
        asset({ guid: "face-ny", type: "Texture", name: "Day_ny" }),
        asset({ guid: "face-nz", type: "Texture", name: "Day_nz" }),
        asset({ guid: "unused-tex", type: "Texture", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining([
        "scene-1",
        "face-px",
        "face-py",
        "face-pz",
        "face-nx",
        "face-ny",
        "face-nz",
      ]),
    );
    expect(result.value.guids).not.toContain("helper-1");
    expect(result.value.guids).not.toContain("src-tex");
    expect(result.value.guids).not.toContain("unused-tex");
  });

  it("packs what the project's render settings name although no scene references it", () => {
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      renderAssetGuids: ["lut-1"],
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "lut-1", type: "Texture", name: "Warm LUT" }),
        asset({ guid: "lut-2", type: "Texture", name: "Unused LUT" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => createDefaultScene(),
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toContain("lut-1");
    expect(result.value.guids).not.toContain("lut-2");
  });

  it.each([
    ["a reached Scene turns Color Grading on over it", { enabled: true }, true],
    ["no Scene grades", undefined, false],
    ["the Scene names a LUT of its own", { enabled: true, lutTextureGuid: "lut-2" }, false],
    ["the Scene turns Color Grading on without a LUT", { enabled: true, lutTextureGuid: null }, false],
    ["the Scene keeps Color Grading off", { enabled: false }, false],
    ["the Scene names it and keeps Color Grading off", { enabled: false, lutTextureGuid: "lut-1" }, false],
    ["the Scene names it and leaves the switch to the project", { lutTextureGuid: "lut-1" }, false],
    ["the Scene names it and turns Color Grading on", { enabled: true, lutTextureGuid: "lut-1" }, true],
  ])("packs the project LUT while project Color Grading is off only for a Scene that shows it: %s", (_case, colorGrading, packed) => {
    const scene = createDefaultScene();
    scene.settings.effectsOverrides = colorGrading ? { colorGrading } : {};
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      colorGrading: { enabled: false, lutTextureGuid: "lut-1" },
      assets: [
        // Its header lists what its settings name.
        asset({ guid: "scene-1", type: "Scene", name: "Main", dependencies: colorGrading && "lutTextureGuid" in colorGrading && colorGrading.lutTextureGuid ? [colorGrading.lutTextureGuid] : [] }),
        asset({ guid: "lut-1", type: "Texture", name: "Warm LUT" }),
        asset({ guid: "lut-2", type: "Texture", name: "Scene LUT" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.guids.includes("lut-1")).toBe(packed);
  });

  it("packs the project LUT while project Color Grading is on only when a Scene shows it", () => {
    const packed = (colorGrading?: Record<string, unknown>) => {
      const scene = createDefaultScene();
      scene.settings.effectsOverrides = colorGrading ? { colorGrading } : {};
      const result = collectExportReachability({ startupSceneGuid: "scene-1", colorGrading: { enabled: true, lutTextureGuid: "lut-1" }, pluginEnabledGuids: new Set(), parentOf: () => null, sceneByGuid: () => scene, payloadByGuid: () => scene, graphByGuid: () => null,
        assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" }), asset({ guid: "lut-1", type: "Texture", name: "Warm LUT" }), asset({ guid: "lut-2", type: "Texture", name: "Scene LUT" })] });
      if (!result.ok) throw new Error(result.error);
      return result.value.guids.filter((guid) => guid.startsWith("lut"));
    };
    expect([packed(), packed({ enabled: false }), packed({ lutTextureGuid: "lut-2" })]).toEqual([["lut-1"], [], ["lut-2"]]);
  });

  it("packs a LUT the Scene does not show when the Scene uses the same Texture elsewhere, and the one it shows by the project's switch", () => {
    const reached = (on: boolean, colorGrading: Record<string, unknown>, actors: SerializedScene["actors"] = []) => {
      const scene = { ...createDefaultScene(), actors };
      scene.settings.effectsOverrides = { colorGrading };
      const result = collectExportReachability({ startupSceneGuid: "scene-1", colorGrading: { enabled: on, lutTextureGuid: null }, pluginEnabledGuids: new Set(), parentOf: () => null, sceneByGuid: () => scene, payloadByGuid: () => scene, graphByGuid: () => null,
        assets: [asset({ guid: "scene-1", type: "Scene", name: "Main", dependencies: ["lut-2"] }), asset({ guid: "lut-2", type: "Texture", name: "Scene LUT" })] });
      if (!result.ok) throw new Error(result.error);
      return result.value.guids.includes("lut-2");
    };
    const pass = createDefaultScene();
    pass.settings.effectsOverrides = { colorGrading: { enabled: false, lutTextureGuid: "lut-2" } };
    pass.settings.postProcessStack = [{ id: "grain", materialGuid: "grain", enabled: true, parameters: { Mask: { kind: "texture", textureAssetGuid: "lut-2" } } }] as never;
    const masked = collectExportReachability({ startupSceneGuid: "scene-1", pluginEnabledGuids: new Set(), parentOf: () => null, sceneByGuid: () => pass, payloadByGuid: () => pass, graphByGuid: () => null,
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main", dependencies: ["lut-2"] }), asset({ guid: "lut-2", type: "Texture", name: "Scene LUT" })] });
    expect(masked.ok && masked.value.guids).toContain("lut-2");
    const sprite = createActor("sign", "Sign", { components: [{ id: "sprite", classId: "SpriteComponent", properties: { textureGuid: "lut-2" } }] as never });
    expect([reached(false, { enabled: false, lutTextureGuid: "lut-2" }), reached(false, { enabled: false, lutTextureGuid: "lut-2" }, [sprite])]).toEqual([false, true]);
    expect([reached(false, { lutTextureGuid: "lut-2" }), reached(true, { lutTextureGuid: "lut-2" })]).toEqual([false, true]);
  });

  it("includes the project AudioMixer, its channels, Audio attenuation refs and a Custom falloff's Float Curve", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("speaker", "Speaker", {
          components: [
            {
              id: "audio-1",
              classId: "AudioComponent",
              properties: { audioAssetGuid: "sfx-1" },
            },
          ],
        }),
      ],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      audioMixerGuid: "mixer-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "mixer-1",
          type: "AudioMixer",
          name: "Master",
          dependencies: ["ch-sfx", "ch-music"],
        }),
        asset({
          guid: "ch-sfx",
          type: "AudioChannel",
          name: "SFX",
          dependencies: ["ch-master"],
        }),
        asset({ guid: "ch-master", type: "AudioChannel", name: "Master" }),
        asset({ guid: "ch-music", type: "AudioChannel", name: "Music" }),
        asset({
          guid: "sfx-1",
          type: "Audio",
          name: "Jump",
          dependencies: ["ch-sfx", "att-1"],
        }),
        asset({
          guid: "att-1",
          type: "SoundAttenuation",
          name: "Near",
          dependencies: collectAssetDependencyMetadata("SoundAttenuation", { falloff: "custom", falloffCurveGuid: "fade" }).dependencies,
        }),
        asset({ guid: "fade", type: "FloatCurve", name: "Fade" }),
        asset({ guid: "unused-curve", type: "FloatCurve", name: "Unused Curve" }),
        asset({ guid: "unused-mix", type: "AudioMixer", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids.sort()).toEqual(
      [
        "att-1",
        "fade",
        "ch-master",
        "ch-music",
        "ch-sfx",
        "mixer-1",
        "scene-1",
        "sfx-1",
      ].sort(),
    );
    expect(result.value.guids).not.toContain("unused-mix");
    expect(result.value.guids).not.toContain("unused-curve");
  });

  it("includes ParticleComponent → Particle System → Emitters and Particle Graphs → Material → Texture", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("vfx", "Vfx", {
          components: [
            {
              id: "particle-1",
              classId: "ParticleComponent",
              properties: { particleSystemGuid: "ps-1" },
            },
          ],
        }),
      ],
    };
    const emitterWithMaterial = (materialGuid: string) => {
      const payload = createDefaultParticleEmitterPayload();
      payload.render.materialGuid = materialGuid;
      return payload;
    };
    // Saved Particle Graph shape: the Material is a top-level field; nodes hold no asset refs.
    const graphWithMaterial = (materialGuid: string) => ({
      name: "Embers",
      materialGuid,
      nodes: [
        { id: "create", type: "particle.create", position: { x: 0, y: 0 }, properties: { "default:lifetime": [1.5] } },
        { id: "output", type: "particle.output", position: { x: 280, y: 0 }, properties: {} },
      ],
      edges: [{ id: "e", sourceNodeId: "create", sourcePinId: "out", targetNodeId: "output", targetPinId: "particle" }],
    });
    const particleMaterial = (textureGuid: string) => ({
      domain: "particle",
      nodes: [{ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid } }],
      edges: [],
    });
    // Loaded documents only: the emitter's Material sits under `render` and the
    // look Texture inside a Material node, so no header dependency lists them.
    const payloads = new Map<string, unknown>([
      ["ps-1", { ...createDefaultParticleSystemPayload(), emitterGuids: ["em-1", "em-2", "pg-1"] }],
      ["em-1", emitterWithMaterial("mat-1")],
      ["em-2", createDefaultParticleEmitterPayload()],
      ["pg-1", graphWithMaterial("mat-2")],
      ["mat-1", particleMaterial("tex-1")],
      ["mat-2", particleMaterial("tex-2")],
      ["unused-em", emitterWithMaterial("mat-unused")],
      ["unused-pg", graphWithMaterial("mat-unused")],
    ]);
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "ps-1", type: "ParticleSystem", name: "Fire" }),
        asset({ guid: "em-1", type: "ParticleEmitter", name: "Flame" }),
        asset({ guid: "em-2", type: "ParticleEmitter", name: "Smoke" }),
        asset({ guid: "pg-1", type: "ParticleGraph", name: "Embers" }),
        asset({ guid: "mat-1", type: "Material", name: "ParticleMat" }),
        asset({ guid: "mat-2", type: "Material", name: "EmberMat" }),
        asset({ guid: "tex-1", type: "Texture", name: "FlameTex" }),
        asset({ guid: "tex-2", type: "Texture", name: "EmberTex" }),
        asset({ guid: "unused-em", type: "ParticleEmitter", name: "Unused" }),
        asset({ guid: "unused-pg", type: "ParticleGraph", name: "UnusedGraph" }),
        asset({ guid: "mat-unused", type: "Material", name: "UnusedMat" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) => payloads.get(guid) ?? null,
    });
    expect(result).toMatchObject({
      ok: true,
      value: { guids: ["em-1", "em-2", "mat-1", "mat-2", "pg-1", "ps-1", "scene-1", "tex-1", "tex-2"] },
    });
  });

  it("includes a project GameInstance class when the scene field is empty", () => {
    const scene = createDefaultScene();
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      gameInstanceClass: "MyGame",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "class-game",
          type: "Class",
          name: "MyGame",
          parentClass: "GameInstance",
        }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: (id) => (id === "MyGame" ? "GameInstance" : null),
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "class-game"]),
    );
  });

  it("includes mesh materials, post-process stack materials, and header dependencies", () => {
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat-rock";
    mesh.materialInstance = { materialGuid: "mat-rock", parameters: { Albedo: { kind: "texture", textureAssetGuid: "tex-instance" } } };
    const scene: SerializedScene = {
      ...createDefaultScene(),
      settings: {
        ...createDefaultScene().settings,
        postProcessStack: [{ materialGuid: "mat-bloom", enabled: false,
          parameters: { Mask: { kind: "texture", textureAssetGuid: "tex-pass-mask" } } }],
      },
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "mat-rock",
          type: "Material",
          name: "Rock",
          dependencies: ["fn-tint", "tex-albedo"],
        }),
        asset({
          guid: "mat-bloom",
          type: "Material",
          name: "Bloom",
          dependencies: [],
        }),
        asset({ guid: "fn-tint", type: "MaterialFunction", name: "Tint" }),
        asset({ guid: "tex-albedo", type: "Texture", name: "Albedo" }),
        asset({ guid: "tex-pass-mask", type: "Texture", name: "Pass Mask" }),
        asset({ guid: "tex-instance", type: "Texture", name: "Instance Texture" }),
        asset({ guid: "unused-mat", type: "Material", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining([
        "scene-1",
        "mat-rock",
        "mat-bloom",
        "tex-pass-mask",
        "tex-instance",
        "fn-tint",
        "tex-albedo",
      ]),
    );
    expect(result.value.guids).not.toContain("unused-mat");
  });

  it("includes Model slot Materials and graph textureGuids from payloads", () => {
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.assetGuid = "model-1";
    const scene: SerializedScene = {
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "model-1",
          type: "Model",
          name: "Mannequin",
          dependencies: [],
        }),
        asset({
          guid: "mat-hero",
          type: "Material",
          name: "HeroMat",
          dependencies: [],
        }),
        asset({ guid: "tex-albedo", type: "Texture", name: "Albedo" }),
        asset({ guid: "unused-tex", type: "Texture", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) => {
        if (guid === "model-1") {
          return {
            materialSlots: [
              { index: 0, name: "HeroMat", materialGuid: "mat-hero" },
            ],
          };
        }
        if (guid === "mat-hero") {
          return {
            nodes: [
              {
                type: "param.texture",
                properties: { textureGuid: "tex-albedo" },
              },
            ],
          };
        }
        return null;
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "model-1", "mat-hero", "tex-albedo"]),
    );
    expect(result.value.guids).not.toContain("unused-tex");
  });

  it("does not treat Type:guid strings as asset refs", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "n1",
          type: "material.assign",
          position: { x: 0, y: 0 },
          data: { properties: { asset: "Material:mat-1" } },
        },
      ],
      edges: [],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "class-host",
          type: "Class",
          name: "Host",
          parentClass: "Actor",
        }),
        asset({ guid: "mat-1", type: "Material", name: "Glow" }),
        asset({ guid: "unused-mat", type: "Material", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => "Actor",
      sceneByGuid: () => ({
        ...createDefaultScene(),
        actors: [createActor("a", "Host", { classId: "Host" })],
      }),
      graphByGuid: (guid) => (guid === "class-host" ? graph : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining(["scene-1", "class-host"]),
    );
    expect(result.value.guids).not.toContain("mat-1");
    expect(result.value.guids).not.toContain("unused-mat");
  });

  it("includes SceneLayer documents from scene spawn lists, graphs, and overlay actor assets", () => {
    const scene: SerializedScene = {
      ...createDefaultScene(),
      settings: {
        ...createDefaultScene().settings,
        sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }],
      },
    };
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "create",
          type: "scene-layer.create",
          position: { x: 0, y: 0 },
          data: { properties: { "default:asset": "pause" } },
        },
      ],
      edges: [],
    };
    const result = collectExportReachability({
      startupSceneGuid: "scene-1",
      gameInstanceClass: "MyGame",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "hud", type: "SceneLayer", name: "HUD" }),
        asset({ guid: "pause", type: "SceneLayer", name: "Pause" }),
        asset({
          guid: "class-game",
          type: "Class",
          name: "MyGame",
          parentClass: "GameInstance",
        }),
        asset({ guid: "sprite-1", type: "Sprite", name: "Banner" }),
        asset({ guid: "tex-1", type: "Texture", name: "BannerTex" }),
        asset({ guid: "tex-panel", type: "Texture", name: "PanelTex" }),
        asset({ guid: "mat-panel", type: "Material", name: "PanelMat" }),
        asset({ guid: "mat-joystick", type: "MaterialInstance", name: "Joystick" }),
        asset({ guid: "mat-text", type: "Material", name: "TextMat" }),
        asset({ guid: "tex-text", type: "Texture", name: "TextFill" }),
        asset({ guid: "tex-inline", type: "Texture", name: "Inline" }),
        asset({ guid: "font-1", type: "Font", name: "Display" }),
        asset({ guid: "unused-layer", type: "SceneLayer", name: "Unused" }),
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: (guid) => (guid === "class-game" ? graph : null),
      payloadByGuid: (guid) => {
        if (guid === "mat-text") return { domain: "text", nodes: [{ type: "texture.sample", properties: { textureGuid: "tex-text" } }] };
        if (guid === "hud") {
          return {
            name: "HUD",
            actors: [
              {
                id: "banner",
                components: [
                  {
                    classId: "SpriteComponent",
                    properties: { assetGuid: "sprite-1" },
                  },
                  {
                    classId: "2DTextureComponent",
                    properties: { textureGuid: "tex-1" },
                  },
                  {
                    classId: "2DJoystickComponent",
                    properties: { backgroundMaterialGuid: "mat-panel", joystickMaterialGuid: "mat-joystick" },
                  },
                  {
                    classId: "2DPanelComponent",
                    properties: {
                      textureGuid: "tex-panel",
                      materialGuid: "mat-panel",
                    },
                  },
                  {
                    classId: "2DRichTextComponent",
                    properties: {
                      text: "[img=tex-inline]Hi",
                      fontAssetGuid: "font-1",
                      materialGuid: "mat-text",
                    },
                  },
                ],
              },
            ],
          };
        }
        return null;
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.guids).toEqual(
      expect.arrayContaining([
        "scene-1",
        "hud",
        "pause",
        "sprite-1",
        "tex-1",
        "tex-panel",
        "mat-panel",
        "mat-joystick",
        "mat-text",
        "tex-text",
        "tex-inline",
        "font-1",
      ]),
    );
    expect(result.value.guids).not.toContain("unused-layer");
  });
});


it("packs enabled input assets at startup even when no graph currently references them", () => {
  const result = collectExportReachability({ startupSceneGuid: "scene", assets: [
    asset({ guid: "scene", name: "Main", type: "Scene" }),
    asset({ guid: "action", name: "Jump", type: "InputAction" }),
    asset({ guid: "axis", name: "Move", type: "InputAxis" }),
    asset({ guid: "disabled", name: "Plugin Input", type: "InputAction", rootId: "plugin:disabled" }),
  ], pluginEnabledGuids: new Set(), parentOf: () => null, sceneByGuid: () => createDefaultScene(), graphByGuid: () => null });
  expect(result).toMatchObject({ ok: true, value: { guids: ["action", "axis", "scene"] } });
});

describe("collectExportReachability subsystem roots", () => {
  function subsystemClosure(
    classes: ReadonlyArray<Pick<ExportIndexedAsset, "guid" | "name" | "parentClass"> & { rootId?: string }>,
    pluginEnabledGuids: ReadonlySet<string> = new Set(),
  ) {
    // Mirrors the editor's class-header parent lookup: user classes by name, engine ids unknown.
    const parents = new Map(classes.map((entry) => [entry.name, entry.parentClass ?? null]));
    return collectExportReachability({
      startupSceneGuid: "scene",
      assets: [
        asset({ guid: "scene", type: "Scene", name: "Main" }),
        ...classes.map((entry) => asset({ ...entry, type: "Class" })),
      ],
      pluginEnabledGuids,
      parentOf: (id) => parents.get(id) ?? null,
      sceneByGuid: () => createDefaultScene(),
      graphByGuid: () => ({ nodes: [], edges: [] }),
    });
  }

  it("packs unreferenced Game and Scene Subsystem classes but no other unreferenced class", () => {
    const result = subsystemClosure([
      { guid: "save", name: "SaveSubsystem", parentClass: "GameSubsystem" },
      { guid: "weather", name: "WeatherSubsystem", parentClass: "SceneSubsystem" },
      { guid: "enemy-base", name: "EnemyBase", parentClass: "Actor" },
      { guid: "enemy", name: "Enemy", parentClass: "EnemyBase" },
      { guid: "helper", name: "Helper", parentClass: "Object" },
    ]);
    expect(result).toMatchObject({ ok: true, value: { guids: ["save", "scene", "weather"] } });
  });

  it("packs a subsystem that reaches its engine base only through a user parent class", () => {
    const result = subsystemClosure([
      { guid: "leaf", name: "HardcoreSave", parentClass: "SaveBase" },
      { guid: "base", name: "SaveBase", parentClass: "GameSubsystem" },
    ]);
    expect(result).toMatchObject({ ok: true, value: { guids: ["base", "leaf", "scene"] } });
  });

  it("packs Rich Text Appear Mode, Letter Effect and Decorator Classes, which text names only by Class id or tag", () => {
    const result = subsystemClosure([
      { guid: "rise", name: "Rise", parentClass: "RichText2DAppearMode" },
      { guid: "tilt-leaf", name: "BigTilt", parentClass: "Tilt" },
      { guid: "tilt", name: "Tilt", parentClass: "RichText2DLetterEffect" },
      { guid: "item", name: "ItemTag", parentClass: "RichText2DDecorator" },
      { guid: "plain", name: "Plain", parentClass: "Object" },
    ]);
    expect(result).toMatchObject({ ok: true, value: { guids: ["item", "rise", "scene", "tilt", "tilt-leaf"] } });
    // No Scene names them, so the exported game loads them when it starts, as Play does: a Decorator's tag is read then.
    if (!result.ok) throw new Error(result.error);
    expect([...result.value.startupGuids].sort()).toEqual(["item", "rise", "tilt", "tilt-leaf"]);
  });

  it("packs every custom easing curve Class, which curves name only by Class id", () => {
    const result = subsystemClosure([
      { guid: "smooth", name: "Smooth", parentClass: "CustomEasingCurve" },
      { guid: "smoother", name: "Smoother", parentClass: "Smooth" },
      { guid: "plain", name: "Plain", parentClass: "Object" },
    ]);
    expect(result).toMatchObject({ ok: true, value: { guids: ["scene", "smooth", "smoother"] } });
    if (!result.ok) throw new Error(result.error);
    expect([...result.value.startupGuids].sort()).toEqual(["smooth", "smoother"]);
  });

  it("packs subsystem classes from enabled plugins only", () => {
    const result = subsystemClosure(
      [
        { guid: "on", name: "EnabledSubsystem", parentClass: "GameSubsystem", rootId: "plugin:on" },
        { guid: "off", name: "DisabledSubsystem", parentClass: "SceneSubsystem", rootId: "plugin:off" },
      ],
      new Set(["on"]),
    );
    expect(result).toMatchObject({ ok: true, value: { guids: ["on", "scene"] } });
    // A root the export leaves out never loads at startup.
    if (!result.ok) throw new Error(result.error);
    expect([...result.value.startupGuids]).toEqual(["on"]);
  });
});

it("exports virtual item classes, switcher default references and control visuals transitively", () => {
  const scene = { ...createDefaultScene(), actors: [createActor("switch", "Switcher", {
    classId: "SceneLayerActorSwitcher", properties: { sceneLayerActors: [{ classId: "Screen", defaults: {}, variables: { art: "override", caption: "unused" } }, "Popup"] },
    components: [{ id: "grid", classId: "2DVirtualizedGridComponent", properties: { itemClassId: "Tile" } }],
  })] };
  const graphs: Record<string, SerializedGraph> = {
    base: { nodes: [], edges: [], members: [{ id: "art", kind: "variable", name: "Artwork", typeId: "asset" }, { id: "caption", kind: "variable", name: "Caption", typeId: "string" }] },
    screen: { nodes: [], edges: [] },
    tile: { nodes: [], edges: [], components: [{ id: "slider", classId: "2DSliderComponent", properties: { thumbMaterialGuid: "thumb" } }] },
  };
  const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: id => id === "Screen" ? "Base" : null,
    assets: [asset({ guid: "scene", name: "Scene", type: "Scene" }), asset({ guid: "screen", name: "Screen", type: "Class", parentClass: "Base" }), asset({ guid: "popup", name: "Popup", type: "Class", parentClass: "SceneLayerActor" }), asset({ guid: "base", name: "Base", type: "Class", parentClass: "SceneLayerActor" }), asset({ guid: "tile", name: "Tile", type: "Class", parentClass: "SceneLayerActor" }), asset({ guid: "override", name: "Override", type: "Texture" }), asset({ guid: "unused", name: "Unused", type: "Texture" }), asset({ guid: "thumb", name: "Thumb", type: "Material", dependencies: ["fill"] }), asset({ guid: "fill", name: "Fill", type: "Texture" })],
    sceneByGuid: () => scene, graphByGuid: guid => graphs[guid] ?? null,
  });
  expect(result).toMatchObject({ ok: true, value: { guids: ["base", "fill", "override", "popup", "scene", "screen", "thumb", "tile"] } });
});

it("exports a Layer Component's Class and Scene Layer asset with what they use", () => {
  const scene = { ...createDefaultScene(), actors: [createActor("sign", "Sign", {
    components: [
      { id: "class", classId: "LayerComponent", properties: { layerActorClassId: "Badge" } },
      { id: "asset", classId: "LayerComponent", properties: { layerAssetGuid: "hud" } },
    ],
  })] };
  const graphs: Record<string, SerializedGraph> = {
    badge: { nodes: [], edges: [], components: [{ id: "text", classId: "2DTextComponent", properties: { fontAssetGuid: "font" } }] },
  };
  const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => null,
    assets: [asset({ guid: "scene", name: "Scene", type: "Scene" }), asset({ guid: "badge", name: "Badge", type: "Class", parentClass: "SceneLayerActor" }),
      asset({ guid: "font", name: "Font", type: "Font" }), asset({ guid: "hud", name: "Hud", type: "SceneLayer" }), asset({ guid: "unused", name: "Unused", type: "Texture" })],
    sceneByGuid: () => scene, graphByGuid: guid => graphs[guid] ?? null,
  });
  expect(result).toMatchObject({ ok: true, value: { guids: ["badge", "font", "hud", "scene"] } });
});

it("ships the Default Font for a 2D Text without a Font in the Class a Layer Component shows", () => {
  const scene = { ...createDefaultScene(), actors: [createActor("sign", "Sign", {
    components: [{ id: "class", classId: "LayerComponent", properties: { layerActorClassId: "Badge" } }],
  })] };
  const exported = (text: Record<string, unknown>) => {
    const graphs: Record<string, SerializedGraph> = { badge: { nodes: [], edges: [], components: [{ id: "text", classId: "2DTextComponent", properties: text }] } };
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids: new Set(), parentOf: () => null, defaultFontGuid: "body",
      assets: [asset({ guid: "scene", name: "Scene", type: "Scene" }), asset({ guid: "badge", name: "Badge", type: "Class", parentClass: "SceneLayerActor" }),
        asset({ guid: "body", name: "Body", type: "Font" }), asset({ guid: "font", name: "Font", type: "Font" })],
      sceneByGuid: () => scene, graphByGuid: guid => graphs[guid] ?? null,
    });
    if (!result.ok) throw new Error("closure failed");
    return result.value.guids;
  };
  expect(exported({ text: "Hi" })).toEqual(["badge", "body", "scene"]);
  expect(exported({ text: "Hi", fontAssetGuid: "font" })).toEqual(["badge", "font", "scene"]);
});

describe("Always Package Folders", () => {
  const withPath = (path: string, partial: Partial<ExportIndexedAsset> & Pick<ExportIndexedAsset, "guid" | "type" | "name">) =>
    asset({ path, ...partial });
  const scene = withPath("assets/Levels/Main.scene.hasset", { guid: "scene", name: "Main", type: "Scene" });
  const closure = (assets: ExportIndexedAsset[], alwaysPackageFolders: string[], pluginEnabledGuids = new Set<string>()) => {
    const result = collectExportReachability({ startupSceneGuid: "scene", pluginEnabledGuids, parentOf: id => id === "Tool" ? "EditorUtilityObject" : null,
      alwaysPackageFolders, assets, sceneByGuid: () => null, graphByGuid: () => null });
    return result.ok ? result.value.guids : result.error;
  };

  it("packs an unreferenced asset under a listed folder, its subfolders and everything it references", () => {
    const assets = [scene,
      withPath("assets/Weapons/Rifle.class.hasset", { guid: "rifle", name: "Rifle", type: "Class", dependencies: ["scope"] }),
      withPath("assets/Weapons/Rifles/Sniper.class.hasset", { guid: "sniper", name: "Sniper", type: "Class" }),
      withPath("assets/Textures/scope.texture.hasset", { guid: "scope", name: "Scope", type: "Texture" }),
      withPath("assets/WeaponsOld/Rusty.class.hasset", { guid: "rusty", name: "Rusty", type: "Class" }),
      withPath("assets/Textures/unused.texture.hasset", { guid: "unused", name: "Unused", type: "Texture" })];
    expect(closure(assets, [])).toEqual(["scene"]);
    expect(closure(assets, ["assets/Weapons"])).toEqual(["rifle", "scene", "scope", "sniper"]);
    expect(closure(assets, ["/assets//Weapons/"])).toEqual(["rifle", "scene", "scope", "sniper"]);
    expect(closure(assets, ["assets/weapons", "assets/Weap", "assets/Weapons/Rifles"])).toEqual(["scene", "sniper"]);
  });

  it("keeps editor-only assets and disabled plugin content out of a listed folder", () => {
    const assets = [scene,
      withPath("assets/Tools/Tool.class.hasset", { guid: "tool", name: "Tool", type: "Class", parentClass: "Tool" }),
      withPath("assets/Tools/Skybox.skyboxcreator.hasset", { guid: "sky", name: "Sky", type: "SkyboxCreator" }),
      withPath("assets/Tools/Prop.class.hasset", { guid: "prop", name: "Prop", type: "Class", parentClass: "Actor" }),
      withPath("plugins/On/assets/On.class.hasset", { guid: "on", name: "On", type: "Class", rootId: "plugin:on" }),
      withPath("plugins/Off/assets/Off.class.hasset", { guid: "off", name: "Off", type: "Class", rootId: "plugin:off" })];
    expect(closure(assets, ["assets/Tools", "plugins/On/assets", "plugins/Off/assets"], new Set(["on"]))).toEqual(["on", "prop", "scene"]);
  });

  it("starts a listed Scene's own closure", () => {
    const assets = [scene,
      withPath("assets/Extra/Bonus.scene.hasset", { guid: "bonus", name: "Bonus", type: "Scene", dependencies: ["music"] }),
      withPath("assets/Audio/music.audio.hasset", { guid: "music", name: "Music", type: "Audio" })];
    expect(closure(assets, ["assets/Extra"])).toEqual(["bonus", "music", "scene"]);
  });

  it("ignores assets without a storage path", () => {
    expect(closure([scene, asset({ guid: "loose", name: "Loose", type: "Texture" })], ["assets"])).toEqual(["scene"]);
  });
});

describe("Asset Registry package queries", () => {
  const withPath = (path: string, partial: Partial<ExportIndexedAsset> & Pick<ExportIndexedAsset, "guid" | "type" | "name">) =>
    asset({ path, ...partial });
  const loot = [
    withPath("assets/Loot/Coin.texture.hasset", { guid: "coin", name: "Coin", type: "Texture" }),
    withPath("assets/Loot/Gems/Ruby.texture.hasset", { guid: "ruby", name: "Ruby", type: "Texture" }),
    withPath("assets/Loot/Chest.model.hasset", { guid: "chest", name: "Chest", type: "Model", dependencies: ["wood"] }),
    withPath("assets/Wood.texture.hasset", { guid: "wood", name: "Wood", type: "Texture" }),
    withPath("assets/Weapons/Sword.class.hasset", { guid: "sword", name: "Sword", type: "Class", parentClass: "Weapon" }),
    withPath("assets/Weapons/Weapon.class.hasset", { guid: "weapon", name: "Weapon", type: "Class", parentClass: "Actor" }),
    withPath("assets/Props/Barrel.class.hasset", { guid: "barrel", name: "Barrel", type: "Class", parentClass: "Actor" }),
    withPath("assets/Tools/Tool.class.hasset", { guid: "tool", name: "Tool", type: "Class", parentClass: "EditorUtilityObject" }),
    withPath("plugins/Off/assets/Loot/Off.texture.hasset", { guid: "off", name: "Off", type: "Texture", rootId: "plugin:off" }),
  ];
  const parentOf = (id: string) => ({ Sword: "Weapon", Weapon: "Actor", Barrel: "Actor", Tool: "EditorUtilityObject" }[id] ?? null);
  /** Both closures from a startup Scene whose script holds `queries`; they must agree. */
  const reached = (queries: ExportIndexedAsset["packageQueries"], extra: ExportIndexedAsset[] = []) => {
    const scene = withPath("assets/Levels/Main.scene.hasset", { guid: "scene", name: "Main", type: "Scene", packageQueries: queries });
    const input = { startupSceneGuid: "scene", pluginEnabledGuids: new Set<string>(), parentOf, assets: [scene, ...loot, ...extra] };
    const full = collectExportReachability({ ...input, sceneByGuid: () => null, graphByGuid: () => null });
    const header = collectHeaderReachability(input);
    if (!full.ok || !header.ok) throw new Error("closure failed");
    expect(header.value.guids).toEqual(full.value.guids);
    return full.value.guids;
  };

  it("packages what a literal folder query matches, and what those assets reference", () => {
    expect(reached(undefined)).toEqual(["scene"]);
    expect(reached([{ folders: ["assets/Loot"], recursive: false }])).toEqual(["chest", "coin", "scene", "wood"]);
    expect(reached([{ folders: ["assets/Loot"], recursive: true }])).toEqual(["chest", "coin", "ruby", "scene", "wood"]);
    expect(reached([{ folders: ["assets/loot"], recursive: true }])).toEqual(["scene"]);
    expect(reached([{ path: "assets/Loot/Gems/Ruby.texture.hasset" }])).toEqual(["ruby", "scene"]);
  });

  it("matches by type and by Class through the project's Classes from an empty folder, never editor-only or disabled plugin assets", () => {
    expect(reached([{ folders: [""], recursive: true, types: ["Texture"] }])).toEqual(["coin", "ruby", "scene", "wood"]);
    expect(reached([{ folders: [""], recursive: true, classes: ["Weapon"] }])).toEqual(["scene", "sword", "weapon"]);
    expect(reached([{ folders: [""], recursive: true, classes: ["Weapon"], includeSubclasses: false }])).toEqual(["scene", "weapon"]);
    // Actor is an engine base: the walk reaches it through each Class's header parent.
    expect(reached([{ folders: [""], recursive: true, classes: ["Actor"] }])).toEqual(["barrel", "scene", "sword", "weapon"]);
    expect(reached([{ folders: ["assets/Loot"], recursive: true, nameContains: "RU" }])).toEqual(["ruby", "scene"]);
  });

  it("follows the queries of every asset it reaches, to a fixpoint", () => {
    const shelf = withPath("assets/Shelf/Shelf.class.hasset", { guid: "shelf", name: "Shelf", type: "Class", parentClass: "Actor",
      packageQueries: [{ folders: ["assets/Weapons"], recursive: false }] });
    expect(reached([{ folders: ["assets/Shelf"], recursive: false }], [shelf])).toEqual(["scene", "shelf", "sword", "weapon"]);
  });
});

describe("collectHeaderReachability", () => {
  const withPath = (path: string, partial: Partial<ExportIndexedAsset> & Pick<ExportIndexedAsset, "guid" | "type" | "name">) =>
    asset({ path, ...partial });
  /** Headers that declare every reference their documents hold. */
  const assets = [
    withPath("assets/Levels/Main.scene.hasset", { guid: "scene", name: "Main", type: "Scene", dependencies: ["hero", "ground"] }),
    withPath("assets/Levels/Bonus.scene.hasset", { guid: "bonus", name: "Bonus", type: "Scene", dependencies: ["bonus-tex"] }),
    withPath("assets/Hero.class.hasset", { guid: "hero", name: "Hero", type: "Class", parentClass: "Base", dependencies: ["hero-tex", "bonus"] }),
    withPath("assets/Base.class.hasset", { guid: "base", name: "Base", type: "Class", parentClass: "Actor" }),
    withPath("assets/Hero.texture.hasset", { guid: "hero-tex", name: "HeroTex", type: "Texture" }),
    withPath("assets/Ground.material.hasset", { guid: "ground", name: "Ground", type: "Material", dependencies: ["ground-tex"] }),
    withPath("assets/Ground.texture.hasset", { guid: "ground-tex", name: "GroundTex", type: "Texture" }),
    withPath("assets/Bonus.texture.hasset", { guid: "bonus-tex", name: "BonusTex", type: "Texture" }),
    withPath("assets/Jump.inputaction.hasset", { guid: "jump", name: "Jump", type: "InputAction" }),
    withPath("assets/Save.class.hasset", { guid: "save", name: "Save", type: "Class", parentClass: "GameSubsystem", dependencies: ["save-tex"] }),
    withPath("assets/Save.texture.hasset", { guid: "save-tex", name: "SaveTex", type: "Texture" }),
    withPath("assets/Cmd.class.hasset", { guid: "cmd", name: "Cmd", type: "Class", parentClass: "DebugCommand", dependencies: ["cmd-tex"] }),
    withPath("assets/Cmd.texture.hasset", { guid: "cmd-tex", name: "CmdTex", type: "Texture" }),
    withPath("assets/Pack/Crate.class.hasset", { guid: "crate", name: "Crate", type: "Class", parentClass: "Actor", dependencies: ["crate-tex"] }),
    withPath("assets/Pack/Crate.texture.hasset", { guid: "crate-tex", name: "CrateTex", type: "Texture" }),
    withPath("assets/Pack/Tool.class.hasset", { guid: "tool", name: "Tool", type: "Class", parentClass: "Tool", dependencies: ["tool-tex"] }),
    withPath("assets/Tool.texture.hasset", { guid: "tool-tex", name: "ToolTex", type: "Texture" }),
    withPath("plugins/Off/assets/Off.texture.hasset", { guid: "off-tex", name: "OffTex", type: "Texture", rootId: "plugin:off" }),
    withPath("assets/Unused.texture.hasset", { guid: "unused", name: "Unused", type: "Texture" }),
  ];
  const parentOf = (id: string) => ({ Tool: "EditorUtilityObject", Base: "Actor" }[id] ?? null);
  const roots = { pluginEnabledGuids: new Set<string>(), parentOf, assets, alwaysPackageFolders: ["assets/Pack", "plugins/Off/assets"],
    gameInstanceClass: "Hero" };

  it("reaches the same assets and Scene shares as the export closure when headers declare their references", () => {
    const full = collectExportReachability({ ...roots, startupSceneGuid: "scene", sceneByGuid: () => null, graphByGuid: () => null });
    const header = collectHeaderReachability({ ...roots, startupSceneGuid: "scene" });
    if (!full.ok || !header.ok) throw new Error("closure failed");
    expect(full.value.guids).toEqual([
      "base", "bonus", "bonus-tex", "cmd", "cmd-tex", "crate", "crate-tex", "ground", "ground-tex", "hero", "hero-tex",
      "jump", "save", "save-tex", "scene",
    ]);
    expect(header.value.guids).toEqual(full.value.guids);
    expect([...header.value.bySceneGuid].map(([scene, guids]) => [scene, [...guids].sort()])).toEqual(
      [...full.value.bySceneGuid].map(([scene, guids]) => [scene, [...guids].sort()]),
    );
  });

  it("adds the Scene Play starts from beside the startup Scene", () => {
    const withBonus = collectHeaderReachability({ ...roots, startupSceneGuid: "scene", extraSceneGuids: ["bonus"] });
    const withoutStartup = collectHeaderReachability({ ...roots, startupSceneGuid: null, extraSceneGuids: ["bonus"] });
    if (!withBonus.ok || !withoutStartup.ok) throw new Error("closure failed");
    expect(withBonus.value.guids).toContain("hero");
    expect(withoutStartup.value.guids).not.toContain("ground");
    expect(withoutStartup.value.guids).toEqual(expect.arrayContaining(["bonus", "bonus-tex", "jump", "crate", "hero"]));
  });

  it("lists the Default Font without documents, while an export walk ships it only for a Code asset or text that uses it", () => {
    const font = withPath("assets/Body.font.hasset", { guid: "body-font", name: "Body", type: "Font" });
    const code = withPath("assets/Door.code.hasset", { guid: "door", name: "Door", type: "Code", parentClass: "Actor" });
    const listed = collectHeaderReachability({ ...roots, assets: [...assets, font], defaultFontGuid: "body-font", startupSceneGuid: "scene" });
    if (!listed.ok) throw new Error("closure failed");
    expect(listed.value.guids).toContain("body-font");
    expect(listed.value.startupGuids.has("body-font")).toBe(false);
    const exported = (extra: ExportIndexedAsset[], scene: Record<string, unknown> | null = null) => {
      const result = collectExportReachability({
        ...roots, assets: [...assets, font, ...extra], defaultFontGuid: "body-font", startupSceneGuid: "scene",
        sceneByGuid: (guid) => guid === "scene" ? scene as never : null, graphByGuid: () => null,
      });
      if (!result.ok) throw new Error("closure failed");
      return result.value.guids;
    };
    expect(exported([])).not.toContain("body-font");
    expect(exported([], { actors: [{ components: [{ classId: "2DTextComponent", properties: { text: "Hi" } }] }] })).toContain("body-font");
    // A Code asset can add components the walk cannot see.
    expect(exported([{ ...code, dependencies: [] }].map((entry) => ({ ...entry })), { actors: [{ classId: "Door", components: [] }] }))
      .toContain("body-font");
  });

  it("fails when no starting Scene exists", () => {
    expect(collectHeaderReachability({ ...roots, startupSceneGuid: "missing" })).toEqual({ ok: false, error: MISSING_STARTUP_SCENE_MESSAGE });
    expect(collectHeaderReachability({ ...roots, startupSceneGuid: null, extraSceneGuids: ["hero"] })).toEqual({ ok: false, error: MISSING_STARTUP_SCENE_MESSAGE });
  });
});
