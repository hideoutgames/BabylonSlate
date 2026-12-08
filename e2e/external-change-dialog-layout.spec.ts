import { expect, test, type Locator, type Page } from "@playwright/test";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser } from "./open-test-project";

const CLASS_NAME = "FT_UIClickButtonWithAVeryLongDescriptiveNameThatKeepsGoingAndGoing";
const LONG_PATH = `assets/FeatureTest/SceneLayers/${CLASS_NAME}.class.hasset`;

type TestHost = typeof globalThis & {
  __hapticTest: { touchAssetOnDisk(path: string): Promise<void>; runForegroundRescan(): Promise<void> };
};

/** Opens a Class with a long, unbreakable path, then changes its file outside the editor and rescans. */
async function showReloadFromDisk(page: Page) {
  const files = await minimalProjectFiles();
  files.set(LONG_PATH, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-0000000000a1",
    type: "Class",
    name: CLASS_NAME,
    version: createDefaultMigrationRegistry().currentVersion("Class"),
    payload: { members: [], components: [], nodes: [], edges: [] },
  }, { parentClass: "Actor" }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LONG_PATH);
  await expect(page.locator('[data-testid="document-tab"][data-document-kind="graph"]')).toHaveCount(1, { timeout: 15_000 });
  await page.evaluate(async (path) => {
    const host = (globalThis as TestHost).__hapticTest;
    await host.touchAssetOnDisk(path);
    await host.runForegroundRescan();
  }, LONG_PATH);
  const dialog = page.getByTestId("external-change-reload-clean");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

/** Both buttons and the file name lie fully inside the popup, and the popup inside the viewport. */
async function expectContained(page: Page, dialog: Locator) {
  const viewport = page.viewportSize()!;
  // A resize lays the popup out again over a few frames; measure once it is back inside the viewport.
  await expect.poll(async () => {
    const rect = await box(dialog);
    return rect.x >= 0 && rect.x + rect.width <= viewport.width;
  }).toBe(true);
  const popup = await box(dialog);
  expect(popup.x).toBeGreaterThanOrEqual(0);
  expect(popup.x + popup.width).toBeLessThanOrEqual(viewport.width);
  // The popup clips nothing sideways: its content is no wider than its box.
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const inside = async (locator: Locator) => {
    const rect = await box(locator);
    expect(rect.x).toBeGreaterThanOrEqual(popup.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(popup.x + popup.width);
    expect(rect.y).toBeGreaterThanOrEqual(popup.y);
    expect(rect.y + rect.height).toBeLessThanOrEqual(popup.y + popup.height);
  };
  await inside(page.getByTestId("external-change-reload-clean-cancel"));
  await inside(page.getByTestId("external-change-reload-clean-confirm"));
  const name = dialog.getByText(`${CLASS_NAME}.class.hasset`, { exact: true });
  await expect(name).toBeVisible();
  await inside(name);
}

test("Reload From Disk keeps a long path's file name and both buttons inside the popup at desktop and phone widths", async ({ page }) => {
  test.setTimeout(120_000);
  const dialog = await showReloadFromDisk(page);
  await expectContained(page, dialog);
  await expect(page.getByTestId("external-change-reload-clean-files")).toHaveText(LONG_PATH);

  await page.setViewportSize({ width: 360, height: 740 });
  await expectContained(page, dialog);

  await page.getByTestId("external-change-reload-clean-confirm").click();
  await expect(dialog).toHaveCount(0);
});
