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

/**
 * Takes the `SharedArrayBuffer` constructor from `page` and from its game workers, and leaves the page cross-origin
 * isolated: what WebKit gives the iOS app's page, whose memory can still be shared through a `WebAssembly.Memory`. The
 * worker loses it in a module of its own that runs before the real entry. Call it before the page first loads.
 */
export async function withholdSharedArrayBuffer(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (globalThis as { SharedArrayBuffer?: unknown }).SharedArrayBuffer;
    const Native = globalThis.Worker;
    globalThis.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        const entry = new URL(url, location.href).href;
        if (!entry.includes("worker-entry")) {
          super(url, options);
          return;
        }
        // Static imports run in order, and before the worker's first message is delivered.
        const source = `import ${JSON.stringify("data:text/javascript,delete globalThis.SharedArrayBuffer")}; import ${JSON.stringify(entry)};`;
        super(URL.createObjectURL(new Blob([source], { type: "text/javascript" })), { ...options, type: "module" });
      }
    };
  });
}

/** Waits until the page has the isolation its test runs with: the service worker's reload, or none at all. */
export async function waitForIsolation(page: Page, timeout = 15_000): Promise<void> {
  await page.waitForFunction(() => window.crossOriginIsolated !== (window.hapticUnisolated === true), undefined, { timeout });
}
