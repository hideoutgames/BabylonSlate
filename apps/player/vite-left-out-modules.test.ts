import type { Rolldown } from "vite";
import { describe, expect, it } from "vitest";
import { leftOutModules, nothingLeftOut } from "./vite-left-out-modules";

const BABYLON = "/repo/node_modules/.pnpm/@babylonjs+core@9.40.0/node_modules/@babylonjs/core";
const bundle = (modules: Record<string, string | null>, fileName = "player.js") => ({
  [fileName]: { type: "chunk", fileName, modules: Object.fromEntries(Object.entries(modules).map(([id, code]) => [id, { code }])) },
  "logo.png": { type: "asset", fileName: "logo.png" },
}) as unknown as Rolldown.OutputBundle;

describe("leftOutModules", () => {
  it.each([
    `${BABYLON}/Cameras/arcRotateCamera.pure.js`, `${BABYLON}/Cameras/Inputs/arcRotateCameraPointersInput.js`,
    `${BABYLON}/Cameras/Inputs/orbitCameraPointersInput.js`,
    `${BABYLON}/Cameras/Inputs/freeCameraMouseInput.js`, `${BABYLON}/Cameras/Inputs/BaseCameraPointersInput.js`,
    "/repo/packages/render/src/editor-camera-model.ts", "/repo/packages/render/src/editor-camera-geometry.json", "/repo/packages/render/src/editor-billboard.ts",
    "/repo/packages/runtime/src/simulation-scene-capture.ts", "/repo/packages/runtime/src/simulation-capture-transport.ts",
  ])("finds %s in a file of the player", (id) => {
    expect(leftOutModules(bundle({ [id]: "code" }, "assets/worker-start.js"), "worker")).toEqual([expect.stringContaining("in assets/worker-start.js (")]);
    // Every path the bundler writes with the other slash, too.
    expect(leftOutModules(bundle({ [id.replaceAll("/", "\\")]: "code" }), "page")).toHaveLength(1);
  });

  it.each(["/repo/packages/runtime/src/driver.ts", "/repo/packages/runtime/src/physics-sync.ts",
    "/repo/node_modules/.pnpm/meshoptimizer@1.0.0/node_modules/meshoptimizer/meshopt_simplifier.js"])("finds %s in the page, and lets a worker hold it", (id) => {
    expect(leftOutModules(bundle({ [id]: "code" }), "page")).toHaveLength(1);
    expect(leftOutModules(bundle({ [id]: "code" }), "worker")).toEqual([]);
  });

  it("finds none in what a game runs, nor in a module the bundler dropped", () => {
    expect(leftOutModules(bundle({
      [`${BABYLON}/Cameras/targetCamera.pure.js`]: "code", "/repo/packages/render/src/viewport.ts": "code",
      [`${BABYLON}/Cameras/arcRotateCamera.pure.js`]: null,
    }), "page")).toEqual([]);
  });
});

it("fails a build that holds one, by name", () => {
  const { generateBundle } = nothingLeftOut("page") as unknown as { generateBundle(this: { error(message: string): never }, options: object, bundle: Rolldown.OutputBundle): void };
  const context = { error(message: string): never { throw new Error(message); } };
  expect(() => generateBundle.call(context, {}, bundle({ [`${BABYLON}/Cameras/arcRotateCamera.pure.js`]: "code" }))).toThrow("@babylonjs/core/Cameras/arcRotateCamera.pure.js in player.js");
  expect(() => generateBundle.call(context, {}, bundle({ "/repo/apps/player/src/main.ts": "code" }))).not.toThrow();
});
