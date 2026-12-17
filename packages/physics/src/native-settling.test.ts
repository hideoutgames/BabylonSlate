import { describe, expect, it } from "vitest";
import { UNITS_PER_METRE } from "@haptic/core";
import type { PhysicsBackend } from "./backend";
import { createPhysicsBackend } from "./index";
import type { ColliderShape, MotionType } from "./types";

/**
 * How the shipping backends settle bodies in the engine's centimetre world: stacks stand and bodies that start inside
 * each other are pushed apart, on Havok (3D) as on Rapier (2D).
 */
const M = UNITS_PER_METRE;
const STEP = 1 / 60;
type Kind = "3d" | "2d";

const boxShape = (kind: Kind, hx: number, hy: number): ColliderShape =>
  kind === "3d" ? { kind: "box", halfExtents: { x: hx, y: hy, z: hx } } : { kind: "box2d", halfExtents: { x: hx, y: hy } };

function addBox(world: PhysicsBackend, id: string, kind: Kind, hx: number, hy: number, x: number, y: number, motionType: MotionType, mass = 10,
  material: { friction?: number; restitution?: number; shape?: ColliderShape } = {}): void {
  world.createBody({
    id, actorId: id, motionType, mass, linearDamping: 0, angularDamping: 0, gravityScale: 1,
    transform: { position: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
  });
  world.createCollider({
    id: `${id}:shape`, bodyId: id, shape: material.shape ?? boxShape(kind, hx, hy),
    friction: material.friction ?? 0.5, restitution: material.restitution ?? 0,
    isTrigger: false, layer: 1, mask: 0xffffffff,
  });
}

async function world(kind: Kind, floor: { friction?: number; restitution?: number } = {}): Promise<PhysicsBackend> {
  const created = await createPhysicsBackend({ kind, gravity: { x: 0, y: -9.81 * M, z: 0 }, fixedStepSeconds: STEP });
  // A 40 m floor whose top is y = 0.
  addBox(created, "floor", kind, 20 * M, 0.5 * M, 0, -0.5 * M, "static", 0, floor);
  return created;
}

const run = (backend: PhysicsBackend, steps: number) => { for (let i = 0; i < steps; i++) backend.step(STEP); };

describe.each(["3d", "2d"] as const)("native %s backend in centimetres", (kind) => {
  it("keeps a stack of ten 1 m, 10 kg boxes standing for 5 s", async () => {
    const backend = await world(kind);
    try {
      for (let i = 0; i < 10; i++) addBox(backend, `box${i}`, kind, 0.5 * M, 0.5 * M, 0, (0.5 + i) * M, "dynamic");
      run(backend, 300);
      const top = backend.getBodyTransform("box9")!.position;
      // Within 5 cm of upright, and the top box still near 9.5 m.
      expect(Math.hypot(top.x, top.z)).toBeLessThan(5);
      expect(top.y).toBeGreaterThan(9.4 * M);
    } finally { backend.dispose(); }
  });

  it("pushes apart two boxes that start overlapping by 80%", async () => {
    const backend = await world(kind);
    try {
      addBox(backend, "a", kind, 0.5 * M, 0.5 * M, 0, 0.5 * M, "dynamic", 1);
      addBox(backend, "b", kind, 0.5 * M, 0.5 * M, 0.2 * M, 0.6 * M, "dynamic", 1);
      run(backend, 120);
      const a = backend.getBodyTransform("a")!.position;
      const b = backend.getBodyTransform("b")!.position;
      // Separated: 1 m apart along some axis (boxes 1 m wide), give or take settling.
      expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z))).toBeGreaterThan(0.95 * M);
    } finally { backend.dispose(); }
  });
});

describe.each(["3d", "2d"] as const)("native %s backend combines the materials of two colliders", (kind) => {
  it("with the smaller Friction: an icy box slides freely across a rough floor", async () => {
    const backend = await world(kind, { friction: 1 });
    try {
      addBox(backend, "ice", kind, 0.5 * M, 0.5 * M, 0, 0.5 * M, "dynamic", 10, { friction: 0 });
      backend.setBodyLinearVelocity("ice", { x: 3 * M });
      run(backend, 60);
      // Frictionless: 3 m in one second (Average would brake it to a stop within about 0.6 m).
      expect(backend.getBodyTransform("ice")!.position.x).toBeGreaterThan(2.8 * M);
    } finally { backend.dispose(); }
  });

  it("with the larger Restitution: a bouncy ball rebounds from a dead floor", async () => {
    const backend = await world(kind, { restitution: 0 });
    try {
      const ball: ColliderShape = kind === "3d" ? { kind: "sphere", radius: 0.25 * M } : { kind: "circle", radius: 0.25 * M };
      addBox(backend, "ball", kind, 0, 0, 0, 2.25 * M, "dynamic", 1, { restitution: 1, shape: ball });
      let peak = 0;
      let landed = false;
      for (let i = 0; i < 120; i++) {
        backend.step(STEP);
        const y = backend.getBodyTransform("ball")!.position.y;
        if (y < 0.4 * M) landed = true;
        if (landed) peak = Math.max(peak, y);
      }
      // Dropped from 2 m above the floor, it rises most of the way back (Average, 0.5, would reach about 0.5 m).
      expect(landed).toBe(true);
      expect(peak - 0.25 * M).toBeGreaterThan(1.5 * M);
    } finally { backend.dispose(); }
  });
});

describe.each(["3d", "2d"] as const)("native %s backend and fast small bodies", (kind) => {
  it.each([20, 100])("stops a 10 cm ball at %s m/s at a 2 cm wall instead of letting it pass through", async (speed) => {
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 }, fixedStepSeconds: STEP });
    try {
      addBox(backend, "wall", kind, 0.01 * M, 1 * M, 2 * M, 0, "static");
      const ball: ColliderShape = kind === "3d" ? { kind: "sphere", radius: 0.05 * M } : { kind: "circle", radius: 0.05 * M };
      addBox(backend, "ball", kind, 0, 0, 0, 0, "dynamic", 0.1, { shape: ball });
      backend.setBodyLinearVelocity("ball", { x: speed * M });
      run(backend, 60);
      // It rests against the wall's near face at x = 1.99 m, its centre one radius before it.
      expect(backend.getBodyTransform("ball")!.position.x).toBeLessThan(1.99 * M);
    } finally { backend.dispose(); }
  });
});
