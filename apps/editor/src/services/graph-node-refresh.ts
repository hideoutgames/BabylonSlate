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
  isCustomEasingCurveEnumValue,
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
} from "@haptic/scripting";
import { ENGINE_CLASS_SCRIPT_APIS, isLockedEngineClassId } from "@haptic/object-model";
import { formatEventMemberName } from "@haptic/editor-kit";
import { customEventRows, parentLookup } from "./graph-class-symbols";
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
  if (isInputEvent(typeId)) return true;
  if (SELF_ACTOR_NODE_IDS.has(typeId)) return true;
  // Signature pins of Event Dispatcher nodes and Create Event follow their `pins` rows.
  if (isDispatcherNodeType(typeId) || typeId === CREATE_EVENT_NODE_TYPE_ID) return true;
  // A Global Event's nodes take their pins from its fields.
  if (isGlobalEventNodeType(typeId)) return true;
  // A Save field node's pin follows its field's name and type (`applySaveFieldNodeSchema`).
  if (SAVE_FIELD_NODE_TYPE_IDS.has(typeId)) return true;
  // A knot's pins are always the catalog's, `anyKind` included.
  if (typeId === REROUTE_NODE_TYPE) return true;
  return (
    // A custom event's parameter pins and Output Delegate type follow its signature.
    typeId === "flow.event.custom" ||
    typeId === "flow.event.call" ||
    typeId === "flow.event.callParent" ||
    typeId === "functions.call" ||
    typeId === "interface.call" ||
    typeId === "flow.function.input" ||
    typeId === "flow.function.output" ||
    typeId === "variables.get" ||
    typeId === "variables.set" ||
    typeId === "variables.getValidated" ||
    typeId === "component.getNamed" ||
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
    typeId === "struct.make" ||
    typeId === "struct.break" ||
    typeId === "enum.make" ||
    typeId === "enum.equals" ||
    typeId === "enum.notEquals" ||
    typeId === "enum.toString" ||
    typeId === "enum.switch" ||
    typeId === "enum.select" ||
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
 * value takes the type of the Integer or vector input its Out feeds (`retypeNumericOperandsToOutput`),
 * so Add Node from an Integer input adds an Integer Add. `data.__pins` holds each node's current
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
  const matches = (member: GraphClassMember) => member.kind === "variable" && !member.functionId &&
    (variableId ? member.id === variableId : member.name === properties.variableName);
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
    ? graph.members?.find((member) => member.kind === "variable" && !member.functionId &&
      (typeof data.variableId === "string" && data.variableId ? member.id === data.variableId : member.name === data.variableName))
    : undefined;
  const guid = variable?.typeId === "asset" && variable.typeClassId === "Timeline" && typeof variable.defaultValue === "string"
    ? variable.defaultValue.trim()
    : "";
  return { ...properties, timelineAssetGuid: guid };
}

function isEnumCatalogType(typeId: string): boolean {
  return (
    typeId === "enum.make" ||
    typeId === "enum.equals" ||
    typeId === "enum.notEquals" ||
    typeId === "enum.toString" ||
    typeId === "enum.switch" ||
    typeId === "enum.select"
  );
}

function enumNodeTitle(typeId: string, enumName: string): string {
  switch (typeId) {
    case "enum.make":
      return `Make ${enumName}`;
    case "enum.equals":
      return `Equal ${enumName}`;
    case "enum.notEquals":
      return `Not Equal ${enumName}`;
    case "enum.toString":
      return `${enumName} to String`;
    case "enum.switch":
      return `Switch On ${enumName}`;
    case "enum.select":
      return `Select ${enumName}`;
    default:
      return enumName;
  }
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
  if (typeId === "struct.make" || typeId === "struct.break") {
    const guid =
      typeof properties.structGuid === "string"
        ? properties.structGuid.trim()
        : "";
    const schema = guid ? options?.structs?.[guid] : undefined;
    if (schema) {
      properties.fields = schema.fields;
      properties.title = `${typeId === "struct.make" ? "Make" : "Break"} ${schema.name}${options?.dataDefinitions?.[guid] ? " Data" : ""}`;
    }
  }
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
      properties.title = enumNodeTitle(typeId, schema.name);
      if (typeId === "enum.make") {
        const current =
          typeof properties.value === "string" ? properties.value : "";
        if (!schema.members.some((member) => member.name === current) && !isCustomEasingCurveEnumValue(guid, current)) {
          properties.value = schema.members[0]?.name ?? "";
        }
      }
      if (typeId === "enum.select") {
        const current =
          typeof properties["default:index"] === "string"
            ? properties["default:index"]
            : "";
        if (!schema.members.some((member) => member.name === current) && !isCustomEasingCurveEnumValue(guid, current)) {
          properties["default:index"] = schema.members[0]?.name ?? "";
        }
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
  const method =
    typeof properties.method === "string" ? properties.method.trim() : "";
  const iface = options?.scriptInterfaces?.find((entry) => entry.guid === guid);
  const methodDef = iface?.methods.find((entry) => entry.name === method);
  const live = methodDef?.pins;
  const snapshot = Array.isArray(properties.pins)
    ? (properties.pins as GraphClassMemberPin[])
    : [];
  properties.pins = (live ?? snapshot).filter(isCallInterfaceMethodPin);
}

/** A Class's graph as a member Call reads it: its declared members and, for Custom Events placed without one, its nodes. */
type CallableClassGraph = Pick<SerializedGraph, "members" | "nodes">;

/** The live signature a Call Function or Call Custom Event node is bound to (`memberCallSignature`). */
export type MemberCallSignature = { pins: GraphClassMemberPin[]; pure?: true };

/**
 * The live signature of the Class member a Call Function (`functions.call`) or Call Custom Event
 * (`flow.event.call`) node names: the function or Custom Event of that name on its bound Class
 * (`classId`, else `options.classId`) or the nearest ancestor that declares it. The node's own Class
 * reads `ownGraph` (the document being hydrated or compiled) while it carries members, every other
 * Class `options.otherClassGraphs`. Undefined, so the node keeps the signature saved on it, for an
 * engine function (`runtime`), a component's event, a member of an engine Class, a Class not known
 * here, or a name no Class in the lineage declares (renamed or deleted; validation reports it).
 */
export function memberCallSignature(
  typeId: string,
  properties: Record<string, unknown>,
  ownGraph: Partial<CallableClassGraph> | undefined,
  options?: Pick<HydrateGraphOptions, "classId" | "otherClassGraphs" | "parentOf">,
): MemberCallSignature | undefined {
  const call = typeId === "functions.call";
  if (!call && typeId !== "flow.event.call") return undefined;
  if (call && typeof properties.runtime === "string" && properties.runtime.trim()) return undefined;
  if (!call && typeof properties.componentId === "string" && properties.componentId.trim()) return undefined;
  const name = call
    ? (typeof properties.functionName === "string" ? properties.functionName : "")
    : formatEventMemberName(typeof properties.name === "string" ? properties.name : "");
  const bound = typeof properties.classId === "string" && properties.classId.trim()
    ? properties.classId.trim()
    : options?.classId?.trim();
  if (!name || !bound) return undefined;
  const parentOf = parentLookup(options?.parentOf);
  const seen = new Set<string>();
  for (let classId: string | null | undefined = bound; classId && !seen.has(classId); classId = parentOf(classId)) {
    seen.add(classId);
    // Engine functions and events are the catalog's, never a project Class's.
    if (isLockedEngineClassId(classId)) return undefined;
    const graph = classId === options?.classId && ownGraph?.members ? ownGraph : options?.otherClassGraphs?.[classId];
    if (!graph) return undefined;
    if (call) {
      const member = graph.members?.find((entry) => entry.kind === "function" && entry.name === name);
      if (member) return { pins: member.pins ?? [], ...(member.pure === true ? { pure: true as const } : {}) };
    } else {
      const event = customEventRows({ nodes: graph.nodes ?? [], edges: [], members: graph.members })
        .find((entry) => entry.name === name);
      if (event) return { pins: event.pins };
    }
  }
  return undefined;
}

/**
 * A Call Function or Call Custom Event node follows the member it names (`memberCallSignature`): its
 * `pins` rows become the member's signature and a Call's `pure` the function's, so a function edited in
 * another Class (a Function Library, a parent) reshapes its Calls everywhere. Wires to pins that are
 * gone are then pruned like any other. A member not found here leaves the node's saved signature.
 */
export function applyMemberCallSignature(
  typeId: string,
  properties: Record<string, unknown>,
  ownGraph: Partial<CallableClassGraph> | undefined,
  options?: Pick<HydrateGraphOptions, "classId" | "otherClassGraphs" | "parentOf">,
): void {
  const live = memberCallSignature(typeId, properties, ownGraph, options);
  if (!live) return;
  properties.pins = live.pins;
  if (typeId !== "functions.call") return;
  if (live.pure) properties.pure = true;
  else delete properties.pure;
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
      typeId === "struct.make" ||
      typeId === "struct.break" ||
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
  classId?: string;
  otherClassGraphs?: Record<string, SerializedGraph>;
  functionGraphs?: SerializedGraph["functionGraphs"];
  scriptInterfaces?: Array<{
    guid: string;
    name: string;
    methods: Array<{ name: string; pins?: GraphClassMemberPin[] }>;
  }>;
  /** The project's Global Events: their nodes' pins and titles follow these. */
  globalEvents?: readonly GlobalEventCatalogEntry[];
  /** The project's default Save Game, resolved: Get and Set Save field nodes follow its fields by id. */
  saveGameDefinition?: SaveGameDefinition;
  /**
   * Expose On Spawn variables by Class, for the inputs of Spawn Actor, Spawn Actor Deferred and Create Object. Without
   * it they come from `classId`'s own members and `otherClassGraphs` (a function slice has no members, so its compile
   * passes it).
   */
  spawnVariables?: SpawnVariableLookup;
  /**
   * Refresh Node (`refreshScriptGraphNodes`): these nodes rebuild their pins, title and canvas
   * metadata from their catalog definition even when their type keeps saved pins
   * (`shouldRegeneratePins`). A node whose type has no definition keeps its saved pins.
   */
  regenerateNodeIds?: ReadonlySet<string>;
};
