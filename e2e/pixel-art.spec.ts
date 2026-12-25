import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type * as PixelArtProof from "../apps/editor/src/testing/pixel-art-shimmer-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

/**
 * Pixel Art through the production frame graph (`pixel-art-shimmer-proof.ts`). The measurements run on the software
 * rasteriser like every functional proof; `HAPTIC_RENDER_NATIVE_GPU=1` with the perf configuration's `perf-gpu` project
 * runs them on the machine's GPU, which is what the frame times of the cost report mean:
 *   HAPTIC_RENDER_NATIVE_GPU=1 HAPTIC_PIXEL_ART_REPORT=<absolute folder> pnpm run test:e2e e2e/pixel-art.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu
 * `HAPTIC_PIXEL_ART_REPORT` names a folder the last test writes its pictures and numbers into; without it that test is
 * skipped.
 */
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof PixelArtProof;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|feedback loop/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&pixelArtProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __pixelArtProof?: Proof }).__pixelArtProof?.runPixelArtShimmer === "function");
  return errors;
}

const LOOKS = ["oneSample", "average", "voteOnly", "final"] as const;
const MOTIONS = ["pan", "dolly", "orbit"] as const;

test("a moving Pixel Art picture flickers far less than one sample a game pixel, near what an average does", async ({ page }, testInfo) => {
  test.setTimeout(900_000);
  const errors = await open(page);
  const rows: Awaited<ReturnType<Proof["runPixelArtShimmer"]>>[] = [];
  for (const motion of MOTIONS) for (const look of LOOKS) {
    rows.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(request),
    { look, motion, samples: 4, filter: "nearest" as const, frames: 48 }));
  }
  // Fewer samples a side, as a device with less to spend draws it.
  for (const samples of [2, 3]) for (const motion of MOTIONS) {
    rows.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(request),
    { look: "final" as const, motion, samples, filter: "nearest" as const, frames: 48 }));
  }
  await testInfo.attach("pixel-art-shimmer", { body: JSON.stringify(rows, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  const flickers = (look: string, samples = 4) => rows.filter((row) => row.look === look && row.samples === samples)
    .reduce((sum, row) => sum + row.flickersPerThousand, 0) / MOTIONS.length;
  // One sample a game pixel is what a picture drawn at the game's size, enlarged, shows.
  expect(flickers("oneSample")).toBeGreaterThan(1);
  expect(flickers("final")).toBeLessThan(flickers("oneSample") * 0.25);
  // Choosing by surface, fading where nothing has a majority and remembering beat the plain vote.
  expect(flickers("final")).toBeLessThan(flickers("voteOnly") * 0.6);
  // And every sample count stays far below one sample.
  for (const samples of [2, 3]) expect(flickers("final", samples)).toBeLessThan(flickers("oneSample") * 0.5);
});

test("every color of the picture comes from its block's samples, also right after a cut, and an unchanged view repeats", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const results: Awaited<ReturnType<Proof["runPixelArtColors"]>>[] = [];
  for (const samples of [2, 3, 4]) {
    results.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtColors(request), { samples, filter: "nearest" as const }));
  }
  await testInfo.attach("pixel-art-colors", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  for (const result of results) {
    // Nothing remembered from the view before the cut shows, and nothing is invented.
    expect({ samples: result.samples, afterCut: result.afterCut.outside, settled: result.settled.outside }).toEqual({ samples: result.samples, afterCut: 0, settled: 0 });
    // Hard pixels: most are one of their samples' colors, which an average's are not along any edge.
    expect(result.settled.ofASample).toBeGreaterThan(0.9);
    expect(result.settled.ofASample).toBeGreaterThan(result.average.ofASample + 0.03);
    // The memory settles within a few frames, and then every frame is the same picture: a view at rest can be held.
    expect(result.settledAfter).toBeLessThanOrEqual(4);
    expect(result.repeats).toBe(true);
  }
});

test("the picture lies on the output where the game's projection says, with its last row and column cut off", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const result = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPlacement());
  await testInfo.attach("pixel-art-placement", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  expect(result.grid).toMatchObject({ pixel: 8, width: 81, height: 46 });
  // Within half a game pixel of where the game's own projection puts each sphere: the corner one, 7 output pixels from
  // the picture's overhang, lands 6 away without the picture's wider projection.
  for (const error of result.errors) expect(error).toBeLessThan(3);
  expect({ firstBlockFlat: result.firstBlockFlat, blocksFlat: result.blocksFlat }).toEqual({ firstBlockFlat: true, blocksFlat: true });
});

test("off draws the frame it drew before: no Pixel Art task, target or shader", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const cost = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtCost(
    { width: 640, height: 360, rows: 90, samples: 4, frames: 4 }));
  await testInfo.attach("pixel-art-cost", { body: JSON.stringify(cost, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  expect(cost.off.tasks.filter((name) => /pixel art/i.test(name))).toEqual([]);
  expect(cost.off.shaders).toEqual([]);
  expect(cost.on.tasks.filter((name) => /pixel art/i.test(name))).toEqual(["Scene Effects Pixel Art Resolve", "Scene Effects Pixel Art Present"]);
  expect(cost.outlined.tasks.filter((name) => /pixel art/i.test(name)))
    .toEqual(["Scene Effects Pixel Art Resolve", "Scene Effects Pixel Art Outlines", "Scene Effects Pixel Art Present"]);
  // The picture and its memory: two game-sized RGBA8 targets; outlines add a third beside their masks.
  expect(cost.on.pixelArtBytes).toBe(2 * 160 * 90 * 4);
  expect(cost.off.pixelArtBytes).toBe(0);
});

test("writes its pictures and numbers", async ({ page }) => {
  const folder = process.env.HAPTIC_PIXEL_ART_REPORT;
  test.skip(!folder, "Set HAPTIC_PIXEL_ART_REPORT to an absolute folder.");
  test.setTimeout(1_800_000);
  const errors = await open(page);
  mkdirSync(folder!, { recursive: true });
  for (const view of ["near", "far"] as const) for (const look of ["off", "oneSample", "final", "outlined"] as const) {
    const url = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPicture(request),
      { view, look, width: 1280, height: 720, rows: 180 });
    writeFileSync(path.join(folder!, `${view}-${look}.png`), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  }
  // CEL with its bands, outlined: the look the mode is for.
  const cel = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPicture(request),
    { view: "near" as const, look: "outlined" as const, width: 1280, height: 720, rows: 180, mode: "cel" as const });
  writeFileSync(path.join(folder!, "near-outlined-cel.png"), Buffer.from(cel.slice(cel.indexOf(",") + 1), "base64"));
  // Frame times mean the machine's GPU: a few frames are enough to see the tasks and targets on the software rasteriser.
  const native = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
  const costs = [];
  for (const size of [{ width: 1920, height: 1080, rows: 240 }, { width: 1280, height: 720, rows: 180 }]) for (const samples of [2, 3, 4]) {
    costs.push(await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtCost(request),
      { ...size, samples, frames: native ? 90 : 4 }));
  }
  const shimmer = async (request: Parameters<Proof["runPixelArtShimmer"]>[0]) => page.evaluate((sent) =>
    (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(sent), request);
  const frames = 64;
  const shimmers = [];
  for (const motion of MOTIONS) for (const look of LOOKS) shimmers.push(await shimmer({ look, motion, samples: 4, filter: "nearest", frames }));
  // Filtered textures, which are steady before any resolve: what the mode adds there.
  for (const motion of MOTIONS) for (const look of ["oneSample", "final"] as const) shimmers.push(await shimmer({ look, motion, samples: 4, filter: "linear", frames }));
  for (const samples of [2, 3]) for (const motion of MOTIONS) shimmers.push(await shimmer({ look: "final", motion, samples, filter: "nearest", frames }));
  // The resolve's constants, one changed at a time: what each part of it is worth.
  const sweep = [];
  for (const [name, tuning] of [
    ["shipped", {}],
    ["no memory", { memoryColor: 0 }],
    ["no fade to the mean", { majorityLow: 0, majorityHigh: 1e-4 }],
    ["fade sooner", { majorityLow: 0.45, majorityHigh: 0.7 }],
    ["no preference for the nearer surface", { nearer: 0 }],
    ["more preference for the nearer surface", { nearer: 0.6 }],
    ["memory holds half as long", { memorySurface: 0.075, memoryGroup: 0.1 }],
    ["memory holds twice as long", { memorySurface: 0.3, memoryGroup: 0.4 }],
    ["tighter color groups", { colorNear: 0.02, colorFar: 0.05 }],
    ["wider color groups", { colorNear: 0.08, colorFar: 0.2 }],
    ["surfaces twice as deep", { surfaceDepth: 3 }],
  ] as const) {
    for (const motion of MOTIONS) sweep.push({ name, ...await shimmer({ look: "final", motion, samples: 4, filter: "nearest", frames, tuning }) });
  }
  writeFileSync(path.join(folder!, "numbers.json"), JSON.stringify({ native, costs, shimmers, sweep }, null, 2));
  expect(errors).toEqual([]);
});
