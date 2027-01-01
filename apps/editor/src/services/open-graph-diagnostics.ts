import { EXTENSION_GRAPH_PAYLOAD_KEY, isAnimGraphDocumentKind, type ProjectDocument, type SerializedScene } from "@haptic/core";
import { compileExtensionGraph, normalizeExtensionGraphDocument, type IndexedAsset } from "@haptic/assets";
import { normalizeParticleGraphDocument, validateParticleGraphDocument } from "@haptic/particle-graph";
import { sceneAssetClassId } from "@haptic/object-model";
import type { Diagnostic } from "@haptic/scripting";
import {
  materialDependencies,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { animGraphClipCatalog } from "../lib/anim-clip-catalog";
import { animGraphDocumentDiagnostics, asAnimGraph } from "../lib/anim-graph-checks";
import { collectAnimGraphCatalog } from "../lib/anim-graph-catalog";
import { animGraphDocumentEvents } from "../lib/anim-graph-events";
import { asRecord } from "../lib/as-record";
import { assetGraphDiagnostics } from "../lib/asset-graph-rows";
import { behaviourTreeClasses } from "../lib/behaviour-tree-classes";
import { classAssetLabels, classParentLookup } from "../lib/class-asset-lookup";
import { collectDataGraphAssets } from "../lib/data-graph";
import { logicGraphHostClass } from "../lib/embedded-script";
import { findExtensionAssetType } from "../lib/extension-asset-types";
import { collectGlobalEventCatalog } from "../lib/global-event-catalog";
import { collectGlobalParameterCatalog } from "../lib/global-parameter-catalog";
import { inputAssetCatalog } from "../lib/input-asset-catalog";
import {
  collectClassGraphsForPalette,
  collectGraphTypeAssets,
  collectSceneDocumentsForPalette,
  collectScriptInterfacesForPalette,
  collectSubsystemClassesForPalette,
  typeSchemasFromGraphAssets,
  withEngineClassGraphs,
} from "../lib/logic-graph-document";
import { logicGraphOrDefault } from "../lib/logic-graph-or-default";
import { materialDomainsFromAssets } from "../lib/material-asset-filters";
import { materialDocumentDiagnostics, registryTextureExists } from "../lib/material-diagnostics";
import { ownedActorsOfScene, ownedTimelineClipsOfScene } from "../lib/owned-actor-gets";
import { particleGraphCheckContext } from "../lib/particle-graph-checks";
import { MODEL_DOCUMENT_KINDS } from "../lib/physics-pairing-diagnostics";
import { loadProjectSaveGameDefinition } from "../lib/save-game-catalog";
import { createSceneLayerScriptGraphsSelector } from "../lib/scene-layer-script-graphs";
import {
  scriptGraphDiagnostics,
  scriptKnownClassIds,
  scriptMemberSymbols,
  scriptPinTypeNames,
  type ScriptGraphCatalogs,
} from "../lib/script-graph-diagnostics";
import { projectTimelineClips } from "../lib/timeline-asset-index";
import { timelineScriptAssets } from "../lib/timeline-script-catalog";
import { typeScriptStripperFor } from "../lib/typescript-strip";
import { MATERIAL_DOCUMENT_KINDS } from "../lib/use-open-documents-of-kinds";
import { behaviourTreeGameDiagnostics } from "./behaviour-tree-game-diagnostics";
import type { OpenDocument } from "./document-service";
import { classHierarchyFromParentOf } from "./graph-validation";
import { isScriptGraphDocumentKind, type GraphCheck } from "./open-graph-checks";
import type { ProjectService } from "./project-service";
import { classIdForGraphPath } from "./script-compiler";

export interface OpenGraphDiagnosticsContext {
  /** Every open document, whose unsaved content wins over its file. */
  open: readonly OpenDocument[];
  project: Pick<ProjectService, "registry" | "extensions" | "loadDocument">;
  projectDocument: ProjectDocument | null;
}

const ofKinds = (open: readonly OpenDocument[], kinds: readonly string[]) => open.filter((doc) => kinds.includes(doc.ref.kind));

/** The catalogs `useGraphPanelCatalogs` keeps for a mounted graph panel, built once from the open documents and the registry. */
async function scriptCatalogs(assets: readonly IndexedAsset[], { open, project, projectDocument }: OpenGraphDiagnosticsContext): Promise<ScriptGraphCatalogs> {
  const parentOf = classParentLookup(assets);
  const openDocuments = [...open];
  const typeSchemas = typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets, openDocuments }));
  const layers = createSceneLayerScriptGraphsSelector()(assets, openDocuments);
  return {
    parentOf,
    hierarchy: classHierarchyFromParentOf(parentOf),
    otherClassGraphs: {
      ...withEngineClassGraphs(collectClassGraphsForPalette({ assets, openDocuments, classIdForPath: classIdForGraphPath })),
      ...layers.graphs,
    },
    subsystemClasses: collectSubsystemClassesForPalette({ assets, openDocuments, parentOf, classIdForPath: classIdForGraphPath }),
    scriptInterfaces: collectScriptInterfacesForPalette({ assets, openDocuments }),
    sceneDocuments: collectSceneDocumentsForPalette({ assets, openDocuments }),
    sceneLayerNames: layers.names,
    timelineAssets: timelineScriptAssets(assets, projectTimelineClips(assets, openDocuments)),
    typeSchemas,
    inputAssets: inputAssetCatalog(assets, openDocuments),
    saveGameDefinition: await loadProjectSaveGameDefinition(projectDocument?.settings.saveGame?.definitionGuid, assets, openDocuments,
      typeSchemas, (kind, path) => project.loadDocument(kind, path)),
    materialDomains: materialDomainsFromAssets(assets, openDocuments),
    dataAssets: collectDataGraphAssets(assets, openDocuments),
    globalEvents: collectGlobalEventCatalog(assets, openDocuments),
    animGraphs: collectAnimGraphCatalog(assets, openDocuments),
    classLabel: classAssetLabels(assets),
  };
}

async function scriptDocumentDiagnostics(doc: OpenDocument, catalogs: ScriptGraphCatalogs, context: OpenGraphDiagnosticsContext): Promise<Diagnostic[]> {
  const { project, open, projectDocument } = context;
  const { kind, path } = doc.ref;
  const asset = project.registry?.getByPath(path);
  const { classId, parentClass } = logicGraphHostClass(kind, path, asset, classIdForGraphPath);
  const content = logicGraphOrDefault(doc, { parentClass, parentOf: catalogs.parentOf, assetType: asset?.header.type });
  if (!content) return [];
  // A Scene's or Scene Layer's script names its owner's Actors and Timeline Clips.
  const owner = kind === "scene" || kind === "scene-layer" ? doc.content as SerializedScene : undefined;
  const ownerGuid = owner && classId ? classId.slice(classId.indexOf(":") + 1) : undefined;
  const ownedTimelineClips = owner?.actors && ownerGuid ? ownedTimelineClipsOfScene(ownerGuid, { timelineClips: owner.timelineClips }) : undefined;
  return scriptGraphDiagnostics({
    graph: content,
    content,
    documentKind: kind,
    documentId: doc.id,
    assetGuid: path,
    asset,
    classId,
    parentClass,
    catalogs,
    members: scriptMemberSymbols(catalogs, classId, content, ownedTimelineClips),
    knownClassIds: scriptKnownClassIds(catalogs, catalogs.sceneDocuments.map((scene) => sceneAssetClassId(scene.guid)), classId, ownedTimelineClips),
    classNames: scriptPinTypeNames(catalogs, ownedTimelineClips),
    ownedActors: owner?.actors ? ownedActorsOfScene({ actors: owner.actors }) : undefined,
    ownedTimelineClips,
    transformScriptBody: await typeScriptStripperFor(content),
    colorPalettes: projectDocument?.settings.colorPalettes ?? [],
    assetRegistry: project.registry,
    modelDocuments: ofKinds(open, MODEL_DOCUMENT_KINDS),
  });
}

/** The Material Functions a graph calls, at any depth, from their open tabs or their files; one that cannot be read is left out. */
async function materialFunctions(roots: readonly string[], assets: readonly IndexedAsset[], { open, project }: OpenGraphDiagnosticsContext) {
  const functions: Record<string, MaterialFunctionDocument> = {};
  const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset]));
  const visited = new Set<string>();
  const pending = [...roots];
  while (pending.length > 0) {
    const guid = pending.pop()!;
    if (visited.has(guid)) continue;
    visited.add(guid);
    const asset = byGuid.get(guid);
    if (asset?.header.type !== "MaterialFunction") continue;
    const content = open.find((doc) => doc.ref.kind === "material-function" && doc.ref.path === asset.path)?.content
      ?? await project.loadDocument("material-function", asset.path).catch(() => null);
    if (!Array.isArray(asRecord(content).nodes)) continue;
    functions[guid] = normalizeMaterialFunctionDocument(content);
    pending.push(...materialDependencies(functions[guid]).functions);
  }
  return functions;
}

async function assetGraphDocumentDiagnostics(doc: OpenDocument, assets: readonly IndexedAsset[], context: OpenGraphDiagnosticsContext): Promise<Diagnostic[]> {
  const { open, project } = context;
  const { path, kind } = doc.ref;
  const header = project.registry?.getByPath(path)?.header;
  const globalParameters = collectGlobalParameterCatalog(assets, open);
  if (kind === "behaviour-tree") {
    const read = async (readKind: "behaviour-tree" | "blackboard", readPath: string) =>
      open.find((entry) => entry.ref.kind === readKind && entry.ref.path === readPath)?.content ?? project.loadDocument(readKind, readPath);
    return behaviourTreeGameDiagnostics(assets.filter((asset) => asset.header.type !== "BehaviourTree" || asset.path === path), read, behaviourTreeClasses(assets));
  }
  if (kind === "material" || kind === "material-function") {
    const material = kind === "material" ? normalizeMaterialDocument(doc.content ?? {}) : null;
    const materialFunction = kind === "material-function" ? normalizeMaterialFunctionDocument(doc.content) : null;
    const functions = await materialFunctions(materialDependencies((material ?? materialFunction)!).functions, assets, context);
    return assetGraphDiagnostics(materialDocumentDiagnostics({ material, materialFunction, instance: null },
      { functions, textureExists: registryTextureExists(project.registry), globalParameters, functionGuid: header?.guid }), doc.id, path);
  }
  if (kind === "particle-graph") {
    return assetGraphDiagnostics(validateParticleGraphDocument(normalizeParticleGraphDocument(doc.content ?? {}), {
      ...particleGraphCheckContext(assets, ofKinds(open, MATERIAL_DOCUMENT_KINDS), path), globalParameters,
    }), doc.id, path);
  }
  const graphType = findExtensionAssetType(project.extensions.getSnapshot().assetTypes, header?.type ?? "")?.graph;
  // Its extension is off or missing: nothing says what its nodes are.
  if (!graphType) return [];
  return assetGraphDiagnostics(compileExtensionGraph(
    normalizeExtensionGraphDocument(asRecord(doc.content)[EXTENSION_GRAPH_PAYLOAD_KEY], graphType),
    graphType, { guid: header?.guid ?? doc.id, name: header?.name ?? "" },
  ).diagnostics, doc.id, path);
}

/**
 * Every problem of each document's own graphs, by the functions its editor's live check calls and under the same asset
 * and graph ids, so fixing one in the editor clears the row this listed. Play checks its closed Animation Graphs here
 * too, each as the document it would open as.
 */
export async function openGraphDiagnostics(documents: readonly OpenDocument[], context: OpenGraphDiagnosticsContext): Promise<GraphCheck[]> {
  const assets = context.project.registry?.list() ?? [];
  const catalogs = documents.some((doc) => isScriptGraphDocumentKind(doc.ref.kind)) ? await scriptCatalogs(assets, context) : null;
  const clips = documents.some((doc) => isAnimGraphDocumentKind(doc.ref.kind)) ? animGraphClipCatalog(assets) : [];
  const checks: GraphCheck[] = [];
  for (const doc of documents) {
    const { kind, path } = doc.ref;
    const rows = !catalogs || !isScriptGraphDocumentKind(kind)
      ? await assetGraphDocumentDiagnostics(doc, assets, context)
      : await scriptDocumentDiagnostics(doc, isAnimGraphDocumentKind(kind)
        ? { ...catalogs, animEvents: animGraphDocumentEvents(doc.content, kind === "anim-graph-2d" ? "2d" : "3d", assets) } : catalogs, context);
    if (catalogs && isAnimGraphDocumentKind(kind)) {
      const dimension = kind === "anim-graph-2d" ? "2d" : "3d";
      rows.push(...animGraphDocumentDiagnostics(asAnimGraph(asRecord(doc.content), clips, dimension),
        { documentId: doc.id, path, dimension, catalog: clips, schemas: catalogs.typeSchemas, dataAssets: catalogs.dataAssets }));
    }
    checks.push({ documentId: doc.id, path, content: doc.content, rows });
  }
  return checks;
}
