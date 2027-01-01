import type { Vec3 } from "./types";

/** Writes `rotation⁻¹ · (point − origin)` into `out`: a point in a frame given by its pose. */
export function inverseTransformPoint(
  out: Vec3,
  px: number,
  py: number,
  pz: number,
  origin: Readonly<Vec3> | undefined,
  rotation: Readonly<Vec3 & { w: number }> | null | undefined,
): Vec3 {
  const x = px - (origin?.x ?? 0), y = py - (origin?.y ?? 0), z = pz - (origin?.z ?? 0);
  if (!rotation || (rotation.x === 0 && rotation.y === 0 && rotation.z === 0)) {
    out.x = x;
    out.y = y;
    out.z = z;
    return out;
  }
  // The conjugate rotates by the inverse of a unit quaternion.
  const qx = -rotation.x, qy = -rotation.y, qz = -rotation.z, qw = rotation.w;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out.x = x + qw * tx + (qy * tz - qz * ty);
  out.y = y + qw * ty + (qz * tx - qx * tz);
  out.z = z + qw * tz + (qx * ty - qy * tx);
  return out;
}
