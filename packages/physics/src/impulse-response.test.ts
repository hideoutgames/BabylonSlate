import { multiplyQuatsRaw } from "@haptic/core";
import { expect, it } from "vitest";
import { conjugateQuat, fromHavokLength, fromHavokPoint, vec3Cross } from "./havok-wasm-memory";
import { rotateQuatVec } from "./collider-bake";
import { createPhysicsBackend, createSoftwarePhysicsBackend } from "./index";

it.each(["havok", "software"] as const)("%s predicts off-centre impulse response without changing the body", async (kind) => {
  const gravity = { x: 0, y: 0, z: 0 };
  const backend = kind === "software" ? createSoftwarePhysicsBackend("3d", gravity)
    : await createPhysicsBackend({ kind: "3d", gravity });
  try {
    backend.createBody({ id: "body", actorId: "actor", motionType: "dynamic", mass: 2.5,
      linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 3, y: 2, z: -1 }, rotation: { x: 0, y: 0, z: Math.sin(0.3), w: Math.cos(0.3) } },
    });
    backend.createCollider({ id: "shape", bodyId: "body",
      shape: { kind: "box", halfExtents: { x: 1, y: 0.2, z: 0.7 } },
      translation: { x: 0.3, y: -0.2, z: 0.1 }, rotation: { x: 0, y: Math.sin(0.4), z: 0, w: Math.cos(0.4) },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    });
    const impulse = { x: 0.4, y: 2, z: -0.7 }, point = { x: 4, y: 2.5, z: -1.2 };
    const before = backend.getBodyVelocity("body")!;
    const response = backend.getBodyImpulseResponse!("body", impulse, point)!;
    expect(backend.getBodyVelocity("body")).toEqual(before);
    backend.addImpulseAtPoint("body", impulse, point);
    const after = backend.getBodyVelocity("body")!;
    // Native velocity storage is quantized (for example 0.16 reads as 0.16015625).
    for (const motion of ["linear", "angular"] as const) for (const axis of ["x", "y", "z"] as const)
      expect(after[motion][axis] - before[motion][axis]).toBeCloseTo(response[motion][axis], 2);
    backend.destroyBody("body");
    expect(backend.getBodyImpulseResponse!("body", impulse, point)).toBeNull();
  } finally { backend.dispose(); }
});

it("answers Havok's impulse response with the very numbers its vector helpers give", async () => {
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  let state = 17;
  const random = (low: number, high: number) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return low + (high - low) * state / 0x7fffffff; };
  const vector = (reach: number) => ({ x: random(-reach, reach), y: random(-reach, reach), z: random(-reach, reach) });
  const rotation = () => { const q = { ...vector(1), w: random(-1, 1) }, n = Math.hypot(q.x, q.y, q.z, q.w); return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n }; };
  type Native = { havok: { HP_Body_GetMassProperties(id: unknown): [unknown, [number[], number, number[], [number, number, number, number]]] }; bodies: Map<string, { hpBodyId: unknown; pose: { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } } }> };
  const native = backend as unknown as Native;
  try {
    for (let n = 0; n < 40; n++) {
      const id = `body-${n}`;
      backend.createBody({ id, actorId: id, motionType: "dynamic", mass: random(0.5, 300), linearDamping: 0, angularDamping: 0, gravityScale: 0, lockRotation: n % 8 === 0,
        transform: { position: vector(1000), rotation: n % 5 === 0 ? { x: 0, y: 0, z: 0, w: 1 } : rotation() } });
      backend.createCollider({ id: `${id}-shape`, bodyId: id, shape: { kind: "box", halfExtents: { x: random(5, 200), y: random(5, 200), z: random(5, 200) } },
        translation: n % 3 === 0 ? { x: 0, y: 0, z: 0 } : vector(50), rotation: rotation(), friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      const { hpBodyId, pose } = native.bodies.get(id)!, [com, mass, inertia, axes] = native.havok.HP_Body_GetMassProperties(hpBodyId)[1];
      for (let k = 0; k < 20; k++) {
        const impulse = k === 0 ? { x: 0, y: 1, z: 0 } : vector(100), point = k === 1 ? { ...pose.position } : vector(1200);
        const offset = rotateQuatVec(pose.rotation, fromHavokPoint(com));
        const center = { x: pose.position.x + offset.x, y: pose.position.y + offset.y, z: pose.position.z + offset.z };
        const orientation = multiplyQuatsRaw(pose.rotation, { x: axes[0], y: axes[1], z: axes[2], w: axes[3] });
        const torque = rotateQuatVec(conjugateQuat(orientation), vec3Cross({ x: point.x - center.x, y: point.y - center.y, z: point.z - center.z }, impulse));
        const spin = (value: number, unit: number) => unit > 0 ? value / (mass * fromHavokLength(fromHavokLength(unit))) : 0;
        expect(backend.getBodyImpulseResponse!(id, impulse, point)).toStrictEqual({
          linear: { x: impulse.x / mass, y: impulse.y / mass, z: impulse.z / mass },
          angular: rotateQuatVec(orientation, { x: spin(torque.x, inertia[0]!), y: spin(torque.y, inertia[1]!), z: spin(torque.z, inertia[2]!) }),
          centerOfMass: center,
        });
      }
    }
  } finally { backend.dispose(); }
});
