import { describe, expect, it, beforeAll } from "vitest";
import {
  createPhysicsBackend,
  type PhysicsBackend,
} from "./index";
import { resetLoadedBackendModules } from "./create-backend";
import { HavokPhysicsBackend } from "./havok-backend";
import { resetHavokModuleCache } from "./havok-loader";
import { UNITS_PER_METRE } from "@haptic/core";

const M = UNITS_PER_METRE;

function identity() {
  return {
    position: { x: 0, y: 5, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
}

function spawnFallingBox(backend: PhysicsBackend): void {
  backend.createBody({
    id: "dynamic",
    actorId: "actor-a",
    motionType: "dynamic",
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 1,
    transform: identity(),
  });
  backend.createCollider({
    id: "col-a",
    bodyId: "dynamic",
    shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
    friction: 0.5,
    restitution: 0,
    isTrigger: false,
    layer: 1,
    mask: 0xffffffff,
  });
  backend.createBody({
    id: "ground",
    actorId: "actor-ground",
    motionType: "static",
    mass: 0,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 0,
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
  });
  backend.createCollider({
    id: "col-g",
    bodyId: "ground",
    shape: { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } },
    friction: 0.5,
    restitution: 0,
    isTrigger: false,
    layer: 1,
    mask: 0xffffffff,
  });
}

function placeBox(
  backend: PhysicsBackend,
  id: string,
  motionType: "static" | "dynamic",
  position: { x: number; y: number; z: number },
  halfExtents: { x: number; y: number; z: number },
): void {
  backend.createBody({
    id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
    transform: { position, rotation: { x: 0, y: 0, z: 0, w: 1 } },
  });
  backend.createCollider({
    id: `${id}:shape`, bodyId: id, shape: { kind: "box", halfExtents },
    friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
  });
}

/** Four 1 m boxes, `box0` to `box3`, stacked on a static floor. */
/** A floor and four 1 m boxes stacked on it, in world units (`M` per metre). */
function placeStack(backend: PhysicsBackend): void {
  placeBox(backend, "floor", "static", { x: 0, y: -0.5 * M, z: 0 }, { x: 10 * M, y: 0.5 * M, z: 10 * M });
  for (let i = 0; i < 4; i++) placeBox(backend, `box${i}`, "dynamic", { x: 0, y: (0.5 + i) * M, z: 0 }, { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M });
}

describe("Havok 3D backend drives Havok WASM directly", () => {
  beforeAll(() => {
    resetLoadedBackendModules();
    resetHavokModuleCache();
  });

  it("createPhysicsBackend(3d) initializes a native Havok WASM world directly", async () => {
    const backend = await createPhysicsBackend({
      kind: "3d",
      gravity: { x: 0, y: -9.81, z: 0 },
    });
    expect(backend).toBeInstanceOf(HavokPhysicsBackend);
    const havokBackend = backend as HavokPhysicsBackend;
    expect(typeof havokBackend.havok.HP_World_Step).toBe("function");
    expect(havokBackend.worldId[0]).not.toBe(0n);
    expect(havokBackend.numBodies).toBe(0);
    expect(havokBackend.isDisposed).toBe(false);
    backend.dispose();
    expect(havokBackend.isDisposed).toBe(true);
  });

  it("createCollider attaches a native shape to its explicitly owned Havok body", async () => {
    const backend = await createPhysicsBackend({
      kind: "3d",
      gravity: { x: 0, y: -9.81, z: 0 },
    });
    spawnFallingBox(backend);
    const havokBackend = backend as HavokPhysicsBackend;
    const hpBodyId = havokBackend.getNativeBodyId("dynamic");
    expect(hpBodyId).not.toBeNull();
    const [res, shapeId] = havokBackend.havok.HP_Body_GetShape(hpBodyId!);
    expect(res).toBe(havokBackend.havok.Result.RESULT_OK);
    expect(shapeId[0]).not.toBe(0n);
    backend.dispose();
  });

  it("Havok steps a dynamic box onto static ground and raycast hits", async () => {
    const backend = await createPhysicsBackend({
      kind: "3d",
      gravity: { x: 0, y: -9.81, z: 0 },
    });
    spawnFallingBox(backend);
    for (let i = 0; i < 120; i++) backend.step(1 / 60);
    const y = backend.getBodyTransform("dynamic")?.position.y ?? NaN;
    expect(y).toBeLessThan(4.5);
    expect(y).toBeGreaterThan(0.5);

    const hit = backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 });
    expect(hit.hit).toBe(true);
    expect(hit.actorId).toBeTruthy();
    expect(backend).toBeInstanceOf(HavokPhysicsBackend);
    backend.dispose();
  });

  it("horizontal velocity updates preserve a dynamic body's accumulated fall", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    try {
      spawnFallingBox(backend);
      for (let i = 0; i < 15; i += 1) backend.step(1 / 60);
      const before = backend.getBodyTransform("dynamic")!.position;
      for (let i = 0; i < 15; i += 1) {
        backend.setBodyLinearVelocity("dynamic", { x: 2, z: 0 });
        backend.step(1 / 60);
      }
      const after = backend.getBodyTransform("dynamic")!.position;
      expect(after.x - before.x).toBeCloseTo(0.5, 1);
      expect(after.y).toBeLessThan(before.y - 0.7);
      backend.setBodyLinearVelocity("dynamic", { x: 0, z: 0 });
      const stopped = backend.getBodyTransform("dynamic")!.position;
      backend.step(1 / 60);
      expect(backend.getBodyTransform("dynamic")!.position.x).toBeCloseTo(stopped.x, 5);
      expect(backend.getBodyTransform("dynamic")!.position.y).toBeLessThan(stopped.y);
    } finally {
      backend.dispose();
    }
  });

  // Each step lasts as long as it says (Havok's ideal step time follows it): the stack settles at its resting height,
  // the top box's centre 3.5 m up, give or take the solver's contact slop.
  it.each([
    { dt: 1 / 240, steps: 600 },
    { dt: 1 / 30, steps: 600 },
  ])("simulates a stack with steps of $dt s as long as each step is", async ({ dt, steps }) => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    try {
      placeStack(backend);
      for (let i = 0; i < steps; i++) backend.step(dt);
      const top = backend.getBodyTransform("box3")!.position;
      expect(Math.abs(top.y - 3.5 * M)).toBeLessThan(2);
      expect(Math.hypot(top.x, top.z)).toBeLessThan(5);
    } finally {
      backend.dispose();
    }
  });

  it("simulates at most 0.1 s per step", async () => {
    const fallAfter = async (dt: number) => {
      const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
      try {
        placeBox(backend, "ball", "dynamic", { x: 0, y: 100 * M, z: 0 }, { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M });
        for (let i = 0; i < 20; i++) backend.step(dt);
        return backend.getBodyTransform("ball")!.position.y;
      } finally {
        backend.dispose();
      }
    };
    // Twenty steps of 0.1 s is 2 s of free fall from 100 m: between explicit (18.6 m) and semi-implicit (20.6 m) Euler.
    const capped = await fallAfter(0.1);
    expect(100 * M - capped).toBeGreaterThan(18.6 * M);
    expect(100 * M - capped).toBeLessThan(20.6 * M);
    expect(await fallAfter(0.2)).toBe(capped);
  });

  it("names the hosted shape a contact touched on a rotated compound", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    const half = Math.SQRT1_2;
    const solid = { friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff };
    const staticBody = (id: string, z: number) => {
      backend.createBody({
        id, actorId: id, motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x: 0, y: -0.5, z }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      backend.createCollider({ id: `${id}-box`, bodyId: id, shape: { kind: "box", halfExtents: { x: 1, y: 0.5, z: 0.75 } }, ...solid });
    };
    try {
      staticBody("ground-plus-z", 1);
      staticBody("ground-minus-z", -1);
      // A quarter turn about Y carries local -x to world +z and local +x to world -z.
      backend.createBody({
        id: "crate", actorId: "crate", motionType: "dynamic", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
        transform: { position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: half, z: 0, w: half } },
      });
      backend.applyColliderChanges("crate", {
        upsert: [
          { id: "crate-box", bodyId: "crate", shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } }, ...solid },
          {
            id: "foot-sphere", bodyId: "crate", actorId: "left-foot", ...solid,
            shape: { kind: "sphere", radius: 0.25 }, translation: { x: -1, y: -1, z: 0 },
          },
          {
            // Lies along local z (world x), so the two feet support the crate stably.
            id: "foot-capsule", bodyId: "crate", actorId: "right-foot", ...solid,
            shape: { kind: "capsule", radius: 0.25, halfHeight: 0.25 },
            translation: { x: 1, y: -1, z: 0 }, rotation: { x: half, y: 0, z: 0, w: half },
          },
        ],
        remove: [],
      });
      const touched = new Map<string, Set<string>>();
      for (let i = 0; i < 90; i++) {
        backend.step(1 / 60);
        for (const event of backend.pollContacts()) {
          if (event.kind !== "hit") continue;
          const groundIsA = event.actorAId.startsWith("ground");
          const ground = groundIsA ? event.actorAId : event.actorBId;
          const other = groundIsA ? `${event.actorBId}/${event.colliderBId}` : `${event.actorAId}/${event.colliderAId}`;
          touched.set(ground, (touched.get(ground) ?? new Set()).add(other));
        }
      }
      // The feet's bottoms (crate y - 1.25) rest on the grounds.
      expect(backend.getBodyTransform("crate")!.position.y).toBeCloseTo(1.25, 1);
      expect(touched).toEqual(new Map([
        ["ground-plus-z", new Set(["left-foot/foot-sphere"])],
        ["ground-minus-z", new Set(["right-foot/foot-capsule"])],
      ]));
    } finally {
      backend.dispose();
    }
  });

  it("Havok applyImpulse moves a dynamic body and shapeCast hits", async () => {
    const backend = await createPhysicsBackend({
      kind: "3d",
      gravity: { x: 0, y: 0, z: 0 },
    });
    expect(backend).toBeInstanceOf(HavokPhysicsBackend);
    backend.createBody({
      id: "a",
      actorId: "actor",
      motionType: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "c",
      bodyId: "a",
      shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.addImpulse("a", { x: 10, y: 0, z: 0 }, 1);
    backend.step(1 / 60);
    expect(backend.getBodyTransform("a")!.position.x).toBeGreaterThan(0);
    const sweep = backend.shapeSweep(
      { kind: "sphere", radius: 0.25 },
      {
        position: { x: -5, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
      {
        position: { x: 5, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    );
    expect(sweep.hit).toBe(true);
    backend.dispose();
  });
});
