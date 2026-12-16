import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import { GraphInteractionSettingsContext } from "./graph-interaction-settings";
import type { GraphConnectionRequest, GraphDocument, PaletteNode, PinConversion } from "./graph-types";

afterEach(cleanup);

/** Tap To Connect: tap an output, then an input. */
function renderTapToConnect(ui: ReactElement) {
  return render(
    <GraphInteractionSettingsContext.Provider
      value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
    >
      {ui}
    </GraphInteractionSettingsContext.Provider>,
  );
}

const pinOf = (id: string, direction: "in" | "out", kind: string) => ({
  id, name: id, kind: "data" as const, direction, type: { kind },
});

function graph(): GraphDocument {
  return {
    nodes: [
      { id: "vector", type: "test.vector", position: { x: 0, y: 0 }, data: { __pins: [pinOf("out", "out", "vec3")] } },
      { id: "count", type: "test.count", position: { x: 0, y: 200 }, data: { __pins: [pinOf("out", "out", "int")] } },
      { id: "list", type: "test.list", position: { x: 600, y: 0 }, data: { __pins: [pinOf("item", "in", "int")] } },
    ],
    edges: [],
  };
}

function tap(container: HTMLElement, node: string, pin: string, side: "left" | "right") {
  fireEvent.click(container.querySelector(`[data-id="${node}"] [data-handleid="${pin}"][data-handlepos="${side}"]`)!);
}

const lastEdges = (onChange: ReturnType<typeof vi.fn>) =>
  (onChange.mock.calls.at(-1)?.[0] as GraphDocument | undefined)?.edges ?? [];

describe("host-resolved connections", () => {
  it("hands a wire the pins refuse to the host instead of adding it, with the pins and the wire it would add", () => {
    const onChange = vi.fn();
    const canResolveConnection = vi.fn(() => true);
    const onResolveConnection = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={graph()}
        onChange={onChange}
        canResolveConnection={canResolveConnection}
        onResolveConnection={onResolveConnection}
      />,
    );
    tap(container, "vector", "out", "right");
    tap(container, "list", "item", "left");
    expect(onResolveConnection).toHaveBeenCalledTimes(1);
    const request = onResolveConnection.mock.calls[0]![0] as GraphConnectionRequest;
    expect(request).toMatchObject({
      source: "vector",
      sourceHandle: "out",
      target: "list",
      targetHandle: "item",
      sourcePin: { id: "out", type: { kind: "vec3" } },
      targetPin: { id: "item", type: { kind: "int" } },
      edge: { source: "vector", sourceHandle: "out", target: "list", targetHandle: "item" },
    });
    expect(request.edge.id).toEqual(expect.any(String));
    expect(lastEdges(onChange)).toEqual([]);
  });

  it("refuses the wire as before when the host cannot resolve it", () => {
    const onChange = vi.fn();
    const onResolveConnection = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={graph()}
        onChange={onChange}
        canResolveConnection={() => false}
        onResolveConnection={onResolveConnection}
      />,
    );
    tap(container, "vector", "out", "right");
    tap(container, "list", "item", "left");
    expect(onResolveConnection).not.toHaveBeenCalled();
    expect(lastEdges(onChange)).toEqual([]);
  });

  it("refuses the wire as before without the host callbacks", () => {
    const onChange = vi.fn();
    const canResolveConnection = vi.fn(() => true);
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={graph()} onChange={onChange} canResolveConnection={canResolveConnection} />,
    );
    tap(container, "vector", "out", "right");
    tap(container, "list", "item", "left");
    expect(canResolveConnection).not.toHaveBeenCalled();
    expect(lastEdges(onChange)).toEqual([]);
  });

  it("wires a compatible pair itself without asking the host", () => {
    const onChange = vi.fn();
    const canResolveConnection = vi.fn(() => true);
    const onResolveConnection = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={graph()}
        onChange={onChange}
        canResolveConnection={canResolveConnection}
        onResolveConnection={onResolveConnection}
      />,
    );
    tap(container, "count", "out", "right");
    tap(container, "list", "item", "left");
    expect(onResolveConnection).not.toHaveBeenCalled();
    expect(canResolveConnection).not.toHaveBeenCalled();
    expect(lastEdges(onChange)).toEqual([
      expect.objectContaining({ source: "count", sourceHandle: "out", target: "list", targetHandle: "item" }),
    ]);
  });

  it("prefers the host's conversion node over resolving the wire", () => {
    const toInt: PaletteNode = {
      id: "test.length",
      title: "Length",
      category: "math",
      pure: true,
      pins: [pinOf("in", "in", "vec3"), pinOf("out", "out", "int")],
    };
    const conversion: PinConversion = { label: "Convert to Int", paletteNode: toInt, inPinId: "in", outPinId: "out" };
    const onChange = vi.fn();
    const onResolveConnection = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={graph()}
        onChange={onChange}
        pinConversion={() => conversion}
        canResolveConnection={() => true}
        onResolveConnection={onResolveConnection}
      />,
    );
    tap(container, "vector", "out", "right");
    tap(container, "list", "item", "left");
    expect(onResolveConnection).not.toHaveBeenCalled();
    expect(lastEdges(onChange)).toHaveLength(2);
  });

  it("resolves nothing on a read-only canvas", () => {
    const canResolveConnection = vi.fn(() => true);
    const onResolveConnection = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={graph()}
        readOnly
        canResolveConnection={canResolveConnection}
        onResolveConnection={onResolveConnection}
      />,
    );
    tap(container, "vector", "out", "right");
    tap(container, "list", "item", "left");
    expect(canResolveConnection).not.toHaveBeenCalled();
    expect(onResolveConnection).not.toHaveBeenCalled();
  });
});
