import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, type InputAssetDefinition, type SerializedActor } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import type { RawInputEvent } from "@haptic/input";
import { codeAssetReferences } from "@haptic/assets";
import { CODE_API_OUTSIDE_CALL, createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { compileGraph, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { featureTestCodeInputSource } from "./feature-test/code";
import { docsCodeBlock } from "../testing/code-docs-examples";

/**
 * Input in Code (`Engine.Input`): each binding runs as the Event Input node of a graph Class does on the same input,
 * and the reads see the tick's resolved input. Graph and Code run in sessions of the same seed and the same input.
 */

const ASSETS: InputAssetDefinition[] = [
  { guid: "jump", name: "Jump", type: "InputAction", valueType: "button", bindings: [{ id: "jump-space", device: "key", code: "Space" }] },
  {
    guid: "steer", name: "Steer", type: "InputAxis", valueType: "1d", bindings: [
      { id: "steer-right", device: "key", code: "KeyD", digitalValue: 1 },
      { id: "steer-left", device: "key", code: "KeyA", digitalValue: -1 },
    ],
  },
  {
    guid: "move", name: "Move", type: "InputAxis", valueType: "2d", bindings: [
      { id: "move-up", device: "key", code: "KeyW", component: "y", digitalValue: 1 },
      { id: "move-right", device: "key", code: "KeyD", component: "x", digitalValue: 1 },
    ],
  },
  { guid: "walk", name: "Walk", type: "InputAction", valueType: "button", bindings: [{ id: "walk-e", device: "key", code: "KeyE" }] },
  {
    guid: "sprint", name: "Sprint", type: "InputAction", valueType: "button", bindings: [
      { id: "sprint-shift-e", device: "key", code: "KeyE", modifiers: { shift: true } },
    ],
  },
  {
    guid: "aim", name: "Aim", type: "InputAxis", valueType: "2d", bindings: [
      { id: "aim-x", device: "gamepadAxis", code: "0:0", component: "x", deadZone: 0.15 },
      { id: "aim-y", device: "gamepadAxis", code: "0:1", component: "y", deadZone: 0.15, invert: true },
    ],
  },
  {
    guid: "look", name: "Look", type: "InputAxis", valueType: "2d", bindings: [
      { id: "look-x", device: "mouseAxis", code: "x", component: "x", scale: 0.5 },
      { id: "look-y", device: "mouseAxis", code: "y", component: "y", scale: 0.5 },
    ],
  },
];
const JUMP = "assets/Jump.input.hasset#jump";
const STEER = "assets/Steer.input.hasset#steer";
const MOVE = "assets/Move.input.hasset#move";
const WALK = "assets/Walk.input.hasset#walk";
const SPRINT = "assets/Sprint.input.hasset#sprint";
const AIM = "assets/Aim.input.hasset#aim";
const LOOK = "assets/Look.inputaxis.hasset#look";
const ASSET_TYPES: Record<string, string> = {
  jump: "InputAction", steer: "InputAxis", move: "InputAxis", walk: "InputAction", sprint: "InputAction", aim: "InputAxis", look: "InputAxis", scored: "GlobalEvent",
};
/** Seconds per tick: held seconds add up to exact values. */
const DT = 0.25;

const registry = createDefaultNodeRegistry();

type Doc = { name: string; source: string; parent?: string };

async function compileCode(docs: readonly Doc[]) {
  const tools = await loadCodeTools();
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent ?? "Actor",
    content: { source: doc.source, tickEnabled: true, tickInterval: 0, defaults: {} },
  })), {
    parentOf: (id) => docs.find((doc) => doc.name === id)?.parent ?? "Actor",
    codeClassIds: new Set(docs.map((doc) => doc.name)),
    assetOf: (guid) => ASSET_TYPES[guid] ? { type: ASSET_TYPES[guid]! } : undefined,
  });
}

async function codeBundles(docs: readonly Doc[]): Promise<ScriptBundleEntry[]> {
  const code = await compileCode(docs);
  expect(code.diagnostics).toEqual([]);
  return code.bundles;
}

/** A graph Class built from IR nodes: each event's chain logs what it gives, one Log per value. */
class GraphBuilder {
  readonly nodes: GraphNode[] = [];
  readonly edges: LogicGraph["edges"] = [];
  node(id: string, typeId: string, properties: Record<string, unknown> = {}): string {
    this.nodes.push({ id, typeId, properties, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties) });
    return id;
  }
  edge(source: string, sourcePin: string, target: string, targetPin: string): void {
    this.edges.push({ id: `${source}.${sourcePin}-${target}.${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
  }
  /** From `event`'s `execPin`: a Log of `label`, then a Log of each output pin. */
  logs(event: string, execPin: string, label: string, outputs: readonly string[]): void {
    let previous = { node: event, pin: execPin };
    const step = (id: string) => {
      this.edge(previous.node, previous.pin, id, "execIn");
      previous = { node: id, pin: "execOut" };
    };
    const first = this.node(`${event}-${execPin}-label`, "debug.log", { "default:message": label });
    step(first);
    for (const output of outputs) {
      const id = this.node(`${event}-${execPin}-${output}`, "debug.log");
      step(id);
      this.edge(event, output, id, "message");
    }
  }
  bundle(classId: string): ScriptBundleEntry {
    const compiled = compileGraph({ id: classId, kind: "event", nodes: this.nodes, edges: this.edges }, { assetGuid: classId, registry });
    return { assetGuid: classId, classId, parentClassId: "Actor", ...compiled } as ScriptBundleEntry;
  }
}

const INPUT_OUTPUTS = ["value", "heldSeconds", "lastHeldSeconds"] as const;

/** Event Input Action (or Axis) for `asset`, logging each phase and its outputs. */
function graphInputClass(classId: string, typeId: "input.actionEvent" | "input.axisEvent", asset: { Name: string; Asset: string }, valueType?: "1d" | "2d"): ScriptBundleEntry {
  const graph = new GraphBuilder();
  const event = graph.node("event", typeId, { "default:binding": { Input: asset }, ...(valueType ? { valueType } : {}) });
  for (const phase of ["started", "held", "released"]) graph.logs(event, phase, phase, INPUT_OUTPUTS);
  return graph.bundle(classId);
}

/** The Code counterpart of `graphInputClass`. */
function codeInputSource(className: string, call: string, reference: string): string {
  return `export default class ${className} extends Actor {
  override beginPlay() {
    Engine.Input.${call}("${reference}", {
      started: (input) => this.report("started", input),
      held: (input) => this.report("held", input),
      released: (input) => this.report("released", input),
    });
  }
  report(phase: string, input: { value: unknown; heldSeconds: number; lastHeldSeconds: number }) {
    this.log(phase);
    this.log(input.value);
    this.log(input.heldSeconds);
    this.log(input.lastHeldSeconds);
  }
}
`;
}

type Session = {
  runtime: RuntimeDriver;
  logs: () => string[];
  errors: () => string[];
  diagnostics: () => Array<Extract<CommandMessage, { type: "diagnostic" }>>;
  /** Pushes `events` for the next tick, then runs it. */
  step: (...events: Array<Omit<RawInputEvent, "tick">>) => void;
};

async function session(scripts: readonly ScriptBundleEntry[], actors?: SerializedActor[]): Promise<Session> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, dt: DT, inputAssets: ASSETS, onCommand: (command) => commands.push(command),
    ...(actors ? { playSceneGuid: "input-scene", playScene: { ...createDefaultScene(), actors } } : {}),
  });
  await runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
  if (actors) await runtime.realizePlayWorld();
  runtime.start();
  let tick = 0;
  return {
    runtime,
    logs: () => commands.flatMap((command) => command.type === "log" && command.severity === "log" && (command.category === "Code" || command.category === "Script") ? [command.message] : []),
    errors: () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : command.type === "log" && command.severity === "error" ? [command.message] : []),
    diagnostics: () => commands.flatMap((command) => command.type === "diagnostic" ? [command] : []),
    step: (...events) => {
      runtime.pushInput(events.map((event) => ({ ...event, tick }) as RawInputEvent));
      runtime.tick();
      tick++;
    },
  };
}

const key = (code: string, phase: "down" | "up") => ({ kind: "key" as const, code, phase });

/** Runs `scripts`, spawns one actor of `classId`, plays `sequence` (one entry per tick) and returns the logs. */
async function play(scripts: readonly ScriptBundleEntry[], classId: string, sequence: ReadonlyArray<ReadonlyArray<Omit<RawInputEvent, "tick">>>, before?: (session: Session, actor: Actor) => void) {
  const run = await session(scripts);
  try {
    const actor = run.runtime.spawnScriptedActor({ classId })!;
    before?.(run, actor);
    for (const events of sequence) run.step(...events);
    expect(run.errors()).toEqual([]);
    return run.logs();
  } finally {
    run.runtime.stop();
  }
}

/** Space held for three ticks, then released. */
const JUMP_SEQUENCE = [[key("Space", "down")], [], [], [key("Space", "up")], []];
const JUMP_LOGS = [
  "started", "true", "0", "0",
  "held", "true", "0", "0",
  "held", "true", "0.25", "0",
  "held", "true", "0.5", "0",
  "released", "false", "0", "0.75",
];

describe("Engine.Input.bindAction and bindAxis", () => {
  it("run an action's Started, Held and Released with its values, as Event Input Action does", async () => {
    const graph = await play([graphInputClass("GraphJump", "input.actionEvent", { Name: "Jump", Asset: "jump" })], "GraphJump", JUMP_SEQUENCE);
    const code = await play(await codeBundles([{ name: "CodeJump", source: codeInputSource("CodeJump", "bindAction", JUMP) }]), "CodeJump", JUMP_SEQUENCE);
    expect(graph).toEqual(JUMP_LOGS);
    expect(code).toEqual(JUMP_LOGS);
  });

  it("run a 1D axis's phases with its number, as Event Input Axis does", async () => {
    // Right, then left too (they cancel out), then left alone, then nothing.
    const sequence = [[key("KeyD", "down")], [], [key("KeyA", "down")], [key("KeyD", "up")], [], [key("KeyA", "up")]];
    const expected = [
      "started", "1", "0", "0",
      "held", "1", "0", "0",
      "held", "1", "0.25", "0",
      "released", "0", "0", "0.5",
      "started", "-1", "0", "0.5",
      "held", "-1", "0", "0.5",
      "held", "-1", "0.25", "0.5",
      "released", "0", "0", "0.5",
    ];
    const graph = await play([graphInputClass("GraphSteer", "input.axisEvent", { Name: "Steer", Asset: "steer" }, "1d")], "GraphSteer", sequence);
    const code = await play(await codeBundles([{ name: "CodeSteer", source: codeInputSource("CodeSteer", "bindAxis", STEER) }]), "CodeSteer", sequence);
    expect(graph).toEqual(expected);
    expect(code).toEqual(expected);
  });

  it("run a 2D axis's phases with its X and Y, as Event Input Axis does", async () => {
    const sequence = [[key("KeyW", "down")], [key("KeyD", "down")], [key("KeyW", "up"), key("KeyD", "up")]];
    const expected = [
      "started", "{x: 0, y: 1}", "0", "0",
      "held", "{x: 0, y: 1}", "0", "0",
      // W+D is clamped to length 1.
      "held", "{x: 0.707107, y: 0.707107}", "0.25", "0",
      "released", "{x: 0, y: 0}", "0", "0.5",
    ];
    const graph = await play([graphInputClass("GraphMove", "input.axisEvent", { Name: "Move", Asset: "move" }, "2d")], "GraphMove", sequence);
    const code = await play(await codeBundles([{ name: "CodeMove", source: codeInputSource("CodeMove", "bindAxis", MOVE) }]), "CodeMove", sequence);
    expect(graph).toEqual(expected);
    expect(code).toEqual(expected);
  });

  it("give Started the value that started it and Released the value at rest, also when both come in one tick", async () => {
    // A tap between two ticks; then a press, and in a later tick a release and a press the other way.
    const play2 = async (name: string, type: "input.actionEvent" | "input.axisEvent", input: { Name: string; Asset: string }, bind: "bindAction" | "bindAxis", reference: string, valueType: "1d" | "2d" | undefined, press: string, other: string) => {
      const sequence = [[key(press, "down"), key(press, "up")], [], [key(press, "down")], [key(press, "up"), key(other, "down")]];
      const phases = (logs: string[]) => logs.flatMap((_, i) => i % 4 === 0 ? [`${logs[i]} ${logs[i + 1]}`] : []);
      const graph = phases(await play([graphInputClass(`Graph${name}`, type, input, valueType)], `Graph${name}`, sequence));
      const code = phases(await play(await codeBundles([{ name: `Code${name}`, source: codeInputSource(`Code${name}`, bind, reference) }]), `Code${name}`, sequence));
      expect(code).toEqual(graph);
      return graph;
    };
    const tapped = (on: string, off: string, then: string) => [`started ${on}`, `released ${off}`, `started ${on}`, `held ${on}`, `released ${off}`, `started ${then}`, `held ${then}`];
    expect(await play2("TapJump", "input.actionEvent", { Name: "Jump", Asset: "jump" }, "bindAction", JUMP, undefined, "Space", "Space")).toEqual(tapped("true", "false", "true"));
    expect(await play2("TapSteer", "input.axisEvent", { Name: "Steer", Asset: "steer" }, "bindAxis", STEER, "1d", "KeyD", "KeyA")).toEqual(tapped("1", "0", "-1"));
    expect(await play2("TapMove", "input.axisEvent", { Name: "Move", Asset: "move" }, "bindAxis", MOVE, "2d", "KeyW", "KeyD")).toEqual(tapped("{x: 0, y: 1}", "{x: 0, y: 0}", "{x: 1, y: 0}"));
  });

  it("receive nothing while the actor does not tick or the game is paused, as graph input events, unless it ticks on pause", async () => {
    const sequence = [[key("Space", "down")], [], [key("Space", "up")], []];
    const rules = (run: Session, actor: Actor) => {
      actor.tickEnabled = false;
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      actor.tickEnabled = true;
      run.runtime.setGamePaused(true);
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      actor.tickOnPause = true;
    };
    // Heard only once the actor ticks on pause: the presses while it did not tick, or was paused, never reach it.
    const graph = await play([graphInputClass("GraphJump", "input.actionEvent", { Name: "Jump", Asset: "jump" })], "GraphJump", sequence, rules);
    const code = await play(await codeBundles([{ name: "CodeJump", source: codeInputSource("CodeJump", "bindAction", JUMP) }]), "CodeJump", sequence, rules);
    expect(graph.filter((_, index) => index % 4 === 0)).toEqual(["started", "held", "held", "released"]);
    expect(code).toEqual(graph);
  });

  it("unbind with the function bind returns, bind a handlers object once, and end with the object or a reload", async () => {
    const bundles = await codeBundles([{ name: "Binder", source: `export default class Binder extends Actor {
  unbind: any = null;
  override beginPlay() {
    const handlers = { started: () => this.log("started", Engine.Object.getDisplayName(this.self)) };
    this.unbind = Engine.Input.bindAction("${JUMP}", handlers);
    this.log("same unbind", Engine.Input.bindAction("${JUMP}", handlers) === this.unbind);
  }
  stop() { this.unbind(); }
}
` }]);
    const run = await session(bundles);
    try {
      const first = run.runtime.spawnScriptedActor({ classId: "Binder", variables: { name: "First" } })!;
      const second = run.runtime.spawnScriptedActor({ classId: "Binder", variables: { name: "Second" } })!;
      const third = run.runtime.spawnScriptedActor({ classId: "Binder", variables: { name: "Third" } })!;
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      scriptHost(run.runtime).invokeEngineFunction(first, "Stop", {});
      run.runtime.getWorld().destroyActor(second.guid);
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      expect(run.logs()).toEqual([
        "same unbind true", "same unbind true", "same unbind true",
        "started First", "started Second", "started Third",
        "started Third",
      ]);
      // Loading the same scripts again is no reload: the third actor's binding stays.
      await run.runtime.loadScripts(bundles.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      expect(run.logs().slice(7)).toEqual(["started Third"]);
      // A reload (a changed module) drops every Code binding: the third actor hears nothing more.
      await run.runtime.loadScripts(bundles.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-"), source: `${script.source}\n// edited` })));
      run.step(key("Space", "down"));
      expect(run.logs()).toHaveLength(8);
      expect(third.destroyed).toBe(false);
      expect(run.errors()).toEqual([]);
    } finally {
      run.runtime.stop();
    }
  });

  it("run each handler as a call on the binding object: this.ctx, Engine's Self defaults and await work", async () => {
    const bundles = await codeBundles([{ name: "Hopper", source: `export default class Hopper extends Actor {
  override beginPlay() {
    Engine.Transform.setActorLocation(this.self, { x: 4, y: 0, z: 0 });
    Engine.Input.bindAction("${JUMP}", {
      started: async (input) => {
        this.log("self", this.ctx.self === this.self, Engine.Transform.getActorLocation().x);
        await Engine.Timers.delay(0.25);
        this.log("after", this.ctx.self === this.self, Engine.Transform.getActorLocation().x, input.value);
      },
    });
  }
}
` }]);
    const run = await session(bundles);
    try {
      run.runtime.spawnScriptedActor({ classId: "Hopper" });
      run.step(key("Space", "down"));
      for (let turn = 0; turn < 3; turn++) {
        run.step();
        for (let micro = 0; micro < 12; micro++) await Promise.resolve();
      }
      expect(run.logs()).toEqual(["self true 4", "after true 4 true"]);
      expect(run.errors()).toEqual([]);
    } finally {
      run.runtime.stop();
    }
  });

  it("cannot bind in a constructor or in a class with no object, with the errors GlobalEvents gives", async () => {
    const bundles = await codeBundles([
      { name: "Early", source: `export default class Early extends Actor {
  constructor() {
    super();
    try { Engine.Input.bindAction("${JUMP}", {}); } catch (error) { globalThis.__inputBindError = String(error); }
  }
  override beginPlay() {}
}
` },
      { name: "Bind_jump", parent: "DebugCommand", source: `export default class Bind_jump extends DebugCommand {
  override run(): string {
    try { Engine.Input.bindAction("${JUMP}", { started: () => {} }); return "bound"; } catch (error) { return String(error); }
  }
}
` },
    ]);
    const run = await session(bundles);
    try {
      run.runtime.spawnScriptedActor({ classId: "Early" });
      expect((globalThis as { __inputBindError?: string }).__inputBindError).toBe(`Error: ${CODE_API_OUTSIDE_CALL}`);
      const host = (run.runtime as unknown as { scriptHost: { invokeCommand(classId: string, args: Record<string, unknown>): { output: string } } }).scriptHost;
      expect(host.invokeCommand("Bind_jump", {}).output).toBe("Error: Engine.Input.bindAction: only a class with an object can receive Jump (Bind_jump line 3).");
    } finally {
      run.runtime.stop();
      delete (globalThis as { __inputBindError?: string }).__inputBindError;
    }
  });

  it("refuse a reference that is no input of the kind, and accept the value an Input pin holds", async () => {
    const { bundles } = await compileCode([{ name: "Picky", source: `export default class Picky extends Actor {
  override beginPlay() {
    const pick = (value: string) => value;
    for (const attempt of [
      () => Engine.Input.bindAxis(pick("${JUMP}"), {}),
      () => Engine.Input.bindAction(pick("assets/Gone.input.hasset#gone"), {}),
      () => Engine.Input.bindAction({ Name: "Jump", Asset: "jump" }, { started: () => this.log("pin value") }),
      () => Engine.Input.bindAction(pick("jump"), { started: () => this.log("guid") }),
    ]) {
      try { attempt(); } catch (error) { this.log(String(error)); }
    }
  }
}
` }]);
    const run = await session(bundles);
    try {
      run.runtime.spawnScriptedActor({ classId: "Picky" });
      run.step(key("Space", "down"));
      expect(run.logs()).toEqual([
        "Error: Engine.Input.bindAxis: Jump is not an Input Axis (Picky line 5).",
        "Error: Engine.Input.bindAction: assets/Gone.input.hasset is not an Input Action of this game (Picky line 6).",
        "pin value",
        "guid",
      ]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("the other input events in Code", () => {
  it("bindAnyKey runs for each key pressed this tick, as Event On Any Key Pressed does", async () => {
    const graph = new GraphBuilder();
    graph.logs(graph.node("any", "input.onAnyKeyPressed"), "execOut", "key", ["key"]);
    const sequence = [[key("KeyJ", "down"), key("Space", "down")], [key("KeyJ", "up")], [{ kind: "pointer" as const, pointerId: 1, phase: "down" as const, x: 1, y: 2, button: 0 }]];
    const expected = ["key", "KeyJ", "key", "Space", "key", "MouseLeft"];
    expect(await play([graph.bundle("GraphAny")], "GraphAny", sequence)).toEqual(expected);
    expect(await play(await codeBundles([{ name: "CodeAny", source: `export default class CodeAny extends Actor {
  override beginPlay() {
    Engine.Input.bindAnyKey((input) => { this.log("key"); this.log(input.key); });
  }
}
` }]), "CodeAny", sequence)).toEqual(expected);
  });

  it("bindGamepadConnected and bindGamepadDisconnected run with the pad's index, as their events do", async () => {
    const graph = new GraphBuilder();
    graph.logs(graph.node("on", "input.onGamepadConnected"), "execOut", "connected", ["index"]);
    graph.logs(graph.node("off", "input.onGamepadDisconnected"), "execOut", "disconnected", ["index"]);
    const sequence = [[{ kind: "gamepad" as const, gamepadIndex: 2, axes: [], buttons: [] }], [], [{ kind: "gamepadDisconnect" as const, gamepadIndex: 2 }]];
    const expected = ["connected", "2", "disconnected", "2"];
    expect(await play([graph.bundle("GraphPads")], "GraphPads", sequence)).toEqual(expected);
    expect(await play(await codeBundles([{ name: "CodePads", source: `export default class CodePads extends Actor {
  override beginPlay() {
    Engine.Input.bindGamepadConnected((pad) => { this.log("connected"); this.log(pad.index); });
    Engine.Input.bindGamepadDisconnected((pad) => { this.log("disconnected"); this.log(pad.index); });
  }
}
` }]), "CodePads", sequence)).toEqual(expected);
  });

  it("bindTouch runs began, moved and ended with each touch's values, as the touch events do", async () => {
    const graph = new GraphBuilder();
    graph.logs(graph.node("began", "input.onTouchBegan"), "execOut", "began", ["finger", "position"]);
    graph.logs(graph.node("moved", "input.onTouchMoved"), "execOut", "moved", ["finger", "position", "delta"]);
    graph.logs(graph.node("ended", "input.onTouchEnded"), "execOut", "ended", ["finger", "position", "cancelled"]);
    const touch = (phase: "down" | "move" | "up", x: number) => ({ kind: "pointer" as const, pointerType: "touch" as const, pointerId: 7, phase, x, y: 20, button: 0 });
    const sequence = [[touch("down", 10)], [touch("move", 30)], [touch("up", 30)]];
    const expected = [
      "began", "0", "{x: 10, y: 20}",
      "moved", "0", "{x: 30, y: 20}", "{x: 20, y: 0}",
      "ended", "0", "{x: 30, y: 20}", "false",
    ];
    const graphLogs = await play([graph.bundle("GraphTouch")], "GraphTouch", sequence);
    const codeLogs = await play(await codeBundles([{ name: "CodeTouch", source: `export default class CodeTouch extends Actor {
  override beginPlay() {
    Engine.Input.bindTouch({
      began: (touch) => { this.log("began"); this.log(touch.finger); this.log(touch.position); },
      moved: (touch) => { this.log("moved"); this.log(touch.finger); this.log(touch.position); this.log(touch.delta); },
      ended: (touch) => { this.log("ended"); this.log(touch.finger); this.log(touch.position); this.log(touch.cancelled); },
    });
  }
}
` }]), "CodeTouch", sequence);
    expect(graphLogs).toEqual(expected);
    expect(codeLogs).toEqual(expected);
  });
});

describe("reading input in Code", () => {
  it("getActionValue, getAxisValue, isKeyDown and getPressedKeys read this tick's input", async () => {
    const bundles = await codeBundles([{ name: "Reader", source: `export default class Reader extends Actor {
  override tick(deltaSeconds: number) {
    const jump = Engine.Input.getActionValue("${JUMP}");
    const move = Engine.Input.getAxisValue("${MOVE}");
    this.log(JSON.stringify(jump), JSON.stringify(move.value), Engine.Input.isKeyDown("Space"), Engine.Input.getPressedKeys().join(","));
  }
}
` }]);
    const run = await session(bundles);
    try {
      run.runtime.spawnScriptedActor({ classId: "Reader" });
      const seen: string[] = [];
      for (const events of [[key("Space", "down"), key("KeyW", "down")], [], [key("Space", "up")]]) {
        run.step(...events);
        const resolved = run.runtime.getResolvedInput().inputs;
        const { value, started, held, released, heldSeconds, lastHeldSeconds } = resolved.jump!;
        seen.push(`${JSON.stringify({ value, started, held, released, heldSeconds, lastHeldSeconds })} ${JSON.stringify(resolved.move!.value)} ${String(held)} ${run.runtime.getResolvedInput().pressedKeys.join(",")}`);
      }
      expect(run.logs()).toEqual(seen);
      expect(run.logs()).toEqual([
        "{\"value\":true,\"started\":true,\"held\":true,\"released\":false,\"heldSeconds\":0,\"lastHeldSeconds\":0} {\"x\":0,\"y\":1} true Space,KeyW",
        "{\"value\":true,\"started\":false,\"held\":true,\"released\":false,\"heldSeconds\":0.25,\"lastHeldSeconds\":0} {\"x\":0,\"y\":1} true ",
        "{\"value\":false,\"started\":false,\"held\":false,\"released\":true,\"heldSeconds\":0,\"lastHeldSeconds\":0.5} {\"x\":0,\"y\":1} false ",
      ]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("rebinding in Code", () => {
  it("takes an input by its Asset Reference, as loadAsset gives it and as an Input pin holds it", async () => {
    const source = `export default class Menu extends Actor {
  override beginPlay() {
    this.log(Engine.Input.getInputBindings("${JUMP}").map((binding) => binding.Key).join());
    this.log(Engine.Input.addInputActionBinding("${JUMP}", "KeyE"));
    this.log(Engine.Input.addInputAxisBinding({ Name: "Steer", Asset: "steer" }, "KeyL"));
    this.log(Engine.Input.getInputBindings("jump").map((binding) => binding.Key).join());
    const saved = Engine.Input.exportInputBindings();
    this.log(Engine.Input.removeInputActionBinding("${JUMP}", "Space"), Engine.Input.resetInputBindings("${JUMP}"), Engine.Input.getInputBindings("${JUMP}").length);
    this.log(Engine.Input.importInputBindings(saved), Engine.Input.getInputBindings("${JUMP}").length);
    this.log(Engine.Input.addInputActionBinding("assets/Gone.input.hasset#gone", "KeyE"));
  }
  override tick() { if (Engine.Input.isInputActionHeld("${JUMP}")) this.log("held"); }
}
`;
    expect(codeAssetReferences(source)).toEqual(expect.arrayContaining([{ guid: "jump", required: true }, { guid: "gone", required: true }]));
    const bundles = (await compileCode([{ name: "Menu", source }])).bundles;
    expect(await play(bundles, "Menu", [[key("KeyE", "down")], [key("KeyE", "up")]])).toEqual(
      ["Space", "true", "true", "Space,KeyE", "true true 1", "true 2", "false", "held"]);
  });
});

it("the Rebinding page's Code example adds the key to the input", async () => {
  const text = docsCodeBlock("input/rebinding.md › Rebinding nodes › 1").replace("assets/Jump.inputaction.hasset#4b1e…", JUMP);
  const [bundle] = await codeBundles([{ name: "Menu", source: `export default class Menu extends Actor {
  override beginPlay() {
    ${text}
    this.log(Engine.Input.getInputBindings("${JUMP}").map((binding) => binding.Key).join());
  }
}
` }]);
  expect(await play([bundle!], "Menu", [])).toEqual(["Space,KeyE"]);
});

describe("the input rules in Code", () => {
  it("run in calls written over several lines with a trailing comma", async () => {
    const run = await session(await codeBundles([{ name: "Reader", source: `export default class Reader extends Actor {
  override beginPlay() {
    Engine.Input.bindAction(
      "${JUMP}",
      { started: () => this.log("jump") }, // once
    );
  }
  override tick(deltaSeconds: number) {
    const jump = Engine.Input.getActionValue(
      "${JUMP}",
    );
    this.log(jump.held);
  }
}
` }]));
    try {
      run.runtime.spawnScriptedActor({ classId: "Reader" });
      run.step(key("Space", "down"));
      expect(run.logs()).toEqual(["jump", "true"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("getActionValue and getAxisValue follow the modifier rule, the 2D length clamp and a stick's dead zone; isKeyDown reads the key", async () => {
    const bundles = await codeBundles([{ name: "RuleReader", source: `export default class RuleReader extends Actor {
  override tick(deltaSeconds: number) {
    const aim = Engine.Input.getAxisValue("${AIM}").value as { x: number; y: number };
    this.log(Engine.Input.getActionValue("${WALK}").held, Engine.Input.getActionValue("${SPRINT}").held, Engine.Input.isKeyDown("KeyE"),
      JSON.stringify(Engine.Input.getAxisValue("${MOVE}").value), aim.x.toFixed(4), aim.y.toFixed(4));
  }
}
` }]);
    const run = await session(bundles);
    try {
      run.runtime.spawnScriptedActor({ classId: "RuleReader" });
      run.step(key("KeyE", "down"), key("KeyW", "down"), key("KeyD", "down"));
      run.step(key("ShiftLeft", "down"), { kind: "gamepad", gamepadIndex: 0, buttons: [], axes: [0.14, -0.14] } as Omit<RawInputEvent, "tick">);
      run.step(key("ShiftLeft", "up"));
      const diagonal = JSON.stringify({ x: 1 / Math.SQRT2, y: 1 / Math.SQRT2 });
      expect(run.logs()).toEqual([
        `true false true ${diagonal} 0.0000 0.0000`,
        // Shift: Walk (E) yields to Sprint (Shift+E); the key is still down. The stick's length is past its dead zone.
        `false true true ${diagonal} 0.0399 0.0399`,
        `true false true ${diagonal} 0.0399 0.0399`,
      ]);
    } finally {
      run.runtime.stop();
    }
  });

  it("bindAction runs Released and Started as Shift moves E from Walk to Sprint, as Event Input Action does", async () => {
    const sequence = [[key("KeyE", "down")], [key("ShiftLeft", "down")], [key("ShiftLeft", "up")], [key("KeyE", "up")]];
    const graph = await play([graphInputClass("GraphWalk", "input.actionEvent", { Name: "Walk", Asset: "walk" })], "GraphWalk", sequence);
    const code = await play(await codeBundles([{ name: "CodeWalk", source: codeInputSource("CodeWalk", "bindAction", WALK) }]), "CodeWalk", sequence);
    const expected = [
      "started", "true", "0", "0",
      "held", "true", "0", "0",
      "released", "false", "0", "0.25",
      "started", "true", "0", "0.25",
      "held", "true", "0", "0.25",
      "released", "false", "0", "0.25",
    ];
    expect(graph).toEqual(expected);
    expect(code).toEqual(expected);
  });
});

describe("input references when Code compiles", () => {
  it("record a literal reference as a required dependency, as an Event Input node's asset is", () => {
    const source = `export default class Mover extends Actor {
  override beginPlay() {
    Engine.Input.bindAction("${JUMP}", {});
    Engine.Input.getAxisValue("${MOVE}");
    Engine.Input.bindAxis(this.pick(), {});
  }
}`;
    expect(codeAssetReferences(source)).toEqual([{ guid: "jump", required: true }, { guid: "move", required: true }]);
  });

  it("warn about a missing reference, one of the wrong kind and one built at run time, naming each", async () => {
    const { bundles, diagnostics } = await compileCode([{ name: "Warned", source: `export default class Warned extends Actor {
  override beginPlay() {
    Engine.Input.bindAction("assets/Gone.input.hasset#gone", {});
    Engine.Input.bindAxis("${JUMP}", {});
    Engine.Input.getActionValue("assets/Scored.globalevent.hasset#scored");
    Engine.Input.bindAction(this.pick(), {});
  }
  pick(): string { return "${JUMP}"; }
}` }]);
    expect(bundles).toHaveLength(1);
    expect(diagnostics.map((entry) => [entry.code, entry.severity, entry.bodyLine, entry.message])).toEqual([
      ["code.input_missing", "warning", 3, "Line 3: No asset has the reference assets/Gone.input.hasset#gone, so bindAction fails when it runs."],
      ["code.input_kind", "warning", 4, "Line 4: Expected Input Axis, but assets/Jump.input.hasset is Input Action: bindAxis fails when it runs."],
      ["code.input_kind", "warning", 5, "Line 5: Expected Input Action, but assets/Scored.globalevent.hasset is Global Event: getActionValue fails when it runs."],
      ["code.input_dynamic", "warning", 6, "Line 6: This input reference is not a literal, so the input may be missing from an exported game."],
    ]);
  });
});

describe("the Classes in Code page's Input section", () => {
  it("compiles and runs its example", async () => {
    const example = docsCodeBlock("scripting/code.md › Input in code › 1")
      .replaceAll("assets/Jump.inputaction.hasset#4b1e…", JUMP).replaceAll("assets/Move.inputaxis.hasset#77aa…", MOVE);
    const bundles = await codeBundles([{ name: "Runner", source: `export default class Runner extends Actor {\n${example}\n}\n` }]);
    const logs = await play(bundles, "Runner", [[key("Space", "down"), key("KeyD", "down")], [], [key("Space", "up")]]);
    expect(logs).toEqual(["jump", "move 1 0", "boost", "move 1 0", "boost", "landed after 0.5", "move 1 0"]);
  });
});

describe("the Mouse look page's Code", () => {
  it("turns the Spring Arm beside it by the mouse's movement, up and down no further than 60 degrees", async () => {
    const source = docsCodeBlock("input/mouse-look.md › The same in Code › 1").replace("assets/Look.inputaxis.hasset#8c02…", LOOK);
    const bundles = await codeBundles([
      { name: "MouseLook", parent: "ActorComponent", source },
      { name: "ArmProbe", parent: "ActorComponent", source: `export default class ArmProbe extends ActorComponent {
  constructor() {
    super();
    this.tickEnabled = true;
  }
  override tick() {
    const { pitch, yaw } = Engine.Transform.getComponentWorldRotation(this.ctx.getComponent(this.owner, "SpringArmComponent")!);
    this.log(\`\${pitch.toFixed(1)} \${yaw.toFixed(1)}\`);
  }
}
` },
    ]);
    const run = await session(bundles.map((bundle) => ({ ...bundle, assetGuid: `${bundle.classId}-guid` })), [
      createActor("player", "Player", { components: [
        { id: "arm", classId: "SpringArmComponent", properties: {} },
        { id: "look", classId: "CodeComponent", properties: { codeGuid: "MouseLook-guid" } },
        { id: "probe", classId: "CodeComponent", properties: { codeGuid: "ArmProbe-guid" } },
      ] }),
    ]);
    const moved = (dx: number, dy: number) => ({ kind: "mouseMove" as const, dx, dy });
    try {
      run.step();
      run.step(moved(40, 0));
      run.step();
      // Movement up the screen is positive: the arm sinks, so its camera looks up.
      run.step(moved(-10, 20));
      run.step(moved(0, 400));
      run.step(moved(0, -400));
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["15.0 0.0", "15.0 20.0", "15.0 20.0", "5.0 15.0", "-60.0 15.0", "60.0 15.0"]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("input bound from a Behaviour Tree node class", () => {
  it("is refused with an error naming the class and line when the tree's actor runs no script, as it would never tick", async () => {
    const code = await compileCode([{ name: "Watch", parent: "BTTask", source: `export default class Watch extends BTTask {
  override activate(): "success" | "failure" | "running" {
    Engine.Input.bindAction("${JUMP}", { started: () => this.log("jump seen by", this.self === this.ctx.self) });
    return "running";
  }
}
` }]);
    expect(code.diagnostics).toEqual([]);
    // A plain Actor placed in the scene: its class runs no script, so it has no tick of its own.
    const run = await session(code.bundles, [createActor("ai", "AI", { classId: "Actor" })]);
    try {
      const ai = run.runtime.getWorld().getActors().find((actor) => actor.getVariable("name") === "AI")!;
      const extras = { btFinish: () => {}, btEvaluate: () => {}, getBlackboard: () => undefined, setBlackboard: () => {} };
      (run.runtime as unknown as { scriptHost: { invokeBtEvent(classId: string, event: string, self: unknown, dt: number, extras: unknown): boolean } })
        .scriptHost.invokeBtEvent("Watch", "onActivate", ai, 0, extras);
      run.step();
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      expect(run.diagnostics().map((entry) => [entry.message, entry.bodyLine])).toEqual([
        ["Watch binds input on an object whose class (Actor) runs no script, so it never ticks and the binding would never run. Bind input in a class of that object.", 3],
      ]);
      expect(run.logs()).toEqual([]);
    } finally {
      run.runtime.stop();
    }
  });

  it("runs on the tree's actor in its input phase when the actor's class runs a script", async () => {
    const code = await compileCode([
      { name: "Watch", parent: "BTTask", source: `export default class Watch extends BTTask {
  override activate(): "success" | "failure" | "running" {
    Engine.Input.bindAction("${JUMP}", { started: () => this.log("jump seen by", this.self === this.ctx.self) });
    return "running";
  }
}
` },
      { name: "Brain", parent: "Actor", source: "export default class Brain extends Actor {\n  override beginPlay() {}\n}\n" },
    ]);
    expect(code.diagnostics).toEqual([]);
    const run = await session(code.bundles);
    try {
      const ai = run.runtime.spawnScriptedActor({ classId: "Brain" })!;
      const extras = { btFinish: () => {}, btEvaluate: () => {}, getBlackboard: () => undefined, setBlackboard: () => {} };
      (run.runtime as unknown as { scriptHost: { invokeBtEvent(classId: string, event: string, self: unknown, dt: number, extras: unknown): boolean } })
        .scriptHost.invokeBtEvent("Watch", "onActivate", ai, 0, extras);
      run.step();
      run.step(key("Space", "down"));
      run.step(key("Space", "up"));
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["jump seen by true"]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("the Feature Test's Code input", () => {
  it("counts Pulse presses and slides its owner with Nudge, twice as fast with Left Shift, and does nothing with no input", async () => {
    const code = await compileCode([{ name: "FT_CodeInput", parent: "ActorComponent", source: featureTestCodeInputSource(JUMP, MOVE) }]);
    expect(code.diagnostics).toEqual([]);
    const run = await session(code.bundles.map((bundle) => ({ ...bundle, assetGuid: "input-guid" })), [
      createActor("host", "Host", { components: [{ id: "input", classId: "CodeComponent", properties: { codeGuid: "input-guid" } }] }),
    ]);
    try {
      const host = run.runtime.getWorld().getActors().find((actor) => actor.getVariable("name") === "Host")!;
      const x = () => host.transform.position.x;
      run.step();
      run.step();
      expect([x(), run.logs()]).toEqual([0, []]);
      run.step(key("KeyD", "down"));
      expect(x()).toBe(25);
      run.step(key("ShiftLeft", "down"), key("Space", "down"));
      expect(x()).toBe(75);
      run.step(key("Space", "up"), key("KeyD", "up"), key("ShiftLeft", "up"));
      expect(x()).toBe(75);
      expect(run.logs()).toEqual(["FT_CodeInput pulse 1"]);
      expect(host.components[0]!.getVariable("$Last Pulse Seconds")).toBe(0.25);
      expect(run.errors()).toEqual([]);
    } finally {
      run.runtime.stop();
    }
  });
});

function scriptHost(runtime: RuntimeDriver) {
  return (runtime as unknown as { scriptHost: { invokeEngineFunction(self: unknown, name: string, args: Record<string, unknown>): unknown } }).scriptHost;
}
