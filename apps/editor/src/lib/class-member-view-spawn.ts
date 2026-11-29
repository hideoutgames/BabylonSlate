import type { SerializedGraph } from "@haptic/core";
import { estimateGraphNodeSize } from "@haptic/graph-ui";
import { defaultNodeRegistry } from "../services/graph-hydration";
import type { GraphDropPoint } from "./class-member-drop";

type Point = { x: number; y: number };

/**
 * A node added from the Class window's menu (Get, Set, Call Event, Bind Event)
 * goes where toolbar Add Node puts one: the middle of the visible canvas of the
 * graph it joins, stepped to a free slot (`GraphCanvasDropApi.freeViewPosition`,
 * sized from the node catalog's pins). `build` adds the node, at `position`
 * when given, else at the builder's own default spot, which is kept when no
 * canvas of that graph is laid out.
 */
export function spawnInView(
  graph: SerializedGraph,
  functionId: string | null | undefined,
  canvas: GraphDropPoint | null | undefined,
  build: (position?: Point) => SerializedGraph,
): SerializedGraph {
  const draft = build();
  if (!canvas?.freeViewPosition) return draft;
  const sliceOf = (entry: SerializedGraph) => functionId ? entry.functionGraphs?.[functionId]?.nodes ?? [] : entry.nodes;
  const before = new Set(sliceOf(graph).map((node) => node.id));
  const added = sliceOf(draft).filter((node) => !before.has(node.id));
  if (added.length !== 1) return draft;
  const node = added[0]!;
  const type = typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;
  const pins = defaultNodeRegistry().get(type)?.pins(node.data);
  const position = canvas.freeViewPosition(estimateGraphNodeSize(pins, node.data));
  return position ? build(position) : draft;
}
