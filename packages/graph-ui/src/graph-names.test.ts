import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import * as graphNodes from "./graph-nodes";
import { createNameSourcesSelector, nameCanvasEdges, nameCanvasNodes } from "./graph-names";

const titles = vi.hoisted(() => ({ count: 0 }));
vi.mock("./graph-nodes", async (load) => {
  const actual = await load<typeof graphNodes>();
  return { ...actual, canvasNodeTitle: (...args: Parameters<typeof actual.canvasNodeTitle>) => { titles.count++; return actual.canvasNodeTitle(...args); } };
});
beforeEach(() => { titles.count = 0; });

const pin = (id: string, name: string, direction: "in" | "out") => ({ id, name, direction, type: { kind: "exec" } });
const node = (id: string, title: string, pins: unknown[]): Node =>
  ({ id, type: "scriptNode", position: { x: 0, y: 0 }, data: { __nodeType: id, title, __pins: pins } });
const nodes = [
  node("n1", "Begin Play", [pin("execOut", "then", "out")]),
  node("n2", "Print String", [pin("execIn", "exec", "in")]),
];
const edges: Edge[] = [{ id: "e", source: "n1", target: "n2", sourceHandle: "execOut", targetHandle: "execIn" }];

describe("graph names", () => {
  it("names a node by its title and a link by the nodes and pins it joins", () => {
    expect(nameCanvasNodes(nodes).map((entry) => entry.ariaLabel)).toEqual(["Begin Play", "Print String"]);
    expect(nameCanvasEdges(edges, nodes)[0]!.ariaLabel).toBe("Link from Begin Play Then to Print String Exec");
  });

  it("hands back the same objects while the names stay, and new ones when a title changes", () => {
    const first = nameCanvasNodes(nodes);
    expect(nameCanvasNodes(nodes)[0]).toBe(first[0]);
    const link = nameCanvasEdges(edges, nodes)[0];
    expect(nameCanvasEdges(edges, nodes)[0]).toBe(link);
    const renamed = [{ ...nodes[0]!, data: { ...nodes[0]!.data, title: "Start" } }, nodes[1]!];
    expect(nameCanvasEdges(edges, renamed)[0]!.ariaLabel).toBe("Link from Start Then to Print String Exec");
  });

  it("keeps one list of name sources through a drag", () => {
    const select = createNameSourcesSelector();
    const first = select(nodes);
    expect(select(nodes.map((entry) => ({ ...entry, position: { x: 5, y: 5 } })))).toBe(first);
    expect(select([nodes[0]!])).not.toBe(first);
  });

  it("names only the dragged node in a graph of 500 nodes and 800 links, and only its links once it is renamed", () => {
    const many = Array.from({ length: 500 }, (_, index) => node(`n${index}`, `Node ${index}`, [pin("in", "exec", "in"), pin("out", "then", "out")]));
    const links: Edge[] = Array.from({ length: 800 }, (_, index) =>
      ({ id: `e${index}`, source: `n${index % 500}`, target: `n${(index * 7 + 1) % 500}`, sourceHandle: "out", targetHandle: "in" }));
    const select = createNameSourcesSelector();
    const draw = (nodes: Node[]) => ({ nodes: nameCanvasNodes(nodes), edges: nameCanvasEdges(links, select(nodes)) });
    const first = draw(many);
    titles.count = 0;
    let dragged = many;
    for (let frame = 1; frame <= 10; frame++) {
      dragged = dragged.map((entry) => (entry.id === "n3" ? { ...entry, position: { x: frame, y: 0 } } : entry));
      const next = draw(dragged);
      expect(next.nodes.filter((entry, index) => entry !== first.nodes[index])).toHaveLength(1);
      expect(next.edges.every((edge, index) => edge === first.edges[index])).toBe(true);
    }
    expect(titles.count).toBe(10);
    const renamed = draw(dragged.map((entry) => (entry.id === "n3" ? { ...entry, data: { ...entry.data, title: "Start" } } : entry)));
    const changed = renamed.edges.filter((edge, index) => edge !== first.edges[index]);
    expect(changed.map((edge) => edge.id)).toEqual(links.filter((edge) => edge.source === "n3" || edge.target === "n3").map((edge) => edge.id));
  });
});
