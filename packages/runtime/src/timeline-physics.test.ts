import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, createTimelineClip, type SerializedComponent, type SerializedTimelineClip } from "@haptic/core";
import { createInProcessRuntime } from "./driver";

/** Timeline Clips that move an actor with a Rigid Body, in a Play session on the native physics of a 3D and a 2D Scene. */
type Kind = "3d" | "2d";
const key = (Time: number, Value: unknown) => ({ id: `k${Time}`, Time, Value, Interpolation: "linear" as const, ArriveTangent: 0, LeaveTangent: 0 });

/** A lift that a Once clip with Restore State raises from 10 to 330 units and turns by 70 degrees in a second. */
async function lift(kind: Kind, motionType: "kinematic" | "dynamic") {
  const angles = (degrees: number) => ({ pitch: 0, yaw: kind === "3d" ? degrees : 0, roll: kind === "3d" ? 0 : degrees });
  const clip: SerializedTimelineClip = {
    ...createTimelineClip("raise", "Raise"), length: 1, whenFinished: "restore", timelineAsset: "story",
    objects: [{ id: "o", actorId: "lift", tracks: [
      { id: "t", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key(0, { x: 0, y: 10.1, z: 0 }), key(1, { x: 0, y: 330.3, z: 0 })] },
      { id: "r", target: { kind: "transform", property: "rotation" }, valueType: "rotator", keys: [key(0, angles(11)), key(1, angles(81))] },
    ] }],
  };
  const runtime = createInProcessRuntime({
    seed: 1, dt: 1 / 60, physicsWorld: kind, playSceneGuid: "level",
    playScene: { name: "Level", viewportMode: kind, folders: [], timelineClips: [clip], settings: { ...createDefaultSceneSettings(kind), physicsWorld: kind, gravity: [0, 0, 0] }, actors: [
      createActor("lift", "Lift", { classId: "Lift", components: [
        { id: "body", classId: "RigidBodyComponent", properties: { motionType } },
        { id: "shape", classId: "ColliderComponent", properties: { shape: kind === "3d" ? { kind: "box", halfExtents: { x: 50, y: 5, z: 50 } } : { kind: "box2d", halfExtents: { x: 50, y: 5 } } } },
      ] as SerializedComponent[] }),
    ] },
  });
  await runtime.loadScripts([{ assetGuid: "lift-script", classId: "Lift", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "clip", event: "clip", isAsync: false }, { name: "put", event: "put", isAsync: false }],
    source: `export function clip(ctx) { ctx.timelineClipControl(ctx.getTimelineClip(ctx.getTimeline("story"), "level", "raise"), ctx.args.action, { time: ctx.args.time }); }
export function put(ctx) { ctx.setActorLocation(ctx.self, ctx.args.location); }` }]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  const actor = runtime.getWorld().findActor("lift")!;
  const call = (event: string, args: Record<string, unknown>) => runtime.invokeScriptEvent("Lift", event, actor, args);
  return {
    runtime, actor, control: (action: string, time = 0) => call("clip", { action, time }), put: (y: number) => call("put", { location: { x: 0, y, z: 0 } }),
    ticks: (count: number) => { for (let index = 0; index < count; index++) runtime.tick(); },
    /** The turn about the axis the clip turns it by, in degrees. */
    turn: () => { const { y, z, w } = actor.transform.rotation; return 2 * Math.atan2(kind === "3d" ? y : z, w) * 180 / Math.PI; },
  };
}

describe.each(["3d", "2d"] as const)("Restore State on an actor with a Rigid Body in a %s Scene", (kind) => {
  it.each(["Set Position", "Stop"] as const)("puts a Kinematic one back where it stood before the clip touched it, after %s and physics steps", async (rest) => {
    const { runtime, actor, control, ticks, turn } = await lift(kind, "kinematic");
    try {
      ticks(2);
      if (rest === "Stop") { control("play"); ticks(20); control("stop"); } else control("setPosition", 0.31);
      ticks(3);
      // The body holds the clip's pose, in the numbers of the physics engine.
      expect(actor.transform.position.y).toBeCloseTo(rest === "Stop" ? 10.1 : 109.4, 0);
      control("play");
      ticks(70);
      expect(actor.transform.position.y).toBeCloseTo(0, 3);
      expect(turn()).toBeCloseTo(0, 2);
    } finally { runtime.stop(); }
  });

  it("puts a Kinematic one where the game had put it while the clip lay still", async () => {
    const { runtime, actor, control, put, ticks, turn } = await lift(kind, "kinematic");
    try {
      ticks(2);
      control("setPosition", 0.31);
      ticks(3);
      put(-40);
      ticks(3);
      control("play");
      ticks(70);
      expect(actor.transform.position.y).toBeCloseTo(-40, 3);
      // Nobody turned it but the clip.
      expect(turn()).toBeCloseTo(0, 2);
    } finally { runtime.stop(); }
  });
});
