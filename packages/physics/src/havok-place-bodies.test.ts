import { describe, expect, it } from "vitest";
import { createSeededRng, UNITS_PER_METRE } from "@haptic/core";
import { HavokPhysicsBackend } from "./havok-backend";
import type { PhysicsTransform } from "./types";

const M = UNITS_PER_METRE;

type Body = { id: string; motionType: "static" | "kinematic" | "dynamic"; position: [number, number, number]; half: [number, number, number]; isTrigger?: boolean };

const BODIES: Body[] = [
  { id: "ground", motionType: "static", position: [0, -0.5, 0], half: [30, 0.5, 30] },
  { id: "platform", motionType: "kinematic", position: [0, 1, 0], half: [2, 0.2, 2] },
  { id: "pusher", motionType: "kinematic", position: [6, 0.6, 0], half: [0.5, 0.5, 2] },
  { id: "range", motionType: "static", position: [-6, 1, 0], half: [2, 1, 2], isTrigger: true },
  { id: "sensor", motionType: "kinematic", position: [0, 1, 6], half: [1, 1, 1], isTrigger: true },
  { id: "wall", motionType: "static", position: [0, 1, -8], half: [4, 1, 0.3] },
  ...Array.from({ length: 14 }, (_, index): Body => ({
    id: `crate-${index}`, motionType: "dynamic", position: [(index % 7) * 1.7 - 5, 2 + index * 0.35, (index % 3) * 1.6 - 1.6], half: [0.4, 0.4, 0.4],
  })),
];

async function world(): Promise<HavokPhysicsBackend> {
  const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
  for (const { id, motionType, position: [x, y, z], half, isTrigger } of BODIES) {
    backend.createBody({ id, actorId: `actor-${id}`, motionType, mass: 1, linearDamping: 0, angularDamping: 0.05, gravityScale: 1,
      transform: { position: { x: x * M, y: y * M, z: z * M }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    backend.createCollider({ id: `${id}-collider`, bodyId: id, shape: { kind: "box", halfExtents: { x: half[0] * M, y: half[1] * M, z: half[2] * M } },
      friction: 0.6, restitution: 0.1, isTrigger: isTrigger === true, layer: 1, mask: 0xffffffff });
  }
  return backend;
}

describe("Havok placeBodies", () => {
  it("leaves every body, contact and query as a teleport and a target at the same pose do, one body at a time", async () => {
    // The breaks: a velocity a placed body keeps or loses that the two calls did not, a crate it no longer wakes, a pair
    // that begins or ends another time, a query that sees the old pose.
    const placed = await world(), teleported = await world();
    const rng = createSeededRng(7);
    let hits = 0, overlaps = 0;
    try {
      for (let step = 0; step < 420; step++) {
        const time = step / 60;
        const poses: Array<[string, PhysicsTransform]> = [];
        const at = (id: string, x: number, y: number, z: number, yaw = 0) =>
          poses.push([id, { position: { x: x * M, y: y * M, z: z * M }, rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) } }]);
        // Now and then a body rests, so a move follows both a move and a rest, and crates fall asleep and are woken.
        if (step % 97 < 70) at("platform", Math.sin(time) * 3, 1 + Math.sin(time * 2) * 0.5, 0, time);
        if (step > 200) at("pusher", 6 - (step - 200) * 0.05, 0.6, 0);
        if (step % 3 !== 0) at("range", -6 + Math.sin(time * 3) * 4, 1, 0);
        if (rng.nextFloat() < 0.7) at("sensor", Math.cos(time * 2) * 5, 1, Math.sin(time * 2) * 5, -time);
        if (step % 140 === 139) at("wall", rng.nextFloat() * 4, 1, -8 + rng.nextFloat());
        placed.placeBodies(poses.map(([bodyId, transform]) => ({ bodyId, transform })));
        for (const [id, transform] of poses) {
          teleported.teleportBody(id, transform);
          if (id !== "range" && id !== "wall") teleported.setBodyTargetTransform(id, transform);
        }
        if (step % 5 === 0) {
          const from = { x: rng.nextFloat() * 8 * M - 4 * M, y: 6 * M, z: rng.nextFloat() * 8 * M - 4 * M }, to = { ...from, y: -M };
          expect(placed.lineTrace(from, to)).toEqual(teleported.lineTrace(from, to));
        }
        placed.step(1 / 60);
        teleported.step(1 / 60);
        const events = placed.pollContacts();
        expect(events, `contacts of step ${step}`).toEqual(teleported.pollContacts());
        for (const event of events) if (event.kind === "hit") hits++; else overlaps++;
        for (const { id } of BODIES) {
          expect(placed.getBodyTransform(id), `${id} at step ${step}`).toEqual(teleported.getBodyTransform(id));
          expect(placed.getBodyVelocity(id), `${id}'s velocity at step ${step}`).toEqual(teleported.getBodyVelocity(id));
        }
      }
      // The scenario had something to compare.
      expect(hits).toBeGreaterThan(20);
      expect(overlaps).toBeGreaterThan(20);
    } finally {
      placed.dispose();
      teleported.dispose();
    }
  }, 30_000);

  it("places nothing and throws for a pose that is not one", async () => {
    const backend = await world();
    try {
      const before = backend.getBodyTransform("platform");
      expect(() => backend.placeBodies([{ bodyId: "platform", transform: { position: { x: Number.NaN, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } }])).toThrow();
      expect(backend.getBodyTransform("platform")).toEqual(before);
      expect(() => backend.placeBodies([{ bodyId: "gone", transform: before! }])).not.toThrow();
    } finally { backend.dispose(); }
  });

  it("places the others when one cannot be placed", async () => {
    const backend = await world();
    try {
      backend.step(1 / 60);
      backend.pollContacts();
      const at = (x: number): PhysicsTransform => ({ position: { x, y: 3 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
      expect(() => backend.placeBodies([{ bodyId: "range", transform: at(0) }, { bodyId: "platform", transform: at(Number.NaN) }, { bodyId: "sensor", transform: at(2 * M) }])).toThrow();
      expect(backend.getBodyTransform("range")?.position).toEqual({ x: 0, y: 3 * M, z: 0 });
      expect(backend.getBodyTransform("sensor")?.position).toEqual({ x: 2 * M, y: 3 * M, z: 0 });
      backend.step(1 / 60);
      const begun = backend.pollContacts().filter(({ kind }) => kind === "overlapBegin").flatMap(({ actorAId, actorBId }) => [actorAId, actorBId]);
      expect(begun).toContain("actor-range");
      expect(begun).toContain("actor-sensor");
    } finally { backend.dispose(); }
  });

  it.each(["teleportBody", "placeBodies"])("leaves a character no footing where %s puts its body, also a static one", async (how) => {
    const backend = await world();
    try {
      const at = (y: number): PhysicsTransform => ({ position: { x: 20 * M, y: y * M, z: 20 * M }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
      for (const motionType of ["static", "kinematic"] as const) {
        const id = `hero-${motionType}`;
        backend.createBody({ id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1, transform: at(1) });
        backend.createCharacterController({ id, bodyId: id, offset: 1, groundSnapDistance: 10, radius: 40, height: 180 });
        for (let tick = 0; tick < 5; tick++) backend.moveCharacter(id, { x: 0, y: -0.1 * M, z: 0 }, 1 / 60);
        expect(backend.moveCharacter(id, { x: 0, y: 0, z: 0 }, 1 / 60)?.grounded, motionType).toBe(true);
        if (how === "teleportBody") backend.teleportBody(id, at(6));
        else backend.placeBodies([{ bodyId: id, transform: at(6) }]);
        expect(backend.moveCharacter(id, { x: 0, y: 0, z: 0 }, 1 / 60)?.grounded, motionType).toBe(false);
        backend.destroyBody(id);
      }
    } finally { backend.dispose(); }
  });
});
