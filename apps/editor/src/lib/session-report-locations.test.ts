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
