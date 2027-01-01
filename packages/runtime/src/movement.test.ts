import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, DEFAULT_MOVEMENT_PROPERTIES, UNITS_PER_METRE, type MovementProperties, type SerializedActor } from "@haptic/core";

/** Worlds measure in centimetres; lengths and speeds below are written in metres and scaled. */
const M = UNITS_PER_METRE;
import { ClassRegistry, World } from "@haptic/object-model";
import { createSoftwarePhysicsBackend, type Vec3 } from "@haptic/physics";
import { createInProcessRuntime } from "./driver";
import { MovementWorldSync } from "./movement";
import { PhysicsWorldSync } from "./physics-sync";
import type { CompiledScript } from "./script-host";

const events = ["onMovementStarted", "onMovementStopped", "onMovementJumped", "onMovementLeftGround", "onMovementLanded"];
const controlScript: CompiledScript = {
  assetGuid: "hero-script", classId: "Hero", parentClassId: "Actor", anchors: [],
  source: `
    export function control(ctx) {
      const component = ctx.getComponentById(ctx.self, "motor");
      const result = ctx.callComponentFunction(component, ctx.args.method, ctx.args.values || {});
      ctx.$setVariable("result", result);
    }
    ${events.map((name) => `export function ${name}(ctx) {
      ctx.$setVariable("events", [...(ctx.$getVariable("events") || []), { name: "${name}", ...ctx.args }]);
    }`).join("\n")}
    export function unrelated(ctx) { ctx.$setVariable("wrongComponentEvent", true); }
  `,
  entryPoints: [
    { name: "control", event: "control", isAsync: false },
    ...events.map((name) => ({ name, event: name, isAsync: false, componentId: "motor" })),
    { name: "unrelated", event: "onMovementStarted", isAsync: false, componentId: "different-motor" },
  ],
};

it.each([[true, ["onMovementStarted"]], [false, []]])("tells physics a step ran scripts only when one hears its events: %s", (heard, sent) => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
    componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }) });
  const physics = new PhysicsWorldSync(createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }));
  const seen: string[] = [], scripted: boolean[] = [];
  const movement = new MovementWorldSync({ world, physics: () => physics, gravity: () => 0, eligible: () => true,
    event: (_component, name) => { seen.push(name); }, hears: () => heard, warn: () => {} });
  try {
    const actor = world.createActor({ classId: "Actor", guid: "walker" });
    const motor = world.createComponent({ classId: "MovementComponent", variables: { gravityScale: 0 } });
    actor.attachComponent(motor);
    world.spawnActorNow(actor);
    movement.invoke(motor, "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    for (let tick = 0; tick < 2; tick++) physics.step(1 / 60, world, 0, 0, () => {
      movement.latchFrameInput();
      scripted.push(movement.step(1 / 60, physics));
      return scripted.at(-1);
    });
    expect(seen).toEqual(sent);
    expect(scripted).toEqual([heard, false]);
    expect(motor.getVariable("isMoving")).toBe(true);
  } finally { movement.dispose(); physics.dispose(); }
});

it("advances registered motors without traversing unrelated actors, including a recreated actor", () => {
  class PreparedWorld extends World {
    enumerationAllowed = true;
    override getActors() {
      if (!this.enumerationAllowed) throw new Error("Movement must use its registered actors during the motor phase");
      return super.getActors();
    }
  }
  const world = new PreparedWorld({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
    componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }),
  });
  const physics = new PhysicsWorldSync(createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }));
  const movement = new MovementWorldSync({ world, physics: () => physics, gravity: () => 0,
    eligible: () => true, event: () => {}, warn: () => {},
  });
  const tick = () => physics.step(1 / 60, world, 0, 0, () => {
    world.enumerationAllowed = false;
    try { movement.latchFrameInput(); movement.step(1 / 60, physics); }
    finally { world.enumerationAllowed = true; }
  });
  const addMotorActor = () => {
    const actor = world.createActor({ classId: "Actor", guid: "moving" });
    const component = world.createComponent({ classId: "MovementComponent",
      variables: { gravityScale: 0, acceleration: 600 * M, airControl: 1 },
    });
    actor.attachComponent(component);
    world.spawnActorNow(actor);
    return { actor, component };
  };
  try {
    for (let i = 0; i < 64; i++) world.spawnActorNow(world.createActor({ classId: "Actor", guid: `scenery-${i}` }));
    tick();
    const original = addMotorActor();
    movement.invoke(original.component, "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    tick();
    expect(original.actor.transform.position.x).toBeCloseTo(5 / 60 * M);
    world.destroyActorInstance(original.actor);
    world.flushPending();
    const replacement = addMotorActor();
    tick();
    expect(original.actor.transform.position.x).toBeCloseTo(5 / 60 * M);
    expect(replacement.actor.transform.position.x).toBe(0);
    movement.invoke(replacement.component, "setMovementInput", { direction: { x: -1, y: 0, z: 0 } });
    tick();
    expect(replacement.actor.transform.position.x).toBeCloseTo(-5 / 60 * M);
  } finally { movement.dispose(); physics.dispose(); }
});

it("reports the motor steps whose transition events ran scripts, so physics readback recomposes after them", () => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
    componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }),
  });
  const physics = new PhysicsWorldSync(createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }));
  const events: string[] = [];
  const movement = new MovementWorldSync({ world, physics: () => physics, gravity: () => 0,
    eligible: () => true, event: (_component, name) => { events.push(name); }, warn: () => {},
  });
  const reported: boolean[] = [];
  const tick = () => physics.step(1 / 60, world, 0, 0, () => {
    movement.latchFrameInput();
    const scripted = movement.step(1 / 60, physics);
    reported.push(scripted);
    return scripted;
  });
  const actor = world.createActor({ classId: "Actor", guid: "moving" });
  const component = world.createComponent({ classId: "MovementComponent", variables: { gravityScale: 0 } });
  actor.attachComponent(component);
  world.spawnActorNow(actor);
  try {
    tick();
    movement.invoke(component, "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    tick();
    tick();
    expect({ reported, events }).toEqual({ reported: [false, true, false], events: ["onMovementStarted"] });
  } finally { movement.dispose(); physics.dispose(); }
});

describe("the Movement component that moves an actor", () => {
  /** A stub in place of physics, which rejects duplicate motors: each solved move names its motor by its `maxSpeed` setting. */
  function motorWorld() {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }),
    });
    const moved: number[] = [];
    const physics = {
      getBackend: () => ({ kind: "3d" }),
      isActorBodySuppressed: () => false,
      expectWalker: () => {},
      lookAhead: () => {},
      movementDrive: () => ({ dynamic: false, mass: 1 }),
      moveMovement: (_actor: unknown, translation: Vec3, dt: number, props: MovementProperties) => {
        moved.push(props.maxSpeed);
        return { position: { x: 0, y: 0, z: 0 }, velocity: { x: translation.x / dt, y: 0, z: 0 }, grounded: true };
      },
    } as unknown as PhysicsWorldSync;
    const movement = new MovementWorldSync({ world, physics: () => physics, gravity: () => 0,
      eligible: () => true, event: () => {}, warn: () => {},
    });
    const actor = world.createActor({ classId: "Actor", guid: "moving" });
    const motor = (maxSpeed: number) => world.createComponent({ classId: "MovementComponent", variables: { maxSpeed } });
    const step = () => {
      moved.length = 0;
      movement.latchFrameInput();
      movement.step(1 / 60, physics);
      return [...moved];
    };
    return { world, actor, motor, step };
  }

  it("moves with the first live one only: motors attached later wait, and destroying the first hands motion on", () => {
    const { world, actor, motor, step } = motorWorld();
    const first = motor(1);
    actor.attachComponent(first);
    world.spawnActorNow(actor);
    expect(step()).toEqual([1]);
    actor.attachComponent(motor(2));
    expect(step()).toEqual([1]);
    actor.attachComponent(motor(3));
    expect(step()).toEqual([1]);
    // A direct flag write: no structural change tells the motors about it.
    first.destroyed = true;
    expect(step()).toEqual([2]);
    expect(step()).toEqual([2]);
  });

  it("moves by root motion's velocity for the frame it was given in place of its input, then steers again", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }),
    });
    const translations: Vec3[] = [];
    let motor: ReturnType<typeof world.createComponent> | null = null;
    const physics = {
      getBackend: () => ({ kind: "3d" }),
      isActorBodySuppressed: () => false,
      expectWalker: () => {},
      lookAhead: () => {},
      movementDrive: () => (motor ? { component: motor, dynamic: false, mass: 1 } : undefined),
      moveMovement: (_actor: unknown, translation: Vec3, dt: number) => {
        translations.push(translation);
        return { position: { x: 0, y: 0, z: 0 }, velocity: { x: translation.x / dt, y: 0, z: translation.z / dt }, grounded: true };
      },
    } as unknown as PhysicsWorldSync;
    const movement = new MovementWorldSync({ world, physics: () => physics, gravity: () => 0, eligible: () => true, event: () => {}, warn: () => {} });
    const actor = world.createActor({ classId: "Actor", guid: "rooted" });
    expect(movement.applyRootMotion(actor, { x: 1, z: 2 })).toBe(false);
    motor = world.createComponent({ classId: "MovementComponent", variables: { braking: 0 } });
    actor.attachComponent(motor);
    world.spawnActorNow(actor);
    expect(movement.applyRootMotion(actor, { x: 1.2, z: -0.6 })).toBe(true);
    movement.latchFrameInput();
    movement.step(1 / 60, physics);
    expect(translations[0]!.x).toBeCloseTo(1.2 / 60, 9);
    expect(translations[0]!.z).toBeCloseTo(-0.6 / 60, 9);
    // Without Braking, the speed root motion left carries on until something steers it.
    movement.latchFrameInput();
    movement.step(1 / 60, physics);
    expect(translations[1]!.x).toBeCloseTo(1.2 / 60, 9);
  });

  it("ranks them by their current order once an in-place edit of the component list marks the structure changed", () => {
    const { world, actor, motor, step } = motorWorld();
    actor.attachComponent(motor(1));
    actor.attachComponent(motor(2));
    world.spawnActorNow(actor);
    expect(step()).toEqual([1]);
    actor.components.reverse();
    world.markStructureChanged();
    expect(step()).toEqual([2]);
  });
});

async function setup(kind: "3d" | "2d", properties: Record<string, unknown> = {}, floor = false) {
  const actors: SerializedActor[] = [createActor("hero", "Hero", {
    classId: "Hero", transform: { position: [0, (floor ? 0.9 : 3) * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: "motor", classId: "MovementComponent", properties }],
  })];
  if (floor) actors.push(createActor("floor", "Floor", {
    transform: { position: [0, -0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: "collider", classId: "ColliderComponent", properties: { shape: kind === "3d"
        ? { kind: "box", halfExtents: { x: 100 * M, y: 0.5 * M, z: 100 * M } }
        : { kind: "box2d", halfExtents: { x: 100 * M, y: 0.5 * M } } } },
    ],
  }));
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    physicsWorld: kind, playScene: { name: "Movement", viewportMode: kind,
      settings: { ...createDefaultSceneSettings(), physicsWorld: kind }, actors, folders: [] } });
  await runtime.loadScripts([controlScript]);
  runtime.realizePlayWorld(); runtime.start();
  const actor = runtime.getWorld().findActor("hero")!;
  const motor = actor.components.find((component) => component.guid === "motor")!;
  const call = (method: string, values: Record<string, unknown> = {}) => runtime.invokeScriptEvent("Hero", "control", actor, { method, values });
  const tick = (count = 1) => { for (let i = 0; i < count; i++) runtime.tick(); };
  return { runtime, actor, motor, call, tick };
}

describe("Movement through the shared Play/player runtime", () => {
  it.each(["3d", "2d"] as const)("clamps combined input, ignores its Y with gravity, and brakes after release in %s, with component-bound transitions", async (kind) => {
    const { runtime, actor, motor, call, tick } = await setup(kind, { acceleration: 600 * M, braking: 600 * M }, true);
    try {
      tick(3);
      call("setMovementInput", { direction: { x: 1, y: 20, z: 1 } });
      tick(60);
      expect(motor.getVariable("speed")).toBeCloseTo(5 * M);
      expect(actor.transform.position.y).toBeCloseTo(0.9 * M, -1);
      if (kind === "3d") {
        expect(actor.transform.position.x).toBeCloseTo(5 / Math.sqrt(2) * M);
        expect(actor.transform.position.z).toBeCloseTo(5 / Math.sqrt(2) * M);
      } else {
        expect(actor.transform.position.x).toBeCloseTo(5 * M);
        expect(actor.transform.position.z).toBe(0);
      }
      call("setMovementInput", { direction: { x: 0, y: 0, z: 0 } });
      tick(3);
      expect(motor.getVariable("speed")).toBe(0);
      expect((actor.getVariable("events") as Array<{ name: string }>).map((event) => event.name))
        .toEqual(["onMovementLanded", "onMovementStarted", "onMovementStopped"]);
      expect(actor.getVariable("wrongComponentEvent")).toBeUndefined();
    } finally { runtime.stop(); }
  });

  it("converts stick strength, dead zone and heading without moving until the graph applies it", async () => {
    const { runtime, actor, call, tick } = await setup("3d", { gravityScale: 0, deadZone: 0.2, inputScale: 0.5, inputYaw: 30 });
    try {
      call("convertMovementInput", { input: { x: 0, y: 0.6 }, yaw: 60 });
      const result = actor.getVariable("result") as { direction: { x: number; y: number; z: number } };
      expect(result.direction.x).toBeCloseTo(0.25);
      expect(result.direction.y).toBe(0);
      expect(result.direction.z).toBeCloseTo(0);
      tick(2);
      expect(actor.transform.position.x).toBe(0);
      call("convertMovementInput", { input: { x: 0.1, y: 0.1 } });
      expect(actor.getVariable("result")).toEqual({ direction: { x: 0, y: 0, z: 0 } });
      actor.transform.rotation = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
      actor.components[0]!.setVariable("inputSpace", " Actor ");
      call("convertMovementInput", { input: { x: 0, y: 1 }, yaw: -30 });
      expect((actor.getVariable("result") as typeof result).direction.x).toBeCloseTo(0.5);
    } finally { runtime.stop(); }
  });

  it("consumes added input once, exposes velocity changes, and clears requests when disabled", async () => {
    const { runtime, actor, motor, call, tick } = await setup("3d", { gravityScale: 0, acceleration: 600 * M, braking: 600 * M, airControl: 1 });
    try {
      call("addMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick();
      expect(actor.transform.position.x).toBeCloseTo(5 / 60 * M);
      tick(2);
      expect(actor.transform.position.x).toBeCloseTo(5 / 60 * M);
      // Without gravity Braking steers every axis; with none the written velocity carries on.
      motor.setVariable("braking", 0);
      call("setMovementVelocity", { velocity: { x: 2 * M, y: 3 * M, z: 0 } });
      call("addMovementVelocity", { velocity: { x: M, y: 0, z: 0 } });
      tick();
      expect(motor.getVariable("velocity")).toEqual({ x: expect.closeTo(3 * M), y: expect.closeTo(3 * M), z: 0 });
      expect(actor.transform.position.y).toBeCloseTo(3.05 * M);
      call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      motor.setVariable("enabled", false);
      const position = { ...actor.transform.position };
      tick(2);
      expect(actor.transform.position).toEqual(position);
      motor.setVariable("enabled", true);
      motor.setVariable("braking", 600 * M);
      tick();
      expect(motor.getVariable("speed")).toBe(0);
    } finally { runtime.stop(); }
  });

  it("republishes get-only values that a direct write changed, and never edits a velocity a reader kept", async () => {
    const { runtime, motor, call, tick } = await setup("3d", { gravityScale: 0 });
    try {
      tick();
      motor.variables.set("velocity", { x: 9, y: 9, z: 9 });
      motor.variables.set("speed", 9);
      motor.variables.set("isGrounded", true);
      motor.variables.set("isInAir", false);
      motor.variables.set("isMoving", true);
      tick();
      expect(motor.getVariable("velocity")).toEqual({ x: 0, y: 0, z: 0 });
      expect([motor.getVariable("speed"), motor.getVariable("isGrounded"), motor.getVariable("isInAir"), motor.getVariable("isMoving")])
        .toEqual([0, false, true, false]);

      call("setMovementVelocity", { velocity: { x: 2, y: 0, z: 0 } });
      const kept = motor.getVariable("velocity");
      call("setMovementVelocity", { velocity: { x: 3, y: 0, z: 0 } });
      expect(kept).toEqual({ x: 2, y: 0, z: 0 });
      expect(motor.getVariable("velocity")).toEqual({ x: 3, y: 0, z: 0 });
    } finally { runtime.stop(); }
  });

  it("applies a settings write on the next tick while the motor keeps publishing its outputs", async () => {
    const { runtime, motor, call, tick } = await setup("3d", { gravityScale: 0, acceleration: 600 * M, braking: 600 * M, airControl: 1 });
    try {
      call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick(3);
      expect(motor.getVariable("speed")).toBeCloseTo(5 * M);
      motor.setVariable("maxSpeed", 2 * M);
      tick();
      expect(motor.getVariable("speed")).toBeCloseTo(2 * M);
      motor.variables.set("maxSpeed", 8 * M);
      tick();
      expect(motor.getVariable("speed")).toBeCloseTo(8 * M);
      // Rewriting the same value changes nothing; a motor command after a write must not hide the write.
      motor.setVariable("maxSpeed", 8 * M);
      motor.setVariable("maxSpeed", 3 * M);
      call("addMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick();
      expect(motor.getVariable("speed")).toBeCloseTo(3 * M);
      motor.setVariable("enabled", false);
      tick();
      expect(motor.getVariable("speed")).toBe(0);
      motor.setVariable("enabled", true);
      call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick();
      expect(motor.getVariable("speed")).toBeCloseTo(3 * M);
    } finally { runtime.stop(); }
  });

  it("never publishes a name that Movement parses as a setting", () => {
    // Publishing keeps the parsed settings current only because none of its writes can change them.
    const published = ["velocity", "speed", "isGrounded", "isInAir", "isMoving"];
    expect(published.filter((name) => name in DEFAULT_MOVEMENT_PROPERTIES)).toEqual([]);
  });

  it("keeps motor input across pause and promotes a surviving replacement without stale velocity", async () => {
    const properties = { gravityScale: 0, acceleration: 600 * M, braking: 600 * M, airControl: 1 };
    const { runtime, actor, motor, call, tick } = await setup("3d", properties);
    try {
      call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick();
      runtime.pause();
      tick(3);
      expect(actor.transform.position.x).toBeCloseTo(5 / 60 * M);
      runtime.resume();
      tick();
      expect(actor.transform.position.x).toBeCloseTo(10 / 60 * M);

      const replacement = runtime.getWorld().createComponent({
        classId: "MovementComponent", guid: "motor", variables: { ...properties, maxSpeed: 2 * M },
      });
      actor.attachComponent(replacement);
      tick();
      expect(actor.transform.position.x).toBeCloseTo(10 / 60 * M);
      actor.components.splice(actor.components.indexOf(motor), 1);
      motor.owner = null;
      tick();
      expect(replacement.getVariable("speed")).toBe(0);
      expect(actor.transform.position.x).toBeCloseTo(10 / 60 * M);
      call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick();
      expect(actor.transform.position.x).toBeCloseTo(12 / 60 * M);

      // Both public writes and direct map writes must affect the next command/tick.
      replacement.variables.set("maxSpeed", 4 * M);
      tick();
      expect(actor.transform.position.x).toBeCloseTo(16 / 60 * M);
      replacement.variables.set("enabled", false);
      call("setMovementVelocity", { velocity: { x: 100 * M, y: 0, z: 0 } });
      tick();
      expect(replacement.getVariable("speed")).toBe(0);
      expect(actor.transform.position.x).toBeCloseTo(16 / 60 * M);

      const position = { ...actor.transform.position };
      runtime.getWorld().destroyActor(actor.guid);
      tick(2);
      expect(actor.destroyed).toBe(true);
      expect(actor.transform.position).toEqual(position);
    } finally { runtime.stop(); }
  });

  it.each(["3d", "2d"] as const)("jumps once, rejects a second airborne jump, and lands in %s", async (kind) => {
    const { runtime, actor, motor, call, tick } = await setup(kind, { jumpBufferTime: 0 }, true);
    try {
      tick(3);
      expect(motor.getVariable("isGrounded")).toBe(true);
      actor.setVariable("events", []);
      call("jumpMovement"); tick();
      expect(motor.getVariable("isInAir")).toBe(true);
      expect((motor.getVariable("velocity") as { y: number }).y).toBeGreaterThan(5 * M);
      call("jumpMovement"); tick();
      tick(100);
      expect(actor.transform.position.y).toBeCloseTo(0.9 * M, -1);
      expect(motor.getVariable("isGrounded")).toBe(true);
      expect((actor.getVariable("events") as Array<{ name: string }>).map((event) => event.name))
        .toEqual(["onMovementJumped", "onMovementLeftGround", "onMovementLanded"]);
    } finally { runtime.stop(); }
  });

  it("buffers a jump shortly before landing and stop clears a pending jump", async () => {
    const { runtime, actor, motor, call, tick } = await setup("3d", { jumpBufferTime: 0.2 }, true);
    try {
      // Start just above the ground, falling fast enough to land in one tick.
      actor.transform.position.y = 0.93 * M;
      runtime.getPhysicsSync()!.teleportActor(actor, runtime.getWorld());
      call("setMovementVelocity", { velocity: { x: 0, y: -3 * M, z: 0 } });
      call("jumpMovement"); tick(2);
      expect(motor.getVariable("isInAir")).toBe(true);
      expect((actor.getVariable("events") as Array<{ name: string }>).some((event) => event.name === "onMovementJumped")).toBe(true);
      call("jumpMovement"); call("stopMovementImmediately"); tick(100);
      expect((actor.getVariable("events") as Array<{ name: string }>).filter((event) => event.name === "onMovementJumped")).toHaveLength(1);
      expect(motor.getVariable("isGrounded")).toBe(true);
    } finally { runtime.stop(); }
  });

  it("leaving a ledge respects the fall cap, with a short coyote jump window", async () => {
    const { runtime, actor, motor, call, tick } = await setup("3d", { maxFallSpeed: M, acceleration: 600 * M, airControl: 1 }, true);
    try {
      const floor = runtime.getWorld().findActor("floor")!;
      floor.components.find((component) => component.classId === "ColliderComponent")!
        .setVariable("shape", { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 4 * M } });
      tick(3);
      expect(motor.getVariable("isGrounded")).toBe(true);
      call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      for (let i = 0; i < 30 && motor.getVariable("isGrounded"); i++) tick();
      expect(motor.getVariable("isInAir")).toBe(true);
      expect((motor.getVariable("velocity") as { y: number }).y).toBeGreaterThanOrEqual(-M);
      call("jumpMovement"); tick();
      expect((motor.getVariable("velocity") as { y: number }).y).toBeGreaterThan(5 * M);
      tick(12);
      call("jumpMovement"); tick();
      expect((actor.getVariable("events") as Array<{ name: string }>).filter((event) => event.name === "onMovementJumped")).toHaveLength(1);
    } finally { runtime.stop(); }
  });

  it.each([
    // Local (30, 3, 0) m under the carrier at x=-20 m is world x=10 m.
    ["the follower", "follower", { x: 30 * M, y: 3 * M, z: 0 }, (30 + 5 / 60) * M, (10 + 5 / 60) * M],
    // The body-less carrier moves from x=-20 m to x=40 m; the follower keeps its local pose.
    ["the follower's parent", "ctx.getParent(follower)", { x: 40 * M, y: 0, z: 0 }, 5 / 60 * M, (40 + 5 / 60) * M],
  ])("a later motor starts from %s's Set Actor Location in an earlier motor's transition event", async (_case, target, location, localX, worldX) => {
    const go = (id: string) => `export function go(ctx) {
      ctx.callComponentFunction(ctx.getComponentById(ctx.self, "${id}"), "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    }`;
    const scripts: CompiledScript[] = [{
      assetGuid: "leader-script", classId: "Leader", parentClassId: "Actor", anchors: [],
      source: `${go("leader-motor")}
        export function onMovementStarted(ctx) {
          const follower = ctx.getActorOfClass("Follower");
          ctx.setActorLocation(${target}, ${JSON.stringify(location)});
        }`,
      entryPoints: [
        { name: "go", event: "go", isAsync: false },
        { name: "onMovementStarted", event: "onMovementStarted", isAsync: false, componentId: "leader-motor" },
      ],
    }, {
      assetGuid: "follower-script", classId: "Follower", parentClassId: "Actor", anchors: [],
      source: go("follower-motor"), entryPoints: [{ name: "go", event: "go", isAsync: false }],
    }];
    const motor = (id: string) => ({ id, classId: "MovementComponent", properties: { gravityScale: 0, acceleration: 600 * M, airControl: 1 } });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      physicsWorld: "3d", playScene: { name: "Movement", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        // The leader's motor registers first, so its event runs before the follower's motor.
        createActor("leader", "Leader", { classId: "Leader", components: [motor("leader-motor")] }),
        createActor("carrier", "Carrier", { transform: { position: [-20 * M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }),
        createActor("follower", "Follower", { classId: "Follower", parentId: "carrier",
          transform: { position: [0, 3 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [motor("follower-motor")] }),
      ] } });
    try {
      await runtime.loadScripts(scripts);
      runtime.realizePlayWorld(); runtime.start();
      runtime.tick();
      const world = runtime.getWorld();
      const follower = world.findActor("follower")!;
      runtime.invokeScriptEvent("Leader", "go", world.findActor("leader")!);
      runtime.invokeScriptEvent("Follower", "go", follower);
      runtime.tick();
      expect(runtime.getDiagnostics().entries()).toEqual([]);
      // Starting from the pre-step pose would undo the write (follower case)
      // or leave the follower behind its moved parent (parent case).
      expect(follower.transform.position.x).toBeCloseTo(localX, 7);
      expect(follower.transform.position.y).toBeCloseTo(3 * M, 7);
      const body = runtime.getPhysicsSync()!.getBackend().getBodyTransform("body:follower")!;
      expect(body.position.x).toBeCloseTo(worldX, 7);
    } finally { runtime.stop(); }
  });
});
