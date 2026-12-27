import { expect, test, type Page } from "@playwright/test";
import type * as PixelArtProof from "../apps/editor/src/testing/pixel-art-shimmer-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

/**
 * Pixel Art fixed to the world through the production frame graph (`pixel-art-world-proof.ts`), held against the style
 * fixed to the screen. On the software rasteriser like every functional proof.
 */
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Host = { __pixelArtProof: typeof PixelArtProof };

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && /shader|VALIDATE_STATUS|INVALID_|ERROR: 0:|context lost|feedback loop/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/?test=1&pixelArtProof=1");
  await page.waitForFunction(() => typeof (window as unknown as Partial<Host>).__pixelArtProof?.runWorldMotion === "function");
  return errors;
}

type Request = Parameters<typeof PixelArtProof.runWorldMotion>[0];
const measure = (page: Page, request: Request) => page.evaluate((sent) => (window as unknown as Host).__pixelArtProof.runWorldMotion(sent), request);

test("fixed to the world, things keep their edges while the camera moves sideways, and go where they should", async ({ page }, testInfo) => {
  test.setTimeout(900_000);
  const errors = await open(page);
  const size = { width: 960, height: 720, frames: 24, marks: ["ball", "post 6", "tower"] };
  const screen = await measure(page, { style: "screen", motion: "pan", ...size }), world = await measure(page, { style: "world", motion: "pan", ...size });
  await testInfo.attach("pixel-art-world-pan", { body: JSON.stringify({ screen, world }, null, 2), contentType: "application/json" });
  console.log(`pixel art, world pan: ${JSON.stringify({ screen, world })}`);
  expect(errors).toEqual([]);
  expect([screen.glError, world.glError]).toEqual([0, 0]);
  // The screen's grid draws an edge on new pixels as it moves.
  for (const mark of ["ball", "post 6"]) expect(screen.edges[mark]).toBeGreaterThan(1.5);
  // Of an object small enough for a grid of its own, nothing but its own turning towards the camera is left.
  expect(world.edges.ball).toBeLessThan(screen.edges.ball! / 3);
  expect(world.edges["post 6"]).toBeLessThan(screen.edges["post 6"]! / 3);
  // It slides evenly: a picture that stepped by whole game pixels, or swayed with another distance, would not.
  for (const mark of ["ball", "tower"]) expect(world.travel[mark]).toBeLessThan(0.25);
});

test("fixed to the world, a walking skinned character the camera follows is as steady as fixed to the screen", async ({ page }, testInfo) => {
  test.setTimeout(900_000);
  const errors = await open(page);
  const request = { motion: "walk" as const, width: 960, height: 720, frames: 16, marks: ["walker"] };
  const screen = await measure(page, { style: "screen", ...request }), world = await measure(page, { style: "world", ...request });
  await testInfo.attach("pixel-art-world-walk", { body: JSON.stringify({ screen, world }, null, 2), contentType: "application/json" });
  console.log(`pixel art, world walk: ${JSON.stringify({ screen, world })}`);
  expect(errors).toEqual([]);
  // The character stands nearly still in the view while the world goes by, with its grid on the border of two pixels of
  // the screen: a grid that took one and the other in turn changed four edge pixels in a hundred every frame.
  expect(world.edges.walker).toBeLessThan(screen.edges.walker! + 1.5);
  expect(world.travel.walker).toBeLessThan(0.15);
});

test("fixed to the world, an outline follows a straight edge whole, and an unchanged view repeats", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const { picture, ...edges } = await page.evaluate(() => (window as unknown as Host).__pixelArtProof.runPixelArtOutlineEdges({ style: "world" }));
  await testInfo.attach("outline-edges-world.png", { body: Buffer.from(picture.slice(picture.indexOf(",") + 1), "base64"), contentType: "image/png" });
  const settled = await page.evaluate(() => (window as unknown as Host).__pixelArtProof.runWorldRest());
  await testInfo.attach("pixel-art-world-still", { body: JSON.stringify({ edges, settled }, null, 2), contentType: "application/json" });
  console.log(`pixel art, world outline: ${JSON.stringify({ edges, settled })}`);
  expect(errors).toEqual([]);
  expect(edges.glError).toBe(0);
  for (const edge of [edges.top, edges.foot]) {
    expect(edge.columns).toBeGreaterThan(20);
    expect(edge.share).toBeGreaterThan(0.95);
  }
  expect(edges.fadedOut.share).toBe(0);
  // The ball, the fence's posts and the far tower go by grids of their own; the ground and the wall by the world's blocks.
  expect(settled.owned / settled.pixels).toBeGreaterThan(0.02);
  expect(settled.owned / settled.pixels).toBeLessThan(0.5);
  // A view at rest can be held: its picture stops changing.
  expect(settled.settledAfter).toBeLessThanOrEqual(6);
  expect(settled.repeats).toBe(true);
});
