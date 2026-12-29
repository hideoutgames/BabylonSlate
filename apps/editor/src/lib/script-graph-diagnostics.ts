import { isAnimGraphDocumentKind, isClassAssetType, type SerializedGraph } from "@haptic/core";
import type { AssetRegistry, IndexedAsset } from "@haptic/assets";
import type { Diagnostic } from "@haptic/scripting";
import { sceneAssetClassId } from "@haptic/object-model";
import {
  classMemberSymbolsFromGraphs,
  knownClassIdSet,
  uniqueMemberSymbols,
  validateSerializedGraph,
} from "../services/graph-validation";
import { classIdForGraphPath } from "../services/script-compiler";
import type { OpenDocument } from "../services/document-service";
import { animEventDiagnostics, refreshAnimEventNodes, type AnimGraphEventEntry } from "./anim-graph-events";
import { animScriptRows, withoutVariableDefaults } from "./anim-graph-variables";
import { assetLocations } from "./asset-locations";
import { classDefaultsDiagnostics, switcherEntryValueDiagnostics } from "./class-variable-value-diagnostics";
import { mergedPrefabViewsForGraph } from "./component-graph-members";
import { withEngineClassGraphs, type PaletteSceneDocument, type typeSchemasFromGraphAssets } from "./logic-graph-document";
import { collectImplementedInterfaceContexts, collectParentFunctionSignatures } from "./overridable-functions";
import {
  ownedGetDiagnostics,
  ownedTimelineClipDispatcherSymbols,
  type OwnedActorEntry,
  type OwnedTimelineClipEntry,
} from "./owned-actor-gets";
import { classPhysicsDiagnostics, modelSimpleColliderCounter, spriteGraphNamer } from "./physics-pairing-diagnostics";
import { timelineGraphDiagnostics, timelineScriptClassIds, timelineScriptSymbols, type TimelineScriptAsset } from "./timeline-script-catalog";

type ValidationOptions = Parameters<typeof validateSerializedGraph>[1];

/** The project-wide catalogs a script graph is checked against: the graph panel's (`useGraphPanelCatalogs`), or a compile's. */
export interface ScriptGraphCatalogs extends Pick<ValidationOptions,
  "inputAssets" | "saveGameDefinition" | "materialDomains" | "dataAssets" | "globalEvents"> {
  parentOf: (classId: string) => string | null;
  hierarchy: NonNullable<ValidationOptions["hierarchy"]>;
  otherClassGraphs: Readonly<Record<string, SerializedGraph>>;
  subsystemClasses: NonNullable<ValidationOptions["subsystemClasses"]>;
  scriptInterfaces: NonNullable<ValidationOptions["scriptInterfaces"]>;
  /** The Animation Graphs' Enum variables, which Get and Set Anim Graph Variable take their Value's type from. */
  animGraphs: NonNullable<ValidationOptions["animGraphs"]>;
  sceneDocuments: readonly PaletteSceneDocument[];
  sceneLayerNames: Readonly<Record<string, string>>;
  timelineAssets: TimelineScriptAsset[];
  typeSchemas: ReturnType<typeof typeSchemasFromGraphAssets>;
  /** A project Class's name in messages (`classAssetLabels`), built once by a check of several scripts; one of a single script reads it from the registry. */
  classLabel?: (classId: string) => string | undefined;
  /** An Animation Object's own: the Animation Events its graph can fire. */
  animEvents?: readonly AnimGraphEventEntry[];
}

/** Each Class of `assets` by its asset's name, as messages name it. Gathered at the first one asked for. */
export function classAssetLabels(assets: readonly IndexedAsset[]): (classId: string) => string | undefined {
  let names: Map<string, string> | undefined;
  return (classId) => {
    names ??= new Map(assets.flatMap((asset) => isClassAssetType(asset.header.type) ? [[classIdForGraphPath(asset.path), asset.header.name] as const] : []));
    return names.get(classId);
  };
}

/** The members a script's nodes can name: every Class's, its owner's Timeline Clips' and the Timeline Assets'. */
export function scriptMemberSymbols(
  { otherClassGraphs, parentOf, timelineAssets }: Pick<ScriptGraphCatalogs, "otherClassGraphs" | "parentOf" | "timelineAssets">,
  classId: string | undefined,
  content: SerializedGraph | null | undefined,
  ownedTimelineClips: OwnedTimelineClipEntry[] | undefined,
) {
  const graphs = { ...otherClassGraphs };
  if (classId && content) graphs[classId] = content;
  return uniqueMemberSymbols([
    ...classMemberSymbolsFromGraphs(graphs, { parentOf }),
    ...ownedTimelineClipDispatcherSymbols(ownedTimelineClips ?? []),
    // Timeline Assets' re-fired events, and the dispatchers of the clips they hold.
    ...timelineScriptSymbols(timelineAssets),
  ]);
}

/** Every class id a script's nodes can name. */
export function scriptKnownClassIds(
  { otherClassGraphs, parentOf, timelineAssets }: Pick<ScriptGraphCatalogs, "otherClassGraphs" | "parentOf" | "timelineAssets">,
  sceneClassIds: readonly string[],
  classId: string | undefined,
  ownedTimelineClips: readonly OwnedTimelineClipEntry[] | undefined,
) {
  return knownClassIdSet(parentOf, [
    ...Object.keys(otherClassGraphs),
    ...sceneClassIds,
    // A Scene Layer script's own `SceneLayer:<guid>` class.
    ...(classId ? [classId] : []),
    // ... and its Timeline Clips' `TimelineClip:<guid>:<clip>` classes.
    ...(ownedTimelineClips ?? []).map((clip) => clip.classId),
    // Each Timeline Asset's `Timeline:<guid>` and its clips' classes.
    ...timelineScriptClassIds(timelineAssets),
  ]);
}

/** Names for the types a pin can have, by guid or class id. */
export function scriptPinTypeNames(
  { typeSchemas, sceneDocuments, timelineAssets, sceneLayerNames }:
    Pick<ScriptGraphCatalogs, "typeSchemas" | "sceneDocuments" | "timelineAssets" | "sceneLayerNames">,
  ownedTimelineClips: readonly OwnedTimelineClipEntry[] | undefined,
): Record<string, string> {
  const names: Record<string, string> = {};
  for (const [guid, schema] of Object.entries(typeSchemas.structs)) names[guid] = schema.name;
  for (const [guid, schema] of Object.entries(typeSchemas.enums)) names[guid] = schema.name;
  // The Class of a Scene, Scene Layer, Timeline Asset or Timeline Clip reads as its name on a pin and in its menu.
  for (const scene of sceneDocuments) names[sceneAssetClassId(scene.guid)] = scene.name;
  for (const asset of timelineAssets) {
    names[asset.classId] = asset.name;
    for (const clip of [...asset.clips, ...asset.clipAssets]) names[clip.classId] = clip.name;
  }
  for (const clip of ownedTimelineClips ?? []) names[clip.classId] = clip.name;
  Object.assign(names, sceneLayerNames);
  return names;
}

export interface ScriptGraphCheck {
  /** The graph to validate: `content`, or the default graph of a script never edited. */
  graph: SerializedGraph;
  content: SerializedGraph | null | undefined;
  documentKind: string;
  documentId: string;
  /** The asset's path, or the document id of one without a file. */
  assetGuid: string;
  asset: IndexedAsset | undefined;
  classId: string | undefined;
  parentClass: string | null;
  catalogs: ScriptGraphCatalogs;
  members: ReturnType<typeof scriptMemberSymbols>;
  knownClassIds: ReturnType<typeof scriptKnownClassIds>;
  classNames: Record<string, string>;
  /** A Scene's or Scene Layer's Actors and Timeline Clips, which its script's Get nodes name. */
  ownedActors: OwnedActorEntry[] | undefined;
  ownedTimelineClips: OwnedTimelineClipEntry[] | undefined;
  transformScriptBody: ValidationOptions["transformScriptBody"];
  colorPalettes: ValidationOptions["colorPalettes"];
  assetRegistry: Pick<AssetRegistry, "list" | "listRoots" | "folderTree" | "generation" | "getByGuid"> | null | undefined;
  /** The open Models, whose unsaved collision the check of components that need each other reads. Without them that check does not run. */
  modelDocuments: readonly OpenDocument[] | undefined;
}

/** What `scriptGraphDiagnostics` finds, by the check that found it. */
export interface ScriptGraphRows {
  graph: Diagnostic[];
  /** Get nodes of a Scene's or Scene Layer's own Actors and Timeline Clips. */
  owned: Diagnostic[];
  timelines: Diagnostic[];
  /** Class Defaults and a Class's own Actor Switcher entries. */
  values: Diagnostic[];
  /** Components that need each other; none without `modelDocuments`. */
  pairing: Diagnostic[];
}

/**
 * Every problem of one script document's graphs: a Class's or Function Library's, a Scene's or Scene Layer's script, or
 * an Animation Graph's Animation Object. The graph panel's live check, a compile's check of the open documents and Play's
 * check of the scripts it runs all use it, so a row has the same identity whichever found it, and a fix clears the row a
 * compile showed.
 */
export function scriptGraphDiagnostics(check: ScriptGraphCheck): Diagnostic[] {
  const { graph, owned, timelines, values, pairing } = scriptGraphRows(check);
  return [...graph, ...owned, ...timelines, ...values, ...pairing];
}

/** `scriptGraphDiagnostics` by check, for Play, which lists each check's rows of all its scripts together. */
export function scriptGraphRows(check: ScriptGraphCheck): ScriptGraphRows {
  const { content, classId, parentClass, assetGuid, documentId, documentKind, assetRegistry, catalogs } = check;
  // An Animation Object's variables are the graph's, which `animGraphDocumentDiagnostics` checks once.
  const animationObject = isAnimGraphDocumentKind(documentKind);
  const graph = animationObject ? refreshAnimEventNodes(withoutVariableDefaults(check.graph), catalogs.animEvents) : check.graph;
  const { parentOf, otherClassGraphs, scriptInterfaces, typeSchemas, timelineAssets } = catalogs;
  const anchor = { assetGuid, graphId: documentId };
  const classValues = (): Diagnostic[] => {
    const switcher = content?.actorDefaults?.properties;
    if (documentKind !== "graph" || !classId || !content || (!content.classDefaults && !switcher)) return [];
    const values = { graphs: otherClassGraphs, parentOf, schemas: typeSchemas, classLabel: catalogs.classLabel ?? classAssetLabels(assetRegistry?.list() ?? []) };
    const name = check.asset?.header.name ?? classId;
    return [
      ...classDefaultsDiagnostics(content, name, parentClass ?? parentOf(classId), values, anchor),
      ...switcherEntryValueDiagnostics(switcher, name, values, anchor),
    ];
  };
  const scriptRows = validateSerializedGraph(graph, {
    ...anchor,
    hierarchy: catalogs.hierarchy,
    classId,
    members: check.members,
    animationGraph: animationObject,
    knownClassIds: check.knownClassIds,
    implementedInterfaces: collectImplementedInterfaceContexts({
      graph: content ?? undefined,
      classId,
      parentOf,
      parentGraphs: otherClassGraphs,
      scriptInterfaces,
    }),
    parentFunctionSignatures: collectParentFunctionSignatures({ classId, parentOf, parentGraphs: withEngineClassGraphs(otherClassGraphs) }),
    scriptInterfaces,
    enums: typeSchemas.enums,
    inputAssets: catalogs.inputAssets,
    dataAssets: catalogs.dataAssets,
    structs: typeSchemas.structs,
    dataDefinitions: typeSchemas.dataDefinitions,
    materialDomains: catalogs.materialDomains,
    parentOf,
    otherClassGraphs,
    subsystemClasses: catalogs.subsystemClasses,
    globalEvents: catalogs.globalEvents,
    animGraphs: catalogs.animGraphs,
    saveGameDefinition: catalogs.saveGameDefinition,
    transformScriptBody: check.transformScriptBody,
    colorPalettes: check.colorPalettes,
    assetLocations: assetRegistry ? assetLocations(assetRegistry) : undefined,
    classNames: check.classNames,
  });
  return {
    graph: [
      ...(animationObject ? animScriptRows(scriptRows) : scriptRows),
      ...(animationObject ? animEventDiagnostics(graph, catalogs.animEvents, anchor) : []),
    ],
    owned: check.ownedActors
      ? ownedGetDiagnostics(graph, check.ownedActors, anchor, documentKind === "scene" ? "Scene" : "Scene Layer", check.ownedTimelineClips)
      : [],
    timelines: timelineGraphDiagnostics(graph, timelineAssets, anchor),
    // A Class's Class Defaults and its own Actor Switcher entries: a value whose variable is gone or no longer takes it,
    // or that names a deleted Enum member.
    values: classValues(),
    pairing: check.modelDocuments ? classPhysicsDiagnostics(
      content?.components,
      mergedPrefabViewsForGraph({ graph: content, classId, parentClass, parentOf, parentGraphs: otherClassGraphs }),
      {
        ...anchor,
        modelSimpleColliderCount: modelSimpleColliderCounter(assetRegistry, check.modelDocuments),
        spriteGraphName: spriteGraphNamer(assetRegistry),
      },
    ) : [],
  };
}
