import type { QuaternionTuple } from "./euler";
import type { Quat, Vec3 } from "./math-rng";

/**
 * Quaternion arithmetic on the numbers as they are, written into a given object: nothing is defaulted, all zeros are not
 * read as the identity, and no length is made 1 first, as `quatRotateVector` and the other functions of `euler.ts` do for
 * a script's values. Poses are composed with these, so a change of the order of a sum changes a pose's last bits.
 *
 * The two rotations agree for a quaternion of length 1 but for rounding, and for no other: a caller keeps the one it has.
 */

/** `a × b` into `out`, which may be either input. */
export function multiplyQuatsRawInto(a: Readonly<Quat>, b: Readonly<Quat>, out: Quat): Quat {
  const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y;
  const y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x;
  const z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w;
  const w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  out.x = x;
  out.y = y;
  out.z = z;
  out.w = w;
  return out;
}

/** `a × b` as a new object. */
export function multiplyQuatsRaw(a: Readonly<Quat>, b: Readonly<Quat>): Quat {
  return multiplyQuatsRawInto(a, b, { x: 0, y: 0, z: 0, w: 1 });
}

/** `multiplyQuatsRawInto` for `[x, y, z, w]` tuples, as a new tuple and no other object: read by index, since taking an array apart allocates. */
export function multiplyQuatTuplesRaw(a: readonly number[], b: readonly number[]): QuaternionTuple {
  const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!;
  const bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** `(vx, vy, vz)` rotated as `q v q*` into `out`: a `q` of another length than 1 also scales it, by that length squared. */
export function rotateVectorRawInto(q: Readonly<Quat>, vx: number, vy: number, vz: number, out: Vec3): Vec3 {
  const { x, y, z, w } = q;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  out.x = ix * w + iw * -x + iy * -z - iz * -y;
  out.y = iy * w + iw * -y + iz * -x - ix * -z;
  out.z = iz * w + iw * -z + ix * -y - iy * -x;
  return out;
}

/** `(vx, vy, vz)` rotated by `q`, taken to be of length 1, into `out`: with fewer multiplications than `rotateVectorRawInto`. */
export function rotateVectorByUnitRawInto(q: Readonly<Quat>, vx: number, vy: number, vz: number, out: Vec3): Vec3 {
  const { x, y, z, w } = q;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  out.x = vx + w * tx + (y * tz - z * ty);
  out.y = vy + w * ty + (z * tx - x * tz);
  out.z = vz + w * tz + (x * ty - y * tx);
  return out;
}
