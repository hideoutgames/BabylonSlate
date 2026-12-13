import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AssetRegistry } from "./registry";
import { AccountedPayloadLoader, readAssetCatalog } from "./payload-loader";
import { createVfsBlobStore } from "./blob-store";
import { bytesEqual } from "./test-support/bytes";
import { discoverEnginePlugins, mountEnabledPlugins } from "./plugin-host";
import { normalizeFontPayload } from "./font-payload";
import { buildEngineContentFiles } from "./test-support/engine-content";
import { engineContentStorage } from "./test-support/engine-content-node";
import { ENGINE_CONTENT_PLUGIN_GUID, isBuiltInPlugin } from "./engine-content";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const PLUGIN_DIR = join(REPO_ROOT, "engine-plugins", "engine-content");
const UPDATE = process.env.UPDATE_GOLDENS === "1";

const readRepoFile = async (path: string) => new Uint8Array(readFileSync(join(REPO_ROOT, path)));
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Hand-checked against `engine-content/fonts`: name, Pixel Size, MSDF pair, source file. */
const EXPECTED = [
  { guid: "c0ffee00-0002-4000-8000-000000000101", name: "Onest", pixelSize: 0, msdf: true, source: "engine-content/fonts/Onest/Onest-Latin-Variable.woff2" },
  { guid: "c0ffee00-0002-4000-8000-000000000102", name: "Ark Pixel 12px Proportional", pixelSize: 12, msdf: false, source: "engine-content/fonts/ArkPixel/ark-pixel-12px-proportional-latin.woff2" },
  { guid: "c0ffee00-0002-4000-8000-000000000103", name: "Ark Pixel 12px Monospaced", pixelSize: 12, msdf: false, source: "engine-content/fonts/ArkPixel/ark-pixel-12px-monospaced-latin.woff2" },
  { guid: "c0ffee00-0002-4000-8000-000000000104", name: "Ark Pixel 10px Proportional", pixelSize: 10, msdf: false, source: "engine-content/fonts/ArkPixel/ark-pixel-10px-proportional-latin.woff2" },
  { guid: "c0ffee00-0002-4000-8000-000000000105", name: "Ark Pixel 10px Monospaced", pixelSize: 10, msdf: false, source: "engine-content/fonts/ArkPixel/ark-pixel-10px-monospaced-latin.woff2" },
];

const engineStorage = engineContentStorage;

describe("buildEngineContentFiles", () => {
  it("is a built-in engine plugin whose Fonts index from a read-only root with their families and Pixel Sizes", async () => {
    const storage = await engineStorage();
    const [plugin, ...others] = await discoverEnginePlugins(storage);
    expect(others).toEqual([]);
    expect(plugin!.pluginGuid).toBe(ENGINE_CONTENT_PLUGIN_GUID);
    expect(plugin!.settings.displayName).toBe("Engine Content");
    expect(isBuiltInPlugin(plugin!)).toBe(true);

    const registry = new AssetRegistry(storage);
    await mountEnabledPlugins(registry, [plugin!], { enabledGuids: new Set([plugin!.pluginGuid]), storageFor: () => storage });
    const fonts = registry.list({ type: "Font" }).map((asset) => {
      const payload = normalizeFontPayload(asset.header.payload, "");
      return { guid: asset.header.guid, name: asset.header.name, family: payload.family, pixelSize: payload.pixelSize, msdf: payload.representations.msdf, source: payload.representations.source };
    }).sort((a, b) => a.guid.localeCompare(b.guid));
    expect(fonts).toEqual(EXPECTED.map(({ guid, name, pixelSize, msdf }) => ({ guid, name, family: name, pixelSize, msdf, source: true })));
    // Attaching an atlas (what Generate MSDF Atlas does) is refused, naming the root as the Content Browser does.
    await expect(registry.importFile(`plugin:${plugin!.pluginGuid}`, "Fonts", "Onest-msdf.json", new TextEncoder().encode("{}"), {
      attachToGuid: EXPECTED[0]!.guid,
    })).rejects.toThrow(/^Engine Content is read-only\.$/);
  });

  it("keeps each Font's chunks as blobs holding the engine-content files' own bytes", async () => {
    const storage = await engineStorage();
    const loader = new AccountedPayloadLoader(storage, { blobs: createVfsBlobStore(storage, "engine-content/assets/.blobs") });
    for (const expected of EXPECTED) {
      const path = `engine-content/assets/Fonts/${expected.name}.hasset`;
      const { header, locator } = await readAssetCatalog(storage, path);
      const ids = header.chunks.map((chunk) => chunk.id).sort();
      expect(ids).toEqual(expected.msdf ? ["msdf-atlas", "msdf-atlas-png", "source"] : ["source"]);
      expect(header.chunks.every((chunk) => "blob" in chunk.locator)).toBe(true);
      const source = header.chunks.find((chunk) => chunk.id === "source")!;
      const sourceBytes = await readRepoFile(expected.source);
      expect(source.sha256).toBe(sha256(sourceBytes));
      expect(bytesEqual(await loader.loadChunk(locator, source), sourceBytes)).toBe(true);
    }
  });

  it("matches the committed engine-plugins/engine-content directory", async () => {
    const files = await buildEngineContentFiles(readRepoFile);
    if (UPDATE) {
      rmSync(PLUGIN_DIR, { recursive: true, force: true });
      for (const file of files) {
        const path = join(PLUGIN_DIR, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.data);
      }
    }
    expect(existsSync(PLUGIN_DIR)).toBe(true);
    const committed = readdirSync(PLUGIN_DIR, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(PLUGIN_DIR, join(entry.parentPath, entry.name)).split("\\").join("/"))
      .sort();
    expect(committed).toEqual(files.map((file) => file.path).sort());
    for (const file of files) {
      expect(bytesEqual(new Uint8Array(readFileSync(join(PLUGIN_DIR, file.path))), file.data), file.path).toBe(true);
    }
  });
});
