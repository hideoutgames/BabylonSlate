import type { Page } from "@playwright/test";

/**
 * Lets a test hide every pointer and touch release from the page, as when iPadOS takes a touch for itself. Call it before
 * the page opens; the function it returns turns the hiding on and off.
 */
export async function canLoseReleases(page: Page): Promise<(lose: boolean) => Promise<void>> {
  await page.addInitScript(() => {
    const state = window as unknown as { loseReleases?: boolean };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture", "touchend", "touchcancel"]) {
      window.addEventListener(type, (event) => { if (state.loseReleases) event.stopImmediatePropagation(); }, true);
    }
  });
  return (lose) => page.evaluate((value) => { (window as unknown as { loseReleases?: boolean }).loseReleases = value; }, lose);
}
