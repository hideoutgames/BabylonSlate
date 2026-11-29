import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import { FEATURE_TEST_CODE_SOURCES } from "../lib/feature-test/code";
import { codeHeaderMeta } from "../lib/code-compile";
import { CODE_ENGINE_BASE_CLASSES } from "../lib/class-asset-lookup";
import { codeTemplateSource } from "../lib/code-template";
import { collectClassGraphsForPalette } from "../lib/logic-graph-document";
import { compileCodeDocumentsWith, type CodeCompileDocument } from "./code-compiler";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry } from "./graph-validation";
import { classIdForGraphPath, compileGraphDocuments } from "./script-compiler";

type CodeDoc = { name: string; parent: string; source: string; tickEnabled?: boolean; tickInterval?: number; defaults?: Record<string, unknown> };

function documents(docs: readonly CodeDoc[]): CodeCompileDocument[] {
  return docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`,
    parentClassId: doc.parent,
    content: { source: doc.source, tickEnabled: doc.tickEnabled ?? true, tickInterval: doc.tickInterval ?? 0, defaults: doc.defaults ?? {} },
  }));
}

async function compile(docs: readonly CodeDoc[]) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, documents(docs), {
    parentOf: (id) => parents.get(id) ?? null,
    codeClassIds: new Set(parents.keys()),
  });
}

async function session(scripts: ScriptBundleEntry[], actors: SerializedActor[] = []): Promise<{ runtime: RuntimeDriver; logs: () => string[]; commands: CommandMessage[] }> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "code-scene", playScene: { ...createDefaultScene(), actors },
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
  return { runtime, logs, commands };
}

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

describe("Code assets compiled and run", () => {
  it("runs beginPlay, tick and destroyed once each per object, in order", async () => {
    const { bundles, diagnostics } = await compile([{
      name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  beginPlay(): void {
    super.beginPlay();
    this.log("begin", this.self.classId);
  }
  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.log("tick", deltaSeconds.toFixed(4));
  }
  destroyed() {
    this.log("destroyed");
  }
}
`,
    }]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      const door = runtime.spawnScriptedActor({ classId: "Door" })!;
      runtime.tick();
      runtime.tick();
      runtime.getWorld().destroyActor(door.guid);
      runtime.tick();
      expect(logs()).toEqual(["begin Door", "tick 0.0167", "tick 0.0167", "destroyed"]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Code parent's method through super exactly once, parent first", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  beginPlay() { this.log("Door.beginPlay"); }
  open() { return "door"; }
}` },
      { name: "SlidingDoor", parent: "Door", source: `export default class SlidingDoor extends Door {
  beginPlay() {
    super.beginPlay();
    this.log("SlidingDoor.beginPlay", this.open());
  }
  open() { return "sliding " + super.open(); }
}` },
    ]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "SlidingDoor" });
      runtime.spawnScriptedActor({ classId: "Door" });
      expect(logs()).toEqual(["Door.beginPlay", "SlidingDoor.beginPlay sliding door", "Door.beginPlay"]);
    } finally {
      runtime.stop();
    }
  });

  it("ticks every Tick Interval on a component class, and never with Tick Enabled off", async () => {
    const source = (name: string) => `export default class ${name} extends ActorComponent {
  tick(deltaSeconds: number) { this.log("${name}", deltaSeconds.toFixed(3)); }
}`;
    const { bundles } = await compile([
      { name: "Slow", parent: "ActorComponent", source: source("Slow"), tickInterval: 0.05 },
      { name: "Off", parent: "ActorComponent", source: source("Off"), tickEnabled: false },
      { name: "OffChild", parent: "Slow", source: `export default class OffChild extends Slow {}`, tickEnabled: false },
    ]);
    const { runtime, logs } = await session(bundles, [createActor("holder", "Holder", { components: [
      { id: "slow", classId: "Slow", properties: {} },
      { id: "off", classId: "Off", properties: {} },
      { id: "child", classId: "OffChild", properties: {} },
    ] })]);
    try {
      for (let index = 0; index < 6; index++) runtime.tick();
      expect(logs()).toEqual(["Slow 0.050", "Slow 0.050"]);
    } finally {
      runtime.stop();
    }
  });

  it("honours an Actor's Tick Enabled and Tick Interval through its Actor Defaults", async () => {
    const source = (name: string) => `export default class ${name} extends Actor {
  tick(deltaSeconds: number) { this.log("${name}", deltaSeconds.toFixed(3)); }
}`;
    const { bundles } = await compile([
      { name: "Every", parent: "Actor", source: source("Every") },
      { name: "Never", parent: "Actor", source: source("Never"), tickEnabled: false },
      { name: "Third", parent: "Actor", source: source("Third"), tickInterval: 0.05 },
    ]);
    const { runtime, logs } = await session(bundles);
    try {
      for (const classId of ["Every", "Never", "Third"]) runtime.spawnScriptedActor({ classId });
      for (let index = 0; index < 6; index++) runtime.tick();
      expect(logs().filter((line) => line.startsWith("Every"))).toHaveLength(6);
      expect(logs().filter((line) => line.startsWith("Never"))).toEqual([]);
      // Every third step, as a graph Class's Tick Interval: the first after the actor's phase.
      expect(logs().filter((line) => line.startsWith("Third"))).toHaveLength(2);
      expect(logs().filter((line) => line.startsWith("Third")).at(-1)).toBe("Third 0.050");
    } finally {
      runtime.stop();
    }
  });

  it("backs fields with the object's variables: initialiser, asset default and instance value", async () => {
    const { bundles } = await compile([{
      name: "Lamp", parent: "Actor", defaults: { brightness: 7 },
      source: `export default class Lamp extends Actor {
  brightness: number = 2;
  label = "lamp";
  items: string[] = this.makeItems();
  makeItems() { return ["a"]; }
  beginPlay() {
    this.log(this.brightness, this.label, this.items.length);
    this.brightness += 1;
  }
}`,
    }]);
    expect(bundles[0]!.variables).toEqual([
      { name: "Brightness", type: "float", defaultValue: 7 },
      { name: "Label", type: "string", defaultValue: "lamp" },
      { name: "Items", type: "wildcard" },
    ]);
    const { runtime, logs } = await session(bundles);
    try {
      const first = runtime.spawnScriptedActor({ classId: "Lamp" })!;
      const second = runtime.spawnScriptedActor({ classId: "Lamp", variables: { Brightness: 40 } })!;
      expect(logs()).toEqual(["7 lamp 1", "40 lamp 1"]);
      expect(first.getVariable("Brightness")).toBe(8);
      expect(second.getVariable("Brightness")).toBe(41);
      expect(first.getVariable("Items")).toEqual(["a"]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Code Component's class with the component as self, the actor as owner and its own variable values", async () => {
    const { bundles } = await compile([{
      name: "Spinner", parent: "ActorComponent", source: `export default class Spinner extends ActorComponent {
  speed = 90;
  beginPlay() { this.log(this.self.classId, this.owner?.classId, this.speed); }
  tick() { this.speed += 1; }
}`,
    }]);
    // Play keys each script by its asset's guid, which the component names.
    const scripts = bundles.map((bundle) => ({ ...bundle, assetGuid: "spinner-guid" }));
    const { runtime, logs } = await session(scripts, [
      createActor("a", "A", { components: [{ id: "code", classId: "CodeComponent", properties: { codeGuid: "spinner-guid" } }] }),
      createActor("b", "B", { components: [{ id: "code", classId: "CodeComponent", properties: { codeGuid: "spinner-guid", Speed: 5 } }] }),
      createActor("c", "C", { components: [{ id: "code", classId: "CodeComponent", properties: { codeGuid: null } }] }),
    ]);
    try {
      runtime.tick();
      expect(logs()).toEqual(["CodeComponent Actor 90", "CodeComponent Actor 5"]);
      const speeds = runtime.getWorld().getActors().flatMap((actor) => actor.components.filter((component) => component.classId === "CodeComponent")
        .map((component) => component.getVariable("Speed")));
      expect(speeds).toEqual([91, 6, undefined]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Game Instance class's init and end", async () => {
    const { bundles } = await compile([{
      name: "Match", parent: "GameInstance", source: `export default class Match extends GameInstance {
  init() { this.log("init"); }
  end() { this.log("end"); }
}`,
    }]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, gameInstanceClass: "Match", onCommand: (command) => commands.push(command) });
    await runtime.loadScripts(bundles);
    runtime.start();
    runtime.tick();
    runtime.stop();
    expect(commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : [])).toEqual(["init", "end"]);
  });

  it("keeps this.ctx for an async method after it awaits", async () => {
    const { bundles } = await compile([{
      name: "Waiter", parent: "Actor", source: `export default class Waiter extends Actor {
  async beginPlay() {
    this.log("start");
    await this.ctx.delay(0.03);
    this.log("after", this.self.classId);
  }
}`,
    }]);
    expect(bundles[0]!.entryPoints.find((point) => point.event === "onBeginPlay")?.isAsync).toBe(true);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Waiter" });
      for (let index = 0; index < 4; index++) {
        runtime.tick();
        await settle();
      }
      expect(logs()).toEqual(["start", "after Waiter"]);
    } finally {
      runtime.stop();
    }
  });

  it("reports a runtime error at the Code asset's source line", async () => {
    const { bundles } = await compile([{
      name: "Broken", parent: "Actor", source: `interface Unused { a: number }
export default class Broken extends Actor {
  beginPlay(): void {
    const value: { b?: { c: number } } = {};
    this.log(value.b!.c);
  }
}`,
    }]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    // Play keys each script by its asset's guid; its anchors keep the path the editor opens.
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

  it("replaces behaviour of existing instances on reload, keeping their field values", async () => {
    const version = (word: string) => [{
      name: "Counter", parent: "Actor", source: `export default class Counter extends Actor {
  count = 0;
  tick() { this.count += 1; this.log("${word}", this.count); }
}`,
    }];
    const first = await compile(version("v1"));
    const { runtime, logs } = await session(first.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Counter" });
      runtime.tick();
      const second = await compile(version("v2"));
      await runtime.loadScripts(second.bundles);
      runtime.tick();
      expect(logs()).toEqual(["v1 1", "v2 2"]);
    } finally {
      runtime.stop();
    }
  });

  it("refuses this.ctx outside a call", async () => {
    const { bundles } = await compile([{
      name: "Leaky", parent: "Actor", source: `let kept: Leaky | null = null;
export default class Leaky extends Actor {
  beginPlay() { kept = this; }
  tick() { if (kept) { const held = kept; kept = null; Promise.resolve().then(() => { try { held.ctx; } catch (error) { globalThis.__codeError = String(error); } }); } }
}`,
    }]);
    const { runtime } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Leaky" });
      runtime.tick();
      await settle();
      expect((globalThis as { __codeError?: string }).__codeError).toBe("Error: Leaky: this.ctx is only available while one of its methods runs (beginPlay, tick, a function a graph calls, …).");
    } finally {
      runtime.stop();
      delete (globalThis as { __codeError?: string }).__codeError;
    }
  });
});

describe("the Feature Test's Code showcase", () => {
  it("logs, turns its actor and runs its component with the Code Component's Speed", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "FT_CodeSpinner", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeSpinner },
      { name: "FT_CodeSpin", parent: "ActorComponent", source: FEATURE_TEST_CODE_SOURCES.FT_CodeSpin },
    ]);
    expect(diagnostics).toEqual([]);
    const scripts = bundles.map((bundle) => bundle.classId === "FT_CodeSpin" ? { ...bundle, assetGuid: "spin-guid" } : bundle);
    const { runtime, logs } = await session(scripts, [
      createActor("host", "Host", { components: [{ id: "spin", classId: "CodeComponent", properties: { codeGuid: "spin-guid", Speed: 120 } }] }),
    ]);
    try {
      const spinner = runtime.spawnScriptedActor({ classId: "FT_CodeSpinner" })!;
      for (let index = 0; index < 60; index++) runtime.tick();
      expect(logs()).toEqual(["FT_CodeSpin turns Host at 120", "FT_CodeSpinner began at 90 degrees per second"]);
      expect(spinner.transform.rotation.y).not.toBe(0);
      const host = runtime.getWorld().getActors().find((entry) => entry.getVariable("name") === "Host")!;
      expect(host.components[0]!.getVariable("Turned Seconds")).toBeCloseTo(1, 5);
    } finally {
      runtime.stop();
    }
  });
});

describe("a graph Class extending a Code class", () => {
  it("calls the Code parent's beginPlay and methods, and reads and writes its fields as variables", async () => {
    const code = await compile([{
      name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  openings = 0;
  beginPlay() { this.log("Door.beginPlay", this.openings); }
  open(by: number): number {
    this.openings += by;
    return this.openings * 10;
  }
}`,
    }]);
    const parentOf = (id: string) => (id === "Door" ? "Actor" : id === "GraphDoor" ? "Door" : null);
    const seeded = createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass: "Door", parentOf });
    const callParent = seeded.nodes.find((node) => node.type === "flow.event.callParent" && node.data.eventType === "flow.event.beginPlay")!;
    const pins = [
      { name: "By", typeId: "float", direction: "in" as const },
      { name: "Return Value", typeId: "float", direction: "out" as const },
    ];
    const call = (id: string, by: number) => ({
      id, type: "functions.call", position: { x: 0, y: 0 },
      data: { functionName: "Open", classId: "Door", implicitSelf: true, pins, "default:By": by },
    });
    const set = (id: string, variableName: string, value?: number) => ({
      id, type: "variables.set", position: { x: 0, y: 0 },
      data: { variableName, typeId: "float", implicitSelf: true, ...(value === undefined ? {} : { "default:value": value }) },
    });
    const graph = {
      ...seeded,
      members: [{ id: "result", kind: "variable" as const, name: "Result", typeId: "float", defaultValue: 0 }],
      nodes: [...seeded.nodes, call("first", 2), set("setOpenings", "Openings", 5), call("second", 1), set("setResult", "Result")],
      edges: [
        ...seeded.edges.filter((edge) => edge.source !== callParent.id),
        { id: "e1", source: callParent.id, sourceHandle: "execOut", target: "first", targetHandle: "execIn" },
        { id: "e2", source: "first", sourceHandle: "execOut", target: "setOpenings", targetHandle: "execIn" },
        { id: "e3", source: "setOpenings", sourceHandle: "execOut", target: "second", targetHandle: "execIn" },
        { id: "e4", source: "second", sourceHandle: "execOut", target: "setResult", targetHandle: "execIn" },
        { id: "e5", source: "second", sourceHandle: "Return Value", target: "setResult", targetHandle: "value" },
      ],
    };
    const graphScripts = compileGraphDocuments([{ path: "assets/GraphDoor.class.hasset", content: graph, parentClassId: "Door" }]);
    const { runtime, logs } = await session([...code.bundles, ...graphScripts]);
    try {
      const door = runtime.spawnScriptedActor({ classId: "GraphDoor" })!;
      expect(logs()).toEqual(["Door.beginPlay 0"]);
      // Open(2) made it 2; the graph set 5; Open(1) made it 6 and returned 60.
      expect(door.getVariable("Openings")).toBe(6);
      expect(door.getVariable("Result")).toBe(60);
    } finally {
      runtime.stop();
    }
  });
});

describe("codeHeaderMeta", () => {
  it("lists public methods as functions and initialised fields as variables, typed from annotations", async () => {
    const tools = await loadCodeTools();
    const meta = codeHeaderMeta(tools.analyze(`export default class Door extends Actor {
  speed: number = 3;
  _hidden = 1;
  pos = { x: 0, y: 1, z: 2 };
  beginPlay() {}
  openBy(amount: number, label?: string): string { return label ?? ""; }
  shut() {}
  _private() {}
}`, "Actor"));
    expect(meta.variables).toEqual([
      { id: "code:speed", name: "Speed", typeId: "float" },
      { id: "code:pos", name: "Pos", typeId: "vec3" },
    ]);
    expect(meta.functions).toEqual([
      { id: "code:openBy", name: "Open By", pins: [
        { name: "Amount", typeId: "float", direction: "in" },
        { name: "Label", typeId: "string", direction: "in" },
        { name: "Return Value", typeId: "string", direction: "out" },
      ] },
      { id: "code:shut", name: "Shut", pins: [] },
    ]);
  });
});

describe("every Parent New Asset offers", () => {
  // The bases the Parent tree lists for Code, each with the lifecycle methods its template defines.
  const offered: Record<string, string[]> = {
    Object: ["init"],
    Actor: ["beginPlay", "tick", "destroyed"],
    RenderTargetCapture: ["beginPlay", "tick", "destroyed"],
    SceneLayerActor: ["beginPlay", "tick", "destroyed"],
    SceneLayerActorSwitcher: ["beginPlay", "tick", "destroyed"],
    SceneStreamingActor: ["beginPlay", "tick", "destroyed"],
    ActorComponent: ["beginPlay", "tick", "destroyed"],
    GameInstance: ["init", "tick", "end"],
    GameSubsystem: ["init", "tick", "end"],
    SceneSubsystem: ["init", "tick", "end"],
  };

  it("lists exactly these bases", () => {
    expect([...CODE_ENGINE_BASE_CLASSES].sort()).toEqual(Object.keys(offered).sort());
  });

  it.each(Object.entries(offered))("makes a %s template that compiles and runs its lifecycle", async (base, methods) => {
    // The template, with a log after each super call.
    const source = codeTemplateSource("Made", base).replace(/( +)super\.(\w+)\(([^)]*)\);\n/g, (line, indent: string, method: string) =>
      `${line}${indent}this.log("${method}");\n`);
    const docs: CodeDoc[] = [{ name: "Made", parent: base, source }];
    // An Object is made by another class; the rest are spawned, attached or started by the engine.
    if (base === "Object") docs.push({ name: "Maker", parent: "Actor", source: `export default class Maker extends Actor {
  beginPlay() { this.ctx.createObject("Made"); }
}` });
    const { bundles, diagnostics } = await compile(docs);
    expect(diagnostics).toEqual([]);
    const commands: CommandMessage[] = [];
    // A component on an actor of the scene; a Scene Layer Actor in a Scene Layer, as the editor places them.
    const actors = base === "ActorComponent" ? [createActor("holder", "Holder", { components: [{ id: "made", classId: "Made", properties: {} }] })] : [];
    const inLayer = base.startsWith("SceneLayerActor");
    const scene = { ...createDefaultScene(), actors };
    if (inLayer) scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
      playSceneGuid: "code-scene", playScene: scene,
      ...(inLayer ? { sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("made", "Made", { classId: "Made" })] } } } : {}),
      ...(base === "GameInstance" ? { gameInstanceClass: "Made" } : {}),
    });
    await runtime.loadScripts(bundles);
    await runtime.realizePlayWorld();
    runtime.start();
    const spawned = actors.length === 0 && !inLayer && methods.includes("beginPlay") ? runtime.spawnScriptedActor({ classId: "Made" }) : null;
    if (base === "Object") runtime.spawnScriptedActor({ classId: "Maker" });
    runtime.tick();
    if (spawned) runtime.getWorld().destroyActor(spawned.guid);
    const holder = runtime.getWorld().getActors().find((actor) => actor.classId === "Made" || actor.components.some((component) => component.classId === "Made"));
    if (inLayer || base === "ActorComponent") runtime.getWorld().destroyActor(holder!.guid);
    runtime.tick();
    runtime.stop();
    const ran = commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
    // Each method ran (tick at least once), in lifecycle order.
    expect([...new Set(ran)]).toEqual(methods);
  });
});

describe("Parent names in the source", () => {
  it("warns, but compiles and runs, when extends names an old name of the Parent", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "Gate", parent: "Actor", source: `export default class Gate extends Actor {
  beginPlay() { this.log("Gate.beginPlay"); }
}` },
      { name: "Sliding", parent: "Gate", source: `export default class Sliding extends Door {
  beginPlay() { super.beginPlay(); this.log("Sliding.beginPlay"); }
}` },
    ]);
    expect(diagnostics).toEqual([expect.objectContaining({ severity: "warning", code: "code.extends_parent", bodyLine: 1 })]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Sliding" });
      expect(logs()).toEqual(["Gate.beginPlay", "Sliding.beginPlay"]);
    } finally {
      runtime.stop();
    }
  });

  it("stops a class whose Parent does not exist", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Sliding", parent: "Gate", source: "export default class Sliding extends Gate {}" }]
      .map((doc) => ({ ...doc })));
    // `compile` registers every document as a class; a deleted Parent is in none of them.
    expect(bundles.filter((bundle) => bundle.classId === "Sliding")).toEqual([]);
    expect(diagnostics).toEqual([expect.objectContaining({ severity: "error", code: "code.parent", message: "Line 1: The Parent Gate does not exist; choose another Parent in the Inspector." })]);
  });
});

describe("async methods called from graphs", () => {
  it("have no Return Value, and the calling graph goes on without waiting", async () => {
    const tools = await loadCodeTools();
    const source = `export default class Loader extends Actor {
  async loadLater(seconds: number): Promise<number> {
    await this.ctx.delay(seconds);
    this.log("loaded");
    return 7;
  }
}`;
    expect(codeHeaderMeta(tools.analyze(source, "Actor")).functions).toEqual([
      { id: "code:loadLater", name: "Load Later", pins: [{ name: "Seconds", typeId: "float", direction: "in" }] },
    ]);
    const code = await compile([{ name: "Loader", parent: "Actor", source }]);
    expect(code.diagnostics).toEqual([expect.objectContaining({ severity: "warning", code: "code.async_return" })]);
    const parentOf = (id: string) => (id === "Loader" ? "Actor" : id === "GraphLoader" ? "Loader" : null);
    const seeded = createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass: "Loader", parentOf });
    const callParent = seeded.nodes.find((node) => node.type === "flow.event.callParent" && node.data.eventType === "flow.event.beginPlay")!;
    const graph = {
      ...seeded,
      members: [{ id: "after", kind: "variable" as const, name: "After", typeId: "float", defaultValue: 0 }],
      nodes: [...seeded.nodes,
        { id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { functionName: "Load Later", classId: "Loader", implicitSelf: true,
          pins: [{ name: "Seconds", typeId: "float", direction: "in" }], "default:Seconds": 0.03 } },
        { id: "set", type: "variables.set", position: { x: 0, y: 0 }, data: { variableName: "After", typeId: "float", implicitSelf: true, "default:value": 1 } },
      ],
      edges: [
        ...seeded.edges.filter((edge) => edge.source !== callParent.id),
        { id: "e1", source: callParent.id, sourceHandle: "execOut", target: "call", targetHandle: "execIn" },
        { id: "e2", source: "call", sourceHandle: "execOut", target: "set", targetHandle: "execIn" },
      ],
    };
    const graphScripts = compileGraphDocuments([{ path: "assets/GraphLoader.class.hasset", content: graph, parentClassId: "Loader" }]);
    const { runtime, logs } = await session([...code.bundles, ...graphScripts]);
    try {
      const actor = runtime.spawnScriptedActor({ classId: "GraphLoader" })!;
      // The node after the Call ran at once; the method finishes later on its own.
      expect(actor.getVariable("After")).toBe(1);
      expect(logs()).toEqual([]);
      for (let index = 0; index < 4; index++) {
        runtime.tick();
        await settle();
      }
      expect(logs()).toEqual(["loaded"]);
    } finally {
      runtime.stop();
    }
  });
});

describe("an open Code tab's members", () => {
  it("are what a graph child sees before the asset is saved, as for an open Class parent", async () => {
    await loadCodeTools();
    const saved = { type: "Code", name: "Door", parentClass: "Actor", payload: codeHeaderMeta({ methods: [], fields: [] }) as unknown as Record<string, unknown> };
    const assets = [{ path: "assets/Door.code.hasset", header: saved }] as unknown as Parameters<typeof collectClassGraphsForPalette>[0]["assets"];
    const open = (source: string) => [{ ref: { kind: "code", path: "assets/Door.code.hasset" }, content: { source, tickEnabled: true, tickInterval: 0, defaults: {} } }];
    const members = (openDocuments: ReturnType<typeof open>) =>
      collectClassGraphsForPalette({ assets, openDocuments, classIdForPath: classIdForGraphPath }).Door!.members?.map((member) => member.name);
    expect(members([])).toEqual([]);
    expect(members(open("export default class Door extends Actor {\n  speed = 2;\n  openBy(by: number) {}\n}\n"))).toEqual(["Open By", "Speed"]);
    // While the source does not parse, the saved members stand.
    expect(members(open("export default class Door extends Actor {"))).toEqual([]);
  });
});
