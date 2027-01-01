import { expect, test, type Page } from "@playwright/test";
import type { runSceneColorProof, SceneColorOptions } from "../apps/editor/src/testing/scene-color-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Picture = Awaited<ReturnType<typeof runSceneColorProof>>;
async function draw(page: Page, options: SceneColorOptions): Promise<Picture> {
  if (!page.url().includes("sceneColorProof")) {
    await page.goto("/?test=1&sceneColorProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __sceneColorProof?: unknown }).__sceneColorProof === "function");
  }
  const picture = await page.evaluate((wanted) => (window as unknown as { __sceneColorProof: typeof runSceneColorProof }).__sceneColorProof(wanted), options);
  expect(picture.glError).toBe(0);
  return picture;
}
/** How many pixels of `a` and `b` are more than `by` apart, `b` read `shift` pixels to the right, over the columns where both have one. */
function apart(a: Picture, b: Picture, { by = 2, shift = 0, columns = [0, 1] as [number, number] } = {}): number {
  let count = 0;
  for (let row = 0; row < a.height; row += 1) for (let column = Math.floor(columns[0] * a.width); column < columns[1] * a.width - shift; column += 1) {
    const at = (row * a.width + column) * 4, other = at + shift * 4;
    if ([0, 1, 2].some((channel) => Math.abs(a.pixels[at + channel]! - b.pixels[other + channel]!) > by)) count += 1;
  }
  return count;
}

for (const quality of ["low", "medium", "ultra"] as const) {
  test(`a pane that shows Scene Color is as if it were not there, at ${quality}`, async ({ page }) => {
    test.setTimeout(180_000);
    for (const look of [{}, { linear: true }, { fog: true }, { linear: true, fog: true }]) {
      const open = await draw(page, { quality, ...look }), pane = await draw(page, { quality, ...look, pane: "clear" });
      // No copy for a scene without the node, and one a frame, at the view's own size, for one with it.
      expect(open.copy).toBeNull();
      expect(pane.copy).toMatchObject({ scale: 1, visibleFrames: pane.copy!.frames, copies: pane.copy!.frames });
      // A multisampled silhouette's color is mixed once before the copy and once as the pane is drawn: a step at most.
      expect(apart(pane, open, { by: 4 }), JSON.stringify(look)).toBe(0);
    }
  });
}

test("Scene Color at a UV reads there", async ({ page }) => {
  test.setTimeout(120_000);
  const open = await draw(page, { quality: "medium" }), shifted = await draw(page, { quality: "medium", pane: "shifted" });
  expect(apart(shifted, open, { by: 4, shift: open.width / 10 })).toBe(0);
  expect(apart(shifted, open, { by: 4 })).toBeGreaterThan(1000);
});

test("Scene Color holds what is solid: a see-through sheet behind the pane is not in it", async ({ page }) => {
  test.setTimeout(120_000);
  const open = await draw(page, { quality: "medium" }), sheet = await draw(page, { quality: "medium", sheet: "green" });
  expect(apart(sheet, open, { by: 20 })).toBeGreaterThan(1000);
  expect(apart(await draw(page, { quality: "medium", sheet: "green", pane: "clear" }), open, { by: 4 })).toBe(0);
  // Nor is another that reads the scene: both have the one picture, whichever draws first.
  expect(apart(await draw(page, { quality: "medium", sheet: "reads" }), open, { by: 20 })).toBeGreaterThan(1000);
  expect(apart(await draw(page, { quality: "medium", sheet: "reads", pane: "clear" }), open, { by: 4 })).toBe(0);
});

test("an Additive pane adds what it reads to the scene, and a Multiply one takes the scene times it", async ({ page }) => {
  test.setTimeout(120_000);
  const open = await draw(page, { quality: "low" });
  const through = (blend: (value: number) => number): Picture => ({ ...open, pixels: open.pixels.map((value, index) => index % 4 === 3 ? value : blend(value)) });
  for (const [blendMode, blend] of [["additive", (value: number) => Math.min(255, 2 * value)], ["multiply", (value: number) => value * value / 255]] as const) {
    const expected = through(blend);
    expect(apart(expected, open, { by: 20 }), blendMode).toBeGreaterThan(10_000);
    expect(apart(await draw(page, { quality: "low", pane: "clear", blendMode }), expected, { by: 3 }), blendMode).toBe(0);
  }
});

test("fog fades an Additive pane out and puts none of its own color there", async ({ page }) => {
  test.setTimeout(180_000);
  for (const linear of [false, true]) {
    const look = { quality: "medium" as const, fog: true, linear }, open = await draw(page, look);
    // A black one adds nothing, at any distance.
    expect(apart(await draw(page, { ...look, pane: "plain", blendMode: "additive" }), open, { by: 0 }), `linear ${linear}`).toBe(0);
    // One that adds the scene to itself adds less of it than without fog, and no less than nothing.
    const adds = async (fog: boolean) => {
      const without = await draw(page, { ...look, fog }), added = await draw(page, { ...look, fog, pane: "clear", blendMode: "additive" });
      let below = 0, sum = 0;
      added.pixels.forEach((value, index) => { const more = value - without.pixels[index]!; if (more < -1) below += 1; sum += more; });
      return { below, share: sum / without.pixels.reduce((total, value, index) => total + (index % 4 === 3 ? 0 : value), 0) };
    };
    const clear = await adds(false), fogged = await adds(true);
    expect([clear.below, fogged.below]).toEqual([0, 0]);
    expect(fogged.share).toBeGreaterThan(0.1);
    expect(fogged.share).toBeLessThan(clear.share * 0.9);
  }
});

const THROUGH = {
  highQuality: "the view of a High Quality capture", fullQuality: "the view of a Full Quality capture", fast: "the view of a Fast capture", portal: "the view of a Portal",
  mirror: "a Mirror", movingMirror: "a Mirror of what moves", probe: "what a Reflection Probe lights", lake: "water's planar reflection",
} as const;
for (const through of ["highQuality", "fullQuality", "fast", "portal", "mirror", "movingMirror", "probe", "lake"] as const) {
  test(`a pane that shows Scene Color is as if it were not there, in ${THROUGH[through]}`, async ({ page }) => {
    test.setTimeout(180_000);
    // A probe's six faces, its filter and its readback are the most that a software GPU draws here: in one color pipeline.
    for (const linear of through === "probe" ? [false] : [false, true]) {
      const open = await draw(page, { quality: "medium", linear, through });
      expect(new Set(open.pixels).size).toBeGreaterThan(50);
      expect(apart(await draw(page, { quality: "medium", linear, through, pane: "plain" }), open, { by: 20 })).toBeGreaterThan(2_000);
      expect(apart(await draw(page, { quality: "medium", linear, through, pane: "clear" }), open, { by: 4 })).toBe(0);
    }
  });
}

for (const through of ["fast", "mirror"] as const) {
  test(`fog and an Additive pane are in ${THROUGH[through]} as in the view itself`, async ({ page }) => {
    test.setTimeout(180_000);
    for (const linear of [false, true]) {
      const look = { quality: "medium" as const, through, fog: true, linear }, open = await draw(page, look), at = `linear ${linear}`;
      expect(apart(open, await draw(page, { ...look, fog: false }), { by: 20 }), at).toBeGreaterThan(10_000);
      expect(apart(await draw(page, { ...look, pane: "clear" }), open, { by: 4 }), at).toBe(0);
      // A black one adds nothing, whatever fog lies before it.
      expect(apart(await draw(page, { ...look, pane: "plain", blendMode: "additive" }), open, { by: 1 }), at).toBe(0);
    }
    const look = { quality: "medium" as const, through }, open = await draw(page, look);
    const doubled = { ...open, pixels: open.pixels.map((value, index) => index % 4 === 3 ? value : Math.min(255, 2 * value)) };
    const added = await draw(page, { ...look, pane: "clear", blendMode: "additive" });
    // A Mirror's picture is sampled between its pixels: beside one that clips at white, mixing comes after the clipping.
    let wrong = 0;
    for (let row = 1; row < open.height - 1; row += 1) for (let column = 1; column < open.width - 1; column += 1) {
      const at = (row * open.width + column) * 4, near = [-1, 0, 1].flatMap((down) => [-1, 0, 1].map((right) => at + (down * open.width + right) * 4));
      if (near.some((other) => [0, 1, 2].some((channel) => doubled.pixels[other + channel] === 255))) continue;
      if ([0, 1, 2].some((channel) => Math.abs(added.pixels[at + channel]! - doubled.pixels[at + channel]!) > 4)) wrong += 1;
    }
    expect(wrong).toBe(0);
    expect(apart(open, doubled, { by: 4 })).toBeGreaterThan(50_000);
  });
}

test("a pane bends what a Mirror shows through it the other way round, as it does everything", async ({ page }) => {
  test.setTimeout(120_000);
  const open = await draw(page, { quality: "medium", through: "mirror" }), bent = await draw(page, { quality: "medium", through: "mirror", pane: "shifted" });
  // A tenth of the screen to the right in the mirrored view is as far to the left in what the Mirror shows of it.
  expect(apart(bent, open, { by: 20 })).toBeGreaterThan(5_000);
  expect(apart(open, bent, { by: 8, shift: bent.width / 10 })).toBeLessThan(50);
});

test("water at Low stays the water of Low beside a pane that has the scene copied", async ({ page }) => {
  test.setTimeout(120_000);
  const open = await draw(page, { quality: "low", water: true }), pane = await draw(page, { quality: "low", water: true, pane: "clear", narrow: true });
  expect(open.copy).toBeNull();
  expect(pane.copy).toMatchObject({ scale: 1 });
  const right: [number, number] = [0.55, 1];
  expect(apart(open, await draw(page, { quality: "low" }), { by: 10, columns: right })).toBeGreaterThan(1000);
  expect(apart(pane, open, { columns: right })).toBe(0);
});
