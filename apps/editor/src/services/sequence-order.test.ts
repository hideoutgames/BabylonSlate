/**
 * The order Sequence runs its outputs in: each starts as soon as the one before it ends or waits, so a Delay under one
 * output holds back nothing but the nodes after it. What comes after the whole Sequence (a loop's next pass, a
 * function's caller) waits for all of them.
 */
import { describe, expect, it } from "vitest";
import { createActor, type GraphClassMember } from "@haptic/core";
import { encodeInputEvents } from "@haptic/input";
import { beginPlay, callEvent, callFn, compileDocs, customEvent, fnGraph, fnMember, getVar, link, node, setVar, wire, type ClassDoc, type KitEdge, type KitNode } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";

const main = (made: { nodes: KitNode[]; edges: KitEdge[] }, members: GraphClassMember[] = [], functionGraphs?: ClassDoc["graph"]["functionGraphs"]): ClassDoc =>
  ({ name: "Main", parent: "Actor", graph: { ...made, members, ...(functionGraphs ? { functionGraphs } : {}) } });

const LIST = { id: "list", kind: "variable", name: "List", typeId: "int", container: "array", defaultValue: [1, 2, 3] } as GraphClassMember, LIST_GET = getVar("list-get", LIST, "Main"), EACH = node("each", "flow.forEach");
/** `branch` tells whether `set` has run. */
const FLAG = { id: "flag", kind: "variable", name: "Flag", typeId: "bool", defaultValue: false } as GraphClassMember, FLAG_GET = getVar("flag-get", FLAG, "Main"), FLAG_SET = setVar("set", FLAG, "Main", { "default:value": true }), BRANCH = node("branch", "flow.branch");
const CASES: ReadonlyArray<readonly [title: string, lines: readonly string[], expected: readonly string[]]> = [
  ["runs outputs without a wait one after another", ["begin seq", "seq:0 A B", "seq:1 C", "seq:2 D"], ["0 A B C D"]],
  ["starts the next output while the one before it waits", ["begin seq", "seq:0 A d2 B", "seq:1 C"], ["0 A C", "2 B"]],
  ["lets every output wait on its own", ["begin seq", "seq:0 A d3 B", "seq:1 C d1 D", "seq:2 E d2 F", "seq:3 G"], ["0 A C E G", "1 D", "2 F", "3 B"]],
  ["holds an output back for none of its own waits", ["begin seq", "seq:0 d1a A d1b B", "seq:1 d3 C"], ["1 A", "2 B", "3 C"]],
  ["orders a Sequence under an output as part of that output", ["begin seq", "seq:0 A seqi", "seqi:0 d2 B", "seqi:1 C d1 D", "seq:1 E"], ["0 A C E", "1 D", "2 B"]],
  ["ends with an output that waits as before", ["begin seq", "seq:0 A", "seq:1 B d1 C"], ["0 A B", "1 C"]],
  ["runs a loop's next pass once every output of this one is over", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A d2 B", "seq:1 C d1 D"],
    ["0 A C", "1 D", "2 B A C", "3 D", "4 B DONE"]],
  // As in Unreal: a Break ends its loop after the pass, whose other outputs still run to their end.
  ["starts the outputs after a Break, and leaves the loop after the pass", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A break", "seq:1 B", "seq:2 C"], ["0 A B C DONE"]],
  ["leaves a loop after the pass for a Break on the last output", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A", "seq:1 B break"], ["0 A B DONE"]],
  ["leaves a loop once an output after the Break is over that waits", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A break", "seq:1 B d2 C"], ["0 A B", "2 C DONE"]],
  ["leaves a loop once an output before the Break is over that waits", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A d2 B", "seq:1 C break", "seq:2 D"], ["0 A C D", "2 B DONE"]],
  ["leaves a loop once the others are over when an output reaches Break after its wait", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A d1 break", "seq:1 C d3 D"], ["0 A C", "3 D DONE"]],
  ["leaves a While Loop after the pass", ["begin while", "while:loopBody seq", "while:completed DONE", "seq:0 A break", "seq:1 B"], ["0 A B DONE"]],
  ["leaves a For Each after the pass", ["begin each", "each:loopBody seq", "each:completed DONE", "seq:0 A break", "seq:1 B d1 C"], ["0 A B", "1 C DONE"]],
  ["ends only the loop a Break is in", ["begin loop2", "loop2:loopBody loop3", "loop2:completed DONE", "loop3:loopBody seq", "loop3:completed IN", "seq:0 A break", "seq:1 B"], ["0 A B IN A B IN DONE"]],
  ["ends only the loop a Break is in, also after a wait", ["begin loop2", "loop2:loopBody loop3", "loop2:completed DONE", "loop3:loopBody seq", "loop3:completed IN", "seq:0 A d1 break", "seq:1 B d2 C"], ["0 A B", "2 C IN A B", "4 C IN DONE"]],
  ["runs the outputs of a loop in an output that is left, and the outputs after that loop", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 loop3", "loop3:loopBody A break", "loop3:completed X", "seq:1 B"], ["0 A X B A X B DONE"]],
  ["runs what is left of every Sequence around a Break", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 seqi", "seqi:0 A break", "seqi:1 B d1 C", "seq:1 D"], ["0 A B D", "1 C DONE"]],
  // Unreal runs the later outputs too, but only after it has followed the wire.
  ["runs the outputs after a wire back to the loop, and starts the loop again after the pass", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A once loop2", "seq:1 B"], ["0 A B A B A B DONE"]],
  ["starts a loop again once the others are over when an output leads back to it", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A once loop2", "seq:1 B d1 C"], ["0 A B", "1 C A B", "2 C A B", "3 C DONE"]],
  ["leaves a loop by the first output that leaves it", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A break", "seq:1 B once loop2"], ["0 A B DONE"]],
  ["runs the outputs after a wire back to a node before the Sequence first", ["begin N seq", "seq:0 A once N", "seq:1 B"], ["0 N A B N A B"]],
  ["follows a wire back while the last output waits on its own", ["begin A seq", "seq:0 C once A", "seq:1 d2 D"], ["0 A C A C", "2 D D"]],
  ["ends a loop after the pass for a Break that the pass reaches once an output waits", ["begin loop3", "loop3:loopBody branch", "loop3:completed DONE", "branch:true X break", "branch:false set seq", "seq:0 A d2 B", "seq:1 C branch"], ["0 A C X", "2 B DONE"]],
  ["starts a loop again after the pass for a wire back that the pass reaches once an output waits", ["begin loop2", "loop2:loopBody branch", "loop2:completed DONE", "branch:true X once loop2", "branch:false set seq", "seq:0 A d2 B", "seq:1 C branch"], ["0 A C X", "2 B X X DONE"]],
  ["starts a loop again after the pass from a loop in it", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A d2 B", "seq:1 loop1", "loop1:loopBody C once loop2"], ["0 A C", "2 B A C", "4 B A C", "6 B DONE"]],
  ["starts a loop again after the pass from a loop in it that waits too", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A d3 B", "seq:1 loop1", "loop1:loopBody seqi", "seqi:0 d1 C", "seqi:1 D once loop2"], ["0 A D", "1 C", "3 B A D", "4 C", "6 B A D", "7 C"]],
  ["leaves a loop by a wire back to a node before it", ["begin set branch", "branch:true once loop3", "branch:false E", "loop3:loopBody C once", "loop3:completed DONE"], ["0 C"]],
  // The limit (sequence.md): what follows a place where two ways meet does not know which way led there. By the rule the
  // first would give "0 N A B N" and the second "0 C", as the row above.
  ["limit: follows a wire back into one of two ways that met before the Sequence at once", ["begin set branch", "branch:true N once A seq", "branch:false A", "seq:0 N", "seq:1 B"], ["0 N A N B"]],
  ["limit: does not leave a loop by a wire back into one of two ways that met before it", ["begin set branch", "branch:true once loop3", "branch:false loop3", "loop3:loopBody C once", "loop3:completed DONE"], ["0 C C C DONE"]],
  ["starts over from a node before it, each output that leads there on its own", ["begin A seq", "seq:0 d2 B", "seq:1 d5 C A"], ["0 A", "2 B", "5 C A", "7 B"]],
  ["runs a wire back inside one output there alone", ["begin seq", "seq:0 X d2 X", "seq:1 C d3 D"], ["0 X C", "2 X", "3 D", "4 X", "6 X"]],
  ["keeps both chains that lead back to the same node", ["begin N seq", "seq:0 d2 A N", "seq:1 d3 B N"], ["0 N", "2 A N", "3 B N", "4 A N", "5 B A N N", "6 B A N N", "7 B A A N N N"]],
  ["shares a node that two outputs lead to, each in its own time", ["begin seq", "seq:0 d2 A", "seq:1 d1 B A"], ["1 B A", "2 A"]],
];

describe("Sequence", () => {
  describe.each(COMPILE_MODES)("in %s", (_mode, compile) => {
    it.each(CASES)("%s", async (_title, lines, expected) => {
      const each = lines.some((line) => line.includes("each")) ? [EACH, LIST_GET] : [];
      const made = flowGraph(lines, [beginPlay(), node("once", "flow.doOnce"), node("while", "flow.whileLoop", { "default:condition": true }), BRANCH, FLAG_GET, FLAG_SET, ...each],
        [link(FLAG_GET, "Flag", BRANCH, "condition"), ...(each.length ? [link(LIST_GET, "List", EACH, "array")] : [])]);
      const result = await ticks([main(made, [LIST, FLAG])], 7, compile);
      expect(result.problems).toEqual([]);
      if (_title.startsWith("keeps both")) {
        // Chains that end in one tick run in the order they began; what matters is how many there are.
        const counted = (entries: readonly string[]) => entries.map((entry) => entry.split(" ").sort().join(" "));
        expect(counted(result.lines)).toEqual(counted(expected));
      } else expect(result.lines).toEqual(expected);
    });

    it("leaves a function at a Return that one output reaches, and its caller waits for that one alone", async () => {
      const result = (id: string, value: number): KitNode => node(id, "flow.function.output", { pins: ANSWER.pins, "default:pin-value": value });
      const ANSWER = fnMember("fn", "Answer", [{ id: "pin-value", name: "Value", typeId: "int", direction: "out" }]);
      const fn = fnGraph(ANSWER), first = result("first", 7), second = result("second", 8);
      const body = flowGraph(["fn-in seq", "seq:0 d2 A first", "seq:1 d4 B second", "seq:2 C"], [fn.input, first, second]);
      const call = callFn("call", ANSWER, "Main"), told = node("told", "debug.log", { category: "Kit" });
      const made = flowGraph(["begin call told"], [beginPlay(), call, told]);
      made.edges.push(link(call, "Value", told, "message"));
      const run = await ticks([main(made, [ANSWER], { [ANSWER.id]: body })], 6, compile);
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["0 C", "2 A 7", "4 B"]);
      expect(run.held).toBe(0);
    });

    it.each([
      ["in the same step, by another output", ["fn-in seq", "seq:0 call first", "seq:1 gone d3 B"], ["0 7", "3 B"]],
      ["before a later output returns too", ["fn-in seq", "seq:0 call first", "seq:1 gone d3 B", "seq:2 second"], ["0 7", "3 B"]],
      ["in the same step in a loop, whose later passes then do not run", ["fn-in loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 call first", "seq:1 P gone d3 B"], ["0 P 7", "3 B"]],
      ["in the same step in a loop inside a loop", ["fn-in loop2", "loop2:loopBody O loop3", "loop2:completed DONE", "loop3:loopBody seq", "seq:0 call first", "seq:1 P gone d3 B"], ["0 O P 7", "3 B"]],
    ])("answers a function's caller when the wait before its Output node is ended %s", async (_when, lines, expected) => {
      const ANSWER = fnMember("fn", "Answer", [{ id: "pin-value", name: "Value", typeId: "int", direction: "out" }]), MOVE = fnMember("move", "Move");
      // A wait in a component's function ends at once, in the same call, when that component is removed.
      const find = (id: string) => node(id, "component.getNamed", { componentClassId: "Mover", implicitSelf: true }), at = (from: string, to: string) => wire(from, "out", to, "target");
      const moveGraph = fnGraph(MOVE), move = flowGraph(["move-in tween:Completed move-out"], [moveGraph.input, moveGraph.output, node("tween", "tween.componentPosition", { "default:duration": 9 }), node("self", "actor.getSelf")], [wire("self", "out", "tween", "target")]);
      const fn = fnGraph(ANSWER), result = (id: string, value: number): KitNode => ({ ...fn.output, id, data: { ...fn.output.data, "default:pin-value": value } });
      const body = flowGraph(lines, [fn.input, result("first", 7), result("second", 8), callFn("call", MOVE, "Mover", { implicitSelf: false }), node("gone", "component.remove"), find("called"), find("found")], [at("called", "call"), at("found", "gone")]);
      const call = callFn("ask", ANSWER, "Main"), told = node("told", "debug.log", { category: "Kit" });
      const made = flowGraph(["begin ask told"], [beginPlay(), call, told], [link(call, "Value", told, "message")]);
      const mover: ClassDoc = { name: "Mover", parent: "ActorComponent", graph: { nodes: [], edges: [], members: [MOVE], functionGraphs: { [MOVE.id]: move } } };
      const run = await ticks([main(made, [ANSWER], { [ANSWER.id]: body }), mover], 6, compile, undefined, { actors: [createActor("main", "Main", { classId: "Main", components: [{ id: "mover", classId: "Mover", properties: {} }] })] });
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(expected);
      expect(run.held).toBe(0);
    });

    it("returns to a function's caller once every output is over when none returns", async () => {
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK);
      const body = flowGraph(["fn-in seq", "seq:0 d3 A", "seq:1 d1 B"], [fn.input]);
      const made = flowGraph(["begin call DONE"], [beginPlay(), callFn("call", WORK, "Main")]);
      expect((await ticks([main(made, [WORK], { [WORK.id]: body })], 5, compile)).lines).toEqual(["1 B", "3 A DONE"]);
    });

    it("reports an output that fails after its wait, and the others go on", async () => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken");' });
      const run = await ticks([main(flowGraph(["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 d1 fail", "seq:1 d2 B"], [beginPlay(), fail]))], 6, compile);
      expect(run.lines).toEqual(["2 B"]);
      expect(run.problems).toEqual(["broken"]);
      expect(run.held).toBe(0);
    });

    it("ends a function at once at an Output node, though later outputs have not started, and the loop that calls it goes on", async () => {
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK), call = callFn("call", WORK, "Main");
      const run = async (lines: readonly string[]) => ticks([main(flowGraph(["begin loop2", "loop2:loopBody call X", "loop2:completed DONE"], [beginPlay(), call]), [WORK], { [WORK.id]: flowGraph(lines, [fn.input, fn.output]) })], 5, compile);
      const shown = ({ lines, problems }: Awaited<ReturnType<typeof run>>) => [lines, problems];
      expect(shown(await run(["fn-in seq", "seq:0 A fn-out", "seq:1 B"]))).toEqual([["0 A X A X DONE"], []]);
      // A Break in the function's own loop: the outputs after it run, and one that reaches the Output node ends the function there.
      expect(shown(await run(["fn-in loop3", "loop3:loopBody seq", "loop3:completed C fn-out", "seq:0 A break", "seq:1 B"]))).toEqual([["0 A B C X A B C X DONE"], []]);
      expect(shown(await run(["fn-in loop3", "loop3:loopBody seq", "loop3:completed C", "seq:0 A break", "seq:1 B fn-out"]))).toEqual([["0 A B X A B X DONE"], []]);
      expect(shown(await run(["fn-in loop3", "loop3:loopBody seq", "loop3:completed C fn-out", "seq:0 A break", "seq:1 B d1 D"]))).toEqual([["0 A B", "1 D C X A B", "2 D C X DONE"], []]);
      expect(shown(await run(["fn-in loop3", "loop3:loopBody seq", "loop3:completed C", "seq:0 A break", "seq:1 d1 B fn-out", "seq:2 d2 D"]))).toEqual([["0 A", "1 B X A", "2 D B X DONE", "3 D"], []]);
    });

    it("reports an error that comes after a function has answered its caller, which goes on all the same", async () => {
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK), fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken late");' });
      const body = flowGraph(["fn-in seq", "seq:0 d2 fn-out", "seq:1 loop1", "loop1:loopBody d1", "loop1:completed d3 A fail"], [fn.input, fn.output, fail]);
      const run = await ticks([main(flowGraph(["begin call AFTER d3b LAST"], [beginPlay(), callFn("call", WORK, "Main")]), [WORK], { [WORK.id]: body })], 7, compile);
      expect([run.lines, run.problems, run.held]).toEqual([["2 AFTER", "4 A", "5 LAST"], ["broken late"], 0]);
    });

    it("ends only the output whose wait another output replaced, and a loop around them runs on", async () => {
      // Both outputs lead to one Retriggerable Delay: its second call in a pass ends the first one's wait.
      const delay = node("again", "timers.retriggerableDelay", { "default:duration": 0.15 });
      const run = await ticks([main(flowGraph(["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A again", "seq:1 B again C"], [beginPlay(), delay]))], 6, compile);
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["0 A B", "2 C A B", "4 C DONE"]);
      expect(run.held).toBe(0);
    });

    describe("with one Retriggerable Delay (three ticks) that", () => {
      const again = () => node("again", "timers.retriggerableDelay", { "default:duration": 0.25 });
      /** Another actor, whose own Delay started last of all: no Retriggerable Delay may touch it. */
      const other: ClassDoc = { name: "Other", parent: "Actor", graph: { ...flowGraph(["begin d5 OTHER"], [beginPlay()]), members: [] } };
      const both = { actors: ["Main", "Other"].map((id) => createActor(id, id, { classId: id })) };
      const pulse = () => customEvent("pulse", "Pulse");
      const calls = (...ids: string[]) => ids.map((id) => callEvent(id, "pulse", "Pulse", "Main"));

      it.each([
        ["in a loop", ["pulse loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A again X", "seq:1 B"], ["0 A B", "1 A B", "4 X A B", "5 OTHER", "7 X DONE"]],
        ["in a loop that starts over by a wire", ["pulse P seq", "seq:0 A again X P", "seq:1 B"], ["0 P A B", "1 P A B", "4 X P A B", "5 OTHER", "7 X P A B"]],
        ["in a Sequence in an output", ["pulse seqo", "seqo:0 loop2", "seqo:1 O", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A again X", "seq:1 B"], ["0 A B O", "1 A B O", "4 X A B", "5 OTHER", "7 X DONE"]],
      ] as const)("a second call of the event replaces, %s: the first run ends, and nobody else's Delay does", async (_where, lines, expected) => {
        const made = flowGraph(["begin call1 d1 call2", ...lines], [beginPlay(), pulse(), again(), ...calls("call1", "call2")]);
        const run = await ticks([main(made), other], 9, compile, undefined, both);
        expect(run.problems).toEqual([]);
        expect(run.lines).toEqual(expected);
      });

      it("a second call of the function replaces: the first call's graph ends, as without a Sequence", async () => {
        const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK);
        for (const body of [["fn-in seq", "seq:0 A again X", "seq:1 B"], ["fn-in A B again X"]]) {
          const made = flowGraph(["begin one d1 call", "first work1 ONE", "pulse work2 TWO"], [beginPlay(), customEvent("first", "First"), callEvent("one", "first", "First", "Main"), pulse(), ...calls("call"), callFn("work1", WORK, "Main"), callFn("work2", WORK, "Main")]);
          const run = await ticks([main(made, [WORK], { [WORK.id]: flowGraph(body, [fn.input, again()]) }), other], 7, compile, undefined, both);
          expect(run.problems).toEqual([]);
          expect(run.lines).toEqual(["0 A B", "1 A B", "4 X TWO", "5 OTHER"]);
        }
      });

      it("an endless loop started twice waits for in a function: the first loop ends", async () => {
        const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK), made = flowGraph(["begin call1 d1 call2", "pulse while", "while:loopBody A work1"], [beginPlay(), pulse(), ...calls("call1", "call2"), node("while", "flow.whileLoop", { "default:condition": true }), callFn("work1", WORK, "Main")]);
        const run = await ticks([main(made, [WORK], { [WORK.id]: flowGraph(["fn-in again"], [fn.input, again()]) }), other], 8, compile, undefined, both);
        expect([run.lines, run.problems]).toEqual([["0 A", "1 A", "4 A", "5 OTHER", "7 A"], []]);
      });

      it("a loop beside it replaces: the loop that waited ends, and the two do not replace each other in turn", async () => {
        const lines = ["begin seqo", "seqo:0 loop2a", "seqo:1 loop2b", "loop2a:loopBody seqa", "seqa:0 A again X", "seqa:1 B", "loop2b:loopBody seqb", "loop2b:completed DONE", "seqb:0 C again", "seqb:1 D"];
        const run = await ticks([main(flowGraph(lines, [beginPlay(), again()])), other], 9, compile, undefined, both);
        expect([run.lines, run.problems]).toEqual([["0 A B C D", "3 X C D", "5 OTHER", "6 X DONE"], []]);
      });

      it("a later output that does not wait replaces, through an event it calls: only the output that waited ends", async () => {
        const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK), work = (id: string) => callFn(id, WORK, "Main");
        for (const body of [["fn-in again"], ["fn-in seq", "seq:0 again", "seq:1 C"]]) {
          const said = body.length > 1 ? " C" : "";
          const made = flowGraph(["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A work1 X", "seq:1 B call1", "pulse work2 Y"], [beginPlay(), pulse(), ...calls("call1"), work("work1"), work("work2")]);
          const run = await ticks([main(made, [WORK], { [WORK.id]: flowGraph(body, [fn.input, again()]) }), other], 7, compile, undefined, both);
          expect([run.lines, run.problems, run.held]).toEqual([[`0 A${said} B${said} A${said} B${said} DONE`, "3 Y", "5 OTHER"], [], 0]);
        }
      });

      it("the same run replaces through a function: only the output that waited ends; and a loop that is left waits for it first", async () => {
        const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK), work = (id: string) => callFn(id, WORK, "Main");
        const twice = flowGraph(["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A work1 X", "seq:1 B d1 work2 Y"], [beginPlay(), work("work1"), work("work2")]);
        const run = await ticks([main(twice, [WORK], { [WORK.id]: flowGraph(["fn-in again"], [fn.input, again()]) }), other], 9, compile, undefined, both);
        expect([run.lines, run.problems]).toEqual([["0 A B", "4 Y A B", "5 OTHER", "8 Y DONE"], []]);
        const left = flowGraph(["begin seqo", "seqo:0 loop2", "seqo:1 d6 E", "loop2:loopBody seq", "loop2:completed d1 again", "seq:0 A again X", "seq:1 B break"], [beginPlay(), again()]);
        const after = await ticks([main(left), other], 7, compile, undefined, both);
        expect([after.lines, after.problems]).toEqual([["0 A B", "3 X", "5 OTHER", "6 E", "7 X"], []]);
      });
    });

    it.each([
      ["runs both outputs that set the material of one mesh on, where the later one wins", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A first RED", "seq:1 B second BLUE"], "A B BLUE RED A B BLUE RED DONE", null],
      ["runs a loop on when another event sets the material its output waits for", ["begin callOne callTwo", "one loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A first RED", "seq:1 B", "two second BLUE"], "A B BLUE RED A B RED DONE", null],
      ["runs what called a function on when another event sets the material the function waits for", ["begin callOne callTwo", "one loop2", "loop2:loopBody work CALLED", "loop2:completed DONE", "two second BLUE"], "A BLUE RED CALLED A RED CALLED DONE", ["fn-in A first RED fn-out"]],
    ] as ReadonlyArray<readonly [string, readonly string[], string, readonly string[] | null]>)("%s", async (_title, lines, expected, inFunction) => {
      const set = (id: string, guid: string): [KitNode, KitNode] => [node(id, "material.setMaterialInstance", { "default:instance": guid }), node(`${id}-mesh`, "component.getNamed", { componentClassId: "MeshComponent", implicitSelf: true })];
      const [first, firstMesh] = set("first", "red"), [second, secondMesh] = set("second", "blue");
      const events = [customEvent("one", "One"), customEvent("two", "Two")], calls = [callEvent("callOne", "one", "One", "Main"), callEvent("callTwo", "two", "Two", "Main")];
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK), waits = [wire(firstMesh.id, "out", first.id, "target")];
      const made = flowGraph(lines, [beginPlay(), ...(inFunction ? [callFn("work", WORK, "Main")] : [first, firstMesh]), second, secondMesh, ...(lines[0]!.startsWith("begin call") ? [...events, ...calls] : [])],
        [...(inFunction ? [] : waits), wire(secondMesh.id, "out", second.id, "target")]);
      const doc = inFunction ? main(made, [WORK], { [WORK.id]: flowGraph(inFunction, [fn.input, fn.output, first, firstMesh], waits) }) : main(made);
      const actors = [createActor("main", "Main", { classId: "Main", components: [{ id: "mesh", classId: "MeshComponent", properties: {} }] })];
      // Materials load between ticks, as they do from a project.
      const asked: Array<{ preloadId: string; assetGuids: readonly string[] }> = [];
      const run = await ticks([doc], 8, compile, async (_tick, runtime) => {
        for (const { preloadId, assetGuids } of asked.splice(0)) {
          runtime.setAssetLoadStates(assetGuids.map((guid) => ({ guid, state: "ready" })));
          runtime.notifyAssetPreloadResult({ preloadId, success: true });
        }
        // A Material that is held already is answered in a task of its own.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }, { actors, options: { classAssetGuids: {}, onCommand: (command) => { if (command.type === "assetPreload") asked.push(command); } } });
      expect(run.problems).toEqual([]);
      expect(run.lines.join(" ").replace(/\d /g, "")).toBe(expected);
    });

    it.each([
      ["a Delay", ["poll held d1 callPoll"]],
      ["an output of a Sequence, while another one waits longer", ["poll seq", "seq:0 held d1 callPoll", "seq:1 d4 X"]],
      ["a function that waits", ["poll held work callPoll"]],
      ["a loop that is left while an output waits", ["poll loop2", "loop2:loopBody seq", "loop2:completed held d1 callPoll", "seq:0 d1b X", "seq:1 break"]],
      ["an output of a Sequence in a loop that is left", ["poll loop2", "loop2:loopBody seq", "seq:0 d3 X", "seq:1 held d1 callPoll break"]],
      ["an output of a Sequence in a loop that is left, with nothing after the loop", ["poll held loop2", "loop2:loopBody seq", "seq:0 d1 callPoll", "seq:1 break"]],
      ["the same inside another loop", ["poll held loop1o", "loop1o:loopBody loop2", "loop2:loopBody seq", "seq:0 d1 callPoll", "seq:1 break"]],
      ["an event it calls in turn", ["poll d1 callOther", "other held callPoll"]],
    ])("keeps no record of the runs before when an event starts itself again after %s", async (_how, lines) => {
      // How many runs the one that logs still knows: itself and those that started it.
      const held = node("held", "debug.executeScript", { inputs: [], outputs: [], body: 'let known = 0; for (let run = ctx.$runs.current; run; run = run.parent) known++; ctx.log("log", "Kit", String(known));' });
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK);
      const made = flowGraph(["begin callFirst", ...lines], [beginPlay(), held, customEvent("poll", "Poll"), customEvent("other", "Other"), callEvent("callFirst", "poll", "Poll", "Main"), callEvent("callPoll", "poll", "Poll", "Main"), callEvent("callOther", "other", "Other", "Main"), callFn("work", WORK, "Main")]);
      const run = await ticks([main(made, [WORK], { [WORK.id]: flowGraph(["fn-in d1 fn-out"], [fn.input, fn.output]) })], 70, compile);
      const known = run.lines.flatMap((line) => line.split(" ").slice(1)).map(Number).filter((count) => !Number.isNaN(count));
      expect(run.problems).toEqual([]);
      expect(known.length).toBeGreaterThan(30);
      expect(Math.max(...known)).toBeLessThan(12);
    });

    it.each([["is stopped", false], ["destroys its object", true]])("runs nothing more after a function whose loop was left while an output still waits, when the game %s", async (_how, destroys) => {
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK);
      const body = flowGraph(["fn-in loop2", "loop2:loopBody seq", "seq:0 d9 A", "seq:1 B break"], [fn.input]);
      const made = flowGraph(["begin call AFTER"], [beginPlay(), callFn("call", WORK, "Main")]);
      const run = await ticks([main(made, [WORK], { [WORK.id]: body })], 3, compile, (tick, runtime) => { if (destroys && tick === 2) runtime.getWorld().destroyActor("main"); });
      expect(run.problems).toEqual([]);
      expect([run.lines, run.afterStop]).toEqual([["0 B"], []]);
    });

    it("ends with an object that is destroyed, whatever its other outputs wait for", async () => {
      const made = flowGraph(["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 d2 A", "seq:1 d4 B"], [beginPlay()]);
      const run = await ticks([main(made)], 6, compile, (tick, runtime) => { if (tick === 3) runtime.getWorld().destroyActor("main"); });
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["2 A"]);
    });

    it("stops the Sequence for an output that fails before any wait, as without a Delay", async () => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken");' });
      const branch = node("branch", "flow.branch", { "default:condition": true });
      const run = await ticks([main(flowGraph(["begin seq", "seq:0 A d2 B", "seq:1 C branch", "branch:true fail", "branch:false d1 X", "seq:2 D"], [beginPlay(), fail, branch]))], 4, compile);
      expect(run.lines).toEqual(["0 A C", "2 B"]);
      expect(run.problems).toEqual(["broken"]);
    });

    it("gives each key an input event runs for its own outputs", async () => {
      const key = node("key", "input.onAnyKeyPressed"), show = (id: string) => node(id, "debug.log", { category: "Kit" });
      const first = show("first"), later = show("later");
      const made = flowGraph(["key seq", "seq:0 d2 later", "seq:1 first"], [key, first, later]);
      made.edges.push(link(key, "key", first, "message"), link(key, "key", later, "message"));
      const run = await ticks([main(made)], 4, compile, (tick, runtime) => {
        if (tick === 1) runtime.pushInputBuffer(encodeInputEvents(["KeyJ", "KeyK"].map((code) => ({ kind: "key" as const, tick: 0, phase: "down" as const, code }))));
      });
      expect(run.problems).toEqual([]);
      const names = run.lines[0]!.split(" ").slice(1);
      expect(names).toHaveLength(2);
      expect(run.lines.slice(1).flatMap((line) => line.split(" ").slice(1))).toEqual(names);
    });

    it("keeps an object that only a waiting output still holds", async () => {
      const MEMO = { id: "v-n", kind: "variable", name: "Number", typeId: "int", defaultValue: 5, exposeOnSpawn: true } as GraphClassMember;
      const create = node("create", "object.create", { "default:class": "Memo", spawnVariables: [MEMO] }), read = getVar("read", MEMO, "Memo", { implicitSelf: false });
      const told = node("told", "debug.log", { category: "Kit" });
      const made = flowGraph(["begin create seq", "seq:0 d30 told", "seq:1 A"], [beginPlay(), create, read, told]);
      made.edges.push(link(create, "Object", read, "target"), link(read, "Number", told, "message"));
      const run = await ticks([main(made), { name: "Memo", parent: "Object", graph: { nodes: [], edges: [], members: [MEMO] } }], 32, compile);
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["0 A", "30 5"]);
      expect(run.held).toBe(0);
    });

    it("sets and reads one variable from two outputs in the order they run", async () => {
      const COUNT = { id: "v-count", kind: "variable", name: "Count", typeId: "int", defaultValue: 0 } as GraphClassMember;
      const set = (id: string, value: number) => setVar(id, COUNT, "Main", { "default:value": value });
      const shown = (id: string): [KitNode, KitNode] => [node(id, "debug.log", { category: "Kit" }), getVar(`${id}-get`, COUNT, "Main")];
      const [one, oneGet] = shown("one"), [two, twoGet] = shown("two");
      const made = flowGraph(["begin seq", "seq:0 set1 d2 one", "seq:1 two d1 set2"], [beginPlay(), set("set1", 1), set("set2", 2), one, oneGet, two, twoGet]);
      made.edges.push(link(oneGet, "Count", one, "message"), link(twoGet, "Count", two, "message"));
      expect((await ticks([main(made, [COUNT])], 3, compile)).lines).toEqual(["0 1", "2 2"]);
    });
  });

  it("reports whatever ending an output throws, and what waits for the Sequence does not hang", () => {
    const source = compileDocs([main(flowGraph(["begin seq", "seq:0 A d1 C", "seq:1 B"], [beginPlay()]))])[0]!.source;
    const helpers = source.split("\n").filter((line) => /^var __(latent|chainGroup) =/.test(line));
    type Group = { start(it: Generator): unknown; then(onDone: () => void, onFail: (error: Error) => void): void };
    const { __chainGroup } = new Function(`${helpers.join("\n")}\nreturn { __chainGroup };`)() as { __chainGroup(ctx: object, around: undefined, again: undefined, answer: () => void): Group };
    const reported: string[] = [], ended: string[] = [];
    const group = __chainGroup({ $chainFailed: (error: Error) => { reported.push(error.message); return error; } }, undefined, undefined, () => { throw new Error("no answer taken"); });
    let finish: () => void = () => undefined;
    group.start((function* () { yield { then: (done: () => void) => { finish = done; } }; return { value: 7 }; })());
    finish();
    group.then(() => ended.push("done"), (error) => ended.push(error.message));
    expect(reported).toEqual(["no answer taken"]);
    expect(ended).toEqual(["no answer taken"]);
  });

  it("compiles to plain statements while no output but the last waits", () => {
    const source = (lines: string[]) => compileDocs([main(flowGraph(lines, [beginPlay(), customEvent("other", "Other")]))])[0]!.source;
    expect(source(["begin seq", "seq:0 A", "seq:1 B"])).not.toMatch(/function\*|__chains/);
    expect(source(["begin seq", "seq:0 A", "seq:1 B d1 C"])).not.toContain("__chains");
    expect(source(["begin seq", "seq:0 A d1 C", "seq:1 B"])).toContain("__chains");
  });
});
