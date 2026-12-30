import { afterEach, describe, expect, it } from "vitest";
import { identityTransform, UNITS_PER_METRE } from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createPhysicsBackend, createSoftwarePhysicsBackend, type PhysicsBackend } from "@haptic/physics";
import { MovementWorldSync } from "./movement";
import { PhysicsWorldSync } from "./physics-sync";

const dt = 1 / 60;
/** Worlds measure in centimetres; the scenes below are written in metres and read back in metres. */
const M = UNITS_PER_METRE;
/** Movement settings that are lengths, speeds or accelerations. */
const MOVEMENT_LENGTHS = ["radius", "height", "maxSpeed", "acceleration", "braking", "jumpSpeed", "maxFallSpeed", "groundSnapDistance"];
const inMetres = (settings: Record<string, unknown>) => Object.fromEntries(Object.entries(settings).map(([key, value]) =>
  [key, MOVEMENT_LENGTHS.includes(key) && typeof value === "number" ? value * M : value]));
const KINDS = ["software3d", "havok", "software2d", "rapier"] as const;
type Kind = (typeof KINDS)[number];
const NATIVE = ["havok", "rapier"] as const;

async function backendFor(kind: Kind, g: number): Promise<PhysicsBackend> {
  const gravity = { x: 0, y: -g * M, z: 0 };
  if (kind === "software3d") return createSoftwarePhysicsBackend("3d", gravity);
  if (kind === "software2d") return createSoftwarePhysicsBackend("2d", gravity);
  return createPhysicsBackend({ kind: kind === "havok" ? "3d" : "2d", gravity });
}

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** Movement and physics sharing one World, stepped as the runtime does: Movement is the step's `beforeStep` hook. */
async function scene(kind: Kind, g = 9.81) {
  const is3d = kind === "software3d" || kind === "havok";
  const world = new World({ seed: 1, dt, classRegistry: new ClassRegistry(),
    componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }),
  });
  const physics = new PhysicsWorldSync(await backendFor(kind, g));
  const events: string[] = [];
  let warnings = 0;
  const movement = new MovementWorldSync({ world, physics: () => physics, gravity: () => g * M, eligible: () => true,
    event: (_component, name) => { events.push(name); }, warn: () => { warnings++; } });
  cleanups.push(() => { movement.dispose(); physics.dispose(); });
  const box = (x: number, y: number, z: number) => is3d ? { kind: "box", halfExtents: { x, y, z } } : { kind: "box2d", halfExtents: { x, y } };
  const spawn = (guid: string, position: { x: number; y: number; z?: number }, components: Array<[string, Record<string, unknown>]>): Actor => {
    const actor = world.createActor({ classId: "Actor", guid, transform: identityTransform() });
    Object.assign(actor.transform.position, { x: position.x * M, y: position.y * M, z: (position.z ?? 0) * M });
    for (const [classId, variables] of components) actor.attachComponent(world.createComponent({ classId, guid: `${guid}:${classId}`, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  const solid = (guid: string, position: { x: number; y: number }, half: { x: number; y: number }) =>
    spawn(guid, position, [["RigidBodyComponent", { motionType: "static" }], ["ColliderComponent", { shape: box(half.x * M, half.y * M, 50 * M) }]]);
  solid("floor", { x: 0, y: -0.5 }, { x: 50, y: 0.5 });
  const hero = (guid: string, x: number, y: number, body: Record<string, unknown> | null, settings: Record<string, unknown> = {}, more: Array<[string, Record<string, unknown>]> = []) => {
    const actor = spawn(guid, { x, y }, [...(body ? [["RigidBodyComponent", body] as [string, Record<string, unknown>]] : []),
      ["MovementComponent", inMetres(settings)], ...more]);
    const motor = actor.components.find((component) => component.classId === "MovementComponent")!;
    const send = (name: string, args: Record<string, unknown> = {}) => movement.invoke(motor, name, args);
    const push = (x: number, y = 0) => send("setMovementInput", { direction: { x, y, z: 0 } });
    const at = () => ({ x: actor.transform.position.x / M, y: actor.transform.position.y / M, z: actor.transform.position.z / M });
    const velocity = () => { const v = motor.getVariable("velocity") as { x: number; y: number; z: number }; return { x: v.x / M, y: v.y / M, z: v.z / M }; };
    return { actor, motor, send, push, at, velocity, speed: () => (motor.getVariable("speed") as number) / M,
      grounded: () => motor.getVariable("isGrounded") as boolean };
  };
  const tick = (count = 1) => {
    for (let i = 0; i < count; i++) {
      movement.latchFrameInput();
      physics.step(dt, world, 0, g * M, () => movement.step(dt, physics));
    }
  };
  return { world, physics, movement, events, warnings: () => warnings, spawn, solid, hero, tick, is3d, backend: physics.getBackend() };
}

describe.each(KINDS)("Movement steering a dynamic Rigid Body on %s", (kind) => {
  it("falls under the Rigid Body's gravity onto the floor, runs to Max Speed, brakes and reports the landing", async () => {
    const { hero, tick, events } = await scene(kind);
    const walker = hero("hero", 0, 2, { motionType: "dynamic" });
    tick(90);
    expect(walker.at().y).toBeCloseTo(0.9, 1);
    expect(walker.grounded()).toBe(true);
    expect(events).toContain("onMovementLanded");

    walker.push(1);
    tick(60);
    expect(walker.speed()).toBeGreaterThan(4.8);
    expect(walker.speed()).toBeLessThanOrEqual(5.001);
    expect(walker.at().x).toBeGreaterThan(3);
    expect(walker.at().y).toBeCloseTo(0.9, 1);

    walker.push(0);
    tick(20);
    expect(walker.speed()).toBeLessThan(0.05);
  });

  it("jumps once from the ground, ignores a jump in the air, and lands again", async () => {
    const { hero, tick, events } = await scene(kind);
    const walker = hero("hero", 0, 0.95, { motionType: "dynamic" }, { jumpBufferTime: 0 });
    tick(30);
    expect(walker.grounded()).toBe(true);
    events.length = 0;
    walker.send("jumpMovement");
    tick();
    expect(walker.motor.getVariable("isInAir")).toBe(true);
    expect((walker.motor.getVariable("velocity") as { y: number }).y / M).toBeGreaterThan(5);
    walker.send("jumpMovement");
    tick(8);
    expect(walker.at().y).toBeGreaterThan(1.2);
    tick(100);
    expect(walker.at().y).toBeCloseTo(0.9, 1);
    expect(walker.grounded()).toBe(true);
    expect(events).toEqual(["onMovementJumped", "onMovementLeftGround", "onMovementLanded"]);
  });

  it.each([0, 0.1])("lands, then jumps from the ground, for a jump pressed as it comes down (Jump Buffer Time %s)", async (jumpBufferTime) => {
    const { hero, tick, events } = await scene(kind);
    const walker = hero("hero", 0, 2.5, { motionType: "dynamic" }, { jumpBufferTime });
    // Pressed on every step of the fall, as in the step that reaches the ground.
    for (let step = 0; step < 90 && !events.includes("onMovementJumped"); step++) { walker.send("jumpMovement"); tick(); }
    expect(events).toEqual(["onMovementLanded", "onMovementJumped", "onMovementLeftGround"]);
    expect(walker.velocity().y).toBeGreaterThan(5);
  });

  it("caps the fall at Max Fall Speed", async () => {
    const { hero, tick, backend } = await scene(kind);
    hero("hero", 0, 40, { motionType: "dynamic" }, { maxFallSpeed: 2 });
    tick(60);
    const fall = backend.getBodyVelocity("body:hero")!.linear.y / M;
    // The cap applies before each step, which then adds one step of gravity.
    expect(fall).toBeLessThan(-1.9);
    expect(fall).toBeGreaterThan(-2.2);
  });

  it("leaves gravity to the Rigid Body: its Gravity Scale applies and Movement's own does not", async () => {
    const { hero, tick } = await scene(kind);
    const falls = hero("falls", -5, 3, { motionType: "dynamic" }, { gravityScale: 0 });
    const floats = hero("floats", 5, 3, { motionType: "dynamic", gravityScale: 0 }, { gravityScale: 1 });
    tick(120);
    expect(falls.at().y).toBeCloseTo(0.9, 1);
    expect(floats.at().y).toBeCloseTo(3, 1);
  });

  it("is pushed by Add Impulse divided by the Rigid Body's mass, then brakes", async () => {
    const { hero, tick, physics, movement } = await scene(kind);
    const walker = hero("hero", 0, 0.95, { motionType: "dynamic", mass: 2 });
    tick(30);
    // Add Impulse reaches the body, not Movement's velocity, when Movement steers a dynamic body.
    expect(movement.addImpulse(walker.actor, { x: 10 * M, y: 0, z: 0 })).toBe(false);
    physics.addImpulse("hero", { x: 10 * M, y: 0, z: 0 });
    tick(2);
    expect(walker.speed()).toBeGreaterThan(4);
    tick(30);
    expect(walker.speed()).toBeLessThan(0.05);
    // v = 5 braking at 40: 5 * 5 / (2 * 40) = 0.31 m.
    expect(walker.at().x).toBeGreaterThan(0.2);
    expect(walker.at().x).toBeLessThan(0.5);
  });

  it("uses its own Collider instead of the capsule, and sizes the capsule from Radius and Height otherwise", async () => {
    const { hero, tick, is3d } = await scene(kind);
    const ball = hero("ball", -5, 3, { motionType: "dynamic" }, {}, [
      ["ColliderComponent", { shape: is3d ? { kind: "sphere", radius: 0.5 * M } : { kind: "circle", radius: 0.5 * M } }]]);
    const tall = hero("tall", 5, 4, { motionType: "dynamic" }, { height: 3 });
    tick(120);
    expect(ball.at().y).toBeCloseTo(0.5, 1);
    expect(tall.at().y).toBeCloseTo(1.5, 1);
  });
});

describe.each(["havok", "software3d"] as const)("Movement beside a Rigid Body that is not dynamic on %s", (kind) => {
  it("warns once and stays put beside a static Rigid Body", async () => {
    const { hero, tick, warnings } = await scene(kind);
    const walker = hero("hero", 0, 3, { motionType: "static" });
    walker.push(1);
    tick(30);
    expect(warnings()).toBe(1);
    expect(walker.at()).toEqual({ x: 0, y: 3, z: 0 });
  });
});

describe.each(KINDS)("Movement moving a kinematic capsule on %s", (kind) => {
  it("keeps the character controller beside a kinematic Rigid Body: its own gravity lands it on the floor", async () => {
    const { hero, tick, warnings } = await scene(kind);
    const walker = hero("hero", 0, 2, { motionType: "kinematic" });
    tick(90);
    expect(warnings()).toBe(0);
    expect(walker.at().y).toBeCloseTo(0.9, 1);
    expect(walker.grounded()).toBe(true);
  });

  it("gains velocity from Add Impulse, scaled by the kinematic Rigid Body's mass, and is still stopped by a wall", async () => {
    const launch = async (body: Record<string, unknown> | null, wall: boolean) => {
      const { hero, tick, solid, movement } = await scene(kind);
      if (wall) solid("wall", { x: 1.5, y: 2 }, { x: 0.5, y: 2 });
      const walker = hero("hero", 0, 0.95, body);
      tick(30);
      expect(movement.addImpulse(walker.actor, { x: 10 * M, y: 0, z: 0 })).toBe(true);
      tick(60);
      return walker.at().x;
    };
    // Speed 10 braking at 40 carries about 1.2 m; a mass of 4 leaves a quarter of the speed. Rapier's controller can
    // make no progress on one floor-contact frame, which stops a kinematic slide early (at 0.77 m here, as it stopped at
    // 1.04 m when worlds measured in metres), so the light launch only has to clear twice the heavy one's reach.
    expect(await launch(null, false)).toBeGreaterThan(0.6);
    const heavy = await launch({ motionType: "kinematic", mass: 4 }, false);
    expect(heavy).toBeGreaterThan(0.02);
    expect(heavy).toBeLessThan(0.3);
    // The wall face is at x = 1 and the capsule radius is 0.4.
    expect(await launch(null, true)).toBeLessThan(0.62);
  });

  it("lets a launch pad impulse leave the ground and fall back", async () => {
    const { hero, tick, movement, events } = await scene(kind);
    const walker = hero("hero", 0, 0.95, null);
    tick(30);
    events.length = 0;
    movement.addImpulse(walker.actor, { x: 0, y: 6 * M, z: 0 });
    tick(10);
    expect(walker.at().y).toBeGreaterThan(1.3);
    expect(walker.grounded()).toBe(false);
    tick(100);
    expect(walker.grounded()).toBe(true);
    expect(events).toEqual(["onMovementLeftGround", "onMovementLanded"]);
  });
});

describe.each(NATIVE)("A Rigid Body steered by Movement on %s", (kind) => {
  it("stays upright when hit off-centre", async () => {
    const { hero, spawn, tick, is3d, backend } = await scene(kind);
    const walker = hero("hero", 0, 0.95, { motionType: "dynamic" });
    tick(30);
    spawn("anvil", { x: 0.3, y: 4 }, [["RigidBodyComponent", { motionType: "dynamic", mass: 5 }],
      ["ColliderComponent", { shape: is3d ? { kind: "box", halfExtents: { x: 0.4 * M, y: 0.4 * M, z: 0.4 * M } } : { kind: "box2d", halfExtents: { x: 0.4 * M, y: 0.4 * M } } }]]);
    for (let i = 0; i < 60; i++) {
      tick();
      backend.addImpulseAtPoint("body:hero", { x: 2 * M, y: 0, z: 0 }, { x: 0, y: 1.6 * M, z: 0 });
    }
    const { x, y, z, w } = walker.actor.transform.rotation;
    expect([x, y, z]).toEqual([expect.closeTo(0, 5), expect.closeTo(0, 5), expect.closeTo(0, 5)]);
    expect(w).toBeCloseTo(1, 5);
  });

  it.each([0, 5, -5])("stands on the floor and jumps while it holds toward a wall that leans by %s degrees", async (degrees) => {
    const { hero, solid, tick, events } = await scene(kind);
    const wall = solid("wall", { x: 3.5, y: 2 }, { x: 0.5, y: 4 });
    const half = (degrees * Math.PI) / 360;
    Object.assign(wall.transform.rotation, { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
    const walker = hero("hero", 0, 0.95, { motionType: "dynamic" });
    tick(30);
    walker.push(1);
    tick(60);
    events.length = 0;
    for (let i = 0; i < 30; i++) { tick(); expect(walker.grounded()).toBe(true); }
    expect(events.filter((event) => event === "onMovementLeftGround" || event === "onMovementLanded")).toEqual([]);
    walker.send("jumpMovement");
    tick(20);
    expect(walker.at().y).toBeGreaterThan(1.8);
    expect(walker.grounded()).toBe(false);
  });

  it("frees the body to tumble once Movement is removed", async () => {
    const { hero, physics, world, backend, is3d } = await scene(kind);
    const walker = hero("hero", 0, 3, { motionType: "dynamic" }, {}, [
      ["ColliderComponent", { shape: is3d ? { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } } : { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } }]]);
    const spin = () => {
      backend.addImpulseAtPoint("body:hero", { x: 0, y: M, z: 0 }, { x: 0.4 * M, y: 3 * M, z: 0 });
      backend.step(dt);
      return Math.abs(backend.getBodyVelocity("body:hero")!.angular.z);
    };
    physics.syncFromWorld(world);
    expect(spin()).toBe(0);
    walker.motor.destroyed = true;
    physics.syncFromWorld(world);
    expect(spin()).toBeGreaterThan(0.1);
  });
});

describe("Ground detection on Havok", () => {
  it.each([[30, true], [70, false]] as const)("treats a %s degree slope as ground only within Max Slope Angle", async (degrees, ground) => {
    const { hero, spawn, tick } = await scene("havok");
    const half = (degrees * Math.PI) / 360;
    // High above the floor, so the body never reaches flat ground.
    const slope = spawn("slope", { x: 20, y: 10 }, [["RigidBodyComponent", { motionType: "static" }],
      ["ColliderComponent", { shape: { kind: "box", halfExtents: { x: 8 * M, y: 0.5 * M, z: 8 * M } } }]]);
    Object.assign(slope.transform.rotation, { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
    const walker = hero("hero", 20, 11.5, { motionType: "dynamic" });
    tick(90);
    expect(walker.grounded()).toBe(ground);
  });
});

describe.each(KINDS)("Free movement (zero gravity) on %s", (kind) => {
  it("steers a dynamic Rigid Body with Gravity Scale 0 along Y at full Acceleration, and brakes every axis", async () => {
    const { hero, tick, events } = await scene(kind);
    const flyer = hero("hero", 0, 3, { motionType: "dynamic", gravityScale: 0 }, { acceleration: 6 });
    tick(10);
    expect(flyer.at().y).toBeCloseTo(3, 3);
    flyer.push(0, 1);
    tick(30);
    // Acceleration 6 for 0.5 s, published a step late; Air Control (0.35) would leave about 1 m/s.
    expect(flyer.velocity().y).toBeGreaterThan(2.8);
    expect(flyer.velocity().y).toBeLessThan(3.01);
    expect(flyer.speed()).toBeCloseTo(flyer.velocity().y, 5);
    tick(60);
    expect(flyer.velocity().y).toBeGreaterThan(4.8);
    expect(flyer.speed()).toBeLessThanOrEqual(5.001);
    expect(flyer.at().y).toBeGreaterThan(8);
    expect(flyer.at().x).toBeCloseTo(0, 3);

    flyer.push(-1, -1);
    tick(120);
    // Input longer than 1 is normalised across X and Y.
    expect(flyer.velocity().x).toBeCloseTo(-5 / Math.SQRT2, 1);
    expect(flyer.velocity().y).toBeCloseTo(-5 / Math.SQRT2, 1);
    flyer.push(0, 0);
    tick(20);
    expect(flyer.speed()).toBeLessThan(0.05);
    expect(Math.abs(flyer.velocity().y)).toBeLessThan(0.05);
    expect(flyer.grounded()).toBe(false);
    expect(flyer.motor.getVariable("isInAir")).toBe(true);
    expect(events).toEqual(["onMovementStarted", "onMovementStopped"]);
  });

  it("moves its own capsule with Movement's Gravity Scale 0 in any direction, holds still without input, and is stopped by walls", async () => {
    const { hero, solid, tick } = await scene(kind);
    solid("wall", { x: 3, y: 5 }, { x: 0.5, y: 5 });
    const flyer = hero("hero", 0, 3, null, { gravityScale: 0, acceleration: 600, braking: 600 });
    tick(30);
    expect(flyer.at().y).toBeCloseTo(3, 3);
    flyer.push(0, -1);
    tick(12);
    expect(flyer.at().y).toBeCloseTo(2, 1);
    flyer.push(-1, 1);
    tick(24);
    expect(flyer.at().x).toBeCloseTo(-5 / Math.SQRT2 * 0.4, 1);
    expect(flyer.at().y).toBeCloseTo(2 + 5 / Math.SQRT2 * 0.4, 1);
    flyer.push(0, 0);
    tick(2);
    const still = flyer.at();
    tick(30);
    expect(flyer.at().y).toBeCloseTo(still.y, 3);
    // The wall's face is at x = 2.5 and the capsule radius 0.4; pressing into it slides along it in Y.
    flyer.push(1, 0);
    tick(60);
    expect(flyer.at().x).toBeLessThan(2.12);
    expect(flyer.at().x).toBeGreaterThan(1.9);
    const atWall = flyer.at();
    flyer.push(1, 1);
    tick(30);
    expect(flyer.at().x).toBeLessThan(2.12);
    expect(flyer.at().y).toBeGreaterThan(atWall.y + 1);
    expect(flyer.grounded()).toBe(false);
  });

  it.each([["a dynamic Rigid Body", { motionType: "dynamic" }, "RigidBodyComponent"], ["its own capsule", null, "MovementComponent"]] as const)(
    "leaves the ground once, drops Jump and never stands on the floor with %s", async (_case, body, owner) => {
      const { hero, tick, events } = await scene(kind);
      const flyer = hero("hero", 0, 0.95, body, { jumpBufferTime: 0.2 });
      tick(30);
      expect(flyer.grounded()).toBe(true);
      events.length = 0;
      // Gravity Scale 0 on whichever falls: the Rigid Body, or Movement's own capsule.
      flyer.actor.components.find((component) => component.classId === owner)!.setVariable("gravityScale", 0);
      tick();
      flyer.send("jumpMovement");
      tick(20);
      // Havok's capsule may settle out of the floor by a fraction of a centimetre on the first free step, which
      // reads as a one-step start and stop.
      expect(events.filter((name) => name !== "onMovementStarted" && name !== "onMovementStopped")).toEqual(["onMovementLeftGround"]);
      expect(flyer.at().y).toBeCloseTo(0.9, 1);
      expect(flyer.grounded()).toBe(false);
      expect(flyer.motor.getVariable("isInAir")).toBe(true);
    });

  it("switches on the next step when Gravity Scale changes at runtime: leaves the ground once, flies, then falls and lands", async () => {
    const { hero, tick, events } = await scene(kind);
    const walker = hero("hero", 0, 2, { motionType: "dynamic" });
    tick(90);
    expect(walker.grounded()).toBe(true);
    // Y input is ignored while gravity applies.
    walker.push(0, 1);
    tick(30);
    expect(walker.at().y).toBeCloseTo(0.9, 1);
    expect(walker.speed()).toBeLessThan(0.05);
    events.length = 0;
    const rigid = walker.actor.components.find((component) => component.classId === "RigidBodyComponent")!;
    rigid.setVariable("gravityScale", 0);
    tick(60);
    expect(walker.grounded()).toBe(false);
    expect(walker.at().y).toBeGreaterThan(2);
    walker.push(0, 0);
    rigid.setVariable("gravityScale", 1);
    tick(150);
    expect(walker.at().y).toBeCloseTo(0.9, 1);
    expect(walker.grounded()).toBe(true);
    expect(events).toEqual(["onMovementLeftGround", "onMovementStarted", "onMovementStopped", "onMovementLanded"]);
  });

  it("counts scene gravity 0 as free with Gravity Scale 1", async () => {
    const { hero, tick } = await scene(kind, 0);
    const body = hero("body", -5, 3, { motionType: "dynamic" }, { acceleration: 600 });
    const capsule = hero("capsule", 5, 3, null, { acceleration: 600 });
    body.push(0, 1);
    capsule.push(0, 1);
    tick(30);
    expect(body.at().y).toBeGreaterThan(5);
    expect(capsule.at().y).toBeGreaterThan(5);
  });

  if (kind === "havok" || kind === "rapier") {
    it("slides its own capsule along a surface steeper than Max Slope Angle instead of stopping at it", async () => {
      const { hero, spawn, tick, is3d } = await scene(kind);
      // Turned 60 degrees: the face toward the flyer leans back 60 degrees from upright, steeper than the 50 degree limit.
      const slope = spawn("slope", { x: 4, y: 3 }, [["RigidBodyComponent", { motionType: "static" }],
        ["ColliderComponent", { shape: is3d ? { kind: "box", halfExtents: { x: 2 * M, y: 2 * M, z: 2 * M } } : { kind: "box2d", halfExtents: { x: 2 * M, y: 2 * M } } }]]);
      Object.assign(slope.transform.rotation, { x: 0, y: 0, z: Math.sin(Math.PI / 6), w: Math.cos(Math.PI / 6) });
      const flyer = hero("hero", 0, 3, null, { gravityScale: 0, acceleration: 600 });
      flyer.push(1, 0);
      tick(60);
      expect(flyer.at().y).toBeGreaterThan(3.8);
    });
  }

  if (kind === "software3d" || kind === "havok") {
    it("steers Z beside Y in 3D", async () => {
      const { hero, tick } = await scene(kind);
      const flyer = hero("hero", 0, 3, { motionType: "dynamic", gravityScale: 0 }, { acceleration: 600 });
      flyer.send("setMovementInput", { direction: { x: 0, y: 0.6, z: 0.8 } });
      tick(30);
      expect(flyer.velocity()).toEqual({ x: expect.closeTo(0, 3), y: expect.closeTo(3, 2), z: expect.closeTo(4, 2) });
    });
  } else {
    it("converts a 2D axis to X and Y without gravity, and to X only with gravity", async () => {
      const { hero } = await scene(kind);
      const flyer = hero("flyer", 0, 3, { motionType: "dynamic", gravityScale: 0 }, { deadZone: 0.2 });
      const walker = hero("walker", 5, 3, { motionType: "dynamic" }, { deadZone: 0.2 });
      const convert = (who: typeof flyer, input: unknown) => who.send("convertMovementInput", { input }).direction;
      expect(convert(flyer, { x: 0.6, y: -0.8 })).toEqual({ x: expect.closeTo(0.6), y: expect.closeTo(-0.8), z: 0 });
      // (0.5 - 0.2) / (1 - 0.2) of the way along the stick's own direction.
      expect(convert(flyer, { x: 0, y: 0.5 })).toEqual({ x: 0, y: expect.closeTo(0.375), z: 0 });
      expect(convert(flyer, { x: 0.1, y: 0.1 })).toEqual({ x: 0, y: 0, z: 0 });
      expect(convert(flyer, 0.6)).toEqual({ x: expect.closeTo(0.5), y: 0, z: 0 });
      expect(convert(walker, { x: 0.6, y: -0.8 })).toEqual({ x: expect.closeTo(0.5), y: 0, z: 0 });
    });
  }
});
