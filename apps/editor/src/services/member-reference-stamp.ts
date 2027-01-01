/**
 * The hydrate step for member references. Graph documents store the id of every Class member a node
 * names (`variableId`, `memberId`, an inherited override's or Call Parent Event's `eventId`); the name,
 * title, pins and type stored beside it are a snapshot. Before the editor draws a node, before
 * validation and before every compile, `applyMemberReference` resolves the id (`resolveMember`) and
 * writes the member's current name, pins and type onto the node, so a rename anywhere reaches every
 * referrer without rewriting its document, and codegen keeps reading names. A reference whose id no
 * longer resolves keeps its snapshot; validation reports it.
 */
import type { GraphClassMember, GraphClassMemberPin, SerializedGraph } from "@haptic/core";
import { formatEventMemberName, formatEventTitle } from "@haptic/editor-kit";
import { isLockedEngineClassId } from "@haptic/object-model";
import { resolveMember, VARIABLE_ACCESS_TITLES, variableAccessTitle, type MemberLineage, type MemberReferenceKind } from "@haptic/scripting";
import {
  CALL_PARENT_FUNCTION_NODE_ID,
  callParentFunctionTitle,
  CREATE_EVENT_NODE_TYPE_ID,
  DISPATCHER_NODE_TYPE_IDS,
  dispatcherNodeTitle,
  type DispatcherNodeAction,
} from "@haptic/scripting-nodes";
import { stampVariableTypeOnData } from "../lib/class-member-nodes";
import { engineClassGraph, type ScriptInterfaceCatalogEntry } from "../lib/logic-graph-document";
import { ensureFunctionExecPins } from "../lib/overridable-functions";
import { applyInterfaceCallPins } from "./graph-node-refresh";
import { customEventRows, parentLookup } from "./graph-class-symbols";

/** A declaration a reference can resolve to. */
export type StampMember = {
  id: string;
  kind: MemberReferenceKind;
  name: string;
  pins?: GraphClassMemberPin[];
  /** The full declaration, for variables (their type) and functions (Pure). */
  declaration?: GraphClassMember;
};

/** What the stamp resolves against: the Class being edited or compiled, every project Class, the hierarchy. */
export type MemberStampContext = {
  classId?: string;
  otherClassGraphs?: Record<string, SerializedGraph>;
  parentOf?: (id: string) => string | null | undefined;
  /** The project's Script Interfaces: implementations and Call Interface nodes follow their functions by id. */
  scriptInterfaces?: ReadonlyArray<Omit<ScriptInterfaceCatalogEntry, "methods"> & { methods: ReadonlyArray<ScriptInterfaceCatalogEntry["methods"][number]> }>;
};

const DISPATCHER_ACTIONS: Readonly<Record<string, DispatcherNodeAction>> = Object.fromEntries(
  Object.entries(DISPATCHER_NODE_TYPE_IDS).map(([action, type]) => [type, action as DispatcherNodeAction]),
);

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function declarationsOf(graph: Partial<Pick<SerializedGraph, "members" | "nodes">>, extraNodes?: SerializedGraph["nodes"]): StampMember[] {
  const out: StampMember[] = [];
  for (const member of graph.members ?? []) {
    if (member.kind === "variable" || member.kind === "function" || member.kind === "dispatcher") {
      out.push({ id: member.id, kind: member.kind, name: member.name, pins: member.pins, declaration: member });
    }
  }
  const ids = new Set<string>();
  for (const event of customEventRows({ nodes: [...(graph.nodes ?? []), ...(extraNodes ?? [])], edges: [], members: graph.members })) {
    if (ids.has(event.id)) continue;
    ids.add(event.id);
    out.push({ id: event.id, kind: "event", name: event.name, pins: event.pins });
  }
  return out;
}

/**
 * The lineage `resolveMember` walks: the Class being hydrated reads `ownGraph` (the live document, or the function
 * slice shown with its members) and every other Class `context.otherClassGraphs`; an engine Class has no ids.
 */
export function memberStampLineage(
  ownGraph: Partial<Pick<SerializedGraph, "members" | "nodes">> | undefined,
  context: MemberStampContext,
): MemberLineage<StampMember> & { parentOf: (id: string) => string | null | undefined } {
  const parentOf = parentLookup(context.parentOf);
  const cache = new Map<string, StampMember[] | null | undefined>();
  return {
    parentOf,
    membersOf(classId) {
      if (cache.has(classId)) return cache.get(classId);
      let members: StampMember[] | null | undefined;
      // An engine base's members keep name identity, except the functions it lets Classes override, whose ids are
      // deterministic (`engine:<Class>:function:<name>`, `withEngineClassGraphs`).
      if (isLockedEngineClassId(classId)) {
        const engine = engineClassGraph(classId);
        members = engine ? declarationsOf(engine) : null;
      }
      else if (classId === context.classId && ownGraph?.members) {
        // A function slice shows its own nodes; the Class's canvas-only custom events are on its saved Event Graph.
        members = declarationsOf(ownGraph, context.otherClassGraphs?.[classId]?.nodes);
      } else {
        const graph = context.otherClassGraphs?.[classId];
        members = graph ? declarationsOf(graph) : undefined;
      }
      cache.set(classId, members);
      return members;
    },
  };
}

type StampOptions = {
  classId?: string;
  /** Compile and validation only: Call Parent Event runs the owning Class's parent, never a stored Class. */
  stampParentClass?: boolean;
};

/**
 * Writes the current name (and pins, purity or variable type) of the member a node names onto its properties. Engine
 * members (`runtime`, `propertyKey`, `engine:` ids), component bindings and nodes of other types are left alone.
 */
export function applyMemberReference(
  typeId: string,
  properties: Record<string, unknown>,
  lineage: ReturnType<typeof memberStampLineage>,
  options: StampOptions,
): void {
  const bound = stringOf(properties.classId) ?? options.classId;
  const resolve = (kind: MemberReferenceKind, id: unknown, from = bound) => {
    const result = resolveMember(lineage, from, kind, stringOf(id));
    return result.status === "resolved" ? result.member : undefined;
  };
  if (typeId in VARIABLE_ACCESS_TITLES) {
    if (properties.componentId || properties.propertyKey) return;
    const variableId = stringOf(properties.variableId);
    if (!variableId || variableId.startsWith("engine:")) return;
    // A local variable is a member of the Class that owns its function.
    const member = resolve("variable", variableId, properties.scope === "local" ? options.classId : bound);
    if (!member) return;
    properties.variableName = member.name;
    properties.title = variableAccessTitle(typeId, member.name)!;
    if (member.declaration) stampVariableTypeOnData(properties, member.declaration);
    return;
  }
  if (typeId === "functions.call") {
    if (stringOf(properties.runtime)) return;
    const member = resolve("function", properties.memberId);
    if (!member) return;
    properties.functionName = member.name;
    properties.title = member.name;
    properties.pins = member.pins ?? [];
    if (member.declaration?.pure === true) properties.pure = true;
    else delete properties.pure;
    return;
  }
  if (typeId === "flow.event.call") {
    if (stringOf(properties.componentId)) return;
    const member = resolve("event", properties.memberId);
    if (!member) return;
    properties.name = member.name;
    properties.title = `Call ${formatEventMemberName(member.name)}`;
    properties.pins = member.pins ?? [];
    return;
  }
  const action = DISPATCHER_ACTIONS[typeId];
  if (action) {
    const member = resolve("dispatcher", properties.memberId);
    if (!member) return;
    properties.name = member.name;
    properties.title = dispatcherNodeTitle(action, member.name);
    properties.pins = (member.pins ?? []).filter((pin) => pin.typeId !== "exec");
    return;
  }
  if (typeId === CREATE_EVENT_NODE_TYPE_ID) {
    const member = resolve(properties.memberKind === "function" ? "function" : "event", properties.memberId);
    if (member) properties.memberName = member.name;
    return;
  }
  const parentClassId = options.classId ? lineage.parentOf(options.classId) ?? undefined : undefined;
  if (typeId === "flow.event.custom" && properties.eventQualifier === "Inherited") {
    const member = parentClassId ? resolve("event", properties.eventId, parentClassId) : undefined;
    if (!member) return;
    properties.name = member.name;
    properties.title = formatEventTitle(member.name, "Inherited");
    // Inputs are read by name: the parent's current rows, whatever they were called when the override was added.
    properties.pins = member.pins ?? [];
    return;
  }
  if (typeId === CALL_PARENT_FUNCTION_NODE_ID) {
    // The parent of the Class that owns the graph: an override calling up never reaches itself, whatever runs it.
    if (options.stampParentClass && parentClassId) properties.parentClassId = parentClassId;
    const member = parentClassId ? resolve("function", properties.memberId, parentClassId) : undefined;
    if (!member) return;
    properties.functionName = member.name;
    properties.title = callParentFunctionTitle(member.name);
    // The override's signature: a Code parent's header lists no exec rows, which a function that is not Pure has.
    properties.pins = overridePins(member);
    if (member.declaration?.pure === true) properties.pure = true;
    else delete properties.pure;
    return;
  }
  if (typeId === "flow.event.callParent") {
    if (options.stampParentClass && parentClassId) properties.parentClassId = parentClassId;
    if (properties.eventType !== "flow.event.custom") return;
    const member = parentClassId ? resolve("event", properties.eventId, parentClassId) : undefined;
    if (!member) return;
    properties.eventName = member.name;
    properties.title = `Call ${formatEventMemberName(member.name)} Parent`;
    properties.pins = (member.pins ?? []).filter((pin) => pin.typeId !== "exec" && pin.direction !== "in");
  }
}

/** An override's rows from its declaration's, with exec rows unless it is Pure, as Add Function writes them. */
function overridePins(declaration: StampMember): GraphClassMemberPin[] {
  return declaration.declaration?.pure === true ? [...(declaration.pins ?? [])] : ensureFunctionExecPins(declaration.pins);
}

const MEMBER_REFERENCE_TYPES: ReadonlySet<string> = new Set([
  ...Object.keys(VARIABLE_ACCESS_TITLES),
  ...Object.keys(DISPATCHER_ACTIONS),
  "functions.call",
  "flow.event.call",
  "flow.event.custom",
  "flow.event.callParent",
  CALL_PARENT_FUNCTION_NODE_ID,
  "interface.call",
  CREATE_EVENT_NODE_TYPE_ID,
]);

/**
 * An override takes its name, pins and Pure flag from the parent declaration it names (`overrides.memberId`), and an
 * interface implementation its name and pins from the interface function (`implementsInterface.methodId`), keeping
 * its own exec rows; their Input and Output nodes take the pins too. One whose declaration is gone keeps what it has
 * (validation reports it). Returns `graph` itself when nothing changes.
 */
export function stampDerivedFunctions(graph: SerializedGraph, context: MemberStampContext): SerializedGraph {
  if (!graph.members?.some((member) => member.overrides || member.implementsInterface)) return graph;
  const lineage = memberStampLineage(graph, context);
  const parent = context.classId ? lineage.parentOf(context.classId) ?? undefined : undefined;
  let functionGraphs = graph.functionGraphs;
  let changed = false;
  const members = graph.members.map((member) => {
    if (member.kind !== "function") return member;
    let derived: Pick<GraphClassMember, "name" | "pins" | "pure"> | undefined;
    if (member.overrides && parent) {
      const root = resolveMember(lineage, parent, "function", member.overrides.memberId);
      if (root.status === "resolved") {
        derived = { name: root.member.name, pins: overridePins(root.member), pure: root.member.declaration?.pure };
      }
    } else if (member.implementsInterface) {
      const implemented = member.implementsInterface;
      const method = context.scriptInterfaces?.find((entry) => entry.guid === implemented.assetGuid)
        ?.methods.find((entry) => entry.id === implemented.methodId);
      if (method) {
        const exec = (member.pins ?? []).filter((pin) => pin.typeId === "exec");
        derived = { name: method.name, pins: [...exec, ...(method.pins ?? []).filter((pin) => pin.typeId !== "exec")], pure: member.pure };
      }
    }
    if (!derived) return member;
    const next: GraphClassMember = { ...member, name: derived.name, pins: derived.pins };
    if (derived.pure === true) next.pure = true;
    else delete next.pure;
    if (JSON.stringify(next) === JSON.stringify(member)) return member;
    changed = true;
    const slice = functionGraphs?.[member.id];
    if (slice) {
      const nodes = slice.nodes.map((node) => node.type === "flow.function.input" || node.type === "flow.function.output"
        ? { ...node, data: { ...node.data, pins: next.pins } }
        : node);
      functionGraphs = { ...functionGraphs, [member.id]: { ...slice, nodes } };
    }
    return next;
  });
  if (!changed) return graph;
  return { ...graph, members, ...(functionGraphs ? { functionGraphs } : {}) };
}

/** The node types `applyMemberReference` stamps a title on, so hydration shows it rather than the stored one. */
export function stampsMemberTitle(typeId: string, properties: Record<string, unknown>): boolean {
  return typeId in VARIABLE_ACCESS_TITLES || typeId in DISPATCHER_ACTIONS || typeId === CALL_PARENT_FUNCTION_NODE_ID ||
    (typeId === "flow.event.custom" && properties.eventQualifier === "Inherited");
}

/**
 * Every node of a Class document (its Event Graph and function graphs) with its member references stamped, as
 * validation and the compiler read it. Returns `graph` itself when nothing changed, so cache keys built from it stay
 * equal while no referenced member changes.
 */
export function stampMemberReferences(input: SerializedGraph, context: MemberStampContext): SerializedGraph {
  const graph = stampDerivedFunctions(input, context);
  const lineage = memberStampLineage(graph, context);
  const stampNodes = (nodes: SerializedGraph["nodes"]) => {
    let changed = false;
    const next = nodes.map((node) => {
      const data = (node.data ?? {}) as Record<string, unknown>;
      const typeId = typeof data.__nodeType === "string" ? data.__nodeType : node.type;
      if (!MEMBER_REFERENCE_TYPES.has(typeId)) return node;
      const properties = { ...data };
      if (typeId === "interface.call") {
        if (context.scriptInterfaces) applyInterfaceCallPins(properties, { scriptInterfaces: context.scriptInterfaces });
      } else {
        applyMemberReference(typeId, properties, lineage, { classId: context.classId });
      }
      if (Object.keys(properties).length === Object.keys(data).length &&
        Object.entries(properties).every(([key, value]) => value === data[key] ||
          JSON.stringify(value) === JSON.stringify(data[key]))) {
        return node;
      }
      changed = true;
      return { ...node, data: properties };
    });
    return changed ? next : nodes;
  };
  const nodes = stampNodes(graph.nodes);
  let functionGraphs = graph.functionGraphs;
  for (const [id, slice] of Object.entries(graph.functionGraphs ?? {})) {
    const stamped = stampNodes(slice.nodes);
    if (stamped !== slice.nodes) functionGraphs = { ...functionGraphs, [id]: { ...slice, nodes: stamped } };
  }
  if (nodes === graph.nodes && functionGraphs === graph.functionGraphs) return graph;
  return { ...graph, nodes, ...(functionGraphs ? { functionGraphs } : {}) };
}
