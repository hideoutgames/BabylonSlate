import { describe, expect, it } from "vitest";
import {
  createDefaultBehaviourTree,
  parseBehaviourTreeDocument,
  type BehaviourTreeDocument,
  type BtNode,
} from "./index";
import {
  BT_CHILDREN_HANDLE,
  BT_NODE_TYPE,
  BT_PARENT_HANDLE,
  applyNodePositions,
  behaviourTreeToSerialized,
  hydrateBehaviourTreeForEditor,
  layoutBehaviourTree,
  pinsForBtKind,
  reorderSiblingsByPosition,
  serializedToBehaviourTree,
} from "./serialize";

function node(
  id: string,
  kind: BtNode["kind"],
  classId: string,
  children: string[] = [],
): BtNode {
  return {
    id,
    kind,
    classId,
    children,
    decorators: [],
    services: [],
    properties: {},
  };
}

describe("behaviour tree serialize", () => {
  it("maps parent-child edges with children/parent handles and sortIndex", () => {
    const tree = createDefaultBehaviourTree();
    const graph = behaviourTreeToSerialized(tree);
    expect(graph.nodes.every((entry) => entry.type === BT_NODE_TYPE)).toBe(true);
    expect(graph.edges).toEqual([
      {
        id: "bt-root-sequence",
        source: "root",
        target: "sequence",
        sourceHandle: BT_CHILDREN_HANDLE,
        targetHandle: BT_PARENT_HANDLE,
      },
      {
        id: "bt-sequence-task",
        source: "sequence",
        target: "task",
        sourceHandle: BT_CHILDREN_HANDLE,
        targetHandle: BT_PARENT_HANDLE,
      },
    ]);
    const sequence = graph.nodes.find((entry) => entry.id === "sequence");
    expect(sequence?.data.sortIndex).toBe(0);
    expect(sequence?.data.title).toBe("Sequence");
    expect(graph.nodes.find((entry) => entry.id === "root")?.data.__protected).toBe(true);
    expect(Array.isArray(sequence?.data.decorators)).toBe(true);
    expect(
      (graph.nodes.find((entry) => entry.id === "root")?.data.__pins as Array<{ id: string }>)
        ?.map((pin) => pin.id),
    ).toEqual([BT_CHILDREN_HANDLE]);
  });

  it("round-trips a tree with attached decorator rows (not independent nodes)", () => {
    const tree = createDefaultBehaviourTree();
    const sequence = tree.nodes.find((entry) => entry.id === "sequence")!;
    sequence.decorators.push({
      id: "dec-1",
      classId: "bt.decorator.blackboardIsSet",
      abortMode: "self",
      observedKeys: ["alert"],
      properties: { key: "alert" },
    });
    const graph = behaviourTreeToSerialized(tree);
    expect(graph.nodes.map((entry) => entry.id).sort()).toEqual([
      "root",
      "sequence",
      "task",
    ]);
    expect(graph.nodes.find((entry) => entry.id === "sequence")?.data.decorators).toEqual(
      sequence.decorators.map((row) => ({
        ...row,
        title: "Blackboard Is Set",
      })),
    );
    const restored = serializedToBehaviourTree(graph, tree);
    expect(restored.nodes.find((entry) => entry.id === "sequence")?.decorators).toEqual(
      sequence.decorators,
    );
  });

  it("reads a canvas service interval the way the document parser does", () => {
    const tree = createDefaultBehaviourTree();
    const graph = behaviourTreeToSerialized(tree);
    const sequence = graph.nodes.find((entry) => entry.id === "sequence")!;
    sequence.data.services = [
      { id: "missing", classId: "bt.service.setBlackboard", properties: {} },
      { id: "broken", classId: "bt.service.setBlackboard", intervalMs: Number.NaN, properties: {} },
    ];
    const canvas = serializedToBehaviourTree(graph, tree).nodes.find((entry) => entry.id === "sequence")!;
    const stored = parseBehaviourTreeDocument({
      ...tree,
      nodes: tree.nodes.map((entry) =>
        entry.id === "sequence" ? { ...entry, services: sequence.data.services } : entry,
      ),
    })!.nodes.find((entry) => entry.id === "sequence")!;
    expect(canvas.services).toEqual(stored.services);
    expect(canvas.services.map((row) => row.intervalMs)).toEqual([250, 250]);
  });

  it("lays out the root above its children", () => {
    const tree = createDefaultBehaviourTree();
    const positions = layoutBehaviourTree(tree);
    const root = positions.get("root")!;
    const sequence = positions.get("sequence")!;
    const task = positions.get("task")!;
    expect(root.y).toBeLessThan(sequence.y);
    expect(sequence.y).toBeLessThan(task.y);
  });

  it("reorders siblings by canvas x then re-layout keeps that order", () => {
    const tree: BehaviourTreeDocument = {
      name: "Siblings",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        node("root", "selector", "bt.composite.selector", ["a", "b"]),
        node("a", "task", "bt.task.succeed"),
        node("b", "task", "bt.task.fail"),
      ],
    };
    const reordered = reorderSiblingsByPosition(tree, {
      a: { x: 400, y: 200 },
      b: { x: 10, y: 200 },
    });
    expect(reordered.nodes.find((entry) => entry.id === "root")?.children).toEqual([
      "b",
      "a",
    ]);
  });

  it("keeps equal-x siblings in their original order", () => {
    const tree: BehaviourTreeDocument = {
      name: "Ties",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        node("root", "selector", "bt.composite.selector", ["a", "b", "c"]),
        node("a", "task", "bt.task.succeed"),
        node("b", "task", "bt.task.fail"),
        node("c", "task", "bt.task.wait"),
      ],
    };
    const reordered = reorderSiblingsByPosition(tree, {
      a: { x: 10 },
      b: { x: 10 },
      c: { x: 10 },
    });
    expect(reordered.nodes.find((entry) => entry.id === "root")?.children).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("uses persisted editor positions instead of recomputing layout", () => {
    const tree = createDefaultBehaviourTree();
    tree.editorPositions = {
      root: { x: 12, y: 8 },
      sequence: { x: 400, y: 8 },
      task: { x: 400, y: 300 },
    };
    const graph = behaviourTreeToSerialized(tree);
    expect(graph.nodes.find((entry) => entry.id === "sequence")?.position).toEqual({
      x: 400,
      y: 8,
    });
    expect(graph.nodes.find((entry) => entry.id === "root")?.position).toEqual({
      x: 12,
      y: 8,
    });
  });

  it("fills missing persisted positions from computed layout without writing them", () => {
    const tree = createDefaultBehaviourTree();
    tree.editorPositions = { root: { x: 80, y: 16 } };
    const graph = behaviourTreeToSerialized(tree);
    expect(graph.nodes.find((entry) => entry.id === "root")?.position).toEqual({
      x: 80,
      y: 16,
    });
    const sequence = graph.nodes.find((entry) => entry.id === "sequence")?.position;
    const task = graph.nodes.find((entry) => entry.id === "task")?.position;
    expect(sequence).toEqual(layoutBehaviourTree(tree).get("sequence"));
    expect(task).toEqual(layoutBehaviourTree(tree).get("task"));
    expect(tree.editorPositions).toEqual({ root: { x: 80, y: 16 } });
  });

  it("captures canvas positions when converting a graph back to a tree", () => {
    const tree = createDefaultBehaviourTree();
    const graph = behaviourTreeToSerialized(tree);
    graph.nodes = graph.nodes.map((entry) =>
      entry.id === "task"
        ? { ...entry, position: { x: 333, y: 444 } }
        : entry,
    );
    const restored = serializedToBehaviourTree(graph, tree);
    expect(restored.editorPositions?.task).toEqual({ x: 333, y: 444 });
    expect(restored.nodes.find((entry) => entry.id === "sequence")?.children).toEqual([
      "task",
    ]);
  });

  it("keeps previous sibling order when canvas X is tied", () => {
    const tree: BehaviourTreeDocument = {
      name: "Tie",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        node("root", "selector", "bt.composite.selector", ["a", "b"]),
        node("a", "task", "bt.task.succeed"),
        node("b", "task", "bt.task.fail"),
      ],
    };
    const graph = behaviourTreeToSerialized(tree);
    const restored = serializedToBehaviourTree(
      {
        ...graph,
        nodes: graph.nodes.map((entry) =>
          entry.id === "a" || entry.id === "b"
            ? { ...entry, position: { x: 40, y: 200 } }
            : entry,
        ),
        edges: [
          {
            id: "bt-root-b",
            source: "root",
            target: "b",
            sourceHandle: BT_CHILDREN_HANDLE,
            targetHandle: BT_PARENT_HANDLE,
          },
          {
            id: "bt-root-a",
            source: "root",
            target: "a",
            sourceHandle: BT_CHILDREN_HANDLE,
            targetHandle: BT_PARENT_HANDLE,
          },
        ],
      },
      tree,
    );
    expect(restored.nodes.find((entry) => entry.id === "root")?.children).toEqual([
      "a",
      "b",
    ]);
  });

  it("persists moved positions and reorders siblings in one document", () => {
    const tree: BehaviourTreeDocument = {
      name: "Move",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        node("root", "selector", "bt.composite.selector", ["a", "b"]),
        node("a", "task", "bt.task.succeed"),
        node("b", "task", "bt.task.fail"),
      ],
    };
    const next = applyNodePositions(tree, {
      root: { x: 40, y: 10 },
      a: { x: 400, y: 200 },
      b: { x: 10, y: 200 },
    });
    expect(next.nodes.find((entry) => entry.id === "root")?.children).toEqual(["b", "a"]);
    expect(next.editorPositions).toEqual({
      root: { x: 40, y: 10 },
      a: { x: 400, y: 200 },
      b: { x: 10, y: 200 },
    });
  });

  it("hydrates parent/children pins for the editor", () => {
    const graph = hydrateBehaviourTreeForEditor(
      behaviourTreeToSerialized(createDefaultBehaviourTree()),
    );
    const root = graph.nodes.find((entry) => entry.id === "root");
    const sequence = graph.nodes.find((entry) => entry.id === "sequence");
    const rootPins = root?.data.__pins as Array<{ id: string }>;
    const sequencePins = sequence?.data.__pins as Array<{ id: string }>;
    expect(rootPins?.map((pin) => pin.id)).toEqual([BT_CHILDREN_HANDLE]);
    expect(sequencePins?.map((pin) => pin.id)).toEqual([
      BT_PARENT_HANDLE,
      BT_CHILDREN_HANDLE,
    ]);
  });

  it("omits the parent pin for the root selector", () => {
    expect(pinsForBtKind("selector").map((pin) => pin.id)).toEqual([
      BT_PARENT_HANDLE,
      BT_CHILDREN_HANDLE,
    ]);
    expect(pinsForBtKind("selector", { isRoot: true }).map((pin) => pin.id)).toEqual(
      [BT_CHILDREN_HANDLE],
    );
    expect(pinsForBtKind("task", { isRoot: true }).map((pin) => pin.id)).toEqual([]);
  });

  it("hydrates a missing pin list from __protected", () => {
    const graph = hydrateBehaviourTreeForEditor({
      nodes: [
        {
          id: "root",
          type: BT_NODE_TYPE,
          position: { x: 0, y: 0 },
          data: { kind: "selector", classId: "bt.composite.selector", __protected: true },
        },
      ],
      edges: [],
    });
    expect(
      (graph.nodes[0]?.data.__pins as Array<{ id: string }>)?.map((pin) => pin.id),
    ).toEqual([BT_CHILDREN_HANDLE]);
  });

  it("returns exact cloned editorPositions on the fast path, computes layout for missing nodes, and keeps identity when sibling order is unchanged", () => {
    const doc: BehaviourTreeDocument = {
      name: "MultiBranch",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        node("root", "selector", "bt.composite.selector", ["left", "right"]),
        node("left", "sequence", "bt.composite.sequence", ["l1", "l2"]),
        node("right", "sequence", "bt.composite.sequence", ["r1", "r2"]),
        node("l1", "task", "bt.task.succeed"),
        node("l2", "task", "bt.task.fail"),
        node("r1", "task", "bt.task.wait"),
        node("r2", "task", "bt.task.succeed"),
      ],
      editorPositions: {
        root: { x: 200, y: 10 },
        left: { x: 50, y: 120 },
        right: { x: 350, y: 120 },
        l1: { x: 10, y: 240 },
        l2: { x: 90, y: 240 },
        r1: { x: 310, y: 240 },
        r2: { x: 390, y: 240 },
      },
    };

    const fast = layoutBehaviourTree(doc);
    expect(fast.size).toBe(doc.nodes.length);
    for (const entry of doc.nodes) {
      expect(fast.get(entry.id)).toEqual(doc.editorPositions![entry.id]);
      expect(fast.get(entry.id)).not.toBe(doc.editorPositions![entry.id]);
    }

    // Reordering when positions already match child order preserves document identity.
    expect(reorderSiblingsByPosition(doc, doc.editorPositions!)).toBe(doc);

    // Serializing -> deserializing preserves multi-branch sortIndex and sibling order.
    const serialized = behaviourTreeToSerialized(doc);
    expect(serialized.nodes.find((entry) => entry.id === "l2")?.data.sortIndex).toBe(1);
    expect(serialized.nodes.find((entry) => entry.id === "r2")?.data.sortIndex).toBe(1);
    const roundTripped = serializedToBehaviourTree(serialized, doc);
    expect(roundTripped.nodes.find((entry) => entry.id === "left")?.children).toEqual(["l1", "l2"]);
    expect(roundTripped.nodes.find((entry) => entry.id === "right")?.children).toEqual(["r1", "r2"]);

    // Adding a node missing from editorPositions falls back to layout for the new node while honoring saved positions.
    const withNewNode: BehaviourTreeDocument = {
      ...doc,
      nodes: [
        ...doc.nodes.map((entry) => (entry.id === "right" ? { ...entry, children: ["r1", "r2", "r3"] } : entry)),
        node("r3", "task", "bt.task.fail"),
      ],
    };
    const mixed = layoutBehaviourTree(withNewNode);
    expect(mixed.get("root")).toEqual({ x: 200, y: 10 });
    expect(mixed.get("r3")).toBeDefined();
    expect(Number.isFinite(mixed.get("r3")!.x)).toBe(true);
    expect(Number.isFinite(mixed.get("r3")!.y)).toBe(true);
  });
});
