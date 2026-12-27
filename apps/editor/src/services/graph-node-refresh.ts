/**
 * Per-node property and pin-input derivation shared by editor hydration and
 * materialization. `graph-validation.ts` re-exports the public types.
 */
import { inputEventTitle } from "../lib/input-event-title";
import { SAVE_FIELD_NODE_TYPE_IDS } from "../lib/save-game-field-nodes";
import {
  carriesLoadingPolicy,
  isSoftLoading,
  normalizeDataTreeEntry,
  passThroughSources,
  type GraphClassMember,
  type GraphClassMemberPin,
  type SaveGameDefinition,
  type SerializedGraph,
} from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import {
  firstEnumMember,
  snapshotDataFields,
  reconcileDataEntry,
  type NodeRegistry,
  type PinType,
  type TypeSchemas,
  isDevelopmentOnlyByDefaultTypeId,
  pinTypeKey,
  resolveWildcardPinTypes,
  retypeMathExpressionInputs,
  MATH_EXPRESSION_NODE_ID,
  REROUTE_NODE_TYPE,
  pinDefaultPropertyKey,
  type GraphPin,
  objectRef,
  ENUM_TYPED_NODE_IDS,
  enumTypedNodeTitle,
  STRUCT_TYPED_NODE_IDS,
  structTypedNodeTitle,
  STRUCT_FIELD_NODE_IDS,
  ENGINE_ENUMS,
  structFieldNodeArrayPinId,
  structFieldNodePickedField,
} from "@haptic/scripting";
import { ENGINE_CLASS_SCRIPT_APIS, codeBaseIsReferencedObject } from "@haptic/object-model";
import {
  CREATE_EVENT_NODE_TYPE_ID,
  pinDefaultClassId,
  SELECTOR_TYPED_OUTPUT_NODES,
  isDispatcherNodeType,
  isGlobalEventNodeType,
  globalEventNodeTitle,
  callInterfaceTitle,
  isCallInterfaceMethodPin,
  SUBSYSTEM_GET_NODE_ID,
  OWNED_ACTOR_GET_NODE_ID,
  OWNED_COMPONENT_GET_NODE_ID,
  OWNED_TIMELINE_CLIP_GET_NODE_ID,
  TIMELINE_CREATE_CLIP_NODE_ID,
  TIMELINE_FROM_ASSET_NODE_ID,
  TIMELINE_GET_CLIP_NODE_ID,
  timelineClipNodeTitle,
  timelineCreateClipNodeTitle,
  isTimelineProxyPickerNode,
  timelineProxyNodeTitle,
  ownedActorGetTitle,
  ownedComponentGetTitle,
  ownedTimelineClipGetTitle,
  subsystemGetClassId,
  subsystemGetTitle,
  isNumericOperatorNode,
  numericOperands,
  numericOperandTypeOf,
  retypeNumericOperands,
  retypeNumericOperandsToOutput,
} from "@haptic/scripting-nodes";
import {
  dataGraphDefinitionGuid,
  dataGraphMetadata,
  selectedDataGraphEntry,
  dataGraphNodeTitle,
  isDataGraphNode,
  type DataGraphAssetEntry,
} from "../lib/data-graph";
import { rerouteNodeIdLookup, wiredSource } from "../lib/reroute-wires";
import { parentLookup } from "./graph-class-symbols";
import { ANIM_VARIABLE_NODE_TYPE_IDS, type AnimVariableLookup } from "./anim-variable-nodes";
import type { AnimGraphCatalogEntry } from "../lib/anim-graph-catalog";
import type { SpawnVariableLookup } from "./spawn-variables";
import { globalEventNodePins, type GlobalEventCatalogEntry } from "../lib/global-event-catalog";

export function catalogTypeId(node: {
  type: string;
  data: Record<string, unknown>;
}): string {
  const hinted = node.data.__nodeType;
  return typeof hinted === "string" ? hinted : node.type;
}

export function isInputEvent(typeId: string): boolean {
  return typeId === "input.actionEvent" || typeId === "input.axisEvent";
}

/** Nodes whose Actor input reads Self while unwired: saved pins from before it read Self are replaced. */
const SELF_ACTOR_NODE_IDS: ReadonlySet<string> = new Set([
  "actor.destroy",
  "actor.attachToBone",
  "actor.getName",
  "actor.attach",
  "actor.detach",
  "actor.getParent",
  "actor.setOwner",
  "actor.getOwner",
  "camera.possess",
  "camera.possessWithBlend",
  "transform.getLocation",
  "transform.setLocation",
  "transform.getRotation",
  "transform.setRotation",
  "transform.getScale",
  "transform.setScale",
  "transform.get",
  "transform.set",
  "transform.forward",
  "transform.right",
  "transform.up",
  "transform.addWorldOffset",
  "physics.addImpulse",
  "physics.moveCharacter",
  "navigation.moveTo",
  "navigation.stopMovement",
  "component.get",
  "component.has",
  "component.add",
]);

export function shouldRegeneratePins(typeId: string): boolean {
  if (isDataGraphNode(typeId)) return true;
  if (typeId.startsWith("tween.")) return true;
  if (typeId === "debug.executeScript") return true;
  // A console command's output pins are its parameters.
  if (typeId === "flow.event.commandRun") return true;
  if (isInputEvent(typeId)) return true;
  if (typeId === "input.getAxisValue") return true;
  if (SELF_ACTOR_NODE_IDS.has(typeId)) return true;
  // Signature pins of Event Dispatcher nodes and Create Event follow their `pins` rows.
  if (isDispatcherNodeType(typeId) || typeId === CREATE_EVENT_NODE_TYPE_ID) return true;
  // A Global Event's nodes take their pins from its fields.
  if (isGlobalEventNodeType(typeId)) return true;
  // A Save field node's pin follows its field's name and type (`applySaveFieldNodeSchema`).
  if (SAVE_FIELD_NODE_TYPE_IDS.has(typeId)) return true;
  // An Anim Graph Variable node's Value follows its variable's Enum (`applyAnimVariableType`).
  if (ANIM_VARIABLE_NODE_TYPE_IDS.has(typeId)) return true;
  // A knot's pins are always the catalog's, `anyKind` included.
  if (typeId === REROUTE_NODE_TYPE) return true;
  return (
    // A custom event's parameter pins and Output Delegate type follow its signature.
    typeId === "flow.event.custom" ||
    typeId === "flow.event.call" ||
    typeId === "flow.event.callParent" ||
    typeId === "functions.call" ||
    // Call <Function> Parent's pins are its function's signature.
    typeId === "functions.callParent" ||
    typeId === "interface.call" ||
    typeId === "flow.function.input" ||
    typeId === "flow.function.output" ||
    typeId === "variables.get" ||
    typeId === "variables.set" ||
    typeId === "variables.getValidated" ||
    typeId === "component.getNamed" ||
    // Typed as the graph's Class (`withSelfClassPins`).
    typeId === "actor.getSelf" ||
    // Cast, Create Object, Spawn Actor and the rest type an output from their selector.
    SELECTOR_TYPED_OUTPUT_NODES.has(typeId) ||
    typeId === SUBSYSTEM_GET_NODE_ID ||
    typeId === OWNED_ACTOR_GET_NODE_ID ||
    typeId === OWNED_COMPONENT_GET_NODE_ID ||
    typeId === OWNED_TIMELINE_CLIP_GET_NODE_ID ||
    typeId === TIMELINE_FROM_ASSET_NODE_ID ||
    typeId === TIMELINE_GET_CLIP_NODE_ID ||
    typeId === TIMELINE_CREATE_CLIP_NODE_ID ||
    isTimelineProxyPickerNode(typeId) ||
    STRUCT_TYPED_NODE_IDS.has(typeId) ||
    // Find Array Item by Field's Value follows the picked field of the Structure its Array holds.
    STRUCT_FIELD_NODE_IDS.has(typeId) ||
    ENUM_TYPED_NODE_IDS.has(typeId) ||
    typeId === "string.format" ||
    typeId === "flow.sequence" ||
    typeId === "flow.switchInt" ||
    typeId === "flow.switchString" ||
    typeId === "array.make" ||
    typeId === "map.make" ||
    typeId === "scene.change" ||
    // Operand and Out types follow the operand type properties.
    isNumericOperatorNode(typeId) ||
    // Pins follow the formula and the input types.
    typeId === MATH_EXPRESSION_NODE_ID ||
    isDevelopmentOnlyByDefaultTypeId(typeId)
  );
}

export function refreshVariableReferenceAccess(typeId: string, properties: Record<string, unknown>): void {
  if (typeId !== "variables.get") return;
  const api = ENGINE_CLASS_SCRIPT_APIS.find((entry) => entry.classId === properties.classId);
  const variable = api?.variables?.find((entry) =>
    entry.propertyKey === properties.propertyKey || entry.name === properties.variableName);
  if (variable?.getOnly) properties.getOnly = true;
  else if (variable) delete properties.getOnly;
}

function pinGuid(type: unknown, kind: "structRef" | "enumRef"): string | undefined {
  if (!type || typeof type !== "object") return undefined;
  const record = type as { kind?: unknown; guid?: unknown };
  if (record.kind !== kind) return undefined;
  return typeof record.guid === "string" && record.guid.trim()
    ? record.guid.trim()
    : undefined;
}

function connectedDataPinType(
  graph: SerializedGraph,
  nodeId: string,
  targetHandle: string,
  nodeRegistry: NodeRegistry,
): PinType | undefined {
  const edge = wiredSource(graph, nodeId, targetHandle);
  if (!edge) return undefined;
  const source = graph.nodes.find((node) => node.id === edge.nodeId);
  if (!source) return undefined;
  const rawData = { ...(source.data as Record<string, unknown>) };
  const typeId = catalogTypeId({ type: source.type, data: rawData });
  const def = nodeRegistry.get(typeId);
  const properties = { ...rawData };
  delete properties.__pins;
  delete properties.__nodeType;
  delete properties.title;
  const pins = def ? def.pins(properties) : [];
  const sourcePin = pins.find(
    (pin) => pin.id === edge.pinId || pin.name === edge.pinId,
  );
  return sourcePin?.type;
}

function connectedEnumGuid(
  graph: SerializedGraph,
  nodeId: string,
  nodeRegistry: NodeRegistry,
): string | undefined {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node) return undefined;
  const rawData = { ...(node.data as Record<string, unknown>) };
  const typeId = catalogTypeId({ type: node.type, data: rawData });
  const def = nodeRegistry.get(typeId);
  const properties = { ...rawData };
  delete properties.__pins;
  delete properties.__nodeType;
  delete properties.title;
  const pins = def ? def.pins(properties) : [];
  for (const pin of pins) {
    if (pin.kind !== "data" || pin.direction !== "in") continue;
    const type = connectedDataPinType(graph, nodeId, pin.id, nodeRegistry);
    const guid = pinGuid(type, "enumRef");
    if (guid) return guid;
  }
  return undefined;
}

/** How far `wiredPinType` follows wildcard nodes (Slice Array, Make Array, Select) back to a typed source. */
const MAX_WIRED_TYPE_DEPTH = 8;

/** The type each resolving wildcard of `pattern` stands for in `actual`, added to `bindings`. */
function bindWildcards(pattern: PinType, actual: PinType, bindings: Map<string, PinType>): void {
  if (pattern.kind === "resolvingWildcard") {
    if (actual.kind !== "resolvingWildcard" && !bindings.has(pattern.group ?? "")) bindings.set(pattern.group ?? "", actual);
  } else if (pattern.kind === "array" && actual.kind === "array") {
    bindWildcards(pattern.element, actual.element, bindings);
  } else if (pattern.kind === "map" && actual.kind === "map") {
    bindWildcards(pattern.key, actual.key, bindings);
    bindWildcards(pattern.value, actual.value, bindings);
  }
}

/** `type` with each bound wildcard replaced by its type. */
function substituteWildcards(type: PinType, bindings: ReadonlyMap<string, PinType>): PinType {
  if (type.kind === "resolvingWildcard") return bindings.get(type.group ?? "") ?? type;
  if (type.kind === "array") return { kind: "array", element: substituteWildcards(type.element, bindings) };
  if (type.kind === "map") return { kind: "map", key: substituteWildcards(type.key, bindings), value: substituteWildcards(type.value, bindings) };
  return type;
}

/**
 * The type of the value wired into `pinId`, through Reroute knots: the source pin's own type, with a wildcard source
 * (Slice Array, Make Array, Select) typed by the wires into its inputs of the same wildcard.
 */
function wiredPinType(
  graph: SerializedGraph,
  nodeId: string,
  pinId: string,
  nodeRegistry: NodeRegistry,
  depth = 0,
): PinType | undefined {
  const edge = wiredSource(graph, nodeId, pinId);
  if (!edge) return undefined;
  const source = graph.nodes.find((node) => node.id === edge.nodeId);
  if (!source) return undefined;
  const rawData = { ...(source.data as Record<string, unknown>) };
  const typeId = catalogTypeId({ type: source.type, data: rawData });
  const properties = { ...rawData };
  delete properties.__pins;
  delete properties.__nodeType;
  delete properties.title;
  const pins = nodeRegistry.get(typeId)?.pins(properties) ?? [];
  const type = pins.find((pin) => pin.id === edge.pinId || pin.name === edge.pinId)?.type;
  if (!type || !JSON.stringify(type).includes("resolvingWildcard") || depth >= MAX_WIRED_TYPE_DEPTH) return type;
  const bindings = new Map<string, PinType>();
  for (const pin of pins) {
    if (pin.direction !== "in" || pin.kind !== "data" || !JSON.stringify(pin.type).includes("resolvingWildcard")) continue;
    const wired = wiredPinType(graph, source.id, pin.id, nodeRegistry, depth + 1);
    if (wired) bindWildcards(pin.type, wired, bindings);
  }
  return substituteWildcards(type, bindings);
}

/**
 * Sort Array by Field and Find Array Item by Field follow the Structure the Array wired into them holds: its guid,
 * its current fields (the picked field's name and type come from them, by id) and, for an Enum field, the Enum's
 * member names in order. With no Structure wired in they keep only the picked field's id.
 */
export function applyStructFieldNodeSchema(
  typeId: string,
  properties: Record<string, unknown>,
  graph: SerializedGraph,
  nodeId: string,
  nodeRegistry: NodeRegistry,
  options?: Pick<HydrateGraphOptions, "structs" | "dataDefinitions" | "enums">,
): void {
  if (!STRUCT_FIELD_NODE_IDS.has(typeId)) return;
  const wired = wiredPinType(graph, nodeId, structFieldNodeArrayPinId(typeId), nodeRegistry);
  const guid = wired?.kind === "array" && wired.element.kind === "structRef" ? wired.element.guid.trim() : "";
  const schema = guid ? options?.structs?.[guid] ?? options?.dataDefinitions?.[guid] : undefined;
  delete properties.enumMembers;
  if (!guid) {
    delete properties.structGuid;
    delete properties.fields;
    return;
  }
  properties.structGuid = guid;
  // A Structure this editor does not know keeps the fields it was last seen with.
  if (schema) properties.fields = schema.fields;
  const field = structFieldNodePickedField(properties);
  if (field?.typeId === "enum" && field.typeClassId && !field.container) {
    const members = (options?.enums?.[field.typeClassId] ?? ENGINE_ENUMS.find((entry) => entry.id === field.typeClassId))?.members;
    if (members) properties.enumMembers = members.map((member) => member.name);
  }
}

function pinClassId(type: unknown): string | undefined {
  if (!type || typeof type !== "object") return undefined;
  const classId = (type as { classId?: unknown }).classId;
  return typeof classId === "string" && classId.trim() ? classId.trim() : undefined;
}

/**
 * The Class wired into `pinId`: the Class its source pin is typed as, else
 * `fallbackClassId` (the selector's declared class). Undefined while unwired.
 * A source that is itself selector-typed resolves its own wire first, so a
 * chain (Spawn Actor Deferred with a wired Class into Finish Deferred Spawn
 * Actor) keeps the Class; `seen` stops a cycle.
 */
function connectedSelectorClassId(
  graph: SerializedGraph,
  nodeId: string,
  pinId: string,
  fallbackClassId: string,
  nodeRegistry: NodeRegistry,
  seen: ReadonlySet<string> = new Set([nodeId]),
): string | undefined {
  const edge = wiredSource(graph, nodeId, pinId);
  if (!edge) return undefined;
  const source = graph.nodes.find((node) => node.id === edge.nodeId);
  if (!source) return fallbackClassId;
  const rawData = { ...(source.data as Record<string, unknown>) };
  const typeId = catalogTypeId({ type: source.type, data: rawData });
  const def = nodeRegistry.get(typeId);
  const properties = { ...rawData };
  delete properties.__pins;
  delete properties.__nodeType;
  delete properties.title;
  const chained = SELECTOR_TYPED_OUTPUT_NODES.has(typeId) && !seen.has(source.id)
    ? selectorPinProperties(typeId, properties, graph, source.id, nodeRegistry, new Set([...seen, source.id]))
    : properties;
  const pins = def ? def.pins(chained) : [];
  const sourcePin = pins.find(
    (pin) => pin.id === edge.pinId || pin.name === edge.pinId,
  );
  return pinClassId(sourcePin?.type) ?? fallbackClassId;
}

/**
 * Cast types its Result from the Class wired into it, else from the Class
 * picked on the node (`default:class`). Returns the pin inputs, for the
 * editor and validation alike.
 */
export function castPinProperties(
  properties: Record<string, unknown>,
  graph: SerializedGraph,
  nodeId: string,
  nodeRegistry: NodeRegistry,
): {
  pinProperties: Record<string, unknown>;
  defaultClassId: string;
  wiredClassId: string | undefined;
} {
  const defaultClassId = pinDefaultClassId(properties, "class", "Object");
  const wiredClassId = connectedSelectorClassId(graph, nodeId, "class", "Object", nodeRegistry);
  const resultClassId = wiredClassId ?? defaultClassId;
  return {
    pinProperties: { ...properties, "default:class": resultClassId },
    defaultClassId,
    wiredClassId,
  };
}

type RetypeNode = { id: string; type: string; data: Record<string, unknown> };

/** Nodes whose input types follow the wires into them: the numeric operators and Math Expression. */
export function followsWireTypes(typeId: string): boolean {
  return isNumericOperatorNode(typeId) || typeId === MATH_EXPRESSION_NODE_ID;
}
type RetypeEdge = SerializedGraph["edges"][number];

/**
 * Add, Subtract, Multiply, Divide, Modulo and Negate take each operand's type from the wire into
 * it (`retypeNumericOperands`), the way Cast takes its Class: derived on every refresh, so the
 * connect and the retype are one edit. The wire is read through Reroute knots, and a wildcard
 * source counts once the graph resolves it. A retyped node's Out can retype the operator it feeds,
 * so passes repeat until nothing changes. An operator none of whose operands has a type, wire or
 * value takes the type of the Int or vector input its Out feeds (`retypeNumericOperandsToOutput`),
 * so Add Node from an Int input adds an Int Add. `data.__pins` holds each node's current
 * pins; a changed node gets new data with fresh pins. Returns `nodes` itself when nothing changes.
 *
 * Cost: one scan when no operator has a wired operand or Out; else O(nodes + edges) per pass, plus a
 * wildcard resolve only when an operand reads an unresolved wildcard.
 */
export function retypeNumericOperatorNodes<N extends RetypeNode>(
  nodes: readonly N[],
  edges: readonly RetypeEdge[],
  nodeRegistry: NodeRegistry,
): readonly N[] {
  const operators: number[] = [];
  nodes.forEach((node, index) => {
    if (followsWireTypes(catalogTypeId(node))) operators.push(index);
  });
  if (operators.length === 0) return nodes;
  const into = new Map<string, RetypeEdge>();
  const wiredNodes = new Set<string>();
  // The first wire from each node's Out: an untyped operator takes the type of the input it feeds.
  const outOf = new Map<string, RetypeEdge>();
  for (const edge of edges) {
    into.set(pinTypeKey(edge.target, edge.targetHandle ?? ""), edge);
    wiredNodes.add(edge.target);
    if (edge.sourceHandle === "out" && !outOf.has(edge.source)) outOf.set(edge.source, edge);
  }
  const hasWiredOperand = operators.some((index) => {
    const node = nodes[index]!;
    const typeId = catalogTypeId(node);
    if (typeId === MATH_EXPRESSION_NODE_ID) return wiredNodes.has(node.id);
    return outOf.has(node.id) || numericOperands(typeId).some((operand) => into.has(pinTypeKey(node.id, operand.pinId)));
  });
  if (!hasWiredOperand) return nodes;
  const isKnot = rerouteNodeIdLookup(nodes);
  const sourceOf = (nodeId: string, pinId: string): { nodeId: string; pinId: string } | undefined => {
    const edge = into.get(pinTypeKey(nodeId, pinId));
    if (!edge) return undefined;
    if (!isKnot(edge.source)) return { nodeId: edge.source, pinId: edge.sourceHandle ?? "" };
    return passThroughSources(edges, isKnot, nodeId, pinId)[0];
  };
  const current = [...nodes];
  const indexById = new Map(current.map((node, index) => [node.id, index] as const));
  const pinsOf = (nodeId: string): GraphPin[] => {
    const pins = current[indexById.get(nodeId) ?? -1]?.data.__pins;
    return Array.isArray(pins) ? (pins as GraphPin[]) : [];
  };
  let resolved: Map<string, PinType> | undefined;
  const sourceType = (source: { nodeId: string; pinId: string }): PinType | undefined => {
    const type = pinsOf(source.nodeId).find((pin) => pin.id === source.pinId)?.type;
    if (type?.kind !== "resolvingWildcard") return type;
    resolved ??= resolveWildcardPinTypes({
      nodes: current.map((node) => ({ id: node.id, pins: pinsOf(node.id) })),
      edges: edges.map((edge) => ({
        sourceNodeId: edge.source, sourcePinId: edge.sourceHandle ?? "",
        targetNodeId: edge.target, targetPinId: edge.targetHandle ?? "",
      })),
    }).resolved;
    return resolved.get(pinTypeKey(source.nodeId, source.pinId));
  };
  let changedAny = false;
  for (let pass = 0; pass <= operators.length; pass++) {
    let changed = false;
    for (const index of operators) {
      const node = current[index]!;
      const typeId = catalogTypeId(node);
      const next = typeId === MATH_EXPRESSION_NODE_ID
        ? retypeMathExpressionInputs(node.data, (pinId) => {
          const source = sourceOf(node.id, pinId);
          return source ? sourceType(source) : undefined;
        })
        : retypeNumericOperands(typeId, node.data, (pinId) => {
          const source = sourceOf(node.id, pinId);
          return source ? { wired: true, type: numericOperandTypeOf(sourceType(source)) } : { wired: false };
        });
      const fed = next === node.data && typeId !== MATH_EXPRESSION_NODE_ID ? outOf.get(node.id) : undefined;
      const adopted = fed
        ? retypeNumericOperandsToOutput(
          typeId,
          node.data,
          numericOperandTypeOf(pinsOf(fed.target).find((pin) => pin.id === fed.targetHandle)?.type),
          (pinId) => into.has(pinTypeKey(node.id, pinId)),
        )
        : next;
      if (adopted === node.data) continue;
      const def = nodeRegistry.get(typeId);
      current[index] = { ...node, data: { ...adopted, __pins: def ? def.pins(adopted) : adopted.__pins } };
      changed = true;
    }
    if (!changed) break;
    changedAny = true;
    resolved = undefined;
  }
  return changedAny ? current : nodes;
}

/**
 * The pin inputs of a node whose output follows its selector
 * (`SELECTOR_TYPED_OUTPUT_NODES`: Create Object, Spawn Actor, Get Component,
 * Create Scene Layer and the rest), the way Cast types its Result: while the
 * selector is wired, the wired Class stands in for the picked one. A wired
 * Scene Layer asset types a plain Scene Layer. An Object selector (Finish
 * Deferred Spawn Actor) takes the Class of the Object wired in, never a value
 * of its own. Get Timeline Object Reference
 * From Timeline Asset follows its Timeline Asset input. Every other node's
 * properties come back unchanged.
 */
export function selectorPinProperties(
  typeId: string,
  properties: Record<string, unknown>,
  graph: SerializedGraph,
  nodeId: string,
  nodeRegistry: NodeRegistry,
  seen: ReadonlySet<string> = new Set([nodeId]),
): Record<string, unknown> {
  if (typeId === TIMELINE_FROM_ASSET_NODE_ID) return timelineFromAssetPinProperties(properties, graph, nodeId);
  const selector = SELECTOR_TYPED_OUTPUT_NODES.get(typeId);
  if (!selector) return properties;
  const key = pinDefaultPropertyKey(selector.pinId);
  if (selector.selector === "sceneLayerAsset") {
    return wiredSource(graph, nodeId, selector.pinId) ? { ...properties, [key]: "" } : properties;
  }
  const wiredClassId = connectedSelectorClassId(graph, nodeId, selector.pinId, selector.baseClassId, nodeRegistry, seen);
  if (selector.selector === "object") {
    const next = { ...properties };
    delete next[key];
    return wiredClassId ? { ...next, [key]: wiredClassId } : next;
  }
  return wiredClassId ? { ...properties, [key]: wiredClassId } : properties;
}

const VARIABLE_GET_NODE_IDS = new Set(["variables.get", "variables.getValidated"]);
const VARIABLE_ACCESS_NODE_IDS = new Set(["variables.get", "variables.getValidated", "variables.set"]);
/** The pins of a Get or Set Variable node that carry the variable's value. */
const VARIABLE_VALUE_PIN_IDS = new Set(["value", "out"]);

/**
 * A Get or Set Variable node's value pins, flagged `soft` when the variable they read or write is a Soft (Load On
 * Demand) asset or Class reference: this Class's own or inherited variable, or another Class's (`classId`) found in
 * `otherClassGraphs`. A variable not found here (an engine Class's, a function local) leaves the pins as they are.
 */
export function withSoftVariablePins<T extends { id: string; kind: string; soft?: boolean }>(
  typeId: string,
  properties: Record<string, unknown>,
  pins: T[],
  members: readonly GraphClassMember[] | undefined,
  options: Pick<HydrateGraphOptions, "classId" | "otherClassGraphs"> & { parentOf: (id: string) => string | null | undefined },
): T[] {
  if (!VARIABLE_ACCESS_NODE_IDS.has(typeId)) return pins;
  const variableId = typeof properties.variableId === "string" ? properties.variableId : "";
  if (!variableId) return pins;
  const matches = (member: GraphClassMember) => member.kind === "variable" && !member.functionId && member.id === variableId;
  const target = typeof properties.classId === "string" && properties.classId.trim() ? properties.classId.trim() : options.classId;
  let declaration = !target || target === options.classId ? members?.find(matches) : undefined;
  if (!declaration && target) {
    for (const ancestor of walkAncestry(target, options.parentOf)) {
      declaration = (ancestor === options.classId ? members : options.otherClassGraphs?.[ancestor]?.members)?.find(matches);
      if (declaration) break;
    }
  }
  if (!declaration || !isSoftLoading(declaration) || !carriesLoadingPolicy(declaration)) return pins;
  return pins.map((pin) => (pin.kind === "data" && VARIABLE_VALUE_PIN_IDS.has(pin.id) ? { ...pin, soft: true } : pin));
}

/**
 * Get Self's output, typed as the graph's own Class. It keeps the catalog's Actor where `ctx.self` is not an object of
 * that Class (a Behaviour Tree node and an Animation Graph run on an actor, a library on none) and where the Class's
 * ancestry is unknown, which nothing could judge.
 */
export function withSelfClassPins<T extends { type: unknown }>(
  typeId: string,
  pins: T[],
  options: Pick<HydrateGraphOptions, "classId" | "parentOf"> | undefined,
): T[] {
  const classId = options?.classId;
  if (typeId !== "actor.getSelf" || !classId) return pins;
  const lineage = walkAncestry(classId, parentLookup(options.parentOf));
  if (!lineage.includes("Object") || !lineage.every(codeBaseIsReferencedObject)) return pins;
  return pins.map((pin) => ({ ...pin, type: objectRef(classId) }));
}

/**
 * Get Timeline Object Reference From Timeline Asset types its Timeline from
 * the asset it names while you edit: the Timeline Asset input's own value, or
 * the default of this Class's variable wired into it. Anything else wired
 * there gives a plain Timeline; Cast narrows it.
 */
function timelineFromAssetPinProperties(
  properties: Record<string, unknown>,
  graph: SerializedGraph,
  nodeId: string,
): Record<string, unknown> {
  const edge = wiredSource(graph, nodeId, "timelineAsset");
  if (!edge) return properties;
  const source = graph.nodes.find((node) => node.id === edge.nodeId);
  const data = (source?.data ?? {}) as Record<string, unknown>;
  const type = typeof data.__nodeType === "string" ? data.__nodeType : source?.type;
  // Only this Class's own variables have their default here.
  const variable = type && VARIABLE_GET_NODE_IDS.has(type) && data.implicitSelf === true
    ? graph.members?.find((member) => member.kind === "variable" && !member.functionId && member.id === data.variableId)
    : undefined;
  const guid = variable?.typeId === "asset" && variable.typeClassId === "Timeline" && typeof variable.defaultValue === "string"
    ? variable.defaultValue.trim()
    : "";
  return { ...properties, timelineAssetGuid: guid };
}

function isEnumCatalogType(typeId: string): boolean {
  return ENUM_TYPED_NODE_IDS.has(typeId);
}

export function dataLiteralEntry(nodeId: string, properties: Record<string, unknown>) {
  try {
    return normalizeDataTreeEntry({ id: nodeId, parentId: null, name: "Values", values: properties["default:values"], schema: properties.dataSchema });
  } catch {
    return null;
  }
}

export function applyStructEnumSchema(
  typeId: string,
  properties: Record<string, unknown>,
  graph: SerializedGraph,
  nodeId: string,
  nodeRegistry: NodeRegistry,
  options?: HydrateGraphOptions,
): void {
  if (isDataGraphNode(typeId)) {
    const node = dataGraphMetadata(typeId)!;
    if (node.schema === false) return;
    if (typeId === "editorData.addEntry" && properties.definitionMode === "none") return;
    let guid = dataGraphDefinitionGuid(typeId, properties);
    if (!guid && node.definitionPath && !node.definitionPin && !graph.edges.some((edge) => edge.target === nodeId && ["tree", node.definitionPath].includes(edge.targetHandle ?? ""))) {
      guid = selectedDataGraphEntry(typeId, properties, options?.dataAssets ?? [])?.effectiveDefinitionGuid ?? "";
      if (guid) properties.definitionGuid = guid;
    }
    const schema = options?.dataDefinitions?.[guid];
    properties.title = dataGraphNodeTitle(typeId, schema?.name);
    if (node.definitionPin) {
      // A pin edit never clears the snapshot as the Inspector's Definition picker does,
      // and these reads author no values, so the snapshot is retaken from the picked Definition.
      delete properties.dataSchema;
    }
    if (schema && !Array.isArray(properties.dataSchema)) {
      const literal = properties["default:values"];
      const values = literal && typeof literal === "object" && !Array.isArray(literal) ? literal as Record<string, unknown> : {};
      properties.dataSchema = snapshotDataFields(schema.fields, values, {
        structs: options?.structs ?? {}, enums: options?.enums ?? {}, dataDefinitions: options?.dataDefinitions,
      }, new Set([guid]));
    }
    if (schema && (typeId === "editorData.addEntry" || typeId === "editorData.updateEntry") &&
      properties["default:values"] !== undefined && !graph.edges.some((edge) => edge.target === nodeId && edge.targetHandle === "values")) {
      const schemas = { structs: options?.structs ?? {}, enums: options?.enums ?? {}, dataDefinitions: options?.dataDefinitions };
      const authored = dataLiteralEntry(nodeId, properties);
      // Safe renames must remain editable while unrelated values need repair.
      // Missing fields stay missing and incompatible values retain their old
      // type snapshots; structural conflicts return the original entry atomically.
      if (authored) {
        const projected = reconcileDataEntry(authored, guid, schema.fields, schemas, { initializeMissingFields: false });
        if (projected.entry !== authored) {
          properties["default:values"] = projected.entry.values;
          properties.dataSchema = projected.entry.schema;
        }
      }
    }
  }
  if (STRUCT_TYPED_NODE_IDS.has(typeId)) {
    const guid =
      typeof properties.structGuid === "string"
        ? properties.structGuid.trim()
        : "";
    const schema = guid ? options?.structs?.[guid] : undefined;
    if (schema) {
      properties.fields = schema.fields;
      properties.title = structTypedNodeTitle(typeId, `${schema.name}${options?.dataDefinitions?.[guid] ? " Data" : ""}`);
    }
  }
  applyStructFieldNodeSchema(typeId, properties, graph, nodeId, nodeRegistry, options);
  if (isEnumCatalogType(typeId)) {
    const wiredGuid = connectedEnumGuid(graph, nodeId, nodeRegistry);
    if (wiredGuid) properties.enumGuid = wiredGuid;
    const guid =
      typeof properties.enumGuid === "string"
        ? properties.enumGuid.trim()
        : "";
    const schema = guid ? options?.enums?.[guid] : undefined;
    if (schema) {
      properties.members = schema.members;
      properties.title = enumTypedNodeTitle(typeId, schema.name);
      // An empty Make Enum value is the first member. One naming a member the Enum no longer has is kept (by id) and
      // reported (`enum.missing_member`); the game reads it as the first member.
      if (typeId === "enum.make" && !properties["default:value"]) {
        properties["default:value"] = firstEnumMember(guid, options?.enums);
      }
    }
  }
  if (typeId === "string.format") {
    const wired = graph.edges.some(
      (edge) => edge.target === nodeId && edge.targetHandle === "format",
    );
    properties.formatWired = wired;
    if (typeof properties["default:format"] !== "string") {
      properties["default:format"] = "{input}";
    }
  }
}

export function applyInterfaceCallPins(
  properties: Record<string, unknown>,
  options?: HydrateGraphOptions,
): void {
  const guid =
    typeof properties.interfaceGuid === "string"
      ? properties.interfaceGuid.trim()
      : "";
  // The function it calls, by id: its current name and pins. One the interface no longer has keeps its snapshot.
  const methodId =
    typeof properties.methodId === "string" ? properties.methodId.trim() : "";
  const iface = options?.scriptInterfaces?.find((entry) => entry.guid === guid);
  const methodDef = methodId ? iface?.methods.find((entry) => entry.id === methodId) : undefined;
  if (methodDef) properties.method = methodDef.name;
  const live = methodDef?.pins;
  const snapshot = Array.isArray(properties.pins)
    ? (properties.pins as GraphClassMemberPin[])
    : [];
  properties.pins = (live ?? snapshot).filter(isCallInterfaceMethodPin);
}

/**
 * A Global Event node follows its asset: its `pins` rows are the event's fields and its title the event's name, as
 * the catalog has them. A node whose asset is gone keeps its last fields and name (`globalEvent.missing_asset`).
 */
export function applyGlobalEventPins(
  properties: Record<string, unknown>,
  options?: Pick<HydrateGraphOptions, "globalEvents">,
): void {
  const guid = typeof properties.globalEventGuid === "string" ? properties.globalEventGuid.trim() : "";
  const entry = guid ? options?.globalEvents?.find((candidate) => candidate.guid === guid) : undefined;
  if (!entry) return;
  properties.pins = globalEventNodePins(entry.fields);
  properties.globalEventName = entry.name;
}

/** A Global Event node's title, from the event name it keeps. */
export function globalEventTitleOf(typeId: string, properties: Record<string, unknown>): string {
  const name = typeof properties.globalEventName === "string" ? properties.globalEventName : "";
  return globalEventNodeTitle(typeId === "globalEvent.call" ? "call" : "event", name);
}

/** A Call Function node's title: the name of the function it calls, or undefined while it names none. */
export function callFunctionTitle(properties: Record<string, unknown>): string | undefined {
  const name = typeof properties.functionName === "string" ? properties.functionName.trim() : "";
  return name || undefined;
}

export function hydratedNodeTitle(
  typeId: string,
  properties: Record<string, unknown>,
  authoredTitle: string | undefined,
  defTitle: string,
): string {
  if (isGlobalEventNodeType(typeId)) return globalEventTitleOf(typeId, properties);
  if (typeId === "functions.call") return callFunctionTitle(properties) ?? authoredTitle ?? defTitle;
  if (typeId === "interface.call") {
    return callInterfaceTitle(
      typeof properties.method === "string" ? properties.method : "",
    );
  }
  if (typeId === SUBSYSTEM_GET_NODE_ID) {
    return subsystemGetTitle(subsystemGetClassId(properties));
  }
  if (typeId === OWNED_ACTOR_GET_NODE_ID) return ownedActorGetTitle(properties);
  if (typeId === OWNED_COMPONENT_GET_NODE_ID) return ownedComponentGetTitle(properties);
  if (typeId === OWNED_TIMELINE_CLIP_GET_NODE_ID) return ownedTimelineClipGetTitle(properties);
  if (typeId === TIMELINE_GET_CLIP_NODE_ID) return timelineClipNodeTitle(properties);
  if (typeId === TIMELINE_CREATE_CLIP_NODE_ID) return timelineCreateClipNodeTitle(properties);
  if (isTimelineProxyPickerNode(typeId)) return timelineProxyNodeTitle(typeId, properties);
  if (
    typeof properties.title === "string" &&
    (typeId === "flow.event.call" ||
      typeId === "flow.event.callParent" ||
      isInputEvent(typeId) ||
      STRUCT_TYPED_NODE_IDS.has(typeId) ||
      isDataGraphNode(typeId) ||
      isEnumCatalogType(typeId) ||
      SAVE_FIELD_NODE_TYPE_IDS.has(typeId))
  ) {
    return properties.title;
  }
  return authoredTitle ?? defTitle;
}

export function refreshInputEvent(
  typeId: string,
  data: Record<string, unknown>,
  options: HydrateGraphOptions | undefined,
  graph: SerializedGraph,
  nodeId: string,
) {
  if (typeId === "input.getAxisValue") {
    // Get Input Axis Value's Value follows its unwired Input Axis's dimensions, as Event Input Axis's does.
    if (graph.edges.some((edge) => edge.target === nodeId && edge.targetHandle === "input")) return;
    const input = data["default:input"] as { Asset?: string } | undefined;
    const asset = options?.inputAssets?.find((entry) => entry.guid === input?.Asset && entry.type === "InputAxis");
    if (asset) data.valueType = asset.valueType;
    return;
  }
  if (!isInputEvent(typeId)) return;
  const action = typeId === "input.actionEvent";
  const wired = graph.edges.some((edge) => edge.target === nodeId && edge.targetHandle === "binding");
  if (action) data.valueType = "button";
  const binding = data["default:binding"] as { Input?: { Asset?: string } } | undefined;
  const asset = wired ? undefined
    : options?.inputAssets?.find((entry) => entry.guid === binding?.Input?.Asset && entry.type === (action ? "InputAction" : "InputAxis"));
  if (asset) {
    data.valueType = asset.valueType;
    data["default:binding"] = { ...binding, Input: { Name: asset.name, Asset: asset.guid } };
  }
  // The same rule every commit stores (`storeInputEventTitles`), from the binding as refreshed.
  data.title = inputEventTitle(typeId, data, wired);
}

/** An Input asset as graphs list it; `path` tells same-named ones apart in Add Node. */
export type InputPaletteAsset = { guid: string; name: string; type: string; valueType: string; path?: string };

export type HydrateGraphOptions = {
  dataAssets?: readonly DataGraphAssetEntry[];
  /** Active function slice, for Script Interface endpoint chrome. */
  functionId?: string;
  inputAssets?: readonly InputPaletteAsset[];
  parentOf?: (id: string) => string | null | undefined;
  structs?: TypeSchemas["structs"];
  dataDefinitions?: TypeSchemas["dataDefinitions"];
  enums?: TypeSchemas["enums"];
  /**
   * `materializeLogicGraph` keeps Enum pin defaults as stored (member ids) instead of the names the game reads, so
   * validation can report a value whose member is gone (`enum.missing_member`).
   */
  storedEnumValues?: boolean;
  classId?: string;
  otherClassGraphs?: Record<string, SerializedGraph>;
  functionGraphs?: SerializedGraph["functionGraphs"];
  /** The project's Script Interfaces: Call Interface nodes follow their functions by id. */
  scriptInterfaces?: ReadonlyArray<{
    guid: string;
    name: string;
    methods: ReadonlyArray<{ id: string; name: string; pins?: GraphClassMemberPin[]; requireImplementation?: false }>;
  }>;
  /** The project's Global Events: their nodes' pins and titles follow these. */
  globalEvents?: readonly GlobalEventCatalogEntry[];
  /** The project's default Save Game, resolved: Get and Set Save field nodes follow its fields by id. */
  saveGameDefinition?: SaveGameDefinition;
  /**
   * Expose on Spawn variables by Class, for the inputs of Spawn Actor, Spawn Actor Deferred and Create Object. Without
   * it they come from `classId`'s own members and `otherClassGraphs` (a function slice has no members, so its compile
   * passes it).
   */
  spawnVariables?: SpawnVariableLookup;
  /** The project's Animation Graphs: Get and Set Anim Graph Variable take the Enum of the variable they name. */
  animGraphs?: readonly AnimGraphCatalogEntry[];
  /**
   * That lookup, for a function slice, which has no components: without it, it comes from `animGraphs`, the graph's own
   * components and `otherClassGraphs`.
   */
  animVariables?: AnimVariableLookup;
  /**
   * Refresh Node (`refreshScriptGraphNodes`): these nodes rebuild their pins, title and canvas
   * metadata from their catalog definition even when their type keeps saved pins
   * (`shouldRegeneratePins`). A node whose type has no definition keeps its saved pins.
   */
  regenerateNodeIds?: ReadonlySet<string>;
};
