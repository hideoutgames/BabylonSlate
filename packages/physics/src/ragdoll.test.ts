import { expect, it, vi } from "vitest";
import { parseRagdollProperties, type RagdollBonePose } from "@haptic/core";
import { HavokPhysicsBackend } from "./havok-backend";
import { UNITS_PER_METRE } from "@haptic/core";
import { RagdollPhysics } from "./ragdoll";

const bones: RagdollBonePose[] = [
  { name: "hip", parentName: null, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 } },
  { name: "knee", parentName: "hip", position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0.3826834323650898, w: 0.9238795325112867 } },
  { name: "foot", parentName: "knee", position: { x: 0.7, y: 1.7, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
];
const properties = () => parseRagdollProperties({ enabled: true, totalMass: 3, radius: 0.1 });

it("builds from the captured pose and keeps limbs connected when a queried bone is struck", async () => {
  const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  // A ragdoll a person's size: the bone lengths above in metres.
  const M = UNITS_PER_METRE;
  const metreBones = bones.map((bone) => ({ ...bone, position: { x: bone.position.x * M, y: bone.position.y * M, z: bone.position.z * M } }));
  try {
    const ragdoll = new RagdollPhysics(backend, "actor", "ragdoll", metreBones, parseRagdollProperties({ enabled: true, totalMass: 3, radius: 0.1 * M }));
    const initial = ragdoll.readPose();
    expect(initial.map((bone) => bone.position)).toEqual(metreBones.map((bone) => bone.position));
    expect(initial[0]!.rotation.z).toBeCloseTo(Math.SQRT1_2);
    const hit = backend.lineTrace({ x: -2 * M, y: 0.5 * M, z: 0 }, { x: 2 * M, y: 0.5 * M, z: 0 });
    expect(hit.actorId).toBe("actor");
    expect(hit.bodyId).not.toBeNull();
    backend.addImpulse(hit.bodyId!, { x: -2 * M, y: 1 * M, z: 1 * M });
    for (let i = 0; i < 90; i++) backend.step(1 / 60);
    const result = ragdoll.readPose();
    const at = (name: string) => {
      const p = result.find((bone) => bone.name === name)!.position;
      return { x: p.x / M, y: p.y / M, z: p.z / M };
    };
    const hip = at("hip"), knee = at("knee"), foot = at("foot");
    expect(Math.hypot(hip.x - knee.x, hip.y - knee.y, hip.z - knee.z)).toBeCloseTo(1, 1);
    expect(Math.hypot(foot.x - knee.x, foot.y - knee.y, foot.z - knee.z)).toBeCloseTo(Math.sqrt(0.98), 1);
    expect(hip.x).toBeLessThan(-0.2);
    ragdoll.dispose();
    ragdoll.dispose();
    expect(backend.numBodies).toBe(0);
    expect(ragdoll.readPose()).toEqual([]);
    expect(backend.lineTrace({ x: -10 * M, y: 0, z: 0 }, { x: 10 * M, y: 0, z: 0 }).hit).toBe(false);
  } finally { backend.dispose(); }
});

it("validates the skeleton before mutation and rolls back every native resource if joint construction fails", async () => {
  const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  try {
    expect(() => new RagdollPhysics(backend, "actor", "bad", [bones[0]!, { ...bones[1]!, parentName: "missing" }], properties())).toThrow("parent");
    expect(() => new RagdollPhysics(backend, "actor", "bad", bones, { ...properties(), boneNames: ["hip", "foot"] })).toThrow("connected");
    expect(backend.numBodies).toBe(0);
    const original = backend.createConstraint.bind(backend);
    let allocations = 0;
    const fail = vi.spyOn(backend, "createConstraint").mockImplementation((desc) => {
      if (++allocations === 2) throw new Error("joint setup failed");
      original(desc);
    });
    expect(() => new RagdollPhysics(backend, "actor", "partial", bones, properties())).toThrow("joint setup");
    fail.mockRestore();
    expect(backend.numBodies).toBe(0);
    // Reuse the same namespace after failure: no stale native body/joint may survive.
    const retry = new RagdollPhysics(backend, "actor", "partial", bones, properties());
    for (let i = 0; i < 10; i++) backend.step(1 / 60);
    expect(retry.readPose().every((bone) => Number.isFinite(bone.position.x))).toBe(true);
    retry.dispose();
  } finally { backend.dispose(); }
});

it("transfers translation and rotation using both source and bone collider mass centers", async () => {
  const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  try {
    const ragdoll = new RagdollPhysics(backend, "actor", "moving", bones, properties(), {
      linear: { x: 2, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 2 }, centerOfMass: { x: 1, y: 2, z: 3 },
    });
    const hit = backend.lineTrace({ x: -2, y: 0.5, z: 0 }, { x: 2, y: 0.5, z: 0 });
    const velocity = backend.getBodyVelocity(hit.bodyId!)!;
    expect(velocity.centerOfMass.x).toBeCloseTo(0);
    expect(velocity.centerOfMass.y).toBeCloseTo(0.5);
    expect(velocity.linear.x).toBeCloseTo(5);
    expect(velocity.linear.y).toBeCloseTo(-2);
    expect(velocity.angular.z).toBeCloseTo(2);
    ragdoll.addImpulse({ x: 3, y: 0, z: 0 }, 2);
    const pushed = backend.getBodyVelocity(hit.bodyId!)!;
    expect(pushed.linear.x).toBeCloseTo(7);
    expect(pushed.linear.y).toBeCloseTo(-2);
    // A whole-assembly impulse must not apply accidental torque at bone pivots.
    expect(pushed.angular.z).toBeCloseTo(2);
    ragdoll.dispose();
  } finally { backend.dispose(); }
});
