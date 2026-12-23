import { expect, it } from "vitest";
import { boxMesh, joinedMesh, type FixtureMesh } from "./test-support/collision-glb";
import { separateSolids } from "./triangle-solids";

type Point = [number, number, number];
const box = ([x, y, z]: Point, [toX, toY, toZ]: Point) =>
  boxMesh([(toX - x) / 2, (toY - y) / 2, (toZ - z) / 2], [(x + toX) / 2, (y + toY) / 2, (z + toZ) / 2]);

/** Each solid as "smallest corner to largest corner, triangles". */
function extents(...meshes: FixtureMesh[]): string[] {
  return separateSolids(joinedMesh(...meshes)).map(({ points, indices }) => {
    const reach = (pick: (...values: number[]) => number) =>
      (["x", "y", "z"] as const).map((axis) => pick(...points.map((point) => point[axis]))).join(" ");
    return `${reach(Math.min)} to ${reach(Math.max)}, ${indices.length / 3}`;
  });
}

it("joins the triangles of a box, which share no vertices, at its 8 corners", () => {
  const [solid, ...others] = separateSolids(joinedMesh(box([0, 0, 0], [1, 1, 1])));
  expect(others).toEqual([]);
  expect(solid!.points).toHaveLength(8);
  expect(solid!.indices).toHaveLength(36);
});

it("leaves out triangles without three places, and those that name a vertex the mesh does not have", () => {
  const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, NaN, 0, 0];
  expect(separateSolids({ positions, indices: [0, 1, 2, 0, 1, 3, 0, 1, 9, 0, 1, 4] })).toEqual([
    { points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }], indices: [0, 1, 2] },
  ]);
});

it("keeps solids apart that touch with a whole side, a part of one, an edge or a corner", () => {
  expect(extents(
    box([0, 0, 0], [1, 1, 1]),
    box([1, 0, 0], [2, 1, 1]),
    box([0, 1, 0], [2, 2, 1]),
    box([2, 2, 0], [3, 3, 1]),
    box([3, 3, 1], [4, 4, 2]),
  )).toEqual(["0 0 0 to 1 1 1, 12", "1 0 0 to 2 1 1, 12", "0 1 0 to 2 2 1, 12", "2 2 0 to 3 3 1, 12", "3 3 1 to 4 4 2, 12"]);
});

it("keeps solids apart that fill the space around a shared edge, in any order of their triangles", () => {
  const boxes = [0, 1, 2].flatMap((x) => [0, 1, 2].flatMap((y) => [0, 1, 2].map((z) => box([x, y, z], [x + 1, y + 1, z + 1]))));
  // One triangle of every box in turn, so that no box is written in one piece.
  const mixed = Array.from({ length: 12 }, (_, turn) => (turn * 5) % 12)
    .flatMap((triangle) => boxes.map(({ positions, indices }) => ({ positions, indices: indices.slice(triangle * 3, triangle * 3 + 3) })));
  const solids = extents(...mixed);
  expect(solids).toHaveLength(27);
  expect(solids.every((solid) => solid.endsWith(", 12"))).toBe(true);
  // The middle box shares every one of its edges with three others.
  expect(solids).toContain("1 1 1 to 2 2 2, 12");
});

it("keeps solids apart that lie inside each other and share edges", () => {
  const cube = box([0, 0, 0], [1, 1, 1]);
  const wedge: FixtureMesh = {
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1],
    indices: [0, 2, 1, 3, 4, 5, 0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 2, 0, 3, 2, 3, 5],
  };
  expect(extents(cube, wedge)).toEqual(["0 0 0 to 1 1 1, 12", "0 0 0 to 1 1 1, 8"]);
  expect(extents(cube, cube)).toEqual(["0 0 0 to 1 1 1, 12", "0 0 0 to 1 1 1, 12"]);
});

it("holds a piece with a hole together by its points, and a closed solid it touches apart", () => {
  const { positions, indices } = box([0, 0, 0], [1, 1, 1]);
  // Its fifth side is the top.
  const topless = { positions, indices: [...indices.slice(0, 24), ...indices.slice(30)] };
  const flap = { positions: [0, 1, 1, -1, 2, 1, -1, 2, 2], indices: [0, 1, 2] };
  expect(extents(topless, flap, box([1, 0, 0], [2, 1, 1]))).toEqual(["-1 0 0 to 1 2 2, 11", "1 0 0 to 2 1 1, 12"]);
});
