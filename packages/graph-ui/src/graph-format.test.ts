import { describe, expect, it } from "vitest";
import type { SerializedPin } from "./graph-types";
import {
  FORMAT_GAP_X,
  FORMAT_GAP_Y,
  formatGraphNodes,
  type FormatEdge,
  type FormatNode,
  type FormatOptions,
  type FormatResult,
  formatPinOffsetKey,
} from "./graph-format";
import { REROUTE_KNOT_SIZE } from "./graph-virtualize";

const execPins: SerializedPin[] = [
  {
    id: "execIn",
    name: "exec",
    kind: "exec",
    direction: "in",
    type: { kind: "exec" },
  },
  {
    id: "execOut",
    name: "then",
    kind: "exec",
    direction: "out",
    type: { kind: "exec" },
  },
];

const branchPins: SerializedPin[] = [
  {
    id: "execIn",
    name: "exec",
    kind: "exec",
    direction: "in",
    type: { kind: "exec" },
  },
  {
    id: "true",
    name: "true",
    kind: "exec",
    direction: "out",
    type: { kind: "exec" },
  },
  {
    id: "false",
    name: "false",
    kind: "exec",
    direction: "out",
    type: { kind: "exec" },
  },
];

const dataOutPins: SerializedPin[] = [
  {
    id: "value",
    name: "value",
    kind: "data",
    direction: "out",
    type: { kind: "string" },
  },
];

const execWithValueIn: SerializedPin[] = [
  execPins[0]!,
  {
    id: "value",
    name: "value",
    kind: "data",
    direction: "in",
    type: { kind: "string" },
  },
  execPins[1]!,
];

const twoDataInPins: SerializedPin[] = [
  execPins[0]!,
  {
    id: "first",
    name: "first",
    kind: "data",
    direction: "in",
    type: { kind: "float" },
  },
  {
    id: "second",
    name: "second",
    kind: "data",
    direction: "in",
    type: { kind: "float" },
  },
  execPins[1]!,
];

const execWithResultOut: SerializedPin[] = [
  execPins[0]!,
  execPins[1]!,
  {
    id: "result",
    name: "result",
    kind: "data",
    direction: "out",
    type: { kind: "string" },
  },
];

const dataInPins: SerializedPin[] = [
  {
    id: "value",
    name: "value",
    kind: "data",
    direction: "in",
    type: { kind: "string" },
  },
];

const dataThruPins: SerializedPin[] = [
  {
    id: "in",
    name: "in",
    kind: "data",
    direction: "in",
    type: { kind: "string" },
  },
  ...dataOutPins,
];

function node(
  id: string,
  x: number,
  y: number,
  pins: SerializedPin[] = execPins,
  size = { width: 100, height: 40 },
): FormatNode {
  return { id, position: { x, y }, pins, ...size };
}

function execEdge(
  source: string,
  target: string,
  sourceHandle = "execOut",
): FormatEdge {
  return { source, target, sourceHandle, targetHandle: "execIn" };
}

function dataEdge(
  source: string,
  target: string,
  targetHandle = "value",
  sourceHandle = "value",
): FormatEdge {
  return { source, target, sourceHandle, targetHandle };
}

const NODE_W = 100;
const NODE_H = 40;
const EXEC_STEP = NODE_W + FORMAT_GAP_X;
const HANG_Y = NODE_H + FORMAT_GAP_Y;

// A one-column parameter block moves its consumer right by that column's width and gap.
const BLOCK = NODE_W + FORMAT_GAP_X;
// A block's top below a consumer whose first data input is on the second pin row (after the
// exec row): that row's estimated bottom (47 + 2 × 44) plus the 64 gap.
const LANE = 199;
// Branch rows sit one and a half gaps apart, a little further than nodes within a block.
const ROW_GAP = 96;
// Separately laid out blocks (chains, sink groups) keep this far apart.
const BLOCK_GAP = 96;

/** The formatted nodes, for layouts that request no knots. */
function layout(
  nodes: FormatNode[],
  edges: readonly FormatEdge[],
  selectedIds: readonly string[],
  options?: FormatOptions,
): FormatNode[] {
  return formatGraphNodes(nodes, edges, selectedIds, options).nodes;
}

function pos(
  nodes: readonly FormatNode[],
  id: string,
): { x: number; y: number } {
  return nodes.find((entry) => entry.id === id)!.position;
}

function boxOf(entry: FormatNode): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return {
    x: entry.position.x,
    y: entry.position.y,
    width: entry.width ?? entry.measured?.width ?? NODE_W,
    height: entry.height ?? entry.measured?.height ?? NODE_H,
  };
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function expectNoOverlaps(nodes: readonly FormatNode[]): void {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      expect(boxesOverlap(boxOf(nodes[i]!), boxOf(nodes[j]!))).toBe(false);
    }
  }
}

describe("formatGraphNodes", () => {
  it("is a no-op for an isolated selected node", () => {
    const nodes = [node("solo", 40, 80)];
    expect(layout(nodes, [], ["solo"])).toEqual(nodes);
  });

  it("lays out a then-chain left to right from the selected origin", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90),
      node("c", 15, 200),
    ];
    const edges = [execEdge("a", "b"), execEdge("b", "c")];
    const next = layout(nodes, edges, ["a"]);
    expect(next.find((entry) => entry.id === "a")?.position).toEqual({
      x: 10,
      y: 20,
    });
    expect(next.find((entry) => entry.id === "b")?.position).toEqual({
      x: 10 + 100 + FORMAT_GAP_X,
      y: 20,
    });
    expect(next.find((entry) => entry.id === "c")?.position).toEqual({
      x: 10 + (100 + FORMAT_GAP_X) * 2,
      y: 20,
    });
  });

  it("stacks branch exec-out successors in one layer", () => {
    const nodes = [
      node("branch", 0, 0, branchPins),
      node("yes", 20, 40),
      node("no", 25, 10),
    ];
    const edges = [
      execEdge("branch", "yes", "true"),
      execEdge("branch", "no", "false"),
    ];
    const next = layout(nodes, edges, ["branch"]);
    const yes = next.find((entry) => entry.id === "yes")!;
    const no = next.find((entry) => entry.id === "no")!;
    // Branch outputs in pin order: True keeps the row, False's row comes next.
    expect(yes.position.x).toBe(100 + FORMAT_GAP_X);
    expect(no.position.x).toBe(100 + FORMAT_GAP_X);
    expect(yes.position.y).toBe(0);
    expect(no.position.y).toBe(40 + ROW_GAP);
  });

  it("keeps disconnected selected nodes in their columns instead of merging them onto one row", () => {
    const nodes = [
      node("keep", 0, 0),
      node("b", 80, 40),
      node("a", 20, 90),
    ];
    const next = layout(nodes, [], ["a", "b"]);
    expect(pos(next, "keep")).toEqual({ x: 0, y: 0 });
    expect(pos(next, "b")).toEqual({ x: 80, y: 40 });
    // a, laid out after b (top to bottom), moves straight down to keep the block gap below it.
    expect(pos(next, "a")).toEqual({ x: 20, y: 40 + NODE_H + BLOCK_GAP });
  });

  it("leaves the exec-in source of a selected mid-chain node in place", () => {
    const nodes = [node("a", 0, 0), node("b", 200, 40), node("c", 10, 300)];
    const edges = [execEdge("a", "b"), execEdge("b", "c")];
    const next = layout(nodes, edges, ["b"]);
    expect(pos(next, "a")).toEqual({ x: 0, y: 0 });
    expect(pos(next, "b")).toEqual({ x: 200, y: 40 });
    expect(pos(next, "c")).toEqual({ x: 200 + EXEC_STEP, y: 40 });
  });

  it("formats the whole graph when nothing is selected, leaving an isolated node where it is", () => {
    const nodes = [node("a", 0, 0)];
    expect(layout(nodes, [], [])).toEqual(nodes);
    const chain = [node("start", 10, 20), node("next", 0, 300), node("value", 0, -300, dataOutPins), node("sink", 900, 900, dataInPins), node("source", 0, 0, dataOutPins)];
    const edges = [execEdge("start", "next"), dataEdge("source", "sink")];
    const next = layout(chain, edges, []);
    expect(pos(next, "next")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    // The sink keeps its place and what feeds it comes in from the left, level with its pin.
    expect(pos(next, "sink")).toEqual({ x: 900, y: 900 });
    expect(pos(next, "source")).toEqual({ x: 900 - EXEC_STEP, y: 900 });
    expect(pos(next, "value")).toEqual({ x: 0, y: -300 });
  });

  it("places a data input below-left of a subsequent then-chain node, not on the exec row", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      node("get", 5, 200, dataOutPins),
    ];
    const edges = [execEdge("a", "b"), dataEdge("get", "b")];
    const next = layout(nodes, edges, ["a"]);
    expect(pos(next, "a")).toEqual({ x: 10, y: 20 });
    // b keeps the plain exec gap after a; its input hangs under a, a gap before b.
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "get")).toEqual({ x: 10, y: 20 + LANE });
    expectNoOverlaps(next);
  });

  it("counts an unmeasured node's Add Pin control as one more pin row when stacking below it", () => {
    // `upper` is unmeasured with one pin row per side: 47 + 44 + 5 = 96 tall, 140 with
    // the Add Pin row (47 + 2 × 44 + 5). `lower` feeds the next input and clears it by the gap.
    const stacked = (addPin: FormatNode["addPin"]) => {
      const nodes: FormatNode[] = [
        node("a", 0, 0),
        node("b", 0, 0, twoDataInPins),
        { id: "upper", position: { x: 0, y: 0 }, pins: dataThruPins, addPin },
        node("lower", 0, 0, dataOutPins),
      ];
      const edges = [
        execEdge("a", "b"),
        dataEdge("upper", "b", "first"),
        dataEdge("lower", "b", "second"),
      ];
      const next = layout(nodes, edges, ["a"]);
      return pos(next, "lower").y - pos(next, "upper").y;
    };
    expect(stacked(undefined)).toBe(96 + FORMAT_GAP_Y);
    expect(stacked({ side: "in", label: "Add Pin" })).toBe(140 + FORMAT_GAP_Y);
  });

  it("places a nested data input further left on its consumer's row, its wire level", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      node("get", 5, 200, [
        ...dataOutPins,
        {
          id: "in",
          name: "in",
          kind: "data",
          direction: "in",
          type: { kind: "string" },
        },
      ]),
      node("nested", 1, 300, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      dataEdge("get", "b"),
      dataEdge("nested", "get", "in"),
    ];
    const next = layout(nodes, edges, ["a"]);
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "get")).toEqual({ x: 10, y: 20 + LANE });
    // The chain of inputs runs on left on the same row, past the start of the exec row.
    expect(pos(next, "nested")).toEqual({ x: 10 - BLOCK, y: 20 + LANE });
    expectNoOverlaps(next);
  });

  it("moves a dangling data input but does not steal a source with incoming exec", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, twoDataInPins),
      node("get", 1, 2, dataOutPins),
      node("prev", 50, 50),
      node("stolen", 999, 888, [...execPins, ...dataOutPins]),
    ];
    const edges = [
      execEdge("a", "b"),
      dataEdge("get", "b", "first"),
      execEdge("prev", "stolen"),
      dataEdge("stolen", "b", "second"),
    ];
    const next = layout(nodes, edges, ["a"]);
    expect(pos(next, "stolen")).toEqual({ x: 999, y: 888 });
    expect(pos(next, "prev")).toEqual({ x: 50, y: 50 });
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "get")).toEqual({ x: 10, y: 20 + LANE });
  });

  it("stacks a consumer’s data inputs in pin order below the exec row", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, twoDataInPins),
      node("getSecond", 0, 0, dataOutPins),
      node("getFirst", 0, 200, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      dataEdge("getSecond", "b", "second"),
      dataEdge("getFirst", "b", "first"),
    ];
    const next = layout(nodes, edges, ["a"]);
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "getFirst")).toEqual({ x: 10, y: 20 + LANE });
    expect(pos(next, "getSecond")).toEqual({ x: 10, y: 20 + LANE + HANG_Y });
    expectNoOverlaps(next);
  });

  it("places a shared data input once, below-left of the earliest consumer", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      node("c", 15, 200, execWithValueIn),
      node("get", 5, 400, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      execEdge("b", "c"),
      dataEdge("get", "b"),
      dataEdge("get", "c"),
    ];
    const next = layout(nodes, edges, ["a"]);
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "c")).toEqual({ x: 10 + EXEC_STEP * 2, y: 20 });
    expect(pos(next, "get")).toEqual({ x: 10, y: 20 + LANE });
    expectNoOverlaps(next);
  });

  it("places data inputs of the selected start node below-left of it", () => {
    const nodes = [
      node("b", 200, 50, execWithValueIn),
      node("get", 0, 0, dataOutPins),
    ];
    const edges = [dataEdge("get", "b")];
    const next = layout(nodes, edges, ["b"]);
    expect(pos(next, "b")).toEqual({ x: 200, y: 50 });
    expect(pos(next, "get")).toEqual({
      x: 200 - NODE_W - FORMAT_GAP_X,
      y: 50 + LANE,
    });
    expectNoOverlaps(next);
  });

  it("places a call return-value pure below-left of its consumer, not on the exec row", () => {
    const nodes = [
      node("event", 10, 20),
      node("call", 12, 90, execWithResultOut),
      node("print", 15, 200, execWithValueIn),
      node("toUpper", 5, 400, dataThruPins),
    ];
    const edges = [
      execEdge("event", "call"),
      execEdge("call", "print"),
      dataEdge("call", "toUpper", "in", "result"),
      dataEdge("toUpper", "print", "value", "value"),
    ];
    const next = layout(nodes, edges, ["event"]);
    expect(pos(next, "event")).toEqual({ x: 10, y: 20 });
    expect(pos(next, "call")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "print")).toEqual({ x: 10 + EXEC_STEP * 2 + BLOCK, y: 20 });
    expect(pos(next, "toUpper").y).toBeGreaterThanOrEqual(20 + HANG_Y);
    expect(pos(next, "toUpper").x).toBe(10 + EXEC_STEP * 2);
    expectNoOverlaps(next);
  });

  it("formats only what feeds a selected pure node, never what it feeds", () => {
    const nodes = [
      node("get", 10, 20, dataOutPins),
      node("first", 0, 200, dataInPins),
      node("second", 0, 0, dataInPins),
    ];
    const edges = [
      dataEdge("get", "first"),
      dataEdge("get", "second"),
    ];
    expect(layout(nodes, edges, ["get"])).toEqual(nodes);
    // Selecting a consumer brings the source in from the left, level with its pin.
    const next = layout(nodes, edges, ["first"]);
    expect(pos(next, "first")).toEqual({ x: 0, y: 200 });
    expect(pos(next, "get")).toEqual({ x: -EXEC_STEP, y: 200 });
    expect(pos(next, "second")).toEqual({ x: 0, y: 0 });
  });

  it("does not pull exec consumers or successors when formatting from a pure node", () => {
    const nodes = [
      node("source", 500, 500, dataOutPins),
      node("get", 10, 20, dataThruPins),
      node("print", 200, 50, execWithValueIn),
      node("later", 400, 80),
    ];
    const edges = [dataEdge("source", "get", "in"), dataEdge("get", "print"), execEdge("print", "later")];
    const next = layout(nodes, edges, ["get"]);
    expect(pos(next, "get")).toEqual({ x: 10, y: 20 });
    expect(pos(next, "source")).toEqual({ x: 10 - EXEC_STEP, y: 20 });
    expect(pos(next, "print")).toEqual({ x: 200, y: 50 });
    expect(pos(next, "later")).toEqual({ x: 400, y: 80 });
  });

  it("formats two unconnected chain parents independently instead of merging onto one row", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90),
      node("c", 10, 400),
      node("d", 50, 480),
    ];
    const edges = [execEdge("a", "b"), execEdge("c", "d")];
    const next = layout(nodes, edges, ["a", "c"]);
    expect(pos(next, "a")).toEqual({ x: 10, y: 20 });
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "c")).toEqual({ x: 10, y: 400 });
    expect(pos(next, "d")).toEqual({ x: 10 + EXEC_STEP, y: 400 });
    expectNoOverlaps(next);
  });

  it("formats from the ancestor when two selected nodes share one then-chain", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90),
      node("c", 15, 200),
    ];
    const edges = [execEdge("a", "b"), execEdge("b", "c")];
    const next = layout(nodes, edges, ["a", "b"]);
    expect(pos(next, "a")).toEqual({ x: 10, y: 20 });
    expect(pos(next, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(next, "c")).toEqual({ x: 10 + EXEC_STEP * 2, y: 20 });
  });

    it("keeps branch exec stacked, False right under True, and hangs True's data under the branch", () => {
      const nodes = [
        node("branch", 0, 0, branchPins),
        node("yes", 20, 40, execWithValueIn),
        node("no", 25, 10),
        node("get", 1, 300, dataOutPins),
      ];
      const edges = [
        execEdge("branch", "yes", "true"),
        execEdge("branch", "no", "false"),
        dataEdge("get", "yes"),
      ];
      const next = layout(nodes, edges, ["branch"]);
      // True keeps the branch's row, the plain exec gap after it; its input hangs under the branch.
      expect(pos(next, "yes")).toEqual({ x: EXEC_STEP, y: 0 });
      expect(pos(next, "get")).toEqual({ x: 0, y: LANE });
      // False's row starts below what lies between the branch's right edge and its own.
      expect(pos(next, "no")).toEqual({ x: EXEC_STEP, y: NODE_H + ROW_GAP });
      expectNoOverlaps(next);
    });

    it("hangs a lower branch row's data under that row, using the space under earlier columns", () => {
      const nodes = [
        node("branch", 0, 0, branchPins),
        node("yes", 20, 40),
        node("no", 25, 10, execWithValueIn),
        node("get", 1, 300, dataOutPins),
      ];
      const edges = [
        execEdge("branch", "yes", "true"),
        execEdge("branch", "no", "false"),
        dataEdge("get", "no"),
      ];
      const next = layout(nodes, edges, ["branch"]);
      expect(pos(next, "yes")).toEqual({ x: EXEC_STEP, y: 0 });
      expect(pos(next, "no")).toEqual({ x: EXEC_STEP, y: NODE_H + ROW_GAP });
      // Under the branch, a gap before False, below False's first data lane.
      expect(pos(next, "get")).toEqual({ x: 0, y: NODE_H + ROW_GAP + LANE });
      expectNoOverlaps(next);
    });

    it("hangs data off both stacked branch execs without merging them onto one hang row", () => {
      const nodes = [
        node("branch", 0, 0, branchPins),
        node("yes", 20, 40, execWithValueIn),
        node("no", 25, 10, execWithValueIn),
        node("getNo", 1, 300, dataOutPins),
        node("getYes", 2, 400, dataOutPins),
      ];
      const edges = [
        execEdge("branch", "yes", "true"),
        execEdge("branch", "no", "false"),
        dataEdge("getNo", "no"),
        dataEdge("getYes", "yes"),
      ];
      const next = layout(nodes, edges, ["branch"]);
      expect(pos(next, "yes")).toEqual({ x: EXEC_STEP, y: 0 });
      expect(pos(next, "getYes")).toEqual({ x: 0, y: LANE });
      // False's block hangs under the branch too, so False's row starts below True's block.
      expect(pos(next, "no")).toEqual({ x: EXEC_STEP, y: LANE + NODE_H + ROW_GAP });
      expect(pos(next, "getNo")).toEqual({ x: 0, y: LANE + NODE_H + ROW_GAP + LANE });
      expectNoOverlaps(next);
    });

    it("keeps the hanging data of stacked branches apart", () => {
      const nodes = [
        node("branch", 0, 0, branchPins),
        node("yes", 20, 40, execWithValueIn),
        node("no", 25, 10, twoDataInPins),
        node("getFirst", 1, 300, dataOutPins),
        node("getSecond", 2, 320, dataOutPins),
        node("getYes", 3, 400, dataOutPins),
      ];
      const edges = [
        execEdge("branch", "yes", "true"),
        execEdge("branch", "no", "false"),
        dataEdge("getFirst", "no", "first"),
        dataEdge("getSecond", "no", "second"),
        dataEdge("getYes", "yes"),
      ];
      const next = layout(nodes, edges, ["branch"]);
      expect(pos(next, "yes")).toEqual({ x: EXEC_STEP, y: 0 });
      expect(pos(next, "no").y).toBe(pos(next, "getYes").y + NODE_H + ROW_GAP);
      expect(pos(next, "getSecond").y).toBe(pos(next, "getFirst").y + HANG_Y);
      expectNoOverlaps(next);
      expect(layout(next, edges, ["branch"])).toEqual(next);
    });

  it("shifts overlapping isolated selected nodes apart by the block gap", () => {
    const nodes = [node("a", 0, 0), node("b", 10, 10)];
    const next = layout(nodes, [], ["a", "b"]);
    expect(pos(next, "a")).toEqual({ x: 0, y: 0 });
    expect(pos(next, "b")).toEqual({ x: 10, y: NODE_H + BLOCK_GAP });
  });

  it("places an asymmetric merge after every incoming execution path", () => {
    const nodes = [
      node("branch", 10, 20, branchPins),
      node("merge", 0, 0),
      node("after", 0, 400),
      ...Array.from({ length: 8 }, (_, index) =>
        node(`long${index}`, 0, 100 + index * 10),
      ),
    ];
    const edges = [
      execEdge("branch", "merge", "true"),
      execEdge("branch", "long0", "false"),
      ...Array.from({ length: 7 }, (_, index) =>
        execEdge(`long${index}`, `long${index + 1}`),
      ),
      execEdge("long7", "merge"),
      execEdge("merge", "after"),
    ];
    const next = layout(nodes, edges, ["branch"]);
    expect(pos(next, "branch")).toEqual({ x: 10, y: 20 });
    for (const edge of edges) {
      expect(pos(next, edge.target).x).toBeGreaterThanOrEqual(
        pos(next, edge.source).x + NODE_W + FORMAT_GAP_X,
      );
    }
    expect(pos(next, "after").y).toBe(pos(next, "merge").y);
    expectNoOverlaps(next);
    expect(layout(next, edges, ["branch"])).toEqual(next);
  });

  it("keeps nested execution branches on continuous rows despite scrambled node positions", () => {
    const nodes = [
      node("root", 0, 0, branchPins),
      node("upper", 0, 10, branchPins),
      node("lower", 0, 20),
      node("upperFirst", 0, 200),
      node("upperSecond", 0, 300),
      node("upperFirstEnd", 0, 900),
      node("upperSecondEnd", 0, 0),
      node("lowerEnd", 0, -50),
    ];
    const edges = [
      execEdge("root", "upper", "true"),
      execEdge("root", "lower", "false"),
      execEdge("upper", "upperFirst", "true"),
      execEdge("upper", "upperSecond", "false"),
      execEdge("upperFirst", "upperFirstEnd"),
      execEdge("upperSecond", "upperSecondEnd"),
      execEdge("lower", "lowerEnd"),
    ];
    const next = layout(nodes, edges, ["root"]);
    expect(pos(next, "upperFirstEnd").y).toBe(pos(next, "upperFirst").y);
    expect(pos(next, "upperSecondEnd").y).toBe(pos(next, "upperSecond").y);
    expect(pos(next, "lowerEnd").y).toBe(pos(next, "lower").y);
    expect(pos(next, "lower").y).toBeGreaterThanOrEqual(
      pos(next, "upperSecondEnd").y + NODE_H + FORMAT_GAP_Y,
    );
    expectNoOverlaps(next);
    expect(layout(next, [...edges].reverse(), ["root"])).toEqual(next);
  });

  it("lays a deep pure input tree out on one row left of its consumer, past the exec row's start", () => {
    const nodes = [
      node("start", 10, 20),
      node("consumer", 30, 40, execWithValueIn),
      ...Array.from({ length: 12 }, (_, index) =>
        node(`pure${index}`, index * 20, index * 100, dataThruPins),
      ),
      {
        id: "wide",
        position: { x: 0, y: 0 },
        measured: { width: 250, height: 140 },
        pins: dataOutPins,
      },
      node("unrelated", 9999, 9999),
    ];
    const edges = [
      execEdge("start", "consumer"),
      dataEdge("pure0", "consumer"),
      ...Array.from({ length: 11 }, (_, index) =>
        dataEdge(`pure${index + 1}`, `pure${index}`, "in"),
      ),
      dataEdge("wide", "pure11", "in"),
    ];
    const next = layout(nodes, edges, ["start"]);
    const parameters = next.filter((entry) => entry.id.startsWith("pure") || entry.id === "wide");
    expect(new Set(parameters.map((entry) => entry.position.y)).size).toBe(1);
    // The exec gap stays plain; the chain runs on left of the start node.
    expect(pos(next, "consumer").x).toBe(pos(next, "start").x + EXEC_STEP);
    expect(pos(next, "wide").x + 250).toBeLessThan(pos(next, "start").x);
    for (const edge of edges.slice(1)) {
      const source = next.find((entry) => entry.id === edge.source)!;
      expect(source.position.x + boxOf(source).width + FORMAT_GAP_X)
        .toBeLessThanOrEqual(pos(next, edge.target).x);
    }
    expect(pos(next, "consumer").y).toBe(pos(next, "start").y);
    expect(next.find((entry) => entry.id === "unrelated")).toBe(nodes[nodes.length - 1]);
    expect(pos(nodes, "consumer")).toEqual({ x: 30, y: 40 });
    expectNoOverlaps(next);
    expect(layout(next, edges, ["start"])).toEqual(next);
  });

  it("keeps dense branch parameter groups separate, each branch row below the group above it", () => {
    const nodes = [node("root", 0, 0)];
    const edges: FormatEdge[] = [];
    for (let index = 0; index < 72; index++) {
      nodes.push(
        node(`consumer${index}`, 0, index, twoDataInPins),
        node(`first${index}`, 0, 0, dataOutPins),
        node(`second${index}`, 0, 0, dataOutPins),
      );
      edges.push(
        execEdge("root", `consumer${index}`),
        dataEdge(`first${index}`, `consumer${index}`, "first"),
        dataEdge(`second${index}`, `consumer${index}`, "second"),
      );
    }
    const next = layout(nodes, edges, ["root"]);
    expect(pos(next, "consumer0").y).toBe(0);
    for (let index = 0; index < 72; index++) {
      if (index > 0) {
        expect(pos(next, `consumer${index}`).y).toBe(pos(next, `second${index - 1}`).y + NODE_H + ROW_GAP);
      }
      expect(pos(next, `first${index}`).y).toBe(pos(next, `consumer${index}`).y + LANE);
      expect(pos(next, `second${index}`).y - pos(next, `first${index}`).y).toBe(HANG_Y);
    }
    expectNoOverlaps(next);
    expect(layout(next, edges, ["root"])).toEqual(next);
  });

  it("places a shared pure dependency before both its direct and indirect consumers", () => {
    const nodes = [
      node("consumer", 500, 50, twoDataInPins),
      node("shared", 0, 0, dataOutPins),
      node("derived", 0, 100, dataThruPins),
    ];
    const edges = [
      dataEdge("shared", "consumer", "first"),
      dataEdge("derived", "consumer", "second"),
      dataEdge("shared", "derived", "in"),
    ];
    const next = layout(nodes, edges, ["consumer"]);
    expect(pos(next, "shared").x + NODE_W + FORMAT_GAP_X).toBeLessThanOrEqual(
      pos(next, "derived").x,
    );
    expect(pos(next, "derived").x + NODE_W + FORMAT_GAP_X).toBeLessThanOrEqual(
      pos(next, "consumer").x,
    );
    expectNoOverlaps(next);
    expect(layout(next, edges, ["consumer"])).toEqual(next);
  });

  it("lays a long pure chain out level from its sink, every source left of what it feeds", () => {
    const nodes = [
      ...Array.from({ length: 9 }, (_, index) =>
        node(`pure${index}`, 0, index * 100, dataThruPins),
      ),
      node("merge", 0, -100, twoDataInPins.filter((pin) => pin.kind === "data")),
    ];
    const edges = [
      ...Array.from({ length: 8 }, (_, index) =>
        dataEdge(`pure${index}`, `pure${index + 1}`, "in"),
      ),
      dataEdge("pure0", "merge", "second"),
      dataEdge("pure8", "merge", "first"),
    ];
    const next = layout(nodes, edges, ["merge"]);
    expect(pos(next, "merge")).toEqual({ x: 0, y: -100 });
    for (const edge of edges) {
      expect(pos(next, edge.source).x + NODE_W + FORMAT_GAP_X)
        .toBeLessThanOrEqual(pos(next, edge.target).x);
    }
    // The chain into First runs level all the way.
    for (let index = 0; index < 9; index++) expect(pos(next, `pure${index}`).y).toBe(-100);
    expectNoOverlaps(next);
    expect(layout(next, edges, ["merge"])).toEqual(next);
  });

  it("formats a selected execution cycle once instead of discarding all selected roots", () => {
    const nodes = [node("a", 0, 0), node("b", 0, 0), node("c", 0, 0)];
    const edges = [execEdge("a", "b"), execEdge("b", "c"), execEdge("c", "a")];
    const next = layout(nodes, edges, ["b", "a"]);
    expect(pos(next, "a")).toEqual({ x: 0, y: 0 });
    expect(pos(next, "b").x).toBeGreaterThan(pos(next, "a").x);
    expect(pos(next, "c").x).toBeGreaterThan(pos(next, "b").x);
    expectNoOverlaps(next);
    expect(layout(next, edges, ["b", "a"])).toEqual(next);
  });

  it("keeps a shared parameter with the first independently selected chain", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 0, 0, execWithValueIn),
      node("c", 10, 400),
      node("d", 0, 0, execWithValueIn),
      node("shared", 0, 800, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      execEdge("c", "d"),
      dataEdge("shared", "b"),
      dataEdge("shared", "d"),
    ];
    const next = layout(nodes, edges, ["c", "a"]);
    expect(pos(next, "shared")).toEqual({ x: 10, y: 20 + LANE });
    expect(pos(next, "c")).toEqual({ x: 10, y: 400 });
    expectNoOverlaps(next);
    expect(layout(next, edges, ["a", "c"])).toEqual(next);
  });

  it("keeps a shortcut merge stable after its longer path becomes aligned", () => {
    const nodes = [node("root", 0, 0), node("z", 0, 10), node("a", 0, 100)];
    const edges = [execEdge("root", "z"), execEdge("root", "a"), execEdge("z", "a")];
    const next = layout(nodes, edges, ["root"]);
    expect(pos(next, "z").y).toBe(pos(next, "a").y);
    expect(layout(next, edges, ["root"])).toEqual(next);
  });

  it("formats selected roots that converge using the full length of both paths", () => {
    const nodes = [
      node("first", 10, 20),
      node("second", 10, 300),
      node("long0", 0, 400),
      node("long1", 0, 500),
      node("merge", 0, 0),
      node("after", 0, 100),
    ];
    const edges = [
      execEdge("first", "merge"),
      execEdge("second", "long0"),
      execEdge("long0", "long1"),
      execEdge("long1", "merge"),
      execEdge("merge", "after"),
    ];
    const next = layout(nodes, edges, ["second", "first"]);
    expect(pos(next, "first")).toEqual({ x: 10, y: 20 });
    for (const edge of edges) {
      expect(pos(next, edge.source).x + NODE_W + FORMAT_GAP_X)
        .toBeLessThanOrEqual(pos(next, edge.target).x);
    }
    expectNoOverlaps(next);
    expect(layout(next, edges, ["first", "second"])).toEqual(next);
  });

  it("honors both selected sinks and execution walks without moving shared nodes twice", () => {
    const nodes = [
      node("pure", 0, 0, dataOutPins),
      node("consumer", 100, 100, execWithValueIn),
      node("after", 0, 999),
      node("otherConsumer", 0, -200, dataInPins),
    ];
    const edges = [
      dataEdge("pure", "consumer"),
      dataEdge("pure", "otherConsumer"),
      execEdge("consumer", "after"),
    ];
    const next = layout(nodes, edges, ["otherConsumer", "consumer"]);
    expect(pos(next, "consumer")).toEqual({ x: 100, y: 100 });
    expect(pos(next, "after")).toEqual({ x: 100 + EXEC_STEP, y: 100 });
    // Pure is the exec node's parameter (exec chains go first); the sink keeps its place.
    expect(pos(next, "pure")).toEqual({ x: 100 - EXEC_STEP, y: 100 + LANE });
    expect(pos(next, "otherConsumer")).toEqual({ x: 0, y: -200 });
    expectNoOverlaps(next);
    expect(layout(next, edges, ["consumer", "otherConsumer"])).toEqual(next);
  });
});

const wildcard = { kind: "resolvingWildcard" };
const knotPins: SerializedPin[] = [
  { id: "in", name: "In", kind: "data", direction: "in", type: wildcard, anyKind: true },
  { id: "out", name: "Out", kind: "data", direction: "out", type: wildcard, anyKind: true },
];

describe("formatGraphNodes with Reroute knots", () => {
  const bound = (kind: string) => (nodeId: string) => (nodeId === "knot" ? { kind } : undefined);

  it("lays out an exec knot's wire as the direct wire, and removes the knot the clear wire no longer needs", () => {
    const nodes = [node("a", 10, 20), { id: "knot", position: { x: 40, y: 300 }, pins: knotPins, reroute: true }, node("b", 12, 90)];
    const edges = [
      { source: "a", sourceHandle: "execOut", target: "knot", targetHandle: "in" },
      { source: "knot", sourceHandle: "out", target: "b", targetHandle: "execIn" },
    ];
    const result = formatGraphNodes(nodes, edges, ["a"], { displayType: bound("exec"), insertKnots: true });
    expect(pos(result.nodes, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(result.removed).toEqual(["knot"]);
    expect(result.wires).toEqual([{ source: "a", sourceHandle: "execOut", target: "b", targetHandle: "execIn" }]);
    expect(result.knots).toEqual([]);
  });

  const knotNode = (id: string, x: number, y: number): FormatNode => ({
    id,
    position: { x, y },
    pins: knotPins,
    reroute: true,
  });

  it("removes a knot from a clear wire, gives the direct wire back, and lays out as without it", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      knotNode("knot", 5, 200),
      node("get", 1, 300, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      dataEdge("knot", "b", "value", "out"),
      dataEdge("get", "knot", "in"),
    ];
    const result = formatGraphNodes(nodes, edges, ["a"], {
      displayType: bound("string"),
      insertKnots: true,
    });
    const direct = layout(
      nodes.filter((entry) => entry.id !== "knot"),
      [execEdge("a", "b"), dataEdge("get", "b")],
      ["a"],
    );
    for (const id of ["a", "b", "get"]) {
      expect(pos(result.nodes, id)).toEqual(pos(direct, id));
    }
    expect(pos(result.nodes, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(result.nodes, "get")).toEqual({ x: 10, y: 20 + LANE });
    expect(result.removed).toEqual(["knot"]);
    expect(result.nodes.map((entry) => entry.id)).not.toContain("knot");
    expect(result.wires).toEqual([{ source: "get", sourceHandle: "value", target: "b", targetHandle: "value" }]);
    expect(result.knots).toEqual([]);
  });

  it("reads a chain of knots as one wire, and removes them all from a wire that runs clear", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      knotNode("first", 5, 200),
      knotNode("second", 300, 400),
      node("get", 1, 300, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      dataEdge("get", "first", "in"),
      dataEdge("first", "second", "in", "out"),
      dataEdge("second", "b", "value", "out"),
    ];
    const result = formatGraphNodes(nodes, edges, ["a"], { displayType: bound("string"), insertKnots: true });
    const direct = layout(nodes.filter((entry) => !entry.reroute), [execEdge("a", "b"), dataEdge("get", "b")], ["a"]);
    for (const id of ["a", "b", "get"]) expect(pos(result.nodes, id)).toEqual(pos(direct, id));
    expect(result.knots).toEqual([]);
    expect([...result.removed].sort()).toEqual(["first", "second"]);
    expect(result.wires).toEqual([{ source: "get", sourceHandle: "value", target: "b", targetHandle: "value" }]);
  });

  it("reads a knot that feeds several inputs as its source's wires, and removes it where they run clear", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      node("c", 14, 160, execWithValueIn),
      knotNode("knot", 5, 200),
      node("get", 1, 300, dataOutPins),
    ];
    const edges = [
      execEdge("a", "b"),
      execEdge("b", "c"),
      dataEdge("knot", "b", "value", "out"),
      dataEdge("knot", "c", "value", "out"),
      dataEdge("get", "knot", "in"),
    ];
    const result = formatGraphNodes(nodes, edges, ["a"], {
      displayType: bound("string"),
      insertKnots: true,
    });
    // get is b's input (the earliest reader), under a; its wire to c runs clear under b.
    expect(pos(result.nodes, "b")).toEqual({ x: 10 + EXEC_STEP, y: 20 });
    expect(pos(result.nodes, "c")).toEqual({ x: 10 + EXEC_STEP * 2, y: 20 });
    expect(pos(result.nodes, "get")).toEqual({ x: 10, y: 20 + LANE });
    expect(result.removed).toEqual(["knot"]);
    expect(result.wires).toEqual([
      { source: "get", sourceHandle: "value", target: "b", targetHandle: "value" },
      { source: "get", sourceHandle: "value", target: "c", targetHandle: "value" },
    ]);
    expect(result.knots).toEqual([]);
  });

  it("moves a selected wall out of the chain's block instead of routing around it", () => {
    const nodes = [
      node("a", 10, 20),
      node("b", 12, 90, execWithValueIn),
      node("c", 14, 160, execWithValueIn),
      node("get", 1, 300, dataOutPins),
      // A selected wall across every route from get to c: a block of its own, laid out after the chain.
      node("wall", 370, -2000, [], { width: 40, height: 4000 }),
    ];
    const edges = [
      execEdge("a", "b"),
      execEdge("b", "c"),
      dataEdge("get", "b"),
      dataEdge("get", "c"),
    ];
    const result = formatGraphNodes(nodes, edges, ["a", "wall"], { insertKnots: true });
    expect(pos(result.nodes, "get")).toEqual({ x: 10, y: 20 + LANE });
    expect(pos(result.nodes, "c")).toEqual({ x: 10 + EXEC_STEP * 2, y: 20 });
    // Straight down, the block gap below the chain's lowest node (get).
    expect(pos(result.nodes, "wall")).toEqual({ x: 370, y: 20 + LANE + NODE_H + BLOCK_GAP });
    expect(result.knots).toEqual([]);
  });

  describe("a wire that passes close to a node", () => {
    // a → b → o → c. get (b's input, under a) feeds b.Value and c.Value, which is 400 below c's
    // top, so get's wire into c drops from (110, 156) to (630, 420). o, a tall exec node level with
    // b, hangs over that curve: with its bottom at 340 the curve passes about 17 units from its box;
    // at 360 it would run into it.
    function crowdedGraph(obstacleBottom: number): { nodes: FormatNode[]; edges: FormatEdge[]; cWire: FormatEdge } {
      const cWire = { id: "get-c", ...dataEdge("get", "c") };
      const oPins = { [formatPinOffsetKey("in", "execIn")]: 69, [formatPinOffsetKey("out", "execOut")]: 69 };
      return {
        nodes: [
          node("a", 10, 20, [execPins[1]!]),
          { ...node("b", 0, 0, execWithValueIn, { width: 100, height: 92 }), pinOffsets: { [formatPinOffsetKey("in", "value")]: 30 } },
          { ...node("o", 0, 0, execPins, { width: 60, height: obstacleBottom - 20 }), pinOffsets: oPins },
          { ...node("c", 0, 0, execWithValueIn, { width: 100, height: 450 }), pinOffsets: { [formatPinOffsetKey("in", "value")]: 400 } },
          { ...node("get", 0, 0, dataOutPins), pinOffsets: { [formatPinOffsetKey("out", "value")]: 20 } },
        ],
        edges: [execEdge("a", "b"), execEdge("b", "o"), execEdge("o", "c"), dataEdge("get", "b"), cWire],
        cWire,
      };
    }
    // How close get's wire into c (through any knots) comes to o.
    const distanceToO = (nodes: FormatNode[], edges: FormatEdge[]) => {
      const toC = edges.filter((edge) => edge.targetHandle !== "execIn" && (edge.target === "c" || edge.target.startsWith("knot")));
      return Math.min(...wireClearances(nodes, toC).filter((entry) => entry.node === "o").map((entry) => entry.distance));
    };

    it("stays direct, however long, while it keeps clear of the node", () => {
      const { nodes, edges } = crowdedGraph(340);
      const result = formatGraphNodes(nodes, edges, ["a"], { insertKnots: true });
      expect(pos(result.nodes, "o")).toEqual({ x: 450, y: 20 });
      expect(pos(result.nodes, "get")).toEqual({ x: 10, y: 136 });
      expect(pos(result.nodes, "c")).toEqual({ x: 630, y: 20 });
      expect(result.knots).toEqual([]);
      expect(distanceToO(result.nodes, edges)).toBeGreaterThan(8);
    });

    it("takes one knot, at its input's height beside its output, when it would run through the node", () => {
      const { nodes, edges, cWire } = crowdedGraph(360);
      const result = formatGraphNodes(nodes, edges, ["a"], { insertKnots: true });
      // In the gap after get, level with c.Value (20 + 400), so the wire drops once and runs level.
      expect(result.knots).toEqual([{ edge: cWire, positions: [{ x: 110 + FORMAT_GAP_X / 2 - REROUTE_KNOT_SIZE.width / 2, y: 420 - REROUTE_KNOT_SIZE.height / 2 }] }]);
      const knotted = withKnots(result, edges);
      expect(distanceToO(knotted.nodes, knotted.edges)).toBeGreaterThanOrEqual(8);
      expectNoBackwardWires(knotted.nodes, knotted.edges);
    });

    it("changes nothing when formatted again with its knot in place", () => {
      const { nodes, edges } = crowdedGraph(360);
      const first = formatGraphNodes(nodes, edges, ["a"], { insertKnots: true });
      expect(first.knots).toHaveLength(1);
      const knotted = withKnots(first, edges);
      const second = formatGraphNodes(knotted.nodes, knotted.edges, ["a"], { insertKnots: true });
      expect(second).toEqual({ nodes: knotted.nodes, knots: [], removed: [], wires: [] });
    });
  });
});

describe("formatGraphNodes and nodes it does not lay out", () => {
  // a → b → c; get feeds b and c, so it hangs in b's block and its wire into c runs under b.
  const chain = [node("a", 10, 20), node("b", 0, 0, execWithValueIn), node("c", 0, 0, execWithValueIn), node("get", 0, 0, dataOutPins)];
  const edges = [execEdge("a", "b"), execEdge("b", "c"), dataEdge("get", "b"), dataEdge("get", "c")];

  it("lays a chain out across unrelated nodes as if they were not there, with no knots", () => {
    const alone = formatGraphNodes(chain, edges, ["a"], { insertKnots: true });
    // Two unrelated nodes stacked on each other, one where get goes and one across get's wire to c
    // and on c's spot: neither moves, pushes a member down or bends a wire.
    const unrelated = [node("under", 10, 219, dataOutPins), node("over", 20, 229, dataOutPins), node("across", 230, 0, [], { width: 300, height: 300 })];
    const crowded = formatGraphNodes([...chain, ...unrelated], edges, ["a"], { insertKnots: true });
    expect(crowded.knots).toEqual([]);
    expect(alone.knots).toEqual([]);
    for (const id of ["a", "b", "c", "get"]) expect(pos(crowded.nodes, id)).toEqual(pos(alone.nodes, id));
    expect(pos(crowded.nodes, "get")).toEqual({ x: 10, y: 20 + LANE });
    expect(pos(crowded.nodes, "c")).toEqual({ x: 10 + EXEC_STEP * 2, y: 20 });
    for (const entry of unrelated) expect(pos(crowded.nodes, entry.id)).toEqual(entry.position);
  });
});

describe("formatGraphNodes with several blocks", () => {
  /** Bounds of the given nodes after Format. */
  const boundsOf = (nodes: readonly FormatNode[], ids: readonly string[]) => {
    const boxes = ids.map((id) => boxOf(nodes.find((entry) => entry.id === id)!));
    const x = Math.min(...boxes.map((box) => box.x));
    const y = Math.min(...boxes.map((box) => box.y));
    return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
  };
  /** Every pair of blocks keeps the block gap apart across or down. */
  const expectBlocksApart = (nodes: readonly FormatNode[], blocks: readonly (readonly string[])[]) => {
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const a = boundsOf(nodes, blocks[i]!);
        const b = boundsOf(nodes, blocks[j]!);
        const apart =
          b.x - (a.x + a.width) >= BLOCK_GAP || a.x - (b.x + b.width) >= BLOCK_GAP ||
          b.y - (a.y + a.height) >= BLOCK_GAP || a.y - (b.y + b.height) >= BLOCK_GAP;
        expect(apart, `${blocks[i]!.join()} and ${blocks[j]!.join()}`).toBe(true);
      }
    }
  };

  it("moves a chain whose row would run between another chain's nodes below that chain's block", () => {
    // first's block reaches down to get (199..239 below its row); second's row, at 150, would pass
    // between first and get without touching either.
    const nodes = [
      node("first", 0, 0),
      node("then", 0, 0, execWithValueIn),
      node("get", 0, 0, dataOutPins),
      node("second", -300, 150),
      node("next", 0, 0),
    ];
    const edges = [execEdge("first", "then"), dataEdge("get", "then"), execEdge("second", "next")];
    for (const selected of [["first", "second"], []]) {
      const next = layout(nodes, edges, selected);
      expect(pos(next, "first")).toEqual({ x: 0, y: 0 });
      expect(pos(next, "get")).toEqual({ x: 0, y: LANE });
      expect(pos(next, "second")).toEqual({ x: -300, y: LANE + NODE_H + BLOCK_GAP });
      expect(pos(next, "next")).toEqual({ x: -300 + EXEC_STEP, y: LANE + NODE_H + BLOCK_GAP });
      expectBlocksApart(next, [["first", "then", "get"], ["second", "next"]]);
    }
  });

  it("keeps three overlapping roots in their top-to-bottom order, each a block gap below the last", () => {
    const nodes = [node("r2", 20, 20), node("s2", 0, 0), node("r0", 0, 0), node("s0", 0, 0), node("r1", 10, 10), node("s1", 0, 0)];
    const edges = [execEdge("r0", "s0"), execEdge("r1", "s1"), execEdge("r2", "s2")];
    const next = layout(nodes, edges, []);
    expect(pos(next, "r0")).toEqual({ x: 0, y: 0 });
    expect(pos(next, "r1")).toEqual({ x: 10, y: NODE_H + BLOCK_GAP });
    expect(pos(next, "r2")).toEqual({ x: 20, y: 2 * (NODE_H + BLOCK_GAP) });
    expect(pos(next, "s2")).toEqual({ x: 20 + EXEC_STEP, y: 2 * (NODE_H + BLOCK_GAP) });
  });

  it("leaves roots that already keep the block gap where they are", () => {
    const nodes = [
      node("a", 0, 0),
      node("b", 0, 0),
      // Exactly the block gap below a's row, and the block gap right of b.
      node("c", 0, NODE_H + BLOCK_GAP),
      node("d", 0, 0),
      node("e", EXEC_STEP + NODE_W + BLOCK_GAP, 0),
      node("f", 0, 0),
    ];
    const edges = [execEdge("a", "b"), execEdge("c", "d"), execEdge("e", "f")];
    const next = layout(nodes, edges, []);
    expect(pos(next, "a")).toEqual({ x: 0, y: 0 });
    expect(pos(next, "c")).toEqual({ x: 0, y: NODE_H + BLOCK_GAP });
    expect(pos(next, "e")).toEqual({ x: EXEC_STEP + NODE_W + BLOCK_GAP, y: 0 });
  });

  it("moves a sink tree that would overlap an earlier one below it, as one", () => {
    const nodes = [
      node("sink1", 500, 0, dataInPins),
      node("source1", 0, 0, dataOutPins),
      node("sink2", 300, 50, dataInPins),
      node("source2", 0, 0, dataOutPins),
    ];
    const edges = [dataEdge("source1", "sink1"), dataEdge("source2", "sink2")];
    const next = layout(nodes, edges, ["sink1", "sink2"]);
    expect(pos(next, "sink1")).toEqual({ x: 500, y: 0 });
    expect(pos(next, "source1")).toEqual({ x: 500 - EXEC_STEP, y: 0 });
    expect(pos(next, "sink2")).toEqual({ x: 300, y: NODE_H + BLOCK_GAP });
    expect(pos(next, "source2")).toEqual({ x: 300 - EXEC_STEP, y: NODE_H + BLOCK_GAP });
  });

  it("keeps the next block clear of the knots the block above it routes below its nodes", () => {
    // a → b → wall → c; get (in b's block) feeds c's Value, 280 below c's top, so its wire takes a
    // knot under the wall, below every node of the block. d → e is a separate chain below.
    const top = { [formatPinOffsetKey("in", "execIn")]: 69, [formatPinOffsetKey("out", "execOut")]: 69 };
    const nodes: FormatNode[] = [
      node("a", 10, 20, [execPins[1]!]),
      node("b", 0, 0, execWithValueIn),
      { ...node("wall", 0, 0, execPins, { width: 100, height: 300 }), pinOffsets: top },
      { ...node("c", 0, 0, execWithValueIn, { width: 100, height: 300 }), pinOffsets: { ...top, [formatPinOffsetKey("in", "value")]: 280 } },
      node("get", 0, 0, dataOutPins),
      node("d", 0, 330),
      node("e", 0, 0),
    ];
    const edges = [execEdge("a", "b"), execEdge("b", "wall"), execEdge("wall", "c"), dataEdge("get", "b"), dataEdge("get", "c"), execEdge("d", "e")];
    const result = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    const knots = result.knots.flatMap((knot) => knot.positions.map((at) => ({ ...at, ...REROUTE_KNOT_SIZE })));
    expect(knots).toHaveLength(1);
    const first = boundsOf(result.nodes, ["a", "b", "wall", "c", "get"]);
    const second = boundsOf(result.nodes, ["d", "e"]);
    // The knot lies below the first block's nodes (320), yet the second block keeps the gap from it.
    expect(knots[0]!.y).toBeGreaterThan(first.y + first.height);
    const inflated = { x: second.x - BLOCK_GAP, y: second.y - BLOCK_GAP, width: second.width + 2 * BLOCK_GAP, height: second.height + 2 * BLOCK_GAP };
    for (const knot of knots) {
      expect(boxesOverlap(knot, inflated)).toBe(false);
      for (const entry of result.nodes) expect(boxesOverlap(knot, boxOf(entry)), entry.id).toBe(false);
    }
    expect(pos(result.nodes, "d")).toEqual({ x: 0, y: knots[0]!.y + REROUTE_KNOT_SIZE.height + BLOCK_GAP });
    // Formatted again with its knot in place, nothing moves.
    const knotted = withKnots(result, edges);
    const again = formatGraphNodes(knotted.nodes, knotted.edges, [], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });

  it("leaves a loose sink that shares a value with a chain where the first Format put it", () => {
    // Level with get, which print's block placed, first would sit in that block and take last down with every Format.
    let next = [
      node("get", 0, 0, dataOutPins),
      node("print", 0, 0, execWithValueIn),
      node("first", 0, 0, dataThruPins),
      node("last", 220, 60, dataThruPins),
    ];
    const edges = [dataEdge("get", "print"), dataEdge("get", "first", "in"), dataEdge("first", "last", "in")];
    const below = LANE + NODE_H + BLOCK_GAP;
    for (let round = 0; round < 3; round++) {
      next = layout(next, edges, []);
      expect(next.map((entry) => [entry.id, entry.position.x, entry.position.y])).toEqual([
        ["get", -BLOCK, LANE],
        ["print", 0, 0],
        ["first", 0, below],
        ["last", BLOCK, below],
      ]);
    }
  });

  it("formats a whole graph of tangled chains, sinks and lone nodes into separate blocks that overlap nothing", () => {
    const nodes = [
      node("event1", 0, 0),
      node("call1", 0, 0, execWithValueIn),
      node("value1", 0, 0, dataOutPins),
      node("branch", 0, 0, branchPins),
      node("yes", 0, 0),
      node("no", 0, 0),
      node("event2", 60, 30),
      node("call2", 300, 10, twoDataInPins),
      node("first2", 250, 60, dataOutPins),
      node("second2", 280, 90, dataOutPins),
      node("lone", 400, 40),
      node("pure", 350, 120, dataOutPins),
      node("sink", 420, 80, dataInPins),
      node("source", 380, 20, dataOutPins),
    ];
    const edges = [
      execEdge("event1", "call1"),
      dataEdge("value1", "call1"),
      execEdge("call1", "branch"),
      execEdge("branch", "yes", "true"),
      execEdge("branch", "no", "false"),
      execEdge("event2", "call2"),
      dataEdge("first2", "call2", "first"),
      dataEdge("second2", "call2", "second"),
      dataEdge("source", "sink"),
    ];
    const result = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    expect(result.removed).toEqual([]);
    expectNoOverlaps(result.nodes);
    expectBlocksApart(result.nodes, [
      ["event1", "call1", "value1", "branch", "yes", "no"],
      ["event2", "call2", "first2", "second2"],
      ["lone"],
      ["pure"],
      ["sink", "source"],
    ]);
    // The first chain keeps its place; the others keep their order down the graph.
    expect(pos(result.nodes, "event1")).toEqual({ x: 0, y: 0 });
    expect(pos(result.nodes, "event2").y).toBeLessThan(pos(result.nodes, "lone").y);
    expect(pos(result.nodes, "source").y).toBeLessThan(pos(result.nodes, "pure").y);
    // A block that moved was laid out where it landed, so a second Format finds every block in place.
    expect(formatGraphNodes(result.nodes, edges, [], { insertKnots: true })).toEqual({ nodes: result.nodes, knots: [], removed: [], wires: [] });
  });
});

describe("formatGraphNodes removing dead Reroutes", () => {
  const knot = (id: string): FormatNode => ({ id, position: { x: 0, y: 0 }, pins: knotPins, reroute: true });
  const into = (source: string, target: string, sourceHandle = "out"): FormatEdge => ({ source, sourceHandle, target, targetHandle: "in" });
  const outOf = (source: string, target: string, targetHandle = "value"): FormatEdge => ({ source, sourceHandle: "out", target, targetHandle });
  // a → b, b's Result out and Value in free for knots.
  const chain = [node("a", 10, 20), node("b", 0, 0, [...execWithValueIn, execWithResultOut[2]!])];
  const chainEdges = [execEdge("a", "b")];
  const plain = layout(chain, chainEdges, []);

  it("removes a Reroute with no wire out, and lays out the rest as without it", () => {
    const result = formatGraphNodes([...chain, knot("k")], [...chainEdges, into("b", "k", "result")], [], { insertKnots: true });
    expect(result.removed).toEqual(["k"]);
    expect(result.nodes).toEqual(plain);
  });

  it("removes a Reroute with no wire in, keeping an ordinary node that is left without wires", () => {
    const nodes = [...chain, knot("k"), node("get", 0, 0, dataOutPins), node("unused", 600, 600, dataInPins)];
    const edges = [...chainEdges, outOf("k", "b")];
    const result = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    expect(result.removed).toEqual(["k"]);
    expect(result.nodes.map((entry) => entry.id)).toEqual(["a", "b", "get", "unused"]);
    expect(pos(result.nodes, "b")).toEqual(pos(plain, "b"));
  });

  it("removes a chain of Reroutes that ends in nothing, one knot after another", () => {
    const nodes = [...chain, knot("k1"), knot("k2"), knot("k3")];
    const edges = [...chainEdges, into("b", "k1", "result"), into("k1", "k2"), into("k2", "k3")];
    const result = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    expect([...result.removed].sort()).toEqual(["k1", "k2", "k3"]);
    expect(result.nodes).toEqual(plain);
  });

  it("removes a branching Reroute's dead branch, then the Reroute once its live wire runs clear without it", () => {
    const nodes = [...chain, node("get", 0, 0, dataOutPins), knot("fork"), knot("dead")];
    const edges = [...chainEdges, into("get", "fork", "value"), outOf("fork", "b"), into("fork", "dead")];
    const result = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    // dead goes as dead; fork is then a knot on get's clear wire into b, which needs none.
    expect(result.removed).toEqual(["dead", "fork"]);
    expect(result.wires).toEqual([{ source: "get", sourceHandle: "value", target: "b", targetHandle: "value" }]);
    const direct = layout([...chain, node("get", 0, 0, dataOutPins)], [...chainEdges, dataEdge("get", "b")], []);
    for (const id of ["a", "b", "get"]) expect(pos(result.nodes, id)).toEqual(pos(direct, id));
  });

  it("removes the dead Reroutes a selection formats or that hang off it through knots, and no others", () => {
    const nodes = [
      ...chain,
      knot("mine"),
      knot("hang1"),
      knot("hang2"),
      node("other", 0, 600, execWithResultOut),
      { ...knot("theirs"), position: { x: 300, y: 700 } },
      { ...knot("loose"), position: { x: 900, y: 900 } },
      knot("end"),
    ];
    // mine feeds b with nothing; end ends a's exec chain; hang1 → hang2 hangs off b's Result into
    // nothing; theirs hangs off another chain that is not formatted.
    const edges = [
      ...chainEdges,
      outOf("mine", "b"),
      into("b", "end", "execOut"),
      into("b", "hang1", "result"),
      into("hang1", "hang2"),
      into("other", "theirs", "result"),
    ];
    const displayType = (nodeId: string) => ({ kind: nodeId === "end" ? "exec" : "string" });
    const result = formatGraphNodes(nodes, edges, ["a"], { displayType, insertKnots: true });
    expect([...result.removed].sort()).toEqual(["end", "hang1", "hang2", "mine"]);
    expect(pos(result.nodes, "theirs")).toEqual({ x: 300, y: 700 });
    expect(pos(result.nodes, "loose")).toEqual({ x: 900, y: 900 });
    // Formatting the other chain takes its dead knot, and leaves a's.
    const other = formatGraphNodes(nodes, edges, ["other"], { displayType, insertKnots: true });
    expect(other.removed).toEqual(["theirs"]);
    // Selecting a dead knot alone removes it and formats nothing else.
    const alone = formatGraphNodes(nodes, edges, ["loose"], { displayType, insertKnots: true });
    expect(alone.removed).toEqual(["loose"]);
    expect(alone.nodes).toEqual(nodes.filter((entry) => entry.id !== "loose"));
  });

  it("never leaves a live knot's wire broken: knots clear wires do not need go, their direct wires come back", () => {
    const nodes = [
      ...chain,
      node("c", 0, 0),
      node("get", 0, 0, dataOutPins),
      knot("data1"),
      knot("data2"),
      knot("exec"),
    ];
    const edges = [...chainEdges, into("get", "data1", "value"), into("data1", "data2"), outOf("data2", "b"), into("b", "exec", "execOut"), outOf("exec", "c", "execIn")];
    const displayType = (nodeId: string) => ({ kind: nodeId === "exec" ? "exec" : "string" });
    for (const selected of [[], ["a"]]) {
      const result = formatGraphNodes(nodes, edges, selected, { displayType, insertKnots: true });
      expect([...result.removed].sort()).toEqual(["data1", "data2", "exec"]);
      expect(result.wires).toHaveLength(2);
      expect(result.wires).toEqual(expect.arrayContaining([
        { source: "get", sourceHandle: "value", target: "b", targetHandle: "value" },
        { source: "b", sourceHandle: "execOut", target: "c", targetHandle: "execIn" },
      ]));
    }
  });
});

describe("formatGraphNodes cost", () => {
  const twoInOut: SerializedPin[] = [
    { id: "a", name: "a", kind: "data", direction: "in", type: { kind: "float" } },
    { id: "b", name: "b", kind: "data", direction: "in", type: { kind: "float" } },
    ...dataOutPins,
  ];
  /**
   * An exec chain of `count` nodes; every third has a three-level pure input tree, and with `reach`
   * each of those also reads the tree `reach` nodes back, a wire that passes over many nodes and
   * needs knots.
   */
  function chain(count: number, reach?: number): { nodes: FormatNode[]; edges: FormatEdge[] } {
    const nodes: FormatNode[] = [];
    const edges: FormatEdge[] = [];
    for (let index = 0; index < count; index++) {
      const id = `n${index}`;
      nodes.push(node(id, (index * 37) % 900, (index * 53) % 700, index % 3 === 0 ? twoDataInPins : execPins));
      if (index > 0) edges.push(execEdge(`n${index - 1}`, id));
      if (index % 3 !== 0) continue;
      const tree = `t${index}`;
      nodes.push(
        node(`${tree}a`, 0, 0, twoInOut),
        node(`${tree}b`, 0, 0, dataThruPins),
        node(`${tree}c`, 0, 0, dataThruPins),
        node(`${tree}d`, 0, 0, dataOutPins),
        node(`${tree}e`, 0, 0, dataOutPins),
      );
      edges.push(
        dataEdge(`${tree}a`, id, "first"),
        dataEdge(`${tree}b`, `${tree}a`, "a"),
        dataEdge(`${tree}c`, `${tree}a`, "b"),
        dataEdge(`${tree}d`, `${tree}b`, "in"),
        dataEdge(`${tree}e`, `${tree}c`, "in"),
      );
      if (reach !== undefined && index >= reach) edges.push(dataEdge(`t${index - reach}d`, id, "second"));
    }
    return { nodes, edges };
  }
  // Geometry tests Format runs: a deterministic count, so a slow runner cannot fail it and a
  // quadratic regression (about 16 times the work for 4 times the graph) always does.
  const work = (graph: { nodes: FormatNode[]; edges: FormatEdge[] }) => {
    const counter = { tests: 0 };
    formatGraphNodes(graph.nodes, graph.edges, ["n0"], { insertKnots: true, work: counter });
    return counter.tests;
  };

  it("grows about linearly with the length of a chain", () => {
    // Layout and direct wires: about 4.2 times now; scanning every placed box again gives 15.
    expect(work(chain(240)) / work(chain(60))).toBeLessThan(6);
  });

  it("grows about linearly with the number of knotted wires", () => {
    // Routing around nodes through knots: about 5.1 times now; testing every laid wire gives 9.4.
    const small = chain(60, 12);
    const large = chain(240, 12);
    expect(work(large) / work(small)).toBeLessThan(7);
  });

  it("grows about linearly with the size of a sink's expression tree", () => {
    // A 300-node expression into one sink: a chain of operators, each with a sub-expression on
    // its second input that also reads the previous one's leaf (a shared sub-expression).
    const three: SerializedPin[] = [...twoInOut.slice(0, 2), { id: "c", name: "c", kind: "data", direction: "in", type: { kind: "float" } }, ...dataOutPins];
    const expression = (count: number) => {
      const nodes: FormatNode[] = [];
      const edges: FormatEdge[] = [];
      for (let index = 0; index < count / 3; index++) {
        nodes.push(node(`op${index}`, (index * 53) % 900, (index * 31) % 700, three), node(`mul${index}`, 0, 0, three), node(`leaf${index}`, 0, 0, dataOutPins));
        if (index > 0) edges.push(dataEdge(`op${index}`, `op${index - 1}`, "a"));
        edges.push(dataEdge(`mul${index}`, `op${index}`, "b"), dataEdge(`leaf${index}`, `mul${index}`, "a"));
        if (index > 0) edges.push(dataEdge(`leaf${index - 1}`, `mul${index}`, "b"));
      }
      return { nodes, edges };
    };
    const sinkWork = (count: number, insertKnots: boolean) => {
      const { nodes, edges } = expression(count);
      const counter = { tests: 0 };
      formatGraphNodes(nodes, edges, ["op0"], { insertKnots, work: counter });
      return counter.tests;
    };
    // About 4.2 times now; scanning every placed box again gives 11, every laid wire 9.7 (7.7 and
    // 6.6 with knots).
    expect(sinkWork(300, false) / sinkWork(75, false)).toBeLessThan(6);
    expect(sinkWork(300, true) / sinkWork(75, true)).toBeLessThan(5.5);
  });

  it("grows with the number of separate blocks stacked on one spot", () => {
    // Small chains (event → call ← value) all rooted at the same spot: each block is laid out,
    // found in the way, laid out once more below the blocks before it and routed.
    const stacked = (count: number) => {
      const nodes: FormatNode[] = [];
      const edges: FormatEdge[] = [];
      for (let index = 0; index < count; index++) {
        nodes.push(node(`r${index}`, 0, 0), node(`s${index}`, 0, 0, execWithValueIn), node(`v${index}`, 0, 0, dataOutPins));
        edges.push(execEdge(`r${index}`, `s${index}`), dataEdge(`v${index}`, `s${index}`));
      }
      return { nodes, edges };
    };
    const blockWork = (count: number) => {
      const { nodes, edges } = stacked(count);
      const counter = { tests: 0 };
      const result = formatGraphNodes(nodes, edges, [], { insertKnots: true, work: counter });
      expectNoOverlaps(result.nodes);
      return counter.tests;
    };
    // Blocks on one spot all share its columns, which Format indexes by X only, so each block
    // costs what the blocks above it hold, like any boxes sharing a column: about 16 times the
    // work now. Laying a block out again for each block above it would be cubic (about 64).
    expect(blockWork(120) / blockWork(30)).toBeLessThan(20);
  });

  it("counts nothing unless asked and leaves the layout unchanged", () => {
    const graph = chain(30, 12);
    const counter = { tests: 0 };
    const counted = formatGraphNodes(graph.nodes, graph.edges, ["n0"], { insertKnots: true, work: counter });
    expect(counter.tests).toBeGreaterThan(0);
    expect(formatGraphNodes(graph.nodes, graph.edges, ["n0"], { insertKnots: true })).toEqual(counted);
  });
});

// A node as the editor measured it (Feature Test graphs): its size and its pins' handle centres,
// keyed `in:<pin>` / `out:<pin>`; every pin is a data pin.
function measured(id: string, x: number, y: number, width: number, height: number, offsets: Record<string, number>): FormatNode {
  const pins: SerializedPin[] = Object.keys(offsets).map((key) => {
    const [direction, pinId] = key.split(":") as ["in" | "out", string];
    return { id: pinId, name: pinId, kind: "data", direction, type: { kind: "float" } };
  });
  const pinOffsets = Object.fromEntries(Object.entries(offsets).map(([key, value]) => {
    const [direction, pinId] = key.split(":") as ["in" | "out", string];
    return [formatPinOffsetKey(direction, pinId), value];
  }));
  return { id, position: { x, y }, width, height, pins, pinOffsets };
}

function wireOf(source: string, sourceHandle: string, target: string, targetHandle: string): FormatEdge {
  return { id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle };
}

/** Every wire runs left to right: each source ends at least a column gap before what it feeds. */
function expectLeftToRight(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): void {
  for (const edge of edges) {
    const source = byIdOf(nodes, edge.source);
    expect(source.position.x + sizeOf(source).width + FORMAT_GAP_X, `${edge.source} → ${edge.target}`).toBeLessThanOrEqual(byIdOf(nodes, edge.target).position.x);
  }
}

describe("formatGraphNodes on a Material graph", () => {
  // FT_MatSurface: Albedo and a tiled UV into a Texture Sample, tinted by a Material Function with
  // Tint and Brightness, into Base Color; Metallic and Roughness parameters; an Emissive Color
  // pulsed by a second function into Emissive. Sizes and pin centres as the editor measures them.
  const nodes: FormatNode[] = [
    measured("albedo", 0, 0, 320, 96, { "out:out": 69 }),
    measured("uv", 0, 120, 320, 96, { "out:uv": 69 }),
    measured("tintColor", 0, 260, 320, 184, { "out:out": 69, "out:rgb": 113, "out:a": 157 }),
    measured("brightness", 0, 460, 320, 96, { "out:out": 69 }),
    measured("roughness", 0, 600, 320, 96, { "out:out": 69 }),
    measured("metallic", 0, 740, 320, 96, { "out:out": 69 }),
    measured("glow", 0, 880, 320, 184, { "out:out": 69, "out:rgb": 113, "out:a": 157 }),
    measured("tiling", 400, 120, 410, 228, { "in:uv": 69, "out:out": 69, "in:tiling": 113, "in:rotation": 157, "in:offset": 201 }),
    measured("sample", 900, 0, 320, 360, { "in:texture": 69, "out:rgba": 69, "in:uv": 113, "out:rgb": 113, "out:r": 157, "out:g": 201, "out:b": 245, "out:a": 289, "out:textureOut": 333 }),
    measured("tint", 1300, 100, 320, 184, { "in:color": 69, "out:result": 69, "in:tint": 113, "in:brightness": 157 }),
    measured("pulse", 1300, 900, 322, 140, { "in:color": 69, "out:result": 69, "in:speed": 113 }),
    measured("output", 1800, 300, 525, 592, {
      "in:baseColor": 94, "in:metallic": 138, "in:specular": 182, "in:roughness": 226, "in:environmentInfluence": 270,
      "in:normal": 314, "in:emissive": 383, "in:opacity": 452, "in:alphaClip": 496, "in:worldPositionOffset": 565,
    }),
  ];
  const edges = [
    wireOf("albedo", "out", "sample", "texture"),
    wireOf("uv", "uv", "tiling", "uv"),
    wireOf("tiling", "out", "sample", "uv"),
    wireOf("sample", "rgb", "tint", "color"),
    wireOf("tintColor", "rgb", "tint", "tint"),
    wireOf("brightness", "out", "tint", "brightness"),
    wireOf("tint", "result", "output", "baseColor"),
    wireOf("roughness", "out", "output", "roughness"),
    wireOf("metallic", "out", "output", "metallic"),
    wireOf("glow", "rgb", "pulse", "color"),
    wireOf("pulse", "result", "output", "emissive"),
  ];
  const at = (list: readonly FormatNode[], id: string, direction: "in" | "out", pin: string) => handleY(byIdOf(list, id), direction, pin);
  const result = formatGraphNodes(nodes, edges, ["output"]);

  it("lays everything feeding the output out to its left, the output in place", () => {
    const next = result.nodes;
    expect(pos(next, "output")).toEqual({ x: 1800, y: 300 });
    expectLeftToRight(next, edges);
    expectNoBoxOverlaps(next);
    expectWiresClear(next, edges);
    // Base Color's source runs level into it: a sink has no exec wire to keep clear.
    expect(at(next, "tint", "out", "result")).toBe(at(next, "output", "in", "baseColor"));
    // Texture Sample, Tint and Brightness feed consecutive pins: a centred fan, Tint level.
    expect(at(next, "tintColor", "out", "rgb")).toBe(at(next, "tint", "in", "tint"));
    expect(at(next, "albedo", "out", "out")).toBe(at(next, "sample", "in", "texture"));
    // Material graphs have no knots to add.
    expect(result.knots).toEqual([]);
    expect(formatGraphNodes(next, edges, ["output"]).nodes).toEqual(next);
  });

  it("formats the same with nothing selected, and from a middle node only what feeds it", () => {
    expect(formatGraphNodes(nodes, edges, []).nodes).toEqual(result.nodes);
    const fromTint = formatGraphNodes(nodes, edges, ["tint"]).nodes;
    for (const id of ["tint", "output", "roughness", "metallic", "glow", "pulse"]) expect(pos(fromTint, id)).toEqual(pos(nodes, id));
    for (const id of ["sample", "tiling", "uv", "albedo", "tintColor", "brightness"]) expect(pos(fromTint, id)).not.toEqual(pos(nodes, id));
    expectLeftToRight(fromTint, edges.filter((edge) => edge.target !== "output" && edge.source !== "glow"));
    expectNoBoxOverlaps(fromTint);
  });

  it("stacks two disconnected sink trees in their top-to-bottom order without overlap", () => {
    const extra = [measured("note", 1800, 0, 320, 140, { "in:value": 69 }), measured("value", 1000, -400, 320, 96, { "out:out": 69 })];
    const both = formatGraphNodes([...nodes, ...extra], [...edges, wireOf("value", "out", "note", "value")], []).nodes;
    expectNoBoxOverlaps(both);
    // The tree above (Note) keeps its place; the output's tree stays below it.
    expect(pos(both, "note")).toEqual({ x: 1800, y: 0 });
    expect(at(both, "value", "out", "out")).toBe(at(both, "note", "in", "value"));
    expect(pos(both, "output").y).toBeGreaterThanOrEqual(pos(both, "note").y + 140);
  });
});

describe("formatGraphNodes on a Particle graph", () => {
  // FT_FxGlowGraph: the Particle spine Create Particle → Sphere Shape → Apply Velocity → Gravity →
  // Update Color → Emitter Output, with Wind Strength, a Random size through a knot, a colour from
  // Initial Color × Gradient(Normalized Age), and Glow Rate into Emit Rate. Measured sizes.
  const nodes: FormatNode[] = [
    measured("create", 400, 300, 389, 360, { "in:emitPower": 69, "out:out": 69, "in:lifetime": 113, "in:color": 157, "in:deadColor": 201, "in:size": 245, "in:scale": 289, "in:angle": 333 }),
    measured("shape", 900, 300, 446, 316, { "in:particle": 69, "out:out": 69, "in:radius": 113, "in:radiusRange": 157, "in:directionRandomizer": 201, "in:direction1": 245, "in:direction2": 289 }),
    measured("velocity", 1100, 300, 350, 96, { "in:particle": 69, "out:out": 69 }),
    measured("gravity", 1500, 300, 459, 140, { "in:particle": 69, "out:out": 69, "in:acceleration": 113 }),
    measured("updateColor", 1700, 300, 350, 140, { "in:particle": 69, "out:out": 69, "in:color": 113 }),
    measured("output", 2100, 300, 320, 140, { "in:particle": 69, "in:emitRate": 113 }),
    measured("initialColor", 900, 700, 320, 96, { "out:out": 69 }),
    measured("normalizedAge", 400, 900, 320, 96, { "out:out": 69 }),
    measured("gradient", 900, 900, 320, 96, { "in:ratio": 69, "out:out": 69 }),
    measured("multiply", 1300, 800, 320, 140, { "in:a": 69, "out:out": 69, "in:b": 113 }),
    measured("glowRate", 1900, 600, 320, 96, { "out:out": 69 }),
    measured("windStrength", 0, 300, 320, 96, { "out:out": 69 }),
    measured("sizeRandom", 0, 600, 378, 140, { "in:min": 69, "out:out": 69, "in:max": 113 }),
    { id: "sizeKnot", position: { x: 300, y: 600 }, pins: knotPins, reroute: true },
  ];
  const edges = [
    wireOf("create", "out", "shape", "particle"),
    wireOf("shape", "out", "velocity", "particle"),
    wireOf("velocity", "out", "gravity", "particle"),
    wireOf("gravity", "out", "updateColor", "particle"),
    wireOf("updateColor", "out", "output", "particle"),
    wireOf("normalizedAge", "out", "gradient", "ratio"),
    wireOf("initialColor", "out", "multiply", "a"),
    wireOf("gradient", "out", "multiply", "b"),
    wireOf("multiply", "out", "updateColor", "color"),
    wireOf("sizeRandom", "out", "sizeKnot", "in"),
    wireOf("sizeKnot", "out", "create", "size"),
    wireOf("windStrength", "out", "create", "emitPower"),
    wireOf("glowRate", "out", "output", "emitRate"),
  ];
  const at = (list: readonly FormatNode[], id: string, direction: "in" | "out", pin: string) => handleY(byIdOf(list, id), direction, pin);
  const result = formatGraphNodes(nodes, edges, ["output"], { insertKnots: true });
  const knotted = withKnots(result, edges);

  it("runs the Particle spine level into Emitter Output, the values below their consumers", () => {
    const next = result.nodes;
    expect(pos(next, "output")).toEqual({ x: 2100, y: 300 });
    const spine = ["create", "shape", "velocity", "gravity", "updateColor"];
    for (const id of spine) expect(at(next, id, "out", "out")).toBe(at(next, "output", "in", "particle"));
    for (let index = 1; index < spine.length; index++) {
      expect(pos(next, spine[index - 1]!).x + byIdOf(next, spine[index - 1]!).width! + FORMAT_GAP_X).toBeLessThanOrEqual(pos(next, spine[index]!).x);
    }
    expect(at(next, "windStrength", "out", "out")).toBe(at(next, "create", "in", "emitPower"));
    expect(at(next, "initialColor", "out", "out")).toBe(at(next, "multiply", "in", "a"));
    expectNoBoxOverlaps(knotted.nodes);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBackwardWires(knotted.nodes, knotted.edges);
  });

  it("removes the existing knot its clear wire no longer needs, and changes nothing when formatted again", () => {
    expect(result.removed).toEqual(["sizeKnot"]);
    expect(result.wires).toEqual([{ source: "sizeRandom", sourceHandle: "out", target: "create", targetHandle: "size" }]);
    const again = formatGraphNodes(knotted.nodes, knotted.edges, ["output"], { insertKnots: true });
    expect(again).toEqual({ nodes: knotted.nodes, knots: [], removed: [], wires: [] });
    expect(formatGraphNodes(nodes, edges, [], { insertKnots: true })).toEqual(result);
  });
});

describe("formatGraphNodes parameter rows", () => {
  // Measured cards: handle centres 20 below the top of a 40px getter.
  const getter = (id: string): FormatNode => ({
    ...node(id, 0, 0, dataOutPins),
    pinOffsets: { [formatPinOffsetKey("out", "value")]: 20 },
  });
  const consumer: FormatNode = {
    ...node("b", 0, 0, [
      ...twoDataInPins,
      { id: "third", name: "third", kind: "data", direction: "in", type: { kind: "float" } },
    ], { width: 100, height: 340 }),
    pinOffsets: {
      [formatPinOffsetKey("in", "execIn")]: 10,
      [formatPinOffsetKey("in", "first")]: 30,
      [formatPinOffsetKey("in", "second")]: 150,
      [formatPinOffsetKey("in", "third")]: 300,
    },
  };

  it("keeps a block below its owner's first data lane, and level below it", () => {
    const nodes = [node("a", 0, 0), consumer, getter("getFirst"), getter("getThird")];
    const edges = [
      execEdge("a", "b"),
      dataEdge("getFirst", "b", "first"),
      dataEdge("getThird", "b", "third"),
    ];
    const next = layout(nodes, edges, ["a"]);
    const b = pos(next, "b").y;
    // First's handle (30) is too close under the exec wire (10) for a level getter: the block
    // starts under First's row, which ends 22 below its handle, plus the gap. Third is met level.
    expect(pos(next, "getFirst").y - b).toBe(30 + 22 + FORMAT_GAP_Y);
    expect(pos(next, "getThird").y + 20 - b).toBe(300);
    expectNoOverlaps(next);
  });

  it("pushes a member down when its level spot is taken", () => {
    const nodes = [node("a", 0, 0), consumer, getter("getFirst"), getter("getSecond")];
    const edges = [
      execEdge("a", "b"),
      dataEdge("getFirst", "b", "first"),
      dataEdge("getSecond", "b", "second"),
    ];
    const next = layout(nodes, edges, ["a"]);
    const b = pos(next, "b").y;
    expect(pos(next, "getFirst").y - b).toBe(116);
    // Level would be 130 below b, within FORMAT_GAP_Y of getFirst (116 to 156).
    expect(pos(next, "getSecond").y - b).toBe(116 + NODE_H + FORMAT_GAP_Y);
    expect(pos(next, "getSecond").x).toBe(pos(next, "getFirst").x);
    expectNoOverlaps(next);
  });
});

describe("formatGraphNodes on a Line Trace graph", () => {
  const exec = (id: string, direction: "in" | "out"): SerializedPin => ({
    id, name: id, kind: "exec", direction, type: { kind: "exec" },
  });
  const data = (id: string, direction: "in" | "out"): SerializedPin => ({
    id, name: id, kind: "data", direction, type: { kind: "vector3" },
  });
  // A measured card: 50px title, 44px pin rows, handle centres 72 + 44 × row below its top.
  function card(
    id: string,
    x: number,
    y: number,
    width: number,
    rows: { in?: SerializedPin; out?: SerializedPin }[],
  ): FormatNode {
    const pins: SerializedPin[] = [];
    const pinOffsets: Record<string, number> = {};
    rows.forEach((row, index) => {
      for (const entry of [row.in, row.out]) {
        if (!entry) continue;
        pins.push(entry);
        pinOffsets[formatPinOffsetKey(entry.direction, entry.id)] = 72 + 44 * index;
      }
    });
    return { id, position: { x, y }, width, height: 50 + 44 * rows.length, pins, pinOffsets };
  }
  const nodes: FormatNode[] = [
    card("event", 0, 0, 200, [{ out: exec("then", "out") }]),
    card("trace", 900, 300, 260, [
      { in: exec("exec", "in"), out: exec("then", "out") },
      { in: data("start", "in"), out: data("hit", "out") },
      { in: data("end", "in") },
      { in: data("ignore", "in") },
    ]),
    card("branch", 40, 900, 200, [
      { in: exec("exec", "in"), out: exec("true", "out") },
      { in: data("condition", "in"), out: exec("false", "out") },
    ]),
    card("setLocation", 700, 700, 260, [
      { in: exec("exec", "in"), out: exec("then", "out") },
      { in: data("target", "in") },
      { in: data("location", "in") },
    ]),
    card("self", 300, 600, 160, [{ out: data("self", "out") }]),
    card("location", 50, 500, 280, [{ in: data("target", "in"), out: data("location", "out") }]),
    card("add", 600, 40, 200, [
      { in: data("a", "in"), out: data("out", "out") },
      { in: data("b", "in") },
    ]),
    card("multiply", 120, 260, 200, [
      { in: data("a", "in"), out: data("out", "out") },
      { in: data("b", "in") },
    ]),
    card("forward", 1000, 1000, 280, [{ in: data("target", "in"), out: data("forward", "out") }]),
    card("array", 30, 1200, 200, [{ out: data("array", "out") }]),
    card("breakHit", 1500, 50, 220, [
      { in: data("in", "in"), out: data("hit", "out") },
      { out: data("location", "out") },
      { out: data("normal", "out") },
      { out: data("actor", "out") },
    ]),
    card("add2", 400, 400, 200, [
      { in: data("a", "in"), out: data("out", "out") },
      { in: data("b", "in") },
    ]),
    card("location2", 800, 1300, 280, [{ in: data("target", "in"), out: data("location", "out") }]),
  ];
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): FormatEdge => ({
    id: `${source}.${sourceHandle}->${target}.${targetHandle}`,
    source,
    sourceHandle,
    target,
    targetHandle,
  });
  const startWire = wire("location", "location", "trace", "start");
  const targetWire = wire("breakHit", "actor", "setLocation", "target");
  const edges: FormatEdge[] = [
    wire("event", "then", "trace", "exec"),
    wire("trace", "then", "branch", "exec"),
    wire("branch", "true", "setLocation", "exec"),
    startWire,
    wire("self", "self", "location", "target"),
    wire("add", "out", "trace", "end"),
    wire("location", "location", "add", "a"),
    wire("multiply", "out", "add", "b"),
    wire("forward", "forward", "multiply", "a"),
    wire("self", "self", "forward", "target"),
    wire("array", "array", "trace", "ignore"),
    wire("trace", "hit", "breakHit", "in"),
    wire("breakHit", "hit", "branch", "condition"),
    targetWire,
    wire("add2", "out", "setLocation", "location"),
    wire("breakHit", "location", "add2", "a"),
    wire("location2", "location", "add2", "b"),
    wire("breakHit", "actor", "location2", "target"),
  ];
  const byId = (list: readonly FormatNode[], id: string) => list.find((entry) => entry.id === id)!;
  const pinAt = (list: readonly FormatNode[], id: string, direction: "in" | "out", pinId: string) => {
    const entry = byId(list, id);
    return entry.position.y + entry.pinOffsets![formatPinOffsetKey(direction, pinId)]!;
  };

  it("shares pure rows by column and keeps listed wires level", () => {
    const { nodes: next } = formatGraphNodes(nodes, edges, ["event"], { insertKnots: true });
    // The block starts just under the exec lane: the Start row ends at 116 + 22, plus the gap.
    expect(pos(next, "self").y).toBe(202);
    expect(pos(next, "location").y).toBe(202);
    expect(pos(next, "add").y).toBe(202);
    expect(pos(next, "multiply").y).toBe(pos(next, "forward").y);
    expect(pos(next, "multiply").y).toBeGreaterThan(202);
    expect(pos(next, "array").x).toBe(pos(next, "add").x);
    expect(pos(next, "array").y).toBe(pos(next, "add").y + byId(next, "add").height! + FORMAT_GAP_Y);
    expect(pinAt(next, "self", "out", "self")).toBe(pinAt(next, "location", "in", "target"));
    expect(pinAt(next, "location", "out", "location")).toBe(pinAt(next, "add", "in", "a"));
    expect(pinAt(next, "forward", "out", "forward")).toBe(pinAt(next, "multiply", "in", "a"));
    expect(pinAt(next, "breakHit", "out", "location")).toBe(pinAt(next, "add2", "in", "a"));
    expect(pinAt(next, "breakHit", "out", "actor")).toBe(pinAt(next, "location2", "in", "target"));
    for (const id of ["trace", "branch", "setLocation"]) expect(pos(next, id).y).toBe(0);
    expectNoOverlaps(next);
  });

  it("routes only Start and Target around the nodes in their way, left to right, with at most two knots each", () => {
    const result = formatGraphNodes(nodes, edges, ["event"], { insertKnots: true });
    expect(new Set(result.knots.map((knot) => knot.edge))).toEqual(new Set([startWire, targetWire]));
    const knotted = withKnots(result, edges);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBackwardWires(knotted.nodes, knotted.edges);
    for (const knot of result.knots) expect(knot.positions.length).toBeLessThanOrEqual(2);
    expect(wireCrossings(knotted.nodes, knotted.edges)).toBeLessThanOrEqual(1);
    const plain = formatGraphNodes(nodes, edges, ["event"], { insertKnots: false });
    expect(plain.knots).toEqual([]);
    expect(plain.nodes).toEqual(result.nodes);
  }, 30_000);

  it("runs no wire through a node it does not connect once its knots are in place", () => {
    const knotted = withKnots(formatGraphNodes(nodes, edges, ["event"], { insertKnots: true }), edges);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBoxOverlaps(knotted.nodes);
  });

  it("changes nothing when formatted again with its knots in place", () => {
    const first = formatGraphNodes(nodes, edges, ["event"], { insertKnots: true });
    expect(first.knots.length).toBeGreaterThan(0);
    const knotted = withKnots(first, edges);
    const second = formatGraphNodes(knotted.nodes, knotted.edges, ["event"], { insertKnots: true });
    expect(second.knots).toEqual([]);
    expect(second.nodes).toEqual(knotted.nodes);
  });
});

// ---- Whole-graph checks, written independently of the layout code ----

/** Every knot chain Format asked for, added as nodes with the wires that replace its wire. */
/** Applies a Format result as the editor does: removed knots go with their wires, restored wires come back, new knots split their wires (a trunk entry leaves an earlier entry's knot). */
function withKnots(result: FormatResult, edges: readonly FormatEdge[]): { nodes: FormatNode[]; edges: FormatEdge[] } {
  const removed = new Set(result.removed);
  const nodes = [...result.nodes];
  let wires = [...edges.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)), ...result.wires];
  let count = nodes.filter((entry) => entry.id.startsWith("knot")).length;
  const built: string[][] = [];
  for (const knot of result.knots) {
    const own: string[] = [];
    built.push(own);
    wires = wires.filter((edge) => edge !== knot.edge);
    let from = knot.from ? { node: built[knot.from.knot]![knot.from.index]!, pin: "out" } : { node: knot.edge.source, pin: knot.edge.sourceHandle };
    for (const position of knot.positions) {
      const id = `knot${count++}`;
      own.push(id);
      nodes.push({ id, position, pins: knotPins, reroute: true });
      wires.push({ id: `${from.node}>${id}`, source: from.node, sourceHandle: from.pin, target: id, targetHandle: "in" });
      from = { node: id, pin: "out" };
    }
    wires.push({ id: `${from.node}>${knot.edge.target}`, source: from.node, sourceHandle: from.pin, target: knot.edge.target, targetHandle: knot.edge.targetHandle });
  }
  return { nodes, edges: wires };
}

/** Every wire, knot to knot included, leaves its source's right edge for an input to its right. */
function expectNoBackwardWires(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): void {
  const byId = new Map(nodes.map((entry) => [entry.id, entry]));
  const backward = edges.filter((edge) => {
    const source = byId.get(edge.source)!;
    return source.position.x + sizeOf(source).width >= byId.get(edge.target)!.position.x;
  });
  expect(backward.map((edge) => `${edge.source} → ${edge.target}`)).toEqual([]);
}

function sizeOf(entry: FormatNode): { width: number; height: number } {
  return entry.reroute && entry.width === undefined ? REROUTE_KNOT_SIZE : { width: entry.width!, height: entry.height! };
}

function handleY(entry: FormatNode, direction: "in" | "out", pinId: string | undefined): number {
  if (entry.reroute) return entry.position.y + sizeOf(entry).height / 2;
  return entry.position.y + entry.pinOffsets![formatPinOffsetKey(direction, pinId!)]!;
}

/**
 * The nearest any wire comes to a node it does not connect: the wire as the editor draws it
 * (a bezier leaving right and entering left, control points half the horizontal distance out, or
 * 25 × 0.25 × √distance when it runs backwards), sampled at 200 points.
 */
function wireClearances(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): { wire: string; node: string; distance: number }[] {
  return sampledWires(nodes, edges).map(({ edge, points }) => {
    let nearest = { node: "", distance: Infinity };
    for (const { x, y } of points.slice(1, -1)) {
      for (const other of nodes) {
        if (other.id === edge.source || other.id === edge.target) continue;
        const size = sizeOf(other);
        const gapX = Math.max(other.position.x - x, 0, x - other.position.x - size.width);
        const gapY = Math.max(other.position.y - y, 0, y - other.position.y - size.height);
        const distance = Math.hypot(gapX, gapY);
        if (distance < nearest.distance) nearest = { node: other.id, distance };
      }
    }
    return { wire: `${edge.source}.${edge.sourceHandle} → ${edge.target}.${edge.targetHandle}`, ...nearest };
  });
}

/** No wire runs through, or within the 8-unit clearance of, a node it does not connect. */
function expectWiresClear(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): void {
  const close = wireClearances(nodes, edges).filter((entry) => entry.distance < 8);
  expect(close).toEqual([]);
}

function expectNoBoxOverlaps(nodes: readonly FormatNode[]): void {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = { ...nodes[i]!.position, ...sizeOf(nodes[i]!) };
      const b = { ...nodes[j]!.position, ...sizeOf(nodes[j]!) };
      expect(boxesOverlap(a, b), `${nodes[i]!.id} overlaps ${nodes[j]!.id}`).toBe(false);
    }
  }
}

// Cards as the editor measures them: a 52px title and padding, 44px pin rows with handle centres
// 69 + 44 × row below the top, 320 wide; Print String carries a 20px Development Only footer.
type Row = [string | null, string | null];
function editorCard(id: string, x: number, y: number, rows: Row[], options: { exec?: string[]; width?: number; footer?: number } = {}): FormatNode {
  const pins: SerializedPin[] = [];
  const pinOffsets: Record<string, number> = {};
  rows.forEach(([input, output], index) => {
    for (const [pinId, direction] of [[input, "in"], [output, "out"]] as const) {
      if (pinId === null) continue;
      const kind = options.exec?.includes(pinId) ? "exec" : "data";
      pins.push({ id: pinId, name: pinId, kind, direction, type: { kind: kind === "exec" ? "exec" : "float" } });
      pinOffsets[formatPinOffsetKey(direction, pinId)] = 69 + 44 * index;
    }
  });
  return { id, position: { x, y }, width: options.width ?? 320, height: 52 + 44 * rows.length + (options.footer ?? 0), pins, pinOffsets };
}

function customEvent(id: string): FormatNode {
  return {
    id,
    position: { x: 0, y: 0 },
    width: 328,
    height: 102,
    pins: [
      { id: "OutputDelegate", name: "Output Delegate", kind: "data", direction: "out", type: { kind: "delegate" }, placement: "header" },
      { id: "execOut", name: "then", kind: "exec", direction: "out", type: { kind: "exec" } },
    ],
    pinOffsets: { [formatPinOffsetKey("out", "OutputDelegate")]: 25, [formatPinOffsetKey("out", "execOut")]: 75 },
  };
}

const printString = (id: string, x: number, y: number) =>
  editorCard(id, x, y, [["execIn", "execOut"], ["inString", null], ["key", null], ["duration", null], ["color", null]], { exec: ["execIn", "execOut"], footer: 20 });
const getter = (id: string, x: number, y: number, input: string | null, output = "out") => editorCard(id, x, y, [[input, output]]);
const binary = (id: string, x: number, y: number) => editorCard(id, x, y, [["a", "out"], ["b", null]]);
const setter = (id: string, x: number, y: number, pin: string) =>
  editorCard(id, x, y, [["execIn", "execOut"], ["target", null], [pin, null]], { exec: ["execIn", "execOut"] });

function link(source: string, sourceHandle: string, target: string, targetHandle: string): FormatEdge {
  return { id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle };
}

function expectExecKnotsInLane(nodes: readonly FormatNode[], result: FormatResult): void {
  const byId = new Map(nodes.map((entry) => [entry.id, entry]));
  for (const knot of result.knots) {
    const source = byId.get(knot.edge.source)!;
    const pin = source.pins!.find((entry) => entry.id === knot.edge.sourceHandle)!;
    if (pin.kind !== "exec") continue;
    const target = byId.get(knot.edge.target)!;
    // One knot per drop, in its own lane beside the parent (a gap, then lanes the 40-unit wire
    // spacing apart), exactly level with the child's exec pin.
    expect(knot.positions).toHaveLength(1);
    const [first] = knot.positions;
    expect(first!.y + REROUTE_KNOT_SIZE.height / 2).toBe(handleY(target, "in", knot.edge.targetHandle));
    const lane = (first!.x - source.position.x - source.width! - FORMAT_GAP_X) / 40;
    expect(Number.isInteger(lane) && lane >= 0).toBe(true);
  }
}
/** Every knot chain Format adds ends in a knot level with the pin it feeds, so the wire runs level into it. */
/** Points along a polyline at most 10 apart. */
function densely(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last) {
      const steps = Math.ceil(Math.hypot(point.x - last.x, point.y - last.y) / 10);
      for (let step = 1; step < steps; step++) {
        out.push({ x: last.x + ((point.x - last.x) * step) / steps, y: last.y + ((point.y - last.y) * step) / steps });
      }
    }
    out.push(point);
  }
  return out;
}

/** The wires as the editor draws them (XYFlow's bezier, right-facing source, left-facing target), sampled densely. */
function sampledWires(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): { edge: FormatEdge; from: { x: number; y: number }; to: { x: number; y: number }; points: { x: number; y: number }[] }[] {
  const byId = new Map(nodes.map((entry) => [entry.id, entry]));
  return edges.map((edge) => {
    const source = byId.get(edge.source)!;
    const target = byId.get(edge.target)!;
    const from = { x: source.position.x + sizeOf(source).width, y: handleY(source, "out", edge.sourceHandle) };
    const to = { x: target.position.x, y: handleY(target, "in", edge.targetHandle) };
    const dx = to.x - from.x;
    const pull = dx >= 0 ? dx / 2 : 6.25 * Math.sqrt(-dx);
    const points = [];
    for (let step = 0; step <= 200; step++) {
      const t = step / 200;
      const u = 1 - t;
      points.push({
        x: u ** 3 * from.x + 3 * u * u * t * (from.x + pull) + 3 * u * t * t * (to.x - pull) + t ** 3 * to.x,
        y: from.y + (to.y - from.y) * (3 * u * t * t + t ** 3),
      });
    }
    return { edge, from, to, points: densely(points) };
  });
}

/** Crossings between wires that share no pin and do not continue one another through a knot. */
function wireCrossings(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): number {
  const wires = sampledWires(nodes, edges);
  const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  let count = 0;
  for (let i = 0; i < wires.length; i++) {
    for (let j = i + 1; j < wires.length; j++) {
      const a = wires[i]!;
      const b = wires[j]!;
      if (a.edge.source === b.edge.source && a.edge.sourceHandle === b.edge.sourceHandle) continue;
      if (a.edge.target === b.edge.target && a.edge.targetHandle === b.edge.targetHandle) continue;
      if (a.edge.target === b.edge.source || b.edge.target === a.edge.source) continue;
      for (let m = 1; m < a.points.length; m++) {
        for (let n = 1; n < b.points.length; n++) {
          const [p, q, r, t] = [a.points[m - 1]!, a.points[m]!, b.points[n - 1]!, b.points[n]!];
          const d1 = side(r, t, p);
          const d2 = side(r, t, q);
          const d3 = side(p, q, r);
          const d4 = side(p, q, t);
          if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) count++;
        }
      }
    }
  }
  return count;
}

/** The closest two level runs of different wires come where they run side by side. */
function closestParallelRuns(nodes: readonly FormatNode[], edges: readonly FormatEdge[]): number {
  const level = sampledWires(nodes, edges).filter(({ from, to }) => Math.abs(to.y - from.y) <= 8);
  let closest = Infinity;
  for (let i = 0; i < level.length; i++) {
    for (let j = i + 1; j < level.length; j++) {
      const a = level[i]!;
      const b = level[j]!;
      if (a.edge.source === b.edge.source && a.edge.sourceHandle === b.edge.sourceHandle) continue;
      if (a.edge.target === b.edge.target && a.edge.targetHandle === b.edge.targetHandle) continue;
      const overlap = Math.min(a.to.x, b.to.x) - Math.max(a.from.x, b.from.x);
      if (overlap > 0) closest = Math.min(closest, Math.abs(a.from.y - b.from.y));
    }
  }
  return closest;
}

describe("formatGraphNodes on a branching graph", () => {
  // Custom Event → Branch. Condition ← Greater Than ← Length Vector3 ← Get Actor Location. True →
  // Print String (In String ← To String ← the same Length) → Set Actor Rotation (← Get Actor
  // Rotation). False → Set Actor Location (Location ← Add; A ← the same Get Actor Location;
  // B ← Multiply ← Get Actor Forward Vector, Get Delta Seconds).
  const nodes: FormatNode[] = [
    customEvent("event"),
    editorCard("branch", 400, 300, [["execIn", "true"], ["condition", "false"]], { exec: ["execIn", "true", "false"] }),
    binary("greater", 50, 600),
    getter("length", 900, 40, "v"),
    getter("location", 700, 700, "target"),
    printString("print", 1200, 100),
    getter("toString", 300, 900, "in"),
    setter("setRotation", 1500, 500, "rotation"),
    getter("rotation", 1700, 900, "target"),
    setter("setLocation", 1000, 1100, "location"),
    binary("add", 100, 1200),
    binary("multiply", 600, 1300),
    getter("forward", 1300, 1400, "target"),
    getter("delta", 1800, 1500, null, "deltaSeconds"),
  ];
  const edges: FormatEdge[] = [
    link("event", "execOut", "branch", "execIn"),
    link("greater", "out", "branch", "condition"),
    link("length", "out", "greater", "a"),
    link("location", "out", "length", "v"),
    link("branch", "true", "print", "execIn"),
    link("toString", "out", "print", "inString"),
    link("length", "out", "toString", "in"),
    link("print", "execOut", "setRotation", "execIn"),
    link("rotation", "out", "setRotation", "rotation"),
    link("branch", "false", "setLocation", "execIn"),
    link("add", "out", "setLocation", "location"),
    link("location", "out", "add", "a"),
    link("multiply", "out", "add", "b"),
    link("forward", "out", "multiply", "a"),
    link("delta", "deltaSeconds", "multiply", "b"),
  ];
  const result = formatGraphNodes(nodes, edges, ["event"], { insertKnots: true });
  const knotted = withKnots(result, edges);

  it("runs no wire through a node it does not connect, and overlaps nothing", () => {
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBoxOverlaps(knotted.nodes);
    expectExecKnotsInLane(result.nodes, result);
  });

  it("keeps wires apart and running left to right, crossing only where the branch's drop must", () => {
    expectNoBackwardWires(knotted.nodes, knotted.edges);
    expect(closestParallelRuns(knotted.nodes, knotted.edges)).toBeGreaterThanOrEqual(20);
    // False drops from Branch to its row below past To String's wire into Print String.
    expect(wireCrossings(knotted.nodes, knotted.edges)).toBe(1);
    // Get Actor Location's long wire to Add drops beside it under Length, then runs level to Add.
    expect(result.knots.find((knot) => knot.edge.target === "add")?.positions).toHaveLength(1);
  });

  it("keeps Length level with Greater Than and takes its far wire to To String through a knot", () => {
    const next = result.nodes;
    expect(handleY(byIdOf(next, "length"), "out", "out")).toBe(handleY(byIdOf(next, "greater"), "in", "a"));
    expect(result.knots.some((knot) => knot.edge.source === "length" && knot.edge.target === "toString")).toBe(true);
  });

  it("tucks each input a gap before its consumer, under the node before it, level with its pin where free", () => {
    const next = result.nodes;
    // Get Actor Rotation sits under Print String, a gap before Set Actor Rotation.
    expect(pos(next, "rotation").x + 320 + FORMAT_GAP_X).toBe(pos(next, "setRotation").x);
    const print = byIdOf(next, "print");
    expect(pos(next, "rotation").y).toBe(print.position.y + print.height! + FORMAT_GAP_Y);
    // Add has the free space under Branch, level with Set Actor Location's Location.
    expect(pos(next, "add").x + 320 + FORMAT_GAP_X).toBe(pos(next, "setLocation").x);
    expect(handleY(byIdOf(next, "add"), "out", "out")).toBe(handleY(byIdOf(next, "setLocation"), "in", "location"));
  });

  it("keeps the exec gaps plain, every block spreading left under the nodes before its owner", () => {
    const next = result.nodes;
    const branch = byIdOf(next, "branch");
    expect(pos(next, "print").x).toBe(branch.position.x + 320 + FORMAT_GAP_X);
    expect(pos(next, "setLocation").x).toBe(branch.position.x + 320 + FORMAT_GAP_X);
    expect(pos(next, "setRotation").x).toBe(pos(next, "print").x + 320 + FORMAT_GAP_X);
    expect(pos(next, "add").x).toBeLessThan(pos(next, "print").x);
    expect(pos(next, "setLocation").y).toBeGreaterThan(pos(next, "print").y);
  });

  it("changes nothing when formatted again with its knots in place", () => {
    const again = formatGraphNodes(knotted.nodes, knotted.edges, ["event"], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });
});

describe("formatGraphNodes on a Sequence graph", () => {
  // Custom Event → Sequence. Then 0 → Print String (In String ← To String ← Add ← Get Array
  // Length ← Make Array ← three Make Int). Then 1 → For Each (Array ← the same Make Array; Loop
  // Body → Print String ← To String ← Index). Then 2 → Set Actor Location (Location ← Divide ←
  // Get Actor Location, Make Float).
  const nodes: FormatNode[] = [
    customEvent("event"),
    editorCard("sequence", 400, 300, [["execIn", "then0"], [null, "then1"], [null, "then2"]], { exec: ["execIn", "then0", "then1", "then2"] }),
    printString("print", 900, 50),
    getter("toString", 100, 800, "in"),
    binary("add", 500, 900),
    getter("length", 800, 600, "array"),
    editorCard("array", 300, 300, [["item0", "out"], ["item1", null], ["item2", null]]),
    getter("int0", 50, 50, "in"),
    getter("int1", 60, 450, "in"),
    getter("int2", 70, 650, "in"),
    editorCard("forEach", 1300, 400, [["execIn", "loopBody"], ["array", "completed"], [null, "element"], [null, "index"]], {
      exec: ["execIn", "loopBody", "completed"],
    }),
    printString("printIndex", 1700, 300),
    getter("indexString", 1600, 900, "in"),
    setter("setLocation", 1200, 1200, "location"),
    binary("divide", 900, 1300),
    getter("location", 400, 1400, "target"),
    getter("float", 300, 1500, "in"),
  ];
  const edges: FormatEdge[] = [
    link("event", "execOut", "sequence", "execIn"),
    link("sequence", "then0", "print", "execIn"),
    link("int0", "out", "array", "item0"),
    link("int1", "out", "array", "item1"),
    link("int2", "out", "array", "item2"),
    link("array", "out", "length", "array"),
    link("length", "out", "add", "a"),
    link("add", "out", "toString", "in"),
    link("toString", "out", "print", "inString"),
    link("sequence", "then1", "forEach", "execIn"),
    link("array", "out", "forEach", "array"),
    link("forEach", "loopBody", "printIndex", "execIn"),
    link("forEach", "index", "indexString", "in"),
    link("indexString", "out", "printIndex", "inString"),
    link("sequence", "then2", "setLocation", "execIn"),
    link("location", "out", "divide", "a"),
    link("float", "out", "divide", "b"),
    link("divide", "out", "setLocation", "location"),
  ];
  const result = formatGraphNodes(nodes, edges, ["event"], { insertKnots: true });
  const knotted = withKnots(result, edges);

  it("runs no wire through a node it does not connect, and overlaps nothing", () => {
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBoxOverlaps(knotted.nodes);
  });

  it("drops Then 1 and Then 2 straight into their rows, each below the row above it", () => {
    expectNoBackwardWires(knotted.nodes, knotted.edges);
    // The drops run clear in the gap after the Sequence: no knots on exec wires.
    expect(result.knots.filter((knot) => knot.edge.sourceHandle?.startsWith("then"))).toEqual([]);
    const print = byIdOf(result.nodes, "print");
    expect(pos(result.nodes, "forEach").y).toBe(print.position.y + print.height! + ROW_GAP);
    expect(pos(result.nodes, "setLocation").y).toBeGreaterThan(pos(result.nodes, "forEach").y);
    expect(closestParallelRuns(knotted.nodes, knotted.edges)).toBeGreaterThanOrEqual(20);
  });

  it("keeps Make Array level with Get Array Length and fans the three Make Int around Item 1", () => {
    const next = result.nodes;
    const at = (id: string, direction: "in" | "out", pin: string) => handleY(byIdOf(next, id), direction, pin);
    expect(at("array", "out", "out")).toBe(at("length", "in", "array"));
    // Centred: the middle source level, the outer two easing toward their pins by the same height.
    expect(at("int1", "out", "out")).toBe(at("array", "in", "item1"));
    expect(at("int0", "out", "out") - at("array", "in", "item0")).toBe(-(at("int2", "out", "out") - at("array", "in", "item2")));
    expect(at("int0", "out", "out")).toBeLessThan(at("array", "in", "item0"));
  });

  it("starts every branch one plain gap after the Sequence, whatever Then 0's block holds", () => {
    const sequence = byIdOf(result.nodes, "sequence");
    for (const id of ["print", "forEach", "setLocation"]) expect(pos(result.nodes, id).x).toBe(sequence.position.x + sequence.width! + FORMAT_GAP_X);
    // For Each still sits right of the Make Array it reads.
    expect(pos(result.nodes, "forEach").x).toBeGreaterThanOrEqual(pos(result.nodes, "array").x + 320 + FORMAT_GAP_X);
  });

  it("changes nothing when formatted again with its knots in place", () => {
    const again = formatGraphNodes(knotted.nodes, knotted.edges, ["event"], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });
});

function byIdOf(list: readonly FormatNode[], id: string): FormatNode {
  return list.find((entry) => entry.id === id)!;
}

describe("formatGraphNodes on a loop with branches sharing inputs", () => {
  // Custom Event → For Each (Array ← Make Array ← two Make Int). Loop Body → Branch (Condition ←
  // Greater Than ← Element). True and False print one To String (← Add ← Element, Index);
  // Completed prints the array's length (← the same Make Array).
  const nodes: FormatNode[] = [
    customEvent("event"),
    editorCard("forEach", 500, 400, [["execIn", "loopBody"], ["array", "completed"], [null, "element"], [null, "index"]], {
      exec: ["execIn", "loopBody", "completed"],
    }),
    editorCard("array", 300, 300, [["item0", "out"], ["item1", null]]),
    getter("int0", 50, 50, "in"),
    getter("int1", 60, 450, "in"),
    editorCard("branch", 900, 300, [["execIn", "true"], ["condition", "false"]], { exec: ["execIn", "true", "false"] }),
    binary("greater", 50, 600),
    printString("printTrue", 1200, 100),
    printString("printFalse", 1250, 600),
    printString("printDone", 1300, 900),
    getter("toString", 300, 900, "in"),
    binary("add", 100, 1200),
    getter("lengthString", 700, 1300, "in"),
    getter("length", 800, 1400, "array"),
  ];
  const edges: FormatEdge[] = [
    link("event", "execOut", "forEach", "execIn"),
    link("int0", "out", "array", "item0"),
    link("int1", "out", "array", "item1"),
    link("array", "out", "forEach", "array"),
    link("forEach", "loopBody", "branch", "execIn"),
    link("forEach", "element", "greater", "a"),
    link("greater", "out", "branch", "condition"),
    link("branch", "true", "printTrue", "execIn"),
    link("branch", "false", "printFalse", "execIn"),
    link("forEach", "element", "add", "a"),
    link("forEach", "index", "add", "b"),
    link("add", "out", "toString", "in"),
    link("toString", "out", "printTrue", "inString"),
    link("toString", "out", "printFalse", "inString"),
    link("forEach", "completed", "printDone", "execIn"),
    link("array", "out", "length", "array"),
    link("length", "out", "lengthString", "in"),
    link("lengthString", "out", "printDone", "inString"),
  ];
  const result = formatGraphNodes(nodes, edges, ["event"], { insertKnots: true });
  const knotted = withKnots(result, edges);

  it("routes Element and Index into A and B without crossing, clear of every node", () => {
    // Follow each wire from its For Each pin through its knots into Add.
    const chain = (handle: string) => {
      const wires: FormatEdge[] = [];
      let next = knotted.edges.find((edge) => edge.source === "forEach" && edge.sourceHandle === handle && (edge.target === "add" || edge.target.startsWith("knot")));
      while (next) {
        wires.push(next);
        const from = next.target;
        next = from.startsWith("knot") ? knotted.edges.find((edge) => edge.source === from) : undefined;
      }
      return wires;
    };
    expect(wireCrossings(knotted.nodes, [...chain("element"), ...chain("index")])).toBe(0);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBackwardWires(knotted.nodes, knotted.edges.filter((edge) => !(edge.source === "forEach" && edge.target === "forEach")));
    expectNoBoxOverlaps(knotted.nodes);
    expect(closestParallelRuns(knotted.nodes, knotted.edges)).toBeGreaterThanOrEqual(20);
    // For Each's three right-bound outputs still pass the branch rows' wires: a bound, which the
    // editor capture reports exactly.
    expect(wireCrossings(knotted.nodes, knotted.edges)).toBeLessThanOrEqual(6);
  });

  it("changes nothing when formatted again with its chained knots in place", () => {
    const again = formatGraphNodes(knotted.nodes, knotted.edges, ["event"], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });
});

// Value pills as the editor measures them: a variable getter or a conversion, 56 tall, its pins
// at half height.
function pill(id: string, x: number, y: number, input: boolean, width = 214): FormatNode {
  const pins: SerializedPin[] = [{ id: "out", name: "out", kind: "data", direction: "out", type: { kind: "float" } }];
  const pinOffsets: Record<string, number> = { [formatPinOffsetKey("out", "out")]: 28 };
  if (input) {
    pins.unshift({ id: "in", name: "in", kind: "data", direction: "in", type: { kind: "float" } });
    pinOffsets[formatPinOffsetKey("in", "in")] = 28;
  }
  return { id, position: { x, y }, width, height: 56, pins, pinOffsets };
}
const execCard = (id: string, x: number, y: number, rows: Row[]) =>
  editorCard(id, x, y, rows, { exec: ["execIn", "execOut", "true", "false", "reset"] });

describe("formatGraphNodes on an Event Tick chain with values", () => {
  // Event Tick → Branch → Do Once → Branch → Delay → Set Visibility → Call IsDone → Destroy Actor.
  // 2D Rich Text → Appear Progress → Greater or Equal.A → Branch.Condition; Delete on Finish →
  // the second Branch's Condition; another 2D Rich Text → Set Visibility.Target. Scattered as a
  // user leaves them.
  const exec = ["tick", "branch1", "once", "branch2", "delay", "vis", "done", "destroy"];
  const nodes: FormatNode[] = [
    execCard("tick", 0, 0, [[null, "execOut"], [null, "delta"]]),
    execCard("branch1", 1000, 0, [["execIn", "true"], ["condition", "false"]]),
    execCard("once", 1300, 40, [["execIn", "execOut"], ["reset", null]]),
    execCard("branch2", 1900, -30, [["execIn", "true"], ["condition", "false"]]),
    execCard("delay", 2300, 0, [["execIn", "execOut"], ["duration", null]]),
    execCard("vis", 2700, 10, [["execIn", "execOut"], ["target", null], ["visible", null], ["children", null]]),
    execCard("done", 3100, 0, [["execIn", "execOut"], ["target", null]]),
    execCard("destroy", 3500, 0, [["execIn", "execOut"], ["target", null]]),
    pill("rich1", 300, 160, false),
    pill("appear", 600, 160, true, 300),
    editorCard("goe", 900, 160, [["a", "out"], ["b", null]]),
    pill("deleteOnFinish", 1700, 160, false),
    pill("rich2", 2600, 0, false),
  ];
  const edges: FormatEdge[] = [
    ...exec.slice(1).map((id, index) => link(exec[index]!, exec[index]!.startsWith("branch") ? "true" : "execOut", id, "execIn")),
    link("rich1", "out", "appear", "in"),
    link("appear", "out", "goe", "a"),
    link("goe", "out", "branch1", "condition"),
    link("deleteOnFinish", "out", "branch2", "condition"),
    link("rich2", "out", "vis", "target"),
  ];
  const result = formatGraphNodes(nodes, edges, [], { insertKnots: true });
  const next = result.nodes;
  const box = (id: string) => boxOf(byIdOf(next, id));

  it("keeps every exec gap at the plain column gap, whatever values the nodes read", () => {
    for (let index = 1; index < exec.length; index++) {
      const before = box(exec[index - 1]!);
      expect(box(exec[index]!).x - (before.x + before.width), exec[index]).toBe(FORMAT_GAP_X);
      expect(box(exec[index]!).y).toBe(0);
    }
  });

  it("tucks each value below the exec row, a gap before what it feeds, its chain running on left", () => {
    for (const [source, target] of [["goe", "branch1"], ["appear", "goe"], ["rich1", "appear"], ["deleteOnFinish", "branch2"], ["rich2", "vis"]] as const) {
      const value = box(source);
      expect(value.x + value.width + FORMAT_GAP_X, source).toBe(box(target).x);
    }
    // Under the exec nodes before their consumers: Delete on Finish under Do Once, the second
    // 2D Rich Text under Delay.
    for (const [value, above] of [["deleteOnFinish", "once"], ["rich2", "delay"], ["goe", "tick"]] as const) {
      expect(box(value).x + box(value).width).toBe(box(above).x + box(above).width);
      expect(box(value).y, value).toBeGreaterThanOrEqual(box(above).y + box(above).height + FORMAT_GAP_Y);
    }
    // Every value sits below each exec node it shares columns with.
    for (const id of ["rich1", "appear", "goe", "deleteOnFinish", "rich2"]) {
      for (const node of exec.map(box)) {
        if (box(id).x >= node.x + node.width || box(id).x + box(id).width <= node.x) continue;
        expect(box(id).y, id).toBeGreaterThanOrEqual(node.y + node.height + FORMAT_GAP_Y);
      }
    }
    // The three-deep chain runs on left past Event Tick.
    expect(box("rich1").x).toBeLessThan(box("tick").x);
    expect(box("rich1").y).toBe(box("goe").y + 69 - 28);
    expectNoOverlaps(next);
  });

  it("runs every wire left to right and clear, with no knots, and a second Format changes nothing", () => {
    expect(result.knots).toEqual([]);
    expectNoBackwardWires(next, edges);
    expectWiresClear(next, edges);
    expect(formatGraphNodes(next, edges, [], { insertKnots: true })).toEqual({ nodes: next, knots: [], removed: [], wires: [] });
  });
});

describe("formatGraphNodes on one value read by three calls", () => {
  // Event Begin Play → Delay → Call Set Text → Set Visibility → Call Play. One 2D Rich Text feeds
  // the Target of all three calls; My Text feeds Set Text's Text.
  const nodes: FormatNode[] = [
    execCard("begin", 0, 0, [[null, "execOut"]]),
    execCard("delay", 300, 0, [["execIn", "execOut"], ["duration", null]]),
    execCard("setText", 800, 0, [["execIn", "execOut"], ["target", null], ["text", null]]),
    execCard("vis", 1100, 0, [["execIn", "execOut"], ["target", null], ["visible", null], ["children", null]]),
    execCard("play", 1400, 0, [["execIn", "execOut"], ["target", null]]),
    pill("rich", 1000, 300, false),
    pill("myText", 620, 220, false),
  ];
  const edges: FormatEdge[] = [
    link("begin", "execOut", "delay", "execIn"),
    link("delay", "execOut", "setText", "execIn"),
    link("setText", "execOut", "vis", "execIn"),
    link("vis", "execOut", "play", "execIn"),
    link("rich", "out", "setText", "target"),
    link("rich", "out", "vis", "target"),
    link("rich", "out", "play", "target"),
    link("myText", "out", "setText", "text"),
  ];
  const result = formatGraphNodes(nodes, edges, ["begin"], { insertKnots: true });
  const knotted = withKnots(result, edges);
  const box = (id: string) => boxOf(byIdOf(result.nodes, id));

  it("puts the value under Delay with Set Text's other input below it, each a gap before Set Text", () => {
    for (const id of ["rich", "myText"]) expect(box(id).x + box(id).width + FORMAT_GAP_X).toBe(box("setText").x);
    expect(box("rich").y).toBe(box("delay").y + box("delay").height + FORMAT_GAP_Y);
    expect(box("myText").y).toBe(box("rich").y + box("rich").height + FORMAT_GAP_Y);
  });

  it("wires the near call directly and the far two through one trunk, one knot before each", () => {
    expect(result.knots).toHaveLength(2);
    const [first, second] = result.knots;
    expect(first!.edge.target).toBe("vis");
    expect(second!.edge.target).toBe("play");
    // Play's wire leaves the knot before Set Visibility: one trunk, not two detours.
    expect(second!.from).toEqual({ knot: 0, index: 0 });
    for (const knot of result.knots) {
      expect(knot.positions).toHaveLength(1);
      const at = knot.positions[0]!;
      // In the gap before its call, below the row, level with the other knot.
      expect(at.x + REROUTE_KNOT_SIZE.width).toBeLessThan(box(knot.edge.target).x);
      expect(at.y).toBe(first!.positions[0]!.y);
    }
    expect(knotted.edges.some((edge) => edge.source === "rich" && edge.target === "setText")).toBe(true);
  });

  it("runs every piece left to right, keeps knots out of nodes, and lays the same when formatted again", () => {
    expectNoBackwardWires(knotted.nodes, knotted.edges);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBoxOverlaps(knotted.nodes);
    const knots = knotted.nodes.filter((entry) => entry.reroute).map((entry) => ({ ...entry.position, ...REROUTE_KNOT_SIZE }));
    for (const knot of knots) {
      for (const entry of knotted.nodes.filter((other) => !other.reroute)) {
        const around = { ...boxOf(entry), x: boxOf(entry).x - 8, y: boxOf(entry).y - 8, width: boxOf(entry).width + 16, height: boxOf(entry).height + 16 };
        expect(boxesOverlap(knot, around), entry.id).toBe(false);
      }
    }
    const again = formatGraphNodes(knotted.nodes, knotted.edges, ["begin"], { insertKnots: true });
    expect(again).toEqual({ nodes: knotted.nodes, knots: [], removed: [], wires: [] });
  });

  it("removes knots a changed graph no longer needs instead of adding to them", () => {
    // Play no longer reads the value: the trunk's shape changed, so its knots go, the wire to Set
    // Visibility comes back direct or with new knots of its own, and nothing accumulates.
    const fewer = knotted.edges.filter((edge) => !(edge.target === "play" && edge.targetHandle === "target"));
    const changed = formatGraphNodes(knotted.nodes, fewer, ["begin"], { insertKnots: true });
    const applied = withKnots(changed, fewer);
    expect(applied.nodes.filter((entry) => entry.reroute).length).toBeLessThanOrEqual(1);
    expect(formatGraphNodes(applied.nodes, applied.edges, ["begin"], { insertKnots: true }).knots).toEqual([]);
  });
});

describe("formatGraphNodes with a call whose result a later node reads", () => {
  it("keeps the call on the exec row and wires its result straight on", () => {
    const nodes = [node("a", 0, 0), node("call", 500, 300, execWithResultOut), node("d", 900, 900, execWithValueIn)];
    const edges = [execEdge("a", "call"), execEdge("call", "d"), dataEdge("call", "d", "value", "result")];
    const result = formatGraphNodes(nodes, edges, ["a"], { insertKnots: true });
    expect(pos(result.nodes, "call")).toEqual({ x: EXEC_STEP, y: 0 });
    expect(pos(result.nodes, "d")).toEqual({ x: 2 * EXEC_STEP, y: 0 });
    expect(result.knots).toEqual([]);
    expectNoBackwardWires(result.nodes, edges);
  });
});

// A delegate wire runs from a custom event's Output Delegate (a `delegate` data pin in its title bar)
// into a delegate input: Bind Event to <Dispatcher>'s Event, as `flow.dispatcher.bind` declares it.
const beginPlay = (id: string, x: number, y: number) => editorCard(id, x, y, [[null, "execOut"]], { exec: ["execOut"] });
function bindEvent(id: string, x: number, y: number): FormatNode {
  const card = editorCard(id, x, y, [["execIn", "execOut"], ["target", null], ["event", null]], { exec: ["execIn", "execOut"] });
  return {
    ...card,
    pins: card.pins!.map((entry) =>
      entry.id === "target"
        ? { ...entry, type: { kind: "objectRef", classId: "Actor" } }
        : entry.id === "event"
          ? { ...entry, type: { kind: "delegate", inputs: [] } }
          : entry,
    ),
  };
}
const eventAt = (id: string, x: number, y: number): FormatNode => ({ ...customEvent(id), position: { x, y } });
const bind = (event: string, binder: string) => link(event, "OutputDelegate", binder, "event");

describe("formatGraphNodes on an event bound through a delegate", () => {
  // Event Begin Play → Bind Event to On Damaged (Event ← On Hit's Output Delegate). On Hit → Print
  // String → Print String. Every node starts scattered.
  const nodes: FormatNode[] = [
    beginPlay("begin", 0, 0),
    bindEvent("bind", 900, 700),
    eventAt("onHit", 1500, -400),
    printString("print1", -600, 900),
    printString("print2", 2200, 1600),
  ];
  const edges: FormatEdge[] = [
    link("begin", "execOut", "bind", "execIn"),
    bind("onHit", "bind"),
    link("onHit", "execOut", "print1", "execIn"),
    link("print1", "execOut", "print2", "execIn"),
  ];

  it("lays the bound event's chain out as its own row directly below its binder's row", () => {
    const next = layout(nodes, edges, ["begin"]);
    // Bind continues Begin Play's row; On Hit ends a column gap before Bind, so the delegate wire runs
    // left to right into Event, one row gap below Bind (52 + 3 × 44 = 184 high).
    expect(pos(next, "bind")).toEqual({ x: 320 + FORMAT_GAP_X, y: 0 });
    expect(pos(next, "onHit")).toEqual({ x: 440 - FORMAT_GAP_X - 328, y: 184 + ROW_GAP });
    // Its chain runs on along that row, each exec input level with On Hit's Then (75 below its top).
    expect(pos(next, "print1")).toEqual({ x: -8 + 328 + FORMAT_GAP_X, y: 280 + 75 - 69 });
    expect(pos(next, "print2")).toEqual({ x: 440 + 320 + FORMAT_GAP_X, y: 286 });
    expectNoBoxOverlaps(next);
  });

  it("formats the same with nothing selected, and again changes nothing", () => {
    const selected = formatGraphNodes(nodes, edges, ["begin"], { insertKnots: true });
    const whole = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    expect(whole).toEqual(selected);
    const knotted = withKnots(selected, edges);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBoxOverlaps(knotted.nodes);
    const again = formatGraphNodes(knotted.nodes, knotted.edges, [], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });

  it("leaves the bound chain where it is when the binder is not part of what is formatted", () => {
    // Bind → After → Tail: selecting After formats only After's chain.
    const withAfter = [...nodes, printString("after", 3000, 3000), printString("tail", 100, 3200)];
    const wires = [...edges, link("bind", "execOut", "after", "execIn"), link("after", "execOut", "tail", "execIn")];
    const next = layout(withAfter, wires, ["after"]);
    for (const id of ["begin", "bind", "onHit", "print1", "print2"]) expect(pos(next, id)).toEqual(pos(withAfter, id));
    expect(pos(next, "tail")).toEqual({ x: 3000 + 320 + FORMAT_GAP_X, y: 3000 });
  });

  it("formats the event alone from the event, without moving its binder", () => {
    const next = layout(nodes, edges, ["onHit"]);
    expect(pos(next, "onHit")).toEqual({ x: 1500, y: -400 });
    expect(pos(next, "print1")).toEqual({ x: 1500 + 328 + FORMAT_GAP_X, y: -400 + 75 - 69 });
    for (const id of ["begin", "bind"]) expect(pos(next, id)).toEqual(pos(nodes, id));
  });

  it("reads a Reroute knot on the delegate wire as the direct wire, and removes it from that clear wire", () => {
    const knotted = [...nodes, { id: "knot", position: { x: 4000, y: 4000 }, pins: knotPins, reroute: true }];
    const wires = [
      ...edges.filter((edge) => edge.targetHandle !== "event"),
      link("onHit", "OutputDelegate", "knot", "in"),
      link("knot", "out", "bind", "event"),
    ];
    const result = formatGraphNodes(knotted, wires, ["begin"], { insertKnots: true });
    const direct = layout(nodes, edges, ["begin"]);
    for (const id of ["begin", "bind", "onHit", "print1", "print2"]) expect(pos(result.nodes, id)).toEqual(pos(direct, id));
    expect(result.removed).toEqual(["knot"]);
    expect(result.wires).toEqual([{ source: "onHit", sourceHandle: "OutputDelegate", target: "bind", targetHandle: "event" }]);
  });

  it("formats every bound event of a chain, each chain directly below what it binds, recursively", () => {
    // Begin Play → Bind A (← On Hit) → Bind B (← On Death). On Hit → Print → Bind C (← On Land) →
    // Print. On Death → Print. On Land → Print.
    const graph: FormatNode[] = [
      beginPlay("begin", 0, 0),
      bindEvent("bindA", 700, 900),
      bindEvent("bindB", 1400, -300),
      eventAt("onHit", 2000, 2000),
      printString("hitPrint", -800, 400),
      bindEvent("bindC", 300, 2600),
      printString("hitTail", 1800, 1800),
      eventAt("onDeath", -500, -900),
      printString("deathPrint", 2500, 0),
      eventAt("onLand", 3000, 3000),
      printString("landPrint", 100, 100),
    ];
    const wires: FormatEdge[] = [
      link("begin", "execOut", "bindA", "execIn"),
      link("bindA", "execOut", "bindB", "execIn"),
      bind("onHit", "bindA"),
      bind("onDeath", "bindB"),
      link("onHit", "execOut", "hitPrint", "execIn"),
      link("hitPrint", "execOut", "bindC", "execIn"),
      bind("onLand", "bindC"),
      link("bindC", "execOut", "hitTail", "execIn"),
      link("onDeath", "execOut", "deathPrint", "execIn"),
      link("onLand", "execOut", "landPrint", "execIn"),
    ];
    const result = formatGraphNodes(graph, wires, [], { insertKnots: true });
    const next = result.nodes;
    const at = (id: string) => pos(next, id);
    // Each event ends a column gap before its binder, below it, and its chain runs right of it.
    for (const [event, binder, first] of [["onHit", "bindA", "hitPrint"], ["onDeath", "bindB", "deathPrint"], ["onLand", "bindC", "landPrint"]] as const) {
      expect(at(event).x + 328 + FORMAT_GAP_X, event).toBe(at(binder).x);
      expect(at(event).y, event).toBeGreaterThan(at(binder).y + 184);
      expect(at(first), first).toEqual({ x: at(event).x + 328 + FORMAT_GAP_X, y: at(event).y + 75 - 69 });
    }
    // On Hit's row comes first, right below Begin Play's; On Land's (bound in it) and On Death's
    // (bound later in Begin Play's row) follow.
    expect(at("onHit").y).toBe(184 + ROW_GAP);
    expect(at("onLand").y).toBeGreaterThan(at("onHit").y);
    expect(at("onDeath").y).toBeGreaterThan(at("onHit").y);
    const knotted = withKnots(result, wires);
    expectNoBoxOverlaps(knotted.nodes);
    expectWiresClear(knotted.nodes, knotted.edges);
    const again = formatGraphNodes(knotted.nodes, knotted.edges, [], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });

  it("formats an event bound from two places once, below the first binder", () => {
    const graph: FormatNode[] = [
      beginPlay("begin", 0, 0),
      bindEvent("bindA", 700, 900),
      bindEvent("bindB", 1400, -300),
      eventAt("onHit", 2000, 2000),
      printString("hitPrint", -800, 400),
    ];
    const wires: FormatEdge[] = [
      link("begin", "execOut", "bindA", "execIn"),
      link("bindA", "execOut", "bindB", "execIn"),
      bind("onHit", "bindA"),
      bind("onHit", "bindB"),
      link("onHit", "execOut", "hitPrint", "execIn"),
    ];
    const next = layout(graph, wires, []);
    expect(pos(next, "onHit")).toEqual({ x: pos(next, "bindA").x - FORMAT_GAP_X - 328, y: 184 + ROW_GAP });
    expect(pos(next, "hitPrint")).toEqual({ x: pos(next, "onHit").x + 328 + FORMAT_GAP_X, y: pos(next, "onHit").y + 6 });
    expectNoBoxOverlaps(next);
  });

  it("formats an event that binds itself once, and stops", () => {
    // On Hit → Print → Rebind (← On Hit): the delegate wire runs back into its own chain.
    const graph: FormatNode[] = [
      beginPlay("begin", 0, 0),
      bindEvent("bind", 900, 700),
      eventAt("onHit", 1500, -400),
      printString("print1", -600, 900),
      bindEvent("rebind", 50, 50),
    ];
    const wires: FormatEdge[] = [
      link("begin", "execOut", "bind", "execIn"),
      bind("onHit", "bind"),
      link("onHit", "execOut", "print1", "execIn"),
      link("print1", "execOut", "rebind", "execIn"),
      bind("onHit", "rebind"),
    ];
    const next = layout(graph, wires, ["begin"]);
    expect(pos(next, "onHit")).toEqual({ x: -8, y: 280 });
    expect(pos(next, "rebind")).toEqual({ x: 880, y: 286 });
    expectNoBoxOverlaps(next);
    // From the event alone: its own Rebind binds it back, and it stays where it is.
    const alone = layout(graph, wires, ["onHit"]);
    expect(pos(alone, "onHit")).toEqual({ x: 1500, y: -400 });
    expect(pos(alone, "rebind")).toEqual({ x: 1500 + 328 + FORMAT_GAP_X + 320 + FORMAT_GAP_X, y: -394 });
  });

  it("keeps a pure Create Event's delegate a parameter input, since it leads no chain", () => {
    // Create Event (`flow.delegate.create`): Object in, a `delegate` Event out, no exec pins.
    const card = editorCard("create", 2000, 2000, [["object", "event"]]);
    const create = { ...card, pins: card.pins!.map((entry) => (entry.id === "event" ? { ...entry, type: { kind: "delegate", inputs: [] } } : entry)) };
    const graph = [beginPlay("begin", 0, 0), bindEvent("bind", 900, 700), create];
    const next = layout(graph, [link("begin", "execOut", "bind", "execIn"), link("create", "event", "bind", "event")], ["begin"]);
    // Create Event is Bind's input: under Begin Play, a column gap before Bind.
    expect(pos(next, "bind").x).toBe(320 + FORMAT_GAP_X);
    expect(pos(next, "create").x + 320 + FORMAT_GAP_X).toBe(pos(next, "bind").x);
  });

  it("binds through a knot that feeds two binders, the event a column gap before the first binder", () => {
    // On Hit → knot → Bind A's Event and Bind B's Event: read as On Hit's delegate wires into both.
    const graph: FormatNode[] = [
      beginPlay("begin", 0, 0),
      bindEvent("bindA", 700, 900),
      bindEvent("bindB", 1400, -300),
      eventAt("onHit", 2000, 2000),
      printString("hitPrint", -800, 400),
      { id: "knot", position: { x: 4000, y: 4000 }, pins: knotPins, reroute: true },
    ];
    const wires: FormatEdge[] = [
      link("begin", "execOut", "bindA", "execIn"),
      link("bindA", "execOut", "bindB", "execIn"),
      link("onHit", "OutputDelegate", "knot", "in"),
      link("knot", "out", "bindA", "event"),
      link("knot", "out", "bindB", "event"),
      link("onHit", "execOut", "hitPrint", "execIn"),
    ];
    const result = formatGraphNodes(graph, wires, ["begin"], { insertKnots: true });
    const next = result.nodes;
    expect(pos(next, "onHit").x + 328 + FORMAT_GAP_X).toBe(pos(next, "bindA").x);
    expect(pos(next, "onHit").y).toBeGreaterThan(pos(next, "bindA").y);
    expect(pos(next, "hitPrint")).toEqual({ x: pos(next, "onHit").x + 328 + FORMAT_GAP_X, y: pos(next, "onHit").y + 6 });
    const knotted = withKnots(result, wires);
    expectNoBoxOverlaps(knotted.nodes);
    expectWiresClear(knotted.nodes, knotted.edges);
    expectNoBackwardWires(knotted.nodes, knotted.edges);
    const again = formatGraphNodes(knotted.nodes, knotted.edges, ["begin"], { insertKnots: true });
    expect(again).toEqual({ nodes: knotted.nodes, knots: [], removed: [], wires: [] });
  });

  it("puts the bound row below its binder's parameter block too", () => {
    // Bind's Target ← Get Player Pawn.
    const graph = [...nodes, getter("pawn", 3000, -2000, null, "out")];
    const wires = [...edges, link("pawn", "out", "bind", "target")];
    const next = layout(graph, wires, ["begin"]);
    const pawn = byIdOf(next, "pawn");
    expect(pos(next, "onHit").y).toBeGreaterThanOrEqual(pawn.position.y + sizeOf(pawn).height + ROW_GAP);
    expect(pos(next, "onHit").x + 328 + FORMAT_GAP_X).toBe(pos(next, "bind").x);
    expectNoBoxOverlaps(next);
  });
});

// A function's inputs fill a menu: each value goes to a call of its own, further and further down the chain.
describe("formatGraphNodes on inputs read along a chain", () => {
  const values = ["question", "a", "b", "c", "hideAnswers"];
  const calls = ["setText", "labelA", "labelB", "labelC", "setHidden"];
  const nodes: FormatNode[] = [
    editorCard("inputs", 0, 0, [[null, "exec"], ...values.map((value): Row => [null, value])], { exec: ["exec"] }),
    ...calls.map((call, index) => setter(call, 500 + 400 * index, 60 * index, "value")),
    // A Get for each call's Target sits under the call before it, where the inputs' wires would run.
    ...calls.map((call, index) => getter(`${call}Target`, 400 * index, 600, null)),
  ];
  const edges: FormatEdge[] = [
    ...calls.map((call, index) => link(index === 0 ? "inputs" : calls[index - 1]!, index === 0 ? "exec" : "execOut", call, "execIn")),
    ...values.map((value, index) => link("inputs", value, calls[index]!, "value")),
    ...calls.map((call) => link(`${call}Target`, "out", call, "target")),
  ];

  it("takes every wire around the nodes in its way, left to right, and changes nothing when formatted again", () => {
    const first = formatGraphNodes(nodes, edges, [], { insertKnots: true });
    const knotted = withKnots(first, edges);
    // So many wires leave one node that the later ones pass its knots closely; none runs through anything.
    const isKnot = (id: string) => knotted.nodes.some((entry) => entry.id === id && entry.reroute);
    expect(wireClearances(knotted.nodes, knotted.edges).filter(({ node: near, distance }) => distance < (isKnot(near) ? 2 : 8))).toEqual([]);
    expectNoBackwardWires(knotted.nodes, knotted.edges);
    expectNoBoxOverlaps(knotted.nodes);
    const again = formatGraphNodes(knotted.nodes, knotted.edges, [], { insertKnots: true });
    expect(again.knots).toEqual([]);
    expect(again.removed).toEqual([]);
    expect(again.nodes).toEqual(knotted.nodes);
  });
});
