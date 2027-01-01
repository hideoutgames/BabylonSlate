/**
 * A node that is disabled, or Development Only and left out of an export, is skipped: execution passes through it. One with
 * an output that runs at once and one that waits runs both, in that order, and nothing waits.
 */
import { describe, expect, it } from "vitest";
import { withNodeEnabledState } from "@haptic/scripting";
import { beginPlay, link, node, type ClassDoc, type KitEdge, type KitNode } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";

const skipped = (state: "disabled" | "developmentOnly", made: KitNode): KitNode => ({ ...made, data: withNodeEnabledState(made.type, made.data, state) as KitNode["data"] });
const main = (lines: readonly string[], nodes: readonly KitNode[], edges: readonly KitEdge[] = []): ClassDoc => ({ name: "Main", parent: "Actor", graph: { ...flowGraph(lines, [beginPlay(), ...nodes], edges), members: [] } });

describe("a skipped Move to", () => {
  const moving = (state: "disabled" | "developmentOnly", lines: readonly string[]) => {
    const move = skipped(state, node("move", "navigation.moveTo")), told = node("told", "debug.log", { category: "Kit" });
    return main(lines, [move, told], [link(move, "Result", told, "message")]);
  };
  const both = ["begin move:execOut A d2 C", "move:onFinished told B"], alone = ["begin N move:onFinished told B"];

  it.each(COMPILE_MODES)("runs Out and then On Finished with None when it is disabled, in %s", async (_mode, compile) => {
    const run = await ticks([moving("disabled", both)], 3, compile), one = await ticks([moving("disabled", alone)], 2, compile);
    expect([run.lines, run.problems, one.lines]).toEqual([["0 A None B", "2 C"], [], ["0 N None B"]]);
  });

  it("does so when it is Development Only in an export without Bundle Debugger, and moves in Play", async () => {
    expect((await ticks([moving("developmentOnly", both)], 3, { stripDevelopmentOnly: true })).lines).toEqual(["0 A None B", "2 C"]);
    // In Play it is a move that fails, as the Scene has no navigation mesh: On Finished comes later.
    expect((await ticks([moving("developmentOnly", both)], 3)).lines).toEqual(["0 A", "1 Failed B", "2 C"]);
  });
});
