import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Position, useStoreApi, type Node } from "@xyflow/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor, type GraphEditorProps } from "./graph-editor";
import { GraphInteractionSettingsContext, type GraphInteractionSettings } from "./graph-interaction-settings";
import type { GraphDocument, SerializedPin } from "./graph-types";
import * as wildcardDisplay from "./wildcard-display";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const floatOutput: SerializedPin = {
  id: "value",
  name: "Value",
  kind: "data",
  direction: "out",
  type: { kind: "float" },
};
const floatInput: SerializedPin = {
  ...floatOutput,
  id: "input",
  name: "Input",
  direction: "in",
};

function graphWithFreePins(): GraphDocument {
  return {
    nodes: [
      {
        id: "source",
        type: "test.source",
        position: { x: 0, y: 0 },
        data: { title: "Source", __pins: [floatOutput] },
      },
      {
        id: "target",
        type: "test.target",
        position: { x: 260, y: 0 },
        data: { title: "Target", __pins: [floatInput] },
      },
    ],
    edges: [],
  };
}

type MeasuredPin = Pick<SerializedPin, "id" | "direction"> & {
  side?: Position;
};

function renderDragGraph(
  graph = graphWithFreePins(),
  props: Partial<GraphEditorProps> = {},
  // 24px at the default zoom reaches 48 graph units at the fixtures' 100% zoom.
  interactions: GraphInteractionSettings = { assistantEnabled: true, assistantDistance: 24, shakeEnabled: true },
) {
  let store!: ReturnType<typeof useStoreApi>;
  let currentProps = props;
  const emitted: GraphDocument[] = [];
  const measurements = new Map<string, MeasuredPin[]>();

  function StoreProbe() {
    store = useStoreApi();
    return null;
  }

  function editor() {
    return (
      <GraphInteractionSettingsContext.Provider value={interactions}>
      <GraphEditor
        commitPositionsOnDragEnd
        sessionViewport={{ x: 0, y: 0, zoom: 1 }}
        {...currentProps}
        initialGraph={graph}
        onChange={(next) => emitted.push(next)}
        toolbarExtra={<StoreProbe />}
      />
      </GraphInteractionSettingsContext.Provider>
    );
  }

  const view = render(editor());

  // jsdom has no layout. Supply only the handle measurements that XYFlow
  // normally reads from the real rendered nodes; keep its store and callbacks.
  function measureHandles() {
    const state = store.getState();
    for (const node of state.nodes) {
      const internal = state.nodeLookup.get(node.id)!;
      const pins: readonly MeasuredPin[] =
        measurements.get(node.id) ??
        (node.data.__pins as SerializedPin[] | undefined) ??
        [];
      function handles(direction: "out" | "in") {
        return pins
          .filter((pin) => pin.direction === direction)
          .map((pin, row) => {
            const side =
              pin.side ??
              (direction === "out" ? Position.Right : Position.Left);
            return {
              id: pin.id,
              nodeId: node.id,
              type:
                direction === "out" ? ("source" as const) : ("target" as const),
              position: side,
              x: side === Position.Right ? 94 : -6,
              y: 26 + row * 32,
              width: 12,
              height: 12,
            };
          });
      }
      internal.measured = { width: 100, height: 160 };
      // XYFlow replaces a node's handle bounds only when it measures them again.
      const bounds = { source: handles("out"), target: handles("in") };
      if (JSON.stringify(internal.internals.handleBounds) !== JSON.stringify(bounds)) {
        internal.internals.handleBounds = bounds;
      }
    }
  }

  function sourceAt(position?: Node["position"]): Node {
    const source = store.getState().nodes.find((node) => node.id === "source")!;
    return { ...source, position: position ?? source.position };
  }

  measureHandles();
  return {
    ...view,
    emitted,
    previews: () =>
      view.container.querySelectorAll<SVGPathElement>(
        ".graph-proximity-preview",
      ),
    /** The ids of the graph's wires as the canvas holds them. */
    wires: () => store.getState().edges.map((edge) => edge.id),
    /** The ids of the wires drawn dimmed as replaced by the preview. */
    replaced: () =>
      Array.from(view.container.querySelectorAll(".react-flow__edge.graph-proximity-replaced"), (edge) =>
        edge.getAttribute("data-id"),
      ),
    setGraph(next: GraphDocument) {
      graph = next;
      view.rerender(editor());
    },
    setProps(next: Partial<GraphEditorProps>) {
      currentProps = { ...currentProps, ...next };
      view.rerender(editor());
    },
    setMeasurements(nodeId: string, pins: MeasuredPin[]) {
      measurements.set(nodeId, pins);
      measureHandles();
    },
    start() {
      const node = sourceAt();
      act(() => {
        store.getState().onNodeDragStart!(new MouseEvent("mousedown"), node, [
          node,
        ]);
      });
    },
    move(position = { x: 130, y: 0 }) {
      act(() => {
        store.getState().onNodesChange!([
          { id: "source", type: "position", position, dragging: true },
        ]);
      });
      measureHandles();
      const node = sourceAt(position);
      act(() => {
        store.getState().onNodeDrag!(new MouseEvent("mousemove"), node, [node]);
      });
    },
    /** XYFlow's release: a last position change with `dragging: false`, then the drag stop. */
    release(position: Node["position"]) {
      act(() => {
        store.getState().onNodesChange!([
          { id: "source", type: "position", position, dragging: false },
        ]);
      });
      this.stop(position);
    },
    nodePosition: () => store.getState().nodes.find((node) => node.id === "source")?.position,
    stop(position?: Node["position"]) {
      measureHandles();
      const node = sourceAt(position);
      act(() => {
        store.getState().onNodeDragStop!(new MouseEvent("mouseup"), node, [
          node,
        ]);
      });
    },
  };
}

describe("GraphEditor Snapped Nodes", () => {
  const snapping = { assistantEnabled: false, assistantDistance: 48, shakeEnabled: true, nodeSnapGrid: 10 };

  it("moves freely during a drag and lands on the grid when released", () => {
    const graph = renderDragGraph(graphWithFreePins(), {}, snapping);
    graph.start();
    graph.move({ x: 133, y: 7 });
    expect(graph.nodePosition()).toEqual({ x: 133, y: 7 });
    graph.release({ x: 133, y: 7 });
    expect(graph.nodePosition()).toEqual({ x: 130, y: 10 });
    expect(graph.emitted.at(-1)?.nodes.find((node) => node.id === "source")?.position)
      .toEqual({ x: 130, y: 10 });
  });

  it("keeps a released drag where it was without Snapped Nodes", () => {
    const graph = renderDragGraph(graphWithFreePins(), {}, { ...snapping, nodeSnapGrid: 0 });
    graph.start();
    graph.move({ x: 133, y: 7 });
    graph.release({ x: 133, y: 7 });
    expect(graph.emitted.at(-1)?.nodes.find((node) => node.id === "source")?.position)
      .toEqual({ x: 133, y: 7 });
  });

  it("snaps a node whose shake broke its links", () => {
    const document = graphWithFreePins();
    document.edges = [{ id: "link", source: "source", sourceHandle: "value", target: "target", targetHandle: "input" }];
    const graph = renderDragGraph(document, {}, snapping);
    graph.start();
    for (const x of [30, -30, 30, -30]) graph.move({ x, y: 0 });
    graph.release({ x: 141, y: 6 });
    const last = graph.emitted.at(-1);
    expect(last?.edges).toEqual([]);
    expect(last?.nodes.find((node) => node.id === "source")?.position).toEqual({ x: 140, y: 10 });
  });
});

describe("GraphEditor proximity dragging", () => {
  it("honors disabled assistance and shake settings", () => {
    const document = graphWithFreePins();
    const graph = renderDragGraph(document, {}, { assistantEnabled: false, assistantDistance: 48, shakeEnabled: false });
    graph.start(); graph.move();
    expect(graph.previews()).toHaveLength(0);
    graph.stop();
    expect(graph.emitted.at(-1)?.edges ?? []).toEqual([]);
    document.edges = [{ id: "link", source: "source", sourceHandle: "value", target: "target", targetHandle: "input" }];
    graph.setGraph(document);
    graph.start();
    for (const x of [30, -30, 30, -30]) graph.move({ x, y: 0 });
    graph.stop();
    expect(graph.emitted.at(-1)?.edges ?? document.edges).toHaveLength(1);
  });

  describe("after a shake", () => {
    // The node starts in range of the target: its output is 30 left of the target's input.
    function shakenGraph() {
      const document = graphWithFreePins();
      document.nodes[0]!.position = { x: 130, y: 0 };
      document.edges = [{ id: "link", source: "source", sourceHandle: "value", target: "target", targetHandle: "input" }];
      return document;
    }
    // Four 30px moves with three reversals, every one within 40 of the target's input.
    const shake = (graph: ReturnType<typeof renderDragGraph>) => {
      for (const x of [150, 120, 150, 120]) graph.move({ x, y: 0 });
    };

    it("breaks links at the threshold and leaves the broken pair alone until it has been apart", () => {
      const graph = renderDragGraph(shakenGraph());
      graph.start();
      for (const x of [150, 120, 150]) graph.move({ x, y: 0 });
      expect(graph.emitted).toEqual([]);
      expect(graph.wires()).toEqual(["link"]);
      graph.move({ x: 120, y: 0 });
      // Shown at once, saved by the release.
      expect(graph.wires()).toEqual([]);
      expect(graph.emitted).toEqual([]);

      // Still holding the node beside the pin it was just disconnected from.
      graph.move({ x: 130, y: 0 });
      expect(graph.previews()).toHaveLength(0);
      // Away and back again, in the same drag.
      graph.move({ x: 0, y: 0 });
      expect(graph.previews()).toHaveLength(0);
      graph.move({ x: 130, y: 0 });
      expect(graph.previews()).toHaveLength(1);
      graph.stop({ x: 130, y: 0 });
      expect(graph.emitted).toHaveLength(1);
      expect(graph.emitted[0]?.edges).toEqual([
        { id: "e:source:value:target:input", source: "source", sourceHandle: "value", target: "target", targetHandle: "input", type: "default" },
      ]);
    });

    it("previews a different pair in range straight away", () => {
      const document = shakenGraph();
      document.nodes.push({ id: "other", type: "test.target", position: { x: 260, y: 200 }, data: { title: "Other", __pins: [floatInput] } });
      const graph = renderDragGraph(document);
      graph.start();
      shake(graph);
      expect(graph.wires()).toEqual([]);
      // The other input is 10 right of and 6 below the output; the target's is far above.
      graph.move({ x: 150, y: 194 });
      expect(graph.previews()).toHaveLength(1);
      graph.stop({ x: 150, y: 194 });
      expect(graph.emitted.at(-1)?.edges.map((edge) => edge.id)).toEqual(["e:source:value:other:input"]);
    });

    it("detects a second shake in the same drag", () => {
      const document = shakenGraph();
      const graph = renderDragGraph(document);
      graph.start();
      shake(graph);
      expect(graph.wires()).toEqual([]);
      // The host puts the wire back while the node is still held.
      graph.setGraph({ ...document, nodes: document.nodes.map((node) => node.id === "source" ? { ...node, position: { x: 120, y: 0 } } : node) });
      expect(graph.wires()).toEqual(["link"]);
      shake(graph);
      expect(graph.wires()).toEqual([]);
      graph.release({ x: 0, y: 0 });
      expect(graph.emitted).toHaveLength(1);
      expect(graph.emitted[0]?.edges).toEqual([]);
    });

    it("saves the broken wires and the move as one change, also after Escape ended the suggestions", () => {
      for (const escape of [false, true]) {
        const graph = renderDragGraph(shakenGraph());
        graph.start();
        shake(graph);
        if (escape) fireEvent.keyDown(window, { key: "Escape" });
        graph.release({ x: 0, y: 40 });
        expect(graph.emitted).toHaveLength(1);
        expect(graph.emitted[0]?.edges).toEqual([]);
        expect(graph.emitted[0]?.nodes.find((node) => node.id === "source")?.position).toEqual({ x: 0, y: 40 });
        graph.unmount();
      }
    });

    it("puts the wires back when a second finger cancels the drag or the graph becomes read-only", () => {
      const pinched = renderDragGraph(shakenGraph());
      pinched.start();
      shake(pinched);
      const canvas = pinched.container.querySelector(".react-flow__pane")!;
      const held = pinched.container.querySelector('.react-flow__node[data-id="source"]')!;
      const touches = [{ identifier: 1, clientX: 10, clientY: 10, target: held }, { identifier: 2, clientX: 90, clientY: 10, target: canvas }];
      fireEvent.touchStart(canvas, { touches, targetTouches: touches, changedTouches: touches });
      pinched.release({ x: 0, y: 40 });
      expect(pinched.wires()).toEqual(["link"]);
      expect(pinched.emitted).toEqual([]);
      pinched.unmount();

      const locked = renderDragGraph(shakenGraph());
      locked.start();
      shake(locked);
      locked.setProps({ readOnly: true });
      expect(locked.wires()).toEqual(["link"]);
      expect(locked.emitted).toEqual([]);
    });
  });

  it("scales the Connection Distance with zoom: the setting at the default zoom, twice it at 100%, half it far out", () => {
    // 48px at the default zoom is 96 graph units at every zoom from 25% up.
    const at = (zoom: number, gap: number) => {
      const graph = renderDragGraph(undefined, { sessionViewport: { x: 0, y: 0, zoom } }, { assistantEnabled: true, assistantDistance: 48, shakeEnabled: true });
      graph.start();
      // The output pin's centre is 100 right of the node; the target's input is at 260.
      graph.move({ x: 160 - gap, y: 0 });
      const previews = graph.previews().length;
      graph.unmount();
      return previews;
    };
    expect(at(1, 80)).toBe(1);
    expect(at(1, 110)).toBe(0);
    expect(at(0.25, 90)).toBe(1);
    expect(at(0.25, 110)).toBe(0);
    // At 10% the scale stops at half: 24px on screen, 240 graph units.
    expect(at(0.1, 230)).toBe(1);
    expect(at(0.1, 250)).toBe(0);
  });

  it("keeps discovering nearby pins after the host refreshes a drag that started out of range", () => {
    const graph = renderDragGraph(undefined, { commitPositionsOnDragEnd: false });
    graph.start();
    graph.move({ x: 10, y: 0 });
    const earlierPosition = graph.emitted.at(-1)!;
    graph.move({ x: 20, y: 0 });
    expect(graph.previews()).toHaveLength(0);

    // A host render can arrive after the pointer has already advanced again.
    graph.setGraph(earlierPosition);
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    graph.move({ x: -1000, y: 0 });
    expect(graph.previews()).toHaveLength(0);
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    graph.stop();
    expect(graph.emitted.at(-1)?.edges).toHaveLength(1);
  });

  it("requires a fresh preview after a host refresh before connecting on release", () => {
    const graph = renderDragGraph();
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);

    const refreshed = graphWithFreePins();
    refreshed.nodes[0]!.position = { x: 130, y: 0 };
    refreshed.nodes[1]!.data.title = "Refreshed Target";
    graph.setGraph(refreshed);
    expect(graph.previews()).toHaveLength(0);
    graph.stop();
    expect(graph.emitted).toEqual([]);
  });

  it("previews without saving, clears when moving away, and commits the final position on release", () => {
    const graph = renderDragGraph(undefined, {
      defaultEdgeOptions: { type: "smoothstep" },
    });
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    expect(graph.previews()[0]?.style.opacity).toBe("0.5");
    // As thick as the data wire it becomes.
    expect(graph.previews()[0]?.style.strokeWidth).toBe("var(--graph-wire-data, 4px)");
    expect(graph.previews()[0]?.style.pointerEvents).toBe("none");
    expect(graph.emitted).toEqual([]);

    graph.move({ x: 0, y: 0 });
    expect(graph.previews()).toHaveLength(0);
    expect(graph.emitted).toEqual([]);

    graph.move();
    graph.stop({ x: 140, y: 10 });
    expect(graph.previews()).toHaveLength(0);
    expect(graph.emitted).toHaveLength(1);
    expect(graph.emitted[0]?.edges).toEqual([
      {
        id: "e:source:value:target:input",
        source: "source",
        sourceHandle: "value",
        target: "target",
        targetHandle: "input",
        type: "smoothstep",
      },
    ]);
    expect(
      graph.emitted[0]?.nodes.find((node) => node.id === "source")?.position,
    ).toEqual({ x: 140, y: 10 });
    expect(
      graph.emitted[0]?.nodes.find((node) => node.id === "target")?.position,
    ).toEqual({ x: 260, y: 0 });
  });

  it.each(["Escape", "pointercancel", "secondTouch"])(
    "%s cancels suggestions for the rest of the gesture",
    (event) => {
      const graph = renderDragGraph();
      graph.start();
      graph.move();
      expect(graph.previews()).toHaveLength(1);
      if (event === "Escape") {
        fireEvent.keyDown(document, { key: "Escape" });
      } else if (event === "secondTouch") {
        fireEvent.touchStart(document, {
          touches: [{ identifier: 1 }, { identifier: 2 }],
        });
      } else {
        fireEvent(document, new Event("pointercancel", { bubbles: true }));
      }
      expect(graph.previews()).toHaveLength(0);
      graph.move();
      graph.stop();
      expect(graph.previews()).toHaveLength(0);
      expect(graph.emitted).toEqual([]);

      graph.start();
      graph.move();
      expect(graph.previews()).toHaveLength(1);
    },
  );

  it.each([{ readOnly: true }, { nodesDraggable: false }])(
    "cancels an active preview when editing is disabled by %j",
    (props) => {
      const graph = renderDragGraph();
      graph.start();
      graph.move();
      expect(graph.previews()).toHaveLength(1);
      graph.setProps(props);
      expect(graph.previews()).toHaveLength(0);
      graph.stop();
      graph.start();
      graph.move();
      graph.stop();
      expect(graph.previews()).toHaveLength(0);
      expect(graph.emitted).toEqual([]);
    },
  );

  it("rechecks the host veto on release", () => {
    let allowed = true;
    const graph = renderDragGraph(undefined, { canConnect: () => allowed });
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    allowed = false;
    graph.stop();
    expect(graph.previews()).toHaveLength(0);
    expect(graph.emitted).toEqual([]);
  });

  it("skips disabled nodes even when their handles remain measured", () => {
    const document = graphWithFreePins();
    document.nodes[1]!.data.__disabled = true;
    const graph = renderDragGraph(document);
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(0);
    graph.stop();
    expect(graph.emitted).toEqual([]);
  });

  it("previews a suggestion from the rendered pin resolution without solving again", () => {
    const solve = vi.spyOn(wildcardDisplay, "displayPinTypesForGraph");
    const graph = renderDragGraph();
    graph.start();
    const solves = solve.mock.calls.length;
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    expect(solve.mock.calls.length).toBe(solves);
  });

  it("resolves a proposed wire once while successive moves keep proposing it", () => {
    // Two suggestions: the second is checked against the wildcard types the first one would resolve.
    const document = graphWithFreePins();
    document.nodes[0]!.data.__pins = [
      { ...floatOutput, id: "number" },
      { ...floatOutput, id: "text", type: { kind: "string" } },
    ];
    document.nodes[1]!.data.__pins = [
      { ...floatInput, id: "a", type: { kind: "resolvingWildcard" } },
      { ...floatInput, id: "b", type: { kind: "resolvingWildcard" } },
    ];
    const solve = vi.spyOn(wildcardDisplay, "displayPinTypesForGraph");
    const graph = renderDragGraph(document);
    graph.start();
    graph.move({ x: 130, y: 0 });
    expect(graph.previews()).toHaveLength(1);
    const solves = solve.mock.calls.length;
    for (const x of [131, 133, 136]) graph.move({ x, y: 0 });
    expect(graph.previews()).toHaveLength(1);
    expect(solve.mock.calls.length).toBe(solves);
  });

  it("previews and saves only mutually compatible wildcard connections", () => {
    const document = graphWithFreePins();
    document.nodes[0]!.data.__pins = [
      { ...floatOutput, id: "number" },
      { ...floatOutput, id: "text", type: { kind: "string" } },
    ];
    document.nodes[1]!.data.__pins = [
      { ...floatInput, id: "a", type: { kind: "resolvingWildcard" } },
      { ...floatInput, id: "b", type: { kind: "resolvingWildcard" } },
    ];
    const graph = renderDragGraph(document);
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    graph.stop();
    expect(graph.emitted).toHaveLength(1);
    expect(graph.emitted[0]?.edges).toEqual([
      {
        id: "e:source:number:target:a",
        source: "source",
        sourceHandle: "number",
        target: "target",
        targetHandle: "a",
        type: "default",
      },
    ]);
    const target = graph.emitted[0]?.nodes.find((node) => node.id === "target");
    expect(target?.data.__pins).toEqual([
      { ...floatInput, id: "a", type: { kind: "resolvingWildcard" } },
      { ...floatInput, id: "b", type: { kind: "resolvingWildcard" } },
    ]);
  });

  it("ignores stale measured handles with no corresponding pin metadata", () => {
    const document = graphWithFreePins();
    delete document.nodes[0]!.data.__pins;
    const graph = renderDragGraph(document, { canConnect: () => false });
    graph.setMeasurements("source", [floatOutput]);
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(0);
    graph.stop();
    expect(graph.emitted).toEqual([]);
  });

  it("follows a stationary node whose handles are measured again during the drag", () => {
    const graph = renderDragGraph();
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);

    // The target's input moves to its top edge, which no longer faces the dragged output.
    graph.setMeasurements("target", [{ ...floatInput, side: Position.Top }]);
    graph.move({ x: 131, y: 0 });
    expect(graph.previews()).toHaveLength(0);

    graph.setMeasurements("target", [floatInput]);
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    graph.stop();
    expect(graph.emitted.at(-1)?.edges).toHaveLength(1);
  });

  it("leaves overlapping input/output state plates to their own gestures", () => {
    const document = graphWithFreePins();
    document.nodes[0]!.data.__pins = [floatOutput, floatInput];
    const graph = renderDragGraph(document);
    graph.setMeasurements("source", [
      { ...floatOutput, side: Position.Right },
      { ...floatInput, side: Position.Right },
    ]);
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(0);
    graph.stop();
    expect(graph.emitted).toEqual([]);
  });

  it("never proposes or makes a connection the host would convert", () => {
    const document = graphWithFreePins();
    document.nodes[0]!.data.__pins = [{ ...floatOutput, type: { kind: "objectRef", classId: "Actor" } }];
    const pinConversion = vi.fn(() => ({
      label: "Convert to Float",
      paletteNode: { id: "test.convert", title: "Convert", category: "test", pins: [] },
      inPinId: "in",
      outPinId: "out",
    }));
    const graph = renderDragGraph(document, { pinConversion });
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(0);
    graph.stop();
    expect(graph.emitted).toEqual([]);
    expect(pinConversion).not.toHaveBeenCalled();
  });
});

const execIn: SerializedPin = { id: "exec", name: "Exec", kind: "exec", direction: "in", type: { kind: "exec" } };
const execOut: SerializedPin = { id: "then", name: "Then", kind: "exec", direction: "out", type: { kind: "exec" } };

function graphNode(id: string, position: Node["position"], pins: SerializedPin[]): GraphDocument["nodes"][number] {
  return { id, type: `test.${id}`, position, data: { title: id, __pins: pins } };
}

function wire(source: string, sourceHandle: string, target: string, targetHandle: string) {
  return { id: `e:${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle, type: "default" };
}

describe("GraphEditor proximity dragging onto wired pins", () => {
  it("previews swapping an exclusive data input's wire, dims it, and swaps it on release", () => {
    const document = graphWithFreePins();
    document.nodes.push(graphNode("other", { x: 0, y: 400 }, [floatOutput]));
    document.edges = [wire("other", "value", "target", "input")];
    const graph = renderDragGraph(document);
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    expect(graph.replaced()).toEqual(["e:other:value:target:input"]);
    expect(graph.emitted).toEqual([]);

    graph.move({ x: 0, y: 0 });
    expect(graph.previews()).toHaveLength(0);
    expect(graph.replaced()).toEqual([]);

    graph.move();
    graph.stop();
    expect(graph.replaced()).toEqual([]);
    expect(graph.emitted).toHaveLength(1);
    expect(graph.emitted[0]?.edges).toEqual([wire("source", "value", "target", "input")]);
  });

  it("adds a second wire to an execution input", () => {
    const document: GraphDocument = {
      nodes: [
        graphNode("source", { x: 0, y: 0 }, [execOut]),
        graphNode("target", { x: 260, y: 0 }, [execIn]),
        graphNode("other", { x: 0, y: 400 }, [execOut]),
      ],
      edges: [wire("other", "then", "target", "exec")],
    };
    const graph = renderDragGraph(document);
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    expect(graph.replaced()).toEqual([]);
    graph.stop();
    expect(graph.emitted.at(-1)?.edges).toEqual([wire("other", "then", "target", "exec"), wire("source", "then", "target", "exec")]);
  });

  it("swaps a single-wire execution output's wire and says so", () => {
    const document: GraphDocument = {
      nodes: [
        graphNode("source", { x: 0, y: 0 }, [execOut]),
        graphNode("target", { x: 260, y: 0 }, [execIn]),
        graphNode("far", { x: 900, y: 400 }, [execIn]),
      ],
      edges: [wire("source", "then", "far", "exec")],
    };
    const graph = renderDragGraph(document, { singleExecOutputOnConnect: true });
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(1);
    expect(graph.replaced()).toEqual(["e:source:then:far:exec"]);
    expect(graph.queryByTestId("graph-notice")).toBeNull();
    graph.stop();
    expect(graph.emitted.at(-1)?.edges).toEqual([wire("source", "then", "target", "exec")]);
    expect(graph.getByTestId("graph-notice").textContent).toBe("Replaced the existing wire. Use a Sequence to run several.");
  });

  it("adds a farther wire to an execution input whose wire is in range", () => {
    const document: GraphDocument = {
      nodes: [
        graphNode("source", { x: 300, y: 400 }, [execIn]),
        // After the move, `a`'s output is 30 from the dragged input and `b`'s 42.
        graphNode("a", { x: 0, y: 0 }, [execOut]),
        graphNode("b", { x: 0, y: 30 }, [execOut]),
      ],
      edges: [wire("a", "then", "source", "exec")],
    };
    const graph = renderDragGraph(document);
    graph.start();
    graph.move({ x: 130, y: 0 });
    expect(graph.previews()).toHaveLength(1);
    expect(graph.replaced()).toEqual([]);
    graph.stop({ x: 130, y: 0 });
    expect(graph.emitted.at(-1)?.edges).toEqual([wire("a", "then", "source", "exec"), wire("b", "then", "source", "exec")]);
  });

  it("leaves a wire in range alone when a farther pin competes for the same output", () => {
    const document: GraphDocument = {
      nodes: [
        graphNode("source", { x: 0, y: 0 }, [execOut]),
        // After the move, `near` is 20 from the output and `target` 30.
        graphNode("near", { x: 250, y: 0 }, [execIn]),
        graphNode("target", { x: 260, y: 0 }, [execIn]),
      ],
      edges: [wire("source", "then", "near", "exec")],
    };
    const graph = renderDragGraph(document, { singleExecOutputOnConnect: true });
    graph.start();
    graph.move();
    expect(graph.previews()).toHaveLength(0);
    expect(graph.replaced()).toEqual([]);
    graph.stop();
    expect(graph.emitted.at(-1)?.edges ?? document.edges).toEqual([wire("source", "then", "near", "exec")]);
  });
});

describe("GraphEditor dropping a node onto an execution wire", () => {
  // `a`'s output and `b`'s input sit level at y 32; the dragged node's exec pins are 100 apart.
  function wiredGraph(bX = 600, pins: { a: SerializedPin; b: SerializedPin } = { a: execOut, b: execIn }): GraphDocument {
    return {
      nodes: [
        graphNode("source", { x: 300, y: 400 }, [execIn, execOut]),
        graphNode("a", { x: 0, y: 0 }, [pins.a]),
        graphNode("b", { x: bX, y: 0 }, [pins.b]),
      ],
      edges: [wire("a", pins.a.id, "b", pins.b.id)],
    };
  }
  const inserted = [wire("a", "then", "source", "exec"), wire("source", "then", "b", "exec")];

  it("previews the node wired in between, dims the wire, and inserts it on release", () => {
    const graph = renderDragGraph(wiredGraph());
    graph.start();
    graph.move({ x: 300, y: 10 });
    expect(graph.previews()).toHaveLength(2);
    expect(graph.replaced()).toEqual(["e:a:then:b:exec"]);
    // Both halves are as thick as the execution wire they replace.
    expect(Array.from(graph.previews(), (path) => path.style.strokeWidth)).toEqual([
      "var(--graph-wire-exec, 5px)",
      "var(--graph-wire-exec, 5px)",
    ]);
    expect(graph.emitted).toEqual([]);

    graph.move({ x: 300, y: 200 });
    expect(graph.previews()).toHaveLength(0);
    expect(graph.replaced()).toEqual([]);

    graph.move({ x: 300, y: 10 });
    graph.stop({ x: 300, y: 10 });
    expect(graph.replaced()).toEqual([]);
    expect(graph.emitted).toHaveLength(1);
    expect(graph.emitted[0]?.edges).toEqual(inserted);
    expect(graph.emitted[0]?.nodes.find((node) => node.id === "source")?.position).toEqual({ x: 300, y: 10 });
  });

  it("inserts at the snapped position with Snapped Nodes", () => {
    const graph = renderDragGraph(wiredGraph(), {}, { assistantEnabled: true, assistantDistance: 24, shakeEnabled: true, nodeSnapGrid: 10 });
    graph.start();
    graph.move({ x: 303, y: 4 });
    expect(graph.previews()).toHaveLength(2);
    graph.release({ x: 303, y: 4 });
    const last = graph.emitted.at(-1);
    expect(last?.edges).toEqual(inserted);
    expect(last?.nodes.find((node) => node.id === "source")?.position).toEqual({ x: 300, y: 0 });
  });

  it.each([
    // The output is 60 past the end of the wire.
    { name: "only the input is near the wire", document: () => wiredGraph(), at: { x: 560, y: 0 }, props: {} },
    // The input is 41 from the wire's end, the output 117.
    { name: "the wire is too short for the node", document: () => wiredGraph(150), at: { x: 160, y: 40 }, props: {} },
    {
      name: "the host refuses one half",
      document: () => wiredGraph(),
      at: { x: 300, y: 10 },
      props: { canConnect: (connection: { target: string }) => connection.target !== "b" },
    },
    { name: "the wire carries data", document: () => wiredGraph(600, { a: floatOutput, b: floatInput }), at: { x: 300, y: 10 }, props: {} },
  ])("offers no insertion when $name", ({ document, at, props }) => {
    const initial = document();
    const graph = renderDragGraph(initial, props);
    graph.start();
    graph.move(at);
    expect(graph.previews()).toHaveLength(0);
    expect(graph.replaced()).toEqual([]);
    graph.stop(at);
    expect(graph.emitted.at(-1)?.edges ?? initial.edges).toEqual(initial.edges);
  });

  it.each([
    // `c`'s output is 14 from the dragged input, nearer than the wire's 40.
    { name: "prefers a nearer pin to the wire", cY: 30, previews: 1, replaced: [], edges: [wire("a", "then", "b", "exec"), wire("c", "then", "source", "exec")] },
    { name: "inserts when the other pin is far", cY: -300, previews: 2, replaced: ["e:a:then:b:exec"], edges: inserted },
  ])("$name", ({ cY, previews, replaced, edges }) => {
    const document = wiredGraph();
    document.nodes.push(graphNode("c", { x: 150, y: cY }, [execOut]));
    const graph = renderDragGraph(document);
    graph.start();
    // Both dragged pins are 40 below the wire.
    graph.move({ x: 260, y: 40 });
    expect(graph.previews()).toHaveLength(previews);
    expect(graph.replaced()).toEqual(replaced);
    graph.stop({ x: 260, y: 40 });
    expect(graph.emitted.at(-1)?.edges).toEqual(edges);
  });
});
