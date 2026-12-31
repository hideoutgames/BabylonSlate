import { beforeAll, describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedActor, type SerializedScene } from "@haptic/core";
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
  /** The walker's Nav Agent Height; 2 m when not given. */
  agentHeight?: number;
  /** Components the walker has beside its Nav Agent. */
  components?: SerializedActor["components"];
  start?: { x: number; y?: number; z: number };
  ticks?: number;
  /** Placed beside the walker. */
  actors?: SerializedActor[];
  /** Report each warning's code as a line of its own. */
  warnings?: boolean;
  during?: (runtime: ReturnType<typeof createInProcessRuntime>, tick: number) => void;
}): Promise<Line[]> {
  const commands: CommandMessage[] = [];
  const scene: SerializedScene = {
    name: "Nav", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
    actors: [createActor("walker", "Walker", {
      classId: "Hero",
      transform: { position: [options.start?.x ?? -4 * M, options.start?.y ?? 0, options.start?.z ?? -4 * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: options.agent === false ? [] : [
        { id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: options.agentHeight ?? 2 * M, maxSpeed: 3.5 * M } },
        ...(options.components ?? []),
      ],
    }), ...(options.actors ?? [])],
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
      if (options.warnings && command.type === "diagnostic") lines.push({ category: command.severity ?? "", message: command.code, tick });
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

  describe("with a floor 3.5 m above the ground", () => {
    const quad = (x0: number, x1: number, y0: number, y1: number, half: number) => ({
      positions: [x0, y0, -half, x1, y1, -half, x1, y1, half, x0, y0, half].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1],
    });
    const low = quad(-10, 10, 0, 0, 10), high = quad(-3, 2.1, 3.5, 3.5, 2);
    const overhead = { x: 0, y: 3.5 * M, z: 0 };

    it("finishes Failed right under a destination no route leads up to", async () => {
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", overhead, "Finished")]), start: { x: 0, z: 0 }, warnings: true,
        navmesh: await generateNavMesh(mergeNavBakeMeshes([low, high])),
      });
      expect(summary(lines)).toEqual(["warning: nav.unreachable", "Then: None", "Finished: Failed"]);
    });

    it("walks up a ramp to a destination overhead, and finishes Success there", async () => {
      let y = 0;
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", overhead, "Finished")]), start: { x: 0, z: 0 }, warnings: true, ticks: 900,
        navmesh: await generateNavMesh(mergeNavBakeMeshes([low, high, quad(2, 8, 3.5, 0, 2)])),
        during: (runtime) => { y = runtime.getWorld().findActor("walker")!.transform.position.y; },
      });
      expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
      expect(lines[1]!.tick).toBeGreaterThan(200);
      expect(y).toBeGreaterThan(3 * M);
    });
  });

  describe("for an actor with a Dynamic Rigid Body", () => {
    const solid = (id: string, y: number, scale: [number, number, number]): SerializedActor => createActor(id, id, {
      transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale },
      components: [{ id: `${id}-volume`, classId: "BlockingVolumeComponent", properties: {} }],
    });
    /** What the body lands on where the navmesh lies: 1 m thick, its top at height 0. */
    const floor = solid("floor", -0.5 * M, [20, 1, 20]);
    /** A ball 0.6 m across whose lowest point is the actor's origin. */
    const body = (gravityScale: number): SerializedActor["components"] => [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", gravityScale } },
      {
        id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.3 * M }, friction: 0 },
        transform: { position: [0, 0.3 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      },
    ];
    /** The walker's height in each tick. */
    const heights = (y: number[]) => (runtime: ReturnType<typeof createInProcessRuntime>, tick: number) => {
      y[tick] = runtime.getWorld().findActor("walker")!.transform.position.y;
    };

    it("lets a drone that hovers 3 m over the navmesh without gravity arrive, and patrol on from On Finished", async () => {
      const x: number[] = [], y: number[] = [];
      const first = moveTo("first", at(0), "First");
      const second = moveTo("second", at(4 * M, 4 * M), "Second");
      const lines = await play({
        graph: beginPlayGraph([first, second], [edge("first-finished", "execOut", "second", "execIn")]), navmesh: ground,
        start: { x: -4 * M, y: 3 * M, z: 0 }, components: body(0), actors: [floor],
        during: (runtime, tick) => {
          heights(y)(runtime, tick);
          x[tick] = runtime.getWorld().findActor("walker")!.transform.position.x;
        },
      });

      expect(summary(lines)).toEqual(["Then: None", "First: Success", "Then: None", "Second: Success"]);
      // It flew both legs, 4 m and then over 5 m at 3.5 m/s, and never came down.
      expect(lines[3]!.tick - lines[1]!.tick).toBeGreaterThan(60);
      expect([Math.min(...y), Math.max(...y)]).toEqual([3 * M, 3 * M]);
      // The first leg ended in the very tick that brought its agent within 0.75 m of the destination, without a wait.
      // `x` holds where the body was before each tick; it follows its agent a tick behind, under 6 units at 3.5 m/s.
      const finished = lines[1]!.tick;
      expect(finished).toBeGreaterThan(40);
      expect(x[finished]).toBeLessThan(-0.75 * M);
      expect(x[finished + 1]).toBeGreaterThan(-0.75 * M - 6);
    });

    it("finishes a body that falls onto its destination when it lands, and not before", async () => {
      const y: number[] = [];
      let bakedGround = Number.NaN;
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", at(0.3 * M), "Finished")]), navmesh: ground, ticks: 150,
        start: { x: 0, y: 3.5 * M, z: 0 }, components: body(1), agentHeight: 0.5 * M, actors: [floor],
        during: (runtime, tick) => {
          heights(y)(runtime, tick);
          const { navigation } = runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation };
          bakedGround = navigation.closestNavigablePoint(at(0))!.y;
        },
      });

      expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
      // The baked ground lies a little over the floor it was baked from.
      expect(bakedGround).toBeLessThan(0.5 * M);
      // A fall of 3.5 m takes most of a second. On Finished runs in the tick that brings the body within 0.75 m of the
      // ground; `y` holds the height before each tick.
      const finished = lines[1]!.tick;
      expect(finished).toBeGreaterThan(30);
      expect(y[finished]! - bakedGround).toBeGreaterThan(0.75 * M);
      expect(y[finished + 1]! - bakedGround).toBeLessThanOrEqual(0.75 * M);
    });

    it("finishes a body that comes to rest on a shelf 3 m over its destination, which it will never land on", async () => {
      const y: number[] = [];
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", at(0.3 * M), "Finished")]), navmesh: ground, ticks: 200,
        start: { x: 0, y: 3.6 * M, z: 0 }, components: body(1), actors: [floor, solid("shelf", 2.9 * M, [2, 0.2, 2])], during: heights(y),
      });

      expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
      // Not while it fell the 0.6 m to the shelf, and it is still up there.
      expect(lines[1]!.tick).toBeGreaterThan(20);
      expect(y.at(-1)! / M).toBeCloseTo(3, 1);
    });

    /** Where the baked ground lies: a little over the floor. */
    const BAKED_GROUND = 20;
    /** The tick On Finished ran in, once it ran exactly once, with Success. */
    const finishedAt = (lines: readonly Line[]): number => {
      expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
      return lines[1]!.tick;
    };
    /** That tick brought the body within its standing height, 0.75 m, of the ground: it landed. `y` is its height before each tick. */
    const expectLandingAt = (y: readonly number[], finished: number) => {
      expect(y[finished]! - BAKED_GROUND).toBeGreaterThan(0.75 * M);
      expect(y[finished + 1]! - BAKED_GROUND).toBeLessThanOrEqual(0.75 * M);
    };

    it("does not finish a body that a launch carries over its destination until it lands there", async () => {
      const y: number[] = [];
      let launched = -1;
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", at(0), "Finished")]), navmesh: ground, ticks: 250,
        start: { x: -4 * M, y: BAKED_GROUND, z: 0 }, components: body(1), agentHeight: 0.5 * M, actors: [floor],
        during: (runtime, tick) => {
          heights(y)(runtime, tick);
          if (launched >= 0 || runtime.getWorld().findActor("walker")!.transform.position.x < -2 * M) return;
          launched = tick;
          runtime.getPhysicsSync()!.setActorLinearVelocity("walker", { y: 7 * M });
        },
      });
      const finished = finishedAt(lines);
      // It is over the destination a third of a second after the launch, and 1.4 s in the air.
      expect(finished - launched).toBeGreaterThan(70);
      expectLandingAt(y, finished);
    });

    it.each([0, 0.005])("does not finish a falling body while Time Dilation is %f, but as it lands once time runs again", async (dilation) => {
      const y: number[] = [];
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", at(0.3 * M), "Finished")]), navmesh: ground, ticks: 250,
        start: { x: 0, y: 3.5 * M, z: 0 }, components: body(1), agentHeight: 0.5 * M, actors: [floor],
        during: (runtime, tick) => {
          heights(y)(runtime, tick);
          if (tick === 20) runtime.setTimeDilation(dilation);
          if (tick === 140) runtime.setTimeDilation(1);
        },
      });
      const finished = finishedAt(lines);
      // Still 2.7 m up when time runs again, two seconds later.
      expect(y[140]! / M).toBeGreaterThan(2.5);
      expect(finished).toBeGreaterThan(150);
      expectLandingAt(y, finished);
    });

    it("does not finish a body that starts to fall under a hundredth of gravity until it lands", async () => {
      const y: number[] = [];
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", at(0.3 * M), "Finished")]), navmesh: ground, ticks: 550,
        start: { x: 0, y: 3.5 * M, z: 0 }, components: body(0.01), agentHeight: 0.5 * M, actors: [floor], during: heights(y),
      });
      expectLandingAt(y, finishedAt(lines));
    });

    /** Flies 4 m at 3 m up; each tick, before physics, `lift` is the vertical speed a script gives the body. */
    const flight = async (gravityScale: number, lift?: (tick: number) => number) => {
      const y: number[] = [];
      const lines = await play({
        graph: beginPlayGraph([moveTo("move", at(0), "Finished")]), navmesh: ground, ticks: 300,
        start: { x: -4 * M, y: 3 * M, z: 0 }, components: body(gravityScale), actors: [floor],
        during: (runtime, tick) => {
          heights(y)(runtime, tick);
          if (lift) runtime.getPhysicsSync()!.setActorLinearVelocity("walker", { y: lift(tick) });
        },
      });
      return { finished: finishedAt(lines), y };
    };
    /** What gravity takes from a body's vertical speed in one step: a script that gives it back holds the body level. */
    const STEP_OF_GRAVITY = 981 / 60;

    it("finishes a body its script holds level against gravity in the same tick as one without gravity", async () => {
      const free = await flight(0);
      const held = await flight(1, () => STEP_OF_GRAVITY);
      expect(held.y[held.finished]! / M).toBeCloseTo(3, 1);
      expect(held.finished).toBe(free.finished);
    });

    it("finishes a body that bobs over its destination after the longest arc it could still fall from", async () => {
      // Down and up again by 13 cm, every 0.8 s.
      const bobbing = await flight(1, (tick) => STEP_OF_GRAVITY - 100 * Math.sin((2 * Math.PI * tick) / 48));
      const lowest = bobbing.y.findIndex((height, tick) => tick > 0 && bobbing.y[tick + 1]! > height && height < 3 * M - 20);
      expect(lowest).toBeGreaterThan(20);
      // An arc 4 m high (the navmesh's reach) takes 1.81 s, 108 ticks, from the last new lowest point: up to a
      // centimetre, 4 ticks, short of the very lowest.
      expect(bobbing.finished - lowest).toBeGreaterThan(103);
      expect(bobbing.finished - lowest).toBeLessThanOrEqual(110);
      expect(bobbing.y[bobbing.finished]! / M).toBeGreaterThan(2.5);
    });

    describe("further from the navmesh than its reach of 4 m", () => {
      const WARNING = "warning: nav.agent_off_navmesh";

      it("finishes Failed for a drone that hovers there, with one warning however often it is sent", async () => {
        const y: number[] = [];
        const first = moveTo("first", at(0), "First"), second = moveTo("second", at(2 * M), "Second");
        const lines = await play({
          graph: beginPlayGraph([first, second], [edge("first-finished", "execOut", "second", "execIn")]), navmesh: ground,
          start: { x: -4 * M, y: 5 * M, z: 0 }, components: body(0), actors: [floor], warnings: true, ticks: 60, during: heights(y),
        });
        expect(summary(lines)).toEqual(["Then: None", WARNING, "First: Failed", "Then: None", "Second: Failed"]);
        // Nothing pulls it, so it waits for nothing: each move ends in the tick after the one it began in (-1: Begin Play).
        expect(lines.map((line) => line.tick)).toEqual([-1, 0, 0, 0, 1]);
        expect(y.at(-1)).toBe(5 * M);
      });

      it("finishes Failed for a body at rest on a ledge there, a quarter of a second after it set out", async () => {
        const y: number[] = [];
        const lines = await play({
          graph: beginPlayGraph([moveTo("move", at(4 * M), "Finished")]), navmesh: ground, warnings: true, ticks: 60,
          start: { x: 0, y: 5 * M, z: 0 }, components: body(1), actors: [floor, solid("ledge", 4.9 * M, [2, 0.2, 2])], during: heights(y),
        });
        expect(summary(lines)).toEqual(["Then: None", WARNING, "Finished: Failed"]);
        expect(lines[2]!.tick).toBeGreaterThanOrEqual(15);
        expect(lines[2]!.tick).toBeLessThanOrEqual(20);
        expect(y.at(-1)! / M).toBeCloseTo(5, 1);
      });

      it("goes on with a body that falls from there into reach, which walks off and arrives", async () => {
        const y: number[] = [];
        const lines = await play({
          graph: beginPlayGraph([moveTo("move", at(4 * M), "Finished")]), navmesh: ground, warnings: true, ticks: 300,
          start: { x: 0, y: 6 * M, z: 0 }, components: body(1), actors: [floor], during: heights(y),
        });
        expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
        // 0.64 s until it is in reach, then 3.25 m at 3.5 m/s: long after it landed.
        expect(lines[1]!.tick).toBeGreaterThan(90);
        expect(y[lines[1]!.tick]! / M).toBeCloseTo(0, 1);
      });

      it("waits for a body that a launch carries 10 m up, however long it flies", async () => {
        const y: number[] = [];
        const lines = await play({
          graph: beginPlayGraph([moveTo("move", at(0), "Finished")]), navmesh: ground, warnings: true, ticks: 400,
          start: { x: -4 * M, y: BAKED_GROUND, z: 0 }, components: body(1), actors: [floor],
          during: (runtime, tick) => {
            heights(y)(runtime, tick);
            if (tick === 10) runtime.getPhysicsSync()!.setActorLinearVelocity("walker", { y: 14 * M });
          },
        });
        expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
        expect(Math.max(...y) / M).toBeGreaterThan(9.5);
        // 2.85 s in the air, longer than an arc within the navmesh's reach takes.
        expect(lines[1]!.tick).toBeGreaterThan(10 + 170);
      });

      it("finishes Failed for a body that falls past the navmesh, once it is out of reach below", async () => {
        const y: number[] = [];
        const lines = await play({
          graph: beginPlayGraph([moveTo("move", at(4 * M), "Finished")]), navmesh: ground, warnings: true, ticks: 150,
          start: { x: 15 * M, y: 6 * M, z: 0 }, components: body(1), actors: [floor], during: heights(y),
        });
        expect(summary(lines)).toEqual(["Then: None", WARNING, "Finished: Failed"]);
        const finished = lines[2]!.tick;
        expect(y[finished]!).toBeLessThanOrEqual(-3.8 * M);
        expect(y[finished - 2]!).toBeGreaterThan(-4.3 * M);
      });

      it("finishes Failed without a warning for a body that lands when the crowd has no place left", async () => {
        const crowd = Array.from({ length: 128 }, (_, index) => createActor(`other-${index}`, `Other ${index}`, {
          transform: { position: [(-8 + (index % 16)) * M, 0, (2 + Math.floor(index / 16) * 0.9) * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          components: [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.3 * M, height: 2 * M } }],
        }));
        const lines = await play({
          graph: beginPlayGraph([moveTo("move", at(4 * M, -4 * M), "Finished")]), navmesh: ground, warnings: true, ticks: 120,
          start: { x: 0, y: 6 * M, z: -4 * M }, components: body(1), actors: [floor, ...crowd],
        });
        expect(summary(lines)).toEqual(["Then: None", "Finished: Failed"]);
        // It fell for 1.1 s and then rested for a quarter of a second.
        expect(lines[1]!.tick).toBeGreaterThan(75);
      });
    });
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

  describe("while Dynamic NavMesh Blockers change the way", () => {
    let dynamic: Uint8Array;
    beforeAll(async () => {
      dynamic = await generateNavMesh({
        positions: [-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1],
        settings: { supportDynamicObstacles: true },
      });
    });
    const AWAY = 100 * M;
    const blocker = (sizeX: number, sizeZ: number): SerializedActor => createActor("gate", "Gate", {
      transform: { position: [AWAY, M, 0], rotation: [0, 0, 0, 1], scale: [sizeX, 2, sizeZ] },
      components: [{ id: "gate-blocker", classId: "NavMeshBlockerComponent", properties: { dynamic: true, kind: "box", area: "unwalkable" } }],
    });
    /** Walks from (-8, 0) to (8, 0), about five seconds, while `gate` stands at `x` for the ticks from `shut` to `open`. */
    const walk = (gate: SerializedActor, x: number, shut: number, open = Infinity, extra: Partial<Parameters<typeof play>[0]> = {}) => play({
      graph: beginPlayGraph([moveTo("move", at(8 * M), "Finished")]), navmesh: dynamic, start: { x: -8 * M, z: 0 }, ticks: 700, warnings: true, ...extra,
      actors: [gate, ...(extra.actors ?? [])],
      during: (runtime, tick) => {
        extra.during?.(runtime, tick);
        runtime.getWorld().findActor("gate")!.transform.position.x = tick >= shut && tick < open ? x : AWAY;
      },
    });

    it("finishes Failed with a warning once an agent stops at a gate that shut the only way", async () => {
      const lines = await walk(blocker(1, 24), 2 * M, 60);
      expect(summary(lines)).toEqual(["Then: None", "warning: nav.unreachable", "Finished: Failed"]);
      // It walked up to the gate first.
      expect(lines.at(-1)!.tick).toBeGreaterThan(150);
    });

    it("stays where it Failed when the gate opens later, until a new Move to sends it to the same place", async () => {
      const x: number[] = [];
      const lines = await walk(blocker(1, 24), 2 * M, 60, 400, {
        ticks: 1100,
        during: (runtime, tick) => {
          x[tick] = runtime.getWorld().findActor("walker")!.transform.position.x;
          if (tick === 700) expect(runtime.setNavAgentTarget("walker", at(8 * M))).toBe(true);
        },
      });
      expect(summary(lines)).toEqual(["Then: None", "warning: nav.unreachable", "Finished: Failed"]);
      // It Failed while the gate was still shut.
      expect(lines.at(-1)!.tick).toBeLessThan(400);
      expect(x[399]).toBeLessThan(2 * M);
      expect(Math.abs(x[700]! - x[399]!)).toBeLessThan(1);
      expect(x[1099]).toBeGreaterThan(7.2 * M);
    });

    it("goes on through a gate that opens before the agent gave up", async () => {
      expect(summary(await walk(blocker(1, 24), 2 * M, 60, 170))).toEqual(["Then: None", "Finished: Success"]);
      expect(summary(await walk(blocker(1, 24), -7 * M, 30, 45))).toEqual(["Then: None", "Finished: Success"]);
    });

    it("finishes Failed beside a destination that stays covered, and Success at one that is free again in time", async () => {
      expect(summary(await walk(blocker(5, 5), 8 * M, 60))).toEqual(["Then: None", "warning: nav.unreachable", "Finished: Failed"]);
      // Covered so widely that the crowd lets go of it.
      expect(summary(await walk(blocker(12, 24), 8 * M, 60, 80))).toEqual(["Then: None", "Finished: Success"]);
      expect(summary(await walk(blocker(5, 5), 8 * M, 60, 80))).toEqual(["Then: None", "Finished: Success"]);
    });

    it("goes on once the ground under an agent is free again, however long a blocker covered it", async () => {
      expect(summary(await walk(blocker(12, 12), -6 * M, 40, 45))).toEqual(["Then: None", "Finished: Success"]);
      const lines = await walk(blocker(12, 12), -6 * M, 40, 300);
      expect(summary(lines)).toEqual(["Then: None", "warning: nav.agent_off_navmesh", "Finished: Success"]);
      expect(lines.at(-1)!.tick).toBeGreaterThan(400);
    });

    it("waits as long as it takes behind another agent, though blockers keep changing the navmesh elsewhere", async () => {
      // A corridor 1.2 m wide in which someone stands.
      const corridor = await generateNavMesh({
        positions: [-10, 0, -0.6, 10, 0, -0.6, 10, 0, 0.6, -10, 0, 0.6, -10, 0, 5, 10, 0, 5, 10, 0, 9, -10, 0, 9].map((value) => value * M),
        indices: [0, 3, 2, 0, 2, 1, 4, 7, 6, 4, 6, 5], settings: { supportDynamicObstacles: true, walkableRadius: 0 },
      });
      const guard = createActor("guard", "Guard", {
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.6 * M, height: 2 * M, maxSpeed: 0.0001, maxAcceleration: 0.0001 } }],
      });
      const mover = { ...blocker(1, 1), id: "mover" };
      const lines = await walk(blocker(1, 1), AWAY, 0, 0, {
        navmesh: corridor, actors: [guard, mover], ticks: 900,
        during: (runtime, tick) => {
          runtime.getWorld().findActor("mover")!.transform.position = { x: ((tick % 60) - 30) * 0.25 * M, y: M, z: 7 * M };
          if (tick === 500) runtime.getWorld().destroyActor("guard");
        },
      });
      expect(summary(lines)).toEqual(["Then: None", "Finished: Success"]);
      expect(lines.at(-1)!.tick).toBeGreaterThan(500);
    });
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

  it("takes one pass a frame, not all at once, in a loop that keeps sending a destroyed actor", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command), playScene: {
      name: "Squad", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("unit", "Unit", { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "nav", classId: "NavAgentComponent", properties: {} }] }),
      ],
    } });
    await runtime.loadNavMesh(ground);
    runtime.start();
    runtime.realizePlayWorld();
    const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
    let passes = 0;
    const send = () => {
      passes += 1;
      // A loop that never ends fails here instead of hanging.
      if (passes > 200) return;
      (navigation.waitMove(navigation.beginMove("unit", at(4 * M), true), "commander") as PromiseLike<string>).then(send);
    };
    send();
    for (let tick = 0; tick < 5; tick++) runtime.tick();
    expect(passes).toBe(1);
    runtime.getWorld().destroyActor("unit");
    for (let tick = 0; tick < 10; tick++) runtime.tick();
    runtime.stop();
    expect(passes).toBeGreaterThan(5);
    expect(passes).toBeLessThan(15);
  });
});
