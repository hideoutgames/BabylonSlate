import { describe, expect, it } from "vitest";
import {
  applyPlayerFpsSample,
  applyWorkerPlayerStats,
} from "./hud";

describe("applyPlayerFpsSample", () => {
  it("sets fps without zeroing worker script, physics and publish ms", () => {
    const fromWorker = applyWorkerPlayerStats(undefined, {
      scriptMs: 3,
      physicsMs: 2,
      frameIntervalMs: 0,
      physicsStepsPerSecond: 60,
      publishMs: 0.5,
      liveActors: 300,
      snapshotCapacity: 512,
    });
    expect(fromWorker.fps).toBe(0);
    const afterFps = applyPlayerFpsSample(fromWorker, 60, 1000 / 60);
    expect(afterFps.fps).toBe(60);
    expect(afterFps.frameIntervalMs).toBe(1000 / 60);
    expect(afterFps.physicsStepsPerSecond).toBe(60);
    expect(afterFps.scriptMs).toBe(3);
    expect(afterFps.physicsMs).toBe(2);
    expect(afterFps.publishMs).toBe(0.5);
    expect(afterFps.ticks).toBe(0);
    expect(afterFps.liveActors).toBe(300);
    expect(afterFps.snapshotCapacity).toBe(512);
  });
});

describe("applyWorkerPlayerStats", () => {
  it("keeps rendered FPS when worker timing updates arrive afterward", () => {
    const rendered = applyPlayerFpsSample(undefined, 30, 1000 / 30);
    const next = applyWorkerPlayerStats(rendered, {
      fps: 60,
      scriptMs: 4,
      physicsMs: 2,
      frameIntervalMs: 1000 / 30,
      ticks: 99,
    });
    expect(next).toMatchObject({ fps: 30, scriptMs: 4, physicsMs: 2, frameIntervalMs: 1000 / 30, ticks: 99 });
  });

  it("keeps sampled fps when the worker command reports 0", () => {
    const sampled = applyPlayerFpsSample(
      { ticks: 12, fps: 60, scriptMs: 1, physicsMs: 1, draws: 4 },
      48,
      1000 / 48,
    );
    const next = applyWorkerPlayerStats(sampled, {
      ticks: 13,
      fps: 0,
      scriptMs: 4,
      physicsMs: 5,
      frameIntervalMs: 1000 / 48,
    });
    expect(next.fps).toBe(48);
    expect(next.ticks).toBe(13);
    expect(next.scriptMs).toBe(4);
    expect(next.physicsMs).toBe(5);
  });
});
