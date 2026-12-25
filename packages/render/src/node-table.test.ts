import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { NodeTable } from "./node-table";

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
