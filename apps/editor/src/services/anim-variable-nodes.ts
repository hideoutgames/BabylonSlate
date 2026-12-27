/**
 * Get and Set Anim Graph Variable of an Enum variable: when the node names the variable and its Target is wired from a
 * component whose Animation Graph is known, its Value is that Enum (`variableEnumGuid` on the node, from which its pins follow).
 * Hydrate and materialize refresh it from the graph, so the canvas, validation, Play and export agree. Any other Value
 * stays a Wildcard, checked when the game sets it.
 */
import { fnv1a, type SerializedGraph } from "@haptic/core";
import { pinDefaultPropertyKey } from "@haptic/scripting";
import type { AnimGraphCatalogEntry } from "../lib/anim-graph-catalog";
import { mergedPrefabViewsForGraph } from "../lib/component-graph-members";
import { wiredSource } from "../lib/reroute-wires";

export const ANIM_VARIABLE_NODE_TYPE_IDS: ReadonlySet<string> = new Set(["anim.actor.getVariable", "anim.actor.setVariable"]);

/**
 * The Enum of the variable `name` of the graph that component `componentId` of a Class runs (the hydrated Class without
 * `classId`; its Animation Graph component without `componentId`): null for a variable of another type, undefined when
 * the component or its graph is not known, or its Animation Graph components do not agree.
 */
export type AnimVariableLookup = (classId: string | undefined, componentId: string | undefined, name: string) => string | null | undefined;

/**
 * The lookup hydrate and materialize use: this Class's own components (`components`, for `classId`), its parents' and the
 * other Classes', and the project's Animation Graphs. Undefined without a catalog: nodes keep the type they were saved with.
 */
export function animVariableLookup(options: {
  animGraphs: readonly AnimGraphCatalogEntry[] | undefined;
  classId?: string;
  components?: SerializedGraph["components"];
  otherClassGraphs?: Record<string, SerializedGraph>;
  parentOf: (id: string) => string | null | undefined;
}): AnimVariableLookup | undefined {
  const { animGraphs, classId: ownClassId, components, otherClassGraphs, parentOf } = options;
  if (!animGraphs) return undefined;
  const byGuid = new Map(animGraphs.map((entry) => [entry.guid, entry]));
  const componentsOf = new Map<string, ReturnType<typeof mergedPrefabViewsForGraph>>();
  return (target, componentId, name) => {
    const classId = target ?? ownClassId;
    const key = classId ?? "";
    let views = componentsOf.get(key);
    if (!views) {
      const graph = classId === ownClassId && components ? { nodes: [], edges: [], components } : classId ? otherClassGraphs?.[classId] : undefined;
      componentsOf.set(key, views = mergedPrefabViewsForGraph({ graph, classId, parentOf, parentGraphs: otherClassGraphs }));
    }
    const found = new Set(views
      .filter((component) => component.classId === "AnimationGraphComponent" && (componentId === undefined || component.id === componentId))
      .map((component) => {
        const guid = component.properties?.graphGuid;
        const entry = typeof guid === "string" ? byGuid.get(guid) : undefined;
        return entry ? entry.enums[name] ?? null : undefined;
      }));
    return found.size === 1 ? [...found][0] : undefined;
  };
}

/** The Enum of the variable a node names, null when its Value is a Wildcard, undefined to keep what it was saved with. */
function namedVariableEnum(
  properties: Record<string, unknown>,
  graph: Pick<SerializedGraph, "nodes" | "edges">,
  nodeId: string,
  lookup: AnimVariableLookup,
): string | null | undefined {
  if (wiredSource(graph, nodeId, "name")) return null;
  const name = properties[pinDefaultPropertyKey("name")];
  if (typeof name !== "string" || !name) return null;
  const source = wiredSource(graph, nodeId, "target");
  // A Target on its way from one wire to another keeps the member the node holds.
  if (!source) return undefined;
  const component = graph.nodes.find((node) => node.id === source.nodeId);
  const data = (component?.data ?? {}) as Record<string, unknown>;
  // Get Component Ref on Self finds the Class's own by its class.
  if ((typeof data.__nodeType === "string" ? data.__nodeType : component?.type) === "component.getNamed") {
    const ownGraph = data.implicitSelf === true && data.componentClassId === "AnimationGraphComponent" && !wiredSource(graph, source.nodeId, "actor");
    return ownGraph ? lookup(undefined, undefined, name) ?? null : null;
  }
  if (typeof data.componentId !== "string" || !data.componentId) return null;
  const classId = data.implicitSelf !== true && typeof data.classId === "string" && data.classId ? data.classId : undefined;
  return lookup(classId, data.componentId, name) ?? null;
}

/**
 * Refreshes a Get or Set Anim Graph Variable node's `variableEnumGuid` in place. A value chosen for another Enum, or
 * for an Enum where the Value is one no longer, goes with it: it named a member of the Enum the node had.
 */
export function applyAnimVariableType(
  typeId: string,
  properties: Record<string, unknown>,
  graph: Pick<SerializedGraph, "nodes" | "edges">,
  nodeId: string,
  lookup: AnimVariableLookup | undefined,
): void {
  if (!ANIM_VARIABLE_NODE_TYPE_IDS.has(typeId) || !lookup) return;
  const guid = namedVariableEnum(properties, graph, nodeId, lookup);
  if (guid === undefined || guid === (properties.variableEnumGuid ?? null)) return;
  if (properties.variableEnumGuid !== undefined) delete properties[pinDefaultPropertyKey("value")];
  if (guid) properties.variableEnumGuid = guid;
  else delete properties.variableEnumGuid;
}

/**
 * `graph` with every Anim Graph Variable node of its Event Graph and function graphs typed as `applyAnimVariableType`
 * does; `graph` itself when none changes. The Inspector edits the stored graph, not the hydrated one, and stores this:
 * a member chosen on a node must be stored with its Enum, which the delete of a member finds it by.
 */
export function stampAnimVariableNodes(graph: SerializedGraph, lookup: AnimVariableLookup | undefined): SerializedGraph {
  if (!lookup) return graph;
  const stamp = (slice: Pick<SerializedGraph, "nodes" | "edges">): SerializedGraph["nodes"] => {
    let changed = false;
    const nodes = slice.nodes.map((node) => {
      const typeId = typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;
      if (!ANIM_VARIABLE_NODE_TYPE_IDS.has(typeId)) return node;
      const data = { ...node.data };
      applyAnimVariableType(typeId, data, slice, node.id, lookup);
      if (data.variableEnumGuid === node.data.variableEnumGuid) return node;
      // Pins stored for the canvas were the other type's; hydration builds them again.
      delete data.__pins;
      changed = true;
      return { ...node, data };
    });
    return changed ? nodes : slice.nodes;
  };
  const nodes = stamp(graph);
  let functionGraphs = graph.functionGraphs;
  for (const [id, slice] of Object.entries(graph.functionGraphs ?? {})) {
    const stamped = stamp(slice);
    if (stamped !== slice.nodes) functionGraphs = { ...functionGraphs, [id]: { ...slice, nodes: stamped } };
  }
  return nodes === graph.nodes && functionGraphs === graph.functionGraphs ? graph
    : { ...graph, nodes, ...(functionGraphs ? { functionGraphs } : {}) };
}

/**
 * A digest of the Enums the Anim Graph Variable nodes of `content` (its Event Graph and function graphs) take, for a
 * compile cache key: a variable that becomes an Enum, or another one, recompiles the Classes that name it. Undefined
 * without such a node, so other keys do not change.
 */
export function animVariablesFingerprint(
  content: Pick<SerializedGraph, "nodes" | "edges" | "functionGraphs">,
  lookup: AnimVariableLookup | undefined,
): string | undefined {
  if (!lookup) return undefined;
  const rows: Array<[string, string | null]> = [];
  for (const slice of [content, ...Object.values(content.functionGraphs ?? {})]) {
    for (const node of slice.nodes ?? []) {
      const data = (node.data ?? {}) as Record<string, unknown>;
      if (!ANIM_VARIABLE_NODE_TYPE_IDS.has(typeof data.__nodeType === "string" ? data.__nodeType : node.type)) continue;
      const guid = namedVariableEnum(data, slice, node.id, lookup);
      if (guid !== undefined) rows.push([node.id, guid]);
    }
  }
  return rows.length > 0 ? fnv1a(JSON.stringify(rows)) : undefined;
}
