import type { GraphEdge, GraphNode, GraphPin } from "./ir";
import { REROUTE_NODE_TYPE } from "./reroute";
import { pinTypeEquals } from "./types";

/**
 * A node's enabled state, stored as `properties.enabledState`:
 * - `enabled`: the node runs everywhere.
 * - `disabled`: the node never runs. Compiles skip it (`skippedNodePassthroughPin`).
 * - `developmentOnly`: the node runs in editor Play and development builds; release export
 *   compiles skip it exactly like a disabled node.
 *
 * A node without a stored state has its type's default (`defaultNodeEnabledState`).
 */
export type NodeEnabledState = "enabled" | "disabled" | "developmentOnly";

export const NODE_ENABLED_STATES: readonly NodeEnabledState[] = ["enabled", "disabled", "developmentOnly"];

/** Node property holding a `NodeEnabledState`. */
export const ENABLED_STATE_PROPERTY = "enabledState";

/**
 * Node property (`true`) on a default event seeded into a fresh Class with nothing wired to it.
 * While set and the node has no wire, the event is disabled: it is drawn greyed out, and it is
 * not compiled, so it never runs. The editor removes the property when the node gets its first
 * wire or the user sets a state, and never sets it again.
 */
export const AUTO_DISABLED_PROPERTY = "autoDisabled";

/** Print / Print String / Draw Debug default to Development Only, so shipping builds omit them. */
const developmentOnlyByDefaultTypeIds = new Set<string>([
  "debug.print",
  "debug.printString",
  "debug.drawLine",
  "debug.drawPoint",
  "debug.drawBox",
  "debug.drawSphere",
  "debug.drawCircle",
  "debug.drawRectangle",
  "debug.drawSquare",
  "debug.drawCone",
  "debug.drawCylinder",
  "debug.drawArrow",
  "debug.drawFrustum",
  "debug.drawCoordinateSystem",
]);

export function registerDevelopmentOnlyByDefaultTypeId(typeId: string): void {
  developmentOnlyByDefaultTypeIds.add(typeId);
}

export function isDevelopmentOnlyByDefaultTypeId(typeId: string): boolean {
  return developmentOnlyByDefaultTypeIds.has(typeId);
}

/** The state of a node of this type that stores none. */
export function defaultNodeEnabledState(typeId: string): NodeEnabledState {
  return isDevelopmentOnlyByDefaultTypeId(typeId) ? "developmentOnly" : "enabled";
}

type StatefulNode = Pick<GraphNode, "typeId" | "properties">;

/** Node types that have no enabled state: they are compiled away or define their graph's signature. */
const STATELESS_NODE_TYPE_IDS = new Set<string>([
  REROUTE_NODE_TYPE,
  "flow.function.input",
  "flow.function.output",
  // An Animation Graph's states and transition rule results are read as structure, not compiled.
  "anim.state",
  "anim.rule.enterState",
  "anim.rule.exitState",
]);

/** Pose, frame and bone control nodes: `@haptic/anim-graph` evaluates them as structure, which has no skip. */
const STATELESS_NODE_TYPE_PREFIXES = ["anim.pose.", "anim.frame.", "anim.control."] as const;

/** Whether a node of this type can be disabled or made Development Only. */
export function canSetNodeEnabledState(typeId: string): boolean {
  return !STATELESS_NODE_TYPE_IDS.has(typeId) && !STATELESS_NODE_TYPE_PREFIXES.some((prefix) => typeId.startsWith(prefix));
}

export function nodeEnabledState(node: StatefulNode): NodeEnabledState {
  if (!canSetNodeEnabledState(node.typeId)) return "enabled";
  const stored = node.properties[ENABLED_STATE_PROPERTY];
  return NODE_ENABLED_STATES.includes(stored as NodeEnabledState)
    ? (stored as NodeEnabledState)
    : defaultNodeEnabledState(node.typeId);
}

export function isDevelopmentOnlyNode(node: StatefulNode): boolean {
  return nodeEnabledState(node) === "developmentOnly";
}

/** Whether the user disabled the node. A default event nobody wired is `isAutoDisabledNode`. */
export function isUserDisabledNode(node: StatefulNode): boolean {
  return nodeEnabledState(node) === "disabled";
}

/**
 * Whether a default event is still disabled because nothing was ever wired to it. `hasWire` is
 * whether any edge starts or ends at the node; a wired node is never auto-disabled, even when the
 * property was left behind.
 */
export function isAutoDisabledNode(node: Pick<GraphNode, "properties">, hasWire: boolean): boolean {
  return node.properties[AUTO_DISABLED_PROPERTY] === true && !hasWire;
}

/** Whether any edge starts or ends at the node. */
export function nodeHasWire(nodeId: string, edges: ReadonlyArray<Pick<GraphEdge, "sourceNodeId" | "targetNodeId">>): boolean {
  return edges.some((edge) => edge.sourceNodeId === nodeId || edge.targetNodeId === nodeId);
}

/** Ids of the nodes any edge starts or ends at: `nodeHasWire` for a whole graph at once. */
export function wiredNodeIds(edges: ReadonlyArray<Pick<GraphEdge, "sourceNodeId" | "targetNodeId">>): Set<string> {
  const ids = new Set<string>();
  for (const edge of edges) {
    ids.add(edge.sourceNodeId);
    ids.add(edge.targetNodeId);
  }
  return ids;
}

/**
 * Whether a compile skips the node: it is disabled, an auto-disabled event (`hasWire` as for
 * `isAutoDisabledNode`, on the authored graph, so a wire to a Reroute counts), or Development Only
 * in a release export compile (`stripDevelopmentOnly`).
 */
export function isSkippedNode(node: StatefulNode, hasWire: boolean, stripDevelopmentOnly: boolean): boolean {
  const state = nodeEnabledState(node);
  return state === "disabled" || isAutoDisabledNode(node, hasWire) || (stripDevelopmentOnly && state === "developmentOnly");
}

/**
 * The node's properties with `state` set by the user: the state is stored only when it differs
 * from the type's default, and the auto-disabled mark is removed, since the user has now chosen.
 */
export function withNodeEnabledState(
  typeId: string,
  properties: Record<string, unknown>,
  state: NodeEnabledState,
): Record<string, unknown> {
  const next = { ...properties };
  delete next[AUTO_DISABLED_PROPERTY];
  if (!canSetNodeEnabledState(typeId) || state === defaultNodeEnabledState(typeId)) delete next[ENABLED_STATE_PROPERTY];
  else next[ENABLED_STATE_PROPERTY] = state;
  return next;
}

/**
 * The state a toggle command (Disable Node, Development Only) gives every node of a selection:
 * `target` unless every node already has it, in which case each node returns to its type's
 * default when that is not `target`, else to `enabled`.
 */
export function toggledNodeEnabledStates(
  nodes: ReadonlyArray<StatefulNode>,
  target: Exclude<NodeEnabledState, "enabled">,
): NodeEnabledState[] {
  const all = nodes.every((node) => nodeEnabledState(node) === target);
  return nodes.map((node) => {
    if (!all) return target;
    const fallback = defaultNodeEnabledState(node.typeId);
    return fallback === target ? "enabled" : fallback;
  });
}

/**
 * The data input a skipped (disabled or stripped) node's data output passes through, if any: the
 * data input with the same name and type, else the node's only data input of the output's type.
 * An output with neither gives its type's default value.
 */
export function skippedNodePassthroughPin(node: Pick<GraphNode, "pins">, output: GraphPin): GraphPin | undefined {
  if (output.kind !== "data" || output.direction !== "out") return undefined;
  const inputs = node.pins.filter(
    (pin) => pin.kind === "data" && pin.direction === "in" && pinTypeEquals(pin.type, output.type),
  );
  return inputs.find((pin) => pin.name === output.name) ?? (inputs.length === 1 ? inputs[0] : undefined);
}
