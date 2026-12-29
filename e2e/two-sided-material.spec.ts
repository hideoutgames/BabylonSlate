import { expect, test } from "@playwright/test";
import type { runTwoSidedProof } from "../apps/editor/src/testing/two-sided-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a two-sided Material is lit on the side the camera sees, on a mirrored mesh and mirrored thin instances too", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&twoSidedProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __twoSidedProof?: unknown }).__twoSidedProof === "function");
  const sides = await page.evaluate(() => (window as unknown as { __twoSidedProof: typeof runTwoSidedProof }).__twoSidedProof());
  expect(sides.length).toBe(6);
  for (const { side, brightness } of sides) expect.soft(brightness, side).toBeGreaterThan(150);
});
