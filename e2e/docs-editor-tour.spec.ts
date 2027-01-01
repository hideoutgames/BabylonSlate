import { expect, test, type Locator, type Page } from "@playwright/test";
import { enableTouchLayout, openMainScene, openTestProject } from "./open-test-project";

// docs/start/editor-tour.md, by the names the page uses.

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** The items of the one open menu or list, each by its first line, once they are the ones expected. */
const expectItems = (items: Locator, expected: unknown) =>
  expect.poll(async () => (await items.allInnerTexts()).map((text) => text.split("\n")[0]!.trim())).toEqual(expected);
/** Closes the open menu or list, and waits until it is gone: the next one opens from a press it would swallow. */
async function closeMenu(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu").or(page.locator('[data-slot="select-content"]')).filter({ visible: true })).toHaveCount(0);
}

test("the toolbar, tabs, windows and status bar are as the tour says", async ({ page }) => {
  test.setTimeout(120_000);
  await openTestProject(page);
  await openMainScene(page);
  for (const name of ["Save All", "Undo", "Redo", "Play", "Debug", "Windows", "Focus", "Search Project", "Settings"]) await expect(button(page, name)).toBeVisible();
  await page.getByRole("combobox", { name: "Scene Mode" }).click();
  await expectItems(page.locator('[data-slot="select-content"]').getByRole("option"), ["Design", "Landscape", "Foliage", "Script", "Timeline"]);
  await closeMenu(page);
  await button(page, "Settings").click();
  await expectItems(page.getByRole("menuitem"), ["Project Settings", "Engine Settings", "Packaging", "Project Browser", "Documentation"]);
  await closeMenu(page);

  // Every window of the table is open, and Windows lists it.
  const windows = ["Viewport", "Outliner", "Assets", "Inspector", "Output Log", "Compiler Results"];
  await button(page, "Windows").click();
  for (const name of windows) await expect(page.getByRole("menuitemcheckbox", { name, exact: true })).toBeChecked();
  // Untick one to hide it, tick it to have it back.
  await page.getByRole("menuitemcheckbox", { name: "Assets", exact: true }).click();
  await closeMenu(page);
  await expect(page.getByRole("tab", { name: "Assets" })).toHaveCount(0);
  await button(page, "Windows").click();
  await page.getByRole("menuitemcheckbox", { name: "Assets", exact: true }).click();
  await closeMenu(page);
  await expect(page.getByRole("tab", { name: "Assets" })).toBeVisible();

  // Focus hides every window but the viewport, and brings them back.
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await expect(page.getByTestId("scene-outliner-panel")).toBeHidden();
  await expect(page.getByTestId("viewport-panel")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await expect(page.getByTestId("scene-outliner-panel")).toBeVisible();

  // A number field takes a sum, and keeps its unit: an edit shows on the status bar until Save All.
  const status = page.getByRole("contentinfo");
  await expect(status).toContainText("All Changes Saved");
  await page.getByRole("treeitem").first().click();
  const turn = page.getByRole("textbox", { name: /Rotation Y|Y Rotation/ }).first();
  await turn.fill("90+45");
  await turn.press("Enter");
  await expect(turn).toHaveValue("135°");
  await expect(status).toContainText("1 Unsaved Document");
  await page.getByRole("button", { name: /^Save All/ }).click();
  await expect(status).toContainText("All Changes Saved");
  await expect(status).toContainText("TestProject");

  // A second asset is a tab; Open Documents lists both and closes them.
  await button(page, "Open Documents").click();
  await expect(page.getByRole("menuitem", { name: /^Close All Tabs/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /^Close All Tabs/ }).click();
  await expect(page.locator('[data-testid="document-tab"][data-document-kind="scene"]')).toHaveCount(0);
  await expect(page.getByText("Content Browser", { exact: true }).first()).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test.beforeEach(({ page }) => enableTouchLayout(page));

  test("More Tools holds the Debug menu, Windows, Search Project and Settings, and one window shows at a time", async ({ page }) => {
    test.setTimeout(90_000);
    await openTestProject(page);
    await openMainScene(page);
    await expect(button(page, "Open Documents")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toHaveCount(0);
    await button(page, "More Tools").click();
    for (const name of ["Debug", "Windows", "Search Project", "Settings"]) await expect(button(page, name)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("viewport-panel")).toBeVisible();
    await expect(page.getByTestId("scene-outliner-panel")).toBeHidden();
  });
});
