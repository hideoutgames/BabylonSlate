import { resolvePixelsPerUnit, sceneLut } from "@haptic/core";
import {
  CODE_ASSET_TYPE,
  DEFAULT_PLAY_FRAME_CAP,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  defaultExportPreset,
  documentId,
  documentKindForAssetType,
  isAnimGraphAssetType,
  isErr,
  mapWithConcurrency,
  nearestTextureFiltering,
  packagedScalability,
  resolvedAppIdentity,
  resolveRenderSettings,
  type BuildPlatform,
  type ExtensionGameLibrary,
  type ProjectDocument,
  type Result,
  type ScalabilitySettings,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { createDefaultMigrationRegistry, playerFilesHaveKtx2Transcoder, textureSamplers, type IndexedAsset } from "@haptic/assets";
import { collectExportReachability, type AppIconImages, type ExportArtifact, type ExportIndexedAsset, type ExportReachability } from "@haptic/exporter";
import { isLockedEngineClassId } from "@haptic/object-model";
import { readAppIconSource, renderAppIconImages } from "../lib/app-icon";
import { refreshAnimGraphEvents } from "../lib/anim-graph-events";
import { collectAudioReverbFlushScenes, flushAudioReverbForSave } from "../lib/audio-reverb-bake";
import { assetHeaderDependencyMetadata } from "../lib/asset-header-dependencies";
import { behaviourTreeClasses } from "../lib/behaviour-tree-classes";
import { classParentLookup } from "../lib/class-asset-lookup";
import { playSceneLibraryPaths } from "../lib/plugin-ui";
import type { Diagnostic } from "@haptic/scripting";
import { behaviourTreeGameDiagnostics } from "./behaviour-tree-game-diagnostics";
import { CONTENT_DIAGNOSTIC_TYPES, contentDiagnostics, projectContentDiagnosticContext } from "../lib/content-diagnostics";
import { materialPackageWarnings } from "../lib/material-package-warnings";
import { registryRuntimeValueContext } from "../lib/registry-runtime-values";
import { isBakedNavMesh, unreadableNavMeshMessage } from "@haptic/navigation/chunk";
import { exportCompileErrors } from "./export-compile-errors";
import {
  assetsFromIndexed,
  collectAndExportGame,
  exportRootSettings,
  leftOutReferenceProblems,
  missingBuiltInAssetError,
  leftOutSettingProblems,
  OPEN_SCENE,
  resolveExportPluginGraph,
} from "./export-game";
import {
  EXPORT_DATA_CATALOG_TYPES,
  EXPORT_LOAD_CONCURRENCY,
  isLightweightExportJsonType,
  loadExportDocuments,
} from "./export-game-inputs";
import { loadPlayerDistFiles } from "./load-player-files";
import { projectSettingNaming } from "./play-asset-problems";
import type { ProjectService } from "./project-service";

const exportAssetFormats = createDefaultMigrationRegistry();

export interface ExportGameArtifactOptions {
  /** The platform the game is packaged for; Preview Build packs the web game. */
  platform: BuildPlatform;
  /**
   * The packaging device's Scalability (Engine Settings), baked into the game as its starting values except the groups the
   * project sets (`exportScalability`); Preview Build starts as a package does.
   */
  scalability: ScalabilitySettings;
  projectSnapshot?: ProjectDocument;
  previewBuild?: boolean;
  playerFiles?: Map<string, Uint8Array>;
  onPhase?: (phase: "Compiling" | "Writing Pack") => void;
  startupSceneGuid?: string | null;
}

/**
 * Exports the open project as a game: `options.projectSnapshot`, else
 * `current`, with the plugins its first export preset enables.
 */
export async function exportProjectGameArtifact(
  projectService: ProjectService,
  current: ProjectDocument | null,
  options: ExportGameArtifactOptions,
): Promise<Result<ExportArtifact, string>> {
  const exportDocument =
    options.projectSnapshot ?? current;
  const preset =
    exportDocument?.settings.exportPresets[0] ?? defaultExportPreset();
  const plugins = projectService.plugins;
  const projectPluginOverrides =
    exportDocument?.settings.pluginOverrides ?? {};
  const pluginGraph = resolveExportPluginGraph(
    plugins,
    projectPluginOverrides,
    preset,
  );
  const pluginErrors = pluginGraph.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (pluginErrors.length > 0) {
    return {
      ok: false as const,
      error: pluginErrors
        .map((diagnostic) => diagnostic.message)
        .join("\n"),
    };
  }
  const pluginEnabledGuids = new Set(pluginGraph.order.map((plugin) => plugin.pluginGuid));
  const available = await projectService.listExportAssets(pluginEnabledGuids);
  // A new asset no save has written yet is in the editor's registry and can be read from memory, but it is not in the
  // saved project, which is what an export packages.
  const unsavedPaths = new Set(projectService.unsavedAssetPaths);
  const list = available.filter((asset) => !unsavedPaths.has(asset.path));
  let indexedAssets = assetsFromIndexed(list);
  /** `asset` with what `payload`, its document as the game takes it, depends on beside what its header lists. */
  const withDocumentDependencies = (asset: ExportIndexedAsset, payload: unknown): ExportIndexedAsset => {
    const metadata = assetHeaderDependencyMetadata(asset.type, payload as Record<string, unknown>, list, asset.parentClass);
    return {
      ...asset,
      dependencies: [...new Set([...asset.dependencies, ...metadata.dependencies])],
      ...(asset.requiredDependencies ? { requiredDependencies: [...new Set([...asset.requiredDependencies, ...metadata.requiredDependencies])] } : {}),
    };
  };
  // An unsaved parent still says what a saved Class is, so the walk finds it (a subsystem ships without being named) and
  // reports that its parent is missing.
  const parentOf = classParentLookup(available);
  const startupSceneGuid =
    typeof options?.startupSceneGuid === "string" &&
    options.startupSceneGuid.trim() !== ""
      ? options.startupSceneGuid.trim()
      : (exportDocument?.settings.startupSceneGuid ?? null);
  // Packages carry the App Icon; Preview Build runs in the editor's own page and has no use for one.
  const iconGuid = options.previewBuild ? null : exportDocument?.settings.appIdentity.iconTextureGuid ?? null;
  // The left-out plugins' folders are read only when something names what the export does not hold.
  const leftOutRoots = new Set(plugins.flatMap((plugin) => pluginEnabledGuids.has(plugin.pluginGuid) ? [] : [`plugin:${plugin.pluginGuid}`]));
  let everyPluginAssets: IndexedAsset[] | undefined;
  const listEveryPlugin = async () => leftOutRoots.size === 0 ? available
    : everyPluginAssets ??= await projectService.listExportAssets(new Set(plugins.map((plugin) => plugin.pluginGuid)));
  const unsaved = available.filter((asset) => unsavedPaths.has(asset.path));
  const startupOutside = startupSceneGuid && !available.some((asset) => asset.header.guid === startupSceneGuid)
    ? (await listEveryPlugin()).filter((asset) => asset.header.guid === startupSceneGuid && leftOutRoots.has(asset.rootId)) : [];
  // Start in Open Scene plays another Scene than the setting names.
  const openScene = startupSceneGuid !== (exportDocument?.settings.startupSceneGuid ?? null);
  const settingProblems = leftOutSettingProblems([[openScene ? OPEN_SCENE : "Startup Scene", startupSceneGuid], ["App Icon", iconGuid]],
    assetsFromIndexed([...unsaved, ...startupOutside]), { unsavedPaths, plugins });
  if (settingProblems.length > 0) return { ok: false as const, error: settingProblems.join("\n") };
  const renderSettings = resolveRenderSettings(
    exportDocument?.settings.render ?? DEFAULT_RENDER_PROJECT_SETTINGS,
    packagedScalability(exportDocument?.settings.exportScalability, options.scalability),
  );
  const rootSettings = exportRootSettings({
    saveGameDefinitionGuid: exportDocument?.settings.saveGame.definitionGuid,
    defaultFontGuid: exportDocument?.settings.fonts.defaultFontGuid ?? null,
    gameInstanceClass: exportDocument?.settings.gameInstanceClass ?? null,
    audioMixerGuid: exportDocument?.settings.audio.audioMixerGuid ?? null,
    renderSettings,
    sceneLayerPostProcessStack: exportDocument?.settings.sceneLayerPostProcessStack,
    alwaysPackageFolders: exportDocument?.settings.alwaysPackageFolders,
  });

  // Phase 1: Reachability-first discovery. Iteratively load only lightweight
  // JSON documents for newly-discovered reachable assets (never touching
  // unreached Scenes, Textures, Models, Audio, Fonts, or binary chunks).
  const assetByGuid = new Map<string, IndexedAsset>(
    list.map((asset) => [asset.header.guid, asset]),
  );
  const preloadedJson = new Map<string, unknown>();
  const attemptedPhase1 = new Set<string>();
  const loadJsonBatch = async (assetsToRead: readonly IndexedAsset[]) => {
    await mapWithConcurrency(assetsToRead, EXPORT_LOAD_CONCURRENCY, async (asset) => {
      attemptedPhase1.add(asset.header.guid);
      try {
        exportAssetFormats.requireCurrent(asset.header.type, asset.header.version);
      } catch {
        // Phase 2 records the unsupported-format error if the asset is reached.
        return;
      }
      const kind = documentKindForAssetType(asset.header.type);
      if (!kind) return;
      try {
        const doc = await projectService.loadDocument(
          kind as Parameters<ProjectService["loadDocument"]>[0],
          asset.path,
        );
        if (doc !== undefined) preloadedJson.set(asset.header.guid, doc);
      } catch {
        // Phase 2 records the read error if the asset is reached.
      }
    });
  };
  // Preload lightweight data catalog metadata (DataDefinition/DataTree/Structure/Enum)
  // needed for both reachability expansion and script type schemas.
  await loadJsonBatch(list.filter((asset) => EXPORT_DATA_CATALOG_TYPES.has(asset.header.type)));

  let reachability: ExportReachability;
  for (;;) {
    const closure = collectExportReachability({
      startupSceneGuid,
      ...rootSettings,
      assets: indexedAssets,
      pluginEnabledGuids,
      parentOf,
      sceneByGuid: (guid) => {
        const asset = assetByGuid.get(guid);
        return asset?.header.type === "Scene" ? (preloadedJson.get(guid) as SerializedScene | undefined) ?? null : null;
      },
      graphByGuid: (guid) => {
        const asset = assetByGuid.get(guid);
        return asset?.header.type === "Class" ? (preloadedJson.get(guid) as SerializedGraph | undefined) ?? null : null;
      },
      payloadByGuid: (guid) => {
        const asset = assetByGuid.get(guid);
        if (!asset) return null;
        if (asset.header.type === "Texture") return asset.header.payload;
        return preloadedJson.get(guid) ?? null;
      },
    });
    if (isErr(closure)) {
      return { ok: false as const, error: closure.error };
    }
    const pendingJson: IndexedAsset[] = [];
    for (const guid of closure.value.guids) {
      if (attemptedPhase1.has(guid)) continue;
      const asset = assetByGuid.get(guid);
      if (!asset || !isLightweightExportJsonType(asset.header.type)) continue;
      pendingJson.push(asset);
    }
    if (pendingJson.length === 0) {
      reachability = closure.value;
      break;
    }
    await loadJsonBatch(pendingJson);
    // A Code class names other classes and interfaces by name, so its header misses those its `.ts` gained outside the
    // editor and those made after its last save: its source says what the game compiles it against.
    const readCode = new Set(pendingJson.flatMap((asset) => asset.header.type === CODE_ASSET_TYPE && preloadedJson.has(asset.header.guid) ? [asset.header.guid] : []));
    if (readCode.size > 0) indexedAssets = indexedAssets.map((asset) => readCode.has(asset.guid) ? withDocumentDependencies(asset, preloadedJson.get(asset.guid)) : asset);
  }
  const reachableGuids = new Set(reachability.guids);

  // What the game names but would not ship is found before anything heavy is loaded.
  const missingBuiltIn = missingBuiltInAssetError(reachability.unresolvedRefs, rootSettings.defaultFontGuid);
  if (missingBuiltIn) return { ok: false as const, error: missingBuiltIn };
  const grading = exportDocument?.settings.render.effects?.colorGrading;
  /** The LUT each Scene of the game shows, by the Scene's guid: a header does not tell where the project's switch decides. */
  const shownLuts = new Map(reachability.guids.flatMap((guid) => {
    const lut = assetByGuid.get(guid)?.header.type === "Scene" ? sceneLut(preloadedJson.get(guid), grading) : null;
    return lut?.shown ? [[guid, lut.guid]] : [];
  }));
  const projectLut = grading?.lutTextureGuid, lutShown = [...shownLuts.values()].some((guid) => guid === projectLut);
  const namesOutside = [...reachability.unresolvedRefs.keys()].some((ref) => !assetByGuid.has(ref) && !isLockedEngineClassId(ref))
    || indexedAssets.some((asset) => asset.unresolvedRequiredClasses && reachableGuids.has(asset.guid));
  const everyPlugin = namesOutside ? await listEveryPlugin() : available;
  const references = leftOutReferenceProblems({
    reachability,
    // The project's LUT is its setting's to answer for, a Scene's own the Scene's.
    assets: indexedAssets.map((asset) => {
      const lut = shownLuts.get(asset.guid);
      return lut && lut !== projectLut ? { ...asset, requiredDependencies: [...new Set([...(asset.requiredDependencies ?? []), lut])] } : asset;
    }),
    leftOut: assetsFromIndexed(everyPlugin.filter((asset) => leftOutRoots.has(asset.rootId) || unsavedPaths.has(asset.path))),
    unsavedPaths,
    plugins,
    parentOf: classParentLookup(everyPlugin),
    setting: (ref) => exportDocument && !isLockedEngineClassId(ref) ? projectSettingNaming(exportDocument, ref, lutShown) : null,
    offExtensionWith: (ref) => projectService.extensions.offExtensionWith(ref),
  });
  if (references.errors.length > 0) return { ok: false as const, error: references.errors.join("\n") };

  // Export consumes persisted sources even when a tab contains unsaved edits.
  // Flush audio reverb bakes only for Scenes reached by the game.
  const reachableScenePaths = new Set<string>();
  for (const guid of reachableGuids) {
    const asset = assetByGuid.get(guid);
    if (asset?.header.type === "Scene") reachableScenePaths.add(asset.path);
  }
  const reverbScenePaths = playSceneLibraryPaths(
    exportDocument?.scenes ?? [],
    projectService.registry?.list() ?? [],
  ).filter((path) => reachableScenePaths.has(path));
  const reverbScenes = await collectAudioReverbFlushScenes({
    paths: reverbScenePaths,
    load: (path) => projectService.loadDocument("scene", path),
  });
  const reverbUnsaved = await flushAudioReverbForSave(reverbScenes.scenes);

  let appIcon: AppIconImages | undefined;
  if (iconGuid) {
    try {
      appIcon = await renderAppIconImages(await readAppIconSource({
        getByGuid: (guid) => projectService.registry?.getByGuid(guid),
        readAssetChunk: (path, chunkId) => projectService.readAssetChunk(path, chunkId),
      }, iconGuid));
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  }
  let extensionLibraries: ExtensionGameLibrary[];
  try {
    extensionLibraries = await projectService.extensions.gameLibraries(
      { platform: options.platform, editor: false },
      exportDocument?.settings.extensionOverrides, exportDocument?.settings.extensionSettings);
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
  }
  let playerFiles: Map<string, Uint8Array>;
  try {
    playerFiles = options.playerFiles ?? await loadPlayerDistFiles();
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
  }
  // Phase 2: Load only reachable assets (plus data catalog types), reusing
  // non-chunked JSON documents already read in Phase 1.
  const assetsToLoad = list.filter(
    (asset) => reachableGuids.has(asset.header.guid) || EXPORT_DATA_CATALOG_TYPES.has(asset.header.type),
  );
  const loaded = await loadExportDocuments({
    assets: assetsToLoad,
    allAssets: list,
    preloadedDocuments: preloadedJson,
    loadDocument: (kind, path) =>
      projectService.loadDocument(
        kind as Parameters<ProjectService["loadDocument"]>[0],
        path,
      ),
    loadDocumentWithChunks: (kind, path, chunks) =>
      projectService.loadDocumentWithChunks(
        kind as Parameters<ProjectService["loadDocumentWithChunks"]>[0],
        path,
        chunks,
      ),
    readAssetChunk: (path, chunkId) =>
      projectService.readAssetChunk(path, chunkId),
    transcoderAvailable: playerFilesHaveKtx2Transcoder(playerFiles),
    audioReverbBakeFailures: new Map<string, unknown>([...reverbScenes.unreadable, ...reverbUnsaved]),
  });
  // A synced instance can name assets its saved document did not (a Prefab's new component), which its
  // document then requires when the game loads it.
  const exportedAssets = loaded.instancesSyncedGuids.size === 0 ? indexedAssets : indexedAssets.map((asset) =>
    loaded.instancesSyncedGuids.has(asset.guid) ? withDocumentDependencies(asset, loaded.payloadByGuid(asset.guid)) : asset);
  // The content checks Play runs (`contentDiagnostics`, `behaviourTreeGameDiagnostics`) on every document the game includes, as
  // saved: an error fails the export as a compile error does, and a warning (a dangling Enum value, a Timeline track
  // that cannot animate) is reported with the export's warnings.
  const contentContext = projectContentDiagnosticContext({ assets: list, openDocuments: [], values: registryRuntimeValueContext(list) });
  const named = (name: string, entry: Diagnostic) =>
    ({ ...entry, message: entry.message.startsWith(`${name} ›`) ? entry.message : `${name}: ${entry.message}` });
  const included = [...reachableGuids].flatMap((guid) => assetByGuid.get(guid) ?? []);
  const includedByPath = new Map(included.map((asset) => [asset.path, asset.header]));
  const trees = await behaviourTreeGameDiagnostics(included, async (_kind, path) => loaded.payloadByGuid(includedByPath.get(path)!.guid), behaviourTreeClasses(list));
  const content = [...reachableGuids].flatMap((guid) => {
    const asset = assetByGuid.get(guid);
    if (!asset || !CONTENT_DIAGNOSTIC_TYPES.has(asset.header.type)) return [];
    const payload = asset.header.type === "Scene" ? loaded.sceneByGuid(guid) : loaded.payloadByGuid(guid);
    const kind = documentKindForAssetType(asset.header.type);
    const name = asset.header.name;
    return contentDiagnostics({ type: asset.header.type, path: asset.path, name, graphId: kind ? documentId({ kind, path: asset.path }) : asset.path, payload }, contentContext)
      .map((entry) => named(name, entry));
  }).concat(trees.map((entry) => named(includedByPath.get(entry.assetGuid ?? "")?.name ?? "Behaviour Tree", entry)));
  const contentErrors = content.filter((entry) => entry.severity === "error");
  if (contentErrors.length > 0) return { ok: false as const, error: contentErrors.map((entry) => entry.message).join("\n") };
  // Play reports these as well and goes on without navigation, so they do not stop the export.
  const unreadableNavMeshes = [...reachableGuids].flatMap((guid) => {
    const navmesh = loaded.navmeshByGuid(guid);
    return !navmesh || isBakedNavMesh(navmesh) ? [] : [unreadableNavMeshMessage(assetByGuid.get(guid)?.header.name ?? guid, loaded.sceneByGuid(guid)?.actors)];
  });
  const materialWarnings = materialPackageWarnings(
    [...reachableGuids].flatMap((guid) => assetByGuid.get(guid)?.header ?? []), loaded.payloadByGuid,
    exportDocument?.settings.render.shadows?.filter === "pcss" || [...reachableGuids].some((guid) => loaded.sceneByGuid(guid)?.settings.shadowOverrides?.filter === "pcss"));
  const packed = await collectAndExportGame({
    startupSceneGuid,
    project: exportDocument
      ? { ...exportDocument.metadata, buildNumber: exportDocument.settings.appIdentity.buildNumber }
      : undefined,
    displayName: exportDocument
      ? resolvedAppIdentity(exportDocument.settings.appIdentity, exportDocument.metadata.name).displayName
      : undefined,
    projectId: projectService.guid ?? undefined,
    saveGameSettings: exportDocument?.settings.saveGame,
    defaultFontGuid: exportDocument?.settings.fonts.defaultFontGuid ?? null,
    globalFallback: exportDocument?.settings.fonts.globalFallback,
    gameInstanceClass: exportDocument?.settings.gameInstanceClass ?? null,
    audioMixerGuid: exportDocument?.settings.audio.audioMixerGuid ?? null,
    occlusionEnabled:
      exportDocument?.settings.audio.occlusionEnabled !== false,
    reverbWetScale: exportDocument?.settings.audio.reverbWetScale,
    reverbDecayScale: exportDocument?.settings.audio.reverbDecayScale,
    reverbDampingScale: exportDocument?.settings.audio.reverbDampingScale,
    alwaysPackageFolders: exportDocument?.settings.alwaysPackageFolders,
    assets: exportedAssets,
    plugins,
    projectPluginOverrides,
    preset,
    parentOf,
    sceneByGuid: loaded.sceneByGuid,
    graphByGuid: loaded.graphByGuid,
    payloadByGuid: (guid) => {
      const payload = loaded.payloadByGuid(guid);
      const type = assetByGuid.get(guid)?.header.type;
      // Each Animation Event node compiles as its event is now, whatever it was when the node was placed, as in Play.
      return payload && type && isAnimGraphAssetType(type)
        ? refreshAnimGraphEvents(payload, type === "AnimationGraph2D" ? "2d" : "3d", projectService.registry?.list() ?? list) : payload;
    },
    headerPayloadByGuid: (guid) => assetByGuid.get(guid)?.header.payload,
    bytesByGuid: loaded.bytesByGuid,
    sha256ByGuid: loaded.sha256ByGuid,
    fontFacetypeBytesByGuid: loaded.fontFacetypeBytesByGuid,
    areaEmissionBytesByGuid: loaded.areaEmissionBytesByGuid,
    fontMsdfJsonByGuid: loaded.fontMsdfJsonByGuid,
    fontMsdfPngByGuid: loaded.fontMsdfPngByGuid,
    navmeshByGuid: loaded.navmeshByGuid,
    audioReverbByGuid: loaded.audioReverbByGuid,
    componentChunksByGuid: loaded.componentChunksByGuid,
    renderSettings,
    playFrameCap:
      exportDocument?.settings.playFrameCap ?? DEFAULT_PLAY_FRAME_CAP,
    garbageCollectionIntervalSeconds: exportDocument?.settings.garbageCollectionIntervalSeconds,
    physicsRate: exportDocument?.settings.physics.physicsRate,
    maxPhysicsStepsPerFrame: exportDocument?.settings.physics.maxPhysicsStepsPerFrame,
    touchMinTargetPx:
      exportDocument?.settings.touchMinTargetPx ?? 44,
    pixelsPerUnit: resolvePixelsPerUnit(exportDocument?.settings.twoD.pixelsPerUnit),
    sortingLayers: exportDocument?.settings.twoD.sortingLayers,
    pixelPerfect: exportDocument?.settings.twoD.pixelPerfect === true,
    nearestTextures: exportDocument ? nearestTextureFiltering(exportDocument.settings.twoD) : false,
    textureSamplers: Object.fromEntries(textureSamplers(list)),
    physicsWorld:
      loaded.sceneByGuid(startupSceneGuid ?? "")?.settings.physicsWorld ===
      "2d"
        ? "2d"
        : "3d",
    collisionPresets: exportDocument?.settings.physics.collisionPresets,
    colorPalettes: exportDocument?.settings.colorPalettes,
    infiniteLoopDetection:
      exportDocument?.settings.infiniteLoopDetection,
    loopCount: exportDocument?.settings.loopCount,
    focusNavigation: exportDocument?.settings.focusNavigation,
    sceneLayerPostProcessStack: exportDocument?.settings.sceneLayerPostProcessStack,
    tagRegistry: exportDocument?.settings.tags,
    playerFiles,
    platform: options.platform,
    extensionLibraries,
    previewBuild: options?.previewBuild,
    onPhase: options?.onPhase,
    assertTrustGatedNodesAllowed: (findings) => projectService.extensions.assertTrustGatedNodesAllowed(findings),
    ...(appIcon ? { appIcon } : {}),
  });
  if (isErr(packed)) return packed;
  // Play stops on a graph's compile errors and offers Play Anyway; a package and a Preview Build are made with them, as
  // Play Anyway plays with them, and list each first among the warnings. Checked once the game is made, so whatever
  // stops an export (a code generation failure among them) has stopped it by now.
  const compileErrors = await exportCompileErrors({
    projectService,
    projectDocument: exportDocument,
    included,
    contentOf: (asset) => asset.header.type === "Scene" ? loaded.sceneByGuid(asset.header.guid)
      : asset.header.type === "Class" ? loaded.graphByGuid(asset.header.guid) : loaded.payloadByGuid(asset.header.guid),
  });
  packed.value.warnings.unshift(...compileErrors);
  packed.value.warnings.push(...references.warnings, ...content.map((entry) => entry.message), ...unreadableNavMeshes, ...materialWarnings);
  return packed;
}
