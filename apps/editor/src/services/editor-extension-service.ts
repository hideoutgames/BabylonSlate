import {
  classIdForAssetPath, ENGINE_VERSION, EXTENSION_GRAPH_PAYLOAD_KEY, extensionGeneratedGuid, isClassAssetType, isExtensionGraphAssetType, platformSymbols,
  type BuildPlatform, type ExtensionCompiledGraph, type ExtensionGameLibrary, type ExtensionLibraryAsset, type ProjectStorage,
} from "@haptic/core";
import {
  applyExtensionImport, compileExtensionGraph, createExtensionSettings, discoverEngineExtensions, normalizeExtensionGraphDocument,
  discoverProjectExtensions, encodeExtensionSettings, exportExtensionZip,
  EXTENSION_CODE_DIR, EXTENSION_MANIFEST_FILE, EXTENSION_SOURCE_MAX_BYTES, inspectHextension, isExtensionCodePath,
  isExtensionPackagePath, normalizeExtensionSettings, resolveExtensionFieldValues,
  planExtensionImport, readExtensionCodeFiles, resolveExtensionGraph, shadowEngineExtensions,
  uniqueExtensionFolderName, writeProjectExtension,
  type ExtensionCodeFile, type ExtensionDescriptor, type ExtensionSettings,
} from "@haptic/assets";
import {
  EditorExtensionHost, type EditorExtensionServices, type EditorExtensionCommandDescriptor, type ExtensionMenuContext,
  type ExtensionNodeBody, type ExtensionPropertyEditor,
} from "../lib/editor-extension-host";
import { extensionAssetTypeDiagnostics, extensionAssetTypes, type ExtensionAssetTypeDescriptor } from "../lib/extension-asset-types";
import { extensionGraphTypes, type ExtensionGraphTypeDescriptor } from "../lib/extension-graph-types";
import { extensionLibraryClasses } from "../lib/extension-generated-assets";
import { createExtensionPalettesApi, type ExtensionPaletteStore } from "../lib/extension-palettes-api";
import { isEngineClassId } from "../lib/class-asset-lookup";
import { linkExtensionModules } from "../lib/extension-modules";
import { resolvedExtensionSettings, type ExtensionSettingValues } from "../lib/extension-settings-ui";
import { compareTrustGateFindings, trustGateFindingKey, untrustedNodesMessage, type TrustGateFinding } from "./trust-gate";

/** Code file edits applied by one Save. */
export interface ExtensionFileChanges {
  /** Entry, game entry or `code/` files to create or replace. */
  write: readonly ExtensionCodeFile[];
  /** `code/` files to delete. */
  remove: readonly string[];
}

/** Enabled, valid gameplay (not Editor Only) packages of a resolved order, keeping its dependency order. */
export function gameplayExtensions(order: readonly ExtensionDescriptor[]): ExtensionDescriptor[] {
  return order.filter((entry) => !entry.invalid && !entry.settings.editorOnly);
}

/**
 * A graph asset's payload compiled for its library; throws `<path>: <Node>: <message>` on the first error, so Play,
 * Preview Build and packaging fail naming the asset and node.
 */
function compileLibraryGraph(
  asset: { path: string; name: string; guid: string },
  type: ExtensionAssetTypeDescriptor,
  payload: Record<string, unknown>,
): ExtensionCompiledGraph {
  if (!type.graph) throw new Error(`${asset.path}: its asset type ${type.title} names a graph type its extension does not declare.`);
  const graphType = type.graph;
  const document = normalizeExtensionGraphDocument(payload[EXTENSION_GRAPH_PAYLOAD_KEY], graphType);
  const { graph, diagnostics } = compileExtensionGraph(document, graphType, { guid: asset.guid, name: asset.name });
  const error = diagnostics.find((diagnostic) => diagnostic.severity === "error");
  if (error || !graph) {
    const node = error?.nodeId === undefined ? undefined : document.nodes.find((candidate) => candidate.id === error.nodeId);
    const title = node && (graphType.nodes.find((declared) => declared.id === node.type)?.displayName ?? node.type);
    throw new Error(`${asset.path}: ${title ? `${title}: ` : ""}${error?.message ?? "the graph did not compile."}`);
  }
  return graph;
}

/** Two enabled gameplay packages claiming one Library Name cannot both reach games. */
function duplicateLibraryDiagnostics(order: readonly ExtensionDescriptor[]): string[] {
  const owners = new Map<string, string[]>();
  for (const entry of gameplayExtensions(order)) {
    owners.set(entry.settings.libraryName, [...owners.get(entry.settings.libraryName) ?? [], entry.settings.displayName]);
  }
  return [...owners].filter(([, names]) => names.length > 1)
    .map(([library, names]) => `${names.map((name) => `"${name}"`).join(", ")} use the same Library Name, "${library}", so games cannot reach both. Change the Library Name of one of them.`);
}

/**
 * Classes and enums of an Editor Only package never mount; a class using an
 * engine class name is not generated; a class id another Class (a project or
 * plugin asset, or an earlier enabled extension's class) already uses is ambiguous.
 */
function extensionClassDiagnostics(
  order: readonly ExtensionDescriptor[],
  assets: readonly { path: string; type: string }[],
): string[] {
  const diagnostics = order.filter((entry) => !entry.invalid && entry.settings.editorOnly
    && (entry.settings.contributes.classes?.length || entry.settings.contributes.enums?.length))
    .map((entry) => `"${entry.settings.displayName}" is Editor Only, so its classes and enums do not appear. Turn off its Editor Only to use them.`);
  const classAssets = new Map<string, string>();
  for (const asset of assets) {
    // Generated roots (`extensionGeneratedPathPrefix`) hold the extensions' own classes, compared below.
    if (!isClassAssetType(asset.type) || asset.path.startsWith("extension-generated/")) continue;
    const classId = classIdForAssetPath(asset.path);
    if (!classAssets.has(classId)) classAssets.set(classId, asset.path);
  }
  const declaredBy = new Map<string, string>();
  for (const entry of gameplayExtensions(order)) {
    const name = entry.settings.displayName;
    for (const declared of entry.settings.contributes.classes ?? []) {
      if (isEngineClassId(declared.id)) {
        diagnostics.push(`"${name}" declares class "${declared.id}" with an engine class name, so it is not generated. Choose another id for it.`);
        continue;
      }
      const other = declaredBy.get(declared.id) ?? classAssets.get(declared.id);
      if (other) diagnostics.push(`"${name}" declares class "${declared.id}", which ${other} also uses. Rename one of them.`);
      else declaredBy.set(declared.id, name);
    }
  }
  return diagnostics;
}

export type ExtensionOverrides = Record<string, { enabled: boolean }>;

/** An extension that does not run (`EditorExtensionService.offExtensionWith`); `on` when its dependencies are why. */
export type OffExtension = { name: string; on: boolean };

export interface ExtensionSnapshot {
  entries: ExtensionDescriptor[];
  commands: EditorExtensionCommandDescriptor[];
  /** Asset types of the enabled packages, in dependency order. */
  assetTypes: ExtensionAssetTypeDescriptor[];
  /** Graph types of the enabled packages, in dependency order. */
  graphTypes: ExtensionGraphTypeDescriptor[];
  /** Changes whenever a registered property editor or node body changes. */
  uiRevision: number;
  diagnostics: string[];
  /** Whether this project's own Extensions may run on this computer (Workspace Trust). */
  trusted: boolean;
  /** Display names of enabled Project Extensions held back because the project is not trusted. */
  untrusted: string[];
  /**
   * Trust-gated nodes (Execute Script, Open URL, Extension nodes) that Play, Preview Build or packaging
   * refused because the project is not trusted, by node display name, each with its assets in name order.
   */
  untrustedNodes: TrustGateFinding[];
  /** Refusals so far, so the trust prompt can show again for each one. */
  trustRefusals: number;
}

/**
 * The Workspace Trust key of a project: the folder it is opened from and its
 * project GUID. A copy of a trusted project in another folder, or another
 * project placed in a trusted folder, has a different key and is not trusted.
 */
export function projectTrustKeyFor(folderId: string, projectGuid: string): string {
  return JSON.stringify([folderId, projectGuid]);
}

/** Why Play, Preview Build or export cannot link a project's gameplay Extensions. */
export function untrustedExtensionsMessage(names: readonly string[]): string {
  return `Project Extensions are not trusted on this computer, so ${names.join(", ")} cannot run. `
    + "Turn on Trust This Project in Project Settings > Project Extensions if you trust this project.";
}


export interface EditorExtensionWriteOptions {
  /** Project owner admission spans queued package operations and guest writes. */
  runAuthoringWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Replaces or removes a package's files once the asset writes that run are done, and before later ones (`AssetRegistry.withFolderWrite`). */
  betweenAssetWrites?: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Reads a package's files between asset writes (`AssetRegistry.withSettledFiles`). */
  withSettledFiles?: <T>(read: () => Promise<T>) => Promise<T>;
  /**
   * Mounts exactly these gameplay packages' `assets/` roots (dependencies first)
   * and unmounts every other extension root. Called when that set changes and
   * before a package's files are replaced or deleted.
   */
  syncContentRoots?: (extensions: readonly ExtensionDescriptor[]) => Promise<void>;
  /** Registers exactly these gameplay packages' graph nodes (`contributes.nodes`), replacing earlier ones. */
  syncNodes?: (extensions: readonly ExtensionDescriptor[]) => void;
}

/** A project lifetime owns code activation and the content roots of its gameplay packages. */
export class EditorExtensionService {
  private readonly storage: ProjectStorage;
  private engineStorage: ProjectStorage | null = null;
  private host: EditorExtensionHost;
  private overrides: ExtensionOverrides = {};
  private settingValues: ExtensionSettingValues = {};
  private listeners = new Set<() => void>();
  private state: ExtensionSnapshot = {
    entries: [], commands: [], assetTypes: [], graphTypes: [], uiRevision: 0, diagnostics: [], trusted: false, untrusted: [], untrustedNodes: [], trustRefusals: 0,
  };
  private fingerprint = "";
  /**
   * Workspace Trust for the open project: until it is trusted on this
   * computer, its own Extensions (`extensions/`) never run, in the editor, in
   * Play or in a package. Engine Extensions (bundled, or added to this
   * computer's library by its user) always may.
   */
  private trusted = false;
  /**
   * The trust-gated nodes' gate reads trust at the moment it checks: from this source (this computer's
   * Engine Settings as they are now, set by `EditorExtensionsRuntime`), not from the last refresh,
   * so a grant counts at once and a refresh queued earlier cannot carry stale trust past a revoke.
   */
  private trustSource: (() => boolean) | null = null;
  /** Set the moment trust is taken back, before the settings write and refresh that apply it. */
  private revoked = false;
  /** The trust key of a project this editor created in this session, which needs no prompt. */
  private createdTrustKey: string | null = null;
  /** Extensions active in the current host, which the fingerprint describes. */
  private started = new Set<string>();
  private mutation: Promise<unknown> = Promise.resolve();
  /** Closes the queue has not reached yet: a refresh ahead of one starts no further extension. */
  private closing = 0;
  private writeGuard: (path: string) => void = () => {};
  private paletteStore: ExtensionPaletteStore | null = null;
  private readonly services: EditorExtensionServices;
  private cleanupDiagnostics: string[] = [];
  private packageDiagnostics: string[] = [];
  private unsubscribeHost: () => void = () => {};
  /** The host's `uiRevision` when last published. */
  private hostUiRevision = 0;
  /** Enabled packages of the last refresh, dependencies first. */
  private order: ExtensionDescriptor[] = [];
  private readonly runAuthoringWrite: <T>(operation: () => Promise<T>) => Promise<T>;
  private readonly betweenAssetWrites: <T>(operation: () => Promise<T>) => Promise<T>;
  private readonly withSettledFiles: <T>(read: () => Promise<T>) => Promise<T>;
  private readonly syncRoots: (extensions: readonly ExtensionDescriptor[]) => Promise<void>;
  private readonly syncNodeDefinitions: (extensions: readonly ExtensionDescriptor[]) => void;
  /** The gameplay packages whose nodes were last registered. */
  private nodesKey = "[]";
  /** The gameplay packages whose roots were last synced. */
  private contentRootsKey = "[]";

  constructor(storage: ProjectStorage, services: EditorExtensionServices, options: EditorExtensionWriteOptions = {}) {
    this.storage = storage;
    this.runAuthoringWrite = options.runAuthoringWrite ?? (operation => operation());
    this.betweenAssetWrites = options.betweenAssetWrites ?? (operation => operation());
    this.withSettledFiles = options.withSettledFiles ?? (read => read());
    this.syncRoots = options.syncContentRoots ?? (async () => {});
    this.syncNodeDefinitions = options.syncNodes ?? (() => {});
    this.services = {
      ...services,
      assets: {
        ...services.assets,
        create: (path, document) => this.runAuthoringWrite(() => services.assets.create(path, document)),
        update: (path, document) => {
          this.writeGuard(path);
          return this.runAuthoringWrite(() => services.assets.update(path, document));
        },
      },
      code: {
        ...services.code,
        write: (path, source) => this.runAuthoringWrite(() => services.code.write(path, source)),
      },
      palettes: services.palettes ?? createExtensionPalettesApi(() => this.paletteStore),
    };
    this.host = this.createHost();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = (): ExtensionSnapshot => this.state;
  setEngineStorage(storage: ProjectStorage): void { this.engineStorage = storage; }
  setAssetWriteGuard(guard: (path: string) => void): void { this.writeGuard = guard; }
  /** The open project's palettes for `api.palettes` (`EditorExtensionsRuntime`); null while no project is open. */
  setPaletteStore(store: ExtensionPaletteStore | null): void { this.paletteStore = store; }

  private publish(next: Partial<ExtensionSnapshot>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutation.then(operation, operation);
    this.mutation = next.catch(() => undefined);
    return next;
  }
  private createHost(): EditorExtensionHost {
    const host = new EditorExtensionHost(this.services);
    // The previous host's components are gone, so the next publish changes uiRevision.
    this.hostUiRevision = -1;
    this.unsubscribeHost = host.subscribe(() => this.publishHostState());
    return host;
  }
  private publishHostState(entries = this.state.entries): void {
    // Each host counts its own UI changes, and a new host starts with none: any difference is a change.
    const uiRevision = this.host.uiRevision === this.hostUiRevision ? this.state.uiRevision : this.state.uiRevision + 1;
    this.hostUiRevision = this.host.uiRevision;
    this.publish({ entries, commands: this.host.listCommands(), uiRevision, diagnostics: [
      ...this.packageDiagnostics, ...this.cleanupDiagnostics, ...this.host.getDiagnostics().map((value) => value.message),
    ] });
  }
  /** Keeps the published lists (and their identity) while the enabled packages' types are unchanged. */
  private publishAssetTypes(order: readonly ExtensionDescriptor[]): void {
    const next = extensionAssetTypes(order);
    if (JSON.stringify(next) !== JSON.stringify(this.state.assetTypes)) this.state = { ...this.state, assetTypes: next };
    const graphTypes = extensionGraphTypes(order);
    if (JSON.stringify(graphTypes) !== JSON.stringify(this.state.graphTypes)) this.state = { ...this.state, graphTypes };
  }
  /** The property editor an active extension registered as `id`. */
  propertyEditor(extensionId: string, id: string): ExtensionPropertyEditor | undefined {
    return this.host.propertyEditor(extensionId, id);
  }
  /** The node body an active extension registered as `id`. */
  nodeBody(extensionId: string, id: string): ExtensionNodeBody | undefined {
    return this.host.nodeBody(extensionId, id);
  }
  private async resetHost(): Promise<void> {
    this.unsubscribeHost();
    await this.host.dispose();
    for (const diagnostic of this.host.getDiagnostics().filter((value) => value.phase === "dispose")) {
      const name = this.state.entries.find((entry) => entry.extensionGuid === diagnostic.extensionId)?.settings.displayName ?? diagnostic.extensionId;
      const message = `"${name}" did not clean up when it stopped: ${diagnostic.message.trim().replace(/\.$/, "")}. Reload the project if it misbehaves.`;
      this.cleanupDiagnostics.push(message);
      this.services.log?.(diagnostic.extensionId, message);
    }
    this.cleanupDiagnostics = this.cleanupDiagnostics.slice(-50);
    this.host = this.createHost();
    this.started = new Set();
  }
  private async syncContentRoots(extensions: readonly ExtensionDescriptor[]): Promise<void> {
    const gameplay = gameplayExtensions(extensions);
    // The generated root follows the manifest's classes, enums and asset types (pins name them) and its display name.
    const key = JSON.stringify(gameplay.map((entry) => [
      entry.extensionGuid, entry.source, entry.contentPath, entry.settings.displayName,
      entry.settings.contributes.classes ?? [], entry.settings.contributes.enums ?? [], entry.settings.contributes.assetTypes ?? [],
    ]));
    if (key === this.contentRootsKey) return;
    this.contentRootsKey = key;
    await this.syncRoots(gameplay);
  }
  private syncNodes(extensions: readonly ExtensionDescriptor[]): void {
    const gameplay = gameplayExtensions(extensions);
    const key = JSON.stringify(gameplay.map((entry) => [
      entry.extensionGuid, entry.settings.libraryName, entry.settings.displayName, entry.settings.contributes.nodes ?? [],
      // Class functions are nodes, and pins name the extension's own asset types and enums.
      entry.settings.contributes.classes ?? [], entry.settings.contributes.enums ?? [], entry.settings.contributes.assetTypes ?? [],
    ]));
    if (key === this.nodesKey) return;
    this.nodesKey = key;
    this.syncNodeDefinitions(gameplay);
  }
  /** Unmounts a package's root before its files are replaced or deleted. */
  private async releaseContentRoot(guid: string): Promise<void> {
    if (!this.order.some((entry) => entry.extensionGuid === guid && !entry.settings.editorOnly)) return;
    await this.syncContentRoots(this.order.filter((entry) => entry.extensionGuid !== guid));
  }
  private storageFor(entry: ExtensionDescriptor): ProjectStorage {
    const storage = entry.source === "engine" ? this.engineStorage : this.storage;
    if (!storage) throw new Error("Extension storage is unavailable.");
    return storage;
  }
  private entry(guid: string): ExtensionDescriptor {
    const entry = this.state.entries.find((value) => value.extensionGuid === guid);
    if (!entry) throw new Error("The Extension no longer exists.");
    return entry;
  }

  /** The open project's Workspace Trust key, or null with no folder open. */
  projectTrustKey(projectGuid: string): string | null {
    const folder = this.storage.getCurrentFolder();
    return folder ? projectTrustKeyFor(folder.id, projectGuid) : null;
  }
  /** Records that this editor just created the open project, so it is trusted without asking. */
  noteCreatedProject(projectGuid: string): void {
    this.createdTrustKey = this.projectTrustKey(projectGuid);
  }
  /** Whether `key` names a project this editor created in this session. */
  createdHere(key: string): boolean {
    return key === this.createdTrustKey;
  }
  /** Revoking trust in a project created in this session revokes it for good. */
  forgetCreatedProject(): void {
    this.createdTrustKey = null;
  }

  /** The source the trust-gated nodes' gate reads trust from; null falls back to the last refresh's. */
  setTrustSource(source: (() => boolean) | null): void {
    this.trustSource = source;
  }
  /** Takes trust back for trust-gated nodes at once: nothing passes the gate until `clearRevocation`. */
  revokeTrust(): void {
    this.revoked = true;
  }
  /** A grant the settings now record: the gate reads the source again. */
  clearRevocation(): void {
    this.revoked = false;
  }
  private trustedNow(): boolean {
    if (this.revoked) return false;
    return this.trustSource ? this.trustSource() : this.trusted;
  }

  /**
   * Workspace Trust for trust-gated nodes: Play, Simulate, Preview Build and packaging call this with
   * what their compiled scripts carry (Execute Script, Open URL, Extension nodes), right before those
   * scripts would run or ship. Untrusted, it throws `untrustedNodesMessage` and adds the findings to the
   * snapshot so the trust prompt can name them. Trusting the project (the next `refresh`) lifts it.
   */
  assertTrustGatedNodesAllowed(findings: readonly TrustGateFinding[]): void {
    if (findings.length === 0 || this.trustedNow()) return;
    const held = new Map(this.state.untrustedNodes.map((finding) => [trustGateFindingKey(finding), finding]));
    for (const finding of findings) {
      const key = trustGateFindingKey(finding);
      held.set(key, { ...finding, assets: [...new Set([...held.get(key)?.assets ?? [], ...finding.assets])] });
    }
    const untrustedNodes = [...held.values()].sort(compareTrustGateFindings)
      .map((finding) => ({ ...finding, assets: [...finding.assets].sort((a, b) => a.localeCompare(b)) }));
    this.publish({ untrustedNodes, trustRefusals: this.state.trustRefusals + 1 });
    throw new Error(untrustedNodesMessage(findings));
  }

  /**
   * Rediscovers packages and activates the enabled ones. `trusted` is the
   * open project's Workspace Trust; without it, Project Extensions are listed
   * but never run. It defaults to the value of the previous refresh.
   */
  refresh(overrides = this.overrides, trusted = this.trusted): Promise<void> {
    return this.serialize(() => this.refreshNow(overrides, trusted));
  }
  private async refreshNow(overrides: ExtensionOverrides, trusted = this.trusted): Promise<void> {
    this.overrides = { ...overrides };
    this.trusted = trusted;
    try {
      const entries = shadowEngineExtensions(
        await discoverProjectExtensions(this.storage),
        this.engineStorage ? await discoverEngineExtensions(this.engineStorage) : [],
      );
      const graph = resolveExtensionGraph(entries, ENGINE_VERSION, overrides);
      const diagnostics = [
        ...graph.diagnostics.map((value) => value.message),
        ...duplicateLibraryDiagnostics(graph.order),
        ...graph.order.filter((entry) => entry.settings.editorOnly && entry.settings.contributes.nodes?.length)
          .map((entry) => `"${entry.settings.displayName}" is Editor Only, so its graph nodes do not appear. Turn off its Editor Only to use them.`),
        ...extensionAssetTypeDiagnostics(graph.order),
        ...extensionClassDiagnostics(graph.order, await this.services.assets.list()),
      ];
      const modules: { entry: ExtensionDescriptor; files: ExtensionCodeFile[] }[] = [];
      for (const entry of graph.order) {
        try {
          modules.push({ entry, files: await readExtensionCodeFiles(this.storageFor(entry), entry.folderPath) });
        } catch (cause) {
          diagnostics.push(`"${entry.settings.displayName}" could not be read: ${(cause instanceof Error ? cause.message : String(cause)).trim().replace(/\.$/, "")}. Import the extension again.`);
        }
      }
      this.order = graph.order;
      this.syncNodes(graph.order);
      await this.syncContentRoots(graph.order);
      // Revoking trust stops every running Project Extension.
      const fingerprint = JSON.stringify([entries, modules, overrides, trusted]);
      if (fingerprint !== this.fingerprint) {
        await this.resetHost();
        this.fingerprint = fingerprint;
      }
      const untrusted: string[] = [];
      // Unchanged packages keep running; only those that did not start are retried.
      for (const { entry, files } of modules) {
        if (this.closing > 0) break;
        if (this.started.has(entry.extensionGuid)) continue;
        if (entry.source === "project" && !trusted) {
          untrusted.push(entry.settings.displayName);
          continue;
        }
        if (entry.settings.extensionDependencies.some((dependency) => !this.started.has(dependency.guid))) {
          diagnostics.push(`"${entry.settings.displayName}" did not start because an extension it needs did not start. Fix that extension first.`);
          continue;
        }
        if (await this.host.activate({
          id: entry.extensionGuid, label: entry.settings.displayName, entry: entry.settings.entryPoint, files,
          settings: resolvedExtensionSettings(entry, this.settingValues),
        })) this.started.add(entry.extensionGuid);
      }
      this.packageDiagnostics = diagnostics;
      this.publishAssetTypes(graph.order);
      this.state = { ...this.state, trusted, untrusted, ...(trusted ? { untrustedNodes: [] } : {}) };
      this.publishHostState(entries);
    } catch (cause) {
      await this.resetHost();
      this.fingerprint = "";
      this.order = [];
      this.syncNodes([]);
      await this.syncContentRoots([]).catch(() => undefined);
      this.packageDiagnostics = [String(cause)];
      this.publishAssetTypes([]);
      this.state = { ...this.state, trusted, untrusted: [], ...(trusted ? { untrustedNodes: [] } : {}) };
      this.publishHostState([]);
      throw cause;
    }
  }

  close(): Promise<void> {
    // At once, not when the queue reaches it: a closed project's trust never passes another check.
    this.trusted = false;
    this.revoked = false;
    // At once too: a refresh ahead in the queue may be waiting for an extension to start.
    this.closing += 1;
    void this.host.dispose();
    return this.serialize(async () => {
      this.closing -= 1;
      await this.resetHost();
      this.fingerprint = "";
      this.trusted = false;
      this.state = { ...this.state, trusted: false, untrusted: [], untrustedNodes: [] };
      this.overrides = {};
      this.cleanupDiagnostics = [];
      this.packageDiagnostics = [];
      this.order = [];
      this.syncNodes([]);
      await this.syncContentRoots([]);
      this.publishAssetTypes([]);
      this.publishHostState([]);
    });
  }

  create(name: string): Promise<ExtensionDescriptor> {
    return this.runAuthoringWrite(() => this.serialize(async () => {
      const existing = await discoverProjectExtensions(this.storage);
      const result = await writeProjectExtension(this.storage,
        uniqueExtensionFolderName(name, existing.map((entry) => entry.folderName)), createExtensionSettings(name));
      await this.refreshNow(this.overrides);
      return result;
    }));
  }

  /** The package's code files: its entries and everything under `code/`. */
  readFiles(guid: string): Promise<ExtensionCodeFile[]> {
    const entry = this.entry(guid);
    if (entry.invalid) throw new Error(entry.invalid);
    return readExtensionCodeFiles(this.storageFor(entry), entry.folderPath);
  }

  save(guid: string, settings: ExtensionSettings, changes: ExtensionFileChanges): Promise<void> {
    return this.runAuthoringWrite(() => this.serialize(async () => {
      const entry = this.entry(guid);
      if (entry.invalid) throw new Error(entry.invalid);
      if (entry.readOnly) throw new Error("Engine Extensions are read-only. Import a project copy to edit it.");
      if (settings.extensionGuid !== guid || settings.entryPoint !== entry.settings.entryPoint
        || settings.gameEntryPoint !== entry.settings.gameEntryPoint) {
        throw new Error("Extension identity and Entry Points cannot change while editing.");
      }
      const entries = new Set([entry.settings.entryPoint, entry.settings.gameEntryPoint]);
      const touched = [...new Set([...changes.write.map((file) => file.path), ...changes.remove])];
      const previous = new Map<string, string | null>();
      for (const path of touched) {
        if (!isExtensionCodePath(path)) throw new Error(`Extension code files are .ts, .tsx, .js or .jsx files outside assets/: ${path}`);
        const full = `${entry.folderPath}/${path}`;
        previous.set(path, await this.storage.exists(full) ? await this.storage.readText(full) : null);
      }
      // New files go in code/ so the package stays tidy; existing files keep their place.
      for (const file of changes.write) {
        if (previous.get(file.path) === null && !entries.has(file.path) && !file.path.startsWith(`${EXTENSION_CODE_DIR}/`)) {
          throw new Error(`New Extension code files go in ${EXTENSION_CODE_DIR}/: ${file.path}`);
        }
        if (new TextEncoder().encode(file.source).byteLength > EXTENSION_SOURCE_MAX_BYTES) {
          throw new Error(`Extension code file exceeds 1 MiB: ${file.path}`);
        }
      }
      if (changes.remove.some((path) => entries.has(path))) throw new Error("An Extension's entry files cannot be removed.");
      const gameEntryWritten = changes.write.some((file) => file.path === entry.settings.gameEntryPoint);
      if (!settings.editorOnly && !gameEntryWritten
        && !(await this.storage.exists(`${entry.folderPath}/${entry.settings.gameEntryPoint}`))) {
        throw new Error(`A gameplay Extension needs its game entry: ${entry.settings.gameEntryPoint}`);
      }
      const previousManifest = await this.storage.readBinary(entry.settingsPath);
      const authored = settings.version !== entry.settings.version || changes.remove.length > 0
        || changes.write.some((file) => previous.get(file.path) !== file.source);
      const normalized = normalizeExtensionSettings({ ...settings,
        engineVersion: authored ? ENGINE_VERSION : entry.settings.engineVersion,
        extensionDependencies: settings.extensionDependencies.map((dependency) => ({ ...dependency,
          version: authored ? this.state.entries.find((value) => value.extensionGuid === dependency.guid)?.settings.version ?? dependency.version : dependency.version,
        })),
      });
      try {
        // Removed first: on a disk that ignores case, a new file may be a removed one under another case.
        for (const path of changes.remove) {
          if (previous.get(path) !== null) await this.storage.remove(`${entry.folderPath}/${path}`);
        }
        for (const file of changes.write) {
          const full = `${entry.folderPath}/${file.path}`;
          await this.storage.mkdir(full.slice(0, full.lastIndexOf("/")), true);
          await this.storage.writeText(full, file.source);
        }
        await this.storage.writeBinary(entry.settingsPath, encodeExtensionSettings(normalized));
      } catch (cause) {
        // Every file is restored on its own, so one failed restore never leaves the others changed.
        const restoreFailures: string[] = [];
        const restore = async (path: string, operation: () => Promise<void>) => {
          try { await operation(); }
          catch (failure) { restoreFailures.push(`${path}: ${failure instanceof Error ? failure.message : String(failure)}`); }
        };
        for (const [path, source] of previous) {
          const full = `${entry.folderPath}/${path}`;
          await restore(path, async () => {
            if (source === null) { if (await this.storage.exists(full)) await this.storage.remove(full); }
            else await this.storage.writeText(full, source);
          });
        }
        await restore(EXTENSION_MANIFEST_FILE, async () => { await this.storage.writeBinary(entry.settingsPath, previousManifest); });
        if (restoreFailures.length === 0) throw cause;
        const message = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`${message} Some files could not be restored: ${restoreFailures.join("; ")}`, { cause });
      }
      this.fingerprint = "";
      await this.refreshNow(this.overrides);
    }));
  }

  /**
   * Links the game module of every enabled gameplay package, dependencies first,
   * reading current files so edits made in another editor are picked up, with
   * the platform directives of the platform the game is played or packaged for
   * (`editor` for Play). Each library carries the project's assets of its
   * gameplay asset types; `openContent` supplies an open tab's unsaved payload
   * for a path.
   */
  gameLibraries(
    target: { platform: BuildPlatform; editor: boolean },
    overrides: ExtensionOverrides = this.overrides,
    settingValues: ExtensionSettingValues = this.settingValues,
    openContent: (path: string) => Record<string, unknown> | undefined = () => undefined,
  ): Promise<ExtensionGameLibrary[]> {
    return this.serialize(async () => {
      const entries = shadowEngineExtensions(
        await discoverProjectExtensions(this.storage),
        this.engineStorage ? await discoverEngineExtensions(this.engineStorage) : [],
      );
      const order = resolveExtensionGraph(entries, ENGINE_VERSION, overrides).order;
      const duplicates = duplicateLibraryDiagnostics(order);
      if (duplicates.length > 0) throw new Error(duplicates.join("\n"));
      const libraries: ExtensionGameLibrary[] = [];
      const symbols = platformSymbols(target.platform, { editor: target.editor });
      const gameplay = gameplayExtensions(order);
      // Play, Preview Build and packages never link code the project's Workspace Trust holds back.
      const untrusted = this.trusted ? [] : gameplay.filter((entry) => entry.source === "project");
      if (untrusted.length > 0) throw new Error(untrustedExtensionsMessage(untrusted.map((entry) => entry.settings.displayName)));
      const listed = gameplay.some((entry) => entry.settings.contributes.assetTypes?.some((type) => !type.editorOnly))
        ? [...await this.services.assets.list()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        : [];
      for (const entry of gameplay) {
        try {
          const files = await readExtensionCodeFiles(this.storageFor(entry), entry.folderPath);
          libraries.push({
            extensionGuid: entry.extensionGuid,
            libraryName: entry.settings.libraryName,
            label: entry.settings.displayName,
            settings: resolvedExtensionSettings(entry, settingValues),
            assets: await this.libraryAssets(entry, listed, openContent),
            classes: extensionLibraryClasses(entry),
            bundle: await linkExtensionModules(files, entry.settings.gameEntryPoint, symbols, "game"),
          });
        } catch (cause) {
          throw new Error(`Extension ${entry.settings.displayName}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
        }
      }
      return libraries;
    });
  }

  /** The listed assets of the package's gameplay (not Editor Only) asset types, values resolved against their fields. */
  private async libraryAssets(
    entry: ExtensionDescriptor,
    listed: readonly { path: string; type: string; name: string; guid: string }[],
    openContent: (path: string) => Record<string, unknown> | undefined,
  ): Promise<ExtensionLibraryAsset[]> {
    const types = new Map(extensionAssetTypes([entry]).filter((type) => !type.editorOnly).map((type) => [type.type, type]));
    const assets: ExtensionLibraryAsset[] = [];
    for (const asset of listed) {
      const type = types.get(asset.type);
      if (!type) continue;
      let payload = openContent(asset.path);
      if (!payload) {
        try {
          payload = (await this.services.assets.read(asset.path)).payload;
        } catch (cause) {
          throw new Error(`${asset.path}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
        }
      }
      // Field values only: the graph payload key is never a field, so it never reaches `values`.
      const values = resolveExtensionFieldValues(type.fields, payload);
      assets.push({ guid: asset.guid, name: asset.name, type: type.id, values,
        ...(isExtensionGraphAssetType(type.type) ? { graph: compileLibraryGraph(asset, type, payload) } : {}) });
    }
    return assets;
  }

  /** Enabled gameplay packages of the last refresh, dependencies first. */
  getGameplayExtensions(): ExtensionDescriptor[] {
    return gameplayExtensions(this.order);
  }

  remove(guid: string): Promise<void> {
    return this.runAuthoringWrite(() => this.serialize(async () => {
      const entry = this.entry(guid);
      if (entry.readOnly || !entry.folderPath.startsWith("extensions/") || !isExtensionPackagePath(entry.folderPath)) {
        throw new Error("Only project Extensions can be deleted here.");
      }
      await this.resetHost();
      this.fingerprint = "";
      await this.releaseContentRoot(guid);
      try {
        await this.betweenAssetWrites(() => this.storage.remove(entry.folderPath));
      } catch (cause) {
        await this.refreshNow(this.overrides);
        throw cause;
      }
      const next = { ...this.overrides };
      delete next[guid];
      await this.refreshNow(next);
    }));
  }

  export(guid: string): Promise<Uint8Array> {
    return this.serialize(async () => {
      const entry = this.entry(guid);
      if (entry.invalid) throw new Error(entry.invalid);
      return this.withSettledFiles(() => exportExtensionZip(this.storageFor(entry), entry));
    });
  }

  import(bytes: Uint8Array, replace = false): Promise<{ status: "imported"; keptAssets: string[] } | { status: "conflict"; name: string }> {
    return this.runAuthoringWrite(() => this.serialize(async () => {
      const incoming = await inspectHextension(bytes);
      const existing = await discoverProjectExtensions(this.storage);
      const plan = planExtensionImport({ incoming, existingExtensions: existing,
        existingFolderNames: existing.map((entry) => entry.folderName), occupiedGuids: new Set(existing.map((entry) => entry.extensionGuid)) });
      // Every replacement of executable code is confirmed, including version changes.
      if ((plan.kind === "conflict" || plan.kind === "update") && !replace) {
        return { status: "conflict", name: incoming.settings.displayName };
      }
      await this.resetHost();
      this.fingerprint = "";
      if (plan.kind === "update" || plan.kind === "conflict") await this.releaseContentRoot(plan.existingGuid);
      let keptAssets: string[];
      try {
        ({ keptAssets } = await this.betweenAssetWrites(() => applyExtensionImport(this.storage, incoming, plan.kind === "conflict" ? { ...plan, replace: true } : plan)));
      } catch (cause) {
        await this.refreshNow(this.overrides);
        throw cause;
      }
      // Imports do not execute code until explicitly enabled, even when the archive default is on.
      this.overrides = { ...this.overrides, [incoming.settings.extensionGuid]: { enabled: false } };
      await this.refreshNow(this.overrides);
      return { status: "imported", keptAssets };
    }));
  }

  getOverrides(): ExtensionOverrides { return { ...this.overrides }; }

  /**
   * An installed extension that is not running and whose settings declare the Class `ref` names (by id or its generated
   * asset's guid) or the Enum with that guid; null when none does. `on`: it is turned on, but its dependencies keep it
   * from starting.
   */
  offExtensionWith(ref: string): OffExtension | null {
    const entry = this.state.entries.find(({ extensionGuid, settings: { contributes } }) =>
      !this.order.some((entry) => entry.extensionGuid === extensionGuid)
      && (contributes.classes?.some(({ id }) => id === ref || extensionGeneratedGuid(extensionGuid, "class", id) === ref)
        || contributes.enums?.some(({ id }) => extensionGeneratedGuid(extensionGuid, "enum", id) === ref)));
    return entry ? { name: entry.settings.displayName, on: this.overrides[entry.extensionGuid]?.enabled ?? entry.settings.enabledByDefault } : null;
  }

  /**
   * The project's stored settings values. Running extensions see their
   * resolved values through `api.settings`; nothing restarts.
   */
  setSettingValues(values: ExtensionSettingValues): void {
    this.settingValues = values;
    for (const entry of this.state.entries) {
      if (this.started.has(entry.extensionGuid)) this.host.updateSettings(entry.extensionGuid, resolvedExtensionSettings(entry, values));
    }
  }

  /**
   * Runs a command; resolves to the message it returned, if any. The queue only starts it: a command that waits, for a
   * file picker or a server, holds up neither Play nor closing the project, and stopping its extension stops it.
   */
  async run(extensionId: string, commandId: string, values: Readonly<Record<string, unknown>>, context: ExtensionMenuContext = {}): Promise<string | undefined> {
    const { result } = await this.serialize(async () => ({ result: this.host.run(extensionId, commandId, values, context) }));
    return result;
  }
}
