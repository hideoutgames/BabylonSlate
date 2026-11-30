import { expect, test, type Browser } from "@playwright/test";
import type { runTextEdgeProof } from "../apps/editor/src/testing/text-edge-proof";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runTextEdgeProof;
type Result = Awaited<ReturnType<Proof>>;

/** The Feature Test card label drawn by the proof on a page whose device pixel ratio is `ratio`. */
async function drawn(browser: Browser, baseURL: string | undefined, ratio: number, zoom: number, renderer: "bitmap" | "msdf" = "bitmap"): Promise<Result> {
  const context = await browser.newContext({ baseURL, deviceScaleFactor: ratio });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/?test=1&textEdgeProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __textEdgeProof?: unknown }).__textEdgeProof === "function");
    const result = await page.evaluate(([zoom, renderer]) => (window as unknown as { __textEdgeProof: Proof }).__textEdgeProof({ zoom, renderer }), [zoom, renderer] as const);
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
function offEdge(result: Result): number {
  const { width, height, pixels } = result;
  const light = (x: number, y: number) => Math.max(pixels[(y * width + x) * 4]!, pixels[(y * width + x) * 4 + 1]!, pixels[(y * width + x) * 4 + 2]!);
  const dark = Math.max(...result.background) + 24, bright = 255 - 24;
  let count = 0;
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
      if (!(lighter && darker)) count += 1;
    }
  }
  return count;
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
  expect(offEdge(result)).toBe(0);
});

test("Bitmap Text glyphs are drawn with a texel for each device pixel on a high-density display", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const standard = await drawn(browser, baseURL, 1, 1);
  const dense = await drawn(browser, baseURL, 2, 2);
  // The quads are laid out alike; the cells hold twice the texels each way.
  const widths = (result: Result, zoom: number) => result.quads.map(({ x0, x1 }) => Math.round(((x1 - x0) / zoom) * 100) / 100);
  expect(widths(dense, 2)).toEqual(widths(standard, 1));
  const rows = inkRows(standard);
  expect(rows).toBeGreaterThan(8);
  expect(inkRows(dense)).toBeGreaterThanOrEqual(rows * 2 - 2);
  expect(inkRows(dense)).toBeLessThanOrEqual(rows * 2 + 2);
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
  expect(offEdge(result)).toBe(0);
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
    // At 100 px: the atlas keeps the font's own advance (to 0.0001 px at its 42 px size); the Bitmap path rounds the
    // canvas's measure of the same face to a whole pixel, so the two differ by half a pixel at most.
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
    // A channel artefact at a corner shows as grey pixels away from the edge, or as coloured ones. The tip of the 4's
    // counter, an acute wedge narrower than a pixel, legitimately leaves a pixel or two between its two edges.
    expect(offEdge(result)).toBeLessThanOrEqual(2);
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
