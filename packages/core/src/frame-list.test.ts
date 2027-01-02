import { expect, it } from "vitest";
import { FrameList } from "./frame-list";

it("keeps its room when it is emptied and holds nothing that left", () => {
  const list = new FrameList<object>(), a = {}, b = {}, c = {};
  for (const item of [a, b, c]) list.push(item);
  const { items } = list;
  list.clear();
  expect(list.length).toBe(0);
  expect(items).toEqual([undefined, undefined, undefined]);
  list.push(b);
  expect(list.items).toBe(items);
  expect(items[0]).toBe(b);
  expect(list.length).toBe(1);
});

it("is an array of its own length when asked for one", () => {
  const list = new FrameList<number>();
  for (const item of [1, 2, 3]) list.push(item);
  list.clear();
  list.push(4);
  expect(list.array()).toEqual([4]);
  list.push(5);
  expect(list.array()).toEqual([4, 5]);
});
