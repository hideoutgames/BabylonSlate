import {
  normalizeClassMemberCategory,
  type GraphClassMember,
  type GraphClassMemberKind,
  type GraphClassMemberPin,
  type SerializedGraph,
} from "@haptic/core";
import { formatEventMemberName, formatEventTitle, walkAncestry } from "@haptic/editor-kit";
import {
  dispatcherEventPins,
  dispatcherNodeData,
  dropGraphNodes,
  isCustomEventReferenceTo,
  isFunctionCallOf,
  isFunctionReferenceTo,
  isSelfInterfaceCallOf,
  isVariableAccessNode,
  mapGraphNodes,
  nextId,
  syncVariableAccessNodes,
} from "./class-member-nodes";
import {
  CALL_PIN_IDS,
  DISPATCHER_NODE_TYPE_IDS,
  OUTPUT_DELEGATE_PIN_ID,
  memberRowPinId,
  flowNodes,
  functionCallNodes,
  type DispatcherNodeAction,
} from "@haptic/scripting-nodes";
import { delegateSignatureSource } from "@haptic/scripting";
import { signatureOfPins } from "./delegate-signatures";
import { wiredTargets } from "./reroute-wires";
import { freeCustomEventName, takenCustomEventNames } from "./custom-event-names";
import { EVENT_COLUMN_X, nextEventRowY } from "./class-event-nodes";
import { storedEventName } from "../services/graph-class-symbols";

export {
  COLLISION_EVENT_TYPE_IDS,
  GET_GAME_INSTANCE_NODE_ID,
  classLineageIncludesAny,
  LINEAGE_NATIVE_EVENT_TYPES,
  NATIVE_CLASS_EVENT_TYPES,
  isEditorUtilityChain,
  isLineageNativeEventAllowed,
  isScriptCatalogNodeAllowed,
  lineageNativeEventBases,
  nativeEventStubs,
  nativeEventTitle,
  nativeStubId,
  seededNativeEventTypes,
  type ClassEventOptions,
} from "./class-event-catalog";
export {
  blueprintSectionsForClass,
  classAllowsMemberKind,
  functionLibraryShowsEventGraphEmpty,
  nextNewMemberName,
  SCENE_ACTORS_FOLDER_KEY,
  SCENE_ACTORS_FOLDER_LABEL,
  sceneActorRows,
  type SceneActorRow,
  variableFieldsForPickerType,
} from "./class-member-sections";
export {
  createEventNodeData,
  dispatcherEventNodeData,
  dispatcherEventPins,
  dispatcherNodeData,
  freeDispatcherEventName,
  type DispatcherDropAction,
  addOwnedActorGetNode,
  type OwnedActorGetTarget,
  addVariableAccessNode,
  convertVariableGetNode,
  isObjectInstanceVariableType,
  patchVariableAccessNode,
  variableGetConversion,
  syncVariableAccessNodes,
  type VariableAccessKind,
} from "./class-member-nodes";
export {
  addSuperNode,
  ensureCallParentForEvent,
  ensureEventNodeOnGraph,
  EVENT_COLUMN_X,
  inheritedCustomEventSeeds,
  nextEventRowY,
  superNodeAvailability,
} from "./class-event-nodes";
export {
  canDropClassMember,
  completeClassMemberDrop,
  droppedRowsNotice,
  declaredMember,
  dropVariableBinding,
  joinNames,
  resolveClassMemberDrop,
  valueGetDropFor,
  type ClassMemberDropRow,
  type GraphDropPoint,
  type ValueGetDrop,
} from "./class-member-drop";

export const DEFAULT_FUNCTION_PINS: GraphClassMemberPin[] = [
  { name: "exec", typeId: "exec", direction: "in" },
  { name: "then", typeId: "exec", direction: "out" },
];

function memberDefaults(
  kind: GraphClassMemberKind,
  extras?: Partial<GraphClassMember>,
): Partial<GraphClassMember> {
  if (kind === "variable") {
    return {
      typeId: extras?.typeId ?? "float",
      ...(extras?.typeClassId ? { typeClassId: extras.typeClassId } : {}),
      ...(extras?.container === "array" || extras?.container === "map"
        ? { container: extras.container }
        : {}),
      ...(extras?.keyTypeId ? { keyTypeId: extras.keyTypeId } : {}),
      ...(extras?.keyTypeClassId ? { keyTypeClassId: extras.keyTypeClassId } : {}),
      ...(extras?.defaultValue !== undefined
        ? { defaultValue: extras.defaultValue }
        : {}),
      ...(extras?.functionId ? { functionId: extras.functionId } : {}),
    };
  }
  if (kind === "function") {
    const next: Partial<GraphClassMember> = {
      pins: extras?.pins ?? DEFAULT_FUNCTION_PINS,
    };
    if (extras?.overridable === true) next.overridable = true;
    if (extras?.pure === true) next.pure = true;
    if (extras?.implementsInterface) {
      next.implementsInterface = extras.implementsInterface;
    }
    if (extras?.overrides) next.overrides = extras.overrides;
    return next;
  }
  if (kind === "interface") {
    return { assetGuid: extras?.assetGuid ?? "" };
  }
  if (kind === "event" || kind === "dispatcher") {
    return { pins: extras?.pins ?? [] };
  }
  return {};
}

export function seedFunctionGraph(
  member: GraphClassMember,
): NonNullable<SerializedGraph["functionGraphs"]>[string] {
  const pins = member.pins ?? DEFAULT_FUNCTION_PINS;
  return {
    nodes: [
      {
        id: `${member.id}-input`,
        type: "flow.function.input",
        position: { x: 80, y: 120 },
        data: {
          title: "Input",
          __protected: true,
          __nodeType: "flow.function.input",
          pins,
        },
      },
      {
        id: `${member.id}-output`,
        type: "flow.function.output",
        position: { x: 420, y: 120 },
        data: {
          title: "Output",
          __protected: true,
          __nodeType: "flow.function.output",
          pins,
        },
      },
    ],
    edges: [
      {
        id: `e:${member.id}-input:exec:${member.id}-output:then`,
        source: `${member.id}-input`,
        target: `${member.id}-output`,
        sourceHandle: "exec",
        targetHandle: "then",
      },
    ],
  };
}

function syncEventPins(
  graph: SerializedGraph,
  member: GraphClassMember,
  pins: GraphClassMemberPin[],
): SerializedGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      // The event itself, and this Class's Call Custom Event nodes of it (by id); their names follow at hydrate.
      const isEvent = node.type === "flow.event.custom" && node.id === member.id;
      const isCall = node.type === "flow.event.call" && node.data.memberId === member.id;
      if (!isEvent && !isCall) return node;
      const nextData: Record<string, unknown> = { ...node.data, pins };
      delete nextData.__pins;
      return { ...node, data: nextData };
    }),
  };
}

type GraphSlice = Pick<SerializedGraph, "nodes" | "edges">;

const FUNCTION_PIN_DEFINITIONS = new Map([...flowNodes, ...functionCallNodes].map((def) => [def.id, def]));

/** `slice` with the function's rows on each node `isOwn` picks, without the wires to the pins the change took away. */
function withFunctionRows<T extends GraphSlice>(
  slice: T,
  pins: GraphClassMemberPin[],
  isOwn: (node: SerializedGraph["nodes"][number]) => boolean,
): T {
  const removed = new Set<string>();
  const nodes = slice.nodes.map((node) => {
    if (!isOwn(node)) return node;
    const nextData: Record<string, unknown> = { ...node.data, pins };
    delete nextData.__pins;
    const pinsOf = (data: Record<string, unknown>) => FUNCTION_PIN_DEFINITIONS.get(node.type)?.pins(data) ?? [];
    const kept = new Set(pinsOf(nextData).map((pin) => pin.id));
    for (const pin of pinsOf(node.data)) if (!kept.has(pin.id)) removed.add(`${node.id}\0${pin.id}`);
    return { ...node, data: nextData };
  });
  if (removed.size === 0) return { ...slice, nodes };
  const edges = slice.edges.filter((edge) =>
    !removed.has(`${edge.source}\0${edge.sourceHandle}`) && !removed.has(`${edge.target}\0${edge.targetHandle}`));
  return { ...slice, nodes, edges };
}

function syncFunctionGraphPins(
  graph: SerializedGraph,
  memberId: string,
  pins: GraphClassMemberPin[],
): SerializedGraph {
  const isCall = (node: SerializedGraph["nodes"][number]) => isFunctionCallOf(node, memberId);
  // Calls live in the Event Graph and in other functions (or recursively).
  const functionGraphs = graph.functionGraphs
    ? Object.fromEntries(
        Object.entries(graph.functionGraphs).map(([id, entry]) => [
          id,
          withFunctionRows(entry, pins, isCall),
        ]),
      )
    : undefined;
  const withCalls: SerializedGraph = {
    ...withFunctionRows(graph, pins, isCall),
    ...(functionGraphs ? { functionGraphs } : {}),
  };
  const slice = withCalls.functionGraphs?.[memberId];
  if (!slice) return withCalls;
  return {
    ...withCalls,
    functionGraphs: {
      ...withCalls.functionGraphs,
      [memberId]: withFunctionRows(slice, pins, (node) =>
        node.type === "flow.function.input" || node.type === "flow.function.output"),
    },
  };
}

/**
 * Rewires a Call that lost its exec pins: what ran into it runs straight on
 * to what followed it. With several exec wires leaving it there is no single
 * next step, so its exec wires are only removed.
 */
function bypassExecWires(
  edges: SerializedGraph["edges"],
  node: SerializedGraph["nodes"][number],
): SerializedGraph["edges"] {
  const pins = FUNCTION_PIN_DEFINITIONS.get("functions.call")?.pins(node.data) ?? [];
  const execPin = (id: string | undefined, direction: "in" | "out") =>
    pins.some((pin) => pin.id === id && pin.kind === "exec" && pin.direction === direction);
  const into = edges.filter((edge) => edge.target === node.id && execPin(edge.targetHandle, "in"));
  const from = edges.filter((edge) => edge.source === node.id && execPin(edge.sourceHandle, "out"));
  const kept = edges.filter((edge) => !into.includes(edge) && !from.includes(edge));
  const next = from.length === 1 ? from[0]! : undefined;
  if (!next) return kept;
  const taken = new Set(kept.map((edge) => edge.id));
  for (const edge of into) {
    let id = `${edge.id}-${next.target}`;
    for (let n = 2; taken.has(id); n += 1) id = `${edge.id}-${next.target}-${n}`;
    taken.add(id);
    kept.push({ ...edge, id, target: next.target, targetHandle: next.targetHandle });
  }
  return kept;
}

/**
 * A Pure toggle reaches this Class's own Calls of the function, in the Event
 * Graph and every function graph. A Call that turns Pure loses its exec pins
 * (`bypassExecWires`); one that stops being Pure gets unwired exec pins.
 */
function syncFunctionCallPurity(
  graph: SerializedGraph,
  member: GraphClassMember,
): SerializedGraph {
  const pure = member.pure === true;
  const syncSlice = <T extends GraphSlice>(slice: T): T => {
    let edges = slice.edges;
    const nodes = slice.nodes.map((node) => {
      if (!isFunctionCallOf(node, member.id)) return node;
      if (pure) edges = bypassExecWires(edges, node);
      const data: Record<string, unknown> = { ...node.data };
      if (pure) data.pure = true;
      else delete data.pure;
      delete data.__pins;
      delete data.__pure;
      return { ...node, data };
    });
    return { ...slice, nodes, edges };
  };
  const functionGraphs = graph.functionGraphs
    ? Object.fromEntries(Object.entries(graph.functionGraphs).map(([id, slice]) => [id, syncSlice(slice)]))
    : undefined;
  return { ...syncSlice(graph), ...(functionGraphs ? { functionGraphs } : {}) };
}

/** The open Class and its ancestry, so member edits can tell its own Call Function nodes from others. */
export type ClassMemberEditContext = {
  /** This document's class id; Call Function nodes stamped with it, or with none, are its own. */
  classId?: string;
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  /** Class graphs keyed by class id, used to find a parent that declares a function. */
  parentGraphs?: Record<string, SerializedGraph>;
};

/** Append a named class member. Events insert a custom event node; functions seed a graph. */
export function addClassMember(
  graph: SerializedGraph,
  kind: GraphClassMemberKind,
  name: string,
  idFactory?: () => string,
  extras?: Partial<GraphClassMember>,
  options?: { reservedNames?: readonly string[] },
): SerializedGraph {
  const trimmed = name.trim();
  if (!trimmed) return graph;
  // Two custom events never share a name: a taken one gets the next `_1`, `_2`, ….
  const displayName =
    kind === "event"
      ? formatEventMemberName(trimmed) && freeCustomEventName(trimmed, takenCustomEventNames(graph))
      : trimmed;
  if (!displayName) return graph;
  if (
    kind === "variable" &&
    options?.reservedNames?.some((reserved) => reserved === displayName)
  ) {
    return graph;
  }
  const member: GraphClassMember = {
    id: nextId(idFactory),
    kind,
    name: displayName,
    ...memberDefaults(kind, extras),
  };
  const members = [...(graph.members ?? []), member];
  if (kind === "event") {
    return {
      ...graph,
      members,
      nodes: [
        ...graph.nodes,
        {
          id: member.id,
          type: "flow.event.custom",
          position: { x: EVENT_COLUMN_X, y: nextEventRowY(graph) },
          data: {
            title: formatEventTitle(displayName),
            name: displayName,
            pins: member.pins ?? [],
            __nodeType: "flow.event.custom",
          },
        },
      ],
    };
  }
  if (kind === "function") {
    return {
      ...graph,
      members,
      functionGraphs: {
        ...graph.functionGraphs,
        [member.id]: seedFunctionGraph(member),
      },
    };
  }
  return { ...graph, members };
}

/** Only locally declared events own their names; overrides keep their binding. */
export function canRenameCustomEvent(
  graph: SerializedGraph,
  nodeId: string,
): boolean {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  return Boolean(
    node?.type === "flow.event.custom" &&
      !node.data.componentId &&
      !node.data.eventQualifier &&
      !String(node.data.title ?? "").endsWith("(Inherited)") &&
      // Through any Reroute knots, as the compiler reads the wire.
      !graph.edges.some((edge) =>
        edge.source === nodeId && wiredTargets(graph, nodeId, edge.sourceHandle ?? "").some((end) =>
          graph.nodes.some((entry) => entry.id === end.nodeId && entry.type === "flow.event.callParent"),
        ),
      ),
  );
}

export function customEventRenameError(
  graph: SerializedGraph,
  nodeId: string,
  name: string,
): string | null {
  if (!canRenameCustomEvent(graph, nodeId)) {
    return "This Event Name Is Defined by Its Parent or Component.";
  }
  const formatted = formatEventMemberName(name);
  if (!formatted) return "Enter an Event Name.";
  if (graph.nodes.some((node) =>
    node.id !== nodeId &&
    node.type === "flow.event.custom" &&
    formatEventMemberName(String(node.data.name ?? node.data.title ?? ""))
      .toLowerCase() === formatted.toLowerCase(),
  )) {
    return "An Event With This Name Already Exists.";
  }
  return null;
}

/**
 * Rename a custom event: its node and member. Call Custom Event, Call Parent Event and override nodes name it by id,
 * so they follow at hydrate, in this Class and every other.
 */
export function renameCustomEvent(
  graph: SerializedGraph,
  nodeId: string,
  name: string,
): SerializedGraph {
  if (customEventRenameError(graph, nodeId, name)) return graph;
  const event = graph.nodes.find((node) => node.id === nodeId)!;
  const previousName = formatEventMemberName(
    String(event.data.name ?? event.data.title ?? ""),
  );
  const nextName = formatEventMemberName(name);
  if (previousName === nextName) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node === event ? { ...node, data: { ...node.data, name: nextName, title: formatEventTitle(nextName) } } : node),
    ...(graph.members ? {
      members: graph.members.map((member) =>
        member.kind === "event" && member.id === nodeId ? { ...member, name: nextName } : member),
    } : {}),
  };
}

const DISPATCHER_ACTION_BY_TYPE: Record<string, DispatcherNodeAction> = Object.fromEntries(
  Object.entries(DISPATCHER_NODE_TYPE_IDS).map(([action, type]) => [type, action as DispatcherNodeAction]),
);

/**
 * A Call, Bind, Unbind or Unbind All node of the dispatcher `member`: by its id, or for an engine-owned dispatcher
 * without one (a Timeline Clip's Custom Event Track) by name on this Class.
 */
function isDispatcherNodeOf(
  node: SerializedGraph["nodes"][number],
  member: Pick<GraphClassMember, "id">,
  name: string,
  classId: string | undefined,
): boolean {
  if (!(node.type in DISPATCHER_ACTION_BY_TYPE)) return false;
  if (typeof node.data.memberId === "string") return node.data.memberId === member.id;
  return node.data.name === name &&
    (node.data.implicitSelf === true || !node.data.classId || node.data.classId === classId);
}

/**
 * Carry a dispatcher's new name or inputs to everything this Class built from
 * it: its own Call / Bind / Unbind nodes, the custom events wired to a Bind or
 * Unbind (they take its signature, as in Unreal) and the Delegate types whose
 * signature was copied from it. Also used for a Timeline Clip's Custom Event
 * Tracks, whose dispatchers live on the clip's class.
 */
export function syncDispatcher(
  graph: SerializedGraph,
  previousName: string,
  member: GraphClassMember,
  classId: string | undefined,
): SerializedGraph {
  const dispatcherNodeIds = new Set<string>();
  let next = mapGraphNodes(graph, (node) => {
    if (!isDispatcherNodeOf(node, member, previousName, classId)) return node;
    dispatcherNodeIds.add(node.id);
    const action = DISPATCHER_ACTION_BY_TYPE[node.type]!;
    const nextData: Record<string, unknown> = {
      ...node.data,
      ...dispatcherNodeData(member, action, {
        classId: typeof node.data.classId === "string" ? node.data.classId : undefined,
        implicitSelf: node.data.implicitSelf === true,
      }),
    };
    delete nextData.__pins;
    return { ...node, data: nextData };
  });
  // Custom events live in the Event Graph, so the wires that bind them do too.
  const boundEventIds = new Set(
    next.edges
      .filter((edge) =>
        edge.sourceHandle === OUTPUT_DELEGATE_PIN_ID &&
        edge.targetHandle === "event" &&
        dispatcherNodeIds.has(edge.target))
      .map((edge) => edge.source),
  );
  const eventPins = dispatcherEventPins(member);
  for (const node of next.nodes) {
    if (!boundEventIds.has(node.id) || node.type !== "flow.event.custom") continue;
    const name = formatEventMemberName(String(node.data.name ?? ""));
    const eventMember = (next.members ?? []).find((entry) => entry.kind === "event" && entry.id === node.id);
    next = syncEventPins(next, eventMember ?? { id: node.id, kind: "event", name }, eventPins);
    if (eventMember) {
      next = {
        ...next,
        members: (next.members ?? []).map((entry) => entry === eventMember ? { ...entry, pins: eventPins } : entry),
      };
    }
  }
  return syncDelegateCopies(
    next,
    delegateSignatureSource(classId ?? "", previousName),
    delegateSignatureSource(classId ?? "", member.name),
    signatureOfPins(member.pins),
    classId,
  );
}

/** Retarget this Class's Delegate types copied from one dispatcher to its new name and inputs. */
function syncDelegateCopies(
  graph: SerializedGraph,
  previousSource: string,
  nextSource: string,
  signature: NonNullable<GraphClassMember["signature"]>,
  classId: string | undefined,
): SerializedGraph {
  const copy = <T extends { typeId?: string; typeClassId?: string }>(row: T): T =>
    row.typeId === "delegate" && row.typeClassId === previousSource
      ? { ...row, typeClassId: nextSource, signature: signature.map((input) => ({ ...input })) }
      : row;
  let next = graph;
  for (const member of graph.members ?? []) {
    const variable = member.kind === "variable" ? copy(member) : member;
    const pins = member.pins?.map(copy);
    const changedPins = pins?.some((pin, index) => pin !== member.pins![index]) === true;
    if (variable === member && !changedPins) continue;
    const updated: GraphClassMember = { ...variable, ...(changedPins ? { pins } : {}) };
    next = {
      ...next,
      members: (next.members ?? []).map((entry) => entry.id === member.id ? updated : entry),
    };
    if (updated.kind === "variable") next = syncVariableAccessNodes(next, updated);
    else if (changedPins && updated.kind === "event") next = syncEventPins(next, updated, pins!);
    else if (changedPins && updated.kind === "function") next = syncFunctionGraphPins(next, updated.id, pins!);
    else if (changedPins && updated.kind === "dispatcher") next = syncDispatcher(next, updated.name, updated, classId);
  }
  return next;
}

export function patchClassMember(
  graph: SerializedGraph,
  memberId: string,
  patch: Partial<GraphClassMember>,
  /** This document's class id, so a function rename or signature edit reaches only its own Calls. */
  classId?: string,
): SerializedGraph {
  const previous = (graph.members ?? []).find((member) => member.id === memberId);
  if (previous?.kind === "event" && patch.name !== undefined) {
    const event = graph.nodes.find((node) => node.type === "flow.event.custom" && node.id === memberId);
    if (!event || customEventRenameError(graph, event.id, patch.name)) return graph;
    graph = renameCustomEvent(graph, event.id, patch.name);
    patch = { ...patch, name: formatEventMemberName(patch.name) };
  }
  // A retyped variable's default no longer fits: it starts from the new type's.
  if (previous?.kind === "variable" && !("defaultValue" in patch) && (
    ("typeId" in patch && patch.typeId !== previous.typeId) ||
    ("typeClassId" in patch && patch.typeClassId !== previous.typeClassId) ||
    ("container" in patch && (patch.container ?? "single") !== (previous.container ?? "single")) ||
    ("keyTypeId" in patch && patch.keyTypeId !== previous.keyTypeId))) {
    patch = { ...patch, defaultValue: undefined };
  }
  const members = (graph.members ?? []).map((member) => {
    if (member.id !== memberId) return member;
    const next = { ...member, ...patch };
    if ("overridable" in patch && patch.overridable !== true) {
      delete next.overridable;
    }
    if ("pure" in patch && patch.pure !== true) delete next.pure;
    if ("defaultValue" in patch && patch.defaultValue === undefined) delete next.defaultValue;
    // Off is the absence of the property.
    // Required belongs to Expose on Spawn, so it goes with it.
    if ("exposeOnSpawn" in patch && patch.exposeOnSpawn !== true) {
      delete next.exposeOnSpawn;
      delete next.required;
    }
    // Hard is the absence of the property.
    if ("loading" in patch && patch.loading !== "soft") delete next.loading;
    if ("unit" in patch && !patch.unit) delete next.unit;
    if ("category" in patch) {
      const category = normalizeClassMemberCategory(patch.category);
      if (category) next.category = category;
      else delete next.category;
    }
    return next;
  });
  const patched = { ...graph, members };
  const declared = patched.members?.find((member) => member.id === memberId);
  const next = declared?.kind === "function" && (previous?.pure === true) !== (declared.pure === true)
    ? syncFunctionCallPurity(patched, declared)
    : patched;
  if (declared?.kind === "variable") {
    return syncVariableAccessNodes(next, declared);
  }
  if (declared?.kind === "dispatcher" && previous) {
    return patch.name !== undefined || patch.pins
      ? syncDispatcher(next, previous.name, declared, classId)
      : next;
  }
  if (!patch.pins) return next;
  if (declared?.kind === "event") {
    return syncEventPins(next, declared, patch.pins);
  }
  return syncFunctionGraphPins(next, memberId, patch.pins);
}

export function pruneEventMembersToNodes(
  graph: SerializedGraph,
): SerializedGraph {
  const members = graph.members;
  if (!members?.length) return graph;
  const customNames = new Set<string>();
  const customIds = new Set<string>();
  for (const node of graph.nodes) {
    if (node.type !== "flow.event.custom") continue;
    customIds.add(node.id);
    const raw =
      typeof node.data.name === "string"
        ? node.data.name
        : typeof node.data.title === "string"
          ? node.data.title
          : "";
    const name = formatEventMemberName(raw);
    if (name) customNames.add(name);
  }
  const nextMembers = members.filter((member) => {
    if (member.kind !== "event") return true;
    const name = formatEventMemberName(member.name);
    return customIds.has(member.id) || (name.length > 0 && customNames.has(name));
  });
  if (nextMembers.length === members.length) return graph;
  return { ...graph, members: nextMembers };
}

/** Whether a Class with these members implements a Script Interface, by a member row of its own or through a parent. */
export function implementsInterface(members: readonly GraphClassMember[], assetGuid: string, context: ClassMemberEditContext = {}): boolean {
  const declares = (list: readonly GraphClassMember[] = []) => list.some((member) => member.kind === "interface" && member.assetGuid === assetGuid);
  const { classId, parentOf, parentGraphs } = context;
  return declares(members) || (classId !== undefined && parentOf !== undefined &&
    walkAncestry(classId, parentOf).some((ancestor) => ancestor !== classId && declares(parentGraphs?.[ancestor]?.members)));
}

export function removeClassMember(
  graph: SerializedGraph,
  memberId: string,
  context?: ClassMemberEditContext,
): SerializedGraph {
  const declared = (graph.members ?? []).find((member) => member.id === memberId);
  const members = (graph.members ?? []).filter((member) => {
    if (member.id === memberId) return false;
    if (declared?.kind === "function" && member.functionId === memberId) {
      return false;
    }
    return true;
  });
  if (declared?.kind === "function") {
    const functionGraphs = { ...graph.functionGraphs };
    delete functionGraphs[memberId];
    // Its Call Function and Create Event nodes here go with it; elsewhere they are reported as naming a function that is gone.
    return dropGraphNodes({ ...graph, members, functionGraphs }, (node) => isFunctionReferenceTo(node, memberId));
  }
  if (declared?.kind === "event") {
    // Its Call and Create Event nodes go with it, as a function's do.
    return dropGraphNodes({ ...graph, members }, (node) => node.id === memberId || isCustomEventReferenceTo(node, memberId));
  }
  if (declared?.kind === "variable") {
    // Get / Set / Validated Get nodes go with the variable, as a rename syncs them.
    return dropGraphNodes({ ...graph, members }, (node) =>
      isVariableAccessNode(node, declared),
    );
  }
  if (declared?.kind === "dispatcher") {
    // Its Call / Bind / Unbind nodes go with it, as a rename retargets them.
    return dropGraphNodes({ ...graph, members }, (node) =>
      isDispatcherNodeOf(node, declared, declared.name, context?.classId),
    );
  }
  if (declared) {
    const { assetGuid } = declared;
    // An interface's calls on Self need the Class to implement it.
    return assetGuid && !implementsInterface(members, assetGuid, context)
      ? dropGraphNodes({ ...graph, members }, (node) => isSelfInterfaceCallOf(node, assetGuid))
      : { ...graph, members };
  }
  const node = graph.nodes.find((entry) => entry.id === memberId);
  if (!node) return graph;
  // An inherited event override takes its Call Parent with it.
  const overridden = node.data.eventQualifier === "Inherited" ? node.data.eventId : undefined;
  return dropGraphNodes(graph, (entry) => entry.id === memberId || isCustomEventReferenceTo(entry, memberId) ||
    (overridden !== undefined && entry.type === "flow.event.callParent" && entry.data.eventId === overridden));
}

/** The signature rows a delegate input stands for: a dispatcher node's inputs, else the input's own signature. */
function delegateInputRows(
  node: SerializedGraph["nodes"][number],
  pinId: string,
): GraphClassMemberPin[] | null {
  const rows = Array.isArray(node.data.pins) ? (node.data.pins as GraphClassMemberPin[]) : [];
  if (node.type in DISPATCHER_ACTION_BY_TYPE && pinId === "event") {
    return dispatcherEventPins({ pins: rows });
  }
  const row = rows.find((entry) => memberRowPinId(entry, CALL_PIN_IDS) === pinId && entry.typeId === "delegate");
  if (!row) return null;
  return (row.signature ?? []).map((input, index) => ({
    ...input,
    id: crypto.randomUUID(),
    name: `Input ${index + 1}`,
    direction: "out" as const,
  }));
}

/**
 * `graph` with a member for its custom event node `nodeId`, which one placed on the canvas gets with its first pin. It
 * takes the name the node is stored and runs under, so the event's Calls still run it.
 */
export function withEventMember(graph: SerializedGraph, nodeId: string): SerializedGraph {
  const event = graph.nodes.find((node) => node.id === nodeId);
  if (!event || (graph.members ?? []).some((member) => member.kind === "event" && member.id === nodeId)) return graph;
  return { ...graph, members: [...(graph.members ?? []), { id: nodeId, kind: "event", name: storedEventName(event.data) || "Custom", pins: [] }] };
}

/**
 * Give each custom event that takes nothing the signature of the delegate
 * input its Output Delegate was just wired to, as Unreal does: wiring an empty
 * event to Bind Event to On Damaged gives it On Damaged's inputs, names
 * included, in the same change.
 */
export function adoptBoundEventSignatures(
  graph: SerializedGraph,
  classId?: string,
): SerializedGraph {
  let next = graph;
  // Each wire from an Output Delegate, followed through Reroute knots to the delegate input it feeds.
  const events = new Set(
    graph.edges.filter((edge) => edge.sourceHandle === OUTPUT_DELEGATE_PIN_ID).map((edge) => edge.source),
  );
  const bound = [...events].flatMap((source) =>
    wiredTargets(graph, source, OUTPUT_DELEGATE_PIN_ID).map((end) => ({ source, ...end })),
  );
  for (const edge of bound) {
    if (!edge.pinId) continue;
    const event = next.nodes.find((node) => node.id === edge.source);
    if (event?.type !== "flow.event.custom") continue;
    const current = Array.isArray(event.data.pins) ? (event.data.pins as GraphClassMemberPin[]) : [];
    if (current.some((pin) => pin.typeId !== "exec")) continue;
    const target = next.nodes.find((node) => node.id === edge.nodeId);
    const pins = target ? delegateInputRows(target, edge.pinId) : null;
    if (!pins || pins.length === 0) continue;
    next = patchClassMember(withEventMember(next, event.id), event.id, { pins }, classId);
  }
  return next;
}
