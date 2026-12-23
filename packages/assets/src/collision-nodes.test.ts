import { expect, it } from "vitest";
import { cookCollisionNodes } from "./collision-nodes";
import type { GltfCollisionKind, GltfCollisionNode } from "./glb-geometry";
import { archFaces, boxFaces, type FixtureFace } from "./test-support/collision-gltf";

function node(kind: GltfCollisionKind, faces: FixtureFace[], name = "Shape"): GltfCollisionNode {
  const indices: number[] = [];
  let first = 0;
  for (const face of faces) {
    for (let i = 2; i < face.length; i++) indices.push(first, first + i - 1, first + i);
    first += face.length;
  }
  return { name, kind, triangles: { positions: faces.flat(2), indices } };
}

/** The name, the kind and the number of corners of each collider. */
const summary = (...nodes: GltfCollisionNode[]) =>
  cookCollisionNodes(nodes).map(({ name, kind, points }) => `${name}: ${kind}, ${points!.length}`);

/** An upright prism around a regular polygon of radius 1. */
function prism(sides: number): FixtureFace[] {
  const at = (i: number, y: number): FixtureFace[number] => [Math.cos((i / sides) * 2 * Math.PI), y, -Math.sin((i / sides) * 2 * Math.PI)];
  const ring = Array.from({ length: sides }, (_, i) => i);
  return [ring.map((i) => at(i, 2)), ring.map((i) => at(-i, 0)), ...ring.map((i) => [at(i, 0), at(i + 1, 0), at(i + 1, 2), at(i, 2)])];
}

it("names a node's only shape after it, and tells the parts of several apart where nodes are numbered too", () => {
  const apart = [...boxFaces([0, 0, 0], [1, 1, 1]), ...boxFaces([3, 0, 0], [4, 1, 1])];
  expect(summary(node("convex", apart, "Collision"), node("convex", boxFaces([0, 0, 0], [1, 1, 1]), "Collision 2"), node("mesh", apart, "Collision 2"))).toEqual([
    "Collision Part 1: generated, 8", "Collision Part 2: generated, 8", "Collision 2: generated, 8", "Collision 2 2: mesh, 16",
  ]);
});

it("keeps every corner of a finely made shape, where a hull made around a whole model is thinned out to 64", () => {
  expect(summary(node("convex", prism(48)))).toEqual(["Shape: generated, 96"]);
});

it("does not fill a dent that a convex node has after all, but takes a slightly bent side for none", () => {
  expect(summary(node("convex", archFaces(0)))).toEqual(["Shape: mesh, 16"]);
  // One top corner sinks by a hundredth of the box: too little to matter, and its side is two triangles that fold in.
  const bent = (depth: number) => boxFaces([0, 0, 0], [1, 1, 1])
    .map((face) => face.map(([x, y, z]): FixtureFace[number] => [x, x === 0 && y === 1 && z === 1 ? 1 - depth : y, z]));
  expect(summary(node("convex", bent(0.01)))).toEqual(["Shape: generated, 8"]);
  expect(summary(node("convex", bent(0.4)))).toEqual(["Shape: mesh, 8"]);
});

it("keeps a flat piece as a surface, but not two triangles back to back that a solid is left with", () => {
  const front: FixtureFace = [[5, 0, 0], [6, 0, 0], [6, 1, 0], [5, 1, 0]];
  const plate = [front, [...front].reverse()];
  expect(summary(node("convex", plate))).toEqual(["Shape: mesh, 4"]);
  const sliver: FixtureFace = [[0, 1, 0], [1, 1, 0.01], [0.9, 1, 0]];
  const box = boxFaces([0, 0, 0], [1, 1, 1]);
  expect(summary(node("convex", [...box, sliver, [...sliver].reverse()]))).toEqual(["Shape: generated, 8"]);
  expect(summary(node("convex", [...box, ...plate]))).toEqual(["Shape Part 1: generated, 8", "Shape Part 2: mesh, 4"]);
});

it("makes nothing of a node without a single triangle that has an area", () => {
  const line: FixtureFace = [[0, 0, 0], [1, 0, 0], [2, 0, 0]];
  expect(summary(node("convex", [line]), node("mesh", [line]))).toEqual([]);
});
