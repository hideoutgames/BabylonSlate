import { expect, test } from "@playwright/test";
import type { runCascadeBorderProof } from "../apps/editor/src/testing/shadow-cascade-border-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/**
 * What the sun's shadow does at the border between two cascades today, not what it should do: whoever makes the change
 * gentler changes these numbers. `ends` in metres, `strip` the depth the change takes in centimetres, `softer` how many
 * times wider the shadow's edge is past the border, `change` the mean jump of the thin casters' shadows there, as a
 * share of the whole step from sunlit to shadowed.
 */
const borders = [
  { level: "medium", border: 0, ends: 5.89, strip: 19, softer: [1.7, 2.4], change: [0.04, 0.07] },
  { level: "medium", border: 1, ends: 17.32, strip: 57, softer: [4.5, 6.5], change: [0.1, 0.18] },
  { level: "low", border: 0, ends: 6.84, strip: 24, softer: [2, 2.9], change: [0.05, 0.09] },
] as const;

for (const { level, border, ends, strip, softer, change } of borders)
  test(`at ${level} shadow quality the sun's shadow turns ${border ? "several times" : "about twice as"} soft within ${strip} cm of view depth, ${ends} m from the camera`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/?test=1&cascadeBorderProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __cascadeBorderProof?: unknown }).__cascadeBorderProof === "function");
    const result = await page.evaluate(([quality, index]) =>
      (window as unknown as { __cascadeBorderProof: typeof runCascadeBorderProof }).__cascadeBorderProof(quality, index), [level, border] as const);
    const end = result.cascades[border]!.end;
    expect(end / 100).toBeCloseTo(ends, 1);
    expect(result.blend).toBeCloseTo(strip, -1);
    const width = (from: number, to: number) => {
      const slices = result.edge.filter(({ depth, samples }) => depth >= from && depth < to && samples > 100).map(({ centimetres }) => centimetres).sort((a, b) => a - b);
      expect(slices.length).toBeGreaterThan(2);
      return slices[slices.length >> 1]!;
    };
    // The strip lies before the border.
    const ratio = width(end, end * 1.12) / width(end * 0.8, end - result.blend);
    expect(ratio).toBeGreaterThan(softer[0]);
    expect(ratio).toBeLessThan(softer[1]);
    expect(result.jump.points).toBeGreaterThan(300);
    expect(result.jump.change).toBeGreaterThan(change[0]);
    expect(result.jump.change).toBeLessThan(change[1]);
  });
