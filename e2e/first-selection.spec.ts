import { expect, test, type Page } from "@playwright/test";
import { openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";
import { startSimulation } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

/*
 * What the first selection of a viewport would do for the first time: compile programs, make textures or load scripts.
 * An editor viewport prepares all of it while it is left alone (`SelectionWarmUp`), so a tap finds nothing left to do.
 * Counts, never times: a software GPU draws slowly, but compiles the same programs.
 */
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type WarmUp = { settled: boolean; waiting: number; prepared: number } | null | undefined;
type Hosts = typeof globalThis & {
  __firstTimeWork: { programs: string[]; textures: number };
  __hapticViewportTest?: {
    actorCanvasFraction: (actorId: string) => { x: number; y: number } | null;
    renderingBaseline: () => { render: { selectionWarmUp?: WarmUp; drawPasses?: { outlines: number } } } | null;
  };
  __hapticPlayTest?: { tickIndex: () => number };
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
    // Nor has a Camera, whose selection shows a preview.
    { name: "a Camera", actor: "actor-camera", outlined: false, select: () => page.getByTestId("tree-row-actor:actor-camera").click() },
    { name: "the model again", actor: "actor-1", outlined: true, select: tap(model) },
  ];
  for (const { name, actor, outlined, select } of steps) {
    const before = await firstTimeWork(page);
    await select();
    await expect(page.getByTestId(`tree-row-actor:${actor}`)).toHaveAttribute("aria-selected", "true");
    if (outlined) await expect.poll(() => outlineDraws(page), name).toBeGreaterThan(0);
    else await expect.poll(() => outlineDraws(page), name).toBe(0);
    if (actor === "actor-camera") await expect(page.getByTestId("camera-preview"), "the preview is drawn").toHaveAttribute("width", "320");
    expect(await workSince(page, before), name).toEqual(NOTHING);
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

test("a Simulation builds what draws its selections once, with the first", async ({ page }) => {
  test.setTimeout(150_000);
  // Every row of the Outliner shows, whichever is selected.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await countFirstTimeWork(page);
  await withoutThumbnails(page);
  await openTestProject(page);
  await openMainScene(page);
  await startSimulation(page);
  const input = page.getByTestId("simulation-input-mode");
  await input.click();
  await expect(input).toHaveAttribute("data-input-mode", "edit");
  const outliner = page.getByTestId("simulation-outliner"), inspector = page.getByTestId("simulation-inspector");
  const select = async (name: string) => {
    const before = await firstTimeWork(page);
    await outliner.getByText(name, { exact: true }).first().click();
    await expect(inspector.getByRole("textbox", { name: "Position X", exact: true })).toBeEnabled();
    // The frames that draw it: the game's own go on meanwhile.
    const from = await page.evaluate(() => (globalThis as Hosts).__hapticPlayTest!.tickIndex());
    await expect.poll(() => page.evaluate(() => (globalThis as Hosts).__hapticPlayTest!.tickIndex())).toBeGreaterThan(from + 20);
    return workSince(page, before);
  };
  expect((await select("Floor")).textures, "Play prepares none of it").toBeGreaterThan(0);
  for (const name of ["Mannequin", "Floor"]) expect(await select(name), name).toEqual(NOTHING);
});
