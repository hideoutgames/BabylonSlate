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
      ["an output of a Sequence in a loop", main(["begin loop3", "loop3:loopBody seq", "loop3:completed AFTER", "seq:0 L tween", "seq:1 M"], [tween("tween", 9)])],
    ])("runs nothing more after Stop or once its object is destroyed: %s", async (_where, doc) => {
      const stopped = await ticks([doc], 3, compile);
      expect([stopped.lines.length <= 1, stopped.afterStop, stopped.problems, stopped.held]).toEqual([true, [], [], expect.any(Number)]);
      const gone = await ticks([doc], 4, compile, (tick, runtime) => { if (tick === 2) runtime.getWorld().destroyActor("main"); });
      expect([gone.lines, gone.problems, gone.held]).toEqual([stopped.lines, [], 0]);
    });
  });
});
void [callEvent, customEvent, createActor, wire];
