import type {
  GraphClassMember,
  GraphClassMemberPin,
  SerializedComponent,
  SerializedGraph,
} from "@haptic/core";
import { nextCopyName } from "@haptic/assets";
import {
  engineParentOf,
  formatEventMemberName,
  formatEventTitle,
  walkAncestry,
} from "@haptic/editor-kit";
import {
  NODE_PLACEMENT_GAP,
  createEdgeId,
  estimateGraphNodeSize,
  graphNodesBounds,
} from "@haptic/graph-ui";
import {
  isLockedEngineClassId,
  isSceneLayerAllowedComponent,
  isSceneLayerExclusiveComponent,
} from "@haptic/object-model";
import { pinDefaultPropertyKey, singletonEventKey, variableTypeFromPinType } from "@haptic/scripting";
import { isRerouteNode, wiredSource } from "./reroute-wires";
import { CALL_PIN_IDS, CREATE_EVENT_NODE_TYPE_ID, createDefaultNodeRegistry, memberRowPinId } from "@haptic/scripting-nodes";
import { renamedComponentName } from "../panels/add-component-catalog";
import {
  canRenameCustomEvent,
  classAllowsMemberKind,
  ensureCallParentForEvent,
  isScriptCatalogNodeAllowed,
  joinNames,
  nativeEventStubs,
  nativeEventTitle,
  patchVariableAccessNode,
  seedFunctionGraph,
  type ClassEventOptions,
} from "./class-members";
import { withoutAutoDisabled } from "./graph-node-states";
import { eventNameKeys, freeCustomEventName } from "./custom-event-names";
import { customEventsFromGraph } from "./overridable-functions";

type GraphNode = SerializedGraph["nodes"][number];
type GraphEdge = SerializedGraph["edges"][number];

const CUSTOM_EVENT = "flow.event.custom";
const FUNCTION_INPUT = "flow.function.input";
const FUNCTION_OUTPUT = "flow.function.output";

/**
 * A copied variable with its full definition. A local variable keeps the
 * `functionId` of its source function; a component variable carries the
 * component it stands for, because the variable itself is not stored.
 */
type ClipboardVariable = {
  member: GraphClassMember;
  component?: SerializedComponent;
  /** The Class whose names its function bodies were written against. */
  sourceClassId?: string;
};

/** A copied function: signature, local variables and the whole function graph. */
type ClipboardFunction = {
  member: GraphClassMember;
  locals: GraphClassMember[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  sourceClassId?: string;
};

/** A copied event: the event node alone, never the nodes it runs. */
type ClipboardEvent = {
  node: GraphNode;
  /** A custom event the Class does not own (an override, a component event). An override keeps its binding; a component event pastes unbound. */
  bound: boolean;
  sourceClassId?: string;
};

/** A copied Event Dispatcher: the member alone (its name and inputs). */
type ClipboardDispatcher = {
  member: GraphClassMember;
  sourceClassId?: string;
};

/** Snapshot of Class members that survives switching between Class assets. */
export type ClassMemberClipboard = {
  variables: ClipboardVariable[];
  functions: ClipboardFunction[];
  events: ClipboardEvent[];
  /** Absent in snapshots that hold no Event Dispatcher. */
  dispatchers?: ClipboardDispatcher[];
};

/** A Class tree row, as far as Copy needs to know it. */
export type ClassMemberCopyRow = {
  id: string;
  kind: GraphClassMember["kind"];
  name: string;
  inheritedFrom?: string;
  componentId?: string;
  functionId?: string;
};

type ClassMemberCopySource = {
  graph: SerializedGraph;
  classId?: string;
  /** Class graphs by class id, where rows inherited from a parent are read. */
  parentGraphs?: Record<string, SerializedGraph>;
};

function collectClassMembers(
  rows: readonly ClassMemberCopyRow[],
  source: ClassMemberCopySource,
): ClassMemberClipboard | null {
  if (rows.length === 0) return null;
  const clip: ClassMemberClipboard = { variables: [], functions: [], events: [] };
  for (const row of rows) {
    if (row.kind === "interface") return null;
    // An engine base's overridable function has no graph to copy; override it from Functions + instead.
    if (row.inheritedFrom && isLockedEngineClassId(row.inheritedFrom)) return null;
    const owner = row.inheritedFrom ? source.parentGraphs?.[row.inheritedFrom] : source.graph;
    const sourceClassId = row.inheritedFrom ?? source.classId;
    if (!owner) return null;
    if (row.componentId) {
      // The Class's own list wins: it holds the overrides of an inherited component.
      const component = [source.graph, owner]
        .flatMap((graph) => graph.components ?? [])
        .find((entry) => entry.id === row.componentId);
      if (row.kind !== "variable" || !component) return null;
      clip.variables.push({
        member: {
          id: `component:${component.id}`,
          kind: "variable",
          name: row.name,
          typeId: "object",
          typeClassId: component.classId,
          componentId: component.id,
        },
        component,
        ...(sourceClassId ? { sourceClassId } : {}),
      });
      continue;
    }
    if (row.functionId) {
      const local = (owner.members ?? []).find(
        (entry) =>
          entry.kind === "variable" && entry.id === row.id && entry.functionId === row.functionId,
      );
      if (row.kind !== "variable" || row.inheritedFrom || !local) return null;
      clip.variables.push({ member: local, ...(sourceClassId ? { sourceClassId } : {}) });
      continue;
    }
    if (row.kind === "event") {
      if (row.inheritedFrom) return null;
      const node = owner.nodes.find((entry) => entry.id === row.id);
      if (!node) return null;
      clip.events.push({
        node,
        bound: node.type === CUSTOM_EVENT && !canRenameCustomEvent(owner, node.id),
        ...(sourceClassId ? { sourceClassId } : {}),
      });
      continue;
    }
    // A row inherited from a parent is told apart by name; its id is a stub.
    const member = (owner.members ?? []).find((entry) =>
      entry.kind === row.kind &&
      !entry.functionId &&
      (row.inheritedFrom ? entry.name === row.name : entry.id === row.id),
    );
    if (!member) return null;
    if (row.kind === "variable") {
      clip.variables.push({ member, ...(sourceClassId ? { sourceClassId } : {}) });
      continue;
    }
    if (row.kind === "dispatcher") {
      (clip.dispatchers ??= []).push({ member, ...(sourceClassId ? { sourceClassId } : {}) });
      continue;
    }
    const slice = owner.functionGraphs?.[member.id];
    clip.functions.push({
      member,
      locals: (owner.members ?? []).filter(
        (entry) => entry.kind === "variable" && entry.functionId === member.id,
      ),
      nodes: slice?.nodes ?? [],
      edges: slice?.edges ?? [],
      ...(sourceClassId ? { sourceClassId } : {}),
    });
  }
  return clip;
}

/**
 * Whether Copy applies to the selected rows: at least one, and only
 * variables (including local and component variables), functions and events.
 * A Script Interface or a row whose source is gone rules it out.
 */
export function canCopyClassMembers(
  rows: readonly ClassMemberCopyRow[],
  source: ClassMemberCopySource,
): boolean {
  return collectClassMembers(rows, source) !== null;
}

/**
 * Snapshot the selected rows (see `canCopyClassMembers`), or null. Rows come
 * in tree order; so do the members of the snapshot.
 */
export function copyClassMembers(
  rows: readonly ClassMemberCopyRow[],
  source: ClassMemberCopySource,
): ClassMemberClipboard | null {
  const clip = collectClassMembers(rows, source);
  return clip ? structuredClone(clip) : null;
}

/** The parent Classes whose graphs are known, nearest first. */
export function classAncestorGraphs(options: {
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
}): Array<{ classId: string; graph: SerializedGraph }> {
  const parentOf = options.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  return walkAncestry(options.parentClass ?? null, parentOf).flatMap((classId) => {
    const graph = options.parentGraphs?.[classId];
    return graph ? [{ classId, graph }] : [];
  });
}

type ClassMemberPasteOptions = {
  graph: SerializedGraph;
  clipboard: ClassMemberClipboard;
  /** The target Class's id; its own Call nodes carry it. */
  classId?: string;
  /** Every name the target lists per kind: its own, inherited, component and local rows. */
  takenNames: { variable: readonly string[]; function: readonly string[] };
  /** Parent Classes, nearest first: where inherited members and events come from. */
  ancestors?: ReadonlyArray<{ classId: string; graph: SerializedGraph }>;
  /** Parent and asset type of the target, which decide the events it can have. */
  eventOptions?: ClassEventOptions;
  /** The function of the target that local variables go into: the selected one, else the focused one. */
  targetFunctionId?: string | null;
  /**
   * Duplicate in the Class the snapshot came from: a local variable stays in
   * its own function (`targetFunctionId` is the fallback), a component copy
   * keeps its original's parent, and each copied variable, function and Event
   * Dispatcher sits right after its original.
   */
  inPlace?: boolean;
  idFactory?: () => string;
};

type PastedClassMember = {
  kind: "variable" | "function" | "event" | "dispatcher";
  id: string;
  name: string;
  /** A pasted component variable: the id of the component added with it. */
  componentId?: string;
  /** A pasted local variable: the function it went into. */
  functionId?: string;
};

type SkippedClassMember = {
  kind: "variable" | "function" | "event" | "dispatcher";
  name: string;
  /**
   * `kind`: the Class cannot have that member. `unavailable`: an override of an inherited custom event the Class does not inherit.
   * `present`: it already has it. `function`: a local variable with no function to go into.
   */
  reason: "kind" | "unavailable" | "present" | "function";
};

type ClassMemberPasteResult = {
  graph: SerializedGraph;
  pasted: PastedClassMember[];
  skipped: SkippedClassMember[];
};

type TargetMember = { member: GraphClassMember; classId?: string };
type TargetEvent = { id: string; name: string; pins: GraphClassMemberPin[]; classId?: string };

function typeKey(spec: {
  typeId?: unknown;
  typeClassId?: unknown;
  container?: unknown;
  keyTypeId?: unknown;
  keyTypeClassId?: unknown;
}): string {
  const container = spec.container === "array" || spec.container === "map" ? spec.container : "single";
  return [
    spec.typeId ?? "float",
    spec.typeClassId ?? "",
    container,
    container === "map" ? (spec.keyTypeId ?? "string") : "",
    container === "map" ? (spec.keyTypeClassId ?? "") : "",
  ].join("\0");
}

/** The data pins of a signature, whatever their order; exec pins are not part of the type. */
function signatureKey(pins: unknown): string {
  if (!Array.isArray(pins)) return "";
  return (pins as GraphClassMemberPin[])
    .filter((pin) => pin && pin.typeId !== "exec")
    .map((pin) => [
      pin.direction,
      pin.name,
      pin.container === "array" || pin.container === "map" ? pin.container : "single",
      pin.typeId,
      pin.typeClassId ?? "",
    ].join(":"))
    .sort()
    .join("|");
}

function eventKey(node: Pick<GraphNode, "type" | "data">): string | undefined {
  return singletonEventKey({ typeId: node.type, properties: node.data }, false);
}

function customEventName(node: Pick<GraphNode, "data">): string {
  return formatEventMemberName(String(node.data.name ?? node.data.title ?? ""));
}

/** `Event Begin Play` → `Begin Play`; a component qualifier is not part of the name. */
function nativeEventBaseName(node: Pick<GraphNode, "type" | "data">): string {
  const title =
    typeof node.data.title === "string" && node.data.title
      ? node.data.title
      : nativeEventTitle(node.type);
  return formatEventMemberName(title).replace(/\s*\([^)]*\)\s*$/, "").trim() || "Event";
}

let nodeRegistry: ReturnType<typeof createDefaultNodeRegistry> | undefined;

/** The data outputs a native event node carries, as the parameters of a custom event: same names, types and order. */
function nativeEventOutputPins(node: Pick<GraphNode, "type" | "data">): GraphClassMemberPin[] {
  nodeRegistry ??= createDefaultNodeRegistry();
  return (nodeRegistry.get(node.type)?.pins(node.data) ?? [])
    .filter((pin) => pin.kind === "data" && pin.direction === "out")
    .map((pin) => {
      const type = variableTypeFromPinType(pin.type);
      return {
        name: pin.name,
        typeId: type.typeId,
        direction: "out" as const,
        ...(type.container !== "single" ? { container: type.container } : {}),
        ...(type.typeClassId ? { typeClassId: type.typeClassId } : {}),
      };
    });
}

/** A custom event bound to a component keeps the component out of its name: `Open (Door)` → `Open`. */
function componentCustomEventName(node: Pick<GraphNode, "data">): string {
  if (typeof node.data.name === "string" && node.data.name) return customEventName(node);
  return customEventName(node).replace(/\s*\([^)]*\)\s*$/, "").trim() || "Event";
}

function isComponentEvent(node: Pick<GraphNode, "data">): boolean {
  return typeof node.data.componentId === "string";
}

function eventTitleForNotice(node: Pick<GraphNode, "type" | "data">): string {
  return node.type === CUSTOM_EVENT
    ? customEventName(node)
    : formatEventTitle(nativeEventBaseName(node));
}

/** A name that is not taken: unchanged when free, else the repo's duplicate naming (`Name_1`). */
function uniqueName(name: string, taken: Set<string>): string {
  const unique = taken.has(name) ? nextCopyName(name, [...taken]) : name;
  taken.add(unique);
  return unique;
}

function withClassId(node: GraphNode, classId: string | undefined, memberId?: string): GraphNode {
  const data: GraphNode["data"] = { ...node.data, ...(memberId ? { memberId } : {}) };
  if (classId) data.classId = classId;
  else delete data.classId;
  return { ...node, data };
}

type FunctionPaste = {
  source: ClipboardFunction;
  member: GraphClassMember;
  /** Source local id → its copy. */
  locals: Map<string, GraphClassMember>;
};

type ReferenceTargets = {
  classId?: string;
  pastedVariablesById: Map<string, GraphClassMember>;
  /** Source component id → the variable of its copy. */
  pastedComponents: Map<string, GraphClassMember>;
  /** Source function, custom event and dispatcher ids → their copies. */
  pastedFunctionsById: Map<string, GraphClassMember>;
  pastedEventsById: Map<string, { id: string; name: string; classId?: string }>;
  pastedDispatchersById: Map<string, GraphClassMember>;
  /** `Copy component id + source event name` → the unbound custom event pasted for a custom event of that component. */
  pastedComponentEvents: Map<string, { name: string; pins: GraphClassMemberPin[] }>;
  /** Pasted Call id → its pins whose id changed, old id → new: `withMemberRows` fills it, for the wires on them. */
  renamedPins: Map<string, ReadonlyMap<string, string>>;
  variables: TargetMember[];
  functions: TargetMember[];
  events: TargetEvent[];
  dispatchers: TargetMember[];
};

/**
 * The Call `node` with the input and output rows of the target's member it now names. Both have the same names and types,
 * but a row's id, which is its pin's, is its own Class's: the values typed on the node move to the new ids.
 */
function withMemberRows(node: GraphNode, rows: GraphClassMemberPin[], refs: ReferenceTargets): GraphNode {
  const renamed = new Map<string, string>();
  for (const row of (node.data.pins ?? []) as GraphClassMemberPin[]) {
    const same = rows.find((entry) => entry.name === row.name && entry.direction === row.direction);
    const [from, to] = [row, same ?? row].map((entry) => memberRowPinId(entry, CALL_PIN_IDS)) as [string, string];
    if (from !== to) renamed.set(from, to);
  }
  if (renamed.size > 0) refs.renamedPins.set(node.id, renamed);
  const prefix = pinDefaultPropertyKey("");
  const data = Object.fromEntries(Object.entries(node.data).map(([key, value]) =>
    [key.startsWith(prefix) ? pinDefaultPropertyKey(renamed.get(key.slice(prefix.length)) ?? key.slice(prefix.length)) : key, value]));
  return { ...node, data: { ...data, pins: structuredClone(rows) } };
}

/** `edge` on the ids its pins have after `remapReferences`. */
export function onRenamedPins<T extends { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }>(
  edge: T,
  renamed: ReadonlyMap<string, ReadonlyMap<string, string>>,
): T {
  const sourceHandle = renamed.get(edge.source)?.get(edge.sourceHandle ?? "") ?? edge.sourceHandle;
  const targetHandle = renamed.get(edge.target)?.get(edge.targetHandle ?? "") ?? edge.targetHandle;
  if (sourceHandle === edge.sourceHandle && targetHandle === edge.targetHandle) return edge;
  return { ...edge, id: createEdgeId(edge.source, sourceHandle ?? undefined, edge.target, targetHandle ?? undefined), sourceHandle, targetHandle };
}

/**
 * Point a node of a pasted function body at the member it meant, once, at paste time, in this order: the copy
 * that came with it (by the source member's id); the member it names if the target Class or a parent declares
 * it (by id); else the target's member of the same name and type, whose id it then stores. Anything else is
 * left naming its old id, so validation reports it; no member is created. Only references to the running
 * object qualify; a node that wires in its target object, and a Function Library call, keep their binding.
 */
function remapReferences(
  node: GraphNode,
  fn: Pick<FunctionPaste, "locals"> & { source: Pick<ClipboardFunction, "sourceClassId"> },
  refs: ReferenceTargets,
): GraphNode {
  const data = node.data;
  const sourceClassId = fn.source.sourceClassId;
  const isSelf = data.implicitSelf !== false && !data.componentId;
  const isOwn = !data.classId || data.classId === sourceClassId;
  const memberId = String(data.memberId ?? "");
  switch (node.type) {
    case "variables.get":
    case "variables.set":
    case "variables.getValidated": {
      if (data.scope === "local" || typeof data.functionId === "string") {
        const local = fn.locals.get(String(data.variableId));
        return local ? patchVariableAccessNode(node, local) : node;
      }
      if (typeof data.componentId === "string") {
        // A component pasted in the same paste is a copy with a new id; any other binding stays.
        const copy = refs.pastedComponents.get(data.componentId);
        if (!copy) return node;
        const patched = patchVariableAccessNode(node, copy);
        return withClassId({ ...patched, data: { ...patched.data, componentId: copy.componentId } }, refs.classId);
      }
      if (!isSelf || data.propertyKey) return node;
      const pasted = isOwn ? refs.pastedVariablesById.get(String(data.variableId)) : undefined;
      if (pasted) return withClassId(patchVariableAccessNode(node, pasted), refs.classId);
      const declared = refs.variables.find((entry) => entry.member.id === data.variableId);
      if (declared) return withClassId(node, declared.classId);
      const type = typeKey(data);
      const found = refs.variables.find(
        (entry) => entry.member.name === data.variableName && typeKey(entry.member) === type,
      );
      return found ? withClassId(patchVariableAccessNode(node, found.member), found.classId) : node;
    }
    case "functions.call": {
      if (!isSelf || data.runtime) return node;
      const pasted = isOwn ? refs.pastedFunctionsById.get(memberId) : undefined;
      if (pasted) {
        return withClassId(
          { ...node, data: { ...data, memberId: pasted.id, functionName: pasted.name, title: pasted.name } },
          refs.classId,
        );
      }
      // A Function Library call names its library, not the running object, so it holds in any Class.
      if (data.static === true) return node;
      const declared = refs.functions.find((entry) => entry.member.id === memberId);
      if (declared) return withClassId(node, declared.classId);
      const signature = signatureKey(data.pins);
      const found = refs.functions.find(
        (entry) => entry.member.name === data.functionName && signatureKey(entry.member.pins) === signature,
      );
      return found ? withClassId(withMemberRows(node, found.member.pins ?? [], refs), found.classId, found.member.id) : node;
    }
    case "flow.event.call": {
      if (!isSelf) return node;
      const pasted = isOwn ? refs.pastedEventsById.get(memberId) : undefined;
      if (pasted) {
        return withClassId(
          { ...node, data: { ...data, memberId: pasted.id, name: pasted.name, title: `Call ${pasted.name}` } },
          refs.classId,
        );
      }
      const declared = refs.events.find((entry) => entry.id === memberId);
      if (declared) return withClassId(node, declared.classId);
      const name = formatEventMemberName(String(data.name ?? ""));
      const signature = signatureKey(data.pins);
      const found = refs.events.find(
        (entry) => entry.name === name && signatureKey(entry.pins) === signature,
      );
      return found ? withClassId(withMemberRows(node, found.pins, refs), found.classId, found.id) : node;
    }
    case "flow.dispatcher.call":
    case "flow.dispatcher.bind":
    case "flow.dispatcher.unbind":
    case "flow.dispatcher.unbindAll": {
      if (!isSelf || !memberId) return node;
      const pasted = isOwn ? refs.pastedDispatchersById.get(memberId) : undefined;
      if (pasted) return withClassId({ ...node, data: { ...data, memberId: pasted.id, name: pasted.name } }, refs.classId);
      const declared = refs.dispatchers.find((entry) => entry.member.id === memberId);
      if (declared) return withClassId(node, declared.classId);
      const signature = signatureKey(data.pins);
      const found = refs.dispatchers.find((entry) => entry.member.name === data.name && signatureKey(entry.member.pins) === signature);
      return found ? withClassId(withMemberRows(node, (found.member.pins ?? []).filter((pin) => pin.typeId !== "exec"), refs), found.classId, found.member.id) : node;
    }
    case CREATE_EVENT_NODE_TYPE_ID: {
      // Names a function or custom event as a Call does; its rows are that member's parameters, as inputs.
      if (!isSelf || !memberId) return node;
      const isFunction = data.memberKind === "function";
      const copies: ReadonlyMap<string, { id: string; name: string }> = isFunction ? refs.pastedFunctionsById : refs.pastedEventsById;
      const pasted = isOwn ? copies.get(memberId) : undefined;
      if (pasted) return withClassId({ ...node, data: { ...data, memberId: pasted.id, memberName: pasted.name } }, refs.classId);
      const targets = isFunction
        ? refs.functions.map(({ member, classId }) => ({ id: member.id, name: member.name, pins: member.pins ?? [], classId }))
        : refs.events;
      const declared = targets.find((entry) => entry.id === memberId);
      if (declared) return withClassId(node, declared.classId);
      const name = isFunction ? data.memberName : formatEventMemberName(String(data.memberName ?? ""));
      const signature = signatureKey(data.pins);
      const found = targets.find((entry) => entry.name === name && signatureKey(delegateRows(entry.pins, isFunction)) === signature);
      if (!found) return node;
      return withClassId({ ...node, data: { ...data, pins: delegateRows(found.pins, isFunction) } }, found.classId, found.id);
    }
    default:
      return node;
  }
}

/** The rows Create Event stores for a function's or custom event's parameters. A function's outputs stay: one that returns values cannot be bound. */
function delegateRows(pins: readonly GraphClassMemberPin[], isFunction: boolean): GraphClassMemberPin[] {
  return structuredClone(pins.filter((pin) => pin.typeId !== "exec")).map((pin) => (isFunction ? pin : { ...pin, direction: "in" as const }));
}

/**
 * A Call Custom Event whose target is a Get of a component pasted in the same
 * paste, and whose event is one of that component's pasted custom events,
 * calls the copy on the running object instead: the target wire goes, and the
 * Get with it when nothing else reads it. Every other call stays as it was.
 */
function retargetComponentEventCalls(
  graph: { nodes: GraphNode[]; edges: GraphEdge[] },
  refs: ReferenceTargets,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  if (refs.pastedComponentEvents.size === 0) return graph;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const retargeted = new Map<string, GraphNode>();
  const droppedEdges = new Set<GraphEdge>();
  const gets = new Set<string>();
  // Reroute knots between a retargeted Call's Target and its Get.
  const chainKnots = new Set<string>();
  for (const node of graph.nodes) {
    if (node.type !== "flow.event.call" || node.data.implicitSelf !== false) continue;
    const wire = graph.edges.find((edge) => edge.target === node.id && edge.targetHandle === "target");
    const source = wire ? wiredSource(graph, node.id, "target") : undefined;
    const get = source ? byId.get(source.nodeId) : undefined;
    if (!wire || get?.type !== "variables.get" || typeof get.data.componentId !== "string") continue;
    const copy = refs.pastedComponentEvents.get(
      `${get.data.componentId}\0${formatEventMemberName(String(node.data.name ?? ""))}`,
    );
    if (!copy) continue;
    droppedEdges.add(wire);
    gets.add(get.id);
    for (let knot = byId.get(wire.source); knot && isRerouteNode(knot) && !chainKnots.has(knot.id);) {
      chainKnots.add(knot.id);
      const into = graph.edges.find((edge) => edge.target === knot!.id);
      knot = into ? byId.get(into.source) : undefined;
    }
    retargeted.set(
      node.id,
      withClassId(
        {
          ...node,
          data: {
            ...node.data,
            name: copy.name,
            title: `Call ${copy.name}`,
            implicitSelf: true,
            pins: structuredClone(copy.pins),
          },
        },
        refs.classId,
      ),
    );
  }
  if (retargeted.size === 0) return graph;
  let edges = graph.edges.filter((edge) => !droppedEdges.has(edge));
  // A knot of the chain that now feeds nothing goes with its wires, back to the Get, so no
  // half-chain is left; a knot that still feeds another node stays.
  const droppedKnots = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const id of chainKnots) {
      if (droppedKnots.has(id) || edges.some((edge) => edge.source === id)) continue;
      droppedKnots.add(id);
      edges = edges.filter((edge) => edge.target !== id);
      changed = true;
    }
  }
  const unused = new Set([
    ...droppedKnots,
    ...[...gets].filter((id) => !edges.some((edge) => edge.source === id)),
  ]);
  return {
    nodes: graph.nodes.flatMap((node) => (unused.has(node.id) ? [] : [retargeted.get(node.id) ?? node])),
    edges: edges.filter((edge) => !unused.has(edge.target)),
  };
}

/** The function graph of a copy: fresh ids, wires kept, references remapped. */
function pastedFunctionGraph(
  fn: FunctionPaste,
  refs: ReferenceTargets,
  newId: () => string,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  if (fn.source.nodes.length === 0) return seedFunctionGraph(fn.member);
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const node of fn.source.nodes) {
    const conventional =
      node.type === FUNCTION_INPUT
        ? `${fn.member.id}-input`
        : node.type === FUNCTION_OUTPUT
          ? `${fn.member.id}-output`
          : undefined;
    const id = conventional && !used.has(conventional) ? conventional : newId();
    used.add(id);
    ids.set(node.id, id);
  }
  const nodes = fn.source.nodes.map((node) =>
    remapReferences({ ...node, id: ids.get(node.id)! }, fn, refs),
  );
  const edges = fn.source.edges.flatMap((edge) => {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (!source || !target) return [];
    const wire = onRenamedPins({ ...edge, source, target }, refs.renamedPins);
    return [{ ...wire, id: createEdgeId(source, wire.sourceHandle, target, wire.targetHandle) }];
  });
  return retargetComponentEventCalls({ nodes, edges }, refs);
}

/** Members a graph declares directly: not a function's locals, not a component's virtual variable. */
function declaredMembers(graph: SerializedGraph | undefined, kind: GraphClassMember["kind"]): GraphClassMember[] {
  return (graph?.members ?? []).filter(
    (member) => member.kind === kind && !member.functionId && !member.componentId,
  );
}

/**
 * The target's component tree. `local` is what the Class authors (none when it
 * never authored any). `components` adds the inherited ones, whose ids a copy
 * must not take.
 */
function componentTarget(options: ClassMemberPasteOptions): {
  local: SerializedComponent[];
  components: SerializedComponent[];
  accepts: (classId: string) => boolean;
} {
  const inherited = (options.ancestors ?? []).flatMap((ancestor) => ancestor.graph.components ?? []);
  const authored = options.graph.components;
  const parentOf = options.eventOptions?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  const overlay = walkAncestry(options.eventOptions?.parentClass ?? null, parentOf).includes("SceneLayerActor");
  const local = Array.isArray(authored) ? authored : [];
  return {
    local,
    components: [...inherited, ...local],
    accepts: (classId) =>
      overlay ? isSceneLayerAllowedComponent(classId) : !isSceneLayerExclusiveComponent(classId),
  };
}

/** Properties that name another component (`targetComponentId`) follow it when that one was copied too. */
function remapComponentReferences(
  properties: Record<string, unknown>,
  copies: ReadonlyMap<string, GraphClassMember>,
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    const copy = key.endsWith("ComponentId") && typeof value === "string" ? copies.get(value) : undefined;
    mapped[key] = copy?.componentId ?? value;
  }
  return mapped;
}

/** The members a graph's nodes can name: its own, then its parents', nearest first. */
function referenceTargets({ graph, classId, ancestors }: Pick<ClassMemberPasteOptions, "graph" | "classId"> & {
  ancestors: ReadonlyArray<{ classId: string; graph: SerializedGraph }>;
}): ReferenceTargets {
  return {
    classId,
    pastedVariablesById: new Map(),
    pastedComponents: new Map(),
    pastedFunctionsById: new Map(),
    pastedEventsById: new Map(),
    pastedDispatchersById: new Map(),
    pastedComponentEvents: new Map(),
    renamedPins: new Map(),
    variables: [
      ...declaredMembers(graph, "variable").map((member) => ({ member, classId })),
      ...ancestors.flatMap((ancestor) =>
        declaredMembers(ancestor.graph, "variable").map((member) => ({ member, classId: ancestor.classId })),
      ),
    ],
    functions: [
      ...declaredMembers(graph, "function").map((member) => ({ member, classId })),
      ...ancestors.flatMap((ancestor) =>
        declaredMembers(ancestor.graph, "function").map((member) => ({ member, classId: ancestor.classId })),
      ),
    ],
    events: [
      ...customEventsFromGraph(graph).map((event) => ({ ...event, classId })),
      ...ancestors.flatMap((ancestor) =>
        customEventsFromGraph(ancestor.graph).map((event) => ({ ...event, classId: ancestor.classId })),
      ),
    ],
    dispatchers: [
      ...declaredMembers(graph, "dispatcher").map((member) => ({ member, classId })),
      ...ancestors.flatMap((ancestor) =>
        declaredMembers(ancestor.graph, "dispatcher").map((member) => ({ member, classId: ancestor.classId })),
      ),
    ],
  };
}

/**
 * Canvas nodes copied in another graph, naming this Class's members as those of a pasted function do; a local variable
 * can only be one of `functionId`, and `events` are the custom events pasted with them, by the name their Calls and
 * Create Events use.
 * They keep the pins the canvas draws, on the ids their member's rows give them (`renamedPins`, for `onRenamedPins`).
 */
export function remapPastedNodes(
  nodes: readonly GraphNode[],
  { functionId, events, ...target }: Parameters<typeof referenceTargets>[0] & {
    functionId: string | null;
    events: ReadonlyMap<string, { id: string; name: string }>;
  },
): { nodes: GraphNode[]; renamedPins: ReferenceTargets["renamedPins"] } {
  const refs = referenceTargets(target);
  for (const { type, data } of nodes) {
    const eventName = type === "flow.event.call" ? data.name : type === CREATE_EVENT_NODE_TYPE_ID && data.memberKind !== "function" ? data.memberName : undefined;
    const event = eventName === undefined ? undefined : events.get(formatEventMemberName(String(eventName)));
    if (event) refs.pastedEventsById.set(String(data.memberId ?? ""), { ...event, classId: target.classId });
  }
  const own = functionId
    ? (target.graph.members ?? []).filter((member) => member.kind === "variable" && member.functionId === functionId)
    : [];
  const locals = new Map(nodes.flatMap(({ data }) => {
    const local = own.find((member) => member.name === data.variableName && typeKey(member) === typeKey(data));
    return local ? [[String(data.variableId), local] as const] : [];
  }));
  const named = nodes.map((node) => {
    const sourceClassId = typeof node.data.classId === "string" ? node.data.classId : undefined;
    const mapped = remapReferences(node, { source: { sourceClassId }, locals }, refs);
    if (mapped === node || !Array.isArray(node.data.__pins)) return mapped;
    const renamed = refs.renamedPins.get(node.id);
    const pins = (node.data.__pins as Array<{ id: string }>).map((pin) => ({ ...pin, id: renamed?.get(pin.id) ?? pin.id }));
    return { ...mapped, data: { ...mapped.data, __pins: pins } };
  });
  return { nodes: named, renamedPins: refs.renamedPins };
}

/**
 * Paste the snapshot into a Class as duplicates, in one graph change.
 *
 * - Variables, functions (and their locals) and custom events take a free
 *   name when theirs is taken, by the repo's duplicate naming.
 * - Function bodies are copied with fresh node ids and their references
 *   remapped (see `remapReferences`); a function's interface and override
 *   bindings stay with the original.
 * - Local variables go into `targetFunctionId`; without one they are left out.
 *   `inPlace` (Duplicate) keeps each in its own function and the copies after their originals.
 * - A component variable adds a copy of its component to the Class (attached
 *   to the root, or to the copy of its parent when that came too).
 * - Events go into the event graph below the existing nodes. A native event
 *   the target's own graph lacks, and its Class can have, is pasted as that
 *   event, wired to Call Parent like one added by hand; otherwise (the Class
 *   cannot have it or has it) it becomes a custom event named like a
 *   duplicate (`Begin Play 1`) with the native event's data outputs as its
 *   parameters.
 * - An event bound to a component, native or custom, always becomes such a
 *   custom event, bound to no component and without Call Parent, whether or
 *   not the target has that component.
 * - In a pasted function, a Call Custom Event wired to a Get of a component
 *   pasted too, for one of that component's pasted custom events, calls the
 *   copy on the running object (`retargetComponentEventCalls`).
 * - An override of an inherited custom event is wired to Call Parent as well.
 * - A component added by a paste is named like a variable (`Mesh_1`).
 */
export function pasteClassMembers(options: ClassMemberPasteOptions): ClassMemberPasteResult {
  const { clipboard, classId } = options;
  const newId = options.idFactory ?? (() => crypto.randomUUID());
  const ancestors = options.ancestors ?? [];
  const added: GraphClassMember[] = [];
  const pasted: PastedClassMember[] = [];
  const skipped: SkippedClassMember[] = [];
  /** Copy id → id of its original, for `inPlace`. */
  const originalOf = new Map<string, string>();

  const takenVariables = new Set(options.takenNames.variable);
  const takenFunctions = new Set(options.takenNames.function);
  for (const member of options.graph.members ?? []) {
    if (member.kind === "variable") takenVariables.add(member.name);
    else if (member.kind === "function") takenFunctions.add(member.name);
  }

  const refs = referenceTargets({ graph: options.graph, classId, ancestors });

  // Local variables go into one function of the target; a component variable
  // brings a copy of its component. Neither is a member row of the Class.
  const ownFunction = (id: string | null | undefined) =>
    (options.graph.members ?? []).find(
      (member) => member.kind === "function" && !member.functionId && member.id === id,
    )?.id;
  const targetFunctionId = ownFunction(options.targetFunctionId);
  const variablesAllowed = classAllowsMemberKind("variable", options.eventOptions);
  const target = componentTarget(options);
  const pastedComponents: Array<{ source: SerializedComponent; copy: SerializedComponent }> = [];
  for (const entry of clipboard.variables) {
    const name = entry.member.name;
    if (entry.component) {
      const source = entry.component;
      if (!variablesAllowed || !target.accepts(source.classId)) {
        skipped.push({ kind: "variable", name, reason: "kind" });
        continue;
      }
      const label = uniqueName(name, takenVariables);
      const copy: SerializedComponent = {
        id: newId(),
        classId: source.classId,
        ...(renamedComponentName(source.classId, label) ? { name: label } : {}),
        ...(source.category !== undefined ? { category: source.category } : {}),
        properties: structuredClone(source.properties),
        ...(source.variables ? { variables: structuredClone(source.variables) } : {}),
        parentId: null,
        ...(source.transform ? { transform: structuredClone(source.transform) } : {}),
        ...(source.materialInstance ? { materialInstance: structuredClone(source.materialInstance) } : {}),
      };
      pastedComponents.push({ source, copy });
      const variable: GraphClassMember = {
        id: `component:${copy.id}`,
        kind: "variable",
        name: label,
        typeId: "object",
        typeClassId: copy.classId,
        componentId: copy.id,
      };
      refs.pastedComponents.set(source.id, variable);
      pasted.push({ kind: "variable", id: variable.id, name: label, componentId: copy.id });
      continue;
    }
    if (entry.member.functionId) {
      if (!classAllowsMemberKind("variable", { ...options.eventOptions, local: true })) {
        skipped.push({ kind: "variable", name, reason: "kind" });
      } else {
        const functionId = (options.inPlace ? ownFunction(entry.member.functionId) : undefined) ?? targetFunctionId;
        if (!functionId) {
          skipped.push({ kind: "variable", name, reason: "function" });
          continue;
        }
        const local: GraphClassMember = {
          ...structuredClone(entry.member),
          id: newId(),
          name: uniqueName(name, takenVariables),
          functionId,
        };
        added.push(local);
        originalOf.set(local.id, entry.member.id);
        pasted.push({ kind: "variable", id: local.id, name: local.name, functionId });
      }
      continue;
    }
    if (!variablesAllowed) {
      skipped.push({ kind: "variable", name, reason: "kind" });
      continue;
    }
    const copy: GraphClassMember = {
      ...structuredClone(entry.member),
      id: newId(),
      name: uniqueName(name, takenVariables),
    };
    added.push(copy);
    originalOf.set(copy.id, entry.member.id);
    refs.pastedVariablesById.set(entry.member.id, copy);
    pasted.push({ kind: "variable", id: copy.id, name: copy.name });
  }
  // A copy is attached to the Class root unless the component it hung from came along
  // (or, in place, to its original's parent).
  const components = pastedComponents.map(({ source, copy }) => {
    const parent = source.parentId
      ? (refs.pastedComponents.get(source.parentId)?.componentId ??
        (options.inPlace && target.components.some((entry) => entry.id === source.parentId) ? source.parentId : undefined))
      : undefined;
    return {
      ...copy,
      parentId: parent ?? null,
      properties: remapComponentReferences(copy.properties, refs.pastedComponents),
    };
  });

  const functions: FunctionPaste[] = [];
  for (const entry of clipboard.functions) {
    const member: GraphClassMember = {
      ...structuredClone(entry.member),
      id: newId(),
      name: uniqueName(entry.member.name, takenFunctions),
    };
    // The original keeps the interface it implements and the function it overrides.
    delete member.implementsInterface;
    delete member.overrides;
    const locals = new Map<string, GraphClassMember>();
    for (const local of entry.locals) {
      locals.set(local.id, {
        ...structuredClone(local),
        id: newId(),
        name: uniqueName(local.name, takenVariables),
        functionId: member.id,
      });
    }
    functions.push({ source: entry, member, locals });
    originalOf.set(member.id, entry.member.id);
    refs.pastedFunctionsById.set(entry.member.id, member);
    pasted.push({ kind: "function", id: member.id, name: member.name });
  }

  // Events: names and nodes first, so function bodies can call the copies.
  const eventNodes: GraphNode[] = [];
  const callParents: Array<{
    id: string;
    eventType: string;
    eventName?: string;
    parentEventId?: string;
    parentClassId: string;
    pins?: GraphClassMemberPin[];
  }> = [];
  const parentClassId = options.eventOptions?.parentClass?.trim();
  const eventsAllowed = classAllowsMemberKind("event", options.eventOptions);
  const presentEvents = new Set<string>();
  const takenEvents = new Set<string>();
  const claimEvent = (name: string) => {
    for (const key of eventNameKeys({ name })) takenEvents.add(key);
  };
  for (const node of options.graph.nodes) {
    const key = eventKey(node);
    if (key !== undefined) presentEvents.add(key);
  }
  // Only the target's own nodes make a native event present; a parent's does not.
  // Each inherited custom event, by id and (for the one-shot paste match) by name, maps to the nearest ancestor that has it.
  const inheritedEvents = new Map<string, { id: string; classId: string }>();
  const inheritedEventIds = new Map<string, { id: string; classId: string }>();
  for (const ancestor of ancestors) {
    for (const event of customEventsFromGraph(ancestor.graph)) {
      claimEvent(event.name);
      const inheritedKey = `${CUSTOM_EVENT}\0${event.name}`;
      if (!inheritedEvents.has(inheritedKey)) inheritedEvents.set(inheritedKey, { id: event.id, classId: ancestor.classId });
      if (!inheritedEventIds.has(event.id)) inheritedEventIds.set(event.id, { id: event.id, classId: ancestor.classId });
    }
  }
  for (const event of customEventsFromGraph(options.graph)) claimEvent(event.name);
  for (const slice of Object.values(options.graph.functionGraphs ?? {})) {
    for (const node of slice.nodes) {
      if (node.type === CUSTOM_EVENT) claimEvent(customEventName(node));
    }
  }

  const bounds = graphNodesBounds(options.graph.nodes);
  const cursor = bounds
    ? { x: bounds.x, y: bounds.y + bounds.height + NODE_PLACEMENT_GAP }
    : { x: 80, y: 80 };
  const placeEvent = (node: GraphNode, pins: ReadonlyArray<{ direction?: string }>): GraphNode => {
    // A pasted event is one the user added: a default event's auto-disabled mark stays behind.
    const placed = { ...node, id: newId(), position: { x: cursor.x, y: cursor.y }, data: withoutAutoDisabled(node.data) };
    cursor.y += estimateGraphNodeSize([{ direction: "out" }, ...pins]).height + NODE_PLACEMENT_GAP;
    eventNodes.push(placed);
    return placed;
  };
  const customEvent = (name: string, pins: GraphClassMemberPin[]): void => {
    const node = placeEvent(
      {
        id: "",
        type: CUSTOM_EVENT,
        position: { x: 0, y: 0 },
        data: { title: formatEventTitle(name), name, pins, __nodeType: CUSTOM_EVENT },
      },
      pins,
    );
    claimEvent(name);
    added.push({ id: node.id, kind: "event", name, pins });
    pasted.push({ kind: "event", id: node.id, name });
  };

  for (const entry of clipboard.events) {
    const source = structuredClone(entry.node);
    const title = eventTitleForNotice(source);
    if (!eventsAllowed) {
      skipped.push({ kind: "event", name: title, reason: "kind" });
      continue;
    }
    if (source.type === CUSTOM_EVENT) {
      const pins = Array.isArray(source.data.pins) ? (source.data.pins as GraphClassMemberPin[]) : [];
      if (isComponentEvent(source)) {
        const name = freeCustomEventName(componentCustomEventName(source), takenEvents);
        customEvent(name, pins);
        // Calls from a pasted function that target the component it came with end up here.
        const copyComponent = refs.pastedComponents.get(String(source.data.componentId))?.componentId;
        if (copyComponent) refs.pastedComponentEvents.set(`${copyComponent}\0${customEventName(source)}`, { name, pins });
        continue;
      }
      if (!entry.bound) {
        const name = freeCustomEventName(customEventName(source), takenEvents);
        customEvent(name, pins);
        const copy = added[added.length - 1]!;
        refs.pastedEventsById.set(source.id, { id: copy.id, name, classId });
        continue;
      }
      const key = eventKey(source);
      // An override names its parent's event by id: the target's parents have it, else (once, now) one of its name.
      const inheritedFrom = source.data.eventQualifier === "Inherited"
        ? inheritedEventIds.get(String(source.data.eventId)) ?? inheritedEvents.get(`${CUSTOM_EVENT}\0${customEventName(source)}`)
        : undefined;
      if (key !== undefined && presentEvents.has(key)) {
        skipped.push({ kind: "event", name: title, reason: "present" });
      } else if (source.data.eventQualifier === "Inherited" && !inheritedFrom) {
        skipped.push({ kind: "event", name: title, reason: "unavailable" });
      } else {
        if (key !== undefined) presentEvents.add(key);
        const node = placeEvent(inheritedFrom ? { ...source, data: { ...source.data, eventId: inheritedFrom.id } } : source, pins);
        pasted.push({ kind: "event", id: node.id, name: customEventName(source) });
        // An override of an inherited event calls its parent's, like one added from the Events menu.
        if (inheritedFrom) {
          callParents.push({
            id: node.id,
            eventType: node.type,
            eventName: customEventName(source),
            parentEventId: inheritedFrom.id,
            parentClassId: inheritedFrom.classId,
            pins,
          });
        }
      }
      continue;
    }
    const key = eventKey(source);
    if (
      isComponentEvent(source) ||
      !isScriptCatalogNodeAllowed(source.type, options.eventOptions) ||
      (key !== undefined && presentEvents.has(key))
    ) {
      // A native event the Class cannot have or already has, or that is bound to a component, is a
      // custom event that takes its outputs. The native event holds its own name, so its copy is the first duplicate of it.
      const base = nativeEventBaseName(source);
      customEvent(
        freeCustomEventName(base, new Set([...takenEvents, ...eventNameKeys({ name: base })])),
        nativeEventOutputPins(source),
      );
      continue;
    }
    if (key !== undefined) presentEvents.add(key);
    const node = placeEvent(source, []);
    pasted.push({ kind: "event", id: node.id, name: title });
    // Like a Begin Play added by hand: a child's event replaces its parent's unless it calls it.
    if (
      parentClassId &&
      nativeEventStubs(options.eventOptions).some((stub) => stub.eventType === source.type)
    ) {
      callParents.push({ id: node.id, eventType: node.type, parentClassId });
    }
  }

  // Event Dispatchers are the member alone, named free among the target's and its parents' dispatchers.
  const takenDispatchers = new Set([
    ...(options.graph.members ?? []),
    ...ancestors.flatMap((ancestor) => ancestor.graph.members ?? []),
  ].filter((member) => member.kind === "dispatcher").map((member) => member.name));
  for (const entry of clipboard.dispatchers ?? []) {
    if (!classAllowsMemberKind("dispatcher", options.eventOptions)) {
      skipped.push({ kind: "dispatcher", name: entry.member.name, reason: "kind" });
      continue;
    }
    const member: GraphClassMember = {
      ...structuredClone(entry.member),
      id: newId(),
      name: uniqueName(entry.member.name, takenDispatchers),
    };
    added.push(member);
    originalOf.set(member.id, entry.member.id);
    refs.pastedDispatchersById.set(entry.member.id, member);
    pasted.push({ kind: "dispatcher", id: member.id, name: member.name });
  }

  const functionGraphs: NonNullable<SerializedGraph["functionGraphs"]> = {};
  for (const fn of functions) {
    added.push(fn.member, ...fn.locals.values());
    functionGraphs[fn.member.id] = pastedFunctionGraph(fn, refs, newId);
  }

  if (pasted.length === 0) return { graph: options.graph, pasted, skipped };
  let graph: SerializedGraph = {
    ...options.graph,
    members: options.inPlace
      ? membersAfterOriginals(options.graph.members ?? [], added, originalOf)
      : [...(options.graph.members ?? []), ...added],
    nodes: [...options.graph.nodes, ...eventNodes],
    ...(functions.length > 0
      ? { functionGraphs: { ...options.graph.functionGraphs, ...functionGraphs } }
      : {}),
    ...(components.length > 0 ? { components: [...target.local, ...components] } : {}),
  };
  for (const call of callParents) {
    graph = ensureCallParentForEvent(graph, {
      eventNodeId: call.id,
      eventType: call.eventType,
      ...(call.eventName ? { eventName: call.eventName } : {}),
      ...(call.parentEventId ? { parentEventId: call.parentEventId } : {}),
      parentClassId: call.parentClassId,
      ...(call.pins ? { pins: call.pins } : {}),
    });
  }
  return { graph, pasted, skipped };
}

/** `existing` with each copy right after its original; copies of members it lacks go last, in order. */
function membersAfterOriginals(
  existing: readonly GraphClassMember[],
  added: readonly GraphClassMember[],
  originalOf: ReadonlyMap<string, string>,
): GraphClassMember[] {
  const own = new Set(existing.map((member) => member.id));
  const after = new Map<string, GraphClassMember[]>();
  const rest: GraphClassMember[] = [];
  for (const member of added) {
    const original = originalOf.get(member.id);
    if (original && own.has(original)) {
      const list = after.get(original) ?? [];
      list.push(member);
      after.set(original, list);
    } else rest.push(member);
  }
  return [...existing.flatMap((member) => [member, ...(after.get(member.id) ?? [])]), ...rest];
}

/** One sentence per reason for the members a paste left out, or null when it left out none. */
export function skippedMembersNotice(skipped: readonly SkippedClassMember[]): string | null {
  const sentences: string[] = [];
  const reasons: Array<[SkippedClassMember["reason"], (plural: boolean) => string]> = [
    ["kind", () => "can't be added to this Class."],
    ["unavailable", (plural) => `${plural ? "aren't" : "isn't"} available in this Class.`],
    ["present", (plural) => `${plural ? "are" : "is"} already in this graph.`],
    ["function", (plural) => `${plural ? "need" : "needs"} a function. Select or open one first.`],
  ];
  for (const [reason, tail] of reasons) {
    const names = skipped.filter((entry) => entry.reason === reason).map((entry) => entry.name);
    if (names.length > 0) sentences.push(`${joinNames(names)} ${tail(names.length > 1)}`);
  }
  return sentences.length > 0 ? sentences.join(" ") : null;
}
