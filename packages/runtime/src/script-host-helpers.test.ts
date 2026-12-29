import { createSeededRng } from "@haptic/core";
import { expect, it } from "vitest";
import { inverseTransformPoint, transformPoint } from "./script-host-helpers";

type V = { x: number; y: number; z: number };
type Q = V & { w: number };

/** The rotation these functions had of their own, before they took the poses' (`actor-world-transform.ts`). */
function before(q: Q, vx: number, vy: number, vz: number): V {
  const ix = q.w * vx + q.y * vz - q.z * vy;
  const iy = q.w * vy + q.z * vx - q.x * vz;
  const iz = q.w * vz + q.x * vy - q.y * vx;
  const iw = -q.x * vx - q.y * vy - q.z * vz;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

it("takes a point into a transform and back with the numbers it always gave, to the last bit", () => {
  const random = createSeededRng(192);
  const number = (size: number) => random.nextFloat() < 0.05 ? -0 : (random.nextFloat() * 2 - 1) * size;
  const vector = (size: number) => ({ x: number(size), y: number(size), z: number(size) });
  const same = (now: V, was: V) => Object.is(now.x, was.x) && Object.is(now.y, was.y) && Object.is(now.z, was.z);
  const divide = (value: number, by: number) => (by === 0 ? 0 : value / by);
  for (let index = 0; index < 20_000; index += 1) {
    // Rotations of any length: neither function makes it 1.
    const position = vector(5000), rotation: Q = { ...vector(1), w: number(1) }, scale = vector(3), point = vector(200);
    const turned = before(rotation, point.x * scale.x, point.y * scale.y, point.z * scale.z);
    const out = transformPoint({ position, rotation, scale }, point);
    if (!same(out, { x: turned.x + position.x, y: turned.y + position.y, z: turned.z + position.z })) throw new Error(`changed at ${index}`);
    const back = before({ x: -rotation.x, y: -rotation.y, z: -rotation.z, w: rotation.w }, point.x - position.x, point.y - position.y, point.z - position.z);
    if (!same(inverseTransformPoint({ position, rotation, scale }, point), { x: divide(back.x, scale.x), y: divide(back.y, scale.y), z: divide(back.z, scale.z) })) throw new Error(`the way back changed at ${index}`);
  }
  expect(inverseTransformPoint({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 0, y: 1, z: 2 } }, { x: 1, y: 1, z: 1 })).toEqual({ x: 0, y: 1, z: 0.5 });
});
