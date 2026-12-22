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
  type NavCostVolume,
} from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { actorGuidIndex, actorWorldTransform, WorldTransformComposer } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;

const costVolumesReceived = vi.hoisted(() => [] as NavCostVolume[]);
/** Calls to the backend's agent reads: the allocating ones and the ones that write into a caller's point. */
const agentReads = vi.hoisted(() => ({ agentPosition: 0, agentVelocity: 0, agentPositionInto: 0, agentVelocityInto: 0 }));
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

async function play(actors: SerializedActor[], bytes: Uint8Array, viewportMode: "2d" | "3d" = "3d", dt?: number) {
  const runtime = createInProcessRuntime({ seed: 1, dt, playScene: scene(actors, viewportMode) });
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

  it("keeps an idle agent's facing and turns a moving 2D agent toward its velocity", async () => {
    const quad = recastWalkableQuadFromXy({ minX: -10 * M, minY: -10 * M, maxX: 10 * M, maxY: 10 * M });
    const [x, y, z, w] = eulerDegreesToQuaternion([0, 0, 30]);
    const runtime = await play([agent("walker", [-4 * M, 0, -3], {
      transform: { position: [-4 * M, 0, -3], rotation: [x, y, z, w], scale: [1, 1, 1] },
    })], await generateNavMesh(quad), "2d");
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
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, playScene: scene([{ ...walker, classId: "Walker" }]) });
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
    runtime.invokeScriptEvent("Walker", "Go", actor);
    return {
      actor, stop: () => runtime.stop(), place: () => runtime.invokeScriptEvent("Walker", "Place", actor),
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

  it("removes a destroyed blocker's cost volume", async () => {
    const runtime = await play([
      blocker("mud", { dynamic: false, kind: "box", area: "cost", cost: 10 }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 3],
      }),
    ], await generateNavMesh({ ...corridor, settings: fine }));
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
      blocker("mud", { dynamic: false, kind: "box", area: "cost", cost: 10 }, {
        position: [0, M, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 3],
      }),
    ], await generateNavMesh({ ...corridor, settings: fine }));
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
    const bytes = await generateNavMesh(mesh);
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
});
