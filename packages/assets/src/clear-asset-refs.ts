import { foliageBatchInfos, parseFoliageProperties, serializeFoliageProperties, setSceneStreamingTarget, type ProjectSettings, type SerializedComponent } from "@haptic/core";
import { spriteValueAssetGuid } from "./texture-sprite";
import { removeTilemapTileset, type TilemapPayload } from "./tilemap-payload";
import { isDataAssetPayload, isDataGraphNodePayload, mapDataAssetReferences, mapDataGraphReferences, mapDataGraphLiteralReferences, type DataDefinitionFieldsResolver } from "./data-asset-refs";

export type ClearDeletedAssetRefsResult<T> = {
  value: T;
  changed: boolean;
};

/** Engine default when a deleted Class's own parent is not known either. */
const DELETED_CLASS_PARENT_FALLBACK = "Object";

function isDeletedAssetRef(
  value: string,
  deletedGuids: ReadonlySet<string>,
): boolean {
  return deletedGuids.has(spriteValueAssetGuid(value));
}

/**
 * Replace deleted asset guids with None (`null`) in a JSON-like payload.
 * A plain list's entry (dependencies, a set of assets) is dropped; an entry of an Array a variable holds becomes None
 * in its place (`holdsVariableValues`), as the graphs that index it expect.
 */
export function clearDeletedAssetRefs<T>(
  value: T,
  deletedGuids: ReadonlySet<string>,
  deletedClassNames: ReadonlySet<string> = new Set(),
  definitionFields?: DataDefinitionFieldsResolver,
): ClearDeletedAssetRefsResult<T> {
  if (deletedGuids.size === 0 && deletedClassNames.size === 0) {
    return { value, changed: false };
  }
  const walked = walk(clearDeletedTilesets(value, deletedGuids), deletedGuids, deletedClassNames, undefined, definitionFields);
  if (walked === value) {
    return { value, changed: false };
  }
  return { value: walked as T, changed: true };
}

/**
 * A Tilemap payload's deleted Tilesets removed as Remove Tileset removes them (`removeTilemapTileset`):
 * their painted cells cleared too, so none is left holding a GID no Tileset covers.
 */
function clearDeletedTilesets<T>(value: T, deletedGuids: ReadonlySet<string>): T {
  const map = value as { tilesets?: unknown; layers?: unknown } | null;
  if (!map || typeof map !== "object" || !Array.isArray(map.tilesets) || !Array.isArray(map.layers)) return value;
  let next = value as unknown as TilemapPayload;
  for (const ref of map.tilesets as Array<{ guid?: unknown }>) {
    if (typeof ref?.guid === "string" && deletedGuids.has(ref.guid)) next = removeTilemapTileset(next, ref.guid);
  }
  return next as unknown as T;
}

/**
 * A Foliage component's batches of deleted Models removed with their instances, which its data holds by batch order:
 * a batch left there without its Model would make every other Model's instances unreadable.
 */
function clearDeletedFoliage(component: Record<string, unknown>, deletedGuids: ReadonlySet<string>): Record<string, unknown> {
  if (component.classId !== "FoliageComponent") return component;
  const deleted = (batch: { modelGuid: string }) => deletedGuids.has(batch.modelGuid);
  if (!foliageBatchInfos(component.properties).some(deleted)) return component;
  const foliage = parseFoliageProperties(component.properties);
  if (foliage.unreadable) return component;
  return { ...component, properties: serializeFoliageProperties({ ...foliage, batches: foliage.batches.filter((batch) => !deleted(batch)) }) };
}

/**
 * Components whose Scene Streaming target was deleted, cleared as choosing None clears it (`setSceneStreamingTarget`):
 * the Scene's name and the label drawn from it go with the reference.
 */
function clearDeletedStreamingTargets(entries: unknown[], deletedGuids: ReadonlySet<string>): unknown[] {
  let next = entries;
  for (const entry of entries) {
    const component = entry as SerializedComponent | null;
    if (component?.classId !== "SceneStreamingComponent" || !component.properties) continue;
    const target = component.properties.sceneGuid;
    if (typeof target === "string" && deletedGuids.has(target)) next = setSceneStreamingTarget(next as SerializedComponent[], component.id, null, "");
  }
  return next;
}

/**
 * The parent a Class keeps when its parent is deleted: the deleted Class's own parent (walking past every deleted
 * one), so an Actor child of a deleted Actor Class stays an Actor; `Object` only when that parent is not known.
 */
export function fallbackParentClass(
  parentClass: string | null | undefined,
  deletedClassNames: ReadonlySet<string>,
  deletedClassParent: (classId: string) => string | null | undefined = () => undefined,
): string | null {
  let parent = parentClass ?? null;
  const seen = new Set<string>();
  while (parent && deletedClassNames.has(parent)) {
    if (seen.has(parent)) return DELETED_CLASS_PARENT_FALLBACK;
    seen.add(parent);
    parent = deletedClassParent(parent) ?? DELETED_CLASS_PARENT_FALLBACK;
  }
  return parent;
}

export function clearDeletedRefsFromProjectSettings(
  settings: ProjectSettings,
  deletedGuids: ReadonlySet<string>,
  deletedClassNames: ReadonlySet<string> = new Set(),
): ClearDeletedAssetRefsResult<ProjectSettings> {
  const walked = clearDeletedAssetRefs(
    settings,
    deletedGuids,
    deletedClassNames,
  );
  let next = walked.value;
  let changed = walked.changed;
  if (next.editorUtilityObjects.some((id) => deletedClassNames.has(id))) {
    next = {
      ...next,
      editorUtilityObjects: next.editorUtilityObjects.filter(
        (id) => !deletedClassNames.has(id),
      ),
    };
    changed = true;
  }
  return { value: next, changed };
}

/** Whether `key` holds values of variables: a member's default, or a Class's or an instance's values by member id. */
function holdsVariableValues(key: string, value: unknown): boolean {
  return key === "defaultValue" || key === "classDefaults" || (key === "variables" && !Array.isArray(value));
}

function walk(
  value: unknown,
  deletedGuids: ReadonlySet<string>,
  deletedClassNames: ReadonlySet<string>,
  key?: string,
  definitionFields?: DataDefinitionFieldsResolver,
  keepEntries = false,
): unknown {
  if (isDataGraphNodePayload(value)) {
    return mapDataGraphReferences(value, (reference, kind) =>
      deletedGuids.has(reference) || (kind === "class" && deletedClassNames.has(reference)) ? null : reference, definitionFields);
  }
  if (isDataAssetPayload(value)) {
    return mapDataAssetReferences(value, (reference, kind) =>
      deletedGuids.has(reference) || (kind === "class" && deletedClassNames.has(reference)) ? null : reference, definitionFields);
  }
  if (typeof value === "string") {
    if (isDeletedAssetRef(value, deletedGuids)) return null;
    if (key === "gameInstanceClass" && deletedClassNames.has(value)) return null;
    return value;
  }
  if (Array.isArray(value)) {
    const entries = clearDeletedStreamingTargets(value, deletedGuids);
    let changed = entries !== value;
    const next: unknown[] = [];
    for (const entry of entries) {
      if (typeof entry === "string" && isDeletedAssetRef(entry, deletedGuids)) {
        changed = true;
        if (keepEntries) next.push(null);
        continue;
      }
      const walked = walk(entry, deletedGuids, deletedClassNames, key, definitionFields, keepEntries);
      if (walked !== entry) changed = true;
      next.push(walked);
    }
    return changed ? next : value;
  }
  if (value && typeof value === "object") {
    const record = clearDeletedFoliage(value as Record<string, unknown>, deletedGuids);
    if (typeof record.Name === "string" && typeof record.Asset === "string" && deletedGuids.has(record.Asset)) return { ...record, Name: "", Asset: "" };
    if (typeof record.Tree === "string" && typeof record.Entry === "string" && deletedGuids.has(record.Tree)) return { Tree: "", Entry: "" };
    const mapped = mapDataGraphLiteralReferences(record, (reference, kind) =>
      deletedGuids.has(reference) || (kind === "class" && deletedClassNames.has(reference)) ? null : reference, definitionFields);
    let changed = record !== value || mapped !== record;
    const next: Record<string, unknown> = {};
    for (const [childKey, entry] of Object.entries(record)) {
      const walked = Array.isArray(record.dataSchema) && (childKey === "dataSchema" || childKey === "default:values") ? mapped[childKey] : walk(
        entry,
        deletedGuids,
        deletedClassNames,
        childKey,
        definitionFields,
        keepEntries || holdsVariableValues(childKey, entry),
      );
      if (walked !== entry) changed = true;
      next[childKey] = walked;
    }
    return changed ? next : value;
  }
  return value;
}
