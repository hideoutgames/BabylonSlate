import { animStateEventNames, parseAnimGraphDocument, type AnimGraphDimension, type AnimGraphDocument } from "@haptic/anim-graph";
import type { SerializedGraph } from "@haptic/core";
import { ANIM_NOTIFY_EVENT_TYPE, type Diagnostic } from "@haptic/scripting";
import { normalizeAnimationPayload, parseSpriteAnimationPayload } from "@haptic/assets";
import { animGraphPlaysAsset } from "./anim-pose-inspector";

/**
 * An Animation Event name the graph can fire; `window` when it has a begin and an end. `mixed`: it has them on some
 * clips only, by what fires each kind (a clip's name, or a state's).
 */
export type AnimGraphEventEntry = { name: string; window: boolean; mixed?: { windows: string[]; singles: string[] } };

/** The title of the Animation Object's node for one Animation Event. */
export function animEventNodeTitle(name: string): string {
  return `Event ${name}`;
}

/**
 * The Animation Events an Animation Graph can fire, by name: those on the clips it can play (a 3D graph's Animations
 * on its Skeleton, a 2D graph's Sprite Animations) and its states' own events. A name that is a window on any clip is
 * a window.
 */
export function animGraphEventEntries(
  doc: AnimGraphDocument,
  dimension: AnimGraphDimension,
  assets: ReadonlyArray<{ header: { type: string; name: string; payload?: unknown } }>,
): AnimGraphEventEntry[] {
  const byName = new Map<string, { windows: Set<string>; singles: Set<string> }>();
  const add = (name: string, window: boolean, source: string) => {
    if (!name) return;
    let sources = byName.get(name);
    if (!sources) byName.set(name, sources = { windows: new Set(), singles: new Set() });
    (window ? sources.windows : sources.singles).add(source);
  };
  const graph = { dimension, skeletonGuid: doc.skeletonGuid };
  for (const asset of assets) {
    if (!animGraphPlaysAsset(asset.header, graph)) continue;
    if (asset.header.type === "Animation") {
      for (const event of normalizeAnimationPayload(asset.header.payload ?? {}).events ?? []) add(event.name, event.durationMs > 0, asset.header.name);
    } else if (asset.header.type === "SpriteAnimation") {
      for (const frame of parseSpriteAnimationPayload(asset.header.payload ?? {}).frames) {
        for (const event of frame.events ?? []) add(event.name, false, asset.header.name);
      }
    }
  }
  for (const state of doc.stateMachine.states) for (const name of animStateEventNames(state.events)) add(name, false, `the state ${state.name}`);
  return [...byName].map(([name, { windows, singles }]): AnimGraphEventEntry => ({
    name, window: windows.size > 0, ...(windows.size > 0 && singles.size > 0 ? { mixed: { windows: [...windows], singles: [...singles] } } : {}),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

const animEventNodeName = (node: SerializedGraph["nodes"][number]): string | null =>
  (typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type) === ANIM_NOTIFY_EVENT_TYPE && typeof node.data.eventName === "string"
    ? node.data.eventName.trim() : null;

/**
 * An Animation Object graph with each Animation Event node as its event is now: Begin and End for a window, Out for a
 * single event. A node whose event the graph no longer fires keeps what it was. `graph` itself when none changes.
 */
export function refreshAnimEventNodes<T extends Pick<SerializedGraph, "nodes">>(graph: T, events: readonly AnimGraphEventEntry[] | undefined): T {
  if (!events) return graph;
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    const name = animEventNodeName(node);
    const event = name ? events.find((entry) => entry.name === name) : undefined;
    if (!event || event.window === (node.data.window === true)) return node;
    changed = true;
    const data: Record<string, unknown> = { ...node.data, window: event.window };
    // The pins stored for the canvas were the other kind's; hydration builds them again.
    delete data.__pins;
    return { ...node, data };
  });
  return changed ? { ...graph, nodes } : graph;
}

const MOST_NAMED = 3;
const listed = (names: readonly string[]) =>
  names.length > MOST_NAMED ? `${names.slice(0, MOST_NAMED).join(", ")} and ${names.length - MOST_NAMED} more` : names.join(", ");

/**
 * Warnings at the Animation Event nodes of an Animation Object: a wire from a pin the node lost when its event gained or
 * lost its Duration, and an event with a Duration in some places only, where the others run no pin.
 */
export function animEventDiagnostics(
  graph: Pick<SerializedGraph, "nodes" | "edges">, events: readonly AnimGraphEventEntry[] | undefined, anchor: { assetGuid: string; graphId: string },
): Diagnostic[] {
  return graph.nodes.flatMap((node): Diagnostic[] => {
    const name = animEventNodeName(node);
    const event = name ? events?.find((entry) => entry.name === name) : undefined;
    if (!event) return [];
    const { window, mixed } = event;
    const row = { ...anchor, severity: "warning" as const, nodeId: node.id };
    const gone = window ? ["execOut"] : ["begin", "end"];
    const lost = graph.edges.some((edge) => edge.source === node.id && gone.includes(edge.sourceHandle ?? ""));
    return [...(lost ? [{
      ...row, code: "anim.eventWires",
      message: `The Animation Event "${name}" ${window ? "has a Duration now, so its node has Begin and End instead of Out" : "has no Duration now, so its node has Out instead of Begin and End"}. What was wired to the old pin no longer runs: wire it again.`,
    }] : []), ...(mixed ? [{
      ...row, code: "anim.mixedEvent",
      message: `The Animation Event "${name}" has a Duration in ${listed(mixed.windows)} but none in ${listed(mixed.singles)}, where it does not run this node. Give them all a Duration, or those without one another name.`,
    }] : [])];
  });
}

/** The Animation Events the Animation Graph stored as `content` can fire; undefined for content that is no graph. */
export function animGraphDocumentEvents(
  content: unknown, dimension: AnimGraphDimension, assets: Parameters<typeof animGraphEventEntries>[2],
): AnimGraphEventEntry[] | undefined {
  const doc = parseAnimGraphDocument(content, dimension);
  return doc ? animGraphEventEntries(doc, dimension, assets) : undefined;
}

/** A stored Animation Graph with its Animation Object's event nodes as their events are now; `content` itself when none changes. */
export function refreshAnimGraphEvents<T>(content: T, dimension: AnimGraphDimension, assets: Parameters<typeof animGraphEventEntries>[2]): T {
  const doc = parseAnimGraphDocument(content, dimension);
  if (!doc) return content;
  const animationObject = refreshAnimEventNodes(doc.animationObject, animGraphEventEntries(doc, dimension, assets));
  return animationObject === doc.animationObject ? content : { ...content, animationObject };
}
