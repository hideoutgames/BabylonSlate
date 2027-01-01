import { beforeAll, describe, expect, it } from "vitest";
import {
  snapshotFloatCount,
  type CommandMessage,
} from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import {
  createActor,
  createDefaultSceneSettings,
  type SerializedScene,
} from "@haptic/core";
import {
  createNavigationBackend,
  initNavigation,
  mergeNavBakeMeshes,
  recastWalkableQuadFromXy,
  solidBlockerMesh,
  staticBlockerBakeParts,
} from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { followBehaviourTree } from "./behaviour-tree-test-fixtures";
import { createInProcessRuntime } from "./driver";

import { UNITS_PER_METRE as M_UNITS } from "@haptic/core";
/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = M_UNITS;

function groundPrism(): { positions: number[]; indices: number[] } {
  const half = 10 * M;
  return {
    positions: [
      -half, 0, -half,
      half, 0, -half,
      half, 0, half,
      -half, 0, half,
    ],
    indices: [0, 3, 2, 0, 2, 1],
  };
}

function corridorMesh(): { positions: number[]; indices: number[] } {
  const half = 12 * M;
  return mergeNavBakeMeshes([
    {
      positions: [
        -half, 0, -half,
        half, 0, -half,
        half, 0, half,
        -half, 0, half,
      ],
      indices: [0, 3, 2, 0, 2, 1],
    },
    solidBlockerMesh({
      kind: "box",
      pose: { x: 0, y: M, z: -6 * M },
      size: { x: 2 * M, y: 2 * M, z: 8 * M },
    }),
    solidBlockerMesh({
      kind: "box",
      pose: { x: 0, y: M, z: 6 * M },
      size: { x: 2 * M, y: 2 * M, z: 8 * M },
    }),
  ]);
}

const recastFine = {
  cellSize: 0.25 * M,
  cellHeight: 0.25 * M,
  maxEdgeLen: 2,
  maxSimplificationError: 0.3,
  minRegionArea: 2,
  mergeRegionArea: 4,
  walkableRadius: 0.3 * M,
};

function patrolScene(): SerializedScene {
  return {
    name: "Nav",
    viewportMode: "3d",
    settings: createDefaultSceneSettings(),
    folders: [],
    actors: [
      createActor("ground", "Ground", {
        components: [{ id: "mesh", classId: "MeshComponent", properties: { meshKind: "ground" } }],
      }),
      createActor("agent", "Agent", {
        transform: {
          position: [-4 * M, 0, -4 * M],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        components: [
          {
            id: "nav",
            classId: "NavAgentComponent",
            properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M },
          },
        ],
      }),
    ],
  };
}

function physicalAgentScene(options: {
  y: number;
  gravityScale?: number;
  moveTo?: boolean;
}): SerializedScene {
  return {
    name: "Physical navigation",
    viewportMode: "3d",
    settings: createDefaultSceneSettings(),
    folders: [],
    actors: [
      createActor("floor", "Floor", {
        transform: { position: [0, -0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [20, 1, 20] },
        components: [{ id: "floor-body", classId: "BlockingVolumeComponent", properties: {} }],
      }),
      createActor("parent", "Parent", {
        transform: { position: [2 * M, 0, M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      }),
      createActor("agent", "Agent", {
        parentId: "parent",
        transform: { position: [-6 * M, options.y * M, -5 * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [
          { id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } },
          { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", gravityScale: options.gravityScale ?? 1 } },
          {
            id: "collider",
            classId: "ColliderComponent",
            properties: { shape: { kind: "sphere", radius: 0.5 * M }, friction: 0 },
            transform: { position: [0, 0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          },
          ...(options.moveTo ? [{ id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "move-tree" } }] : []),
        ],
      }),
    ],
  };
}

const physicalMoveTree = {
  name: "Move",
  rootId: "move",
  blackboardGuid: null,
  nodes: [{
    id: "move", kind: "task" as const, classId: "BTTask_MoveTo",
    children: [], decorators: [], services: [],
    // References may point at a pivot above the walkable surface.
    properties: { destination: { x: 4 * M, y: 1.5 * M, z: 4 * M }, acceptRadius: 0.75 * M },
  }],
};

/**
 * A path along X = start..`goalX` (on the line where `axis` is 0) that reaches
 * the goal and bends at least `reach` off that line. A straight two-point path
 * through a blocker fails it.
 */
function detours(
  path: ReadonlyArray<{ x: number; y: number; z: number }>,
  goalX: number,
  axis: "y" | "z",
  reach: number,
): boolean {
  // The path is in world units (centimetres); the arguments are in metres.
  const end = path.at(-1);
  return !!end && Math.abs(end.x / M - goalX) < 0.05 && Math.abs(end[axis] / M) < 0.05 &&
    path.some((point) => Math.abs(point[axis] / M) >= reach);
}

describe("runtime navmesh import and crowd", () => {
  let bytes: Uint8Array;

  beforeAll(async () => {
    await initNavigation();
    bytes = await generateNavMesh(groundPrism());
  });

  it("bounds actor reads while a populated crowd advances", async () => {
    const scene = patrolScene();
    scene.actors = [
      ...Array.from({ length: 256 }, (_, i) => createActor(`scenery-${i}`, `Scenery ${i}`)),
      ...Array.from({ length: 32 }, (_, i) => createActor(`agent-${i}`, `Agent ${i}`, {
      transform: { position: [(-4.5 + i % 10) * M, 0, (-4.5 + Math.floor(i / 10)) * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.2 * M, height: 2 * M, maxSpeed: 3.5 * M } }],
      })),
    ];
    const runtime = createInProcessRuntime({ seed: 1, maxActors: 512, playScene: scene });
    try {
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      const actors = runtime.getWorld().getActors();
      const moving = actors.find((actor) => actor.guid === "agent-31")!;
      expect(runtime.setNavAgentTarget(moving.guid, { x: 7 * M, y: 0, z: 7 * M })).toBe(true);
      const startX = moving.transform.position.x;
      let guidReads = 0;
      for (const actor of actors) {
        const guid = actor.guid;
        Object.defineProperty(actor, "guid", { get: () => { guidReads++; return guid; } });
      }

      for (let tick = 0; tick < 10; tick++) runtime.tick();

      expect(moving.transform.position.x).toBeGreaterThan(startX);
      // Allow the tick's linear passes; either crowd scan adds over 30 reads per actor.
      expect(guidReads).toBeLessThanOrEqual(40 * actors.length * 10);
    } finally {
      runtime.stop();
    }
  });

  it("moves an agent spawned by a behavior-tree service in the same tick", async () => {
    const scene = patrolScene();
    scene.actors = [createActor("owner", "Owner", {
      components: [{ id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "spawn-tree" } }],
    })];
    const runtime = createInProcessRuntime({
      seed: 1, playScene: scene,
      behaviourTrees: { "spawn-tree": {
        name: "Spawn Agent", rootId: "wait", blackboardGuid: null,
        nodes: [{
          id: "wait", kind: "task", classId: "BTTask_Wait", children: [], decorators: [],
          properties: { durationMs: 10000 },
          services: [{ id: "spawn", classId: "SpawnAgentService", intervalMs: 0, randomDeviationMs: 0, properties: {} }],
        }],
      } },
    });
    try {
      await runtime.loadScripts([
        {
          assetGuid: "spawned-agent", classId: "SpawnedAgent", parentClassId: "Actor",
          source: "", anchors: [], entryPoints: [],
          components: [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } }],
        },
        {
          assetGuid: "spawn-service", classId: "SpawnAgentService", parentClassId: "BTService",
          anchors: [], entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }],
          source: `export function onBtTick(ctx) {
            if (ctx.getBlackboard("spawned")) return;
            const agent = ctx.spawnActor("SpawnedAgent", { position: { x: ${-4 * M}, y: 0, z: ${-4 * M} } });
            ctx.setBlackboard("spawned", agent);
            ctx.moveTo(agent, { x: ${4 * M}, y: 0, z: ${4 * M} });
          }`,
        },
      ]);
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      runtime.tick();

      const spawned = runtime.getWorld().getActors().find((actor) => actor.classId === "SpawnedAgent");
      expect(spawned).toBeDefined();
      expect(spawned!.transform.position.x / M).toBeGreaterThan(-4);
    } finally {
      runtime.stop();
    }
  });

  it("steps the crowd by the tick's step when slomo changes mid-tick", async () => {
    // slomo 2 during tick 1 must walk the agent exactly as slomo 2 issued after tick 1.
    const walk = async (midTick: boolean) => {
      const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, playScene: patrolScene() });
      try {
        await runtime.loadNavMesh(bytes);
        runtime.start();
        runtime.realizePlayWorld();
        const world = runtime.getWorld();
        let changed = !midTick;
        world.spawnActorNow(world.createActor({ guid: "slomo", classId: "Actor", hooks: { onTick: () => {
          if (!changed) changed = runtime.executeConsoleCommand("slomo 2").success;
        } } }));
        expect(runtime.setNavAgentTarget("agent", { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
        const xs: number[] = [];
        for (let tick = 0; tick < 3; tick += 1) {
          runtime.tick();
          if (!midTick && tick === 0) runtime.executeConsoleCommand("slomo 2");
          xs.push(world.findActor("agent")!.transform.position.x / M);
        }
        expect(runtime.executeConsoleCommand("slomo").output).toBe("slomo 2");
        return xs;
      } finally {
        runtime.stop();
      }
    };
    const afterTick = await walk(false);
    expect(afterTick[0]).toBeGreaterThan(-4);
    expect(await walk(true)).toEqual(afterTick);
  });

  it("streams active navigation only while requested and clears removed agents", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, playScene: patrolScene(),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    runtime.setNavAgentTarget("agent", { x: 4 * M, y: 0, z: 4 * M });
    runtime.tick();
    expect(commands.some((command) => command.type === "debugNavigation")).toBe(false);
    expect(runtime.executeConsoleCommand("showpathfinding on").success).toBe(true);
    const first = commands.find((command) => command.type === "debugNavigation");
    expect(first).toMatchObject({
      type: "debugNavigation", plane: "xz",
      agents: [{ actorGuid: "agent", actorName: "Agent", radius: 0.5 * M, height: 2 * M, state: "moving" }],
    });
    expect(first?.type === "debugNavigation" && first.agents[0]?.path.length).toBeGreaterThan(0);
    runtime.executeConsoleCommand("shownavagent on");
    runtime.executeConsoleCommand("showpathfinding off");
    runtime.tick();
    expect(commands.filter((command) => command.type === "debugNavigation").at(-1)).toMatchObject({ agents: [{ actorGuid: "agent" }] });
    runtime.getWorld().destroyActor("agent");
    runtime.tick();
    expect(commands.filter((command) => command.type === "debugNavigation").at(-1)).toMatchObject({ agents: [] });
    runtime.executeConsoleCommand("shownavagent off");
    const count = commands.filter((command) => command.type === "debugNavigation").length;
    runtime.tick();
    expect(commands.filter((command) => command.type === "debugNavigation")).toHaveLength(count);
    runtime.stop();
  });

  it("Stop releases the navmesh and clears the navigation, then behaviour-tree, debug overlays", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, playScene: patrolScene(),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    expect(runtime.setNavAgentTarget("agent", { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
    expect(runtime.findNavPath({ x: -4 * M, y: 0, z: -4 * M }, { x: 4 * M, y: 0, z: 4 * M }).length).toBeGreaterThan(1);
    runtime.executeConsoleCommand("showpathfinding on");
    runtime.executeConsoleCommand("behaviourtreedebug on");
    commands.length = 0;
    runtime.stop();
    expect(commands.slice(-2)).toEqual([
      { type: "debugNavigation", agents: [], plane: "xz" },
      { type: "behaviourTreeSnapshot", trees: [] },
    ]);
    expect(runtime.findNavPath({ x: -4 * M, y: 0, z: -4 * M }, { x: 4 * M, y: 0, z: 4 * M })).toEqual([]);
  });

  it("an idle NavAgent preserves dynamic gravity and the physics world pose", async () => {
    const runtime = createInProcessRuntime({
      seed: 1, playScene: physicalAgentScene({ y: 2 }),
      preferSoftwarePhysics: true,
    });
    try {
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      runtime.tick();
      const actor = runtime.getWorld().findActor("agent")!;
      const body = runtime.getPhysicsSync()!.getBackend().getBodyTransform("body:agent")!;
      expect(actor.transform.position.y / M).toBeGreaterThan(1.9);
      expect(actor.transform.position.y / M).toBeLessThan(2);
      expect(body.position).toEqual({
        x: actor.transform.position.x + 2 * M,
        y: actor.transform.position.y,
        z: actor.transform.position.z + M,
      });
      for (let i = 0; i < 120; i += 1) runtime.tick();
      expect(actor.transform.position.y / M).toBeCloseTo(0, 1);
    } finally {
      runtime.stop();
    }
  });

  it("NavAgent leaves an authored zero-gravity body floating", async () => {
    const runtime = createInProcessRuntime({
      seed: 1, playScene: physicalAgentScene({ y: 2, gravityScale: 0 }),
      preferSoftwarePhysics: true,
    });
    try {
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      for (let i = 0; i < 30; i += 1) runtime.tick();
      expect(runtime.getWorld().findActor("agent")!.transform.position.y).toBe(2 * M);
    } finally {
      runtime.stop();
    }
  });

  it.each(["software", "havok"] as const)("%s: an airborne BT owner falls then navigates with its collider and parent offset", async (backend) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, playScene: physicalAgentScene({ y: 6, moveTo: true }),
      preferSoftwarePhysics: backend === "software",
      behaviourTrees: { "move-tree": physicalMoveTree },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadPhysics();
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      followBehaviourTree(runtime, commands, "move-tree");
      for (let i = 0; i < 30; i += 1) runtime.tick();
      const actor = runtime.getWorld().findActor("agent")!;
      expect(actor.transform.position.y / M).toBeLessThan(5.5);
      expect(actor.transform.position.y / M).toBeGreaterThan(3);
      expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "running" });
      for (let i = 0; i < 330; i += 1) runtime.tick();
      const body = runtime.getPhysicsSync()!.getBackend().getBodyTransform("body:agent")!;
      expect(Math.hypot(body.position.x / M - 4, body.position.z / M - 4)).toBeLessThan(1);
      expect(body.position.y / M).toBeCloseTo(0, 1);
      expect(body.position.x / M).toBeCloseTo((actor.transform.position.x + 2 * M) / M, 5);
      expect(body.position.y / M).toBeCloseTo(actor.transform.position.y / M, 5);
      expect(body.position.z / M).toBeCloseTo((actor.transform.position.z + M) / M, 5);
      expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "success" });
    } finally {
      runtime.stop();
    }
  });

  it("stopping dynamic navigation stops horizontal steering while an upward impulse still falls", async () => {
    const runtime = createInProcessRuntime({
      seed: 1, playScene: physicalAgentScene({ y: 0 }),
      preferSoftwarePhysics: true,
    });
    try {
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      expect(runtime.setNavAgentTarget("agent", { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
      for (let i = 0; i < 60; i += 1) runtime.tick();
      const actor = runtime.getWorld().findActor("agent")!;
      expect(actor.transform.position.x / M).toBeGreaterThan(-5.5);
      runtime.stopNavAgent("agent");
      const stoppedX = actor.transform.position.x / M;
      runtime.getPhysicsSync()!.addImpulse("agent", { x: 0, y: 5 * M, z: 0 });
      for (let i = 0; i < 15; i += 1) runtime.tick();
      expect(actor.transform.position.y / M).toBeGreaterThan(0.5);
      expect(actor.transform.position.x / M).toBeCloseTo(stoppedX, 2);
      for (let i = 0; i < 90; i += 1) runtime.tick();
      expect(actor.transform.position.y / M).toBeCloseTo(0, 1);
    } finally {
      runtime.stop();
    }
  });

  it("imports baked bytes without generating and copies the agent pose into the snapshot", async () => {
    // An earlier session's stop unloaded the module with its navmesh.
    await initNavigation();
    const generated = createNavigationBackend();
    generated.importNavMesh(bytes);
    expect(generated.findPath({ x: -4 * M, y: 0, z: -4 * M }, { x: 4 * M, y: 0, z: 4 * M }).length).toBeGreaterThan(1);

    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: patrolScene(),
    });
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    expect(runtime.setNavAgentTarget("agent", { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
    for (let i = 0; i < 90; i += 1) runtime.tick();
    const buf = new Float32Array(snapshotFloatCount(8));
    expect(runtime.copySnapshot(buf)).toBe(true);
    const slot = readActorSlot(buf, 0);
    const agentSlot =
      slot.position.x !== 0 || slot.position.z !== 0
        ? slot
        : readActorSlot(buf, 1);
    expect(agentSlot.position.x / M).toBeGreaterThan(-4);
    runtime.stop();
  });

  it("Set NavAgent maxSpeed retunes the live crowd after the agent is registered", async () => {
    const walk = async (setMaxSpeed?: number) => {
      const runtime = createInProcessRuntime({
        seed: 1,
        maxActors: 8,
        playScene: {
          name: "Nav",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("agent", "Agent", {
              classId: "Hero",
              transform: {
                position: [-4 * M, 0, -4 * M],
                rotation: [0, 0, 0, 1],
                scale: [1, 1, 1],
              },
              components: [
                {
                  id: "nav",
                  classId: "NavAgentComponent",
                  properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 0.5 * M },
                },
              ],
            }),
          ],
        },
      });
      if (setMaxSpeed !== undefined) {
        await runtime.loadScripts([
          {
            assetGuid: "hero-script",
            classId: "Hero",
            parentClassId: "Actor",
            source: [
              "export function onTick(ctx) {",
              "  if (ctx.tickIndex !== 1) return;",
              '  const c = ctx.getComponentById(ctx.self, "nav");',
              `  ctx.$setVariableOn(c, "maxSpeed", ${setMaxSpeed});`,
              "}",
            ].join("\n"),
            anchors: [],
            entryPoints: [
              { name: "onTick", event: "onTick", isAsync: false },
            ],
          },
        ]);
      }
      await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      expect(runtime.setNavAgentTarget("agent", { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
      for (let i = 0; i < 60; i += 1) runtime.tick();
      const x = (runtime.getWorld().findActor("agent")?.transform.position.x ?? -4 * M) / M;
      runtime.stop();
      return x;
    };
    expect(await walk(8 * M)).toBeGreaterThan((await walk()) + 0.5);
  });

  it("Call Move to on Begin Play registers the crowd agent and walks", async () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: {
        name: "Nav",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("agent", "Agent", {
            classId: "Hero",
            transform: {
              position: [-4 * M, 0, -4 * M],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [
              {
                id: "nav",
                classId: "NavAgentComponent",
                properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M },
              },
            ],
          }),
        ],
      },
    });
    await runtime.loadScripts([
      {
        assetGuid: "hero-script",
        classId: "Hero",
        parentClassId: "Actor",
        source: [
          "export function onBeginPlay(ctx) {",
          '  const c = ctx.getComponentById(ctx.self, "nav");',
          '  ctx.callComponentFunction(c, "moveTo", {',
          `    destination: { x: ${4 * M}, y: 0, z: ${4 * M} },`,
          "  });",
          "}",
        ].join("\n"),
        anchors: [],
        entryPoints: [
          { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
        ],
      },
    ]);
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    for (let i = 0; i < 90; i += 1) runtime.tick();
    expect(
      (runtime.getWorld().findActor("agent")?.transform.position.x ?? -4 * M) / M,
    ).toBeGreaterThan(-3.5);
    runtime.stop();
  });

  it("Call Stop Movement holds the crowd agent after Move to", async () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: {
        name: "Nav",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("agent", "Agent", {
            classId: "Hero",
            transform: {
              position: [-4 * M, 0, -4 * M],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [
              {
                id: "nav",
                classId: "NavAgentComponent",
                properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M },
              },
            ],
          }),
        ],
      },
    });
    await runtime.loadScripts([
      {
        assetGuid: "hero-script",
        classId: "Hero",
        parentClassId: "Actor",
        source: [
          "export function onBeginPlay(ctx) {",
          '  const c = ctx.getComponentById(ctx.self, "nav");',
          '  ctx.callComponentFunction(c, "moveTo", {',
          `    destination: { x: ${4 * M}, y: 0, z: ${4 * M} },`,
          "  });",
          "}",
          "export function onTick(ctx) {",
          "  if (ctx.tickIndex !== 12) return;",
          '  const c = ctx.getComponentById(ctx.self, "nav");',
          '  ctx.callComponentFunction(c, "stopMovement", {});',
          "}",
        ].join("\n"),
        anchors: [],
        entryPoints: [
          { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
          { name: "onTick", event: "onTick", isAsync: false },
        ],
      },
    ]);
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    for (let i = 0; i < 12; i += 1) runtime.tick();
    const stoppedAt =
      (runtime.getWorld().findActor("agent")?.transform.position.x ?? -4 * M) / M;
    expect(stoppedAt).toBeGreaterThan(-4);
    for (let i = 0; i < 60; i += 1) runtime.tick();
    const later =
      (runtime.getWorld().findActor("agent")?.transform.position.x ?? -4 * M) / M;
    expect(later).toBeLessThan(stoppedAt + 0.35);
    runtime.stop();
  });

  it("ticks BT MoveTo through the crowd until the destination", async () => {
    const tree = {
      name: "Patrol",
      rootId: "move",
      blackboardGuid: null,
      nodes: [
        {
          id: "move",
          kind: "task" as const,
          classId: "BTTask_MoveTo",
          children: [],
          decorators: [],
          services: [],
          properties: { destination: { x: 4 * M, y: 0, z: 4 * M }, acceptRadius: 1.5 * M },
        },
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: {
        name: "Nav",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("guard", "Guard", {
            transform: {
              position: [-4 * M, 0, -4 * M],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [
              {
                id: "nav",
                classId: "NavAgentComponent",
                properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M },
              },
              {
                id: "bt",
                classId: "BehaviourTreeComponent",
                properties: { treeGuid: "tree-1" },
              },
            ],
          }),
        ],
      },
      behaviourTrees: { "tree-1": tree },
    });
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    for (let i = 0; i < 180; i += 1) runtime.tick();
    const buf = new Float32Array(snapshotFloatCount(8));
    runtime.copySnapshot(buf);
    const slot = readActorSlot(buf, 0);
    expect(slot.position.x / M).toBeGreaterThan(-3);
    runtime.stop();
  });

  describe("Move to that cannot produce a path", () => {
    const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const hero = (id: string, withAgent: boolean, x = 0) => createActor(id, id, {
      classId: "Hero",
      transform: at(x),
      components: withAgent
        ? [{ id: `${id}-nav`, classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } }]
        : [],
    });
    const moveEveryTick = (x: number, z = 4 * M) => ({
      assetGuid: "hero-script",
      classId: "Hero",
      parentClassId: "Actor",
      source: `export function onTick(ctx) { ctx.moveTo(ctx.self, { x: ${x}, y: 0, z: ${z} }); }`,
      anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick" as const, isAsync: false }],
    });
    /** Session Report entries from navigation, with the asset that groups them. */
    const navigationReport = (commands: readonly CommandMessage[]) => commands.flatMap((command) =>
      command.type === "diagnostic" && command.code.startsWith("nav.")
        ? [`${command.severity} ${command.code} [${command.assetGuid}] ${command.message}`]
        : []);
    const navigationLogLines = (commands: readonly CommandMessage[]) => commands.filter((command) =>
      command.type === "log" && command.category === "Navigation");

    /** Two 8 m wide floors with a 4 m gap between them along X. */
    let islands: Uint8Array;
    beforeAll(async () => {
      const floor = (minX: number, maxX: number) => ({
        positions: [minX, 0, -10, maxX, 0, -10, maxX, 0, 10, minX, 0, 10].map((value) => value * M),
        indices: [0, 3, 2, 0, 2, 1],
      });
      islands = await generateNavMesh(mergeNavBakeMeshes([floor(-10, -2), floor(2, 10)]));
    });

    async function play(
      actors: SerializedScene["actors"],
      navmesh: Uint8Array | null,
      destination = { x: 4 * M, z: 4 * M },
      ticks = 5,
    ) {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({
        seed: 1, onCommand: (command) => commands.push(command),
        playSceneGuid: "nav-scene",
        playScene: { name: "Nav", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors },
      });
      await runtime.loadScripts([moveEveryTick(destination.x, destination.z)]);
      if (navmesh) await runtime.loadNavMesh(navmesh);
      runtime.start();
      runtime.realizePlayWorld();
      for (let i = 0; i < ticks; i += 1) runtime.tick();
      const walked = runtime.getWorld().findActor("Walker")?.transform.position.x;
      runtime.stop();
      return { commands, walked };
    }

    it("reports nothing for a destination it can reach, or one just off the NavMesh that snaps onto it", async () => {
      const reachable = await play([hero("Walker", true)], bytes);
      // 12 m is 2 m past the floor's edge at 10 m: within reach, so it snaps to the edge and the agent walks.
      const nearEdge = await play([hero("Walker", true)], bytes, { x: 12 * M, z: 0 }, 30);

      expect(navigationReport(reachable.commands)).toEqual([]);
      expect(navigationReport(nearEdge.commands)).toEqual([]);
      expect((nearEdge.walked ?? 0) / M).toBeGreaterThan(0.5);
    });

    it("warns once per actor that has no Nav Agent, grouped under the Scene that holds it", async () => {
      const { commands } = await play([hero("Walker", true), hero("Statue", false), hero("Pillar", false)], bytes);

      expect(navigationReport(commands).sort()).toEqual([
        'warning nav.no_agent [nav-scene] Move to: "Pillar" has no Nav Agent component, so it does not move.',
        'warning nav.no_agent [nav-scene] Move to: "Statue" has no Nav Agent component, so it does not move.',
      ]);
      // The Session Report entry also reaches the Output Log; no second Navigation line repeats it.
      expect(navigationLogLines(commands)).toEqual([]);
    });

    it("warns once per actor when the scene has no baked NavMesh, and again for a missing Nav Agent", async () => {
      const { commands } = await play([hero("Walker", true), hero("Statue", false)], null);

      expect(navigationReport(commands).sort()).toEqual([
        'warning nav.no_agent [nav-scene] Move to: "Statue" has no Nav Agent component, so it does not move.',
        'warning nav.no_navmesh [nav-scene] Move to: "Statue" does not move because the scene has no baked NavMesh.',
        'warning nav.no_navmesh [nav-scene] Move to: "Walker" does not move because the scene has no baked NavMesh.',
      ]);
    });

    it("warns once when the destination is too far from the NavMesh to snap onto it", async () => {
      // 30 m is 20 m past the floor's edge, beyond the 4 m snap reach.
      const { commands, walked } = await play([hero("Walker", true)], bytes, { x: 30 * M, z: 0 });

      expect(navigationReport(commands)).toEqual([
        'warning nav.destination_off_navmesh [nav-scene] Move to: "Walker" does not move because its destination is more than 400 units (4 m) from the NavMesh.',
      ]);
      expect(walked).toBe(0);
    });

    it("warns once when the actor itself is not on the NavMesh", async () => {
      const { commands } = await play([hero("Walker", true, 30 * M)], bytes);

      expect(navigationReport(commands)).toEqual([
        'warning nav.agent_off_navmesh [nav-scene] Move to: "Walker" does not move because it is not standing on the NavMesh.',
      ]);
    });

    it("warns once per actor beyond the 128 Nav Agents that can walk at once", async () => {
      const walkers = Array.from({ length: 129 }, (_, i) => hero(`Walker ${i}`, true));
      const { commands } = await play(walkers, bytes, undefined, 2);

      expect(navigationReport(commands)).toEqual([
        'warning nav.too_many_agents [nav-scene] Move to: "Walker 128" does not move because the scene already has 128 Nav Agents, the most that can walk at once.',
      ]);
    });

    it.each(["graph", "Behaviour Tree"] as const)("fails a %s's Move to of a 129th agent with a Dynamic Rigid Body, which walks by its body", async (who) => {
      const commands: CommandMessage[] = [];
      const fell = { results: [] as unknown[] };
      (globalThis as { __fell?: unknown }).__fell = fell;
      const last = createActor("last", "Last", { classId: "Last", components: [
        { id: "nav", classId: "NavAgentComponent", properties: {} },
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", gravityScale: 0 } }, { id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 20 } } },
        ...(who === "graph" ? [] : [{ id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }]),
      ] });
      const task = (id: string, classId: string, properties: Record<string, unknown> = {}) => ({ id, kind: "task" as const, classId, children: [], decorators: [], services: [], properties });
      const runtime = createInProcessRuntime({
        seed: 1, physicsWorld: "3d", onCommand: (command) => commands.push(command), playSceneGuid: "nav-scene",
        // The task that a failed Move to leads to.
        behaviourTrees: { "tree-1": { name: "Patrol", rootId: "root", blackboardGuid: null, nodes: [
          { ...task("root", "bt.composite.selector"), kind: "selector" as const, children: ["move", "told"] }, task("move", "BTTask_MoveTo", { destination: { x: 4 * M, y: 0, z: 0 } }), task("told", "Told"),
        ] } },
        playScene: { name: "Nav", viewportMode: "3d", settings: { ...createDefaultSceneSettings(), physicsWorld: "3d" }, folders: [], actors: [...Array.from({ length: 128 }, (_, i) => hero(`Walker ${i}`, true)), last] },
      });
      await runtime.loadScripts([
        { assetGuid: "last-script", classId: "Last", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "go", event: "go", isAsync: true }],
          source: `export async function go(ctx) { globalThis.__fell.results.push(await ctx.waitMoveTo(ctx.moveTo(ctx.self, { x: ${4 * M}, y: 0, z: 0 }, true))); }` },
        { assetGuid: "told-script", classId: "Told", parentClassId: "BTTask", anchors: [], entryPoints: [{ name: "act", event: "onActivate", isAsync: false }],
          source: `export function act() { globalThis.__fell.results.push("Failed"); }` },
      ]);
      await runtime.loadNavMesh(bytes);
      await runtime.loadPhysics();
      await runtime.realizePlayWorld();
      runtime.start();
      try {
        // Every other agent has its place by the first tick.
        runtime.tick();
        if (who === "graph") runtime.invokeScriptEvent("Last", "go", runtime.getWorld().findActor("last")!, {});
        for (let i = 0; i < 4; i += 1) { runtime.tick(); await Promise.resolve(); }
        expect(fell.results[0]).toBe("Failed");
        expect(navigationReport(commands)).toEqual([
          'warning nav.too_many_agents [nav-scene] Move to: "Last" does not move because the scene already has 128 Nav Agents, the most that can walk at once.',
        ]);
      } finally { runtime.stop(); }
    });

    it("leaves an actor with a Dynamic Rigid Body where it is once its move failed for want of a place, also when one frees later", async () => {
      const results: unknown[] = [];
      (globalThis as { __fell?: unknown }).__fell = { results };
      const jumper = createActor("jumper", "Jumper", { classId: "Jumper", components: [
        { id: "nav", classId: "NavAgentComponent", properties: {} },
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", gravityScale: 0 } }, { id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 20 } } },
      ] });
      // The one that takes its place while it is off the mesh, and gives it up again.
      const late = hero("Late", true);
      late.transform.position = [0, 50 * M, 0];
      const runtime = createInProcessRuntime({
        seed: 1, physicsWorld: "3d", playSceneGuid: "nav-scene",
        playScene: { name: "Nav", viewportMode: "3d", settings: { ...createDefaultSceneSettings(), physicsWorld: "3d" }, folders: [], actors: [jumper, ...Array.from({ length: 127 }, (_, i) => hero(`Walker ${i}`, true, -4 * M)), late] },
      });
      await runtime.loadScripts([{ assetGuid: "jumper-script", classId: "Jumper", parentClassId: "Actor", anchors: [], entryPoints: ["a", "b"].map((name) => ({ name, event: name, isAsync: true })),
        source: ["a", "b"].map((name) => `export async function ${name}(ctx) { globalThis.__fell.results.push(await ctx.waitMoveTo(ctx.moveTo(ctx.self, { x: ${name === "a" ? 4 * M : -4 * M}, y: 0, z: 0 }, true))); }`).join("\n") }]);
      await runtime.loadNavMesh(bytes);
      await runtime.loadPhysics();
      await runtime.realizePlayWorld();
      runtime.start();
      try {
        const world = runtime.getWorld(), actor = world.findActor("jumper")!, physics = runtime.getPhysicsSync()!;
        const ticks = async (count: number) => { for (let i = 0; i < count; i += 1) { runtime.tick(); await Promise.resolve(); } };
        const put = (who: typeof actor, x: number, y: number) => { who.transform.position.x = x; who.transform.position.y = y; who.transform.position.z = 0; physics.teleportActor(who, world, { velocity: "reset" }); };
        await ticks(1);
        runtime.invokeScriptEvent("Jumper", "a", actor, {});
        await ticks(3);
        put(actor, 0, 50 * M);
        await ticks(2);
        // Its place is free: another takes it.
        put(world.findActor("Late")!, 0, 0);
        await ticks(2);
        runtime.invokeScriptEvent("Jumper", "b", actor, {});
        await ticks(2);
        expect(results).toEqual(["Aborted", "Failed"]);
        put(actor, 0, 0);
        world.destroyActor("Late");
        await ticks(60);
        expect(Math.hypot(actor.transform.position.x, actor.transform.position.z)).toBeLessThan(0.3 * M);
      } finally { runtime.stop(); }
    });

    it("warns once when no route connects the actor's part of the NavMesh to the destination", async () => {
      const { commands } = await play([hero("Walker", true, -6 * M)], islands, { x: 6 * M, z: 0 });

      expect(navigationReport(commands)).toEqual([
        'warning nav.unreachable [nav-scene] Move to: "Walker" cannot reach its destination: no route on the NavMesh leads there, so it walks only as close as it can.',
      ]);
    });

    it.each([
      ["a Nav Agent but the scene has no baked NavMesh", true, false, { x: 4 * M, y: 0, z: 4 * M },
        'nav.no_navmesh [nav-scene] Move to: "Guard" does not move because the scene has no baked NavMesh.'],
      ["no Nav Agent", false, true, { x: 4 * M, y: 0, z: 4 * M },
        'nav.no_agent [nav-scene] Move to: "Guard" has no Nav Agent component, so it does not move.'],
      ["a destination too far from the NavMesh", true, true, { x: 30 * M, y: 0, z: 0 },
        'nav.destination_off_navmesh [nav-scene] Move to: "Guard" does not move because its destination is more than 400 units (4 m) from the NavMesh.'],
    ] as const)("warns once when a Behaviour Tree Move to task fails for %s", async (_label, withAgent, withNavmesh, destination, message) => {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({
        seed: 1, onCommand: (command) => commands.push(command),
        behaviourTrees: { "tree-1": {
          name: "Patrol", rootId: "move", blackboardGuid: null,
          nodes: [{
            id: "move", kind: "task" as const, classId: "BTTask_MoveTo", children: [], decorators: [], services: [],
            properties: { destination, acceptRadius: 1.5 * M },
          }],
        } },
        playSceneGuid: "nav-scene",
        playScene: {
          name: "Nav", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
          actors: [createActor("guard", "Guard", {
            components: [
              ...(withAgent ? [{ id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } }] : []),
              { id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } },
            ],
          })],
        },
      });
      if (withNavmesh) await runtime.loadNavMesh(bytes);
      runtime.start();
      runtime.realizePlayWorld();
      for (let i = 0; i < 8; i += 1) runtime.tick();
      runtime.stop();

      expect(navigationReport(commands)).toEqual([`warning ${message}`]);
    });
  });

  it("registers dynamic blockers onto a tile-cache mesh", async () => {
    const tileBytes = await generateNavMesh({
      ...groundPrism(),
      settings: { supportDynamicObstacles: true },
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: {
        name: "Nav",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("agent", "Agent", {
            transform: {
              position: [-4 * M, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [
              {
                id: "nav",
                classId: "NavAgentComponent",
                properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M },
              },
            ],
          }),
          createActor("door", "Door", {
            transform: {
              position: [0, M, 0],
              rotation: [0, 0, 0, 1],
              scale: [2, 2, 8],
            },
            components: [
              {
                id: "block",
                classId: "NavMeshBlockerComponent",
                properties: {
                  dynamic: true,
                  kind: "box",
                  area: "unwalkable",
                },
              },
            ],
          }),
        ],
      },
    });
    await runtime.loadNavMesh(tileBytes);
    runtime.start();
    runtime.realizePlayWorld();
    const path = runtime.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 });
    // Around the 8-long door's end, not through it.
    expect(detours(path, 4, "z", 3.8)).toBe(true);
    runtime.stop();
  });

  it("registers 2D dynamic blockers onto a remapped tile-cache mesh", async () => {
    const floor = recastWalkableQuadFromXy({
      minX: -10 * M,
      minY: -10 * M,
      maxX: 10 * M,
      maxY: 10 * M,
    });
    const tileBytes = await generateNavMesh({
      ...floor,
      settings: { plane: "xy", supportDynamicObstacles: true },
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: {
        name: "Nav2d",
        viewportMode: "2d",
        settings: createDefaultSceneSettings("2d"),
        folders: [],
        actors: [
          createActor("agent", "Agent", {
            transform: {
              position: [-4 * M, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [
              {
                id: "nav",
                classId: "NavAgentComponent",
                properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M },
              },
            ],
          }),
          createActor("door", "Door", {
            transform: {
              position: [0, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [2, 8, 1],
            },
            components: [
              {
                id: "block",
                classId: "NavMeshBlockerComponent",
                properties: {
                  dynamic: true,
                  kind: "box",
                  area: "unwalkable",
                },
              },
            ],
          }),
        ],
      },
    });
    await runtime.loadNavMesh(tileBytes);
    runtime.start();
    runtime.realizePlayWorld();
    const path = runtime.findNavPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 });
    // Scene XY: around the 8-tall door's end, not through it.
    expect(detours(path, 4, "y", 3.8)).toBe(true);
    runtime.stop();
  });

  it("stamps cost volumes so findNavPath detours the corridor", async () => {
    const mud = createActor("mud", "Mud", {
      transform: {
        position: [0, M, 0],
        rotation: [0, 0, 0, 1],
        scale: [4, 2, 3],
      },
      components: [
        {
          id: "block",
          classId: "NavMeshBlockerComponent",
          properties: {
            dynamic: false,
            kind: "box",
            area: "cost",
            cost: 10,
          },
        },
      ],
    });
    const { costAreas } = mergeNavBakeMeshes(staticBlockerBakeParts([mud], "xz"));
    const bytes = await generateNavMesh({
      ...corridorMesh(),
      costAreas,
      settings: recastFine,
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      playScene: {
        name: "NavCost",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [mud],
      },
    });
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    const path = runtime.findNavPath({ x: -8 * M, y: 0, z: 0 }, { x: 8 * M, y: 0, z: 0 });
    expect(detours(path, 8, "z", 6)).toBe(true);
    runtime.stop();
  });
});
