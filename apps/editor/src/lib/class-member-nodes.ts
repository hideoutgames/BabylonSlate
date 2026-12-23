import {
  declaredValueUnit,
  formatEventTitle,
  type GraphClassMember,
  type GraphClassMemberPin,
  type SerializedGraph,
} from "@haptic/core";
import { formatEventMemberName } from "@haptic/editor-kit";
import { variableAccessTitle } from "@haptic/scripting";
import {
  CREATE_EVENT_NODE_TYPE_ID,
  DISPATCHER_NODE_TYPE_IDS,
  OUTPUT_DELEGATE_PIN_ID,
  OWNED_ACTOR_GET_NODE_ID,
  dispatcherNodeTitle,
  ownedActorGetTitle,
  ownedGetNodeProperties,
  type DispatcherNodeAction,
} from "@haptic/scripting-nodes";
import { freeCustomEventName, takenCustomEventNames } from "./custom-event-names";

export function nextId(factory?: () => string): string {
  return factory?.() ?? crypto.randomUUID();
}

/** Get / Set / Validated Get nodes bound to `member` by its id. */
export function isVariableAccessNode(
  node: SerializedGraph["nodes"][number],
  member: GraphClassMember,
): boolean {
  if (
    node.type !== "variables.get" &&
    node.type !== "variables.set" &&
    node.type !== "variables.getValidated"
  ) {
    return false;
  }
  return node.data.variableId === member.id;
}

export function stampVariableTypeOnData(
  data: Record<string, unknown>,
  member: Pick<
    GraphClassMember,
    "typeId" | "typeClassId" | "container" | "keyTypeId" | "keyTypeClassId" | "unit" | "signature"
  >,
): void {
  data.typeId = member.typeId ?? "float";
  if (member.typeId === "delegate") data.signature = member.signature ?? [];
  else delete data.signature;
  const unit = declaredValueUnit(member.typeId ?? "float", member.unit);
  if (unit) data.unit = unit;
  else delete data.unit;
  if (member.typeClassId) data.typeClassId = member.typeClassId;
  else delete data.typeClassId;
  if (member.container === "array" || member.container === "map") {
    data.container = member.container;
  } else {
    delete data.container;
  }
  if (member.container === "map") {
    data.keyTypeId = member.keyTypeId ?? "string";
    if (member.keyTypeClassId) data.keyTypeClassId = member.keyTypeClassId;
    else delete data.keyTypeClassId;
  } else {
    delete data.keyTypeId;
    delete data.keyTypeClassId;
  }
}

/** Rebind a Get / Set / Validated Get node to `member`: id, name, title, scope and type. */
export function patchVariableAccessNode(
  node: SerializedGraph["nodes"][number],
  member: GraphClassMember,
): SerializedGraph["nodes"][number] {
  const access =
    node.type === "variables.set"
      ? "Set"
      : node.type === "variables.getValidated"
        ? "Validated Get"
        : "Get";
  const nextData: Record<string, unknown> = {
    ...node.data,
    variableId: member.id,
    variableName: member.name,
    title: `${access} ${member.name}`,
    scope: member.functionId ? "local" : (node.data.scope ?? "member"),
  };
  stampVariableTypeOnData(nextData, member);
  if (member.functionId) nextData.functionId = member.functionId;
  delete nextData.__pins;
  return { ...node, data: nextData };
}

export function mapGraphNodes(
  graph: SerializedGraph,
  mapNode: (
    node: SerializedGraph["nodes"][number],
  ) => SerializedGraph["nodes"][number],
): SerializedGraph {
  const functionGraphs = graph.functionGraphs
    ? Object.fromEntries(
        Object.entries(graph.functionGraphs).map(([id, slice]) => [
          id,
          { ...slice, nodes: slice.nodes.map(mapNode) },
        ]),
      )
    : graph.functionGraphs;
  return {
    ...graph,
    nodes: graph.nodes.map(mapNode),
    ...(functionGraphs ? { functionGraphs } : {}),
  };
}

/** Remove matching nodes and their wires from the event graph and every function graph. */
export function dropGraphNodes(
  graph: SerializedGraph,
  drop: (node: SerializedGraph["nodes"][number]) => boolean,
): SerializedGraph {
  const slice = <T extends Pick<SerializedGraph, "nodes" | "edges">>(entry: T): T => {
    const dropIds = new Set(entry.nodes.filter(drop).map((node) => node.id));
    if (dropIds.size === 0) return entry;
    return {
      ...entry,
      nodes: entry.nodes.filter((node) => !dropIds.has(node.id)),
      edges: entry.edges.filter(
        (edge) => !dropIds.has(edge.source) && !dropIds.has(edge.target),
      ),
    };
  };
  const functionGraphs = graph.functionGraphs
    ? Object.fromEntries(
        Object.entries(graph.functionGraphs).map(([id, entry]) => [id, slice(entry)]),
      )
    : graph.functionGraphs;
  return {
    ...slice(graph),
    ...(functionGraphs ? { functionGraphs } : {}),
  };
}

type MemberNode = Pick<SerializedGraph["nodes"][number], "type" | "data">;

/** A Call Function node naming the function `memberId`, in whichever Class it sits. */
export function isFunctionCallOf(node: MemberNode, memberId: string): boolean {
  return node.type === "functions.call" && node.data.memberId === memberId;
}

/** A Call Function or Create Event node naming the function `memberId`. */
export function isFunctionReferenceTo(node: MemberNode, memberId: string): boolean {
  return isFunctionCallOf(node, memberId) ||
    (node.type === CREATE_EVENT_NODE_TYPE_ID && node.data.memberKind === "function" && node.data.memberId === memberId);
}

/** A Call Custom Event or Create Event node naming the custom event `eventId`. */
export function isCustomEventReferenceTo(node: MemberNode, eventId: string): boolean {
  return (node.type === "flow.event.call" || (node.type === CREATE_EVENT_NODE_TYPE_ID && node.data.memberKind !== "function")) &&
    node.data.memberId === eventId;
}

/** A call of the Script Interface on Self, which needs the Class to implement it. */
export function isSelfInterfaceCallOf(node: MemberNode, interfaceGuid: string): boolean {
  return node.type === "interface.call" && node.data.interfaceGuid === interfaceGuid && node.data.implicitSelf === true;
}

export function syncVariableAccessNodes(
  graph: SerializedGraph,
  member: GraphClassMember,
): SerializedGraph {
  return mapGraphNodes(graph, (node) =>
    isVariableAccessNode(node, member)
      ? patchVariableAccessNode(node, member)
      : node,
  );
}

export type VariableAccessKind = "get" | "set" | "validatedGet";

export function isObjectInstanceVariableType(
  typeId: string | undefined,
  container?: string | null,
): boolean {
  if (container === "array" || container === "map") return false;
  return typeId === "object";
}

/**
 * What a variable node's menu converts it to: a Get of a single object
 * variable to its Validated Get, and a Validated Get back to a Get.
 */
export function variableGetConversion(
  node: SerializedGraph["nodes"][number] | undefined,
): "validatedGet" | "get" | null {
  if (node?.type === "variables.getValidated") return "get";
  if (
    node?.type === "variables.get" &&
    isObjectInstanceVariableType(
      typeof node.data.typeId === "string" ? node.data.typeId : undefined,
      typeof node.data.container === "string" ? node.data.container : undefined,
    )
  ) {
    return "validatedGet";
  }
  return null;
}

/**
 * Convert to Validated Get / Convert to Get on the node `nodeId` of the Event
 * Graph, or of the function graph `functionId`. The node keeps its id,
 * variable, Target and value wires. A Get that becomes a Validated Get gets
 * unwired exec pins; a Validated Get that becomes a Get loses them, and what
 * ran into it runs on to what followed Is Valid. Null when the node cannot
 * convert.
 */
export function convertVariableGetNode(
  graph: SerializedGraph,
  nodeId: string,
  functionId?: string | null,
): SerializedGraph | null {
  const slice = functionId ? graph.functionGraphs?.[functionId] : graph;
  const node = slice?.nodes.find((entry) => entry.id === nodeId);
  const to = variableGetConversion(node);
  if (!slice || !node || !to) return null;
  const type = to === "get" ? "variables.get" : "variables.getValidated";
  const name = typeof node.data.variableName === "string" ? node.data.variableName : "";
  const data: Record<string, unknown> = {
    ...node.data,
    title: `${to === "get" ? "Get" : "Validated Get"} ${name}`.trim(),
    __nodeType: type,
  };
  // The canvas metadata of the old kind; hydration recomputes it for the new one.
  for (const key of ["__pins", "__pure", "__latent", "__category"]) delete data[key];
  let edges = slice.edges;
  if (to === "get") {
    const into = edges.filter((edge) => edge.target === nodeId && edge.targetHandle === "execIn");
    const valid = edges.filter((edge) => edge.source === nodeId && edge.sourceHandle === "isValid");
    const execOut = (edge: SerializedGraph["edges"][number]) =>
      edge.source === nodeId && (edge.sourceHandle === "isValid" || edge.sourceHandle === "notValid");
    edges = edges.filter((edge) => !into.includes(edge) && !execOut(edge));
    const next = valid.length === 1 ? valid[0]! : undefined;
    if (next) {
      const taken = new Set(edges.map((edge) => edge.id));
      for (const edge of into) {
        let id = `${edge.id}-${next.target}`;
        for (let n = 2; taken.has(id); n += 1) id = `${edge.id}-${next.target}-${n}`;
        taken.add(id);
        edges = [...edges, { ...edge, id, target: next.target, targetHandle: next.targetHandle }];
      }
    }
  }
  const converted = {
    ...slice,
    nodes: slice.nodes.map((entry) => (entry.id === nodeId ? { ...entry, type, data } : entry)),
    edges,
  };
  return functionId
    ? { ...graph, functionGraphs: { ...graph.functionGraphs, [functionId]: converted } }
    : { ...graph, nodes: converted.nodes, edges: converted.edges };
}

export type GraphSpawnOptions = {
  position?: { x: number; y: number };
  functionId?: string | null;
  classId?: string;
  implicitSelf?: boolean;
  idFactory?: () => string;
};

function sliceNodeCount(
  graph: SerializedGraph,
  functionId?: string | null,
): number {
  if (functionId) return graph.functionGraphs?.[functionId]?.nodes.length ?? 0;
  return graph.nodes.length;
}

function spawnPosition(
  graph: SerializedGraph,
  options?: GraphSpawnOptions,
): { x: number; y: number } {
  if (options?.position) return options.position;
  return { x: 80, y: 80 + sliceNodeCount(graph, options?.functionId) * 80 };
}

function appendGraphNode(
  graph: SerializedGraph,
  node: {
    id: string;
    type: string;
    position: { x: number; y: number };
    data: Record<string, unknown>;
  },
  functionId?: string | null,
): SerializedGraph {
  if (functionId) {
    const slice = graph.functionGraphs?.[functionId];
    if (!slice) return graph;
    return {
      ...graph,
      functionGraphs: {
        ...graph.functionGraphs,
        [functionId]: { ...slice, nodes: [...slice.nodes, node] },
      },
    };
  }
  return { ...graph, nodes: [...graph.nodes, node] };
}

/** An actor a SceneScript's Scene or a SceneLayerScript's layer places, as Get <Actor> names it. */
export type OwnedActorGetTarget = { actorId: string; actorName: string; actorClassId: string };

/** Spawn the Get <Actor> node of an actor the script's Scene or Scene Layer places, as Add Node's Scene Actors row does. */
export function addOwnedActorGetNode(
  graph: SerializedGraph,
  target: OwnedActorGetTarget,
  options?: GraphSpawnOptions,
): SerializedGraph {
  const properties = ownedGetNodeProperties(target);
  return appendGraphNode(
    graph,
    {
      id: nextId(options?.idFactory),
      type: OWNED_ACTOR_GET_NODE_ID,
      position: spawnPosition(graph, options),
      data: { ...properties, title: ownedActorGetTitle(properties), __nodeType: OWNED_ACTOR_GET_NODE_ID },
    },
    options?.functionId,
  );
}

/** Spawn a bound Get/Set/Validated Get node onto the event graph or a function slice. */
export function addVariableAccessNode(
  graph: SerializedGraph,
  member: GraphClassMember,
  access: VariableAccessKind,
  options?: GraphSpawnOptions,
): SerializedGraph {
  const type =
    access === "set"
      ? "variables.set"
      : access === "validatedGet"
        ? "variables.getValidated"
        : "variables.get";
  const title = variableAccessTitle(type, member.name)!;
  const data: Record<string, unknown> = {
    title,
    variableName: member.name,
    variableId: member.id,
    scope: member.functionId ? "local" : "member",
    implicitSelf: options?.implicitSelf ?? true,
    __nodeType: type,
  };
  stampVariableTypeOnData(data, member);
  if (options?.classId) data.classId = options.classId;
  if (member.functionId) data.functionId = member.functionId;
  if (member.componentId) data.componentId = member.componentId;
  if (member.propertyKey) data.propertyKey = member.propertyKey;
  return appendGraphNode(
    graph,
    {
      id: nextId(options?.idFactory),
      type,
      position: spawnPosition(graph, options),
      data,
    },
    options?.functionId,
  );
}

/** Spawn a Call Custom Event node bound to a class event. */
export function addCallEventNode(
  graph: SerializedGraph,
  member: Pick<GraphClassMember, "id" | "name" | "pins">,
  options?: GraphSpawnOptions,
): SerializedGraph {
  const type = "flow.event.call";
  const bodyName = formatEventMemberName(member.name);
  const data: Record<string, unknown> = {
    title: `Call ${bodyName}`,
    memberId: member.id,
    name: bodyName,
    implicitSelf: options?.implicitSelf ?? true,
    pins: member.pins ?? [],
    __nodeType: type,
  };
  if (options?.classId) data.classId = options.classId;
  return appendGraphNode(
    graph,
    {
      id: nextId(options?.idFactory),
      type,
      position: spawnPosition(graph, options),
      data,
    },
    options?.functionId,
  );
}

/** Spawn a Call Function node bound to a class function. */
export function addCallFunctionNode(
  graph: SerializedGraph,
  member: Pick<GraphClassMember, "id" | "name" | "pins" | "runtime" | "pure">,
  options?: GraphSpawnOptions,
): SerializedGraph {
  const type = "functions.call";
  const data: Record<string, unknown> = {
    title: member.name,
    // An engine function (`runtime`) keeps its name; a Class's function is referenced by id.
    ...(member.runtime ? {} : { memberId: member.id }),
    functionName: member.name,
    implicitSelf: options?.implicitSelf ?? true,
    pins: member.pins ?? [],
    __nodeType: type,
  };
  if (options?.classId) data.classId = options.classId;
  if (member.runtime) data.runtime = member.runtime;
  if (member.pure === true) data.pure = true;
  return appendGraphNode(
    graph,
    {
      id: nextId(options?.idFactory),
      type,
      position: spawnPosition(graph, options),
      data,
    },
    options?.functionId,
  );
}

/** What the Event Dispatcher drop chooser offers, as in Unreal. */
export type DispatcherDropAction = DispatcherNodeAction | "event" | "assign";

/** A dispatcher's inputs as the custom event bound to it declares them: its outputs. */
export function dispatcherEventPins(
  member: Pick<GraphClassMember, "pins">,
): GraphClassMemberPin[] {
  return (member.pins ?? [])
    .filter((pin) => pin.typeId !== "exec")
    .map((pin) => ({ ...pin, direction: "out" as const }));
}

/**
 * A custom event named like the dispatcher it serves (`On Damaged`, shown as
 * `Event On Damaged`), or the first free `On Damaged_1`, `On Damaged_2`, ….
 */
export function freeDispatcherEventName(
  graph: SerializedGraph,
  dispatcherName: string,
): string {
  return freeCustomEventName(
    formatEventMemberName(dispatcherName) || dispatcherName,
    takenCustomEventNames(graph),
  );
}

/**
 * Node data of a Call, Bind, Unbind or Unbind All node for `member`: a Class's dispatcher by its id, an engine-owned
 * one (an engine Class's, a Timeline's: no `id`) by its name.
 */
export function dispatcherNodeData(
  member: Pick<GraphClassMember, "name" | "pins"> & { id?: string },
  action: DispatcherNodeAction,
  options?: Pick<GraphSpawnOptions, "classId" | "implicitSelf">,
): Record<string, unknown> {
  const type = DISPATCHER_NODE_TYPE_IDS[action];
  const data: Record<string, unknown> = {
    title: dispatcherNodeTitle(action, member.name),
    ...(member.id ? { memberId: member.id } : {}),
    name: member.name,
    implicitSelf: options?.implicitSelf ?? true,
    pins: (member.pins ?? []).filter((pin) => pin.typeId !== "exec"),
    __nodeType: type,
  };
  if (options?.classId) data.classId = options.classId;
  return data;
}

/** Node data of a custom event that takes `member`'s inputs, named `name`. */
export function dispatcherEventNodeData(
  member: Pick<GraphClassMember, "pins">,
  name: string,
): Record<string, unknown> {
  return {
    title: formatEventTitle(name),
    name,
    pins: dispatcherEventPins(member),
    __nodeType: "flow.event.custom",
  };
}

/**
 * Spawn the nodes the Event Dispatcher drop chooser names: one Call, Bind,
 * Unbind or Unbind All node; a custom event with the dispatcher's inputs
 * (Event); or a Bind node with such an event already wired to it (Assign).
 * Custom events only go to the Event Graph, so Event and Assign there too.
 */
export function addDispatcherNodes(
  graph: SerializedGraph,
  member: Pick<GraphClassMember, "name" | "pins"> & { id?: string },
  action: DispatcherDropAction,
  options?: GraphSpawnOptions,
): SerializedGraph {
  const position = spawnPosition(graph, options);
  if (action === "event" || action === "assign") {
    const eventId = nextId(options?.idFactory);
    const event = {
      id: eventId,
      type: "flow.event.custom",
      position: action === "assign" ? { x: position.x - 40, y: position.y + 200 } : position,
      data: dispatcherEventNodeData(member, freeDispatcherEventName(graph, member.name)),
    };
    const withEvent = appendGraphNode(graph, event, null);
    if (action === "event") return withEvent;
    const bindId = nextId(options?.idFactory);
    const bound = appendGraphNode(
      withEvent,
      { id: bindId, type: DISPATCHER_NODE_TYPE_IDS.bind, position, data: dispatcherNodeData(member, "bind", options) },
      null,
    );
    return {
      ...bound,
      edges: [
        ...bound.edges,
        {
          id: `e:${eventId}:${OUTPUT_DELEGATE_PIN_ID}:${bindId}:event`,
          source: eventId,
          target: bindId,
          sourceHandle: OUTPUT_DELEGATE_PIN_ID,
          targetHandle: "event",
        },
      ],
    };
  }
  return appendGraphNode(
    graph,
    {
      id: nextId(options?.idFactory),
      type: DISPATCHER_NODE_TYPE_IDS[action],
      position,
      data: dispatcherNodeData(member, action, options),
    },
    options?.functionId,
  );
}

/** Node data of a Create Event node for a member's signature, member not yet chosen. */
export function createEventNodeData(
  signature: readonly GraphClassMemberPin[],
): Record<string, unknown> {
  return {
    title: "Create Event",
    pins: signature.filter((pin) => pin.typeId !== "exec").map((pin) => ({ ...pin, direction: "in" as const })),
    __nodeType: CREATE_EVENT_NODE_TYPE_ID,
  };
}
