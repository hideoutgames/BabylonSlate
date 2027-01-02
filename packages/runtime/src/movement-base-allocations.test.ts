import { expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, type SerializedComponent } from "@haptic/core";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { createInProcessRuntime } from "./driver";

const HEROES = 20, M = 100;

/** Bytes a frame of one step takes for each of `HEROES` characters that stand on `base`, which goes to and fro if it `moves`. */
async function bytes(kind: "3d" | "2d", base: "static" | "kinematic", moves: boolean): Promise<number> {
  const box = kind === "3d" ? { kind: "box", halfExtents: { x: 50 * M, y: 20, z: 200 } } : { kind: "box2d", halfExtents: { x: 50 * M, y: 20 } };
  const runtime = createInProcessRuntime({ seed: 1, dt: 1 / 60, playScene: { name: "Level", viewportMode: kind, settings: { ...createDefaultSceneSettings(), physicsWorld: kind }, folders: [], actors: [
    createActor("deck", "deck", { components: [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: base } }, { id: "shape", classId: "ColliderComponent", properties: { shape: box } }] as SerializedComponent[] }),
    ...Array.from({ length: HEROES }, (_, n) => createActor(`hero${n}`, `hero${n}`, { transform: { position: [(n - HEROES / 2) * 200, 112, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "walk", classId: "MovementComponent", properties: {} }] as SerializedComponent[] })),
  ] } as never });
  try {
    await runtime.loadPhysics();
    runtime.realizePlayWorld();
    runtime.start();
    const deck = runtime.getWorld().findActor("deck")!;
    let frame = 0;
    return allocatedBytesPerCall(() => {
      if (moves) deck.transform.position.x += frame++ % 200 < 100 ? 1.5 : -1.5;
      runtime.tick();
    }, 200) / HEROES;
  } finally { runtime.stop(); }
}

it.each(["3d", "2d"] as const)("makes no objects of its own to carry a character, in the bytes that takes over one that stands on a floor, in %s", async (kind) => {
  const still = await bytes(kind, "static", false), parked = await bytes(kind, "kinematic", false), carried = await bytes(kind, "kinematic", true);
  // What is left is the engines': their answers to the reads and the sweep, and numbers that are boxed on the way.
  expect(parked - still).toBeLessThan(kind === "3d" ? 500 : 800);
  expect(carried - still).toBeLessThan(kind === "3d" ? 2_200 : 3_800);
}, 60_000);
