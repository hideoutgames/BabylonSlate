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
