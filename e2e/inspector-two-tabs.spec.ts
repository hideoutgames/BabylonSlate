import { expect, test, type Page } from "@playwright/test";
import { createContentBrowserAsset, openTestProject } from "./open-test-project";

const documentTab = (page: Page, name: string) => page.locator('[data-testid="document-tab"]').filter({ hasText: name });

async function showTab(page: Page, name: string): Promise<void> {
  await documentTab(page, name).getByTestId("document-tab-select").click();
  await expect(documentTab(page, name)).toHaveAttribute("data-active", "true");
}

test("the Inspector of the shown tab edits and names its own rows while another tab has the same ones", async ({ page }) => {
  test.setTimeout(120_000);
  await openTestProject(page);
  await createContentBrowserAsset(page, "Class", "AlphaHero", "Actor");
  await createContentBrowserAsset(page, "Class", "BetaHero", "Actor");
  const hitEvents = page.getByTestId("inspector-actor-defaults").filter({ visible: true }).locator('[data-property-row-id="generateHitEvents"]');
  const checkbox = hitEvents.getByTestId("property-generateHitEvents");
  // Both Inspectors stay mounted once their tabs were shown.
  await showTab(page, "AlphaHero");
  await expect(checkbox).toBeChecked();
  await showTab(page, "BetaHero");
  await expect(checkbox).toBeChecked();
  await expect(page.locator('[data-property-row-id="generateHitEvents"]')).toHaveCount(2);

  await hitEvents.getByText("On", { exact: true }).click();
  await expect(checkbox).not.toBeChecked();
  await expect(documentTab(page, "BetaHero")).toContainText("BetaHero*");
  await expect(documentTab(page, "AlphaHero")).not.toContainText("*");
  await hitEvents.getByText("Generate Hit Events").click();
  await expect(checkbox).toBeChecked();
  await expect(hitEvents.getByRole("checkbox", { name: "Generate Hit Events" })).toBeChecked();

  await showTab(page, "AlphaHero");
  await expect(checkbox).toBeChecked();
  await expect(documentTab(page, "AlphaHero")).not.toContainText("*");
});
