import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Position, ReactFlowProvider, useStoreApi, type ConnectionLineComponentProps } from "@xyflow/react";
import { useLayoutEffect } from "react";
import { GraphConnectionLine, GraphConnectionLineView } from "./connection-line";
import { GraphEditorProvider, type GraphEditorContextValue } from "./graph-editor-context";
import type { SerializedPin } from "./graph-types";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const execOut: SerializedPin = {
  id: "execOut",
  name: "then",
  kind: "exec",
  direction: "out",
  type: { kind: "exec" },
};

const execIn: SerializedPin = {
  id: "execIn",
  name: "exec",
  kind: "exec",
  direction: "in",
  type: { kind: "exec" },
};

const stringOut: SerializedPin = {
  id: "value",
  name: "value",
  kind: "data",
  direction: "out",
  type: { kind: "string" },
};

const nodes = [
  { id: "source", data: { __pins: [execOut, stringOut] } },
  { id: "log", data: { __pins: [execIn] } },
];

function mockRect(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
) {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      toJSON() {
        return {};
      },
    }),
  });
}

function mountHandles(centers: Array<{ nodeId: string; pinId: string; x: number; y: number }>) {
  for (const center of centers) {
    const handle = document.createElement("div");
    handle.className = "react-flow__handle";
    handle.dataset.nodeid = center.nodeId;
    handle.dataset.handleid = center.pinId;
    mockRect(handle, {
      left: center.x - 22,
      top: center.y - 22,
      width: 44,
      height: 44,
    });
    document.body.append(handle);
  }
}

function renderLine(
  overrides: Partial<Parameters<typeof GraphConnectionLineView>[0]> = {},
) {
  return render(
    <svg>
      <GraphConnectionLineView
        fromX={0}
        fromY={0}
        toX={200}
        toY={0}
        fromPosition={Position.Right}
        toPosition={Position.Left}
        fromNode={{ id: "source", data: { __pins: [execOut, stringOut] } }}
        fromHandle={{ id: "execOut" }}
        toHandle={null}
        pointer={{ x: 200, y: 0 }}
        nodes={nodes}
        zoom={0.5}
        {...overrides}
      />
    </svg>,
  );
}

describe("GraphConnectionLineView", () => {
  it("uses the host Float-to-vector rule for the near-pin hint", () => {
    mountHandles([
      { nodeId: "source", pinId: "value", x: 0, y: 0 },
      { nodeId: "target", pinId: "color", x: 300, y: 0 },
    ]);
    const floatOut = { ...stringOut, type: { kind: "float" } };
    const colorIn = { ...execIn, id: "color", kind: "data" as const, type: { kind: "vec3" } };
    const { queryByTestId } = renderLine({
      fromNode: { id: "source", data: { __pins: [floatOut] } },
      fromHandle: { id: "value" },
      nodes: [{ id: "source", data: { __pins: [floatOut] } }, { id: "target", data: { __pins: [colorIn] } }],
      pointer: { x: 320, y: 0 },
      pinCompatibility: (from, to) => from.type.kind === "float" && to.type.kind === "vec3",
    });
    expect(queryByTestId("add-node-hint")).toBeNull();
  });

  it("judges a bound wildcard by its resolved type, like the release", () => {
    mountHandles([
      { nodeId: "source", pinId: "value", x: 0, y: 0 },
      { nodeId: "target", pinId: "text", x: 300, y: 0 },
    ]);
    const wildcardOut = { ...stringOut, type: { kind: "wildcard" } };
    const textIn = { ...execIn, id: "text", kind: "data" as const, type: { kind: "string" } };
    const line = {
      fromNode: { id: "source", data: { __pins: [wildcardOut] } },
      fromHandle: { id: "value" },
      nodes: [{ id: "source", data: { __pins: [wildcardOut] } }, { id: "target", data: { __pins: [textIn] } }],
      pointer: { x: 300, y: 0 },
    };
    const unbound = renderLine(line);
    expect(unbound.queryByTestId("add-node-hint")).toBeNull();
    unbound.unmount();

    const { getByTestId } = renderLine({
      ...line,
      pinDisplayType: (nodeId, pinId) =>
        nodeId === "source" && pinId === "value" ? { kind: "float" } : undefined,
    });
    expect(getByTestId("add-node-hint").textContent).toBe("Tap to Cancel");
  });

  it("shows a Tap to Cancel hint when the drop would open the palette", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const { getByTestId, queryByRole } = renderLine();

    const hint = getByTestId("add-node-hint");
    expect(hint.textContent).toBe("Tap to Cancel");
    expect(hint.getAttribute("aria-hidden")).toBe("true");
    expect(queryByRole("button", { name: "Tap to Cancel" })).toBeNull();
    const host = hint.closest("foreignObject");
    expect(host).not.toBeNull();
    expect(Number(host?.getAttribute("width"))).toBeGreaterThanOrEqual(140);
  });

  it("shows a Tap to Cancel hint in add-node mode", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const { getByTestId, queryByRole } = renderLine({
      connectEndMode: "add-node",
    });
    const hint = getByTestId("add-node-hint");
    expect(hint.textContent).toBe("Tap to Cancel");
    expect(queryByRole("button", { name: "Tap to Cancel" })).toBeNull();
  });

  it("shows Release to Add Node in zone-add-node mode", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const { getByTestId } = renderLine({
      connectEndMode: "zone-add-node",
    });
    expect(getByTestId("add-node-hint").textContent).toBe("Release to Add Node");
  });

  it("hides the hint near the source pin and shows it just outside the cancel zone", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const near = renderLine({
      toX: 30,
      pointer: { x: 30, y: 0 },
    });
    expect(near.queryByTestId("add-node-hint")).toBeNull();
    near.unmount();

    const { getByTestId } = renderLine({
      toX: 45,
      pointer: { x: 45, y: 0 },
    });
    expect(getByTestId("add-node-hint").textContent).toBe("Tap to Cancel");
  });

  it("scales the cancel zone with zoom, as the release does", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const zoomedIn = renderLine({ toX: 100, pointer: { x: 100, y: 0 }, zoom: 1.5 });
    expect(zoomedIn.queryByTestId("add-node-hint")).toBeNull();
    zoomedIn.unmount();

    const zoomedOut = renderLine({ toX: 30, pointer: { x: 30, y: 0 }, zoom: 0.1 });
    expect(zoomedOut.getByTestId("add-node-hint").textContent).toBe("Tap to Cancel");
  });

  it("hides Release to Add Node where a zone-add-node release would snap-connect", () => {
    mountHandles([
      { nodeId: "source", pinId: "execOut", x: 0, y: 0 },
      { nodeId: "log", pinId: "execIn", x: 200, y: 0 },
    ]);
    // 90px from a compatible pin on another node: outside the cancel zone, inside the snap radius.
    const snapping = renderLine({
      connectEndMode: "zone-add-node",
      toX: 290,
      pointer: { x: 290, y: 0 },
    });
    expect(snapping.queryByTestId("add-node-hint")).toBeNull();
    snapping.unmount();

    const { getByTestId } = renderLine({
      connectEndMode: "zone-add-node",
      toX: 100,
      pointer: { x: 100, y: 0 },
    });
    expect(getByTestId("add-node-hint").textContent).toBe("Release to Add Node");
  });

  it("hides the hint near a compatible pin", () => {
    mountHandles([
      { nodeId: "source", pinId: "execOut", x: 0, y: 0 },
      { nodeId: "log", pinId: "execIn", x: 200, y: 0 },
    ]);
    const { queryByTestId } = renderLine({
      pointer: { x: 210, y: 0 },
    });
    expect(queryByTestId("add-node-hint")).toBeNull();
  });

  it("hides the hint when snapping to a target handle", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const { queryByTestId } = renderLine({
      toHandle: { id: "execIn" },
    });
    expect(queryByTestId("add-node-hint")).toBeNull();
  });

  it("shows + Add Pin over the body of a node that takes the wire as a new pin, asking with its resolved type", () => {
    const body = document.createElement("div");
    body.className = "react-flow__node";
    body.dataset.id = "output";
    mockRect(body, { left: 150, top: -40, width: 120, height: 80 });
    document.body.append(body);
    const accepts = vi.fn((nodeId: string) => nodeId === "output");

    const over = renderLine({
      fromHandle: { id: "value" },
      acceptsPinDrop: accepts,
      pinDisplayType: () => ({ kind: "float" }),
    });
    expect(over.getByTestId("add-pin-hint").textContent).toBe("+Add Pin");
    // It replaces the Add Node hint, which a release there would not open.
    expect(over.queryByTestId("add-node-hint")).toBeNull();
    expect(accepts).toHaveBeenCalledWith("output", { nodeId: "source", pin: stringOut, type: { kind: "float" } });
    over.unmount();

    body.dataset.id = "log";
    const elsewhere = renderLine({ fromHandle: { id: "value" }, acceptsPinDrop: accepts });
    expect(elsewhere.queryByTestId("add-pin-hint")).toBeNull();
  });
});

describe("GraphConnectionLineView refusal", () => {
  it("shows why the hovered pin refuses the wire", () => {
    const { getByTestId } = renderLine({
      toHandle: { id: "message" },
      refusal: "Float does not connect to Vector3",
    });
    expect(getByTestId("connection-refusal").textContent).toBe(
      "Float does not connect to Vector3",
    );
  });

  it("keeps the hint's size and distance on screen when the canvas is zoomed out", () => {
    const placed = (zoom: number, width?: number) => {
      const { getByTestId, unmount } = renderLine({ width, pointer: { x: 200, y: 0 }, toHandle: { id: "message" }, refusal: "Float does not connect to Vector3", fromX: 0, fromY: 0, toX: 200, toY: 0, zoom });
      const [, x, y, scale] = /^translate\((\S+) (\S+)\) scale\((\S+)\)$/.exec(getByTestId("connection-refusal").closest("foreignObject")!.getAttribute("transform")!)!;
      unmount();
      return [(Number(x) - 200) * zoom, Number(y) * zoom, Number(scale) * zoom].map((value) => Math.round(value * 100) / 100);
    };
    expect(placed(1)).toEqual([14, 0, 1]);
    expect(placed(0.2)).toEqual([14, 0, 1]);
    // In the right half of the canvas it ends left of the pointer.
    expect(placed(0.2, 401)).toEqual([14, 0, 1]);
    expect(placed(0.2, 399)).toEqual([-494, 0, 1]);
  });

  it("shows nothing without a refusal", () => {
    const { queryByTestId } = renderLine({ toHandle: { id: "execIn" } });
    expect(queryByTestId("connection-refusal")).toBeNull();
  });
});

describe("GraphConnectionLine refusal lookup", () => {
  const baseContext: GraphEditorContextValue = {
    onPinTap: () => {},
    pinDisplayType: () => undefined,
    connectEndMode: "default",
  };

  function renderContainer(
    connectionRefusal: GraphEditorContextValue["connectionRefusal"],
    overrides: Partial<ConnectionLineComponentProps> = {},
    context: Partial<GraphEditorContextValue> = {},
  ) {
    const props = {
      connectionLineStyle: {},
      connectionLineType: "default",
      fromNode: { id: "source", data: { __pins: [execOut, stringOut] } },
      fromHandle: { id: "execOut" },
      fromX: 0,
      fromY: 0,
      toX: 200,
      toY: 0,
      fromPosition: Position.Right,
      toPosition: Position.Left,
      connectionStatus: "invalid",
      toNode: { id: "log", data: { __pins: [execIn] } },
      toHandle: { id: "message" },
      pointer: { x: 200, y: 0 },
      ...overrides,
    } as unknown as ConnectionLineComponentProps;
    const tree = (next: ConnectionLineComponentProps) => (
      <ReactFlowProvider>
        <GraphEditorProvider value={{ ...baseContext, connectionRefusal, ...context }}>
          <svg>
            <GraphConnectionLine {...next} />
          </svg>
        </GraphEditorProvider>
      </ReactFlowProvider>
    );
    const view = render(tree(props));
    return { ...view, props, move: () => view.rerender(tree({ ...props, toX: 215, pointer: { x: 215, y: 0 } })) };
  }

  it("asks the editor only while the wire hovers a rejected pin, once per pin", () => {
    const connectionRefusal = vi.fn(() => "Exec does not connect to String");
    const { getByTestId, move } = renderContainer(connectionRefusal);
    expect(getByTestId("connection-refusal").textContent).toBe("Exec does not connect to String");
    expect(connectionRefusal).toHaveBeenCalledWith(
      { nodeId: "source", pinId: "execOut" },
      { nodeId: "log", pinId: "message" },
    );
    move();
    move();
    expect(connectionRefusal).toHaveBeenCalledTimes(1);
  });

  it("stays silent for an accepted or undecided wire", () => {
    const connectionRefusal = vi.fn(() => "never shown");
    for (const connectionStatus of ["valid", null] as const) {
      const { queryByTestId, unmount } = renderContainer(connectionRefusal, { connectionStatus });
      expect(queryByTestId("connection-refusal")).toBeNull();
      unmount();
    }
    const open = renderContainer(connectionRefusal, { toHandle: null, toNode: null });
    expect(open.queryByTestId("connection-refusal")).toBeNull();
    expect(connectionRefusal).not.toHaveBeenCalled();
  });

  it("shows the conversion a release on the hovered pin makes, asking once per pin", () => {
    const pinConversionLabel = vi.fn(() => "Convert to Vector3");
    const { getByTestId, queryByTestId, move } = renderContainer(
      undefined,
      { connectionStatus: "valid", fromHandle: { id: "value" } as ConnectionLineComponentProps["fromHandle"] },
      { pinConversionLabel },
    );
    expect(getByTestId("convert-hint").textContent).toBe("Convert to Vector3");
    expect(queryByTestId("connection-refusal")).toBeNull();
    expect(pinConversionLabel).toHaveBeenCalledWith(
      { nodeId: "source", pinId: "value" },
      { nodeId: "log", pinId: "message" },
    );
    move();
    move();
    expect(pinConversionLabel).toHaveBeenCalledTimes(1);
  });

  it("shows no conversion over a pin that connects directly, or off any pin", () => {
    const pinConversionLabel = vi.fn(() => null);
    const direct = renderContainer(undefined, { connectionStatus: "valid" }, { pinConversionLabel });
    expect(direct.queryByTestId("convert-hint")).toBeNull();
    direct.unmount();
    const offPin = vi.fn(() => "Convert to Vector3");
    const open = renderContainer(undefined, { toHandle: null, toNode: null, connectionStatus: null }, { pinConversionLabel: offPin });
    expect(open.queryByTestId("convert-hint")).toBeNull();
    expect(offPin).not.toHaveBeenCalled();
  });
});

describe("GraphConnectionLineView conversion", () => {
  it("replaces the refusal and the other hints with the conversion badge", () => {
    const { getByTestId, queryByTestId } = renderLine({
      toHandle: { id: "message" },
      refusal: "String does not connect to Vector3",
      conversion: "Convert to Vector3",
    });
    expect(getByTestId("convert-hint").textContent).toBe("Convert to Vector3");
    expect(queryByTestId("connection-refusal")).toBeNull();
    expect(queryByTestId("add-node-hint")).toBeNull();
    expect(queryByTestId("add-pin-hint")).toBeNull();
  });
});
describe("GraphConnectionLineView while the wire moves", () => {
  it("shows, hides and changes its badges without adding or removing DOM nodes", () => {
    mountHandles([{ nodeId: "source", pinId: "execOut", x: 0, y: 0 }]);
    const line = (overrides: Partial<Parameters<typeof GraphConnectionLineView>[0]>) => (
      <svg>
        <GraphConnectionLineView
          fromX={0}
          fromY={0}
          toX={200}
          toY={0}
          fromPosition={Position.Right}
          toPosition={Position.Left}
          fromNode={{ id: "source", data: { __pins: [execOut, stringOut] } }}
          fromHandle={{ id: "execOut" }}
          toHandle={null}
          pointer={{ x: 200, y: 0 }}
          nodes={nodes}
          zoom={0.5}
          {...overrides}
        />
      </svg>
    );
    const { container, queryByTestId, rerender } = render(line({}));
    const hint = queryByTestId("add-node-hint");
    const refusal = container.querySelector('[role="status"]')!;
    expect(hint?.textContent).toBe("Tap to Cancel");
    // With the app's non-subject `:has()` rules, each node or text added anywhere restyles the whole document.
    const observer = new MutationObserver(() => {});
    observer.observe(container, { childList: true, characterData: true, subtree: true });
    rerender(line({ toX: 30, pointer: { x: 30, y: 0 } }));
    expect(queryByTestId("add-node-hint")).toBeNull();
    rerender(line({ toHandle: { id: "message" }, refusal: "Exec does not connect to String" }));
    expect(queryByTestId("connection-refusal")?.textContent).toBe("Exec does not connect to String");
    // Only the refusal's first reason was written.
    const first = observer.takeRecords();
    expect(first.length).toBeGreaterThan(0);
    expect(first.filter((change) => !refusal.contains(change.target))).toEqual([]);
    rerender(line({ toX: 250, pointer: { x: 250, y: 0 } }));
    expect(queryByTestId("add-node-hint")).toBe(hint);
    expect(queryByTestId("connection-refusal")).toBeNull();
    rerender(line({ toHandle: { id: "message" }, refusal: "Exec does not connect to String" }));
    expect(queryByTestId("connection-refusal")?.textContent).toBe("Exec does not connect to String");
    rerender(line({ toX: 250, pointer: { x: 250, y: 0 } }));
    expect(observer.takeRecords()).toEqual([]);
    observer.disconnect();
  });
});

describe("GraphConnectionLineView measuring the canvas", () => {
  /** A handle or node whose client rect is read from `box` each time, so a test can move it. */
  function mountMovable(kind: "handle" | "node", ids: { nodeId: string; pinId?: string }, box: { left: number; top: number; width: number; height: number }) {
    const element = document.createElement("div");
    if (kind === "handle") {
      element.className = "react-flow__handle";
      element.dataset.nodeid = ids.nodeId;
      element.dataset.handleid = ids.pinId;
    } else {
      element.className = "react-flow__node";
      element.dataset.id = ids.nodeId;
    }
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ x: box.left, y: box.top, left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height, width: box.width, height: box.height, toJSON: () => ({}) }),
    });
    document.body.append(element);
    return { element, box };
  }

  // The store's transform: one array per pan or zoom.
  const still = [0, 0, 0.5] as const;
  const line = (overrides: Partial<Parameters<typeof GraphConnectionLineView>[0]>) => (
    <svg>
      <GraphConnectionLineView
        fromX={0}
        fromY={0}
        toX={600}
        toY={0}
        fromPosition={Position.Right}
        toPosition={Position.Left}
        fromNode={{ id: "source", data: { __pins: [execOut, stringOut] } }}
        fromHandle={{ id: "execOut" }}
        toHandle={null}
        pointer={{ x: 600, y: 0 }}
        nodes={nodes}
        zoom={0.5}
        transform={still}
        {...overrides}
      />
    </svg>
  );

  it("reads the mounted pins and nodes once, not again on every move", () => {
    mountMovable("handle", { nodeId: "source", pinId: "execOut" }, { left: -22, top: -22, width: 44, height: 44 });
    const many = [];
    for (let index = 0; index < 100; index += 1) {
      const id = `far${index}`;
      many.push({ id, data: { __pins: [execIn] } });
      mountMovable("node", { nodeId: id }, { left: 2000 + index * 400, top: 2000, width: 320, height: 140 });
      mountMovable("handle", { nodeId: id, pinId: "execIn" }, { left: 2000 + index * 400, top: 2050, width: 44, height: 44 });
    }
    const wide = [...nodes, ...many];
    const reads = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const querySelectorAll = document.querySelectorAll.bind(document);
    const scans = vi.spyOn(document, "querySelectorAll").mockImplementation((selector: string) => querySelectorAll(selector));
    const canvasScans = () => scans.mock.calls.filter(([selector]) => /react-flow__(handle|node)/.test(String(selector))).length;
    const { rerender, getByTestId } = render(line({ nodes: wide }));
    expect(getByTestId("add-node-hint").textContent).toBe("Tap to Cancel");
    const afterFirst = { reads: reads.mock.calls.length, scans: canvasScans() };
    for (let step = 1; step <= 20; step += 1) {
      rerender(line({ nodes: wide, toX: 600 + step * 10, pointer: { x: 600 + step * 10, y: 0 } }));
      expect(getByTestId("add-node-hint").textContent).toBe("Tap to Cancel");
    }
    expect(reads.mock.calls.length).toBe(afterFirst.reads);
    expect(canvasScans()).toBe(afterFirst.scans);
    reads.mockRestore();
    scans.mockRestore();
  });

  it.each([
    ["a pan", { transform: [-100, 0, 0.5] as const }],
    ["a zoom", { transform: [0, 0, 0.6] as const, zoom: 0.6 }],
    ["a moved node", { nodes: nodes.map((node) => ({ ...node })) }],
  ])("measures again after %s, so a pin that came near takes the hint away", (_change, invalidate) => {
    mountMovable("handle", { nodeId: "source", pinId: "execOut" }, { left: -22, top: -22, width: 44, height: 44 });
    const target = mountMovable("handle", { nodeId: "log", pinId: "execIn" }, { left: 1500, top: 0, width: 44, height: 44 });
    const { rerender, queryByTestId } = render(line({}));
    expect(queryByTestId("add-node-hint")?.textContent).toBe("Tap to Cancel");
    // The canvas moves the far pin under the pointer.
    target.box.left = 600 - 22;
    target.box.top = -22;
    rerender(line(invalidate));
    expect(queryByTestId("add-node-hint")).toBeNull();
  });

  it("follows nodes added under the pointer and removed from under it", () => {
    mountMovable("handle", { nodeId: "source", pinId: "execOut" }, { left: -22, top: -22, width: 44, height: 44 });
    const { rerender, queryByTestId } = render(line({}));
    expect(queryByTestId("add-node-hint")?.textContent).toBe("Tap to Cancel");
    const added = mountMovable("node", { nodeId: "added" }, { left: 500, top: -70, width: 320, height: 140 });
    const withAdded = [...nodes, { id: "added", data: { __pins: [] } }];
    rerender(line({ nodes: withAdded }));
    expect(queryByTestId("add-node-hint")).toBeNull();
    added.element.remove();
    rerender(line({ nodes: [...nodes] }));
    expect(queryByTestId("add-node-hint")?.textContent).toBe("Tap to Cancel");
  });

  it("keeps measured pins in place when the canvas itself moves on screen", () => {
    mountMovable("handle", { nodeId: "source", pinId: "execOut" }, { left: -22, top: -22, width: 44, height: 44 });
    const target = mountMovable("handle", { nodeId: "log", pinId: "execIn" }, { left: 578, top: -22, width: 44, height: 44 });
    const { rerender, queryByTestId } = render(line({ origin: { x: 0, y: 0 }, pointer: { x: 900, y: 0 }, toX: 900 }));
    expect(queryByTestId("add-node-hint")?.textContent).toBe("Tap to Cancel");
    // The dock moved the canvas 300px right: its pins moved with it, unmeasured.
    target.box.left += 300;
    rerender(line({ origin: { x: 300, y: 0 }, pointer: { x: 900, y: 0 }, toX: 900 }));
    expect(queryByTestId("add-node-hint")).toBeNull();
  });
});

describe("GraphConnectionLine refused pin", () => {
  function SetFlowRoot({ root }: { root: HTMLDivElement }) {
    const store = useStoreApi();
    useLayoutEffect(() => {
      store.setState({ domNode: root });
    }, [root, store]);
    return null;
  }

  it("marks the pin cell under the wire while that pin refuses it, and only then", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div data-pin-cell="" data-testid="message-cell">
        <div class="react-flow__handle" data-nodeid="log" data-handleid="message"></div>
      </div>
      <div class="react-flow__handle" data-nodeid="log" data-handleid="execIn" data-testid="exec-handle"></div>`;
    document.body.append(root);
    const cell = root.querySelector('[data-testid="message-cell"]')!;
    const bare = root.querySelector('[data-testid="exec-handle"]')!;
    const props = (status: "invalid" | "valid", handle: string) =>
      ({
        connectionLineStyle: {},
        connectionLineType: "default",
        fromNode: { id: "source", data: { __pins: [execOut, stringOut] } },
        fromHandle: { id: "execOut" },
        fromX: 0,
        fromY: 0,
        toX: 200,
        toY: 0,
        fromPosition: Position.Right,
        toPosition: Position.Left,
        connectionStatus: status,
        toNode: { id: "log", data: { __pins: [execIn] } },
        toHandle: { id: handle },
        pointer: { x: 200, y: 0 },
      }) as unknown as ConnectionLineComponentProps;
    const tree = (next: ConnectionLineComponentProps) => (
      <ReactFlowProvider>
        <SetFlowRoot root={root} />
        <GraphEditorProvider value={{ onPinTap: () => {}, pinDisplayType: () => undefined, connectEndMode: "default" }}>
          <svg>
            <GraphConnectionLine {...next} />
          </svg>
        </GraphEditorProvider>
      </ReactFlowProvider>
    );
    const { rerender, unmount } = render(tree(props("invalid", "message")));
    expect(cell.hasAttribute("data-wire-refused")).toBe(true);
    // A pin outside a pin row is marked on its handle.
    rerender(tree(props("invalid", "execIn")));
    expect(cell.hasAttribute("data-wire-refused")).toBe(false);
    expect(bare.hasAttribute("data-wire-refused")).toBe(true);
    rerender(tree(props("valid", "execIn")));
    expect(bare.hasAttribute("data-wire-refused")).toBe(false);
    rerender(tree(props("invalid", "message")));
    unmount();
    expect(cell.hasAttribute("data-wire-refused")).toBe(false);
  });
});

