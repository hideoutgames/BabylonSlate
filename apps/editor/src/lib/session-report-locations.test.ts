import { describe, expect, it } from "vitest";
import { diagnosticLocationLabel } from "./session-report-locations";

/** An Animation Graph as its document stores it: a state, a transition whose rule holds a node, and a variable. */
const ANIM_GRAPH = {
  name: "Locomotion",
  variables: [{ id: "var-speed", name: "Speed", typeId: "float" }],
  animationObject: { nodes: [], edges: [] },
  stateMachine: {
    entryStateId: "idle",
    states: [{ id: "idle", name: "Idle", position: { x: 0, y: 0 }, stateGraph: { nodes: [], edges: [] } }],
    transitions: [{
      id: "to-run", from: "idle", to: "idle",
      ruleGraph: { nodes: [{ id: "rule-branch", type: "flow.branch", position: { x: 0, y: 0 }, data: {} }], edges: [] },
    }],
  },
};

describe("diagnosticLocationLabel", () => {
  it.each([
    ["a state", { nodeId: "idle" }, "Locomotion › Idle"],
    ["a variable", { nodeId: "var-speed" }, "Locomotion › Speed"],
    ["a node of a transition's rule, and its pin", { nodeId: "rule-branch", pinId: "condition" }, "Locomotion › Branch › Condition"],
    ["a node the graph no longer has", { nodeId: "gone" }, "Locomotion"],
  ])("names %s of an Animation Graph by display names", (_case, d, expected) => {
    expect(diagnosticLocationLabel("Locomotion", ANIM_GRAPH, "AnimGraph", d)).toBe(expected);
  });
});

describe("diagnosticLocationLabel on a Class graph", () => {
  const graph = {
    nodes: [
      { id: "ghost", type: "flow.noSuchNode", position: { x: 0, y: 0 }, data: {} },
      { id: "print", type: "debug.printString", position: { x: 0, y: 0 }, data: {} },
    ],
    edges: [],
  };
  it.each([
    // node.unknown_type: a type the registry lacks reads as its spaced name, never its id.
    ["a node of an unknown type", { nodeId: "ghost" }],
    // ref.missing_pin with no pin it can name: the node alone.
    ["a pin the node does not have", { nodeId: "print", pinId: "noSuchPin" }],
  ])("names %s without internal ids", (_case, d) => {
    const label = diagnosticLocationLabel("Hero", graph, "Class", d)!;
    expect(label.startsWith("Hero › ")).toBe(true);
    expect(label).not.toMatch(/ghost|noSuchPin|flow\.|debug\./);
  });
});

it("names a Behaviour Tree's custom task and decorator by their Classes, where it is told how", () => {
  const tree = { rootId: "gate", nodes: [{ id: "gate", kind: "task", classId: "Gate_c477a4", children: [], decorators: [{ id: "night", classId: "Night_2", abortMode: "none", properties: {} }], services: [], properties: {} }] };
  const named: Record<string, string> = { Gate_c477a4: "日本 Gate", Night_2: "Night" };
  const at = (nodeId: string, title?: (classId: string) => string) => diagnosticLocationLabel("Patrol", tree, "BehaviourTree", { nodeId }, title);
  expect(["gate", "night"].map((id) => at(id, (classId) => named[classId]!))).toEqual(["Patrol › 日本 Gate", "Patrol › Night"]);
  expect(at("gate")).toBe("Patrol › Gate C477a4");
});
