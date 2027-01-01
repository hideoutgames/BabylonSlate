/**
 * The order Sequence runs its outputs in: each starts as soon as the one before it ends or waits, so a Delay under one
 * output holds back nothing but the nodes after it. What comes after the whole Sequence (a loop's next pass, a
 * function's caller) waits for all of them.
 */
import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, type GraphClassMember } from "@haptic/core";
import { encodeInputEvents } from "@haptic/input";
import { createInProcessRuntime } from "@haptic/runtime";
import {
  beginPlay, callFn, compileDocs, customEvent, exec, fnGraph, fnMember, getVar, link, node, setVar, type ClassDoc, type KitEdge, type KitNode,
} from "../testing/class-model-kit";

const MODES = [["Play", {}], ["a release export", { stripDevelopmentOnly: true }], ["the debugger's trace", { instrumentExecutionTrace: true }]] as const;
const TICK = 0.1;

/**
 * A graph from its wires: one line is a path of node names, each made by its name the first time it is used. `seq…` is a
 * Sequence, `d<n>…` a Delay that ends in the n-th tick after it started, `loop<n>…` a For Loop of n passes, `break…` a
 * Break and a name in capitals a Log of that name; `a:pin` leaves `a` by that output. Others are given in `nodes`.
 */
function graph(lines: readonly string[], nodes: readonly KitNode[] = [], more: readonly KitEdge[] = []): { nodes: KitNode[]; edges: KitEdge[] } {
  const made = new Map(nodes.map((entry) => [entry.id, entry]));
  const named = (name: string): KitNode => {
    const found = made.get(name);
    if (found) return found;
    const count = Number(/^[a-z]+(\d+)/.exec(name)?.[1]);
    const fresh = name.startsWith("seq") ? node(name, "flow.sequence", { count: 4 })
      : name.startsWith("loop") ? node(name, "flow.forLoop", { "default:firstIndex": 1, "default:lastIndex": count })
      : name.startsWith("break") ? node(name, "flow.break")
      : /^d\d/.test(name) ? node(name, "timers.delay", { "default:duration": count * TICK - TICK / 2 })
      : node(name, "debug.log", { "default:message": name, category: "Kit" });
    made.set(name, fresh);
    return fresh;
  };
  const edges: KitEdge[] = [...more];
  for (const line of lines) {
    const steps = line.split(" ");
    for (let index = 1; index < steps.length; index++) {
      const [from, pin] = steps[index - 1]!.split(":"), to = steps[index]!.split(":")[0]!;
      edges.push(exec(named(from!), named(to), pin === undefined ? undefined : /^\d$/.test(pin) ? `then${pin}` : pin));
    }
  }
  return { nodes: [...made.values()], edges };
}

/** Runs `docs` and returns what each tick logged, tick 0 being Begin Play: `"0 A B"`. */
async function ticks(docs: readonly ClassDoc[], count: number, compile: object = {}, each?: (tick: number, runtime: ReturnType<typeof createInProcessRuntime>) => void) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: TICK, playSceneGuid: "sequence", onCommand: (command) => commands.push(command),
    playScene: { ...createDefaultScene(), actors: [createActor("main", "Main", { classId: "Main" })] },
  });
  await runtime.loadScripts(compileDocs(docs, compile));
  await runtime.realizePlayWorld();
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };
  const lines: string[] = [];
  let read = 0;
  const take = (tick: number) => {
    const logs = commands.slice(read).flatMap((command) => command.type === "log" && command.category === "Kit" ? [command.message] : []);
    read = commands.length;
    if (logs.length > 0) lines.push(`${tick} ${logs.join(" ")}`);
  };
  runtime.start();
  await settle();
  take(0);
  for (let tick = 1; tick <= count; tick++) {
    each?.(tick, runtime);
    runtime.tick();
    await settle();
    take(tick);
  }
  const held = (runtime as unknown as { scriptHost: { latentFrames: { size: number } } }).scriptHost.latentFrames.size;
  runtime.stop();
  return { lines, held, problems: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []) };
}
const main = (made: { nodes: KitNode[]; edges: KitEdge[] }, members: GraphClassMember[] = [], functionGraphs?: ClassDoc["graph"]["functionGraphs"]): ClassDoc =>
  ({ name: "Main", parent: "Actor", graph: { ...made, members, ...(functionGraphs ? { functionGraphs } : {}) } });

const CASES: ReadonlyArray<readonly [title: string, lines: readonly string[], expected: readonly string[]]> = [
  ["runs outputs without a wait one after another", ["begin seq", "seq:0 A B", "seq:1 C", "seq:2 D"], ["0 A B C D"]],
  ["starts the next output while the one before it waits", ["begin seq", "seq:0 A d2 B", "seq:1 C"], ["0 A C", "2 B"]],
  ["lets every output wait on its own", ["begin seq", "seq:0 A d3 B", "seq:1 C d1 D", "seq:2 E d2 F", "seq:3 G"], ["0 A C E G", "1 D", "2 F", "3 B"]],
  ["holds an output back for none of its own waits", ["begin seq", "seq:0 d1a A d1b B", "seq:1 d3 C"], ["1 A", "2 B", "3 C"]],
  ["orders a Sequence under an output as part of that output", ["begin seq", "seq:0 A seqi", "seqi:0 d2 B", "seqi:1 C d1 D", "seq:1 E"], ["0 A C E", "1 D", "2 B"]],
  ["ends with an output that waits as before", ["begin seq", "seq:0 A", "seq:1 B d1 C"], ["0 A B", "1 C"]],
  ["runs a loop's next pass once every output of this one is over", ["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 A d2 B", "seq:1 C d1 D"],
    ["0 A C", "1 D", "2 B A C", "3 D", "4 B DONE"]],
  ["leaves a loop when an output reaches Break after its wait, and the others go on", ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A d1 break", "seq:1 C d3 D"], ["0 A C", "1 DONE", "3 D"]],
  ["leaves a loop at once for a Break before any wait, so the outputs after it do not start",
    ["begin loop3", "loop3:loopBody seq", "loop3:completed DONE", "seq:0 A d2 B", "seq:1 C break", "seq:2 D"], ["0 A C DONE", "2 B"]],
  ["starts over from a node before it, each output that leads there on its own", ["begin A seq", "seq:0 d2 B", "seq:1 d5 C A"], ["0 A", "2 B", "5 C A", "7 B"]],
  ["runs a wire back inside one output there alone", ["begin seq", "seq:0 X d2 X", "seq:1 C d3 D"], ["0 X C", "2 X", "3 D", "4 X", "6 X"]],
  ["keeps both chains that lead back to the same node", ["begin N seq", "seq:0 d2 A N", "seq:1 d3 B N"], ["0 N", "2 A N", "3 B N", "4 A N", "5 B A N N", "6 B A N N", "7 B A A N N N"]],
  ["shares a node that two outputs lead to, each in its own time", ["begin seq", "seq:0 d2 A", "seq:1 d1 B A"], ["1 B A", "2 A"]],
];

describe("Sequence", () => {
  describe.each(MODES)("in %s", (_mode, compile) => {
    it.each(CASES)("%s", async (_title, lines, expected) => {
      const result = await ticks([main(graph(lines, [beginPlay()]))], 7, compile);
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
      const body = graph(["fn-in seq", "seq:0 d2 A first", "seq:1 d4 B second", "seq:2 C"], [fn.input, first, second]);
      const call = callFn("call", ANSWER, "Main"), told = node("told", "debug.log", { category: "Kit" });
      const made = graph(["begin call told"], [beginPlay(), call, told]);
      made.edges.push(link(call, "Value", told, "message"));
      const run = await ticks([main(made, [ANSWER], { [ANSWER.id]: body })], 6, compile);
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["0 C", "2 A 7", "4 B"]);
      expect(run.held).toBe(0);
    });

    it("returns to a function's caller once every output is over when none returns", async () => {
      const WORK = fnMember("fn", "Work"), fn = fnGraph(WORK);
      const body = graph(["fn-in seq", "seq:0 d3 A", "seq:1 d1 B"], [fn.input]);
      const made = graph(["begin call DONE"], [beginPlay(), callFn("call", WORK, "Main")]);
      expect((await ticks([main(made, [WORK], { [WORK.id]: body })], 5, compile)).lines).toEqual(["1 B", "3 A DONE"]);
    });

    it("reports an output that fails after its wait, and the others go on", async () => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken");' });
      const run = await ticks([main(graph(["begin loop2", "loop2:loopBody seq", "loop2:completed DONE", "seq:0 d1 fail", "seq:1 d2 B"], [beginPlay(), fail]))], 6, compile);
      expect(run.lines).toEqual(["2 B"]);
      expect(run.problems).toEqual(["broken"]);
      expect(run.held).toBe(0);
    });

    it("stops the Sequence for an output that fails before any wait, as without a Delay", async () => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken");' });
      const branch = node("branch", "flow.branch", { "default:condition": true });
      const run = await ticks([main(graph(["begin seq", "seq:0 A d2 B", "seq:1 C branch", "branch:true fail", "branch:false d1 X", "seq:2 D"], [beginPlay(), fail, branch]))], 4, compile);
      expect(run.lines).toEqual(["0 A C", "2 B"]);
      expect(run.problems).toEqual(["broken"]);
    });

    it("gives each key an input event runs for its own outputs", async () => {
      const key = node("key", "input.onAnyKeyPressed"), show = (id: string) => node(id, "debug.log", { category: "Kit" });
      const first = show("first"), later = show("later");
      const made = graph(["key seq", "seq:0 d2 later", "seq:1 first"], [key, first, later]);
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
      const made = graph(["begin create seq", "seq:0 d30 told", "seq:1 A"], [beginPlay(), create, read, told]);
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
      const made = graph(["begin seq", "seq:0 set1 d2 one", "seq:1 two d1 set2"], [beginPlay(), set("set1", 1), set("set2", 2), one, oneGet, two, twoGet]);
      made.edges.push(link(oneGet, "Count", one, "message"), link(twoGet, "Count", two, "message"));
      expect((await ticks([main(made, [COUNT])], 3, compile)).lines).toEqual(["0 1", "2 2"]);
    });
  });

  it("compiles to plain statements while no output but the last waits", () => {
    const source = (lines: string[]) => compileDocs([main(graph(lines, [beginPlay(), customEvent("other", "Other")]))])[0]!.source;
    expect(source(["begin seq", "seq:0 A", "seq:1 B"])).not.toMatch(/function\*|__chains/);
    expect(source(["begin seq", "seq:0 A", "seq:1 B d1 C"])).not.toContain("__chains");
    expect(source(["begin seq", "seq:0 A d1 C", "seq:1 B"])).toContain("__chains");
  });
});
