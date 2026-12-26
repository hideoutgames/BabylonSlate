import { expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";

const collider: SerializedComponent = { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } };
const body = (motionType: string): SerializedComponent[] => [
  { id: "body", classId: "RigidBodyComponent", properties: { motionType, mass: 1, gravityScale: 1, linearDamping: 0, angularDamping: 0 } }, collider,
];
const placed = (x: number) => ({ position: [x, 5, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });

it("reports what a session holds with its stats: actors, components, bodies, moving bodies and waiting script timing", async () => {
  const stats: Array<Extract<CommandMessage, { type: "stats" }>> = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, gravity: [0, -10, 0],
    onCommand: (command) => { if (command.type === "stats") stats.push(command); },
    playScene: {
      name: "Counts", viewportMode: "3d", settings: { ...createDefaultSceneSettings(), gravity: [0, -10, 0] }, folders: [],
      actors: [
        createActor("falling", "Falling", { transform: placed(0), components: body("dynamic") }),
        createActor("resting", "Resting", { transform: placed(10), components: body("static") }),
        createActor("waiting", "Waiting", { classId: "Waiting", transform: placed(20) }),
      ],
    },
  });
  await runtime.loadScripts([{
    assetGuid: "waiting", classId: "Waiting", parentClassId: "Actor", anchors: [],
    source: "export async function onBeginPlay(ctx) { await Promise.all([ctx.delay(100), ctx.delay(200)]); }",
    entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }],
  }]);
  await runtime.realizePlayWorld();
  runtime.start();
  const deadline = performance.now() + 5_000;
  // The command is sent five times a second of real time.
  while (stats.length < 2 && performance.now() < deadline) {
    runtime.frame(1 / 60);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const actors = runtime.getWorld().getActors();
  expect(stats.at(-1)!.live).toMatchObject({
    actors: actors.length, components: actors.reduce((sum, actor) => sum + actor.components.length, 0),
    bodies: 2, movedBodies: 1, delays: 2, timers: 0, tweens: 0, voices: 0,
  });
  expect(actors.length).toBeGreaterThanOrEqual(3);
  runtime.stop();
});
