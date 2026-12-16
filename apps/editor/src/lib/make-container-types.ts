/**
 * Make Array and Make Map remember the type of the values they hold. Their item, key and value pins
 * are wildcards that follow their wires until the node holds a value; then the side's type is
 * stored on the node (`itemType`, `keyType`, `valueType`), so unhooking the node's wires keeps the
 * type and the values. A side forgets its type again once it holds no value and has no wire.
 *
 * `normalizeMakeContainerTypes` applies that rule to a whole graph: hydration runs it so every
 * graph the canvas shows is consistent, and the Script graph host runs it on each canvas change so
 * the stored type lands in the same Undo step as the edit that caused it. A wire of another type
 * retypes the node only after the person agrees: `planMakeContainerRetype`.
 */
import type { SerializedGraph } from "@haptic/core";
import {
  isAssignable,
  pinDefaultPropertyKey,
  pinTypeDisplayName,
  pinTypeFromJson,
  pinTypeKey,
  resolveWildcardPinTypes,
  type ClassHierarchy,
  type GraphPin,
  type NodeDefinition,
  type PinType,
} from "@haptic/scripting";
import {
  createDefaultNodeRegistry,
  MAKE_ARRAY_ITEM_TYPE,
  MAKE_MAP_KEY_TYPE,
  MAKE_MAP_VALUE_TYPE,
  arrayMapNodes,
  makeArrayItemCount,
  makeMapPairCount,
  mapNodes,
  readContainerItemType,
} from "@haptic/scripting-nodes";

type GraphNode = SerializedGraph["nodes"][number];
type GraphEdge = SerializedGraph["edges"][number];
type ContainerGraph = Pick<SerializedGraph, "nodes" | "edges">;

/** A Make Array's items, or a Make Map's keys or values. */
export type ContainerSide = "item" | "key" | "value";

interface SideSpec {
  side: ContainerSide;
  /** The node data key holding the stored type. */
  property: string;
  /** Entry `i` of the side is pin `<prefix><i>`. */
  prefix: string;
  /** The side's type inside an Out type, or undefined when `out` is not this node's container kind. */
  ofOut: (out: PinType) => PinType | undefined;
}

interface ContainerSpec {
  title: string;
  count: (data: Record<string, unknown>) => number;
  sides: readonly SideSpec[];
  pins: NodeDefinition["pins"];
}

function definition(nodes: readonly NodeDefinition[], id: string): NodeDefinition {
  const found = nodes.find((entry) => entry.id === id);
  if (!found) throw new Error(`${id} is not in the catalog.`);
  return found;
}

const CONTAINERS: ReadonlyMap<string, ContainerSpec> = new Map<string, ContainerSpec>([
  ["array.make", {
    title: "Make Array",
    count: makeArrayItemCount,
    sides: [{
      side: "item",
      property: MAKE_ARRAY_ITEM_TYPE,
      prefix: "item",
      ofOut: (out) => (out.kind === "array" ? out.element : undefined),
    }],
    pins: definition(arrayMapNodes, "array.make").pins,
  }],
  ["map.make", {
    title: "Make Map",
    count: makeMapPairCount,
    sides: [
      { side: "key", property: MAKE_MAP_KEY_TYPE, prefix: "key", ofOut: (out) => (out.kind === "map" ? out.key : undefined) },
      { side: "value", property: MAKE_MAP_VALUE_TYPE, prefix: "value", ofOut: (out) => (out.kind === "map" ? out.value : undefined) },
    ],
    pins: definition(mapNodes, "map.make").pins,
  }],
]);

const OUT_PIN = "out";

function typeIdOf(node: GraphNode): string {
  const hinted = node.data.__nodeType;
  return typeof hinted === "string" ? hinted : node.type;
}

function containerOf(node: GraphNode | undefined): ContainerSpec | undefined {
  return node ? CONTAINERS.get(typeIdOf(node)) : undefined;
}

/** A stored entry value: anything but a missing key, null or an empty string (an unpicked asset or Class). */
export function isStoredContainerValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

function entryIndex(spec: SideSpec, pinId: string, count: number): number | undefined {
  if (!pinId.startsWith(spec.prefix)) return undefined;
  const digits = pinId.slice(spec.prefix.length);
  if (!/^(0|[1-9]\d*)$/.test(digits)) return undefined;
  const index = Number(digits);
  return index < count ? index : undefined;
}

function valueKeys(spec: SideSpec, count: number): string[] {
  return Array.from({ length: count }, (_, index) => pinDefaultPropertyKey(`${spec.prefix}${index}`));
}

function holdsValues(data: Record<string, unknown>, spec: SideSpec, count: number): boolean {
  return valueKeys(spec, count).some((key) => isStoredContainerValue(data[key]));
}

/** Whether `handle` on this node is one of the side's pins: an entry input, or Out (which carries every side). */
function onSide(spec: SideSpec, handle: string | null | undefined, count: number): boolean {
  return handle === OUT_PIN || (handle !== undefined && handle !== null && entryIndex(spec, handle, count) !== undefined);
}

function sideWired(edges: readonly GraphEdge[], nodeId: string, spec: SideSpec, count: number): boolean {
  return edges.some((edge) =>
    (edge.target === nodeId && edge.targetHandle !== OUT_PIN && onSide(spec, edge.targetHandle, count)) ||
    (edge.source === nodeId && edge.sourceHandle === OUT_PIN));
}

/** The node with `data`, its pins rebuilt from it when the node carries pins (a hydrated graph). */
function withData(node: GraphNode, spec: ContainerSpec, data: Record<string, unknown>): GraphNode {
  if (!Array.isArray(node.data.__pins)) return { ...node, data };
  return { ...node, data: { ...data, __pins: spec.pins(data) } };
}

let catalog: ReturnType<typeof createDefaultNodeRegistry> | undefined;

/** A node's pins: the ones it carries, else its catalog pins (a document node saved without them). */
function pinsOf(node: GraphNode): readonly { id: string; type: unknown }[] {
  if (Array.isArray(node.data.__pins)) return node.data.__pins as GraphPin[];
  catalog ??= createDefaultNodeRegistry();
  return catalog.get(typeIdOf(node))?.pins(node.data) ?? [];
}

function resolvedTypes(graph: ContainerGraph): Map<string, PinType> {
  return resolveWildcardPinTypes({
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      pins: pinsOf(node).map((pin) => ({ id: pin.id, type: pinTypeFromJson(pin.type) })),
    })),
    edges: graph.edges.map((edge) => ({
      sourceNodeId: edge.source,
      sourcePinId: edge.sourceHandle ?? "",
      targetNodeId: edge.target,
      targetPinId: edge.targetHandle ?? "",
    })),
  }).resolved;
}

/**
 * The graph with every Make Array and Make Map side's stored type brought in line with what it
 * holds, or `graph` itself when nothing changes:
 * - A side without a stored type that holds a value (`isStoredContainerValue`) and whose wires
 *   resolve it to a type gets that type stored.
 * - A side whose stored type is set but holds no value and has no wire (Out counts for every side)
 *   loses it, so an empty node follows its wires again.
 * - A stored type that cannot be an item type is removed.
 * Changed nodes of a hydrated graph get their pins rebuilt from the new data.
 */
export function normalizeMakeContainerTypes<G extends ContainerGraph>(graph: G): G {
  if (!graph.nodes.some((node) => containerOf(node))) return graph;
  let resolved: Map<string, PinType> | undefined;
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    const spec = containerOf(node);
    if (!spec) return node;
    const count = spec.count(node.data);
    let data = node.data;
    const edit = (key: string, value: PinType | undefined) => {
      if (data === node.data) data = { ...node.data };
      if (value === undefined) delete data[key];
      else data[key] = value;
    };
    for (const side of spec.sides) {
      const raw = data[side.property];
      const stored = readContainerItemType(raw);
      if (!stored && raw !== undefined) edit(side.property, undefined);
      const hasValues = holdsValues(data, side, count);
      if (stored) {
        if (!hasValues && !sideWired(graph.edges, node.id, side, count)) edit(side.property, undefined);
        continue;
      }
      if (!hasValues) continue;
      resolved ??= resolvedTypes(graph);
      const outType = resolved.get(pinTypeKey(node.id, OUT_PIN));
      const sideType = count > 0
        ? resolved.get(pinTypeKey(node.id, `${side.prefix}0`))
        : outType && side.ofOut(outType);
      const type = readContainerItemType(sideType);
      if (type) edit(side.property, type);
    }
    if (data === node.data) return node;
    changed = true;
    return withData(node, spec, data);
  });
  return changed ? { ...graph, nodes } : graph;
}

/**
 * `normalizeMakeContainerTypes` over a whole Script graph document: its Event Graph and each
 * function graph. Every document commit runs it (`commitLogicGraph`, `commitGraphAtLocation`), so a
 * value set anywhere (canvas, Inspector, a pin action) stores the type in that change's Undo step.
 */
export function normalizeMakeContainerTypesInDocument(graph: SerializedGraph): SerializedGraph {
  const main = normalizeMakeContainerTypes(graph);
  let functionGraphs = graph.functionGraphs;
  for (const [id, slice] of Object.entries(graph.functionGraphs ?? {})) {
    const next = normalizeMakeContainerTypes(slice);
    if (next !== slice) functionGraphs = { ...functionGraphs, [id]: next };
  }
  return functionGraphs === graph.functionGraphs ? main : { ...main, functionGraphs };
}

/** The part of a canvas connection request a retype reads (`GraphConnectionRequest`). */
export interface MakeContainerConnection {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  sourcePin: { type: unknown };
  targetPin: { type: unknown };
  edge: GraphEdge;
}

export interface MakeContainerTypeChange {
  side: ContainerSide;
  from: PinType;
  to: PinType;
}

export interface MakeContainerRetype {
  nodeId: string;
  /** `Make Array` or `Make Map`. */
  nodeTitle: string;
  changes: MakeContainerTypeChange[];
  /** Stored values removed because they cannot be values of the new type. */
  droppedValues: number;
  /** The node's other wires removed because they no longer fit the new type. */
  droppedWires: number;
  /** The graph with the node retyped, those values and wires removed and the new wire added. */
  graph: SerializedGraph;
}

function isWildcard(type: PinType): boolean {
  return type.kind === "resolvingWildcard" || type.kind === "boxedWildcard";
}

function retypeChanges(
  graph: ContainerGraph,
  connection: MakeContainerConnection,
  hierarchy?: ClassHierarchy,
): { node: GraphNode; spec: ContainerSpec; changes: MakeContainerTypeChange[] } | null {
  const options = { hierarchy };
  // Onto an entry input: the side takes the output's type.
  const target = graph.nodes.find((node) => node.id === connection.target);
  const targetSpec = containerOf(target);
  if (target && targetSpec) {
    const count = targetSpec.count(target.data);
    const side = targetSpec.sides.find((entry) => entryIndex(entry, connection.targetHandle, count) !== undefined);
    if (side) {
      const stored = readContainerItemType(target.data[side.property]);
      const incoming = pinTypeFromJson(connection.sourcePin.type);
      if (!stored || isWildcard(incoming) || isAssignable(incoming, stored, options)) return null;
      const to = readContainerItemType(incoming);
      return to ? { node: target, spec: targetSpec, changes: [{ side: side.side, from: stored, to }] } : null;
    }
  }
  // From Out: each stored side takes the input's type for it.
  const source = graph.nodes.find((node) => node.id === connection.source);
  const sourceSpec = containerOf(source);
  if (!source || !sourceSpec || connection.sourceHandle !== OUT_PIN) return null;
  const accepting = pinTypeFromJson(connection.targetPin.type);
  const changes: MakeContainerTypeChange[] = [];
  for (const side of sourceSpec.sides) {
    const stored = readContainerItemType(source.data[side.property]);
    if (!stored) continue;
    const wanted = side.ofOut(accepting);
    if (!wanted) return null;
    if (isWildcard(wanted) || isAssignable(stored, wanted, options)) continue;
    const to = readContainerItemType(wanted);
    if (!to) return null;
    changes.push({ side: side.side, from: stored, to });
  }
  return changes.length > 0 ? { node: source, spec: sourceSpec, changes } : null;
}

/**
 * Whether connecting `connection`, which the canvas refuses, can instead retype a Make Array or Make
 * Map that holds values: a wire of another type onto one of its entry inputs, or from its Out onto
 * an input of another container type. Cheap enough to ask while a wire hovers a pin.
 */
export function canRetypeMakeContainer(
  graph: ContainerGraph,
  connection: MakeContainerConnection,
  hierarchy?: ClassHierarchy,
): boolean {
  return retypeChanges(graph, connection, hierarchy) !== null;
}

/**
 * Retyping a Make Array or Make Map for `connection` (see `canRetypeMakeContainer`) as one graph
 * change, or null when the connection does not retype one. Each changed side stores its new type
 * and keeps its values only when values of the old type are values of the new one (Int values
 * when it becomes Float); the node's other wires on that side are removed when their ends no
 * longer fit, judged with every other wire in place; then the new wire is added, replacing the
 * one already on the input as connecting always does.
 */
export function planMakeContainerRetype(
  graph: SerializedGraph,
  connection: MakeContainerConnection,
  hierarchy?: ClassHierarchy,
): MakeContainerRetype | null {
  const found = retypeChanges(graph, connection, hierarchy);
  if (!found) return null;
  const { node, spec, changes } = found;
  const options = { hierarchy };
  const count = spec.count(node.data);
  const data: Record<string, unknown> = { ...node.data };
  let droppedValues = 0;
  const changedSides: SideSpec[] = [];
  for (const change of changes) {
    const side = spec.sides.find((entry) => entry.side === change.side)!;
    changedSides.push(side);
    data[side.property] = change.to;
    if (isAssignable(change.from, change.to, options)) continue;
    for (const key of valueKeys(side, count)) {
      if (!isStoredContainerValue(data[key])) continue;
      delete data[key];
      droppedValues += 1;
    }
  }
  const retyped = withData(node, spec, data);
  const nodes = graph.nodes.map((entry) => (entry.id === node.id ? retyped : entry));
  const wire = connection.edge;
  // An input takes one wire: the new one replaces the one already there.
  const kept = graph.edges.filter((edge) => !(edge.target === wire.target && edge.targetHandle === wire.targetHandle));
  const touches = (edge: GraphEdge) => changedSides.some((side) =>
    (edge.target === node.id && edge.targetHandle !== OUT_PIN && onSide(side, edge.targetHandle, count)) ||
    (edge.source === node.id && edge.sourceHandle === OUT_PIN));
  const withWire = [...kept, wire];
  const dropped = new Set<GraphEdge>();
  for (const edge of kept) {
    if (!touches(edge)) continue;
    // Each wire is judged against the graph without it, so a peer typed only by this wire stays open.
    const types = resolvedTypes({ nodes, edges: withWire.filter((entry) => entry !== edge) });
    const from = types.get(pinTypeKey(edge.source, edge.sourceHandle ?? ""));
    const to = types.get(pinTypeKey(edge.target, edge.targetHandle ?? ""));
    if (from && to && !isAssignable(from, to, options)) dropped.add(edge);
  }
  return {
    nodeId: node.id,
    nodeTitle: spec.title,
    changes,
    droppedValues,
    droppedWires: dropped.size,
    graph: {
      ...graph,
      nodes,
      edges: withWire.filter((edge) => !dropped.has(edge)),
    } as SerializedGraph,
  };
}

const SIDE_TITLE: Record<ContainerSide, string> = { item: "Item", key: "Key", value: "Value" };
const SIDE_NOUN: Record<ContainerSide, string> = { item: "values", key: "keys", value: "values" };

function counted(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** The confirmation a retype that loses values or wires asks: its title and its explanation. */
export function makeContainerRetypePrompt(
  plan: Pick<MakeContainerRetype, "nodeTitle" | "changes" | "droppedValues" | "droppedWires">,
  names?: Readonly<Record<string, string>>,
): { title: string; description: string } {
  const name = (type: PinType) => pinTypeDisplayName(type, names);
  const title = plan.changes.length === 1
    ? `Change ${SIDE_TITLE[plan.changes[0]!.side]} Type?`
    : `Change ${plan.changes.map((change) => SIDE_TITLE[change.side]).join(" and ")} Types?`;
  const held = plan.changes.map((change) => `${name(change.from)} ${SIDE_NOUN[change.side]}`).join(" and ");
  const wanted = plan.changes.length === 1
    ? name(plan.changes[0]!.to)
    : plan.changes.map((change) => `${name(change.to)} ${SIDE_NOUN[change.side]}`).join(" and ");
  const losses = [
    ...(plan.droppedValues > 0
      ? [`removes ${counted(plan.droppedValues, "value", "values")} that cannot be converted`]
      : []),
    ...(plan.droppedWires > 0
      ? [`disconnects ${counted(plan.droppedWires, "wire", "wires")} of the old type`]
      : []),
  ];
  return {
    title,
    description: `${plan.nodeTitle} holds ${held}. Changing ${plan.changes.length === 1 ? "it" : "them"} to ${wanted} ${losses.join(" and ")}.`,
  };
}
