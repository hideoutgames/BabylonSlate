import {
  identitySerializedTransform,
  normalizeMaterialInstanceOverrides,
  normalizePrefab,
  normalizeSuppressedComponentSourceIds,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import { stableStringify } from "@haptic/assets";
import { cloneTransform, mergePrefabComponents } from "./prefab-preview";

export const PREFAB_TRANSFORM_OVERRIDE = "transform";
export const PREFAB_PARENT_OVERRIDE = "parentId";
const PREFAB_MATERIAL_INSTANCE_OVERRIDE = "materialInstance";
const PREFAB_NAME_OVERRIDE = "name";

/** Override keys that name component fields rather than `properties` entries. */
function isFieldOverride(key: string): boolean {
  return key === PREFAB_TRANSFORM_OVERRIDE || key === PREFAB_PARENT_OVERRIDE ||
    key === PREFAB_MATERIAL_INSTANCE_OVERRIDE || key === PREFAB_NAME_OVERRIDE;
}

function withName(component: SerializedComponent, name: string | undefined): SerializedComponent {
  const next = { ...component };
  if (name === undefined) delete next.name;
  else next.name = name;
  return next;
}

/**
 * Template map key for a Prefab asset. Class ids are identifiers, so the colon
 * keeps Prefab and Class templates apart in one map.
 */
export function prefabAssetTemplateKey(guid: string): string {
  return `prefab:${guid}`;
}

/** Template key for a scene actor: its Prefab asset when placed from one, else its class. */
export function prefabTemplateKey(
  actor: Pick<SerializedActor, "classId" | "prefabGuid">,
): string {
  return actor.prefabGuid ? prefabAssetTemplateKey(actor.prefabGuid) : actor.classId;
}

/**
 * Prefab asset component templates keyed by `prefabAssetTemplateKey`. Closed
 * assets read their header; open tabs win with their unsaved components.
 */
export function prefabAssetTemplates(options: {
  assets: ReadonlyArray<{
    path: string;
    header: { type: string; guid: string; payload?: Record<string, unknown> };
  }>;
  openDocuments: ReadonlyArray<{ ref: { kind: string; path: string }; content: unknown }>;
}): Record<string, SerializedComponent[]> {
  const templates: Record<string, SerializedComponent[]> = {};
  const guidByPath = new Map<string, string>();
  for (const asset of options.assets) {
    if (asset.header.type !== "Prefab" || !asset.header.guid) continue;
    guidByPath.set(asset.path, asset.header.guid);
    templates[prefabAssetTemplateKey(asset.header.guid)] =
      normalizePrefab(asset.header.payload).components;
  }
  for (const doc of options.openDocuments) {
    if (doc.ref.kind !== "prefab" || !doc.content) continue;
    const guid = guidByPath.get(doc.ref.path);
    if (guid) templates[prefabAssetTemplateKey(guid)] = normalizePrefab(doc.content).components;
  }
  return templates;
}

/** One Prefab asset's template (`prefabAssetTemplates`): its open tab's unsaved components, else its header's. */
export function prefabAssetTemplate(options: {
  asset: { path: string; header: { type: string; guid: string; payload?: Record<string, unknown> } } | undefined;
  openDocuments: ReadonlyArray<{ ref: { kind: string; path: string }; content: unknown }>;
}): SerializedComponent[] | undefined {
  const { asset } = options;
  if (asset?.header.type !== "Prefab" || !asset.header.guid) return undefined;
  // The last open tab wins, as in `prefabAssetTemplates`.
  let open: (typeof options.openDocuments)[number] | undefined;
  for (const doc of options.openDocuments) {
    if (doc.ref.kind === "prefab" && doc.content && doc.ref.path === asset.path) open = doc;
  }
  return normalizePrefab(open ? open.content : asset.header.payload).components;
}

/**
 * Structural equality: object key order is not content, array order is. Every
 * scene command compares each sourced component's values, and untouched ones
 * are the same reference, so those skip the serialisation.
 */
function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  return stableStringify(left) === stableStringify(right);
}

function overrideSet(keys: readonly string[] | undefined): Set<string> {
  return new Set(keys ?? []);
}

function sameOverrideKeys(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const left = overrideSet(a);
  const right = overrideSet(b);
  return left.size === right.size && [...left].every((key) => right.has(key));
}

const MESH_MATERIAL_KEYS = ["materialGuid", "materialSource"] as const;

function expandMeshMaterialOverrides(keys: Set<string>, component: Pick<SerializedComponent, "classId">): void {
  if (component.classId !== "MeshComponent" || !MESH_MATERIAL_KEYS.some((key) => keys.has(key))) return;
  for (const key of MESH_MATERIAL_KEYS) keys.add(key);
}

/**
 * The `overrideKeys` an instance row stores for the fields it owns. A Mesh
 * overrides its two material fields together, so sync never has to widen the
 * keys of a row authored with one of them.
 */
export function instanceOverrideKeys(
  component: Pick<SerializedComponent, "classId">,
  keys: Iterable<string>,
): string[] {
  const expanded = new Set(keys);
  expandMeshMaterialOverrides(expanded, component);
  return [...expanded];
}

function meshMaterialSelection(component: SerializedComponent): [string | null, boolean] {
  const raw = component.properties.materialGuid;
  const guid = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  return [guid, !guid && component.properties.materialSource === "override"];
}

function withoutOverrideKeys(
  component: SerializedComponent,
): SerializedComponent {
  const next = { ...component };
  delete next.overrideKeys;
  return next;
}

function withOverrideKeys(
  keys: Set<string>,
): Pick<SerializedComponent, "overrideKeys"> {
  return keys.size > 0 ? { overrideKeys: [...keys] } : {};
}

function nextInstanceComponentId(
  actorId: string,
  classId: string,
  used: Set<string>,
): string {
  let index = 1;
  let id = `${actorId}-${classId}-${index}`;
  while (used.has(id)) {
    index += 1;
    id = `${actorId}-${classId}-${index}`;
  }
  used.add(id);
  return id;
}

function instantiateFromPrefab(
  prefab: SerializedComponent,
  actorId: string,
  usedIds: Set<string>,
): SerializedComponent {
  return {
    id: nextInstanceComponentId(actorId, prefab.classId, usedIds),
    classId: prefab.classId,
    ...(prefab.name ? { name: prefab.name } : {}),
    properties: { ...prefab.properties },
    parentId: null,
    sourceId: prefab.id,
    transform: cloneTransform(prefab.transform),
    ...(prefab.materialInstance ? { materialInstance: normalizeMaterialInstanceOverrides(prefab.materialInstance) } : {}),
  };
}

function remapPrefabParentId(
  prefabParentId: string | null | undefined,
  sourceToId: Map<string, string>,
): string | null {
  if (!prefabParentId) return null;
  return sourceToId.get(prefabParentId) ?? null;
}

/**
 * Links an unmarked row to the template row it copies: stamps `sourceId` and
 * makes an override of every field the row sets to something other than the
 * template, so what it holds survives and the fields it shares follow later
 * template edits. Fields the row leaves out (a property key, `name`,
 * `materialInstance`) follow the template.
 */
function adoptTemplateRow(component: SerializedComponent, template: SerializedComponent): SerializedComponent {
  const keys = new Set<string>();
  for (const [key, value] of Object.entries(component.properties)) {
    if (!jsonEqual(value, template.properties[key])) keys.add(key);
  }
  if (!jsonEqual(component.transform ?? identitySerializedTransform(), template.transform ?? identitySerializedTransform())) {
    keys.add(PREFAB_TRANSFORM_OVERRIDE);
  }
  // Adopted rows keep their ids, which are the template's, so an unchanged
  // parent link names the same id on both sides.
  if ((component.parentId ?? null) !== (template.parentId ?? null)) keys.add(PREFAB_PARENT_OVERRIDE);
  if (component.name !== undefined && component.name !== template.name) keys.add(PREFAB_NAME_OVERRIDE);
  if (
    component.materialInstance !== undefined &&
    !jsonEqual(normalizeMaterialInstanceOverrides(component.materialInstance), normalizeMaterialInstanceOverrides(template.materialInstance))
  ) {
    keys.add(PREFAB_MATERIAL_INSTANCE_OVERRIDE);
  }
  expandMeshMaterialOverrides(keys, component);
  return { ...withoutOverrideKeys(component), sourceId: template.id, ...withOverrideKeys(keys) };
}

/**
 * Adopts each unmarked row (no `sourceId`) whose id and class equal a
 * template row's that is neither suppressed nor already linked: a hand-built
 * or generated instance that copies its Class rows links to them instead of
 * gaining a second copy. Other unmarked rows stay instance additions.
 */
function adoptUnmarkedTemplateRows(
  components: readonly SerializedComponent[],
  templateById: ReadonlyMap<string, SerializedComponent>,
  suppressed: ReadonlySet<string>,
): readonly SerializedComponent[] {
  let linked: Set<string> | undefined;
  let adopted: SerializedComponent[] | undefined;
  for (let index = 0; index < components.length; index++) {
    const component = components[index]!;
    if (component.sourceId) continue;
    const template = templateById.get(component.id);
    if (!template || template.classId !== component.classId || suppressed.has(template.id)) continue;
    linked ??= new Set(components.flatMap((row) => (row.sourceId ? [row.sourceId] : [])));
    if (linked.has(template.id)) continue;
    linked.add(template.id);
    adopted ??= [...components];
    adopted[index] = adoptTemplateRow(component, template);
  }
  return adopted ?? components;
}

/**
 * Merge a Class prefab onto one actor's components without wiping instance
 * overrides. An unmarked row copying a template row (same id and class) is
 * adopted as that row (`adoptUnmarkedTemplateRows`); other components without
 * a `sourceId` were added to the instance and stay as they are.
 */
export function syncActorComponentsFromPrefab(
  actor: SerializedActor,
  prefabComponents: readonly SerializedComponent[],
): SerializedComponent[] {
  const suppressed = new Set(actor.suppressedComponentSourceIds ?? []);
  const activePrefabs = prefabComponents.filter((component) => !suppressed.has(component.id));
  const templateById = new Map<string, SerializedComponent>();
  for (const component of prefabComponents) if (!templateById.has(component.id)) templateById.set(component.id, component);
  const components = adoptUnmarkedTemplateRows(actor.components, templateById, suppressed);
  const kept = components.filter((component) => !component.sourceId || !suppressed.has(component.sourceId));
  const usedIds = new Set(kept.map((component) => component.id));
  const bySource = new Map<string, SerializedComponent>();
  const extras: SerializedComponent[] = [];
  for (const component of kept) {
    if (component.sourceId) {
      bySource.set(component.sourceId, component);
    } else {
      extras.push(component);
    }
  }

  const synced: SerializedComponent[] = [];
  for (const prefab of activePrefabs) {
    const existing = bySource.get(prefab.id);
    if (!existing) {
      synced.push(instantiateFromPrefab(prefab, actor.id, usedIds));
      continue;
    }
    const keys = overrideSet(existing.overrideKeys);
    expandMeshMaterialOverrides(keys, existing);
    const properties = { ...prefab.properties };
    for (const key of keys) {
      if (isFieldOverride(key)) continue;
      if (key in existing.properties) {
        properties[key] = existing.properties[key];
      } else {
        delete properties[key];
      }
    }
    const syncedComponent: SerializedComponent = {
      ...withName(existing, keys.has(PREFAB_NAME_OVERRIDE) ? existing.name : prefab.name),
      classId: prefab.classId,
      properties,
      sourceId: prefab.id,
      transform: keys.has(PREFAB_TRANSFORM_OVERRIDE)
        ? cloneTransform(existing.transform)
        : cloneTransform(prefab.transform),
      parentId: keys.has(PREFAB_PARENT_OVERRIDE)
        ? (existing.parentId ?? null)
        : null,
      ...withOverrideKeys(keys),
      materialInstance: normalizeMaterialInstanceOverrides(keys.has(PREFAB_MATERIAL_INSTANCE_OVERRIDE) ? existing.materialInstance : prefab.materialInstance),
    };
    if (!syncedComponent.materialInstance) delete syncedComponent.materialInstance;
    synced.push(syncedComponent);
  }

  const sourceToId = new Map(
    synced
      .filter((component) => component.sourceId)
      .map((component) => [component.sourceId!, component.id]),
  );
  return [
    ...synced.map((component) => {
      const keys = overrideSet(component.overrideKeys);
      if (keys.has(PREFAB_PARENT_OVERRIDE)) return component;
      const prefab = templateById.get(component.sourceId!);
      return {
        ...component,
        parentId: remapPrefabParentId(prefab?.parentId, sourceToId),
      };
    }),
    ...extras,
  ];
}

/**
 * Brings every Class and Prefab instance of a document with actors (a world
 * Scene, a Scene Layer's editor or saved form) up to its template. Returns
 * `scene` itself when no instance changed.
 */
export function syncSceneActorsFromPrefabs<T extends { actors: SerializedActor[] }>(
  scene: T,
  prefabsByClassId: Readonly<Record<string, readonly SerializedComponent[]>>,
): T {
  let changed = false;
  const actors = scene.actors.map((actor) => {
    const prefab = prefabsByClassId[prefabTemplateKey(actor)];
    if (!prefab) return actor;
    const components = syncActorComponentsFromPrefab(actor, prefab);
    if (jsonEqual(components, actor.components)) return actor;
    changed = true;
    return { ...actor, components };
  });
  return changed ? { ...scene, actors } : scene;
}

/** Ancestor-merged prefab, or null when the class has no authored prefab. */
export function mergedPrefabComponentsForClass(options: {
  classId: string;
  parentOf: (classId: string) => string | null | undefined;
  graphs: Readonly<
    Record<string, { components?: SerializedComponent[] } | undefined>
  >;
}): SerializedComponent[] | null {
  const ancestors: Array<{
    classId: string;
    components: readonly SerializedComponent[];
  }> = [];
  const seen = new Set<string>();
  const chain: string[] = [];
  let current = options.parentOf(options.classId) ?? null;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = options.parentOf(current) ?? null;
  }
  for (const id of [...chain].reverse()) {
    const graph = options.graphs[id];
    if (!graph?.components?.length) continue;
    ancestors.push({ classId: id, components: graph.components });
  }
  const graph = options.graphs[options.classId];
  const hasLocal = graph && Array.isArray(graph.components);
  if (!hasLocal && ancestors.length === 0) return null;
  const local = hasLocal ? graph.components! : [];
  return mergePrefabComponents(ancestors, local);
}

export function prefabTemplatesByClassId(options: {
  classIds: readonly string[];
  parentOf: (classId: string) => string | null | undefined;
  graphs: Readonly<
    Record<string, { components?: SerializedComponent[] } | undefined>
  >;
}): Record<string, SerializedComponent[]> {
  const templates: Record<string, SerializedComponent[]> = {};
  for (const classId of options.classIds) {
    const merged = mergedPrefabComponentsForClass({
      classId,
      parentOf: options.parentOf,
      graphs: options.graphs,
    });
    if (merged) templates[classId] = merged;
  }
  return templates;
}

/**
 * The templates `syncSceneActorsFromPrefabs` needs for the instances in
 * `documents`: each actor's Class merged with its ancestors from
 * `classGraphs`, or the Prefab asset it was placed from. For documents read
 * from storage rather than an open tab (Play preparation, export).
 */
export function instanceTemplatesForDocuments(
  documents: Iterable<{ actors: ReadonlyArray<Pick<SerializedActor, "classId" | "prefabGuid">> }>,
  sources: {
    classGraphs: Readonly<Record<string, { components?: SerializedComponent[] } | undefined>>;
    parentOf: (classId: string) => string | null | undefined;
    prefabComponents: (guid: string) => readonly SerializedComponent[] | undefined;
  },
): Record<string, readonly SerializedComponent[]> {
  const templates: Record<string, readonly SerializedComponent[]> = {};
  const resolved = new Set<string>();
  for (const document of documents) {
    for (const actor of document.actors) {
      const key = prefabTemplateKey(actor);
      if (resolved.has(key)) continue;
      resolved.add(key);
      const template = actor.prefabGuid
        ? sources.prefabComponents(actor.prefabGuid)
        : mergedPrefabComponentsForClass({ classId: actor.classId, parentOf: sources.parentOf, graphs: sources.classGraphs });
      if (template) templates[key] = template;
    }
  }
  return templates;
}

export function descendantClassIds(
  ancestorId: string,
  classIds: readonly string[],
  parentOf: (classId: string) => string | null | undefined,
): string[] {
  return classIds.filter((classId) => {
    const seen = new Set<string>();
    let current: string | null | undefined = classId;
    while (current && !seen.has(current)) {
      if (current === ancestorId) return true;
      seen.add(current);
      current = parentOf(current);
    }
    return false;
  });
}

function pruneMatchingPrefabOverrides(
  component: SerializedComponent,
  prefab: SerializedComponent | undefined,
): SerializedComponent {
  if (!prefab) return component;
  const keys = overrideSet(component.overrideKeys);
  expandMeshMaterialOverrides(keys, component);
  if (component.classId === "MeshComponent" && jsonEqual(meshMaterialSelection(component), meshMaterialSelection(prefab))) {
    for (const key of MESH_MATERIAL_KEYS) keys.delete(key);
  }
  for (const key of [...keys]) {
    // Material GUID and source are one selection: an explicit None must keep
    // owning the GUID even while both GUIDs happen to equal null.
    if (component.classId === "MeshComponent" && MESH_MATERIAL_KEYS.some((materialKey) => key === materialKey)) continue;
    if (key === PREFAB_TRANSFORM_OVERRIDE) {
      if (
        jsonEqual(
          component.transform ?? identitySerializedTransform(),
          prefab.transform ?? identitySerializedTransform(),
        )
      ) {
        keys.delete(key);
      }
      continue;
    }
    if (key === PREFAB_PARENT_OVERRIDE) {
      continue;
    }
    if (key === PREFAB_MATERIAL_INSTANCE_OVERRIDE) {
      if (jsonEqual(component.materialInstance, prefab.materialInstance)) keys.delete(key);
      continue;
    }
    if (key === PREFAB_NAME_OVERRIDE) {
      if (component.name === prefab.name) keys.delete(key);
      continue;
    }
    if (jsonEqual(component.properties[key], prefab.properties[key])) {
      keys.delete(key);
    }
  }
  const rest = withoutOverrideKeys(component);
  return {
    ...rest,
    sourceId: component.sourceId,
    ...withOverrideKeys(keys),
  };
}

/**
 * Marks the prefab-sourced component fields an edit from `previous` to `next` changed as instance overrides, and drops
 * override keys that match the template again. Only what the edit changed is walked: an actor or component that is
 * the same object as before keeps its overrides as they are, so an edit costs work in proportion to what it touched.
 */
export function stampUserComponentOverrides(
  previous: SerializedScene,
  next: SerializedScene,
  prefabsByClassId?: Readonly<
    Record<string, readonly SerializedComponent[]>
  >,
): SerializedScene {
  if (previous === next || previous.actors === next.actors) return next;
  // Fast exit when no changed actor had its components array modified (e.g., actor
  // transform scrubs, renames, visibility/lock toggles).
  if (previous.actors.length === next.actors.length) {
    let anyComponentListChanged = false;
    for (let index = 0; index < next.actors.length; index++) {
      const beforeActor = previous.actors[index]!;
      const actor = next.actors[index]!;
      if (actor === beforeActor) continue;
      if (actor.id !== beforeActor.id || actor.components !== beforeActor.components) {
        anyComponentListChanged = true;
        break;
      }
    }
    if (!anyComponentListChanged) return next;
  }
  const beforeActors = new Map(previous.actors.map((actor) => [actor.id, actor]));
  let anyActorChanged = false;
  const actors = next.actors.map((actor) => {
      const beforeActor = beforeActors.get(actor.id);
      if (!beforeActor || actor === beforeActor || actor.components === beforeActor.components) return actor;
      const beforeComponents = new Map(
        beforeActor.components.map((component) => [component.id, component]),
      );
      const surviving = new Set(actor.components.map((component) => component.id));
      const suppressed = normalizeSuppressedComponentSourceIds([
        ...(actor.suppressedComponentSourceIds ?? beforeActor.suppressedComponentSourceIds ?? []),
        ...beforeActor.components.filter((component) => component.sourceId && !surviving.has(component.id)).map((component) => component.sourceId!),
      ]);
      const prefabRows = prefabsByClassId?.[prefabTemplateKey(actor)] ?? [];
      const nextComponents = actor.components.map((component) => {
        const before = beforeComponents.get(component.id);
        const sourceId = component.sourceId ?? before?.sourceId;
        if (!sourceId || !before || component === before) return component;
        const keys = overrideSet(component.overrideKeys ?? before.overrideKeys);
        for (const key of new Set([
          ...Object.keys(before.properties),
          ...Object.keys(component.properties),
        ])) {
          if (!jsonEqual(before.properties[key], component.properties[key])) {
            keys.add(key);
          }
        }
        if (
          !jsonEqual(
            before.transform ?? identitySerializedTransform(),
            component.transform ?? identitySerializedTransform(),
          )
        ) {
          keys.add(PREFAB_TRANSFORM_OVERRIDE);
        }
        if ((before.parentId ?? null) !== (component.parentId ?? null)) {
          keys.add(PREFAB_PARENT_OVERRIDE);
        }
        if (!jsonEqual(before.materialInstance, component.materialInstance)) keys.add(PREFAB_MATERIAL_INSTANCE_OVERRIDE);
        if (before.name !== component.name) keys.add(PREFAB_NAME_OVERRIDE);
        expandMeshMaterialOverrides(keys, component);
        const next = pruneMatchingPrefabOverrides(
          {
            ...component,
            sourceId,
            ...withOverrideKeys(keys),
          },
          prefabRows.find((row) => row.id === sourceId),
        );
        return next.sourceId === component.sourceId &&
          sameOverrideKeys(next.overrideKeys, component.overrideKeys)
          ? component
          : next;
      });
      if (
        jsonEqual(actor.suppressedComponentSourceIds ?? [], suppressed) &&
        nextComponents.every((component, index) => component === actor.components[index])
      ) {
        return actor;
      }
      anyActorChanged = true;
      return { ...actor, components: nextComponents, ...(suppressed.length ? { suppressedComponentSourceIds: suppressed } : {}) };
    });
  return anyActorChanged ? { ...next, actors } : next;
}
