import type { QuaternionTuple } from "./euler";

/**
 * `a × b` for `[x, y, z, w]` tuples, on the numbers as they are: no component is defaulted and all zeros are not read as
 * the identity, as `multiplyQuats` does for a script's values.
 */
export function multiplyQuatTuplesRaw(a: readonly number[], b: readonly number[]): QuaternionTuple {
  const [ax, ay, az, aw] = a as QuaternionTuple, [bx, by, bz, bw] = b as QuaternionTuple;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
