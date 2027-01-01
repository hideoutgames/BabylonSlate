import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene, type SerializedGraph } from "@haptic/core";
import { CODE_API_OUTSIDE_CALL, createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { loadCodeTools } from "./code-tools";
import type { GlobalEventCatalogEntry } from "./global-event-catalog";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { compileGraphDocuments } from "../services/script-compiler";

const SCORED: GlobalEventCatalogEntry = {
  guid: "ge-scored",
  name: "Scored",
  fields: [{ id: "f-points", name: "Points", typeId: "int" }, { id: "f-items", name: "Items", typeId: "string", container: "array" }],
};
const REF = "assets/Scored.globalevent.hasset#ge-scored";

type Doc = { name: string; source: string; parent?: string };

async function compileCode(docs: readonly Doc[], catalog: readonly GlobalEventCatalogEntry[] = [SCORED]) {
  const tools = await loadCodeTools();
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent ?? "Actor",
    content: { source: doc.source, tickEnabled: true, tickInterval: 0, defaults: {} },
  })), { parentOf: (id) => docs.find((doc) => doc.name === id)?.parent ?? "Actor", codeClassIds: new Set(docs.map((doc) => doc.name)), globalEvents: catalog });
}

/** A graph Class whose Global Scored sets its Points into its `Got` variable and logs nothing else. */
function graphReceiver(): ScriptBundleEntry {
  const graph: SerializedGraph = {
    members: [{ id: "got", kind: "variable", name: "Got", typeId: "int", defaultValue: 0 }],
    nodes: [
      { id: "on", type: "globalEvent.event", position: { x: 0, y: 0 }, data: { globalEventGuid: SCORED.guid, globalEventName: SCORED.name } },
      { id: "set", type: "variables.set", position: { x: 0, y: 0 }, data: { variableName: "Got", typeId: "int", implicitSelf: true } },
    ],
    edges: [
      { id: "e1", source: "on", sourceHandle: "execOut", target: "set", targetHandle: "execIn" },
      { id: "e2", source: "on", sourceHandle: "f-points", target: "set", targetHandle: "value" },
    ],
  } as SerializedGraph;
  return compileGraphDocuments([{ path: "assets/GraphFan.class.hasset", content: graph, parentClassId: "Actor" }], { globalEvents: [SCORED] })[0]!;
}

/** A graph Class whose Begin Play calls Global Scored with Points 7 and Items ["graph"]. */
function graphCaller(): ScriptBundleEntry {
  const graph: SerializedGraph = {
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "call", type: "globalEvent.call", position: { x: 0, y: 0 }, data: {
        globalEventGuid: SCORED.guid, globalEventName: SCORED.name, "default:f-points": 7, "default:f-items": ["graph"],
      } },
    ],
    edges: [{ id: "e1", source: "begin", sourceHandle: "execOut", target: "call", targetHandle: "execIn" }],
  } as SerializedGraph;
  return compileGraphDocuments([{ path: "assets/GraphCaller.class.hasset", content: graph, parentClassId: "Actor" }], { globalEvents: [SCORED] })[0]!;
}

const CODE_FAN = `export default class CodeFan extends Actor {
  got: number = 0;
  override beginPlay() {
    Engine.GlobalEvents.bind<{ Points: number; Items: string[] }>("${REF}", (fields) => {
      this.got = fields.Points;
      this.log("code fan", fields.Points, fields.Items.join(","), this.ctx.self === this.self, Engine.Transform.getActorLocation().x);
    });
  }
}`;

const CODE_CALLER = `export default class CodeCaller extends Actor {
  override beginPlay() {
    Engine.GlobalEvents.call("${REF}", { Points: 5, Items: ["code"] });
  }
}`;

async function session(scripts: ScriptBundleEntry[]) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "scene", playScene: createDefaultScene(),
  });
  // Play keys each script by its asset's guid; its anchors keep the path the editor opens.
  await runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    logs: () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
    errors: () => commands.flatMap((command) => command.type === "diagnostic" ? [command] : []),
  };
}

/** The session's script host, to call a Code method as a graph's Call Function does. */
function scriptHost(runtime: RuntimeDriver) {
  return (runtime as unknown as { scriptHost: {
    invokeEngineFunction(self: unknown, name: string, args: Record<string, unknown>): unknown;
    globalEventReceivers(): readonly { self: unknown }[];
  } }).scriptHost;
}

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

async function receivers(): Promise<ScriptBundleEntry[]> {
  const code = await compileCode([{ name: "CodeFan", source: CODE_FAN }, { name: "CodeCaller", source: CODE_CALLER }]);
  expect(code.diagnostics).toEqual([]);
  return [graphReceiver(), graphCaller(), ...code.bundles];
}

describe("Global Events from Code", () => {
  it("deliver every call, from a graph or from code, to graph and code receivers alike, in registration order", async () => {
    const { runtime, logs, errors } = await session(await receivers());
    try {
      const graphFan = runtime.spawnScriptedActor({ classId: "GraphFan" })!;
      const codeFan = runtime.spawnScriptedActor({ classId: "CodeFan" })!;
      // Graph to graph and graph to code.
      runtime.spawnScriptedActor({ classId: "GraphCaller" });
      expect(graphFan.getVariable("$Got")).toBe(7);
      expect(logs()).toEqual(["code fan 7 graph true 0"]);
      // Code to graph and code to code.
      runtime.spawnScriptedActor({ classId: "CodeCaller" });
      expect(graphFan.getVariable("$Got")).toBe(5);
      expect(codeFan.getVariable("$Got")).toBe(5);
      expect(logs()).toEqual(["code fan 7 graph true 0", "code fan 5 code true 0"]);
      expect(errors()).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("share the containers a call passes, as the Call node does, and keep the caller's array as it was", async () => {
    const code = await compileCode([{ name: "Sharer", source: `export default class Sharer extends Actor {
  override beginPlay() {
    const items = ["a"];
    Engine.GlobalEvents.bind("${REF}", (fields) => { this.log(fields.Items === items, globalThis[Symbol.for("haptic.cow.unique")].has(fields.Items)); });
    globalThis[Symbol.for("haptic.cow.unique")].add(items);
    Engine.GlobalEvents.call("${REF}", { Points: 1, Items: items });
    this.log(items.join(","));
  }
}` }]);
    expect(code.diagnostics).toEqual([]);
    const { runtime, logs } = await session(code.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Sharer" });
      expect(logs()).toEqual(["true false", "a"]);
    } finally {
      runtime.stop();
    }
  });

  it("leave the array a graph passed the graph's to change, when Code keeps it in a field", async () => {
    const list = { typeId: "string", container: "array" as const };
    const items = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: { variableName: "Items", ...list, implicitSelf: true } });
    const team = compileGraphDocuments([{ path: "assets/Team.class.hasset", parentClassId: "Actor", content: {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }, items("passed", "variables.get"), items("changed", "variables.get"),
        { id: "call", type: "globalEvent.call", position: { x: 0, y: 0 }, data: { globalEventGuid: SCORED.guid, globalEventName: SCORED.name } },
        { id: "append", type: "array.append", position: { x: 0, y: 0 }, data: { "default:item": "new" } },
      ],
      edges: [
        { id: "e1", source: "begin", sourceHandle: "execOut", target: "call", targetHandle: "execIn" }, { id: "e2", source: "call", sourceHandle: "execOut", target: "append", targetHandle: "execIn" },
        { id: "e3", source: "passed", sourceHandle: "value", target: "call", targetHandle: "f-items" }, { id: "e4", source: "changed", sourceHandle: "value", target: "append", targetHandle: "target" },
      ],
      members: [{ id: "items", kind: "variable", name: "Items", ...list, defaultValue: ["ann"] }],
    } }], { globalEvents: [SCORED] });
    const code = await compileCode([{ name: "Keeper", source: `export default class Keeper extends Actor {
  roster: string[] = [];
  override beginPlay() {
    Engine.GlobalEvents.bind("${REF}", (fields) => { this.roster = fields.Items; this.log(this.roster.length); });
  }
}` }]);
    expect(code.diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session([...team, ...code.bundles]);
    try {
      const keeper = runtime.spawnScriptedActor({ classId: "Keeper" })!;
      const sender = runtime.spawnScriptedActor({ classId: "Team" })!;
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["1"]);
      expect([keeper.getVariable("$Roster"), sender.getVariable("$Items")]).toEqual([["ann"], ["ann", "new"]]);
    } finally {
      runtime.stop();
    }
  });

  it("copy a vector each way, so neither side moves the one the other holds", async () => {
    const moved: GlobalEventCatalogEntry = { guid: "ge-moved", name: "Moved", fields: [{ id: "f-point", name: "Point", typeId: "vec3" }] };
    const ref = `assets/Moved.globalevent.hasset#${moved.guid}`;
    const vector = (id: string, type: string, variableName: string) => ({ id, type, position: { x: 0, y: 0 }, data: { variableName, typeId: "vec3", implicitSelf: true } });
    const event = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: { globalEventGuid: moved.guid, globalEventName: moved.name } });
    // Begin Play calls Global Moved with Home; its receiver sets Seen.
    const marker = compileGraphDocuments([{ path: "assets/Marker.class.hasset", parentClassId: "Actor", content: {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }, vector("home", "variables.get", "Home"), event("call", "globalEvent.call"),
        event("on", "globalEvent.event"), vector("see", "variables.set", "Seen"),
      ],
      edges: [
        { id: "e1", source: "begin", sourceHandle: "execOut", target: "call", targetHandle: "execIn" }, { id: "e2", source: "home", sourceHandle: "value", target: "call", targetHandle: "f-point" },
        { id: "e3", source: "on", sourceHandle: "execOut", target: "see", targetHandle: "execIn" }, { id: "e4", source: "on", sourceHandle: "f-point", target: "see", targetHandle: "value" },
      ],
      members: [
        { id: "home", kind: "variable", name: "Home", typeId: "vec3", defaultValue: { x: 1, y: 0, z: 0 } }, { id: "seen", kind: "variable", name: "Seen", typeId: "vec3", defaultValue: { x: 0, y: 0, z: 0 } },
      ],
    } }], { globalEvents: [moved] });
    const code = await compileCode([{ name: "Mover", source: `export default class Mover extends Actor {
  #next: Vector3 = { x: 5, y: 0, z: 0 };
  override beginPlay() {
    Engine.GlobalEvents.bind("${ref}", (fields) => { fields.Point.x += 1; this.log(fields.Point.x); });
  }
  go() { Engine.GlobalEvents.call("${ref}", { Point: this.#next }); this.#next.x += 1; }
}` }], [moved]);
    expect(code.diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session([...marker, ...code.bundles]);
    try {
      const mover = runtime.spawnScriptedActor({ classId: "Mover" })!;
      const mark = runtime.spawnScriptedActor({ classId: "Marker" })!;
      expect([mark.getVariable("$Home"), mark.getVariable("$Seen")]).toEqual([{ x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }]);
      scriptHost(runtime).invokeEngineFunction(mover, "Go", {});
      expect(mark.getVariable("$Seen")).toEqual({ x: 5, y: 0, z: 0 });
      expect(errors()).toEqual([]);
      expect(logs()).toEqual(["2", "6"]);
    } finally {
      runtime.stop();
    }
  });

  it("unbind with the function bind returns, bind a handler once, and unbind when the object is destroyed", async () => {
    const code = await compileCode([{ name: "Binder", source: `export default class Binder extends Actor {
  unbind: any = null;
  override beginPlay() {
    const handler = (fields) => this.log("got", fields.Points);
    this.unbind = Engine.GlobalEvents.bind("${REF}", handler);
    const again = Engine.GlobalEvents.bind("${REF}", handler);
    this.log("same unbind", again === this.unbind);
  }
  stop() { this.unbind(); }
}` }, { name: "Shouter", source: `export default class Shouter extends Actor {
  shout(points: number) { Engine.GlobalEvents.call("${REF}", { Points: points, Items: [] }); }
}` }]);
    expect(code.diagnostics).toEqual([]);
    const { runtime, logs } = await session(code.bundles);
    try {
      const binder = runtime.spawnScriptedActor({ classId: "Binder" })!;
      const other = runtime.spawnScriptedActor({ classId: "Binder" })!;
      const shouter = runtime.spawnScriptedActor({ classId: "Shouter" })!;
      const host = scriptHost(runtime);
      host.invokeEngineFunction(shouter, "Shout", { Points: 1 });
      host.invokeEngineFunction(binder, "Stop", {});
      host.invokeEngineFunction(shouter, "Shout", { Points: 2 });
      runtime.getWorld().destroyActor(other.guid);
      runtime.tick();
      // The binding went with its object, not at the event's next Call: nothing holds the destroyed Binder.
      expect(host.globalEventReceivers().map((receiver) => receiver.self)).not.toContain(other);
      host.invokeEngineFunction(shouter, "Shout", { Points: 3 });
      // Each binder bound once; the first stopped after 1, the second was destroyed after 2.
      expect(logs()).toEqual(["same unbind true", "same unbind true", "got 1", "got 1", "got 2"]);
    } finally {
      runtime.stop();
    }
  });

  it("start a handler with a call in progress, so this.ctx and Engine work in it, also after an await", async () => {
    const code = await compileCode([{ name: "Waiter", source: `export default class Waiter extends Actor {
  override beginPlay() {
    Engine.GlobalEvents.bind("${REF}", async (fields) => {
      await Engine.Timers.delay(0.02);
      Engine.Transform.setActorLocation(this.self, { x: fields.Points, y: 0, z: 0 });
      this.log("moved", Engine.Transform.getActorLocation().x, this.ctx.self === this.self);
    });
  }
}` }, { name: "CodeCaller", source: CODE_CALLER }]);
    expect(code.diagnostics).toEqual([]);
    const { runtime, logs } = await session(code.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Waiter" });
      runtime.spawnScriptedActor({ classId: "CodeCaller" });
      for (let tick = 0; tick < 4; tick++) {
        runtime.tick();
        await settle();
      }
      expect(logs()).toEqual(["moved 5 true"]);
    } finally {
      runtime.stop();
    }
  });

  it("drop code bindings on a script reload, and start a second Play session with none", async () => {
    const scripts = await receivers();
    const first = await session(scripts);
    try {
      first.runtime.spawnScriptedActor({ classId: "CodeFan" });
      // A reload is a load that changes a module; loading unchanged scripts again leaves running Code alone.
      await first.runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-"), source: `${script.source}\n// edited` })));
      first.runtime.spawnScriptedActor({ classId: "CodeCaller" });
      expect(first.logs()).toEqual([]);
    } finally {
      first.runtime.stop();
    }
    const second = await session(scripts);
    try {
      second.runtime.spawnScriptedActor({ classId: "CodeCaller" });
      expect(second.logs()).toEqual([]);
      expect(second.errors()).toEqual([]);
    } finally {
      second.runtime.stop();
    }
  });

  it("refuse a call whose fields do not match the event's current fields, naming the class and line, and deliver nothing", async () => {
    const code = await compileCode([{ name: "Fan", source: CODE_FAN }, { name: "Wrong", source: `export default class Wrong extends Actor {
  shout(kind: number) {
    const fields: Record<string, unknown> = kind === 0 ? { Points: 1 } : kind === 1 ? { Points: 1, Items: [], Bonus: 2 } : { Points: "lots", Items: [] };
    Engine.GlobalEvents.call("${REF}", fields);
  }
}` }]);
    expect(code.diagnostics).toEqual([]);
    const { runtime, logs, errors } = await session(code.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Fan" });
      const wrong = runtime.spawnScriptedActor({ classId: "Wrong" })!;
      const host = scriptHost(runtime);
      for (const kind of [0, 1, 2]) host.invokeEngineFunction(wrong, "Shout", { Kind: kind });
      expect(logs()).toEqual([]);
      expect(errors().map((error) => [error.message, error.bodyLine])).toEqual([
        ["Engine.GlobalEvents.call: Global Scored expects Items (String Array) (Wrong line 4).", 4],
        ["Engine.GlobalEvents.call: Global Scored has no field Bonus (Wrong line 4).", 4],
        ["Engine.GlobalEvents.call: Global Scored expects Points (Int), not string (Wrong line 4).", 4],
      ]);
    } finally {
      runtime.stop();
    }
  });

  it("refuse at runtime a reference that is no Global Event, and a field renamed since the code was written", async () => {
    const renamed: GlobalEventCatalogEntry = { ...SCORED, fields: [{ id: "f-points", name: "Score", typeId: "int" }, SCORED.fields[1]!] };
    const code = await compileCode([{ name: "Old", source: `export default class Old extends Actor {
  override beginPlay() {
    const reference = this.pick("x");
    try { Engine.GlobalEvents.bind(reference, () => {}); } catch (error) { this.log(String(error)); }
    Engine.GlobalEvents.call("${REF}" + "", { Points: 1, Items: [] });
  }
  pick(value: string) { return value; }
}` }], [renamed]);
    expect(code.diagnostics.map((entry) => entry.code)).toEqual(["code.global_event_dynamic", "code.global_event_dynamic"]);
    const { runtime, logs, errors } = await session(code.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Old" });
      expect(logs()).toEqual(["Error: Engine.GlobalEvents.bind: x is not a Global Event (Old line 4)."]);
      expect(errors().map((error) => error.message)).toEqual(["Engine.GlobalEvents.call: Global Scored has no field Points (Old line 5)."]);
    } finally {
      runtime.stop();
    }
  });

  it("check a literal call's field names when the Code compiles, and a reference that is no Global Event", async () => {
    const { bundles, diagnostics } = await compileCode([{ name: "Typo", source: `export default class Typo extends Actor {
  override beginPlay() {
    Engine.GlobalEvents.call("${REF}", { Point: 1, Items: [] });
    Engine.GlobalEvents.call("assets/Gone.globalevent.hasset#gone", {});
  }
}` }]);
    expect(bundles).toEqual([]);
    expect(diagnostics.map((entry) => [entry.code, entry.bodyLine, entry.message])).toEqual([
      ["code.global_event_fields", 3, "Line 3: Global Scored has no field Point."],
      ["code.global_event_fields", 3, "Line 3: Global Scored expects Points (Int)."],
      ["code.global_event_missing", 4, "Line 4: assets/Gone.globalevent.hasset#gone is not a Global Event of this project."],
    ]);
  });

  it("cannot bind in a constructor, which runs before any call, with the error this.ctx gives", async () => {
    const code = await compileCode([{ name: "Early", source: `export default class Early extends Actor {
  constructor() {
    super();
    try { Engine.GlobalEvents.bind("${REF}", () => {}); } catch (error) { globalThis.__bindError = String(error); }
  }
  override beginPlay() {}
}` }]);
    expect(code.diagnostics).toEqual([]);
    const { runtime } = await session(code.bundles);
    try {
      runtime.spawnScriptedActor({ classId: "Early" });
      expect((globalThis as { __bindError?: string }).__bindError).toBe(`Error: ${CODE_API_OUTSIDE_CALL}`);
    } finally {
      runtime.stop();
      delete (globalThis as { __bindError?: string }).__bindError;
    }
  });
});

