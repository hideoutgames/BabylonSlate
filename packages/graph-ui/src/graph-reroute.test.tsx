import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useEffect, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor, type GraphEditorProps } from "./graph-editor";
import type { GraphDocument, PaletteNode, SerializedPin } from "./graph-types";
import { GraphInteractionSettingsContext, type GraphInteractionSettings } from "./graph-interaction-settings";
import { setGraphToolMode } from "./graph-tool-mode";
import { NodeRenameField } from "./node-title";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // The tool rail's mode lasts the editor session; each test starts in Pointer.
  setGraphToolMode("pointer");
});

function pointer(target: Element, type: "pointerdown" | "pointermove" | "pointerup", clientX: number, clientY: number, pointerId = 1): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
}

/** jsdom has no hit testing: each element covers 4px either side of its x, as a real drag would cross it. */
function stubElementFromPoint(hits: ReadonlyArray<readonly [x: number, element: Element]>, otherwise: Element): () => void {
  const previous = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: (x: number) => hits.find(([at]) => Math.abs(x - at) <= 4)?.[1] ?? otherwise,
  });
  return () => {
    if (previous) Object.defineProperty(document, "elementFromPoint", previous);
    else delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  };
}

/** Nodes measure 180 × 80, so React Flow mounts their handles and draws wires; jsdom has no layout. */
function stubMeasuredGraphLayout(): () => void {
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 180 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 80 });
  class ImmediateResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element): void {
      this.callback(
        [{ target, contentRect: { x: 0, y: 0, width: 180, height: 80, top: 0, left: 0, bottom: 80, right: 180 } } as unknown as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  const observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = ImmediateResizeObserver as unknown as typeof ResizeObserver;
  return () => {
    if (width) Object.defineProperty(HTMLElement.prototype, "offsetWidth", width);
    if (height) Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    globalThis.ResizeObserver = observer;
  };
}

const wildcard = { kind: "resolvingWildcard" };
const reroutePins: SerializedPin[] = [
  { id: "in", name: "In", kind: "data", direction: "in", type: wildcard, anyKind: true },
  { id: "out", name: "Out", kind: "data", direction: "out", type: wildcard, anyKind: true },
];
const reroutePalette: PaletteNode = {
  id: "flow.reroute",
  title: "Reroute",
  category: "flow",
  pure: true,
  pins: reroutePins,
  defaultData: { __reroute: true },
};
const reroute = { paletteNode: reroutePalette };

const makePins: SerializedPin[] = [
  { id: "then", name: "Then", kind: "exec", direction: "out", type: { kind: "exec" } },
  { id: "value", name: "Value", kind: "data", direction: "out", type: { kind: "float" } },
];
const logPins: SerializedPin[] = [
  { id: "exec", name: "Exec", kind: "exec", direction: "in", type: { kind: "exec" } },
  { id: "message", name: "Message", kind: "data", direction: "in", type: { kind: "float" } },
];
const posePins = {
  out: [{ id: "pose", name: "Pose", kind: "data", direction: "out", type: { kind: "pose" } }] satisfies SerializedPin[],
  in: [{ id: "pose", name: "Pose", kind: "data", direction: "in", type: { kind: "pose" } }] satisfies SerializedPin[],
};

const EXEC_WIRE = "e:make:then:log:exec";
const DATA_WIRE = "e:make:value:log:message";
const POSE_WIRE = "e:player:pose:output:pose";

function wire(source: string, sourceHandle: string, target: string, targetHandle: string) {
  return { id: `e:${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle };
}

/** Make --exec--> Log, Make.Value --> Log.Message, and a Pose wire between two animation nodes. */
function wiredGraph(): GraphDocument {
  return {
    nodes: [
      { id: "make", type: "math.make", position: { x: 0, y: 0 }, data: { title: "Make", __pins: makePins } },
      { id: "log", type: "debug.log", position: { x: 600, y: 0 }, data: { title: "Log", __pins: logPins } },
      { id: "player", type: "anim.pose.player", position: { x: 0, y: 400 }, data: { title: "Player", __pins: posePins.out } },
      { id: "output", type: "anim.pose.blend", position: { x: 600, y: 400 }, data: { title: "Blend", __pins: posePins.in } },
    ],
    edges: [
      wire("make", "then", "log", "exec"),
      wire("make", "value", "log", "message"),
      wire("player", "pose", "output", "pose"),
    ],
  };
}

/** Make.Value --> knot-a --> knot-b --> Log.Message, and Make.Then --> knot-x --> Log.Exec. */
function knotChainGraph(): GraphDocument {
  const knot = (id: string, x: number) => ({
    id,
    type: "flow.reroute",
    position: { x, y: 0 },
    data: { __reroute: true, __pure: true, __pins: reroutePins },
  });
  return {
    nodes: [
      { id: "make", type: "math.make", position: { x: 0, y: 0 }, data: { title: "Make", __pins: makePins } },
      knot("knot-a", 250),
      knot("knot-b", 350),
      knot("knot-x", 300),
      { id: "log", type: "debug.log", position: { x: 600, y: 0 }, data: { title: "Log", __pins: logPins } },
    ],
    edges: [
      wire("make", "value", "knot-a", "in"),
      wire("knot-a", "out", "knot-b", "in"),
      wire("knot-b", "out", "log", "message"),
      wire("make", "then", "knot-x", "in"),
      wire("knot-x", "out", "log", "exec"),
    ],
  };
}

function renderGraph(props: Partial<GraphEditorProps> & { initialGraph: GraphDocument }, settings?: Partial<GraphInteractionSettings>) {
  const ui: ReactElement = <GraphEditor sessionViewport={{ x: 0, y: 0, zoom: 1 }} {...props} />;
  return render(
    <GraphInteractionSettingsContext.Provider
      value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, ...settings }}
    >
      {ui}
    </GraphInteractionSettingsContext.Provider>,
  );
}

async function findWire(container: HTMLElement, id: string): Promise<Element> {
  return waitFor(() => {
    const found = container.querySelector(`.react-flow__edge[data-id="${id}"]`);
    expect(found).not.toBeNull();
    return found!;
  });
}

function lastGraph(onChange: ReturnType<typeof vi.fn>): GraphDocument {
  return onChange.mock.calls.at(-1)?.[0] as GraphDocument;
}

function edgeEnds(graph: GraphDocument): string[] {
  return graph.edges.map((edge) => `${edge.source}.${edge.sourceHandle}>${edge.target}.${edge.targetHandle}`).sort();
}

describe("Reroute insertion", () => {
  it("splits a data wire double-clicked, centring the selected knot on the pointer, as one change", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const onEdgeDoubleClick = vi.fn();
      const { container } = renderGraph({ initialGraph: wiredGraph(), reroute, onChange, onEdgeDoubleClick });
      fireEvent.doubleClick(await findWire(container, DATA_WIRE), { clientX: 300, clientY: 200 });

      expect(onChange).toHaveBeenCalledTimes(1);
      const graph = lastGraph(onChange);
      const knot = graph.nodes.find((node) => node.type === "flow.reroute")!;
      expect(knot.position).toEqual({ x: 260, y: 182.5 });
      expect(knot.data).toMatchObject({ __reroute: true, __pins: reroutePins });
      expect(edgeEnds(graph)).toEqual([
        `${knot.id}.out>log.message`,
        "make.then>log.exec",
        `make.value>${knot.id}.in`,
        "player.pose>output.pose",
      ]);
      expect(onEdgeDoubleClick).not.toHaveBeenCalled();
      await waitFor(() => {
        const element = container.querySelector(`.react-flow__node[data-id="${knot.id}"]`);
        expect(element?.classList.contains("selected")).toBe(true);
        expect(element?.querySelector('[aria-label="Reroute"]')).not.toBeNull();
      });
      const selected = Array.from(container.querySelectorAll(".react-flow__node.selected")).map((element) => element.getAttribute("data-id"));
      expect(selected).toEqual([knot.id]);
    } finally {
      restore();
    }
  });

  it("splits an exec wire tapped twice within the double-tap time, once", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container } = renderGraph({ initialGraph: wiredGraph(), reroute, onChange });
      const execWire = await findWire(container, EXEC_WIRE);
      fireEvent.click(execWire, { clientX: 300, clientY: 40 });
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.click(execWire, { clientX: 300, clientY: 40 });
      fireEvent.doubleClick(execWire, { clientX: 300, clientY: 40 });

      expect(onChange).toHaveBeenCalledTimes(1);
      const graph = lastGraph(onChange);
      const knots = graph.nodes.filter((node) => node.type === "flow.reroute");
      expect(knots).toHaveLength(1);
      expect(edgeEnds(graph)).toContain(`make.then>${knots[0]!.id}.in`);
      expect(edgeEnds(graph)).toContain(`${knots[0]!.id}.out>log.exec`);
    } finally {
      restore();
    }
  });

  it("still selects a wire on a single click, adding nothing", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const onEdgeSelectionChange = vi.fn();
      const { container } = renderGraph({ initialGraph: wiredGraph(), reroute, onChange, onEdgeSelectionChange });
      fireEvent.click(await findWire(container, DATA_WIRE), { clientX: 300, clientY: 200 });
      await waitFor(() => expect(onEdgeSelectionChange).toHaveBeenLastCalledWith([DATA_WIRE]));
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("leaves a Pose wire whole and lets the host handle its double-click", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const onEdgeDoubleClick = vi.fn();
      const { container } = renderGraph({ initialGraph: wiredGraph(), reroute, onChange, onEdgeDoubleClick });
      fireEvent.doubleClick(await findWire(container, POSE_WIRE), { clientX: 300, clientY: 400 });
      expect(onChange).not.toHaveBeenCalled();
      expect(onEdgeDoubleClick).toHaveBeenCalledWith(POSE_WIRE, { x: 300, y: 400 });
    } finally {
      restore();
    }
  });

  it("only reports the double-click without a reroute row, and splits nothing when read-only", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const onEdgeDoubleClick = vi.fn();
      const first = renderGraph({ initialGraph: wiredGraph(), onChange, onEdgeDoubleClick });
      fireEvent.doubleClick(await findWire(first.container, DATA_WIRE), { clientX: 300, clientY: 200 });
      expect(onEdgeDoubleClick).toHaveBeenCalledWith(DATA_WIRE, { x: 300, y: 200 });
      first.unmount();

      const second = renderGraph({ initialGraph: wiredGraph(), reroute, onChange, readOnly: true });
      fireEvent.doubleClick(await findWire(second.container, DATA_WIRE), { clientX: 300, clientY: 200 });
      expect(onChange).not.toHaveBeenCalled();
      expect(second.container.querySelector('[aria-label="Reroute"]')).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("Format with Reroute knots", () => {
  /**
   * Event → Log; Get.Value feeds Log.First and Add.A, Add.Sum feeds Log.Second. Format puts Get
   * and Add on one row, so Get's wire into Log.First would run through Add.
   */
  function detourGraph(): GraphDocument {
    const pin = (id: string, kind: "exec" | "data", direction: "in" | "out"): SerializedPin => ({
      id,
      name: id,
      kind,
      direction,
      type: kind === "exec" ? { kind: "exec" } : { kind: "float" },
    });
    return {
      nodes: [
        { id: "event", type: "event.begin", position: { x: 0, y: 0 }, data: { title: "Event", __pins: [pin("then", "exec", "out")] } },
        {
          id: "log",
          type: "debug.log",
          position: { x: 400, y: 300 },
          data: { title: "Log", __pins: [pin("exec", "exec", "in"), pin("first", "data", "in"), pin("second", "data", "in"), pin("then", "exec", "out")] },
        },
        { id: "get", type: "math.get", position: { x: 50, y: 500 }, data: { title: "Get", __pure: true, __pins: [pin("value", "data", "out")] } },
        {
          id: "add",
          type: "math.add",
          position: { x: 900, y: 700 },
          data: { title: "Add", __pure: true, __pins: [pin("a", "data", "in"), pin("sum", "data", "out")] },
        },
      ],
      edges: [
        wire("event", "then", "log", "exec"),
        wire("get", "value", "log", "first"),
        wire("get", "value", "add", "a"),
        wire("add", "sum", "log", "second"),
      ],
    };
  }

  function formatFromEvent(container: HTMLElement, getByTestId: (id: string) => HTMLElement): void {
    fireEvent.click(container.querySelector('.react-flow__node[data-id="event"]')!);
    fireEvent.click(getByTestId("graph-format"));
  }

  it("moves the nodes and carries a blocked wire around through knots in one change, then changes nothing", () => {
    const onChange = vi.fn();
    const { container, getByTestId } = renderGraph({ initialGraph: detourGraph(), reroute, onChange });
    formatFromEvent(container, getByTestId);

    expect(onChange).toHaveBeenCalledTimes(1);
    const graph = lastGraph(onChange);
    const knots = graph.nodes.filter((node) => node.type === "flow.reroute");
    expect(knots.length).toBeGreaterThan(0);
    for (const knot of knots) expect(knot.data).toMatchObject({ __reroute: true, __pins: reroutePins });
    // Get.Value reaches Log.First through every knot, in one chain; nothing else changed.
    const chain: string[] = [];
    let wire = graph.edges.find((edge) => edge.source === "get" && edge.target !== "add");
    while (wire && knots.some((knot) => knot.id === wire!.target)) {
      chain.push(wire.target);
      const from = wire.target;
      expect(wire.targetHandle).toBe("in");
      wire = graph.edges.find((edge) => edge.source === from);
      expect(wire?.sourceHandle).toBe("out");
    }
    expect(wire).toMatchObject({ target: "log", targetHandle: "first" });
    expect(new Set(chain)).toEqual(new Set(knots.map((knot) => knot.id)));
    expect(edgeEnds(graph).filter((ends) => !ends.includes("reroute"))).toEqual([
      "add.sum>log.second",
      "event.then>log.exec",
      "get.value>add.a",
    ]);
    const at = (id: string) => graph.nodes.find((node) => node.id === id)!.position;
    // Get and Add share the first parameter row, which starts under Log's First lane.
    expect(at("get").y).toBe(at("add").y);
    expect(at("add").x).toBeGreaterThan(at("get").x);
    // The last knot sits level with Log's First pin (row 1: 47 + 44 + 22 = 113 below its top), so the wire runs
    // level into it, one pin row under the exec wire.
    const last = chain[chain.length - 1]!;
    expect(at(last).y + 35 / 2).toBe(at("log").y + 113);
    const selected = Array.from(container.querySelectorAll(".react-flow__node.selected")).map((element) => element.getAttribute("data-id"));
    expect(selected).toEqual(["event"]);

    fireEvent.click(getByTestId("graph-format"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("wires one value into three calls through one trunk: a knot before each far call, built as one change", () => {
    const pin = (id: string, kind: "exec" | "data", direction: "in" | "out"): SerializedPin => ({
      id,
      name: id,
      kind,
      direction,
      type: kind === "exec" ? { kind: "exec" } : { kind: "float" },
    });
    const call = (id: string, x: number, inputs: string[]) => ({
      id,
      type: `call.${id}`,
      position: { x, y: 0 },
      data: { title: id, __pins: [pin("exec", "exec", "in"), pin("then", "exec", "out"), ...inputs.map((input) => pin(input, "data", "in"))] },
    });
    // Begin → Delay → Set Text → Set Visibility → Play; Rich feeds the Target of all three calls.
    const graph: GraphDocument = {
      nodes: [
        { id: "begin", type: "event.begin", position: { x: 0, y: 0 }, data: { title: "Begin", __pins: [pin("then", "exec", "out")] } },
        call("delay", 300, ["duration"]),
        call("setText", 700, ["target", "text"]),
        call("vis", 1100, ["target", "visible", "children"]),
        call("play", 1500, ["target"]),
        { id: "rich", type: "var.get", position: { x: 900, y: 600 }, data: { title: "Rich", __pure: true, __pins: [pin("out", "data", "out")] } },
      ],
      edges: [
        wire("begin", "then", "delay", "exec"),
        wire("delay", "then", "setText", "exec"),
        wire("setText", "then", "vis", "exec"),
        wire("vis", "then", "play", "exec"),
        wire("rich", "out", "setText", "target"),
        wire("rich", "out", "vis", "target"),
        wire("rich", "out", "play", "target"),
      ],
    };
    const onChange = vi.fn();
    const { getByTestId } = renderGraph({ initialGraph: graph, reroute, onChange });
    fireEvent.click(getByTestId("graph-format"));

    expect(onChange).toHaveBeenCalledTimes(1);
    const formatted = lastGraph(onChange);
    const knots = formatted.nodes.filter((node) => node.type === "flow.reroute");
    expect(knots).toHaveLength(2);
    const [first, second] = [...knots].sort((a, b) => a.position.x - b.position.x);
    // Rich → Set Text direct; Rich → first knot → Set Visibility, and on from that knot → second
    // knot → Play: one trunk.
    expect(edgeEnds(formatted).filter((ends) => ends.startsWith("rich") || ends.includes("reroute"))).toEqual(
      [
        "rich.out>setText.target",
        `rich.out>${first!.id}.in`,
        `${first!.id}.out>vis.target`,
        `${first!.id}.out>${second!.id}.in`,
        `${second!.id}.out>play.target`,
      ].sort(),
    );
    expect(first!.position.y).toBe(second!.position.y);

    // Formatted again: the knots keep their places and nothing changes.
    fireEvent.click(getByTestId("graph-format"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("deletes Reroutes that go nowhere with their wires in the same change, which one undo restores", async () => {
    const pin = (id: string, kind: "exec" | "data", direction: "in" | "out"): SerializedPin => ({
      id,
      name: id,
      kind,
      direction,
      type: kind === "exec" ? { kind: "exec" } : { kind: "float" },
    });
    const knot = (id: string, x: number, y: number) => ({
      id,
      type: "flow.reroute",
      position: { x, y },
      data: { __reroute: true, __pure: true, __pins: reroutePins },
    });
    // Event → Log; Get feeds Log.First, and a two-knot chain that ends nowhere; a knot with no input feeds Log.Second.
    const before: GraphDocument = {
      nodes: [
        { id: "event", type: "event.begin", position: { x: 0, y: 0 }, data: { title: "Event", __pins: [pin("then", "exec", "out")] } },
        {
          id: "log",
          type: "debug.log",
          position: { x: 400, y: 300 },
          data: { title: "Log", __pins: [pin("exec", "exec", "in"), pin("first", "data", "in"), pin("second", "data", "in")] },
        },
        { id: "get", type: "math.get", position: { x: 50, y: 500 }, data: { title: "Get", __pure: true, __pins: [pin("value", "data", "out")] } },
        knot("tail1", 300, 600),
        knot("tail2", 400, 650),
        knot("orphan", 200, 200),
      ],
      edges: [
        wire("event", "then", "log", "exec"),
        wire("get", "value", "log", "first"),
        wire("get", "value", "tail1", "in"),
        wire("tail1", "out", "tail2", "in"),
        wire("orphan", "out", "log", "second"),
      ],
    };
    const onChange = vi.fn();
    let replaceSnapshot: (graph: GraphDocument) => void = () => {};
    function UndoableHost() {
      const [snapshot, setSnapshot] = useState(before);
      useEffect(() => {
        replaceSnapshot = setSnapshot;
      }, []);
      return (
        <GraphEditor
          sessionViewport={{ x: 0, y: 0, zoom: 1 }}
          initialGraph={snapshot}
          reroute={reroute}
          onChange={(next) => {
            onChange(next);
            setSnapshot(next);
          }}
        />
      );
    }
    const { container, getByTestId } = render(<UndoableHost />);
    // Nothing selected: Format lays out, and clears, the whole graph.
    fireEvent.click(getByTestId("graph-format"));

    expect(onChange).toHaveBeenCalledTimes(1);
    const formatted = lastGraph(onChange);
    expect(formatted.nodes.map((node) => node.id).sort()).toEqual(["event", "get", "log"]);
    expect(edgeEnds(formatted)).toEqual(["event.then>log.exec", "get.value>log.first"]);
    await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="tail1"]')).toBeNull());

    // The host's undo puts the graph from before Format back, knots and wires included.
    act(() => replaceSnapshot(before));
    await waitFor(() => expect(container.querySelectorAll(".react-flow__node")).toHaveLength(6));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("only moves the nodes without a reroute row", () => {
    const onChange = vi.fn();
    const { container, getByTestId } = renderGraph({ initialGraph: detourGraph(), onChange });
    formatFromEvent(container, getByTestId);

    expect(onChange).toHaveBeenCalledTimes(1);
    const graph = lastGraph(onChange);
    expect(graph.nodes.map((node) => node.id)).toEqual(["event", "log", "get", "add"]);
    expect(edgeEnds(graph)).toEqual(edgeEnds(detourGraph()));
    expect(graph.nodes.find((node) => node.id === "get")!.position).not.toEqual({ x: 50, y: 500 });
  });
});

describe("Reroute knot connections", () => {
  it("refuses tapping an exec output onto a knot that already feeds a data-only pin", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const graph: GraphDocument = {
        nodes: [
          { id: "make", type: "math.make", position: { x: 0, y: 0 }, data: { title: "Make", __pins: makePins } },
          { id: "knot", type: "flow.reroute", position: { x: 300, y: 0 }, data: { __reroute: true, __pins: reroutePins } },
          { id: "any", type: "util.any", position: { x: 600, y: 0 }, data: { title: "Any", __pins: [{ id: "y", name: "Y", kind: "data", direction: "in", type: wildcard }] } },
        ],
        edges: [wire("knot", "out", "any", "y")],
      };
      const { container } = renderGraph({ initialGraph: graph, onChange }, { tapToConnectEnabled: true });
      await findWire(container, "e:knot:out:any:y");
      const handle = (nodeId: string, pinId: string) =>
        container.querySelector(`.react-flow__node[data-id="${nodeId}"] .react-flow__handle[data-handleid="${pinId}"]`)!;
      fireEvent.click(handle("make", "then"));
      fireEvent.click(handle("knot", "in"));
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.click(handle("make", "value"));
      fireEvent.click(handle("knot", "in"));
      expect(edgeEnds(lastGraph(onChange))).toEqual(["knot.out>any.y", "make.value>knot.in"]);
    } finally {
      restore();
    }
  });
});

describe("Reroute knot", () => {
  it.each([
    { taps: "select, a tap on a knot's pin selects the knot", tapToConnectEnabled: false, selected: ["knot-a"] },
    { taps: "connect, a tap on a knot's pin chooses the pin", tapToConnectEnabled: true, selected: ["log"] },
  ])("while taps $taps", async ({ tapToConnectEnabled, selected }) => {
    const restore = stubMeasuredGraphLayout();
    try {
      const { container } = renderGraph({ initialGraph: knotChainGraph() }, { tapToConnectEnabled });
      const node = (id: string) => container.querySelector(`.react-flow__node[data-id="${id}"]`)!;
      await waitFor(() => expect(node("knot-a")).not.toBeNull());
      const selection = () => [...container.querySelectorAll(".react-flow__node.selected")].map((entry) => entry.getAttribute("data-id"));
      fireEvent.click(node("log").querySelector("[data-node-role]")!);
      expect(selection()).toEqual(["log"]);
      fireEvent.click(node("knot-a").querySelector('.react-flow__handle[data-handleid="in"]')!);
      expect(selection()).toEqual(selected);
    } finally {
      restore();
    }
  });

  it("draws its pins and outgoing wire in the type that reaches it through other knots", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const { container } = renderGraph({ initialGraph: knotChainGraph() });
      const knotB = await waitFor(() => {
        const found = container.querySelector('.react-flow__node[data-id="knot-b"] [aria-label="Reroute"]');
        expect(found).not.toBeNull();
        return found!;
      });
      expect(knotB.querySelector('.react-flow__handle[data-handleid="in"]')?.getAttribute("data-handlepos")).toBe("left");
      expect(knotB.querySelector('.react-flow__handle[data-handleid="out"]')?.getAttribute("data-handlepos")).toBe("right");
      const outGlyph = knotB.querySelector('.react-flow__handle[data-handleid="out"] [data-pin-shape]') as HTMLElement;
      expect(outGlyph.getAttribute("style")).toMatch(/color: var\(--pin-float\)/);
      // The outline is drawn in the carried type's colour too.
      expect((knotB as HTMLElement).style.borderColor).toBe("var(--pin-float)");
      expect((container.querySelector('.react-flow__node[data-id="knot-x"] [aria-label="Reroute"]') as HTMLElement).style.borderColor)
        .toBe("var(--pin-exec)");

      // The exec knot draws round pins in the exec colour (no diamonds), and its outgoing wire the exec stroke and width.
      const knotX = container.querySelector('.react-flow__node[data-id="knot-x"]')!;
      const execGlyph = knotX.querySelector('.react-flow__handle[data-handleid="out"] [data-pin-shape]')!;
      expect(execGlyph.getAttribute("data-pin-shape")).toBe("circle");
      expect(execGlyph.getAttribute("style")).toMatch(/color: var\(--pin-exec\)/);
      // Ordinary exec pins keep their diamond.
      expect(container.querySelector('.react-flow__node[data-id="log"] .react-flow__handle[data-handleid="exec"] [data-pin-shape]')?.getAttribute("data-pin-shape"))
        .toBe("diamond");
      const execPath = (await findWire(container, "e:knot-x:out:log:exec")).querySelector(".react-flow__edge-path") as SVGPathElement;
      expect(execPath.style.stroke).toBe("var(--pin-exec)");
      expect(execPath.style.strokeWidth).toBe("var(--graph-wire-exec, 5px)");
    } finally {
      restore();
    }
  });
});

describe("Cut Links", () => {
  function toggle(getByTestId: (id: string) => HTMLElement) {
    fireEvent.click(getByTestId("graph-cut-links"));
  }

  it("is chosen like the other tool modes, marking the canvas, and clicking it again keeps it", () => {
    const { getByTestId } = renderGraph({ initialGraph: wiredGraph() });
    const button = getByTestId("graph-cut-links");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(getByTestId("graph-editor").getAttribute("data-graph-tool")).toBeNull();
    toggle(getByTestId);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(getByTestId("graph-editor").getAttribute("data-graph-tool")).toBe("cut");
    expect(getByTestId("graph-editor").getAttribute("data-graph-mode")).toBe("cutLinks");
    toggle(getByTestId);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(getByTestId("graph-tool-pointer"));
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(getByTestId("graph-editor").getAttribute("data-graph-tool")).toBeNull();
  });

  it("removes only the clicked wire, without selecting it", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const onEdgeSelectionChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: wiredGraph(), onChange, onEdgeSelectionChange });
      const dataWire = await findWire(container, DATA_WIRE);
      toggle(getByTestId);
      fireEvent.click(dataWire);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(edgeEnds(lastGraph(onChange))).toEqual(["make.then>log.exec", "player.pose>output.pose"]);
      expect(onEdgeSelectionChange.mock.calls.every(([ids]) => (ids as string[]).length === 0)).toBe(true);
    } finally {
      restore();
    }
  });

  it("does not cut a wire a press panned across", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: wiredGraph(), onChange });
      const dataWire = await findWire(container, DATA_WIRE);
      toggle(getByTestId);
      dataWire.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
      fireEvent.click(dataWire, { clientX: 160, clientY: 100 });
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("removes every wire on a clicked pin, and deletes a clicked knot with its wires", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: knotChainGraph(), onChange });
      await findWire(container, "e:knot-x:out:log:exec");
      toggle(getByTestId);
      fireEvent.click(container.querySelector('.react-flow__node[data-id="make"] .react-flow__handle[data-handleid="value"]')!);
      expect(edgeEnds(lastGraph(onChange))).toEqual([
        "knot-a.out>knot-b.in",
        "knot-b.out>log.message",
        "knot-x.out>log.exec",
        "make.then>knot-x.in",
      ]);

      fireEvent.click(container.querySelector('.react-flow__node[data-id="knot-x"] [aria-label="Reroute"]')!);
      const graph = lastGraph(onChange);
      expect(graph.nodes.map((node) => node.id)).toEqual(["make", "knot-a", "knot-b", "log"]);
      expect(edgeEnds(graph)).toEqual(["knot-a.out>knot-b.in", "knot-b.out>log.message"]);
      expect(onChange).toHaveBeenCalledTimes(2);
    } finally {
      restore();
    }
  });

  it("cuts everything a plain drag on empty canvas crosses as one change, in place of the selection rectangle", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    let restoreHits = () => {};
    try {
      const onChange = vi.fn();
      const onSelectionChange = vi.fn();
      const { container, getByTestId, queryByTestId } = renderGraph({ initialGraph: wiredGraph(), onChange, onSelectionChange });
      const dataWire = await findWire(container, DATA_WIRE);
      const posePin = container.querySelector('.react-flow__node[data-id="output"] .react-flow__handle[data-handleid="pose"]')!;
      const node = container.querySelector('.react-flow__node[data-id="log"]')!;
      const pane = container.querySelector(".react-flow__pane")!;
      // The drag runs from x 20 to 300: a wire at 100, a pin at 200, an ordinary node at 260.
      restoreHits = stubElementFromPoint([[100, dataWire], [200, posePin], [260, node]], pane);
      toggle(getByTestId);
      // No hold: the press arms the blade, as Drag Select's press arms the selection box.
      act(() => pointer(pane, "pointerdown", 20, 20));
      act(() => pointer(pane, "pointermove", 150, 20));
      expect(queryByTestId("graph-marquee")).toBeNull();
      expect(getByTestId("graph-cut-trail").hasAttribute("hidden")).toBe(false);
      expect(dataWire.hasAttribute("data-cut-pending")).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
      act(() => {
        pointer(pane, "pointermove", 300, 20);
        pointer(pane, "pointerup", 300, 20);
      });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(edgeEnds(lastGraph(onChange))).toEqual(["make.then>log.exec"]);
      expect(lastGraph(onChange).nodes).toHaveLength(4);
      expect(getByTestId("graph-cut-trail").hasAttribute("hidden")).toBe(true);
      expect(container.querySelector("[data-cut-pending]")).toBeNull();
      expect(onSelectionChange.mock.calls.every(([ids]) => (ids as string[]).length === 0)).toBe(true);
    } finally {
      restoreHits();
      restoreLayout();
    }
  });

  it("cuts nothing when a second finger ends the drag", async () => {
    const restoreLayout = stubMeasuredGraphLayout();
    let restoreHits = () => {};
    try {
      const onChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: wiredGraph(), onChange });
      const dataWire = await findWire(container, DATA_WIRE);
      const pane = container.querySelector(".react-flow__pane")!;
      restoreHits = stubElementFromPoint([[100, dataWire]], pane);
      toggle(getByTestId);
      act(() => pointer(pane, "pointerdown", 20, 20));
      act(() => pointer(pane, "pointermove", 150, 20));
      expect(dataWire.hasAttribute("data-cut-pending")).toBe(true);
      act(() => {
        pointer(pane, "pointerdown", 200, 200, 2);
        pointer(pane, "pointerup", 150, 20);
      });
      expect(onChange).not.toHaveBeenCalled();
      expect(dataWire.hasAttribute("data-cut-pending")).toBe(false);
      expect(getByTestId("graph-cut-trail").hasAttribute("hidden")).toBe(true);
    } finally {
      restoreHits();
      restoreLayout();
    }
  });

  it("selects other nodes as usual", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const onSelectionChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: wiredGraph(), onChange, onSelectionChange });
      await findWire(container, DATA_WIRE);
      toggle(getByTestId);
      fireEvent.click(container.querySelector('.react-flow__node[data-id="log"]')!);
      await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith(["log"]));
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("with One Use, stays after a click that removed nothing and returns to the previous mode after a cut", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const graph = wiredGraph();
      graph.nodes.push({ id: "lone", type: "debug.log", position: { x: 0, y: 800 }, data: { title: "Lone", __pins: logPins } });
      const { container, getByTestId } = renderGraph({ initialGraph: graph, onChange }, { cutToolOneShot: true });
      await findWire(container, DATA_WIRE);
      fireEvent.click(getByTestId("graph-tool-drag-select"));
      toggle(getByTestId);
      fireEvent.click(container.querySelector('.react-flow__node[data-id="lone"] .react-flow__handle[data-handleid="exec"]')!);
      expect(onChange).not.toHaveBeenCalled();
      expect(getByTestId("graph-cut-links").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(container.querySelector(`.react-flow__edge[data-id="${DATA_WIRE}"]`)!);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(getByTestId("graph-cut-links").getAttribute("aria-pressed")).toBe("false");
      expect(getByTestId("graph-tool-drag-select").getAttribute("aria-pressed")).toBe("true");
    } finally {
      restore();
    }
  });

  it("is entered by its key and left for the previous mode by the key again or Escape, while the graph is engaged", () => {
    const { getByTestId } = renderGraph({ initialGraph: wiredGraph() });
    const editor = getByTestId("graph-editor");
    const mode = () => editor.getAttribute("data-graph-mode");
    const cutKey = () => fireEvent.keyDown(document, { key: "x", code: "KeyX", altKey: true });
    // Not engaged yet: the key belongs to another panel.
    cutKey();
    expect(mode()).toBe("pointer");
    fireEvent.pointerDown(editor);
    cutKey();
    expect([mode(), editor.getAttribute("data-graph-tool")]).toEqual(["cutLinks", "cut"]);
    cutKey();
    expect([mode(), editor.getAttribute("data-graph-tool")]).toEqual(["pointer", null]);
    fireEvent.click(getByTestId("graph-tool-pan"));
    cutKey();
    expect(mode()).toBe("cutLinks");
    expect(getByTestId("graph-tool-pan").getAttribute("aria-pressed")).toBe("false");
    cutKey();
    expect(mode()).toBe("pan");
    fireEvent.click(getByTestId("graph-tool-drag-select"));
    cutKey();
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    expect(mode()).toBe("dragSelect");
  });

  it("keeps the Pointer gestures on a read-only canvas while the session is in Cut Links", () => {
    const graph = wiredGraph();
    const { getByTestId, rerender, container, queryByTestId } = renderGraph({ initialGraph: graph });
    toggle(getByTestId);
    rerender(
      <GraphInteractionSettingsContext.Provider value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true }}>
        <GraphEditor initialGraph={graph} sessionViewport={{ x: 0, y: 0, zoom: 1 }} readOnly />
      </GraphInteractionSettingsContext.Provider>,
    );
    const editor = getByTestId("graph-editor");
    expect(editor.getAttribute("data-graph-tool")).toBeNull();
    expect(queryByTestId("graph-tool-rail")).toBeNull();
    expect(queryByTestId("graph-cut-trail")).toBeNull();
    // A plain drag on empty canvas pans as in Pointer: no blade, no selection box.
    const pane = container.querySelector(".react-flow__pane")!;
    act(() => {
      pointer(pane, "pointerdown", 20, 20);
      pointer(pane, "pointermove", 150, 20);
    });
    expect(queryByTestId("graph-marquee")).toBeNull();
    act(() => pointer(pane, "pointerup", 150, 20));
  });

  it("still drags a node, without cutting what it passes over", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: wiredGraph(), onChange });
      await findWire(container, DATA_WIRE);
      toggle(getByTestId);
      const node = container.querySelector<HTMLElement>('.react-flow__node[data-id="log"]')!;
      expect(node.classList.contains("draggable")).toBe(true);
      const before = node.style.transform;
      // React Flow's node drag (d3-drag) follows the press's window.
      const mouse = (target: EventTarget, type: string, clientX: number, clientY: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
        Object.defineProperty(event, "view", { value: window });
        target.dispatchEvent(event);
      };
      act(() => {
        mouse(node, "mousedown", 300, 40);
        mouse(window, "mousemove", 340, 90);
        mouse(window, "mousemove", 380, 140);
        mouse(window, "mouseup", 380, 140);
      });
      await waitFor(() => expect(node.style.transform).not.toBe(before));
      expect(getByTestId("graph-cut-trail").hasAttribute("hidden")).toBe(true);
      expect(onChange.mock.calls.every(([graph]) => (graph as GraphDocument).edges.length === 3)).toBe(true);
    } finally {
      restore();
    }
  });

  it("suppresses the wire double-click that would add a knot", async () => {
    const restore = stubMeasuredGraphLayout();
    try {
      const onChange = vi.fn();
      const { container, getByTestId } = renderGraph({ initialGraph: wiredGraph(), reroute, onChange });
      const dataWire = await findWire(container, DATA_WIRE);
      toggle(getByTestId);
      act(() => {
        dataWire.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 300, clientY: 200 }));
      });
      expect(container.querySelector('[aria-label="Reroute"]')).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("node header", () => {
  it("paints a header colour override with a contrasting title colour", async () => {
    const graph: GraphDocument = {
      nodes: [
        { id: "light", type: "reroute.declaration", position: { x: 0, y: 0 }, data: { title: "Light", __headerColor: "#ffee88", __pins: logPins } },
        { id: "dark", type: "reroute.usage", position: { x: 0, y: 300 }, data: { title: "Dark", __headerColor: "rgb(20, 30, 90)", __pins: logPins } },
      ],
      edges: [],
    };
    const { container } = renderGraph({ initialGraph: graph });
    const header = (id: string) => container.querySelector(`.react-flow__node[data-id="${id}"] [data-node-title]`) as HTMLElement;
    await waitFor(() => expect(header("light")).not.toBeNull());
    expect(header("light").style.backgroundColor).toBe("rgb(255, 238, 136)");
    expect(header("light").style.color).toBe("rgb(0, 0, 0)");
    expect(header("dark").style.color).toBe("rgb(255, 255, 255)");
    expect(header("dark").querySelector('[data-node-kind="namedReroute"]')).not.toBeNull();
  });

  it("heads a node with the role its host chose, and derives the role when the value names none", async () => {
    const graph: GraphDocument = {
      nodes: [
        { id: "chosen", type: "dialogue.say", position: { x: 0, y: 0 }, data: { title: "Say", __latent: true, __role: "flow", __pins: logPins } },
        { id: "unknown", type: "dialogue.say", position: { x: 0, y: 300 }, data: { title: "Say", __latent: true, __role: "loud", __pins: logPins } },
      ],
      edges: [],
    };
    const { container } = renderGraph({ initialGraph: graph });
    const shell = (id: string) => container.querySelector(`.react-flow__node[data-id="${id}"] [data-node-role]`) as HTMLElement;
    await waitFor(() => expect(shell("chosen")).not.toBeNull());
    expect(shell("chosen").dataset.nodeRole).toBe("flow");
    expect(shell("chosen").querySelector("[data-node-title]")!.classList.contains("bg-node-flow")).toBe(true);
    expect(shell("unknown").dataset.nodeRole).toBe("latent");
  });

  it("renames inline: Enter commits the new name, Escape cancels", async () => {
    const onNodeRenameCommit = vi.fn();
    const onNodeRenameCancel = vi.fn();
    const graph: GraphDocument = {
      nodes: [{ id: "named", type: "reroute.declaration", position: { x: 0, y: 0 }, data: { title: "Reroute", __pins: logPins } }],
      edges: [],
    };
    const props = { initialGraph: graph, renamingNodeId: "named", onNodeRenameCommit, onNodeRenameCancel };
    const first = renderGraph(props);
    const input = await waitFor(() => first.getByTestId("graph-node-rename") as HTMLInputElement);
    expect(document.activeElement).toBe(input);
    expect(input.closest(".nodrag")).not.toBeNull();
    fireEvent.change(input, { target: { value: "Albedo" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNodeRenameCommit).toHaveBeenCalledWith("named", "Albedo");
    first.unmount();

    const second = renderGraph(props);
    fireEvent.keyDown(await waitFor(() => second.getByTestId("graph-node-rename")), { key: "Escape" });
    expect(onNodeRenameCancel).toHaveBeenCalledTimes(1);
    expect(onNodeRenameCommit).toHaveBeenCalledTimes(1);
  });
});

describe("rename after Add Node", () => {
  function RenamingHost({ onCommit }: { onCommit: (nodeId: string, name: string) => void }) {
    const [renaming, setRenaming] = useState<string | null>(null);
    const [graph, setGraph] = useState<GraphDocument>({ nodes: [], edges: [] });
    return (
      <GraphEditor
        initialGraph={graph}
        onChange={setGraph}
        sessionViewport={{ x: 0, y: 0, zoom: 1 }}
        paletteNodes={[{ id: "reroute.declaration", title: "Reroute", category: "Reroute", pins: logPins }]}
        onPaletteNodeAdded={(_row, nodeId) => setRenaming(nodeId)}
        renamingNodeId={renaming}
        onNodeRenameCommit={(nodeId, name) => {
          onCommit(nodeId, name);
          setRenaming(null);
        }}
        onNodeRenameCancel={() => setRenaming(null)}
      />
    );
  }

  it("focuses the new node's name with its text selected once Add Node closes", async () => {
    const onCommit = vi.fn();
    const { getByTestId, queryByTestId } = render(<RenamingHost onCommit={onCommit} />);
    fireEvent.click(getByTestId("graph-add-node"));
    fireEvent.click(await waitFor(() => getByTestId("node-palette-item-reroute.declaration")));
    await waitFor(() => expect(queryByTestId("node-palette")).toBeNull());
    const input = await waitFor(() => {
      const field = getByTestId("graph-node-rename") as HTMLInputElement;
      expect(document.activeElement).toBe(field);
      return field;
    });
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Reroute".length]);
    fireEvent.change(input, { target: { value: "Albedo" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(expect.any(String), "Albedo");
  });

  it("still takes the focus of an Add Node that a busy editor closes late", () => {
    vi.useFakeTimers();
    const field = (open: boolean) => <>
      <button type="button">Add Node</button>
      {/* A window that is not modal, such as Play's tools, never holds the focus back. */}
      <div role="dialog" aria-label="Play Tools" />
      {open ? <div role="dialog" aria-modal="true" aria-label="Add Node"><input aria-label="Search" /></div> : null}
      <NodeRenameField title="NewEvent" onDone={vi.fn()} />
    </>;
    const { rerender, getByRole, getByTestId } = render(field(true));
    getByRole("textbox", { name: "Search" }).focus();
    // The second press of a double-click on the palette's row.
    pointer(getByRole("dialog", { name: "Add Node" }), "pointerdown", 0, 0);
    // Placing the node held the page for seconds; then the dialog closes and hands focus back to its button.
    vi.advanceTimersByTime(4_000);
    rerender(field(false));
    getByRole("button", { name: "Add Node" }).focus();
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(getByTestId("graph-node-rename"));
    // Later, focus that moves on by itself stays where it went.
    vi.advanceTimersByTime(4_000);
    getByRole("button", { name: "Add Node" }).focus();
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(getByRole("button", { name: "Add Node" }));
  });
});
