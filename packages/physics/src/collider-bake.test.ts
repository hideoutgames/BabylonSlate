import { expect, it } from "vitest";
import { createSeededRng } from "@haptic/core";
import { rotateQuatVec } from "./collider-bake";
import type { Quat, Vec3 } from "./types";

/** The colliders' own rotation before they took core's: for a quaternion of length 1, and not made so first. */
function former({ x, y, z, w }: Quat, offset: Vec3): Vec3 {
  const tx = 2 * (y * offset.z - z * offset.y);
  const ty = 2 * (z * offset.x - x * offset.z);
  const tz = 2 * (x * offset.y - y * offset.x);
  return { x: offset.x + w * tx + (y * tz - z * ty), y: offset.y + w * ty + (z * tx - x * tz), z: offset.z + w * tz + (x * ty - y * tx) };
}

it("turns a collider's offset to the same numbers as before, to the last bit, at any length of the rotation", () => {
  const random = createSeededRng(61);
  const number = (size: number) => {
    const kind = random.nextFloat();
    return kind < 0.08 ? (kind < 0.04 ? 0 : -0) : (random.nextFloat() * 2 - 1) * size * 10 ** Math.floor(random.nextFloat() * 3 - 1);
  };
  for (let index = 0; index < 5_000; index += 1) {
    const q = [number(1), number(1), number(1), number(1)] as const, length = index % 2 ? Math.hypot(...q) || 1 : 1;
    const rotation = { x: q[0] / length, y: q[1] / length, z: q[2] / length, w: q[3] / length }, offset = { x: number(200), y: number(200), z: number(200) };
    const now = rotateQuatVec(rotation, offset), was = former(rotation, offset);
    for (const axis of ["x", "y", "z"] as const) if (!Object.is(now[axis], was[axis])) throw new Error(`Offset ${index} changed`);
  }
  expect(rotateQuatVec({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, { x: 1, y: 0, z: 0 }).z).toBeCloseTo(-1);
});
