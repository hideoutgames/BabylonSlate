import {
  assetFileSuffix,
  contentEntryNameError,
  EXTENSION_ASSET_FORMAT_VERSION,
  newAssetGuid,
  type AssetRegistry,
  type IndexedAsset,
} from "@haptic/assets";
import { isClassAssetType, nextAssetCopyName } from "@haptic/core";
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
  registry: Pick<AssetRegistry, "createAsset"> & Partial<Pick<AssetRegistry, "list" | "newAssetPath" | "isAssetNameTaken">>;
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
  const relativePath = newAssetRelativePath(options.registry, options.rootId, options.folderRelative, type, name);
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
    fileStem: assetFileStemOf(relativePath),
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
  return options.registry.createAsset(options.rootId, relativePath, result, { pending: options.pending });
}

/**
 * Where New Asset writes an asset named `name`: the file-name rule's path (`AssetRegistry.newAssetPath`:
 * safe ASCII stem, numbered on a collision in any letter case, a Class's class id unique among the
 * project's and engine classes). Refuses a name another asset of the type's suffix in the folder shows.
 * A registry without those reads (a test double) gets the unnumbered `newAssetFileName`.
 */
function newAssetRelativePath(
  registry: Partial<Pick<AssetRegistry, "newAssetPath" | "isAssetNameTaken">>,
  rootId: string,
  folderRelative: string,
  type: string,
  name: string,
): string {
  const suffix = newAssetFileSuffix(type);
  if (registry.isAssetNameTaken?.(rootId, folderRelative, name, suffix)) {
    throw new Error(`An asset named "${name}" already exists in this folder.`);
  }
  return registry.newAssetPath
    ? registry.newAssetPath(rootId, folderRelative, name, suffix, { classAsset: isClassAssetType(type), classIdTaken: isEngineClassId })
    : joinAssetFolderPath(folderRelative, newAssetFileName(type, name));
}

/** A path's file stem without its type suffix (`Levels/Hero_2.class.hasset` → `Hero_2`). */
function assetFileStemOf(path: string): string {
  const file = path.slice(path.lastIndexOf("/") + 1);
  return file.replace(/\.[a-z0-9]+\.hasset$/i, "").replace(/\.hasset$/i, "");
}

/** New Asset's write for an extension asset type: `<Name>.hasset` holding every field's default, unsaved with `pending`. */
export async function createExtensionAsset(options: {
  registry: Pick<AssetRegistry, "createAsset"> & Partial<Pick<AssetRegistry, "newAssetPath" | "isAssetNameTaken">>;
  pending?: boolean;
  rootId: string;
  folderRelative: string;
  type: ExtensionAssetTypeDescriptor;
  name: string;
}): Promise<IndexedAsset> {
  const name = newAssetName(options.name);
  return options.registry.createAsset(options.rootId, newAssetRelativePath(options.registry, options.rootId, options.folderRelative, options.type.type, name), {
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
 * A new asset's display name: trimmed, and refused with Rename's message (`contentEntryNameError`)
 * when Rename would refuse it. Its file name comes from it by the file-name rule.
 */
function newAssetName(requested: string): string {
  const error = contentEntryNameError(requested);
  if (error) throw new Error(error);
  return requested.trim();
}

/**
 * Display name for a picker-created asset: the requested name (or `New<Type>`) when no asset of the
 * type's suffix in `folderPath` shows it (letter case ignored), else `Name 2`, `Name 3`. The file name
 * and a Class's class id are numbered separately by the file-name rule when they collide.
 */
export function uniqueNewAssetName(options: {
  type: CreatableAssetType | (string & {});
  preferred?: string;
  /** Full folder path (`assets/Levels`). */
  folderPath: string;
  assets: Iterable<{ path: string; header: { name: string } }>;
}): string {
  const requested = options.preferred?.trim() || `New${options.type}`;
  const suffix = newAssetFileSuffix(options.type);
  const prefix = `${options.folderPath.replace(/\/+$/, "")}/`;
  const shown = new Set<string>();
  for (const asset of options.assets) {
    if (!asset.path.startsWith(prefix) || asset.path.slice(prefix.length).includes("/")) continue;
    if (assetFileSuffix(asset.path.slice(prefix.length)) !== suffix) continue;
    shown.add(asset.header.name.trim().toLowerCase());
  }
  return nextAssetCopyName(requested, (candidate) => shown.has(candidate.toLowerCase()));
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

type PickerRegistry = Pick<AssetRegistry, "createAsset" | "list" | "listRoots" | "newAssetPath" | "isAssetNameTaken">;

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
  const name = uniqueNewAssetName({
    type: options.type.type,
    preferred: options.name?.trim() || `New ${options.type.title}`,
    folderPath: folder.folderPath,
    assets: options.registry.list(),
  });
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
  const name = uniqueNewAssetName({ type, preferred: options.name, folderPath: folder.folderPath, assets });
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
