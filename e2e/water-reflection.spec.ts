import { expect, test } from "@playwright/test";
import type { runWaterReflectionProof } from "../apps/editor/src/testing/water-reflection-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const red = (pixels: number[], index: number) =>
  pixels[index]! > 90 && pixels[index]! > pixels[index + 1]! * 2 + 20 && pixels[index]! > pixels[index + 2]! * 2 + 20;

test("Custom Material water mirrors scene objects in the view's planar reflection, and a receding bank without holes in the march's", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/?test=1&waterReflectionProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __waterReflectionProof?: unknown }).__waterReflectionProof === "function");
  const result = await page.evaluate(() =>
    (window as unknown as { __waterReflectionProof: typeof runWaterReflectionProof }).__waterReflectionProof());
  await testInfo.attach("water-reflection-proof", { body: JSON.stringify(result), contentType: "application/json" });
  expect(errors).toEqual([]);
  const pixels = (reflections: string) => result.captures.find((capture) => capture.reflections === reflections)!.pixels;
  // The pole's reflection: red pixels at Planar quality that Sky quality leaves without.
  const planar = pixels("planar"), sky = pixels("sky"), found: number[] = [];
  for (let index = 0; index < planar.length; index += 4) if (red(planar, index) && !red(sky, index)) found.push(index / 4);
  expect(found.length).toBeGreaterThan(60);
  // Below the pole (centred in the view): the reflection's mean column is the view's middle.
  const column = found.reduce((sum, pixel) => sum + pixel % result.width, 0) / found.length;
  expect(Math.abs(column - result.width / 2)).toBeLessThan(6);
  // The bank's reflection at Screen Space quality: in each row, between the outermost pixels it shows of what the mirror
  // shows, it leaves out next to nothing. It had a hole wherever a step's depths fell apart from the slope's.
  const bank = (reflections: string) => result.bank.find((capture) => capture.reflections === reflections)!.pixels;
  const mirror = bank("planar"), bare = bank("sky"), march = bank("screenSpace");
  let inside = 0, holes = 0;
  for (let row = 0; row < result.height; row++) {
    const columns = Array.from({ length: result.width }, (_, x) => (row * result.width + x) * 4).filter((index) => red(mirror, index) && !red(bare, index));
    const shown = columns.filter((index) => red(march, index));
    const between = columns.filter((index) => index >= shown[0]! && index <= shown.at(-1)!);
    inside += between.length;
    holes += between.filter((index) => !red(march, index)).length;
  }
  expect(inside).toBeGreaterThan(300);
  expect(holes, `holes among ${inside} pixels`).toBeLessThanOrEqual(8);
});
