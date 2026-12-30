import { describe, expect, it } from "vitest";
import { createSeededRng } from "./math-rng";
import { multiplyQuats, quatRotateVector } from "./euler";
import { multiplyQuatTuplesRaw, multiplyQuatsRaw, multiplyQuatsRawInto, rotateVectorByUnitRawInto, rotateVectorRawInto } from "./raw-quaternion";

type Q = { x: number; y: number; z: number; w: number };
type V = { x: number; y: number; z: number };

/** The poses' (`runtime`), as it stood in `actor-world-transform.ts` and, spelled alike, in `script-host-helpers.ts`. */
function runtimeRotate({ x, y, z, w }: Q, v: V): V {
  const ix = w * v.x + y * v.z - z * v.y;
  const iy = w * v.y + z * v.x - x * v.z;
  const iz = w * v.z + x * v.y - y * v.x;
  const iw = -x * v.x - y * v.y - z * v.z;
  return {
    x: ix * w + iw * -x + iy * -z - iz * -y,
    y: iy * w + iw * -y + iz * -x - ix * -z,
    z: iz * w + iw * -z + ix * -y - iy * -x,
  };
}

/** The colliders' (`physics`). */
function physicsRotate({ x, y, z, w }: Q, o: V): V {
  const tx = 2 * (y * o.z - z * o.y), ty = 2 * (z * o.x - x * o.z), tz = 2 * (x * o.y - y * o.x);
  return { x: o.x + w * tx + (y * tz - z * ty), y: o.y + w * ty + (z * tx - x * tz), z: o.z + w * tz + (x * ty - y * tx) };
}

function physicsMultiply(a: Q, b: Q): Q {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** The root motion's (`assets`) and the Prefab preview's (`editor`). */
function tupleMultiply(a: readonly number[], b: readonly number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number], [bx, by, bz, bw] = b as [number, number, number, number];
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

const random = createSeededRng(19);
/** A number over many magnitudes, at times a zero of either sign. */
const number = () => {
  const kind = random.nextFloat();
  if (kind < 0.08) return kind < 0.04 ? 0 : -0;
  return (random.nextFloat() * 2 - 1) * 10 ** Math.floor(random.nextFloat() * 5 - 1);
};
/** A rotation of length 1, or of any length. */
function rotation(unit: boolean): Q {
  const q = { x: number(), y: number(), z: number(), w: number() };
  const length = unit ? Math.hypot(q.x, q.y, q.z, q.w) || 1 : 1;
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
}
const same = (now: object, was: object) => {
  const a = Object.values(now) as number[], b = Object.values(was) as number[];
  if (a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]))) throw new Error(`${JSON.stringify(now)} is not ${JSON.stringify(was)}`);
};

describe("raw quaternion arithmetic", () => {
  it("gives every former copy's numbers to the last bit, the sign of zero included", () => {
    for (let index = 0; index < 20_000; index += 1) {
      const a = rotation(index % 2 === 0), b = rotation(index % 3 === 0), v = { x: number(), y: number(), z: number() };
      same(rotateVectorRawInto(a, v.x, v.y, v.z, { x: 0, y: 0, z: 0 }), runtimeRotate(a, v));
      same(rotateVectorByUnitRawInto(a, v.x, v.y, v.z, { x: 0, y: 0, z: 0 }), physicsRotate(a, v));
      same(multiplyQuatsRaw(a, b), physicsMultiply(a, b));
      const tupleA = Object.values(a), tupleB = Object.values(b);
      same(multiplyQuatTuplesRaw(tupleA, tupleB), tupleMultiply(tupleA, tupleB));
      // In place, whichever input the output is.
      const product = physicsMultiply(a, b), square = physicsMultiply(a, a);
      const intoB = { ...b }, intoBoth = { ...a };
      same(multiplyQuatsRawInto(a, intoB, intoB), product);
      same(multiplyQuatsRawInto(intoBoth, intoBoth, intoBoth), square);
      const turnedPoint = { ...v }, unitTurnedPoint = { ...v };
      same(rotateVectorRawInto(b, v.x, v.y, v.z, turnedPoint), runtimeRotate(b, v));
      same(rotateVectorByUnitRawInto(b, v.x, v.y, v.z, unitTurnedPoint), physicsRotate(b, v));
      same(multiplyQuatsRawInto(a, b, a), product);
    }
  });

  it("takes all zeros as they are, where a script's product reads the identity", () => {
    const none = { x: 0, y: 0, z: 0, w: 0 }, any = { x: 1, y: 2, z: 3, w: 4 };
    expect(multiplyQuatsRaw(none, any)).toEqual(none);
    expect(multiplyQuatTuplesRaw([0, 0, 0, 0], [1, 2, 3, 4])).toEqual([0, 0, 0, 0]);
    expect(multiplyQuats(none, any)).toEqual(any);
    expect(rotateVectorRawInto(none, 1, 2, 3, { x: 9, y: 9, z: 9 })).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("differs from the scripts' rotation, and between its two rotations, for a quaternion that is not of length 1", () => {
    const twice = { x: 0, y: 0, z: 0, w: 2 };
    expect(quatRotateVector(twice, { x: 1, y: 0, z: 0 })).toEqual({ x: 1, y: 0, z: 0 });
    expect(rotateVectorRawInto(twice, 1, 0, 0, { x: 0, y: 0, z: 0 }).x).toBe(4);
    expect(rotateVectorByUnitRawInto(twice, 1, 0, 0, { x: 0, y: 0, z: 0 }).x).toBe(1);
    const turned = { x: 0, y: 2, z: 0, w: 2 };
    expect(rotateVectorRawInto(turned, 0, 0, 1, { x: 0, y: 0, z: 0 }).x).toBe(8);
    expect(rotateVectorByUnitRawInto(turned, 0, 0, 1, { x: 0, y: 0, z: 0 })).toEqual({ x: 8, y: 0, z: -7 });
  });
});
