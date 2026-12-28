import type { Edge, Node } from "@xyflow/react";
import { canvasNodeTitle, pinLabel } from "./graph-nodes";
import { hasSerializedPins } from "./graph-types";

type NameSource = Pick<Node, "id" | "type" | "data">;

/** Each canvas element as it was last named, so naming an unchanged one hands React Flow the same object. */
const named = new WeakMap<object, object>();

function withName<T extends Node | Edge>(element: T, name: string): T {
  if (element.ariaLabel === name) return element;
  const last = named.get(element) as T | undefined;
  if (last?.ariaLabel === name) return last;
  const next = { ...element, ariaLabel: name };
  named.set(element, next);
  return next;
}

/** Nodes named by the title they show, which React Flow puts on the focusable box around each. */
export function nameCanvasNodes<T extends Node>(nodes: T[]): T[] {
  return nodes.map((node) => withName(node, canvasNodeTitle(node.data, node.type)));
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
  if (edges.length === 0) return edges;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const end = (nodeId: string, pinId: string | null | undefined) => {
    const node = byId.get(nodeId);
    if (!node) return nodeId;
    const pin = hasSerializedPins(node.data) ? node.data.__pins.find((entry) => entry.id === pinId) : undefined;
    const title = canvasNodeTitle(node.data, node.type);
    return pin ? `${title} ${pinLabel(pin)}` : title;
  };
  return edges.map((edge) =>
    withName(edge, `Link from ${end(edge.source, edge.sourceHandle)} to ${end(edge.target, edge.targetHandle)}`));
}
