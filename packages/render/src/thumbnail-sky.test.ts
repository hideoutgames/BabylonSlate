import { afterEach, expect, it, vi } from "vitest";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Scene } from "@babylonjs/core/scene";
import { isEnvironmentLightingReady } from "./environment-lighting";
import { PARKED_FILTERED_ENVIRONMENT_MS } from "./environment-prefilter";
import { isSkyboxMesh } from "./skybox";
import { enableHeadlessCubeTargets } from "./shadow-test-fixtures";
import { createTestEngine } from "./test-support/test-engine";
import { mockCubeTextureIO } from "./texture-test-fixtures";
import { lightThumbnailFromSky } from "./thumbnail-sky";

// A headless engine cannot read the irradiance back.
vi.mock("./environment-base-radiance", () => ({
  readEnvironmentBaseRadiance: async () => ({ size: 4, linear: true, faces: Array.from({ length: 6 }, () => new Float32Array(64).fill(0.5)) }),
}));

const engines: AbstractEngine[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (engines.length) engines.pop()!.dispose();
});

function fixture() {
  const { engine } = createTestEngine();
  engines.push(engine);
  mockCubeTextureIO(engine);
  engine.getCaps().textureHalfFloatRender = true;
  enableHeadlessCubeTargets(engine);
  vi.spyOn(engine, "updateTextureWrappingMode").mockImplementation(() => {});
  /** Every cube the sky was drawn into has its mips made once. */
  const drawn = vi.spyOn(engine, "generateMipMapsForCubemap");
  const lit = async (scene: Scene) => {
    lightThumbnailFromSky(scene);
    await vi.waitFor(() => {
      expect(isEnvironmentLightingReady(scene)).toBe(true);
      expect(scene.environmentTexture).toBeTruthy();
    });
    return scene.environmentTexture!.getInternalTexture();
  };
  return { engine, drawn, lit };
}

it("lights every capture from one sky, of which nothing is in the captured Scene", async () => {
  const { engine, drawn, lit } = fixture();
  const first = new Scene(engine), second = new Scene(engine);
  const scenes = [...engine.scenes];
  const cube = await lit(first);
  expect(await lit(second)).toBe(cube);
  first.dispose();
  const third = new Scene(engine);
  expect(await lit(third)).toBe(cube);
  expect(drawn).toHaveBeenCalledTimes(1);
  expect(third.meshes.some(isSkyboxMesh)).toBe(false);
  // Nor does the Engine list the Scene that holds it, or it would be rendered.
  expect(engine.scenes.filter((scene) => !scenes.includes(scene))).toEqual([third]);
});

it("releases the sky once no capture has used it for a while, and makes it again for the next", async () => {
  const { engine, drawn, lit } = fixture();
  const first = new Scene(engine);
  const cube = await lit(first);
  vi.useFakeTimers();
  first.dispose();
  vi.advanceTimersByTime(PARKED_FILTERED_ENVIRONMENT_MS / 2);
  const second = new Scene(engine);
  lightThumbnailFromSky(second);
  // A capture that began in time keeps it, however long it takes.
  vi.advanceTimersByTime(PARKED_FILTERED_ENVIRONMENT_MS * 2);
  expect(cube!._references).toBeGreaterThan(0);
  second.dispose();
  vi.advanceTimersByTime(PARKED_FILTERED_ENVIRONMENT_MS);
  expect(cube!._references).toBe(0);
  vi.useRealTimers();
  await lit(new Scene(engine));
  expect(drawn).toHaveBeenCalledTimes(2);
});

it("draws the sky again for the first capture after a context loss", async () => {
  const { engine, drawn, lit } = fixture();
  const first = new Scene(engine);
  await lit(first);
  engine.onContextLostObservable.notifyObservers(engine);
  // The capture that was under way ends with its Scene, after the next one began.
  await lit(new Scene(engine));
  first.dispose();
  expect(drawn).toHaveBeenCalledTimes(2);
});
