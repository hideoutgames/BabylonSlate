import { expect, test, type Page } from "@playwright/test";
import type { MaterialOcclusionCase, runMaterialOcclusionProof } from "../apps/editor/src/testing/material-occlusion-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

async function draw(page: Page, cases: readonly MaterialOcclusionCase[]): Promise<number[][]> {
  if (!page.url().includes("materialOcclusionProof")) {
    await page.goto("/?test=1&materialOcclusionProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __materialOcclusionProof?: unknown }).__materialOcclusionProof === "function");
  }
  return page.evaluate((wanted) => (window as unknown as { __materialOcclusionProof: typeof runMaterialOcclusionProof }).__materialOcclusionProof(wanted), cases);
}
/** Linear: what a typed color is lit with. */
const linear = (value: number) => ((value + 0.055) / 1.055) ** 2.4;
/** What is left of ambient light in a crease of that color, with the light its walls pass on. */
const bounces = (color: number, open: number) => Math.max(open, ((open * (2.0404 * color - 0.3324) + (-4.7951 * color + 0.6417)) * open + (2.7552 * color + 0.6903)) * open);

const MATTE = { baseColor: [0.9, 0.6, 0.3], metallic: [0], specular: [0], roughness: [1] };
const METAL = { baseColor: [0.9, 0.6, 0.3], metallic: [1], roughness: [0.7] };

test("Ambient Occlusion darkens the fill light and the environment, and no light that has a direction", async ({ page }) => {
  test.setTimeout(120_000);
  // CEL's deepest shade, which its Shadow Strength sets, is never black.
  const [shade] = await draw(page, [{ mode: "cel", light: "none", inputs: MATTE }]);
  expect(Math.min(...shade!)).toBeGreaterThan(0);
  for (const mode of ["pbr", "cel"] as const) for (const light of ["sun", "point", "fill", "environment"] as const) {
    const [open, half, shut] = await draw(page, [1, 0.5, 0].map((value) => ({ mode, light, inputs: { ...MATTE, ambientOcclusion: [value] } })));
    const at = `${light} in ${mode}`;
    expect(Math.min(...open!), at).toBeGreaterThan(0.01);
    if (light === "sun" || light === "point") expect([half, shut], at).toEqual([open, open]);
    else {
      // A sky lends the shade its color, and then the shade is as dark but not the same.
      if (mode === "pbr") expect(shut, at).toEqual([0, 0, 0]);
      else if (light === "fill") expect(shut, at).toEqual(shade);
      for (const [channel, value] of half!.entries()) {
        expect(value, at).toBeLessThan(open![channel]!);
        // CEL draws the environment in bands, so less of it can be the lowest band already.
        if (mode === "cel" && light === "environment") expect(value, at).toBeGreaterThanOrEqual(shut![channel]!);
        else expect(value, at).toBeGreaterThan(shut![channel]!);
      }
    }
  }
});

test("Ambient Occlusion leaves a bright color more light in a crease than a dark one, and a metal less of its reflection", async ({ page }) => {
  test.setTimeout(120_000);
  const share = async (light: MaterialOcclusionCase["light"], inputs: Record<string, number[]>, value: number) => {
    const [open, occluded] = await draw(page, [1, value].map((ambientOcclusion) => ({ light, inputs: { ...inputs, ambientOcclusion: [ambientOcclusion] } })));
    return occluded!.map((lit, channel) => lit / open![channel]!);
  };
  for (const value of [0.3, 0.6]) {
    for (const [channel, kept] of (await share("fill", MATTE, value)).entries()) expect(Math.abs(kept - bounces(linear(MATTE.baseColor[channel]!), value)), `fill ${value}`).toBeLessThan(0.03);
    // Head-on, at Roughness 0.7: what a rough reflection keeps, then the bounces in the metal's own color.
    const open = Math.min(Math.max((1 + value) ** (0.7 * 0.7 + 0.0005) - 1 + value, 0), 1);
    for (const [channel, kept] of (await share("environment", METAL, value)).entries()) expect(Math.abs(kept - bounces(linear(METAL.baseColor[channel]!), open)), `metal ${value}`).toBeLessThan(0.03);
  }
});

test("Ambient Occlusion never adds light, also on a color above 1, which keeps as much as white does", async ({ page }) => {
  test.setTimeout(120_000);
  // Typed 1.353: twice as bright as white in linear light.
  const bright = [1.353, 1.353, 1.353];
  expect(linear(bright[0]!)).toBeCloseTo(2, 2);
  for (const [light, inputs] of [["fill", { ...MATTE, baseColor: bright }], ["environment", { ...MATTE, baseColor: bright }], ["environment", { ...METAL, baseColor: bright }]] as const) {
    const [open, ...occluded] = await draw(page, [1, 0.7, 0.5, 0.3].map((value) => ({ light, dim: 0.4, inputs: { ...inputs, ambientOcclusion: [value] } })));
    const at = `${light}, metallic ${inputs.metallic[0]}`;
    expect(Math.max(...open!), at).toBeLessThan(0.95);
    for (const [index, value] of [0.7, 0.5, 0.3].entries()) {
      const kept = occluded[index]![0]! / open![0]!;
      expect(kept, `${at}, ${value}`).toBeLessThanOrEqual(1);
      if (!inputs.metallic[0]) expect(Math.abs(kept - bounces(1, value)), `${at}, ${value}`).toBeLessThan(0.03);
    }
  }
});

test("Emissive shows whole where nothing else does, and the project's own Ambient Occlusion multiplies the Material's once", async ({ page }) => {
  test.setTimeout(120_000);
  const [glow, lit] = await draw(page, [{ light: "environment", inputs: { ...MATTE, emissive: [0.5, 0.2, 0.1], ambientOcclusion: [0] } }, { light: "environment", inputs: { ...MATTE, emissive: [0.5, 0.2, 0.1], baseColor: [0, 0, 0], environmentInfluence: [0] } }]);
  expect(glow).toEqual(lit);
  const crease = (value: number, screen: "screen" | "plain"): MaterialOcclusionCase => ({ light: "environment", crease: screen, inputs: { ...MATTE, ambientOcclusion: [value] } });
  const [open, openScreen, half, halfScreen] = await draw(page, [crease(1, "plain"), crease(1, "screen"), crease(0.5, "plain"), crease(0.5, "screen")]);
  let darkened = 0, apart = 0;
  for (const [index, value] of open!.entries()) {
    // Too dark a pixel has too few steps of 8 bits to divide by.
    if (half![index]! < 0.05) continue;
    const alone = openScreen![index]! / value, both = halfScreen![index]! / half![index]!;
    if (alone < 0.9) darkened += 1;
    if (Math.abs(alone - both) > 0.06) apart += 1;
  }
  expect(darkened).toBeGreaterThan(500);
  expect(apart).toBe(0);
});
