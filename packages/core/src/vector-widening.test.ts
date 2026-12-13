import { describe, expect, it } from "vitest";
import { fitVectorComponents } from "./vector-widening";

describe("fitVectorComponents", () => {
  it.each([
    // A scalar fills every component, the fourth included.
    ["a scalar to Vector2", [2], 2, [2, 2]],
    ["a scalar to Vector4", [0.5], 4, [0.5, 0.5, 0.5, 0.5]],
    // A narrower vector: an added x, y or z is 0, an added fourth component is 1.
    ["a Vector2 to Vector3", [0.3, 0.6], 3, [0.3, 0.6, 0]],
    ["a Vector2 to Vector4", [0.3, 0.6], 4, [0.3, 0.6, 0, 1]],
    ["a Vector3 to Vector4", [1, 2, 3], 4, [1, 2, 3, 1]],
    ["supplied zeros stay", [0, 0, 0], 4, [0, 0, 0, 1]],
    ["no components to Vector4", [], 4, [0, 0, 0, 1]],
    ["no components to Vector3", [], 3, [0, 0, 0]],
    // Narrowing truncates.
    ["a Vector4 to Vector2", [1, 2, 3, 4], 2, [1, 2]],
    ["a Vector3 to a scalar", [7, 8, 9], 1, [7]],
    ["the same width", [1, 2, 3, 4], 4, [1, 2, 3, 4]],
  ] as const)("fits %s", (_label, value, width, expected) => {
    expect(fitVectorComponents(value, width)).toEqual(expected);
  });
});
