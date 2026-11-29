import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { Scene } from "@babylonjs/core/scene";
import * as frameClock from "./frame-clock";
import { FramePairedValue } from "./frame-paired-value";
import { GameTimeInputBlock } from "./game-time-input-block";
import { setSceneGameTimePaused } from "./scene-game-time";

afterEach(() => vi.restoreAllMocks());

describe("frame-paired values", () => {
  it("shows a per-tick value between two snapshot frames, and the oldest kept for an older frame", () => {
    const value = new FramePairedValue();
    expect(Number.isNaN(value.at(3))).toBe(true);
    for (let frame = 1; frame <= 10; frame++) value.set(frame, frame * 10);
    expect(value.shown(9, 10, 0.25)).toBe(92.5);
    expect(value.shown(9, 10, 1.5)).toBe(105);
    // Eight frames are kept: frame 1 reads the oldest, frame 3's.
    expect(value.at(1)).toBe(30);
    // A frame id at or before the newest starts a new session.
    value.set(2, 7);
    expect([value.at(1), value.at(2), value.at(99)]).toEqual([7, 7, 7]);
  });
});

describe("material Time", () => {
  it("advances by the frame clock, whenever in the frame it is read, and holds while game time is paused", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const block = new GameTimeInputBlock("time");
      // The scene clock reads later than the frame's own time by the work the frame ran first, a different amount each frame.
      let frame = engine.startTime + 1000;
      let work = 0;
      vi.spyOn(PrecisionDate, "Now", "get").mockImplementation(() => frame + work);
      vi.spyOn(frameClock, "frameWorkMs").mockImplementation(() => work);
      const values: number[] = [];
      for (let index = 0; index < 4; index++) {
        block.animate(scene);
        values.push(block.value as number);
        frame += 1000 / 60;
        work = (index * 3.7) % 9;
      }
      for (let index = 1; index < values.length; index++) expect(values[index]! - values[index - 1]!).toBeCloseTo(1 / 60, 6);
      setSceneGameTimePaused(scene, true);
      const paused = block.value as number;
      frame += 1000;
      block.animate(scene);
      expect(block.value).toBe(paused);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
