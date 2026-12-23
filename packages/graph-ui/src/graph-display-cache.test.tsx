import { act, cleanup, render } from "@testing-library/react";
import { useStoreApi } from "@xyflow/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import type { GraphDocument, SerializedPin } from "./graph-types";
import * as wildcardDisplay from "./wildcard-display";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function typedGraph(): GraphDocument {
  const pin = (
    id: string,
    direction: SerializedPin["direction"],
    type: SerializedPin["type"],
  ): SerializedPin => ({ id, name: id, kind: "data", direction, type });
  return {
    nodes: [
      {
        id: "source",
        type: "test.source",
        position: { x: 0, y: 0 },
        data: {
          __pins: [
            pin("out", "out", { kind: "array", element: { kind: "float" } }),
          ],
        },
      },
      {
        id: "get",
        type: "test.get",
        position: { x: 300, y: 0 },
        data: {
          __pins: [
            pin("array", "in", {
              kind: "array",
              element: { kind: "resolvingWildcard" },
            }),
            pin("out", "out", { kind: "resolvingWildcard" }),
          ],
        },
      },
      {
        id: "sink",
        type: "test.sink",
        position: { x: 600, y: 0 },
        data: { __pins: [pin("value", "in", { kind: "boxedWildcard" })] },
      },
    ],
    edges: [
      {
        id: "feed",
        source: "source",
        sourceHandle: "out",
        target: "get",
        targetHandle: "array",
      },
      {
        id: "result",
        source: "get",
        sourceHandle: "out",
        target: "sink",
        targetHandle: "value",
      },
    ],
  };
}

function renderGraph(
  initialGraph: GraphDocument,
  commitPositionsOnDragEnd = true,
) {
  let store!: ReturnType<typeof useStoreApi>;
  const onChange = vi.fn();
  function StoreProbe() {
    store = useStoreApi();
    return null;
  }
  const editor = (graph: GraphDocument) => (
    <GraphEditor
      initialGraph={graph}
      commitPositionsOnDragEnd={commitPositionsOnDragEnd}
      onChange={onChange}
      toolbarExtra={<StoreProbe />}
    />
  );
  const view = render(editor(initialGraph));
  return {
    ...view,
    onChange,
    state: () => store.getState(),
    setGraph: (graph: GraphDocument) => view.rerender(editor(graph)),
    sinkColor: () =>
      view.container.querySelector<HTMLElement>(
        '.react-flow__node[data-id="sink"] [data-handleid="value"] .graph-pin-visual',
      )?.style.background,
  };
}

describe("GraphEditor display caching", () => {
  it.each([false, true])(
    "reuses pin resolution and styled edges during dragging (deferred commits: %s)",
    (deferred) => {
      const solve = vi.spyOn(wildcardDisplay, "displayPinTypesForGraph");
      const graph = renderGraph(typedGraph(), deferred);
      expect(graph.sinkColor()).toBe("var(--pin-float)");
      const edges = graph.state().edges;
      const solves = solve.mock.calls.length;
      expect(solves).toBeGreaterThan(0);

      act(() =>
        graph.state().onNodesChange!([
          { id: "source", type: "select", selected: true },
          {
            id: "source",
            type: "dimensions",
            dimensions: { width: 100, height: 80 },
          },
        ]),
      );
      for (const x of [10, 20, 30]) {
        act(() =>
          graph.state().onNodesChange!([
            {
              id: "source",
              type: "position",
              position: { x, y: 40 },
              dragging: true,
            },
          ]),
        );
      }
      act(() =>
        graph.state().onNodesChange!([
          {
            id: "source",
            type: "position",
            position: { x: 30, y: 40 },
            dragging: false,
          },
        ]),
      );

      expect(
        graph.state().nodes.find((node) => node.id === "source")?.position,
      ).toEqual({ x: 30, y: 40 });
      expect(graph.onChange.mock.calls.at(-1)?.[0].nodes[0].position).toEqual({
        x: 30,
        y: 40,
      });
      expect(solve.mock.calls.length).toBe(solves);
      // Stable input to XYFlow avoids rebuilding every wire while nodes move.
      expect(graph.state().edges).toBe(edges);
      expect(graph.sinkColor()).toBe("var(--pin-float)");
    },
  );

  it("refreshes inferred colors for external pin edits, disconnects, and undo", () => {
    const original = typedGraph();
    const graph = renderGraph(original);
    const edited = structuredClone(original);
    (edited.nodes[0].data.__pins as SerializedPin[])[0].type = {
      kind: "array",
      element: { kind: "string" },
    };
    graph.setGraph(edited);
    expect(graph.sinkColor()).toBe("var(--pin-string)");
    expect(
      graph.state().edges.find((edge) => edge.id === "result")?.style?.stroke,
    ).toBe("var(--pin-string)");

    graph.setGraph({ ...edited, edges: [edited.edges[1]] });
    expect(graph.sinkColor()).toBe("var(--pin-wildcard)");
    expect(graph.state().edges[0].style?.stroke).toBe("var(--pin-wildcard)");

    graph.setGraph(original);
    expect(graph.sinkColor()).toBe("var(--pin-float)");
    expect(
      graph.state().edges.find((edge) => edge.id === "result")?.style?.stroke,
    ).toBe("var(--pin-float)");
    expect(graph.onChange).not.toHaveBeenCalled();
    expect((original.nodes[1].data.__pins as SerializedPin[])[1].type).toEqual({
      kind: "resolvingWildcard",
    });
  });

  it("keeps edge selection live when pin topology is unchanged", () => {
    const graph = renderGraph(typedGraph());
    act(() =>
      graph.state().onEdgesChange!([
        { id: "result", type: "select", selected: true },
      ]),
    );
    expect(
      graph.state().edges.find((edge) => edge.id === "result"),
    ).toMatchObject({
      selected: true,
      style: { stroke: "var(--pin-float)", strokeWidth: "var(--graph-wire-data, 4px)" },
    });
    expect(graph.onChange).not.toHaveBeenCalled();
  });

  describe("outside edits", () => {
    const pin = (id: string, direction: SerializedPin["direction"], kind: "exec" | "string"): SerializedPin => ({
      id,
      name: id,
      kind: kind === "exec" ? "exec" : "data",
      direction,
      type: { kind },
    });
    const chain = (): GraphDocument => ({
      nodes: Array.from({ length: 20 }, (_, i) => ({
        id: `n${i}`,
        type: "test.node",
        position: { x: i * 300, y: 0 },
        data: { title: `Node ${i}`, __pins: [pin("in", "in", "exec"), pin("then", "out", "exec"), pin("text", "in", "string")] },
      })),
      edges: Array.from({ length: 19 }, (_, i) => ({
        id: `e${i}`,
        source: `n${i}`,
        sourceHandle: "then",
        target: `n${i + 1}`,
        targetHandle: "in",
      })),
    });

    function renderChain() {
      // Nodes count as measured, or XYFlow renders them again on every pass.
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(180);
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
      const original = chain();
      const body = vi.fn(() => null);
      let store!: ReturnType<typeof useStoreApi>;
      function StoreProbe() {
        store = useStoreApi();
        return null;
      }
      const onChange = vi.fn();
      const probe = <StoreProbe />;
      const editor = (graph: GraphDocument) => (
        <GraphEditor initialGraph={graph} onChange={onChange} renderNodeBody={body} toolbarExtra={probe} />
      );
      const view = render(editor(original));
      return {
        original,
        body,
        onChange,
        state: () => store.getState(),
        apply: (graph: GraphDocument) => {
          body.mockClear();
          act(() => view.rerender(editor(graph)));
        },
      };
    }

    it("renders only the changed node, and undo brings its value back", () => {
      const graph = renderChain();
      const edited = structuredClone(graph.original);
      edited.nodes[5]!.data["default:text"] = "changed";
      const value = () => graph.state().nodes.find((node) => node.id === "n5")!.data["default:text"];
      graph.apply(edited);
      expect(value()).toBe("changed");
      expect(graph.body.mock.calls.length).toBeGreaterThan(0);
      expect(graph.body.mock.calls.length).toBeLessThan(5);
      graph.apply(structuredClone(graph.original));
      expect(value()).toBeUndefined();
      expect(graph.body.mock.calls.length).toBeLessThan(5);
      expect(graph.onChange).not.toHaveBeenCalled();
    });

    it("shows moved and removed nodes and changed wires, and keeps the nodes and wires selected", () => {
      const graph = renderChain();
      act(() => graph.state().onNodesChange!([{ id: "n1", type: "select", selected: true }]));
      act(() => graph.state().onEdgesChange!(["e0", "e2"].map((id) => ({ id, type: "select" as const, selected: true }))));
      const edited = structuredClone(graph.original);
      edited.nodes[3]!.position = { x: 900, y: 400 };
      edited.nodes.splice(19, 1);
      edited.edges.splice(18, 1);
      edited.edges[0]!.target = "n4";
      graph.apply(edited);
      const { nodes, edges } = graph.state();
      expect(nodes.map((node) => node.id)).toEqual(edited.nodes.map((node) => node.id));
      expect(nodes.find((node) => node.id === "n3")!.position).toEqual({ x: 900, y: 400 });
      expect(nodes.filter((node) => node.selected).map((node) => node.id)).toEqual(["n1"]);
      expect(edges.map((edge) => [edge.id, edge.target])).toEqual(edited.edges.map((edge) => [edge.id, edge.target]));
      // One of the selected wires changed its end, the other nothing.
      expect(edges.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(["e0", "e2"]);
    });
  });
});
