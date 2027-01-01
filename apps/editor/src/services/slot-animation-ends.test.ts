/** How a graph goes on after a Play Slot Animation that plays nothing: On Interrupted runs, once, in the next tick. */
import { describe, expect, it } from "vitest";
import { withNodeEnabledState } from "@haptic/scripting";
import { beginPlay, callFn, fnGraph, fnMember, node, type ClassDoc, type KitNode } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";

const WORK = fnMember("work", "Work");
const slot = (id = "slot"): KitNode => node(id, "anim.actor.playSlotAnimation");
const main = (lines: readonly string[], nodes: readonly KitNode[] = [slot()], body?: { lines: readonly string[]; nodes: readonly KitNode[] }): ClassDoc => {
  const fn = fnGraph(WORK);
  return { name: "Main", parent: "Actor", graph: { ...flowGraph(lines, [beginPlay(), ...nodes]), members: body ? [WORK] : [],
    ...(body ? { functionGraphs: { [WORK.id]: flowGraph(body.lines, [{ ...fn.input, id: "in" }, { ...fn.output, id: "out" }, ...body.nodes]) } } : {}) } };
};

describe("a Play Slot Animation without a Target", () => {
  it.each<[string, ClassDoc, string[]]>([
    ["runs On Interrupted alone", main(["begin slot", "slot:onBlendOut OUT", "slot:onCompleted DONE", "slot:onInterrupted CUT"]), ["1 CUT"]],
    ["goes on once where On Completed and On Interrupted meet", main(["begin slot", "slot:onCompleted A", "slot:onInterrupted A B"]), ["1 A B"]],
    ["goes on once behind several", main(["begin slot", "slot:onCompleted two", "slot:onInterrupted two", "two:onCompleted A", "two:onInterrupted A B"], [slot(), slot("two")]), ["2 A B"]],
    ["takes a tick for each pass of a loop", main(["begin loop3", "loop3:loopBody slot", "slot:onInterrupted CUT", "loop3:completed DONE"]), ["1 CUT", "2 CUT", "3 CUT DONE"]],
    ["leaves its loop by a Break", main(["begin loop3", "loop3:loopBody slot", "slot:onCompleted break", "slot:onInterrupted CUT break", "loop3:completed DONE"]), ["1 CUT DONE"]],
    ["goes on tick by tick by a wire back", main(["begin A slot", "slot:onInterrupted A"]), ["0 A", "1 A", "2 A", "3 A", "4 A"]],
    ["lets the function around it end for its caller", main(["begin call DONE"], [callFn("call", WORK, "Main")], { lines: ["in slot", "slot:onInterrupted CUT out"], nodes: [slot()] }), ["1 CUT DONE"]],
    ["lets the function around it end though no output is connected", main(["begin call DONE"], [callFn("call", WORK, "Main")], { lines: ["in slot"], nodes: [slot()] }), ["1 DONE"]],
  ])("%s", async (_what, doc, lines) => {
    for (const [mode, compile] of COMPILE_MODES) {
      const run = await ticks([doc], 4, compile);
      expect([mode, run.lines, run.afterStop]).toEqual([mode, lines, []]);
    }
  });

  it.each([["until the game goes on", false, ["5 LATE CUT"]], ["and runs in the next tick where its object ticks on pause", true, ["1 LATE CUT"]]] as const)("holds during a game pause as a Delay does, %s", async (_what, tickOnPause, lines) => {
    const doc = main(["begin seq", "seq:0 slot", "slot:onInterrupted CUT", "seq:1 d1 LATE", "seq:2 pause"], [slot(), node("pause", "system.setGamePaused", { "default:paused": true })]);
    const run = await ticks([doc], 7, {}, (tick, runtime) => {
      if (tick === 1) runtime.getWorld().findActor("main")!.tickOnPause = tickOnPause;
      if (tick === 5) runtime.setGamePaused(false);
    });
    expect(run.lines).toEqual(lines);
  });

  it("is passed through when it is skipped, as one that played: On Blend Out, then On Completed", async () => {
    const skipped = { ...slot(), data: withNodeEnabledState("anim.actor.playSlotAnimation", {}, "disabled") as KitNode["data"] };
    expect((await ticks([main(["begin slot", "slot:onBlendOut OUT", "slot:onCompleted DONE", "slot:onInterrupted CUT"], [skipped])], 2)).lines).toEqual(["0 OUT DONE"]);
  });
});
