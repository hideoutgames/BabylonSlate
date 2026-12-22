import type { GraphPasteElements } from "@haptic/graph-ui";

/** The copies of nodes of another graph, by id: those whose original is not on this canvas. */
export function copiesFromElsewhere(current: GraphPasteElements, idMap: ReadonlyMap<string, string>): Set<string> {
  const here = new Set(current.nodes.map((node) => node.id));
  return new Set([...idMap].flatMap(([original, copy]) => (here.has(original) ? [] : [copy])));
}

export function titleList(titles: readonly string[]): string {
  return titles.length > 1
    ? `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}`
    : titles[0]!;
}

/** The notice for nodes a graph cannot hold, by title. */
export function unavailableNodesNotice(titles: readonly string[]): string {
  return `${titleList(titles)} ${titles.length > 1 ? "aren't" : "isn't"} available in this graph.`;
}
