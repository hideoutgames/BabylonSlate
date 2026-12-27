import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type * as PixelArtProof from "../apps/editor/src/testing/pixel-art-shimmer-proof";
import { replayFrames } from "./gl-frame-replay";
import { SOFTWARE_GL_ARGS } from "./software-gl";

/**
 * Pixel Art through the production frame graph (`pixel-art-shimmer-proof.ts`). The measurements run on the software
 * rasteriser like every functional proof; `HAPTIC_RENDER_NATIVE_GPU=1` with the perf configuration's `perf-gpu` project
 * runs them on the machine's GPU, which is what the frame times of the cost report mean:
 *   HAPTIC_RENDER_NATIVE_GPU=1 HAPTIC_PIXEL_ART_REPORT=<absolute folder> pnpm run test:e2e e2e/pixel-art.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu
 * `HAPTIC_PIXEL_ART_REPORT` names a folder the report test writes its pictures and numbers into; without it that test
 * is skipped. `HAPTIC_PIXEL_ART_FILM` names a folder the film test writes the frames of its camera moves into, one PNG
 * a frame, two versions side by side (every mip level snapped and the shipped picture, or with `HAPTIC_PIXEL_ART_FILM_COMPARE=memory`
 * the resolve's memory as shipped and held twice as long); without it that test is skipped. `HAPTIC_PIXEL_ART_LEVELS`
 * names a folder for the pictures and numbers of every mip level snapped against the shipped picture.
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
    // What lies in the picture's cut-off last column and row shows in the one output pixel left of each, as it does
    // without Pixel Art, and nowhere before it.
    for (const edge of [result.lastColumn, result.lastRow]) {
      expect(edge.plain).toBeGreaterThan(0.98);
      expect(edge.picture).toBeGreaterThan(0.98);
      expect(edge.before).toBe(0);
    }
  }
  expect(errors).toEqual([]);
});

test("an outline follows a straight edge whole, also where its object stands on the ground, and fades by its distance with the depth buffer either way", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const results = [];
  for (const request of [{}, { orthographic: true }, { reverseDepth: true }, { orthographic: true, reverseDepth: true }]) {
    const { picture, ...result } = await page.evaluate((sent) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtOutlineEdges(sent), request);
    await testInfo.attach(`outline-edges${request.orthographic ? "-orthographic" : ""}${request.reverseDepth ? "-reverse-depth" : ""}.png`,
      { body: Buffer.from(picture.slice(picture.indexOf(",") + 1), "base64"), contentType: "image/png" });
    results.push(result);
  }
  await testInfo.attach("pixel-art-outline-edges", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  for (const result of results) {
    expect(result.glError).toBe(0);
    expect(result.top.columns).toBeGreaterThan(20);
    // The wall's top stands against what lies far behind it, and its foot on the ground at one depth: both carry
    // their line from end to end. A foot whose line came and went with the rounding of two equal depths was dashed.
    expect(result.top).toMatchObject({ share: 1, breaks: 0 });
    expect(result.foot).toMatchObject({ share: 1, breaks: 0 });
    // A fade that begins beyond the wall leaves the line whole, one that ends before it leaves none, and one that
    // falls between the wall's ends cuts the line once: the distance is the surface's own.
    expect(result.fadeBeyond).toMatchObject({ share: 1, breaks: 0 });
    expect(result.fadedOut.share).toBe(0);
    expect(result.fadeAcross.breaks).toBe(1);
    expect(result.fadeAcross.share).toBeGreaterThan(0.15);
    expect(result.fadeAcross.share).toBeLessThan(0.85);
  }
  // Reversing the depth buffer changes where no line is cut.
  for (const orthographic of [false, true]) {
    const [forward, reverse] = results.filter((result) => !!result.orthographic === orthographic);
    expect(Math.abs(forward!.fadeAcross.share - reverse!.fadeAcross.share)).toBeLessThan(0.06);
  }
});

test("textures take the mip levels they lack a ration a frame, whole and without an error", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const results = [];
  for (const request of [{ size: 256, count: 20 }, { size: 1024, count: 4 }]) results.push(await page.evaluate((sent) =>
    (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtTextureLevels(sent), request));
  await testInfo.attach("pixel-art-texture-levels", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  for (const result of results) {
    expect(result.glError).toBe(0);
    expect(result.given).toBe(result.count);
    // No more than a ration of texels a frame, or one texture that is larger than it: the rest wait their turn.
    const first = Math.max(1, Math.floor(result.ration / (result.size * result.size)));
    expect(result.frames).toBe(Math.ceil(result.count / first) - 1);
    for (const check of result.checks) {
      // Every level below the first is there and holds the texture's colors. The measurement's view draws no picture,
      // so the texture keeps the plain filter: only a picture's passes set the one that reads the levels.
      expect(check).toMatchObject({ complete: result.levels, levels: true, plain: true });
      expect(check.second[0]).toBeGreaterThan(100);
      expect(check.second[3]).toBeGreaterThan(0);
    }
  }
});

test("a view without render memory for the picture draws on without it, says so, and draws it again once a picture fits", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const messages: string[] = [];
  page.on("console", (message) => { if (/^\[render\].*render memory/.test(message.text())) messages.push(message.text()); });
  const errors = await open(page);
  const result = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtRefused());
  const pictures = { drawn: result.drawn.picture, plain: result.plain.picture, refused: result.refused.picture, fits: result.fits.picture };
  for (const [name, url] of Object.entries(pictures))
    await testInfo.attach(`refused-${name}.png`, { body: Buffer.from(url.slice(url.indexOf(",") + 1), "base64"), contentType: "image/png" });
  const brief = (view: typeof result.drawn) => ({ tasks: view.tasks, leftOut: view.leftOut, message: view.message, blocks: view.blocks, mixed: view.mixed, steady: view.steady });
  await testInfo.attach("pixel-art-refused", { body: JSON.stringify({ drawn: brief(result.drawn), plain: brief(result.plain), refused: brief(result.refused), fits: brief(result.fits) }, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
  expect(result.glError).toBe(0);
  // With room: the mode's passes, and every block of the grid one color.
  expect(result.drawn).toMatchObject({ leftOut: [], mixed: 0, steady: true });
  expect(result.drawn.tasks).toEqual(["Scene Effects Pixel Art Resolve", "Scene Effects Pixel Art Outlines", "Scene Effects Pixel Art Present"]);
  // Without: no pass of the mode, the Scene names Pixel Art as left out, and the view draws its samples enlarged
  // smoothly, as a plain view does, the same picture every frame: never a frame stretched hard between smooth ones.
  expect(result.refused.tasks).toEqual([]);
  expect(result.refused.leftOut).toContain("pixelArt");
  expect(result.refused.message).toMatch(/^Left out for lack of render memory: .*Pixel Art \(needs 1 MiB, 0 MiB free\)/);
  expect(result.refused.steady).toBe(true);
  expect(result.plain.mixed).toBeGreaterThan(result.plain.blocks * 0.05);
  expect(result.refused.mixed).toBeGreaterThan(result.refused.blocks * 0.05);
  expect(messages.filter((text) => text.includes("Pixel Art"))).toHaveLength(1);
  // A picture that fits draws again, and nothing is reported left out.
  expect(result.fits).toMatchObject({ leftOut: [], mixed: 0, steady: true });
  expect(result.fits.tasks).toEqual(["Scene Effects Pixel Art Resolve", "Scene Effects Pixel Art Present"]);
});

test("a Scene's captures and Mirror show what they show without Pixel Art: the same textures, levels of detail and pixels", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const result = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtOtherViews());
  await testInfo.attach("pixel-art-other-views", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  console.log(`pixel art, other views: ${JSON.stringify(result)}`);
  expect(errors).toEqual([]);
  expect(result.glError).toBe(0);
  expect(result.tasks.off).toEqual([]);
  expect(result.tasks.on).toEqual(["Scene Effects Pixel Art Resolve", "Scene Effects Pixel Art Present"]);
  // The world itself is another picture.
  expect(result.world.values).toBeGreaterThan(10_000);
  // Each capture is its own camera: not one value of its target differs, whatever the picture's samples. It shows the
  // ground through a Node Material's texture block, a Babylon material's own texture, a texture that reads mip levels
  // in the picture's passes alone, and a sphere with levels of detail, to its horizon.
  for (const capture of [...result.captures, ...result.capturesAtTwoSamples]) expect(capture).toMatchObject({ values: 0, largest: 0 });
  expect(result.captures[1]!.read).toBe(256 * 256 * 4);
  expect(result.captures[1]!.colors).toBeGreaterThan(50);
  // A Mirror is drawn for the view that shows it: at the view's size and its camera's levels of detail. With samples
  // the size of the plain view it is the same target, value for value; with fewer it is the smaller one such a view has.
  expect(result.mirror.sizeOn).toEqual(result.mirror.size);
  expect(result.mirror).toMatchObject({ values: 0, largest: 0 });
  expect(result.mirror.read).toBeGreaterThan(10_000);
  expect(result.mirrorAtTwoSamples.size.width).toBeLessThan(result.mirror.size.width);
  // Fixed to the world the picture has more passes, and the other views are as they were.
  expect(result.fixedToWorld.tasks.length).toBeGreaterThan(result.tasks.on.length);
  for (const capture of result.fixedToWorld.captures) expect(capture).toMatchObject({ values: 0, largest: 0 });
  expect(result.fixedToWorld.mirror).toMatchObject({ values: 0, largest: 0 });
});

test("shadows reach the picture's cut-off column and row", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  for (const orthographic of [false, true]) {
    const result = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtEdgeShadow(request), { orthographic });
    await testInfo.attach(`pixel-art-edge-shadow${orthographic ? "-orthographic" : ""}`, { body: JSON.stringify(result, null, 2), contentType: "application/json" });
    console.log(`pixel art, edge shadow: ${JSON.stringify(result)}`);
    expect(result.glError).toBe(0);
    for (const view of [result.picture, result.plain]) {
      // The slab's shadow is there: the ground under it is darker than without it, by `depth` of 255.
      const depth = { column: view.lit.beforeColumn - view.shaded.beforeColumn, row: view.lit.beforeRow - view.shaded.beforeRow };
      expect(depth.column).toBeGreaterThan(8);
      expect(depth.row).toBeGreaterThan(8);
      // And the last column and row, whose game pixels are chosen from samples past the output's edge, are as dark as
      // the pixels before them: a shadow map that ended at the output's own frustum would leave them lit, a whole
      // `depth` brighter.
      expect(Math.abs(view.shaded.lastColumn - view.shaded.beforeColumn)).toBeLessThan(depth.column * 0.25);
      expect(Math.abs(view.shaded.lastRow - view.shaded.beforeRow)).toBeLessThan(depth.row * 0.25);
    }
  }
  expect(errors).toEqual([]);
});

test("a still view with nothing else to draw changes no texture filter, and the two switches a capture or a Mirror costs are measured", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const results = [];
  for (const count of [30, 100, 300]) results.push(await page.evaluate((request) =>
    (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtFilterSwitch(request), { count, pairs: 200 }));
  await testInfo.attach("pixel-art-filter-switch", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  console.log(`pixel art, filter switch: ${JSON.stringify(results)}`);
  expect(errors).toEqual([]);
  for (const result of results) {
    expect(result.glError).toBe(0);
    expect(result.levelled).toBe(result.count);
    // The picture's passes set the filter once; with no capture, Mirror or other view to put the plain one back,
    // every later frame finds it set and touches no texture.
    expect(result.pictureBetweenFrames).toBe(true);
    expect(result.stillSwitches).toBe(0);
  }
});

test("cut-out textures keep their shapes from a distance", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const [result, snapped] = await page.evaluate(async () => {
    const { runPixelArtCutouts } = (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof;
    return [await runPixelArtCutouts(), await runPixelArtCutouts({ levels: "snap" })];
  });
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
  // A cut-out reads one level at a time: a mix of two levels' alpha against the cutoff would thin the near ones.
  expect(result).toEqual(snapped);
});

test("the picture blends the mip levels of opaque textures and steps those of cut-outs", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await open(page);
  const result = await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtLevelRule());
  await testInfo.attach("pixel-art-level-rule", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  console.log(`pixel art, level rule: ${JSON.stringify(result)}`);
  expect(errors).toEqual([]);
  // Not a pixel of the ground and the wall differs from a picture that blends every texture, nor one of the cards from
  // one that snaps every texture; and either is another picture than the other way of reading them gives.
  expect(result.opaque.blend).toBe(0);
  expect(result.opaque.snap).toBeGreaterThan(result.opaque.pixels * 0.02);
  expect(result.cutouts.snap).toBe(0);
  expect(result.cutouts.blend).toBeGreaterThan(20);
  // A Sprite cuts its image's alpha as well, so the ground that shares the image steps while the Sprite lives.
  expect(result.shared.snap).toBe(0);
  expect(result.shared.blend).toBeGreaterThan(result.shared.pixels * 0.02);
  expect(result.alone.blend).toBe(0);
  expect(result.alone.snap).toBeGreaterThan(result.alone.pixels * 0.02);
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
  const outlineEdges = [];
  for (const request of [{}, { orthographic: true }, { reverseDepth: true }, { orthographic: true, reverseDepth: true }]) {
    const { picture, ...result } = await page.evaluate((sent) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtOutlineEdges(sent), request);
    writeFileSync(path.join(folder!, `outline-edges${request.orthographic ? "-orthographic" : ""}${request.reverseDepth ? "-reverse-depth" : ""}.png`),
      Buffer.from(picture.slice(picture.indexOf(",") + 1), "base64"));
    outlineEdges.push(result);
  }
  const textureLevels = [];
  for (const request of [{ size: 256, count: 20 }, { size: 512, count: 8 }, { size: 1024, count: 8 }, { size: 2048, count: 4 }]) textureLevels.push(await page.evaluate((sent) =>
    (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtTextureLevels(sent), request));
  // What the mode's passes cost the GPU where they cost most: a 4K output, at the Picture Heights across the range and
  // the samples each quality tier draws, measured by replaying the frames (`gl-frame-replay.ts`).
  const replays = [];
  if (native) {
    const proof = (name: "startPixelArtLoop", request: Parameters<Proof["startPixelArtLoop"]>[0]) => page.evaluate(([call, sent]) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof[call](sent), [name, request] as const);
    const size = { width: 3840, height: 2160 };
    for (const request of [
      { rows: 0, samples: 4, outlines: false },
      ...[240, 540, 1080].flatMap((rows) => [2, 3, 4].flatMap((samples) => [false, true].map((outlines) => ({ rows, samples, outlines })))),
    ]) {
      const started = await proof("startPixelArtLoop", { ...size, ...request });
      const replay = await replayFrames(page, { rounds: 5, targets: true });
      await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.stopPixelArtLoop());
      replays.push({ ...started, replay });
    }
  }
  writeFileSync(path.join(folder!, "numbers.json"),
    JSON.stringify({ native, costs, shimmers, sweep, colors, placement, cutouts, outlineEdges, textureLevels, replays }, null, 2));
  expect(errors).toEqual([]);
});

test("writes the pictures and numbers of every mip level snapped against the shipped picture", async ({ page }) => {
  const folder = process.env.HAPTIC_PIXEL_ART_LEVELS;
  test.skip(!folder, "Set HAPTIC_PIXEL_ART_LEVELS to an absolute folder.");
  test.setTimeout(1_800_000);
  const errors = await open(page);
  mkdirSync(folder!, { recursive: true });
  const native = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
  const VERSIONS = [["snap", "snap"], ["shipped", undefined]] as const;
  for (const [name, levels] of VERSIONS) for (const view of ["near", "far"] as const) {
    const url = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtPicture(request),
      { view, look: "final" as const, width: 1280, height: 720, rows: 180, levels });
    writeFileSync(path.join(folder!, `${view}-${name}.png`), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  }
  const shimmers = [], costs = [], cutouts = [], colors = [], textureLevels = [];
  for (const orthographic of [false, true]) for (const samples of orthographic ? [4] : [2, 3, 4]) for (const motion of MOTIONS) for (const [, levels] of VERSIONS) {
    if (orthographic && motion === "dolly") continue;
    shimmers.push(await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtShimmer(request),
      { look: "final" as const, motion, samples, filter: "nearest" as const, frames: 64, orthographic, levels }));
  }
  // In turns, so that a machine that slows down or speeds up meanwhile does so for both.
  for (const size of [{ width: 1920, height: 1080, rows: 240 }, { width: 1280, height: 720, rows: 180 }]) for (const samples of [2, 3, 4])
    for (let round = 0; round < (native ? 4 : 1); round++) for (const [, levels] of round % 2 ? [...VERSIONS].reverse() : VERSIONS) {
      costs.push({ round, ...await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtCost(request),
        { ...size, samples, frames: native ? 90 : 4, levels }) });
    }
  for (const [version, levels] of VERSIONS) {
    cutouts.push({ version, ...await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtCutouts(request),
      { levels, distances: Array.from({ length: 41 }, (_, index) => Math.round(200 * 2 ** (index / 8))) }) });
    for (const orthographic of [false, true]) colors.push(await page.evaluate((request) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtColors(request), { samples: 4, filter: "nearest" as const, orthographic, levels }));
    for (const request of [{ size: 256, count: 20 }, { size: 1024, count: 4 }]) textureLevels.push({ version, ...await page.evaluate((sent) =>
      (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.runPixelArtTextureLevels(sent), { ...request, levels }) });
  }
  // What the texture reads cost the GPU, by replaying the frames, where the world draws the most samples: at 4K.
  const replays = [];
  if (native) for (const request of [{ rows: 540, samples: 4 }, { rows: 1080, samples: 2 }]) for (const round of [0, 1, 2]) for (const [, levels] of round % 2 ? [...VERSIONS].reverse() : VERSIONS) {
    await page.evaluate((sent) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.startPixelArtLoop(sent),
      { width: 3840, height: 2160, outlines: false, ...request, levels });
    const { frameMs, fastestMs, slowestMs, issueMs, linearity, failing, targets } = await replayFrames(page, { rounds: 5, targets: true });
    await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.stopPixelArtLoop());
    replays.push({ ...request, levels, round, frameMs, fastestMs, slowestMs, issueMs, linearity, failing, targets });
  }
  writeFileSync(path.join(folder!, "numbers-shipped.json"), JSON.stringify({ native, shimmers, costs, cutouts, colors, textureLevels, replays }, null, 2));
  expect(errors).toEqual([]);
  // Each texture's own sampler state holds the version's filter in the picture, whole and without a GL error. No
  // Masked Material samples these.
  for (const result of textureLevels) expect({ filters: result.minFilters, glError: result.glError }).toEqual({ filters: [result.version === "snap" ? "snap" : "blend"], glError: 0 });
});

test("writes the frames of a film of its camera moves, two versions side by side", async ({ page }) => {
  const folder = process.env.HAPTIC_PIXEL_ART_FILM;
  test.skip(!folder, "Set HAPTIC_PIXEL_ART_FILM to an absolute folder.");
  test.setTimeout(3_600_000);
  const errors = await open(page);
  const frames = Number(process.env.HAPTIC_PIXEL_ART_FILM_FRAMES ?? 600);
  const started = await page.evaluate((request) => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.startPixelArtFilm(request), {
    width: 1280, height: 720, rows: 240, samples: 4,
    versions: process.env.HAPTIC_PIXEL_ART_FILM_COMPARE === "memory" ? [
      { label: "A: as built", tuning: {} },
      { label: "B: memory holds twice as long", tuning: { memorySurface: 0.3, memoryGroup: 0.4 } },
    ] : [
      { label: "A: every level snaps", tuning: {}, levels: "snap" as const },
      { label: "B: shipped (cut-outs snap, the rest blends)", tuning: {} },
    ],
  });
  for (const motion of MOTIONS) {
    mkdirSync(path.join(folder!, motion), { recursive: true });
    for (let step = 0; step < frames; step++) {
      const url = await page.evaluate(([move, at, total]) =>
        (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.pixelArtFilmFrame(move, at, total), [motion, step, frames] as const);
      writeFileSync(path.join(folder!, motion, `${String(step).padStart(5, "0")}.png`), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
    }
  }
  await page.evaluate(() => (window as unknown as { __pixelArtProof: Proof }).__pixelArtProof.stopPixelArtFilm());
  writeFileSync(path.join(folder!, "film.json"), JSON.stringify({ ...started, frames, framesPerSecond: 60, motions: MOTIONS }, null, 2));
  expect(errors).toEqual([]);
});
