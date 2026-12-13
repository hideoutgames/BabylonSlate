import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssetRegistry, discoverEnginePlugins } from "@haptic/assets";
import { STARTER_CONTENT_PLUGIN_GUID, buildStarterContentFiles } from "@haptic/assets/test-support/starter-content";
import type { HttpStorageCatalog } from "@haptic/vfs";
import { enginePluginsVitePlugin } from "../../vite-engine-plugins";

/** A fresh module, so no catalog an earlier test loaded is cached. */
async function freshEnginePlugins() {
  vi.resetModules();
  return import("./engine-plugins");
}

/** Packs Starter Content the way the editor build does; resolves the public folder. */
async function packStarterContent(directory: string): Promise<string> {
  const sourceDir = join(directory, "source"), publicDir = join(directory, "public");
  for (const file of await buildStarterContentFiles()) {
    const destination = join(sourceDir, "starter-content", file.path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, file.data);
  }
  await (enginePluginsVitePlugin({ sourceDir, publicDir }).configResolved as () => Promise<void>)();
  return publicDir;
}

describe("bundled catalog failures", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports a missing index with its reason instead of degrading silently", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fresh = await freshEnginePlugins();
    const listener = vi.fn();
    fresh.subscribeEnginePluginCatalogProblem(listener);
    const storage = await fresh.ensureEnginePluginStorage({ fetch: async () => new Response("missing", { status: 404 }), baseUrl: "/" });
    expect(await discoverEnginePlugins(storage)).toEqual([]);
    expect(fresh.isCachedEnginePluginStorage(storage)).toBe(false);
    expect(fresh.getEnginePluginCatalogProblem()).toBe("index 404");
    expect(listener).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalledExactlyOnceWith("Bundled engine plugins could not be loaded: index 404");
  });

  it("reports content an app shell answers with its HTML page, drops the catalog and loads it again on the next use", async () => {
    const directory = mkdtempSync(join(tmpdir(), "engine-catalog-shell-"));
    try {
      const publicDir = await packStarterContent(directory);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
      let shell = true;
      const requests: string[] = [];
      const fetchFn: typeof fetch = async (input) => {
        const file = String(input).split("engine-plugins/")[1]!;
        requests.push(file);
        if (shell && file !== "index.json") return new Response("<!doctype html><title>Haptic</title>", { headers: { "Content-Type": "text/html" } });
        return new Response(new Uint8Array(readFileSync(join(publicDir, file))));
      };
      const fresh = await freshEnginePlugins();
      const broken = await fresh.ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" });
      expect(fresh.isCachedEnginePluginStorage(broken)).toBe(true);
      // Discovery skips folders it cannot read; the failure is what tells the user.
      expect(await discoverEnginePlugins(broken)).toEqual([]);
      expect(fresh.getEnginePluginCatalogProblem()).toMatch(/web page instead of the content of starter-content\//);
      expect(consoleError).toHaveBeenCalledOnce();
      expect(fresh.isCachedEnginePluginStorage(broken)).toBe(false);

      shell = false;
      const indexLoads = requests.filter((file) => file === "index.json").length;
      const recovered = await fresh.ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" });
      expect(recovered).not.toBe(broken);
      expect(requests.filter((file) => file === "index.json").length).toBe(indexLoads + 1);
      expect(fresh.getEnginePluginCatalogProblem()).toBeNull();
      expect((await discoverEnginePlugins(recovered)).map((entry) => entry.pluginGuid)).toEqual([STARTER_CONTENT_PLUGIN_GUID]);
      expect(fresh.isCachedEnginePluginStorage(recovered)).toBe(true);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});

describe("ensureEnginePluginStorage", () => {
  it("mounts bundled catalogs without downloading archives or unused document chunks", async () => {
    const directory = mkdtempSync(join(tmpdir(), "engine-catalog-"));
    try {
      const sourceDir = join(directory, "source"), publicDir = join(directory, "public");
      for (const file of await buildStarterContentFiles()) {
        const destination = join(sourceDir, "starter-content", file.path);
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, file.data);
      }
      const plugin = enginePluginsVitePlugin({ sourceDir, publicDir });
      await (plugin.configResolved as () => Promise<void>)();
      const index = JSON.parse(readFileSync(join(publicDir, "index.json"), "utf8")) as HttpStorageCatalog;
      const requests: string[] = [];
      const fetchFn: typeof fetch = async function (this: unknown, input) {
        expect(this).toBeUndefined();
        const file = String(input).split("engine-plugins/")[1]!;
        requests.push(file);
        return new Response(new Uint8Array(readFileSync(join(publicDir, file))));
      };
      const { ensureEnginePluginStorage } = await freshEnginePlugins();
      const storage = await ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" });
      expect(requests).toEqual(["index.json"]);
      const discovered = await discoverEnginePlugins(storage);
      expect(discovered.map(entry => entry.pluginGuid)).toEqual([STARTER_CONTENT_PLUGIN_GUID]);
      expect(discovered[0]).toMatchObject({ folderPath: "starter-content", readOnly: true });
      const registry = new AssetRegistry(storage);
      await registry.mountRoot({ id: "plugin", kind: "plugin", pathPrefix: "starter-content/assets", readOnly: true });
      const actor = index.files.find(file => file.path.endsWith("StarterActor.class.hasset"))!;
      const payloadFiles = actor.parts.filter(part => part.offset >= actor.parts[0]!.length + actor.parts[1]!.length).map(part => part.file);
      for (const file of payloadFiles) expect(requests).not.toContain(file);
      expect(requests.some(file => file.endsWith(".hplugin"))).toBe(false);
      expect(await storage.exists(actor.path)).toBe(true);
      const selected = registry.list().find(entry => entry.path === actor.path)!;
      expect((await registry.readAssetDocument(selected.header.guid)).guid).toBe(selected.header.guid);
      for (const file of payloadFiles) expect(requests).toContain(file);
      await expect(storage.writeBinary("starter-content/assets/hack", new Uint8Array([1]))).rejects.toThrow(/read-only/i);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it("returns empty storage when the index is missing", async () => {
    const { ensureEnginePluginStorage } = await freshEnginePlugins();
    const storage = await ensureEnginePluginStorage({ fetch: async () => new Response("missing", { status: 404 }), baseUrl: "/" });
    expect(await discoverEnginePlugins(storage)).toEqual([]);
  });

  it("keeps a successfully loaded catalog that lists no plugins instead of fetching it again", async () => {
    const { ensureEnginePluginStorage } = await freshEnginePlugins();
    let indexRequests = 0;
    const fetchFn: typeof fetch = async () => {
      indexRequests++;
      return new Response(JSON.stringify({ version: 1, files: [], plugins: [] }));
    };
    const first = await ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" });
    expect(await ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" })).toBe(first);
    expect(indexRequests).toBe(1);
  });

  it("shares the first index load between concurrent callers", async () => {
    const fresh = await freshEnginePlugins();
    let indexRequests = 0;
    const fetchFn: typeof fetch = async () => {
      indexRequests++;
      return new Response(JSON.stringify({ version: 1, files: [], plugins: [] }));
    };
    const [first, second] = await Promise.all([
      fresh.ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" }),
      fresh.ensureEnginePluginStorage({ fetch: fetchFn, baseUrl: "/" }),
    ]);
    expect(indexRequests).toBe(1);
    expect(second).toBe(first);
    expect(fresh.isCachedEnginePluginStorage(first)).toBe(true);
  });
});
