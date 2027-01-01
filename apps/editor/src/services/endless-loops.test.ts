/**
 * Loops without an end that wait only where a node is skipped: one that is Development Only runs in Play, and an export
 * without Bundle Debugger, which has no loop guard elsewhere, would stand still in it. It ends with the Infinite Loop error
 * there too, and Compiler Results warns before.
 */
import { describe, expect, it } from "vitest";
import { withNodeEnabledState } from "@haptic/scripting";
import { beginPlay, callFn, compileDocs, fnGraph, fnMember, node, validateDoc, type ClassDoc, type KitNode } from "../testing/class-model-kit";
import { flowGraph, ticks } from "../testing/flow-graph-kit";

const RELEASE = { stripDevelopmentOnly: true, instrumentInfiniteLoops: false }, WORK = fnMember("work", "Work");
const developmentOnly = (made: KitNode): KitNode => ({ ...made, data: withNodeEnabledState(made.type, made.data, "developmentOnly") as KitNode["data"] });
const main = (lines: readonly string[], nodes: readonly KitNode[] = [], body?: { lines: readonly string[]; nodes?: readonly KitNode[] }): ClassDoc => {
  const fn = fnGraph(WORK);
  return { name: "Main", parent: "Actor", graph: { ...flowGraph(lines, [beginPlay(), ...nodes]), members: body ? [WORK] : [],
    ...(body ? { functionGraphs: { [WORK.id]: flowGraph(body.lines, [{ ...fn.input, id: "in" }, { ...fn.output, id: "out" }, ...body.nodes ?? []]) } } : {}) } };
};
const wait = (type = "timers.delay") => developmentOnly(node("wait", type, { "default:duration": 0.05 })), forever = node("while", "flow.whileLoop", { "default:condition": true }), call = callFn("call", WORK, "Main");

describe("a loop that waits only at a Development Only node", () => {
  const LOOPS: ReadonlyArray<readonly [string, ClassDoc]> = [
    ["a wire back from Completed of a Tween", main(["begin wait:execOut A wait"], [wait("tween.actorPosition")])],
    ["a wire back behind a Delay", main(["begin A wait A"], [wait()])],
    ["a While Loop", main(["begin while", "while:loopBody A wait"], [forever, wait()])],
    ["a Call of a function that waits there", main(["begin A call A"], [call], { lines: ["in wait out"], nodes: [wait()] })],
  ];

  it.each(LOOPS)("runs in Play, and ends with the Infinite Loop error in an export without Bundle Debugger: %s", async (_what, doc) => {
    const played = await ticks([doc], 3);
    expect([played.lines.length > 2, played.problems]).toEqual([true, []]);
    // A player's own options, but for a count that needs no million passes.
    const run = await ticks([doc], 3, RELEASE, undefined, { options: { includeDebugCommands: false, loopCount: 40 } });
    expect(run.problems).toEqual([expect.stringContaining("nfinite loop")]);
    expect(run.lines.length).toBe(1);
  });

  it("counts nothing in a release where a loop keeps its wait, or never had one", () => {
    const source = (doc: ClassDoc) => compileDocs([doc], RELEASE).map((entry) => entry.source).join("\n");
    for (const doc of [main(["begin A d1 A"]), main(["begin loop3", "loop3:loopBody A wait"], [wait()]), main(["begin wait A"], [wait()]), main(["begin while", "while:loopBody A"], [forever])]) {
      expect(source(doc)).not.toContain("checkInfiniteLoop");
    }
  });
});

describe("the warning of an execution loop", () => {
  const warned = (doc: ClassDoc) => validateDoc(doc, [doc]).filter((entry) => entry.code === "exec.cycle").length;

  it("is not given where a Call in the loop waits, and is where it does not", () => {
    const move = node("move", "tween.actorPosition"), waits = { lines: ["in d1 out"] }, quick = { lines: ["in B out"] };
    expect([warned(main(["begin A call A"], [call], waits)), warned(main(["begin A call A"], [call], quick))]).toEqual([0, 1]);
    expect([warned(main(["begin move:started call move"], [move, call], waits)), warned(main(["begin move:started call move"], [move, call], quick))]).toEqual([0, 1]);
  });
});
