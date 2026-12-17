import {
  contentEntryNameError,
  EXTENSION_ASSET_FORMAT_VERSION,
  newAssetGuid,
  nextCopyName,
  type AssetRegistry,
  type IndexedAsset,
} from "@haptic/assets";
import { isClassAssetType } from "@haptic/core";
import type { DataDefinitionAsset, DataTreeAsset, SerializedGraph, ViewportMode } from "@haptic/core";
import { validateDataDefinition, validateDataTree, type TypeSchemas } from "@haptic/scripting";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import { MAX_CLASS_INHERITANCE_DEPTH } from "@haptic/object-model";
import type { MaterialDomain } from "@haptic/shader-graph";
import {
  ASSETS_ROOT,
  assetHeaderDependencyMetadata,
  CREATABLE_ASSET_TYPES,
  buildNewAssetResult,
  buildParentClassTreeRows,
  parentClassPickerScope,
  classIdFromClassAsset,
  classParentLookup,
  defaultParentClassForType,
  joinAssetFolderPath,
  newAssetFileName,
  newAssetFileSuffix,
  type CreatableAssetType,
} from "./content-browser-helpers";
import { isEngineClassId } from "./class-asset-lookup";
import { newExtensionAssetPayload, type ExtensionAssetTypeDescriptor } from "./extension-asset-types";
import { collectClassGraphsForPalette, collectGraphTypeAssets, typeSchemasFromGraphAssets } from "./logic-graph-document";
import { PROJECT_CONTENT_ROOT_ID } from "./plugin-ui";
import { classIdForGraphPath } from "../services/script-compiler";

/**
 * The single New Asset write path (Content Browser and picker Create New
 * rows). With `pending`, the asset is held in memory, unsaved, until Save All
 * writes it (`AssetRegistry.createAsset`).
 */
export async function createProjectAsset(options: {
  registry: Pick<AssetRegistry, "createAsset"> & Partial<Pick<AssetRegistry, "list">>;
  /** Hold the new asset unsaved until Save All instead of writing its file now. */
  pending?: boolean;
  rootId: string;
  /** Folder inside the root (`Levels`), empty for the root itself. */
  folderRelative: string;
  type: CreatableAssetType;
  name: string;
  parentClass?: string | null;
  materialDomain?: MaterialDomain;
  /** A new Surface Material starts as the starter Water Material (built-in water's look, wired from the water nodes). */
  waterMaterial?: boolean;
  /** A new Float, Vector or Color Curve starts as this curve. */
  curve?: unknown;
  /** Use the live Definition catalog so unsaved field edits supply defaults. */
  defaultDefinitionGuid?: string | null;
  typeSchemas?: TypeSchemas;
  dataDefinition?: DataDefinitionAsset;
  dataTree?: DataTreeAsset;
  /** A new Save Game takes its fields from this Data Definition (Create Linked Save Game). */
  saveGameDataDefinitionGuid?: string;
  classParentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
  /** The mode of the open Scene; a new Prefab or world Actor Class starts empty in 2D. */
  viewportMode?: ViewportMode;
  /** A new 2D or 3D Timeline Clip's required Timeline Asset guid. */
  timelineAsset?: string;
  /** A new 3D Animation Graph's Skeleton. */
  skeletonGuid?: string | null;
  /** A new Class's starting components (Create Actor). */
  classComponents?: import("@haptic/core").SerializedComponent[];
  /** A new Scene's camera framing (`projectSceneCameraFraming`). */
  sceneCameraFraming?: import("@haptic/core").SceneCameraFraming | null;
  /** A new Sprite's Pixels Per Unit: the project's. */
  pixelsPerUnit?: number;
}): Promise<IndexedAsset> {
  const { type } = options;
  const name = newAssetName(options.name);
  const defaultDefinitionGuid = options.dataTree ? options.dataTree.defaultDefinitionGuid : options.defaultDefinitionGuid ?? null;
  const definition = defaultDefinitionGuid ? options.typeSchemas?.dataDefinitions?.[defaultDefinitionGuid] : undefined;
  if (type === "DataTree" && defaultDefinitionGuid && !definition) {
    throw new Error("The selected Data Definition is unavailable. Choose an existing Data Definition.");
  }
  const linkedDefinition = type === "SaveGame" ? options.saveGameDataDefinitionGuid : undefined;
  if (linkedDefinition && options.typeSchemas && !options.typeSchemas.dataDefinitions?.[linkedDefinition]) {
    throw new Error("The selected Data Definition is unavailable. Choose an existing Data Definition.");
  }
  const dataDefinition = options.dataDefinition;
  if (dataDefinition) {
    const issue = validateDataDefinition(dataDefinition, options.typeSchemas).find(issue => issue.severity === "error");
    if (issue) throw new Error(issue.message);
  }
  if (options.dataTree) {
    const issue = validateDataTree(options.dataTree, options.typeSchemas ?? { structs: {}, enums: {} }).find(issue => issue.severity === "error");
    if (issue) throw new Error(issue.message);
  }
  const fileName = newAssetFileName(type, name);
  const parentClass =
    isClassAssetType(type)
      ? (options.parentClass ?? defaultParentClassForType(type))
      : defaultParentClassForType(type);
  if (
    isClassAssetType(type) &&
    walkAncestry(parentClass, options.classParentOf ?? engineParentOf).length >=
      MAX_CLASS_INHERITANCE_DEPTH
  ) {
    throw new Error(
      `${parentClass} cannot have children: Classes allow at most ${MAX_CLASS_INHERITANCE_DEPTH} levels of inheritance.`,
    );
  }
  const result = buildNewAssetResult({
    type,
    name,
    guid: newAssetGuid(),
    parentClass,
    parentOf: options.classParentOf,
    // Create Child Code: the child's `extends` names the parent's class as its source declares it.
    codeClassNameOf: (classId) => {
      const parent = options.registry.list?.().find((asset) => asset.header.type === "Code" && classIdFromClassAsset(asset) === classId);
      const name = parent?.header.payload?.codeClassName;
      return typeof name === "string" && name ? name : undefined;
    },
    parentGraphs: type === "Class" ? options.parentGraphs : undefined,
    materialDomain: options.materialDomain,
    waterMaterial: options.waterMaterial,
    curve: options.curve,
    defaultDefinitionGuid,
    dataDefinition,
    dataTree: options.dataTree,
    saveGameDataDefinitionGuid: linkedDefinition,
    viewportMode: options.viewportMode,
    timelineAsset: options.timelineAsset,
    skeletonGuid: options.skeletonGuid,
    classComponents: type === "Class" ? options.classComponents : undefined,
    sceneCameraFraming: type === "Scene" ? options.sceneCameraFraming : undefined,
    pixelsPerUnit: type === "Sprite" ? options.pixelsPerUnit : undefined,
  });
  if (type === "DataDefinition" || type === "DataTree" || linkedDefinition) {
    Object.assign(result, assetHeaderDependencyMetadata(type, result.payload, options.registry.list?.() ?? [], result.parentClass));
  }
  return options.registry.createAsset(
    options.rootId,
    joinAssetFolderPath(options.folderRelative, fileName),
    result,
    { pending: options.pending },
  );
}

/** New Asset's write for an extension asset type: `<Name>.hasset` holding every field's default, unsaved with `pending`. */
export async function createExtensionAsset(options: {
  registry: Pick<AssetRegistry, "createAsset">;
  pending?: boolean;
  rootId: string;
  folderRelative: string;
  type: ExtensionAssetTypeDescriptor;
  name: string;
}): Promise<IndexedAsset> {
  const name = newAssetName(options.name);
  const fileName = newAssetFileName(options.type.type, name);
  return options.registry.createAsset(options.rootId, joinAssetFolderPath(options.folderRelative, fileName), {
    type: options.type.type,
    name,
    guid: newAssetGuid(),
    // Opening requires the extension asset format version, which saves write too.
    version: EXTENSION_ASSET_FORMAT_VERSION,
    dependencies: [],
    payload: newExtensionAssetPayload(options.type),
    chunks: [],
  }, { pending: options.pending });
}

/** Types a picker may offer as Create New rows (editor-only tools, and clips that need a Timeline Asset first, excluded). */
export function isPickerCreatableAssetType(
  type: string,
): type is CreatableAssetType {
  return (
    type !== "SkyboxCreator" &&
    type !== "TimelineClip2D" &&
    type !== "TimelineClip3D" &&
    (CREATABLE_ASSET_TYPES as readonly string[]).includes(type)
  );
}

/**
 * A new asset's name, which is also its file stem: trimmed, and refused with Rename's message
 * (`contentEntryNameError`) when Rename would refuse it.
 */
function newAssetName(requested: string): string {
  const error = contentEntryNameError(requested);
  if (error) throw new Error(error);
  return requested.trim();
}

/**
 * Name for a picker-created asset: the requested name (or `New<Type>`) when its
 * file is free in `folderPath`, else the next `_N` copy name. A Class's class id
 * (its stem with other characters replaced by `_`) must also avoid every project
 * and engine class id.
 */
export function uniqueNewAssetName(options: {
  type: CreatableAssetType;
  preferred?: string;
  /** Full folder path (`assets/Levels`). */
  folderPath: string;
  existingPaths: Iterable<string>;
  /** Class ids used anywhere in the project (Class creation only). */
  classIds?: Iterable<string>;
}): string {
  const { type } = options;
  const isClass = isClassAssetType(type);
  const fallback = `New${type}`;
  const requested = options.preferred?.trim() || fallback;
  const suffix = newAssetFileSuffix(type);
  const prefix = `${options.folderPath.replace(/\/+$/, "")}/`;
  const used: string[] = [];
  for (const path of options.existingPaths) {
    if (!path.startsWith(prefix) || !path.endsWith(suffix)) continue;
    const fileName = path.slice(prefix.length);
    if (fileName.includes("/")) continue;
    used.push(fileName.slice(0, -suffix.length));
  }
  // The name is the file stem.
  const stem = requested;
  const usedSet = new Set(used);
  const usedClassIds = new Set(options.classIds ?? []);
  // Checks every candidate, including the base nextCopyName returns after
  // stripping `_N` (`GameInstance_1` → `GameInstance`).
  const taken = (candidate: string) => {
    if (usedSet.has(candidate)) return true;
    if (!isClass) return false;
    const classId = classIdForGraphPath(newAssetFileName(type, candidate));
    return usedClassIds.has(classId) || isEngineClassId(classId);
  };
  if (!taken(stem)) return stem;
  const blocked = [...usedSet, stem];
  let candidate = nextCopyName(stem, blocked);
  while (taken(candidate)) {
    blocked.push(candidate);
    candidate = nextCopyName(stem, blocked);
  }
  return candidate;
}

/**
 * New Asset's parent rule for a Class (or, with `type` Code, a Code asset): a parent the picker
 * offers (`parentClassPickerScope`), not in the SceneLayer lineage, below the inheritance depth limit.
 */
export function isNewClassParentAllowed(
  parentClass: string,
  assets: Parameters<typeof buildParentClassTreeRows>[0],
  type: string = "Class",
): boolean {
  return buildParentClassTreeRows(assets, {
    maxDepth: MAX_CLASS_INHERITANCE_DEPTH,
    ...parentClassPickerScope(type),
  }).some((row) => row.id === parentClass && row.selectable);
}

export type PickerCreateFolder = {
  rootId: string;
  /** Full folder path (`assets/Levels`). */
  folderPath: string;
  /** Folder inside the root, empty for the root itself. */
  relative: string;
};

/**
 * Picker-created assets go next to the owning document when it sits in a
 * writable content root. A document outside every root but holding one (a
 * plugin's `plugins/Foo/Foo.plugin.hasset` beside `plugins/Foo/assets`) uses
 * that root. Otherwise (engine plugins, the project, no document): `assets`.
 */
function pickerCreateFolder(
  ownerPath: string | null | undefined,
  roots: ReadonlyArray<{ id: string; pathPrefix: string; readOnly?: boolean }>,
): PickerCreateFolder {
  const folder = ownerPath?.includes("/")
    ? ownerPath.slice(0, ownerPath.lastIndexOf("/"))
    : "";
  const root = roots
    .filter(
      (candidate) =>
        folder === candidate.pathPrefix ||
        folder.startsWith(`${candidate.pathPrefix}/`),
    )
    .sort((a, b) => b.pathPrefix.length - a.pathPrefix.length)[0];
  if (root && !root.readOnly) {
    return {
      rootId: root.id,
      folderPath: folder,
      relative:
        folder === root.pathPrefix
          ? ""
          : folder.slice(root.pathPrefix.length + 1),
    };
  }
  const nested =
    !root && folder
      ? roots
          .filter(
            (candidate) =>
              !candidate.readOnly &&
              candidate.pathPrefix.startsWith(`${folder}/`),
          )
          .sort((a, b) => a.pathPrefix.length - b.pathPrefix.length)[0]
      : undefined;
  if (nested) {
    return { rootId: nested.id, folderPath: nested.pathPrefix, relative: "" };
  }
  const project = roots.find((entry) => entry.id === PROJECT_CONTENT_ROOT_ID);
  return {
    rootId: PROJECT_CONTENT_ROOT_ID,
    folderPath: project?.pathPrefix ?? ASSETS_ROOT,
    relative: "",
  };
}

type PickerRegistry = Pick<AssetRegistry, "createAsset" | "list" | "listRoots">;

/**
 * Creates an extension asset for a picker's Create New row (a Dialogue input's
 * Create New Dialogue): beside the owning document as `createPickerAsset`
 * places one, named `name` or the type's title, made free with `_N`. The
 * asset stays unsaved until Save All.
 */
export async function createPickerExtensionAsset(options: {
  registry: PickerRegistry;
  ownerPath: string | null | undefined;
  type: ExtensionAssetTypeDescriptor;
  name?: string;
}): Promise<IndexedAsset> {
  const folder = pickerCreateFolder(options.ownerPath, options.registry.listRoots());
  const requested = options.name?.trim() || `New ${options.type.title}`;
  const prefix = `${folder.folderPath.replace(/\/+$/, "")}/`;
  const used = new Set(options.registry.list().flatMap((asset) => asset.path.startsWith(prefix) ? [asset.path.slice(prefix.length)] : []));
  let name = requested;
  const blocked = [requested];
  while (used.has(newAssetFileName(options.type.type, name))) {
    name = nextCopyName(requested, blocked);
    blocked.push(name);
  }
  return createExtensionAsset({
    registry: options.registry,
    pending: true,
    rootId: folder.rootId,
    folderRelative: folder.relative,
    type: options.type,
    name,
  });
}

/**
 * Creates an asset for a picker's Create New row: unique name, owning-document
 * folder, and Class lineage from the project. The asset stays unsaved until
 * Save All. Returns the indexed asset.
 */
export async function createPickerAsset(options: {
  registry: PickerRegistry;
  ownerPath: string | null | undefined;
  openDocuments: ReadonlyArray<{
    ref: { kind: string; path: string };
    content: unknown;
  }>;
  type: CreatableAssetType;
  name?: string;
  parentClass?: string | null;
  materialDomain?: MaterialDomain;
  waterMaterial?: boolean;
  defaultDefinitionGuid?: string | null;
  curve?: unknown;
}): Promise<IndexedAsset> {
  const { registry, type } = options;
  const assets = registry.list();
  const parentClass =
    isClassAssetType(type)
      ? options.parentClass?.trim() || defaultParentClassForType(type)
      : options.parentClass;
  if (
    isClassAssetType(type) &&
    parentClass &&
    !isNewClassParentAllowed(parentClass, assets, type)
  ) {
    throw new Error(`A new ${type} asset cannot be a child of ${parentClass}.`);
  }
  const folder = pickerCreateFolder(options.ownerPath, registry.listRoots());
  const classIds =
    isClassAssetType(type)
      ? assets
          .filter((asset) => isClassAssetType(asset.header.type))
          .map((asset) => classIdFromClassAsset(asset))
      : undefined;
  const name = uniqueNewAssetName({
    type,
    preferred: options.name,
    folderPath: folder.folderPath,
    existingPaths: assets.map((asset) => asset.path),
    classIds,
  });
  return createProjectAsset({
    pending: true,
    registry,
    rootId: folder.rootId,
    folderRelative: folder.relative,
    type,
    name,
    parentClass,
    materialDomain: options.materialDomain,
    waterMaterial: options.waterMaterial,
    defaultDefinitionGuid: options.defaultDefinitionGuid,
    curve: options.curve,
    typeSchemas: type === "DataDefinition" || type === "DataTree"
      ? typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets, openDocuments: options.openDocuments }))
      : undefined,
    classParentOf: classParentLookup(assets),
    parentGraphs:
      type === "Class"
        ? collectClassGraphsForPalette({
            assets,
            openDocuments: options.openDocuments,
            classIdForPath: classIdForGraphPath,
          })
        : undefined,
  });
}
