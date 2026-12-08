import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { clearAutoDisabledOnWiredNodes } from "./graph-node-states";

const node = (id: string, type: string, data: Record<string, unknown> = {}): SerializedGraph["nodes"][number] => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data,
});
const wire = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, sourceHandle: "execOut", targetHandle: "execIn" });

describe("clearAutoDisabledOnWiredNodes", () => {
  it("returns the same graph when no auto-disabled node has a wire", () => {
    const graph: SerializedGraph = {
      nodes: [node("tick", "flow.event.tick", { autoDisabled: true }), node("log", "debug.log")],
      edges: [],
      functionGraphs: { jump: { nodes: [node("in", "flow.function.input")], edges: [] } },
    };
    expect(clearAutoDisabledOnWiredNodes(graph)).toBe(graph);
  });

  it("removes the mark from wired nodes in the Event Graph and in function graphs, and from no other", () => {
    const graph: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay", { title: "Event Begin Play", autoDisabled: true }),
        node("tick", "flow.event.tick", { autoDisabled: true }),
        node("log", "debug.log"),
      ],
      edges: [wire("begin", "log")],
      functionGraphs: {
        jump: { nodes: [node("in", "flow.function.input", { autoDisabled: true }), node("out", "flow.function.output")], edges: [wire("in", "out")] },
      },
    };
    const next = clearAutoDisabledOnWiredNodes(graph);
    expect(next.nodes.map((entry) => entry.data)).toEqual([{ title: "Event Begin Play" }, { autoDisabled: true }, {}]);
    expect(next.nodes[2]).toBe(graph.nodes[2]);
    expect(next.functionGraphs!.jump!.nodes[0]!.data).toEqual({});
    expect(next.edges).toBe(graph.edges);
  });
});
