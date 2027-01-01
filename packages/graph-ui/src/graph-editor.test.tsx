import { act, createEvent, fireEvent, render, cleanup, screen, waitFor } from "@testing-library/react";
import { BezierEdge, useReactFlow, useStore, useStoreApi, type EdgeProps } from "@xyflow/react";
import { StrictMode, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ColorPaletteProvider, DRAG_ARM_MS, EditorReadOnlyContext, TagProvider, setGestureTiming } from "@haptic/editor-kit";
import {
  GRAPH_DEFAULT_ZOOM,
  GRAPH_MIN_ZOOM,
  GRAPH_ZOOM_ON_DOUBLE_CLICK,
  GraphEditor,
  type GraphNodeDrag,
} from "./graph-editor";
import type { GraphDocument, PaletteNode, PinConversion, SerializedPin } from "./graph-types";
import { isAssignable, type PinType } from "@haptic/scripting";
import { FORMAT_GAP_X, FORMAT_GAP_Y } from "./graph-format";
import type { GraphFormatLayout } from "./format-layout";
import type { PinCompatibilityRule } from "./graph-connect";
import { estimateGraphNodeSize } from "./graph-virtualize";
import { treeNodeTypes } from "./tree-node";
import { animGraphEdgeTypes, animGraphNodeTypes } from "./anim-graph-nodes";
import { nodeRoleClass, type NodeVisualRole } from "./node-theme";
import { GraphInteractionSettingsContext } from "./graph-interaction-settings";
import { getAddNodeHistory } from "./add-node-history";
import { useGraphEditorContext } from "./graph-editor-context";
import { setGraphToolMode } from "./graph-tool-mode";

/** The read-only pin defaults preference, provided as the editor's app settings provide it. */
/** Tap-to-connect is an opt-in Accessibility setting; tests that tap pins turn it on. */
function renderTapToConnect(ui: ReactElement) {
  return render(
    <GraphInteractionSettingsContext.Provider
      value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
    >
      {ui}
    </GraphInteractionSettingsContext.Provider>,
  );
}

function PinDefaultsPreference({ readOnly = true, children }: { readOnly?: boolean; children: ReactNode }) {
  return (
    <GraphInteractionSettingsContext.Provider value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, readOnlyPinDefaults: readOnly }}>
      {children}
    </GraphInteractionSettingsContext.Provider>
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // The tool rail's mode lasts the editor session; each test starts in Pointer.
  setGraphToolMode("pointer");
});

/** Gives the graph host a screen rectangle; jsdom has no layout. */
function stubGraphBounds(
  editor: HTMLElement,
  bounds: { left: number; top: number; width: number; height: number },
): void {
  editor.getBoundingClientRect = () =>
    ({
      ...bounds,
      right: bounds.left + bounds.width,
      bottom: bounds.top + bounds.height,
      x: bounds.left,
      y: bounds.top,
      toJSON() {
        return {};
      },
    }) as DOMRect;
}

describe("toolbar Add Node placement", () => {
  const logPalette = (pins: typeof debugLogPins) => [
    { id: "debug.log", title: "Log", category: "debug", pins },
  ];
  const canvas = { left: 100, top: 50, width: 800, height: 600 };
  // At zoom 1 with no pan, the centre of this canvas is flow point (500, 350).
  const viewport = { x: 0, y: 0, zoom: 1 };
  const canvasCenter = { x: 500, y: 350 };

  function addLogNodes(getByTestId: (id: string) => HTMLElement, count: number) {
    for (let index = 0; index < count; index++) {
      fireEvent.click(getByTestId("graph-add-node"));
      fireEvent.click(getByTestId("node-palette-item-debug.log"));
    }
  }

  it("centres on the canvas, not the window, and steps clear of earlier nodes", () => {
    const control = { id: "control", type: "debug.log", position: { x: -400, y: -400 }, data: {} };
    let latest: GraphDocument = { nodes: [control], edges: [] };
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={latest}
        sessionViewport={viewport}
        paletteNodes={logPalette(debugLogPins)}
        onChange={(graph) => { latest = graph; }}
      />,
    );
    stubGraphBounds(getByTestId("graph-editor"), canvas);
    const size = estimateGraphNodeSize(debugLogPins);

    addLogNodes(getByTestId, 4);

    expect(latest.nodes.find((node) => node.id === "control")?.position).toEqual({ x: -400, y: -400 });
    const added = latest.nodes.filter((node) => node.id !== "control");
    expect(added).toHaveLength(4);
    expect(added[0]!.position).toEqual({
      x: canvasCenter.x - size.width / 2,
      y: canvasCenter.y - size.height / 2,
    });
    // Every footprint stays clear of the others, not just offset by a few pixels.
    for (const [index, node] of added.entries()) {
      for (const other of added.slice(index + 1)) {
        const apart =
          Math.abs(node.position.x - other.position.x) >= size.width ||
          Math.abs(node.position.y - other.position.y) >= size.height;
        expect(apart, `${node.id} vs ${other.id}`).toBe(true);
      }
    }
  });

  it("adds a bundled row's extra nodes beside it, unselected and wired to it", () => {
    const delegate = { kind: "delegate", inputs: [], outputs: [] };
    const bindPins = [{ id: "event", name: "Event", kind: "data" as const, direction: "in" as const, type: delegate }];
    const eventPins = [{ id: "OutputDelegate", name: "Output Delegate", kind: "data" as const, direction: "out" as const, type: delegate, placement: "header" as const }];
    let latest: GraphDocument = { nodes: [], edges: [] };
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={latest}
        sessionViewport={viewport}
        paletteNodes={[{
          id: "flow.dispatcher.bind:assign",
          nodeType: "flow.dispatcher.bind",
          title: "Assign On Hit",
          category: "eventDispatchers",
          pins: bindPins,
          bundle: {
            nodes: [{
              key: "event",
              node: { id: "flow.event.custom", title: "On Hit Event", category: "flow", pins: eventPins, defaultData: { name: "On Hit Event" } },
              offset: { x: -400, y: 120 },
            }],
            edges: [{ source: "event", sourceHandle: "OutputDelegate", target: "main", targetHandle: "event" }],
          },
        }]}
        onChange={(graph) => { latest = graph; }}
      />,
    );
    stubGraphBounds(getByTestId("graph-editor"), canvas);

    fireEvent.click(getByTestId("graph-add-node"));
    fireEvent.click(getByTestId("node-palette-item-flow.dispatcher.bind:assign"));

    const bind = latest.nodes.find((node) => node.type === "flow.dispatcher.bind")!;
    const event = latest.nodes.find((node) => node.type === "flow.event.custom")!;
    expect(event.position).toEqual({ x: bind.position.x - 400, y: bind.position.y + 120 });
    expect(event.data.name).toBe("On Hit Event");
    expect(latest.edges).toEqual([
      expect.objectContaining({ source: event.id, sourceHandle: "OutputDelegate", target: bind.id, targetHandle: "event" }),
    ]);
  });

  it("titles an added node with the row's nodeTitle, not the action the row names", () => {
    let latest: GraphDocument = { nodes: [], edges: [] };
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={latest}
        sessionViewport={viewport}
        paletteNodes={[{
          id: "flow.event.custom:for:On Hit",
          nodeType: "flow.event.custom",
          title: "Add Custom Event for On Hit",
          nodeTitle: "Event On Hit",
          category: "flow",
          defaultData: { name: "On Hit", title: "Event On Hit" },
        }]}
        onChange={(graph) => { latest = graph; }}
      />,
    );
    stubGraphBounds(getByTestId("graph-editor"), canvas);

    fireEvent.click(getByTestId("graph-add-node"));
    fireEvent.click(getByTestId("node-palette-item-flow.event.custom:for:On Hit"));

    expect(latest.nodes).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ name: "On Hit", title: "Event On Hit" }) }),
    ]);
  });

  it("places the host's rewrite of an Add Node row and reports the placed node", () => {
    let latest: GraphDocument = { nodes: [], edges: [] };
    const added = vi.fn();
    const row = { id: "flow.event.custom", title: "Create New Custom Event…", category: "flow", defaultData: { name: "Stale" } };
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={latest}
        sessionViewport={viewport}
        paletteNodes={[row]}
        preparePaletteNode={(picked) => ({ ...picked, nodeTitle: "Event NewEvent_1", defaultData: { name: "NewEvent_1" } })}
        onPaletteNodeAdded={added}
        onChange={(graph) => { latest = graph; }}
      />,
    );
    stubGraphBounds(getByTestId("graph-editor"), canvas);

    fireEvent.click(getByTestId("graph-add-node"));
    fireEvent.click(getByTestId("node-palette-item-flow.event.custom"));

    expect(latest.nodes).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ name: "NewEvent_1", title: "Event NewEvent_1" }) }),
    ]);
    expect(added).toHaveBeenCalledTimes(1);
    expect(added).toHaveBeenCalledWith(expect.objectContaining({ id: "flow.event.custom", defaultData: { name: "NewEvent_1" } }), latest.nodes[0]!.id);
  });

  it("adds nothing for a row the host shows on the graph already", async () => {
    const onChange = vi.fn(), added = vi.fn();
    const begin = { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} };
    const row = { id: "flow.event.beginPlay", title: "Event Begin Play", category: "flow" };
    const reveal = vi.fn((node: { id: string }, current: { nodes: Array<{ id: string }> }) =>
      node.id === row.id ? current.nodes[0]!.id : undefined);
    const { getByTestId, queryByTestId } = render(
      <GraphEditor initialGraph={{ nodes: [begin], edges: [] }} sessionViewport={viewport} paletteNodes={[row]}
        revealPlacedNode={reveal} onPaletteNodeAdded={added} onChange={onChange} />,
    );
    stubGraphBounds(getByTestId("graph-editor"), canvas);

    fireEvent.click(getByTestId("graph-add-node"));
    fireEvent.click(getByTestId("node-palette-item-flow.event.beginPlay"));

    expect(reveal).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(added).not.toHaveBeenCalled();
    await waitFor(() => expect(queryByTestId("node-palette")).toBeNull());
  });

  it("treats an existing node as its measured size, not the larger estimate", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const size = estimateGraphNodeSize(debugLogPins);
      const slot = { x: canvasCenter.x - size.width / 2, y: canvasCenter.y - size.height / 2 };
      // Measured 180px wide and 30px clear of the slot; its 320px estimate would reach into it.
      const neighbour = {
        id: "neighbour",
        type: "debug.log",
        position: { x: slot.x - 180 - 30, y: slot.y },
        data: {},
      };
      let latest: GraphDocument = { nodes: [neighbour], edges: [] };
      const { getByTestId } = render(
        <GraphEditor
          initialGraph={latest}
          sessionViewport={viewport}
          paletteNodes={logPalette(debugLogPins)}
          onChange={(graph) => { latest = graph; }}
        />,
      );
      stubGraphBounds(getByTestId("graph-editor"), canvas);

      addLogNodes(getByTestId, 1);

      expect(latest.nodes.find((node) => node.id !== "neighbour")?.position).toEqual(slot);
    } finally {
      restoreLayout();
    }
  });
});

function dispatchPointerEvent(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  init: { clientX?: number; clientY?: number; pointerId?: number; shiftKey?: boolean } = {},
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    shiftKey: init.shiftKey === true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  target.dispatchEvent(event);
}

const debugLogPins = [
  {
    id: "execIn",
    name: "exec",
    kind: "exec" as const,
    direction: "in" as const,
    type: { kind: "exec" },
  },
  {
    id: "execOut",
    name: "then",
    kind: "exec" as const,
    direction: "out" as const,
    type: { kind: "exec" },
  },
  {
    id: "message",
    name: "message",
    kind: "data" as const,
    direction: "in" as const,
    type: { kind: "string" },
  },
];

/** A one-node graph: a hydrated Log node with its pins. */
function singleLogGraph(): GraphDocument {
  return {
    nodes: [
      {
        id: "log-1",
        type: "debug.log",
        position: { x: 120, y: 120 },
        data: { title: "Log", message: "Hello", __pins: debugLogPins },
      },
    ],
    edges: [],
  };
}

function installImmediateGraphHostSize(
  width = 500,
  height = 400,
): () => void {
  const previous = globalThis.ResizeObserver;
  class ImmediateResizeObserver {
    callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe(target: Element) {
      // Only the graph host has layout in this fixture. Notifying each zero-size
      // React Flow node forces a separate, unused computed-style measurement.
      if (target.getAttribute("data-testid") !== "graph-editor") return;
      Object.defineProperty(target, "clientWidth", {
        configurable: true,
        value: width,
      });
      Object.defineProperty(target, "clientHeight", {
        configurable: true,
        value: height,
      });
      this.callback(
        [
          {
            target,
            contentRect: {
              width,
              height,
              top: 0,
              left: 0,
              right: width,
              bottom: height,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            },
          } as ResizeObserverEntry,
        ],
        this as unknown as ResizeObserver,
      );
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver =
    ImmediateResizeObserver as unknown as typeof ResizeObserver;
  return () => {
    globalThis.ResizeObserver = previous;
  };
}

const forEachLoopPins = [
  {
    id: "execIn",
    name: "exec",
    kind: "exec" as const,
    direction: "in" as const,
    type: { kind: "exec" },
  },
  {
    id: "array",
    name: "array",
    kind: "data" as const,
    direction: "in" as const,
    type: { kind: "array", element: { kind: "resolvingWildcard" } },
  },
  {
    id: "loopBody",
    name: "loopBody",
    kind: "exec" as const,
    direction: "out" as const,
    type: { kind: "exec" },
  },
  {
    id: "element",
    name: "element",
    kind: "data" as const,
    direction: "out" as const,
    type: { kind: "resolvingWildcard" },
  },
  {
    id: "index",
    name: "index",
    kind: "data" as const,
    direction: "out" as const,
    type: { kind: "int" },
  },
  {
    id: "completed",
    name: "completed",
    kind: "exec" as const,
    direction: "out" as const,
    type: { kind: "exec" },
  },
];

function forEachFloatGraph(
  options: {
    includePrint?: boolean;
    includeAdd?: boolean;
    includeLog?: boolean;
  } = {},
): GraphDocument {
  const includePrint = options.includePrint ?? true;
  const includeAdd = options.includeAdd ?? true;
  const includeLog = options.includeLog ?? true;
  const nodes: GraphDocument["nodes"] = [
    {
      id: "get",
      type: "variables.get",
      position: { x: 0, y: 0 },
      data: {
        title: "Get Scores",
        __pins: [
          {
            id: "out",
            name: "Scores",
            kind: "data",
            direction: "out",
            type: { kind: "array", element: { kind: "float" } },
          },
        ],
      },
    },
    {
      id: "foreach",
      type: "flow.forEach",
      position: { x: 280, y: 0 },
      data: { title: "For Each", __pins: forEachLoopPins },
    },
  ];
  if (includePrint) {
    nodes.push({
      id: "print",
      type: "debug.print",
      position: { x: 560, y: 0 },
      data: {
        title: "Print",
        __pins: [
          {
            id: "value",
            name: "value",
            kind: "data",
            direction: "in",
            type: { kind: "boxedWildcard" },
          },
        ],
      },
    });
  }
  if (includeAdd) {
    nodes.push({
      id: "add",
      type: "math.add",
      position: { x: 560, y: 160 },
      data: {
        title: "Add",
        __pins: [
          {
            id: "a",
            name: "a",
            kind: "data",
            direction: "in",
            type: { kind: "float" },
          },
        ],
      },
    });
  }
  if (includeLog) {
    nodes.push({
      id: "log",
      type: "debug.log",
      position: { x: 560, y: 320 },
      data: { message: "B", __pins: debugLogPins },
    });
  }
  return {
    nodes,
    edges: [
      {
        id: "e:get:out:foreach:array",
        source: "get",
        target: "foreach",
        sourceHandle: "out",
        targetHandle: "array",
      },
    ],
  };
}

function graphWithPins(): GraphDocument {
  return {
    nodes: [
      {
        id: "log-a",
        type: "debug.log",
        position: { x: 0, y: 0 },
        data: { message: "A", __pins: debugLogPins },
      },
      {
        id: "log-b",
        type: "debug.log",
        position: { x: 280, y: 0 },
        data: { message: "B", __pins: debugLogPins },
      },
    ],
    edges: [],
  };
}

function graphWithWiredPins(): GraphDocument {
  const graph = graphWithPins();
  return {
    ...graph,
    nodes: [
      ...graph.nodes,
      {
        id: "log-c",
        type: "debug.log",
        position: { x: 560, y: 0 },
        data: { message: "C", __pins: debugLogPins },
      },
    ],
    edges: [
      {
        id: "e:log-a:execOut:log-b:execIn",
        source: "log-a",
        target: "log-b",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
      {
        id: "e:log-a:execOut:log-c:execIn",
        source: "log-a",
        target: "log-c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
    ],
  };
}

function stubMeasuredGraphLayout(): () => void {
  const previousWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetWidth",
  );
  const previousHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return 180;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return 80;
    },
  });

  class ImmediateResizeObserver implements ResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element): void {
      this.callback(
        [
          {
            target,
            contentRect: {
              x: 0,
              y: 0,
              width: 180,
              height: 80,
              top: 0,
              left: 0,
              bottom: 80,
              right: 180,
              toJSON() {
                return {};
              },
            },
          } as ResizeObserverEntry,
        ],
        this as unknown as ResizeObserver,
      );
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  const previousObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver =
    ImmediateResizeObserver as unknown as typeof ResizeObserver;

  const previousFromPoint = Document.prototype.elementFromPoint;
  Document.prototype.elementFromPoint = () => null;

  return () => {
    if (previousWidth) {
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", previousWidth);
    }
    if (previousHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetHeight",
        previousHeight,
      );
    }
    globalThis.ResizeObserver = previousObserver;
    Document.prototype.elementFromPoint = previousFromPoint;
  };
}

/**
 * Lays graphs out as a dock does: nothing under `[data-hidden-tab]` has a size, a shown pane is 1000 x 600 and a
 * node 200 x 80. `frame` delivers resizes to each observer in the order they were created, as a browser does.
 */
function stubTabLayout(): { frame: () => Promise<void>; restore: () => void } {
  const shown = (element: Element) => element.isConnected && !element.closest("[data-hidden-tab]");
  const sizeOf = (element: Element) =>
    !shown(element) ? { width: 0, height: 0 }
      : element.classList.contains("react-flow__node") ? { width: 200, height: 80 }
        : { width: 1000, height: 600 };
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return sizeOf(this).width; });
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return sizeOf(this).height; });
  const previousVisibility = Object.getOwnPropertyDescriptor(Element.prototype, "checkVisibility");
  Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value(this: Element) { return shown(this); } });
  const observers: TabResizeObserver[] = [];
  class TabResizeObserver {
    private readonly sizes = new Map<Element, string>();
    constructor(private readonly callback: ResizeObserverCallback) { observers.push(this); }
    observe(target: Element): void { this.sizes.set(target, ""); }
    unobserve(target: Element): void { this.sizes.delete(target); }
    disconnect(): void { this.sizes.clear(); }
    deliver(): void {
      const entries: ResizeObserverEntry[] = [];
      for (const [target, before] of this.sizes) {
        const contentRect = { ...sizeOf(target), x: 0, y: 0 };
        const now = `${contentRect.width}x${contentRect.height}`;
        if (now === before) continue;
        this.sizes.set(target, now);
        entries.push({ target, contentRect } as unknown as ResizeObserverEntry);
      }
      if (entries.length > 0) this.callback(entries, this as unknown as ResizeObserver);
    }
  }
  const previousObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = TabResizeObserver as unknown as typeof ResizeObserver;
  return {
    frame: () => act(async () => {
      for (const observer of [...observers]) observer.deliver();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }),
    restore: () => {
      width.mockRestore();
      height.mockRestore();
      if (previousVisibility) Object.defineProperty(Element.prototype, "checkVisibility", previousVisibility);
      else delete (Element.prototype as Partial<Element>).checkVisibility;
      globalThis.ResizeObserver = previousObserver;
    },
  };
}

function mockHandleRect(handle: Element, rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}): void {
  Object.defineProperty(handle, "getBoundingClientRect", {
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

function dragHandle(
  handle: Element,
  from: { x: number; y: number },
  to: { x: number; y: number },
  during?: () => void,
): void {
  fireEvent.mouseDown(handle, {
    clientX: from.x,
    clientY: from.y,
    button: 0,
  });
  fireEvent.mouseMove(document, { clientX: to.x, clientY: to.y });
  dispatchPointerEvent(document.body, "pointermove", {
    clientX: to.x,
    clientY: to.y,
    pointerId: 1,
  });
  during?.();
  fireEvent.mouseUp(document, { clientX: to.x, clientY: to.y });
}

function openPalette(container: HTMLElement) {
  const pane = container.querySelector(".react-flow__pane");
  expect(pane).not.toBeNull();
  fireEvent.click(pane!);
  fireEvent.click(pane!);
}

function GraphZoomProbe() {
  const zoom = useStore((state) => state.transform[2]);
  return <span data-testid="graph-zoom">{String(zoom)}</span>;
}

const farDrop = { x: 500, y: 22 };

const pinDragPalette = [
  {
    id: "debug.log",
    title: "Log",
    category: "Debug",
    pins: debugLogPins,
  },
  {
    id: "math.add",
    title: "Add",
    category: "Math",
    pins: [
      {
        id: "a",
        name: "a",
        kind: "data" as const,
        direction: "in" as const,
        type: { kind: "float" },
      },
      {
        id: "b",
        name: "b",
        kind: "data" as const,
        direction: "in" as const,
        type: { kind: "float" },
      },
      {
        id: "out",
        name: "out",
        kind: "data" as const,
        direction: "out" as const,
        type: { kind: "float" },
      },
    ],
  },
];

function flowPositionFromScreen(
  container: HTMLElement,
  client: { x: number; y: number },
): { x: number; y: number } {
  const flow = container.querySelector(".react-flow");
  const viewport = container.querySelector(
    ".react-flow__viewport",
  ) as HTMLElement | null;
  expect(flow).not.toBeNull();
  expect(viewport).not.toBeNull();
  const origin = flow!.getBoundingClientRect();
  const match = viewport!.style.transform.match(
    /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/,
  );
  expect(match).not.toBeNull();
  const panX = Number(match![1]);
  const panY = Number(match![2]);
  const zoom = Number(match![3]);
  expect(zoom).toBe(GRAPH_DEFAULT_ZOOM);
  return {
    x: (client.x - origin.left - panX) / zoom,
    y: (client.y - origin.top - panY) / zoom,
  };
}

function mockPinDragLayout(container: HTMLElement): Element {
  const flow = container.querySelector(".react-flow");
  expect(flow).not.toBeNull();
  mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
  container.querySelectorAll(".react-flow__node").forEach((node, index) => {
    mockHandleRect(node, {
      left: index * 280,
      top: 0,
      width: 180,
      height: 80,
    });
    node.querySelectorAll(".react-flow__handle").forEach((handle) => {
      mockHandleRect(handle, {
        left: 2000,
        top: 2000,
        width: 44,
        height: 44,
      });
    });
  });
  const source = container.querySelector(
    '[data-id="log-a"] [data-handleid="execOut"][data-handlepos="right"]',
  );
  expect(source).not.toBeNull();
  mockHandleRect(source!, { left: 0, top: 0, width: 44, height: 44 });
  const other = container.querySelector(
    '[data-id="log-b"] [data-handleid="execIn"][data-handlepos="left"]',
  );
  if (other) {
    mockHandleRect(other, { left: 280, top: 0, width: 44, height: 44 });
  }
  return source!;
}

describe("GraphEditor", () => {
  it("lets authors zoom the canvas out to 10 percent", () => {
    expect(GRAPH_MIN_ZOOM).toBeLessThan(0.4);
    expect(GRAPH_MIN_ZOOM).toBe(0.1);
  });

  it("renders a node for each node in the graph", () => {
    const graph = singleLogGraph();
    const { container } = render(<GraphEditor initialGraph={graph} />);

    expect(container.querySelector(".react-flow")).not.toBeNull();
    expect(
      container.querySelectorAll(".react-flow__node").length,
    ).toBe(graph.nodes.length);
  });

  it("marks a restored session viewport so remount can skip fitView", () => {
    render(
      <GraphEditor
        initialGraph={singleLogGraph()}
        sessionViewport={{ x: 24, y: -8, zoom: 0.8 }}
      />,
    );
    expect(screen.getByTestId("graph-editor").getAttribute("data-restore-viewport")).toBe(
      "true",
    );
  });

  it.each([
    // The box of both nodes is 1100 x 480, centred on (550, 240): it belongs in the middle of the 1000 x 600 pane.
    { name: "fits", saved: null },
    { name: "keeps the saved view of", saved: { x: 24, y: -8, zoom: 0.8 } },
  ])("$name a graph opened in a hidden tab when the tab is first shown", async ({ saved }) => {
    const layout = stubTabLayout();
    const host = document.createElement("div");
    host.setAttribute("data-hidden-tab", "");
    document.body.append(host);
    try {
      const at = (id: string, x: number, y: number) => ({ id, type: "debug.log", position: { x, y }, data: { message: id, __pins: debugLogPins } });
      render(
        <GraphEditor initialGraph={{ nodes: [at("entry", 0, 0), at("return", 900, 400)], edges: [] }} sessionViewport={saved} />,
        { container: host },
      );
      for (let index = 0; index < 3; index += 1) await layout.frame();
      host.removeAttribute("data-hidden-tab");
      for (let index = 0; index < 4; index += 1) await layout.frame();
      const [x, y, zoom] = host.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform.match(/-?[\d.]+/g)!.map(Number) as [number, number, number];
      if (saved) {
        expect({ x, y, zoom }).toEqual(saved);
      } else {
        expect(x + 550 * zoom).toBeCloseTo(500, 0);
        expect(y + 240 * zoom).toBeCloseTo(300, 0);
        expect(zoom).toBe(0.5); // The default zoom caps the fit; a fit to no size gives 0.1.
      }
    } finally {
      cleanup();
      host.remove();
      layout.restore();
    }
  });

  it("still mounts every node when the jsdom viewport is 0", () => {
    const nodes = Array.from({ length: 80 }, (_, index) => ({
      id: `n${index}`,
      type: "debug.log",
      position: { x: index * 400, y: 0 },
      data: { message: String(index), __pins: debugLogPins },
    }));
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={{ nodes, edges: [] }} />,
    );
    expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe(
      "false",
    );
    expect(container.querySelectorAll(".react-flow__node").length).toBe(80);
  });

  it("mounts only viewport-near nodes when the host has a measured size", { timeout: 30_000 }, () => {
    const restore = installImmediateGraphHostSize();
    const nodes = Array.from({ length: 200 }, (_, index) => ({
      id: `n${index}`,
      type: "debug.log",
      position: { x: (index % 20) * 400, y: Math.floor(index / 20) * 400 },
      data: { message: String(index), __pins: debugLogPins },
    }));
    const edges = [
      { id: "link", source: "n0", target: "n199", type: "default" as const },
    ];
    try {
      const { container, getByTestId } = render(
        <GraphEditor initialGraph={{ nodes, edges }} />,
      );
      expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe(
        "true",
      );
      const mounted = container.querySelectorAll(".react-flow__node").length;
      expect(mounted).toBeGreaterThan(0);
      expect(mounted).toBeLessThan(80);
      expect(container.querySelector('[data-id="n0"]')).not.toBeNull();
      expect(container.querySelector('[data-id="n199"]')).not.toBeNull();
    } finally {
      restore();
    }
  });

  it("keeps a focused off-screen node mounted when virtualizing", { timeout: 30_000 }, () => {
    const restore = installImmediateGraphHostSize();
    const nodes = Array.from({ length: 200 }, (_, index) => ({
      id: `n${index}`,
      type: "debug.log",
      position: { x: (index % 20) * 400, y: Math.floor(index / 20) * 400 },
      data: { message: String(index), __pins: debugLogPins },
    }));
    try {
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={{ nodes, edges: [] }}
          focusedNodeId="n199"
        />,
      );
      expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe(
        "true",
      );
      const mounted = container.querySelectorAll(".react-flow__node").length;
      expect(mounted).toBeGreaterThan(0);
      expect(mounted).toBeLessThan(80);
      expect(container.querySelector('[data-id="n199"]')).not.toBeNull();
    } finally {
      restore();
    }
  });

  it("keeps a selected off-screen node mounted so Copy stays available", { timeout: 30_000 }, () => {
    const restore = installImmediateGraphHostSize();
    const nodes = Array.from({ length: 200 }, (_, index) => ({
      id: `n${index}`,
      type: "debug.log",
      position: { x: (index % 20) * 400, y: Math.floor(index / 20) * 400 },
      data: { message: String(index), __pins: debugLogPins },
    }));
    try {
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={{ nodes, edges: [] }}
          selectedNodeId="n199"
        />,
      );
      expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe(
        "true",
      );
      const mounted = container.querySelectorAll(".react-flow__node").length;
      expect(mounted).toBeGreaterThan(0);
      expect(mounted).toBeLessThan(80);
      expect(container.querySelector('[data-id="n199"]')).not.toBeNull();
      expect(getByTestId("graph-copy")).toHaveProperty("disabled", false);
    } finally {
      restore();
    }
  });

  it("frames unmounted off-screen nodes with Size Graph to Fit", { timeout: 15_000 }, async () => {
    const restore = installImmediateGraphHostSize();
    const nodes = [
      { id: "near", position: { x: 0, y: 0 } },
      { id: "far", position: { x: 6000, y: 4000 } },
    ].map((node) => ({
      ...node,
      type: "debug.log",
      data: { message: node.id, __pins: debugLogPins },
    }));
    try {
      const { container, getByRole } = render(
        <GraphEditor
          initialGraph={{ nodes, edges: [] }}
          sessionViewport={{ x: 0, y: 0, zoom: 1 }}
        />,
      );
      expect(container.querySelector('[data-id="far"]')).toBeNull();
      fireEvent.click(getByRole("button", { name: "Size Graph to Fit" }));
      await waitFor(() => {
        expect(container.querySelector('[data-id="far"]')).not.toBeNull();
      });
      expect(container.querySelector('[data-id="near"]')).not.toBeNull();
    } finally {
      restore();
    }
  });

  it("hands ReactFlow the same wire list while a node moves, so it does not rebuild its wire lookup each frame", () => {
    const restore = installImmediateGraphHostSize();
    const nodes = ["a", "b"].map((id, index) => ({
      id,
      type: "debug.log",
      position: { x: index * 400, y: 0 },
      data: { message: id, __pins: debugLogPins },
    }));
    let store!: ReturnType<typeof useStoreApi>;
    function StoreProbe() {
      store = useStoreApi();
      return null;
    }
    try {
      const { getByTestId } = render(
        <GraphEditor
          initialGraph={{ nodes, edges: [{ id: "w", source: "a", sourceHandle: "execOut", target: "b", targetHandle: "execIn" }] }}
          sessionViewport={{ x: 0, y: 0, zoom: 1 }}
          commitPositionsOnDragEnd
          toolbarExtra={<StoreProbe />}
        />,
      );
      expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe("true");
      const edgesBefore = store.getState().edges;
      const nodesBefore = store.getState().nodes;
      for (const x of [10, 20, 30]) {
        act(() => {
          store.getState().onNodesChange!([{ id: "a", type: "position", position: { x, y: 0 }, dragging: true }]);
        });
      }
      expect(store.getState().nodes).not.toBe(nodesBefore);
      expect(store.getState().nodes.find((node) => node.id === "a")?.position).toEqual({ x: 30, y: 0 });
      expect(store.getState().edges).toBe(edgesBefore);
    } finally {
      restore();
    }
  });

  it("keeps the nodes a pan or zoom gesture leaves mounted until the gesture ends", async () => {
    const restore = installImmediateGraphHostSize();
    const nodes = [{ id: "near", type: "debug.log", position: { x: 0, y: 0 }, data: { message: "near", __pins: debugLogPins } }];
    let store!: ReturnType<typeof useStoreApi>;
    let flow!: ReturnType<typeof useReactFlow>;
    function Probe() {
      store = useStoreApi();
      flow = useReactFlow();
      return null;
    }
    try {
      const { container } = render(
        <GraphEditor initialGraph={{ nodes, edges: [] }} sessionViewport={{ x: 0, y: 0, zoom: 1 }} toolbarExtra={<Probe />} />,
      );
      const mounted = () => container.querySelector('[data-id="near"]') !== null;
      expect(mounted()).toBe(true);
      // A drag on the pane starts a gesture (XYFlow passes its event) and pans 3000 px: past the usual 800 px keep margin.
      act(() => {
        store.getState().onMoveStart?.(new MouseEvent("mousedown"), { x: 0, y: 0, zoom: 1 });
      });
      act(() => {
        void flow.setViewport({ x: -3000, y: 0, zoom: 1 });
      });
      expect(mounted()).toBe(true);
      act(() => {
        store.getState().onMoveEnd?.(new MouseEvent("mouseup"), { x: -3000, y: 0, zoom: 1 });
      });
      await waitFor(() => expect(mounted()).toBe(false));
      // A programmatic move (no event) is no gesture: the same pan unmounts at once.
      act(() => {
        void flow.setViewport({ x: 0, y: 0, zoom: 1 });
      });
      await waitFor(() => expect(mounted()).toBe(true));
      act(() => {
        store.getState().onMoveStart?.(null, { x: 0, y: 0, zoom: 1 });
        void flow.setViewport({ x: -3000, y: 0, zoom: 1 });
      });
      await waitFor(() => expect(mounted()).toBe(false));
    } finally {
      restore();
    }
  });

  it("mounts the nodes a pan brings into range and drops the ones it leaves", { timeout: 15_000 }, async () => {
    const restore = installImmediateGraphHostSize();
    const nodes = [
      { id: "near", position: { x: 0, y: 0 } },
      { id: "far", position: { x: 6000, y: 4000 } },
    ].map((node) => ({
      ...node,
      type: "debug.log",
      data: { message: node.id, __pins: debugLogPins },
    }));
    let flow!: ReturnType<typeof useReactFlow>;
    function FlowProbe() {
      flow = useReactFlow();
      return null;
    }
    try {
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={{ nodes, edges: [] }}
          sessionViewport={{ x: 0, y: 0, zoom: 1 }}
          toolbarExtra={<FlowProbe />}
        />,
      );
      expect(container.querySelector('[data-id="far"]')).toBeNull();
      expect(getByTestId("graph-editor").getAttribute("data-visible-node-count")).toBe("1");

      act(() => {
        void flow.setViewport({ x: -6000, y: -4000, zoom: 1 });
      });
      await waitFor(() => expect(container.querySelector('[data-id="far"]')).not.toBeNull());
      expect(container.querySelector('[data-id="near"]')).toBeNull();
      expect(getByTestId("graph-editor").getAttribute("data-visible-node-count")).toBe("1");
    } finally {
      restore();
    }
  });

  describe("a wire dragged to the canvas edge", () => {
    // A 500 x 400 canvas at the window origin: the 40px edge band starts at x 460.
    const graph = (): GraphDocument => ({
      nodes: [
        { id: "n0", type: "debug.log", position: { x: 0, y: 0 }, data: { message: "a", __pins: debugLogPins } },
        { id: "n1", type: "debug.log", position: { x: 4000, y: 0 }, data: { message: "b", __pins: debugLogPins } },
      ],
      edges: [],
    });

    function setup(props: Partial<Parameters<typeof GraphEditor>[0]> = {}) {
      // Every element measures (so pins have handle bounds and a wire can start), and the graph host is 500 x 400.
      const restoreLayout = stubMeasuredGraphLayout();
      const hostSize = (size: number) => ({
        configurable: true,
        get(this: HTMLElement) {
          return this.getAttribute("data-testid") === "graph-editor" ? size : 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, "clientWidth", hostSize(500));
      Object.defineProperty(HTMLElement.prototype, "clientHeight", hostSize(400));
      const restoreSize = () => {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
        delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
        restoreLayout();
      };
      const frames = new Map<number, FrameRequestCallback>();
      let nextFrame = 0;
      const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
        nextFrame += 1;
        frames.set(nextFrame, callback);
        return nextFrame;
      });
      const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
        frames.delete(id);
      });
      const original = HTMLElement.prototype.getBoundingClientRect;
      const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("react-flow")
          ? ({ x: 0, y: 0, left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400, toJSON: () => ({}) } as DOMRect)
          : original.call(this);
      });
      const view = render(<GraphEditor initialGraph={graph()} {...props} />);
      const transform = () =>
        view.container.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform;
      const runFrames = (count: number) => {
        for (let index = 0; index < count; index += 1) {
          const pending = [...frames.values()];
          frames.clear();
          act(() => {
            for (const callback of pending) callback(performance.now());
          });
        }
      };
      const move = (x: number, y: number) => {
        // A held primary button, as a browser reports during a drag.
        fireEvent.mouseMove(document, { clientX: x, clientY: y, buttons: 1 });
      };
      const startWire = () => {
        const handle = view.container.querySelector('[data-id="n0"] [data-handleid="execOut"]')!;
        fireEvent.mouseDown(handle, { clientX: 60, clientY: 20, button: 0, buttons: 1 });
        move(200, 200);
        move(495, 200);
      };
      return {
        view,
        transform,
        runFrames,
        move,
        startWire,
        restore: () => {
          view.unmount();
          rect.mockRestore();
          request.mockRestore();
          cancel.mockRestore();
          restoreSize();
        },
      };
    }

    it("pans while the pointer is in the edge band, keeps the wire's node mounted, and stops when the pointer comes back", { timeout: 15_000 }, () => {
      const { view, transform, runFrames, move, startWire, restore } = setup();
      try {
        expect(view.getByTestId("graph-editor").getAttribute("data-virtualize")).toBe("true");
        expect(view.container.querySelector('[data-id="n1"]')).toBeNull();
        const before = transform();
        const editor = view.getByTestId("graph-editor");
        expect(editor.hasAttribute("data-wire-drag")).toBe(false);
        startWire();
        // The root marks the drag, which hides every node's breakpoint tab (graph-editor.css).
        expect(editor.hasAttribute("data-wire-drag")).toBe(true);
        // 100 frames at 15px each carry n0 far past the culling margin.
        runFrames(100);
        const panned = transform();
        expect(panned).not.toBe(before);
        // The wire still starts on n0, so its node and pin stay mounted for the drag's moves and release.
        expect(view.container.querySelector('[data-id="n0"] [data-handleid="execOut"]')).not.toBeNull();
        move(250, 200);
        runFrames(1);
        const settled = transform();
        runFrames(10);
        expect(transform()).toBe(settled);
        fireEvent.mouseUp(document, { clientX: 250, clientY: 200 });
        // Once the wire ends, n0 is culled like any node out of view, and the tabs come back.
        expect(view.container.querySelector('[data-id="n0"]')).toBeNull();
        expect(editor.hasAttribute("data-wire-drag")).toBe(false);
      } finally {
        restore();
      }
    });

    it("stops panning when a second pointer cancels the wire while the first rests at the edge", { timeout: 15_000 }, () => {
      // In Add Node mode a second pointer always cancels the wire.
      const { view, transform, runFrames, startWire, restore } = setup({ connectEndMode: "add-node" });
      try {
        const still = transform();
        startWire();
        runFrames(3);
        expect(transform()).not.toBe(still);
        const wireStart = view.container.querySelector('[data-id="n0"] [data-handleid="execOut"]')!;
        expect(wireStart.classList.contains("connectingfrom")).toBe(true);
        act(() => {
          dispatchPointerEvent(view.container.querySelector(".react-flow__pane")!, "pointerdown", {
            clientX: 250,
            clientY: 200,
            pointerId: 2,
          });
        });
        expect(wireStart.classList.contains("connectingfrom")).toBe(false);
        const cancelled = transform();
        runFrames(10);
        expect(transform()).toBe(cancelled);
      } finally {
        restore();
      }
    });

    it("stops panning when the window loses focus mid-drag", { timeout: 15_000 }, () => {
      const { transform, runFrames, startWire, restore } = setup();
      try {
        const still = transform();
        startWire();
        runFrames(3);
        expect(transform()).not.toBe(still);
        act(() => {
          window.dispatchEvent(new FocusEvent("blur"));
        });
        const blurred = transform();
        runFrames(10);
        expect(transform()).toBe(blurred);
      } finally {
        restore();
      }
    });
  });

  it("keeps virtualizing after a later 0×0 host size (hidden tab)", { timeout: 30_000 }, () => {
    const previous = globalThis.ResizeObserver;
    const observers: Array<{
      callback: ResizeObserverCallback;
      target: Element | null;
    }> = [];
    class ControllableResizeObserver {
      callback: ResizeObserverCallback;
      target: Element | null = null;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target: Element) {
        // Match the measured-host fixture; other jsdom elements have no layout.
        if (target.getAttribute("data-testid") !== "graph-editor") return;
        this.target = target;
        const width = 500;
        const height = 400;
        Object.defineProperty(target, "clientWidth", {
          configurable: true,
          value: width,
        });
        Object.defineProperty(target, "clientHeight", {
          configurable: true,
          value: height,
        });
        this.callback(
          [
            {
              target,
              contentRect: {
                width,
                height,
                top: 0,
                left: 0,
                right: width,
                bottom: height,
                x: 0,
                y: 0,
                toJSON: () => ({}),
              },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver =
      ControllableResizeObserver as unknown as typeof ResizeObserver;
    const nodes = Array.from({ length: 200 }, (_, index) => ({
      id: `n${index}`,
      type: "debug.log",
      position: { x: (index % 20) * 400, y: Math.floor(index / 20) * 400 },
      data: { message: String(index), __pins: debugLogPins },
    }));
    try {
      const { container, getByTestId } = render(
        <GraphEditor initialGraph={{ nodes, edges: [] }} />,
      );
      expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe(
        "true",
      );
      const mountedWhileVisible = container.querySelectorAll(
        ".react-flow__node",
      ).length;
      expect(mountedWhileVisible).toBeGreaterThan(0);
      expect(mountedWhileVisible).toBeLessThan(80);

      act(() => {
        for (const observer of observers) {
          if (observer.target?.getAttribute("data-testid") !== "graph-editor") {
            continue;
          }
          Object.defineProperty(observer.target, "clientWidth", {
            configurable: true,
            value: 0,
          });
          Object.defineProperty(observer.target, "clientHeight", {
            configurable: true,
            value: 0,
          });
          observer.callback(
            [
              {
                target: observer.target,
                contentRect: {
                  width: 0,
                  height: 0,
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  x: 0,
                  y: 0,
                  toJSON: () => ({}),
                },
              } as ResizeObserverEntry,
            ],
            observer as unknown as ResizeObserver,
          );
        }
      });

      expect(getByTestId("graph-editor").getAttribute("data-virtualize")).toBe(
        "true",
      );
      const mountedWhileHidden = container.querySelectorAll(
        ".react-flow__node",
      ).length;
      expect(mountedWhileHidden).toBe(mountedWhileVisible);
    } finally {
      globalThis.ResizeObserver = previous;
    }
  });

  it("draws the host's node icon in place of the kind icon on the canvas and in Add Node, and keeps the kind icon where it gives none", () => {
    const nodeIcon = (nodeType: string, data: Record<string, unknown>) =>
      nodeType === "custom.say" ? <svg data-testid={`host-icon-${String(data.title)}`} /> : undefined;
    const graph: GraphDocument = {
      nodes: [
        { id: "say", type: "custom.say", position: { x: 0, y: 0 }, data: { __nodeType: "custom.say", title: "Say", __pins: debugLogPins } },
        ...singleLogGraph().nodes,
      ],
      edges: [],
    };
    const { container, getByRole, getByTestId } = render(
      <GraphEditor
        initialGraph={graph}
        nodeIcon={nodeIcon}
        describeNode={(nodeType) => (nodeType === "custom.say" ? "Shows a line." : undefined)}
        paletteNodes={[
          { id: "custom.say", title: "Say", category: "Dialogue", defaultData: { title: "Row" } },
          { id: "debug.log", title: "Log", category: "Debug" },
        ]}
      />,
    );
    const say = container.querySelector('.react-flow__node[data-id="say"] [data-node-title]')!;
    expect(say.querySelector('[data-testid="host-icon-Say"]')).not.toBeNull();
    expect(say.querySelector("[data-node-kind]")).toBeNull();
    // The host's description titles the node when no documentation page does.
    expect(say.querySelector("[data-node-title-hint]")?.textContent).toBe("Say");
    const log = container.querySelector('.react-flow__node[data-id="log-1"] [data-node-title]')!;
    expect(log.querySelector("[data-node-icon]")).toBeNull();
    expect(log.querySelector("[data-node-kind]")).not.toBeNull();
    expect(log.querySelector("[data-node-title-hint]")).toBeNull();

    fireEvent.click(getByRole("button", { name: "Add Node" }));
    const palette = getByTestId("node-palette");
    expect(palette.querySelector('[data-testid="host-icon-Row"]')).not.toBeNull();
    expect(palette.querySelectorAll("[data-node-kind]").length).toBeGreaterThan(0);
  });

  it("renders an empty canvas without nodes", () => {
    const { container } = render(
      <GraphEditor initialGraph={{ nodes: [], edges: [] }} />,
    );
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(0);
  });

  it("renders pin handles when node data includes __pins", () => {
    const { container } = render(<GraphEditor initialGraph={graphWithPins()} />);
    expect(container.querySelectorAll(".react-flow__handle")).not.toHaveLength(0);
  });

  it.each(["log-a", "log-b"])("tap-connects execution to %s, including a self-cycle", (targetId) => {
    const onChange = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={graphWithPins()} onChange={onChange} />,
    );

    const nodeElements = container.querySelectorAll(".react-flow__node");
    expect(nodeElements.length).toBe(2);

    const source = nodeElements[0]?.querySelector(
      '[data-handleid="execOut"][data-handlepos="right"]',
    );
    const target = container.querySelector(`.react-flow__node[data-id="${targetId}"]`)?.querySelector(
      '[data-handleid="execIn"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(target!);

    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges).toHaveLength(1);
    expect(lastGraph.edges[0]).toMatchObject({
      source: "log-a",
      target: targetId,
      sourceHandle: "execOut",
      targetHandle: "execIn",
    });
  });

  it("adds a tap-to-connect edge without stripping existing wires", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [
        ...graphWithPins().nodes,
        {
          id: "log-c",
          type: "debug.log",
          position: { x: 560, y: 0 },
          data: { message: "C", __pins: debugLogPins },
        },
      ],
      edges: [
        {
          id: "e:log-a:execOut:log-b:execIn",
          source: "log-a",
          target: "log-b",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );

    const source = container.querySelector(
      '[data-id="log-a"] [data-handleid="execOut"][data-handlepos="right"]',
    );
    const target = container.querySelector(
      '[data-id="log-c"] [data-handleid="execIn"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(target!);

    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "log-a",
          target: "log-b",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
        expect.objectContaining({
          source: "log-a",
          target: "log-c",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
      ]),
    );
    expect(lastGraph.edges).toHaveLength(2);
  });

  describe("tap to connect", () => {
    const threeLogs = (): GraphDocument => ({
      nodes: [
        ...graphWithPins().nodes,
        {
          id: "log-c",
          type: "debug.log",
          position: { x: 560, y: 0 },
          data: { message: "C", __pins: debugLogPins },
        },
      ],
      edges: [],
    });
    const pin = (container: HTMLElement, nodeId: string, pinId: string) => {
      const handle = container.querySelector(`[data-id="${nodeId}"] [data-handleid="${pinId}"]`);
      expect(handle).not.toBeNull();
      return handle!;
    };

    it("starts a connection from an input pin", () => {
      const onChange = vi.fn();
      const { container } = renderTapToConnect(
        <GraphEditor initialGraph={graphWithPins()} onChange={onChange} />,
      );

      fireEvent.click(pin(container, "log-b", "execIn"));
      fireEvent.click(pin(container, "log-a", "execOut"));

      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({
          source: "log-a",
          target: "log-b",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
      ]);
    });

    it("replaces the chosen pin with another on the same side", () => {
      const onChange = vi.fn();
      const { container } = renderTapToConnect(
        <GraphEditor initialGraph={threeLogs()} onChange={onChange} />,
      );

      fireEvent.click(pin(container, "log-b", "execIn"));
      fireEvent.click(pin(container, "log-c", "execIn"));
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.click(pin(container, "log-a", "execOut"));

      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({ source: "log-a", target: "log-c" }),
      ]);
    });

    it("cancels the chosen pin when it is tapped again", () => {
      const onChange = vi.fn();
      const { container } = renderTapToConnect(
        <GraphEditor initialGraph={graphWithPins()} onChange={onChange} />,
      );

      fireEvent.click(pin(container, "log-b", "execIn"));
      fireEvent.click(pin(container, "log-b", "execIn"));
      fireEvent.click(pin(container, "log-a", "execOut"));

      expect(onChange).not.toHaveBeenCalled();
      // The output tap started a new connection instead.
      fireEvent.click(pin(container, "log-b", "execIn"));
      expect((onChange.mock.calls.at(-1)?.[0] as GraphDocument).edges).toHaveLength(1);
    });

    it("drops the chosen pin when something else is tapped or Escape is pressed, but keeps it through a drag", () => {
      const onChange = vi.fn();
      const { container } = renderTapToConnect(
        <GraphEditor initialGraph={threeLogs()} onChange={onChange} />,
      );
      const body = (nodeId: string) => container.querySelector(`[data-id="${nodeId}"] [data-node-role]`)!;
      const tap = (target: Element, moveBy = 0) => {
        dispatchPointerEvent(target, "pointerdown", { clientX: 10, clientY: 10 });
        dispatchPointerEvent(target, "pointerup", { clientX: 10 + moveBy, clientY: 10 });
      };

      // A tap on another node drops it: the output tap then chooses a pin instead of connecting.
      fireEvent.click(pin(container, "log-b", "execIn"));
      tap(body("log-c"));
      fireEvent.click(pin(container, "log-a", "execOut"));
      expect(onChange).not.toHaveBeenCalled();

      // Escape drops the output chosen just now: the input tap then chooses a pin too.
      fireEvent.keyDown(document.body, { key: "Escape" });
      fireEvent.click(pin(container, "log-c", "execIn"));
      expect(onChange).not.toHaveBeenCalled();

      // A press that moves (a pan or a drag) keeps the chosen input, so the other side still connects.
      tap(body("log-b"), 40);
      fireEvent.click(pin(container, "log-a", "execOut"));
      expect((onChange.mock.calls.at(-1)?.[0] as GraphDocument).edges).toEqual([
        expect.objectContaining({ source: "log-a", target: "log-c" }),
      ]);
    });

    it("ignores pin taps while Tap to Connect Pins is off", () => {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor initialGraph={graphWithPins()} onChange={onChange} />,
      );

      fireEvent.click(pin(container, "log-a", "execOut"));
      fireEvent.click(pin(container, "log-b", "execIn"));

      expect(onChange).not.toHaveBeenCalled();
    });
  });

  it.each([
    [undefined, "1"],
    [1.5, "1.5"],
  ])("scales pins by the Large Pins setting (%s)", (pinScale, expected) => {
    const { getByTestId } = render(
      <GraphInteractionSettingsContext.Provider
        value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, pinScale }}
      >
        <GraphEditor initialGraph={graphWithPins()} />
      </GraphInteractionSettingsContext.Provider>,
    );
    expect(getByTestId("graph-editor").style.getPropertyValue("--graph-pin-scale")).toBe(expected);
  });

  it("keeps a second exec wire into the same exec input", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [
        ...graphWithPins().nodes,
        {
          id: "log-c",
          type: "debug.log",
          position: { x: 560, y: 0 },
          data: { message: "C", __pins: debugLogPins },
        },
      ],
      edges: [
        {
          id: "e:log-a:execOut:log-c:execIn",
          source: "log-a",
          target: "log-c",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );

    const source = container.querySelector(
      '[data-id="log-b"] [data-handleid="execOut"][data-handlepos="right"]',
    );
    const target = container.querySelector(
      '[data-id="log-c"] [data-handleid="execIn"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(target!);

    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges).toHaveLength(2);
    expect(lastGraph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "log-a",
          target: "log-c",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
        expect.objectContaining({
          source: "log-b",
          target: "log-c",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
      ]),
    );
  });

  it("replaces an existing data wire when connecting a second source to the same input", () => {
    const onChange = vi.fn();
    const stringOutPins = [
      {
        id: "value",
        name: "value",
        kind: "data" as const,
        direction: "out" as const,
        type: { kind: "string" },
      },
    ];
    const graph: GraphDocument = {
      nodes: [
        {
          id: "get-a",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: { __pins: stringOutPins },
        },
        {
          id: "get-b",
          type: "variables.get",
          position: { x: 0, y: 120 },
          data: { __pins: stringOutPins },
        },
        {
          id: "log-b",
          type: "debug.log",
          position: { x: 280, y: 0 },
          data: { message: "B", __pins: debugLogPins },
        },
      ],
      edges: [
        {
          id: "e:get-a:value:log-b:message",
          source: "get-a",
          target: "log-b",
          sourceHandle: "value",
          targetHandle: "message",
        },
      ],
    };
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );

    const source = container.querySelector(
      '[data-id="get-b"] [data-handleid="value"][data-handlepos="right"]',
    );
    const target = container.querySelector(
      '[data-id="log-b"] [data-handleid="message"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(target!);

    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges).toEqual([
      expect.objectContaining({
        source: "get-b",
        target: "log-b",
        sourceHandle: "value",
        targetHandle: "message",
      }),
    ]);
  });

  it("stores an input-first pin drag as output-to-input", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const stringOutPins = [
        {
          id: "value",
          name: "value",
          kind: "data" as const,
          direction: "out" as const,
          type: { kind: "string" },
        },
      ];
      const { container } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "get-a",
                type: "variables.get",
                position: { x: 0, y: 0 },
                data: { __pins: stringOutPins },
              },
              {
                id: "log-b",
                type: "debug.log",
                position: { x: 280, y: 0 },
                data: { message: "B", __pins: debugLogPins },
              },
            ],
            edges: [],
          }}
          connectEndMode="zone-add-node"
          onChange={onChange}
        />,
      );
      const flow = container.querySelector(".react-flow");
      expect(flow).not.toBeNull();
      mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
      const input = container.querySelector(
        '[data-id="log-b"] [data-handleid="message"][data-handlepos="left"]',
      );
      const output = container.querySelector(
        '[data-id="get-a"] [data-handleid="value"][data-handlepos="right"]',
      );
      expect(input).not.toBeNull();
      expect(output).not.toBeNull();
      mockHandleRect(input!, { left: 280, top: 40, width: 44, height: 44 });
      mockHandleRect(output!, { left: 0, top: 0, width: 44, height: 44 });
      act(() => {
        dragHandle(input!, { x: 302, y: 62 }, { x: 22, y: 22 });
      });
      expect(onChange).toHaveBeenCalled();
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({
          source: "get-a",
          target: "log-b",
          sourceHandle: "value",
          targetHandle: "message",
        }),
      ]);
    } finally {
      restoreLayout();
    }
  });

  it("does not keep a reverse duplicate when reconnecting an existing data wire from its input", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const stringOutPins = [
        {
          id: "value",
          name: "value",
          kind: "data" as const,
          direction: "out" as const,
          type: { kind: "string" },
        },
      ];
      const { container } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "get-a",
                type: "variables.get",
                position: { x: 0, y: 0 },
                data: { __pins: stringOutPins },
              },
              {
                id: "log-b",
                type: "debug.log",
                position: { x: 280, y: 0 },
                data: { message: "B", __pins: debugLogPins },
              },
            ],
            edges: [
              {
                id: "e:get-a:value:log-b:message",
                source: "get-a",
                target: "log-b",
                sourceHandle: "value",
                targetHandle: "message",
              },
            ],
          }}
          connectEndMode="zone-add-node"
          onChange={onChange}
        />,
      );
      const flow = container.querySelector(".react-flow");
      expect(flow).not.toBeNull();
      mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
      const input = container.querySelector(
        '[data-id="log-b"] [data-handleid="message"][data-handlepos="left"]',
      );
      const output = container.querySelector(
        '[data-id="get-a"] [data-handleid="value"][data-handlepos="right"]',
      );
      expect(input).not.toBeNull();
      expect(output).not.toBeNull();
      mockHandleRect(input!, { left: 280, top: 40, width: 44, height: 44 });
      mockHandleRect(output!, { left: 0, top: 0, width: 44, height: 44 });
      onChange.mockClear();
      act(() => {
        dragHandle(input!, { x: 302, y: 62 }, { x: 22, y: 22 });
      });
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as
        | GraphDocument
        | undefined;
      const edges = lastGraph?.edges ?? [
        {
          source: "get-a",
          target: "log-b",
          sourceHandle: "value",
          targetHandle: "message",
        },
      ];
      expect(edges).toHaveLength(1);
      expect(edges[0]).toMatchObject({
        source: "get-a",
        target: "log-b",
        sourceHandle: "value",
        targetHandle: "message",
      });
    } finally {
      restoreLayout();
    }
  });

  it("breaks all wires on a pin when a drag is released without connecting", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />,
      );

      const source = container.querySelector(
        '[data-id="log-a"] [data-handleid="execOut"][data-handlepos="right"]',
      );
      expect(source).not.toBeNull();
      mockHandleRect(source!, { left: 0, top: 0, width: 44, height: 44 });
      onChange.mockClear();

      act(() => {
        dragHandle(source!, { x: 22, y: 22 }, { x: 55, y: 22 });
      });

      expect(onChange).toHaveBeenCalled();
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([]);
    } finally {
      restoreLayout();
    }
  });

  it.each([
    // The cancel zone is 40px at the default zoom, three times that at the ceiling and half at the floor.
    { zoom: 0.5, drop: { x: 22, y: 55 }, breaks: true },
    { zoom: 1.5, drop: { x: 22, y: 122 }, breaks: true },
    { zoom: 0.1, drop: { x: 52, y: 22 }, breaks: false },
  ])("scales the release's cancel zone with zoom ($zoom)", ({ zoom, drop, breaks }) => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          paletteNodes={pinDragPalette}
          sessionViewport={{ x: 0, y: 0, zoom }}
          onChange={onChange}
        />,
      );
      const source = container.querySelector(
        '[data-id="log-a"] [data-handleid="execOut"][data-handlepos="right"]',
      );
      expect(source).not.toBeNull();
      mockHandleRect(source!, { left: 0, top: 0, width: 44, height: 44 });
      onChange.mockClear();

      act(() => {
        dragHandle(source!, { x: 22, y: 22 }, drop);
      });

      if (breaks) {
        expect(onChange.mock.calls.at(-1)?.[0].edges).toEqual([]);
        expect(queryByTestId("node-palette-body")).toBeNull();
      } else {
        expect(onChange).not.toHaveBeenCalled();
        expect(queryByTestId("node-palette-body")).not.toBeNull();
      }
    } finally {
      restoreLayout();
    }
  });

  it.each([
    // 24px on screen at the default zoom, scaled like the other distances: 48 graph units from 25% up, wider below.
    { zoom: 0.5, radius: "48" },
    { zoom: 1.5, radius: "48" },
    { zoom: 0.1, radius: "120" },
    // Where a whole node takes the wire: not from the middle of a state card (88 high) to its top or bottom.
    { zoom: 0.5, radius: "20", ofNodes: " between whole nodes" },
    { zoom: 0.1, radius: "20", ofNodes: " between whole nodes" },
  ])("sets the wire's pin snap radius$ofNodes for zoom $zoom", ({ zoom, radius, ofNodes }) => {
    function RadiusProbe() {
      const value = useStore((state) => state.connectionRadius);
      return <span data-testid="connection-radius">{String(Math.round(value))}</span>;
    }
    render(
      <GraphEditor
        initialGraph={singleLogGraph()}
        sessionViewport={{ x: 0, y: 0, zoom }}
        toolbarExtra={<RadiusProbe />}
        connectDraggedToNode={ofNodes ? () => null : undefined}
      />,
    );
    expect(screen.getByTestId("connection-radius").textContent).toBe(radius);
  });

  it("breaks links in the active graph safe zone when another graph reuses its node ids", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const first = render(<GraphEditor initialGraph={graphWithWiredPins()} />);
      const second = render(<GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />);
      const selector = '[data-id="log-a"] [data-handleid="execOut"][data-handlepos="right"]';
      mockHandleRect(first.container.querySelector(selector)!, { left: 0, top: 0, width: 44, height: 44 });
      const source = second.container.querySelector(selector)!;
      mockHandleRect(source, { left: 500, top: 0, width: 44, height: 44 });
      onChange.mockClear();
      act(() => dragHandle(source, { x: 522, y: 22 }, { x: 555, y: 22 }));
      expect(second.queryByTestId("node-palette-body")).toBeNull();
      expect(onChange.mock.calls.at(-1)?.[0].edges).toEqual([]);
    } finally {
      restoreLayout();
    }
  });

  it("renders no wire when its host renders it again unchanged", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      let wires = 0;
      // Not memoized, so it renders whenever the canvas renders its wire.
      const edgeTypes = {
        default: (props: EdgeProps) => {
          wires += 1;
          return <BezierEdge {...props} />;
        },
      };
      const initialGraph = graphWithWiredPins();
      const editor = () => <GraphEditor initialGraph={initialGraph} edgeTypes={edgeTypes} />;
      const view = render(editor());
      await waitFor(() => expect(wires).toBeGreaterThan(0));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      wires = 0;
      await act(async () => view.rerender(editor()));
      expect(wires).toBe(0);
    } finally {
      restoreLayout();
    }
  });

  it("does not break wires when the drag is released on the source handle", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />,
      );

      const source = container.querySelector(
        '[data-id="log-a"] [data-handleid="execOut"][data-handlepos="right"]',
      );
      expect(source).not.toBeNull();
      mockHandleRect(source!, { left: 0, top: 0, width: 44, height: 44 });
      onChange.mockClear();

      act(() => {
        dragHandle(source!, { x: 22, y: 22 }, { x: 30, y: 22 });
      });

      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  it("opens a pin-filtered Add Node menu when a far pin drag is released", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, getByTestId, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          paletteNodes={pinDragPalette}
        />,
      );
      const source = mockPinDragLayout(container);
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop);
      });
      expect(getByTestId("node-palette-body")).toBeTruthy();
      expect(getByTestId("node-palette-item-debug.log")).toBeTruthy();
      expect(queryByTestId("node-palette-item-math.add")).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it("offers and adds from Connect to's Add Node… what a wire dropped from the same pin does", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const openings: Array<(container: HTMLElement) => void> = [
        (container) => act(() => dragHandle(mockPinDragLayout(container), { x: 22, y: 22 }, farDrop)),
        (container) => {
          mockPinDragLayout(container);
          const node = container.querySelector<HTMLElement>('.react-flow__node[data-id="log-a"]')!;
          fireEvent.contextMenu(node.firstElementChild!);
          fireEvent.click(screen.getByTestId("context-menu-item-connect-to"));
          const pin = screen.queryByTestId("graph-link-menu-item-pin-execOut-out");
          if (pin) fireEvent.click(pin);
          fireEvent.click(screen.getByTestId("graph-link-menu-item-add-node"));
        },
      ];
      const results = openings.map((open) => {
        const onChange = vi.fn();
        const { container, unmount } = render(<GraphEditor initialGraph={graphWithPins()} paletteNodes={pinDragPalette} onChange={onChange} />);
        const before = new Set(graphWithPins().nodes.map((node) => node.id));
        open(container);
        const offered = [...document.querySelectorAll('[data-testid^="node-palette-item-"]')].map((row) => row.getAttribute("data-testid"));
        onChange.mockClear();
        fireEvent.click(screen.getByTestId("node-palette-item-debug.log"));
        expect(onChange).toHaveBeenCalledTimes(1);
        const graph = onChange.mock.calls[0]![0] as GraphDocument;
        unmount();
        const nameOf = (id: string) => (before.has(id) ? id : "added");
        return {
          offered,
          nodes: graph.nodes.map((node) => ({ id: nameOf(node.id), type: node.type, data: node.data })),
          edges: graph.edges.map((edge) => [nameOf(edge.source), edge.sourceHandle, nameOf(edge.target), edge.targetHandle]),
        };
      });
      expect(results[1]).toEqual(results[0]);
      expect(results[0]!.edges).toContainEqual(["log-a", "execOut", "added", "execIn"]);
    } finally {
      restoreLayout();
    }
  });

  it("keeps the released wire drawn from its pin while Add Node is open, and drops it when the menu closes", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, getByTestId, queryByTestId } = render(
        <GraphEditor initialGraph={graphWithPins()} paletteNodes={pinDragPalette} />,
      );
      const source = mockPinDragLayout(container);
      expect(queryByTestId("pending-connection-wire")).toBeNull();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop);
      });
      expect(getByTestId("node-palette-body")).toBeTruthy();
      const wire = getByTestId("pending-connection-wire").querySelector("path");
      // A curve from the pin to the release point, in the dragged pin's colour.
      expect(wire?.getAttribute("d")).toMatch(/^M[\d.-]+,[\d.-]+ C/);
      expect(wire?.getAttribute("class")).toContain("react-flow__connection-path");
      expect(wire?.style.stroke).not.toBe("");

      fireEvent.keyDown(getByTestId("node-palette-search"), { key: "Escape" });
      expect(queryByTestId("pending-connection-wire")).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it("ranks Branch first when dragging a Bool pin off a node that also has Exec", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const sourcePins = [
        {
          id: "execOut",
          name: "then",
          kind: "exec" as const,
          direction: "out" as const,
          type: { kind: "exec" },
        },
        {
          id: "value",
          name: "value",
          kind: "data" as const,
          direction: "out" as const,
          type: { kind: "bool" },
        },
      ];
      const { container } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "src",
                type: "logic.compare",
                position: { x: 0, y: 0 },
                data: { title: "Compare", __pins: sourcePins },
              },
            ],
            edges: [],
          }}
          paletteNodes={[
            {
              id: "debug.print",
              title: "Print",
              category: "Debug",
              pins: [
                {
                  id: "execIn",
                  name: "exec",
                  kind: "exec",
                  direction: "in",
                  type: { kind: "exec" },
                },
                {
                  id: "message",
                  name: "message",
                  kind: "data",
                  direction: "in",
                  type: { kind: "boxedWildcard" },
                },
              ],
            },
            {
              id: "logic.and",
              title: "AND",
              category: "logic",
              pins: [
                {
                  id: "a",
                  name: "A",
                  kind: "data",
                  direction: "in",
                  type: { kind: "bool" },
                },
                {
                  id: "b",
                  name: "B",
                  kind: "data",
                  direction: "in",
                  type: { kind: "bool" },
                },
              ],
            },
            {
              id: "flow.branch",
              title: "Branch",
              category: "flow",
              pins: [
                {
                  id: "execIn",
                  name: "exec",
                  kind: "exec",
                  direction: "in",
                  type: { kind: "exec" },
                },
                {
                  id: "condition",
                  name: "condition",
                  kind: "data",
                  direction: "in",
                  type: { kind: "bool" },
                },
              ],
            },
          ]}
        />,
      );
      const flow = container.querySelector(".react-flow");
      expect(flow).not.toBeNull();
      mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
      const source = container.querySelector(
        '[data-id="src"] [data-handleid="value"]',
      );
      expect(source).not.toBeNull();
      mockHandleRect(source!, { left: 0, top: 0, width: 44, height: 44 });
      act(() => {
        dragHandle(source!, { x: 22, y: 22 }, farDrop);
      });
      expect(
        [...document.querySelectorAll('[data-testid^="node-palette-item-"]')].map(
          (el) => el.getAttribute("data-testid"),
        ),
      ).toEqual([
        "node-palette-item-flow.branch",
        "node-palette-item-logic.and",
        "node-palette-item-debug.print",
      ]);
    } finally {
      restoreLayout();
    }
  });

  it("does not break wires when a far pin drag is released without a second pointer", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      onChange.mockClear();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop);
      });
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  it("hands a wire released over an accepting node's body to pinDrop instead of wiring it", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const drop = vi.fn();
      const accepts = vi.fn((nodeId: string) => nodeId === "log-b");
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          paletteNodes={pinDragPalette}
          pinDrop={{ accepts, drop }}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      onChange.mockClear();
      // log-b's body spans x 280-460; its pins sit elsewhere.
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, { x: 400, y: 60 });
      });

      const execOut = debugLogPins.find((pin) => pin.id === "execOut");
      expect(drop).toHaveBeenCalledWith("log-b", { nodeId: "log-a", pin: execOut, type: { kind: "exec" } });
      expect(onChange).not.toHaveBeenCalled();
      expect(queryByTestId("node-palette-body")).toBeNull();

      // A node that does not take it leaves the release as it was.
      accepts.mockReturnValue(false);
      drop.mockClear();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, { x: 400, y: 60 });
      });
      expect(drop).not.toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  it("does not open Add Node when a second pointer lands in the source safe zone", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          paletteNodes={pinDragPalette}
        />,
      );
      const source = mockPinDragLayout(container);
      const pane = container.querySelector(".react-flow__pane");
      expect(pane).not.toBeNull();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, { x: 40, y: 22 }, () => {
          dispatchPointerEvent(pane!, "pointerdown", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
          dispatchPointerEvent(pane!, "pointerup", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
        });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it("does not open Add Node when a second pointer taps during a far pin drag", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          paletteNodes={pinDragPalette}
        />,
      );
      const source = mockPinDragLayout(container);
      const pane = container.querySelector(".react-flow__pane");
      expect(pane).not.toBeNull();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop, () => {
          dispatchPointerEvent(pane!, "pointerdown", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
          dispatchPointerEvent(pane!, "pointerup", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
        });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it("cancels a pin drag on a second pointer in add-node mode", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          connectEndMode="add-node"
          paletteNodes={pinDragPalette}
        />,
      );
      const source = mockPinDragLayout(container);
      const pane = container.querySelector(".react-flow__pane");
      expect(pane).not.toBeNull();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop, () => {
          dispatchPointerEvent(pane!, "pointerdown", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
          dispatchPointerEvent(pane!, "pointerup", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
        });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
      expect(queryByTestId("node-palette")).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it.each([
    // Between the nodes, 62px from log-b's exec input (302, 22): a release there snap-connects, so the wire stays.
    { at: { x: 240, y: 22 }, cancels: false },
    // Far from every pin: a release there opens Add Node, so a second pointer cancels.
    { at: farDrop, cancels: true },
  ])("cancels on a second pointer in zone-add-node mode only where a release would open Add Node ($at.x)", ({ at, cancels }) => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          connectEndMode="zone-add-node"
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      const pane = container.querySelector(".react-flow__pane");
      expect(pane).not.toBeNull();
      onChange.mockClear();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, at, () => {
          dispatchPointerEvent(pane!, "pointerdown", { clientX: 600, clientY: 300, pointerId: 2 });
          dispatchPointerEvent(pane!, "pointerup", { clientX: 600, clientY: 300, pointerId: 2 });
        });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
      const edges = (onChange.mock.calls.at(-1)?.[0] as GraphDocument | undefined)?.edges ?? [];
      expect(edges).toEqual(cancels ? [] : [
        expect.objectContaining({ source: "log-a", sourceHandle: "execOut", target: "log-b", targetHandle: "execIn" }),
      ]);
    } finally {
      restoreLayout();
    }
  });

  it("does not open Add Node or break wires after a second-pointer cancel", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      const pane = container.querySelector(".react-flow__pane");
      expect(pane).not.toBeNull();
      onChange.mockClear();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop, () => {
          dispatchPointerEvent(pane!, "pointerdown", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
          dispatchPointerEvent(pane!, "pointerup", {
            clientX: 400,
            clientY: 100,
            pointerId: 2,
          });
        });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  describe("touch hold on a pin", () => {
    const touchList = (point: { x: number; y: number }) => [{ identifier: 7, clientX: point.x, clientY: point.y } as Touch];
    const touch = (target: EventTarget, type: "touchstart" | "touchmove" | "touchend", point: { x: number; y: number }) => {
      target.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: type === "touchend" ? [] : touchList(point),
          changedTouches: touchList(point),
        }),
      );
    };
    /** A finger down on the pin, as a browser reports it: a pointer event, then a touch event. */
    const press = (source: Element, point: { x: number; y: number }) => {
      const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y });
      Object.defineProperty(down, "pointerId", { value: 7 });
      Object.defineProperty(down, "pointerType", { value: "touch" });
      Object.defineProperty(down, "isPrimary", { value: true });
      source.dispatchEvent(down);
      touch(source, "touchstart", point);
    };
    const move = (point: { x: number; y: number }) => {
      dispatchPointerEvent(document.body, "pointermove", { clientX: point.x, clientY: point.y, pointerId: 7 });
      touch(document, "touchmove", point);
    };
    const lift = (source: Element, point: { x: number; y: number }) => {
      dispatchPointerEvent(document.body, "pointerup", { clientX: point.x, clientY: point.y, pointerId: 7 });
      touch(document, "touchend", point);
      fireEvent.click(source);
    };

    it.each([
      ["after the wire began", true],
      ["before the wire began", false],
    ])("opens the pin menu and ends the press with no action %s", (_, jitter) => {
      vi.useFakeTimers();
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const onChange = vi.fn();
        const { container, queryByTestId } = renderTapToConnect(
          <GraphEditor initialGraph={graphWithWiredPins()} paletteNodes={pinDragPalette} onChange={onChange} />,
        );
        const source = mockPinDragLayout(container);
        onChange.mockClear();
        act(() => {
          press(source, { x: 22, y: 22 });
          // A finger is never quite still: past XYFlow's 1px wire threshold, inside the hold's slop.
          if (jitter) move({ x: 25, y: 24 });
        });
        act(() => {
          vi.advanceTimersByTime(500);
        });
        expect(screen.getAllByTestId("context-menu-panel")).toHaveLength(1);
        expect(screen.getByTestId("context-menu-item-break-pin-links")).toBeTruthy();
        act(() => {
          move(farDrop);
          lift(source, farDrop);
        });
        expect(queryByTestId("node-palette-body")).toBeNull();
        expect(queryByTestId("pending-connection-wire")).toBeNull();
        expect(onChange).not.toHaveBeenCalled();
        expect(source.className).not.toContain("ring-selection");
        expect(container.querySelectorAll(".react-flow__node.selected")).toHaveLength(0);
      } finally {
        restoreLayout();
      }
    });

    it("draws a wire as before when the finger moves before the hold", () => {
      vi.useFakeTimers();
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const { container, getByTestId } = render(
          <GraphEditor initialGraph={graphWithWiredPins()} paletteNodes={pinDragPalette} />,
        );
        const source = mockPinDragLayout(container);
        act(() => {
          press(source, { x: 22, y: 22 });
          move(farDrop);
        });
        act(() => {
          vi.advanceTimersByTime(500);
        });
        expect(screen.queryByTestId("context-menu-panel")).toBeNull();
        act(() => {
          dispatchPointerEvent(document.body, "pointerup", { clientX: farDrop.x, clientY: farDrop.y, pointerId: 7 });
          touch(document, "touchend", farDrop);
        });
        expect(getByTestId("node-palette-body")).toBeTruthy();
      } finally {
        restoreLayout();
      }
    });
  });

  it("ends a pin drag whose touch is cancelled, so a later release does nothing", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      onChange.mockClear();
      const touches = (identifier: number, point: { x: number; y: number }) => [
        { identifier, clientX: point.x, clientY: point.y } as Touch,
      ];
      act(() => {
        source.dispatchEvent(
          new TouchEvent("touchstart", {
            bubbles: true,
            cancelable: true,
            touches: touches(7, { x: 22, y: 22 }),
            changedTouches: touches(7, { x: 22, y: 22 }),
          }),
        );
        document.dispatchEvent(
          new TouchEvent("touchmove", {
            bubbles: true,
            cancelable: true,
            touches: touches(7, farDrop),
            changedTouches: touches(7, farDrop),
          }),
        );
        document.dispatchEvent(
          new TouchEvent("touchcancel", {
            bubbles: true,
            changedTouches: touches(7, farDrop),
          }),
        );
        // The next, unrelated tap is XYFlow's first release since the drag.
        document.dispatchEvent(
          new TouchEvent("touchend", {
            bubbles: true,
            cancelable: true,
            changedTouches: touches(8, farDrop),
          }),
        );
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  it.each(["a wire", "a wire a second finger had ended", "a press that had not moved yet"])("draws only the next wire after the system cancels %s, never both", (cancels) => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const graph = graphWithPins();
      const third = { ...graph.nodes[0]!, id: "log-c", position: { x: 600, y: 300 } };
      const { container } = render(
        <GraphEditor initialGraph={{ ...graph, nodes: [...graph.nodes, third] }} connectEndMode="zone-add-node" paletteNodes={pinDragPalette} onChange={onChange} />,
      );
      const cancelled = mockPinDragLayout(container);
      const source = container.querySelector('[data-id="log-c"] [data-handleid="execOut"][data-handlepos="right"]')!;
      mockHandleRect(source, { left: 600, top: 300, width: 44, height: 44 });
      onChange.mockClear();
      const touch = (target: EventTarget, type: string, identifier: number, point: { x: number; y: number }) => {
        const changed = [{ identifier, clientX: point.x, clientY: point.y } as Touch];
        const down = type === "touchstart" || type === "touchmove";
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: down ? changed : [], changedTouches: changed }));
      };
      act(() => {
        touch(cancelled, "touchstart", 7, { x: 22, y: 22 });
        if (cancels !== "a press that had not moved yet") touch(document, "touchmove", 7, farDrop);
        if (cancels === "a wire a second finger had ended") {
          const [first, second] = [{ identifier: 7, clientX: farDrop.x, clientY: farDrop.y, target: cancelled }, { identifier: 9, clientX: 40, clientY: 40, target: cancelled }] as unknown as Touch[];
          cancelled.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [first!, second!], targetTouches: [first!, second!], changedTouches: [second!] }));
        }
        // The system took every touch: a notification, an app switch.
        touch(cancelled, "touchcancel", 7, farDrop);
      });
      act(() => {
        touch(source, "touchstart", 8, { x: 622, y: 322 });
        touch(document, "touchmove", 8, { x: 500, y: 200 });
        touch(document, "touchmove", 8, { x: 302, y: 22 });
        touch(document, "touchend", 8, { x: 302, y: 22 });
      });
      const wires = (onChange.mock.calls.at(-1)?.[0] as GraphDocument | undefined)?.edges.map((edge) => [edge.source, edge.target]);
      expect(wires).toEqual([["log-c", "log-b"]]);
    } finally {
      restoreLayout();
    }
  });

  it("spawns a picked node at the drag point and auto-connects the dragged pin", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop);
      });
      fireEvent.click(getByTestId("node-palette-item-debug.log"));
      expect(onChange).toHaveBeenCalled();
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      const added = lastGraph.nodes.find((node) => node.id !== "log-a" && node.id !== "log-b");
      expect(added).toBeDefined();
      const expected = flowPositionFromScreen(container, farDrop);
      expect(added?.position.x).toBeCloseTo(expected.x);
      expect(added?.position.y).toBeCloseTo(expected.y);
      expect(added?.position).not.toEqual(farDrop);
      expect(added?.position).not.toEqual({ x: 0, y: 0 });
      expect(
        lastGraph.edges.some(
          (edge) =>
            edge.source === "log-a" &&
            edge.sourceHandle === "execOut" &&
            edge.target === added?.id &&
            edge.targetHandle === "execIn",
        ),
      ).toBe(true);
    } finally {
      restoreLayout();
    }
  });

  it("moves a single-link output's wire to the node picked after a far pin drag", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const graph = graphWithPins();
      const singleLinkPins = debugLogPins.map((pin) =>
        pin.id === "execOut" ? { ...pin, singleLink: true } : pin,
      );
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={{
            nodes: graph.nodes.map((node) =>
              node.id === "log-a"
                ? { ...node, data: { ...node.data, __pins: singleLinkPins } }
                : node,
            ),
            edges: [
              {
                id: "e:log-a:execOut:log-b:execIn",
                source: "log-a",
                target: "log-b",
                sourceHandle: "execOut",
                targetHandle: "execIn",
              },
            ],
          }}
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop);
      });
      fireEvent.click(getByTestId("node-palette-item-debug.log"));
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      const added = lastGraph.nodes.find(
        (node) => node.id !== "log-a" && node.id !== "log-b",
      );
      expect(added).toBeDefined();
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({
          source: "log-a",
          sourceHandle: "execOut",
          target: added!.id,
          targetHandle: "execIn",
        }),
      ]);
    } finally {
      restoreLayout();
    }
  });

  it("opens Add Node when a far pin drag is released in zone-add-node mode", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          connectEndMode="zone-add-node"
          paletteNodes={pinDragPalette}
        />,
      );
      const source = mockPinDragLayout(container);
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, farDrop);
      });
      expect(getByTestId("node-palette-body")).toBeTruthy();
    } finally {
      restoreLayout();
    }
  });

  it("snap-connects in zone-add-node mode on a release beyond the cancel zone but within reach of a state pin", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithPins()}
          connectEndMode="zone-add-node"
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      onChange.mockClear();
      // log-b's exec input is centred at (302, 22); release 60px to its right.
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, { x: 362, y: 22 });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({ source: "log-a", sourceHandle: "execOut", target: "log-b", targetHandle: "execIn" }),
      ]);
    } finally {
      restoreLayout();
    }
  });

  it("snap-connects onto an occupied pin in zone-add-node mode without queuing a second wire", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "log-a",
                type: "debug.log",
                position: { x: 0, y: 0 },
                data: { message: "A", __pins: debugLogPins },
              },
              {
                id: "log-b",
                type: "debug.log",
                position: { x: 280, y: 0 },
                data: { message: "B", __pins: debugLogPins },
              },
              {
                id: "log-c",
                type: "debug.log",
                position: { x: 0, y: 160 },
                data: { message: "C", __pins: debugLogPins },
              },
            ],
            edges: [
              {
                id: "occupied-ab",
                source: "log-a",
                target: "log-b",
                sourceHandle: "execOut",
                targetHandle: "execIn",
              },
            ],
          }}
          connectEndMode="zone-add-node"
          onChange={onChange}
        />,
      );
      const flow = container.querySelector(".react-flow");
      expect(flow).not.toBeNull();
      mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
      const source = container.querySelector(
        '[data-id="log-c"] [data-handleid="execOut"][data-handlepos="right"]',
      );
      const occupied = container.querySelector(
        '[data-id="log-b"] [data-handleid="execIn"][data-handlepos="left"]',
      );
      const open = container.querySelector(
        '[data-id="log-a"] [data-handleid="execIn"][data-handlepos="left"]',
      );
      expect(source).not.toBeNull();
      expect(occupied).not.toBeNull();
      expect(open).not.toBeNull();
      mockHandleRect(source!, { left: 0, top: 160, width: 44, height: 44 });
      mockHandleRect(occupied!, { left: 280, top: 0, width: 44, height: 44 });
      mockHandleRect(open!, { left: 0, top: 0, width: 44, height: 44 });
      onChange.mockClear();
      act(() => {
        dragHandle(source!, { x: 22, y: 182 }, { x: 302, y: 22 });
      });
      expect(onChange).toHaveBeenCalled();
      let lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toHaveLength(2);
      expect(lastGraph.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: "log-a", target: "log-b" }),
          expect.objectContaining({ source: "log-c", target: "log-b" }),
        ]),
      );
      onChange.mockClear();
      act(() => {
        dragHandle(source!, { x: 22, y: 182 }, { x: 22, y: 22 });
      });
      lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(
        lastGraph.edges.filter(
          (edge) => edge.source === "log-c" && edge.target === "log-b",
        ),
      ).toHaveLength(1);
      expect(
        lastGraph.edges.some(
          (edge) => edge.source === "log-c" && edge.target === "log-a",
        ),
      ).toBe(true);
    } finally {
      restoreLayout();
    }
  });

  it("lets the host build a wire dragged from an input onto another node's body, from the dragged node", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const connectDraggedToNode = vi.fn((drag: GraphNodeDrag) => ({
        source: drag.fromNodeId,
        target: drag.toNodeId,
        sourceHandle: "execOut",
        targetHandle: "execIn",
      }));
      const { container } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              { id: "log-a", type: "debug.log", position: { x: 0, y: 0 }, data: { message: "A", __pins: debugLogPins } },
              { id: "log-b", type: "debug.log", position: { x: 280, y: 0 }, data: { message: "B", __pins: debugLogPins } },
            ],
            edges: [],
          }}
          connectEndMode="zone-add-node"
          connectionMode="loose"
          connectDraggedToNode={connectDraggedToNode}
          onChange={onChange}
        />,
      );
      const flow = container.querySelector(".react-flow");
      mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
      const input = container.querySelector('[data-id="log-a"] [data-handleid="execIn"][data-handlepos="left"]');
      const body = container.querySelector('.react-flow__node[data-id="log-b"]');
      expect(input).not.toBeNull();
      expect(body).not.toBeNull();
      mockHandleRect(input!, { left: 0, top: 0, width: 44, height: 44 });
      mockHandleRect(body!, { left: 280, top: 0, width: 200, height: 120 });
      onChange.mockClear();
      act(() => {
        dragHandle(input!, { x: 22, y: 22 }, { x: 380, y: 100 });
      });
      expect(connectDraggedToNode).toHaveBeenCalledWith(
        expect.objectContaining({ fromNodeId: "log-a", fromHandleId: "execIn", toNodeId: "log-b", toHandleId: null }),
      );
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({ source: "log-a", sourceHandle: "execOut", target: "log-b", targetHandle: "execIn" }),
      ]);
    } finally {
      restoreLayout();
    }
  });

  it.each([["editable", false], ["read-only", true]])("selects a state tapped on one of its sides while Tap to Connect Pins is off (%s)", (_label, readOnly) => {
    const { container } = render(
      <GraphEditor
        initialGraph={{ nodes: [{ id: "run", type: "anim.state", position: { x: 0, y: 0 }, data: { title: "Run" } }], edges: [] }}
        nodeTypes={animGraphNodeTypes}
        edgeTypes={animGraphEdgeTypes}
        connectionMode="loose"
        readOnly={readOnly}
      />,
    );
    fireEvent.click(container.querySelector('[data-id="run"] [data-handleid="left-in"]')!);
    expect(container.querySelector('.react-flow__node[data-id="run"]')!.classList.contains("selected")).toBe(true);
  });

  it("builds a transition from the first state whose side is tapped to the second", () => {
    const onChange = vi.fn();
    const connectDraggedToNode = (drag: GraphNodeDrag) => drag.toNodeId === "any" ? null : {
      source: drag.fromNodeId, target: drag.toNodeId, sourceHandle: drag.fromHandleId, targetHandle: drag.toHandleId!.replace("-out", "-in"),
    };
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={{
          nodes: [
            { id: "idle", type: "anim.state", position: { x: 0, y: 0 }, data: { title: "Idle" } },
            { id: "run", type: "anim.state", position: { x: 300, y: 0 }, data: { title: "Run" } },
            { id: "any", type: "anim.alias", position: { x: 600, y: 0 }, data: { title: "Any" } },
          ],
          edges: [],
        }}
        nodeTypes={animGraphNodeTypes}
        edgeTypes={animGraphEdgeTypes}
        connectionMode="loose"
        connectDraggedToNode={connectDraggedToNode}
        onChange={onChange}
      />,
    );
    const side = (node: string, handle: string) => container.querySelector(`[data-id="${node}"] [data-handleid="${handle}"]`)!;
    const chosen = () => [...container.querySelectorAll("[data-chosen]")].map((handle) => handle.getAttribute("data-handleid"));

    // Another side of the same state replaces the chosen one, and the same side again drops it.
    fireEvent.click(side("run", "top-in"));
    expect(chosen()).toEqual(["top-out"]);
    fireEvent.click(side("run", "left-out"));
    expect(chosen()).toEqual(["left-out"]);
    fireEvent.click(side("run", "left-in"));
    expect(chosen()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();

    // Nothing enters the alias, so the side stays chosen for the next tap.
    fireEvent.click(side("run", "left-out"));
    fireEvent.click(side("any", "left-out"));
    expect(chosen()).toEqual(["left-out"]);
    fireEvent.click(side("idle", "right-in"));
    expect(chosen()).toEqual([]);
    expect((onChange.mock.lastCall![0] as GraphDocument).edges).toEqual([
      expect.objectContaining({ source: "run", sourceHandle: "left-out", target: "idle", targetHandle: "right-in" }),
    ]);
  });

  it("breaks the dragged pin's wires without opening Add Node on a near release in zone-add-node mode", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, queryByTestId } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          connectEndMode="zone-add-node"
          paletteNodes={pinDragPalette}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      onChange.mockClear();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, { x: 55, y: 22 });
      });
      expect(queryByTestId("node-palette-body")).toBeNull();
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([]);
    } finally {
      restoreLayout();
    }
  });

  it("lets the host choose which wires a pin break removes", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const edgeBreaksAtPin = vi.fn(
        (edge: { source: string; target: string }, nodeId: string) => edge.source === nodeId && edge.target === "log-b",
      );
      const { container } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          connectEndMode="zone-add-node"
          paletteNodes={pinDragPalette}
          edgeBreaksAtPin={edgeBreaksAtPin}
          onChange={onChange}
        />,
      );
      const source = mockPinDragLayout(container);
      onChange.mockClear();
      act(() => {
        dragHandle(source, { x: 22, y: 22 }, { x: 55, y: 22 });
      });
      expect(edgeBreaksAtPin).toHaveBeenCalledWith(expect.objectContaining({ target: "log-c" }), "log-a", "execOut");
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([expect.objectContaining({ source: "log-a", target: "log-c" })]);
    } finally {
      restoreLayout();
    }
  });

  it("does not open Add Node from a pin tap plus empty pane in zone-add-node mode", async () => {
    const { container, queryByTestId } = renderTapToConnect(
      <GraphEditor
        initialGraph={graphWithPins()}
        connectEndMode="zone-add-node"
        paletteNodes={pinDragPalette}
      />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-handleid="execOut"]'),
      ).not.toBeNull();
    });
    fireEvent.click(container.querySelector('[data-handleid="execOut"]')!);
    fireEvent.click(container.querySelector(".react-flow__pane")!);
    expect(queryByTestId("node-palette")).toBeNull();
  });

  it("shows an error badge on nodes referenced by diagnostics", () => {
    const graph = singleLogGraph();
    const nodeId = graph.nodes[0]?.id ?? "";
    const { getByLabelText } = render(
      <GraphEditor
        initialGraph={graph}
        diagnostics={[
          {
            nodeId,
            severity: "error",
            message: "Type mismatch",
          },
        ]}
      />,
    );

    expect(getByLabelText("1 Error")).toBeTruthy();
  });

  it("counts a node's errors on its badge and navigates to the node when the badge is pressed", () => {
    const graph = singleLogGraph();
    const nodeId = graph.nodes[0]?.id ?? "";
    const onNavigateRequest = vi.fn();
    const { getByLabelText } = render(
      <GraphEditor
        initialGraph={graph}
        onNavigateRequest={onNavigateRequest}
        diagnostics={[
          { nodeId, severity: "error", message: "Type mismatch" },
          { nodeId, severity: "error", message: "Missing target" },
        ]}
      />,
    );

    fireEvent.click(getByLabelText("2 Errors"));
    expect(onNavigateRequest).toHaveBeenCalledWith({ nodeId });
  });

  it("clips the title bar to the shell radius without clipping the error badge", () => {
    const graph = singleLogGraph();
    const nodeId = graph.nodes[0]?.id ?? "";
    const { getByText, getByLabelText, container } = render(
      <GraphEditor
        initialGraph={graph}
        diagnostics={[
          {
            nodeId,
            severity: "error",
            message: "Type mismatch",
          },
        ]}
      />,
    );

    const shell = container.querySelector("[data-node-role]");
    expect(shell?.className).toMatch(/\boverflow-hidden\b/);
    expect(shell?.className).toMatch(/\brounded-xl\b/);

    const title = getByText("Log");
    expect(title.className).toMatch(/\brounded-t-xl\b/);

    const badge = getByLabelText("1 Error");
    expect(shell?.contains(badge)).toBe(false);
  });

  it("opens the node palette and adds a node from paletteNodes", () => {
    const onChange = vi.fn();
    const { getByText, container } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[
          { id: "debug.log", title: "Log", category: "Debug" },
        ]}
        onChange={onChange}
      />,
    );

    openPalette(container);
    fireEvent.click(getByText("Log"));

    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.nodes).toHaveLength(1);
    expect(lastGraph.nodes[0]?.type).toBe("debug.log");
    expect(lastGraph.nodes[0]?.data.title).toBe("Log");
  });

  it.each([
    { pointer: "desktop", coarse: false },
    { pointer: "touch", coarse: true },
  ])("focuses the appropriate palette control for $pointer input", async ({ coarse }) => {
    const previousMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(pointer: coarse)" && coarse,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    }));
    // Search focus is skipped only on a touch screen in the touch layout (Compact Mode off).
    document.documentElement.classList.toggle("touch-ui", coarse);
    try {
      const { getByPlaceholderText, getByTestId, container } = render(
        <GraphEditor
          initialGraph={{ nodes: [], edges: [] }}
          paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        />,
      );

      openPalette(container);
      const search = getByPlaceholderText("Search nodes");
      const body = getByTestId("node-palette-body");
      await waitFor(() => expect(document.activeElement).toBe(coarse ? body : search));
    } finally {
      document.documentElement.classList.remove("touch-ui");
      window.matchMedia = previousMatchMedia;
    }
  });

  it("embeds palette pins into added nodes so handles appear", () => {
    const onChange = vi.fn();
    const { getByText, container } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[
          {
            id: "debug.log",
            title: "Log",
            category: "Debug",
            pins: debugLogPins,
            defaultData: { message: "", severity: "log", category: "Script" },
          },
        ]}
        onChange={onChange}
      />,
    );

    openPalette(container);
    fireEvent.click(getByText("Log"));

    expect(container.querySelectorAll(".react-flow__handle").length).toBeGreaterThan(
      0,
    );
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.nodes[0]?.data.__pins).toEqual(debugLogPins);
    expect(lastGraph.nodes[0]?.data.message).toBe("");
  });

  it("stamps __editorOnly when adding an editor-only palette node", () => {
    const onChange = vi.fn();
    const { getByText, container } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[
          {
            id: "flow.sequence",
            title: "Sequence",
            category: "Flow",
            editorOnly: true,
          },
        ]}
        onChange={onChange}
      />,
    );

    openPalette(container);
    fireEvent.click(getByText("Sequence"));

    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.nodes[0]?.data.__editorOnly).toBe(true);
  });

  it("renders Blueprint chrome with type-colored pins and wide exec wires", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {
            title: "Event Begin Play",
            __nodeType: "flow.event.beginPlay",
            __category: "flow",
            __pure: true,
            __pins: [
              {
                id: "execOut",
                name: "then",
                kind: "exec",
                direction: "out",
                type: { kind: "exec" },
              },
            ],
          },
        },
        {
          id: "log",
          type: "debug.log",
          position: { x: 280, y: 0 },
          data: {
            title: "Log",
            __nodeType: "debug.log",
            __category: "debug",
            __pins: debugLogPins,
          },
        },
      ],
      edges: [
        {
          id: "e:begin:execOut:log:execIn",
          source: "begin",
          target: "log",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };

    const { container } = renderTapToConnect(<GraphEditor initialGraph={graph} />);
    const eventNode = container.querySelector('[data-node-role="event"]');
    expect(eventNode).not.toBeNull();
    expect(eventNode?.className).toMatch(/min-w-80/);
    expect(eventNode?.className).toMatch(/\bw-max\b/);
    expect(eventNode?.className).not.toMatch(/max-w-\[32rem\]/);
    const titleBar = eventNode?.querySelector(".rounded-t-xl");
    expect(titleBar?.className).toMatch(/text-base/);
    expect(titleBar?.className).toMatch(/whitespace-nowrap/);
    expect(titleBar?.className).not.toMatch(/break-words/);
    const pinRow = eventNode?.querySelector("[data-pin-row]");
    expect(pinRow?.className).toMatch(/\bw-full\b/);
    expect(pinRow?.className).toMatch(/\bmin-w-max\b/);
    expect(pinRow?.className).toMatch(/gap-12/);
    expect(pinRow?.firstElementChild?.className).not.toMatch(/min-w-0/);
    expect(pinRow?.firstElementChild?.className).toMatch(/shrink-0/);

    const execHandle = container.querySelector(
      '[data-handleid="execOut"][data-pin-type="exec"]',
    );
    expect(execHandle).not.toBeNull();
    // The Large Pins hit area, never below a 44px touch target.
    expect(execHandle?.className).toMatch(/size-\[var\(--graph-pin-hit,44px\)\]/);

    const messageHandle = container.querySelector(
      '[data-handleid="message"][data-pin-type="string"]',
    );
    expect(messageHandle).not.toBeNull();
  });

  it("marks unwired pin visuals as disconnected", () => {
    const { container } = render(<GraphEditor initialGraph={graphWithPins()} />);
    const visuals = container.querySelectorAll("[data-pin-connected]");
    expect(visuals.length).toBeGreaterThan(0);
    for (const visual of visuals) {
      expect(visual.getAttribute("data-pin-connected")).toBe("false");
    }
  });

  it("marks wired exec pins connected, filled at the hollow pins' size, and leaves unused pins on the same node hollow", () => {
    const { container } = render(
      <GraphEditor initialGraph={graphWithWiredPins()} />,
    );

    const execOut = container.querySelector(
      '[data-id="log-a"] [data-handleid="execOut"] [data-pin-connected]',
    );
    const execInB = container.querySelector(
      '[data-id="log-b"] [data-handleid="execIn"] [data-pin-connected]',
    );
    const messageA = container.querySelector(
      '[data-id="log-a"] [data-handleid="message"] [data-pin-connected]',
    );
    const execOutB = container.querySelector(
      '[data-id="log-b"] [data-handleid="execOut"] [data-pin-connected]',
    );

    expect(execOut?.getAttribute("data-pin-connected")).toBe("true");
    expect(execInB?.getAttribute("data-pin-connected")).toBe("true");
    expect(messageA?.getAttribute("data-pin-connected")).toBe("false");
    expect(execOutB?.getAttribute("data-pin-connected")).toBe("false");
    // A filled pin keeps the hollow pin's outline in the same colour, so it does not shrink.
    const filled = execOut as HTMLElement;
    const hollow = execOutB as HTMLElement;
    expect(hollow.classList.contains("border-2")).toBe(true);
    expect(hollow.style.borderColor).toMatch(/^var\(--/);
    expect(filled.classList.contains("border-2")).toBe(true);
    expect(filled.classList.contains("border-card")).toBe(false);
    expect(filled.style.borderColor).toBe(hollow.style.borderColor);
    expect(filled.style.background).toBe(hollow.style.borderColor);
  });

  it("refreshes pin connections and defaults across edge replacement and restoration", async () => {
    const pin = (id: string, direction: "in" | "out") => ({
      id, name: id, direction, kind: "data" as const, type: { kind: "float" },
    });
    const graph: GraphDocument = {
      nodes: [
        { id: "source", type: "test.source", position: { x: 0, y: 0 }, data: { __pins: [pin("value", "out")] } },
        { id: "get", type: "variables.get", position: { x: 300, y: 0 }, data: { __pins: [pin("target", "in"), pin("value", "out")] } },
        { id: "sink", type: "test.sink", position: { x: 600, y: 0 }, data: { __pins: [pin("value", "in"), pin("other", "in")], "default:value": 10 } },
      ],
      edges: [],
    };
    const connected = [
      { id: "input", source: "source", sourceHandle: "value", target: "get", targetHandle: "target" },
      { id: "output", source: "get", sourceHandle: "value", target: "sink", targetHandle: "value" },
    ];
    const { container, rerender } = render(<GraphEditor initialGraph={graph} />);
    const wired = (node: string, handle: string) => container.querySelector(
      `[data-id="${node}"] [data-handleid="${handle}"] [data-pin-connected]`,
    )?.getAttribute("data-pin-connected");
    const defaultValue = () => container.querySelector('[data-id="sink"] [data-handleid="value"]')
      ?.parentElement?.querySelector("[data-pin-default]") ?? null;
    expect(wired("get", "target")).toBe("false");
    expect(wired("get", "value")).toBe("false");
    expect(defaultValue()).not.toBeNull();

    rerender(<GraphEditor initialGraph={{ ...graph, edges: connected }} />);
    await waitFor(() => {
      expect(wired("source", "value")).toBe("true");
      expect(wired("get", "target")).toBe("true");
      expect(wired("get", "value")).toBe("true");
      expect(wired("sink", "value")).toBe("true");
      expect(defaultValue()).toBeNull();
    });

    rerender(<GraphEditor initialGraph={{ ...graph, edges: [connected[0]!, { ...connected[1]!, targetHandle: "other" }] }} />);
    await waitFor(() => {
      expect(wired("sink", "value")).toBe("false");
      expect(wired("sink", "other")).toBe("true");
      expect(defaultValue()).not.toBeNull();
    });

    rerender(<GraphEditor initialGraph={graph} />);
    await waitFor(() => {
      expect(wired("source", "value")).toBe("false");
      expect(wired("get", "target")).toBe("false");
      expect(wired("get", "value")).toBe("false");
      expect(wired("sink", "other")).toBe("false");
    });
    rerender(<GraphEditor initialGraph={{ ...graph, edges: connected }} />);
    await waitFor(() => {
      expect(wired("get", "target")).toBe("true");
      expect(wired("get", "value")).toBe("true");
      expect(wired("sink", "value")).toBe("true");
      expect(defaultValue()).toBeNull();
    });
  });

  it("shows a disabled bool control between an empty pin and its name when defaults are read-only", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "branch",
          type: "flow.branch",
          position: { x: 0, y: 0 },
          data: {
            title: "Branch",
            __nodeType: "flow.branch",
            "default:condition": true,
            __pins: [
              {
                id: "execIn",
                name: "exec",
                kind: "exec",
                direction: "in",
                type: { kind: "exec" },
              },
              {
                id: "condition",
                name: "condition",
                kind: "data",
                direction: "in",
                type: { kind: "bool" },
              },
              {
                id: "true",
                name: "true",
                kind: "exec",
                direction: "out",
                type: { kind: "exec" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<PinDefaultsPreference><GraphEditor initialGraph={graph} /></PinDefaultsPreference>);
    const handle = container.querySelector(
      '[data-id="branch"] [data-handleid="condition"]',
    );
    const preview = container.querySelector(
      '[data-id="branch"] [data-pin-default="bool"]',
    );
    const label = container.querySelector(
      '[data-id="branch"] [data-pin-label="condition"]',
    );
    expect(preview).not.toBeNull();
    // React Flow nodes have no measured size in jsdom, so their DOM remains
    // visibility-hidden even though the authored controls are mounted.
    const checkbox = screen.getByTestId("pin-default-branch-condition");
    expect(checkbox.getAttribute("aria-label")).toBe("Condition");
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(checkbox.getAttribute("aria-disabled")).toBe("true");
    expect(preview?.textContent).toBe("On");
    expect(handle?.compareDocumentPosition(preview!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(preview?.compareDocumentPosition(label!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows the selected class and constraint names on other reference inputs", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "spawn",
          type: "actor.spawn",
          position: { x: 0, y: 0 },
          data: {
            title: "Spawn Actor",
            "default:classId": "Mannequin",
            __pins: [
              {
                id: "classId",
                name: "class",
                kind: "data",
                direction: "in",
                type: { kind: "classRef", classId: "Actor" },
              },
              {
                id: "target",
                name: "target",
                kind: "data",
                direction: "in",
                type: { kind: "objectRef", classId: "CameraComponent" },
              },
              {
                id: "clip",
                name: "clip",
                kind: "data",
                direction: "in",
                type: { kind: "assetRef", assetType: "Audio" },
              },
              {
                id: "stats",
                name: "stats",
                kind: "data",
                direction: "in",
                type: { kind: "structRef", guid: "struct-stats" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(
      <GraphEditor
        initialGraph={graph}
        pinTypeNames={{ "struct-stats": "Stats" }}
      />,
    );
    expect(
      container.querySelector('[data-pin-default="classRef"]')?.textContent,
    ).toBe("Mannequin");
    expect(
      container.querySelector('[data-pin-default="objectRef"]')?.textContent,
    ).toBe("CameraComponent");
    expect(
      container.querySelector('[data-pin-default="assetRef"]')?.textContent,
    ).toBe("Audio");
    expect(
      container.querySelector('[data-pin-default="structRef"]')?.textContent,
    ).toBe("Stats");
  });

  it("refreshes the read-only enum preview when Inspector changes its default", async () => {
    const graph: GraphDocument = {
      nodes: [{
        id: "enum",
        type: "enum.equals",
        position: { x: 0, y: 0 },
        data: {
          "default:a": "Walk",
          __pins: [{ id: "a", name: "A", kind: "data", direction: "in", type: { kind: "enumRef", guid: "mode" } }],
        },
      }],
      edges: [],
    };
    const onChange = vi.fn();
    const { container, rerender } = render(
      <PinDefaultsPreference>
        <GraphEditor initialGraph={graph} pinTypeNames={{ mode: "Movement Mode" }} onChange={onChange} />
      </PinDefaultsPreference>,
    );
    const preview = () => container.querySelector('[data-pin-default="enumRef"]');
    expect(preview()?.textContent).toBe("Walk");
    rerender(
      <PinDefaultsPreference>
        <GraphEditor
          initialGraph={{ ...graph, nodes: [{ ...graph.nodes[0]!, data: { ...graph.nodes[0]!.data, "default:a": "runFast" } }] }}
          pinTypeNames={{ mode: "Movement Mode" }}
          onChange={onChange}
        />
      </PinDefaultsPreference>,
    );
    // A project Enum's member reads as typed.
    await waitFor(() => expect(preview()?.textContent).toBe("runFast"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("hides the bool default when that pin is wired", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "src",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            __pins: [
              {
                id: "value",
                name: "value",
                kind: "data",
                direction: "out",
                type: { kind: "bool" },
              },
            ],
          },
        },
        {
          id: "branch",
          type: "flow.branch",
          position: { x: 280, y: 0 },
          data: {
            "default:condition": true,
            __pins: [
              {
                id: "condition",
                name: "condition",
                kind: "data",
                direction: "in",
                type: { kind: "bool" },
              },
            ],
          },
        },
      ],
      edges: [
        {
          id: "e:src:value:branch:condition",
          source: "src",
          target: "branch",
          sourceHandle: "value",
          targetHandle: "condition",
        },
      ],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    expect(
      container.querySelector('[data-id="branch"] [data-pin-default="bool"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-id="branch"] [data-pin-label="condition"]'),
    ).not.toBeNull();
  });

  it("keeps a read-only string default readable without adding controls to exec pins", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "log",
          type: "debug.log",
          position: { x: 0, y: 0 },
          data: {
            "default:message":
              "This print message is long enough that it must truncate at twelve rem",
            __pins: debugLogPins,
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<PinDefaultsPreference><GraphEditor initialGraph={graph} /></PinDefaultsPreference>);
    const preview = container.querySelector(
      '[data-id="log"] [data-pin-default="string"]',
    );
    expect(preview).not.toBeNull();
    const input = screen.getByTestId("pin-default-log-message");
    expect(input).toHaveProperty("value",
      "This print message is long enough that it must truncate at twelve rem",
    );
    expect(input).toHaveProperty("disabled", true);
    expect(
      container.querySelector('[data-id="log"] [data-pin-default]'),
    ).not.toBe(
      container.querySelector('[data-id="log"] [data-handleid="execIn"]'),
    );
    expect(
      container.querySelector('[data-id="log"] [data-handleid="execIn"]')
        ?.parentElement?.querySelector("[data-pin-default]"),
    ).toBeNull();
  });

  it("sizes outgoing pin names at text-base too", () => {
    const { container } = render(<GraphEditor initialGraph={graphWithPins()} />);
    const thenLabel = container.querySelector(
      '[data-id="log-a"] [data-pin-label="then"]',
    );
    expect(thenLabel?.className).toMatch(/text-base/);
    expect(thenLabel?.className).toMatch(/whitespace-nowrap/);
    expect(thenLabel?.className).toMatch(/shrink-0/);
    expect(thenLabel?.className).not.toMatch(/max-w-\[18rem\]/);
    expect(thenLabel?.className).not.toMatch(/break-words/);
  });

  describe("pins that read Self while unwired", () => {
    const actor = { kind: "objectRef", classId: "Actor" };
    const destroy = {
      id: "destroy",
      type: "actor.destroy",
      position: { x: 280, y: 0 },
      data: {
        title: "Destroy Actor",
        __nodeType: "actor.destroy",
        __pins: [
          { id: "execIn", name: "exec", kind: "exec", direction: "in", type: { kind: "exec" } },
          { id: "target", name: "target", kind: "data", direction: "in", optional: true, selfWhenUnwired: true, type: actor },
        ],
      },
    };
    const getSelf = {
      id: "self",
      type: "actor.getSelf",
      position: { x: 0, y: 0 },
      data: {
        title: "Get Self",
        __nodeType: "actor.getSelf",
        __pure: true,
        __pins: [{ id: "out", name: "out", kind: "data", direction: "out", type: actor }],
      },
    };

    it("shows a read-only Self field before the 'Target' label of an unwired pin", () => {
      const { container } = render(<GraphEditor initialGraph={{ nodes: [destroy], edges: [] }} />);
      const label = container.querySelector('[data-id="destroy"] [data-pin-label="target"]');
      expect(label?.textContent).toBe("Target");
      const field = container.querySelector('[data-id="destroy"] [data-pin-id="target"] [data-pin-default="objectRef"]');
      expect(field?.textContent).toBe("Self");
      expect(field?.getAttribute("data-pin-placeholder")).toBe("true");
      expect(field?.closest("input, button")).toBeNull();
      expect(container.querySelector('[data-id="destroy"] [data-handleid="target"]')?.getAttribute("aria-label")).toBe("Target (Self)");
    });

    it("drops the Self field once a wire is plugged in", () => {
      const graph: GraphDocument = {
        nodes: [getSelf, destroy],
        edges: [{ id: "e", source: "self", target: "destroy", sourceHandle: "out", targetHandle: "target" }],
      };
      const { container } = render(<GraphEditor initialGraph={graph} />);
      expect(container.querySelector('[data-id="destroy"] [data-pin-label="target"]')?.textContent).toBe("Target");
      expect(container.querySelector('[data-id="destroy"] [data-pin-default]')).toBeNull();
      expect(container.querySelector('[data-id="destroy"] [data-handleid="target"]')?.getAttribute("aria-label")).toBe("Target");
    });
  });

  it("shows a literalLabel pin's name as written, and Title Cases the others", () => {
    const exec = { kind: "exec" } as const;
    const choice = {
      id: "choice",
      type: "extension.choice",
      position: { x: 0, y: 0 },
      data: {
        title: "Choice",
        __nodeType: "extension.choice",
        __pins: [
          { id: "execIn", name: "exec", kind: "exec", direction: "in", type: exec },
          { id: "timeout", name: "timed out", kind: "exec", direction: "out", type: exec },
          { id: "choices.a", name: "Of course, show me where it is", kind: "exec", direction: "out", type: exec, literalLabel: true },
        ],
      },
    };
    const { container } = render(<GraphEditor initialGraph={{ nodes: [choice], edges: [] }} />);
    const label = (name: string) => container.querySelector(`[data-id="choice"] [data-pin-label="${name}"]`)?.textContent;
    expect(label("Of course, show me where it is")).toBe("Of course, show me where it is");
    expect(container.querySelector('[data-id="choice"] [data-handleid="choices.a"]')?.getAttribute("aria-label")).toBe("Of course, show me where it is");
    expect(label("timed out")).toBe("Timed Out");
  });

  it("renders Get Variable as a type-colored pill without a title bar", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "get-health",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            title: "Get Health",
            __nodeType: "variables.get",
            __category: "variables",
            __pure: true,
            __pins: [
              {
                id: "value",
                name: "Health",
                kind: "data",
                direction: "out",
                type: { kind: "float" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    const pill = container.querySelector(
      '[data-id="get-health"] [data-node-kind="variable-get"]',
    );
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute("data-node-role")).toBe("variable");
    expect(pill?.className).toMatch(/rounded-full/);
    expect(pill?.className).toMatch(/\bw-max\b/);
    expect(pill?.className).toMatch(/\bpx-4\b/);
    expect(pill?.className).not.toMatch(/\bpx-8\b/);
    expect(pill?.className).toMatch(/\bgap-4\b/);
    expect(pill?.className).toMatch(/min-h-14/);
    expect(pill?.className).not.toMatch(/min-w-80/);
    expect(pill?.querySelector(".rounded-t-xl")).toBeNull();
    expect(pill?.querySelector("[data-pin-default]")).toBeNull();
    expect(
      pill?.querySelector('[data-pin-label="Health"]')?.textContent,
    ).toBe("Health");
    expect(pill?.querySelector('[data-handleid="value"]')).not.toBeNull();
    expect(pill?.querySelector('[data-handleid="target"]')).toBeNull();
    expect(pill?.getAttribute("style") ?? "").toMatch(/--pin-float/);
  });

  it("keeps a Target handle on a Get Variable pill when implicitSelf is off", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "get-other",
          type: "variables.get:Hero:Health",
          position: { x: 0, y: 0 },
          data: {
            title: "Get Health",
            __nodeType: "variables.get",
            implicitSelf: false,
            __pins: [
              {
                id: "target",
                name: "target",
                kind: "data",
                direction: "in",
                type: { kind: "objectRef", classId: "Hero" },
              },
              {
                id: "value",
                name: "Health",
                kind: "data",
                direction: "out",
                type: { kind: "objectRef", classId: "Actor" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    const pill = container.querySelector(
      '[data-id="get-other"] [data-node-kind="variable-get"]',
    );
    expect(pill).not.toBeNull();
    expect(pill?.querySelector(".rounded-t-xl")).toBeNull();
    expect(pill?.querySelector("[data-pin-default]")).toBeNull();
    expect(pill?.querySelector('[data-handleid="target"]')).not.toBeNull();
    expect(pill?.querySelector('[data-handleid="value"]')).not.toBeNull();
    expect(pill?.getAttribute("style") ?? "").toMatch(/--pin-object/);
  });

  it("keeps Validated Get on Blueprint chrome", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "validated",
          type: "variables.getValidated",
          position: { x: 0, y: 0 },
          data: {
            title: "Validated Get Health",
            __nodeType: "variables.getValidated",
            __category: "variables",
            __pins: [
              {
                id: "execIn",
                name: "exec",
                kind: "exec",
                direction: "in",
                type: { kind: "exec" },
              },
              {
                id: "value",
                name: "Health",
                kind: "data",
                direction: "out",
                type: { kind: "objectRef" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    const shell = container.querySelector(
      '[data-id="validated"] [data-node-role="variable"]',
    );
    expect(shell).not.toBeNull();
    expect(shell?.getAttribute("data-node-kind")).not.toBe("variable-get");
    expect(shell?.querySelector(".rounded-t-xl")?.textContent).toMatch(
      /Validated Get/,
    );
    expect(shell?.className).toMatch(/min-w-80/);
  });

  it("shows a Development Only tape on Print by default", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "print",
          type: "debug.print",
          position: { x: 0, y: 0 },
          data: {
            title: "Print",
            __category: "debug",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { getByTestId } = render(<GraphEditor initialGraph={graph} />);
    const banner = getByTestId("development-only-banner");
    expect(banner.getAttribute("aria-label")).toBe("Development Only");
    expect(banner.textContent?.trim()).toBe("");
  });

  it("hides the Development Only tape when Print opts out", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "print",
          type: "debug.print",
          position: { x: 0, y: 0 },
          data: {
            title: "Print",
            enabledState: "enabled",
            __category: "debug",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { queryByTestId } = render(<GraphEditor initialGraph={graph} />);
    expect(queryByTestId("development-only-banner")).toBeNull();
  });

  it("does not show a Development Only tape on Log unless flagged", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "log",
          type: "debug.log",
          position: { x: 0, y: 0 },
          data: {
            title: "Log",
            __category: "debug",
            __pins: debugLogPins,
          },
        },
      ],
      edges: [],
    };

    const { queryByTestId } = render(<GraphEditor initialGraph={graph} />);
    expect(queryByTestId("development-only-banner")).toBeNull();
  });

  it("shows a Development Only tape on a flagged non-Print node", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "branch",
          type: "flow.branch",
          position: { x: 0, y: 0 },
          data: {
            title: "Branch",
            enabledState: "developmentOnly",
            __category: "flow",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { getByTestId } = render(<GraphEditor initialGraph={graph} />);
    expect(getByTestId("development-only-banner")).toBeTruthy();
  });

  it("dims a disabled node under a grey Disabled band, in place of its Development Only band, and keeps its pins connectable", () => {
    const pins = debugLogPins.slice(0, 2);
    const graph: GraphDocument = {
      nodes: [
        { id: "print", type: "debug.print", position: { x: 0, y: 0 }, data: { title: "Print", enabledState: "disabled", __category: "debug", __pins: pins } },
        { id: "locked", type: "flow.sequence", position: { x: 0, y: 200 }, data: { title: "Rule", __disabled: true, __category: "flow", __pins: pins } },
      ],
      edges: [],
    };

    const { getByTestId, queryByTestId, container } = render(<GraphEditor initialGraph={graph} />);
    const banner = getByTestId("disabled-banner");
    expect(banner.getAttribute("aria-label")).toBe("Disabled");
    expect(banner.className).toMatch(/graph-node-disabled-tape/);
    expect(queryByTestId("development-only-banner")).toBeNull();
    const shell = (id: string) => container.querySelector(`.react-flow__node[data-id="${id}"] [data-node-role]`)!;
    expect(shell("print").getAttribute("data-node-state")).toBe("disabled");
    expect(shell("print").className).toMatch(/\bopacity-50\b/);
    // Only the canvas lock (`__disabled`) takes the pins away; a disabled node stays editable.
    expect(shell("print").hasAttribute("data-disabled")).toBe(false);
    const handles = (id: string) => [...container.querySelectorAll(`.react-flow__node[data-id="${id}"] .react-flow__handle`)];
    expect(handles("print").length).toBe(2);
    for (const handle of handles("print")) expect(handle.classList.contains("connectable")).toBe(true);
    for (const handle of handles("locked")) expect(handle.classList.contains("connectable")).toBe(false);
  });

  it("dims an auto-disabled default event without a band", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "tick",
          type: "flow.event.tick",
          position: { x: 0, y: 0 },
          data: { title: "Event Tick", autoDisabled: true, __category: "events", __pins: [] },
        },
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 200 },
          data: { title: "Event Begin Play", __category: "events", __pins: [] },
        },
      ],
      edges: [],
    };

    const { queryByTestId, container } = render(<GraphEditor initialGraph={graph} />);
    const shell = (id: string) => container.querySelector(`.react-flow__node[data-id="${id}"] [data-node-role]`)!;
    expect(shell("tick").getAttribute("data-node-state")).toBe("auto-disabled");
    expect(shell("tick").className).toMatch(/\bopacity-50\b/);
    expect(shell("begin").hasAttribute("data-node-state")).toBe(false);
    expect(shell("begin").className).not.toMatch(/\bopacity-50\b/);
    expect(queryByTestId("disabled-banner")).toBeNull();
    expect(queryByTestId("development-only-banner")).toBeNull();
  });

  it("clips the Development Only tape to the shell without clipping the error badge", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "print",
          type: "debug.print",
          position: { x: 0, y: 0 },
          data: {
            title: "Print",
            __category: "debug",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { getByTestId, getByLabelText, container } = render(
      <GraphEditor
        initialGraph={graph}
        diagnostics={[
          {
            nodeId: "print",
            severity: "error",
            message: "Type mismatch",
          },
        ]}
      />,
    );

    const shell = container.querySelector("[data-node-role]");
    const banner = getByTestId("development-only-banner");
    const badge = getByLabelText("1 Error");
    expect(shell?.contains(banner)).toBe(true);
    expect(shell?.contains(badge)).toBe(false);
    expect(shell?.className).toMatch(/\boverflow-hidden\b/);
    expect(shell?.className).toMatch(/\brounded-xl\b/);
  });

  it("shows an Editor Only tape when __editorOnly is set", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "sequence",
          type: "flow.sequence",
          position: { x: 0, y: 0 },
          data: {
            title: "Sequence",
            __editorOnly: true,
            __category: "flow",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { getByTestId, queryByTestId } = render(
      <GraphEditor initialGraph={graph} />,
    );
    const banner = getByTestId("editor-only-banner");
    expect(banner.getAttribute("aria-label")).toBe("Editor Only");
    expect(banner.className).toMatch(/graph-node-editor-only-tape/);
    expect(queryByTestId("development-only-banner")).toBeNull();
  });

  it("does not show an Editor Only tape without __editorOnly", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "log",
          type: "debug.log",
          position: { x: 0, y: 0 },
          data: {
            title: "Log",
            __category: "debug",
            __pins: debugLogPins,
          },
        },
      ],
      edges: [],
    };

    const { queryByTestId } = render(<GraphEditor initialGraph={graph} />);
    expect(queryByTestId("editor-only-banner")).toBeNull();
  });

  it("does not treat Development Only as Editor Only", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "print",
          type: "debug.print",
          position: { x: 0, y: 0 },
          data: {
            title: "Print",
            __category: "debug",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { getByTestId, queryByTestId } = render(
      <GraphEditor initialGraph={graph} />,
    );
    expect(getByTestId("development-only-banner")).toBeTruthy();
    expect(queryByTestId("editor-only-banner")).toBeNull();
  });

  it("shows both tapes when a node is development-only and editor-only", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "print",
          type: "debug.print",
          position: { x: 0, y: 0 },
          data: {
            title: "Print",
            __editorOnly: true,
            __category: "debug",
            __pins: [],
          },
        },
      ],
      edges: [],
    };

    const { getByTestId } = render(<GraphEditor initialGraph={graph} />);
    const development = getByTestId("development-only-banner");
    const editor = getByTestId("editor-only-banner");
    expect(development.nextElementSibling).toBe(editor);
  });

  it("renders array pins with a list icon and scalar pins as circles", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "length",
          type: "array.length",
          position: { x: 0, y: 0 },
          data: {
            title: "Get Array Length",
            __nodeType: "array.length",
            __category: "array",
            __pure: true,
            __pins: [
              {
                id: "array",
                name: "array",
                kind: "data",
                direction: "in",
                type: { kind: "array", element: { kind: "float" } },
              },
              {
                id: "out",
                name: "out",
                kind: "data",
                direction: "out",
                type: { kind: "int" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);

    const arrayHandle = container.querySelector('[data-pin-type="array"]');
    expect(arrayHandle).not.toBeNull();
    expect(arrayHandle?.querySelector('[data-pin-shape="list"]')).not.toBeNull();

    const intHandle = container.querySelector('[data-pin-type="int"]');
    expect(intHandle).not.toBeNull();
    expect(intHandle?.querySelector('[data-pin-shape="circle"]')).not.toBeNull();
  });

  it("draws by-reference pins as small diamonds, smaller than an exec pin's", () => {
    const seed = { kind: "structRef", guid: "engine:Seed" };
    const graph: GraphDocument = {
      nodes: [
        {
          id: "input",
          type: "flow.function.input",
          position: { x: 0, y: 0 },
          data: {
            title: "Input",
            __nodeType: "flow.function.input",
            __category: "flow",
            __pins: [
              { id: "exec", name: "exec", kind: "exec", direction: "out", type: { kind: "exec" } },
              { id: "Seed", name: "Seed", kind: "data", direction: "out", type: seed, reference: "writable", byReference: true },
              { id: "Count", name: "Count", kind: "data", direction: "out", type: { kind: "int" } },
            ],
          },
        },
        {
          id: "roll",
          type: "random.seededFloat",
          position: { x: 300, y: 0 },
          data: {
            title: "Seeded Random Float",
            __nodeType: "random.seededFloat",
            __category: "random",
            __pure: true,
            __pins: [
              { id: "seed", name: "Seed", kind: "data", direction: "in", type: seed, reference: "required" },
              { id: "out", name: "Out", kind: "data", direction: "out", type: { kind: "float" } },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    const shape = (node: string, pin: string) =>
      container.querySelector(`[data-id="${node}"] [data-pin-id="${pin}"] [data-pin-shape]`);
    expect(shape("roll", "seed")?.getAttribute("data-pin-shape")).toBe("reference");
    expect(shape("input", "Seed")?.getAttribute("data-pin-shape")).toBe("reference");
    // A writable output that is not a Pass-By-Reference input stays a circle, as an unwired Get Variable's does.
    expect(shape("input", "Count")?.getAttribute("data-pin-shape")).toBe("circle");
    const exec = shape("input", "exec") as HTMLElement;
    expect(exec.getAttribute("data-pin-shape")).toBe("diamond");
    expect((shape("roll", "seed") as HTMLElement).style.width).toContain("0.6");
    expect(exec.style.width).not.toContain("0.6");
  });

  it("draws a variable output as a reference pin only while it is wired into a reference input", () => {
    const seed = { kind: "structRef", guid: "engine:Seed" };
    const getter = (id: string, y: number, type: { kind: string; guid?: string }) => ({
      id,
      type: "variables.get",
      position: { x: 0, y },
      data: {
        title: id,
        __nodeType: "variables.get",
        __category: "variables",
        __pure: true,
        __pins: [{ id: "value", name: id, kind: "data" as const, direction: "out" as const, type, reference: "writable" as const }],
      },
    });
    const graph: GraphDocument = {
      nodes: [
        getter("loot", 0, seed),
        getter("spare", 100, seed),
        getter("count", 200, { kind: "int" }),
        {
          id: "roll",
          type: "random.seededFloat",
          position: { x: 300, y: 0 },
          data: {
            title: "Seeded Random Float",
            __nodeType: "random.seededFloat",
            __category: "random",
            __pure: true,
            __pins: [
              { id: "seed", name: "Seed", kind: "data", direction: "in", type: seed, reference: "required" },
              { id: "out", name: "Out", kind: "data", direction: "out", type: { kind: "float" } },
            ],
          },
        },
        {
          id: "add",
          type: "math.addInt",
          position: { x: 300, y: 200 },
          data: {
            title: "Add",
            __nodeType: "math.addInt",
            __category: "math",
            __pure: true,
            __pins: [{ id: "a", name: "A", kind: "data", direction: "in", type: { kind: "int" } }],
          },
        },
      ],
      edges: [
        { id: "by-ref", source: "loot", sourceHandle: "value", target: "roll", targetHandle: "seed" },
        { id: "by-value", source: "count", sourceHandle: "value", target: "add", targetHandle: "a" },
      ],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    const shape = (node: string) =>
      container.querySelector(`[data-id="${node}"] [data-handleid="value"] [data-pin-shape]`)?.getAttribute("data-pin-shape");
    expect(shape("loot")).toBe("reference");
    expect(shape("count")).toBe("circle");
    expect(shape("spare")).toBe("circle");
  });

  it("draws a custom event's delegate as a square in its title bar, dark-filled until wired", () => {
    const delegate = { kind: "delegate", inputs: [{ kind: "float" }], outputs: [] };
    const customEvent = (id: string, y: number) => ({
      id,
      type: "flow.event.custom",
      position: { x: 0, y },
      data: {
        title: "Took Hit",
        name: "Took Hit",
        eventQualifier: "Inherited",
        __nodeType: "flow.event.custom",
        __category: "flow",
        __pure: true,
        __pins: [
          { id: "execOut", name: "then", kind: "exec" as const, direction: "out" as const, type: { kind: "exec" } },
          { id: "OutputDelegate", name: "Output Delegate", kind: "data" as const, direction: "out" as const, type: delegate, placement: "header" as const },
          { id: "Amount", name: "Amount", kind: "data" as const, direction: "out" as const, type: { kind: "float" } },
        ],
      },
    });
    const graph: GraphDocument = {
      nodes: [
        customEvent("wired", 0),
        customEvent("loose", 300),
        {
          id: "bind",
          type: "flow.dispatcher.bind",
          position: { x: 400, y: 0 },
          data: {
            title: "Bind Event to On Hit",
            __nodeType: "flow.dispatcher.bind",
            __category: "eventDispatchers",
            __pins: [
              { id: "execIn", name: "exec", kind: "exec", direction: "in", type: { kind: "exec" } },
              { id: "event", name: "Event", kind: "data", direction: "in", type: delegate },
            ],
          },
        },
      ],
      edges: [{ id: "e", source: "wired", sourceHandle: "OutputDelegate", target: "bind", targetHandle: "event" }],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);
    const header = (id: string) => container.querySelector(`[data-id="${id}"] [data-header-pin]`);

    // In the title bar, not a pin row.
    expect(header("loose")?.closest("[data-pin-row]")).toBeNull();
    expect(container.querySelector('[data-id="loose"] [data-pin-row] [data-pin-id="OutputDelegate"]')).toBeNull();
    const loose = header("loose")?.querySelector('[data-pin-shape="square"]') as HTMLElement;
    // Unconnected: dark red inside the light-red pin colour; connected swaps them.
    expect(loose.getAttribute("data-pin-connected")).toBe("false");
    expect(loose.style.background).toContain("color-mix");
    expect(loose.style.borderColor).toBe("var(--pin-delegate)");
    const wired = header("wired")?.querySelector('[data-pin-shape="square"]') as HTMLElement;
    expect(wired.getAttribute("data-pin-connected")).toBe("true");
    expect(wired.style.background).toBe("var(--pin-delegate)");
    expect(wired.style.borderColor).toContain("color-mix");
    expect(wired.classList.contains("border-card")).toBe(false);
    // Bind's Event input is the same square, and dispatcher nodes carry their kind icon.
    expect(container.querySelector('[data-id="bind"] [data-pin-type="delegate"] [data-pin-shape="square"]')).not.toBeNull();
    expect(container.querySelector('[data-id="bind"] [aria-label="Event Dispatcher"]')).not.toBeNull();
  });

  it("renders map pins with a map icon distinct from array list bars", () => {
    const graph: GraphDocument = {
      nodes: [
        {
          id: "find",
          type: "map.get",
          position: { x: 0, y: 0 },
          data: {
            title: "Get Map Value",
            __nodeType: "map.get",
            __category: "map",
            __pure: true,
            __pins: [
              {
                id: "map",
                name: "map",
                kind: "data",
                direction: "in",
                type: {
                  kind: "map",
                  key: { kind: "string" },
                  value: { kind: "float" },
                },
              },
              {
                id: "key",
                name: "key",
                kind: "data",
                direction: "in",
                type: { kind: "string" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = render(<GraphEditor initialGraph={graph} />);

    const mapHandle = container.querySelector('[data-pin-type="map"]');
    expect(mapHandle).not.toBeNull();
    expect(mapHandle?.querySelector('[data-pin-shape="map"]')).not.toBeNull();
    expect(mapHandle?.querySelector('[data-pin-shape="list"]')).toBeNull();
    expect(mapHandle?.querySelector('[data-pin-shape="circle"]')).toBeNull();
  });

  it("uses the host colorMode on the canvas", () => {
    const { container } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        colorMode="light"
      />,
    );
    const canvas = container.querySelector(".react-flow");
    expect(canvas?.className).toMatch(/\blight\b/);
  });

  it("defaults to a dark canvas so editor theme does not wash the graph", () => {
    document.documentElement.classList.remove("dark");
    const { container } = render(
      <GraphEditor initialGraph={{ nodes: [], edges: [] }} />,
    );
    expect(container.querySelector(".react-flow")?.className).toMatch(/\bdark\b/);
    const background = container.querySelector<SVGElement>(".react-flow__background");
    expect(background?.style.getPropertyValue("--xy-background-color-props")).toBe("var(--graph-canvas)");
  });

  it("opens the full Add Node menu inside the graph, beside the tool column, from a lone + that becomes an X", async () => {
    const { getByRole, getByTestId, queryByTestId } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
      />,
    );
    const add = getByRole("button", { name: "Add Node" });
    expect(add.textContent).toBe("");
    expect(getByTestId("graph-add-node-island").contains(add)).toBe(true);
    expect(getByTestId("graph-toolbar").contains(add)).toBe(false);
    expect(getByTestId("graph-format")).toHaveProperty("disabled", true);
    expect(getByTestId("graph-break-links")).toHaveProperty("disabled", true);
    fireEvent.click(add);
    expect(getByTestId("node-palette-body")).toBeTruthy();
    const palette = getByTestId("node-palette");
    // Mounted in the graph's own menu area, not over the whole window.
    expect(getByTestId("graph-add-node-menu-area").contains(palette)).toBe(true);
    expect(palette.getAttribute("data-presentation")).toBe("panel");
    expect(palette.classList.contains("editor-dialog-large")).toBe(false);
    const close = getByTestId("graph-add-node");
    expect(close.getAttribute("aria-label")).toBe("Close Add Node");
    expect(close.getAttribute("aria-pressed")).toBe("true");
    expect(close.classList).toContain("toolbar-island-tool");
    // The rail and the zoom island stay, dimmed and inactive.
    for (const id of ["graph-tool-pointer", "graph-tool-drag-select", "graph-tool-pan", "graph-cut-links"]) {
      expect(getByTestId(id)).toHaveProperty("disabled", true);
    }
    expect(getByTestId("graph-tool-rail").getAttribute("data-inactive")).toBe("true");
    const zoom = getByTestId("graph-viewport-controls");
    expect(zoom.getAttribute("data-inactive")).toBe("true");
    expect([...zoom.querySelectorAll("button")].every((button) => button.disabled)).toBe(true);
    // The X's press counts as inside the menu, so only its click closes it, once.
    fireEvent.pointerDown(close);
    fireEvent.click(close);
    await waitFor(() => expect(queryByTestId("node-palette")).toBeNull());
    expect(getByTestId("graph-add-node").getAttribute("aria-label")).toBe("Add Node");
    expect(getByTestId("graph-add-node").getAttribute("aria-pressed")).toBe("false");
    expect(getByTestId("graph-tool-pan")).toHaveProperty("disabled", false);
    expect([...zoom.querySelectorAll("button")].some((button) => button.disabled)).toBe(false);
  });

  it("lays the toolbar out as a tool rail, top-right actions and a zoom island without the percentage", () => {
    const { getByTestId, queryByTestId, queryByText } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
      />,
    );
    const labels = (root: HTMLElement) =>
      [...root.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
    expect(labels(getByTestId("graph-tool-rail"))).toEqual(["Pointer", "Drag Select", "Pan", "Cut Links"]);
    expect(labels(getByTestId("graph-toolbar"))).toEqual(["Copy", "Paste", "Duplicate", "Delete", "Break Links", "Format"]);
    expect(labels(getByTestId("graph-viewport-controls"))).toEqual(["Zoom In", "Zoom Out", "Size Graph to Fit"]);
    expect(queryByTestId("graph-zoom-level")).toBeNull();
    expect(queryByText(/\d+%/)).toBeNull();
    expect(getByTestId("graph-tool-pointer").getAttribute("aria-pressed")).toBe("true");
    // Whichever tool is chosen has the look every editor tool rail shares (`toolbar-island-tool` in globals.css).
    for (const tool of ["graph-tool-pointer", "graph-tool-drag-select", "graph-tool-pan", "graph-cut-links"]) {
      fireEvent.click(getByTestId(tool));
      const pressed = [...getByTestId("graph-tool-rail").querySelectorAll('[aria-pressed="true"]')];
      expect(pressed).toEqual([getByTestId(tool)]);
      expect(pressed[0]!.classList).toContain("toolbar-island-tool");
    }
  });

  it("notifies the host when Add Node opens and closes", () => {
    const onPaletteOpenChange = vi.fn();
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        onPaletteOpenChange={onPaletteOpenChange}
      />,
    );
    fireEvent.click(getByTestId("graph-add-node"));
    expect(onPaletteOpenChange).toHaveBeenCalledWith(true);
    fireEvent.keyDown(getByTestId("node-palette-search"), { key: "Escape" });
    expect(onPaletteOpenChange).toHaveBeenCalledWith(false);
  });

  it("opens Add Node at an empty-pane right click and places the node there", () => {
    const onChange = vi.fn();
    const { container, getByTestId, queryByRole } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        onChange={onChange}
      />,
    );
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.contextMenu(pane!, { clientX: 200, clientY: 150 });
    const palette = getByTestId("node-palette");
    expect([palette.style.left, palette.style.top]).toEqual(["200px", "150px"]);
    expect(palette.classList.contains("editor-dialog-large")).toBe(false);
    expect(queryByRole("button", { name: "Close" })).toBeNull();
    const expected = flowPositionFromScreen(container, { x: 200, y: 150 });
    fireEvent.click(getByTestId("node-palette-item-debug.log"));
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.nodes.map((node) => node.position)).toEqual([expected]);
  });

  it("opens Add Node on empty-pane double-click without zooming the canvas", () => {
    const { container, getByTestId } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        toolbarExtra={<GraphZoomProbe />}
      />,
    );
    const pane = container.querySelector(".react-flow__pane");
    const viewport = container.querySelector(
      ".react-flow__viewport",
    ) as HTMLElement | null;
    expect(pane).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(GRAPH_ZOOM_ON_DOUBLE_CLICK).toBe(false);
    const beforeTransform = viewport!.style.transform;
    const beforeZoom = getByTestId("graph-zoom").textContent;
    fireEvent.click(pane!);
    fireEvent.click(pane!);
    fireEvent.doubleClick(pane!);
    expect(getByTestId("node-palette-body")).toBeTruthy();
    expect(getByTestId("graph-zoom").textContent).toBe(beforeZoom);
    expect(viewport!.style.transform).toBe(beforeTransform);
  });

  it("opens the palette on double-tap after remounting for a new function", () => {
    const paletteNodes = [
      { id: "debug.log", title: "Log", category: "Debug" },
    ];
    const { container, rerender, getByTestId } = render(
      <GraphEditor
        key="event"
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={paletteNodes}
      />,
    );
    rerender(
      <GraphEditor
        key="fn-1"
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={paletteNodes}
      />,
    );
    openPalette(container);
    expect(getByTestId("node-palette-body")).toBeTruthy();
  });

  it("opens the palette only for two taps within the Double-Tap Time", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    const paletteNodes = [{ id: "debug.log", title: "Log", category: "Debug" }];
    const tapTwice = (container: HTMLElement, gapMs: number) => {
      const pane = container.querySelector(".react-flow__pane")!;
      fireEvent.click(pane);
      vi.advanceTimersByTime(gapMs);
      fireEvent.click(pane);
    };
    try {
      const first = render(<GraphEditor initialGraph={{ nodes: [], edges: [] }} paletteNodes={paletteNodes} />);
      tapTwice(first.container, 600);
      expect(first.queryByTestId("node-palette-body")).toBeNull();
      first.unmount();

      setGestureTiming({ holdMs: 500, doubleTapMs: 800 });
      vi.advanceTimersByTime(1000);
      const second = render(<GraphEditor initialGraph={{ nodes: [], edges: [] }} paletteNodes={paletteNodes} />);
      tapTwice(second.container, 600);
      expect(second.getByTestId("node-palette-body")).toBeTruthy();

      // That double-tap is over: closed again, the menu waits for two more taps.
      fireEvent.keyDown(second.getByTestId("node-palette-search"), { key: "Escape" });
      await waitFor(() => expect(second.queryByTestId("node-palette-body")).toBeNull());
      const reopened = second.container.querySelector(".react-flow__pane")!;
      fireEvent.click(reopened);
      expect(second.queryByTestId("node-palette-body")).toBeNull();
      fireEvent.click(reopened);
      expect(second.getByTestId("node-palette-body")).toBeTruthy();
      second.unmount();

      // A busy page handles the second tap late: the time between the taps themselves counts.
      setGestureTiming({ holdMs: 500, doubleTapMs: 350 });
      vi.advanceTimersByTime(1000);
      const third = render(<GraphEditor initialGraph={{ nodes: [], edges: [] }} paletteNodes={paletteNodes} />);
      const pane = third.container.querySelector(".react-flow__pane")!;
      const tapped = performance.now();
      for (const at of [tapped, tapped + 120]) {
        const click = createEvent.click(pane);
        Object.defineProperty(click, "timeStamp", { value: at });
        fireEvent(pane, click);
        vi.advanceTimersByTime(600);
      }
      expect(third.getByTestId("node-palette-body")).toBeTruthy();
    } finally {
      setGestureTiming({ holdMs: 500, doubleTapMs: 350 });
      vi.useRealTimers();
    }
  });

  it.each([
    [true, ["S"]],
    [false, []],
  ])("draws data pin type letters only when Pin Type Letters is %s", (pinTypeLetters, letters) => {
    const { container } = render(
      <GraphInteractionSettingsContext.Provider
        value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, pinTypeLetters }}
      >
        <GraphEditor initialGraph={singleLogGraph()} />
      </GraphInteractionSettingsContext.Provider>,
    );
    // Exec pins keep their arrow shape; the String message pin reads S.
    const shown = [...container.querySelectorAll("[data-pin-letter]")].map((element) => element.textContent);
    expect(shown).toEqual(letters);
    if (pinTypeLetters) {
      expect(container.querySelector('[data-handleid="message"] [data-pin-letter]')?.textContent).toBe("S");
    }
  });

  it("keeps Break Links disabled for an unwired selection", () => {
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithPins()} />,
    );
    fireEvent.click(
      container.querySelector('.react-flow__node[data-id="log-a"]')!,
    );
    expect(getByTestId("graph-break-links")).toHaveProperty("disabled", true);
  });

  it("breaks every pin link on a selected node and keeps the nodes", () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />,
    );
    fireEvent.click(
      container.querySelector('.react-flow__node[data-id="log-a"]')!,
    );
    expect(getByTestId("graph-break-links")).toHaveProperty("disabled", false);
    fireEvent.click(getByTestId("graph-break-links"));

    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges).toEqual([]);
    expect(lastGraph.nodes.map((node) => node.id)).toEqual([
      "log-a",
      "log-b",
      "log-c",
    ]);
  });

  it("breaks only incident wires when a downstream node is selected", () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />,
    );
    fireEvent.click(
      container.querySelector('.react-flow__node[data-id="log-b"]')!,
    );
    fireEvent.click(getByTestId("graph-break-links"));

    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges).toEqual([
      expect.objectContaining({
        source: "log-a",
        target: "log-c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      }),
    ]);
    expect(lastGraph.nodes).toHaveLength(3);
  });

  it("enables Break Links for a selected edge and removes only that edge", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({
        ...edge,
        type: "animTransition",
      }));
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={graph}
          edgeTypes={animGraphEdgeTypes}
          defaultEdgeOptions={{ type: "animTransition" }}
          onChange={onChange}
        />,
      );
      const badge = await waitFor(() => {
        const found = container.querySelector(
          '[data-testid="anim-transition-badge-e:log-a:execOut:log-b:execIn"]',
        );
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(
        container.querySelector('.react-flow__node[data-id="log-a"]')!,
      );
      fireEvent.click(badge);
      expect(getByTestId("graph-break-links")).toHaveProperty("disabled", false);
      onChange.mockClear();
      fireEvent.click(getByTestId("graph-break-links"));
      const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(lastGraph.edges).toEqual([
        expect.objectContaining({
          source: "log-a",
          target: "log-c",
        }),
      ]);
      expect(lastGraph.nodes.map((node) => node.id)).toEqual([
        "log-a",
        "log-b",
        "log-c",
      ]);
    } finally {
      restoreLayout();
    }
  });

  it("reports selected node ids when a node is clicked", async () => {
    const onSelectionChange = vi.fn();
    const onChange = vi.fn();
    const { container } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        onSelectionChange={onSelectionChange}
        onChange={onChange}
      />,
    );

    const node = container.querySelector('.react-flow__node[data-id="log-a"]');
    expect(node).not.toBeNull();
    fireEvent.click(node!);

    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
    });

    // The host may have moved its own selection on (a Class member), so a click on the still-selected node reports it again.
    onSelectionChange.mockClear();
    fireEvent.click(node!);
    await waitFor(() => {
      expect(onSelectionChange.mock.calls).toEqual([[["log-a"]]]);
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("selects and frames the focused node again on a new focus request", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onSelectionChange = vi.fn();
      const view = (focusRequest: number) => (
        <GraphEditor
          initialGraph={graphWithPins()}
          focusedNodeId="log-a"
          focusRequest={focusRequest}
          onSelectionChange={onSelectionChange}
        />
      );
      const { container, getByRole, rerender } = render(view(1));
      const transform = () =>
        (container.querySelector(".react-flow__viewport") as HTMLElement).style.transform;
      await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith(["log-a"]));
      await waitFor(() => expect(transform()).not.toBe(""));
      const framed = transform();

      // The user moves on: selects nothing and zooms the view away.
      fireEvent.click(container.querySelector(".react-flow__pane")!);
      await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith([]));
      fireEvent.click(getByRole("button", { name: "Zoom In" }));
      await waitFor(() => expect(transform()).not.toBe(framed));

      // The same id alone changes nothing; a new request selects and frames it again.
      rerender(view(1));
      expect(onSelectionChange).toHaveBeenLastCalledWith([]);
      rerender(view(2));
      await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith(["log-a"]));
      await waitFor(() => expect(transform()).toBe(framed));
    } finally {
      restoreLayout();
    }
  });

  it("frames the focused node once its canvas has a size, never for the stand-in React Flow keeps before", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    // A dock group's new tab: the canvas is in the page, but nothing gave it a size yet.
    let sized = false;
    const resized: Array<() => void> = [];
    const isPane = (element: Element) => element.matches(".react-flow, .react-flow__renderer");
    for (const side of ["offsetWidth", "offsetHeight"] as const) {
      const measured = Object.getOwnPropertyDescriptor(HTMLElement.prototype, side)!.get!;
      Object.defineProperty(HTMLElement.prototype, side, {
        configurable: true,
        get(this: HTMLElement) { return isPane(this) && !sized ? 0 : measured.call(this); },
      });
    }
    const Observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class extends Observer {
      readonly #changed: ResizeObserverCallback;
      constructor(changed: ResizeObserverCallback) {
        super(changed);
        this.#changed = changed;
      }
      override observe(target: Element) {
        if (!isPane(target)) return super.observe(target);
        this.#changed([{ target, contentRect: { width: 0, height: 0 } } as ResizeObserverEntry], this);
        resized.push(() => super.observe(target));
      }
    };
    try {
      const { container } = render(<GraphEditor initialGraph={graphWithPins()} focusedNodeId="log-a" />);
      const transform = () => (container.querySelector(".react-flow__viewport") as HTMLElement).style.transform;
      // The dots follow the zoom; an animation over a canvas 0 wide has none, so their attributes read NaN.
      const dot = container.querySelector(".react-flow__background circle")!;
      const drawn = new Set<string | null>();
      const watch = new MutationObserver(() => drawn.add(dot.getAttribute("cx")));
      watch.observe(dot, { attributes: true });
      const waiting = transform();
      await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="log-a"].selected')).not.toBeNull());
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
      expect([...drawn]).not.toContain("NaN");
      expect(transform()).toBe(waiting);
      sized = true;
      act(() => { for (const resize of resized) resize(); });
      await waitFor(() => expect(transform()).not.toBe(waiting));
      watch.disconnect();
    } finally {
      globalThis.ResizeObserver = Observer;
      restoreLayout();
    }
  });

  it("frames a node focused as its hidden tab shows again without an animation that has no size", async () => {
    const { frame, restore } = stubTabLayout();
    const drawn = new Set<string | null>();
    let watch: MutationObserver | undefined;
    try {
      const view = (hidden: boolean, focusedNodeId?: string) => (
        <div data-hidden-tab={hidden ? "" : undefined}>
          <GraphEditor initialGraph={graphWithPins()} focusedNodeId={focusedNodeId} />
        </div>
      );
      const { container, rerender } = render(view(false));
      await frame();
      await frame();
      const transform = () => (container.querySelector(".react-flow__viewport") as HTMLElement).style.transform;
      const before = transform();
      rerender(view(true));
      await frame();
      const dot = container.querySelector(".react-flow__background circle")!;
      watch = new MutationObserver(() => drawn.add(dot.getAttribute("cx")));
      watch.observe(dot, { attributes: true });
      // A breakpoint stop shows the tab and focuses the node before the browser has told anyone the pane's new size.
      rerender(view(false, "log-a"));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
      await frame();
      await waitFor(() => expect(transform()).not.toBe(before));
      expect([...drawn]).not.toContain("NaN");
    } finally {
      watch?.disconnect();
      restore();
    }
  });

  it("reports an empty selection when the pane is clicked", async () => {
    const onSelectionChange = vi.fn();
    const { container, rerender } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        focusedNodeId="log-a"
        onSelectionChange={onSelectionChange}
      />,
    );

    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
    });
    onSelectionChange.mockClear();

    rerender(
      <GraphEditor
        initialGraph={graphWithPins()}
        onSelectionChange={onSelectionChange}
      />,
    );

    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.click(pane!);

    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith([]);
    });
  });

  it("highlights selectedNodeId without stamping a focused node", async () => {
    const onSelectionChange = vi.fn();
    render(
      <GraphEditor
        initialGraph={graphWithPins()}
        selectedNodeId="log-a"
        onSelectionChange={onSelectionChange}
      />,
    );

    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
    });
    expect(
      screen.getByTestId("graph-editor").getAttribute("data-focused-node-id"),
    ).toBeNull();
  });

  it("recolors a boxed wildcard pin when a concrete type is wired in", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [
        {
          id: "src",
          type: "math.const",
          position: { x: 0, y: 0 },
          data: {
            title: "Float",
            __pins: [
              {
                id: "out",
                name: "out",
                kind: "data",
                direction: "out",
                type: { kind: "float" },
              },
            ],
          },
        },
        {
          id: "print",
          type: "debug.print",
          position: { x: 280, y: 0 },
          data: {
            title: "Print",
            __pins: [
              {
                id: "value",
                name: "value",
                kind: "data",
                direction: "in",
                type: { kind: "boxedWildcard" },
              },
            ],
          },
        },
      ],
      edges: [],
    };

    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );
    const source = container.querySelector(
      '[data-handleid="out"][data-handlepos="right"]',
    );
    const target = container.querySelector(
      '[data-handleid="value"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(target!);

    const visual = target?.querySelector(".graph-pin-visual") as HTMLElement | null;
    expect(visual?.style.background).toBe("var(--pin-float)");

    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    const persisted = lastGraph.nodes.find((node) => node.id === "print")?.data
      .__pins as Array<{ id: string; type: { kind: string } }>;
    expect(persisted.find((pin) => pin.id === "value")?.type.kind).toBe(
      "boxedWildcard",
    );
  });

  it("lets a typed For Each Element wire to Print without rewriting stored pins", () => {
    const onChange = vi.fn();
    const scriptPins: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={forEachFloatGraph()}
        onChange={onChange}
        pinCompatibility={scriptPins}
      />,
    );
    const source = container.querySelector(
      '[data-id="foreach"] [data-handleid="element"][data-handlepos="right"]',
    );
    const print = container.querySelector(
      '[data-id="print"] [data-handleid="value"][data-handlepos="left"]',
    );
    const add = container.querySelector(
      '[data-id="add"] [data-handleid="a"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(print).not.toBeNull();
    expect(add).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(print!);

    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(
      lastGraph.edges.some(
        (edge) =>
          edge.source === "foreach" &&
          edge.sourceHandle === "element" &&
          edge.target === "print" &&
          edge.targetHandle === "value",
      ),
    ).toBe(true);
    const foreachPins = lastGraph.nodes.find((node) => node.id === "foreach")
      ?.data.__pins as Array<{ id: string; type: { kind: string } }>;
    expect(foreachPins.find((pin) => pin.id === "element")?.type.kind).toBe(
      "resolvingWildcard",
    );

    onChange.mockClear();
    fireEvent.click(source!);
    fireEvent.click(add!);
    const afterAdd = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(
      afterAdd.edges.some(
        (edge) =>
          edge.source === "foreach" &&
          edge.sourceHandle === "element" &&
          edge.target === "add" &&
          edge.targetHandle === "a",
      ),
    ).toBe(true);
  });

  it("rejects a typed For Each Element into a mismatched pin after resolution", () => {
    const onChange = vi.fn();
    const scriptPins: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={forEachFloatGraph()}
        onChange={onChange}
        pinCompatibility={scriptPins}
      />,
    );
    const source = container.querySelector(
      '[data-id="foreach"] [data-handleid="element"][data-handlepos="right"]',
    );
    const message = container.querySelector(
      '[data-id="log"] [data-handleid="message"][data-handlepos="left"]',
    );
    expect(source).not.toBeNull();
    expect(message).not.toBeNull();

    fireEvent.click(source!);
    fireEvent.click(message!);

    expect(onChange).not.toHaveBeenCalled();
  });

  it("filters Add Node for a resolved For Each Element using the display type", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const scriptPins: PinCompatibilityRule = (outgoing, incoming) =>
        isAssignable(outgoing.type as PinType, incoming.type as PinType);
      const { container, getByTestId, queryByTestId } = render(
        <GraphEditor
          initialGraph={forEachFloatGraph({ includePrint: false, includeAdd: false, includeLog: false })}
          paletteNodes={[
            {
              id: "debug.print",
              title: "Print",
              category: "Debug",
              pins: [
                {
                  id: "value",
                  name: "value",
                  kind: "data",
                  direction: "in",
                  type: { kind: "boxedWildcard" },
                },
              ],
            },
            {
              id: "math.add",
              title: "Add",
              category: "Math",
              pins: [
                {
                  id: "a",
                  name: "a",
                  kind: "data",
                  direction: "in",
                  type: { kind: "float" },
                },
              ],
            },
            {
              id: "debug.log",
              title: "Log",
              category: "Debug",
              pins: [
                {
                  id: "message",
                  name: "message",
                  kind: "data",
                  direction: "in",
                  type: { kind: "string" },
                },
              ],
            },
          ]}
          pinCompatibility={scriptPins}
        />,
      );
      const flow = container.querySelector(".react-flow");
      expect(flow).not.toBeNull();
      mockHandleRect(flow!, { left: 0, top: 0, width: 800, height: 600 });
      container.querySelectorAll(".react-flow__node").forEach((node) => {
        node.querySelectorAll(".react-flow__handle").forEach((handle) => {
          mockHandleRect(handle, {
            left: 2000,
            top: 2000,
            width: 44,
            height: 44,
          });
        });
      });
      const source = container.querySelector(
        '[data-id="foreach"] [data-handleid="element"][data-handlepos="right"]',
      );
      expect(source).not.toBeNull();
      mockHandleRect(source!, { left: 0, top: 0, width: 44, height: 44 });
      act(() => {
        dragHandle(source!, { x: 22, y: 22 }, farDrop);
      });
      expect(getByTestId("node-palette-item-debug.print")).toBeTruthy();
      expect(getByTestId("node-palette-item-math.add")).toBeTruthy();
      expect(queryByTestId("node-palette-item-debug.log")).toBeNull();
    } finally {
      restoreLayout();
    }
  });

  it("enables Format when a node is selected", () => {
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithPins()} />,
    );
    const node = container.querySelector(".react-flow__node");
    expect(node).not.toBeNull();
    fireEvent.click(node!);
    expect(getByTestId("graph-format")).toHaveProperty("disabled", false);
  });

  describe("host Format layout", () => {
    const twoLogs = (): GraphDocument => ({
      nodes: [
        { id: "log-a", type: "debug.log", position: { x: 0, y: 40 }, data: { message: "A", __pins: debugLogPins } },
        { id: "log-b", type: "debug.log", position: { x: 12, y: 180 }, data: { message: "B", __pins: debugLogPins } },
      ],
      edges: [
        { id: "e:log-a:execOut:log-b:execIn", source: "log-a", target: "log-b", sourceHandle: "execOut", targetHandle: "execIn" },
      ],
    });

    it("lays out the whole graph with nothing selected and moves what it returns in one change", () => {
      const onChange = vi.fn();
      const formatLayout = vi.fn(() => [
        { id: "log-a", position: { x: 0, y: 40 } },
        { id: "log-b", position: { x: 400, y: 40 } },
        { id: "missing", position: { x: 9, y: 9 } },
      ]);
      const { container, getByTestId } = render(
        <GraphEditor initialGraph={twoLogs()} onChange={onChange} formatLayout={formatLayout} />,
      );
      onChange.mockClear();
      expect(getByTestId("graph-format")).toHaveProperty("disabled", false);
      fireEvent.click(getByTestId("graph-format"));

      expect(formatLayout).toHaveBeenCalledTimes(1);
      const input = (formatLayout.mock.calls[0] as unknown as [Parameters<GraphFormatLayout>[0]])[0];
      expect(input.selectedIds).toEqual([]);
      expect(input.nodes.map((node) => node.id)).toEqual(["log-a", "log-b"]);
      expect(input.nodes[1]).toMatchObject({ position: { x: 12, y: 180 }, data: { message: "B" } });
      expect(input.nodes[1]!.width).toBeGreaterThan(0);
      expect(input.nodes[1]!.height).toBeGreaterThan(0);
      expect(input.edges).toEqual([
        { id: "e:log-a:execOut:log-b:execIn", source: "log-a", target: "log-b", sourceHandle: "execOut", targetHandle: "execIn" },
      ]);
      expect(onChange).toHaveBeenCalledTimes(1);
      const graph = onChange.mock.calls[0]![0] as GraphDocument;
      expect(graph.nodes.map((node) => [node.id, node.position])).toEqual([
        ["log-a", { x: 0, y: 40 }],
        ["log-b", { x: 400, y: 40 }],
      ]);
      expect(graph.edges).toHaveLength(1);
      expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2);

      // The same positions again: nothing moves, so nothing is emitted.
      fireEvent.click(getByTestId("graph-format"));
      expect(formatLayout).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("passes the selection and leaves it selected", () => {
      const formatLayout = vi.fn(() => [{ id: "log-b", position: { x: 300, y: 300 } }]);
      const { container, getByTestId } = render(<GraphEditor initialGraph={twoLogs()} formatLayout={formatLayout} />);
      fireEvent.click(container.querySelector('[data-id="log-a"]')!);
      fireEvent.click(getByTestId("graph-format"));
      const input = (formatLayout.mock.calls[0] as unknown as [Parameters<GraphFormatLayout>[0]])[0];
      expect(input.selectedIds).toEqual(["log-a"]);
      expect(container.querySelector('[data-id="log-a"]')?.classList.contains("selected")).toBe(true);
      expect(container.querySelector('[data-id="log-b"]')?.classList.contains("selected")).toBe(false);
    });

    it("never runs read-only or while nodes cannot be dragged", () => {
      const onChange = vi.fn();
      const formatLayout = vi.fn(() => [{ id: "log-b", position: { x: 300, y: 300 } }]);
      const readOnly = render(<GraphEditor initialGraph={twoLogs()} readOnly formatLayout={formatLayout} />);
      expect(readOnly.queryByTestId("graph-format")).toBeNull();
      readOnly.unmount();
      const { getByTestId } = render(
        <GraphEditor initialGraph={twoLogs()} nodesDraggable={false} onChange={onChange} formatLayout={formatLayout} />,
      );
      onChange.mockClear();
      expect(getByTestId("graph-format")).toHaveProperty("disabled", true);
      fireEvent.click(getByTestId("graph-format"));
      expect(formatLayout).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  it("formats the then-chain to the right of a single selected node", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [
        {
          id: "log-a",
          type: "debug.log",
          position: { x: 0, y: 40 },
          data: { message: "A", __pins: debugLogPins },
        },
        {
          id: "log-b",
          type: "debug.log",
          position: { x: 12, y: 180 },
          data: { message: "B", __pins: debugLogPins },
        },
      ],
      edges: [
        {
          id: "e:log-a:execOut:log-b:execIn",
          source: "log-a",
          target: "log-b",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );
    fireEvent.click(container.querySelector(".react-flow__node")!);
    fireEvent.click(getByTestId("graph-format"));

    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.nodes.find((node) => node.id === "log-a")?.position).toEqual(
      { x: 0, y: 40 },
    );
    expect(lastGraph.nodes.find((node) => node.id === "log-b")?.position).toEqual({
      x: estimateGraphNodeSize(debugLogPins).width + FORMAT_GAP_X,
      y: 40,
    });
  });

  it("formats data inputs under the node before their consumer, keeping the exec gap plain", () => {
    const onChange = vi.fn();
    const getterPins = [
      {
        id: "value",
        name: "value",
        kind: "data" as const,
        direction: "out" as const,
        type: { kind: "string" },
      },
    ];
    const graph: GraphDocument = {
      nodes: [
        {
          id: "log-a",
          type: "debug.log",
          position: { x: 0, y: 40 },
          data: { message: "A", __pins: debugLogPins },
        },
        {
          id: "log-b",
          type: "debug.log",
          position: { x: 12, y: 180 },
          data: { message: "B", __pins: debugLogPins },
        },
        {
          id: "get",
          type: "string.literal",
          position: { x: 5, y: 300 },
          data: { __pins: getterPins },
        },
      ],
      edges: [
        {
          id: "e:log-a:execOut:log-b:execIn",
          source: "log-a",
          target: "log-b",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
        {
          id: "e:get:value:log-b:message",
          source: "get",
          target: "log-b",
          sourceHandle: "value",
          targetHandle: "message",
        },
      ],
    };
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );
    fireEvent.click(container.querySelector(".react-flow__node")!);
    fireEvent.click(getByTestId("graph-format"));

    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    // Both cards are estimated at the same size. Log B follows Log A one plain gap on; the getter
    // hangs under Log A, a gap before Log B.
    const size = estimateGraphNodeSize(debugLogPins);
    const step = size.width + FORMAT_GAP_X;
    expect(lastGraph.nodes.find((node) => node.id === "get")?.position).toEqual({
      x: 0,
      y: 40 + size.height + FORMAT_GAP_Y,
    });
    expect(lastGraph.nodes.find((node) => node.id === "log-b")?.position).toEqual({
      x: step,
      y: 40,
    });
  });

  it("draws a marquee overlay after a stationary pane hold then move", () => {
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithPins()} />,
    );
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    vi.useFakeTimers();
    act(() => {
      dispatchPointerEvent(pane!, "pointerdown", { clientX: 20, clientY: 20 });
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    act(() => {
      dispatchPointerEvent(pane!, "pointermove", { clientX: 140, clientY: 110 });
    });
    expect(getByTestId("graph-marquee")).toBeTruthy();
    const box = getByTestId("graph-marquee").firstElementChild as HTMLElement;
    expect(box.style.left).toBe("20px");
    expect(box.style.top).toBe("20px");
    expect(box.style.width).toBe("120px");
    expect(box.style.height).toBe("90px");
  });

  it("draws the marquee without a hold while Shift is held", () => {
    const { container, getByTestId, queryByTestId } = render(<GraphEditor initialGraph={graphWithPins()} />);
    const pane = container.querySelector(".react-flow__pane")!;
    const drag = (shiftKey: boolean) => act(() => {
      dispatchPointerEvent(pane, "pointerdown", { clientX: 20, clientY: 20, shiftKey });
      dispatchPointerEvent(pane, "pointermove", { clientX: 140, clientY: 110, shiftKey });
    });
    drag(false);
    expect(queryByTestId("graph-marquee")).toBeNull();
    act(() => { dispatchPointerEvent(pane, "pointerup", { clientX: 140, clientY: 110 }); });
    drag(true);
    expect(getByTestId("graph-marquee")).toBeTruthy();
  });

  it("positions the marquee overlay relative to an offset graph panel", () => {
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithPins()} />,
    );
    const editor = getByTestId("graph-editor");
    editor.getBoundingClientRect = () =>
      ({
        left: 80,
        top: 40,
        right: 480,
        bottom: 440,
        width: 400,
        height: 400,
        x: 80,
        y: 40,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    vi.useFakeTimers();
    act(() => {
      dispatchPointerEvent(pane!, "pointerdown", { clientX: 100, clientY: 60 });
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    act(() => {
      dispatchPointerEvent(pane!, "pointermove", { clientX: 220, clientY: 150 });
    });
    const box = getByTestId("graph-marquee").firstElementChild as HTMLElement;
    expect(box.style.left).toBe("20px");
    expect(box.style.top).toBe("20px");
    expect(box.style.width).toBe("120px");
    expect(box.style.height).toBe("90px");
  });

  it("selects nodes inside a hold-then-drag marquee", () => {
    const onSelectionChange = vi.fn();
    const { container } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        onSelectionChange={onSelectionChange}
      />,
    );
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    vi.useFakeTimers();
    act(() => {
      dispatchPointerEvent(pane!, "pointerdown", { clientX: 20, clientY: 20 });
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    act(() => {
      dispatchPointerEvent(pane!, "pointermove", { clientX: 140, clientY: 110 });
      dispatchPointerEvent(pane!, "pointerup", { clientX: 140, clientY: 110 });
    });
    expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
  });

  it("takes the first tap on the empty canvas after a marquee that brought no click", () => {
    const onEmptyCanvasClick = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graphWithPins()} onEmptyCanvasClick={onEmptyCanvasClick} />);
    const pane = container.querySelector(".react-flow__pane")!;
    vi.useFakeTimers();
    act(() => {
      dispatchPointerEvent(pane, "pointerdown", { clientX: 20, clientY: 20 });
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    // Released outside the canvas, so the browser sends the pane no click.
    act(() => {
      dispatchPointerEvent(pane, "pointermove", { clientX: 140, clientY: 110 });
      dispatchPointerEvent(document.body, "pointerup", { clientX: 1400, clientY: 110 });
    });
    act(() => {
      vi.advanceTimersByTime(1000);
      dispatchPointerEvent(pane, "pointerdown", { clientX: 200, clientY: 200 });
      dispatchPointerEvent(pane, "pointerup", { clientX: 200, clientY: 200 });
    });
    fireEvent.click(pane, { clientX: 200, clientY: 200 });
    expect(onEmptyCanvasClick).toHaveBeenCalledTimes(1);
  });

  it("does not deliver pane touchmove after the marquee hold arms", () => {
    const { container } = render(
      <GraphEditor initialGraph={graphWithPins()} />,
    );
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    const paneTouch = vi.fn();
    pane!.addEventListener("touchmove", paneTouch);
    vi.useFakeTimers();
    act(() => {
      dispatchPointerEvent(pane!, "pointerdown", { clientX: 20, clientY: 20 });
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    act(() => {
      pane!.dispatchEvent(
        new MouseEvent("touchmove", {
          bubbles: true,
          cancelable: true,
          clientX: 140,
          clientY: 110,
        }),
      );
    });
    expect(paneTouch).not.toHaveBeenCalled();
  });

  describe("tool rail modes", () => {
    it("shares the chosen mode with every graph editor for the session", () => {
      const first = render(<GraphEditor initialGraph={graphWithPins()} />);
      const second = render(<GraphEditor initialGraph={graphWithPins()} />);
      const inView = (view: typeof first, id: string) =>
        view.container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
      const pressed = (view: typeof first, id: string) => inView(view, id).getAttribute("aria-pressed");
      fireEvent.click(inView(first, "graph-tool-pan"));
      expect(pressed(second, "graph-tool-pan")).toBe("true");
      expect(pressed(second, "graph-tool-pointer")).toBe("false");
      expect(inView(second, "graph-editor").getAttribute("data-graph-mode")).toBe("pan");
      first.unmount();
      second.unmount();
      // A graph opened later (another tab) starts in the same mode.
      const later = render(<GraphEditor initialGraph={graphWithPins()} />);
      expect(pressed(later, "graph-tool-pan")).toBe("true");
      fireEvent.click(inView(later, "graph-tool-drag-select"));
      expect(pressed(later, "graph-tool-drag-select")).toBe("true");
      expect(pressed(later, "graph-tool-pan")).toBe("false");
    });

    it("keeps Pointer's plain drag a pan, with no selection box", () => {
      const { container, queryByTestId } = render(<GraphEditor initialGraph={graphWithPins()} />);
      const pane = container.querySelector(".react-flow__pane")!;
      vi.useFakeTimers();
      act(() => {
        dispatchPointerEvent(pane, "pointerdown", { clientX: 20, clientY: 20 });
        dispatchPointerEvent(pane, "pointermove", { clientX: 140, clientY: 110 });
      });
      expect(queryByTestId("graph-marquee")).toBeNull();
    });

    it("draws the selection box from a plain drag in Drag Select and selects what it covers", () => {
      const onSelectionChange = vi.fn();
      const { container, getByTestId } = render(
        <GraphEditor initialGraph={graphWithPins()} onSelectionChange={onSelectionChange} />,
      );
      fireEvent.click(getByTestId("graph-tool-drag-select"));
      const pane = container.querySelector(".react-flow__pane")!;
      vi.useFakeTimers();
      act(() => {
        dispatchPointerEvent(pane, "pointerdown", { clientX: 20, clientY: 20 });
        dispatchPointerEvent(pane, "pointermove", { clientX: 140, clientY: 110 });
      });
      const box = getByTestId("graph-marquee").firstElementChild as HTMLElement;
      expect([box.style.left, box.style.top, box.style.width, box.style.height]).toEqual(["20px", "20px", "120px", "90px"]);
      act(() => {
        dispatchPointerEvent(pane, "pointerup", { clientX: 140, clientY: 110 });
      });
      expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
    });

    it("pans a held drag on empty canvas in Pan instead of drawing the selection box", () => {
      const { container, getByTestId, queryByTestId } = render(<GraphEditor initialGraph={graphWithPins()} />);
      fireEvent.click(getByTestId("graph-tool-pan"));
      const pane = container.querySelector(".react-flow__pane")!;
      const paneMoves = vi.fn();
      pane.addEventListener("touchmove", paneMoves);
      vi.useFakeTimers();
      act(() => {
        dispatchPointerEvent(pane, "pointerdown", { clientX: 20, clientY: 20 });
        vi.advanceTimersByTime(DRAG_ARM_MS * 2);
      });
      act(() => {
        pane.dispatchEvent(new MouseEvent("touchmove", { bubbles: true, cancelable: true, clientX: 140, clientY: 110 }));
        dispatchPointerEvent(pane, "pointermove", { clientX: 140, clientY: 110 });
        dispatchPointerEvent(pane, "pointerup", { clientX: 140, clientY: 110 });
      });
      expect(queryByTestId("graph-marquee")).toBeNull();
      expect(paneMoves).toHaveBeenCalled();
    });

    it("presses exactly one of the four tools, and clicking the pressed one keeps it", () => {
      const first = render(<GraphEditor initialGraph={graphWithPins()} />);
      const second = render(<GraphEditor initialGraph={graphWithPins()} />);
      const tools = ["graph-tool-pointer", "graph-tool-drag-select", "graph-tool-pan", "graph-cut-links"];
      const pressedIn = (view: typeof first) =>
        tools.map((id) => view.container.querySelector(`[data-testid="${id}"]`)!.getAttribute("aria-pressed"));
      const click = (view: typeof first, id: string) =>
        fireEvent.click(view.container.querySelector(`[data-testid="${id}"]`)!);
      const expected = (index: number) => tools.map((_, at) => String(at === index));
      // Each tool in turn, from every other one; the other graph follows.
      for (const [index, id] of [3, 2, 3, 1, 3, 0, 2, 1, 0].map((at) => [at, tools[at]!] as const)) {
        click(first, id);
        click(first, id);
        expect(pressedIn(first)).toEqual(expected(index));
        expect(pressedIn(second)).toEqual(expected(index));
      }
      click(second, "graph-cut-links");
      expect(pressedIn(first)).toEqual(expected(3));
      expect(first.container.querySelector('[data-testid="graph-editor"]')!.getAttribute("data-graph-tool")).toBe("cut");
    });

    it("pans from a drag on a node in Pan without moving or selecting it, and a click still selects it", async () => {
      const onSelectionChange = vi.fn();
      const { container, getByTestId } = render(
        <GraphEditor initialGraph={graphWithPins()} onSelectionChange={onSelectionChange} />,
      );
      fireEvent.click(getByTestId("graph-tool-pan"));
      const node = container.querySelector('.react-flow__node[data-id="log-a"]') as HTMLElement;
      const viewport = container.querySelector(".react-flow__viewport") as HTMLElement;
      // React Flow cannot drag a node in Pan.
      expect(node.classList.contains("draggable")).toBe(false);
      const nodeTransform = node.style.transform;
      const viewportTransform = viewport.style.transform;
      act(() => {
        dispatchPointerEvent(node, "pointerdown", { clientX: 40, clientY: 40 });
        dispatchPointerEvent(node, "pointermove", { clientX: 100, clientY: 70 });
        dispatchPointerEvent(node, "pointerup", { clientX: 100, clientY: 70 });
        fireEvent.click(node, { clientX: 100, clientY: 70 });
      });
      await waitFor(() => expect(viewport.style.transform).not.toBe(viewportTransform));
      expect(viewport.style.transform).toMatch(/translate\(60px, ?30px\)/);
      expect(node.style.transform).toBe(nodeTransform);
      expect(node.classList.contains("selected")).toBe(false);
      expect(onSelectionChange).not.toHaveBeenCalledWith(["log-a"]);
      act(() => {
        dispatchPointerEvent(node, "pointerdown", { clientX: 40, clientY: 40 });
        dispatchPointerEvent(node, "pointerup", { clientX: 40, clientY: 40 });
        fireEvent.click(node, { clientX: 40, clientY: 40 });
      });
      expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
    });

    it("starts no wire from a drag on a pin in Pan", () => {
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const onChange = vi.fn();
        const stringOut = [{ id: "value", name: "value", kind: "data" as const, direction: "out" as const, type: { kind: "string" } }];
        // The same press and drag wires Get A to Log B in Pointer ("stores an input-first pin drag as output-to-input").
        const { container, getByTestId } = render(
          <GraphEditor
            initialGraph={{
              nodes: [
                { id: "get-a", type: "variables.get", position: { x: 0, y: 0 }, data: { __pins: stringOut } },
                { id: "log-b", type: "debug.log", position: { x: 280, y: 0 }, data: { message: "B", __pins: debugLogPins } },
              ],
              edges: [],
            }}
            connectEndMode="zone-add-node"
            onChange={onChange}
          />,
        );
        fireEvent.click(getByTestId("graph-tool-pan"));
        const flow = container.querySelector(".react-flow")!;
        mockHandleRect(flow, { left: 0, top: 0, width: 800, height: 600 });
        const input = container.querySelector('[data-id="log-b"] [data-handleid="message"][data-handlepos="left"]')!;
        const output = container.querySelector('[data-id="get-a"] [data-handleid="value"][data-handlepos="right"]')!;
        mockHandleRect(input, { left: 280, top: 40, width: 44, height: 44 });
        mockHandleRect(output, { left: 0, top: 0, width: 44, height: 44 });
        act(() => {
          dispatchPointerEvent(input, "pointerdown", { clientX: 302, clientY: 62 });
          dragHandle(input, { x: 302, y: 62 }, { x: 22, y: 22 });
          dispatchPointerEvent(input, "pointerup", { clientX: 22, clientY: 22 });
        });
        expect(container.querySelector(".react-flow__connectionline")).toBeNull();
        expect(onChange.mock.calls.some(([graph]) => (graph as GraphDocument).edges.length > 0)).toBe(false);
      } finally {
        restoreLayout();
      }
    });
  });

  it("titles event nodes Event … when data.title is missing", () => {
    const { getByText } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "begin",
              type: "flow.event.beginPlay",
              position: { x: 0, y: 0 },
              data: { __nodeType: "flow.event.beginPlay" },
            },
          ],
          edges: [],
        }}
      />,
    );
    expect(getByText("Event Begin Play")).toBeTruthy();
  });

  it("removes canvas nodes when initialGraph drops them without emitting onChange", async () => {
    const onChange = vi.fn();
    const graph = graphWithPins();
    const { container, rerender } = render(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2);

    onChange.mockClear();
    rerender(
      <GraphEditor
        initialGraph={{ ...graph, nodes: graph.nodes.slice(0, 1) }}
        onChange={onChange}
      />,
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".react-flow__node")).toHaveLength(1);
    });
    expect(container.querySelector('[data-id="log-a"]')).not.toBeNull();
    expect(container.querySelector('[data-id="log-b"]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves canvas nodes and drops edges when initialGraph changes without emitting onChange", async () => {
    const onChange = vi.fn();
    const graph = graphWithWiredPins();
    const { container, rerender } = render(
      <GraphEditor initialGraph={graph} onChange={onChange} />,
    );
    expect(container.querySelector('[data-id="log-a"]')).not.toBeNull();
    expect(container.querySelector('[data-id="log-c"]')).not.toBeNull();

    onChange.mockClear();
    const moved: GraphDocument = {
      ...graph,
      nodes: graph.nodes.map((node) =>
        node.id === "log-a"
          ? { ...node, position: { x: 120, y: 48 } }
          : node,
      ),
      edges: graph.edges.slice(0, 1),
    };
    rerender(<GraphEditor initialGraph={moved} onChange={onChange} />);

    await waitFor(() => {
      const node = container.querySelector(
        '.react-flow__node[data-id="log-a"]',
      ) as HTMLElement | null;
      expect(node?.style.transform).toContain("120px");
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a locally added node when the parent echoes the same graph", async () => {
    const onChange = vi.fn();
    const { getByText, container, rerender } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        onChange={onChange}
      />,
    );

    openPalette(container);
    fireEvent.click(getByText("Log"));

    const emitted = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(emitted.nodes).toHaveLength(1);
    onChange.mockClear();

    rerender(
      <GraphEditor
        initialGraph={emitted}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        onChange={onChange}
      />,
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".react-flow__node")).toHaveLength(1);
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("hides editing chrome and stays read-only", () => {
    const onChange = vi.fn();
    const { queryByTestId, getByTestId } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        onChange={onChange}
        readOnly
      />,
    );
    expect(queryByTestId("graph-toolbar")).toBeNull();
    expect(queryByTestId("graph-delete")).toBeNull();
    expect(queryByTestId("graph-tool-rail")).toBeNull();
    expect(queryByTestId("graph-add-node")).toBeNull();
    expect(getByTestId("graph-viewport-controls")).toBeTruthy();
    expect(getByTestId("graph-editor").getAttribute("data-readonly")).toBe(
      "true",
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not delete or copy protected Input nodes", async () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "in-1",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: { __protected: true, title: "Input" },
            },
            {
              id: "log-a",
              type: "debug.log",
              position: { x: 200, y: 0 },
              data: { message: "A", __pins: debugLogPins },
            },
          ],
          edges: [],
        }}
        focusedNodeId="in-1"
        onChange={onChange}
      />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('.react-flow__node.selected[data-id="in-1"]'),
      ).not.toBeNull();
    });
    expect(getByTestId("graph-delete").hasAttribute("disabled")).toBe(true);
    expect(getByTestId("graph-copy").hasAttribute("disabled")).toBe(true);
    expect(getByTestId("graph-duplicate").hasAttribute("disabled")).toBe(true);
    expect(container.querySelector('[data-id="in-1"]')).not.toBeNull();
  });

  it("keeps protected nodes when the Backspace key deletes the selection", async () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "in-1",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: { __protected: true, title: "Input" },
            },
            {
              id: "log-a",
              type: "debug.log",
              position: { x: 200, y: 0 },
              data: { message: "A", __pins: debugLogPins },
            },
          ],
          edges: [],
        }}
        focusedNodeId="in-1"
        onChange={onChange}
      />,
    );
    const pressBackspace = async () => {
      fireEvent.keyDown(document.body, { key: "Backspace", code: "Backspace" });
      fireEvent.keyUp(document.body, { key: "Backspace", code: "Backspace" });
      await act(async () => {});
    };
    await waitFor(() => {
      expect(
        container.querySelector('.react-flow__node.selected[data-id="in-1"]'),
      ).not.toBeNull();
    });
    fireEvent.pointerDown(getByTestId("graph-editor"));
    await pressBackspace();
    expect(container.querySelector('[data-id="in-1"]')).not.toBeNull();

    fireEvent.click(container.querySelector('[data-id="log-a"]')!);
    await pressBackspace();
    await waitFor(() => {
      expect(container.querySelector('[data-id="log-a"]')).toBeNull();
    });
    expect(container.querySelector('[data-id="in-1"]')).not.toBeNull();
    const last = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(last.nodes.map((node) => node.id)).toEqual(["in-1"]);
  });

  it("removes a wired node's links when the Backspace key deletes it", async () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />,
    );
    fireEvent.pointerDown(getByTestId("graph-editor"));
    fireEvent.click(container.querySelector('.react-flow__node[data-id="log-b"]')!);
    fireEvent.keyDown(document.body, { key: "Backspace", code: "Backspace" });
    fireEvent.keyUp(document.body, { key: "Backspace", code: "Backspace" });
    await act(async () => {});
    await waitFor(() => {
      expect(container.querySelector('[data-id="log-b"]')).toBeNull();
    });
    const last = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(last.nodes.map((node) => node.id)).toEqual(["log-a", "log-c"]);
    expect(last.edges.map((edge) => edge.id)).toEqual([
      "e:log-a:execOut:log-c:execIn",
    ]);
  });

  it.each([["Control", "ControlLeft"], ["Shift", "ShiftLeft"]])("adds a node tapped with %s held to the selection, or takes it out", (key, code) => {
    const { container } = render(<GraphEditor initialGraph={graphWithWiredPins()} />);
    const tap = (id: string) => {
      const node = container.querySelector(`.react-flow__node[data-id="${id}"]`)!;
      fireEvent.pointerDown(node, { button: 0, isPrimary: true, shiftKey: key === "Shift" });
      fireEvent.pointerUp(node, { button: 0, isPrimary: true, shiftKey: key === "Shift" });
      fireEvent.click(node);
    };
    const selected = () => [...container.querySelectorAll(".react-flow__node.selected")].map((node) => node.getAttribute("data-id"));
    tap("log-a");
    fireEvent.keyDown(document.body, { key, code });
    tap("log-b");
    expect(selected()).toEqual(["log-a", "log-b"]);
    tap("log-a");
    expect(selected()).toEqual(["log-b"]);
    fireEvent.keyUp(document.body, { key, code });
    tap("log-c");
    expect(selected()).toEqual(["log-c"]);
  });

  it("pastes each copied wire once under Strict Mode", () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <StrictMode>
        <GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />
      </StrictMode>,
    );
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(container.querySelector('.react-flow__node[data-id="log-a"]')!);
    fireEvent.click(container.querySelector('.react-flow__node[data-id="log-b"]')!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(getByTestId("graph-copy"));
    fireEvent.click(getByTestId("graph-paste"));
    const last = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(last.nodes).toHaveLength(5);
    expect(last.edges).toHaveLength(3);
  });

  it("gives every paste fresh node ids and its own offset", () => {
    const onChange = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "log-a",
                type: "debug.log",
                position: { x: 0, y: 0 },
                data: { message: "A", __pins: debugLogPins },
              },
            ],
            edges: [],
          }}
          onChange={onChange}
        />,
      );
      fireEvent.click(container.querySelector('[data-id="log-a"]')!);
      fireEvent.click(getByTestId("graph-copy"));
      fireEvent.click(getByTestId("graph-paste"));
      fireEvent.click(getByTestId("graph-paste"));
      const last = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
      expect(new Set(last.nodes.map((node) => node.id)).size).toBe(3);
      expect(last.nodes.map((node) => node.position)).toEqual([
        { x: 0, y: 0 },
        { x: 40, y: 40 },
        { x: 80, y: 80 },
      ]);
    } finally {
      now.mockRestore();
    }
  });

  it("duplicates the selection from the toolbar in one change and leaves the clipboard alone", () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(<GraphEditor initialGraph={graphWithWiredPins()} onChange={onChange} />);
    expect(getByTestId("graph-duplicate").hasAttribute("disabled")).toBe(true);
    expect(getByTestId("graph-paste").hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(container.querySelector('.react-flow__node[data-id="log-a"]')!);
    fireEvent.click(container.querySelector('.react-flow__node[data-id="log-b"]')!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    onChange.mockClear();
    fireEvent.click(getByTestId("graph-duplicate"));
    expect(onChange).toHaveBeenCalledTimes(1);
    const last = onChange.mock.calls[0]![0] as GraphDocument;
    // The two nodes and the wire between them are copied.
    expect(last.nodes).toHaveLength(5);
    expect(last.edges).toHaveLength(3);
    expect(getByTestId("graph-paste").hasAttribute("disabled")).toBe(true);
  });

  it("deletes the selection with Backspace only in the graph last pressed", async () => {
    const onChange = vi.fn();
    const { container, getByTestId, getByRole } = render(
      <>
        <button type="button">Outliner row</button>
        <GraphEditor
          initialGraph={{
            nodes: [
              { id: "in-1", type: "flow.function.input", position: { x: 0, y: 0 }, data: { __protected: true, title: "Input" } },
              { id: "log-a", type: "debug.log", position: { x: 200, y: 0 }, data: { message: "A", __pins: debugLogPins } },
            ],
            edges: [],
          }}
          focusedNodeId="log-a"
          onChange={onChange}
        />
      </>,
    );
    await waitFor(() => {
      expect(container.querySelector('.react-flow__node.selected[data-id="log-a"]')).not.toBeNull();
    });
    const outside = getByRole("button", { name: "Outliner row" });

    fireEvent.keyDown(document.body, { key: "Backspace" });
    fireEvent.pointerDown(getByTestId("graph-editor"));
    fireEvent.pointerDown(outside);
    fireEvent.keyDown(outside, { key: "Backspace" });
    // Let any asynchronous canvas deletion settle before asserting none ran.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.pointerDown(getByTestId("graph-editor"));
    fireEvent.keyDown(document.body, { key: "Backspace" });
    const emitted = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(emitted.nodes.map((node) => node.id)).toEqual(["in-1"]);
  });

  it("stamps XYFlow node.dragHandle from nodeDragHandle", async () => {
    function ProbeNode({ dragHandle }: { dragHandle?: string }) {
      return <div data-testid="xyflow-drag-handle">{dragHandle ?? ""}</div>;
    }
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "m1",
              type: "marker",
              position: { x: 0, y: 0 },
              data: { title: "M" },
            },
          ],
          edges: [],
        }}
        nodeTypes={{ marker: ProbeNode }}
        nodeDragHandle=".bt-node-drag-handle"
      />,
    );
    await waitFor(() => {
      expect(getByTestId("xyflow-drag-handle").textContent).toBe(
        ".bt-node-drag-handle",
      );
    });
  });

  it("renders a host-provided node type", async () => {
    function MarkerNode() {
      return <div data-testid="custom-marker-node">Marker</div>;
    }
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "m1",
              type: "marker",
              position: { x: 0, y: 0 },
              data: { title: "M" },
            },
          ],
          edges: [],
        }}
        nodeTypes={{ marker: MarkerNode }}
      />,
    );
    await waitFor(() => {
      expect(getByTestId("custom-marker-node").textContent).toBe("Marker");
    });
  });

  it("honors nodesDraggable=false while still allowing selection", () => {
    const { getByTestId } = render(
      <GraphEditor initialGraph={graphWithPins()} nodesDraggable={false} />,
    );
    expect(getByTestId("graph-editor").getAttribute("data-nodes-draggable")).toBe(
      "false",
    );
  });

  it("renders toolbarExtra after Format, behind a separator, in the top-right island", () => {
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        toolbarExtra={<button type="button" data-testid="graph-relayout">Re-layout</button>}
      />,
    );
    const island = getByTestId("graph-toolbar");
    const extra = getByTestId("graph-relayout");
    expect(island.contains(extra)).toBe(true);
    const items = [...island.children];
    const holder = items.findIndex((item) => item.contains(extra));
    expect(holder).toBe(items.length - 1);
    expect(items[holder - 1]?.getAttribute("data-slot")).toBe("separator");
    expect(items[holder - 2]?.getAttribute("data-testid")).toBe("graph-format");
  });

  it("renders behaviour-tree attached decorator rows", async () => {
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "root",
              type: "bt.node",
              position: { x: 0, y: 0 },
              data: {
                title: "Selector",
                kind: "selector",
                classId: "bt.composite.selector",
                sortIndex: 0,
                decorators: [
                  {
                    id: "dec-1",
                    classId: "bt.decorator.blackboardIsSet",
                    title: "Blackboard Is Set",
                  },
                ],
                services: [],
              },
            },
          ],
          edges: [],
        }}
        nodeTypes={treeNodeTypes}
        nodesDraggable={false}
      />,
    );
    await waitFor(() => {
      expect(getByTestId("bt-node-root")).toBeTruthy();
      expect(getByTestId("bt-decorator-dec-1").textContent).toContain(
        "Blackboard Is Set",
      );
    });
  });

  it("shows tree pin glyphs, drag handle, priority badge, and attachment roles", async () => {
    const { getByTestId, container } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "root",
              type: "bt.node",
              position: { x: 0, y: 0 },
              data: {
                title: "Selector",
                kind: "selector",
                classId: "bt.composite.selector",
                sortIndex: 0,
                __protected: true,
                decorators: [
                  {
                    id: "dec-1",
                    classId: "bt.decorator.loop",
                    title: "Loop",
                  },
                ],
                services: [
                  {
                    id: "svc-1",
                    classId: "bt.service.tick",
                    title: "Tick",
                  },
                ],
              },
            },
            {
              id: "task",
              type: "bt.node",
              position: { x: 0, y: 180 },
              data: {
                title: "Wait",
                kind: "task",
                classId: "bt.task.wait",
                sortIndex: 1,
              },
            },
          ],
          edges: [],
        }}
        nodeTypes={treeNodeTypes}
        nodeDragHandle=".bt-node-drag-handle"
        runTrace={{
          subscribe: () => () => {},
          value: () => undefined,
          status: (nodeId) => ({ root: "running", task: "success" })[nodeId],
        }}
      />,
    );
    await waitFor(() => {
      expect(getByTestId("bt-node-root")).toBeTruthy();
    });
    expect(container.querySelector('[data-id="root"] [data-node-role="bt-root"]')).not.toBeNull();
    expect(container.querySelector('[data-id="task"] [data-node-role="bt-task"]')).not.toBeNull();
    expect(
      container.querySelector('[data-id="task"] [data-node-role="bt-task"]')?.className,
    ).toMatch(/\bw-56\b/);
    expect(getByTestId("bt-node-root").className).toContain("bt-node-drag-handle");
    expect(getByTestId("bt-decorator-dec-1").className).toContain("nodrag");
    expect(getByTestId("bt-service-svc-1").className).toContain("nodrag");
    expect(getByTestId("bt-decorator-dec-1").textContent).toMatch(/Decorator/);
    expect(getByTestId("bt-service-svc-1").textContent).toMatch(/Service/);
    expect(getByTestId("bt-sort-root").textContent).toBe("0");
    expect(getByTestId("bt-node-root").getAttribute("data-bt-state")).toBe("running");
    expect(getByTestId("bt-node-task").getAttribute("data-bt-state")).toBe("success");
    expect(
      container.querySelector(
        '[data-id="root"] [data-handleid="children"][data-pin-type="exec"] [data-pin-connected]',
      ),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-id="root"] [data-handleid="parent"]'),
    ).toBeNull();
    expect(
      container.querySelector(
        '[data-id="task"] [data-handleid="parent"][data-pin-type="exec"] [data-pin-connected]',
      ),
    ).not.toBeNull();
  });

  it("marks only the wired behaviour tree pins as connected", async () => {
    const treeNode = (id: string, kind: string, y: number) => ({
      id,
      type: "bt.node",
      position: { x: 0, y },
      data: { title: id, kind, classId: `bt.${kind}`, sortIndex: 0 },
    });
    const { container } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            treeNode("root", "selector", 0),
            treeNode("wired", "task", 180),
            treeNode("loose", "task", 360),
          ],
          edges: [
            {
              id: "root-wired",
              source: "root",
              target: "wired",
              sourceHandle: "children",
              targetHandle: "parent",
            },
          ],
        }}
        nodeTypes={treeNodeTypes}
      />,
    );
    const connected = (node: string, handle: string) =>
      container
        .querySelector(`[data-id="${node}"] [data-handleid="${handle}"] [data-pin-connected]`)
        ?.getAttribute("data-pin-connected");
    await waitFor(() => expect(connected("root", "children")).toBe("true"));
    expect(connected("wired", "parent")).toBe("true");
    // A wire into one node does not light the same-named pin on another.
    expect(connected("loose", "parent")).toBe("false");
  });

  it("tap-connects behaviour tree parent and children handles", async () => {
    const onChange = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "root",
              type: "bt.node",
              position: { x: 0, y: 0 },
              data: {
                title: "Selector",
                kind: "selector",
                classId: "bt.composite.selector",
                __pins: [
                  {
                    id: "parent",
                    name: "parent",
                    kind: "exec",
                    direction: "in",
                    type: { kind: "exec" },
                  },
                  {
                    id: "children",
                    name: "children",
                    kind: "exec",
                    direction: "out",
                    type: { kind: "exec" },
                  },
                ],
              },
            },
            {
              id: "task",
              type: "bt.node",
              position: { x: 0, y: 180 },
              data: {
                title: "Wait",
                kind: "task",
                classId: "bt.task.wait",
                __pins: [
                  {
                    id: "parent",
                    name: "parent",
                    kind: "exec",
                    direction: "in",
                    type: { kind: "exec" },
                  },
                ],
              },
            },
          ],
          edges: [],
        }}
        nodeTypes={treeNodeTypes}
        onChange={onChange}
        replaceIncomingOnConnect
      />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-id="root"] [data-handleid="children"]'),
      ).not.toBeNull();
    });
    fireEvent.click(
      container.querySelector('[data-id="root"] [data-handleid="children"]')!,
    );
    fireEvent.click(
      container.querySelector('[data-id="task"] [data-handleid="parent"]')!,
    );
    expect(onChange).toHaveBeenCalled();
    const lastGraph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    expect(lastGraph.edges[0]).toMatchObject({
      source: "root",
      target: "task",
      sourceHandle: "children",
      targetHandle: "parent",
    });
  });

  it("cancels a pin tap plus empty pane in add-node mode", async () => {
    const { container, queryByTestId } = renderTapToConnect(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "root",
              type: "bt.node",
              position: { x: 0, y: 0 },
              data: {
                title: "Selector",
                kind: "selector",
                classId: "bt.composite.selector",
                __pins: [
                  {
                    id: "children",
                    name: "children",
                    kind: "exec",
                    direction: "out",
                    type: { kind: "exec" },
                  },
                ],
              },
            },
          ],
          edges: [],
        }}
        nodeTypes={treeNodeTypes}
        connectEndMode="add-node"
        paletteNodes={[
          {
            id: "bt.task.wait",
            title: "Wait",
            category: "Tasks",
            nodeType: "bt.node",
          },
        ]}
      />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-id="root"] [data-handleid="children"]'),
      ).not.toBeNull();
    });
    fireEvent.click(
      container.querySelector('[data-id="root"] [data-handleid="children"]')!,
    );
    fireEvent.click(container.querySelector(".react-flow__pane")!);
    expect(queryByTestId("node-palette")).toBeNull();
  });

  it("does not open Add Node from a pin tap plus empty pane in default mode", async () => {
    const { container, queryByTestId } = renderTapToConnect(
      <GraphEditor
        initialGraph={graphWithPins()}
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
      />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-handleid="execOut"]'),
      ).not.toBeNull();
    });
    fireEvent.click(container.querySelector('[data-handleid="execOut"]')!);
    fireEvent.click(container.querySelector(".react-flow__pane")!);
    expect(queryByTestId("node-palette")).toBeNull();
  });

  it("hides Break Links and Format when listed in hiddenToolbarActions", () => {
    const { queryByTestId, getByTestId } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        hiddenToolbarActions={["breakLinks", "format"]}
      />,
    );
    expect(queryByTestId("graph-break-links")).toBeNull();
    expect(queryByTestId("graph-format")).toBeNull();
    expect(getByTestId("graph-delete")).toBeTruthy();
  });

  it("hides Copy and Paste when listed in hiddenToolbarActions", () => {
    const { queryByTestId } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        hiddenToolbarActions={["copy", "paste"]}
      />,
    );
    expect(queryByTestId("graph-copy")).toBeNull();
    expect(queryByTestId("graph-paste")).toBeNull();
    // Duplicate is a copy and a paste, so it goes with them.
    expect(queryByTestId("graph-duplicate")).toBeNull();
  });

  it("hides Duplicate alone when listed in hiddenToolbarActions", () => {
    const { queryByTestId, getByTestId } = render(
      <GraphEditor initialGraph={graphWithPins()} hiddenToolbarActions={["duplicate"]} />,
    );
    expect(queryByTestId("graph-duplicate")).toBeNull();
    expect(getByTestId("graph-copy")).toBeTruthy();
    expect(getByTestId("graph-paste")).toBeTruthy();
  });

  it("opens host actions from a custom event node context menu", () => {
    const rename = vi.fn();
    const { getByText, getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [{ id: "event", type: "flow.event.custom", position: { x: 0, y: 0 }, data: { title: "Event On Hit", __pins: [] } }],
          edges: [],
        }}
        contextMenuItemsForNode={(id) => [{ id: "rename", label: "Rename Event", testId: "rename-event", onSelect: () => rename(id) }]}
      />,
    );
    fireEvent.contextMenu(getByText("Event On Hit"));
    fireEvent.click(getByTestId("rename-event"));
    expect(rename).toHaveBeenCalledWith("event");
  });

  it("shows each node's kind icon before its title instead of corner markers", () => {
    const node = (id: string, type: string, y: number, data: Record<string, unknown>) => ({
      id,
      type,
      position: { x: 0, y },
      data: { __pins: [], ...data },
    });
    const { container } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            node("native", "flow.event.beginPlay", 0, { title: "Event Begin Play" }),
            node("custom", "flow.event.custom", 200, { title: "Event On Hit" }),
            node("delay", "timers.delay", 400, { title: "Delay", __category: "timers", __latent: true }),
            node("async", "debug.executeScript", 600, { title: "Execute Script", __category: "debug", async: true }),
            node("iface", "interface.call", 800, { title: "Call Interface Hit", __category: "interface" }),
            node("entry", "flow.function.input", 1000, { title: "Fire", __category: "flow", __pure: true, __interface: true }),
            node("call", "flow.event.call", 1200, { title: "Call Jump", __category: "flow" }),
            node("add", "math.add", 1400, { title: "Add", __category: "math", __pure: true }),
          ],
          edges: [],
        }}
      />,
    );
    const titleIcon = (id: string) =>
      container.querySelector(`[data-id="${id}"] [data-node-title] > [role="img"]:first-child`)?.getAttribute("aria-label");
    expect(titleIcon("native")).toBe("Event");
    expect(titleIcon("custom")).toBe("Event");
    expect(titleIcon("delay")).toBe("Latent Function");
    expect(titleIcon("async")).toBe("Latent Function");
    expect(titleIcon("iface")).toBe("Interface Function");
    expect(titleIcon("entry")).toBe("Interface Function");
    expect(titleIcon("call")).toBe("Call Event");
    expect(titleIcon("add")).toBe("Pure Function");
    // An async Execute Script waits like a latent call but keeps the Debug header colour.
    expect(container.querySelector('[data-id="async"] [data-node-role]')?.getAttribute("data-node-role")).toBe("debug");
    // The title-bar icon is the only one: no corner marker repeats it.
    for (const id of ["native", "delay", "iface"]) {
      expect(container.querySelectorAll(`[data-id="${id}"] [role="img"]`)).toHaveLength(1);
    }
  });

  it("opens a long-press menu on a behaviour-tree node", async () => {
    const wrap = vi.fn();
    const { getByTestId } = render(
      <GraphEditor
        initialGraph={{
          nodes: [
            {
              id: "root",
              type: "bt.node",
              position: { x: 0, y: 0 },
              data: {
                title: "Selector",
                kind: "selector",
                classId: "bt.composite.selector",
              },
            },
          ],
          edges: [],
        }}
        nodeTypes={treeNodeTypes}
        contextMenuItemsForNode={() => [
          {
            id: "wrap",
            label: "Wrap in Sequence",
            testId: "bt-menu-wrap",
            onSelect: wrap,
          },
        ]}
      />,
    );
    await waitFor(() => {
      expect(getByTestId("bt-node-root")).toBeTruthy();
    });
    fireEvent.contextMenu(getByTestId("bt-node-root"));
    fireEvent.click(getByTestId("bt-menu-wrap"));
    expect(wrap).toHaveBeenCalled();
  });

  it("opens Add Node from an empty-pane right-click with a node selected, leaving the selection and node menu alone", async () => {
    const nodeItems = vi.fn(() => [{ id: "wrap", label: "Wrap in Sequence", testId: "bt-menu-wrap", onSelect: () => undefined }]);
    const graph: GraphDocument = {
      nodes: [
        {
          id: "root",
          type: "bt.node",
          position: { x: 0, y: 0 },
          data: { title: "Selector", kind: "selector", classId: "bt.composite.selector" },
        },
      ],
      edges: [],
    };
    const { container, queryByTestId, rerender } = render(
      <GraphEditor
        initialGraph={graph}
        nodeTypes={treeNodeTypes}
        focusedNodeId="root"
        paletteNodes={pinDragPalette}
        contextMenuItemsForNode={nodeItems}
      />,
    );
    await waitFor(() => {
      expect(queryByTestId("bt-node-root")).toBeTruthy();
    });
    const selected = () => [...container.querySelectorAll(".react-flow__node.selected")].map((node) => node.getAttribute("data-id"));
    expect(selected()).toEqual(["root"]);
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.contextMenu(pane!, { clientX: 200, clientY: 150 });
    expect(queryByTestId("node-palette")).not.toBeNull();
    expect(queryByTestId("bt-menu-wrap")).toBeNull();
    expect(nodeItems).not.toHaveBeenCalled();
    expect(selected()).toEqual(["root"]);

    // Read-only: an empty-pane right-click still opens nothing.
    fireEvent.keyDown(screen.getByTestId("node-palette-search"), { key: "Escape" });
    rerender(
      <GraphEditor
        initialGraph={graph}
        nodeTypes={treeNodeTypes}
        focusedNodeId="root"
        paletteNodes={pinDragPalette}
        contextMenuItemsForNode={nodeItems}
        readOnly
      />,
    );
    fireEvent.contextMenu(pane!, { clientX: 200, clientY: 150 });
    expect(queryByTestId("node-palette")).toBeNull();
    expect(queryByTestId("bt-menu-wrap")).toBeNull();
    expect(nodeItems).not.toHaveBeenCalled();
  });

  it("selects a node added from the palette after the pane click cleared selection", async () => {
    const onSelectionChange = vi.fn();
    const { container, getByText } = render(
      <GraphEditor
        initialGraph={graphWithPins()}
        focusedNodeId="log-a"
        paletteNodes={[{ id: "debug.log", title: "Log", category: "Debug" }]}
        onSelectionChange={onSelectionChange}
      />,
    );
    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
    });
    onSelectionChange.mockClear();
    openPalette(container);
    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith([]);
    });
    fireEvent.click(getByText("Log"));
    await waitFor(() => {
      const last = onSelectionChange.mock.calls.at(-1)?.[0] as string[] | undefined;
      expect(last).toHaveLength(1);
      expect(last?.[0]).toMatch(/^debug\.log-/);
    });
  });

  it("uses PaletteNode.nodeType when adding from the palette", async () => {
    const onChange = vi.fn();
    const { container, getByTestId } = render(
      <GraphEditor
        initialGraph={{ nodes: [], edges: [] }}
        nodeTypes={treeNodeTypes}
        paletteNodes={[
          {
            id: "bt.task.wait",
            title: "Wait",
            category: "Tasks",
            nodeType: "bt.node",
            defaultData: { title: "Wait", classId: "bt.task.wait", kind: "task" },
          },
        ]}
        onChange={onChange}
      />,
    );
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.click(pane!);
    fireEvent.click(pane!);
    fireEvent.click(getByTestId("node-palette-item-bt.task.wait"));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });
    const graph = onChange.mock.calls.at(-1)?.[0] as {
      nodes: Array<{ type?: string }>;
    };
    expect(graph.nodes[0]?.type).toBe("bt.node");
  });

  it("exposes a canvas drop api for client-to-flow conversion", async () => {
    const onCanvasApi = vi.fn();
    const { getByTestId } = render(
      <GraphEditor initialGraph={singleLogGraph()} onCanvasApi={onCanvasApi} />,
    );
    await waitFor(() => {
      expect(onCanvasApi).toHaveBeenCalled();
    });
    const api = onCanvasApi.mock.calls.at(-1)?.[0] as {
      containsClientPoint: (x: number, y: number) => boolean;
      clientToFlow: (x: number, y: number) => { x: number; y: number };
    } | null;
    expect(api).toBeTruthy();
    const editor = getByTestId("graph-editor");
    editor.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 20,
        right: 210,
        bottom: 220,
        width: 200,
        height: 200,
        x: 10,
        y: 20,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    expect(api?.containsClientPoint(15, 25)).toBe(true);
    expect(api?.containsClientPoint(0, 0)).toBe(false);
    // A drop over chrome drawn on the canvas would spawn hidden under it.
    getByTestId("graph-toolbar").getBoundingClientRect = () =>
      ({ left: 80, top: 28, right: 140, bottom: 60 }) as DOMRect;
    getByTestId("graph-viewport-controls").getBoundingClientRect = () =>
      ({ left: 18, top: 120, right: 50, bottom: 212 }) as DOMRect;
    expect(api?.containsClientPoint(100, 40)).toBe(false);
    expect(api?.containsClientPoint(30, 200)).toBe(false);
    expect(api?.containsClientPoint(100, 100)).toBe(true);
    expect(api?.clientToFlow(15, 25)).toEqual(
      expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
    );
  });

  it("renders GraphEdge.type through custom edgeTypes", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      function BadgeEdge() {
        return <div data-testid="custom-anim-edge" />;
      }
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({
        ...edge,
        type: "animTransition",
      }));
      const { findAllByTestId } = render(
        <GraphEditor
          initialGraph={graph}
          edgeTypes={{ animTransition: BadgeEdge }}
          defaultEdgeOptions={{ type: "animTransition" }}
        />,
      );
      expect((await findAllByTestId("custom-anim-edge")).length).toBeGreaterThan(
        0,
      );
    } finally {
      restoreLayout();
    }
  });

  it("reports edge double-clicks and selected edge ids", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onEdgeDoubleClick = vi.fn();
      const onEdgeSelectionChange = vi.fn();
      const { container } = render(
        <GraphEditor
          initialGraph={graphWithWiredPins()}
          onEdgeDoubleClick={onEdgeDoubleClick}
          onEdgeSelectionChange={onEdgeSelectionChange}
        />,
      );
      const edge = await waitFor(() => {
        const found = container.querySelector(".react-flow__edge");
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(edge);
      await waitFor(() => {
        expect(onEdgeSelectionChange).toHaveBeenCalled();
      });
      fireEvent.doubleClick(edge);
      expect(onEdgeDoubleClick).toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  it("pans the canvas when a drag starts on a wire", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container } = render(<GraphEditor initialGraph={graphWithWiredPins()} />);
      const wire = await waitFor(() => {
        const found = container.querySelector(".react-flow__edge-interaction");
        expect(found).not.toBeNull();
        return found!;
      });
      const viewport = container.querySelector<HTMLElement>(".react-flow__viewport")!;
      const before = viewport.style.transform;
      // d3-zoom follows the drag on `event.view`, which jsdom leaves null.
      const mouse = (type: string, target: EventTarget, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
        Object.defineProperty(event, "view", { value: window });
        fireEvent(target as Element, event);
      };
      mouse("mousedown", wire, 100, 100);
      mouse("mousemove", window, 160, 130);
      mouse("mouseup", window, 160, 130);
      expect(viewport.style.transform).not.toBe(before);
      // The click that ends the drag does not select the wire it started on.
      mouse("click", wire, 160, 130);
      expect(wire.closest(".react-flow__edge")!.classList.contains("selected")).toBe(false);
      // d3 drops its post-drag click blocker on the next task.
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      restoreLayout();
    }
  });

  it("deselects nodes when an animation transition badge is clicked", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onSelectionChange = vi.fn();
      const onEdgeSelectionChange = vi.fn();
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({
        ...edge,
        type: "animTransition",
      }));
      const { container } = render(
        <GraphEditor
          initialGraph={graph}
          edgeTypes={animGraphEdgeTypes}
          defaultEdgeOptions={{ type: "animTransition" }}
          onSelectionChange={onSelectionChange}
          onEdgeSelectionChange={onEdgeSelectionChange}
        />,
      );
      fireEvent.click(
        container.querySelector('.react-flow__node[data-id="log-a"]')!,
      );
      await waitFor(() => {
        expect(onSelectionChange).toHaveBeenCalledWith(["log-a"]);
      });
      const badge = await waitFor(() => {
        const found = container.querySelector(
          '[data-testid="anim-transition-badge-e:log-a:execOut:log-b:execIn"]',
        );
        expect(found).not.toBeNull();
        return found!;
      });
      onSelectionChange.mockClear();
      onEdgeSelectionChange.mockClear();
      fireEvent.click(badge);
      await waitFor(() => {
        expect(onEdgeSelectionChange).toHaveBeenCalledWith([
          "e:log-a:execOut:log-b:execIn",
        ]);
      });
      await waitFor(() => {
        expect(onSelectionChange).toHaveBeenCalledWith([]);
      });
      expect(
        container.querySelector('.react-flow__node[data-id="log-a"]')
          ?.className,
      ).not.toMatch(/selected/);
    } finally {
      restoreLayout();
    }
  });

  it("opens a transition when the animation badge is double-clicked, not when it is clicked", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onEdgeDoubleClick = vi.fn();
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({
        ...edge,
        type: "animTransition",
      }));
      const { container } = render(
        <GraphEditor
          initialGraph={graph}
          edgeTypes={animGraphEdgeTypes}
          defaultEdgeOptions={{ type: "animTransition" }}
          onEdgeDoubleClick={onEdgeDoubleClick}
        />,
      );
      const badge = await waitFor(() => {
        const found = container.querySelector(
          '[data-testid="anim-transition-badge-e:log-a:execOut:log-b:execIn"]',
        );
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(badge);
      expect(onEdgeDoubleClick).not.toHaveBeenCalled();
      fireEvent.doubleClick(badge);
      expect(onEdgeDoubleClick).toHaveBeenCalledExactlyOnceWith("e:log-a:execOut:log-b:execIn", expect.anything());
      expect(badge.getAttribute("aria-label")).toBe("Select Transition");
    } finally {
      restoreLayout();
    }
  });

  it("dims a disabled node", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "exit-state",
                type: "anim.rule.exitState",
                position: { x: 0, y: 0 },
                data: { title: "Exit State", __disabled: true, __pins: [] },
              },
            ],
            edges: [],
          }}
        />,
      );
      await waitFor(() => {
        expect(
          container.querySelector('[data-disabled="true"]'),
        ).not.toBeNull();
      });
    } finally {
      restoreLayout();
    }
  });

  it("clears edge selection when the pane is clicked", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onEdgeSelectionChange = vi.fn();
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({
        ...edge,
        type: "animTransition",
      }));
      const { container } = render(
        <GraphEditor
          initialGraph={graph}
          edgeTypes={animGraphEdgeTypes}
          onEdgeSelectionChange={onEdgeSelectionChange}
        />,
      );
      const badge = await waitFor(() => {
        const found = container.querySelector(
          '[data-testid="anim-transition-badge-e:log-a:execOut:log-b:execIn"]',
        );
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(badge);
      await waitFor(() => {
        expect(onEdgeSelectionChange).toHaveBeenCalledWith([
          "e:log-a:execOut:log-b:execIn",
        ]);
      });
      onEdgeSelectionChange.mockClear();
      fireEvent.click(container.querySelector(".react-flow__pane")!);
      await waitFor(() => {
        expect(onEdgeSelectionChange).toHaveBeenCalledWith([]);
      });
    } finally {
      restoreLayout();
    }
  });

  describe("selection that replaces the node selection", () => {
    const transitionGraph = () => {
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({ ...edge, type: "animTransition" }));
      return graph;
    };
    const selectTransition = async (container: HTMLElement) => {
      const badge = await waitFor(() => {
        const found = container.querySelector(
          '[data-testid="anim-transition-badge-e:log-a:execOut:log-b:execIn"]',
        );
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(badge);
    };

    it("clears a selected wire when a node is focused from search", async () => {
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const onEdgeSelectionChange = vi.fn();
        const graph = transitionGraph();
        const view = (focusedNodeId?: string) => (
          <GraphEditor
            initialGraph={graph}
            edgeTypes={animGraphEdgeTypes}
            focusedNodeId={focusedNodeId}
            onEdgeSelectionChange={onEdgeSelectionChange}
          />
        );
        const { container, rerender } = render(view());
        await selectTransition(container);
        await waitFor(() => {
          expect(onEdgeSelectionChange).toHaveBeenLastCalledWith([
            "e:log-a:execOut:log-b:execIn",
          ]);
        });
        rerender(view("log-c"));
        await waitFor(() => {
          expect(onEdgeSelectionChange).toHaveBeenLastCalledWith([]);
        });
      } finally {
        restoreLayout();
      }
    });

    it("pastes without leaving an earlier wire for Break Links", async () => {
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const onChange = vi.fn();
        const { container, getByTestId } = render(
          <GraphEditor
            initialGraph={transitionGraph()}
            edgeTypes={animGraphEdgeTypes}
            onChange={onChange}
          />,
        );
        fireEvent.click(container.querySelector('.react-flow__node[data-id="log-c"]')!);
        fireEvent.click(getByTestId("graph-copy"));
        await selectTransition(container);
        fireEvent.click(getByTestId("graph-paste"));
        expect(getByTestId("graph-break-links")).toHaveProperty("disabled", true);
        const last = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
        expect(last.edges).toHaveLength(2);
      } finally {
        restoreLayout();
      }
    });

    it("selects wires on a read-only canvas without editing it", async () => {
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const onChange = vi.fn();
        const onEdgeSelectionChange = vi.fn();
        const { container } = render(
          <GraphEditor
            initialGraph={transitionGraph()}
            edgeTypes={animGraphEdgeTypes}
            readOnly
            onChange={onChange}
            onEdgeSelectionChange={onEdgeSelectionChange}
          />,
        );
        await selectTransition(container);
        await waitFor(() => {
          expect(onEdgeSelectionChange).toHaveBeenLastCalledWith([
            "e:log-a:execOut:log-b:execIn",
          ]);
        });
        expect(onChange).not.toHaveBeenCalled();
      } finally {
        restoreLayout();
      }
    });

    it("selects the host's wire in place of the node selection, and a canvas click still clears it", async () => {
      const restoreLayout = stubMeasuredGraphLayout();
      try {
        const onEdgeSelectionChange = vi.fn();
        const view = (selectedEdgeId?: string) => (
          <GraphEditor
            initialGraph={transitionGraph()}
            edgeTypes={animGraphEdgeTypes}
            selectedEdgeId={selectedEdgeId}
            onEdgeSelectionChange={onEdgeSelectionChange}
          />
        );
        const { container, rerender } = render(view());
        const node = () => container.querySelector('.react-flow__node[data-id="log-a"]')!;
        const wire = () => container.querySelector('.react-flow__edge[data-id="e:log-a:execOut:log-b:execIn"]');
        await waitFor(() => expect(wire()).not.toBeNull());
        fireEvent.click(node());
        await waitFor(() => expect(node().className).toMatch(/selected/));
        rerender(view("e:log-a:execOut:log-b:execIn"));
        await waitFor(() => expect(wire()!.classList.contains("selected")).toBe(true));
        expect(node().className).not.toMatch(/selected/);
        await waitFor(() => {
          expect(onEdgeSelectionChange).toHaveBeenLastCalledWith(["e:log-a:execOut:log-b:execIn"]);
        });
        // The host has not heard of the click yet when the canvas re-renders; its stale choice must not reselect the wire.
        fireEvent.click(container.querySelector(".react-flow__pane")!);
        await waitFor(() => expect(onEdgeSelectionChange).toHaveBeenLastCalledWith([]));
        expect(wire()!.classList.contains("selected")).toBe(false);
      } finally {
        restoreLayout();
      }
    });
  });

  it("gives a transition wire a hit band of one width on screen at every zoom", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const graph = graphWithWiredPins();
      graph.edges = graph.edges.map((edge) => ({ ...edge, type: "animTransitionBoth" }));
      const { container } = render(
        <GraphEditor initialGraph={graph} edgeTypes={animGraphEdgeTypes} defaultZoom={0.5} />,
      );
      const hit = await waitFor(() => {
        const found = container.querySelector<SVGPathElement>('[data-testid="anim-transition-hit-e:log-a:execOut:log-b:execIn"]');
        expect(found).not.toBeNull();
        return found!;
      });
      // The stylesheet divides the band's screen width by this zoom.
      await waitFor(() => expect(hit.style.getPropertyValue("--anim-transition-zoom")).toBe("0.5"));
      const edge = hit.closest(".react-flow__edge")!;
      // Both arrowheads are the wire's own marker, so they follow its selection colour.
      const path = edge.querySelector(".react-flow__edge-path")!;
      const marker = edge.querySelector("marker.anim-transition-arrow")!;
      expect(path.getAttribute("marker-end")).toBe(`url(#${marker.id})`);
      expect(path.getAttribute("marker-start")).toBe(`url(#${marker.id})`);
    } finally {
      restoreLayout();
    }
  });
});

describe("Particle Graph canvas", () => {
  const particlePin = (direction: "in" | "out") => ({
    id: "particle",
    name: "Particle",
    kind: "data" as const,
    direction,
    type: { kind: "particle" },
  });
  const colorPin = (id: string, direction: "in" | "out") => ({
    id,
    name: "Color",
    kind: "data" as const,
    direction,
    type: { kind: "color" },
  });
  const updateColorPins = [particlePin("in"), colorPin("color", "in"), particlePin("out")];

  it("matches palette chips to stage headers and draws a heavy particle spine", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container, getByTestId } = render(
        <GraphEditor
          initialGraph={{
            nodes: [
              {
                id: "create",
                type: "create.particle",
                position: { x: 0, y: 0 },
                data: {
                  __nodeType: "create.particle",
                  __category: "Emitter",
                  __particleRole: "create",
                  title: "Create Particle",
                  __pins: [particlePin("out")],
                },
              },
              {
                id: "tint",
                type: "input.color",
                position: { x: 0, y: 240 },
                data: {
                  __nodeType: "input.color",
                  __category: "Constants",
                  __particleRole: "input",
                  title: "Color",
                  __pins: [colorPin("value", "out")],
                },
              },
              {
                id: "update",
                type: "update.color",
                position: { x: 320, y: 0 },
                data: {
                  __nodeType: "update.color",
                  __category: "Update",
                  __particleRole: "update",
                  title: "Update Color",
                  __pins: updateColorPins,
                },
              },
            ],
            edges: [
              { id: "spine", source: "create", target: "update", sourceHandle: "particle", targetHandle: "particle" },
              { id: "tint-wire", source: "tint", target: "update", sourceHandle: "value", targetHandle: "color" },
            ],
          }}
          paletteNodes={[
            {
              id: "update.color",
              title: "Update Color",
              category: "Update",
              pins: updateColorPins,
              defaultData: { __particleRole: "update" },
            },
          ]}
        />,
      );
      const wire = (id: string) =>
        container.querySelector<SVGPathElement>(`[data-testid="rf__edge-${id}"] .react-flow__edge-path`);
      await waitFor(() => {
        expect(wire("spine")).not.toBeNull();
        expect(wire("tint-wire")).not.toBeNull();
      });
      expect(wire("spine")!.style.stroke).toBe("var(--pin-particle)");
      expect(wire("spine")!.style.strokeWidth).toBe("var(--graph-wire-exec, 5px)");
      expect(wire("tint-wire")!.style.stroke).toBe("var(--pin-color)");
      expect(wire("tint-wire")!.style.strokeWidth).toBe("var(--graph-wire-data, 4px)");

      const update = container.querySelector('.react-flow__node[data-id="update"]')!;
      const spinePin = update.querySelector('[data-pin-type="particle"] [data-pin-shape]') as HTMLElement;
      expect(spinePin.getAttribute("data-pin-shape")).toBe("circle");
      expect(spinePin.style.background).toBe("var(--pin-particle)");

      // Generic rules would draw the Update header in the function colour.
      const headerRole = update.querySelector("[data-node-role]")!.getAttribute("data-node-role");
      expect(headerRole).toBe("pure");
      fireEvent.click(getByTestId("graph-add-node"));
      const chip = getByTestId("node-palette-item-update.color").querySelector('[class*="bg-node-"]');
      expect(chip?.className).toContain(nodeRoleClass(headerRole as NodeVisualRole));
    } finally {
      restoreLayout();
    }
  });
});



it("edits a Tag pin through its hierarchy and serializes the numeric default", () => {
  const onChange = vi.fn();
  const graph: GraphDocument = { nodes: [{ id: "tag-node", type: "tags.make", position: { x: 0, y: 0 }, data: {
    __nodeType: "tags.make", title: "Make Tag", __pins: [{ id: "value", name: "Value", kind: "data", direction: "in", type: { kind: "tag" } }],
  } }], edges: [] };
  const { rerender } = render(<TagProvider entries={[{ id: 8, path: "State", parentId: 0 }]}>
    <GraphEditor initialGraph={graph} onChange={onChange} />
  </TagProvider>);
  fireEvent.click(screen.getByTestId("pin-tag-tag-node-value"));
  fireEvent.keyDown(screen.getByRole("tree", { name: "Tags" }), { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ nodes: [expect.objectContaining({
    data: expect.objectContaining({ "default:value": 8 }),
  })] }), expect.anything());
  expect(screen.getByTestId("pin-tag-tag-node-value").textContent).toContain("State");
  rerender(<EditorReadOnlyContext.Provider value={true}>
    <TagProvider entries={[{ id: 8, path: "State", parentId: 0 }]}>
      <GraphEditor initialGraph={graph} onChange={onChange} nodesDraggable />
    </TagProvider>
  </EditorReadOnlyContext.Provider>);
  expect(screen.getByTestId("pin-tag-tag-node-value").hasAttribute("disabled")).toBe(true);
});

it("edits a Palette Color pin with its palette's swatches and stores the reference, read only while the graph is", () => {
  const onChange = vi.fn();
  const palettes = [{ id: "brand", name: "Brand", swatches: [
    { id: "primary", name: "Primary", color: [1, 0, 0, 1] as [number, number, number, number] },
    { id: "accent", name: "Accent", color: [0, 1, 0, 1] as [number, number, number, number] },
  ] }];
  const graph: GraphDocument = { nodes: [{ id: "get", type: "colorPalettes.getColor", position: { x: 0, y: 0 }, data: {
    __nodeType: "colorPalettes.getColor", title: "Get Palette Color", "default:value": { paletteId: "brand", swatchId: "primary" },
    __pins: [{ id: "value", name: "Palette Color", kind: "data", direction: "in", type: { kind: "paletteColor" } }],
  } }], edges: [] };
  const editor = (readOnly: boolean) => <EditorReadOnlyContext.Provider value={readOnly}>
    <ColorPaletteProvider value={{ palettes, activePaletteId: "brand", setActivePaletteId: () => {} }}>
      <GraphEditor initialGraph={graph} onChange={onChange} />
    </ColorPaletteProvider>
  </EditorReadOnlyContext.Provider>;
  const { rerender } = render(editor(false));
  const swatch = screen.getByTestId("pin-default-get-value-color");
  expect(swatch.textContent).toContain("Primary");
  fireEvent.click(swatch);
  screen.getByTestId("search-item-accent").click();
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ nodes: [expect.objectContaining({
    data: expect.objectContaining({ "default:value": { paletteId: "brand", swatchId: "accent" } }),
  })] }), expect.anything());
  rerender(editor(true));
  expect(screen.getByTestId("pin-default-get-value-color").hasAttribute("disabled")).toBe(true);
});

it.each([
  [{ kind: "tag" }, "pin-tag-select-option:8", 8],
  [{ kind: "structRef", guid: "engine:TagContainer" }, "pin-tags-select-option:8", { Tags: [8] }],
])("edits Select by Tag wildcard defaults after resolving %j", (type, pickerId, expected) => {
  const onChange = vi.fn();
  const graph: GraphDocument = { nodes: [
    { id: "select", type: "tags.select", position: { x: 0, y: 0 }, data: { __nodeType: "tags.select", title: "Select by Tag", __pins: [
      { id: "default", name: "Default", kind: "data", direction: "in", type: { kind: "resolvingWildcard" } },
      { id: "option:8", name: "State", kind: "data", direction: "in", type: { kind: "resolvingWildcard" } },
      { id: "out", name: "Value", kind: "data", direction: "out", type: { kind: "resolvingWildcard" } },
    ] } },
    { id: "consumer", type: "tags.consumer", position: { x: 400, y: 0 }, data: { __pins: [
      { id: "value", name: "Value", kind: "data", direction: "in", type },
    ] } },
  ], edges: [{ id: "link", source: "select", sourceHandle: "out", target: "consumer", targetHandle: "value" }] };
  render(<TagProvider entries={[{ id: 8, path: "State", parentId: 0 }]}>
    <GraphEditor initialGraph={graph} onChange={onChange} />
  </TagProvider>);
  fireEvent.click(screen.getByTestId(String(pickerId)));
  fireEvent.keyDown(screen.getByRole("tree", { name: "Tags" }), { key: "Enter" });
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: expect.arrayContaining([expect.objectContaining({
    id: "select", data: expect.objectContaining({ "default:option:8": expected }),
  })]) }), expect.anything());
});

describe("inline pin editing", () => {
  function literalGraph(
    type: PinType = { kind: "string" },
    initial: unknown = "Before",
    extraData: Record<string, unknown> = {},
  ): GraphDocument {
    return {
      nodes: [
        { id: "source", type: "test.source", position: { x: -300, y: 0 }, data: {
          __pins: [{ id: "out", name: "Value", kind: "data", direction: "out", type }],
        } },
        { id: "sink", type: "test.literal", position: { x: 0, y: 0 }, data: {
          title: "Literal Consumer",
          unrelated: "Keep This",
          "default:value": initial,
          ...extraData,
          __pins: [{ id: "value", name: "Value", kind: "data", direction: "in", type }],
        } },
      ],
      edges: [],
    };
  }

  function emittedDefault(onChange: ReturnType<typeof vi.fn>): unknown {
    const graph = onChange.mock.calls.at(-1)?.[0] as GraphDocument;
    return graph.nodes.find((node) => node.id === "sink")?.data["default:value"];
  }

  it("commits one text edit and accepts host undo/redo snapshots without adding history entries", async () => {
    const before = literalGraph();
    const onChange = vi.fn();
    let replaceSnapshot: (graph: GraphDocument) => void = () => {};
    function ControlledHost() {
      const [snapshot, setSnapshot] = useState(before);
      useEffect(() => {
        replaceSnapshot = setSnapshot;
      }, []);
      return <GraphEditor initialGraph={snapshot} onChange={(next, meta) => {
        onChange(next, meta);
        setSnapshot(next);
      }} />;
    }
    render(<ControlledHost />);
    const input = screen.getByTestId("pin-default-sink-value");
    fireEvent.change(input, { target: { value: "After" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(emittedDefault(onChange)).toBe("After");
    expect(onChange.mock.calls[0]?.[1]).toMatchObject({ kind: "graph" });
    const after = onChange.mock.calls[0]![0] as GraphDocument;
    expect(after.nodes.find((node) => node.id === "sink")?.data.unrelated).toBe("Keep This");
    expect(after.nodes.find((node) => node.id === "source")?.position).toEqual({ x: -300, y: 0 });

    onChange.mockClear();
    act(() => replaceSnapshot(before));
    await waitFor(() => expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("value", "Before"));
    act(() => replaceSnapshot(after));
    await waitFor(() => expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("value", "After"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("emits an edit equal to the last emitted graph once the host has replaced the graph", async () => {
    const before = literalGraph();
    const onChange = vi.fn();
    let replaceSnapshot: (graph: GraphDocument) => void = () => {};
    function ControlledHost() {
      const [snapshot, setSnapshot] = useState(before);
      useEffect(() => {
        replaceSnapshot = setSnapshot;
      }, []);
      return <GraphEditor initialGraph={snapshot} onChange={(next, meta) => {
        onChange(next, meta);
        setSnapshot(next);
      }} />;
    }
    render(<ControlledHost />);
    const commit = (value: string) => {
      const input = screen.getByTestId("pin-default-sink-value");
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
    };
    commit("After");
    commit("Later");
    expect(onChange).toHaveBeenCalledTimes(2);

    act(() => replaceSnapshot(before));
    await waitFor(() => expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("value", "Before"));
    commit("Later");
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(emittedDefault(onChange)).toBe("Later");
  });

  it.each([
    ["bool", false, true],
    ["int", 2, 7],
    ["float", 1.25, 3.5],
  ] as const)("serializes %s controls as typed scalar values", (kind, initial, expected) => {
    const onChange = vi.fn();
    render(<GraphEditor initialGraph={literalGraph({ kind }, initial)} onChange={onChange} />);
    const field = screen.getByTestId("pin-default-sink-value");
    if (kind === "bool") {
      // Base UI forwards checkbox clicks through PointerEvent; jsdom does
      // not supply that browser constructor in this test environment.
      const descriptor = Object.getOwnPropertyDescriptor(window, "PointerEvent");
      if (!window.PointerEvent) {
        class CheckboxPointerEvent extends MouseEvent {
          readonly pointerType: string;
          constructor(type: string, init: PointerEventInit = {}) {
            super(type, init);
            this.pointerType = init.pointerType ?? "mouse";
          }
        }
        Object.defineProperty(window, "PointerEvent", { configurable: true, writable: true, value: CheckboxPointerEvent });
      }
      try {
        fireEvent.click(field);
      } finally {
        if (descriptor) Object.defineProperty(window, "PointerEvent", descriptor);
        else delete (window as { PointerEvent?: unknown }).PointerEvent;
      }
    } else {
      fireEvent.change(field, { target: { value: String(expected) } });
      fireEvent.blur(field);
    }
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(emittedDefault(onChange)).toBe(expected);
  });

  it.each([
    ["Material", { __material: true }],
    ["Particle", { __particleRole: "update" }],
  ])("preserves %s numeric-array defaults when editing a scalar", (_host, extraData) => {
    const onChange = vi.fn();
    render(<GraphEditor initialGraph={literalGraph({ kind: "float" }, [2], extraData as Record<string, unknown>)} onChange={onChange} />);
    const field = screen.getByTestId("pin-default-sink-value");
    expect(field).toHaveProperty("value", "2");
    fireEvent.change(field, { target: { value: "3.5" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(emittedDefault(onChange)).toEqual([3.5]);
  });

  it("commits an inline Particle vector component once while preserving the other numeric components", () => {
    const onChange = vi.fn();
    render(<GraphEditor initialGraph={literalGraph({ kind: "vec3" }, [1, 2, 3], { __particleRole: "update" })} onChange={onChange} />);
    const x = screen.getByTestId("pin-default-sink-value-x");
    expect(x.getAttribute("aria-label")).toBe("Value X");
    expect(screen.getByTestId("pin-default-sink-value-y")).toHaveProperty("value", "2");
    expect(screen.getByTestId("pin-default-sink-value-z")).toHaveProperty("value", "3");
    fireEvent.change(x, { target: { value: "7" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.blur(x);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(emittedDefault(onChange)).toEqual([7, 2, 3]);
  });

  it("commits the final inline rotator component while retaining named untouched components", () => {
    const onChange = vi.fn();
    render(<GraphEditor initialGraph={literalGraph({ kind: "rotator" }, { pitch: 10, yaw: 20.123456789, roll: 30 })} onChange={onChange} />);
    const pitch = screen.getByTestId("pin-default-sink-value-pitch");
    expect(pitch.getAttribute("aria-label")).toBe("Value Pitch");
    fireEvent.change(pitch, { target: { value: "4" } });
    fireEvent.change(pitch, { target: { value: "45" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(pitch);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(emittedDefault(onChange)).toEqual({ pitch: 45, yaw: 20.123456789, roll: 30 });
  });

  it("reacts to the read-only pin preference and never overrides an explicitly read-only graph", () => {
    const graph = literalGraph();
    const onChange = vi.fn();
    const show = (readOnlyPinDefaults: boolean, readOnly = false) => (
      <GraphInteractionSettingsContext.Provider value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, readOnlyPinDefaults }}>
        <GraphEditor initialGraph={graph} onChange={onChange} readOnly={readOnly} />
      </GraphInteractionSettingsContext.Provider>
    );
    const { container, rerender } = render(show(false));
    expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("disabled", false);
    rerender(show(true));
    expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("disabled", true);
    expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("value", "Before");
    expect(container.querySelector('[data-id="sink"] [data-pin-default="string"]')).not.toBeNull();
    expect(screen.getByTestId("graph-toolbar")).toBeTruthy();
    rerender(show(false, true));
    expect(screen.getByTestId("pin-default-sink-value")).toHaveProperty("disabled", true);
    expect(screen.queryByTestId("graph-toolbar")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["wired", "node-disabled", "reference-required", "ordinary-struct", "transform", "graph-readonly", "preference-readonly"] as const)(
    "rejects a pending editor commit after its pin becomes %s",
    (guard) => {
      const graph = literalGraph();
      const onChange = vi.fn();
      let commit: ReturnType<typeof useGraphEditorContext>["onPinDefaultChange"];
      function CaptureCommit() {
        const onPinDefaultChange = useGraphEditorContext().onPinDefaultChange;
        useEffect(() => {
          commit = onPinDefaultChange;
        });
        return null;
      }
      const renderBody = () => <CaptureCommit />;
      const { rerender } = render(
        <PinDefaultsPreference readOnly={false}>
          <GraphEditor initialGraph={graph} onChange={onChange} renderNodeBody={renderBody} />
        </PinDefaultsPreference>,
      );
      const pendingCommit = commit!;
      expect(pendingCommit).toBeTypeOf("function");
      const next = structuredClone(graph);
      const sink = next.nodes[1]!;
      if (guard === "wired") next.edges.push({ id: "wire", source: "source", sourceHandle: "out", target: "sink", targetHandle: "value" });
      if (guard === "node-disabled") sink.data.__disabled = true;
      if (guard === "reference-required") sink.data.__pins = [{
        id: "value", name: "Value", kind: "data", direction: "in", type: { kind: "string" }, reference: "required",
      }];
      if (guard === "ordinary-struct" || guard === "transform") sink.data.__pins = [{
        id: "value", name: "Value", kind: "data", direction: "in",
        type: guard === "ordinary-struct" ? { kind: "structRef", guid: "custom-struct" } : { kind: "transform" },
      }];
      rerender(
        <PinDefaultsPreference readOnly={guard === "preference-readonly"}>
          <GraphEditor
            initialGraph={next}
            onChange={onChange}
            renderNodeBody={renderBody}
            readOnly={guard === "graph-readonly"}
          />
        </PinDefaultsPreference>,
      );
      act(() => pendingCommit("sink", "value", "Late Edit"));
      expect(onChange).not.toHaveBeenCalled();
    },
  );
});

describe("Add Node history", () => {
  afterEach(() => getAddNodeHistory().clear());

  it("lists a node picked twice from the same pin first while history is on, keeping it when off", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const palette = [
        ...pinDragPalette,
        { id: "debug.print", title: "Print", category: "Debug", pins: debugLogPins },
      ];
      const view = (addNodeHistoryEnabled: boolean) => (
        <GraphInteractionSettingsContext.Provider
          value={{ assistantEnabled: false, assistantDistance: 48, shakeEnabled: false, addNodeHistoryEnabled }}
        >
          <GraphEditor
            initialGraph={graphWithPins()}
            paletteNodes={palette}
            addNodeHistoryScope="script"
          />
        </GraphInteractionSettingsContext.Provider>
      );
      const { container, getByTestId, rerender } = render(view(true));
      const rows = () =>
        [...document.querySelectorAll('[data-testid^="node-palette-item-"]')].map((el) =>
          el.getAttribute("data-testid")!.replace("node-palette-item-", ""),
        );
      const dragFromLogExec = () =>
        act(() => {
          dragHandle(mockPinDragLayout(container), { x: 22, y: 22 }, farDrop);
        });

      dragFromLogExec();
      expect(rows()).toEqual(["debug.log", "debug.print"]);
      fireEvent.click(getByTestId("node-palette-item-debug.print"));
      dragFromLogExec();
      expect(rows()).toEqual(["debug.log", "debug.print"]);
      fireEvent.click(getByTestId("node-palette-item-debug.print"));
      dragFromLogExec();
      expect(rows()).toEqual(["debug.print", "debug.log"]);

      rerender(view(false));
      expect(rows()).toEqual(["debug.log", "debug.print"]);
      rerender(view(true));
      expect(rows()).toEqual(["debug.print", "debug.log"]);
    } finally {
      restoreLayout();
    }
  });

  it("suggests a node picked twice without a pin, never a per-document row, and learns nothing while off", () => {
    const palette: PaletteNode[] = [
      { id: "debug.log", title: "Log", category: "debug", pins: debugLogPins },
      { id: "reroute.usage:decl", title: "Mask", category: "reroute", noHistory: true },
    ];
    const view = (addNodeHistoryEnabled: boolean) => (
      <GraphInteractionSettingsContext.Provider
        value={{ assistantEnabled: false, assistantDistance: 48, shakeEnabled: false, addNodeHistoryEnabled }}
      >
        <GraphEditor initialGraph={{ nodes: [], edges: [] }} paletteNodes={palette} addNodeHistoryScope="script" />
      </GraphInteractionSettingsContext.Provider>
    );
    const { getByTestId, queryByTestId, rerender } = render(view(false));
    const pick = (id: string, times: number) => {
      for (let index = 0; index < times; index++) {
        fireEvent.click(getByTestId("graph-add-node"));
        fireEvent.click(getByTestId(`node-palette-item-${id}`));
      }
    };
    pick("debug.log", 4);
    expect(getAddNodeHistory().isEmpty()).toBe(true);

    rerender(view(true));
    pick("reroute.usage:decl", 4);
    expect(getAddNodeHistory().isEmpty()).toBe(true);
    // A no-pin pick counts a quarter in the scope: two reach the Suggested threshold of 0.5.
    pick("debug.log", 1);
    fireEvent.click(getByTestId("graph-add-node"));
    expect(queryByTestId("node-palette-item-suggested:debug.log")).toBeNull();
    fireEvent.click(getByTestId("node-palette-item-debug.log"));
    fireEvent.click(getByTestId("graph-add-node"));
    expect(getByTestId("node-palette-category-Suggested")).toBeTruthy();
    expect(queryByTestId("node-palette-item-suggested:debug.log")).not.toBeNull();
    expect(getAddNodeHistory().scores({ scope: "script" })).toEqual(new Map([["debug.log", 0.5]]));
  });
});

describe("pin conversion", () => {
  const actorOut = {
    id: "self",
    name: "Self",
    kind: "data" as const,
    direction: "out" as const,
    type: { kind: "objectRef", classId: "Actor" },
  };
  const vectorOut = { ...actorOut, id: "vector", name: "Vector", type: { kind: "vec3" } };
  const locationIn = {
    id: "location",
    name: "Location",
    kind: "data" as const,
    direction: "in" as const,
    type: { kind: "vec3" },
  };
  const getLocation: PaletteNode = {
    id: "test.getLocation",
    title: "Get Location",
    category: "transform",
    pure: true,
    pins: [
      { id: "target", name: "Target", kind: "data", direction: "in", type: { kind: "objectRef", classId: "Actor" } },
      { id: "out", name: "Out", kind: "data", direction: "out", type: { kind: "vec3" } },
    ],
  };
  const toVector: PinConversion = { label: "Convert to Vector3", paletteNode: getLocation, inPinId: "target", outPinId: "out" };
  const conversion = () =>
    vi.fn((source: SerializedPin, target: SerializedPin) =>
      source.type.kind === "objectRef" && target.type.kind === "vec3" ? toVector : null);

  function conversionGraph(edges: GraphDocument["edges"] = []): GraphDocument {
    return {
      nodes: [
        { id: "actor", type: "test.actor", position: { x: 0, y: 0 }, data: { __pins: [actorOut] } },
        { id: "vector", type: "test.vector", position: { x: 0, y: 200 }, data: { __pins: [vectorOut] } },
        { id: "mover", type: "test.mover", position: { x: 600, y: 0 }, data: { __pins: [locationIn] } },
      ],
      edges,
    };
  }

  type End = { node: string; pin: string; side: "left" | "right" };
  const handleOf = (container: HTMLElement, end: End) =>
    container.querySelector(`[data-id="${end.node}"] [data-handleid="${end.pin}"][data-handlepos="${end.side}"]`)!;

  /** Drags a wire between two handles on a measured layout, from `from` to `to`. */
  function dragBetween(container: HTMLElement, from: End, to: End) {
    const flow = container.querySelector(".react-flow");
    mockHandleRect(flow!, { left: 0, top: 0, width: 1000, height: 600 });
    const start = handleOf(container, from);
    const end = handleOf(container, to);
    expect(start).not.toBeNull();
    expect(end).not.toBeNull();
    mockHandleRect(start, { left: from.side === "right" ? 0 : 600, top: 0, width: 44, height: 44 });
    mockHandleRect(end, { left: to.side === "right" ? 0 : 600, top: 0, width: 44, height: 44 });
    const centre = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };
    // XYFlow takes the handle under the pointer as the drop target.
    document.elementFromPoint = () => end;
    try {
      act(() => {
        dragHandle(start, centre(start), centre(end));
      });
    } finally {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    }
  }

  function tapBetween(container: HTMLElement, from: End, to: End) {
    fireEvent.click(handleOf(container, from));
    fireEvent.click(handleOf(container, to));
  }

  const actorEnd: End = { node: "actor", pin: "self", side: "right" };
  const vectorEnd: End = { node: "vector", pin: "vector", side: "right" };
  const moverEnd: End = { node: "mover", pin: "location", side: "left" };

  function expectConverted(graph: GraphDocument) {
    const added = graph.nodes.filter((node) => !["actor", "vector", "mover"].includes(node.id));
    expect(added).toEqual([
      expect.objectContaining({
        type: "test.getLocation",
        data: expect.objectContaining({ title: "Get Location", __pure: true, __pins: getLocation.pins }),
      }),
    ]);
    const converter = added[0]!.id;
    expect(graph.edges).toEqual([
      expect.objectContaining({ source: "actor", sourceHandle: "self", target: converter, targetHandle: "target" }),
      expect.objectContaining({ source: converter, sourceHandle: "out", target: "mover", targetHandle: "location" }),
    ]);
  }

  function expectUnchanged(onChange: ReturnType<typeof vi.fn>) {
    const last = onChange.mock.calls.at(-1)?.[0] as GraphDocument | undefined;
    expect(last?.nodes.length ?? 3).toBe(3);
    expect(last?.edges ?? []).toEqual([]);
  }

  it("inserts the host's converter node, wired on both sides, in one change when a wire is dropped on a pin it does not fit", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={conversion()} />,
      );
      onChange.mockClear();
      dragBetween(container, actorEnd, moverEnd);
      expect(onChange).toHaveBeenCalledTimes(1);
      expectConverted(onChange.mock.calls[0]![0] as GraphDocument);
      // The selection stays as it was: the inserted node is not selected.
      expect(container.querySelectorAll(".react-flow__node.selected")).toHaveLength(0);
    } finally {
      restoreLayout();
    }
  });

  it("inserts the converter when the wire is dragged from the input", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(
        <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={conversion()} />,
      );
      dragBetween(container, moverEnd, actorEnd);
      expectConverted(onChange.mock.calls.at(-1)![0] as GraphDocument);
    } finally {
      restoreLayout();
    }
  });

  it("replaces the wire already on an exclusive input", () => {
    const onChange = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={conversionGraph([
          { id: "old", source: "vector", sourceHandle: "vector", target: "mover", targetHandle: "location" },
        ])}
        onChange={onChange}
        pinConversion={conversion()}
      />,
    );
    tapBetween(container, actorEnd, moverEnd);
    expectConverted(onChange.mock.calls.at(-1)![0] as GraphDocument);
  });

  it("converts with Tap to Connect, from either end", () => {
    const onChange = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={conversion()} />,
    );
    tapBetween(container, moverEnd, actorEnd);
    expect(onChange).toHaveBeenCalledTimes(1);
    expectConverted(onChange.mock.calls[0]![0] as GraphDocument);
  });

  it("refuses the drop as before without a host conversion", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = render(<GraphEditor initialGraph={conversionGraph()} onChange={onChange} />);
      dragBetween(container, actorEnd, moverEnd);
      expectUnchanged(onChange);
    } finally {
      restoreLayout();
    }
  });

  it("creates nothing on a read-only canvas", () => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const pinConversion = conversion();
      const { container } = render(
        <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={pinConversion} readOnly />,
      );
      dragBetween(container, actorEnd, moverEnd);
      expect(onChange).not.toHaveBeenCalled();
      expect(pinConversion).not.toHaveBeenCalled();
    } finally {
      restoreLayout();
    }
  });

  it("wires a directly compatible pair without consulting the conversion", () => {
    const onChange = vi.fn();
    const pinConversion = conversion();
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={pinConversion} />,
    );
    tapBetween(container, vectorEnd, moverEnd);
    const last = onChange.mock.calls.at(-1)![0] as GraphDocument;
    expect(last.nodes).toHaveLength(3);
    expect(last.edges).toEqual([
      expect.objectContaining({ source: "vector", sourceHandle: "vector", target: "mover", targetHandle: "location" }),
    ]);
    expect(pinConversion).not.toHaveBeenCalled();
  });

  // Unmeasured one-row nodes: 320 x 96 estimates (47 to the first row, 44 per row, 5 below), pins at the middle of
  // each side (y 48). The 280 gap between Actor's right edge (320) and Mover (600) is 280 short of 320 + 2 x 120, so Actor
  // moves 280 left and the converter goes at 600 - 120 - 320 = 160, its Out (69 below its top) level with Location: 48 - 69.
  const position = (graph: GraphDocument, id: string) => graph.nodes.find((node) => node.id === id)?.position;
  const converterOf = (graph: GraphDocument) => graph.nodes.find((node) => !["actor", "vector", "mover"].includes(node.id))!;

  it("moves the source left to make room and puts the converter beside the target in the same change", () => {
    const onChange = vi.fn();
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={conversion()} />,
    );
    tapBetween(container, actorEnd, moverEnd);
    expect(onChange).toHaveBeenCalledTimes(1);
    const graph = onChange.mock.calls[0]![0] as GraphDocument;
    expectConverted(graph);
    expect(position(graph, "actor")).toEqual({ x: -280, y: 0 });
    expect(position(graph, "vector")).toEqual({ x: 0, y: 200 });
    expect(position(graph, "mover")).toEqual({ x: 600, y: 0 });
    expect(converterOf(graph).position).toEqual({ x: 160, y: -21 });
    expect(container.querySelectorAll(".react-flow__node.selected")).toHaveLength(0);
  });

  it("levels the converter's output pin, not its first row, with the target pin", () => {
    const onChange = vi.fn();
    const twoOutputs: PaletteNode = {
      ...getLocation,
      pins: [
        getLocation.pins![0]!,
        { id: "first", name: "First", kind: "data", direction: "out", type: { kind: "float" } },
        getLocation.pins![1]!,
      ],
    };
    const { container } = renderTapToConnect(
      <GraphEditor
        initialGraph={conversionGraph()}
        onChange={onChange}
        pinConversion={() => ({ ...toVector, paletteNode: twoOutputs })}
      />,
    );
    tapBetween(container, actorEnd, moverEnd);
    // Out is on the second row, 47 + 44 + 22 = 113 below the top, so the top is 48 - 113.
    expect(converterOf(onChange.mock.calls[0]![0] as GraphDocument).position).toEqual({ x: 160, y: -65 });
  });

  it("puts the moved source back when the host undoes the conversion", async () => {
    const before = conversionGraph();
    const onChange = vi.fn();
    let replaceSnapshot: (graph: GraphDocument) => void = () => {};
    function ControlledHost() {
      const [snapshot, setSnapshot] = useState(before);
      useEffect(() => {
        replaceSnapshot = setSnapshot;
      }, []);
      return (
        <GraphEditor
          initialGraph={snapshot}
          onChange={(next) => {
            onChange(next);
            setSnapshot(next);
          }}
          pinConversion={conversion()}
        />
      );
    }
    const { container } = renderTapToConnect(<ControlledHost />);
    const actorTransform = () => (container.querySelector('.react-flow__node[data-id="actor"]') as HTMLElement).style.transform;
    tapBetween(container, actorEnd, moverEnd);
    expect(onChange).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(actorTransform()).toContain("-280px"));
    act(() => replaceSnapshot(before));
    await waitFor(() => expect(container.querySelectorAll(".react-flow__node")).toHaveLength(3));
    expect(actorTransform()).toBe("translate(0px,0px)");
  });

  it("creates nothing when the converter's pins would not carry the wire", () => {
    const onChange = vi.fn();
    const mismatched: PinConversion = { ...toVector, inPinId: "out", outPinId: "target" };
    const { container } = renderTapToConnect(
      <GraphEditor initialGraph={conversionGraph()} onChange={onChange} pinConversion={() => mismatched} />,
    );
    tapBetween(container, actorEnd, moverEnd);
    expectUnchanged(onChange);
  });
});

describe("GraphEditor change notification", () => {
  /**
   * A host that keeps each emitted graph in its own state and hands it back, as the editor's
   * document layer does. Two canvas changes in one event make React run the second state updater
   * while rendering the canvas, which is where a host notification must not happen.
   *
   * React reports a state update made while rendering another component once per component name
   * per test file, so each notification also records whether React was rendering a component
   * when it arrived (a function component renders inside React DOM's `renderWithHooks`).
   */
  function renderStatefulHost(strict: boolean) {
    const onChange = vi.fn();
    const duringRender: boolean[] = [];
    let store!: ReturnType<typeof useStoreApi>;
    function StoreProbe() {
      store = useStoreApi();
      return null;
    }
    function Host() {
      const [graph, setGraph] = useState(graphWithWiredPins);
      return (
        <GraphEditor
          initialGraph={graph}
          onChange={(next, meta) => {
            const limit = Error.stackTraceLimit;
            Error.stackTraceLimit = Infinity;
            duringRender.push(/\brenderWithHooks\b/.test(new Error().stack ?? ""));
            Error.stackTraceLimit = limit;
            onChange(next, meta);
            setGraph(next);
          }}
          toolbarExtra={<StoreProbe />}
        />
      );
    }
    render(strict ? <StrictMode><Host /></StrictMode> : <Host />);
    return { onChange, duringRender, state: () => store.getState() };
  }

  function renderPhaseUpdateErrors(error: ReturnType<typeof vi.spyOn>): unknown[][] {
    return error.mock.calls.filter((call: unknown[]) =>
      call.some((part) => typeof part === "string" && /Cannot update a component|while rendering a different component/.test(part)),
    );
  }

  const positions = (graph: GraphDocument) => graph.nodes.map((node) => [node.id, node.position]);

  it.each([false, true])("notifies the host once per node move, outside rendering (Strict Mode: %s)", (strict) => {
    const error = vi.spyOn(console, "error");
    try {
      const host = renderStatefulHost(strict);
      act(() => {
        host.state().onNodesChange!([{ id: "log-a", type: "position", position: { x: 40, y: 80 }, dragging: false }]);
        host.state().onNodesChange!([{ id: "log-b", type: "position", position: { x: 400, y: 80 }, dragging: false }]);
      });
      expect(renderPhaseUpdateErrors(error)).toEqual([]);
      expect(host.duringRender).toEqual([false, false]);
      expect(host.onChange).toHaveBeenCalledTimes(2);
      expect(positions(host.onChange.mock.calls[0][0] as GraphDocument)).toEqual([
        ["log-a", { x: 40, y: 80 }],
        ["log-b", { x: 280, y: 0 }],
        ["log-c", { x: 560, y: 0 }],
      ]);
      expect(positions(host.onChange.mock.calls[1][0] as GraphDocument)).toEqual([
        ["log-a", { x: 40, y: 80 }],
        ["log-b", { x: 400, y: 80 }],
        ["log-c", { x: 560, y: 0 }],
      ]);
      expect(host.onChange.mock.calls.map((call) => (call[1] as { kind: string }).kind)).toEqual(["position", "position"]);
      // The host's refreshes in between keep both moves on the canvas.
      expect(host.state().nodes.map((node) => [node.id, node.position])).toEqual([
        ["log-a", { x: 40, y: 80 }],
        ["log-b", { x: 400, y: 80 }],
        ["log-c", { x: 560, y: 0 }],
      ]);
    } finally {
      error.mockRestore();
    }
  });

  it.each([false, true])("notifies the host once per wire removal, outside rendering (Strict Mode: %s)", (strict) => {
    const error = vi.spyOn(console, "error");
    try {
      const host = renderStatefulHost(strict);
      act(() => {
        host.state().onEdgesChange!([{ id: "e:log-a:execOut:log-b:execIn", type: "remove" }]);
        host.state().onEdgesChange!([{ id: "e:log-a:execOut:log-c:execIn", type: "remove" }]);
      });
      expect(renderPhaseUpdateErrors(error)).toEqual([]);
      expect(host.duringRender).toEqual([false, false]);
      expect(host.onChange.mock.calls.map((call) => (call[0] as GraphDocument).edges.map((edge) => edge.id))).toEqual([
        ["e:log-a:execOut:log-c:execIn"],
        [],
      ]);
      expect(host.state().edges).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });

  it("notifies the host once for a single move under Strict Mode, with one drag transaction", () => {
    const host = renderStatefulHost(true);
    act(() => {
      host.state().onNodesChange!([{ id: "log-a", type: "position", position: { x: 20, y: 0 }, dragging: true }]);
    });
    act(() => {
      host.state().onNodesChange!([{ id: "log-a", type: "position", position: { x: 40, y: 0 }, dragging: false }]);
    });
    expect(host.onChange).toHaveBeenCalledTimes(2);
    expect(host.duringRender).toEqual([false, false]);
    const [first, second] = host.onChange.mock.calls.map((call) => call[1] as { kind: string; transactionId?: string });
    expect(first.kind).toBe("position");
    expect(typeof first.transactionId).toBe("string");
    expect(second).toEqual(first);
  });
});

describe("wires as Tab stops", () => {
  const wired: GraphDocument = {
    nodes: ["a", "b"].map((id, index) => ({
      id,
      type: "test.node",
      position: { x: index * 400, y: 0 },
      data: {
        __pins: [
          { id: "in", name: "in", kind: "exec", direction: "in", type: { kind: "exec" } },
          { id: "out", name: "out", kind: "exec", direction: "out", type: { kind: "exec" } },
        ],
      },
    })),
    edges: [{ id: "a-b", source: "a", sourceHandle: "out", target: "b", targetHandle: "in" }],
  };

  it.each([
    ["are none where a node's Disconnect lists them", undefined, null],
    ["stay where the host builds each wire itself, which has no such list", () => null, "0"],
  ])("%s", (_name, connectDraggedToNode, tabindex) => {
    const restoreLayout = stubMeasuredGraphLayout();
    try {
      const { container } = render(<GraphEditor initialGraph={wired} connectDraggedToNode={connectDraggedToNode} />);
      expect(container.querySelector(".react-flow__edge")!.getAttribute("tabindex")).toBe(tabindex);
    } finally {
      restoreLayout();
    }
  });
});
