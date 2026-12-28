import { expect, test, type Locator, type Page } from "@playwright/test";
import { openTestProject, setDeviceScalability } from "./open-test-project";

/** Tab, or Shift+Tab with `back`, until `target` has the focus. */
async function tabTo(page: Page, target: Locator, { back = false, limit = 90 } = {}): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < limit; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  await expect(target).toBeFocused();
}

const activeTab = (page: Page) => page.getByTestId("document-tab-active");
const tile = (page: Page, name: string) => page.locator(`[data-testid^="content-item-assets/${name}."]`);

/** Tabs to the asset grid's one stop, then moves to `target` with the arrow keys. */
async function arrowToTile(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const stop = page.locator('[data-testid="content-browser-asset-grid"] [data-grid-key][tabindex="0"]');
  await expect(stop).toHaveCount(1);
  await tabTo(page, stop);
  await page.keyboard.press("Home");
  for (let presses = 0; presses < 40 && !(await target.evaluate((element) => element === document.activeElement)); presses++)
    await page.keyboard.press("ArrowRight");
  await expect(target).toBeFocused();
}

/** Creates an asset from the Content Browser's New Asset menu, whose document opens. */
async function createAsset(page: Page, type: string, name: string): Promise<void> {
  await tabTo(page, page.getByTestId("content-browser-new-asset"));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("new-asset-type-menu-query")).toBeFocused();
  await page.keyboard.type(type);
  await expect(page.getByTestId(`search-item-${type}`)).toBeVisible();
  await tabToOption(page, page.getByTestId(`search-item-${type}`));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("new-asset-name")).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(activeTab(page)).toContainText(name);
  await expect(activeTab(page)).toBeFocused();
}

/** Arrow Down until a menu's item has the focus. */
async function tabToOption(page: Page, item: Locator): Promise<void> {
  for (let presses = 0; presses < 20 && !(await item.evaluate((element) => element === document.activeElement)); presses++)
    await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
}

test("the main paths work with the keyboard alone, and focus is never dropped", async ({ page }) => {
  test.setTimeout(120_000);
  // The scene draws on a software GPU here, and every Tab waits for a frame.
  await setDeviceScalability(page, "low");
  await openTestProject(page);

  await test.step("create, rename, duplicate and delete an asset", async () => {
    await createAsset(page, "Material", "KeyMat");
    await tabTo(page, page.getByRole("button", { name: "Close KeyMat" }));
    await page.keyboard.press("Enter");
    // The closed tab had the focus: it goes to the tab now shown.
    await expect(activeTab(page)).toBeFocused();
    await expect(activeTab(page)).toContainText("Content Browser");
    await arrowToTile(page, tile(page, "KeyMat"));
    await page.keyboard.press("Space");
    await expect(tile(page, "KeyMat")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("F2");
    await expect(page.getByRole("textbox", { name: "Asset Name" })).toBeFocused();
    await page.keyboard.type("KeyTwo");
    await page.keyboard.press("Enter");
    // The grid keeps the focus, so its shortcuts act on the renamed tile.
    await expect(page.getByTestId("content-browser-asset-grid")).toBeFocused();
    await expect(tile(page, "KeyTwo")).toHaveAttribute("aria-pressed", "true");
    // Asset shortcuts wait for the rename to be written, as Import does.
    await expect(page.getByTestId("content-browser-new-asset")).toBeEnabled();
    await page.keyboard.press("ControlOrMeta+d");
    await expect(tile(page, "KeyTwo_2")).toBeVisible();
    await arrowToTile(page, tile(page, "KeyTwo_2"));
    await page.keyboard.press("Space");
    await page.keyboard.press("Delete");
    await tabTo(page, page.getByTestId("content-browser-delete-confirm"));
    await page.keyboard.press("Enter");
    await expect(tile(page, "KeyTwo_2")).toHaveCount(0);
    await expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0);
    await expect(page.locator("body")).not.toBeFocused();
  });

  await test.step("save, and open, search and close Settings", async () => {
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("editor-status-bar")).toContainText("All Changes Saved");
    await tabTo(page, page.getByTestId("settings-menu"), { back: true });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("project-settings")).toBeFocused();
    await page.keyboard.press("Enter");
    const settings = page.getByRole("dialog", { name: "Project Settings" });
    const search = settings.getByRole("textbox", { name: "Search settings" });
    await expect(search).toBeFocused();
    await page.keyboard.type("Infinite Loop");
    await tabTo(page, settings.getByRole("button", { name: /^Infinite Loop Detection/ }));
    await page.keyboard.press("Enter");
    const loops = settings.getByRole("switch", { name: "Infinite Loop Detection" });
    await tabTo(page, loops);
    await expect(loops).toHaveAccessibleDescription(/runaway scripts/);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-menu")).toBeFocused();
  });

  await test.step("add and delete a node, save, and go back to the Content Browser", async () => {
    await createAsset(page, "Class", "KeyHero");
    await tabTo(page, page.getByTestId("graph-add-node"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("node-palette-search")).toBeFocused();
    await page.keyboard.type("Print String");
    await expect(page.getByRole("treeitem", { name: /^Print String/, selected: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("graph-add-node")).toBeFocused();
    const node = page.getByRole("group", { name: "Print String", exact: true });
    await tabTo(page, node);
    await page.keyboard.press("Shift+F10");
    await expect(page.getByRole("menuitem", { name: "Break Links" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(node).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Delete");
    await expect(node).toHaveCount(0);
    await expect(page.locator("body")).not.toBeFocused();
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("editor-status-bar")).toContainText("All Changes Saved");
    await tabTo(page, page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').getByRole("button"), { back: true });
    await page.keyboard.press("Enter");
    await expect(activeTab(page)).toContainText("Content Browser");
  });

  await test.step("open an asset, whose tab takes the focus", async () => {
    await arrowToTile(page, tile(page, "main"));
    await page.keyboard.press("Space");
    await page.keyboard.press("Enter");
    await expect(activeTab(page)).toContainText("main");
    await expect(activeTab(page)).toBeFocused({ timeout: 30_000 });
  });

  await test.step("play and stop", async () => {
    await tabTo(page, page.getByTestId("play-preview"), { back: true });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-scene-loading", "false", { timeout: 60_000 });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("play-preview")).toBeFocused();
  });

  await test.step("select an actor, open its menu, edit rows and add and remove a component", async () => {
    const outliner = page.getByRole("tree", { name: "Actors" });
    await tabTo(page, outliner);
    await page.keyboard.press("End");
    await expect(outliner.getByRole("treeitem", { selected: true })).toHaveCount(1);
    await page.keyboard.press("Shift+F10");
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(outliner).toBeFocused();

    const x = page.getByTestId("property-actor-position-x");
    await tabTo(page, x);
    await page.keyboard.type("3");
    await page.keyboard.press("Enter");
    await expect(x).toHaveValue(/^3/);
    await expect(x).toBeFocused();
    const visible = page.getByRole("checkbox", { name: "Visible" });
    await tabTo(page, visible);
    await page.keyboard.press("Space");
    await expect(visible).not.toBeChecked();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(visible).toBeChecked();

    const add = page.getByTestId("details-add-component");
    await tabTo(page, add);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("add-component-catalog-search")).toBeFocused();
    await page.keyboard.type("Audio");
    await page.keyboard.press("Enter");
    await expect(add).toBeFocused();
    const remove = page.getByRole("button", { name: /^Remove .*Audio/ });
    await tabTo(page, remove.first());
    await page.keyboard.press("Enter");
    await expect(remove).toHaveCount(0);
    await expect(page.locator("body")).not.toBeFocused();
  });
});
