import { describe, expect, it } from "vitest";
import {
  STATS_COMMAND_INTERVAL_MS,
  createMessageRateMeter,
  gameFrameBudgetMs,
  isFrameOverBudget,
  mergeFpsSample,
  mergeStatsCommand,
  shouldEmitStatsCommand,
  STATS_GRAPH,
  statsGraphPaths,
  statsHudBlocks,
  statsHudModel,
  nextGraphHistory,
  withGraphSample,
  type StatsGraphHistory,
  type StatsHudMetric,
  type StatsHudModel,
} from "./stats";

describe("merging a game's stats", () => {
  const reported = {
    scriptMs: 4.2, physicsMs: 1.8, frameIntervalMs: 0, framesPerSecond: 120, physicsStepsPerSecond: 60, physicsStepMs: 0.9,
    publishMs: 0.6, phaseMs: [1, 2], ticks: 40, liveActors: 300, snapshotCapacity: 512, collectableObjects: 7, garbageCollectionMs: 0.3,
  };

  it("takes the worker's numbers but never its frame rate, which the page measures", () => {
    const measured = mergeFpsSample(undefined, 30, 1000 / 30);
    expect(measured).toEqual({ fps: 30, ticks: 0, scriptMs: 0, physicsMs: 0, frameIntervalMs: 1000 / 30, publishMs: 0, liveActors: 0, snapshotCapacity: 0 });
    expect(mergeStatsCommand(measured, { ...reported, fps: 60 })).toEqual({ ...reported, fps: 30 });
  });

  it("keeps every worker number over a frame rate sample, which brings the page's frame interval", () => {
    const fromWorker = mergeStatsCommand(undefined, reported);
    expect(mergeFpsSample(fromWorker, 120, 1000 / 120)).toEqual({ ...reported, fps: 120, frameIntervalMs: 1000 / 120 });
  });

  it("keeps the counts and rates a later command leaves out, but not its publish time and phases, which are the last tick's", () => {
    const next = mergeStatsCommand(mergeStatsCommand(undefined, reported), { scriptMs: 1, physicsMs: 0, frameIntervalMs: 8, garbageCollectionMs: 0 });
    expect(next).toEqual({
      fps: 0, scriptMs: 1, physicsMs: 0, frameIntervalMs: 8, framesPerSecond: 120, physicsStepsPerSecond: 60, physicsStepMs: 0.9,
      publishMs: 0, ticks: 40, liveActors: 300, snapshotCapacity: 512, collectableObjects: 7, garbageCollectionMs: 0,
    });
  });
});

describe("gameFrameBudgetMs", () => {
  it.each([
    ["60 Hz", 1000 / 60, 15.667],
    ["90 Hz", 1000 / 90, 10.111],
    ["120 Hz", 1000 / 120, 7.333],
    ["144 Hz", 1000 / 144, 5.944],
    // A cap of 60 on a 144 Hz display paces every third refresh (48 Hz).
    ["a cap of 60 paced at 48 Hz", 3000 / 144, 19.833],
  ])("is the frame interval less 1 ms at %s", (_rate, interval, budget) => {
    expect(gameFrameBudgetMs(interval)).toBeCloseTo(budget, 3);
  });

  it("assumes 60 Hz until the interval is measured, and never goes below 2 ms", () => {
    for (const unmeasured of [0, null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -5]) {
      expect(gameFrameBudgetMs(unmeasured)).toBeCloseTo(15.667, 3);
    }
    expect(gameFrameBudgetMs(1000 / 500)).toBe(2);
  });

  it("flags script plus physics past the budget, not at it", () => {
    expect(isFrameOverBudget(5, 2.33, 7.33)).toBe(false);
    expect(isFrameOverBudget(5, 2.34, 7.33)).toBe(true);
  });
});

describe("shouldEmitStatsCommand", () => {
  it("emits the first sample then waits 200ms so the HUD stays near 5 Hz", () => {
    expect(STATS_COMMAND_INTERVAL_MS).toBe(200);
    expect(shouldEmitStatsCommand(0, null)).toBe(true);
    expect(shouldEmitStatsCommand(199, 0)).toBe(false);
    expect(shouldEmitStatsCommand(200, 0)).toBe(true);
    expect(shouldEmitStatsCommand(399, 200)).toBe(false);
    expect(shouldEmitStatsCommand(400, 200)).toBe(true);
  });
});

/** A metric as it reads on screen, its parts set in under it. */
const reads = ({ label, text, unit = "", parts = [] }: StatsHudMetric): string[] =>
  [[label, `${text}${unit}`].filter(Boolean).join(" "), ...parts.flatMap(reads).map((part) => `  ${part}`)];
const rowText = (model: StatsHudModel) => Object.fromEntries(model.rows.map(({ group, metrics }) => [group, metrics.flatMap(reads)]));

describe("statsHudModel", () => {
  it("shows the bridge rate, live actors against snapshot capacity and the tick index under threads", () => {
    const model = statsHudModel(
      { fps: 60, scriptMs: 1, physicsMs: 1, bridgeMessagesPerSec: 42, liveActors: 300, snapshotCapacity: 512, ticks: 1200 },
      ["threads"],
    );
    expect(rowText(model)).toEqual({ threads: ["Messages 42/s", "Actors 300 / 512", "Ticks 1200"] });
  });

  it("lists enabled groups in display order and leaves a group empty when the host has nothing for it", () => {
    const model = statsHudModel({ fps: 0, scriptMs: 0, physicsMs: 0 }, ["threads", "memory", "unit", "draws"]);
    expect(model.rows.map((row) => row.group)).toEqual(["unit", "memory", "draws", "threads"]);
    expect(rowText(model)).toEqual({ unit: ["Budget 0.00 / 15.67"], memory: [], draws: [], threads: [] });
    expect(model.frame.flatMap(reads).map((line) => line.replace(/^\w+ /, ""))).toEqual(["– ms", "0.00 ms", "0.00 ms", "–", "–", "–", "–"]);
  });

  it("leads with the frame time and the numbers that say where it goes, textures and geometry as one", () => {
    const { frame } = statsHudModel({
      fps: 50, scriptMs: 1, physicsMs: 2, draws: 40, drawsHigh: true, memoryBytes: 3 * 1024 * 1024, geometryBytes: 1024 * 1024,
      rendering: { cpuMs: 9, cpuMeanMs: 4, gpuMs: 6.5, gpuStatus: "available", width: 8, height: 8, shadowDrawCalls: 0, readbackMs: null, autoLod: { meshes: 0, reduced: 0 }, qualityLimits: [] },
    }, []);
    expect(frame.flatMap(reads))
      .toEqual(["20.0 ms", "Script 1.00 ms", "Physics 2.00 ms", "Render 4.00 ms", "GPU 6.50 ms", "Draws 40", "Memory 4.0 MB"]);
    expect(frame.filter((metric) => metric.warn).map((metric) => metric.id)).toEqual(["key-draws"]);
  });

  it("says how the frame rate stands against the rate the game is paced at", () => {
    const pace = (fps: number, frameIntervalMs: number) => statsHudModel({ fps, scriptMs: 0, physicsMs: 0, frameIntervalMs }, []).pace;
    // 60 FPS keeps a 60 Hz game's pace and half of a 120 Hz one's.
    expect(pace(60, 1000 / 60)).toBe("on-time");
    expect(pace(60, 1000 / 120)).toBe("late");
    expect(pace(80, 1000 / 120)).toBe("slow");
    // Until the interval is measured, 60 Hz; without a frame yet, nothing to judge.
    expect(pace(57, 0)).toBe("on-time");
    expect(pace(0, 1000 / 60)).toBeNull();
  });

  it("splits the script time into the tick's timed phases when the host reports them, physics being shown above", () => {
    const phaseMs = [0.1, 0.2, 1.5, 0.5, 0.25, 2, 0.3, 0.4, 0.05];
    const row = (input: Parameters<typeof statsHudModel>[0]) =>
      statsHudModel(input, ["unit"]).rows[0]!.metrics.flatMap(reads);
    expect(row({ fps: 60, scriptMs: 3, physicsMs: 2, frameIntervalMs: 1000 / 60, publishMs: 0.5, phaseMs })).toEqual([
      "Budget 5.00 / 15.67",
      "Game 0.10", "Subsystems 0.20", "Actors 1.50", "Components 0.50", "Objects 0.25", "Post-Physics 0.30", "Systems 0.40", "GC 0.05",
      "Snapshot 0.50",
    ]);
    // A host without the split (or an incomplete one) leaves the phases out.
    expect(row({ fps: 60, scriptMs: 3, physicsMs: 2, frameIntervalMs: 1000 / 60, publishMs: 0.5, phaseMs: [1, 2] }))
      .toEqual(["Budget 5.00 / 15.67", "Snapshot 0.50"]);
    // Logic frames and physics steps are counted apart: 120 frames and 60 steps a second, 0.5 ms a step.
    expect(row({ fps: 120, scriptMs: 3, physicsMs: 0.25, frameIntervalMs: 1000 / 120, framesPerSecond: 119.6, physicsStepsPerSecond: 60.2, physicsStepMs: 0.5 }))
      .toEqual(["Budget 3.25 / 7.33", "Frames 120/s", "Steps 60/s", "Step Time 0.50"]);
  });

  it("says what a tick took of the paced interval's budget, and marks its parts once it takes more", () => {
    const budget = (scriptMs: number) => {
      const model = statsHudModel({ fps: 120, scriptMs, physicsMs: 3, frameIntervalMs: 1000 / 120 }, ["unit"]);
      expect(model.budgetMs).toBeCloseTo(7.333, 3);
      const { id, label, text, warn } = model.rows[0]!.metrics[0]!;
      return { over: model.overBudget, budget: { id, label, text, warn }, marked: model.frame.filter((metric) => metric.warn).map((metric) => metric.id) };
    };
    expect(budget(6)).toEqual({
      over: true, budget: { id: "over-budget", label: "Over Budget", text: "9.00 / 7.33", warn: true }, marked: ["script-ms", "physics-ms"],
    });
    expect(budget(4)).toEqual({ over: false, budget: { id: "budget", label: "Budget", text: "7.00 / 7.33", warn: false }, marked: [] });
    // A frame that hangs drops decimals rather than its label: a column is 25 characters, half of one between the two.
    const hangs = [97, 106.25, 1231].map((scriptMs) => statsHudModel({ fps: 1, scriptMs, physicsMs: 3, frameIntervalMs: 1000 / 60 }, ["unit"]).rows[0]!.metrics[0]!);
    expect(hangs.map(({ text }) => text)).toEqual(["100.0 / 15.67", "109.3 / 15.67", "1234 / 15.67"]);
    expect(Math.max(...hangs.map(({ label, text }) => label!.length + 0.5 + text.length))).toBeLessThanOrEqual(25);
  });

  it.each([
    ["60 Hz", 1000 / 60, false],
    ["90 Hz", 1000 / 90, false],
    ["120 Hz", 1000 / 120, true],
    ["144 Hz", 1000 / 144, true],
    ["a cap of 60 paced at 48 Hz", 3000 / 144, false],
  ])("judges a 9 ms frame at %s by that interval less 1 ms", (_rate, frameIntervalMs, over) => {
    const model = statsHudModel({ fps: 1000 / frameIntervalMs, scriptMs: 6, physicsMs: 3, frameIntervalMs }, ["unit"]);
    expect(model.overBudget).toBe(over);
    expect(model.rows[0]!.metrics[0]!.id).toBe(over ? "over-budget" : "budget");
  });

  it("shows created objects and the last collection pass under memory", () => {
    const row = (input: Partial<Parameters<typeof statsHudModel>[0]>) =>
      rowText(statsHudModel({ fps: 60, scriptMs: 1, physicsMs: 1, ...input }, ["memory"])).memory;
    expect(row({ collectableObjects: 12, garbageCollectionMs: 0.125 })).toEqual(["Objects 12", "GC 0.13 ms"]);
    // Before the first pass the host sends only the count.
    expect(row({ collectableObjects: 0 })).toEqual(["Objects 0"]);
    expect(row({ keptSceneBytes: 2048 })).toEqual(["Kept Scenes 2.0 KB"]);
  });

  it("shows memory and render detail with the ceiling warnings the host reports", () => {
    const model = statsHudModel({
      fps: 60,
      scriptMs: 1,
      physicsMs: 1,
      memoryBytes: 512,
      jsHeapBytes: 3 * 1024 * 1024,
      geometryBytes: 2048,
      geometryHigh: true,
      draws: 900,
      drawsHigh: true,
      meshCount: 12,
      textureCount: 4,
      rendering: {
        cpuMs: 1.5, gpuMs: null, gpuStatus: "unsupported", width: 1280, height: 720, shadowDrawCalls: 6,
        readbackMs: null, autoLod: { meshes: 0, reduced: 0 }, qualityLimits: ["shadows off"],
        occlusion: { tested: 40, culled: 25, triangles: 60, ms: 0.42 },
        firstDraws: { draws: 7, loadCompiled: 5, loadPrograms: 140, stalls: 2, worstFrameMs: 180.4 },
        programs: { programs: 160, materials: { builds: 48, programs: 12 } },
        // Passes that drew nothing in the frame are left out.
        drawPasses: { objects: 640, geometry: 0, shadows: 6, captures: 210, post: 44, other: 0 },
      },
    }, ["memory", "draws"]);
    expect(rowText(model)).toEqual({
      memory: ["Textures 512 B", "JS Heap 3.0 MB", "Geometry 2.0 KB"],
      draws: [
        "Draw Calls 900", "Meshes 12", "Textures 4", "CPU 1.50 ms", "GPU Unsupported", "Shadows 6", "Resolution 1280 × 720",
        "Passes", "  Objects 640", "  Shadows 6", "  Captures 210", "  Post 44",
        "Occlusion On", "  Culled 25 / 40", "  Triangles 60", "  Time 0.42 ms",
        "First Draws 7", "  Prepared at Load 5", "  Load Programs 140", "  Worst Frame 180 ms",
        "Programs 160", "  Material Builds 48", "  Material Programs 12", "Reduced Quality", "  shadows off",
      ],
    });
    const warned = model.rows.flatMap((row) => row.metrics.filter((metric) => metric.warn).map((metric) => metric.id));
    expect(warned).toEqual(["geo", "draws", "first-draws", "quality-limits"]);
    // A column breaks between a section's single lines and each metric with parts, never inside one.
    expect(statsHudBlocks(model.rows[1]!.metrics).map((block) => block.map((metric) => metric.id))).toEqual([
      ["draws", "meshes", "textures", "cpu", "gpu", "shadows", "resolution"], ["draw-passes"], ["occlusion"], ["first-draws"], ["programs"], ["quality-limits"],
    ]);
  });

  it("says how many Portal views were drawn, and why the others were not", () => {
    const rendering = { cpuMs: 1, gpuMs: null, gpuStatus: "unsupported", width: 8, height: 8, shadowDrawCalls: 0, readbackMs: null, autoLod: { meshes: 0, reduced: 0 }, qualityLimits: [] };
    const reads = (portals: NonNullable<Parameters<typeof statsHudModel>[0]["rendering"]>["portals"]) =>
      statsHudModel({ fps: 60, scriptMs: 0, physicsMs: 0, rendering: { ...rendering, portals } }, ["draws"]).rows[0]!.metrics
        .filter((metric) => metric.id === "portals").flatMap((metric) => [`${metric.label} ${metric.text}`, ...(metric.parts ?? []).map((part) => `${part.label} ${part.text}`)]);
    expect(reads({ portals: 5, views: 2, nested: 1, held: 0, culled: { closed: 1, behind: 1, outside: 0, occluded: 1 } }))
      .toEqual(["Portals 5", "Views Drawn 2", "Through Others 1", "Unlinked 1", "Facing Away 1", "Hidden 1"]);
    expect(reads(null)).toEqual([]);
  });

  it("says when occlusion culling is idle, backing off while its runs cull nothing, and how often it runs", () => {
    const rendering = {
      cpuMs: 1, gpuMs: null, gpuStatus: "unsupported", width: 8, height: 8, shadowDrawCalls: 0,
      readbackMs: null, autoLod: { meshes: 0, reduced: 0 }, qualityLimits: [],
    };
    type Occlusion = { tested: number; culled: number; triangles: number; ms: number; idle: boolean; backOff: number };
    const occlusion = (value: Occlusion) => reads(statsHudModel({ fps: 60, scriptMs: 0, physicsMs: 0, rendering: { ...rendering, occlusion: value } }, ["draws"])
      .rows[0]!.metrics.find((metric) => metric.id === "occlusion")!);
    expect(occlusion({ tested: 280, culled: 0, triangles: 156, ms: 0, idle: true, backOff: 32 }))
      .toEqual(["Occlusion Idle", "  Culled 0 / 280", "  Triangles 156", "  Time 0.00 ms", "  Runs 1 in 33"]);
    expect(occlusion({ tested: 88, culled: 5, triangles: 120, ms: 0.31, idle: false, backOff: 0 }))
      .toEqual(["Occlusion On", "  Culled 5 / 88", "  Triangles 120", "  Time 0.31 ms"]);
  });

  it("shows the render cpu as the mean of the last frames where the host has one", () => {
    const rendering = {
      cpuMs: 1, gpuMs: null, gpuStatus: "unsupported", width: 8, height: 8, shadowDrawCalls: 0,
      readbackMs: null, autoLod: { meshes: 0, reduced: 0 }, qualityLimits: [],
    };
    const cpu = (extra: object) => statsHudModel({ fps: 60, scriptMs: 0, physicsMs: 0, rendering: { ...rendering, ...extra } }, ["draws"])
      .rows[0]!.metrics.find((metric) => metric.id === "cpu");
    // A whole-millisecond clock read the last frame as 1 ms; the frames before it average 0.35 ms.
    expect(cpu({ cpuMeanMs: 0.35 })).toMatchObject({ text: "0.35", unit: " ms", raw: 0.35 });
    expect(cpu({ cpuMeanMs: null })).toMatchObject({ text: "1.00", unit: " ms", raw: 1 });
    expect(cpu({})).toMatchObject({ text: "1.00", unit: " ms", raw: 1 });
  });
});

describe("the budget graph", () => {
  it("has one sample for each message that brings new ticks, their slowest, and none while the game is paused", () => {
    const message = (ticks: number, worst: number) => ({ ticks, scriptMs: 3, physicsMs: 1, worstTick: { scriptMs: worst, physicsMs: 1 } });
    let history: StatsGraphHistory = { samples: [] };
    // Two that arrive at once are two samples; a frame rate sample repeats the last message.
    for (const next of [message(12, 4), message(24, 30), message(24, 30), message(36, 5)]) history = nextGraphHistory(history, next);
    expect(history.samples.map(({ scriptMs }) => scriptMs)).toEqual([4, 30, 5]);
    expect(nextGraphHistory(history, message(36, 5))).toBe(history);
  });

  it("keeps the newest samples once it is full", () => {
    const filled = Array.from({ length: STATS_GRAPH.samples }, (_, index) => ({ scriptMs: index, physicsMs: 0 }));
    const next = withGraphSample(filled, { scriptMs: 99, physicsMs: 0 });
    expect(next).toHaveLength(52);
    expect(next[0]!.scriptMs).toBe(1);
    expect(next.at(-1)!.scriptMs).toBe(99);
  });

  it("stacks physics on script up to the budget line, newest at the right, and draws an overrun as one bar", () => {
    // 24 units high with the budget line 6 below the top: 18 units are the whole 10 ms budget, 1.8 a millisecond.
    const paths = statsGraphPaths([{ scriptMs: 2, physicsMs: 3 }, { scriptMs: 9, physicsMs: 3 }], 10);
    // Two samples of 52, 4 units apart: at 50 × 4 and 51 × 4. Script ends 3.6 up, physics 5.4 above it.
    expect(paths.script).toBe("M200 24V20.4h3V24z");
    expect(paths.physics).toBe("M200 20.4V15h3V20.4z");
    // 12 ms reach 21.6 units up, past the line.
    expect(paths.over).toBe("M204 24V2.4h3V24z");
  });

  it("cuts a tick far over budget at the top, and leaves a mark for one that took nothing", () => {
    expect(statsGraphPaths([{ scriptMs: 500, physicsMs: 0 }], 10).over).toBe("M204 24V0h3V24z");
    expect(statsGraphPaths([{ scriptMs: 0, physicsMs: 0 }], 10)).toEqual({ script: "", physics: "M204 24V23h3V24z", over: "" });
  });
});

describe("createMessageRateMeter", () => {
  it("reports messages per second over the last complete window", () => {
    let now = 0;
    const meter = createMessageRateMeter(() => now);
    for (let index = 0; index < 10; index++) meter.note();
    expect(meter.perSecond()).toBe(0);
    now = 250;
    expect(meter.perSecond()).toBe(40);
    now = 300;
    meter.note();
    expect(meter.perSecond()).toBe(40);
    now = 500;
    expect(meter.perSecond()).toBe(4);
  });
});
