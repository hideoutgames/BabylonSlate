import { describe, expect, it } from "vitest";
import { PerformanceRecorder, type PerformanceProfile } from "@haptic/debugger";
import { recordedColumn } from "./performance-columns";
import { performanceLimit, performanceOverview } from "./performance-overview";

type Load = { frameMs: number; scriptMs: number; physicsMs: number; preparationMs?: number; submissionMs?: number };

/** `count` frames of `load` paced at 60 Hz, except the listed ones, which take `slowMs`. */
function recording(count: number, load: Load, slow: readonly number[] = [], slowMs = 50): PerformanceProfile {
  let now = 0;
  const recorder = new PerformanceRecorder({ now: () => now });
  recorder.start({ sessionId: "session", mode: "play", sourceSha: null, buildId: null, sceneId: "scene",
    runtimeHost: "worker", quality: "low", frameCap: 60, frameIntervalMs: 1000 / 60, enabledDiagnostics: [], gpuTiming: "disabled" });
  for (let index = 0; index < count; index++) {
    now += slow.includes(index) ? slowMs : load.frameMs;
    recorder.recordFrame({ frameId: index, tickId: index, sceneGeneration: 1, completedAtMs: now, preparationMs: load.preparationMs ?? 1,
      submissionMs: load.submissionMs ?? 3, copyMs: 0, drawCalls: 8, width: 640, height: 360, resolutionScale: 1 });
    recorder.recordTick({ tickId: index, elapsedMs: now, scriptMs: load.scriptMs, physicsMs: load.physicsMs, publishMs: 0.25, otherMs: 0,
      gameInstanceMs: 0.01, sceneSubsystemsMs: 0, actorsMs: load.scriptMs - 0.01, componentsMs: 0, objectsMs: 0, postPhysicsMs: 0, sceneSystemsMs: 0, garbageCollectionMs: 0 });
  }
  return recorder.stop()!;
}

describe("performanceOverview", () => {
  it("leads with the median and the slowest hundredth of the frames, and counts those past the paced interval", () => {
    // 200 measured intervals: 195 of 10 ms and 5 of 50 ms. The first frame has no interval.
    const overview = performanceOverview(recording(201, { frameMs: 10, scriptMs: 2, physicsMs: 3 }, [50, 80, 110, 140, 170]));
    expect(overview.frameRate).toEqual({ fps: 100, ms: 10 });
    expect(overview.lowFrameRate).toEqual({ fps: 20, ms: 50 });
    expect(overview.slowFrames).toMatchObject({ count: 5, total: 200 });
    expect(overview.slowFrames.budgetMs).toBeCloseTo(19.667, 3);
    expect(overview.tick).toMatchObject({ ms: 5, slow: 0, total: 201 });
  });

  it("splits an average tick by phase in the order they ran, folding the smallest into Other", () => {
    const { ticks, frames } = performanceOverview(recording(4, { frameMs: 16, scriptMs: 2, physicsMs: 3 }));
    // 0.01 of 5 ms is under a hundredth.
    expect(ticks!.parts.map(({ label, ms }) => [label, Number(ms.toFixed(2))])).toEqual([["Actors", 1.99], ["Physics", 3], ["Other", 0.01]]);
    expect(ticks!.totalMs).toBeCloseTo(5, 6);
    expect(ticks!.budgetMs).toBeCloseTo(15.667, 3);
    expect(frames!.parts.map(({ label, ms }) => [label, ms])).toEqual([["Preparation", 1], ["Submission", 3]]);
  });

  it("says why there is no GPU time, and nothing about frames that never completed", () => {
    const empty = performanceOverview(recording(0, { frameMs: 16, scriptMs: 1, physicsMs: 1 }));
    expect(empty).toMatchObject({ frameRate: null, lowFrameRate: null, tick: null, ticks: null, frames: null, slowFrames: { count: 0, total: 0 } });
    expect(empty.gpu).toEqual({ reason: "Turn on GPU Timing in Engine Settings to measure it." });
    const other = recording(2, { frameMs: 16, scriptMs: 1, physicsMs: 1 });
    expect(performanceOverview({ ...other, identity: { ...other.identity, gpuTiming: "unavailable", gpuReason: "No timer queries." } }).gpu).toEqual({ reason: "No timer queries." });
  });
});

describe("performanceLimit", () => {
  const limit = (load: Load, slow: readonly number[] = []) => performanceLimit(performanceOverview(recording(100, load, slow)));

  it.each([
    ["scripts past a tick's budget", { frameMs: 25, scriptMs: 20, physicsMs: 3 }, "game"],
    ["submission past a frame", { frameMs: 25, scriptMs: 2, physicsMs: 3, submissionMs: 24 }, "rendering"],
    ["late frames with time left on both sides", { frameMs: 25, scriptMs: 2, physicsMs: 3 }, "gpu"],
    ["both past theirs, by the slower one", { frameMs: 40, scriptMs: 35, physicsMs: 3, submissionMs: 24 }, "game"],
  ] as const)("names %s", (_what, load, expected) => {
    expect(limit(load)).toBe(expected);
  });

  it("counts no slow frame, and blames nothing, while 60 Hz frames end a little early and a little late", () => {
    // Every second frame ends 2.5 ms later in its slot than the one before.
    const profile = recording(100, { frameMs: 14.2, scriptMs: 2, physicsMs: 3 }, Array.from({ length: 50 }, (_, index) => index * 2), 19.2);
    const overview = performanceOverview(profile);
    expect(overview.slowFrames).toMatchObject({ count: 0, total: 99 });
    expect(performanceLimit(overview)).toBeNull();
    // Frames that miss their slot count.
    expect(limit({ frameMs: 14.2, scriptMs: 2, physicsMs: 3 }, [10, 20, 30, 40, 50, 60])).toBe("gpu");
    // An average frame is still measured against the interval itself.
    expect(overview.frames!.budgetMs).toBeCloseTo(16.667, 3);
  });

  it("names nothing while frames keep their pace, hitches aside", () => {
    expect(limit({ frameMs: 16, scriptMs: 2, physicsMs: 3 })).toBeNull();
    expect(limit({ frameMs: 16, scriptMs: 2, physicsMs: 3 }, [20, 40, 60, 80])).toBeNull();
  });
});

describe("recordedColumn", () => {
  it.each([
    ["intervalMs", 16.66666, "Frame Time", "ms", "16.67"],
    ["garbageCollectionMs", 0.004, "Garbage Collection", "ms", "0.00"],
    ["textureBytes", 3 * 1024 * 1024, "Textures", "MiB", "3.0"],
    ["drawCalls", 42, "Draw Calls", "", "42"],
    ["resolutionScale", 0.8500000001, "Resolution Scale", "", "0.85"],
    ["loading", 1, "Loading", "", "Yes"],
  ])("shows %s rounded, its unit apart from its name", (column, value, label, unit, text) => {
    const { format, ...named } = recordedColumn(column);
    expect(named).toEqual({ label, unit });
    expect(format(value)).toBe(text);
  });
});
