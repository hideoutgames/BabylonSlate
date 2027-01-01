import { describe, expect, it } from "vitest";
import { advanceTimelinePlayback, createTimelinePlayback, previewTimelineTime, timelineEventKeysInSweeps } from "./timeline-playback";
import type { TimelineEventTrack, TimelineLoopMode } from "./timeline-clips";

const playing = (loopMode: TimelineLoopMode, time = 0, direction: 1 | -1 = 1, playRate = 1) =>
  ({ ...createTimelinePlayback({ playRate, loopMode }), time, direction, playing: true });

const track = (name: string, times: number[]): TimelineEventTrack =>
  ({ id: name, name, inputs: [], keys: times.map((time) => ({ id: `${name}@${time}`, time, values: {} })) });
const fired = (tracks: TimelineEventTrack[], result: ReturnType<typeof advanceTimelinePlayback>) =>
  timelineEventKeysInSweeps(tracks, result.sweeps).map(({ key }) => key.id);

describe("advanceTimelinePlayback", () => {
  it("starts at the clip's Play Rate and Loop Mode", () => {
    expect(createTimelinePlayback({ playRate: 2, loopMode: "loop" })).toEqual({ time: 0, playing: false, direction: 1, rate: 2, loopMode: "loop" });
    expect(createTimelinePlayback({ playRate: -1, loopMode: "once" }).rate).toBe(-1);
  });

  it("moves the other way at a Play Rate below 0: backwards after Play, forwards after Reverse, in every Loop Mode", () => {
    expect(advanceTimelinePlayback(playing("once", 1.5, 1, -2), 2, 0.5)).toMatchObject({ state: { time: 0.5, playing: true, direction: 1 }, finished: false });
    expect(advanceTimelinePlayback(playing("once", 0.5, 1, -1), 2, 1)).toMatchObject({ state: { time: 0, playing: false }, finished: true });
    expect(advanceTimelinePlayback(playing("once", 1.5, -1, -1), 2, 1)).toMatchObject({ state: { time: 2, playing: false }, finished: true });
    expect(advanceTimelinePlayback(playing("loop", 0.25, 1, -1), 2, 0.5)).toMatchObject({ state: { time: 1.75 }, cycles: 1 });
    expect(advanceTimelinePlayback(playing("pingPong", 0.5, 1, -1), 2, 1)).toMatchObject({ state: { time: 0.5, direction: -1 }, cycles: 1 });
    expect(advanceTimelinePlayback(playing("pingPong", 0.5, -1, -1), 2, 2)).toMatchObject({ state: { time: 1.5, direction: 1 }, cycles: 1 });
  });

  it("moves the editor's playhead at the Play Rate, backwards below 0, to the end or around", () => {
    const clip = (playRate: number) => ({ length: 2, playRate });
    expect(previewTimelineTime(1, 0.25, clip(2), false)).toEqual({ time: 1.5, ended: false });
    expect(previewTimelineTime(1, 1, clip(2), false)).toEqual({ time: 2, ended: true });
    expect(previewTimelineTime(1, 1, clip(1.5), true)).toEqual({ time: 0.5, ended: false });
    expect(previewTimelineTime(1, 0.25, clip(-2), false)).toEqual({ time: 0.5, ended: false });
    expect(previewTimelineTime(1, 1, clip(-2), false)).toEqual({ time: 0, ended: true });
    expect(previewTimelineTime(1, 1, clip(-1.5), true)).toEqual({ time: 1.5, ended: false });
    expect(previewTimelineTime(1, 5, clip(0), false)).toEqual({ time: 1, ended: false });
  });

  it("plays Once to the end, or to the start in reverse, and stops", () => {
    expect(advanceTimelinePlayback(playing("once", 1.5), 2, 0.25)).toMatchObject({ state: playing("once", 1.75), finished: false, cycles: 0 });
    expect(advanceTimelinePlayback(playing("once", 1.5), 2, 1)).toMatchObject({ state: { ...playing("once", 2), playing: false }, finished: true, cycles: 0 });
    expect(advanceTimelinePlayback(playing("once", 0.5, -1), 2, 1)).toMatchObject({ state: { time: 0, playing: false }, finished: true });
  });

  it("wraps a Loop and turns a Ping Pong at each end", () => {
    expect(advanceTimelinePlayback(playing("loop", 1.5), 2, 1)).toMatchObject({ state: { time: 0.5, playing: true }, cycles: 1 });
    expect(advanceTimelinePlayback(playing("loop", 0.25, -1), 2, 0.5)).toMatchObject({ state: { time: 1.75 }, cycles: 1 });
    expect(advanceTimelinePlayback(playing("pingPong", 1.5), 2, 1)).toMatchObject({ state: { time: 1.5, direction: -1 }, cycles: 1 });
    expect(advanceTimelinePlayback(playing("pingPong", 0.5, -1), 2, 1)).toMatchObject({ state: { time: 0.5, direction: 1 }, cycles: 1 });
  });

  it("moves at its Play Rate, and not at all while paused or at rate 0", () => {
    expect(advanceTimelinePlayback(playing("once", 0, 1, 0.5), 2, 0.5).state.time).toBe(0.25);
    const paused = { ...playing("loop", 1), playing: false };
    expect(advanceTimelinePlayback(paused, 2, 1).state).toBe(paused);
    const still = playing("loop", 1, 1, 0);
    expect(advanceTimelinePlayback(still, 2, 1).state).toBe(still);
  });
});

describe("timelineEventKeysInSweeps", () => {
  const tracks = [track("a", [0, 1, 2]), track("b", [1])];

  it("fires each key once across steps, in time then track order, the end included", () => {
    let state = playing("once");
    const order: string[] = [];
    for (let step = 0; step < 5; step += 1) {
      const result = advanceTimelinePlayback(state, 2, 0.5);
      order.push(...fired(tracks, result));
      state = result.state;
    }
    expect(order).toEqual(["a@0", "a@1", "b@1", "a@2"]);
  });

  it("fires the rest of a Loop, then the keys from the start", () => {
    const result = advanceTimelinePlayback(playing("loop", 1.5), 2, 1);
    expect(fired(tracks, result)).toEqual(["a@2", "a@0"]);
  });

  it("fires in reverse order when reversing, and an end once when Ping Pong turns", () => {
    expect(fired(tracks, advanceTimelinePlayback(playing("once", 2, -1), 2, 1.5))).toEqual(["a@2", "a@1", "b@1"]);
    expect(fired(tracks, advanceTimelinePlayback(playing("pingPong", 1.5), 2, 1))).toEqual(["a@2"]);
    expect(fired(tracks, advanceTimelinePlayback(playing("pingPong", 0.5, -1), 2, 1.75))).toEqual(["a@0", "a@1", "b@1"]);
  });

  it("fires in reverse order at a Play Rate below 0", () => {
    expect(fired(tracks, advanceTimelinePlayback(playing("once", 2, 1, -1), 2, 1.5))).toEqual(["a@2", "a@1", "b@1"]);
    expect(fired(tracks, advanceTimelinePlayback(playing("loop", 0.5, 1, -1), 2, 1))).toEqual(["a@0", "a@2"]);
  });

  it("fires an end once when a step of a Ping Pong stops exactly on it", () => {
    let state = playing("pingPong", 1.5);
    const steps = Array.from({ length: 6 }, () => {
      const result = advanceTimelinePlayback(state, 2, 0.5);
      state = result.state;
      return fired(tracks, result);
    });
    expect(steps).toEqual([[], ["a@2"], [], ["a@1", "b@1"], [], ["a@0"]]);
    expect(state).toMatchObject({ time: 0.5, direction: 1 });
  });
});
