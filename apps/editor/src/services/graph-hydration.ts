/**
 * Graph-level passes over a serialized graph: editor hydration, component event
 * binding and materialization to a `LogicGraph`, plus the one default node
 * registry. `graph-validation.ts` re-exports the public names.
 */
import type { SerializedGraph } from "@haptic/core";
import { formatEventMemberName, formatEventTitle } from "@haptic/editor-kit";
import {
  ANIM_NOTIFY_EVENT_TYPE,
  fromSerializedGraph,
  isAssignable,
  isLogicGraphPayload,
  type ClassHierarchy,
  type LogicGraph,
  type NodeDefinition,
  type NodeRegistry,
  type GraphPin,
  type PinType,
  normalizeIntSwitchCases,
  normalizeStringSwitchCases,
  isLatentFunctionKey,
  isLatentInterfaceMethod,
  CALL_INTERFACE,
  calledInterfaceMethod,
  drawsAsLatent,
  firstEnumMember,
  typedValueSlotOfPinType,
  pinTypeKey,
  resolveWildcardPinTypes,
  slotValueForRuntime,
  pinDefaultPropertyKey,
  REROUTE_NODE_TYPE,
} from "@haptic/scripting";
import { animEventNodeTitle } from "../lib/anim-graph-events";
import { normalizeMakeContainerTypes } from "../lib/make-container-types";
import { ANIM_POSE_SAVE_CACHED_TYPE, ANIM_POSE_USE_CACHED_TYPE, cachedPoseNodeTitle } from "@haptic/anim-graph";
import { engineEventTypeClassIds } from "@haptic/object-model";
import { componentGraphMembersForClass } from "../lib/component-graph-members";
import { createDefaultNodeRegistry, isGlobalEventNodeType } from "@haptic/scripting-nodes";
import { dataEntryPathsOf, isDataGraphNode } from "../lib/data-graph";
import { addPinControlFor } from "../lib/graph-pin-lists";
import { applySaveFieldNodeSchema } from "../lib/save-game-field-nodes";
import {
  classHierarchyFromParentOf,
  editorLatentFunctions,
  parentLookup,
} from "./graph-class-symbols";
import { animVariableLookup, applyAnimVariableType } from "./anim-variable-nodes";
import { applySpawnVariables, spawnVariableLookup } from "./spawn-variables";
import { applyMemberReference, memberStampLineage, stampsMemberTitle } from "./member-reference-stamp";
import {
  applyInterfaceCallPins,
  applyGlobalEventPins,
  applyStructEnumSchema,
  selectorPinProperties,
  castPinProperties,
  callFunctionTitle,
  catalogTypeId,
  hydratedNodeTitle,
  refreshInputEvent,
  refreshVariableReferenceAccess,
  retypeNumericOperatorNodes,
  followsWireTypes,
  shouldRegeneratePins,
  withSelfClassPins,
  withSoftVariablePins,
  type HydrateGraphOptions,
} from "./graph-node-refresh";

let registry: NodeRegistry | undefined;

/** The editor's one default node registry, built on first use rather than at module load. */
export function defaultNodeRegistry(): NodeRegistry {
  return (registry ??= createDefaultNodeRegistry());
}

function hasNonEmptyPins(data: Record<string, unknown>): boolean {
  return Array.isArray(data.__pins) && data.__pins.length > 0;
}

function pinIdsFromNodeData(data: Record<string, unknown>): Set<string> | undefined {
  const pins = data.__pins;
  if (!Array.isArray(pins)) return undefined;
  return new Set(
    pins.flatMap((pin) => {
      if (!pin || typeof pin !== "object") return [];
      const id = (pin as { id?: unknown }).id;
      return typeof id === "string" && id ? [id] : [];
    }),
  );
}

function pruneEdgesToMissingPins(
  edges: SerializedGraph["edges"],
  nodes: SerializedGraph["nodes"],
): SerializedGraph["edges"] {
  const pinsByNode = new Map(
    nodes.map((node) => [node.id, pinIdsFromNodeData(node.data)] as const),
  );
  return edges.filter((edge) => {
    const sourcePins = pinsByNode.get(edge.source);
    const targetPins = pinsByNode.get(edge.target);
    if (
      sourcePins &&
      edge.sourceHandle &&
      !sourcePins.has(edge.sourceHandle)
    ) {
      return false;
    }
    if (
      targetPins &&
      edge.targetHandle &&
      !targetPins.has(edge.targetHandle)
    ) {
      return false;
    }
    return true;
  });
}

const CALL_EXEC_IN = new Set(["exec", "execIn"]);
const CALL_EXEC_OUT = new Set(["then", "execOut"]);

/**
 * A Call of a function that is Pure now (it follows its function, wherever that is declared) has no exec pins: what
 * ran into it runs straight on to what followed it, as the declaring Class's own Calls are rewired when Pure is
 * turned on (`bypassExecWires`). With several exec wires leaving it there is no single next step, so they go.
 */
export function bypassPureCallExecWires(
  edges: SerializedGraph["edges"],
  isPureCall: (nodeId: string) => boolean,
): SerializedGraph["edges"] {
  const pure = new Set(edges.flatMap((edge) => [edge.source, edge.target]).filter(isPureCall));
  if (pure.size === 0) return edges;
  let next = edges;
  for (const nodeId of pure) {
    const into = next.filter((edge) => edge.target === nodeId && CALL_EXEC_IN.has(edge.targetHandle ?? ""));
    const from = next.filter((edge) => edge.source === nodeId && CALL_EXEC_OUT.has(edge.sourceHandle ?? ""));
    if (into.length === 0 && from.length === 0) continue;
    const kept = next.filter((edge) => !into.includes(edge) && !from.includes(edge));
    const after = from.length === 1 ? from[0]! : undefined;
    next = after
      ? [...kept, ...into.map((edge) => ({ ...edge, id: `${edge.id}-${after.target}`, target: after.target, targetHandle: after.targetHandle }))]
      : kept;
  }
  return next;
}

function pinTypeFromHydratedPins(
  data: Record<string, unknown>,
  pinId: string | undefined,
): PinType | undefined {
  if (!pinId) return undefined;
  const pins = data.__pins;
  if (!Array.isArray(pins)) return undefined;
  const pin = pins.find((entry) => {
    if (!entry || typeof entry !== "object") return false;
    return (entry as { id?: unknown }).id === pinId;
  }) as GraphPin | undefined;
  return pin?.type;
}

function isVariableAccessTypeId(typeId: string): boolean {
  return (
    typeId === "variables.get" ||
    typeId === "variables.set" ||
    typeId === "variables.getValidated"
  );
}

function pruneIncompatibleEdges(
  edges: SerializedGraph["edges"],
  nodes: SerializedGraph["nodes"],
  hierarchy: ClassHierarchy,
): SerializedGraph["edges"] {
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  return edges.filter((edge) => {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    if (!source || !target) return false;
    const sourceTypeId = catalogTypeId(source);
    const targetTypeId = catalogTypeId(target);
    // A knot takes the type of what it carries, exec included; validation checks the wire it stands in.
    if (sourceTypeId === REROUTE_NODE_TYPE || targetTypeId === REROUTE_NODE_TYPE) return true;
    if (
      !isVariableAccessTypeId(sourceTypeId) &&
      !isVariableAccessTypeId(targetTypeId) &&
      !isDataGraphNode(sourceTypeId) &&
      !isDataGraphNode(targetTypeId)
    ) {
      return true;
    }
    const fromType = pinTypeFromHydratedPins(source.data, edge.sourceHandle);
    const toType = pinTypeFromHydratedPins(target.data, edge.targetHandle);
    if (!fromType || !toType) return true;
    return isAssignable(fromType, toType, { hierarchy });
  });
}

export function bindUnboundComponentEvents(
  graph: SerializedGraph,
  options?: HydrateGraphOptions,
): SerializedGraph {
  const members = componentGraphMembersForClass({
    graph,
    classId: options?.classId,
    parentOf: options?.parentOf,
    parentGraphs: options?.otherClassGraphs,
  });
  const typeClassIds = engineEventTypeClassIds();
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const data = { ...(node.data as Record<string, unknown>) };
      if (typeof data.componentId === "string" && data.componentId.trim()) {
        return node;
      }
      const typeId = catalogTypeId({ type: node.type, data });
      const classes = typeClassIds[typeId];
      if (!classes) return node;
      const matches = members.filter((member) =>
        classes.includes(member.typeClassId ?? ""),
      );
      if (matches.length !== 1) return node;
      const match = matches[0];
      if (!match) return node;
      const raw = typeId.startsWith("flow.event.")
        ? typeId.slice("flow.event.".length)
        : typeId;
      return {
        ...node,
        data: {
          ...data,
          componentId: match.componentId,
          eventQualifier: match.name,
          title: formatEventTitle(raw, match.name),
        },
      };
    }),
  };
}

/**
 * Injects `data.__pins` from the node registry for canvas rendering.
 * Compile/validate already materialize pins separately; this keeps the UI in sync.
 */
export function hydrateSerializedGraphForEditor(
  input: SerializedGraph,
  nodeRegistry: NodeRegistry = defaultNodeRegistry(),
  options?: HydrateGraphOptions,
): SerializedGraph {
  const graph = bindUnboundComponentEvents(input, options);
  const functionMember = graph.members?.find(
    (member) => member.kind === "function" && member.id === options?.functionId,
  );
  const parentOf = parentLookup(options?.parentOf);
  const latentFunctions = editorLatentFunctions(nodeRegistry, {
    classId: options?.classId,
    graph: {
      members: graph.members,
      functionGraphs: options?.functionGraphs ?? graph.functionGraphs,
    },
    otherClassGraphs: options?.otherClassGraphs,
    parentOf,
  });
  const callIsLatent = (data: Record<string, unknown>, typeId: string) => {
    if (typeId === CALL_INTERFACE) return isLatentInterfaceMethod(calledInterfaceMethod(data), latentFunctions);
    if (typeId !== "functions.call") return false;
    const classId =
      typeof data.classId === "string" && data.classId.trim()
        ? data.classId.trim()
        : (options?.classId ?? "Object");
    const functionName =
      typeof data.functionName === "string" ? data.functionName : "fn";
    return isLatentFunctionKey(classId, functionName, latentFunctions, parentOf);
  };
  // Member nodes follow the members their ids name, whichever Class declares them.
  const memberLineage = memberStampLineage(graph, { classId: options?.classId, otherClassGraphs: options?.otherClassGraphs, parentOf });
  const spawnVariables = options?.spawnVariables ?? spawnVariableLookup({
    classId: options?.classId,
    members: graph.members,
    otherClassGraphs: options?.otherClassGraphs,
    parentOf,
  });
  const animVariables = options?.animVariables ?? animVariableLookup({
    animGraphs: options?.animGraphs,
    classId: options?.classId,
    components: graph.components,
    otherClassGraphs: options?.otherClassGraphs,
    parentOf,
  });
  const nodes = graph.nodes.map((node) => {
      const rawData = { ...(node.data as Record<string, unknown>) };
      const typeIdHint = catalogTypeId({ type: node.type, data: rawData });
      if (typeIdHint === "flow.function.input" || typeIdHint === "flow.function.output") {
        rawData.__interface = Boolean(functionMember?.implementsInterface);
      }
      refreshInputEvent(typeIdHint, rawData, options, graph, node.id);
      // Refresh Node rebuilds a node from its definition whatever its type; one without a definition
      // keeps the pins it was saved with, as it does on every hydrate.
      const forced = options?.regenerateNodeIds?.has(node.id) === true && nodeRegistry.get(typeIdHint) !== undefined;
      if (forced) {
        for (const key of ["__pure", "__latent", "__category"]) delete rawData[key];
      }
      if (hasNonEmptyPins(rawData) && !shouldRegeneratePins(typeIdHint) && !forced) {
        return {
          ...node,
          data: withVisualMeta(
            withCatalogPinNames(rawData, nodeRegistry.get(typeIdHint)),
            nodeRegistry.get(typeIdHint),
            typeIdHint,
            callIsLatent(rawData, typeIdHint),
          ),
        };
      }

      const typeId =
        typeof rawData.__nodeType === "string"
          ? rawData.__nodeType
          : node.type;
      const properties = { ...rawData };
      delete properties.__pins;
      delete properties.__nodeType;
      delete properties.title;
      refreshInputEvent(typeId, properties, options, graph, node.id);
      refreshVariableReferenceAccess(typeId, properties);

      const authoredTitle =
        typeof rawData.title === "string" && rawData.title.trim()
          ? rawData.title
          : undefined;

      if (typeId === "casting.cast") {
        const { pinProperties, defaultClassId, wiredClassId } = castPinProperties(properties, graph, node.id, nodeRegistry);
        const def = nodeRegistry.get(typeId);
        const pins: GraphPin[] = def ? def.pins(pinProperties) : [];
        return {
          ...node,
          type: typeId,
          data: withVisualMeta(
            {
              ...properties,
              title: wiredClassId ? "Cast to Class" : `Cast to ${defaultClassId}`,
              __pins: pins,
            },
            def,
            typeId,
            callIsLatent(properties, typeId),
          ),
        };
      }

      applyStructEnumSchema(typeId, properties, graph, node.id, nodeRegistry, options);

      if (typeId === "interface.call") {
        applyInterfaceCallPins(properties, options);
      }
      if (isGlobalEventNodeType(typeId)) applyGlobalEventPins(properties, options);
      applySaveFieldNodeSchema(typeId, properties, options?.saveGameDefinition);
      applyMemberReference(typeId, properties, memberLineage, { classId: options?.classId });
      applySpawnVariables(typeId, properties, graph, node.id, spawnVariables);
      applyAnimVariableType(typeId, properties, graph, node.id, animVariables);

      if (typeId === "flow.event.call") {
        const rawName =
          typeof properties.name === "string" ? properties.name : "";
        // The name is what the Call runs and stays as stored; only the title is made from it.
        const bodyName = formatEventMemberName(rawName);
        if (bodyName) properties.title = `Call ${bodyName}`;
      }

      if (typeId === ANIM_POSE_SAVE_CACHED_TYPE || typeId === ANIM_POSE_USE_CACHED_TYPE) {
        const name = typeof properties.name === "string" ? properties.name.trim() : "";
        properties.title = cachedPoseNodeTitle(typeId, name);
      }

      if (typeId === ANIM_NOTIFY_EVENT_TYPE) {
        const eventName = typeof properties.eventName === "string" ? properties.eventName.trim() : "";
        properties.title = eventName ? animEventNodeTitle(eventName) : "Animation Event";
      }

      if (typeId === "flow.event.callParent") {
        const eventType =
          typeof properties.eventType === "string" ? properties.eventType : "";
        const rawName =
          typeof properties.eventName === "string" ? properties.eventName : "";
        const bodyName = formatEventMemberName(rawName);
        const label =
          eventType && eventType !== "flow.event.custom"
            ? formatEventMemberName(
                eventType.startsWith("flow.event.")
                  ? eventType.slice("flow.event.".length)
                  : eventType,
              )
            : bodyName || "Event";
        properties.title = `Call ${label} Parent`;
      }

      if (typeId === "flow.switchInt") {
        properties.cases = normalizeIntSwitchCases(properties.cases).cases;
      }
      if (typeId === "flow.switchString") {
        properties.cases = normalizeStringSwitchCases(properties.cases).cases;
      }

      const def = nodeRegistry.get(typeId);
      const pins: GraphPin[] = withSoftVariablePins(
        typeId,
        properties,
        def ? withSelfClassPins(typeId, def.pins(selectorPinProperties(typeId, properties, graph, node.id, nodeRegistry)), options) : [],
        graph.members,
        { classId: options?.classId, otherClassGraphs: options?.otherClassGraphs, parentOf },
      );

      return {
        ...node,
        type: typeId,
        data: withVisualMeta(
          {
            ...properties,
            ...(def
              ? {
                  title: stampsMemberTitle(typeId, properties) && typeof properties.title === "string"
                    ? properties.title
                    : hydratedNodeTitle(typeId, properties, authoredTitle, def.title),
                }
              : authoredTitle
                ? { title: authoredTitle }
                : {}),
            __pins: pins,
          },
          def,
          typeId,
          callIsLatent(properties, typeId),
        ),
      };
    });
  const retypedNodes = retypeNumericOperatorNodes(nodes, graph.edges, nodeRegistry) as typeof nodes;
  // Make Array and Make Map store the type of the values they hold, and forget it once they hold none.
  const typedNodes = normalizeMakeContainerTypes({ nodes: retypedNodes, edges: graph.edges }).nodes;
  const pureCalls = new Set(typedNodes.filter((node) => catalogTypeId(node) === "functions.call" && node.data.pure === true).map((node) => node.id));
  const edges = bypassPureCallExecWires(graph.edges, (id) => pureCalls.has(id));
  return {
    ...graph,
    nodes: typedNodes,
    edges: pruneIncompatibleEdges(
      pruneEdgesToMissingPins(edges, typedNodes),
      typedNodes,
      classHierarchyFromParentOf(parentOf),
    ),
  };
}

/**
 * A node that keeps the pins it was saved with shows them as the catalog names them now, by pin id (Target, where it
 * was saved as Actor). Its title is the one stored. Nothing is rewritten.
 */
function withCatalogPinNames(data: Record<string, unknown>, def: NodeDefinition | undefined): Record<string, unknown> {
  if (!def) return data;
  const properties = { ...data };
  delete properties.__pins;
  let catalogPins: GraphPin[];
  try {
    catalogPins = def.pins(properties);
  } catch {
    return data;
  }
  const names = new Map(catalogPins.map((pin) => [`${pin.direction}:${pin.id}`, pin.name] as const));
  const stored = data.__pins as GraphPin[];
  let changed = false;
  const pins = stored.map((pin) => {
    const name = names.get(`${pin.direction}:${pin.id}`);
    if (name === undefined || name === pin.name) return pin;
    changed = true;
    return { ...pin, name };
  });
  return changed ? { ...data, __pins: pins } : data;
}

function withVisualMeta(
  data: Record<string, unknown>,
  def:
    | {
        category: string;
        pure?: boolean;
        latent?: boolean;
        showAsFunction?: boolean;
        editorOnly?: boolean;
        declaredPinOrder?: boolean;
      }
    | undefined,
  typeId: string,
  callLatent = false,
): Record<string, unknown> {
  const call = typeId === "functions.call";
  // A Call of a Pure function is pure and never waits.
  const pureCall = call && data.pure === true;
  const latent =
    def?.latent === true || (callLatent && !pureCall);
  // Whether either kind of call waits depends on what it calls, so a saved answer is never kept.
  const waitsAsCalled = call || typeId === CALL_INTERFACE;
  const next: Record<string, unknown> = {
    ...data,
    __nodeType:
      typeof data.__nodeType === "string" ? data.__nodeType : typeId,
    __category:
      typeof data.__category === "string" ? data.__category : def?.category,
    __pure: call ? pureCall : (data.__pure ?? def?.pure ?? false),
    __latent: waitsAsCalled ? latent : (data.__latent ?? drawsAsLatent(def)),
  };
  if (def?.editorOnly === true) {
    next.__editorOnly = true;
  }
  if (def?.declaredPinOrder === true) {
    next.__declaredPinOrder = true;
  }
  if (typeId === REROUTE_NODE_TYPE) {
    next.__reroute = true;
  }
  // Below its maximum, a growable pin list shows the node's Add Pin control.
  const addPin = addPinControlFor(typeId, data);
  if (addPin) next.__addPin = addPin;
  else delete next.__addPin;
  return next;
}

/**
 * An enum value is never empty. An enum input that nothing set (no stored
 * value, saved pin default or catalog default) compiles as its enum's first
 * member, which is what its Inspector row and the node show.
 */
function fillEmptyEnumInputs(
  pins: readonly GraphPin[],
  properties: Record<string, unknown>,
  catalogPins: () => readonly GraphPin[] | undefined,
  enums: HydrateGraphOptions["enums"],
): void {
  let catalog: readonly GraphPin[] | undefined;
  const isEmpty = (value: unknown) => value === undefined || value === "";
  for (const pin of pins) {
    if (pin.direction !== "in" || pin.kind !== "data" || pin.type.kind !== "enumRef") continue;
    if (pin.reference === "required") continue;
    const key = pinDefaultPropertyKey(pin.id);
    if (!isEmpty(properties[key]) || !isEmpty(pin.defaultValue)) continue;
    catalog ??= catalogPins() ?? [];
    if (!isEmpty(catalog.find((entry) => entry.id === pin.id)?.defaultValue)) continue;
    const first = firstEnumMember(pin.type.guid, enums);
    if (first) properties[key] = first;
  }
}

/**
 * The compiled form reads Enum values as member names and Structure records keyed by field name: each input's stored
 * default (`default:<pin>`, member ids and field-id records at any depth in Arrays, Maps and Structures) is translated
 * (`slotValueForRuntime`). The canvas keeps ids; only this materialized graph, which validation and codegen read, carries
 * names.
 */
function pinDefaultsForRuntime(node: LogicGraph["nodes"][number], options: HydrateGraphOptions | undefined): LogicGraph["nodes"][number] {
  if ((!options?.enums && !options?.structs) || options?.storedEnumValues) return node;
  const schemas = { enums: options?.enums ?? {}, structs: options?.structs ?? {}, dataEntryPaths: dataEntryPathsOf(options?.dataAssets) };
  const properties = { ...node.properties };
  let pins = node.pins;
  node.pins.forEach((pin, index) => {
    if (pin.direction !== "in" || pin.kind !== "data") return;
    const slot = typedValueSlotOfPinType(pin.type);
    if (!slot) return;
    const key = pinDefaultPropertyKey(pin.id);
    if (properties[key] !== undefined) properties[key] = slotValueForRuntime(slot, properties[key], schemas);
    // A function input's or Expose on Spawn row's declared default, copied onto the pin.
    if (pin.defaultValue !== undefined) {
      const defaultValue = slotValueForRuntime(slot, pin.defaultValue, schemas);
      if (defaultValue !== pin.defaultValue) {
        if (pins === node.pins) pins = [...node.pins];
        pins[index] = { ...pin, defaultValue };
      }
    }
  });
  return { ...node, properties, pins };
}

export function materializeLogicGraph(
  content: SerializedGraph | LogicGraph,
  graphId: string,
  kind: LogicGraph["kind"] = "event",
  options?: HydrateGraphOptions,
): LogicGraph {
  if (isLogicGraphPayload(content)) return content;
  const logic = fromSerializedGraph(content, graphId, kind);
  const registry = defaultNodeRegistry();
  const spawnVariables = options?.spawnVariables ?? spawnVariableLookup({
    classId: options?.classId,
    members: content.members,
    otherClassGraphs: options?.otherClassGraphs,
    parentOf: parentLookup(options?.parentOf),
  });
  const animVariables = options?.animVariables ?? animVariableLookup({
    animGraphs: options?.animGraphs,
    classId: options?.classId,
    components: content.components,
    otherClassGraphs: options?.otherClassGraphs,
    parentOf: parentLookup(options?.parentOf),
  });
  const memberLineage = memberStampLineage(content, options ?? {});
  for (let i = 0; i < logic.nodes.length; i++) {
    const data = content.nodes[i]?.data as
      | { __pins?: LogicGraph["nodes"][0]["pins"]; __nodeType?: string }
      | undefined;
    const typeId = data?.__nodeType ?? logic.nodes[i]!.typeId;
    const properties = { ...logic.nodes[i]!.properties };
    applyStructEnumSchema(
      typeId,
      properties,
      content,
      logic.nodes[i]!.id,
      registry,
      options,
    );
    if (typeId === "interface.call") {
      applyInterfaceCallPins(properties, options);
    }
    if (isGlobalEventNodeType(typeId)) applyGlobalEventPins(properties, options);
    applySaveFieldNodeSchema(typeId, properties, options?.saveGameDefinition);
    applyMemberReference(typeId, properties, memberLineage, { classId: options?.classId, stampParentClass: true });
    applySpawnVariables(typeId, properties, content, logic.nodes[i]!.id, spawnVariables);
    applyAnimVariableType(typeId, properties, content, logic.nodes[i]!.id, animVariables);
    // Diagnostics and null-access messages name a Call by the function it calls, as the canvas does.
    if (typeId === "functions.call") {
      const title = callFunctionTitle(properties);
      if (title) properties.title = title;
    }
    if (typeId === "flow.switchInt") {
      properties.cases = normalizeIntSwitchCases(properties.cases).cases;
    }
    if (typeId === "flow.switchString") {
      properties.cases = normalizeStringSwitchCases(properties.cases).cases;
    }
    refreshInputEvent(typeId, properties, options, content, logic.nodes[i]!.id);
    refreshVariableReferenceAccess(typeId, properties);
    // Pins follow a wired Class here exactly as they do on the canvas.
    const pinProperties = typeId === "casting.cast"
      ? castPinProperties(properties, content, logic.nodes[i]!.id, registry).pinProperties
      : selectorPinProperties(typeId, properties, content, logic.nodes[i]!.id, registry);
    const regenerate = shouldRegeneratePins(typeId);
    const def = registry.get(typeId);
    if (data?.__pins && !regenerate) {
      // Diagnostics and Play messages name the pins as the canvas does.
      const named = withCatalogPinNames({ ...properties, __pins: data.__pins }, def);
      logic.nodes[i] = {
        ...logic.nodes[i]!,
        pins: named.__pins as LogicGraph["nodes"][0]["pins"],
        typeId,
        properties,
      };
    } else if (def) {
      logic.nodes[i] = {
        ...logic.nodes[i]!,
        typeId,
        properties,
        pins: withSelfClassPins(typeId, def.pins(pinProperties), options),
      };
    } else if (data?.__pins) {
      logic.nodes[i] = {
        ...logic.nodes[i]!,
        pins: data.__pins,
        typeId,
        properties,
      };
    }
    if (logic.nodes[i]!.properties === properties) {
      fillEmptyEnumInputs(logic.nodes[i]!.pins, properties, () => def?.pins(pinProperties), options?.enums);
    }
    logic.nodes[i] = pinDefaultsForRuntime(logic.nodes[i]!, options);
  }
  // Rebuild edges from handles when present on SerializedGraph.
  const pureCalls = new Set(logic.nodes.filter((node) => node.typeId === "functions.call" && node.properties.pure === true).map((node) => node.id));
  const rawEdges = bypassPureCallExecWires(content.edges, (id) => pureCalls.has(id)) as Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string;
    targetHandle?: string;
  }>;
  const edges = rawEdges.map((e, i) => ({
    id: e.id || `e${i}`,
    sourceNodeId: e.source,
    sourcePinId: e.sourceHandle ?? "",
    targetNodeId: e.target,
    targetPinId: e.targetHandle ?? "",
  }));
  // A wire naming a pin its node lacks compiles to nothing; validation reports it from `droppedEdges`.
  const lacksPin = (nodeId: string, pinId: string) => {
    const node = logic.nodes.find((entry) => entry.id === nodeId);
    return node !== undefined && !node.pins.some((pin) => pin.id === pinId);
  };
  const dropped = edges.filter((edge) => lacksPin(edge.sourceNodeId, edge.sourcePinId) || lacksPin(edge.targetNodeId, edge.targetPinId));
  logic.edges = dropped.length === 0 ? edges : edges.filter((edge) => !dropped.includes(edge));
  if (dropped.length > 0) logic.droppedEdges = dropped;
  retypeLogicNumericOperators(logic, content.edges, registry);
  normalizeLogicMakeContainerTypes(logic, content.edges);
  wildcardDefaultsForRuntime(logic, options);
  return logic;
}

/**
 * A Wildcard input that its wires make an Enum (or a Structure, an Array or a Map of one), such as Assert Equal's
 * Expected or Array Contains' Item, holds member ids like any Enum input: the compiled form reads names.
 */
function wildcardDefaultsForRuntime(logic: LogicGraph, options: HydrateGraphOptions | undefined): void {
  if ((!options?.enums && !options?.structs) || options?.storedEnumValues) return;
  const enums = options?.enums ?? {};
  const holders = logic.nodes.filter((node) => node.pins.some((pin) => pin.direction === "in" && pin.kind === "data" &&
    pin.type.kind === "resolvingWildcard" && node.properties[pinDefaultPropertyKey(pin.id)] !== undefined));
  if (holders.length === 0) return;
  const { resolved } = resolveWildcardPinTypes({ nodes: logic.nodes, edges: logic.edges });
  const schemas = { enums, structs: options?.structs ?? {}, dataEntryPaths: dataEntryPathsOf(options?.dataAssets) };
  for (const node of holders) {
    const index = logic.nodes.indexOf(node);
    let properties = node.properties;
    for (const pin of node.pins) {
      if (pin.direction !== "in" || pin.type.kind !== "resolvingWildcard") continue;
      const key = pinDefaultPropertyKey(pin.id);
      const slot = typedValueSlotOfPinType(resolved.get(pinTypeKey(node.id, pin.id)));
      if (!slot || properties[key] === undefined) continue;
      const value = slotValueForRuntime(slot, properties[key], schemas);
      if (value === properties[key]) continue;
      if (properties === node.properties) properties = { ...node.properties };
      properties[key] = value;
    }
    if (properties !== node.properties) logic.nodes[index] = { ...node, properties };
  }
}

/** Make Array and Make Map pins follow the type they hold here exactly as they do on the canvas (`normalizeMakeContainerTypes`). */
function normalizeLogicMakeContainerTypes(logic: LogicGraph, edges: SerializedGraph["edges"]): void {
  const view = logic.nodes.map((node) => ({ id: node.id, type: node.typeId, position: node.position, data: { ...node.properties, __pins: node.pins } }));
  const typed = normalizeMakeContainerTypes({ nodes: view, edges }).nodes;
  if (typed === view) return;
  typed.forEach((entry, index) => {
    if (entry === view[index]) return;
    const { __pins, ...properties } = entry.data;
    logic.nodes[index] = { ...logic.nodes[index]!, properties, pins: __pins as GraphPin[] };
  });
}

/** Operand types follow their wires here exactly as they do on the canvas (`retypeNumericOperatorNodes`). */
function retypeLogicNumericOperators(
  logic: LogicGraph,
  edges: SerializedGraph["edges"],
  registry: NodeRegistry,
): void {
  if (!logic.nodes.some((node) => followsWireTypes(node.typeId))) return;
  const view = logic.nodes.map((node) => ({ id: node.id, type: node.typeId, data: { ...node.properties, __pins: node.pins } }));
  const typed = retypeNumericOperatorNodes(view, edges, registry);
  if (typed === view) return;
  typed.forEach((entry, index) => {
    if (entry === view[index]) return;
    const { __pins, ...properties } = entry.data;
    logic.nodes[index] = { ...logic.nodes[index]!, properties, pins: __pins as GraphPin[] };
  });
}
