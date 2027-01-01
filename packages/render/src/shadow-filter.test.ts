import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import type { AtlasCascadedShadowGenerator } from "./shadow-atlas";
import { SHADOW_KERNEL_BOX_TEXELS, shadowCascadeSoftening, shadowFilterFetches, shadowKernelRatio, shadowKernelTexels } from "./shadow-filter";

describe("shadow filter kernel", () => {
  it("holds the first cascade's width in the world: a view with coarser texels takes the nearest exact kernel no wider", () => {
    // [quality, texel ratio] → kernel width in texels: High aims at 7 × the ratio, Medium at 5 ×.
    const cases: ["medium" | "high", number, number][] = [
      ["high", 1, 7], ["high", 6 / 7, 7], ["high", 0.85, 5], ["high", 4 / 7, 5], ["high", 0.5, 3], ["high", 0.1, 3],
      ["medium", 1, 5], ["medium", 0.8, 5], ["medium", 0.79, 3], ["medium", 0.25, 3],
    ];
    expect(cases.map(([quality, ratio]) => shadowKernelTexels(quality, ratio))).toEqual(cases.map(([, , texels]) => texels));
    // Low takes the smallest exact kernel whatever the ratio.
    expect([shadowKernelTexels("low", 1), shadowKernelTexels("low", 0.2)]).toEqual([3, 3]);
  });

  it("reads the ratio on the coarser axis, never above 1, and 1 for an unknown extent", () => {
    expect(shadowKernelRatio({ x: 0.01, y: 0.01 }, { x: 0.02, y: 0.04 })).toBe(0.25);
    expect(shadowKernelRatio({ x: 0.04, y: 0.04 }, { x: 0.01, y: 0.01 })).toBe(1);
    expect(shadowKernelRatio({ x: 0.01, y: 0.01 }, { x: 0, y: 0 })).toBe(1);
  });

  it("counts the taps the light block reads per view, off a shadow's edge and at one", () => {
    expect([
      shadowFilterFetches("low", 1), shadowFilterFetches("medium", 1),
      shadowFilterFetches("high", 1), shadowFilterFetches("high", 0.7), shadowFilterFetches("high", 0.3),
    ].map(({ clear, edge }) => [clear, edge])).toEqual([[4, 4], [5, 9], [5, 21], [5, 9], [4, 4]]);
  });

  const scene = {} as Scene;
  it("widens a cascade's filter toward its end to the softness of the next one's, but not the last's, Low's or Contact Hardening's", () => {
    const map = (filteringQuality: number, useContactHardeningShadow = false) =>
      ({ tiles: [{}, {}, {}], cascadeEnds: [850, 1732, 5097], filteringQuality, useContactHardeningShadow, getLight: () => ({ getScene: () => scene }) }) as unknown as AtlasCascadedShadowGenerator;
    const ratios = [1, 0.5, 0.1], { 3: narrow } = SHADOW_KERNEL_BOX_TEXELS;
    const [first, firstFrom, second, secondFrom, last, lastFrom, ...rest] = shadowCascadeSoftening(map(ShadowGenerator.QUALITY_MEDIUM), ratios, []);
    // The next cascade's 3 × 3 kernel in this one's texels, half as wide: twice as many of them.
    expect(first).toBeCloseTo(narrow * 2, 5);
    expect(firstFrom).toBeCloseTo(722.5, 5);
    // Five times as many are more than sixteen taps can draw.
    expect(second).toBe(10.5);
    // Negative: the next cascade is read for every pixel there.
    expect(secondFrom).toBeCloseTo(-1472.2, 5);
    expect([last, lastFrom, ...rest]).toEqual([0, 0]);
    expect(shadowCascadeSoftening(map(ShadowGenerator.QUALITY_LOW), ratios, [])).toEqual([0, 0, 0, 0, 0, 0]);
    expect(shadowCascadeSoftening(map(ShadowGenerator.QUALITY_HIGH, true), ratios, [])).toEqual([0, 0, 0, 0, 0, 0]);
    // A next cascade as fine as this one is no softer.
    expect(shadowCascadeSoftening(map(ShadowGenerator.QUALITY_MEDIUM), [1, 1, 1], [])).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
