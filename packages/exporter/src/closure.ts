import {
  actorPropertyReferences,
  assetFolderOfPath,
  assetQueryMatches,
  classIdForAssetPath,
  isClassAssetType,
  classIdsFromVariableMembers,
  assetVariableGuidsFromGraph,
  areaEmissionTextureGuids,
  CODE_ASSET_TYPE,
  documentMayUseDefaultFont,
  err,
  isEditorOnlyAsset,
  isInputAssetType,
  isFolderWithin,
  ENGINE_DATA_TREE_ENTRY_STRUCT_ID,
  normalizeDataTreeEntryRef,
  normalizeAlwaysPackageFolders,
  normalizeAssetFolderPath,
  materialParameterTextureGuidsFromGraph,
  renderTargetAssetGuidsFromGraph,
  ok,
  sceneLut,
  withoutSceneLut,
  text2dImageGuidsFromScene,
  type AssetPackageQuery,
  type Result,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import {
  CUSTOM_EASING_CURVE_CLASS_ID,
  RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  assetClassLineage,
  subsystemBaseClassIdOf,
  type SubsystemClassHierarchy,
} from "@haptic/object-model";
import { collectAssetDependencyMetadata, dataAssetDependencies, dataGraphAssetDependencies } from "@haptic/assets";
import { MISSING_STARTUP_SCENE_MESSAGE } from "./constants";
import { editorPreviewModelGuid } from "./export-asset-forms";
import type {
  ExportClosureInput,
  ExportIndexedAsset,
  ExportReachability,
  ExportRootInput,
  HeaderReachabilityInput,
} from "./types";

function pluginGuidFromRoot(rootId: string): string | null {
  return rootId.startsWith("plugin:") ? rootId.slice("plugin:".length) : null;
}

/** Serialized reference fields. Ordinary authored strings must never be scanned. */
function isReferenceField(key: string): boolean {
  return (
    /Guids?$/.test(key) ||
    key === "Asset" ||
    key === "classId" ||
    key === "itemClassId" ||
    key === "layerActorClassId" ||
    key === "sceneLayerActors" ||
    key === "default:classId" ||
    key === "parentClass" ||
    key === "scene" ||
    key === "sceneGuid" ||
    key.endsWith(":asset")
  );
}

function collectTypedRefs(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectTypedRefs(entry, into);
    return;
  }
  if (!value || typeof value !== "object") return;
  const row = value as Record<string, unknown>;
  for (const [key, entry] of Object.entries(row)) {
    if (Array.isArray(row.dataSchema) && (key === "default:values" || key === "dataSchema")) continue;
    if (isReferenceField(key)) {
      if (typeof entry === "string" && entry.trim()) into.add(entry.trim());
      if (Array.isArray(entry)) {
        for (const item of entry) {
          if (typeof item === "string" && item.trim()) into.add(item.trim());
        }
      }
    }
    if (key === "faces" && entry && typeof entry === "object") {
      for (const face of Object.values(entry as Record<string, unknown>)) {
        if (typeof face === "string" && face.trim()) into.add(face.trim());
      }
    }
    if (entry && typeof entry === "object") collectTypedRefs(entry, into);
  }
}

function isIncluded(
  asset: Pick<ExportIndexedAsset, "type" | "rootId" | "parentClass">,
  input: Pick<ExportRootInput, "pluginEnabledGuids" | "parentOf">,
): boolean {
  const pluginGuid = pluginGuidFromRoot(asset.rootId);
  if (pluginGuid && !input.pluginEnabledGuids.has(pluginGuid)) return false;
  return !isEditorOnlyAsset(
    { type: asset.type, parentClass: asset.parentClass ?? null },
    input.parentOf,
  );
}

/**
 * Whether a game ships and maps this Input Action or Input Axis: every included one does, referenced or not, because
 * its bindings apply from startup whichever Scene uses them. Editor Play maps the same set for its whole session.
 */
export function isPackagedInputAsset(
  asset: Pick<ExportIndexedAsset, "type" | "rootId" | "parentClass">,
  input: Pick<ExportRootInput, "pluginEnabledGuids" | "parentOf">,
): boolean {
  return isInputAssetType(asset.type) && isIncluded(asset, input);
}

/** Class ancestry through the project's class headers, class id first. */
function classHierarchy(
  parentOf: ExportRootInput["parentOf"],
): SubsystemClassHierarchy {
  return {
    ancestry(classId) {
      const chain: string[] = [];
      const seen = new Set<string>();
      let current: string | undefined = classId;
      while (current && !seen.has(current)) {
        seen.add(current);
        chain.push(current);
        current = parentOf(current)?.trim();
      }
      return chain;
    },
  };
}

/**
 * GameSubsystem / SceneSubsystem classes run without being referenced, so every
 * Class whose parent chain reaches either base ships. The walk starts at the
 * header parent: the engine bases are never assets, so they are never roots.
 */
function isSubsystemClassAsset(
  asset: Pick<ExportIndexedAsset, "type" | "parentClass">,
  hierarchy: SubsystemClassHierarchy,
): boolean {
  const parentClass = isClassAssetType(asset.type) ? asset.parentClass?.trim() : "";
  return (
    !!parentClass && subsystemBaseClassIdOf(hierarchy, parentClass) !== null
  );
}

/**
 * Compile class id of a Class asset: its storage file stem, as the editor
 * compiles and lists it. A header without a storage path has none.
 */
function classIdOf(asset: Pick<ExportIndexedAsset, "type" | "path">): string | undefined {
  return isClassAssetType(asset.type) && asset.path ? classIdForAssetPath(asset.path) : undefined;
}

type ClosureIndex = {
  sortedAssets: ExportIndexedAsset[];
  byGuid: Map<string, ExportIndexedAsset>;
  /** Class assets by compile class id, in guid order. */
  byClassId: Map<string, ExportIndexedAsset[]>;
  /** Included assets each Asset Registry package query matches, by guid, computed once per query. */
  queryMatches: (query: AssetPackageQuery) => readonly string[];
};

/**
 * Which assets a package query matches, as `RuntimeAssetCatalog` answers it: Class and Code
 * assets by their compile class id (`classIdForAssetPath`), Include Subclasses through the
 * project's class headers and the engine bases. Headers without a storage path are not assets.
 */
function packageQueryMatcher(sortedAssets: readonly ExportIndexedAsset[]): (query: AssetPackageQuery) => readonly string[] {
  const candidates = sortedAssets.flatMap((asset) => asset.path ? [{
    guid: asset.guid,
    path: asset.path,
    type: asset.type,
    name: asset.name,
    ...(isClassAssetType(asset.type) ? { classId: classIdForAssetPath(asset.path) } : {}),
  }] : []);
  const parents = new Map<string, string | undefined>();
  for (const asset of sortedAssets) {
    if (asset.path && isClassAssetType(asset.type)) parents.set(classIdForAssetPath(asset.path), asset.parentClass?.trim() || undefined);
  }
  const lineages = new Map<string, readonly string[]>();
  const lineage = (classId: string) => {
    let chain = lineages.get(classId);
    if (!chain) lineages.set(classId, chain = assetClassLineage(classId, parents));
    return chain;
  };
  const cache = new Map<string, readonly string[]>();
  return (query) => {
    const key = JSON.stringify(query);
    let matches = cache.get(key);
    if (!matches) {
      matches = candidates.filter((candidate) => assetQueryMatches(candidate, query, lineage)).map((candidate) => candidate.guid);
      cache.set(key, matches);
    }
    return matches;
  };
}

function indexAssets(assets: readonly ExportIndexedAsset[]): ClosureIndex {
  const sortedAssets = [...assets].sort((a, b) => a.guid.localeCompare(b.guid));
  const byGuid = new Map(sortedAssets.map((asset) => [asset.guid, asset]));
  const byClassId = new Map<string, ExportIndexedAsset[]>();
  for (const asset of sortedAssets) {
    const classId = classIdOf(asset);
    if (!classId) continue;
    const list = byClassId.get(classId) ?? [];
    list.push(asset);
    byClassId.set(classId, list);
  }
  return { sortedAssets, byGuid, byClassId, queryMatches: packageQueryMatcher(sortedAssets) };
}

/**
 * Bases whose Classes are named only by a string the dependency scan cannot follow: a tag a Decorator returns, an
 * `[fx=ClassName]` tag typed into text, or a `class:<ClassId>` entry for an Appear Mode or a custom easing curve.
 * Every Class deriving from one ships and loads when the game starts, as Editor Play loads it with every Scene.
 */
const NAMED_BY_STRING_CLASS_BASES: readonly string[] = [
  RICH_TEXT_2D_DECORATOR_CLASS_ID, RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID, RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  CUSTOM_EASING_CURVE_CLASS_ID,
];

/** What a game loads when it starts, whichever Scene it is in, by why it does. */
export type StartupAssets = {
  /** Every Input Action and Input Axis (`isPackagedInputAsset`). */
  inputAssets: string[];
  /** Every Class deriving from a Game Subsystem or Scene Subsystem, its own bases included. */
  subsystemClasses: string[];
  /** Every Class of the `NAMED_BY_STRING_CLASS_BASES`. */
  namedClasses: string[];
  /** The Class asset the project's Game Instance names, or null. */
  gameInstance: string | null;
  /** The Audio Mixer and the assets the render settings name, as the settings hold them: one may be missing. */
  settingAssets: string[];
};

/**
 * The one list of what a game loads at its start, for packages and Editor Play, from headers alone. Rich Text names its
 * custom Appear Modes and Letter Effects by Class id, in a list entry or a text tag, and its Decorators by the tag their
 * Get Tag returns when scripts load; a custom easing curve is named by Class id (`class:<ClassId>`) wherever a curve is
 * stored, and is baked when scripts load. So those Classes load at startup.
 */
export function startupAssets(input: Pick<ExportRootInput, "parentOf" | "pluginEnabledGuids" | "gameInstanceClass" | "audioMixerGuid" | "renderAssetGuids"> & {
  assets: ReadonlyArray<Pick<ExportIndexedAsset, "guid" | "type" | "path" | "parentClass" | "rootId">>;
}): StartupAssets {
  const hierarchy = classHierarchy(input.parentOf);
  const guids = (assets: ReadonlyArray<{ guid: string }>) => assets.map((asset) => asset.guid);
  const gameInstanceClass = input.gameInstanceClass?.trim();
  return {
    inputAssets: guids(input.assets.filter((asset) => isPackagedInputAsset(asset, input))),
    subsystemClasses: guids(input.assets.filter((asset) => isSubsystemClassAsset(asset, hierarchy))),
    namedClasses: guids(input.assets.filter((asset) => {
      if (!isClassAssetType(asset.type) || !asset.parentClass) return false;
      const ancestry = hierarchy.ancestry(asset.parentClass);
      return NAMED_BY_STRING_CLASS_BASES.some((base) => ancestry.includes(base));
    })),
    gameInstance: gameInstanceClass
      ? input.assets.find((asset) => classIdOf(asset) === gameInstanceClass && isIncluded(asset, input))?.guid ?? null : null,
    settingAssets: [input.audioMixerGuid, ...(input.renderAssetGuids ?? [])].flatMap((ref) => ref?.trim() || []),
  };
}

/** What a game ships without any Scene referencing it. */
type ExportRoots = {
  /** Guids or class ids that ship with the startup Scene. */
  startupRefs: string[];
  /** The guids among the roots that load when the game starts, whichever Scene it is in (`startupGuids`). */
  startupGuids: string[];
  /** Assets under an Always Package Folder, each shipping on its own. */
  alwaysPackageGuids: string[];
};

/**
 * The roots shared by every export and Editor Play: Input assets, subsystem
 * Classes, debug commands, the project systems named in settings and
 * everything in an Always Package Folder. The traversal still drops
 * editor-only assets and disabled plugin content.
 */
function rootsFromIndex(input: ExportRootInput, { sortedAssets, byGuid }: ClosureIndex): ExportRoots {
  const hierarchy = classHierarchy(input.parentOf);
  const startup = startupAssets({ ...input, assets: sortedAssets });
  const startupGuids = [...startup.inputAssets, ...startup.subsystemClasses, ...startup.namedClasses,
    ...(startup.gameInstance ? [startup.gameInstance] : []), ...startup.settingAssets.filter((guid) => byGuid.has(guid))];
  // The Save Game definition ships with the startup Scene; `game.json` carries the save schema itself. What a setting
  // names and the project lacks stays a reference, which the walk reports.
  const startupRefs = [...startupGuids, ...[input.gameInstanceClass, input.audioMixerGuid, input.saveGameDefinitionGuid, ...(input.renderAssetGuids ?? [])].flatMap((ref) => ref?.trim() || [])];
  // Commands are discoverable from catalog metadata, but their resources
  // remain deferred until the command runs.
  for (const asset of sortedAssets) if (asset.consoleCommand || (isClassAssetType(asset.type) && asset.parentClass && hierarchy.ancestry(asset.parentClass).includes("DebugCommand"))) startupRefs.push(asset.guid);
  const folders = normalizeAlwaysPackageFolders(input.alwaysPackageFolders);
  const alwaysPackageGuids = folders.length === 0 ? [] : sortedAssets
    .filter((asset) => {
      if (!asset.path) return false;
      const folder = normalizeAssetFolderPath(assetFolderOfPath(asset.path));
      return folders.some((root) => isFolderWithin(folder, root));
    })
    .map((asset) => asset.guid);
  return { startupRefs, startupGuids, alwaysPackageGuids };
}

/**
 * Adds the references beyond the header `dependencies` that a closure follows
 * from `asset`.
 */
type RefExpander = (asset: ExportIndexedAsset, refs: Set<string>) => void;

/**
 * The included asset a reference names: an asset guid, or else the compile
 * class id of a Class. Display names never resolve.
 */
function resolveReference(input: ExportRootInput, { byGuid, byClassId }: ClosureIndex, ref: string): ExportIndexedAsset | undefined {
  const direct = byGuid.get(ref);
  if (direct) return isIncluded(direct, input) ? direct : undefined;
  return byClassId.get(ref)?.find((candidate) => isIncluded(candidate, input));
}

/**
 * Walks references from the roots. `scenes` are the Scene passes to start;
 * the first carries the roots, and Scenes reached from any pass start their
 * own. Returns the union of everything reached and each pass's share.
 */
function walkClosure(
  input: ExportRootInput,
  index: ClosureIndex,
  scenes: readonly string[],
  expand: RefExpander,
  /** References that ship with the first Scene without loading at startup. */
  extraRootRefs: readonly string[] = [],
): Result<ExportReachability, string> {
  const roots = rootsFromIndex(input, index);
  const bySceneGuid = new Map<string, Set<string>>();
  const pendingScenes = [...scenes].reverse();
  const traversedScenes = new Set<string>();
  const unresolvedRefs = new Map<string, string | null>();

  while (pendingScenes.length) {
    const sceneRoot = pendingScenes.pop()!;
    if (traversedScenes.has(sceneRoot)) continue;
    traversedScenes.add(sceneRoot);
    const reached = new Set<string>();
    bySceneGuid.set(sceneRoot, reached);
    const rootAsset = index.byGuid.get(sceneRoot);
    const pending = rootAsset && isIncluded(rootAsset, input) ? [sceneRoot] : [];
    const seen = new Set<string>([sceneRoot]);

    const enqueue = (ref: string, owner: string | null = null): void => {
      const asset = resolveReference(input, index, ref);
      if (!asset) {
        if (!unresolvedRefs.has(ref)) unresolvedRefs.set(ref, owner);
        return;
      }
      if (asset.type === "Scene" && asset.guid !== sceneRoot) {
        if (!traversedScenes.has(asset.guid)) pendingScenes.push(asset.guid);
        return;
      }
      if (!seen.has(asset.guid)) {
        seen.add(asset.guid);
        pending.push(asset.guid);
      }
    };

    if (sceneRoot === scenes[0]) {
      for (const ref of roots.startupRefs) enqueue(ref);
      for (const ref of extraRootRefs) enqueue(ref);
      for (const guid of roots.alwaysPackageGuids) enqueue(guid);
    }

    // Every queued guid is an included asset; the order is deterministic
    // because roots come from guid-sorted headers and references are sorted.
    while (pending.length) {
      const asset = index.byGuid.get(pending.pop()!)!;
      const refs = new Set<string>(asset.dependencies);
      const parentClass = isClassAssetType(asset.type) ? asset.parentClass?.trim() : "";
      if (parentClass) refs.add(parentClass);
      expand(asset, refs);
      // An Asset Registry query with literal arguments ships what it matches, and what that reaches in turn.
      for (const query of asset.packageQueries ?? []) for (const guid of index.queryMatches(query)) refs.add(guid);
      reached.add(asset.guid);
      for (const next of [...refs].sort()) enqueue(next, asset.guid);
    }
  }

  const guids = [
    ...new Set([...bySceneGuid.values()].flatMap((set) => [...set])),
  ].sort();
  const reached = new Set(guids);
  const startupGuids = new Set(roots.startupGuids.filter((guid) => reached.has(guid)));
  return ok({ guids, bySceneGuid, startupGuids, unresolvedRefs });
}

export function collectExportReachability(
  input: ExportClosureInput,
): Result<ExportReachability, string> {
  const startup = input.startupSceneGuid?.trim() ?? "";
  const index = indexAssets(input.assets);
  const { sortedAssets, byGuid, byClassId } = index;
  const definitionFields = (guid: string): readonly unknown[] | undefined => {
    const type = byGuid.get(guid)?.type;
    if (type !== "DataDefinition" && type !== "Structure") return undefined;
    const payload = input.payloadByGuid?.(guid);
    return payload && typeof payload === "object" && "fields" in payload && Array.isArray(payload.fields) ? payload.fields : undefined;
  };
  const startupAsset = startup ? byGuid.get(startup) : undefined;
  if (!startup || !startupAsset || startupAsset.type !== "Scene") {
    return err(MISSING_STARTUP_SCENE_MESSAGE);
  }

  const dataClassReferences = sortedAssets.flatMap((entry) => {
    const classId = classIdOf(entry);
    return classId ? [{ guid: entry.guid, classId }] : [];
  });

  /**
   * The Default Font is not a root: it ships when a reached document may draw text with it (a 2D Text without a Font,
   * or a Class graph that may add one at runtime) or a Code asset, whose components the walk cannot see, is reached.
   */
  const defaultFontGuid = input.defaultFontGuid?.trim() || null;
  const mayUseDefaultFont = (asset: ExportIndexedAsset, document: unknown) =>
    asset.type === CODE_ASSET_TYPE || documentMayUseDefaultFont(document);

  /** Scans the document and payload of an asset for the references its header omits. */
  const expand: RefExpander = (asset, refs) => {
    // A LUT the Scene names and does not show is no part of the game, unless the Scene uses that Texture elsewhere.
    const stored = asset.type === "Scene" ? input.sceneByGuid(asset.guid) : null, lut = stored ? sceneLut(stored, input.colorGrading) : null;
    const shownOnly = <T>(document: T): T => lut?.shown === false ? withoutSceneLut(document) : document;
    const sceneDocument = shownOnly(stored);
    if (lut?.shown) refs.add(lut.guid);
    else if (lut && !collectAssetDependencyMetadata("Scene", sceneDocument as unknown as Record<string, unknown>).dependencies.includes(lut.guid)) refs.delete(lut.guid);
    const collectOverrides = (value: unknown) => {
      const references = actorPropertyReferences(value, classId => {
        const entry = byGuid.get(classId) ?? byClassId.get(classId)?.[0];
        if (!entry) return null;
        return { parentClassId: entry.parentClass, members: input.graphByGuid(entry.guid)?.members };
      });
      for (const reference of [...references.assetGuids, ...references.classIds]) refs.add(reference);
    };
    if (asset.type === "Scene") {
      const scene = sceneDocument;
      if (scene) {
        if (defaultFontGuid && mayUseDefaultFont(asset, scene)) refs.add(defaultFontGuid);
        collectTypedRefs(scene, refs);
        collectOverrides(scene);
        for (const guid of text2dImageGuidsFromScene(scene)) refs.add(guid);
      }
    } else if (asset.type === "Class") {
      const graph: SerializedGraph | null = input.graphByGuid(asset.guid);
      if (graph) {
        if (defaultFontGuid && mayUseDefaultFont(asset, graph)) refs.add(defaultFontGuid);
        collectTypedRefs(graph, refs);
        collectOverrides({ classId: classIdOf(asset) ?? asset.guid, properties: graph.actorDefaults?.properties, variables: graph.classDefaults, graph });
        for (const classId of classIdsFromVariableMembers(graph.members ?? [])) refs.add(classId);
        for (const guid of assetVariableGuidsFromGraph(graph)) refs.add(guid);
        for (const guid of materialParameterTextureGuidsFromGraph(graph)) refs.add(guid);
        for (const guid of renderTargetAssetGuidsFromGraph(graph)) refs.add(guid);
        for (const guid of areaEmissionTextureGuids(graph)) refs.add(guid);
        for (const guid of dataGraphAssetDependencies(graph, dataClassReferences, definitionFields)) refs.add(guid);
      }
    }
    const payload = shownOnly(input.payloadByGuid?.(asset.guid));
    if (defaultFontGuid && mayUseDefaultFont(asset, payload)) refs.add(defaultFontGuid);
    if (payload) {
      if (asset.type === "SaveGame" && typeof payload === "object" && "dataDefinitionId" in payload && typeof payload.dataDefinitionId === "string") {
        refs.add(payload.dataDefinitionId);
      }
      if (asset.type === "SaveGame" && typeof payload === "object" && "fields" in payload && Array.isArray(payload.fields)) {
        for (const field of payload.fields as Array<{ type?: string; structId?: string; defaultValue?: unknown }>) {
          const entries = field.type === "struct" && field.structId === ENGINE_DATA_TREE_ENTRY_STRUCT_ID;
          if (field.type !== "asset" && !entries) continue;
          const values = Array.isArray(field.defaultValue) ? field.defaultValue : [field.defaultValue];
          for (const stored of values) {
            const value = entries ? normalizeDataTreeEntryRef(stored).Tree : stored;
            if (typeof value === "string" && value) refs.add(value);
          }
        }
      }
      if (["DataDefinition", "DataTree", "Structure", "Enum"].includes(asset.type)) {
        for (const guid of dataAssetDependencies(asset.type, payload, dataClassReferences, definitionFields)) refs.add(guid);
      } else {
        collectTypedRefs(payload, refs);
        collectOverrides(payload);
        if (typeof payload === "object" && "actors" in payload) {
          for (const guid of text2dImageGuidsFromScene(payload as SerializedScene)) refs.add(guid);
        }
      }
      const previewModel = editorPreviewModelGuid(asset.type, payload);
      if (previewModel) refs.delete(previewModel);
    }
  };
  return walkClosure(input, index, [startup], expand);
}

/**
 * The packaged set from headers alone: everything the export closure reaches
 * through header `dependencies` from the same roots, without opening any
 * document. Editor Play lists it as the game's asset catalog, adding the
 * Scene it starts from through `extraSceneGuids`.
 */
export function collectHeaderReachability(
  input: HeaderReachabilityInput,
): Result<ExportReachability, string> {
  const index = indexAssets(input.assets);
  const scenes = [input.startupSceneGuid, ...(input.extraSceneGuids ?? [])]
    .map((guid) => guid?.trim() ?? "")
    .filter((guid, position, list) => guid !== "" && list.indexOf(guid) === position && index.byGuid.get(guid)?.type === "Scene");
  if (scenes.length === 0) return err(MISSING_STARTUP_SCENE_MESSAGE);
  // Without documents the walk cannot tell whether text uses the Default Font, so the listed set keeps it.
  const defaultFont = input.defaultFontGuid?.trim();
  return walkClosure(input, index, scenes, () => undefined, defaultFont ? [defaultFont] : []);
}
