/**
 * A function with several execution outputs: what called it goes on from the one the run reached, at once or after the
 * waits on the way there, and from no other.
 */
import { describe, expect, it } from "vitest";
import { createActor, type GraphClassMember, type GraphClassMemberPin } from "@haptic/core";
import { beginPlay, callFn, customEvent, fnGraph, fnMember, link, node, wire, type ClassDoc, type KitNode } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";

/** Beside the `exec` and `then` every function has. */
const PINS: GraphClassMemberPin[] = [
  { name: "Other", typeId: "exec", direction: "out" },
  { id: "far", name: "Far", typeId: "bool", direction: "in" }, { id: "value", name: "Value", typeId: "int", direction: "out" },
];
const TRY = fnMember("try", "Try", PINS, { overridable: true } as never);
const told = (id: string) => node(id, "debug.log", { category: "Kit" });

/** A Class whose Try has the flow of `lines`, from `in` to `out` (Value 7), entered by its `then` or `Other`. */
function tries(name: string, lines: readonly string[], parent = "Actor", member: GraphClassMember = TRY, nodes: KitNode[] = []): ClassDoc {
  const fn = fnGraph(member), made = flowGraph(lines, [{ ...fn.input, id: "in" }, { ...fn.output, id: "out", data: { ...fn.output.data, "default:value": 7 } }, node("branch", "flow.branch"), ...nodes], [wire("in", "far", "branch", "condition")]);
  return { name, parent, graph: { members: [member], nodes: [], edges: [], functionGraphs: { [member.id]: made } } };
}
/** Main calls Try on the actor of `target` one tick in, and runs `lines` from `call:then` and `call:Other`. */
function main(target: string, far: boolean, lines: readonly string[] = ["call:then value THEN", "call:Other value2 OTHER"]): ClassDoc {
  const call = callFn("call", TRY, target, { implicitSelf: false, "default:far": far }), one = told("value"), two = told("value2");
  const made = flowGraph(["begin d1 call", ...lines], [beginPlay(), call, one, two, node("find", "actor.getOfClass", { "default:classId": target })],
    [wire("find", "out", "call", "target"), link(call, "Value", one, "message"), link(call, "Value", two, "message")]);
  return { name: "Main", parent: "Actor", graph: { ...made, members: [] } };
}
const placed = (...classes: string[]) => ({ actors: classes.map((classId) => createActor(classId, classId, { classId })) });

const PATHS: ReadonlyArray<readonly [title: string, lines: readonly string[], far: boolean, expected: readonly string[]]> = [
  ["goes on from the second output, reached at once", ["in A out@Other"], false, ["1 A 7 OTHER"]],
  ["goes on from the first output, reached at once", ["in A out@then"], false, ["1 A 7 THEN"]],
  ["waits for the second output's Delay", ["in A d2 B out@Other"], false, ["1 A", "3 B 7 OTHER"]],
  ["waits for the first output's Delay", ["in A d2 B out@then"], false, ["1 A", "3 B 7 THEN"]],
  ["waits only on the output with a Delay: the other one is reached at once", ["in branch", "branch:true d2 A out@Other", "branch:false B out@then"], false, ["1 B 7 THEN"]],
  ["waits only on the output with a Delay: that one is reached", ["in branch", "branch:true d2 A out@Other", "branch:false B out@then"], true, ["3 A 7 OTHER"]],
  ["goes on from the output reached first, and from that alone", ["in seq", "seq:0 d2 A out@then", "seq:1 d1 B out@Other"], false, ["2 B 7 OTHER", "3 A"]],
  ["goes on from the first output once a run is over that reached none", ["in d1 A"], false, ["2 A 0 THEN"]],
];

describe("a function with several execution outputs", () => {
  describe.each(COMPILE_MODES)("in %s", (_mode, compile) => {
    it.each(PATHS)("%s", async (_title, lines, far, expected) => {
      const run = await ticks([tries("Trier", lines), main("Trier", far)], 6, compile, undefined, placed("Main", "Trier"));
      expect([run.lines, run.problems, run.held]).toEqual([expected, [], 0]);
    });

    it.each([["then", ["call:Other OTHER"]], ["Other", ["call:then THEN"]]])("runs nothing after the call when it reaches %s and only the other output is wired", async (reached, wires) => {
      for (const lines of [[`in A out@${reached}`], [`in d1 A out@${reached}`]]) {
        const run = await ticks([tries("Trier", lines), main("Trier", false, wires)], 4, compile, undefined, placed("Main", "Trier"));
        expect([run.lines.map((line) => line.slice(2)), run.problems]).toEqual([["A"], []]);
      }
    });

    it("runs a node both outputs lead to once, and each call in a loop goes its own way", async () => {
      const call = callFn("call", TRY, "Trier", { implicitSelf: false }), first = node("first", "math.greater", { aType: "int", bType: "int", "default:a": 2 });
      const made = flowGraph(["begin loop3", "loop3:loopBody call", "loop3:completed DONE", "call:then T both", "call:Other O both"], [beginPlay(), call, told("both"), first, node("find", "actor.getOfClass", { "default:classId": "Trier" })],
        [wire("find", "out", "call", "target"), wire("loop3", "index", "first", "b"), wire("first", "out", "call", "far"), link(call, "Value", { ...told("both") }, "message")]);
      const run = await ticks([tries("Trier", ["in branch", "branch:true d1 out@Other", "branch:false out@then"]), { name: "Main", parent: "Actor", graph: { ...made, members: [] } }], 4, compile, undefined, placed("Main", "Trier"));
      expect([run.lines, run.problems]).toEqual([["1 O 7 T 7 T 7 DONE"], []]);
    });

    it("goes on from the output a child's version reaches, and that version from its parent's", async () => {
      const OVER: GraphClassMember = { id: "try-over", kind: "function", name: "Try", pins: TRY.pins, overrides: { classId: "Trier", memberId: "try" } };
      const up = node("up", "functions.callParent", { memberId: "try", functionName: "Try", pins: TRY.pins });
      for (const [parent, expected] of [[["in A out@then"], ["1 A P 7 OTHER"]], [["in d1 A out@Other"], ["2 A Q 7 THEN"]]] as const) {
        // The child swaps them.
        const docs = [tries("Trier", parent), tries("Swapper", ["in up", "up:then P out@Other", "up:Other Q out@then"], "Trier", OVER, [up]), main("Trier", false)];
        const run = await ticks(docs, 5, compile, undefined, placed("Main", "Swapper"));
        expect([run.lines, run.problems]).toEqual([expected, []]);
      }
    });

    it("goes on from the first output when the call runs nothing or fails", async () => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken");' });
      const failed = await ticks([tries("Trier", ["in A fail out@Other"], "Actor", TRY, [fail]), main("Trier", false)], 3, compile, undefined, placed("Main", "Trier"));
      expect([failed.lines, failed.problems]).toEqual([["1 A 0 THEN"], ["broken"]]);
      const missing = await ticks([tries("Trier", ["in A out@Other"]), main("Trier", false)], 3, compile, undefined, placed("Main"));
      expect(missing.lines).toEqual(["1 0 THEN"]);
    });

    it("calls on Self and lets an event start over from either output", async () => {
      const call = callFn("call", TRY, "Main", { "default:far": false }), body = tries("Main", ["in d1 out@Other"]);
      const made = flowGraph(["begin call", "call:then THEN", "call:Other O d1 call"], [beginPlay(), call, customEvent("unused", "Unused")]);
      const run = await ticks([{ ...body, graph: { ...body.graph, ...made } }], 6, compile, undefined, placed("Main"));
      expect([run.lines, run.problems]).toEqual([["1 O", "3 O", "5 O"], []]);
    });
  });
});
