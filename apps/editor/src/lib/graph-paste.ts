import type { SerializedGraph } from "@haptic/core";
import { formatEventMemberName, formatEventTitle } from "@haptic/editor-kit";
import type { GraphPasteElements, GraphPasteResult, PaletteNode } from "@haptic/graph-ui";
import { isEventEntryNodeType, singletonEventKey } from "@haptic/scripting";
import { scriptGraphTakesNode } from "../services/script-palette";
import type { ScriptPaletteOptions } from "../services/script-palette-members";
import { classAncestorGraphs, onRenamedPins, remapPastedNodes } from "./class-member-clipboard";
import { canRenameCustomEvent } from "./class-members";
import { eventNameKeys, freeCustomEventName } from "./custom-event-names";
import { withoutAutoDisabled } from "./graph-node-states";
import { copiesFromElsewhere, titleList, unavailableNodesNotice } from "./graph-paste-elsewhere";

type PasteNode = GraphPasteElements["nodes"][number];
type PasteEdge = GraphPasteElements["edges"][number];

const CUSTOM_EVENT = "flow.event.custom";

function canvasTypeId(node: PasteNode): string {
  return typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type ?? "";
}

/** Nodes with a wire into their Input Binding pin, whose asset is unknown until run time. */
function bindingWiredNodes(edges: readonly PasteEdge[]): Set<string> {
  return new Set(edges.filter((edge) => edge.targetHandle === "binding").map((edge) => edge.target));
}

function leftOutNotice(titles: readonly string[]): string {
  return `${titleList(titles)} ${titles.length > 1 ? "are" : "is"} already in this graph.`;
}

function eventsLeftOutNotice(titles: readonly string[]): string {
  return `${titleList(titles)} ${titles.length > 1 ? "are events" : "is an event"}, which only the Event Graph holds.`;
}

function pastedTitle(node: PasteNode, typeId: string): string {
  return typeof node.data.title === "string" && node.data.title
    ? node.data.title
    : formatEventTitle(typeId.replace(/^.*\./, ""));
}

/** The node of `current` that is the event an Add Node row adds, when a graph holds that event once (`singletonEventKey`). */
export function placedEventNode(row: PaletteNode, current: GraphPasteElements): PasteNode | undefined {
  const key = singletonEventKey({ typeId: row.nodeType ?? row.id, properties: row.defaultData ?? {} }, false);
  if (key === undefined) return undefined;
  const wired = bindingWiredNodes(current.edges);
  return current.nodes.find((node) =>
    singletonEventKey({ typeId: canvasTypeId(node), properties: node.data }, wired.has(node.id)) === key);
}

/**
 * What Paste and Duplicate do with event nodes, so a copy never shares an
 * identity with a node already there. A custom event gets a free name
 * (`Open Door_1`); an event that cannot be renamed (an engine or
 * component event, an input event, an override of a parent's event) is left
 * out when this graph already has it, with the wires to and from it. A
 * function graph takes no event nodes at all, custom ones included: only the
 * Event Graph holds events.
 *
 * `classGraph` is the stored Class, so custom event names are unique across its
 * event graph and function graphs; `current` stands in for the open one.
 *
 * A copy of a default event that was still auto-disabled is an event the user
 * added: it loses the mark and runs. A user-set node state is copied as it is.
 *
 * With a `target`, nodes copied in another graph are left out when this one's
 * palette does not offer their type, and copies name this Class's members as
 * the nodes of a pasted function do, their wires on those members' pins.
 */
export function prepareClassGraphPaste(
  pasted: GraphPasteElements,
  current: GraphPasteElements,
  classGraph: SerializedGraph | null,
  activeFunctionId: string | null,
  target?: { idMap: ReadonlyMap<string, string>; palette: ScriptPaletteOptions },
): GraphPasteResult {
  const foreign = target ? copiesFromElsewhere(current, target.idMap) : new Set<string>();
  const present = new Set<string>();
  const currentWired = bindingWiredNodes(current.edges);
  const takenNames = new Set<string>();
  const claim = (typeId: string, data: Record<string, unknown>) => {
    if (typeId === CUSTOM_EVENT) for (const key of eventNameKeys(data)) takenNames.add(key);
  };
  for (const node of current.nodes) {
    const typeId = canvasTypeId(node);
    claim(typeId, node.data);
    const key = singletonEventKey(
      { typeId, properties: node.data },
      currentWired.has(node.id),
    );
    if (key !== undefined) present.add(key);
  }
  for (const [functionId, slice] of Object.entries(classGraph?.functionGraphs ?? {})) {
    if (functionId === activeFunctionId) continue;
    for (const node of slice.nodes) claim(node.type, node.data);
  }
  for (const member of classGraph?.members ?? []) {
    if (member.kind === "event") {
      for (const key of eventNameKeys({ name: member.name })) takenNames.add(key);
    }
  }

  const pastedWired = bindingWiredNodes(pasted.edges);
  const pastedGraph: SerializedGraph = {
    nodes: pasted.nodes.map((node) => ({
      id: node.id,
      type: canvasTypeId(node),
      position: node.position,
      data: node.data,
    })),
    edges: pasted.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
  };
  const nodes: PasteNode[] = [];
  const leftOut: string[] = [];
  const eventsLeftOut: string[] = [];
  const unavailable: string[] = [];
  const pastedEvents = new Map<string, { id: string; name: string }>();
  for (const node of pasted.nodes) {
    const typeId = canvasTypeId(node);
    if (activeFunctionId && isEventEntryNodeType(typeId)) {
      eventsLeftOut.push(pastedTitle(node, typeId));
      continue;
    }
    if (foreign.has(node.id) && !scriptGraphTakesNode(typeId, node.data, target!.palette)) {
      unavailable.push(pastedTitle(node, typeId));
      continue;
    }
    const name = formatEventMemberName(String(node.data.name ?? node.data.title ?? ""));
    if (typeId === CUSTOM_EVENT && name && canRenameCustomEvent(pastedGraph, node.id)) {
      const unique = freeCustomEventName(name, takenNames);
      claim(typeId, { name: unique });
      if (foreign.has(node.id)) pastedEvents.set(name, { id: node.id, name: unique });
      nodes.push({
        ...node,
        data: { ...node.data, name: unique, title: formatEventTitle(unique) },
      });
      continue;
    }
    const key = singletonEventKey(
      { typeId, properties: node.data },
      pastedWired.has(node.id),
    );
    if (key !== undefined) {
      if (present.has(key)) {
        leftOut.push(pastedTitle(node, typeId));
        continue;
      }
      present.add(key);
    }
    nodes.push(node);
  }
  const notices = [
    ...(eventsLeftOut.length > 0 ? [eventsLeftOutNotice(eventsLeftOut)] : []),
    ...(unavailable.length > 0 ? [unavailableNodesNotice(unavailable)] : []),
    ...(leftOut.length > 0 ? [leftOutNotice(leftOut)] : []),
  ];
  const { nodes: named, renamedPins } = target && classGraph
    ? remapPastedNodes(nodes.map((node) => ({ ...node, type: canvasTypeId(node) })), {
        graph: classGraph,
        // As the palette's own rows name it.
        classId: target.palette.classId ?? "Object",
        ancestors: classAncestorGraphs(target.palette),
        functionId: activeFunctionId,
        events: pastedEvents,
      })
    : { nodes, renamedPins: new Map() };
  const kept = nodes.map((node, index) => {
    const data = withoutAutoDisabled(named[index]!.data);
    return data === node.data ? node : { ...node, data };
  });
  return {
    nodes: kept,
    ...(renamedPins.size > 0 ? { edges: pasted.edges.map((edge) => onRenamedPins(edge, renamedPins)) } : {}),
    ...(notices.length > 0 ? { notice: notices.join(" ") } : {}),
  };
}
