import { describe, expect, it } from "vitest";
import {
  applyAffine2D,
  composeRenderTransform,
  invertAffine2D,
  multiplyAffine2D,
  normalizeRenderTransform,
  renderTransformOf,
  withRenderTransformValues,
} from "./render-transform";
import { normalizeActor } from "./scene";

const centred = { minX: -1, maxX: 1, minY: -1, maxY: 1 };
const close = (actual: readonly number[], expected: readonly number[]) =>
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 10));
const at = (transform: Parameters<typeof withRenderTransformValues>[1], x: number, y: number, rect = centred) =>
  applyAffine2D(composeRenderTransform(withRenderTransformValues(undefined, transform), rect), x, y);

describe("render transform data", () => {
  it("omits the block at defaults and keeps a moved pivot on its own", () => {
    expect(normalizeRenderTransform(undefined)).toBeUndefined();
    expect(normalizeRenderTransform({ scale: [1, 1], pivot: [0.5, 0.5] })).toBeUndefined();
    expect(normalizeRenderTransform({ pivot: [0, 0] })).toEqual({ translation: [0, 0], rotation: 0, scale: [1, 1], shear: [0, 0], pivot: [0, 0] });
  });

  it("reads vectors, drops non-finite values and clamps shear to ±89 degrees", () => {
    expect(renderTransformOf({ translation: { x: 2, y: -1 }, rotation: Number.NaN, scale: [3, "big"], shear: [120, -95] })).toEqual({
      translation: [2, -1], rotation: 0, scale: [3, 1], shear: [89, -89], pivot: [0.5, 0.5],
    });
  });

  it("is carried by actor normalization and dropped at defaults", () => {
    const actor = (renderTransform: unknown) => normalizeActor({ id: "a", classId: "SceneLayerActor", name: "A", parentId: null, components: [], folderId: null, renderTransform });
    expect(actor({ rotation: 15 }).renderTransform).toEqual({ translation: [0, 0], rotation: 15, scale: [1, 1], shear: [0, 0], pivot: [0.5, 0.5] });
    expect("renderTransform" in actor({ rotation: 0 })).toBe(false);
  });
});

describe("composeRenderTransform", () => {
  it("rotates counter-clockwise about the centre by default", () => {
    close(at({ rotation: 90 }, 2, 1, { minX: 0, maxX: 2, minY: 0, maxY: 2 }), [1, 2]);
  });

  it("puts pivot 0, 0 on the top-left corner and 1, 1 on the bottom-right", () => {
    const rect = { minX: 0, maxX: 2, minY: 0, maxY: 2 };
    close(at({ scale: [2, 2], pivot: [0, 0] }, 2, 0, rect), [4, -2]);
    close(at({ scale: [2, 2], pivot: [1, 1] }, 0, 2, rect), [-2, 4]);
  });

  it("shears as Unreal does: a positive Shear X slants the bottom edge right", () => {
    // kx = tan(45°) = 1: x' = x - y.
    close(at({ shear: [45, 0] }, 0, 1), [-1, 1]);
    close(at({ shear: [45, 0] }, 0, -1), [1, -1]);
    // ky = tan(45°) = 1: y' = y - x.
    close(at({ shear: [0, 45] }, 1, 0), [1, -1]);
  });

  it("scales, then shears, then rotates, then translates", () => {
    close(at({ scale: [2, 1], rotation: 90 }, 1, 0), [0, 2]);
    // Shear before rotation: (0, 1) shears to (-1, 1), which turns to (-1, -1).
    close(at({ shear: [45, 0], rotation: 90 }, 0, 1), [-1, -1]);
    // Translation along the frame's axes after the rotation about the pivot.
    close(at({ rotation: 90, translation: [3, 0] }, 1, 0), [3, 1]);
  });

  it("composes and inverts", () => {
    const m = composeRenderTransform(withRenderTransformValues(undefined, { rotation: 30, scale: [2, 0.5], shear: [10, -20], translation: [1, 2] }), centred);
    const inverse = invertAffine2D(m)!;
    close(multiplyAffine2D(inverse, m), [1, 0, 0, 1, 0, 0]);
    expect(invertAffine2D(composeRenderTransform(withRenderTransformValues(undefined, { scale: [0, 1] }), centred))).toBeNull();
  });
});
