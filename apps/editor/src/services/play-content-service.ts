import { assetLocations } from "../lib/asset-locations";
import { classDefaultsDiagnostics, switcherEntryValueDiagnostics } from "../lib/class-variable-value-diagnostics";
import type { RuntimeValueContext } from "../lib/runtime-document-values";
import { behaviourTreePlayDiagnostics } from "./behaviour-tree-play-diagnostics";
import {
  CODE_ASSET_TYPE,
  documentId,
  documentKindForAssetType,
  isEditorFunctionLibraryClass,
  isEditorOnlyAsset,
  isFunctionLibraryClass,
  normalizeCodeAsset,
  normalizeInputAssetPayload,
  normalizeRenderTargetPayload,
  normalizeRenderTargetTexturePayload,
  normalizeWaterDefinition,
  type InputAssetDefinition,
  type ProjectDocument,
  type RenderTargetPayload,
  type RenderTargetTexturePayload,
  normalizeEmbeddedScript,
  type SerializedGraph,
  type SerializedScene,
  type WaterDefinition,
  isAnimGraphAssetType,
  isClassAssetType,
  isAnimGraphDocumentKind,
  type AnimGraphDocumentKind,
} from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import {
  mapBounded,
  normalizeModelPayload,
  refreshStaleTilemaps,
  type EditorTextureLod,
  type IndexedAsset,
  type ModelPayload,
  type SpriteAnimationPayload,
  type SpritePayload,
  type TilemapPayload,
  type TilesetPayload,
} from "@haptic/assets";
import { animPoseGraphs, parseAnimGraphDocument } from "@haptic/anim-graph";
import type { ScriptBundleEntry } from "@haptic/bridge";
import { isPackagedInputAsset } from "@haptic/exporter";
import { sceneAssetClassId } from "@haptic/object-model";
import { embeddedScriptHost } from "../lib/embedded-script";
import { extensionNodesFingerprint } from "./extension-nodes";
import {
  ownedActorsOfScene,
  ownedGetDiagnostics,
  ownedTimelineClipDispatcherSymbols,
  ownedTimelineClipsOfScene,
  type OwnedActorEntry,
  type OwnedTimelineClipEntry,
} from "../lib/owned-actor-gets";
import { projectTimelineClips } from "../lib/timeline-asset-index";
import { typeScriptStripperFor } from "../lib/typescript-strip";
import { timelineGraphDiagnostics, timelineScriptAssets, timelineScriptClassIds, timelineScriptSymbols } from "../lib/timeline-script-catalog";
import {
  downsampleTextureToRawRgba,
  supportsWorkerTextureDownsample,
} from "../lib/texture-downsample-client";
import type { Diagnostic } from "@haptic/scripting";
import {
  materializeMaterialInstances,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  normalizeMaterialInstanceDocument,
  type MaterialDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { createAppSettingsStore } from "@haptic/vfs";
import { collectAreaEmissions } from "../lib/collect-area-emissions";
import { collectGpuTextureBytes, texturePixelSizeFromHeader, texturePixelSizesFromHeaders } from "../lib/collect-gpu-texture-bytes";
import { knownClassLookup, registryClassParentLookup } from "../lib/class-asset-lookup";
import { materialDomainsFromAssets } from "../lib/material-asset-filters";
import { collectDataGraphAssets } from "../lib/data-graph";
import { calledClassIds, selectEditorUtilityGraphs } from "../lib/editor-utility-scripts";
import { inputAssetCatalog } from "../lib/input-asset-catalog";
import { collectAnimGraphCatalog } from "../lib/anim-graph-catalog";
import { refreshAnimGraphEvents } from "../lib/anim-graph-events";
import { collectGlobalEventCatalog } from "../lib/global-event-catalog";
import { defaultSaveGameDefinition, loadProjectSaveGameDefinition, projectSaveGameDefinitionFrom } from "../lib/save-game-catalog";
import {
  collectClassGraphsForPalette,
  collectScriptInterfacesForPalette,
  collectGraphTypeAssets,
  collectSceneDocumentsForPalette,
  collectSubsystemClassesForPalette,
  typeSchemasFromGraphAssets,
} from "../lib/logic-graph-document";
import { attenuationCurveGuids, createPlayAudioSourceLoader, playAudioLibraryFromAssets } from "../lib/play-audio";
import {
  collectAnimGraphCompileDocuments,
  collectPlayScriptDocuments,
  COLLECTOR_READS,
  materialClosureFromGuids,
  modelAssetGuidsFromScene,
  modelGuidsForPlayRetarget,
  playMaterialGuidsFromSources,
  playSpritePayloadsFromGuids,
  playTilemapPayloadsFromGuids,
  playTilesetPayloadsFromGuids,
  spriteAssetGuidsFromScene,
  textureGuidsFromPlayPayloads,
  tilemapAssetGuidsFromScene,
  tilesetGuidsFromTilemaps,
  type PlayAnimGraphEntry,
} from "../lib/play-content";
import { collectFontAssetEntries, collectFontCssStacks, collectFontFacetypeBytes, collectFontMsdfPair, fontGuidsForSceneRepresentation } from "../lib/play-fonts";
import { classAssetPaths, mergePluginEditorUtilityObjects } from "../lib/plugin-ui";
import { persistableDocumentContent } from "../lib/scene-layer-document";
import { sceneLayerAssetClassIds } from "../lib/scene-layer-script-graphs";
import type { DocumentService, OpenDocument } from "./document-service";
import type { PlayContentDocument, StoredPlayDocument } from "./play-asset-sources";
import {
  classHierarchyFromParentOf,
  classMemberSymbolsFromGraphs,
  knownClassIdSet,
  uniqueMemberSymbols,
  validateSerializedGraph,
} from "./graph-validation";
import { PlaySourceError } from "./play-asset-problems";
import type { ProjectService } from "./project-service";
import { codeGraphCompileClasses, compileCodeDocuments, type CodeCompileDocument, type CodeCompileOptions } from "./code-compiler";
import { codeParentCatalog } from "../lib/code-header";
import { codeClassNameFromAsset } from "../lib/class-asset-lookup";
import {
  classIdForGraphPath,
  compileAnimGraphScripts,
  compileGraphDocuments,
  graphCompileSignature,
  GraphScriptCompileCache,
  type GraphCompileDocument,
} from "./script-compiler";

/** Fast 64-bit two-lane FNV-1a hex digest (zero BigInt allocations) for collision-resistant validation catalog keys. */
function fnv1a64(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ ((code << 7) | (code >>> 1)) ^ i, 0x85ebca6b);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b);
  h1 = Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = Math.imul(h2 ^ (h2 >>> 16), 0xc2b2ae35);
  h2 = Math.imul(h2 ^ (h2 >>> 13), 0x27d4eb2f);
  h2 = (h2 ^ (h2 >>> 16)) >>> 0;
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** Every document kind `graphSignatureOf` reads: Classes, Animation Graphs, Code, and the asset catalogs they compile against. */
export const GRAPH_SIGNATURE_KINDS = ["graph", "anim-graph-3d", "anim-graph-2d", "code", "global-event", "save-game", "input-action", "input-axis", "data-definition", "data-tree", "structure", "enum"] as const;

/** How a Play compile differs from the default editor compile. */
export type PlayScriptCompileOptions = {
  /** A Simulation compiles Class graphs and Animation Object graphs with the probes its graph debugger reads. */
  traceExecution?: boolean;
  /**
   * Stored documents the caller already read, by asset guid (Play preparation's closure). A closed Class,
   * Scene, Scene Layer or Animation Graph among them compiles from it instead of being read again.
   */
  storedDocuments?: ReadonlyMap<string, StoredPlayDocument>;
  /**
   * Checks the closure's Animation Graphs as their editor does, so their problems are among the diagnostics. Play asks
   * for it; the Preview window and Compile read only the scripts, and an open graph's problems from its own check.
   */
  checkAnimGraphs?: boolean;
  /**
   * Checks without generating the scripts: the diagnostics are the compile's but for a code generation failure, and no
   * graph script is returned. An export asks for it, since it generates its own scripts and stops on such a failure.
   */
  diagnosticsOnly?: boolean;
};


/**
 * The compile options editor Play and Simulation use. Compile on Save warms the codegen cache with
 * them, so a Play that follows reuses what it compiled.
 */
const EDITOR_PLAY_COMPILE = { instrumentExecutionTrace: true } as const;

export interface PlayContentServiceOptions {
  documents: DocumentService;
  project: ProjectService;
  /** Chunk reads scoped to the active document's asset load scope. */
  readAssetChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>;
  /** The open project's settings and scene list, read when a loader runs. */
  projectDocument: () => ProjectDocument | null;
  /** A whole-project Play compile finished; the owner records the open graphs' signature it compiled. */
  onPreviewScriptsCompiled: (signature: string) => void;
}

export type PlayContentService = ReturnType<typeof createPlayContentService>;

/** A SceneScript or SceneLayerScript compiled like a Class document of its owner's class. */
type EmbeddedScriptDocument = {
  path: string;
  content: SerializedGraph;
  documentKind: "scene" | "scene-layer";
  classId: string;
  className: string;
  parentClassId: string;
  /** The owner's actors, which its Get <Actor> / Get <Component> (<Actor>) nodes name. */
  ownedActors: OwnedActorEntry[];
  /** The owner's Timeline Clips, which its Get <Name> Timeline Clip nodes name. */
  ownedTimelineClips: OwnedTimelineClipEntry[];
};

type EmbeddedScriptOwner = { script?: unknown; actors?: SerializedScene["actors"]; timelineClips?: SerializedScene["timelineClips"] };

function openGraphCompileDocuments(
  openDocuments: readonly OpenDocument[],
  assets: ReadonlyArray<{ path: string; header: { parentClass?: string | null } }>,
): GraphCompileDocument[] {
  // The saved parent is part of what compiles, so a parent changed on disk
  // (outside Reparent) also changes the signature.
  const parentByPath = new Map(assets.map((asset) => [asset.path, asset.header.parentClass ?? null]));
  return openDocuments
    .filter((doc) => doc.ref.kind === "graph" && doc.content)
    .map((doc) => ({
      path: doc.ref.path,
      content: doc.content as SerializedGraph,
      parentClassId: parentByPath.get(doc.ref.path) ?? null,
    }));
}

/**
 * The compiled parts of open Animation Graphs as signature slices: the
 * Animation Object graph and each transition rule with its endpoints, which
 * decide the one-way rule decoration.
 */
function openAnimGraphSignatureSlices(
  openDocuments: readonly OpenDocument[],
): Array<{ path: string; content: SerializedGraph }> {
  return openDocuments
    .filter((doc) => isAnimGraphDocumentKind(doc.ref.kind) && doc.content)
    .flatMap((doc) => {
      const parsed = parseAnimGraphDocument(doc.content);
      if (!parsed) return [];
      return [
        { path: `${doc.ref.path}#animation-object`, content: parsed.animationObject },
        ...parsed.stateMachine.transitions.map((transition) => ({
          path: `${doc.ref.path}#rule-${transition.id}:${transition.fromStateId}>${transition.toStateId}`,
          content: transition.ruleGraph,
        })),
        ...animPoseGraphs(parsed).map(({ key, graph }) => ({ path: `${doc.ref.path}#pose-${key}`, content: graph })),
      ];
    });
}

/**
 * Open Code assets as signature slices: a Code asset's payload (source, Tick settings, defaults)
 * is all its compile reads besides its parent, so an edit to it needs Compile like a graph edit.
 */
function openCodeSignatureSlices(openDocuments: readonly OpenDocument[]): Array<{ path: string; content: SerializedGraph }> {
  return openDocuments
    .filter((doc) => doc.ref.kind === "code" && doc.content)
    .map((doc) => ({
      path: `${doc.ref.path}#code`,
      content: { nodes: [{ id: "code", type: "code", position: { x: 0, y: 0 }, data: doc.content as Record<string, unknown> }], edges: [] },
    }));
}

/** A graph validation passed whose code generation still failed, which blocks Play like a validation error. */
function codegenFailure(kind: string, name: string, path: string, graphId: string, error: unknown): Diagnostic {
  return {
    severity: "error",
    code: "compile.codegen_failed",
    message: `${kind} "${name}" could not be compiled: ${
      error instanceof Error ? error.message : String(error)}. Fix or remove the node that causes it, then Play again.`,
    assetGuid: path,
    graphId,
    source: "play",
  };
}

/** A Play session needs every asset in its closure; a whole-project pass logs and skips. */
function reportLoadFailure(label: string, path: string, error: unknown, required: boolean): void {
  if (required) {
    throw new PlaySourceError(`Could not load ${label} ${path}: ${error instanceof Error ? error.message : String(error)}`, [{ assetGuid: path }], error);
  }
  console.error(`[play] failed to load ${label} ${path}`, error);
}

/**
 * Play and export content collection, without React: the `collectPlay*`
 * loaders (open tabs override saved documents), Class / Animation Graph script
 * compilation with its codegen cache, and the compile signatures that decide
 * when open graphs need Compile. `DocumentProvider` creates one and exposes its
 * functions as actions; each keeps its identity for the service's lifetime.
 */
export function createPlayContentService(options: PlayContentServiceOptions) {
  const { documents: documentService, project: projectService, readAssetChunk } = options;
  const compileCache = new GraphScriptCompileCache();
  // Memoize graph validation per SerializedGraph object & validation catalog fingerprint so
  // repeat Play starts with unchanged graphs skip re-running validateSerializedGraph.
  const validationCache = new WeakMap<SerializedGraph, { key: string; diagnostics: readonly Diagnostic[] }>();
  /**
   * Per Animation Graph path of the last closure Play compiled: the content its rows were checked in, what else the check
   * read, and the rows.
   */
  const animGraphChecks = new Map<string, { document: unknown; hash: string; key: string; rows: readonly Diagnostic[] }>();
  const classGraphContentIds = new WeakMap<object, number>();
  let nextClassGraphContentId = 0;
  const objectIdentity = (value: object): number => {
    let id = classGraphContentIds.get(value);
    if (id === undefined) classGraphContentIds.set(value, id = ++nextClassGraphContentId);
    return id;
  };

  const collectGraphTypeSchemas = (
    assets = projectService.registry?.list() ?? [],
    openDocuments: readonly OpenDocument[] = [...documentService.getState().openDocuments.values()],
  ) => {
    return typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets, openDocuments }));
  };

  /**
   * Fingerprint of the given open Class and Animation Graphs and the catalogs they compile against (node positions omitted).
   * It runs on every graph keystroke, so the registry is listed once for all of its catalogs.
   */
  const graphSignatureOf = (tags: ProjectDocument["settings"]["tags"] | undefined, openDocuments: readonly OpenDocument[]) => {
    const assets = projectService.registry?.list() ?? [];
    const typeSchemas = collectGraphTypeSchemas(assets, openDocuments);
    return graphCompileSignature(
      [...openGraphCompileDocuments(openDocuments, assets), ...openAnimGraphSignatureSlices(openDocuments), ...openCodeSignatureSlices(openDocuments)],
      inputAssetCatalog(assets, openDocuments),
      tags,
      collectDataGraphAssets(assets, openDocuments),
      typeSchemas,
      collectGlobalEventCatalog(assets, openDocuments),
      signatureSaveGameDefinition(assets, openDocuments, typeSchemas),
      collectAnimGraphCatalog(assets, openDocuments),
    );
  };

  /**
   * The default Save Game as compile signatures see it: its open tab, else the definition its catalog header carries.
   * A closed one changes only by opening it, which then changes the signature.
   */
  const signatureSaveGameDefinition = (
    assets: Parameters<typeof defaultSaveGameDefinition>[1],
    openDocuments: readonly OpenDocument[],
    typeSchemas: ReturnType<typeof collectGraphTypeSchemas>,
  ) => projectSaveGameDefinitionFrom(
    defaultSaveGameDefinition(options.projectDocument()?.settings.saveGame?.definitionGuid, assets, openDocuments),
    typeSchemas,
  );

  /** The default Save Game Get and Set Save nodes compile and check against (`loadProjectSaveGameDefinition`). */
  const loadGraphSaveGameDefinition = (
    project: ProjectDocument | null | undefined,
    assets: Parameters<typeof defaultSaveGameDefinition>[1],
    openDocuments: readonly OpenDocument[],
    typeSchemas: ReturnType<typeof collectGraphTypeSchemas>,
    stored?: ReadonlyMap<string, StoredPlayDocument>,
  ) => loadProjectSaveGameDefinition(project?.settings.saveGame?.definitionGuid, assets, openDocuments, typeSchemas,
    (kind, path) => closedDocumentContent(kind, path, project?.settings.saveGame?.definitionGuid ?? undefined, stored));

  /** The signature of the open documents as they are now. */
  const graphSignature = (tags: ProjectDocument["settings"]["tags"] | undefined) =>
    graphSignatureOf(tags, [...documentService.getState().openDocuments.values()]);

  /**
   * Compile on Save: warm the codegen cache for open Class and Animation
   * Graphs only, with editor Play's options, and return their signature, which
   * the caller records as compiled. Play still runs `collectPlayPreviewScripts`
   * for its closure and reuses each graph whose compile key matches.
   */
  const compileOpenGraphs = async (tags: ProjectDocument["settings"]["tags"] | undefined): Promise<string> => {
    const assets = projectService.registry?.list() ?? [];
    const openDocuments = documentService.getOpenDocumentsOrdered();
    const graphs = openDocuments
      .filter((doc) => doc.ref.kind === "graph" && doc.content)
      .map((doc) => {
        const asset = assets.find((entry) => entry.path === doc.ref.path);
        return {
          path: doc.ref.path,
          content: doc.content as SerializedGraph,
          parentClassId: asset?.header.parentClass ?? null,
        };
      });
    const animGraphs = openDocuments
      .filter((doc) => isAnimGraphDocumentKind(doc.ref.kind) && doc.content)
      .map((doc) => ({
        guid: assets.find((entry) => entry.path === doc.ref.path)?.header.guid ?? doc.ref.path,
        path: doc.ref.path,
        document: doc.content,
      }));
    const typeSchemas = collectGraphTypeSchemas();
    const inputAssets = inputAssetCatalog(assets, [...documentService.getState().openDocuments.values()]);
    const dataAssets = collectDataGraphAssets(assets, [...documentService.getState().openDocuments.values()]);
    const globalEvents = collectGlobalEventCatalog(assets, openDocuments);
    const animGraphCatalog = collectAnimGraphCatalog(assets, openDocuments);
    const saveGameDefinition = await loadGraphSaveGameDefinition(options.projectDocument(), assets, openDocuments, typeSchemas);
    const transformScriptBody = await typeScriptStripperFor([graphs.map((graph) => graph.content), animGraphs.map((graph) => graph.document)]);
    // Open Code assets are read and checked too, so Play reuses their analysis; graphs wait for their `async` methods.
    const codeAssets = new Map(assets.filter((asset) => asset.header.type === CODE_ASSET_TYPE).map((asset) => [asset.path, asset]));
    const openCode = await compileCodeDocuments(openDocuments.filter((doc) => doc.ref.kind === "code" && doc.content).map((doc) => ({
      path: doc.ref.path, content: doc.content, parentClassId: codeAssets.get(doc.ref.path)?.header.parentClass ?? null,
    })), codeCompileOptions(registryClassParentLookup(projectService.registry)));
    compileGraphDocuments(graphs, {
      ...EDITOR_PLAY_COMPILE,
      codeClasses: codeGraphCompileClasses(openCode.bundles, assets),
      // As Play compiles them, so the warmed keys match.
      spawnClassGraphs: collectClassGraphsForPalette({ assets, openDocuments, classIdForPath: classIdForGraphPath }),
      scriptInterfaces: collectScriptInterfacesForPalette({ assets, openDocuments }),
      inputAssets,
      globalEvents,
      animGraphs: animGraphCatalog,
      saveGameDefinition,
      dataAssets,
      cache: compileCache,
      enums: typeSchemas.enums,
      structs: typeSchemas.structs,
      dataDefinitions: typeSchemas.dataDefinitions,
      tagRegistry: tags,
      transformScriptBody,
    });
    compileAnimGraphScripts(animGraphs, { ...EDITOR_PLAY_COMPILE, cache: compileCache, inputAssets, globalEvents, saveGameDefinition, dataAssets, ...typeSchemas, tagRegistry: tags, transformScriptBody });
    return graphCompileSignature(
      [...graphs, ...openAnimGraphSignatureSlices(openDocuments), ...openCodeSignatureSlices(openDocuments)],
      inputAssets,
      tags,
      dataAssets,
      typeSchemas,
      globalEvents,
      signatureSaveGameDefinition(assets, openDocuments, typeSchemas),
      animGraphCatalog,
    );
  };

  /** A closed document's content: from `stored` when the caller read it already, else read now. */
  const closedDocumentContent = async (
    kind: "graph" | "code" | "scene" | "scene-layer" | "save-game" | AnimGraphDocumentKind,
    path: string,
    guid: string | undefined,
    stored: ReadonlyMap<string, StoredPlayDocument> | undefined,
  ) => {
    const document = guid ? stored?.get(guid) : undefined;
    return document ? projectService.documentContentFromStored(kind, document) : projectService.loadDocument(kind, path);
  };

  /** `strict` fails on an unreadable Class instead of compiling without it. */
  const loadClassGraphDocuments = async (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], strict = false,
    stored?: ReadonlyMap<string, StoredPlayDocument>): Promise<
    Array<{ path: string; content: SerializedGraph }>
  > => {
    const assets = (projectService.registry?.list() ?? []).filter((asset) => !requiredGuids || requiredGuids.has(asset.header.guid));
    const guidByPath = new Map(assets.map((asset) => [asset.path, asset.header.guid]));
    const paths = classAssetPaths(assets);
    const open = sourceDocuments ? new Map(sourceDocuments.map(document => [document.id, document])) : documentService.getState().openDocuments;
    const loaded = await mapBounded(paths, COLLECTOR_READS, async (path): Promise<{ path: string; content: SerializedGraph } | null> => {
      const openDoc = open.get(documentId({ kind: "graph", path }));
      if (openDoc?.content) {
        return { path, content: openDoc.content as SerializedGraph };
      }
      try {
        const content = (await closedDocumentContent("graph", path, guidByPath.get(path), stored)) as SerializedGraph;
        return { path, content };
      } catch (error) {
        reportLoadFailure("Class", path, error, strict);
        return null;
      }
    });
    return loaded.filter((entry): entry is { path: string; content: SerializedGraph } => entry !== null);
  };

  const loadProjectGraphDocuments = async (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], strict = false,
    stored?: ReadonlyMap<string, StoredPlayDocument>): Promise<
    Array<{
      path: string;
      content: SerializedGraph;
      classId?: string;
      parentClassId?: string | null;
    }>
  > => {
    const documents = await loadClassGraphDocuments(requiredGuids, sourceDocuments, strict, stored);
    const assets = projectService.registry?.list() ?? [];
    const headers = Object.fromEntries(
      assets.map((asset) => [
        asset.path,
        {
          type: asset.header.type,
          parentClass: asset.header.parentClass ?? null,
          name: asset.header.name,
        },
      ]),
    );
    const parentOf = registryClassParentLookup(projectService.registry);
    return collectPlayScriptDocuments(documents, headers, parentOf);
  };

  /**
   * SceneScripts and SceneLayerScripts of the Scenes and Scene Layers in the
   * closure (all of them without one), as Class documents of their
   * `Scene:<guid>` / `SceneLayer:<guid>` classes. Open tabs win over saved files.
   */
  const loadEmbeddedScriptDocuments = async (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], strict = false,
    stored?: ReadonlyMap<string, StoredPlayDocument>): Promise<
    EmbeddedScriptDocument[]
  > => {
    const assets = (projectService.registry?.list() ?? []).filter((asset) =>
      (asset.header.type === "Scene" || asset.header.type === "SceneLayer") &&
      (!requiredGuids || requiredGuids.has(asset.header.guid)));
    const open = sourceDocuments ? new Map(sourceDocuments.map(document => [document.id, document])) : documentService.getState().openDocuments;
    const loaded = await mapBounded(assets, COLLECTOR_READS, async (asset): Promise<EmbeddedScriptDocument | null> => {
      const kind = asset.header.type === "Scene" ? "scene" : "scene-layer";
      const host = embeddedScriptHost(kind, asset);
      if (!host) return null;
      let content = open.get(documentId({ kind, path: asset.path }))?.content as EmbeddedScriptOwner | null | undefined;
      if (!content) {
        try {
          content = await closedDocumentContent(kind, asset.path, asset.header.guid, stored) as EmbeddedScriptOwner;
        } catch (error) {
          reportLoadFailure(kind === "scene" ? "Scene" : "Scene Layer", asset.path, error, strict);
          return null;
        }
      }
      const script = normalizeEmbeddedScript(content?.script);
      if (!script) return null;
      return {
        path: asset.path, content: script, documentKind: kind,
        classId: host.classId, className: host.className, parentClassId: host.parentClass,
        ownedActors: ownedActorsOfScene({ actors: Array.isArray(content?.actors) ? content.actors : [] }),
        ownedTimelineClips: ownedTimelineClipsOfScene(host.assetGuid, { timelineClips: Array.isArray(content?.timelineClips) ? content.timelineClips : [] }),
      };
    });
    return loaded.filter((entry): entry is EmbeddedScriptDocument => entry !== null);
  };

  /**
   * Code assets (all of them without `requiredGuids`) as the Code compiler reads them: open tabs win
   * over saved files, and each keeps its header parent.
   */
  const loadCodeDocuments = async (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], strict = false,
    stored?: ReadonlyMap<string, StoredPlayDocument>): Promise<CodeCompileDocument[]> => {
    const assets = (projectService.registry?.list() ?? []).filter((asset) =>
      asset.header.type === CODE_ASSET_TYPE && (!requiredGuids || requiredGuids.has(asset.header.guid)));
    const open = sourceDocuments ? new Map(sourceDocuments.map(document => [document.id, document])) : documentService.getState().openDocuments;
    const loaded = await mapBounded(assets, COLLECTOR_READS, async (asset): Promise<CodeCompileDocument | null> => {
      let content: unknown = open.get(documentId({ kind: "code", path: asset.path }))?.content;
      if (!content) {
        try {
          content = await closedDocumentContent("code", asset.path, asset.header.guid, stored);
        } catch (error) {
          reportLoadFailure("Code asset", asset.path, error, strict);
          return null;
        }
      }
      return { path: asset.path, content, parentClassId: asset.header.parentClass ?? null, className: asset.header.name };
    });
    return loaded.filter((entry): entry is CodeCompileDocument => entry !== null);
  };

  /** Code classes compile against every Code asset's class id, so a graph Class parent is refused, and the project's Tags. */
  const codeCompileOptions = (parentOf: (id: string) => string | null): CodeCompileOptions => {
    const assets = projectService.registry?.list() ?? [];
    return {
      parentOf,
      tagRegistry: options.projectDocument()?.settings.tags,
      assetOf: (guid) => {
        const asset = projectService.registry?.getByGuid(guid);
        return asset ? { type: asset.header.type } : undefined;
      },
      globalEvents: collectGlobalEventCatalog(assets, [...documentService.getState().openDocuments.values()]),
      codeClassIds: new Set(assets.filter((asset) => asset.header.type === CODE_ASSET_TYPE).map((asset) => classIdForGraphPath(asset.path))),
      // `extends` names a class: the Code classes by the names their sources declare, and the graph Classes.
      parentCatalog: codeParentCatalog(assets),
      typeSchemas: collectGraphTypeSchemas(assets),
    };
  };

  const loadProjectAnimGraphDocuments = async (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], strict = false,
    stored?: ReadonlyMap<string, StoredPlayDocument>) => {
    const assets = (projectService.registry?.list() ?? []).filter(
      (asset) => isAnimGraphAssetType(asset.header.type) && (!requiredGuids || requiredGuids.has(asset.header.guid)),
    );
    const open = sourceDocuments ? new Map(sourceDocuments.map(document => [document.id, document])) : documentService.getState().openDocuments;
    const loaded = await mapBounded(assets, COLLECTOR_READS, async (asset): Promise<PlayAnimGraphEntry | null> => {
      const kind: AnimGraphDocumentKind = asset.header.type === "AnimationGraph2D" ? "anim-graph-2d" : "anim-graph-3d";
      const openDoc = open.get(
        documentId({ kind, path: asset.path }),
      );
      if (openDoc?.content) {
        return { guid: asset.header.guid, document: openDoc.content };
      }
      try {
        return {
          guid: asset.header.guid,
          document: await closedDocumentContent(kind, asset.path, asset.header.guid, stored),
        };
      } catch (error) {
        reportLoadFailure("Animation Graph", asset.path, error, strict);
        return null;
      }
    });
    const entries = loaded.filter((entry): entry is PlayAnimGraphEntry => entry !== null);
    const pathByGuid = new Map(assets.map((asset) => [asset.header.guid, asset.path]));
    // Each Animation Event node compiles as its event is now, whatever it was when the node was placed.
    const registered = projectService.registry?.list() ?? [];
    const typeByGuid = new Map(assets.map((asset) => [asset.header.guid, asset.header.type]));
    return collectAnimGraphCompileDocuments(
      entries.map((entry) => {
        const dimension = typeByGuid.get(entry.guid) === "AnimationGraph2D" ? "2d" : "3d";
        return { ...entry, document: refreshAnimGraphEvents(entry.document, dimension, registered) };
      }),
      (guid) => pathByGuid.get(guid) ?? null,
    );
  };

  /**
   * The problems of Play's Animation Graphs, open or closed, by the check a compile runs on open documents
   * (`openGraphDiagnostics`). A graph whose content and inputs are those of its last check is not checked again.
   */
  const checkAnimGraphDocuments = async (
    animDocuments: readonly { path: string; document: unknown }[],
    openDocuments: readonly OpenDocument[],
    projectDocument: ProjectDocument | null,
  ): Promise<Diagnostic[]> => {
    const settings = projectDocument?.settings;
    // The checks read the catalogs of the registry and the open documents: the same ones give the same catalogs.
    const key = JSON.stringify([
      projectService.registry?.generation, extensionNodesFingerprint(), settings?.saveGame?.definitionGuid, settings?.colorPalettes,
      openDocuments.map((doc) => [doc.id, doc.content ? objectIdentity(doc.content) : null]),
    ]);
    const found = new Map<string, readonly Diagnostic[]>();
    const stale = new Map<string, { document: unknown; hash: string; checked: OpenDocument }>();
    for (const { path, document } of animDocuments) {
      const known = animGraphChecks.get(path);
      const hash = known?.document === document ? known!.hash : fnv1a64(JSON.stringify(document));
      if (known && known.key === key && known.hash === hash) {
        found.set(path, known.rows);
        continue;
      }
      const asset = projectService.registry?.getByPath(path);
      const kind = asset && documentKindForAssetType(asset.header.type);
      if (!asset || !kind || !isAnimGraphDocumentKind(kind)) continue;
      const ref = { kind, path, label: asset.header.name };
      stale.set(path, { document, hash, checked: { id: documentId(ref), ref, content: document as OpenDocument["content"], layout: null, dirty: false } });
    }
    if (stale.size > 0) {
      // Loaded with the first Play, as the content checks are.
      const { openGraphDiagnostics } = await import("./open-graph-diagnostics");
      const checks = await openGraphDiagnostics([...stale.values()].map((entry) => entry.checked), { open: openDocuments, project: projectService, projectDocument });
      for (const { path, rows } of checks) {
        const { document, hash } = stale.get(path)!;
        animGraphChecks.set(path, { document, hash, key, rows });
        found.set(path, rows);
      }
    }
    // Only this closure's graphs stay: one deleted, renamed or no longer used holds its document for nothing.
    const used = new Set(animDocuments.map(({ path }) => path));
    for (const path of animGraphChecks.keys()) if (!used.has(path)) animGraphChecks.delete(path);
    return animDocuments.flatMap(({ path }) => found.get(path) ?? []);
  };

  const collectEditorUtilityScripts = async (): Promise<
    ScriptBundleEntry[]
  > => {
    const assets = projectService.registry?.list() ?? [];
    const headers = Object.fromEntries(
      assets.map((asset) => [
        asset.path,
        { type: asset.header.type, parentClass: asset.header.parentClass ?? null },
      ]),
    );
    const parentOf = registryClassParentLookup(projectService.registry);
    const registered = mergePluginEditorUtilityObjects(
      options.projectDocument()?.settings.editorUtilityObjects ?? [],
      projectService.plugins
        .filter((plugin) =>
          projectService.registry?.getRoot(`plugin:${plugin.pluginGuid}`),
        )
        .map((plugin) => plugin.settings),
    );
    const classIds = new Set(registered.map((id) => id.trim()).filter(Boolean));
    if (classIds.size === 0) return [];
    // The host holds the registered classes, their parents (whose variables and events they inherit) and every Editor
    // Function Library, which a utility may call, whether a graph or Code. With them, the other Function Libraries those
    // call, and the ones these call in turn. Only the registered ones get an object (`createEditorUtilityObjects`).
    const wanted = new Set<string>();
    for (const asset of assets) {
      if (!isEditorOnlyAsset(asset.header, parentOf)) continue;
      const classId = classIdForGraphPath(asset.path);
      if (!classIds.has(classId) && !isEditorFunctionLibraryClass(classId, parentOf)) continue;
      for (const id of walkAncestry(classId, parentOf)) wanted.add(id);
    }
    const libraries = assets.filter((asset) => isClassAssetType(asset.header.type) && isFunctionLibraryClass(asset.header.parentClass, parentOf))
      .map((asset) => ({
        classId: classIdForGraphPath(asset.path),
        // The name Code calls it by.
        named: new RegExp(`(?<![\\w$])${(asset.header.type === CODE_ASSET_TYPE ? codeClassNameFromAsset(asset) : classIdForGraphPath(asset.path)).replace(/[^\w]/g, "\\$&")}(?![\\w$])`),
      }));
    const documents: Awaited<ReturnType<typeof loadClassGraphDocuments>> = [];
    const codeDocuments: Awaited<ReturnType<typeof loadCodeDocuments>> = [];
    const read = new Set<string>();
    for (;;) {
      const next = (type: string) => new Set(assets
        .filter((asset) => asset.header.type === type && wanted.has(classIdForGraphPath(asset.path)) && !read.has(asset.header.guid))
        .map((asset) => asset.header.guid));
      const [classGuids, codeGuids] = [next("Class"), next(CODE_ASSET_TYPE)];
      if (classGuids.size + codeGuids.size === 0) break;
      for (const guid of [...classGuids, ...codeGuids]) read.add(guid);
      const graphs = classGuids.size > 0 ? await loadClassGraphDocuments(classGuids) : [];
      const sources = codeGuids.size > 0 ? await loadCodeDocuments(codeGuids) : [];
      documents.push(...graphs);
      codeDocuments.push(...sources);
      const called = new Set(graphs.flatMap((document) => [...calledClassIds(document.content)]));
      const code = sources.map((document) => normalizeCodeAsset(document.content).source);
      for (const { classId, named } of libraries) {
        if (called.has(classId) || code.some((source) => named.test(source))) for (const id of walkAncestry(classId, parentOf)) wanted.add(id);
      }
    }
    const selected = selectEditorUtilityGraphs(documents, { headers, parentOf, classIds: wanted });
    const typeSchemas = collectGraphTypeSchemas();
    const transformScriptBody = await typeScriptStripperFor(selected.map((document) => document.content));
    // Code compiles as Play compiles it.
    const code = await compileCodeDocuments(codeDocuments, codeCompileOptions(parentOf));
    return [...compileGraphDocuments(selected, {
      codeClasses: codeGraphCompileClasses(code.bundles, assets),
      spawnClassGraphs: collectClassGraphsForPalette({
        assets,
        openDocuments: documentService.getOpenDocumentsOrdered(),
        classIdForPath: classIdForGraphPath,
      }),
      scriptInterfaces: collectScriptInterfacesForPalette({ assets, openDocuments: documentService.getOpenDocumentsOrdered() }),
      transformScriptBody,
      inputAssets: inputAssetCatalog(projectService.registry?.list() ?? [], [...documentService.getState().openDocuments.values()]),
      dataAssets: collectDataGraphAssets(projectService.registry?.list() ?? [], [...documentService.getState().openDocuments.values()]),
      cache: compileCache,
      enums: typeSchemas.enums,
      structs: typeSchemas.structs,
      dataDefinitions: typeSchemas.dataDefinitions,
      tagRegistry: options.projectDocument()?.settings.tags,
    }), ...code.bundles];
  };

  const collectPlayPreviewScripts = async (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], sourceProject?: ProjectDocument, compileOptions?: PlayScriptCompileOptions): Promise<{
    bundles: ScriptBundleEntry[];
    diagnostics: Diagnostic[];
  }> => {
    // A Play session's closure is required content; a whole-project compile skips unreadable files.
    const strict = requiredGuids !== undefined;
    // Read the tabs once, before closed files load: an edit applies to the
    // shared document in place, so copy each one to keep its content as read.
    // A restored tab that finishes loading meanwhile compiles from disk but is
    // left out of the recorded signature, so it reads as needing a compile, as
    // it does when it loads after any recorded compile.
    const openDocuments = sourceDocuments ?? [...documentService.getState().openDocuments.values()].map((document) => ({ ...document }));
    const stored = compileOptions?.storedDocuments;
    const classDocuments = await loadProjectGraphDocuments(requiredGuids, openDocuments, strict, stored);
    const embeddedDocuments = await loadEmbeddedScriptDocuments(requiredGuids, openDocuments, strict, stored);
    const documents = [...classDocuments, ...embeddedDocuments];
    const animDocuments = await loadProjectAnimGraphDocuments(requiredGuids, openDocuments, strict, stored);
    const codeDocuments = await loadCodeDocuments(requiredGuids, openDocuments, strict, stored);
    // Behaviour Trees are checked as their editor checks them. Play checks its closure's trees in `checkPlayContent`:
    // these scripts stay cached while a tree changes.
    const treeDiagnostics = requiredGuids ? [] : await behaviourTreePlayDiagnostics(projectService.registry?.list() ?? [], async (kind, path) =>
      openDocuments.find((document) => document.id === documentId({ kind, path }))?.content ?? projectService.loadDocument(kind, path), knownClassLookup(projectService.registry?.list() ?? []));
    if (documents.length === 0 && animDocuments.length === 0 && codeDocuments.length === 0) {
      return { bundles: [], diagnostics: treeDiagnostics };
    }
    const parentOf = registryClassParentLookup(projectService.registry);
    // Code assets compile on their own path (stripped and parsed, not code generated from a graph) into the same entries.
    const code = await compileCodeDocuments(codeDocuments, codeCompileOptions(parentOf));
    const assets = projectService.registry?.list() ?? [];
    // Loaded only when a body needs it; the same transform validates and compiles every document.
    const transformScriptBody = await typeScriptStripperFor([
      documents.map((doc) => doc.content),
      animDocuments.map((doc) => doc.document),
    ]);
    // Every document validates and compiles against the same catalogs: build each once.
    const inputAssets = inputAssetCatalog(assets, openDocuments);
    const globalEvents = collectGlobalEventCatalog(assets, openDocuments);
    const animGraphCatalog = collectAnimGraphCatalog(assets, openDocuments);
    const dataAssets = collectDataGraphAssets(assets, openDocuments);
    const materialDomains = materialDomainsFromAssets(assets, openDocuments);
    // Implementations and Call Interface nodes follow their interfaces; Play checks them as the graph panel does.
    const scriptInterfaces = collectScriptInterfacesForPalette({ assets, openDocuments });
    const hierarchy = classHierarchyFromParentOf(parentOf);
    const classGraphs = collectClassGraphsForPalette({
      assets,
      openDocuments,
      classIdForPath: classIdForGraphPath,
    });
    for (const doc of documents) {
      classGraphs[doc.classId ?? classIdForGraphPath(doc.path)] = doc.content;
    }
    const typeSchemas = typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets, openDocuments }));
    const saveGameDefinition = await loadGraphSaveGameDefinition(sourceProject ?? options.projectDocument(), assets, openDocuments, typeSchemas, stored);
    const sceneDocuments = collectSceneDocumentsForPalette({
      assets,
      openDocuments,
    });
    const sceneClassIds = sceneDocuments.map((scene) => sceneAssetClassId(scene.guid));
    const subsystemClasses = collectSubsystemClassesForPalette({
      assets,
      openDocuments,
      parentOf,
      classIdForPath: classIdForGraphPath,
    });
    // Embedded scripts also reach their owner's Timeline Clip classes and the dispatchers their event tracks declare.
    const ownedClips = embeddedDocuments.flatMap((doc) => doc.ownedTimelineClips);
    // Every script reaches the Timeline Assets' Timelines, their re-fired events and the clips they hold.
    const timelineAssets = timelineScriptAssets(assets, projectTimelineClips(assets, openDocuments));
    const memberSymbols = uniqueMemberSymbols([
      ...classMemberSymbolsFromGraphs(classGraphs, { parentOf }),
      ...ownedTimelineClipDispatcherSymbols(ownedClips),
      ...timelineScriptSymbols(timelineAssets),
    ]);
    // A Scene's or Timeline Asset's Class is named by its asset in messages.
    const classNames: Record<string, string> = Object.fromEntries([
      ...sceneDocuments.map((scene) => [sceneAssetClassId(scene.guid), scene.name]),
      ...timelineAssets.map((asset) => [asset.classId, asset.name]),
    ]);
    const knownClassIds = knownClassIdSet(parentOf, [
      ...Object.keys(classGraphs),
      ...sceneClassIds,
      // A Scene Layer is a class whether or not it has a script: Create Scene Layer types its output with it.
      ...sceneLayerAssetClassIds(assets),
      ...ownedClips.map((clip) => clip.classId),
      ...timelineScriptClassIds(timelineAssets),
    ]);
    const colorPalettes = (sourceProject ?? options.projectDocument())?.settings.colorPalettes ?? [];
    const locations = projectService.registry ? assetLocations(projectService.registry) : undefined;
    const validationCatalogKey = fnv1a64(JSON.stringify({
      members: memberSymbols,
      scriptInterfaces,
      knownClassIds: [...knownClassIds].sort(),
      classNames,
      inputAssets,
      globalEvents,
      animGraphs: animGraphCatalog,
      saveGameDefinition,
      dataAssets,
      colorPalettes,
      // The folders and paths the Asset Registry checks read; a save that moves none keeps the cache.
      assetLocations: locations?.key,
      enums: typeSchemas.enums,
      structs: typeSchemas.structs,
      dataDefinitions: typeSchemas.dataDefinitions,
      materialDomains: Object.entries(materialDomains).sort(([a], [b]) => a.localeCompare(b)),
      subsystemClasses: [...subsystemClasses].sort(),
      extensionNodes: extensionNodesFingerprint(),
      classGraphIds: Object.entries(classGraphs)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, graph]) => [id, parentOf(id) ?? null, objectIdentity(graph)]),
    }));
    const diagnostics = documents.flatMap((doc) => {
      const assetGuid = doc.path;
      const graphId = documentId({ kind: "documentKind" in doc ? (doc as EmbeddedScriptDocument).documentKind : "graph", path: doc.path });
      const classId = doc.classId ?? classIdForGraphPath(doc.path);
      const cacheKey = `${validationCatalogKey}\0${assetGuid}\0${graphId}\0${classId}`;
      const cached = validationCache.get(doc.content);
      if (cached && cached.key === cacheKey) return [...cached.diagnostics];
      const computed = validateSerializedGraph(doc.content, {
        assetGuid,
        graphId,
        classId,
        hierarchy,
        members: memberSymbols,
        knownClassIds,
        classNames,
        scriptInterfaces,
        inputAssets,
        globalEvents,
        animGraphs: animGraphCatalog,
        saveGameDefinition,
        dataAssets,
        enums: typeSchemas.enums,
        structs: typeSchemas.structs,
        dataDefinitions: typeSchemas.dataDefinitions,
        materialDomains,
        parentOf,
        otherClassGraphs: classGraphs,
        subsystemClasses,
        transformScriptBody,
        colorPalettes,
        assetLocations: locations,
      });
      validationCache.set(doc.content, { key: cacheKey, diagnostics: computed });
      return [...computed];
    });
    for (const doc of documents) {
      diagnostics.push(...timelineGraphDiagnostics(doc.content, timelineAssets, {
        assetGuid: doc.path,
        graphId: documentId({ kind: "documentKind" in doc ? (doc as EmbeddedScriptDocument).documentKind : "graph", path: doc.path }),
      }));
    }
    // Class Defaults and a Class's own Switcher entries whose variable is gone or no longer takes them, or that name a
    // deleted Enum member: warnings. Scenes' and raw documents' stored values are Play's content checks (`checkPlayContent`).
    const classAssetNames = new Map((projectService.registry?.list() ?? [])
      .filter((asset) => isClassAssetType(asset.header.type)).map((asset) => [classIdForGraphPath(asset.path), asset.header.name]));
    const valueContext = { graphs: classGraphs, parentOf, schemas: typeSchemas, classLabel: (classId: string) => classAssetNames.get(classId) };
    for (const doc of classDocuments) {
      const switcher = doc.content.actorDefaults?.properties;
      if (!doc.content.classDefaults && !switcher) continue;
      const classId = doc.classId ?? classIdForGraphPath(doc.path);
      const className = projectService.registry?.getByPath(doc.path)?.header.name ?? classId;
      const anchor = { assetGuid: doc.path, graphId: documentId({ kind: "graph", path: doc.path }) };
      diagnostics.push(...classDefaultsDiagnostics(doc.content, className, doc.parentClassId ?? parentOf(classId), valueContext, anchor));
      // A Switcher Class's own entries (its Prefab Root's Scene Layer Actors).
      diagnostics.push(...switcherEntryValueDiagnostics(switcher, className, valueContext, anchor));
    }
    for (const doc of embeddedDocuments) {
      diagnostics.push(...ownedGetDiagnostics(doc.content, doc.ownedActors,
        { assetGuid: doc.path, graphId: documentId({ kind: doc.documentKind, path: doc.path }) },
        doc.documentKind === "scene" ? "Scene" : "Scene Layer", doc.ownedTimelineClips));
    }
    if (compileOptions?.checkAnimGraphs && animDocuments.length > 0) {
      diagnostics.push(...await checkAnimGraphDocuments(animDocuments, openDocuments, sourceProject ?? options.projectDocument()));
    }
    // Play's closure compiles through the same codegen cache: a graph whose key matches an earlier
    // compile (a previous Play, the whole project, Compile on Save) is not generated again.
    const codeClasses = codeGraphCompileClasses(code.bundles, assets);
    const bundles: ScriptBundleEntry[] = compileOptions?.diagnosticsOnly ? [] : [
      ...compileGraphDocuments(documents, {
        // A graph validation passed whose code generation still failed blocks Play like a validation error.
        onCodegenError: (doc, error) => {
          const embedded = "documentKind" in doc ? (doc as EmbeddedScriptDocument).documentKind : null;
          const kind = embedded === "scene" ? "Scene" : embedded ? "Scene Layer" : "Class";
          const name = projectService.registry?.getByPath(doc.path)?.header.name ?? doc.className ?? classIdForGraphPath(doc.path);
          diagnostics.push(codegenFailure(kind, name, doc.path, documentId({ kind: embedded ?? "graph", path: doc.path }), error));
        },
        // A Call of an `async` Code method waits for it.
        codeClasses,
        // Spawn nodes take the Expose on Spawn inputs of Classes Play loads on demand.
        spawnClassGraphs: classGraphs,
        scriptInterfaces,
        inputAssets,
        globalEvents,
        animGraphs: animGraphCatalog,
        saveGameDefinition,
        dataAssets,
        enums: typeSchemas.enums,
        structs: typeSchemas.structs,
        dataDefinitions: typeSchemas.dataDefinitions,
        tagRegistry: (sourceProject ?? options.projectDocument())?.settings.tags,
        instrumentExecutionTrace: compileOptions?.traceExecution,
        cache: compileCache,
        transformScriptBody,
      }),
      ...compileAnimGraphScripts(animDocuments, {
        // As a Class's: the failure blocks Play and shows at Compile.
        onCodegenError: (doc, error) => {
          const asset = projectService.registry?.getByPath(doc.path);
          const kind = asset ? documentKindForAssetType(asset.header.type) : undefined;
          diagnostics.push(codegenFailure("Animation Graph", asset?.header.name ?? doc.path, doc.path,
            kind ? documentId({ kind, path: doc.path }) : doc.path, error));
        },
        // Its Calls wait for the latent functions and `async` methods of the Classes above.
        classDocuments: documents,
        codeClasses,
        cache: compileCache,
        instrumentExecutionTrace: compileOptions?.traceExecution,
        inputAssets,
        globalEvents,
        saveGameDefinition,
        dataAssets,
        ...typeSchemas,
        tagRegistry: (sourceProject ?? options.projectDocument())?.settings.tags,
        transformScriptBody,
      }),
    ];
    bundles.push(...code.bundles);
    diagnostics.push(...code.diagnostics, ...treeDiagnostics);
    // `openDocuments` are the tabs the compile read, so an edit made while it loaded files stays uncompiled.
    if (!requiredGuids) options.onPreviewScriptsCompiled(graphSignatureOf(options.projectDocument()?.settings.tags, openDocuments));
    return { bundles, diagnostics };
  };

  const loadPlayAssetContent = async (
    kind:
      | AnimGraphDocumentKind
      | "behaviour-tree"
      | "blackboard"
      | "sprite"
      | "sprite-animation"
      | "tileset"
      | "tilemap"
      | "material"
      | "material-function"
      | "material-instance"
      | "audio-mixer"
      | "audio-channel"
      | "sound-attenuation"
      | "float-curve"
      | "particle-emitter"
      | "particle-graph"
      | "particle-system"
      | "water"
      | "render-target"
      | "render-target-texture"
      | "model"
      | "skeleton"
      | "animation"
      | "input-action"
      | "input-axis"
      | "data-definition"
      | "data-tree"
      | "structure"
      | "enum"
      | "audio"
      | "scene-layer"
      | "texture",
    path: string,
  ): Promise<unknown | null> => {
    const openDoc = documentService
      .getState()
      .openDocuments.get(documentId({ kind, path }));
    if (openDoc?.content) return openDoc.content;
    const { registry } = projectService;
    const asset = registry?.getByPath(path);
    try {
      return await projectService.loadDocument(kind, path);
    } catch (error) {
      if (asset && await registry?.isDeletedAfterWrites(asset)) return null;
      console.error(`[play] failed to load ${kind} ${path}`, error);
      return null;
    }
  };

  /**
   * Each asset's content, read a bounded number at a time, keyed by guid in the
   * order given; assets without content are left out.
   */
  const loadedInOrder = async <A,>(
    entries: ReadonlyArray<{ guid: string; asset: A }>,
    load: (asset: A) => Promise<unknown | null>,
  ): Promise<Map<string, unknown>> => {
    const contents = await mapBounded(entries, COLLECTOR_READS, ({ asset }) => load(asset));
    const loaded = new Map<string, unknown>();
    for (const [index, { guid }] of entries.entries()) if (contents[index]) loaded.set(guid, contents[index]);
    return loaded;
  };

  /**
   * Asset rows whose payload is an open tab's unsaved document instead of the
   * saved header, as Play preparation substitutes open documents.
   */
  const workingAssetSources = (assets: readonly IndexedAsset[]) => {
    const open = new Map(documentService.getOpenDocumentsOrdered()
      .filter((doc) => doc.content && doc.ref.kind !== "trace")
      .map((doc) => [doc.ref.path, persistableDocumentContent(doc.ref.kind, doc.content)] as const));
    return assets.map((asset) => ({
      guid: asset.header.guid,
      path: asset.path,
      type: asset.header.type,
      payload: open.get(asset.path) ?? asset.header.payload,
    }));
  };

  const collectPlaySpritePayloads = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
  ): Promise<Map<string, SpritePayload>> => {
    const assets = projectService.registry?.list() ?? [];
    const byGuid = new Map(
      assets
        .filter((asset) => asset.header.type === "Sprite")
        .map((asset) => [asset.header.guid, asset]),
    );
    const needed = [...new Set([
      ...spriteAssetGuidsFromScene(scene),
      ...extraScenes.flatMap((entry) => spriteAssetGuidsFromScene(entry)),
    ])].flatMap((guid) => { const asset = byGuid.get(guid); return asset ? [{ guid, asset }] : []; });
    const loaded = await loadedInOrder(needed, (asset) => loadPlayAssetContent("sprite", asset.path));
    return playSpritePayloadsFromGuids(
      [...loaded.keys()],
      (guid) => loaded.get(guid) ?? null,
      (textureGuid) => texturePixelSizeFromHeader(projectService.registry?.getByGuid(textureGuid)),
    );
  };

  const collectPlayWaterContent = async (requiredGuids?: ReadonlySet<string>): Promise<Map<string, WaterDefinition>> => {
    const waters = new Map<string, WaterDefinition>();
    const assets = (projectService.registry?.list() ?? [])
      .filter((asset) => asset.header.type === "Water" && (!requiredGuids || requiredGuids.has(asset.header.guid)));
    for (const [guid, content] of await loadedInOrder(assets.map((asset) => ({ guid: asset.header.guid, asset })),
      (asset) => loadPlayAssetContent("water", asset.path))) {
      waters.set(guid, normalizeWaterDefinition(content));
    }
    return waters;
  };

  const collectPlayRenderTargets = async (requiredGuids?: ReadonlySet<string>) => {
    const renderTargets = new Map<string, RenderTargetPayload>();
    const renderTargetTextures = new Map<string, RenderTargetTexturePayload>();
    const assets = (projectService.registry?.list() ?? []).filter((asset) =>
      (asset.header.type === "RenderTarget" || asset.header.type === "RenderTargetTexture") &&
      (!requiredGuids || requiredGuids.has(asset.header.guid)));
    for (const [guid, content] of await loadedInOrder(assets.map((asset) => ({ guid: asset.header.guid, asset })),
      (asset) => loadPlayAssetContent(asset.header.type === "RenderTarget" ? "render-target" : "render-target-texture", asset.path))) {
      if (projectService.registry?.getByGuid(guid)?.header.type === "RenderTarget") renderTargets.set(guid, normalizeRenderTargetPayload(content));
      else renderTargetTextures.set(guid, normalizeRenderTargetTexturePayload(content));
    }
    return { renderTargets, renderTargetTextures };
  };

  const collectPlayTilemapContent = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
  ): Promise<{
    tilemaps: Map<string, TilemapPayload>;
    tilesets: Map<string, TilesetPayload>;
  }> => {
    const assets = projectService.registry?.list() ?? [];
    const tilemapsByGuid = new Map(
      assets
        .filter((asset) => asset.header.type === "Tilemap")
        .map((asset) => [asset.header.guid, asset]),
    );
    const tilesetsByGuid = new Map(
      assets
        .filter((asset) => asset.header.type === "Tileset")
        .map((asset) => [asset.header.guid, asset]),
    );
    const loadedMaps = await loadedInOrder([...new Set([
      ...tilemapAssetGuidsFromScene(scene),
      ...extraScenes.flatMap((entry) => tilemapAssetGuidsFromScene(entry)),
    ])].flatMap((guid) => { const asset = tilemapsByGuid.get(guid); return asset ? [{ guid, asset }] : []; }),
    (asset) => loadPlayAssetContent("tilemap", asset.path));
    const tilemaps = playTilemapPayloadsFromGuids(
      [...loadedMaps.keys()],
      (guid) => loadedMaps.get(guid) ?? null,
    );
    const loadedSets = await loadedInOrder([...new Set(tilesetGuidsFromTilemaps(tilemaps))]
      .flatMap((guid) => { const asset = tilesetsByGuid.get(guid); return asset ? [{ guid, asset }] : []; }),
    (asset) => loadPlayAssetContent("tileset", asset.path));
    const tilesets = playTilesetPayloadsFromGuids(
      [...loadedSets.keys()],
      (guid) => loadedSets.get(guid) ?? null,
    );
    // The viewports and nav bake show each map as the current Tilesets resolve it.
    return { tilemaps: refreshStaleTilemaps(tilemaps, tilesets), tilesets };
  };

  const collectPlayAreaEmissions = async (scenes: readonly (SerializedScene | null | undefined)[], includeGraphs = false) => collectAreaEmissions({
    assets: projectService.registry?.list() ?? [], scenes,
    graphs: includeGraphs ? (await loadProjectGraphDocuments()).map((entry) => entry.content) : undefined,
    readChunk: (path, id) => readAssetChunk(path, id),
    onDiagnostic: (message) => console.warn(message),
  });

  const collectPlayTextureBytes = async (
    sprites: ReadonlyMap<string, SpritePayload>,
    tilesets: ReadonlyMap<string, TilesetPayload>,
    extraGuids: readonly string[] = [],
    spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>,
    includeMaterialParameterTextures = false,
    editorLodOverride?: EditorTextureLod | null,
    preserveSourceGuids?: ReadonlySet<string>,
  ): Promise<Map<string, Uint8Array>> => {
    const assets = projectService.registry?.list() ?? [];
    const editorLod: EditorTextureLod = editorLodOverride ?? await createAppSettingsStore().load().then((settings) => ({
      enabled: settings.editorTextureLodEnabled,
      quality: settings.editorTextureLodQuality,
    }));
    const projectLut = options.projectDocument()?.settings.render?.effects?.colorGrading?.lutTextureGuid;
    const preserved = projectLut
      ? new Set([...(preserveSourceGuids ?? []), projectLut])
      : preserveSourceGuids;
    const guids = [
      ...textureGuidsFromPlayPayloads(sprites, tilesets, spriteAnimations),
      ...extraGuids,
    ];
    return collectGpuTextureBytes({
      assets,
      guids,
      // Play compiles all gameplay classes, including later Spawn Actor
      // targets; use that same set and its function graphs for texture literals.
      graphs: includeMaterialParameterTextures
        ? (await loadProjectGraphDocuments()).map((entry) => entry.content)
        : undefined,
      readChunk: (path, chunkId) =>
        readAssetChunk(path, chunkId),
      editorLod,
      downsampleConcurrency: supportsWorkerTextureDownsample() ? 4 : 1,
      downsampleSourceCached: (bytes, targetEdge, cacheKey) =>
        downsampleTextureToRawRgba(bytes, targetEdge, cacheKey),
      preserveSourceGuids: preserved,
      onMissingKtx2: (guid) => {
        void projectService.retryTextureEncoding(guid).catch((error: unknown) =>
          console.warn(`[play] Texture ${guid} could not be queued for KTX2 encoding`, error));
      },
    });
  };

  const collectPlayTexturePixelSizes = (
    sprites: ReadonlyMap<string, SpritePayload>,
    tilesets: ReadonlyMap<string, TilesetPayload>,
    extraGuids: readonly string[] = [],
    spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>,
  ): Map<string, { width: number; height: number }> => {
    const assets = projectService.registry?.list() ?? [];
    const guids = [
      ...textureGuidsFromPlayPayloads(sprites, tilesets, spriteAnimations),
      ...extraGuids,
    ];
    return texturePixelSizesFromHeaders(assets, guids);
  };

  const collectPlayFontFacetypeBytes = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
  ): Promise<Map<string, Uint8Array>> => {
    const sources = workingAssetSources(projectService.registry?.list() ?? []);
    return collectFontFacetypeBytes(
      sources,
      fontGuidsForSceneRepresentation([scene, ...extraScenes], sources, "facetype"),
      (path, chunkId) => readAssetChunk(path, chunkId),
    );
  };

  const collectPlayFontMsdfPair = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
  ) => {
    const sources = workingAssetSources(projectService.registry?.list() ?? []);
    return collectFontMsdfPair(
      sources,
      fontGuidsForSceneRepresentation([scene, ...extraScenes], sources, "msdf", options.projectDocument()?.settings.fonts.defaultFontGuid),
      (path, chunkId) => readAssetChunk(path, chunkId),
    );
  };

  const collectPlayFontFaceEntries = async (requiredGuids?: ReadonlySet<string>) => {
    const assets = (projectService.registry?.list() ?? []).filter((asset) => !requiredGuids || requiredGuids.has(asset.header.guid));
    return collectFontAssetEntries(
      workingAssetSources(assets),
      (path, chunkId) => readAssetChunk(path, chunkId),
    );
  };

  const collectPlayFontCssStacks = () => {
    return collectFontCssStacks(
      workingAssetSources(projectService.registry?.list() ?? []),
      options.projectDocument()?.settings.fonts,
    );
  };

  const collectPlayModelBytes = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
    requiredGuids?: ReadonlySet<string>,
  ): Promise<Map<string, Uint8Array>> => {
    const assets = projectService.registry?.list() ?? [];
    const byGuid = new Map(
      assets.map((asset) => [asset.header.guid, asset] as const),
    );
    const bytes = new Map<string, Uint8Array>();
    const animationRows = workingAssetSources(assets.filter((asset) =>
      asset.header.type === "Animation" && (!requiredGuids || requiredGuids.has(asset.header.guid))));
    const modelSkeletons = new Map(assets.filter((asset) => asset.header.type === "Model")
      .map((asset) => [asset.header.guid, normalizeModelPayload(asset.header.payload ?? {}).skeletonGuid] as const));
    const models = [...new Set(modelGuidsForPlayRetarget(
      [
        ...modelAssetGuidsFromScene(scene),
        ...extraScenes.flatMap((entry) => modelAssetGuidsFromScene(entry)),
      ],
      animationRows,
      modelSkeletons,
    ))].flatMap((guid) => { const asset = byGuid.get(guid); return asset ? [{ guid, asset }] : []; });
    const sources = await mapBounded(models, COLLECTOR_READS, ({ asset }) => readAssetChunk(asset.path, "source"));
    for (const [index, { guid }] of models.entries()) {
      const source = sources[index];
      if (source && source.byteLength > 0) bytes.set(guid, source);
    }
    return bytes;
  };

  const collectPlayModelPayloads = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
  ): Promise<Map<string, ModelPayload>> => {
    const assets = projectService.registry?.list() ?? [];
    const byGuid = new Map(
      assets
        .filter((asset) => asset.header.type === "Model")
        .map((asset) => [asset.header.guid, asset] as const),
    );
    const payloads = new Map<string, ModelPayload>();
    const models = [...new Set([
      ...modelAssetGuidsFromScene(scene),
      ...extraScenes.flatMap((entry) => modelAssetGuidsFromScene(entry)),
    ])].flatMap((guid) => { const asset = byGuid.get(guid); return asset ? [{ guid, asset }] : []; });
    const contents = await mapBounded(models, COLLECTOR_READS, ({ asset }) => loadPlayAssetContent("model", asset.path));
    for (const [index, { guid, asset }] of models.entries()) {
      payloads.set(guid, normalizeModelPayload(contents[index] ?? asset.header.payload ?? {}));
    }
    return payloads;
  };

  /**
   * The Input assets a Play session maps from boot to its end: every one an exported game would ship
   * (`isPackagedInputAsset`), whichever Scene Play starts from, so a later Scene's Event Input fires as in
   * the packaged game. `payloads`: documents the caller prepared already, by guid (Play's closure); the
   * others are read, each a small document.
   */
  const collectPlayInputAssets = async (payloads?: ReadonlyMap<string, unknown>): Promise<InputAssetDefinition[]> => {
    const registry = projectService.registry;
    const included = {
      // The registry mounts exactly the enabled plugins.
      pluginEnabledGuids: new Set((registry?.listRoots() ?? []).flatMap((root) => root.id.startsWith("plugin:") ? [root.id.slice("plugin:".length)] : [])),
      parentOf: registryClassParentLookup(registry),
    };
    const assets = (registry?.list() ?? []).filter((asset) => !asset.placeholder &&
      isPackagedInputAsset({ type: asset.header.type, rootId: asset.rootId, parentClass: asset.header.parentClass }, included));
    return mapBounded(assets, COLLECTOR_READS, async (asset) => {
      const type = asset.header.type as InputAssetDefinition["type"];
      const content = payloads?.get(asset.header.guid) ??
        await loadPlayAssetContent(type === "InputAction" ? "input-action" : "input-axis", asset.path);
      if (!content) throw new PlaySourceError(`Unable to load input asset ${asset.header.name}`, [{ assetGuid: asset.header.guid }]);
      return { ...normalizeInputAssetPayload(type, content), guid: asset.header.guid, name: asset.header.name, type };
    });
  };

  const collectPlayAudio = async (requiredGuids?: ReadonlySet<string>) => {
    const assets = (projectService.registry?.list() ?? []).filter((asset) => !requiredGuids || requiredGuids.has(asset.header.guid));
    const audioAssets = assets.filter((asset) =>
      ["Audio", "AudioMixer", "AudioChannel", "SoundAttenuation"].includes(
        asset.header.type,
      ),
    );
    const payloads: Array<{ guid: string; type: string; payload: unknown }> = await mapBounded(audioAssets, COLLECTOR_READS, async (asset) => {
      const kind =
        asset.header.type === "AudioMixer"
          ? "audio-mixer"
          : asset.header.type === "AudioChannel"
            ? "audio-channel"
            : asset.header.type === "SoundAttenuation"
              ? "sound-attenuation"
              : "audio";
      const content =
        (await loadPlayAssetContent(kind, asset.path)) ?? asset.header.payload;
      return {
        guid: asset.header.guid,
        type: asset.header.type,
        payload: content,
      };
    });
    // Only the Float Curves a Custom falloff names, with their open drafts.
    const curveGuids = attenuationCurveGuids(payloads.filter((entry) => entry.type === "SoundAttenuation").map((entry) => entry.payload));
    const curveAssets = (projectService.registry?.list() ?? []).filter((asset) =>
      asset.header.type === "FloatCurve" && curveGuids.has(asset.header.guid));
    payloads.push(...await mapBounded(curveAssets, COLLECTOR_READS, async (asset) => ({
      guid: asset.header.guid,
      type: asset.header.type,
      payload: (await loadPlayAssetContent("float-curve", asset.path)) ?? asset.header.payload,
    })));
    return {
      library: playAudioLibraryFromAssets({
        mixerGuid: options.projectDocument()?.settings.audio.audioMixerGuid ?? null,
        assets: payloads,
      }),
      loadSourceBytes: createPlayAudioSourceLoader({
        assets: audioAssets.map((asset, index) => ({
          guid: asset.header.guid,
          path: asset.path,
          type: asset.header.type,
          payload: payloads[index]?.payload,
        })),
        readChunk: (path, chunkId) =>
          readAssetChunk(path, chunkId),
      }),
    };
  };

  const collectPlayMaterialLibrary = async (
    scene?: SerializedScene | null,
    extraScenes: readonly SerializedScene[] = [],
    extraMaterialGuids: readonly string[] = [],
  ): Promise<{
    documents: Map<string, MaterialDocument>;
    functions: Map<string, MaterialFunctionDocument>;
    textureGuids: string[];
  }> => {
    const assets = projectService.registry?.list() ?? [];
    const byGuid = new Map(
      assets.map((asset) => [asset.header.guid, asset] as const),
    );
    const loaded = new Map<string, unknown>();
    const loadGuid = async (guid: string) => {
      if (loaded.has(guid)) return;
      const asset = byGuid.get(guid);
      if (!asset) return;
      const kind =
        asset.header.type === "MaterialFunction"
          ? "material-function"
          : asset.header.type === "Material"
            ? "material"
            : asset.header.type === "MaterialInstance"
              ? "material-instance"
              : null;
      if (!kind) return;
      const content = await loadPlayAssetContent(kind, asset.path);
      if (content) loaded.set(guid, content);
    };
    const needed = new Set(
      playMaterialGuidsFromSources(
        [scene, ...extraScenes],
        extraMaterialGuids,
      ),
    );
    let grew = true;
    while (grew) {
      grew = false;
      await mapBounded([...needed], COLLECTOR_READS, loadGuid);
      const closure = materialClosureFromGuids([...needed], (guid) =>
        loaded.get(guid) ?? null,
      );
      for (const guid of closure.referenced) {
        if (needed.has(guid)) continue;
        needed.add(guid);
        grew = true;
      }
    }
    const closure = materialClosureFromGuids([...needed], (guid) =>
      loaded.get(guid) ?? null,
    );
    const documents = new Map<string, MaterialDocument>();
    const functions = new Map<string, MaterialFunctionDocument>();
    for (const guid of closure.materials) {
      const content = loaded.get(guid);
      if (content) documents.set(guid, normalizeMaterialDocument(content));
    }
    for (const guid of closure.functions) {
      const content = loaded.get(guid);
      if (content) {
        functions.set(guid, normalizeMaterialFunctionDocument(content));
      }
    }
    // Instances render as their root graph with replaced parameter values.
    const instances = new Map(closure.instances.flatMap((guid) => {
      const content = loaded.get(guid);
      return content ? [[guid, normalizeMaterialInstanceDocument(content)] as const] : [];
    }));
    for (const [guid, document] of materializeMaterialInstances(documents, instances)) {
      documents.set(guid, document);
    }
    return { documents, functions, textureGuids: closure.textures };
  };

  /** Per document payload: the context key its rows were checked under, and the rows. */
  const contentCache = new WeakMap<object, { key: string; diagnostics: readonly Diagnostic[] }>();

  /**
   * Play's content checks (`PlayAssetSourceHost.checkContent`): every Scene, Scene Layer, Timeline Clip asset and raw
   * document of a Play closure, as the open document's Compiler Results checks it (`contentDiagnostics`), and every
   * Behaviour Tree against its Blackboard (`behaviourTreePlayDiagnostics`). Each document's content rows are kept per payload object and the catalogs they read, so a Play that reads the same documents
   * under the same Enums, Structures, Classes and Timeline Clips checks none of them again. The checks load with the first
   * Play, out of the Homepage's preload.
   */
  const checkPlayContent = async (documents: readonly PlayContentDocument[], values: RuntimeValueContext): Promise<Diagnostic[]> => {
    const { CONTENT_DIAGNOSTIC_TYPES, contentDiagnosticContextKey, contentDiagnostics, projectContentDiagnosticContext } = await import("../lib/content-diagnostics");
    const registry = projectService.registry;
    // An Animation Graph's variable defaults are among its own checks (`checkAnimGraphDocuments`).
    const checked = documents.filter((document) => CONTENT_DIAGNOSTIC_TYPES.has(document.type) && !isAnimGraphAssetType(document.type));
    if (!registry || checked.length === 0) return [];
    const assets = registry.list();
    const context = projectContentDiagnosticContext({ assets, openDocuments: [...documentService.getState().openDocuments.values()], values });
    const key = fnv1a64(contentDiagnosticContextKey(context, assets.flatMap((asset) => asset.header.type === "Timeline" ? [[asset.header.guid, asset.header.name] as const] : [])));
    const payloads = new Map(documents.map((document) => [document.path, document.payload]));
    const treeDiagnostics = await behaviourTreePlayDiagnostics(
      documents.map(({ guid, type, path }) => ({ path, header: { guid, type } })), async (_kind, path) => payloads.get(path), knownClassLookup(assets));
    return [...treeDiagnostics, ...checked.flatMap((document) => {
      const cached = contentCache.get(document.payload);
      if (cached && cached.key === `${key}\0${document.path}\0${document.name}`) return [...cached.diagnostics];
      const kind = documentKindForAssetType(document.type);
      const graphId = kind ? documentId({ kind, path: document.path }) : document.path;
      const diagnostics = contentDiagnostics({ type: document.type, path: document.path, name: document.name, graphId, payload: document.payload }, context);
      contentCache.set(document.payload, { key: `${key}\0${document.path}\0${document.name}`, diagnostics });
      return [...diagnostics];
    })];
  };

  return {
    collectGraphTypeSchemas,
    graphSignature,
    checkPlayContent,
    compileOpenGraphs,
    /** Drop cached codegen (project open and close). */
    clearCompileCache: () => {
      compileCache.clear();
      animGraphChecks.clear();
    },
    collectPlayPreviewScripts,
    collectEditorUtilityScripts,
    collectPlaySpritePayloads,
    collectPlayWaterContent,
    collectPlayRenderTargets,
    collectPlayTilemapContent,
    collectPlayAreaEmissions,
    collectPlayTextureBytes,
    collectPlayTexturePixelSizes,
    collectPlayFontFacetypeBytes,
    collectPlayFontMsdfPair,
    collectPlayFontFaceEntries,
    collectPlayFontCssStacks,
    collectPlayModelBytes,
    collectPlayModelPayloads,
    collectPlayInputAssets,
    collectPlayAudio,
    collectPlayMaterialLibrary,
  };
}
