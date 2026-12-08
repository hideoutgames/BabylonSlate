import { expect, test, type Page } from "@playwright/test";
import { waitForEditorInteractive } from "./open-test-project";

// Every project lists Haptic's built-in Fonts from the app's bundled Engine Content, without a copy of its own, and a
// new built-in starter's Default Font is one of them: Onest, or Ark Pixel 12px Proportional for Pixel Art Optimized.

const BUILT_IN_FONTS = ["Ark Pixel 10px Monospaced", "Ark Pixel 10px Proportional", "Ark Pixel 12px Monospaced", "Ark Pixel 12px Proportional", "Onest"];

async function createProject(page: Page, name: string, options: { starter: "empty" | "2d"; pixelArt?: boolean }): Promise<void> {
  await page.goto("/?test=1");
  await page.waitForFunction(() => window.crossOriginIsolated, undefined, { timeout: 15_000 });
  await page.getByTestId("create-project").click();
  await page.getByTestId(`create-project-${options.starter}`).click();
  await page.getByTestId("create-project-name").fill(name);
  if (options.pixelArt) {
    await page.getByText("Options", { exact: true }).click();
    await page.getByTestId("create-project-pixel-art").click();
    await expect(page.getByTestId("create-project-pixel-art")).toHaveAttribute("aria-checked", "true");
  }
  await page.getByTestId("create-project-submit").click();
  await waitForEditorInteractive(page);
}

async function openFontSettings(page: Page): Promise<void> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-fonts").click();
}

test("a new Basic 3D project picks from the built-in Fonts and defaults to Onest without owning a copy", async ({ page }) => {
  test.setTimeout(240_000);
  await createProject(page, "BuiltInFonts3D", { starter: "empty" });
  await openFontSettings(page);
  await expect(page.getByTestId("settings-default-font")).toContainText("Onest");
  await page.getByTestId("settings-default-font").click();
  for (const name of BUILT_IN_FONTS) {
    await expect(page.getByText(`Font · engine-content/assets/Fonts/${name}.hasset`)).toBeVisible();
  }
  // The Fonts come with Haptic: none sits in the project's own assets.
  const projectFonts = await page.evaluate(() =>
    ["Onest", "Ark Pixel 12px Proportional"].map((name) => (globalThis as unknown as {
      __hapticTest: { guidForPath: (path: string) => string | null };
    }).__hapticTest.guidForPath(`assets/Fonts/${name}.hasset`)));
  expect(projectFonts).toEqual([null, null]);
});

test("a new Pixel Art Optimized project defaults to built-in Ark Pixel 12px Proportional", async ({ page }) => {
  test.setTimeout(240_000);
  await createProject(page, "BuiltInPixelFonts", { starter: "2d", pixelArt: true });
  await openFontSettings(page);
  await expect(page.getByTestId("settings-default-font")).toContainText("Ark Pixel 12px Proportional");
});
