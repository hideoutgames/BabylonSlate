import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createDefaultBehaviourTree, createDefaultBlackboard } from "@haptic/behaviour-tree";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createText3DComponent,
  createText2DComponent,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  defaultExportPreset,
  normalizeFocusNavigationSettings,
  isErr,
  isOk,
  SCENE_SCHEMA_VERSION,
  type SerializedGraph,
  normalizeRenderSettings,
} from "@haptic/core";
import { createImportedMaterialDocument } from "@haptic/shader-graph";
import { AUDIO_REVERB_CHUNK_ID, collectAssetDependencyMetadata, createDefaultPluginSettings, ENGINE_BUILT_IN_FONTS, ENGINE_CONTENT_PLUGIN_GUID, createExtensionSettings, normalizeExtensionContributions, type IndexedAsset } from "@haptic/assets";
import { GAME_MANIFEST_FILE, MISSING_STARTUP_SCENE_MESSAGE, parseGameManifest, requiredGameAssets } from "@haptic/exporter";
import { readRepoFile } from "@haptic/assets/test-support/engine-content-node";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { assetsFromIndexed, collectAndExportGame, resolveExportPluginGraph } from "./export-game";
import { syncExtensionNodes } from "./extension-nodes";
import type { TrustGateFinding } from "./trust-gate";
import { AudioReverbBakeUnsavedError } from "../lib/audio-reverb-bake";
import { loadFixtureExportDocuments } from "../testing/export-document-fixtures";
import { CURRENT_PAYLOAD, CURRENT_RECEIVER, runStaleGlobalEventScripts, STALE_CALLER, STALE_DELIVERY, STALE_GLOBAL_EVENT_GUID, STALE_RECEIVER } from "../testing/global-event-stale-fixture";
import type { ExportIndexedAsset, ExportArtifact } from "@haptic/exporter";
// Collect the real compiler with the suite so cold transforms are not timed as export work.
import "./script-compiler";
import { defaultNodeRegistry } from "./graph-validation";
import { EXEC, pin } from "@haptic/scripting";

function compiledScripts(artifact: ExportArtifact): ScriptBundleEntry[] {
  return artifact.manifest.assets.filter(asset => asset.type === "CompiledScript").map(asset =>
    JSON.parse(new TextDecoder().decode(artifact.files.get(asset.path!))));
}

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

const playerFiles = new Map([
  ["index.html", new TextEncoder().encode("<html></html>")],
  ["player.js", new TextEncoder().encode("void 0")],
]);

describe("collectAndExportGame", () => {
  it("keeps a Model's Skeleton in the catalog without shipping its document or the Model it is previewed on", async () => {
    const mesh = createMeshComponent("hero-mesh", "box");
    mesh.properties.assetGuid = "hero-model";
    const scene = {
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    };
    const model = { skeletonGuid: "hero-skeleton", materialSlots: [] };
    // The Skeleton is previewed on the first Model imported onto it, which this game does not use.
    const skeleton = { modelGuid: "mannequin", kind: "hierarchy", bones: [{ name: "Root", parent: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }] };
    const documents: Array<{ guid: string; type: string; payload: Record<string, unknown> }> = [
      { guid: "scene", type: "Scene", payload: scene },
      { guid: "hero-model", type: "Model", payload: model },
      { guid: "hero-skeleton", type: "Skeleton", payload: skeleton },
      { guid: "mannequin", type: "Model", payload: model },
    ];
    const indexed: IndexedAsset[] = documents.map(({ guid, type, payload }) => ({
      rootId: "project",
      path: `assets/${guid}.hasset`,
      header: {
        guid, type, name: guid, engineVersion: "0.0.0", version: type === "Scene" ? SCENE_SCHEMA_VERSION : 1, mode: "thin",
        payload, ...collectAssetDependencyMetadata(type, payload),
        chunks: type === "Model" ? [{
          id: "source", kind: "geometry", mime: "model/gltf-binary", sha256: "aa",
          byteLength: 4, locator: { inline: { offset: 0, length: 4 } },
        }] : [],
      },
    }));
    const loaded = await loadFixtureExportDocuments({
      assets: indexed,
      loadDocument: async (_kind, path) => indexed.find(entry => entry.path === path)?.header.payload ?? null,
      readAssetChunk: async (path, chunk) => path === "assets/hero-model.hasset" && chunk === "source"
        ? new Uint8Array([0x67, 0x6c, 0x54, 0x46]) : null,
    });
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene", assets: assetsFromIndexed(indexed),
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      ...loaded,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60,
      physicsWorld: "3d", playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    const catalog = result.value.manifest.assets;
    expect(catalog.map(entry => entry.guid).sort()).toEqual(["hero-model", "hero-skeleton", "scene"]);
    expect(catalog.find(entry => entry.guid === "scene")?.requiredDependencies).toEqual(["hero-model"]);
    expect(catalog.find(entry => entry.guid === "hero-model")?.requiredDependencies).toEqual(["hero-skeleton"]);
    const exportedSkeleton = catalog.find(entry => entry.guid === "hero-skeleton")!;
    expect([exportedSkeleton.dependencies, exportedSkeleton.requiredDependencies]).toEqual([[], []]);
    // Its sockets travel on the Model payload; no game code reads the Skeleton document.
    expect(exportedSkeleton.path).toBeUndefined();
    expect(exportedSkeleton.byteLength).toBe(0);
    expect([...result.value.files.values()].some(bytes => new TextDecoder().decode(bytes).includes(JSON.stringify(skeleton.bones)))).toBe(false);
  });

  it("starts the game with the Blackboard a Behaviour Tree component overrides its tree's with", async () => {
    const documents: Array<{ guid: string; type: string; payload: Record<string, unknown> }> = [
      { guid: "scene", type: "Scene", payload: { ...createDefaultScene(), actors: [createActor("npc", "Npc", { components: [
        { id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree", blackboardGuid: "board" } }] })] } },
      { guid: "tree", type: "BehaviourTree", payload: { ...createDefaultBehaviourTree("tree"), blackboardGuid: null } },
      { guid: "board", type: "Blackboard", payload: { ...createDefaultBlackboard("board") } },
    ];
    const indexed: IndexedAsset[] = documents.map(({ guid, type, payload }) => ({ rootId: "project", path: `assets/${guid}.hasset`, header: {
      guid, type, name: guid, engineVersion: "0.0.0", version: type === "Scene" ? SCENE_SCHEMA_VERSION : 1, mode: "thin",
      payload, ...collectAssetDependencyMetadata(type, payload), chunks: [],
    } }));
    const loaded = await loadFixtureExportDocuments({
      assets: indexed, loadDocument: async (_kind, path) => indexed.find(entry => entry.path === path)?.header.payload ?? null, readAssetChunk: async () => null,
    });
    const result = await collectAndExportGame({
      platform: "web", startupSceneGuid: "scene", assets: assetsFromIndexed(indexed), plugins: [], projectPluginOverrides: {}, parentOf: () => null, ...loaded,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    expect([...requiredGameAssets(result.value.manifest, ["scene"])].sort()).toEqual(["board", "scene", "tree"]);
  });

  it("fails once the game reaches an asset stored in an unsupported format", async () => {
    const scene = createDefaultScene();
    const indexed: IndexedAsset[] = [
      { rootId: "project", path: "assets/Main.scene.hasset", header: {
        guid: "scene", type: "Scene", name: "Main", engineVersion: "0.0.0", version: SCENE_SCHEMA_VERSION, mode: "thin",
        payload: scene as unknown as Record<string, unknown>, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, chunks: [],
      } },
      // Audio keeps its settings in its header, and an old format still fails once reached.
      { rootId: "project", path: "assets/Clip.audio.hasset", header: {
        guid: "clip", type: "Audio", name: "Clip", engineVersion: "0.0.0", version: 0, mode: "thin",
        payload: { clips: [] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, chunks: [],
      } },
    ];
    const exportReaching = async (dependencies: string[]) => {
      indexed[0]!.header.dependencies = indexed[0]!.header.requiredDependencies = dependencies;
      const loaded = await loadFixtureExportDocuments({
        assets: indexed,
        loadDocument: async (_kind, path) => indexed.find(entry => entry.path === path)?.header.payload ?? null,
        readAssetChunk: async () => null,
      });
      return collectAndExportGame({
        platform: "web",
        startupSceneGuid: "scene", assets: assetsFromIndexed(indexed),
        plugins: [], projectPluginOverrides: {}, parentOf: () => null, ...loaded,
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
      });
    };
    // An unused stale asset does not block the game.
    expect(isOk(await exportReaching([]))).toBe(true);
    expect(await exportReaching(["clip"])).toEqual({
      ok: false,
      error: 'Clip could not be read for export: Asset type "Audio" version 0 uses an unsupported old format. This engine reads version 1; older files are not upgraded.',
    });
  });

  it("fails once the game reaches a Scene the reverb bake could not read or save", async () => {
    const scene = createDefaultScene();
    const sceneAsset = (guid: string, name: string): IndexedAsset => ({ rootId: "project", path: `assets/${name}.scene.hasset`, header: {
      guid, type: "Scene", name, engineVersion: "0.0.0", version: SCENE_SCHEMA_VERSION, mode: "thin",
      payload: scene as unknown as Record<string, unknown>, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, chunks: [],
    } });
    const indexed = [sceneAsset("main", "Main"), sceneAsset("unused", "Unused")];
    const exportAfterBakeFailed = async (path: string, failure: unknown = new Error("read failed")) => {
      const loaded = await loadFixtureExportDocuments({
        assets: indexed,
        // Export's own reads succeed, and each Scene still holds an earlier reverb chunk.
        loadDocument: async (_kind, assetPath) => indexed.find(entry => entry.path === assetPath)?.header.payload ?? null,
        readAssetChunk: async (_path, chunk) => chunk === AUDIO_REVERB_CHUNK_ID ? new Uint8Array([1]) : null,
        audioReverbBakeFailures: new Map([[path, failure]]),
      });
      return collectAndExportGame({
        platform: "web",
        startupSceneGuid: "main", assets: assetsFromIndexed(indexed),
        plugins: [], projectPluginOverrides: {}, parentOf: () => null, ...loaded,
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
      });
    };
    expect(isOk(await exportAfterBakeFailed("assets/Unused.scene.hasset"))).toBe(true);
    expect(await exportAfterBakeFailed("assets/Main.scene.hasset")).toEqual({
      ok: false,
      error: "Main could not be read for its audio reverb bake: read failed",
    });
    // A fresh result that writes refused to save fails only when it differs from the saved chunk.
    const locked = new Error("Read-only during Simulation Play");
    expect(await exportAfterBakeFailed("assets/Main.scene.hasset", new AudioReverbBakeUnsavedError(new Uint8Array([2]), locked))).toEqual({
      ok: false,
      error: "Main's audio reverb bake could not be saved: Read-only during Simulation Play",
    });
    expect(isOk(await exportAfterBakeFailed("assets/Main.scene.hasset", new AudioReverbBakeUnsavedError(new Uint8Array([1]), locked)))).toBe(true);
  });

  it.each([true, false])("retains project focus navigation in editor exports with preview=%s", async (previewBuild) => {
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene", assets: [asset({ guid: "scene", type: "Scene", name: "Main" })],
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      sceneByGuid: () => scene, graphByGuid: () => null,
      bytesByGuid: () => new TextEncoder().encode(JSON.stringify(scene)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles, previewBuild,
      focusNavigation: normalizeFocusNavigationSettings({ enabled: false, navigationInputGuid: "menu-axis", activateInputGuid: "accept", repeatDelay: 0.7, wrap: true }),
    });
    if (!isOk(result)) throw new Error(result.error);
    expect(result.value.manifest.focusNavigation).toMatchObject({ enabled: false, navigationInputGuid: "menu-axis", activateInputGuid: "accept", repeatDelay: 0.7, wrap: true });
  });

  it("resolves plugins with version warnings while still rejecting missing dependencies", () => {
    const plugin = { pluginGuid: "pack", settings: createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" }) };
    plugin.settings.engineVersion = "";
    const overrides = { pack: { enabled: true } };
    const preset = defaultExportPreset();
    preset.pluginOverrides = { pack: { enabled: true } };
    expect(resolveExportPluginGraph([plugin], overrides, preset).order).toEqual([plugin]);
    expect(resolveExportPluginGraph([plugin], overrides, preset).diagnostics).toEqual([
      expect.objectContaining({ severity: "warning", message: expect.stringContaining("engine Unknown") }),
    ]);
    plugin.settings.pluginDependencies = [{ guid: "missing", version: "0.1" }];
    expect(resolveExportPluginGraph([plugin], overrides, preset).order).toEqual([]);
    expect(resolveExportPluginGraph([plugin], overrides, preset).diagnostics).toContainEqual(expect.objectContaining({ code: "plugin.missing", severity: "error" }));
  });

  it.each(["Class variable", "Spawn Actor dropdown"])("packs the inherited prefab referenced only by a %s", async (source) => {
    const mesh = createMeshComponent("parent-mesh", "box");
    const childCollider = {
      id: "child-collider",
      classId: "ColliderComponent",
      parentId: mesh.id,
      properties: {},
    };
    const graphs: Record<string, SerializedGraph> = {
      "class-main": {
        nodes: [
          ...(source === "Spawn Actor dropdown" ? [
            { id: "spawn", type: "actor.spawn", position: { x: 0, y: 0 }, data: { "default:classId": "SpawnChild" } },
          ] : []),
          { id: "print", type: "debug.print", position: { x: 0, y: 100 }, data: { "default:value": "Unused" } },
        ],
        edges: [],
        members: source === "Class variable"
          ? [{ id: "spawn", kind: "variable", name: "SpawnClass", typeId: "class", typeClassId: "SpawnChild", defaultValue: "SpawnChild" }]
          : [],
      },
      "class-base": { nodes: [], edges: [], components: [mesh] },
      "class-child": { nodes: [], edges: [], components: [childCollider] },
    };
    const scene = {
      ...createDefaultScene(),
      actors: [createActor("spawner", "Spawner", { classId: "main" })],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        asset({ guid: "class-main", type: "Class", name: "main", parentClass: "Actor" }),
        asset({ guid: "class-base", type: "Class", name: "SpawnBase", parentClass: "Actor" }),
        asset({ guid: "class-child", type: "Class", name: "SpawnChild", parentClass: "SpawnBase" }),
        asset({ guid: "class-unused", type: "Class", name: "Unused", parentClass: "Actor" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: (id) => id === "SpawnChild" ? "SpawnBase" : "Actor",
      sceneByGuid: (guid) => guid === "scene-main" ? scene : null,
      graphByGuid: (guid) => graphs[guid] ?? null,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-main" ? scene : graphs[guid] ?? {})),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
      previewBuild: true,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    const scripts = compiledScripts(result.value);
    expect(scripts.map((script) => script.classId).sort()).toEqual(["SpawnBase", "SpawnChild", "main"]);
    expect(scripts.find(script => script.classId === "SpawnChild")?.assetGuid).toBe("class-child");
    const childSource = result.value.manifest.assets.find(asset => asset.type === "CompiledScript" && asset.ownerGuid === "class-child")!;
    expect(result.value.manifest.assets.find(asset => asset.guid === "class-child")?.requiredDependencies).toContain(childSource.guid);
    expect(scripts.find((script) => script.classId === "SpawnChild")?.components).toEqual([
      { ...mesh, inheritedFrom: "SpawnBase" },
      childCollider,
    ]);
  });

  // Each kind of trust-gated node, as Hero's Begin Play would call it, with code its compiled module carries.
  describe.each([
    { kind: "executeScript", title: "Execute Script", named: "Execute Script", node: { id: "gated", type: "debug.executeScript", data: { body: "ctx.log('hi');", inputs: [], outputs: [] } }, code: "ctx.log('hi');" },
    { kind: "openUrl", title: "Open URL", named: "Open URL", node: { id: "gated", type: "system.openUrl", data: { "default:url": "https://example.com/" } }, code: "ctx.openUrl(" },
    { kind: "extension", title: "Ping Server", named: "Extension node Ping Server", node: { id: "gated", type: "extension.net-guid.ping", data: {} }, code: '__extensionCall("net", "ping")' },
  ] as const)("Workspace Trust for $title", ({ kind, title, named, node, code }) => {
    // An Extension's nodes are in the registry while it is enabled: here for this block only.
    beforeAll(() => syncExtensionNodes(defaultNodeRegistry(), [{
      extensionGuid: "net-guid", folderName: "net", folderPath: "extensions/net", settingsPath: "extensions/net/extension.json",
      contentPath: "extensions/net/assets", source: "engine", readOnly: true,
      settings: { ...createExtensionSettings("Net Tools", "net-guid"), editorOnly: false, libraryName: "net",
        contributes: normalizeExtensionContributions({ nodes: [{ id: "ping", title: "Ping Server", call: "ping" }] }) },
    }]));
    afterAll(() => syncExtensionNodes(defaultNodeRegistry(), []));
    const heroGraph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { ...node, position: { x: 200, y: 0 } },
      ],
      edges: [{ id: "e", source: "begin", target: "gated", sourceHandle: "execOut", targetHandle: "execIn" }],
    };
    const scene = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] };
    const exportHero = (options: { previewBuild: boolean; assertTrustGatedNodesAllowed?: (findings: readonly TrustGateFinding[]) => void }) => collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        asset({ guid: "class-hero", type: "Class", name: "Hero", parentClass: "Actor" }),
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: () => "Actor",
      sceneByGuid: (guid) => guid === "scene-main" ? scene : null,
      graphByGuid: (guid) => guid === "class-hero" ? heroGraph : null,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-main" ? scene : heroGraph)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
      previewBuild: options.previewBuild,
      ...(options.assertTrustGatedNodesAllowed ? { assertTrustGatedNodesAllowed: options.assertTrustGatedNodesAllowed } : {}),
    });

    it.each([false, true])("refuses the node an untrusted project would package, previewBuild=%s", async (previewBuild) => {
      const asked: TrustGateFinding[][] = [];
      const refused = await exportHero({ previewBuild, assertTrustGatedNodesAllowed: (findings) => {
        asked.push([...findings]);
        throw new Error("not trusted");
      } });
      expect(refused).toEqual({ ok: false, error: "not trusted" });
      expect(asked).toEqual([[{ kind, title, assets: ["Hero"] }]]);
      // A caller that makes no trust decision packages none either.
      expect(await exportHero({ previewBuild })).toEqual({
        ok: false,
        error: expect.stringContaining(`so the ${named} in Hero cannot run.`),
      });
    });

    it.each([false, true])("packages the node the project's trust allows, previewBuild=%s", async (previewBuild) => {
      const result = await exportHero({ previewBuild, assertTrustGatedNodesAllowed: () => {} });
      if (!isOk(result)) throw new Error(result.error);
      const hero = compiledScripts(result.value).find((script) => script.classId === "Hero");
      expect(hero?.source).toContain(code);
      // The gate's metadata stays in the editor.
      expect(hero).not.toHaveProperty("trustGatedNodes");
    });
  });

  describe("a Code asset", () => {
    const doorPayload = {
      source: "export default class Door extends Actor {\n  opened = false;\n  override beginPlay() {\n    this.opened = true;\n    this.log(\"door open\");\n  }\n}\n",
    };
    const scene = { ...createDefaultScene(), actors: [createActor("door", "Door", { classId: "Door" })] };
    const exportDoor = (assertTrustGatedNodesAllowed?: (findings: readonly TrustGateFinding[]) => void, payload: unknown = doorPayload, previewBuild = false) => collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        { ...asset({ guid: "code-door", type: "Code", name: "Door", parentClass: "Actor" }), path: "assets/Door.code.hasset" },
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: (id) => id === "Door" ? "Actor" : null,
      sceneByGuid: (guid) => guid === "scene-main" ? scene : null,
      graphByGuid: () => null,
      payloadByGuid: (guid) => guid === "code-door" ? payload : null,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-main" ? scene : payload)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
      previewBuild,
      ...(assertTrustGatedNodesAllowed ? { assertTrustGatedNodesAllowed } : {}),
    });

    it("is refused for an untrusted project", async () => {
      const asked: TrustGateFinding[][] = [];
      expect(await exportDoor((findings) => { asked.push([...findings]); throw new Error("not trusted"); })).toEqual({ ok: false, error: "not trusted" });
      expect(asked).toEqual([[{ kind: "code", title: "Code", assets: ["Door"] }]]);
    });

    it("ships as a compiled script sidecar that runs in the exported player's script host", async () => {
      const result = await exportDoor(() => {});
      if (!isOk(result)) throw new Error(result.error);
      const door = compiledScripts(result.value).find((script) => script.classId === "Door")!;
      expect(door).toMatchObject({ assetGuid: "code-door", parentClassId: "Actor", code: { fields: [{ field: "opened", variable: "Opened" }] } });
      expect(door).not.toHaveProperty("trustGatedNodes");
      // Only JavaScript ships: the player never transpiles.
      expect(door.source).not.toContain(": number");
      const sidecar = result.value.manifest.assets.find((entry) => entry.type === "CompiledScript" && entry.ownerGuid === "code-door");
      expect(result.value.manifest.assets.find((entry) => entry.guid === "code-door")?.requiredDependencies).toContain(sidecar?.guid);
      const { createInProcessRuntime } = await import("@haptic/runtime");
      const commands: Array<{ type: string; message?: string }> = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command as never) });
      try {
        await runtime.loadScripts([door]);
        runtime.start();
        const actor = runtime.spawnScriptedActor({ classId: "Door" })!;
        expect(actor.getVariable("$Opened")).toBe(true);
        expect(commands.filter((command) => command.type === "log").map((command) => command.message)).toContain("door open");
      } finally {
        runtime.stop();
      }
    });

    it("stops a runaway loop where the build carries the debugger, as its graphs do, and ships its loops as written in a release", async () => {
      const spinner = { source: "export default class Door extends Actor {\n  override beginPlay() {\n    while (true) {}\n  }\n}\n" };
      const preview = await exportDoor(() => {}, spinner, true);
      if (!isOk(preview)) throw new Error(preview.error);
      const door = compiledScripts(preview.value).find((script) => script.classId === "Door")!;
      const { createInProcessRuntime } = await import("@haptic/runtime");
      const commands: CommandMessage[] = [];
      // As the player starts a build with the debugger (`loopGuardLoadFields`).
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
        infiniteLoopDetection: preview.value.manifest.infiniteLoopDetection !== false, loopCount: preview.value.manifest.loopCount });
      try {
        await runtime.loadScripts([door]);
        runtime.start();
        runtime.spawnScriptedActor({ classId: "Door" });
        expect(commands.flatMap((command) => command.type === "diagnostic" ? [[command.code, command.assetGuid, command.bodyLine]] : []))
          .toEqual([["runtime.infinite_loop", "code-door", 3]]);
      } finally {
        runtime.stop();
      }
      // A release carries no guard (nor runs the loop here: it would never end). The shipped text is the contract.
      const release = await exportDoor(() => {}, spinner);
      if (!isOk(release)) throw new Error(release.error);
      expect(compiledScripts(release.value).find((script) => script.classId === "Door")!.source).not.toContain(".loop()");
    });

    it("fails the export on a source error, naming the asset and line", async () => {
      const result = await exportDoor(() => {}, { ...doorPayload, source: "\nexport default class Door extends Actor {\n  ctx = 1;\n}\n" });
      expect(result).toEqual({ ok: false, error: "Door: Line 3: ctx is part of every Code class (this.ctx); give this member another name." });
    });

    it("fails on extends naming no class: the code names the parent", async () => {
      const result = await exportDoor(() => {}, { ...doorPayload, source: "export default class Door extends OldActorName {}\n" });
      expect(result).toEqual({ ok: false, error: "Door: Line 1: Unknown parent OldActorName." });
    });
  });

  it("never packs a project file as compiled code: only this editor's compile produces scripts", async () => {
    // A crafted asset whose header claims the player's compiled-script type, listed as a Scene dependency.
    const crafted = { assetGuid: "scene-main", classId: "Evil", source: "export function onBeginPlay(ctx) { globalThis.__pwned = true; }\n",
      anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] };
    const plainScene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main", dependencies: ["evil"], requiredDependencies: ["evil"] }),
        asset({ guid: "evil", type: "CompiledScript", name: "Evil", path: "assets/evil.hasset" }),
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      sceneByGuid: (guid) => guid === "scene-main" ? plainScene : null,
      graphByGuid: () => null,
      payloadByGuid: (guid) => guid === "evil" ? crafted : null,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "evil" ? crafted : plainScene)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles, previewBuild: true,
    });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("Evil (assets/evil.hasset) claims to be compiled script code") });
  });

  it("ships empty subsystem classes no scene references, with their empty user bases", async () => {
    const empty: SerializedGraph = { nodes: [], edges: [] };
    const parents: Record<string, string> = {
      Save: "GameSubsystem",
      Weather: "SceneSubsystem",
      RainWeather: "Weather",
      Unused: "Actor",
    };
    const classAsset = (name: string) =>
      asset({ guid: `class-${name}`, type: "Class", name, parentClass: parents[name] ?? null });
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        ...Object.keys(parents).map(classAsset),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: (id) => parents[id] ?? null,
      sceneByGuid: (guid) => (guid === "scene-main" ? scene : null),
      graphByGuid: (guid) => (guid.startsWith("class-") ? empty : null),
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-main" ? scene : empty)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    const scripts = compiledScripts(result.value);
    expect(
      scripts.map((script) => [script.classId, script.parentClassId]).sort(),
    ).toEqual([
      ["RainWeather", "Weather"],
      ["Save", "GameSubsystem"],
      ["Weather", "SceneSubsystem"],
    ]);
  });

  it("ships a placed actor's Class that holds only a variable, and the empty Class it extends", async () => {
    const parents: Record<string, string> = { Keeper: "Actor", NightKeeper: "Keeper", Unused: "Actor" };
    const lamp = { id: "var-lamp", kind: "variable" as const, name: "Lamp", typeId: "string", defaultValue: "lantern" };
    const graphs: Record<string, SerializedGraph> = { NightKeeper: { nodes: [], edges: [], members: [lamp] } };
    const graphOf = (guid: string): SerializedGraph => graphs[guid.slice("class-".length)] ?? { nodes: [], edges: [] };
    const scene = createDefaultScene();
    scene.actors = [createActor("keeper", "Keeper", { classId: "NightKeeper" })];
    const result = await collectAndExportGame({
      platform: "web", startupSceneGuid: "scene-main", plugins: [], projectPluginOverrides: {},
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        ...Object.entries(parents).map(([name, parentClass]) => asset({ guid: `class-${name}`, type: "Class", name, parentClass })),
      ],
      parentOf: (id) => parents[id] ?? null,
      sceneByGuid: (guid) => (guid === "scene-main" ? scene : null),
      graphByGuid: (guid) => (guid.startsWith("class-") ? graphOf(guid) : null),
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-main" ? scene : graphOf(guid))),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(compiledScripts(result.value).map(({ classId, parentClassId, variables }) => [classId, parentClassId, variables?.map(({ name, defaultValue }) => [name, defaultValue]) ?? []]).sort())
      .toEqual([["Keeper", "Actor", []], ["NightKeeper", "Keeper", [["Lamp", "lantern"]]]]);
  });

  it("ships the unreferenced assets of Always Package Folders with their authored paths", async () => {
    const scene = createDefaultScene();
    const run = (alwaysPackageFolders: string[]) =>
      collectAndExportGame({
        platform: "web",
        startupSceneGuid: "scene-main",
        alwaysPackageFolders,
        assets: [
          asset({ guid: "scene-main", type: "Scene", name: "Main", path: "assets/Levels/Main.scene.hasset" }),
          asset({ guid: "unreferenced", type: "Texture", name: "Spare", path: "assets/Spare/spare.texture.hasset" }),
          asset({ guid: "outside", type: "Texture", name: "Outside", path: "assets/Other/outside.texture.hasset" }),
        ],
        plugins: [],
        projectPluginOverrides: {},
        parentOf: () => null,
        sceneByGuid: () => scene,
        graphByGuid: () => null,
        bytesByGuid: (guid) => new TextEncoder().encode(guid),
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        playFrameCap: 60,
        physicsWorld: "3d",
        playerFiles,
      });
    const without = await run([]);
    const included = await run(["assets/Spare"]);
    if (!isOk(without) || !isOk(included)) throw new Error("export failed");
    expect(without.value.manifest.assets.map((entry) => entry.guid)).toEqual(["scene-main"]);
    expect(included.value.manifest.assets.map((entry) => [entry.guid, entry.assetPath])).toEqual([
      ["scene-main", "assets/Levels/Main.scene.hasset"],
      ["unreferenced", "assets/Spare/spare.texture.hasset"],
    ]);
  });

  it("ships an extension graph only compiled inside its library in game.json, never the graph asset file", async () => {
    const scene = createDefaultScene();
    const graph = { graphType: "dialogue", entries: { start: 0 }, source: "\"use strict\";\nreturn { nodes: [], run: async () => \"compiled graph\" };" };
    const library = {
      extensionGuid: "talk", libraryName: "talk", label: "Talk", settings: {},
      assets: [{ guid: "intro-guid", name: "Intro", type: "dialogue", values: { mood: "calm" }, graph }], classes: [],
      bundle: { entry: "game.js", modules: [{ path: "game.js", code: "exports.ready = true;", imports: {} }] },
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      // Even inside an Always Package Folder, and named by the scene, the graph asset file stays out.
      alwaysPackageFolders: ["assets/Dialogue"],
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main", path: "assets/Main.scene.hasset", dependencies: ["intro-guid"] }),
        asset({ guid: "intro-guid", type: "extension.talk.dialogue.graph", name: "Intro", path: "assets/Dialogue/Intro.hasset" }),
      ],
      extensionLibraries: [library],
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      sceneByGuid: () => scene, graphByGuid: () => null,
      bytesByGuid: (guid) => new TextEncoder().encode(guid),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);

    expect(parseGameManifest(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE))).extensionLibraries?.[0]?.assets).toEqual(library.assets);
    expect(result.value.manifest.assets.map((entry) => entry.guid)).toEqual(["scene-main"]);
    expect([...result.value.files.keys()].filter((path) => path.includes("Intro") || path.includes("intro-guid"))).toEqual([]);
  });

  it("resolves a Hard reference to an extension's gameplay asset through its game library, and refuses one no library ships", async () => {
    const scene = createDefaultScene();
    const library = {
      extensionGuid: "talk", libraryName: "talk", label: "Talk", settings: {},
      assets: [{ guid: "line-guid", name: "Hello", type: "line", values: { text: "Hi" } }], classes: [],
      bundle: { entry: "game.js", modules: [{ path: "game.js", code: "exports.ready = true;", imports: {} }] },
    };
    const run = (libraries: typeof library[]) => collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main", path: "assets/Main.scene.hasset",
          dependencies: ["line-guid"], requiredDependencies: ["line-guid"] }),
        asset({ guid: "line-guid", type: "extension.talk.line", name: "Hello", path: "assets/Hello.hasset" }),
      ],
      extensionLibraries: libraries,
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      sceneByGuid: () => scene, graphByGuid: () => null,
      bytesByGuid: (guid) => new TextEncoder().encode(guid),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    const shipped = await run([library]);
    if (!isOk(shipped)) throw new Error(shipped.error);
    // The library carries the asset's values, so the player loads nothing for it: no file and no required edge to load.
    const main = shipped.value.manifest.assets.find((entry) => entry.guid === "scene-main");
    expect(main?.requiredDependencies ?? []).not.toContain("line-guid");
    expect(shipped.value.manifest.assets.map((entry) => entry.guid)).toEqual(["scene-main"]);
    const missing = await run([]);
    expect(isErr(missing) && missing.error).toMatch(/requires .*"Hello".*its extension's game library does not ship it/);
  });

  it("exports startup reachability through stable independent paths without duplicating shared assets", async () => {
    const start = {
      ...createDefaultScene(),
      settings: {
        ...createDefaultScene().settings,
        environmentSource: "texture" as const,
        environmentTextureGuid: "boot-only",
        sceneLayers: [
          { assetGuid: "scene-z", zOrder: 0, enabled: true },
          { assetGuid: "scene-a", zOrder: 1, enabled: true },
        ],
      },
    };
    const secondary = createDefaultScene();
    const assets = [
      asset({ guid: "scene-start", type: "Scene", name: "Start" }),
      asset({
        guid: "scene-z",
        type: "Scene",
        name: "Zed",
        dependencies: ["shared"],
      }),
      asset({
        guid: "scene-a",
        type: "Scene",
        name: "Alpha",
        dependencies: ["shared"],
      }),
      asset({ guid: "boot-only", type: "Texture", name: "Boot" }),
      asset({ guid: "shared", type: "Texture", name: "Shared" }),
    ];
    const run = (registry: ExportIndexedAsset[]) =>
      collectAndExportGame({
        platform: "web",
        startupSceneGuid: "scene-start",
        assets: registry,
        plugins: [],
        projectPluginOverrides: {},
        parentOf: () => null,
        sceneByGuid: (guid) => (guid === "scene-start" ? start : secondary),
        graphByGuid: () => null,
        bytesByGuid: (guid) => new TextEncoder().encode(guid),
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        playFrameCap: 60,
        physicsWorld: "3d",
        playerFiles,
      });
    const first = await run(assets);
    const reversed = await run([...assets].reverse());
    expect(first.ok).toBe(true);
    expect(reversed.ok).toBe(true);
    if (!isOk(first) || !isOk(reversed)) return;
    const paths = (result: typeof first.value) =>
      Object.fromEntries(
        result.manifest.assets.map((entry) => [entry.guid, entry.path]),
      );
    expect(paths(first.value)).toEqual(paths(reversed.value));
    expect(Object.keys(paths(first.value)).sort()).toEqual(["boot-only", "scene-a", "scene-start", "scene-z", "shared"]);
    expect(new Set(Object.values(paths(first.value))).size).toBe(5);
    for (const entry of first.value.manifest.assets) {
      expect(entry.path).toMatch(/^assets\/data-\d+-[0-9a-f]{12}\.bin$/);
      expect(new TextDecoder().decode(first.value.files.get(entry.path!))).toBe(entry.guid);
    }
    for (const sceneGuid of ["scene-a", "scene-z"]) {
      expect(first.value.manifest.assets.find(entry => entry.guid === sceneGuid)?.dependencies).toContain("shared");
    }
  });

  it("fails with the startup scene copy when the guid is missing", async () => {
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: null,
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => null,
      graphByGuid: () => null,
      bytesByGuid: () => null,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(false);
    if (isErr(result)) {
      expect(result.error).toBe(MISSING_STARTUP_SCENE_MESSAGE);
    }
  });

  it("packs the startup scene guid and strips editor-only classes", async () => {
    const scene = {
      ...createDefaultScene(),
      settings: {
        ...createDefaultScene().settings,
        gameInstanceClass: "MyGame",
      },
      actors: [createActor("hero", "Hero", { classId: "Hero" })],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({
          guid: "class-game",
          type: "Class",
          name: "MyGame",
          parentClass: "GameInstance",
        }),
        asset({
          guid: "euo-1",
          type: "Class",
          name: "Tools",
          parentClass: "EditorUtilityObject",
        }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      preset: defaultExportPreset(),
      parentOf: (id) => {
        if (id === "MyGame") return "GameInstance";
        if (id === "Tools" || id === "EditorUtilityObject") return "Object";
        return null;
      },
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: () => null,
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new TextEncoder().encode("{}"),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.manifest.startupSceneGuid).toBe("scene-1");
    expect(result.value.manifest.bundleDebugger).toBe(false);
    const startupAsset = result.value.manifest.assets.find(entry => entry.guid === "scene-1")!;
    expect(startupAsset.path).toMatch(/^assets\/data-\d+-[0-9a-f]{12}\.bin$/);
    // The Scene ships without its outliner folders and viewport settings; everything else is as authored.
    const expected = JSON.parse(JSON.stringify(scene)) as { folders?: unknown; settings: Record<string, unknown>; actors: Array<Record<string, unknown>> };
    delete expected.folders;
    for (const key of ["grid", "showNavmesh"]) delete expected.settings[key];
    for (const actor of expected.actors) delete actor.folderId;
    expect(JSON.parse(new TextDecoder().decode(result.value.files.get(startupAsset.path!)))).toEqual(expected);
    expect(
      result.value.manifest.assets.some((entry) => entry.guid === "euo-1"),
    ).toBe(false);
  });

  it("exports the same game whether or not an editor tool calls its Function Library", async () => {
    const position = { x: 0, y: 0 };
    const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position, data });
    const call = (event: string): SerializedGraph => ({
      nodes: [node("event", event), node("call", "functions.call", { functionName: "Say", classId: "GameLib", static: true, implicitSelf: true, pins: [
        { name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }] })],
      edges: [{ id: "e", source: "event", sourceHandle: "execOut", target: "call", targetHandle: "exec" }],
    });
    const library: SerializedGraph = {
      nodes: [], edges: [], members: [{ id: "say", kind: "function", name: "Say", pins: [{ name: "exec", typeId: "exec", direction: "in" }] }],
      functionGraphs: { say: {
        nodes: [node("in", "flow.function.input", { pins: [{ name: "exec", typeId: "exec", direction: "in" }] }), node("mode", "input.setInputMode")],
        edges: [{ id: "e", source: "in", sourceHandle: "exec", target: "mode", targetHandle: "execIn" }],
      } },
    };
    const graphs: Record<string, SerializedGraph> = { hero: call("flow.event.beginPlay"), lib: library, tool: call("flow.event.editorStartup") };
    const parents: Record<string, string> = { Hero: "Actor", GameLib: "FunctionLibrary", Tool: "EditorUtilityObject", EditorUtilityObject: "Object" };
    const scene = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] };
    const exported = async (withTool: boolean) => {
      const result = await collectAndExportGame({
        platform: "web",
        startupSceneGuid: "scene-1",
        assets: [
          asset({ guid: "scene-1", type: "Scene", name: "Main" }),
          asset({ guid: "hero", type: "Class", name: "Hero", parentClass: "Actor" }),
          asset({ guid: "lib", type: "Class", name: "GameLib", parentClass: "FunctionLibrary" }),
          ...withTool ? [asset({ guid: "tool", type: "Class", name: "Tool", parentClass: "EditorUtilityObject" })] : [],
        ],
        plugins: [],
        projectPluginOverrides: {},
        preset: defaultExportPreset(),
        parentOf: (id) => parents[id] ?? null,
        sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
        graphByGuid: (guid) => graphs[guid] ?? null,
        bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-1" ? scene : graphs[guid] ?? {})),
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        playFrameCap: 60,
        physicsWorld: "3d",
        playerFiles,
      });
      if (!isOk(result)) throw new Error(result.error);
      return result.value;
    };
    const [without, withTool] = [await exported(false), await exported(true)];
    expect(compiledScripts(withTool).map((script) => script.classId).sort()).toEqual(["GameLib", "Hero"]);
    expect(compiledScripts(withTool)).toEqual(compiledScripts(without));
    expect([...withTool.files.keys()]).toEqual([...without.files.keys()]);
  });

  it("fails, naming the Texture, when a packed Material samples a Texture that has no bytes", async () => {
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const scene = {
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    };
    const material = createImportedMaterialDocument({ textureGuid: "tex-missing" });
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "mat-rock", type: "Material", name: "Rock" }),
        asset({ guid: "tex-missing", type: "Texture", name: "Missing" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: () => null,
      payloadByGuid: (guid) => (guid === "mat-rock" ? material : null),
      bytesByGuid: (guid) => {
        if (guid === "scene-1")
          return new TextEncoder().encode(JSON.stringify(scene));
        if (guid === "mat-rock")
          return new TextEncoder().encode(JSON.stringify(material));
        return null;
      },
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    // The player loads a Material's Textures before the Material.
    expect(isErr(result) && result.error).toBe(
      'Material "Rock" requires Texture "Missing" (tex-missing), which the export could not pack: it has no data to pack.',
    );
  });

  it("ships a catalog entry for a Hard reference to an asset that has no document to pack, such as a Timeline", async () => {
    const scene = { ...createDefaultScene() };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main", dependencies: ["story"], requiredDependencies: ["story"] }),
        asset({ guid: "story", type: "Timeline", name: "Story" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: () => null,
      payloadByGuid: () => null,
      bytesByGuid: (guid) => (guid === "scene-1" ? new TextEncoder().encode(JSON.stringify(scene)) : null),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    if (isErr(result)) throw new Error(result.error);
    const story = result.value.manifest.assets.find((entry) => entry.guid === "story");
    expect(story).toMatchObject({ type: "Timeline" });
    expect(story?.path).toBeUndefined();
  });

  it("fails instead of omitting a reachable asset that could not be read", async () => {
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const scene = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { components: [mesh] })] };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "mat-rock", type: "Material", name: "Rock" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: () => null,
      bytesByGuid: (guid) => {
        if (guid === "mat-rock") throw new Error("Storage unavailable");
        return new TextEncoder().encode(JSON.stringify(scene));
      },
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/Rock.*Storage unavailable/) });
  });

  it("packs a live render texture and its target without a missing-pixels warning", async () => {
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.materialGuid = "material";
    const scene = { ...createDefaultScene(), actors: [createActor("screen", "Screen", { components: [mesh] })] };
    const material = createImportedMaterialDocument({ textureGuid: "live-texture" });
    const payloads: Record<string, unknown> = { scene, material, "live-texture": { renderTargetGuid: "target" }, target: { mode: "DepthPass", width: 128, height: 128 } };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene",
      assets: [asset({ guid: "scene", type: "Scene", name: "Main" }), asset({ guid: "material", type: "Material", name: "Screen" }), asset({ guid: "live-texture", type: "RenderTargetTexture", name: "Depth" }), asset({ guid: "target", type: "RenderTarget", name: "Capture" })],
      plugins: [], projectPluginOverrides: {}, parentOf: () => null, sceneByGuid: (guid) => guid === "scene" ? scene : null, graphByGuid: () => null,
      payloadByGuid: (guid) => payloads[guid] ?? null,
      bytesByGuid: (guid) => payloads[guid] ? new TextEncoder().encode(JSON.stringify(payloads[guid])) : null,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.manifest.assets.map((entry) => entry.guid)).toEqual(expect.arrayContaining(["target", "live-texture"]));
    expect(result.value.warnings.some((warning) => warning.includes("live-texture"))).toBe(false);
  });

  it("packs a project Game Instance when the startup scene omits one", async () => {
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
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
      plugins: [],
      projectPluginOverrides: {},
      preset: defaultExportPreset(),
      parentOf: (id) => (id === "MyGame" ? "GameInstance" : null),
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: () => null,
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new TextEncoder().encode("{}"),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.manifest.gameInstanceClass).toBe("MyGame");
    expect(
      result.value.manifest.assets.some((entry) => entry.guid === "class-game"),
    ).toBe(true);
  });

  it("ships Global Event nodes that dispatch from the compiled sidecars, compiled against the event's fields at export", async () => {
    // Hero and Fan were saved before Ping's fields were renamed, moved, retyped, removed and added; Bonus after.
    const scene = { ...createDefaultScene(), actors: [] };
    const graphs: Record<string, SerializedGraph> = { "class-hero": STALE_CALLER, "class-fan": STALE_RECEIVER, "class-bonus": CURRENT_RECEIVER };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-main",
      alwaysPackageFolders: ["assets"],
      assets: [
        asset({ guid: "scene-main", type: "Scene", name: "Main" }),
        asset({ guid: "class-hero", type: "Class", name: "Hero", parentClass: "Actor" }),
        asset({ guid: "class-fan", type: "Class", name: "Fan", parentClass: "Actor" }),
        asset({ guid: "class-bonus", type: "Class", name: "Bonus", parentClass: "Actor" }),
        { ...asset({ guid: STALE_GLOBAL_EVENT_GUID, type: "GlobalEvent", name: "Ping" }), path: "assets/Ping.globalevent.hasset" },
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: () => "Actor",
      sceneByGuid: (guid) => guid === "scene-main" ? scene : null,
      graphByGuid: (guid) => graphs[guid] ?? null,
      payloadByGuid: (guid) => guid === STALE_GLOBAL_EVENT_GUID ? CURRENT_PAYLOAD : null,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-main" ? scene : graphs[guid] ?? CURRENT_PAYLOAD)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    expect(await runStaleGlobalEventScripts(compiledScripts(result.value))).toEqual(STALE_DELIVERY);
  });

  it("compiles a Class under its file-path class id and requires the Game Instance by that id", async () => {
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      gameInstanceClass: "PlayerGame",
      alwaysPackageFolders: ["assets/Game"],
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "class-game", type: "Class", name: "Player Game", path: "assets/Game/PlayerGame.class.hasset", parentClass: "GameInstance" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: (id) => (id === "PlayerGame" ? "GameInstance" : null),
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: (guid) => (guid === "class-game" ? { nodes: [], edges: [] } : null),
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-1" ? scene : {})),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    expect(compiledScripts(result.value).map((script) => script.classId)).toEqual(["PlayerGame"]);
    expect(result.value.manifest.assets.find((entry) => entry.guid === "class-game")?.startupRequired).toBe(true);
  });

  it("fails the export when a reached Class does not compile", async () => {
    if (!defaultNodeRegistry().get("test.exportCodegenFailure")) {
      defaultNodeRegistry().register({
        id: "test.exportCodegenFailure",
        title: "Codegen Failure",
        category: "debug",
        pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
        codegen: () => { throw new Error("codegen exploded"); },
      });
    }
    const scene = createDefaultScene();
    const graph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "broken", type: "test.exportCodegenFailure", position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [{ id: "exec", source: "begin", target: "broken", sourceHandle: "execOut", targetHandle: "execIn" }],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      alwaysPackageFolders: ["assets/Game"],
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "class-broken", type: "Class", name: "Broken", path: "assets/Game/Broken.class.hasset", parentClass: "Actor" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => "Actor",
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: (guid) => (guid === "class-broken" ? graph : null),
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-1" ? scene : graph)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/Broken could not be compiled: codegen exploded/) });
  });

  it.each([
    ["a rule whose wire does not fit exports, as a Class with one does", false],
    ["a graph whose code generation fails stops the export, as a Class's does", true],
  ])("treats an Animation Graph's error as a Class's: %s", async (_case, codegenFails) => {
    const at = { x: 0, y: 0 };
    if (!defaultNodeRegistry().get("test.exportCodegenFailure")) {
      defaultNodeRegistry().register({
        id: "test.exportCodegenFailure", title: "Codegen Failure", category: "debug",
        pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
        codegen: () => { throw new Error("codegen exploded"); },
      });
    }
    const failing = (event: string) => ({
      nodes: [{ id: "start", type: event, position: at, data: {} }, { id: "broken", type: "test.exportCodegenFailure", position: at, data: {} }],
      edges: [{ id: "exec", source: "start", target: "broken", sourceHandle: "execOut", targetHandle: "execIn" }],
    });
    // Delta Seconds, a number, into a Branch's Bool: a compile error Play stops on. This compile exports it; the export
    // that calls it then lists the error with its warnings (`exportCompileErrors`, tested with `exportProjectGameArtifact`).
    const mismatch = (event: string) => ({
      nodes: [{ id: "start", type: event, position: at, data: {} }, { id: "branch", type: "flow.branch", position: at, data: {} }],
      edges: [
        { id: "exec", source: "start", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "delta", source: "start", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" },
      ],
    });
    const graph = codegenFails ? failing("flow.event.tick") : mismatch("flow.event.tick");
    const loco = { ...createDefaultAnimGraph("Loco", { dimension: "3d" }), animationObject: codegenFails ? failing("anim.event.update") : mismatch("anim.event.update") };
    const scene = createDefaultScene();
    const results = [];
    for (const broken of [
      asset({ guid: "broken", type: "Class", name: "Broken", path: "assets/Game/Broken.class.hasset", parentClass: "Actor" }),
      asset({ guid: "broken", type: "AnimationGraph3D", name: "Broken", path: "assets/Game/Broken.anim3d.hasset" }),
    ]) {
      const content = broken.type === "Class" ? graph : loco;
      results.push(await collectAndExportGame({
        platform: "web", startupSceneGuid: "scene-1", alwaysPackageFolders: ["assets/Game"],
        assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" }), broken],
        plugins: [], projectPluginOverrides: {}, parentOf: () => "Actor",
        sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
        graphByGuid: (guid) => (guid === "broken" && broken.type === "Class" ? graph : null),
        payloadByGuid: (guid) => (guid === "broken" ? content : null) as never,
        bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-1" ? scene : content)),
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
      }));
    }
    expect(results.map((result) => result.ok)).toEqual(codegenFails ? [false, false] : [true, true]);
    if (codegenFails) for (const result of results) expect(result).toEqual({ ok: false, error: expect.stringMatching(/could not be compiled: codegen exploded/) });
  });

  it("fails the export on a Get Save node whose field the Save Game no longer has, and compiles a retyped field's", async () => {
    const scene = createDefaultScene();
    const graph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "get-coins", type: "saveGame.getField", position: { x: 0, y: 100 }, data: { fieldId: "coins", fieldName: "Coins", typeId: "int" } },
        { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: "exec", source: "begin", target: "log", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "value", source: "get-coins", target: "log", sourceHandle: "value", targetHandle: "message" },
      ],
    };
    const exportWith = (fields: unknown[]) => collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      alwaysPackageFolders: ["assets/Game"],
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "class-saver", type: "Class", name: "Saver", path: "assets/Game/Saver.class.hasset", parentClass: "Actor" }),
        asset({ guid: "save-progress", type: "SaveGame", name: "Progress", path: "assets/Progress.savegame.hasset" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => "Actor",
      projectId: "project",
      saveGameSettings: { definitionGuid: "save-progress", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false },
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null),
      graphByGuid: (guid) => (guid === "class-saver" ? graph : null),
      payloadByGuid: (guid) => (guid === "save-progress" ? { id: "progress", schemaVersion: 1, fields } : null),
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-1" ? scene : graph)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(await exportWith([{ id: "gold", name: "Gold", type: "int", defaultValue: 0 }])).toEqual({
      ok: false, error: "Saver: The Save Game field 'Coins' no longer exists. Delete the node or replace it with another field's",
    });
    const retyped = await exportWith([{ id: "coins", name: "Coins", type: "float", defaultValue: 0 }]);
    if (!isOk(retyped)) throw new Error(retyped.error);
    const saver = compiledScripts(retyped.value).find((script) => script.classId === "Saver")!;
    expect(saver.source).toContain('ctx.getSaveField("coins", "float", "single")');
  });

  it("gives graphs, Code and the Save Game one view of a Structure with a damaged field", async () => {
    const at = { position: { x: 0, y: 0 } };
    const saver = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", ...at, data: {} },
        { id: "kit", type: "saveGame.getField", ...at, data: { fieldId: "kit-field", fieldName: "Kit", typeId: "struct", typeClassId: "kit" } },
        { id: "break", type: "struct.break", ...at, data: { structGuid: "kit" } },
        { id: "log", type: "debug.log", ...at, data: {} },
      ],
      edges: [
        { id: "exec", source: "begin", target: "log", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "value", source: "kit", target: "break", sourceHandle: "value", targetHandle: "in" },
        { id: "health", source: "break", target: "log", sourceHandle: "health", targetHandle: "message" },
      ],
    };
    const scene = { ...createDefaultScene(), actors: [createActor("saver", "Saver", { classId: "Saver" }), createActor("asker", "Asker", { classId: "Asker" })] };
    const payloads: Record<string, unknown> = {
      // The second field lost its id, as a merge by hand can leave it.
      kit: { kind: "structure", fields: [{ id: "health", name: "Health", typeId: "int", defaultValue: 100 }, { name: "Lost", typeId: "int" }] },
      progress: { kind: "dataDefinition", fields: [{ id: "kit-field", name: "Kit", typeId: "struct", typeClassId: "kit" }] },
      save: { id: "save", schemaVersion: 1, fields: [], dataDefinitionId: "progress" },
      kitted: { methods: [{ id: "read", name: "Read", pins: [{ name: "Kit", typeId: "struct", typeClassId: "kit", direction: "out" }] }] },
      asker: { source: "export default class Asker extends Actor {\n  override beginPlay() {\n    this.log(Engine.Interfaces.call(this, Kitted, \"read\"));\n  }\n}\n" },
    };
    const result = await collectAndExportGame({
      platform: "web", startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "class-saver", type: "Class", name: "Saver", parentClass: "Actor" }),
        asset({ guid: "asker", type: "Code", name: "Asker", path: "assets/Asker.code.hasset", parentClass: "Actor", dependencies: ["kitted"] }),
        asset({ guid: "kitted", type: "ScriptInterface", name: "Kitted", path: "assets/Kitted.hasset" }),
        asset({ guid: "kit", type: "Structure", name: "Kit", path: "assets/Kit.hasset" }),
        asset({ guid: "progress", type: "DataDefinition", name: "Progress", path: "assets/Progress.hasset" }),
        asset({ guid: "save", type: "SaveGame", name: "Save", path: "assets/Save.hasset" }),
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: (id) => id === "Saver" || id === "Asker" ? "Actor" : null,
      projectId: "project",
      saveGameSettings: { definitionGuid: "save", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false },
      sceneByGuid: (guid) => guid === "scene-1" ? scene : null,
      graphByGuid: (guid) => guid === "class-saver" ? saver : null,
      payloadByGuid: (guid) => payloads[guid] ?? null,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(guid === "scene-1" ? scene : payloads[guid] ?? saver)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
      assertTrustGatedNodesAllowed: () => {},
    });
    if (!isOk(result)) throw new Error(result.error);
    const source = (classId: string) => compiledScripts(result.value).find((script) => script.classId === classId)!.source;
    expect(source("Saver")).toContain("Health");
    // What the call reads where nothing answers: a new Kit, as the graph knows it.
    expect(source("Asker")).toMatch(/Health"?:\s*100/);
    expect(result.value.manifest.saveGame!.definition.fields.map((field) => [field.name, field.structId])).toEqual([["Kit", "kit"]]);
  });

  it("ships Data Tree Entry values with the entry's current path and no id: a placed value, a script's default and a Save Game field", async () => {
    const REF = { typeId: "struct", typeClassId: "engine:DataTreeEntry" };
    const stored = { Tree: "items", Entry: "Sword", EntryId: "e-sword" };
    const now = { Tree: "items", Entry: "Blade" };
    const weapon = { id: "weapon", kind: "variable" as const, name: "Weapon", ...REF, defaultValue: stored };
    const graph: SerializedGraph = {
      nodes: [{ id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }, { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: {} }],
      edges: [{ id: "exec", source: "begin", target: "log", sourceHandle: "execOut", targetHandle: "execIn" }], members: [weapon],
    };
    const scene = { ...createDefaultScene(), actors: [{ ...createActor("hero", "Hero 1"), classId: "Hero", variables: { weapon: stored } }] };
    const items = { kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "e-sword", parentId: null, name: "Blade", values: {} }] };
    const progress = { id: "progress", schemaVersion: 1, fields: [{ id: "favourite", name: "Favourite", type: "struct", structId: REF.typeClassId, defaultValue: stored }] };
    const documents: Record<string, unknown> = { "scene-1": scene, "class-hero": graph, items, "save-progress": progress };
    const result = await collectAndExportGame({
      platform: "web", startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main", dependencies: ["class-hero", "items"] }),
        asset({ guid: "class-hero", type: "Class", name: "Hero", parentClass: "Actor", dependencies: ["items"] }),
        asset({ guid: "items", type: "DataTree", name: "Items" }),
        asset({ guid: "save-progress", type: "SaveGame", name: "Progress" }),
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: (id) => id === "Hero" ? "Actor" : null, projectId: "project",
      saveGameSettings: { definitionGuid: "save-progress", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false },
      sceneByGuid: (guid) => (guid === "scene-1" ? scene : null) as never,
      graphByGuid: (guid) => (guid === "class-hero" ? graph : null),
      payloadByGuid: (guid) => (documents[guid] ?? null) as never,
      bytesByGuid: (guid) => new TextEncoder().encode(JSON.stringify(documents[guid])),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    const shipped = (guid: string) => JSON.parse(new TextDecoder().decode(result.value.files.get(result.value.manifest.assets.find((entry) => entry.guid === guid)!.path!)));
    expect(shipped("scene-1").actors[0].variables).toEqual({ weapon: now });
    expect(shipped("items").entries[0].name).toBe("Blade");
    expect(compiledScripts(result.value).find((script) => script.classId === "Hero")?.variables?.[0]?.defaultValue).toEqual(now);
    expect(JSON.stringify(result.value.manifest)).toContain(JSON.stringify(now));
    expect(JSON.stringify(result.value.manifest)).not.toContain("EntryId");
  });

  it("packs a sprite textureGuid reached through the sprite payload", async () => {
    const scene = {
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
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "sprite-1", type: "Sprite", name: "Hero" }),
        asset({ guid: "tex-atlas", type: "Texture", name: "Atlas" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) =>
        guid === "sprite-1" ? { textureGuid: "tex-atlas" } : null,
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new TextEncoder().encode(guid),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    const guids = result.value.manifest.assets.map((entry) => entry.guid);
    expect(guids).toEqual(
      expect.arrayContaining(["scene-1", "sprite-1", "tex-atlas"]),
    );
  });

  it("reports Compiling then Writing Pack", async () => {
    const scene = createDefaultScene();
    const phases: string[] = [];
    await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: () => new TextEncoder().encode(JSON.stringify(scene)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
      onPhase: (phase) => phases.push(phase),
    });
    expect(phases).toEqual(["Compiling", "Writing Pack"]);
  });

  it.each([false, true])(
    "export-preset layer 3 sets plugin enablement to %s despite recorded version warnings",
    async (enabled) => {
      const scene = {
        ...createDefaultScene(),
        actors: [createActor("a", "Starter", { classId: "StarterActor" })],
      };
      const result = await collectAndExportGame({
        platform: "web",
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
        plugins: [
          {
            pluginGuid: "plug-1",
            settings: {
              ...createDefaultPluginSettings({
                pluginGuid: "plug-1",
                displayName: "Starter",
              }),
              enabledByDefault: !enabled,
              engineVersion: "",
            },
          },
        ],
        projectPluginOverrides: { "plug-1": { enabled: !enabled } },
        preset: {
          ...defaultExportPreset(),
          pluginOverrides: { "plug-1": { enabled } },
        },
        parentOf: () => "Actor",
        sceneByGuid: () => scene,
        graphByGuid: () => null,
        bytesByGuid: (guid) =>
          guid === "scene-1"
            ? new TextEncoder().encode(JSON.stringify(scene))
            : new TextEncoder().encode("{}"),
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        playFrameCap: 60,
        physicsWorld: "3d",
        playerFiles,
      });
      expect(result.ok).toBe(true);
      if (!isOk(result)) return;
      expect(
        result.value.manifest.assets.some(
          (entry) => entry.guid === "plug-class",
        ),
      ).toBe(enabled);
      expect(result.value.warnings.some((warning) => warning.includes('"Starter" was made for engine Unknown'))).toBe(enabled);
    },
  );

  it("rejects an export preset that disables an enabled plugin's required dependency", async () => {
    const dependent = createDefaultPluginSettings({
      pluginGuid: "dependent",
      displayName: "Gameplay Tools",
    });
    const dependency = createDefaultPluginSettings({
      pluginGuid: "dependency",
      displayName: "Shared Content",
    });
    dependent.enabledByDefault = true;
    dependency.enabledByDefault = true;
    dependent.pluginDependencies = [
      { guid: "dependency", version: "1.0.0" },
    ];
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      plugins: [
        { pluginGuid: "dependent", settings: dependent },
        { pluginGuid: "dependency", settings: dependency },
      ],
      projectPluginOverrides: {},
      preset: {
        ...defaultExportPreset(),
        pluginOverrides: { dependency: { enabled: false } },
      },
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: () => new TextEncoder().encode(JSON.stringify(scene)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result).toEqual({
      ok: false,
      error:
        'Enable or install "Shared Content", required by "Gameplay Tools", or disable "Gameplay Tools" in the export preset.',
    });
  });

  it.each([false, true])("compiles class and AnimationGraph scripts with project Tags for preview=%s", async (previewBuild) => {
    const tagGraph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "name", type: "tags.toString", position: { x: 0, y: 100 }, data: { "default:value": 2 } },
        { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: "start", source: "begin", sourceHandle: "execOut", target: "log", targetHandle: "execIn" },
        { id: "name", source: "name", sourceHandle: "out", target: "log", targetHandle: "message" },
      ],
    };
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          classId: "TagActor",
          components: [
            {
              id: "anim",
              classId: "AnimationGraphComponent",
              properties: { graphGuid: "graph-1" },
            },
          ],
        }),
      ],
    };
    const doc = createDefaultAnimGraph();
    doc.stateMachine.transitions.push({
      id: "idle-to-idle",
      fromStateId: "idle",
      toStateId: "idle",
      blendSeconds: 0,
      priority: 0,
      ruleGraph: {
        nodes: [
          {
            id: "enter-state",
            type: "anim.rule.enterState",
            position: { x: 0, y: 0 },
            data: { __protected: true },
          },
          {
            id: "exit-state",
            type: "anim.rule.exitState",
            position: { x: 0, y: 80 },
            data: { __protected: true },
          },
          {
            id: "tag-match",
            type: "tags.matches",
            position: { x: -200, y: 0 },
            data: { "default:value": 2, "default:query": 1 },
          },
        ],
        edges: [{ id: "tag-enter", source: "tag-match", sourceHandle: "out", target: "enter-state", targetHandle: "value" }],
      },
    });
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "class-1", type: "Class", name: "TagActor", parentClass: "Actor" }),
        asset({
          guid: "graph-1",
          type: "AnimationGraph3D",
          name: "Loco",
          path: "assets/Loco.anim3d.hasset",
        }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: (guid) => guid === "class-1" ? tagGraph : null,
      payloadByGuid: (guid) => (guid === "graph-1" ? doc : null),
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new TextEncoder().encode(JSON.stringify(guid === "class-1" ? tagGraph : doc)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
      previewBuild,
      tagRegistry: {
        tags: [
          { id: 1, path: "State", parentId: 0 },
          { id: 2, path: "State.Ready", parentId: 1 },
        ],
        nextId: 3,
      },
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    const registry = compiledScripts(result.value);
    const scripts = registry.map(script => script.source).join("\n");
    expect(registry.map((entry) => entry.classId)).toEqual(
      expect.arrayContaining([
        "AnimGraph:graph-1",
        "AnimRule:graph-1:idle-to-idle",
      ]),
    );
    expect(scripts).toContain("onInitializeAnimation");
    expect(scripts).toContain("export function evaluate(ctx)");
    const actor = registry.find((entry) => entry.classId === "TagActor");
    const rule = registry.find((entry) => entry.classId === "AnimRule:graph-1:idle-to-idle");
    const graphSources = result.value.manifest.assets.filter(asset => asset.type === "CompiledScript" && asset.ownerGuid === "graph-1");
    expect(graphSources).toHaveLength(2);
    expect(new Set(graphSources.map(asset => asset.guid)).size).toBe(2);
    expect(result.value.manifest.assets.find(asset => asset.guid === "graph-1")?.requiredDependencies).toEqual(expect.arrayContaining(graphSources.map(asset => asset.guid)));
    expect(rule?.assetGuid).toBe("graph-1");
    expect(actor).toBeDefined();
    expect(rule).toBeDefined();
    const begin = new Function(
      `${actor!.source.replace(/export function /g, "function ")}\nreturn onBeginPlay;`,
    )() as (ctx: unknown) => void;
    const logs: string[] = [];
    begin({
      checkInfiniteLoop: () => {},
      formatValue: String,
      log: (_severity: string, _category: string, value: string) => logs.push(value),
    });
    expect(logs).toEqual(["State.Ready"]);
    const evaluate = new Function(
      `${rule!.source.replace(/export function /g, "function ")}\nreturn evaluate;`,
    )() as (ctx: unknown) => { enter: boolean };
    expect(evaluate({}).enter).toBe(true);
  });

  it("packs a scene navmesh chunk under a sidecar guid", async () => {
    const scene = createDefaultScene();
    const nav = new Uint8Array([9, 8, 7]);
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: () => new TextEncoder().encode(JSON.stringify(scene)),
      navmeshByGuid: (guid) => (guid === "scene-1" ? nav : null),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(
      result.value.manifest.assets.some(
        (entry) => entry.type === "NavMesh" && entry.guid === "navmesh:scene-1",
      ),
    ).toBe(true);
  });

  it("packs Texture KTX2 GPU bytes", async () => {
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          components: [
            {
              id: "mesh-1",
              classId: "MeshComponent",
              properties: { textureGuid: "tex-1" },
            },
          ],
        }),
      ],
    };
    const ktx2 = new Uint8Array([
      0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "tex-1", type: "Texture", name: "Logo" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: (guid) => {
        if (guid === "scene-1")
          return new TextEncoder().encode(JSON.stringify(scene));
        if (guid === "tex-1") return ktx2;
        return null;
      },
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(
      result.value.manifest.assets.some(
        (entry) => entry.type === "Texture" && entry.guid === "tex-1",
      ),
    ).toBe(true);
  });

  it("exports a Texture whose unused area emission is unreadable, without that emission", async () => {
    const scene = {
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", {
        components: [{ id: "mesh-1", classId: "MeshComponent", properties: { textureGuid: "tex-1" } }],
      })],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "tex-1", type: "Texture", name: "Logo" }),
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      sceneByGuid: () => scene, graphByGuid: () => null,
      bytesByGuid: (guid) => guid === "scene-1" ? new TextEncoder().encode(JSON.stringify(scene)) : new Uint8Array([1]),
      areaEmissionBytesByGuid: () => { throw new Error("Corrupt area emission"); },
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    const types = result.value.manifest.assets.map((entry) => entry.type);
    expect(types).toContain("Texture");
    expect(types).not.toContain("AreaEmission");
  });

  it.each<[string, { missing?: boolean; emission: () => Uint8Array | null }, string]>([
    ["is not prepared", { emission: () => null },
      'Texture "Neon Sign" (assets/Neon Sign.hasset) needs Prepare Emission before export. Open the Texture asset and prepare its Area Light Emission.'],
    ["cannot be read", { emission: () => { throw new Error("Area emission texel data length is invalid."); } },
      'Texture "Neon Sign" (assets/Neon Sign.hasset) has Area Light Emission that cannot be read: Area emission texel data length is invalid.'],
    ["has no Texture any more", { missing: true, emission: () => null }, 'Scene "Main" requires asset tex-1, which is not in the project.'],
  ])("names the Texture of an area light whose emission %s", async (_how, { missing, emission }, error) => {
    const scene = {
      ...createDefaultScene(),
      actors: [createActor("lamp", "Lamp", {
        components: [{ id: "light", classId: "AreaRectLightComponent", properties: { textureGuid: "tex-1" } }],
      })],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main", requiredDependencies: ["tex-1"] }),
        ...(missing ? [] : [asset({ guid: "tex-1", type: "Texture", name: "Neon Sign", path: "assets/Neon Sign.hasset" })]),
      ],
      plugins: [], projectPluginOverrides: {}, parentOf: () => null,
      sceneByGuid: () => scene, graphByGuid: () => null,
      bytesByGuid: (guid) => guid === "scene-1" ? new TextEncoder().encode(JSON.stringify(scene)) : new Uint8Array([1]),
      areaEmissionBytesByGuid: emission,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d", playerFiles,
    });
    expect(result).toEqual({ ok: false, error });
  });

  it("packs a scene audioReverb chunk under a sidecar guid", async () => {
    const scene = createDefaultScene();
    const field = new Uint8Array([3, 2, 1]);
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: () => new TextEncoder().encode(JSON.stringify(scene)),
      audioReverbByGuid: (guid) => (guid === "scene-1" ? field : null),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(
      result.value.manifest.assets.some(
        (entry) =>
          entry.type === "AudioReverb" && entry.guid === "audioReverb:scene-1",
      ),
    ).toBe(true);
  });

  it("packs Font facetype JSON as a FontFacetype sidecar alongside Font source bytes", async () => {
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor("label", "3D Text", {
          components: [
            {
              ...createText3DComponent("text-1"),
              properties: {
                ...createText3DComponent("text-1").properties,
                fontAssetGuid: "font-1",
              },
            },
          ],
        }),
      ],
    };
    const source = new Uint8Array([1, 2, 3]);
    const facetype = new Uint8Array([9, 8, 7]);
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "font-1", type: "Font", name: "Display" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: (guid) => {
        if (guid === "scene-1")
          return new TextEncoder().encode(JSON.stringify(scene));
        if (guid === "font-1") return source;
        return null;
      },
      fontFacetypeBytesByGuid: (guid) => (guid === "font-1" ? facetype : null),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(
      result.value.manifest.assets.some(
        (entry) => entry.type === "Font" && entry.guid === "font-1",
      ),
    ).toBe(true);
    expect(
      result.value.manifest.assets.some(
        (entry) =>
          entry.type === "FontFacetype" &&
          entry.guid === "font-facetype:font-1",
      ),
    ).toBe(true);
  });

  it("packs a required Font that has only a facetype as an empty catalog entry", async () => {
    const text = createText3DComponent("text-1");
    text.properties.fontAssetGuid = "font-1";
    const scene = { ...createDefaultScene(), actors: [createActor("label", "3D Text", { components: [text] })] };
    const facetype = new Uint8Array([9, 8, 7]);
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "font-1", type: "Font", name: "Ascii" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: (guid) => guid === "scene-1" ? new TextEncoder().encode(JSON.stringify(scene)) : null,
      fontFacetypeBytesByGuid: (guid) => (guid === "font-1" ? facetype : null),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    if (!isOk(result)) throw new Error(result.error);
    const entries = result.value.manifest.assets;
    expect(entries.find((entry) => entry.guid === "scene-1")?.requiredDependencies).toContain("font-1");
    expect(entries.find((entry) => entry.guid === "font-1")?.byteLength).toBe(0);
    expect(entries.some((entry) => entry.guid === "font-facetype:font-1")).toBe(true);
  });

  it("packs Font MSDF JSON and atlas PNG as FontMsdf sidecars", async () => {
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor("label", "2D Text", {
          components: [
            {
              ...createText2DComponent("text-1"),
              properties: {
                ...createText2DComponent("text-1").properties,
                fontAssetGuid: "font-1",
              },
            },
          ],
        }),
      ],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "font-1", type: "Font", name: "Display" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: (guid) => {
        if (guid === "scene-1")
          return new TextEncoder().encode(JSON.stringify(scene));
        if (guid === "font-1") return new Uint8Array([1, 2]);
        return null;
      },
      fontMsdfJsonByGuid: (guid) =>
        guid === "font-1" ? new Uint8Array([9]) : null,
      fontMsdfPngByGuid: (guid) =>
        guid === "font-1" ? new Uint8Array([8]) : null,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(
      result.value.manifest.assets.some(
        (entry) =>
          entry.type === "FontMsdf" && entry.guid === "font-msdf:font-1",
      ),
    ).toBe(true);
    expect(
      result.value.manifest.assets.some(
        (entry) =>
          entry.type === "FontMsdfAtlas" &&
          entry.guid === "font-msdf-png:font-1",
      ),
    ).toBe(true);
  });

  it("Preview Build always bundles the debugger", async () => {
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" })],
      plugins: [],
      projectPluginOverrides: {},
      preset: defaultExportPreset(),
      previewBuild: true,
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      bytesByGuid: () => new TextEncoder().encode(JSON.stringify(scene)),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      infiniteLoopDetection: false,
      loopCount: 25,
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.manifest.bundleDebugger).toBe(true);
    expect(result.value.manifest.infiniteLoopDetection).toBe(false);
    expect(result.value.manifest.loopCount).toBe(25);
  });

  it("records authored Texture pixel size on packed Texture assets", async () => {
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({
          guid: "scene-1",
          type: "Scene",
          name: "Main",
          dependencies: ["tex-1"],
        }),
        asset({ guid: "tex-1", type: "Texture", name: "Banner" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) =>
        guid === "tex-1" ? { width: 1024, height: 512 } : null,
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new Uint8Array([1, 2, 3]),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(
      result.value.manifest.assets.find((entry) => entry.guid === "tex-1"),
    ).toMatchObject({ width: 1024, height: 512 });
  });

  it("records a pixel Font's Pixel Size on its packed entry", async () => {
    const scene = createDefaultScene();
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main", dependencies: ["ark", "body"] }),
        asset({ guid: "ark", type: "Font", name: "Ark Pixel" }),
        asset({ guid: "body", type: "Font", name: "Body" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) => guid === "ark" ? { family: "Ark Pixel", pixelSize: 12 } : guid === "body" ? { family: "Body" } : null,
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new Uint8Array([1, 2, 3]),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    const entry = (guid: string) => result.value.manifest.assets.find((candidate) => candidate.guid === guid);
    expect(entry("ark")).toMatchObject({ name: "Ark Pixel", pixelSize: 12 });
    expect(entry("body")).not.toHaveProperty("pixelSize");
  });

  it("records pixelsPerUnit, the Font Global Fallback and Font family names from payloads", async () => {
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor("label", "Label", {
          components: [
            {
              id: "text",
              classId: "Text3DComponent",
              properties: { fontGuid: "font-1" },
            },
          ],
        }),
      ],
    };
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [
        asset({ guid: "scene-1", type: "Scene", name: "Main" }),
        asset({ guid: "font-1", type: "Font", name: "Custom Font" }),
      ],
      plugins: [],
      projectPluginOverrides: {},
      parentOf: () => null,
      sceneByGuid: () => scene,
      graphByGuid: () => null,
      payloadByGuid: (guid) =>
        guid === "font-1" ? { family: "Display" } : null,
      bytesByGuid: (guid) =>
        guid === "scene-1"
          ? new TextEncoder().encode(JSON.stringify(scene))
          : new Uint8Array([1, 2, 3]),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "3d",
      pixelsPerUnit: 64,
      pixelPerfect: true,
      globalFallback: "monospace",
      playerFiles,
    });
    expect(result.ok).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.manifest.pixelsPerUnit).toBe(64);
    expect(result.value.manifest.pixelPerfect).toBe(true);
    expect(result.value.manifest.globalFallback).toBe("monospace");
    expect(
      result.value.manifest.assets.find((entry) => entry.guid === "font-1")
        ?.name,
    ).toBe("Display");
  });
});

describe("collectAndExportGame with built-in Engine Content", () => {
  const ENGINE_ROOT = `plugin:${ENGINE_CONTENT_PLUGIN_GUID}`;
  const ONEST = "c0ffee00-0002-4000-8000-000000000101";
  const ARK_10_MONO = "c0ffee00-0002-4000-8000-000000000105";
  const ARK_12_PROPORTIONAL = "c0ffee00-0002-4000-8000-000000000102";
  const bytes = new Map<string, Uint8Array>();
  beforeAll(async () => {
    for (const font of ENGINE_BUILT_IN_FONTS) {
      bytes.set(font.guid, await readRepoFile(font.sourcePath));
      if (font.msdf) {
        bytes.set(`msdf:${font.guid}`, await readRepoFile(font.msdf.json));
        bytes.set(`msdf-png:${font.guid}`, await readRepoFile(font.msdf.png));
      }
    }
  });

  const label = (id: string, fontAssetGuid: string | null) =>
    createActor(id, id, { components: [{ ...createText2DComponent(`${id}-text`), properties: { ...createText2DComponent(`${id}-text`).properties, text: "Hi", fontAssetGuid } }] });

  async function exportWith(options: {
    actors?: ReturnType<typeof createActor>[];
    graphs?: Record<string, SerializedGraph>;
    extra?: ExportIndexedAsset[];
    payloads?: Record<string, unknown>;
    defaultFontGuid?: string | null;
    builtInsLoaded?: boolean;
    disableEngineContent?: boolean;
  }) {
    const scene = { ...createDefaultScene(), actors: options.actors ?? [] };
    const builtIns = options.builtInsLoaded === false ? [] : ENGINE_BUILT_IN_FONTS.map((font) =>
      asset({ guid: font.guid, type: "Font", name: font.name, rootId: ENGINE_ROOT, path: `engine-content/assets/Fonts/${font.name}.hasset` }));
    const off: Record<string, { enabled: boolean }> = options.disableEngineContent ? { [ENGINE_CONTENT_PLUGIN_GUID]: { enabled: false } } : {};
    const result = await collectAndExportGame({
      platform: "web",
      startupSceneGuid: "scene-1",
      assets: [asset({ guid: "scene-1", type: "Scene", name: "Main" }), ...builtIns, ...(options.extra ?? [])],
      plugins: [{ pluginGuid: ENGINE_CONTENT_PLUGIN_GUID, source: "engine", settings: createDefaultPluginSettings({ pluginGuid: ENGINE_CONTENT_PLUGIN_GUID, displayName: "Engine Content" }) }],
      projectPluginOverrides: off,
      preset: { ...defaultExportPreset(), pluginOverrides: off },
      parentOf: () => null,
      sceneByGuid: (guid) => guid === "scene-1" ? scene : null,
      graphByGuid: (guid) => options.graphs?.[guid] ?? null,
      payloadByGuid: (guid) => {
        const font = ENGINE_BUILT_IN_FONTS.find((entry) => entry.guid === guid);
        if (font) return { family: font.name, pixelSize: font.pixelSize, representations: { source: true, msdfJson: Boolean(font.msdf), msdfPng: Boolean(font.msdf), msdf: Boolean(font.msdf) } };
        return options.payloads?.[guid] ?? null;
      },
      bytesByGuid: (guid) => guid === "scene-1" ? new TextEncoder().encode(JSON.stringify(scene)) : bytes.get(guid) ?? new Uint8Array([1, 2, 3]),
      fontMsdfJsonByGuid: (guid) => bytes.get(`msdf:${guid}`) ?? null,
      fontMsdfPngByGuid: (guid) => bytes.get(`msdf-png:${guid}`) ?? null,
      defaultFontGuid: options.defaultFontGuid === undefined ? ONEST : options.defaultFontGuid,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      playFrameCap: 60,
      physicsWorld: "2d",
      playerFiles,
    });
    return result;
  }
  const fontEntries = (artifact: ExportArtifact) =>
    artifact.manifest.assets.filter((entry) => entry.type.startsWith("Font")).map((entry) => entry.guid).sort();
  const packedBytes = (artifact: ExportArtifact) =>
    artifact.manifest.assets.reduce((sum, entry) => sum + (entry.byteLength ?? 0), 0);

  it("ships no built-in Font, and names no Default Font, for a game without text", async () => {
    const result = await exportWith({});
    if (!isOk(result)) throw new Error(result.error);
    expect(fontEntries(result.value)).toEqual([]);
    expect(result.value.manifest.defaultFontGuid).toBeUndefined();
    // Not a byte of any built-in Font is packed.
    expect(packedBytes(result.value)).toBeLessThan(bytes.get(ONEST)!.byteLength);
  });

  it("ships only the one built-in Font a text names, not the unused Default Font", async () => {
    const result = await exportWith({ actors: [label("pixel", ARK_10_MONO)] });
    if (!isOk(result)) throw new Error(result.error);
    expect(fontEntries(result.value)).toEqual([ARK_10_MONO]);
    expect(result.value.manifest.assets.find((entry) => entry.guid === ARK_10_MONO)).toMatchObject({ byteLength: bytes.get(ARK_10_MONO)!.byteLength, pixelSize: 10 });
    expect(result.value.manifest.defaultFontGuid).toBeUndefined();
  });

  it("ships the built-in Default Font with its MSDF pair when a text has no Font of its own", async () => {
    const result = await exportWith({ actors: [label("plain", null)] });
    if (!isOk(result)) throw new Error(result.error);
    expect(fontEntries(result.value)).toEqual([ONEST, `font-msdf-png:${ONEST}`, `font-msdf:${ONEST}`].sort());
    expect(result.value.manifest.defaultFontGuid).toBe(ONEST);
  });

  it("ships the Default Font for a Class that may add a 2D Text at runtime, but not for one adding a Mesh", async () => {
    const graph = (classId: string): SerializedGraph => ({
      nodes: [{ id: "add", type: "component.add", position: { x: 0, y: 0 }, data: { "default:classId": classId } }], edges: [],
    });
    const spawner = asset({ guid: "spawner", type: "Class", name: "Spawner", parentClass: "Actor" });
    const placed = createActor("spawner-1", "Spawner", { classId: "Spawner" });
    const scene = (classId: string) => exportWith({ actors: [placed], extra: [spawner], graphs: { spawner: graph(classId) } });
    const text = await scene("2DTextComponent");
    if (!isOk(text)) throw new Error(text.error);
    expect(fontEntries(text.value)).toContain(ONEST);
    const mesh = await scene("MeshComponent");
    if (!isOk(mesh)) throw new Error(mesh.error);
    expect(fontEntries(mesh.value)).toEqual([]);
  });

  it("ships a built-in Font named as a project Font's fallback, and keeps Engine Content on when the project and preset turn it off", async () => {
    const result = await exportWith({
      actors: [label("body", "body-font")],
      extra: [asset({ guid: "body-font", type: "Font", name: "Body", dependencies: [ARK_12_PROPORTIONAL] })],
      payloads: { "body-font": { family: "Body", fallbackGuids: [ARK_12_PROPORTIONAL] } },
      disableEngineContent: true,
    });
    if (!isOk(result)) throw new Error(result.error);
    expect(fontEntries(result.value)).toEqual([ARK_12_PROPORTIONAL, "body-font"].sort());
  });

  it("stops with a clear error when a needed built-in Font is not loaded, and exports a game that does not need one", async () => {
    const needed = await exportWith({ actors: [label("plain", null)], builtInsLoaded: false });
    expect(isErr(needed) && needed.error).toBe("The game uses the Default Font, built-in Onest, but Engine Content could not be loaded. Reopen the project when Haptic can read its files, then export again.");
    const explicit = await exportWith({ actors: [label("pixel", ARK_10_MONO)], builtInsLoaded: false, defaultFontGuid: null });
    expect(isErr(explicit) && explicit.error).toMatch(/built-in Ark Pixel 10px Monospaced but Engine Content could not be loaded/);
    expect(isOk(await exportWith({ builtInsLoaded: false }))).toBe(true);
  });
});
