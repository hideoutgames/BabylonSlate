import { describe, expect, it } from "vitest";
import { UNITS_PER_METRE } from "@haptic/core";
import type { PhysicsBackend } from "./backend";
import { createPhysicsBackend } from "./index";
import { NO_AXIS_LOCKS, type AxisLocks, type Quat } from "./types";

/** Rigid Body Lock Position and Lock Rotation on every backend, in the engine's centimetre world. */
const M = UNITS_PER_METRE;
const STEP = 1 / 60;
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };
type Setup = { label: string; kind: "3d" | "2d"; preferSoftware: boolean };
const BACKENDS: Setup[] = [
  { label: "Havok 3D", kind: "3d", preferSoftware: false },
  { label: "Rapier 2D", kind: "2d", preferSoftware: false },
  { label: "software 3D", kind: "3d", preferSoftware: true },
  { label: "software 2D", kind: "2d", preferSoftware: true },
];

const locks = (partial: Partial<AxisLocks>): AxisLocks => ({ ...NO_AXIS_LOCKS, ...partial });

function box(backend: PhysicsBackend, id: string, x: number, y: number, motionType: "static" | "dynamic", axisLocks?: AxisLocks, half = 0.5 * M): void {
  backend.createBody({
    id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
    transform: { position: { x, y, z: 0 }, rotation: IDENTITY }, ...(axisLocks ? { axisLocks } : {}),
  });
  backend.createCollider({
    id: `${id}:shape`, bodyId: id, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    shape: backend.kind === "3d" ? { kind: "box", halfExtents: { x: half, y: half, z: half } } : { kind: "box2d", halfExtents: { x: half, y: half } },
  });
}

const run = (backend: PhysicsBackend, steps: number) => { for (let i = 0; i < steps; i++) backend.step(STEP); };
const at = (backend: PhysicsBackend, id: string) => backend.getBodyTransform(id)!.position;
/** Turn about Z in radians, for a body that turns only about Z. */
const turnZ = (backend: PhysicsBackend, id: string) => {
  const q = backend.getBodyTransform(id)!.rotation;
  return 2 * Math.atan2(q.z, q.w);
};

describe.each(BACKENDS)("$label axis locks", (setup) => {
  const world = () => createPhysicsBackend({ kind: setup.kind, preferSoftware: setup.preferSoftware, gravity: { x: 0, y: -9.81 * M, z: 0 } });

  it("holds a locked position axis against gravity and impulses while the free axes move", async () => {
    const backend = await world();
    try {
      box(backend, "floating", 0, 3 * M, "dynamic", locks({ positionY: true }));
      box(backend, "rail", 0, 6 * M, "dynamic", locks({ positionX: true }));
      backend.addImpulse("floating", { x: 2 * M, y: 0, z: 0 });
      backend.addImpulse("rail", { x: 2 * M, y: 0, z: 0 });
      run(backend, 60);
      // Y locked: it stays at 3 m, but the X impulse carries it 2 m in a second.
      expect(at(backend, "floating").y).toBeCloseTo(3 * M, 0);
      expect(at(backend, "floating").x).toBeGreaterThan(1.8 * M);
      // X locked: the impulse does nothing, but it falls about 4.9 m.
      expect(at(backend, "rail").x).toBeCloseTo(0, 0);
      expect(at(backend, "rail").y).toBeLessThan(2 * M);
    } finally { backend.dispose(); }
  });

  it("holds a locked axis when another body crashes into it", async () => {
    const backend = await world();
    try {
      backend.setGravity({ x: 0, y: 0, z: 0 });
      box(backend, "post", 2 * M, 0, "dynamic", locks({ positionX: true, positionY: true, positionZ: true }));
      box(backend, "ram", 0, 0, "dynamic");
      backend.setBodyLinearVelocity("ram", { x: 5 * M });
      run(backend, 60);
      expect(at(backend, "post").x).toBeCloseTo(2 * M, 0);
      expect(at(backend, "ram").x).toBeLessThan(1.1 * M);
    } finally { backend.dispose(); }
  });

  it("never turns about a locked rotation axis, and resumes once the lock is lifted at run time", async () => {
    const backend = await world();
    try {
      backend.setGravity({ x: 0, y: 0, z: 0 });
      box(backend, "wheel", 0, 0, "dynamic", locks({ rotationZ: true }));
      // An off-centre push that spins the box about Z.
      backend.addImpulseAtPoint("wheel", { x: 0, y: 1 * M, z: 0 }, { x: 0.5 * M, y: 0, z: 0 });
      run(backend, 30);
      expect(turnZ(backend, "wheel")).toBeCloseTo(0, 3);
      backend.updateBody("wheel", { axisLocks: NO_AXIS_LOCKS });
      backend.addImpulseAtPoint("wheel", { x: 0, y: 1 * M, z: 0 }, { x: at(backend, "wheel").x + 0.5 * M, y: at(backend, "wheel").y, z: 0 });
      run(backend, 30);
      expect(Math.abs(turnZ(backend, "wheel"))).toBeGreaterThan(0.1);
    } finally { backend.dispose(); }
  });

  it("falls once its Y lock is lifted at run time, and holds where it is teleported while locked", async () => {
    const backend = await world();
    try {
      box(backend, "held", 0, 3 * M, "dynamic", locks({ positionY: true }));
      run(backend, 30);
      backend.teleportBody("held", { position: { x: 0, y: 5 * M, z: 0 }, rotation: IDENTITY }, { velocity: "reset" });
      run(backend, 30);
      expect(at(backend, "held").y).toBeCloseTo(5 * M, 0);
      backend.updateBody("held", { axisLocks: NO_AXIS_LOCKS });
      run(backend, 30);
      expect(at(backend, "held").y).toBeLessThan(4 * M);
    } finally { backend.dispose(); }
  });

  it.runIf(setup.kind === "3d").each(["x", "y", "z"] as const)("never turns about %s, locked alone, while it spins about the others and hits the ground", async (axis) => {
    const backend = await world();
    try {
      backend.createBody({
        id: "plank", actorId: "plank", motionType: "dynamic", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
        transform: { position: { x: 0, y: 6 * M, z: 0 }, rotation: IDENTITY }, axisLocks: locks({ [`rotation${axis.toUpperCase()}`]: true }),
      });
      backend.createCollider({
        id: "plank:shape", bodyId: "plank", friction: 0.5, restitution: 0.4, isTrigger: false, layer: 1, mask: 0xffffffff,
        shape: { kind: "box", halfExtents: { x: M, y: 0.1 * M, z: 0.4 * M } },
      });
      box(backend, "floor", 0, -20 * M, "static", undefined, 20 * M);
      backend.setBodyAngularVelocity("plank", { x: 3, y: 4, z: 5 });
      let turned = 0, others = 0, last = { ...backend.getBodyTransform("plank")!.rotation };
      for (let step = 0; step < 300; step++) {
        run(backend, 1);
        const now = { ...backend.getBodyTransform("plank")!.rotation };
        // The turn of one step about the world's axes, small enough to be read off the quaternion between the two.
        const { x, y, z, w } = last;
        const by = { x: 2 * (now.x * w - now.w * x - now.y * z + now.z * y), y: 2 * (now.y * w - now.w * y - now.z * x + now.x * z), z: 2 * (now.z * w - now.w * z - now.x * y + now.y * x) };
        turned += by[axis];
        expect(Math.abs(turned)).toBeLessThan(0.05);
        others += Math.hypot(by.x, by.y, by.z);
        last = now;
      }
      if (setup.preferSoftware) return;
      // It spun for more than a second in the air, and lies still in the end.
      expect(others).toBeGreaterThan(4);
      const { linear, angular } = backend.getBodyVelocity("plank")!;
      expect(Math.hypot(linear.x, linear.y, linear.z)).toBeLessThan(1);
      expect(Math.hypot(angular.x, angular.y, angular.z)).toBeLessThan(0.05);
      expect(backend.didBodyMoveLastStep?.("plank")).toBe(false);
    } finally { backend.dispose(); }
  });

  it.runIf(setup.kind === "3d")("lets a body with one turn locked spin on in free space, as one without a lock does", async () => {
    const backend = await world();
    try {
      backend.setGravity({ x: 0, y: 0, z: 0 });
      box(backend, "top", 0, 0, "dynamic", locks({ rotationZ: true }));
      backend.setBodyAngularVelocity("top", { x: 0, y: 4, z: 0 });
      for (let step = 0; step < 600; step++) {
        const before = { ...backend.getBodyTransform("top")!.rotation };
        run(backend, 1);
        const after = backend.getBodyTransform("top")!.rotation;
        expect(Math.abs(before.x * after.x + before.y * after.y + before.z * after.z + before.w * after.w)).toBeLessThan(Math.cos(0.03));
      }
    } finally { backend.dispose(); }
  });

  it("stops a body along the axes locked while it moves and spins, and a velocity set on a locked axis moves nothing", async () => {
    const backend = await world();
    try {
      backend.setGravity({ x: 0, y: 0, z: 0 });
      box(backend, "crate", 0, 0, "dynamic");
      backend.setBodyLinearVelocity("crate", { x: 3 * M, y: 2 * M });
      backend.setBodyAngularVelocity("crate", { x: 0, y: 0, z: 2 });
      run(backend, 10);
      backend.updateBody("crate", { axisLocks: locks({ positionX: true, rotationZ: true }) });
      const held = { ...at(backend, "crate") }, turned = turnZ(backend, "crate");
      run(backend, 30);
      expect(at(backend, "crate").x).toBeCloseTo(held.x, 0);
      expect(at(backend, "crate").y).toBeCloseTo(held.y + 1 * M, -1);
      expect(turnZ(backend, "crate")).toBeCloseTo(turned, 2);
      backend.setBodyLinearVelocity("crate", { x: 5 * M });
      backend.setBodyAngularVelocity("crate", { x: 0, y: 0, z: 3 });
      run(backend, 30);
      expect(at(backend, "crate").x).toBeCloseTo(held.x, 0);
      expect(turnZ(backend, "crate")).toBeCloseTo(turned, 2);
    } finally { backend.dispose(); }
  });
});
