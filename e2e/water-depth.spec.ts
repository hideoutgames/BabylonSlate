import { expect, test } from "@playwright/test";
import type { runWaterDepthProof } from "../apps/editor/src/testing/water-depth-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("Water Depth Fade measures the floor it sees near a steep edge, and estimates by the bank only over nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&waterDepthProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __waterDepthProof?: unknown }).__waterDepthProof === "function");
  const { nothing, overFloor } = await page.evaluate(() =>
    (window as unknown as { __waterDepthProof: typeof runWaterDepthProof }).__waterDepthProof());
  // Red is Depth, green what 100 cm reads as and blue 68 cm, the bank's estimate 2.6 m from the edge of a body 150 deep.
  for (const [, floor, estimate] of [nothing, overFloor]) expect(floor! - estimate!).toBeGreaterThan(15);
  expect(Math.abs(overFloor[0]! - overFloor[1]!)).toBeLessThanOrEqual(3);
  expect(Math.abs(nothing[0]! - nothing[2]!)).toBeLessThanOrEqual(3);
});
