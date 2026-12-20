import {
  collapsePassThroughNodes, normalizeGraphPinEdges, PASS_THROUGH_INPUT_PIN, PASS_THROUGH_OUTPUT_PIN,
  type ExtensionJsonValue, type GraphPinEdge,
} from "@haptic/core";
import { resolveExtensionFieldValues, type ExtensionField } from "./extension-fields";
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** `value` when it is plain JSON (finite numbers, no cycles), else undefined. */
function jsonValue(value: unknown, depth = 0): ExtensionJsonValue | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (depth > 64) return undefined;
  if (Array.isArray(value)) {
    const items = value.map((item) => jsonValue(item, depth + 1));
    return items.every((item) => item !== undefined) ? items as ExtensionJsonValue[] : undefined;
  }
  if (!isRecord(value)) return undefined;
  const entries: [string, ExtensionJsonValue][] = [];
  for (const [key, item] of Object.entries(value)) {
    const next = jsonValue(item, depth + 1);
    if (next !== undefined) entries.push([key, next]);
  }
  return Object.fromEntries(entries);
}

function jsonRecord(value: unknown): Record<string, ExtensionJsonValue> {
  const json = jsonValue(value);
  return isRecord(json) ? json as Record<string, ExtensionJsonValue> : {};
}

function nodeTypes(graphType: ExtensionGraphTypeContribution): Map<string, ExtensionGraphNodeContribution> {
  return new Map(graphType.nodes.map((node) => [node.id, node]));
}

/**
 * The stored `graph` payload as a document: nodes need a type; a missing id becomes `node-<index>` and a repeated
 * one drops the later node. Known nodes' fields resolve against their declarations and keep only their inputs'
 * values; nodes of unknown types keep their data so they survive until their extension returns.
 */
export function normalizeExtensionGraphDocument(value: unknown, graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  const raw = isRecord(value) ? value : {};
  const types = nodeTypes(graphType);
  const seen = new Set<string>();
  const nodes: ExtensionGraphNode[] = [];
  (Array.isArray(raw.nodes) ? raw.nodes : []).forEach((entry, index) => {
    if (!isRecord(entry) || typeof entry.type !== "string" || !entry.type.trim()) return;
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id : `node-${index}`;
    if (seen.has(id)) return;
    seen.add(id);
    const position = isRecord(entry.position) ? entry.position : {};
    const coordinate = (axis: unknown) => (typeof axis === "number" && Number.isFinite(axis) ? axis : 0);
    const type = entry.type;
    const declared = types.get(type);
    const storedInputs = jsonRecord(entry.inputs);
    nodes.push({
      id, type,
      position: { x: coordinate(position.x), y: coordinate(position.y) },
      fields: type === EXTENSION_GRAPH_REROUTE_NODE ? {}
        : declared ? resolveExtensionFieldValues(declared.fields, isRecord(entry.fields) ? entry.fields : {}) : jsonRecord(entry.fields),
      inputs: type === EXTENSION_GRAPH_REROUTE_NODE ? {}
        : declared ? Object.fromEntries(declared.inputs.filter((pin) => Object.hasOwn(storedInputs, pin.id)).map((pin) => [pin.id, storedInputs[pin.id]!]))
          : storedInputs,
    });
  });
  return { nodes, edges: normalizeGraphPinEdges(raw.edges) };
}

/** A new graph: the graph type's first entry node at the origin with its field defaults. */
export function emptyExtensionGraphDocument(graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  const entry = graphType.nodes.find((node) => node.entry);
  if (!entry) return { nodes: [], edges: [] };
  return {
    nodes: [{ id: "node-1", type: entry.id, position: { x: 0, y: 0 }, fields: resolveExtensionFieldValues(entry.fields), inputs: {} }],
    edges: [],
  };
}

/** The exec outputs a node's list field adds: pin id `<fieldId>.<itemId>`, named by its label field or `<Field Label> <n>`. */
function dynamicExecPins(node: ExtensionGraphNodeContribution, fields: Readonly<Record<string, ExtensionJsonValue>>): ExtensionGraphPin[] {
  if (!node.dynamicExecOutputs) return [];
  const field = node.fields.find((candidate) => candidate.id === node.dynamicExecOutputs!.field);
  if (!field || field.type !== "list" || field.of.kind !== "struct") return [];
  const labelField = field.of.labelField;
  const items = fields[field.id];
  if (!Array.isArray(items)) return [];
  const pins: ExtensionGraphPin[] = [];
  items.forEach((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id) return;
    const label = labelField === undefined ? undefined : item[labelField];
    pins.push({
      id: `${field.id}.${item.id}`,
      name: typeof label === "string" && label.trim() ? label : `${field.label} ${index + 1}`,
      direction: "out", kind: "exec",
    });
  });
  return pins;
}

/** A node's pins for its field values (dynamic exec outputs follow a list field). */
export function extensionGraphNodePins(
  node: ExtensionGraphNodeContribution,
  fields: Readonly<Record<string, ExtensionJsonValue>>,
): ExtensionGraphPin[] {
  const data = (direction: "in" | "out") => (pin: ExtensionGraphNodeContribution["inputs"][number]): ExtensionGraphPin => ({
    id: pin.id, name: pin.name, direction, kind: "data", type: pin.type,
    ...(pin.assetTypes ? { assetTypes: pin.assetTypes } : {}),
    ...(pin.default !== undefined ? { default: pin.default } : {}),
  });
  return [
    ...(node.entry || node.pure ? [] : [{ id: EXTENSION_GRAPH_EXEC_IN, name: "", direction: "in", kind: "exec" } satisfies ExtensionGraphPin]),
    ...node.inputs.map(data("in")),
    ...node.execOutputs.map((pin): ExtensionGraphPin => ({ id: pin.id, name: pin.name, direction: "out", kind: "exec" })),
    ...dynamicExecPins(node, fields),
    ...node.outputs.map(data("out")),
  ];
}

/** Pins by node id: real nodes from their type, reroute knots `in` and `out`; nodes of unknown types are absent. */
function pinsByNode(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): Map<string, ExtensionGraphPin[]> {
  const types = nodeTypes(graphType);
  const result = new Map<string, ExtensionGraphPin[]>();
  for (const node of document.nodes) {
    if (node.type === EXTENSION_GRAPH_REROUTE_NODE) {
      result.set(node.id, [
        { id: PASS_THROUGH_INPUT_PIN, name: "", direction: "in", kind: "data" },
        { id: PASS_THROUGH_OUTPUT_PIN, name: "", direction: "out", kind: "data" },
      ]);
      continue;
    }
    const declared = types.get(node.type);
    if (declared) result.set(node.id, extensionGraphNodePins(declared, node.fields));
  }
  return result;
}

const findPin = (pins: readonly ExtensionGraphPin[] | undefined, id: string, direction: "in" | "out") =>
  pins?.find((pin) => pin.id === id && pin.direction === direction);

/** Drops wires whose node or pin no longer exists. */
export function pruneExtensionGraphEdges(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  const pins = pinsByNode(document, graphType);
  const known = new Set(document.nodes.map((node) => node.id));
  // A node of an unknown type keeps its wires: its pins are unknown, not gone.
  const keeps = (nodeId: string, pinId: string, direction: "in" | "out") =>
    known.has(nodeId) && (!pins.has(nodeId) || findPin(pins.get(nodeId), pinId, direction) !== undefined);
  const edges = document.edges.filter((edge) => keeps(edge.sourceNodeId, edge.sourcePinId, "out") && keeps(edge.targetNodeId, edge.targetPinId, "in"));
  return edges.length === document.edges.length ? document : { ...document, edges };
}

function pinLabel(pin: ExtensionGraphPin, pinTypes: ExtensionGraphTypeContribution["pinTypes"]): string {
  if (pin.kind === "exec") return pin.name ? `the exec pin ${pin.name}` : "an exec pin";
  const type = pinTypes.find((entry) => entry.id === pin.type)?.displayName ?? pin.type;
  return `the ${type} pin ${pin.name}`;
}

/** Whether a wire from `source` (an output) may feed `target` (an input). */
function pinsMatch(source: ExtensionGraphPin, target: ExtensionGraphPin): boolean {
  if (source.kind !== target.kind) return false;
  if (source.kind === "exec") return true;
  if (source.type !== target.type) return false;
  if (source.type !== "asset" || !target.assetTypes?.length) return true;
  return Boolean(source.assetTypes?.length) && source.assetTypes!.every((type) => target.assetTypes!.includes(type));
}

/** Real (non-reroute) nodes and wires: knots collapsed into direct wires. */
export function collapseExtensionGraphReroutes(document: ExtensionGraphDocument): { nodes: readonly ExtensionGraphNode[]; edges: readonly GraphPinEdge[] } {
  return collapsePassThroughNodes(document.nodes, document.edges, (node) => node.type === EXTENSION_GRAPH_REROUTE_NODE);
}

export function validateExtensionGraph(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): ExtensionGraphDiagnostic[] {
  const diagnostics: ExtensionGraphDiagnostic[] = [];
  const types = nodeTypes(graphType);
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const pins = pinsByNode(document, graphType);

  for (const node of document.nodes) {
    if (node.type !== EXTENSION_GRAPH_REROUTE_NODE && !types.has(node.type)) {
      diagnostics.push({ severity: "error", code: "graph.unknown_node", nodeId: node.id,
        message: `This node is not part of the ${graphType.displayName} graph type. Delete the node, or turn on the extension that declares it.` });
    }
  }

  const entryTypes = graphType.nodes.filter((node) => node.entry);
  const entrySeen = new Set<string>();
  for (const node of document.nodes) {
    const declared = types.get(node.type);
    if (!declared?.entry) continue;
    if (entrySeen.has(node.type)) {
      diagnostics.push({ severity: "error", code: "graph.duplicate_entry", nodeId: node.id,
        message: `The graph has more than one ${declared.displayName} node. Delete all but one.` });
    }
    entrySeen.add(node.type);
  }
  if (entrySeen.size === 0) {
    diagnostics.push({ severity: "error", code: "graph.no_entry",
      message: `The graph has no entry node, so it cannot run. Add a ${entryTypes.map((node) => node.displayName).join(" or ")} node.` });
  }

  for (const edge of document.edges) {
    const source = byId.get(edge.sourceNodeId);
    const target = byId.get(edge.targetNodeId);
    // An unknown node's pins are unknown; graph.unknown_node already blocks the graph.
    const sourceOk = source !== undefined && (!pins.has(source.id) || findPin(pins.get(source.id), edge.sourcePinId, "out") !== undefined);
    const targetOk = target !== undefined && (!pins.has(target.id) || findPin(pins.get(target.id), edge.targetPinId, "in") !== undefined);
    if (sourceOk && targetOk) continue;
    const anchor = targetOk ? { nodeId: edge.targetNodeId, pinId: edge.targetPinId } : sourceOk ? { nodeId: edge.sourceNodeId, pinId: edge.sourcePinId } : {};
    diagnostics.push({ severity: "error", code: "graph.dangling_edge", ...anchor,
      message: "A wire names a node or pin that does not exist. Delete the wire." });
  }

  const collapsed = collapseExtensionGraphReroutes(document);
  for (const edge of collapsed.edges) {
    const source = findPin(pins.get(edge.sourceNodeId), edge.sourcePinId, "out");
    const target = findPin(pins.get(edge.targetNodeId), edge.targetPinId, "in");
    if (!source || !target || pinsMatch(source, target)) continue;
    diagnostics.push({ severity: "error", code: "graph.type_mismatch", nodeId: edge.targetNodeId, pinId: edge.targetPinId,
      message: `A wire joins ${pinLabel(source, graphType.pinTypes)} to ${pinLabel(target, graphType.pinTypes)}, which do not match. Delete the wire.` });
  }

  // Pure nodes reading pure nodes: a cycle has no order to evaluate in.
  const pureIds = new Set(document.nodes.filter((node) => types.get(node.type)?.pure).map((node) => node.id));
  const readsFrom = new Map<string, string[]>();
  for (const edge of collapsed.edges) {
    if (pureIds.has(edge.sourceNodeId) && pureIds.has(edge.targetNodeId)) {
      readsFrom.set(edge.targetNodeId, [...readsFrom.get(edge.targetNodeId) ?? [], edge.sourceNodeId]);
    }
  }
  const state = new Map<string, "visiting" | "done">();
  const inCycle = new Set<string>();
  const visit = (id: string, path: string[]) => {
    const mark = state.get(id);
    if (mark === "done") return;
    if (mark === "visiting") {
      for (const member of path.slice(path.indexOf(id))) inCycle.add(member);
      return;
    }
    state.set(id, "visiting");
    for (const next of readsFrom.get(id) ?? []) visit(next, [...path, id]);
    state.set(id, "done");
  };
  for (const id of pureIds) visit(id, []);
  for (const node of document.nodes) {
    if (!inCycle.has(node.id)) continue;
    diagnostics.push({ severity: "error", code: "graph.data_cycle", nodeId: node.id,
      message: `${types.get(node.type)!.displayName} reads its own output through other pure nodes. Remove a wire to break the cycle.` });
  }

  for (const node of document.nodes) {
    for (const field of types.get(node.type)?.fields ?? []) {
      if (!field.required || (field.type !== "text" && field.type !== "multiline")) continue;
      const value = node.fields[field.id];
      if (typeof value === "string" && value.trim()) continue;
      diagnostics.push({ severity: "error", code: "graph.required_field", nodeId: node.id,
        message: `${field.label} is required. Enter a value.` });
    }
  }

  // Exec nodes no entry reaches never run.
  const execNext = new Map<string, string[]>();
  for (const edge of collapsed.edges) {
    const source = findPin(pins.get(edge.sourceNodeId), edge.sourcePinId, "out");
    if (source?.kind !== "exec") continue;
    execNext.set(edge.sourceNodeId, [...execNext.get(edge.sourceNodeId) ?? [], edge.targetNodeId]);
  }
  const reached = new Set<string>();
  const queue = document.nodes.filter((node) => types.get(node.type)?.entry).map((node) => node.id);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (reached.has(id)) continue;
    reached.add(id);
    queue.push(...execNext.get(id) ?? []);
  }
  for (const node of document.nodes) {
    const declared = types.get(node.type);
    if (!declared || declared.pure || reached.has(node.id)) continue;
    diagnostics.push({ severity: "warning", code: "graph.unreachable", nodeId: node.id,
      message: "No entry node leads here, so this node never runs. Wire it into an entry node's chain, or delete it." });
  }
  return diagnostics;
}

function fieldAssetReferences(fields: readonly ExtensionField[], values: Readonly<Record<string, ExtensionJsonValue>>, out: string[]): void {
  for (const field of fields) {
    const value = values[field.id];
    if (field.type === "asset") {
      if (typeof value === "string" && value) out.push(value);
    } else if (field.type === "list" && Array.isArray(value)) {
      for (const item of value) {
        if (field.of.kind === "value") fieldAssetReferences([{ ...field.of.field, id: "item" }], { item }, out);
        else if (isRecord(item)) fieldAssetReferences(field.of.fields, item as Record<string, ExtensionJsonValue>, out);
      }
    }
  }
}

/** Guids every asset field and asset input of the graph names. */
export function extensionGraphAssetReferences(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): string[] {
  const types = nodeTypes(graphType);
  const wired = new Set(document.edges.map((edge) => `${edge.targetNodeId}\u0000${edge.targetPinId}`));
  const out: string[] = [];
  for (const node of document.nodes) {
    const declared = types.get(node.type);
    if (!declared) continue;
    fieldAssetReferences(declared.fields, node.fields, out);
    for (const pin of declared.inputs) {
      const value = node.inputs[pin.id];
      if (pin.type === "asset" && typeof value === "string" && value && !wired.has(`${node.id}\u0000${pin.id}`)) out.push(value);
    }
  }
  return [...new Set(out)];
}
