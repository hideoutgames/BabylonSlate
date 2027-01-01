import type { GraphEdge, GraphNode, GraphPin, LogicGraph } from "./ir";
import { findPin } from "./ir";
import type { PinType } from "./types";
import { skippedNodePassthroughPin } from "./node-enabled-state";
import { pinTypeKey, resolveWildcardPinTypes } from "./wildcard-resolve";

/** Node, incoming and outgoing edge lookups built once per compile. */
export type GraphIndex = {
  node(nodeId: string): GraphNode | undefined;
  /** First edge into an input pin, in authored edge order. */
  incoming(nodeId: string, pinId: string): GraphEdge | undefined;
  /** Edges leaving a node, in authored edge order. */
  outgoing(nodeId: string): readonly GraphEdge[];
};

export function indexGraph(graph: LogicGraph): GraphIndex {
  const nodes = new Map<string, GraphNode>();
  for (const node of graph.nodes) {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  }
  const incoming = new Map<string, GraphEdge>();
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const key = `${edge.targetNodeId}\0${edge.targetPinId}`;
    if (!incoming.has(key)) incoming.set(key, edge);
    const leaving = outgoing.get(edge.sourceNodeId);
    if (leaving) leaving.push(edge);
    else outgoing.set(edge.sourceNodeId, [edge]);
  }
  return {
    node: (nodeId) => nodes.get(nodeId),
    incoming: (nodeId, pinId) => incoming.get(`${nodeId}\0${pinId}`),
    outgoing: (nodeId) => outgoing.get(nodeId) ?? [],
  };
}

/** Codegen sees concrete pin types; the authored graph keeps its wildcards. */
export function withResolvedPinTypes(graph: LogicGraph): LogicGraph {
  const resolved = resolveWildcardPinTypes(graph).resolved;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      pins: node.pins.map((pin) => ({
        ...pin,
        type: resolved.get(pinTypeKey(node.id, pin.id)) ?? pin.type,
      })),
    })),
  };
}

function isPassthroughExecOut(pin: GraphPin): boolean {
  return (
    pin.kind === "exec" &&
    pin.direction === "out" &&
    (pin.name === "then" || pin.name.startsWith("then_") || pin.runsWhenSkipped === true)
  );
}

/**
 * Skip-as-no-op: continue at `then` and then at each output that says so (`GraphPin.runsWhenSkipped`: a Tween's
 * Completed), or at Sequence `then_*` pins in order.
 * Exclusive Branch true/false (and any other multi-out that is not `then`)
 * are not entered — the stripped node cannot choose an arm.
 */
export function stripExecSuccessors(index: GraphIndex, node: GraphNode) {
  const passthrough = node.pins.filter(isPassthroughExecOut);
  if (passthrough.length > 0) {
    return passthrough.flatMap((out) => execSuccessorEdges(index, node.id, out.id));
  }
  const outs = node.pins.filter(
    (pin) => pin.kind === "exec" && pin.direction === "out",
  );
  if (outs.length === 1) {
    return execSuccessorEdges(index, node.id, outs[0]!.id);
  }
  return [];
}

/** Whether a skipped `node` passes execution on through its output `pinId` (`stripExecSuccessors`). */
export function skippedPassesOn(node: GraphNode, pinId: string): boolean {
  const outs = node.pins.filter((pin) => pin.kind === "exec" && pin.direction === "out"), passing = outs.filter(isPassthroughExecOut);
  return (passing.length > 0 ? passing : outs.length === 1 ? outs : []).some((pin) => pin.id === pinId);
}

/**
 * Exec outputs named by pin id, or by display name when no pin has that id
 * (generic `then`, `ctx.branch` arms). Ids keep a case such as "Default" or a
 * Title Case label from also matching another pin's name.
 */
function execOutPins(node: GraphNode, pinRef?: string): GraphPin[] {
  const outs = node.pins.filter(
    (pin) => pin.kind === "exec" && pin.direction === "out",
  );
  if (pinRef === undefined) return outs;
  const byId = outs.filter((pin) => pin.id === pinRef);
  return byId.length > 0 ? byId : outs.filter((pin) => pin.name === pinRef);
}

/** An exec wire followed to its target; `GraphEdge` fits. */
export type ExecTarget = {
  id: string;
  targetNodeId: string;
  targetPinId: string;
  /** The authored wires a collapsed Reroute chain replaced (`GraphEdge.viaEdgeIds`). */
  viaEdgeIds?: readonly string[];
};

/** The authored wire ids an exec wire stands for: every segment of a collapsed Reroute chain. */
export function traceEdgeIds(edge: Pick<ExecTarget, "id" | "viaEdgeIds">): readonly string[] {
  return edge.viaEdgeIds ?? [edge.id];
}

export function execSuccessorEdges(
  index: GraphIndex,
  nodeId: string,
  pinRef?: string,
): ExecTarget[] {
  const node = index.node(nodeId);
  if (!node) return [];
  const leaving = index.outgoing(nodeId);
  const result: ExecTarget[] = [];
  for (const out of execOutPins(node, pinRef)) {
    for (const e of leaving) {
      if (e.sourcePinId === out.id) {
        result.push({
          id: e.id,
          targetNodeId: e.targetNodeId,
          targetPinId: e.targetPinId,
          ...(e.viaEdgeIds ? { viaEdgeIds: e.viaEdgeIds } : {}),
        });
      }
    }
  }
  return result;
}

export function entryPinMatches(
  node: GraphNode,
  pinRef: string,
  entryPinId: string | undefined,
): boolean {
  if (!entryPinId) {
    const preferred = pinForCodegen(node, pinRef, "in");
    if (!preferred) return false;
    const execIns = node.pins.filter(
      (p) => p.kind === "exec" && p.direction === "in",
    );
    if (execIns.length <= 1) return true;
    return preferred.id === execIns[0]?.id;
  }
  const pin = findPin(node, entryPinId);
  return !!pin && (pin.id === pinRef || pin.name === pinRef);
}

/**
 * Where a wired data input's value comes from once skipped nodes are looked through:
 * - `live`: an output of a node that runs (or a dangling wire's missing end is not this).
 * - `literal`: the unwired passthrough input `pin` of a skipped node, read as that node's literal.
 * - `default`: nothing passes through (a skipped node without a passthrough input, a dangling
 *   wire or a passthrough cycle): the reader gets the default value of the skipped output it is wired to (`pin`), or of
 *   its own type where there is none.
 */
export type ResolvedDataSource =
  | { kind: "live"; node: GraphNode; pin: GraphPin }
  | { kind: "literal"; node: GraphNode; pin: GraphPin }
  | { kind: "default"; pin?: GraphPin };

const DEFAULT_SOURCE: ResolvedDataSource = { kind: "default" };

/**
 * The source a data wire reads, following skipped nodes (`skipped`) through their passthrough
 * inputs (`skippedNodePassthroughPin`): the one rule every reader of a skipped node's output uses.
 */
export function resolveDataSource(
  index: GraphIndex,
  edge: Pick<GraphEdge, "sourceNodeId" | "sourcePinId">,
  skipped: (node: GraphNode) => boolean,
): ResolvedDataSource {
  const seen = new Set<string>();
  let current = edge, read: GraphPin | undefined;
  for (;;) {
    const node = index.node(current.sourceNodeId);
    const pin = node && findPin(node, current.sourcePinId);
    if (!node || !pin) return DEFAULT_SOURCE;
    if (!skipped(node)) return { kind: "live", node, pin };
    read ??= pin;
    const through = skippedNodePassthroughPin(node, pin);
    if (!through) return { kind: "default", pin: read };
    const key = `${node.id}\0${through.id}`;
    if (seen.has(key)) return DEFAULT_SOURCE;
    seen.add(key);
    const next = index.incoming(node.id, through.id);
    if (!next) return { kind: "literal", node, pin: through };
    current = next;
  }
}

/**
 * The graph as its data flows once skipped nodes are looked through: a data wire out of a skipped
 * node is rewired from its live source (`resolveDataSource`) or removed when nothing live passes
 * through, and data wires into a skipped node are removed, since it reads nothing. Exec wires stay.
 * Analyses that count a value's readers or follow its owners (sharing, copy-on-write, constant
 * folding) see who really reads what. Returns `graph` itself when no node is skipped.
 */
export function withSkippedDataResolved(
  graph: LogicGraph,
  index: GraphIndex,
  skipped: (node: GraphNode) => boolean,
): LogicGraph {
  if (!graph.nodes.some(skipped)) return graph;
  const edges: GraphEdge[] = [];
  for (const edge of graph.edges) {
    const source = index.node(edge.sourceNodeId);
    const target = index.node(edge.targetNodeId);
    const kind = source && findPin(source, edge.sourcePinId)?.kind;
    if (kind !== "data") {
      edges.push(edge);
      continue;
    }
    if (target && skipped(target)) continue;
    if (!skipped(source!)) {
      edges.push(edge);
      continue;
    }
    const resolved = resolveDataSource(index, edge, skipped);
    if (resolved.kind === "live") edges.push({ ...edge, sourceNodeId: resolved.node.id, sourcePinId: resolved.pin.id });
  }
  return { ...graph, edges };
}

/**
 * Static type of the value wired into `pinId`, looking through skipped nodes: the live source's
 * type, or a skipped node's passthrough input type when its literal is read, or its output's type when
 * that one's default is. Undefined when disconnected or when the reader gets its own type's default.
 */
export function wiredSourceType(
  index: GraphIndex,
  node: GraphNode,
  pinId: string,
  skipped: (node: GraphNode) => boolean,
): PinType | undefined {
  const incoming = index.incoming(node.id, pinId);
  if (!incoming) return undefined;
  const source = resolveDataSource(index, incoming, skipped);
  return source.pin?.type;
}

export function pinForCodegen(
  node: GraphNode,
  pinName: string,
  direction: "in" | "out",
): GraphPin | undefined {
  return (
    node.pins.find(
      (pin) => pin.direction === direction && pin.id === pinName,
    ) ??
    node.pins.find((pin) => pin.direction === direction && pin.name === pinName)
  );
}
