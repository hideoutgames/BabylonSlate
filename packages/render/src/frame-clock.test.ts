import { afterEach, describe, expect, it, vi } from "vitest";
import { frameClockMs, frameEpochMs, frameWorkMs, runAtFrameTime } from "./frame-clock";
import { RenderScheduler } from "./render-scheduler";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A document whose timeline reads `frame` and a `performance.now()` that reads `now`. */
function clocks(frame: () => number, now: () => number): void {
  vi.stubGlobal("document", { timeline: { get currentTime() { return frame(); } } });
  vi.spyOn(performance, "now").mockImplementation(now);
}

describe("frame clock", () => {
  it("reads the animation frame's time, not the time the callback runs at", () => {
    clocks(() => 1000, () => 1003.7);
    expect(frameClockMs()).toBe(1000);
    expect(frameEpochMs()).toBe(performance.timeOrigin + 1000);
  });

  it("reads performance.now() outside a frame and without a document", () => {
    clocks(() => 1000, () => 1250);
    expect(frameClockMs()).toBe(1250);
    vi.unstubAllGlobals();
    expect(frameClockMs()).toBe(1250);
  });

  it("reads its animation frame's time in a task posted by it, whatever the page's timeline reads there", () => {
    let now = 1004.5;
    // WebKit's timeline runs on once the animation frame's callbacks have run.
    clocks(() => now, () => now);
    const read: number[] = [];
    runAtFrameTime(1000, () => read.push(frameClockMs(), frameWorkMs()));
    expect(read).toEqual([1000, 4.5]);
    expect(frameClockMs()).toBe(1004.5);
    // A task held back for long reads the time it runs at, as a late callback does.
    now = 1200;
    runAtFrameTime(1000, () => read.push(frameClockMs()));
    expect(read[2]).toBe(1200);
    expect(() => runAtFrameTime(1190, () => { throw new Error("frame failed"); })).toThrow("frame failed");
    expect(frameClockMs()).toBe(1200);
  });

  it("keeps a 60 fps cap on a display just over 60 Hz from dropping frames when callbacks start unevenly", () => {
    // A 60.05 Hz display whose callbacks start up to 3 ms into their frame (work queued before them). Reading
    // performance.now() there, the cap dropped about one frame in eleven; the frame's own time drops one in twenty
    // seconds, the frames a 60 cap must drop from a display that much faster.
    let vsync = 0;
    let callback = 0;
    clocks(() => vsync, () => callback);
    const draws = (read: () => number) => {
      const scheduler = new RenderScheduler();
      scheduler.acquireContinuous("play");
      scheduler.setFrameCap(60);
      let drawn = 0;
      for (let frame = 0; frame < 6000; frame++) {
        vsync = 1000 + frame * (1000 / 60.05);
        const s = Math.sin(frame * 12.9898) * 43758.5453;
        callback = vsync + 3 * (s - Math.floor(s));
        const now = read();
        if (scheduler.shouldRender(now)) { scheduler.noteRendered(now, callback + 3); drawn++; }
      }
      return drawn;
    };
    expect(6000 - draws(() => performance.now())).toBeGreaterThan(400);
    expect(6000 - draws(frameClockMs)).toBeLessThanOrEqual(5);
  });
});
