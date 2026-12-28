import type { GraphEdge, GraphNode, GraphPin, LogicGraph } from "./ir";
import { collapseReroutes } from "./reroute";
import { indexGraph, resolveDataSource, stripExecSuccessors, withResolvedPinTypes } from "./compile-graph-index";

/** A function graph's Output node, which returns the function's outputs. */
const FUNCTION_OUTPUT_NODE_TYPE = "flow.function.output";

function nodesById(graph: LogicGraph): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  for (const node of graph.nodes) {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  }
  return nodes;
}

function pinKind(
  nodes: ReadonlyMap<string, GraphNode>,
  nodeId: string,
  pinId: string,
): GraphPin["kind"] | undefined {
  return nodes.get(nodeId)?.pins.find((pin) => pin.id === pinId)?.kind;
}

/**
 * Trigger entries `compileGraph` emits one export for. Keep this as the
 * single source of truth used by compile.ts.
 *
 * Catalog events, `flow.entry`, and exec-out-only nodes with no incoming
 * exec (function Input, input/BT/anim events). A node with an exec input is
 * a statement, never a trigger: Call Custom Event and Call Parent Event share
 * the `flow.event` prefix but run where they are wired. A graph with none of
 * these runs from a function Output node without exec pins: the body of a
 * Pure function whose signature has no exec pins returns what it reads.
 */
export function entryNodes(graph: LogicGraph): GraphNode[] {
  const nodes = nodesById(graph);
  const hasIncoming = new Set(
    graph.edges
      .filter((e) => pinKind(nodes, e.sourceNodeId, e.sourcePinId) === "exec")
      .map((e) => e.targetNodeId),
  );
  const entries = graph.nodes.filter((n) => {
    const hasExecIn = n.pins.some(
      (p) => p.kind === "exec" && p.direction === "in",
    );
    if (hasExecIn) return false;
    if (n.typeId.startsWith("flow.event") || n.typeId === "flow.entry") {
      return true;
    }
    const hasExecOut = n.pins.some(
      (p) => p.kind === "exec" && p.direction === "out",
    );
    return hasExecOut && !hasIncoming.has(n.id);
  });
  if (entries.length > 0) return entries;
  const dataOnlyReturn = graph.nodes.find(
    (n) => n.typeId === FUNCTION_OUTPUT_NODE_TYPE && !n.pins.some((p) => p.kind === "exec"),
  );
  return dataOnlyReturn ? [dataOnlyReturn] : [];
}

/** What an Animation Graph's rule or state graph evaluates: it has no events, and runs whatever these read. */
const ANIM_SINK_TYPES: ReadonlySet<string> = new Set([
  "anim.rule.enterState", "anim.rule.exitState", "anim.pose.output", "anim.frame.output",
]);

function isAnimSink(node: GraphNode): boolean {
  return ANIM_SINK_TYPES.has(node.typeId);
}

function isDataOnly(node: GraphNode): boolean {
  return !node.pins.some((p) => p.kind === "exec");
}

/**
 * Node ids that `compileGraph` / `compileTransitionRuleGraph` would emit:
 * trigger entries, exec-reachable successors, and data-only pures those
 * nodes read. Isolated leftover nodes are omitted (match the emitted
 * program, not compileGraph's extra ensurePure-all loop). Reroutes are never compiled: wires
 * through them count as direct wires. A `skipped` node (`isSkippedNode`) is never compiled: a
 * skipped entry starts nothing, exec continues past a skipped node (`stripExecSuccessors`), and a
 * read of a skipped node's output reaches what it passes through (`resolveDataSource`).
 */
export function compiledNodeIds(
  graph: LogicGraph,
  skipped: (node: GraphNode) => boolean = () => false,
): Set<string> {
  const compiled = new Set<string>();
  for (const root of compiledNodeIdsByEntry(graph, skipped)) {
    for (const id of root.nodeIds) compiled.add(id);
  }
  return compiled;
}

/** One emitted function and the nodes it runs or evaluates. */
export type CompiledEntryNodes = {
  /** The entry node; for a transition rule graph, its first rule sink; for a state graph, its Output Pose or Output Frame. */
  entry: GraphNode;
  nodeIds: ReadonlySet<string>;
};

/**
 * `compiledNodeIds` split by the function that emits each node, in `entryNodes` order: an
 * entry's exec-reachable nodes and the data-only pures they read. A node reached from two
 * entries is in both, since each emitted function runs its own copy, and an impure node's
 * outputs are locals of that function (`compile-expressions.ts`), so another entry never sees
 * them. A transition rule graph's sinks share one function and so one group, after the entries, as a state graph's output does.
 */
export function compiledNodeIdsByEntry(
  graph: LogicGraph,
  skipped: (node: GraphNode) => boolean = () => false,
): CompiledEntryNodes[] {
  graph = collapseReroutes(graph);
  const anySkipped = graph.nodes.some(skipped);
  // Passthrough matches pins by type, as the compiler does after resolving wildcards.
  if (anySkipped) graph = withResolvedPinTypes(graph);
  const nodes = nodesById(graph);
  const index = indexGraph(graph);
  // Exec successors by source node, and data wires by target node.
  const execNext = new Map<string, string[]>();
  const dataIn = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const source = pinKind(nodes, edge.sourceNodeId, edge.sourcePinId);
    const target = pinKind(nodes, edge.targetNodeId, edge.targetPinId);
    if (source === "exec" && target === "exec") {
      const list = execNext.get(edge.sourceNodeId);
      if (list) list.push(edge.targetNodeId);
      else execNext.set(edge.sourceNodeId, [edge.targetNodeId]);
    } else if (source === "data" && target === "data") {
      const list = dataIn.get(edge.targetNodeId);
      if (list) list.push(edge);
      else dataIn.set(edge.targetNodeId, [edge]);
    }
  }

  const reachFrom = (roots: readonly GraphNode[]): Set<string> => {
    const compiled = new Set<string>();
    const reached = new Set<string>();
    const queue: string[] = [];
    const seed = (id: string) => {
      if (reached.has(id)) return;
      reached.add(id);
      queue.push(id);
      const node = nodes.get(id);
      if (!node || !skipped(node)) compiled.add(id);
    };
    for (const root of roots) seed(root.id);
    while (queue.length > 0) {
      const id = queue.pop()!;
      const node = nodes.get(id);
      const next = node && skipped(node)
        ? stripExecSuccessors(index, node).map((edge) => edge.targetNodeId)
        : execNext.get(id) ?? [];
      for (const target of next) seed(target);
    }

    // Data-only pures read by any compiled node, transitively, past skipped nodes.
    const readers = [...compiled];
    while (readers.length > 0) {
      for (const edge of dataIn.get(readers.pop()!) ?? []) {
        const resolved = anySkipped
          ? resolveDataSource(index, edge, skipped)
          : undefined;
        const sourceId = resolved ? (resolved.kind === "live" ? resolved.node.id : undefined) : edge.sourceNodeId;
        if (sourceId === undefined || compiled.has(sourceId)) continue;
        const source = nodes.get(sourceId);
        if (!source || !isDataOnly(source)) continue;
        compiled.add(sourceId);
        readers.push(sourceId);
      }
    }
    return compiled;
  };

  const groups: CompiledEntryNodes[] = entryNodes(graph)
    .filter((entry) => !skipped(entry))
    .map((entry) => ({ entry, nodeIds: reachFrom([entry]) }));
  const sinks = graph.nodes.filter(isAnimSink);
  if (sinks.length > 0) groups.push({ entry: sinks[0]!, nodeIds: reachFrom(sinks) });
  return groups;
}
