import type { IndexedAsset, TextureCompressionState as SavedTextureCompressionState } from "@haptic/assets";
import {
  normalizeAnimationPayload,
  normalizeModelPayload,
  contentEntryNameError,
  PARTICLE_SYSTEM_MAX_EMITTERS,
  renamedAssetPath,
} from "@haptic/assets";
import {
  isDefaultActorClassId,
  CLASS_ASSET_TYPES,
  CODE_ASSET_TYPE,
  codeSourcePathFor,
  isClassAssetType,
  isCodeAssetPath,
  isExtensionAssetType,
  isSceneWorkspaceKind,
  type SerializedScene,
  type ViewportMode,
} from "@haptic/core";
import {
  engineParentOf,
  resolveTypeVisual,
  walkAncestry,
  type TypeVisual,
} from "@haptic/editor-kit";
import { classIdForGraphPath } from "../services/script-compiler";
import { ENGINE_BASE_CLASSES, ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import {
  classIdFromClassAsset,
  classParentLookup,
  isEngineClassId,
  newAssetFileName,
} from "./class-asset-lookup";
import { joinAssetFolderPath } from "./content-browser-tree";
import { extensionAssetTypeVisual, findExtensionAssetType, type ExtensionAssetTypeDescriptor } from "./extension-asset-types";
import { isMaterialAssetType } from "./material-asset-filters";
import { shownCompressionState } from "./texture-encode-state";

// Boot-path consumers import these from `class-asset-lookup` directly; other
// importers use them through this module.
export {
  classDocumentShowsPrefab,
  classIdFromClassAsset,
  classParentLookup,
  newAssetFileName,
  newAssetFileSuffix,
} from "./class-asset-lookup";

// Content paths and folder trees, selection, search and sort, moves, New Asset
// factories, header dependencies and Material filters live in sibling
// modules; this module re-exports the names its importers use.
export {
  ASSETS_ROOT,
  isFolderTreeRoot,
  type MoveKind,
  parentFolderPath,
  filterFolderTreeRows,
  type ContentBrowserTreeRow,
  listChildFoldersFromTrees,
  listDescendantFoldersFromTrees,
  collectFolderGuidsFromTrees,
  flattenFolderForest,
  flattenContentBrowserForest,
  withAutoCollapsedNestedFolders,
  flattenFolderTree,
  joinAssetFolderPath,
} from "./content-browser-tree";
export {
  isContentBrowserEmptyGridDoubleClickTarget,
  applyContentBrowserTileSelect,
  applyContentBrowserTreeSelect,
  allContentBrowserTilesSelected,
  toggleAllContentBrowserTiles,
} from "./content-browser-selection";
export {
  filterAssets,
  type ContentBrowserSortMode,
  CONTENT_BROWSER_SORT_OPTIONS,
  sortAssets,
  sortChildFolders,
  uniqueAssetTypes,
} from "./content-browser-filter-sort";
export {
  contentBrowserSelectionMoves,
  moveNameCollision,
  contentBrowserMoveDialogTitle,
  contentBrowserMovePreviewName,
  guidsOutsideSelectedFolders,
  rootSelectedFolderPaths,
  remapPathAfterFolderMove,
  type ContentBrowserDropMove,
  isCrossRootMove,
  contentBrowserTreeDropMoves,
} from "./content-browser-moves";
export {
  defaultParentClassForType,
  buildNewAssetResult,
  buildMaterialInstanceAssetResult,
  buildSheetSpriteAnimationAssetResult,
  buildSpriteAnimationAssetResult,
  buildTilesetAssetResult,
  derivedAssetNameFor,
  sheetAnimationCell,
  spriteAnimationNameFor,
} from "./new-asset-result";
export {
  materialAssetDependencies,
  assetHeaderDependencyMetadata,
  assetDependenciesIncludingOpenDocuments,
} from "./asset-header-dependencies";
export {
  isMaterialSamplerTextureAsset,
  isMaterialAssetType,
  materialPickerEntries,
  materialDomainsFromAssets,
  filterInspectorPinPickerAssets,
} from "./material-asset-filters";

/** A saved state, or `encoding` while the editor runs the Texture's encode (`shownCompressionState`). */
type TextureCompressionState = SavedTextureCompressionState | "encoding";

const TEXTURE_COMPRESSION_STATES: TextureCompressionState[] = [
  "pending",
  "encoding",
  "encode_failed",
];


type ParentClassTreeRow = {
  id: string;
  parentClassId: string | null;
  depth: number;
  group: "Engine" | "Project";
  /** False when selecting this parent would exceed MAX_CLASS_INHERITANCE_DEPTH. */
  selectable: boolean;
};

/**
 * Flattened inheritance tree for the New Asset Parent Class picker.
 * Engine bases first (forest), then project/plugin classes nested under their parents.
 * `projectTypes` are the asset types offered as parents (a Class may extend a Class or a Code
 * asset; a Code asset only another Code asset) and `engineBases` the engine bases offered.
 */
export function buildParentClassTreeRows(
  assets: ReadonlyArray<{
    path?: string;
    header: { type: string; name: string; parentClass?: string | null };
  }>,
  options?: {
    search?: string;
    maxDepth?: number;
    projectTypes?: readonly string[];
    engineBases?: readonly string[];
  },
): ParentClassTreeRow[] {
  const maxDepth = options?.maxDepth ?? 16;
  const projectTypes = options?.projectTypes ?? CLASS_ASSET_TYPES;
  const engineBases = options?.engineBases ?? ENGINE_BASE_CLASSES;
  const parentOf = classParentLookup(assets);
  const projectIds: string[] = [];
  const seenProject = new Set<string>();
  for (const asset of assets) {
    if (!projectTypes.includes(asset.header.type)) continue;
    const id = classIdFromClassAsset(asset);
    if (seenProject.has(id)) continue;
    seenProject.add(id);
    projectIds.push(id);
  }
  projectIds.sort((a, b) => a.localeCompare(b));

  const children = new Map<string | null, string[]>();
  const addChild = (parent: string | null, id: string) => {
    const list = children.get(parent) ?? [];
    if (!list.includes(id)) list.push(id);
    children.set(parent, list);
  };
  for (const id of engineBases) {
    // Nest engine bases under the nearest engine base the picker lists, so
    // the subsystem bases sit under Object past the hidden Subsystem base.
    const parent =
      walkAncestry(engineParentOf(id), (ancestor) => engineParentOf(ancestor))
        .find((ancestor) => engineBases.includes(ancestor)) ?? null;
    addChild(parent, id);
  }
  for (const id of projectIds) {
    const parent = parentOf(id);
    addChild(parent, id);
  }
  // By name, the default actor classes (about sixty, under Actor and Scene Layer Actor) after their siblings, so the
  // project's Classes under a base come first.
  for (const [, list] of children) {
    list.sort((a, b) => Number(isDefaultActorClassId(a)) - Number(isDefaultActorClassId(b)) || a.localeCompare(b));
  }

  const rows: ParentClassTreeRow[] = [];
  const visited = new Set<string>();
  const walk = (id: string, depth: number) => {
    if (visited.has(id)) return;
    visited.add(id);
    if (walkAncestry(id, parentOf).includes("SceneLayer")) return;
    const ancestryLen = walkAncestry(id, parentOf).length;
    const group: "Engine" | "Project" = engineBases.includes(id)
      ? "Engine"
      : "Project";
    rows.push({
      id,
      parentClassId: parentOf(id),
      depth,
      group,
      selectable: ancestryLen < maxDepth,
    });
    for (const child of children.get(id) ?? []) {
      walk(child, depth + 1);
    }
  };
  for (const root of children.get(null) ?? []) {
    walk(root, 0);
  }
  // Orphans (parent not in tree) still appear.
  for (const id of [...engineBases, ...projectIds]) {
    if (!visited.has(id)) walk(id, 0);
  }

  const query = options?.search?.trim().toLowerCase() ?? "";
  if (!query) return rows;
  const matched = new Set(
    rows.filter((row) => row.id.toLowerCase().includes(query)).map((row) => row.id),
  );
  // Keep ancestors of matches so the tree context stays readable.
  for (const id of [...matched]) {
    for (const ancestor of walkAncestry(id, parentOf)) {
      matched.add(ancestor);
    }
  }
  return rows.filter((row) => matched.has(row.id));
}

/**
 * The parents New Asset offers a class of `type`: a Class extends an engine base, a Class or a
 * Code asset; a Code asset extends an engine base (every one a Class can whose id `extends` can name:
 * `ENGINE_CODE_BASE_CLASSES`) or another Code asset.
 */
export function parentClassPickerScope(type: string): { projectTypes: readonly string[]; engineBases: readonly string[] } {
  return type === "Code"
    ? { projectTypes: ["Code"], engineBases: ENGINE_CODE_BASE_CLASSES }
    : { projectTypes: CLASS_ASSET_TYPES, engineBases: ENGINE_BASE_CLASSES };
}

/** Asset types creatable from the Content Browser New Asset flow. */
export const CREATABLE_ASSET_TYPES = [
  "Scene",
  "SceneLayer",
  "Class",
  "Code",
  "Prefab",
  "Sprite",
  "SpriteAnimation",
  "AnimationGraph3D",
  "AnimationGraph2D",
  "BlendSpace",
  "SpriteBlendSpace",
  "Material",
  "MaterialInstance",
  "MaterialFunction",
  "Tileset",
  "Tilemap",
  "BehaviourTree",
  "Blackboard",
  "SaveGame",
  "Enum",
  "Structure",
  "DataDefinition",
  "DataTree",
  "FloatCurve",
  "VectorCurve",
  "ColorCurve",
  "GlobalParameterCollection",
  "Timeline",
  "TimelineClip2D",
  "TimelineClip3D",
  "ScriptInterface",
  "GlobalEvent",
  "AudioMixer",
  "AudioChannel",
  "SoundAttenuation",
  "CameraShake",
  "InputAction",
  "InputAxis",
  "ParticleEmitter",
  "ParticleGraph",
  "ParticleSystem",
  "Water",
  "RenderTarget",
  "RenderTargetTexture",
  "SkyboxCreator",
] as const;

export type CreatableAssetType = (typeof CREATABLE_ASSET_TYPES)[number];

type CreatableAssetTypeGroup = {
  id: string;
  label: string;
  types: readonly CreatableAssetType[];
};

/** Catalog groups for the New Asset type-card grid. */
export const CREATABLE_ASSET_TYPE_GROUPS: readonly CreatableAssetTypeGroup[] = [
  { id: "class", label: "Class", types: ["Class", "Code"] },
  { id: "world", label: "World", types: ["Scene", "SceneLayer", "Prefab"] },
  { id: "input", label: "Input", types: ["InputAction", "InputAxis"] },
  { id: "data", label: "Data", types: ["DataDefinition", "DataTree", "FloatCurve", "VectorCurve", "ColorCurve", "GlobalParameterCollection"] },
  {
    id: "scripting",
    label: "Scripting",
    types: ["Enum", "Structure", "ScriptInterface", "GlobalEvent", "SaveGame"],
  },
  {
    id: "2d",
    label: "2D",
    types: ["Sprite", "SpriteAnimation", "AnimationGraph2D", "SpriteBlendSpace", "Tileset", "Tilemap"],
  },
  {
    id: "animation",
    label: "Animation",
    types: ["AnimationGraph3D", "BlendSpace", "Timeline", "TimelineClip2D", "TimelineClip3D", "CameraShake"],
  },
  {
    id: "rendering",
    label: "Rendering",
    types: ["Material", "MaterialInstance", "MaterialFunction", "RenderTarget", "RenderTargetTexture", "Water", "SkyboxCreator"],
  },
  {
    id: "visualEffects",
    label: "Visual Effects",
    types: ["ParticleEmitter", "ParticleGraph", "ParticleSystem"],
  },
  {
    id: "audio",
    label: "Audio",
    types: ["AudioMixer", "AudioChannel", "SoundAttenuation"],
  },
  {
    id: "ai",
    label: "AI",
    types: ["BehaviourTree", "Blackboard"],
  },
];

const CREATABLE_ASSET_TYPE_DESCRIPTIONS: Record<CreatableAssetType, string> = {
  InputAction: "A button action, such as Jump, Interact, or Fire. Add controls, then use its event in a graph.",
  InputAxis: "A number or 2D direction, such as Move, Look, or Throttle. Combine keys, sticks, and touch controls.",
  Scene: "A 3D or 2D world document.",
  SceneLayer: "An unlit 2D overlay that draws on top of world scenes.",
  Class: "A class with a parent and a logic graph.",
  Code: "A class written in TypeScript, extending any engine base or another Code asset.",
  Prefab: "Placeable components without logic. Lighter than an Actor class: no graph, events, variables, or tick.",
  Sprite: "A 2D sprite sheet with named frames and pivots.",
  SpriteAnimation: "A pickable 2D clip of Texture frames for Animation Graph.",
  AnimationGraph3D: "State machines that play Animations on one Skeleton.",
  AnimationGraph2D: "State machines that play Sprite Animations.",
  BlendSpace: "Animations on one Skeleton placed on one or two axes, such as Speed and Direction, and blended by where the input falls.",
  SpriteBlendSpace: "Sprite Animations placed on one or two axes, such as Direction; the one nearest the input plays.",
  Material: "A shader graph that compiles to a Babylon material.",
  MaterialFunction: "A reusable shader subgraph for materials.",
  MaterialInstance: "Parameter values for a parent Material. Shares its compiled shader, so edits and variants cost no recompile.",
  Tileset: "Tile definitions and collision for painting tilemaps.",
  Tilemap: "A painted 2D tile layer that references a Tileset.",
  BehaviourTree: "An AI tree of composites, tasks, and decorators.",
  SaveGame: "Typed player progress with defaults, stable fields, and reliable local save slots.",
  Blackboard: "Shared keys that a behaviour tree reads and writes.",
  Enum: "Named integer members used by pins and variables.",
  Structure: "A user-defined struct of typed fields.",
  DataDefinition: "Define fields, defaults, and validation for Data Tree entries.",
  DataTree: "Organize typed entries in a hierarchy. Branches can use different Data Definitions.",
  FloatCurve: "A number that changes over time, shared by every script that reads it.",
  VectorCurve: "A vector that changes over time, shared by every script that reads it.",
  ColorCurve: "A colour and alpha that change over time, shared by every script that reads it.",
  GlobalParameterCollection: "Named Float, Vector and Color values that every Material, Particle Graph and Class graph shares while the game plays.",
  Timeline: "Groups Timeline Clips from Scenes and Scene Layers, so any class can play them and bind their events.",
  TimelineClip2D: "A Timeline Clip in its own file that animates 2D stand-ins, which each instance binds to overlay actors or components.",
  TimelineClip3D: "A Timeline Clip in its own file that animates 3D stand-ins, which each instance binds to actors or components.",
  ScriptInterface: "A contract of methods that classes can implement.",
  GlobalEvent: "An event with typed fields that any graph can call, and every listening object in the game receives.",
  AudioMixer: "Global and per-channel default volumes for Play.",
  AudioChannel: "A routing bus with an optional parent and reverb send.",
  SoundAttenuation: "Distance falloff that opts Audio into 3D playback.",
  CameraShake: "A noise, wave or curve shake that scripts play on the view.",
  ParticleEmitter:
    "A GPU emitter built from a stack of modules for spawn, shape, motion, and color. Its look comes from a particle Material.",
  ParticleGraph:
    "A node-graph emitter for custom particle behavior, simulated on the CPU. Its look comes from a particle Material.",
  ParticleSystem:
    "Plays up to 8 Basic Particle Emitters or Particle Graphs together on one actor.",
  Water: "Shared water appearance and waves for oceans, lakes, rivers, and puddles.",
  RenderTarget: "A scene capture's render mode and output resolution.",
  RenderTargetTexture: "A live Render Target output that Materials can sample as a texture.",
  SkyboxCreator:
    "Editor-only helper tool that slices a texture into six skybox faces.",
};

/** New Asset rows whose label differs from the split type name. */
const CREATABLE_ASSET_TYPE_LABELS: Partial<Record<CreatableAssetType, string>> = {
  ParticleEmitter: "Basic Particle Emitter",
  AnimationGraph3D: "3D Animation Graph",
  AnimationGraph2D: "2D Animation Graph",
};

/** Title Case label for a creatable asset type (`User Interface`). */
export function creatableAssetTypeLabel(type: CreatableAssetType): string {
  return (
    CREATABLE_ASSET_TYPE_LABELS[type] ??
    type
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
  );
}

export function creatableAssetTypeDescription(
  type: CreatableAssetType,
): string {
  return CREATABLE_ASSET_TYPE_DESCRIPTIONS[type];
}

/** `encoding`: the Texture's encode is running, which only the editor's memory knows (`shownCompressionState`). */
export function textureCompressionState(
  asset: IndexedAsset,
  encoding = false,
): TextureCompressionState | null {
  if (asset.header.type !== "Texture") return null;
  const state = shownCompressionState(asset.header.payload.compressionState, encoding);
  if (state === null) return null;
  if (TEXTURE_COMPRESSION_STATES.includes(state as TextureCompressionState)) {
    return state as TextureCompressionState;
  }
  return null;
}

export function compressionBadgeLabel(state: TextureCompressionState): string {
  switch (state) {
    case "pending":
      return "Compress pending";
    case "encoding":
      return "Encoding";
    case "encode_failed":
      return "Encode failed";
    default:
      return state;
  }
}

type ContentBrowserContextAction =
  | "open"
  | "select"
  | "open-external-editor"
  | "generate-thumbnail"
  | "generate-msdf-atlas"
  | "import-msdf-atlas"
  | "create-material-instance"
  | "convert-to-2d"
  | "create-sprite"
  | "create-sprite-animation"
  | "create-sheet-animation"
  | "create-tileset"
  | "create-material"
  | "create-tilemap"
  | "create-prefab"
  | "create-actor"
  | "create-particle-system"
  | "create-child-class"
  | "create-child-code"
  | "create-data-definition"
  | "create-data-tree"
  | "create-linked-save-game"
  | "create-render-target-texture"
  | "create-animation-graph"
  | "create-blend-space"
  | "duplicate"
  | "rename"
  | "retarget"
  | "assign-skeleton"
  | "move"
  | "copy"
  | "copy-asset-reference"
  | "show-references"
  | "delete";

/**
 * Convert to 2D's submenu for a selection of Textures: a Sprite per Texture, one Sprite Animation with a frame per
 * Texture, and a Sheet Sprite Animation per Texture.
 */
export const CONVERT_TO_2D_ACTIONS = ["create-sprite", "create-sprite-animation", "create-sheet-animation"] as const;

export function canRetargetSelectedAssets(
  assets: ReadonlyArray<{ type: string; payload?: unknown }>,
): boolean {
  if (assets.length === 0) return false;
  return assets.every((asset) => {
    if (asset.type !== "Animation") return false;
    return Boolean(normalizeAnimationPayload(asset.payload).skeletonGuid);
  });
}

const EMITTER_TYPES = new Set(["ParticleEmitter", "ParticleGraph"]);
const ACTOR_TYPES = new Set(["Model", "Sprite", "ParticleSystem"]);

/** The Create actions a selection of assets (no folders) offers, in menu order. */
function createActionsForTypes(types: readonly string[], canCreateChildClass: boolean): ContentBrowserContextAction[] {
  if (types.length === 0) return [];
  const all = (accepted: (type: string) => boolean) => types.every(accepted);
  const single = types.length === 1 ? types[0] : undefined;
  const actions: ContentBrowserContextAction[] = [];
  // Textures alone convert to 2D assets (`CONVERT_TO_2D_ACTIONS`); a mix with Sprites, or Sprites, becomes one Sprite
  // Animation. One Texture can also become a Tileset.
  if (all((type) => type === "Texture")) actions.push("convert-to-2d");
  else if (all((type) => type === "Texture" || type === "Sprite")) actions.push("create-sprite-animation");
  if (single === "Texture") actions.push("create-tileset");
  if (all((type) => type === "Texture")) actions.push("create-material");
  if (all((type) => type === "Tileset")) actions.push("create-tilemap");
  if (all((type) => type === "Model")) actions.push("create-prefab");
  if (all((type) => ACTOR_TYPES.has(type))) actions.push("create-actor");
  if (all((type) => EMITTER_TYPES.has(type)) && types.length <= PARTICLE_SYSTEM_MAX_EMITTERS) actions.push("create-particle-system");
  // A graph Class may extend a Class or a Code asset; a Code asset only another Code asset.
  if ((single === "Class" || single === "Code") && canCreateChildClass) actions.push("create-child-class");
  if (single === "Code" && canCreateChildClass) actions.push("create-child-code");
  if (single === "Structure") actions.push("create-data-definition");
  if (single === "DataDefinition") actions.push("create-data-tree", "create-linked-save-game");
  if (single === "RenderTarget") actions.push("create-render-target-texture");
  if (single === "Skeleton" || single === "Model") actions.push("create-animation-graph", "create-blend-space");
  return actions;
}

/** A Model with a Skeleton can move onto another Skeleton with the same bones. */
export function canAssignSkeleton(modelPayload: unknown): boolean {
  return normalizeModelPayload(modelPayload ?? {}).skeletonGuid !== null;
}

export function contentBrowserContextActions(options: {
  assetCount: number;
  folderCount: number;
  canRetarget?: boolean;
  /** The one selected asset is a Model with a Skeleton. */
  canAssignSkeleton?: boolean;
  canGenerateThumbnails?: boolean;
  singleAssetType?: string;
  /** Every selected asset's type, when the caller knows them. */
  assetTypes?: readonly string[];
  /** The one selected Class may parent a new Class (not SceneLayer lineage, under the depth limit). */
  canCreateChildClass?: boolean;
  /** The host opens project files in other apps (the desktop app: `getProjectFilesHost`). */
  canOpenExternally?: boolean;
  /** The one selected Font can have a generated MSDF atlas (it has a source font and is no pixel font). */
  canGenerateMsdfAtlas?: boolean;
  /** Select mode is on, so the menu offers no **Select**. */
  selecting?: boolean;
}): ContentBrowserContextAction[] {
  const total = options.assetCount + options.folderCount;
  if (total === 0) return [];
  const actions: ContentBrowserContextAction[] = [];
  if (options.canGenerateThumbnails && options.assetCount > 0 && options.folderCount === 0) {
    actions.push("generate-thumbnail");
  }
  if (options.assetCount === 1 && options.folderCount === 0) {
    actions.push("open");
    // A Code asset's `.ts` source in the computer's default editor.
    if (options.canOpenExternally && options.singleAssetType === CODE_ASSET_TYPE) actions.push("open-external-editor");
    if (options.singleAssetType === "Font") {
      if (options.canGenerateMsdfAtlas) actions.push("generate-msdf-atlas");
      actions.push("import-msdf-atlas");
    }
    if (isMaterialAssetType(options.singleAssetType ?? "")) {
      actions.push("create-material-instance");
    }
  }
  actions.push(...createActionsForTypes(
    options.folderCount === 0 && options.assetTypes?.length === options.assetCount ? options.assetTypes : [],
    options.canCreateChildClass === true,
  ));
  if (!options.selecting) actions.push("select");
  actions.push("duplicate");
  if (total === 1) actions.push("rename");
  if (options.canRetarget && options.assetCount > 0 && options.folderCount === 0) {
    actions.push("retarget");
  }
  if (options.canAssignSkeleton && options.assetCount === 1 && options.folderCount === 0) {
    actions.push("assign-skeleton");
  }
  actions.push("move", "copy");
  if (options.assetCount === 1 && options.folderCount === 0) {
    actions.push("copy-asset-reference", "show-references");
  }
  actions.push("delete");
  return actions;
}

/**
 * Class ids are file stems shared by the whole project, so `Rain-Weather` and
 * `Rain_Weather`, or one stem in two folders, would compile to one class.
 * Why a Class written at `path` cannot take its id, or null. `exceptPath` is
 * the Class being renamed.
 */
export function classIdConflict(
  assets: ReadonlyArray<{ path: string; header: { type: string } }>,
  path: string,
  exceptPath?: string,
): string | null {
  const classId = classIdForGraphPath(path);
  if (isEngineClassId(classId)) {
    return `"${classId}" is an engine class name. Choose another Class name.`;
  }
  return assets.some((asset) =>
    isClassAssetType(asset.header.type) &&
    asset.path !== exceptPath &&
    classIdForGraphPath(asset.path) === classId)
    ? `Another Class already uses the class id "${classId}".`
    : null;
}

export function visualForIndexedAsset(
  asset: IndexedAsset,
  parentOf: (id: string) => string | null,
  /** The enabled extensions' asset types, for their icons. */
  extensionTypes: readonly ExtensionAssetTypeDescriptor[] = [],
): TypeVisual {
  if (isExtensionAssetType(asset.header.type)) {
    return extensionAssetTypeVisual(findExtensionAssetType(extensionTypes, asset.header.type));
  }
  if (asset.header.type === "Class") {
    const start = asset.header.parentClass ?? "Object";
    return resolveTypeVisual({
      assetType: "Class",
      parentClass: asset.header.parentClass,
      ancestry: walkAncestry(start, parentOf),
    });
  }
  return resolveTypeVisual({ assetType: asset.header.type });
}

/**
 * The mode new authored content starts in: the active Scene or Scene Layer
 * tab's, else the first open one's; 3D when none is open.
 */
export function openSceneViewportMode(
  documents: ReadonlyArray<{ id: string; ref: { kind: string }; content: unknown }>,
  activeDocumentId: string | null,
): ViewportMode {
  const scenes = documents.filter((doc) => isSceneWorkspaceKind(doc.ref.kind));
  const scene = scenes.find((doc) => doc.id === activeDocumentId) ?? scenes[0];
  return (scene?.content as SerializedScene | null | undefined)?.viewportMode === "2d" ? "2d" : "3d";
}

export function isNewAssetNameTaken(
  existingPaths: Iterable<string>,
  folderPath: string,
  type: CreatableAssetType | (string & {}),
  name: string,
): boolean {
  const fileName = newAssetFileName(type, name);
  if (!fileName) return false;
  const path = joinAssetFolderPath(folderPath, fileName);
  // A Code asset's `.ts` source needs its name too (`existingPaths` lists the registry's `.ts` files).
  const source = type === CODE_ASSET_TYPE ? codeSourcePathFor(path) : null;
  for (const existing of existingPaths) {
    if (existing === path || existing === source) return true;
  }
  return false;
}

export function isFolderNameTaken(
  folderPaths: Iterable<string>,
  parentPath: string,
  name: string,
): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const path = joinAssetFolderPath(parentPath, trimmed);
  for (const existing of folderPaths) {
    if (existing === path) return true;
  }
  return false;
}

/**
 * `name`, or the first of `name_1`, `name_2`, … no folder in `parentPath`
 * has, ignoring case: iOS and macOS folders are case-insensitive, and a new
 * folder must not land in an existing one.
 */
export function freeFolderName(
  folderPaths: Iterable<string>,
  parentPath: string,
  name: string,
): string {
  const taken = new Set(Array.from(folderPaths, (path) => path.toLowerCase()));
  let candidate = name;
  for (let index = 1; taken.has(joinAssetFolderPath(parentPath, candidate).toLowerCase()); index += 1) {
    candidate = `${name}_${index}`;
  }
  return candidate;
}

/** Names shown in Delete (N) confirm — selected folders and assets, not flattened contents. */
/** What a Content Browser delete was asked for: assets, one folder, or a mixed selection. */
export type DeleteTarget =
  | { kind: "assets"; guids: string[] }
  | { kind: "folder"; path: string; guids: string[] }
  | { kind: "selection"; folders: string[]; guids: string[] };

/** The folders a delete removes, with everything in them. */
export function deleteTargetFolders(target: DeleteTarget | null): string[] {
  if (target?.kind === "folder") return [target.path];
  return target?.kind === "selection" ? target.folders : [];
}

export function contentBrowserDeleteListNames(options: {
  folderPaths?: readonly string[];
  assetNames?: readonly string[];
}): string[] {
  return [...(options.folderPaths ?? []), ...(options.assetNames ?? [])];
}

/** Every asset guid a confirm will remove, including files inside selected folders. */
export function contentBrowserDeletingGuids(options: {
  extraGuids: readonly string[];
  folderPaths: readonly string[];
  assets: ReadonlyArray<{ header: { guid: string }; path: string }>;
}): Set<string> {
  const guids = new Set(options.extraGuids);
  for (const folder of options.folderPaths) {
    const prefix = `${folder}/`;
    for (const asset of options.assets) {
      if (asset.path === folder || asset.path.startsWith(prefix)) {
        guids.add(asset.header.guid);
      }
    }
  }
  return guids;
}

export function lastSceneClassDeleteLines(
  assets: ReadonlyArray<{ header: { guid: string; type: string } }>,
  deletingGuids: ReadonlySet<string>,
): string[] {
  const lines: string[] = [];
  for (const type of ["Scene", "Class"] as const) {
    const ofType = assets.filter((asset) => asset.header.type === type);
    if (ofType.length === 0) continue;
    if (ofType.every((asset) => deletingGuids.has(asset.header.guid))) {
      lines.push(`This is the last ${type} in the project.`);
    }
  }
  return lines;
}

export function isRenameNameTaken(
  existingPaths: Iterable<string>,
  currentPath: string,
  newName: string,
): boolean {
  if (contentEntryNameError(newName)) return false;
  const newPath = renamedAssetPath(currentPath, newName);
  if (newPath === currentPath) return false;
  // A Code asset's `.ts` moves with it, so another file of that name is taken too.
  const source = isCodeAssetPath(newPath) ? codeSourcePathFor(newPath) : null;
  for (const existing of existingPaths) {
    if (existing === newPath || existing === source) return true;
  }
  return false;
}

/**
 * Content Browser Import sets `busy` before convert/embed. Always clear it
 * (and the progress overlay) so Import / New Asset cannot stay disabled.
 */
export async function runWithContentBrowserImportBusy(
  setBusy: (busy: boolean) => void,
  clearImportProgress: () => void,
  work: () => Promise<void>,
): Promise<void> {
  setBusy(true);
  try {
    await work();
  } finally {
    clearImportProgress();
    setBusy(false);
  }
}
