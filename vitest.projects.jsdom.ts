import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { unitTestTimeout } from "./vitest.environments.ts";
import { docsIndexVitePlugin } from "./packages/build-config/src/vite-docs-index.ts";

export default defineConfig({
  // Node and pin descriptions come from the documentation pages (`virtual:haptic-docs-index`).
  plugins: [docsIndexVitePlugin(fileURLToPath(new URL("./docs", import.meta.url)))],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.jsdom.ts"],
    // Tests read computed styles: role queries skip what a stylesheet hides (`display: none`, `visibility: hidden`)
    // and components read values such as the windowed lists' `overflow`. So the stylesheets load into the document
    // instead of Vitest's default empty stub.
    css: true,
    // Mock call history carries across a file's tests; a test that needs a clean history clears it itself.
    clearMocks: false,
    fileParallelism: true,
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 1),
    testTimeout: unitTestTimeout(),
  },
});
