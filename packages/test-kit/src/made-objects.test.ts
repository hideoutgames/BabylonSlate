import { expect, it } from "vitest";
import { countMade } from "./made-objects";

it("counts each iterator, copy and bound function a run makes, by who asked, and leaves the prototypes as they were", () => {
  const list = [1, 2, 3], table = new Map([["a", 1]]), next = list[Symbol.iterator];
  const walks = () => { let sum = 0; for (const value of list) sum += value; for (const [, value] of table) sum += value; return sum; };
  const copies = () => [...list].map((value) => value * 2);
  const { sites, total } = countMade(() => { walks(); walks(); copies(); walks.bind(null); table.clear(); new Set(list).add(4); });
  expect([...sites]).toEqual([
    // The list, and the pair of the Map's entry that is taken apart.
    ["for of Array @ walks (made-objects.test.ts)", 4],
    ["for of Map @ walks (made-objects.test.ts)", 2],
    ["for of Array @ copies (made-objects.test.ts)", 1],
    ["Array map @ copies (made-objects.test.ts)", 1],
    [expect.stringContaining("bind @ "), 1],
    [expect.stringContaining("emptied Map @ "), 1],
    [expect.stringContaining("new Set @ "), 1],
    // Its members are read from the list.
    [expect.stringContaining("for of Array @ "), 1],
  ]);
  expect(total).toBe(12);
  expect(new Set() instanceof Set).toBe(true);
  expect(list[Symbol.iterator]).toBe(next);
});

it("sees nothing in a walk by index", () => {
  const list = [1, 2, 3];
  expect(countMade(() => { let sum = 0; for (let index = 0; index < list.length; index += 1) sum += list[index]!; return sum; }).total).toBe(0);
});

it("leaves the prototypes as they were when the run throws", () => {
  const next = Array.prototype[Symbol.iterator];
  expect(() => countMade(() => { throw new Error("stop"); })).toThrow("stop");
  expect(Array.prototype[Symbol.iterator]).toBe(next);
});
