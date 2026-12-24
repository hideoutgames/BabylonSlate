import { writeFileSync } from "node:fs";
import { Session, type Profiler } from "node:inspector/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProjectDocument } from "@haptic/core";
import { TICK_TIMING_PHASES } from "@haptic/debugger";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { verifyLayoutUpdates, verifySnapshotPublishes } from "@haptic/runtime";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { runProjectScene } from "../testing/run-project-scene";
import { FEATURE_TEST_CHECK_SCENES } from "./feature-test-check-scenes";
import { ProjectService } from "./project-service";

/*
 * Opt-in: the game worker's cost per frame in every Feature Test scene, headless and without a renderer.
 *
 *   HAPTIC_TICK_BENCH=1 pnpm test apps/editor/src/services/feature-test-tick-bench.test.ts
 *
 * Env: HAPTIC_TICK_BENCH_SCENES (comma list of the check's scene names, default all), HAPTIC_TICK_BENCH_TICKS (measured
 *      ticks, default 1200), HAPTIC_TICK_BENCH_WARMUP (default 600), HAPTIC_TICK_BENCH_OUT (absolute path of a JSON
 *      report), HAPTIC_TICK_BENCH_PROFILE=1 (with the report: a CPU profile of each scene's measured ticks beside it).
 *
 * It reports and never asserts a time: compare runs of one machine only.
 */
const ENABLED = process.env.HAPTIC_TICK_BENCH === "1";
const count = (name: string, fallback: number) => Math.max(1, Number(process.env[name]) || fallback);
const TICKS = count("HAPTIC_TICK_BENCH_TICKS", 1200);
const WARMUP = count("HAPTIC_TICK_BENCH_WARMUP", 600);
const OUT = process.env.HAPTIC_TICK_BENCH_OUT;
const PROFILE = process.env.HAPTIC_TICK_BENCH_PROFILE === "1" && !!OUT;
const SCENES = FEATURE_TEST_CHECK_SCENES.filter((scene) =>
  !process.env.HAPTIC_TICK_BENCH_SCENES || process.env.HAPTIC_TICK_BENCH_SCENES.split(",").includes(scene.name));

const round = (value: number) => Math.round(value * 1000) / 1000;

describe.skipIf(!ENABLED)("Feature Test game frame cost", () => {
  const storage = new MemoryStorageAdapter("documents");
  let project: ProjectService;
  let document: ProjectDocument;

  beforeAll(async () => {
    // The whole checks of every publish and layout are the test project's; they would dominate the frames measured here.
    verifySnapshotPublishes(false);
    verifyLayoutUpdates(false);
    const engine = await engineContentStorage();
    project = new ProjectService(storage, { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
    project.setEnginePluginStorage(engine);
    await project.createEmptyProject("FeatureTest", { kind: "feature-test" });
    document = (await project.loadCurrentProject()).document;
  }, 600_000);

  afterAll(() => {
    verifySnapshotPublishes(true);
    verifyLayoutUpdates(true);
    project?.dispose();
  });

  it("reports each scene's ticks", async () => {
    const report: Record<string, unknown> = {};
    for (const scene of SCENES) {
      const times: number[] = [];
      const commands = new Map<string, number>();
      const phaseSums = new Float64Array(TICK_TIMING_PHASES.length);
      let phaseWindows = 0;
      let publishMs = 0;
      let actors = 0;
      let measuring = false;
      let heapStart = 0;
      const session = new Session();
      session.connect();
      let profile: Profiler.Profile | null = null;
      if (PROFILE) {
        await session.post("Profiler.enable");
        await session.post("Profiler.setSamplingInterval", { interval: 200 });
      }
      const run = await runProjectScene({
        project,
        document,
        scenePath: scene.path,
        ticks: WARMUP + TICKS,
        observe: {
          command: (command) => {
            if (!measuring) return;
            commands.set(command.type, (commands.get(command.type) ?? 0) + 1);
            if (command.type !== "stats" || !command.phaseMs) return;
            command.phaseMs.forEach((ms, index) => { phaseSums[index]! += ms; });
            phaseWindows += 1;
            publishMs += command.publishMs ?? 0;
          },
          ticked: (tick, elapsedMs, runtime) => {
            if (tick === WARMUP - 1) {
              measuring = true;
              actors = runtime.getWorld().getActors().length;
              heapStart = process.memoryUsage().heapUsed;
              if (PROFILE) void session.post("Profiler.start");
            }
            if (tick >= WARMUP) times.push(elapsedMs);
            if (tick === WARMUP + TICKS - 1 && PROFILE) void session.post("Profiler.stop").then((result) => { profile = result.profile; });
          },
        },
      });
      session.disconnect();
      if (profile) writeFileSync(`${OUT}.${scene.name}.cpuprofile`, JSON.stringify(profile));
      expect(run.problems, scene.name).toEqual([]);
      expect(times).toHaveLength(TICKS);
      const sorted = [...times].sort((a, b) => a - b);
      const at = (share: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!);
      report[scene.name] = {
        actors,
        tickMs: { median: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), mean: round(times.reduce((sum, ms) => sum + ms, 0) / TICKS) },
        phaseMs: Object.fromEntries(TICK_TIMING_PHASES.map((phase, index) => [phase, round(phaseSums[index]! / Math.max(1, phaseWindows))])),
        publishMs: round(publishMs / Math.max(1, phaseWindows)),
        commandsPerTick: Object.fromEntries([...commands].sort((a, b) => b[1] - a[1]).map(([type, total]) => [type, round(total / TICKS)])),
        heapDeltaMb: round((process.memoryUsage().heapUsed - heapStart) / 1024 ** 2),
      };
      console.log(`[tick-bench] ${scene.name} ${JSON.stringify(report[scene.name])}`);
    }
    if (OUT) writeFileSync(OUT, JSON.stringify({ ticks: TICKS, warmup: WARMUP, scenes: report }, null, 2));
  }, 1_800_000);
});
