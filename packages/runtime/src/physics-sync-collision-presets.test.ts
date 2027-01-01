import { describe, expect, it, vi } from "vitest";
import * as physics from "@haptic/physics";
import { createActor, createDefaultScene, identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import { PhysicsWorldSync } from "./physics-sync";

const box = { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } };
const PRESETS = [{ id: "ghost-pass", layer: 2, mask: 0xffffffef, overlapMask: 0x10 }];

function filterOf(variables: Record<string, unknown>, collisionPresets?: typeof PRESETS) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actor = world.createActor({ classId: "Actor", guid: "actor", transform: identityTransform() });
  actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static", mass: 0 } }));
  actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "collider", variables: { shape: box, ...variables } }));
  world.spawnActorNow(actor);
  const backend = physics.createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
  const commit = vi.spyOn(backend, "applyColliderChanges");
  const sync = new PhysicsWorldSync(backend, { collisionPresets });
  try {
    sync.syncFromWorld(world);
    const desc = commit.mock.calls.flatMap(([, changes]) => changes.upsert).at(-1);
    return desc && { layer: desc.layer, mask: desc.mask, overlapMask: desc.overlapMask };
  } finally {
    sync.dispose();
  }
}

describe("Collision Presets", () => {
  it("gives a collider its preset's layer and mask", () => {
    expect(filterOf({ layer: 1, mask: 4, collisionPreset: "ghost-pass" }, PRESETS)).toEqual({ layer: 2, mask: 0xffffffef, overlapMask: 0x10 });
  });

  it("keeps a Custom collider's own layer and responses, as for a removed preset", () => {
    const own = { layer: 1, mask: 4, overlapMask: 8 };
    expect(filterOf({ ...own, collisionPreset: "custom" }, PRESETS)).toEqual(own);
    expect(filterOf({ ...own, collisionPreset: "removed" }, PRESETS)).toEqual(own);
  });

  it.each(["ColliderComponent", "MeshComponent", "DynamicRuntimeMeshComponent", "RagdollComponent"])("a script reads the layer and responses that a %s takes from its preset, as the preset is now", async (classId) => {
    // Its own values are those of the day it was set to the preset, which has been edited since.
    const stored = { layer: 1, mask: 0xffffffff, overlapMask: 0 };
    const part = (id: string, collisionPreset: string) => ({ id, classId, properties: { ...(classId === "ColliderComponent" ? { shape: box } : {}), ...stored, collisionPreset } });
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", physicsWorld: "3d", onCommand: () => {},
      collisionPresets: [{ id: "ghost-pass", name: "Ghost Pass", layer: 2, mask: 0x9, overlapMask: 0x10 }, { id: "last", name: "Last", layer: 0x80000000, mask: 0xffffffff, overlapMask: 0 }],
      playScene: { ...createDefaultScene(), actors: [createActor("reader", "Reader", { classId: "Reader", components: [part("on-preset", "ghost-pass"), part("own", "custom"), part("lost", "removed"), part("last", "last"), { id: "bare", classId, properties: {} }] })] },
    });
    await runtime.loadScripts([{
      classId: "Reader", parentClassId: "Actor", assetGuid: "reader-script", anchors: [], entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
      source: `export function begin(ctx) {
        const read = (id) => ["layer", "mask", "overlapMask"].map((name) => ctx.$getVariableFrom(ctx.getComponentById(ctx.self, id), name));
        const before = ["on-preset", "own", "lost", "last", "bare"].map(read);
        ctx.$setVariableOn(ctx.getComponentById(ctx.self, "on-preset"), "mask", 4);
        ctx.$setVariable("read", [...before, read("on-preset")]);
      }`,
    }]);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      // Every layer is -1 and the 32nd one -2147483648, as the bitwise nodes give them.
      expect(runtime.getWorld().findActor("reader")!.getVariable("read")).toEqual([[2, 0x9, 0x10], [1, -1, 0], [1, -1, 0], [-2147483648, -1, 0], [1, -1, 0], [2, 4, 0x10]]);
    } finally { runtime.stop(); }
  });
});
