import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { unsavedPlayDialog } from "./unsaved-play";

test("Packaging asks about unsaved changes: Cancel and Escape package nothing, Save & Package saves everything and packages", async ({ page }, testInfo) => {
  await openMinimalTestProject(page);
  await page.removeLocatorHandler(unsavedPlayDialog(page));
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-export").click();
  const name = page.getByTestId("setting-app-display-name").locator("input").or(page.getByTestId("setting-app-display-name").and(page.locator("input"))).first();
  await name.fill("Harbour Run");
  await name.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-modal")).toHaveCount(0);
  await expect(page.getByTestId("save-all-dirty")).toBeVisible();

  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  const packaging = page.getByTestId("packaging-dialog");
  const question = unsavedPlayDialog(page);
  await page.keyboard.press("ControlOrMeta+Shift+B");
  await expect(packaging).toBeVisible();

  await page.getByTestId("packaging-package").click();
  await expect(question).toContainText("Packaging uses the saved project. Save your changes before packaging?");
  await expect(question.getByRole("button")).toHaveText(["Cancel", "Save & Package"]);
  await expect(page.getByTestId("play-unsaved-names")).toHaveText("Project Settings");
  await page.screenshot({ path: testInfo.outputPath("packaging-unsaved.png"), animations: "disabled" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);

  // Escape answers the question alone: the window stays.
  await page.getByTestId("packaging-package").click();
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(packaging).toBeVisible();
  await expect(page.getByTestId("save-all-dirty")).toBeVisible();
  await expect(page.getByTestId("packaging-package")).toBeEnabled();
  expect(downloads).toBe(0);

  await page.getByTestId("packaging-package").click();
  const download = page.waitForEvent("download");
  await question.getByRole("button", { name: "Save & Package" }).click();
  expect((await readFile((await (await download).path())!)).length).toBeGreaterThan(1000);
  await expect(packaging.getByRole("status")).toHaveText("Game package downloaded. Check your downloads.", { timeout: 60_000 });
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);

  // With nothing unsaved it asks nothing.
  const again = page.waitForEvent("download");
  await page.getByTestId("packaging-package").click();
  await again;
  await expect(question).toHaveCount(0);
});
