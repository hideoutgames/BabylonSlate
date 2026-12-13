import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openAssetFromBrowser, openContentBrowser, openTestProject } from "./open-test-project";

const ONEST = path.join(process.cwd(), "engine-content/fonts/Onest");
const FONT_PATH = "assets/Onest.hasset";

type TestApi = { readAssetChunk: (path: string, chunkId: string) => Promise<Uint8Array | null> };
async function chunk(page: Page, chunkId: string): Promise<Buffer | null> {
  const bytes = await page.evaluate(async ([assetPath, id]) => {
    const value = await (globalThis as unknown as { __hapticTest: TestApi }).__hapticTest.readAssetChunk(assetPath!, id!);
    return value ? Array.from(value) : null;
  }, [FONT_PATH, chunkId]);
  return bytes ? Buffer.from(bytes) : null;
}

async function importOnest(page: Page): Promise<void> {
  await openContentBrowser(page);
  await page.getByTestId("content-browser-import-input").setInputFiles({
    name: "Onest.woff2",
    mimeType: "font/woff2",
    buffer: readFileSync(path.join(ONEST, "Onest-Latin-Variable.woff2")),
  });
}

test("importing a font file generates the same MSDF atlas in the browser's worker as the committed one", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openTestProject(page);
  await importOnest(page);
  const dialog = page.getByTestId("importing-overlay");
  await expect(dialog.getByText(/Generating MSDF Atlas: Onest/)).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByText("Import Partially Completed")).toHaveCount(0);
  // The Font's attached pair is byte for byte the committed atlas, which Node's generator test reproduces: the worker
  // (browser fontkit build, JavaScript Brotli) and Node give the same output.
  expect((await chunk(page, "msdf-atlas"))?.equals(readFileSync(path.join(ONEST, "Onest-msdf.json")))).toBe(true);
  expect((await chunk(page, "msdf-atlas-png"))?.equals(readFileSync(path.join(ONEST, "Onest-msdf.png")))).toBe(true);
  expect(errors).toEqual([]);
});

test("the Font editor removes, then generates an MSDF atlas behind a cancelable progress dialog", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openTestProject(page);
  await importOnest(page);
  await expect(page.getByTestId("importing-overlay")).toHaveCount(0, { timeout: 120_000 });
  await openAssetFromBrowser(page, FONT_PATH);
  const inspector = page.getByTestId("font-inspector");
  await expect(inspector.getByTestId("font-rep-msdf-atlas")).toHaveAttribute("data-present", "true");

  await inspector.getByTestId("font-remove-msdf").click();
  await page.getByTestId("font-remove-msdf-confirm-action").click();
  await expect(inspector.getByTestId("font-rep-msdf-atlas")).toHaveAttribute("data-present", "false");
  await expect(inspector.getByTestId("font-rep-msdf-json")).toHaveAttribute("data-present", "false");
  expect(await chunk(page, "msdf-atlas")).toBeNull();

  // Cancel while the worker draws glyphs: nothing attaches.
  await inspector.getByTestId("font-generate-msdf").click();
  const options = page.getByTestId("msdf-atlas-dialog");
  await options.getByTestId("msdf-atlas-generate").click();
  const progress = page.getByTestId("importing-overlay");
  await expect(progress.getByText(/Onest: \d+ \/ \d+ Glyphs/)).toBeVisible({ timeout: 60_000 });
  await progress.getByTestId("importing-cancel").click();
  await expect(progress).toHaveCount(0);
  await expect(inspector.getByTestId("font-rep-msdf-atlas")).toHaveAttribute("data-present", "false");

  // Basic Latin at 32 px: the progress counts its glyphs, and the atlas attaches.
  await inspector.getByTestId("font-generate-msdf").click();
  await options.getByTestId("msdf-atlas-charset").click();
  await page.getByRole("option", { name: "Basic Latin" }).click();
  await options.getByTestId("msdf-atlas-glyph-size").fill("32");
  await options.getByTestId("msdf-atlas-generate").click();
  await expect(progress.getByText(/Onest: \d+ \/ 94 Glyphs/)).toBeVisible({ timeout: 60_000 });
  await expect(progress).toHaveCount(0, { timeout: 120_000 });
  await expect(inspector.getByTestId("font-rep-msdf-atlas")).toHaveAttribute("data-present", "true");
  await expect(inspector.getByTestId("font-generate-msdf")).toHaveText("Regenerate MSDF Atlas");
  const atlas = JSON.parse((await chunk(page, "msdf-atlas"))!.toString("utf8")) as { info: { size: number }; chars: unknown[] };
  expect(atlas.info.size).toBe(32);
  expect(atlas.chars).toHaveLength(95);
  expect(errors).toEqual([]);
});

test("the Font editor offers no MSDF atlas change for the read-only built-in Onest and names Engine Content", async ({ page }) => {
  await openTestProject(page);
  await page.getByTestId("global-search").click();
  await expect(page.getByTestId("global-search-pending")).toHaveCount(0);
  await page.getByTestId("global-search-query").fill("Onest");
  await page.locator('[data-testid^="global-search-item-"]').filter({ hasText: "Onest" }).first().click();
  const inspector = page.getByTestId("font-inspector");
  await expect(inspector.getByTestId("font-generate-msdf")).toHaveText("Regenerate MSDF Atlas");
  for (const id of ["font-generate-msdf", "font-import-msdf", "font-remove-msdf"]) {
    await expect(inspector.getByTestId(id)).toBeDisabled();
  }
  await expect(inspector.getByTestId("font-msdf-read-only")).toHaveText("Engine Content is read-only, so this Font's MSDF atlas cannot change.");
});
