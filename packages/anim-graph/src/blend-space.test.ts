import { describe, expect, it } from "vitest";
import {
  blendSpaceAxisDelta,
  blendSpaceAxisValue,
  blendSpaceTriangles,
  blendSpaceWeights,
  blendSpaceWeightsPrepared,
  delaunayTriangles,
  nearestBlendSpaceSample,
  prepareBlendSpace,
  type BlendSpaceLayout,
} from "./blend-space";

const speed = { min: 0, max: 6, wrap: false };
const direction = { min: -180, max: 180, wrap: true };

function rounded(weights: number[]): number[] {
  return weights.map((weight) => Math.round(weight * 1000) / 1000);
}

describe("blendSpaceAxisValue", () => {
  it.each([
    [speed, 3, 3],
    [speed, -2, 0],
    [speed, 9, 6],
    [direction, 190, -170],
    [direction, -190, 170],
    [direction, 180, 180],
    [direction, -180, -180],
    [direction, 540, 180],
  ])("maps %o input %d to %d", (axis, input, expected) => {
    expect(blendSpaceAxisValue(axis, input)).toBeCloseTo(expected, 9);
  });

  it("reads a non-finite input or an empty range as the axis minimum", () => {
    expect(blendSpaceAxisValue(speed, Number.NaN)).toBe(0);
    expect(blendSpaceAxisValue({ min: 2, max: 2, wrap: false }, 5)).toBe(2);
  });
});

describe("blendSpaceAxisDelta", () => {
  it("goes the short way round a wrapping axis", () => {
    expect(blendSpaceAxisDelta(direction, 170, -170)).toBeCloseTo(20, 9);
    expect(blendSpaceAxisDelta(direction, -170, 170)).toBeCloseTo(-20, 9);
    expect(blendSpaceAxisDelta(speed, 1, 5)).toBe(4);
  });
});

describe("blendSpaceWeights on one axis", () => {
  const walkRun: BlendSpaceLayout = {
    axes: [speed],
    samples: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 2, y: 0 }],
  };

  it.each([
    [0, [1, 0, 0]],
    [1, [0.5, 0, 0.5]],
    [2, [0, 0, 1]],
    [5, [0, 0.75, 0.25]],
    [-3, [1, 0, 0]],
    [8, [0, 1, 0]],
  ])("speed %d weighs Idle, Run, Walk as %o", (x, expected) => {
    expect(rounded(blendSpaceWeights(walkRun, { x, y: 0 }))).toEqual(expected);
  });

  it("gives no weights without samples, and the whole weight to a lone sample", () => {
    expect(blendSpaceWeights({ axes: [speed], samples: [] }, { x: 1, y: 0 })).toEqual([]);
    expect(blendSpaceWeights({ axes: [speed], samples: [{ x: 3, y: 0 }] }, { x: 1, y: 0 })).toEqual([1]);
  });
});

describe("blendSpaceWeights on two axes", () => {
  // A square: Idle at the origin corner, Walk, Strafe and Run at the others.
  const square: BlendSpaceLayout = {
    axes: [{ min: 0, max: 4, wrap: false }, { min: 0, max: 4, wrap: false }],
    samples: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }, { x: 4, y: 4 }],
  };

  it("plays a sample alone on its own position", () => {
    for (let index = 0; index < square.samples.length; index++) {
      const weights = blendSpaceWeights(square, square.samples[index]!);
      expect(rounded(weights)).toEqual(square.samples.map((_, other) => (other === index ? 1 : 0)));
    }
  });

  it("splits an edge midpoint between its two samples", () => {
    expect(rounded(blendSpaceWeights(square, { x: 2, y: 0 }))).toEqual([0.5, 0.5, 0, 0]);
    expect(rounded(blendSpaceWeights(square, { x: 0, y: 1 }))).toEqual([0.75, 0, 0.25, 0]);
  });

  it("weighs a point inside a triangle by its barycentric coordinates, summing to 1", () => {
    const weights = blendSpaceWeights(square, { x: 1, y: 1 });
    expect(weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 9);
    // Whichever diagonal the square splits on, (1, 1) sits in a triangle with Idle at weight 0.5.
    expect(weights[0]).toBeCloseTo(0.5, 9);
  });

  it("clamps a point outside the axes onto the nearest edge", () => {
    expect(rounded(blendSpaceWeights(square, { x: 2, y: -10 }))).toEqual([0.5, 0.5, 0, 0]);
  });

  it("projects a point outside the samples' hull onto its nearest edge", () => {
    const triangle: BlendSpaceLayout = {
      axes: [{ min: 0, max: 4, wrap: false }, { min: 0, max: 4, wrap: false }],
      samples: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }],
    };
    // (4, 4) is off the hypotenuse; its nearest point there is (2, 2), between the two far corners.
    expect(rounded(blendSpaceWeights(triangle, { x: 4, y: 4 }))).toEqual([0, 0.5, 0.5]);
  });

  it("wraps an angle axis so -190° reads as 170°", () => {
    const directions: BlendSpaceLayout = {
      axes: [{ min: 0, max: 6, wrap: false }, direction],
      samples: [{ x: 0, y: -180 }, { x: 0, y: 180 }, { x: 6, y: -180 }, { x: 6, y: 180 }, { x: 0, y: 0 }, { x: 6, y: 0 }],
    };
    const wrapped = blendSpaceWeights(directions, { x: 3, y: -190 });
    const direct = blendSpaceWeights(directions, { x: 3, y: 170 });
    expect(rounded(wrapped)).toEqual(rounded(direct));
  });

  it("interpolates along the line when every sample is collinear", () => {
    const line: BlendSpaceLayout = {
      axes: [{ min: 0, max: 4, wrap: false }, { min: 0, max: 4, wrap: false }],
      samples: [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 4 }],
    };
    expect(blendSpaceTriangles(line)).toEqual([]);
    expect(rounded(blendSpaceWeights(line, { x: 3, y: 3 }))).toEqual([0, 0.5, 0.5]);
  });
});

describe("delaunayTriangles", () => {
  it("triangulates a square into two triangles that use all four corners", () => {
    const triangles = delaunayTriangles([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
    expect(triangles).toHaveLength(2);
    expect(new Set(triangles.flat())).toEqual(new Set([0, 1, 2, 3]));
  });

  it("covers a grid of nine points with eight triangles and no overlaps", () => {
    const points = [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => ({ x, y })));
    const triangles = delaunayTriangles(points);
    expect(triangles).toHaveLength(8);
    const area = triangles.reduce((sum, [a, b, c]) => {
      const pa = points[a]!;
      const pb = points[b]!;
      const pc = points[c]!;
      return sum + Math.abs((pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x)) / 2;
    }, 0);
    expect(area).toBeCloseTo(4, 9);
  });

  it("keeps the first of two samples on one position", () => {
    const triangles = delaunayTriangles([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
    expect(triangles).toHaveLength(1);
    expect(new Set(triangles.flat())).toEqual(new Set([0, 1, 3]));
  });
});

describe("nearestBlendSpaceSample", () => {
  // Idle at 0, Walk at 1, Run at 2 on a 0–2 Speed axis.
  const gait: BlendSpaceLayout = { axes: [{ min: 0, max: 2, wrap: false }], samples: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] };

  it.each([
    [0.2, 0],
    [0.6, 1],
    [1.7, 2],
    [5, 2],
  ])("picks the nearest sample at Speed %d", (x, expected) => {
    expect(nearestBlendSpaceSample(gait, { x, y: 0 }, null, 0)).toBe(expected);
  });

  it("keeps the playing sample until another is nearer by more than the hysteresis", () => {
    // At 0.55, Walk is 0.05 grid widths nearer than Idle: within a 0.1 hysteresis Idle keeps playing.
    expect(nearestBlendSpaceSample(gait, { x: 0.55, y: 0 }, 0, 0.1)).toBe(0);
    expect(nearestBlendSpaceSample(gait, { x: 0.7, y: 0 }, 0, 0.1)).toBe(1);
    expect(nearestBlendSpaceSample(gait, { x: 0.55, y: 0 }, null, 0.1)).toBe(1);
  });

  it("measures the short way round a wrapping axis, as for eight directions", () => {
    const eight: BlendSpaceLayout = {
      axes: [{ min: -180, max: 180, wrap: true }],
      samples: [-180, -135, -90, -45, 0, 45, 90, 135].map((x) => ({ x, y: 0 })),
    };
    expect(nearestBlendSpaceSample(eight, { x: 170, y: 0 }, null, 0)).toBe(0);
    expect(nearestBlendSpaceSample(eight, { x: 100, y: 0 }, null, 0)).toBe(6);
  });

  it("returns -1 without samples", () => {
    expect(nearestBlendSpaceSample({ axes: [{ min: 0, max: 1, wrap: false }], samples: [] }, { x: 0, y: 0 }, null, 0)).toBe(-1);
  });
});

describe("blendSpaceWeightsPrepared parity", () => {
  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  }

  const layouts: ReadonlyArray<{ name: string; layout: BlendSpaceLayout }> = [
    { name: "1D empty", layout: { axes: [speed], samples: [] } },
    { name: "1D lone", layout: { axes: [speed], samples: [{ x: 2.5, y: 0 }] } },
    {
      name: "1D unsorted with duplicates",
      layout: {
        axes: [speed],
        samples: [{ x: 6, y: 0 }, { x: 0, y: 0 }, { x: 3.5, y: 0 }, { x: 1.2, y: 0 }, { x: 3.5, y: 0 }],
      },
    },
    {
      name: "1D wrapping",
      layout: {
        axes: [direction],
        samples: [{ x: 90, y: 0 }, { x: -135, y: 0 }, { x: 0, y: 0 }, { x: 180, y: 0 }, { x: -45, y: 0 }],
      },
    },
    {
      name: "2D irregular hull (inside and outside)",
      layout: {
        axes: [{ min: -5, max: 5, wrap: false }, { min: -3, max: 7, wrap: false }],
        samples: [
          { x: -3, y: -1 },
          { x: 2, y: -2 },
          { x: 4, y: 2 },
          { x: 1, y: 5 },
          { x: -2, y: 4 },
          { x: 0, y: 1 },
          { x: 1.5, y: 0.5 },
        ],
      },
    },
    {
      name: "2D collinear",
      layout: {
        axes: [{ min: 0, max: 10, wrap: false }, { min: 0, max: 10, wrap: false }],
        samples: [{ x: 8, y: 8 }, { x: 1, y: 1 }, { x: 4, y: 4 }, { x: 6, y: 6 }],
      },
    },
    {
      name: "2D wrapping direction axis",
      layout: {
        axes: [speed, direction],
        samples: [
          { x: 0, y: -180 }, { x: 0, y: 180 }, { x: 6, y: -180 }, { x: 6, y: 180 },
          { x: 3, y: -90 }, { x: 3, y: 90 }, { x: 0, y: 0 }, { x: 6, y: 0 },
        ],
      },
    },
  ];

  it.each(layouts)("matches blendSpaceWeights exactly across 200 fuzzed points for $name", ({ layout }) => {
    const prepared = prepareBlendSpace(layout);
    const next = seeded(0x5eed1234);
    const axisX = layout.axes[0]!;
    const axisY = layout.axes[1] ?? { min: -1, max: 1, wrap: false };
    const spanX = axisX.max - axisX.min || 1;
    const spanY = axisY.max - axisY.min || 1;

    for (let i = 0; i < 200; i += 1) {
      // Sample wider than the axis bounds to hit clamping, wrapping, and outside-hull projection.
      const point = {
        x: axisX.min - spanX * 0.4 + next() * spanX * 1.8,
        y: axisY.min - spanY * 0.4 + next() * spanY * 1.8,
      };
      const expected = blendSpaceWeights(layout, point);
      const actual = blendSpaceWeightsPrepared(prepared, point);
      expect(actual).toHaveLength(expected.length);
      for (let k = 0; k < expected.length; k += 1) {
        expect(actual[k]).toBeCloseTo(expected[k]!, 12);
      }
    }
  });
});
