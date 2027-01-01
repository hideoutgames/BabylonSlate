import { expect, test } from "@playwright/test";
import type { runNearestTexturesProof } from "../apps/editor/src/testing/nearest-textures-proof";
import { createNodeBasisEncodeFn } from "../packages/assets/src/test-support/node-basis-encode";
import { DEFAULT_TEXTURE_ENCODE_SETTINGS } from "../packages/assets/src/texture-compression";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runNearestTexturesProof;

// A frozen Material keeps its texture bindings between draws: the switch must still reach it at once, both ways, and
// reach a texture that loads while it is on.
test("Nearest Texture Filtering switches a frozen Material's texture live, both ways", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&nearestTexturesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __nearestTexturesProof?: unknown }).__nearestTexturesProof === "function");
  const encode = createNodeBasisEncodeFn(() => ({
    rgba: new Uint8Array(Array.from({ length: 16 }, (_, index) => ((index % 4) + Math.floor(index / 4)) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]).flat()),
    width: 4, height: 4,
  }));
  const { ktx2 } = await encode(new Uint8Array(0), { ...DEFAULT_TEXTURE_ENCODE_SETTINGS, generateMipmaps: false });
  const result = await page.evaluate((bytes) =>
    (window as unknown as { __nearestTexturesProof: Proof }).__nearestTexturesProof(bytes), [...ktx2]);
  await testInfo.attach("nearest-textures", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  // The one loss the proof asks for.
  expect(errors).toEqual([expect.stringContaining("WebGL context lost")]);
  // The checker fills the view: linear filtering blends its cells into a wide band of greys.
  expect(result.off.high - result.off.low).toBeGreaterThan(100);
  expect(result.off.between).toBeGreaterThan(1000);
  expect(result.restored.between).toBeGreaterThan(1000);
  expect({ on: result.on.between, loadedWhileOn: result.loadedWhileOn.between }).toEqual({ on: 0, loadedWhileOn: 0 });
  // Half black and half white is half the light, whichever way the texture is read and whatever blends its texels.
  for (const [name, light] of Object.entries(result.light)) expect(Math.abs(light - 0.5), `${name}: ${light}`).toBeLessThanOrEqual(0.02);
  // Pixel Art drew the fine checkers from a level that holds one color, not from single texels of the image.
  for (const [name, spread] of Object.entries(result.spread)) expect(spread, name).toBeLessThanOrEqual(8);
});
