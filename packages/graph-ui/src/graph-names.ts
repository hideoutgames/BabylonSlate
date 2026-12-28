import type { Edge, Node } from "@xyflow/react";
import { canvasNodeTitle, pinLabel } from "./graph-nodes";
import { hasSerializedPins } from "./graph-types";

type NameSource = Pick<Node, "id" | "type" | "data">;

/** Each node as it was last named. A node object never changes, so a known one needs no title again. */
const namedNodes = new WeakMap<object, object>();
/** Each wire as it was last named, and the nodes its name came from. */
const namedEdges = new WeakMap<Edge, { nodes: readonly NameSource[]; edge: Edge }>();

const withName = <T extends Node | Edge>(element: T, name: string): T =>
  element.ariaLabel === name ? element : { ...element, ariaLabel: name };

/** Nodes named by the title they show, which React Flow puts on the focusable box around each. */
export function nameCanvasNodes<T extends Node>(nodes: T[]): T[] {
  return nodes.map((node) => {
    let named = namedNodes.get(node) as T | undefined;
    if (!named) namedNodes.set(node, (named = withName(node, canvasNodeTitle(node.data, node.type))));
    return named;
  });
}

/**
 * Keeps one array while no node's content changes, so a drag, a selection or a measurement, which keep each node's
 * `data`, names no wire again.
 */
export function createNameSourcesSelector() {
  let sources: readonly NameSource[] = [];
  return (nodes: readonly NameSource[]): readonly NameSource[] => {
    const same = nodes.length === sources.length &&
      nodes.every((node, index) => node.data === sources[index]!.data && node.id === sources[index]!.id && node.type === sources[index]!.type);
    if (!same) sources = nodes;
    return sources;
  };
}

/** Wires named by the nodes and pins they join, in place of React Flow's "Edge from" two node ids. */
export function nameCanvasEdges(edges: Edge[], nodes: readonly NameSource[]): Edge[] {
  let byId: Map<string, NameSource> | undefined;
  const end = (nodeId: string, pinId: string | null | undefined) => {
    byId ??= new Map(nodes.map((node) => [node.id, node]));
    const node = byId.get(nodeId);
    if (!node) return nodeId;
    const pin = hasSerializedPins(node.data) ? node.data.__pins.find((entry) => entry.id === pinId) : undefined;
    const title = canvasNodeTitle(node.data, node.type);
    return pin ? `${title} ${pinLabel(pin)}` : title;
  };
  return edges.map((edge) => {
    const last = namedEdges.get(edge);
    if (last?.nodes === nodes) return last.edge;
    const name = `Link from ${end(edge.source, edge.sourceHandle)} to ${end(edge.target, edge.targetHandle)}`;
    // The same name keeps the same object, so React Flow draws the wire no more than it has to.
    const named = last?.edge.ariaLabel === name ? last.edge : withName(edge, name);
    namedEdges.set(edge, { nodes, edge: named });
    return named;
  });
}
