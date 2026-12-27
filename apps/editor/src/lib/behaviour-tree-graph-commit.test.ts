import { describe, expect, it } from "vitest";
import {
  behaviourTreeToSerialized,
  createDefaultBehaviourTree,
  type BehaviourTreeDocument,
} from "@haptic/behaviour-tree";
import { commitBehaviourTreeGraphChange } from "./behaviour-tree-graph-commit";

function treeWithSiblings(): BehaviourTreeDocument {
  const doc = createDefaultBehaviourTree();
  doc.nodes.push({
    id: "wait",
    kind: "task",
    classId: "bt.task.wait",
    children: [],
    decorators: [],
    services: [],
    properties: { durationMs: 100 },
  });
  const sequence = doc.nodes.find((node) => node.id === "sequence")!;
  sequence.children = ["task", "wait"];
  return doc;
}

describe("commitBehaviourTreeGraphChange", () => {
  it("applies positions without a merge key so each finished move is one undo", () => {
    const doc = treeWithSiblings();
    const graph = behaviourTreeToSerialized(doc);
    graph.nodes = graph.nodes.map((entry) =>
      entry.id === "wait" ? { ...entry, position: { x: -40, y: 360 } } : entry,
    );
    const first = commitBehaviourTreeGraphChange(doc, graph, { kind: "position" }, "sequence");
    expect(first.mergeKey).toBeUndefined();
    expect(first.next.nodes.find((node) => node.id === "sequence")?.children).toEqual([
      "wait",
      "task",
    ]);

    const movedAgain = behaviourTreeToSerialized(first.next);
    movedAgain.nodes = movedAgain.nodes.map((entry) =>
      entry.id === "wait" ? { ...entry, position: { x: 800, y: 360 } } : entry,
    );
    const second = commitBehaviourTreeGraphChange(
      first.next,
      movedAgain,
      { kind: "position" },
      "sequence",
    );
    expect(second.mergeKey).toBeUndefined();
    expect(second.next.nodes.find((node) => node.id === "sequence")?.children).toEqual([
      "task",
      "wait",
    ]);
  });
  it("draws a node added as the last child right of its siblings, so the order holds on the next edit", () => {
    let doc = treeWithSiblings();
    doc.editorPositions = {
      root: { x: 200, y: 0 }, sequence: { x: 200, y: 180 }, task: { x: 80, y: 360 }, wait: { x: 330, y: 360 },
      // Another branch's node stands where the next child would go.
      other: { x: 600, y: 380 },
    };
    doc.nodes.push({ ...doc.nodes.find((node) => node.id === "task")!, id: "other" });
    doc.nodes.find((node) => node.id === "root")!.children = ["sequence", "other"];
    const added = (id: string, position: { x: number; y: number }) => {
      const graph = behaviourTreeToSerialized(doc);
      const task = graph.nodes.find((entry) => entry.id === "task")!;
      graph.nodes = [...graph.nodes, { ...task, id, position }];
      doc = commitBehaviourTreeGraphChange(doc, graph, undefined, "sequence").next;
    };
    const order = () => doc.nodes.find((node) => node.id === "sequence")!.children;
    // Add Node puts a new node in the middle of the view, here between the siblings.
    added("move", { x: 210, y: 300 });
    expect(order()).toEqual(["task", "wait", "move"]);
    expect(doc.editorPositions!.move).toEqual({ x: 848, y: 360 });
    added("wait-2", { x: 210, y: 300 });
    expect(order()).toEqual(["task", "wait", "move", "wait-2"]);
    // Wherever Add Node put it: in the children's row, right of the last one.
    added("move-2", { x: 1500, y: 700 });
    expect(doc.editorPositions!["move-2"]).toEqual({ x: 1344, y: 360 });
    // Any later edit of the canvas reads the order from the positions.
    expect(commitBehaviourTreeGraphChange(doc, behaviourTreeToSerialized(doc), undefined, "sequence").next.nodes.find((node) => node.id === "sequence")!.children)
      .toEqual(["task", "wait", "move", "wait-2", "move-2"]);
  });

  it("draws a first child under its parent, below its decorators, not beside it", () => {
    const doc = treeWithSiblings();
    const sequence = doc.nodes.find((node) => node.id === "sequence")!;
    sequence.children = [];
    sequence.decorators = [{ id: "d", classId: "bt.decorator.loop", abortMode: "none", observedKeys: [], properties: {} }];
    doc.nodes = doc.nodes.filter((node) => node.kind !== "task");
    doc.editorPositions = { root: { x: 200, y: 0 }, sequence: { x: 200, y: 180 } };
    const graph = behaviourTreeToSerialized(doc);
    graph.nodes.push({ ...graph.nodes[0]!, id: "wait", position: { x: 460, y: 190 }, data: { kind: "task", classId: "bt.task.wait" } });
    const { next } = commitBehaviourTreeGraphChange(doc, graph, undefined, "sequence");
    expect(next.nodes.find((node) => node.id === "sequence")!.children).toEqual(["wait"]);
    expect(next.editorPositions!.wait).toEqual({ x: 200, y: 404 });
  });

  // The graph a drag from `claimed`'s parent pin to empty canvas leaves: a new Selector wired above it at its place.
  it.each([
    ["first", "a", ["new", "b", "c"]],
    ["middle", "b", ["a", "new", "c"]],
    ["last", "c", ["a", "b", "new"]],
  ])("puts a composite added above the %s child at that child's place, whatever is selected", (_place, claimed, order) => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    doc.nodes = [...doc.nodes.filter((node) => node !== task), ...["a", "b", "c"].map((id) => ({ ...task, id }))];
    doc.nodes.find((node) => node.id === "sequence")!.children = ["a", "b", "c"];
    doc.editorPositions = {
      root: { x: 200, y: 0 }, sequence: { x: 200, y: 180 },
      a: { x: 0, y: 360 }, b: { x: 200, y: 360 }, c: { x: 400, y: 360 },
    };
    const graph = behaviourTreeToSerialized(doc);
    const below = graph.nodes.find((entry) => entry.id === claimed)!;
    graph.nodes = [
      ...graph.nodes.map((entry) => entry === below ? { ...entry, position: { ...entry.position, y: 540 } } : entry),
      { ...below, id: "new", data: { ...below.data, kind: "selector", classId: "bt.composite.selector" } },
    ];
    graph.edges = [
      ...graph.edges.filter((edge) => edge.target !== claimed),
      { ...graph.edges[0]!, id: "new-edge", source: "new", target: claimed },
    ];
    for (const selected of ["root", "sequence"]) {
      const { next } = commitBehaviourTreeGraphChange(doc, graph, undefined, selected);
      expect(Object.fromEntries(next.nodes.map((node) => [node.id, node.children]))).toEqual({
        root: ["sequence"], sequence: order, new: [claimed], a: [], b: [], c: [],
      });
    }
  });
});
