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
  // The textures as they loaded, without the mip levels the mode gives them.
  for (const motion of MOTIONS) {
    rows.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(request),
    { look: "oneSample" as const, motion, samples: 4, filter: "nearest" as const, frames: 48, mips: false }));
  }
  // Fewer samples a side, as a device with less to spend draws it.
  for (const samples of [2, 3]) for (const motion of MOTIONS) {
    rows.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(request),
    { look: "final" as const, motion, samples, filter: "nearest" as const, frames: 48 }));
  }
  await testInfo.attach("pixel-art-shimmer", { body: JSON.stringify(rows, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  // Through an orthographic lens, as a side-on or top-down game draws: a dolly changes nothing there.
  const FLAT_MOTIONS = ["pan", "orbit"] as const;
  for (const motion of FLAT_MOTIONS) for (const [look, mips] of [["oneSample", false], ["final", true]] as const) {
    rows.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(request),
    { look, motion, samples: 4, filter: "nearest" as const, frames: 48, mips, orthographic: true }));
  }
  const flickers = (look: string, samples = 4, mips = true) => rows.filter((row) => !row.orthographic && row.look === look && row.samples === samples && (row.mips !== false) === mips)
    .reduce((sum, row) => sum + row.flickersPerThousand, 0) / MOTIONS.length;
  const flat = (look: string) => rows.filter((row) => row.orthographic && row.look === look)
    .reduce((sum, row) => sum + row.flickersPerThousand, 0) / FLAT_MOTIONS.length;
  // One sample a game pixel of textures as they loaded is what a picture drawn at the game's size, enlarged, shows.
  const plain = flickers("oneSample", 4, false);
  expect(plain).toBeGreaterThan(1);
  // Measured, a thousand pixel frames, on the software rasteriser and on an Apple GPU: 5.2 and 3.2 for that picture,
  // 1.1 and 0.23 with the mode's mip levels, 2.5 and 1.8 for the plain vote, 1.1 and 1.0 for the average, 0.13 and 0.11
  // for the picture the mode draws. Each bound leaves both room.
  expect(flickers("final")).toBeLessThan(plain * 0.1);
  expect(flickers("final")).toBeLessThan(flickers("oneSample") * 0.8);
  // Choosing by surface, fading where nothing has a majority and remembering beat the plain vote, and the average too.
  expect(flickers("final")).toBeLessThan(flickers("voteOnly") * 0.2);
  expect(flickers("final")).toBeLessThan(flickers("average"));
  // And every sample count stays far below that picture.
  for (const samples of [2, 3]) expect(flickers("final", samples)).toBeLessThan(plain * 0.4);
  // An orthographic view minifies no texture with distance, so there is less to calm: the picture is no worse.
  expect(flat("final")).toBeLessThanOrEqual(flat("oneSample"));
});

test("every color of the picture comes from its block's samples, also right after a cut, and an unchanged view repeats", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const results: Awaited<ReturnType<Proof["runPixelArtColors"]>>[] = [];
  for (const request of [{ samples: 2, orthographic: false }, { samples: 3, orthographic: false }, { samples: 4, orthographic: false }, { samples: 4, orthographic: true }]) {
    results.push(await page.evaluate((sent) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtColors(sent), { ...request, filter: "nearest" as const }));
  }
  await testInfo.attach("pixel-art-colors", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  for (const result of results) {
    // Nothing remembered from the view before the cut shows, and nothing is invented.
    expect({ samples: result.samples, afterCut: result.afterCut.outside, settled: result.settled.outside }).toEqual({ samples: result.samples, afterCut: 0, settled: 0 });
    // The picture is the view's colors: a texture that lost its texels, or a surface its light, would move the mean.
    for (let channel = 0; channel < 3; channel++) expect(Math.abs(result.pictureMean[channel]! - result.plainMean[channel]!)).toBeLessThan(10);
    // Hard pixels: most are one of their samples' colors (the rest the mean of samples alike), more than of an average's.
    expect(result.settled.ofASample).toBeGreaterThan(result.orthographic ? 0.6 : 0.8);
    expect(result.settled.ofASample).toBeGreaterThan(result.average.ofASample);
    // The memory settles within a few frames, and then every frame is the same picture: a view at rest can be held.
    expect(result.settledAfter).toBeLessThanOrEqual(4);
    expect(result.repeats).toBe(true);
  }
});

test("the picture lies on the output where the game's projection says, with its last row and column cut off", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  for (const orthographic of [false, true]) {
    const result = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPlacement(request), { orthographic });
    await testInfo.attach(`pixel-art-placement${orthographic ? "-orthographic" : ""}`, { body: JSON.stringify(result, null, 2), contentType: "application/json" });
    expect(result.grid).toMatchObject({ pixel: 8, width: 81, height: 46 });
    // The proof's spheres stand where it aimed them, give or take what a perspective lens does to a sphere off its axis
    // (the last is cut by the output's bottom edge, which moves its middle).
    for (const error of result.plainErrors.slice(0, 4)) expect(error).toBeLessThan(5);
    // And the picture shows each within a quarter of a game pixel of where the same view shows it without Pixel Art: the
    // corner one, 7 output pixels from the picture's overhang, lands 9 away without the picture's wider projection.
    for (const error of result.errors) expect(error).toBeLessThan(2);
    expect({ cornerShown: result.cornerShown, firstBlockFlat: result.firstBlockFlat, blocksFlat: result.blocksFlat })
      .toEqual({ cornerShown: true, firstBlockFlat: true, blocksFlat: true });
  }
  expect(errors).toEqual([]);
});

test("cut-out textures keep their shapes from a distance", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const result = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtCutouts());
  await testInfo.attach("pixel-art-cutouts", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  // As much of the view as without Pixel Art, give or take a game pixel around each shape (measured: 1.3 times near,
  // 1.7 far, where a card is a few game pixels). Mip levels that are plain means clip the cards whole, and levels that
  // only keep what passes the cutoff fill the near ones in to whole cards, 1.8 times what their dots cover.
  for (const [view, most] of [[result.near, 1.55], [result.far, 2.2]] as const) {
    expect(view.plain).toBeGreaterThan(0.002);
    expect(view.picture).toBeGreaterThan(view.plain * 0.6);
    expect(view.picture).toBeLessThan(view.plain * most);
  }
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
  // One sample a game pixel with the textures as they loaded, without mip levels: a picture drawn at the game's size.
  for (const view of ["near", "far"] as const) {
    const url = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPicture(request),
      { view, look: "oneSample" as const, width: 1280, height: 720, rows: 180, mips: false });
    writeFileSync(path.join(folder!, `${view}-oneSample-no-mips.png`), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  }
  // Through an orthographic lens.
  for (const look of ["off", "final", "outlined"] as const) {
    const url = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPicture(request),
      { view: "near" as const, look, width: 1280, height: 720, rows: 180, orthographic: true });
    writeFileSync(path.join(folder!, `orthographic-${look}.png`), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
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
  // The textures as they loaded, without the mip levels the mode gives them: what those are worth to each way of choosing.
  for (const motion of MOTIONS) for (const look of ["oneSample", "final"] as const) shimmers.push(await shimmer({ look, motion, samples: 4, filter: "nearest", frames, mips: false }));
  // Filtered textures, which are steady before any resolve: what the mode adds there.
  for (const motion of MOTIONS) for (const look of ["oneSample", "final"] as const) shimmers.push(await shimmer({ look, motion, samples: 4, filter: "linear", frames }));
  for (const samples of [2, 3]) for (const motion of MOTIONS) shimmers.push(await shimmer({ look: "final", motion, samples, filter: "nearest", frames }));
  // Through an orthographic lens: a dolly changes nothing there.
  for (const motion of ["pan", "orbit"] as const) {
    shimmers.push(await shimmer({ look: "oneSample", motion, samples: 4, filter: "nearest", frames, mips: false, orthographic: true }));
    for (const look of LOOKS) shimmers.push(await shimmer({ look, motion, samples: 4, filter: "nearest", frames, orthographic: true }));
  }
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
  const colors = [];
  for (const request of [{ samples: 2, orthographic: false }, { samples: 3, orthographic: false }, { samples: 4, orthographic: false }, { samples: 4, orthographic: true }]) colors.push(await page.evaluate((sent) =>
    (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtColors(sent), { ...request, filter: "nearest" as const }));
  const placement = [];
  for (const orthographic of [false, true]) placement.push(await page.evaluate((request) =>
    (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPlacement(request), { orthographic }));
  const cutouts = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtCutouts());
  writeFileSync(path.join(folder!, "numbers.json"), JSON.stringify({ native, costs, shimmers, sweep, colors, placement, cutouts }, null, 2));
  expect(errors).toEqual([]);
});
