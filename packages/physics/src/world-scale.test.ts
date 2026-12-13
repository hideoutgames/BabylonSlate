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

describe("havok stacking in centimetres", () => {
  // Havok's collision tolerance and deactivation thresholds are absolute and cannot be set (no world scale in its C
  // API), so at centimetre scale they are a hundred times tighter in metres: a settled stack must still rest without
  // creeping or jittering.
  it("settles a stack of three 1 m boxes and keeps it still", async () => {
    const backend = await world("havok");
    try {
      dropBox(backend, 0);
      for (const level of [1, 2]) {
        backend.createBody({
          id: `box-${level}`, actorId: `box-${level}`, motionType: "dynamic", mass: 10, linearDamping: 0, angularDamping: 0, gravityScale: 1,
          transform: { position: { x: 0.05 * M * level, y: (0.5 + level) * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        });
        backend.createCollider({
          id: `box-${level}-shape`, bodyId: `box-${level}`, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
          shape: { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } },
        });
      }
      const ids = ["box", "box-1", "box-2"];
      for (let step = 0; step < 180; step++) backend.step(STEP);
      const settled = ids.map((id) => backend.getBodyTransform(id)!.position);
      let drift = 0, speed = 0;
      for (let step = 0; step < 300; step++) {
        backend.step(STEP);
        ids.forEach((id, i) => {
          const p = backend.getBodyTransform(id)!.position, v = backend.getBodyVelocity(id)!.linear;
          drift = Math.max(drift, Math.hypot(p.x - settled[i]!.x, p.y - settled[i]!.y, p.z - settled[i]!.z));
          speed = Math.max(speed, Math.hypot(v.x, v.y, v.z));
        });
      }
      // Each box rests a metre above the one below, within a centimetre.
      ids.forEach((_, i) => expect(Math.abs(settled[i]!.y - (0.5 + i) * M)).toBeLessThan(0.01 * M));
      // Over five more seconds nothing creeps more than a millimetre or moves faster than a millimetre per second.
      expect(drift).toBeLessThan(0.001 * M);
      expect(speed).toBeLessThan(0.001 * M);
      console.info("havok centimetre stack", { drift, speed });
    } finally { backend.dispose(); }
  });
});
