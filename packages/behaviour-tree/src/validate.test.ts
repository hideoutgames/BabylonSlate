import { describe, expect, it } from "vitest";
import {
  createDefaultBehaviourTree,
  validateBehaviourTree,
  type BehaviourTreeDocument,
} from "./index";

function codes(doc: BehaviourTreeDocument): string[] {
  return validateBehaviourTree(doc, { assetGuid: "tree-1" }).map((row) => row.code);
}

describe("validateBehaviourTree", () => {
  it("accepts the default tree", () => {
    expect(validateBehaviourTree(createDefaultBehaviourTree(), { assetGuid: "t" })).toEqual(
      [],
    );
  });

  it("flags a missing root", () => {
    const doc = createDefaultBehaviourTree();
    doc.rootId = "gone";
    expect(codes(doc)).toContain("bt.missing_root");
  });

  it("flags an unknown child id", () => {
    const doc = createDefaultBehaviourTree();
    doc.nodes[0]!.children.push("missing-child");
    expect(codes(doc)).toContain("bt.unknown_child");
  });

  it("flags a parent-child cycle", () => {
    const doc = createDefaultBehaviourTree();
    const root = doc.nodes.find((node) => node.id === doc.rootId)!;
    const sequence = doc.nodes.find((node) => node.id === root.children[0])!;
    sequence.children.push(root.id);
    expect(codes(doc)).toContain("bt.cycle");
    expect(validateBehaviourTree(doc, { assetGuid: "tree-1" }).find((row) => row.code === "bt.cycle")?.message)
      .toBe("The tree has a loop of parent and child connections. Remove a connection to break the loop.");
  });

  it("flags a node listed as a child more than once", () => {
    const doc = createDefaultBehaviourTree();
    const root = doc.nodes.find((node) => node.id === doc.rootId)!;
    root.children.push("task");
    expect(codes(doc)).toContain("bt.multiple_parents");
    expect(codes(createDefaultBehaviourTree())).not.toContain("bt.multiple_parents");
  });

  it("flags an empty composite", () => {
    const doc = createDefaultBehaviourTree();
    const root = doc.nodes.find((node) => node.id === doc.rootId)!;
    root.children = [];
    expect(codes(doc)).toContain("bt.composite_empty");
  });

  it("flags a task that owns children", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.kind === "task")!;
    const extra = doc.nodes.find((node) => node.kind === "sequence")!;
    task.children = [extra.id];
    expect(codes(doc)).toContain("bt.task_has_children");
  });

  it("flags a parallel with fewer than two children", () => {
    const doc = createDefaultBehaviourTree();
    const sequence = doc.nodes.find((node) => node.id === "sequence")!;
    sequence.kind = "parallel";
    sequence.classId = "bt.composite.parallel";
    expect(codes(doc)).toContain("bt.parallel_too_small");
    expect(validateBehaviourTree(doc, { assetGuid: "tree-1" }).find((row) => row.code === "bt.parallel_too_small")?.message)
      .toBe("Parallel needs at least two children. Add another child.");
  });

  it("flags a missing blackboard key when keys are provided", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.kind === "task")!;
    task.decorators.push({
      id: "need",
      classId: "bt.decorator.blackboardIsSet",
      abortMode: "none",
      properties: { key: "missing" },
    });
    const diags = validateBehaviourTree(doc, {
      assetGuid: "tree-1",
      blackboardKeys: ["alert"],
    });
    expect(diags.map((row) => row.code)).toContain("bt.missing_blackboard_key");
  });

  it("skips missing-key checks when no blackboard key list is provided", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.kind === "task")!;
    task.properties = { key: "anything" };
    expect(codes(doc)).not.toContain("bt.missing_blackboard_key");
  });

  it("flags a Move to Blackboard Key whose linked key was changed to a nonspatial type", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.kind === "task")!;
    task.classId = "BTTask_MoveToBlackboardKey";
    task.properties = { key: "target", acceptRadius: 0.5 };
    const diagnostics = validateBehaviourTree(doc, {
      assetGuid: "tree-1",
      blackboardKeyEntries: [{ name: "target", type: { kind: "bool" } }],
    });
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "bt.invalid_blackboard_key_type", nodeId: task.id }),
    ]);
  });
});

describe("validateBehaviourTree messages", () => {
  function messages(doc: BehaviourTreeDocument, keys?: readonly string[]) {
    return validateBehaviourTree(doc, { assetGuid: "tree-1", ...(keys ? { blackboardKeys: keys } : {}) })
      .map((row) => [row.severity, row.code, row.nodeId, row.message]);
  }

  it("names nodes by their titles", () => {
    const doc = createDefaultBehaviourTree();
    doc.nodes.find((node) => node.id === "sequence")!.children = [];
    doc.nodes.find((node) => node.id === "task")!.children = ["sequence"];
    doc.nodes.find((node) => node.id === "root")!.children = ["sequence", "task"];
    expect(messages(doc)).toEqual(expect.arrayContaining([
      ["error", "bt.composite_empty", "sequence", "Sequence has no children; add at least one."],
      ["error", "bt.task_has_children", "task", "Succeed is a task, so it cannot have children; move them under a Selector, Sequence or Parallel."],
    ]));
  });

  it("warns for a Set Blackboard task or service and a decorator with no Key chosen", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.setBlackboard";
    task.properties = { key: "", value: true };
    task.services.push({ id: "svc", classId: "bt.service.setBlackboard", intervalMs: 500, randomDeviationMs: 0, properties: { key: "" } });
    task.decorators.push({ id: "dec", classId: "bt.decorator.blackboardIsSet", abortMode: "none", properties: { key: "Target" } });
    task.decorators.push({ id: "cmp", classId: "bt.decorator.compareBlackboardValue", abortMode: "none", properties: { key: "", op: "eq", value: "" } });
    expect(messages(doc, ["Target"])).toEqual([
      ["warning", "bt.missing_key", "task", "Set Blackboard has no Key chosen, so it does nothing. Choose a Blackboard key."],
      ["warning", "bt.missing_key", "task", "Compare Blackboard Value (decorator) has no Key chosen, so it keeps its node from running. Choose a Blackboard key."],
      ["warning", "bt.missing_key", "task", "Set Blackboard (service) has no Key chosen, so it does nothing. Choose a Blackboard key."],
    ]);
    task.classId = "bt.task.moveToBlackboardKey";
    task.decorators = [];
    task.services = [];
    expect(messages(doc, ["Target"])).toEqual([
      ["warning", "bt.missing_key", "task", "Move to Blackboard Key has no Blackboard Key chosen, so it fails. Choose a Blackboard key."],
    ]);
  });
});
