import { defineConfig, devices } from "@playwright/test";

/**
 * Takes the pictures of this folder from the running editor. Start the editor's dev server (`pnpm dev`), then run
 * `HAPTIC_TEST_BASE_URL=http://localhost:5173 npx playwright test -c handoff/graph-keyboard/capture.config.ts`.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /capture\.spec\.ts$/,
  timeout: 240_000,
  workers: 1,
  reporter: [["list"]],
  outputDir: "../../test-results/graph-keyboard-capture",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.HAPTIC_TEST_BASE_URL ?? "http://localhost:5173",
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  },
});
