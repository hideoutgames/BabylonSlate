import { describe, expect, it, vi } from "vitest";
import { Actor, ActorComponent, ClassRegistry, World } from "@haptic/object-model";
import { createDefaultWaterDefinition, eulerDegreesToQuaternion, normalizeWaterBody, UNITS_PER_METRE } from "@haptic/core";
import { composeActorWorldTransformsInto } from "./actor-world-transform";
import { WaterWorld } from "./water-world";

/** Water measures in world units (centimetres); the scenes below are written in metres. */
const M = UNITS_PER_METRE;

// Pass-through spies: count how often the worker normalizes water components and composes actor poses.
vi.mock("@haptic/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@haptic/core")>();
  return { ...core, normalizeWaterBody: vi.fn(core.normalizeWaterBody) };
});
vi.mock("./actor-world-transform", async (importOriginal) => {
  const transforms = await importOriginal<typeof import("./actor-world-transform")>();
  return { ...transforms, composeActorWorldTransformsInto: vi.fn(transforms.composeActorWorldTransformsInto) };
});

describe("Water world caching", () => {
  it("shares one evaluation between a tick's queries, sees same-tick edits and reuses unchanged components", () => {
    const normalize = vi.mocked(normalizeWaterBody), compose = vi.mocked(composeActorWorldTransformsInto);
    const lake = new Actor({ guid: "lake", classId: "Actor" });
    const component = new ActorComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 10 * M, length: 10 * M } });
    lake.attachComponent(component);
    const actors = [lake, new Actor({ guid: "bystander", classId: "Actor" })], tick = 1 / 60;
    const water = new WaterWorld();
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    normalize.mockClear(); compose.mockClear();
    const found = (time = 0, actorId: string | null = null) => water.query(actors, time, { x: 4 * M, y: -M, z: 0 }, actorId).found;
    expect(found()).toBe(true);
    // Further queries in the tick, including ones filtered to the lake, reuse that evaluation while nothing they
    // depend on changes.
    actors[1]!.transform.position.x = 50 * M;
    for (let i = 0; i < 5; i++) expect(found(0, i % 2 ? "lake" : null)).toBe(true);
    expect([normalize.mock.calls.length, compose.mock.calls.length]).toEqual([1, 1]);
    // A script edit to the water in the same tick still applies to the next query.
    component.setVariable("width", 4 * M);
    expect(found()).toBe(false);
    expect([normalize.mock.calls.length, compose.mock.calls.length]).toEqual([2, 2]);
    lake.transform.position.x = 3 * M;
    expect(found()).toBe(true);
    // Later ticks evaluate again but keep the normalized body while its variables are unchanged, and the physics
    // step's own evaluation shares it.
    for (let i = 1; i < 6; i++) found(i * tick);
    water.update(actors, 6 * tick);
    expect(water.sample({ x: 4 * M, y: -M, z: 0 }).found).toBe(true);
    expect(normalize).toHaveBeenCalledTimes(2);
    expect(compose.mock.calls.length).toBeGreaterThan(6);
  });

  it("places a water body under a Spring Arm at the arm's socket", () => {
    const lake = new Actor({ guid: "lake", classId: "Actor" });
    lake.attachComponent(new ActorComponent({ guid: "arm", classId: "SpringArmComponent", variables: { armLength: 30 * M } }));
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", parentId: "arm", variables: { assetGuid: "water", width: 10 * M, length: 10 * M } }));
    const water = new WaterWorld();
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    expect([-30 * M, 0].map((z) => water.query([lake], 0, { x: 0, y: -M, z }).found)).toEqual([true, false]);
  });

  it("carries queries from one Water Style's waves to the next through flat water, and leaves an asset's own waves alone", () => {
    const sea = new Actor({ guid: "sea", classId: "Actor" }), own = new Actor({ guid: "own", classId: "Actor" });
    sea.attachComponent(new ActorComponent({ classId: "GlobalWaterVolumeComponent", variables: { assetGuid: "default" } }));
    own.attachComponent(new ActorComponent({ classId: "GlobalWaterVolumeComponent", variables: { assetGuid: "own" } }));
    const water = new WaterWorld(), asset = createDefaultWaterDefinition();
    water.setBlendDistance(0);
    water.setContent({ default: asset, own: { ...asset, waveHeight: 5, waveLength: 9 * M, swellHeight: 20, swellLength: 50 * M } });
    /** The largest height the water reaches over a few places at one time. */
    const reach = (time: number, id: string) => Math.max(...Array.from({ length: 24 }, (_, i) => Math.abs(water.query([sea, own], time, { x: i * 7 * M, y: 0, z: i * 3 * M }, id).height)));
    const calm = reach(10, "sea"), kept = reach(10, "own");
    water.setStyling({ style: "storm", styleWaves: true }, 10);
    expect(reach(10, "sea")).toBeCloseTo(calm, 6);
    expect(reach(11.2, "sea")).toBeCloseTo(0, 6);
    expect(reach(13, "sea")).toBeGreaterThan(calm * 1.5);
    water.setStyling({ style: "brightDay", styleWaves: true });
    expect(reach(10, "sea")).toBeCloseTo(calm, 6);
    expect(reach(10, "own")).toBeCloseTo(kept, 6);
  });

  it("samples the pose of the last evaluation until the next one picks up a rotated water", () => {
    const lake = new Actor({ guid: "lake", classId: "Actor" });
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 10 * M, length: 2 * M } }));
    const actors = [lake], water = new WaterWorld(), point = { x: 4 * M, y: -M, z: 0 };
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    water.update(actors, 0);
    expect(water.sample(point).found).toBe(true);
    // Turned a quarter, the long lake no longer reaches x = 4; the step keeps sampling what it evaluated.
    const [x, y, z, w] = eulerDegreesToQuaternion([0, 90, 0]);
    Object.assign(lake.transform.rotation, { x, y, z, w });
    expect(water.sample(point).found).toBe(true);
    water.update(actors, 1 / 60);
    expect(water.sample(point).found).toBe(false);
    expect(water.sample({ x: 0, y: -M, z: 4 * M }).found).toBe(true);
  });

  it("follows water attached to and destroyed in the world it is bound to", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const water = new WaterWorld((actors) => actors === world.getActors() ? world : null);
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    const point = { x: 4 * M, y: -M, z: 0 };
    const lake = world.spawnActorNow(new Actor({ guid: "lake", classId: "Actor" }));
    const evaluate = (time: number) => { water.update(world.getActors(), time); return water.sample(point).found; };
    expect(evaluate(0)).toBe(false);
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 10 * M, length: 10 * M } }));
    expect(evaluate(1 / 60)).toBe(true);
    world.destroyActor("lake");
    world.flushPending();
    expect(evaluate(2 / 60)).toBe(false);
  });

  it("places a parented water through the world's guid registry without indexing its other actors", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const water = new WaterWorld((actors) => actors === world.getActors() ? world : null);
    water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    let guidReads = 0;
    for (let index = 0; index < 20; index++) {
      const bystander = world.spawnActorNow(new Actor({ guid: `bystander-${index}`, classId: "Actor" }));
      Object.defineProperty(bystander, "guid", { get: () => (guidReads++, `bystander-${index}`) });
    }
    const carrier = new Actor({ guid: "carrier", classId: "Actor" });
    carrier.transform.position.x = 20 * M;
    world.spawnActorNow(carrier);
    const lake = world.spawnActorNow(new Actor({ guid: "lake", classId: "Actor", variables: { parentId: "carrier" } }));
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 10 * M, length: 10 * M } }));
    guidReads = 0;
    const actors = world.getActors();
    water.update(actors, 0);
    // The lake sits under its carrier, found through the chain, by the step and by a query alike.
    expect(water.sample({ x: 24 * M, y: -M, z: 0 }).found).toBe(true);
    expect(water.sample({ x: 4 * M, y: -M, z: 0 }).found).toBe(false);
    expect(water.query(actors, 0, { x: 24 * M, y: -M, z: 0 }).found).toBe(true);
    expect(water.query(actors, 0, { x: 4 * M, y: -M, z: 0 }).found).toBe(false);
    expect(guidReads).toBe(0);
  });
});
