import { expect, test, type Page } from "@playwright/test";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { enableTouchLayout, openContentBrowser, selectContentBrowserAssetsFolder } from "./open-test-project";

const tile = (page: Page, path: string) => page.locator(`[data-asset-path="${path}"]`);

/** Two Enums in the Content folder and one in a folder beside them; the Content folder is open. */
async function openFolders(page: Page) {
  const files = await minimalProjectFiles();
  const version = createDefaultMigrationRegistry().currentVersion("Enum");
  for (const [index, path] of ["assets/Rock.hasset", "assets/Stone.hasset", "assets/Other/Wood.hasset"].entries()) {
    const name = path.split("/").at(-1)!.replace(".hasset", "");
    files.set(path, await encodeAssetDocument({
      guid: `00000000-0000-4000-8000-0000000000c${index}`, type: "Enum", name, version, payload: { members: [] },
    }));
  }
  await openMinimalTestProject(page, files);
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  await expect(tile(page, "assets/Rock.hasset")).toBeVisible();
}

const center = async (page: Page, locator: ReturnType<typeof tile>) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The moved asset left the open folder, which stays open with the rest of its assets. */
async function expectMovedOut(page: Page) {
  await expect(tile(page, "assets/Rock.hasset")).toHaveCount(0);
  await expect(tile(page, "assets/Stone.hasset")).toBeVisible();
  await page.getByTestId("tree-row-assets/Other").click();
  await expect(tile(page, "assets/Other/Rock.hasset")).toBeVisible();
  await expect(tile(page, "assets/Other/Wood.hasset")).toBeVisible();
}

test("a tile dragged with the mouse goes into the folder of the tree it is dropped on, not into a folder card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFolders(page);
  const hint = page.getByTestId("content-browser-drop-hint");
  const from = await center(page, tile(page, "assets/Rock.hasset"));
  const card = await center(page, page.getByTestId("content-folder-assets/Other"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(card.x, card.y, { steps: 8 });
  await expect(hint).toHaveAttribute("data-allowed", "false");
  await page.mouse.up();
  await expect(hint).toHaveCount(0);
  await expect(tile(page, "assets/Rock.hasset")).toBeVisible();

  const folder = await center(page, page.getByTestId("tree-row-assets/Other"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(folder.x, folder.y, { steps: 8 });
  await expect(hint).toContainText("Rock to");
  await page.mouse.up();
  await expectMovedOut(page);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 1194, height: 834 } });

  test("a tile dragged sideways with a finger goes into the folder of the tree, and an upward swipe still scrolls", async ({ page }) => {
    await enableTouchLayout(page);
    await openFolders(page);
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await touch("touchStart", from);
      for (let step = 1; step <= 10; step += 1) {
        await touch("touchMove", { x: from.x + (to.x - from.x) * step / 10, y: from.y + (to.y - from.y) * step / 10 });
        await page.waitForTimeout(16);
      }
    };
    const hint = page.getByTestId("content-browser-drop-hint");
    const from = await center(page, tile(page, "assets/Rock.hasset"));
    await drag(from, { x: from.x, y: from.y - 80 });
    await expect(hint).toHaveCount(0);
    await touch("touchEnd");

    await drag(from, await center(page, page.getByTestId("tree-row-assets/Other")));
    await expect(hint).toContainText("Rock to");
    await touch("touchEnd");
    await expectMovedOut(page);
  });
});
