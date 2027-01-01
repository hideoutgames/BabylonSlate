import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { encodeAssetDocument } from "./asset-document";
import { encodeHasset } from "./hasset";
import { projectContentRoot } from "./content-root";
import {
  createDefaultPluginSettings,
  encodePluginSettingsDocument,
} from "./plugin-settings";
import {
  discoverEnginePlugins,
  discoverProjectPlugins,
  indexUnresolvedPlaceholders,
  mountEnabledPlugins,
  resolveDescriptorEnabled,
  resolvePluginEnabled,
  resolvePluginGraph,
  shadowEnginePlugins,
  writeProjectPlugin,
} from "./plugin-host";
import { AssetRegistry } from "./registry";
import { ENGINE_CONTENT_PLUGIN_GUID } from "./engine-content";

async function projectStorage(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("plugins.hproject");
  return storage;
}

async function writePluginFolder(
  storage: MemoryStorageAdapter,
  folder: string,
  settings: ReturnType<typeof createDefaultPluginSettings>,
  assets: Array<{
    relativePath: string;
    guid: string;
    type: string;
    name: string;
    dependencies?: string[];
  }> = [],
): Promise<void> {
  await writeProjectPlugin(storage, folder, settings);
  for (const asset of assets) {
    const path = `plugins/${folder}/assets/${asset.relativePath}`;
    const dir = path.slice(0, path.lastIndexOf("/"));
    await storage.mkdir(dir, true);
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [], requiredVariableNames: [],
        guid: asset.guid,
        type: asset.type,
        name: asset.name,
        engineVersion: "0.0.1",
        version: 1,
        mode: "thin",
        dependencies: asset.dependencies ?? [],
        parentClass: asset.type === "Class" ? "Actor" : null,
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
    });
    await storage.writeBinary(path, bytes);
  }
}

describe("resolvePluginEnabled", () => {
  it("lets later layers win", () => {
    expect(resolvePluginEnabled(true)).toBe(true);
    expect(resolvePluginEnabled(true, false)).toBe(false);
    expect(resolvePluginEnabled(false, true)).toBe(true);
    expect(resolvePluginEnabled(true, true, false)).toBe(false);
    expect(resolvePluginEnabled(false, false, true)).toBe(true);
    expect(resolvePluginEnabled(true, undefined, false)).toBe(false);
  });
});

describe("resolveDescriptorEnabled", () => {
  const plugin = (source: "engine" | "project", pluginGuid: string, enabledByDefault: boolean) => ({ source, pluginGuid, settings: { enabledByDefault } });

  it("keeps the bundled built-in Engine Content on whatever the project or export preset says", () => {
    const builtIn = plugin("engine", ENGINE_CONTENT_PLUGIN_GUID, false);
    expect(resolveDescriptorEnabled(builtIn)).toBe(true);
    expect(resolveDescriptorEnabled(builtIn, false)).toBe(true);
    expect(resolveDescriptorEnabled(builtIn, false, false)).toBe(true);
  });

  it("lets any other plugin, and a project copy claiming the built-in guid, follow its layers", () => {
    expect(resolveDescriptorEnabled(plugin("engine", "starter", true), false)).toBe(false);
    expect(resolveDescriptorEnabled(plugin("engine", "starter", false), undefined, true)).toBe(true);
    expect(resolveDescriptorEnabled(plugin("project", ENGINE_CONTENT_PLUGIN_GUID, true), false)).toBe(false);
  });
});

describe("discoverProjectPlugins", () => {
  it("reads settings without loading unrelated chunks in the settings asset", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({ pluginGuid: "plug-1", displayName: "Pack" });
    await storage.mkdir("plugins/Pack", true);
    await storage.writeBinary("plugins/Pack/Pack.plugin.hasset", await encodeAssetDocument({
      guid: "plug-1", type: "PluginSettings", name: "Pack", version: 1,
      payload: settings as unknown as Record<string, unknown>,
    }, {
      extraChunks: [{ id: "unused-source", kind: "source", mime: "application/octet-stream", data: new Uint8Array(1024 * 1024) }],
    }));
    const before = storage.getReadMetrics().actualBytesRead;
    const fullReads = vi.spyOn(storage, "readBinary");
    expect((await discoverProjectPlugins(storage))[0]?.settings.displayName).toBe("Pack");
    expect(fullReads).not.toHaveBeenCalled();
    expect(storage.getReadMetrics().actualBytesRead - before).toBeLessThan(8192);
  });

  it("finds PluginSettings at the plugin folder root", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "plug-1",
      displayName: "Pack",
    });
    settings.version = "1.2.0";
    await writePluginFolder(storage, "Pack", settings);

    const discovered = await discoverProjectPlugins(storage);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]!.pluginGuid).toBe("plug-1");
    expect(discovered[0]!.folderName).toBe("Pack");
    expect(discovered[0]!.folderPath).toBe("plugins/Pack");
    expect(discovered[0]!.settingsPath).toBe(
      "plugins/Pack/Pack.plugin.hasset",
    );
    expect(discovered[0]!.contentPath).toBe("plugins/Pack/assets");
    expect(discovered[0]!.source).toBe("project");
    expect(discovered[0]!.readOnly).toBe(false);
    expect(discovered[0]!.settings.version).toBe("1.2.0");
  });

  it("skips folders without PluginSettings", async () => {
    const storage = await projectStorage();
    await storage.mkdir("plugins/empty", true);
    expect(await discoverProjectPlugins(storage)).toEqual([]);
  });
});

describe("discoverEnginePlugins", () => {
  it("marks engine plugins read-only", async () => {
    const storage = new MemoryStorageAdapter("opfs");
    await storage.openDocumentsProject("engine-plugins");
    const settings = createDefaultPluginSettings({
      pluginGuid: "engine-1",
      displayName: "Starter Content",
    });
    const bytes = await encodePluginSettingsDocument(settings);
    await storage.mkdir("starter-content", true);
    await storage.writeBinary(
      "starter-content/StarterContent.plugin.hasset",
      bytes,
    );
    await storage.mkdir("starter-content/assets", true);

    const discovered = await discoverEnginePlugins(storage);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]!.source).toBe("engine");
    expect(discovered[0]!.readOnly).toBe(true);
    expect(discovered[0]!.folderPath).toBe("starter-content");
  });
});

describe("shadowEnginePlugins", () => {
  it("hides an engine plugin when a project plugin has the same guid", () => {
    const settings = createDefaultPluginSettings({
      pluginGuid: "shared",
      displayName: "Starter Content",
    });
    const engine = {
      pluginGuid: "shared",
      folderName: "starter-content",
      folderPath: "starter-content",
      settingsPath: "starter-content/starter-content.plugin.hasset",
      contentPath: "starter-content/assets",
      source: "engine" as const,
      readOnly: true,
      settings,
    };
    const project = {
      ...engine,
      folderName: "starter-content",
      folderPath: "plugins/starter-content",
      settingsPath: "plugins/starter-content/starter-content.plugin.hasset",
      contentPath: "plugins/starter-content/assets",
      source: "project" as const,
      readOnly: false,
    };
    const otherEngine = {
      ...engine,
      pluginGuid: "other-engine",
      folderName: "other",
      folderPath: "other",
      settingsPath: "other/other.plugin.hasset",
      contentPath: "other/assets",
      settings: createDefaultPluginSettings({
        pluginGuid: "other-engine",
        displayName: "Other",
      }),
    };
    const visible = shadowEnginePlugins([project], [engine, otherEngine]);
    expect(visible.map((plugin) => plugin.pluginGuid)).toEqual([
      "other-engine",
      "shared",
    ]);
    expect(
      visible.find((plugin) => plugin.pluginGuid === "shared")?.source,
    ).toBe("project");
  });
});

describe("shadowEnginePlugins with built-in Engine Content", () => {
  it("keeps the bundled built-in and leaves out a project folder claiming its guid", () => {
    const settings = createDefaultPluginSettings({ pluginGuid: ENGINE_CONTENT_PLUGIN_GUID, displayName: "Engine Content" });
    const engine = {
      pluginGuid: ENGINE_CONTENT_PLUGIN_GUID, folderName: "engine-content", folderPath: "engine-content",
      settingsPath: "engine-content/engine-content.plugin.hasset", contentPath: "engine-content/assets",
      source: "engine" as const, readOnly: true, settings,
    };
    const project = {
      ...engine, folderPath: "plugins/engine-content", settingsPath: "plugins/engine-content/engine-content.plugin.hasset",
      contentPath: "plugins/engine-content/assets", source: "project" as const, readOnly: false,
    };
    const visible = shadowEnginePlugins([project], [engine]);
    expect(visible.map((plugin) => [plugin.pluginGuid, plugin.source])).toEqual([[ENGINE_CONTENT_PLUGIN_GUID, "engine"]]);
  });
});

describe("resolvePluginGraph", () => {
  it("warns about changed versions without blocking load order, but still rejects missing dependencies and cycles", () => {
    const base = { pluginGuid: "base", settings: createDefaultPluginSettings({ pluginGuid: "base", displayName: "Base" }) };
    const pack = { pluginGuid: "pack", settings: createDefaultPluginSettings({ pluginGuid: "pack", displayName: "Pack" }) };
    pack.settings.engineVersion = "older";
    pack.settings.version = "0.1";
    pack.settings.pluginDependencies = [{ guid: "base", version: "2.7" }];
    base.settings.version = "2.8";
    const plugins = [pack, base];
    expect(resolvePluginGraph(plugins).order.map((entry) => entry.pluginGuid)).toEqual(["base", "pack"]);
    expect(resolvePluginGraph(plugins).diagnostics).toEqual([
      expect.objectContaining({ code: "plugin.engine_unsatisfiable", severity: "warning", recordedVersion: "older" }),
      expect.objectContaining({ code: "plugin.unsatisfiable", severity: "warning", recordedVersion: "2.7", foundVersion: "2.8" }),
    ]);
    expect(resolvePluginGraph(plugins, "new-engine").order.map((entry) => entry.pluginGuid)).toEqual(["base", "pack"]);
    expect(resolvePluginGraph([pack]).diagnostics)
      .toContainEqual(expect.objectContaining({ code: "plugin.missing", severity: "error", message: expect.stringMatching(/^"Pack" needs a plugin that is not installed/) }));
    // Installed but off is not missing.
    expect(resolvePluginGraph([pack], undefined, undefined, plugins)).toMatchObject({ order: [], diagnostics: [
      { code: "plugin.engine_unsatisfiable" },
      { code: "plugin.dependency_blocked", severity: "error", dependencyGuid: "base", message: '"Pack" needs "Base", which is off, so it stays off too. Turn on "Base", or remove the dependency from "Pack".' },
    ] });
    base.settings.pluginDependencies = [{ guid: "pack", version: "0.1" }];
    expect(resolvePluginGraph(plugins).diagnostics)
      .toContainEqual(expect.objectContaining({ code: "plugin.cycle", severity: "error" }));
  });

  it("topologically orders plugins by dependency", () => {
    const base = createDefaultPluginSettings({
      pluginGuid: "base",
      displayName: "Base",
    });
    const extra = createDefaultPluginSettings({
      pluginGuid: "extra",
      displayName: "Extra",
    });
    extra.pluginDependencies = [{ guid: "base", version: "1.2.0" }];
    base.version = "1.2.0";
    extra.version = "1.0.0";
    const { order, diagnostics } = resolvePluginGraph(
      [
        { pluginGuid: extra.pluginGuid, settings: extra },
        { pluginGuid: base.pluginGuid, settings: base },
      ],
      "0.0.1",
    );
    expect(diagnostics).toEqual([]);
    expect(order.map((entry) => entry.pluginGuid)).toEqual(["base", "extra"]);
  });

  it("reports a dependency cycle", () => {
    const a = createDefaultPluginSettings({
      pluginGuid: "a",
      displayName: "A",
    });
    const b = createDefaultPluginSettings({
      pluginGuid: "b",
      displayName: "B",
    });
    a.pluginDependencies = [{ guid: "b", version: "1.0.0" }];
    b.pluginDependencies = [{ guid: "a", version: "1.0.0" }];
    const { order, diagnostics } = resolvePluginGraph(
      [
        { pluginGuid: a.pluginGuid, settings: a },
        { pluginGuid: b.pluginGuid, settings: b },
      ],
      "0.0.1",
    );
    expect(order).toEqual([]);
    expect(diagnostics.some((row) => row.code === "plugin.cycle")).toBe(true);
  });

  it("still orders plugins that are not in a dependency cycle", () => {
    const a = createDefaultPluginSettings({
      pluginGuid: "a",
      displayName: "A",
    });
    const b = createDefaultPluginSettings({
      pluginGuid: "b",
      displayName: "B",
    });
    const solo = createDefaultPluginSettings({
      pluginGuid: "solo",
      displayName: "Solo",
    });
    a.pluginDependencies = [{ guid: "b", version: "1.0.0" }];
    b.pluginDependencies = [{ guid: "a", version: "1.0.0" }];
    const { order, diagnostics } = resolvePluginGraph(
      [
        { pluginGuid: a.pluginGuid, settings: a },
        { pluginGuid: b.pluginGuid, settings: b },
        { pluginGuid: solo.pluginGuid, settings: solo },
      ],
      "0.0.1",
    );
    expect(order.map((entry) => entry.pluginGuid)).toEqual(["solo"]);
    expect(diagnostics.some((row) => row.code === "plugin.cycle")).toBe(true);
  });

  it("reports changed plugin and engine versions and missing dependencies", () => {
    const extra = createDefaultPluginSettings({
      pluginGuid: "extra",
      displayName: "Extra",
    });
    extra.engineVersion = "2.0.0";
    extra.pluginDependencies = [
      { guid: "base", version: "2.0.0" },
      { guid: "ghost", version: "1.0.0" },
    ];
    const base = createDefaultPluginSettings({
      pluginGuid: "base",
      displayName: "Base",
    });
    base.version = "1.0.0";
    const { diagnostics } = resolvePluginGraph(
      [
        { pluginGuid: extra.pluginGuid, settings: extra },
        { pluginGuid: base.pluginGuid, settings: base },
      ],
      "0.0.1",
    );
    const codes = diagnostics.map((row) => row.code).sort();
    expect(codes).toContain("plugin.engine_unsatisfiable");
    expect(codes).toContain("plugin.unsatisfiable");
    expect(codes).toContain("plugin.missing");
  });

  it("blocks transitive dependents of an unavailable prerequisite while keeping independent plugins", () => {
    const plugins = ["outer", "middle", "base", "solo"].map((pluginGuid) => ({
      pluginGuid,
      settings: createDefaultPluginSettings({
        pluginGuid,
        displayName: pluginGuid,
      }),
    }));
    plugins[0]!.settings.pluginDependencies = [
      { guid: "middle", version: "1.0.0" },
    ];
    plugins[1]!.settings.pluginDependencies = [
      { guid: "base", version: "1.0.0" },
    ];
    plugins[2]!.settings.engineVersion = "2.0.0";
    plugins[2]!.settings.pluginDependencies = [{ guid: "missing", version: "1.0.0" }];

    const { order, diagnostics } = resolvePluginGraph(plugins, "0.0.1");

    expect(order.map((plugin) => plugin.pluginGuid)).toEqual(["solo"]);
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "plugin.engine_unsatisfiable",
          severity: "warning",
          pluginGuid: "base",
        }),
        expect.objectContaining({
          code: "plugin.missing",
          severity: "error",
          pluginGuid: "base",
        }),
        expect.objectContaining({
          code: "plugin.dependency_blocked",
          pluginGuid: "middle",
          dependencyGuid: "base",
        }),
        expect.objectContaining({
          code: "plugin.dependency_blocked",
          pluginGuid: "outer",
          dependencyGuid: "middle",
        }),
      ]),
    );
  });
});

describe("mountEnabledPlugins", () => {
  it("removes stale mounted roots when a plugin is no longer discovered", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "removed",
      displayName: "Removed",
    });
    await writePluginFolder(storage, "Removed", settings, [
      {
        relativePath: "Removed.class.hasset",
        guid: "removed-class",
        type: "Class",
        name: "Removed",
      },
    ]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await mountEnabledPlugins(registry, await discoverProjectPlugins(storage), {
      enabledGuids: new Set(["removed"]),
    });
    expect(registry.getByGuid("removed-class")).toBeTruthy();
    await storage.remove("plugins/Removed");

    await mountEnabledPlugins(registry, await discoverProjectPlugins(storage), {
      enabledGuids: new Set(["removed"]),
    });

    expect(registry.getRoot("plugin:removed")).toBeUndefined();
    expect(registry.getByGuid("removed-class")).toBeUndefined();
    expect(registry.getRoot("project")).toBeTruthy();
  });

  it("forgets a plugin folder deleted from storage when plugins are mounted again", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({ pluginGuid: "tools", displayName: "Tools" });
    await writePluginFolder(storage, "Tools", settings, [
      { relativePath: "Old/Hammer.class.hasset", guid: "hammer", type: "Class", name: "Hammer" },
    ]);
    const registry = new AssetRegistry(storage);
    const options = { enabledGuids: new Set(["tools"]) };
    await mountEnabledPlugins(registry, await discoverProjectPlugins(storage), options);
    expect(registry.folderTree("plugin:tools").children.map((folder) => folder.name)).toEqual(["Old"]);
    await storage.remove("plugins/Tools/assets/Old");

    await mountEnabledPlugins(registry, await discoverProjectPlugins(storage), options);

    expect(registry.folderTree("plugin:tools").children).toEqual([]);
    await registry.createFolder("plugin:tools", "Old");
    expect(await storage.exists("plugins/Tools/assets/Old")).toBe(true);
  });

  it("unmounts dependent content when its prerequisite is disabled and restores it when re-enabled", async () => {
    const storage = await projectStorage();
    const base = createDefaultPluginSettings({
      pluginGuid: "base",
      displayName: "Base",
    });
    const extra = createDefaultPluginSettings({
      pluginGuid: "extra",
      displayName: "Extra",
    });
    extra.pluginDependencies = [{ guid: "base", version: "1.0.0" }];
    await writePluginFolder(storage, "Base", base);
    await writePluginFolder(storage, "Extra", extra, [
      {
        relativePath: "Extra.class.hasset",
        guid: "extra-class",
        type: "Class",
        name: "Extra",
      },
    ]);
    const registry = new AssetRegistry(storage);
    const plugins = await discoverProjectPlugins(storage);

    await mountEnabledPlugins(registry, plugins, {
      enabledGuids: new Set(["base", "extra"]),
    });
    expect(registry.getByGuid("extra-class")?.rootId).toBe("plugin:extra");
    await mountEnabledPlugins(registry, plugins, {
      enabledGuids: new Set(["extra"]),
    });
    expect(registry.getByGuid("extra-class")).toBeUndefined();
    await mountEnabledPlugins(registry, plugins, {
      enabledGuids: new Set(["base", "extra"]),
    });
    expect(registry.getByGuid("extra-class")?.rootId).toBe("plugin:extra");
  });

  it("mounts enabled plugin assets and leaves disabled plugins unmounted", async () => {
    const storage = await projectStorage();
    const on = createDefaultPluginSettings({
      pluginGuid: "on",
      displayName: "On",
    });
    const off = createDefaultPluginSettings({
      pluginGuid: "off",
      displayName: "Off",
    });
    await writePluginFolder(storage, "On", on, [
      {
        relativePath: "Hero.class.hasset",
        guid: "hero-1",
        type: "Class",
        name: "Hero",
      },
    ]);
    await writePluginFolder(storage, "Off", off, [
      {
        relativePath: "Villain.class.hasset",
        guid: "villain-1",
        type: "Class",
        name: "Villain",
      },
    ]);

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const discovered = await discoverProjectPlugins(storage);
    await mountEnabledPlugins(registry, discovered, {
      enabledGuids: new Set(["on"]),
    });

    expect(registry.getByGuid("hero-1")?.rootId).toBe("plugin:on");
    expect(registry.getByGuid("villain-1")).toBeUndefined();
    expect(
      registry.listDocumentPaths({ rootId: "project" }).graphs,
    ).not.toContain("plugins/On/assets/Hero.class.hasset");
    expect(registry.listDocumentPaths().graphs).toContain(
      "plugins/On/assets/Hero.class.hasset",
    );
  });

  it("unmounts cycle members and keeps independent enabled plugins mounted", async () => {
    const storage = await projectStorage();
    const a = createDefaultPluginSettings({
      pluginGuid: "a",
      displayName: "A",
    });
    const b = createDefaultPluginSettings({
      pluginGuid: "b",
      displayName: "B",
    });
    const solo = createDefaultPluginSettings({
      pluginGuid: "solo",
      displayName: "Solo",
    });
    a.pluginDependencies = [{ guid: "b", version: "1.0.0" }];
    b.pluginDependencies = [{ guid: "a", version: "1.0.0" }];
    await writePluginFolder(storage, "A", a, [
      {
        relativePath: "A.class.hasset",
        guid: "class-a",
        type: "Class",
        name: "A",
      },
    ]);
    await writePluginFolder(storage, "B", b, [
      {
        relativePath: "B.class.hasset",
        guid: "class-b",
        type: "Class",
        name: "B",
      },
    ]);
    await writePluginFolder(storage, "Solo", solo, [
      {
        relativePath: "Solo.class.hasset",
        guid: "class-solo",
        type: "Class",
        name: "Solo",
      },
    ]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const discovered = await discoverProjectPlugins(storage);
    await mountEnabledPlugins(registry, discovered, {
      enabledGuids: new Set(["a", "b", "solo"]),
    });
    expect(registry.getByGuid("class-solo")?.rootId).toBe("plugin:solo");
    expect(registry.getByGuid("class-a")).toBeUndefined();
    expect(registry.getByGuid("class-b")).toBeUndefined();
  });
});

describe("indexUnresolvedPlaceholders", () => {
  it("keeps a missing dependency guid as a placeholder until the plugin remounts", async () => {
    const storage = await projectStorage();
    await storage.mkdir("assets", true);
    const sceneBytes = await encodeAssetDocument({
      type: "Scene",
      name: "Main",
      guid: "scene-1",
      version: 1,
      payload: { name: "Main", actors: [] },
    });
    const withDeps = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "scene-1",
        type: "Scene",
        name: "Main",
        engineVersion: "0.0.1",
        version: 1,
        mode: "thin",
        dependencies: ["plugin-tex"],
        parentClass: null,
        payload: {},
      },
      chunks: [
        {
          id: "document",
          kind: "document",
          mime: "application/json",
          data: new TextEncoder().encode("{}"),
        },
      ],
    });
    void sceneBytes;
    await storage.writeBinary("assets/main.scene.hasset", withDeps);

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    indexUnresolvedPlaceholders(registry, { expectedGuids: ["absent-plugin"] });

    expect(registry.getByGuid("plugin-tex")?.placeholder).toBe(true);
    expect(registry.getByGuid("plugin-tex")?.header.guid).toBe("plugin-tex");
    expect(registry.getByGuid("absent-plugin")?.placeholder).toBe(true);

    const settings = createDefaultPluginSettings({
      pluginGuid: "pack",
      displayName: "Pack",
    });
    await writePluginFolder(storage, "Pack", settings, [
      {
        relativePath: "tex.hasset",
        guid: "plugin-tex",
        type: "Texture",
        name: "Shared",
      },
    ]);
    const discovered = await discoverProjectPlugins(storage);
    await mountEnabledPlugins(registry, discovered, {
      enabledGuids: new Set(["pack"]),
    });
    indexUnresolvedPlaceholders(registry);

    expect(registry.getByGuid("plugin-tex")?.placeholder).toBeFalsy();
    expect(registry.getByGuid("plugin-tex")?.header.type).toBe("Texture");
  });
});
