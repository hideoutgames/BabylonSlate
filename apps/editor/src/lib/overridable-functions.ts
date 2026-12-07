import type {
  GraphClassMember,
  GraphClassMemberPin,
  SerializedGraph,
} from "@haptic/core";
import { engineParentOf, formatEventMemberName, formatEventTitle, walkAncestry } from "@haptic/editor-kit";
import { TICKABLE_OBJECT_INTERFACE_GUID, TICKABLE_OBJECT_INTERFACE_NAME, engineScriptEventsFor } from "@haptic/object-model";
import { ensureEventNodeOnGraph, nodeComponentId } from "./class-event-nodes";
import {
  DEFAULT_FUNCTION_PINS,
  nativeEventStubs,
} from "./class-members";
import {
  componentGraphMembers,
  mergedPrefabViewsForGraph,
} from "./component-graph-members";

type OverridableFunctionKind = "interface" | "function";

type OverridableFunctionRow = {
  id: string;
  kind: OverridableFunctionKind;
  name: string;
  description: string;
  overwritten: boolean;
  pins: GraphClassMemberPin[];
  /** An override of a Pure function is Pure. */
  pure?: boolean;
  implementsInterface?: { assetGuid: string; methodName: string };
  overrides?: { classId: string; name: string };
};

type ScriptInterfaceCatalogEntry = {
  guid: string;
  name: string;
  methods: Array<{ name: string; pins?: GraphClassMemberPin[] }>;
};

function parentLookup(
  parentOf?: (id: string) => string | null | undefined,
): (id: string) => string | null | undefined {
  return parentOf ?? ((id: string) => engineParentOf(id) ?? null);
}

function localFunctionNames(graph?: SerializedGraph): Set<string> {
  const names = new Set<string>();
  for (const member of graph?.members ?? []) {
    if (member.kind === "function" && member.name) names.add(member.name);
  }
  return names;
}

/** `guid:method` for each interface method a local function implements. */
function localInterfaceImplementations(graph?: SerializedGraph): Set<string> {
  const keys = new Set<string>();
  for (const member of graph?.members ?? []) {
    const implemented = member.kind === "function" ? member.implementsInterface : undefined;
    if (implemented) keys.add(`${implemented.assetGuid}:${implemented.methodName}`);
  }
  return keys;
}

function interfaceMembersFromGraphs(
  classId: string | undefined,
  graph: SerializedGraph | undefined,
  parentGraphs: Record<string, SerializedGraph> | undefined,
  parentOf: (id: string) => string | null | undefined,
): GraphClassMember[] {
  const members: GraphClassMember[] = [];
  const seen = new Set<string>();
  const push = (list: GraphClassMember[] | undefined) => {
    for (const member of list ?? []) {
      if (member.kind !== "interface" || !member.assetGuid) continue;
      if (seen.has(member.assetGuid)) continue;
      seen.add(member.assetGuid);
      members.push(member);
    }
  };
  push(graph?.members);
  if (!classId) return members;
  for (const ancestor of walkAncestry(classId, parentOf)) {
    if (ancestor === classId) continue;
    push(parentGraphs?.[ancestor]?.members);
  }
  return members;
}

function ensureFunctionExecPins(
  pins: GraphClassMemberPin[] | undefined,
): GraphClassMemberPin[] {
  const list = pins ?? [];
  if (list.some((pin) => pin.typeId === "exec")) return list;
  return [...DEFAULT_FUNCTION_PINS, ...list];
}

export function collectOverridableFunctionRows(options: {
  graph?: SerializedGraph;
  classId?: string;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
  scriptInterfaces?: readonly ScriptInterfaceCatalogEntry[];
}): OverridableFunctionRow[] {
  const parentOf = parentLookup(options.parentOf);
  // A same-named local function replaces a parent function at runtime, but an
  // interface method is only implemented by a function declaring it.
  const taken = localFunctionNames(options.graph);
  const implemented = localInterfaceImplementations(options.graph);
  const rows: OverridableFunctionRow[] = [];
  const seen = new Set<string>();

  const interfaces = interfaceMembersFromGraphs(
    options.classId,
    options.graph,
    options.parentGraphs,
    parentOf,
  );
  const catalog = new Map(
    (options.scriptInterfaces ?? []).map((entry) => [entry.guid, entry]),
  );
  for (const member of interfaces) {
    const guid = member.assetGuid ?? "";
    const iface = catalog.get(guid);
    if (!iface) continue;
    for (const method of iface.methods) {
      if (!method.name) continue;
      const id = `interface:${guid}:${method.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push({
        id,
        kind: "interface",
        name: method.name,
        description: `Interface · ${iface.name}`,
        overwritten: implemented.has(`${guid}:${method.name}`),
        pins: ensureFunctionExecPins(method.pins),
        implementsInterface: { assetGuid: guid, methodName: method.name },
      });
    }
  }

  if (options.classId) {
    for (const ancestor of walkAncestry(options.classId, parentOf)) {
      if (ancestor === options.classId) continue;
      const graph = options.parentGraphs?.[ancestor];
      for (const member of graph?.members ?? []) {
        if (member.kind !== "function" || !member.name) continue;
        if (member.overridable !== true) continue;
        const id = `function:${ancestor}:${member.name}`;
        if (seen.has(id)) continue;
        seen.add(id);
        rows.push({
          id,
          kind: "function",
          name: member.name,
          description: `Parent · ${ancestor}`,
          overwritten: taken.has(member.name),
          // A Pure parent may have no exec pins; its override keeps the same signature.
          pins: member.pure === true ? member.pins ?? [] : ensureFunctionExecPins(member.pins),
          ...(member.pure === true ? { pure: true } : {}),
          overrides: { classId: ancestor, name: member.name },
        });
      }
    }
  }

  return rows;
}

export function collectImplementedInterfaceContexts(options: {
  graph?: SerializedGraph;
  classId?: string;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
  scriptInterfaces?: readonly ScriptInterfaceCatalogEntry[];
}): Array<{
  guid: string;
  name: string;
  methods: Array<{
    name: string;
    pins: GraphClassMemberPin[];
  }>;
}> {
  const parentOf = parentLookup(options.parentOf);
  const catalog = new Map(
    (options.scriptInterfaces ?? []).map((entry) => [entry.guid, entry]),
  );
  const members = interfaceMembersFromGraphs(
    options.classId,
    options.graph,
    options.parentGraphs,
    parentOf,
  );
  const contexts = [];
  for (const member of members) {
    const guid = member.assetGuid ?? "";
    // The engine's Tickable Object has no functions to implement.
    if (guid === TICKABLE_OBJECT_INTERFACE_GUID) {
      contexts.push({ guid, name: TICKABLE_OBJECT_INTERFACE_NAME, methods: [] });
      continue;
    }
    const iface = catalog.get(guid);
    if (!iface) continue;
    contexts.push({
      guid,
      name: iface.name,
      methods: iface.methods.map((method) => ({
        name: method.name,
        pins: method.pins ?? [],
      })),
    });
  }
  return contexts;
}

export function collectParentFunctionSignatures(options: {
  classId?: string;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
}): Array<{
  classId: string;
  name: string;
  pins: GraphClassMemberPin[];
  pure?: boolean;
}> {
  const parentOf = parentLookup(options.parentOf);
  const rows: Array<{ classId: string; name: string; pins: GraphClassMemberPin[]; pure?: boolean }> = [];
  if (!options.classId) return rows;
  for (const ancestor of walkAncestry(options.classId, parentOf)) {
    if (ancestor === options.classId) continue;
    for (const member of options.parentGraphs?.[ancestor]?.members ?? []) {
      if (member.kind !== "function" || !member.name) continue;
      rows.push({
        classId: ancestor,
        name: member.name,
        pins: member.pins ?? [],
        ...(member.pure === true ? { pure: true } : {}),
      });
    }
  }
  return rows;
}

export type OverridableEventKind = "native" | "parent" | "component";

export type OverridableEventRow = {
  id: string;
  kind: OverridableEventKind;
  name: string;
  description: string;
  overwritten: boolean;
  eventType: string;
  pins: GraphClassMemberPin[];
  parentClassId?: string;
  componentId?: string;
  eventQualifier?: string;
};

function localCustomEventNames(graph?: SerializedGraph): Set<string> {
  const names = new Set<string>();
  for (const node of graph?.nodes ?? []) {
    if (node.type !== "flow.event.custom") continue;
    const raw =
      typeof node.data.name === "string"
        ? node.data.name
        : typeof node.data.title === "string"
          ? node.data.title
          : "";
    const name = formatEventMemberName(raw);
    if (name) names.add(name);
  }
  for (const member of graph?.members ?? []) {
    if (member.kind !== "event") continue;
    const name = formatEventMemberName(member.name);
    if (name) names.add(name);
  }
  return names;
}

function localNativeEventTypes(graph?: SerializedGraph): Set<string> {
  const types = new Set<string>();
  for (const node of graph?.nodes ?? []) {
    if (!node.type.startsWith("flow.event.")) continue;
    if (node.type === "flow.event.custom") continue;
    types.add(node.type);
  }
  return types;
}

/** Custom events a graph declares, as members or event nodes, with their data output pins. */
export function customEventsFromGraph(
  graph: SerializedGraph | undefined,
): Array<{ name: string; pins: GraphClassMemberPin[] }> {
  const rows: Array<{ name: string; pins: GraphClassMemberPin[] }> = [];
  const seen = new Set<string>();
  const push = (name: string, pins: GraphClassMemberPin[] | undefined) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    rows.push({
      name,
      pins: (pins ?? []).filter(
        (pin) => pin.typeId !== "exec" && pin.direction !== "in",
      ),
    });
  };
  for (const member of graph?.members ?? []) {
    if (member.kind !== "event") continue;
    push(formatEventMemberName(member.name), member.pins);
  }
  for (const node of graph?.nodes ?? []) {
    if (node.type !== "flow.event.custom") continue;
    const raw =
      typeof node.data.name === "string"
        ? node.data.name
        : typeof node.data.title === "string"
          ? node.data.title
          : "";
    const pins = Array.isArray(node.data.pins)
      ? (node.data.pins as GraphClassMemberPin[])
      : [];
    push(formatEventMemberName(raw), pins);
  }
  return rows;
}

function eventBindingNode(
  graph: SerializedGraph | undefined,
  eventType: string,
  componentId = "",
  customName?: string,
): SerializedGraph["nodes"][number] | undefined {
  for (const node of graph?.nodes ?? []) {
    if (node.type !== eventType) continue;
    if (nodeComponentId(node) !== componentId) continue;
    if (eventType === "flow.event.custom" && customName) {
      const raw =
        typeof node.data.name === "string"
          ? node.data.name
          : typeof node.data.title === "string"
            ? node.data.title
            : "";
      if (formatEventMemberName(raw) !== customName) continue;
    }
    return node;
  }
  return undefined;
}

function graphHasEventBinding(
  graph: SerializedGraph | undefined,
  eventType: string,
  componentId = "",
  customName?: string,
): boolean {
  return eventBindingNode(graph, eventType, componentId, customName) !== undefined;
}

/** The events a component of the Class can implement in its graph: the engine's for its class, then a scripted component's own. */
export function componentEventRows(rows: readonly OverridableEventRow[], componentId: string): OverridableEventRow[] {
  return rows.filter((row) => row.kind === "component" && row.componentId === componentId);
}

/**
 * Implements a component's event on the graph, or finds the node that already does. Returns the graph (the same one
 * when the event was implemented) and the event node's id.
 */
export function implementComponentEvent(
  graph: SerializedGraph,
  row: OverridableEventRow,
): { graph: SerializedGraph; nodeId: string | undefined } {
  const customName = row.eventType === "flow.event.custom" ? row.name : undefined;
  const existing = eventBindingNode(graph, row.eventType, row.componentId, customName);
  if (existing) return { graph, nodeId: existing.id };
  const next = ensureEventNodeOnGraph(graph, row.eventType, {
    name: customName,
    pins: row.pins,
    componentId: row.componentId,
    eventQualifier: row.eventQualifier,
  });
  return { graph: next, nodeId: eventBindingNode(next, row.eventType, row.componentId, customName)?.id };
}

export function collectOverridableEventRows(options: {
  graph?: SerializedGraph;
  classId?: string;
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
  assetType?: string | null;
}): OverridableEventRow[] {
  const takenNative = localNativeEventTypes(options.graph);
  const takenCustom = localCustomEventNames(options.graph);
  const rows: OverridableEventRow[] = [];
  const seen = new Set<string>();

  const native = [
    ...nativeEventStubs({
      parentClass: options.parentClass,
      parentOf: options.parentOf,
      assetType: options.assetType,
      graph: options.graph,
      parentGraphs: options.parentGraphs,
    }),
  ];
  for (const stub of native) {
    const id = `native:${stub.eventType}`;
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({
      id,
      kind: "native",
      name: stub.name,
      description: "Native",
      overwritten: takenNative.has(stub.eventType),
      eventType: stub.eventType,
      pins: [],
    });
  }

  const members = componentGraphMembers({
    components: mergedPrefabViewsForGraph({
      graph: options.graph,
      classId: options.classId,
      parentClass: options.parentClass,
      parentOf: options.parentOf,
      parentGraphs: options.parentGraphs,
    }),
  });
  for (const member of members) {
    const classId = member.typeClassId ?? "";
    for (const event of engineScriptEventsFor(classId)) {
      const id = `component:${member.componentId}:${event.eventType}`;
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push({
        id,
        kind: "component",
        name: formatEventTitle(event.name),
        description: `Component · ${member.name}`,
        overwritten: graphHasEventBinding(
          options.graph,
          event.eventType,
          member.componentId,
        ),
        eventType: event.eventType,
        pins: [],
        componentId: member.componentId,
        eventQualifier: member.name,
      });
    }
    const componentGraph = options.parentGraphs?.[classId];
    for (const event of customEventsFromGraph(componentGraph)) {
      const id = `component:${member.componentId}:custom:${event.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push({
        id,
        kind: "component",
        name: event.name,
        description: `Component · ${member.name}`,
        overwritten: graphHasEventBinding(
          options.graph,
          "flow.event.custom",
          member.componentId,
          event.name,
        ),
        eventType: "flow.event.custom",
        pins: event.pins,
        componentId: member.componentId,
        eventQualifier: member.name,
      });
    }
  }

  const parentOf = parentLookup(options.parentOf);
  if (options.classId || options.parentClass) {
    const start = options.parentClass ?? options.classId;
    for (const ancestor of walkAncestry(start ?? "", parentOf)) {
      if (ancestor === options.classId) continue;
      const graph = options.parentGraphs?.[ancestor];
      for (const event of customEventsFromGraph(graph)) {
        const id = `parent:${ancestor}:${event.name}`;
        if (seen.has(id) || seen.has(`custom:${event.name}`)) continue;
        seen.add(id);
        seen.add(`custom:${event.name}`);
        rows.push({
          id,
          kind: "parent",
          name: event.name,
          description: `Parent · ${ancestor}`,
          overwritten: takenCustom.has(event.name),
          eventType: "flow.event.custom",
          pins: event.pins,
          parentClassId: ancestor,
          eventQualifier: "Inherited",
        });
      }
    }
  }

  return rows;
}

/** Custom event body names declared on parent ancestry graphs. */
export function collectParentEventNames(options: {
  classId?: string;
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
}): Set<string> {
  const names = new Set<string>();
  const parentOf = parentLookup(options.parentOf);
  const start = options.parentClass ?? options.classId;
  if (!start) return names;
  for (const ancestor of walkAncestry(start, parentOf)) {
    if (ancestor === options.classId) continue;
    for (const event of customEventsFromGraph(
      options.parentGraphs?.[ancestor],
    )) {
      names.add(event.name);
    }
  }
  return names;
}
