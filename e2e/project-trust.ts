import { expect, type Page } from "@playwright/test";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

/**
 * Click Play in a project this computer does not trust whose game holds Execute Script, or the `what` given (`Code`), and check
 * that it is refused as a person sees it: the Output Log line (or, when no Output Log window shows,
 * the Play Failed dialog, closed again with Close), no Play overlay, and the trust banner naming the
 * assets. Leaves the editor ready for the next Play.
 */
export async function expectPlayRefusedUntilTrusted(page: Page, assetNames: readonly string[], what = "Execute Script"): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  const listed = assetNames.length > 1 ? `${assetNames.slice(0, -1).join(", ")} and ${assetNames.at(-1)}` : assetNames[0];
  const reason = `so the ${what} in ${listed} cannot run`;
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
  await expect(page.getByTestId("project-trust-banner")).toContainText(`${what} (${assetNames.join(", ")})`);
}

/** How much the banner's title, text and buttons cover each other, in CSS pixels squared. */
const coveredText = (page: Page) => page.getByTestId("project-trust-banner").evaluate((banner) => {
  const linesOf = (slot: string) => {
    const text = document.createRange();
    text.selectNodeContents(banner.querySelector(`[data-slot="${slot}"]`)!);
    return [...text.getClientRects()];
  };
  const parts = [linesOf("alert-title"), linesOf("alert-description"),
    [...banner.querySelectorAll("button")].map((button) => button.getBoundingClientRect())];
  const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  let covered = 0;
  parts.forEach((part, index) => parts.slice(index + 1).flat().forEach((other) => { for (const box of part) covered += overlap(box, other); }));
  return covered;
});

/** A security message: all of it is readable, beside the buttons and, on a phone, above them. */
export async function expectTrustBannerReadable(page: Page): Promise<void> {
  const size = page.viewportSize()!;
  for (const width of [size.width, 1194, 390]) {
    await page.setViewportSize({ width, height: size.height });
    await expect.poll(() => coveredText(page), { message: `banner text covered at ${width} px` }).toBe(0);
  }
  await page.setViewportSize(size);
}

/** Trust the open project through its banner, as a person would, and wait for the banner to go. */
export async function trustProject(page: Page): Promise<void> {
  const banner = page.getByTestId("project-trust-banner");
  await banner.getByTestId("project-trust-accept").click();
  await expect(banner).toBeHidden();
}
