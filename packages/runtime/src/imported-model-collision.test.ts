import { describe, expect, it } from "vitest";
import {
  decodePackedModelAsset,
  encodePackedModelAsset,
  importModel,
  normalizeModelPayload,
  type ModelPayload,
} from "@haptic/assets";
import { boxMesh, capsuleMesh, sceneGlb, towerGlb, type FixtureMesh } from "@haptic/assets/test-support/collision-glb";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend, type Vec3 } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

async function importedModel(bytes: Uint8Array): Promise<ModelPayload> {
  const results = await importModel(bytes, { fileName: "rock.glb", existingGuids: new Set() });
  const model = results.find((result) => result.type === "Model")!;
  // An exported game reads its Models from this envelope.
  return decodePackedModelAsset(encodePackedModelAsset(normalizeModelPayload(model.payload), model.chunks[0]!.data))!.payload;
}

/** A rock 20 cm wide whose collision is `mesh`, named `name`, 1 m up and 2 m along the file's X. */
const importPlatform = (name: string, mesh: FixtureMesh): Promise<ModelPayload> =>
  importedModel(sceneGlb([{ name: "Rock", mesh: boxMesh([0.1, 0.1, 0.1]) }, { name, mesh, translation: [2, 1, 0] }]));

type Components = Array<[classId: string, variables: Record<string, unknown>]>;

/**
 * Where a body is after 105 and 120 steps of a sixtieth of a second that sets out at `from`, beside a Mesh at the origin
 * that uses `model`'s Simple Collision, and has `modelComponents` too.
 */
async function moveBody(
  model: ModelPayload,
  from: Vec3,
  collider: Record<string, unknown>,
  { velocity = { x: 0, y: 0, z: 0 }, gravity = 0, modelComponents = [] as Components } = {},
): Promise<{ early: Vec3; end: Vec3 }> {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const spawn = (guid: string, position: Vec3, components: Components) => {
    const actor = world.createActor({ classId: "Actor", guid, transform: { ...identityTransform(), position } });
    for (const [classId, variables] of components) actor.attachComponent(world.createComponent({ classId, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  spawn("rock", { x: 0, y: 0, z: 0 }, [["MeshComponent", { assetGuid: "rock-model", collisionMode: "simple" }], ...modelComponents]);
  const body = spawn("body", { ...from }, [
    ["RigidBodyComponent", { motionType: "dynamic", mass: 1, gravityScale: 1, linearDamping: 0, angularDamping: 0 }],
    ["ColliderComponent", collider],
  ]);
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -gravity, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  try {
    sync.setModelContent({ models: { "rock-model": model } });
    sync.syncFromWorld(world);
    backend.setBodyLinearVelocity("body:body", velocity);
    for (let step = 0; step < 105; step++) sync.step(1 / 60, world);
    const early = { ...body.transform.position };
    for (let step = 0; step < 15; step++) sync.step(1 / 60, world);
    return { early, end: { ...body.transform.position } };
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
  // The file's +X is drawn at -X.
  const box = { shape: { kind: "box", halfExtents: { x: 10, y: 10, z: 10 } } };
  const { early, end } = await moveBody(model, { x: -200, y: 250, z: 0 }, box, { gravity: 981 });
  // The body's centre is 10 cm above the shape's top, and still.
  expect(Math.abs(end.y - (top + 10))).toBeLessThan(1);
  expect(Math.abs(end.y - early.y)).toBeLessThan(0.5);
});

describe("a Model with the collision Tile3D writes", () => {
  const RADIUS = 20;
  const ball = { shape: { kind: "sphere", radius: RADIUS }, friction: 0, restitution: 0 };
  const PAST = -400;

  // In centimetres, with the file's X mirrored; a ball flies along -Z from z 600.
  it.each([
    ["through the opening of the arch", -550, 100, PAST],
    ["into a post of the arch", -450, 100, 100 + RADIUS],
    ["into the lintel of the arch", -550, 250, 100 + RADIUS],
    ["into the low wall", 50, 50, 300 + RADIUS],
    ["past the low wall, into the tower it touches", -50, 50, 100 + RADIUS],
    ["over the low wall, into the tower behind it", 50, 200, 100 + RADIUS],
    ["between the tower and the wall apart", 200, 50, PAST],
    ["into the wall apart", 350, 100, 100 + RADIUS],
    ["under the arm, which is a node of its own", -200, 250, PAST],
    ["into the arm's collision, above what is drawn of the arm", -200, 385, 50 + RADIUS],
  ])("lets a ball fly %s", async (_way, x, y, z) => {
    const { end } = await moveBody(await importedModel(towerGlb()), { x, y, z: 600 }, ball, { velocity: { x: 0, y: 0, z: -500 } });
    expect(Math.abs(end.z - z)).toBeLessThan(2);
    expect(Math.hypot(end.x - x, end.y - y)).toBeLessThan(2);
  });

  it.each([
    ["stands still", []],
    ["is a moving body", [["RigidBodyComponent", { motionType: "dynamic", mass: 1e6, gravityScale: 0 }]]],
  ] as Array<[string, Components]>)("carries a ball on its triangles when it %s", async (_state, modelComponents) => {
    const { end } = await moveBody(await importedModel(towerGlb()), { x: -550, y: 400, z: 50 }, ball, { gravity: 981, modelComponents });
    expect(Math.abs(end.y - (300 + RADIUS))).toBeLessThan(3);
  });
});
