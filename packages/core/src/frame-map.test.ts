import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameMap, FrameSet, namePlaces, slotPlaces, type FramePlaces } from "./frame-map";

type Step = { kind: "put" | "delete" | "clear" | "read" | "visit"; key: number };
const steps = fc.array(fc.record<Step>({
  kind: fc.oneof({ weight: 8, arbitrary: fc.constant("put" as const) }, { weight: 5, arbitrary: fc.constant("delete" as const) },
    { weight: 1, arbitrary: fc.constant("clear" as const) }, { weight: 2, arbitrary: fc.constant("read" as const) }, { weight: 1, arbitrary: fc.constant("visit" as const) }),
  key: fc.nat({ max: 60 }),
}), { maxLength: 400 });

/** Runs the same steps on a `FrameSet` and `FrameMap` and on a Set and Map: order, contents and answers agree throughout. */
function follows<K>(keyOf: (index: number) => K, places: () => FramePlaces<K> | undefined) {
  fc.assert(fc.property(steps, (list) => {
    const set = new FrameSet<K>(places()), map = new FrameMap<K, number>(places()), asSet = new Set<K>(), asMap = new Map<K, number>();
    list.forEach(({ kind, key: index }, step) => {
      const key = keyOf(index);
      if (kind === "put") { set.add(key); asSet.add(key); map.set(key, step); asMap.set(key, step); }
      else if (kind === "delete") { expect(set.delete(key)).toBe(asSet.delete(key)); expect(map.delete(key)).toBe(asMap.delete(key)); }
      else if (kind === "clear") { set.clear(); asSet.clear(); map.clear(); asMap.clear(); }
      else if (kind === "read") { expect(set.has(key)).toBe(asSet.has(key)); expect(map.get(key)).toBe(asMap.get(key)); }
      else {
        // Takes keys out and puts others in while it visits, as the owners do.
        const change = (into: { delete(key: K): boolean; add(key: K): unknown }, seen: K[]) => (at: K) => {
          seen.push(at);
          if (seen.length % 3 === 0) into.delete(keyOf((index + seen.length) % 61));
          if (seen.length % 5 === 0 && seen.length < 200) into.add(keyOf((index * 7 + seen.length) % 61));
        };
        const seen: K[] = [], expected: K[] = [];
        set.forEach(change(set, seen));
        asSet.forEach(change(asSet, expected));
        expect(seen).toEqual(expected);
      }
      expect([set.size, map.size]).toEqual([asSet.size, asMap.size]);
    });
    expect([...set]).toEqual([...asSet]);
    const entries: Array<[K, number]> = [];
    map.forEach((value, key) => { entries.push([key, value]); });
    expect(entries).toEqual([...asMap]);
  }), { numRuns: 300 });
}

describe("FrameSet and FrameMap", () => {
  it("hold objects as a Set and a Map do", () => {
    const objects = Array.from({ length: 61 }, (_, index) => ({ index }));
    follows((index) => objects[index]!, () => undefined);
  });
  it("hold names as a Set and a Map do", () => { follows((index) => `name ${index}`, namePlaces); });
  it("hold slot numbers as a Set and a Map do", () => { follows((index) => index, slotPlaces); });

  it("close the holes of keys that come and go without ever being emptied", () => {
    const set = new FrameSet<number>(slotPlaces());
    set.add(0);
    for (let round = 0; round < 10_000; round++) { set.add(1 + (round % 7)); set.delete(1 + (round % 7)); }
    expect((set as unknown as { keys: unknown[] }).keys.length).toBeLessThan(40);
    expect([...set]).toEqual([0]);
  });

  it("let go of names no longer used", () => {
    const places = namePlaces(), map = new FrameMap<string, number>(places);
    for (let round = 0; round < 1000; round++) { map.clear(); map.set("kept", round); map.set(`once ${round}`, round); }
    let known = 0;
    for (let round = 0; round < 1000; round++) if (places.get(`once ${round}`) !== undefined) known += 1;
    expect(known).toBeLessThan(270);
    expect(map.get("kept")).toBe(999);
  });
});
