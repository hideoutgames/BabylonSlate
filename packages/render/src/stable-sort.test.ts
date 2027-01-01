import { createSeededRng } from "@haptic/core";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { expect, it } from "vitest";
import { sortStable } from "./stable-sort";

type Item = { key: number; place: number };
const byKey = (a: Item, b: Item) => a.key - b.key;

it("sorts the first items as Array.sort does, equal ones in their order, and leaves the rest", () => {
  const rng = createSeededRng(3), room: (Item | null)[] = [];
  for (let count = 0; count < 70; count += 1) {
    const items = Array.from({ length: count + 2 }, (_, place): Item => ({ key: Math.floor(rng.nextFloat() * 12), place }));
    const right = [...items.slice(0, count).sort(byKey), ...items.slice(count)];
    sortStable(items, count, byKey, room);
    expect(items).toEqual(right);
  }
  expect(room.every((item) => item === null)).toBe(true);
});

it("allocates nothing once its room has grown", () => {
  const items = Array.from({ length: 40 }, (_, place): Item => ({ key: (place * 7) % 11, place })), list = [...items], room: (Item | null)[] = [];
  expect(allocatedBytesPerCall(() => {
    for (let index = 0; index < items.length; index += 1) list[index] = items[index]!;
    sortStable(list, list.length, byKey, room);
  })).toBeLessThan(8);
}, 30_000);
