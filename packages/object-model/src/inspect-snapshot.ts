import { formatValue, serializeTransform } from "@haptic/core";
import { variableKey } from "./class-registry";
import { EngineObject } from "./objects";
import type { Actor } from "./objects";
import type { World } from "./world";

export type DebugInspectKind =
  | "gameInstance"
  | "subsystem"
  | "actor"
  | "component";

export type DebugInspectNode = {
  id: string;
  kind: DebugInspectKind;
  label: string;
  classId: string;
  /** Most-specific class first, resolved by the runtime ClassRegistry. */
  ancestry?: string[];
  parentId: string | null;
  transform?: ReturnType<typeof serializeTransform>;
  /** By the key the object keeps each value under: the engine's own by name, a Class variable by `variableKey`. */
  variables: Record<string, unknown>;
  /** Class-def types by the same keys; collections use array:<type> or map:<keyType>=><type>. */
  variableTypes?: Record<string, string>;
};

export type DebugInspectSnapshot = {
  tickIndex: number;
  nodes: DebugInspectNode[];
};

function inspectLabel(
  variables: Map<string, unknown>,
  classId: string,
): string {
  const name = variables.get("name");
  return typeof name === "string" && name.length > 0 ? name : classId;
}

function actorParentId(actor: Actor): string | null {
  const parentId = actor.getVariable("parentId");
  return typeof parentId === "string" && parentId.length > 0 ? parentId : null;
}

function sortedSanitizedVariables(
  variables: Map<string, unknown>,
): Record<string, unknown> {
  const keys = [...variables.keys()].sort();
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    out[key] = sanitizeInspectValue(variables.get(key));
  }
  return out;
}

function classVariableTypes(
  world: World,
  classId: string,
  variables: Record<string, unknown>,
): Record<string, string> | undefined {
  const types: Record<string, string> = {};
  for (const def of world.classRegistry.inheritedVariables(classId)) {
    const key = variableKey(def);
    if (Object.hasOwn(variables, key)) {
      const keyType = def.keyTypeId === "struct" && def.keyTypeClassId === "engine:TagContainer"
        ? "struct:engine:TagContainer" : def.keyTypeId ?? "string";
      // Built-in Structures carry their id (`struct:engine:FloatRange`) so the Play Inspector can pick an editor.
      const type = def.type === "struct" && def.typeClassId?.startsWith("engine:") ? `struct:${def.typeClassId}` : def.type;
      types[key] = def.container === "array" ? `array:${type}`
        : def.container === "map" ? `map:${keyType}=>${type}` : type;
    }
  }
  return Object.keys(types).length > 0 ? types : undefined;
}

/** JSON-safe inspect values: primitives stay; Object → guid/classId; cycles stringify. */
export function sanitizeInspectValue(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  // Primitives answer what the JSON round trip below gives them, without it.
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
  if (value instanceof EngineObject) {
    return { guid: value.guid, classId: value.classId };
  }
  try {
    return JSON.parse(
      JSON.stringify(value, (_key, current) => {
        if (current instanceof EngineObject) {
          return { guid: current.guid, classId: current.classId };
        }
        if (
          typeof current === "function" ||
          typeof current === "symbol" ||
          typeof current === "bigint"
        ) {
          return formatValue(current);
        }
        if (current instanceof Map) {
          const entries = [...current];
          return entries.every(([key]) => typeof key === "string")
            ? Object.fromEntries(entries)
            : entries.map(([key, entryValue]) => ({ key, value: entryValue }));
        }
        return current;
      }),
    );
  } catch {
    return formatValue(value);
  }
}

function visitActor(
  actor: Actor,
  parentId: string | null,
  children: Map<string, Actor[]>,
  visited: Set<Actor>,
  nodes: DebugInspectNode[],
  world: World,
): void {
  visited.add(actor);
  const variables = sortedSanitizedVariables(actor.variables);
  nodes.push({
    id: actor.guid,
    kind: "actor",
    label: inspectLabel(actor.variables, actor.classId),
    classId: actor.classId,
    ancestry: world.classRegistry.ancestry(actor.classId),
    parentId,
    transform: serializeTransform(actor.transform),
    variables,
    variableTypes: classVariableTypes(world, actor.classId, variables),
  });
  for (const component of actor.components) {
    const componentVariables = sortedSanitizedVariables(component.variables);
    nodes.push({
      id: component.guid,
      kind: "component",
      label: component.displayName ?? inspectLabel(component.variables, component.classId),
      classId: component.classId,
      ancestry: world.classRegistry.ancestry(component.classId),
      parentId: actor.guid,
      transform: serializeTransform(component.transform),
      variables: componentVariables,
      variableTypes: classVariableTypes(
        world,
        component.classId,
        componentVariables,
      ),
    });
  }
  for (const child of children.get(actor.guid) ?? []) {
    if (!visited.has(child)) visitActor(child, actorParentId(child), children, visited, nodes, world);
  }
}

/** Follows parent links from `start` until they loop; the loop's first-spawned member. */
function firstSpawnedCycleMember(
  start: Actor,
  byGuid: ReadonlyMap<string, Actor>,
  spawnOrder: ReadonlyMap<Actor, number>,
): Actor {
  const path: Actor[] = [];
  const position = new Map<Actor, number>();
  let actor = start;
  while (!position.has(actor)) {
    position.set(actor, path.length);
    path.push(actor);
    const parent = byGuid.get(actorParentId(actor) ?? "");
    // An actor without a live parent is a root, so this never happens here.
    if (!parent) return start;
    actor = parent;
  }
  let first = actor;
  for (const member of path.slice(position.get(actor))) {
    if (spawnOrder.get(member)! < spawnOrder.get(first)!) first = member;
  }
  return first;
}

function rootObjectNode(
  object: EngineObject,
  kind: "gameInstance" | "subsystem",
  world: World,
): DebugInspectNode {
  const variables = sortedSanitizedVariables(object.variables);
  return {
    id: object.guid,
    kind,
    label: inspectLabel(object.variables, object.classId),
    classId: object.classId,
    ancestry: world.classRegistry.ancestry(object.classId),
    parentId: null,
    variables,
    variableTypes: classVariableTypes(world, object.classId, variables),
  };
}

/** Live Play inspector tree. Separate from harness world snapshots. */
export function createDebugInspectSnapshot(world: World): DebugInspectSnapshot {
  const nodes: DebugInspectNode[] = [];
  const gi = world.gameInstance;
  if (gi) nodes.push(rootObjectNode(gi, "gameInstance", world));
  // GameSubsystems, then the current main Scene's SceneSubsystems.
  for (const subsystem of [
    ...world.getGameSubsystems(),
    ...world.getSceneSubsystems(),
  ]) {
    nodes.push(rootObjectNode(subsystem, "subsystem", world));
  }

  const actors = [...world.getActors()];
  const byGuid = new Map(actors.map((actor) => [actor.guid, actor]));
  const children = new Map<string, Actor[]>();
  const roots: Actor[] = [];
  for (const actor of actors) {
    const parentId = actorParentId(actor);
    if (parentId && byGuid.has(parentId)) {
      const list = children.get(parentId) ?? [];
      list.push(actor);
      children.set(parentId, list);
    } else {
      roots.push(actor);
    }
  }
  const visited = new Set<Actor>();
  for (const root of roots) visitActor(root, actorParentId(root), children, visited, nodes, world);
  // Every actor left is in, or hangs off, a parent cycle, which has no root:
  // the cycle's first member in spawn order is listed at the top level (its
  // parent link cut) and everything else nests under it.
  const spawnOrder = new Map(actors.map((actor, index) => [actor, index]));
  for (const actor of actors) {
    if (visited.has(actor)) continue;
    visitActor(firstSpawnedCycleMember(actor, byGuid, spawnOrder), null, children, visited, nodes, world);
  }

  return {
    tickIndex: world.clock.tickIndex,
    nodes,
  };
}
