import { EXTENSION_NODE_PIN_TYPES, normalizeExtensionFields, type ExtensionField } from "./extension-fields";

/** A data pin type a graph type adds beside the primitives; wires join only pins of one type. */
export interface ExtensionGraphPinType {
  id: string;
  displayName: string;
  /** `#rgb` or `#rrggbb`. */
  color: string;
}

export interface ExtensionGraphExecPin {
  id: string;
  name: string;
}

export interface ExtensionGraphDataPin {
  id: string;
  name: string;
  /** An EXTENSION_NODE_PIN_TYPES name, "asset", or a pin type id of this graph type. */
  type: string;
  /** Header types an `asset` pin accepts. */
  assetTypes?: string[];
  /** Primitive inputs only: the literal used while the pin is not wired. */
  default?: string | number | boolean;
}

/** Node roles a graph node's header can take, matching the engine graphs' header colours by role. */
export const EXTENSION_GRAPH_NODE_ROLES = ["event", "function", "pure", "flow", "variable", "latent", "debug", "call-parent"] as const;
export type ExtensionGraphNodeRole = (typeof EXTENSION_GRAPH_NODE_ROLES)[number];

/** A node of an extension graph type; its game function is the library export `call`. */
export interface ExtensionGraphNodeContribution {
  id: string;
  displayName: string;
  category: string;
  description?: string;
  keywords: string[];
  /**
   * Header colour, `#rgb` or `#rrggbb`. The manifest key `color` also takes a
   * role name, which normalises to `role` instead; never both.
   */
  color?: string;
  /** Header coloured like engine nodes of this role. */
  role?: ExtensionGraphNodeRole;
  iconKey?: string;
  /** Add Node search weight, 0..9. */
  weight: number;
  /** A run starts here; a graph holds at most one node of each entry type. */
  entry: boolean;
  /** No exec pins; evaluated where its outputs are read. */
  pure: boolean;
  /** Drawn as waiting; every exec call is awaited either way. */
  latent: boolean;
  /** The game library export it calls; optional only when `entry`. */
  call?: string;
  /** Default `[{ id: "then", name: "" }]`; `[]` ends the run. */
  execOutputs: ExtensionGraphExecPin[];
  /** One exec output per item of a struct list field of this node. */
  dynamicExecOutputs?: { field: string };
  inputs: ExtensionGraphDataPin[];
  outputs: ExtensionGraphDataPin[];
  fields: ExtensionField[];
  /** Field whose value is the node's title. */
  titleField?: string;
  /** Id of a node body the extension registers with `api.ui.registerNodeBody`. */
  body?: string;
}

/** A graph type an extension declares in `contributes.graphTypes`. */
export interface ExtensionGraphTypeContribution {
  id: string;
  displayName: string;
  pinTypes: ExtensionGraphPinType[];
  nodes: ExtensionGraphNodeContribution[];
}

/** Ids of graph types, pin types, nodes and exec outputs: the field id rule. */
const GRAPH_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
/** Reserved node id of the reroute knot every graph type has. */
const REROUTE_NODE_ID = "reroute";
/** The exec input pin id every exec node has. */
const EXEC_IN_PIN_ID = "execIn";
const ASSET_PIN_TYPE = "asset";
const ID_RULE = "must start with a letter and use letters, digits, _ or -";

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${what} is required.`);
  return value.trim();
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function list(value: unknown, what: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${what} must be a list.`);
  return value;
}

function flag(value: unknown, what: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new Error(`${what} must be true or false.`);
  return value;
}

function graphId(value: unknown, what: string): string {
  const id = text(value, `${what} id`);
  if (!GRAPH_ID.test(id)) throw new Error(`${what} id ${id} ${ID_RULE}.`);
  return id;
}

function color(value: unknown, what: string): string {
  const hex = text(value, what);
  if (!HEX_COLOR.test(hex)) throw new Error(`${what} must be a hex colour such as #3a7 or #33aa77.`);
  return hex;
}

/**
 * A node's manifest `color`: a hex colour, or a role name. A normalised
 * manifest holds the role as `role`, which reads back the same way.
 */
function nodeColor(raw: Record<string, unknown>, where: string): { color: string } | { role: ExtensionGraphNodeRole } | Record<string, never> {
  const value = raw.color !== undefined ? raw.color : raw.role;
  if (value === undefined) return {};
  if (typeof value === "string" && HEX_COLOR.test(value.trim())) return { color: value.trim() };
  if (typeof value === "string" && (EXTENSION_GRAPH_NODE_ROLES as readonly string[]).includes(value.trim())) {
    return { role: value.trim() as ExtensionGraphNodeRole };
  }
  throw new Error(`${where} color must be a hex colour such as #3a7 or #33aa77, or a node role: event, function, pure, flow, variable, latent, debug or call-parent.`);
}

function normalizePinType(value: unknown, graph: string): ExtensionGraphPinType {
  const raw = record(value, `Graph type ${graph} pin type`);
  const id = graphId(raw.id, `Graph type ${graph} pin type`);
  if ((EXTENSION_NODE_PIN_TYPES as readonly string[]).includes(id) || id === ASSET_PIN_TYPE) {
    throw new Error(`Graph type ${graph} pin type ${id} uses a built-in pin type name; choose another id.`);
  }
  return { id, displayName: text(raw.displayName, `Graph type ${graph} pin type ${id} displayName`), color: color(raw.color, `Graph type ${graph} pin type ${id} color`) };
}

function normalizeDataPin(value: unknown, where: string, direction: "input" | "output", pinTypes: ReadonlySet<string>): ExtensionGraphDataPin {
  const raw = record(value, `${where} ${direction}`);
  const id = text(raw.id, `${where} ${direction} id`);
  if (!IDENTIFIER.test(id) || id === EXEC_IN_PIN_ID) throw new Error(`${where} pin id ${id} must be a JavaScript identifier other than ${EXEC_IN_PIN_ID}.`);
  const type = text(raw.type, `${where} pin ${id} type`);
  const primitive = (EXTENSION_NODE_PIN_TYPES as readonly string[]).includes(type);
  if (!primitive && type !== ASSET_PIN_TYPE && !pinTypes.has(type)) {
    throw new Error(`${where} pin ${id} has an unknown type: ${type}. Use a built-in pin type, asset, or a pin type the graph type declares.`);
  }
  let assetTypes: string[] | undefined;
  if (raw.assetTypes !== undefined) {
    if (type !== ASSET_PIN_TYPE) throw new Error(`${where} pin ${id} lists assetTypes, which only asset pins take.`);
    assetTypes = list(raw.assetTypes, `${where} pin ${id} assetTypes`).map((entry) => text(entry, `${where} pin ${id} asset type`));
  }
  const fallback = raw.default;
  if (fallback !== undefined) {
    if (direction === "output") throw new Error(`${where} output ${id} cannot have a default.`);
    const expected = type === "bool" ? "boolean" : type === "string" ? "string" : type === "int" || type === "float" ? "number" : null;
    if (!expected || typeof fallback !== expected || (expected === "number" && !Number.isFinite(fallback))) {
      throw new Error(`${where} input ${id} has a default that does not match its type; only bool, int, float and string inputs take one.`);
    }
  }
  return {
    id, name: text(raw.name, `${where} pin ${id} name`), type,
    ...(assetTypes ? { assetTypes } : {}),
    ...(fallback !== undefined ? { default: fallback as string | number | boolean } : {}),
  };
}

function normalizeExecPins(value: unknown, where: string): ExtensionGraphExecPin[] {
  return list(value, `${where} execOutputs`).map((entry) => {
    const raw = record(entry, `${where} exec output`);
    const id = graphId(raw.id, `${where} exec output`);
    if (id === EXEC_IN_PIN_ID) throw new Error(`${where} exec output id ${EXEC_IN_PIN_ID} is reserved.`);
    return { id, name: typeof raw.name === "string" ? raw.name.trim() : "" };
  });
}

function normalizeNode(value: unknown, typeId: string, typeName: string, pinTypes: ReadonlySet<string>): ExtensionGraphNodeContribution {
  const raw = record(value, `Graph type ${typeId} node`);
  const id = graphId(raw.id, `Graph type ${typeId} node`);
  if (id === REROUTE_NODE_ID) throw new Error(`Graph type ${typeId} node id ${REROUTE_NODE_ID} is reserved for reroute knots.`);
  const where = `Graph type ${typeId} node ${id}`;
  const entry = flag(raw.entry, `${where} entry`);
  const pure = flag(raw.pure, `${where} pure`);
  const latent = flag(raw.latent, `${where} latent`);
  if (pure && (entry || latent)) throw new Error(`${where} is pure, so it cannot be an entry or latent.`);
  const call = optionalText(raw.call);
  if (call === undefined && !entry) throw new Error(`${where} needs a call: the game library export it runs.`);
  if (call !== undefined && !IDENTIFIER.test(call)) throw new Error(`${where} call ${call} must be a JavaScript identifier naming a game library export.`);
  const inputs = list(raw.inputs, `${where} inputs`).map((pin) => normalizeDataPin(pin, where, "input", pinTypes));
  const outputs = list(raw.outputs, `${where} outputs`).map((pin) => normalizeDataPin(pin, where, "output", pinTypes));
  if (pure && outputs.length === 0) throw new Error(`${where} is pure, so it needs an output.`);
  if (call === undefined && inputs.length + outputs.length > 0) throw new Error(`${where} has data pins, so it needs a call to read or fill them.`);
  if (pure && (raw.execOutputs !== undefined || raw.dynamicExecOutputs !== undefined)) throw new Error(`${where} is pure, so it has no exec outputs.`);
  const execOutputs = pure ? [] : raw.execOutputs === undefined ? [{ id: "then", name: "" }] : normalizeExecPins(raw.execOutputs, where);
  const fields = normalizeExtensionFields(raw.fields);
  let dynamicExecOutputs: { field: string } | undefined;
  if (raw.dynamicExecOutputs !== undefined) {
    const field = text(record(raw.dynamicExecOutputs, `${where} dynamicExecOutputs`).field, `${where} dynamicExecOutputs field`);
    const declared = fields.find((candidate) => candidate.id === field);
    if (!declared || declared.type !== "list" || declared.of.kind !== "struct") {
      throw new Error(`${where} dynamicExecOutputs must name one of its list fields whose items have fields; ${field} is not one.`);
    }
    dynamicExecOutputs = { field };
  }
  const pinIds = [...inputs, ...outputs, ...execOutputs].map((pin) => pin.id);
  if (new Set(pinIds).size !== pinIds.length) throw new Error(`${where} has duplicate pin ids.`);
  const titleField = optionalText(raw.titleField);
  if (titleField !== undefined && !fields.some((field) => field.id === titleField)) throw new Error(`${where} titleField ${titleField} is not one of its fields.`);
  let weight = 0;
  if (raw.weight !== undefined) {
    if (typeof raw.weight !== "number" || !Number.isInteger(raw.weight) || raw.weight < 0 || raw.weight > 9) throw new Error(`${where} weight must be a whole number from 0 to 9.`);
    weight = raw.weight;
  }
  const keywords = list(raw.keywords, `${where} keywords`).map((keyword) => text(keyword, `${where} keyword`));
  return {
    id, displayName: text(raw.displayName, `${where} displayName`),
    category: optionalText(raw.category) ?? typeName,
    ...(optionalText(raw.description) ? { description: optionalText(raw.description) } : {}),
    keywords,
    ...nodeColor(raw, where),
    ...(optionalText(raw.iconKey) ? { iconKey: optionalText(raw.iconKey) } : {}),
    weight, entry, pure, latent,
    ...(call !== undefined ? { call } : {}),
    execOutputs,
    ...(dynamicExecOutputs ? { dynamicExecOutputs } : {}),
    inputs, outputs, fields,
    ...(titleField !== undefined ? { titleField } : {}),
    ...(optionalText(raw.body) ? { body: optionalText(raw.body) } : {}),
  };
}

function normalizeGraphType(value: unknown, index: number): ExtensionGraphTypeContribution {
  const raw = record(value, `Extension graph type ${index + 1}`);
  const id = graphId(raw.id, "Graph type");
  const displayName = text(raw.displayName, `Graph type ${id} displayName`);
  const pinTypes = list(raw.pinTypes, `Graph type ${id} pinTypes`).map((entry) => normalizePinType(entry, id));
  const pinTypeIds = new Set(pinTypes.map((pinType) => pinType.id));
  if (pinTypeIds.size !== pinTypes.length) throw new Error(`Graph type ${id} pin type ids must be unique.`);
  const nodes = list(raw.nodes, `Graph type ${id} nodes`).map((entry) => normalizeNode(entry, id, displayName, pinTypeIds));
  if (new Set(nodes.map((node) => node.id)).size !== nodes.length) throw new Error(`Graph type ${id} node ids must be unique.`);
  if (!nodes.some((node) => node.entry)) throw new Error(`Graph type ${id} needs an entry node, where a run starts.`);
  return { id, displayName, pinTypes, nodes };
}

/** Validates `contributes.graphTypes`. */
export function normalizeExtensionGraphTypes(value: unknown): ExtensionGraphTypeContribution[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Extension graph types must be a list.");
  const types = value.map(normalizeGraphType);
  if (new Set(types.map((type) => type.id)).size !== types.length) throw new Error("Extension graph type ids must be unique.");
  return types;
}
