import { describe, expect, it } from "vitest";
import { titleForBtClassId } from "./catalog";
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

  it("warns for a Play Animation with no clip and a Play Sound with no Audio, until each has one", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    const rows = (classId: string, properties: Record<string, unknown>) => {
      Object.assign(task, { classId, properties });
      return messages(doc);
    };
    expect(rows("bt.task.playAnimation", { clipKind: "sprite", clipAssetGuid: "" })).toEqual([
      ["warning", "bt.missing_asset", "task", "Play Animation has no Clip Asset chosen, so it fails. Choose one in the Inspector."],
    ]);
    expect(rows("bt.task.playSound", { volume: 1 })).toEqual([
      ["warning", "bt.missing_asset", "task", "Play Sound has no Audio chosen, so it fails. Choose one in the Inspector."],
    ]);
    expect(rows("bt.task.playAnimation", { clipKind: "animation", clipAssetGuid: "walk" })).toEqual([]);
    expect(rows("bt.task.playSound", { audioAssetGuid: "step" })).toEqual([]);
  });

  it("warns for keys named in a tree with no Blackboard, and not once it has one", () => {
    const doc = createDefaultBehaviourTree();
    doc.nodes.find((node) => node.id === "task")!.services.push(
      { id: "svc", classId: "bt.service.setBlackboard", intervalMs: 500, randomDeviationMs: 0, properties: { key: "Target", value: true } },
    );
    expect(messages(doc)).toEqual([
      ["warning", "bt.no_blackboard", "task", 'Succeed uses Blackboard key "Target", but the tree has no Blackboard. Choose one in the Blackboard window.'],
    ]);
    expect(messages({ ...doc, blackboardGuid: "keys" })).toEqual([]);
  });

  it("says a composite of a custom Class cannot be one, whether or not that Class exists", () => {
    const doc = createDefaultBehaviourTree();
    const root = doc.nodes.find((node) => node.id === doc.rootId)!;
    root.classId = "MyBrain";
    const row = ["error", "bt.missing_class", root.id, "My Brain is a custom composite, and composites cannot be custom. Choose Selector, Sequence or Parallel as its Class."];
    expect(messages(doc)).toEqual([row]);
    for (const has of [() => true, () => false]) {
      expect(validateBehaviourTree(doc, { assetGuid: "tree", classes: { has, title: titleForBtClassId, misplaced: () => null } }).filter((entry) => entry.nodeId === root.id)
        .map((entry) => [entry.severity, entry.code, entry.nodeId, entry.message])).toEqual([row]);
    }
  });

  it("reports a node, decorator and service whose custom Class is gone, never a built-in one", () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "BTTask_Dig";
    task.decorators.push(
      { id: "d1", classId: "BTDecorator_IsNight", abortMode: "none", properties: {} },
      { id: "d2", classId: "bt.decorator.loop", abortMode: "none", properties: { numLoops: 2 } },
    );
    task.services.push({ id: "s", classId: "BTService_Look", intervalMs: 500, randomDeviationMs: 0, properties: {} });
    const rows = (known: string[]) => validateBehaviourTree(doc, { assetGuid: "tree", classes: { has: (id) => known.includes(id), title: titleForBtClassId, misplaced: () => null } })
      .map((row) => [row.severity, row.code, row.nodeId, row.message.slice(0, row.message.indexOf(" is no longer"))]);
    expect(rows([])).toEqual([
      ["error", "bt.missing_class", "task", "The Class of Dig"],
      ["error", "bt.missing_class", "task", "The Class of Is Night (decorator)"],
      ["error", "bt.missing_class", "task", "The Class of Look (service)"],
    ]);
    expect(rows(["BTTask_Dig", "BTDecorator_IsNight", "BTService_Look"])).toEqual([]);
  });
});
