import { ENGINE_VERSION, type ProjectStorage } from "@haptic/core";
import { decodeAssetDocument } from "./asset-document";
import { decodeHasset, encodeHasset, readHassetHeader, type HassetHeader } from "./hasset";
import {
  ASSETS_DIR,
  decodeProjectZip,
  encodeProjectZip,
  isGitRepositoryEntry,
  PLUGINS_DIR,
  PLUGIN_MANIFEST_FILE,
  readPackageTree,
  readProjectTree,
  withoutGitRepositoryData,
  writeProjectTree,
  type HprojectManifest,
  type ProjectTreeFile,
} from "./hproject";
import { stableStringify } from "./bytes";
import { newAssetGuid } from "./guid";
import { isZipArchive } from "./importers/zip-import";
import { BUILT_IN_PLUGIN_GUIDS, isBuiltInPlugin } from "./engine-content";
import { applyImportGuidRemap } from "./importers/guid-remap";
import type { ImportResult } from "./importers/types";
import { copyStorageTree } from "./storage-move";
import { isPortablePackagePath } from "./package-path";
import {
  discoverEnginePlugins,
  discoverProjectPlugins,
  type PluginDescriptor,
} from "./plugin-host";
import {
  encodePluginSettingsDocument,
  normalizePluginSettings,
  PLUGIN_FILE_SUFFIX,
  PLUGIN_SETTINGS_TYPE,
  type PluginSettingsPayload,
} from "./plugin-settings";

export function pluginFolderSlug(displayName: string): string {
  const slug = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "plugin";
}

export function uniquePluginFolderName(
  displayName: string,
  existingFolderNames: readonly string[],
): string {
  const base = pluginFolderSlug(displayName);
  const used = new Set(existingFolderNames.map((name) => name.toLowerCase()));
  if (!used.has(base)) return base;
  let index = 1;
  while (used.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export interface InspectedHplugin {
  manifest: HprojectManifest;
  settings: PluginSettingsPayload;
  settingsPath: string;
  files: ProjectTreeFile[];
}

/** Contained asset guids the project already uses, each with the new guid it is given. */
export type PluginAssetGuidRemap = Readonly<Record<string, string>>;

export type PluginImportPlan =
  | { kind: "install"; folderName: string; assetGuids?: PluginAssetGuidRemap }
  | { kind: "update"; folderName: string; existingGuid: string }
  | {
      kind: "conflict";
      folderName: string;
      existingGuid: string;
      version: string;
      replace?: boolean;
    }
  | {
      kind: "remap-plugin";
      folderName: string;
      previousGuid: string;
      nextGuid: string;
      assetGuids?: PluginAssetGuidRemap;
    };

function dirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

function stripPrefix(path: string, prefix: string): string {
  if (!prefix) return path;
  if (path === prefix) return "";
  if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length + 1);
  return path;
}

function isPluginManifestPath(path: string): boolean {
  return path === PLUGIN_MANIFEST_FILE || path.endsWith(`/${PLUGIN_MANIFEST_FILE}`);
}

function validatePluginPath(path: string): void {
  if (!isPortablePackagePath(path)) {
    throw new Error(`Invalid plugin path: ${path}`);
  }
}

/** Validate before writing, including portable collisions and explicit ZIP directories. */
function pluginFiles(files: readonly ProjectTreeFile[]): ProjectTreeFile[] {
  const result: ProjectTreeFile[] = [];
  const entries = new Map<string, "file" | "directory">();
  for (const file of files) {
    const directory = file.path.endsWith("/");
    const path = directory ? file.path.slice(0, -1) : file.path;
    validatePluginPath(path);
    const key = path.toLowerCase();
    const previous = entries.get(key);
    if (previous && (!directory || previous !== "directory")) {
      throw new Error(`Conflicting plugin path: ${path}`);
    }
    entries.set(key, directory ? "directory" : "file");
    if (!directory) result.push(file);
  }
  for (const path of entries.keys()) {
    const segments = path.split("/");
    for (let end = 1; end < segments.length; end++) {
      if (entries.get(segments.slice(0, end).join("/")) === "file") {
        throw new Error(`Conflicting plugin path: ${path}`);
      }
    }
  }
  return result;
}

function parseManifest(data: Uint8Array, fallback: HprojectManifest): HprojectManifest {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>;
    return {
      kind: "plugin",
      guid: typeof parsed.guid === "string" ? parsed.guid : fallback.guid,
      name: typeof parsed.name === "string" ? parsed.name : fallback.name,
      engineVersion:
        typeof parsed.engineVersion === "string"
          ? parsed.engineVersion
          : fallback.engineVersion,
      version: typeof parsed.version === "number" ? parsed.version : fallback.version,
    };
  } catch {
    return fallback;
  }
}

async function findPluginSettingsFile(
  files: readonly ProjectTreeFile[],
): Promise<ProjectTreeFile | null> {
  const hassets = files.filter((file) => file.path.endsWith(".hasset"));
  const preferred = hassets.filter((file) =>
    file.path.endsWith(PLUGIN_FILE_SUFFIX),
  );
  const candidates = [...preferred, ...hassets.filter((file) => !preferred.includes(file))];
  let best: ProjectTreeFile | null = null;
  for (const file of candidates) {
    try {
      const header = readHassetHeader(file.data);
      if (header.type !== PLUGIN_SETTINGS_TYPE) continue;
      if (!best || file.path.length < best.path.length) best = file;
    } catch {
      continue;
    }
  }
  return best;
}

export async function inspectHplugin(bytes: Uint8Array): Promise<InspectedHplugin> {
  // iOS pickers show every file; name a wrong pick rather than fail to unzip it.
  if (!isZipArchive(bytes)) throw new Error("Not a .hplugin: the file is not a plugin archive.");
  const zipFiles = pluginFiles(withoutGitRepositoryData(decodeProjectZip(bytes)));
  const settingsFile = await findPluginSettingsFile(zipFiles);
  if (!settingsFile) {
    throw new Error("Not a .hplugin: missing PluginSettings");
  }
  const document = await decodeAssetDocument(settingsFile.data);
  const settings = normalizePluginSettings(document.payload, {
    pluginGuid: document.guid,
    displayName: document.name,
  });
  const rootPrefix = dirname(settingsFile.path);
  const files = pluginFiles(zipFiles
    .filter((file) => !rootPrefix || file.path.startsWith(`${rootPrefix}/`))
    .filter((file) => !isPluginManifestPath(file.path))
    .map((file) => ({
      path: stripPrefix(file.path, rootPrefix),
      data: file.data,
    }))
    .filter((file) => file.path !== ""));
  const fallbackManifest: HprojectManifest = {
    kind: "plugin",
    guid: settings.pluginGuid,
    name: settings.displayName,
    engineVersion: ENGINE_VERSION,
    version: 1,
  };
  const manifestFile = zipFiles.find((file) => isPluginManifestPath(file.path));
  return {
    manifest: manifestFile
      ? parseManifest(manifestFile.data, fallbackManifest)
      : fallbackManifest,
    settings,
    settingsPath: stripPrefix(settingsFile.path, rootPrefix),
    files,
  };
}

export async function exportPluginZip(
  storage: ProjectStorage,
  descriptor: PluginDescriptor,
): Promise<Uint8Array> {
  const tree = await readPackageTree(storage, descriptor.folderPath);
  const files: ProjectTreeFile[] = tree
    .map((file) => ({
      path: stripPrefix(file.path, descriptor.folderPath),
      data: file.data,
    }))
    .filter((file) => file.path !== "" && !isPluginManifestPath(file.path));
  const manifest: HprojectManifest = {
    kind: "plugin",
    guid: descriptor.pluginGuid,
    name: descriptor.settings.displayName,
    engineVersion: ENGINE_VERSION,
    version: 1,
  };
  files.push({
    path: PLUGIN_MANIFEST_FILE,
    data: new TextEncoder().encode(stableStringify(manifest)),
  });
  return encodeProjectZip(files);
}

/** An indexed asset as `AssetRegistry.list()` returns it, reduced to what import planning reads. */
export interface PluginImportIndexedAsset {
  header: { guid: string };
  placeholder?: boolean;
}

/**
 * Plan a `.hplugin` import. A guid counts as taken when an existing plugin
 * or a real indexed asset has it. An Unresolved placeholder does not take its
 * guid: the incoming plugin may be what fills it.
 */
export function planPluginImport(options: {
  incoming: InspectedHplugin;
  existingPlugins: readonly PluginDescriptor[];
  indexedAssets: readonly PluginImportIndexedAsset[];
  existingFolderNames: readonly string[];
  createGuid?: () => string;
}): PluginImportPlan {
  const guid = options.incoming.settings.pluginGuid;
  // A built-in plugin's guid is never replaced or updated: an archive claiming it installs under a new guid.
  const existing = BUILT_IN_PLUGIN_GUIDS.has(guid) ? undefined : options.existingPlugins.find(
    (plugin) => plugin.pluginGuid === guid,
  );
  const newFolderName = () => uniquePluginFolderName(
    options.incoming.settings.displayName,
    options.existingFolderNames,
  );
  if (existing) {
    // An engine plugin's folder is not the project's: the copy that hides it gets a folder of its own.
    const folderName = existing.source === "project" ? existing.folderName : newFolderName();
    if (existing.settings.version === options.incoming.settings.version) {
      return {
        kind: "conflict",
        folderName,
        existingGuid: guid,
        version: existing.settings.version,
      };
    }
    return {
      kind: "update",
      folderName,
      existingGuid: guid,
    };
  }
  const folderName = newFolderName();
  const occupiedGuids = new Set([...BUILT_IN_PLUGIN_GUIDS, ...options.existingPlugins.map((plugin) => plugin.pluginGuid)]);
  for (const asset of options.indexedAssets) {
    if (!asset.placeholder) occupiedGuids.add(asset.header.guid);
  }
  const createGuid = options.createGuid ?? newAssetGuid;
  const assetGuids = containedGuidRemap(options.incoming, occupiedGuids, createGuid);
  const remapped = Object.keys(assetGuids).length > 0 ? { assetGuids } : {};
  if (occupiedGuids.has(guid)) {
    return {
      kind: "remap-plugin",
      folderName,
      previousGuid: guid,
      nextGuid: createGuid(),
      ...remapped,
    };
  }
  return { kind: "install", folderName, ...remapped };
}

/**
 * A new plugin's assets that share a guid with an asset the project already
 * has get new guids, so both stay indexed. An asset that fills a placeholder
 * keeps its guid, so its referrers resolve to it. An update keeps its ids:
 * they are the ids the plugin's previous version, and its users, already have.
 */
function containedGuidRemap(
  incoming: InspectedHplugin,
  occupiedGuids: ReadonlySet<string>,
  createGuid: () => string,
): Record<string, string> {
  const remap: Record<string, string> = {};
  for (const file of incoming.files) {
    if (!file.path.endsWith(".hasset") || file.path === incoming.settingsPath) continue;
    let guid: string;
    try {
      guid = readHassetHeader(file.data).guid;
    } catch {
      continue;
    }
    if (occupiedGuids.has(guid) && !Object.hasOwn(remap, guid)) remap[guid] = createGuid();
  }
  return remap;
}

const PACK_BLOBS_DIR = `${ASSETS_DIR}/.blobs`;

/**
 * Give the remapped assets their new guids and rewrite every reference to
 * them in the pack's assets (dependencies, payloads, documents), as a
 * `.hasset` import does.
 */
async function remapPluginAssetGuids(
  files: readonly ProjectTreeFile[],
  remap: PluginAssetGuidRemap,
): Promise<ProjectTreeFile[]> {
  const blobs = new Map<string, Uint8Array>();
  for (const file of files) {
    if (file.path.startsWith(`${PACK_BLOBS_DIR}/`)) blobs.set(file.path.slice(PACK_BLOBS_DIR.length + 1), file.data);
  }
  const readBlob = async (sha256: string) => {
    const data = blobs.get(sha256);
    if (!data) throw new Error(`Plugin blob ${sha256} is missing from the package`);
    return data;
  };
  const assets: Array<{ index: number; header: HassetHeader; result: ImportResult }> = [];
  for (const [index, file] of files.entries()) {
    if (!file.path.endsWith(".hasset")) continue;
    const decoded = await decodeHasset(file.data, readBlob);
    const { header } = decoded;
    assets.push({
      index,
      header,
      result: {
        type: header.type,
        name: header.name,
        guid: header.guid,
        version: header.version,
        dependencies: [...header.dependencies],
        requiredDependencies: header.requiredDependencies ? [...header.requiredDependencies] : undefined,
        classReferences: header.classReferences,
        requiredClassReferences: header.requiredClassReferences,
        parentClass: header.parentClass ?? null,
        payload: header.payload,
        chunks: header.chunks.map((entry) => ({ id: entry.id, kind: entry.kind, mime: entry.mime, data: decoded.chunks.get(entry.id)! })),
      },
    });
  }
  const remapped = applyImportGuidRemap(assets.map((asset) => asset.result), new Map(Object.entries(remap)));
  const out = [...files];
  const written = new Map<string, Uint8Array>();
  for (const [position, asset] of assets.entries()) {
    const result = remapped[position]!;
    const { chunks, ...header } = asset.header;
    void chunks;
    const data = await encodeHasset({
      header: {
        ...header,
        guid: result.guid,
        dependencies: result.dependencies,
        ...(result.requiredDependencies ? { requiredDependencies: result.requiredDependencies } : {}),
        ...(result.classReferences ? { classReferences: result.classReferences } : {}),
        ...(result.requiredClassReferences ? { requiredClassReferences: result.requiredClassReferences } : {}),
        payload: result.payload,
      },
      chunks: result.chunks,
      writeBlob: async (sha256, bytes) => {
        if (blobs.has(sha256)) return;
        blobs.set(sha256, bytes);
        written.set(sha256, bytes);
      },
    });
    out[asset.index] = { path: files[asset.index]!.path, data };
  }
  for (const [sha256, data] of written) out.push({ path: `${PACK_BLOBS_DIR}/${sha256}`, data });
  return out;
}

async function rewritePluginSettingsGuid(
  bytes: Uint8Array,
  nextGuid: string,
): Promise<Uint8Array> {
  const document = await decodeAssetDocument(bytes);
  const settings = normalizePluginSettings(document.payload, {
    pluginGuid: nextGuid,
    displayName: document.name,
  });
  return encodePluginSettingsDocument({ ...settings, pluginGuid: nextGuid });
}

async function cleanupImport(storage: ProjectStorage, folderPath: string): Promise<void> {
  try {
    await storage.remove(folderPath);
  } catch {
    // Cleanup must not obscure the operation's result. A retained recovery copy is safe.
  }
}

/** Removes an installed plugin's folder, or all in it but a Git repository of its own: an import has none to replace it. */
async function clearPluginFolder(storage: ProjectStorage, folderPath: string): Promise<void> {
  if (!(await storage.exists(folderPath))) return;
  const entries = await storage.readdir(folderPath);
  const own = entries.filter((entry) => !isGitRepositoryEntry(entry.name));
  if (own.length === entries.length) return storage.remove(folderPath);
  for (const entry of own) await storage.remove(`${folderPath}/${entry.name}`);
}

export async function applyPluginImport(
  storage: ProjectStorage,
  incoming: InspectedHplugin,
  plan: PluginImportPlan,
): Promise<PluginDescriptor> {
  const replace =
    plan.kind === "update" ||
    (plan.kind === "conflict" && plan.replace === true);
  if (plan.kind === "conflict" && !replace) {
    throw new Error("Plugin import conflict was not replaced");
  }
  const folderName = plan.folderName;
  validatePluginPath(folderName);
  if (folderName.includes("/")) throw new Error("Plugin folder must be a single name");
  let files = pluginFiles(incoming.files);
  if (!files.some((file) => file.path === incoming.settingsPath)) {
    throw new Error("Not a .hplugin: missing PluginSettings");
  }
  const assetGuids = plan.kind === "install" || plan.kind === "remap-plugin" ? plan.assetGuids : undefined;
  if (assetGuids && Object.keys(assetGuids).length > 0) files = await remapPluginAssetGuids(files, assetGuids);
  const folderPath = `${PLUGINS_DIR}/${folderName}`;
  const hadOriginal = await storage.exists(folderPath);
  if (hadOriginal && !replace) {
    throw new Error(`Plugin folder already exists: ${folderPath}`);
  }
  // Stage outside plugins/ so discovery cannot mistake recovery copies for plugins.
  const transaction = `.haptic-plugin-import-${newAssetGuid()}`;
  const staged = `${transaction}/incoming`;
  const backup = `${transaction}/original`;
  const remapGuid = plan.kind === "remap-plugin" ? plan.nextGuid : null;
  const out: ProjectTreeFile[] = [];
  for (const file of files) {
    let data = file.data;
    if (remapGuid && file.path === incoming.settingsPath) {
      data = await rewritePluginSettingsGuid(file.data, remapGuid);
    }
    out.push({ path: `${staged}/${file.path}`, data });
  }
  try {
    await storage.mkdir(`${staged}/${ASSETS_DIR}`, true);
    await writeProjectTree(storage, out);
    if (hadOriginal) await copyStorageTree(storage, folderPath, backup, storage, isGitRepositoryEntry);
  } catch (error) {
    await cleanupImport(storage, transaction);
    throw error;
  }
  try {
    if (hadOriginal) await clearPluginFolder(storage, folderPath);
    await copyStorageTree(storage, staged, folderPath, storage, isGitRepositoryEntry);
    const discovered = await discoverProjectPlugins(storage);
    const imported = discovered.find((plugin) => plugin.folderName === folderName);
    if (!imported) throw new Error(`Failed to import plugin into ${folderPath}`);
    await cleanupImport(storage, transaction);
    return imported;
  } catch (error) {
    const failures: unknown[] = [error];
    try {
      if (hadOriginal) {
        // A removal that stops partway still gets every original file back; the error then names the recovery copy.
        await clearPluginFolder(storage, folderPath).catch((clearError: unknown) => failures.push(clearError));
        await copyStorageTree(storage, backup, folderPath);
      } else if (await storage.exists(folderPath)) await storage.remove(folderPath);
    } catch (restoreError) {
      failures.push(restoreError);
    }
    if (failures.length > 1)
      throw new AggregateError(failures, `Plugin import failed; recovery files remain at ${transaction}`, { cause: error });
    await cleanupImport(storage, transaction);
    throw error;
  }
}

export async function installEnginePluginDefaults(
  projectStorage: ProjectStorage,
  engineStorage: ProjectStorage,
): Promise<PluginDescriptor[]> {
  const existing = await discoverProjectPlugins(projectStorage);
  const existingGuids = new Set(existing.map((plugin) => plugin.pluginGuid));
  const folderNames = existing.map((plugin) => plugin.folderName);
  const installed: PluginDescriptor[] = [];
  for (const plugin of await discoverEnginePlugins(engineStorage)) {
    // Built-in plugins are mounted from the app's bundle in every project and never copied into one.
    if (isBuiltInPlugin(plugin) || existingGuids.has(plugin.pluginGuid)) continue;
    const folderName = uniquePluginFolderName(plugin.folderName, folderNames);
    folderNames.push(folderName);
    const files = await readProjectTree(engineStorage, plugin.folderPath);
    const prefix = plugin.folderPath;
    const destRoot = `${PLUGINS_DIR}/${folderName}`;
    const remapped: ProjectTreeFile[] = [];
    for (const file of files) {
      const relative = stripPrefix(file.path, prefix);
      const path = relative ? `${destRoot}/${relative}` : destRoot;
      remapped.push({
        path,
        data: file.data,
      });
    }
    await writeProjectTree(projectStorage, remapped);
    existingGuids.add(plugin.pluginGuid);
    const described = (await discoverProjectPlugins(projectStorage)).find(
      (entry) => entry.pluginGuid === plugin.pluginGuid,
    );
    if (described) installed.push(described);
  }
  return installed;
}
