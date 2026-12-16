import { describe, expect, it } from "vitest";
import { createDefaultBehaviourTree, type BehaviourTreeDocument, type BtNode } from "./index";
import {
  addDecorator,
  addService,
  canReparentNode,
  deleteSubtree,
  duplicateAttachment,
  duplicateSubtree,
  duplicateSubtrees,
  moveAttachment,
  removeAttachment,
  wrapInSequence,
} from "./edit";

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

function tree(nodes: BtNode[], rootId: string): BehaviourTreeDocument {
  return { name: "Test", rootId, nodes, blackboardGuid: null };
}

describe("wrapInSequence", () => {
  it("inserts a sequence between a child and its parent", () => {
    const next = wrapInSequence(createDefaultBehaviourTree(), "task");
    const sequence = next.nodes.find((entry) => entry.id === "sequence")!;
    const wrapper = next.nodes.find((entry) => entry.id === sequence.children[0])!;
    expect(wrapper.kind).toBe("sequence");
    expect(wrapper.children).toEqual(["task"]);
    expect(next.nodes.some((entry) => entry.id === "task")).toBe(true);
  });

  it("makes a new sequence the root when wrapping the root", () => {
    const next = wrapInSequence(createDefaultBehaviourTree(), "root");
    expect(next.rootId).not.toBe("root");
    const wrapper = next.nodes.find((entry) => entry.id === next.rootId)!;
    expect(wrapper.kind).toBe("sequence");
    expect(wrapper.children).toEqual(["root"]);
  });
});

describe("duplicateSubtree", () => {
  it("refuses to duplicate the root, whose copy would have no parent", () => {
    const doc = createDefaultBehaviourTree();
    expect(duplicateSubtree(doc, "root")).toBe(doc);
  });

  it("clones a node and its descendants as the next sibling", () => {
    const next = duplicateSubtree(createDefaultBehaviourTree(), "sequence");
    const root = next.nodes.find((entry) => entry.id === "root")!;
    expect(root.children).toHaveLength(2);
    expect(root.children[0]).toBe("sequence");
    const cloneId = root.children[1]!;
    const clone = next.nodes.find((entry) => entry.id === cloneId)!;
    expect(clone.kind).toBe("sequence");
    expect(clone.children).not.toEqual(["task"]);
    expect(clone.children.length).toBe(1);
    expect(next.nodes.some((entry) => entry.id === clone.children[0])).toBe(true);
  });
});

describe("duplicateSubtrees", () => {
  it("copies each selected subtree once, with a selected descendant going along with its ancestor", () => {
    const doc = tree(
      [
        node("root", "selector", "bt.selector", ["seq", "wait"]),
        node("seq", "sequence", "bt.sequence", ["task"]),
        node("task", "task", "bt.task.wait"),
        node("wait", "task", "bt.task.wait"),
      ],
      "root",
    );
    const next = duplicateSubtrees(doc, ["root", "task", "seq", "wait"]);
    expect(next.nodes).toHaveLength(7);
    const root = next.nodes.find((entry) => entry.id === "root")!;
    expect(root.children).toHaveLength(4);
    expect(root.children[0]).toBe("seq");
    expect(root.children[2]).toBe("wait");
    expect(next.nodes.find((entry) => entry.id === "seq")!.children).toEqual(["task"]);
  });
});

describe("deleteSubtree", () => {
  it("refuses to delete the root", () => {
    const doc = createDefaultBehaviourTree();
    expect(deleteSubtree(doc, "root")).toEqual(doc);
  });

  it("removes a node, its descendants, and the parent link", () => {
    const next = deleteSubtree(createDefaultBehaviourTree(), "sequence");
    expect(next.nodes.map((entry) => entry.id)).toEqual(["root"]);
    expect(next.nodes[0]!.children).toEqual([]);
  });
});

describe("attachments", () => {
  it("adds, reorders, and removes decorator rows", () => {
    let doc = addDecorator(createDefaultBehaviourTree(), "root", "bt.decorator.loop");
    doc = addDecorator(doc, "root", "bt.decorator.cooldown");
    const root = () => doc.nodes.find((entry) => entry.id === "root")!;
    expect(root().decorators.map((row) => row.classId)).toEqual([
      "bt.decorator.loop",
      "bt.decorator.cooldown",
    ]);
    expect(root().decorators[0]!.properties).toEqual({ numLoops: 0 });
    doc = moveAttachment(doc, "root", root().decorators[1]!.id, -1);
    expect(root().decorators.map((row) => row.classId)).toEqual([
      "bt.decorator.cooldown",
      "bt.decorator.loop",
    ]);
    doc = removeAttachment(doc, "root", root().decorators[0]!.id);
    expect(root().decorators.map((row) => row.classId)).toEqual(["bt.decorator.loop"]);
  });

  it("adds a service with interval defaults", () => {
    const doc = addService(createDefaultBehaviourTree(), "root", "bt.service.setBlackboard");
    const service = doc.nodes.find((entry) => entry.id === "root")!.services[0]!;
    expect(service.classId).toBe("bt.service.setBlackboard");
    expect(service.intervalMs).toBe(250);
    expect(service.properties).toEqual({ key: "", value: true });
  });

  it("duplicates a decorator or service right after it on the same node with a fresh id and copied settings", () => {
    let doc = addDecorator(createDefaultBehaviourTree(), "root", "bt.decorator.loop");
    doc = addDecorator(doc, "root", "bt.decorator.cooldown");
    doc = addService(doc, "root", "bt.service.setBlackboard");
    const root = (from: BehaviourTreeDocument) => from.nodes.find((entry) => entry.id === "root")!;
    const loop = root(doc).decorators[0]!;
    doc = {
      ...doc,
      nodes: doc.nodes.map((entry) => entry.id !== "root" ? entry : {
        ...entry,
        decorators: [{ ...loop, abortMode: "self", observedKeys: ["target"], properties: { numLoops: 3, nested: { list: [1] } } }, ...entry.decorators.slice(1)],
      }),
    };
    const decorator = duplicateAttachment(doc, "root", loop.id)!;
    const rows = root(decorator.doc).decorators;
    expect(rows.map((row) => row.classId)).toEqual(["bt.decorator.loop", "bt.decorator.loop", "bt.decorator.cooldown"]);
    expect(rows[1]).toEqual({ ...rows[0], id: decorator.id });
    expect([loop.id, rows[2]!.id, root(doc).services[0]!.id, "root", "sequence", "task"]).not.toContain(decorator.id);
    (rows[1]!.properties.nested as { list: number[] }).list.push(2);
    rows[1]!.observedKeys.push("other");
    expect(root(doc).decorators[0]!.properties).toEqual({ numLoops: 3, nested: { list: [1] } });
    expect(root(doc).decorators[0]!.observedKeys).toEqual(["target"]);

    const service = duplicateAttachment(doc, "root", root(doc).services[0]!.id)!;
    expect(root(service.doc).services.map((row) => row.id)).toEqual([root(doc).services[0]!.id, service.id]);
    expect(root(service.doc).services[1]).toEqual({ ...root(doc).services[0], id: service.id });
    expect(duplicateAttachment(doc, "root", "gone")).toBeNull();
    expect(duplicateAttachment(doc, "gone", loop.id)).toBeNull();
  });
});

describe("editor placement", () => {
  it("offsets duplicated subtree positions", () => {
    const doc = createDefaultBehaviourTree();
    doc.editorPositions = {
      root: { x: 40, y: 10 },
      sequence: { x: 40, y: 180 },
      task: { x: 40, y: 360 },
    };
    const next = duplicateSubtree(doc, "sequence");
    const cloneId = next.nodes.find((entry) => entry.id === "root")!.children[1]!;
    expect(next.editorPositions?.[cloneId]).toEqual({ x: 80, y: 220 });
    expect(next.editorPositions?.sequence).toEqual({ x: 40, y: 180 });
  });

  it("places a wrap sequence on the wrapped node without dropping its position", () => {
    const doc = createDefaultBehaviourTree();
    doc.editorPositions = {
      root: { x: 40, y: 10 },
      sequence: { x: 40, y: 180 },
      task: { x: 90, y: 360 },
    };
    const next = wrapInSequence(doc, "task");
    const wrapperId = next.nodes.find((entry) => entry.id === "sequence")!.children[0]!;
    expect(next.editorPositions?.[wrapperId]).toEqual({ x: 90, y: 360 });
    expect(next.editorPositions?.task?.y).toBeGreaterThan(360);
  });

  it("drops deleted subtree positions", () => {
    const doc = createDefaultBehaviourTree();
    doc.editorPositions = {
      root: { x: 40, y: 10 },
      sequence: { x: 40, y: 180 },
      task: { x: 40, y: 360 },
    };
    const next = deleteSubtree(doc, "sequence");
    expect(next.editorPositions).toEqual({ root: { x: 40, y: 10 } });
  });
});

describe("canReparentNode", () => {
  function branched(): BehaviourTreeDocument {
    return tree(
      [
        node("root", "selector", "bt.composite.selector", ["left", "right"]),
        node("left", "sequence", "bt.composite.sequence", ["leaf"]),
        node("right", "sequence", "bt.composite.sequence"),
        node("leaf", "task", "bt.task.succeed"),
      ],
      "root",
    );
  }

  it("allows a move under another composite and rejects cycles", () => {
    const doc = branched();
    expect(canReparentNode(doc, "leaf", "right")).toBe(true);
    expect(canReparentNode(doc, "left", "leaf")).toBe(false);
  });

  it("refuses the root, a task parent, and self-links", () => {
    const doc = branched();
    expect(canReparentNode(doc, "root", "right")).toBe(false);
    expect(canReparentNode(doc, "leaf", "leaf")).toBe(false);
    expect(canReparentNode(doc, "right", "leaf")).toBe(false);
  });
});

describe("edit helpers ignore unknown ids", () => {
  it("returns the same document when the node is missing", () => {
    const doc = tree([node("root", "selector", "bt.composite.selector")], "root");
    expect(wrapInSequence(doc, "gone")).toBe(doc);
    expect(duplicateSubtree(doc, "gone")).toBe(doc);
    expect(addDecorator(doc, "gone", "bt.decorator.loop")).toBe(doc);
  });
});
