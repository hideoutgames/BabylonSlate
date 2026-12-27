import type { Page } from "@playwright/test";

/** What the keyboard leaves visible: the visual viewport's height, and how far WebKit panned it down. */
export interface KeyboardViewport { height: number; offsetTop: number }

type KeyboardWindow = { __testKeyboard: (next: KeyboardViewport | null) => void };

/**
 * iOS does not resize the layout viewport for the software keyboard: only the visual viewport shrinks. Chromium has no
 * such keyboard, so the page's `visualViewport` is replaced with one the test drives (`setKeyboard`), over a layout
 * viewport that keeps its size. Call it before the page loads.
 */
export async function fakeKeyboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const viewport = new EventTarget();
    let keyboard: KeyboardViewport | null = null;
    Object.defineProperties(viewport, {
      width: { get: () => window.innerWidth },
      height: { get: () => keyboard?.height ?? window.innerHeight },
      offsetLeft: { get: () => 0 },
      offsetTop: { get: () => keyboard?.offsetTop ?? 0 },
      pageLeft: { get: () => window.scrollX },
      pageTop: { get: () => window.scrollY + (keyboard?.offsetTop ?? 0) },
      scale: { get: () => 1 },
    });
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => viewport });
    window.addEventListener("resize", () => viewport.dispatchEvent(new Event("resize")));
    (window as unknown as KeyboardWindow).__testKeyboard = (next) => {
      keyboard = next;
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
    };
  });
}

/** Opens the keyboard with this visible area, or closes it (null). */
export async function setKeyboard(page: Page, next: KeyboardViewport | null): Promise<void> {
  await page.evaluate((keyboard) => (window as unknown as KeyboardWindow).__testKeyboard(keyboard), next);
}
