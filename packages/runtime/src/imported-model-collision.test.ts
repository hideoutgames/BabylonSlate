import { expect, it } from "vitest";
import {
  decodePackedModelAsset,
  encodePackedModelAsset,
  importModel,
  normalizeModelPayload,
  type ModelPayload,
} from "@haptic/assets";
import { boxMesh, capsuleMesh, sceneGlb, type FixtureMesh } from "@haptic/assets/test-support/collision-glb";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

/** Imports a rock 20 cm wide whose collision is `mesh`, named `name`, 1 m up and 2 m along the file's X. */
async function importPlatform(name: string, mesh: FixtureMesh): Promise<ModelPayload> {
  const results = await importModel(sceneGlb([
    { name: "Rock", mesh: boxMesh([0.1, 0.1, 0.1]) },
    { name, mesh, translation: [2, 1, 0] },
  ]), { fileName: "rock.glb", existingGuids: new Set() });
  const model = results.find((result) => result.type === "Model")!;
  // An exported game reads its Models from this envelope.
  return decodePackedModelAsset(encodePackedModelAsset(normalizeModelPayload(model.payload), model.chunks[0]!.data))!.payload;
}

/** Drops a 10 cm ball for two seconds onto a Mesh that uses `model`'s Simple Collision. */
async function dropBall(model: ModelPayload): Promise<{ y: number; early: number }> {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const spawn = (guid: string, position: { x: number; y: number; z: number }, components: Array<[string, Record<string, unknown>]>) => {
    const actor = world.createActor({ classId: "Actor", guid, transform: { ...identityTransform(), position } });
    for (const [classId, variables] of components) actor.attachComponent(world.createComponent({ classId, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  spawn("rock", { x: 0, y: 0, z: 0 }, [["MeshComponent", { assetGuid: "rock-model", collisionMode: "simple" }]]);
  // The file's +X is drawn at -X.
  const ball = spawn("ball", { x: -200, y: 250, z: 0 }, [
    ["RigidBodyComponent", { motionType: "dynamic", mass: 1, gravityScale: 1, linearDamping: 0, angularDamping: 0 }],
    ["ColliderComponent", { shape: { kind: "box", halfExtents: { x: 10, y: 10, z: 10 } } }],
  ]);
  const sync = new PhysicsWorldSync(await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -981, z: 0 } }));
  try {
    sync.setModelContent({ models: { "rock-model": model } });
    for (let step = 0; step < 105; step++) sync.step(1 / 60, world);
    const early = ball.transform.position.y;
    for (let step = 0; step < 15; step++) sync.step(1 / 60, world);
    return { y: ball.transform.position.y, early };
  } finally {
    sync.dispose();
  }
}

it.each([
  ["UBX_Rock", boxMesh([0.5, 0.25, 0.5]), "box", 125],
  ["UCX_Rock", boxMesh([0.5, 0.25, 0.5]), "generated", 125],
  ["Rock-colonly", boxMesh([0.5, 0.25, 0.5]), "mesh", 125],
  ["USP_Rock", capsuleMesh(0.5, 0), "sphere", 150],
  ["UCP_Rock", capsuleMesh(0.25, 0.5), "capsule", 175],
] as const)("rests a falling body on a file's %s, where the file put it", async (name, mesh, kind, top) => {
  const model = await importPlatform(name, mesh);
  expect(model.simpleColliders).toMatchObject([{ kind }]);
  const { y, early } = await dropBall(model);
  // The body's centre is 10 cm above the shape's top, and still.
  expect(Math.abs(y - (top + 10))).toBeLessThan(1);
  expect(Math.abs(y - early)).toBeLessThan(0.5);
});
