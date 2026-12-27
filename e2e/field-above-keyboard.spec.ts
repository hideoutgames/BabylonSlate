import { expect, test, type Page } from "@playwright/test";
import { fakeKeyboard, setKeyboard } from "./fake-keyboard";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { enableTouchLayout, openAssetFromBrowser, openContentBrowser, openMainScene, openTestProject } from "./open-test-project";

const KEYBOARD_PX = 400;

const layout = (page: Page) => page.evaluate(() => {
  const field = document.activeElement!.getBoundingClientRect();
  return { page: document.getElementById("root")!.getBoundingClientRect().top, field: { top: field.top, bottom: field.bottom }, height: innerHeight };
});

/** Opens the keyboard over the focused field, which must come to lie above it, and closes it again. */
async function expectAboveKeyboard(page: Page, { covered }: { covered: boolean }): Promise<void> {
  await expect(page.locator("input:focus, textarea:focus")).toHaveCount(1);
  const before = await layout(page);
  const visible = before.height - KEYBOARD_PX;
  expect(before.field.bottom > visible).toBe(covered);
  await setKeyboard(page, { height: visible, offsetTop: 0 });
  await expect.poll(async () => (await layout(page)).field.bottom).toBeLessThanOrEqual(visible);
  expect((await layout(page)).field.top).toBeGreaterThanOrEqual(0);
  await setKeyboard(page, null);
  expect((await layout(page)).page).toBe(0);
}

test.describe("Text fields above the on-screen keyboard", { tag: IPAD_TEST_TAG }, () => {
  test.beforeEach(async ({ page }) => {
    await enableTouchLayout(page);
    await fakeKeyboard(page);
    await openTestProject(page);
  });

  test("new Class members rename above it", async ({ page }) => {
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    const panel = page.locator('[data-testid="my-class-panel"]:visible');
    const add = async (section: string, item?: string) => {
      await panel.getByTestId(`class-add-${section}`).click();
      if (item) await page.getByTestId(item).first().click();
      await expect(page.getByRole("textbox", { name: /^Rename / })).toBeFocused();
    };
    await add("dispatchers");
    await expectAboveKeyboard(page, { covered: true });
    await page.keyboard.press("Enter");
    await add("events", "search-item-__new__");
    await expectAboveKeyboard(page, { covered: true });
    await page.keyboard.press("Enter");
    // These two are high in the list; the rule must hold wherever the row is.
    for (const [section, item] of [["functions", "search-item-__new__"], ["variables", "search-item-bool"]] as const) {
      await add(section, item);
      await setKeyboard(page, { height: 300, offsetTop: 0 });
      await expect.poll(async () => (await layout(page)).field.bottom).toBeLessThanOrEqual(300);
      await setKeyboard(page, null);
      await page.keyboard.press("Enter");
    }
  });

  test("a scene's fields, new folders and dialog fields stay above it", async ({ page }) => {
    await openMainScene(page);
    const covering = async () => {
      const { field, height } = await layout(page);
      // Whatever the layout, this keyboard covers the field.
      const visible = Math.min(height - 80, field.top - 10);
      await setKeyboard(page, { height: visible, offsetTop: 0 });
      await expect.poll(async () => (await layout(page)).field.bottom).toBeLessThanOrEqual(visible);
      await setKeyboard(page, null);
      expect((await layout(page)).page).toBe(0);
    };
    await page.locator('[data-testid^="tree-row-actor:"]').last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(page.getByRole("textbox", { name: /^Rename / })).toBeFocused();
    await covering();
    await page.keyboard.press("Escape");

    await page.getByTestId("scene-assets-search").click();
    await covering();

    await openContentBrowser(page);
    await page.getByTestId("content-browser-asset-grid").click({ button: "right", position: { x: 500, y: 500 } });
    await page.getByRole("menuitem", { name: "New Folder" }).click();
    await expect(page.getByRole("textbox", { name: "Folder Name" })).toBeFocused();
    await covering();
    await page.keyboard.press("Escape");

    await page.getByTestId("settings-menu").click();
    await page.getByTestId("engine-settings").click();
    await page.getByTestId("setting-autosave-interval").click();
    await covering();
  });

  test("a field that is visible already does not move, nor does the page while iOS shows it", async ({ page }) => {
    await openMainScene(page);
    await page.locator('[data-testid^="tree-row-actor:"]').first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const before = await layout(page);
    await setKeyboard(page, { height: before.height - KEYBOARD_PX, offsetTop: 0 });
    // Longer than the wait for iOS's own reveal.
    await page.waitForTimeout(400);
    expect(await layout(page)).toEqual(before);
    await setKeyboard(page, null);
    // A field low on the screen that iOS has panned to by itself.
    await page.getByTestId("scene-assets-search").click();
    const low = await layout(page);
    const height = Math.min(low.height - 80, low.field.top - 10);
    await setKeyboard(page, { height, offsetTop: low.field.bottom + 8 - height });
    await page.waitForTimeout(400);
    expect(await layout(page)).toEqual(low);
  });
});
