import { defineConfig, devices } from "@playwright/test";

/**
 * The ANGLE backend that draws on `host`'s own GPU. Chromium answers a backend the host does not have with SwiftShader
 * and no error, so a wrong one here measures the CPU.
 */
export function gpuAngleBackend(host: NodeJS.Platform = process.platform): "d3d11" | "metal" {
  return host === "darwin" ? "metal" : "d3d11";
}

/**
 * Local performance-route configuration. Not used by CI. Run through the
 * owned test server (scripts/browser-session.mjs) so HAPTIC_TEST_BASE_URL and the
 * build identity are set, e.g.
 *   HAPTIC_PERF_ROUTE=1 node scripts/browser-session.mjs <test-build-dir> \
 *     --config playwright.perf.config.ts --project perf-gpu e2e/play-performance-route.spec.ts
 * The FeatureTest route (agents' default workload) is opt-in the same way:
 *   HAPTIC_PERF_FEATURE_TEST=1 pnpm run test:e2e e2e/feature-test-perf-route.spec.ts \
 *     --config playwright.perf.config.ts --project perf-software
 * The FeatureTest fly-through route counts camera-motion events per frame:
 *   HAPTIC_PERF_FLYTHROUGH=1 pnpm run test:e2e e2e/feature-test-flythrough-route.spec.ts \
 *     --config playwright.perf.config.ts --project perf-software
 * The FeatureTest cold-load route counts shader programs, modules and pipelines per scene load:
 *   HAPTIC_PERF_LOAD=1 pnpm run test:e2e e2e/feature-test-load-route.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu
 * The FeatureTest heap route measures live heap growth in the editor's viewport and in Play, and Stop's time:
 *   HAPTIC_PERF_HEAP=1 pnpm run test:e2e e2e/feature-test-heap-route.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu
 * The FeatureTest memory route follows a long Play's process memory, in Chromium or in Safari's engine:
 *   HAPTIC_PERF_MEMORY_PLAY=1 pnpm run test:e2e e2e/feature-test-memory-route.spec.ts \
 *     --config playwright.perf.config.ts --project perf-webkit
 * The starter pictures of a plan file (`e2e/visual-fidelity.spec.ts`), for judging a rendering change by eye:
 *   HAPTIC_VISUALS_PLAN=<absolute plan> HAPTIC_VISUALS_OUT=<absolute folder> HAPTIC_RENDER_NATIVE_GPU=1 pnpm run test:e2e \
 *     e2e/visual-fidelity.spec.ts --config playwright.perf.config.ts --project perf-gpu
 * The large project route times what a user waits for in a generated project of realistic size:
 *   HAPTIC_PERF_PROJECT=<absolute project folder> pnpm run test:e2e e2e/large-project-route.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu
 * The geometry pass lighting proof runs on the machine's GPU the same way:
 *   HAPTIC_RENDER_NATIVE_GPU=1 pnpm run test:e2e e2e/geometry-pass-lighting.spec.ts  *     --config playwright.perf.config.ts --project perf-gpu
 * HAPTIC_LARGE_WORLD=1 runs it and the main pass, shadow atlas and effects compose proofs with Large World Rendering on;
 * the large world proof (`e2e/large-world.spec.ts`) compares both modes itself.
 * The editor-edit profiling route also needs a React profiling build:
 *   VITE_REACT_PROFILING=true pnpm run test:e2e e2e/editor-edit-profile.spec.ts \
 *     --config playwright.perf.config.ts --project perf-software
 */
export default defineConfig<{ profileContext: boolean }>({
  testDir: "./e2e",
  testMatch: /(?:play-(performance|sustained)-route|feature-test-(?:perf|flythrough|load|heap|memory)-route|large-project-route|editor-edit-profile|rendering-baseline|shared-outline|scalability-play|lattice-deformer|geometry-pass-lighting|main-pass-exactness|gpu-targets|shadow-atlas-pages|effects-compose|material-records|material-copies|large-world|quality-large-view|pixel-art|visual-fidelity|play-gpu-steps|play-frame-cost|depth-fade)\.spec\.ts$/,
  timeout: 600_000,
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "test-results/timings.json" }]],
  metadata: { testRunNonce: process.env.HAPTIC_TEST_SERVER_NONCE },
  outputDir: "test-results/perf-route",
  globalSetup: "./e2e/verify-test-server.ts",
  use: {
    baseURL: process.env.HAPTIC_TEST_BASE_URL,
    trace: "off",
    video: "off",
  },
  projects: [
    {
      // Full Chromium in new headless mode with the machine's GPU through ANGLE.
      name: "perf-gpu",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chromium",
        launchOptions: {
          args: [
            `--use-angle=${gpuAngleBackend()}`,
            "--ignore-gpu-blocklist",
            "--enable-gpu-rasterization",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            // Frames as fast as they are drawn: headless Chromium otherwise paces them at 60 Hz, which reads 17 ms of work as 30 fps.
            ...(process.env.HAPTIC_PERF_UNCAPPED === "1" ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"] : []),
          ],
        },
      },
    },
    {
      // Safari's engine, which the iOS app runs in, at an 11-inch iPad's size. An ephemeral context has no origin-private
      // file system, so it runs in an on-disk profile (`e2e/profile-context.ts`).
      name: "perf-webkit",
      use: { ...devices["iPad Pro 11 landscape"], browserName: "webkit", profileContext: true },
    },
    {
      // Headless shell defaults (software ANGLE/SwiftShader), matching the ordinary e2e project.
      name: "perf-software",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
