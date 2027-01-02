import { codeAssetReferences } from "./code-asset-references";
import { customEasingCurveClassId, findCodeNames, structFieldKey } from "@haptic/core";
import { assetRegistryPackageQuery, type QueryGraphNode } from "./asset-registry-queries";
import {
  areaEmissionTextureGuids,
  foliageBatchInfos,
  OVERLAY_BUTTON_MATERIAL_KEYS,
  parseSkyboxFaces,
  skyboxFaceGuids,
  UI_CONTROL_2D_CLASS_IDS,
  UI_CONTROL_2D_DISABLED_MATERIAL_KEY,
  UI_CONTROL_2D_VISUAL_PARTS,
  type SerializedScene,
  consoleCommandMetadataFromGraph,
  type ConsoleCommandMetadata,
  assetVariableGuidsFromGraph,
  ENGINE_DATA_TREE_ENTRY_STRUCT_ID,
  buildDataTreeIndex,
  carriesLoadingPolicy,
  isDataTreeAsset,
  isSoftLoading,
  materialParameterTextureGuidsFromGraph,
  normalizeMaterialInstanceOverrides,
  parseMapDefaultEntries,
  renderTargetAssetGuidsFromGraph,
  richTextCustomEffectNames,
  richTextImageGuids,
  softLoadingProperty,
  text2DCustomAppearModeClassId,
  type GraphClassMember,
  type SerializedGraph,
  CAMERA_SHAKE_ASSET_TYPE,
  cameraShakeCurveGuids,
  isAnimGraphAssetType,
  normalizeCameraShakePayload,
  CODE_ASSET_TYPE,
  normalizeAssetPackageQueries,
  type AssetPackageQuery,
} from "@haptic/core";
import {
  materialDependencies,
  materialInstanceDependencies,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  normalizeMaterialInstanceDocument,
} from "@haptic/shader-graph";
import { documentClassParentOf } from "@haptic/object-model";
import { holdsBlackboardValue, propertyFieldsForClassId } from "@haptic/behaviour-tree/catalog";
import { animationAssetGuids } from "./animation-payload";
import { blendSpaceAssetGuids, spriteBlendSpaceAssetGuids } from "./blend-space-payload";
import { audioAssetDependencies } from "./audio-payload";
import { dataAssetDependencies, dataGraphAssetDependencies, type DataDefinitionFieldsResolver } from "./data-asset-refs";
import { modelAssetGuids } from "./model-payload";
import { particleAssetDependencies } from "./particle-payload";
import { skeletonAssetGuids } from "./skeleton-payload";
import { skyboxCreatorAssetDependencies } from "./skybox-creator-payload";
import { parseSpriteAnimationPayload, spriteAnimationDependencyGuids } from "./sprite-animation-payload";
import { spriteValueAssetGuid, textureGuidOfSpriteId } from "./texture-sprite";

/** Header dependency metadata layout this engine writes and reads (`.hasset` headers, export catalogs). */
export const ASSET_DEPENDENCY_METADATA_VERSION = 1;

/** The nodes with a `NodePreloadSetting`. */
export type PreloadingNodeType = "actor.spawn" | "scene.change";

/** A node setting that says whether what is picked on one of the node's pins loads with the graph's owner. */
export interface NodePreloadSetting {
  /** The pin the Class or asset is picked on. */
  pin: string;
  /** The node property that holds the choice. */
  property: string;
}

/**
 * The nodes that let their user make a picked Class or asset Soft: Spawn Actor's **Preload Class** and Change Scene's
 * **Preload Scene**. On (any value but `false`, so a node that stores none preloads), the pick is a required
 * dependency of the graph's owner, so it is prepared before the node runs. Off, it is Soft (Load on Demand): shipped,
 * and loaded when the node runs.
 */
export const NODE_PRELOAD_SETTINGS: Readonly<Record<PreloadingNodeType, NodePreloadSetting>> = {
  "actor.spawn": { pin: "classId", property: "preloadClass" },
  "scene.change": { pin: "scene", property: "preloadScene" },
};

export function isPreloadingNodeType(nodeType: string): nodeType is PreloadingNodeType {
  return Object.hasOwn(NODE_PRELOAD_SETTINGS, nodeType);
}

/** Whether a node with these properties preloads what is picked on its `setting.pin`. */
export function nodePreloadsPick(setting: NodePreloadSetting, properties: Readonly<Record<string, unknown>>): boolean {
  return properties[setting.property] !== false;
}

export interface AssetDependencyMetadata {
  dependencyMetadataVersion: number;
  /** Every declared reference, including later gameplay and editor previews. */
  dependencies: string[];
  /** Only resources needed to prepare this consumer now. */
  requiredDependencies: string[];
  /** Those of `dependencies` that only the editor's preview of this asset draws, which no game holds for it. */
  previewDependencies?: string[];
  /** Typed Class identities can be resolved from a catalog when no GUID context was supplied. */
  classReferences?: string[];
  requiredClassReferences?: string[];
  consoleCommand?: ConsoleCommandMetadata;
  /** Class property keys required by synchronous graph consumers. */
  requiredVariableNames?: string[];
  /**
   * What the asset's Asset Registry nodes ask with literal arguments (`normalizeAssetPackageQueries`):
   * the export closure and Editor Play's catalog package every asset each one matches.
   */
  packageQueries?: AssetPackageQuery[];
}

export interface AssetDependencyClass {
  guid: string;
  classId: string;
  parentClassId?: string | null;
  members?: readonly GraphClassMember[];
  requiredVariableNames?: readonly string[];
  /** A Code class's name as its source declares it, by which other Code names it as a value. */
  codeClassName?: string;
}

export interface AssetDependencyPin {
  id: string;
  name: string;
  direction?: string;
  type: unknown;
  defaultValue?: unknown;
}

export interface AssetDependencyContext {
  /** Additional declared dynamic references. Unknown relationships remain deferred. */
  dependencies?: readonly string[];
  parentClass?: string | null;
  classes?: readonly AssetDependencyClass[];
  /** The project's Script Interfaces, which a Code class names by their names (`implements Interactable`). */
  scriptInterfaces?: ReadonlyArray<{ guid: string; name: string }>;
  /**
   * Leaves out a Code source's literal Asset References: what a stored Code header holds, as the registry indexes those
   * from the `.ts` as it is then (`codeHeaderWithSourceReferences`).
   */
  omitCodeAssetReferences?: boolean;
  definitionFields?: DataDefinitionFieldsResolver;
  /** A Blackboard's keys (`name` and `type`), by guid, which type the values a Behaviour Tree holds of them. */
  blackboardKeys?: (guid: string) => readonly unknown[] | undefined;
  /** Whether a text is the guid of a project asset, for a value whose type is not at hand. */
  isAsset?: (guid: string) => boolean;
  /** Authoring hosts supply their node catalog; no scripting dependency enters assets. */
  graphPins?: (type: string, properties: Record<string, unknown>) => readonly AssetDependencyPin[] | undefined;
}

type Row = Record<string, unknown>;
/** A record's key for a Structure or Data field row: its id, or an engine field's name (`structFieldKey`). */
function fieldKey(field: Record<string, unknown>): string {
  return structFieldKey({ id: typeof field.id === "string" ? field.id : undefined, name: String(field.name) });
}

const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : [];
const values = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** Nodes whose Material loads with their owner: the pass they add is drawn from it as soon as they run. */
const POST_PROCESS_REGISTER_NODES: ReadonlySet<string> = new Set(["scene.registerPostProcess", "scene-layer.registerPostProcess"]);
/** Nodes that read a Render Target or Render Target Texture asset synchronously, so it loads with their owner. */
const RENDER_TARGET_READ_NODES: ReadonlySet<string> = new Set(["render-target.getMode", "render-target.getTextureTarget"]);

// Asset pin ids of built-in nodes, for a graph read without pin snapshots.
// Dynamic pins use host schemas.
const BUILTIN_ASSET_PINS: Readonly<Record<string, string>> = {
  "literal.makeAsset": "in",
  "curveObject.getFloat": "curveAsset",
  "curveObject.getVector": "curveAsset",
  "curveObject.getColor": "curveAsset",
  // A Set or Get Global Parameter node needs its collection in the game.
  ...Object.fromEntries(["set", "get"].flatMap((action) => ["Float", "Vector", "Color"].map((kind) =>
    [`globalParameters.${action}${kind}Parameter`, "collection"]))),
  "timeline.fromAsset": "timelineAsset",
  "audio.playAttached": "asset",
  "audio.play2D": "asset",
  "audio.playAtLocation": "asset",
  "camera.playShake": "shake",
  "camera.playShakeOnSceneLayer": "shake",
  "camera.playWorldShake": "shake",
  "particles.spawnAtLocation": "system",
  "particles.spawnAttached": "system",
  "decals.spawn": "material",
  "audio.setChannelVolume": "channel",
  "scene.change": "scene",
  "scene-layer.create": "asset",
  "scene.registerPostProcess": "material",
  "scene.unregisterPostProcess": "material",
  "scene-layer.registerPostProcess": "material",
  "scene-layer.unregisterPostProcess": "material",
  "material.setMaterialInstance": "instance",
  "material.setTextureParameter": "value",
  "render-target.getMode": "target",
  "render-target.getTextureTarget": "texture",
  "render.convertToSprite": "texture",
  "render-target.setRenderTarget": "value",
};

/** What an asset that a component names is read as. A Skybox's faces and an area light's emission are Textures read another way. */
export type ComponentAssetUse =
  | "Model" | "Material" | "Texture" | "SkyboxFace" | "AreaEmission" | "Sprite" | "Tilemap" | "Water" | "RenderTarget" | "Font"
  | "SceneLayer" | "Audio" | "ParticleSystem" | "AnimationGraph" | "BehaviourTree" | "Code" | "SaveGame";

const WATER_FIELDS = { waterGuid: "Water", assetGuid: "Water" } as const;
/** The Disabled Material ships too: a script can switch a control off at any time. */
const UI_CONTROL_FIELDS: Readonly<Record<string, ComponentAssetUse>> = {
  ...Object.fromEntries(UI_CONTROL_2D_VISUAL_PARTS.flatMap((part) => [[`${part}MaterialGuid`, "Material"], [`${part}TextureGuid`, "Texture"]])),
  [UI_CONTROL_2D_DISABLED_MATERIAL_KEY]: "Material",
};

/**
 * The one table of the component properties that name an asset, and what each is read as: dependency metadata, the
 * viewports, Play and thumbnails all read it. Typed fields, never a recursive search for arbitrary strings resembling
 * GUIDs. A component whose assets sit deeper (`componentListedAssets`) has a row too. `sceneComponentAssetGuids` answers
 * in the order of the rows, which is the order the Scene viewport reads Materials in.
 */
const COMPONENT_ASSET_FIELDS: Readonly<Record<string, Readonly<Record<string, ComponentAssetUse>>>> = {
  MeshComponent: { assetGuid: "Model", materialGuid: "Material" },
  DynamicRuntimeMeshComponent: { materialGuid: "Material" },
  CableComponent: { materialGuid: "Material" },
  MirrorComponent: { materialGuid: "Material" },
  PortalComponent: { materialGuid: "Material" },
  DecalComponent: { materialGuid: "Material" },
  LandscapeComponent: { materialGuid: "Material" },
  FoliageComponent: {},
  SkyboxComponent: {},
  AreaRectLightComponent: { textureGuid: "AreaEmission" },
  RenderTargetCaptureComponent: { renderTargetGuid: "RenderTarget" },
  AudioComponent: { audioAssetGuid: "Audio", audioChannelGuid: "Audio", soundAttenuationGuid: "Audio" },
  ParticleComponent: { assetGuid: "ParticleSystem", particleSystemGuid: "ParticleSystem" },
  AnimationGraphComponent: { assetGuid: "AnimationGraph", graphGuid: "AnimationGraph" },
  BehaviourTreeComponent: { assetGuid: "BehaviourTree", treeGuid: "BehaviourTree", blackboardGuid: "BehaviourTree" },
  CodeComponent: { codeGuid: "Code" },
  SaveGameComponent: { definitionGuid: "SaveGame" },
  GlobalWaterVolumeComponent: WATER_FIELDS,
  WaterOceanComponent: WATER_FIELDS,
  WaterLakeComponent: WATER_FIELDS,
  WaterRiverComponent: WATER_FIELDS,
  WaterPuddleComponent: WATER_FIELDS,
  // The Scene Layer asset it shows; its Class source is added below as a Class.
  LayerComponent: { layerAssetGuid: "SceneLayer" },
  ...Object.fromEntries(UI_CONTROL_2D_CLASS_IDS.map((classId) => [classId, UI_CONTROL_FIELDS])),
  "2DJoystickComponent": { backgroundMaterialGuid: "Material", joystickMaterialGuid: "Material", backgroundTextureGuid: "Texture", joystickTextureGuid: "Texture" },
  "2DMaterialComponent": { materialGuid: "Material" },
  "2DTextureComponent": { textureGuid: "Texture", assetGuid: "Texture" },
  "2DPanelComponent": { textureGuid: "Texture", materialGuid: "Material" },
  // Every state's Material ships: a state can come at any time.
  "2DButtonComponent": Object.fromEntries(Object.values(OVERLAY_BUTTON_MATERIAL_KEYS).map((key) => [key, "Material"])),
  // Shipped whether the panel is enabled or not: a script can switch it on.
  "2DPostProcessingPanelComponent": { materialGuid: "Material" },
  "2DTextComponent": { fontAssetGuid: "Font", materialGuid: "Material" },
  "2DRichTextComponent": { fontAssetGuid: "Font", materialGuid: "Material", appearSoundAssetGuid: "Audio" },
  SpriteComponent: { assetGuid: "Sprite", materialGuid: "Material" },
  TilemapComponent: { assetGuid: "Tilemap", materialGuid: "Material" },
  Text3DComponent: { fontAssetGuid: "Font", materialGuid: "Material" },
};

type ComponentAsset = readonly [use: ComponentAssetUse, guid: string];

/** The assets a component names below its own fields: a Skybox's faces, a Foliage's strokes, a Rich Text's images, and the Texture of a Sprite made from one. */
function componentListedAssets(classId: string, properties: Row): ComponentAsset[] {
  switch (classId) {
    case "SkyboxComponent": return skyboxFaceGuids(parseSkyboxFaces(properties.faces)).map((guid) => ["SkyboxFace", guid]);
    case "FoliageComponent": return foliageBatchInfos(properties).flatMap(({ modelGuid, materialGuid }): ComponentAsset[] =>
      [["Model", modelGuid], ...(materialGuid ? [["Material", materialGuid] as const] : [])]);
    case "2DRichTextComponent": return typeof properties.text === "string" ? richTextImageGuids(properties.text).map((guid) => ["Texture", guid]) : [];
    case "SpriteComponent": {
      const texture = textureGuidOfSpriteId(properties.assetGuid);
      return texture ? [["Texture", texture]] : [];
    }
    default: return [];
  }
}

/**
 * The distinct assets the components of `scene` name, by use, in one pass: a Rich Text or a Foliage is parsed once
 * whatever the number of uses asked for. Each use lists its assets by component class in the table's order, then as
 * the actors list them; a use nothing names is absent.
 */
export function sceneComponentAssets(scene: Pick<SerializedScene, "actors"> | null | undefined): ReadonlyMap<ComponentAssetUse, ReadonlySet<string>> {
  const byClass = new Map<string, Row[]>();
  for (const actor of scene?.actors ?? []) for (const { classId, properties } of actor.components) {
    const known = byClass.get(classId);
    if (known) known.push(properties);
    else byClass.set(classId, [properties]);
  }
  const assets = new Map<ComponentAssetUse, Set<string>>();
  const add = (use: ComponentAssetUse, guid: string) => {
    const known = assets.get(use);
    if (known) known.add(guid);
    else assets.set(use, new Set([guid]));
  };
  for (const [classId, fields] of Object.entries(COMPONENT_ASSET_FIELDS)) for (const properties of byClass.get(classId) ?? []) {
    for (const [field, use] of Object.entries(fields)) {
      const guid = properties[field];
      if (typeof guid === "string" && guid) add(use, guid);
    }
    for (const [use, guid] of componentListedAssets(classId, properties)) add(use, guid);
  }
  return assets;
}

/** The assets `sceneComponentAssets` gives for one `use`. A caller that needs several uses takes them from one pass. */
export const sceneComponentAssetGuids = (scene: Pick<SerializedScene, "actors"> | null | undefined, use: ComponentAssetUse): string[] =>
  [...sceneComponentAssets(scene).get(use) ?? []];

const fieldIdentity = (field: Row): string => String(field.id);

/** Copy each stored field's Loading from the declaration with the same identity, when it still exists. */
function declaredLoading(stored: Row[], declared: readonly unknown[] | undefined): Row[] {
  if (!declared) return stored;
  const current = new Map(declared.map(field => [fieldIdentity(row(field)), row(field)] as const));
  return stored.map(field => {
    const live = current.get(fieldIdentity(field));
    if (!live) return field;
    const next: Row = { ...field };
    delete next.loading;
    return { ...next, ...softLoadingProperty(live) };
  });
}

/**
 * What the Project Settings Scene Layer post-processing passes ship and Play loads at start: each enabled pass's
 * Material and the Textures its parameter overrides name, in pass order, once each. A disabled pass ships nothing,
 * as a disabled Scene pass does (`collectAssetDependencyMetadata`); a script can still add its Material at run time
 * through Register Scene Layer Post-Processing, whose node names it.
 */
export function sceneLayerPostProcessAssetGuids(stack: unknown): string[] {
  const guids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim() && !value.startsWith("engine:")) guids.add(value);
  };
  for (const pass of rows(stack)) {
    if (pass.enabled === false) continue;
    add(pass.materialGuid);
    for (const parameter of Object.values(row(pass.parameters))) {
      const spec = row(parameter);
      if (spec.kind === "texture") add(spec.textureAssetGuid);
    }
  }
  return [...guids];
}

/** Calls `visit` with each text in `value`, at any depth. */
function forEachText(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") visit(value);
  else if (typeof value === "object" && value !== null) {
    // Tile cells and Landscape heights are long lists of numbers.
    if (Array.isArray(value) && typeof value[0] === "number") return;
    for (const entry of Array.isArray(value) ? value : Object.values(value)) forEachText(entry, visit);
  }
}

/**
 * Collect both graphs in the same pass. Required wins when a GUID occurs in both
 * roles: e.g. a visible mesh and a prefab variable may reference the same model.
 */
export function collectAssetDependencyMetadata(assetType: string, payload: Row, context: AssetDependencyContext = {}): AssetDependencyMetadata {
  const all = new Set<string>();
  const required = new Set<string>();
  const requiredVariableNames = new Set<string>();
  const classReferences = new Set<string>();
  const requiredClassReferences = new Set<string>();
  const packageQueries: AssetPackageQuery[] = [];
  const add = (value: unknown, needed = true): void => {
    if (typeof value !== "string" || !value.trim() || value.startsWith("engine:")) return;
    // A Sprite made from a Texture, which Keep Simulation Changes can store, needs that Texture.
    const guid = spriteValueAssetGuid(value.trim());
    all.add(guid);
    if (needed) required.add(guid);
  };
  const addMany = (entries: readonly unknown[], needed = true): void => entries.forEach(value => add(value, needed));
  /** The Models the editor previews this asset on. */
  const previews: unknown[] = [];
  const classes = context.classes ?? [];
  const classMap = new Map(classes.flatMap(entry => [[entry.guid, entry], [entry.classId, entry]] as const));
  const addClass = (id: unknown, needed = true): void => {
    if (typeof id !== "string" || !id.trim()) return;
    id = id.trim();
    classReferences.add(id as string);
    // The class of one Scene, Scene Layer, Timeline or clip comes with the object, so a Cast to it or a Call on it needs
    // nothing: whatever loads the object ships it.
    if (documentClassParentOf(id as string)) return;
    if (needed) requiredClassReferences.add(id as string);
    const entry = classMap.get(id as string);
    if (entry) add(entry.guid, needed);
  };

  // Members a Class inherits through `context.parentClass`, read once for every `variables.get` node.
  let inheritedMembers: Row[] | undefined;
  const inheritedMemberRows = (): Row[] => {
    if (inheritedMembers) return inheritedMembers;
    const inherited: Row[] = [];
    const visited = new Set<string>();
    let parent = context.parentClass;
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      const definition = classMap.get(parent);
      inherited.push(...(definition?.members ?? []).map(member => member as unknown as Row));
      parent = definition?.parentClassId;
    }
    inheritedMembers = inherited;
    return inherited;
  };

  const typeValue = (type: unknown, value: unknown, needed = false, seen = new Set<string>(), schemaNeeded = true): void => {
    const spec = row(type);
    // A declaring slot (`memberType`) may require its own reference on top of what the consumer asks for; a pin's
    // type declares nothing, so a pin's value follows `needed` alone.
    if (spec.kind === "assetRef") add(value, needed || spec.loading === "hard");
    else if (spec.kind === "classRef") { addClass(spec.classId, false); addClass(value, needed || spec.loading === "hard"); }
    else if (spec.kind === "objectRef") addClass(spec.classId, false);
    else if (spec.kind === "enumRef" || spec.kind === "structRef") {
      add(spec.guid, schemaNeeded);
      // Reading the entry needs its tree, and the type has no Loading to choose.
      if (spec.kind === "structRef" && spec.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) add(row(value).Tree);
      else if (spec.kind === "structRef" && spec.guid === "engine:InputType") add(row(value).Asset, needed);
      else if (spec.kind === "structRef" && spec.guid === "engine:InputBinding") add(row(row(value).Input).Asset, needed);
      else if (spec.kind === "structRef" && typeof spec.guid === "string" && !seen.has(spec.guid)) {
        const next = new Set(seen).add(spec.guid);
        for (const field of context.definitionFields?.(spec.guid) ?? []) {
          const descriptor = row(field);
          memberValue(descriptor, row(value)[fieldKey(descriptor)], needed, next, schemaNeeded);
        }
      }
    } else if (spec.kind === "array") {
      typeValue(spec.element, undefined, needed, seen, schemaNeeded);
      values(value).forEach(entry => typeValue(spec.element, entry, needed, seen, schemaNeeded));
    } else if (spec.kind === "map") {
      typeValue(spec.key, undefined, needed, seen, schemaNeeded);
      typeValue(spec.value, undefined, needed, seen, schemaNeeded);
      for (const entry of parseMapDefaultEntries(value)) {
        typeValue(spec.key, entry.key, needed, seen, schemaNeeded);
        typeValue(spec.value, entry.value, needed, seen, schemaNeeded);
      }
    }
  };
  const memberType = (member: Row, key = false): Row => {
    const type = member[key ? "keyTypeId" : "typeId"];
    const id = member[key ? "keyTypeClassId" : "typeClassId"];
    // Loading policy belongs to the asset/Class slot, never to a record nested inside it: Hard unless declared Soft.
    const loading = { loading: isSoftLoading(member) ? "soft" : "hard" };
    return type === "asset" ? { kind: "assetRef", assetType: id, ...loading }
      : type === "class" ? { kind: "classRef", classId: id, ...loading }
        : type === "object" ? { kind: "objectRef", classId: id }
          : type === "struct" ? { kind: "structRef", guid: id }
            : type === "enum" ? { kind: "enumRef", guid: id } : { kind: type };
  };
  const memberValue = (member: Row, value: unknown, needed = false, seen?: Set<string>, schemaNeeded = true): void => {
    const type = memberType(member);
    typeValue(member.container === "array" ? { kind: "array", element: type }
      : member.container === "map" ? { kind: "map", key: memberType(member, true), value: type } : type, value, needed, seen, schemaNeeded);
    for (const field of rows(member.fields)) memberValue(field, row(value)[fieldKey(field)], needed, seen, schemaNeeded);
    for (const field of rows(member.keyFields)) memberValue(field, undefined, false, seen, schemaNeeded);
    for (const pin of rows(member.pins)) typeValue(memberType(pin), undefined, false);
    add(member.assetGuid, false);
    add(row(member.implementsInterface).assetGuid, false);
    addClass(row(member.overrides).classId, false);
  };
  // A Blackboard key has no Loading to choose, so a value of it loads with its holder, as an unmarked variable's does.
  const keyValue = (key: Row, value: unknown): void => typeValue({ ...row(key.type), loading: "hard" }, value);
  // Engine properties are keyed by `propertyKey` in `properties`. A placed actor's, a component's or a child Class's
  // values of Class variables are keyed by member id in `variables`; a switcher entry's spawn defaults and a Behaviour
  // Tree node's properties (no `variables` passed) still name them.
  const instanceProperties = (classId: unknown, properties: Row, variables?: Row): void => {
    if (typeof classId !== "string") return;
    const visited = new Set<string>();
    const lineage: AssetDependencyClass[] = [];
    const requiredKeys = new Set<string>();
    let current: string | null | undefined = classId;
    while (current && !visited.has(current)) {
      visited.add(current);
      const definition = classMap.get(current);
      if (!definition) break;
      lineage.push(definition);
      for (const key of definition.requiredVariableNames ?? []) requiredKeys.add(key);
      current = definition.parentClassId;
    }
    for (const definition of lineage) for (const member of definition.members ?? []) if (member.kind === "variable" && !member.functionId) {
      const key = member.propertyKey ?? member.name;
      const store = !member.propertyKey && variables ? variables : properties;
      const storeKey = !member.propertyKey && variables ? member.id : key;
      memberValue(member as unknown as Row, Object.hasOwn(store, storeKey) ? store[storeKey] : member.defaultValue,
        requiredKeys.has(key) || requiredKeys.has(member.name));
    }
  };
  const materialParameters = (parameters: unknown, needed = true): void => {
    for (const parameter of Object.values(row(parameters))) {
      const spec = row(parameter);
      if (spec.type === "texture" || spec.kind === "texture") add(spec.textureAssetGuid ?? spec.value ?? spec.textureGuid, needed);
    }
  };
  // A Scene Layer Actor Switcher creates the entry it switches to at once, so every entry's Class loads with its owner.
  const switcherEntries = (properties: Row): void => {
    for (const entry of values(properties.sceneLayerActors)) {
      addClass(typeof entry === "string" ? entry : row(entry).classId);
      instanceProperties(row(entry).classId, row(row(entry).defaults), row(row(entry).variables));
    }
  };
  const components = (entries: unknown): void => {
    for (const component of rows(entries)) {
      addClass(component.classId);
      const properties = row(component.properties);
      const classId = String(component.classId);
      instanceProperties(component.classId, properties, row(component.variables));
      const lineage = new Set<string>();
      let current: string | null | undefined = classId;
      while (current && !lineage.has(current)) {
        lineage.add(current);
        for (const field of Object.keys(COMPONENT_ASSET_FIELDS[current] ?? {})) add(properties[field]);
        current = classMap.get(current)?.parentClassId;
      }
      // A Virtualized List or Grid creates its item Class as it lays out, so it loads with its owner.
      if (lineage.has("2DVirtualizedListComponent") || lineage.has("2DVirtualizedGridComponent")) addClass(properties.itemClassId);
      // A Layer Component spawns its Scene Layer Actor Class with its owner.
      if (lineage.has("LayerComponent")) addClass(properties.layerActorClassId);
      materialParameters(properties.materialParameters);
      materialParameters(properties.parameterOverrides);
      // Scene-owned private values follow only the current assignment. Stale
      // overrides must not pull an unrelated material or texture into startup.
      const materialInstance = normalizeMaterialInstanceOverrides(component.materialInstance);
      if (materialInstance && materialInstance.materialGuid === properties.materialGuid) {
        materialParameters(materialInstance.parameters);
      }
      for (const guid of Object.values(row(properties.materialSlotOverrides))) add(guid);
      for (const slot of rows(properties.materialSlots)) add(slot.materialGuid);
      if (lineage.has("SceneStreamingComponent")) add(properties.sceneGuid, false);
      for (const [, guid] of componentListedAssets(classId, properties)) add(guid);
      if (classId === "2DTextComponent" && typeof properties.text === "string") addMany(richTextImageGuids(properties.text));
      if (classId === "2DRichTextComponent") {
        // Custom Appear Modes are chosen from the project's Classes; an `[fx]` tag is typed, so its name stays a soft reference.
        for (const mode of Array.isArray(properties.appearModes) ? properties.appearModes as unknown[] : []) {
          addClass(text2DCustomAppearModeClassId(mode) ?? undefined);
        }
        if (typeof properties.text === "string") for (const name of richTextCustomEffectNames(properties.text)) addClass(name, false);
      }
    }
  };
  // A Timeline key sets its asset while the clip plays, so it loads with its owner (a muted track sets nothing).
  const timelineTracks = (tracks: unknown): void => {
    for (const track of rows(tracks)) {
      if (track.valueType !== "asset") continue;
      for (const key of rows(track.keys)) add(key.Value, track.muted !== true);
    }
  };
  // An event key's values follow the types of its track's inputs, as a Call's pin literals do.
  const timelineEventTracks = (tracks: unknown): void => {
    for (const track of rows(tracks)) {
      const inputs = rows(track.inputs);
      for (const key of rows(track.keys)) for (const input of inputs) memberValue(input, row(key.values)[String(input.name)], true);
    }
  };
  const graph = (input: unknown): void => {
    const source = row(input);
    const serialized = source as unknown as SerializedGraph;
    addMany(assetVariableGuidsFromGraph(serialized), false);
    addMany(materialParameterTextureGuidsFromGraph({ ...serialized, nodes: serialized.nodes ?? [] }), false);
    addMany(renderTargetAssetGuidsFromGraph({ ...serialized, nodes: serialized.nodes ?? [] }), false);
    addMany(dataGraphAssetDependencies(source, classes, context.definitionFields), false);
    for (const member of rows(source.members)) {
      memberValue(member, member.defaultValue);
      // Overrides of a Hard property on placed actors and prefab components stay required.
      if (member.kind === "variable" && !member.functionId && !isSoftLoading(member) && carriesLoadingPolicy(member)) {
        requiredVariableNames.add(String(member.propertyKey ?? member.name));
      }
    }
    let variableCandidates: Row[] | undefined;
    for (const slice of [source, ...Object.values(row(source.functionGraphs)).map(row)]) {
      const nodes = rows(slice.nodes).map(node => {
        const data = row(node.data);
        const properties = row(data.properties ?? node.properties ?? data);
        const nodeType = String(data.__nodeType ?? node.type ?? node.typeId);
        const pins = context.graphPins?.(nodeType, properties) ?? rows(data.__pins ?? data.pins) as unknown as AssetDependencyPin[];
        return { node, properties, nodeType, pins };
      });
      const requiredNodes = new Set<string>();
      const byId = new Map(nodes.map(node => [String(node.node.id), node]));
      // Edges by target node, in edge order, built when the first input node asks.
      let incomingByTarget: Map<string, Row[]> | undefined;
      const incomingEdges = (id: string): readonly Row[] => {
        if (!incomingByTarget) {
          incomingByTarget = new Map();
          for (const edge of rows(slice.edges)) {
            const target = edge.target ?? edge.targetNodeId;
            if (typeof target !== "string") continue;
            const list = incomingByTarget.get(target);
            if (list) list.push(edge);
            else incomingByTarget.set(target, [edge]);
          }
        }
        return incomingByTarget.get(id) ?? [];
      };
      const queryNode = (id: string): QueryGraphNode | undefined => {
        const entry = byId.get(id);
        return entry ? { id, nodeType: entry.nodeType, properties: entry.properties } : undefined;
      };
      const edgeInto = (id: string, pinId: string): Row | undefined =>
        incomingEdges(id).find(edge => String(edge.targetHandle ?? edge.targetPinId ?? "") === pinId);
      const querySlice = {
        wired: (id: string, pinId: string) => edgeInto(id, pinId) !== undefined,
        source: (id: string, pinId: string) => {
          const edge = edgeInto(id, pinId);
          return edge ? queryNode(String(edge.source ?? edge.sourceNodeId)) : undefined;
        },
      };
      for (const entry of nodes) if (entry.nodeType.startsWith("assetRegistry.")) {
        const query = assetRegistryPackageQuery(querySlice, queryNode(String(entry.node.id))!);
        if (query) packageQueries.push(query);
      }
      const requireInputs = (id: string): void => {
        if (requiredNodes.has(id)) return;
        requiredNodes.add(id);
        for (const edge of incomingEdges(id)) {
          const handle = String(edge.targetHandle ?? edge.targetPinId ?? "");
          const pin = byId.get(id)?.pins.find(pin => pin.id === handle || pin.name === handle);
          if (row(pin?.type).kind === "exec" || /^exec/i.test(handle)) continue;
          requireInputs(String(edge.source ?? edge.sourceNodeId));
        }
      };
      for (const entry of nodes) if (entry.nodeType.startsWith("input.") ||
        ["data.readEntry", "data.readUnknownEntry", "data.getChildren", "data.getDescendants", "data.getParent"].includes(entry.nodeType) ||
        // Get <Type> Curve Object reads the asset synchronously, so its Curve Asset loads with the owner.
        entry.nodeType.startsWith("curveObject.get") ||
        // Play Camera Shake reads its Camera Shake (and the shake's curves) from the session catalog.
        ["camera.playShake", "camera.playShakeOnSceneLayer", "camera.playWorldShake"].includes(entry.nodeType) ||
        // Set and Get Global Parameter resolve their collection from the session catalog the owner loads with.
        entry.nodeType.startsWith("globalParameters.") ||
        // Get Render Target Mode and Get Texture Target read the asset's settings at once, from the assets loaded.
        RENDER_TARGET_READ_NODES.has(entry.nodeType) ||
        // Register Scene (Layer) Post-Processing attaches its Material at once: the renderer compiles the pass from
        // the Material's document, which nothing else loads when no Scene or Project Setting names it.
        POST_PROCESS_REGISTER_NODES.has(entry.nodeType)) requireInputs(String(entry.node.id));
      for (const { node, properties, nodeType, pins } of nodes) {
        const needed = requiredNodes.has(String(node.id));
        const schemaNeeded = nodeType !== "data.readEntryAsync";
        // An asset or Class picked on an input pin, at any depth of its literal, always loads with the owner (any
        // node type, wired or not). The exceptions are the user's explicit Soft (Load on Demand) choices for one pin:
        // Spawn Actor's Class with Preload Class off and Change Scene's Scene with Preload Scene off.
        const preload = isPreloadingNodeType(nodeType) ? NODE_PRELOAD_SETTINGS[nodeType] : null;
        // `null` for every other node: a pin stored by name has no id, which must not pass for the on-demand one.
        const softPin = preload && !nodePreloadsPick(preload, properties) ? preload.pin : null;
        const literalNeeded = (pinId: string): boolean => needed || pinId !== softPin;
        for (const pin of pins) {
          if (pin.direction === "out") {
            typeValue(pin.type, undefined, needed, undefined, schemaNeeded);
            continue;
          }
          // Authored literals live only under `default:<pinId>`, where compile reads them.
          const explicit = properties[`default:${pin.id}`];
          const value = explicit === undefined ? pin.defaultValue : explicit;
          typeValue(pin.type, value, literalNeeded(pin.id), undefined, schemaNeeded);
        }
        if (!pins.length) {
          const pinId = BUILTIN_ASSET_PINS[nodeType];
          if (pinId) add(properties[`default:${pinId}`], literalNeeded(pinId));
          if (nodeType === "literal.makeClass") addClass(properties["default:in"], literalNeeded("in"));
        }
        if (nodeType.startsWith("data.")) {
          add(properties["default:tree"], literalNeeded("tree"));
          add(properties.definitionGuid, schemaNeeded);
          add(properties["default:definition"], schemaNeeded);
          for (const field of rows(properties.dataSchema)) memberValue(field, undefined, false, undefined, schemaNeeded);
        }
        if (nodeType === "variables.get" && needed) {
          variableCandidates ??= [...rows(source.members), ...inheritedMemberRows()];
          const member = variableCandidates.find(member =>
            (properties.memberId !== undefined && member.id === properties.memberId) ||
            (properties.propertyKey !== undefined && (member.propertyKey ?? member.name) === properties.propertyKey) ||
            (properties.variableName !== undefined && member.name === properties.variableName));
          const key = properties.propertyKey ?? member?.propertyKey ?? properties.variableName ?? member?.name;
          if (typeof key === "string" && key) requiredVariableNames.add(key);
          if (member) memberValue(member, member.defaultValue, true);
        }
        // Native input structures remain typed even when old graphs lack pin snapshots.
        for (const [key, value] of Object.entries(properties)) {
          const input = row(value);
          const inputNeeded = key.startsWith("default:") ? literalNeeded(key.slice("default:".length)) : needed;
          if (typeof input.Name === "string" && typeof input.Asset === "string") add(input.Asset, inputNeeded);
          if (typeof row(input.Input).Asset === "string") add(row(input.Input).Asset, inputNeeded);
        }
        for (const key of ["classId", "classRef", "actorClass", "componentClass"]) {
          const literal = properties[`default:${key}`];
          if (literal !== undefined) addClass(literal, literalNeeded(key));
          else addClass(properties[key], nodeType === "functions.call");
        }
        // Create Object (`object.create`) runs at once, so the Class picked on it loads with the owner even when wired.
        if (nodeType === "object.create") addClass(properties["default:class"], true);
        // Create <Name> Timeline Clip answers at once, so its clip asset loads with the owner.
        if (nodeType === "timeline.createClip") add(properties.timelineClipDocument, true);
        // A Global Event's nodes name it by guid; they compile to that guid, so it never loads with the owner.
        if (nodeType === "globalEvent.call" || nodeType === "globalEvent.event") add(properties.globalEventGuid, false);
      }
    }
  };

  addMany(audioAssetDependencies(assetType, payload));
  addMany(particleAssetDependencies(assetType, payload));
  if (assetType === "Material" || assetType === "MaterialFunction") {
    const document = assetType === "MaterialFunction" ? normalizeMaterialFunctionDocument(payload) : normalizeMaterialDocument(payload);
    const refs = materialDependencies(document);
    addMany(refs.textures); addMany(refs.functions); previews.push(...refs.meshes); addMany(refs.globalParameterCollections);
  } else if (assetType === "MaterialInstance") addMany(materialInstanceDependencies(normalizeMaterialInstanceDocument(payload)).all);
  else if (assetType === "Model") addMany(modelAssetGuids(payload));
  // Its Model is only the one its editor shows. A game reads its sockets, off the Models that are on it.
  else if (assetType === "Skeleton") previews.push(...skeletonAssetGuids(payload));
  else if (assetType === "Animation") addMany(animationAssetGuids(payload));
  else if (assetType === "SpriteBlendSpace") addMany(spriteBlendSpaceAssetGuids(payload));
  else if (assetType === "BlendSpace") {
    addMany(blendSpaceAssetGuids(payload));
    previews.push(payload.previewModelGuid);
  }
  else if (assetType === "SpriteAnimation") addMany(spriteAnimationDependencyGuids(parseSpriteAnimationPayload(payload)));
  else if (assetType === "Sprite" || assetType === "Tileset") add(payload.textureGuid);
  else if (assetType === "Tilemap") { for (const tileset of rows(payload.tilesets)) add(tileset.guid); }
  else if (assetType === "Font") addMany(values(payload.fallbackGuids));
  else if (assetType === "Water") add(payload.materialGuid);
  // A shake needs its curves to play as authored.
  else if (assetType === CAMERA_SHAKE_ASSET_TYPE) addMany(cameraShakeCurveGuids(normalizeCameraShakePayload(payload)));
  else if (assetType === "RenderTargetTexture") add(payload.renderTargetGuid);
  else if (assetType === "SkyboxCreator") addMany(skyboxCreatorAssetDependencies(assetType, payload), false);
  else if (["DataDefinition", "DataTree", "Structure", "Enum"].includes(assetType)) {
    // Data values describe available assets, not automatically instantiated consumers.
    addMany(dataAssetDependencies(assetType, payload, classes, context.definitionFields), false);
    for (const field of rows(payload.fields)) memberValue(field, field.defaultValue);
    if (assetType === "DataTree") {
      add(payload.defaultDefinitionGuid);
      const hierarchy = isDataTreeAsset(payload) ? buildDataTreeIndex(payload).index : null;
      for (const entry of rows(payload.entries)) {
        add(entry.definitionGuid);
        const definition = typeof entry.definitionGuid === "string" ? entry.definitionGuid : hierarchy?.effectiveDefinitionById.get(String(entry.id));
        const declared = definition ? context.definitionFields?.(definition) : undefined;
        const stored = Array.isArray(entry.schema);
        // Only the field's current declaration decides Loading; an entry's snapshot may predate it.
        // Without a snapshot the Definition's fields type the values, as for reference tracking, and
        // their nested schemas stay references (`schemaNeeded` false).
        for (const field of stored ? declaredLoading(rows(entry.schema), declared) : rows(declared)) {
          memberValue(field, row(entry.values)[fieldKey(field)], false, undefined, stored);
        }
      }
    }
  } else if (assetType === "Scene" || assetType === "SceneLayer") {
    const settings = row(payload.settings);
    // A Texture kept while the scene lights from its Skybox (or nothing) ships nowhere.
    add(settings.environmentTextureGuid, settings.environmentSource !== "none" && settings.environmentSource !== "skybox");
    // Without a switch of its own the Scene follows the project's, which a header does not know: its document tells (`sceneLut`).
    const grading = row(row(settings.effectsOverrides).colorGrading);
    add(grading.lutTextureGuid, grading.enabled === true);
    for (const pass of rows(settings.postProcessStack)) { add(pass.materialGuid, pass.enabled !== false); materialParameters(pass.parameters, pass.enabled !== false); }
    for (const layer of rows(settings.sceneLayers)) add(layer.assetGuid, layer.enabled !== false);
    for (const group of rows(settings.foliageGroups)) for (const model of rows(group.models)) { add(model.modelGuid, false); add(model.materialGuid, false); }
    for (const actor of rows(payload.actors)) {
      addClass(actor.classId);
      // Prefab components are baked into the actor, so the Prefab is editor-only.
      add(actor.prefabGuid, false);
      instanceProperties(actor.classId, row(actor.properties), row(actor.variables));
      switcherEntries(row(actor.properties));
      components(actor.components);
    }
    for (const clip of rows(payload.timelineClips)) {
      // A clip's Timeline Asset ships with the game but loads nothing: the clip is in this document.
      add(clip.timelineAsset, false);
      for (const object of rows(clip.objects)) timelineTracks(object.tracks);
      timelineEventTracks(clip.eventTracks);
    }
    // The SceneScript / SceneLayerScript references assets like a Class graph.
    if (payload.script) graph(payload.script);
  } else if (assetType === "TimelineClip2D" || assetType === "TimelineClip3D") {
    // Its Timeline Asset and the proxies' Classes ship with it; the Editor Preview's Models,
    // Materials and Textures are editor-only and never become dependencies.
    add(payload.timelineAsset, false);
    for (const proxy of rows(payload.proxies)) {
      addClass(proxy.classId, false);
      timelineTracks(proxy.tracks);
    }
    timelineEventTracks(payload.eventTracks);
  } else if (assetType === "Class") {
    addClass(context.parentClass);
    // A Scene Layer Actor Switcher Class's own entries, from its Actor Defaults.
    switcherEntries(row(row(payload.actorDefaults).properties));
    // Its own defaults for the variables it inherits.
    if (payload.classDefaults) instanceProperties(context.parentClass, {}, row(payload.classDefaults));
    components(payload.components);
    graph(payload);
    addMany(areaEmissionTextureGuids(payload), false);
  } else if (assetType === CODE_ASSET_TYPE) {
    // A Code class extends its parent, needs every asset its source loads by a literal Asset Reference
    // (`Engine.Assets.loadAsset("<path>#<guid>")`), which it resolves without waiting, and refers to the Global Events
    // its source calls or binds by one. Its defaults are plain values.
    addClass(context.parentClass);
    if (typeof payload.source === "string") {
      if (!context.omitCodeAssetReferences) for (const reference of codeAssetReferences(payload.source)) add(reference.guid, reference.required);
      // A project class named as a value (`Engine.Actor.spawnActor(Minion)`): the Code compile binds a name one class
      // has (a Code class's declared name, a graph Class's id) to that class, which the class needs as a loadAsset does.
      const byName = new Map<string, string[]>();
      for (const entry of classes) {
        for (const name of new Set([entry.codeClassName ?? entry.classId])) byName.set(name, [...byName.get(name) ?? [], entry.classId]);
      }
      // A Script Interface it names (`implements Interactable`, `Engine.Interfaces.call(other, Interactable, …)`), by its
      // name with underscores for other characters, as a graph Class lists the interfaces it implements.
      const interfaces = new Map<string, string[]>();
      for (const iface of context.scriptInterfaces ?? []) {
        const name = iface.name.replace(/[^A-Za-z0-9_$]+/g, "_");
        interfaces.set(name, [...interfaces.get(name) ?? [], iface.guid]);
      }
      for (const name of findCodeNames(payload.source)) {
        const ids = byName.get(name);
        if (ids?.length === 1) addClass(ids[0]);
        const guids = interfaces.get(name);
        if (guids?.length === 1 && !ids) add(guids[0], false);
      }
    }
  } else if (assetType === "Prefab") {
    components(payload.components);
    addMany(areaEmissionTextureGuids(payload), false);
  } else if (isAnimGraphAssetType(assetType)) {
    add(payload.skeletonGuid);
    previews.push(payload.previewModelGuid);
    // Each state's graph: its players' clips, and the data nodes feeding them.
    const poseGraph = (value: unknown): void => {
      for (const node of rows(row(value).nodes)) {
        if (/^anim\.(?:pose|frame)\./.test(String(node.type))) add(row(node.data).assetGuid);
      }
      graph(value);
    };
    const machine = row(payload.stateMachine);
    for (const state of rows(machine.states)) poseGraph(state.stateGraph);
    for (const transition of rows(machine.transitions)) graph(transition.ruleGraph);
    graph(payload.animationObject);
    for (const variable of rows(payload.variables)) memberValue(variable, variable.defaultValue);
  } else if (assetType === "BehaviourTree") {
    add(payload.blackboardGuid);
    const keys = typeof payload.blackboardGuid === "string" ? rows(context.blackboardKeys?.(payload.blackboardGuid)) : [];
    for (const node of rows(payload.nodes)) for (const entry of [node, ...rows(node.decorators), ...rows(node.services)]) {
      const properties = row(entry.properties);
      addClass(entry.classId); instanceProperties(entry.classId, properties);
      // A built-in node's assets (Play Animation's clip, Play Sound's Audio) are authored on the tree and played the
      // moment the node runs, so they load with the tree, as an Animation Graph's clips do.
      if (typeof entry.classId === "string") {
        for (const field of propertyFieldsForClassId(entry.classId, properties)) if (field.kind === "asset") add(properties[field.key]);
        if (holdsBlackboardValue(entry.classId)) {
          const key = keys.find(({ name }) => name === properties.key);
          if (key) keyValue(key, properties.value);
          // Save All can write the tree before the Blackboard that gained the key. A text that is a project Class or
          // asset then counts as one: one too many only ships and loads more, one too few breaks the game.
          else forEachText(properties.value, text => {
            if (classMap.has(text)) addClass(text);
            else if (context.isAsset?.(text)) add(text);
          });
        }
      }
    }
  } else if (assetType === "Blackboard") for (const key of rows(payload.keys)) keyValue(key, key.defaultValue);
  else if (assetType === "SaveGame") {
    // Asset and Class values sit in single values, Array items, and Map keys and values.
    const savedReferences = (type: unknown, keyType: unknown, container: unknown, value: unknown, structs: readonly [value: unknown, key: unknown]) => {
      const entries = container === "map" ? rows(value) : undefined;
      const values = entries ? entries.map(entry => entry.value) : container === "array" && Array.isArray(value) ? value : [value];
      for (const [kind, struct, list] of [[type, structs[0], values], [keyType, structs[1], entries?.map(entry => entry.key) ?? []]] as const) {
        if (kind === "asset") addMany(list, false);
        // A Data Tree Entry names its tree as an asset value names its asset.
        else if (kind === "struct" && struct === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) addMany(list.map(entry => row(entry).Tree), false);
        else if (kind === "class") for (const id of list) addClass(id, false);
      }
    };
    for (const field of rows(payload.fields)) {
      savedReferences(field.type, field.keyType, field.container, field.defaultValue, [field.structId, field.keyStructId]);
      // Its Enum and Structure types: their members and fields name the values it stores.
      for (const type of [field.enumId, field.structId, field.keyEnumId, field.keyStructId]) add(type, false);
    }
    // A linked Save Game's fields and defaults come from its Data Definition; overrides take that field's type.
    if (typeof payload.dataDefinitionId === "string") {
      add(payload.dataDefinitionId);
      const overrides = row(payload.defaults);
      for (const declared of context.definitionFields?.(payload.dataDefinitionId) ?? []) {
        const field = row(declared);
        if (typeof field.id === "string" && Object.hasOwn(overrides, field.id)) savedReferences(field.typeId, field.keyTypeId, field.container, overrides[field.id], [field.typeClassId, field.keyTypeClassId]);
      }
    }
  }
  else if (assetType === "ScriptInterface") for (const method of rows(payload.methods)) for (const pin of rows(method.pins)) typeValue(memberType(pin), undefined, false);
  else if (assetType === "GlobalEvent") for (const field of rows(payload.fields)) typeValue(memberType(field), undefined, false);
  else if (assetType === "PluginSettings") for (const dependency of rows(payload.pluginDependencies)) add(dependency.guid);
  // A custom easing curve is stored as its Class's name wherever one can be set. Every one loads at startup, so none
  // of these is required.
  forEachText(payload, text => addClass(customEasingCurveClassId(text), false));
  // A Model the game uses too is more than a preview. What an import or a copy declares does not tell which it is.
  const used = new Set(all);
  addMany(previews, false);
  const previewDependencies = [...all].filter(guid => !used.has(guid)).sort();
  addMany(context.dependencies ?? [], false);
  return { dependencyMetadataVersion: ASSET_DEPENDENCY_METADATA_VERSION, dependencies: [...all].sort(), requiredDependencies: [...required].sort(),
    ...(previewDependencies.length > 0 ? { previewDependencies } : {}),
    classReferences: [...classReferences].sort(), requiredClassReferences: [...requiredClassReferences].sort(),
    ...(packageQueries.length > 0 ? { packageQueries: normalizeAssetPackageQueries(packageQueries) } : {}),
    ...(assetType === "Class" ? { consoleCommand: consoleCommandMetadataFromGraph(payload), requiredVariableNames: [...requiredVariableNames].sort() } : {}) };
}
