import type { Edge } from "@xyflow/react";
import { hasSerializedPins } from "./graph-types";
import { edgeStyleForPin } from "./node-theme";
import {
  pinTypeKey,
  type PinDisplayLookup,
  type PinDisplayNode,
} from "./wildcard-display";

/** A behaviour tree canvas's org-chart wires (`defaultEdgeOptions`): a trunk from the parent splits into square drops to each child. */
export const treeEdgeOptions = { type: "smoothstep", pathOptions: { borderRadius: 8 } };

/** The Node Connection Assistant's preview: the wires its suggestions would replace, drawn dimmed (`graph-proximity-replaced`). */
export function dimReplacedEdges(edges: Edge[], replaced: readonly string[]): Edge[] {
  if (replaced.length === 0) return edges;
  const ids = new Set(replaced);
  return edges.map((edge) =>
    ids.has(edge.id)
      ? { ...edge, className: edge.className ? `${edge.className} graph-proximity-replaced` : "graph-proximity-replaced" }
      : edge,
  );
}

export function styleFlowEdges(
  edges: readonly Edge[],
  nodes: readonly PinDisplayNode[],
  displayTypes: PinDisplayLookup,
): Edge[] {
  if (edges.length === 0) return [];
  const nodeById = new Map<string, PinDisplayNode>();
  for (const node of nodes) {
    // Keep the first match, as the former per-edge find did.
    if (!nodeById.has(node.id)) nodeById.set(node.id, node);
  }
  return edges.map((edge) => {
    const source = nodeById.get(edge.source);
    const pins = hasSerializedPins(source?.data) ? source.data.__pins : [];
    const pin = pins.find((entry) => entry.id === edge.sourceHandle);
    const display =
      (edge.sourceHandle
        ? displayTypes.get(pinTypeKey(edge.source, edge.sourceHandle))
        : undefined) ?? pin?.type;
    return {
      ...edge,
      style: edgeStyleForPin(display),
    };
  });
}
