import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { createContentBrowserAsset, openAssetFromBrowser, openTestProject } from "./open-test-project";

/** Opens a color field's picker and returns its popup. */
async function openPicker(page: Page, testId: string) {
  await page.getByTestId(testId).click();
  const dialog = page.getByTestId(`${testId}-dialog`);
  await expect(dialog).toBeVisible();
  return dialog;
}

test("color pickers share project palettes: save a color, pick it elsewhere, edit in Project Settings, export and load", async ({ page }, testInfo) => {
  await openTestProject(page);
  await createContentBrowserAsset(page, "Material", "PaletteProbe");
  await openAssetFromBrowser(page, "assets/PaletteProbe.material.hasset");
  const graph = page.getByTestId("material-graph-editor");
  await graph.locator('.react-flow__node[data-id="baseColor"]').click();

  // The Details color row is a picker swatch beside its hex field; no native color input is left.
  const baseColor = page.getByTestId("property-color");
  await expect(baseColor).toHaveJSProperty("tagName", "BUTTON");
  await expect(page.locator('input[type="color"]')).toHaveCount(0);
  await page.getByTestId("property-color-hex").fill("#ff8000");

  // A new project has no palettes; Add Color creates one holding the picker's color.
  let picker = await openPicker(page, "property-color");
  await expect(picker.getByTestId("property-color-palette-empty")).toHaveText("No palettes yet. Add Color creates one.");
  await picker.getByRole("button", { name: "Add Color" }).click();
  await expect(picker.getByTestId("property-color-palette-select")).toHaveText(/Palette/);
  await expect(picker.getByRole("button", { name: "#FF8000 #FF8000" })).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("dirty-count")).not.toHaveText("0");

  // Another field picks the saved color: the swatch only sets the draft, Done applies it as one undoable edit.
  const emissive = "pin-default-output-emissive";
  picker = await openPicker(page, emissive);
  const before = await picker.getByTestId(`${emissive}-dialog-hex`).inputValue();
  expect(before).not.toBe("#ff8000");
  await picker.getByRole("button", { name: "#FF8000 #FF8000" }).click();
  await expect(picker.getByTestId(`${emissive}-dialog-hex`)).toHaveValue("#ff8000");
  await picker.getByRole("button", { name: "Done" }).click();
  await expect(picker).toHaveCount(0);
  picker = await openPicker(page, emissive);
  await expect(picker.getByTestId(`${emissive}-dialog-hex`)).toHaveValue("#ff8000");
  await picker.getByRole("button", { name: "Cancel" }).click();
  await page.getByTestId("undo-document").click();
  picker = await openPicker(page, emissive);
  await expect(picker.getByTestId(`${emissive}-dialog-hex`)).toHaveValue(before);

  // A second palette from the Palette Actions menu becomes the shown one; the list switches back.
  await picker.getByRole("button", { name: "Palette Actions" }).click();
  await page.getByTestId(`${emissive}-palette-new`).click();
  await expect(page.getByTestId(`${emissive}-palette-name-dialog`).getByLabel("Name")).toHaveValue("Palette 2");
  await page.getByTestId(`${emissive}-palette-name-dialog`).getByRole("button", { name: "Create" }).click();
  await expect(picker).toBeVisible();
  await expect(picker.getByTestId(`${emissive}-palette-select`)).toHaveText(/Palette 2/);
  await expect(picker.getByTestId(`${emissive}-palette-empty`)).toHaveText("This palette has no colors yet.");
  await picker.getByTestId(`${emissive}-palette-select`).click();
  await page.getByRole("option", { name: "Palette", exact: true }).click();
  await expect(picker.getByRole("button", { name: "#FF8000 #FF8000" })).toBeVisible();

  // Edit Palettes In Project Settings opens the Color Palettes page on the shared active palette.
  await picker.getByRole("button", { name: "Palette Actions" }).click();
  await page.getByTestId(`${emissive}-palette-settings`).click();
  await expect(picker).toHaveCount(0);
  const settings = page.getByTestId("settings-modal");
  await expect(settings.getByTestId("settings-modal-category-colorPalettes")).toHaveAttribute("aria-current", /.+/);
  await expect(settings.getByTestId("settings-color-palette-0")).toHaveAttribute("aria-pressed", "true");
  const name = settings.getByLabel("Palette Name");
  await name.fill("Warm");
  await name.press("Enter");
  await expect(settings.getByTestId("settings-color-palette-0")).toContainText("Warm");
  await settings.getByRole("button", { name: "Add Color" }).click();
  await settings.getByTestId("settings-color-palette-colors-1-name").fill("Accent");
  await settings.getByTestId("settings-color-palette-colors-1-name").press("Enter");
  await expect(settings.getByTestId("settings-color-palette-colors-count")).toHaveText("2 colors");

  // Export saves <Name>.hpalette; Load adds it back as a new palette with a free name.
  const download = page.waitForEvent("download");
  await settings.getByRole("button", { name: "Export Palette" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("Warm.hpalette");
  const exported = testInfo.outputPath("Warm.hpalette");
  await saved.saveAs(exported);
  expect(JSON.parse(await readFile(exported, "utf8"))).toEqual({
    kind: "colorPalette",
    formatVersion: 1,
    name: "Warm",
    swatches: [{ name: "#FF8000", color: "#ff8000ff" }, { name: "Accent", color: "#ff8000ff" }],
  });
  let chooser = page.waitForEvent("filechooser");
  await settings.getByRole("button", { name: "Load Palette" }).click();
  await (await chooser).setFiles(exported);
  await expect(settings.getByTestId("settings-color-palettes-count")).toHaveText("3 palettes");
  await expect(settings.getByTestId("settings-color-palette-2")).toContainText("Warm 2");
  await expect(settings.getByTestId("settings-color-palette-2")).toHaveAttribute("aria-pressed", "true");

  // An unreadable file adds nothing and says why.
  const broken = testInfo.outputPath("broken.hpalette");
  await writeFile(broken, "{ not json");
  chooser = page.waitForEvent("filechooser");
  await settings.getByRole("button", { name: "Load Palette" }).click();
  await (await chooser).setFiles(broken);
  await expect(page.getByTestId("color-palette-notice")).toContainText("The file is not a Haptic palette: it is not valid JSON.");
  await expect(settings.getByTestId("settings-color-palettes-count")).toHaveText("3 palettes");
  await settings.getByRole("button", { name: "Done", exact: true }).click();

  // The picker shows what Project Settings made.
  picker = await openPicker(page, "property-color");
  await expect(picker.getByTestId("property-color-palette-select")).toHaveText(/Warm 2/);
  await expect(picker.getByRole("button", { name: "Accent #FF8000" })).toBeVisible();
});
