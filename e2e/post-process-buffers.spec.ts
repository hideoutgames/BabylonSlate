import { expect, test, type Page } from "@playwright/test";
import type { PostProcessBuffersShown, runPostProcessBuffersProof } from "../apps/editor/src/testing/post-process-buffers-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/** The proof's view (`POST_PROCESS_BUFFERS_VIEW`): a level camera 100 cm over the ground, 0.8 rad high, far plane 2000 cm. */
const SIZE = 128, HEIGHT = 100, HALF_FOV = 0.4, FAR = 2000;

/** The middle column's colour (0 to 1) at a row counted from the bottom. */
async function draw(page: Page, shows: PostProcessBuffersShown): Promise<(row: number) => number[]> {
  await page.goto("/?test=1&postProcessBuffersProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __postProcessBuffersProof?: unknown }).__postProcessBuffersProof === "function");
  const picture = await page.evaluate((wanted) =>
    (window as unknown as { __postProcessBuffersProof: typeof runPostProcessBuffersProof }).__postProcessBuffersProof(wanted), shows);
  expect(picture.problems).toEqual([]);
  expect.soft(picture.glError, "WebGL error").toBe(0);
  return (row) => {
    const at = (row * SIZE + SIZE / 2) * 4;
    return picture.pixels.slice(at, at + 3).map((byte) => byte / 255);
  };
}
/** How far along the view the ground lies under a row. */
const groundDistance = (row: number) => HEIGHT / (Math.tan(HALF_FOV) * (1 - (row + 0.5) / (SIZE / 2)));

/** Rows over the ground from the near edge to most of the way to the far plane. */
const GROUND_ROWS = [2, 30, 45, 52];
const SKY_ROW = 100;

test("a Post-Process Material reads the distance and depth of each point of a surface, and the far plane in the sky", async ({ page }) => {
  test.setTimeout(120_000);
  for (const shows of ["distance", "depth"] as const) {
    const at = await draw(page, shows);
    for (const row of GROUND_ROWS) expect(Math.abs(at(row)[0]! - groundDistance(row) / FAR), `${shows}, row ${row}`).toBeLessThan(0.012);
    expect(at(SKY_ROW)[0], shows).toBe(1);
  }
});

test("a Post-Process Material turns a surface's normal into the view of a rolled camera", async ({ page }) => {
  test.setTimeout(120_000);
  const at = await draw(page, "viewNormal");
  // Up, seen by a camera rolled by 30 degrees: half to its right, the rest up.
  for (const [axis, value] of [0.75, 0.5 + Math.cos(Math.PI / 6) / 2, 0.5].entries()) expect(Math.abs(at(GROUND_ROWS[1]!)[axis]! - value), `axis ${axis}`).toBeLessThan(0.02);
});

test("a Post-Process Material reads a surface's world normal, and none in the sky", async ({ page }) => {
  test.setTimeout(120_000);
  const at = await draw(page, "normal");
  for (const row of GROUND_ROWS) for (const [axis, value] of [0.5, 1, 0.5].entries()) expect(at(row)[axis]!).toBeCloseTo(value, 1);
  for (const value of at(SKY_ROW)) expect(value).toBeCloseTo(0.5, 1);
});
