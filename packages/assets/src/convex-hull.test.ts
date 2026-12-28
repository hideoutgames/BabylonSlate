import { describe, expect, it } from "vitest";
import {
  convexHull3d,
  convexHullMesh,
  GENERATED_COLLISION_MAX_POINTS,
} from "./convex-hull";

function cubeCorners(): Array<{ x: number; y: number; z: number }> {
  const h = 0.5;
  return [
    { x: -h, y: -h, z: -h },
    { x: h, y: -h, z: -h },
    { x: h, y: h, z: -h },
    { x: -h, y: h, z: -h },
    { x: -h, y: -h, z: h },
    { x: h, y: -h, z: h },
    { x: h, y: h, z: h },
    { x: -h, y: h, z: h },
  ];
}

describe("convexHull3d", () => {
  it("exports closed outward triangle geometry for collision queries", () => {
    const { vertices, indices } = convexHullMesh([
      ...cubeCorners(),
      { x: 0, y: 0, z: 0 },
    ]);
    let volume = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = vertices[indices[i]!]!;
      const b = vertices[indices[i + 1]!]!;
      const c = vertices[indices[i + 2]!]!;
      volume +=
        (a.x * (b.y * c.z - b.z * c.y) +
          a.y * (b.z * c.x - b.x * c.z) +
          a.z * (b.x * c.y - b.y * c.x)) /
        6;
    }
    expect(volume).toBeCloseTo(1);
    expect(convexHullMesh([{ x: 0, y: 0, z: 0 }]).indices).toEqual([]);
  });
  it("keeps the eight cube corners and drops interior points", () => {
    // Corners nudged 5e-8, across a dedupe grid cell edge, are the same points.
    const nudged = cubeCorners().map((corner) => ({ ...corner, x: corner.x - 5e-8 }));
    expect(convexHullMesh([...cubeCorners(), ...nudged]).vertices).toHaveLength(8);
    const hull = convexHull3d([
      ...cubeCorners(),
      { x: 0, y: 0, z: 0 },
      { x: 0.1, y: 0.1, z: 0.1 },
    ]);
    expect(hull).toHaveLength(8);
    for (const corner of cubeCorners()) {
      expect(
        hull.some(
          (point) =>
            Math.abs(point.x - corner.x) < 1e-6 &&
            Math.abs(point.y - corner.y) < 1e-6 &&
            Math.abs(point.z - corner.z) < 1e-6,
        ),
      ).toBe(true);
    }
  });

  it("returns an empty hull for collinear or coplanar clouds", () => {
    expect(
      convexHull3d([
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 2, y: 0, z: 0 },
      ]),
    ).toEqual([]);
    expect(
      convexHull3d([
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 1, y: 1, z: 0 },
      ]),
    ).toEqual([]);
  });

  it("caps hull vertices at the generated-collision budget", () => {
    const cloud: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < 40; i++) {
      const theta = (i / 40) * Math.PI * 2;
      for (let j = 0; j < 8; j++) {
        const phi = (j / 7) * Math.PI;
        cloud.push({
          x: Math.sin(phi) * Math.cos(theta),
          y: Math.cos(phi),
          z: Math.sin(phi) * Math.sin(theta),
        });
      }
    }
    expect(convexHull3d(cloud).length).toBeLessThanOrEqual(
      GENERATED_COLLISION_MAX_POINTS,
    );
  });
});

describe("near-duplicate points", () => {
  it("keeps the first of the points closer than 1e-7 and every point farther apart, wherever they lie", () => {
    // Offsets that put a pair on both sides of any grid border, on either side of zero.
    for (const at of [0, 1, -1, 8e-7, -8e-7, 123.4567, -98765.4321]) {
      const near = { x: at + 4e-8, y: 0, z: -4e-8 };
      const apart = { x: at + 4e-7, y: 0, z: 0 };
      expect(convexHullMesh([{ x: at, y: 0, z: 0 }, near, apart, { x: at, y: 0, z: 0 }, { x: NaN, y: 0, z: 0 }]).vertices)
        .toEqual([{ x: at, y: 0, z: 0 }, apart]);
    }
  });

  it("gives a model under a millimetre across the hull of the same model at a metre", () => {
    // Rings of a ball. Its faces are small enough at this size to have fallen below what counts as an area.
    const ball = (radius: number) => Array.from({ length: 12 * 24 }, (_, i) => {
      const across = ((i % 24) / 24) * Math.PI * 2, up = ((Math.floor(i / 24) + 0.5) / 12 - 0.5) * Math.PI;
      return { x: Math.cos(across) * Math.cos(up) * radius, y: Math.sin(up) * radius, z: Math.sin(across) * Math.cos(up) * radius };
    });
    const volume = (radius: number) => {
      const { vertices, indices } = convexHullMesh(ball(radius));
      let total = 0;
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = indices.slice(i, i + 3).map((index) => vertices[index]!) as [typeof vertices[0], typeof vertices[0], typeof vertices[0]];
        total += (a.x * (b.y * c.z - b.z * c.y) + a.y * (b.z * c.x - b.x * c.z) + a.z * (b.x * c.y - b.y * c.x)) / 6;
      }
      return { faces: indices.length / 3, volume: total / radius ** 3 };
    };
    const large = volume(100), small = volume(0.03);
    // A ball holds 4/3 π of its radius cubed; the rings cut a little off.
    expect(large.volume).toBeGreaterThan(4);
    expect(large.volume).toBeLessThan(4.19);
    expect(small.volume).toBeCloseTo(large.volume, 3);
    // A closed hull of all 288 points: two faces for each, less four.
    expect([small.faces, large.faces]).toEqual([572, 572]);
  });
});
