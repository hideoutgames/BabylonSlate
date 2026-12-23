import { expect, it } from "vitest";
import { PlacedBodies, type Placed } from "./placed-bodies";

/** Numbers from 0 to 1 that repeat for a seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

it.each([1, 2, 3])("finds the same bodies in the same order whether it looks at each or orders them (seed %i)", (seed) => {
  const next = random(seed);
  const place = () => ({ x: Math.round(next() * 40) * 50, y: next() * 400, z: next() * 2000 });
  const bodies: Placed<number>[] = Array.from({ length: 400 }, (_, record) => ({
    record, position: place(), reach: next() < 0.02 ? 900 : next() * 120,
  }));
  const each = new PlacedBodies(bodies, 1), ordered = new PlacedBodies(bodies, 400);
  let found = 0;
  for (let i = 0; i < 200; i++) {
    const at = place(), reach = next() * 200;
    const expected: number[] = [], actual: number[] = [];
    each.forEachNear(at, reach, (record) => expected.push(record));
    ordered.forEachNear(at, reach, (record) => actual.push(record));
    expect(actual).toEqual(expected);
    found += expected.length;
  }
  expect(found).toBeGreaterThan(200);
});

it("looks only at the neighbours along X of many bodies", () => {
  let looked = 0;
  const bodies: Placed<number>[] = Array.from({ length: 1000 }, (_, record) => ({
    record, reach: 50, position: { x: record * 200, get y() { looked++; return 0; }, z: 0 },
  }));
  const placed = new PlacedBodies(bodies, 1000);
  const found: number[] = [];
  placed.forEachNear({ x: 100_000, y: 0, z: 0 }, 200, (record) => found.push(record));
  expect(found).toEqual([499, 500, 501]);
  expect(looked).toBeLessThan(10);
});

it("finds bodies by their distance, not by the box around it", () => {
  const at = (x: number, z: number, record: string) => ({ record, position: { x, y: 0, z }, reach: 50 });
  const found: string[] = [];
  new PlacedBodies([at(100, 0, "touching"), at(80, 80, "past the corner")], 1)
    .forEachNear({ x: 0, y: 0, z: 0 }, 50, (record) => found.push(record));
  expect(found).toEqual(["touching"]);
});
