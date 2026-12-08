import { expect, test, type Page } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { saveAllIfEnabled } from "./save-all";

interface SavedPalette {
  name: string;
  swatches: { name: string; color: number[] }[];
}

/** The minimal test project's saved Color Palettes, read from its project.json in OPFS. */
const savedPalettes = (page: Page) => page.evaluate(async () => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify("opfs:TestProject")));
  const folder = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const project = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
  const text = await (await (await project.getFileHandle("project.json")).getFile()).text();
  return (JSON.parse(text) as { settings: { colorPalettes?: SavedPalette[] } }).settings.colorPalettes ?? [];
});

const GPL = [
  "GIMP Palette",
  "Name: Harbour Dusk",
  "Columns: 3",
  "#",
  "255 128   0\tLantern",
  " 18  52  86\tDeep Water",
  "240 240 240",
  "",
].join("\n");

test("Palette Converter imports a GIMP palette chosen from the Settings menu into the project's Color Palettes", async ({ page }) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page);

  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-extensions").click();
  const settings = page.getByTestId("settings-modal");
  const toggle = settings.getByRole("switch", { name: "Enable Palette Converter", exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await page.getByRole("alertdialog", { name: "Enable Experimental Extension", exact: true })
    .getByRole("button", { name: "Enable", exact: true }).click();
  await expect(settings.getByRole("button", { name: "Import Palette File…", exact: true })).toBeVisible();
  await settings.locator('[data-slot="dialog-close"]').click();
  await expect(settings).toHaveCount(0);

  await page.getByTestId("settings-menu").click();
  await expect(page.getByTestId("extension-menu-settings-convert-palette")).toHaveText("Convert Palette File To .hpalette…");
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("extension-menu-settings-import-palette").click();
  const picker = await chooser;
  expect(picker.isMultiple()).toBe(true);
  await picker.setFiles({ name: "harbour.gpl", mimeType: "text/plain", buffer: Buffer.from(GPL) });

  const result = page.getByRole("alertdialog", { name: "Import Palette File…", exact: true });
  await expect(result).toContainText('Added palette "Harbour Dusk" with 3 colors.');
  await result.getByRole("button", { name: "OK", exact: true }).click();

  await saveAllIfEnabled(page);
  expect((await savedPalettes(page)).map((palette) => ({
    name: palette.name,
    swatches: palette.swatches.map((swatch) => [swatch.name, ...swatch.color.map((channel) => Math.round(channel * 255))]),
  }))).toEqual([{
    name: "Harbour Dusk",
    swatches: [["Lantern", 255, 128, 0, 255], ["Deep Water", 18, 52, 86, 255], ["Color", 240, 240, 240, 255]],
  }]);
});
