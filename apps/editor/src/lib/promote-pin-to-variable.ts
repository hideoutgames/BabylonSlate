/**
 * **Promote to Variable** / **Promote to Local Variable** in a Script graph pin's menu: a new variable of the pin's
 * type, with a Set node fed by an output pin or a Get node feeding an unwired input pin, as one graph change. Pure
 * functions over `SerializedGraph`; the Class graph panel offers the items and commits the result.
 */
import { nextCopyName } from "@haptic/assets";
import { humanizePropertyLabel, type GraphClassMember, type SerializedGraph } from "@haptic/core";
import { CLASS_PIN_PICKER_TYPES, pinPickerLabel, walkAncestry, type NestedMenuItem } from "@haptic/editor-kit";
import { createEdgeId, estimateGraphNodeSize, hasSerializedPins, NODE_PLACEMENT_GAP, type SerializedPin } from "@haptic/graph-ui";
import {
  defaultValueForMember,
  pinTypeEquals,
  pinTypeForVariable,
  variableTypeFromPinType,
  type PinType,
  type TypeSchemas,
} from "@haptic/scripting";
import { addClassMember, classAllowsMemberKind } from "./class-members";
import { addVariableAccessNode, nextId } from "./class-member-nodes";
import { componentGraphMembersForClass } from "./component-graph-members";
import { wireEndType } from "./graph-pin-menu";

type GraphNode = SerializedGraph["nodes"][number];

/** Where the new variable is declared: on the Class, or as a Local Variable of the open function. */
export type PromoteTarget = "class" | "local";

/** The variable type fields a promoted pin gives its variable. */
type VariableFields = Pick<GraphClassMember, "typeId" | "typeClassId" | "container" | "keyTypeId" | "keyTypeClassId" | "signature">;

/** What promoting one pin makes: a Set for an output, a Get for an input, and the variable's name and type. */
export type PinPromotion = {
  direction: "in" | "out";
  /** The variable's name before it is made unique. */
  name: string;
  fields: VariableFields;
  /** An input's literal value, carried into the variable's default when both store it the same way. */
  literal?: unknown;
};

const PICKER_TYPES: ReadonlySet<string> = new Set(CLASS_PIN_PICKER_TYPES);

/**
 * The variable fields for a pin type, or null when no variable can hold it exactly: exec, an unresolved Wildcard,
 * a pose or frame, nested containers, a Delegate with outputs, a Structure or Enum without its asset. A type maps
 * only when the variable's type (`pinTypeForVariable`) is the same type again, so containers, Map keys and the
 * referenced class, asset type, Structure or Enum carry over exactly.
 */
export function variableFieldsForPinType(type: PinType): VariableFields | null {
  if (type.kind === "exec") return null;
  const spec = variableTypeFromPinType(type);
  if (!PICKER_TYPES.has(spec.typeId)) return null;
  if ((spec.typeId === "struct" || spec.typeId === "enum") && !spec.typeClassId) return null;
  if (!pinTypeEquals(pinTypeForVariable(spec), type)) return null;
  return {
    typeId: spec.typeId,
    ...(spec.typeClassId ? { typeClassId: spec.typeClassId } : {}),
    ...(spec.container !== "single" ? { container: spec.container } : {}),
    ...(spec.keyTypeId ? { keyTypeId: spec.keyTypeId } : {}),
    ...(spec.keyTypeClassId ? { keyTypeClassId: spec.keyTypeClassId } : {}),
    ...(spec.signature ? { signature: spec.signature } : {}),
  } as VariableFields;
}

function pinsOf(node: GraphNode | undefined): SerializedPin[] {
  return hasSerializedPins(node?.data) ? node.data.__pins : [];
}

/**
 * Whether the pin can be promoted, read from the graph as the canvas shows it (hydrated `__pins`, a Wildcard
 * resolved by its wires): a data pin whose type a variable can hold, and for an input, one with no wire.
 */
export function pinPromotion(canvas: SerializedGraph, nodeId: string, pinId: string): PinPromotion | null {
  const node = canvas.nodes.find((candidate) => candidate.id === nodeId);
  const pin = pinsOf(node).find((candidate) => candidate.id === pinId);
  if (!node || !pin || pin.kind === "exec") return null;
  if (pin.direction === "in" && canvas.edges.some((edge) => edge.target === nodeId && edge.targetHandle === pinId)) {
    return null;
  }
  const type = wireEndType(canvas, { nodeId, pinId });
  const fields = type ? variableFieldsForPinType(type) : null;
  if (!fields) return null;
  const label = pin.name.trim() ? humanizePropertyLabel(pin.name) : "";
  const literal = pin.direction === "in" ? node.data[`default:${pinId}`] : undefined;
  return {
    direction: pin.direction,
    name: label || pinPickerLabel(fields.typeId ?? ""),
    fields,
    ...(literal !== undefined ? { literal } : {}),
  };
}

/**
 * Where the host lets a promoted pin's variable go: the Class (when it may declare variables; a Function Library
 * may not), then the open function's Local Variables. An Animation Object declares its variables on its Animation
 * Graph, so it offers neither.
 */
export function promoteTargets(host: {
  parentClass: string | null;
  parentOf: (id: string) => string | null | undefined;
  assetType?: string | null;
  functionId: string | null;
  animationObject?: boolean;
}): PromoteTarget[] {
  if (host.animationObject) return [];
  const options = { parentClass: host.parentClass, parentOf: host.parentOf, assetType: host.assetType };
  const targets: PromoteTarget[] = [];
  if (classAllowsMemberKind("variable", options)) targets.push("class");
  if (host.functionId && classAllowsMemberKind("variable", { ...options, local: true })) targets.push("local");
  return targets;
}

const PROMOTE_ITEMS: Record<PromoteTarget, { label: string; testId: string }> = {
  class: { label: "Promote to Variable", testId: "graph-pin-promote-variable" },
  local: { label: "Promote to Local Variable", testId: "graph-pin-promote-local-variable" },
};

/** The pin menu's Promote items for `targets`, or none when the pin cannot be promoted. */
export function promotePinMenuItems(
  canvas: SerializedGraph,
  nodeId: string,
  pinId: string,
  targets: readonly PromoteTarget[],
  promote: (target: PromoteTarget) => void,
): NestedMenuItem[] {
  if (targets.length === 0 || !pinPromotion(canvas, nodeId, pinId)) return [];
  return targets.map((target) => ({
    id: `promote-${target}-variable`,
    label: PROMOTE_ITEMS[target].label,
    testId: PROMOTE_ITEMS[target].testId,
    onSelect: () => promote(target),
  }));
}

/**
 * Variable names a new Class variable must not take besides the graph's own: those its ancestors declare and its
 * components' variables, as the Class panel lists them.
 */
export function inheritedVariableNames(options: {
  graph: SerializedGraph;
  classId?: string;
  parentClass: string | null;
  parentOf: (id: string) => string | null | undefined;
  parentGraphs: Record<string, SerializedGraph>;
}): string[] {
  const names = walkAncestry(options.parentClass, options.parentOf).flatMap((ancestor) =>
    (options.parentGraphs[ancestor]?.members ?? []).filter((member) => member.kind === "variable").map((member) => member.name));
  for (const member of componentGraphMembersForClass(options)) names.push(member.name);
  return names;
}

/** Number literal shapes both a pin and a variable default store as plain fields (`{ x, y, z }`, `{ r, g, b, a }`). */
const NUMERIC_RECORD_TYPES: ReadonlySet<string> = new Set(["vec2", "vec3", "vec4", "rotator", "quat", "color"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether an input's literal is stored exactly as a variable of `typeId` stores its default. */
function literalFitsDefault(typeId: string, literal: unknown, typeDefault: unknown): boolean {
  switch (typeId) {
    case "bool":
      return typeof literal === "boolean";
    case "int":
      return Number.isInteger(literal);
    case "float":
      return typeof literal === "number" && Number.isFinite(literal);
    case "string":
      return typeof literal === "string";
    default: {
      if (!NUMERIC_RECORD_TYPES.has(typeId) || !isRecord(literal) || !isRecord(typeDefault)) return false;
      const keys = Object.keys(typeDefault).sort();
      return keys.join() === Object.keys(literal).sort().join() &&
        keys.every((key) => typeof literal[key] === "number" && Number.isFinite(literal[key]));
    }
  }
}

/** The new variable's default: the input's literal when it fits, else the type's default as the Inspector sets it. */
function newVariableDefault(promotion: PinPromotion, schemas?: TypeSchemas): unknown {
  const { typeId = "float", typeClassId, container } = promotion.fields;
  if (container === "array" || container === "map") return [];
  if (typeId === "object" || typeId === "wildcard" || typeId === "delegate") return undefined;
  if (typeId === "class") return typeClassId ?? "Object";
  const typeDefault = defaultValueForMember(typeId, typeClassId, schemas);
  return promotion.literal !== undefined && literalFitsDefault(typeId, promotion.literal, typeDefault)
    ? promotion.literal
    : typeDefault;
}

type Box = { x: number; y: number; width: number; height: number };

function nodeBox(node: GraphNode): Box {
  const sized = node as GraphNode & { width?: number; height?: number; measured?: { width?: number; height?: number } };
  const estimate = estimateGraphNodeSize(pinsOf(node), node.data);
  return {
    ...node.position,
    width: sized.measured?.width || sized.width || estimate.width,
    height: sized.measured?.height || sized.height || estimate.height,
  };
}

/** `origin`, or straight below it the first height clear of every node with the placement gap around it. */
function clearBelow(origin: { x: number; y: number }, size: { width: number; height: number }, boxes: readonly Box[]) {
  let y = origin.y;
  for (let step = 0; step <= boxes.length; step++) {
    const hit = boxes.find((box) =>
      origin.x < box.x + box.width + NODE_PLACEMENT_GAP && box.x < origin.x + size.width + NODE_PLACEMENT_GAP &&
      y < box.y + box.height + NODE_PLACEMENT_GAP && box.y < y + size.height + NODE_PLACEMENT_GAP);
    if (!hit) break;
    y = hit.y + hit.height + NODE_PLACEMENT_GAP;
  }
  return { x: origin.x, y };
}

/** Horizontal room left between the pin's node and the new Get or Set, for the wire. */
export const PROMOTE_NODE_GAP = 64;

/** A Set node's rows (exec and value in; exec and value out), and a Get's one value out. */
const SET_SIZE = estimateGraphNodeSize([{ direction: "in" }, { direction: "in" }, { direction: "out" }, { direction: "out" }]);
const GET_SIZE = estimateGraphNodeSize([{ direction: "out" }]);

export type PromotePinOptions = {
  /** The open slice as the canvas shows it (hydrated pins), where the pin is. */
  canvas: SerializedGraph;
  /** The document's whole logic graph (`logicGraphOrDefault`), which the result replaces. */
  content: SerializedGraph;
  nodeId: string;
  pinId: string;
  target: PromoteTarget;
  /** The open function graph, or null for the Event Graph. */
  functionId: string | null;
  classId?: string;
  /** Names the variable must not take besides the graph's own variables (`inheritedVariableNames`). */
  reservedNames?: readonly string[];
  /** Structure and Enum schemas, for the type default of such a variable. */
  schemas?: TypeSchemas;
  idFactory?: () => string;
};

/**
 * The whole next logic graph with the pin promoted, its new variable's id and the new Get or Set node's id; null when
 * the pin cannot be promoted there. The variable is made as the Class panel's Add Variable makes one (`addClassMember`,
 * a name free among every variable as `Name`, `Name_1`, …) and its node as the panel's Get / Set place one
 * (`addVariableAccessNode`). An output feeds a new Set placed to the right of its node (and drives its exec input when
 * the node's one exec output is free); an input takes a new Get placed to its left. No existing wire changes.
 */
export function promotePinToVariable(options: PromotePinOptions): { graph: SerializedGraph; memberId: string; nodeId: string } | null {
  const { canvas, content, nodeId, pinId, target, functionId } = options;
  const promotion = pinPromotion(canvas, nodeId, pinId);
  if (!promotion || (target === "local" && !functionId)) return null;
  if (functionId && !content.functionGraphs?.[functionId]) return null;
  const source = canvas.nodes.find((node) => node.id === nodeId)!;

  const taken = [
    ...(content.members ?? []).filter((member) => member.kind === "variable").map((member) => member.name),
    ...(options.reservedNames ?? []),
  ];
  const defaultValue = newVariableDefault(promotion, options.schemas);
  const withMember = addClassMember(content, "variable", nextCopyName(promotion.name, taken), options.idFactory, {
    ...promotion.fields,
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    ...(target === "local" ? { functionId: functionId! } : {}),
  });
  const added = withMember.members?.[withMember.members.length - 1];
  if (!added || added === content.members?.[content.members.length - 1]) return null;
  // Add Variable keeps no signature; a Delegate variable needs its inputs.
  const member: GraphClassMember = promotion.fields.signature ? { ...added, signature: promotion.fields.signature } : added;
  const members = [...withMember.members!.slice(0, -1), member];

  const output = promotion.direction === "out";
  const box = nodeBox(source);
  const size = output ? SET_SIZE : GET_SIZE;
  const origin = output
    ? { x: box.x + box.width + PROMOTE_NODE_GAP, y: box.y }
    : { x: box.x - size.width - PROMOTE_NODE_GAP, y: box.y };
  const position = clearBelow(origin, size, canvas.nodes.map(nodeBox));
  const newNodeId = nextId(options.idFactory);
  const placed = addVariableAccessNode({ ...withMember, members }, member, output ? "set" : "get", {
    functionId,
    classId: options.classId,
    position,
    idFactory: () => newNodeId,
  });

  const wire = (from: string, fromPin: string, to: string, toPin: string) =>
    ({ id: createEdgeId(from, fromPin, to, toPin), source: from, sourceHandle: fromPin, target: to, targetHandle: toPin });
  const wires = output
    ? [wire(nodeId, pinId, newNodeId, "value")]
    : [wire(newNodeId, "value", nodeId, pinId)];
  if (output) {
    // A free exec output runs the Set next; several, or one already wired, are left for the user to wire.
    const execOuts = pinsOf(source).filter((pin) => pin.kind === "exec" && pin.direction === "out");
    const only = execOuts.length === 1 ? execOuts[0]! : undefined;
    if (only && !canvas.edges.some((edge) => edge.source === nodeId && edge.sourceHandle === only.id)) {
      wires.push(wire(nodeId, only.id, newNodeId, "execIn"));
    }
  }
  const graph: SerializedGraph = functionId
    ? {
        ...placed,
        functionGraphs: {
          ...placed.functionGraphs,
          [functionId]: {
            ...placed.functionGraphs![functionId]!,
            edges: [...placed.functionGraphs![functionId]!.edges, ...wires],
          },
        },
      }
    : { ...placed, edges: [...placed.edges, ...wires] };
  return { graph, memberId: member.id, nodeId: newNodeId };
}
