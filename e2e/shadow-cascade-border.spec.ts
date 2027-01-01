import { expect, test } from "@playwright/test";
import type { runCascadeBorderProof, runCascadeReadsProof } from "../apps/editor/src/testing/shadow-cascade-border-proof";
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
  { level: "medium", border: 0, ends: 8.5, strip: 65, softer: 1.3, change: 0.035 },
  { level: "medium", border: 1, ends: 17.32, strip: 88, softer: 3, change: 0.13 },
  { level: "low", border: 0, ends: 8.67, strip: 86, softer: 1.5, change: 0.04 },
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

/**
 * How often a pixel reads the sun's shadow map, per cascade and band of view depth: at a shadow's edge, and where it is
 * wholly lit or wholly shadowed. A cascade starts with its own kernel; from 85% of its end its widened filter takes nine taps,
 * then sixteen once it is wider than 7 texels; over the last tenth of its length an edge reads the next cascade's four
 * besides, and a pixel off an edge only where the filter would have to widen past its most (9 and 12).
 */
const reads = {
  low: [[[9, 5], [9, 5], [13, 5], [20, 8]], [[4, 4], [9, 5], [16, 8], [20, 12]], [[4, 4]]],
  medium: [[[9, 5], [9, 5], [13, 5]], [[4, 4], [9, 5], [16, 8], [20, 12]], [[4, 4], [9, 5], [13, 5], [20, 8]], [[4, 4]]],
  high: [[[21, 5], [9, 5], [13, 5]], [[4, 4], [9, 5], [16, 8], [20, 8]], [[4, 4], [9, 5], [13, 9], [20, 12]], [[4, 4]]],
  ultra: [[[21, 5], [9, 5], [13, 5], [20, 8]], [[4, 4], [9, 5], [16, 8], [20, 12]], [[4, 4], [9, 5], [13, 9], [20, 12]], [[4, 4]]],
} as const;

for (const [level, cappedSkip] of [["low", false], ["medium", false], ["high", false], ["ultra", false], ["medium", true]] as const)
  test(`at ${level} shadow quality a pixel reads the sun's shadow map as often as the lights readout says${cappedSkip ? ", with the next cascade left out where the filter is capped too" : ""}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/?test=1&cascadeBorderProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __cascadeReadsProof?: unknown }).__cascadeReadsProof === "function");
    const result = await page.evaluate(([quality, skip]) =>
      (window as unknown as { __cascadeReadsProof: typeof runCascadeReadsProof }).__cascadeReadsProof(quality, skip), [level, cappedSkip] as const);
    const expected = reads[level].map((bands) => bands.map(([edge, clear]) => [edge, cappedSkip && clear === 12 ? 8 : clear] as const));
    expect(result.reads.map((bands) => bands.map(({ edge, clear }) => [edge, clear]))).toEqual(expected);
    result.counted.slice(0, -1).forEach((bands, cascade) => bands.forEach((band, index) => {
      const [edge, clear] = expected[cascade]![index]!, where = `cascade ${cascade}, band ${index}`;
      // A band a few centimetres deep holds no pixel away from its ends.
      const deep = (result.reads[cascade]![index + 1]?.from ?? result.ends[cascade]!) - result.reads[cascade]![index]!.from;
      if (deep < 20) return;
      // Where both are read for every pixel, one this cascade finds whole may still be partly lit by the next: the rim it would lack.
      const readsBoth = clear === 9 || clear === 12;
      const between = Object.keys(band.between).map(Number);
      expect(between, `${where}, at an edge`).toContain(edge);
      expect(between.filter((count) => count !== edge && !(readsBoth && count === clear)), `${where}, at an edge`).toEqual([]);
      // Low's filter falls so little short that its rim may be thinner than a pixel.
      if (readsBoth && level !== "low") expect(band.between[clear], `${where}, the rim`).toBeGreaterThan(0);
      // The first taps may disagree over a texel the box does not cover: then the cascade's own others are read too, never the next one's.
      const own = (edge === 13 || edge === 20) && !readsBoth ? edge - 4 : edge;
      for (const [kind, tally] of [["lit", band.lit], ["shadowed", band.shadowed]] as const) {
        const pixels = Object.values(tally).reduce((sum, count) => sum + count, 0);
        // Seventy metres away and more the next cascade's edges are wider than the wall's shadow: where both are read, none of it is whole.
        if (kind === "shadowed" && readsBoth && cascade === 2 && pixels === 0) continue;
        expect(tally[clear]! / pixels, `${where}, wholly ${kind}`).toBeGreaterThan(0.9);
        expect(Math.max(...Object.keys(tally).map(Number)), `${where}, wholly ${kind}`).toBeLessThanOrEqual(own);
      }
    }));
  });
