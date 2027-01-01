/**
 * Call Interface waits as a Call does: its Out runs when the method's run reaches the Output node, at once on a path
 * without a Delay or another latent node and after the wait on one with it, whatever the object called is.
 */
import { describe, expect, it } from "vitest";
import { createActor, type GraphClassMember, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { initNavigation } from "@haptic/navigation";
import { tellsRejection } from "@haptic/runtime";
import { generateNavMesh } from "@haptic/navigation/bake";
import { loadCodeTools } from "../lib/code-tools";
import { codeInterfaceCatalog } from "../lib/code-interfaces";
import { callFn, chain, compileDocs, errors, exec, fnGraph, fnMember, getVar, link, node, setVar, validateDoc, wire, type ClassDoc, type KitEdge, type KitNode } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";
import { codeGraphCompileClasses, compileCodeDocumentsWith } from "./code-compiler";
import { callInterfacePaletteNodes } from "./script-palette-members";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor } from "./graph-hydration";

const PINS: GraphClassMemberPin[] = [{ id: "far", name: "Far", typeId: "bool", direction: "in" }, { id: "value", name: "Value", typeId: "int", direction: "out" }];
const TALKS = { guid: "i-talks", name: "Talks", methods: [{ id: "m-ask", name: "Ask", pins: PINS }] };
const interfaces: NonNullable<Parameters<typeof compileDocs>[1]> = { scriptInterfaces: [TALKS] };
const ASK = fnMember("ask", "Ask", PINS, { implementsInterface: { assetGuid: "i-talks", methodId: "m-ask" } } as never);
const LISTED = { id: "talks", kind: "interface", name: "Talks", assetGuid: "i-talks" } as GraphClassMember;

/** A Class that implements Ask with the flow of `lines`, from `in` to `out` (Value 7) or `near` (Value 3). */
function talker(name: string, lines: readonly string[], { parent = "Actor", member = ASK, nodes = [], edges = [], members = [] }: {
  parent?: string; member?: GraphClassMember; nodes?: KitNode[]; edges?: KitEdge[]; members?: GraphClassMember[];
} = {}): ClassDoc {
  const fn = fnGraph(member), input = { ...fn.input, id: "in" }, output = (id: string, value: number): KitNode => ({ ...fn.output, id, data: { ...fn.output.data, "default:value": value } });
  const branch = node("branch", "flow.branch"), made = flowGraph(lines, [input, output("out", 7), output("near", 3), branch, ...nodes], [wire("in", "far", "branch", "condition"), ...edges]);
  return { name, parent, graph: { members: [...(parent === "Actor" ? [LISTED] : []), member, ...members], nodes: [], edges: [], functionGraphs: { [member.id]: made } } };
}
const ask = (id: string, data: Record<string, unknown> = {}) => node(id, "interface.call", { interfaceGuid: "i-talks", methodId: "m-ask", method: "Ask", implicitSelf: false, pins: PINS, ...data });
const told = (id: string) => node(id, "debug.log", { category: "Kit" });

/** Main calls Ask, one tick in, on the actor of each of `classes` in turn, and logs what it got, then DONE. `directly`: with a Call of the function. */
function caller(classes: readonly string[], data: Record<string, unknown> = {}, directly = false): ClassDoc {
  const nodes: KitNode[] = [node("begin", "flow.event.beginPlay")], edges: KitEdge[] = [], steps: string[] = [];
  classes.forEach((target, index) => {
    const find = node(`find${index}`, "actor.getOfClass", { "default:classId": target }), call = directly ? callFn(`call${index}`, ASK, target, { implicitSelf: false, ...data }) : ask(`call${index}`, data), log = told(`told${index}`);
    nodes.push(find, call, log);
    edges.push(wire(find.id, "out", call.id, "target"), link(call, "Value", log, "message"));
    steps.push(call.id, log.id);
  });
  const made = flowGraph([`begin d1 ${steps.join(" ")} DONE`], nodes, edges);
  return { name: "Main", parent: "Actor", graph: { ...made, members: [] } };
}
const placed = (...classes: string[]) => ({ actors: ["Main", ...classes].map((classId) => createActor(classId, classId, { classId })) });

const PATHS: ReadonlyArray<readonly [title: string, lines: readonly string[], far: boolean, expected: readonly string[]]> = [
  ["goes on at once after a method without a wait", ["in A out"], false, ["1 A 7 DONE"]],
  ["waits for a Delay on the way to the Output node", ["in A d2 B out"], false, ["1 A", "3 B 7 DONE"]],
  ["goes on at once when the Output node lies on another output of a Sequence than the Delay", ["in seq", "seq:0 d2 A", "seq:1 B out"], false, ["1 B 7 DONE", "3 A"]],
  ["waits for the one output of a Sequence that leads to the Output node", ["in seq", "seq:0 d3 A", "seq:1 d1 B out"], false, ["2 B 7 DONE", "4 A"]],
  ["goes on at once on the path without a wait", ["in branch", "branch:true d2 A out", "branch:false B near"], false, ["1 B 3 DONE"]],
  ["waits on the path with one", ["in branch", "branch:true d2 A out", "branch:false B near"], true, ["3 A 7 DONE"]],
  ["goes on with the defaults once a method is over that reaches no Output node", ["in d2 A"], false, ["3 A 0 DONE"]],
];

describe("Call Interface", () => {
  describe.each(COMPILE_MODES)("in %s", (_mode, compile) => {
    it.each(PATHS)("%s", async (_title, lines, far, expected) => {
      const run = await ticks([talker("Talker", lines), caller(["Talker"], { "default:far": far })], 6, { ...compile, ...interfaces }, undefined, placed("Talker"));
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(expected);
      expect(run.held).toBe(0);
    });

    it("gives the outputs as they are when the wait is over", async () => {
      const count = { id: "count", kind: "variable", name: "Count", typeId: "int", defaultValue: 1 } as GraphClassMember;
      const set = (id: string, value: number) => setVar(id, count, "Talker", { "default:value": value }), get = getVar("get", count, "Talker");
      const doc = talker("Talker", ["in set5 d2 set9 out"], { nodes: [set("set5", 5), set("set9", 9), get], edges: [wire("get", "value", "out", "value")], members: [count] });
      expect((await ticks([doc, caller(["Talker"])], 5, { ...compile, ...interfaces }, undefined, placed("Talker"))).lines).toEqual(["3 9 DONE"]);
    });

    it("waits for an inherited and for an overriding implementation, each as its own path says", async () => {
      const over = fnMember("ask-over", "Ask", PINS, { overrides: { classId: "Slow", memberId: "ask" } });
      const late = { ...over, id: "ask-late", overrides: { classId: "Quick", memberId: "ask" } };
      const docs = [
        talker("Slow", ["in d1 SLOW out"]), { name: "Heir", parent: "Slow", graph: { nodes: [], edges: [], members: [] } } as ClassDoc, talker("Hurried", ["in HURRIED near"], { parent: "Slow", member: over }),
        talker("Quick", ["in QUICK near"]), talker("Late", ["in d2 LATE out"], { parent: "Quick", member: late }),
      ];
      const run = await ticks([...docs, caller(["Heir", "Hurried", "Quick", "Late"])], 8, { ...compile, ...interfaces }, undefined, placed("Heir", "Hurried", "Quick", "Late"));
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["2 SLOW 7 HURRIED 3 QUICK 3", "4 LATE 7 DONE"]);
    });

    it("goes on at once with the defaults on an object that does not implement it", async () => {
      const docs = [talker("Talker", ["in d2 A out"]), { name: "Silent", parent: "Actor", graph: { nodes: [], edges: [], members: [] } } as ClassDoc];
      const run = await ticks([...docs, caller(["Silent"])], 4, { ...compile, ...interfaces }, undefined, placed("Silent", "Talker"));
      expect(run.lines).toEqual(["1 0 DONE"]);
    });

    it("makes what it is called from wait too: a function, a method of another interface object, and a loop", async () => {
      const relay = ask("call"), find = node("find", "actor.getOfClass", { "default:classId": "Talker" });
      const docs = [talker("Talker", ["in d2 A out"]), talker("Relay", ["in B call C out"], { nodes: [relay, find], edges: [wire("find", "out", "call", "target"), link(relay, "Value", { ...fnGraph(ASK).output, id: "out" }, "Value")] })];
      const work = fnMember("work", "Work"), fn = fnGraph(work), inner = ask("inner"), seek = node("seek", "actor.getOfClass", { "default:classId": "Relay" });
      const body = flowGraph(["work-in loop2 loop2", "loop2:loopBody inner D"].map((line) => line.replace(" loop2 loop2", " loop2")).concat("loop2:completed work-out"), [fn.input, fn.output, inner, seek], [wire("seek", "out", "inner", "target")]);
      const main: ClassDoc = { name: "Main", parent: "Actor", graph: { ...flowGraph(["begin d1 run DONE"], [node("begin", "flow.event.beginPlay"), callFn("run", work, "Main")]), members: [work], functionGraphs: { work: body } } };
      const run = await ticks([...docs, main], 8, { ...compile, ...interfaces }, undefined, placed("Talker", "Relay"));
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["1 B", "3 A C D B", "5 A C D DONE"]);
    });

    it.each([
      ["fails at once", ["in A fail"], ["1 A 0 DONE"]],
      ["fails after its wait", ["in d2 A fail"], ["3 A 0 DONE"]],
      ["fails beside its Output node", ["in seq", "seq:0 d2 A fail", "seq:1 out"], ["1 7 DONE", "3 A"]],
      ["fails before its Output node, while another output waits", ["in seq", "seq:0 d1 A fail", "seq:1 d3 B"], ["2 A", "4 B 0 DONE"]],
    ])("goes on with the defaults after a method that %s, which is reported once, as after a Call of it", async (_how, lines, expected) => {
      const fail = node("fail", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("broken");' });
      for (const by of ["Call Interface", "Call"]) {
        const docs = [talker("Talker", lines, { nodes: [fail] }), caller(["Talker"], {}, by === "Call")];
        const run = await ticks(docs, 6, { ...compile, ...interfaces }, undefined, placed("Talker"));
        expect([by, run.lines, run.problems]).toEqual([by, expected, ["broken"]]);
        expect(run.held).toBe(0);
      }
    });

    it.each([
      ["walks itself", "Talker"],
      ["waits for another actor's walk", "Walker"],
    ])("goes on with the defaults when the object it called is destroyed while it %s with Move to, as after a Call", async (_how, who) => {
      await initNavigation();
      const ground = await generateNavMesh({ positions: [-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000], indices: [0, 3, 2, 0, 2, 1] });
      // Four metres, which takes longer than the run.
      const move = node("move", "navigation.moveTo", { "default:destination": { x: 400, y: 0, z: 400 } }), walker = node("walker", "actor.getOfClass", { "default:classId": who });
      const docs = [talker("Talker", ["in A move", "move:onFinished B out"], { nodes: [move, walker], edges: [wire("walker", "out", "move", "target")] }), { name: "Walker", parent: "Actor", graph: { nodes: [], edges: [], members: [] } } as ClassDoc];
      const actors = ["Main", "Talker", "Walker"].map((classId) => createActor(classId, classId, { classId, ...(classId === who ? { components: [{ id: "nav", classId: "NavAgentComponent", properties: {} }] } : {}) }));
      for (const by of ["Call Interface", "Call"]) {
        const run = await ticks([...docs, caller(["Talker"], {}, by === "Call")], 6, { ...compile, ...interfaces }, async (tick, runtime) => {
          if (tick === 1) await runtime.loadNavMesh(ground);
          if (tick === 3) runtime.getWorld().destroyActor("Talker");
        }, { actors });
        expect([by, run.lines[0], run.lines.slice(1).join(), run.problems, run.held]).toEqual([by, "1 A", expect.stringMatching(/^[34] 0 DONE$/), [], 0]);
      }
    });

    it("ends with a caller that is destroyed, and goes on when the object it called is", async () => {
      const gone = (who: string) => async () => {
        const run = await ticks([talker("Talker", ["in A d3 B out"]), caller(["Talker"])], 6, { ...compile, ...interfaces }, (tick, runtime) => {
          if (tick === 3) runtime.getWorld().destroyActor(who);
        }, placed("Talker"));
        expect(run.problems).toEqual([]);
        return run.lines;
      };
      expect(await gone("Main")()).toEqual(["1 A", "4 B"]);
      const lines = await gone("Talker")();
      expect(lines[0]).toBe("1 A");
      expect(lines.slice(1).join(" ")).toMatch(/^\d 0 DONE$/);
    });
  });

  it("waits for an implementation that is not compiled with it, from its saved header", async () => {
    const doc = talker("Talker", ["in d2 A out"]);
    // A closed Class's header says which of its functions wait, and holds no graph.
    const header = { nodes: [], edges: [], members: doc.graph.members!.map((member) => member.kind === "function" ? { ...member, async: true } : member) } as SerializedGraph;
    const run = await ticks([caller(["Talker"])], 5, { ...interfaces, spawnClassGraphs: { Talker: header } }, undefined, { ...placed("Talker"), scripts: compileDocs([doc], interfaces) });
    expect(run.lines).toEqual(["3 A 7 DONE"]);
  });

  it("keeps the caller plain code while no implementation waits", () => {
    const source = (lines: string[]) => compileDocs([talker("Talker", lines), caller(["Talker"])], interfaces).find((script) => script.classId === "Main")!.source;
    expect(source(["in d2 A out"])).toContain("(yield ctx.callInterface(");
    expect(source(["in A out"])).not.toContain("yield ctx.callInterface(");
  });

  describe("with Code", () => {
    const catalog = codeInterfaceCatalog([{ path: "assets/Talks.scriptinterface.hasset", header: { guid: TALKS.guid, type: "ScriptInterface", name: "Talks", payload: TALKS as unknown as Record<string, unknown> } }]);
    const compileCode = async (sources: Record<string, [parent: string, body: string]>) => {
      const names = Object.keys(sources);
      const result = await compileCodeDocumentsWith(await loadCodeTools(), names.map((name) => ({ path: `assets/${name}.code.hasset`, parentClassId: sources[name]![0], content: {
        source: `export default class ${name} extends ${sources[name]![0]}${sources[name]![0] === "Actor" ? " implements Talks" : ""} {\n${sources[name]![1]}\n}\n` } })), {
        parentOf: (id: string) => sources[id]?.[0] ?? null, codeClassIds: new Set(names), interfaceMembers: [TALKS],
        parentCatalog: { codeClasses: new Map(names.map((name) => [name, [{ classId: name, path: `assets/${name}.code.hasset` }]])), graphClasses: new Set(["Talker", "Plain"]), interfaces: catalog },
      } as never);
      expect(result.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
      return result.bundles;
    };

    /** What `start` gives, and the rejections nobody handled that a host tells of. */
    const untold = async <T>(start: () => Promise<T>): Promise<{ run: T; told: string[] }> => {
      const told: string[] = [], record = (reason: unknown) => { if (tellsRejection({ reason, preventDefault: () => undefined })) told.push(String(reason)); };
      process.on("unhandledRejection", record);
      try {
        const run = await start();
        // Node tells of a rejection that nobody handles once the microtasks are done.
        await new Promise((resolve) => setImmediate(resolve));
        return { run, told };
      } finally { process.off("unhandledRejection", record); }
    };

    it("waits for an async method and for one that overrides it, and not for a plain one", async () => {
      const scripts = await compileCode({
        Slow: ["Actor", '  async ask(far: boolean): Promise<number> { await Engine.Timers.delay(0.15); this.ctx.log("log", "Kit", "SLOW"); return 5; }'],
        Quick: ["Actor", '  ask(far: boolean): number { this.ctx.log("log", "Kit", "QUICK"); return 6; }'],
        Late: ["Quick", '  override async ask(far: boolean): Promise<any> { await Engine.Timers.delay(0.15); this.ctx.log("log", "Kit", "LATE"); return 8; }'],
      });
      const run = await ticks([caller(["Quick", "Slow", "Late"])], 8, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { ...placed("Quick", "Slow", "Late"), scripts });
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["1 QUICK 6", "3 SLOW 5", "5 LATE 8 DONE"]);
    });

    it("waits for an async method that is the interface's only implementation", async () => {
      const scripts = await compileCode({ Slow: ["Actor", '  async ask(far: boolean): Promise<number> { await Engine.Timers.delay(0.15); this.ctx.log("log", "Kit", "SLOW"); return 5; }'] });
      const run = await ticks([caller(["Slow"])], 4, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { ...placed("Slow"), scripts });
      expect([run.lines, run.problems]).toEqual([["3 SLOW 5 DONE"], []]);
    });

    it("ends as after a Call when an async method fails, which is reported once, and reads what it gives when it is destroyed", async () => {
      const scripts = await compileCode({
        Broken: ["Actor", '  async ask(far: boolean): Promise<number> { await Engine.Timers.delay(0.15); this.ctx.log("log", "Kit", "LATE"); throw new Error("broken code"); }'],
      });
      const outcome = async (directly: boolean, destroy = false) => {
        const run = await ticks([caller(["Broken"], {}, directly)], 6, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, (tick, runtime) => { if (destroy && tick === 2) runtime.getWorld().destroyActor("Broken"); }, { ...placed("Broken"), scripts });
        return [run.lines, run.problems];
      };
      expect(await outcome(false)).toEqual([["3 LATE"], ["broken code"]]);
      expect(await outcome(false)).toEqual(await outcome(true));
      expect(await outcome(false, true)).toEqual(await outcome(true, true));
    });

    it("ends as after a Call when a plain Code method fails, which is reported once", async () => {
      const scripts = await compileCode({ Broken: ["Actor", '  ask(far: boolean): number { this.ctx.log("log", "Kit", "NOW"); throw new Error("broken code"); }'] });
      const outcome = async (directly: boolean) => {
        const run = await ticks([caller(["Broken"], {}, directly)], 4, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { ...placed("Broken"), scripts });
        return [run.lines, run.problems];
      };
      expect(await outcome(false)).toEqual(await outcome(true));
      expect(await outcome(false)).toEqual([["1 NOW 0 DONE"], ["broken code"]]);
    });

    it("ends a Code loop that awaits a graph function when another loop's call replaces the function's Retriggerable Delay", async () => {
      const docs = [talker("Talker", ["in wait out"], { nodes: [node("wait", "timers.retriggerableDelay", { "default:duration": 0.25 })] })];
      const loop = (name: string, start: number): [string, string] => ["Actor", `  ask(far: boolean): number { return 0; }
  override async beginPlay() {
    await Engine.Timers.delay(${start});
    for (let round = 0; round < 60; round++) { this.ctx.log("log", "Kit", "${name}"); await (Engine.Actor.getActorOfClass(Talker) as any).ask(false); }
  }`];
      const scripts = await compileCode({ First: loop("A", 0.05), Second: loop("B", 0.15) });
      const run = await ticks(docs, 9, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { actors: ["Talker", "First", "Second"].map((classId) => createActor(classId, classId, { classId })), scripts });
      expect([run.lines, run.problems]).toEqual([["1 A", "2 B", "5 B", "8 B"], []]);
    });

    it.each([
      // A tween that is replaced runs Completed: the method goes on, in the next tick.
      ["lets a graph function that Code called without await go on when a later call replaces its tween", node("wait", "tween.float", { "default:duration": 0.05 }), ["1 A A goes on", "2 B B"]],
      ["ends a graph function that Code called without await quietly when a later call replaces its Retriggerable Delay", node("wait", "timers.retriggerableDelay", { "default:duration": 0.05 }), ["1 A A goes on", "2 B"]],
    ] as const)("%s", async (_title, waits, expected) => {
      const LEVEL = { id: "level", kind: "variable", name: "Level", typeId: "float", defaultValue: 0 } as GraphClassMember;
      const tween = waits.type === "tween.float", level = getVar("wait-level", LEVEL, "Talker");
      const docs = [talker("Talker", [tween ? "in A wait:Completed B out" : "in A wait B out"], { nodes: [waits, ...(tween ? [level] : [])], edges: tween ? [link(level, "Level", waits, "Target")] : [], members: [LEVEL] })];
      const scripts = await compileCode({ Main: ["Actor", `  ask(far: boolean): number { return 0; }
  override async beginPlay() {
    await Engine.Timers.delay(0.01);
    const other = Engine.Actor.getActorOfClass(Talker) as any;
    other.ask(false); other.ask(false); this.ctx.log("log", "Kit", "goes on");
  }`] });
      const { run, told } = await untold(() => ticks(docs, 8, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { ...placed("Talker"), scripts }));
      expect([run.lines, run.problems, told]).toEqual([expected, [], []]);
    });

    it("tells of an endless loop after the wait of a graph function that Code called without await", async () => {
      const docs = [talker("Talker", ["in A d1 while", "while:loopBody once"], { nodes: [node("while", "flow.whileLoop", { "default:condition": true }), node("once", "flow.doOnce")] })];
      const scripts = await compileCode({ Main: ["Actor", `  ask(far: boolean): number { return 0; }
  override async beginPlay() { await Engine.Timers.delay(0.01); (Engine.Actor.getActorOfClass(Talker) as any).ask(false); this.ctx.log("log", "Kit", "goes on"); }`] });
      const { run, told } = await untold(() => ticks(docs, 4, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { ...placed("Talker"), scripts }));
      expect([run.lines, [...run.problems, ...told].map((entry) => entry.replace(/^Error: /, ""))]).toEqual([["1 A goes on"], [expect.stringContaining("nfinite loop")]]);
    });

    it("gives Code a Promise of the outputs of a method that waits, and the outputs of one that does not", async () => {
      const docs = [talker("Talker", ["in d2 A out"]), talker("Plain", ["in B out"])];
      const scripts = await compileCode({ Main: ["Actor", `  ask(far: boolean): number { return 0; }
  override async beginPlay() {
    await Engine.Timers.delay(0.05);
    const talker = Engine.Actor.getActorOfClass(Talker), plain = Engine.Actor.getActorOfClass(Plain);
    const now: any = Engine.Interfaces.call(plain, Talks, "ask", false), later: any = Engine.Interfaces.call(talker, Talks, "ask", false);
    this.ctx.log("log", "Kit", String(now) + " " + (later instanceof Promise));
    this.ctx.log("log", "Kit", String(await later));
  }`] });
      const run = await ticks(docs, 5, { ...interfaces, codeClasses: codeGraphCompileClasses(scripts) }, undefined, { ...placed("Talker", "Plain"), scripts });
      expect(run.problems).toEqual([]);
      expect(run.lines).toEqual(["1 B 7 true", "3 A 7"]);
    });
  });

  describe("in the editor", () => {
    const slow = talker("Talker", ["in d2 A out"]), plain = talker("Talker", ["in A out"]);
    const latent = (doc: ClassDoc) => (hydrateSerializedGraphForEditor(caller(["Talker"]).graph, undefined, { classId: "Main", otherClassGraphs: { Talker: doc.graph }, ...interfaces } as never)
      .nodes.find((entry) => entry.id === "call0")!.data as { __latent?: boolean }).__latent === true;

    it("shows the clock on a call whose method waits somewhere, on the canvas and in Add Node", () => {
      expect([latent(slow), latent(plain)]).toEqual([true, false]);
      const row = (doc: ClassDoc) => callInterfacePaletteNodes(defaultNodeRegistry(), { classId: "Main", otherClassGraphs: { Talker: doc.graph }, ...interfaces } as never)[0]!.latent === true;
      expect([row(slow), row(plain)]).toEqual([true, false]);
    });

    it("reports one in a Pure function, which cannot wait", () => {
      const pure = fnMember("sum", "Sum", [{ id: "r", name: "R", typeId: "int", direction: "out" }], { pure: true }), fn = fnGraph(pure), call = ask("call", { implicitSelf: true });
      const doc = (): ClassDoc => ({ name: "Main", parent: "Actor", graph: { nodes: [], edges: [], members: [pure], functionGraphs: { sum: { nodes: [fn.input, call, fn.output], edges: [exec(fn.input, call), ...chain(call, fn.output)] } } } });
      const found = (other: ClassDoc) => errors(validateDoc(doc(), [doc(), other], interfaces as never)).filter((message) => message.startsWith("function.pure_latent"));
      expect(found(slow)).toHaveLength(1);
      expect(found(plain)).toEqual([]);
    });
  });
});
