import { describe, expect, it } from "vitest";
import {
  createDefaultBehaviourTree,
  createDefaultBlackboard,
  parseBehaviourTreeDocument,
  parseBlackboardDocument,
} from "./index";

describe("behaviour tree documents", () => {
  it("creates a valid default selector with a sequence and succeed task", () => {
    const tree = createDefaultBehaviourTree("Patrol");
    expect(tree.name).toBe("Patrol");
    expect(tree.blackboardGuid).toBeNull();
    const root = tree.nodes.find((node) => node.id === tree.rootId);
    expect(root?.kind).toBe("selector");
    expect(root?.children).toHaveLength(1);
    const sequence = tree.nodes.find((node) => node.id === root?.children[0]);
    expect(sequence?.kind).toBe("sequence");
    const task = tree.nodes.find((node) => node.id === sequence?.children[0]);
    expect(task?.kind).toBe("task");
    expect(task?.classId).toBe("bt.task.succeed");
    expect(task?.children).toEqual([]);
  });

  it("round-trips a tree through JSON parse", () => {
    const tree = createDefaultBehaviourTree();
    const parsed = parseBehaviourTreeDocument(JSON.parse(JSON.stringify(tree)));
    expect(parsed).toEqual(tree);
  });

  it("rejects a payload that is not a tree", () => {
    expect(parseBehaviourTreeDocument(null)).toBeNull();
    expect(parseBehaviourTreeDocument({ nodes: "nope" })).toBeNull();
  });

  it("creates an empty blackboard", () => {
    expect(createDefaultBlackboard("AI")).toEqual({ name: "AI", keys: [] });
  });

  it("round-trips a blackboard with pin-typed keys", () => {
    const board = { name: "AI", keys: [{ name: "alert", type: { kind: "bool" as const } }] };
    const parsed = parseBlackboardDocument(JSON.parse(JSON.stringify(board)));
    expect(parsed).toEqual(board);
  });

  it("fills parser defaults and drops invalid attached rows", () => {
    const parsed = parseBehaviourTreeDocument({
      nodes: [
        {
          id: "root",
          kind: "selector",
          children: ["leaf"],
          decorators: [
            { classId: "bt.decorator.blackboardIsSet", abortMode: "nope", observedKeys: ["alert"] },
            { id: "drop-me" },
            null,
          ],
          services: [{ classId: "bt.service.tick" }, { id: "drop-me" }],
        },
        { id: "leaf", kind: "task" },
        { kind: "task" },
        { id: "bad-kind", kind: "mystery" },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rootId).toBe("root");
    expect(parsed?.nodes.map((node) => node.id)).toEqual(["root", "leaf"]);
    expect(parsed?.nodes[0]?.classId).toBe("bt.selector");
    expect(parsed?.nodes[0]?.decorators).toEqual([
      {
        id: "decorator-0",
        classId: "bt.decorator.blackboardIsSet",
        abortMode: "none",
        properties: {},
      },
    ]);
    expect(parsed?.nodes[0]?.services).toEqual([
      {
        id: "service-0",
        classId: "bt.service.tick",
        intervalMs: 250,
        randomDeviationMs: 0,
        properties: {},
      },
    ]);
  });

  it("round-trips a blackboard key defaultValue", () => {
    const parsed = parseBlackboardDocument({
      name: "",
      keys: [
        { name: "count", type: { kind: "int" }, defaultValue: 3, unit: "s" },
        { name: "speed", type: { kind: "float" }, unit: "miles" },
        { type: { kind: "bool" } },
      ],
    });
    expect(parsed).toEqual({
      name: "Blackboard",
      keys: [
        { name: "count", type: { kind: "int" }, defaultValue: 3, unit: "s" },
        { name: "speed", type: { kind: "float" } },
      ],
    });
    expect(parseBlackboardDocument(null)).toBeNull();
  });

  it("omits editor positions from a default tree", () => {
    const tree = createDefaultBehaviourTree();
    expect("editorPositions" in tree).toBe(false);
  });

  it("round-trips authored editor positions and drops invalid rows", () => {
    const parsed = parseBehaviourTreeDocument({
      name: "Placed",
      rootId: "root",
      nodes: [
        { id: "root", kind: "selector", children: ["leaf"] },
        { id: "leaf", kind: "task" },
      ],
      editorPositions: {
        root: { x: 40, y: 12 },
        leaf: { x: 40, y: 200 },
        ghost: { x: 1, y: 1 },
        bad: { x: "nope", y: 0 },
        inf: { x: Number.POSITIVE_INFINITY, y: 0 },
      },
    });
    expect(parsed?.editorPositions).toEqual({
      root: { x: 40, y: 12 },
      leaf: { x: 40, y: 200 },
    });
  });

  it("omits editorPositions when the payload has none", () => {
    const parsed = parseBehaviourTreeDocument({
      nodes: [{ id: "root", kind: "selector" }],
    });
    expect(parsed).not.toBeNull();
    expect("editorPositions" in (parsed ?? {})).toBe(false);
  });

  it("keeps attached decorator and service rows on parse", () => {
    const tree = createDefaultBehaviourTree();
    const sequence = tree.nodes.find((node) => node.kind === "sequence")!;
    sequence.decorators.push({
      id: "dec-1",
      classId: "bt.decorator.blackboardIsSet",
      abortMode: "lowerPriority",
      properties: { key: "alert" },
    });
    sequence.services.push({
      id: "svc-1",
      classId: "bt.service.tick",
      intervalMs: 250,
      randomDeviationMs: 0,
      properties: {},
    });
    const parsed = parseBehaviourTreeDocument(JSON.parse(JSON.stringify(tree)));
    expect(parsed?.nodes.find((node) => node.id === sequence.id)?.decorators).toEqual(
      sequence.decorators,
    );
    expect(parsed?.nodes.find((node) => node.id === sequence.id)?.services).toEqual(
      sequence.services,
    );
  });

  it("keeps no Abort Mode on a Loop or a Time Limit, whose condition never changes", () => {
    const decorators = ["BTDecorator_Loop", "bt.decorator.timeLimit", "bt.decorator.cooldown", "BTDecorator_IsNight"]
      .map((classId) => ({ classId, abortMode: "both" }));
    const parsed = parseBehaviourTreeDocument({ rootId: "a", nodes: [{ id: "a", kind: "task", classId: "bt.task.wait", decorators }] });
    expect(parsed?.nodes[0]?.decorators.map((row) => row.abortMode)).toEqual(["none", "none", "both", "both"]);
  });
});
