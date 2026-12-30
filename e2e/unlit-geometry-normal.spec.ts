import { expect, test, type Page } from "@playwright/test";
import type { runUnlitNormalCaptureProof, runUnlitNormalReaderProof, runUnlitSurfaceNormalsProof } from "../apps/editor/src/testing/unlit-geometry-normal-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proofs = { __unlitNormalReaderProof: typeof runUnlitNormalReaderProof; __unlitNormalCaptureProof: typeof runUnlitNormalCaptureProof; __unlitSurfaceNormalsProof: typeof runUnlitSurfaceNormalsProof };
type Picture = Awaited<ReturnType<typeof runUnlitNormalReaderProof>>;

async function draw(page: Page, ...args: Parameters<typeof runUnlitNormalReaderProof>): Promise<Picture> {
  const picture = await page.evaluate((passed) => (window as unknown as Proofs).__unlitNormalReaderProof(...passed), args);
  expect(picture.problems).toEqual([]);
  return picture;
}
const colour = ({ pixels }: Picture, at: number) => pixels.slice(at * 4, at * 4 + 3);

test.beforeEach(async ({ page }) => {
  await page.goto("/?test=1&unlitGeometryNormalProof=1");
  await page.waitForFunction(() => "__unlitNormalReaderProof" in window);
});

test("an unlit quad's normal in the geometry pass points out of its surface as a lit one's, so a Post-Process Material draws no edge between them", async ({ page }) => {
  test.setTimeout(120_000);
  for (const behind of [false, true]) for (const kind of ["lit", "unlit"] as const) {
    const picture = await draw(page, "normal", kind, false, behind);
    // The front looks at the camera, along -Z; from behind the outside is still the far side.
    const normal = colour(picture, picture.onQuad).map((byte) => byte / 127.5 - 1);
    for (const [axis, value] of [0, 0, behind ? 1 : -1].entries()) expect(normal[axis]!, `${kind}, ${behind ? "back" : "front"}`).toBeCloseTo(value, 1);
  }
  /** Orange pixels in the quad's middle row, from the wall beside it to its middle. */
  const edges = async (kind: "unlit" | "lit") => {
    const picture = await draw(page, "edges", kind), row = picture.onQuad - picture.onQuad % picture.width;
    let orange = 0;
    for (let x = picture.onWall % picture.width; x < picture.onQuad % picture.width; x++) {
      const [r, , b] = colour(picture, row + x);
      if (r! - b! > 100) orange++;
    }
    return orange;
  };
  // The quad and the wall face the same way.
  expect(await edges("lit")).toBe(0);
  expect(await edges("unlit")).toBe(0);
});

for (const camera of ["perspective", "orthographic"] as const)
  test(`Sprites, Tilemaps, 3D and 2D Text, Painter 2D surfaces and Layer Components write the normal of their outside under ${camera === "orthographic" ? "an orthographic" : "a perspective"} camera, mirrored by their scale too`, async ({ page }) => {
    test.setTimeout(120_000);
    const { surfaces, problems, batched } = await page.evaluate((orthographic) =>
      (window as unknown as Proofs).__unlitSurfaceNormalsProof(orthographic), camera === "orthographic");
    expect(problems).toEqual([]);
    // The two that cast no shadow, in each row; the others are quads of their own.
    expect(batched).toBe(4);
    expect(surfaces.length).toBe(32);
    for (const { name, side, pixels, least, most } of surfaces) {
      const label = `${name}, ${side}`;
      if ((name.startsWith("Sprite") || name.startsWith("one-sided")) && side === "back") { expect.soft(pixels, `${label}: culled`).toBe(0); continue; }
      expect.soft(pixels, label).toBeGreaterThan(200);
      const outside = side === "front" ? -1 : 1;
      expect.soft(Math.abs(least - outside), label).toBeLessThan(0.02);
      expect.soft(Math.abs(most - outside), label).toBeLessThan(0.02);
    }
  });

for (const reader of ["occlusion", "reflections"] as const)
  test(`${reader === "occlusion" ? "Ambient Occlusion" : "Real-Time Reflections"} draws the same picture whichever way the unlit normal points`, async ({ page }) => {
    test.setTimeout(120_000);
    const [plain, turned] = [await draw(page, reader, "unlit"), await draw(page, reader, "unlit", true)];
    // A normal of eight bits has no exact opposite: a few pixels round to the next value or the one after.
    expect(plain.pixels.reduce((most, byte, index) => Math.max(most, Math.abs(byte - turned.pixels[index]!)), 0)).toBeLessThanOrEqual(3);
  });

test("a World Normal capture shows an unlit quad as a lit one, on both sides", async ({ page }) => {
  test.setTimeout(120_000);
  const quads = await page.evaluate(() => (window as unknown as Proofs).__unlitNormalCaptureProof());
  expect(quads.map(({ name }) => name)).toEqual(["unlit, front", "unlit, back", "lit, front", "lit, back"]);
  expect(quads.slice(0, 2).map(({ normal }) => normal)).toEqual(quads.slice(2).map(({ normal }) => normal));
});
