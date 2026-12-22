import { beforeAll, describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedScene } from "@haptic/core";
import { initNavigation, mergeNavBakeMeshes } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { compileGraph, type GraphEdge, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;
const registry = createDefaultNodeRegistry();

function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node definition ${typeId}`);
  return { id, typeId, position: { x: 0, y: 0 }, pins: def.pins(properties), properties };
}

function edge(sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string): GraphEdge {
  return { id: `${sourceNodeId}.${sourcePinId}>${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

const at = (x: number, z = 0) => ({ x, y: 0, z });

/** A Move to and a Debug Log of its Result on each of its outputs: category `Then` now, `<label>` on On Finished. */
function moveTo(id: string, destination: { x: number; y: number; z: number }, label: string): { nodes: GraphNode[]; edges: GraphEdge[] } {
  return {
    nodes: [
      node(id, "navigation.moveTo", { "default:destination": destination }),
      node(`${id}-then`, "debug.log", { category: "Then" }),
      node(`${id}-finished`, "debug.log", { category: label }),
    ],
    edges: [
      edge(id, "execOut", `${id}-then`, "execIn"),
      edge(id, "result", `${id}-then`, "message"),
      edge(id, "onFinished", `${id}-finished`, "execIn"),
      edge(id, "result", `${id}-finished`, "message"),
    ],
  };
}

/** Begin Play runs `first`; `after` is appended to the first Move to's instant output chain. */
function beginPlayGraph(parts: Array<{ nodes: GraphNode[]; edges: GraphEdge[] }>, chain: GraphEdge[] = []): LogicGraph {
  return {
    id: "events",
    kind: "event",
    nodes: [node("begin", "flow.event.beginPlay"), ...parts.flatMap((part) => part.nodes)],
    edges: [edge("begin", "execOut", parts[0]!.nodes[0]!.id, "execIn"), ...parts.flatMap((part) => part.edges), ...chain],
  };
}

/** A logged line and the test tick it arrived in (-1: before the first, as Begin Play runs). */
type Line = { category: string; message: string; tick: number };

async function play(options: {
  graph: LogicGraph;
  navmesh: Uint8Array | null;
  agent?: boolean;
  start?: { x: number; z: number };
  ticks?: number;
  during?: (runtime: ReturnType<typeof createInProcessRuntime>, tick: number) => void;
}): Promise<Line[]> {
  const commands: CommandMessage[] = [];
  const scene: SerializedScene = {
    name: "Nav", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
    actors: [createActor("walker", "Walker", {
      classId: "Hero",
      transform: { position: [options.start?.x ?? -4 * M, 0, options.start?.z ?? -4 * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: options.agent === false ? [] : [
        { id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } },
      ],
    })],
  };
  const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command), playScene: scene });
  const compiled = compileGraph(options.graph, { assetGuid: "hero-graph", registry });
  await runtime.loadScripts([{
    assetGuid: "hero-graph", classId: "Hero", parentClassId: "Actor",
    source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints,
  }]);
  if (options.navmesh) await runtime.loadNavMesh(options.navmesh);
  const lines: Line[] = [];
  let seen = 0;
  const collect = (tick: number) => {
    for (const command of commands.slice(seen)) {
      if (command.type === "log" && command.category !== "Navigation" && command.category !== "Script") {
        lines.push({ category: command.category ?? "", message: command.message, tick });
      }
    }
    seen = commands.length;
  };
  runtime.start();
  runtime.realizePlayWorld();
  collect(-1);
  for (let tick = 0; tick < (options.ticks ?? 400); tick++) {
    options.during?.(runtime, tick);
    runtime.tick();
    collect(tick);
  }
  runtime.stop();
  return lines;
}

const summary = (lines: readonly Line[]) => lines.map((line) => `${line.category}: ${line.message}`);

describe("Move to's On Finished and Result", () => {
  let ground: Uint8Array;
  let islands: Uint8Array;
  beforeAll(async () => {
    await initNavigation();
    const floor = (minX: number, maxX: number) => ({
      positions: [minX, 0, -10, maxX, 0, -10, maxX, 0, 10, minX, 0, 10].map((value) => value * M),
      indices: [0, 3, 2, 0, 2, 1],
    });
    ground = await generateNavMesh(floor(-10, 10));
    islands = await generateNavMesh(mergeNavBakeMeshes([floor(-10, -2), floor(2, 10)]));
  });

  it("runs the first output at once with Result None, then On Finished with Success once the agent arrives", async () => {
    const lines = await play({ graph: beginPlayGraph([moveTo("move", at(4 * M, 4 * M), "Finished")]), navmesh: ground });

    expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
    // Walking about 11 m at 3.5 m/s takes seconds, not the tick it started in.
    expect(lines[1]!.tick - lines[0]!.tick).toBeGreaterThan(60);
  });

  it.each([
    ["the scene has no baked NavMesh", { navmesh: null }],
    ["the actor has no Nav Agent", { agent: false }],
    ["the destination is too far from the NavMesh", { destination: at(30 * M) }],
    ["the actor is not standing on the NavMesh", { start: { x: 30 * M, z: 0 } }],
  ] as const)("finishes Failed in a later tick, after the first output, when %s", async (_label, setup) => {
    const options = setup as { navmesh?: null; agent?: boolean; destination?: { x: number; y: number; z: number }; start?: { x: number; z: number } };
    const lines = await play({
      graph: beginPlayGraph([moveTo("move", options.destination ?? at(4 * M, 4 * M), "Finished")]),
      navmesh: options.navmesh === null ? null : ground,
      agent: options.agent,
      start: options.start,
      ticks: 10,
    });

    expect(summary(lines)).toEqual(["Then: None", "Finished: Failed"]);
    expect(lines[1]!.tick).toBeGreaterThan(lines[0]!.tick);
  });

  it("finishes Failed once an agent with no route stops at the end of its partial path", async () => {
    const lines = await play({
      graph: beginPlayGraph([moveTo("move", at(6 * M), "Finished")]),
      navmesh: islands,
      start: { x: -6 * M, z: 0 },
    });

    expect(summary(lines)).toEqual(["Then: None", "Finished: Failed"]);
  });

  it("finishes the first move Aborted when a second Move to supersedes it, and the second with Success", async () => {
    const first = moveTo("first", at(-4 * M, 4 * M), "First");
    const second = moveTo("second", at(4 * M, -4 * M), "Second");
    // The second Move to runs on the first one's instant output.
    const lines = await play({ graph: beginPlayGraph([first, second], [edge("first-then", "execOut", "second", "execIn")]), navmesh: ground });

    expect(summary(lines)).toEqual(["Then: None", "Then: None", "First: Aborted", "Second: Success"]);
  });

  it("finishes Aborted when Stop Movement stops the move", async () => {
    const move = moveTo("move", at(4 * M, 4 * M), "Finished");
    const stop = { nodes: [node("stop", "navigation.stopMovement")], edges: [] };
    const lines = await play({ graph: beginPlayGraph([move, stop], [edge("move-then", "execOut", "stop", "execIn")]), navmesh: ground, ticks: 10 });

    expect(summary(lines)).toEqual(["Then: None", "Finished: Aborted"]);
  });

  it("sends an actor spawned from Event Tick once it has entered the world, as told last", async () => {
    const results: string[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, playScene: { ...createDefaultScene(), actors: [createActor("base", "Base", { classId: "Base" })] },
      onCommand: (command) => { if (command.type === "log" && command.category === "Result") results.push(command.message); },
    });
    await runtime.loadScripts([
      { assetGuid: "base-script", classId: "Base", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }], source: `
export function onTick(ctx) {
  if (ctx.tickIndex !== 1) return;
  const send = (label, x, stop) => {
    const unit = ctx.spawnActor("Unit");
    const move = ctx.moveTo(unit, { x, y: 0, z: 0 }, true);
    if (stop) ctx.stopMovement(unit);
    ctx.waitMoveTo(move).then((result) => ctx.log("log", "Result", label + " " + result));
  };
  send("far", ${2 * M}, false);
  send("stopped", ${2 * M}, true);
}` },
      { assetGuid: "unit-script", classId: "Unit", parentClassId: "Actor", anchors: [], entryPoints: [], source: "",
        components: [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } }] },
    ]);
    await runtime.loadNavMesh(ground);
    runtime.start();
    runtime.realizePlayWorld();
    for (let tick = 0; tick < 200; tick++) runtime.tick();
    expect(results).toEqual(["stopped Aborted", "far Success"]);
    runtime.stop();
  });

  it("runs no On Finished for an actor destroyed while it moves", async () => {
    const lines = await play({
      graph: beginPlayGraph([moveTo("move", at(4 * M, 4 * M), "Finished")]),
      navmesh: ground,
      during: (runtime, tick) => { if (tick === 20) runtime.getWorld().destroyActor("walker"); },
    });

    expect(summary(lines)).toEqual(["Then: None"]);
  });

  it("patrols between two points for as long as On Finished is wired back", async () => {
    const lines = await play({
      graph: beginPlayGraph([moveTo("a", at(0), "A"), moveTo("b", at(4 * M), "B")], [edge("a-finished", "execOut", "b", "execIn"), edge("b-finished", "execOut", "a", "execIn")]),
      navmesh: null,
      ticks: 12,
    });
    const finished = lines.filter((line) => line.category !== "Then");
    expect(finished.map((line) => line.category).slice(0, 6)).toEqual(["A", "B", "A", "B", "A", "B"]);
    // Each walk ends in a later frame than it started.
    expect(new Set(finished.map((line) => line.tick)).size).toBe(finished.length);
  });

  it("goes on with a loop from Break after On Finished, and with its next pass after On Finished", async () => {
    const loop = (then: GraphNode[], chain: GraphEdge[]) => beginPlayGraph(
      [{ nodes: [node("loop", "flow.forLoop", { "default:firstIndex": 1, "default:lastIndex": 3 })], edges: [] }, moveTo("move", at(0), "Finished")],
      [edge("loop", "loopBody", "move", "execIn"), edge("loop", "completed", "done", "execIn"), ...chain],
    );
    const run = async (then: GraphNode[], chain: GraphEdge[]) => {
      const graph = loop(then, chain);
      graph.nodes.push(node("done", "debug.log", { category: "Done", "default:message": "loop" }), ...then);
      return summary(await play({ graph, navmesh: null, ticks: 12 }));
    };
    expect(await run([], [])).toEqual([...Array.from({ length: 3 }, () => ["Then: None", "Finished: Failed"]).flat(), "Done: loop"]);
    expect(await run([node("stop", "flow.break")], [edge("move-finished", "execOut", "stop", "execIn")])).toEqual(["Then: None", "Finished: Failed", "Done: loop"]);
  });

  it("goes on with a commander's loop when a unit it sent is destroyed on its way", async () => {
    const commands: CommandMessage[] = [];
    const compiled = compileGraph({
      id: "events", kind: "event",
      nodes: [node("begin", "flow.event.beginPlay"), node("all", "actor.getAllOfClass", { "default:classId": "Unit" }), node("each", "flow.forEach"),
        node("move", "navigation.moveTo", { "default:destination": at(4 * M) }), node("sent", "debug.log", { category: "Squad", "default:message": "sent" }),
        node("there", "debug.log", { category: "Squad", "default:message": "there" }), node("done", "debug.log", { category: "Squad", "default:message": "done" })],
      edges: [edge("begin", "execOut", "each", "execIn"), edge("all", "out", "each", "array"), edge("each", "loopBody", "move", "execIn"), edge("each", "element", "move", "target"),
        edge("move", "execOut", "sent", "execIn"), edge("move", "onFinished", "there", "execIn"), edge("each", "completed", "done", "execIn")],
    }, { assetGuid: "commander-graph", registry });
    const unit = (id: string, z: number) => createActor(id, id, {
      classId: "Unit", transform: { position: [-4 * M, 0, z * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } }],
    });
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command), playScene: {
      name: "Squad", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [unit("one", -4), unit("two", 4), createActor("commander", "Commander", { classId: "Commander" })],
    } });
    await runtime.loadScripts([
      { assetGuid: "unit-graph", classId: "Unit", parentClassId: "Actor", source: "", anchors: [], entryPoints: [] },
      { assetGuid: "commander-graph", classId: "Commander", parentClassId: "Actor", source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints },
    ]);
    await runtime.loadNavMesh(ground);
    runtime.start();
    runtime.realizePlayWorld();
    for (let tick = 0; tick < 400; tick++) {
      if (tick === 20) runtime.getWorld().destroyActor("one");
      runtime.tick();
    }
    runtime.stop();
    expect(commands.flatMap((command) => command.type === "log" && command.category === "Squad" ? [command.message] : [])).toEqual(["sent", "sent", "there", "done"]);
  });
});
