import { expect, it } from "vitest";
import type { Transform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend } from "@haptic/physics";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { PhysicsWorldSync } from "./physics-sync";

const LIFTS = 20;
const DT = 1 / 60;
const poseAt = (x: number, y: number): Transform => ({ position: { x: x + 0.5, y: y + 0.5, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });

/**
 * Bytes the physics of a frame takes for each of `LIFTS` Kinematic bodies, the engine and its bindings included: a
 * script moved them all, and the frame runs `steps` steps, beside a character (`near`) or without one.
 */
async function bytes(kind: "3d" | "2d", steps: number, near: boolean): Promise<number> {
  const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
  const world = new World({ seed: 1, dt: DT, classRegistry: new ClassRegistry() }), sync = new PhysicsWorldSync(backend);
  const spawn = (guid: string, transform: Transform, parts: [string, Record<string, unknown>][]) => {
    const actor = world.createActor({ classId: "Actor", guid, transform });
    for (const [classId, variables] of parts) actor.attachComponent(world.createComponent({ classId, guid: `${guid}-${classId}`, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  const hero = spawn("hero", poseAt(0, 400), [["MovementComponent", {}]]);
  const shape = kind === "3d" ? { kind: "box", halfExtents: { x: 20, y: 5, z: 20 } } : { kind: "box2d", halfExtents: { x: 20, y: 5 } };
  const lifts = Array.from({ length: LIFTS }, (_, n) => spawn(`lift${n}`, poseAt((n % 5) * 50, Math.floor(n / 5) * 50), [["RigidBodyComponent", { motionType: "kinematic" }], ["ColliderComponent", { shape }]]));
  sync.syncFromWorld(world);
  const ahead = () => { if (near) sync.expectWalker(hero, hero.components[0]!, 1e4); sync.lookAhead(); return false; };
  let frame = 0;
  const run = () => {
    const by = frame++ % 200 < 100 ? 1.5 : -1.5;
    for (let at = 0; at < LIFTS; at++) { lifts[at]!.transform.position.y += by; sync.teleportActor(lifts[at]!, world); }
    sync.beginSteps(steps, DT);
    for (let step = 0; step < steps; step++) sync.step(DT, world, 0, 0, ahead);
  };
  try { return allocatedBytesPerCall(run, 200) / LIFTS; } finally { sync.dispose(); backend.dispose(); }
}

// No pose, record or table is made for a body. What is left is small and everywhere: numbers that are boxed on the way,
// Rapier's answers to a read, native answers about contacts, and lists that fill up anew.
it.each([
  ["3d", 1, false, 800], ["3d", 1, true, 1_050], ["3d", 3, true, 3_100], ["2d", 1, false, 900], ["2d", 1, true, 1_400], ["2d", 3, true, 4_300],
] as const)("takes little for each body a script moves, in %s with %i steps a frame, a character near: %s", async (kind, steps, near, most) => {
  expect(await bytes(kind, steps, near)).toBeLessThan(most);
}, 60_000);
