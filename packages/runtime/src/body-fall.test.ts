import { describe, expect, it } from "vitest";
import { moveBodyFall, startBodyFall } from "./body-fall";

const REACH = 400;

/** The ticks of `seconds` until the record says the body no longer falls, at most `limit`; `height` is where it is at a time. */
function ticksFalling(height: (time: number) => number, seconds: number, pull: number, limit: number): number {
  const fall = startBodyFall(height(0), 0);
  for (let tick = 1; tick <= limit; tick++) {
    moveBodyFall(fall, height(tick * seconds), seconds, pull, REACH, false);
    if (!fall.falling) return tick;
  }
  return Infinity;
}

describe("a body's fall", () => {
  it("lasts for every free arc until the body is lower than where it left, at any strength of gravity and length of tick", () => {
    const ended: string[] = [];
    for (const gravity of [5, 20, 162, 981, 9810]) for (const seconds of [1 / 240, 1 / 60, 1 / 15, 8 / 60, 8 / 30, 0.5]) {
      // Dropped, a hop, up to the reach, and far beyond it.
      for (const rise of [0, 30, 399, 1500]) for (const phase of [0, 0.3, 0.5, 0.8]) {
        const speed = Math.sqrt(2 * gravity * rise);
        const height = (time: number) => {
          const flown = Math.max(0, time - phase * seconds);
          return speed * flown - (gravity * flown * flown) / 2;
        };
        // Once a centimetre lower than where it left, it is on its way down for good.
        const lower = (speed + Math.sqrt(speed * speed + 2 * gravity)) / gravity + phase * seconds;
        const ticks = Math.ceil(lower / seconds) + 20;
        const last = ticksFalling(height, seconds, -gravity, ticks);
        if (last !== Infinity) ended.push(`gravity ${gravity}, ticks of ${seconds.toFixed(4)} s, ${rise} up, from ${phase}: tick ${last} of ${ticks}`);
      }
    }
    expect(ended).toEqual([]);
  });

  it.each([
    ["a walk uphill", 100, true],
    ["a rest", 0, false],
  ])("gives a jump its whole time after %s that lasted longer", (_before, climb, stands) => {
    const fall = startBodyFall(0, 0);
    const seconds = 1 / 60, setOff = 3 * climb;
    for (let tick = 1; tick <= 180; tick++) moveBodyFall(fall, climb * tick * seconds, seconds, -981, REACH, stands);
    // 6 m a second up: back where it left after 1.22 s.
    const falls = Array.from({ length: 80 }, (_, index) => {
      const flown = (index + 1) * seconds;
      moveBodyFall(fall, setOff + 600 * flown - (981 * flown * flown) / 2, seconds, -981, REACH, false);
      return fall.falling;
    });
    expect(falls.indexOf(false)).toBe(-1);
  });

  it("falls upward the same way where gravity pulls up", () => {
    expect(ticksFalling((time) => -500 * time + (981 * time * time) / 2, 1 / 60, 981, 300)).toBe(Infinity);
    expect(ticksFalling(() => 0, 1 / 60, 981, 300)).toBe(16);
  });

  it("ends for a body that only rises, once it would long be down again", () => {
    const ticks = ticksFalling((time) => 100 * time, 1 / 60, -981, 1000);
    expect(ticks / 60).toBeGreaterThan(1.8);
    expect(ticks / 60).toBeLessThan(1.9);
  });
});
