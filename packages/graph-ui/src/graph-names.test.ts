import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { createNameSourcesSelector, nameCanvasEdges, nameCanvasNodes } from "./graph-names";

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
});
