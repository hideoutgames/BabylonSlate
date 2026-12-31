import { describe, expect, it, vi } from "vitest";
import { PROJECT_FILE, createDefaultScene, ENGINE_VERSION, MAIN_SCENE_FILE, SCENE_SCHEMA_VERSION } from "@haptic/core";
import {
  createDefaultPluginSettings,
  createVfsBlobStore,
  encodeAssetDocument,
  encodePluginSettingsDocument,
  inspectHplugin,
  writeProjectPlugin,
  encodeProjectZip,
} from "@haptic/assets";
import {
  buildStarterContentFiles,
  STARTER_ACTOR_GUID,
  STARTER_CONTENT_PLUGIN_GUID,
} from "@haptic/assets/test-support/starter-content";
import { encodeHasset } from "@haptic/assets/hasset";
import { ENGINE_CONTENT_PLUGIN_GUID } from "@haptic/assets";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { unpackEnginePluginZip } from "@haptic/assets/test-support/engine-plugins";
import { createEmptyProjectFiles } from "@haptic/assets/test-support/project-files";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { ProjectService } from "./project-service";
import { inboundRefsFromOtherRoots, pluginRootId } from "../lib/plugin-ui";
import { trackExternalChanges } from "../testing/external-change-tracker";
import { createAudioReverbBakeController } from "../lib/audio-reverb-bake";
import { EnginePluginLibrary } from "../lib/engine-plugin-library";
import { bundledPluginsUnavailableMessage, ensureEnginePluginStorage } from "../lib/engine-plugins";

async function scaffolded() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Plugins.hproject");
  const service = new ProjectService(storage);
  await service.loadCurrentProject();
  return { storage, service };
}

async function writeClassAsset(
  storage: MemoryStorageAdapter,
  path: string,
  options: { guid: string; name: string; dependencies?: string[] },
) {
  const dir = path.slice(0, path.lastIndexOf("/"));
  await storage.mkdir(dir, true);
  await storage.writeBinary(
    path,
    await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [], requiredVariableNames: [],
        guid: options.guid,
        type: "Class",
        name: options.name,
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: options.dependencies ?? [],
        parentClass: "Actor",
        payload: {},
      },
      chunks: [
        {
          id: "payload",
          kind: "payload",
          mime: "application/octet-stream",
          data: new Uint8Array([1]),
        },
      ],
    }),
  );
}

describe("ProjectService plugin roots", () => {
  it("refreshes automatic compatibility only after an authored plugin-content change", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" });
    settings.engineVersion = "older";
    await writeProjectPlugin(storage, "pack", settings);
    const scene = createDefaultScene();
    const path = "plugins/pack/assets/Scene.scene.hasset";
    await storage.writeBinary(path, await encodeAssetDocument({ type: "Scene", name: "Scene", guid: "scene", version: SCENE_SCHEMA_VERSION, payload: scene as unknown as Record<string, unknown> }));
    await service.remountRegistry();
    await service.saveDocument("plugin-settings", "plugins/pack/pack.plugin.hasset", { ...settings, displayName: "Renamed" });
    expect(service.plugins[0]!.settings.engineVersion).toBe("older");
    await service.saveDocument("scene", path, scene);
    expect(service.plugins[0]!.settings.engineVersion).toBe("older");
    await service.saveDocument("scene", path, { ...scene, name: "Changed Scene" });
    expect(service.plugins[0]!.settings.engineVersion).toBe(ENGINE_VERSION);
    expect(service.plugins[0]!.settings.displayName).toBe("Renamed");
    // A stale open settings tab must not undo the newer authoring stamp.
    await service.saveDocument("plugin-settings", "plugins/pack/pack.plugin.hasset", { ...settings, description: "Edited Description" });
    expect(service.plugins[0]!.settings.engineVersion).toBe(ENGINE_VERSION);
  });

  it("rewrites and rescans the plugin's settings for its first changed asset only, until the stamp is out of date again", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" });
    settings.engineVersion = "older";
    await writeProjectPlugin(storage, "pack", settings);
    const scene = createDefaultScene();
    const paths = [1, 2, 3].map((index) => `plugins/pack/assets/Scene${index}.scene.hasset`);
    for (const [index, path] of paths.entries()) {
      await storage.writeBinary(path, await encodeAssetDocument({ type: "Scene", name: "Scene", guid: `scene-${index}`, version: SCENE_SCHEMA_VERSION, payload: scene as unknown as Record<string, unknown> }));
    }
    await service.remountRegistry();
    const writes = vi.spyOn(storage, "writeBinary");
    const rescans = vi.spyOn(service, "syncPlugins");
    for (const path of paths) await service.saveDocument("scene", path, { ...scene, name: "Changed Scene" });
    expect(service.plugins[0]!.settings.engineVersion).toBe(ENGINE_VERSION);
    expect(writes.mock.calls.filter(([path]) => path === "plugins/pack/pack.plugin.hasset")).toHaveLength(1);
    expect(rescans).toHaveBeenCalledTimes(1);
  });

  it("stamps plugin content saves without replacing a concurrent settings save", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" });
    settings.engineVersion = "older";
    await writeProjectPlugin(storage, "pack", settings);
    const scene = createDefaultScene();
    const path = "plugins/pack/assets/Scene.scene.hasset";
    const settingsPath = "plugins/pack/pack.plugin.hasset";
    await storage.writeBinary(path, await encodeAssetDocument({ type: "Scene", name: "Scene", guid: "scene", version: SCENE_SCHEMA_VERSION, payload: scene as unknown as Record<string, unknown> }));
    await service.remountRegistry();
    const write = storage.writeBinary.bind(storage);
    let resumeStamp!: () => void;
    const stampPaused = new Promise<void>((resolve) => { resumeStamp = resolve; });
    let stampWriting!: () => void;
    const stamping = new Promise<void>((resolve) => { stampWriting = resolve; });
    let paused = false;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (target, bytes) => {
      if (target === settingsPath && !paused) { paused = true; stampWriting(); await stampPaused; }
      return write(target, bytes);
    });
    const content = service.saveDocument("scene", path, { ...scene, name: "Changed Scene" });
    await stamping;
    // The content save has read the settings and is writing its stamp.
    const renamed = service.saveDocument("plugin-settings", settingsPath, { ...settings, displayName: "Renamed" });
    await Promise.race([renamed, new Promise((resolve) => setTimeout(resolve, 50))]);
    resumeStamp();
    await Promise.all([content, renamed]);
    expect(service.plugins[0]!.settings).toMatchObject({ displayName: "Renamed", engineVersion: ENGINE_VERSION });
  });

  it("records the current environment when the author saves a new plugin version", async () => {
    const { storage, service } = await scaffolded();
    const base = createDefaultPluginSettings({ pluginGuid: "base", displayName: "Base" });
    base.version = "2.7";
    const settings = createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" });
    settings.version = "0.1";
    settings.engineVersion = "older";
    settings.pluginDependencies = [{ guid: "base", version: "0.1" }];
    await writeProjectPlugin(storage, "base", base);
    await writeProjectPlugin(storage, "pack", settings);
    await service.remountRegistry();
    const opened = await service.loadDocument("plugin-settings", "plugins/pack/pack.plugin.hasset");
    expect(opened).toMatchObject({ version: "0.1", engineVersion: "older" });
    await service.saveDocument("plugin-settings", "plugins/pack/pack.plugin.hasset", { ...opened, displayName: "Renamed" });
    expect(service.plugins.find((entry) => entry.pluginGuid === "pack")!.settings).toMatchObject({ version: "0.1", engineVersion: "older", pluginDependencies: [{ guid: "base", version: "0.1" }] });
    const reopened = await service.loadDocument("plugin-settings", "plugins/pack/pack.plugin.hasset");
    await service.saveDocument("plugin-settings", "plugins/pack/pack.plugin.hasset", { ...reopened, version: "0.2" });
    expect(service.plugins.find((entry) => entry.pluginGuid === "pack")!.settings).toMatchObject({ version: "0.2", engineVersion: ENGINE_VERSION, pluginDependencies: [{ guid: "base", version: "2.7" }] });
  });

  it("records the installed version of a dependency removed and added again, as its warning says to", async () => {
    const { storage, service } = await scaffolded();
    const base = { ...createDefaultPluginSettings({ pluginGuid: "base", displayName: "Base" }), version: "2.7" };
    const pack = { ...createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" }), engineVersion: "older", pluginDependencies: [{ guid: "base", version: "0.1" }] };
    await writeProjectPlugin(storage, "base", base);
    await writeProjectPlugin(storage, "pack", pack);
    await service.remountRegistry();
    const path = "plugins/pack/pack.plugin.hasset";
    const opened = await service.loadDocument("plugin-settings", path);
    await service.saveDocument("plugin-settings", path, { ...opened, pluginDependencies: [{ guid: "base", version: "2.7" }] });
    expect(service.plugins.find((entry) => entry.pluginGuid === "pack")!.settings).toMatchObject({ engineVersion: "older", pluginDependencies: [{ guid: "base", version: "2.7" }] });
  });

  it("mounts and exports plugins with version warnings, including after a dependency version changes", async () => {
    const { storage, service } = await scaffolded();
    const base = createDefaultPluginSettings({ pluginGuid: "base", displayName: "Base" });
    base.enabledByDefault = true;
    base.version = "2.7";
    const pack = createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" });
    pack.engineVersion = "older";
    pack.pluginDependencies = [{ guid: "base", version: "0.1" }];
    await writeProjectPlugin(storage, "base", base);
    await writeProjectPlugin(storage, "pack", pack);
    await writeClassAsset(storage, "plugins/pack/assets/Hero.class.hasset", { guid: "hero", name: "Hero" });
    await service.remountRegistry();
    const overrides = { pack: { enabled: true } };
    await service.applyPluginOverrides(overrides);
    expect(service.registry?.getRoot("plugin:pack")).toBeTruthy();
    await service.remountRegistry();
    expect(service.registry?.getRoot("plugin:pack")).toBeTruthy();
    expect((await service.listExportAssets(new Set(["base", "pack"]))).some((asset) => asset.header.guid === "hero")).toBe(true);
    await service.saveDocument("plugin-settings", "plugins/base/base.plugin.hasset", { ...base, version: "2.8" });
    expect(service.registry?.getByGuid("hero")?.rootId).toBe("plugin:pack");
    expect((await service.listExportAssets(new Set(["base", "pack"]))).some((asset) => asset.header.guid === "hero")).toBe(true);
    expect(service.pluginGraphDiagnostics).toContainEqual(expect.objectContaining({ code: "plugin.unsatisfiable", severity: "warning", pluginGuid: "pack", foundVersion: "2.8" }));
  });

  it("indexes export-enabled dependencies without changing the editor's disabled roots", async () => {
    const { storage, service } = await scaffolded();
    const dependency = createDefaultPluginSettings({
      pluginGuid: "base",
      displayName: "Base",
    });
    const dependent = createDefaultPluginSettings({
      pluginGuid: "extra",
      displayName: "Extra",
    });
    dependent.pluginDependencies = [{ guid: "base", version: "1.0.0" }];
    await writeProjectPlugin(storage, "base", dependency);
    await writeProjectPlugin(storage, "extra", dependent);
    await writeClassAsset(
      storage,
      "plugins/extra/assets/Extra.class.hasset",
      { guid: "extra-class", name: "Extra" },
    );
    await service.remountRegistry();

    const assets = await service.listExportAssets(new Set(["base", "extra"]));

    expect(
      assets.find((asset) => asset.header.guid === "extra-class")?.rootId,
    ).toBe("plugin:extra");
    expect(assets.some((asset) => asset.rootId === "project")).toBe(true);
    expect(service.registry?.getRoot("plugin:base")).toBeUndefined();
    expect(service.registry?.getRoot("plugin:extra")).toBeUndefined();
    expect(service.registry?.getByGuid("extra-class")).toBeUndefined();
  });

  it.each(["project", "engine"] as const)("loads plugin-local blob chunks for export-enabled %s plugins that remain disabled in the editor", async (source) => {
    const { storage, service } = await scaffolded();
    const pluginStorage = source === "project" ? storage : new MemoryStorageAdapter("documents");
    if (source === "engine") await pluginStorage.openDocumentsProject("Engine Plugins");
    const folderPath = source === "project" ? "plugins/export-pack" : "export-pack";
    const settings = createDefaultPluginSettings({
      pluginGuid: "export-pack",
      displayName: "Export Pack",
    });
    await pluginStorage.mkdir(`${folderPath}/assets`, true);
    await pluginStorage.writeBinary(
      `${folderPath}/export-pack.plugin.hasset`,
      await encodePluginSettingsDocument(settings),
    );
    const blobs = createVfsBlobStore(pluginStorage, `${folderPath}/assets/.blobs`);
    const payload = new Uint8Array([3, 5, 8]);
    await pluginStorage.writeBinary(
      `${folderPath}/assets/Texture.texture.hasset`,
      await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "export-texture",
          type: "Texture",
          name: "Texture",
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: [],
          parentClass: null,
          payload: {},
        },
        chunks: [
          {
            id: "payload",
            kind: "payload",
            mime: "application/octet-stream",
            data: payload,
          },
        ],
        blobThreshold: 0,
        writeBlob: (hash, bytes) => blobs.writeBlob(hash, bytes),
      }),
    );
    if (source === "engine") service.setEnginePluginStorage(pluginStorage);
    await service.remountRegistry();

    const assets = await service.listExportAssets(new Set(["export-pack"]));
    const texture = assets.find(
      (asset) => asset.header.guid === "export-texture",
    )!;
    expect(await service.readAssetChunk(texture.path, "payload")).toEqual(
      payload,
    );
    expect(service.registry?.getRoot("plugin:export-pack")).toBeUndefined();
    expect(service.registry?.getByGuid("export-texture")).toBeUndefined();
  });

  it("keeps app-owned Engine Plugin, template and derived-data libraries out of the project list", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("__haptic_engine_plugins__");
    await storage.openDocumentsProject("__haptic_templates__");
    await storage.openDocumentsProject("__haptic_derived__");
    await storage.openDocumentsProject("My Project");
    expect((await new ProjectService(storage).listProjects()).map((folder) => folder.name))
      .toEqual(["My Project"]);
  });

  it("mounts enabled-by-default project plugins when opening", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    settings.enabledByDefault = true;
    await writeProjectPlugin(storage, "pack", settings);
    await writeClassAsset(storage, "plugins/pack/assets/PackActor.class.hasset", {
      guid: "pack-actor",
      name: "PackActor",
    });

    await service.remountRegistry();
    expect(service.registry?.getRoot("plugin:pack-guid")).toBeTruthy();
    expect(service.registry?.getByGuid("pack-actor")?.header.name).toBe(
      "PackActor",
    );
    expect(
      service.registry?.listDocumentPaths({ rootId: "project" }).graphs,
    ).not.toContain("plugins/pack/assets/PackActor.class.hasset");
  });

  it("keeps which project assets use a plugin's assets while plugins sync, and drops what a deleted plugin used", async () => {
    const { storage, service } = await scaffolded();
    await writeProjectPlugin(storage, "pack", createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" }));
    await writeClassAsset(storage, "plugins/pack/assets/Plug.class.hasset", { guid: "plug", name: "Plug", dependencies: ["base"] });
    await writeClassAsset(storage, "plugins/pack/assets/Gone.class.hasset", { guid: "gone", name: "Gone", dependencies: ["plug"] });
    await writeClassAsset(storage, "assets/Base.class.hasset", { guid: "base", name: "Base" });
    await writeClassAsset(storage, "assets/User.class.hasset", { guid: "user", name: "User", dependencies: ["plug", "base"] });
    await service.remountRegistry();
    await service.applyPluginOverrides({ pack: { enabled: true } });
    const registry = service.registry!;
    const usersOutside = () => inboundRefsFromOtherRoots(registry.list(), (guid) => registry.showReferences(guid), pluginRootId("pack")).map((ref) => ref.guid);

    await service.syncPlugins();
    expect(registry.showReferences("plug").inbound).toEqual(["gone", "user"]);
    expect(registry.showReferences("base").inbound).toEqual(["plug", "user"]);
    expect(usersOutside()).toEqual(["user"]);

    // A plugin asset deleted from disk stops counting as a user once the plugins sync.
    await storage.remove("plugins/pack/assets/Gone.class.hasset");
    await service.syncPlugins();
    expect(registry.showReferences("plug").inbound).toEqual(["user"]);

    // A disabled plugin uses nothing, and knows its users again once enabled.
    await service.applyPluginOverrides({ pack: { enabled: false } });
    expect(registry.showReferences("base").inbound).toEqual(["user"]);
    await service.applyPluginOverrides({ pack: { enabled: true } });
    expect(usersOutside()).toEqual(["user"]);

    await service.deleteProjectPlugin("pack");
    expect(registry.getByGuid("plug")?.placeholder).toBe(true);
    expect(registry.showReferences("base").inbound).toEqual(["user"]);
    // What is left is only what User's own file still names, and it goes with User.
    expect(registry.showReferences("plug").inbound).toEqual(["user"]);
    await registry.deleteAsset("user");
    expect(registry.showReferences("plug").inbound).toEqual([]);
    expect(registry.showReferences("base").inbound).toEqual([]);
  });

  it("leaves disabled plugins unmounted", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({
      pluginGuid: "off-guid",
      displayName: "Off",
    });
    settings.enabledByDefault = false;
    await writeProjectPlugin(storage, "off", settings);
    await writeClassAsset(storage, "plugins/off/assets/Hidden.class.hasset", {
      guid: "hidden-class",
      name: "Hidden",
    });

    await service.remountRegistry();
    expect(service.registry?.getRoot("plugin:off-guid")).toBeUndefined();
    expect(service.registry?.getByGuid("hidden-class")).toBeUndefined();
  });

  it("creates a project plugin folder from New Plugin", async () => {
    const { storage, service } = await scaffolded();
    const created = await service.createProjectPlugin("My Pack");
    expect(created.settings.displayName).toBe("My Pack");
    expect(await storage.exists("plugins/my-pack/my-pack.plugin.hasset")).toBe(
      true,
    );
    expect(await storage.exists("plugins/my-pack/assets")).toBe(true);
    expect(await storage.exists(PROJECT_FILE)).toBe(true);
  });

  it("refreshes plugin metadata and dependency diagnostics immediately after settings save", async () => {
    const { service } = await scaffolded();
    const created = await service.createProjectPlugin("My Pack");
    const changed = vi.fn();
    service.onRegistryChange(changed);
    await service.saveDocument("plugin-settings", created.settingsPath, {
      ...created.settings,
      displayName: "Renamed Pack",
      iconKey: "Box",
      experimental: true,
      enabledByDefault: true,
      pluginDependencies: [{ guid: "missing-plugin", version: "1.0.0" }],
    });
    expect(service.plugins.find((plugin) => plugin.pluginGuid === created.pluginGuid)?.settings)
      .toMatchObject({ displayName: "Renamed Pack", iconKey: "Box", experimental: true });
    expect(service.pluginGraphDiagnostics).toMatchObject([
      { code: "plugin.missing", pluginGuid: created.pluginGuid, dependencyGuid: "missing-plugin" },
    ]);
    expect(service.registry?.getRoot(`plugin:${created.pluginGuid}`)).toBeUndefined();
    expect(changed).toHaveBeenCalled();
  });

  it("blocks an enabled plugin until its disabled dependency is enabled", async () => {
    const { storage, service } = await scaffolded();
    const dependency = createDefaultPluginSettings({ pluginGuid: "dependency", displayName: "Dependency" });
    const dependent = createDefaultPluginSettings({ pluginGuid: "dependent", displayName: "Dependent" });
    dependent.enabledByDefault = true;
    dependent.pluginDependencies = [{ guid: "dependency", version: "1.0.0" }];
    await writeProjectPlugin(storage, "dependency", dependency);
    await writeProjectPlugin(storage, "dependent", dependent);
    await service.remountRegistry();
    expect(service.registry?.getRoot("plugin:dependent")).toBeUndefined();
    expect(service.pluginGraphDiagnostics).toMatchObject([
      { code: "plugin.dependency_blocked", pluginGuid: "dependent", dependencyGuid: "dependency" },
    ]);
    await service.applyPluginOverrides({ dependency: { enabled: true } });
    expect(service.registry?.getRoot("plugin:dependent")).toBeTruthy();
    expect(service.registry?.getRoot("plugin:dependency")).toBeTruthy();
    expect(service.pluginGraphDiagnostics).toEqual([]);
  });

  it("exports a project plugin as a self-contained .hplugin zip", async () => {
    const { service } = await scaffolded();
    const created = await service.createProjectPlugin("My Pack");
    const zip = await service.exportPlugin(created.pluginGuid);
    const inspected = await inspectHplugin(zip);
    expect(inspected.manifest.kind).toBe("plugin");
    expect(inspected.settings.displayName).toBe("My Pack");
    expect(inspected.settings.pluginGuid).toBe(created.pluginGuid);
  });

  it("imports a .hplugin into plugins/<safeName>/ and keeps guids", async () => {
    const source = await scaffolded();
    const created = await source.service.createProjectPlugin("Shared Pack");
    await writeClassAsset(
      source.storage,
      "plugins/shared-pack/assets/Hero.class.hasset",
      { guid: "hero-1", name: "Hero" },
    );
    const zip = await source.service.exportPlugin(created.pluginGuid);

    const dest = await scaffolded();
    const result = await dest.service.importPlugin(zip);
    expect(result.status).toBe("imported");
    if (result.status !== "imported") return;
    expect(result.descriptor.pluginGuid).toBe(created.pluginGuid);
    expect(
      await dest.storage.exists(
        "plugins/shared-pack/assets/Hero.class.hasset",
      ),
    ).toBe(true);
  });

  it.each(["the same", "another"])("imports %s version of an engine plugin beside the project folders that have its folder's name", async (version) => {
    const { storage, service } = await scaffolded();
    service.setEnginePluginStorage(await engineStarterStorage());
    await writeProjectPlugin(storage, "starter-content", createDefaultPluginSettings({ pluginGuid: "mine", displayName: "Mine" }));
    // Not a plugin the editor can read, and still the user's.
    await storage.mkdir("plugins/starter-content-1", true);
    await storage.writeText("plugins/starter-content-1/notes.txt", "keep");
    await service.remountRegistry();
    const settings = createDefaultPluginSettings({ pluginGuid: STARTER_CONTENT_PLUGIN_GUID, displayName: "Starter Content" });
    settings.enabledByDefault = true;
    if (version === "another") settings.version = "99.0.0";
    const files = (await buildStarterContentFiles()).filter((file) => file.path.startsWith("assets/"));
    files.push({ path: "starter-content.plugin.hasset", data: await encodePluginSettingsDocument(settings) });

    const result = await service.importPlugin(encodeProjectZip(files), "replace");

    expect(result).toMatchObject({ status: "imported", descriptor: { pluginGuid: STARTER_CONTENT_PLUGIN_GUID, source: "project", folderName: "starter-content-2" } });
    expect(service.plugins.map((plugin) => plugin.pluginGuid)).toEqual(expect.arrayContaining(["mine", STARTER_CONTENT_PLUGIN_GUID]));
    expect(await storage.readText("plugins/starter-content-1/notes.txt")).toBe("keep");
    // The copy keeps the engine plugin's asset ids, so references to them stay.
    expect(service.registry!.getByGuid(STARTER_ACTOR_GUID)?.path).toBe("plugins/starter-content-2/assets/StarterActor.class.hasset");

    // Importing it again finds the project copy: it asks, then replaces that folder, and adds no other.
    expect(await service.importPlugin(encodeProjectZip(files))).toMatchObject({ status: "conflict", plan: { folderName: "starter-content-2" } });
    expect(await service.importPlugin(encodeProjectZip(files), "replace")).toMatchObject({ status: "imported", descriptor: { folderName: "starter-content-2" } });
    expect((await storage.readdir("plugins")).map((entry) => entry.name).sort()).toEqual(["starter-content", "starter-content-1", "starter-content-2"]);
  });

  it("returns a Keep/Replace conflict for the same guid and version", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({
      pluginGuid: "dup-guid",
      displayName: "Dup",
    });
    await writeProjectPlugin(storage, "dup", settings);
    await service.remountRegistry();
    const zip = await service.exportPlugin("dup-guid");
    const conflict = await service.importPlugin(zip);
    expect(conflict.status).toBe("conflict");
    const kept = await service.importPlugin(zip, "keep");
    expect(kept.status).toBe("kept");
    const replaced = await service.importPlugin(zip, "replace");
    expect(replaced.status).toBe("imported");
  });

  it("writes nothing for a plugin holding Execute Script until it is confirmed, after Keep / Replace", async () => {
    const source = await scaffolded();
    const created = await source.service.createProjectPlugin("Scripted Pack");
    await source.storage.writeBinary("plugins/scripted-pack/assets/Hero.class.hasset", await encodeAssetDocument({
      type: "Class", name: "Hero", guid: "hero-js", version: 1,
      payload: { nodes: [{ id: "js", type: "debug.executeScript", position: { x: 0, y: 0 }, data: { body: "ctx.log(1)" } }], edges: [] },
    }, { parentClass: "Actor" }));
    const zip = await source.service.exportPlugin(created.pluginGuid);

    const dest = await scaffolded();
    const disclosed = await dest.service.importPlugin(zip);
    expect(disclosed).toMatchObject({ status: "executeScript", assets: [{ name: "Hero", type: "Class", nodes: [{ nodeId: "js" }] }] });
    expect(await dest.storage.exists("plugins/scripted-pack")).toBe(false);
    expect(dest.service.plugins.map((plugin) => plugin.settings.displayName)).not.toContain("Scripted Pack");

    const imported = await dest.service.importPlugin(zip, undefined, { allowExecuteScript: true });
    expect(imported.status).toBe("imported");
    expect(await dest.storage.exists("plugins/scripted-pack/assets/Hero.class.hasset")).toBe(true);

    // A same-version reinstall asks Keep / Replace first; Replace then discloses before replacing anything.
    expect((await dest.service.importPlugin(zip)).status).toBe("conflict");
    expect((await dest.service.importPlugin(zip, "keep")).status).toBe("kept");
    expect((await dest.service.importPlugin(zip, "replace")).status).toBe("executeScript");
    expect((await dest.service.importPlugin(zip, "replace", { allowExecuteScript: true })).status).toBe("imported");
  });

  it("mounts enabled engine plugins from a separate storage", async () => {
    const { service } = await scaffolded();
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await unpackEnginePluginZip(
      engine,
      encodeProjectZip(await buildStarterContentFiles()),
      "starter-content",
    );
    service.setEnginePluginStorage(engine);
    await service.applyPluginOverrides({
      [STARTER_CONTENT_PLUGIN_GUID]: { enabled: true },
    });
    expect(service.registry?.getRoot(`plugin:${STARTER_CONTENT_PLUGIN_GUID}`)).toBeTruthy();
    expect(service.registry?.getByGuid(STARTER_ACTOR_GUID)?.header.name).toBe(
      "StarterActor",
    );
    expect(service.plugins.find((plugin) => plugin.source === "engine")?.readOnly).toBe(
      true,
    );
  });

  it("does not placeholder a discovered plugin guid when an override exists", async () => {
    const { storage, service } = await scaffolded();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    settings.enabledByDefault = false;
    await writeProjectPlugin(storage, "pack", settings);
    await service.applyPluginOverrides({
      "pack-guid": { enabled: true },
      "deadbeef-0000-4000-8000-000000000099": { enabled: true },
    });
    expect(service.registry?.getByGuid("pack-guid")?.placeholder).toBeFalsy();
    expect(
      service.registry?.getByGuid("deadbeef-0000-4000-8000-000000000099")
        ?.placeholder,
    ).toBe(true);
    expect(
      service.registry?.getByGuid("deadbeef-0000-4000-8000-000000000099")
        ?.header.guid,
    ).toBe("deadbeef-0000-4000-8000-000000000099");
  });

  async function engineStarterStorage() {
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await unpackEnginePluginZip(
      engine,
      encodeProjectZip(await buildStarterContentFiles()),
      "starter-content",
    );
    return engine;
  }

  it("copies engine plugin defaults into a new empty project", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEnginePluginStorage(await engineStarterStorage());
    await service.createEmptyProject("Copy.hproject");
    expect(
      await storage.exists(
        "plugins/starter-content/assets/StarterActor.class.hasset",
      ),
    ).toBe(true);
    const row = service.plugins.find(
      (plugin) => plugin.pluginGuid === STARTER_CONTENT_PLUGIN_GUID,
    );
    expect(row?.source).toBe("project");
    expect(row?.readOnly).toBe(false);
    expect(
      service.plugins.filter(
        (plugin) => plugin.pluginGuid === STARTER_CONTENT_PLUGIN_GUID,
      ),
    ).toHaveLength(1);

    await service.applyPluginOverrides({
      [STARTER_CONTENT_PLUGIN_GUID]: { enabled: true },
    });
    const root = service.registry?.getRoot(
      `plugin:${STARTER_CONTENT_PLUGIN_GUID}`,
    );
    expect(root?.readOnly).toBeFalsy();
    expect(root?.pathPrefix).toBe("plugins/starter-content/assets");
    const created = await service.registry?.createAsset(
      `plugin:${STARTER_CONTENT_PLUGIN_GUID}`,
      "Extra.class.hasset",
      {
        guid: "bbbb0000-0000-4000-8000-000000000001",
        type: "Class",
        name: "Extra",
        version: 1,
        dependencies: [],
        parentClass: "Actor",
        payload: {},
        chunks: [],
      },
    );
    expect(created?.path).toBe(
      "plugins/starter-content/assets/Extra.class.hasset",
    );
  });

  it("refuses navmesh writes on an unmasked engine plugin scene", async () => {
    const { service } = await scaffolded();
    service.setEnginePluginStorage(await engineStarterStorage());
    await service.loadCurrentProject();
    await expect(
      service.writeSceneNavmeshChunk(
        "starter-content/assets/Main.scene.hasset",
        new Uint8Array([1, 2, 3]),
        {},
      ),
    ).rejects.toThrow(/read-only/i);
  });

  it("saves the other documents when a baked reverb of a read-only plugin Scene is refused, and fails when a file cannot be written", async () => {
    const { storage, service } = await scaffolded();
    service.setEnginePluginStorage(await engineStarterStorage());
    await service.loadCurrentProject();
    const pluginScene = "starter-content/assets/Main.scene.hasset";
    const reverb = createAudioReverbBakeController({ bake: async () => new Uint8Array([1, 2, 3]), write: async () => {} });
    /** What Save All does: the reverb of every library Scene, then the unsaved documents. */
    const saveAll = (name: string) => service.withBaselineSave(async (writer) => {
      const scenes = [pluginScene, MAIN_SCENE_FILE].map((path) => ({ path, scene: { ...createDefaultScene(), name } }));
      const unsaved = await reverb.flushAll(scenes, ({ path, bytes, payload }) => writer.writeSceneAudioReverbChunk(path, bytes, payload));
      await writer.saveDocument("scene", MAIN_SCENE_FILE, scenes[1]!.scene);
      return [...unsaved.keys()];
    });

    // The reverb flush reports the refused Scene; the save itself went through.
    expect(await saveAll("Saved")).toEqual([pluginScene]);
    expect(await service.loadDocument("scene", MAIN_SCENE_FILE)).toMatchObject({ name: "Saved" });

    // Control: a reverb write that started and failed still fails the save, though its caller took the error.
    const write = vi.spyOn(storage, "writeBinary").mockRejectedValueOnce(new Error("No space"));
    const saved = await service.loadDocument("scene", MAIN_SCENE_FILE) as Record<string, unknown>;
    await expect(service.withBaselineSave((writer) =>
      writer.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([9]), saved).catch(() => undefined))).rejects.toThrow("No space");
    write.mockRestore();
  });

  it("does not copy engine defaults onto an existing project open", async () => {
    const { storage, service } = await scaffolded();
    service.setEnginePluginStorage(await engineStarterStorage());
    await service.loadCurrentProject();
    expect(
      await storage.exists(
        "plugins/starter-content/assets/StarterActor.class.hasset",
      ),
    ).toBe(false);
    expect(
      service.plugins.find(
        (plugin) => plugin.pluginGuid === STARTER_CONTENT_PLUGIN_GUID,
      )?.source,
    ).toBe("engine");
  });

  it("creates a project while the bundled plugins cannot be read and says why in the Output Log", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const unavailable = await ensureEnginePluginStorage({ fetch: async () => new Response("missing", { status: 404 }), baseUrl: "/" });
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      service.setEnginePluginStorage(unavailable);
      await service.createEmptyProject("Offline.hproject");
      expect(await storage.exists("plugins/starter-content")).toBe(false);
      expect(service.sessionDiagnostics).toContain(bundledPluginsUnavailableMessage("index 404"));
    } finally {
      // Leaves the module-wide catalog state loaded for the tests after this one.
      await ensureEnginePluginStorage({ fetch: async () => new Response(JSON.stringify({ version: 1, files: [], plugins: [] })), baseUrl: "/" });
      consoleError.mockRestore();
    }
  });

  it("does not overwrite a template plugin that already has the engine guid", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEnginePluginStorage(await engineStarterStorage());
    const settings = createDefaultPluginSettings({
      pluginGuid: STARTER_CONTENT_PLUGIN_GUID,
      displayName: "Mine",
    });
    const templateFiles = [
      ...createEmptyProjectFiles({ guid: "tpl", name: "HasPlugin" }),
      {
        path: "plugins/mine/mine.plugin.hasset",
        data: await encodePluginSettingsDocument(settings),
      },
    ];
    await service.createFromTemplate({
      templateFiles,
      name: "FromTemplate",
    });
    const row = service.plugins.find(
      (plugin) => plugin.pluginGuid === STARTER_CONTENT_PLUGIN_GUID,
    );
    expect(row?.folderName).toBe("mine");
    expect(row?.settings.displayName).toBe("Mine");
    expect(row?.source).toBe("project");
    expect(
      await storage.exists(
        "plugins/starter-content/assets/StarterActor.class.hasset",
      ),
    ).toBe(false);
  });

  it.each(["empty", "template"] as const)(
    "clones user Engine Plugins and their global default into a new %s project independently",
    async (kind) => {
      const bundled = new MemoryStorageAdapter("opfs");
      await bundled.openDocumentsProject("bundled");
      const saved = new MemoryStorageAdapter("opfs");
      await saved.openDocumentsProject("library");
      const library = new EnginePluginLibrary(bundled, saved);
      const source = await scaffolded();
      const created = await source.service.createProjectPlugin("Global Pack");
      await library.import(await source.service.exportPlugin(created.pluginGuid));
      await library.setEnabledByDefault(created.pluginGuid, true);
      const destination = new MemoryStorageAdapter("documents");
      const service = new ProjectService(destination);
      service.setEnginePluginStorage(await library.createStorageSnapshot());
      if (kind === "empty") {
        await service.createEmptyProject("FromLibrary");
      } else {
        await service.createFromTemplate({
          name: "FromLibrary",
          templateFiles: createEmptyProjectFiles({ guid: "template", name: "Template" }),
        });
      }
      expect(service.plugins.find((plugin) => plugin.pluginGuid === created.pluginGuid))
        .toMatchObject({ source: "project", settings: { enabledByDefault: true } });
      expect(service.registry?.getRoot(`plugin:${created.pluginGuid}`)).toBeTruthy();
      await library.setEnabledByDefault(created.pluginGuid, false);
      await library.remove(created.pluginGuid);
      service.setEnginePluginStorage(bundled);
      await service.loadCurrentProject();
      expect(service.plugins.find((plugin) => plugin.pluginGuid === created.pluginGuid))
        .toMatchObject({ source: "project", settings: { enabledByDefault: true } });
      expect(await destination.exists("plugins/global-pack/global-pack.plugin.hasset")).toBe(true);
    },
  );
});

describe("ProjectService built-in Engine Content", () => {
  const FONT_NAMES = ["Ark Pixel 10px Monospaced", "Ark Pixel 10px Proportional", "Ark Pixel 12px Monospaced", "Ark Pixel 12px Proportional", "Onest"];
  const fontNames = (service: ProjectService) =>
    (service.registry?.list({ type: "Font" }) ?? []).map((asset) => asset.header.name).sort();
  const builtInRoot = `plugin:${ENGINE_CONTENT_PLUGIN_GUID}`;

  it.each(["empty", "template", "library"] as const)(
    "lists the built-in Fonts from the bundled read-only root in a new %s project without copying them",
    async (kind) => {
      const engine = await engineContentStorage();
      const destination = new MemoryStorageAdapter("documents");
      const service = new ProjectService(destination);
      if (kind === "library") {
        const saved = new MemoryStorageAdapter("opfs");
        await saved.openDocumentsProject("library");
        service.setEnginePluginStorage(await new EnginePluginLibrary(engine, saved).createStorageSnapshot({ forNewProject: true }));
      } else {
        service.setEnginePluginStorage(engine);
      }
      if (kind === "template") {
        await service.createFromTemplate({ name: "FromTemplate", templateFiles: createEmptyProjectFiles({ guid: "template", name: "Template" }) });
      } else {
        await service.createEmptyProject("Fonts");
      }
      expect(fontNames(service)).toEqual(FONT_NAMES);
      expect(service.registry?.getRoot(builtInRoot)?.readOnly).toBe(true);
      expect(await destination.exists("plugins/engine-content")).toBe(false);
    },
  );

  it("keeps the built-in Fonts in an existing project and through a project override that tries to disable them", async () => {
    const { service } = await scaffolded();
    service.setEnginePluginStorage(await engineContentStorage());
    await service.loadCurrentProject();
    expect(fontNames(service)).toEqual(FONT_NAMES);
    await service.applyPluginOverrides({ [ENGINE_CONTENT_PLUGIN_GUID]: { enabled: false } });
    expect(service.registry?.getRoot(builtInRoot)).toBeTruthy();
    expect(fontNames(service)).toEqual(FONT_NAMES);
    await expect(service.exportPlugin(ENGINE_CONTENT_PLUGIN_GUID)).rejects.toThrow(/built into Haptic/);
  });

  it("warns once in the Output Log when the bundled catalog has no Engine Content, and not when it has", async () => {
    const empty = new MemoryStorageAdapter("opfs");
    await empty.openDocumentsProject("engine-plugins");
    const { service } = await scaffolded();
    service.setEnginePluginStorage(empty);
    await service.loadCurrentProject();
    await service.loadCurrentProject();
    expect(service.sessionDiagnostics.filter((line) => line.startsWith("Engine Content could not be loaded"))).toHaveLength(1);

    const healthy = await scaffolded();
    healthy.service.setEnginePluginStorage(await engineContentStorage());
    await healthy.service.loadCurrentProject();
    expect(healthy.service.sessionDiagnostics.filter((line) => line.startsWith("Engine Content"))).toEqual([]);
  });
});

describe("ProjectService plugin operations and the external change snapshot", () => {
  const PACK = "pack-guid";
  const OTHER = "other-guid";
  const packPaths = Array.from({ length: 8 }, (_, index) => `plugins/pack/assets/Pack${index}.class.hasset`);
  const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 5));

  /** A project plugin with eight assets, disabled by default, and a second enabled one with one asset. */
  async function withPlugins() {
    const { storage, service } = await scaffolded();
    await writeProjectPlugin(storage, "pack", createDefaultPluginSettings({ pluginGuid: PACK, displayName: "Pack" }));
    for (const [index, path] of packPaths.entries()) await writeClassAsset(storage, path, { guid: `pack-${index}`, name: `Pack${index}` });
    const other = createDefaultPluginSettings({ pluginGuid: OTHER, displayName: "Other" });
    other.enabledByDefault = true;
    await writeProjectPlugin(storage, "other", other);
    await writeClassAsset(storage, "plugins/other/assets/Other.class.hasset", { guid: "other-0", name: "Other" });
    await service.remountRegistry();
    return { storage, service };
  }

  it("reports no external change after enabling and disabling a plugin as the settings do, or importing and deleting one", async () => {
    const { service } = await withPlugins();
    const zip = await service.exportPlugin(PACK);
    const rescan = trackExternalChanges(service);

    // Project Settings > Plugins, and Engine Settings > Engine Plugins' Project Only for a plugin the project has.
    await service.applyPluginOverrides({ [PACK]: { enabled: true } });
    expect(service.registry!.list({ rootId: `plugin:${PACK}` })).toHaveLength(8);
    expect(await rescan()).toBe("none");
    await service.applyPluginOverrides({ [PACK]: { enabled: false } });
    expect(await rescan()).toBe("none");

    await service.deleteProjectPlugin(PACK);
    expect(await rescan()).toBe("none");
    // Engine Plugins' Project Only for a plugin the project does not have yet: copy it in, then enable it.
    const imported = await service.importPlugin(zip);
    expect(imported.status).toBe("imported");
    await service.applyPluginOverrides({ [PACK]: { enabled: true } });
    expect(await rescan()).toBe("none");
    expect((await service.importPlugin(zip, "replace")).status).toBe("imported");
    expect(await rescan()).toBe("none");
    await service.deleteProjectPlugin(PACK);
    expect(await rescan()).toBe("none");
  });

  it("still reports files changed outside the editor in another plugin folder that an operation rescans", async () => {
    const { storage, service } = await withPlugins();
    const rescan = trackExternalChanges(service);
    await nextMillisecond();
    for (let index = 0; index < 8; index += 1) {
      await writeClassAsset(storage, `plugins/other/assets/Added${index}.class.hasset`, { guid: `added-${index}`, name: `Added${index}` });
    }

    await service.applyPluginOverrides({ [PACK]: { enabled: true } });
    expect(service.registry!.getByGuid("added-0")?.rootId).toBe(`plugin:${OTHER}`);
    expect(await rescan()).toBe("reload-project");
  });
});
