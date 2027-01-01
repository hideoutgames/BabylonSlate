import {
  CODE_ASSET_TYPE, SourceRevisionChangedError, isClassAssetType, areaEmissionTextureGuids, collisionTriangleMeshBytes, isFoliageChunkId, isLandscapeChunkId, nearestTextureFiltering, normalizeScene, normalizeSceneLayer,
  componentTextFont, prefabTemplateComponents, text2DEffectiveFontGuid, readTimelineClipSummaries, renderEffectsAssetGuids, sceneUsesProjectLut, text2DLayoutTexts, timelineClipSummaries,
  type CollisionTriangleMesh, type ProjectDocument, type SerializedActor, type SerializedComponent, type SerializedGraph, type SerializedScene, type TextFontMode,
} from "@haptic/core";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { documentValuesForRuntime, runtimeValueContextFromAssets, runtimeValueContextKey, RUNTIME_VALUE_CONTEXT_TYPES, type RuntimeValueContext } from "../lib/runtime-document-values";
import {
  AssetFormatVersionError, AssetLoadError, AUDIO_DEFAULT_SOURCE_CHUNK, FONT_FACETYPE_CHUNK_ID, FONT_MSDF_CHUNK_ID, FONT_MSDF_PNG_CHUNK_ID,
  collectFoliageChunksForPlay,
  collectLandscapeChunksForPlay,
  compileText2DFontStacks, complexCollisionModelGuids, cookComplexCollisionMesh, createDefaultMigrationRegistry, gltfGeometryDecodersReady, createLimiter, createReadAhead, currentAreaEmissionChunk, decodeAreaEmission, DOCUMENT_CHUNK_ID,
  installAssetBytes, installTextureSource,
  normalizeAudioPayload, normalizeFontPayload, normalizeModelPayload, normalizeSkeletonPayload, withSkeletonSockets,
  readCodeSource, registryAssetRepresentation, selectTextureChunk, type AssetLoadPriority, type AssetLoadScope, type AssetRegistry, type AssetSourceLocator,
  type AssetDependencyMetadata, type IndexedAsset, type ModelPayload, type RegistryLoadedAsset, sceneLayerPostProcessAssetGuids,
} from "@haptic/assets";
import { componentChunkKey, startupAssets, packedContentFromGame, packedPlayControls, packedSourceControls, type GameSourceContent, type PackedGameContent } from "@haptic/exporter";
import { editorBuildPlatform } from "@haptic/vfs";
import { measureText2DLayoutFonts, type SceneSourceAssets } from "@haptic/render";
import { spawnableLightsOfLoad } from "@haptic/render/spawnable-lights";
import type { ControlMessage, ScriptBundleEntry } from "@haptic/bridge";
import { isBlockingError, type Diagnostic } from "@haptic/scripting";
import { assetHeaderDependencyMetadata, classIdFromClassAsset } from "../lib/content-browser-helpers";
import { animGraphClipCatalog } from "../lib/anim-clip-catalog";
import { registryClassParentLookup } from "../lib/class-asset-lookup";
import { openCodeHeaderMeta } from "../lib/code-header";
import { instanceTemplatesForDocuments, syncSceneActorsFromPrefabs } from "../lib/prefab-instance-sync";
import {
  PLAY_MISSING_ASSET_CODE, PLAY_UNREADABLE_ASSET_CODE, PLAY_UNSUPPORTED_ASSET_FORMAT_CODE, PlayAssetPreparationError, PlayContentError, PlayScriptCompileError, PlaySourceError,
  describePlayAssetForMessage, describePlayAssetsForMessage,
  playRequiredAssetError, playRequiredAssetErrorOf, type PlayAssetFailure, type PlayAssetProblemContext,
} from "./play-asset-problems";
import { ownedActorsOfScene, ownedTimelineClipsOfScene } from "../lib/owned-actor-gets";
import { persistableDocumentContent } from "../lib/scene-layer-document";
import { deviceRenderSettings } from "../lib/device-render-settings";
import type { OpenDocument } from "./document-service";
import { trustGateFindings, untrustedNodesMessage, type TrustGateFinding } from "./trust-gate";
import { extensionNodesFingerprint } from "./extension-nodes";

export interface PlayDocumentOverride {
  readonly payload: Record<string, unknown>;
  readonly cacheKey: string;
  /** The working document's whole dependency metadata (references and Asset Registry package queries). */
  readonly metadata: AssetDependencyMetadata;
}

const documentIdentities = new WeakMap<object, number>();
let nextDocumentIdentity = 0;
/** Counts layout font measurements, one per acquisition, each kept under its own key in the merged sources. */
let layoutFontLoads = 0;

/**
 * Existing immutable working documents only: this never reads closed asset payloads. Each override's
 * payload and dependency metadata are derived when a preparation first reads them, so only the open
 * documents a closure reaches pay for it; the schema catalog they resolve against is built once.
 */
export function playDocumentOverrides(registry: AssetRegistry, documents: readonly OpenDocument[]): ReadonlyMap<string, PlayDocumentOverride> {
  const assets = registry.list();
  const byPath = new Map(assets.map(asset => [asset.path, asset]));
  const overrides = new Map<string, PlayDocumentOverride>();
  let schemas: IndexedAsset[] | undefined;
  // Schema metadata follows open Class/Structure documents as well as scene values.
  const schemaCatalog = (): IndexedAsset[] => {
    if (schemas) return schemas;
    const catalog = assets.map(asset => {
      const override = overrides.get(asset.header.guid);
      if (!override) return asset;
      // An open Code document is its source; what it declares is on its header.
      const payload = asset.header.type === CODE_ASSET_TYPE
        ? openCodeHeaderMeta(override.payload, assets, classIdFromClassAsset(asset)) ?? asset.header.payload
        : override.payload;
      return { ...asset, header: { ...asset.header, payload } };
    });
    for (const asset of catalog) {
      const override = overrides.get(asset.header.guid);
      if (override && asset.header.type === "Class") {
        asset.header.requiredVariableNames = assetHeaderDependencyMetadata(asset.header.type, override.payload, catalog, asset.header.parentClass).requiredVariableNames;
      }
    }
    return schemas = catalog;
  };
  for (const document of documents) {
    const asset = byPath.get(document.ref.path);
    const content = document.content;
    if (!asset || !content || document.ref.kind === "trace") continue;
    let identity = documentIdentities.get(content);
    if (identity === undefined) { identity = ++nextDocumentIdentity; documentIdentities.set(content, identity); }
    const { kind } = document.ref;
    const { type, parentClass } = asset.header;
    let payload: Record<string, unknown> | undefined;
    let metadata: AssetDependencyMetadata | undefined;
    overrides.set(asset.header.guid, {
      get payload() { return payload ??= persistableDocumentContent(kind, content) as Record<string, unknown>; },
      cacheKey: `working-document:${identity}`,
      get metadata() { return metadata ??= assetHeaderDependencyMetadata(type, this.payload, schemaCatalog(), parentClass); },
    });
  }
  return overrides;
}

type InstanceDocument = { actors: SerializedActor[] };

function isInstanceActor(actor: unknown): boolean {
  const row = actor as { classId?: unknown; components?: unknown } | null;
  return typeof row?.classId === "string" && Array.isArray(row.components);
}

/** A Scene or Scene Layer payload whose actors sync can read; anything else is left to its normalizer. */
function instanceDocument(type: string, payload: Record<string, unknown>): InstanceDocument | null {
  if (type !== "Scene" && type !== "SceneLayer") return null;
  const actors = payload.actors;
  return Array.isArray(actors) && actors.every(isInstanceActor) ? payload as unknown as InstanceDocument : null;
}

/** A Prefab asset's components as Play reads them: its working document, else its saved header. */
function playPrefabComponents(host: PlayAssetSourceHost, guid: string): SerializedComponent[] | undefined {
  const asset = host.registry.getByGuid(guid);
  const payload = host.documentOverrides?.get(guid)?.payload ?? (asset?.header.type === "Prefab" ? asset.header.payload : undefined);
  return payload ? prefabTemplateComponents(payload) : undefined;
}

/**
 * Brings the Class and Prefab instances of the Scenes and Scene Layers among `guids` up to their templates, as
 * the editor keeps open documents (`syncSceneActorsFromPrefabs`), so a closed document never plays the
 * components baked when it was last saved. Classes come from the documents this preparation read (working
 * documents included), Prefab assets from `playPrefabComponents`. Returns the guids whose payload changed.
 */
function syncPlayInstances(host: PlayAssetSourceHost, documents: Map<string, RegistryLoadedAsset>, guids: readonly string[]): string[] {
  const owners = guids.flatMap((guid) => {
    const value = documents.get(guid)!;
    const document = instanceDocument(value.document.type, value.document.payload);
    return document ? [{ guid, value, document }] : [];
  });
  if (owners.length === 0) return [];
  const classGraphs: Record<string, SerializedGraph> = {};
  for (const [guid, value] of documents) {
    const asset = isClassAssetType(value.document.type) ? host.registry.getByGuid(guid) : undefined;
    // Code has no components, and a Class built from it needs to know.
    if (asset) classGraphs[classIdFromClassAsset(asset)] = value.document.type === "Class" ? value.document.payload as unknown as SerializedGraph : { nodes: [], edges: [] };
  }
  const templates = instanceTemplatesForDocuments(owners.map(({ document }) => document), {
    classGraphs, parentOf: registryClassParentLookup(host.registry), prefabComponents: (guid) => playPrefabComponents(host, guid),
  });
  const changed: string[] = [];
  for (const { guid, value, document } of owners) {
    const synced = syncSceneActorsFromPrefabs(document, templates);
    if (synced === document) continue;
    documents.set(guid, { ...value, document: { ...value.document, payload: synced as unknown as Record<string, unknown> } });
    changed.push(guid);
  }
  return changed;
}

/**
 * The Prefab assets the instances of the closure's Scenes and Scene Layers were placed from, each with the
 * identity of the template Play synced them to: Prefabs stay out of the closure (their components are baked),
 * so their revisions would not otherwise key the prepared content.
 */
function playPrefabTemplateInputs(host: PlayAssetSourceHost, documents: ReadonlyMap<string, RegistryLoadedAsset>): Array<[string, string]> {
  const guids = new Set<string>();
  for (const value of documents.values()) {
    for (const actor of instanceDocument(value.document.type, value.document.payload)?.actors ?? []) {
      if (actor.prefabGuid) guids.add(actor.prefabGuid);
    }
  }
  return [...guids].sort().map((guid) => [guid,
    host.documentOverrides?.get(guid)?.cacheKey ?? host.registry.getByGuid(guid)?.locator?.revision ?? "none"]);
}

export interface PlayAssetSourceHost {
  registry: AssetRegistry;
  project: ProjectDocument;
  /** Fixed launch snapshots also used by subsequent streamed/demand acquisitions. */
  documentOverrides?: ReadonlyMap<string, PlayDocumentOverride>;
  createScope: (owner: string) => AssetLoadScope;
  /**
   * `compile` carries the breakpoint check and the graph debugger's execution probes (editor Play and
   * Simulation). Compiled scripts stay cached after a session ends, so they are keyed on this: a host
   * that compiles without them is never handed scripts that have them, nor the other way round.
   */
  traceExecution?: boolean;
  /**
   * `stored`: the stored documents preparation has read, by guid: the closure's and the default Save Game. The compile
   * holds a place in the loader, so it takes them from here and loads nothing through it.
   */
  compile: (required: ReadonlySet<string>, stored: ReadonlyMap<string, StoredPlayDocument>) =>
    Promise<{ bundles: ScriptBundleEntry[]; diagnostics: readonly Diagnostic[] }>;
  /**
   * The content checks of the closure's documents as Play hands them to the game (`contentDiagnostics`: Timeline
   * Clips and tracks, placed actors' values, stored Enum and Structure values) and its Behaviour Trees' checks, with
   * Play's translation context. Run at every acquisition, outside the compile's cache, which a tree edit and a Scene
   * edit outside its script keep; its errors stop Play as compile errors do. Omitted, nothing is checked.
   */
  checkContent?: (documents: readonly PlayContentDocument[], values: RuntimeValueContext) => Promise<readonly Diagnostic[]>;
  /**
   * The Play session's storage checks: each asset's revision as a closure walk last read it from storage.
   * A later acquisition of the session trusts one while the registry still indexes that revision, so a slot
   * reads storage only for assets new to the session or indexed anew since (a save, encode, bake or
   * foreground rescan). A retry trusts none. Omitted, every walk reads every catalog from storage.
   */
  verifiedRevisions?: Map<string, string>;
  /**
   * Workspace Trust for trust-gated nodes (`EditorExtensionService.assertTrustGatedNodesAllowed`):
   * called with what the compiled scripts carry (Execute Script, Open URL, Extension nodes) before
   * any acquisition (the startup set and every later slot) publishes them; it throws to refuse.
   * Omitted, every such script is refused, so a host cannot run one without deciding.
   */
  assertTrustGatedNodesAllowed?: (findings: readonly TrustGateFinding[]) => void;
  /**
   * The reverb the editor baked in memory for a Scene payload's geometry (`ProjectService.stagedSceneAudioReverb`),
   * for a Scene whose file holds no reverb chunk yet: opening a Scene bakes without writing its file.
   */
  stagedSceneReverb?: (guid: string, payload: Record<string, unknown>) => Uint8Array | null;
  /** Names an extension that is off for what it would have brought, so a missing Class says why (`PlayAssetProblemContext`). */
  offExtensionWith?: PlayAssetProblemContext["offExtensionWith"];
}

/** Refuses an acquisition's scripts that carry trust-gated nodes unless the host's Workspace Trust allows them. */
function checkTrustGatedNodes(host: PlayAssetSourceHost, scripts: readonly ScriptBundleEntry[]): void {
  const findings = trustGateFindings(scripts, (guid) => host.registry.getByGuid(guid)?.header.name);
  if (findings.length === 0) return;
  try {
    if (!host.assertTrustGatedNodesAllowed) throw new Error(untrustedNodesMessage(findings));
    host.assertTrustGatedNodesAllowed(findings);
  } catch (cause) {
    // The refusal leads to every node it is about.
    throw new PlaySourceError(cause instanceof Error ? cause.message : String(cause),
      scripts.flatMap(({ assetGuid, trustGatedNodes }) => (trustGatedNodes ?? []).map(({ nodeId }) => ({ assetGuid, nodeId }))), cause);
  }
}

/** A document as storage holds it: its asset type, schema version and payload. */
export type StoredPlayDocument = { type: string; version: number; payload: Record<string, unknown> };

/** A document of a Play closure as its content checks read it: the payload Play read (a working document's included). */
export type PlayContentDocument = { guid: string; type: string; name: string; path: string; payload: Record<string, unknown> };

const assetFormats = createDefaultMigrationRegistry();

/**
 * Resolve mutable catalogs before using their dependency edges for a cold load.
 * Play reads stored payloads without migrating them, so every required asset
 * not open as a working document must be at its type's current version.
 *
 * `referrers` records, for each id the walk discovers, the first asset that named it (roots have none), so a
 * failure can say what uses an asset Play cannot resolve. An id or Class that does not exist, or a stored format Play
 * cannot read, is collected and the walk goes on, so one failure reports all of them; an unreadable or changed
 * asset fails at once. Either way the failure is a `PlayRequiredAssetError`, built only then.
 */
async function currentRequiredPlayAssets(host: PlayAssetSourceHost, roots: readonly string[], signal: AbortSignal,
  known?: ReadonlyMap<string, string>, trust = false, referrers = new Map<string, string>(), dependenciesOf?: Map<string, readonly string[]>): Promise<Map<string, string>> {
  const { registry } = host;
  const revisions = new Map<string, string>();
  const failures: PlayAssetFailure[] = [];
  const failed = new Set<string>();
  const rootSet = new Set(roots);
  const fail = async (failure: PlayAssetFailure): Promise<never> => {
    failures.push(failure);
    throw await playRequiredAssetError(problemContext(host, referrers, signal), failures);
  };
  // Assets this preparation already resolved, with their dependencies, are not read again.
  const resolved = (guid: string) => revisions.has(guid) || known?.has(guid) === true;
  const pending = [...roots];
  signal.throwIfAborted();
  // Each asset's catalog read starts as soon as a referrer names it, so the storage
  // round trips of siblings overlap (bounded). Assets are still visited, validated and
  // recorded in the order the stack yields them, so the closure's insertion order and the
  // first error stay those of a one-at-a-time walk.
  // The reads answer to the walk, not only to the caller: when the walk ends, by failing as
  // much as by finishing, reads still queued never start and running ones are cancelled, so
  // they cannot overlap a retry or reindex an asset under it.
  const walk = new AbortController();
  const abortWalk = () => walk.abort(signal.reason);
  signal.addEventListener("abort", abortWalk, { once: true });
  const limit = createLimiter(CATALOG_READS);
  const reads = new Map<string, Promise<AssetSourceLocator>>();
  const startRead = (guid: string): Promise<AssetSourceLocator> => {
    let read = reads.get(guid);
    if (!read) {
      // A catalog this session already read from storage, at the revision the registry still indexes, is not read again.
      const verified = trust ? verifiedLocator(host, guid) : undefined;
      read = verified ? Promise.resolve(verified) : limit(() => {
        walk.signal.throwIfAborted();
        return cancellableCatalogRead(registry.getAssetLocator(guid, { signal: walk.signal }), walk.signal);
      });
      // The walk may fail before it reaches this asset; that failure is then moot.
      read.catch(() => undefined);
      reads.set(guid, read);
    }
    return read;
  };
  const prefetch = (guids: readonly string[]) => {
    // The stack pops from the end, so the last name is read first.
    // A started read is kept in `reads` with its failure already handled; the walk awaits it when it gets there.
    for (let index = guids.length - 1; index >= 0; index--) if (!resolved(guids[index]!)) void startRead(guids[index]!);
  };
  try {
    prefetch(pending);
    while (pending.length) {
      signal.throwIfAborted();
      const guid = pending.pop()!;
      if (resolved(guid) || failed.has(guid)) continue;
      let locator: AssetSourceLocator;
      try { locator = await startRead(guid); }
      catch (error) {
        signal.throwIfAborted();
        const indexed = registry.getByGuid(guid);
        if (indexed && !indexed.placeholder) await fail({ guid, code: PLAY_UNREADABLE_ASSET_CODE, cause: error });
        failures.push({ guid, code: PLAY_MISSING_ASSET_CODE });
        failed.add(guid);
        continue;
      }
      signal.throwIfAborted();
      const asset = registry.getByGuid(guid);
      if (!asset || asset.placeholder || asset.locator !== locator) {
        await fail({ guid, code: PLAY_UNREADABLE_ASSET_CODE, cause: new SourceRevisionChangedError(`Required asset changed while resolving: ${guid}`) });
      }
      if (!host.documentOverrides?.has(guid)) {
        try { assetFormats.requireCurrent(asset!.header.type, asset!.header.version); }
        catch (error) {
          if (!(error instanceof AssetFormatVersionError)) throw error;
          failures.push({ guid, code: PLAY_UNSUPPORTED_ASSET_FORMAT_CODE, cause: error });
          failed.add(guid);
          continue;
        }
      }
      revisions.set(guid, locator.revision);
      host.verifiedRevisions?.set(guid, locator.revision);
      // An open document's references are those of its working copy.
      const dependencies = registry.requiredDependenciesFor(guid, { ...asset!.header, ...host.documentOverrides?.get(guid)?.metadata }, (classId, ambiguous) => {
        if (failed.has(classId)) return;
        failed.add(classId);
        if (!rootSet.has(classId)) referrers.set(classId, guid);
        failures.push({ guid: classId, code: PLAY_MISSING_ASSET_CODE, unresolvedClass: ambiguous ? "ambiguous" : "missing" });
      });
      for (const dependency of dependencies) if (!referrers.has(dependency) && !rootSet.has(dependency)) referrers.set(dependency, guid);
      dependenciesOf?.set(guid, dependencies);
      pending.push(...dependencies);
      prefetch(dependencies);
    }
    if (failures.length) throw await playRequiredAssetError(problemContext(host, referrers, signal), failures);
    return revisions;
  } finally {
    signal.removeEventListener("abort", abortWalk);
    walk.abort();
  }
}

function problemContext(host: PlayAssetSourceHost, referrers: ReadonlyMap<string, string>, signal: AbortSignal): PlayAssetProblemContext {
  return { registry: host.registry, project: host.project, referrers, signal, offExtensionWith: host.offExtensionWith,
    workingPayload: (guid) => host.documentOverrides?.get(guid)?.payload };
}

/** The registry's locator for an asset when it is still at the revision this session verified against storage. */
function verifiedLocator(host: PlayAssetSourceHost, guid: string): AssetSourceLocator | undefined {
  const revision = host.verifiedRevisions?.get(guid);
  if (revision === undefined) return undefined;
  const asset = host.registry.getByGuid(guid);
  return asset && !asset.placeholder && asset.locator?.revision === revision ? asset.locator : undefined;
}

/** Concurrent catalog (locator) reads while resolving a closure. The loader's own cap covers payload reads only. */
const CATALOG_READS = 8;
/** Assets whose documents or chunks are requested at once: the one being processed plus the five after it. */
const READ_AHEAD = 6;
/** Collision cooks and emission decodes of one acquisition in flight at once. */
const DERIVED_SOURCES = 4;

/**
 * A closure document's encoded size for cache accounting, without serializing a stored one: its stored
 * document chunk, or the header that carries its payload inline. A working document is measured as JSON.
 */
function documentByteEstimate(host: PlayAssetSourceHost, guid: string, payload: Record<string, unknown>): number {
  const asset = host.documentOverrides?.has(guid) ? undefined : host.registry.getByGuid(guid);
  const stored = asset?.header.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID)?.byteLength ?? asset?.locator?.payloadOffset;
  return stored ?? JSON.stringify(payload).length;
}

function cancellableCatalogRead<T>(read: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Asset preparation cancelled", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    read.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * What every Play session loads besides its scene: what an exported game loads at its start (`startupAssets`), as roots.
 * Input assets are read beside them (`collectPlayInputAssets`), and a subsystem Class brings its own bases.
 */
export function requiredProjectAssets(registry: AssetRegistry, project: ProjectDocument): string[] {
  const { settings } = project;
  const assets = registry.list().map(({ path, rootId, header: { guid, type, parentClass } }) => ({ guid, type, path, parentClass, rootId }));
  const startup = startupAssets({
    assets,
    // The registry mounts exactly the enabled plugins.
    pluginEnabledGuids: new Set(registry.listRoots().flatMap((root) => root.id.startsWith("plugin:") ? [root.id.slice("plugin:".length)] : [])),
    parentOf: registryClassParentLookup(registry),
    gameInstanceClass: settings.gameInstanceClass,
    audioMixerGuid: settings.audio.audioMixerGuid,
    renderAssetGuids: [...renderEffectsAssetGuids(settings.render.effects), ...sceneLayerPostProcessAssetGuids(settings.sceneLayerPostProcessStack)],
  });
  const roots = [...startup.settingAssets];
  if (startup.gameInstance) roots.push(startup.gameInstance);
  // A Game Instance Class the project names that no Class asset defines fails preparation, naming the setting.
  else if (settings.gameInstanceClass && settings.gameInstanceClass !== "GameInstance") roots.push(settings.gameInstanceClass);
  roots.push(...startup.namedClasses);
  const subsystems = new Set(startup.subsystemClasses);
  const subsystemClasses = assets.filter((asset) => subsystems.has(asset.guid));
  const bases = new Set(subsystemClasses.map((asset) => asset.parentClass));
  for (const { guid, path, type } of subsystemClasses) if (!bases.has(classIdFromClassAsset({ path, header: { type, name: "" } }))) roots.push(guid);
  return [...new Set(roots)];
}

/**
 * What an MSDF 2D Text loads of its Font: the atlas pair, and the Font's source, so a glyph the atlas lacks draws as
 * Bitmap in the Font's own face (and the whole text does, without a complete pair).
 */
const MSDF_TEXT_FONT_CHUNKS = [FONT_MSDF_CHUNK_ID, FONT_MSDF_PNG_CHUNK_ID, "source"];
const fontModeChunks = (mode: TextFontMode) => mode === "facetype" ? [FONT_FACETYPE_CHUNK_ID] : mode === "msdf" ? MSDF_TEXT_FONT_CHUNKS : ["source"];

function selectedChunks(asset: IndexedAsset, payload: Record<string, unknown>, fonts: ReadonlyMap<string, ReadonlySet<string>>, emissions: ReadonlySet<string>): string[] {
  const { header } = asset;
  if (header.type === "Texture") {
    const chunks = [selectTextureChunk(header).chunk.id];
    if (emissions.has(header.guid)) {
      const emission = currentAreaEmissionChunk(header);
      if (!emission) throw new PlaySourceError(`Texture "${header.name}" (${asset.path}) needs Prepare Emission before its rectangular light can load`, [{ assetGuid: header.guid }]);
      chunks.push(emission.id);
    }
    return chunks;
  }
  if (header.type === "Model") return header.chunks.filter((entry) => entry.id === "source").map((entry) => entry.id);
  if (header.type === "Audio") {
    return normalizeAudioPayload(payload).clips.map((clip) => clip.chunkId);
  }
  // Only chunks the Font has: an MSDF text asks for the Font's source too, which a Font made from an atlas alone lacks.
  if (header.type === "Font") return [...(fonts.get(header.guid) ?? [])].filter((id) => header.chunks.some((entry) => entry.id === id));
  if (header.type === "Scene") return header.chunks.filter((entry) => entry.id === "navmesh" || entry.id === "audioReverb" || isLandscapeChunkId(entry.id) || isFoliageChunkId(entry.id)).map((entry) => entry.id);
  return [];
}

/**
 * Play's translation context: every Enum, Structure, Data Definition, Class and Blackboard of the project, read from
 * the closure's documents where Play read them (working documents included) and from catalog headers otherwise.
 */
function playRuntimeValueContext(host: PlayAssetSourceHost, documents: ReadonlyMap<string, RegistryLoadedAsset>): RuntimeValueContext {
  return runtimeValueContextFromAssets(host.registry.list().flatMap((asset) => {
    const { header } = asset;
    if (!RUNTIME_VALUE_CONTEXT_TYPES.has(header.type)) return [];
    // A Code asset's fields and their types are on its header; its document is its source.
    const payload = header.type === CODE_ASSET_TYPE ? header.payload
      : documents.get(header.guid)?.document.payload ?? host.documentOverrides?.get(header.guid)?.payload ?? header.payload;
    return [{ guid: header.guid, type: header.type, name: header.name, path: asset.path, parentClass: header.parentClass, payload }];
  }), classGraphFromHeaderPayload);
}

/** Editor Play holds Texture, Model and MSDF atlas bytes raw: the view installs them (`GameSourceContent` allows Blobs). */
type EditorPlayGameSource = Omit<GameSourceContent, "textureBytes" | "modelBytes" | "fontMsdfPng"> & {
  textureBytes: Map<string, Uint8Array>;
  modelBytes: Map<string, Uint8Array>;
  fontMsdfPng: Map<string, Uint8Array>;
};

type PlayAssetSourceOptions = {
  /** The roots and what they require by the registry, before any file is read; a retry says so again. */
  onRequired?: (guids: ReadonlySet<string>) => void;
  consumer: string;
  signal: AbortSignal;
  /** Scheduling order of this acquisition's source reads and decodes; default gameplay. */
  priority?: AssetLoadPriority;
  onProgress?: (progress: { completed: number; total: number }) => void;
  allowCompileErrors?: boolean;
  fontModes?: import("@haptic/render").CommandFontModes;
};

/**
 * A cache entry's `dispose`, made at module scope. The cache keeps an entry past its Play for the next one; a function
 * made inside `acquirePlayAssetSources` closes over that acquisition's whole scope (its options, the Play session's
 * signal and abort reason, whose captured stack holds the session's objects, and the game content read), so every kept
 * entry kept a past Play alive.
 */
function compiledScriptsDisposer(value: { bundles: unknown[]; diagnostics: unknown[] }): () => void {
  return () => { value.bundles.length = 0; value.diagnostics.length = 0; };
}

/** Fast O(N) byte estimate for compiled script bundles without `JSON.stringify` over full source text. */
function compiledScriptsByteEstimate(value: CompiledScripts): number {
  let chars = 64;
  for (const bundle of value.bundles) {
    chars += bundle.source.length + bundle.assetGuid.length + bundle.classId.length + bundle.entryPoints.length * 64 + bundle.anchors.length * 48 + 128;
  }
  for (const diagnostic of value.diagnostics) {
    chars += diagnostic.message.length + (diagnostic.assetGuid?.length ?? 0) + 96;
  }
  return chars * 2;
}

/** As `compiledScriptsDisposer`, for the packed content entry. */
function packedContentDisposer(value: Parameters<typeof releasePackedContent>[0]): () => void {
  return () => releasePackedContent(value);
}

/** A background bake/save may invalidate a snapshot; retry the complete owned acquisition, once that write is done. */
export async function acquirePlayAssetSources(
  host: PlayAssetSourceHost,
  roots: readonly string[],
  options: PlayAssetSourceOptions,
) {
  return acquireWithRetries(host, roots, options);
}

/**
 * Play's startup sources: the startup Scene's set (the Scene and the project systems, `prepared`, released when the
 * session goes to another Scene, or loads that one again after one of its assets was saved) and the project systems' own set (`persistent`, held for the whole session; null without
 * project systems). One compile serves both: the persistent set holds the scripts the Scene's set compiled for the
 * project systems' Classes, the very scripts the session boots with, whenever it read every one of its assets at the
 * revision the Scene's set read and the compile's project-wide inputs are unchanged; otherwise it compiles its own.
 * A project system's compile errors are the startup's diagnostics, as a Scene Class's are: Play shows them in Compile
 * Errors (with Play Anyway), never as a preparation failure.
 */
export async function acquirePlayStartupSources(
  host: PlayAssetSourceHost,
  sceneGuid: string,
  projectAssets: readonly string[],
  options: { consumer: string; signal: AbortSignal },
) {
  const prepared = await acquireWithRetries(host, [sceneGuid, ...projectAssets], { ...options, allowCompileErrors: true });
  if (!projectAssets.length) return { prepared, persistent: null };
  try {
    const persistent = await acquireWithRetries(host, projectAssets, { consumer: "Play Project Systems", signal: options.signal, allowCompileErrors: true }, prepared);
    return { prepared, persistent };
  } catch (error) {
    prepared.release();
    throw error;
  }
}

async function acquireWithRetries(
  host: PlayAssetSourceHost,
  roots: readonly string[],
  options: PlayAssetSourceOptions,
  /** An earlier acquisition (`acquirePlayStartupSources`), keyed in `compiledScriptsSources`. */
  scriptsFrom?: object,
) {
  for (let attempt = 1; ; attempt++) {
    options.signal.throwIfAborted();
    /** The assets this attempt reaches beyond `roots`, by who names them. */
    const referrers = new Map<string, string>();
    const { generation } = host.registry;
    // A retry follows a source change: it reads every catalog from storage again, trusting no earlier check.
    try { return await acquirePlayAssetSourcesAttempt(host, roots, options, attempt === 1, referrers, scriptsFrom); }
    catch (error) {
      options.signal.throwIfAborted();
      const text = error instanceof Error ? error.message : String(error);
      const assets = describePlayAssetsForMessage(host.registry, roots);
      if (!host.registry.isReadWorthRetrying(error, [...roots, ...referrers.keys()], generation)) {
        throw new PlayAssetPreparationError(`Asset preparation for ${options.consumer} failed: ${text}`, { assets, reason: text, cause: error });
      }
      if (attempt === 3) {
        const reason = `Preparation could not stabilize after 3 attempts; wait for saving or baking to finish, then retry. ${text}`;
        throw new PlayAssetPreparationError(`Asset preparation for ${options.consumer} could not stabilize after 3 attempts; wait for saving or baking to finish, then retry. ${text}`,
          { assets, reason, cause: error });
      }
      await host.registry.assetWritesSettled([...roots, ...referrers.keys()], options.signal);
    }
  }
}

type CompiledScripts = { bundles: ScriptBundleEntry[]; diagnostics: Diagnostic[] };

/** An acquisition's compiled scripts and what they were compiled from, for an acquisition of part of its closure to reuse (`reusableScripts`). */
type CompiledScriptsSource = {
  host: PlayAssetSourceHost;
  compiled: CompiledScripts;
  /** The compile's inputs beyond the closure: the project-wide catalog, settings, tracing and extension nodes. */
  context: string;
  /** Each closure asset at the revision the acquisition read it. */
  revisions: ReadonlyMap<string, string>;
  released: () => boolean;
};
const compiledScriptsSources = new WeakMap<object, CompiledScriptsSource>();

/**
 * The compile entry an acquisition of `required` can take from `from` instead of compiling: `from` is live, of the same
 * host, read every asset of `required` at the revision this acquisition read it, and compiled with the same project-wide
 * inputs. Its scripts for `required`'s owners are those a compile of `required` makes from the same documents (a Class
 * compiles from its own graph and what its closure names, which `required` holds).
 */
function reusableScripts(from: object | undefined, host: PlayAssetSourceHost,
  required: ReadonlySet<string>, revisions: ReadonlyMap<string, string>, context: string): CompiledScriptsSource | null {
  const source = from && compiledScriptsSources.get(from);
  if (!source || source.host !== host || source.released() || source.context !== context) return null;
  for (const guid of required) if (source.revisions.get(guid) !== revisions.get(guid)) return null;
  return source;
}

/** A shared preparation contract for initial Play, streamed Scenes and explicit preloads. */
async function acquirePlayAssetSourcesAttempt(
  host: PlayAssetSourceHost,
  roots: readonly string[],
  options: PlayAssetSourceOptions,
  trust: boolean,
  referrers: Map<string, string>,
  scriptsFrom?: object,
) {
  const dependencies = new Map<string, readonly string[]>();
  const catalogRevisions = await currentRequiredPlayAssets(host, roots, options.signal, undefined, trust, referrers, dependencies);
  const required = new Set(catalogRevisions.keys());
  options.onRequired?.(new Set(required));
  const scope = host.createScope(options.consumer);
  const project = host.project;
  const audioChunks = new Map<string, Map<string, Uint8Array>>();
  const audioRevisions = new Map<string, string>();
  const complexMeshes: PackedGameContent["complexMeshes"] = new Map();
  const controls: ControlMessage[] = [];
  const fonts: Array<NonNullable<SceneSourceAssets["fonts"]>[number]> = [];
  let ownedContent: PackedGameContent | undefined;
  const game: EditorPlayGameSource = {
    manifest: {
      assetCatalogVersion: 1, startupSceneGuid: roots.find((id) => host.registry.getByGuid(id)?.header.type === "Scene") ?? "",
      bundleDebugger: true, infiniteLoopDetection: project.settings.infiniteLoopDetection, loopCount: project.settings.loopCount,
      render: deviceRenderSettings(project.settings.render), playFrameCap: project.settings.playFrameCap,
      garbageCollectionIntervalSeconds: project.settings.garbageCollectionIntervalSeconds,
      physicsRate: project.settings.physics.physicsRate, maxPhysicsStepsPerFrame: project.settings.physics.maxPhysicsStepsPerFrame,
      pixelsPerUnit: project.settings.twoD.pixelsPerUnit, sortingLayers: project.settings.twoD.sortingLayers,
      pixelPerfect: project.settings.twoD.pixelPerfect, nearestTextures: nearestTextureFiltering(project.settings.twoD), physicsWorld: "3d",
      platform: editorBuildPlatform(), collisionPresets: project.settings.physics.collisionPresets,
      colorPalettes: project.settings.colorPalettes,
      audioMixerGuid: project.settings.audio.audioMixerGuid ?? undefined,
      globalFallback: project.settings.fonts.globalFallback,
      sceneLayerPostProcessStack: project.settings.sceneLayerPostProcessStack,
      assets: [],
    },
    scripts: [], scenes: new Map(), sceneLayers: new Map(), textureBytes: new Map(), areaEmissions: new Map(),
    modelBytes: new Map(), modelPayloads: new Map(), fontBytes: new Map(), fontFacetypeBytes: new Map(),
    fontMsdfJson: new Map(), fontMsdfPng: new Map(), fontFamilies: new Map(), audioBytes: new Map(),
    audioPayloads: new Map(), payloads: new Map(), decodedPayloads: new Map(), navmeshBytes: new Map(), audioReverbBytes: new Map(), componentChunks: new Map(),
    complexMeshes, text2dLayoutFonts: new Map(),
  };
  // One cache entry per Model revision: up-front and on-demand cooking share it,
  // so a Model is cooked at most once while any consumer retains it.
  const cookModelCollision = (guid: string, source: Uint8Array, model: ModelPayload, signal: AbortSignal) => scope.acquire(guid, {
    key: `model-cpu:collision-v2:${host.documentOverrides?.get(guid)?.cacheKey ?? "saved"}`,
    estimate: { sourceBytes: 0, decodedBytes: source.byteLength, temporaryBytes: source.byteLength * 3 },
    load: async (_asset, loadSignal) => {
      // The cook decodes meshopt geometry synchronously once the decoder has loaded.
      await gltfGeometryDecodersReady();
      loadSignal.throwIfAborted();
      const mesh = cookComplexCollisionMesh(source, model);
      return { value: mesh, sourceBytes: 0, decodedBytes: mesh ? collisionTriangleMeshBytes(mesh) : 0 };
    },
  }, { signal, priority: options.priority, dependencies: "none", refresh: false });
  let released = false;
  /** What this acquisition's scripts came from, for a later acquisition of part of its closure (`reusableScripts`). */
  let compiledSource: CompiledScriptsSource | undefined;
  // While documents and source chunks are read, a loader failure is a required asset Play cannot read.
  let readingSources = true;
  const release = () => {
    if (released) return;
    released = true;
    // These containers belong only to this acquisition. Cached metadata and
    // another consumer's containers stay intact while their scopes survive.
    if (ownedContent) releasePackedContent(ownedContent);
    fonts.length = 0;
    audioChunks.clear();
    audioRevisions.clear();
    game.scripts = [];
    controls.length = 0;
    for (const value of Object.values(game)) if (value instanceof Map) value.clear();
    scope.dispose();
  };
  try {
    // First read authored documents to select the exact binary representations.
    const documents = new Map<string, RegistryLoadedAsset>();
    /** Documents whose Class and Prefab instances `syncPlayInstances` has brought up to date. */
    const instancesSynced = new Set<string>();
    const fontModes = new Map<string, Set<string>>();
    // `required` in insertion order. Fonts discovered while reading documents append to it,
    // so the document pass below walks it by index rather than iterating a snapshot.
    const order = [...required];
    /** Adds `guids` and what they require to the closure; documents new to it are read after the current ones. */
    const requireAssets = async (guids: readonly string[], what: string) => {
      for (const [dependency, revision] of await currentRequiredPlayAssets(host, guids, options.signal, catalogRevisions, trust, referrers, dependencies)) {
        const previous = catalogRevisions.get(dependency);
        if (previous && previous !== revision) throw new SourceRevisionChangedError(`${describePlayAssetForMessage(host.registry, dependency)} changed while resolving ${what}; retry`);
        catalogRevisions.set(dependency, revision);
        if (!required.has(dependency)) { required.add(dependency); order.push(dependency); }
      }
    };
    const requireFont = async (guid: string | null | undefined, chunks: readonly string[], referrer?: string) => {
      if (!guid) return;
      if (referrer && !referrers.has(guid) && !catalogRevisions.has(guid)) referrers.set(guid, referrer);
      const modes = fontModes.get(guid) ?? new Set<string>();
      for (const chunk of chunks) modes.add(chunk);
      fontModes.set(guid, modes);
      await requireAssets([guid], "font dependencies");
    };
    const requireDocumentFonts = async (guid: string, payload: Record<string, unknown>) => {
      const actors = Array.isArray(payload.actors) ? payload.actors as Array<{ components?: unknown[] }> : [];
      const components = [
        ...(Array.isArray(payload.components) ? payload.components : []),
        ...actors.flatMap((actor) => actor.components ?? []),
      ] as Array<{ classId?: string; properties?: Record<string, unknown> }>;
      for (const component of components) {
        const font = componentTextFont(component.classId, component.properties);
        if (font) await requireFont(text2DEffectiveFontGuid(font[0], project.settings.fonts.defaultFontGuid), fontModeChunks(font[1]), guid);
      }
    };
    for (const [guid, modes] of options.fontModes ?? []) {
      await requireFont(text2DEffectiveFontGuid(guid, project.settings.fonts.defaultFontGuid), [...modes].flatMap(fontModeChunks));
    }
    // Documents of the next few required assets are requested while the current one is
    // examined (the loader caps how many read at once). They are consumed in `order`, so
    // fonts, revision checks and the first error follow the sequence of a serial pass.
    /** Each closed Code asset's `.ts` revision as read below: the compiled scripts key on it. */
    const codeSourceRevisions = new Map<string, string | null>();
    const readDocument = createReadAhead(READ_AHEAD, async (guid: string): Promise<RegistryLoadedAsset> => {
      // The catalog closure above has just been refreshed; the prepared result is validated before publication.
      const override = host.documentOverrides?.get(guid);
      const indexed = host.registry.getByGuid(guid)!;
      const header = indexed.header;
      if (override) {
        return {
          revision: catalogRevisions.get(guid)!, chunks: new Map(),
          document: { guid, type: header.type, name: header.name, version: header.version, payload: override.payload },
        };
      }
      const value = await scope.acquire<RegistryLoadedAsset>(guid, undefined, { signal: options.signal, priority: options.priority, dependencies: "none", refresh: false });
      if (header.type !== CODE_ASSET_TYPE) return value;
      // A Code asset's source is its `.ts` file, read fresh each Play (the loader holds only the `.code.hasset`).
      const source = await readCodeSource(host.registry.storageFor(indexed.rootId), indexed.path, { signal: options.signal });
      codeSourceRevisions.set(guid, source?.revision ?? null);
      const payload = { ...value.document.payload, source: source?.source ?? "", ...(source ? {} : { sourceMissing: true }) };
      return { ...value, document: { ...value.document, payload } };
    });
    const projectLut = project.settings.render.effects?.colorGrading.lutTextureGuid;
    let read = 0;
    for (;;) {
      for (; read < order.length; read++) {
        const guid = order[read]!;
        const value = await readDocument(order, read);
        if (value.revision !== catalogRevisions.get(guid)) throw new SourceRevisionChangedError(`${describePlayAssetForMessage(host.registry, guid)} changed after resolving its dependencies; retry`);
        documents.set(guid, value);
        // Each asset counts twice: its document here, its source chunks below.
        options.onProgress?.({ completed: read + 1, total: order.length * 2 });
        await requireDocumentFonts(value.document.guid, value.document.payload);
        if (projectLut && value.document.type === "Scene" && sceneUsesProjectLut(value.document.payload)) {
          if (!referrers.has(projectLut) && !catalogRevisions.has(projectLut)) referrers.set(projectLut, guid);
          await requireAssets([projectLut], "render dependencies");
        }
      }
      // Every Class an instance names is in the closure (an actor's Class is a required dependency), so the
      // documents read so far hold all the templates. A synced document can name fonts and assets its stored
      // form did not (a Prefab's new component): they join the closure and are read on the next pass.
      for (const guid of syncPlayInstances(host, documents, [...documents.keys()].filter((guid) => !instancesSynced.has(guid)))) {
        const { type, payload } = documents.get(guid)!.document;
        await requireDocumentFonts(guid, payload);
        const dependencies = assetHeaderDependencyMetadata(type, payload, host.registry.list()).requiredDependencies
          .filter((dependency) => !required.has(dependency));
        for (const dependency of dependencies) if (!referrers.has(dependency)) referrers.set(dependency, guid);
        if (dependencies.length > 0) await requireAssets(dependencies, "synced instance dependencies");
      }
      for (const guid of documents.keys()) instancesSynced.add(guid);
      if (read >= order.length) break;
    }
    /** The closed default Save Game, which the compile reads whether or not the closure holds it. One that cannot be read is left to the compile. */
    const storedDefaultSaveGame = async (): Promise<Array<[string, RegistryLoadedAsset]>> => {
      const guid = defaultSaveGame(host)?.header.guid;
      if (!guid || documents.has(guid) || host.documentOverrides?.has(guid)) return [];
      try {
        return [[guid, await scope.acquire<RegistryLoadedAsset>(guid, undefined, { signal: options.signal, priority: options.priority, dependencies: "none", refresh: false })]];
      } catch { return []; }
    };
    const compileScripts = async (): Promise<CompiledScripts> => {
      const inputs = order.map((guid) => [guid, catalogRevisions.get(guid)!] as const);
      const compileInputs = inputs.filter(([guid]) => COMPILE_INPUT_TYPES.has(host.registry.getByGuid(guid)!.header.type))
        .sort(([a], [b]) => a.localeCompare(b));
      // A Scene's SceneScript and a Scene Layer's SceneLayerScript compile too; their
      // scripts, not the whole Scene revisions, key the compile.
      const embeddedScripts = inputs
        .filter(([guid]) => EMBEDDED_SCRIPT_OWNER_TYPES.has(host.registry.getByGuid(guid)!.header.type))
        .flatMap(([guid]) => {
          const key = embeddedScriptKey(guid, documents.get(guid)!.document.payload);
          return key ? [[guid, key] as const] : [];
        })
        .sort(([a], [b]) => a.localeCompare(b));
      const hasCompileOwner =
        compileInputs.length > 0 ||
        embeddedScripts.length > 0 ||
        order.some((guid) => EMBEDDED_SCRIPT_OWNER_TYPES.has(host.registry.getByGuid(guid)!.header.type));
      if (!hasCompileOwner) return { bundles: [], diagnostics: [] };
      const compileRoot = compileInputs.find(([guid]) => SCRIPT_ASSET_TYPES.has(host.registry.getByGuid(guid)!.header.type))?.[0] ??
        embeddedScripts[0]?.[0] ?? roots[0] ?? required.values().next().value;
      if (!compileRoot) return { bundles: [], diagnostics: [] };
      // What the compile reads: the closure's compile inputs and embedded scripts, the default Save Game, and the project-wide catalog
      // (which carries the working documents among its assets). Scene edits outside scripts keep the entry.
      const context = `${playCompileCatalogKey(host)}:${JSON.stringify([
        project.settings.tags, project.settings.infiniteLoopDetection, project.settings.loopCount,
        host.traceExecution === true, extensionNodesFingerprint(), defaultSaveGameKey(host), animGraphClipCatalogKey(host)])}`;
      const reuse = reusableScripts(scriptsFrom, host, required, catalogRevisions, context);
      let value: CompiledScripts;
      if (reuse) {
        // The owners' scripts of what the earlier acquisition compiled; its diagnostics name their owner by path.
        const byPath = new Map(host.registry.list().map(asset => [asset.path, asset.header.guid]));
        const owned = (guid: string) => required.has(guid) || required.has(byPath.get(guid) ?? "");
        value = {
          bundles: reuse.compiled.bundles.filter((script) => required.has(script.assetGuid)),
          diagnostics: reuse.compiled.diagnostics.filter((entry) => owned(entry.assetGuid)),
        };
      } else {
        const compileInputBytes = compileInputs.reduce((total, [guid]) => total + documentByteEstimate(host, guid, documents.get(guid)!.document.payload) * 2, 0);
        // Read before the compile takes its place in the loader: a compile that waited for a load of its own would wait
        // forever once as many compiles as the loader has places run at once.
        const saveGame = await storedDefaultSaveGame();
        value = await scope.acquire<CompiledScripts>(compileRoot, {
          key: `play-scripts:v2:${JSON.stringify([compileInputs, embeddedScripts, [...codeSourceRevisions].sort(([a], [b]) => a.localeCompare(b))])}:${context}`,
          estimate: { sourceBytes: 0, decodedBytes: Math.max(4096, compileInputBytes * 8), temporaryBytes: Math.max(4096, compileInputBytes * 4) },
          load: async (_asset, signal) => {
            signal.throwIfAborted();
            // The stored documents read above: the compile does not read its closed Classes and Scenes again.
            const stored = new Map([...documents, ...saveGame].filter(([guid]) => !host.documentOverrides?.has(guid))
              .map(([guid, value]) => [guid, { type: value.document.type, version: value.document.version, payload: value.document.payload }]));
            const result = await host.compile(required, stored);
            signal.throwIfAborted();
            // Prepared content validates every input against storage before publication.
            for (const [guid, revision] of compileInputs) {
              if (host.registry.getByGuid(guid)?.locator?.revision !== revision) throw new SourceRevisionChangedError(`Class compilation input ${describePlayAssetForMessage(host.registry, guid)} changed; retry`);
            }
            const byPath = new Map(host.registry.list().map(asset => [asset.path, asset]));
            const bundles = result.bundles.map(script => {
              const owner = host.registry.getByGuid(script.assetGuid) ?? byPath.get(script.assetGuid);
              if (!owner) throw new Error(`Compiled Class ${script.classId} has no catalog asset for ${script.assetGuid}`);
              return {
                ...script,
                assetGuid: owner.header.guid,
              };
            });
            const value = { bundles, diagnostics: [...result.diagnostics] };
            return {
              value, sourceBytes: 0, decodedBytes: compiledScriptsByteEstimate(value),
              dispose: compiledScriptsDisposer(value),
            };
          },
        }, { signal: options.signal, priority: options.priority, dependencies: "none", refresh: false });
      }
      compiledSource = { host, context, revisions: catalogRevisions, compiled: value, released: () => released };
      return value;
    };
    // The compile reads only the documents read above, so it starts now and runs while the source chunks are read.
    const compiling = compileScripts();
    void compiling.catch(() => undefined);
    game.manifest.assets = [...required].map((guid) => { const { header } = host.registry.getByGuid(guid)!; return {
      guid, type: header.type, name: header.name, encoding: "json" as const,
      width: Number(header.payload.width), height: Number(header.payload.height),
    }; });
    // Font fallback assets inherit the representation used by their consumer.
    const visitFallbacks = (guid: string, chunks: ReadonlySet<string>, seen = new Set<string>()) => {
      if (seen.has(guid)) return;
      seen.add(guid);
      const value = documents.get(guid);
      if (!value) return;
      for (const fallback of normalizeFontPayload(value.document.payload, value.document.name).fallbackGuids) {
        const modes = fontModes.get(fallback) ?? new Set<string>();
        for (const chunk of chunks) modes.add(chunk);
        fontModes.set(fallback, modes);
        visitFallbacks(fallback, modes, seen);
      }
    };
    for (const [guid, modes] of fontModes) visitFallbacks(guid, modes);
    const emissions = new Set(areaEmissionTextureGuids([...documents.values()].map((value) => value.document.payload)));
    const complexCollisionGuids = complexCollisionModelGuids([...documents.values()].map((value) => value.document.payload));
    let completed = 0;
    let documentBytes = 0;
    const revisions: Array<[string, string]> = [];
    // Complex Collision cooking and rectangular-light emission decoding run beside the reads, a few at a time
    // (`DERIVED_SOURCES`, which bounds their temporary memory), instead of holding the pass for each in turn.
    const derive = createLimiter(DERIVED_SOURCES);
    const collisions: Array<[string, Promise<CollisionTriangleMesh | null>]> = [];
    const areaEmissions: Array<[string, Promise<Awaited<ReturnType<typeof decodeAreaEmission>>>]> = [];
    // Awaited after the pass; one that fails while the pass fails first is moot.
    const later = <T,>(entries: Array<[string, Promise<T>]>, guid: string, pending: Promise<T>) => {
      pending.catch(() => undefined);
      entries.push([guid, pending]);
    };
    // Source chunks of the next few assets are requested while the current one is applied
    // (the loader caps how many read at once). Their results are consumed in `order`, so the
    // game containers fill in the same sequence and the first failure is the one a serial pass reports.
    const readChunks = createReadAhead(READ_AHEAD, async (guid: string): Promise<Map<string, Uint8Array>> => {
      const asset = host.registry.getByGuid(guid)!;
      const preparedDocument = documents.get(guid)!;
      if (asset.locator?.revision !== preparedDocument.revision) throw new SourceRevisionChangedError(`${describePlayAssetForMessage(host.registry, guid)} changed after its document loaded; retry`);
      const chunkIds = selectedChunks(asset, preparedDocument.document.payload, fontModes, emissions);
      // A chunk stays compatible when another consumer asks for additional
      // variants (for example the same Texture used by a material and a light).
      const requests = chunkIds.map((chunkId) => {
        const request = (async () => {
          const representation = await registryAssetRepresentation(host.registry, guid, {
            selectChunks: () => [chunkId], includeDocument: false, representationKey: "runtime-source-chunk",
          }, { signal: options.signal }, false);
          return scope.acquire<RegistryLoadedAsset>(guid, representation, { signal: options.signal, priority: options.priority, dependencies: "none", refresh: false });
        })();
        // Awaited in chunk order below; a later chunk's failure is moot when an earlier one fails.
        request.catch(() => undefined);
        return request;
      });
      const chunks = new Map<string, Uint8Array>();
      for (const [position, request] of requests.entries()) {
        const loaded = await request;
        if (loaded.revision !== preparedDocument.revision) throw new SourceRevisionChangedError(`${describePlayAssetForMessage(host.registry, guid)} changed while selecting source data; retry`);
        chunks.set(chunkIds[position]!, loaded.chunks.get(chunkIds[position]!)!);
      }
      return chunks;
    });
    // Stored Enum values are member ids; the runtime reads names (`documentValuesForRuntime`, shared with Export).
    const runtimeValues = playRuntimeValueContext(host, documents);
    // The entry paths each document took from the project's Data Trees; packed content depends on these alone of them.
    const dataTreeEntries: Array<[guid: string, paths: string[]]> = [];
    const contentDiagnostics = await host.checkContent?.(order.map((guid) => {
      const { document } = documents.get(guid)!;
      return { guid, type: document.type, name: document.name, path: host.registry.getByGuid(guid)!.path, payload: document.payload };
    }), runtimeValues) ?? [];
    for (let index = 0; index < order.length; index++) {
      const guid = order[index]!;
      options.signal.throwIfAborted();
      const asset = host.registry.getByGuid(guid)!;
      const preparedDocument = documents.get(guid)!;
      const document = preparedDocument.document;
      // Storage is validated again before the prepared content is published.
      if (asset.locator?.revision !== preparedDocument.revision) throw new SourceRevisionChangedError(`${describePlayAssetForMessage(host.registry, guid)} changed after its document loaded; retry`);
      const chunks = await readChunks(order, index);
      const value = { ...preparedDocument, chunks };
      documentBytes += documentByteEstimate(host, guid, document.payload);
      revisions.push([guid, preparedDocument.revision]);
      const type = document.type;
      const entryPaths: string[] = [];
      const payload = documentValuesForRuntime(type, document.payload, runtimeValues, (path) => entryPaths.push(path)) as Record<string, unknown>;
      if (entryPaths.length > 0) dataTreeEntries.push([guid, entryPaths]);
      (game.decodedPayloads as Map<string, unknown>).set(guid, payload);
      if (type === "Scene") {
        const landscape = collectLandscapeChunksForPlay(normalizeScene(payload), value.chunks);
        const foliage = collectFoliageChunksForPlay(landscape.payload, value.chunks);
        game.scenes.set(guid, foliage.payload);
        for (const [chunkId, chunkBytes] of [...landscape.chunks, ...foliage.chunks]) {
          game.componentChunks!.set(componentChunkKey(guid, chunkId), chunkBytes);
        }
      } else if (type === "SceneLayer") game.sceneLayers.set(guid, normalizeSceneLayer(payload));
      else if (type === "Texture") game.textureBytes.set(guid, value.chunks.get(selectTextureChunk(asset.header).chunk.id)!);
      else if (type === "Model") {
        const source = value.chunks.get("source");
        if (source) game.modelBytes.set(guid, source);
        const model = normalizeModelPayload(payload);
        game.modelPayloads.set(guid, model);
        // Only Models a Scene/Class in this closure simulates with Complex Collision are cooked up front.
        if (source && complexCollisionGuids.has(guid)) later(collisions, guid, derive(() => cookModelCollision(guid, source, model, options.signal)));
      } else if (type === "Audio") {
        const audio = normalizeAudioPayload(payload);
        game.audioPayloads.set(guid, audio);
        const clips = new Map(audio.clips.map((clip) => [clip.chunkId, value.chunks.get(clip.chunkId)!]));
        audioChunks.set(guid, clips);
        audioRevisions.set(guid, JSON.stringify([preparedDocument.revision,
          audio.clips.map((clip) => [clip.chunkId, asset.header.chunks.find((entry) => entry.id === clip.chunkId)?.sha256])]));
        const source = clips.get(AUDIO_DEFAULT_SOURCE_CHUNK) ?? clips.values().next().value;
        if (source) game.audioBytes.set(guid, source);
      } else if (type === "Font") {
        const font = normalizeFontPayload(payload, asset.header.name);
        game.fontFamilies.set(guid, font.family);
        for (const [id, map] of [["source", game.fontBytes], [FONT_FACETYPE_CHUNK_ID, game.fontFacetypeBytes], [FONT_MSDF_CHUNK_ID, game.fontMsdfJson], [FONT_MSDF_PNG_CHUNK_ID, game.fontMsdfPng]] as const) {
          const bytes = value.chunks.get(id);
          if (bytes) map.set(guid, bytes);
        }
      }
      if (type === "Texture" && emissions.has(guid)) {
        const entry = currentAreaEmissionChunk(asset.header)!;
        const bytes = value.chunks.get(entry.id)!;
        later(areaEmissions, guid, derive(() => scope.acquire(guid, {
          key: `area-emission:${entry.sha256}`,
          estimate: { sourceBytes: 0, decodedBytes: bytes.byteLength, temporaryBytes: bytes.byteLength },
          load: async () => ({ value: await decodeAreaEmission(bytes), sourceBytes: 0, decodedBytes: bytes.byteLength }),
        }, { signal: options.signal, priority: options.priority, dependencies: "none", refresh: false })));
      }
      const navmesh = value.chunks.get("navmesh");
      if (navmesh) game.navmeshBytes.set(guid, navmesh);
      const reverb = value.chunks.get("audioReverb") ?? (type === "Scene" ? host.stagedSceneReverb?.(guid, document.payload) : null);
      if (reverb) game.audioReverbBytes.set(guid, reverb);
      options.onProgress?.({ completed: order.length + ++completed, total: order.length * 2 });
    }
    // In required order, so the containers fill as a serial pass fills them and the first failure is that order's.
    for (const [guid, cooking] of collisions) {
      const mesh = await cooking;
      if (mesh) complexMeshes.set(guid, mesh);
    }
    for (const [guid, decoding] of areaEmissions) game.areaEmissions.set(guid, await decoding);
    // Each Model carries its Skeleton's sockets, which the renderer resolves attachments to.
    for (const [guid, model] of game.modelPayloads) {
      const skeleton = model.skeletonGuid ? game.decodedPayloads?.get(model.skeletonGuid) : undefined;
      if (skeleton) game.modelPayloads.set(guid, withSkeletonSockets(model, normalizeSkeletonPayload(skeleton).sockets));
    }
    readingSources = false;
    const root = roots[0] ?? required.values().next().value;
    // Working documents of the closure: their identity, since their payload replaces the stored revision.
    const workingInputs = [...required].flatMap((guid) => {
      const override = host.documentOverrides?.get(guid);
      return override ? [[guid, override.cacheKey]] : [];
    }).sort(([a], [b]) => a.localeCompare(b));
    const compiled = await compiling;
    // Before anything of the acquisition reaches the runtime: Play, Simulate and every slot pass here.
    checkTrustGatedNodes(host, compiled.bundles);
    const diagnostics = [...compiled.diagnostics, ...contentDiagnostics];
    if (!options.allowCompileErrors) {
      // Compile errors and content errors stop an acquisition alike, each worded as what it is.
      const errors = compiled.diagnostics.filter(isBlockingError);
      const contentErrors = contentDiagnostics.filter(isBlockingError);
      if (errors.length) throw new PlayScriptCompileError(host.registry, errors, contentErrors);
      if (contentErrors.length) throw new PlayContentError(host.registry, contentErrors);
    }
    game.scripts = compiled.bundles;
    options.signal.throwIfAborted();
    const cpuBytes = documentBytes * 8;
    const cachedContent = root ? await scope.acquire(root, {
      key: `play-content:metadata-v2:${JSON.stringify([revisions.sort(([a], [b]) => a.localeCompare(b)), workingInputs, playPrefabTemplateInputs(host, documents), [...fontModes].sort(([a], [b]) => a.localeCompare(b)).map(([guid, modes]) => [guid, [...modes].sort()]), project.settings.fonts, project.settings.twoD, project.settings.audio.audioMixerGuid, runtimeValueContextKey(runtimeValues), dataTreeEntries.sort(([a], [b]) => a.localeCompare(b))])}`,
      // Packing reads the documents decoded above and no source chunk, so the closure's source bytes are not its
      // working memory: charged here, every closure over the temporary budget would be refused whatever its files.
      estimate: { sourceBytes: 0, decodedBytes: cpuBytes, temporaryBytes: 0 },
      load: async (_asset, signal) => {
        signal.throwIfAborted();
        // Baked bytes and collision arrays already belong to separate cache
        // entries. A metadata cache entry must never prolong their residency.
        const value = packedContentFromGame({ ...game, navmeshBytes: new Map(), audioReverbBytes: new Map(), componentChunks: new Map(), complexMeshes: new Map() });
        value.audioLibrary.sourceRevisions = new Map(audioRevisions);
        return { value, sourceBytes: 0, decodedBytes: cpuBytes, dispose: packedContentDisposer(value) };
      },
    }, { signal: options.signal, priority: options.priority, dependencies: "none", refresh: false }) : packedContentFromGame(game);
    // Each asset was read, or its catalog checked against storage, at its revision during this acquisition (or
    // earlier in the session, when trusted). The registry indexes every save, encode and bake, so one that landed
    // since shows here without reading storage again; the first in `revisions` order is reported.
    for (const [guid, revision] of revisions) {
      const current = host.registry.getByGuid(guid)?.locator?.revision;
      if (current !== revision) throw new SourceRevisionChangedError(`${describePlayAssetForMessage(host.registry, guid)} changed during runtime preparation; retry. Expected source revision ${revision}; found ${current ?? "none"}`);
    }
    const content = copyContainers(cachedContent);
    content.audioLibrary = copyContainers(cachedContent.audioLibrary);
    content.particleLibrary = copyContainers(cachedContent.particleLibrary);
    content.navmeshByScene = game.navmeshBytes;
    content.navmeshBytes = game.navmeshBytes.get(game.manifest.startupSceneGuid) ?? null;
    content.audioReverbByScene = game.audioReverbBytes;
    content.audioReverbBytes = game.audioReverbBytes.get(game.manifest.startupSceneGuid) ?? null;
    content.componentChunks = game.componentChunks!;
    content.complexMeshes = complexMeshes;
    ownedContent = content;
    for (const [guid, bytes] of game.fontBytes) {
      if (!(bytes.buffer instanceof ArrayBuffer)) throw new Error(`${describePlayAssetForMessage(host.registry, guid)}: storage returned an unsupported shared source buffer`);
      fonts.push({ guid, family: game.fontFamilies.get(guid) ?? guid,
        bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) });
    }
    const sources: SceneSourceAssets = {
      assets: {
        modelSources: installCachedModelBlobs(game.modelBytes), modelPayloads: content.modelPayloads,
        modelClipAnimationGuids: content.modelClipAnimationGuids, retargetAnimationLoads: content.retargetAnimationLoads,
        textureBytes: installCachedTextureBlobs(game.textureBytes), texturePixelSizes: content.texturePixelSizes, areaEmissions: game.areaEmissions,
        spritePayloads: content.spritePayloads, spriteAnimations: content.spriteAnimationPayloads,
        tilemaps: content.tilemapPayloads, tilesets: content.tilesetPayloads, waters: content.waterPayloads,
        renderTargets: content.renderTargets, renderTargetTextures: content.renderTargetTextures,
        fontFacetypeBytes: game.fontFacetypeBytes, fontMsdfJson: game.fontMsdfJson, fontMsdfPng: installCachedTextureBlobs(game.fontMsdfPng),
        ...playText2DFontStacks(host, game.fontFamilies),
        pixelsPerUnit: content.pixelsPerUnit, sortingLayers: content.sortingLayers,
      },
      materialDocuments: content.materialDocuments, materialFunctions: content.materialFunctions,
      particleLibrary: content.particleLibrary, audioLibrary: content.audioLibrary,
      fonts,
      // What its Classes may spawn, and the generic kinds when it may spawn a Class it does not hold (a Load on Demand one).
      spawnableLights: spawnableLightsOfLoad({
        scripts: game.scripts, assets: [...required].map((guid) => ({ guid, dependencies: host.registry.dependenciesFor(guid) })),
        isClass: (guid) => isClassAssetType(host.registry.getByGuid(guid)?.header.type),
      }),
    };
    controls.push(...packedPlayControls(content).filter((control) => control.type !== "loadNavMesh"));
    // Scene Layer text in the game worker lays out from these Fonts as this page draws them, measured once they load.
    const layoutFonts = await measureText2DLayoutFonts(sources.assets ?? {}, fonts,
      [...game.sceneLayers.values()].flatMap((layer) => text2DLayoutTexts(layer.actors)));
    if (layoutFonts) {
      game.text2dLayoutFonts!.set(`load:${++layoutFontLoads}`, layoutFonts);
      controls.push({ type: "loadText2DLayoutFonts", fonts: layoutFonts });
    }
    if (game.scripts.length) controls.unshift({ type: "loadScripts", scripts: game.scripts });
    /** On-demand fallback for a Model the content scan did not mark (for example a script switching Collision Mode). */
    const cookComplexCollision = async (guid: string): Promise<CollisionTriangleMesh | null> => {
      const source = released ? undefined : game.modelBytes.get(guid);
      if (!source) return null;
      return cookModelCollision(guid, source, game.modelPayloads.get(guid) ?? normalizeModelPayload({}), options.signal);
    };
    // `contentDiagnostics`: the rows of `diagnostics` the content checks made, which Play's dialog words apart from compile errors.
    let checked = { generation: host.registry.generation - 1, current: true };
    // An asset open at the start of Play is read from that copy all session, so saving it changes nothing for the game.
    const current = () => {
      const { generation } = host.registry;
      if (checked.current && checked.generation !== generation) checked = { generation, current: [...catalogRevisions].every(([guid, revision]) =>
        host.documentOverrides?.has(guid) || host.registry.getByGuid(guid)?.locator?.revision === revision) };
      return checked.current;
    };
    const result = { game, content, sources, controls, required, coverage: { dependencies, describe: (guids: readonly string[]) => describePlayAssetsForMessage(host.registry, guids), typeOf: (guid: string) => host.registry.getByGuid(guid)?.header.type, current }, audioChunks, diagnostics, contentDiagnostics, release, cookComplexCollision };
    if (compiledSource) compiledScriptsSources.set(result, compiledSource);
    return result;
  } catch (error) {
    release();
    // A required asset whose document or source data could not be loaded is reported like one the walk could not
    // resolve; the problem's message names the asset and what uses it, and its cause is the loader's error.
    if (readingSources && error instanceof AssetLoadError && (error.code === "missing" || error.code === "load") && required.has(error.assetId)
      && !options.signal.aborted && !playRequiredAssetErrorOf(error)) {
      throw await playRequiredAssetError(problemContext(host, referrers, options.signal), [{ guid: error.assetId, code: PLAY_UNREADABLE_ASSET_CODE, cause: error }]);
    }
    throw error;
  }
}

/**
 * Cache installed Blobs per immutable `AssetCache`-owned `Uint8Array` chunk so repeated Play startup
 * command acquisitions reuse the exact same `Blob` identity without re-hashing or copying bytes.
 */
const cachedInstalledTextureBlobs = new WeakMap<Uint8Array, Blob>();
const cachedInstalledModelBlobs = new WeakMap<Uint8Array, Blob>();

function installCachedTextureBlobs(bytes: ReadonlyMap<string, Uint8Array>): Map<string, Blob> {
  const result = new Map<string, Blob>();
  for (const [guid, source] of bytes) {
    let blob = cachedInstalledTextureBlobs.get(source);
    if (!blob) {
      blob = installTextureSource(source);
      cachedInstalledTextureBlobs.set(source, blob);
    }
    result.set(guid, blob);
  }
  return result;
}

function installCachedModelBlobs(bytes: ReadonlyMap<string, Uint8Array>): Map<string, Blob> {
  const result = new Map<string, Blob>();
  for (const [guid, source] of bytes) {
    let blob = cachedInstalledModelBlobs.get(source);
    if (!blob) {
      blob = installAssetBytes(source, "model/gltf-binary");
      cachedInstalledModelBlobs.set(source, blob);
    }
    result.set(guid, blob);
  }
  return result;
}

type CompiledFontStacksResult = {
  fontDefaultGuid: string | null;
  fontCssStack: string;
  fontCssStackByGuid: ReadonlyMap<string, string>;
  fontPixelSize: number;
  fontPixelSizeByGuid: ReadonlyMap<string, number>;
};

const cachedDefaultFontStacks = new WeakMap<PlayAssetSourceHost, { key: string; value: CompiledFontStacksResult }>();

function hasFontOverride(host: PlayAssetSourceHost): boolean {
  if (!host.documentOverrides || host.documentOverrides.size === 0) return false;
  for (const guid of host.documentOverrides.keys()) {
    if (host.registry.getByGuid(guid)?.header.type === "Font") return true;
  }
  return false;
}

/**
 * Bitmap 2D Text stacks for every project Font, as the Scene Viewport and the exported player compile them:
 * the Font, its fallbacks, the project default Font, then the global fallback. Engine source unions keep the
 * last acquisition's default stack, so each acquisition publishes the whole project's stacks. A prepared
 * Font's family is the one its FontFace registers under.
 */
function playText2DFontStacks(host: PlayAssetSourceHost, preparedFamilies: ReadonlyMap<string, string>): CompiledFontStacksResult {
  const { defaultFontGuid, globalFallback } = host.project.settings.fonts;
  const generation = host.registry.generation;
  if (preparedFamilies.size === 0 && typeof generation === "number" && !hasFontOverride(host)) {
    const key = `${generation}\0${defaultFontGuid ?? ""}\0${globalFallback}`;
    const hit = cachedDefaultFontStacks.get(host);
    if (hit && hit.key === key) return hit.value;
    const value = computePlayText2DFontStacks(host, preparedFamilies);
    cachedDefaultFontStacks.set(host, { key, value });
    return value;
  }
  return computePlayText2DFontStacks(host, preparedFamilies);
}

function computePlayText2DFontStacks(host: PlayAssetSourceHost, preparedFamilies: ReadonlyMap<string, string>): CompiledFontStacksResult {
  const fonts = host.registry.list({ type: "Font" }).map((asset) => {
    const guid = asset.header.guid;
    const payload = normalizeFontPayload(host.documentOverrides?.get(guid)?.payload ?? asset.header.payload, asset.header.name);
    return { guid, family: preparedFamilies.get(guid) ?? payload.family, fallbackGuids: payload.fallbackGuids, pixelSize: payload.pixelSize };
  });
  const compiled = compileText2DFontStacks({
    fonts, defaultFontGuid: host.project.settings.fonts.defaultFontGuid, globalFallback: host.project.settings.fonts.globalFallback,
  });
  return {
    fontDefaultGuid: host.project.settings.fonts.defaultFontGuid ?? null,
    fontCssStack: compiled.defaultStack, fontCssStackByGuid: compiled.byGuid,
    fontPixelSize: compiled.defaultPixelSize, fontPixelSizeByGuid: compiled.pixelSizeByGuid,
  };
}

export const SCRIPT_ASSET_TYPES: ReadonlySet<string> = new Set(["Class", "Code", "AnimationGraph3D", "AnimationGraph2D"]);
/** Assets that may embed a script (SceneScript, SceneLayerScript). */
export const EMBEDDED_SCRIPT_OWNER_TYPES: ReadonlySet<string> = new Set(["Scene", "SceneLayer"]);
const COMPILE_INPUT_TYPES = new Set([...SCRIPT_ASSET_TYPES, "InputAction", "InputAxis", "DataDefinition", "DataTree", "Enum", "Structure", "ScriptInterface", "GlobalEvent"]);
/**
 * Assets the Play compile reads project-wide, beyond its closure: class lineage and palette, the typed
 * catalogs, Material domains, and the Timelines with their clip assets.
 */
const COMPILE_CATALOG_TYPES = new Set([...COMPILE_INPUT_TYPES, "Material", "MaterialInstance", "Timeline", "TimelineClip2D", "TimelineClip3D"]);

type EmbeddedScriptOwner = { script?: unknown; actors?: unknown; timelineClips?: unknown };

/** `embeddedScriptKey` per document payload object, which no one changes: an edit makes a new payload, a save a new revision. */
const embeddedScriptKeys = new WeakMap<object, { guid: string; key: string }>();

/**
 * What of a Scene's or Scene Layer's payload its compile reads, as a key: its script with what its Get <Actor>, Get
 * <Component> and Get <Timeline Clip> nodes are checked against; empty without a script. Serialized once per payload
 * object (`playDocumentOverrides` keys an open document's identity the same way), so a Play or Scene switch that reads
 * the same documents does not serialize their script graphs again.
 */
function embeddedScriptKey(guid: string, payload: Record<string, unknown>): string {
  const memo = embeddedScriptKeys.get(payload);
  if (memo?.guid === guid) return memo.key;
  const owner = payload as EmbeddedScriptOwner;
  const scene = payload as Partial<Pick<SerializedScene, "actors" | "timelineClips">>;
  const key = owner.script ? JSON.stringify([owner.script, ownedActorsOfScene({ actors: Array.isArray(scene.actors) ? scene.actors : [] }),
    ownedTimelineClipsOfScene(guid, { timelineClips: Array.isArray(scene.timelineClips) ? scene.timelineClips : [] })]) : "";
  embeddedScriptKeys.set(payload, { guid, key });
  return key;
}

const compileCatalogKeys = new WeakMap<PlayAssetSourceHost, { generation: number; key: string }>();

/** `playCompileCatalog` as a cache key, built once per host while the registry's catalog stays unchanged. */
function playCompileCatalogKey(host: PlayAssetSourceHost): string {
  const { generation } = host.registry;
  const memo = compileCatalogKeys.get(host);
  if (memo && memo.generation === generation) return memo.key;
  const key = JSON.stringify(playCompileCatalog(host));
  if (typeof generation === "number") compileCatalogKeys.set(host, { generation, key });
  return key;
}

/**
 * What the Play compile reads across the project: each catalog asset's identity and current revision
 * (or its working document), and each Scene's and Scene Layer's identity and Timeline Clips. Other
 * header changes (texture encodes, imports) and Scene edits that leave the clips alone keep compiled
 * scripts cached; the closure's own documents are keyed separately.
 */
function playCompileCatalog(host: PlayAssetSourceHost): unknown[] {
  return host.registry.list().flatMap((asset): unknown[] => {
    const { guid, type, name } = asset.header;
    const override = host.documentOverrides?.get(guid);
    if (EMBEDDED_SCRIPT_OWNER_TYPES.has(type)) {
      const clips = override ? timelineClipSummaries((override.payload as EmbeddedScriptOwner).timelineClips as SerializedScene["timelineClips"])
        : readTimelineClipSummaries(asset.header.payload);
      return [[guid, asset.path, type, name, clips]];
    }
    if (!COMPILE_CATALOG_TYPES.has(type)) return [];
    const revision = override?.cacheKey ?? asset.locator?.revision ?? JSON.stringify(asset.header.payload ?? null);
    return [[guid, asset.path, type, name, asset.header.parentClass ?? null, revision]];
  });
}

/**
 * The clips the Animation Graph checks read (`animGraphDocumentDiagnostics`): an Animation's Skeleton or root motion
 * changes a graph's problems without changing the graph.
 */
function animGraphClipCatalogKey(host: PlayAssetSourceHost): string {
  return JSON.stringify(animGraphClipCatalog(host.registry.list()));
}

/** The default Save Game that Get and Set Save nodes compile against. */
function defaultSaveGame(host: PlayAssetSourceHost) {
  const guid = host.project.settings.saveGame.definitionGuid;
  const asset = guid ? host.registry.getByGuid(guid) : undefined;
  return asset?.header.type === "SaveGame" ? asset : undefined;
}

/** The default Save Game's current revision or working document. */
function defaultSaveGameKey(host: PlayAssetSourceHost): string[] | null {
  const asset = defaultSaveGame(host);
  if (!asset) return null;
  const { guid } = asset.header;
  return [guid, host.documentOverrides?.get(guid)?.cacheKey ?? asset.locator?.revision ?? JSON.stringify(asset.header.payload ?? null)];
}

/** Drop cache-owned containers without mutating authored payload objects. */
function releasePackedContent(content: PackedGameContent): void {
  const record = content as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (value instanceof Map) value.clear();
    else if (Array.isArray(value)) record[key] = [];
  }
  for (const value of Object.values(content.audioLibrary)) if (value instanceof Map) value.clear();
  for (const value of Object.values(content.particleLibrary)) if (value instanceof Map) value.clear();
  content.navmeshBytes = null;
  content.audioReverbBytes = null;
}

export type PreparedPlaySources = Awaited<ReturnType<typeof acquirePlayAssetSources>>;

/** Rebuild only container unions; retained collision/animation results are reused. */
export function mergePreparedPlaySources(entries: Iterable<PreparedPlaySources>) {
  const prepared = [...entries];
  if (!prepared.length) return null;
  const first = prepared[0];
  const game = copyContainers(first.game);
  // The manifest's asset list (for example the Audio GUIDs Play Sound accepts) is a union too.
  game.manifest = copyContainers(first.game.manifest);
  const content = copyContainers(first.content);
  content.audioLibrary = copyContainers(first.content.audioLibrary);
  content.particleLibrary = copyContainers(first.content.particleLibrary);
  const rest = prepared.slice(1);
  mergeContainers(game, rest.map((next) => next.game));
  mergeContainers(game.manifest, rest.map((next) => next.game.manifest));
  mergeContainers(content, rest.map((next) => next.content));
  mergeContainers(content.audioLibrary, rest.map((next) => next.content.audioLibrary));
  mergeContainers(content.particleLibrary, rest.map((next) => next.content.particleLibrary));
  // A record by guid, which the container unions leave alone.
  content.globalParameterCatalog = Object.assign({}, ...prepared.map((next) => next.content.globalParameterCatalog));
  const controls = packedSourceControls(game, content);
  return { game, content, controls };
}

/**
 * Merged source controls for the live preparations, rebuilt only when the set of
 * preparations changes. Append-only additions merge incrementally in O(delta) and
 * reuse the existing controls array reference when the new preparation adds no
 * unseen or changed entries, avoiding O(N^2) rebuilds during Play startup. Such a
 * preparation also leaves without a rebuild: a sound the Scene already holds plays
 * and ends on the same union.
 * `reset` drops the retained union at session end.
 */
export function createMergedPlaySourceControls(entries: () => Iterable<PreparedPlaySources>): {
  (): ControlMessage[];
  reset(): void;
} {
  let members: PreparedPlaySources[] = [];
  /** Members that added nothing to the ones before them; the union holds without them while those others stay. */
  let redundant = new Set<PreparedPlaySources>();
  let state: {
    game: PreparedPlaySources["game"];
    content: PreparedPlaySources["content"];
    controls: ControlMessage[];
  } | null = null;
  const get = () => {
    const current = [...entries()];
    if (state && current.length === members.length && current.every((entry, index) => entry === members[index])) {
      return state.controls;
    }
    if (!current.length) {
      members = [];
      redundant.clear();
      state = null;
      return emptyPlaySourceControls();
    }
    if (state && redundant.size) {
      const live = new Set(current);
      const kept = members.filter((entry) => live.has(entry) || !redundant.has(entry));
      if (kept.length < members.length) {
        for (const entry of redundant) if (!live.has(entry)) redundant.delete(entry);
        members = kept;
        if (current.length === members.length && current.every((entry, index) => entry === members[index])) return state.controls;
      }
    }
    if (
      state &&
      current.length > members.length &&
      members.every((entry, index) => current[index] === entry)
    ) {
      const added = current.slice(members.length);
      let anyChanged = false;
      for (const next of added) {
        let changed = false;
        if (mergeContainersDetectingChange(state.game, next.game)) changed = true;
        if (mergeContainersDetectingChange(state.game.manifest, next.game.manifest)) changed = true;
        if (mergeContainersDetectingChange(state.content, next.content)) changed = true;
        if (mergeContainersDetectingChange(state.content.audioLibrary, next.content.audioLibrary)) changed = true;
        if (mergeContainersDetectingChange(state.content.particleLibrary, next.content.particleLibrary)) changed = true;
        const collections = { ...state.content.globalParameterCatalog, ...next.content.globalParameterCatalog };
        if (!sameMergedValue(state.content.globalParameterCatalog, collections)) {
          state.content.globalParameterCatalog = collections;
          changed = true;
        }
        if (changed) anyChanged = true;
        else redundant.add(next);
      }
      members = current;
      if (anyChanged) state.controls = packedSourceControls(state.game, state.content);
      return state.controls;
    }
    members = current;
    redundant = new Set();
    state = mergePreparedPlaySources(current);
    return state?.controls ?? emptyPlaySourceControls();
  };
  get.reset = () => { members = []; redundant.clear(); state = null; };
  return get;
}

export function emptyPlaySourceControls(): ControlMessage[] {
  return [
    { type: "loadScripts", scripts: [], spawn: [], replace: true },
    { type: "loadSceneContent", assetGuids: [] },
    { type: "loadModels", models: [], complexMeshes: [] },
    { type: "loadSprites", sprites: [], spriteAnimations: [] },
    { type: "loadTilemaps", tilemaps: [], tilesets: [] },
    { type: "loadWater", waters: [] },
    { type: "loadAnimGraphs", graphs: [] },
    { type: "loadBehaviourTrees", trees: [], blackboards: [] },
  ];
}

function copyContainers<T extends object>(source: T): T {
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key,
    value instanceof Map ? new Map(value) : Array.isArray(value) ? [...value] : value,
  ])) as T;
}

/**
 * Union `sources` into `target` in one pass. Maps take the last value per id; GUID- or
 * class-keyed arrays take the last entry per key at the key's first position.
 */
function mergeContainers(target: object, sources: readonly object[]): void {
  const merged = target as Record<string, unknown>;
  const keyed = new Map<string, Map<unknown, unknown>>();
  for (const source of sources) {
    for (const [key, value] of Object.entries(source)) {
      const current = merged[key];
      if (current instanceof Map && value instanceof Map) {
        for (const [id, entry] of value) current.set(id, entry);
      } else if (Array.isArray(current) && Array.isArray(value) && value.length
        && typeof value[0] === "object" && value[0] !== null && ("guid" in value[0] || "classId" in value[0])) {
        let entries = keyed.get(key);
        if (!entries) keyed.set(key, entries = new Map(current.map(keyedEntry)));
        for (const entry of value) { const [id, item] = keyedEntry(entry); entries.set(id, item); }
      }
    }
  }
  for (const [key, entries] of keyed) merged[key] = [...entries.values()];
}

function keyedEntry(entry: { guid?: string; classId?: string }): [unknown, unknown] {
  return [entry.guid ?? entry.classId, entry];
}

function sameMergedValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b) || a instanceof ArrayBuffer || b instanceof ArrayBuffer) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const arrB = b as unknown[];
    if (a.length !== arrB.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!sameMergedValue(a[i], arrB[i])) return false;
    return true;
  }
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !sameMergedValue(v, b.get(k))) return false;
    return true;
  }
  if (Object.getPrototypeOf(a) !== Object.prototype) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(b, key)) return false;
    if (!sameMergedValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/** Merge a single appended `source` container into `target`, returning true if any key changed. */
function mergeContainersDetectingChange(target: object, source: object): boolean {
  const merged = target as Record<string, unknown>;
  let changed = false;
  for (const [key, value] of Object.entries(source)) {
    const current = merged[key];
    if (current instanceof Map && value instanceof Map) {
      for (const [id, entry] of value) {
        if (!current.has(id) || !sameMergedValue(current.get(id), entry)) {
          current.set(id, entry);
          changed = true;
        }
      }
    } else if (
      Array.isArray(current) && Array.isArray(value) && value.length
      && typeof value[0] === "object" && value[0] !== null && ("guid" in value[0] || "classId" in value[0])
    ) {
      const entries = new Map(current.map(keyedEntry));
      let arrayChanged = false;
      for (const entry of value) {
        const [id, item] = keyedEntry(entry);
        if (!entries.has(id) || !sameMergedValue(entries.get(id), item)) {
          entries.set(id, item);
          arrayChanged = true;
        }
      }
      if (arrayChanged) {
        merged[key] = [...entries.values()];
        changed = true;
      }
    }
  }
  return changed;
}
