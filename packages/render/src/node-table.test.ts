import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { FrameMap, NodeTable } from "./node-table";

describe("NodeTable", () => {
  it("keeps a value for each node across pages of ids, and none for the others", () => {
    const scene = new Scene(new NullEngine());
    const at = (id: number) => { const node = new TransformNode(`node ${id}`, scene); node.uniqueId = id; return node; };
    const table = new NodeTable<string>();
    const near = at(3), edge = at(1023), next = at(1024), far = at(5_000_000), before = at(2_000_000);
    expect(table.get(far)).toBeUndefined();
    table.set(before, undefined);
    table.set(far, "far");
    // In a page passed over on the way to a further one.
    table.set(before, "before");
    table.set(near, "near");
    table.set(edge, "edge");
    expect([near, edge, next, before, far].map((node) => table.get(node))).toEqual(["near", "edge", undefined, "before", "far"]);
    table.set(edge, undefined);
    expect([near, edge].map((node) => table.get(node))).toEqual(["near", undefined]);
    table.clear();
    expect([near, before, far].map((node) => table.get(node))).toEqual([undefined, undefined, undefined]);
    scene.dispose();
  });
});

describe("FrameMap", () => {
  const node = (uniqueId: number) => ({ uniqueId });

  it("answers as a Map filled, changed and emptied the same way does", () => {
    const keys = Array.from({ length: 40 }, (_, index) => node(index * 700));
    const frame = new FrameMap<{ uniqueId: number }, number>(), map = new Map<{ uniqueId: number }, number>();
    let seed = 7;
    const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    for (let step = 0; step < 5000; step++) {
      const key = keys[next(keys.length)]!, kind = next(20);
      if (kind === 0) { frame.clear(); map.clear(); }
      else if (kind < 5) expect(frame.delete(key)).toBe(map.delete(key));
      else { frame.set(key, step); map.set(key, step); }
      const seen = new Map<{ uniqueId: number }, number>();
      frame.forEach((value, at) => seen.set(at, value));
      expect(seen).toEqual(map);
      expect(frame.size).toBe(map.size);
      for (const at of keys) expect([frame.has(at), frame.get(at)]).toEqual([map.has(at), map.get(at)]);
    }
  });

  it("visits keys in the order they came, and one that a visit adds", () => {
    const [a, b, c] = [node(3), node(1), node(2)];
    const frame = new FrameMap<{ uniqueId: number }, string>();
    frame.set(a, "a");
    frame.set(b, "b");
    frame.set(a, "again");
    const seen: string[] = [];
    frame.forEach((value) => { seen.push(value); if (value === "b") frame.set(c, "c"); });
    expect(seen).toEqual(["again", "b", "c"]);
  });

  it("holds nothing of the key that had an id before", () => {
    const frame = new FrameMap<{ uniqueId: number }, number>(), old = node(5), successor = node(5);
    frame.set(old, 1);
    expect(frame.has(successor)).toBe(false);
    frame.set(successor, 2);
    expect(frame.get(successor)).toBe(2);
  });
});
