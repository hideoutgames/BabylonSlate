import { describe, expect, it, vi } from "vitest";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { readGoldenBinary, writeGoldenBinary } from "@haptic/test-kit";
import { decodeAssetDocument, encodeAssetDocument } from "./asset-document";
import { encodeHasset, readHassetHeader } from "./hasset";
import { decodeProjectZip, encodeProjectZip, readProjectTree } from "./hproject";
import { bytesEqual } from "./test-support/bytes";
import {
  createDefaultPluginSettings,
  encodePluginSettingsDocument,
} from "./plugin-settings";
import {
  applyPluginImport,
  exportPluginZip,
  inspectHplugin,
  planPluginImport,
  pluginFolderSlug,
  uniquePluginFolderName,
  installEnginePluginDefaults,
} from "./plugin-package";
import { unpackEnginePluginZip } from "./test-support/engine-plugins";
import { engineContentStorage } from "./test-support/engine-content-node";
import { ENGINE_CONTENT_PLUGIN_GUID } from "./engine-content";
import {
  discoverEnginePlugins,
  discoverProjectPlugins,
  writeProjectPlugin,
} from "./plugin-host";
import {
  STARTER_ACTOR_GUID,
  STARTER_CONTENT_PLUGIN_GUID,
  buildStarterContentFiles,
} from "./test-support/starter-content";

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const UPDATE = process.env.UPDATE_GOLDENS === "1";

/** Starter Content packed the way `apps/editor/vite-engine-plugins.ts` ships it. */
async function vitePackedStarterContent(): Promise<Uint8Array> {
  const files = await buildStarterContentFiles();
  const record: Record<string, Uint8Array> = {};
  for (const file of files) record[file.path] = file.data;
  record["plugin.json"] = new TextEncoder().encode(
    `${JSON.stringify({
      kind: "plugin",
      guid: STARTER_CONTENT_PLUGIN_GUID,
      name: "Starter Content",
      engineVersion: "0.0.0",
      version: 1,
    })}\n`,
  );
  return zipSync(record, {
    level: 6,
    mtime: new Date(1980, 0, 1, 12, 0, 0),
  });
}

async function projectStorage(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("plugins.hproject");
  return storage;
}

async function writeClass(
  storage: MemoryStorageAdapter,
  path: string,
  options: { guid: string; name: string },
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
        dependencies: [],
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

describe("exportPluginZip", () => {
  it("packs PluginSettings, assets, blobs, and a kind:plugin manifest", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    const descriptor = await writeProjectPlugin(storage, "pack", settings);
    await writeClass(storage, "plugins/pack/assets/Hero.class.hasset", {
      guid: "hero-1",
      name: "Hero",
    });
    await storage.mkdir("plugins/pack/assets/.blobs", true);
    await storage.writeBinary(
      "plugins/pack/assets/.blobs/deadbeef",
      new Uint8Array([9, 8, 7]),
    );

    const zip = await exportPluginZip(storage, descriptor);
    const files = decodeProjectZip(zip);
    const paths = files.map((file) => file.path).sort();
    expect(paths).toContain("plugin.json");
    expect(paths).toContain("pack.plugin.hasset");
    expect(paths).toContain("assets/Hero.class.hasset");
    expect(paths).toContain("assets/.blobs/deadbeef");
    expect(paths.some((path) => path.startsWith("plugins/"))).toBe(false);

    const manifest = JSON.parse(
      new TextDecoder().decode(files.find((file) => file.path === "plugin.json")!.data),
    ) as { kind: string; guid: string; name: string };
    expect(manifest.kind).toBe("plugin");
    expect(manifest.guid).toBe("pack-guid");
    expect(manifest.name).toBe("Pack");

    const inspected = await inspectHplugin(zip);
    expect(inspected.settings.pluginGuid).toBe("pack-guid");
    expect(inspected.settings.displayName).toBe("Pack");
  });

  it("round-trips directory ↔ zip identically for a packed plugin", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "00000000-0000-4000-8000-00000000plug",
      displayName: "Pack",
    });
    settings.version = "1.0.0";
    const descriptor = await writeProjectPlugin(storage, "pack", settings);
    await storage.writeBinary(
      "plugins/pack/assets/note.txt",
      new TextEncoder().encode("hello-plugin"),
    );
    const zip = await exportPluginZip(storage, descriptor);
    const fromZip = decodeProjectZip(zip);
    expect(bytesEqual(zip, encodeProjectZip(fromZip))).toBe(true);

    const relative = "__fixtures__/pack.hplugin.zip";
    if (UPDATE) {
      writeGoldenBinary(FIXTURE_DIR, relative, zip);
    }
    const golden = readGoldenBinary(FIXTURE_DIR, relative);
    expect(bytesEqual(zip, golden)).toBe(true);
    void descriptor;
  });
});

describe("importPluginZip", () => {
  async function replacementFixture() {
    const storage = await projectStorage();
    const settings = { ...createDefaultPluginSettings({ pluginGuid: "pack-guid", displayName: "Pack" }), version: "1" };
    await writeProjectPlugin(storage, "pack", settings);
    await storage.writeText("plugins/pack/assets/original.txt", "keep original");
    await storage.mkdir("plugins/pack/assets/empty", true);
    const files = [
      { path: "pack.plugin.hasset", data: await encodePluginSettingsDocument({ ...settings, version: "2" }) },
      { path: "assets/new.txt", data: new TextEncoder().encode("new content") },
    ];
    const incoming = await inspectHplugin(encodeProjectZip(files));
    const plan = { kind: "update" as const, folderName: "pack", existingGuid: "pack-guid" };
    return { storage, incoming, plan };
  }

  it.each(["staging", "replacement"])("preserves the installed plugin when a %s write fails", async (phase) => {
    const { storage, incoming, plan } = await replacementFixture();
    const original = await readProjectTree(storage, "plugins/pack");
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, data) => {
      if (path.endsWith("/assets/new.txt") && (phase === "staging" || path.startsWith("plugins/"))) {
        throw new Error("Disk full");
      }
      return write(path, data);
    });
    await expect(applyPluginImport(storage, incoming, plan)).rejects.toThrow("Disk full");
    expect(await readProjectTree(storage, "plugins/pack")).toEqual(original);
    expect((await storage.stat("plugins/pack/assets/empty")).isDir).toBe(true);
    expect((await discoverProjectPlugins(storage))[0]?.settings.version).toBe("1");
    expect((await storage.readdir(".")).map((entry) => entry.name)).toEqual(["plugins"]);
  });

  it.each([
    { entry: "a folder", path: ".git/config", outcome: "replaced" },
    { entry: "a submodule's pointer file", path: ".git", outcome: "replaced" },
    { entry: "a folder in another case", path: ".GIT/config", outcome: "replaced" },
    { entry: "a folder", path: ".git/config", outcome: "restored after a failure" },
  ])("keeps the installed plugin's own Git repository ($entry $path) when it is $outcome", async ({ path, outcome }) => {
    const { storage, incoming, plan } = await replacementFixture();
    await storage.mkdir(dirname(`plugins/pack/${path}`), true);
    await storage.writeText(`plugins/pack/${path}`, "repository");
    const write = storage.writeBinary.bind(storage);
    const failing = outcome !== "replaced";
    vi.spyOn(storage, "writeBinary").mockImplementation(async (target, data) => {
      if (failing && target === "plugins/pack/assets/new.txt") throw new Error("Disk full");
      return write(target, data);
    });
    const applied = applyPluginImport(storage, incoming, plan);
    if (failing) await expect(applied).rejects.toThrow("Disk full");
    else expect((await applied).settings.version).toBe("2");
    expect((await readProjectTree(storage, "plugins/pack")).map((file) => file.path.slice("plugins/pack/".length)).sort())
      .toEqual([path, failing ? "assets/original.txt" : "assets/new.txt", "pack.plugin.hasset"].sort());
    expect(await storage.readText(`plugins/pack/${path}`)).toBe("repository");
    expect(vi.mocked(storage.writeBinary).mock.calls.map(([target]) => target).filter((target) => /\/\.git(\/|$)/i.test(target))).toEqual([]);
  });

  it("refuses a picked file that is not an archive by name, as an iOS picker offers any file", async () => {
    await expect(inspectHplugin(new TextEncoder().encode("not a plugin"))).rejects.toThrow("Not a .hplugin: the file is not a plugin archive.");
  });

  it("retains a readable recovery copy if the filesystem also prevents restoration", async () => {
    const { storage, incoming, plan } = await replacementFixture();
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, data) => {
      if (path.startsWith("plugins/pack/")) throw new Error("Filesystem unavailable");
      return write(path, data);
    });
    const error = await applyPluginImport(storage, incoming, plan).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(AggregateError);
    const recovery = (error as Error).message.match(/recovery files remain at (.+)$/)?.[1];
    expect(recovery).toBeDefined();
    expect(await storage.readText(`${recovery}/original/assets/original.txt`)).toBe("keep original");
  });

  it.each([
    { folder: "folder", denied: "plugins/pack" },
    { folder: "folder with its own Git repository", denied: "plugins/pack/assets" },
  ])("fails an update when removal in its $folder is denied instead of mixing old and new files", async ({ denied }) => {
    const { storage, incoming, plan } = await replacementFixture();
    if (denied !== "plugins/pack") await storage.writeText("plugins/pack/.git", "gitdir: elsewhere");
    const remove = storage.remove.bind(storage);
    vi.spyOn(storage, "remove").mockImplementation(async (path) => {
      if (path === denied) throw new Error("Removal denied");
      return remove(path);
    });
    await expect(applyPluginImport(storage, incoming, plan)).rejects.toThrow("Plugin import failed");
    expect(await storage.readText("plugins/pack/assets/original.txt")).toBe("keep original");
    expect(await storage.exists("plugins/pack/assets/new.txt")).toBe(false);
    expect((await discoverProjectPlugins(storage))[0]?.settings.version).toBe("1");
  });

  it("puts back every original file, beside the untouched Git repository, when removal is denied partway", async () => {
    const { storage, incoming, plan } = await replacementFixture();
    await storage.writeText("plugins/pack/.git/config", "repository");
    const original = await readProjectTree(storage, "plugins/pack");
    const remove = storage.remove.bind(storage);
    let removed = 0;
    vi.spyOn(storage, "remove").mockImplementation(async (path) => {
      // The first of the plugin's entries goes; every later removal in the plugin is refused.
      if (path.startsWith("plugins/pack/") && removed++ > 0) throw new Error("Removal denied");
      return remove(path);
    });
    const error = await applyPluginImport(storage, incoming, plan).catch((error: unknown) => error);
    expect(removed).toBeGreaterThan(1);
    const recovery = (error as Error).message.match(/recovery files remain at (.+)$/)?.[1];
    expect(recovery).toBeDefined();
    expect((await readProjectTree(storage, `${recovery}/original`)).map((file) => file.path.slice(`${recovery}/original/`.length)).sort())
      .toEqual(["assets/original.txt", "pack.plugin.hasset"]);
    expect(await readProjectTree(storage, "plugins/pack")).toEqual(original);
    expect((await discoverProjectPlugins(storage))[0]?.settings.version).toBe("1");
  });

  it("never writes an imported Git entry into the plugin's folder", async () => {
    const { storage, incoming, plan } = await replacementFixture();
    await storage.writeText("plugins/pack/.git/config", "repository");
    const withGit = { ...incoming, files: [...incoming.files, { path: ".git/config", data: new TextEncoder().encode("imported") }] };
    expect((await applyPluginImport(storage, withGit, plan)).settings.version).toBe("2");
    expect(await storage.readText("plugins/pack/.git/config")).toBe("repository");
  });

  it("accepts standard ZIP directory entries before replacing an installed plugin", async () => {
    const { storage, incoming, plan } = await replacementFixture();
    const archive = encodeProjectZip([
      { path: "wrapped/", data: new Uint8Array() },
      { path: "wrapped/assets/", data: new Uint8Array() },
      ...incoming.files.map((file) => ({ ...file, path: `wrapped/${file.path}` })),
    ]);
    const imported = await applyPluginImport(storage, await inspectHplugin(archive), plan);
    expect(imported.settings.version).toBe("2");
    expect(await storage.readText("plugins/pack/assets/new.txt")).toBe("new content");
    expect(await storage.exists("plugins/pack/assets/original.txt")).toBe(false);
  });

  it.each(["../outside.txt", "assets/../outside.txt", "/absolute.txt", "assets\\outside.txt", "assets/file.txt.", "assets/file.txt ", "assets/CON.txt"])("rejects unsafe or ambiguous archive entry %s", async (path) => {
    const { incoming } = await replacementFixture();
    await expect(inspectHplugin(encodeProjectZip([...incoming.files, { path, data: new Uint8Array([1]) }]))).rejects.toThrow("Invalid plugin path");
  });

  it.each([
    ["assets/new.txt", "assets/new.txt/child"],
    ["assets/Duplicate.txt", "assets/duplicate.txt"],
  ])("rejects conflicting file paths %s and %s", async (first, second) => {
    const { incoming } = await replacementFixture();
    const files = incoming.files.filter((file) => !file.path.startsWith("assets/"));
    files.push({ path: first, data: new Uint8Array([1]) }, { path: second, data: new Uint8Array([2]) });
    await expect(inspectHplugin(encodeProjectZip(files))).rejects.toThrow("Conflicting plugin path");
  });

  it("unpacks under plugins/<safeName>/ and keeps asset guids", async () => {
    const source = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "My Pack",
    });
    settings.version = "2.7";
    settings.engineVersion = "older-engine";
    const descriptor = await writeProjectPlugin(source, "my-pack", settings);
    await writeClass(source, "plugins/my-pack/assets/Hero.class.hasset", {
      guid: "hero-1",
      name: "Hero",
    });
    const zip = await exportPluginZip(source, descriptor);

    const dest = await projectStorage();
    const inspected = await inspectHplugin(zip);
    const plan = planPluginImport({
      incoming: inspected,
      existingPlugins: [],
      indexedAssets: [],
      existingFolderNames: [],
    });
    expect(plan.kind).toBe("install");
    const imported = await applyPluginImport(dest, inspected, plan);
    expect(imported.pluginGuid).toBe("pack-guid");
    expect(imported.settings.version).toBe("2.7");
    expect(imported.settings.engineVersion).toBe("older-engine");
    expect(imported.folderPath).toBe("plugins/my-pack");
    expect(await dest.exists("plugins/my-pack/my-pack.plugin.hasset")).toBe(
      true,
    );
    expect(await dest.exists("plugins/my-pack/assets/Hero.class.hasset")).toBe(
      true,
    );
    expect(await dest.exists("plugins/my-pack/plugin.json")).toBe(false);
    expect(
      readHassetHeader(
        await dest.readBinary("plugins/my-pack/assets/Hero.class.hasset"),
      ).guid,
    ).toBe("hero-1");
  });

  it("reports a Keep/Replace conflict for the same guid and version", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    settings.version = "1.2.0";
    const descriptor = await writeProjectPlugin(storage, "pack", settings);
    const zip = await exportPluginZip(storage, descriptor);
    const inspected = await inspectHplugin(zip);
    const existing = await discoverProjectPlugins(storage);
    const plan = planPluginImport({
      incoming: inspected,
      existingPlugins: existing,
      indexedAssets: [],
      existingFolderNames: ["pack"],
    });
    expect(plan).toMatchObject({
      kind: "conflict",
      existingGuid: "pack-guid",
      version: "1.2.0",
      folderName: "pack",
    });
  });

  it("installs an archive claiming the built-in Engine Content guid under a new guid", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({ pluginGuid: ENGINE_CONTENT_PLUGIN_GUID, displayName: "Engine Content" });
    const descriptor = await writeProjectPlugin(storage, "fake", settings);
    const inspected = await inspectHplugin(await exportPluginZip(storage, descriptor));
    const builtIn = (await discoverEnginePlugins(await engineContentStorage()))[0]!;
    const plan = planPluginImport({
      incoming: inspected,
      existingPlugins: [builtIn],
      indexedAssets: [],
      existingFolderNames: [builtIn.folderName],
      createGuid: () => "fresh-guid",
    });
    expect(plan).toMatchObject({ kind: "remap-plugin", previousGuid: ENGINE_CONTENT_PLUGIN_GUID, nextGuid: "fresh-guid" });
  });

  it("leaves a plugin's own Git repository out of its package, and ignores one inside a package", async () => {
    const storage = await projectStorage();
    const descriptor = await writeProjectPlugin(storage, "pack", createDefaultPluginSettings({ pluginGuid: "pack-guid", displayName: "Pack" }));
    const bytes = new TextEncoder().encode("private");
    for (const path of [".git/config", ".git/objects/ab/cd", "assets/lib/.git"]) {
      await storage.mkdir(dirname(`plugins/pack/${path}`), true);
      await storage.writeBinary(`plugins/pack/${path}`, bytes);
    }
    const packed = decodeProjectZip(await exportPluginZip(storage, descriptor));
    expect(packed.filter((file) => file.data.length === bytes.length).map((file) => file.path)).toEqual([]);

    // A folder that ignores case would take .GIT/hooks for the repository's own.
    const incoming = await inspectHplugin(encodeProjectZip([...packed, { path: ".gitignore", data: bytes }, { path: ".git/config", data: bytes }, { path: ".GIT/hooks/pre-commit", data: bytes }]));
    const target = await projectStorage();
    await applyPluginImport(target, incoming, { kind: "install", folderName: "pack" });
    expect((await target.readdir("plugins/pack")).map((entry) => entry.name).filter((name) => /^\.git$/i.test(name))).toEqual([]);
    expect(await target.exists("plugins/pack/.gitignore")).toBe(true);
  });

  it("leaves hidden files and private keys out of a plugin's package, unread, and keeps its content store", async () => {
    const storage = await projectStorage();
    const descriptor = await writeProjectPlugin(storage, "pack", createDefaultPluginSettings({ pluginGuid: "pack-guid", displayName: "Pack" }));
    const secret = [".env", ".env.local", ".npmrc", ".gitignore", ".DS_Store", "assets/.DS_Store", "assets/.blobs/.DS_Store", "assets/.blobs/.env", "assets/.blobs/id_rsa", "assets/.blobs/keys/server.pem", ".cache/token.txt", "keys/.blobs/token",
      "assets/lib/.blobs/token", "id_rsa", "keys/ID_ED25519", "keys/id_ed25519_sk", "keys/server.pem", "keys/server.KEY", "store.p12", "store.pfx", "App.mobileprovision"];
    // The marker keeps a content folder that holds nothing else.
    const own = ["assets/.blobs/deadbeef", "assets/empty/.haptic-folder", "assets/notes.env.txt", "assets/id_rsa.hasset", "keys/readme.md"];
    for (const path of [...secret, ...own]) {
      await storage.mkdir(dirname(`plugins/pack/${path}`), true);
      await storage.writeText(`plugins/pack/${path}`, "text");
    }
    const read = vi.spyOn(storage, "readBinary");
    const packed = decodeProjectZip(await exportPluginZip(storage, descriptor));
    expect(packed.map((file) => file.path).sort()).toEqual([...own, "pack.plugin.hasset", "plugin.json"].sort());
    const readPaths = read.mock.calls.map(([path]) => path);
    expect(secret.filter((path) => readPaths.some((readPath) => readPath.startsWith(`plugins/pack/${path}`)))).toEqual([]);
  });

  it("treats the same guid at a new version as an in-place update", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    settings.version = "1.0.0";
    await writeProjectPlugin(storage, "pack", settings);
    await writeClass(storage, "plugins/pack/assets/Hero.class.hasset", {
      guid: "hero-1",
      name: "Hero",
    });

    const incomingSettings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    incomingSettings.version = "1.1.0";
    const incomingStorage = await projectStorage();
    const incomingDescriptor = await writeProjectPlugin(
      incomingStorage,
      "pack",
      incomingSettings,
    );
    await writeClass(
      incomingStorage,
      "plugins/pack/assets/Hero.class.hasset",
      { guid: "hero-1", name: "Hero" },
    );
    const zip = await exportPluginZip(incomingStorage, incomingDescriptor);
    const inspected = await inspectHplugin(zip);
    const plan = planPluginImport({
      incoming: inspected,
      existingPlugins: await discoverProjectPlugins(storage),
      indexedAssets: [{ header: { guid: "hero-1" } }],
      existingFolderNames: ["pack"],
    });
    expect(plan.kind).toBe("update");
    const imported = await applyPluginImport(storage, inspected, plan);
    expect(imported.pluginGuid).toBe("pack-guid");
    expect(imported.settings.version).toBe("1.1.0");
    expect(imported.folderPath).toBe("plugins/pack");
    expect(
      readHassetHeader(
        await storage.readBinary("plugins/pack/assets/Hero.class.hasset"),
      ).guid,
    ).toBe("hero-1");
  });

  it("remaps PluginSettings guid when it collides with a different plugin", async () => {
    const storage = await projectStorage();
    await writeClass(storage, "assets/Taken.class.hasset", {
      guid: "shared-guid",
      name: "Taken",
    });

    const incomingStorage = await projectStorage();
    const incomingSettings = createDefaultPluginSettings({
      pluginGuid: "shared-guid",
      displayName: "Other Pack",
    });
    const incomingDescriptor = await writeProjectPlugin(
      incomingStorage,
      "other-pack",
      incomingSettings,
    );
    await writeClass(
      incomingStorage,
      "plugins/other-pack/assets/Other.class.hasset",
      { guid: "other-class", name: "Other" },
    );
    const zip = await exportPluginZip(incomingStorage, incomingDescriptor);
    const inspected = await inspectHplugin(zip);
    const plan = planPluginImport({
      incoming: inspected,
      existingPlugins: await discoverProjectPlugins(storage),
      indexedAssets: [{ header: { guid: "shared-guid" } }],
      existingFolderNames: [],
      createGuid: () => "remapped-guid",
    });
    expect(plan.kind).toBe("remap-plugin");
    if (plan.kind !== "remap-plugin") return;
    expect(plan.previousGuid).toBe("shared-guid");
    expect(plan.nextGuid).toBe("remapped-guid");
    const imported = await applyPluginImport(storage, inspected, plan);
    expect(imported.pluginGuid).toBe("remapped-guid");
    expect(imported.folderName).toBe("other-pack");
    expect(
      readHassetHeader(await storage.readBinary(imported.settingsPath)).guid,
    ).toBe("remapped-guid");
    expect(
      readHassetHeader(
        await storage.readBinary(
          "plugins/other-pack/assets/Other.class.hasset",
        ),
      ).guid,
    ).toBe("other-class");
  });

  it("gives a new plugin's assets that the project already has new guids, and keeps the guids of placeholders it fills", async () => {
    const storage = await projectStorage();
    await writeClass(storage, "assets/Taken.class.hasset", { guid: "tex-1", name: "Taken" });

    const incomingStorage = await projectStorage();
    const descriptor = await writeProjectPlugin(
      incomingStorage,
      "pack",
      createDefaultPluginSettings({ pluginGuid: "pack-guid", displayName: "Pack" }),
    );
    await incomingStorage.writeBinary("plugins/pack/assets/Hero.hasset", await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "tex-1", type: "Texture", name: "Hero", engineVersion: "0.0.0", version: 1, mode: "thin",
        dependencies: [], parentClass: null, payload: { usage: "pixelArt" },
      },
      chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1, 2, 3]) }],
    }));
    await incomingStorage.writeBinary("plugins/pack/assets/Hero.sprite.hasset", await encodeAssetDocument({
      type: "Sprite", name: "Hero", guid: "sprite-1", version: 1, payload: { textureGuid: "tex-1" },
    }, { dependencies: ["tex-1"] }));
    const inspected = await inspectHplugin(await exportPluginZip(incomingStorage, descriptor));
    const plan = planPluginImport({
      incoming: inspected,
      existingPlugins: [],
      // Project content still references the sprite and the plugin, so both are Unresolved placeholders.
      indexedAssets: [
        { header: { guid: "tex-1" } },
        { header: { guid: "sprite-1" }, placeholder: true },
        { header: { guid: "pack-guid" }, placeholder: true },
      ],
      existingFolderNames: [],
      createGuid: () => "tex-2",
    });
    expect(plan).toEqual({ kind: "install", folderName: "pack", assetGuids: { "tex-1": "tex-2" } });

    const imported = await applyPluginImport(storage, inspected, plan);
    expect(imported.pluginGuid).toBe("pack-guid");
    expect(readHassetHeader(await storage.readBinary("plugins/pack/assets/Hero.hasset")).guid).toBe("tex-2");
    const sprite = await storage.readBinary("plugins/pack/assets/Hero.sprite.hasset");
    expect(readHassetHeader(sprite)).toMatchObject({ guid: "sprite-1", dependencies: ["tex-2"], payload: { atlasTextures: ["tex-2"] } });
    expect((await decodeAssetDocument(sprite)).payload).toEqual({ textureGuid: "tex-2" });
    expect(readHassetHeader(await storage.readBinary("assets/Taken.class.hasset")).guid).toBe("tex-1");
  });
});

describe("replace conflict", () => {
  it("replaces the existing plugin folder when the caller confirms", async () => {
    const storage = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    await writeProjectPlugin(storage, "pack", settings);
    await writeClass(storage, "plugins/pack/assets/Old.class.hasset", {
      guid: "old-class",
      name: "Old",
    });

    const incomingStorage = await projectStorage();
    const incomingSettings = createDefaultPluginSettings({
      pluginGuid: "pack-guid",
      displayName: "Pack",
    });
    const incomingDescriptor = await writeProjectPlugin(
      incomingStorage,
      "pack",
      incomingSettings,
    );
    await writeClass(
      incomingStorage,
      "plugins/pack/assets/New.class.hasset",
      { guid: "new-class", name: "New" },
    );
    const zip = await exportPluginZip(incomingStorage, incomingDescriptor);
    const inspected = await inspectHplugin(zip);
    const imported = await applyPluginImport(storage, inspected, {
      kind: "conflict",
      existingGuid: "pack-guid",
      version: "1.0.0",
      folderName: "pack",
      replace: true,
    });
    expect(imported.pluginGuid).toBe("pack-guid");
    expect(await storage.exists("plugins/pack/assets/New.class.hasset")).toBe(
      true,
    );
    expect(await storage.exists("plugins/pack/assets/Old.class.hasset")).toBe(
      false,
    );
  });
});

describe("engine plugin archives", () => {
  it("inspects a fflate zip packed the same way as the Vite plugin", async () => {
    const zip = await vitePackedStarterContent();
    const inspected = await inspectHplugin(zip);
    expect(inspected.settings.pluginGuid).toBe(STARTER_CONTENT_PLUGIN_GUID);
  });
});

describe("installEnginePluginDefaults", () => {
  async function engineWithStarter() {
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await unpackEnginePluginZip(
      engine,
      await vitePackedStarterContent(),
      "starter-content",
    );
    return engine;
  }

  it("copies engine plugins into plugins/ with the same guids", async () => {
    const engine = await engineWithStarter();
    const project = await projectStorage();
    const installed = await installEnginePluginDefaults(project, engine);
    expect(installed.map((plugin) => plugin.pluginGuid)).toEqual([
      STARTER_CONTENT_PLUGIN_GUID,
    ]);
    expect(installed[0]!.source).toBe("project");
    expect(installed[0]!.readOnly).toBe(false);
    expect(installed[0]!.folderPath).toBe("plugins/starter-content");
    expect(
      await project.exists(
        "plugins/starter-content/assets/StarterActor.class.hasset",
      ),
    ).toBe(true);
    expect(
      readHassetHeader(
        await project.readBinary(
          "plugins/starter-content/assets/StarterActor.class.hasset",
        ),
      ).guid,
    ).toBe(STARTER_ACTOR_GUID);
  });

  it("never copies built-in Engine Content into the project", async () => {
    const engine = await engineContentStorage();
    await unpackEnginePluginZip(engine, await vitePackedStarterContent(), "starter-content");
    const project = await projectStorage();
    const installed = await installEnginePluginDefaults(project, engine);
    expect(installed.map((plugin) => plugin.pluginGuid)).toEqual([STARTER_CONTENT_PLUGIN_GUID]);
    expect(await project.exists("plugins/engine-content")).toBe(false);
  });

  it("skips a guid the project already has", async () => {
    const engine = await engineWithStarter();
    const project = await projectStorage();
    const settings = createDefaultPluginSettings({
      pluginGuid: STARTER_CONTENT_PLUGIN_GUID,
      displayName: "Mine",
    });
    await writeProjectPlugin(project, "mine", settings);
    await installEnginePluginDefaults(project, engine);
    const discovered = await discoverProjectPlugins(project);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]!.folderName).toBe("mine");
    expect(discovered[0]!.settings.displayName).toBe("Mine");
    expect(
      await project.exists(
        "plugins/starter-content/assets/StarterActor.class.hasset",
      ),
    ).toBe(false);
  });

  it("is a no-op when the copy is already installed", async () => {
    const engine = await engineWithStarter();
    const project = await projectStorage();
    await installEnginePluginDefaults(project, engine);
    const second = await installEnginePluginDefaults(project, engine);
    expect(second).toEqual([]);
    expect(await discoverProjectPlugins(project)).toHaveLength(1);
  });

  it("preserves the engine library enabled default on the project copy", async () => {
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    const settings = createDefaultPluginSettings({
      pluginGuid: "aaaa0000-0000-4000-8000-000000000001",
      displayName: "On by Default",
    });
    settings.enabledByDefault = true;
    await engine.mkdir("on-by-default/assets", true);
    await engine.writeBinary(
      "on-by-default/on-by-default.plugin.hasset",
      await encodePluginSettingsDocument(settings),
    );
    const project = await projectStorage();
    const installed = await installEnginePluginDefaults(project, engine);
    expect(installed).toHaveLength(1);
    expect(installed[0]!.settings.enabledByDefault).toBe(true);
    const copied = await decodeAssetDocument(
      await project.readBinary(
        "plugins/on-by-default/on-by-default.plugin.hasset",
      ),
    );
    expect(copied.payload.enabledByDefault).toBe(true);
  });
});

describe("plugin folder names", () => {
  it("slugs display names and allocates unique folders", () => {
    expect(pluginFolderSlug("Starter Content")).toBe("starter-content");
    expect(pluginFolderSlug("  ")).toBe("plugin");
    expect(uniquePluginFolderName("Pack", [])).toBe("pack");
    expect(uniquePluginFolderName("Pack", ["pack"])).toBe("pack-1");
    expect(uniquePluginFolderName("Pack", ["pack", "pack-1"])).toBe("pack-2");
  });
});
