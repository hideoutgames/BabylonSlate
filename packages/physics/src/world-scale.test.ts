import { describe, expect, it } from "vitest";
import { DEFAULT_GRAVITY, UNITS_PER_METRE } from "@haptic/core";
import { createPhysicsBackend, createSoftwarePhysicsBackend, type PhysicsBackend } from "./index";

/** Worlds measure in centimetres; lengths below are written in metres. */
const M = UNITS_PER_METRE;
const STEP = 1 / 60;
const gravity = { x: DEFAULT_GRAVITY[0], y: DEFAULT_GRAVITY[1], z: DEFAULT_GRAVITY[2] };

async function world(kind: "havok" | "rapier" | "software"): Promise<PhysicsBackend> {
  if (kind === "software") return createSoftwarePhysicsBackend("3d", gravity);
  return createPhysicsBackend({ kind: kind === "havok" ? "3d" : "2d", gravity });
}

/** A 1 m box resting on a static 20 m floor whose top is y = 0, dropped from `drop` above it. */
function dropBox(backend: PhysicsBackend, drop: number): void {
  const planar = backend.kind === "2d";
  backend.createBody({
    id: "floor", actorId: "floor", motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0, gravityScale: 1,
    transform: { position: { x: 0, y: -0.5 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
  });
  backend.createCollider({
    id: "floor-shape", bodyId: "floor", friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    shape: planar ? { kind: "box2d", halfExtents: { x: 10 * M, y: 0.5 * M } } : { kind: "box", halfExtents: { x: 10 * M, y: 0.5 * M, z: 10 * M } },
  });
  backend.createBody({
    id: "box", actorId: "box", motionType: "dynamic", mass: 10, linearDamping: 0, angularDamping: 0, gravityScale: 1,
    transform: { position: { x: 0, y: 0.5 * M + drop, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
  });
  backend.createCollider({
    id: "box-shape", bodyId: "box", friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    shape: planar ? { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } : { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } },
  });
}

describe.each(["havok", "rapier", "software"] as const)("%s world in centimetres", (kind) => {
  it("lands a body dropped 1 m in the time Earth's gravity takes and leaves it resting on the floor", async () => {
    const backend = await world(kind);
    try {
      dropBox(backend, M);
      let landed = Infinity;
      for (let step = 1; step <= 180; step++) {
        backend.step(STEP);
        const bottom = backend.getBodyTransform("box")!.position.y - 0.5 * M;
        if (landed === Infinity && bottom <= 0.01 * M) landed = step * STEP;
      }
      // √(2 · 1 m / 9.81 m/s²) = 0.4515 s, within two fixed steps.
      expect(landed).toBeGreaterThan(0.4515 - 2 * STEP);
      expect(landed).toBeLessThan(0.4515 + 2 * STEP);
      // Two seconds later it rests on the floor, within 1 cm and nearly still.
      const rest = backend.getBodyTransform("box")!.position.y;
      expect(Math.abs(rest - 0.5 * M)).toBeLessThan(0.01 * M);
      expect(Math.abs(backend.getBodyVelocity("box")!.linear.y)).toBeLessThan(0.01 * M);
    } finally { backend.dispose(); }
  });

  it("lets a body fall faster than 2 m/s: a one-second free fall reaches 9.81 m/s", async () => {
    const backend = await world(kind);
    try {
      dropBox(backend, 100 * M);
      for (let step = 0; step < 60; step++) backend.step(STEP);
      expect(backend.getBodyVelocity("box")!.linear.y).toBeLessThan(-9.5 * M);
    } finally { backend.dispose(); }
  });
});
