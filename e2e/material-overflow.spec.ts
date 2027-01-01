import { expect, test } from "@playwright/test";
import type { MaterialOverflowCase, runMaterialOverflowProof } from "../apps/editor/src/testing/material-overflow-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const divide = { a: [1], b: [0] }, negative = { a: [-50_000], b: [1] }, burn = { base: [0.2], blend: [0] };
/**
 * As bright as the screen shows, and a glow around it. A sum past a half float is infinite on a GPU, and no number in the
 * software renderer, which is read as black: there only what it does to its surroundings is told.
 */
const BRIGHT: Record<string, MaterialOverflowCase> = {
  "a division by 0": { node: ["math.divide", divide], to: "baseColor" },
  "a division by 0 on a lit surface": { node: ["math.divide", divide], to: "emissive", lit: true },
  "Color Dodge under white": { node: ["color.blendColorDodge", { base: [0.7], blend: [1] }], to: "baseColor" },
  "two additive surfaces": { node: ["math.divide", divide], to: "baseColor", blendMode: "additive", slabs: 2 },
};
/** Black, and what is around it as it was: the blurs of Bloom spread an invalid color over all they reach. */
const DARK: Record<string, MaterialOverflowCase> = {
  "a negative division by 0": { node: ["math.divide", { a: [-1], b: [0] }], to: "baseColor", around: 0.5 },
  "Color Burn under black": { node: ["color.blendColorBurn", burn], to: "baseColor", around: 0.5 },
  "two additive surfaces below 0": { node: ["math.multiply", negative], to: "baseColor", blendMode: "additive", slabs: 2, around: 0.5 },
  "two additive surfaces of a negative division by 0": { node: ["math.divide", { a: [-1], b: [0] }], to: "baseColor", blendMode: "additive", slabs: 2, around: 0.5 },
  "Color Burn that multiplies something bright": { node: ["color.blendColorBurn", burn], to: "baseColor", blendMode: "multiply", around: 0.5, behind: 2 },
  "the logarithm of a negative number": { node: ["math.log10", { value: [-1] }], to: "baseColor", around: 0.5 },
};

// A half float ends at 65,504. Past it the scene's color is infinite, which Bloom spreads and the tone curve turns black.
for (const fogged of [false, true]) {
  test(`colors past what the scene holds stay where they are, with Bloom and the Neutral curve on${fogged ? " and volumetric lighting" : ""}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/?test=1&materialOverflowProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __materialOverflowProof?: unknown }).__materialOverflowProof === "function");
    const draw = (cases: Record<string, MaterialOverflowCase>) => page.evaluate(({ cases, fogged }) =>
      (window as unknown as { __materialOverflowProof: typeof runMaterialOverflowProof }).__materialOverflowProof(cases, fogged), { cases: Object.values(cases), fogged });
    const white = [255, 255, 255], black = [0, 0, 0];
    const bright = await draw(BRIGHT);
    Object.entries(BRIGHT).forEach(([name, { slabs }], index) => {
      const shown = slabs ? bright[index]!.slab : white;
      expect.soft(bright[index], name).toEqual({ slab: shown, glow: shown, beyond: black });
    });
    const dark = await draw(DARK);
    Object.keys(DARK).forEach((name, index) => {
      const { slab, glow, beyond } = dark[index]!;
      expect.soft(beyond[0], `${name}, around it`).toBeGreaterThan(100);
      // The encoding for the display dithers by a step.
      glow.forEach((byte, channel) => expect.soft(Math.abs(byte - beyond[channel]!), `${name}, beside it: ${glow} for ${beyond}`).toBeLessThanOrEqual(1));
      expect.soft(slab, name).toEqual(black);
    });
  });
}
