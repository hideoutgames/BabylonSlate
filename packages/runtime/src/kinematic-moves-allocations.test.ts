import { expect, it } from "vitest";
import type { Transform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createSoftwarePhysicsBackend, type PhysicsBackend } from "@haptic/physics";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { PhysicsWorldSync } from "./physics-sync";

const LIFTS = 20;
const DT = 1 / 60;
type Pose = Pick<Transform, "position" | "rotation">;

const poseAt = (x: number, y: number): Transform => ({ position: { x: x + 0.5, y: y + 0.5, z: 0.5 }, rotation: { x: 0, y: 0.6, z: 0, w: 0.8 }, scale: { x: 1, y: 1, z: 1 } });
function write(from: Pose, to: Pose): void {
  to.position.x = from.position.x; to.position.y = from.position.y; to.position.z = from.position.z;
  to.rotation.x = from.rotation.x; to.rotation.y = from.rotation.y; to.rotation.z = from.rotation.z; to.rotation.w = from.rotation.w;
}

/** A backend whose bodies go where they are sent, and that allocates nothing for it: a reading is the sync's own. */
function plainBackend(): PhysicsBackend {
  const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }), createBody = backend.createBody.bind(backend);
  const poses = new Map<string, Pose>(), targets = new Map<string, Pose>();
  const arrive = (target: Pose, bodyId: string): void => write(target, poses.get(bodyId)!);
  return Object.assign(backend, {
    createBody(desc: Parameters<typeof createBody>[0]) {
      createBody(desc);
      for (const bodies of [poses, targets]) bodies.set(desc.id, poseAt(0, 0));
    },
    readBodyTransform(bodyId: string, out: Pose) { write(poses.get(bodyId)!, out); return true; },
    placeBodies(placements: Parameters<NonNullable<PhysicsBackend["placeBodies"]>>[0]) {
      for (const { bodyId, transform } of placements) { write(transform, poses.get(bodyId)!); write(transform, targets.get(bodyId)!); }
    },
    setBodyTargetTransform(bodyId: string, pose: Pose) { write(pose, targets.get(bodyId)!); },
    bodyReach: () => 25,
    step() { targets.forEach(arrive); },
  });
}

/** Bytes the sync takes for each of `LIFTS` bodies in a frame that moves them all and runs `steps` steps, with a character at `heroAt`. */
function bytes(steps: number, heroAt: number): number {
  const world = new World({ seed: 1, dt: DT, classRegistry: new ClassRegistry() }), backend = plainBackend(), sync = new PhysicsWorldSync(backend);
  const spawn = (guid: string, transform: Transform, parts: [string, Record<string, unknown>][]) => {
    const actor = world.createActor({ classId: "Actor", guid, transform });
    for (const [classId, variables] of parts) actor.attachComponent(world.createComponent({ classId, guid: `${guid}-${classId}`, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  const hero = spawn("hero", poseAt(heroAt, 0), [["MovementComponent", {}]]);
  const shape = { kind: "box", halfExtents: { x: 20, y: 5, z: 20 } };
  const lifts = Array.from({ length: LIFTS }, (_, n) => spawn(`lift${n}`, poseAt((n % 5) * 50, Math.floor(n / 5) * 50), [["RigidBodyComponent", { motionType: "kinematic" }], ["ColliderComponent", { shape }]]));
  sync.syncFromWorld(world);
  const ahead = () => { sync.expectWalker(hero, hero.components[0]!, 500); sync.lookAhead(); return false; };
  let frame = 0;
  const run = () => {
    const by = frame++ % 200 < 100 ? 1.5 : -1.5;
    for (let at = 0; at < LIFTS; at++) { lifts[at]!.transform.position.y += by; sync.teleportActor(lifts[at]!, world); }
    sync.beginSteps(steps, DT);
    for (let step = 0; step < steps; step++) sync.step(DT, world, 0, 0, ahead);
  };
  try { return allocatedBytesPerCall(run, 200) / LIFTS; } finally { backend.dispose(); }
}

it("sends a moved body ahead for a character and shares its way among the steps of a frame without new objects for it", () => {
  // V8 compiles the path in the first reading.
  bytes(1, 0);
  const far = bytes(1, 1e6);
  expect(bytes(1, 0) - far).toBeLessThan(100);
  // Three steps that share a frame's way cost what three frames of one step do.
  expect(bytes(3, 1e6)).toBeLessThan(3.3 * far);
}, 60_000);
