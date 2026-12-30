import { createSeededRng, type Transform } from "@haptic/core";

/** Seeded transforms for comparing arithmetic to the last bit: numbers over many magnitudes, zeros of either sign, and rotations of length 1 or any other. */
export function rawTransforms(seed: number) {
  const random = createSeededRng(seed);
  const number = (size: number): number => {
    const kind = random.nextFloat();
    if (kind < 0.08) return kind < 0.04 ? 0 : -0;
    return (random.nextFloat() * 2 - 1) * size * 10 ** Math.floor(random.nextFloat() * 3 - 1);
  };
  const vector = (size: number) => ({ x: number(size), y: number(size), z: number(size) });
  const rotation = (): Transform["rotation"] => {
    const { x, y, z } = vector(1), w = number(1);
    const length = random.nextFloat() < 0.5 ? Math.hypot(x, y, z, w) || 1 : 1;
    return { x: x / length, y: y / length, z: z / length, w: w / length };
  };
  /** Each scale the same (`uniform`), or its own; never 0, which no pose can be taken back from. */
  const transform = (uniform = false): Transform => {
    const axis = () => number(2) || 1, x = axis();
    return { position: vector(500), rotation: rotation(), scale: uniform ? { x, y: x, z: x } : { x, y: axis(), z: axis() } };
  };
  return { vector, rotation, transform };
}

/** Every number of a value, in order. */
function numbers(value: unknown): number[] {
  return typeof value === "number" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(numbers) : [];
}

/** Whether two values hold the same numbers to the last bit, the sign of a zero included. */
export function sameBits(now: unknown, was: unknown): boolean {
  const a = numbers(now), b = numbers(was);
  return a.length > 0 && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}
