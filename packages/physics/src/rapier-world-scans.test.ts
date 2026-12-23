import { afterEach, expect, it, vi } from "vitest";
import { createPhysicsBackend } from "./index";
import type { ColliderDesc, PhysicsBackend } from "./index";

const WALLS = 300;
const still = (x: number, y = 0) => ({ position: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });

function box(id: string, bodyId: string, size: number, overrides: Partial<ColliderDesc> = {}): ColliderDesc {
  return {
    id, bodyId, shape: { kind: "box2d", halfExtents: { x: size, y: size } },
    friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff, ...overrides,
  };
}

function body(backend: PhysicsBackend, id: string, motionType: "static" | "dynamic" | "kinematic", x: number, actorId = id) {
  backend.createBody({
    id, actorId, motionType, mass: 4, linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: still(x),
  });
}

/** The size of the largest Map that `run` walks. */
function largestMapWalked(run: () => void): number {
  let largest = 0;
  const spies = (["values", "keys", "entries", "forEach", Symbol.iterator] as const).map((name) => {
    const native = Map.prototype[name as "values"];
    return vi.spyOn(Map.prototype, name as "values").mockImplementation(function (this: Map<unknown, unknown>, ...args: []) {
      largest = Math.max(largest, this.size);
      return native.apply(this, args);
    });
  });
  try {
    run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return largest;
}

let backend: PhysicsBackend | null = null;
afterEach(() => {
  backend?.dispose();
  backend = null;
});

it("steps, moves a character and changes one body of a large 2D World without walking the others", async () => {
  backend = await createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: 0, z: 0 } });
  const world = backend;
  for (let i = 0; i < WALLS; i++) {
    body(world, `wall${i}`, "static", 1000 + i * 300);
    world.createCollider(box(`wall${i}:shape`, `wall${i}`, 50));
  }
  body(world, "hero", "kinematic", 0);
  world.createCollider(box("hero:shape", "hero", 50));
  world.createCharacterController({ id: "hero:movement", bodyId: "hero", offset: 1, radius: 50, height: 100 });
  world.setContactReporting!("crate", false);
  // Rapier reads every body and collider handle through these; Haptic makes no soft body for them to find.
  const { RigidBodySet, ColliderSet } = await import("@dimforge/rapier2d-deterministic-compat");
  const bodies = vi.spyOn(RigidBodySet.prototype, "mapNewBodies");
  const colliders = vi.spyOn(ColliderSet.prototype, "mapNewColliders");
  let moved: ReturnType<PhysicsBackend["moveCharacter"]> = null;
  const largest = largestMapWalked(() => {
    world.step(1 / 60);
    moved = world.moveCharacter("hero:movement", { x: 5, y: 0, z: 0 }, 1 / 60);
    body(world, "crate", "dynamic", -500);
    world.createCollider(box("crate:shape", "crate", 50));
    world.step(1 / 60);
    world.destroyCollider("crate:shape");
    world.destroyBody("crate");
    world.step(1 / 60);
  });
  expect(moved).not.toBeNull();
  expect(largest).toBeLessThan(10);
  expect(bodies).not.toHaveBeenCalled();
  expect(colliders).not.toHaveBeenCalled();
});

it("keeps 2D bodies, colliders and joints right through steps that add and remove them", async () => {
  backend = await createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: 0, z: 0 } });
  body(backend, "a", "dynamic", 0);
  backend.applyColliderChanges("a", { upsert: [box("a:1", "a", 50), box("a:2", "a", 25)], remove: [] });
  body(backend, "b", "dynamic", 400);
  backend.createCollider(box("b:1", "b", 50));
  backend.createConstraint({ id: "joint", kind: "fixed", bodyAId: "a", bodyBId: "b", anchorA: { x: 200, y: 0, z: 0 }, anchorB: { x: -200, y: 0, z: 0 } });
  backend.step(1 / 60);
  // One collider leaves, another is replaced: the body keeps the authored mass and its remaining shape.
  backend.applyColliderChanges("a", { upsert: [box("a:1", "a", 60)], remove: ["a:2"] });
  backend.step(1 / 60);
  expect(backend.listDebugColliders().map((entry) => entry.id).sort()).toEqual(["a:1", "b:1"]);
  expect(backend.lineTrace({ x: 200, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toMatchObject({ hit: true, actorId: "a" });
  backend.destroyBody("b");
  backend.step(1 / 60);
  backend.addImpulse("a", { x: 4, y: 0, z: 0 });
  expect(backend.getBodyVelocity("a")!.linear.x).toBeCloseTo(1);
  // The same ids come back as new bodies.
  body(backend, "b", "static", 400);
  backend.createCollider(box("b:1", "b", 50));
  backend.step(1 / 60);
  expect(backend.lineTrace({ x: 700, y: 0, z: 0 }, { x: 300, y: 0, z: 0 })).toMatchObject({ hit: true, actorId: "b" });
  backend.destroyBody("a");
  backend.step(1 / 60);
  expect(backend.listDebugColliders().map((entry) => entry.id)).toEqual(["b:1"]);
});

it("drops an actor's contact reporting only with its last 2D body", async () => {
  backend = await createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: 0, z: 0 } });
  body(backend, "one", "static", 0, "actor");
  backend.createCollider(box("one:1", "one", 50));
  body(backend, "two", "static", 1000, "actor");
  backend.createCollider(box("two:1", "two", 50));
  body(backend, "ball", "dynamic", 80, "ball");
  backend.createCollider(box("ball:1", "ball", 50));
  backend.setContactReporting!("ball", false);
  backend.setContactReporting!("actor", false);
  backend.destroyBody("two");
  backend.step(1 / 60);
  expect(backend.pollContacts()).toEqual([]);
  // The last body took the setting with it, so the actor's next body reports.
  backend.destroyBody("one");
  body(backend, "one", "static", 0, "actor");
  backend.createCollider(box("one:1", "one", 50));
  backend.step(1 / 60);
  expect(backend.pollContacts().map((event) => event.kind)).toEqual(["hit"]);
});
