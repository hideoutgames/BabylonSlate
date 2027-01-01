import { expect, test } from "@playwright/test";
import type { MaterialOverflowCase, runMaterialOverflowProof } from "../apps/editor/src/testing/material-overflow-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const divide = { a: [1], b: [0] };
const CASES: Record<string, MaterialOverflowCase> = {
  "a division by 0": { node: ["math.divide", divide], to: "baseColor" },
  "a division by 0 on a lit surface": { node: ["math.divide", divide], to: "emissive", lit: true },
  "a negative division by 0": { node: ["math.divide", { a: [-1], b: [0] }], to: "baseColor" },
  "Color Dodge under white": { node: ["color.blendColorDodge", { base: [0.7], blend: [1] }], to: "baseColor" },
  "Color Burn under black": { node: ["color.blendColorBurn", { base: [0.2], blend: [0] }], to: "baseColor" },
  "two additive surfaces": { node: ["math.divide", divide], to: "baseColor", blendMode: "additive", slabs: 2 },
};

// A half float ends at 65,504. Past it the scene's color is infinite, which Bloom spreads and the tone curve turns black.
test("a color past what the scene holds shows as bright as it can and glows, with Bloom and the Neutral curve on", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&materialOverflowProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __materialOverflowProof?: unknown }).__materialOverflowProof === "function");
  const read = await page.evaluate((cases) => (window as unknown as { __materialOverflowProof: typeof runMaterialOverflowProof }).__materialOverflowProof(cases), Object.values(CASES));
  const white = [255, 255, 255], black = [0, 0, 0];
  Object.keys(CASES).forEach((name, index) => {
    const dark = name.includes("negative") || name.includes("Burn");
    expect.soft(read[index], name).toEqual(dark ? { slab: black, glow: black, beyond: black } : { slab: white, glow: white, beyond: black });
  });
  console.log(JSON.stringify(Object.keys(CASES).map((name, index) => [name, read[index]])));
});
