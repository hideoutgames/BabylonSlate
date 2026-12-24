import {
  applyRootScaleToComponents,
  identitySerializedTransform,
  normalizeMaterialInstanceOverrides,
  normalizeSuppressedComponentSourceIds,
  prefabTemplateComponents,
  resolveRootScale,
  type ActorDefaults,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
  type SerializedTransform,
  variableOverrideKey,
  variableOverrideMemberId,
} from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import {
  expandMeshMaterialOverrides,
  MESH_MATERIAL_KEYS,
  isFieldOverride,
  jsonEqual,
  overriddenComponentFields,
  plainDataEqual,
  PREFAB_MATERIAL_INSTANCE_OVERRIDE,
  PREFAB_NAME_OVERRIDE,
  PREFAB_PARENT_OVERRIDE,
  PREFAB_TRANSFORM_OVERRIDE,
} from "./component-overrides";
import { isEngineClassId } from "./engine-class-ids";
import { cloneTransform, mergePrefabComponents } from "./prefab-preview";

const IDENTITY_TRANSFORM = identitySerializedTransform();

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
 * Prefab asset component templates keyed by `prefabAssetTemplateKey`, Root
 * Scale baked in (`prefabTemplateComponents`). Closed assets read their
 * header; open tabs win with their unsaved components.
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
      prefabTemplateComponents(asset.header.payload);
  }
  for (const doc of options.openDocuments) {
    if (doc.ref.kind !== "prefab" || !doc.content) continue;
    const guid = guidByPath.get(doc.ref.path);
    if (guid) templates[prefabAssetTemplateKey(guid)] = prefabTemplateComponents(doc.content);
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
  return prefabTemplateComponents(open ? open.content : asset.header.payload);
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
  id: string,
): SerializedComponent {
  return {
    id,
    classId: prefab.classId,
    ...(prefab.name ? { name: prefab.name } : {}),
    properties: { ...prefab.properties },
    ...(prefab.variables ? { variables: structuredClone(prefab.variables) } : {}),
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
  // Adopted rows keep their ids, which are the template's, so an unchanged
  // parent link names the same id on both sides.
  const keys = overriddenComponentFields(component, template);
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
  const suppressed: ReadonlySet<string> = actor.suppressedComponentSourceIds?.length
    ? new Set(actor.suppressedComponentSourceIds)
    : NO_SUPPRESSED_IDS;
  const templateById = templateRowsById(prefabComponents);
  const components = adoptUnmarkedTemplateRows(actor.components, templateById, suppressed);
  const usedIds = new Set<string>();
  const bySource = new Map<string, SerializedComponent>();
  const extras: SerializedComponent[] = [];
  for (const component of components) {
    if (!component.sourceId) {
      usedIds.add(component.id);
      extras.push(component);
    } else if (!suppressed.has(component.sourceId)) {
      usedIds.add(component.id);
      bySource.set(component.sourceId, component);
    }
  }

  // Each active template row's instance id first, so parent links resolve as the rows are built.
  const activePrefabs = suppressed.size > 0
    ? prefabComponents.filter((component) => !suppressed.has(component.id))
    : prefabComponents;
  const sourceToId = new Map<string, string>();
  for (const prefab of activePrefabs) {
    sourceToId.set(prefab.id, bySource.get(prefab.id)?.id ?? nextInstanceComponentId(actor.id, prefab.classId, usedIds));
  }

  const synced: SerializedComponent[] = [];
  for (const prefab of activePrefabs) {
    const existing = bySource.get(prefab.id);
    if (!existing) {
      synced.push({
        ...instantiateFromPrefab(prefab, sourceToId.get(prefab.id)!),
        parentId: remapPrefabParentId(prefab.parentId, sourceToId),
      });
      continue;
    }
    const parentId = remapPrefabParentId(prefab.parentId, sourceToId);
    if (rowAlreadySynced(existing, prefab, parentId)) {
      synced.push(existing);
      continue;
    }
    const keys = overrideSet(existing.overrideKeys);
    expandMeshMaterialOverrides(keys, existing);
    const properties = { ...prefab.properties };
    // Class variable values (`var:<member id>` keys) follow the template unless the instance overrides them.
    const variables: Record<string, unknown> = { ...(prefab.variables ?? {}) };
    for (const key of keys) {
      const memberId = variableOverrideMemberId(key);
      if (memberId === null) continue;
      if (existing.variables && Object.hasOwn(existing.variables, memberId)) variables[memberId] = existing.variables[memberId];
      else delete variables[memberId];
    }
    for (const key of keys) {
      if (isFieldOverride(key) || variableOverrideMemberId(key) !== null) continue;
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
        : parentId,
      ...withOverrideKeys(keys),
      materialInstance: normalizeMaterialInstanceOverrides(keys.has(PREFAB_MATERIAL_INSTANCE_OVERRIDE) ? existing.materialInstance : prefab.materialInstance),
    };
    if (!syncedComponent.materialInstance) delete syncedComponent.materialInstance;
    if (Object.keys(variables).length > 0) syncedComponent.variables = variables;
    else delete syncedComponent.variables;
    synced.push(syncedComponent);
  }
  for (const extra of extras) synced.push(extra);
  return synced;
}

const NO_SUPPRESSED_IDS: ReadonlySet<string> = new Set();
/** The template of a lineage without components: an instance keeps only its own. */
export const NO_TEMPLATE: readonly SerializedComponent[] = [];

function sameTransform(row: SerializedTransform | undefined, template: SerializedTransform | undefined): boolean {
  if (!row || Object.keys(row).length !== 3) return false;
  const expected = template ?? IDENTITY_TRANSFORM;
  return plainDataEqual(row.position, expected.position) && plainDataEqual(row.rotation, expected.rotation) &&
    plainDataEqual(row.scale, expected.scale);
}

/**
 * Whether a sourced row with no overrides already is what sync would build from its template row: then sync keeps
 * the row itself, so an instance in step with its template is neither rebuilt nor serialised.
 */
function rowAlreadySynced(existing: SerializedComponent, prefab: SerializedComponent, parentId: string | null): boolean {
  return existing.overrideKeys === undefined && existing.materialInstance === undefined && prefab.materialInstance === undefined &&
    existing.classId === prefab.classId && existing.name === prefab.name && existing.parentId === parentId &&
    sameTransform(existing.transform, prefab.transform) && plainDataEqual(existing.properties, prefab.properties) &&
    plainDataEqual(existing.variables ?? {}, prefab.variables ?? {});
}
const templateIndexes = new WeakMap<readonly SerializedComponent[], ReadonlyMap<string, SerializedComponent>>();

/** A template's rows by id (the first row of an id wins), built once per template array: every instance of it reads it. */
function templateRowsById(template: readonly SerializedComponent[]): ReadonlyMap<string, SerializedComponent> {
  let index = templateIndexes.get(template);
  if (!index) {
    const byId = new Map<string, SerializedComponent>();
    for (const component of template) if (!byId.has(component.id)) byId.set(component.id, component);
    templateIndexes.set(template, byId);
    index = byId;
  }
  return index;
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

/** An open document's instances, brought up to their templates (`syncOpenSceneInstances`). */
export interface OpenInstanceSync {
  scene: SerializedScene;
  /** Rows its instances lost with a component of their Class or Prefab: each such actor, holding only those. */
  removed: readonly SerializedActor[];
}

/** `actor` with `rows` it lost again, less any its component already gave it anew. A row whose id was taken meanwhile gets a free one. */
function withReturnedRows(actor: SerializedActor, rows: readonly SerializedComponent[]): SerializedActor {
  const linked = new Set(actor.components.map((row) => row.sourceId));
  const used = new Set(actor.components.map((row) => row.id));
  const returned = rows.filter((row) => !linked.has(row.sourceId)).map((row) => {
    if (used.has(row.id)) return { ...row, id: nextInstanceComponentId(actor.id, row.classId, used) };
    used.add(row.id);
    return row;
  });
  return returned.length > 0 ? { ...actor, components: [...actor.components, ...returned] } : actor;
}

/**
 * `syncSceneActorsFromPrefabs` for an open document. A component that leaves a Class or Prefab takes its row, with the
 * row's id and overrides, from every instance; `removed` holds those rows, and each returns with its component (Undo,
 * Redo, the edits discarded). `canReturn` says whether a component that is gone still can: the others' rows are let go.
 */
export function syncOpenSceneInstances(
  scene: SerializedScene,
  prefabsByClassId: Readonly<Record<string, readonly SerializedComponent[]>>,
  removed: readonly SerializedActor[],
  canReturn: (componentId: string) => boolean,
): OpenInstanceSync {
  const kept = new Map(removed.map((actor) => [actor.id, actor]));
  const templateOf = (actor: SerializedActor) => templateRowsById(prefabsByClassId[prefabTemplateKey(actor)] ?? NO_TEMPLATE);
  let before = scene;
  if (kept.size > 0) {
    const actors = scene.actors.map((actor) => {
      const lost = kept.get(actor.id);
      const back = lost?.components.filter((row) => templateOf(actor).has(row.sourceId!)) ?? [];
      if (!lost || back.length === 0) return actor;
      kept.set(actor.id, { ...lost, components: lost.components.filter((row) => !back.includes(row)) });
      return withReturnedRows(actor, back);
    });
    if (actors.some((actor, index) => actor !== scene.actors[index])) before = { ...scene, actors };
  }
  const synced = syncSceneActorsFromPrefabs(before, prefabsByClassId);
  synced.actors.forEach((actor, index) => {
    const previous = before.actors[index]!;
    if (actor === previous) return;
    // What the sync left out: rows of components the template lacks, not ones deleted on the instance.
    const lost = previous.components.filter(({ sourceId }) =>
      sourceId && !templateOf(actor).has(sourceId) && !actor.suppressedComponentSourceIds?.includes(sourceId));
    if (lost.length === 0) return;
    const earlier = kept.get(actor.id)?.components.filter((row) => !lost.some((entry) => entry.sourceId === row.sourceId)) ?? [];
    kept.set(actor.id, { ...previous, components: [...earlier, ...lost] });
  });
  return {
    scene: synced,
    removed: [...kept.values()].flatMap((actor) => {
      const components = actor.components.filter((row) => canReturn(row.sourceId!));
      return components.length > 0 ? [{ ...actor, components }] : [];
    }),
  };
}

/** What a Class template reads of a Class graph: its components and its Root Scale. */
export type PrefabTemplateGraph = {
  components?: SerializedComponent[];
  actorDefaults?: Pick<ActorDefaults, "rootScale">;
};

/**
 * Ancestor-merged prefab with the lineage's Root Scale baked into its
 * top-level rows (`resolveRootScale`: the nearest Class that sets one), or
 * null when the class has no authored prefab. Scene Layer Actor lineages
 * ignore Root Scale: their Prefab Root is the frame pivot.
 */
export function mergedPrefabComponentsForClass(options: {
  classId: string;
  parentOf: (classId: string) => string | null | undefined;
  graphs: Readonly<Record<string, PrefabTemplateGraph | undefined>>;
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
  // Null only when no Class of the lineage ever authored components; one that removed all of its own is an empty template.
  if (!hasLocal && !chain.some((id) => Array.isArray(options.graphs[id]?.components))) return null;
  const local = hasLocal ? graph.components! : [];
  const merged = mergePrefabComponents(ancestors, local);
  if (chain.includes("SceneLayerActor")) return merged;
  return applyRootScaleToComponents(merged, resolveRootScale(
    [options.classId, ...chain].map((id) => options.graphs[id]?.actorDefaults),
  ));
}

/**
 * The project Classes `classId` is built from, itself first, when none of their graphs lists components; null when one
 * does, or when the lineage is not known whole (a Class whose file is gone). `mergedPrefabComponentsForClass` has no
 * template for such a lineage, but its instances can still hold rows from before (its first component undone, a new
 * parent): once the graphs are known to be whole, instances follow `NO_TEMPLATE`. A closed Class's graph comes from its
 * header, which can leave out what its file has, so `DocumentEditingService.syncPrefabInstances` reads those files first.
 */
export function componentlessLineage(options: {
  classId: string;
  parentOf: (classId: string) => string | null | undefined;
  graphs: Readonly<Record<string, PrefabTemplateGraph | undefined>>;
}): string[] | null {
  const chain = walkAncestry(options.classId, (id) => options.parentOf(id) ?? null);
  if (chain.at(-1) !== "Object") return null;
  const classes = chain.filter((id) => !isEngineClassId(id));
  const componentless = classes.length > 0 && classes.every((id) => {
    const graph = options.graphs[id];
    return graph !== undefined && !Array.isArray(graph.components);
  });
  return componentless ? classes : null;
}

export function prefabTemplatesByClassId(options: {
  classIds: readonly string[];
  parentOf: (classId: string) => string | null | undefined;
  graphs: Readonly<Record<string, PrefabTemplateGraph | undefined>>;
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
    classGraphs: Readonly<Record<string, PrefabTemplateGraph | undefined>>;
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
      const lineage = { classId: actor.classId, parentOf: sources.parentOf, graphs: sources.classGraphs };
      const template = actor.prefabGuid
        ? sources.prefabComponents(actor.prefabGuid)
        : mergedPrefabComponentsForClass(lineage) ?? (componentlessLineage(lineage) && NO_TEMPLATE);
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
    const memberId = variableOverrideMemberId(key);
    if (memberId !== null) {
      if (jsonEqual(component.variables?.[memberId], prefab.variables?.[memberId])) keys.delete(key);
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
        for (const memberId of new Set([...Object.keys(before.variables ?? {}), ...Object.keys(component.variables ?? {})])) {
          if (!jsonEqual(before.variables?.[memberId], component.variables?.[memberId])) keys.add(variableOverrideKey(memberId));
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
