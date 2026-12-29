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
