import { expect, test, type Locator, type Page } from "@playwright/test";
import { createContentBrowserAsset, createContentBrowserFolder, openContentBrowser, openTestProject } from "./open-test-project";

/** Each element's rendered width and font weight, in DOM order. */
function metrics(locator: Locator): Promise<{ text: string; width: number; weight: string }[]> {
  return locator.evaluateAll((elements) => elements.map((element) => ({
    text: element.textContent ?? "",
    width: element.getBoundingClientRect().width,
    weight: getComputedStyle(element).fontWeight,
  })));
}

const documentTab = (page: Page, name: string) => page.getByTestId("document-tab").filter({ hasText: name });

async function selectDocumentTab(page: Page, name: string): Promise<void> {
  await documentTab(page, name).locator(".chrome-tab-label").click();
  await expect(documentTab(page, name)).toHaveAttribute("data-active", "true");
}

test.describe("Selection keeps widths", () => {
  test("switching the active document tab, dock tab or folder changes no tab's or crumb's width or weight", async ({ page }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await createContentBrowserFolder(page, "Characters");
    for (const name of ["Rock", "Brick"]) {
      await createContentBrowserAsset(page, "Material", name);
      if ((await documentTab(page, name).count()) === 0) {
        await openContentBrowser(page);
        await page.getByTestId("content-browser-search").fill(name);
        await page.locator(`[data-asset-path*="/${name}."]`).first().dblclick();
      }
      await expect(documentTab(page, name)).toHaveCount(1, { timeout: 20_000 });
    }

    // Document tabs: the Content Browser tab keeps its natural width, so a heavier active label would widen it.
    const labels = page.locator('[data-testid="document-tab"] .chrome-tab-label');
    const tabs = page.getByTestId("document-tab");
    await selectDocumentTab(page, "Content Browser");
    const tabWidths = await metrics(tabs);
    const labelMetrics = await metrics(labels);
    expect(new Set(labelMetrics.map((label) => label.weight)).size, "one weight for active and inactive tabs").toBe(1);
    for (const name of ["Rock", "Brick", "Content Browser"]) {
      await selectDocumentTab(page, name);
      expect(await metrics(tabs), `tab widths with ${name} active`).toEqual(tabWidths);
      expect(await metrics(labels), `tab labels with ${name} active`).toEqual(labelMetrics);
    }

    // Dock tabs inside a document: a visible (active) tab keeps its strip's weight, as hidden tabs do.
    await selectDocumentTab(page, "Rock");
    const activeDockTabs = page.getByTestId("document-workspace-material").locator(".dv-tab.dv-active-tab");
    await expect(activeDockTabs.first()).toBeVisible();
    const dockWeights = await activeDockTabs.evaluateAll((elements) => elements.map((element) => [
      getComputedStyle(element).fontWeight,
      getComputedStyle(element.closest(".dv-tabs-container")!).fontWeight,
    ]));
    for (const [tab, strip] of dockWeights) expect(tab).toBe(strip);

    // Content Browser crumbs: "Content" measures the same as the current folder and as an ancestor.
    await openContentBrowser(page);
    await page.getByTestId("content-browser-search").fill("");
    const location = page.getByRole("navigation", { name: "Folder Location" });
    const crumbs = location.getByTestId("folder-breadcrumb");
    await expect(crumbs).toHaveText(["Content"]);
    const [rootAsCurrent] = await metrics(crumbs);
    await page.getByTestId("content-folder-assets/Characters").dblclick();
    await expect(crumbs).toHaveText(["Content", "Characters"]);
    const deeper = await metrics(crumbs);
    expect(deeper[0]).toEqual(rootAsCurrent);
    expect(deeper[1]!.weight).toBe(rootAsCurrent!.weight);
    await location.getByRole("button", { name: "Parent Folder" }).click();
    await expect(crumbs).toHaveText(["Content"]);
    expect((await metrics(crumbs))[0]).toEqual(rootAsCurrent);
  });
});
