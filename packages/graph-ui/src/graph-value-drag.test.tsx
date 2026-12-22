import { useLayoutEffect, useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import type { GraphCanvasDropApi } from "./graph-canvas-api";
import type { GraphDocument, SerializedPin } from "./graph-types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const stringPin = (id: string, direction: "in" | "out"): SerializedPin => ({
  id,
  name: id,
  kind: "data",
  direction,
  type: { kind: "string" },
});

/** `src`'s text output feeds `log`'s message input; `log` sits at x 400. */
function wiredGraph(): GraphDocument {
  return {
    nodes: [
      { id: "src", type: "test.src", position: { x: 0, y: 0 }, data: { title: "Source", __pins: [stringPin("text", "out")] } },
      { id: "log", type: "test.log", position: { x: 400, y: 0 }, data: { title: "Log", __pins: [stringPin("message", "in")] } },
    ],
    edges: [{ id: "e:src:text:log:message", source: "src", sourceHandle: "text", target: "log", targetHandle: "message" }],
  };
}

const getNode = (): GraphDocument["nodes"][number] => ({
  id: "get-name",
  type: "variables.get",
  position: { x: 0, y: 0 },
  data: { title: "Get Name", __pins: [stringPin("value", "out")] },
});

function rect(left: number, top: number, width: number, height: number) {
  return () => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;
}

/** jsdom measures nothing: the returned function reports every node's size to React Flow, as a browser does by itself. */
function stubMeasurement(): () => void {
  const report = stubObservedNodes();
  return () => act(report);
}

/** As `stubMeasurement`, for a report made while React is at work. */
function stubObservedNodes(): () => void {
  const observed = new Map<Element, ResizeObserverCallback>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly report: ResizeObserverCallback) {}
    observe(element: Element) {
      if (element.classList.contains("react-flow__node")) observed.set(element, this.report);
    }
    unobserve(element: Element) {
      observed.delete(element);
    }
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
  return () => {
    for (const [target, report] of [...observed]) report([{ target } as ResizeObserverEntry], {} as ResizeObserver);
  };
}

/** Whether the canvas draws a node, and the ids of the wires it draws. */
function drawn(container: HTMLElement) {
  return {
    node: (id: string) =>
      getComputedStyle(container.querySelector(`.react-flow__node[data-id="${id}"]`)!).visibility === "visible",
    wires: () => [...container.querySelectorAll(".react-flow__edge")].map((edge) => edge.getAttribute("data-id")),
  };
}

const DROPPED_WIRE = "e:get-name:value:log:message";

async function renderCanvas(props: Partial<Parameters<typeof GraphEditor>[0]> = {}, beside?: ReactNode) {
  const onCanvasApi = vi.fn<(api: GraphCanvasDropApi | null) => void>();
  const onChange = vi.fn();
  const view = render(
    <>
      <GraphEditor
        initialGraph={wiredGraph()}
        sessionViewport={{ x: 0, y: 0, zoom: 0.5 }}
        onCanvasApi={onCanvasApi}
        onChange={onChange}
        {...props}
      />
      {beside}
    </>,
  );
  await waitFor(() => expect(onCanvasApi.mock.calls.at(-1)?.[0]).toBeTruthy());
  // jsdom lays nothing out: the canvas fills 800 x 600 and the message input's centre is at (400, 100).
  view.getByTestId("graph-editor").getBoundingClientRect = rect(0, 0, 800, 600);
  const input = view.container.querySelector('[data-id="log"] [data-handleid="message"]')!;
  input.getBoundingClientRect = rect(390, 90, 20, 20);
  return { ...view, api: onCanvasApi.mock.calls.at(-1)![0]!, onChange, input };
}

describe("GraphEditor value drag", () => {
  it("snaps to a compatible input within the snap radius, previewing the wire and highlighting the input", async () => {
    const { api, container, input } = await renderCanvas();
    const preview = () => container.querySelector('[data-testid="graph-value-drop-preview"]');
    const highlighted = () => container.querySelectorAll("[data-pin-drop-target]");

    let target: unknown;
    act(() => {
      target = api.valueDrag!.move(330, 110, stringPin("value", "out"));
    });
    // The input already has a wire: a new one replaces it, as a dragged wire's does.
    expect(target).toEqual({ nodeId: "log", pinId: "message" });
    expect(preview()).not.toBeNull();
    expect(highlighted()).toHaveLength(1);
    expect(highlighted()[0]!.contains(input) || highlighted()[0] === input).toBe(true);

    // Beyond 96 px at the default zoom, and a type the input refuses: nothing, and the preview goes.
    act(() => {
      target = api.valueDrag!.move(300, 100, stringPin("value", "out"));
    });
    expect(target).toBeNull();
    expect(preview()).toBeNull();
    expect(highlighted()).toHaveLength(0);
    act(() => {
      target = api.valueDrag!.move(390, 100, { ...stringPin("value", "out"), type: { kind: "float" } });
    });
    expect(target).toBeNull();

    act(() => {
      api.valueDrag!.move(390, 100, stringPin("value", "out"));
    });
    act(() => api.valueDrag!.end());
    expect(preview()).toBeNull();
    expect(highlighted()).toHaveLength(0);
  });

  it("drops the node left of the input, wired to it in place of its old wire and selected, as one change", async () => {
    const measure = stubMeasurement();
    const { api, container, onChange } = await renderCanvas();
    const { node, wires } = drawn(container);
    let dropped = false;
    act(() => {
      dropped = api.valueDrag!.drop(380, 100, getNode(), "value");
    });
    expect(dropped).toBe(true);
    // Measured where it was estimated to go, so not level with the input yet: neither it nor its wire shows there.
    measure();
    expect(node("log")).toBe(true);
    expect(node("get-name")).toBe(false);
    expect(wires()).toEqual([]);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(node("get-name")).toBe(true));
    expect(wires()).toEqual([DROPPED_WIRE]);
    expect(container.querySelector('.react-flow__node[data-id="get-name"]')!.classList).toContain("selected");
    const graph = onChange.mock.calls[0]![0] as GraphDocument;
    const placed = graph.nodes.find((node) => node.id === "get-name");
    expect(placed?.type).toBe("variables.get");
    expect(placed!.position.x).toBeLessThan(400);
    expect(graph.edges.map((edge) => [edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual([
      ["get-name", "value", "log", "message"],
    ]);
    // What hid them is the canvas's own.
    expect(Object.keys(placed!).sort()).toEqual(["data", "id", "position", "type"]);
    expect(graph.edges[0]).not.toHaveProperty("hidden");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("shows a dropped node that was measured only after it was placed", async () => {
    const measure = stubMeasurement();
    const { api, container, onChange } = await renderCanvas();
    act(() => {
      api.valueDrag!.drop(380, 100, getNode(), "value");
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    // Committed where it was estimated to go; React may still be drawing that commit when the host hears of it.
    await waitFor(() => {
      measure();
      expect(drawn(container).node("get-name")).toBe(true);
    });
    await waitFor(() => expect(drawn(container).wires()).toEqual([DROPPED_WIRE]));
  });

  it("draws the wire of a dropped node measured while its commit reaches React Flow", async () => {
    // React Flow then takes the commit's unmeasured copy after the measurement, and forgets where the pins are.
    const report = stubObservedNodes();
    let committed = () => {};
    function MeasuredInCommit() {
      const [commits, setCommits] = useState(0);
      useLayoutEffect(() => {
        committed = () => setCommits((count) => count + 1);
        if (commits > 0) report();
      }, [commits]);
      return null;
    }
    const onChange = vi.fn(() => committed());
    const { api, container } = await renderCanvas({ onChange }, <MeasuredInCommit />);
    act(() => {
      api.valueDrag!.drop(380, 100, getNode(), "value");
    });
    await waitFor(() => expect(drawn(container).node("get-name")).toBe(true));
    expect(onChange).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(drawn(container).wires()).toEqual([DROPPED_WIRE]));
  });

  it("shows the copies of a node duplicated with its wire before its drop is placed", async () => {
    const measure = stubMeasurement();
    const { api, container, getByTestId } = await renderCanvas();
    fireEvent.pointerDown(getByTestId("graph-editor"));
    act(() => {
      api.valueDrag!.drop(380, 100, getNode(), "value");
    });
    // The dropped node is selected; Ctrl+click adds the node its wire ends at, then Ctrl+D copies both.
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(container.querySelector('.react-flow__node[data-id="log"]')!);
    fireEvent.keyDown(document.body, { key: "d", code: "KeyD", ctrlKey: true });
    const copies = () => [...container.querySelectorAll(".react-flow__node")]
      .map((entry) => entry.getAttribute("data-id")!)
      .filter((id) => id.includes("-copy-"));
    expect(copies()).toHaveLength(2);
    measure();
    expect(copies().filter((id) => !drawn(container).node(id))).toEqual([]);
    expect(drawn(container).wires()).toHaveLength(1);
    await waitFor(() => expect(drawn(container).wires()).toHaveLength(2));
  });

  it("places nothing where the release snaps to no input", async () => {
    const { api, onChange } = await renderCanvas();
    let dropped = true;
    act(() => {
      dropped = api.valueDrag!.drop(100, 500, getNode(), "value");
    });
    expect(dropped).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("neither snaps nor drops on a read-only canvas", async () => {
    const { api, onChange, container } = await renderCanvas({ readOnly: true });
    let target: unknown = "unset";
    let dropped = true;
    act(() => {
      target = api.valueDrag!.move(390, 100, stringPin("value", "out"));
      dropped = api.valueDrag!.drop(390, 100, getNode(), "value");
    });
    expect(target).toBeNull();
    expect(dropped).toBe(false);
    expect(container.querySelector('[data-testid="graph-value-drop-preview"]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
