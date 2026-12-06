import type { ExtensionJsonValue, GraphPinEdge } from "@haptic/core";
import type { ExtensionGraphNodeContribution, ExtensionGraphTypeContribution } from "./extension-graph-types";

/** Reserved node type id of a reroute knot. */
export const EXTENSION_GRAPH_REROUTE_NODE = "reroute";
/** Pin id of every exec node's exec input. */
export const EXTENSION_GRAPH_EXEC_IN = "execIn";

export interface ExtensionGraphNode {
  id: string;
  /** A node id of the graph type, or `EXTENSION_GRAPH_REROUTE_NODE`. */
  type: string;
  position: { x: number; y: number };
  fields: Record<string, ExtensionJsonValue>;
  /** Unwired input values by pin id. */
  inputs: Record<string, ExtensionJsonValue>;
}

/** The `graph` payload of an extension graph asset. */
export interface ExtensionGraphDocument {
  nodes: ExtensionGraphNode[];
  edges: GraphPinEdge[];
}

export interface ExtensionGraphPin {
  id: string;
  name: string;
  direction: "in" | "out";
  kind: "exec" | "data";
  type?: string;
  assetTypes?: string[];
  default?: ExtensionJsonValue;
}

export interface ExtensionGraphDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  nodeId?: string;
  pinId?: string;
}

export function normalizeExtensionGraphDocument(value: unknown, graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  // WP C implements.
  void value;
  void graphType;
  return { nodes: [], edges: [] };
}

export function emptyExtensionGraphDocument(graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  // WP C implements.
  void graphType;
  return { nodes: [], edges: [] };
}

/** A node's pins for its field values (dynamic exec outputs follow a list field). */
export function extensionGraphNodePins(
  node: ExtensionGraphNodeContribution,
  fields: Readonly<Record<string, ExtensionJsonValue>>,
): ExtensionGraphPin[] {
  // WP C implements.
  void node;
  void fields;
  return [];
}

/** Drops wires whose node or pin no longer exists. */
export function pruneExtensionGraphEdges(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  // WP C implements.
  void graphType;
  return document;
}

export function validateExtensionGraph(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): ExtensionGraphDiagnostic[] {
  // WP C implements.
  void document;
  void graphType;
  return [];
}

/** Guids every asset field and asset input of the graph names. */
export function extensionGraphAssetReferences(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): string[] {
  // WP C implements.
  void document;
  void graphType;
  return [];
}
