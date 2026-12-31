import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createActor,
  createDefaultSceneSettings,
  eulerDegreesToQuaternion,
  identitySerializedTransform,
  type SerializedActor,
  type SerializedScene,
  UNITS_PER_METRE,
} from "@haptic/core";
import {
  initNavigation,
  mergeNavBakeMeshes,
  recastWalkableQuadFromXy,
  solidBlockerMesh,
  staticBlockerBakeParts,
  type NavCostVolume,
} from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import type { CommandMessage } from "@haptic/bridge";
import { actorGuidIndex, actorWorldTransform, WorldTransformComposer } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;

const costVolumesReceived = vi.hoisted(() => [] as NavCostVolume[]);
/** Calls to the backend's agent reads: the allocating ones and the ones that write into a caller's point. */
const agentReads = vi.hoisted(() => ({ agentPosition: 0, agentVelocity: 0, agentPositionInto: 0, agentVelocityInto: 0 }));
/** Agents the backend was asked to add in one test: a loop that never ends fails it at the limit instead of hanging. */
const agentAdds = vi.hoisted(() => ({ count: 0, limit: 500 }));
/** Calls to the backend's `closestPoint`. */
const projections = vi.hoisted(() => ({ count: 0 }));

vi.mock("@haptic/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/navigation")>();
  return {
    ...actual,
    // The real backend, with each cost volume the runtime hands it and each agent read recorded.
    createNavigationBackend: () => {
      const backend = actual.createNavigationBackend();
      const applyCostVolume = backend.applyCostVolume.bind(backend);
      backend.applyCostVolume = (volume) => {
        costVolumesReceived.push(structuredClone(volume));
        applyCostVolume(volume);
      };
      const closestPoint = backend.closestPoint.bind(backend);
      backend.closestPoint = (point) => {
        projections.count += 1;
        return closestPoint(point);
      };
      const addAgent = backend.addAgent.bind(backend);
      backend.addAgent = (position, params) => {
        agentAdds.count += 1;
        if (agentAdds.count > agentAdds.limit) throw new Error("The runtime adds agents without end.");
        return addAgent(position, params);
      };
      const agentPosition = backend.agentPosition.bind(backend);
      const agentVelocity = backend.agentVelocity.bind(backend);
      const agentPositionInto = backend.agentPositionInto.bind(backend);
      const agentVelocityInto = backend.agentVelocityInto.bind(backend);
      backend.agentPosition = (id) => {
        agentReads.agentPosition += 1;
        return agentPosition(id);
      };
      backend.agentVelocity = (id) => {
        agentReads.agentVelocity += 1;
        return agentVelocity(id);
      };
      backend.agentPositionInto = (id, out) => {
        agentReads.agentPositionInto += 1;
        return agentPositionInto(id, out);
      };
      backend.agentVelocityInto = (id, out) => {
        agentReads.agentVelocityInto += 1;
        return agentVelocityInto(id, out);
      };
      return backend;
    },
  };
});

const ground = {
  positions: [-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10].map((value) => value * M),
  indices: [0, 3, 2, 0, 2, 1],
};

/** A wall at x = 0 with a 4-wide gap at the origin; the long way round passes |z| > 10. */
const corridor = mergeNavBakeMeshes([
  { positions: [-12, 0, -12, 12, 0, -12, 12, 0, 12, -12, 0, 12].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1] },
  solidBlockerMesh({ kind: "box", pose: { x: 0, y: M, z: -6 * M }, size: { x: 2 * M, y: 2 * M, z: 8 * M } }),
  solidBlockerMesh({ kind: "box", pose: { x: 0, y: M, z: 6 * M }, size: { x: 2 * M, y: 2 * M, z: 8 * M } }),
]);
const fine = { cellSize: 0.25 * M, cellHeight: 0.25 * M, maxEdgeLen: 2, maxSimplificationError: 0.3, minRegionArea: 2, mergeRegionArea: 4 };

function agent(id: string, position: [number, number, number], overrides: Partial<SerializedActor> = {}): SerializedActor {
  return createActor(id, id, {
    transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: `${id}-nav`, classId: "NavAgentComponent", properties: { radius: 0.4 * M, height: 2 * M, maxSpeed: 3.5 * M } }],
    ...overrides,
  });
}

function blocker(
  id: string,
  properties: Record<string, unknown>,
  transform: SerializedActor["transform"],
  parentId: string | null = null,
): SerializedActor {
  return createActor(id, id, {
    parentId,
    transform,
    components: [{ id: `${id}-blocker`, classId: "NavMeshBlockerComponent", properties }],
  });
}

function scene(actors: SerializedActor[], viewportMode: "2d" | "3d" = "3d"): SerializedScene {
  return { name: "Navigation", viewportMode, settings: createDefaultSceneSettings(viewportMode), folders: [], actors };
}

async function play(
  actors: SerializedActor[], bytes: Uint8Array, viewportMode: "2d" | "3d" = "3d", dt?: number, onCommand?: (command: CommandMessage) => void,
) {
  const runtime = createInProcessRuntime({ seed: 1, dt, playScene: scene(actors, viewportMode), onCommand });
  await runtime.loadNavMesh(bytes);
  runtime.start();
  runtime.realizePlayWorld();
  return runtime;
}

function resetAgentReads(): void {
  agentReads.agentPosition = 0;
  agentReads.agentVelocity = 0;
  agentReads.agentPositionInto = 0;
  agentReads.agentVelocityInto = 0;
}

/** Rotation about one axis, in degrees, of an actor's quaternion. */
function turn(rotation: { x: number; y: number; z: number; w: number }, axis: "y" | "z"): number {
  return (2 * Math.atan2(rotation[axis], rotation.w) * 180) / Math.PI;
}

describe("RuntimeNavigation", () => {
  beforeAll(async () => {
    await initNavigation();
  });

  beforeEach(() => {
    costVolumesReceived.length = 0;
    agentAdds.count = 0;
    resetAgentReads();
  });

  it("projects a Move to destination once per destination and navmesh, with the same result every tick", async () => {
    const runtime = await play([
      agent("walker", [-6 * M, 0, 0]),
      blocker("door", { dynamic: true, kind: "box", area: "unwalkable" }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 8],
      }),
    ], await generateNavMesh({ ...ground, settings: { supportDynamicObstacles: true } }));
    try {
      runtime.tick();
      const walker = runtime.getWorld().findActor("walker")!;
      const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
      const memory: Record<string, unknown> = {};
      const moveTo = (dest: { x: number; y: number; z: number } | null) => {
        const before = projections.count;
        const result = navigation.tickMoveTo(walker, {}, memory, dest);
        return [result, projections.count - before];
      };
      // The first tick of a move projects the destination (and the crowd target); later ticks project nothing.
      const first = moveTo({ x: 6 * M, y: 0, z: 0 });
      expect(first[0]).toBe("running");
      expect(first[1]).toBeGreaterThanOrEqual(1);
      for (let tick = 0; tick < 5; tick++) expect(moveTo({ x: 6 * M, y: 0, z: 0 })).toEqual(["running", 0]);
      // An equal destination in a new object is the same destination.
      expect(moveTo({ x: 6 * M, y: 0, z: 0 })).toEqual(["running", 0]);
      // A destination off the navmesh fails on every tick, asked once.
      expect(moveTo({ x: 500 * M, y: 0, z: 500 * M })).toEqual(["failure", 1]);
      expect(moveTo({ x: 500 * M, y: 0, z: 500 * M })).toEqual(["failure", 0]);
      // Back to the first destination: a new move, projected again.
      expect(moveTo({ x: 6 * M, y: 0, z: 0 })[1]).toBeGreaterThanOrEqual(1);
      expect(moveTo({ x: 6 * M, y: 0, z: 0 })).toEqual(["running", 0]);
      // A navmesh change (the door's carve is removed) asks again, once.
      runtime.getWorld().destroyActor("door");
      runtime.tick();
      expect(moveTo({ x: 6 * M, y: 0, z: 0 })).toEqual(["running", 1]);
      expect(moveTo({ x: 6 * M, y: 0, z: 0 })).toEqual(["running", 0]);
      // Another task's memory has its own answer.
      const other: Record<string, unknown> = {};
      const before = projections.count;
      expect(navigation.tickMoveTo(walker, {}, other, { x: 500 * M, y: 0, z: 500 * M })).toBe("failure");
      expect(projections.count - before).toBe(1);
      // A replaced navmesh without the destination fails the move that was running.
      await runtime.loadNavMesh(await generateNavMesh({
        positions: [-10, 0, -10, -2, 0, -10, -2, 0, 10, -10, 0, 10].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1],
      }));
      expect(moveTo({ x: 60 * M, y: 0, z: 0 })).toEqual(["failure", 1]);
    } finally {
      runtime.stop();
    }
  });

  describe("a Move to repeated every tick toward a moving target", () => {
    /** Two floors with a crack at x = 0, narrow enough that a target strolls over it but no route does. */
    let cracked: Uint8Array;
    beforeAll(async () => {
      const floor = (minX: number, maxX: number) => ({
        positions: [minX, 0, -5, maxX, 0, -5, maxX, 0, 5, minX, 0, 5].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1],
      });
      cracked = await generateNavMesh({
        ...mergeNavBakeMeshes([floor(-10, -0.2), floor(0.2, 10)]),
        settings: { cellSize: 0.1 * M, cellHeight: 0.1 * M, walkableRadius: 0 },
      });
    });

    async function follow(starts: Array<[number, number, number]>, bytes: Uint8Array) {
      const runtime = await play(starts.map((start, index) => agent(`a${index}`, start)), bytes);
      runtime.tick();
      const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
      const { nav } = navigation as unknown as { nav: import("@haptic/navigation").NavigationBackend };
      const findPath = vi.spyOn(nav, "findPath");
      const warned = vi.spyOn((navigation as unknown as { host: { warnActor(actor: unknown, code: string): void } }).host, "warnActor");
      let tick = 0, last = 0;
      const results = new Map<number, string>();
      const to = (x: number, z = 0) => {
        starts.forEach((_, index) => {
          const handle = navigation.beginMove(`a${index}`, { x: x * M, y: 0, z: z * M }, true);
          last = handle;
          void Promise.resolve(navigation.waitMove(handle)).then((result) => results.set(handle, result));
        });
      };
      const step = async () => { runtime.tick(); tick += 1; await Promise.resolve(); await Promise.resolve(); };
      return { runtime, findPath, warned, to, step, tick: () => tick, lastResult: () => results.get(last) };
    }

    it("asks for each agent's route about twice a second, never for all of them in one tick", async () => {
      const f = await follow(Array.from({ length: 10 }, (_, index) => [-8 * M, 0, (index - 5) * M]), await generateNavMesh(ground));
      try {
        const perTick: number[] = [];
        for (let tick = 0; tick <= 120; tick++) {
          const before = f.findPath.mock.calls.length;
          f.to(5 + 2 * Math.cos(tick / 60), 2 * Math.sin(tick / 60));
          await f.step();
          perTick.push(f.findPath.mock.calls.length - before);
        }
        // The first Move to asks at once; the 120 after it ask every 30 ticks.
        expect(perTick[0]).toBe(10);
        expect(perTick.slice(1).reduce((sum, count) => sum + count, 0)).toBe(40);
        expect(Math.max(...perTick.slice(1))).toBe(1);
        // A leap is a new destination, not a step of the same target.
        f.to(-5, 5);
        expect(f.findPath.mock.calls.length).toBe(60);
      } finally { f.runtime.stop(); }
    });

    it("warns within half a second of the target leaving for ground no route reaches, and ends Failed at the end of the way", async () => {
      const f = await follow([[-6 * M, 0, 0]], cracked);
      try {
        let crossed = -1, warnedAt = -1;
        for (let x = -2; x < 3; x += 0.05) {
          f.to(x);
          if (x > 0 && crossed < 0) crossed = f.tick();
          await f.step();
          if (warnedAt < 0 && f.warned.mock.calls.length > 0) warnedAt = f.tick();
        }
        expect(f.warned.mock.calls.map(([, code]) => code)).toEqual(["nav.unreachable"]);
        expect(warnedAt - crossed).toBeGreaterThanOrEqual(0);
        expect(warnedAt - crossed).toBeLessThanOrEqual(31);
        // The target stands still from here on; the agent walks on to the crack.
        while (f.lastResult() === undefined && f.tick() < 1000) await f.step();
        expect(f.lastResult()).toBe("Failed");
        const x = f.runtime.getWorld().findActor("a0")!.transform.position.x;
        expect(x).toBeGreaterThan(-1 * M);
        expect(x).toBeLessThan(0);
      } finally { f.runtime.stop(); }
    });

    it("ends Failed as soon when the target crosses over in its last step, before the next route check", async () => {
      const f = await follow([[-3 * M, 0, 0]], cracked);
      try {
        for (const x of [-0.3, 0.3, 0.9]) { f.to(x); await f.step(); }
        expect(f.findPath).toHaveBeenCalledTimes(1);
        expect(f.warned).not.toHaveBeenCalled();
        while (f.lastResult() === undefined && f.tick() < 1000) await f.step();
        expect(f.lastResult()).toBe("Failed");
        expect(f.warned.mock.calls.map(([, code]) => code)).toEqual(["nav.unreachable"]);
        // Asked once, as it stopped.
        expect(f.findPath).toHaveBeenCalledTimes(2);
      } finally { f.runtime.stop(); }
    });

    it("succeeds at a target that came back, though it stopped before the next route check", async () => {
      const f = await follow([[-6 * M, 0, 0]], cracked);
      try {
        for (let x = 2; x > -1; x -= 0.05) { f.to(x); await f.step(); }
        expect(f.warned.mock.calls.map(([, code]) => code)).toEqual(["nav.unreachable"]);
        while (f.lastResult() === undefined && f.tick() < 1000) await f.step();
        expect(f.lastResult()).toBe("Success");
        const x = f.runtime.getWorld().findActor("a0")!.transform.position.x;
        expect(Math.abs(x + M)).toBeLessThan(0.8 * M);
      } finally { f.runtime.stop(); }
    });
  });

  it("keeps an idle agent's facing and turns a moving 2D agent toward its velocity", async () => {
    const quad = recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M });
    const [x, y, z, w] = eulerDegreesToQuaternion([0, 0, 30]);
    const runtime = await play([agent("walker", [-4 * M, 0, -3], {
      transform: { position: [-4 * M, 0, -3], rotation: [x, y, z, w], scale: [1, 1, 1] },
    })], await generateNavMesh({ ...quad, settings: { plane: "xy" } }), "2d");
    try {
      const walker = runtime.getWorld().findActor("walker")!;
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(turn(walker.transform.rotation, "z")).toBeCloseTo(30, 3);
      // Rotate to Face's 2D convention: +X forward.
      expect(runtime.setNavAgentTarget("walker", { x: 4 * M, y: 0, z: 0 })).toBe(true);
      for (let tick = 0; tick < 30; tick++) runtime.tick();
      expect(walker.transform.position.x).toBeGreaterThan(-4 * M);
      expect(turn(walker.transform.rotation, "z")).toBeCloseTo(0, 0);
      // The flat navmesh leaves its Z-Order alone.
      expect(walker.transform.position.z).toBe(-3);
    } finally {
      runtime.stop();
    }
  });

  it("goes on to its destination from where a script places a walking agent, and past a script that only turns it", async () => {
    const walker = { ...agent("walker", [-8 * M, 0, -8 * M]), classId: "Walker" };
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, playScene: scene([walker]) });
    await runtime.loadScripts([{
      assetGuid: "walker-script", classId: "Walker", parentClassId: "Actor", anchors: [],
      source: `export function Place(ctx) { ctx.setActorLocation(ctx.self, { x: 0, y: 0, z: ${8 * M} }); }
export function Turn(ctx) { ctx.setActorRotation(ctx.self, { x: 0, y: 90, z: 0 }); }`,
      entryPoints: ["Place", "Turn"].map((name) => ({ name, event: name, isAsync: false })),
    }]);
    await runtime.loadNavMesh(await generateNavMesh(ground));
    runtime.start();
    runtime.realizePlayWorld();
    try {
      const actor = runtime.getWorld().findActor("walker")!;
      const at = () => actor.transform.position;
      expect(runtime.setNavAgentTarget("walker", { x: 8 * M, y: 0, z: 8 * M })).toBe(true);
      for (let tick = 0; tick < 10; tick++) runtime.tick();
      const speed = (() => { const before = at().z; runtime.tick(); return at().z - before; })();
      expect(speed).toBeGreaterThan(0.1 * M);
      // Turning it every tick never costs it its speed.
      const turned = at().z;
      for (let tick = 0; tick < 5; tick++) {
        runtime.invokeScriptEvent("Walker", "Turn", actor);
        runtime.tick();
      }
      expect(at().z - turned).toBeGreaterThan(speed * 4);
      runtime.invokeScriptEvent("Walker", "Place", actor);
      runtime.tick();
      expect(at().x).toBeGreaterThan(-0.1 * M);
      expect(at().x).toBeLessThan(M);
      expect(at().z).toBeCloseTo(8 * M, -1);
      for (let tick = 0; tick < 60; tick++) runtime.tick();
      expect(at().x).toBeGreaterThan(7 * M);
    } finally {
      runtime.stop();
    }
  });

  /** Plays a walker on a tracked Move to; its script puts it at `placed`, read from its own `{ x, y, z }`, as told. */
  async function trackedWalk(walker: SerializedActor, destination: [number, number, number], mesh: Uint8Array, placed: string) {
    const floor = createActor("floor", "Floor", {
      transform: { position: [0, -0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [20, 1, 20] },
      components: [{ id: "floor-body", classId: "BlockingVolumeComponent", properties: {} }],
    });
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, preferSoftwarePhysics: true, playScene: scene([{ ...walker, classId: "Walker" }, floor]) });
    const [x, y, z] = destination;
    await runtime.loadScripts([{
      assetGuid: "walker-script", classId: "Walker", parentClassId: "Actor", anchors: [],
      source: `export async function Go(ctx) {
  const move = ctx.moveTo(ctx.self, { x: ${x}, y: ${y}, z: ${z} }, true);
  ctx.self.setVariable("Result", await ctx.waitMoveTo(move));
}
export function Place(ctx) { const { x, y, z } = ctx.self.transform.position; ctx.setActorLocation(ctx.self, ${placed}); }`,
      entryPoints: [{ name: "Go", event: "Go", isAsync: true }, { name: "Place", event: "Place", isAsync: false }],
    }]);
    await runtime.loadNavMesh(mesh);
    runtime.start();
    runtime.realizePlayWorld();
    const actor = runtime.getWorld().findActor(walker.id)!;
    const go = () => { actor.setVariable("Result", undefined); runtime.invokeScriptEvent("Walker", "Go", actor); };
    go();
    return {
      actor, go, stop: () => runtime.stop(), place: () => runtime.invokeScriptEvent("Walker", "Place", actor),
      tick: (count: number) => { for (let tick = 0; tick < count; tick++) runtime.tick(); },
      /** Ticks until the Move to finishes, at most `limit`, and its Result. */
      walk: async (limit: number, each: () => void = () => {}) => {
        let ticks = 0;
        while (ticks < limit && actor.getVariable("Result") === undefined) {
          each();
          runtime.tick();
          await Promise.resolve();
          ticks++;
        }
        return { ticks, result: actor.getVariable("Result") };
      },
    };
  }

  it.each([
    ["sets its height", "{ x, y: 0, z }"],
    ["lifts it 3 m off the ground", `{ x, y: ${3 * M}, z }`],
    ["pushes it a centimetre aside", "{ x, y, z: z + 1 }"],
  ])("finishes a Move to at the agent's full speed while its script %s every tick", async (_what, placed) => {
    const walk = await trackedWalk(agent("walker", [-8 * M, 0, 0]), [8 * M, 0, 0], await generateNavMesh(ground), placed);
    try {
      // 15.25 m at 3.5 m/s are 44 ticks, and it speeds up from standing.
      const { ticks, result } = await walk.walk(120, walk.place);
      expect(result).toBe("Success");
      expect(ticks).toBeLessThan(55);
    } finally { walk.stop(); }
  });

  describe("a Move to repeated after a script puts the actor on an island with no way there", () => {
    const floor = (minX: number, maxX: number) => ({
      positions: [minX, 0, -10, maxX, 0, -10, maxX, 0, 10, minX, 0, 10].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1],
    });
    // Real gravity over a floor: the body rests on it and falls back to it.
    const body: SerializedActor["components"] = [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } },
      {
        id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.5 * M }, friction: 0 },
        transform: { position: [0, 0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      },
    ];

    it.each([["a plain actor", []], ["an actor with a dynamic body", body]] as const)("finishes Failed for %s, and Success back on its own", async (_what, extra) => {
      const walker = agent("walker", [-8 * M, 0, 0]);
      walker.components.push(...structuredClone([...extra]));
      const islands = await generateNavMesh(mergeNavBakeMeshes([floor(-10, -2), floor(2, 10)]));
      const start = () => trackedWalk(walker, [-4 * M, 0, 0], islands, "{ x: -x, y, z: z + 300 }");
      const walk = await start();
      try {
        expect((await walk.walk(80)).result).toBe("Success");
        walk.place();
        walk.tick(2);
        expect(walk.actor.transform.position.x).toBeGreaterThan(2 * M);
        walk.go();
        expect((await walk.walk(200)).result).toBe("Failed");
        expect(walk.actor.transform.position.x).toBeGreaterThan(2 * M);
        walk.place();
        walk.go();
        expect((await walk.walk(200)).result).toBe("Success");
      } finally { walk.stop(); }
      // And while it walks.
      const taken = await start();
      try {
        expect((await taken.walk(5)).result).toBeUndefined();
        taken.place();
        expect((await taken.walk(200)).result).toBe("Failed");
      } finally { taken.stop(); }
    });

    it("takes a dynamic body's running Move to along on its own island, and to one it comes down on later", async () => {
      const walker = agent("walker", [-9 * M, 0, 0]);
      walker.components.push(...structuredClone(body));
      const islands = await generateNavMesh(mergeNavBakeMeshes([floor(-10, -2), floor(2, 10)]));
      for (const [stops, result] of [
        [[{ x: -9 * M, y: 0, z: 6 * M }], "Success"],
        [[{ x: 6 * M, y: 0, z: 0 }], "Failed"],
        // Over 4 m up, no ground is in reach and it leaves the crowd for a while.
        [[{ x: -6 * M, y: 9 * M, z: 0 }, { x: -9 * M, y: 0, z: 6 * M }], "Success"],
        [[{ x: -6 * M, y: 9 * M, z: 0 }, { x: 6 * M, y: 0, z: 0 }], "Failed"],
      ] as const) {
        const walk = await trackedWalk(walker, [-4 * M, 0, 0], islands, `ctx.self.getVariable("To")`);
        try {
          expect((await walk.walk(5)).result).toBeUndefined();
          for (const to of stops) {
            walk.actor.setVariable("To", { ...to });
            walk.place();
            expect((await walk.walk(5)).result).toBeUndefined();
            expect(Math.abs(walk.actor.transform.position.x - to.x)).toBeLessThan(2 * M);
          }
          expect((await walk.walk(200)).result).toBe(result);
        } finally { walk.stop(); }
      }
    });
  });

  it("leaves an agent whose move has ended where a script nudges it", async () => {
    const walk = await trackedWalk(agent("walker", [-4 * M, 0, 0]), [4 * M, 0, 0], await generateNavMesh(ground), `{ x: x - ${0.4 * M}, y, z }`);
    try {
      expect((await walk.walk(80)).result).toBe("Success");
      walk.tick(20);
      const { x } = walk.actor.transform.position;
      walk.place();
      walk.tick(40);
      expect(walk.actor.transform.position.x).toBeCloseTo(x - 0.4 * M, 0);
    } finally { walk.stop(); }
  });

  it("takes a Move to on from the other side of a wall a script puts the agent through, though it is within its radius", async () => {
    // The mesh ends 1.5 m either side of the middle of the wall, so 3.4 m part the two places.
    const walker = agent("walker", [-1.6 * M, 0, 8 * M]);
    walker.components[0]!.properties.radius = 4 * M;
    const walk = await trackedWalk(walker, [-8 * M, 0, 8 * M], await generateNavMesh({ ...corridor, settings: fine }), `{ x: ${1.8 * M}, y, z }`);
    try {
      await walk.walk(2);
      walk.place();
      await walk.walk(1);
      expect(walk.actor.transform.position.x).toBeGreaterThan(1.2 * M);
      // Through the gap at the origin and back up: 17 m, where 6 m were left on its own side.
      const { ticks, result } = await walk.walk(200);
      expect(result).toBe("Success");
      expect(ticks).toBeGreaterThan(45);
    } finally { walk.stop(); }
  });

  it.each(["a loaded save", "a Runtime Inspector edit"] as const)("goes on to its destination from where %s places a walking agent", async (how) => {
    const walker = agent("walker", [-8 * M, 0, 0]);
    walker.components.push({ id: "save", classId: "SaveGameComponent", properties: { saveTransform: true } });
    const files = new Map<string, string>();
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, sessionGeneration: 1, sessionMode: "simulate", playScene: scene([walker]), playSceneGuid: "level" });
    const saves = runtime.configureSaveGame({
      projectId: "project", definition: { id: "progress", schemaVersion: 1, fields: [] },
      storage: {
        read: async (key) => files.get(key) ?? null,
        write: async (key, text) => { files.set(key, text); },
        remove: async (key) => { files.delete(key); },
        list: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)),
        withLock: (_key, operation) => operation(),
      },
    });
    await runtime.loadNavMesh(await generateNavMesh(ground));
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      const x = () => runtime.getWorld().findActor("walker")!.transform.position.x;
      const walk = (ticks: number) => { for (let tick = 0; tick < ticks; tick++) runtime.tick(); };
      expect((await saves.saveGame()).ok).toBe(true);
      expect(runtime.setNavAgentTarget("walker", { x: 8 * M, y: 0, z: 0 })).toBe(true);
      walk(20);
      expect(x()).toBeGreaterThan(-5 * M);
      if (how === "a loaded save") expect((await saves.loadGame()).ok).toBe(true);
      else {
        const tree = await runtime.requestRuntimeInspector({ sessionGeneration: 1, requestId: 1, action: { kind: "identities" } });
        const rows = tree.payload?.kind === "identities" ? tree.payload.rows : [];
        const target = rows.find((row) => row.kind === "actor")!.identity;
        const transform = { ...identitySerializedTransform(), position: [-8 * M, 0, 0] as [number, number, number] };
        expect(await runtime.requestRuntimeInspector({ sessionGeneration: 1, requestId: 2, action: { kind: "setTransform", target, sequence: 1, transform } }))
          .toMatchObject({ success: true });
      }
      walk(1);
      expect(x()).toBeLessThan(-7 * M);
      walk(20);
      expect(x()).toBeGreaterThan(-5 * M);
    } finally {
      runtime.stop();
    }
  });

  it.each([["arrived", ground, 8 * M], ["gave up", mergeNavBakeMeshes([
    { positions: [-10, 0, -10, 3, 0, -10, 3, 0, 10, -10, 0, 10].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1] },
    { positions: [6, 0, -10, 10, 0, -10, 10, 0, 10, 6, 0, 10].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1] },
  ]), 9 * M]] as const)("stays where a script places it after its move %s", async (how, mesh, x) => {
    const walker = { ...agent("walker", [0, 0, 0]), classId: "Walker" };
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, playScene: scene([walker]) });
    await runtime.loadScripts([{
      assetGuid: "walker-script", classId: "Walker", parentClassId: "Actor", anchors: [],
      source: `export function Place(ctx) { ctx.setActorLocation(ctx.self, { x: ${x}, y: 0, z: ${-8 * M} }); }`,
      entryPoints: [{ name: "Place", event: "Place", isAsync: false }],
    }]);
    await runtime.loadNavMesh(await generateNavMesh(mesh));
    runtime.start();
    runtime.realizePlayWorld();
    try {
      const actor = runtime.getWorld().findActor("walker")!;
      const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
      const results: string[] = [];
      const goal = { x: how === "arrived" ? 3 * M : 8 * M, y: 0, z: 5 * M };
      (navigation.waitMove(navigation.beginMove("walker", goal, true)) as PromiseLike<string>).then((result) => { results.push(result); });
      for (let tick = 0; tick < 80; tick++) runtime.tick();
      expect(results).toEqual([how === "arrived" ? "Success" : "Failed"]);
      runtime.invokeScriptEvent("Walker", "Place", actor);
      for (let tick = 0; tick < 80; tick++) runtime.tick();
      expect(actor.transform.position).toMatchObject({ x: expect.closeTo(x, -1), z: expect.closeTo(-8 * M, -1) });
      // The next one starts from there.
      expect(runtime.setNavAgentTarget("walker", { x, y: 0, z: 0 })).toBe(true);
      for (let tick = 0; tick < 80; tick++) runtime.tick();
      expect(Math.abs(actor.transform.position.z)).toBeLessThan(0.75 * M);
    } finally {
      runtime.stop();
    }
  });

  it.each([1 / 60, 0.1])("succeeds a Behaviour Tree's Move to with an Accept Radius of 0 once the actor rests there, at steps of %f s", async (dt) => {
    const goals = [{ x: 0, y: 0, z: 0 }, { x: 3 * M, y: 3 * M, z: 6 * M }];
    for (const dynamic of [false, true]) for (const goal of goals) {
      const walker = agent("walker", [-2 * M, 0, 0]);
      if (dynamic) walker.components.push({ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", gravityScale: 0 } },
        { id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.3 * M } } });
      const runtime = await play([walker], await generateNavMesh(ground), "3d", dt);
      try {
        const actor = runtime.getWorld().findActor("walker")!;
        const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
        const memory: Record<string, unknown> = {};
        const move = () => navigation.tickMoveTo(actor, { properties: { acceptRadius: 0 } }, memory, goal);
        let result = move();
        for (let tick = 0; tick < 15 / dt && result === "running"; tick++) { runtime.tick(); result = move(); }
        expect([dynamic, goal.x, result]).toEqual([dynamic, goal.x, "success"]);
        expect(Math.hypot(actor.transform.position.x - goal.x, actor.transform.position.z - goal.z)).toBeLessThan(3);
      } finally {
        runtime.stop();
      }
    }
  }, 30000);

  describe("a Behaviour Tree's Move to for a dynamic body that is off the ground at its destination", () => {
    const solid = (id: string, y: number, scale: [number, number, number]): SerializedActor => createActor(id, id, {
      transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale },
      components: [{ id: `${id}-volume`, classId: "BlockingVolumeComponent", properties: {} }],
    });
    /** What a body lands on where the navmesh lies: 1 m thick, its top at height 0. */
    const floor = solid("floor", -0.5 * M, [20, 1, 20]);
    /** A walker with a ball 0.6 m across whose lowest point is its origin. */
    const ball = (position: [number, number, number], gravityScale: number, height = 2 * M): SerializedActor => {
      const walker = agent("walker", position);
      walker.components[0]!.properties = { ...walker.components[0]!.properties, height };
      walker.components.push(
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", gravityScale } },
        {
          id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.3 * M }, friction: 0 },
          transform: { position: [0, 0.3 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      );
      return walker;
    };
    /** Ticks the task with an Accept Radius of 50 until it ends: its result, the ticks it ran and the actor's height before each. */
    const run = async (
      actors: SerializedActor[], goal: { x: number; y: number; z: number }, limit: number,
      each?: (runtime: Awaited<ReturnType<typeof play>>, tick: number, goal: { x: number; y: number; z: number }) => void,
    ) => {
      const warnings: string[] = [];
      const runtime = await play(actors, await generateNavMesh(ground), "3d", undefined, (command) => {
        if (command.type === "diagnostic") warnings.push(command.code);
      });
      try {
        const actor = runtime.getWorld().findActor("walker")!;
        const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
        const memory: Record<string, unknown> = {};
        const to = { ...goal };
        const move = () => navigation.tickMoveTo(actor, { properties: { acceptRadius: 50 } }, memory, to);
        const y: number[] = [];
        let result = move();
        while (result === "running" && y.length < limit) {
          y.push(actor.transform.position.y);
          each?.(runtime, y.length - 1, to);
          runtime.tick();
          result = move();
        }
        // The tree asks again, as a Selector does.
        if (result === "failure") move();
        return { result, warnings, ticks: y.length, y, end: actor.transform.position.y, bakedGround: navigation.closestNavigablePoint({ x: 0, y: 0, z: 0 })!.y };
      } finally {
        runtime.stop();
      }
    };

    it("succeeds for a drone that hovers 3 m over the navmesh without gravity", async () => {
      const flight = await run([ball([-2 * M, 3 * M, 0], 0), floor], { x: 0, y: 0, z: 0 }, 300);
      expect(flight.result).toBe("success");
      // It flew the 2 m at 3.5 m/s and stayed up.
      expect(flight.ticks).toBeGreaterThan(20);
      expect(flight.end).toBe(3 * M);
    });

    it("succeeds once a body rests on a shelf 3 m over its destination, which it will never land on", async () => {
      const rest = await run([ball([0, 3.6 * M, 0], 1), floor, solid("shelf", 2.9 * M, [2, 0.2, 2])], { x: 0.3 * M, y: 0, z: 0 }, 300);
      expect(rest.result).toBe("success");
      // Not while it fell the 0.6 m to the shelf, and it is still up there.
      expect(rest.ticks).toBeGreaterThan(20);
      expect(rest.end / M).toBeCloseTo(3, 1);
    });

    it("keeps running while a body falls onto its destination, and succeeds as it lands", async () => {
      const fall = await run([ball([0, 3.5 * M, 0], 1, 0.5 * M), floor], { x: 0.3 * M, y: 0, z: 0 }, 300);
      expect(fall.result).toBe("success");
      // The tick that brought it within its Nav Agent Height (0.5 m) of the baked ground ended the task.
      expect(fall.ticks).toBeGreaterThan(30);
      expect(fall.y.at(-1)! - fall.bakedGround).toBeGreaterThan(0.5 * M);
      expect(fall.end - fall.bakedGround).toBeLessThanOrEqual(0.5 * M);
    });

    it("keeps running while a launch carries a body over its destination, and succeeds as it lands", async () => {
      let launched = -1;
      const leap = await run([ball([-4 * M, 20, 0], 1, 0.5 * M), floor], { x: 0, y: 0, z: 0 }, 300, (runtime, tick) => {
        if (launched >= 0 || runtime.getWorld().findActor("walker")!.transform.position.x < -2 * M) return;
        launched = tick;
        runtime.getPhysicsSync()!.setActorLinearVelocity("walker", { y: 7 * M });
      });
      expect(leap.result).toBe("success");
      // Over the destination a third of a second after the launch, and 1.4 s in the air.
      expect(leap.ticks - launched).toBeGreaterThan(70);
      expect(leap.y.at(-1)! - leap.bakedGround).toBeGreaterThan(0.5 * M);
      expect(leap.end - leap.bakedGround).toBeLessThanOrEqual(0.5 * M);
    });

    it("keeps running while Time Dilation 0 stops a fall, and succeeds as the body lands once time runs again", async () => {
      const fall = await run([ball([0, 3.5 * M, 0], 1, 0.5 * M), floor], { x: 0.3 * M, y: 0, z: 0 }, 300, (runtime, tick) => {
        if (tick === 20) runtime.setTimeDilation(0);
        if (tick === 140) runtime.setTimeDilation(1);
      });
      expect(fall.result).toBe("success");
      expect(fall.y[140]! / M).toBeGreaterThan(2.5);
      expect(fall.ticks).toBeGreaterThan(150);
      expect(fall.end - fall.bakedGround).toBeLessThanOrEqual(0.5 * M);
    });

    it("succeeds for a body at rest on a shelf over a target that moves every tick", async () => {
      const chase = await run(
        [ball([0, 3 * M, 0], 1), floor, solid("shelf", 2.9 * M, [2, 0.2, 2])], { x: 0.1 * M, y: 0, z: 0 }, 300,
        (_runtime, _tick, goal) => { goal.x += 0.1; },
      );
      expect(chase.result).toBe("success");
      // A quarter of a second at rest, from the walk's first tick.
      expect(chase.ticks).toBeGreaterThanOrEqual(15);
      expect(chase.ticks).toBeLessThanOrEqual(20);
      expect(chase.end / M).toBeCloseTo(3, 1);
    });

    it("fails with one warning for a body further than the navmesh's reach of 4 m that does not fall into it", async () => {
      const goal = { x: 4 * M, y: 0, z: 0 };
      const drone = await run([ball([0, 5 * M, 0], 0), floor], goal, 300);
      expect([drone.result, drone.ticks, drone.warnings]).toEqual(["failure", 0, ["nav.agent_off_navmesh"]]);
      const ledge = await run([ball([0, 5 * M, 0], 1), floor, solid("ledge", 4.9 * M, [2, 0.2, 2])], goal, 300);
      expect([ledge.result, ledge.warnings]).toEqual(["failure", ["nav.agent_off_navmesh"]]);
      // A quarter of a second at rest.
      expect(ledge.ticks).toBeGreaterThanOrEqual(15);
      expect(ledge.ticks).toBeLessThanOrEqual(20);
      const dropped = await run([ball([0, 6 * M, 0], 1), floor], goal, 300);
      expect([dropped.result, dropped.warnings]).toEqual(["success", []]);
      expect(dropped.end / M).toBeCloseTo(0, 1);
    });
  });

  it("keeps a Behaviour Tree's walk going from where a script places the actor just short of its goal", async () => {
    const runtime = await play([agent("walker", [-2 * M, 0, 0])], await generateNavMesh(ground), "3d", 0.1);
    try {
      const actor = runtime.getWorld().findActor("walker")!;
      const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
      const memory: Record<string, unknown> = {};
      const move = () => navigation.tickMoveTo(actor, { properties: { acceptRadius: 10 } }, memory, { x: 0, y: 0, z: 0 });
      const near = () => Math.hypot(actor.transform.position.x, actor.transform.position.z);
      while (near() > 0.7 * M) { expect(move()).toBe("running"); runtime.tick(); }
      actor.transform.position = { x: -5 * M, y: 0, z: -5 * M };
      navigation.placeAgent(actor);
      let result = move();
      for (let tick = 0; tick < 60 && result === "running"; tick++) { runtime.tick(); result = move(); }
      expect([result, near() < 0.2 * M]).toEqual(["success", true]);
    } finally {
      runtime.stop();
    }
  });

  describe("a Behaviour Tree's walk that something else ends", () => {
    type Point = { x: number; y: number; z: number };
    async function tasks() {
      const mesh = await generateNavMesh(ground);
      const runtime = await play([agent("walker", [0, 0, 0])], mesh, "3d", 0.1);
      const actor = runtime.getWorld().findActor("walker")!;
      const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
      const task = () => {
        const memory: Record<string, unknown> = {};
        return (dest: Point | null) => navigation.tickMoveTo(actor, {}, memory, dest);
      };
      return { runtime, actor, mesh, task, tick: (count: number) => { for (let tick = 0; tick < count; tick++) runtime.tick(); } };
    }
    const right = { x: 8 * M, y: 0, z: 0 }, left = { x: -8 * M, y: 0, z: 0 };

    it.each(["fixed", "moving"] as const)("fails a task with a %s target and lets the other walk go on", async (target) => {
      const { runtime, actor, task, tick } = await tasks();
      try {
        const move = task();
        const to = (step: number) => ({ ...right, z: target === "moving" ? step * 10 : 0 });
        // A target that moves is never taken for another walk.
        for (let step = 0; step < 10; step++) { expect(move(to(step))).toBe("running"); tick(1); }
        expect(actor.transform.position.x).toBeGreaterThan(M);
        expect(runtime.setNavAgentTarget("walker", left)).toBe(true);
        expect(move(to(10))).toBe("failure");
        tick(60);
        expect(actor.transform.position.x).toBeLessThan(-7 * M);
        // The tree runs the task anew, and Stop Movement ends that one too.
        const again = task();
        expect(again(right)).toBe("running");
        tick(5);
        runtime.stopNavAgent("walker");
        expect(again(right)).toBe("failure");
      } finally { runtime.stop(); }
    });

    it("still succeeds when the walk ends within the accept radius", async () => {
      const { runtime, task } = await tasks();
      try {
        const move = task();
        expect(move({ x: 60, y: 0, z: 0 })).toBe("success");
        const near = task();
        expect(near({ x: 90, y: 0, z: 0 })).toBe("running");
        while (runtime.getWorld().findActor("walker")!.transform.position.x < 30) runtime.tick();
        runtime.stopNavAgent("walker");
        expect(near({ x: 90, y: 0, z: 0 })).toBe("success");
      } finally { runtime.stop(); }
    });

    it("fails the first of two tasks that send one actor, without stopping the second", async () => {
      const { runtime, actor, task, tick } = await tasks();
      try {
        const first = task(), second = task();
        expect(first(left)).toBe("running");
        expect(second(right)).toBe("running");
        // Its target is gone too, which stops the walk of a task that still has one.
        expect([first(left), first(null)]).toEqual(["failure", "failure"]);
        for (let step = 0; step < 60; step++) { if (second(right) === "success") break; tick(1); }
        expect(actor.transform.position.x).toBeGreaterThan(7 * M);
      } finally { runtime.stop(); }
    });

    it("goes on when the navmesh is replaced under it, which stops no actor", async () => {
      const { runtime, actor, mesh, task, tick } = await tasks();
      try {
        const move = task();
        expect(move(right)).toBe("running");
        tick(5);
        await runtime.loadNavMesh(mesh);
        let result = move(right);
        for (let step = 0; step < 60 && result === "running"; step++) { tick(1); result = move(right); }
        expect([result, actor.transform.position.x > 7 * M]).toEqual(["success", true]);
      } finally { runtime.stop(); }
    });
  });

  it("places a child agent at its own crowd pose while its parent agent walks", async () => {
    const runtime = await play([
      agent("leader", [-4 * M, 0, -4 * M]),
      agent("follower", [0, 0, 3 * M], { parentId: "leader" }),
    ], await generateNavMesh(ground), "3d", 0.1);
    try {
      expect(runtime.setNavAgentTarget("leader", { x: 4 * M, y: 0, z: -4 * M })).toBe(true);
      const world = runtime.getWorld();
      for (let tick = 0; tick < 10; tick++) runtime.tick();
      expect(world.findActor("leader")!.transform.position.x).toBeGreaterThan(-2 * M);
      // The idle child's crowd agent has not moved from (-4, -1).
      const follower = actorWorldTransform(world.findActor("follower")!, actorGuidIndex(world.getActors()))!;
      expect(follower.position.x).toBeCloseTo(-4 * M, 0);
      expect(follower.position.z).toBeCloseTo(-M, 0);
    } finally {
      runtime.stop();
    }
  });

  it("reads crowd poses into reused points and composes agents and cost blockers through reused composers", async () => {
    // Allocation savings of the crowd tick: the per-agent reads write into the
    // tick's own points, and each composer keeps one pose map across ticks.
    const passes: Array<{ composer: WorldTransformComposer; guids: string; poses: ReadonlyMap<string, unknown> }> = [];
    const compose = WorldTransformComposer.prototype.compose;
    const spy = vi.spyOn(WorldTransformComposer.prototype, "compose").mockImplementation(
      function (this: WorldTransformComposer, lookup, selected, onShear) {
        // Copy the selection first: the crowd tick empties its reused agent list afterwards.
        const actors = [...selected];
        const poses = compose.call(this, lookup, actors, onShear);
        passes.push({ composer: this, guids: actors.map((actor) => actor.guid).sort().join(","), poses });
        return poses;
      },
    );
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: scene([
        createActor("floor", "Floor", {
          transform: { position: [0, -0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [20, 1, 20] },
          components: [{ id: "floor-body", classId: "BlockingVolumeComponent", properties: {} }],
        }),
        // Posed from its crowd agent each tick.
        agent("walker", [-4 * M, 0, -4 * M]),
        // Steered by velocity on its physics body.
        agent("runner", [-4 * M, 0, 4 * M], {
          components: [
            { id: "runner-nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } },
            { id: "runner-body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } },
            {
              id: "runner-collider",
              classId: "ColliderComponent",
              properties: { shape: { kind: "sphere", radius: 0.5 * M }, friction: 0 },
              transform: { position: [0, 0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
            },
          ],
        }),
        blocker("mud", { dynamic: true, kind: "box", area: "cost", cost: 10 }, {
          position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2],
        }),
      ]),
    });
    try {
      await runtime.loadNavMesh(await generateNavMesh(ground));
      runtime.start();
      runtime.realizePlayWorld();
      expect(runtime.setNavAgentTarget("walker", { x: 4 * M, y: 0, z: -4 * M })).toBe(true);
      expect(runtime.setNavAgentTarget("runner", { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
      runtime.tick();
      const walker = runtime.getWorld().findActor("walker")!;
      const runner = runtime.getWorld().findActor("runner")!;
      const walkerX = walker.transform.position.x;
      const runnerX = runner.transform.position.x;
      resetAgentReads();
      passes.length = 0;

      const ticks = 30;
      for (let tick = 0; tick < ticks; tick++) runtime.tick();
      // Both agents walked on what the reads returned.
      expect(walker.transform.position.x).toBeGreaterThan(walkerX + 0.2 * M);
      expect(runner.transform.position.x).toBeGreaterThan(runnerX + 0.2 * M);
      expect(agentReads.agentPosition).toBe(0);
      expect(agentReads.agentVelocity).toBe(0);
      // The walker reads its position and velocity each tick, the runner its velocity.
      expect(agentReads.agentPositionInto).toBeGreaterThanOrEqual(ticks);
      expect(agentReads.agentVelocityInto).toBeGreaterThanOrEqual(2 * ticks);
      for (const guids of ["runner,walker", "mud"]) {
        const crowd = passes.filter((pass) => pass.guids === guids);
        expect(crowd).toHaveLength(ticks);
        expect(new Set(crowd.map((pass) => pass.composer)).size).toBe(1);
        expect(new Set(crowd.map((pass) => pass.poses)).size).toBe(1);
      }
    } finally {
      spy.mockRestore();
      runtime.stop();
    }
  });

  it("registers a turned dynamic blocker with its own footprint, not its bounding box", async () => {
    const [x, y, z, w] = eulerDegreesToQuaternion([0, 45, 0]);
    const runtime = await play([
      blocker("strip", { dynamic: true, kind: "box", area: "unwalkable" }, {
        position: [0, M, 0], rotation: [x, y, z, w], scale: [1, 2, 10],
      }),
    ], await generateNavMesh({ ...ground, settings: { supportDynamicObstacles: true } }));
    try {
      // Beside the diagonal strip but inside its 7.8-wide bounding box.
      const path = runtime.findNavPath({ x: -2 * M, y: 0, z: 2 * M }, { x: -3 * M, y: 0, z: 3 * M });
      expect(path).toHaveLength(2);
      expect(Math.hypot(path[0]!.x + 2 * M, path[0]!.z - 2 * M)).toBeLessThan(0.1 * M);
    } finally {
      runtime.stop();
    }
  });

  it("stops carving once a dynamic blocker is destroyed", async () => {
    const runtime = await play([
      blocker("door", { dynamic: true, kind: "box", area: "unwalkable" }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 8],
      }),
    ], await generateNavMesh({ ...ground, settings: { supportDynamicObstacles: true } }));
    try {
      expect(runtime.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }).length).toBeGreaterThan(2);
      runtime.getWorld().destroyActor("door");
      runtime.tick();
      expect(runtime.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toHaveLength(2);
    } finally {
      runtime.stop();
    }
  });

  const mud = blocker("mud", { dynamic: false, kind: "box", area: "cost", cost: 10 }, {
    position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 3],
  });
  const bakedCost = (actors: SerializedActor[]) => mergeNavBakeMeshes(staticBlockerBakeParts(actors, "xz")).costAreas;

  it("removes a destroyed blocker's cost volume", async () => {
    const runtime = await play([
      mud,
    ], await generateNavMesh({ ...corridor, costAreas: bakedCost([mud]), settings: fine }));
    try {
      const route = () => runtime.findNavPath({ x: -8 * M, y: 0, z: 0 }, { x: 8 * M, y: 0, z: 0 });
      expect(route().some((point) => Math.abs(point.z) > 6 * M)).toBe(true);
      runtime.getWorld().destroyActor("mud");
      runtime.tick();
      expect(route().every((point) => Math.abs(point.z) < 2.5 * M)).toBe(true);
    } finally {
      runtime.stop();
    }
  });

  it("restamps a moving dynamic cost volume from its world pose", async () => {
    const runtime = await play([
      createActor("cart", "Cart", {
        transform: { position: [100 * M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      }),
      blocker("mud", { dynamic: true, kind: "box", area: "cost", cost: 10 }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 3],
      }, "cart"),
    ], await generateNavMesh({ ...corridor, settings: fine }));
    try {
      runtime.tick();
      // The volume rides with the cart, far from the corridor.
      expect(runtime.findNavPath({ x: -8 * M, y: 0, z: 0 }, { x: 8 * M, y: 0, z: 0 })
        .every((point) => Math.abs(point.z) < 2.5 * M)).toBe(true);
    } finally {
      runtime.stop();
    }
  });

  it("stops pricing the route once a cost blocker is switched to unwalkable", async () => {
    const runtime = await play([
      mud,
    ], await generateNavMesh({ ...corridor, costAreas: bakedCost([mud]), settings: fine }));
    try {
      const route = () => runtime.findNavPath({ x: -8 * M, y: 0, z: 0 }, { x: 8 * M, y: 0, z: 0 });
      runtime.tick();
      expect(route().some((point) => Math.abs(point.z) > 6 * M)).toBe(true);
      runtime.getWorld().findActor("mud")!.components[0]!.setVariable("area", "unwalkable");
      runtime.tick();
      expect(route().every((point) => Math.abs(point.z) < 2.5 * M)).toBe(true);
    } finally {
      runtime.stop();
    }
  });

  it("carves a dynamic blocker once it is switched to Unwalkable, and again as its Kind changes", async () => {
    const runtime = await play([
      blocker("pillar", { dynamic: true, kind: "box", area: "cost", cost: 1.01 }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [8, 2, 8],
      }),
    ], await generateNavMesh({ ...ground, settings: { supportDynamicObstacles: true } }));
    try {
      const pillar = runtime.getWorld().findActor("pillar")!.components[0]!;
      const set = (name: string, value: string) => {
        pillar.setVariable(name, value);
        for (let tick = 0; tick < 3; tick++) runtime.tick();
      };
      /** How far the route strays from a line that cuts 0.8 m inside the box's corner and 0.8 m clear of a cylinder its size. */
      const detour = () => Math.max(...runtime.findNavPath({ x: -8 * M, y: 0, z: 0 }, { x: 0, y: 0, z: 6 * M })
        .map((point) => Math.abs((point.x + 8 * M) * 6 - point.z * 8) / 10));
      runtime.tick();
      expect(detour()).toBeLessThan(0.3 * M);
      set("area", "unwalkable");
      expect(detour()).toBeGreaterThan(0.6 * M);
      set("kind", "cylinder");
      expect(detour()).toBeLessThan(0.3 * M);
    } finally {
      runtime.stop();
    }
  });

  it.each(["xz", "xy"] as const)("takes a dynamic blocker's obstacle along as it or its parent moves, on the %s plane", async (plane) => {
    const twoD = plane === "xy";
    const at = (x: number, side: number, depth = 0): [number, number, number] => twoD ? [x, side, depth] : [x, depth, side];
    const quad = twoD ? recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M }) : ground;
    const runtime = await play([
      createActor("lift", "lift", { transform: { position: at(0, 0), rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }),
      // 12 m wide, more than one obstacle of the tile cache can hold.
      blocker("gate", { dynamic: true, kind: "box", area: "unwalkable" }, {
        position: at(-4 * M, 0), rotation: [0, 0, 0, 1], scale: at(1, 12, 2),
      }, "lift"),
    ], await generateNavMesh({ ...quad, settings: { plane, supportDynamicObstacles: true } }), twoD ? "2d" : "3d");
    try {
      const world = runtime.getWorld();
      const xyz = ([x, y, z]: [number, number, number]) => ({ x, y, z });
      /** Which of the lines across x = -4, 0 and 4 m a gate closes at the middle. */
      const closed = () => {
        runtime.tick();
        return [-4, 0, 4].filter((x) => runtime.findNavPath(xyz(at((x - 1.5) * M, 0)), xyz(at((x + 1.5) * M, 0)))
          .some((point) => Math.abs(twoD ? point.y : point.z) > 5 * M));
      };
      expect(closed()).toEqual([-4]);
      world.findActor("gate")!.transform.position.x = 0;
      expect(closed()).toEqual([0]);
      world.findActor("lift")!.transform.position.x = 4 * M;
      expect(closed()).toEqual([4]);
      // Turned along the walk, it no longer stands across it.
      const [x, y, z, w] = eulerDegreesToQuaternion(twoD ? [0, 0, 90] : [0, 90, 0]);
      world.findActor("gate")!.transform.rotation = { x, y, z, w };
      world.findActor("lift")!.transform.position.x = 0;
      expect(closed()).toEqual([]);
      world.destroyActor("gate");
      expect(closed()).toEqual([]);
      expect(runtime.findNavPath(xyz(at(0, -4 * M)), xyz(at(0, 4 * M)))).toHaveLength(2);
    } finally {
      runtime.stop();
    }
  });

  it("warns once when a dynamic blocker or a script's obstacle cannot be carved, and why", async () => {
    const stand = (x: number): SerializedActor["transform"] => ({ position: [x, M, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] });
    const warningsOf = async (bytes: Uint8Array, add: (runtime: Awaited<ReturnType<typeof play>>) => void) => {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({
        seed: 1, playSceneGuid: "level", onCommand: (command) => commands.push(command),
        playScene: scene([blocker("door", { dynamic: true, kind: "box", area: "unwalkable" }, stand(0)), blocker("wall", { kind: "box", area: "unwalkable" }, stand(4 * M))]),
      });
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      try {
        add(runtime);
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        return commands.flatMap((command) => command.type === "diagnostic" ? [`${command.severity} ${command.code} [${command.assetGuid}] ${command.message}`] : []);
      } finally {
        runtime.stop();
      }
    };
    const pose = { x: -4 * M, y: M, z: 0 }, size = { x: M, y: 2 * M, z: M };
    const solo = await warningsOf(await generateNavMesh(ground), (runtime) => {
      for (let call = 0; call < 2; call++) expect(runtime.addNavObstacle("box", pose, size)).toBe("");
    });
    expect(solo).toEqual([
      "warning nav.no_dynamic_obstacles [level] Dynamic NavMesh Blockers and Add Obstacle block nothing: the NavMesh was baked without Support Dynamic Obstacles. Turn it on and bake the NavMesh again.",
    ]);
    const full = await warningsOf(await generateNavMesh({ ...ground, settings: { supportDynamicObstacles: true } }), (runtime) => {
      for (const bad of [{ ...size, x: 0 }, { ...size, y: Number.NaN }, { ...size, z: Infinity }]) expect(runtime.addNavObstacle("box", pose, bad)).toBe("");
      expect(runtime.addNavObstacle("cylinder", { ...pose, x: Number.NaN }, size)).toBe("");
      while (runtime.addNavObstacle("box", pose, size));
      const door = runtime.getWorld().findActor("door")!;
      // Wide enough for several places, with only its own to use.
      door.transform.scale = { x: 14, y: 2, z: 14 };
    });
    const room = "the NavMesh has no room left for all of it. Use fewer or smaller obstacles, or a larger Cell Size.";
    expect(full).toEqual([
      "warning nav.obstacle_size [level] Add Obstacle blocks nothing: its position and size must be finite numbers, and its size more than 0.",
      `warning nav.too_many_obstacles [level] Add Obstacle blocks nothing: ${room}`,
      `warning nav.too_many_obstacles [level] NavMesh Blocker: "door" blocks nothing: ${room}`,
    ]);
  });

  describe("every live dynamic blocker", () => {
    let ground20: Uint8Array;
    beforeAll(async () => { ground20 = await generateNavMesh({ ...ground, settings: { supportDynamicObstacles: true } }); });
    const box = { dynamic: true, kind: "box", area: "unwalkable" };
    const stand = (x: number, size: [number, number, number]): SerializedActor["transform"] => ({ position: [x, M, 0], rotation: [0, 0, 0, 1], scale: size });
    const start = async (actors: SerializedActor[], script?: string) => {
      const commands: CommandMessage[] = [];
      const next = { ...scene([]), name: "Next" };
      const runtime = createInProcessRuntime({
        seed: 1, playSceneGuid: "level", onCommand: (command) => commands.push(command), playScene: scene(actors),
        sceneLibrary: { next }, sceneNavmeshBytes: { level: ground20, next: ground20 },
      });
      if (script) await runtime.loadScripts([{
        assetGuid: "script", classId: "Spawner", parentClassId: "Actor", anchors: [], source: script, entryPoints: [{ name: "Run", event: "Run", isAsync: false }],
      }]);
      await runtime.loadNavMesh(ground20);
      runtime.start();
      runtime.realizePlayWorld();
      return { runtime, commands, warnings: () => commands.flatMap((command) => command.type === "diagnostic" ? [`${command.severity} ${command.code}`] : []) };
    };
    type Runtime = Awaited<ReturnType<typeof start>>["runtime"];
    /** Whether the ground at (x, 0) is closed after the next tick. */
    const closed = (runtime: Runtime, x: number) => {
      runtime.tick();
      const [first] = runtime.findNavPath({ x, y: 0, z: 0 }, { x, y: 0, z: 9 * M });
      const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
      const near = navigation.closestNavigablePoint({ x, y: 0, z: 0 });
      return !first || !near || Math.hypot(near.x - x, near.z) > 0.1 * M;
    };

    it("is carved when a script spawns it during Play", async () => {
      const { runtime, warnings } = await start([{ ...createActor("spawner", "spawner", {}), classId: "Spawner" }],
        `export function Run(ctx) { ctx.spawnActor("NavMeshBlockerActor", { position: { x: 0, y: ${M}, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 4, y: 2, z: 4 } }); }`);
      try {
        expect(closed(runtime, 0)).toBe(false);
        runtime.invokeScriptEvent("Spawner", "Run", runtime.getWorld().findActor("spawner")!);
        const spawned = () => runtime.getWorld().getActors().find((actor) => actor.components.some((component) => component.classId === "NavMeshBlockerComponent"))!;
        runtime.tick();
        const component = spawned().components.find((entry) => entry.classId === "NavMeshBlockerComponent")!;
        // Its Class leaves Dynamic off, which only the bake knows.
        expect(closed(runtime, 0)).toBe(false);
        component.setVariable("dynamic", true);
        expect(closed(runtime, 0)).toBe(true);
        runtime.getWorld().destroyActor(spawned().guid);
        expect(closed(runtime, 0)).toBe(false);
        expect(warnings()).toEqual([]);
      } finally {
        runtime.stop();
      }
    });

    it("is tried again when it changes or places come free, and warns once while the reason stays", async () => {
      const { runtime, warnings } = await start([blocker("door", box, stand(0, [2, 2, 2]))]);
      try {
        const door = runtime.getWorld().findActor("door")!;
        const small: string[] = [];
        for (;;) {
          const id = runtime.addNavObstacle("box", { x: -9 * M + (small.length % 40) * 5, y: M, z: 9 * M }, { x: 5, y: 2 * M, z: 5 });
          if (!id) break;
          small.push(id);
        }
        expect(closed(runtime, 0)).toBe(true);
        // More than the one place it has.
        door.transform.scale = { x: 14, y: 2, z: 14 };
        for (let tick = 0; tick < 5; tick++) expect(closed(runtime, 0)).toBe(false);
        door.transform.scale = { x: 2, y: 2, z: 2 };
        expect(closed(runtime, 0)).toBe(true);
        door.transform.scale = { x: 14, y: 2, z: 14 };
        expect(closed(runtime, 5 * M)).toBe(false);
        for (const id of small) (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation.removeObstacle(id);
        expect(closed(runtime, 5 * M)).toBe(true);
        expect(warnings()).toEqual(["warning nav.too_many_obstacles", "warning nav.too_many_obstacles"]);
      } finally {
        runtime.stop();
      }
    });

    it("carves nothing while a Nav Agent carries it, which it would drive away, and says so once", async () => {
      const { runtime, warnings } = await start([
        agent("walker", [-6 * M, 0, 0]),
        createActor("backpack", "backpack", { parentId: "walker" }),
        blocker("shield", box, { position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }, "backpack"),
      ]);
      try {
        const world = runtime.getWorld(), walker = world.findActor("walker")!;
        expect(runtime.setNavAgentTarget("walker", { x: 6 * M, y: 0, z: 0 })).toBe(true);
        for (let tick = 0; tick < 300; tick++) runtime.tick();
        expect(Math.hypot(walker.transform.position.x - 6 * M, walker.transform.position.z)).toBeLessThan(0.5 * M);
        expect(warnings()).toEqual(["warning nav.blocker_on_agent"]);
        // Let go, it stands where it was dropped.
        world.findActor("shield")!.setVariable("parentId", null);
        world.findActor("shield")!.transform.position = { x: 0, y: M, z: 0 };
        expect(closed(runtime, 0)).toBe(true);
      } finally {
        runtime.stop();
      }
    });

    it("lets an agent it covered walk again as soon as the ground is free, idle or not", async () => {
      for (const width of [14, 40]) {
        const { runtime, warnings } = await start([agent("walker", [0, 0, 0]), blocker("press", box, stand(90 * M, [width, 2, width]))]);
        try {
          const press = runtime.getWorld().findActor("press")!, walker = runtime.getWorld().findActor("walker")!;
          runtime.tick();
          press.transform.position.x = 0;
          for (let tick = 0; tick < 5; tick++) runtime.tick();
          // Nowhere to go: it stays, also when there is ground beside it again.
          const inPlace = { x: expect.closeTo(0, 1), z: expect.closeTo(0, 1) };
          expect(walker.transform.position).toMatchObject(inPlace);
          press.transform.scale = { x: 4, y: 2, z: 4 };
          for (let tick = 0; tick < 5; tick++) runtime.tick();
          expect(walker.transform.position).toMatchObject(inPlace);
          press.transform.position.x = 90 * M;
          runtime.tick();
          expect(runtime.setNavAgentTarget("walker", { x: 5 * M, y: 0, z: 0 })).toBe(true);
          for (let tick = 0; tick < 200; tick++) runtime.tick();
          expect(walker.transform.position.x).toBeGreaterThan(4.5 * M);
          expect(warnings()).toEqual([]);
        } finally {
          runtime.stop();
        }
      }
      // A script that takes its obstacle away sends the agent off at once.
      const { runtime, warnings } = await start([agent("walker", [0, 0, 0])]);
      try {
        const id = runtime.addNavObstacle("box", { x: 0, y: M, z: 0 }, { x: 40 * M, y: 2 * M, z: 40 * M });
        for (let tick = 0; tick < 5; tick++) runtime.tick();
        (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation.removeObstacle(id);
        expect(runtime.setNavAgentTarget("walker", { x: 5 * M, y: 0, z: 0 })).toBe(true);
        for (let tick = 0; tick < 200; tick++) runtime.tick();
        expect(runtime.getWorld().findActor("walker")!.transform.position.x).toBeGreaterThan(4.5 * M);
        expect(warnings()).toEqual([]);
      } finally {
        runtime.stop();
      }
    });

    // Pivots over the ground, in centimetres. Detour looks for ground 3 m up and down from an agent's pivot, and a tall
    // one's is in its middle.
    it.each([
      [200, 150, true], [200, 250, true], [400, 250, true], [400, 310, true], [400, 350, false],
      [700, 350, true], [700, 390, true], [700, 450, false], [1200, 600, true], [1200, 750, false],
    ])("finds the ground under an agent %i tall with its pivot %i over it, or warns once: %s", async (height, y, stands) => {
      const { runtime, warnings } = await start([
        agent("walker", [0, y, 0], { components: [{ id: "nav", classId: "NavAgentComponent", properties: { height } }] }),
        blocker("door", box, stand(-6 * M, [1, 2, 1])),
      ]);
      try {
        const door = runtime.getWorld().findActor("door")!, walker = runtime.getWorld().findActor("walker")!;
        // The navmesh changes, which makes the crowd look at its agents again.
        for (let tick = 0; tick < 5; tick++) { door.transform.position.z += 0.5 * M; runtime.tick(); }
        const goal = { x: 5 * M, y: 0, z: 0 };
        expect([runtime.setNavAgentTarget("walker", goal), runtime.setNavAgentTarget("walker", goal)]).toEqual([stands, stands]);
        for (let tick = 0; tick < 250; tick++) runtime.tick();
        expect(walker.transform.position.x > 4.5 * M).toBe(stands);
        expect(warnings()).toEqual(stands ? [] : ["warning nav.agent_off_navmesh"]);
        // Covered and free again.
        door.transform.position.x = walker.transform.position.x;
        door.transform.scale = { x: 40, y: 2, z: 40 };
        for (let tick = 0; tick < 5; tick++) runtime.tick();
        door.transform.position.x = 90 * M;
        runtime.tick();
        expect(runtime.setNavAgentTarget("walker", { x: 0, y: 0, z: 0 })).toBe(stands);
      } finally {
        runtime.stop();
      }
    });

    it("warns once per Scene, not for each one, when the NavMesh was baked without Support Dynamic Obstacles", async () => {
      const solo = await generateNavMesh(ground);
      const commands: CommandMessage[] = [];
      const blockers = Array.from({ length: 50 }, (_, index) => blocker(`crate-${index}`, box, stand(0, [1, 1, 1])));
      const next = { ...scene(blockers), name: "Next" };
      const runtime = createInProcessRuntime({
        seed: 1, playSceneGuid: "level", onCommand: (command) => commands.push(command), playScene: scene(blockers),
        sceneLibrary: { next }, sceneNavmeshBytes: { level: solo, next: solo },
      });
      try {
        await runtime.realizePlayWorld();
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(runtime.addNavObstacle("box", { x: 0, y: 0, z: 0 }, { x: M, y: M, z: M })).toBe("");
        const warned = () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []);
        const message = "Dynamic NavMesh Blockers and Add Obstacle block nothing: the NavMesh was baked without Support Dynamic Obstacles. Turn it on and bake the NavMesh again.";
        expect(warned()).toEqual([message]);
        runtime.executeConsoleCommand("changescene Next");
        await runtime.realizePlayWorld();
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(warned()).toEqual([message, message]);
      } finally {
        runtime.stop();
      }
    });

    it("holds up an agent nobody waits for, a Behaviour Tree's too, only while it closes the way or the destination", async () => {
      for (const [x, size] of [[2 * M, [1, 2, 24]], [8 * M, [5, 2, 5]], [8 * M, [14, 2, 24]]] as Array<[number, [number, number, number]]>) {
        const { runtime, warnings } = await start([agent("walker", [-8 * M, 0, 0]), blocker("gate", box, stand(90 * M, size))]);
        try {
          const gate = runtime.getWorld().findActor("gate")!, walker = runtime.getWorld().findActor("walker")!;
          expect(runtime.setNavAgentTarget("walker", { x: 8 * M, y: 0, z: 0 })).toBe(true);
          for (let tick = 0; tick < 60; tick++) runtime.tick();
          gate.transform.position.x = x;
          for (let tick = 0; tick < 500; tick++) runtime.tick();
          const left = () => Math.hypot(walker.transform.position.x - 8 * M, walker.transform.position.z);
          expect(left()).toBeGreaterThan(2 * M);
          expect(warnings()).toEqual(["warning nav.unreachable"]);
          gate.transform.position.x = 90 * M;
          for (let tick = 0; tick < 500; tick++) runtime.tick();
          expect(left()).toBeLessThan(0.75 * M);
          expect(warnings()).toHaveLength(1);
        } finally {
          runtime.stop();
        }
      }
    });

    it("goes to the view where it is while shownav is on, and only when one changed", async () => {
      const { runtime, commands } = await start([
        blocker("door", box, stand(0, [2, 2, 2])), blocker("mud", { dynamic: true, kind: "cylinder", area: "cost", cost: 5 }, stand(4 * M, [1, 2, 1])),
        blocker("wall", { ...box, dynamic: false }, stand(-4 * M, [1, 2, 1])),
      ]);
      const now = vi.spyOn(performance, "now");
      let time = performance.now() + 1000;
      now.mockImplementation(() => (time += 250));
      try {
        const sent = () => commands.flatMap((command) => command.type === "debugNavBlockers" ? [command.blockers.map((entry) => [entry.actorGuid, entry.kind, entry.position.x])] : []);
        const door = runtime.getWorld().findActor("door")!;
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(sent()).toEqual([]);
        runtime.executeConsoleCommand("shownav on");
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(sent()).toEqual([[["door", "box", 0], ["mud", "cylinder", 4 * M]]]);
        door.transform.position.x = M;
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(sent().slice(1)).toEqual([[["door", "box", M], ["mud", "cylinder", 4 * M]]]);
        runtime.executeConsoleCommand("shownav off");
        door.transform.position.x = 2 * M;
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(sent()).toHaveLength(2);
        // Loading a Scene hides it.
        runtime.executeConsoleCommand("shownav on");
        const count = sent().length;
        runtime.executeConsoleCommand("changescene Next");
        await runtime.realizePlayWorld();
        for (let tick = 0; tick < 3; tick++) runtime.tick();
        expect(sent()).toHaveLength(count);
      } finally {
        now.mockRestore();
        runtime.stop();
      }
    });
  });

  it("restamps a dynamic cost volume when its blocker moves or its settings change, and only then", async () => {
    const runtime = await play([
      blocker("mud", { dynamic: true, kind: "box", area: "cost", cost: 10 }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 3],
      }),
    ], await generateNavMesh({ ...corridor, settings: fine }));
    try {
      const mud = runtime.getWorld().findActor("mud")!;
      const route = () => runtime.findNavPath({ x: -8 * M, y: 0, z: 0 }, { x: 8 * M, y: 0, z: 0 });
      runtime.tick();
      expect(route().some((point) => Math.abs(point.z) > 6 * M)).toBe(true);
      const settled = costVolumesReceived.length;
      expect(settled).toBeGreaterThan(0);
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(costVolumesReceived).toHaveLength(settled);

      // Writers mutate the transform in place, so the move is seen by value.
      mud.transform.position.x = 100 * M;
      runtime.tick();
      expect(costVolumesReceived).toHaveLength(settled + 1);
      expect(costVolumesReceived.at(-1)!.pose.x).toBeCloseTo(100 * M);
      expect(route().every((point) => Math.abs(point.z) < 2.5 * M)).toBe(true);
      runtime.tick();
      expect(costVolumesReceived).toHaveLength(settled + 1);

      mud.transform.scale.x = 6;
      runtime.tick();
      expect(costVolumesReceived).toHaveLength(settled + 2);
      // A blocker is 1 m at scale 1.
      expect(costVolumesReceived.at(-1)!.size.x).toBeCloseTo(6 * M);

      mud.components[0]!.setVariable("cost", 50);
      runtime.tick();
      expect(costVolumesReceived).toHaveLength(settled + 3);
      expect(costVolumesReceived.at(-1)!.cost).toBe(50);
      for (let tick = 0; tick < 3; tick++) runtime.tick();
      expect(costVolumesReceived).toHaveLength(settled + 3);
    } finally {
      runtime.stop();
    }
  });

  it("imports the Play scene's catalogued mesh when loadNavMesh carries no bytes", async () => {
    const bytes = await generateNavMesh(ground);
    const catalogued = createInProcessRuntime({
      seed: 1, playScene: scene([]), playSceneGuid: "level", sceneNavmeshBytes: { level: bytes },
    });
    const uncatalogued = createInProcessRuntime({ seed: 1, playScene: scene([]), playSceneGuid: "level" });
    try {
      await catalogued.loadNavMesh();
      await uncatalogued.loadNavMesh();
      for (const runtime of [catalogued, uncatalogued]) {
        runtime.start();
        runtime.realizePlayWorld();
      }
      // The mesh is still in place once the Play world has realized.
      expect(catalogued.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toHaveLength(2);
      // A Scene without a baked mesh stays navigation-free.
      expect(uncatalogued.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toEqual([]);
    } finally {
      catalogued.stop();
      uncatalogued.stop();
    }
  });

  it.each([
    ["3d", ground, { x: 2 * M, y: 0, z: -1 * M }, (point: { x: number; y: number; z: number }) => Math.hypot(point.x - 2 * M, point.z + M)],
    ["2d", recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M }), { x: 2 * M, y: -1 * M, z: 0 },
      (point: { x: number; y: number; z: number }) => Math.hypot(point.x - 2 * M, point.y + M)],
  ] as const)("in %s, Get Random Point in Radius keeps within Radius on the ground plane and repeats with the session seed", async (kind, mesh, center, distance) => {
    const bytes = await generateNavMesh({ ...mesh, settings: { plane: kind === "2d" ? "xy" : "xz" } });
    const draws = async (seed: number) => {
      const runtime = createInProcessRuntime({ seed, playScene: scene([], kind) });
      try {
        await runtime.loadNavMesh(bytes);
        runtime.start();
        runtime.realizePlayWorld();
        const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
        return Array.from({ length: 100 }, () => navigation.randomPointInRadius(center, 3 * M)!);
      } finally {
        runtime.stop();
      }
    };
    const first = await draws(7);
    for (const point of first) expect(distance(point)).toBeLessThanOrEqual(3 * M);
    expect(Math.max(...first.map(distance))).toBeGreaterThan(2 * M);
    expect(await draws(7)).toEqual(first);
    expect(await draws(8)).not.toEqual(first);
  });

  describe("on the plane the NavMesh was baked on", () => {
    const worlds = ["2d", "3d"] as const;
    const planes = ["xz", "xy"] as const;
    const point = (plane: "xz" | "xy", x: number, side: number) => plane === "xy" ? { x, y: side, z: 0 } : { x, y: 0, z: side };
    /** A 6 m wall across the middle of a 20 m floor, baked in as static or carved in Play as dynamic. */
    const wall = (dynamic: boolean) => blocker("wall", { dynamic, kind: "box", area: "unwalkable" }, {
      position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [6, 6, 6],
    });
    const bake = (plane: "xz" | "xy", dynamic: boolean) => {
      const floor = plane === "xy" ? recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M }) : ground;
      return generateNavMesh({
        ...mergeNavBakeMeshes([floor, ...staticBlockerBakeParts([wall(dynamic)], plane)]),
        settings: { plane, supportDynamicObstacles: dynamic },
      });
    };

    it.each(planes.flatMap((plane) => worlds.flatMap((viewport) => worlds.map((physicsWorld) => [plane, viewport, physicsWorld] as const))))(
      "%s: every query and the crowd follow it, with the Viewport %s and the Physics World %s", async (plane, viewport, physicsWorld) => {
        for (const dynamic of [false, true]) {
          const commands: CommandMessage[] = [];
          const start = point(plane, -6 * M, 0), goal = point(plane, 6 * M, 0);
          const playScene = scene([agent("walker", [start.x, start.y, start.z]), wall(dynamic)], viewport);
          playScene.settings.physicsWorld = physicsWorld;
          const runtime = createInProcessRuntime({ seed: 1, dt: 1 / 30, playScene, onCommand: (command) => commands.push(command) });
          try {
            await runtime.loadNavMesh(await bake(plane, dynamic));
            runtime.start();
            runtime.realizePlayWorld();
            const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
            const side = (at: { y: number; z: number }) => plane === "xy" ? at.y : at.z;
            // On X/Y a point has no depth; on X/Z the floor lies within a cell or two of Y 0.
            const expectOnPlane = (at: { y: number; z: number }) => expect(Math.abs(plane === "xy" ? at.z : at.y)).toBeLessThan(plane === "xy" ? 1e-6 : 0.5 * M);

            // Round the wall's 3 m half: a dynamic one is carved to the nearest cell, without the agent's radius.
            const path = runtime.findNavPath(start, goal);
            expect(path.some((corner) => Math.abs(side(corner)) > 2.8 * M)).toBe(true);
            path.forEach(expectOnPlane);
            // Clear of the wall, along the plane's second axis.
            const beside = navigation.closestNavigablePoint(point(plane, 0, 6 * M))!;
            expect(side(beside)).toBeCloseTo(6 * M, 0);
            expectOnPlane(beside);
            const random = Array.from({ length: 20 }, () => navigation.randomPointInRadius(point(plane, 0, 7 * M), 2 * M)!);
            random.forEach(expectOnPlane);
            expect(Math.max(...random.map(side)) - Math.min(...random.map(side))).toBeGreaterThan(M);

            runtime.executeConsoleCommand("showpathfinding on");
            expect(runtime.setNavAgentTarget("walker", goal)).toBe(true);
            const walker = runtime.getWorld().findActor("walker")!;
            let widest = 0;
            for (let tick = 0; tick < 240; tick++) {
              runtime.tick();
              expectOnPlane(walker.transform.position);
              widest = Math.max(widest, Math.abs(side(walker.transform.position)));
              // It turns about the plane's normal only.
              const { x, y, z } = walker.transform.rotation;
              expect(Math.hypot(x, plane === "xy" ? y : z)).toBeLessThan(1e-6);
            }
            expect(widest).toBeGreaterThan(2.8 * M);
            expect(Math.hypot(walker.transform.position.x - goal.x, side(walker.transform.position))).toBeLessThan(M);
            expect(commands.filter((command) => command.type === "debugNavigation").at(-1)).toMatchObject({ plane, agents: [{ actorGuid: "walker" }] });
          } finally {
            runtime.stop();
          }
        }
      });

    it("finds no way onto a wide wall of the 2D plane: the nearest navigable point to its middle is beside it", async () => {
      const runtime = await play([], await bake("xy", false), "2d");
      try {
        const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
        const nearest = navigation.closestNavigablePoint({ x: 0, y: 0, z: 0 })!;
        expect(Math.max(Math.abs(nearest.x), Math.abs(nearest.y))).toBeGreaterThan(3 * M);
      } finally {
        runtime.stop();
      }
    });

    it("leaves agents at their own Z on the 2D plane, their Z-Order, while they walk, idle and ride a parent", async () => {
      const floor = recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M });
      const [x, y, z, w] = eulerDegreesToQuaternion([0, 0, 90]);
      const runtime = await play([
        agent("back", [-6 * M, -2 * M, 40]),
        agent("front", [-6 * M, 2 * M, -7]),
        agent("idle", [6 * M, 6 * M, 3]),
        // A turned, scaled agent carries another: the child's own Z counts from its parent's.
        agent("carrier", [-6 * M, -6 * M, -20], { transform: { position: [-6 * M, -6 * M, -20], rotation: [x, y, z, w], scale: [2, 2, 2] } }),
        agent("rider", [M, 0, -5], { parentId: "carrier" }),
      ], await generateNavMesh({ ...floor, settings: { plane: "xy" } }), "2d", 1 / 30);
      try {
        const world = runtime.getWorld();
        const own = () => Object.fromEntries(["back", "front", "idle", "carrier", "rider"].map((id) => [id, world.findActor(id)!.transform.position.z]));
        for (const [id, side] of [["back", 2], ["front", -2], ["carrier", -6], ["rider", 6]] as const) {
          expect(runtime.setNavAgentTarget(id, { x: 6 * M, y: side * M, z: 0 })).toBe(true);
        }
        for (let tick = 0; tick < 60; tick++) {
          runtime.tick();
          const at = own();
          expect(at).toEqual({ back: 40, front: -7, idle: 3, carrier: -20, rider: expect.closeTo(-5, 6) });
        }
        // They did walk, past each other.
        for (const id of ["back", "front", "carrier"]) expect(world.findActor(id)!.transform.position.x).toBeGreaterThan(-3 * M);
        const rider = actorWorldTransform(world.findActor("rider")!, actorGuidIndex(world.getActors()))!;
        expect(rider.position.x).toBeGreaterThan(-3 * M);
        expect(rider.position.z).toBeCloseTo(-30, 6);
      } finally {
        runtime.stop();
      }
    });

    it.each(planes.flatMap((plane) => worlds.map((physicsWorld) => [plane, physicsWorld] as const)))(
      "%s: goes on from where a script moves a walking agent along it, and past a script that only turns it, with the Physics World %s", async (plane, physicsWorld) => {
        const depth = plane === "xy" ? -3 : 0;
        const at = (x: number, side: number) => ({ ...point(plane, x, side), ...(plane === "xy" ? { z: depth } : {}) });
        const start = at(-8 * M, -8 * M);
        const playScene = scene([{ ...agent("walker", [start.x, start.y, start.z]), classId: "Walker" }]);
        playScene.settings.physicsWorld = physicsWorld;
        const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, playScene });
        await runtime.loadScripts([{
          assetGuid: "walker-script", classId: "Walker", parentClassId: "Actor", anchors: [],
          source: `export function Place(ctx) { ctx.addActorWorldOffset(ctx.self, ${JSON.stringify(point(plane, 0, 6 * M))}); }
export function Turn(ctx) { ctx.setActorRotation(ctx.self, ${JSON.stringify(plane === "xy" ? { x: 0, y: 0, z: 90 } : { x: 0, y: 90, z: 0 })}); }`,
          entryPoints: ["Place", "Turn"].map((name) => ({ name, event: name, isAsync: false })),
        }]);
        const floor = plane === "xy" ? recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M }) : ground;
        await runtime.loadNavMesh(await generateNavMesh({ ...floor, settings: { plane } }));
        runtime.start();
        runtime.realizePlayWorld();
        try {
          const actor = runtime.getWorld().findActor("walker")!;
          const side = () => plane === "xy" ? actor.transform.position.y : actor.transform.position.z;
          expect(runtime.setNavAgentTarget("walker", at(-8 * M, 8 * M))).toBe(true);
          for (let tick = 0; tick < 10; tick++) runtime.tick();
          const before = side();
          runtime.tick();
          const step = side() - before;
          expect(step).toBeGreaterThan(0.1 * M);
          const turned = side();
          for (let tick = 0; tick < 5; tick++) {
            runtime.invokeScriptEvent("Walker", "Turn", actor);
            runtime.tick();
          }
          expect(side() - turned).toBeGreaterThan(step * 4);
          const placedFrom = side();
          runtime.invokeScriptEvent("Walker", "Place", actor);
          runtime.tick();
          expect(side() - placedFrom).toBeGreaterThan(5.9 * M);
          for (let tick = 0; tick < 40; tick++) runtime.tick();
          expect(side()).toBeGreaterThan(7 * M);
          if (plane === "xy") expect(actor.transform.position.z).toBe(depth);
        } finally {
          runtime.stop();
        }
      });

    it("gives scripts points on the 2D plane at the Z they asked from, so placing an actor there keeps its Z-Order", async () => {
      const runtime = await play([], await bake("xy", false), "2d");
      try {
        const navigation = (runtime as unknown as { navigation: import("./runtime-navigation").RuntimeNavigation }).navigation;
        const from = { x: -6 * M, y: 0, z: -12 };
        const path = navigation.findPath(from, { x: 6 * M, y: 0, z: 99 });
        expect(path.length).toBeGreaterThan(2);
        const points = [navigation.closestNavigablePoint(from), navigation.randomPointInRadius(from, M), ...path];
        expect(points.map((point) => point!.z)).toEqual(points.map(() => -12));
      } finally {
        runtime.stop();
      }
    });

    it("moves an agent with a dynamic body along X and Y in a 3D Physics World, which steers such bodies over X/Z only", async () => {
      const floor = recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M });
      const bodied = agent("walker", [-4 * M, -4 * M, 0]);
      bodied.components.push(
        { id: "walker-body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } },
        { id: "walker-collider", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.5 * M } } },
      );
      const runtime = await play([bodied], await generateNavMesh({ ...floor, settings: { plane: "xy" } }), "3d", 1 / 30);
      try {
        expect(runtime.setNavAgentTarget("walker", { x: 4 * M, y: 4 * M, z: 0 })).toBe(true);
        for (let tick = 0; tick < 150; tick++) runtime.tick();
        const { x, y, z } = runtime.getWorld().findActor("walker")!.transform.position;
        expect([x, y, z]).toEqual([expect.closeTo(4 * M, -2), expect.closeTo(4 * M, -2), expect.closeTo(0, 6)]);
      } finally {
        runtime.stop();
      }
    });
  });

  describe("a stored navmesh that cannot be read", () => {
    /** Recast's bare export, as a bake before the header left it. */
    const old = Uint8Array.from({ length: 400 }, (_, index) => index % 251);
    let good: Uint8Array;
    beforeAll(async () => { good = await generateNavMesh(ground); });
    const navMeshActor = () => createActor("nav", "NavMesh", { components: [{ id: "nav-mesh", classId: "NavMeshComponent", properties: {} }] });

    it.each([
      ["with a NavMesh", [navMeshActor()], /^The baked NavMesh of "Level" cannot be read.*Select its NavMesh and choose Bake NavMesh/],
      ["without one", [], /^The baked NavMesh of "Level" cannot be read.*Place a NavMesh and choose Bake NavMesh/],
    ] as const)("leaves the scene to play on without navigation and warns once: %s", async (_name, extra, message) => {
      for (const bytes of [old, good.slice(0, 200), new Uint8Array()]) {
        const commands: CommandMessage[] = [];
        const playScene = { ...scene([agent("walker", [-4 * M, 0, 0]), ...extra]), name: "Level" };
        const runtime = createInProcessRuntime({
          seed: 1, playScene, playSceneGuid: "level", sceneNavmeshBytes: { level: bytes }, pauseOnErrors: true, onCommand: (command) => commands.push(command),
        });
        const boot = createPlayBootCoordinator();
        boot.queueNavMesh(runtime);
        await boot.play(runtime);
        try {
          const before = runtime.getWorld().clock.tickIndex;
          for (let tick = 0; tick < 3; tick++) runtime.tick();
          // Pause on Errors has nothing to pause at.
          expect(runtime.getWorld().clock.tickIndex).toBe(before + 3);
          expect(runtime.getWorld().findActor("walker")).toBeTruthy();
          expect(commands.filter((command) => command.type === "diagnostic")).toEqual([
            expect.objectContaining({ severity: "warning", code: "nav.unreadable_navmesh", assetGuid: "level", message: expect.stringMatching(message) }),
          ]);
          // From here on it is a scene without a bake.
          expect(runtime.setNavAgentTarget("walker", { x: 4 * M, y: 0, z: 0 })).toBe(false);
          expect(commands.at(-1)).toMatchObject({ type: "diagnostic", severity: "warning", code: "nav.no_navmesh" });
        } finally {
          runtime.stop();
        }
      }
    });

    it("stops no Change Scene either", async () => {
      const commands: CommandMessage[] = [];
      const first = { ...scene([]), name: "First" }, second = { ...scene([agent("walker", [0, 0, 0])]), name: "Second" };
      const runtime = createInProcessRuntime({
        seed: 1, playScene: first, playSceneGuid: "first", sceneLibrary: { first, second },
        sceneNavmeshBytes: { first: good, second: old }, onCommand: (command) => commands.push(command),
      });
      try {
        await runtime.realizePlayWorld();
        expect(runtime.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toHaveLength(2);
        runtime.executeConsoleCommand("changescene Second");
        await runtime.realizePlayWorld();
        expect(runtime.getWorld().findActor("walker")).toBeTruthy();
        expect(runtime.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toEqual([]);
        expect(commands.filter((command) => command.type === "diagnostic")).toEqual([
          expect.objectContaining({ severity: "warning", code: "nav.unreadable_navmesh", message: expect.stringContaining('"Second"') }),
        ]);
      } finally {
        runtime.stop();
      }
    });
  });
});
