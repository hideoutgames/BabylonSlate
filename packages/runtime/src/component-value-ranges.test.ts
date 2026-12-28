/** What a script stores in a component's ranged number is what the component uses: held to `componentValueRange`. */
import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { isSceneLayerExclusiveComponent } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";

/** What each of `writes`, set in turn by a script on a component it added, reads as right after. */
async function written(classId: string, writes: ReadonlyArray<readonly [string, unknown]>): Promise<unknown[]> {
  const overlay = isSceneLayerExclusiveComponent(classId);
  const actors = [createActor("host", "Host", { classId: "Writer", components: [] })];
  const scene = createDefaultScene(overlay ? "2d" : "3d");
  if (overlay) scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", physicsWorld: overlay ? "2d" : "3d", onCommand: () => {},
    playScene: { ...scene, actors: overlay ? [] : actors },
    ...(overlay ? { sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors } } } : {}),
  });
  await runtime.loadScripts([{
    classId: "Writer", parentClassId: overlay ? "SceneLayerActor" : "Actor", assetGuid: "writer-script", anchors: [],
    source: `export function begin(ctx) {
      const part = ctx.addComponent(ctx.self, ${JSON.stringify(classId)});
      const read = [];
      for (const [name, value] of ${JSON.stringify(writes)}) {
        ctx.setVariableOn(part, name, value);
        read.push(ctx.getVariableFrom(part, name));
      }
      ctx.setVariable("read", read);
    }`,
    entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
  }]);
  await runtime.realizePlayWorld();
  runtime.start();
  try {
    runtime.tick();
    return runtime.getWorld().getActors().find((actor) => actor.classId === "Writer")!.getVariable("read") as unknown[];
  } finally {
    runtime.stop();
  }
}

/** [component, property, given, stored] */
type Case = readonly [string, string, unknown, unknown];

function holds(cases: readonly Case[]): void {
  it.each([...new Set(cases.map(([classId]) => classId))])("%s", async (classId) => {
    const own = cases.filter((entry) => entry[0] === classId);
    const read = await written(classId, own.map(([, name, given]) => [name, given]));
    expect(own.map(([, name, given], index) => [name, given, read[index]])).toEqual(own.map(([, name, given, stored]) => [name, given, stored]));
  });
}

describe("a script's number is held to what the component can use", () => {
  // Havok refuses a negative damping, friction or restitution, and a Ragdoll any number out of range.
  holds([
    ["RigidBodyComponent", "mass", -5, 0.001],
    ["RigidBodyComponent", "linearDamping", -1, 0],
    ["RigidBodyComponent", "angularDamping", -1, 0],
    ["RigidBodyComponent", "gravityScale", -1, -1],
    ["ColliderComponent", "friction", -1, 0],
    ["ColliderComponent", "restitution", -1, 0],
    ["PhysicsConstraintComponent", "distance", -10, 0],
    ["PhysicsConstraintComponent", "maxAngle", 720, 180],
    ["RagdollComponent", "totalMass", 0, 0.001],
    ["RagdollComponent", "radius", 0.05, 0.1],
    ["RagdollComponent", "angularLimit", 270, 180],
    ["RagdollComponent", "restitution", 2, 1],
    ["MovementComponent", "maxSpeed", -100, 0],
    ["MovementComponent", "airControl", 4, 1],
    ["MovementComponent", "maxSlopeAngle", 120, 89.9],
    ["MovementComponent", "radius", 0, 0.1],
  ]);
});
