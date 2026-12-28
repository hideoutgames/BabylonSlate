import { expect, test, type Page } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { closeSettings, createContentBrowserAsset, enableTouchLayout, openMainScene, openTestProject } from "./open-test-project";

/** Sets Engine Settings > Accessibility > Touch Target Size, a slider in steps, with its keys. */
async function setTouchTargetSize(page: Page, scale: number): Promise<void> {
  await page.getByTestId("settings-menu").tap();
  await page.getByTestId("engine-settings").tap();
  await page.getByRole("dialog").getByRole("button", { name: "Accessibility", exact: true }).tap();
  const slider = page.getByTestId("setting-touch-target-size").locator("input");
  await slider.focus();
  await page.keyboard.press("Home");
  await expect(async () => {
    if (Number(await slider.inputValue()) < scale) await page.keyboard.press("ArrowRight");
    expect(Number(await slider.inputValue())).toBeCloseTo(scale);
  }).toPass({ intervals: [20] });
  await closeSettings(page, "engine-settings-modal");
}

/** One of each family that is 28px (a dock tab 24px, a checkbox 16px) at 1x. */
const FAMILIES = {
  "document tab": '[data-testid="document-tab-select"]',
  "document tab close": '[data-testid="document-tab-close"]',
  "dock tab": ".dv-tab",
  "Outliner row": '[data-testid^="tree-row-actor:"]',
  "Outliner row menu": '[data-testid^="outliner-menu-"]',
  "Outliner search": '[data-testid="outliner-search"]',
  "Add Actor": '[data-testid="outliner-add-actor"]',
  "viewport tool": '[data-testid="gizmo-tool-translate"]',
  "Inspector number field": '[data-testid="scene-details-panel"] [data-slot="input"][inputmode="decimal"], [data-numeric-scrub] ~ [data-slot="input"]',
  "Inspector checkbox": '[data-slot="checkbox"]',
} as const;

const heights = (page: Page) => page.evaluate((families) => Object.fromEntries(Object.entries(families).map(([name, selector]) => {
  const element = [...document.querySelectorAll(selector)].find((entry) => entry.checkVisibility());
  return [name, element ? Math.round(element.getBoundingClientRect().height * 10) / 10 : null];
})), FAMILIES);

/**
 * Taps just inside an element's top and bottom edges, each followed by `check`; the very edge is the element's too.
 * (Chromium moves a tap to a neighbour it prefers within a few pixels, so the taps keep 4px off it.)
 */
async function tapEdges(page: Page, selector: string, check: () => Promise<void>, reset: () => Promise<void>): Promise<void> {
  for (const edge of ["top", "bottom"] as const) {
    await reset();
    const target = page.locator(selector).first();
    const box = (await target.boundingBox())!;
    const x = box.x + Math.min(40, box.width / 2);
    const inward = edge === "top" ? 1 : -1;
    const y = edge === "top" ? box.y : box.y + box.height;
    expect(await target.evaluate((element, [atX, atY]) => element.contains(document.elementFromPoint(atX!, atY!)), [x, y + inward]), `${selector} ${edge} edge`).toBe(true);
    await page.touchscreen.tap(x, y + inward * 4);
    await check();
  }
}

test.describe("Touch Target Size", { tag: IPAD_TEST_TAG }, () => {
  test.use({ hasTouch: true });

  test("scales every control and row, whose edges take the tap, and rows stay where they are drawn", async ({ page }) => {
    test.setTimeout(180_000);
    await enableTouchLayout(page);
    await openTestProject(page);
    await openMainScene(page);
    const rows = page.locator('[data-testid^="tree-row-actor:"]');
    const first = '[data-testid^="tree-row-actor:"] >> nth=0';
    await rows.first().tap({ position: { x: 40, y: 10 } });
    await expect(page.locator('[data-slot="checkbox"]').first()).toBeVisible();
    const base = await heights(page);
    for (const [name, height] of Object.entries(base)) expect(height, name).not.toBeNull();
    expect(base).toMatchObject({ "Outliner row": 28, "Outliner row menu": 28, "viewport tool": 28, "Outliner search": 28, "Inspector number field": 28, "dock tab": 24, "Inspector checkbox": 16 });

    for (const scale of [1, 1.5, 2]) {
      await setTouchTargetSize(page, scale);
      await rows.first().tap({ position: { x: 40, y: 10 } });
      const now = await heights(page);
      for (const [name, height] of Object.entries(base)) {
        expect(Math.abs(now[name]! - height! * scale), `${name} at ${scale}x: ${now[name]}`).toBeLessThanOrEqual(1);
      }

      await tapEdges(page, first,
        () => expect(rows.first()).toHaveAttribute("aria-selected", "true"),
        () => rows.nth(1).tap({ position: { x: 40, y: 10 } }));
      await tapEdges(page, '[data-testid="gizmo-tool-rotate"]',
        () => expect(page.getByTestId("gizmo-tool-rotate")).toHaveAttribute("aria-pressed", "true"),
        () => page.getByTestId("gizmo-tool-translate").tap());
      await tapEdges(page, '[data-testid="outliner-search"]',
        () => expect(page.getByTestId("outliner-search")).toBeFocused(),
        () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()));
      const scene = page.locator('[data-testid="document-tab"][data-document-kind="scene"]');
      await tapEdges(page, '[data-testid="document-tab"][data-document-kind="scene"]',
        () => expect(scene).toHaveAttribute("data-active", "true"),
        () => page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').tap());

      // The rename field opens on the last actor's row, scrolled into the list.
      const last = rows.last();
      await last.scrollIntoViewIfNeeded();
      const name = (await last.locator("[data-tree-label]").innerText()).trim();
      await last.click({ button: "right", position: { x: 40, y: 10 } });
      await page.getByRole("menuitem", { name: "Rename" }).tap();
      const field = page.getByRole("textbox", { name: `Rename ${name}` });
      await expect(field).toBeFocused();
      const [row, input, tree] = await Promise.all([last, field, page.getByTestId("outliner-tree")].map(async (locator) => (await locator.boundingBox())!));
      expect(input!.y).toBeGreaterThanOrEqual(row!.y - 0.5);
      expect(input!.y + input!.height).toBeLessThanOrEqual(row!.y + row!.height + 0.5);
      expect(row!.y + row!.height).toBeLessThanOrEqual(tree!.y + tree!.height + 0.5);
      await page.keyboard.press("Escape");
    }
  });

  test("a list row's name and buttons stay in a narrow Inspector", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1194, height: 834 });
    await enableTouchLayout(page);
    await openTestProject(page);
    /** The buttons and names under `root` that leave its sides or show less than their whole text. */
    const cut = (root: string) => page.getByTestId(root).evaluate((panel) => {
      const sides = panel.getBoundingClientRect();
      return [...panel.querySelectorAll("button, [data-testid^='tilemap-layer-'] span, h3 > span:first-child")].filter((element) => {
        const box = element.getBoundingClientRect();
        return box.left < sides.left - 0.5 || box.right > sides.right + 0.5 || (element.tagName === "SPAN" && element.scrollWidth > element.clientWidth);
      }).map((element) => element.getAttribute("aria-label") ?? element.textContent);
    });

    await setTouchTargetSize(page, 2);
    await createContentBrowserAsset(page, "Tilemap", "Overworld");
    await page.getByTestId("document-tab-select").filter({ hasText: "Overworld" }).tap();
    await page.getByTestId("tilemap-layers-duplicate").tap();
    await expect(page.locator('[data-testid^="tilemap-layer-visibility-"]')).toHaveCount(2);
    expect(await cut("tilemap-details")).toEqual([]);

    // The mouse still rests on Save All, whose tooltip covers the Content Browser tab.
    await page.mouse.move(600, 450);
    await createContentBrowserAsset(page, "SpriteAnimation", "Walk");
    await page.getByTestId("document-tab-select").filter({ hasText: "Walk" }).tap();
    await page.getByTestId("sprite-animation-collision-shapes-add").tap();
    await page.getByTestId("sprite-animation-collision-shapes-add-box").tap();
    await expect(page.getByTestId("sprite-animation-collision-shapes-row-0-delete")).toBeVisible();
    expect(await cut("sprite-animation-editor")).toEqual([]);
  });
});
