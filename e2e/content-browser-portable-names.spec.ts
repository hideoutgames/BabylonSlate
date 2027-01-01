import { expect, test } from "@playwright/test";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openContentBrowser, selectContentBrowserAssetsFolder } from "./open-test-project";

const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

test.use({ deviceScaleFactor: 2 });

/** An Enum asset's file bytes, so the folder it is placed in exists. */
async function enumAsset(guid: string, name: string) {
  return encodeAssetDocument({
    guid,
    type: "Enum",
    name,
    version: createDefaultMigrationRegistry().currentVersion("Enum"),
    payload: { members: [] },
  });
}

test("Rename refuses a folder name that differs from another folder's only by letter case, inline, before writing", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const files = await minimalProjectFiles();
  files.set("assets/Textures/Rock.hasset", await enumAsset("00000000-0000-4000-8000-0000000000b1", "Rock"));
  files.set("assets/Other/Stone.hasset", await enumAsset("00000000-0000-4000-8000-0000000000b2", "Stone"));
  await openMinimalTestProject(page, files);
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);

  await page.getByTestId("content-folder-assets/Other").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const field = page.getByTestId("content-folder-rename-assets/Other");
  await expect(field).toBeFocused();
  await field.fill("textures");
  await field.press("Enter");

  // The refused name opens in Rename Folder with why, and nothing moves.
  const dialog = page.getByTestId("content-browser-name-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("content-browser-name-taken")).toHaveText(
    'A folder named "Textures" already exists here. Names that differ only by letter case cannot share a folder.',
  );
  await expect(page.getByTestId("content-browser-name-confirm")).toBeDisabled();
  if (SHOT_DIR) await dialog.screenshot({ path: `${SHOT_DIR}/rename-folder-case-only.png` });

  // Another name goes through.
  await page.getByTestId("content-browser-name-input").fill("Stones");
  await expect(page.getByTestId("content-browser-name-taken")).toHaveCount(0);
  await page.getByTestId("content-browser-name-confirm").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("content-folder-assets/Stones")).toBeVisible();
  await expect(page.getByTestId("content-folder-assets/Textures")).toBeVisible();
});

test("a click on Create behind Choose Location closes the picker alone, and the next one creates the asset", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMinimalTestProject(page);
  await openContentBrowser(page);
  await page.getByTestId("content-browser-new-asset").click();
  await page.getByTestId("new-asset-type-menu-query").fill("Enum");
  await page.getByTestId("search-item-Enum").first().click();
  await page.getByTestId("new-asset-name").fill("Kinds");
  const create = (await page.getByTestId("content-browser-new-asset-create").boundingBox())!, at = [create.x + create.width / 2, create.y + create.height / 2] as const;
  await page.getByTestId("new-asset-location").click();
  const picker = page.getByTestId("new-asset-location-picker");
  await expect(picker).toBeVisible();
  await page.mouse.click(...at);
  await expect(picker).toHaveCount(0);
  await expect(page.getByTestId("content-browser-new-asset-dialog")).toBeVisible();
  await expect(page.getByTestId("new-asset-name")).toHaveValue("Kinds");
  await page.mouse.click(...at);
  await expect(page.getByTestId("content-browser-new-asset-dialog")).toHaveCount(0);
  // The new asset opens.
  await expect(page.getByTestId("document-tab").filter({ hasText: "Kinds" })).toBeVisible();
});

test("the tooltip of New Asset takes no click meant for the tab under it", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMinimalTestProject(page);
  await openContentBrowser(page);
  await page.getByTestId("content-browser-new-asset").hover();
  const tip = page.locator('[data-slot="tooltip-content"]').filter({ hasText: "New Asset" });
  await expect(tip).toBeVisible();
  const over = (await tip.boundingBox())!, tab = (await page.getByTestId("document-tab").first().boundingBox())!;
  const x = (Math.max(over.x, tab.x) + Math.min(over.x + over.width, tab.x + tab.width)) / 2, y = (Math.max(over.y, tab.y) + Math.min(over.y + over.height, tab.y + tab.height)) / 2;
  expect([x > over.x && x < over.x + over.width, y > over.y && y < over.y + over.height]).toEqual([true, true]);
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-testid="document-tab"]') !== null, [x, y])).toBe(true);
});
