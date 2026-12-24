import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings } from "@haptic/core";
import {
  createWorldSnapshot,
  stringifyWorldSnapshot,
} from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import { replayTracePayload } from "./testing/trace-replay";

describe("runtime trace recorder", () => {
  it("records each tick's script messages and diagnostics on its own trace frame", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      await runtime.loadScripts([{ assetGuid: "logger", classId: "Logger", anchors: [],
        source: 'let tick = 0;\nexport function onTick(ctx) { tick++; ctx.log("log", "Script", "tick " + tick); ctx.log("error", "Script", "error " + tick); }',
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }]);
      runtime.spawnScriptedActor({ classId: "Logger" });
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      runtime.tick();
      runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      expect(runtime.stopTrace()!.frames.map((frame) => frame.logs)).toEqual([
        [{ severity: "log", category: "Script", message: "tick 1" }, { severity: "error", category: "Script", message: "error 1" }],
        [{ severity: "log", category: "Script", message: "tick 2" }, { severity: "error", category: "Script", message: "error 2" }],
      ]);
    } finally { runtime.stop(); }
  });

  it("records a print once, with the prints, though the log ring holds it too", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      await runtime.loadScripts([{ assetGuid: "printer", classId: "Printer", anchors: [],
        source: 'export function onTick(ctx) { ctx.print("score"); ctx.log("log", "Script", "logged"); }',
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }]);
      runtime.spawnScriptedActor({ classId: "Printer" });
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      const [frame] = runtime.stopTrace()!.frames;
      expect(frame!.logs).toEqual([{ severity: "log", category: "Script", message: "logged" }]);
      expect(frame!.prints.map((print) => print.message)).toEqual(["score"]);
      expect(runtime.executeConsoleCommand("dumplog").output).toContain("score");
    } finally { runtime.stop(); }
  });

  it("records a print made between two ticks, as after a Delay, with the next one", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 1 / 60 });
    try {
      await runtime.loadScripts([{ assetGuid: "waiter", classId: "Waiter", anchors: [],
        source: 'export async function onBeginPlay(ctx) { ctx.print("before"); await ctx.delay(0.05); ctx.print("after"); }',
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }] }]);
      runtime.spawnScriptedActor({ classId: "Waiter" });
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      for (let tick = 0; tick < 8; tick++) {
        runtime.tick();
        // The script goes on once the tick it waited for has returned.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      runtime.executeConsoleCommand("snapshot stop");
      const { frames } = runtime.stopTrace()!;
      expect(frames.flatMap((frame) => frame.prints.map((print) => print.message))).toEqual(["before", "after"]);
      expect(frames.flatMap((frame) => frame.logs.filter((log) => log.category === "print"))).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("replays the real length of a frame the clamp cut", () => {
    const options = { seed: 5, preferSoftwarePhysics: true, dt: 1 / 60 };
    const recorded = createInProcessRuntime(options);
    recorded.start();
    recorded.executeConsoleCommand("snapshot start");
    recorded.frame(1 / 60);
    recorded.frame(0.5);
    recorded.executeConsoleCommand("snapshot stop");
    const payload = recorded.stopTrace()!;
    recorded.stop();
    expect(payload.frames.map((frame) => [frame.deltaSeconds, frame.realDeltaSeconds])).toEqual([[1 / 60, undefined], [4 / 60, 0.5]]);

    const replay = createInProcessRuntime(options);
    const frames = vi.spyOn(replay, "frame");
    replay.start();
    replayTracePayload(replay, payload);
    replay.stop();
    expect(frames.mock.calls.map(([seconds]) => seconds)).toEqual([1 / 60, 0.5]);
  });

  it("records live object references and collections without interrupting ticks", () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      const world = runtime.getWorld();
      const actor = world.createActor({ classId: "Actor", guid: "target" });
      const component = world.createComponent({ classId: "ActorComponent", guid: "component" });
      actor.attachComponent(component);
      world.spawnActorNow(actor);
      actor.setVariable("Target", actor);
      actor.setVariable("Collection", new Map([["Component", component]]));
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      runtime.tick();
      runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      const trace = runtime.stopTrace()!;
      expect(trace.frames).toHaveLength(2);
      const snapshot = JSON.parse(trace.frames[1]!.snapshotText!);
      expect(snapshot.actors[0].variables).toEqual({
        Target: { guid: "target", classId: "Actor" },
        Collection: { Component: { guid: "component", classId: "ActorComponent" } },
      });
    } finally { runtime.stop(); }
  });

  it("records a session that replays to the same world snapshot", () => {
    const options = {
      seed: 9,
      preferSoftwarePhysics: true,
      dt: 1 / 60,
    };
    const commands: CommandMessage[] = [];
    const recorded = createInProcessRuntime({
      ...options,
      onCommand: (command) => commands.push(command),
    });
    recorded.start();
    recorded.executeConsoleCommand("snapshot start");
    for (let i = 0; i < 8; i++) recorded.tick();
    recorded.executeConsoleCommand("snapshot stop");
    const payload = recorded.stopTrace();
    expect(payload).not.toBeNull();
    expect(payload!.seed).toBe(9);
    expect(payload!.frames.length).toBe(8);
    expect(commands.some((command) => command.type === "trace")).toBe(true);
    const recordedSnap = payload!.frames.at(-1)?.snapshotText;
    recorded.stop();

    const replay = createInProcessRuntime(options);
    replay.start();
    for (let i = 0; i < 8; i++) replay.tick();
    const replaySnap = stringifyWorldSnapshot(
      createWorldSnapshot(replay.getWorld()),
    );
    expect(replaySnap).toBe(recordedSnap);
    replay.stop();
  });

  it("records each frame's undilated real delta and physics steps while slomo is active", () => {
    const recorded = createInProcessRuntime({
      seed: 3,
      preferSoftwarePhysics: true,
      dt: 1 / 60,
    });
    recorded.start();
    recorded.executeConsoleCommand("slomo 2");
    recorded.executeConsoleCommand("snapshot start");
    recorded.tick();
    recorded.executeConsoleCommand("snapshot stop");
    const payload = recorded.stopTrace();
    expect(recorded.getWorld().clock.dt).toBeCloseTo(2 / 60);
    expect(payload?.frames[0]).toMatchObject({ deltaSeconds: 1 / 60, physicsSteps: 1, timeDilation: 2 });
    const frame = JSON.parse(payload!.frames[0]!.snapshotText ?? "{}") as {
      dt: number;
    };
    expect(frame.dt).toBeCloseTo(1 / 60);
    recorded.stop();
  });

  it("reports a repeated snapshot start and keeps the running recording", () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      runtime.start();
      expect(runtime.executeConsoleCommand("snapshot start").success).toBe(true);
      runtime.tick();
      expect(runtime.executeConsoleCommand("snapshot start")).toMatchObject({ success: false, output: "snapshot already recording" });
      runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      expect(runtime.stopTrace()!.frames).toHaveLength(2);
    } finally { runtime.stop(); }
  });

  it("finalizes an in-flight recording when the session stops", () => {
    const commands: CommandMessage[] = [];
    const recorded = createInProcessRuntime({
      seed: 4,
      preferSoftwarePhysics: true,
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    recorded.start();
    recorded.executeConsoleCommand("snapshot start");
    recorded.tick();
    recorded.stop();
    const payload = recorded.stopTrace();
    expect(payload).not.toBeNull();
    expect(payload!.frames.length).toBe(1);
    expect(payload!.retention).toMatchObject({ complete: true, droppedFrames: 0, stopReason: "session-ended" });
    expect(commands.some((command) => command.type === "trace")).toBe(true);
  });

  it("publishes an oversized-frame stop immediately, preserves prior frames and keeps gameplay ticking", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, traceByteBudget: 2048,
      onCommand: (command) => commands.push(command),
    });
    try {
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      runtime.tick();
      const world = runtime.getWorld();
      world.spawnActorNow(world.createActor({
        classId: "Actor", guid: "large", variables: { payload: "x".repeat(4096) },
      }));
      runtime.tick();
      const payload = runtime.stopTrace()!;
      expect(payload.frames.map((frame) => frame.tickIndex)).toEqual([1]);
      expect(payload.retention).toEqual({
        byteBudget: 2048, droppedFrames: 1, complete: false, stopReason: "oversized-frame",
      });
      expect(new TextEncoder().encode(JSON.stringify(payload)).byteLength).toBeLessThanOrEqual(2048);
      // The host hears when it started and what it recorded.
      expect(commands.filter((command) => command.type === "traceStarted" || command.type === "trace")).toEqual([
        { type: "traceStarted" }, { type: "trace", payload },
      ]);
      expect(commands).toContainEqual(expect.objectContaining({
        type: "log", severity: "warning", category: "Trace", message: expect.stringContaining("oversized frame"),
      }));
      runtime.tick();
      expect(world.clock.tickIndex).toBe(3);
      runtime.executeConsoleCommand("snapshot stop");
      runtime.stop();
      expect(runtime.stopTrace()).toBe(payload);
      expect(commands.filter((command) => command.type === "trace")).toHaveLength(1);
    } finally { runtime.stop(); }
  });

  it("replays recorded input events onto a new runtime", () => {
    const options = {
      seed: 11,
      preferSoftwarePhysics: true,
      dt: 1 / 60,
    };
    const recorded = createInProcessRuntime(options);
    const world = recorded.getWorld();
    const jumper = {
      onTick: (
        self: { transform: { position: { y: number } } },
        ctx: { isActionHeld?: (action: string) => boolean },
      ) => {
        if (ctx.isActionHeld?.("Jump")) {
          self.transform.position.y += 1;
        }
      },
    };
    const probe = world.createActor({
      classId: "Actor",
      guid: "probe-1",
      hooks: jumper,
    });
    world.spawnActorNow(probe);
    recorded.start();
    recorded.executeConsoleCommand("snapshot start");
    recorded.pushInput([{ kind: "key", tick: 0, code: "Space", phase: "down" }]);
    recorded.tick();
    recorded.pushInput([{ kind: "key", tick: 1, code: "Space", phase: "down" }]);
    recorded.tick();
    recorded.executeConsoleCommand("snapshot stop");
    const payload = recorded.stopTrace();
    expect(payload).not.toBeNull();
    const recordedSnap = payload!.frames.at(-1)?.snapshotText;
    const recordedWorld = JSON.parse(recordedSnap ?? "{}") as {
      actors: Array<{ transform: { position: number[] } }>;
    };
    expect(recordedWorld.actors[0]?.transform.position[1]).toBe(2);
    recorded.stop();

    const replay = createInProcessRuntime(options);
    const replayWorld = replay.getWorld();
    const replayProbe = replayWorld.createActor({
      classId: "Actor",
      guid: "probe-1",
      hooks: jumper,
    });
    replayWorld.spawnActorNow(replayProbe);
    replay.start();
    replayTracePayload(replay, payload!);
    const replaySnap = stringifyWorldSnapshot(
      createWorldSnapshot(replay.getWorld()),
    );
    expect(replaySnap).toBe(recordedSnap);
    replay.stop();
  });

  it("replays a recording made at a varying frame rate frame for frame, with each frame's delta and physics steps", () => {
    const options = { seed: 13, preferSoftwarePhysics: true, dt: 1 / 60 };
    /** A falling body, and a probe whose Event Tick moves it by Delta Seconds. */
    const session = () => {
      const runtime = createInProcessRuntime({ ...options, playScene: { name: "Fall", viewportMode: "3d", settings: createDefaultSceneSettings(),
        folders: [], actors: [createActor("ball", "Ball", {
          transform: { position: [0, 20, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          components: [
            { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 1 } },
            { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } },
          ],
        })] } });
      runtime.realizePlayWorld();
      const world = runtime.getWorld();
      world.spawnActorNow(world.createActor({ classId: "Actor", guid: "probe", hooks: {
        onTick: (self: { transform: { position: { x: number } } }, ctx: { dt: number }) => { self.transform.position.x += ctx.dt; },
      } }));
      runtime.start();
      return runtime;
    };
    const recorded = session();
    recorded.executeConsoleCommand("snapshot start");
    for (const ms of [16.7, 33.4, 8, 50, 2, 500, 6.9, 16.7]) recorded.frame(ms / 1000);
    recorded.executeConsoleCommand("snapshot stop");
    const payload = recorded.stopTrace()!;
    recorded.stop();
    expect(payload.frames.map((frame) => frame.physicsSteps)).toEqual([1, 2, 0, 3, 0, 4, 1, 1]);
    expect(payload.frames[5]!.deltaSeconds).toBe(4 / 60);

    const replay = session();
    const replayed: string[] = [];
    replayTracePayload({
      pushInput: (events) => replay.pushInput(events),
      setTimeDilation: (rate) => replay.setTimeDilation(rate),
      frame: (delta, frame) => {
        replay.frame(delta, frame);
        // Replay feeds the 500 ms frame whole, and the frame clamp cuts it to four steps again.
        replayed.push(stringifyWorldSnapshot({ ...createWorldSnapshot(replay.getWorld()), dt: Math.min(delta, 4 / 60) }));
      },
    }, payload);
    expect(replayed).toEqual(payload.frames.map((frame) => frame.snapshotText));
    replay.stop();
  });

  describe("time dilation", () => {
    const options = { seed: 5, preferSoftwarePhysics: true, dt: 1 / 60 };
    /** A runtime whose probe moves by the tick's step and climbs while Jump is held. */
    const probeRuntime = (onTick?: (tickIndex: number) => void) => {
      const runtime = createInProcessRuntime(options);
      const world = runtime.getWorld();
      world.spawnActorNow(world.createActor({
        classId: "Actor", guid: "probe",
        hooks: {
          onTick: (self: { transform: { position: { x: number; y: number } } },
            ctx: { dt: number; tickIndex: number; isActionHeld?: (action: string) => boolean }) => {
            self.transform.position.x += ctx.dt;
            if (ctx.isActionHeld?.("Jump")) self.transform.position.y += ctx.dt;
            onTick?.(ctx.tickIndex);
          },
        },
      }));
      runtime.start();
      return runtime;
    };
    const snapshotText = (runtime: ReturnType<typeof probeRuntime>) =>
      stringifyWorldSnapshot({ ...createWorldSnapshot(runtime.getWorld()), dt: options.dt });

    it("replays an input stream recorded with slomo issued mid-tick frame for frame", () => {
      let recorded: ReturnType<typeof probeRuntime> | null = null;
      // slomo 0.5 issued during the third tick (World index 2) takes effect from the fourth.
      recorded = probeRuntime((tickIndex) => {
        if (tickIndex === 2) expect(recorded!.executeConsoleCommand("slomo 0.5").success).toBe(true);
      });
      recorded.executeConsoleCommand("snapshot start");
      for (let tick = 0; tick < 6; tick += 1) {
        if (tick === 1) recorded.pushInput([{ kind: "key", tick, code: "Space", phase: "down" }]);
        if (tick === 4) recorded.pushInput([{ kind: "key", tick, code: "Space", phase: "up" }]);
        recorded.tick();
      }
      recorded.executeConsoleCommand("snapshot stop");
      const payload = recorded.stopTrace()!;
      recorded.stop();
      expect(payload.frames.map((frame) => frame.deltaSeconds)).toEqual(Array(6).fill(1 / 60));
      expect(payload.frames.map((frame) => frame.timeDilation)).toEqual([1, 1, 1, 0.5, 0.5, 0.5]);
      const last = JSON.parse(payload.frames.at(-1)!.snapshotText!) as { actors: Array<{ transform: { position: number[] } }> };
      // Three full steps plus three half steps; Jump held for ticks 2-4.
      expect(last.actors[0]!.transform.position[0]).toBeCloseTo(4.5 / 60, 12);
      expect(last.actors[0]!.transform.position[1]).toBeCloseTo(2.5 / 60, 12);

      const replay = probeRuntime();
      const replayed: string[] = [];
      replayTracePayload({
        pushInput: (events) => replay.pushInput(events),
        setTimeDilation: (rate) => replay.setTimeDilation(rate),
        frame: (delta, frame) => { replay.frame(delta, frame); replayed.push(snapshotText(replay)); },
      }, payload);
      expect(replayed).toEqual(payload.frames.map((frame) => frame.snapshotText));
      replay.stop();
    });

    it("records dilation 1 on every frame of an undilated run that replays to the same snapshots", () => {
      const recorded = probeRuntime();
      recorded.executeConsoleCommand("snapshot start");
      for (let tick = 0; tick < 3; tick += 1) recorded.tick();
      recorded.executeConsoleCommand("snapshot stop");
      const payload = recorded.stopTrace()!;
      recorded.stop();
      expect(payload.frames.map((frame) => frame.timeDilation)).toEqual([1, 1, 1]);

      // A replay host left in slomo still replays the undilated steps.
      const replay = probeRuntime();
      replay.executeConsoleCommand("slomo 2");
      const replayed: string[] = [];
      replayTracePayload({ pushInput: (events) => replay.pushInput(events), setTimeDilation: (rate) => replay.setTimeDilation(rate),
        frame: (delta, frame) => { replay.frame(delta, frame); replayed.push(snapshotText(replay)); } }, payload);
      expect(replayed).toEqual(payload.frames.map((frame) => frame.snapshotText));
      replay.stop();
    });
  });
});
