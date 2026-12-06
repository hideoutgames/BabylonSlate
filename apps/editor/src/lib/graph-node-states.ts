/**
 * Node enabled states on a Class logic graph (Event Graph, function graphs, Scene and Scene Layer scripts, the
 * Animation Object): the auto-disabled mark seeded default events carry, and the Disable Node and Development Only
 * toggles. The state rules themselves live in `@haptic/scripting` (`node-enabled-state.ts`).
 */
import type { SerializedGraph } from "@haptic/core";
import {
  AUTO_DISABLED_PROPERTY,
  canSetNodeEnabledState,
  ENABLED_STATE_PROPERTY,
  nodeEnabledState,
  toggledNodeEnabledStates,
  withNodeEnabledState,
  type NodeEnabledState,
} from "@haptic/scripting";

type GraphNode = SerializedGraph["nodes"][number];
type GraphSlice = { nodes: GraphNode[]; edges: SerializedGraph["edges"] };

/** The nodes of `slice` that keep the auto-disabled mark while wired, without it; the same array when none does. */
function clearSlice<T extends GraphSlice>(slice: T): T {
  if (!slice.nodes.some((node) => node.data[AUTO_DISABLED_PROPERTY] !== undefined)) return slice;
  const wired = new Set<string>();
  for (const edge of slice.edges) {
    wired.add(edge.source);
    wired.add(edge.target);
  }
  let changed = false;
  const nodes = slice.nodes.map((node) => {
    if (node.data[AUTO_DISABLED_PROPERTY] === undefined || !wired.has(node.id)) return node;
    changed = true;
    const data = { ...node.data };
    delete data[AUTO_DISABLED_PROPERTY];
    return { ...node, data };
  });
  return changed ? { ...slice, nodes } : slice;
}

/**
 * `graph` with the auto-disabled mark removed from every node that now has a wire, in the Event Graph and every
 * function graph. A default event becomes a normal event on its first wire and stays one when the wire goes, so the
 * mark is never added back. Returns `graph` itself when no node changes.
 */
export function clearAutoDisabledOnWiredNodes(graph: SerializedGraph): SerializedGraph {
  const main = clearSlice({ nodes: graph.nodes, edges: graph.edges });
  let functionGraphs = graph.functionGraphs;
  for (const [id, slice] of Object.entries(graph.functionGraphs ?? {})) {
    const cleared = clearSlice(slice);
    if (cleared !== slice) functionGraphs = { ...functionGraphs, [id]: cleared };
  }
  if (main.nodes === graph.nodes && functionGraphs === graph.functionGraphs) return graph;
  return { ...graph, nodes: main.nodes, ...(functionGraphs ? { functionGraphs } : {}) };
}

/** Node data without the auto-disabled mark: a pasted or duplicated event is one the user added. */
export function withoutAutoDisabled(data: Record<string, unknown>): Record<string, unknown> {
  if (data[AUTO_DISABLED_PROPERTY] === undefined) return data;
  const next = { ...data };
  delete next[AUTO_DISABLED_PROPERTY];
  return next;
}

/**
 * A data patch that gives a node `state` through `withNodeEnabledState`: the state, or undefined to remove it at its
 * type's default, and the auto-disabled mark removed. Patch writers drop keys set to undefined.
 */
export function nodeEnabledStatePatch(
  typeId: string,
  data: Record<string, unknown>,
  state: NodeEnabledState,
): Record<string, unknown> {
  const next = withNodeEnabledState(typeId, data, state);
  return { [ENABLED_STATE_PROPERTY]: next[ENABLED_STATE_PROPERTY], [AUTO_DISABLED_PROPERTY]: undefined };
}

/** A node's type id as the enabled state reads it. */
function nodeTypeId(node: GraphNode): string {
  return typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;
}

/** The nodes of `nodes` with these ids that have an enabled state, in graph order. */
export function stateNodes(nodes: readonly GraphNode[], nodeIds: readonly string[]): GraphNode[] {
  const ids = new Set(nodeIds);
  return nodes.filter((node) => ids.has(node.id) && canSetNodeEnabledState(nodeTypeId(node)));
}

/** A node as the state helpers read it. */
export function statefulNode(node: GraphNode): { typeId: string; properties: Record<string, unknown> } {
  return { typeId: nodeTypeId(node), properties: node.data };
}

export type NodeStateToggle = Exclude<NodeEnabledState, "enabled">;

/**
 * What the Disable Node or Development Only toggle does to these nodes: whether every one already has the state (so
 * the toggle takes it off), or null when none of them can have one.
 */
export function nodeStateToggle(
  nodes: readonly GraphNode[],
  nodeIds: readonly string[],
  target: NodeStateToggle,
): { all: boolean } | null {
  const targets = stateNodes(nodes, nodeIds);
  if (targets.length === 0) return null;
  return { all: targets.every((node) => nodeEnabledState(statefulNode(node)) === target) };
}

/**
 * The graph with Disable Node or Development Only toggled on the nodes `nodeIds` names in the open slice (the Event
 * Graph, or function `functionId`): nodes without an enabled state are left alone. Null when nothing changes.
 */
export function toggleNodeEnabledState(
  graph: SerializedGraph,
  nodeIds: readonly string[],
  target: NodeStateToggle,
  functionId?: string | null,
): SerializedGraph | null {
  const slice = functionId ? graph.functionGraphs?.[functionId] : undefined;
  if (functionId && !slice) return null;
  const nodes = slice?.nodes ?? graph.nodes;
  const targets = stateNodes(nodes, nodeIds);
  if (targets.length === 0) return null;
  const states = toggledNodeEnabledStates(targets.map(statefulNode), target);
  const nextById = new Map(targets.map((node, index) => [
    node.id,
    { ...node, data: withNodeEnabledState(nodeTypeId(node), node.data, states[index]!) },
  ]));
  const nextNodes = nodes.map((node) => nextById.get(node.id) ?? node);
  if (slice && functionId) {
    return { ...graph, functionGraphs: { ...graph.functionGraphs, [functionId]: { ...slice, nodes: nextNodes } } };
  }
  return { ...graph, nodes: nextNodes };
}
