import type { SerializedGraph } from "@haptic/core";

/** Pin metadata embedded in node data by @haptic/scripting serialize. */
export type SerializedPin = {
  /** Optional compact display hint supplied by a typed graph host. */
  typeLabel?: string;
  group?: string;
  id: string;
  name: string;
  kind: "exec" | "data";
  /**
   * A `data` pin with a resolving wildcard type that may also bind to exec (a Reroute's pins). Its
   * effective kind is `exec` while its display type is exec, else `data` (`effectivePinKind`).
   */
  anyKind?: boolean;
  direction: "in" | "out";
  type: { kind: string; [key: string]: unknown };
  optional?: boolean;
  defaultValue?: unknown;
  /** An input with nothing typed or wired uses a value of the node's own instead of 0, so its number fields are blank. */
  blankWhenUnset?: boolean;
  /** Host-supplied numeric literal limits, shared by Inspector and inline edits. */
  min?: number;
  max?: number;
  /** Display unit shown after a number or vector literal (`VALUE_UNITS`). */
  unit?: string;
  reference?: "required" | "writable";
  /** A Pass-By-Reference function input on its Input node: drawn as a reference diamond. */
  byReference?: boolean;
  /**
   * The value comes from a Soft (Load on Demand) asset or Class declaration (a variable or field): a circle pin
   * draws a dashed outline and its tooltip says so. Never part of the pin's type, so connections ignore it.
   */
  soft?: boolean;
  /** An unwired reference input reads the actor running the graph and shows Self. */
  selfWhenUnwired?: boolean;
  /** The name is the user's own text (a Switch case, an extension graph's Choice option), shown exactly as written, not Title Cased. */
  literalLabel?: boolean;
  colorHint?: boolean;
  /**
   * The pin keeps one link: a new connection replaces its old one instead of
   * fanning out. Outputs fan out by default (Particle Graph spine outputs opt in).
   */
  singleLink?: boolean;
  /** Drawn at the right end of the title bar instead of in a pin row (a custom event's Output Delegate). */
  placement?: "header";
  /**
   * Further types a host's connection rule may let a wire bring into this input, which the host
   * then retypes the pin to. The canvas only keeps it with the pin.
   */
  accepts?: Array<{ kind: string; [key: string]: unknown }>;
  /**
   * Further types a host's connection rule may let this output wire into, which the host then
   * retypes the node to. The canvas only keeps it with the pin.
   */
  produces?: Array<{ kind: string; [key: string]: unknown }>;
};

export type GraphEdge = SerializedGraph["edges"][number];

export type GraphDocument = SerializedGraph;

export type GraphDiagnostic = {
  nodeId?: string;
  pinId?: string;
  severity: string;
  message: string;
};

export type PaletteNode = {
  id: string;
  title: string;
  /**
   * The added node's title when the row names an action instead of the node
   * (`Add Custom Event for On Damaged` adds `Event On Damaged`); else `title`.
   */
  nodeTitle?: string;
  category: string;
  description?: string;
  /** Additional names, operators and formulas accepted by Add Node search. */
  searchAliases?: readonly string[];
  /** Pin defs from the host registry so Add node creates connectable handles. */
  pins?: SerializedPin[];
  /** Default property bag (message, severity, …) merged into node data. */
  defaultData?: Record<string, unknown>;
  /** React Flow node type when `id` is a catalog class id (behaviour trees). */
  nodeType?: string;
  pure?: boolean;
  latent?: boolean;
  /**
   * A CSS colour for the row's chip, matching the node's header (`data.__headerColor`); text and icon
   * switch between black and white for contrast.
   */
  headerColor?: string;
  /** When true, added nodes stamp `data.__editorOnly` for the canvas banner. */
  editorOnly?: boolean;
  /**
   * How commonly this node is wanted: an integer 0–9, default 0. Pin-drag
   * ranking orders by it below Target affinity and above type match quality;
   * typed search breaks ties with it after learned picks; rows of 7 or more
   * fill Add Node's **Suggested** category.
   */
  weight?: number;
  /**
   * Add Node history never records this row: its id names something in one
   * document only (a Named Reroute usage), so a pick would teach nothing elsewhere.
   */
  noHistory?: boolean;
  /**
   * Not reachable from the host graph on its own (other-class members, engine
   * component APIs, scene-placed components, rows meant for a dragged pin).
   * Context Sensitive hides these rows while no pin is dragged.
   */
  outOfContext?: boolean;
  /**
   * The input taking the object the row acts on (its Target). Unless that pin
   * reads Self while unwired (`selfWhenUnwired`), a dragged pin lists the row
   * under Context Sensitive only when it connects to this pin; rows whose
   * Target the dragged object reaches rank first, its own class's first.
   */
  targetPinId?: string;
  /**
   * The only pins a dragged pin may connect to: under Context Sensitive the row
   * is listed only when the drag connects to one of them, and the new node is
   * wired to it (Create Event for a dispatcher: its Event output, never its
   * Object input). Unset, any compatible pin counts.
   */
  dragConnectPinIds?: readonly string[];
  /**
   * The class that declares this member row (a variable's Get / Set, a
   * function's Call, a dispatcher's Call / Bind / Unbind). From a dragged
   * output that reaches the row's Target, Add Node shows its category as
   * `Class …`; rows without it (Create Event, catalog nodes) never do.
   */
  memberOfClassId?: string;
  /**
   * More nodes added together with this one and wired to it (Assign: a Bind
   * node and the custom event bound by it). A dragged pin connects to this
   * node only.
   */
  bundle?: PaletteBundle;
};

/**
 * A node the editor inserts between two pins that do not connect directly (`GraphEditor.pinConversion`):
 * the output wires into its `inPinId` and its `outPinId` wires into the input.
 */
export type PinConversion = {
  /** Shown on the live wire over the input, such as `Convert to Vector3`. */
  label: string;
  /** The Add Node row the inserted node is built from. */
  paletteNode: PaletteNode;
  inPinId: string;
  outPinId: string;
};

/**
 * A data wire `pinCompatibility` refuses, offered to a host that can still make it by changing a
 * node (`GraphEditor.canResolveConnection` / `onResolveConnection`).
 */
export type GraphConnectionRequest = {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  /** The output as it connects, with its wildcard-resolved type. */
  sourcePin: SerializedPin;
  /** The input as it connects, with its wildcard-resolved type. */
  targetPin: SerializedPin;
  /** The wire the canvas would have added: its id, ends and edge type. */
  edge: GraphEdge;
};

export type PaletteBundle = {
  /** Placed at the new node's position plus `offset`, unselected. */
  nodes: ReadonlyArray<{ key: string; node: PaletteNode; offset: { x: number; y: number } }>;
  /** Wires between them; `"main"` names the node the row adds, any other end a `nodes` key. */
  edges: ReadonlyArray<{ source: string; sourceHandle: string; target: string; targetHandle: string }>;
};

/** The pin a wire is being dragged from, with its resolved type (a connected Wildcard's). */
export type GraphPinDragSource = {
  nodeId: string;
  pin: SerializedPin;
  type: SerializedPin["type"];
};

/**
 * Lets a node's body take a dragged wire as a new pin of that type (a
 * function's Input and Output nodes). While the wire is over a node that
 * `accepts` it, it shows **+ Add Pin**; released there, `drop` adds the pin
 * and its wire as one graph change. A release on a pin connects as usual.
 */
export type GraphPinDrop = {
  accepts: (targetNodeId: string, source: GraphPinDragSource) => boolean;
  drop: (targetNodeId: string, source: GraphPinDragSource) => void;
};

export type NavigateRequest = {
  nodeId?: string;
  pinId?: string;
};

export function hasSerializedPins(
  data: Record<string, unknown> | undefined,
): data is Record<string, unknown> & { __pins: SerializedPin[] } {
  return Array.isArray(data?.__pins);
}

/**
 * Whether canvas node data is a Reroute knot: a pass-through node with one `in` and one `out` pin,
 * drawn as a small knot. Hosts stamp the editor-only `__reroute: true` key, as they stamp `__pure`.
 */
export function isRerouteNodeData(data: Record<string, unknown> | undefined | null): boolean {
  return data?.__reroute === true;
}

/**
 * A node's **+ Add Pin** control, from the editor-only `__addPin` key that hosts stamp (as they
 * stamp `__pure`) on a node whose pin list can grow; absent at its maximum. `side` puts it under
 * the inputs (`in`) or outputs (`out`); `label` is the host's wording.
 */
export interface GraphAddPin {
  side: "in" | "out";
  label: string;
}

/** The node's Add Pin control, or undefined when its data declares none. */
export function addPinOf(data: Record<string, unknown> | undefined | null): GraphAddPin | undefined {
  const value = data?.__addPin;
  if (!value || typeof value !== "object") return undefined;
  const { side, label } = value as Partial<GraphAddPin>;
  return (side === "in" || side === "out") && typeof label === "string" && label ? { side, label } : undefined;
}
