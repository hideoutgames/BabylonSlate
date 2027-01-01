import { ENGINE_VERSION, isStorageNotFound, type ProjectStorage } from "@haptic/core";
import { DOCUMENT_CHUNK_ID } from "./asset-document";
import { AccountedPayloadLoader, readAssetCatalog, validateAssetSourceLocator, type AssetCatalogRead } from "./payload-loader";
import { createVfsBlobStore } from "./blob-store";
import { ASSETS_DIR, PLUGINS_DIR } from "./hproject";
import { contentRootBlobFolder, pluginContentRoot } from "./content-root";
import {
  encodePluginSettingsDocument,
  normalizePluginSettings,
  PLUGIN_FILE_SUFFIX,
  PLUGIN_SETTINGS_TYPE,
  type PluginSettingsPayload,
} from "./plugin-settings";
import type { AssetRegistry } from "./registry";
import { BUILT_IN_PLUGIN_GUIDS, isBuiltInPlugin } from "./engine-content";

export type PluginSource = "project" | "engine";

export type PluginDiagnosticCode =
  | "plugin.cycle"
  | "plugin.unsatisfiable"
  | "plugin.dependency_blocked"
  | "plugin.missing"
  | "plugin.engine_unsatisfiable";

export interface PluginDiagnostic {
  code: PluginDiagnosticCode;
  severity: "warning" | "error";
  message: string;
  pluginGuid?: string;
  plugins?: string[];
  dependencyGuid?: string;
  recordedVersion?: string;
  foundVersion?: string;
}

export interface PluginDescriptor {
  pluginGuid: string;
  folderName: string;
  folderPath: string;
  settingsPath: string;
  contentPath: string;
  source: PluginSource;
  readOnly: boolean;
  settings: PluginSettingsPayload;
}

export type PluginGraphInput = Pick<
  PluginDescriptor,
  "pluginGuid" | "settings"
>;

/** What the messages call a package: a plugin, or an extension (`resolveExtensionGraph`). */
export type PluginGraphNoun = "plugin" | "extension";

/** A package as a message names it: its display name, quoted. */
function packageName(plugin: PluginGraphInput): string {
  return `"${plugin.settings.displayName}"`;
}

function pluginCompatibilityDiagnostics(
  plugin: PluginGraphInput,
  plugins: readonly PluginGraphInput[],
  engineVersion: string,
  noun: PluginGraphNoun,
): PluginDiagnostic[] {
  const diagnostics: PluginDiagnostic[] = [];
  if (engineVersion !== plugin.settings.engineVersion) {
    diagnostics.push({
      code: "plugin.engine_unsatisfiable",
      severity: "warning",
      pluginGuid: plugin.pluginGuid,
      recordedVersion: plugin.settings.engineVersion,
      foundVersion: engineVersion,
      message: `${packageName(plugin)} was made for engine ${plugin.settings.engineVersion || "Unknown"}, and this is engine ${engineVersion}. Check that the ${noun} still works.`,
    });
  }
  for (const dependency of plugin.settings.pluginDependencies) {
    const found = plugins.find((entry) => entry.pluginGuid === dependency.guid);
    if (!found || found.settings.version === dependency.version) continue;
    diagnostics.push({
      code: "plugin.unsatisfiable",
      severity: "warning",
      pluginGuid: plugin.pluginGuid,
      dependencyGuid: dependency.guid,
      recordedVersion: dependency.version,
      foundVersion: found.settings.version,
      message: `${packageName(plugin)} recorded version ${dependency.version || "Unknown"} of ${packageName(found)}, but version ${found.settings.version} is installed. Check that they still work together, then remove the dependency and add it again to record this version.`,
    });
  }
  return diagnostics;
}

/** Layer 3 (export preset) wins over project override over the plugin default. */
export function resolvePluginEnabled(
  enabledByDefault: boolean,
  projectOverride?: boolean,
  presetOverride?: boolean,
): boolean {
  if (presetOverride !== undefined) return presetOverride;
  if (projectOverride !== undefined) return projectOverride;
  return enabledByDefault;
}

/**
 * Whether a discovered plugin is enabled: built-in engine plugins (Engine Content) always are, whatever the
 * project or export preset says; any other follows `resolvePluginEnabled`.
 */
export function resolveDescriptorEnabled(
  plugin: { source: string; pluginGuid: string; settings: { enabledByDefault: boolean } },
  projectOverride?: boolean,
  presetOverride?: boolean,
): boolean {
  if (isBuiltInPlugin(plugin)) return true;
  return resolvePluginEnabled(plugin.settings.enabledByDefault, projectOverride, presetOverride);
}

async function findPluginSettings(
  storage: ProjectStorage,
  folderPath: string,
): Promise<AssetCatalogRead | null> {
  let entries;
  try {
    entries = await storage.readdir(folderPath);
  } catch {
    return null;
  }
  const files = entries.filter(
    (entry) => !entry.isDir && entry.name.endsWith(".hasset"),
  );
  const preferred = files.filter((entry) =>
    entry.name.endsWith(PLUGIN_FILE_SUFFIX),
  );
  const candidates = [
    ...preferred,
    ...files.filter((file) => !preferred.includes(file)),
  ];
  for (const file of candidates) {
    const path = `${folderPath}/${file.name}`;
    try {
      const catalog = await readAssetCatalog(storage, path);
      if (catalog.header.type === PLUGIN_SETTINGS_TYPE) return catalog;
    } catch {
      continue;
    }
  }
  return null;
}

async function describePluginFolder(
  storage: ProjectStorage,
  folderPath: string,
  source: PluginSource,
): Promise<PluginDescriptor | null> {
  // The discovery read is the catalog snapshot; the chunk read validates it again.
  const catalog = await findPluginSettings(storage, folderPath);
  if (!catalog) return null;
  const { header, locator } = catalog;
  const settingsPath = locator.path;
  const body = header.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID);
  const blobs = createVfsBlobStore(storage, contentRootBlobFolder({ pathPrefix: `${folderPath}/${ASSETS_DIR}` }));
  const payload = body
    ? JSON.parse(new TextDecoder().decode(await new AccountedPayloadLoader(storage, { blobs }).loadChunk(locator, body)))
    : header.payload;
  if (!body) await validateAssetSourceLocator(storage, locator);
  const settings = normalizePluginSettings(payload, {
    pluginGuid: header.guid,
    displayName: header.name,
  });
  const folderName = folderPath.includes("/")
    ? folderPath.slice(folderPath.lastIndexOf("/") + 1)
    : folderPath;
  return {
    pluginGuid: header.guid,
    folderName,
    folderPath,
    settingsPath,
    contentPath: `${folderPath}/${ASSETS_DIR}`,
    source,
    readOnly: source === "engine",
    settings,
  };
}

export async function discoverProjectPlugins(
  storage: ProjectStorage,
): Promise<PluginDescriptor[]> {
  let entries;
  try {
    entries = await storage.readdir(PLUGINS_DIR);
  } catch (error) {
    // Folder names chosen from this list must not collide with unseen plugins.
    if (isStorageNotFound(error)) return [];
    throw error;
  }
  const plugins: PluginDescriptor[] = [];
  for (const entry of entries) {
    if (!entry.isDir) continue;
    const described = await describePluginFolder(
      storage,
      `${PLUGINS_DIR}/${entry.name}`,
      "project",
    );
    if (described) plugins.push(described);
  }
  return plugins;
}

export async function discoverEnginePlugins(
  storage: ProjectStorage,
): Promise<PluginDescriptor[]> {
  let entries;
  try {
    entries = await storage.readdir(".");
  } catch {
    return [];
  }
  const plugins: PluginDescriptor[] = [];
  for (const entry of entries) {
    if (!entry.isDir) continue;
    const described = await describePluginFolder(storage, entry.name, "engine");
    if (described) plugins.push(described);
  }
  return plugins;
}

export async function writeProjectPlugin(
  storage: ProjectStorage,
  folderName: string,
  settings: PluginSettingsPayload,
): Promise<PluginDescriptor> {
  const folderPath = `${PLUGINS_DIR}/${folderName}`;
  await storage.mkdir(`${folderPath}/${ASSETS_DIR}`, true);
  const settingsPath = `${folderPath}/${folderName}${PLUGIN_FILE_SUFFIX}`;
  await storage.writeBinary(
    settingsPath,
    await encodePluginSettingsDocument(settings),
  );
  return {
    pluginGuid: settings.pluginGuid,
    folderName,
    folderPath,
    settingsPath,
    contentPath: `${folderPath}/${ASSETS_DIR}`,
    source: "project",
    readOnly: false,
    settings,
  };
}

/**
 * Project plugins with the same guid hide the bundled engine original, except a built-in one: a project folder
 * claiming a built-in guid is left out, so Engine Content is always the bundled copy.
 */
export function shadowEnginePlugins(
  projectPlugins: readonly PluginDescriptor[],
  enginePlugins: readonly PluginDescriptor[],
): PluginDescriptor[] {
  const projectGuids = new Set(
    projectPlugins.map((plugin) => plugin.pluginGuid),
  );
  return [
    ...enginePlugins.filter((plugin) => isBuiltInPlugin(plugin) || !projectGuids.has(plugin.pluginGuid)),
    ...projectPlugins.filter((plugin) => !BUILT_IN_PLUGIN_GUIDS.has(plugin.pluginGuid)),
  ];
}

/** `installed` also holds the ones that are off, so a dependency among them is said to be off rather than missing. */
export function resolvePluginGraph(
  plugins: readonly PluginGraphInput[],
  engineVersion: string = ENGINE_VERSION,
  noun: PluginGraphNoun = "plugin",
  installed: readonly PluginGraphInput[] = plugins,
): { order: PluginGraphInput[]; diagnostics: PluginDiagnostic[] } {
  const byGuid = new Map(plugins.map((plugin) => [plugin.pluginGuid, plugin]));
  const diagnostics: PluginDiagnostic[] = [];
  const blocked = new Set<string>();

  for (const plugin of plugins) {
    diagnostics.push(...pluginCompatibilityDiagnostics(plugin, plugins, engineVersion, noun));
    for (const dep of plugin.settings.pluginDependencies) {
      const found = byGuid.get(dep.guid);
      const off = found ? undefined : installed.find((entry) => entry.pluginGuid === dep.guid);
      if (off) {
        blocked.add(plugin.pluginGuid);
        diagnostics.push({
          code: "plugin.dependency_blocked",
          severity: "error",
          pluginGuid: plugin.pluginGuid,
          dependencyGuid: dep.guid,
          message: `${packageName(plugin)} needs ${packageName(off)}, which is off, so it stays off too. Turn on ${packageName(off)}, or remove the dependency from ${packageName(plugin)}.`,
        });
        continue;
      }
      if (!found) {
        blocked.add(plugin.pluginGuid);
        diagnostics.push({
          code: "plugin.missing",
          severity: "error",
          pluginGuid: plugin.pluginGuid,
          dependencyGuid: dep.guid,
          recordedVersion: dep.version,
          message: `${packageName(plugin)} needs a ${noun} that is not installed, so it stays off. Add that ${noun}, or remove the dependency from ${packageName(plugin)}.`,
        });
        continue;
      }
    }
  }

  // A plugin cannot load while any prerequisite is blocked, even if that
  // prerequisite's own version matches the recorded version.
  let blockedCount = -1;
  while (blockedCount !== blocked.size) {
    blockedCount = blocked.size;
    for (const plugin of plugins) {
      if (blocked.has(plugin.pluginGuid)) continue;
      const dependency = plugin.settings.pluginDependencies.find((dep) =>
        blocked.has(dep.guid),
      );
      if (!dependency) continue;
      blocked.add(plugin.pluginGuid);
      diagnostics.push({
        code: "plugin.dependency_blocked",
        severity: "error",
        pluginGuid: plugin.pluginGuid,
        dependencyGuid: dependency.guid,
        message: `${packageName(plugin)} needs ${byGuid.has(dependency.guid) ? packageName(byGuid.get(dependency.guid)!) : `a ${noun}`}, which cannot load, so it stays off too. Fix that ${noun} first.`,
      });
    }
  }

  const remaining = plugins.filter((plugin) => !blocked.has(plugin.pluginGuid));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const plugin of remaining) {
    inDegree.set(plugin.pluginGuid, 0);
    dependents.set(plugin.pluginGuid, []);
  }
  for (const plugin of remaining) {
    for (const dep of plugin.settings.pluginDependencies) {
      if (!inDegree.has(dep.guid)) continue;
      inDegree.set(
        plugin.pluginGuid,
        (inDegree.get(plugin.pluginGuid) ?? 0) + 1,
      );
      dependents.get(dep.guid)!.push(plugin.pluginGuid);
    }
  }

  const queue = remaining
    .filter((plugin) => (inDegree.get(plugin.pluginGuid) ?? 0) === 0)
    .map((plugin) => plugin.pluginGuid);
  const orderIds: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    orderIds.push(id);
    for (const next of dependents.get(id) ?? []) {
      const degree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }

  if (orderIds.length !== remaining.length) {
    const cycle = remaining
      .map((plugin) => plugin.pluginGuid)
      .filter((id) => !orderIds.includes(id));
    diagnostics.push({
      code: "plugin.cycle",
      severity: "error",
      plugins: cycle,
      message: `${cycle.map((id) => byGuid.has(id) ? packageName(byGuid.get(id)!) : `a ${noun}`).join(", ")} depend on each other in a loop, so they stay off. Remove one of the dependencies.`,
    });
  }

  const byId = new Map(remaining.map((plugin) => [plugin.pluginGuid, plugin]));
  return {
    order: orderIds.map((id) => byId.get(id)!),
    diagnostics,
  };
}

export async function mountEnabledPlugins(
  registry: AssetRegistry,
  plugins: readonly PluginDescriptor[],
  options: {
    enabledGuids: ReadonlySet<string>;
    storageFor?: (plugin: PluginDescriptor) => ProjectStorage | undefined;
  },
): Promise<void> {
  const { order } = resolvePluginGraph(
    plugins.filter((plugin) => options.enabledGuids.has(plugin.pluginGuid)),
  );
  const mountIds = new Set(
    order
      .filter((plugin) => options.enabledGuids.has(plugin.pluginGuid))
      .map((plugin) => plugin.pluginGuid),
  );
  for (const root of registry.listRoots()) {
    if (
      root.kind === "plugin" &&
      !mountIds.has(root.id.slice("plugin:".length))
    ) {
      registry.unmountRoot(root.id);
    }
  }
  for (const plugin of order) {
    const descriptor = plugins.find(
      (entry) => entry.pluginGuid === plugin.pluginGuid,
    );
    if (!descriptor || !mountIds.has(descriptor.pluginGuid)) {
      continue;
    }
    const rootId = `plugin:${descriptor.pluginGuid}`;
    if (registry.getRoot(rootId)) registry.unmountRoot(rootId);
    await registry.mountRoot(
      pluginContentRoot({
        id: rootId,
        label: descriptor.settings.displayName,
        pathPrefix: descriptor.contentPath,
        readOnly: descriptor.readOnly,
        storage: options.storageFor?.(descriptor),
      }),
    );
  }
}

export function indexUnresolvedPlaceholders(
  registry: AssetRegistry,
  options?: { expectedGuids?: readonly string[] },
): void {
  const missing = new Set(options?.expectedGuids ?? []);
  for (const asset of registry.list()) {
    if (asset.placeholder) continue;
    for (const dep of asset.header.dependencies) {
      const found = registry.getByGuid(dep);
      if (!found || found.placeholder) missing.add(dep);
    }
  }
  for (const guid of missing) {
    const found = registry.getByGuid(guid);
    if (found && !found.placeholder) continue;
    if (found?.placeholder) continue;
    registry.indexPlaceholder(guid);
  }
}
