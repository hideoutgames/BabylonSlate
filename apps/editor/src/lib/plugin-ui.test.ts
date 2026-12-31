import { describe, expect, it, vi } from "vitest";
import {
  canMutateContentBrowserRoot,
  classAssetPaths,
  contentBrowserRootForPath,
  contentBrowserRoots,
  contentRootMoveWarnings,
  createProjectPluginAndRevealContent,
  assetsUsingExtension,
  inboundRefsFromOtherRoots,
  isHpluginFile,
  isPluginContentFolderPath,
  isPluginDocumentReadOnly,
  isPluginSettingsReadOnly,
  playSceneLibraryPaths,
  mergePluginEditorUtilityObjects,
  pluginDependencyStatus,
  pluginEnableNeedsConfirm,
  pluginDownloadFileName,
  pluginRootId,
  pluginSettingsIdentityFields,
  rootIdForFolderPath,
} from "./plugin-ui";

describe("plugin identity helpers", () => {
  it("builds plugin root ids from the PluginSettings guid", () => {
    expect(pluginRootId("pack-guid")).toBe("plugin:pack-guid");
  });

  it("names plugin downloads after the display name's folder slug", () => {
    expect(pluginDownloadFileName("Starter Content")).toBe(
      "starter-content.hplugin",
    );
  });
});

describe("createProjectPluginAndRevealContent", () => {
  it("creates the plugin then turns Show Plugin Content on", async () => {
    const created = {
      pluginGuid: "new-guid",
      settings: { displayName: "Pack" },
    };
    const create = vi.fn(async () => created);
    const setShowPluginContent = vi.fn();

    const result = await createProjectPluginAndRevealContent(
      create,
      setShowPluginContent,
      "Pack",
    );

    expect(create).toHaveBeenCalledWith("Pack");
    expect(setShowPluginContent).toHaveBeenCalledWith(true);
    expect(result).toBe(created);
  });
});

describe("content browser plugin roots", () => {
  const plugins = [
    {
      pluginGuid: "engine-1",
      displayName: "Starter Content",
      contentPath: "starter-content/assets",
      source: "engine" as const,
      enabled: true,
    },
    {
      pluginGuid: "proj-1",
      displayName: "Pack",
      contentPath: "plugins/pack/assets",
      source: "project" as const,
      enabled: true,
    },
    {
      pluginGuid: "off-1",
      displayName: "Off",
      contentPath: "plugins/off/assets",
      source: "project" as const,
      enabled: false,
    },
  ];

  it("hides plugin trees until Show Plugin Content is on", () => {
    expect(
      contentBrowserRoots({ showPluginContent: false, plugins }).map(
        (root) => root.id,
      ),
    ).toEqual(["project"]);
  });

  it("adds enabled plugin trees and marks engine roots read-only", () => {
    const roots = contentBrowserRoots({ showPluginContent: true, plugins });
    expect(roots.map((root) => root.id)).toEqual([
      "project",
      "plugin:engine-1",
      "plugin:proj-1",
    ]);
    expect(roots.find((root) => root.id === "plugin:engine-1")?.readOnly).toBe(
      true,
    );
    expect(roots.find((root) => root.id === "plugin:proj-1")?.readOnly).toBe(
      false,
    );
    expect(canMutateContentBrowserRoot(roots[1])).toBe(false);
    expect(canMutateContentBrowserRoot(roots[2])).toBe(true);
  });

  it("shows a gameplay extension's tree only when it appears in the Content Browser, whatever Show Plugin Content says", () => {
    const extensions = [
      { extensionGuid: "weather", displayName: "Weather", contentPath: "extensions/weather/assets", source: "project" as const, appearInContentBrowser: true },
      { extensionGuid: "hidden", displayName: "Hidden", contentPath: "extensions/hidden/assets", source: "project" as const, appearInContentBrowser: false },
      { extensionGuid: "bundled", displayName: "Bundled", contentPath: "bundled/assets", source: "engine" as const, appearInContentBrowser: true },
    ];
    expect(contentBrowserRoots({ showPluginContent: false, plugins, extensions }).map((root) => root.id))
      .toEqual(["project", "extension:weather", "extension:bundled"]);
    const roots = contentBrowserRoots({ showPluginContent: true, plugins, extensions });
    expect(roots.map((root) => root.id)).toEqual(["project", "plugin:engine-1", "plugin:proj-1", "extension:weather", "extension:bundled"]);
    expect(rootIdForFolderPath("extensions/weather/assets/rain", roots)).toBe("extension:weather");
    expect(roots.find((root) => root.id === "extension:weather")).toMatchObject({ label: "Weather", readOnly: false });
    expect(roots.find((root) => root.id === "extension:bundled")?.readOnly).toBe(true);
  });

  it("maps a selected folder to its content root", () => {
    const roots = contentBrowserRoots({ showPluginContent: true, plugins });
    expect(rootIdForFolderPath("assets/fx", roots)).toBe("project");
    expect(rootIdForFolderPath("plugins/pack/assets/actors", roots)).toBe(
      "plugin:proj-1",
    );
    expect(
      contentBrowserRootForPath("starter-content/assets", roots)?.readOnly,
    ).toBe(true);
  });

  it("knows a .hplugin file by its name", () => {
    expect(isHpluginFile("Starter.hplugin")).toBe(true);
    expect(isHpluginFile("hero.class.hasset")).toBe(false);
  });
});

describe("isPluginContentFolderPath", () => {
  it("detects a plugin folder even when project is the only visible root", () => {
    expect(
      isPluginContentFolderPath("plugins/pack/assets/actors", [
        "plugins/pack/assets",
        "starter-content/assets",
      ]),
    ).toBe(true);
    expect(
      isPluginContentFolderPath("assets/fx", ["plugins/pack/assets"]),
    ).toBe(false);
    expect(isPluginContentFolderPath("assets", ["plugins/pack/assets"])).toBe(
      false,
    );
  });
});

describe("plugin enablement UI", () => {
  it("confirms experimental or beta plugins before enable", () => {
    expect(pluginEnableNeedsConfirm({ experimental: false, beta: false })).toBe(
      false,
    );
    expect(pluginEnableNeedsConfirm({ experimental: true, beta: false })).toBe(
      true,
    );
    expect(pluginEnableNeedsConfirm({ experimental: false, beta: true })).toBe(
      true,
    );
  });

  it("opens engine PluginSettings as read-only", () => {
    expect(isPluginSettingsReadOnly("engine")).toBe(true);
    expect(isPluginSettingsReadOnly("project")).toBe(false);
  });

  it("lists inbound refs from other roots when disabling a plugin", () => {
    const asset = (rootId: string, guid: string, name: string, type = "Scene") => ({ rootId, path: `${guid}.hasset`, header: { guid, name, type, dependencies: [] } });
    const registry = {
      list: () => [asset("plugin:pack", "actor-class", "PackActor", "Class"), asset("project", "scene-1", "Main"), asset("project", "sprite", "Hero", "Sprite"), asset("plugin:pack", "pack-tex", "PackTex", "Texture")],
      showReferences: (guid: string) => ({ inbound: guid === "actor-class" ? ["scene-1"] : [], outbound: [] }),
    } as unknown as Parameters<typeof inboundRefsFromOtherRoots>[0];
    expect(inboundRefsFromOtherRoots(registry, [], "plugin:pack")).toEqual([{ guid: "scene-1", name: "Main" }]);
    // A use that is not saved yet counts too.
    const edited = [{ ref: { path: "sprite.hasset" }, content: { textureGuid: "pack-tex" } }];
    expect(inboundRefsFromOtherRoots(registry, edited, "plugin:pack")).toEqual([{ guid: "scene-1", name: "Main" }, { guid: "sprite", name: "Hero" }]);
  });

  it("lists the assets that use an extension's content, its generated Classes, or its asset types", () => {
    const asset = (guid: string, name: string, rootId = "project", type = "Class") => ({ rootId, header: { guid, name, type } });
    const inbound: Record<string, string[]> = { player: ["tutor", "portrait"], portrait: ["scene"], other: ["scene-2"] };
    const registry = {
      list: () => [
        asset("tutor", "TutorLayer"), asset("scene", "Main", "project", "Scene"), asset("scene-2", "Arena", "project", "Scene"),
        asset("talk", "Intro Talk", "project", "extension.dialogue.conversation.graph"), asset("near", "Near", "project", "extension.dialogue-2.note"),
        asset("own", "Sample Talk", "extension:dialogue", "extension.dialogue.conversation.graph"),
        asset("portrait", "Portrait", "extension:dialogue", "Texture"), asset("player", "DialoguePlayer", "extension-generated:dialogue"),
        asset("other", "Other", "extension-generated:other"),
      ],
      showReferences: (guid: string) => ({ inbound: inbound[guid] ?? [], outbound: [] }),
    } as unknown as Parameters<typeof assetsUsingExtension>[0];
    expect(assetsUsingExtension(registry, [], "dialogue")).toEqual(["Intro Talk", "Main", "TutorLayer"]);
    expect(assetsUsingExtension(registry, [], "unused")).toEqual([]);
  });

  describe("content root move warnings", () => {
    const assets = [
      { rootId: "project", header: { guid: "rock", name: "Rock" } },
      { rootId: "project", header: { guid: "wood", name: "Wood" } },
      { rootId: "project", header: { guid: "scene", name: "Main" } },
      { rootId: "plugin:tools", header: { guid: "lamp", name: "Lamp" } },
      { rootId: "plugin:tools", header: { guid: "desk", name: "Desk" } },
      { rootId: "plugin:fx", header: { guid: "spark", name: "Spark" } },
    ];
    const edges: Record<string, string[]> = { wood: ["rock", "spark"], scene: ["wood", "lamp"], desk: ["lamp"] };
    const showReferences = (guid: string) => ({
      outbound: edges[guid] ?? [],
      inbound: Object.keys(edges).filter((referrer) => edges[referrer]!.includes(guid)),
    });
    const plugin = (pluginGuid: string, displayName: string, dependencyGuids: string[] = []) =>
      ({ pluginGuid, displayName, enabledByDefault: true, dependencyGuids });
    const warn = (movedGuids: string[], targetRootId: string, options: Partial<Parameters<typeof contentRootMoveWarnings>[0]> = {}) =>
      contentRootMoveWarnings({
        movedGuids, targetRootId, assets, showReferences,
        plugins: [plugin("tools", "Tool Pack"), plugin("fx", "FX Pack")],
        ...options,
      });

    it("warns when content moved into a plugin uses content outside it, unless it moves along or is a dependency", () => {
      expect(warn(["wood"], "plugin:tools")).toEqual([
        "Tool Pack will use Rock and Spark from outside the plugin. A copy of the plugin exported or installed in another project will be missing them.",
      ]);
      expect(warn(["wood", "rock"], "plugin:tools", { plugins: [plugin("tools", "Tool Pack", ["fx"]), plugin("fx", "FX Pack")] }))
        .toEqual([]);
    });

    it("never counts built-in Engine Content as outside content", () => {
      const builtIn = "c0ffee00-0002-4000-8000-000000000001";
      const font = { rootId: `plugin:${builtIn}`, header: { guid: "onest", name: "Onest" } };
      const label = { rootId: "project", header: { guid: "label", name: "Label" } };
      expect(contentRootMoveWarnings({
        movedGuids: ["label"], targetRootId: "plugin:tools", assets: [...assets, font, label],
        showReferences: (guid) => ({ outbound: guid === "label" ? ["onest"] : [], inbound: guid === "onest" ? ["label"] : [] }),
        plugins: [plugin("tools", "Tool Pack"), plugin(builtIn, "Engine Content")],
      })).toEqual([]);
    });

    it("warns when a plugin keeps using content moved out of it, but not when project content does", () => {
      expect(warn(["lamp"], "project")).toEqual([
        "Tool Pack will use Lamp from outside the plugin. A copy of the plugin exported or installed in another project will be missing it.",
      ]);
      expect(warn(["lamp", "desk"], "project")).toEqual([]);
    });

    it("warns when an export preset turns off the target plugin but includes the content's current root", () => {
      const presets = [
        { name: "Web", pluginOverrides: {} },
        { name: "Mobile", pluginOverrides: { tools: { enabled: false } } },
        { name: "Console", pluginOverrides: { tools: { enabled: false }, fx: { enabled: false } } },
      ];
      expect(warn(["rock"], "plugin:tools", { exportPresets: presets })).toEqual([
        'Export presets "Mobile" and "Console" turn off Tool Pack, so their exports will not include the moved items.',
      ]);
      expect(warn(["spark"], "plugin:tools", { exportPresets: presets }))
        .toEqual(['Export preset "Mobile" turns off Tool Pack, so its exports will not include the moved items.']);
      // A preset without an override follows the project's own setting.
      expect(warn(["rock"], "plugin:tools", {
        exportPresets: [{ name: "Web", pluginOverrides: {} }],
        plugins: [{ ...plugin("tools", "Tool Pack"), enabledByDefault: false }, plugin("fx", "FX Pack")],
        projectPluginOverrides: { tools: { enabled: true } },
      })).toEqual([]);
      expect(warn(["lamp"], "plugin:tools", { exportPresets: presets })).toEqual([]);
    });
  });

  it("summarizes plugin dependency diagnostics", () => {
    expect(pluginDependencyStatus("a", [])).toBe("ok");
    expect(
      pluginDependencyStatus("a", [
        { code: "plugin.missing", pluginGuid: "a" },
      ]),
    ).toBe("Missing Dependency");
    expect(
      pluginDependencyStatus("a", [
        { code: "plugin.dependency_blocked", pluginGuid: "a" },
      ]),
    ).toBe("Blocked Dependency");
    expect(
      pluginDependencyStatus("a", [
        { code: "plugin.cycle", plugins: ["a", "b"] },
      ]),
    ).toBe("Dependency Cycle");
    expect(
      pluginDependencyStatus("a", [
        { code: "plugin.engine_unsatisfiable", pluginGuid: "a" },
      ]),
    ).toBe("Engine Version Changed");
    expect(
      pluginDependencyStatus("a", [
        { code: "plugin.unsatisfiable", pluginGuid: "a" },
      ]),
    ).toBe("Dependency Version Changed");
  });

  it("lists the plugin GUID as a read-only identity field", () => {
    const fields = pluginSettingsIdentityFields({
      pluginGuid: "pack-guid",
      displayName: "Pack",
      version: "1.2.3",
      author: "Hideout",
      category: "Gameplay",
      iconKey: "Puzzle",
    });
    expect(fields[0]).toEqual({
      id: "pluginGuid",
      label: "GUID",
      value: "pack-guid",
      readOnly: true,
    });
    expect(fields.map((field) => field.label)).toEqual([
      "GUID",
      "Display Name",
      "Version",
      "Author",
      "Category",
      "Icon Key",
    ]);
  });
});

describe("plugin editor utilities and class paths", () => {
  it("merges enabled plugin EUO class ids with project registrations", () => {
    expect(
      mergePluginEditorUtilityObjects(
        ["Tools"],
        [
          { editorUtilityObjects: ["PackTools", "Tools"] },
          { editorUtilityObjects: ["More"] },
        ],
      ),
    ).toEqual(["Tools", "PackTools", "More"]);
  });

  it("lists Class assets from every mounted root for Play and compile", () => {
    expect(
      classAssetPaths([
        { path: "assets/Hero.class.hasset", header: { type: "Class" } },
        {
          path: "plugins/pack/assets/PackActor.class.hasset",
          header: { type: "Class" },
        },
        {
          path: "__unresolved__/missing",
          placeholder: true,
          header: { type: "Unresolved" },
        },
        { path: "assets/main.scene.hasset", header: { type: "Scene" } },
      ]),
    ).toEqual([
      "assets/Hero.class.hasset",
      "plugins/pack/assets/PackActor.class.hasset",
    ]);
  });

  it("lists Scene assets from every mounted root for Play changescene", () => {
    expect(
      playSceneLibraryPaths(
        ["assets/main.scene.hasset"],
        [
          { path: "assets/main.scene.hasset", header: { type: "Scene" } },
          {
            path: "plugins/pack/assets/Arena.scene.hasset",
            header: { type: "Scene" },
          },
          {
            path: "__unresolved__/missing",
            placeholder: true,
            header: { type: "Scene" },
          },
          { path: "assets/Hero.class.hasset", header: { type: "Class" } },
        ],
      ),
    ).toEqual([
      "assets/main.scene.hasset",
      "plugins/pack/assets/Arena.scene.hasset",
    ]);
  });

  it("treats engine plugin documents as read-only", () => {
    const plugins = [
      {
        folderPath: "starter-content",
        settingsPath: "starter-content/starter-content.plugin.hasset",
        readOnly: true,
      },
      {
        folderPath: "plugins/pack",
        settingsPath: "plugins/pack/pack.plugin.hasset",
        readOnly: false,
      },
    ];
    expect(
      isPluginDocumentReadOnly(
        plugins,
        "starter-content/assets/StarterActor.class.hasset",
      ),
    ).toBe(true);
    expect(
      isPluginDocumentReadOnly(
        plugins,
        "plugins/pack/assets/Hero.class.hasset",
      ),
    ).toBe(false);
  });
});
