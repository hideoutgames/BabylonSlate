import { describe, expect, it } from "vitest";
import type { Breakpoint } from "@haptic/bridge";
import { meetsBreakpointCondition, ScriptBreakpoints } from "./script-breakpoints";

describe("the breakpoint of a node that waits for its value", () => {
  const spawn: Breakpoint = { assetGuid: "Hero.class", graphId: "event-graph", nodeId: "spawn", condition: { pinId: "actor", direction: "out", op: "isValid" } };
  /** The node starts, `change` comes while it waits, and then it has its actor. */
  const stops = (change: readonly Breakpoint[]) => {
    const hits: string[] = [], breakpoints = new ScriptBreakpoints(({ nodeId }) => hits.push(nodeId));
    breakpoints.set([spawn]);
    const graph = breakpoints.graph("Hero.class", "event-graph")!;
    graph.hit("spawn", "begin", null);
    breakpoints.set(change);
    if (graph.has("spawn")) graph.write("spawn", "actor", {});
    return hits;
  };

  it("does not stop once it is removed or never met its new condition, and still stops as another changes", () => {
    expect(stops([])).toEqual([]);
    expect(stops([{ ...spawn, condition: { pinId: "actor", direction: "out", op: "isNotValid" } }])).toEqual([]);
    expect(stops([spawn, { ...spawn, nodeId: "other" }])).toEqual(["spawn"]);
  });
});

describe("breakpoint conditions", () => {
  // Is Valid and Is Not Valid agree with the Is Valid node: a destroyed object is not valid.
  it.each([
    ["an object", { classId: "Door" }, true],
    ["an empty reference", null, false],
    ["a destroyed object", { classId: "Door", destroyed: true }, false],
  ])("Is Valid on %s", (_label, value, valid) => {
    expect(meetsBreakpointCondition({ pinId: "p", direction: "in", op: "isValid" }, value)).toBe(valid);
    expect(meetsBreakpointCondition({ pinId: "p", direction: "in", op: "isNotValid" }, value)).toBe(!valid);
  });
});
