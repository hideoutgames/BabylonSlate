import { describe, expect, it } from "vitest";
import { createPhysicsBackend, type ColliderDesc, type PhysicsBackend } from "./index";

const gravity = { x: 0, y: 0, z: 0 };
const identity = { x: 0, y: 0, z: 0, w: 1 };

describe.each(["3d", "2d"] as const)("a trigger on a dynamic body in %s", (kind) => {
  const planar = kind === "2d";
  const collider = (id: string, over: Partial<ColliderDesc>): ColliderDesc => ({
    id, bodyId: "crate", friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    shape: planar ? { kind: "box2d", halfExtents: { x: 50, y: 50 } } : { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }, ...over,
  });
  /** A proximity sensor of 20 m around a point 2 m to the side of the crate. */
  const sensor = (over: Partial<ColliderDesc> = {}) =>
    collider("sensor", { shape: planar ? { kind: "circle", radius: 2000 } : { kind: "sphere", radius: 2000 }, translation: { x: 200, y: 0, z: 0 }, isTrigger: true, ...over });

  /** The velocities an impulse on the edge of a resting 1 kg crate with `colliders` gives it. */
  async function push(change: (backend: PhysicsBackend) => void) {
    const backend = await createPhysicsBackend({ kind, gravity });
    try {
      backend.createBody({ id: "crate", actorId: "crate", motionType: "dynamic", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x: 0, y: 0, z: 0 }, rotation: identity } });
      change(backend);
      backend.addImpulseAtPoint("crate", { x: 0, y: 100, z: 0 }, { x: 50, y: 0, z: 0 });
      const { linear, angular } = backend.getBodyVelocity("crate")!;
      return { up: linear.y, spin: angular.z };
    } finally { backend.dispose(); }
  }

  it("adds no weight: the crate turns about its own centre as without it", async () => {
    // 0.5 m of lever on a 1 kg, 1 m cube: 1 m/s up and (0.5 × 1) / (1/6) = 3 rad/s.
    const bare = await push((backend) => backend.createCollider(collider("box", {})));
    expect(bare.up).toBeCloseTo(100, 0);
    expect(bare.spin).toBeCloseTo(3, 1);
    const sensed = await push((backend) => { backend.createCollider(collider("box", {})); backend.createCollider(sensor()); });
    expect(sensed.up).toBeCloseTo(bare.up, 1);
    expect(sensed.spin).toBeCloseTo(bare.spin, 2);
  });

  it("gains weight when it turns solid, and loses it again", async () => {
    const box = collider("box", {});
    const solid = await push((backend) => { backend.createCollider(box); backend.createCollider(sensor()); backend.createCollider(sensor({ isTrigger: false })); });
    expect(solid.spin).toBeLessThan(0.1);
    const again = await push((backend) => { backend.createCollider(box); backend.createCollider(sensor({ isTrigger: false })); backend.createCollider(sensor()); });
    expect(again.spin).toBeCloseTo(3, 1);
  });

  it("leaves the centre of a body with nothing solid on it at the body", async () => {
    // An impulse through the body's own origin turns it only when something moved its centre.
    const backend = await createPhysicsBackend({ kind, gravity });
    try {
      backend.createBody({ id: "crate", actorId: "crate", motionType: "dynamic", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
        transform: { position: { x: 0, y: 0, z: 0 }, rotation: identity } });
      backend.createCollider(sensor());
      backend.addImpulseAtPoint("crate", { x: 0, y: 100, z: 0 }, { x: 0, y: 0, z: 0 });
      const { linear, angular } = backend.getBodyVelocity("crate")!;
      expect(linear.y).toBeCloseTo(100, 0);
      expect(angular.z).toBeCloseTo(0, 4);
    } finally { backend.dispose(); }
  });
});
