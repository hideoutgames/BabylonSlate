import { afterEach, expect, it, vi } from "vitest";
import { createPhysicsBackend, scaleColliderShape } from "./index";
import type { BodyColliderShape, ColliderDesc, PhysicsBackend } from "./index";

const pose = (x: number, y: number) => ({ position: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
const collider = (id: string, bodyId: string, shape: BodyColliderShape, overrides: Partial<ColliderDesc> = {}): ColliderDesc =>
  ({ id, bodyId, shape, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff, ...overrides });
const BALL = { kind: "circle", radius: 2 } as const;

let backend: PhysicsBackend;
afterEach(() => backend.dispose());

function body(id: string, motionType: "static" | "kinematic" | "dynamic", x: number, y: number, shape?: BodyColliderShape, overrides?: Partial<ColliderDesc>) {
  backend.createBody({ id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1, transform: pose(x, y) });
  if (shape) backend.createCollider(collider(`${id}:shape`, id, shape, overrides));
}

/** A block of tiles as the runtime makes one: its outline, and the inside in two halves. */
async function world(tiles: boolean) {
  backend = await createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: -981, z: 0 } });
  body("tiles", "static", 0, 0);
  backend.applyColliderChanges("tiles", { remove: [], upsert: [
    collider("outline", "tiles", { kind: "chain", loop: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] }),
    ...(tiles ? [collider("inside", "tiles", { kind: "inside", rects: Float64Array.of(0, 0, 50, 100, 50, 0, 100, 100) })] : []),
  ] });
  backend.step(1 / 60);
}

/** How often each kind of query reached Rapier, and how many of them had to ask JavaScript about a collider. */
async function nativeQueries(run: () => void) {
  const { World } = await import("@dimforge/rapier2d-deterministic-compat");
  const names = ["castRayAndGetNormal", "castShape", "intersectionsWithShape", "intersectionsWithPoint", "collidersWithAabbIntersectingAabb", "projectPoint"] as const;
  const spies = names.map((name) => vi.spyOn(World.prototype, name as "castShape"));
  try {
    run();
    return {
      calls: Object.fromEntries(names.flatMap((name, i) => spies[i]!.mock.calls.length ? [[name, spies[i]!.mock.calls.length]] : [])),
      filtered: spies.slice(0, 2).flatMap((spy) => spy.mock.calls).filter((args) => typeof args.at(-1) === "function").length,
    };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

it("asks a world without solid tiles nothing more, and one with them where a query starts", async () => {
  const queries = () => {
    backend.lineTrace({ x: -50, y: 50, z: 0 }, { x: 50, y: 50, z: 0 });
    backend.shapeSweep(BALL, pose(-50, 50), pose(50, 50));
    backend.sphereOverlap({ x: -50, y: 50, z: 0 }, 2);
    backend.sphereOverlap({ x: -50, y: 50, z: 0 }, 0);
  };
  await world(false);
  const once = { castRayAndGetNormal: 1, castShape: 1, intersectionsWithShape: 1, intersectionsWithPoint: 1 };
  expect(await nativeQueries(queries)).toEqual({ calls: once, filtered: 0 });
  backend.dispose();
  await world(true);
  expect(await nativeQueries(queries)).toEqual({ calls: { ...once, collidersWithAabbIntersectingAabb: 4 }, filtered: 2 });
  // With the last of them gone it costs nothing again.
  backend.destroyCollider("inside");
  backend.step(1 / 60);
  expect(await nativeQueries(queries)).toEqual({ calls: once, filtered: 0 });
});

it("leaves the inside out of a query that stands in for a body", async () => {
  await world(true);
  const at = { x: 50, y: 50, z: 0 }, to = { x: 60, y: 50, z: 0 };
  const found = (options?: { outlinesOnly: boolean }) => [
    backend.lineTrace(at, to, options).hit, backend.shapeSweep(BALL, pose(50, 50), pose(60, 50), options).hit, backend.sphereOverlap(at, 2, options).actorIds.length > 0,
  ];
  expect(found()).toEqual([true, true, true]);
  expect(found({ outlinesOnly: true })).toEqual([false, false, false]);
});

it("moves a character inside as in the open, and walks one over the tiles at their height", async () => {
  await world(true);
  const capsule = { kind: "capsule2d", radius: 5, halfHeight: 5 } as const;
  for (const [id, y] of [["in", 50], ["on", 112]] as const) {
    body(id, "kinematic", 40, y, capsule);
    backend.createCharacterController({ id, bodyId: id, offset: 1, radius: 5, height: 20, groundSnapDistance: 10 });
  }
  expect(backend.moveCharacter("in", { x: 20, y: 0, z: 0 }, 1 / 60)!.position).toMatchObject({ x: 60, y: 50 });
  const walked = backend.moveCharacter("on", { x: 20, y: -5, z: 0 }, 1 / 60)!;
  expect(walked.grounded).toBe(true);
  expect(walked.position.x).toBeCloseTo(60, 1);
  expect(walked.position.y).toBeGreaterThan(109.9);
});

it("raises overlaps for a collider set to Overlap the tiles too, and no hit and no mass for anything", async () => {
  await world(true);
  body("ghost", "kinematic", 20, 20, BALL, { mask: 0, overlapMask: 0xffffffff });
  body("ball", "dynamic", 70, 50, BALL);
  // Tiles that ride on a body weigh where its solid shapes are.
  body("raft", "dynamic", 500, 0);
  backend.applyColliderChanges("raft", { remove: [], upsert: [collider("hull", "raft", { kind: "box2d", halfExtents: { x: 10, y: 10 } }),
    collider("cargo", "raft", { kind: "inside", rects: Float64Array.of(20, 0, 40, 20) })] });
  expect(backend.getBodyVelocity("raft")!.centerOfMass.x).toBeCloseTo(500, 3);
  backend.step(1 / 60);
  expect(backend.pollContacts().map(({ kind, actorAId, actorBId }) => [kind, actorAId, actorBId])).toEqual([["overlapBegin", "ghost", "tiles"]]);
  expect(backend.listDebugColliders().map(({ id }) => id)).not.toContain("inside");
});

it("mirrors the rectangles of an inside with their sides in order", () => {
  const shape = scaleColliderShape({ kind: "inside", rects: Float64Array.of(1, 2, 3, 5) }, { x: -2, y: 10, z: 1 });
  expect(shape).toEqual({ kind: "inside", rects: Float64Array.of(-6, 20, -2, 50) });
});
