/**
 * Class lineage and the facts derived from Class graphs: the parent lookup,
 * latent functions, custom events, member symbols, known Class ids and script
 * pin compatibility. `graph-validation.ts` re-exports the public names.
 */
import type { GraphClassMemberPin, SerializedGraph } from "@haptic/core";
import { engineParentOf, formatEventMemberName, walkAncestry } from "@haptic/editor-kit";
import {
  acceptsObjectReference,
  isAssignable,
  pinTypeEquals,
  type ClassHierarchy,
  type ClassMemberSymbol,
  type NodeRegistry,
  type PinType,
  collectLatentFunctions,
  latentSourcesFromSerializedGraph,
} from "@haptic/scripting";
import {
  ENGINE_BASE_CLASS_IDS,
  ENGINE_BT_BUILTIN_CLASSES,
  ENGINE_CLASS_SCRIPT_APIS,
  ENGINE_COMPONENT_CLASS_IDS,
  documentClassParentOf,
} from "@haptic/object-model";
import { componentGraphMembersForClass } from "../lib/component-graph-members";
import { OUTPUT_DELEGATE_PIN_ID } from "@haptic/scripting-nodes";
import type { ClassRelationRule, PinCompatibilityRule } from "@haptic/graph-ui";

export function parentLookup(
  parentOf?: (id: string) => string | null | undefined,
): (id: string) => string | null | undefined {
  return (id) => {
    const embeddedParent = documentClassParentOf(id);
    if (embeddedParent) return embeddedParent;
    return parentOf?.(id) ?? engineParentOf(id);
  };
}

export function editorLatentFunctions(
  nodeRegistry: NodeRegistry,
  options?: {
    classId?: string;
    graph?: Pick<SerializedGraph, "members" | "functionGraphs">;
    otherClassGraphs?: Record<string, SerializedGraph>;
    parentOf?: (id: string) => string | null | undefined;
  },
): Set<string> {
  const sources = [
    ...latentSourcesFromSerializedGraph(
      options?.classId ?? "Object",
      options?.graph ?? {},
    ),
    ...Object.entries(options?.otherClassGraphs ?? {}).flatMap(
      ([classId, graph]) => latentSourcesFromSerializedGraph(classId, graph),
    ),
  ];
  const parentOf =
    options?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  return collectLatentFunctions(sources, nodeRegistry, parentOf);
}

export type CustomEventRow = {
  /** The custom event's id: its member's id, or the event node's when it was placed without a member. */
  id: string;
  /** The name it is stored and runs under (`storedEventName`); lists and titles show it formatted. */
  name: string;
  pins: GraphClassMemberPin[];
};

/** An event node that overrides a parent's custom event (`eventId` names the parent's), not a declaration. */
export function isInheritedEventOverrideNode(node: { type: string; data: Record<string, unknown> }): boolean {
  return node.type === "flow.event.custom" && node.data.eventQualifier === "Inherited";
}

/**
 * The name a custom event node runs under, as it is stored: the compiled entry, every Call, override, Call Parent and
 * Create Event go by this text, so no label function touches it. A node stored without a name goes by its title.
 */
export function storedEventName(data: Record<string, unknown>): string {
  if (typeof data.name === "string" && data.name.trim()) return data.name;
  return typeof data.title === "string" ? formatEventMemberName(data.title) : "";
}

/** The custom events a Class graph declares: its event members, then the custom event nodes placed without one. */
export function customEventRows(graph?: SerializedGraph): CustomEventRow[] {
  const byName = new Map<string, CustomEventRow>();
  for (const member of graph?.members ?? []) {
    if (member.kind !== "event" || !member.name?.trim()) continue;
    byName.set(member.name, {
      id: member.id,
      name: member.name,
      pins: member.pins ?? [],
    });
  }
  for (const node of graph?.nodes ?? []) {
    if (node.type !== "flow.event.custom" || isInheritedEventOverrideNode(node)) continue;
    const name = storedEventName(node.data);
    if (!name || byName.has(name)) continue;
    const pins = Array.isArray(node.data.pins)
      ? (node.data.pins as GraphClassMemberPin[])
      : [];
    byName.set(name, { id: node.id, name, pins });
  }
  return [...byName.values()];
}

/** `graph` with a member for each custom event node placed without one, so its header lists every event it declares. */
export function withPlacedCustomEventMembers<T extends SerializedGraph>(graph: T): T {
  const memberIds = new Set(graph.members?.map((member) => member.id));
  const placed = customEventRows(graph).filter((event) => !memberIds.has(event.id));
  return placed.length > 0
    ? { ...graph, members: [...(graph.members ?? []), ...placed.map((event) => ({ ...event, kind: "event" as const }))] }
    : graph;
}

export function classHierarchyFromParentOf(
  parentOf: (id: string) => string | null | undefined,
): ClassHierarchy {
  // A validation asks of every wire and member, mostly about the same few Classes.
  const ancestries = new Map<string, ReadonlySet<string>>();
  return {
    isSubclassOf(childClassId, parentClassId) {
      if (childClassId === parentClassId) return true;
      let ancestry = ancestries.get(childClassId);
      if (!ancestry) ancestries.set(childClassId, ancestry = new Set(walkAncestry(childClassId, parentOf)));
      return ancestry.has(parentClassId);
    },
  };
}

/**
 * `symbols` without repeats. A member id is unique within its Class alone: every Code class's `open` method is
 * `code:open`. A component's variable is one member in the Class that has the component and in each child.
 */
export function uniqueMemberSymbols(symbols: readonly ClassMemberSymbol[]): ClassMemberSymbol[] {
  const seen = new Set<string>();
  return symbols.filter(({ classId, componentId, id }) => {
    const key = componentId ? id : `${classId}\n${id}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

export function classMemberSymbolsFromGraphs(
  graphs: Record<string, SerializedGraph>,
  options?: { parentOf?: (id: string) => string | null | undefined },
): ClassMemberSymbol[] {
  const symbols: ClassMemberSymbol[] = [];
  for (const [classId, graph] of Object.entries(graphs)) {
    for (const member of graph.members ?? []) {
      if (member.kind === "interface") continue;
      const name = member.name;
      if (!name) continue;
      const symbol: ClassMemberSymbol = {
        id: member.id,
        name,
        kind: member.kind,
        classId,
      };
      if (member.functionId) symbol.functionId = member.functionId;
      if (member.typeId) symbol.typeId = member.typeId;
      if (member.typeClassId) symbol.typeClassId = member.typeClassId;
      if (member.container === "array" || member.container === "map") {
        symbol.container = member.container;
      }
      if (member.keyTypeId) symbol.keyTypeId = member.keyTypeId;
      if (member.keyTypeClassId) symbol.keyTypeClassId = member.keyTypeClassId;
      if (member.signature) symbol.signature = member.signature;
      // Create Event and copied Delegate signatures read event and dispatcher inputs.
      if ((member.kind === "event" || member.kind === "dispatcher") && member.pins) symbol.pins = member.pins;
      if (member.kind === "function") {
        if (member.pins) symbol.pins = member.pins;
        if (member.implementsInterface) {
          symbol.implementsInterface = member.implementsInterface;
        }
        if (member.overrides) symbol.overrides = member.overrides;
        if (member.runtime) symbol.runtime = member.runtime;
        if (member.pure === true) symbol.pure = true;
      }
      if (member.componentId) symbol.componentId = member.componentId;
      if (member.propertyKey) symbol.propertyKey = member.propertyKey;
      symbols.push(symbol);
    }
    // Add Node's Event Custom places a canvas node without a member; Calls to
    // it resolve through these symbols.
    const declaredEvents = new Set(
      (graph.members ?? [])
        .filter((member) => member.kind === "event")
        .map((member) => member.name),
    );
    for (const event of customEventRows(graph)) {
      if (declaredEvents.has(event.name)) continue;
      symbols.push({
        id: event.id,
        kind: "event",
        name: event.name,
        classId,
        pins: event.pins,
      });
    }
    for (const member of componentGraphMembersForClass({
      graph,
      classId,
      parentOf: options?.parentOf,
      parentGraphs: graphs,
    })) {
      symbols.push({
        id: member.id,
        name: member.name,
        kind: "variable",
        classId,
        typeId: member.typeId,
        typeClassId: member.typeClassId,
        componentId: member.componentId,
      });
    }
  }
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    for (const dispatcher of api.dispatchers ?? []) {
      symbols.push({
        id: `engine:${api.classId}:dispatcher:${dispatcher.name}`,
        name: dispatcher.name,
        kind: "dispatcher",
        classId: api.classId,
        pins: dispatcher.pins.map((pin) => ({ ...pin })),
        nameKeyed: true,
      });
    }
    for (const variable of api.variables ?? []) {
      symbols.push({
        id: `engine:${api.classId}:var:${variable.propertyKey}`,
        name: variable.name,
        kind: "variable",
        classId: api.classId,
        typeId: variable.typeId,
        typeClassId: variable.typeClassId,
        propertyKey: variable.propertyKey,
        container: variable.container,
        ...(variable.getOnly ? { getOnly: true } : {}),
        nameKeyed: true,
      });
    }
    for (const fn of api.functions ?? []) {
      symbols.push({
        id: `engine:${api.classId}:fn:${fn.runtime}`,
        name: fn.name,
        kind: "function",
        classId: api.classId,
        runtime: fn.runtime,
        nameKeyed: true,
        pins: fn.pins.map((pin) => ({
          ...(pin.container ? { container: pin.container } : {}),
          name: pin.name,
          typeId: pin.typeId,
          direction: pin.direction,
          ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
          ...(pin.container ? { container: pin.container } : {}),
          ...(pin.emptyIsValue ? { emptyIsValue: true } : {}),
        })),
      });
    }
  }
  return symbols;
}

export function knownClassIdSet(
  parentOf: (id: string) => string | null | undefined,
  classIds: readonly string[],
): Set<string> {
  const ids = new Set<string>([
    ...ENGINE_BASE_CLASS_IDS,
    ...ENGINE_COMPONENT_CLASS_IDS,
    ...ENGINE_BT_BUILTIN_CLASSES.map((entry) => entry.id),
  ]);
  for (const id of classIds) {
    ids.add(id);
    for (const ancestor of walkAncestry(id, parentOf)) ids.add(ancestor);
  }
  return ids;
}

/**
 * A custom event that takes nothing yet adopts the signature of the delegate
 * input its Output Delegate is wired to (as in Unreal), so it connects to any.
 */
function adoptsDelegateSignature(
  outgoing: { id: string; type: { kind: string; [key: string]: unknown } },
  incoming: { type: { kind: string } },
): boolean {
  return (
    outgoing.id === OUTPUT_DELEGATE_PIN_ID &&
    outgoing.type.kind === "delegate" &&
    incoming.type.kind === "delegate" &&
    Array.isArray(outgoing.type.inputs) &&
    outgoing.type.inputs.length === 0
  );
}

/**
 * An input that lists `accepts` (a numeric operator's operand) also takes a wire of exactly one of
 * those types; the editor then retypes the pin to it, so validation sees a matching wire. An object
 * entry (a component Target's default actor) takes that class and its subclasses as they are.
 */
function acceptedForRetype(
  outgoing: { type: { kind: string } },
  incoming: { accepts?: ReadonlyArray<{ kind: string }> },
  hierarchy?: ClassHierarchy,
): boolean {
  return incoming.accepts?.some((type) => pinTypeEquals(outgoing.type as PinType, type as PinType)) === true ||
    acceptsObjectReference(outgoing.type as PinType, incoming.accepts as PinType[] | undefined, { hierarchy });
}

/**
 * An output that lists `produces` (an untyped numeric operator's Out) also wires into an input of
 * exactly one of those types; the editor then retypes the node so its output has that type.
 */
function producedForRetype(
  outgoing: { produces?: ReadonlyArray<{ kind: string }> },
  incoming: { type: { kind: string } },
): boolean {
  return outgoing.produces?.some((type) => pinTypeEquals(type as PinType, incoming.type as PinType)) === true;
}

/**
 * Add Node's Cast to rule (dragged class, cast class): related when one is the
 * other or inherits from it (up or down the hierarchy, never a sibling). A
 * dragged `Object` reaches every class; graph-ui never lists Cast to Object.
 */
export function scriptClassesRelated(hierarchy: ClassHierarchy): ClassRelationRule {
  return (dragged, cast) =>
    dragged === "Object" ||
    hierarchy.isSubclassOf(dragged, cast) ||
    hierarchy.isSubclassOf(cast, dragged);
}

/** Whether a variable of type `variable` fits a reference input of type `input`: equal, a wildcard standing for any part. */
function referenceTypeFits(variable: PinType, input: PinType): boolean {
  if (input.kind === "resolvingWildcard") return true;
  if (input.kind === "array" && variable.kind === "array") return referenceTypeFits(variable.element, input.element);
  if (input.kind === "map" && variable.kind === "map") {
    return referenceTypeFits(variable.key, input.key) && referenceTypeFits(variable.value, input.value);
  }
  return pinTypeEquals(variable, input);
}

export function scriptPinCompatibility(
  hierarchy?: ClassHierarchy,
): PinCompatibilityRule {
  return (outgoing, incoming) =>
    adoptsDelegateSignature(outgoing, incoming) ||
    acceptedForRetype(outgoing, incoming, hierarchy) ||
    (incoming.reference !== "required" && producedForRetype(outgoing, incoming)) ||
    // A reference input takes a writable variable of its exact type; a wildcard one (Set By-Ref Var) takes any, and
    // one that holds a wildcard (an Array node's Target Array) any variable of its shape (an Array of anything).
    // A Reroute knot's output (`anyKind`) passes on whatever feeds it, which the rule cannot see: validation
    // reads the wire through the knot and reports `pin.invalid_reference` when that source is not writable.
    ((incoming.reference !== "required" || ((outgoing.reference === "writable" || outgoing.anyKind === true) &&
      referenceTypeFits(outgoing.type as PinType, incoming.type as PinType))) &&
    isAssignable(outgoing.type as PinType, incoming.type as PinType, {
      hierarchy,
    }));
}
