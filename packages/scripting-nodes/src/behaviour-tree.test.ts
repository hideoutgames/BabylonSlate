import { describe, expect, it } from "vitest";
import type { CodegenContext } from "@haptic/scripting";
import { behaviourTreeNodes } from "./behaviour-tree";

function mockCtx(overrides?: Partial<CodegenContext>): CodegenContext {
  const emits: string[] = [];
  return {
    graph: { id: "g", kind: "event", nodes: [], edges: [] },
    node: {
      id: "n1",
      typeId: "test",
      position: { x: 0, y: 0 },
      pins: [],
      properties: {},
    },
    indent: "  ",
    input: () => "0",
    isWired: () => false,
    output: (name) => `_out_${name}`,
    emit: (s) => {
      emits.push(s);
    },
    hoist: () => {},
    requestAsync: () => {},
    ...overrides,
  };
}

function nodeById(id: string) {
  const node = behaviourTreeNodes.find((entry) => entry.id === id);
  expect(node, `missing catalog node ${id}`).toBeDefined();
  return node!;
}

describe("behaviour-tree nodes", () => {
  it("keeps On Evaluate as exec-out only so the graph returns via Return Condition", () => {
    const pins = nodeById("bt.event.evaluate").pins({});
    expect(pins.map((pin) => pin.id)).toEqual(["execOut"]);
  });

  it("emits ctx.btEvaluate from Return Condition", () => {
    const emits: string[] = [];
    nodeById("bt.returnCondition").codegen(
      mockCtx({
        input: () => "false",
        emit: (s) => {
          emits.push(s);
        },
      }),
    );
    expect(emits.some((line) => line.includes("ctx.btEvaluate(false)"))).toBe(
      true,
    );
  });

  it("emits getBlackboard / setBlackboard from the blackboard nodes", () => {
    const get = nodeById("bt.blackboard.get").codegen(
      mockCtx({ input: () => '"alert"' }),
    );
    // A stored array or Map comes out shared, so a variable set from it never updates the Blackboard in place.
    expect(get).toEqual({ out: '__cowShare(ctx.getBlackboard("alert"))' });

    const emits: string[] = [];
    nodeById("bt.blackboard.set").codegen(
      mockCtx({
        input: (name) => (name === "key" ? '"alert"' : "true"),
        emit: (s) => {
          emits.push(s);
        },
      }),
    );
    expect(
      emits.some((line) => line.includes('ctx.setBlackboard("alert", true)')),
    ).toBe(true);
  });
});

describe("Get and Set Blackboard Value validation", () => {
  it("warns when Get or Set Blackboard Value has no Key typed or wired", async () => {
    const { createDefaultNodeRegistry } = await import("./index");
    const { validateGraphs } = await import("@haptic/scripting");
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}) =>
      ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties });
    const graph = {
      id: "event-graph",
      kind: "event" as const,
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("set", "bt.component.setBlackboardValue", { "default:key": " " }),
        node("named", "bt.component.setBlackboardValue", { "default:key": "alert" }),
        node("read", "bt.component.getBlackboardValue"),
        node("print", "debug.printString"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "set", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "set", sourcePinId: "execOut", targetNodeId: "named", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "named", sourcePinId: "execOut", targetNodeId: "print", targetPinId: "execIn" },
        { id: "e4", sourceNodeId: "read", sourcePinId: "value", targetNodeId: "print", targetPinId: "inString" },
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "bt.blackboard_value_key")
      .map((entry) => [entry.severity, entry.nodeId, entry.pinId, entry.message]))
      .toEqual([
        ["warning", "set", "key", "Set Blackboard Value has no Key, so it sets nothing. Type the name of a key of the tree's Blackboard."],
        ["warning", "read", "key", "Get Blackboard Value has no Key, so it reads nothing. Type the name of a key of the tree's Blackboard."],
      ]);
  });
});

describe("Get Blackboard Value typing", () => {
  it.each([
    ["only Found wired", [["read", "found", "branch", "condition"]]],
    ["Value wired into a Float input", [["read", "value", "add", "a"], ["add", "out", "set", "value"]]],
  ] as const)("validates without errors with %s", async (_case, wires) => {
    const { createDefaultNodeRegistry } = await import("./index");
    const { validateGraphs } = await import("@haptic/scripting");
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}) =>
      ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties });
    const graph = {
      id: "event-graph",
      kind: "event" as const,
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("brain", "component.getNamed", { componentClassId: "BehaviourTreeComponent", implicitSelf: true }),
        node("read", "bt.component.getBlackboardValue", { "default:key": "speed" }),
        node("add", "math.add", { aType: "float", bType: "float", "default:b": 1 }),
        node("branch", "flow.branch"),
        node("set", "bt.component.setBlackboardValue", { "default:key": "speed" }),
      ],
      edges: [
        { id: "x1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "branch", targetPinId: "execIn" },
        { id: "x2", sourceNodeId: "branch", sourcePinId: "true", targetNodeId: "set", targetPinId: "execIn" },
        { id: "x3", sourceNodeId: "brain", sourcePinId: "out", targetNodeId: "read", targetPinId: "target" },
        { id: "x4", sourceNodeId: "brain", sourcePinId: "out", targetNodeId: "set", targetPinId: "target" },
        ...wires.map(([source, sourcePin, target, targetPin], index) =>
          ({ id: `w${index}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin })),
      ],
    };
    const errors = validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((entry) => entry.severity === "error");
    expect(errors.map((entry) => entry.message)).toEqual([]);
  });
});
