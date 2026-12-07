import { expect, it } from "vitest";
import { identityTransform, parseMovementProperties, UNITS_PER_METRE } from "@haptic/core";
import { createDefaultSpriteAnimationPayload } from "@haptic/assets";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend, createSoftwarePhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;

it("gives a Scene's and a Scene Layer's character controllers the same skin and ground snap", () => {
  const created = (sceneLayerId: string | undefined) => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const actor = world.createActor({ classId: "Actor", guid: "mover", transform: identityTransform() });
    if (sceneLayerId) actor.sceneLayerId = sceneLayerId;
    actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "kinematic", gravityScale: 0 } }));
    actor.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box2d", halfExtents: { x: 40, y: 40 } } } }));
    world.spawnActorNow(actor);
    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const descs: Array<{ offset: number; groundSnapDistance?: number }> = [];
    const create = backend.createCharacterController.bind(backend);
    backend.createCharacterController = (desc) => {
      descs.push({ offset: desc.offset, groundSnapDistance: desc.groundSnapDistance });
      create(desc);
    };
    const sync = new PhysicsWorldSync(backend, sceneLayerId ? { sceneLayerId } : undefined);
    try {
      sync.syncFromWorld(world);
      sync.moveCharacter(actor, { x: 1, y: 0, z: 0 }, 1 / 60);
      return descs;
    } finally {
      sync.dispose();
    }
  };
  // 1 cm of skin and 10 cm of snap: world units are centimetres, which a layer draws as design pixels.
  expect(created(undefined)).toEqual([{ offset: 1, groundSnapDistance: 10 }]);
  expect(created("hud")).toEqual([{ offset: 1, groundSnapDistance: 10 }]);
});

it.each(["3d", "2d"] as const)("%s Movement alone creates a capsule, updates dimensions and retires on removal", (kind) => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actor = world.createActor({ classId: "Actor", guid: "moving", transform: identityTransform() });
  actor.transform.position.y = 3 * M;
  actor.transform.scale.x = 5;
  const movement = world.createComponent({ classId: "MovementComponent", guid: "movement" });
  actor.attachComponent(movement);
  world.spawnActorNow(actor);
  const backend = createSoftwarePhysicsBackend(kind, { x: 0, y: -9.81 * M, z: 0 });
  const sync = new PhysicsWorldSync(backend);
  try {
    sync.step(1 / 60, world, 0, 9.81 * M, () => {
      const result = sync.moveMovement(actor, { x: M, y: -0.5 * M, z: 0 }, 1 / 60, parseMovementProperties());
      expect(result?.position).toEqual({ x: M, y: 2.5 * M, z: 0 });
      expect(result?.grounded).toBe(false);
    });
    expect(actor.transform.position).toEqual({ x: M, y: 2.5 * M, z: 0 });
    expect(backend.lineTrace({ x: M, y: 5 * M, z: 0 }, { x: M, y: 0, z: 0 }).actorId).toBe("moving");
    expect(backend.lineTrace({ x: 2 * M, y: 5 * M, z: 0 }, { x: 2 * M, y: 0, z: 0 }).hit).toBe(false);
    movement.setVariable("radius", 1.2 * M);
    sync.syncFromWorld(world);
    expect(backend.lineTrace({ x: 2 * M, y: 5 * M, z: 0 }, { x: 2 * M, y: 0, z: 0 }).actorId).toBe("moving");
    movement.destroyed = true;
    sync.syncFromWorld(world);
    expect(backend.lineTrace({ x: M, y: 5 * M, z: 0 }, { x: M, y: 0, z: 0 }).hit).toBe(false);
    expect(sync.moveMovement(actor, { x: M, y: 0, z: 0 }, 1 / 60, parseMovementProperties())).toBeNull();
  } finally {
    sync.dispose();
  }
});

it("Movement preserves a parented actor's local pose and refuses another motion owner", () => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const parent = world.createActor({ classId: "Actor", guid: "parent", transform: identityTransform() });
  parent.transform.position.x = 10 * M;
  parent.transform.scale.x = 2;
  world.spawnActorNow(parent);
  const actor = world.createActor({ classId: "Actor", guid: "moving", variables: { parentId: "parent" }, transform: identityTransform() });
  actor.attachComponent(world.createComponent({ classId: "MovementComponent" }));
  world.spawnActorNow(actor);
  const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
  const sync = new PhysicsWorldSync(backend);
  try {
    sync.step(1 / 60, world, 0, 9.81 * M, () => {
      expect(sync.moveMovement(actor, { x: 2 * M, y: 0, z: 0 }, 1 / 60, parseMovementProperties())?.position.x).toBe(12 * M);
    });
    expect(actor.transform.position.x).toBe(M);
    actor.attachComponent(world.createComponent({ classId: "NavAgentComponent" }));
    sync.syncFromWorld(world);
    expect(sync.moveMovement(actor, { x: 2 * M, y: 0, z: 0 }, 1 / 60, parseMovementProperties())).toBeNull();
    expect(backend.getBodyTransform("body:moving")).toBeNull();
  } finally {
    sync.dispose();
  }
});

it("Havok preserves authored facing and one overlap lifetime while Movement turns inside a trigger", async () => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actor = world.createActor({ classId: "Actor", guid: "moving", transform: identityTransform() });
  actor.attachComponent(world.createComponent({ classId: "MovementComponent" }));
  world.spawnActorNow(actor);
  const trigger = world.createActor({ classId: "Actor", guid: "trigger", transform: identityTransform() });
  trigger.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
  trigger.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
    isTrigger: true, shape: { kind: "box", halfExtents: { x: M, y: 2 * M, z: 2 * M } },
  } }));
  world.spawnActorNow(trigger);
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  const events: string[] = [];
  const step = (x: number) => {
    sync.step(1 / 60, world, 0, 0, () => sync.moveMovement(actor, { x: x * M, y: 0, z: 0 }, 1 / 60, parseMovementProperties()));
    events.push(...backend.pollContacts().filter((event) => event.kind !== "hit").map((event) => event.kind));
  };
  try {
    step(0);
    for (let i = 1; i <= 12; i++) {
      const halfAngle = i * Math.PI / 12;
      actor.transform.rotation = { x: 0, y: Math.sin(halfAngle), z: 0, w: Math.cos(halfAngle) };
      step(0);
      const actual = actor.transform.rotation;
      const dot = Math.abs(actual.y * Math.sin(halfAngle) + actual.w * Math.cos(halfAngle)) /
        Math.hypot(actual.x, actual.y, actual.z, actual.w);
      // Havok integrates a kinematic angular target rather than teleporting to
      // an exact quaternion. A lost facing update would be a full 30 degrees off.
      expect(2 * Math.acos(Math.min(1, dot))).toBeLessThan(Math.PI / 180);
    }
    expect(events).toEqual(["overlapBegin"]);
    for (let i = 0; i < 25; i++) step(0.1);
    expect(events).toEqual(["overlapBegin", "overlapEnd"]);
  } finally {
    sync.dispose();
  }
});

it("Rapier preserves the Movement capsule's overlap while sprite frames and visual transforms change", async () => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actor = world.createActor({ classId: "Actor", guid: "moving", transform: identityTransform() });
  const movement = world.createComponent({ classId: "MovementComponent" });
  const sprite = world.createComponent({ classId: "SpriteComponent" });
  actor.attachComponent(movement);
  actor.attachComponent(sprite);
  world.spawnActorNow(actor);
  const trigger = world.createActor({ classId: "Actor", guid: "trigger", transform: identityTransform() });
  trigger.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
  trigger.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
    isTrigger: true, shape: { kind: "box2d", halfExtents: { x: M, y: 2 * M } },
  } }));
  world.spawnActorNow(trigger);
  const animation = createDefaultSpriteAnimationPayload();
  animation.frames = [
    { textureGuid: "texture", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }], width: 100, height: 100 },
    { textureGuid: "texture", durationMs: 100, pivot: { x: 0.25, y: 0.5 }, collision: [{ kind: "box" as const, x: 0, y: 0, width: 0.5, height: 1, blocks: "physicsAndLight" as const }], width: 200, height: 100 },
  ];
  const backend = await createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: 0, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  sync.setSpriteContent({ sprites: new Map(), spriteAnimations: new Map([["walk", animation]]) });
  const events: string[] = [];
  const step = (x = 0) => {
    sync.step(1 / 60, world, 0, 0, () => sync.moveMovement(actor, { x: x * M, y: 0, z: 0 }, 1 / 60, parseMovementProperties()));
    events.push(...backend.pollContacts().filter((event) => event.kind !== "hit").map((event) => event.kind));
  };
  try {
    sync.setActorSpriteClip(actor, { assetGuid: "walk", clipName: "", normalisedTime: 0 });
    step();
    sync.setActorSpriteClip(actor, { assetGuid: "walk", clipName: "", normalisedTime: 0.75 });
    step();
    actor.transform.scale.x = 3;
    sprite.transform.position.x = 10 * M;
    movement.transform.position.y = 5 * M;
    step();
    expect(events).toEqual(["overlapBegin"]);
    expect(backend.lineTrace({ x: 0.6 * M, y: 4 * M, z: 0 }, { x: 0.6 * M, y: -4 * M, z: 0 }, { ignoreActorIds: ["trigger"] }).hit).toBe(false);
    for (let i = 0; i < 25; i++) step(0.1);
    expect(events).toEqual(["overlapBegin", "overlapEnd"]);
  } finally {
    sync.dispose();
  }
});

it.each(["3d", "2d"] as const)("native %s Movement follows parent translation without adding motor velocity", async (kind) => {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const parent = world.createActor({ classId: "Actor", guid: "parent", transform: identityTransform() });
  parent.transform.position.x = 10 * M;
  world.spawnActorNow(parent);
  const actor = world.createActor({ classId: "Actor", guid: "moving", variables: { parentId: "parent" }, transform: identityTransform() });
  actor.transform.position.x = 2 * M;
  actor.attachComponent(world.createComponent({ classId: "MovementComponent" }));
  world.spawnActorNow(actor);
  const wall = world.createActor({ classId: "Actor", guid: "wall", transform: identityTransform() });
  wall.transform.position.x = 23.2 * M;
  wall.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
  wall.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
    shape: kind === "3d" ? { kind: "box", halfExtents: { x: 0.5 * M, y: 3 * M, z: 3 * M } } : { kind: "box2d", halfExtents: { x: 0.5 * M, y: 3 * M } },
  } }));
  world.spawnActorNow(wall);
  const trigger = world.createActor({ classId: "Actor", guid: "trigger", transform: identityTransform() });
  trigger.transform.position.x = 17 * M;
  trigger.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
  trigger.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
    isTrigger: true,
    shape: kind === "3d" ? { kind: "box", halfExtents: { x: 10 * M, y: 2 * M, z: 2 * M } } : { kind: "box2d", halfExtents: { x: 10 * M, y: 2 * M } },
  } }));
  world.spawnActorNow(trigger);
  const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  let velocityX: number | undefined;
  const events: string[] = [];
  const step = (x = 0) => {
    sync.step(1 / 60, world, 0, 0, () => {
      const result = sync.moveMovement(actor, { x: x * M, y: 0, z: 0 }, 1 / 60, parseMovementProperties());
      velocityX = result === null ? undefined : result.velocity.x / M;
    });
    events.push(...backend.pollContacts().filter((event) => event.kind !== "hit" &&
      (event.actorAId === "moving" || event.actorBId === "moving")).map((event) => event.kind));
  };
  try {
    step();
    parent.transform.position.x += 5 * M;
    sync.teleportActor(parent, world);
    step();
    expect(actor.transform.position.x / M).toBeCloseTo(2);
    expect(backend.getBodyTransform("body:moving")!.position.x / M).toBeCloseTo(17);
    expect(velocityX).toBeCloseTo(0);
    step(0.1);
    expect(actor.transform.position.x / M).toBeCloseTo(2.1);
    expect(backend.getBodyTransform("body:moving")!.position.x / M).toBeCloseTo(17.1);
    expect(velocityX).toBeCloseTo(6);
    parent.transform.position.x += 5 * M;
    step(1);
    // Havok can stop at the start of a predicted wall hit; Rapier advances to
    // its skin. Both must inherit the pose and stop before the wall at x=22.7.
    // Solving against the old query pose would incorrectly reach x=23.1.
    const stoppedX = actor.transform.position.x / M;
    expect(stoppedX).toBeGreaterThanOrEqual(2.099);
    expect(stoppedX).toBeLessThan(2.31);
    expect(backend.getBodyTransform("body:moving")!.position.x / M).toBeCloseTo(20 + stoppedX);
    expect(velocityX).toBeGreaterThanOrEqual(0);
    expect(velocityX).toBeLessThan(30);
    step();
    expect(actor.transform.position.x / M).toBeCloseTo(stoppedX);
    expect(velocityX).toBeCloseTo(0);
    expect(events).toEqual(["overlapBegin"]);
  } finally {
    sync.dispose();
  }
});
