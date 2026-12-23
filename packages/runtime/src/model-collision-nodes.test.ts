import { beforeAll, describe, expect, it } from "vitest";
import { importModel, normalizeModelPayload, type ModelPayload } from "@haptic/assets";
import { buildCollisionGlb, towerWithCollisions } from "@haptic/assets/test-support/collision-gltf";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend, type Vec3 } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

/**
 * A Model with collision nodes in a Havok world: a Mesh on Use Simple Collision is as solid as the nodes' shapes say,
 * and nowhere else. The fixture is written in metres; here it stands in centimetres, with X mirrored.
 */
const RADIUS = 20;
let model: ModelPayload;

beforeAll(async () => {
  const results = await importModel(buildCollisionGlb(towerWithCollisions()), { fileName: "Tower.glb", existingGuids: new Set() });
  model = normalizeModelPayload(results.find(({ type }) => type === "Model")!.payload);
});

/** Where a ball is two seconds after it set out beside the tower. */
async function ballAfter(from: Vec3, velocity: Vec3, { gravity = 0, moving = false } = {}): Promise<Vec3> {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const add = (guid: string, position: Vec3, components: Array<[string, Record<string, unknown>]>) => {
    const actor = world.createActor({ classId: "Actor", guid, transform: { ...identityTransform(), position } });
    for (const [classId, variables] of components) actor.attachComponent(world.createComponent({ classId, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  add("tower", { x: 0, y: 0, z: 0 }, [
    ["MeshComponent", { assetGuid: "tower-model", collisionMode: "simple" }],
    ...(moving ? [["RigidBodyComponent", { motionType: "dynamic", mass: 1e6, gravityScale: 0 }] as [string, Record<string, unknown>]] : []),
  ]);
  const ball = add("ball", { ...from }, [
    ["RigidBodyComponent", { motionType: "dynamic", mass: 1, linearDamping: 0 }],
    ["ColliderComponent", { shape: { kind: "sphere", radius: RADIUS }, friction: 0, restitution: 0 }],
  ]);
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -gravity, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  try {
    sync.setModelContent({ models: { "tower-model": model } });
    sync.syncFromWorld(world);
    backend.setBodyLinearVelocity("body:ball", velocity);
    for (let i = 0; i < 120; i++) sync.step(1 / 60, world);
    return { ...ball.transform.position };
  } finally {
    sync.dispose();
  }
}

describe("a body bumps into a Model's collision nodes", () => {
  const PAST = -400;
  it.each([
    ["through the opening of the arch", -550, 100, PAST],
    ["into a foot of the arch", -450, 100, 100 + RADIUS],
    ["into the top of the arch", -550, 250, 100 + RADIUS],
    ["into the low wall of the L", 50, 50, 300 + RADIUS],
    ["past the low wall, into the tower behind it", -50, 50, 100 + RADIUS],
    ["over the low wall, into the tower behind it", 50, 200, 100 + RADIUS],
    ["between the tower and the wall apart from it", 200, 50, PAST],
    ["into the wall apart", 350, 100, 100 + RADIUS],
    ["under the arm, which hangs from another node", -200, 250, PAST],
    ["into the arm's collision, above what is drawn of the arm", -200, 385, 50 + RADIUS],
  ])("%s", async (_name, x, y, z) => {
    const end = await ballAfter({ x, y, z: 600 }, { x: 0, y: 0, z: -500 });
    expect(Math.abs(end.z - z)).toBeLessThan(2);
    expect(Math.hypot(end.x - x, end.y - y)).toBeLessThan(2);
  });

  it("carries what falls on a shape of triangles, on a body that moves too", async () => {
    for (const moving of [false, true]) {
      const end = await ballAfter({ x: -550, y: 400, z: 50 }, { x: 0, y: 0, z: 0 }, { gravity: 981, moving });
      expect(Math.abs(end.y - (300 + RADIUS)), `moving ${moving}`).toBeLessThan(3);
    }
  });
});
