import { afterEach, expect, it, vi } from "vitest";
import { ObjectMarks, ObjectTable } from "./object-table";

afterEach(() => { vi.restoreAllMocks(); });

it("answers as a WeakMap does, each table for itself", () => {
  const first = new ObjectTable<object, number | null>(), second = new ObjectTable<object, string>();
  const mesh = {}, other = {};
  expect([first.get(mesh), first.has(mesh), first.delete(mesh)]).toEqual([undefined, false, false]);
  second.set(mesh, "second");
  expect([first.has(mesh), second.get(mesh), second.has(other)]).toEqual([false, "second", false]);
  // No value and a value of nothing are told apart.
  first.set(mesh, null).set(other, 0);
  expect([first.get(mesh), first.has(mesh), first.get(other), first.has(other)]).toEqual([null, true, 0, true]);
  expect([first.delete(mesh), first.has(mesh), first.get(mesh), first.delete(mesh)]).toEqual([true, false, undefined, false]);
  expect([second.get(mesh), first.get(other)]).toEqual(["second", 0]);
  first.set(mesh, 7);
  expect(first.get(mesh)).toBe(7);
});

it("marks as a WeakSet does", () => {
  const marks = new ObjectMarks<object>(), others = new ObjectMarks<object>(), mesh = {};
  expect([marks.has(mesh), marks.delete(mesh)]).toEqual([false, false]);
  expect(marks.add(mesh).add(mesh).has(mesh)).toBe(true);
  expect(others.has(mesh)).toBe(false);
  expect([marks.delete(mesh), marks.has(mesh)]).toEqual([true, false]);
});

it("makes an object one weak entry however many tables know it, and shows nothing on it", () => {
  const entries = vi.spyOn(WeakMap.prototype, "set"), marked = vi.spyOn(WeakSet.prototype, "add");
  const mesh = Object.freeze({ name: "mesh" });
  for (let table = 0; table < 12; table++) {
    new ObjectTable<object, number>().set(mesh, table);
    new ObjectMarks<object>().add(mesh);
  }
  expect(entries).toHaveBeenCalledTimes(1);
  expect(marked).not.toHaveBeenCalled();
  expect(Reflect.ownKeys(mesh)).toEqual(["name"]);
});
