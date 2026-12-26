import { defineConfig, devices } from "@playwright/test";
import { IPAD_TEST_GREP } from "./e2e/ipad-tag";

const IPAD_TOUCH = {
  hasTouch: true,
  deviceScaleFactor: 2,
};

/**
 * Playwright's `globalTimeout` for a run that must end by `deadline` (epoch milliseconds; Verify's e2e job sets
 * `HAPTIC_TEST_DEADLINE_MS` a minute before its own time limit). Playwright then stops and prints which tests failed or
 * did not run, where the job limit would kill it with no report. No deadline, no limit (0); never 0 once one is set.
 */
export function globalTimeoutBefore(
  deadline: string | undefined,
  now = Date.now(),
): number {
  if (!deadline) return 0;
  const end = Number(deadline);
  if (!Number.isSafeInteger(end))
    throw new Error(`HAPTIC_TEST_DEADLINE_MS is not epoch milliseconds: ${deadline}`);
  return Math.max(1_000, end - now);
}

/**
 * The desktop project's user agent for a browser running on `host`. Playwright's Desktop Chrome device claims Windows,
 * but Chromium keeps its host's own behaviour (on a Mac, Ctrl+click opens a context menu and text fields use Mac keys)
 * and `ControlOrMeta` presses Command there. On a Mac the page is told it runs on a Mac, so the editor's Mod shortcuts,
 * the graph's multi-select and CodeMirror's keymap all agree with the browser and the test's keys.
 */
export function desktopChromeUserAgent(host: NodeJS.Platform = process.platform): string {
  const agent = devices["Desktop Chrome"].userAgent;
  return host === "darwin" ? agent.replace("Windows NT 10.0; Win64; x64", "Macintosh; Intel Mac OS X 10_15_7") : agent;
}

export default defineConfig({
  testDir: "./e2e",
  // Performance and profiling routes run only through playwright.perf.config.ts.
  testIgnore: /(?:play-(performance|sustained)-route|feature-test-(?:perf|flythrough|load|heap|memory)-route|large-project-route|editor-edit-profile|rendering-baseline|quality-large-view|visual-fidelity)\.spec\.ts$/,
  // Dirty Play saves/compiles and collects materials before the overlay mounts, and every click waits for a few frames of
  // the default project's lit, shadowed floor and sky, which a CI runner's software GPU draws a few of a second.
  timeout: 90_000,
  globalTimeout: globalTimeoutBefore(process.env.HAPTIC_TEST_DEADLINE_MS),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: Number(process.env.HAPTIC_TEST_RETRIES ?? 0),
  // One browser worker per admitted run keeps local memory and CPU use bounded.
  workers: Number(process.env.HAPTIC_TEST_BROWSER_WORKERS ?? 1),
  reporter: [["list"], ["json", { outputFile: "test-results/timings.json" }]],
  metadata: { testRunNonce: process.env.HAPTIC_TEST_SERVER_NONCE },
  globalSetup: "./e2e/verify-test-server.ts",
  use: {
    baseURL: process.env.HAPTIC_TEST_BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "desktop-chrome",
      use: { ...devices["Desktop Chrome"], userAgent: desktopChromeUserAgent() },
    },
    {
      name: "ipad-landscape",
      // Touch / coarse-pointer / landscape viewport. Tag those tests with IPAD_TEST_TAG.
      // iPad portrait is unsupported — do not add an ipad-portrait project.
      grep: IPAD_TEST_GREP,
      use: {
        ...devices["iPad Pro 11 landscape"],
        ...IPAD_TOUCH,
        browserName: "chromium",
      },
    },
  ],
});
