import { inverseQuat, quatRotateVector } from "./euler";
import type { Transform, Vec3 } from "./math-rng";
import type { SerializedActor } from "./scene";
import { remapScenePropertyReferences } from "./scene-property-references";
import { numberInRange, type ValueRange } from "./value-range";
import { UNITS_PER_METRE } from "./world-units";

export const SceneStreamingState = {
  Unloaded: "Unloaded",
  Loading: "Loading",
  Loaded: "Loaded",
  Unloading: "Unloading",
} as const;

export type SceneStreamingState =
  (typeof SceneStreamingState)[keyof typeof SceneStreamingState];

export const SCENE_STREAMING_STATES = Object.values(SceneStreamingState);

/** What the numbers of a Scene Streaming component are held to by the Inspector and by a write while the game runs. */
export const SCENE_STREAMING_RANGES = {
  boundsSize: { min: 0 },
  loadDistance: { min: 0 },
  unloadDistance: { min: 0 },
  unloadDelay: { min: 0 },
} as const satisfies Record<string, ValueRange>;

export type SceneStreamingProperties = {
  sceneGuid: string;
  sceneName: string;
  /** Loads the Scene while the player is near its bounds, and unloads it after. */
  autoLoad: boolean;
  /** The box the streamed Scene takes up, in that Scene's own space. The editor fits it to the Scene's content; the game only reads it. */
  boundsCenter: [number, number, number];
  boundsSize: [number, number, number];
  /** The author set the box: choosing another Target Scene no longer fits it. */
  boundsEdited: boolean;
  /** How near the box the player is when the Scene loads, in the world. */
  loadDistance: number;
  /** How far from it a loaded Scene is kept; one below Load Distance counts as that (`sceneStreamingKeepDistance`). */
  unloadDistance: number;
  /** Seconds of game time a loaded Scene stays once nothing wants it. */
  unloadDelay: number;
};

function tripleOr(value: unknown, fallback: readonly [number, number, number], range: ValueRange = {}): [number, number, number] {
  return fallback.map((entry, axis) => numberInRange(Array.isArray(value) ? value[axis] : undefined, entry, range)) as [number, number, number];
}

/** A Scene asset's identity, its authoring label and when it loads by itself; never contains a loaded scene. */
export function normalizeSceneStreamingProperties(value: unknown): SceneStreamingProperties {
  const source = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  return {
    sceneGuid: typeof source.sceneGuid === "string" ? source.sceneGuid.trim() : "",
    sceneName: typeof source.sceneName === "string" ? source.sceneName.trim() : "",
    autoLoad: source.autoLoad === true,
    boundsCenter: tripleOr(source.boundsCenter, [0, 0, 0]),
    boundsSize: tripleOr(source.boundsSize, [10 * UNITS_PER_METRE, 10 * UNITS_PER_METRE, 10 * UNITS_PER_METRE], SCENE_STREAMING_RANGES.boundsSize),
    boundsEdited: source.boundsEdited === true,
    loadDistance: numberInRange(source.loadDistance, 20 * UNITS_PER_METRE, SCENE_STREAMING_RANGES.loadDistance),
    unloadDistance: numberInRange(source.unloadDistance, 30 * UNITS_PER_METRE, SCENE_STREAMING_RANGES.unloadDistance),
    unloadDelay: numberInRange(source.unloadDelay, 10, SCENE_STREAMING_RANGES.unloadDelay),
  };
}

/** How far from its bounds a loaded Scene is kept: never less than where it loads, or it would come and go at once. */
export function sceneStreamingKeepDistance({ loadDistance, unloadDistance }: Pick<SceneStreamingProperties, "loadDistance" | "unloadDistance">): number {
  return Math.max(loadDistance, unloadDistance);
}

/**
 * How far `point` is from the box of a streamed Scene whose origin is at `origin`, in world units: 0 inside it. `flat`
 * leaves out the depth of a 2D world.
 */
export function sceneStreamingDistance(
  origin: Transform, { boundsCenter, boundsSize }: Pick<SceneStreamingProperties, "boundsCenter" | "boundsSize">, point: Vec3, flat = false,
): number {
  const { position: p, rotation, scale: s } = origin;
  const local = quatRotateVector(inverseQuat(rotation), { x: point.x - p.x, y: point.y - p.y, z: point.z - p.z });
  const beyond = (at: number, center: number, size: number, scale: number) => Math.max(0, Math.abs(at - center * scale) - Math.abs(size * scale) / 2);
  return Math.hypot(
    beyond(local.x, boundsCenter[0], boundsSize[0], s.x),
    beyond(local.y, boundsCenter[1], boundsSize[1], s.y),
    flat ? 0 : beyond(local.z, boundsCenter[2], boundsSize[2], s.z),
  );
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
  // The rest of it names nothing of this Scene.
  if (source.$sceneValue === "streamedReference") {
    const streamingActorId = typeof source.streamingActorId === "string" ? idMap.get(source.streamingActorId) : undefined;
    return streamingActorId === null ? null : streamingActorId === undefined ? source : { ...source, streamingActorId };
  }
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

const COPY_ID = "scene-stream:";

/**
 * The id of an actor (`ids`: its own) or component (its actor's and its own) in the streamed copy `instanceId`. Tuple
 * encoding avoids collisions when ids themselves contain separators.
 */
export function streamedCopyId(instanceId: string, ...ids: readonly string[]): string {
  return `${COPY_ID}${JSON.stringify([instanceId, ...ids])}`;
}

/** The ids a streamed copy's actor or component has in its Scene; null for anything that is no part of that. */
export function streamedCopyIds(id: string): string[] | null {
  return id.startsWith(COPY_ID) ? (JSON.parse(id.slice(COPY_ID.length)) as string[]).slice(1) : null;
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
    idMap.set(actor.id, streamedCopyId(options.instanceId, actor.id));
    const components = new Map<string, string>();
    componentIdMaps.set(actor.id, components);
    for (const component of actor.components) {
      if (components.has(component.id)) throw new Error(`Duplicate component id on actor ${actor.id}: ${component.id}`);
      components.set(component.id, streamedCopyId(options.instanceId, actor.id, component.id));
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
