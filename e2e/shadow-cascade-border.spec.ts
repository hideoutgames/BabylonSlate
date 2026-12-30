import { expect, test } from "@playwright/test";
import type { runCascadeBorderProof } from "../apps/editor/src/testing/shadow-cascade-border-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/**
 * What the sun's shadow does at the border between two cascades, small enough not to show in a walk through it: `ends`
 * in metres, `strip` the depth over which one cascade is mixed into the next in centimetres, `softer` how many times
 * wider the shadow's edge may be past the border than before it, `change` the most the thin casters' shadows may jump
 * there on average, as a share of the whole step from sunlit to shadowed. Medium's third cascade is half as large, so
 * the second one's edges cannot widen all the way to its: that border is softened, not gone.
 */
const borders = [
  { level: "medium", border: 0, ends: 8.5, strip: 65, softer: 1.25, change: 0.035 },
  { level: "medium", border: 1, ends: 17.32, strip: 88, softer: 3, change: 0.13 },
  { level: "low", border: 0, ends: 8.67, strip: 86, softer: 1.3, change: 0.04 },
  { level: "high", border: 0, ends: 9.66, strip: 77, softer: 1.3, change: 0.035 },
  { level: "ultra", border: 0, ends: 10.87, strip: 89, softer: 1.3, change: 0.035 },
] as const;

for (const { level, border, ends, strip, softer, change } of borders)
  test(`at ${level} shadow quality the sun's shadow changes no more than a little where cascades meet ${ends} m from the camera`, async ({ page }) => {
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
      expect(slices.length).toBeGreaterThan(1);
      return slices[slices.length >> 1]!;
    };
    // The strip lies before the border, and before it the last of where the edge widens.
    const ratio = width(end, end * 1.12) / width(Math.min(end * 0.88, end * 0.94 - result.blend), end - result.blend);
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(softer);
    expect(result.jump.points).toBeGreaterThan(300);
    expect(result.jump.change).toBeLessThan(change);
  });
