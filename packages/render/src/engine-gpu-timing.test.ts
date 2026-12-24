import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireEngineGpuTiming, observeEngineGpuTiming, type EngineGpuTimingSample } from "./engine-gpu-timing";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); vi.restoreAllMocks(); });
function fixture() {
  const engine = new NullEngine(); engines.push(engine);
  const caps = engine.getCaps();
  vi.spyOn(engine, "getCaps").mockReturnValue({ ...caps, timerQuery: {} as NonNullable<typeof caps.timerQuery> });
  const capture = vi.spyOn(engine, "captureGPUFrameTime");
  const counter = engine.getGPUFrameTimeCounter();
  const deliver = () => engine.onEndFrameObservable.notifyObservers(engine);
  const ready = (ns: number) => { counter.fetchNewFrame(); counter.addCount(ns, true); deliver(); };
  return { engine, capture, counter, deliver, ready };
}

/**
 * An Engine over a graphics context that only times: a query's result is ready a frame after it ended, and one of a lost
 * context belongs to none. With `timestamps`, a frame is a pair of them. `lose` loses the context and restores it.
 */
function timedEngine(timestamps = false) {
  const engine = new NullEngine(); engines.push(engine);
  let context = 0, frame = 0, active: object | null = null;
  const errors: string[] = [];
  const queries = new Map<object, { context: number; ended?: number; time?: number }>();
  const live = (query: object) => queries.get(query)?.context === context;
  Object.assign(engine, { _gl: {
    QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2,
    getParameter: () => false,
    createQuery: () => { const query = {}; queries.set(query, { context }); return query; },
    deleteQuery: (query: object) => { queries.delete(query); },
    isQuery: live,
    beginQuery: (_target: number, query: object) => { if (active) errors.push("beginQuery: a query runs already"); active = query; },
    endQuery: () => { if (active) queries.get(active)!.ended = frame; else errors.push("endQuery: no query runs"); active = null; },
    getQueryParameter: (query: object, parameter: number) => {
      if (!live(query)) { errors.push("getQueryParameter: object does not belong to this context"); return null; }
      return parameter === 1 ? queries.get(query)!.ended! < frame : queries.get(query)!.time ?? 7_000_000;
    },
  } });
  const caps = engine.getCaps();
  let now = 0;
  vi.spyOn(engine, "getCaps").mockReturnValue({ ...caps, canUseTimestampForTimerQuery: timestamps,
    timerQuery: { TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4,
      queryCounterEXT: (query: object) => { Object.assign(queries.get(query)!, { ended: frame, time: now += 1_000 }); } } as unknown as NonNullable<typeof caps.timerQuery> });
  return {
    engine, errors,
    /** Draws `count` frames and returns the frame times measured in them. */
    frames(count: number) {
      const before = engine.getGPUFrameTimeCounter().count;
      for (let index = 0; index < count; index++) {
        frame += 1;
        engine.onBeginFrameObservable.notifyObservers(engine);
        engine.onEndFrameObservable.notifyObservers(engine);
      }
      return engine.getGPUFrameTimeCounter().count - before;
    },
    lose() {
      engine.onContextLostObservable.notifyObservers(engine);
      context += 1; active = null;
      engine.onContextRestoredObservable.notifyObservers(engine);
    },
  };
}

describe("shared GPU timing ownership", () => {
  it.each([false, true])("measures frames again after a graphics context restore, and asks nothing of the lost context's query (timestamps: %s)", (timestamps) => {
    const { engine, errors, frames, lose } = timedEngine(timestamps);
    const lease = acquireEngineGpuTiming(engine)!;
    expect(frames(9)).toBe(4);
    // The last frame's query still waits for its result.
    lose();
    expect(frames(8)).toBe(4);
    expect(errors).toEqual([]);
    // So does the query a released owner left, which the next one finds, its context lost meanwhile or not.
    expect(frames(1)).toBe(0);
    lease.release();
    const next = acquireEngineGpuTiming(engine)!;
    expect(frames(1)).toBe(1);
    expect(frames(1)).toBe(0);
    next.release();
    lose();
    const last = acquireEngineGpuTiming(engine)!;
    expect(frames(8)).toBe(4);
    expect(errors).toEqual([]);
    last.release();
  });

  it("shares renderer/profiler capture and restores the prior switch on the final release", () => {
    const { engine, capture } = fixture();
    const renderer = acquireEngineGpuTiming(engine)!;
    const profile = observeEngineGpuTiming(engine, () => {});
    expect(capture.mock.calls).toEqual([[true]]);
    expect(engine.onBeginFrameObservable.hasObservers()).toBe(true);
    profile.release(); profile.release();
    expect(capture.mock.calls).toEqual([[true]]);
    renderer.release(); renderer.release();
    expect(capture.mock.calls).toEqual([[true], [false]]);
    expect(engine.onBeginFrameObservable.hasObservers()).toBe(false);
    expect(engine.onEndFrameObservable.hasObservers()).toBe(false);
    expect(engine.onContextLostObservable.hasObservers()).toBe(false);
    expect(engine.onContextRestoredObservable.hasObservers()).toBe(false);
  });

  it("does not disable capture that was already owned outside the coordinator", () => {
    const { engine, capture } = fixture();
    engine.captureGPUFrameTime(true);
    capture.mockClear();
    const profile = observeEngineGpuTiming(engine, () => {});
    profile.release();
    expect(capture.mock.calls).toEqual([[true], [true]]);
    expect(engine.onBeginFrameObservable.hasObservers()).toBe(true);
    engine.captureGPUFrameTime(false);
  });

  it("delivers only fresh valid queries in milliseconds, without pretending frame alignment", () => {
    const { engine, counter, ready, deliver } = fixture();
    ready(99_000_000); // An older cached result is never reused.
    const samples: EngineGpuTimingSample[] = [];
    const profile = observeEngineGpuTiming(engine, sample => samples.push(sample), { now: () => 123 });
    deliver(); // Pending/disjoint queries do not advance Babylon's count.
    ready(88_000_000); // May be an inherited native token: discard first ready result.
    expect(samples).toEqual([]);
    ready(2_500_000);
    deliver(); deliver();
    expect(samples).toEqual([{ observedAtMs: 123, durationMs: 2.5, querySequence: 3, coalescedQueries: 0, attribution: "engine-aggregate" }]);
    ready(Number.NaN); ready(-1);
    expect(samples).toHaveLength(1);
    counter.fetchNewFrame(); counter.addCount(3_000_000, true);
    ready(4_000_000);
    expect(samples.at(-1)).toMatchObject({ durationMs: 4, coalescedQueries: 1 });
    profile.release();
  });

  it("ignores lost-context results and resets freshness on restoration or another recording", () => {
    const { engine, ready } = fixture();
    const samples: EngineGpuTimingSample[] = [];
    const profile = observeEngineGpuTiming(engine, sample => samples.push(sample));
    ready(1_000_000); ready(2_000_000);
    engine.onContextLostObservable.notifyObservers(engine);
    ready(3_000_000);
    engine.onContextRestoredObservable.notifyObservers(engine);
    ready(4_000_000); ready(5_000_000);
    profile.release();
    const next = observeEngineGpuTiming(engine, sample => samples.push(sample));
    ready(6_000_000); ready(7_000_000);
    next.release();
    expect(samples.map(sample => sample.durationMs)).toEqual([2, 5, 7]);
  });

  it("detaches on a consumer error", () => {
    const { engine, capture, ready } = fixture();
    const onError = vi.fn();
    const profile = observeEngineGpuTiming(engine, () => { throw new Error("Collector failed"); }, { onError });
    ready(1); ready(2);
    expect(onError).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenLastCalledWith(false);
    expect(engine.onEndFrameObservable.hasObservers()).toBe(false);
    profile.release();
  });

  it("restores the prior switch if query activation fails", () => {
    const { engine, capture } = fixture();
    capture.mockImplementationOnce(() => { throw new Error("Query activation failed"); });
    const observation = observeEngineGpuTiming(engine, () => {});
    expect(observation).toMatchObject({ status: "unavailable", reason: expect.stringContaining("Query activation failed") });
    expect(capture.mock.calls).toEqual([[true], [false]]);
    expect(engine.onBeginFrameObservable.hasObservers()).toBe(false);
    expect(engine.onEndFrameObservable.hasObservers()).toBe(false);
    observation.release();
  });

  it("can stop safely after engine disposal without restoring a dead context", () => {
    const { engine, capture } = fixture();
    const lease = acquireEngineGpuTiming(engine)!;
    const profile = observeEngineGpuTiming(engine, () => {});
    engine.dispose();
    capture.mockClear();
    profile.release(); lease.release();
    expect(capture).not.toHaveBeenCalled();
    expect(observeEngineGpuTiming(engine, () => {})).toMatchObject({ status: "unavailable" });
  });
});
