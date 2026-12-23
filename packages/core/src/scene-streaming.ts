import type { SerializedActor } from "./scene";
import { remapScenePropertyReferences } from "./scene-property-references";

export const SceneStreamingState = {
  Unloaded: "Unloaded",
  Loading: "Loading",
  Loaded: "Loaded",
  Unloading: "Unloading",
} as const;

export type SceneStreamingState =
  (typeof SceneStreamingState)[keyof typeof SceneStreamingState];

export const SCENE_STREAMING_STATES = Object.values(SceneStreamingState);

export type SceneStreamingProperties = {
  sceneGuid: string;
  sceneName: string;
};

/** Scene asset identity and authoring label; never contains a loaded scene. */
export function normalizeSceneStreamingProperties(value: unknown): SceneStreamingProperties {
  const source = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  return {
    sceneGuid: typeof source.sceneGuid === "string" ? source.sceneGuid.trim() : "",
    sceneName: typeof source.sceneName === "string" ? source.sceneName.trim() : "",
  };
}

/**
 * Remap explicit live references, including nested arrays/maps, without
 * rewriting names, asset guids, or prefab source ids that happen to match.
 */
export function remapSceneStreamingReferences(
  value: unknown,
  idMap: Pick<ReadonlyMap<string, string | null>, "get">,
  componentIds?: Pick<ReadonlyMap<string, string | null>, "get">,
): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => remapSceneStreamingReferences(entry, idMap, componentIds));
  }
  if (value instanceof Map) {
    return new Map([...value].map(([key, entry]) => [
      remapSceneStreamingReferences(key, idMap, componentIds),
      remapSceneStreamingReferences(entry, idMap, componentIds),
    ]));
  }
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  if (source.$sceneValue === "reference" && typeof source.actorId === "string" && idMap.get(source.actorId) === null) return null;
  const typedReference = typeof source.classId === "string"
    || source.kind === "objectRef";
  const referenceId = (id: string, component: boolean): string | null => {
    const mapped = component ? componentIds?.get(id) : undefined;
    if (mapped !== undefined) return mapped;
    const actor = idMap.get(id);
    return actor === undefined ? id : actor;
  };
  const typedComponent = typeof source.classId === "string" && source.classId.endsWith("Component");
  // An explicit null mapping clears a live reference as a whole. Unmapped
  // identities remain unchanged, including project assets and external refs
  // that scene streaming intentionally retains.
  if (typedReference && [source.guid, source.id].some((id) =>
    typeof id === "string" && referenceId(id, typedComponent) === null,
  )) return null;
  return Object.fromEntries(Object.entries(source).map(([key, entry]) => {
    if (key === "actorIds" && Array.isArray(entry)) {
      return [key, entry.flatMap((id) => {
        if (typeof id !== "string") return [remapSceneStreamingReferences(id, idMap, componentIds)];
        const mapped = referenceId(id, false);
        return mapped === null ? [] : [mapped];
      })];
    }
    const typedIdentity = typedReference && (key === "guid" || key === "id");
    const componentIdentity = /Component(?:Id|Guid)$/.test(key)
      || key === "componentId" || key === "componentGuid"
      || (typedIdentity && typeof source.classId === "string" && source.classId.endsWith("Component"));
    const liveIdentity = componentIdentity || /Actor(?:Id|Guid)$/.test(key)
      || key === "actorId" || key === "actorGuid" || typedIdentity;
    return [key, liveIdentity && typeof entry === "string"
      ? referenceId(entry, componentIdentity)
      : remapSceneStreamingReferences(entry, idMap, componentIds)];
  }));
}

export type SceneStreamingActorClone = {
  actors: SerializedActor[];
  idMap: Map<string, string>;
  componentIdMaps: Map<string, Map<string, string>>;
};

/** Runtime realization yields between actor work to keep async streaming responsive. */
export function* cloneSceneStreamingActorsSteps(
  source: readonly SerializedActor[],
  options: { instanceId: string; parentActorId: string },
): Generator<void, SceneStreamingActorClone, unknown> {
  const idMap = new Map<string, string>();
  const componentIdMaps = new Map<string, Map<string, string>>();
  const componentCounts = new Map<string, number>();
  for (const actor of source) {
    if (idMap.has(actor.id)) throw new Error(`Duplicate scene actor id: ${actor.id}`);
    // Tuple encoding avoids collisions when ids themselves contain separators.
    idMap.set(actor.id, `scene-stream:${JSON.stringify([options.instanceId, actor.id])}`);
    const components = new Map<string, string>();
    componentIdMaps.set(actor.id, components);
    for (const component of actor.components) {
      if (components.has(component.id)) throw new Error(`Duplicate component id on actor ${actor.id}: ${component.id}`);
      components.set(component.id, `scene-stream:${JSON.stringify([options.instanceId, actor.id, component.id])}`);
      componentCounts.set(component.id, (componentCounts.get(component.id) ?? 0) + 1);
    }
    yield;
  }
  // Globally unique component references remain available to scene scripts;
  // repeated local component ids resolve through their owning actor instead.
  for (const components of componentIdMaps.values()) {
    for (const [id, liveId] of components) {
      if (componentCounts.get(id) === 1 && !idMap.has(id)) idMap.set(id, liveId);
    }
    yield;
  }
  const actorIds = new Set(source.map((actor) => actor.id));
  const actors: SerializedActor[] = [];
  for (const actor of source) {
    const copy = structuredClone(actor);
    const componentIds = componentIdMaps.get(actor.id)!;
    // Typed references resolve through the actor they name, the others through this one.
    const remap = (values: Record<string, unknown>) =>
      remapSceneStreamingReferences(remapScenePropertyReferences(values, idMap, componentIdMaps), idMap, componentIds) as Record<string, unknown>;
    actors.push({
      ...copy,
      ...(copy.properties ? { properties: remap(copy.properties) } : {}),
      ...(copy.variables ? { variables: remap(copy.variables) } : {}),
      id: idMap.get(actor.id)!,
      parentId: actor.parentId && actorIds.has(actor.parentId)
        ? idMap.get(actor.parentId)!
        : options.parentActorId,
      folderId: null,
      components: copy.components.map((component) => ({
        ...component,
        id: componentIds.get(component.id)!,
        sourceId: component.sourceId ?? component.id,
        parentId: component.parentId && componentIds.has(component.parentId)
          ? componentIds.get(component.parentId)!
          : null,
        properties: remap(component.properties),
        ...(component.variables ? { variables: remap(component.variables) } : {}),
      })),
    });
    yield;
  }
  return { actors, idMap, componentIdMaps };
}
