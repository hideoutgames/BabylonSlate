/**
 * The two outputs of a Tween: Out runs at once and Completed once the tween is over, whether it wrote B or something
 * ended it before (another tween of the value, the end of its target). Only Stop and the end of the object its graph runs
 * on end the graph without it.
 */
import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, type GraphClassMember } from "@haptic/core";
import { beginPlay, callFn, customEvent, callEvent, fnGraph, fnMember, getVar, link, node, wire, type ClassDoc, type KitEdge, type KitNode } from "../testing/class-model-kit";
import { withNodeEnabledState } from "@haptic/scripting";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";
import { loadCodeTools } from "../lib/code-tools";
import { codeGraphCompileClasses, compileCodeDocumentsWith } from "./code-compiler";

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
const waiting = { lines: ["in tween:Completed out"], tweens: [tween("tween", 9)] };
/** `doc` with a Log `id` of what Level is when it runs. */
const telling = (doc: ClassDoc, ...ids: string[]): ClassDoc => {
  const gets = ids.map((id) => getVar(`${id}-level`, LEVEL, "Main")), byId = (id: string) => doc.graph.nodes.find((entry) => entry.id === id) as KitNode;
  return { ...doc, graph: { ...doc.graph, nodes: [...doc.graph.nodes, ...gets], edges: [...doc.graph.edges, ...ids.map((id, index) => link(gets[index]!, "Level", byId(id), "message"))] } };
};
const told = (id: string) => node(id, "debug.log", { category: "Kit" });
const actors = (...classes: string[]) => ({ actors: classes.map((classId) => createActor(classId === "Main" ? "main" : classId, classId, { classId })) });
const OTHER: ClassDoc = { name: "Other", parent: "Actor", graph: { nodes: [], edges: [], members: [] } };
/** A tween of where the actor of Other is, over `count` ticks. */
const moveOther = (count: number) => ({ nodes: [node("move", "tween.actorPosition", { "default:duration": count * 0.1 - 0.05, "default:b": { x: 1, y: 0, z: 0 } }), node("find", "actor.getOfClass", { "default:classId": "Other" })], edges: [wire("find", "out", "move", "target")] });

describe("Tween", () => {
  describe.each(COMPILE_MODES)("in %s", (_mode, compile) => {
    it.each([
      ["runs Out at once and Completed at the end", ["begin first:started A", "first:Completed B"], ["0 A", "3 B"]],
      ["runs Out while nothing waits for the end", ["begin first:started A"], ["0 A"]],
      ["runs Completed alone", ["begin first:Completed B"], ["3 B"]],
      ["holds Completed back for nothing that Out waits for, and the other way round", ["begin first:started d1 A d4 C", "first:Completed B d2b D"], ["1 A", "3 B", "4 D", "5 C"]],
      ["ends a loop's pass once both outputs are over", ["begin loop2", "loop2:loopBody first:started A", "loop2:completed DONE", "first:Completed B"], ["0 A", "3 B A", "6 B DONE"]],
      ["leaves the loop for a Break after Out once Completed has run", ["begin loop2", "loop2:loopBody first:started A break", "loop2:completed DONE", "first:Completed B"], ["0 A", "3 B DONE"]],
      // N is on the way to the Sequence by Out alone: its output 0 goes back there once output 1 has run. By Completed N comes after it.
      ["keeps its two ways apart where they lead to one node", ["begin first:started N once A seq", "first:Completed A", "seq:0 N", "seq:1 B"], ["0 N A B N", "3 A N B"]],
      // The Tween starts again at once and replaces itself, which ends the first.
      ["is no reason for a wire back before it to wait", ["begin A seq", "seq:0 C once A", "seq:1 first:Completed D"], ["0 A C A C", "1 D", "3 D"]],
      ["holds the loop around it back from a loop after Out that leads back to it", ["begin loop2", "loop2:loopBody first:started loop1", "loop2:completed DONE", "loop1:loopBody C once loop2", "first:Completed X"], ["0 C", "3 X C", "6 X C"]],
      ["starts again from a wire back to it", ["begin first:started A", "first:Completed B first"], ["0 A", "3 B A", "6 B A"]],
    ] as const)("%s", async (_title, lines, expected) => {
      const run = await ticks([main(lines, [tween("first", 3)], [node("once", "flow.doOnce")])], 7, compile);
      expect([run.lines, run.problems]).toEqual([expected, []]);
    });

    it.each([0, -1])("writes B at once at a Duration of %i, then runs Out, and Completed in the next tick", async (seconds) => {
      const jump = tween("jump", 1, 5);
      jump.nodes[0]!.data["default:duration"] = seconds;
      const run = await ticks([telling(main(["begin jump:started told A", "jump:Completed B again"], [jump], [told("told"), told("again")]), "told", "again")], 3, compile);
      expect([run.lines, run.problems, run.held]).toEqual([["0 5 A", "1 B 5"], [], 0]);
    });

    describe("that cannot start", () => {
      const nobody = () => node("nobody", "actor.getOfClass", { "default:classId": "Other" }), at = (to: string) => wire("nobody", "out", to, "target");
      const invalid = () => { const made = tween("made", 3); made.nodes[0]!.data["default:duration"] = Number.NaN; return made; };
      it.each([
        ["an empty Target", { nodes: [node("made", "tween.actorPosition"), nobody()], edges: [at("made")] }, "empty"],
        ["a Duration that is no number", invalid(), "its Duration is"],
        ["a Target of another kind", { nodes: [node("made", "tween.renderTransformRotation")], edges: [] }, "is not a Scene Layer actor"],
      ])("runs Out at once and Completed in the next tick, and says why: %s", async (_why, made, said) => {
        const run = await ticks([main(["begin made:started A", "made:Completed B"], [made]), OTHER], 3, compile);
        expect([run.lines, run.held]).toEqual([["0 A", "1 B"], 0]);
        expect(run.problems.join()).toContain(said);
      });

      it("lets a loop around it run one pass a tick once its target is gone, not all of them in one", async () => {
        // A For Loop: an endless While Loop would hang here instead of failing.
        const loop = node("loop", "flow.forLoop", { "default:firstIndex": 1, "default:lastIndex": 300 });
        const run = await ticks([main(["begin loop", "loop:loopBody L move:Completed X"], [moveOther(9)], [loop]), OTHER], 6, compile, (tick, runtime) => { if (tick === 2) runtime.getWorld().destroyActor("Other"); }, actors("Main", "Other"));
        expect(run.lines).toEqual(["0 L", "3 X L", "4 X L", "5 X L", "6 X L"]);
      });
    });

    it.each([
      ["a loop", ["begin loop3", "loop3:loopBody first:started A", "loop3:completed DONE"], ["0 A A A DONE"]],
      ["a loop that waits for Completed", ["begin loop2", "loop2:loopBody first:Completed A", "loop2:completed DONE"], ["3 A", "6 A DONE"]],
    ])("is waited for only when Completed is connected, by %s", async (_what, lines, expected) => {
      const run = await ticks([main(lines, [tween("first", 3)])], 7, compile);
      expect([run.lines, run.problems]).toEqual([expected, []]);
    });

    it.each([
      ["a function that waits for it", main(["begin call AFTER"], [], [call("call")], waiting)],
      ["a function's loop that waits for it", main(["begin call AFTER"], [], [call("call")], { lines: ["in loop3", "loop3:loopBody L tween:Completed X", "loop3:completed out"], tweens: [tween("tween", 9)] })],
      ["a loop around it", main(["begin loop3", "loop3:loopBody L tween:Completed X", "loop3:completed AFTER"], [tween("tween", 9)])],
      ["a While Loop that never ends", main(["begin while", "while:loopBody L tween:Completed X", "while:completed AFTER"], [tween("tween", 9)], [node("while", "flow.whileLoop", { "default:condition": true })])],
      ["an output of a Sequence in a loop", main(["begin loop3", "loop3:loopBody seq", "loop3:completed AFTER", "seq:0 L tween:Completed X", "seq:1 M"], [tween("tween", 9)])],
    ])("runs nothing more after Stop or once the graph's object is destroyed: %s", async (_where, doc) => {
      const stopped = await ticks([doc], 2, compile);
      expect([stopped.lines.length <= 1, stopped.afterStop, stopped.problems, stopped.held]).toEqual([true, [], [], expect.any(Number)]);
      const gone = await ticks([doc], 5, compile, (tick, runtime) => { if (tick === 3) runtime.getWorld().destroyActor("main"); });
      expect([gone.lines, gone.problems, gone.held]).toEqual([stopped.lines, [], 0]);
    });

    it("runs no Completed for a graph whose actor was told to go in the step that ended its tween", async () => {
      const lines = (after: string) => main(["begin seq", "seq:0 L first:Completed X", `seq:1 d2 second:started ${after}`], [tween("first", 9), tween("second", 9)], [node("gone", "actor.destroy")]);
      expect((await ticks([lines("M")], 4, compile)).lines).toEqual(["0 L", "2 M", "3 X"]);
      const run = await ticks([lines("M gone")], 4, compile);
      expect([run.lines, run.problems, run.held]).toEqual([["0 L", "2 M"], [], 0]);
      // Nor for a tween that would have written B in the step after.
      expect((await ticks([main(["begin seq", "seq:0 L first:Completed X", "seq:1 d2 M gone"], [tween("first", 3)], [node("gone", "actor.destroy")])], 4, compile)).lines).toEqual(["0 L", "2 M"]);
    });

    /** Two events that Begin Play calls one tick apart, and what Level is in the end. */
    const events = () => [customEvent("one", "One"), customEvent("two", "Two"), callEvent("callOne", "one", "One", "Main"), callEvent("callTwo", "two", "Two", "Main"), told("told")];

    it.each([
      ["the nodes after it", ["one L first:Completed AFTER"], ["0 L", "1 M", "2 AFTER", "4 DONE", "8 5"]],
      ["a loop around a Sequence", ["one loop1", "loop1:loopBody seq", "loop1:completed AFTER", "seq:0 L first:Completed X", "seq:1 N"], ["0 L N", "1 M", "2 X AFTER", "4 DONE", "8 5"]],
      ["both its outputs", ["one L first:started O", "first:Completed AFTER"], ["0 L O", "1 M", "2 AFTER", "4 DONE", "8 5"]],
    ])("runs Completed in the next tick when another event's tween replaces it, and the later tween alone writes the value: %s", async (_where, lines, expected) => {
      const doc = main(["begin callOne d1 callTwo d7 told", "two M second:Completed DONE", ...lines], [tween("first", 20), tween("second", 3, 5)], events());
      const run = await ticks([telling(doc, "told")], 9, compile);
      expect([run.lines, run.problems, run.held]).toEqual([expected, [], 0]);
    });

    it("runs Completed for each run of one node that replaces itself", async () => {
      const again = [customEvent("one", "One"), ...["callA", "callB", "callC"].map((id) => callEvent(id, "one", "One", "Main"))];
      const run = await ticks([main(["begin callA d1 callB callC", "one L first:Completed B"], [tween("first", 3)], again)], 6, compile);
      expect([run.lines, run.problems, run.held]).toEqual([["0 L", "1 L L", "2 B B", "4 B"], [], 0]);
    });

    it("runs Completed when a later output of the same Sequence replaces it, and the loop runs on", async () => {
      const doc = main(["begin loop2", "loop2:loopBody seq", "loop2:completed AFTER", "seq:0 A first:Completed X", "seq:1 B second:Completed C"], [tween("first", 20), tween("second", 3, 5)]);
      const run = await ticks([doc], 8, compile);
      expect([run.lines, run.problems]).toEqual([["0 A B", "1 X", "3 C A B", "4 X", "6 C AFTER"], []]);
    });

    it("runs Completed in the next tick when its target is destroyed", async () => {
      const doc = main(["begin loop2", "loop2:loopBody L move:started O", "loop2:completed AFTER", "move:Completed X"], [moveOther(9)]);
      const run = await ticks([doc, OTHER], 5, compile, (tick, runtime) => { if (tick === 3) runtime.getWorld().destroyActor("Other"); }, actors("Main", "Other"));
      // The second pass has no Target, and is over a tick later.
      expect(run.lines).toEqual(["0 L O", "4 X L O", "5 X AFTER"]);
      expect(run.held).toBe(0);
    });

    it("takes turns, one a tick, when two events each tween a value again from Completed", async () => {
      const doc = main(["begin callOne callTwo", "one L first:Completed one-again", "two M second:Completed two-again"], [tween("first", 9), tween("second", 9)],
        [...events(), callEvent("one-again", "one", "One", "Main"), callEvent("two-again", "two", "Two", "Main")]);
      const run = await ticks([doc], 4, compile);
      expect([run.lines, run.problems]).toEqual([["0 L M", "1 L", "2 M", "3 L", "4 M"], []]);
    });

    it("reports what fails in a tween that nothing waits for", async () => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'Object.defineProperty(ctx.self, "setVariable", { value() { throw new Error("no write"); } });' });
      const run = await ticks([main(["begin first:started A fail"], [tween("first", 3)], [fail])], 4, compile);
      expect([run.lines, run.problems.length, run.problems[0]]).toEqual([["0 A"], 1, expect.stringContaining("no write")]);
    });

    describe("over a Change Scene", () => {
      const level2 = { sceneLibrary: { two: { ...createDefaultScene(), name: "Two" } }, sceneGuidByKey: { two: "two", Two: "two" } } as never;
      const change = (tick: number, runtime: { executeConsoleCommand(line: string): unknown }) => { if (tick === 2) runtime.executeConsoleCommand("changescene Two"); };

      it("runs no Completed for a graph of the Scene that goes, whether it tweens itself or another actor", async () => {
        const doc = main(["begin L first:Completed X", "L move:Completed Y"], [tween("first", 9), moveOther(9)]);
        const run = await ticks([doc, OTHER], 5, compile, change, { ...actors("Main", "Other"), options: level2 });
        expect([run.lines, run.problems, run.held]).toEqual([["0 L"], [], 0]);
      });

      it("runs Completed for the Game Instance, which stays, when the actor it tweens goes with its Scene", async () => {
        const made = flowGraph(["tick once L move:Completed X"], [node("tick", "flow.event.tick"), node("once", "flow.doOnce"), ...moveOther(9).nodes], moveOther(9).edges);
        const run = await ticks([{ name: "Game", parent: "GameInstance", graph: { ...made, members: [] } }, OTHER], 5, compile, change, { ...actors("Other"), options: { ...(level2 as object), gameInstanceClass: "Game" } });
        expect([run.lines, run.problems, run.held]).toEqual([["1 L", "2 X"], [], 0]);
      });
    });

    describe("in a function", () => {
      it.each([
        ["returns at once through Out, and Completed still runs", ["in tween:started A out", "tween:Completed B"], ["0 A AFTER", "3 B"]],
        ["returns once the tween is over through Completed", ["in tween:started A", "tween:Completed B out"], ["0 A", "3 B AFTER"]],
        ["returns at once when Completed is not connected", ["in tween:started A"], ["0 A AFTER"]],
        ["returns at once when nothing follows the tween", ["in tween"], ["0 AFTER"]],
        ["returns once all is over when neither way leads to the Output node", ["in tween:started A", "tween:Completed B"], ["0 A", "3 B AFTER"]],
      ])("%s", async (_title, lines, expected) => {
        const run = await ticks([main(["begin call AFTER"], [], [call("call")], { lines, tweens: [tween("tween", 3)] })], 5, compile);
        expect([run.lines, run.problems, run.held]).toEqual([expected, [], 0]);
      });

      const TALKS = { guid: "i-fades", name: "Fades", methods: [{ id: "m-out", name: "Out", pins: [] }, { id: "m-in", name: "In", pins: [] }] };
      const LISTED = { id: "fades", kind: "interface", name: "Fades", assetGuid: TALKS.guid } as GraphClassMember;
      const OUT = fnMember("out", "Out", [], { implementsInterface: { assetGuid: TALKS.guid, methodId: "m-out" } } as never), IN = fnMember("in", "In", [], { implementsInterface: { assetGuid: TALKS.guid, methodId: "m-in" } } as never);
      const byInterface = (id: string, method: GraphClassMember) => node(id, "interface.call", { interfaceGuid: TALKS.guid, methodId: `m-${method.id}`, method: method.name, implicitSelf: true, pins: [] });
      /** Main with Out and In, which each fade Level over three ticks and return by `by`, and what Blink does with calls of them. */
      const blinking = (lines: readonly string[], how: string, by = "Completed", starts = ["begin first d1 second"]): ClassDoc => {
        const made = flowGraph([...starts, ...lines], [beginPlay(), customEvent("blink", "Blink"), callEvent("first", "blink", "Blink", "Main"), callEvent("second", "blink", "Blink", "Main"), node("while", "flow.whileLoop", { "default:condition": true }),
          ...(how === "Call" ? [callFn("fadeOut", OUT, "Main"), callFn("fadeIn", IN, "Main")] : [byInterface("fadeOut", OUT), byInterface("fadeIn", IN)])]);
        const body = (member: GraphClassMember, say: string, to: number) => { const fn = fnGraph(member), fade = tween(`${member.id}-tween`, 3, to, 1 - to); return flowGraph([`in ${say} ${member.id}-tween:${by} out`], [{ ...fn.input, id: "in" }, { ...fn.output, id: "out" }, ...fade.nodes], fade.edges); };
        return { name: "Main", parent: "Actor", graph: { ...made, members: [LEVEL, LISTED, OUT, IN], functionGraphs: { out: body(OUT, "O", 0), in: body(IN, "I", 1) } } };
      };

      it.each(["Call", "Call Interface"])("lets the caller go on when another run's call replaces the tween, by %s: two endless loops take turns tick by tick", async (how) => {
        const run = await ticks([blinking(["blink while", "while:loopBody fadeOut fadeIn"], how)], 5, { ...compile, scriptInterfaces: [TALKS] });
        expect([run.lines, run.problems, run.afterStop]).toEqual([["0 O", "1 O", "2 I", "3 I", "4 O", "5 O"], [], []]);
      });

      it.each(["Call", "Call Interface"])("lets the output that waited go on, by %s, when a later output of the same Sequence replaces it", async (how) => {
        const run = await ticks([blinking(["blink loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 fadeOut X", "seq:1 fadeIn Y"], how, "Completed", ["begin first"])], 8, { ...compile, scriptInterfaces: [TALKS] });
        expect([run.lines, run.problems]).toEqual([["0 O I", "1 X", "3 Y O I", "4 X", "6 Y DONE"], []]);
      });

      it.each(["Call", "Call Interface"])("returns at once through Out, by %s", async (how) => {
        const run = await ticks([blinking(["blink fadeOut X fadeIn Y"], how, "started", ["begin first"])], 4, { ...compile, scriptInterfaces: [TALKS] });
        expect([run.lines, run.problems, run.held]).toEqual([["0 O X I Y"], [], 0]);
      });
    });
  });

  describe("that is skipped", () => {
    const skipped = (state: "disabled" | "developmentOnly", lines: readonly string[]) => { const made = tween("first", 3); made.nodes[0]!.data = withNodeEnabledState("tween.float", made.nodes[0]!.data, state) as KitNode["data"]; return main(lines, [made]); };
    it.each([
      ["both outputs, Out first", ["begin first:Completed B", "first:started A d2 C"], ["0 A B", "2 C"], ["0 A", "3 B", "2 C"]],
      ["Completed alone", ["begin N first:Completed B"], ["0 N B"], ["0 N", "3 B"]],
    ])("passes execution on to %s", async (_what, lines, expected, run) => {
      for (const [, compile] of COMPILE_MODES) expect((await ticks([skipped("disabled", lines)], 4, compile)).lines).toEqual(expected);
      // Development Only: it runs in Play and is left out of an export without Bundle Debugger.
      expect((await ticks([skipped("developmentOnly", lines)], 4, {})).lines).toEqual([...run].sort());
      expect((await ticks([skipped("developmentOnly", lines)], 4, { stripDevelopmentOnly: true })).lines).toEqual(expected);
    });
  });

  describe("in Code", () => {
    const code = async (body: string, count: number, each?: Parameters<typeof ticks>[3]) => {
      const result = await compileCodeDocumentsWith(await loadCodeTools(), [{ path: "assets/Main.code.hasset", parentClassId: "Actor", content: { source: `export default class Main extends Actor {\n${body}\n}\n` } }],
        { parentOf: () => null, codeClassIds: new Set(["Main"]), parentCatalog: { codeClasses: new Map(), graphClasses: new Set(["Other"]) } } as never);
      expect(result.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
      const lost: unknown[] = [], record = (reason: unknown) => { lost.push(reason); };
      process.on("unhandledRejection", record);
      try {
        const run = await ticks([OTHER], count, { codeClasses: codeGraphCompileClasses(result.bundles) }, each, { ...actors("Main", "Other"), scripts: result.bundles });
        await new Promise((resolve) => setImmediate(resolve));
        return [run.lines, run.problems, lost];
      } finally { process.off("unhandledRejection", record); }
    };
    const LOG = '  say(text: string): void { this.ctx.log("log", "Kit", text); }\n  at(x: number): { x: number; y: number; z: number } { return { x, y: 0, z: 0 }; }\n';

    it("goes on after an await once the tween is over, also one that another tween of the value replaced", async () => {
      expect(await code(`${LOG}  override async beginPlay() {
    await Promise.all([this.first(), this.other()]);
  }
  async first(): Promise<void> {
    await this.tweenActorLocation(this.at(0), this.at(9), 0.85);
    this.say("first");
  }
  async other(): Promise<void> {
    await Engine.Timers.delay(0.15);
    this.say("replaces");
    await this.tweenActorLocation(this.at(5), this.at(6), 0.15);
    this.say("second " + this.getActorLocation().x);
  }`, 7)).toEqual([["2 replaces", "3 first", "4 second 6"], [], []]);
    });

    it("takes turns tick by tick when two loops await tweens of one value", async () => {
      expect(await code(`${LOG}  override async beginPlay() { await Promise.all([this.loop("A"), this.loop("B")]); }
  async loop(name: string): Promise<void> {
    for (let pass = 0; pass < 50; pass++) { this.say(name); await this.tweenActorLocation(this.at(0), this.at(9), 0.85); }
  }`, 4)).toEqual([["0 A B", "1 A", "2 B", "3 A", "4 B"], [], []]);
    });

    it("writes B at once at a Duration of 0 and goes on in the next tick", async () => {
      expect(await code(`${LOG}  override async beginPlay() {
    const done = this.tweenActorLocation(this.at(0), this.at(9), 0);
    this.say("now " + this.getActorLocation().x);
    await done;
    this.say("done");
  }`, 3)).toEqual([["0 now 9", "1 done"], [], []]);
    });

    it("goes on after an await when the actor it moves is destroyed, and ends there when it is destroyed itself", async () => {
      expect(await code(`${LOG}  override async beginPlay() {
    await Engine.Tween.tweenActorLocation(Engine.Actor.getActorOfClass(Other)!, this.at(0), this.at(9), 0.85);
    this.say("other gone");
    await this.tweenActorLocation(this.at(0), this.at(9), 0.85);
    this.say("never");
  }`, 6, (tick, runtime) => { if (tick === 2) runtime.getWorld().destroyActor("Other"); if (tick === 4) runtime.getWorld().destroyActor("main"); })).toEqual([["3 other gone"], [], []]);
    });
  });
});
