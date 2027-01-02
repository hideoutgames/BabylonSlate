import { configDefaults, defineConfig } from "vitest/config";
import { domLogicTests } from "./vitest.environments.ts";

/** Package coverage (`pnpm test:coverage`) skips editor jsdom tests; a second process runs them. */
const packageCoverageOnly = process.env.VITEST_COVERAGE === "1";

export default defineConfig({
  test: {
    // A single admitted worker is the local default; CI can grant more.
    pool: "forks",
    fileParallelism: true,
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 1),
    projects: [
      {
        extends: "./vitest.projects.node.ts",
        test: {
          name: "node",
          exclude: [...configDefaults.exclude, ...domLogicTests],
          include: [
            ...(packageCoverageOnly ? [] : ["apps/editor/**/*.test.ts"]),
            "packages/vfs/**/*.test.ts",
            "packages/editor-kit/**/*.test.ts",
            "packages/graph-ui/**/*.test.ts",
            "packages/core/**/*.test.ts",
            "packages/assets/**/*.test.ts",
            "packages/edit/**/*.test.ts",
            "packages/object-model/**/*.test.ts",
            "packages/physics/**/*.test.ts",
            "packages/bridge/**/*.test.ts",
            "packages/runtime/**/*.test.ts",
            "packages/debugger/**/*.test.ts",
            "packages/anim-graph/**/*.test.ts",
            "packages/behaviour-tree/**/*.test.ts",
            "packages/navigation/**/*.test.ts",
            "packages/shader-graph/**/*.test.ts",
            "packages/particle-graph/**/*.test.ts",
            "packages/input/**/*.test.ts",
            "packages/ui/**/*.test.ts",
            "packages/scripting/**/*.test.ts",
            "packages/scripting-nodes/**/*.test.ts",
            "packages/exporter/**/*.test.ts",
            "packages/source-control/**/*.test.ts",
            "packages/test-kit/**/*.test.ts",
            "packages/build-config/**/*.test.ts",
            "apps/docs/**/*.test.ts",
            "apps/player/**/*.test.ts",
            "apps/desktop/**/*.test.ts",
            "playwright.config.test.ts",
          ],
        },
      },
      {
        extends: "./vitest.projects.jsdom.ts",
        test: {
          name: "jsdom",
          include: [
            "packages/editor-kit/**/*.test.tsx",
            "packages/graph-ui/**/*.test.tsx",
            ...domLogicTests.filter(
              (file) =>
                !packageCoverageOnly || !file.startsWith("apps/editor/"),
            ),
            ...(packageCoverageOnly ? [] : ["apps/editor/**/*.test.tsx"]),
          ],
        },
      },
      {
        extends: "./vitest.projects.babylon.ts",
        test: {
          name: "babylon",
          include: ["packages/render/**/*.test.ts"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      // Packages carry unit-coverage gates; apps/editor is covered by e2e.
      include: ["packages/*/src/**/*.{ts,tsx}"],
      exclude: [
        // Capacitor-backed composites need a device; covered by P1 device spikes.
        "**/mobile-storage-adapter.ts",
        "**/preferences-app-settings.ts",
        "**/capacitor-secret-store.ts",
        // Documents adapter production path uses Capacitor Filesystem; behaviour
        // is covered by documents-adapter.test.ts with an injected fake FS.
        "**/documents-adapter.ts",
        // Thin factory over OPFS/Documents; covered by Playwright cold-reopen.
        "**/derived-storage.ts",
        // Node adapter is CI/tooling-only; covered by its own unit tests without
        // dragging the browser package coverage gate.
        "**/node-adapter.ts",
        // Electron main/preload live in apps/desktop (outside this gate). The
        // renderer adapter is unit-tested with a fake IPC bridge.
        // Needs a real WebGL context; covered by the Playwright viewport specs.
        "**/create-engine.ts",
        "**/babylon-audio-backend.ts",
        // Game worker entry needs a Worker host; covered by Play e2e.
        "**/worker-entry.ts",
        // Navmesh bake worker; needs a Worker host, covered through the editor host.
        "**/bake-worker.ts",
        // What it runs is covered in navigation-preview.test.ts.
        "**/navigation-preview-worker.ts",
        // Audio reverb bake worker; occupancy/probe bake is covered in audio-reverb.test.ts.
        "**/audio-reverb-worker.ts",
        // Physics wasm backends: direct Havok WASM path is asserted in havok-v2.test.ts;
        // coverage of the native Havok/Rapier wasm surface is environment-dependent.
        "**/havok-backend.ts",
        "**/havok-records.ts",
        "**/havok-queries.ts",
        "**/havok-contacts.ts",
        "**/havok-characters.ts",
        "**/havok-loader.ts",
        "**/rapier-backend.ts",
        // Browser Worker + OffscreenCanvas encode path; covered by editor wiring
        // and the Node Basis A16 smoke (`test-support/node-basis-encode.ts`).
        "**/worker-encode.ts",
        "**/decode-source-rgba.ts",
        // shadcn primitives are generated by the CLI, not authored here.
        "packages/ui/**",
        "**/index.ts",
        "**/styles/**",
        "**/test-support/**",
      ],
      thresholds: {
        "packages/core/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/editor-kit/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/graph-ui/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/render/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/test-kit/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/assets/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/edit/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/object-model/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/physics/src/**": {
          lines: 50,
          functions: 50,
          branches: 45,
          statements: 50,
        },
        "packages/bridge/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/runtime/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/debugger/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/anim-graph/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/behaviour-tree/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/navigation/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/shader-graph/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/particle-graph/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/input/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/scripting/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/scripting-nodes/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/vfs/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/exporter/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
        "packages/source-control/src/**": {
          lines: 60,
          functions: 60,
          branches: 60,
          statements: 60,
        },
      },
    },
  },
});
