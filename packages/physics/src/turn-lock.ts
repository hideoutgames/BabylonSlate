import { multiplyQuats } from "@haptic/core";
import type { AxisLocks, Quat } from "./types";

export type TurnAxis = "x" | "y" | "z";

/** The one world axis `locks` keeps a body from turning about, when it is one alone. */
export function soleLockedTurn({ rotationX, rotationY, rotationZ }: Readonly<AxisLocks>): TurnAxis | null {
  if (Number(rotationX) + Number(rotationY) + Number(rotationZ) !== 1) return null;
  return rotationX ? "x" : rotationY ? "y" : "z";
}

/** For each locked axis `k`, the other two so that `u`, `v`, `k` are right-handed, and the turn that takes x, y, z there. */
const PLANES: Readonly<Record<TurnAxis, { u: TurnAxis; v: TurnAxis; base: Quat }>> = {
  x: { u: "y", v: "z", base: { x: 0.5, y: 0.5, z: 0.5, w: 0.5 } },
  y: { u: "z", v: "x", base: { x: -0.5, y: -0.5, z: -0.5, w: 0.5 } },
  z: { u: "x", v: "y", base: { x: 0, y: 0, z: 0, w: 1 } },
};

/** The world directions of a frame's axes. */
function columns({ x, y, z, w }: Quat): Array<Record<TurnAxis, number>> {
  return [
    { x: 1 - 2 * (y * y + z * z), y: 2 * (x * y + z * w), z: 2 * (x * z - y * w) },
    { x: 2 * (x * y - z * w), y: 1 - 2 * (x * x + z * z), z: 2 * (y * z + x * w) },
    { x: 2 * (x * z + y * w), y: 2 * (y * z - x * w), z: 1 - 2 * (x * x + y * y) },
  ];
}

/**
 * The principal inertia, and its frame in the world, of a body that turns as one with `inertia` in `frame` does but for
 * the world axis `axis`, about which nothing can turn it. As everywhere in Havok's mass properties, 0 is an inertia
 * nothing moves. It is the inverse inertia with the axis's row and column taken out: what is left is a plane's, whose
 * principal axes are found by one turn about the axis.
 */
export function inertiaWithoutTurn(inertia: readonly number[], frame: Quat, axis: TurnAxis): { inertia: [number, number, number]; frame: Quat } {
  const { u, v, base } = PLANES[axis];
  let uu = 0, uv = 0, vv = 0;
  columns(frame).forEach((column, index) => {
    const inverse = inertia[index]! > 0 ? 1 / inertia[index]! : 0;
    uu += inverse * column[u] * column[u];
    uv += inverse * column[u] * column[v];
    vv += inverse * column[v] * column[v];
  });
  const half = Math.atan2(2 * uv, uu - vv) / 4;
  const middle = (uu + vv) / 2, spread = Math.hypot((uu - vv) / 2, uv);
  const heavy = (inverse: number) => (inverse > 0 ? 1 / inverse : 0);
  return {
    inertia: [heavy(middle + spread), heavy(middle - spread), 0],
    frame: multiplyQuats({ x: 0, y: 0, z: 0, [axis]: Math.sin(half), w: Math.cos(half) } as Quat, base),
  };
}
