import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { classHeaderMeta, classVariableKey, createActor, createDefaultScene, createSessionSaveStorage, type SaveGameStorage, type SerializedActor, type SerializedGraph } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import {
  FEATURE_TEST_CODE_HOST_PINGED, FEATURE_TEST_CODE_SOURCES, featureTestCodeCommandGraph, featureTestCodeKnockerGraph, featureTestCodeHopTree, featureTestCodeHostGraph,
  featureTestCodeDialPanelGraph, featureTestCodePartsRigGraph, featureTestCodeReachSource,
} from "../lib/feature-test/code";
import { FEATURE_TEST_DESCRIBE, featureTestDataObjectGraph, featureTestMathLibraryGraph, featureTestScoreSubsystemGraph } from "../lib/feature-test/scripting";
import { codeHeaderMeta } from "../lib/code-compile";
import { collectClassGraphsForPalette } from "../lib/logic-graph-document";
import { codeGraphCompileClasses, compileCodeDocumentsWith, type CodeCompileDocument } from "./code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { codeParentCatalog } from "../lib/code-header";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry, validateSerializedGraph } from "./graph-validation";
import { GraphScriptCompileCache, classIdForGraphPath, compileGraphDocuments } from "./script-compiler";

type CodeDoc = { name: string; parent: string; source: string };

function documents(docs: readonly CodeDoc[]): CodeCompileDocument[] {
  return docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`,
    parentClassId: doc.parent,
    content: { source: doc.source },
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

async function session(scripts: ScriptBundleEntry[], actors: SerializedActor[] = [], gameInstanceClass?: string): Promise<{ runtime: RuntimeDriver; logs: () => string[]; commands: CommandMessage[] }> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "code-scene", playScene: { ...createDefaultScene(), actors }, ...(gameInstanceClass ? { gameInstanceClass } : {}),
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
  return { runtime, logs, commands };
}

/** Save storage with nothing saved. */
const EMPTY_SAVES: SaveGameStorage = {
  read: async () => null, write: async () => {}, remove: async () => {}, list: async () => [], withLock: (_key, operation) => operation(),
};

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

describe("Code assets compiled and run", () => {
  it("runs beginPlay, tick and destroyed once each per object, in order", async () => {
    const { bundles, diagnostics } = await compile([{
      name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  override beginPlay(): void {
    super.beginPlay();
    this.log("begin", this.self.classId);
  }
  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.log("tick", deltaSeconds.toFixed(4));
  }
  override destroyed() {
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

  it("reads itself as valid in destroyed(), as a graph's Event On Actor Destroyed does, and a wait started there never resumes", async () => {
    const { bundles, diagnostics } = await compile([{
      name: "Lamp", parent: "Actor", source: `export default class Lamp extends Actor {
  note = "still lit";
  override async destroyed() {
    this.log(String(Engine.Actor.isValid(this.self)), Engine.Actor.getActorName(this.self), this.note);
    Engine.Actor.destroyActor(this.self);
    await Engine.Timers.delay(0.05);
    this.log("after delay");
  }
}
`,
    }]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs, commands } = await session(bundles, [createActor("lamp-1", "Desk Lamp", { classId: "Lamp" })]);
    try {
      runtime.getWorld().destroyActor("lamp-1");
      for (let tick = 0; tick < 10; tick++) {
        runtime.tick();
        await settle();
      }
      expect(logs()).toEqual(["true Desk Lamp still lit"]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("strips override, and does not compile a class that replaces a parent's method without it", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "Marked", parent: "Actor", source: "export default class Marked extends Actor {\n  override beginPlay(): void { this.log(\"marked\"); }\n}\n" },
      { name: "Plain", parent: "Actor", source: "export default class Plain extends Actor {\n  beginPlay() { this.log(\"plain\"); }\n}\n" },
    ]);
    // The unmarked one is an error that names the fix, so it has no entry and stops Play.
    expect(diagnostics.map((entry) => [entry.assetGuid, entry.severity, entry.code, entry.message])).toEqual([
      ["assets/Plain.code.hasset", "error", "code.override_keyword", "Line 2: beginPlay overrides Actor's beginPlay; mark it override."],
    ]);
    expect(bundles.map((bundle) => bundle.classId)).toEqual(["Marked"]);
    expect(bundles[0]!.source).not.toMatch(/\boverride\b/);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Marked" });
      expect(logs()).toEqual(["marked"]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Code parent's method through super exactly once, parent first", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  override beginPlay() { this.log("Door.beginPlay"); }
  open() { return "door"; }
}` },
      { name: "SlidingDoor", parent: "Door", source: `export default class SlidingDoor extends Door {
  override beginPlay() {
    super.beginPlay();
    this.log("SlidingDoor.beginPlay", this.open());
  }
  override open() { return "sliding " + super.open(); }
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

  it("ticks a component class as its constructor sets tickEnabled and tickInterval", async () => {
    const source = (name: string, settings: string, parent = "ActorComponent") => `export default class ${name} extends ${parent} {
  constructor() {
    super();
    ${settings}
  }
  override tick(deltaSeconds: number) { this.log("${name}", deltaSeconds.toFixed(3)); }
}`;
    const { bundles } = await compile([
      { name: "Slow", parent: "ActorComponent", source: source("Slow", "this.tickInterval = 0.05;") },
      { name: "Off", parent: "ActorComponent", source: source("Off", "this.tickEnabled = false;") },
      { name: "OffChild", parent: "Slow", source: source("OffChild", "this.tickEnabled = false;", "Slow") },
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

  it("ticks an Actor class every step with no constructor, and as its constructor sets", async () => {
    const source = (name: string, constructor = "") => `export default class ${name} extends Actor {
  ${constructor}
  override tick(deltaSeconds: number) { this.log("${name}", deltaSeconds.toFixed(3)); }
}`;
    const { bundles } = await compile([
      { name: "Every", parent: "Actor", source: source("Every") },
      { name: "Never", parent: "Actor", source: source("Never", "constructor() { super(); this.tickEnabled = false; }") },
      { name: "Third", parent: "Actor", source: source("Third", "constructor() { super(); this.tickInterval = 0.05; }") },
    ]);
    const { runtime, logs } = await session(bundles);
    try {
      for (const classId of ["Every", "Never", "Third"]) runtime.spawnScriptedActor({ classId });
      for (let index = 0; index < 6; index++) runtime.tick();
      expect(logs().filter((line) => line.startsWith("Every"))).toHaveLength(6);
      expect(logs().filter((line) => line.startsWith("Never"))).toEqual([]);
      expect(logs().filter((line) => line.startsWith("Third"))).toEqual(["Third 0.050", "Third 0.050"]);
    } finally {
      runtime.stop();
    }
  });

  it("paces tickInterval in seconds exactly as a graph Class's Tick Interval, actors spread by spawn order", async () => {
    const dt = 0.2;
    const run = async (scripts: ScriptBundleEntry[], classId: string) => {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt, onCommand: (command) => commands.push(command),
        playSceneGuid: "code-scene", playScene: createDefaultScene() });
      await runtime.loadScripts(scripts);
      await runtime.realizePlayWorld();
      runtime.start();
      try {
        const actors = [0, 1, 2].map(() => runtime.spawnScriptedActor({ classId })!);
        for (let frame = 0; frame < 12; frame++) runtime.tick();
        return actors.map((actor) => (actor.getVariable("deltas") as number[] | undefined ?? []).map((delta) => delta.toFixed(3)));
      } finally {
        runtime.stop();
      }
    };
    // A graph Class with Tick Interval 0.5 (its Actor Defaults), each Event Tick recording its Delta Seconds.
    const graph = await run([{
      assetGuid: "graph", classId: "GraphTicker", parentClassId: "Actor", anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
      source: "export function onTick(ctx) { ctx.self.setVariable(\"deltas\", [...(ctx.self.getVariable(\"deltas\") ?? []), ctx.deltaSeconds]); }",
      actorDefaults: { tickInterval: 0.5 },
    }], "GraphTicker");
    const { bundles, diagnostics } = await compile([{ name: "CodeTicker", parent: "Actor", source: `export default class CodeTicker extends Actor {
  constructor() {
    super();
    this.tickInterval = 0.5;
  }
  override tick(deltaSeconds: number) {
    this.self.setVariable("deltas", [...(this.self.getVariable("deltas") ?? []), deltaSeconds]);
  }
}` }]);
    expect(diagnostics).toEqual([]);
    const code = await run(bundles, "CodeTicker");
    // Frames of 0.2 s: a tick on the first frame at or past each 0.5 s, with the game time since the last one.
    expect(graph[0]).toEqual(["0.600", "0.400", "0.600", "0.400"]);
    expect(graph.flat().length).toBeGreaterThan(0);
    expect(code).toEqual(graph);
  });

  it("runs physicsTick at every physics step, whatever tickEnabled and tickInterval say", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Floater", parent: "Actor", source: `export default class Floater extends Actor {
  constructor() {
    super();
    this.tickEnabled = false;
  }
  override tick(deltaSeconds: number) { this.log("tick", deltaSeconds); }
  override physicsTick(deltaSeconds: number) { this.log("physics", deltaSeconds.toFixed(4)); }
}` }]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Floater" });
      for (let frame = 0; frame < 3; frame++) runtime.tick();
      expect(logs().filter((line) => line.startsWith("tick"))).toEqual([]);
      expect(logs().filter((line) => line.startsWith("physics")).length).toBeGreaterThanOrEqual(3);
    } finally {
      runtime.stop();
    }
  });

  it("runs the constructor once, before Begin Play, and applies tick changes made at run time from the next step", async () => {
    const { bundles } = await compile([{
      name: "Pulse", parent: "Actor", source: `const made: string[] = [];
export default class Pulse extends Actor {
  count = 0;
  constructor() {
    super();
    made.push("constructor");
  }
  override beginPlay() { this.log(made.join(","), "begin", this.tickEnabled, this.tickInterval); }
  override tick(deltaSeconds: number) {
    this.count += 1;
    this.log("tick", this.count, deltaSeconds.toFixed(3));
    if (this.count === 2) this.tickInterval = 0.05;
    if (this.count === 4) this.tickEnabled = false;
  }
}`,
    }]);
    const { runtime, logs } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Pulse" });
      for (let index = 0; index < 12; index++) runtime.tick();
      expect(logs()).toEqual(["constructor begin true 0", "tick 1 0.017", "tick 2 0.017", "tick 3 0.050", "tick 4 0.050"]);
    } finally {
      runtime.stop();
    }
  });

  it("ticks an actor and the Game Instance while the game is paused when their code sets tickOnPause, and warns where it does nothing", async () => {
    const ticking = (name: string, base: string, set: string) => ({ name, parent: base, source: `export default class ${name} extends ${base} {
  constructor() { super(); ${set} }
  override tick(deltaSeconds: number) { this.log("${name}", this.tickOnPause); }
}` });
    const { bundles, diagnostics } = await compile([
      ticking("Match", "GameInstance", "this.tickOnPause = true;"),
      ticking("Clock", "Actor", "this.tickOnPause = true;"),
      ticking("Still", "Actor", ""),
    ]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles, [], "Match");
    try {
      runtime.spawnScriptedActor({ classId: "Clock" });
      runtime.spawnScriptedActor({ classId: "Still" });
      runtime.tick();
      expect(logs()).toEqual(["Match true", "Clock true", "Still false"]);
      runtime.setGamePaused(true);
      runtime.tick();
      expect(logs().slice(3)).toEqual(["Match true", "Clock true"]);
    } finally {
      runtime.stop();
    }
    const component = await compile([{ name: "Part", parent: "ActorComponent", source: "export default class Part extends ActorComponent {\n  constructor() { super(); this.tickOnPause = true; this.beginPlayOnLoad = false; }\n}" }]);
    expect(component.diagnostics.map((entry) => [entry.severity, entry.code, entry.message])).toEqual([
      ["warning", "code.tick_setting", "Line 2: tickOnPause does nothing here: only actors and the Game Instance have Tick on Pause."],
      ["warning", "code.tick_setting", "Line 2: beginPlayOnLoad does nothing here: only actors that a save can hold have Begin Play on Load."],
    ]);
  });

  it("runs beginPlay on an actor that Load Game makes, unless its constructor turns beginPlayOnLoad off", async () => {
    const saver = { id: "save", classId: "SaveGameComponent", properties: {} };
    const begins = (name: string, set: string) => ({ name, parent: "Actor", source: `export default class ${name} extends Actor {
  constructor() { super(); ${set} }
  override beginPlay() { this.log("${name}", this.beginPlayOnLoad, Engine.SaveGame.isLoading()); }
}` });
    const { bundles, diagnostics } = await compile([begins("Guard", ""), begins("Statue", "this.beginPlayOnLoad = false;")]);
    expect(diagnostics).toEqual([]);
    const { runtime, logs } = await session(bundles.map((bundle) => ({ ...bundle, components: [saver] })));
    const files = new Map<string, string>();
    const service = runtime.configureSaveGame({ projectId: "project", definition: { id: "progress", schemaVersion: 1, fields: [] }, storage: {
      read: async (key) => files.get(key) ?? null, write: async (key, text) => { files.set(key, text); }, remove: async (key) => { files.delete(key); },
      list: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)), withLock: async (_key, operation) => operation(),
    } });
    try {
      const made = ["Guard", "Statue"].map((classId) => runtime.spawnScriptedActor({ classId })!);
      expect(logs()).toEqual(["Guard true false", "Statue false false"]);
      expect(await service.saveGame()).toMatchObject({ ok: true });
      for (const actor of made) runtime.getWorld().destroyActor(actor.guid);
      runtime.tick();
      expect(await service.loadGame()).toMatchObject({ ok: true });
      expect(logs().slice(2)).toEqual(["Guard true true"]);
    } finally {
      runtime.stop();
    }
  });

  it("refuses this.ctx in the constructor, where no call runs", async () => {
    const { bundles } = await compile([{
      name: "Early", parent: "Actor", source: `export default class Early extends Actor {
  constructor() {
    super();
    try { this.ctx; } catch (error) { globalThis.__codeError = String(error); }
  }
  override beginPlay() {}
}`,
    }]);
    const { runtime } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Early" });
      runtime.tick();
      expect((globalThis as { __codeError?: string }).__codeError).toBe("Error: Early: this.ctx is only available while one of its methods runs (beginPlay, tick, a function a graph calls, …). Most often an async method was started without await, or a setTimeout or promise callback ran after the method returned: await or return the async call, and use Engine.Timers for later work.");
    } finally {
      runtime.stop();
      delete (globalThis as { __codeError?: string }).__codeError;
    }
  });

  it("backs fields with the object's variables: initialiser and instance value", async () => {
    const { bundles } = await compile([{
      name: "Lamp", parent: "Actor",
      source: `export default class Lamp extends Actor {
  brightness: number = 2;
  label = "lamp";
  items: string[] = this.makeItems();
  makeItems() { return ["a"]; }
  override beginPlay() {
    this.log(this.brightness, this.label, this.items.length);
    this.brightness += 1;
  }
}`,
    }]);
    expect(bundles[0]!.variables).toEqual([
      { id: "code:brightness", name: "Brightness", type: "float", defaultValue: 2 },
      { id: "code:label", name: "Label", type: "string", defaultValue: "lamp" },
      { id: "code:items", name: "Items", type: "string", container: "array" },
    ]);
    const { runtime, logs } = await session(bundles);
    try {
      const first = runtime.spawnScriptedActor({ classId: "Lamp" })!;
      const second = runtime.spawnScriptedActor({ classId: "Lamp", variables: { $Brightness: 40 } })!;
      expect(logs()).toEqual(["2 lamp 1", "40 lamp 1"]);
      expect(first.getVariable("$Brightness")).toBe(3);
      expect(second.getVariable("$Brightness")).toBe(41);
      expect(first.getVariable("$Items")).toEqual(["a"]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Code Component's class with the component as self, the actor as owner and its own variable values", async () => {
    const { bundles } = await compile([{
      name: "Spinner", parent: "ActorComponent", source: `export default class Spinner extends ActorComponent {
  speed = 90;
  override beginPlay() { this.log(this.self.classId, this.owner?.classId, this.speed); }
  override tick() { this.speed += 1; }
}`,
    }]);
    // Play keys each script by its asset's guid, which the component names.
    const scripts = bundles.map((bundle) => ({ ...bundle, assetGuid: "spinner-guid" }));
    const { runtime, logs } = await session(scripts, [
      createActor("a", "A", { components: [{ id: "code", classId: "CodeComponent", properties: { codeGuid: "spinner-guid" } }] }),
      createActor("b", "B", { components: [{ id: "code", classId: "CodeComponent", properties: { codeGuid: "spinner-guid" }, variables: { "code:speed": 5 } }] }),
      createActor("c", "C", { components: [{ id: "code", classId: "CodeComponent", properties: { codeGuid: null } }] }),
    ]);
    try {
      runtime.tick();
      expect(logs()).toEqual(["CodeComponent Actor 90", "CodeComponent Actor 5"]);
      const speeds = runtime.getWorld().getActors().flatMap((actor) => actor.components.filter((component) => component.classId === "CodeComponent")
        .map((component) => component.getVariable("$Speed")));
      expect(speeds).toEqual([91, 6, undefined]);
    } finally {
      runtime.stop();
    }
  });

  it("runs a Game Instance class's init and end", async () => {
    const { bundles } = await compile([{
      name: "Match", parent: "GameInstance", source: `export default class Match extends GameInstance {
  override init() { this.log("init"); }
  override end() { this.log("end"); }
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
  override async beginPlay() {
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

  it("reports a runtime error at the Code asset's source line and column, where a stripped type stood before it too", async () => {
    const { bundles } = await compile([{
      name: "Thrower", parent: "Actor", source: `export default class Thrower extends Actor {
  override beginPlay(): void {
    const target: any = null;
    const count: number = 2; target.boom(count as number);
  }
}`,
    }]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    // Play keys each script by its asset's guid; its anchors keep the path the editor opens.
    await runtime.loadScripts(bundles.map((bundle) => ({ ...bundle, assetGuid: "thrower-guid" })));
    runtime.start();
    try {
      runtime.spawnScriptedActor({ classId: "Thrower" });
      const diagnostic = commands.find((command): command is Extract<CommandMessage, { type: "diagnostic" }> => command.type === "diagnostic");
      // \`boom\` of \`target.boom(…)\` on line 4, column 37 as written (the strip removed \`: number\` before it).
      expect(diagnostic).toMatchObject({ assetGuid: "assets/Thrower.code.hasset", bodyLine: 4, bodyColumn: 37 });
      // The Session Report's entry carries it too.
      expect(runtime.getDiagnostics().entries()[0]).toMatchObject({ bodyLine: 4, bodyColumn: 37 });
    } finally {
      runtime.stop();
    }
  });

  it("reports a runtime error at the Code asset's source line", async () => {
    const { bundles } = await compile([{
      name: "Broken", parent: "Actor", source: `interface Unused { a: number }
export default class Broken extends Actor {
  override beginPlay(): void {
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
  override tick() { this.count += 1; this.log("${word}", this.count); }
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
  override beginPlay() { kept = this; }
  override tick() { if (kept) { const held = kept; kept = null; Promise.resolve().then(() => { try { held.ctx; } catch (error) { globalThis.__codeError = String(error); } }); } }
}`,
    }]);
    const { runtime } = await session(bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Leaky" });
      runtime.tick();
      await settle();
      expect((globalThis as { __codeError?: string }).__codeError).toBe("Error: Leaky: this.ctx is only available while one of its methods runs (beginPlay, tick, a function a graph calls, …). Most often an async method was started without await, or a setTimeout or promise callback ran after the method returned: await or return the async call, and use Engine.Timers for later work.");
    } finally {
      runtime.stop();
      delete (globalThis as { __codeError?: string }).__codeError;
    }
  });
});

describe("the Feature Test's Code showcase", () => {
  it("logs, turns its actor, blinks on a timer and runs its component, Physics Tick and its owner's Text Changed included, with the Code Component's Speed", async () => {
    const { bundles, diagnostics } = await compile([
      { name: "FT_CodeSpinner", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeSpinner },
      { name: "FT_CodeSpin", parent: "ActorComponent", source: FEATURE_TEST_CODE_SOURCES.FT_CodeSpin },
    ]);
    expect(diagnostics).toEqual([]);
    const scripts = bundles.map((bundle) => bundle.classId === "FT_CodeSpin" ? { ...bundle, assetGuid: "spin-guid" } : bundle);
    const { runtime, logs } = await session(scripts, [
      createActor("host", "Host", { components: [
        { id: "label", classId: "Text3DComponent", name: "Label", properties: { text: "" } },
        { id: "spin", classId: "CodeComponent", properties: { codeGuid: "spin-guid" }, variables: { "code:speed": 120 } },
      ] }),
    ]);
    try {
      const spinner = runtime.spawnScriptedActor({ classId: "FT_CodeSpinner" })!;
      for (let index = 0; index < 60; index++) runtime.tick();
      // The component's Set Text on its owner's label runs the Text Changed it hears (a component event in Code).
      expect(logs()).toEqual([
        "FT_CodeSpin turns Host at 120", "FT_CodeSpin heard Label say 120 degrees per second", "FT_CodeSpinner began at 90 degrees per second",
        // Its looping timer, a method passed as the event, cleared by its handle after the third.
        "FT_CodeSpinner blink 1", "FT_CodeSpinner blink 2", "FT_CodeSpinner blink 3", "FT_CodeSpinner stopped blinking: cleared",
      ]);
      const host = runtime.getWorld().getActors().find((entry) => entry.getVariable("name") === "Host")!;
      expect(host.components[0]!.getVariable("text")).toBe("120 degrees per second");
      expect(spinner.transform.rotation.y).not.toBe(0);
      expect(host.components[1]!.getVariable("$Turned Seconds")).toBeCloseTo(1, 5);
      // Each tick runs one physics step, and Physics Tick receives the step's length.
      expect(host.components[1]!.getVariable("$Physics Seconds")).toBeCloseTo(1, 5);
    } finally {
      runtime.stop();
    }
  });
});

describe("the Feature Test's Code commands", () => {
  it("runs ft_code_echo from its static debugCommand, and ft_code waits for the Spinner's async Boost, calls the Alarm's and the Host's dispatchers, the Code interface implementation and the Reach's typed method", async () => {
    const scored = "assets/FT_ScriptScored.globalevent.hasset#scored";
    const docs = [
      { name: "FT_CodeSpinner", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeSpinner },
      { name: "FT_CodeEcho", parent: "DebugCommand", source: FEATURE_TEST_CODE_SOURCES.FT_CodeEcho },
      { name: "FT_CodeDescribed", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeDescribed },
      { name: "FT_CodeWave", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeWave },
      { name: "FT_CodeAlarm", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeAlarm },
      { name: "FT_CodeLib", parent: "FunctionLibrary", source: FEATURE_TEST_CODE_SOURCES.FT_CodeLib },
      { name: "FT_CodeReach", parent: "Actor", source: featureTestCodeReachSource(scored) },
      { name: "FT_CodeKnock", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeKnock },
      { name: "FT_CodeDial", parent: "SceneLayerActor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeDial },
      { name: "FT_CodeParts", parent: "Actor", source: FEATURE_TEST_CODE_SOURCES.FT_CodeParts },
    ];
    const parents = new Map<string, string>([...docs.map((doc) => [doc.name, doc.parent] as const), ["FT_ScriptMathLib", "FunctionLibrary"], ["FT_CodeHost", "Actor"],
      ["FT_ScriptDataObject", "Object"], ["FT_GameScoreSubsystem", "GameSubsystem"], ["FT_CodeKnocker", "FT_CodeKnock"],
      ["FT_CodeDialPanel", "FT_CodeDial"], ["FT_CodePartsRig", "FT_CodeParts"]]);
    // The starter's Script Interface and graph Function Library, as their saved headers list them.
    const code = compileCodeDocumentsWith(await loadCodeTools(), documents(docs), {
      parentOf: (id) => parents.get(id) ?? null,
      codeClassIds: new Set(docs.map((doc) => doc.name)),
      parentCatalog: codeParentCatalog([
        ...docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, header: { type: "Code", name: doc.name, parentClass: doc.parent, payload: { codeClassName: doc.name } } })),
        { path: "assets/FT_ScriptMathLib.class.hasset", header: { type: "Class", name: "FT_ScriptMathLib", parentClass: "FunctionLibrary", payload: { functions: [{ id: "wave", name: "Wave", pins: [] }] } } },
        { path: "assets/FT_CodeHost.class.hasset", header: { type: "Class", name: "FT_CodeHost", parentClass: "Actor", payload: { dispatchers: [FEATURE_TEST_CODE_HOST_PINGED] } } },
        { path: "assets/FT_CodeDialPanel.class.hasset", header: { type: "Class", name: "FT_CodeDialPanel", parentClass: "FT_CodeDial", payload: {} } },
        { path: "assets/FT_ScriptDescribable.scriptinterface.hasset", header: { type: "ScriptInterface", name: "FT_ScriptDescribable", guid: "describable", payload: { methods: [{ name: FEATURE_TEST_DESCRIBE.method, pins: FEATURE_TEST_DESCRIBE.pins }] } } },
        { path: "assets/FT_ScriptDataObject.class.hasset", header: { type: "Class", name: "FT_ScriptDataObject", parentClass: "Object", payload: classHeaderMeta(featureTestDataObjectGraph()) } },
        { path: "assets/FT_GameScoreSubsystem.class.hasset", header: { type: "Class", name: "FT_GameScoreSubsystem", parentClass: "GameSubsystem", payload: classHeaderMeta(featureTestScoreSubsystemGraph()) } },
        { path: "assets/FT_ScriptSpeedMode.enum.hasset", header: { type: "Enum", name: "FT_ScriptSpeedMode", guid: "speed-mode" } },
        { path: "assets/FT_ScriptSpinConfig.struct.hasset", header: { type: "Structure", name: "FT_ScriptSpinConfig", guid: "spin-config" } },
      ]),
      globalEvents: [{ guid: "scored", name: "Scored", fields: [{ id: "points", name: "Points", typeId: "int" }, { id: "source", name: "Source", typeId: "string" }] }],
    });
    expect(code.diagnostics).toEqual([]);
    const graphs = compileGraphDocuments([
      { path: "assets/FT_CodeCommand.class.hasset", content: featureTestCodeCommandGraph("describable"), parentClassId: "DebugCommand" },
      { path: "assets/FT_ScriptMathLib.class.hasset", content: featureTestMathLibraryGraph(), parentClassId: "FunctionLibrary" },
      // Its Code Components' assets are not part of this run, so they do nothing.
      { path: "assets/FT_CodeHost.class.hasset", content: featureTestCodeHostGraph("spin", "input"), parentClassId: "Actor" },
      { path: "assets/FT_ScriptDataObject.class.hasset", content: featureTestDataObjectGraph(), parentClassId: "Object" },
      { path: "assets/FT_GameScoreSubsystem.class.hasset", content: featureTestScoreSubsystemGraph(), parentClassId: "GameSubsystem" },
      { path: "assets/FT_CodeKnocker.class.hasset", content: featureTestCodeKnockerGraph(), parentClassId: "FT_CodeKnock" },
      { path: "assets/FT_CodeDialPanel.class.hasset", content: featureTestCodeDialPanelGraph(), parentClassId: "FT_CodeDial" },
      { path: "assets/FT_CodePartsRig.class.hasset", content: featureTestCodePartsRigGraph("FT_CodeDialPanel"), parentClassId: "FT_CodeParts" },
    ], { codeClasses: codeGraphCompileClasses(code.bundles) });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command), playSceneGuid: "code-scene", playScene: createDefaultScene(),
    });
    // The starter's default Save Game, as far as the Reach reads and writes it, with a game started.
    const saves = runtime.configureSaveGame({ projectId: "featuretest", storage: createSessionSaveStorage(EMPTY_SAVES), definition: {
      id: "progress", schemaVersion: 1, fields: [{ id: "visits", name: "Visits", type: "int", defaultValue: 4 }, { id: "best-score", name: "BestScore", type: "float", defaultValue: 0 }],
    } });
    await runtime.loadScripts([...code.bundles, ...graphs]);
    await runtime.realizePlayWorld();
    runtime.start();
    await saves.newGame();
    const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
    try {
      expect(runtime.executeConsoleCommand("ft_code_echo hello shout")).toEqual({ success: true, output: "HELLO" });
      let result: unknown;
      void runtime.executeConsoleCommandAsync("ft_code").then((value) => { result = value; });
      await settle();
      const spinner = () => runtime.getWorld().getActors().find((actor) => actor.classId === "FT_CodeSpinner");
      for (let index = 0; index < 10 && !spinner(); index++) { runtime.tick(); await settle(); }
      expect(spinner()!.getVariable("$Degrees Per Second")).toBe(180);
      // Boost waits half a second of game time before the command reports.
      expect(result).toBeUndefined();
      for (let index = 0; index < 40 && result === undefined; index++) { runtime.tick(); await settle(); }
      expect(result).toEqual({ success: true, output: "Spawned FT_CodeSpinner, FT_CodeHost and FT_CodeHopper; boosted FT_CodeSpinner; rang FT_CodeAlarm; FT_CodeDescribed is FT_CodeDescribed (Code); FT_CodeReach remembers 3" });
      // The graph's Call of the Code class's dispatcher, then of the graph Class's, each running the method the Alarm bound.
      expect(logs().filter((line) => line.startsWith("FT_CodeAlarm"))).toEqual(["FT_CodeAlarm rang 3", "FT_CodeAlarm heard FT_CodeHost pinged 2"]);
      // 2 × sin(0.5), rounded to hundredths, from the graph library's Pure Wave.
      expect(logs()).toContain("FT_CodeWave reads Wave 0.96");
      for (let index = 0; index < 40; index++) { runtime.tick(); await settle(); }
      // What the Reach reaches from Code, in its order; its quarter-second Delay ends last.
      expect(logs().filter((line) => line.startsWith("FT_CodeReach"))).toEqual([
        "FT_CodeReach sees FT_CodeSpinner at 180 hidden false",
        "FT_CodeReach reads FT_ScriptDataObject Written by Code",
        "FT_CodeReach stamps FT_ScriptDataObject Stamped by Code",
        "FT_CodeReach libraries 0.96 42",
        "FT_CodeReach asks FT_CodeDescribed (Code)",
        "FT_CodeReach scored 5",
        "FT_CodeReach saved BestScore 40 from 4 visits",
        "FT_CodeReach adds 4 5 Fast Reach 2",
        "FT_CodeReach heard Scored 7 from FT_CodeReach",
        "FT_CodeReach waited a quarter second",
      ]);
      // The Code's own this.knock(2) on the graph child runs its override, which runs the Code version first; title() is sealed.
      expect(logs().filter((line) => line.startsWith("FT_CodeKnock"))).toEqual(["FT_CodeKnock answers knock x2 (graph override) as FT_CodeKnock"]);
      // Its Movement, Text 3D and Layer Component by name, then the Slider and 2D Text of the panel the Layer Component shows.
      expect(logs().filter((line) => line.startsWith("FT_CodeParts"))).toEqual(["FT_CodeParts says Speed 200 and Level 75"]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally {
      runtime.stop();
    }
  });
});

describe("the Feature Test's Code Behaviour Tree task", () => {
  it("rolls the actor its tree runs on for a second, then lets the tree's Wait run", async () => {
    const { bundles, diagnostics } = await compile([{ name: "FT_CodeHop", parent: "BTTask", source: FEATURE_TEST_CODE_SOURCES.FT_CodeHop }]);
    expect(diagnostics).toEqual([]);
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playSceneGuid: "code-scene",
      playScene: { ...createDefaultScene(), actors: [createActor("hopper", "Hopper", {
        components: [{ id: "brain", classId: "BehaviourTreeComponent", properties: { treeGuid: "hop-tree" } }],
      })] },
      behaviourTrees: { "hop-tree": featureTestCodeHopTree() },
    });
    await runtime.loadScripts(bundles);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      const hopper = runtime.getWorld().getActors().find((actor) => actor.guid === "hopper")!;
      const roll = () => ({ ...hopper.transform.rotation });
      for (let index = 0; index < 30; index++) runtime.tick();
      const rolling = roll();
      expect(rolling).not.toEqual({ x: 0, y: 0, z: 0, w: 1 });
      // Past the second the task succeeded and the Wait holds the actor still.
      for (let index = 0; index < 40; index++) runtime.tick();
      const resting = roll();
      for (let index = 0; index < 10; index++) runtime.tick();
      expect(roll()).toEqual(resting);
      expect(resting).not.toEqual(rolling);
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
  override beginPlay() { this.log("Door.beginPlay", this.openings); }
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
      expect(door.getVariable("$Openings")).toBe(6);
      expect(door.getVariable("$Result")).toBe(60);
    } finally {
      runtime.stop();
    }
  });

  /** Plays a graph child of the Code class `source` (Bag) whose Begin Play runs `steps` in order; returns its variables' values. */
  async function playBag(source: string, members: SerializedGraph["members"], steps: SerializedGraph["nodes"], reads: SerializedGraph["nodes"], wires: SerializedGraph["edges"]) {
    const code = await compile([{ name: "Bag", parent: "Actor", source }]);
    expect(code.diagnostics).toEqual([]);
    const begin = { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} };
    const graph: SerializedGraph = {
      nodes: [begin, ...steps, ...reads],
      edges: [
        ...steps.map((step, index) => ({ id: `run${index}`, source: index === 0 ? "begin" : steps[index - 1]!.id, sourceHandle: "execOut", target: step.id, targetHandle: "execIn" })),
        ...wires,
      ],
      members,
    };
    const { runtime, logs, commands } = await session([...code.bundles, ...compileGraphDocuments(
      [{ path: "assets/GraphBag.class.hasset", content: graph, parentClassId: "Bag" }], { codeClasses: codeGraphCompileClasses(code.bundles) },
    )]);
    try {
      const bag = runtime.spawnScriptedActor({ classId: "GraphBag" })!;
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
      return { value: (name: string) => bag.getVariable(classVariableKey(name)), logs: logs() };
    } finally {
      runtime.stop();
    }
  }
  const at = { x: 0, y: 0 };
  const FLOATS = { typeId: "float", container: "array" as const };
  const floats = (name: string, defaultValue: number[] = []) => ({ id: name, kind: "variable" as const, name, ...FLOATS, defaultValue });
  const setVariable = (id: string, variableName: string, data: Record<string, unknown> = FLOATS) => ({ id, type: "variables.set", position: at, data: { variableName, implicitSelf: true, ...data } });
  const getVariable = (id: string, variableName: string, data: Record<string, unknown> = FLOATS) => ({ id, type: "variables.get", position: at, data: { variableName, implicitSelf: true, ...data } });
  const callBag = (id: string, functionName: string, pins: Array<Record<string, unknown>> = [], defaults: Record<string, unknown> = {}) =>
    ({ id, type: "functions.call", position: at, data: { functionName, classId: "Bag", implicitSelf: true, pins, ...defaults } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle });

  it("gives Code values of its own to change in place: what a graph passes, sets and reads stays as it was", async () => {
    const bag = await playBag(`export default class Bag extends Actor {
  items: number[] = [1, 2];
  velocity: Vector3 = { x: 0, y: 0, z: 0 };
  add(list: number[], direction: Vector3): number[] {
    list.push(9);
    direction.y = 5;
    this.items.push(3);
    this.velocity.y -= 1;
    return this.items;
  }
  addMore(): void { this.items.push(4); this.velocity.y -= 1; }
}`, [floats("Scores", [7]), floats("Backup"), floats("Kept"), { id: "Before", kind: "variable", name: "Before", typeId: "vec3" }], [
      setVariable("empty", "Items"),
      setVariable("rise", "Velocity", { typeId: "vec3", "default:value": { x: 0, y: 10, z: 0 } }),
      callBag("add", "Add", [
        { name: "List", ...FLOATS, direction: "in" }, { name: "Direction", typeId: "vec3", direction: "in" }, { name: "Return Value", ...FLOATS, direction: "out" },
      ], { "default:Direction": { x: 1, y: 2, z: 3 } }),
      setVariable("keep", "Kept"), setVariable("backUp", "Backup"), setVariable("remember", "Before", { typeId: "vec3" }), callBag("addMore", "Add More"),
    ], [getVariable("scores", "Scores"), getVariable("items", "Items"), getVariable("velocity", "Velocity", { typeId: "vec3" })], [
      wire("scores", "value", "add", "List"), wire("add", "Return Value", "keep", "value"), wire("items", "value", "backUp", "value"),
      wire("velocity", "value", "remember", "value"),
    ]);
    expect([bag.value("Items"), bag.value("Velocity")]).toEqual([[3, 4], { x: 0, y: 8, z: 0 }]);
    expect([bag.value("Scores"), bag.value("Kept"), bag.value("Backup"), bag.value("Before")]).toEqual([[7], [3], [3], { x: 0, y: 9, z: 0 }]);
  });

  it("leaves what graphs copied from a field as it was, however Code goes on changing it, and gives each item of an array its own vector", async () => {
    const bag = await playBag(`export default class Bag extends Actor {
  target: Vector3 = { x: 0, y: 0, z: 0 };
  points: Vector3[] = [];
  #next: Vector3 = { x: 0, y: 0, z: 0 };
  place(): void { this.target = this.#next; }
  move(): void { this.#next.x += 1; this.points[0].x += 1; this.points[1].x += 1; }
}`, [{ id: "Before", kind: "variable", name: "Before", typeId: "vec3" }, { id: "Home", kind: "variable", name: "Home", typeId: "vec3", defaultValue: { x: 5, y: 0, z: 0 } }], [
      callBag("place", "Place"),
      ...["home", "again"].map((id) => ({ id, type: "array.append", position: at, data: {} })),
      { id: "literal", type: "array.insert", position: at, data: { "default:index": 0, "default:item": { x: 1, y: 0, z: 0 } } },
      setVariable("remember", "Before", { typeId: "vec3" }), callBag("move", "Move"), callBag("moveAgain", "Move"),
    ], [
      getVariable("target", "Target", { typeId: "vec3" }), getVariable("homeItem", "Home", { typeId: "vec3" }),
      ...["home", "again", "literal"].map((id) => getVariable(`${id}Points`, "Points", { typeId: "vec3", container: "array" })),
    ], [
      wire("target", "value", "remember", "value"), wire("homeItem", "value", "home", "item"), wire("homeItem", "value", "again", "item"),
      ...["home", "again", "literal"].map((id) => wire(`${id}Points`, "value", id, "target")),
    ]);
    expect([bag.value("Before"), bag.value("Target"), bag.value("Home")]).toEqual([{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }]);
    expect(bag.value("Points")).toEqual([{ x: 3, y: 0, z: 0 }, { x: 7, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }]);
  });

  it.each([["its field starts with", `queue: string[] = ["a"];`, ""], ["Code put in its field", "queue: string[] = [];", `this.queue = ["a"];`]])(
    "keeps the array %s the field across an await, while graphs read, copy and append to it", async (_what, field, put) => {
      const code = await compile([{ name: "Worker", parent: "Actor", source: `export default class Worker extends Actor {
  ${field}
  override async beginPlay(): Promise<void> {
    ${put}
    const queue = this.queue;
    while (queue.length > 0) {
      this.log(queue.shift());
      await Engine.Timers.delay(0.05);
    }
    this.log("left " + this.queue.length);
  }
  add(job: string): void { this.queue.push(job); }
}` }]);
      expect(code.diagnostics).toEqual([]);
      const JOBS = { variableName: "Queue", typeId: "string", container: "array", implicitSelf: false, classId: "Worker" };
      const jobs = (id: string) => ({ id, type: "variables.get", position: at, data: JOBS });
      const worker = (id: string) => ({ id, type: "variables.get", position: at, data: { variableName: "Worker", typeId: "object", typeClassId: "Worker", implicitSelf: true } });
      const boss = compileGraphDocuments([{ path: "assets/Boss.class.hasset", parentClassId: "Actor", content: {
        nodes: [
          { id: "tick", type: "flow.event.tick", position: at, data: {} }, setVariable("copy", "Seen", { typeId: "string", container: "array" }), jobs("seen"), worker("w1"),
          { id: "send", type: "flow.event.custom", position: at, data: { name: "Send" } }, { id: "append", type: "array.append", position: at, data: { "default:item": "c" } }, jobs("sent"), worker("w2"),
        ],
        edges: [
          wire("tick", "execOut", "copy", "execIn"), wire("w1", "value", "seen", "target"), wire("seen", "value", "copy", "value"),
          wire("send", "execOut", "append", "execIn"), wire("w2", "value", "sent", "target"), wire("sent", "value", "append", "target"),
        ],
        members: [{ id: "Seen", kind: "variable", name: "Seen", typeId: "string", container: "array", defaultValue: [] }, { id: "Worker", kind: "variable", name: "Worker", typeId: "object", typeClassId: "Worker" }],
      } }], { codeClasses: codeGraphCompileClasses(code.bundles) });
      const { runtime, logs, commands } = await session([...code.bundles, ...boss]);
      try {
        const busy = runtime.spawnScriptedActor({ classId: "Worker" })!, chief = runtime.spawnScriptedActor({ classId: "Boss", variables: { $Worker: busy } })!;
        const tick = async (count: number) => { for (let index = 0; index < count; index++) { runtime.tick(); await settle(); } };
        await tick(1);
        (runtime as unknown as { scriptHost: { invokeEngineFunction(self: unknown, name: string, args: object): unknown } }).scriptHost.invokeEngineFunction(busy, "Add", { Job: "b" });
        await tick(1);
        runtime.invokeScriptEvent("Boss", "Send", chief);
        expect(chief.getVariable("$Seen")).toEqual(["b"]);
        await tick(14);
        expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
        expect(logs()).toEqual(["a", "b", "c", "left 0"]);
      } finally {
        runtime.stop();
      }
    },
  );

  it("keeps a field the array Code put in it, which a graph's change leaves alone", async () => {
    const bag = await playBag(`const START = [1];
export default class Bag extends Actor {
  items: number[] = [];
  collect(): void {
    const found: number[] = [];
    this.items = found;
    this.log(this.items === found);
    found.push(5);
    this.log(this.items.length);
    this.items = START;
  }
  report(): void { this.log(START.length, this.items.length); }
}`, [], [
      callBag("collect", "Collect"), { id: "append", type: "array.append", position: at, data: { "default:item": 2 } }, callBag("report", "Report"),
    ], [getVariable("items", "Items")], [wire("items", "value", "append", "target")]);
    expect(bag.logs).toEqual(["true", "1", "1 2"]);
  });
});

describe("codeHeaderMeta", () => {
  it("lists public methods as functions and initialised fields as variables, typed from annotations", async () => {
    const tools = await loadCodeTools();
    const meta = codeHeaderMeta(tools.analyze(`export default class Door extends Actor {
  speed: number = 3;
  _hidden = 1;
  pos = { x: 0, y: 1, z: 2 };
  override beginPlay() {}
  openBy(amount: number, label?: string): string { return label ?? ""; }
  shut() {}
  _private() {}
}`, "Actor"));
    expect(meta.variables).toEqual([
      { id: "code:speed", name: "Speed", typeId: "float", defaultValue: 3 },
      { id: "code:pos", name: "Pos", typeId: "vec3", defaultValue: { x: 0, y: 1, z: 2 } },
    ]);
    expect(meta.functions).toEqual([
      { id: "code:openBy", name: "Open By", overridable: true, pins: [
        // A parameter's pin id comes from its source name, so graphs' wires to it survive a renamed label.
        { id: "code:openBy:amount", name: "Amount", typeId: "float", direction: "in" },
        { id: "code:openBy:label", name: "Label", typeId: "string", direction: "in" },
        { name: "Return Value", typeId: "string", direction: "out" },
      ] },
      { id: "code:shut", name: "Shut", overridable: true, pins: [] },
    ]);
  });

  it("stamps a saved class's public fields by their source names, with their annotations, for a child's this. completion", async () => {
    const { meta } = await savedCodeHeader({ source: `export default class EnemyBase extends Actor {
  health: number = 100;
  target = null;
  _armor = 2;
  #shield = 1;
  static count = 0;
  takeDamage(amount: number): void {}
}` }, "Actor", [], "EnemyBase");
    expect(meta.codeFields).toEqual([{ name: "health", annotation: "number" }, { name: "target", annotation: "" }]);
    expect(meta.codeMethods.map((method) => method.name)).toEqual(["takeDamage"]);
  });
});

describe("the parent is what extends names", () => {
  it("reparents by the class name a Code parent declares, whatever its saved parent was", async () => {
    // Gate's file stem (class id) is Gate; its source declares GateClass, by which Sliding extends it.
    const tools = await loadCodeTools();
    const result = compileCodeDocumentsWith(tools, [
      { path: "assets/Gate.code.hasset", parentClassId: "Actor", content: { source: `export default class GateClass extends Actor {
  override beginPlay() { this.log("Gate.beginPlay"); }
}` } },
      // Saved as a child of Actor; its source now extends GateClass.
      { path: "assets/Sliding.code.hasset", parentClassId: "Actor", content: { source: `export default class Sliding extends GateClass {
  override beginPlay() { super.beginPlay(); this.log("Sliding.beginPlay"); }
}` } },
    ], { parentOf: () => null, codeClassIds: new Set(["Gate", "Sliding"]), parentCatalog: codeParentCatalog([]) });
    expect(result.diagnostics).toEqual([]);
    expect(result.bundles.find((bundle) => bundle.classId === "Sliding")?.parentClassId).toBe("Gate");
    const { runtime, logs } = await session(result.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Sliding" });
      expect(logs()).toEqual(["Gate.beginPlay", "Sliding.beginPlay"]);
    } finally {
      runtime.stop();
    }
  });

  it("stops a class whose extends names no class, a graph Class or an ambiguous name, and one named like an engine class", async () => {
    const tools = await loadCodeTools();
    const catalog = codeParentCatalog([
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero" } },
      { path: "assets/A/Door.code.hasset", header: { type: "Code", name: "Door", payload: { codeClassName: "Door" } } },
      { path: "assets/B/Door2.code.hasset", header: { type: "Code", name: "Door2", payload: { codeClassName: "Door" } } },
    ]);
    const compileOne = (source: string) => compileCodeDocumentsWith(tools, [{ path: "assets/Child.code.hasset", parentClassId: "Actor", content: { source } }],
      { parentOf: () => null, codeClassIds: new Set(["Door", "Door2"]), parentCatalog: catalog });
    const problem = (source: string) => compileOne(source).diagnostics.map((entry) => [entry.code, entry.message, entry.bodyLine, entry.bodyColumn]);
    expect(problem("export default class Child extends Gate {}")).toEqual([["code.parent", "Line 1: Unknown parent Gate.", 1, 36]]);
    expect(problem("export default class Child extends BTComposite {}")).toEqual([["code.parent", "Line 1: Behaviour Tree composites cannot be custom.", 1, 36]]);
    expect(problem("export default class Child extends Hero {}")).toEqual([["code.parent", "Line 1: A Code class cannot extend the graph Class Hero.", 1, 36]]);
    expect(problem("export default class Child extends Door {}")).toEqual([["code.parent",
      "Line 1: Door is ambiguous: assets/A/Door.code.hasset and assets/B/Door2.code.hasset both declare it. Rename one of the classes.", 1, 36]]);
    expect(problem("export default class Actor extends Object {}")).toEqual([["code.engine_class_name", "Line 1: Actor is an engine class; give the class another name.", 1, 22]]);
    expect(compileOne("export default class Child extends Object {}").diagnostics).toEqual([]);
  });

  it("warns about tick settings in a class whose base does not tick", async () => {
    const { diagnostics } = await compile([{ name: "Rules", parent: "FunctionLibrary", source: `export default class Rules extends FunctionLibrary {
  constructor() {
    super();
    this.tickEnabled = false;
  }
}` }]);
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.bodyColumn])).toEqual([["warning", "code.tick_setting", 4, 10]]);
  });
});

describe("a Debug Command's console command", () => {
  const HEAL = `export default class Heal extends DebugCommand {
  static override debugCommand = { name: "heal player", description: "Restores full health.", category: "Cheats" };
  override run(amount: number, mode: "add" | "set" = "set", loud?: boolean, label: string = "hp") {
    return mode + " " + amount + " " + loud + " " + label;
  }
}`;

  it("is what the same Event On Command Run compiles to in a graph Debug Command", async () => {
    const code = await compile([{ name: "Heal", parent: "DebugCommand", source: HEAL }]);
    expect(code.diagnostics).toEqual([]);
    const graph = { nodes: [{ id: "run", type: "flow.event.commandRun", position: { x: 0, y: 0 }, data: {
      commandName: "heal player", description: "Restores full health.", category: "Cheats", parameters: [
        { name: "amount", type: "float" },
        { name: "mode", type: "enum", enumValues: ["add", "set"], optional: true, defaultValue: "set" },
        { name: "loud", type: "bool", optional: true },
        { name: "label", type: "string", optional: true, defaultValue: "hp" },
      ] } }], edges: [] };
    const [graphEntry] = compileGraphDocuments([{ path: "assets/Heal.class.hasset", content: graph, parentClassId: "DebugCommand" }]);
    expect(graphEntry!.command).toBeDefined();
    expect(code.bundles[0]!.command).toEqual(graphEntry!.command);
    // The header a save stamps registers the same command for a closed asset.
    expect((await savedCodeHeader({ source: HEAL }, "DebugCommand", [], "Heal")).consoleCommand).toEqual(graphEntry!.command);
    // A static is no variable of the class.
    expect(codeHeaderMeta((await loadCodeTools()).analyze(HEAL, "DebugCommand")).variables).toEqual([]);
  });

  it("runs from the console with its parsed arguments, defaults filled", async () => {
    const code = await compile([{ name: "Heal", parent: "DebugCommand", source: HEAL }]);
    const { runtime } = await session(code.bundles);
    try {
      expect(runtime.executeConsoleCommand("heal player 5 add true")).toEqual({ success: true, output: "add 5 true hp" });
      expect(runtime.executeConsoleCommand("heal player 2")).toEqual({ success: true, output: "set 2 undefined hp" });
      expect(runtime.executeConsoleCommand("heal player 2 swap")).toMatchObject({ success: false });
      expect(runtime.listConsoleCommands().find((command) => command.name === "heal player")).toMatchObject({ description: "Restores full health.", category: "Cheats" });
    } finally {
      runtime.stop();
    }
  });

  it("is named after the class without debugCommand, and only a class with its own run registers one", async () => {
    const code = await compile([
      { name: "Base", parent: "DebugCommand", source: "export default class Base extends DebugCommand {\n  override run(count: number) { return String(count); }\n}" },
      // Inherits run: like a graph child without its own Event On Command Run, no command of its own.
      { name: "Inherits", parent: "Base", source: "export default class Inherits extends Base {}" },
      { name: "Own", parent: "Base", source: `export default class Own extends Base {
  static override debugCommand = { description: "Its own." };
  override run(count: number) { return "own " + count; }
}` },
    ]);
    expect(code.diagnostics).toEqual([]);
    const command = (classId: string) => code.bundles.find((bundle) => bundle.classId === classId)!.command;
    expect(command("Base")).toEqual({ name: "base", description: "", category: "game", parameters: [{ name: "count", type: "float" }] });
    expect(command("Inherits")).toBeUndefined();
    expect(command("Own")).toEqual({ name: "own", description: "Its own.", category: "game", parameters: [{ name: "count", type: "float" }] });
  });

  it("reports a debugCommand it cannot read, arguments the console cannot pass and an engine command's name", async () => {
    const problems = async (source: string, parent = "DebugCommand") =>
      (await compile([{ name: "Cmd", parent, source }])).diagnostics.map((entry) => [entry.severity, entry.code, entry.message, entry.bodyLine, entry.bodyColumn]);
    const command = (statics: string, run = "override run() {}") => `export default class Cmd extends DebugCommand {\n  ${statics}\n  ${run}\n}`;
    expect(await problems(command("static override debugCommand = commandFor(1);"))).toEqual([
      ["error", "code.debug_command", 'Line 2: debugCommand must be an object literal: { name: "…", description: "…", category: "…" }.', 2, 34],
    ]);
    expect(await problems(command('static override debugCommand = { name: "x", alias: "y", description: `d ${1}` };'))).toEqual([
      ["error", "code.debug_command", "Line 2: debugCommand has no alias; it takes name, description and category.", 2, 47],
      ["error", "code.debug_command", "Line 2: debugCommand.description must be a string literal.", 2, 72],
    ]);
    expect(await problems(command('static override debugCommand = { name: "help" };'))).toEqual([
      ["error", "code.debug_command_name", "Line 2: The command name help is reserved by the engine; give debugCommand another name.", 2, 19],
    ]);
    expect(await problems(command("", "override run(target: Actor, count) {}"))).toEqual([
      ["error", "code.debug_command_param", "Line 3: target is Actor; a command argument is a string, number, boolean or a union of string literals.", 3, 12],
      ["error", "code.debug_command_param", "Line 3: count has no type; a command argument is a string, number, boolean or a union of string literals.", 3, 12],
    ]);
    // TypeScript reads the static as an override of Debug Command's (haptic.d.ts), so it is marked as one.
    expect(await problems(command('static debugCommand = { name: "x" };'))).toEqual([
      ["error", "code.override_keyword", "Line 2: debugCommand overrides Debug Command's debugCommand; mark it override.", 2, 10],
    ]);
    expect(await problems(command('static override debugCommand = { name: "x" };', ""))).toEqual([
      ["warning", "code.debug_command", "Line 2: debugCommand does nothing here: this class has no run of its own, so it registers no command.", 2, 19],
    ]);
    expect(await problems('export default class Cmd extends Actor {\n  static debugCommand = { name: "x" };\n}', "Actor")).toEqual([
      ["warning", "code.debug_command", "Line 2: debugCommand does nothing here: only a Debug Command registers a console command.", 2, 10],
    ]);
    expect(await problems('export default class Cmd extends Actor {\n  static override debugCommand = { name: "x" };\n}', "Actor")).toEqual([
      ["error", "code.override_missing", "Line 2: Actor has no static Debug Command. Remove override, or rename the member.", 2, 19],
      ["warning", "code.debug_command", "Line 2: debugCommand does nothing here: only a Debug Command registers a console command.", 2, 19],
    ]);
  });
});

describe("async methods called from graphs", () => {
  const LOADER = `export default class Loader extends Actor {
  async loadLater(seconds: number): Promise<number> {
    await this.ctx.delay(seconds);
    this.log("loaded");
    return 7;
  }
  plain() {}
}`;

  /** GraphLoader extends Loader: Begin Play Calls Load Later, then sets After to its Return Value. */
  function graphLoader() {
    const parentOf = (id: string) => (id === "Loader" ? "Actor" : id === "GraphLoader" ? "Loader" : null);
    const seeded = createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass: "Loader", parentOf });
    const callParent = seeded.nodes.find((node) => node.type === "flow.event.callParent" && node.data.eventType === "flow.event.beginPlay")!;
    return {
      ...seeded,
      members: [{ id: "after", kind: "variable" as const, name: "After", typeId: "float", defaultValue: 0 }],
      nodes: [...seeded.nodes,
        { id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { functionName: "Load Later", classId: "Loader", implicitSelf: true,
          pins: [{ name: "Seconds", typeId: "float", direction: "in" }, { name: "Return Value", typeId: "float", direction: "out" }], "default:Seconds": 0.03 } },
        { id: "set", type: "variables.set", position: { x: 0, y: 0 }, data: { variableName: "After", typeId: "float", implicitSelf: true } },
      ],
      edges: [
        ...seeded.edges.filter((edge) => edge.source !== callParent.id),
        { id: "e1", source: callParent.id, sourceHandle: "execOut", target: "call", targetHandle: "execIn" },
        { id: "e2", source: "call", sourceHandle: "execOut", target: "set", targetHandle: "execIn" },
        { id: "e3", source: "call", sourceHandle: "Return Value", target: "set", targetHandle: "value" },
      ],
    };
  }

  it("list the awaited type as their Return Value and are marked async in the header", async () => {
    const tools = await loadCodeTools();
    expect(codeHeaderMeta(tools.analyze(LOADER, "Actor")).functions).toEqual([
      { id: "code:loadLater", name: "Load Later", overridable: true, async: true, pins: [
        { id: "code:loadLater:seconds", name: "Seconds", typeId: "float", direction: "in" },
        { name: "Return Value", typeId: "float", direction: "out" },
      ] },
      { id: "code:plain", name: "Plain", overridable: true, pins: [] },
    ]);
    // A graph reads the value, so returning one from an async method is no longer worth a warning.
    expect((await compile([{ name: "Loader", parent: "Actor", source: LOADER }])).diagnostics).toEqual([]);
    // Without `async`, a method that returns a Promise is an ordinary one: its Return Value is the Promise's type
    // unwrapped, but a Call does not wait.
    const promised = codeHeaderMeta(tools.analyze(`export default class P extends Actor {
  later(): Promise<number> { return Promise.resolve(1); }
}`, "Actor")).functions;
    expect(promised).toEqual([{ id: "code:later", name: "Later", overridable: true, pins: [{ name: "Return Value", typeId: "float", direction: "out" }] }]);
  });

  it("are waited for by the calling graph, which reads the settled value", async () => {
    const code = await compile([{ name: "Loader", parent: "Actor", source: LOADER }]);
    const codeClasses = codeGraphCompileClasses(code.bundles);
    expect(codeClasses).toEqual([{ classId: "Loader", parentClassId: "Actor", asyncFunctions: ["Load Later"] }]);
    const [graphScript] = compileGraphDocuments([{ path: "assets/GraphLoader.class.hasset", content: graphLoader(), parentClassId: "Loader" }], { codeClasses });
    expect(graphScript!.source).toMatch(/\(yield ctx\.invokeFunction\(\w+, "Load_Later"/);
    const { runtime, logs } = await session([...code.bundles, graphScript!]);
    try {
      const actor = runtime.spawnScriptedActor({ classId: "GraphLoader" })!;
      // The node after the Call waits for the method.
      expect(actor.getVariable("$After")).toBe(0);
      for (let index = 0; index < 4; index++) {
        runtime.tick();
        await settle();
      }
      expect(logs()).toEqual(["loaded"]);
      expect(actor.getVariable("$After")).toBe(7);
    } finally {
      runtime.stop();
    }
  });

  it("recompile the graphs that call them when a method becomes async, through the same cache", () => {
    const cache = new GraphScriptCompileCache();
    const compileWith = (asyncFunctions: string[]) => compileGraphDocuments(
      [{ path: "assets/GraphLoader.class.hasset", content: graphLoader(), parentClassId: "Loader" }],
      { cache, codeClasses: [{ classId: "Loader", parentClassId: "Actor", asyncFunctions }] },
    )[0]!.source;
    expect(compileWith([])).not.toMatch(/yield ctx\.invokeFunction/);
    expect(compileWith(["Load Later"])).toMatch(/yield ctx\.invokeFunction/);
    // The other Code method of the class turning async changes no Call of this graph.
    expect(compileWith(["Load Later", "Plain"])).toMatch(/yield ctx\.invokeFunction/);
  });

  it("wait when only a Code child makes the method async, since the Call may reach the child's override", () => {
    const [script] = compileGraphDocuments(
      [{ path: "assets/GraphLoader.class.hasset", content: graphLoader(), parentClassId: "Loader" }],
      { codeClasses: [
        { classId: "Loader", parentClassId: "Actor", asyncFunctions: [] },
        { classId: "SlowLoader", parentClassId: "Loader", asyncFunctions: ["Load Later"] },
      ] },
    );
    expect(script!.source).toMatch(/yield ctx\.invokeFunction/);
  });

  it("cannot be called from a Pure function, as no latent node can", async () => {
    const tools = await loadCodeTools();
    const header = codeHeaderMeta(tools.analyze(LOADER, "Actor"));
    const assets = [{ path: "assets/Loader.code.hasset", header: { type: "Code", name: "Loader", parentClass: "Actor", payload: header as unknown as Record<string, unknown> } }] as unknown as Parameters<typeof collectClassGraphsForPalette>[0]["assets"];
    const otherClassGraphs = collectClassGraphsForPalette({ assets, openDocuments: [], classIdForPath: classIdForGraphPath });
    const graph = {
      nodes: [],
      edges: [],
      members: [{ id: "fn", kind: "function" as const, name: "Read", pure: true }],
      functionGraphs: { fn: { nodes: [
        { id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { functionName: "Load Later", classId: "Loader",
          pins: [{ name: "Seconds", typeId: "float", direction: "in" }] } },
      ], edges: [] } },
    };
    const parentOf = (id: string) => (id === "Loader" ? "Actor" : id === "Reader" ? "Loader" : null);
    const diagnostics = validateSerializedGraph(graph, { assetGuid: "assets/Reader.class.hasset", graphId: "event-graph", classId: "Reader", parentOf, otherClassGraphs });
    expect(diagnostics.filter((entry) => entry.code === "function.pure_latent").map((entry) => [entry.graphId, entry.nodeId, entry.message]))
      .toEqual([["fn", "call", "Pure function \"Read\" cannot wait. Remove this latent node or turn off Pure."]]);
  });
});

describe("an open Code tab's members", () => {
  it("are what a graph child sees before the asset is saved, as for an open Class parent", async () => {
    await loadCodeTools();
    const saved = { type: "Code", name: "Door", parentClass: "Actor", payload: codeHeaderMeta({ methods: [], fields: [] }) as unknown as Record<string, unknown> };
    const assets = [{ path: "assets/Door.code.hasset", header: saved }] as unknown as Parameters<typeof collectClassGraphsForPalette>[0]["assets"];
    const open = (source: string) => [{ ref: { kind: "code", path: "assets/Door.code.hasset" }, content: { source } }];
    const members = (openDocuments: ReturnType<typeof open>) =>
      collectClassGraphsForPalette({ assets, openDocuments, classIdForPath: classIdForGraphPath }).Door!.members?.map((member) => member.name);
    expect(members([])).toEqual([]);
    expect(members(open("export default class Door extends Actor {\n  speed = 2;\n  openBy(by: number) {}\n}\n"))).toEqual(["Open By", "Speed"]);
    // While the source does not parse, the saved members stand.
    expect(members(open("export default class Door extends Actor {"))).toEqual([]);
  });

  it("resolve the project's names, interfaces and Code parent as the saved header does", async () => {
    await loadCodeTools();
    const usable = { guid: "usable-guid", name: "Usable", methods: [{ name: "Use", pins: [{ name: "By", typeId: "object", typeClassId: "Actor", direction: "in" }] }] };
    const parentSource = "export default class EnemyBase extends Actor {\n  died = new EventDispatcher<[killer: Actor, score: number]>();\n}\n";
    const parentHeader = await savedCodeHeader({ source: parentSource }, "Actor", [], "EnemyBase");
    const assets = [
      { path: "assets/EnemyBase.code.hasset", header: { type: "Code", name: "EnemyBase", parentClass: "Actor", payload: parentHeader.meta } },
      { path: "assets/Boss.code.hasset", header: { type: "Code", name: "Boss", parentClass: "Actor", payload: { ...codeHeaderMeta({ methods: [], fields: [] }), codeClassName: "Boss" } } },
      { path: "assets/Minion.code.hasset", header: { type: "Code", name: "Minion", parentClass: "Actor", payload: { codeClassName: "Minion" } } },
      { path: "assets/Crate.class.hasset", header: { type: "Class", name: "Crate", parentClass: "Actor" } },
      { path: "assets/Mode.enum.hasset", header: { type: "Enum", name: "Mode", guid: "mode-guid" } },
      { path: "assets/Stats.structure.hasset", header: { type: "Structure", name: "Stats", guid: "stats-guid" } },
      { path: "assets/Usable.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Usable", guid: "usable-guid", payload: usable } },
    ] as unknown as Parameters<typeof collectClassGraphsForPalette>[0]["assets"];
    // Typed fields naming a Code class, a graph Class, an Enum and a Structure; an interface; a component event its
    // Actor root receives; and the parent's Event Dispatcher fired.
    const source = `export default class Boss extends EnemyBase implements Usable {
  buddy: Minion | null = null;
  crate: Crate | null = null;
  mode: Mode | null = null;
  stats: Stats | null = null;
  override beginOverlap(instigator: Actor, component: ActorComponent) {}
  use(by: Actor) { this.died.call(by, 1); }
}
`;
    const openGraph = collectClassGraphsForPalette({
      assets, openDocuments: [{ ref: { kind: "code", path: "assets/Boss.code.hasset" }, content: { source } }], classIdForPath: classIdForGraphPath,
    }).Boss!;
    const saved = await savedCodeHeader({ source }, "Actor", assets, "Boss");
    expect(saved.parentClass).toBe("EnemyBase");
    const savedGraph = collectClassGraphsForPalette({
      assets: assets.map((asset) => asset.path === "assets/Boss.code.hasset" ? { ...asset, header: { ...asset.header, parentClass: saved.parentClass, payload: saved.meta as unknown as Record<string, unknown> } } : asset),
      openDocuments: [], classIdForPath: classIdForGraphPath,
    }).Boss!;
    expect(openGraph.members).toEqual(savedGraph.members);
    expect(openGraph.members?.map((member) => [member.kind, member.name, "typeId" in member ? member.typeId : undefined, "typeClassId" in member ? member.typeClassId : undefined]))
      .toEqual([
        ["function", "Use", undefined, undefined],
        ["variable", "Buddy", "object", "Minion"],
        ["variable", "Crate", "object", "Crate"],
        ["variable", "Mode", "enum", "mode-guid"],
        ["variable", "Stats", "struct", "stats-guid"],
        ["interface", "Usable", undefined, undefined],
      ]);
    expect(openGraph.members?.find((member) => member.name === "Use")).toMatchObject({ implementsInterface: { assetGuid: "usable-guid", methodId: "Use" } });
  });
});

describe("a Code asset whose compiled module does not parse", () => {
  it("is an error at its line and compiles to nothing, so it does not stop the other scripts from loading", async () => {
    // Each names what the module itself binds: the Parent it is defined with, and what it calls the engine through.
    const { bundles, diagnostics } = await compile([
      { name: "Shadow", parent: "Actor", source: "const Kind = 1;\nconst Actor = 1;\nexport default class Shadow extends Actor {}" },
      { name: "Scope", parent: "Actor", source: "export default class Scope extends Actor {\n  override beginPlay() { while (false); }\n}\nlet x = 1, __hapticScope = 2;" },
      { name: "Fine", parent: "Actor", source: "export default class Fine extends Actor {}" },
    ]);
    expect(diagnostics.map(({ severity, code, assetGuid, bodyLine, bodyColumn }) => [severity, code, assetGuid, bodyLine, bodyColumn])).toEqual([
      ["error", "code.syntax", "assets/Shadow.code.hasset", 2, 7],
      ["error", "code.syntax", "assets/Scope.code.hasset", 4, 12],
    ]);
    expect(diagnostics[0]!.message).toBe("Line 2: The compiled class does not parse: Identifier 'Actor' has already been declared.");
    expect(bundles.map((bundle) => bundle.classId)).toEqual(["Fine"]);
  });
});

describe("a Code asset whose .ts file is missing", () => {
  it("compiles to nothing and names the missing file, while the others compile", async () => {
    const tools = await loadCodeTools();
    const result = compileCodeDocumentsWith(tools, [
      { path: "assets/Doors/Door.code.hasset", parentClassId: "Actor", content: { source: "", sourceMissing: true } },
      ...documents([{ name: "Lamp", parent: "Actor", source: "export default class Lamp extends Actor {}\n" }]),
    ], { parentOf: () => null, codeClassIds: new Set(["Door", "Lamp"]) });
    expect(result.bundles.map((bundle) => bundle.classId)).toEqual(["Lamp"]);
    expect(result.diagnostics).toEqual([{
      severity: "error", code: "code.source_missing", message: "The source file Door.ts is missing. Restore the .ts file, or delete the Code asset.",
      assetGuid: "assets/Doors/Door.code.hasset", graphId: "code:assets/Doors/Door.code.hasset", nodeId: "source",
    }]);
  });
});
