import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { decodeProjectZip } from "../packages/assets/src/hproject";
import { applyScalabilityPatch, defaultScalabilitySettings, qualitySettingPatch } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";

async function openPackaging(page: Page): Promise<(label: string) => Promise<string | null>> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("packaging").click();
  const summary = page.getByTestId("packaging-summary");
  await expect(summary).toBeVisible();
  return (label) => summary.locator("div", { has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd").textContent();
}

test("a project's Packaged Scalability replaces this device's in its packages, and the Packaging summary says which is used", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  // This device draws at 40%, as a slow machine set for editing would.
  await openMinimalTestProject(page, undefined, {
    scalability: applyScalabilityPatch(defaultScalabilitySettings(), qualitySettingPatch("resolution", { scale: 0.4 })),
  });
  const warning = page.getByTestId("packaging-resolution-scale");
  let shown = await openPackaging(page);
  expect([await shown("Scalability From"), await shown("Overall Quality")]).toEqual(["This Device", "Custom"]);
  await expect(warning).toContainText("Resolution Scale Is 40%");
  await expect(warning).toContainText("Medium Resolution Quality sets 85%");
  await expect(warning).toContainText("Engine Settings > Scalability");
  await page.getByTestId("packaging-dialog").screenshot({ path: testInfo.outputPath("this-device.png"), animations: "disabled" });

  await page.getByRole("button", { name: "Export Settings" }).first().click();
  const status = page.getByTestId("setting-export-scalability-status");
  await expect(status).toHaveText("Packages start with this device's Scalability: Overall Quality Custom, Resolution Scale 40% (Medium Resolution Quality sets 85%).");
  const section = page.getByTestId("settings-section-packagedScalability");
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("override-off.png"), animations: "disabled" });
  await page.getByRole("switch", { name: "Override Device Scalability" }).click();
  await expect(status).toHaveText("Packages start with this project's Scalability, whichever device makes them: Overall Quality Custom, Resolution Scale 40% (Medium Resolution Quality sets 85%).");
  await section.getByRole("combobox", { name: "Overall Quality" }).click();
  await page.getByRole("option", { name: "High" }).click();
  await expect(status).toHaveText("Packages start with this project's Scalability, whichever device makes them: Overall Quality High.");
  await page.screenshot({ path: testInfo.outputPath("override-on.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-modal")).toHaveCount(0);

  shown = await openPackaging(page);
  expect([await shown("Scalability From"), await shown("Overall Quality")]).toEqual(["Project Override", "High"]);
  await expect(warning).toHaveCount(0);
  await page.getByTestId("packaging-dialog").screenshot({ path: testInfo.outputPath("project-override.png"), animations: "disabled" });
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByTestId("packaging-package").click();
  const files = decodeProjectZip(new Uint8Array(await readFile((await (await download).path())!)));
  const game = JSON.parse(new TextDecoder().decode(files.find((file) => file.path === "game.json")!.data)) as { render: { quality: Record<string, { preset?: string; scale?: number }> } };
  expect(game.render.quality).toMatchObject({ resolution: { preset: "high", scale: 1 }, textures: { preset: "high" } });
});
