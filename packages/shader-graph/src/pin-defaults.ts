import {
  materialInputIsBlankWhenUnset,
  materialNodeDefinition,
  type MaterialPinDefinition,
} from "./catalog";
import type {
  MaterialFunctionDocument,
  MaterialGraphEdge,
  MaterialGraphNode,
} from "./document";
import { fitVectorComponents } from "@haptic/core";
import { outputDefinition, outputUsesAttributes } from "./material-attributes";
import { isCompileTimeSwitch } from "./static-switch";
import { componentCount, isNumericType, type MaterialNumericType, type MaterialValueType } from "./types";
import { customGlslDefinition } from "./custom-glsl";
import { createTypeResolver } from "./resolve";
import { APPEND_VECTOR_TYPE } from "./append-vector";
import { materialPinTypePropertyKey, readMaterialPinType } from "./pin-type";

export { materialPinTypePropertyKey, readMaterialPinType } from "./pin-type";

export function materialPinDefaultPropertyKey(pinId: string): string {
  return `default:${pinId}`;
}

export function asNumberArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((component) =>
    typeof component === "number" && Number.isFinite(component) ? component : 0,
  );
}

export function readMaterialPinDefault(
  properties: Record<string, unknown>,
  pinId: string,
): number[] | undefined {
  return asNumberArray(properties[materialPinDefaultPropertyKey(pinId)]);
}

/**
 * An unwired value at `type`'s width, by the widening rule every conversion uses (`fitVectorComponents`): a scalar
 * fills every channel; a vector keeps its leading channels, drops extra ones and fills a missing x, y or z with 0
 * and a missing fourth channel with 1. No value is 0. Lowering and Details both read this, so the shader and the
 * inspector show the same value.
 */
export function materialDefaultComponents(
  type: MaterialValueType,
  value: readonly number[] | undefined,
): number[] {
  return fitVectorComponents(value && value.length > 0 ? value : [0], Math.max(1, componentCount(type)));
}

function zeroComponents(type: MaterialValueType): number[] {
  if (type === "float") return [0];
  if (!isNumericType(type)) return [];
  return Array.from({ length: componentCount(type) }, () => 0);
}

export type MaterialPinDefault = {
  pinId: string;
  name: string;
  /** The pin's declared type; a generic input's own type (`readMaterialPinType`), whatever its group resolves to. */
  type: MaterialValueType;
  colorHint?: boolean;
  value: number[];
  /**
   * Of an input that is blank while unset (`materialInputIsBlankWhenUnset`): whether nothing is typed on it. `value` is
   * then only what typing starts from.
   */
  unset?: boolean;
};

export type MaterialPinDefaultContext = {
  functions?: Record<string, MaterialFunctionDocument>;
};

function inputPins(
  node: MaterialGraphNode,
  context: MaterialPinDefaultContext,
): MaterialPinDefinition[] {
  if (node.type === "function.call") {
    const guid =
      typeof node.properties.functionGuid === "string"
        ? node.properties.functionGuid
        : undefined;
    const fn = guid ? context.functions?.[guid] : undefined;
    if (!fn) return [];
    return fn.inputs.map((pin) => ({
      id: pin.id,
      name: pin.name,
      type: { kind: pin.type },
      ...(pin.defaultValue ? { defaultValue: pin.defaultValue } : {}),
    }));
  }
  const definition = materialNodeDefinition(node.type);
  if (definition && outputUsesAttributes(node)) return [...outputDefinition(node, definition).inputs];
  return [...(definition && node.type === "custom.glsl" ? customGlslDefinition(node, definition).inputs : definition?.inputs ?? [])];
}

export function listUnconnectedMaterialPinDefaults(
  graph: { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] },
  nodeId: string,
  context: MaterialPinDefaultContext = {},
): MaterialPinDefault[] {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node) return [];
  const connected = new Set(
    graph.edges
      .filter((edge) => edge.targetNodeId === nodeId)
      .map((edge) => edge.targetPinId),
  );
  // A switch of Material Attributes takes no number on its other inputs.
  const attributes = isCompileTimeSwitch(node.type) && createTypeResolver(graph, context).genericOf(nodeId) === "attributes";
  const listed: MaterialPinDefault[] = [];
  for (const pin of inputPins(node, context)) {
    if (connected.has(pin.id)) continue;
    const kind = pin.type.kind;
    if (kind !== "generic" && !isNumericType(kind)) continue;
    if (kind === "generic" && attributes) continue;
    const authored = readMaterialPinDefault(node.properties, pin.id);
    const blankWhenUnset = materialInputIsBlankWhenUnset(node.type, pin.id);
    if (authored === undefined && pin.defaultValue === undefined && !blankWhenUnset) continue;
    // A generic input edits at its own type, not its group's: the group widens it where it is read.
    const type: MaterialNumericType = kind === "generic" ? readMaterialPinType(node.properties, pin.id) : kind;
    listed.push({
      pinId: pin.id,
      name: pin.name,
      type,
      ...(pin.colorHint ? { colorHint: true } : {}),
      value: materialDefaultComponents(type, authored ?? pin.defaultValue ?? zeroComponents(type)),
      ...(blankWhenUnset ? { unset: authored === undefined } : {}),
    });
  }
  return listed;
}

export function resolveMaterialPinDefault(
  node: MaterialGraphNode,
  pin: Pick<MaterialPinDefinition, "id" | "defaultValue">,
): number[] | undefined {
  return readMaterialPinDefault(node.properties, pin.id) ?? pin.defaultValue;
}

/**
 * Whether `pinId` is a generic input of the node, by its definition (Custom GLSL and Material Function
 * call pins are declared, never generic): the inputs that have an own type.
 */
export function isMaterialGenericInput(
  graph: { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] },
  nodeId: string,
  pinId: string,
  context: MaterialPinDefaultContext = {},
): boolean {
  // Append Vector resolves to what is on its pins (`appendVectorDefinition`); each has a type of its own all the same.
  const appends = graph.nodes.some((node) => node.id === nodeId && node.type === APPEND_VECTOR_TYPE);
  const resolver = appends ? null : createTypeResolver(graph, context);
  // A switch of Material Attributes takes no number.
  if (resolver?.genericOf(nodeId) === "attributes") return false;
  const definition = resolver ? resolver.definitionOf(nodeId) : materialNodeDefinition(APPEND_VECTOR_TYPE);
  return definition?.inputs.some((pin) => pin.id === pinId && pin.type.kind === "generic") ?? false;
}

/**
 * The graph with a generic input's own type set to `type` (**Convert Pin**): `pinType:<pinId>` is
 * stored, or removed for Float, and the pin's default is re-expressed at the new width from its value
 * at the old one (Float 2 becomes Vector3 (2, 2, 2); Vector3 (1, 2, 3) becomes Float 1; Vector2 (1, 2)
 * becomes Vector4 (1, 2, 1, 1)). A default the node did not store stays unstored while the new value
 * is the catalog's own at that width. Wires are untouched. Null when nothing changes: the pin is not a
 * generic input of the node, or already has that type.
 */
export function setMaterialPinType<T extends { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] }>(
  graph: T,
  nodeId: string,
  pinId: string,
  type: MaterialNumericType,
  context: MaterialPinDefaultContext = {},
): T | null {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node || !isMaterialGenericInput(graph, nodeId, pinId, context)) return null;
  const current = readMaterialPinType(node.properties, pinId);
  if (current === type) return null;
  const catalogDefault = materialNodeDefinition(node.type)?.inputs.find((entry) => entry.id === pinId)?.defaultValue;
  const authored = readMaterialPinDefault(node.properties, pinId);
  const value = materialDefaultComponents(type, materialDefaultComponents(current, authored ?? catalogDefault));
  const catalog = catalogDefault ? materialDefaultComponents(type, catalogDefault) : undefined;
  const properties: Record<string, unknown> = { ...node.properties };
  const typeKey = materialPinTypePropertyKey(pinId);
  const defaultKey = materialPinDefaultPropertyKey(pinId);
  if (type === "float") delete properties[typeKey];
  else properties[typeKey] = type;
  if (authored === undefined && catalog?.every((component, index) => component === value[index])) delete properties[defaultKey];
  else properties[defaultKey] = value;
  return { ...graph, nodes: graph.nodes.map((entry) => (entry === node ? { ...node, properties } : entry)) };
}
