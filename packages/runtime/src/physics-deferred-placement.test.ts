import { afterEach, describe, expect, it, vi } from "vitest";
import { identityTransform, UNITS_PER_METRE } from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createPhysicsBackend, createSoftwarePhysicsBackend, type BodyPlacement, type PhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

const M = UNITS_PER_METRE;

afterEach(() => vi.restoreAllMocks());

function setup(backend: PhysicsBackend) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const spawn = (guid: string, x: number, motionType: string, collider: Record<string, unknown> = {}, parentId?: string) => {
    const transform = identityTransform();
    transform.position.x = x;
    const actor = world.createActor({ classId: "Actor", guid, transform, variables: parentId ? { parentId } : {} });
    actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType, mass: 1, gravityScale: 0 } }));
    actor.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }, ...collider } }));
    world.spawnActorNow(actor);
    return actor;
  };
  const sync = new PhysicsWorldSync(backend);
  const step = (beforeStep?: () => unknown) => sync.step(1 / 60, world, 0, undefined, beforeStep);
  const move = (actor: Actor, x: number) => { actor.transform.position.x = x; sync.teleportActor(actor, world); };
  const at = (x: number) => sync.sphereOverlap({ x, y: 0, z: 0 }, 5).actorIds;
  return { world, spawn, sync, step, move, at };
}

const havok = () => createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
/** What the native backend was asked to place. A batch is a reused array, so it is counted as it is passed. */
function countPlacements(backend: PhysicsBackend) {
  const counts = { placed: 0, teleports: 0 };
  const placeBodies = backend.placeBodies!.bind(backend), teleportBody = backend.teleportBody.bind(backend);
  vi.spyOn(backend, "placeBodies" as "teleportBody").mockImplementation(((batch: BodyPlacement[]) => {
    counts.placed += batch.filter(({ bodyId }) => bodyId).length;
    placeBodies(batch);
  }) as never);
  vi.spyOn(backend, "teleportBody").mockImplementation((...args) => { counts.teleports++; teleportBody(...args); });
  return counts;
}

describe("scripted moves of kinematic and static bodies", () => {
  it.each(["kinematic", "static"])("places a %s body natively once for every move of a tick, and not again while it rests", async (motionType) => {
    const backend = await havok(), native = countPlacements(backend);
    const { spawn, sync, step, move, at } = setup(backend);
    try {
      const actor = spawn("lift", 0, motionType);
      step();
      const teleports = native.teleports;
      for (const x of [2 * M, 3 * M, 4 * M]) move(actor, x);
      expect(native.placed).toBe(0);
      step();
      expect(native.placed).toBe(1);
      step();
      step();
      expect(native.placed).toBe(1);
      expect(native.teleports).toBe(teleports);
      expect(at(4 * M)).toEqual(["lift"]);
      expect(at(0)).toEqual([]);
    } finally { sync.dispose(); }
  });

  it.each(["havok", "software"])("answers a query between two moves of a tick from the pose the first left, with the %s backend", async (kind) => {
    const { spawn, sync, step, move, at } = setup(kind === "havok" ? await havok() : createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }));
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      move(actor, 5 * M);
      expect(at(5 * M)).toEqual(["lift"]);
      expect(at(0)).toEqual([]);
      move(actor, 9 * M);
      expect(sync.getBackend().getBodyTransform("body:lift")?.position.x).toBe(9 * M);
      expect(at(5 * M)).toEqual([]);
      step();
      expect(at(9 * M)).toEqual(["lift"]);
      expect(sync.actorBodyVelocity("lift")?.linear).toEqual({ x: 0, y: 0, z: 0 });
    } finally { sync.dispose(); }
  });

  it("steps with the pose a script wrote in the pre-step hook", async () => {
    const { spawn, sync, step, move } = setup(await havok());
    try {
      spawn("crate", 0, "dynamic");
      const range = spawn("range", 20 * M, "static", { isTrigger: true });
      step();
      expect(sync.getBackend().pollContacts()).toEqual([]);
      step(() => move(range, 0));
      expect(sync.getBackend().pollContacts().map((event) => event.kind)).toEqual(["overlapBegin"]);
    } finally { sync.dispose(); }
  });

  it("keeps a move's pose when its actor changes parent before anything asks for it", async () => {
    const { spawn, sync, step, move, at } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      const parent = spawn("tower", 100 * M, "static");
      step();
      move(actor, 2 * M);
      actor.setVariable("parentId", parent.guid);
      expect(at(2 * M)).toEqual(["lift"]);
      step();
      expect(at(102 * M)).toEqual(["lift"]);
    } finally { sync.dispose(); }
  });

  it("retires a body whose actor moves and is destroyed in one tick", async () => {
    const { world, spawn, sync, step, move, at } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      move(actor, 2 * M);
      world.destroyActorInstance(actor);
      world.flushPending();
      step();
      expect(at(2 * M)).toEqual([]);
      expect(at(0)).toEqual([]);
    } finally { sync.dispose(); }
  });

  it("throws in the script that wrote a pose that is not one, and places the next move", async () => {
    const { spawn, sync, step, move, at } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      expect(() => move(actor, Number.NaN)).toThrow();
      expect(at(0)).toEqual(["lift"]);
      move(actor, 3 * M);
      step();
      expect(at(3 * M)).toEqual(["lift"]);
    } finally { sync.dispose(); }
  });
});
