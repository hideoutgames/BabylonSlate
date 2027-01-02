import type { PinType } from "./types";

export type PinKind = "exec" | "data";
export type PinDirection = "in" | "out";

export type GraphPin = {
  id: string;
  name: string;
  kind: PinKind;
  direction: PinDirection;
  type: PinType;
  optional?: boolean;
  /** Catalog fallback when the pin is unconnected and has no stored default. */
  defaultValue?: unknown;
  /** Required storage input, or a variable output that can supply that storage. */
  reference?: "required" | "writable";
  /**
   * A Pass-By-Reference function input's output on the function's Input node: it supplies the caller's
   * storage to reference inputs, and the graph draws it as a reference diamond.
   */
  byReference?: boolean;
  /**
   * An unwired reference input reads the object running the graph: the compiler passes `ctx.self`
   * and the graph shows a read-only Self field on the pin. A wired reference is used as is.
   */
  selfWhenUnwired?: boolean;
  /**
   * An empty, unwired input is an error rather than a warning (`pin.missing_input`): a required
   * variable the node sets on the object it creates.
   */
  mustBeSet?: boolean;
  /**
   * What the node cannot do without this input (`spawn anything`): an empty, unwired one makes
   * `pin.missing_input` an error that says so (`missingInputReport`). Set it where the input decides what the
   * node makes, or where the node throws without it. On a number, vector or text pin, whose type has a default, it makes
   * the pin one that has to be wired or typed into.
   */
  requiredToRun?: string;
  /**
   * What the node does when this input is empty (`plays nothing`), as the `pin.missing_input` warning says it;
   * without it the warning names what the compiler passes instead (`missingInputReport`).
   */
  whenEmpty?: string;
  /**
   * An empty pick is a value to set (Set Material Instance's None clears the Material, Link Portal's unlinks it), so
   * an unwired, unset input reports nothing (`missingInputReport`). Validation only: unlike `optional`, the Code API
   * keeps the parameter required, so an argument left out in Code never clears anything by accident.
   */
  emptyIsValue?: boolean;
  /** Types an argument may have in Code besides `type`, where the call takes more than the graph's pin offers. */
  codeAccepts?: PinType[];
  /** Display unit of a number or vector literal (`VALUE_UNITS`); values are never converted. */
  unit?: string;
  /**
   * The object the node reads, writes, calls or moves. A null value skips the node (a pure node
   * returns its output defaults) and reports a null access (`runtime.nullAccess`) at the node.
   * Inputs where null is a legitimate value never set it.
   */
  subject?: boolean;
  /** An exec output that a skipped node (disabled, or Development Only in a release export) runs too, after its `then`. */
  runsWhenSkipped?: true;
  /** The name is the user's own value (a Switch's case), shown exactly as written, never Title Cased. */
  literalLabel?: boolean;
  /** Drawn in the node's title bar instead of a pin row (a custom event's Output Delegate). */
  placement?: "header";
  /**
   * A `resolvingWildcard` data pin that may also bind to exec (the Reroute knot): its effective kind
   * is exec while its resolved type is exec, else data.
   */
  anyKind?: boolean;
  /**
   * Types besides those assignable to `type` that a wire into this input may carry: the host
   * connects it and then retypes the pin to the wire's type (a numeric operator's operands).
   * Validation still checks the wire against `type`.
   */
  accepts?: PinType[];
  /**
   * Types besides `type` that this output may become: the host connects it to an input of one of
   * these types and then retypes the node so the output has it (an untyped numeric operator's Out).
   * Validation still checks the wire against `type`.
   */
  produces?: PinType[];
  /**
   * The value comes from a Soft (Load on Demand) asset or Class declaration (a variable or a Structure or Data
   * field). Display only: the editor draws the pin dashed; types, wiring and compile ignore it.
   */
  soft?: boolean;
};

export type GraphNode = {
  id: string;
  typeId: string;
  position: { x: number; y: number };
  pins: GraphPin[];
  properties: Record<string, unknown>;
};

export type GraphEdge = {
  id: string;
  sourceNodeId: string;
  sourcePinId: string;
  targetNodeId: string;
  targetPinId: string;
  /**
   * Set only on an edge `collapseReroutes` made: the authored edge ids it replaces, in source to
   * target order. Its `id` is these joined with "|".
   */
  viaEdgeIds?: readonly string[];
};

export type LogicGraphKind = "event" | "function";

export type LogicGraph = {
  id: string;
  kind: LogicGraphKind;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /**
   * Saved wires naming a pin their node lacks, which loading keeps out of `edges` so nothing compiles them.
   * Validation reports each (`ref.missing_pin`), so a wire is never lost without a word.
   */
  droppedEdges?: GraphEdge[];
};

export function findPin(node: GraphNode, pinId: string): GraphPin | undefined {
  return node.pins.find((p) => p.id === pinId);
}

export function findNode(
  graph: LogicGraph,
  nodeId: string,
): GraphNode | undefined {
  return graph.nodes.find((n) => n.id === nodeId);
}
