/** A triangle's corners (a, b, c). */
export interface BoxTestTriangle {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
}

/**
 * Whether `triangle` touches the axis-aligned box of half-size `half` about the centre (separating-axis test). Touching
 * counts, by up to `tolerance` along each tested axis, which is not of length 1: 0 is exact but for rounding.
 *
 * `half` is one number for a cube, or a number per axis. The two add up a box's reach in another order, so a cube given
 * per axis can answer differently for a triangle that only just touches: a bake keeps the form it was written with.
 */
export function triangleTouchesBox(
  centerX: number,
  centerY: number,
  centerZ: number,
  half: number | readonly [number, number, number],
  triangle: BoxTestTriangle,
  tolerance: number,
): boolean {
  const v0x = triangle.ax - centerX, v0y = triangle.ay - centerY, v0z = triangle.az - centerZ;
  const v1x = triangle.bx - centerX, v1y = triangle.by - centerY, v1z = triangle.bz - centerZ;
  const v2x = triangle.cx - centerX, v2y = triangle.cy - centerY, v2z = triangle.cz - centerZ;
  const separated = (ax: number, ay: number, az: number): boolean => {
    const p0 = v0x * ax + v0y * ay + v0z * az;
    const p1 = v1x * ax + v1y * ay + v1z * az;
    const p2 = v2x * ax + v2y * ay + v2z * az;
    const radius = typeof half === "number"
      ? half * (Math.abs(ax) + Math.abs(ay) + Math.abs(az))
      : half[0] * Math.abs(ax) + half[1] * Math.abs(ay) + half[2] * Math.abs(az);
    return Math.min(p0, p1, p2) > radius + tolerance || Math.max(p0, p1, p2) < -radius - tolerance;
  };
  // The box's face normals.
  if (separated(1, 0, 0) || separated(0, 1, 0) || separated(0, 0, 1)) return false;
  // Each triangle edge crossed with each box axis.
  const edges: Array<[number, number, number]> = [
    [v1x - v0x, v1y - v0y, v1z - v0z],
    [v2x - v1x, v2y - v1y, v2z - v1z],
    [v0x - v2x, v0y - v2y, v0z - v2z],
  ];
  for (const [ex, ey, ez] of edges) {
    if (separated(0, -ez, ey) || separated(ez, 0, -ex) || separated(-ey, ex, 0)) return false;
  }
  // The triangle's plane.
  const [e0x, e0y, e0z] = edges[0]!;
  const [e1x, e1y, e1z] = edges[1]!;
  return !separated(e0y * e1z - e0z * e1y, e0z * e1x - e0x * e1z, e0x * e1y - e0y * e1x);
}
