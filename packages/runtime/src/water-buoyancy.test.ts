import { describe, expect, it } from "vitest";
import { createDefaultWaterDefinition, identityTransform, UNITS_PER_METRE } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

/** Worlds measure in centimetres; lengths below are written in metres. Volumes stay cubic metres (density is kg/m³). */
const M = UNITS_PER_METRE;

// Each case steps a physics world against the full wave spectrum for seconds of simulated time: under coverage
// instrumentation that outlasts the default 5 s.
describe("Water buoyancy with native collision response", { timeout: 30_000 }, () => {
  it("uses explicit cubic metres for carrying capacity, live edits and scale", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    sync.water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    const sea = world.createActor({ classId: "Actor", guid: "sea" });
    sea.attachComponent(world.createComponent({ classId: "WaterOceanComponent", variables: { assetGuid: "water" } }));
    world.spawnActorNow(sea);
    const float = world.createActor({ classId: "Actor", guid: "float" });
    const buoyancy = world.createComponent({ classId: "WaterBuoyancyComponent", variables: { volume: 0.002, drag: 8 } });
    float.attachComponent(buoyancy);
    world.spawnActorNow(float);
    let tick = 0;
    const step = (count: number) => { for (let i = 0; i < count; i++) sync.step(1 / 60, world, tick++ / 60); };
    try {
      step(300);
      expect(Math.abs(float.transform.position.y / M)).toBeLessThan(0.025);
      buoyancy.setVariable("volume", 0.004);
      step(420);
      expect(Math.abs(float.transform.position.y / M - 0.25)).toBeLessThan(0.025);
      float.transform.scale.x = 2;
      step(420);
      expect(Math.abs(float.transform.position.y / M - 0.375)).toBeLessThan(0.025);
      // The scaled hull now displaces at most 0.5 kg of water: it cannot carry 1 kg.
      buoyancy.setVariable("volume", 0.00025);
      step(180);
      expect(float.transform.position.y / M).toBeLessThan(-1.5);
    } finally { sync.dispose(); }
  });

  it.each([
    { gravityScale: 0.5, rests: [-0.03, 0.03] }, { gravityScale: 2, rests: [-0.03, 0.03] },
    // Weightless, it has no weight to carry: it stays where it is, a quarter submerged.
    { gravityScale: 0, rests: [0.24, 0.26] },
  ])("floats a body of automatic Volume half submerged at Gravity Scale $gravityScale", async ({ gravityScale, rests }) => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    sync.water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    const sea = world.createActor({ classId: "Actor", guid: "sea" });
    sea.attachComponent(world.createComponent({ classId: "WaterOceanComponent", variables: { assetGuid: "water" } }));
    world.spawnActorNow(sea);
    const float = world.createActor({ classId: "Actor", guid: "float", transform: { ...identityTransform(), position: { x: 0, y: 0.25 * M, z: 0 } } });
    float.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { mass: 10, gravityScale } }));
    float.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } } } }));
    float.attachComponent(world.createComponent({ classId: "WaterBuoyancyComponent" }));
    world.spawnActorNow(float);
    try {
      for (let i = 0; i < 600; i++) sync.step(1 / 60, world, i / 60);
      expect(float.transform.position.y / M).toBeGreaterThan(rests[0]!);
      expect(float.transform.position.y / M).toBeLessThan(rests[1]!);
    } finally { sync.dispose(); }
  });

  it.each([{ dt: 1 / 60, tilt: 0 }, { dt: 1 / 30, tilt: 0 }, { dt: 1 / 60, tilt: Math.PI / 12 }])("keeps a light body stable entering water with a large explicit volume ($dt, $tilt)", async ({ dt, tilt }) => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    sync.water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    const sea = world.createActor({ classId: "Actor", guid: "sea" });
    sea.attachComponent(world.createComponent({ classId: "WaterOceanComponent", variables: { assetGuid: "water" } }));
    world.spawnActorNow(sea);
    const float = world.createActor({ classId: "Actor", guid: "float", transform: { ...identityTransform(), position: { x: 0, y: 2 * M, z: 0 }, rotation: { x: 0, y: 0, z: Math.sin(tilt / 2), w: Math.cos(tilt / 2) } } });
    float.attachComponent(world.createComponent({ classId: "WaterBuoyancyComponent", variables: { volume: 1 } }));
    world.spawnActorNow(float);
    const settled: number[] = [];
    let entered = false, maximumAfterEntry = -Infinity;
    try {
      for (let i = 0; i < Math.round(12 / dt); i++) {
        sync.step(dt, world, i * dt);
        const y = float.transform.position.y / M;
        entered ||= y < 0.5;
        if (entered) maximumAfterEntry = Math.max(maximumAfterEntry, y);
        if (i * dt > 10) settled.push(y);
      }
      expect(entered).toBe(true);
      expect(maximumAfterEntry).toBeLessThan(1);
      // A 1 kg body displaces 0.001 m³: only the bottom millimetre stays submerged.
      expect(Math.min(...settled)).toBeGreaterThan(0.48);
      expect(Math.max(...settled)).toBeLessThan(0.52);
      expect(Math.abs(float.transform.rotation.z)).toBeLessThan(0.05);
    } finally { sync.dispose(); }
  });

  it("creates a collidable body from buoyancy alone and follows moving waves", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    const sea = world.createActor({ classId: "Actor", guid: "sea" });
    sea.attachComponent(world.createComponent({ classId: "WaterOceanComponent" }));
    world.spawnActorNow(sea);
    const boat = world.createActor({ classId: "Actor", guid: "float" });
    boat.attachComponent(world.createComponent({ classId: "WaterBuoyancyComponent", variables: { drag: 8 } }));
    world.spawnActorNow(boat);
    const heights: number[] = [], sway: number[] = [];
    // Default waves head 25° from +X. The sea comes in sets (wave groups), so watch six seconds after settling: long
    // enough that a lull between sets cannot stand in for the whole sea.
    const along = { x: Math.cos(25 * Math.PI / 180), z: Math.sin(25 * Math.PI / 180) };
    try {
      for (let i = 0; i < 540; i++) {
        sync.step(1 / 60, world, i / 60);
        if (i <= 180) continue;
        heights.push(boat.transform.position.y / M);
        sway.push((boat.transform.position.x * along.x + boat.transform.position.z * along.z) / M);
      }
      expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.2);
      // Drag follows the waves' orbital motion: the hull rocks along Wave Direction (by about 0.18 m over these six
      // seconds at the defaults; the deeper wave groups set how big the passing waves are at the hull).
      expect(Math.max(...sway) - Math.min(...sway)).toBeGreaterThan(0.12);
      const p = boat.transform.position;
      expect(sync.lineTrace({ ...p, y: p.y + 3 * M }, { ...p, y: p.y - 3 * M }).actorId).toBe("float");
      expect(Math.abs(p.y / M)).toBeLessThan(0.6);
    } finally { sync.dispose(); }
  });
  it.each([{ drag: 2.5 }, { drag: 20 }])("rocks a hull in place for a minute instead of drifting with the waves (drag $drag)", async ({ drag }) => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    // Default water: the Realistic spectrum sea (Steepness 0.5), its wind sea heading 25° from +X.
    const sea = world.createActor({ classId: "Actor", guid: "sea" });
    sea.attachComponent(world.createComponent({ classId: "WaterOceanComponent" }));
    world.spawnActorNow(sea);
    const boat = world.createActor({ classId: "Actor", guid: "float" });
    boat.attachComponent(world.createComponent({ classId: "WaterBuoyancyComponent", variables: { drag } }));
    world.spawnActorNow(boat);
    const along = { x: Math.cos(25 * Math.PI / 180), z: Math.sin(25 * Math.PI / 180) };
    const early: number[] = [], late: number[] = [];
    try {
      for (let i = 0; i < 65 * 60; i++) {
        sync.step(1 / 60, world, i / 60);
        const position = (boat.transform.position.x * along.x + boat.transform.position.z * along.z) / M;
        if (i >= 5 * 60 && i < 15 * 60) early.push(position);
        if (i >= 55 * 60) late.push(position);
      }
      const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
      expect(Math.max(...late) - Math.min(...late)).toBeGreaterThan(0.2);
      // A fixed-point drift correction with drag weighted by instantaneous submersion moved this hull 3.4 m upwind
      // (drag 2.5) and 4.2 m downwind (drag 20) between these windows, 50 s apart.
      expect(Math.abs(mean(late) - mean(early))).toBeLessThan(0.5);
    } finally { sync.dispose(); }
  });
  it.each([{ blend: 8, steepest: 0.25 }, { blend: 0, steepest: Infinity }])("rides a river's current into a lake across the seam (Water Blend Distance $blend)", async ({ blend, steepest }) => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    sync.water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    sync.water.setBlendDistance(blend * M);
    const lake = world.createActor({ classId: "Actor", guid: "lake" });
    lake.attachComponent(world.createComponent({ classId: "WaterLakeComponent", variables: { assetGuid: "water", width: 40 * M, length: 40 * M } }));
    world.spawnActorNow(lake);
    // The river ends 10 m inside the lake with its water 0.3 m above the lake's.
    const river = world.createActor({ classId: "Actor", guid: "river", transform: { ...identityTransform(), position: { x: 0, y: 0.3 * M, z: 0 } } });
    river.attachComponent(world.createComponent({ classId: "WaterRiverComponent", variables: { assetGuid: "water", width: 8 * M, flowSpeed: 2 * M, points: [[0, 0, -70 * M], [0, 0, -10 * M]] } }));
    world.spawnActorNow(river);
    const float = world.createActor({ classId: "Actor", guid: "float", transform: { ...identityTransform(), position: { x: 0, y: 0.3 * M, z: -50 * M } } });
    float.attachComponent(world.createComponent({ classId: "WaterBuoyancyComponent", variables: { volume: 0.004, drag: 6 } }));
    world.spawnActorNow(float);
    let previous = float.transform.position.y / M, fastest = 0;
    try {
      for (let i = 0; i < 30 * 60; i++) {
        sync.step(1 / 60, world, i / 60);
        const y = float.transform.position.y / M;
        if (i > 120) fastest = Math.max(fastest, Math.abs(y - previous) * 60);
        previous = y;
      }
      // The current carries it out of the river and into the lake; with blending its height follows a smooth ramp.
      expect(float.transform.position.z / M).toBeGreaterThan(-8);
      expect(Math.abs(float.transform.position.y / M - 0.25)).toBeLessThan(0.05);
      if (Number.isFinite(steepest)) expect(fastest).toBeLessThan(steepest);
      else expect(fastest).toBeGreaterThan(0.5);
    } finally { sync.dispose(); }
  }, 30_000);
  it("floats a body, dips under a falling rigid body, and retains its added load", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const sync = new PhysicsWorldSync(backend);
    sync.water.setContent({ water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } });
    const sea = world.createActor({ classId: "Actor", guid: "sea" });
    sea.attachComponent(world.createComponent({ classId: "WaterOceanComponent", variables: { assetGuid: "water" } }));
    world.spawnActorNow(sea);
    const boat = world.createActor({ classId: "Actor", guid: "boat" });
    boat.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { mass: 10, angularDamping: 1 } }));
    boat.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 2 * M, y: 0.5 * M, z: 2 * M } }, friction: 0.8 } }));
    boat.attachComponent(world.createComponent({ classId: "WaterBuoyancyComponent", variables: { width: 3 * M, length: 3 * M, height: M, drag: 5 } }));
    world.spawnActorNow(boat);
    let tick = 0;
    const step = (count: number) => { for (let i = 0; i < count; i++) sync.step(1 / 60, world, tick++ / 60); };
    try {
      step(300);
      const unloaded = boat.transform.position.y / M;
      expect(Math.abs(unloaded)).toBeLessThan(0.06);
      const cargo = world.createActor({ classId: "Actor", guid: "cargo", transform: { ...identityTransform(), position: { x: 0.5 * M, y: 4 * M, z: 0 } } });
      cargo.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { mass: 3 } }));
      cargo.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 0.4 * M, y: 0.4 * M, z: 0.4 * M } }, friction: 0.8 } }));
      world.spawnActorNow(cargo);
      let minimum = unloaded;
      for (let i = 0; i < 180; i++) { step(1); minimum = Math.min(minimum, boat.transform.position.y / M); }
      expect(minimum).toBeLessThan(unloaded - 0.1);
      step(420);
      expect(boat.transform.position.y / M).toBeLessThan(unloaded - 0.08);
      expect(boat.transform.position.y / M).toBeGreaterThan(-0.4);
      expect(cargo.transform.position.y / M).toBeGreaterThan(boat.transform.position.y / M + 0.65);
      expect(Math.abs(boat.transform.rotation.z)).toBeGreaterThan(0.001);
    } finally { backend.dispose(); }
  });
});
