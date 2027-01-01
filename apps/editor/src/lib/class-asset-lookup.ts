/**
 * Class-asset id and ancestry helpers that app boot (document-context, project
 * service) needs. They live apart from `content-browser-helpers`, whose asset
 * factories pull in every graph package, so the boot path can import them
 * without that module. `content-browser-helpers` re-exports the names its importers use.
 */
import { lazyClassAliasIndex, type AssetClassCatalogEntry, type AssetRegistry } from "@haptic/assets";
import { CODE_ASSET_FILE_SUFFIX, CODE_ASSET_TYPE, isClassAssetType, safeAssetFileStem } from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import { documentClassParentOf, isLockedEngineClassId } from "@haptic/object-model";
import { classIdForGraphPath } from "../services/script-compiler";
import { codeClassNameOfId } from "./code-class-name";
import type { CreatableAssetType } from "./content-browser-helpers";

export type ClassAssetRef = {
  path?: string;
  header: {
    type: string;
    name: string;
    parentClass?: string | null;
    guid?: string;
    payload?: Record<string, unknown>;
    requiredVariableNames?: readonly string[];
  };
};

const ASSET_FILE_SUFFIX: Partial<Record<CreatableAssetType, string>> = {
  Scene: ".scene.hasset",
  SceneLayer: ".scenelayer.hasset",
  Class: ".class.hasset",
  Code: CODE_ASSET_FILE_SUFFIX,
  Prefab: ".prefab.hasset",
  Sprite: ".sprite.hasset",
  SpriteAnimation: ".spriteanim.hasset",
  AnimationGraph3D: ".anim3d.hasset",
  AnimationGraph2D: ".anim2d.hasset",
  BlendSpace: ".blendspace.hasset",
  SpriteBlendSpace: ".spriteblend.hasset",
  Material: ".material.hasset",
  MaterialFunction: ".matfunc.hasset",
  MaterialInstance: ".matinst.hasset",
  Tileset: ".tileset.hasset",
  Tilemap: ".tilemap.hasset",
  BehaviourTree: ".bt.hasset",
  Blackboard: ".blackboard.hasset",
  SaveGame: ".savegame.hasset",
  AudioMixer: ".mixer.hasset",
  InputAction: ".inputaction.hasset",
  DataDefinition: ".datadefinition.hasset",
  DataTree: ".datatree.hasset",
  FloatCurve: ".floatcurve.hasset",
  GlobalParameterCollection: ".globalparams.hasset",
  GlobalEvent: ".globalevent.hasset",
  Timeline: ".timeline.hasset",
  TimelineClip2D: ".timelineclip2d.hasset",
  TimelineClip3D: ".timelineclip3d.hasset",
  VectorCurve: ".vectorcurve.hasset",
  ColorCurve: ".colorcurve.hasset",
  InputAxis: ".inputaxis.hasset",
  AudioChannel: ".channel.hasset",
  SoundAttenuation: ".atten.hasset",
  CameraShake: ".shake.hasset",
  ParticleEmitter: ".emitter.hasset",
  ParticleGraph: ".particlegraph.hasset",
  ParticleSystem: ".particles.hasset",
  Water: ".water.hasset",
  RenderTarget: ".rendertarget.hasset",
  RenderTargetTexture: ".rendertargettexture.hasset",
  SkyboxCreator: ".skyboxcreator.hasset",
};

/** File suffix a new asset of this type is written with. */
export function newAssetFileSuffix(type: CreatableAssetType | (string & {})): string {
  return (ASSET_FILE_SUFFIX as Partial<Record<string, string>>)[type] ?? ".hasset";
}

/**
 * The file name the asset file-name rule gives a new asset named `name` before any collision number:
 * its safe stem (`safeAssetFileStem`: `Player Ship` → `Player_Ship`, `Café` → `Cafe`, `日本` kept) and the
 * type's suffix, or "" for a blank name. The name itself is the asset's display name, kept in its
 * header; a collision adds `_2`, `_3` (`AssetRegistry.newAssetPath`). `type` may also be an extension
 * asset type, written with the plain `.hasset` suffix.
 */
export function newAssetFileName(
  type: CreatableAssetType | (string & {}),
  name: string,
): string {
  if (!name.trim()) return "";
  const suffix = newAssetFileSuffix(type);
  return `${safeAssetFileStem(name, { suffix })}${suffix}`;
}

/**
 * Compile class id for a Class or Code asset: its file stem through the file-name rule
 * (`classIdForAssetPath`), or without a path the stem New Asset writes for its name.
 */
export function classIdFromClassAsset(asset: ClassAssetRef): string {
  return classIdForGraphPath(asset.path ?? newAssetFileName(asset.header.type === CODE_ASSET_TYPE ? CODE_ASSET_TYPE : "Class", asset.header.name));
}

/** Whether the engine or one of `assets` has a Class, by any id documents name it by; an extension that is off brings none. */
export function knownClassLookup(assets: Iterable<AssetClassCatalogEntry>): (classId: string) => boolean {
  const aliases = lazyClassAliasIndex(assets);
  return (classId) => isLockedEngineClassId(classId) || classId.startsWith("engine:") || aliases().has(classId);
}

/**
 * The name other Code writes a Code asset's class by: the one its source declares (its header's `codeClassName`), else,
 * in one whose source declares none, the one New Asset would write.
 */
export function codeClassNameFromAsset(asset: ClassAssetRef): string {
  const saved = asset.header.payload?.codeClassName;
  return typeof saved === "string" && saved ? saved : codeClassNameOfId(classIdFromClassAsset(asset));
}

/** Each Class or Code asset's name by its class id (the first file of a shared id wins), or undefined for an engine class. Gathered at the first one asked for. */
export function classAssetLabels(assets: ReadonlyArray<ClassAssetRef>): (classId: string) => string | undefined {
  let names: Map<string, string> | undefined;
  return (classId) => {
    if (!names) {
      names = new Map();
      for (const asset of assets) {
        if (!isClassAssetType(asset.header.type)) continue;
        const id = classIdFromClassAsset(asset);
        if (!names.has(id)) names.set(id, asset.header.name);
      }
    }
    return names.get(classId);
  };
}

/** Each Class or Code asset's guid by its class id (the first file of a shared id wins), for rows that open the Class. */
export function classAssetGuidLookup(assets: ReadonlyArray<ClassAssetRef>): (classId: string) => string | undefined {
  const byId = new Map<string, string>();
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type) || !asset.header.guid) continue;
    const id = classIdFromClassAsset(asset);
    if (!byId.has(id)) byId.set(id, asset.header.guid);
  }
  return (classId) => byId.get(classId);
}

export { isEngineClassId } from "./engine-class-ids";

export function classParentLookup(
  assets: ReadonlyArray<ClassAssetRef>,
): (id: string) => string | null {
  const byId = new Map<string, string>();
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    const id = classIdFromClassAsset(asset);
    // The first file keeps a shared id, as in buildParentClassTreeRows.
    if (!byId.has(id)) byId.set(id, asset.header.parentClass ?? "Object");
  }
  return (id) => {
    return documentClassParentOf(id) ?? byId.get(id) ?? engineParentOf(id) ?? null;
  };
}

/**
 * Whether `classId` or one of its ancestors has authored Prefab components, from saved headers: a non-empty
 * component list, or `componentsAuthored` for one whose components were all removed. Cycles end the walk.
 */
export function classLineageAuthoredComponents(classId: string, assets: ReadonlyArray<ClassAssetRef>): boolean {
  const byId = new Map<string, ClassAssetRef>();
  for (const asset of assets) {
    if (asset.header.type === "Class" && !byId.has(classIdFromClassAsset(asset))) byId.set(classIdFromClassAsset(asset), asset);
  }
  const seen = new Set<string>();
  for (let current: string | null | undefined = classId; current && !seen.has(current); current = byId.get(current)?.header.parentClass) {
    seen.add(current);
    const payload = byId.get(current)?.header.payload;
    if (!payload) continue;
    if (payload.componentsAuthored === true || (Array.isArray(payload.components) && payload.components.length > 0)) return true;
  }
  return false;
}

const registryParentLookups = new WeakMap<object, { generation: number; parentOf: (id: string) => string | null }>();

/**
 * `classParentLookup(registry.list())`, rebuilt only when the registry's catalog has
 * changed since the last call. Callers on hot paths (Play preparation, dock layout
 * changes) otherwise copy the catalog and re-derive every Class id on each call.
 */
export function registryClassParentLookup(registry: Pick<AssetRegistry, "generation" | "list"> | null | undefined): (id: string) => string | null {
  if (!registry) return classParentLookup([]);
  const generation = registry.generation;
  const cached = registryParentLookups.get(registry);
  if (cached && cached.generation === generation) return cached.parentOf;
  const parentOf = classParentLookup(registry.list());
  registryParentLookups.set(registry, { generation, parentOf });
  return parentOf;
}

export function classDocumentShowsPrefab(
  parentClass: string | null | undefined,
  parentOf: (id: string) => string | null,
): boolean {
  return walkAncestry(parentClass ?? "Object", parentOf).includes("Actor");
}
