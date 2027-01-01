import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { unitTestTimeout } from "./vitest.environments.ts";
import { docsIndexVitePlugin } from "./packages/build-config/src/vite-docs-index.ts";

export default defineConfig({
  // Node and pin descriptions come from the documentation pages (`virtual:haptic-docs-index`).
  plugins: [docsIndexVitePlugin(fileURLToPath(new URL("./docs", import.meta.url)))],
  test: {
    environment: "node",
    // No DOM reads styles here, so stylesheet imports stay Vitest's empty stub (`?raw` and `?inline` CSS too); a
    // stylesheet audit reads the file itself.
    // Mock call history carries across a file's tests; a test that needs a clean history clears it itself.
    clearMocks: false,
    fileParallelism: true,
    // Snapshot publishes are checked against a whole-World pass in every test (`snapshot-verification.ts`).
    setupFiles: ["./vitest.setup.node.ts"],
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 1),
    testTimeout: unitTestTimeout(),
  },
});
