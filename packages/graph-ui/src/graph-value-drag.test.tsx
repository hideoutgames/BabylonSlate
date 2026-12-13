import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import type { GraphCanvasDropApi } from "./graph-canvas-api";
import type { GraphDocument, SerializedPin } from "./graph-types";

afterEach(cleanup);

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

async function renderCanvas(props: Partial<Parameters<typeof GraphEditor>[0]> = {}) {
  const onCanvasApi = vi.fn<(api: GraphCanvasDropApi | null) => void>();
  const onChange = vi.fn();
  const view = render(
    <GraphEditor
      initialGraph={wiredGraph()}
      sessionViewport={{ x: 0, y: 0, zoom: 0.5 }}
      onCanvasApi={onCanvasApi}
      onChange={onChange}
      {...props}
    />,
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
    const { api, onChange } = await renderCanvas();
    let dropped = false;
    act(() => {
      dropped = api.valueDrag!.drop(380, 100, getNode(), "value");
    });
    expect(dropped).toBe(true);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const graph = onChange.mock.calls[0]![0] as GraphDocument;
    const placed = graph.nodes.find((node) => node.id === "get-name");
    expect(placed?.type).toBe("variables.get");
    expect(placed!.position.x).toBeLessThan(400);
    expect(graph.edges.map((edge) => [edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual([
      ["get-name", "value", "log", "message"],
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(onChange).toHaveBeenCalledTimes(1);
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
