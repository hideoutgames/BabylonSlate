import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type RagdollBonePose } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";
import { replayTracePayload } from "./testing/trace-replay";

const STEP = 1 / 60;
const M = UNITS_PER_METRE;
/** About 3 m/s: the bones' own speed, which Havok sets from the impulse, is measured. */
const SPEED = 3 * M;
const at = (hz: number, count: number): number[] => Array.from({ length: count }, () => 1 / hz);
const irregular = (count: number): number[] => Array.from({ length: count }, (_, index) => [16.7, 33.4, 8, 50, 2][index % 5]! / 1000);

/** Hips and head, one metre apart; the actor stands one metre below the hips. */
const capturedPose: RagdollBonePose[] = [
  { name: "hips", parentName: null, position: { x: 0, y: 5 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
  { name: "head", parentName: "hips", position: { x: 0, y: 6 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
];

/** 60 kg over two bones: an impulse of 180 kg·m/s gives each about 3 m/s. */
const launcher: CompiledScript = {
  assetGuid: "launcher", classId: "Hero", parentClassId: "Actor", anchors: [],
  source: `export function launch(ctx) {
    ctx.callComponentFunction(ctx.getComponentById(ctx.self, "ragdoll"), "addImpulse", { impulse: { x: ${SPEED * 60}, y: 0, z: 0 }, strength: 1 });
  }`,
  entryPoints: [{ name: "launch", event: "Launch", isAsync: false }],
};

/** An active, weightless, undamped ragdoll; `launch` sends both bones along +X at `SPEED`. */
async function session() {
  const commands: CommandMessage[] = [];
  const hero = createActor("hero", "Hero", {
    classId: "Hero",
    transform: { position: [0, 4 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: "ragdoll", classId: "RagdollComponent", properties: { enabled: true, linearDamping: 0, angularDamping: 0 } }],
  });
  const runtime = createInProcessRuntime({
    seed: 1, gravity: [0, 0, 0],
    playScene: { name: "Ragdoll", viewportMode: "3d", settings: { ...createDefaultSceneSettings(), gravity: [0, 0, 0] }, folders: [], actors: [hero] },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([launcher]);
  await runtime.loadPhysics();
  runtime.start();
  await runtime.realizePlayWorld();
  const actor = (): Actor => runtime.getWorld().findActor("hero")!;
  // The first step asks the renderer for the pose; answer as the renderer would.
  runtime.frame(STEP);
  const request = commands.find((command) => command.type === "captureRagdollPose");
  if (!request) throw new Error("Expected a capture request");
  runtime.applyRagdollPoseCaptured({ type: "ragdollPoseCaptured", slotId: request.slotId, requestId: request.requestId, bones: capturedPose });
  const backend = runtime.getPhysicsSync()!.getBackend();
  /** The bone's latest step pose, x then y. */
  const trueBone = (index: number) => backend.getBodyTransform(`${request.requestId}:bone:${index}`)!.position;
  /** The bone as the renderer was last sent it (seven numbers per bone, captured order). */
  const shownBone = (index: number) => {
    const poses = commands.filter((command) => command.type === "setRagdollPose").at(-1)!.poses;
    return { x: poses[index * 7]!, y: poses[index * 7 + 1]!, z: poses[index * 7 + 2]! };
  };
  const poseCommands = () => commands.filter((command) => command.type === "setRagdollPose").length;
  const launch = () => { runtime.invokeScriptEvent("Hero", "Launch", actor()); };
  return { runtime, commands, actor, trueBone, shownBone, poseCommands, launch };
}

/** The bones' true speed along X over one Step. */
function velocity(s: Awaited<ReturnType<typeof session>>): number {
  const before = s.trueBone(0).x;
  s.runtime.tick();
  return (s.trueBone(0).x - before) / STEP;
}

/** Run `deltas`, collecting per-frame speeds of the shown bones, the true bones and the shown actor. */
function speeds(s: Awaited<ReturnType<typeof session>>, deltas: number[]) {
  const shown: number[][] = [[], []];
  const stepped: number[] = [];
  let last = [s.shownBone(0).x, s.shownBone(1).x];
  let lastTrue = s.trueBone(0).x;
  for (const delta of deltas) {
    s.runtime.frame(delta);
    const next = [s.shownBone(0).x, s.shownBone(1).x];
    for (const bone of [0, 1]) shown[bone]!.push((next[bone]! - last[bone]!) / delta);
    stepped.push((s.trueBone(0).x - lastTrue) / delta);
    // Root and limbs are one rigid pose in every frame: the actor stays one metre below the hips, the head above.
    expect(s.actor().transform.position.x).toBeCloseTo(next[0]!, 9);
    expect(s.actor().transform.position.y).toBeCloseTo(s.shownBone(0).y - M, 9);
    expect(next[1]! - next[0]!).toBeCloseTo(0, 4);
    last = next;
    lastTrue = s.trueBone(0).x;
  }
  return { shown, stepped };
}

describe("ragdoll bone display interpolation", () => {
  it.each([
    ["144 Hz", at(144, 288)],
    ["120 Hz", at(120, 240)],
    ["90 Hz", at(90, 180)],
    ["irregular frames", irregular(120)],
  ])("moves constant-velocity bones by speed × delta every frame at %s, coherent with the root", async (_rate, deltas) => {
    const s = await session();
    try {
      s.launch();
      const speed = velocity(s);
      expect(Math.abs(speed / SPEED - 1)).toBeLessThan(0.01);
      // Activation snaps; measure once two steps have given the bones a history.
      let elapsed = 0;
      let index = 0;
      while (elapsed < 2 * STEP) { s.runtime.frame(deltas[index]!); elapsed += deltas[index++]!; }
      const { shown, stepped } = speeds(s, deltas.slice(index));
      for (const bone of shown) for (const each of bone) expect(Math.abs(each - speed)).toBeLessThan(1e-2);
      // The step poses move 0, 1 or 2 steps a frame: shown as they were, the limbs stutter.
      expect(Math.max(...stepped) - Math.min(...stepped)).toBeGreaterThan(1);
    } finally { s.runtime.stop(); }
  });

  it("shows bones one step behind at 60 Hz and at the accumulator's share of a step, as bodies do", async () => {
    const s = await session();
    try {
      s.launch();
      s.runtime.frame(STEP);
      s.runtime.frame(STEP);
      const speed = velocity(s);
      for (let frame = 0; frame < 30; frame++) {
        s.runtime.frame(STEP);
        // Havok keeps positions in single precision.
        for (const bone of [0, 1]) expect(s.trueBone(bone).x - s.shownBone(bone).x).toBeCloseTo(speed * STEP, 4);
      }
      // 1.5 steps a frame: shown = prev + (curr − prev) × accumulator / step.
      let elapsed = 0;
      const start = s.shownBone(0).x;
      for (let frame = 0; frame < 12; frame++) {
        s.runtime.frame(1.5 * STEP);
        elapsed += 1.5 * STEP;
        expect(s.shownBone(0).x - start).toBeCloseTo(speed * elapsed, 3);
        expect(s.actor().transform.position.x).toBeCloseTo(s.shownBone(0).x, 9);
      }
    } finally { s.runtime.stop(); }
  });

  it("sends one pose a frame while moving and nothing while it rests", async () => {
    const s = await session();
    try {
      // At rest from activation: the activation pose and the first step's, then nothing, and the actor is not written.
      for (let frame = 0; frame < 3; frame++) s.runtime.frame(1 / 144);
      const sent = s.poseCommands();
      const revision = s.actor().transformRevision;
      for (let frame = 0; frame < 200; frame++) s.runtime.frame(1 / 144);
      expect(s.poseCommands()).toBe(sent);
      expect(s.actor().transformRevision).toBe(revision);
      // Moving: one command per frame, also on frames that run two steps or none.
      s.launch();
      s.runtime.frame(1 / 144);
      for (const delta of irregular(20)) {
        const before = s.poseCommands();
        s.runtime.frame(delta);
        expect(s.poseCommands() - before).toBe(1);
      }
    } finally { s.runtime.stop(); }
  });

  it("snaps bones and root on activation and on a script write that keeps the ragdoll (as a Save Game load)", async () => {
    const s = await session();
    try {
      s.launch();
      // The first step after activation shows its own pose, whatever the frame's share of a step.
      let frames = 0;
      while (s.trueBone(0).x === 0 && frames++ < 10) s.runtime.frame(1 / 144);
      expect(s.trueBone(0).x).toBeGreaterThan(0);
      expect(s.shownBone(0).x).toBe(s.trueBone(0).x);
      expect(s.actor().transform.position.x).toBe(s.trueBone(0).x);
      for (let frame = 0; frame < 30; frame++) s.runtime.frame(1 / 144);
      expect(s.shownBone(0).x).not.toBe(s.trueBone(0).x);

      // A script-sourced write (Set Actor Location instead retires and recaptures the ragdoll).
      s.actor().transform.position.x = -20;
      expect(s.commands.at(-1)?.type).not.toBe("clearRagdollPose");
      // At once the bones stop blending: they show their latest step.
      s.runtime.frame(0);
      expect(s.shownBone(0).x).toBe(s.trueBone(0).x);
      // The next step puts the actor back on its bones, both at that step's pose with nothing in between.
      frames = 0;
      while (s.actor().transform.position.x === -20 && frames++ < 10) s.runtime.frame(1 / 144);
      expect(s.shownBone(0).x).toBe(s.trueBone(0).x);
      expect(s.actor().transform.position.x).toBe(s.trueBone(0).x);
      // Then both blend again.
      for (let frame = 0; frame < 20; frame++) s.runtime.frame(1 / 144);
      expect(s.shownBone(0).x).not.toBe(s.trueBone(0).x);
      expect(s.actor().transform.position.x).toBeCloseTo(s.shownBone(0).x, 9);
    } finally { s.runtime.stop(); }
  });

  it("settles bones and root together on a pause", async () => {
    const s = await session();
    try {
      s.launch();
      for (let frame = 0; frame < 30; frame++) s.runtime.frame(1 / 144);
      expect(s.shownBone(0).x).not.toBe(s.trueBone(0).x);
      s.runtime.pause();
      s.runtime.resume();
      s.runtime.frame(0);
      expect(s.shownBone(0).x).toBe(s.trueBone(0).x);
      expect(s.actor().transform.position.x).toBe(s.trueBone(0).x);
    } finally { s.runtime.stop(); }
  });

  it("shows the true bones after every Step, and replay reproduces every shown pose", async () => {
    const stepped = await session();
    try {
      stepped.launch();
      for (let step = 0; step < 5; step++) {
        stepped.runtime.tick();
        for (const bone of [0, 1]) expect(stepped.shownBone(bone)).toEqual({ ...stepped.trueBone(bone) });
      }
    } finally { stepped.runtime.stop(); }

    const recorded = await session();
    const replayed = await session();
    try {
      recorded.launch();
      replayed.launch();
      expect(recorded.runtime.executeConsoleCommand("snapshot start").success).toBe(true);
      const recordedShown: number[] = [];
      for (const delta of [...at(144, 30), ...irregular(10)]) {
        recorded.runtime.frame(delta);
        recordedShown.push(recorded.shownBone(1).x);
      }
      recorded.runtime.executeConsoleCommand("snapshot stop");
      const trace = recorded.runtime.stopTrace()!;
      const replayedShown: number[] = [];
      replayTracePayload({
        pushInput: (events) => replayed.runtime.pushInput(events),
        setTimeDilation: (rate) => { replayed.runtime.executeConsoleCommand(`slomo ${rate}`); },
        frame: (delta, options) => { replayed.runtime.frame(delta, options); replayedShown.push(replayed.shownBone(1).x); },
      }, trace);
      expect(replayedShown).toEqual(recordedShown);
      expect(replayedShown.at(-1)).not.toBe(replayed.trueBone(1).x);
    } finally { recorded.runtime.stop(); replayed.runtime.stop(); }
  });
});
