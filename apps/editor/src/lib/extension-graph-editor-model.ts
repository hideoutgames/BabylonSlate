import {
  EXTENSION_GRAPH_REROUTE_NODE, extensionGraphNodePins, normalizeExtensionGraphDocument, resolveExtensionFieldValues,
  type ExtensionGraphDocument, type ExtensionGraphNode, type ExtensionGraphNodeContribution, type ExtensionGraphPin,
  type ExtensionGraphTypeContribution,
} from "@haptic/assets";
import { PASS_THROUGH_INPUT_PIN, PASS_THROUGH_OUTPUT_PIN, type ExtensionJsonValue } from "@haptic/core";
import type { GraphDocument, PaletteNode, SerializedPin } from "@haptic/graph-ui";
import { pinDefaultPropertyKey } from "@haptic/scripting";

/** Canvas node data key holding a node's field values, which round-trip through the canvas untouched. */
export const EXTENSION_GRAPH_FIELDS_KEY = "__fields";
const DEFAULT_KEY_PREFIX = pinDefaultPropertyKey("");

const REROUTE_PINS: SerializedPin[] = [
  { id: PASS_THROUGH_INPUT_PIN, name: "In", kind: "data", direction: "in", type: { kind: "resolvingWildcard" }, anyKind: true },
  { id: PASS_THROUGH_OUTPUT_PIN, name: "Out", kind: "data", direction: "out", type: { kind: "resolvingWildcard" }, anyKind: true },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * The canvas type of a data pin: a primitive as its scripting kind (so inline pin widgets edit it), `asset` as an
 * asset reference, and a pin type of the graph type as an `extension` kind carrying its id and colour.
 */
export function extensionPinCanvasType(pin: ExtensionGraphPin, graphType: ExtensionGraphTypeContribution): SerializedPin["type"] {
  if (pin.kind === "exec") return { kind: "exec" };
  if (pin.type === "asset") {
    const assetTypes = pin.assetTypes ?? [];
    return { kind: "assetRef", assetType: assetTypes.length === 1 ? assetTypes[0]! : "", assetTypes };
  }
  const custom = graphType.pinTypes.find((entry) => entry.id === pin.type);
  if (custom) return { kind: "extension", id: custom.id, color: custom.color };
  return { kind: pin.type ?? "wildcard" };
}

/** Longest exec output name a node shows; pin names never wrap, so a long choice would widen its node without limit. */
const EXEC_OUTPUT_NAME_LIMIT = 32;

function execOutputName(name: string): string {
  const chars = [...name];
  return chars.length > EXEC_OUTPUT_NAME_LIMIT ? `${chars.slice(0, EXEC_OUTPUT_NAME_LIMIT - 1).join("")}…` : name;
}

function canvasPins(
  pins: readonly ExtensionGraphPin[],
  type: ExtensionGraphNodeContribution,
  graphType: ExtensionGraphTypeContribution,
): SerializedPin[] {
  // A dynamic exec output (`<field>.<item id>`) is named by the user's list item text, shown as written.
  const dynamic = type.dynamicExecOutputs ? `${type.dynamicExecOutputs.field}.` : null;
  return pins.map((pin): SerializedPin => ({
    id: pin.id,
    name: pin.kind === "exec" && pin.direction === "out" ? execOutputName(pin.name) : pin.name,
    kind: pin.kind,
    direction: pin.direction,
    type: extensionPinCanvasType(pin, graphType),
    ...(pin.default !== undefined ? { defaultValue: pin.default } : {}),
    ...(dynamic && pin.kind === "exec" && pin.direction === "out" && pin.id.startsWith(dynamic) ? { literalLabel: true } : {}),
  }));
}

/** The node's title: its `titleField`'s non-empty text, else its display name. */
export function extensionGraphNodeTitle(type: ExtensionGraphNodeContribution, fields: Readonly<Record<string, ExtensionJsonValue>>): string {
  const value = type.titleField === undefined ? undefined : fields[type.titleField];
  return typeof value === "string" && value.trim() ? value : type.displayName;
}

/** Wildcard pins for each wire end on a node whose type is gone, so its wires stay drawn until it returns. */
function unknownNodePins(node: ExtensionGraphNode, document: ExtensionGraphDocument): SerializedPin[] {
  const pins = new Map<string, SerializedPin>();
  for (const edge of document.edges) {
    if (edge.targetNodeId === node.id) {
      pins.set(`in:${edge.targetPinId}`, { id: edge.targetPinId, name: edge.targetPinId, kind: "data", direction: "in", type: { kind: "wildcard" } });
    }
    if (edge.sourceNodeId === node.id) {
      pins.set(`out:${edge.sourcePinId}`, { id: edge.sourcePinId, name: edge.sourcePinId, kind: "data", direction: "out", type: { kind: "wildcard" } });
    }
  }
  return [...pins.values()];
}

/** A node type's header: its engine role (`__role`, coloured as engine nodes of that role) or its own hex colour. */
function headerData(type: ExtensionGraphNodeContribution): { __role: string } | { __headerColor: string } | Record<string, never> {
  if (type.role) return { __role: type.role };
  return type.color ? { __headerColor: type.color } : {};
}

/** The document as canvas data, with each node's pins, title, header role or colour and kind flags stamped on. */
export function extensionGraphToSerialized(document: ExtensionGraphDocument, graphType: ExtensionGraphTypeContribution): GraphDocument {
  const types = new Map(graphType.nodes.map((node) => [node.id, node]));
  return {
    nodes: document.nodes.map((node) => {
      const position = { ...node.position };
      if (node.type === EXTENSION_GRAPH_REROUTE_NODE) {
        return { id: node.id, type: node.type, position, data: { __nodeType: node.type, __pins: REROUTE_PINS, __reroute: true, title: "Reroute" } };
      }
      const type = types.get(node.type);
      const defaults = Object.fromEntries(Object.entries(node.inputs).map(([pinId, value]) => [pinDefaultPropertyKey(pinId), value]));
      return {
        id: node.id,
        type: node.type,
        position,
        data: {
          ...defaults,
          __nodeType: node.type,
          [EXTENSION_GRAPH_FIELDS_KEY]: node.fields,
          __pins: type ? canvasPins(extensionGraphNodePins(type, node.fields), type, graphType) : unknownNodePins(node, document),
          title: type ? extensionGraphNodeTitle(type, node.fields) : `Unknown Node: ${node.type}`,
          __category: type?.category ?? "",
          __pure: type?.pure === true,
          __latent: type?.latent === true,
          ...(type ? headerData(type) : {}),
        },
      };
    }),
    edges: document.edges.map((edge) => ({
      id: edge.id,
      source: edge.sourceNodeId,
      target: edge.targetNodeId,
      sourceHandle: edge.sourcePinId,
      targetHandle: edge.targetPinId,
    })),
  };
}

/** Canvas data back to a document: types, positions, field values and unwired input values (`default:<pinId>`). */
export function serializedToExtensionGraph(graph: GraphDocument, graphType: ExtensionGraphTypeContribution): ExtensionGraphDocument {
  return normalizeExtensionGraphDocument({
    nodes: graph.nodes.map((node) => {
      const data = isRecord(node.data) ? node.data : {};
      const inputs = Object.fromEntries(Object.entries(data)
        .filter(([key, value]) => key.startsWith(DEFAULT_KEY_PREFIX) && value !== undefined)
        .map(([key, value]) => [key.slice(DEFAULT_KEY_PREFIX.length), value]));
      return {
        id: node.id,
        type: node.type,
        position: node.position,
        fields: isRecord(data[EXTENSION_GRAPH_FIELDS_KEY]) ? data[EXTENSION_GRAPH_FIELDS_KEY] : {},
        inputs,
      };
    }),
    edges: graph.edges.flatMap((edge) => edge.sourceHandle && edge.targetHandle
      ? [{ id: edge.id, sourceNodeId: edge.source, sourcePinId: edge.sourceHandle, targetNodeId: edge.target, targetPinId: edge.targetHandle }]
      : []),
  }, graphType);
}

/** Add Node's Reroute row: a knot whose pins take exec or any data, as in every other graph. */
export const EXTENSION_GRAPH_REROUTE_PALETTE_NODE: PaletteNode = {
  id: EXTENSION_GRAPH_REROUTE_NODE,
  title: "Reroute",
  category: "Utility",
  searchAliases: ["knot", "redirect", "wire"],
  pins: REROUTE_PINS,
  defaultData: { __reroute: true },
};

/**
 * Add Node rows for the graph type's nodes in manifest order, then the Reroute row. An entry node type the graph
 * already holds is left out, since a graph runs from one node of each entry type.
 */
export function extensionGraphPaletteNodes(graphType: ExtensionGraphTypeContribution, document: ExtensionGraphDocument): PaletteNode[] {
  const present = new Set(document.nodes.map((node) => node.type));
  const rows = graphType.nodes.filter((node) => !(node.entry && present.has(node.id))).map((node): PaletteNode => {
    const fields = resolveExtensionFieldValues(node.fields);
    const title = extensionGraphNodeTitle(node, fields);
    return {
      id: node.id,
      title: node.displayName,
      ...(title !== node.displayName ? { nodeTitle: title } : {}),
      category: node.category,
      ...(node.description ? { description: node.description } : {}),
      ...(node.keywords.length ? { searchAliases: node.keywords } : {}),
      weight: node.weight,
      pure: node.pure,
      latent: node.latent,
      ...(node.color ? { headerColor: node.color } : {}),
      pins: canvasPins(extensionGraphNodePins(node, fields), node, graphType),
      defaultData: { [EXTENSION_GRAPH_FIELDS_KEY]: fields, ...headerData(node) },
    };
  });
  return [...rows, EXTENSION_GRAPH_REROUTE_PALETTE_NODE];
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

/**
 * The canvas connection rule, as the compiler's `graph.type_mismatch` judges a wire: exec meets exec; data pins
 * need the same kind; extension pin types need the same id; an asset input that names types takes only an asset
 * output whose types are all among them. A Reroute no wire has typed yet takes anything.
 */
export function extensionPinsAreCompatible(outgoing: Pick<SerializedPin, "kind" | "type">, incoming: Pick<SerializedPin, "kind" | "type">): boolean {
  if (outgoing.kind !== incoming.kind) return false;
  if (outgoing.kind === "exec") return true;
  const from = outgoing.type;
  const to = incoming.type;
  if (from.kind === "resolvingWildcard" || to.kind === "resolvingWildcard") return true;
  if (from.kind !== to.kind) return false;
  if (from.kind === "extension") return from.id === to.id;
  if (from.kind === "assetRef") {
    const accepted = stringList(to.assetTypes);
    if (accepted.length === 0) return true;
    const offered = stringList(from.assetTypes);
    return offered.length > 0 && offered.every((type) => accepted.includes(type));
  }
  return true;
}
