import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneSettings, createMeshComponent, RandomStream } from "@haptic/core";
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
      ["code.engine_unknown", 3, "Line 3: Engine.Actor.flyAway is not an engine function. Use one that exists, or check its spelling."],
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

/** A graph Class whose Begin Play runs one Tween node (`args` as its pin values, the Target unwired) and logs "done" from Completed. */
function tweenGraph(typeId: string, args: Record<string, unknown>): ScriptBundleEntry {
  const registry = new NodeRegistry();
  registry.registerAll(createDefaultNodeRegistry().list());
  const tween = registry.get(typeId)!;
  const properties = Object.fromEntries(Object.entries(args).map(([pin, value]) => [`default:${pin}`, value]));
  const log = registry.get("debug.log")!;
  const logProperties = { category: "Code", "default:message": "done" };
  const nodes: GraphNode[] = [
    { id: "begin", typeId: "flow.event.beginPlay", position: { x: 0, y: 0 }, pins: registry.get("flow.event.beginPlay")!.pins({}), properties: {} },
    { id: "tween", typeId, position: { x: 0, y: 0 }, pins: tween.pins(properties), properties },
    { id: "log", typeId: "debug.log", position: { x: 0, y: 0 }, pins: log.pins(logProperties), properties: logProperties },
  ];
  const edges: GraphEdge[] = [
    { id: "e0", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "tween", targetPinId: "execIn" },
    { id: "e1", sourceNodeId: "tween", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
  ];
  const result = compileGraph({ id: "tween", kind: "event", nodes, edges }, { assetGuid: "tween-graph", registry, className: "TweenGraph" });
  return { assetGuid: "tween-graph", classId: "TweenGraph", className: "TweenGraph", parentClassId: "Actor", source: result.source, anchors: result.anchors,
    entryPoints: result.entryPoints.map((point) => ({ name: point.name, event: point.event, isAsync: point.isAsync })) };
}

/** Whether a session's actor named Mover logged "done", and what it reported, the script's own label left out. */
async function tweenOutcome(scripts: ScriptBundleEntry[], classId: string) {
  const { runtime, logs, commands } = await session(scripts);
  try {
    runtime.spawnScriptedActor({ classId, variables: { name: "Mover" } });
    await ticks(runtime, 12);
    return {
      done: logs().includes("done"),
      reports: commands.flatMap((command) => command.type === "diagnostic" ? [`${command.code}: ${command.message}`]
        : command.type === "log" && command.severity === "error" ? [`error: ${command.message}`] : [])
        .map((text) => text.replace(/: [^:]*: "Target"/, ': "Target"')),
    };
  } finally {
    runtime.stop();
  }
}

describe("tween functions and Tween nodes", () => {
  it.each([
    ["an empty Target: the null access report, and it goes on",
      "tween.textFontSize", "Engine.Tween.tweenTextFontSize(null, 10, 20, 0.05)", { a: 10, b: 20, duration: 0.05 },
      { done: true, reports: ["error: \"Target\" on Tween Text Font Size is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.", "runtime.nullAccess: \"Target\" on Tween Text Font Size is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first."] }],
    // In the graph a value typed on the pin, which a file can hold as anything.
    ["a Duration that is no number: reported, and it goes on",
      "tween.actorPosition", 'Engine.Tween.tweenActorLocation(undefined, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, "soon" as unknown as number)',
      { a: { x: 0, y: 0, z: 0 }, b: { x: 1, y: 0, z: 0 }, duration: "soon" }, { done: true, reports: ["tween.invalid_value: Tween not started: its Duration is soon, not a number of seconds."] }],
    ["a Target it cannot tween (Self, a world Actor, for a Render Transform): reported once, and it goes on",
      "tween.renderTransformRotation", "Engine.Tween.tweenRenderTransformRotation(undefined, 0, 90, 0.05)", { a: 0, b: 90, duration: 0.05 },
      { done: true, reports: ["tween.unsupported_target: Tween not started: \"Mover\" is not a Scene Layer actor or one of its components."] }],
    ["a Target it tweens (Self, for Actor Location): it completes",
      "tween.actorPosition", "Engine.Tween.tweenActorLocation(undefined, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 0.05)",
      { a: { x: 0, y: 0, z: 0 }, b: { x: 1, y: 0, z: 0 }, duration: 0.05 }, { done: true, reports: [] }],
  ])("end the same way in Code and in a graph with %s", async (_label, typeId, call, args, expected) => {
    const { bundles, diagnostics } = await compile("TweenCode", `export default class TweenCode extends Actor {
  override async beginPlay() {
    await ${call};
    this.log("done");
  }
}`);
    expect(diagnostics).toEqual([]);
    expect(await tweenOutcome(bundles, "TweenCode")).toEqual(expected);
    expect(await tweenOutcome([tweenGraph(typeId, args)], "TweenGraph")).toEqual(expected);
  });

  it("let the code awaiting a tween go on in the tick after a newer tween of the same value ended it, as its node runs Completed", async () => {
    const { bundles, diagnostics } = await compile("Retween", `export default class Retween extends Actor {
  _started = false;
  override async beginPlay() {
    // Left to run, and ended by the next one at once: nothing is reported.
    void Engine.Tween.tweenActorLocation(undefined, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 0.05);
    // Awaited, and ended by the one tick starts.
    await Engine.Tween.tweenActorLocation(undefined, { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, 0.05);
    this.log("begin play went on");
  }
  override async tick(deltaSeconds: number) {
    if (this._started) return;
    this._started = true;
    await Engine.Tween.tweenActorLocation(undefined, { x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, 0.05);
    this.log("tick's tween done", Engine.Transform.getActorLocation().x);
  }
}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs, commands } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Retween" });
      await ticks(runtime, 12);
      expect(logs()).toEqual(["begin play went on", "tick's tween done 3"]);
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
  it("are never changed in place, and results leave shared: a node returns a new container", async () => {
    const { bundles, diagnostics } = await compile("Lists", `export default class Lists extends Actor {
  override beginPlay() {
    const items = [3, 1, 2];
    const first = Engine.Array.sliceArray(items, 0, 2);
    const scores = new Map([["a", 1], ["b", 2]]);
    const keys = Engine.Map.getMapKeys(scores);
    this.log(items.join(","), first.join(","), scores.size, keys.join(","));
    // A result leaves shared: code may keep it, so no graph node may later change it in place.
    const unique = globalThis[Symbol.for("haptic.cow.unique")];
    this.log(unique.has(first), unique.has(keys));
  }
}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Lists" });
      expect(logs()).toEqual(["3,1,2 3,1 2 a,b", "false false"]);
    } finally {
      runtime.stop();
    }
  });

  it("find vectors by their values, as their nodes do, and objects by which they are", async () => {
    const { bundles, diagnostics } = await compile("Finder", `export default class Finder extends Actor {
  override beginPlay() {
    const at = () => ({ x: 1, y: 2, z: 3 });
    const points = [{ x: 0, y: 0, z: 0 }, at()];
    const names = new Map([[at(), "here"]]);
    this.log(Engine.Array.hasArrayItem(points, at()), Engine.Array.findArrayItem(points, at()), Engine.Array.hasArrayItem(points, { x: 1, y: 2, z: 4 }));
    this.log(Engine.Map.getMapValue(names, at()).out ?? Engine.Map.getMapValue(names, at()).value, Engine.Map.hasMapKey(names, at()));
    const twin = Engine.Object.createObject("Object");
    const owners = [Engine.Object.createObject("Object"), this.self, twin];
    this.log(Engine.Array.findArrayItem(owners, this.self), Engine.Array.findArrayItem(owners, twin), Engine.Array.hasArrayItem(owners, null));
    this.log(Engine.Array.findArrayItem([3, 1, 2], 2), Engine.Array.hasArrayItem(["a"], "b"), Engine.Array.findArrayItem(undefined, at()));
  }
}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Finder" });
      expect(logs()).toEqual(["true 1 false", "here true", "1 2 false", "2 false -1"]);
    } finally {
      runtime.stop();
    }
  });
});

describe("vectors, Structures and containers the engine keeps", () => {
  it.each([
    ["an engine function", `const anim: any = this.ctx.getComponentById(this.self, "anim");
    const points = [{ x: 1, y: 0, z: 0 }];
    Engine.Animation.setAnimGraphVariable(anim, "Points", points);
    points[0].x = 5;
    points.push({ x: 2, y: 0, z: 0 });
    const read = Engine.Animation.getAnimGraphVariable(anim, "Points");
    this.log(JSON.stringify(read));
    read[0].x = 7;
    this.log(JSON.stringify(Engine.Animation.getAnimGraphVariable(anim, "Points")));`, '[{"x":1,"y":0,"z":0}]'],
    ["an engine property", `const decal: any = Engine.Actor.getActorOfClass(DecalActor);
    const size = { x: 1, y: 2, z: 3 };
    decal.size = size;
    size.x = 5;
    const read = decal.size;
    this.log(JSON.stringify(read));
    read.x = 7;
    this.log(JSON.stringify(decal.size));`, '{"x":1,"y":2,"z":3}'],
  ])("are copies, both when code passes one to %s and when it gets one from it", async (_where, body, kept) => {
    const { bundles, diagnostics } = await compile("Sharer", `export default class Sharer extends Actor {
  override beginPlay() {
    ${body}
  }
}`);
    expect(diagnostics).toEqual([]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
      playScene: { name: "Sharers", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("decal", "Decal", { classId: "DecalActor", components: [{ id: "decal-c", classId: "DecalComponent", properties: {} }] }),
        createActor("sharer", "Sharer", { classId: "Sharer", components: [{ id: "anim", classId: "AnimationGraphComponent", properties: {} }] }),
      ] },
    });
    await runtime.loadScripts(bundles);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      expect(commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : [])).toEqual([kept, kept]);
    } finally {
      runtime.stop();
    }
  });

  it("are code's to change where the target is missing too", async () => {
    const { bundles, diagnostics } = await compile("Lost", `export default class Lost extends Actor {
  target: Actor | null = null;
  override beginPlay() {
    const at = Engine.Transform.getActorLocation(this.target);
    at.y += 2;
    this.log(at.x, at.y, at.z);
  }
}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs, commands } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Lost" });
      expect(logs()).toEqual(["0 2 0"]);
      expect(commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []))
        .toEqual(["Engine.Transform.getActorLocation: \"Target\" on Get Actor Location is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first."]);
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
  { id: "array.find", args: [[3, 1, 2], 2] },
  // Two outputs: the result is { out, success }.
  { id: "array.get", args: [[5, 6, 7], 1] },
  { id: "array.get", args: [[5, 6, 7], 9] },
  { id: "array.slice", args: [[1, 2, 3], 0, 2] },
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
      // A class is its name, here the Parent's, which is its JavaScript class.
      ? `r${(arg as Ref).ref}` : arg === undefined ? "undefined" : fn!.params.some((param) => param.type.startsWith("Class")) && arg === "Actor" ? arg : JSON.stringify(arg));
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

/** Begin Play of a graph Class whose String Array variable Items starts as `items`: `steps` in turn, each captured. */
function randomGraph(items: string[]): ScriptBundleEntry {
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
      ctx.emit(`globalThis.__parity.push(${fields.length === 1 ? ctx.input(fields[0]!.id) : `{ ${fields.map((pin) => `${pin.name}: ${ctx.input(pin.id)}`).join(", ")} }`});`);
    },
  });
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const add = (id: string, typeId: string, properties: Record<string, unknown> = {}) =>
    nodes.push({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties });
  const wireUp = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    edges.push({ id: `${edges.length}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  const itemsVariable = { variableName: "Items", typeId: "string", container: "array", implicitSelf: true };
  /** A capture of `pins` of node `from` after exec `after`. */
  const capture = (id: string, after: string, from: string, pins: string[]) => {
    nodes.push({
      id, typeId: "test.capture", position: { x: 0, y: 0 }, properties: {},
      pins: [
        { id: "execIn", name: "execIn", kind: "exec", direction: "in", type: { kind: "exec" } },
        { id: "execOut", name: "execOut", kind: "exec", direction: "out", type: { kind: "exec" } },
        ...pins.map((pin) => ({ id: pin, name: pin, kind: "data" as const, direction: "in" as const, type: { kind: "boxedWildcard" } as const })),
      ],
    });
    pins.forEach((pin) => wireUp(from, pin, id, pin));
    wireUp(after, "execOut", id, "execIn");
  };
  add("begin", "flow.event.beginPlay");
  add("seed", "random.setGlobalSeed", { "default:seed": { Seed: "loot", Step: 0 } });
  add("shuffle", "random.shuffleArray");
  add("target", "variables.get", itemsVariable);
  add("read", "variables.get", itemsVariable);
  add("readAgain", "variables.get", itemsVariable);
  add("int", "range.randomInt", { "default:min": 1, "default:max": 1000 });
  add("pick", "random.arrayItem");
  add("weighted", "random.boolWithWeight", { "default:weight": 0.3 });
  add("unit", "random.unitVector");
  add("float", "range.randomFloat", { "default:min": -5, "default:max": 5 });
  wireUp("begin", "execOut", "seed", "execIn");
  wireUp("seed", "execOut", "shuffle", "execIn");
  wireUp("target", "value", "shuffle", "target");
  capture("c0", "shuffle", "read", ["value"]);
  capture("c1", "c0", "int", ["value"]);
  wireUp("readAgain", "value", "pick", "array");
  capture("c2", "c1", "pick", ["item", "index"]);
  capture("c3", "c2", "weighted", ["out"]);
  capture("c4", "c3", "unit", ["out"]);
  capture("c5", "c4", "float", ["value"]);
  const result = compileGraph({ id: "random", kind: "event", nodes, edges }, { assetGuid: "random-graph", registry, className: "RandomGraph" });
  return {
    assetGuid: "random-graph", classId: "RandomGraph", className: "RandomGraph", parentClassId: "Actor",
    source: result.source, anchors: result.anchors,
    entryPoints: result.entryPoints.map((point) => ({ name: point.name, event: point.event, isAsync: point.isAsync })),
    variables: [{ name: "Items", type: "string", container: "array", defaultValue: items }],
  };
}

describe("random functions and Random nodes", () => {
  it("give the same values, Shuffle Array's order included, for the same global seed and the same draws in the same order", async () => {
    const items = ["a", "b", "c", "d", "e", "f"];
    const code = await compile("RandomCode", `export default class RandomCode extends Actor {
  items = ${JSON.stringify(items)};
  override beginPlay() {
    const out = globalThis.__parity;
    Engine.Random.setGlobalRandomizationSeed({ Seed: "loot", Step: 0 });
    Engine.Random.shuffleArray(this.items);
    out.push([...this.items]);
    out.push(Engine.Random.randomIntInRange(1, 1000));
    out.push(Engine.Random.randomArrayItem(this.items));
    out.push(Engine.Random.randomBoolWithWeight(0.3));
    out.push(Engine.Random.randomUnitVector());
    out.push(Engine.Random.randomFloatInRange(-5, 5));
  }
}`);
    expect(code.diagnostics).toEqual([]);
    const fromCode = await runParity(code.bundles, "RandomCode");
    const fromGraph = await runParity([randomGraph(items)], "RandomGraph");
    expect(fromCode).toEqual(fromGraph);
    // The order hand-derived from the "loot" sequence (Fisher–Yates, one draw per item after the first), so both
    // sides agreeing on another order still fails.
    const stream = new RandomStream("loot");
    const expected = [...items];
    for (let index = expected.length - 1; index > 0; index--) {
      const swap = stream.next() % (index + 1);
      [expected[index], expected[swap]] = [expected[swap]!, expected[index]!];
    }
    expect(fromCode[0]).toEqual(expected);
    expect(fromCode[0]).not.toEqual(items);
    expect(fromCode[1]).toBe(1 + (stream.next() % 1000));
  });

  it("shuffleArray leaves anything but an array alone and draws nothing for it", async () => {
    const code = await compile("RandomNothing", `export default class RandomNothing extends Actor {
  override beginPlay() {
    const out = globalThis.__parity;
    Engine.Random.setGlobalRandomizationSeed({ Seed: "loot", Step: 0 });
    Engine.Random.shuffleArray(null as unknown as unknown[]);
    out.push(Engine.Random.getGlobalRandomizationSeed());
  }
}`);
    expect(code.diagnostics).toEqual([]);
    expect((await runParity(code.bundles, "RandomNothing"))[0]).toEqual({ Seed: "loot", Step: 0 });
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
    const material = this.ctx.$getVariableFrom(this.ctx.getComponentById(this.self, "mesh-1"), "materialObject");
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
      codegen: () => ({ value: `ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "mesh-1"), "materialObject")` }),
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
        .toEqual(["Engine.Transform.getActorLocation: \"Target\" on Get Actor Location is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first."]);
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

  it("put a copy on a Behaviour Tree's blackboard, and read one from it", async () => {
    const { bundles, diagnostics } = await compileWith("Patrol", "BTTask", `export default class Patrol extends BTTask {
  #next = { x: 1, y: 0, z: 0 };
  override activate() {
    Engine.BehaviourTree.setBlackboard("Next", this.#next);
    this.#next.x += 1;
    this.log(Engine.BehaviourTree.getBlackboard("Next").x);
    Engine.BehaviourTree.getBlackboard("Next").x = 9;
    this.log(Engine.BehaviourTree.getBlackboard("Next").x);
  }
}`);
    expect(diagnostics).toEqual([]);
    const { host, logs, errors } = await bareHost(bundles);
    const board = new Map<string, unknown>();
    const extras = {
      btFinish: () => {}, btEvaluate: () => {},
      getBlackboard: (key: string) => board.get(key), setBlackboard: (key: string, value: unknown) => { board.set(key, value); },
    };
    host.invokeBtEvent("Patrol", "onActivate", new EngineObject({ classId: "Actor", guid: "ai" }) as never, 0, extras as never);
    expect(errors).toEqual([]);
    expect(logs).toEqual(["1", "1"]);
  });
});

/** Compiles Code classes that extend each other or Actor, by name. */
async function compileClasses(classes: Record<string, { parent?: string; source: string }>) {
  const tools = await loadCodeTools();
  const parentOf = (name: string) => classes[name] ? classes[name].parent ?? "Actor" : null;
  const { bundles, diagnostics } = compileCodeDocumentsWith(tools, Object.entries(classes).map(([name, { source }]) => ({
    path: `assets/${name}.code.hasset`, parentClassId: parentOf(name)!, content: { source },
  })), { parentOf, codeClassIds: new Set(Object.keys(classes)) });
  expect(diagnostics).toEqual([]);
  return bundles;
}

describe("after an await", () => {
  const problems = (commands: readonly CommandMessage[]) =>
    commands.flatMap((command) => command.type === "diagnostic" || (command.type === "log" && command.severity === "error") ? [command.message] : []);

  it("engine functions work in a method that a class naming none of them calls, and in one that calls such a class's", async () => {
    const bundles = await compileClasses({
      Base: { source: `export default class Base extends Actor {
  async prepare() {
    await this.ctx.delay(0.01);
    this.onReady();
  }
  onReady() {}
  async pause() { await this.ctx.delay(0.01); }
}` },
      Kid: { parent: "Base", source: `export default class Kid extends Base {
  override async beginPlay() {
    await this.prepare();
    await this.pause();
    this.log("resumed", Engine.Transform.getActorLocation().x);
  }
  override onReady() { this.log("ready", Engine.Transform.getActorLocation().x); }
}` },
    });
    const { runtime, logs, commands } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Kid" });
      await ticks(runtime, 8);
      expect(problems(commands)).toEqual([]);
      expect(logs()).toEqual(["ready 0", "resumed 0"]);
    } finally {
      runtime.stop();
    }
  });

  it("another object's members and the class's own dispatchers work in a class that names no engine function", async () => {
    const bundles = await compileClasses({
      Door: { source: "export default class Door extends Actor {\n  locked: boolean = true;\n}" },
      Lever: { source: `export default class Lever extends Actor {
  door: any = null;
  opened = new EventDispatcher<[]>();
  override async beginPlay() {
    this.opened.bind(() => this.log("opened"));
    await this.ctx.delay(0.01);
    this.log("locked", this.door.locked);
    this.door.locked = false;
    this.opened.call();
  }
}` },
    });
    const { runtime, logs, commands } = await session(bundles);
    try {
      const door = runtime.spawnScriptedActor({ classId: "Door" })!;
      runtime.spawnScriptedActor({ classId: "Lever", variables: { $Door: door } });
      await ticks(runtime, 5);
      expect(problems(commands)).toEqual([]);
      expect(logs()).toEqual(["locked true", "opened"]);
      expect(door.getVariable("$Locked")).toBe(false);
    } finally {
      runtime.stop();
    }
  });

  it("the code goes on with its call when it starts a function that waits without waiting for it", async () => {
    const bundles = await compileClasses({
      Base: { source: `export default class Base extends Actor {
  async rest() { await this.ctx.delay(0.01); }
}` },
      Starter: { parent: "Base", source: `export default class Starter extends Base {
  override async beginPlay() {
    await Engine.Timers.delay(0.01);
    void this.rest();
    this.log("parent's", Engine.Transform.getActorLocation().x);
    await Promise.all([this.count("a"), this.count("b")]);
    const wait = async (seconds: number) => await Engine.Timers.delay(seconds);
    void wait(0.01);
    this.log("arrow", Engine.Transform.getActorLocation().x);
    this.log("sequence", await (1, 2));
  }
  async count(name: string) {
    for (let step = 1; step < 3; step++) {
      await Engine.Timers.delay(0.01);
      this.log(name, step, Engine.Transform.getActorLocation().x);
    }
  }
}` },
    });
    const { runtime, logs, commands } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Starter" });
      await ticks(runtime, 12);
      expect(problems(commands)).toEqual([]);
      expect(logs()).toEqual(["parent's 0", "a 1 0", "b 1 0", "a 2 0", "b 2 0", "arrow 0", "sequence 2"]);
    } finally {
      runtime.stop();
    }
  });
  it("lets go of the call where the code waits again, so a promise callback in that turn has none", async () => {
    const bundles = await compileClasses({
      Waiter: { source: `export default class Waiter extends Actor {
  outcome: string = "";
  async pause(seconds: number) { await Engine.Timers.delay(seconds); }
  async follow(first: Promise<void>) {
    await first;
    this.outcome += "resumed " + Engine.Transform.getActorLocation().x;
    await this.pause(0.02);
  }
  override async beginPlay() {
    const first = this.pause(0.01);
    void this.follow(first);
    // Runs right after follow's part above, in the same turn.
    void first.then(() => {
      try { this.outcome += ", callback " + Engine.Transform.getActorLocation().x; } catch { this.outcome += ", callback has none"; }
    });
    await this.pause(0.02);
  }
}` },
    });
    const { runtime, commands } = await session(bundles);
    try {
      const waiter = runtime.spawnScriptedActor({ classId: "Waiter" })!;
      await ticks(runtime, 8);
      expect(problems(commands)).toEqual([]);
      expect(waiter.getVariable("$Outcome")).toBe("resumed 0, callback has none");
    } finally {
      runtime.stop();
    }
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

/** Each loop form's class body, run in `beginPlay` (`async` where it waits), and what it logs. */
const LOOP_FORMS: ReadonlyArray<[label: string, body: string, expected: string]> = [
  ["while with a braced body", "let i = 0, s = 0;\n    while (i < 5) { s += i; i++; }\n    this.log(s);", "10"],
  ["while with one statement", "let i = 0, s = 0;\n    while (i < 5) s += i++;\n    this.log(s);", "10"],
  ["while with an empty body", "let i = 0;\n    while (i++ < 5);\n    this.log(i);", "6"],
  ["while whose body is on the next line", "let i = 0;\n    while (i < 3)\n      i++;\n    this.log(i);", "3"],
  ["do while with a braced body and continue", "let i = 0, s = 0;\n    do { i++; if (i % 2) continue; s += i; } while (i < 6);\n    this.log(s);", "12"],
  ["do while with one statement and no semicolon", "let i = 0, s = 0;\n    do s += i++; while (i < 5)\n    this.log(s);", "10"],
  ["for with empty parts", "let i = 0, s = 0;\n    for (;;) { if (i >= 5) break; s += i++; }\n    this.log(s);", "10"],
  ["for with its work in the update and an empty body", "let s = 0;\n    for (let k = 0; k < 5; s += k++);\n    this.log(s);", "10"],
  ["for in", "let s = \"\";\n    for (const key in { a: 1, b: 2 }) s += key;\n    this.log(s);", "ab"],
  ["for of", "let s = 0;\n    for (const v of [1, 2, 3]) s += v;\n    this.log(s);", "6"],
  ["nested loops without braces", "let s = 0;\n    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s++;\n    this.log(s);", "9"],
  ["labels with continue and break", "const seen: string[] = [];\n    outer: for (let a = 0; a < 3; a++) {\n      for (let b = 0; b < 3; b++) { if (b === 1) continue outer; if (a === 2) break outer; seen.push(`${a}${b}`); }\n    }\n    this.log(seen.join(\",\"));", "00,10"],
  ["a labelled block as the body", "let s = 0;\n    for (const v of [1, 2]) block: { if (v === 1) break block; s += v; }\n    this.log(s);", "2"],
  ["a loop as an if's statement before else", "let i = 0;\n    if (i === 0) while (i < 3) i++; else i = -1;\n    this.log(i);", "3"],
  ["a loop in an arrow function", "const sum = (n: number) => { let t = 0; while (n > 0) t += n--; return t; };\n    this.log(sum(4));", "10"],
];

describe("loops in Code", () => {
  it.each(LOOP_FORMS)("run as written with the infinite-loop guard: %s", async (_label, body, expected) => {
    const { bundles, diagnostics } = await compile("Looper", `export default class Looper extends Actor {\n  override beginPlay() {\n    ${body}\n  }\n}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Looper" });
      expect(logs()).toEqual([expected]);
    } finally {
      runtime.stop();
    }
  });

  it("run in class fields, static blocks and for await", async () => {
    const { bundles, diagnostics } = await compile("Places", `export default class Places extends Actor {
  static counted = 0;
  static { for (let k = 0; k < 4; k++) this.counted++; }
  totals = [1, 2, 3].map((n) => { let t = 0; for (let k = 0; k < n; k++) t += 2; return t; });
  override async beginPlay() {
    this.log(Places.counted, this.totals.join(","));
    let sum = 0;
    for await (const v of [Promise.resolve(1), 2]) sum += v;
    this.log(sum);
  }
}`);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Places" });
      await ticks(runtime, 4);
      expect(logs()).toEqual(["4 2,4,6", "3"]);
    } finally {
      runtime.stop();
    }
  });

  /** A session with the guard on at `loopCount`, as Play starts one with Infinite Loop Detection. */
  async function guarded(scripts: ScriptBundleEntry[], loopCount: number) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, infiniteLoopDetection: true, loopCount, onCommand: (command) => commands.push(command),
      playSceneGuid: "code-scene", playScene: createDefaultScene(),
    });
    // Play keys each script by its asset's guid; its anchors keep the path the editor opens.
    await runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: `${script.classId}-guid` })));
    await runtime.realizePlayWorld();
    runtime.start();
    return {
      runtime,
      logs: () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
      diagnostics: () => commands.flatMap((command) => command.type === "diagnostic"
        ? [{ code: command.code, message: command.message, assetGuid: command.assetGuid, graphId: command.graphId, nodeId: command.nodeId, bodyLine: command.bodyLine, bodyColumn: command.bodyColumn }]
        : []),
    };
  }

  it("stop a runaway loop as graphs do: Infinite loop detected, at the Code asset's line and the loop's column", async () => {
    const { bundles } = await compile("Spinner", `export default class Spinner extends Actor {
  override tick(deltaSeconds: number) {
    let n: number = 0;
    while (n >= 0) { n += 1; }
    this.log("after the loop");
  }
}`);
    const { runtime, logs, diagnostics } = await guarded(bundles, 1000);
    try {
      runtime.spawnScriptedActor({ classId: "Spinner" });
      expect(() => runtime.tick()).not.toThrow();
      // The method stopped at the loop; the report names the asset, line 4 and the `while` at column 5.
      expect(logs()).toEqual([]);
      expect(diagnostics()).toEqual([{
        code: "runtime.infinite_loop", message: "Infinite loop detected", assetGuid: "assets/Spinner.code.hasset",
        graphId: "code:assets/Spinner.code.hasset", nodeId: "source", bodyLine: 4, bodyColumn: 5,
      }]);
    } finally {
      runtime.stop();
    }
  });

  it("count every loop iteration of a tick against Loop Count, as graph loops do, from zero each tick", async () => {
    const { bundles } = await compile("Counter", `export default class Counter extends Actor {
  override tick(deltaSeconds: number) {
    let n = 0;
    for (let k = 0; k < 5; k++) n++;
    this.log(n);
  }
}`);
    // Five iterations a tick are within a Loop Count of 5, every tick.
    const within = await guarded(bundles, 5);
    try {
      within.runtime.spawnScriptedActor({ classId: "Counter" });
      for (let tick = 0; tick < 3; tick++) within.runtime.tick();
      expect(within.logs()).toEqual(["5", "5", "5"]);
      expect(within.diagnostics()).toEqual([]);
    } finally {
      within.runtime.stop();
    }
    // One more than Loop Count in one tick is a runaway loop.
    const over = await guarded(bundles, 4);
    try {
      over.runtime.spawnScriptedActor({ classId: "Counter" });
      over.runtime.tick();
      expect(over.logs()).toEqual([]);
      expect(over.diagnostics().map((entry) => [entry.code, entry.bodyLine])).toEqual([["runtime.infinite_loop", 4]]);
    } finally {
      over.runtime.stop();
    }
  });

  it("count a loop that waits on each tick it runs in, its guard and the await on one line: an await into a later tick starts from that tick's count", async () => {
    const { bundles } = await compile("Patient", `export default class Patient extends Actor {
  override async beginPlay() {
    let n = 0;
    for (let k = 0; k < 8; k++) { n++; await Engine.Timers.delay(0.01); }
    this.log(n);
  }
}`);
    // Eight iterations in all, one or two a tick: never more than a Loop Count of 3 in one tick.
    const { runtime, logs, diagnostics } = await guarded(bundles, 3);
    try {
      runtime.spawnScriptedActor({ classId: "Patient" });
      await ticks(runtime, 12);
      expect(logs()).toEqual(["8"]);
      expect(diagnostics()).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("keep the authored column of a runtime error on a line whose loop carries the guard", async () => {
    const { bundles } = await compile("Thrower", `export default class Thrower extends Actor {
  override beginPlay(): void {
    const items: any[] = [null];
    for (const item of items) { const n: number = 1; item.boom(n); }
  }
}`);
    const { runtime, diagnostics } = await guarded(bundles, 1000);
    try {
      runtime.spawnScriptedActor({ classId: "Thrower" });
      // `boom` at column 59 as written, past the guard the module inserted and the `: number` the strip removed.
      expect(diagnostics().map((entry) => [entry.code, entry.bodyLine, entry.bodyColumn])).toEqual([["runtime.uncaught", 4, 59]]);
    } finally {
      runtime.stop();
    }
  });

  it("carry no guard in a release export, as graphs compiled for one carry none", async () => {
    const source = "export default class Plain extends Actor {\n  override beginPlay() { for (let k = 0; k < 2; k++) this.log(k); }\n}";
    // The compiled text is the contract here: a release export's loops are exactly as written.
    expect((await compileWith("Plain", "Actor", source, { stripDevelopmentOnly: true })).bundles[0]!.source.split("\n")[0]).toBe("export function __define(Actor) {");
    expect((await compileWith("Plain", "Actor", source)).bundles[0]!.source).toContain("__hapticScope.loop();");
  });
});
