import { describe, expect, it, vi } from "vitest";
import { HavokPhysicsBackend } from "./havok-backend";
import { createPhysicsBackend, type PhysicsBackend, type PhysicsContactEvent } from "./index";
import { UNITS_PER_METRE } from "@haptic/core";

/** Positions, sizes and speeds below are written in metres and scaled to world units (centimetres). */
const M = UNITS_PER_METRE;
const metres = (v: { x?: number; y?: number; z?: number }) =>
  Object.fromEntries(Object.entries(v).map(([axis, value]) => [axis, (value as number) * M]));

const identity = { x: 0, y: 0, z: 0, w: 1 };

function spawn(
  backend: PhysicsBackend,
  id: string,
  motionType: "static" | "dynamic" | "kinematic",
  position: { x: number; y: number; z: number },
  shape: Parameters<PhysicsBackend["createCollider"]>[0]["shape"],
  options: { reportContacts?: boolean; isTrigger?: boolean } = {},
) {
  backend.createBody({
    id, actorId: `actor-${id}`, motionType, mass: motionType === "static" ? 0 : 1,
    linearDamping: 0, angularDamping: 0, gravityScale: 0,
    transform: { position: metres(position) as typeof position, rotation: identity },
    ...(options.reportContacts === undefined ? {} : { reportContacts: options.reportContacts }),
  });
  backend.createCollider({
    id: `${id}-collider`, bodyId: id, friction: 0.5, restitution: 0,
    shape: shape.kind === "sphere" ? { ...shape, radius: shape.radius * M }
      : shape.kind === "box" ? { ...shape, halfExtents: { x: shape.halfExtents.x * M, y: shape.halfExtents.y * M, z: shape.halfExtents.z * M } }
        : shape.kind === "box2d" ? { ...shape, halfExtents: { x: shape.halfExtents.x * M, y: shape.halfExtents.y * M } } : shape,
    isTrigger: options.isTrigger ?? false, layer: 1, mask: 0xffffffff,
  });
}

/** A ball held against a floor by a constant downward speed, so it stays awake and in contact. */
async function ballOnFloor(floor: boolean | undefined, ball: boolean | undefined) {
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  spawn(backend, "floor", "static", { x: 0, y: -0.5, z: 0 }, { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } }, { reportContacts: floor });
  spawn(backend, "ball", "dynamic", { x: 0, y: 0.24, z: 0 }, { kind: "sphere", radius: 0.25 }, { reportContacts: ball });
  return backend;
}

function pressAndCountHits(backend: PhysicsBackend, steps: number): number {
  let hits = 0;
  for (let step = 0; step < steps; step++) {
    backend.setBodyLinearVelocity("ball", metres({ y: -1 }));
    backend.step(1 / 60);
    hits += backend.pollContacts().filter((event) => event.kind === "hit").length;
  }
  return hits;
}

describe("Havok contact reporting", () => {
  it.each([
    { floor: true, ball: true, reported: true },
    { floor: undefined, ball: undefined, reported: true },
    { floor: false, ball: true, reported: true },
    { floor: true, ball: false, reported: true },
    { floor: false, ball: false, reported: false },
  ])("reports a hit when either body reports (floor $floor, ball $ball)", async ({ floor, ball, reported }) => {
    const backend = await ballOnFloor(floor, ball);
    try {
      const hits = pressAndCountHits(backend, 30);
      if (reported) expect(hits).toBeGreaterThan(0);
      else expect(hits).toBe(0);
    } finally { backend.dispose(); }
  });

  it("follows setContactReporting for the actor's bodies while a contact stays open", async () => {
    const backend = await ballOnFloor(true, true);
    try {
      expect(pressAndCountHits(backend, 20)).toBeGreaterThan(0);
      backend.setContactReporting!("actor-floor", false);
      backend.setContactReporting!("actor-ball", false);
      backend.pollContacts();
      expect(pressAndCountHits(backend, 20)).toBe(0);
      backend.setContactReporting!("actor-ball", true);
      expect(pressAndCountHits(backend, 20)).toBeGreaterThan(0);
      // An actor without bodies is not an error.
      expect(() => backend.setContactReporting!("nobody", false)).not.toThrow();
    } finally { backend.dispose(); }
  });

  it("changes a body's reporting only after its open trigger overlap ends", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
    try {
      spawn(backend, "zone", "static", { x: 0, y: 0, z: 0 }, { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } }, { isTrigger: true });
      spawn(backend, "wall", "static", { x: 4, y: 0, z: 0 }, { kind: "box", halfExtents: { x: 0.5, y: 2, z: 2 } }, { reportContacts: false });
      spawn(backend, "mover", "dynamic", { x: -3, y: 0, z: 0 }, { kind: "sphere", radius: 0.25 });
      const overlaps: string[] = [];
      let hits = 0;
      for (let step = 0; step < 300; step++) {
        // The mover crosses the zone from step ~52 to ~128; muting it in the middle must not end that overlap.
        if (step === 100) backend.setContactReporting!("actor-mover", false);
        backend.setBodyLinearVelocity("mover", metres({ x: 2 }));
        backend.step(1 / 60);
        for (const event of backend.pollContacts()) {
          if (event.kind === "hit") hits++;
          else overlaps.push(`${step >= 120 ? "late" : "early"} ${event.kind}`);
        }
      }
      // One begin on the way in, one end only at the real exit, and no hits once the muting took effect at the wall.
      expect(overlaps).toEqual(["early overlapBegin", "late overlapEnd"]);
      expect(hits).toBe(0);
    } finally { backend.dispose(); }
  });

  it("keeps overlap begin and end events when no body reports contacts", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
    try {
      spawn(backend, "zone", "static", { x: 0, y: 0, z: 0 }, { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } },
        { reportContacts: false, isTrigger: true });
      spawn(backend, "mover", "dynamic", { x: -3, y: 0, z: 0 }, { kind: "sphere", radius: 0.25 }, { reportContacts: false });
      backend.setBodyLinearVelocity("mover", metres({ x: 2 }));
      const seen: PhysicsContactEvent["kind"][] = [];
      for (let step = 0; step < 300; step++) {
        backend.step(1 / 60);
        for (const event of backend.pollContacts()) seen.push(event.kind);
      }
      expect(seen).toEqual(["overlapBegin", "overlapEnd"]);
    } finally { backend.dispose(); }
  });

  // The drain reads Havok's native event structs at fixed offsets for @babylonjs/havok 1.3.14; a version that moves a
  // field must fail here rather than report wrong actors or points.
  it("decodes native collision and trigger events into their bodies, contact point and normal, also after the WASM heap grows", async () => {
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
    try {
      spawn(backend, "ground", "static", { x: 0, y: -0.5, z: 0 }, { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } });
      spawn(backend, "zone", "static", { x: 1.5, y: 0, z: -2 }, { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } }, { isTrigger: true });
      spawn(backend, "ball", "dynamic", { x: 1.5, y: 0.24, z: -2 }, { kind: "sphere", radius: 0.25 });
      const pressAndPoll = () => {
        backend.setBodyLinearVelocity("ball", metres({ x: 0, y: -1, z: 0 }));
        backend.step(1 / 60);
        return backend.pollContacts();
      };
      const expectHit = (events: PhysicsContactEvent[]) => {
        const hit = events.find((event) => event.kind === "hit");
        expect(hit).toMatchObject({ actorAId: "actor-ball", actorBId: "actor-ground", colliderAId: "ball-collider", colliderBId: "ground-collider" });
        expect(hit!.location!.x / M).toBeCloseTo(1.5, 3);
        expect(hit!.location!.z / M).toBeCloseTo(-2, 3);
        expect(Math.abs(hit!.location!.y / M)).toBeLessThan(0.02);
        // From the ball (A) into the ground (B).
        expect(hit!.normal!.x).toBeCloseTo(0, 4);
        expect(hit!.normal!.y).toBeCloseTo(-1, 4);
        expect(hit!.normal!.z).toBeCloseTo(0, 4);
      };
      const first = pressAndPoll();
      expectHit(first);
      expect(first.filter((event) => event.kind !== "hit")).toEqual([
        { kind: "overlapBegin", actorAId: "actor-ball", actorBId: "actor-zone", colliderAId: "ball-collider", colliderBId: "zone-collider" },
      ]);
      const heap = backend.havok.HEAPU8.buffer;
      const grown = backend.havok._malloc(heap.byteLength);
      try {
        expect(backend.havok.HEAPU8.buffer).not.toBe(heap);
        expectHit(pressAndPoll());
      } finally {
        backend.havok._free(grown);
      }
    } finally { backend.dispose(); }
  });

  it("reports a step's hits before its overlaps", async () => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
    try {
      spawn(backend, "ground", "static", { x: 0, y: -0.5, z: 0 }, { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } });
      spawn(backend, "zone", "static", { x: 0, y: 0.5, z: 0 }, { kind: "box", halfExtents: { x: 2, y: 2, z: 2 } }, { isTrigger: true });
      spawn(backend, "box", "dynamic", { x: 0, y: 0.5, z: 0 }, { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } });
      backend.setBodyLinearVelocity("box", metres({ y: -1 }));
      backend.step(1 / 60);
      // The order Babylon's HavokPlugin reported a step's events in.
      expect(backend.pollContacts().map((event) => `${event.kind}:${event.actorAId}/${event.actorBId}`)).toEqual([
        "hit:actor-box/actor-ground",
        "overlapBegin:actor-box/actor-zone",
      ]);
    } finally { backend.dispose(); }
  });

  it.each(["3d", "2d"] as const)("in %s reports hits between a kinematic body driven through a static one, every step they touch", async (kind) => {
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
    const box = (hx: number, hy: number) => kind === "3d" ? { kind: "box" as const, halfExtents: { x: hx, y: hy, z: hx } }
      : { kind: "box2d" as const, halfExtents: { x: hx, y: hy } };
    try {
      // A 1 m door driven at 2 m/s through a 1 m wall 2 m away: they touch from about step 30 to step 90.
      spawn(backend, "door", "kinematic", { x: 0, y: 0, z: 0 }, box(0.5, 0.5));
      spawn(backend, "wall", "static", { x: 2, y: 0, z: 0 }, box(0.5, 1));
      const hits: number[] = [];
      for (let step = 0; step < 90; step++) {
        backend.setBodyTargetTransform("door", { position: { x: ((step + 1) * 2 * M) / 60, y: 0, z: 0 }, rotation: identity });
        backend.step(1 / 60);
        for (const event of backend.pollContacts()) {
          if (event.kind !== "hit") continue;
          expect([event.actorAId, event.actorBId].sort()).toEqual(["actor-door", "actor-wall"]);
          hits.push(step);
        }
      }
      expect(hits.length).toBeGreaterThan(55);
      expect(hits[0]).toBeLessThan(32);
    } finally { backend.dispose(); }
  });

  it.each(["3d", "2d"] as const)("in %s a box asleep on the ground hits it every step, until it is lifted off", async (kind) => {
    const box = (x: number, y: number) => kind === "3d"
      ? { kind: "box" as const, halfExtents: { x, y, z: 1 } } : { kind: "box2d" as const, halfExtents: { x, y } };
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: -9.81 * M, z: 0 } });
    try {
      spawn(backend, "ground", "static", { x: 0, y: -0.5, z: 0 }, box(5, 0.5));
      spawn(backend, "box", "dynamic", { x: 0, y: 0.5, z: 0 }, box(0.5, 0.5));
      backend.updateBody("box", { gravityScale: 1 });
      const step = () => {
        backend.step(1 / 60);
        return backend.pollContacts().flatMap((event) => event.kind === "hit" ? [event] : []);
      };
      // It falls asleep after about a second.
      for (let i = 0; i < 180; i++) step();
      for (let i = 0; i < 60; i++) {
        const hits = step();
        expect(hits).toHaveLength(1);
        expect(hits[0]!.location.y).toBeCloseTo(0, 0);
        expect(hits[0]!.normal.y).toBeCloseTo(-1, 2);
        // A script may change the vectors it is given; the next step's are its own.
        hits[0]!.location.y = hits[0]!.normal.y = 1000;
      }
      backend.teleportBody("box", { position: { x: 0, y: 3 * M, z: 0 }, rotation: identity });
      expect([step(), step(), step()]).toEqual([[], [], []]);
    } finally { backend.dispose(); }
  });

  describe("of a kinematic body with bodies that are not dynamic", () => {
    const box = (x: number, y: number) => ({ kind: "box" as const, halfExtents: { x, y, z: x } });
    /** Silent lifts resting on a silent floor, and the actors each step's hits name. */
    async function liftsOnFloor(count: number) {
      const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } }) as HavokPhysicsBackend;
      spawn(backend, "floor", "static", { x: 0, y: -0.5, z: 0 }, box(50, 0.5), { reportContacts: false });
      for (let i = 0; i < count; i++) spawn(backend, `lift${i}`, "kinematic", { x: i * 2, y: 0.4, z: 0 }, box(0.4, 0.4), { reportContacts: false });
      const queries = vi.spyOn((backend as unknown as { queries: { kinematicTouches(): void } }).queries, "kinematicTouches");
      const step = (): string[] => {
        backend.step(1 / 60);
        return backend.pollContacts().flatMap((event) => event.kind === "hit" ? [[event.actorAId, event.actorBId].sort().join(" ")] : []).sort();
      };
      return { backend, queries, step };
    }

    it("asks for no touches while nothing solid they could touch reports", async () => {
      const { backend, queries, step } = await liftsOnFloor(3);
      try {
        // Neither a trigger nor a dynamic body that reports can be touched by this query.
        spawn(backend, "zone", "static", { x: 0, y: 0, z: 0 }, box(1, 1), { isTrigger: true });
        spawn(backend, "ball", "dynamic", { x: 20, y: 5, z: 0 }, { kind: "sphere", radius: 0.25 });
        for (let i = 0; i < 10; i++) step();
        expect(queries).not.toHaveBeenCalled();
      } finally { backend.dispose(); }
    });

    it("asks again once a reporting body stops being dynamic", async () => {
      const { backend, queries, step } = await liftsOnFloor(1);
      try {
        backend.updateBody("floor", { motionType: "dynamic" });
        backend.setContactReporting("actor-floor", true);
        step();
        expect(queries).not.toHaveBeenCalled();
        backend.updateBody("floor", { motionType: "static" });
        expect(step()).toEqual(["actor-floor actor-lift0"]);
      } finally { backend.dispose(); }
    });

    it("reports every one of the 40 bodies that one rests on", async () => {
      const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
      try {
        for (let n = 0; n < 40; n++) spawn(backend, `post${n}`, "static", { x: (n % 8) * 0.5, y: -0.1, z: Math.floor(n / 8) * 0.5 }, { kind: "box", halfExtents: { x: 0.1, y: 0.1, z: 0.1 } });
        spawn(backend, "plate", "kinematic", { x: 2, y: 0.09, z: 1 }, { kind: "box", halfExtents: { x: 3, y: 0.1, z: 3 } }, { reportContacts: true });
        for (let step = 0; step < 2; step++) {
          backend.step(1 / 60);
          expect(new Set(backend.pollContacts().flatMap((event) => event.kind === "hit" ? [event.actorBId] : []))).toEqual(new Set(Array.from({ length: 40 }, (_, n) => `actor-post${n}`)));
        }
      } finally { backend.dispose(); }
    });

    it("reports from the step after either side starts reporting until neither does", async () => {
      const { backend, step } = await liftsOnFloor(2);
      try {
        for (let i = 0; i < 5; i++) expect(step()).toEqual([]);
        backend.setContactReporting("actor-floor", true);
        for (let i = 0; i < 5; i++) expect(step()).toEqual(["actor-floor actor-lift0", "actor-floor actor-lift1"]);
        backend.setContactReporting("actor-floor", false);
        expect(step()).toEqual([]);
        backend.setContactReporting("actor-lift1", true);
        expect(step()).toEqual(["actor-floor actor-lift1"]);
        // A reporting kinematic body is heard by a silent one that touches it, and no more once it is gone.
        spawn(backend, "pusher", "kinematic", { x: 0.7, y: 1.1, z: 0 }, box(0.4, 0.4));
        expect(step()).toEqual(["actor-floor actor-lift1", "actor-lift0 actor-pusher"]);
        backend.destroyBody("pusher");
        backend.destroyBody("lift1");
        expect(step()).toEqual([]);
      } finally { backend.dispose(); }
    });
  });
});

describe("overlaps Havok does not report as a body enters the world", () => {
  /** "step kind" of every overlap event over `steps` steps; `move` sets the scene up for each one. */
  const overlaps = (backend: PhysicsBackend, steps: number, move: (step: number) => void = () => {}) => {
    const seen: string[] = [];
    for (let step = 1; step <= steps; step++) {
      move(step);
      backend.step(1 / 60);
      for (const event of backend.pollContacts()) if (event.kind !== "hit") seen.push(`${step} ${event.kind}`);
    }
    return seen;
  };
  const cube = (half: number) => ({ kind: "box" as const, halfExtents: { x: half, y: half, z: half } });
  const world = () => createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  const at = (x: number) => ({ position: { x: x * M, y: 0, z: 0 }, rotation: identity });

  it.each(["dynamic", "kinematic"] as const)("begins at once with a trigger that appears around a %s body running out of it, and ends as it gets out", async (motion) => {
    const backend = await world();
    try {
      // 6 m/s, a tenth of a metre a step.
      spawn(backend, "runner", motion, { x: 1, y: 0, z: 0 }, cube(0.5));
      let x = 1;
      const run = () => {
        x += 0.1;
        if (motion === "kinematic") backend.setBodyTargetTransform("runner", at(x));
        else backend.setBodyLinearVelocity("runner", { x: 6 * M });
      };
      expect(overlaps(backend, 5, run)).toEqual([]);
      spawn(backend, "blast", "static", { x: 0, y: 0, z: 0 }, cube(3), { isTrigger: true });
      // From 1.5 m, its back face passes the trigger's at 3.5 m: 20 steps.
      const [begin, end, ...more] = overlaps(backend, 40, run);
      expect(begin).toBe("1 overlapBegin");
      expect(["20 overlapEnd", "21 overlapEnd"]).toContain(end);
      expect(more).toEqual([]);
    } finally { backend.dispose(); }
  });

  it.each([
    ["a body teleported into a trigger", "body", "zone", 1],
    ["a trigger teleported into a solid", "zone", "body", 1],
    ["a solid placed in a passing trigger", "body", "zone", 0],
  ] as const)("begins at once for %s that it leaves again at 6 m/s", async (_name, entering, trigger, moves) => {
    const backend = await world();
    try {
      // What enters is a metre from the middle of a 6 m cube, and one of the two moves away from the other.
      const other = entering === "body" ? "zone" : "body";
      const mover = moves ? entering : other;
      spawn(backend, other, mover === other ? "dynamic" : "static", { x: 0, y: 0, z: 0 }, cube(3), { isTrigger: trigger === other });
      spawn(backend, entering, mover === entering ? "dynamic" : "static", { x: 50, y: 0, z: 0 }, cube(0.5), { isTrigger: trigger === entering });
      const move = () => backend.setBodyLinearVelocity(mover, { x: (mover === entering ? 6 : -6) * M });
      expect(overlaps(backend, 3, move)).toEqual([]);
      const at0 = backend.getBodyTransform(other)!.position.x;
      backend.teleportBody(entering, { position: { x: at0 + M, y: 0, z: 0 }, rotation: identity });
      // 2.5 m to go before its near face passes the cube's: 25 steps.
      const [begin, end, ...more] = overlaps(backend, 40, move);
      expect(begin).toBe("1 overlapBegin");
      expect(["25 overlapEnd", "26 overlapEnd"]).toContain(end);
      expect(more).toEqual([]);
    } finally { backend.dispose(); }
  });

  it.each(["spawned around it", "brought over it step by step"] as const)("begins for a crate asleep on the ground with a trigger %s, and ends once it is thrown out", async (how) => {
    const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
    try {
      spawn(backend, "ground", "static", { x: 0, y: -0.5, z: 0 }, { kind: "box", halfExtents: { x: 20, y: 0.5, z: 20 } });
      spawn(backend, "crate", "dynamic", { x: 0, y: 0.5, z: 0 }, cube(0.5));
      backend.updateBody("crate", { gravityScale: 1 });
      // It falls asleep after about a second.
      expect(overlaps(backend, 180)).toEqual([]);
      const from = how === "spawned around it" ? 0 : 5;
      spawn(backend, "blast", "static", { x: from, y: 0, z: 0 }, cube(2), { isTrigger: true });
      const seen = overlaps(backend, 60, (step) => { if (from) backend.teleportBody("blast", at(Math.max(0, from - step / 10))); });
      expect(seen).toHaveLength(1);
      // A tenth of a metre a step closes the 2.5 m between their faces in 25.
      expect(from ? ["25 overlapBegin", "26 overlapBegin"] : ["1 overlapBegin"]).toContain(seen[0]);
      backend.setBodyLinearVelocity("crate", metres({ x: 6, y: 3 }));
      const thrown = overlaps(backend, 40);
      expect(thrown).toHaveLength(1);
      // The faces part in step 26; an exit Havok reports itself comes a step later.
      expect(["26 overlapEnd", "27 overlapEnd"]).toContain(thrown[0]);
    } finally { backend.dispose(); }
  });

  // The overlap's order follows the actors' ids. The query's collector has room for 16 shapes, and returns more.
  it.each([["a-runner", false], ["z-runner", false], ["a-runner", true], ["z-runner", true]])("stays open for %s running out of a trigger that 20 other shapes stand in, until it is out (on one body: %s)", async (id, together) => {
    const run = async (others: number) => {
      const backend = await world();
      try {
        for (let n = 0; n < others; n++) {
          const place = { x: -2.5 + (n % 5) * 0.4, y: 1.5 + Math.floor(n / 5) * 0.3, z: 0 };
          if (!together || n === 0) spawn(backend, `post${n}`, "static", together ? { x: 0, y: 5, z: 0 } : place, cube(0.1));
          if (together) backend.createCollider({ id: `part${n}`, bodyId: "post0", friction: 0, restitution: 0, shape: { kind: "box", halfExtents: metres({ x: 0.1, y: 0.1, z: 0.1 }) as never }, isTrigger: false, layer: 1, mask: 0xffffffff, translation: metres({ ...place, y: place.y - 5 }) as never, rotation: identity });
        }
        spawn(backend, id, "dynamic", { x: 1, y: 0, z: 0 }, cube(0.5));
        backend.setBodyLinearVelocity(id, { x: 6 * M });
        spawn(backend, "blast", "static", { x: 0, y: 0, z: 0 }, cube(3), { isTrigger: true });
        return overlaps(backend, 40);
      } finally { backend.dispose(); }
    };
    const alone = await run(0);
    expect(alone.map((event) => event.split(" ")[1])).toEqual(["overlapBegin", "overlapEnd"]);
    expect(await run(20)).toEqual(alone);
  });

  it("begins when the range of a chaser, moved with it every step, reaches someone running away, and stays open", async () => {
    const backend = await world();
    try {
      spawn(backend, "runner", "dynamic", { x: 4, y: 0, z: 0 }, cube(0.4));
      spawn(backend, "range", "static", { x: 0, y: 0, z: 0 }, cube(2), { isTrigger: true });
      // 6 m/s after 4 m/s: the 1.6 m between their faces closes in 48 steps.
      expect(overlaps(backend, 100, (step) => {
        backend.setBodyLinearVelocity("runner", { x: 4 * M });
        backend.teleportBody("range", at(step / 10));
      })).toEqual(["49 overlapBegin"]);
    } finally { backend.dispose(); }
  });

  it.each([
    ["kinematic", "dynamic", []],
    ["dynamic", "kinematic", []],
    ["static", "dynamic", ["1 overlapBegin"]],
    ["static", "kinematic", ["1 overlapBegin"]],
  ] as const)("holds an overlap with a zone for a crate in it turned from %s to %s as it is thrown out", async (from, to, begins) => {
    const backend = await world();
    try {
      spawn(backend, "zone", "static", { x: 0, y: 0, z: 0 }, cube(3), { isTrigger: true });
      spawn(backend, "crate", from, { x: 1, y: 0, z: 0 }, cube(0.5));
      // Two Static bodies never meet.
      expect(overlaps(backend, 3)).toEqual(from === "static" ? [] : ["1 overlapBegin"]);
      backend.updateBody("crate", { motionType: to });
      let x = 1;
      const seen = overlaps(backend, 40, () => {
        x += 0.1;
        if (to === "kinematic") backend.setBodyTargetTransform("crate", at(x));
        else backend.setBodyLinearVelocity("crate", { x: 6 * M });
      });
      // From 1 m, its back face passes the zone's at 3.5 m: 25 steps.
      const end = seen.pop();
      expect(["25 overlapEnd", "26 overlapEnd"]).toContain(end);
      expect(seen).toEqual(begins);
    } finally { backend.dispose(); }
  });

  it("begins and ends once for a body that stops inside and runs on", async () => {
    const backend = await world();
    try {
      spawn(backend, "runner", "dynamic", { x: 1, y: 0, z: 0 }, cube(0.5));
      backend.setBodyLinearVelocity("runner", { x: 6 * M });
      backend.step(1 / 60);
      spawn(backend, "blast", "static", { x: 0, y: 0, z: 0 }, cube(3), { isTrigger: true });
      const seen = overlaps(backend, 80, (step) => backend.setBodyLinearVelocity("runner", { x: step > 10 && step <= 40 ? 0 : 6 * M }));
      expect(seen.map((event) => event.split(" ")[1])).toEqual(["overlapBegin", "overlapEnd"]);
      // 10 steps, 30 still, and 14 more to 3.5 m.
      expect(Number(seen[1]!.split(" ")[0])).toBeGreaterThanOrEqual(53);
    } finally { backend.dispose(); }
  });

  it("ends each shape of a body that has several as that shape gets out", async () => {
    const backend = await world();
    try {
      spawn(backend, "zone", "static", { x: -0.6, y: 0, z: 0 }, cube(1), { isTrigger: true });
      spawn(backend, "probe", "dynamic", { x: 0, y: 0, z: 0 }, cube(0.1));
      backend.createCollider({
        id: "probe-feeler", bodyId: "probe", friction: 0.5, restitution: 0, shape: cube(0.2 * M), isTrigger: true, layer: 1, mask: 0xffffffff,
        translation: { x: 0.3 * M, y: 0, z: 0 }, rotation: identity,
      });
      backend.setBodyLinearVelocity("probe", { x: 6 * M });
      // The feeler ahead is out after 3 steps, the body behind it after 5.
      const [first, second, feelerEnd, probeEnd, ...more] = overlaps(backend, 20);
      expect([first, second]).toEqual(["1 overlapBegin", "1 overlapBegin"]);
      expect(["3 overlapEnd", "4 overlapEnd"]).toContain(feelerEnd);
      expect(["5 overlapEnd", "6 overlapEnd"]).toContain(probeEnd);
      expect(more).toEqual([]);
    } finally { backend.dispose(); }
  });

  it.each(["3d", "2d"] as const)("in %s keeps reporting a Dynamic body's hits after Move Character moved it", async (kind) => {
    const hits = async (moved: boolean) => {
      const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: -9.81 * M, z: 0 } });
      const box = (hx: number, hy: number) => kind === "3d" ? { kind: "box" as const, halfExtents: { x: hx, y: hy, z: hx } }
        : { kind: "box2d" as const, halfExtents: { x: hx, y: hy } };
      try {
        spawn(backend, "floor", "static", { x: 0, y: -0.5, z: 0 }, box(5, 0.5));
        spawn(backend, "crate", "dynamic", { x: 0, y: 1, z: 0 }, box(0.5, 0.5));
        backend.updateBody("crate", { gravityScale: 1 });
        if (moved) {
          backend.createCharacterController({ id: "crate", bodyId: "crate", offset: 1, groundSnapDistance: 10 });
          backend.moveCharacter("crate", { x: 1, y: 0, z: 0 }, 1 / 60);
        }
        let count = 0;
        for (let step = 0; step < 120; step++) {
          backend.step(1 / 60);
          count += backend.pollContacts().filter((event) => event.kind === "hit").length;
        }
        return count;
      } finally { backend.dispose(); }
    };
    const untouched = await hits(false);
    expect(untouched).toBeGreaterThan(60);
    expect(Math.abs(await hits(true) - untouched)).toBeLessThan(5);
  });

  it.each(["3d", "2d"] as const)("in %s forgets a muted actor with its last body: a new one starts out reporting", async (kind) => {
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
    const box = (hx: number, hy: number) => kind === "3d" ? { kind: "box" as const, halfExtents: { x: hx, y: hy, z: hx } }
      : { kind: "box2d" as const, halfExtents: { x: hx, y: hy } };
    const place = (reportContacts?: boolean) => {
      spawn(backend, "floor", "static", { x: 0, y: -0.5, z: 0 }, box(5, 0.5), { reportContacts });
      spawn(backend, "ball", "dynamic", { x: 0, y: 0.24, z: 0 }, box(0.25, 0.25), { reportContacts });
    };
    try {
      place(false);
      expect(pressAndCountHits(backend, 10)).toBe(0);
      backend.destroyBody("ball");
      backend.destroyBody("floor");
      place();
      expect(pressAndCountHits(backend, 10)).toBeGreaterThan(5);
    } finally { backend.dispose(); }
  });
});
