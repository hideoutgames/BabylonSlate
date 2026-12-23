import { expect, type Page } from "@playwright/test";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

/**
 * Click Play in a project this computer does not trust whose game holds Execute Script, and check
 * that it is refused as a person sees it: the Output Log line (or, when no Output Log window shows,
 * the Play Failed dialog, closed again with Close), no Play overlay, and the trust banner naming the
 * assets. Leaves the editor ready for the next Play.
 */
export async function expectPlayRefusedUntilTrusted(page: Page, assetNames: readonly string[]): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  const listed = assetNames.length > 1 ? `${assetNames.slice(0, -1).join(", ")} and ${assetNames.at(-1)}` : assetNames[0];
  const reason = `so the Execute Script in ${listed} cannot run`;
  const logLine = page.getByTestId("output-log-line").filter({ hasText: reason });
  const failed = page.getByTestId("play-failed-dialog");
  await expect(logLine.or(failed).first()).toBeVisible({ timeout: 60_000 });
  if (await failed.isVisible()) {
    await expect(failed).toContainText(reason);
    await failed.getByRole("button", { name: "Close" }).click();
    await expect(failed).toBeHidden();
  } else {
    await expect(logLine.first()).toContainText("Play preparation failed: This project is not trusted on this computer");
  }
  await expect(page.getByTestId("play-overlay")).toHaveCount(0);
  await expect(page.getByTestId("project-trust-banner")).toContainText(`Execute Script (${assetNames.join(", ")})`);
}

/** How much of the banner's text its buttons cover, in CSS pixels squared. */
const coveredText = (page: Page) => page.getByTestId("project-trust-banner").evaluate((banner) => {
  const text = document.createRange();
  text.selectNodeContents(banner.querySelector('[data-slot="alert-description"]')!);
  const lines = [...text.getClientRects()];
  const buttons = [...banner.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
  const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return lines.reduce((sum, line) => sum + buttons.reduce((covered, button) => covered + overlap(line, button), 0), 0);
});

/** Trust the open project through its banner, as a person would, and wait for the banner to go. */
export async function trustProject(page: Page): Promise<void> {
  const banner = page.getByTestId("project-trust-banner");
  // A security message: all of it is readable.
  expect(await coveredText(page)).toBe(0);
  await banner.getByTestId("project-trust-accept").click();
  await expect(banner).toBeHidden();
}
