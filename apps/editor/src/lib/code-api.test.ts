import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneSettings, createMeshComponent } from "@haptic/core";
import { EngineObject } from "@haptic/object-model";
import { CODE_API_OUTSIDE_CALL, createInProcessRuntime, ScriptHost, type RuntimeDriver, type ScriptHostServices } from "@haptic/runtime";
import { compileGraph, NodeRegistry, pinFieldName, type GraphEdge, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { codeNodeApi, codeNodeApiBuildMs } from "./code-api";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith, type CodeCompileOptions } from "../services/code-compiler";
import { trustGateFindings } from "../services/trust-gate";

async function compile(name: string, source: string) {
  const tools = await loadCodeTools();
  return compileCodeDocumentsWith(tools, [{
    path: `assets/${name}.code.hasset`,
    parentClassId: "Actor",
    content: { source, tickEnabled: true, tickInterval: 0, defaults: {} },
  }], { parentOf: () => "Actor", codeClassIds: new Set([name]) });
}

async function session(scripts: ScriptBundleEntry[]): Promise<{ runtime: RuntimeDriver; logs: () => string[]; commands: CommandMessage[] }> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "code-scene", playScene: createDefaultScene(),
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
  return { runtime, logs, commands };
}

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

async function ticks(runtime: RuntimeDriver, count: number) {
  for (let index = 0; index < count; index++) {
    runtime.tick();
    await settle();
  }
}

/** The node functions a compiled module carries, by the comment above each. */
function included(source: string): string[] {
  return [...source.matchAll(/^\/\* Engine\.(\S+) \*\/$/gm)].map((match) => match[1]!);
}

describe("the node API in a Code class", () => {
  it("calls Engine functions and Math additions in a method, carrying only the functions it names", async () => {
    const { bundles, diagnostics } = await compile("Mover", `export default class Mover extends Actor {
  override beginPlay() {
    Engine.Transform.setActorLocation(this.self, { x: 1, y: 2, z: 3 });
    const at = Engine.Transform.getActorLocation();
    this.log(at.x, at.y, at.z, Math.lerp(0, 10, 0.25), Math.PI.toFixed(4), Math.floor(2.7), Math.max(1, 2));
  }
}`);
    expect(diagnostics).toEqual([]);
    expect(included(bundles[0]!.source)).toEqual(["Transform.getActorLocation", "Transform.setActorLocation", "Math.lerp"]);
    expect(bundles[0]!.source).not.toContain("Engine.Transform.getActorRotation");
    const { runtime, logs } = await session(bundles);
    try {
      const mover = runtime.spawnScriptedActor({ classId: "Mover" })!;
      // getActorLocation() left its Target out, so it read Self, as the unwired pin does.
      expect(logs()).toEqual(["1 2 3 2.5 3.1416 2 2"]);
      expect(mover.transform.position).toMatchObject({ x: 1, y: 2, z: 3 });
    } finally {
      runtime.stop();
    }
  });

  it("leaves a source that names no engine function as it compiles without the API", async () => {
    const source = `export default class Plain extends Actor {
  override beginPlay() { this.log(Math.floor(2.5), Math.PI > 3); }
}`;
    const { bundles } = await compile("Plain", source);
    const module = bundles[0]!.source;
    expect(module.split("\n")[0]).toBe("export function __define(Actor) {");
    expect(module).not.toContain("__hapticCodeApi");
    expect(bundles[0]!.anchors[0]!.line).toBe(2);
  });

  it("carries every function when the source uses Engine or Math as a value", async () => {
    const api = codeNodeApi();
    const { bundles, diagnostics } = await compile("Dynamic", `export default class Dynamic extends Actor {
  override beginPlay() {
    const ns = "Math";
    this.log(typeof Engine[ns].lerp, typeof Engine.Actor);
  }
}`);
    // It still compiles, with a warning at the first such use.
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.bodyColumn, entry.message])).toEqual([
      ["warning", "code.engine_value", 4, 21, "Line 4: Using Engine as a value includes every engine function in this class's compiled code."],
    ]);
    expect(included(bundles[0]!.source)).toHaveLength(api.functions.length);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Dynamic" });
      expect(logs()).toEqual(["function object"]);
    } finally {
      runtime.stop();
    }
  });

  it("lets the source's own top-level Engine and Math win", async () => {
    const { bundles, diagnostics } = await compile("Own", `const Engine = { Actor: { spin: () => "mine" } };
function Math() {}
export default class Own extends Actor {
  override beginPlay() { this.log(Engine.Actor.spin(), typeof Math); }
}`);
    expect(diagnostics).toEqual([]);
    expect(bundles[0]!.source).not.toContain("__hapticCodeApi");
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Own" });
      expect(logs()).toEqual(["mine function"]);
    } finally {
      runtime.stop();
    }
  });

  it("reports a name that is no engine function, and a waiting function called without await", async () => {
    const { bundles, diagnostics } = await compile("Wrong", `export default class Wrong extends Actor {
  override beginPlay() {
    Engine.Actor.flyAway(this.self);
    Engine.Timers.delay(1);
  }
}`);
    expect(bundles).toEqual([]);
    expect(diagnostics.map((entry) => [entry.code, entry.bodyLine, entry.message])).toEqual([
      ["code.engine_unknown", 3, "Line 3: Engine.Actor.flyAway is not an engine function."],
      ["code.engine_await", 4, "Line 4: Engine.Timers.delay waits: call it with await inside an async method."],
    ]);
  });
});

describe("waiting node functions", () => {
  const source = `export default class Waiter extends Actor {
  override async beginPlay() {
    this.log("start");
    await Engine.Timers.delay(0.03);
    Engine.Transform.setActorLocation(this.self, { x: 5, y: 0, z: 0 });
    this.log("after", Engine.Transform.getActorLocation(this.self).x, this.ctx.getFrameCount());
  }
}`;

  it("resume after the host advances time, with Engine and this.ctx still bound to the method's call", async () => {
    const { bundles, diagnostics } = await compile("Waiter", source);
    expect(diagnostics).toEqual([]);
    expect(bundles[0]!.entryPoints.find((point) => point.event === "onBeginPlay")?.isAsync).toBe(true);
    const { runtime, logs } = await session(bundles);
    try {
      const actor = runtime.spawnScriptedActor({ classId: "Waiter" })!;
      await ticks(runtime, 1);
      expect(logs()).toEqual(["start"]);
      await ticks(runtime, 2);
      expect(logs()).toEqual(["start", "after 5 2"]);
      expect(actor.transform.position.x).toBe(5);
    } finally {
      runtime.stop();
    }
  });

  it("end silently when their owner is destroyed while they wait, as a graph's Delay does", async () => {
    const { bundles } = await compile("Waiter", source);
    const { runtime, logs, commands } = await session(bundles);
    try {
      const actor = runtime.spawnScriptedActor({ classId: "Waiter" })!;
      await ticks(runtime, 1);
      runtime.getWorld().destroyActor(actor.guid);
      await ticks(runtime, 6);
      expect(logs()).toEqual(["start"]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally {
      runtime.stop();
    }
  });
});

describe("Math in Code", () => {
  it("keeps every JavaScript member and its behaviour for numbers, and adds the engine's", async () => {
    const { bundles, diagnostics } = await compile("Maths", `export default class Maths extends Actor {
  override beginPlay() {
    this.log(Math.PI === globalThis.Math.PI, Math.E === globalThis.Math.E, Math.max(1, 2), Math.min(4, 3), Math.floor(-1.5),
      Math.abs(-3), Math.round(-2.5), Math.sqrt(-4), Math.sign(-0.5), Math.exp(0), Math.ceil(1.2), Math.hypot(3, 4));
    this.log(Math.lerp(2, 4, 0.5), Math.clamp(5, 0, 3), Math.sinDegrees(90), Math.normalizeVector3({ x: 0, y: 3, z: 4 }).y,
      Math.add({ x: 1, y: 1 }, 2).y, Math.combineRotators({ pitch: 0, yaw: 10, roll: 0 }, { pitch: 0, yaw: 20, roll: 0 }).yaw.toFixed(3));
    // The engine's own Sqrt stays under Engine.Math: "math stays in the numbers".
    this.log(Engine.Math.sqrt(-4), Engine.Math.round(-2.5), Object.getPrototypeOf(Math) === globalThis.Math);
  }
}`);
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine])).toEqual([["warning", "code.engine_value", 8]]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Maths" });
      expect(logs()).toEqual([
        "true true 2 3 -2 3 -2 NaN -1 1 2 5",
        "3 3 1 0.6 3 30.000",
        "0 -2 true",
      ]);
    } finally {
      runtime.stop();
    }
  });
});

describe("compiled Code with the node API", () => {
  it("still names the line the user wrote in a runtime error", async () => {
    const { bundles } = await compile("Broken", `export default class Broken extends Actor {
  override beginPlay(): void {
    Engine.Transform.setActorLocation(this.self, { x: 1, y: 0, z: 0 });
    const value: { b?: { c: number } } = {};
    this.log(value.b!.c);
  }
}`);
    expect(bundles[0]!.source.split("\n")[0]).toMatch(/^var |^\/\* /);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts(bundles.map((bundle) => ({ ...bundle, assetGuid: "broken-guid" })));
    runtime.start();
    try {
      runtime.spawnScriptedActor({ classId: "Broken" });
      const diagnostic = commands.find((command): command is Extract<CommandMessage, { type: "diagnostic" }> => command.type === "diagnostic");
      expect(diagnostic).toMatchObject({ assetGuid: "assets/Broken.code.hasset", graphId: "code:assets/Broken.code.hasset", bodyLine: 5 });
    } finally {
      runtime.stop();
    }
  });

  it("refuses an engine function outside a call, as this.ctx does", async () => {
    const { bundles } = await compile("Leaky", `export default class Leaky extends Actor {
  override beginPlay() {
    Promise.resolve().then(() => {
      try { Engine.Transform.getActorLocation(this.self); } catch (error) { globalThis.__codeApiError = String(error); }
    });
  }
}`);
    const { runtime } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Leaky" });
      await settle();
      expect((globalThis as { __codeApiError?: string }).__codeApiError).toBe(`Error: ${CODE_API_OUTSIDE_CALL}`);
    } finally {
      runtime.stop();
      delete (globalThis as { __codeApiError?: string }).__codeApiError;
    }
  });

  it("records the trust kind of a trust-gated node it calls, for Workspace Trust", async () => {
    const { bundles } = await compile("Linker", `export default class Linker extends Actor {
  override beginPlay() { Engine.System.openUrl("https://example.com"); }
}`);
    expect(trustGateFindings(bundles, () => "Linker")).toEqual([
      { kind: "code", title: "Code", assets: ["Linker"] },
      { kind: "openUrl", title: "Open URL", assets: ["Linker"] },
    ]);
    const plain = await compile("Quiet", `export default class Quiet extends Actor {
  override beginPlay() { Engine.Transform.getActorLocation(this.self); }
}`);
    expect(trustGateFindings(plain.bundles, () => "Quiet")).toEqual([{ kind: "code", title: "Code", assets: ["Quiet"] }]);
  });

  it("builds the node API once, quickly", () => {
    codeNodeApi();
    // Measured once per session; the budget leaves room for slow machines.
    expect(codeNodeApiBuildMs()).toBeGreaterThan(0);
    expect(codeNodeApiBuildMs()).toBeLessThan(2000);
    expect(codeNodeApi()).toBe(codeNodeApi());
  });
});

describe("containers passed to node functions", () => {
  it("are never changed in place, and results leave shared: a node returns a changed copy", async () => {
    const { bundles, diagnostics } = await compile("Lists", `export default class Lists extends Actor {
  override beginPlay() {
    const items = [3, 1, 2];
    const more = Engine.Array.appendArrayItem(items, 4);
    const sorted = Engine.Array.sortArray(items);
    const scores = new Map([["a", 1]]);
    const updated = Engine.Map.setMapValue(scores, "b", 2);
    this.log(items.join(","), more.join(","), sorted.join(","), scores.size, updated.size, updated === scores);
    // A result leaves shared: code may keep it, so no graph's Set Variable may later change it in place.
    const unique = globalThis[Symbol.for("haptic.cow.unique")];
    this.log(unique.has(more), unique.has(updated));
  }
}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Lists" });
      expect(logs()).toEqual(["3,1,2 3,1,2,4 1,2,3 1 2 false", "false false"]);
    } finally {
      runtime.stop();
    }
  });
});

/** An argument that is the object running the code: `this.self` in Code, the unwired Self pin in a graph. */
const SELF = Symbol("self");
/** An argument that is the result of an earlier case. */
type Ref = { ref: number };

type ParityCase = { id: string; args: ReadonlyArray<unknown>; properties?: Record<string, unknown> };

const PARITY: readonly ParityCase[] = [
  { id: "math.lerp", args: [0, 10, 0.25] },
  { id: "math.clamp", args: [5, 0, 3] },
  { id: "math.sqrt", args: [-4] },
  { id: "math.sinDegrees", args: [30] },
  { id: "math.round", args: [-2.5] },
  { id: "math.add", args: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }], properties: { aType: "vec3", bType: "vec3" } },
  { id: "math.mul", args: [{ x: 1, y: 2, z: 3 }, 2], properties: { aType: "vec3", bType: "float" } },
  { id: "math.div", args: [1, 0], properties: { aType: "float", bType: "float" } },
  { id: "math.negate", args: [{ x: 1, y: -2 }], properties: { inType: "vec2" } },
  { id: "casting.floatToInt", args: [3.7] },
  { id: "vector.normalize3", args: [{ x: 3, y: 0, z: 4 }] },
  { id: "vector.cross3", args: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }] },
  { id: "vector.lerp3", args: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 20, z: 30 }, 0.5] },
  { id: "rotator.combine", args: [{ pitch: 10, yaw: 20, roll: 0 }, { pitch: 0, yaw: 30, roll: 5 }] },
  { id: "rotator.forward", args: [{ pitch: 0, yaw: 90, roll: 0 }] },
  { id: "quat.fromRotator", args: [{ pitch: 0, yaw: 90, roll: 0 }] },
  { id: "string.concat", args: ["a", "b"] },
  { id: "string.split", args: ["a,b,c", ","] },
  { id: "string.replace", args: ["hello world", "o", "0"] },
  { id: "string.padLeft", args: ["7", 3, "0"] },
  { id: "array.sort", args: [[3, 1, 2], true] },
  // Two outputs: the result is { out, success }.
  { id: "array.get", args: [[5, 6, 7], 1] },
  { id: "array.get", args: [[5, 6, 7], 9] },
  { id: "array.append", args: [[1, 2], 3] },
  // Random draws from the session's seed, in call order, so the same seed gives the same values.
  { id: "range.randomInt", args: [1, 1000] },
  { id: "range.randomInt", args: [1, 1000] },
  { id: "math.random", args: [] },
  { id: "transform.setLocation", args: [SELF, { x: 1, y: 2, z: 3 }] },
  { id: "transform.getLocation", args: [SELF] },
  { id: "transform.addLocalRotation", args: [SELF, { pitch: 0, yaw: 45, roll: 0 }] },
  { id: "transform.getRotation", args: [SELF] },
  { id: "object.classIsChildOf", args: ["Actor", "Object"] },
  // A Class argument, a waiting node and a destroyed actor.
  { id: "actor.spawn", args: ["Spawnable"] },
  { id: "actor.getAllOfClass", args: ["Spawnable"] },
  { id: "actor.destroy", args: [{ ref: 32 }] },
  { id: "actor.getAllOfClass", args: ["Spawnable"] },
  { id: "physics.lineTrace", args: [{ x: 0, y: 0, z: 10 }, { x: 0, y: 0, z: -10 }, undefined, false] },
  // A Target a required Location follows: Code passes undefined, the graph leaves the pin unwired; both move Self.
  { id: "transform.setLocation", args: [undefined, { x: 4, y: 5, z: 6 }] },
  { id: "transform.getLocation", args: [SELF] },
];

/** Values as both sides can compare them: an object of the world by its Class (`Parity` for either side's own). */
function comparable(value: unknown): unknown {
  if (value && typeof value === "object" && "classId" in value && "variables" in value) {
    const classId = String((value as { classId: string }).classId);
    return `<${classId.startsWith("Parity") ? "Parity" : classId}>`;
  }
  if (Array.isArray(value)) return value.map(comparable);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, comparable(entry)]));
  return value;
}

/** The PARITY cases as a graph Class's Begin Play: each node in turn, then a capture of its outputs. */
function parityGraph(): ScriptBundleEntry {
  const registry = new NodeRegistry();
  registry.registerAll(createDefaultNodeRegistry().list());
  registry.register({
    id: "test.capture",
    title: "Capture",
    category: "test",
    internal: true,
    pins: () => [],
    codegen: (ctx) => {
      const fields = ctx.node.pins.filter((pin) => pin.kind === "data");
      const value = fields.length === 0 ? "undefined" : fields.length === 1 ? ctx.input(fields[0]!.id) : `{ ${fields.map((pin) => `${pin.name}: ${ctx.input(pin.id)}`).join(", ")} }`;
      ctx.emit(`globalThis.__parity.push(${value});`);
    },
  });
  const nodes: GraphNode[] = [{ id: "begin", typeId: "flow.event.beginPlay", position: { x: 0, y: 0 }, pins: registry.get("flow.event.beginPlay")!.pins({}), properties: {} }];
  const edges: GraphEdge[] = [];
  const edge = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    edges.push({ id: `${edges.length}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  let execFrom = { node: "begin", pin: "execOut" };
  PARITY.forEach((entry, index) => {
    const def = registry.get(entry.id)!;
    const properties: Record<string, unknown> = { ...entry.properties };
    const pins = def.pins(properties);
    const inputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "in");
    inputs.forEach((pin, param) => {
      const arg = entry.args[param];
      if (arg === SELF) expect(pin.selfWhenUnwired, `${entry.id} ${pin.id} reads Self unwired`).toBe(true);
      else if (arg && typeof arg === "object" && "ref" in arg) edge(`n${(arg as Ref).ref}`, "out", `n${index}`, pin.id);
      else if (arg !== undefined) properties[`default:${pin.id}`] = arg;
    });
    nodes.push({ id: `n${index}`, typeId: entry.id, position: { x: 0, y: 0 }, pins, properties });
    const outputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "out");
    nodes.push({
      id: `c${index}`, typeId: "test.capture", position: { x: 0, y: 0 }, properties: {},
      pins: [
        { id: "execIn", name: "execIn", kind: "exec", direction: "in", type: { kind: "exec" } },
        { id: "execOut", name: "execOut", kind: "exec", direction: "out", type: { kind: "exec" } },
        ...outputs.map((pin, field) => ({ id: `f${field}`, name: pinFieldName(pin.name), kind: "data" as const, direction: "in" as const, type: pin.type })),
      ],
    });
    outputs.forEach((pin, field) => edge(`n${index}`, pin.id, `c${index}`, `f${field}`));
    const execIn = pins.find((pin) => pin.kind === "exec" && pin.direction === "in");
    if (execIn) {
      edge(execFrom.node, execFrom.pin, `n${index}`, execIn.id);
      edge(`n${index}`, pins.find((pin) => pin.kind === "exec" && pin.direction === "out")!.id, `c${index}`, "execIn");
    } else {
      edge(execFrom.node, execFrom.pin, `c${index}`, "execIn");
    }
    execFrom = { node: `c${index}`, pin: "execOut" };
  });
  const graph: LogicGraph = { id: "parity", kind: "event", nodes, edges };
  const result = compileGraph(graph, { assetGuid: "parity-graph", registry, className: "ParityGraph" });
  return {
    assetGuid: "parity-graph", classId: "ParityGraph", className: "ParityGraph", parentClassId: "Actor",
    source: result.source, anchors: result.anchors,
    entryPoints: result.entryPoints.map((point) => ({ name: point.name, event: point.event, isAsync: point.isAsync })),
  };
}

/** The PARITY cases as a Code class calling the node functions. */
function paritySource(): string {
  const api = new Map(codeNodeApi().functions.map((fn) => [fn.id, fn]));
  const lines = PARITY.map((entry, index) => {
    const fn = api.get(entry.id);
    expect(fn, `${entry.id} is a node function`).toBeDefined();
    const args = entry.args.map((arg) => arg === SELF ? "this.self" : arg && typeof arg === "object" && "ref" in arg
      ? `r${(arg as Ref).ref}` : arg === undefined ? "undefined" : JSON.stringify(arg));
    const call = `Engine.${fn!.namespace}.${fn!.name}(${args.join(", ")})`;
    return `    const r${index} = ${fn!.async ? "await " : ""}${call}; globalThis.__parity.push(r${index});`;
  });
  return `export default class ParityCode extends Actor {\n  override async beginPlay() {\n${lines.join("\n")}\n  }\n}\n`;
}

async function runParity(scripts: ScriptBundleEntry[], classId: string): Promise<unknown[]> {
  const results: unknown[] = [];
  (globalThis as { __parity?: unknown[] }).__parity = results;
  const { runtime } = await session(scripts);
  try {
    runtime.spawnScriptedActor({ classId });
    await ticks(runtime, 4);
    // Destroy Actor ends the actor at the end of the step: by now it has left the world.
    return [...results.map(comparable), runtime.getWorld().getActors().filter((actor) => actor.classId === "Spawnable").length];
  } finally {
    runtime.stop();
    delete (globalThis as { __parity?: unknown[] }).__parity;
  }
}

describe("node functions and graph nodes", () => {
  it("give the same results for the same inputs, each through the compiler and a real host", async () => {
    const code = await compile("ParityCode", paritySource());
    expect(code.diagnostics).toEqual([]);
    // The Class both sides spawn.
    const spawnable = await compile("Spawnable", "export default class Spawnable extends Actor {}");
    const fromCode = await runParity([...code.bundles, ...spawnable.bundles], "ParityCode");
    const fromGraph = await runParity([parityGraph(), ...spawnable.bundles], "ParityGraph");
    expect(fromCode).toHaveLength(PARITY.length + 1);
    expect(fromCode).toEqual(fromGraph);
    // A few hand-checked values, so both sides agreeing on something wrong would still fail.
    expect(fromCode.slice(0, 9)).toEqual([2.5, 3, 0, expect.closeTo(0.5, 10), -2, { x: 5, y: 7, z: 9 }, { x: 2, y: 4, z: 6 }, 0, { x: -1, y: 2 }]);
    expect(fromCode[21]).toEqual({ out: 6, success: true });
    expect(fromCode[22]).toEqual({ out: null, success: false });
    // Spawn Actor made one Actor, which Destroy Actor removed again.
    expect(fromCode.slice(32, 36)).toEqual(["<Spawnable>", ["<Spawnable>"], undefined, ["<Spawnable>"]]);
    expect(fromCode.slice(37, 39)).toEqual([undefined, { x: 4, y: 5, z: 6 }]);
    expect(fromCode.at(-1)).toBe(0);
  });
});

describe("a defaulted parameter a required one follows", () => {
  /** The material parameter writes a Begin Play sends for the Prop's mesh, run by the class `classId` of `scripts`. */
  async function materialWrites(scripts: ScriptBundleEntry[], classId: string): Promise<unknown[]> {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
      playScene: { name: "Materials", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
        actors: [createActor("prop", "Prop", { classId, components: [mesh] })] },
    });
    await runtime.loadScripts(scripts);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      await ticks(runtime, 2);
      return commands.flatMap((command): unknown[] => command.type === "setMaterialParameter"
        ? [{ componentId: command.componentId, parameterName: command.parameterName, parameter: command.parameter }]
        : command.type === "log" && command.severity === "error" ? [command.message] : []);
    } finally {
      runtime.stop();
    }
  }

  it("takes its pin's unwired value when the call passes undefined, as the graph node with that pin unwired", async () => {
    const code = await compile("PainterCode", `export default class PainterCode extends Actor {
  override beginPlay() {
    const material = this.ctx.getVariableFrom(this.ctx.getComponentById(this.self, "mesh-1"), "materialObject");
    Engine.Material.setMaterialFloatParameter(material, undefined, 0.5);
    Engine.Material.setMaterialFloatParameter(material, "Roughness", 0.25);
  }
}`);
    expect(code.diagnostics).toEqual([]);
    // The graph: Set Material Float Parameter with its Name unwired, then one naming Roughness; each Material from the mesh.
    const registry = new NodeRegistry();
    registry.registerAll(createDefaultNodeRegistry().list());
    registry.register({
      id: "test.meshMaterial", title: "Mesh Material", category: "test", internal: true, pure: true,
      pins: () => [{ id: "value", name: "value", kind: "data", direction: "out", type: { kind: "objectRef", classId: "MaterialObject" } }],
      codegen: () => ({ value: `ctx.getVariableFrom(ctx.getComponentById(ctx.self, "mesh-1"), "materialObject")` }),
    });
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
      ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties });
    const unnamed = node("unnamed", "material.setFloatParameter", { "default:value": 0.5 });
    const named = node("named", "material.setFloatParameter", { "default:name": "Roughness", "default:value": 0.25 });
    const graph: LogicGraph = {
      id: "painter", kind: "event",
      nodes: [node("begin", "flow.event.beginPlay"), node("material", "test.meshMaterial"), unnamed, named],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "unnamed", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "unnamed", sourcePinId: "execOut", targetNodeId: "named", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "material", sourcePinId: "value", targetNodeId: "unnamed", targetPinId: "material" },
        { id: "e4", sourceNodeId: "material", sourcePinId: "value", targetNodeId: "named", targetPinId: "material" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "painter-graph", registry, className: "PainterGraph" });
    const fromGraph = await materialWrites([{
      assetGuid: "painter-graph", classId: "PainterGraph", className: "PainterGraph", parentClassId: "Actor",
      source: compiled.source, anchors: compiled.anchors,
      entryPoints: compiled.entryPoints.map((point) => ({ name: point.name, event: point.event, isAsync: point.isAsync })),
    }], "PainterGraph");
    const fromCode = await materialWrites(code.bundles, "PainterCode");
    // The Name pin's default is empty, which names no parameter: that write sends nothing and logs no error, on either
    // side; the named one sends.
    expect(fromCode).toEqual([{ componentId: "mesh-1", parameterName: "Roughness", parameter: { kind: "float", value: 0.25 } }]);
    expect(fromCode).toEqual(fromGraph);
  });
});

/** A bare script host, as the engine's systems call classes of the other bases. */
async function bareHost(bundles: ScriptBundleEntry[]) {
  const logs: string[] = [];
  const errors: string[] = [];
  const services: ScriptHostServices = {
    log: (severity, category, message) => {
      if (category === "Code") logs.push(message);
      else if (severity === "error") errors.push(message);
    },
    print: () => {}, destroyActor: () => {}, executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {}, reportError: (error) => { errors.push(String(error)); },
  };
  const host = new ScriptHost(services);
  await host.replaceScripts(bundles);
  return { host, logs, errors };
}

async function compileWith(name: string, parent: string, source: string, options: Partial<CodeCompileOptions> = {}) {
  const tools = await loadCodeTools();
  return compileCodeDocumentsWith(tools, [{
    path: `assets/${name}.code.hasset`,
    parentClassId: parent,
    content: { source, tickEnabled: true, tickInterval: 0, defaults: {} },
  }], { parentOf: () => parent, codeClassIds: new Set([name]), ...options });
}

describe("engine functions in classes of every base", () => {
  it("run in a Debug Command, which has no object: a Self default is the normal null-target error", async () => {
    const { bundles, diagnostics } = await compileWith("Cmd", "DebugCommand", `export default class Cmd extends DebugCommand {
  override run() {
    this.log(Math.lerp(0, 10, 0.5), Engine.String.toUpper("cmd"));
    const at = Engine.Transform.getActorLocation();
    this.log("after", at.x, at.y, at.z);
  }
}`);
    expect(diagnostics).toEqual([]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts(bundles);
    runtime.start();
    try {
      expect(runtime.executeConsoleCommand("cmd")).toEqual({ success: true, output: "" });
      expect(commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : [])).toEqual(["5 CMD", "after 0 0 0"]);
      expect(commands.flatMap((command) => command.type === "log" && command.severity === "error" ? [command.message] : []))
        .toEqual(["Engine.Transform.getActorLocation: Get Actor Location (Target) tried to access null."]);
    } finally {
      runtime.stop();
    }
  });

  it("run in a Behaviour Tree task, finishing it and using its blackboard", async () => {
    const { bundles, diagnostics } = await compileWith("Task", "BTTask", `export default class Task extends BTTask {
  override activate() {
    Engine.BehaviourTree.setBlackboard("Target", 3);
    this.log("read", Engine.BehaviourTree.getBlackboard("Target"));
    Engine.BehaviourTree.finishExecute(true);
  }
}`);
    expect(diagnostics).toEqual([]);
    const { host, logs, errors } = await bareHost(bundles);
    const board = new Map<string, unknown>();
    const finished: string[] = [];
    const extras = {
      btFinish: (result: string) => { finished.push(result); }, btEvaluate: () => {},
      getBlackboard: (key: string) => board.get(key), setBlackboard: (key: string, value: unknown) => { board.set(key, value); },
    };
    host.invokeBtEvent("Task", "onActivate", new EngineObject({ classId: "Actor", guid: "ai" }) as never, 0, extras as never);
    expect(errors).toEqual([]);
    expect(logs).toEqual(["read 3"]);
    expect(finished).toEqual(["success"]);
  });
});

describe("for await in Code", () => {
  it("is an error where the code calls engine functions, whose iterations would resume without the call", async () => {
    const source = (body: string) => `export default class Loop extends Actor {
  override async beginPlay() {
    for await (const value of [1, 2]) this.log(value);
    ${body}
  }
}`;
    const { bundles, diagnostics } = await compile("Loop", source("Engine.Transform.getActorLocation(this.self);"));
    expect(bundles).toEqual([]);
    expect(diagnostics.map((entry) => [entry.code, entry.bodyLine, entry.message])).toEqual([
      ["code.engine_for_await", 3, "Line 3: for await is not supported in Code that calls engine functions; await each value in a loop instead."],
    ]);
    // Without engine functions nothing depends on the call, and the loop compiles.
    expect((await compile("Loop", source(""))).diagnostics).toEqual([]);
  });
});

describe("Development Only engine functions", () => {
  it("are stripped in a release export as the graph compile strips their nodes, and run otherwise", async () => {
    const source = `export default class Dev extends Actor {
  override beginPlay() {
    Engine.Debug.printString("dev only", "dev", 5);
    this.log("ran");
  }
}`;
    const run = async (options: Partial<CodeCompileOptions>) => {
      const { bundles, diagnostics } = await compileWith("Dev", "Actor", source, options);
      expect(diagnostics).toEqual([]);
      const { runtime, commands, logs } = await session(bundles);
      try {
        runtime.spawnScriptedActor({ classId: "Dev" });
        return { printed: commands.filter((command) => JSON.stringify(command).includes("dev only")).length, logs: logs() };
      } finally {
        runtime.stop();
      }
    };
    // The export's options: stripDevelopmentOnly is what a release export without the debugger passes.
    expect(await run({ stripDevelopmentOnly: true })).toEqual({ printed: 0, logs: ["ran"] });
    expect(await run({})).toEqual({ printed: 1, logs: ["ran"] });
  });
});

describe("Tags functions", () => {
  const tagRegistry = { tags: [{ id: 1, path: "Enemy", parentId: 0 }, { id: 2, path: "Enemy.Boss", parentId: 1 }], nextId: 3 };
  const source = `export default class Tagged extends Actor {
  override beginPlay() {
    this.log(Engine.Tags.matchesTag(2, 1), Engine.Tags.toStringTag(2), Engine.Tags.isValidTag(7),
      Engine.Tags.hasTag(Engine.Tags.makeTagContainerFromArray([2]), 1));
  }
}`;

  it("compile the project's Tag table in, so tags are the values graph pins carry", async () => {
    const run = async (options: Partial<CodeCompileOptions>) => {
      const { bundles, diagnostics } = await compileWith("Tagged", "Actor", source, options);
      expect(diagnostics).toEqual([]);
      const { runtime, logs } = await session(bundles);
      try {
        runtime.spawnScriptedActor({ classId: "Tagged" });
        return logs();
      } finally {
        runtime.stop();
      }
    };
    expect(await run({ tagRegistry })).toEqual(["true Enemy.Boss false true"]);
    // Another project's table: no such tags.
    expect(await run({ tagRegistry: { tags: [], nextId: 1 } })).toEqual(["false  false false"]);
  });
});
