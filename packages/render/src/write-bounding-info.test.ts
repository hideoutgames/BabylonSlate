import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createSeededRng } from "@haptic/core";
import { expect, it } from "vitest";
import { writeBoundingInfo } from "./write-bounding-info";

/** Every field of `value` and of what it holds, by path: also one that a later Babylon adds. */
function fields(value: object, path = "", into: Record<string, unknown> = {}): Record<string, unknown> {
  for (const [key, held] of Object.entries(value)) {
    const at = path ? `${path}.${key}` : key;
    // The world matrix is the one given, in both.
    if (held instanceof Matrix || held === null || typeof held !== "object") into[at] = held;
    else fields(held as object, at, into);
  }
  return into;
}

it("writes what Babylon's own reConstruct does, in every field and to the bit, whatever the box and the world it stands in", () => {
  const rng = createSeededRng(11), between = (from: number, to: number) => from + rng.nextFloat() * (to - from), sign = () => (rng.nextFloat() < 0.5 ? -1 : 1);
  // Each holds what the box before left in it, as a batch's does.
  const theirs = new BoundingInfo(Vector3.Zero(), Vector3.One()), ours = new BoundingInfo(Vector3.Zero(), Vector3.One());
  const seen = { identity: 0, mirrored: 0, uneven: 0, flat: 0, squashed: 0 }, differing: string[] = [];
  for (let round = 0; round < 6_000; round += 1) {
    const size = 10 ** between(-2, 6), corner = () => new Vector3(between(-size, size), between(-size, size), round % 3 ? between(-size, size) : 0), min = corner(), max = corner();
    for (const axis of ["x", "y", "z"] as const) if (min[axis] > max[axis]) [min[axis], max[axis]] = [max[axis], min[axis]];
    const scale = new Vector3(between(0.01, 40) * sign(), between(0.01, 40) * sign(), round % 11 ? between(0.01, 40) * sign() : 0);
    const world = round % 7 ? Matrix.Compose(scale, Quaternion.FromEulerAngles(round % 2 ? 0 : between(-3, 3), 0, between(-3, 3)), new Vector3(between(-size, size), between(-size, size), between(-9, 9))) : Matrix.Identity();
    if (world.isIdentity()) seen.identity += 1;
    else { if (world.determinant() < 0) seen.mirrored += 1; if (scale.x !== scale.y) seen.uneven += 1; if (scale.z === 0) seen.squashed += 1; }
    if (min.z === max.z) seen.flat += 1;
    theirs.reConstruct(min, max, world);
    writeBoundingInfo(ours, min, max, world);
    const wanted = fields(theirs), written = fields(ours);
    for (const path of new Set([...Object.keys(wanted), ...Object.keys(written)])) if (!Object.is(wanted[path], written[path])) differing.push(`round ${round}: ${path} is ${String(written[path])}, not ${String(wanted[path])}`);
  }
  expect(differing.slice(0, 5)).toEqual([]);
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(300);
  // The box and the sphere, each with its corners, its centre and its reach.
  expect(Object.keys(fields(theirs)).length).toBeGreaterThan(60);
});
