import type { CodeGraphCompileClass } from "./script-compiler";
import type { PlayFrameCap, SaveGameConfiguration } from "@haptic/core";
import { CODE_ASSET_TYPE, assetTypeLabel, isExtensionAssetType, areaEmissionTextureGuids, classIdForAssetPath, isAnimGraphAssetType, isClassAssetType, isEditorOnlyAsset, isFoliageChunkId, isInputAssetType, normalizeEmbeddedScript, normalizeInputAssetPayload, renderEffectsAssetGuids } from "@haptic/core";
import {
  collectExportReachability,
  exportAssetForm,
  exportGame,
  NAVMESH_EXPORT_TYPE,
  navmeshExportGuid,
  AUDIO_REVERB_EXPORT_TYPE,
  audioReverbExportGuid,
  FOLIAGE_EXPORT_TYPE,
  LANDSCAPE_EXPORT_TYPE,
  foliageExportGuid,
  landscapeExportGuid,
  FONT_FACETYPE_EXPORT_TYPE,
  AREA_EMISSION_EXPORT_TYPE,
  areaEmissionExportGuid,
  FONT_MSDF_ATLAS_EXPORT_TYPE,
  FONT_MSDF_EXPORT_TYPE,
  fontFacetypeExportGuid,
  fontMsdfAtlasExportGuid,
  fontMsdfExportGuid,
  type ExportAssetBytes,
  type ExportIndexedAsset,
  type ExportReachability,
  type ExportRootInput,
  type ExportArtifact,
  editorPreviewModelGuid,
} from "@haptic/exporter";
import {
  defaultExportPreset,
  type ExportPreset,
  type PluginEnableOverride,
  type RenderProjectSettings,
  type RenderSettings,
  type SceneLayerPostProcessEntry,
  isErr,
  isOk,
  type Result,
  type SerializedGraph,
  type SerializedScene,
  type TagRegistry,
} from "@haptic/core";
import {
  lazyClassAliasIndex,
  normalizeFontPayload,
  resolveDependenciesWithClassAliases,
  resolveDescriptorEnabled,
  ENGINE_BUILT_IN_ASSET_GUIDS,
  ENGINE_BUILT_IN_FONTS,
  resolvePluginGraph,
  sceneLayerPostProcessAssetGuids,
  type IndexedAsset,
  type PluginGraphInput,
  type PluginSource,
  type TextureSampler,
} from "@haptic/assets";
import {
  missingPackedMaterialTextureGuids,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  type MaterialDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import type { ScriptBundleEntry } from "@haptic/bridge";
import { AudioReverbBakeUnsavedError } from "../lib/audio-reverb-bake";
import { embeddedScriptHost } from "../lib/embedded-script";
import { offExtensionSentence, type PlayAssetProblemContext } from "./play-asset-problems";
import { trustGateFindings, untrustedNodesMessage, type TrustGateFinding } from "./trust-gate";

/** The pack entry type the player loads as compiled script code (`packages/exporter` `export-game.ts`, `apps/player` `artifact.ts`). */
const COMPILED_SCRIPT_EXPORT_TYPE = "CompiledScript";
import { requireSaveGameDefinition, runtimeSaveGameDefinition } from "../lib/save-game-catalog";
import { missingSaveFieldMessage, missingSaveFieldName } from "../lib/save-game-field-nodes";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { documentValuesForRuntime, runtimeValueContextFromAssets, RUNTIME_VALUE_CONTEXT_TYPES, RUNTIME_VALUE_DOCUMENT_TYPES, type RuntimeValueContext } from "../lib/runtime-document-values";

/** A JSON document's bytes as the game reads them (`documentValuesForRuntime`); the same bytes when nothing changes. */
function documentBytesForRuntime(type: string, bytes: Uint8Array, context: RuntimeValueContext): Uint8Array {
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { return bytes; }
  const translated = documentValuesForRuntime(type, payload, context);
  return translated === payload || JSON.stringify(translated) === JSON.stringify(payload)
    ? bytes : new TextEncoder().encode(JSON.stringify(translated));
}

export function assetsFromIndexed(
  list: ReadonlyArray<IndexedAsset>,
): ExportIndexedAsset[] {
  const aliases = lazyClassAliasIndex(list);
  return list.map((asset) => {
    const unresolved: string[] = [];
    const requiredDependencies = asset.header.requiredDependencies
      ? resolveDependenciesWithClassAliases(asset.header, aliases, true, (classId) => { unresolved.push(classId); }) : undefined;
    return {
      guid: asset.header.guid,
      type: asset.header.type,
      name: asset.header.name,
      path: asset.path,
      parentClass: asset.header.parentClass ?? null,
      dependencies: resolveDependenciesWithClassAliases(asset.header, aliases),
      requiredDependencies,
      requiredVariableNames: asset.header.requiredVariableNames,
      classReferences: asset.header.classReferences,
      requiredClassReferences: asset.header.requiredClassReferences,
      ...(unresolved.length > 0 ? { unresolvedRequiredClasses: unresolved } : {}),
      consoleCommand: asset.header.consoleCommand,
      packageQueries: asset.header.packageQueries,
      rootId: asset.rootId,
      ...(asset.header.type === CODE_ASSET_TYPE ? { codeHeader: asset.header.payload } : {}),
    };
  });
}

/**
 * The roots that the project settings add to a packaged set, shared by game
 * exports and the asset catalog Editor Play lists.
 */
export function exportRootSettings(settings: {
  saveGameDefinitionGuid?: string | null;
  defaultFontGuid?: string | null;
  gameInstanceClass?: string | null;
  audioMixerGuid?: string | null;
  renderSettings: RenderProjectSettings;
  sceneLayerPostProcessStack?: readonly SceneLayerPostProcessEntry[];
  alwaysPackageFolders?: readonly string[];
}): Pick<ExportRootInput, "saveGameDefinitionGuid" | "gameInstanceClass" | "audioMixerGuid" | "renderAssetGuids" | "projectLutGuid" | "defaultFontGuid" | "alwaysPackageFolders"> {
  return {
    saveGameDefinitionGuid: settings.saveGameDefinitionGuid,
    gameInstanceClass: settings.gameInstanceClass,
    audioMixerGuid: settings.audioMixerGuid,
    renderAssetGuids: [...renderEffectsAssetGuids(settings.renderSettings.effects),
      ...sceneLayerPostProcessAssetGuids(settings.sceneLayerPostProcessStack)],
    projectLutGuid: settings.renderSettings.effects?.colorGrading.lutTextureGuid ?? null,
    // Not a root: an export ships it only when a reached text may draw with it.
    defaultFontGuid: settings.defaultFontGuid ?? null,
    alwaysPackageFolders: settings.alwaysPackageFolders,
  };
}

/** A plugin as export resolves it; `source` tells a bundled built-in plugin (always on) from the rest. */
export type ExportPluginDescriptor = PluginGraphInput & { source?: PluginSource };

export type CollectExportGameParams = {
  projectId?: string;
  saveGameSettings?: import("@haptic/core").SaveGameProjectSettings;
  project?: { name: string; version: string; buildNumber: number };
  /** Project Settings Display Name, resolved: the page's title. */
  displayName?: string;
  startupSceneGuid: string | null;
  gameInstanceClass?: string | null;
  audioMixerGuid?: string | null;
  occlusionEnabled?: boolean;
  reverbWetScale?: number;
  reverbDecayScale?: number;
  reverbDampingScale?: number;
  /** Project Always Package Folders: their assets ship even when unreferenced. */
  alwaysPackageFolders?: readonly string[];
  assets: ExportIndexedAsset[];
  plugins: readonly ExportPluginDescriptor[];
  projectPluginOverrides: Record<string, PluginEnableOverride>;
  preset?: ExportPreset;
  parentOf: (classId: string) => string | null | undefined;
  sceneByGuid: (guid: string) => SerializedScene | null;
  graphByGuid: (guid: string) => SerializedGraph | null;
  /** Throws for an asset whose bytes failed to load; the export then fails. */
  bytesByGuid: (guid: string) => Uint8Array | null;
  /** Pre-verified chunk SHA-256 hex digest for `bytesByGuid(guid)` when unmodified. */
  sha256ByGuid?: (guid: string) => string | undefined;
  payloadByGuid?: (guid: string) => unknown | null;
  /** An asset's saved header payload, which scripts compile against where the game does not ship its document. */
  headerPayloadByGuid?: (guid: string) => Record<string, unknown> | undefined;
  navmeshByGuid?: (guid: string) => Uint8Array | null;
  fontFacetypeBytesByGuid?: (guid: string) => Uint8Array | null;
  areaEmissionBytesByGuid?: (guid: string) => Uint8Array | null;
  fontMsdfJsonByGuid?: (guid: string) => Uint8Array | null;
  fontMsdfPngByGuid?: (guid: string) => Uint8Array | null;
  /** Throws for a Scene whose reverb could not be baked or saved; a reached one fails the export. */
  audioReverbByGuid?: (guid: string) => Uint8Array | null;
  /** Raw binary Landscape (`HPLD`) and Foliage (`HPFG`) chunks owned by a Scene. */
  componentChunksByGuid?: (guid: string) => ReadonlyArray<{ chunkId: string; bytes: Uint8Array; sha256?: string }>;
  /** The project's rendering settings with the packaged Scalability (`packagedScalability`): the game's starting values. */
  renderSettings: RenderSettings;
  defaultFontGuid?: string | null;
  /** Project Global Fallback, written to game.json for the player's font stacks. */
  globalFallback?: string;
  playFrameCap: PlayFrameCap;
  garbageCollectionIntervalSeconds?: number;
  physicsRate?: number;
  maxPhysicsStepsPerFrame?: number;
  touchMinTargetPx?: number;
  pixelsPerUnit?: number;
  sortingLayers?: readonly string[];
  pixelPerfect?: boolean;
  /** Nearest Texture Filtering as the game draws it (`nearestTextureFiltering`). */
  nearestTextures?: boolean;
  textureSamplers?: Readonly<Record<string, TextureSampler>>;
  physicsWorld: "2d" | "3d";
  /** The platform the game is packaged for: its platform directives and modules apply. */
  platform: import("@haptic/core").BuildPlatform;
  /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`). */
  collisionPresets?: readonly import("@haptic/core").CollisionPreset[];
  /** Project color palettes (`ProjectSettings.colorPalettes`); all of them ship. */
  colorPalettes?: readonly import("@haptic/core").ColorPalette[];
  infiniteLoopDetection?: boolean;
  loopCount?: number;
  focusNavigation?: import("@haptic/core").FocusNavigationSettings;
  /** Project Scene Layer post-processing passes: a closure root, written to `game.json`. */
  sceneLayerPostProcessStack?: SceneLayerPostProcessEntry[];
  tagRegistry?: TagRegistry;
  playerFiles: Map<string, Uint8Array>;
  /** Game libraries of enabled gameplay Extensions, dependencies first. */
  extensionLibraries?: readonly import("@haptic/core").ExtensionGameLibrary[];
  /** Preview Build keeps Development Only nodes. */
  previewBuild?: boolean;
  onPhase?: (phase: "Compiling" | "Writing Pack") => void;
  /**
   * Workspace Trust for trust-gated nodes (`EditorExtensionService.assertTrustGatedNodesAllowed`):
   * called with what the compiled scripts carry (Execute Script, Open URL, Extension nodes) before
   * anything is packed; it throws to refuse. Omitted, the export refuses every such script.
   */
  assertTrustGatedNodesAllowed?: (findings: readonly TrustGateFinding[]) => void;
  /** Project Settings App Icon, rendered at every package size. */
  appIcon?: import("@haptic/exporter").AppIconImages;
};

/**
 * Built-in Engine Content the game needs that this editor could not load (its bundled catalog failed): exporting
 * without it would pack a game whose text cannot find its Font, so the export stops and says why.
 */
export function missingBuiltInAssetError(unresolvedRefs: ExportReachability["unresolvedRefs"], defaultFontGuid?: string | null): string | null {
  const missing = [...unresolvedRefs.keys()].filter((guid) => ENGINE_BUILT_IN_ASSET_GUIDS.has(guid));
  if (missing.length === 0) return null;
  const names = missing.map((guid) => ENGINE_BUILT_IN_FONTS.find((font) => font.guid === guid)?.name ?? guid).sort();
  const what = missing.length === 1 && missing[0] === defaultFontGuid
    ? `the Default Font, built-in ${names[0]},`
    : `the built-in ${names.join(", ")}`;
  return `The game uses ${what} but Engine Content could not be loaded. Reopen the project when Haptic can read its files, then export again.`;
}

/** An asset as export messages name it: `Texture "Wood" (assets/Wood.hasset)`. */
function namedAsset(asset: ExportIndexedAsset): string {
  return `${assetTypeLabel(asset.type)} "${asset.name}" (${asset.path ?? asset.guid})`;
}

/** Why an export leaves out a new asset no save has written, and what includes it. */
const NOT_SAVED = "it is not saved yet. Save All to include it";

/** In place of a Project Settings row: the Scene that Start in Open Scene plays. */
export const OPEN_SCENE = Symbol("open Scene");

function settingNamesLeftOut(label: string | typeof OPEN_SCENE, asset: ExportIndexedAsset, why: string): string {
  if (label === OPEN_SCENE) return `The open ${namedAsset(asset)} is left out: ${why}.`;
  return `Project Settings > ${label} names ${namedAsset(asset)}, which the export leaves out: ${why}.`;
}

type LeftOutFrom = { unsavedPaths: ReadonlySet<string>; plugins: readonly ExportPluginDescriptor[] };

/** Why an export leaves out `asset`: no save has written it, or its plugin is disabled. */
function leftOutReason(asset: ExportIndexedAsset, { unsavedPaths, plugins }: LeftOutFrom): string {
  if (asset.path && unsavedPaths.has(asset.path)) return NOT_SAVED;
  const plugin = plugins.find((entry) => asset.rootId === `plugin:${entry.pluginGuid}`);
  return `its plugin "${plugin?.settings.displayName ?? "Plugin"}" is disabled`;
}

/**
 * The Project Settings (their row's label and the guid they hold; `OPEN_SCENE`: the open Scene, which no row names) that
 * name one of `leftOut`, the assets the export leaves out. For those `leftOutReferenceProblems` never sees: without its Startup Scene nothing is walked, and the App
 * Icon is not part of what the game loads.
 */
export function leftOutSettingProblems(settings: ReadonlyArray<readonly [label: string | typeof OPEN_SCENE, guid: string | null]>, leftOut: readonly ExportIndexedAsset[], from: LeftOutFrom): string[] {
  return settings.flatMap(([label, guid]) => {
    const asset = leftOut.find((entry) => entry.guid === guid);
    return asset ? [settingNamesLeftOut(label, asset, leftOutReason(asset, from))] : [];
  });
}

function missingRequiredAsset(owner: string, guid: string): string {
  return `${owner} requires asset ${guid}, which is not in the project.`;
}

/**
 * References that would only be missing from the game. A Project Setting naming what the export cannot pack, and a
 * left-out Class or asset that a packed asset needs to load, fail the export; any other reference to a left-out asset
 * is a warning. `leftOut` holds the assets of the plugins the export leaves out and the new ones no save has written
 * (`unsavedPaths`), which `assets` lacks; an editor-only one would not ship either way. `setting` is the Project
 * Settings row naming a reference.
 */
export function leftOutReferenceProblems(options: {
  reachability: Pick<ExportReachability, "guids" | "unresolvedRefs">;
  assets: readonly ExportIndexedAsset[];
  leftOut: readonly ExportIndexedAsset[];
  unsavedPaths: ReadonlySet<string>;
  plugins: readonly ExportPluginDescriptor[];
  parentOf: (classId: string) => string | null | undefined;
  setting: (ref: string) => { label: string; what: string } | null;
  /** An extension that does not run and has the missing Class (`EditorExtensionService.offExtensionWith`). */
  offExtensionWith?: PlayAssetProblemContext["offExtensionWith"];
}): { errors: string[]; warnings: string[] } {
  const { reachability, parentOf } = options;
  const assets = new Map(options.assets.map((asset) => [asset.guid, asset]));
  const leftOut = new Map<string, ExportIndexedAsset>();
  for (const asset of options.leftOut) {
    leftOut.set(asset.guid, asset);
    if (isClassAssetType(asset.type) && asset.path) leftOut.set(classIdForAssetPath(asset.path), asset);
  }
  const reason = (asset: ExportIndexedAsset) => leftOutReason(asset, options);
  const errors = new Set<string>();
  const warnings: string[] = [];
  const required = new Set<string>();
  const advice = (ref: string) => {
    const extension = options.offExtensionWith?.(ref);
    return extension ? ` ${offExtensionSentence(extension)}` : "";
  };
  for (const guid of reachability.guids) {
    const asset = assets.get(guid);
    if (!asset) continue;
    const owner = `${assetTypeLabel(asset.type)} "${asset.name}"`;
    for (const ref of [...(asset.unresolvedRequiredClasses ?? []), ...(asset.requiredDependencies ?? []).filter((entry) => leftOut.has(entry))]) {
      required.add(ref);
      const named = leftOut.get(ref);
      errors.add(named ? `${owner} requires ${namedAsset(named)}, which the export could not pack: ${reason(named)}.`
        : options.assets.some((entry) => isClassAssetType(entry.type) && entry.path && classIdForAssetPath(entry.path) === ref)
          ? `${owner} requires Class ${ref}, which several assets are; give them distinct names.`
          : `${owner} requires Class ${ref}, which is not in the project.${advice(ref)}`);
    }
  }
  for (const [ref, from] of reachability.unresolvedRefs) {
    const named = leftOut.get(ref);
    const setting = options.setting(ref);
    if (setting) {
      errors.add(named ? settingNamesLeftOut(setting.label, named, reason(named))
        : `Project Settings > ${setting.label} names ${setting.what} that does not exist: ${ref}.${advice(ref)}`);
    } else if (named && from !== null && !required.has(ref) && !isEditorOnlyAsset({ type: named.type, parentClass: named.parentClass ?? null }, parentOf)) {
      const owner = assets.get(from)!;
      warnings.push(`${assetTypeLabel(owner.type)} "${owner.name}" uses ${namedAsset(named)}, which the export left out: ${reason(named)}.`);
    }
  }
  return { errors: [...errors], warnings };
}

export function resolveExportPluginGraph(
  plugins: readonly ExportPluginDescriptor[],
  projectOverrides: Record<string, PluginEnableOverride>,
  preset: ExportPreset,
): ReturnType<typeof resolvePluginGraph> {
  const enabled = plugins.filter((plugin) =>
    resolveDescriptorEnabled(
      { ...plugin, source: plugin.source ?? "project" },
      projectOverrides[plugin.pluginGuid]?.enabled,
      preset.pluginOverrides[plugin.pluginGuid]?.enabled,
    ),
  );
  const graph = resolvePluginGraph(enabled);
  // A plugin as a message names it: its display name, never its guid.
  const name = (guid: string | undefined) =>
    plugins.find((plugin) => plugin.pluginGuid === guid)?.settings.displayName;
  return {
    order: graph.order,
    diagnostics: graph.diagnostics.map((diagnostic) => {
      const plugin = name(diagnostic.pluginGuid) ?? "Plugin";
      const dependency = name(diagnostic.dependencyGuid);
      // Version warnings keep the graph's own message; the errors name what to change in the export preset.
      let message = diagnostic.message;
      switch (diagnostic.code) {
        case "plugin.missing":
          message = dependency
            ? `Enable or install "${dependency}", required by "${plugin}", or disable "${plugin}" in the export preset.`
            : `Install the plugin "${plugin}" needs, or disable "${plugin}" in the export preset.`;
          break;
        case "plugin.dependency_blocked":
          message = `"${plugin}" needs "${dependency ?? "a plugin"}", which cannot load. Fix its plugin errors, or disable "${plugin}" in the export preset.`;
          break;
        case "plugin.cycle":
          message = `${(diagnostic.plugins ?? []).map((guid) => `"${name(guid) ?? "Plugin"}"`).join(", ")} depend on each other in a loop. Remove one of the dependencies, or disable one of them in the export preset.`;
          break;
      }
      return { ...diagnostic, message };
    }),
  };
}

function packSceneGuidForAsset(
  guid: string,
  startupSceneGuid: string,
  reachabilityByScene: ReadonlyMap<string, ReadonlySet<string>>,
): string {
  if (reachabilityByScene.get(startupSceneGuid)?.has(guid))
    return startupSceneGuid;
  // Shared non-boot dependencies live with the lexicographically first scene.
  return (
    [...reachabilityByScene]
      .filter(([, guids]) => guids.has(guid))
      .map(([sceneGuid]) => sceneGuid)
      .sort()[0] ?? startupSceneGuid
  );
}

function decodeJsonPayload(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function texturePixelSizeFromPayload(
  payload: unknown,
): { width: number; height: number } | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as { width?: unknown; height?: unknown };
  const width = Number(record.width);
  const height = Number(record.height);
  if (!(width > 0) || !(height > 0)) return null;
  return { width, height };
}

function materialDocumentForExport(
  type: string,
  payload: unknown,
): MaterialDocument | MaterialFunctionDocument | null {
  if (payload == null) return null;
  if (type === "MaterialFunction") {
    return normalizeMaterialFunctionDocument(payload);
  }
  if (type === "Material") {
    return normalizeMaterialDocument(payload);
  }
  return null;
}

/** Packed Texture guids that have bytes, vs Material samples that do not. */
function packedMaterialTextureWarnings(
  assets: readonly ExportIndexedAsset[],
  closureGuids: ReadonlySet<string>,
  exportAssets: readonly ExportAssetBytes[],
  payloadByGuid?: (guid: string) => unknown | null,
): string[] {
  const packedTextureGuids = new Set<string>();
  const bytesByGuid = new Map<string, Uint8Array>();
  for (const asset of exportAssets) {
    bytesByGuid.set(asset.guid, asset.bytes);
    if (asset.type === "Texture" && asset.bytes.byteLength > 0) {
      packedTextureGuids.add(asset.guid);
    }
  }
  for (const asset of exportAssets) {
    if (asset.type !== "RenderTargetTexture") continue;
    const payload = payloadByGuid?.(asset.guid) ?? decodeJsonPayload(asset.bytes);
    const targetGuid = payload && typeof payload === "object" ? (payload as Record<string, unknown>).renderTargetGuid : null;
    if (typeof targetGuid === "string" && exportAssets.some((entry) => entry.guid === targetGuid && entry.type === "RenderTarget" && entry.bytes.byteLength > 0)) packedTextureGuids.add(asset.guid);
  }
  const documents: Array<MaterialDocument | MaterialFunctionDocument> = [];
  for (const guid of closureGuids) {
    const asset = assets.find((entry) => entry.guid === guid);
    if (
      !asset ||
      (asset.type !== "Material" && asset.type !== "MaterialFunction")
    ) {
      continue;
    }
    const packed = bytesByGuid.get(guid);
    const payload =
      payloadByGuid?.(guid) ?? (packed ? decodeJsonPayload(packed) : null);
    const document = materialDocumentForExport(asset.type, payload);
    if (document) documents.push(document);
  }
  return missingPackedMaterialTextureGuids(documents, packedTextureGuids).map(
    (guid) => `Packed Material samples Texture ${guid} with no bytes`,
  );
}

/**
 * The player loads every required dependency of a packed asset before the
 * asset, so an artifact that leaves one out cannot load it. Names the first.
 */
function unpackedRequiredDependency(
  manifest: ExportArtifact["manifest"],
  assets: readonly ExportIndexedAsset[],
  reached: ReadonlySet<string>,
  pluginEnabledGuids: ReadonlySet<string>,
): string | null {
  const packed = new Set(manifest.assets.map((entry) => entry.guid));
  for (const entry of manifest.assets) {
    for (const guid of entry.requiredDependencies ?? []) {
      if (packed.has(guid)) continue;
      const dependency = assets.find((asset) => asset.guid === guid);
      const owner = assets.find((asset) => asset.guid === (entry.ownerGuid ?? entry.guid));
      const requiredBy = owner ? `${assetTypeLabel(owner.type)} "${owner.name}"` : `${assetTypeLabel(entry.type)} ${entry.guid}`;
      if (!dependency) return missingRequiredAsset(requiredBy, guid);
      const named = namedAsset(dependency);
      const plugin = dependency.rootId.startsWith("plugin:") ? dependency.rootId.slice("plugin:".length) : null;
      const reason = plugin && !pluginEnabledGuids.has(plugin)
        ? "its plugin is disabled in the export preset"
        : isExtensionAssetType(dependency.type) ? "its extension's game library does not ship it (the extension is disabled, Editor Only, or does not declare the type for games)"
          : reached.has(guid) ? "it has no data to pack" : "it is Editor Only";
      return `${requiredBy} requires ${named}, which the export could not pack: ${reason}.`;
    }
  }
  return null;
}

export async function collectAndExportGame(
  params: CollectExportGameParams,
): Promise<Result<ExportArtifact, string>> {
  const preset = params.preset ?? defaultExportPreset();
  const bundleDebugger =
    params.previewBuild === true ? true : preset.bundleDebugger;
  const pluginGraph = resolveExportPluginGraph(
    params.plugins,
    params.projectPluginOverrides,
    preset,
  );
  const pluginErrors = pluginGraph.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (pluginErrors.length > 0) {
    return { ok: false, error: pluginErrors.map((diagnostic) => diagnostic.message).join("\n") };
  }
  const pluginEnabledGuids = new Set(pluginGraph.order.map((plugin) => plugin.pluginGuid));
  const closure = collectExportReachability({
    startupSceneGuid: params.startupSceneGuid,
    ...exportRootSettings({
      saveGameDefinitionGuid: params.saveGameSettings?.definitionGuid,
      defaultFontGuid: params.defaultFontGuid,
      gameInstanceClass: params.gameInstanceClass,
      audioMixerGuid: params.audioMixerGuid,
      renderSettings: params.renderSettings,
      sceneLayerPostProcessStack: params.sceneLayerPostProcessStack,
      alwaysPackageFolders: params.alwaysPackageFolders,
    }),
    assets: params.assets,
    pluginEnabledGuids,
    parentOf: params.parentOf,
    sceneByGuid: params.sceneByGuid,
    graphByGuid: params.graphByGuid,
    payloadByGuid: params.payloadByGuid,
  });
  if (isErr(closure)) {
    return { ok: false, error: closure.error };
  }
  const missingBuiltIn = missingBuiltInAssetError(closure.value.unresolvedRefs, params.defaultFontGuid);
  if (missingBuiltIn) return { ok: false, error: missingBuiltIn };

  const startup = params.startupSceneGuid!;
  const graphDocs: Array<{
    guid: string;
    path: string;
    /** The Class's display name, which messages name it by. */
    name: string;
    content: SerializedGraph;
    parentClassId?: string | null;
  }> = [];
  const animDocs: Array<{ guid: string; name: string; document: unknown }> = [];
  /** Code assets, compiled from their payload into the same script entries as graph Classes. */
  const codeDocs: Array<{ guid: string; path: string; name: string; content: unknown; parentClassId?: string | null }> = [];
  /** SceneScripts and SceneLayerScripts, compiled as their owner's `Scene:` / `SceneLayer:` class. */
  const embeddedDocs: Array<{ guid: string; content: SerializedGraph; classId: string; className: string; parentClassId: string }> = [];
  const exportAssets: ExportAssetBytes[] = [];
  // An extension's gameplay assets ship as values inside its game library, which the player links before any asset
  // loads, so a Hard reference to one is already satisfied and the player has no file to load for it.
  const libraryAssetGuids = new Set((params.extensionLibraries ?? []).flatMap((library) => library.assets.map((entry) => entry.guid)));
  // Stored Enum values are member ids; the game reads names (`documentValuesForRuntime`, shared with Play).
  const runtimeValues = runtimeValueContextFromAssets(params.assets.flatMap((asset) => {
    if (!RUNTIME_VALUE_CONTEXT_TYPES.has(asset.type)) return [];
    const payload = asset.type === "Class" ? params.graphByGuid(asset.guid)
      : asset.type === CODE_ASSET_TYPE ? asset.codeHeader : params.payloadByGuid?.(asset.guid);
    return payload ? [{ guid: asset.guid, type: asset.type, name: asset.name, path: asset.path, parentClass: asset.parentClass, payload }] : [];
  }), classGraphFromHeaderPayload);
  /** Each Texture an area light emits, with the first asset that names it. */
  const requiredEmissions = new Map<string, ExportIndexedAsset>();
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset) continue;
    const document = asset.type === "Scene" ? params.sceneByGuid(guid) : asset.type === "Class" ? params.graphByGuid(guid) : params.payloadByGuid?.(guid);
    for (const texture of areaEmissionTextureGuids(document)) if (!requiredEmissions.has(texture)) requiredEmissions.set(texture, asset);
  }
  for (const [guid, owner] of requiredEmissions) {
    const texture = params.assets.find((entry) => entry.guid === guid);
    if (!texture) return { ok: false, error: missingRequiredAsset(`${assetTypeLabel(owner.type)} "${owner.name}"`, guid) };
    try {
      if (!params.areaEmissionBytesByGuid?.(guid)) return { ok: false, error: `${namedAsset(texture)} needs Prepare Emission before export. Open the Texture asset and prepare its Area Light Emission.` };
    } catch (error) {
      return { ok: false, error: `${namedAsset(texture)} has Area Light Emission that cannot be read: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset) continue;
    // The player runs every packed entry of this type as code. Only this compile makes them (below), never a
    // project file: one whose header claims the type is refused, as it would ship code no gate has seen.
    if (asset.type === COMPILED_SCRIPT_EXPORT_TYPE) {
      return { ok: false, error: `${asset.name} (${asset.path ?? asset.guid}) claims to be compiled script code, which only Haptic's compiler makes. Remove it from the project to package.` };
    }
    if (asset.type === "Class") {
      const graph = params.graphByGuid(guid);
      if (graph) {
        graphDocs.push({
          guid,
          // The class id comes from the file path, as in Play and the runtime catalog.
          path: asset.path ?? asset.name,
          name: asset.name,
          content: graph,
          parentClassId: asset.parentClass,
        });
      }
    }
    if (isAnimGraphAssetType(asset.type)) {
      const payload = params.payloadByGuid?.(guid) ?? null;
      if (payload) animDocs.push({ guid, name: asset.name, document: payload });
    }
    if (asset.type === CODE_ASSET_TYPE) {
      const payload = params.payloadByGuid?.(guid) ?? null;
      if (payload) codeDocs.push({ guid, path: asset.path ?? asset.name, name: asset.name, content: payload, parentClassId: asset.parentClass });
    }
    if (asset.type === "Scene" || asset.type === "SceneLayer") {
      const document = asset.type === "Scene" ? params.sceneByGuid(guid) : params.payloadByGuid?.(guid);
      const script = normalizeEmbeddedScript((document as { script?: unknown } | null | undefined)?.script);
      const host = embeddedScriptHost(asset.type === "Scene" ? "scene" : "scene-layer", { header: { guid, name: asset.name } });
      if (script && host) {
        embeddedDocs.push({ guid, content: script, classId: host.classId, className: host.className, parentClassId: host.parentClass });
      }
    }
    let bytes: Uint8Array | null;
    /** Whether `bytes` are the stored file's, so its pre-verified digest still holds. */
    let storedBytes = true;
    try {
      bytes = params.bytesByGuid(guid);
    } catch (error) {
      return { ok: false, error: `${asset.name} could not be read for export: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (bytes && RUNTIME_VALUE_DOCUMENT_TYPES.has(asset.type)) {
      const translated = documentBytesForRuntime(asset.type, bytes, runtimeValues);
      storedBytes = translated === bytes;
      bytes = translated;
    }
    if (asset.type === "Texture") {
      // Required emissions were checked above; a stale emission no area light
      // in the closure uses is left out rather than failing the export.
      let emission: Uint8Array | null | undefined;
      try {
        emission = params.areaEmissionBytesByGuid?.(guid);
      } catch {
        emission = null;
      }
      if (emission) exportAssets.push({ guid: areaEmissionExportGuid(guid), type: AREA_EMISSION_EXPORT_TYPE, sceneGuid: packSceneGuidForAsset(guid, startup, closure.value.bySceneGuid), bytes: emission, encoding: "bytes", name: `${asset.name} Area Emission` });
    }
    // A Font imported without a source file (a typeface JSON) keeps an empty
    // entry: the player resolves every required Font by its catalog entry and
    // reads its family and sidecars from there.
    if (!bytes && asset.type === "Font") bytes = new Uint8Array();
    // A catalog-form asset (`EXPORT_ASSET_FORMS`, such as a Timeline) ships as an entry with no file, so a Hard
    // reference to one resolves even though the export has no document for it.
    if (!bytes && exportAssetForm(asset.type) === "catalog") bytes = new Uint8Array();
    if (bytes) {
      const payload = params.payloadByGuid?.(guid);
      // The game does not hold the Model an asset is only previewed on, so its entry does not name it either.
      const preview = editorPreviewModelGuid(asset.type, payload);
      const textureSize = texturePixelSizeFromPayload(payload);
      const font = asset.type === "Font" ? normalizeFontPayload(payload, asset.name) : null;
      const sha256 = storedBytes ? params.sha256ByGuid?.(guid) : undefined;
      exportAssets.push({
        guid,
        assetPath: asset.path,
        parentClass: asset.parentClass,
        dependencies: asset.dependencies.filter((dependency) => dependency !== preview),
        requiredDependencies: asset.requiredDependencies?.filter((dependency) => dependency !== preview && !libraryAssetGuids.has(dependency)),
        requiredVariableNames: asset.requiredVariableNames,
        classReferences: asset.classReferences,
        requiredClassReferences: asset.requiredClassReferences,
        consoleCommand: asset.consoleCommand,
        startupRequired: closure.value.startupGuids.has(guid),
        type: asset.type,
        sceneGuid: packSceneGuidForAsset(
          guid,
          startup,
          closure.value.bySceneGuid,
        ),
        bytes,
        ...(sha256 ? { sha256 } : {}),
        name: font ? font.family : asset.name,
        ...(asset.type === "Texture" && textureSize ? textureSize : {}),
        ...(font && font.pixelSize > 0 ? { pixelSize: font.pixelSize } : {}),
      });
    }
  }
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset || asset.type !== "Scene") continue;
    const nav = params.navmeshByGuid?.(guid);
    if (!nav || nav.byteLength === 0) continue;
    exportAssets.push({
      guid: navmeshExportGuid(guid),
      type: NAVMESH_EXPORT_TYPE,
      sceneGuid: guid,
      bytes: nav,
      encoding: "bytes",
      name: `${asset.name} NavMesh`,
    });
  }
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset || asset.type !== "Scene") continue;
    let field: Uint8Array | null | undefined;
    try {
      field = params.audioReverbByGuid?.(guid);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        error: error instanceof AudioReverbBakeUnsavedError
          ? `${asset.name}'s audio reverb bake could not be saved: ${reason}`
          : `${asset.name} could not be read for its audio reverb bake: ${reason}`,
      };
    }
    if (!field || field.byteLength === 0) continue;
    exportAssets.push({
      guid: audioReverbExportGuid(guid),
      type: AUDIO_REVERB_EXPORT_TYPE,
      sceneGuid: guid,
      bytes: field,
      encoding: "bytes",
      name: `${asset.name} AudioReverb`,
    });
  }
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset || asset.type !== "Scene") continue;
    for (const { chunkId, bytes, sha256 } of params.componentChunksByGuid?.(guid) ?? []) {
      if (!bytes || bytes.byteLength === 0) continue;
      const foliage = isFoliageChunkId(chunkId);
      exportAssets.push({
        guid: foliage ? foliageExportGuid(guid, chunkId) : landscapeExportGuid(guid, chunkId),
        ownerGuid: guid,
        type: foliage ? FOLIAGE_EXPORT_TYPE : LANDSCAPE_EXPORT_TYPE,
        sceneGuid: guid,
        bytes,
        ...(sha256 ? { sha256 } : {}),
        encoding: "bytes",
        name: `${asset.name} ${chunkId}`,
      });
    }
  }
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset || asset.type !== "Font") continue;
    const facetype = params.fontFacetypeBytesByGuid?.(guid);
    if (!facetype || facetype.byteLength === 0) continue;
    exportAssets.push({
      guid: fontFacetypeExportGuid(guid),
      type: FONT_FACETYPE_EXPORT_TYPE,
      sceneGuid: packSceneGuidForAsset(
        guid,
        startup,
        closure.value.bySceneGuid,
      ),
      bytes: facetype,
      encoding: "bytes",
      name: `${asset.name} Facetype`,
    });
  }
  for (const guid of closure.value.guids) {
    const asset = params.assets.find((entry) => entry.guid === guid);
    if (!asset || asset.type !== "Font") continue;
    const json = params.fontMsdfJsonByGuid?.(guid);
    const png = params.fontMsdfPngByGuid?.(guid);
    if (!json || json.byteLength === 0 || !png || png.byteLength === 0)
      continue;
    const sceneGuid = packSceneGuidForAsset(
      guid,
      startup,
      closure.value.bySceneGuid,
    );
    exportAssets.push({
      guid: fontMsdfExportGuid(guid),
      type: FONT_MSDF_EXPORT_TYPE,
      sceneGuid,
      bytes: json,
      encoding: "bytes",
      name: `${asset.name} MSDF`,
    });
    exportAssets.push({
      guid: fontMsdfAtlasExportGuid(guid),
      type: FONT_MSDF_ATLAS_EXPORT_TYPE,
      sceneGuid,
      bytes: png,
      encoding: "bytes",
      name: `${asset.name} MSDF Atlas`,
    });
  }

  const inputAssets = params.assets.flatMap((asset) => {
    if (!isInputAssetType(asset.type) || !closure.value.guids.includes(asset.guid)) return [];
    return [{ ...normalizeInputAssetPayload(asset.type, params.payloadByGuid?.(asset.guid)), guid: asset.guid, name: asset.name, type: asset.type }];
  });
  // What graphs and Code compile against: every asset as the project holds it now, whether or not the game ships it.
  const compileAssets = params.assets.map((asset) => ({
    path: asset.path ?? asset.name,
    header: {
      guid: asset.guid, type: asset.type, name: asset.name, parentClass: asset.parentClass,
      // A Class lists its members in its header; the graph the game ships compiles with it.
      payload: (asset.type === CODE_ASSET_TYPE ? asset.codeHeader
        : (asset.type === "Class" ? undefined : params.payloadByGuid?.(asset.guid)) ?? params.headerPayloadByGuid?.(asset.guid)) as Record<string, unknown> | undefined,
    },
  }));
  // Built once, before Code compiles: graphs, Code and the Save Game read the project's types alike.
  const { graphCompileInputs } = await import("./graph-compile-inputs");
  const inputs = await graphCompileInputs({
    assets: compileAssets,
    documents: [],
    settings: { tags: params.tagRegistry, saveGame: params.saveGameSettings },
    loadDocument: async () => params.payloadByGuid?.(params.saveGameSettings?.definitionGuid ?? ""),
    // Execute Script bodies ship as JavaScript: their types are stripped here, so the player never transpiles.
    scripts: [graphDocs, animDocs, embeddedDocs],
  });
  const { typeSchemas } = inputs;
  // A Get or Set Save node naming a deleted field fails the export, as `saveGame.missing_field` does in the editor.
  const { saveGameDefinition } = inputs.classes;
  if (saveGameDefinition) {
    for (const doc of [...graphDocs.map((entry) => ({ ...entry, name: params.assets.find((candidate) => candidate.guid === entry.guid)?.name ?? entry.path })), ...embeddedDocs.map((entry) => ({ ...entry, name: entry.className }))]) {
      const slices = [doc.content, ...Object.values(doc.content.functionGraphs ?? {})];
      for (const node of slices.flatMap((slice) => slice.nodes)) {
        const data = (node.data ?? {}) as Record<string, unknown>;
        const name = missingSaveFieldName(typeof data.__nodeType === "string" ? data.__nodeType : node.type ?? "", data, saveGameDefinition);
        if (name !== null) return { ok: false, error: `${doc.name}: ${missingSaveFieldMessage(name)}` };
      }
    }
  }
  params.onPhase?.("Compiling");
  const scripts: ScriptBundleEntry[] = [];
  // Code compiles first: graphs read which of its methods are `async`.
  let codeClasses: CodeGraphCompileClass[] = [];
  const codeScripts: ScriptBundleEntry[] = [];
  if (codeDocs.length) {
    // Code ships as the JavaScript compiled here: its types are stripped now, so the player never transpiles,
    // and a Code asset whose source has an error fails the export instead of shipping without it.
    const { codeGraphCompileClasses, compileCodeDocuments } = await import("./code-compiler");
    const { classIdForGraphPath } = await import("./script-compiler");
    const { codeTypeAssetNames } = await import("../lib/code-header");
    const codeClassIds = new Set(params.assets.filter((asset) => asset.type === CODE_ASSET_TYPE).map((asset) => classIdForGraphPath(asset.path ?? asset.name)));
    const code = await compileCodeDocuments(codeDocs, {
      parentOf: params.parentOf,
      // Engine functions compile as the graphs of this build do: Development Only stripped, the project's Tags.
      stripDevelopmentOnly: !bundleDebugger,
      tagRegistry: params.tagRegistry,
      typeSchemas,
      globalEvents: inputs.classes.globalEvents,
      assetOf: (guid) => {
        const asset = params.assets.find((entry) => entry.guid === guid);
        return asset ? { type: asset.type } : undefined;
      },
      codeClassIds,
      // `extends` names a Code class by its class id here; a graph Class is a class value by its id (`spawnActor(Door)`).
      parentCatalog: {
        // A field typed as one of the project's Enums or Structures keeps that type, as in Play.
        ...codeTypeAssetNames(params.assets.map((asset) => ({ header: asset }))),
        codeClasses: new Map([...codeClassIds].map((id) => [id, [{ classId: id, path: id }]])),
        graphClasses: new Set(params.assets.filter((asset) => asset.type === "Class").map((asset) => classIdForGraphPath(asset.path ?? asset.name))),
        // `implements Interactable`: the Script Interfaces with their functions, as the editor's compile reads them.
        interfaces: params.assets.flatMap((asset) => {
          const payload = asset.type === "ScriptInterface" ? params.payloadByGuid?.(asset.guid) as { methods?: unknown } | null | undefined : undefined;
          return payload ? [{ guid: asset.guid, name: asset.name, path: asset.path ?? asset.name, methods: Array.isArray(payload.methods) ? payload.methods : [] }] : [];
        }),
      },
    });
    const failed = code.diagnostics.find((diagnostic) => diagnostic.severity === "error");
    if (failed) {
      const name = codeDocs.find((doc) => doc.path === failed.assetGuid)?.name ?? failed.assetGuid;
      return { ok: false, error: `${name}: ${failed.message}` };
    }
    // Exported scripts are keyed by guid, as the pack is.
    const guidByPath = new Map(codeDocs.map((doc) => [doc.path, doc.guid]));
    codeClasses = codeGraphCompileClasses(code.bundles);
    codeScripts.push(...code.bundles.map((bundle) => {
      const guid = guidByPath.get(bundle.assetGuid) ?? bundle.assetGuid;
      return { ...bundle, assetGuid: guid, anchors: bundle.anchors.map((anchor) => ({ ...anchor, assetGuid: guid })) };
    }));
  }
  if (graphDocs.length || animDocs.length || embeddedDocs.length) {
    const { compileAnimGraphScripts, compileGraphDocuments, classIdForGraphPath, classDisplayNameForGraphPath } = await import("./script-compiler");
    // A script that fails codegen fails the export instead of shipping without it.
    const compileOptions = {
      stripDevelopmentOnly: !bundleDebugger, throwOnError: true,
      // Only the Code the game ships: Code it leaves out cannot change its values, as Play's, which may load it later, can.
      codeClasses,
    };
    try {
      const classDocuments = [
        ...graphDocs.map(document => ({ ...document, classId: classIdForGraphPath(document.path), className: document.name.trim() || classDisplayNameForGraphPath(document.path), path: document.guid })),
        ...embeddedDocs.map(document => ({ ...document, path: document.guid })),
      ];
      scripts.push(
        ...compileGraphDocuments(classDocuments, { ...inputs.classes, ...compileOptions }),
        // Exported Animation Graph scripts are keyed by guid, as the pack is.
        ...compileAnimGraphScripts(animDocs.map(document => ({ ...document, path: document.guid })), {
          ...inputs.animations, ...compileOptions, classDocuments,
          animGraphs: inputs.classes.animGraphs,
        }),
      );
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  scripts.push(...codeScripts);
  // A package (and Preview Build) carries what this check allows; the exported player has no gate of its own.
  const trustGated = trustGateFindings(scripts, (guid) => params.assets.find((asset) => asset.guid === guid)?.name);
  if (trustGated.length > 0) {
    try {
      if (!params.assertTrustGatedNodesAllowed) throw new Error(untrustedNodesMessage(trustGated));
      params.assertTrustGatedNodesAllowed(trustGated);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  // The editor's gate metadata stays in the editor: nothing in a game reads it. Copies, so a cached compile keeps it.
  const packedScripts = scripts.map((script) => {
    const { trustGatedNodes, ...packed } = script;
    void trustGatedNodes;
    return packed;
  });

  params.onPhase?.("Writing Pack");
  let saveGame: SaveGameConfiguration | undefined;
  if (params.saveGameSettings?.definitionGuid) {
    if (!params.projectId) return { ok: false, error: "Save Game requires a stable project ID." };
    try {
      saveGame = {
        projectId: params.projectId,
        // The game reads Enum values by member name.
        definition: runtimeSaveGameDefinition(requireSaveGameDefinition(params.payloadByGuid?.(params.saveGameSettings.definitionGuid), typeSchemas), typeSchemas),
        defaultSlot: params.saveGameSettings.defaultSlot,
        defaultProfile: params.saveGameSettings.defaultProfile,
        preview: params.previewBuild === true,
      };
    } catch (error) { return { ok: false, error: `Save Game definition: ${error instanceof Error ? error.message : String(error)}` }; }
  }
  const packed = await exportGame({
    includePreviewDiagnostics: params.previewBuild === true,
    saveGame,
    project: params.project,
    displayName: params.displayName,
    bundleDebugger,
    startupSceneGuid: startup,
    gameInstanceClass: params.gameInstanceClass,
    audioMixerGuid: params.audioMixerGuid,
    occlusionEnabled: params.occlusionEnabled,
    reverbWetScale: params.reverbWetScale,
    reverbDecayScale: params.reverbDecayScale,
    reverbDampingScale: params.reverbDampingScale,
    renderSettings: params.renderSettings,
    // The game names its Default Font only when it ships it; text without a Font then draws with Global Fallback.
    defaultFontGuid: params.defaultFontGuid && closure.value.guids.includes(params.defaultFontGuid) ? params.defaultFontGuid : null,
    globalFallback: params.globalFallback,
    playFrameCap: params.playFrameCap,
    garbageCollectionIntervalSeconds: params.garbageCollectionIntervalSeconds,
    physicsRate: params.physicsRate,
    maxPhysicsStepsPerFrame: params.maxPhysicsStepsPerFrame,
    touchMinTargetPx: params.touchMinTargetPx,
    pixelsPerUnit: params.pixelsPerUnit,
    sortingLayers: params.sortingLayers,
    pixelPerfect: params.pixelPerfect,
    nearestTextures: params.nearestTextures,
    textureSamplers: params.textureSamplers,
    physicsWorld: params.physicsWorld,
    platform: params.platform,
    collisionPresets: params.collisionPresets,
    colorPalettes: params.colorPalettes,
    infiniteLoopDetection: params.infiniteLoopDetection,
    loopCount: params.loopCount,
    inputAssets,
    focusNavigation: params.focusNavigation,
    sceneLayerPostProcessStack: params.sceneLayerPostProcessStack,
    scripts: packedScripts,
    ...(params.extensionLibraries?.length ? { extensionLibraries: params.extensionLibraries } : {}),
    assets: exportAssets,
    playerFiles: params.playerFiles,
    fileCountWarn: preset.fileCountWarn,
    fileCountFail: preset.fileCountFail,
    ...(params.appIcon ? { appIcon: params.appIcon } : {}),
  });
  if (isOk(packed)) {
    const unpacked = unpackedRequiredDependency(packed.value.manifest, params.assets, new Set(closure.value.guids), pluginEnabledGuids);
    if (unpacked) return { ok: false, error: unpacked };
    packed.value.warnings.push(
      ...pluginGraph.diagnostics
        .filter((diagnostic) => diagnostic.severity === "warning")
        .map((diagnostic) => diagnostic.message),
      ...packedMaterialTextureWarnings(
        params.assets,
        new Set(closure.value.guids),
        exportAssets,
        params.payloadByGuid,
      ),
    );
  }
  return packed;
}
