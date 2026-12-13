import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultPluginSettings,
  discoverEnginePlugins,
  encodeAssetDocument,
  exportPluginZip,
  inspectHplugin,
  writeProjectPlugin,
} from "@haptic/assets";
import { unpackEnginePluginZip } from "@haptic/assets/test-support/engine-plugins";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { ENGINE_CONTENT_PLUGIN_GUID } from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { enginePluginsVitePlugin } from "../../vite-engine-plugins";
import { EnginePluginLibrary } from "./engine-plugin-library";

// Like app storage, every call reaches the same folder contents.
const templateFolders = vi.hoisted(() => new Map<string, MemoryStorageAdapter>());

vi.mock("@haptic/vfs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/vfs")>();
  return {
    ...actual,
    createTemplateStorage: async (folder: string) => {
      let result = templateFolders.get(folder);
      if (!result) {
        result = new actual.MemoryStorageAdapter("opfs");
        await result.openDocumentsProject(folder);
        templateFolders.set(folder, result);
      }
      return result;
    },
  };
});

async function storage(name: string) {
  const result = new MemoryStorageAdapter("opfs");
  await result.openDocumentsProject(name);
  return result;
}

async function archive(guid: string, displayName: string, content = "original", executeScript = false) {
  const source = await storage("source");
  const settings = createDefaultPluginSettings({ pluginGuid: guid, displayName });
  settings.iconKey = "Box";
  settings.beta = true;
  const plugin = await writeProjectPlugin(source, "pack", settings);
  await source.writeText("plugins/pack/assets/data.txt", content);
  if (executeScript) {
    await source.writeBinary("plugins/pack/assets/Hero.class.hasset", await encodeAssetDocument({
      type: "Class", name: "Hero", guid: `${guid}-hero`, version: 1,
      payload: { nodes: [{ id: "js", type: "debug.executeScript", position: { x: 0, y: 0 }, data: { body: "ctx.log(1)" } }], edges: [] },
    }, { parentClass: "Actor" }));
  }
  return exportPluginZip(source, plugin);
}

async function library() {
  const bundled = await storage("bundled");
  const saved = await storage("library");
  await unpackEnginePluginZip(bundled, await archive("bundled-guid", "Bundled Pack"), "bundled");
  return { bundled, saved, library: new EnginePluginLibrary(bundled, saved) };
}

describe("EnginePluginLibrary", () => {
  it("persists user archives and defaults and exports their content and metadata", async () => {
    const { bundled, saved, library: initial } = await library();
    await initial.import(await archive("user-guid", "User Pack"));
    await initial.setEnabledByDefault("user-guid", true);
    const reloaded = new EnginePluginLibrary(bundled, saved);
    expect((await reloaded.list()).find((entry) => entry.pluginGuid === "user-guid"))
      .toMatchObject({ bundled: false, enabledByDefault: true });
    const inspected = await inspectHplugin(await reloaded.export("user-guid"));
    expect(inspected.settings).toMatchObject({
      pluginGuid: "user-guid", displayName: "User Pack", iconKey: "Box", beta: true,
      enabledByDefault: true,
    });
    const content = inspected.files.find((file) => file.path === "assets/data.txt");
    expect(new TextDecoder().decode(content?.data)).toBe("original");
  });

  it("requires confirmation for duplicate names and preserves the global default on replacement", async () => {
    const { library: store } = await library();
    await store.import(await archive("old-guid", "User Pack"));
    await store.setEnabledByDefault("old-guid", true);
    const incoming = await archive("new-guid", " user PACK ", "replacement");
    expect(await store.import(incoming)).toMatchObject({
      status: "conflict", existing: { pluginGuid: "old-guid" },
    });
    expect((await inspectHplugin(await store.export("old-guid"))).settings.pluginGuid)
      .toBe("old-guid");
    expect(await store.import(incoming, { replaceGuid: "old-guid" })).toMatchObject({
      status: "imported", entry: { pluginGuid: "new-guid", enabledByDefault: true },
    });
    await expect(store.export("old-guid")).rejects.toThrow(/no longer exists/i);
    const replaced = await inspectHplugin(await store.export("new-guid"));
    expect(new TextDecoder().decode(replaced.files.find((file) => file.path === "assets/data.txt")?.data))
      .toBe("replacement");
  });

  it("requires confirmation for a renamed plugin with the same GUID", async () => {
    const { library: store } = await library();
    await store.import(await archive("user-guid", "First Name"));
    const incoming = await archive("user-guid", "New Name");
    expect(await store.import(incoming)).toMatchObject({ status: "conflict" });
    await store.import(incoming, { replaceGuid: "user-guid" });
    expect((await store.list()).filter((entry) => !entry.bundled))
      .toMatchObject([{ settings: { displayName: "New Name" } }]);
  });

  it("protects bundled names and GUIDs while allowing their defaults and download", async () => {
    const { library: store } = await library();
    await expect(store.remove("bundled-guid")).rejects.toThrow(/bundled.*cannot be deleted/i);
    await expect(store.import(await archive("other-guid", "bundled PACK"), { replaceGuid: "bundled-guid" }))
      .rejects.toThrow(/bundled.*cannot be replaced/i);
    await expect(store.import(await archive("bundled-guid", "Different Name")))
      .rejects.toThrow(/bundled.*cannot be replaced/i);
    await store.setEnabledByDefault("bundled-guid", true);
    expect((await inspectHplugin(await store.export("bundled-guid"))).settings.enabledByDefault)
      .toBe(true);
  });

  it("leaves built-in Engine Content out of the library while new projects still mount it", async () => {
    const bundled = await engineContentStorage();
    await unpackEnginePluginZip(bundled, await archive("bundled-guid", "Bundled Pack"), "bundled");
    const store = new EnginePluginLibrary(bundled, await storage("saved"));
    expect((await store.list()).map((entry) => entry.pluginGuid)).toEqual(["bundled-guid"]);
    await expect(store.setEnabledByDefault(ENGINE_CONTENT_PLUGIN_GUID, false)).rejects.toThrow(/no longer exists/);
    await expect(store.export(ENGINE_CONTENT_PLUGIN_GUID)).rejects.toThrow(/no longer exists/);
    const snapshot = await store.createStorageSnapshot({ forNewProject: true });
    expect(await snapshot.exists("engine-content/assets/Fonts/Onest.hasset")).toBe(true);
  });

  it("does not replace two different entries when the incoming name and GUID disagree", async () => {
    const { library: store } = await library();
    await store.import(await archive("first-guid", "First Pack"));
    await store.import(await archive("second-guid", "Second Pack"));
    await expect(store.import(await archive("first-guid", "Second Pack"), { replaceGuid: "first-guid" }))
      .rejects.toThrow(/name and ID match different/i);
    expect((await store.list()).filter((entry) => !entry.bundled)).toHaveLength(2);
  });

  it("keeps captured storage unchanged when defaults change or user plugins are deleted", async () => {
    const { bundled, saved, library: store } = await library();
    await store.import(await archive("user-guid", "User Pack"));
    await store.setEnabledByDefault("user-guid", true);
    const captured = await store.createStorageSnapshot();
    await store.setEnabledByDefault("user-guid", false);
    await store.remove("user-guid");
    expect((await discoverEnginePlugins(captured)).find((entry) => entry.pluginGuid === "user-guid"))
      .toMatchObject({ settings: { enabledByDefault: true } });
    expect(await captured.readText("user-pack/assets/data.txt")).toBe("original");
    const reloaded = new EnginePluginLibrary(bundled, saved);
    expect((await reloaded.list()).map((entry) => entry.pluginGuid)).toEqual(["bundled-guid"]);
    await expect(captured.writeText("user-pack/assets/data.txt", "changed"))
      .rejects.toThrow(/read-only/i);
  });

  it("allows metadata actions without reading bundled content files", async () => {
    const { bundled, library: store } = await library();
    await store.import(await archive("user-guid", "User Pack"));
    const readBinary = bundled.readBinary.bind(bundled);
    vi.spyOn(bundled, "readBinary").mockImplementation(async (path) => {
      if (path.startsWith("bundled/assets/")) {
        throw new Error("Content storage is temporarily unavailable");
      }
      return readBinary(path);
    });
    expect(await store.list()).toHaveLength(2);
    await store.setEnabledByDefault("bundled-guid", true);
    await store.remove("user-guid");
    expect(await store.list()).toMatchObject([
      { pluginGuid: "bundled-guid", enabledByDefault: true },
    ]);
  });

  it("lists and captures imported plugins without reading content until a snapshot requests it", async () => {
    const { bundled, saved, library: store } = await library();
    await store.import(await archive("user-guid", "User Pack"));
    const savedRead = vi.spyOn(saved, "readBinary");
    const bundledRead = vi.spyOn(bundled, "readBinary");
    expect(await store.list()).toHaveLength(2);
    const snapshot = await store.createStorageSnapshot();
    expect(savedRead.mock.calls.some(([path]) => path.startsWith("content/"))).toBe(false);
    expect(bundledRead.mock.calls.some(([path]) => path.startsWith("bundled/assets/"))).toBe(false);
    expect(await snapshot.readText("user-pack/assets/data.txt")).toBe("original");
    expect(savedRead.mock.calls.some(([path]) => path.endsWith("/assets/data.txt"))).toBe(true);
  });

  describe("a new project's copy of plugins holding Execute Script", () => {
    async function scriptedLibrary(scripted = true) {
      const bundled = await storage("bundled");
      const saved = await storage("library");
      await unpackEnginePluginZip(bundled, await archive("bundled-guid", "Bundled Pack", "original", true), "bundled");
      const store = new EnginePluginLibrary(bundled, saved);
      await store.import(await archive("scripted-guid", "Scripted Pack", "original", scripted));
      await store.import(await archive("plain-guid", "Plain Pack"));
      return store;
    }
    const guids = async (snapshot: Awaited<ReturnType<EnginePluginLibrary["createStorageSnapshot"]>>) =>
      (await discoverEnginePlugins(snapshot)).map((entry) => entry.pluginGuid).sort();

    it("asks once about each non-bundled plugin holding it, never a bundled one, and includes them on Include", async () => {
      const store = await scriptedLibrary();
      const review = vi.fn(async () => true);
      expect(await guids(await store.createStorageSnapshot({ forNewProject: true, reviewExecuteScript: review })))
        .toEqual(["bundled-guid", "plain-guid", "scripted-guid"]);
      expect(review).toHaveBeenCalledTimes(1);
      expect(review).toHaveBeenCalledWith([{
        pluginGuid: "scripted-guid", displayName: "Scripted Pack",
        // Named where the plugin's files will sit, with the node the import dialog would count.
        assets: [{ guid: "scripted-guid-hero", name: "Hero", type: "Class", path: "scripted-pack/assets/Hero.class.hasset",
          nodes: [{ nodeId: "js", body: "ctx.log(1)" }] }],
      }]);
    });

    it("leaves them out on Create Without, keeping every other plugin", async () => {
      const store = await scriptedLibrary();
      const review = vi.fn(async () => false);
      expect(await guids(await store.createStorageSnapshot({ forNewProject: true, reviewExecuteScript: review })))
        .toEqual(["bundled-guid", "plain-guid"]);
      expect(review).toHaveBeenCalledTimes(1);
      // An open project's library view still lists it, to be enabled through the disclosure.
      expect(await guids(await store.createStorageSnapshot())).toEqual(["bundled-guid", "plain-guid", "scripted-guid"]);
    });

    it("leaves them out without asking when there is no UI to ask with", async () => {
      const store = await scriptedLibrary();
      expect(await guids(await store.createStorageSnapshot({ forNewProject: true }))).toEqual(["bundled-guid", "plain-guid"]);
    });

    it("captures what it disclosed when the library changes while the question is open", async () => {
      const store = await scriptedLibrary();
      let answer!: (include: boolean) => void;
      let captured: Awaited<ReturnType<EnginePluginLibrary["createStorageSnapshot"]>> | undefined;
      const asked = new Promise<void>((resolve) => {
        void store.createStorageSnapshot({ forNewProject: true, reviewExecuteScript: () => {
          resolve();
          return new Promise<boolean>((settle) => { answer = settle; });
        } }).then((snapshot) => { captured = snapshot; });
      });
      await asked;
      // Removed, and replaced with other content, before the answer: generations are never deleted.
      await store.remove("scripted-guid");
      await store.import(await archive("plain-guid", "Plain Pack", "replacement"), { replaceGuid: "plain-guid" });
      answer(true);
      await vi.waitFor(() => expect(captured).toBeDefined());
      expect(await guids(captured!)).toEqual(["bundled-guid", "plain-guid", "scripted-guid"]);
      // The disclosed generation's files, not the replacement's.
      expect(await captured!.readText("scripted-pack/assets/data.txt")).toBe("original");
      expect(await captured!.readText("plain-pack/assets/data.txt")).toBe("original");
      expect(await captured!.exists("scripted-pack/assets/Hero.class.hasset")).toBe(true);
    });

    it("asks nothing when no such plugin is in the library", async () => {
      const store = await scriptedLibrary(false);
      const review = vi.fn(async () => false);
      expect(await guids(await store.createStorageSnapshot({ forNewProject: true, reviewExecuteScript: review })))
        .toEqual(["bundled-guid", "plain-guid", "scripted-guid"]);
      expect(review).not.toHaveBeenCalled();
    });
  });

  it("keeps the old snapshot usable after a replacement publishes a new generation", async () => {
    const { library: store } = await library();
    await store.import(await archive("user-guid", "User Pack"));
    const original = await store.createStorageSnapshot();
    await store.import(await archive("user-guid", "User Pack", "replacement"), { replaceGuid: "user-guid" });
    expect(await original.readText("user-pack/assets/data.txt")).toBe("original");
    expect(await (await store.createStorageSnapshot()).readText("user-pack/assets/data.txt")).toBe("replacement");
  });

  it.each([false, true])("keeps the prior library listing when defaults persistence fails (replacement: %s)", async (replace) => {
    const { saved, library: store } = await library();
    if (replace) {
      await store.import(await archive("original-guid", "User Pack"));
      await store.setEnabledByDefault("original-guid", true);
    }
    const before = await store.list();
    const writeText = saved.writeText.bind(saved);
    let failed = false;
    const failingWrite = vi.spyOn(saved, "writeText").mockImplementation(async (path, value) => {
      const written = await writeText(path, value);
      if (!failed && path === "defaults.json") {
        failed = true;
        throw new Error("Defaults write failed");
      }
      return written;
    });

    await expect(store.import(await archive("incoming-guid", "User Pack", "replacement"),
      replace ? { replaceGuid: "original-guid" } : {})).rejects.toThrow("Defaults write failed");

    expect(await store.list()).toEqual(before);
    if (replace) {
      const restored = await inspectHplugin(await store.export("original-guid"));
      expect(restored.settings.enabledByDefault).toBe(true);
      expect(new TextDecoder().decode(restored.files.find((file) => file.path === "assets/data.txt")?.data)).toBe("original");
    }
    failingWrite.mockRestore();
  });

  it("snapshots only the bundled plugins, with this computer's defaults, for repairing a project", async () => {
    const { library: store } = await library();
    await store.import(await archive("user-guid", "User Pack"));
    await store.setEnabledByDefault("bundled-guid", true);
    const snapshot = await store.createStorageSnapshot({ bundledOnly: true });
    expect((await discoverEnginePlugins(snapshot)).map((plugin) => [plugin.pluginGuid, plugin.settings.enabledByDefault]))
      .toEqual([["bundled-guid", true]]);
  });

  it("falls back to plugin defaults when the saved defaults file is unreadable", async () => {
    const { saved, library: store } = await library();
    await store.import(await archive("user-guid", "User Pack"));
    await saved.writeText("defaults.json", "{not json");
    expect((await store.list()).map((entry) => entry.enabledByDefault)).toEqual([false, false]);
    await store.setEnabledByDefault("user-guid", true);
    expect((await store.list()).find((entry) => entry.pluginGuid === "user-guid")?.enabledByDefault).toBe(true);
  });
});

describe("ensureEnginePluginLibrary", () => {
  beforeEach(() => templateFolders.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("retries the bundled catalog after a failed index load instead of keeping the empty fallback", async () => {
    const directory = mkdtempSync(join(tmpdir(), "engine-plugin-library-"));
    try {
      const source = await storage("source");
      const plugin = await writeProjectPlugin(source, "pack",
        createDefaultPluginSettings({ pluginGuid: "bundled-guid", displayName: "Bundled Pack" }));
      const sourceDir = join(directory, "source"), publicDir = join(directory, "public");
      mkdirSync(join(sourceDir, "pack"), { recursive: true });
      writeFileSync(join(sourceDir, "pack", "pack.plugin.hasset"), await source.readBinary(plugin.settingsPath));
      await (enginePluginsVitePlugin({ sourceDir, publicDir }).configResolved as () => Promise<void>)();
      let indexRequests = 0;
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        const file = String(input).split("engine-plugins/")[1]!;
        if (file === "index.json" && ++indexRequests === 1) return new Response("unavailable", { status: 503 });
        return new Response(new Uint8Array(readFileSync(join(publicDir, file))));
      });
      vi.resetModules();
      const { ensureEnginePluginLibrary } = await import("./engine-plugin-library");

      expect(await (await ensureEnginePluginLibrary()).list()).toEqual([]);
      const recovered = await ensureEnginePluginLibrary();
      expect((await recovered.list()).map((entry) => entry.pluginGuid)).toEqual(["bundled-guid"]);
      expect(await ensureEnginePluginLibrary()).toBe(recovered);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rebuilds the library after a bundled content read fails, so a retry lists the plugin and repairs from it", async () => {
    const directory = mkdtempSync(join(tmpdir(), "engine-plugin-library-shell-"));
    try {
      const source = await storage("source");
      const plugin = await writeProjectPlugin(source, "pack",
        createDefaultPluginSettings({ pluginGuid: "bundled-guid", displayName: "Bundled Pack" }));
      const sourceDir = join(directory, "source"), publicDir = join(directory, "public");
      mkdirSync(join(sourceDir, "pack"), { recursive: true });
      writeFileSync(join(sourceDir, "pack", "pack.plugin.hasset"), await source.readBinary(plugin.settingsPath));
      await (enginePluginsVitePlugin({ sourceDir, publicDir }).configResolved as () => Promise<void>)();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      let shell = true;
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        const file = String(input).split("engine-plugins/")[1]!;
        if (shell && file !== "index.json") return new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
        return new Response(new Uint8Array(readFileSync(join(publicDir, file))));
      });
      vi.resetModules();
      const { ensureEnginePluginLibrary, retryBundledEnginePlugins } = await import("./engine-plugin-library");

      const broken = await ensureEnginePluginLibrary();
      expect(await broken.list()).toEqual([]);
      expect(await retryBundledEnginePlugins()).toMatch(/web page/);
      shell = false;
      expect(await retryBundledEnginePlugins()).toBeNull();
      const recovered = await ensureEnginePluginLibrary();
      expect(recovered).not.toBe(broken);
      expect((await recovered.list()).map((entry) => entry.pluginGuid)).toEqual(["bundled-guid"]);
      expect(await ensureEnginePluginLibrary()).toBe(recovered);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("orders operations from separate calls while the bundled catalog stays unavailable", async () => {
    vi.stubGlobal("fetch", async () => new Response("unavailable", { status: 503 }));
    vi.resetModules();
    const { ensureEnginePluginLibrary, ENGINE_PLUGIN_LIBRARY_ROOT } = await import("./engine-plugin-library");
    const incoming = await archive("user-guid", "User Pack");
    const exportDialog = await ensureEnginePluginLibrary();
    const settingsPage = await ensureEnginePluginLibrary();
    const saved = templateFolders.get(ENGINE_PLUGIN_LIBRARY_ROOT)!;
    const writeText = saved.writeText.bind(saved);
    let reachCatalogWrite!: () => void;
    const catalogWriteReached = new Promise<void>((resolve) => { reachCatalogWrite = resolve; });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(saved, "writeText").mockImplementation(async (path, value) => {
      if (path === "catalog.json") {
        reachCatalogWrite();
        await held;
      }
      return writeText(path, value);
    });

    const importing = exportDialog.import(incoming);
    await catalogWriteReached;
    const listing = settingsPage.list();
    await Promise.race([listing, new Promise((resolve) => setTimeout(resolve, 0))]);
    release();

    expect((await listing).map((entry) => entry.pluginGuid)).toEqual(["user-guid"]);
    expect(await importing).toMatchObject({ status: "imported" });
  });
});
