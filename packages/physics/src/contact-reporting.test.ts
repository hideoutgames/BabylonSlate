import { describe, expect, it } from "vitest";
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
});
