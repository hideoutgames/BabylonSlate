/**
 * Timers in Code: an Engine function whose node takes an Event takes a JavaScript function, which runs later as a call
 * on the object that passed it. Each run case plays a Code class and the equivalent graph Class (Set Timer by Event
 * wired to a Custom Event that Logs, the handle kept in a variable and read by the handle nodes) on the same ticks,
 * and compares what both observe.
 */
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { compileGraph, ENGINE_TIMER_HANDLE_STRUCT_ID, type GraphEdge, type GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { codeNodeApi } from "./code-api";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { docsCodeBlock } from "../testing/code-docs-examples";

type CodeDoc = { name: string; parent: string; source: string };

async function compile(docs: readonly CodeDoc[]) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })),
    { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
}

async function compiled(docs: readonly CodeDoc[]): Promise<ScriptBundleEntry[]> {
  const { bundles, diagnostics } = await compile(docs);
  expect(diagnostics).toEqual([]);
  return bundles;
}

const registry = createDefaultNodeRegistry();

function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}

function wire(sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string): GraphEdge {
  return { id: `${sourceNodeId}.${sourcePinId}>${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

const TIMER_VARIABLE = { variableName: "Timer", typeId: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID, implicitSelf: true };

/**
 * A graph Clock: Begin Play sets Ping's timer (`time`, `looping`, `firstDelay`) and keeps its handle in Timer; Ping
 * logs "ping"; Restart sets Ping's timer again (0.5 s, looping); Pause, Unpause and Clear act on Timer; Report logs
 * whether it exists, is active and is paused, then its remaining and elapsed time.
 */
function graphClock(time: number, looping: boolean, firstDelay: number): ScriptBundleEntry {
  const nodes: GraphNode[] = [
    node("begin", "flow.event.beginPlay"),
    node("set", "timers.setTimerByEvent", { "default:time": time, "default:looping": looping, "default:firstDelay": firstDelay }),
    node("keep", "variables.set", TIMER_VARIABLE),
    node("ping", "flow.event.custom", { name: "Ping", pins: [] }),
    node("pingLog", "debug.log", { category: "Code", "default:message": "ping" }),
    node("restart", "flow.event.custom", { name: "Restart", pins: [] }),
    node("reset", "timers.setTimerByEvent", { "default:time": 0.5, "default:looping": true }),
    node("rekeep", "variables.set", TIMER_VARIABLE),
  ];
  const edges: GraphEdge[] = [
    wire("begin", "execOut", "set", "execIn"), wire("ping", "OutputDelegate", "set", "event"),
    wire("set", "execOut", "keep", "execIn"), wire("set", "handle", "keep", "value"),
    wire("ping", "execOut", "pingLog", "execIn"),
    wire("restart", "execOut", "reset", "execIn"), wire("ping", "OutputDelegate", "reset", "event"),
    wire("reset", "execOut", "rekeep", "execIn"), wire("reset", "handle", "rekeep", "value"),
  ];
  for (const [event, typeId] of [["Pause", "timers.pauseTimer"], ["Unpause", "timers.unpauseTimer"], ["Clear", "timers.clearTimer"]] as const) {
    nodes.push(node(event, "flow.event.custom", { name: event, pins: [] }), node(`${event}Get`, "variables.get", TIMER_VARIABLE), node(`${event}Do`, typeId));
    edges.push(wire(event, "execOut", `${event}Do`, "execIn"), wire(`${event}Get`, "value", `${event}Do`, "handle"));
  }
  nodes.push(node("report", "flow.event.custom", { name: "Report", pins: [] }));
  let previous = "report";
  for (const [read, output] of [["timers.timerExists", "exists"], ["timers.isTimerActive", "active"], ["timers.isTimerPaused", "paused"],
    ["timers.timerRemaining", "seconds"], ["timers.timerElapsed", "seconds"]] as const) {
    const id = read.slice("timers.".length);
    nodes.push(node(`${id}Get`, "variables.get", TIMER_VARIABLE), node(id, read), node(`${id}Log`, "debug.log", { category: "Code" }));
    edges.push(wire(previous, "execOut", `${id}Log`, "execIn"), wire(`${id}Get`, "value", id, "handle"), wire(id, output, `${id}Log`, "message"));
    previous = `${id}Log`;
  }
  const result = compileGraph({ id: "GraphClock", kind: "event", nodes, edges }, { assetGuid: "graph:GraphClock", registry, className: "GraphClock" });
  return {
    assetGuid: "graph:GraphClock", classId: "GraphClock", parentClassId: "Actor", source: result.source, anchors: result.anchors, entryPoints: result.entryPoints,
    variables: [{ name: "Timer", type: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID, defaultValue: { Id: 0 } }],
  } as ScriptBundleEntry;
}

/** The Code Clock: what `graphClock` does, with the timer's event a method passed as a function. */
function codeClock(time: number, looping: boolean, firstDelay: number): CodeDoc {
  return { name: "CodeClock", parent: "Actor", source: `export default class CodeClock extends Actor {
  timer: TimerHandle = { Id: 0 };
  override beginPlay() {
    this.timer = Engine.Timers.setTimerByEvent(this.ping, ${time}, ${looping}, ${firstDelay});
  }
  ping() {
    this.log("ping");
  }
  restart() {
    this.timer = Engine.Timers.setTimerByEvent(this.ping, 0.5, true);
  }
  pause() {
    Engine.Timers.pauseTimerByHandle(this.timer);
  }
  unpause() {
    Engine.Timers.unpauseTimerByHandle(this.timer);
  }
  clear() {
    Engine.Timers.clearTimerByHandle(this.timer);
  }
  report() {
    this.log(Engine.Timers.doesTimerExistByHandle(this.timer));
    this.log(Engine.Timers.isTimerActiveByHandle(this.timer));
    this.log(Engine.Timers.isTimerPausedByHandle(this.timer));
    this.log(Engine.Timers.getTimerRemainingTimeByHandle(this.timer));
    this.log(Engine.Timers.getTimerElapsedTimeByHandle(this.timer));
  }
}
` };
}

interface Session {
  runtime: RuntimeDriver;
  /** Each Code-category line, with the tick it arrived in (0: while spawning). */
  lines: () => string[];
  errors: () => string[];
  tick: () => Promise<void>;
  ticks: () => number;
}

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

async function session(scripts: ScriptBundleEntry[]): Promise<Session> {
  const commands: Array<{ command: CommandMessage; tick: number }> = [];
  let tick = 0;
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.25, onCommand: (command) => commands.push({ command, tick }),
    playSceneGuid: "scene", playScene: createDefaultScene(),
  });
  await runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    lines: () => commands.flatMap(({ command, tick: at }) => command.type === "log" && command.category === "Code" ? [`${at} ${command.message}`] : []),
    errors: () => commands.flatMap(({ command }) => command.type === "diagnostic" ? [command.message] : []),
    tick: async () => { tick++; runtime.tick(); await settle(); },
    ticks: () => tick,
  };
}

/** The session's script host: a graph's custom event and a Code method are run as a Call would. */
function host(runtime: RuntimeDriver) {
  return (runtime as unknown as { scriptHost: {
    createContext(self: unknown, dt: number, tick: number): { invokeCustomEvent(target: unknown, name: string, args: Record<string, unknown>): void };
    invokeEngineFunction(self: unknown, name: string, args: Record<string, unknown>): unknown;
  } }).scriptHost;
}

/** Runs `name` on the clock: the graph's custom event, or the Code class's method of that name. */
function act(runtime: RuntimeDriver, clock: Actor, name: string): void {
  const scripts = host(runtime);
  if (clock.classId === "GraphClock") scripts.createContext(clock, 0, 0).invokeCustomEvent(clock, name, {});
  else scripts.invokeEngineFunction(clock, name, {});
}

/** Plays one clock for `ticks` ticks of 0.25 s, running `plan[tick]` (after that tick) on it; returns what it logged. */
async function play(scripts: ScriptBundleEntry[], classId: string, ticks: number, plan: Readonly<Record<number, readonly string[]>> = {}) {
  const run = await session(scripts);
  try {
    const clock = run.runtime.spawnScriptedActor({ classId })!;
    for (const name of plan[0] ?? []) act(run.runtime, clock, name);
    for (let index = 1; index <= ticks; index++) {
      await run.tick();
      for (const name of plan[index] ?? []) act(run.runtime, clock, name);
    }
    return { lines: run.lines(), errors: run.errors() };
  } finally {
    run.runtime.stop();
  }
}

/** Plays the graph Clock and the Code Clock with the same timer and plan; both must observe the same. */
async function parity(time: number, looping: boolean, firstDelay: number, ticks: number, plan: Readonly<Record<number, readonly string[]>>) {
  const graph = await play([graphClock(time, looping, firstDelay)], "GraphClock", ticks, plan);
  const code = await play(await compiled([codeClock(time, looping, firstDelay)]), "CodeClock", ticks, Object.fromEntries(
    Object.entries(plan).map(([tick, names]) => [tick, names.map((name) => name.charAt(0).toUpperCase() + name.slice(1))])));
  expect(code.errors).toEqual([]);
  expect(graph.errors).toEqual([]);
  expect(code.lines).toEqual(graph.lines);
  return code.lines;
}

describe("timers from Code", () => {
  it("fire a looping timer with a first delay on the graph's ticks, and read, pause, unpause and clear it by its handle as the graph does", async () => {
    const lines = await parity(0.5, true, 0.25, 12, { 0: ["Report"], 1: ["Report"], 4: ["Pause", "Report"], 6: ["Unpause", "Report"], 9: ["Clear", "Report"] });
    expect(lines).toEqual([
      "0 true", "0 true", "0 false", "0 0.75", "0 0",
      "1 true", "1 true", "1 false", "1 0.5", "1 0.25",
      "3 ping",
      "4 true", "4 false", "4 true", "4 0.25", "4 0.25",
      "6 true", "6 true", "6 false", "6 0.25", "6 0.25",
      "7 ping",
      "9 ping",
      "9 false", "9 false", "9 false", "9 -1", "9 -1",
    ]);
  });

  it("fire a one-shot timer once, after which its handle names no timer, as the graph's", async () => {
    const lines = await parity(0.5, false, 0.25, 6, { 2: ["Report"], 3: ["Report"] });
    expect(lines).toEqual([
      "2 true", "2 true", "2 false", "2 0.25", "2 0.5",
      "3 ping",
      "3 false", "3 false", "3 false", "3 -1", "3 -1",
    ]);
  });

  it("restart the timer when the same function is passed again, as setting the graph event's timer again does", async () => {
    const lines = await parity(0.5, true, 0, 6, { 1: ["Restart"], 3: ["Report"] });
    // Restarted at 0.25 s: it fires at 0.75 s and 1.25 s, not at 0.5 s; the first handle's timer is gone.
    expect(lines).toEqual(["3 ping", "3 true", "3 true", "3 false", "3 0.5", "3 0", "5 ping"]);
  });

  it("run an arrow function as a call on the object: this.ctx, a Self default and await work, a closed-over local is kept", async () => {
    const run = await session(await compiled([{ name: "Waiter", parent: "Actor", source: `export default class Waiter extends Actor {
  override beginPlay() {
    let count = 0;
    Engine.Timers.setTimerByEvent(async () => {
      count += 1;
      this.log("fired", count, this.ctx.self === this.self, Engine.Transform.getActorLocation().x);
      await Engine.Timers.delayOneTick();
      this.log("after await", count, Engine.Transform.getActorLocation().x);
    }, 0.5, true);
  }
}
` }]));
    try {
      const waiter = run.runtime.spawnScriptedActor({ classId: "Waiter", transform: { position: { x: 3, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })!;
      expect(waiter).not.toBeNull();
      for (let index = 0; index < 4; index++) await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.lines()).toEqual(["2 fired 1 true 3", "3 after await 1 3", "4 fired 2 true 3"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("give two arrow functions two timers, and one stored function one timer", async () => {
    const run = await session(await compiled([{ name: "Twice", parent: "Actor", source: `export default class Twice extends Actor {
  override beginPlay() {
    const first = Engine.Timers.setTimerByEvent(() => this.log("arrow"), 0.5);
    const second = Engine.Timers.setTimerByEvent(() => this.log("arrow"), 0.5);
    const stored = () => this.log("stored");
    const third = Engine.Timers.setTimerByEvent(stored, 0.5);
    const fourth = Engine.Timers.setTimerByEvent(stored, 0.5);
    this.log(first.Id !== second.Id, Engine.Timers.doesTimerExistByHandle(first), Engine.Timers.doesTimerExistByHandle(third), Engine.Timers.doesTimerExistByHandle(fourth));
  }
}
` }]));
    try {
      run.runtime.spawnScriptedActor({ classId: "Twice" });
      for (let index = 0; index < 2; index++) await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.lines()).toEqual(["0 true true false true", "2 arrow", "2 arrow", "2 stored"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("run nothing and report nothing when the object is destroyed before the timer fires, as for a graph", async () => {
    for (const [scripts, classId] of [[[graphClock(0.5, true, 0)], "GraphClock"], [await compiled([codeClock(0.5, true, 0)]), "CodeClock"]] as const) {
      const run = await session([...scripts]);
      try {
        const clock = run.runtime.spawnScriptedActor({ classId })!;
        await run.tick();
        run.runtime.getWorld().destroyActor(clock.guid);
        for (let index = 0; index < 4; index++) await run.tick();
        expect(run.lines(), classId).toEqual([]);
        expect(run.errors(), classId).toEqual([]);
      } finally {
        run.runtime.stop();
      }
    }
  });

  it("drop a Code timer when the scripts reload, as Global Event bindings are, while a graph's timer keeps firing", async () => {
    const scripts = [graphClock(0.5, true, 0), ...await compiled([codeClock(0.5, true, 0)])];
    const run = await session(scripts);
    try {
      run.runtime.spawnScriptedActor({ classId: "GraphClock" });
      run.runtime.spawnScriptedActor({ classId: "CodeClock" });
      await run.tick();
      // A reload is a load that changes a module; loading unchanged scripts again leaves running Code alone.
      await run.runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-"), source: `${script.source}\n// edited` })));
      for (let index = 0; index < 3; index++) await run.tick();
      expect(run.errors()).toEqual([]);
      // The graph's ping at 0.5 s and 1 s; the Code timer was set by the classes the reload replaced.
      expect(run.lines()).toEqual(["2 ping", "4 ping"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("keep a Code timer, a private field and a waiting async method when a load only adds a class", async () => {
    const keeper = await compiled([{ name: "Keeper", parent: "Actor", source: `export default class Keeper extends Actor {
  _count = 0;
  override async beginPlay() {
    this._count = 5;
    Engine.Timers.setTimerByEvent(this.ping, 0.5, true);
    await Engine.Timers.delay(0.75);
    this.log("resumed", this._count, this.ctx.self === this.self);
  }
  ping() {
    this._count += 1;
    this.log("ping", this._count);
  }
}
` }]);
    const run = await session(keeper);
    try {
      run.runtime.spawnScriptedActor({ classId: "Keeper" });
      await run.tick();
      // A class loaded on demand during Play: nothing the session already runs changed.
      await run.runtime.loadScripts([graphClock(0.5, true, 0)]);
      for (let index = 0; index < 3; index++) await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.lines()).toEqual(["2 ping 6", "3 resumed 6 true", "4 ping 7"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("refuse a function where an Event is passed by a class with no object, naming the function and the class", async () => {
    for (const parent of ["FunctionLibrary", "DebugCommand"]) {
      const { diagnostics } = await compile([{ name: "NoObject", parent, source: `export default class NoObject extends ${parent} {
  ${parent === "DebugCommand" ? "override run()" : "start()"} {
    Engine.Timers.setTimerByEvent(() => this.log("never"), 1);
  }
}
` }]);
      expect(diagnostics.map((entry) => [entry.code, entry.message, entry.bodyLine]), parent).toEqual([
        ["code.engine_event_no_object", `Line 3: Engine.Timers.setTimerByEvent runs the function you pass on this class's object, and a ${parent === "DebugCommand" ? "Debug Command" : "Function Library"} has none.`, 3],
      ]);
    }
    // Reached through Engine as a value, the call is refused when it runs, naming the function and the class.
    const { bundles, diagnostics } = await compile([{ name: "Cheat", parent: "DebugCommand", source: `export default class Cheat extends DebugCommand {
  override run() {
    const engine: any = Engine;
    engine.Timers.setTimerByEvent(() => this.log("never"), 1);
  }
}
` }]);
    expect(diagnostics.filter((entry) => entry.severity !== "warning")).toEqual([]);
    const run = await session(bundles);
    try {
      (host(run.runtime) as unknown as { invokeCommand(classId: string, args: Record<string, unknown>): unknown }).invokeCommand("Cheat", {});
      for (let index = 0; index < 5; index++) await run.tick();
      expect(run.lines()).toEqual([]);
      expect(run.errors()).toEqual(["Engine.Timers.setTimerByEvent: only a class with an object can pass a function as an Event, and Cheat has none."]);
    } finally {
      run.runtime.stop();
    }
  });

  it("refuse a value that is not a function where an Event is passed", async () => {
    const { diagnostics } = await compile([{ name: "Wrong", parent: "Actor", source: `export default class Wrong extends Actor {
  override beginPlay() {
    Engine.Timers.setTimerByEvent("ping", 1);
  }
}
` }]);
    expect(diagnostics.map((entry) => [entry.code, entry.message, entry.bodyLine])).toEqual([
      ["code.engine_event_function", "Line 3: Engine.Timers.setTimerByEvent takes a function as its event: pass a method (this.ping) or an arrow function (() => this.ping()).", 3],
    ]);
  });

  it("make every node that takes an Event a function that takes a JavaScript function, except the Event Dispatcher nodes", () => {
    const api = codeNodeApi();
    const takesEvent = (id: string) => (registry.get(id)?.pins({}) ?? []).some((pin) => pin.direction === "in" && pin.type.kind === "delegate");
    expect(api.functions.filter((fn) => takesEvent(fn.id)).map((fn) => [fn.id, fn.params.map((param) => param.type)])).toEqual([
      ["timers.setTimerByEvent", ["Event", "Float", "Bool", "Float"]],
    ]);
    const excluded = api.excluded.filter((entry) => registry.get(entry.id) && takesEvent(entry.id));
    for (const entry of excluded) expect(registry.get(entry.id)!.category, entry.id).toBe("eventDispatchers");
    expect(api.excluded.filter((entry) => /delegate/i.test(entry.reason))).toEqual([]);
  });

  it("runs the Timers example of the Classes in Code page as it says", async () => {
    const example = docsCodeBlock("scripting/code.md › Timers › 1");
    const run = await session(await compiled([{ name: "Blinker", parent: "Actor", source: example }]));
    try {
      run.runtime.spawnScriptedActor({ classId: "Blinker" });
      for (let index = 0; index < 12; index++) await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.lines()).toEqual(["2 blink 1", "4 blink 2", "6 blink 3", "6 done"]);
    } finally {
      run.runtime.stop();
    }
  });
});
