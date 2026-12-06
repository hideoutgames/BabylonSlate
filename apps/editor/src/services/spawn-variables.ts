/**
 * Expose On Spawn: the Class variables Spawn Actor and Spawn Actor Deferred
 * take as inputs. The node keeps a snapshot of the picked Class's exposed
 * variables (`spawnVariables`, rows of `SpawnVariableRow`) and its pins follow
 * that snapshot; hydrate and materialize refresh it from the Class and its
 * parents, so the canvas, validation, Play and export agree.
 */
import { fnv1a, type GraphClassMember, type SerializedGraph } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { pinDefaultPropertyKey } from "@haptic/scripting";
import { SPAWN_ACTOR_NODE_TYPE_IDS, type SpawnVariableRow } from "@haptic/scripting-nodes";
import { isInputWired } from "../lib/reroute-wires";

/** The Expose On Spawn rows of a Class, or undefined when the Class is not known here (the node keeps its snapshot). */
export type SpawnVariableLookup = (classId: string) => SpawnVariableRow[] | undefined;

function spawnVariableRow(member: GraphClassMember): SpawnVariableRow {
  const row: SpawnVariableRow = { id: member.id, name: member.name, typeId: member.typeId ?? "float" };
  if (member.typeClassId) row.typeClassId = member.typeClassId;
  if (member.container && member.container !== "single") row.container = member.container;
  if (member.keyTypeId) row.keyTypeId = member.keyTypeId;
  if (member.keyTypeClassId) row.keyTypeClassId = member.keyTypeClassId;
  if (member.signature) row.signature = member.signature;
  if (member.defaultValue !== undefined) row.defaultValue = member.defaultValue;
  return row;
}

/**
 * Whether Spawn Actor can spawn a Class whose parent is `parentClass` (null: a Class document's default, Actor), so its
 * variables offer Expose On Spawn: Actors and Scene Layer Actors, never a Game Instance, a subsystem, a plain Object
 * Class or a Scene's or Scene Layer's script.
 */
export function spawnsAsActor(parentClass: string | null, parentOf: (id: string) => string | null | undefined): boolean {
  return walkAncestry(parentClass ?? "Actor", parentOf).includes("Actor");
}

/** A Class's own Expose On Spawn variables, in declaration order (function locals never). */
export function exposedOwnVariables(members: readonly GraphClassMember[] | undefined): GraphClassMember[] {
  return (members ?? []).filter((member) =>
    member.kind === "variable" && !member.functionId && member.exposeOnSpawn === true && !!member.id && !!member.name);
}

/**
 * The Expose On Spawn variables of `classId` and its parents, parents first, each Class's in declaration order.
 * `graphOf` gives a project Class's graph; an engine Class has none and adds nothing.
 */
export function exposedSpawnVariables(
  classId: string,
  parentOf: (id: string) => string | null | undefined,
  graphOf: (classId: string) => Pick<SerializedGraph, "members"> | undefined,
): SpawnVariableRow[] {
  const rows: SpawnVariableRow[] = [];
  const names = new Set<string>();
  for (const ancestor of walkAncestry(classId, parentOf).reverse()) {
    for (const member of exposedOwnVariables(graphOf(ancestor)?.members)) {
      if (names.has(member.name)) continue;
      names.add(member.name);
      rows.push(spawnVariableRow(member));
    }
  }
  return rows;
}

/**
 * The lookup hydrate and materialize use: this Class's own members (`members`, for `classId`) and the other
 * Classes' graphs. With the other Classes' graphs, a Class none of them is (an engine Class) exposes nothing.
 * Without them only this Class is known, and a spawn node of any other keeps the inputs it was saved with.
 */
export function spawnVariableLookup(options: {
  classId?: string;
  members?: readonly GraphClassMember[];
  otherClassGraphs?: Record<string, SerializedGraph>;
  parentOf: (id: string) => string | null | undefined;
}): SpawnVariableLookup | undefined {
  const { classId, members, otherClassGraphs, parentOf } = options;
  const self = classId && members ? { members: [...members] } : undefined;
  if (!otherClassGraphs && !self) return undefined;
  const graphOf = (id: string) => (id === classId && self ? self : otherClassGraphs?.[id]);
  return (target) => (otherClassGraphs || target === classId ? exposedSpawnVariables(target, parentOf, graphOf) : undefined);
}

/** The Class literal picked on a spawn node's Class pin, trimmed. */
function pickedClassId(properties: Record<string, unknown>): string {
  const value = properties[pinDefaultPropertyKey("classId")];
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Refreshes a Spawn Actor or Spawn Actor Deferred node's `spawnVariables` in place: the picked Class's Expose On
 * Spawn variables, none while the Class pin is wired or empty. A Class `lookup` does not know keeps the saved rows.
 * Inputs set on the node (`default:<pin>`) stay with their pin ids; a removed variable's wire is dropped with its pin.
 */
export function applySpawnVariables(
  typeId: string,
  properties: Record<string, unknown>,
  graph: Pick<SerializedGraph, "nodes" | "edges">,
  nodeId: string,
  lookup: SpawnVariableLookup | undefined,
): void {
  if (!SPAWN_ACTOR_NODE_TYPE_IDS.has(typeId)) return;
  const classId = pickedClassId(properties);
  let rows: SpawnVariableRow[] | undefined;
  if (!classId || isInputWired(graph, nodeId, "classId")) rows = [];
  else rows = lookup?.(classId);
  if (!rows) return;
  if (rows.length > 0) properties.spawnVariables = rows;
  else delete properties.spawnVariables;
}

/**
 * A digest of the Expose On Spawn rows the spawn nodes of `content` (its Event Graph and function graphs) would
 * take, for a compile cache key: a change to a spawned Class's exposed variables recompiles the spawning Class.
 * Undefined when no spawn node picks a Class, so other keys do not change.
 */
export function spawnVariablesFingerprint(
  content: Pick<SerializedGraph, "nodes" | "functionGraphs">,
  lookup: SpawnVariableLookup | undefined,
): string | undefined {
  if (!lookup) return undefined;
  const rows: Record<string, SpawnVariableRow[] | null> = {};
  const nodes = [content.nodes ?? [], ...Object.values(content.functionGraphs ?? {}).map((slice) => slice.nodes ?? [])].flat();
  for (const node of nodes) {
    const data = (node?.data ?? {}) as Record<string, unknown>;
    const typeId = typeof data.__nodeType === "string" ? data.__nodeType : node?.type;
    if (!typeId || !SPAWN_ACTOR_NODE_TYPE_IDS.has(typeId)) continue;
    const classId = pickedClassId(data);
    if (classId && !(classId in rows)) rows[classId] = lookup(classId) ?? null;
  }
  return Object.keys(rows).length > 0 ? fnv1a(JSON.stringify(rows)) : undefined;
}
