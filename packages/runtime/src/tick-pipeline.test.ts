import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultScene } from "@haptic/core";
import { readSnapshotHeader, snapshotFloatCount, snapshotPoseTime, type CommandMessage } from "@haptic/bridge";
import { TICK_TIMING_PHASES } from "@haptic/debugger";
import { createInProcessRuntime } from "./driver";
import { TickPipeline } from "./tick-pipeline";

afterEach(() => vi.restoreAllMocks());

describe("tick phase timing", () => {
  it("marks every timed phase once per tick, in order, with the scene systems after post-physics", () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene() });
    runtime.realizePlayWorld();
    runtime.start();
    try {
      const marks = vi.spyOn(TickPipeline.prototype, "markPhase");
      runtime.tick();
      expect(marks.mock.calls.map(([phase]) => phase)).toEqual([...TICK_TIMING_PHASES]);
    } finally {
      runtime.stop();
    }
  });

  it("keeps each phase's time apart and counts every phase but physics as script", () => {
    let now = 0;
    const emitted: unknown[] = [];
    const host = {
      emit: (command: unknown) => emitted.push(command),
      frameId: () => 0,
      liveActors: () => 0,
      objectLifetime: () => ({ collectable: 0, lastPassMs: null }),
      keptSceneBytes: () => 0,
    };
    const pipeline = new TickPipeline({ clock: { tickIndex: 0 } } as never, { takeMeanPublishMs: () => 0, capacity: 0 } as never, {} as never, host as never,
      { dt: 1 / 60, maxPhysicsStepsPerFrame: 4, seed: 1, generation: 1, mode: "play", diagnosticsEnabled: false }, () => now);
    pipeline.beginPhaseTiming();
    const spend = (phase: (typeof TICK_TIMING_PHASES)[number], ms: number) => { pipeline.markPhase(phase); now += ms; };
    spend("gameInstance", 0.5);
    spend("actors", 2);
    spend("objects", 0.25);
    spend("physics", 3);
    spend("postPhysics", 1);
    spend("sceneSystems", 4);
    spend("garbageCollection", 0.5);
    pipeline.closePhaseTiming();
    pipeline.finishTick(0, [], 1);
    const [stats] = emitted as Array<{ type: string; phaseMs: number[]; scriptMs: number; physicsMs: number }>;
    expect(stats?.type).toBe("stats");
    expect(Object.fromEntries(TICK_TIMING_PHASES.map((phase, index) => [phase, stats?.phaseMs[index]]))).toEqual({
      gameInstance: 0.5, sceneSubsystems: 0, actors: 2, components: 0, objects: 0.25, physics: 3, postPhysics: 1, sceneSystems: 4, garbageCollection: 0.5,
    });
    expect([stats?.scriptMs, stats?.physicsMs]).toEqual([8.25, 3]);
    expect(pipeline.lastScriptMs).toBe(8.25);
    expect(pipeline.lastPhysicsMs).toBe(3);
  });

  it("reports each timing's mean over the ticks since the last stats command, which a whole-millisecond clock leaves exact", () => {
    // Real time in twentieths of a millisecond; the clock the pipeline reads steps in whole milliseconds, as WebKit's
    // does outside cross-origin isolation.
    let twentieths = 0;
    const emitted: Array<{ type: string; phaseMs: number[]; scriptMs: number; physicsMs: number; publishMs: number; worstTick: { scriptMs: number; physicsMs: number } }> = [];
    const publishes = [0.4, 0.6];
    const host = {
      emit: (command: (typeof emitted)[number]) => emitted.push(command),
      frameId: () => 0,
      liveActors: () => 0,
      objectLifetime: () => ({ collectable: 0, lastPassMs: null }),
      keptSceneBytes: () => 0,
    };
    const pipeline = new TickPipeline({ clock: { tickIndex: 0 } } as never,
      { takeMeanPublishMs: () => publishes.shift() ?? 0, capacity: 0 } as never, {} as never, host as never,
      { dt: 1 / 60, maxPhysicsStepsPerFrame: 4, seed: 1, generation: 1, mode: "play", diagnosticsEnabled: false }, () => Math.floor(twentieths / 20));
    /** A tick: a quarter millisecond of Actor ticks, then half a millisecond of physics. */
    const tick = () => {
      pipeline.beginPhaseTiming();
      pipeline.markPhase("actors");
      twentieths += 5;
      pipeline.markPhase("physics");
      twentieths += 10;
      pipeline.closePhaseTiming();
      // To the next tick, 16.65 ms on: the ticks start at every twentieth of a millisecond in turn.
      twentieths += 333 - 15;
    };
    tick();
    pipeline.finishTick(0, [], 1);
    // The first command reports its one tick, in whole milliseconds.
    expect(Number.isInteger(emitted[0]!.scriptMs) && Number.isInteger(emitted[0]!.physicsMs)).toBe(true);
    const readings: number[] = [], totals: number[] = [];
    for (let index = 0; index < 20; index++) {
      tick();
      readings.push(pipeline.lastScriptMs);
      totals.push(pipeline.lastScriptMs + pipeline.lastPhysicsMs);
    }
    // Each tick alone reads 0 or 1 ms.
    expect(readings.every((ms) => ms === 0 || ms === 1)).toBe(true);
    pipeline.finishTick(0, [], 1);
    // The next command covers the twenty ticks since the first: their mean is the real time.
    const second = emitted[1]!;
    expect([second.scriptMs, second.physicsMs, second.phaseMs[TICK_TIMING_PHASES.indexOf("actors")]]).toEqual([0.25, 0.5, 0.25]);
    expect(second.publishMs).toBe(0.6);
    // The slowest of them is told apart, which their mean hides.
    expect(second.worstTick.scriptMs + second.worstTick.physicsMs).toBe(Math.max(...totals));
    expect(Math.max(...totals)).toBeGreaterThan(second.scriptMs + second.physicsMs);
    // A command with no tick timed since the last reports the last tick's own timings.
    twentieths += 4000;
    pipeline.finishTick(0, [], 1);
    expect([emitted[2]!.scriptMs, emitted[2]!.physicsMs]).toEqual([pipeline.lastScriptMs, pipeline.lastPhysicsMs]);
  });
});

describe("stats rates", () => {
  it.each([[120, 60], [144, 60], [60, 60], [30, 60]])("reports %i game frames and %i physics steps a second apart", async (hz, rate) => {
    let clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const stats: Array<Extract<CommandMessage, { type: "stats" }>> = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(),
      onCommand: (command) => { if (command.type === "stats") stats.push(command); } });
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      for (let frame = 0; frame < hz * 2; frame++) {
        clock += 1000 / hz;
        runtime.frame(1 / hz);
      }
      // The first command has no window yet; the later ones cover about 200 ms each.
      expect(stats[0]!.framesPerSecond).toBeUndefined();
      const later = stats.slice(2);
      expect(later.length).toBeGreaterThan(4);
      for (const command of later) {
        expect(command.framesPerSecond!).toBeGreaterThan(hz * 0.9);
        expect(command.framesPerSecond!).toBeLessThan(hz * 1.1);
        expect(command.physicsStepsPerSecond!).toBeGreaterThan(rate * 0.85);
        expect(command.physicsStepsPerSecond!).toBeLessThan(rate * 1.15);
        // Per step, the window's physics time over its steps.
        expect(command.physicsStepMs).toBeGreaterThanOrEqual(0);
      }
    } finally {
      runtime.stop();
    }
  });
});

describe("pose time", () => {
  const TICK_MS = 1000 / 60;
  const EPOCH = 1_732_000_000_000;

  function session() {
    const runtime = createInProcessRuntime({ seed: 1, maxActors: 8, preferSoftwarePhysics: true, playScene: createDefaultScene() });
    runtime.realizePlayWorld();
    runtime.start();
    const buffer = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
    const read = () => {
      expect(runtime.copySnapshot(buffer)).toBe(true);
      return { tick: readSnapshotHeader(buffer).tickIndex, poseTime: snapshotPoseTime(buffer)! };
    };
    return { runtime, read };
  }

  it("runs one frame per host callback, however uneven, and stamps its pose with the time the host gave it", () => {
    const { runtime, read } = session();
    try {
      let clock = EPOCH;
      const before = (() => { runtime.frame(0, { frameTimeMs: clock }); return read(); })();
      const elapsedMs = [15.1, 18.3, 16.0, 33.9, 2.1, 17.4, 16.6, 31.0, 0.4, 16.7];
      for (const [index, elapsed] of elapsedMs.entries()) {
        clock += elapsed;
        runtime.frame(elapsed / 1000, { frameTimeMs: clock });
        const { tick, poseTime } = read();
        expect(tick - before.tick).toBe(index + 1);
        // Within the header's float precision (about 8 µs at epoch times).
        expect(Math.abs(poseTime - clock)).toBeLessThan(0.02);
        expect(runtime.getWorld().clock.dt).toBeCloseTo(elapsed / 1000, 12);
      }
    } finally {
      runtime.stop();
    }
  });

  it("moves the pose time on by the host clock when a frame passes none, and keeps it across a Step", () => {
    const { runtime, read } = session();
    try {
      runtime.frame(TICK_MS / 1000, { frameTimeMs: EPOCH });
      runtime.frame(0.5);
      // The clamp shortens the frame's game time, not the time its pose stands for.
      expect(Math.abs(read().poseTime - (EPOCH + 500))).toBeLessThan(0.02);
      expect(runtime.getWorld().clock.dt).toBeCloseTo(4 / 60, 12);
      runtime.tick();
      expect(Math.abs(read().poseTime - (EPOCH + 500))).toBeLessThan(0.02);
    } finally {
      runtime.stop();
    }
  });
});
