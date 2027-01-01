import { defineConfig } from "vitest/config";
import { unitTestTimeout } from "./vitest.environments.ts";

/**
 * Babylon-touching tests run through NullEngine, which needs no canvas and so
 * runs in Node (engineplan section 2.3: NullEngine is the test seam).
 */
export default defineConfig({
  test: {
    environment: "node",
    // Every NullEngine has the engine-wide registrations a shipped Engine loads before it exists (create-engine.ts
    // imports babylon-registrations.ts), and takes the light block's path as a shipped Engine does
    // (uniform buffers, the atlas's textures). Node gets the PointerEvent and FileReader globals every shipped host has,
    // the rectangular lights' table a page would load, and a stand-in for automatic LOD's worker.
    setupFiles: [
      "./packages/render/src/babylon-registrations.ts",
      "./packages/render/src/test-support/light-block-engine.ts",
      "./packages/render/src/test-support/node-dom-polyfills.ts",
      "./packages/render/src/test-support/area-light-table-file.ts",
      "./packages/render/src/test-support/model-lod-worker-double.ts",
    ],
    // Mock call history carries across a file's tests; a test that needs a clean history clears it itself.
    clearMocks: false,
    fileParallelism: true,
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 1),
    testTimeout: unitTestTimeout(),
  },
});
