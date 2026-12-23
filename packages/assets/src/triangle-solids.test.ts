import { describe, expect, it } from "vitest";
import { boxFaces, type FixtureFace } from "./test-support/collision-gltf";
import { separateSolids, sturdyTriangles, weldTriangles, type TriangleSurface } from "./triangle-solids";

/** Faces as a file holds them: each with points of its own, split into triangles from its first corner. */
function surface(...faces: FixtureFace[]): TriangleSurface {
  const positions = faces.flat(2), indices: number[] = [];
  let first = 0;
  for (const face of faces) {
    for (let i = 2; i < face.length; i++) indices.push(first, first + i - 1, first + i);
    first += face.length;
  }
  return weldTriangles({ positions, indices });
}

/** Each solid as "smallest corner to largest corner, triangles". */
function extents(solids: TriangleSurface[]): string[] {
  return solids.map(({ points, indices }) => {
    const reach = (pick: (...values: number[]) => number) =>
      (["x", "y", "z"] as const).map((axis) => pick(...points.map((point) => point[axis]))).join(" ");
    return `${reach(Math.min)} to ${reach(Math.max)}, ${indices.length / 3}`;
  });
}

describe("weldTriangles", () => {
  it("shares the points of faces that meet", () => {
    const box = surface(...boxFaces([0, 0, 0], [1, 1, 1]));
    expect(box.points).toHaveLength(8);
    expect(box.indices).toHaveLength(36);
  });

  it("leaves out triangles without three places, and those that name a point the file does not have", () => {
    const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, NaN, 0, 0];
    expect(weldTriangles({ positions, indices: [0, 1, 2, 0, 1, 3, 0, 1, 9, 0, 1, 4] })).toEqual({
      points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }],
      indices: [0, 1, 2],
    });
  });
});

describe("separateSolids", () => {
  it("keeps solids apart that touch with a whole side, a part of one, an edge or a corner", () => {
    const solids = separateSolids(surface(
      ...boxFaces([0, 0, 0], [1, 1, 1]),
      ...boxFaces([1, 0, 0], [2, 1, 1]),
      ...boxFaces([0, 1, 0], [2, 2, 1]),
      ...boxFaces([2, 2, 0], [3, 3, 1]),
      ...boxFaces([3, 3, 1], [4, 4, 2]),
    ));
    expect(extents(solids)).toEqual([
      "0 0 0 to 1 1 1, 12", "1 0 0 to 2 1 1, 12", "0 1 0 to 2 2 1, 12", "2 2 0 to 3 3 1, 12", "3 3 1 to 4 4 2, 12",
    ]);
  });

  it("keeps solids apart that fill the space around a shared edge, in any order of their faces", () => {
    const boxes = [0, 1, 2].flatMap((x) => [0, 1, 2].flatMap((y) => [0, 1, 2].map((z) => boxFaces([x, y, z], [x + 1, y + 1, z + 1]))));
    // One face of every box in turn, so that no box is written in one piece.
    const mixed = Array.from({ length: 6 }, (_, side) => boxes.map((faces) => faces[(side * 5) % 6]!)).flat();
    const solids = separateSolids(surface(...mixed));
    expect(solids).toHaveLength(27);
    expect(solids.every(({ points, indices }) => points.length === 8 && indices.length === 36)).toBe(true);
    // The middle box shares every one of its edges with seven triangle pairs of others.
    expect(extents(solids)).toContain("1 1 1 to 2 2 2, 12");
  });

  it("keeps solids apart that lie inside each other and share edges", () => {
    const wedge: FixtureFace[] = [
      [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
      [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
      [[1, 0, 0], [0, 1, 0], [0, 1, 1], [1, 0, 1]],
      [[0, 0, 1], [1, 0, 1], [0, 1, 1]],
      [[0, 0, 0], [0, 1, 0], [1, 0, 0]],
    ];
    const box = boxFaces([0, 0, 0], [1, 1, 1]);
    expect(extents(separateSolids(surface(...box, ...wedge)))).toEqual(["0 0 0 to 1 1 1, 12", "0 0 0 to 1 1 1, 8"]);
    expect(extents(separateSolids(surface(...box, ...box)))).toEqual(["0 0 0 to 1 1 1, 12", "0 0 0 to 1 1 1, 12"]);
  });

  it("holds a piece with a hole together by its points, and a closed solid it touches apart", () => {
    const [front, back, right, left, , bottom] = boxFaces([0, 0, 0], [1, 1, 1]) as [FixtureFace, FixtureFace, FixtureFace, FixtureFace, FixtureFace, FixtureFace];
    const flap: FixtureFace = [[0, 1, 1], [-1, 2, 1], [-1, 2, 2]];
    const solids = separateSolids(surface(front, back, right, left, bottom, flap, ...boxFaces([1, 0, 0], [2, 1, 1])));
    expect(extents(solids)).toEqual(["-1 0 0 to 1 2 2, 11", "1 0 0 to 2 1 1, 12"]);
  });
});

it("drops the triangles that single precision would flatten, with the points only they use", () => {
  const sliver: FixtureFace = [[0, 0, 0], [50, 1e-7, 0], [100, 0, 0]];
  const flat: FixtureFace = [[0, 0, 0], [50, 0, 0], [100, 0, 0]];
  const speck: FixtureFace = [[0, 0, 0], [1e-6, 0, 0], [0, 1e-6, 0]];
  const thin: FixtureFace = [[0, 0, 0], [100, 0, 0], [0, 0.01, 0]];
  expect(sturdyTriangles(surface(sliver, flat, speck, thin))).toEqual({
    points: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, { x: 0, y: 0.01, z: 0 }],
    indices: [0, 1, 2],
  });
});
