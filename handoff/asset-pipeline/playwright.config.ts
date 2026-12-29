import { defineConfig, devices } from "@playwright/test";
import { gpuAngleBackend } from "../../playwright.perf.config";

/**
 * The browser scripts of this handoff, against a development server they start themselves (or find running on the port).
 * Run from the repository root. HAPTIC_RENDER_NATIVE_GPU=1 draws on this machine's GPU; without it, on SwiftShader.
 */
const PORT = 5199, gpu = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
export default defineConfig({
  testDir: ".", testMatch: /\.spec\.ts$/, timeout: 1_500_000, workers: 1, retries: 0, reporter: "list", outputDir: "../../test-results/handoff/playwright",
  use: {
    ...devices["Desktop Chrome"], viewport: { width: 1600, height: 900 }, baseURL: `http://127.0.0.1:${PORT}`, trace: "off",
    ...(gpu ? { channel: "chromium" } : {}),
    launchOptions: { args: gpu ? [`--use-angle=${gpuAngleBackend()}`, "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] : ["--use-angle=swiftshader"] },
  },
  webServer: { command: `pnpm --filter editor exec vite --port ${PORT} --strictPort --host 127.0.0.1`, env: { VITE_TEST_MODE: "true" }, url: `http://127.0.0.1:${PORT}/`, reuseExistingServer: true, timeout: 180_000, gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 } },
});
