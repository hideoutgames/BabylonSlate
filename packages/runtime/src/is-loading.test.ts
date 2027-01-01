import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createSceneStreamingActor, type SaveGameStorage, type SerializedActor } from "@haptic/core";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
class MemoryStorage implements SaveGameStorage {
  private readonly files = new Map<string, string>();
  async read(key: string) { return this.files.get(key) ?? null; }
  async write(key: string, text: string) { this.files.set(key, text); }
  async remove(key: string) { this.files.delete(key); }
  async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
}
const saver = { id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, persistDestruction: true } };

/** A graph that asks Is Loading on `event`, after a Delay too if `waits`, and prints `name` with the output that ran. */
function asks(name: string, event: string, { waits = false, spawns = "" } = {}): LogicGraph {
  const n = (id: string, type: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, type, properties);
  const ask = (id: string, when: string) => ({
    nodes: [n(id, "saveGame.isLoading"), ...["false", "true"].map((output) => n(`${id}-${output}`, "debug.print", { "default:value": `${name}${when} ${output}` }))],
    edges: [wire(id, "false", `${id}-false`, "execIn"), wire(id, "true", `${id}-true`, "execIn")],
  });
  const first = ask("ask", ""), later = ask("later", " later");
  return { id: "event-graph", kind: "event",
    nodes: [n("event", event), ...first.nodes, ...(waits ? [n("wait-false", "timers.delay", { "default:duration": 0.01 }), n("wait-true", "timers.delay", { "default:duration": 0.01 }), ...later.nodes] : []),
      ...(spawns ? ["false", "true"].map((output) => n(`spawn-${output}`, "actor.spawn", { "default:classId": spawns })) : [])],
    edges: [wire("event", "execOut", "ask", "execIn"), ...first.edges,
      ...(waits ? [wire("ask-false", "execOut", "wait-false", "execIn"), wire("ask-true", "execOut", "wait-true", "execIn"), wire("wait-false", "execOut", "later", "execIn"), wire("wait-true", "execOut", "later", "execIn"), ...later.edges] : []),
      ...(spawns ? ["false", "true"].map((output) => wire(`ask-${output}`, "execOut", `spawn-${output}`, "execIn")) : [])] };
}
const begins = (classId: string, parentClassId = "Actor", options: Parameters<typeof asks>[2] = {}) => compileClassScript({ registry, classId, parentClassId, graph: asks(classId, "flow.event.beginPlay", options) });

/** `begins`, and the same on Event On Actor Destroyed. */
function both(classId: string, parentClassId: string): CompiledScript {
  const start = asks(classId, "flow.event.beginPlay"), end = asks(`${classId} destroyed`, "flow.event.destroyed");
  const last = (id: string) => `end-${id}`;
  return compileClassScript({ registry, classId, parentClassId, graph: { ...start, nodes: [...start.nodes, ...end.nodes.map((node) => ({ ...node, id: last(node.id) }))],
    edges: [...start.edges, ...end.edges.map((edge) => ({ ...edge, id: last(edge.id), sourceNodeId: last(edge.sourceNodeId), targetNodeId: last(edge.targetNodeId) }))] } });
}

async function play(actors: SerializedActor[], scripts: CompiledScript[], storage = new MemoryStorage(), options: Partial<RuntimeDriverOptions> = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 0.02, playSceneGuid: "level", playScene: { ...createDefaultScene(), actors },
    gameInstanceClass: "Game", onCommand: (command) => commands.push(command), ...options });
  const service = runtime.configureSaveGame({ projectId: "project", definition: { id: "progress", schemaVersion: 1, fields: [] }, storage });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const tick = async (count = 4) => { for (let i = 0; i < count; i++) { runtime.tick(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); } };
  let seen = 0;
  /** What the graphs printed since the last call. */
  const said = () => commands.slice(seen, seen = commands.length).flatMap((command) => command.type === "print" ? [command.message] : []);
  const load = async () => { expect(await service.loadGame()).toMatchObject({ ok: true }); };
  const save = async () => { expect(await service.saveGame()).toMatchObject({ ok: true }); };
  await tick();
  return { runtime, service, commands, tick, said, load, save, count: (classId: string) => runtime.getWorld().getActors().filter((actor) => actor.classId === classId).length };
}
const loaded = (options: Parameters<typeof asks>[2] = {}) => compileClassScript({ registry, classId: "Game", parentClassId: "GameInstance", graph: asks("Game", "flow.event.gameLoaded", options) });

describe("Is Loading", () => {
  it("runs True in On Game Loaded, and False once a Delay there has passed", async () => {
    const { runtime, said, save, load, tick } = await play([], [loaded({ waits: true })]);
    try {
      await save();
      expect(said()).toEqual([]);
      await load();
      expect(said()).toEqual(["Game true"]);
      await tick();
      expect(said()).toEqual(["Game later false"]);
    } finally { runtime.stop(); }
  });

  it("runs False at the start, after Change Scene and in a streamed level, for a spawned actor, and after Save Game and New Game", async () => {
    const level = { ...createDefaultScene(), actors: [createActor("guest", "Guest", { classId: "Guest" })] };
    const { runtime, service, said, save, tick } = await play([createActor("host", "Host", { classId: "Host" }), createSceneStreamingActor("door", "room", "Room")],
      [loaded(), begins("Host"), begins("Guest")], undefined, { sceneLibrary: { room: level } });
    try {
      expect(said()).toEqual(["Host false"]);
      await save();
      expect(await service.newGame()).toMatchObject({ ok: true });
      runtime.spawnScriptedActor({ classId: "Host" });
      await runtime.loadSceneStream(runtime.getWorld().findActor("door")!);
      await tick();
      expect(said()).toEqual(["Host false", "Guest false"]);
      await runtime.changeSceneAsync("room");
      await tick();
      expect(said()).toEqual(["Guest false"]);
    } finally { runtime.stop(); }
  });

  it("runs False for an actor that a script spawns in On Game Loaded: the save does not hold it", async () => {
    const { runtime, said, save, load } = await play([], [loaded({ spawns: "Guest" }), begins("Guest")]);
    try {
      await save();
      await load();
      expect(said()).toEqual(["Game true", "Guest false"]);
    } finally { runtime.stop(); }
  });

  it("runs True in the Begin Play of a list item that a load makes", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "list", classId: "2DVirtualizedListComponent", properties: { width: 4, height: 1, itemClassId: "Row", itemCount: 0, overscan: 0 } }] })];
    const { runtime, said, save, load } = await play([], [loaded(), begins("Row", "SceneLayerActor", { waits: true })], undefined, { sceneLayerLibrary: { menu: layer } });
    try {
      const menu = runtime.createSceneLayer("menu")!, list = runtime.getWorld().findActor(`${menu.guid}:menu`)!.components[0]!;
      await save();
      list.setVariable("itemCount", 1);
      await load();
      expect(said()).toEqual(["Row true", "Game true"]);
    } finally { runtime.stop(); }
  });

  it("runs True in the Begin Play of what a load shows again in a Layer Component, and in the On Actor Destroyed of what it takes the place of", async () => {
    const sign = createActor("sign", "Sign", { components: [
      { id: "save", classId: "SaveGameComponent", properties: { componentVariables: { shown: ["layerActorClassId"] } } },
      { id: "shown", classId: "LayerComponent", properties: { layerActorClassId: "Badge", drawSize: [300, 100] } }] });
    const { runtime, said, save, load, tick } = await play([sign], [loaded(), begins("Badge", "SceneLayerActor"), both("Other", "SceneLayerActor")]);
    try {
      expect(said()).toEqual(["Badge false"]);
      await save();
      const actor: Actor = runtime.getWorld().findActor("sign")!;
      actor.components[1]!.setVariable("layerActorClassId", "Other");
      (runtime as unknown as { layerComponents: { attach(actor: Actor): void } }).layerComponents.attach(actor);
      await tick();
      expect(said()).toEqual(["Other false"]);
      await load();
      await tick();
      // The destroyed one still knows its name, and the load is done with the world by then.
      expect(said()).toEqual(["Other destroyed true", "Game true", "Badge true"]);
    } finally { runtime.stop(); }
  });

  it.each([["saved with the game", true], ["not saved", false]])("leaves one helper, %s, that a Begin Play spawns behind False, after a load in the same session and in a new one", async (_what, saves) => {
    const spawner = (): LogicGraph => {
      const graph = asks("Spawner", "flow.event.beginPlay");
      return { ...graph, nodes: [...graph.nodes, graphNode(registry, "spawn", "actor.spawn", { "default:classId": "Helper" })], edges: [...graph.edges, wire("ask-false", "execOut", "spawn", "execIn")] };
    };
    const scripts = () => [loaded(), compileClassScript({ registry, classId: "Spawner", graph: spawner() }), { ...begins("Helper"), ...(saves ? { components: [saver] } : {}) }];
    const actors = () => [createActor("spawner", "Spawner", { classId: "Spawner", components: [saver] })], storage = new MemoryStorage();
    const first = await play(actors(), scripts(), storage);
    try {
      expect(first.count("Helper")).toBe(1);
      await first.save();
      await first.load();
      await first.tick();
      expect(first.count("Helper")).toBe(1);
      // New Game puts the placed actors back and removes the spawned ones it knows; no Begin Play runs.
      expect(await first.service.newGame()).toMatchObject({ ok: true });
      await first.tick();
      expect(first.count("Helper")).toBe(saves ? 0 : 1);
    } finally { first.runtime.stop(); }
    const next = await play(actors(), scripts(), storage);
    try {
      expect(next.said()).toEqual(["Spawner false", "Helper false"]);
      await next.load();
      await next.tick();
      // The save made its Helper, which began play with that.
      expect([next.count("Helper"), next.said()]).toEqual([1, saves ? ["Helper true", "Game true"] : ["Game true"]]);
    } finally { next.runtime.stop(); }
  });
});
