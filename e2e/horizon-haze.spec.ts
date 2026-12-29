import { expect, test } from "@playwright/test";
import type { HorizonView, runHorizonHazeProof } from "../apps/editor/src/testing/horizon-haze-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

// HAPTIC_RENDER_NATIVE_GPU=1 keeps the project's launch arguments, for a run on this machine's GPU.
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1") test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const VIEWS: HorizonView[] = [
  // The sun low, where fog and sky differ most: beside it, where the fog is brightest against the sky, and away from it.
  { sun: 8, beside: 15 }, { sun: 8, beside: 60 }, { sun: 8, beside: 100 }, { sun: 8, beside: 170 },
  { sun: 20, beside: 60 }, { sun: 35, beside: 100 }, { sun: 60, beside: 100 },
  // Views without a tone curve after the sky, whose fog is as shown already.
  { sun: 8, beside: 60, look: { mode: "pbr", pipeline: "displaySpace" } }, { sun: 20, beside: 60, look: { mode: "cel", pipeline: "displaySpace" } },
];

/** Fog between none and whole, by its density: what it leaves of ground 1 km out, by hand from exp(-(density x distance)^2) decoded from sRGB. */
const THIN_FOG: ReadonlyArray<{ density: number; kept: number }> = [
  { density: 0.000001, kept: 0.978 }, { density: 0.000004, kept: 0.695 }, { density: 0.00001, kept: 0.111 },
];

/** Fog that keeps its own Fog Color: near the sky's, and in a view without a tone curve. */
const OWN_FOG: HorizonView[] = [
  { sun: 35, beside: 100, settings: { fogMatchesSky: false, fogColor: [0.75, 0.85, 0.95] } },
  { sun: 20, beside: 60, settings: { fogMatchesSky: false, fogColor: [0.75, 0.85, 0.95] }, look: { mode: "cel", pipeline: "displaySpace" } },
];

test("fogged ground ends in the sky without a line or an edge above it, and fog changes nothing else the sky shows or lights", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?test=1&horizonHazeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __horizonHazeProof?: unknown }).__horizonHazeProof === "function");
  const { measured, unfogged, light } = await page.evaluate((views) =>
    (window as unknown as { __horizonHazeProof: typeof runHorizonHazeProof }).__horizonHazeProof(views), VIEWS);
  expect(measured).toHaveLength(VIEWS.length);
  measured.forEach(({ line, blend, above }, index) => {
    const view = JSON.stringify(VIEWS[index]);
    // One level is the least a picture changes by. The mean over the view's width resolves less, to about a fifth.
    expect(line, `the step where the ground ends, ${view}`).toBeLessThanOrEqual(1.2);
    expect(blend, `the steepest change of the sky over it, ${view}`).toBeLessThanOrEqual(1.2);
    expect(above, `channels changed above the haze, ${view}`).toBe(0);
  });
  // Fog off, and fog of no density: every pixel as the sky draws without the haze.
  expect(unfogged).toEqual([0, 0]);
  expect(light.texels).toBeGreaterThan(0);
  expect(light.differing).toBe(0);
});

test("thin fog hazes the sky as little as the far ground, from nothing at no density", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?test=1&horizonHazeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __horizonHazeProof?: unknown }).__horizonHazeProof === "function");
  const { measured } = await page.evaluate((views) =>
    (window as unknown as { __horizonHazeProof: typeof runHorizonHazeProof }).__horizonHazeProof(views),
  THIN_FOG.map(({ density }): HorizonView => ({ sun: 8, beside: 60, settings: { fogMode: "exponentialSquared", fogDensity: density } })));
  const [thinnest, thin, dense] = measured.map(({ hazed }) => hazed);
  // Whole fog changes this sky by dozens of levels.
  expect(thinnest).toBeLessThanOrEqual(3);
  expect(thin).toBeGreaterThan(thinnest! + 5);
  expect(dense).toBeGreaterThan(thin! + 5);
  measured.forEach(({ line, bare }, index) => {
    // The ground's own step against the sky without fog, as much of it as the fog leaves, in display colour.
    expect(line, `the step at density ${THIN_FOG[index]!.density}`).toBeLessThanOrEqual(bare * THIN_FOG[index]!.kept ** (1 / 2.4) + 1.2);
  });
});

test("the clouds of a sunset stand out as much through the haze as without fog", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?test=1&horizonHazeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __horizonHazeProof?: unknown }).__horizonHazeProof === "function");
  // Beside the sun and, on its other side, a cloud nearer the horizon, where the haze is thicker.
  const { measured } = await page.evaluate((views) =>
    (window as unknown as { __horizonHazeProof: typeof runHorizonHazeProof }).__horizonHazeProof(views),
  [{ sun: 3, beside: 10, clouds: true }, { sun: 3, beside: -20, clouds: true }] satisfies HorizonView[]);
  expect(measured).toHaveLength(2);
  for (const { clouds } of measured) {
    expect(clouds!.unhazed).toBeGreaterThan(50_000);
    expect(clouds!.fogged / clouds!.unhazed).toBeGreaterThan(0.9);
  }
});

test("the sky meets fog that keeps its own Fog Color too", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?test=1&horizonHazeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __horizonHazeProof?: unknown }).__horizonHazeProof === "function");
  const { measured } = await page.evaluate((views) =>
    (window as unknown as { __horizonHazeProof: typeof runHorizonHazeProof }).__horizonHazeProof(views), OWN_FOG);
  expect(measured).toHaveLength(OWN_FOG.length);
  measured.forEach(({ line, above }, index) => {
    expect(line, `the step where the ground ends, ${JSON.stringify(OWN_FOG[index])}`).toBeLessThanOrEqual(1.2);
    expect(above).toBe(0);
  });
});
