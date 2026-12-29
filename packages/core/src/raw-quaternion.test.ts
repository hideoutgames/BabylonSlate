import { describe, expect, it } from "vitest";
import { multiplyQuats } from "./euler";
import { createSeededRng } from "./math-rng";
import { multiplyQuatTuplesRaw } from "./raw-quaternion";

type Tuple = [number, number, number, number];

/** The Prefab preview's own copy, before; the root motion's was the same but for its names. */
function before(a: Tuple, b: Tuple): Tuple {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

describe("raw quaternion product", () => {
  it("gives both former copies' numbers to the last bit, at any length, the sign of zero included", () => {
    const random = createSeededRng(19);
    const number = () => {
      const kind = random.nextFloat();
      return kind < 0.08 ? (kind < 0.04 ? 0 : -0) : (random.nextFloat() * 2 - 1) * 10 ** Math.floor(random.nextFloat() * 5 - 1);
    };
    for (let index = 0; index < 20_000; index += 1) {
      const a: Tuple = [number(), number(), number(), number()], b: Tuple = [number(), number(), number(), number()];
      const now = multiplyQuatTuplesRaw(a, b), was = before(a, b);
      if (now.some((value, axis) => !Object.is(value, was[axis]))) throw new Error(`${now.join()} is not ${was.join()}`);
    }
  });

  it("takes all zeros as they are, where a script's product reads the identity", () => {
    expect(multiplyQuatTuplesRaw([0, 0, 0, 0], [1, 2, 3, 4])).toEqual([0, 0, 0, 0]);
    expect(multiplyQuats({ x: 0, y: 0, z: 0, w: 0 }, { x: 1, y: 2, z: 3, w: 4 })).toEqual({ x: 1, y: 2, z: 3, w: 4 });
  });
});
