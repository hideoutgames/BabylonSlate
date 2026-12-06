import { describe, expect, it } from "vitest";
import { graphConnectionRadius, graphDistanceScale } from "./graph-distance-scale";

describe("graphDistanceScale", () => {
  it("is 1 at the default zoom and follows the zoom between the clamps", () => {
    expect(graphDistanceScale(0.5)).toBe(1);
    expect(graphDistanceScale(1)).toBe(2);
    expect(graphDistanceScale(0.25)).toBe(0.5);
  });

  it("clamps to half at the zoom floor and three times at the ceiling", () => {
    expect(graphDistanceScale(0.1)).toBe(0.5);
    expect(graphDistanceScale(1.5)).toBe(3);
    expect(graphDistanceScale(4)).toBe(3);
  });
});

describe("graphConnectionRadius", () => {
  it("puts the wire's pin snap 24px away on screen at the default zoom and scales it like the other distances", () => {
    // Graph units times zoom is the on-screen radius.
    expect(graphConnectionRadius(0.5) * 0.5).toBe(24);
    expect(graphConnectionRadius(1.5) * 1.5).toBe(72);
    expect(graphConnectionRadius(0.1) * 0.1).toBeCloseTo(12);
  });
});
