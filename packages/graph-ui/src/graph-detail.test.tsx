import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useStoreApi } from "@xyflow/react";
import { afterEach, describe, expect, it } from "vitest";
import { GraphEditor } from "./graph-editor";
import { GRAPH_COMPACT_MIN_NODES, initialGraphDetail, nextGraphDetail, type GraphDetail } from "./graph-detail";
import type { GraphDocument } from "./graph-types";

afterEach(cleanup);

const MANY = GRAPH_COMPACT_MIN_NODES;

describe("graph detail", () => {
  it("starts compact only below the compact threshold (a 16px pin name under 5.6 screen px)", () => {
    expect(initialGraphDetail(1, MANY)).toBe("full");
    expect(initialGraphDetail(0.4, MANY)).toBe("full");
    expect(initialGraphDetail(0.36, MANY)).toBe("full");
    expect(initialGraphDetail(0.34, MANY)).toBe("compact");
    expect(initialGraphDetail(0.1, MANY)).toBe("compact");
  });

  it("keeps its mode between the two thresholds, so zooming about one never flips it back and forth", () => {
    const zooms = [0.5, 0.36, 0.349, 0.37, 0.39, 0.36, 0.399, 0.4, 0.38, 0.351, 0.34];
    const modes: GraphDetail[] = [];
    let mode: GraphDetail = "full";
    for (const zoom of zooms) {
      mode = nextGraphDetail(mode, zoom, MANY);
      modes.push(mode);
    }
    expect(modes).toEqual([
      "full", "full", "compact", "compact", "compact", "compact", "compact", "full", "full", "full", "compact",
    ]);
  });

  it("stays full at any zoom in a graph of fewer nodes, and leaves compact once nodes are removed", () => {
    expect(initialGraphDetail(0.1, MANY - 1)).toBe("full");
    expect(nextGraphDetail("compact", 0.1, MANY - 1)).toBe("full");
    expect(nextGraphDetail("full", 0.1, MANY)).toBe("compact");
  });
});

/** A Print-like node: exec in and out, and a string input with an inline value field. */
const logNode = (id: string, index: number): GraphDocument["nodes"][number] => ({
    id,
    type: "debug.log",
    position: { x: 0, y: index * 200 },
    data: {
      "default:message": "Hello",
      __pins: [
        { id: "execIn", name: "exec", kind: "exec", direction: "in", type: { kind: "exec" } },
        { id: "execOut", name: "then", kind: "exec", direction: "out", type: { kind: "exec" } },
        { id: "message", name: "message", kind: "data", direction: "in", type: { kind: "string" } },
      ],
    },
});
/** Enough nodes for compact drawing; `log` is the first. */
const graph: GraphDocument = {
  nodes: Array.from({ length: GRAPH_COMPACT_MIN_NODES }, (_, index) => logNode(index === 0 ? "log" : `log-${index}`, index)),
  edges: [],
};
const smallGraph: GraphDocument = { nodes: [logNode("log", 0)], edges: [] };

describe("compact canvas", () => {
  it("marks the root compact below the threshold and full again only above the upper one", () => {
    // 0.5 / 1.2 = 0.417 (full), then 0.347 (compact); back in, 0.417 is full again.
    const view = render(<GraphEditor initialGraph={graph} sessionViewport={{ x: 0, y: 0, zoom: 0.5 }} />);
    const editor = view.getByTestId("graph-editor");
    const zoomOut = view.getByRole("button", { name: "Zoom Out" });
    const zoomIn = view.getByRole("button", { name: "Zoom In" });
    expect(editor.getAttribute("data-graph-detail")).toBe("full");
    fireEvent.click(zoomOut);
    expect(editor.getAttribute("data-graph-detail")).toBe("full");
    fireEvent.click(zoomOut);
    expect(editor.getAttribute("data-graph-detail")).toBe("compact");
    fireEvent.click(zoomIn);
    expect(editor.getAttribute("data-graph-detail")).toBe("full");
  });

  it("keeps a small graph full however far out it is zoomed, so a fitted node keeps its pin names and fields", () => {
    const view = render(<GraphEditor initialGraph={smallGraph} sessionViewport={{ x: 0, y: 0, zoom: 0.2 }} />);
    expect(view.getByTestId("graph-editor").getAttribute("data-graph-detail")).toBe("full");
  });

  it("opens compact when the restored zoom is that far out", () => {
    const view = render(<GraphEditor initialGraph={graph} sessionViewport={{ x: 0, y: 0, zoom: 0.2 }} />);
    expect(view.getByTestId("graph-editor").getAttribute("data-graph-detail")).toBe("compact");
  });

  it("stops drawing pin names and value fields but keeps the title and pins (compact CSS hides only the marked parts)", () => {
    const view = render(<GraphEditor initialGraph={graph} sessionViewport={{ x: 0, y: 0, zoom: 0.2 }} />);
    const node = view.container.querySelector<HTMLElement>('.react-flow__node[data-id="log"]')!;
    const hidden = [...node.querySelectorAll("[data-graph-detail-only]")];
    // The two pin names, and the message field (with its input) as one part.
    expect(hidden.map((part) => part.getAttribute("data-pin-label") ?? "field")).toEqual(["exec", "then", "field", "message"]);
    expect(hidden.some((part) => part.querySelector("[data-pin-default]"))).toBe(true);
    // The title bar and every pin stay drawn: none sits inside a hidden part.
    const handles = [...node.querySelectorAll(".react-flow__handle")];
    expect(handles).toHaveLength(3);
    for (const kept of [node.querySelector("[data-node-title]")!, ...handles]) {
      expect(kept.closest("[data-graph-detail-only]")).toBeNull();
    }
  });

  describe("plain boxes during a zoom", () => {
    function renderWithStore(document: GraphDocument, zoom: number) {
      let store!: ReturnType<typeof useStoreApi>;
      function Probe() {
        store = useStoreApi();
        return null;
      }
      const view = render(<GraphEditor initialGraph={document} sessionViewport={{ x: 0, y: 0, zoom }} toolbarExtra={<Probe />} />);
      const editor = view.getByTestId("graph-editor");
      let changes = 0;
      const count = (records: MutationRecord[]) => {
        changes += records.filter((record) => record.attributeName === "data-graph-gesture").length;
      };
      const observer = new MutationObserver(count);
      observer.observe(editor, { attributes: true });
      const at = () => {
        const [x, y, z] = store.getState().transform;
        return { x, y, zoom: z };
      };
      return {
        boxes: () => editor.hasAttribute("data-graph-gesture"),
        changes: () => {
          count(observer.takeRecords());
          return changes;
        },
        rects: () => [...view.container.querySelectorAll(".graph-gesture-boxes rect")],
        start: (event: Event | null = new WheelEvent("wheel")) => act(() => store.getState().onMoveStart?.(event as MouseEvent, at())),
        end: (event: Event | null = new WheelEvent("wheel")) => act(() => store.getState().onMoveEnd?.(event as MouseEvent, at())),
        move: (dx: number, scale: number) => act(() => {
          const [x, y, z] = store.getState().transform;
          store.setState({ transform: [x + dx, y, z * scale] });
        }),
        store: () => store,
      };
    }

    it("keeps the boxes built while compact and shows them once a user's gesture zooms, until it ends", () => {
      const canvas = renderWithStore(graph, 0.2);
      // Built ahead (undrawn), so a gesture only has to show them: every node, at its place, in its role colour.
      const rects = canvas.rects();
      expect(rects).toHaveLength(graph.nodes.length);
      expect(rects[1]!.getAttribute("y")).toBe("200");
      expect(rects[0]!.getAttribute("data-role")).toBeTruthy();
      canvas.start();
      expect(canvas.boxes()).toBe(false);
      for (const step of [1, 2, 3]) canvas.move(step, 0.98);
      expect(canvas.boxes()).toBe(true);
      // A programmatic move inside the gesture (no event) does not end it.
      canvas.end(null);
      expect(canvas.boxes()).toBe(true);
      canvas.end();
      expect(canvas.boxes()).toBe(false);
      // One gesture, however many ticks: shown once, hidden once.
      expect(canvas.changes()).toBe(2);
    });

    it("never shows boxes for a pan, at full detail, in a small graph, or for a move with no user event", () => {
      const pan = renderWithStore(graph, 0.2);
      pan.start(new MouseEvent("mousedown"));
      pan.move(40, 1);
      pan.move(40, 1);
      expect(pan.boxes()).toBe(false);
      pan.end(new MouseEvent("mouseup"));
      cleanup();
      const full = renderWithStore(graph, 0.5);
      full.start();
      full.move(0, 0.99);
      expect(full.boxes()).toBe(false);
      expect(full.rects()).toHaveLength(0);
      cleanup();
      const small = renderWithStore(smallGraph, 0.2);
      small.start();
      small.move(0, 0.9);
      expect(small.boxes()).toBe(false);
      cleanup();
      // Wire auto-pan, fit and framing move the view without an event.
      const programmatic = renderWithStore(graph, 0.2);
      programmatic.start(null);
      programmatic.move(0, 0.9);
      expect(programmatic.boxes()).toBe(false);
    }, 30_000);

    it("does not show boxes for a node drag, which keeps its pins live", () => {
      const canvas = renderWithStore(graph, 0.2);
      const node = canvas.store().getState().nodes[0]!;
      act(() => canvas.store().getState().onNodeDragStart?.(new MouseEvent("mousedown"), node, [node]));
      expect(canvas.boxes()).toBe(false);
    });
  });
});