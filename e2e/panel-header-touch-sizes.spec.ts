import { expect, test, type Locator, type Page } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";

async function size(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { width: box!.width, height: box!.height };
}

async function iconSize(locator: Locator) {
  return size(locator.locator("svg").first());
}

/** The editor control a tap at this point lands on. */
function testIdAt(page: Page, x: number, y: number) {
  return page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest("[data-testid]")?.getAttribute("data-testid") ?? null, [x, y]);
}

test.describe("Panel header touch sizes", { tag: IPAD_TEST_TAG }, () => {
  test("Inspector searches, Add Component and the Scale link match the Outliner header and still respond to taps", async ({ page }, testInfo) => {
    const touch = testInfo.project.name === "ipad-landscape";
    const press = (locator: Locator) => (touch ? locator.tap() : locator.click());
    await openMinimalTestProject(page);
    await openMainScene(page);
    await press(page.getByTestId("tree-row-actor:actor-1"));

    const outlinerSearch = page.getByTestId("outliner-search");
    const outlinerAdd = page.getByTestId("outliner-add-actor");
    const filter = page.getByRole("textbox", { name: "Filter Properties" });
    const componentSearch = page.getByTestId("details-component-search");
    const addComponent = page.getByTestId("details-add-component");
    const link = page.getByTestId("property-actor-scale-link");
    await expect(addComponent).toBeVisible();

    // The Outliner's compact header is the reference in both layouts.
    const reference = await size(outlinerAdd);
    expect(reference).toEqual({ width: 28, height: 28 });
    expect(await size(addComponent)).toEqual(reference);
    expect(await iconSize(addComponent)).toEqual(await iconSize(outlinerAdd));
    const searchHeight = (await size(outlinerSearch)).height;
    expect(searchHeight).toBe(28);
    expect((await size(filter)).height).toBe(searchHeight);
    expect((await size(componentSearch)).height).toBe(searchHeight);
    if (touch) {
      expect(await size(link)).toEqual(reference);
      expect(await iconSize(link)).toEqual(await iconSize(outlinerAdd));
      // Touch gets a hit area, not a bigger button: 4px above Add Component still hits it, and the
      // link's hit area stops before the Scale X field beneath it.
      const add = (await addComponent.boundingBox())!;
      expect(await testIdAt(page, add.x + add.width / 2, add.y - 3)).toBe("details-add-component");
      const linkBox = (await link.boundingBox())!;
      expect(await testIdAt(page, linkBox.x + linkBox.width / 2, linkBox.y - 3)).toBe("property-actor-scale-link");
      const scaleX = (await page.getByTestId("property-actor-scale-x").boundingBox())!;
      expect(await testIdAt(page, linkBox.x + linkBox.width / 2, scaleX.y + 1)).not.toBe("property-actor-scale-link");
    } else {
      // Desktop keeps its smaller 24px link.
      expect(await size(link)).toEqual({ width: 24, height: 24 });
    }

    await expect(link).toHaveAttribute("aria-pressed", "false");
    await press(link);
    await expect(link).toHaveAttribute("aria-pressed", "true");
    await press(link);
    await expect(link).toHaveAttribute("aria-pressed", "false");

    await press(filter);
    await expect(filter).toBeFocused();
    await press(componentSearch);
    await expect(componentSearch).toBeFocused();

    await press(addComponent);
    await expect(page.getByTestId("add-component-catalog-search")).toBeVisible();
  });
});
