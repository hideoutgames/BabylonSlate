import { createSeededRng } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { triangleTouchesBox, type BoxTestTriangle } from "./triangle-box";

/** The occluder bake's own test, before the two shared one. */
function occluderBefore(a: number[], b: number[], c: number[], centre: number[], half: number): boolean {
  const v0 = [a[0]! - centre[0]!, a[1]! - centre[1]!, a[2]! - centre[2]!];
  const v1 = [b[0]! - centre[0]!, b[1]! - centre[1]!, b[2]! - centre[2]!];
  const v2 = [c[0]! - centre[0]!, c[1]! - centre[1]!, c[2]! - centre[2]!];
  const sub = (p: number[], q: number[]) => [p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!];
  const dot = (p: number[], q: number[]) => p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
  const separates = (axis: number[]) => {
    const p0 = dot(axis, v0), p1 = dot(axis, v1), p2 = dot(axis, v2);
    const radius = half * (Math.abs(axis[0]!) + Math.abs(axis[1]!) + Math.abs(axis[2]!));
    return Math.min(p0, p1, p2) > radius || Math.max(p0, p1, p2) < -radius;
  };
  const edges = [sub(v1, v0), sub(v2, v1), sub(v0, v2)];
  for (const edge of edges)
    for (let axis = 0; axis < 3; axis++) {
      const separating = [0, 0, 0];
      separating[(axis + 1) % 3] = -edge[(axis + 2) % 3]!;
      separating[(axis + 2) % 3] = edge[(axis + 1) % 3]!;
      if (separates(separating)) return false;
    }
  for (let axis = 0; axis < 3; axis++)
    if (Math.min(v0[axis]!, v1[axis]!, v2[axis]!) > half || Math.max(v0[axis]!, v1[axis]!, v2[axis]!) < -half) return false;
  const [p, q] = [edges[0]!, edges[1]!];
  return !separates([p[1]! * q[2]! - p[2]! * q[1]!, p[2]! * q[0]! - p[0]! * q[2]!, p[0]! * q[1]! - p[1]! * q[0]!]);
}

/** The reverb bake's own test, before the two shared one. */
function reverbBefore(centre: number[], halfX: number, halfY: number, halfZ: number, t: BoxTestTriangle): boolean {
  const eps = 1e-9;
  const v0x = t.ax - centre[0]!, v0y = t.ay - centre[1]!, v0z = t.az - centre[2]!;
  const v1x = t.bx - centre[0]!, v1y = t.by - centre[1]!, v1z = t.bz - centre[2]!;
  const v2x = t.cx - centre[0]!, v2y = t.cy - centre[1]!, v2z = t.cz - centre[2]!;
  const separated = (ax: number, ay: number, az: number): boolean => {
    const p0 = v0x * ax + v0y * ay + v0z * az, p1 = v1x * ax + v1y * ay + v1z * az, p2 = v2x * ax + v2y * ay + v2z * az;
    const radius = halfX * Math.abs(ax) + halfY * Math.abs(ay) + halfZ * Math.abs(az);
    return Math.min(p0, p1, p2) > radius + eps || Math.max(p0, p1, p2) < -radius - eps;
  };
  if (separated(1, 0, 0) || separated(0, 1, 0) || separated(0, 0, 1)) return false;
  const edges: Array<[number, number, number]> = [[v1x - v0x, v1y - v0y, v1z - v0z], [v2x - v1x, v2y - v1y, v2z - v1z], [v0x - v2x, v0y - v2y, v0z - v2z]];
  for (const [ex, ey, ez] of edges) if (separated(0, -ez, ey) || separated(ez, 0, -ex) || separated(-ey, ex, 0)) return false;
  const [e0x, e0y, e0z] = edges[0]!, [e1x, e1y, e1z] = edges[1]!;
  return !separated(e0y * e1z - e0z * e1y, e0z * e1x - e0x * e1z, e0x * e1y - e0y * e1x);
}

const triangle = (a: number[], b: number[], c: number[]): BoxTestTriangle =>
  ({ ax: a[0]!, ay: a[1]!, az: a[2]!, bx: b[0]!, by: b[1]!, bz: b[2]!, cx: c[0]!, cy: c[1]!, cz: c[2]! });

describe("triangle and box", () => {
  it("tells a touch short of the box by less than the tolerance, which only the reverb bake has", () => {
    // A face square to X, a ten-billionth past the box.
    const near = triangle([1 + 1e-10, -1, -1], [1 + 1e-10, 1, -1], [1 + 1e-10, 0, 1]);
    expect(triangleTouchesBox(0, 0, 0, 1, near, 0)).toBe(false);
    expect(triangleTouchesBox(0, 0, 0, 1, near, 1e-9)).toBe(true);
    expect(occluderBefore([near.ax, near.ay, near.az], [near.bx, near.by, near.bz], [near.cx, near.cy, near.cz], [0, 0, 0], 1)).toBe(false);
    expect(reverbBefore([0, 0, 0], 1, 1, 1, near)).toBe(true);
  });

  it("answers as each bake's own test did, on random triangles and on ones that only just touch", () => {
    const random = createSeededRng(6);
    const between = (low: number, high: number) => low + random.nextFloat() * (high - low);
    let touching = 0, sumsDiffer = 0;
    for (let index = 0; index < 40_000; index += 1) {
      const half = between(0.05, 3), centre = [between(-9, 9), between(-9, 9), between(-9, 9)];
      // Every other triangle has its corners on the box's own planes, or on lines through its edges, where rounding decides.
      const grid = index % 2 === 0;
      const corner = () => centre.map((value) => grid ? value + Math.round(between(-3, 3)) * half : value + between(-3, 3) * half);
      const a = corner(), b = corner(), c = corner(), t = triangle(a, b, c);
      const expected = occluderBefore(a, b, c, centre, half);
      if (expected) touching += 1;
      if (triangleTouchesBox(centre[0]!, centre[1]!, centre[2]!, half, t, 0) !== expected) throw new Error(`the occluder bake's answer changed at ${index}`);
      if (triangleTouchesBox(centre[0]!, centre[1]!, centre[2]!, [half, half, half], t, 0) !== expected) sumsDiffer += 1;
      const halves = [half, between(0.05, 3), between(0.05, 3)] as const;
      if (triangleTouchesBox(centre[0]!, centre[1]!, centre[2]!, halves, t, 1e-9) !== reverbBefore(centre, ...halves, t)) throw new Error(`the reverb bake's answer changed at ${index}`);
    }
    expect(touching).toBeGreaterThan(10_000);
    // Why a cube keeps a form of its own: the per-axis sum rounds otherwise, and some of these triangles turn on it.
    expect(sumsDiffer).toBeGreaterThan(0);
  });
});
