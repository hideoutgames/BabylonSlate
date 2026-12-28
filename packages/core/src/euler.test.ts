import { describe, expect, it } from "vitest";
import {
  EULER_SCRATCH,
  combineRotators,
  combineRotatorsScratch,
  deltaRotator,
  deltaRotatorScratch,
  eulerDegreesToQuaternion,
  eulerToQuatScratch,
  inverseRotator,
  inverseRotatorScratch,
  lerpRotator,
  lerpRotatorScratch,
  slerpQuats,
  slerpQuatsScratch,
  lookAtRotation,
  lookAtRotator,
  lookAtRotatorScratch,
  inverseQuat,
  inverseQuatScratch,
  multiplyQuats,
  multiplyQuatsScratch,
  quatRotateVecScratch,
  quatRotateVector,
  quatToEulerScratch,
  quatToRotator,
  quaternionToEulerDegrees,
  rotatorAxisScratch,
  rotatorForward,
  rotatorRight,
  rotatorToQuat,
  rotatorUp,
  normalizeQuat,
  normalizeQuatScratch,
} from "./euler";

const SQRT_HALF = Math.SQRT1_2;

function close(
  actual: readonly number[],
  expected: readonly number[],
  digits = 5,
): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < actual.length; i++) {
    expect(actual[i]).toBeCloseTo(expected[i]!, digits);
  }
}

describe("eulerDegreesToQuaternion", () => {
  it("maps identity Euler to identity quaternion", () => {
    close(eulerDegreesToQuaternion([0, 0, 0]), [0, 0, 0, 1]);
  });

  it("maps 90 degrees around Y to a yaw quaternion", () => {
    close(eulerDegreesToQuaternion([0, 90, 0]), [0, SQRT_HALF, 0, SQRT_HALF]);
  });
});

describe("lookAtRotation", () => {
  it("looks along +Z from a point on -Z", () => {
    close(lookAtRotation([0, 0, -8], [0, 0, 0]), [0, 0, 0, 1]);
  });

  it("pitches down when looking at the origin from the default editor orbit", () => {
    const radius = 8;
    const alpha = -Math.PI / 2;
    const beta = Math.PI / 2.5;
    const from: [number, number, number] = [
      radius * Math.cos(alpha) * Math.sin(beta),
      radius * Math.cos(beta),
      radius * Math.sin(alpha) * Math.sin(beta),
    ];
    const euler = quaternionToEulerDegrees(lookAtRotation(from, [0, 0, 0]));
    expect(euler[0]).toBeCloseTo(18, 0);
    expect(euler[1]).toBeCloseTo(0, 1);
    expect(euler[2]).toBeCloseTo(0, 1);
  });
});

describe("quaternionToEulerDegrees", () => {
  it("maps identity quaternion to zero Euler", () => {
    close(quaternionToEulerDegrees([0, 0, 0, 1]), [0, 0, 0]);
  });

  it("round-trips authored Euler degrees", () => {
    const authored: [number, number, number] = [10, 20, 30];
    const quat = eulerDegreesToQuaternion(authored);
    close(quaternionToEulerDegrees(quat), authored, 4);
  });
});

describe("rotator object helpers", () => {
  it("round-trips rotator objects through quaternions", () => {
    const rotator = { pitch: 10, yaw: 20, roll: 30 };
    const back = quatToRotator(rotatorToQuat(rotator));
    expect(back.pitch).toBeCloseTo(10, 4);
    expect(back.yaw).toBeCloseTo(20, 4);
    expect(back.roll).toBeCloseTo(30, 4);
  });

  it("combines a 90 yaw with identity as 90 yaw", () => {
    const combined = combineRotators(
      { pitch: 0, yaw: 90, roll: 0 },
      { pitch: 0, yaw: 0, roll: 0 },
    );
    expect(combined.yaw).toBeCloseTo(90, 4);
  });

  it("inverts a yaw so combining returns identity", () => {
    const yaw = { pitch: 0, yaw: 45, roll: 0 };
    const identity = combineRotators(yaw, inverseRotator(yaw));
    expect(identity.pitch).toBeCloseTo(0, 4);
    expect(identity.yaw).toBeCloseTo(0, 4);
    expect(identity.roll).toBeCloseTo(0, 4);
  });

  it("rotates Babylon forward +Z by 90 yaw toward +X", () => {
    const forward = rotatorForward({ pitch: 0, yaw: 90, roll: 0 });
    expect(forward.x).toBeCloseTo(1, 4);
    expect(forward.y).toBeCloseTo(0, 4);
    expect(forward.z).toBeCloseTo(0, 4);
    const right = rotatorRight({ pitch: 0, yaw: 0, roll: 0 });
    expect(right.x).toBeCloseTo(1, 4);
    const up = rotatorUp({ pitch: 0, yaw: 0, roll: 0 });
    expect(up.y).toBeCloseTo(1, 4);
  });

  it("looks at a point along +Z as identity rotator", () => {
    const rotator = lookAtRotator(
      { x: 0, y: 0, z: -8 },
      { x: 0, y: 0, z: 0 },
    );
    expect(rotator.pitch).toBeCloseTo(0, 4);
    expect(rotator.yaw).toBeCloseTo(0, 4);
    expect(rotator.roll).toBeCloseTo(0, 4);
  });

  it("rotates a vector by a quaternion", () => {
    const q = rotatorToQuat({ pitch: 0, yaw: 90, roll: 0 });
    const rotated = quatRotateVector(q, { x: 0, y: 0, z: 1 });
    expect(rotated.x).toBeCloseTo(1, 4);
    expect(rotated.y).toBeCloseTo(0, 4);
    expect(rotated.z).toBeCloseTo(0, 4);
  });

  it("interpolates rotators and quaternions past either end, without clamping Alpha", () => {
    const from = { pitch: 0, yaw: 0, roll: 0 };
    const to = { pitch: 0, yaw: 60, roll: 0 };
    expect(lerpRotator(from, to, 0.5).yaw).toBeCloseTo(30, 5);
    // Alpha 2 carries on as far again; -1 goes the other way.
    expect(lerpRotator(from, to, 2).yaw).toBeCloseTo(120, 5);
    expect(lerpRotator(from, to, -1).yaw).toBeCloseTo(-60, 5);
    const beyond = slerpQuats(rotatorToQuat(from), rotatorToQuat(to), 2);
    expect(quatToRotator(beyond).yaw).toBeCloseTo(120, 5);
    // An Alpha that is not a number is 0.
    expect(lerpRotator(from, to, Number.NaN).yaw).toBeCloseTo(0, 5);
  });

  it.each([[1, 90], [3, 10], [3, -10], [0.01, 5000]])("carries a turn of %f degrees on %f times as far", (yaw, alpha) => {
    const from = { pitch: 0, yaw: 0, roll: 0 };
    const to = { pitch: 0, yaw, roll: 0 };
    expect(lerpRotator(from, to, alpha).yaw).toBeCloseTo(yaw * alpha, 3);
    expect(quatToRotator(slerpQuats(rotatorToQuat(from), rotatorToQuat(to), alpha)).yaw).toBeCloseTo(yaw * alpha, 3);
    // Between the same two rotations there is no turn to carry on.
    expect(lerpRotator(to, to, alpha).yaw).toBeCloseTo(yaw, 5);
  });

  it("normalizes a quaternion to unit length", () => {
    const normalized = normalizeQuat({ x: 0, y: 0, z: 0, w: 2 });
    expect(normalized.x).toBeCloseTo(0, 4);
    expect(normalized.y).toBeCloseTo(0, 4);
    expect(normalized.z).toBeCloseTo(0, 4);
    expect(normalized.w).toBeCloseTo(1, 4);
  });

  it("reads a quaternion of any length as the rotation it points along", () => {
    // (0, 1, 0, 1) is a 90° yaw twice as long as a unit quaternion.
    const long = { x: 0, y: 1, z: 0, w: 1 };
    expect(quatToRotator(long).yaw).toBeCloseTo(90, 9);
    const rotated = quatRotateVector(long, { x: 0, y: 0, z: 1 });
    expect([rotated.x, rotated.y, rotated.z].map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([1, 0, 0]);
    const back = quatRotateVector(inverseQuat(long), rotated);
    expect([back.x, back.y, back.z].map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, 0, 1]);
  });

  it("matches boxed rotation and quaternion helpers bit-for-bit across 500 deterministic edge and fuzzed inputs", () => {
    let seed = 0x12345678;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const angle = (i: number) => {
      if (i % 25 === 0) return 90;
      if (i % 25 === 1) return -90;
      if (i % 25 === 2) return 0;
      if (i % 25 === 3) return 180;
      if (i % 25 === 4) return -360;
      return (next() - 0.5) * 720;
    };
    const expectRot = (boxed: { pitch: number; yaw: number; roll: number }) => {
      expect(Object.is(EULER_SCRATCH.pitch, boxed.pitch)).toBe(true);
      expect(Object.is(EULER_SCRATCH.yaw, boxed.yaw)).toBe(true);
      expect(Object.is(EULER_SCRATCH.roll, boxed.roll)).toBe(true);
    };
    const expectQuat = (boxed: { x: number; y: number; z: number; w: number }) => {
      expect(Object.is(EULER_SCRATCH.x, boxed.x)).toBe(true);
      expect(Object.is(EULER_SCRATCH.y, boxed.y)).toBe(true);
      expect(Object.is(EULER_SCRATCH.z, boxed.z)).toBe(true);
      expect(Object.is(EULER_SCRATCH.w, boxed.w)).toBe(true);
    };
    const expectVec = (boxed: { x: number; y: number; z: number }) => {
      expect(Object.is(EULER_SCRATCH.x, boxed.x)).toBe(true);
      expect(Object.is(EULER_SCRATCH.y, boxed.y)).toBe(true);
      expect(Object.is(EULER_SCRATCH.z, boxed.z)).toBe(true);
    };

    for (let i = 0; i < 500; i++) {
      const a = { pitch: angle(i), yaw: angle(i + 7), roll: angle(i + 13) };
      const b = { pitch: angle(i + 3), yaw: angle(i + 11), roll: angle(i + 19) };
      const alpha = i % 30 === 0 ? Number.NaN : (next() - 0.25) * 2;

      eulerToQuatScratch(a.pitch, a.yaw, a.roll);
      expectQuat(rotatorToQuat(a));

      combineRotatorsScratch(a.pitch, a.yaw, a.roll, b.pitch, b.yaw, b.roll);
      expectRot(combineRotators(a, b));

      deltaRotatorScratch(a.pitch, a.yaw, a.roll, b.pitch, b.yaw, b.roll);
      expectRot(deltaRotator(a, b));

      inverseRotatorScratch(a.pitch, a.yaw, a.roll);
      expectRot(inverseRotator(a));

      lerpRotatorScratch(a.pitch, a.yaw, a.roll, b.pitch, b.yaw, b.roll, alpha);
      expectRot(lerpRotator(a, b, alpha));

      rotatorAxisScratch(a.pitch, a.yaw, a.roll, 0, 0, 1);
      expectVec(rotatorForward(a));
      rotatorAxisScratch(a.pitch, a.yaw, a.roll, 1, 0, 0);
      expectVec(rotatorRight(a));
      rotatorAxisScratch(a.pitch, a.yaw, a.roll, 0, 1, 0);
      expectVec(rotatorUp(a));

      const qa = i % 40 === 0
        ? { x: 0, y: 0, z: 0, w: 0 }
        : { x: (next() - 0.5) * 4, y: (next() - 0.5) * 4, z: (next() - 0.5) * 4, w: (next() - 0.5) * 4 };
      const qb = { x: (next() - 0.5) * 4, y: (next() - 0.5) * 4, z: (next() - 0.5) * 4, w: (next() - 0.5) * 4 };

      quatToEulerScratch(qa.x, qa.y, qa.z, qa.w);
      expectRot(quatToRotator(qa));

      multiplyQuatsScratch(qa.x, qa.y, qa.z, qa.w, qb.x, qb.y, qb.z, qb.w);
      expectQuat(multiplyQuats(qa, qb));

      inverseQuatScratch(qa.x, qa.y, qa.z, qa.w);
      expectQuat(inverseQuat(qa));

      normalizeQuatScratch(qa.x, qa.y, qa.z, qa.w);
      expectQuat(normalizeQuat(qa));

      slerpQuatsScratch(qa.x, qa.y, qa.z, qa.w, qb.x, qb.y, qb.z, qb.w, alpha);
      expectQuat(slerpQuats(qa, qb, alpha));

      const v = { x: (next() - 0.5) * 20, y: (next() - 0.5) * 20, z: (next() - 0.5) * 20 };
      quatRotateVecScratch(qa.x, qa.y, qa.z, qa.w, v.x, v.y, v.z);
      expectVec(quatRotateVector(qa, v));

      const target = i % 50 === 0 ? { ...v } : { x: (next() - 0.5) * 20, y: (next() - 0.5) * 20, z: (next() - 0.5) * 20 };
      lookAtRotatorScratch(v.x, v.y, v.z, target.x, target.y, target.z);
      expectRot(lookAtRotator(v, target));
    }
  });
});
