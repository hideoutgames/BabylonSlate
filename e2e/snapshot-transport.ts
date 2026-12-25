import type { Page } from "@playwright/test";

declare global {
  interface Window {
    /** Set by `keepPageUnisolated`: the page is meant to run without cross-origin isolation. */
    hapticUnisolated?: boolean;
  }
}

/**
 * Keeps `page` out of cross-origin isolation, as a page is on a host that sends no isolation headers and runs no service
 * worker (Android's WebView). There is no `SharedArrayBuffer` then, so Play transfers its poses between the worker and the
 * page instead of sharing them. Uses the isolation script's own switch. Call it before the page first loads.
 */
export async function keepPageUnisolated(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.hapticUnisolated = true;
    (window as unknown as { coi: { shouldRegister: () => boolean } }).coi = { shouldRegister: () => false };
  });
}

/** Waits until the page has the isolation its test runs with: the service worker's reload, or none at all. */
export async function waitForIsolation(page: Page, timeout = 15_000): Promise<void> {
  await page.waitForFunction(() => window.crossOriginIsolated !== (window.hapticUnisolated === true), undefined, { timeout });
}
