import { expect, test, type Browser } from "@playwright/test";
import type { runInkWeightProof, runItalicInkProof, runOutlineGapProof, runPixelGlyphProof, runTextEdgeProof } from "../apps/editor/src/testing/text-edge-proof";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runTextEdgeProof;
type Result = Awaited<ReturnType<Proof>>;

/** The Feature Test card label drawn by the proof on a page whose device pixel ratio is `ratio`. */
async function drawn(browser: Browser, baseURL: string | undefined, ratio: number, zoom: number, renderer: "bitmap" | "msdf" = "bitmap", opacity = 1): Promise<Result> {
  const context = await browser.newContext({ baseURL, deviceScaleFactor: ratio });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/?test=1&textEdgeProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __textEdgeProof?: unknown }).__textEdgeProof === "function");
    const result = await page.evaluate(([zoom, renderer, opacity]) =>
      (window as unknown as { __textEdgeProof: Proof }).__textEdgeProof({ zoom, renderer, opacity }), [zoom, renderer, opacity] as const);
    expect(errors).toEqual([]);
    return result;
  } finally {
    await context.close();
  }
}

/**
 * Pixels between the background and the glyph's white that are not on its one-pixel antialiased edge: a pixel with
 * no glyph-white and no background pixel among its eight neighbours and itself.
 */
function offEdge(result: Result): Array<{ x: number; y: number }> {
  const { width, height, pixels } = result;
  const light = (x: number, y: number) => Math.max(pixels[(y * width + x) * 4]!, pixels[(y * width + x) * 4 + 1]!, pixels[(y * width + x) * 4 + 2]!);
  const dark = Math.max(...result.background) + 24, bright = 255 - 24;
  const found: Array<{ x: number; y: number }> = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const value = light(x, y);
      if (value <= dark || value >= bright) continue;
      let lighter = false, darker = false;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const near = light(x + dx, y + dy);
          lighter ||= near >= bright;
          darker ||= near <= dark;
        }
      }
      if (!(lighter && darker)) found.push({ x, y });
    }
  }
  return found;
}

/** Pixels between the background and full white: a smooth edge has many shades of them, a hard one none. */
function edgePixels(result: Result): number {
  const dark = Math.max(...result.background) + 24;
  return result.pixels.filter((value, index) => index % 4 === 0 && value > dark && value < 255 - 24).length;
}

/** Rows of the glyph page holding any ink: the tallest glyph's height in texels. */
function inkRows(result: Result): number {
  const page = result.page!;
  let rows = 0;
  for (let y = 0; y < page.height; y += 1) {
    for (let x = 0; x < page.width; x += 1) {
      if (page.pixels[(y * page.width + x) * 4 + 3]! > 8) {
        rows += 1;
        break;
      }
    }
  }
  return rows;
}

test("a magnified white Bitmap Text glyph has no grey band along its edges, only a one-pixel antialiased edge", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  // 24 screen pixels to a texel: the edges cross many screen pixels between texels, where a grey band showed.
  const result = await drawn(browser, baseURL, 1, 24);
  await testInfo.attach("text-edges-zoom-24.png", {
    body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result.pixels))), contentType: "image/png",
  });
  // The glyph drew: white fills much of the view.
  expect(result.pixels.filter((value, index) => index % 4 === 0 && value >= 231).length).toBeGreaterThan(result.width * result.height / 8);
  expect(offEdge(result)).toEqual([]);
  // Smoothed, not stepped.
  expect(edgePixels(result)).toBeGreaterThan(200);
});

test("a Bitmap Text's edges are as smooth at Opacity 1 as just below it", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const [full, faded] = [await drawn(browser, baseURL, 1, 1), await drawn(browser, baseURL, 1, 1, "bitmap", 0.99)];
  expect(edgePixels(full)).toBeGreaterThan(50);
  // One per cent of the text's brightness, and nothing of its shape: no more than three levels on any pixel.
  const largest = full.pixels.reduce((most, value, index) => Math.max(most, Math.abs(value - faded.pixels[index]!)), 0);
  expect(largest).toBeLessThanOrEqual(3);
});

test("Bitmap Text glyphs are drawn with a texel for each device pixel on a high-density display", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const standard = await drawn(browser, baseURL, 1, 1);
  const dense = await drawn(browser, baseURL, 2, 2);
  // The quads are laid out alike; the cells hold twice the texels each way.
  const widths = (result: Result, zoom: number) => result.quads.map(({ x0, x1 }) => Math.round(((x1 - x0) / zoom) * 100) / 100);
  expect(widths(dense, 2)).toEqual(widths(standard, 1));
  // Each page holds its glyphs as tall as this platform's own canvas draws them at that density. A cell's baseline may
  // lie between two texel rows, which can spread its ink over one row more than the whole-pixel baseline drawn here.
  for (const result of [standard, dense]) {
    expect(result.canvasInkRows).toBeGreaterThan(8);
    expect(Math.abs(inkRows(result) - result.canvasInkRows)).toBeLessThanOrEqual(1);
  }
  // And that is most of twice as tall: only the ink a rasteriser spreads past the outline does not double.
  expect(inkRows(dense)).toBeGreaterThan(inkRows(standard) * 1.5);
});

test("Bitmap Text has the weight of its Font's outline on every platform, and a bold the canvas makes the canvas's own", async ({ page }) => {
  await page.goto("/?test=1&textEdgeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __inkWeightProof?: unknown }).__inkWeightProof === "function");
  const weights = await page.evaluate(() => (window as unknown as { __inkWeightProof: typeof runInkWeightProof }).__inkWeightProof());
  expect(weights).toHaveLength(8);
  // How far a bold the canvas makes by widening a regular face is from the widened outline is the platform's own business:
  // it is held to what this platform's canvas draws by default at the cell's size. The others are held to their outline.
  // A cell rounds its edges' coverage to 1/255 a texel.
  for (const { name, ratio, notDefault } of weights) {
    expect(Math.abs(ratio - 1), `${name}: ${ratio.toFixed(3)}`).toBeLessThan(0.04);
    // The default is the nearer of the canvas's two weights, or as near, but for the rounding, where a platform draws both alike.
    if (notDefault !== undefined) expect(Math.abs(ratio - 1), `${name}, not its default: ${notDefault.toFixed(3)}`).toBeLessThan(Math.abs(notDefault - 1) + 0.005);
  }
});

test("an italic Bitmap Text letter keeps the ink that leans out of its advance", async ({ page }) => {
  await page.goto("/?test=1&textEdgeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __italicInkProof?: unknown }).__italicInkProof === "function");
  const letters = await page.evaluate(() => (window as unknown as { __italicInkProof: typeof runItalicInkProof }).__italicInkProof());
  expect(letters).toHaveLength(80);
  // The letters drew, and a rasteriser may spread an edge over one column more where the pen falls between two.
  expect(letters.filter(({ ink, size }) => ink < size / 8)).toEqual([]);
  expect(letters.filter(({ lost }) => lost > 1)).toEqual([]);
});

test("a wide outline leaves no gap around a letter's dot", async ({ page }) => {
  await page.goto("/?test=1&textEdgeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __outlineGapProof?: unknown }).__outlineGapProof === "function");
  const glyphs = await page.evaluate(() => (window as unknown as { __outlineGapProof: typeof runOutlineGapProof }).__outlineGapProof());
  expect(glyphs).toHaveLength(24);
  expect(glyphs.filter(({ gap }) => gap > 0)).toEqual([]);
});

test("a pixel font fills the texels its outline covers and no others, regular and italic", async ({ page }) => {
  await page.goto("/?test=1&textEdgeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __pixelGlyphProof?: unknown }).__pixelGlyphProof === "function");
  const styles = await page.evaluate(() => (window as unknown as { __pixelGlyphProof: typeof runPixelGlyphProof }).__pixelGlyphProof());
  expect(styles.map(({ style, beyond, missing }) => ({ style, beyond, missing }))).toEqual([
    { style: "regular", beyond: 0, missing: 0 },
    { style: "italic", beyond: 0, missing: 0 },
  ]);
  for (const { style, filled } of styles) expect(filled, style).toBeGreaterThan(1000);
});

test("a magnified MSDF Text glyph from the generated Onest atlas has smooth, clean edges with no channel artefacts", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const result = await drawn(browser, baseURL, 1, 24, "msdf");
  await testInfo.attach("text-edges-msdf-zoom-24.png", {
    body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result.pixels))), contentType: "image/png",
  });
  // The glyph drew from the distance field: white fills much of the view.
  expect(result.pixels.filter((value, index) => index % 4 === 0 && value >= 231).length).toBeGreaterThan(result.width * result.height / 8);
  // Every pixel between background and white sits on the glyph's antialiased edge: no grey holes or specks where
  // the channels disagree.
  expect(offEdge(result)).toEqual([]);
  // White over a near-black grey: no colour fringe from a channel (red, green or blue) leaking past the median.
  let fringe = 0;
  for (let index = 0; index < result.pixels.length; index += 4) {
    const [r, g, b] = [result.pixels[index]!, result.pixels[index + 1]!, result.pixels[index + 2]!];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 24) fringe += 1;
  }
  expect(fringe).toBe(0);
});

test("the generated Onest atlas advances each character as the Bitmap path measures it", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const result = await drawn(browser, baseURL, 1, 1, "msdf");
  expect(result.advances.length).toBeGreaterThan(3);
  for (const { ch, msdf, bitmap } of result.advances) {
    // At 100 px: the atlas keeps the font's own advance (to 0.0001 px at its 42 px size); the Bitmap path
    // measures the same face unhinted, so the two are the same advance but for rounding, well inside half a pixel.
    expect(Math.abs(msdf - bitmap), ch).toBeLessThanOrEqual(0.5);
  }
});

test("large MSDF corners of E, L and 4 from the generated Onest atlas draw without notches, fringes or specks", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.goto("/?test=1&textEdgeProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __textEdgeProof?: unknown }).__textEdgeProof === "function");
    const result = await page.evaluate(() => (window as unknown as { __textEdgeProof: Proof }).__textEdgeProof({ text: "EL4", size: 60, bold: false, zoom: 2, glyph: 1, renderer: "msdf" }));
    await testInfo.attach("text-edges-msdf-corners.png", {
      body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result.pixels))), contentType: "image/png",
    });
    // All three glyphs drew from the field.
    expect(result.quads).toHaveLength(3);
    expect(result.pixels.filter((value, index) => index % 4 === 0 && value >= 231).length).toBeGreaterThan(4000);
    // A channel artefact at a corner shows as grey pixels away from the edge, or as coloured ones. E and L have square
    // corners alone, which leave none. The 4's counter has two acute ones, where its slope closes on another edge within
    // a pixel: at the stem, for up to two rows, and at the crossbar, for one pixel. How grey those are is the device's
    // texture filter's: its precision moves a pixel by a few levels, across the bound for the glyph's white or not.
    const grey = offEdge(result);
    const four = result.quads[2]!;
    expect(grey.filter(({ x }) => x < four.x0)).toEqual([]);
    expect(grey.length, JSON.stringify(grey)).toBeLessThanOrEqual(3);
    let fringe = 0;
    for (let index = 0; index < result.pixels.length; index += 4) {
      const [r, g, b] = [result.pixels[index]!, result.pixels[index + 1]!, result.pixels[index + 2]!];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 24) fringe += 1;
    }
    expect(fringe).toBe(0);
  } finally {
    await context.close();
  }
});
