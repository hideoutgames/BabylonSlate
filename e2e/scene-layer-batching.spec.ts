import { expect, test } from "@playwright/test";
import type { runSceneLayerBatchingProof, runSceneLayerBatchingRandom } from "../apps/editor/src/testing/scene-layer-batching-proof";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runSceneLayerBatchingProof;

/** Pixels whose channels differ at all, and the first few of them. */
function differences(a: number[], b: number[], width: number) {
  const first: string[] = [];
  let count = 0;
  for (let pixel = 0; pixel < a.length / 4; pixel += 1) {
    let same = true;
    for (let channel = 0; channel < 4; channel += 1) if (a[pixel * 4 + channel] !== b[pixel * 4 + channel]) same = false;
    if (same) continue;
    count += 1;
    if (first.length < 8) first.push(`(${pixel % width}, ${Math.floor(pixel / width)}): ${a.slice(pixel * 4, pixel * 4 + 4)} vs ${b.slice(pixel * 4, pixel * 4 + 4)}`);
  }
  return { count, first };
}

for (const images of ["filtered", "nearest"] as const) {
  const title = images === "nearest"
    ? "a batched Scene Layer HUD whose images share a page draws the same image as its meshes one by one, in fewer draws than from their own textures"
    : "a batched Scene Layer HUD draws the same image as its meshes one by one, in fewer draws";
  test(title, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()) &&
        /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error/i.test(message.text()))
        errors.push(message.text());
    });
    await page.goto("/?test=1&sceneLayerBatchingProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __sceneLayerBatchingProof?: unknown }).__sceneLayerBatchingProof === "function");
    // The images stay in the page and come over one at a time: the browser drops the page's context on a single
    // answer that carries all of them (about 40 MB as numbers).
    const result = await page.evaluate(async (images) => {
      const proof = await (window as unknown as { __sceneLayerBatchingProof: Proof }).__sceneLayerBatchingProof(images);
      const held: number[][] = [];
      for (const entry of proof.cases) held.push(entry.batched.pixels, entry.mixed.pixels, entry.unbatched.pixels);
      Object.assign(window, { __sceneLayerBatchingImages: held });
      return { ...proof, cases: proof.cases.map((entry) => ({ ...entry, batched: { ...entry.batched, pixels: [] as number[] }, mixed: { ...entry.mixed, pixels: [] as number[] }, unbatched: { ...entry.unbatched, pixels: [] as number[] } })) };
    }, images);
    const imageAt = async (index: number) => Array.from(Buffer.from(await page.evaluate((at) => {
      const bytes = (window as unknown as { __sceneLayerBatchingImages: number[][] }).__sceneLayerBatchingImages[at];
      let binary = "";
      for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.slice(start, start + 0x8000));
      return btoa(binary);
    }, index), "base64"));
    for (const [index, entry] of result.cases.entries()) {
      entry.batched.pixels = await imageAt(index * 3);
      entry.mixed.pixels = await imageAt(index * 3 + 1);
      entry.unbatched.pixels = await imageAt(index * 3 + 2);
    }
    const report = result.cases.map(({ name, batched, mixed, unbatched, pages, ownTextures }) => ({
      name, draws: { batched: batched.draws, mixed: mixed.draws, ownTextures, unbatched: unbatched.draws }, pages,
      differences: differences(unbatched.pixels, batched.pixels, result.width), mixedDifferences: differences(unbatched.pixels, mixed.pixels, result.width),
      drawn: unbatched.pixels.filter((value, index) => index % 4 === 0 && value > 40).length,
    }));
    await testInfo.attach(`scene-layer-batching-${images}`, { body: JSON.stringify(report, null, 2), contentType: "application/json" });
    for (const { name, batched, mixed, unbatched } of result.cases) {
      for (const [label, image] of [["batched", batched], ["mixed", mixed], ["unbatched", unbatched]] as const) {
        await testInfo.attach(`${images}-${name}-${label}.png`, {
          body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(image.pixels))), contentType: "image/png",
        });
      }
    }
    expect(errors).toEqual([]);
    for (const entry of report) {
      // The HUD drew: many pixels are brighter than the background.
      expect(entry.drawn, entry.name).toBeGreaterThan(result.width * result.height / 20);
      // Exactly the same image, every channel of every pixel.
      expect(entry.differences, entry.name).toEqual({ count: 0, first: [] });
      expect(entry.mixedDifferences, entry.name).toEqual({ count: 0, first: [] });
      // Draws that may sample several textures are fewer: the piles' images and the glyph pages are on no shared page.
      expect(entry.draws.mixed, entry.name).toBeLessThan(entry.draws.batched);
      expect(entry.draws.batched, entry.name).toBeLessThan(entry.draws.unbatched * 0.7);
      if (images === "nearest") {
        // Every icon and sprite image that has a texel grid is on the page and drawn there, and batches that sample it
        // are fewer than those of the images' own textures.
        expect(result.pageImages).toBe(10);
        expect(entry.pages, entry.name).toEqual({ images: 10, drawn: 10 });
        expect(entry.draws.batched, entry.name).toBeLessThan(entry.draws.ownTextures);
      } else {
        // A filtered image stays on its own texture: a lookup on a page would blend in its neighbours' texels.
        expect(entry.pages, entry.name).toEqual({ images: 0, drawn: 0 });
        expect(entry.draws.batched, entry.name).toBe(entry.draws.ownTextures);
      }
    }
  });
}

test("batched random layers of lists, grids, clips and blurs draw the same image as their meshes one by one", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&sceneLayerBatchingProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __sceneLayerBatchingRandom?: unknown }).__sceneLayerBatchingRandom === "function");
  // More for a change to the batcher: HAPTIC_BATCHING_SEEDS.
  const seeds = Array.from({ length: Number(process.env.HAPTIC_BATCHING_SEEDS ?? 6) }, (_, index) => index + 1);
  const cases = await page.evaluate((seeds) =>
    (window as unknown as { __sceneLayerBatchingRandom: typeof runSceneLayerBatchingRandom }).__sceneLayerBatchingRandom(seeds), seeds);
  expect(errors).toEqual([]);
  // Three cameras each, with one texture a draw and with several.
  expect(cases).toHaveLength(seeds.length * 6);
  expect(cases.filter((entry) => entry.differing > 0)).toEqual([]);
  // Lists that stand turned are among them, some turned as the turned camera is, which then cuts along their boxes.
  expect(cases.some((entry) => entry.cutTurned > 0)).toBe(true);
  const [single, several] = [false, true].map((mixing) => cases.filter((entry) => entry.mixing === mixing)
    .reduce((sum, entry) => ({ batched: sum.batched + entry.batched, unbatched: sum.unbatched + entry.unbatched }), { batched: 0, unbatched: 0 }));
  test.info().annotations.push({ type: "draws", description: `${single!.batched} batched, ${several!.batched} with several textures a draw, ${single!.unbatched} one by one` });
  expect(several!.batched).toBeLessThan(single!.batched);
  expect(several!.batched).toBeLessThan(several!.unbatched * 0.5);
  expect(single!.batched).toBeLessThan(single!.unbatched * 0.5);
});

