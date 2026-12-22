import { describe, expect, it } from "vitest";
import { createPhysicsBackend, createSoftwarePhysicsBackend, type ColliderDesc } from "./index";

describe("32-bit collision membership and masks", () => {
  it.each(["rapier", "software"] as const)("%s applies both masks to contacts and trigger pairs, including high bits", async (kind) => {
    for (const isTrigger of [false, true]) {
      const backend = kind === "rapier"
        ? await createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: 0, z: 0 } })
        : createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
      try {
        for (const id of ["a", "b"]) backend.createBody({ id, actorId: id, motionType: id === "a" ? "dynamic" : "static",
          mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
          transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
        const a: ColliderDesc = { id: "shape-a", bodyId: "a", shape: { kind: "box2d", halfExtents: { x: 1, y: 1 } },
          layer: 1 << 20, mask: 1 << 31, friction: 0, restitution: 0, isTrigger };
        const b: ColliderDesc = { ...a, id: "shape-b", bodyId: "b", layer: 1 << 31, mask: 0, isTrigger: false };
        backend.createCollider(a); backend.createCollider(b);
        backend.step(1 / 60);
        expect(backend.pollContacts()).toEqual([]);
        backend.applyColliderChanges("b", { upsert: [{ ...b, mask: 1 << 20 }], remove: [] });
        backend.step(1 / 60);
        expect(backend.pollContacts()).toContainEqual(expect.objectContaining({
          kind: isTrigger ? "overlapBegin" : "hit", actorAId: "a", actorBId: "b",
        }));
      } finally { backend.dispose(); }
    }
  });

  const create = (kind: "rapier" | "software" | "havok") => kind === "rapier"
    ? createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: 0, z: 0 } })
    : kind === "havok"
      ? createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } })
      : Promise.resolve(createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 }));
  const pair = async (kind: "rapier" | "software" | "havok", b: Partial<ColliderDesc>) => {
    const backend = await create(kind);
    for (const id of ["a", "b"]) backend.createBody({ id, actorId: id, motionType: id === "a" ? "dynamic" : "static",
      mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: id === "a" ? 0.5 : 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    const a: ColliderDesc = { id: "shape-a", bodyId: "a",
      shape: kind === "havok" ? { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } } : { kind: "box2d", halfExtents: { x: 1, y: 1 } },
      layer: 1, mask: 0xffffffff, friction: 0, restitution: 0, isTrigger: false };
    const other: ColliderDesc = { ...a, id: "shape-b", bodyId: "b", ...b };
    backend.createCollider(a); backend.createCollider(other);
    for (let i = 0; i < 5; i++) backend.step(1 / 60);
    return { backend, other, events: backend.pollContacts() };
  };

  it.each(["rapier", "software", "havok"] as const)("%s reports an Overlap response as an overlap without blocking", async (kind) => {
    // a blocks b's layer; b only overlaps a's: the pair overlaps.
    const { backend, other, events } = await pair(kind, { layer: 2, mask: 0, overlapMask: 1 });
    try {
      expect(events).toContainEqual(expect.objectContaining({ kind: "overlapBegin", actorAId: "a", actorBId: "b" }));
      expect(events.some((event) => event.kind === "hit")).toBe(false);
      expect(backend.getBodyTransform("a")?.position.x).toBeCloseTo(0.5, 5);
      backend.applyColliderChanges("b", { upsert: [{ ...other, overlapMask: 0 }], remove: [] });
      for (let i = 0; i < 2; i++) backend.step(1 / 60);
      expect(backend.pollContacts()).toContainEqual(expect.objectContaining({ kind: "overlapEnd", actorAId: "a", actorBId: "b" }));
    } finally { backend.dispose(); }
  });

  it.each(["rapier", "software", "havok"] as const)("%s keeps a Block pair blocking when one side overlaps another layer", async (kind) => {
    const { backend, events } = await pair(kind, { layer: 2, mask: 1, overlapMask: 4 });
    try {
      expect(events.some((event) => event.kind === "hit")).toBe(true);
      expect(events.some((event) => event.kind === "overlapBegin")).toBe(false);
    } finally { backend.dispose(); }
  });
});

describe.each(["rapier", "havok"] as const)("%s: a collider's filter or trigger flag changed at run time", (kind) => {
  const still = { x: 0, y: 0, z: 0, w: 1 };
  const box = (x: number, y: number): ColliderDesc["shape"] => kind === "havok"
    ? { kind: "box", halfExtents: { x, y, z: 500 } } : { kind: "box2d", halfExtents: { x, y } };
  const floorShape = box(500, 25), crateShape = box(50, 50);
  /** `set` replaces a body's one collider under its ID, as a changed component property does. */
  const world = async (gravityY: number) => {
    const backend = await createPhysicsBackend({ kind: kind === "havok" ? "3d" : "2d", gravity: { x: 0, y: gravityY, z: 0 } });
    const set = (id: string, shape: ColliderDesc["shape"], policy: Partial<ColliderDesc> = {}) => backend.applyColliderChanges(id, {
      upsert: [{ id: `${id}-shape`, bodyId: id, shape, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff, ...policy }], remove: [] });
    const add = (id: string, motionType: "static" | "kinematic" | "dynamic", y: number, shape: ColliderDesc["shape"], policy?: Partial<ColliderDesc>) => {
      backend.createBody({ id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
        transform: { position: { x: 0, y, z: 0 }, rotation: still } });
      set(id, shape, policy);
    };
    const run = (steps: number) => Array.from({ length: steps }, () => {
      backend.step(1 / 60);
      return backend.pollContacts().filter((event) => event.kind !== "hit").map((event) => event.kind);
    }).flat();
    return { backend, set, add, run, height: (id: string) => backend.getBodyTransform(id)!.position.y };
  };

  it("drops a crate asleep on a floor that stops blocking, and holds one a centimetre above a floor that blocks again", async () => {
    const { backend, set, add, run, height } = await world(-981);
    try {
      add("floor", "static", -25, floorShape);
      add("crate", "dynamic", 50, crateShape);
      run(300);
      expect(height("crate")).toBeCloseTo(50, 0);
      set("floor", floorShape, { mask: 0 });
      run(60);
      expect(height("crate")).toBeLessThan(-100);
      backend.teleportBody("crate", { position: { x: 0, y: 51, z: 0 }, rotation: still }, { velocity: "reset" });
      set("floor", floorShape);
      run(60);
      expect(height("crate")).toBeCloseTo(50, 0);
    } finally { backend.dispose(); }
  });

  it("ends and begins the overlap of an actor standing in a trigger as it is switched, and nothing on other writes", async () => {
    const { backend, set, add, run } = await world(0);
    try {
      add("zone", "static", 0, crateShape, { isTrigger: true });
      add("hero", "kinematic", 10, crateShape);
      expect(run(3)).toEqual(["overlapBegin"]);
      set("zone", crateShape, { isTrigger: true, friction: 1 });
      expect(run(3)).toEqual([]);
      set("zone", crateShape, { isTrigger: true, mask: 0 });
      expect(run(3)).toEqual(["overlapEnd"]);
      set("zone", crateShape, { isTrigger: true });
      expect(run(3)).toEqual(["overlapBegin"]);
      // Still overlapping under the new layer: the pair restarts, once.
      set("hero", crateShape, { layer: 2 });
      expect(run(3)).toEqual(["overlapEnd", "overlapBegin"]);
      backend.destroyBody("hero");
      expect(run(2)).toEqual(["overlapEnd"]);
    } finally { backend.dispose(); }
  });

  it("goes on simulating and tracing once the last body that overlaps instead of blocking is gone", async () => {
    const { backend, add, run, height } = await world(-981);
    try {
      add("floor", "static", -25, floorShape);
      add("crate", "dynamic", 100, crateShape);
      add("coin", "static", 100, crateShape, { mask: 0, overlapMask: 0xffffffff });
      expect(run(5)).toEqual(["overlapBegin"]);
      backend.destroyBody("coin");
      expect(run(120)).toEqual(["overlapEnd"]);
      expect(height("crate")).toBeCloseTo(50, 0);
      expect(backend.lineTrace({ x: 0, y: 500, z: 0 }, { x: 0, y: -500, z: 0 }).actorId).toBe("crate");
    } finally { backend.dispose(); }
  });

  it("keeps a character standing on a floor whose layer changes", async () => {
    const { backend, set, add, run, height } = await world(-981);
    try {
      add("floor", "static", -25, floorShape);
      add("hero", "kinematic", 51, crateShape);
      backend.createCharacterController({ id: "hero", bodyId: "hero", offset: 1, groundSnapDistance: 10, radius: 40, height: 100 });
      const stand = () => backend.moveCharacter("hero", { x: 0, y: -2, z: 0 }, 1 / 60)!.grounded;
      for (let i = 0; i < 3; i++) { stand(); run(1); }
      const standing = height("hero");
      set("floor", floorShape, { layer: 2 });
      expect(stand()).toBe(true);
      run(1);
      expect(stand()).toBe(true);
      expect(height("hero")).toBeCloseTo(standing, 1);
    } finally { backend.dispose(); }
  });
});
