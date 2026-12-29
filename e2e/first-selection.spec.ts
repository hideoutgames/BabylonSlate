import { expect, test, type Page } from "@playwright/test";
import { openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

/*
 * What the first selection of a viewport would do for the first time: compile programs, make textures or load scripts.
 * An editor viewport prepares all of it while it is left alone (`SelectionWarmUp`), so a tap finds nothing left to do.
 * Counts, never times: a software GPU draws slowly, but compiles the same programs.
 */
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type WarmUp = { settled: boolean; waiting: number; prepared: number; overLimit: boolean } | null | undefined;
type Hosts = typeof globalThis & {
  __firstTimeWork: { programs: string[]; textures: number };
  __hapticViewportTest?: {
    actorCanvasFraction: (actorId: string) => { x: number; y: number } | null;
    renderingBaseline: () => { render: { selectionWarmUp?: WarmUp; drawPasses?: { outlines: number } } } | null;
  };
  __hapticPrefabViewportTest?: {
    actorCanvasFraction: (componentId: string) => { x: number; y: number } | null;
    diagnostics: () => { selectionWarmUp?: WarmUp } | null;
  };
};

/** Counts every program linked and texture made on the page's WebGL contexts. Call it before the page loads. */
async function countFirstTimeWork(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const work: Hosts["__firstTimeWork"] = { programs: [], textures: 0 };
    (globalThis as Hosts).__firstTimeWork = work;
    const prototype = WebGL2RenderingContext.prototype;
    const { linkProgram, createTexture, getAttachedShaders, getShaderSource } = prototype;
    prototype.linkProgram = function (program) {
      const sources = getAttachedShaders.call(this, program)?.map((shader) => getShaderSource.call(this, shader) ?? "") ?? [];
      // The shaders' names, so a failure says which program was not prepared.
      work.programs.push(sources.map((source) => /#define SHADER_NAME (\S+)/.exec(source)?.[1] ?? "unnamed").join(" + "));
      linkProgram.call(this, program);
    };
    prototype.createTexture = function () { work.textures += 1; return createTexture.call(this); };
  });
}

/** Asset thumbnails draw in the background, into targets of their own: off, so that only the viewport's work is counted. */
async function withoutThumbnails(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, thumbnailsEnabled: false }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, "haptic:engine-settings");
}

/** The page's programs, textures and scripts so far. */
const firstTimeWork = (page: Page) => page.evaluate(() => ({
  ...(globalThis as Hosts).__firstTimeWork,
  scripts: performance.getEntriesByType("resource").filter((entry) => /\.js(?:$|\?)/.test(entry.name)).map((entry) => entry.name.split("/").pop()!),
}));

/** What joined the page's first-time work since `before`. */
async function workSince(page: Page, before: Awaited<ReturnType<typeof firstTimeWork>>) {
  const now = await firstTimeWork(page);
  return { programs: now.programs.slice(before.programs.length), textures: now.textures - before.textures, scripts: now.scripts.slice(before.scripts.length) };
}
const NOTHING = { programs: [], textures: 0, scripts: [] };

const sceneWarmUp = (page: Page) => page.evaluate(() => (globalThis as Hosts).__hapticViewportTest?.renderingBaseline()?.render.selectionWarmUp?.settled);
const outlineDraws = (page: Page) => page.evaluate(() => (globalThis as Hosts).__hapticViewportTest?.renderingBaseline()?.render.drawPasses?.outlines ?? 0);

test("the first selection in a Scene compiles nothing, makes no texture and loads no script", async ({ page }) => {
  test.setTimeout(150_000);
  await countFirstTimeWork(page);
  await withoutThumbnails(page);
  await openTestProject(page);
  await openMainScene(page);
  const canvas = page.getByTestId("viewport-canvas");
  await expect.poll(() => sceneWarmUp(page), { timeout: 60_000 }).toBe(true);
  expect(await outlineDraws(page), "nothing is outlined yet").toBe(0);

  const box = (await canvas.boundingBox())!;
  const model = (await page.evaluate(() => (globalThis as Hosts).__hapticViewportTest!.actorCanvasFraction("actor-1")))!;
  const tap = (at: { x: number; y: number }) => () => page.mouse.click(box.x + at.x * box.width, box.y + at.y * box.height);
  const steps = [
    { name: "an instanced model", actor: "actor-1", outlined: true, select: tap(model) },
    { name: "a primitive", actor: "actor-floor", outlined: true, select: tap({ x: 0.25, y: 0.75 }) },
    // A light has no silhouette: the outline goes, as it does when nothing is selected.
    { name: "a light", actor: "actor-sun", outlined: false, select: () => page.getByTestId("tree-row-actor:actor-sun").click() },
    { name: "the model again", actor: "actor-1", outlined: true, select: tap(model) },
  ];
  for (const { name, actor, outlined, select } of steps) {
    const before = await firstTimeWork(page);
    await select();
    await expect(page.getByTestId(`tree-row-actor:${actor}`)).toHaveAttribute("aria-selected", "true");
    if (outlined) await expect.poll(() => outlineDraws(page), name).toBeGreaterThan(0);
    else await expect.poll(() => outlineDraws(page), name).toBe(0);
    expect(await workSince(page, before), name).toEqual(NOTHING);
  }
});

test("Selection Warm-Up Limit in Engine Settings applies to the open Scene at once, both ways", async ({ page }) => {
  test.setTimeout(150_000);
  await withoutThumbnails(page);
  await openTestProject(page);
  await openMainScene(page);
  const warmUp = () => page.evaluate(() => (globalThis as Hosts).__hapticViewportTest?.renderingBaseline()?.render.selectionWarmUp);
  await expect.poll(warmUp, { timeout: 60_000 }).toMatchObject({ settled: true, overLimit: false });

  const uncapped = page.getByTestId("setting-selection-warm-up-uncapped"), limit = page.getByTestId("setting-selection-warm-up-limit");
  /** Changes the setting; the viewport draws on once the dialog no longer covers it. */
  const inViewportSettings = async (change: () => Promise<void>) => {
    await page.getByTestId("settings-menu").click();
    await page.getByTestId("engine-settings").click();
    await page.getByTestId("engine-settings-modal-category-viewport").click();
    await change();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("engine-settings-modal")).toHaveCount(0);
  };
  // The viewport of a test window holds between 0 and 100 MB.
  for (const [megabytes, expected] of [["0", { prepared: 0, overLimit: true }], ["100", { settled: true, overLimit: false }]] as const) {
    await inViewportSettings(async () => {
      if (await limit.isDisabled()) await uncapped.click();
      await limit.fill(megabytes);
      await limit.press("Enter");
    });
    await expect.poll(warmUp, { timeout: 60_000, message: `at ${megabytes} MB` }).toMatchObject(expected);
  }
});

test("the first pick in a Prefab preview that no Scene was shown before selects what is under it, and compiles nothing", async ({ page }) => {
  test.setTimeout(150_000);
  await countFirstTimeWork(page);
  await withoutThumbnails(page);
  await openTestProject(page);
  await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
  await page.getByText("Prefab", { exact: true }).first().click();
  const canvas = page.getByTestId("prefab-preview-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(() => page.evaluate(() => (globalThis as Hosts).__hapticPrefabViewportTest?.diagnostics()?.selectionWarmUp?.settled), { timeout: 60_000 }).toBe(true);
  const row = page.getByTestId("tree-row-prefab-mesh");
  await expect(row).toHaveAttribute("aria-selected", "false");
  const box = (await canvas.boundingBox())!;
  const mesh = (await page.evaluate(() => (globalThis as Hosts).__hapticPrefabViewportTest!.actorCanvasFraction("prefab-mesh")))!;
  const before = await firstTimeWork(page);
  // The head's side, clear of the Prefab Root's gizmo.
  await page.mouse.click(box.x + (mesh.x - 0.03) * box.width, box.y + (mesh.y - 0.13) * box.height);
  await expect(row).toHaveAttribute("aria-selected", "true");
  expect(await workSince(page, before)).toEqual(NOTHING);
});
