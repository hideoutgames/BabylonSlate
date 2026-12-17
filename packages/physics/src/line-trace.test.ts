import { describe, expect, it, vi } from "vitest";
import { createPhysicsBackend } from "./create-backend";
import { HavokPhysicsBackend } from "./havok-backend";
import type { ColliderDesc, LineTraceOptions } from "./types";
import { UNITS_PER_METRE } from "@haptic/core";

const M = UNITS_PER_METRE;

describe("Line Trace actor exclusions", () => {
  it.each([
    { label: "software 3D", kind: "3d" as const, preferSoftware: true },
    { label: "Havok 3D", kind: "3d" as const, preferSoftware: false },
    { label: "Rapier 2D", kind: "2d" as const, preferSoftware: false },
  ])("$label traces past all ignored actors and restores subsequent queries", async (options) => {
    const backend = await createPhysicsBackend({
      ...options,
      gravity: { x: 0, y: 0, z: 0 },
    });
    try {
      for (const [index, y] of [8, 6, 4].entries()) {
        const id = `body-${index}`;
        backend.createBody({
          id,
          actorId: `actor-${index}`,
          motionType: "static",
          mass: 0,
          linearDamping: 0,
          angularDamping: 0,
          gravityScale: 0,
          transform: {
            position: { x: 0, y, z: 0 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
          },
        });
        for (const suffix of index === 0 ? ["a", "b"] : ["a"]) {
          backend.createCollider({
            id: `${id}-${suffix}`,
            bodyId: id,
            shape: options.kind === "2d"
              ? { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }
              : { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
            friction: 0.5,
            restitution: 0,
            isTrigger: false,
            layer: 1,
            mask: 0xffffffff,
          });
        }
      }
      backend.step(1 / 60);
      const start = { x: 0, y: 10, z: 0 };
      const end = { x: 0, y: 0, z: 0 };
      expect(backend.lineTrace(start, end).actorId).toBe("actor-0");
      const hit = backend.lineTrace(start, end, {
        ignoreActorIds: ["actor-0", "actor-1"],
      });
      expect(hit.actorId).toBe("actor-2");
      expect(hit.distance).toBeCloseTo(5.5, 2);
      expect(backend.lineTrace(start, end, {
        ignoreActorIds: ["actor-0", "actor-1", "actor-2"],
      }).hit).toBe(false);
      // A kept set (a collision channel's list) is ignored too, alone or beside the caller's own ids.
      expect(backend.lineTrace(start, end, { ignoreActorSet: new Set(["actor-0"]) }).actorId).toBe("actor-1");
      expect(backend.lineTrace(start, end, {
        ignoreActorIds: ["actor-0"],
        ignoreActorSet: new Set(["actor-1"]),
      }).actorId).toBe("actor-2");
      expect(backend.lineTrace(start, end, {
        ignoreActorIds: ["actor-2"],
        ignoreActorSet: new Set(["actor-0", "actor-1"]),
      }).hit).toBe(false);
      expect(backend.lineTrace(start, end).actorId).toBe("actor-0");
    } finally {
      backend.dispose();
    }
  });

  it("leaves the Havok shapes of ignored actors the trace never reaches untouched", async () => {
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
    try {
      const staticBox = (id: string, x: number, y: number) => {
        backend.createBody({ id, actorId: id, motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0,
          gravityScale: 0, transform: { position: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
        backend.createCollider({ id: `${id}-box`, bodyId: id, shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
          friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      };
      const ignored = Array.from({ length: 50 }, (_, index) => `aside-${index}`);
      ignored.forEach((id, index) => staticBox(id, 10 + index * 2, 4));
      staticBox("target", 0, 4);
      backend.step(1 / 60);
      const havok = backend.havok;
      const setFilterInfo = vi.spyOn(havok, "HP_Shape_SetFilterInfo");
      expect(backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }, { ignoreActorIds: ignored }).actorId)
        .toBe("target");
      // A long kept set (a collision channel's list) is peeled the same way.
      expect(backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }, { ignoreActorSet: new Set(ignored) }).actorId)
        .toBe("target");
      expect(setFilterInfo).not.toHaveBeenCalled();
      setFilterInfo.mockRestore();
      // The caller's own ids are peeled beside a long kept set.
      staticBox("floor", 0, 1);
      backend.step(1 / 60);
      expect(backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 },
        { ignoreActorIds: ["target"], ignoreActorSet: new Set(ignored) }).actorId).toBe("floor");
      expect(backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 },
        { ignoreActorIds: ignored, ignoreActorSet: new Set(["target"]) }).actorId).toBe("floor");
      expect(backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }).actorId).toBe("target");
    } finally {
      backend.dispose();
    }
  });
});

describe("Havok ignored-actor query cost", () => {
  it("sweeps out of its own actor with one penetration probe and one cast", async () => {
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
    try {
      for (const [id, y] of [["self", 0], ["floor", -3]] as const) {
        backend.createBody({ id, actorId: id, motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0,
          gravityScale: 0, transform: { position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
        backend.createCollider({ id: `${id}-box`, bodyId: id, shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
          friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      }
      backend.step(1 / 60);
      const proximity = vi.spyOn(backend.havok, "HP_World_ShapeProximityWithCollector");
      const cast = vi.spyOn(backend.havok, "HP_World_ShapeCastWithCollector");
      const pose = (y: number) => ({ position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
      const hit = backend.shapeSweep({ kind: "box", halfExtents: { x: 0.25, y: 0.25, z: 0.25 } }, pose(0), pose(-5), { ignoreActorIds: ["self"] });
      expect(hit.actorId).toBe("floor");
      expect([proximity.mock.calls.length, cast.mock.calls.length]).toEqual([1, 1]);
    } finally {
      backend.dispose();
    }
  });
});

describe("Line Trace exclusions after collider changes", () => {
  it.each([
    { label: "software 3D", preferSoftware: true },
    { label: "Havok 3D", preferSoftware: false },
  ])("$label masks hosted, retyped and recreated shapes added after earlier queries", async (options) => {
    const backend = await createPhysicsBackend({
      ...options, kind: "3d", gravity: { x: 0, y: 0, z: 0 },
    });
    const body = (id: string, y: number) => backend.createBody({ id, actorId: `${id}-actor`, motionType: "static", mass: 0,
      linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    const box = (id: string, bodyId: string, extra: Partial<ColliderDesc> = {}) => backend.createCollider({
      id, bodyId, shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff, ...extra });
    const trace = (query?: LineTraceOptions) => {
      backend.step(1 / 60);
      return backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }, query);
    };
    const ignoreTop = { ignoreActorIds: ["top-actor"] };
    try {
      body("top", 6);
      box("top-box", "top");
      body("low", 2);
      box("low-box", "low");
      expect(trace(ignoreTop).actorId).toBe("low-actor");
      // A shape hosted on the low body for the ignored actor is excluded with the actor's own.
      box("hosted", "low", { actorId: "top-actor", translation: { x: 0, y: 2, z: 0 } });
      expect(trace().actorId).toBe("top-actor");
      expect(trace(ignoreTop)).toMatchObject({ actorId: "low-actor", distance: expect.closeTo(7.5, 3) });
      // The same shape turned into a trigger leaves solid-only queries and returns to them.
      box("low-box", "low", { isTrigger: true });
      expect(trace({ ...ignoreTop, includeTriggers: false }).hit).toBe(false);
      expect(trace(ignoreTop).actorId).toBe("low-actor");
      box("low-box", "low");
      expect(trace({ ...ignoreTop, includeTriggers: false }).actorId).toBe("low-actor");
      // A recreated body takes the same exclusions, and nothing stays masked afterwards.
      backend.destroyBody("low");
      expect(trace(ignoreTop).hit).toBe(false);
      body("low", 2);
      box("low-box", "low", { isTrigger: true });
      expect(trace({ ...ignoreTop, includeTriggers: false }).hit).toBe(false);
      expect(trace(ignoreTop).actorId).toBe("low-actor");
      expect(trace().actorId).toBe("top-actor");
    } finally {
      backend.dispose();
    }
  });
});

describe("Trigger-only queries", () => {
  it.each([
    { label: "software 3D", kind: "3d" as const, preferSoftware: true },
    { label: "Havok 3D", kind: "3d" as const, preferSoftware: false },
    { label: "Rapier 2D", kind: "2d" as const, preferSoftware: false },
  ])("$label hit only trigger shapes, past every solid shape in front of them", async (options) => {
    const backend = await createPhysicsBackend({
      ...options, gravity: { x: 0, y: 0, z: 0 },
    });
    const body = (id: string, y: number) => backend.createBody({ id, actorId: id, motionType: "static", mass: 0,
      linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    const box = (id: string, bodyId: string, isTrigger: boolean, y = 0) => backend.createCollider({
      id, bodyId, translation: { x: 0, y, z: 0 }, friction: 0.5, restitution: 0, isTrigger, layer: 1, mask: 0xffffffff,
      shape: options.kind === "2d" ? { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }
        : { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } });
    const sweepShape = options.kind === "2d" ? { kind: "circle" as const, radius: 0.1 } : { kind: "sphere" as const, radius: 0.1 };
    const pose = (y: number) => ({ position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    const sorted = (ids: string[]) => [...ids].sort();
    try {
      // Top to bottom: two solids, a body whose solid shape is above its trigger shape, a solid, a trigger.
      body("solid-a", 8);
      box("solid-a-box", "solid-a", false);
      body("solid-b", 7);
      box("solid-b-box", "solid-b", false);
      body("gate", 5);
      box("gate-solid", "gate", false, 0.5);
      box("gate-trigger", "gate", true, -0.5);
      body("solid-c", 3);
      box("solid-c-box", "solid-c", false);
      body("low", 2);
      box("low-trigger", "low", true);
      backend.step(1 / 60);
      const trace = (query?: LineTraceOptions) => backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }, query);
      const sweep = (query?: LineTraceOptions) => backend.shapeSweep(sweepShape, pose(10), pose(0), query);
      const overlap = (query?: LineTraceOptions, y = 5, radius = 4.2) =>
        sorted(backend.sphereOverlap({ x: 0, y, z: 0 }, radius, query).actorIds);
      const only = { onlyTriggers: true };
      const behindGate = { onlyTriggers: true, ignoreActorIds: ["gate"] };

      expect(trace(only)).toMatchObject({ actorId: "gate", distance: expect.closeTo(5, 2) });
      expect(sweep(only).actorId).toBe("gate");
      expect(overlap(only)).toEqual(["gate", "low"]);
      expect(trace(behindGate)).toMatchObject({ actorId: "low", distance: expect.closeTo(7.5, 2) });
      expect(sweep(behindGate).actorId).toBe("low");
      expect(overlap(behindGate)).toEqual(["low"]);
      expect(trace({ ...only, ignoreActorIds: ["gate", "low"] }).hit).toBe(false);
      expect(sweep({ ...only, ignoreActorIds: ["gate", "low"] }).hit).toBe(false);
      // Only solid shapes are in range here.
      expect(overlap(only, 8, 0.1)).toEqual([]);
      expect(overlap(undefined, 8, 0.1)).toEqual(["solid-a"]);
      // Trigger-only wins over a request to leave triggers out.
      expect(trace({ ...only, includeTriggers: false }).actorId).toBe("gate");
      // Nothing the queries masked stays masked.
      expect(trace().actorId).toBe("solid-a");
      expect(sweep().actorId).toBe("solid-a");
      expect(trace({ ignoreActorIds: ["solid-a", "solid-b"] })).toMatchObject({ actorId: "gate", distance: expect.closeTo(4, 2) });
      expect(trace({ includeTriggers: false, ignoreActorIds: ["solid-a", "solid-b", "gate"] }).actorId).toBe("solid-c");
    } finally { backend.dispose(); }
  });
});

describe("Line Trace surface normals", () => {
  it.each([
    { label: "software 3D", kind: "3d" as const, preferSoftware: true },
    { label: "Rapier 2D", kind: "2d" as const, preferSoftware: false },
  ])("$label returns the contacted face normal", async (options) => {
    const backend = await createPhysicsBackend({
      ...options, gravity: { x: 0, y: 0, z: 0 },
    });
    try {
      backend.createBody({ id: "box", actorId: "box", motionType: "static", mass: 0,
        linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
      backend.createCollider({ id: "shape", bodyId: "box",
        shape: options.kind === "2d"
          ? { kind: "box2d", halfExtents: { x: 1, y: 1 } }
          : { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } },
        friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      for (const [start, expected] of [
        [{ x: -3, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }],
        [{ x: 3, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }],
        [{ x: 0, y: -3, z: 0 }, { x: 0, y: -1, z: 0 }],
      ] as const) {
        const hit = backend.lineTrace(start, { x: 0, y: 0, z: 0 });
        expect(hit.hit).toBe(true);
        expect(hit.distance).toBeCloseTo(2, 4);
        expect(hit.normal?.x).toBeCloseTo(expected.x, 4);
        expect(hit.normal?.y).toBeCloseTo(expected.y, 4);
        expect(hit.normal?.z).toBeCloseTo(expected.z, 4);
      }
    } finally { backend.dispose(); }
  });
});

describe("Sphere Overlap", () => {
  it.each([
    { label: "software 3D", kind: "3d" as const, preferSoftware: true },
    { label: "Havok 3D", kind: "3d" as const, preferSoftware: false },
    { label: "Rapier 2D", kind: "2d" as const, preferSoftware: false },
  ])("$label lists each body and shape owner once and skips triggers on request", async (options) => {
    const backend = await createPhysicsBackend({
      ...options, gravity: { x: 0, y: 0, z: 0 },
    });
    const body = (id: string, x: number) => backend.createBody({ id, actorId: id, motionType: "static", mass: 0,
      linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    const box = (id: string, bodyId: string, y: number, isTrigger = false, actorId?: string) => backend.createCollider({
      id, bodyId, ...(actorId ? { actorId } : {}),
      shape: options.kind === "2d" ? { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }
        : { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      translation: { x: 0, y, z: 0 }, friction: 0.5, restitution: 0, isTrigger, layer: 1, mask: 0xffffffff });
    try {
      body("pair", 0);
      box("pair-a", "pair", 0);
      box("pair-b", "pair", 0.2);
      // Shapes hosted for another actor list that owner once, on the host's body.
      box("held-a", "pair", 0.1, false, "held");
      box("held-b", "pair", -0.1, false, "held");
      // A solid shape out of range and a trigger at the query point.
      body("mixed", 10);
      box("mixed-solid", "mixed", 5);
      box("mixed-trigger", "mixed", 0, true);
      backend.step(1 / 60);
      // Owners on one body come in backend order.
      const owners = ({ actorIds, bodyIds }: { actorIds: string[]; bodyIds: string[] }) =>
        actorIds.map((actorId, index) => `${actorId}@${bodyIds[index]}`).sort();
      expect(owners(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.1))).toEqual(["held@pair", "pair@pair"]);
      expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.1, { ignoreActorIds: ["pair"] }))
        .toEqual({ actorIds: ["held"], bodyIds: ["pair"] });
      expect(backend.sphereOverlap({ x: 10, y: 0, z: 0 }, 0.1).actorIds).toEqual(["mixed"]);
      expect(backend.sphereOverlap({ x: 10, y: 0, z: 0 }, 0.1, { includeTriggers: false }).actorIds).toEqual([]);
    } finally { backend.dispose(); }
  });

  it("Havok 3D lists the bodies it finds in creation order, a recreated body last", async () => {
    const backend = await createPhysicsBackend({
      kind: "3d", gravity: { x: 0, y: 0, z: 0 },
    });
    const spawn = (id: string) => {
      backend.createBody({ id, actorId: `actor-${id}`, motionType: "static", mass: 0,
        linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
      backend.createCollider({ id: `${id}-col`, bodyId: id,
        shape: { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } },
        friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    };
    try {
      for (const id of ["delta", "alpha", "charlie", "bravo"]) spawn(id);
      backend.step(1 / 60);
      const inside = { x: 0, y: 0, z: 0 };
      expect(backend.sphereOverlap(inside, 0.1).bodyIds).toEqual(["delta", "alpha", "charlie", "bravo"]);
      backend.destroyBody("alpha");
      spawn("alpha");
      backend.step(1 / 60);
      const found = backend.sphereOverlap(inside, 0.1);
      expect(found.bodyIds).toEqual(["delta", "charlie", "bravo", "alpha"]);
      expect(found.actorIds).toEqual(["actor-delta", "actor-charlie", "actor-bravo", "actor-alpha"]);
    } finally { backend.dispose(); }
  });

  it.each([
    { label: "Havok 3D", kind: "3d" as const },
    { label: "Rapier 2D", kind: "2d" as const },
  ])("$label tests collider shapes, not their bounds", async (options) => {
    const backend = await createPhysicsBackend({
      ...options, gravity: { x: 0, y: 0, z: 0 },
    });
    const angle = Math.PI / 4;
    try {
      backend.createBody({ id: "diamond", actorId: "diamond", motionType: "static", mass: 0,
        linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) } } });
      backend.createCollider({ id: "diamond-col", bodyId: "diamond",
        shape: options.kind === "2d" ? { kind: "box2d", halfExtents: { x: M, y: M } }
          : { kind: "box", halfExtents: { x: M, y: M, z: M } },
        friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      backend.step(1 / 60);
      // A 2 m box turned 45°. Inside its bounds (±√2 m), outside the box itself (|x| + |y| > √2 m).
      expect(backend.sphereOverlap({ x: 1.2 * M, y: 1.2 * M, z: 0 }, 0.05 * M).actorIds).toEqual([]);
      expect(backend.sphereOverlap({ x: 1.2 * M, y: 0, z: 0 }, 0.05 * M).actorIds).toEqual(["diamond"]);
      // Reaching the corner from outside within the radius.
      expect(backend.sphereOverlap({ x: 1.6 * M, y: 0, z: 0 }, 0.2 * M).actorIds).toEqual(["diamond"]);
    } finally { backend.dispose(); }
  });
});

describe("queries and Block responses", () => {
  it.each([
    { label: "Havok 3D", kind: "3d" as const },
    { label: "Rapier 2D", kind: "2d" as const },
  ])("$label traces and overlaps find colliders whose Block responses are all off", async ({ kind }) => {
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
    const place = (id: string, x: number, mask: number, overlapMask: number) => {
      backend.createBody({ id, actorId: id, motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
      backend.createCollider({ id: `${id}:shape`, bodyId: id, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask, overlapMask,
        shape: kind === "3d" ? { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } } : { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } });
    };
    try {
      place("ghost", 2 * M, 0, 0);
      place("overlapper", 5 * M, 0, 0xffffffff);
      backend.step(1 / 60);
      const ray = (from: number, to: number, options?: LineTraceOptions) =>
        backend.lineTrace({ x: from * M, y: 0, z: 0 }, { x: to * M, y: 0, z: 0 }, options).actorId;
      // Ignore on every layer, and Overlap only: neither blocks, but both are there to be found (All and Solid).
      expect(ray(0, 10)).toBe("ghost");
      expect(ray(0, 10, { includeTriggers: false })).toBe("ghost");
      expect(ray(3, 10)).toBe("overlapper");
      expect(backend.sphereOverlap({ x: 2 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual(["ghost"]);
      expect(backend.sphereOverlap({ x: 5 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual(["overlapper"]);
    } finally { backend.dispose(); }
  });
});

describe("a trace that starts inside a collider", () => {
  it.each([
    { label: "software 3D", kind: "3d" as const, preferSoftware: true },
    { label: "Havok 3D", kind: "3d" as const, preferSoftware: false },
    { label: "software 2D", kind: "2d" as const, preferSoftware: true },
    { label: "Rapier 2D", kind: "2d" as const, preferSoftware: false },
  ])("$label hits it at the start, distance 0, its normal facing back along the trace, and passes when it is ignored", async (options) => {
    const backend = await createPhysicsBackend({ ...options, gravity: { x: 0, y: 0, z: 0 } });
    const place = (id: string, x: number) => {
      backend.createBody({ id, actorId: id, motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
      backend.createCollider({ id: `${id}:shape`, bodyId: id, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
        shape: options.kind === "3d" ? { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } } : { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } });
    };
    try {
      place("shooter", 0);
      place("wall", 5 * M);
      backend.step(1 / 60);
      for (const start of [{ x: 0, y: 0, z: 0 }, { x: 0.2 * M, y: 0.1 * M, z: 0 }]) {
        const hit = backend.lineTrace(start, { x: 10 * M, y: start.y, z: 0 });
        expect(hit).toMatchObject({ hit: true, actorId: "shooter", distance: 0, location: start });
        expect(hit.normal!.x).toBeCloseTo(-1, 5);
        expect(hit.normal!.y).toBeCloseTo(0, 5);
        expect(hit.normal!.z).toBeCloseTo(0, 5);
      }
      const past = backend.lineTrace({ x: 0, y: 0, z: 0 }, { x: 10 * M, y: 0, z: 0 }, { ignoreActorIds: ["shooter"] });
      expect(past.actorId).toBe("wall");
      expect(past.distance).toBeCloseTo(4.5 * M, 1);
      // The camera's own rays pass out of a collider they start inside (3D).
      if (options.kind === "3d") {
        expect(backend.lineTrace({ x: 0, y: 0, z: 0 }, { x: 10 * M, y: 0, z: 0 }, { passStartInside: true }).actorId).toBe("wall");
      }
    } finally { backend.dispose(); }
  });
});

describe("trace precision", () => {
  const roundBody = async (kind: "3d" | "2d", shape: ColliderDesc["shape"]) => {
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
    backend.createBody({ id: "round", actorId: "round", motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    backend.createCollider({ id: "round:shape", bodyId: "round", shape, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    backend.step(1 / 60);
    return backend;
  };

  it.each([
    { label: "Havok 3D", kind: "3d" as const, shape: { kind: "sphere", radius: 0.5 * M } as const },
    { label: "Rapier 2D", kind: "2d" as const, shape: { kind: "circle", radius: 0.5 * M } as const },
  ])("$label finds a 50 cm ball's surface and normal from a 200 km ray", async ({ kind, shape }) => {
    const backend = await roundBody(kind, shape);
    try {
      const hit = backend.lineTrace({ x: 1e7, y: 0, z: 0 }, { x: -1e7, y: 0, z: 0 });
      expect(hit.hit).toBe(true);
      expect(hit.location!.x).toBeCloseTo(0.5 * M, 0);
      expect(hit.distance).toBeCloseTo(1e7 - 0.5 * M, 0);
      expect(hit.normal!.x).toBeCloseTo(1, 3);
      expect(hit.normal!.y).toBeCloseTo(0, 3);
    } finally { backend.dispose(); }
  });

  it("Havok gives a cylinder's side the normal of a round side", async () => {
    const backend = await roundBody("3d", { kind: "cylinder", radius: 0.5 * M, height: 1 * M });
    try {
      for (const angle of [0, 0.3, 1.1]) {
        const dir = { x: Math.cos(angle), z: Math.sin(angle) };
        const hit = backend.lineTrace({ x: dir.x * 5 * M, y: 0.1 * M, z: dir.z * 5 * M }, { x: 0, y: 0.1 * M, z: 0 });
        expect(hit.hit).toBe(true);
        expect(hit.normal!.x).toBeCloseTo(dir.x, 3);
        expect(hit.normal!.y).toBeCloseTo(0, 3);
        expect(hit.normal!.z).toBeCloseTo(dir.z, 3);
        expect(Math.hypot(hit.location!.x, hit.location!.z)).toBeCloseTo(0.5 * M, -0.5);
      }
      // The flat ends keep their own normal.
      expect(backend.lineTrace({ x: 0.1 * M, y: 5 * M, z: 0 }, { x: 0.1 * M, y: 0, z: 0 }).normal!.y).toBeCloseTo(1, 3);
    } finally { backend.dispose(); }
  });
});
