import { describe, expect, it } from "vitest";
import { animGraphScriptClassId, createDefaultAnimGraph } from "@haptic/anim-graph";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createDefaultSceneSettings } from "@haptic/core";
import { Actor } from "@haptic/object-model";
import { globalEventEntryName, type GraphEdge, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { ScriptHost, type CompiledScript, type ScriptHostServices } from "./script-host";
import { GLOBAL_EVENT_MAX_DEPTH } from "./script-global-events";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

const PING = "ge-ping";
const PONG = "ge-pong";

function services(log: string[], extras: Partial<ScriptHostServices> = {}): ScriptHostServices {
  return {
    log: (_severity, category, message) => { log.push(`${category}: ${message}`); },
    print: () => {},
    destroyActor: () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {},
    reportError: (error) => { throw error; },
    ...extras,
  };
}

/** A hand-written module whose `events` are the entry events of Global Events `guids`, run by export `body`. */
function receiverScript(classId: string, receivers: Record<string, string>): CompiledScript {
  const entries = Object.entries(receivers);
  return {
    assetGuid: `${classId}-asset`, classId, anchors: [],
    source: entries.map(([guid, body]) => `export function ${globalEventEntryName(guid)}(ctx) { ${body} }`).join("\n"),
    entryPoints: entries.map(([guid]) => ({ name: globalEventEntryName(guid), event: globalEventEntryName(guid), isAsync: false })),
  };
}

const logArgs = (category: string) => `ctx.log('log', '${category}', ctx.self.guid + ' ' + JSON.stringify(ctx.commandArgs));`;

describe("Global Event receivers in the script host", () => {
  it("runs every receiver in the order their scripts became active, the caller included, with the Call's arguments", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([
      receiverScript("Hero", { [PING]: logArgs("Hero") }),
      receiverScript("Fan", { [PING]: logArgs("Fan") }),
    ]);
    const fan = new Actor({ classId: "Fan", guid: "fan" });
    const hero = new Actor({ classId: "Hero", guid: "hero" });
    const idle = new Actor({ classId: "Idle", guid: "idle" });
    for (const object of [fan, idle, hero]) host.activateGlobalEvents(object);

    host.createContext(hero, 0, 0).callGlobalEvent(PING, { Points: 3 });

    expect(log).toEqual(['Fan: fan {"Points":3}', 'Hero: hero {"Points":3}']);
  });

  it("does nothing for an event nobody receives or a call without an event", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([receiverScript("Hero", { [PING]: logArgs("Hero") })]);
    const hero = new Actor({ classId: "Hero", guid: "hero" });
    host.activateGlobalEvents(hero);
    const ctx = host.createContext(hero, 0, 0);

    ctx.callGlobalEvent(PONG, {});
    ctx.callGlobalEvent("", {});

    expect(log).toEqual([]);
  });

  it("finishes a Call over the receivers it began with: one destroyed meanwhile is skipped, one begun meanwhile waits", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([
      receiverScript("Hero", { [PING]: "ctx.log('log', 'Run', ctx.self.guid); ctx.$getVariable('during')?.();" }),
    ]);
    const [first, victim, late] = ["first", "victim", "late"].map((guid) => new Actor({ classId: "Hero", guid }));
    first!.setVariable("during", () => {
      victim!.destroyed = true;
      host.activateGlobalEvents(late!);
    });
    host.activateGlobalEvents(first!);
    host.activateGlobalEvents(victim!);

    const ctx = host.createContext(null, 0, 0);
    ctx.callGlobalEvent(PING, {});
    first!.setVariable("during", null);
    ctx.callGlobalEvent(PING, {});

    expect(log).toEqual(["Run: first", "Run: first", "Run: late"]);
    expect(host.globalEventReceivers().map((receiver) => receiver.key)).toEqual([first, late]);
  });

  it("delivers a Global Event called inside a receiver at once, and stops one nested deeper than the limit", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([
      receiverScript("Hero", {
        [PING]: `ctx.log('log', 'Hero', 'ping'); ctx.callGlobalEvent('${PONG}', {}); ctx.log('log', 'Hero', 'after pong');`,
      }),
      receiverScript("Fan", { [PONG]: "ctx.log('log', 'Fan', 'pong');" }),
      receiverScript("Echo", {
        [PING]: `ctx.$setVariable('depth', (ctx.$getVariable('depth') ?? 0) + 1); ctx.callGlobalEvent('${PING}', {});`,
      }),
    ]);
    const hero = new Actor({ classId: "Hero", guid: "hero" });
    const fan = new Actor({ classId: "Fan", guid: "fan" });
    host.activateGlobalEvents(hero);
    host.activateGlobalEvents(fan);
    host.createContext(null, 0, 0).callGlobalEvent(PING, {});
    expect(log).toEqual(["Hero: ping", "Fan: pong", "Hero: after pong"]);

    log.length = 0;
    host.forgetGlobalEventReceiver(hero);
    const echo = new Actor({ classId: "Echo", guid: "echo" });
    host.activateGlobalEvents(echo);
    host.createContext(null, 0, 0).callGlobalEvent(PING, {});
    expect(echo.getVariable("depth")).toBe(GLOBAL_EVENT_MAX_DEPTH);
    expect(log).toEqual([
      `Script: A Global Event was called inside its own receivers more than ${GLOBAL_EVENT_MAX_DEPTH} times; the deeper Calls were skipped.`,
    ]);
  });

  it("stops delivering to an object once it is destroyed or released", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([receiverScript("Hero", { [PING]: logArgs("Hero") })]);
    const [kept, ended, released] = ["kept", "ended", "released"].map((guid) => new Actor({ classId: "Hero", guid }));
    for (const object of [kept!, ended!, released!]) host.activateGlobalEvents(object);

    host.hooksFor("Hero")!.onDestroyed!(ended!);
    host.releaseObject(released!);
    host.createContext(null, 0, 0).callGlobalEvent(PING, {});

    expect(log).toEqual(["Hero: kept {}"]);
    expect(host.globalEventReceivers().map((receiver) => receiver.key)).toEqual([kept]);
  });

  it("follows a script reload: a class that gains the event receives it once, one that loses it no longer does", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([receiverScript("Hero", { [PING]: logArgs("Hero") }), receiverScript("Fan", {})]);
    const hero = new Actor({ classId: "Hero", guid: "hero" });
    const fan = new Actor({ classId: "Fan", guid: "fan" });
    host.activateGlobalEvents(hero);
    host.activateGlobalEvents(fan);
    host.activateGlobalEvents(hero);
    const ctx = host.createContext(null, 0, 0);
    ctx.callGlobalEvent(PING, {});

    for (let reload = 0; reload < 2; reload++) {
      await host.replaceScripts([receiverScript("Hero", {}), receiverScript("Fan", { [PING]: logArgs("Fan") })]);
    }
    ctx.callGlobalEvent(PING, {});

    expect(log).toEqual(["Hero: hero {}", "Fan: fan {}"]);
  });

  it("runs a receiver keyed apart from its object as its exact class, with its extras, until it ends", async () => {
    const log: string[] = [];
    const host = new ScriptHost(services(log));
    await host.replaceScripts([
      receiverScript("AnimObject", { [PING]: "ctx.log('log', 'Anim', ctx.self.guid + ' ' + ctx.getBlackboard('mood'));" }),
    ]);
    const actor = new Actor({ classId: "Hero", guid: "hero" });
    const state = { live: true };
    const key = {};
    host.registerGlobalEventReceiver({
      key, classId: "AnimObject", self: actor,
      extras: () => ({ getBlackboard: (name: string) => (name === "mood" ? "calm" : undefined) }) as never,
      alive: () => state.live,
    });
    const ctx = host.createContext(null, 0, 0);
    ctx.callGlobalEvent(PING, {});
    state.live = false;
    ctx.callGlobalEvent(PING, {});

    expect(log).toEqual(["Anim: hero calm"]);
    expect(host.globalEventReceivers()).toEqual([]);
  });
});

// Real graphs, compiled as the editor compiles them, in an in-process Play session.

/** Each field's id is its name here, so wires and defaults read naturally. */
const PING_FIELDS = [
  { id: "Points", name: "Points", typeId: "int", direction: "in" },
  { id: "Tags", name: "Tags", typeId: "string", container: "array", direction: "in" },
  { id: "Range", name: "Range", typeId: "struct", typeClassId: "engine:IntRange", direction: "in" },
];

const own = (name: string, typeId: string, extra: Record<string, unknown> = {}) =>
  ({ variableName: name, typeId, implicitSelf: true, ...extra });

function pingNode(id: string, kind: "call" | "event", properties: Record<string, unknown> = {}): GraphNode {
  return graphNode(registry, id, kind === "call" ? "globalEvent.call" : "globalEvent.event", {
    globalEventGuid: PING, globalEventName: "Ping", pins: PING_FIELDS, ...properties,
  });
}

function logNode(id: string, category: string): GraphNode {
  return graphNode(registry, id, "debug.log", { category });
}

/** Global Ping → log Points, then the Tags length, then Range, under `category`. */
function receiverNodes(prefix: string, category: string): { nodes: GraphNode[]; edges: GraphEdge[] } {
  return {
    nodes: [
      pingNode(`${prefix}-ping`, "event"),
      logNode(`${prefix}-points`, category),
      graphNode(registry, `${prefix}-count`, "array.length"),
      logNode(`${prefix}-tags`, category),
      logNode(`${prefix}-range`, category),
    ],
    edges: [
      wire(`${prefix}-ping`, "execOut", `${prefix}-points`, "execIn"),
      wire(`${prefix}-points`, "execOut", `${prefix}-tags`, "execIn"),
      wire(`${prefix}-tags`, "execOut", `${prefix}-range`, "execIn"),
      wire(`${prefix}-ping`, "Points", `${prefix}-points`, "message"),
      wire(`${prefix}-ping`, "Tags", `${prefix}-count`, "array"),
      wire(`${prefix}-count`, "out", `${prefix}-tags`, "message"),
      wire(`${prefix}-ping`, "Range", `${prefix}-range`, "message"),
    ],
  };
}

function graph(nodes: GraphNode[], edges: GraphEdge[]): LogicGraph {
  return { id: "event-graph", kind: "event", nodes, edges };
}

/** A receiver Class: its Global Ping logs what arrived. */
function receiverClass(classId: string, parentClassId = "Actor"): CompiledScript {
  const { nodes, edges } = receiverNodes("r", classId);
  return compileClassScript({ registry, classId, parentClassId, graph: graph(nodes, edges) });
}

/**
 * The caller: Begin Play calls Global Ping with a Make Array of "a", "b", "c" (a new array, owned by nobody yet), then
 * logs its own Items length. It also receives Ping.
 */
function callerClass(): CompiledScript {
  const own = receiverNodes("self", "Caller");
  return compileClassScript({
    registry,
    classId: "Caller",
    variables: [{ name: "Items", type: "string", container: "array", defaultValue: ["a", "b"] }],
    graph: graph([
      graphNode(registry, "begin", "flow.event.beginPlay"),
      graphNode(registry, "plus", "array.make", {
        count: 3, itemType: { kind: "string" }, "default:item0": "a", "default:item1": "b", "default:item2": "c",
      }),
      pingNode("call", "call", { "default:Points": 3, "default:Range": { Min: 1, Max: 5 } }),
      graphNode(registry, "items-after", "variables.get", { variableName: "Items", typeId: "string", container: "array", implicitSelf: true }),
      graphNode(registry, "count-after", "array.length"),
      logNode("after", "After"),
      ...own.nodes,
    ], [
      wire("begin", "execOut", "call", "execIn"),
      wire("plus", "out", "call", "Tags"),
      wire("call", "execOut", "after", "execIn"),
      wire("items-after", "value", "count-after", "array"),
      wire("count-after", "out", "after", "message"),
      ...own.edges,
    ]),
  });
}

/** Global Ping → Set Mine = Tags → Append Array Item adds "z" to Mine → log the Mine length. */
function mutatorClass(): CompiledScript {
  const mine = own("Mine", "string", { container: "array" });
  return compileClassScript({
    registry,
    classId: "Mutator",
    variables: [{ name: "Mine", type: "string", container: "array", defaultValue: [] }],
    graph: graph([
      pingNode("ping", "event"),
      graphNode(registry, "keep", "variables.set", mine),
      graphNode(registry, "get", "variables.get", mine),
      graphNode(registry, "grow", "array.append", { "default:item": "z" }),
      graphNode(registry, "get-after", "variables.get", mine),
      graphNode(registry, "count", "array.length"),
      logNode("log", "Mutator"),
    ], [
      wire("ping", "execOut", "keep", "execIn"),
      wire("ping", "Tags", "keep", "value"),
      wire("keep", "execOut", "grow", "execIn"),
      wire("get", "value", "grow", "target"),
      wire("grow", "execOut", "log", "execIn"),
      wire("get-after", "value", "count", "array"),
      wire("count", "out", "log", "message"),
    ]),
  });
}

const CATEGORIES = ["Alpha", "Beta", "Caller", "After", "Mutator", "Delayed", "Scene:scenario-scene", "SessionGI"];

function logged(commands: readonly CommandMessage[]): string[] {
  return commands.flatMap((command) =>
    command.type === "log" && CATEGORIES.includes(command.category) ? [`${command.category}: ${command.message}`] : []);
}

describe("Global Event nodes in Play", () => {
  it("deliver the Call's values to two Classes and the caller in Begin Play order, sharing the array copy-on-write", async () => {
    const scenario = await startGraphScenario({
      scripts: [receiverClass("Alpha"), mutatorClass(), receiverClass("Beta"), callerClass()],
      actors: [
        createActor("alpha", "Alpha", { classId: "Alpha" }),
        createActor("mutator", "Mutator", { classId: "Mutator" }),
        createActor("beta", "Beta", { classId: "Beta" }),
        createActor("caller", "Caller", { classId: "Caller" }),
      ],
    });
    scenario.stop();
    expect(logged(scenario.commands)).toEqual([
      "Alpha: 3", "Alpha: 3", "Alpha: {Max: 5, Min: 1}",
      // The Mutator grows its own copy; nobody else sees the added item.
      "Mutator: 4",
      "Beta: 3", "Beta: 3", "Beta: {Max: 5, Min: 1}",
      "Caller: 3", "Caller: 3", "Caller: {Max: 5, Min: 1}",
      "After: 2",
    ]);
  });

  it("reach a Scene script and the Game Instance, and a receiver that waits continues on its own", async () => {
    const delayed = graph([
      pingNode("ping", "event"),
      graphNode(registry, "wait", "timers.delay", { "default:duration": 0.05 }),
      logNode("log", "Delayed"),
    ], [
      wire("ping", "execOut", "wait", "execIn"),
      wire("wait", "execOut", "log", "execIn"),
      wire("ping", "Points", "log", "message"),
    ]);
    const scenario = await startGraphScenario({
      scripts: [
        receiverClass("SessionGI", "GameInstance"),
        receiverClass("Scene:scenario-scene", "Scene"),
        compileClassScript({ registry, classId: "Waiter", graph: delayed }),
        callerClass(),
      ],
      runtime: { gameInstanceClass: "SessionGI" },
      actors: [createActor("waiter", "Waiter", { classId: "Waiter" }), createActor("caller", "Caller", { classId: "Caller" })],
    });
    const atCall = logged(scenario.commands);
    await scenario.tick(6);
    scenario.stop();
    expect(atCall.filter((line) => /^(SessionGI|Scene:scenario-scene|After|Delayed): /.test(line))).toEqual([
      "SessionGI: 3", "SessionGI: 3", "SessionGI: {Max: 5, Min: 1}",
      "Scene:scenario-scene: 3", "Scene:scenario-scene: 3", "Scene:scenario-scene: {Max: 5, Min: 1}",
      "After: 2",
    ]);
    expect(logged(scenario.commands).filter((line) => line.startsWith("Delayed: "))).toEqual(["Delayed: 3"]);
  });

  it("start every Play session with no receivers from the one before", async () => {
    const play = async () => {
      const scenario = await startGraphScenario({
        scripts: [receiverClass("Alpha"), callerClass()],
        actors: [createActor("alpha", "Alpha", { classId: "Alpha" }), createActor("caller", "Caller", { classId: "Caller" })],
      });
      scenario.stop();
      return logged(scenario.commands).filter((line) => line.startsWith("Alpha: "));
    };
    const first = await play();
    expect(await play()).toEqual(first);
    expect(first).toEqual(["Alpha: 3", "Alpha: 3", "Alpha: {Max: 5, Min: 1}"]);
  });
});

/**
 * A receiver whose Global Ping logs `heard <Points>` (then destroys itself when `selfDestruct`), whose Begin Play logs
 * `begun` and whose On Actor Destroyed logs `destroyed`, all under `classId`.
 */
function lifecycleReceiver(classId: string, selfDestruct = false): CompiledScript {
  const nodes = [
    pingNode("ping", "event"),
    graphNode(registry, "heard", "string.format", { "default:format": "heard {points}" }),
    logNode("log-heard", classId),
    graphNode(registry, "begin", "flow.event.beginPlay"),
    graphNode(registry, "log-begun", "debug.log", { category: classId, "default:message": "begun" }),
    graphNode(registry, "destroyed", "flow.event.destroyed"),
    graphNode(registry, "log-destroyed", "debug.log", { category: classId, "default:message": "destroyed" }),
    ...(selfDestruct ? [graphNode(registry, "destroy", "actor.destroy")] : []),
  ];
  return compileClassScript({
    registry,
    classId,
    graph: graph(nodes, [
      wire("ping", "execOut", "log-heard", "execIn"),
      wire("ping", "Points", "heard", "arg:points"),
      wire("heard", "out", "log-heard", "message"),
      ...(selfDestruct ? [wire("log-heard", "execOut", "destroy", "execIn")] : []),
      wire("begin", "execOut", "log-begun", "execIn"),
      wire("destroyed", "execOut", "log-destroyed", "execIn"),
    ]),
  });
}

/** Begin Play calls Global Ping with Points `points`. */
function beginPlayCaller(classId: string, points: number, parentClassId = "Actor"): CompiledScript {
  return compileClassScript({
    registry,
    classId,
    parentClassId,
    graph: graph([
      graphNode(registry, "begin", "flow.event.beginPlay"),
      pingNode("call", "call", { "default:Points": points }),
    ], [wire("begin", "execOut", "call", "execIn")]),
  });
}

function lines(commands: readonly CommandMessage[], categories: readonly string[]): string[] {
  return commands.flatMap((command) =>
    command.type === "log" && categories.includes(command.category) ? [`${command.category}: ${command.message}`] : []);
}

describe("when Global Event receivers register", () => {
  it("registers every object a Scene load realizes before its first Begin Play, so the Scene script's Begin Play reaches its actors", async () => {
    const scenario = await startGraphScenario({
      scripts: [beginPlayCaller("Scene:scenario-scene", 3, "Scene"), lifecycleReceiver("Alpha"), lifecycleReceiver("Beta")],
      actors: [createActor("alpha", "Alpha", { classId: "Alpha" }), createActor("beta", "Beta", { classId: "Beta" })],
    });
    scenario.stop();
    // Each receiver may hear it before its own Begin Play, which still runs once afterwards.
    expect(lines(scenario.commands, ["Alpha", "Beta"]).filter((line) => !line.endsWith("destroyed"))).toEqual([
      "Alpha: heard 3", "Beta: heard 3", "Alpha: begun", "Beta: begun",
    ]);
  });

  it("reaches an actor later in begin order from an earlier actor's Begin Play", async () => {
    const scenario = await startGraphScenario({
      scripts: [beginPlayCaller("Caller", 5), lifecycleReceiver("Alpha")],
      actors: [createActor("caller", "Caller", { classId: "Caller" }), createActor("alpha", "Alpha", { classId: "Alpha" })],
    });
    scenario.stop();
    expect(lines(scenario.commands, ["Alpha"]).filter((line) => !line.endsWith("destroyed"))).toEqual(["Alpha: heard 5", "Alpha: begun"]);
  });

  it("keeps the lifecycle of a receiver that destroys itself before it began: Destroy Actor waits for the step's end, so Begin Play and On Destroyed each run once", async () => {
    const scenario = await startGraphScenario({
      scripts: [beginPlayCaller("Caller", 5), lifecycleReceiver("Alpha", true)],
      actors: [createActor("caller", "Caller", { classId: "Caller" }), createActor("alpha", "Alpha", { classId: "Alpha" })],
    });
    await scenario.tick(2);
    const alpha = scenario.runtime.getWorld().findActor("alpha");
    scenario.stop();
    expect(lines(scenario.commands, ["Alpha"])).toEqual(["Alpha: heard 5", "Alpha: begun", "Alpha: destroyed"]);
    expect(alpha).toBeUndefined();
  });

  it("registers a spawned actor before its own Begin Play, so a call there reaches it", async () => {
    const scenario = await startGraphScenario({ scripts: [beginPlayCaller("Spawned", 8), lifecycleReceiver("Alpha")], actors: [] });
    const spawned = compileClassScript({
      registry,
      classId: "Spawned",
      graph: graph([
        graphNode(registry, "begin", "flow.event.beginPlay"),
        pingNode("call", "call", { "default:Points": 8 }),
        ...receiverNodes("self", "Spawned").nodes,
      ], [wire("begin", "execOut", "call", "execIn"), ...receiverNodes("self", "Spawned").edges]),
    });
    await scenario.runtime.loadScripts([spawned, lifecycleReceiver("Alpha")]);
    scenario.runtime.spawnScriptedActor({ classId: "Spawned" });
    scenario.stop();
    expect(lines(scenario.commands, ["Spawned"])[0]).toBe("Spawned: 8");
  });
});

/** Event Tick calls Global Ping with Points 7. */
function tickCaller(classId: string): CompiledScript {
  return compileClassScript({
    registry,
    classId,
    graph: graph([
      graphNode(registry, "tick", "flow.event.tick"),
      pingNode("call", "call", { "default:Points": 7 }),
    ], [wire("tick", "execOut", "call", "execIn")]),
  });
}

/** A graph whose Global Ping logs Points under `category`. */
function pointsReceiver(category: string): LogicGraph {
  return graph([pingNode("ping", "event"), logNode("log", category)], [
    wire("ping", "execOut", "log", "execIn"),
    wire("ping", "Points", "log", "message"),
  ]);
}

describe("Global Events between the main Scene and a Scene Layer", () => {
  it("reach a Scene Layer script from an Actor Class in the main Scene, and an Actor Class from the Scene Layer script", async () => {
    const pong = (id: string, kind: "call" | "event", properties: Record<string, unknown> = {}) =>
      pingNode(id, kind, { globalEventGuid: PONG, globalEventName: "Pong", ...properties });
    /** Event Tick calls `call` with Points `points`; `receive` logs Points under `category`. */
    const ticker = (classId: string, parentClassId: string, call: typeof pingNode, points: number, receive: typeof pingNode, category: string) =>
      compileClassScript({
        registry, classId, parentClassId,
        graph: graph([
          graphNode(registry, "tick", "flow.event.tick"),
          call("call", "call", { "default:Points": points }),
          receive("heard", "event"),
          logNode("log", category),
        ], [
          wire("tick", "execOut", "call", "execIn"),
          wire("heard", "execOut", "log", "execIn"),
          wire("heard", "Points", "log", "message"),
        ]),
      });
    const commands: CommandMessage[] = [];
    const scene = createDefaultScene();
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playSceneGuid: "main",
      playScene: {
        ...scene,
        actors: [createActor("fan", "Fan", { classId: "Fan" })],
        settings: { ...scene.settings, sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }] },
      },
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), name: "HUD", script: { nodes: [], edges: [] } } },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        ticker("Fan", "Actor", pingNode, 1, pong, "Fan heard Pong"),
        ticker("SceneLayer:hud", "SceneLayer", pong, 2, pingNode, "Layer heard Ping"),
      ]);
      await runtime.realizePlayWorld();
      runtime.start();
      for (let tick = 0; tick < 4; tick++) runtime.tick();
      expect(new Set(lines(commands, ["Fan heard Pong", "Layer heard Ping"]))).toEqual(new Set(["Fan heard Pong: 2", "Layer heard Ping: 1"]));
      expect(runtime.getWorld().getSceneLayers().map((layer) => layer.classId)).toEqual(["SceneLayer:hud"]);
    } finally {
      runtime.stop();
    }
  });
});

describe("Global Event receivers that run as another object", () => {
  it("reach an Animation Graph's Animation Object once it initialized, with its actor as Self", async () => {
    const commands: CommandMessage[] = [];
    const objectScript = compileClassScript({ registry, classId: animGraphScriptClassId("graph-1"), parentClassId: "Object", graph: pointsReceiver("Anim") });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: {
        name: "Anim", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
        actors: [createActor("hero", "Hero", {
          classId: "Hero",
          components: [{ id: "anim-1", classId: "AnimationGraphComponent", properties: { graphGuid: "graph-1" } }],
        })],
      },
      animGraphs: { "graph-1": createDefaultAnimGraph() },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([objectScript, tickCaller("Hero")]);
      runtime.start();
      await runtime.realizePlayWorld();
      for (let tick = 0; tick < 3; tick++) runtime.tick();
      const anim = commands.flatMap((command) => command.type === "log" && command.category === "Anim" ? [command.message] : []);
      expect(anim.length).toBeGreaterThan(0);
      expect(new Set(anim)).toEqual(new Set(["7"]));
    } finally {
      runtime.stop();
    }
  });

  it.each(["its own", "an inherited"])("reach a Behaviour Tree Task with no other event while it runs, through %s event node, with its own Finish Execute", async (whose) => {
    const commands: CommandMessage[] = [];
    const task = graph([
      pingNode("ping", "event"),
      logNode("log", "Task"),
      graphNode(registry, "finish", "bt.finish", { "default:success": true }),
    ], [
      wire("ping", "execOut", "log", "execIn"),
      wire("ping", "Points", "log", "message"),
      wire("log", "execOut", "finish", "execIn"),
    ]);
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1,
      playScene: {
        name: "AI", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
        actors: [createActor("guard", "Guard", {
          classId: "Guard",
          components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }],
        })],
      },
      behaviourTrees: { "tree-1": { name: "Listen", rootId: "listen", blackboardGuid: null, nodes: [
        { id: "listen", kind: "task", classId: whose === "its own" ? "BTTask_Listen" : "BTTask_Child", children: [], decorators: [], services: [], properties: {} },
      ] } },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        compileClassScript({ registry, classId: "BTTask_Listen", parentClassId: "BTTask", graph: task }),
        compileClassScript({ registry, classId: "BTTask_Child", parentClassId: "BTTask_Listen", graph: graph([], []) }),
        tickCaller("Guard"),
      ]);
      runtime.start();
      await runtime.realizePlayWorld();
      for (let tick = 0; tick < 4; tick++) runtime.tick();
      const heard = commands.flatMap((command) => command.type === "log" && command.category === "Task" ? [command.message] : []);
      expect(heard.length).toBeGreaterThan(0);
      expect(new Set(heard)).toEqual(new Set(["7"]));
    } finally {
      runtime.stop();
    }
  });
});
