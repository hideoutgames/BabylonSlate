import { afterAll, describe, expect, it } from "vitest";
import { neverOptimize, tracedAllocations } from "./traced-allocations";

afterAll(neverOptimize());

const kept = { count: 0, part: 0.5 };
class Corner { x: number; y: number; constructor(x: number, y: number) { this.x = x; this.y = y; } }
const half = (value: number) => value * 0.5;

describe("tracedAllocations", () => {
  it.each<[string, () => void, number]>([
    // And its room.
    ["a list", () => { const range = [kept.count, 2]; kept.count = range.length; }, 2],
    ["an object", () => { const size = { width: kept.count, height: 2 }; kept.count = size.height; }, 1],
    ["an instance", () => { kept.count = new Corner(1, 2).y; }, 1],
    // And where it keeps what it captures.
    ["a closure", () => { const count = kept.count; kept.count = (() => count & 1)(); }, 2],
    // The list and its iterator, and an answer for each step and the end.
    ["a walk of a list by iterator", () => { for (const value of [1, 2]) kept.count = value; }, 5],
    ["a text", () => { kept.count = `${kept.count} wide`.length; }, 1],
    ["nothing", () => { kept.count = (kept.count + 1) & 7; }, 0],
  ])("counts %s that is dropped at once, each time and on any version of Node", (_name, run, made) => {
    // Once as it is, and once after as many calls as V8 would have optimised it at.
    for (let round = 0; round < 2; round += 1) {
      const { objects, numbers } = tracedAllocations(run);
      expect([...objects.values()].reduce((sum, count) => sum + count, 0)).toBe(made);
      expect([...numbers]).toEqual([]);
      for (let call = 0; call < 20_000; call += 1) run();
    }
  });

  it("tells fractions, which unoptimised code makes an object of, apart, with the function that made each", () => {
    const { objects, numbers } = tracedAllocations(function widen() { kept.part = half(kept.part) + 0.25; });
    expect([...objects]).toEqual([]);
    // What `half` works out, and what its caller makes of it and then keeps.
    expect(Object.fromEntries(numbers)).toEqual({ "half (traced-allocations.test.ts)": 1, "widen (traced-allocations.test.ts)": 2 });
  });
});
