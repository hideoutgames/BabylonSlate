import { materialNodeDefinition } from "./catalog";
import type { MaterialFunctionDocument, MaterialGraphEdge, MaterialGraphNode } from "./document";
import { attributeBlend, BLEND_ATTRIBUTES_TYPE, MAKE_ATTRIBUTES_TYPE, SET_ATTRIBUTES_TYPE } from "./material-attributes";
import { isNamedRerouteUsageType, namedRerouteDeclarationId } from "./named-reroute";
import { readMaterialPinDefault } from "./pin-defaults";
import { isCompileTimeSwitch } from "./static-switch";

/** A graph that a walk over documents is in: the Material's, or the body of a function with the call that led there. */
export interface GraphFrame {
  graph: { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] };
  functions: Record<string, MaterialFunctionDocument>;
  /** Diagnostic node-id prefix so function bodies stay `call/inner`. */
  prefix: string;
  parent?: {
    frame: GraphFrame;
    callNodeId: string;
  };
  /** Whether a function that is not in `functions` counts as setting everything; by itself it sets nothing. */
  missingSets?: boolean;
  /** Built when a walk first reads this frame, once per walk. */
  index?: {
    nodes: Map<string, MaterialGraphNode>;
    /** Edges by target node, in document order. */
    incoming: Map<string, MaterialGraphEdge[]>;
  };
}

/** The frame's nodes, and the edges into each. */
export function frameIndex(frame: GraphFrame) {
  if (!frame.index) {
    const nodes = new Map<string, MaterialGraphNode>();
    for (const node of frame.graph.nodes) if (!nodes.has(node.id)) nodes.set(node.id, node);
    const incoming = new Map<string, MaterialGraphEdge[]>();
    for (const edge of frame.graph.edges) {
      const edges = incoming.get(edge.targetNodeId);
      if (edges) edges.push(edge);
      else incoming.set(edge.targetNodeId, [edge]);
    }
    frame.index = { nodes, incoming };
  }
  return frame.index;
}

/**
 * Whether anything on the way to `pinId`, which takes Material Attributes, sets `channel`: if nothing does on either side
 * of a Blend Material Attributes, its Alpha is not read for that channel.
 */
export function setsAttribute(frame: GraphFrame, nodeId: string, pinId: string, channel: string, seen = new Set<string>()): boolean {
  const key = `${frame.prefix}${nodeId}:${pinId}`;
  if (seen.has(key)) return false;
  seen.add(key);
  const { nodes, incoming } = frameIndex(frame);
  const edge = incoming.get(nodeId)?.find((entry) => entry.targetPinId === pinId), node = edge && nodes.get(edge.sourceNodeId);
  if (!edge || !node) return false;
  const sets = (pin: string) => setsAttribute(frame, node.id, pin, channel, seen);
  if (node.type === "function.input") return frame.parent !== undefined && setsAttribute(frame.parent.frame, frame.parent.callNodeId, edge.sourcePinId, channel, seen);
  if (node.type === "function.call") {
    const body = calledFrame(frame, node);
    return body ? setsAttribute(body.frame, body.output.id, edge.sourcePinId, channel, seen) : frame.missingSets === true;
  }
  if (isNamedRerouteUsageType(node.type)) return setsAttribute(frame, namedRerouteDeclarationId(node), "in", channel, seen);
  if (node.type === MAKE_ATTRIBUTES_TYPE || node.type === SET_ATTRIBUTES_TYPE)
    return setsItself(frame, node, channel) || (node.type === SET_ATTRIBUTES_TYPE && sets("in"));
  if (node.type === BLEND_ATTRIBUTES_TYPE) {
    const blend = attributeBlend(node.properties, channel);
    return (blend !== "useB" && sets("a")) || (blend !== "useA" && sets("b"));
  }
  return isCompileTimeSwitch(node.type) && (materialNodeDefinition(node.type)?.inputs ?? []).some((pin) => pin.type.kind === "generic" && sets(pin.id));
}

/** Whether a Make or Set Material Attributes has `channel` wired or typed in. */
export function setsItself(frame: GraphFrame, node: MaterialGraphNode, channel: string): boolean {
  return readMaterialPinDefault(node.properties, channel) !== undefined || (frameIndex(frame).incoming.get(node.id) ?? []).some((edge) => edge.targetPinId === channel);
}

/** The body of the function `node` calls, and its output node. */
export function calledFrame(frame: GraphFrame, node: MaterialGraphNode): { frame: GraphFrame; output: MaterialGraphNode } | null {
  const guid = node.properties.functionGuid;
  const fn = typeof guid === "string" ? frame.functions[guid] : undefined, output = fn?.nodes.find((entry) => entry.type === "function.output");
  return fn && output ? { frame: { graph: fn, functions: frame.functions, missingSets: frame.missingSets, prefix: `${frame.prefix}${node.id}/`, parent: { frame, callNodeId: node.id } }, output } : null;
}

