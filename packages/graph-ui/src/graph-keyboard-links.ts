import { holdsSearchWords, searchWords } from "@haptic/core";
import type { SerializedPin } from "./graph-types";

/**
 * What the keyboard's Connect to and Disconnect lists read of a graph. Every function here is pure: the canvas
 * hands in its nodes, its links and the connection rule a dragged wire follows.
 */

/** A pin as it connects (its display type and kind), the name its row shows and its type in words. */
export type LinkPin = { pin: SerializedPin; name: string; type: string };

export type LinkNode = {
  id: string;
  title: string;
  position: { x: number; y: number };
  height: number;
  pins: readonly LinkPin[];
};

export type LinkEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

type ReadingBox = { id: string; position: { x: number; y: number }; height: number };

/**
 * Nodes in the order a reader meets them, which Tab and the lists follow: rows from the top, each from the left.
 * A row is its topmost node and every node that starts above that node's middle, so nodes laid out side by side
 * read left to right though their tops are a few pixels apart.
 */
export function readingOrder<T extends ReadingBox>(nodes: readonly T[]): T[] {
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const pending = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x || byId(a, b));
  const ordered: T[] = [];
  for (let start = 0; start < pending.length;) {
    const first = pending[start]!;
    const middle = first.position.y + Math.max(0, first.height) / 2;
    let end = start + 1;
    while (end < pending.length && pending[end]!.position.y < middle) end++;
    ordered.push(...pending.slice(start, end).sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y || byId(a, b)));
    start = end;
  }
  return ordered;
}

/** Each node's name in a list: its title, and from the second node of one title on, its place among them. */
export function nodeNames(ordered: ReadonlyArray<Pick<LinkNode, "id" | "title">>): Map<string, string> {
  const seen = new Map<string, number>();
  const names = new Map<string, string>();
  for (const node of ordered) {
    const count = (seen.get(node.title) ?? 0) + 1;
    seen.set(node.title, count);
    names.set(node.id, count === 1 ? node.title : `${node.title} (${count})`);
  }
  return names;
}

export type PinSection = "execution" | "outputs" | "inputs";

/** The sections of a node's pin list, in the order they are listed. */
export const PIN_SECTIONS: readonly PinSection[] = ["execution", "outputs", "inputs"];
export const PIN_SECTION_NAMES: Record<PinSection, string> = {
  execution: "Execution",
  outputs: "Outputs",
  inputs: "Inputs",
};

const sectionOf = (pin: Pick<SerializedPin, "kind" | "direction">): PinSection =>
  pin.kind === "exec" ? "execution" : pin.direction === "out" ? "outputs" : "inputs";

/** Execution pins, then outputs, then inputs; in each, outputs before inputs and then the node's own order. */
function listedPins(pins: readonly LinkPin[]): LinkPin[] {
  const rank = ({ pin }: LinkPin) => PIN_SECTIONS.indexOf(sectionOf(pin)) * 2 + (pin.direction === "out" ? 0 : 1);
  return pins.map((entry, index) => ({ entry, index })).sort((a, b) => rank(a.entry) - rank(b.entry) || a.index - b.index).map(({ entry }) => entry);
}

/** The links on one side of a pin: an input and an output of one node may share an id. */
function pinEdges(edges: readonly LinkEdge[], nodeId: string, pin: Pick<SerializedPin, "id" | "direction">): LinkEdge[] {
  return edges.filter((edge) =>
    pin.direction === "out"
      ? edge.source === nodeId && (edge.sourceHandle ?? "") === pin.id
      : edge.target === nodeId && (edge.targetHandle ?? "") === pin.id);
}

export type PinChoice = {
  pinId: string;
  direction: SerializedPin["direction"];
  section: PinSection;
  name: string;
  type: string;
  links: number;
};

/** A node's pins as Connect to lists them, each with its type in words and how many links it has. */
export function pinChoices(node: LinkNode, edges: readonly LinkEdge[]): PinChoice[] {
  return listedPins(node.pins).map(({ pin, name, type }) => ({
    pinId: pin.id,
    direction: pin.direction,
    section: sectionOf(pin),
    name,
    type,
    links: pinEdges(edges, node.id, pin).length,
  }));
}

/** The pin Connect to starts from without asking: the only one with no link. Null when there are none or several. */
export function onlyFreePin(choices: readonly PinChoice[]): PinChoice | null {
  const free = choices.filter((choice) => choice.links === 0);
  return free.length === 1 ? free[0]! : null;
}

export function linkCountText(count: number): string {
  return count === 0 ? "no links" : count === 1 ? "1 link" : `${count} links`;
}

/** A wire from the chosen pin to another, as the canvas's connection rule is asked about it: the rule orients it. */
export type ProposedConnection = { source: string; sourceHandle: string; target: string; targetHandle: string };

export type ConnectTarget = {
  nodeId: string;
  /** The node's name in the list (`nodeNames`). */
  node: string;
  pinId: string;
  direction: SerializedPin["direction"];
  name: string;
  type: string;
  links: number;
  /** What a dragged wire shows over this pin when it connects through a node the host inserts, else null. */
  conversion: string | null;
};

/**
 * Every pin the chosen pin connects to, by node in reading order. `accepts` is the rule a dragged wire follows, asked
 * about each other pin of the graph, so the list and the mouse can never disagree; `conversionLabel` is what the
 * wire's end shows over a pin. The chosen pin's own node comes last: a wire back into the same node is the rarest
 * choice, and the first row is the one Enter takes.
 */
export function connectTargets({
  nodes,
  edges,
  from,
  accepts,
  conversionLabel,
}: {
  nodes: readonly LinkNode[];
  edges: readonly LinkEdge[];
  from: { nodeId: string; pinId: string; direction: SerializedPin["direction"] };
  accepts: (connection: ProposedConnection) => boolean;
  conversionLabel?: (from: { nodeId: string; pinId: string }, to: { nodeId: string; pinId: string }) => string | null;
}): ConnectTarget[] {
  const ordered = readingOrder(nodes);
  const names = nodeNames(ordered);
  const targets: ConnectTarget[] = [];
  for (const node of [...ordered.filter((entry) => entry.id !== from.nodeId), ...ordered.filter((entry) => entry.id === from.nodeId)]) {
    for (const { pin, name, type } of listedPins(node.pins)) {
      if (node.id === from.nodeId && pin.id === from.pinId && pin.direction === from.direction) continue;
      if (!accepts({ source: from.nodeId, sourceHandle: from.pinId, target: node.id, targetHandle: pin.id })) continue;
      targets.push({
        nodeId: node.id,
        node: names.get(node.id)!,
        pinId: pin.id,
        direction: pin.direction,
        name,
        type,
        links: pinEdges(edges, node.id, pin).length,
        conversion: conversionLabel?.({ nodeId: from.nodeId, pinId: from.pinId }, { nodeId: node.id, pinId: pin.id }) ?? null,
      });
    }
  }
  return targets;
}

export type NodeLink = {
  edgeId: string;
  /** This node's pin, and the name its rows show. */
  pinId: string;
  direction: SerializedPin["direction"];
  pin: string;
  section: PinSection;
  /** This node's pin and the pin at the other end: `Then to Delay › Exec`, `Exec from Event Begin Play › Then`. */
  name: string;
  type: string;
};

/** A node's links in the order of its pin list, each named by its two ends. A link to itself is listed at both. */
export function nodeLinks(node: LinkNode, nodes: readonly LinkNode[], edges: readonly LinkEdge[]): NodeLink[] {
  const byId = new Map(nodes.map((entry) => [entry.id, entry]));
  const names = nodeNames(readingOrder(nodes));
  const farEnd = (nodeId: string, pinId: string, direction: SerializedPin["direction"]) => {
    const far = byId.get(nodeId)?.pins.find((entry) => entry.pin.id === pinId && entry.pin.direction === direction);
    const name = names.get(nodeId) ?? nodeId;
    return far ? `${name} › ${far.name}` : name;
  };
  return listedPins(node.pins).flatMap(({ pin, name, type }) =>
    pinEdges(edges, node.id, pin).map((edge) => ({
      edgeId: edge.id,
      pinId: pin.id,
      direction: pin.direction,
      pin: name,
      section: sectionOf(pin),
      name: pin.direction === "out"
        ? `${name} to ${farEnd(edge.target, edge.targetHandle ?? "", "in")}`
        : `${name} from ${farEnd(edge.source, edge.sourceHandle ?? "", "out")}`,
      type,
    })));
}

/** Several links removed at once: every link of the node (`pinId` null) or of one of its pins. */
export type NodeLinkGroup = {
  pinId: string | null;
  direction: SerializedPin["direction"] | null;
  name: string;
  edgeIds: string[];
};

/**
 * The keyboard's Break Links: every link of the node, then of each pin that has several. Listed only where it
 * removes more than one link, and a pin that holds every link of the node is left to the node's row.
 */
export function nodeLinkGroups(links: readonly NodeLink[]): NodeLinkGroup[] {
  const all = [...new Set(links.map((link) => link.edgeId))];
  if (all.length < 2) return [];
  const groups: NodeLinkGroup[] = [{ pinId: null, direction: null, name: "All Links", edgeIds: all }];
  const byPin = new Map<string, NodeLink[]>();
  for (const link of links) {
    const key = `${link.direction}\0${link.pinId}`;
    byPin.set(key, [...(byPin.get(key) ?? []), link]);
  }
  for (const pinLinks of byPin.values()) {
    if (pinLinks.length < 2 || pinLinks.length === all.length) continue;
    const { pinId, direction, pin } = pinLinks[0]!;
    groups.push({ pinId, direction, name: `All Links of ${pin}`, edgeIds: pinLinks.map((link) => link.edgeId) });
  }
  return groups;
}

/** The rows whose text holds every typed word, in any order and case; the given order stays. */
export function filterByWords<T>(items: readonly T[], query: string, textOf: (item: T) => string): T[] {
  const words = searchWords(query);
  return words.length === 0 ? [...items] : items.filter((item) => holdsSearchWords(textOf(item).toLowerCase(), words));
}
