import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor } from "./graph-hydration";
import { refreshScriptGraphNodes } from "./refresh-graph-nodes";

type Node = SerializedGraph["nodes"][number];

const pin = (id: string, direction: "in" | "out", kind = "string") => ({
  id,
  name: id,
  direction,
  kind: kind === "exec" ? "exec" : "data",
  type: { kind },
});

/**
 * Concat keeps the pins it was saved with on every hydration (its type never regenerates them), and
 * these went stale: no `b`, and a `gone` output the catalog no longer has, still wired to a Log.
 */
function stuckGraph(): SerializedGraph {
  return {
    nodes: [
      {
        id: "concat",
        type: "string.concat",
        position: { x: 0, y: 0 },
        data: { "default:a": "Hello", __pins: [pin("a", "in"), pin("out", "out"), pin("gone", "out")] },
      },
      { id: "log", type: "debug.log", position: { x: 300, y: 0 }, data: {} },
      { id: "log-gone", type: "debug.log", position: { x: 300, y: 200 }, data: {} },
      // A Make Array the user grew to three items, the last one wired, the middle one typed in.
      { id: "make", type: "array.make", position: { x: 0, y: 300 }, data: { count: 3, "default:item1": "typed" } },
      // A node whose plugin is gone: only its saved pins describe it.
      {
        id: "orphan",
        type: "plugin.removed",
        position: { x: 0, y: 500 },
        data: { __pins: [pin("execIn", "in", "exec"), pin("value", "in")], title: "Removed Node" },
      },
    ],
    edges: [
      { id: "to-log", source: "concat", sourceHandle: "out", target: "log", targetHandle: "message" },
      { id: "from-gone", source: "concat", sourceHandle: "gone", target: "log-gone", targetHandle: "message" },
      { id: "into-make", source: "concat", sourceHandle: "out", target: "make", targetHandle: "item2" },
      { id: "into-orphan", source: "log", sourceHandle: "execOut", target: "orphan", targetHandle: "execIn" },
    ],
  };
}

const registry = defaultNodeRegistry();
const shown = () => hydrateSerializedGraphForEditor(stuckGraph(), registry);
const nodeOf = (graph: SerializedGraph, id: string): Node => graph.nodes.find((node) => node.id === id)!;
const pinIds = (node: Node) => (node.data.__pins as Array<{ id: string }>).map((entry) => entry.id);

describe("refreshScriptGraphNodes", () => {
  it("rebuilds a node's stale saved pins from its definition, keeping its values and live wires", () => {
    const before = shown();
    // The canvas shows the stale pins: hydration keeps them for this type.
    expect(pinIds(nodeOf(before, "concat"))).toEqual(["a", "out", "gone"]);

    const next = refreshScriptGraphNodes(before, ["concat"], registry)!;
    const concat = nodeOf(next, "concat");
    expect(pinIds(concat)).toEqual(["a", "b", "out"]);
    expect(concat.data["default:a"]).toBe("Hello");
    expect(concat.data.title).toBe("Concat");
    // The wire from the pin that is gone goes; the others stay.
    expect(next.edges.map((edge) => edge.id)).toEqual(["to-log", "into-make", "into-orphan"]);
    // Nothing else changes.
    for (const id of ["log", "log-gone", "make", "orphan"]) expect(nodeOf(next, id)).toEqual(nodeOf(before, id));
  });

  it("keeps the pins a user added and the values typed into them", () => {
    const make = nodeOf(shown(), "make");
    expect(pinIds(make)).toEqual(["item0", "item1", "item2", "out"]);
    expect(refreshScriptGraphNodes(shown(), ["make"], registry)).toBeNull();
    expect(make.data["default:item1"]).toBe("typed");
  });

  it("changes nothing for a healthy node, so there is nothing to commit", () => {
    const before = shown();
    expect(refreshScriptGraphNodes(before, ["log"], registry)).toBeNull();
    expect(refreshScriptGraphNodes(before, ["log", "log-gone", "make"], registry)).toBeNull();
    expect(refreshScriptGraphNodes(before, [], registry)).toBeNull();
  });

  it("leaves a node without a definition as every hydration shows it", () => {
    const before = shown();
    expect(pinIds(nodeOf(before, "orphan"))).toEqual(["execIn", "value"]);
    expect(refreshScriptGraphNodes(before, ["orphan"], registry)).toBeNull();
  });

  it("runs the host's own pass before rebuilding", () => {
    const renamed = refreshScriptGraphNodes(shown(), ["log"], registry, undefined, (graph) => ({
      ...graph,
      nodes: graph.nodes.map((node) => node.id === "log" ? { ...node, data: { ...node.data, title: "Owned Log" } } : node),
    }));
    expect(nodeOf(renamed!, "log").data.title).toBe("Owned Log");
  });
});
