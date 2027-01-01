import { describe, expect, it } from "vitest";
import { scriptValue } from "./code-values";

/** An array that counts how often its items are looked at. */
function counted(items: unknown[]): { array: unknown[]; reads: () => number } {
  let reads = 0;
  const array = new Proxy(items, { get: (target, key, receiver) => {
    if (typeof key === "string" && /^\d+$/.test(key)) reads++;
    return Reflect.get(target, key, receiver) as unknown;
  } });
  return { array, reads: () => reads };
}

describe("a value a script receives", () => {
  it("is looked through once and known from then on, so reading it in a loop costs nothing more", () => {
    const { array, reads } = counted([1, { x: 2 }, [3]]);
    expect(scriptValue(array)).toBe(array);
    const first = reads();
    expect(first).toBe(3);
    for (let time = 0; time < 1000; time++) scriptValue(array);
    expect(reads()).toBe(first);
  });

  it("gets a copy of a shared default, alone and at any depth, and keeps everything else as it is", () => {
    const fixed = Object.freeze({ N: 1, L: Object.freeze([2]) }), own = { x: 1 };
    const copy = scriptValue(fixed) as { N: number; L: number[] };
    expect(copy).toEqual({ N: 1, L: [2] });
    expect([Object.isFrozen(copy), Object.isFrozen(copy.L)]).toEqual([false, false]);
    expect(scriptValue(copy)).toBe(copy);

    const held = [own, fixed, new Map<string, unknown>([["a", fixed]])], got = scriptValue(held) as unknown[];
    expect(got).toBe(held);
    expect(got[0]).toBe(own);
    expect(got[1]).toEqual(fixed);
    expect(Object.isFrozen(got[1])).toBe(false);
    expect(Object.isFrozen((got[2] as Map<string, unknown>).get("a"))).toBe(false);
  });

  it("may contain itself", () => {
    const loop: unknown[] = [];
    loop.push(loop);
    expect(scriptValue(loop)).toBe(loop);
  });
});
