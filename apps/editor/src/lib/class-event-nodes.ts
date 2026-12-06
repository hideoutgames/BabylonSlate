import type { GraphClassMemberPin, SerializedGraph } from "@haptic/core";
import {
  engineParentOf,
  formatEventMemberName,
  formatEventTitle,
} from "@haptic/editor-kit";
import { estimateGraphNodeSize } from "@haptic/graph-ui";
import { flowNodes } from "@haptic/scripting-nodes";
import { NATIVE_EVENT_TITLES, nativeEventStubs, type ClassEventOptions } from "./class-event-catalog";
import { nextId } from "./class-member-nodes";
import { hasParentScript } from "./engine-class-ids";

/** Left edge of the event column a Class graph seeds its events into. */
export const EVENT_COLUMN_X = 80;
/** Clear space between an event and its Parent call, and between event rows. */
const EVENT_ROW_GAP_X = 80;
const EVENT_ROW_GAP_Y = 40;

/**
 * A node's estimated height: its stored pins, or for an unhydrated event or
 * Parent call one exec row plus a row per data pin.
 */
function estimatedNodeHeight(node: SerializedGraph["nodes"][number]): number {
  const stored = node.data.__pins;
  if (Array.isArray(stored)) return estimateGraphNodeSize(stored as Array<{ direction?: string }>).height;
  const dataPins = Array.isArray(node.data.pins) ? node.data.pins.length : 0;
  return estimateGraphNodeSize(Array.from({ length: 1 + dataPins }, () => ({ direction: "out" }))).height;
}

/** Top of a new event row: below every node already on the graph, so nothing overlaps. */
export function nextEventRowY(graph: SerializedGraph): number {
  if (graph.nodes.length === 0) return EVENT_COLUMN_X;
  const bottom = Math.max(...graph.nodes.map((node) => node.position.y + estimatedNodeHeight(node)));
  return bottom + EVENT_ROW_GAP_Y;
}

/** A Parent call sits one node width plus a gap to the right of its event. */
function callParentPosition(eventPosition: { x: number; y: number }): { x: number; y: number } {
  return { x: eventPosition.x + estimateGraphNodeSize().width + EVENT_ROW_GAP_X, y: eventPosition.y };
}

/** The component a graph node is bound to, or "" for the Class itself. */
export function nodeComponentId(
  node: SerializedGraph["nodes"][number],
): string {
  return typeof node.data.componentId === "string" ? node.data.componentId : "";
}

export function ensureEventNodeOnGraph(
  graph: SerializedGraph,
  eventType: string,
  extras?: {
    name?: string;
    title?: string;
    idFactory?: () => string;
    parentClassId?: string | null;
    pins?: GraphClassMemberPin[];
    componentId?: string;
    eventQualifier?: string;
  },
): SerializedGraph {
  const wantedComponentId = extras?.componentId ?? "";
  const existing = graph.nodes.find((node) => {
    if (node.type !== eventType) return false;
    if (nodeComponentId(node) !== wantedComponentId) return false;
    if (eventType !== "flow.event.custom") return true;
    const named = node.data.name;
    return extras?.name ? named === extras.name : true;
  });
  let next = graph;
  let eventId = existing?.id;
  if (!existing) {
    const id = nextId(extras?.idFactory);
    eventId = id;
    const title = formatEventTitle(
      extras?.title ??
        extras?.name ??
        NATIVE_EVENT_TITLES[eventType] ??
        eventType,
      extras?.eventQualifier,
    );
    const pins = extras?.pins;
    next = {
      ...next,
      nodes: [
        ...next.nodes,
        {
          id,
          type: eventType,
          position: { x: EVENT_COLUMN_X, y: nextEventRowY(next) },
          data: {
            title,
            ...(extras?.name ? { name: extras.name } : {}),
            ...(pins ? { pins } : {}),
            ...(wantedComponentId ? { componentId: wantedComponentId } : {}),
            ...(extras?.eventQualifier
              ? { eventQualifier: extras.eventQualifier }
              : {}),
            __nodeType: eventType,
          },
        },
      ],
    };
  }
  const parentClassId = extras?.parentClassId?.trim();
  if (!eventId || !parentClassId) return next;
  return ensureCallParentForEvent(next, {
    eventNodeId: eventId,
    eventType,
    eventName: extras?.name,
    parentClassId,
    pins: extras?.pins ?? eventDataPinsFromNode(next, eventId),
    idFactory: extras?.idFactory,
  });
}

/** Data output pins stored on an event node (custom Outputs or catalog). */
function eventDataPinsFromNode(
  graph: SerializedGraph,
  eventNodeId: string,
): GraphClassMemberPin[] {
  const node = graph.nodes.find((entry) => entry.id === eventNodeId);
  if (!node) return [];
  if (Array.isArray(node.data.pins)) {
    return (node.data.pins as GraphClassMemberPin[]).filter(
      (pin) => pin.direction !== "in" && pin.typeId !== "exec",
    );
  }
  return [];
}

function callParentNodeId(
  eventType: string,
  eventName?: string,
): string {
  if (eventType === "flow.event.custom") {
    const slug = formatEventMemberName(eventName ?? "Custom")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return `call-parent-custom-${slug || "event"}`;
  }
  return `call-parent-${eventType.replace(/\./g, "-")}`;
}

function callParentDisplayTitle(
  eventType: string,
  eventName?: string,
): string {
  if (eventType === "flow.event.custom") {
    const body = formatEventMemberName(eventName ?? "Event");
    return `Call ${body || "Event"} Parent`;
  }
  const titled = NATIVE_EVENT_TITLES[eventType];
  const body = titled
    ? formatEventMemberName(titled)
    : formatEventMemberName(
        eventType.startsWith("flow.event.")
          ? eventType.slice("flow.event.".length)
          : eventType,
      );
  return `Call ${body || "Event"} Parent`;
}

/** The event's Call Parent node on the graph: its deterministic id, or any Call Parent of the same event. */
function findCallParentNode(
  graph: SerializedGraph,
  eventType: string,
  eventName?: string,
): SerializedGraph["nodes"][number] | undefined {
  const callId = callParentNodeId(eventType, eventName);
  return graph.nodes.find(
    (node) =>
      node.id === callId ||
      (node.type === "flow.event.callParent" &&
        node.data.eventType === eventType &&
        (eventType !== "flow.event.custom" ||
          formatEventMemberName(String(node.data.eventName ?? "")) ===
            formatEventMemberName(eventName ?? ""))),
  );
}

/**
 * Insert Call Parent for an event if missing, and default-wire Event → Call Parent
 * when neither side already has conflicting exec/data edges for those pins. A
 * parent without a script (`hasParentScript`) leaves the graph unchanged.
 */
export function ensureCallParentForEvent(
  graph: SerializedGraph,
  options: {
    eventNodeId: string;
    eventType: string;
    eventName?: string;
    parentClassId: string;
    pins?: GraphClassMemberPin[];
    idFactory?: () => string;
  },
): SerializedGraph {
  const parentClassId = options.parentClassId.trim();
  // Only a parent Class has a script to call: never an engine class, nor the Scene or Scene Layer an embedded script runs as.
  if (!hasParentScript(parentClassId)) return graph;
  const eventNode = graph.nodes.find((node) => node.id === options.eventNodeId);
  if (!eventNode) return graph;

  const callId = callParentNodeId(options.eventType, options.eventName);
  const existingCall = findCallParentNode(graph, options.eventType, options.eventName);
  const pins = (options.pins ?? eventDataPinsFromNode(graph, options.eventNodeId)).filter(
    (pin) => pin.typeId !== "exec" && pin.direction !== "in",
  );
  let next = graph;
  if (!existingCall) {
    next = {
      ...next,
      nodes: [
        ...next.nodes,
        {
          id: callId,
          type: "flow.event.callParent",
          position: callParentPosition(eventNode.position),
          data: {
            title: callParentDisplayTitle(options.eventType, options.eventName),
            eventType: options.eventType,
            eventName:
              options.eventType === "flow.event.custom"
                ? formatEventMemberName(options.eventName ?? "Event")
                : formatEventMemberName(
                    NATIVE_EVENT_TITLES[options.eventType] ?? options.eventType,
                  ),
            parentClassId,
            pins,
            __nodeType: "flow.event.callParent",
          },
        },
      ],
    };
  }
  const callNodeId = existingCall?.id ?? callId;
  const edges = [...(next.edges ?? [])];
  const hasExecOut = edges.some(
    (edge) =>
      edge.source === options.eventNodeId &&
      (edge.sourceHandle === "execOut" || edge.sourceHandle === "then"),
  );
  const hasExecIn = edges.some(
    (edge) =>
      edge.target === callNodeId &&
      (edge.targetHandle === "execIn" || edge.targetHandle === "exec"),
  );
  if (!hasExecOut && !hasExecIn) {
    edges.push({
      id: `e:${options.eventNodeId}:execOut:${callNodeId}:execIn`,
      source: options.eventNodeId,
      target: callNodeId,
      sourceHandle: "execOut",
      targetHandle: "execIn",
    });
  }
  for (const pinId of callParentArgPinIds(next, options.eventNodeId, callNodeId)) {
    const hasDataOut = edges.some(
      (edge) =>
        edge.source === options.eventNodeId && edge.sourceHandle === pinId,
    );
    const hasDataIn = edges.some(
      (edge) => edge.target === callNodeId && edge.targetHandle === pinId,
    );
    if (hasDataOut || hasDataIn) continue;
    edges.push({
      id: `e:${options.eventNodeId}:${pinId}:${callNodeId}:${pinId}`,
      source: options.eventNodeId,
      target: callNodeId,
      sourceHandle: pinId,
      targetHandle: pinId,
    });
  }
  return { ...next, edges };
}

/**
 * Pin ids an event output and its Call Parent argument share: a catalog
 * event's own output ids, or a custom event's signature pin ids. Only ids the
 * event node also outputs are wired.
 */
function callParentArgPinIds(
  graph: SerializedGraph,
  eventNodeId: string,
  callNodeId: string,
): string[] {
  const dataPinIds = (
    node: SerializedGraph["nodes"][number] | undefined,
    direction: "in" | "out",
  ): string[] | null => {
    const def = node && flowNodes.find((entry) => entry.id === node.type);
    if (!def) return null;
    return def.pins(node.data)
      .filter((pin) => pin.kind === "data" && pin.direction === direction)
      .map((pin) => pin.id);
  };
  const callIds = dataPinIds(graph.nodes.find((node) => node.id === callNodeId), "in") ?? [];
  const eventIds = dataPinIds(graph.nodes.find((node) => node.id === eventNodeId), "out");
  return eventIds ? callIds.filter((id) => eventIds.includes(id)) : callIds;
}

/** Inherited custom events from parent graphs (ancestor-first). */
export function inheritedCustomEventSeeds(
  options?: ClassEventOptions,
): Array<{ name: string; pins: GraphClassMemberPin[] }> {
  if (!options?.parentGraphs) return [];
  const parentOf =
    options.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  const chain: string[] = [];
  let current = options.parentClass ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = parentOf(current) ?? null;
  }
  const rows: Array<{ name: string; pins: GraphClassMemberPin[] }> = [];
  const seenNames = new Set<string>();
  for (const className of chain) {
    const parentGraph = options.parentGraphs[className];
    if (!parentGraph) continue;
    for (const member of parentGraph.members ?? []) {
      if (member.kind !== "event") continue;
      const name = formatEventMemberName(member.name);
      if (!name || seenNames.has(name)) continue;
      seenNames.add(name);
      rows.push({
        name,
        pins: (member.pins ?? []).filter(
          (pin) => pin.typeId !== "exec" && pin.direction !== "in",
        ),
      });
    }
    for (const node of parentGraph.nodes) {
      if (node.type !== "flow.event.custom") continue;
      const raw =
        typeof node.data.name === "string"
          ? node.data.name
          : typeof node.data.title === "string"
            ? node.data.title
            : "";
      const name = formatEventMemberName(raw);
      if (!name || seenNames.has(name)) continue;
      seenNames.add(name);
      const pins = Array.isArray(node.data.pins)
        ? (node.data.pins as GraphClassMemberPin[]).filter(
            (pin) => pin.typeId !== "exec" && pin.direction !== "in",
          )
        : [];
      rows.push({ name, pins });
    }
  }
  return rows;
}

/** A custom event node's name, from its `name` or else its title. */
function customEventNodeName(node: SerializedGraph["nodes"][number]): string {
  const raw =
    typeof node.data.name === "string"
      ? node.data.name
      : typeof node.data.title === "string"
        ? node.data.title
        : "";
  return formatEventMemberName(raw);
}

/**
 * The parent call an event node of the Class's Event Graph can have, or null when it can have none: the node is not a
 * native event of the Class's lineage or a custom event the parent Class declares, it is bound to a component, or the
 * Class has no parent script to call (`hasParentScript`: no parent, an engine class, or the Scene or Scene Layer an
 * embedded script runs as).
 */
function superNodeTarget(
  graph: SerializedGraph,
  eventNodeId: string,
  options: ClassEventOptions,
): { eventType: string; eventName?: string; parentClassId: string } | null {
  const parentClassId = options.parentClass?.trim();
  if (!parentClassId || !hasParentScript(parentClassId)) return null;
  const node = graph.nodes.find((entry) => entry.id === eventNodeId);
  if (!node || nodeComponentId(node)) return null;
  if (node.type === "flow.event.custom") {
    const name = customEventNodeName(node);
    // A Class's own custom event has no parent version to run.
    if (!name || !inheritedCustomEventSeeds(options).some((seed) => seed.name === name)) return null;
    return { eventType: node.type, eventName: name, parentClassId };
  }
  if (!nativeEventStubs(options).some((stub) => stub.eventType === node.type)) return null;
  return { eventType: node.type, parentClassId };
}

/**
 * Whether an Event Graph node's menu offers Add Super Node: null when the node cannot have a parent call, "present"
 * when its Call Parent node is already on the graph, "add" when Add Super Node adds it.
 */
export function superNodeAvailability(
  graph: SerializedGraph,
  eventNodeId: string,
  options: ClassEventOptions,
): "add" | "present" | null {
  const target = superNodeTarget(graph, eventNodeId, options);
  if (!target) return null;
  return findCallParentNode(graph, target.eventType, target.eventName) ? "present" : "add";
}

/** Whether two nodes' estimated boxes overlap. */
function nodesOverlap(
  a: SerializedGraph["nodes"][number],
  b: SerializedGraph["nodes"][number],
): boolean {
  const width = estimateGraphNodeSize().width;
  return (
    a.position.x < b.position.x + width &&
    b.position.x < a.position.x + width &&
    a.position.y < b.position.y + estimatedNodeHeight(b) &&
    b.position.y < a.position.y + estimatedNodeHeight(a)
  );
}

/**
 * Add Super Node: adds an event's Call Parent node, which runs the parent Class's version of the event, beside the
 * event. It wires the event's exec output to it only while that output is free, never rewiring the user's edges, and
 * moves it down past any node it would cover. Returns null when the event has no parent call or already has it.
 */
export function addSuperNode(
  graph: SerializedGraph,
  eventNodeId: string,
  options: ClassEventOptions,
): { graph: SerializedGraph; callNodeId: string } | null {
  const target = superNodeTarget(graph, eventNodeId, options);
  if (!target || findCallParentNode(graph, target.eventType, target.eventName)) return null;
  const next = ensureCallParentForEvent(graph, { eventNodeId, ...target });
  const call = findCallParentNode(next, target.eventType, target.eventName);
  if (!call) return null;
  const others = next.nodes.filter((node) => node.id !== call.id);
  let placed = call;
  for (let blocker = others.find((node) => nodesOverlap(placed, node)); blocker; blocker = others.find((node) => nodesOverlap(placed, node))) {
    placed = { ...placed, position: { x: placed.position.x, y: blocker.position.y + estimatedNodeHeight(blocker) + EVENT_ROW_GAP_Y } };
  }
  return {
    graph: placed === call ? next : { ...next, nodes: next.nodes.map((node) => (node.id === call.id ? placed : node)) },
    callNodeId: call.id,
  };
}
