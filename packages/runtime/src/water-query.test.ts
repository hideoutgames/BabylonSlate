import { describe, expect, it } from "vitest";
import { Actor, ActorComponent } from "@haptic/object-model";
import { createActor, createDefaultSceneSettings, createDefaultWaterDefinition, normalizeRenderSettings, UNITS_PER_METRE, type SerializedActor } from "@haptic/core";
import { compileGraph, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { ScriptHost } from "./script-host";
import { WaterWorld } from "./water-world";

/** Water measures in world units (centimetres); the scenes below are written in metres. */
const M = UNITS_PER_METRE;

describe("Water graph queries", () => {
  it("executes a compiled surface query against live bounded water and resolves the Actor", () => {
    const lake = new Actor({ guid: "lake", classId: "Actor" });
    lake.transform.position.y = 4 * M;
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 10 * M, length: 10 * M } }));
    const water = new WaterWorld();
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    water.update([lake], 0);
    const logs: string[] = [];
    const ctx = new ScriptHost({
      log: (_severity, _category, message) => logs.push(message), print: () => {}, destroyActor: () => {},
      executeConsoleCommand: () => ({ success: true, output: "" }), delay: async () => {}, reportError: (error) => { throw error; },
      sampleWater: (point, actorId) => water.sample(point, actorId), findActor: (id) => id === lake.guid ? lake : undefined,
    }).createContext(null, 0, 0);
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "water-query", kind: "event",
      nodes: [
        ["begin", "flow.event.beginPlay", {}],
        ["sample", "water.sampleSurface", { "default:position": { x: 0, y: M, z: 0 } }],
        ["log", "debug.log", {}],
        ["log-body", "debug.log", {}],
      ].map(([id, typeId, properties]) => ({ id: id as string, typeId: typeId as string, properties: properties as Record<string, unknown>, position: { x: 0, y: 0 }, pins: registry.get(typeId as string)!.pins(properties as Record<string, unknown>) })),
      edges: [
        { id: "begin", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "sample", targetPinId: "execIn" },
        { id: "then", sourceNodeId: "sample", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "depth", sourceNodeId: "sample", sourcePinId: "depth", targetNodeId: "log", targetPinId: "message" },
        { id: "next", sourceNodeId: "log", sourcePinId: "execOut", targetNodeId: "log-body", targetPinId: "execIn" },
        { id: "body-depth", sourceNodeId: "sample", sourcePinId: "waterDepth", targetNodeId: "log-body", targetPinId: "message" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "logic", registry });
    const run = new Function(`${compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ")}\nreturn onBeginPlay;`)();
    run(ctx);
    // 3 m under the surface of a lake 5 m deep.
    expect(logs).toEqual(["300", "500"]);
    expect(ctx.sampleWater({ x: 0, y: M, z: 0 }).actor).toBe(lake);
    expect(ctx.sampleWater({ x: 30 * M, y: M, z: 0 })).toMatchObject({ found: false, actor: null });
    expect(ctx.sampleWater({ x: 0, y: M, z: 0 }, new Actor({ guid: "other", classId: "Actor" })).found).toBe(false);
    water.update([], 1);
    expect(ctx.sampleWater({ x: 0, y: M, z: 0 }).found).toBe(false);
  });
  it("answers with one continuous surface where a river runs into a lake, and steps without Water Blend Distance", () => {
    const lake = new Actor({ guid: "lake", classId: "Actor" });
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 40 * M, length: 40 * M, waveScale: 0.4 } }));
    // The river's water stands 0.4 m above the lake's where it ends 10 m inside it.
    const river = new Actor({ guid: "river", classId: "Actor" });
    river.transform.position.y = 0.4 * M;
    river.attachComponent(new ActorComponent({ classId: "WaterRiverComponent", variables: {
      assetGuid: "water", width: 8 * M, flowSpeed: 1.5 * M, waveScale: 0.15, points: [[0, 0, -60 * M], [0, 0, -10 * M]],
    } }));
    const water = new WaterWorld();
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0.3 * M, waveLength: 16 * M } });
    const profile = (time: number) => {
      const owners: string[] = [];
      let previous: number | null = null, steepest = 0;
      for (let z = -40; z <= 10; z += 0.1) {
        const sample = water.query([lake, river], time, { x: 0.7 * M, y: -2 * M, z: z * M });
        expect(sample.found).toBe(true);
        if (owners.at(-1) !== sample.actorId) owners.push(sample.actorId!);
        if (previous !== null) steepest = Math.max(steepest, Math.abs(sample.height - previous) / (0.1 * M));
        previous = sample.height;
      }
      return { owners, steepest };
    };
    for (const time of [0.5, 3.25]) {
      const { owners, steepest } = profile(time);
      expect(owners).toEqual(["river", "lake"]);
      expect(steepest).toBeLessThan(0.6);
    }
    // Blending off: the river's surface ends 0.4 m above the lake's.
    water.setBlendDistance(0);
    expect(profile(0.5).steepest).toBeGreaterThan(3);
  });
  it("removes water inside live removal volumes and under terrain that rises above Global Water Volume", () => {
    const ocean = new Actor({ guid: "ocean", classId: "Actor" });
    ocean.attachComponent(new ActorComponent({ classId: "GlobalWaterVolumeComponent", variables: {} }));
    const island = new Actor({ guid: "island", classId: "Actor" });
    island.transform.position.x = 40 * M;
    island.attachComponent(new ActorComponent({ classId: "LandscapeComponent", variables: {
      width: 20 * M, depth: 20 * M, subdivisions: 4, heights: Float32Array.from({ length: 25 }, (_, i) => (i === 12 ? 5 : -3) * M),
    } }));
    const boat = new Actor({ guid: "boat", classId: "Actor" });
    boat.transform.position.x = -20 * M;
    const hull = new ActorComponent({ classId: "WaterRemovalVolumeComponent", variables: { shape: "box", width: 2 * M, height: 2 * M, length: 6 * M } });
    boat.attachComponent(hull);
    const water = new WaterWorld();
    water.setContent({ calm: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    ocean.components[0]!.setVariable("assetGuid", "calm");
    water.update([ocean, island, boat], 0);
    expect(water.sample({ x: 0, y: -M, z: 0 }).found).toBe(true);
    expect(water.sample({ x: 40 * M, y: -M, z: 0 }).found).toBe(false);
    expect(water.sample({ x: 48 * M, y: -M, z: 0 }).found).toBe(true);
    expect(water.sample({ x: -20 * M, y: -0.5 * M, z: 2.5 * M }).found).toBe(false);
    // Under the hull there is water, and over the hole in the surface none.
    expect(water.sample({ x: -20 * M, y: -3 * M, z: 2.5 * M })).toMatchObject({ found: true, depth: 3 * M });
    expect(water.sample({ x: -20 * M, y: 5 * M, z: 2.5 * M }).found).toBe(false);
    // Moving the boat carries its hole with it.
    boat.transform.position.x = -60 * M;
    water.update([ocean, island, boat], 0);
    expect(water.sample({ x: -20 * M, y: -0.5 * M, z: 2.5 * M }).found).toBe(true);
    hull.setVariable("enabled", false);
    water.update([ocean, island, boat], 0);
    expect(water.sample({ x: -60 * M, y: -0.5 * M, z: 0 }).found).toBe(true);
  });

  it("keeps a room wholly under water dry, with water above it and below", () => {
    const ocean = new Actor({ guid: "ocean", classId: "Actor" });
    ocean.attachComponent(new ActorComponent({ classId: "GlobalWaterVolumeComponent", variables: { assetGuid: "calm" } }));
    const station = new Actor({ guid: "station", classId: "Actor" });
    station.transform.position.y = -20 * M;
    station.attachComponent(new ActorComponent({ classId: "WaterRemovalVolumeComponent", variables: { shape: "box", width: 8 * M, height: 4 * M, length: 8 * M } }));
    const water = new WaterWorld();
    water.setContent({ calm: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    water.update([ocean, station], 0);
    const wet = (y: number) => water.sample({ x: 0, y: y * M, z: 0 }).found;
    expect([-1, -17.9, -18.1, -20, -21.9, -22.1].map(wet)).toEqual([true, true, false, false, false, true]);
  });
});

describe("Project Water Blend Distance in Play", () => {
  // A lake at rest height 0 and a river whose water stands 0.4 m above it, ending 10 m inside the lake; no waves.
  const actors = (): SerializedActor[] => [
    createActor("lake", "Lake", { components: [{ id: "lake-surface", classId: "WaterLakeComponent", properties: { assetGuid: "water", width: 40 * M, length: 40 * M } }] }),
    createActor("river", "River", {
      transform: { position: [0, 0.4 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "river-surface", classId: "WaterRiverComponent", properties: { assetGuid: "water", width: 8 * M, points: [[0, 0, -60 * M], [0, 0, -10 * M]] } }],
    }),
    // A body far below the water: a world without one idles and evaluates no water for buoyancy.
    createActor("floor", "Floor", {
      transform: { position: [0, -100 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [
        { id: "floor-body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: "floor-shape", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: M, y: M, z: M } } } },
      ],
    }),
  ];
  it.each([{ blendDistance: undefined, blends: true }, { blendDistance: 0, blends: false }])(
    "applies Water Blend Distance $blendDistance to the physics world's water, before and after the native backend loads",
    async ({ blendDistance, blends }) => {
      const runtime = createInProcessRuntime({
        seed: 1, dt: 1 / 60, physicsWorld: "3d",
        renderSettings: normalizeRenderSettings(blendDistance === undefined ? {} : { water: { blendDistance } }),
        waters: { water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } },
        playScene: { name: "Water", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: actors() },
      });
      // A metre past the river's rounded end (its half width beyond the last point), inside the lake: the blended surface
      // still ramps down from the river's height there; unblended, the lake's own surface is all there is.
      const heightPastRiverEnd = () => { runtime.tick(); return runtime.getPhysicsSync()!.water.sample({ x: 0, y: -2 * M, z: -5 * M }).height / M; };
      try {
        runtime.realizePlayWorld();
        runtime.start();
        const software = heightPastRiverEnd();
        await runtime.loadPhysics();
        const native = heightPastRiverEnd();
        for (const height of [software, native]) {
          if (blends) expect(height).toBeGreaterThan(0.05);
          else expect(height).toBeCloseTo(0, 6);
        }
      } finally { runtime.stop(); }
    },
  );
});
