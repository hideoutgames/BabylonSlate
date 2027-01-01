/**
 * What a graph does when a tween it waits for ends without completing: Stop and the end of its own object end the graph
 * and what waits for it, as at a Delay; another tween of the same value ends the run that waited, and no other.
 */
import { describe, expect, it } from "vitest";
import { createActor, type GraphClassMember } from "@haptic/core";
import { beginPlay, callFn, customEvent, callEvent, fnGraph, fnMember, getVar, link, node, wire, type ClassDoc, type KitEdge, type KitNode } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";

const LEVEL = { id: "level", kind: "variable", name: "Level", typeId: "float", defaultValue: 0 } as GraphClassMember;
const FADE = fnMember("fade", "Fade");
/** A Tween of Main's Level to `to` over `count` ticks, with the Get it writes through. */
function tween(id: string, count: number, to = 1, a = 0): { nodes: KitNode[]; edges: KitEdge[] } {
  const made = node(id, "tween.float", { "default:a": a, "default:b": to, "default:duration": count * 0.1 - 0.05 }), get = getVar(`${id}-level`, LEVEL, "Main");
  return { nodes: [made, get], edges: [link(get, "Level", made, "Target")] };
}
function main(lines: readonly string[], tweens: ReadonlyArray<ReturnType<typeof tween>>, nodes: KitNode[] = [], functionLines?: { lines: readonly string[]; tweens: ReadonlyArray<ReturnType<typeof tween>> }): ClassDoc {
  const made = flowGraph(lines, [beginPlay(), ...tweens.flatMap((entry) => entry.nodes), ...nodes], tweens.flatMap((entry) => entry.edges));
  const fn = fnGraph(FADE), body = functionLines && flowGraph(functionLines.lines, [{ ...fn.input, id: "in" }, { ...fn.output, id: "out" }, ...functionLines.tweens.flatMap((entry) => entry.nodes)], functionLines.tweens.flatMap((entry) => entry.edges));
  return { name: "Main", parent: "Actor", graph: { ...made, members: [LEVEL, FADE], functionGraphs: body ? { [FADE.id]: body } : {} } };
}
const call = (id: string, target = {}) => callFn(id, FADE, "Main", target);
const waiting = { lines: ["in tween out"], tweens: [tween("tween", 9)] };

describe("a tween that does not complete", () => {
  describe.each(COMPILE_MODES)("in %s", (_mode, compile) => {
    it.each([
      ["a function that waits for it", main(["begin call AFTER"], [], [call("call")], waiting)],
      ["a function's loop that waits for it", main(["begin call AFTER"], [], [call("call")], { lines: ["in loop3", "loop3:loopBody L tween", "loop3:completed out"], tweens: [tween("tween", 9)] })],
      ["a loop around it", main(["begin loop3", "loop3:loopBody L tween", "loop3:completed AFTER"], [tween("tween", 9)])],
      ["a While Loop that never ends", main(["begin while", "while:loopBody L tween", "while:completed AFTER"], [tween("tween", 9)], [node("while", "flow.whileLoop", { "default:condition": true })])],
      ["an output of a Sequence in a loop", main(["begin loop3", "loop3:loopBody seq", "loop3:completed AFTER", "seq:0 L tween", "seq:1 M"], [tween("tween", 9)])],
    ])("runs nothing more after Stop or once its object is destroyed: %s", async (_where, doc) => {
      const stopped = await ticks([doc], 3, compile);
      expect([stopped.lines.length <= 1, stopped.afterStop, stopped.problems, stopped.held]).toEqual([true, [], [], expect.any(Number)]);
      const gone = await ticks([doc], 4, compile, (tick, runtime) => { if (tick === 2) runtime.getWorld().destroyActor("main"); });
      expect([gone.lines, gone.problems, gone.held]).toEqual([stopped.lines, [], 0]);
    });

    /** Two events that Begin Play calls one tick apart, and what Level is in the end. */
    const events = () => [customEvent("one", "One"), customEvent("two", "Two"), callEvent("callOne", "one", "One", "Main"), callEvent("callTwo", "two", "Two", "Main"), node("told", "debug.log", { category: "Kit" }), getVar("end-level", LEVEL, "Main")];
    const ended = (doc: ClassDoc): ClassDoc => ({ ...doc, graph: { ...doc.graph, edges: [...doc.graph.edges, link(doc.graph.nodes.find((entry) => entry.id === "end-level") as KitNode, "Level", doc.graph.nodes.find((entry) => entry.id === "told") as KitNode, "message")] } });

    it.each([
      ["a loop", ["one loop3", "loop3:loopBody L first", "loop3:completed AFTER"], ["0 L", "1 M", "4 DONE", "8 5"]],
      ["a loop around a Sequence", ["one loop3", "loop3:loopBody seq", "loop3:completed AFTER", "seq:0 L first", "seq:1 N"], ["0 L N", "1 M", "4 DONE", "8 5"]],
      ["the nodes after it", ["one L first AFTER"], ["0 L", "1 M", "4 DONE", "8 5"]],
    ])("ends the run whose tween another event replaces, and the later tween alone writes the value: %s", async (_where, lines, expected) => {
      const doc = main(["begin callOne d1 callTwo d7 told", "two M second DONE", ...lines], [tween("first", 20), tween("second", 3, 5)], events());
      const run = await ticks([ended(doc)], 9, compile);
      expect([run.lines, run.problems, run.held]).toEqual([expected, [], 0]);
    });

    it("ends only the output whose tween a later output of the same Sequence replaces, and the loop runs on", async () => {
      const doc = main(["begin loop2", "loop2:loopBody seq", "loop2:completed AFTER", "seq:0 A first X", "seq:1 B second C"], [tween("first", 20), tween("second", 3, 5)]);
      const run = await ticks([doc], 8, compile);
      expect([run.lines, run.problems]).toEqual([["0 A B", "3 C A B", "6 C AFTER"], []]);
    });

    it("goes on with a loop when the object it tweens is gone", async () => {
      const move = node("move", "tween.actorPosition", { "default:duration": 0.85, "default:b": { x: 1, y: 0, z: 0 } }), find = node("find", "actor.getOfClass", { "default:classId": "Other" });
      const doc = main(["begin loop2", "loop2:loopBody L move X", "loop2:completed AFTER"], [], [move, find]);
      doc.graph.edges.push(wire("find", "out", "move", "target"));
      const other: ClassDoc = { name: "Other", parent: "Actor", graph: { nodes: [], edges: [], members: [] } };
      const run = await ticks([doc, other], 4, compile, (tick, runtime) => { if (tick === 2) runtime.getWorld().destroyActor("Other"); }, { actors: [createActor("main", "Main", { classId: "Main" }), createActor("Other", "Other", { classId: "Other" })] });
      expect(run.lines.join(" ")).toMatch(/^0 L \d L AFTER$/);
    });

    describe("in a function that another run calls too", () => {
      const TALKS = { guid: "i-fades", name: "Fades", methods: [{ id: "m-out", name: "Out", pins: [] }, { id: "m-in", name: "In", pins: [] }] };
      const LISTED = { id: "fades", kind: "interface", name: "Fades", assetGuid: TALKS.guid } as GraphClassMember;
      const OUT = fnMember("out", "Out", [], { implementsInterface: { assetGuid: TALKS.guid, methodId: "m-out" } } as never), IN = fnMember("in", "In", [], { implementsInterface: { assetGuid: TALKS.guid, methodId: "m-in" } } as never);
      const byInterface = (id: string, method: GraphClassMember) => node(id, "interface.call", { interfaceGuid: TALKS.guid, methodId: `m-${method.id}`, method: method.name, implicitSelf: true, pins: [] });
      /** Main with Out and In, which each fade Level over three ticks, and what Blink does with calls of them. */
      const blinking = (lines: readonly string[], by: string, nodes: KitNode[] = []): ClassDoc => {
        const made = flowGraph(["begin first d1 second", ...lines], [beginPlay(), customEvent("blink", "Blink"), callEvent("first", "blink", "Blink", "Main"), callEvent("second", "blink", "Blink", "Main"), node("while", "flow.whileLoop", { "default:condition": true }),
          ...(by === "Call" ? [callFn("fadeOut", OUT, "Main"), callFn("fadeIn", IN, "Main")] : [byInterface("fadeOut", OUT), byInterface("fadeIn", IN)]), ...nodes]);
        const body = (member: GraphClassMember, say: string, to: number) => { const fn = fnGraph(member), fade = tween(`${member.id}-tween`, 3, to, 1 - to); return flowGraph([`in ${say} ${member.id}-tween out`], [{ ...fn.input, id: "in" }, { ...fn.output, id: "out" }, ...fade.nodes], fade.edges); };
        return { name: "Main", parent: "Actor", graph: { ...made, members: [LEVEL, LISTED, OUT, IN], functionGraphs: { out: body(OUT, "O", 0), in: body(IN, "I", 1) } } };
      };

      it.each(["Call", "Call Interface"])("ends the whole run that waited, by %s: two endless loops do not replace each other in turn", async (by) => {
        const run = await ticks([blinking(["blink while", "while:loopBody fadeOut fadeIn"], by)], 11, { ...compile, scriptInterfaces: [TALKS] });
        // The second call at tick 1 takes over; from then on there is one loop.
        expect([run.lines, run.problems, run.afterStop]).toEqual([["0 O", "1 O", "4 I", "7 O", "10 I"], [], []]);
      });

      it.each(["Call", "Call Interface"])("ends only the output that waited, by %s, when a later output of the same Sequence replaces it", async (by) => {
        const run = await ticks([blinking(["blink loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 fadeOut X", "seq:1 fadeIn Y"], by).graph].map((graph) => ({ name: "Main", parent: "Actor", graph: { ...graph, edges: graph.edges.filter((edge) => edge.source !== "d1") } })), 8, { ...compile, scriptInterfaces: [TALKS] });
        expect([run.lines, run.problems]).toEqual([["0 O I", "3 Y O I", "6 Y DONE"], []]);
      });
    });
  });
});
