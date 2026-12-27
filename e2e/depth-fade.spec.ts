import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { DepthFadeOptions, runDepthFadeProof } from "../apps/editor/src/testing/depth-fade-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

// HAPTIC_RENDER_NATIVE_GPU=1 runs it on the machine's GPU outside CI: `--config playwright.perf.config.ts --project perf-gpu`.
// HAPTIC_DEPTH_FADE_OUT (an absolute folder) keeps each picture.
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Picture = Awaited<ReturnType<typeof runDepthFadeProof>>;

async function draw(page: Page, options: DepthFadeOptions): Promise<Picture> {
  const errors: string[] = [];
  const listener = (message: { type(): string; text(): string }) => {
    if (["warning", "error"].includes(message.type()) && /shader|VALIDATE_STATUS|GL_INVALID|feedback|ERROR: 0:|context lost|fatal error/i.test(message.text())) errors.push(message.text());
  };
  page.on("console", listener);
  await page.goto("/?test=1&depthFadeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __depthFadeProof?: unknown }).__depthFadeProof === "function");
  const picture = await page.evaluate((wanted) => (window as unknown as { __depthFadeProof: typeof runDepthFadeProof }).__depthFadeProof(wanted), options);
  page.off("console", listener);
  const out = process.env.HAPTIC_DEPTH_FADE_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    const name = [options.quality, options.blendMode, options.shows, ...options.water ? ["water"] : [], ...options.effects ? ["effects"] : [], ...options.pooled ? ["pooled"] : []].join("-");
    writeFileSync(join(out, `${name}.png`), Buffer.from(picture.png.slice(picture.png.indexOf(",") + 1), "base64"));
  }
  expect(errors).toEqual([]);
  expect(picture.glError).toBe(0);
  return picture;
}

/** Where the world point (x, 0, z) on the surface shows: the camera is at (0, 350, -500), looks at the origin, 0.8 rad high. */
function onSurface(picture: Picture, x: number, z: number) {
  const eye = [0, 350, -500], length = Math.hypot(350, 500);
  const forward = [0, -350 / length, 500 / length], up = [0, 500 / length, 350 / length];
  const to = [x - eye[0]!, 0 - eye[1]!, z - eye[2]!];
  const along = (axis: number[]) => axis[0]! * to[0]! + axis[1]! * to[1]! + axis[2]! * to[2]!;
  const depth = along(forward), scale = picture.height / 2 / Math.tan(0.4) / depth;
  const column = Math.floor(picture.width / 2 + x * scale), row = Math.floor(picture.height / 2 - along(up) * scale);
  const at = (row * picture.width + column) * 4;
  return { rgb: picture.pixels.slice(at, at + 3), depth, column, row };
}
const linear = (byte: number) => { const v = byte / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/** The fade the geometry gives at (0, 0, z) in front of the box's face at z = -50: the ray's depth to the face, over 40 cm. */
const fadeBeforeBox = (z: number, depth: number) => Math.min(1, ((450 / (z + 500)) - 1) * depth / 40);

for (const quality of ["low", "medium"] as const) {
  for (const blendMode of ["translucent", "opaque"] as const) {
    test(`Depth Fade is 0 at a contact and 1 past its distance, ${blendMode} at ${quality}, with built-in water and without`, async ({ page }) => {
      test.setTimeout(240_000);
      for (const water of [false, true]) {
        const picture = await draw(page, { quality, blendMode, shows: "fade", water });
        // Low draws single-sample (FXAA), so its depth is copied; Medium's multisampled depth resolves into what is read.
        expect(picture.late).toMatchObject({ source: quality === "low" ? "copy" : "resolve", visible: true, solid: blendMode === "opaque" });
        const contact = onSurface(picture, 0, -51.5), away = onSurface(picture, 0, -170);
        expect(linear(contact.rgb[0]!), `contact, water ${water}`).toBeLessThan(0.15);
        expect(linear(away.rgb[0]!), `away, water ${water}`).toBeGreaterThan(0.97);
        for (const z of [-58, -62, -66]) {
          const point = onSurface(picture, 0, z);
          expect(Math.abs(linear(point.rgb[0]!) - fadeBeforeBox(z, point.depth)), `the fade ${-50 - z} cm before the box, water ${water}`).toBeLessThan(0.09);
        }
        // The sphere floats in front of the surface: its edge mixes its blue with the white around it, never with a
        // fade of 0, which would darken the blue channel too.
        const sphere = { x: 0, y: 0 };
        for (let row = 0; row < picture.height; row += 1) for (let column = 1; column < picture.width - 1; column += 1) {
          const at = (row * picture.width + column) * 4;
          const blue = (offset: number) => picture.pixels[at + offset * 4 + 2]! > 60 && picture.pixels[at + offset * 4]! < 20;
          const white = (offset: number) => picture.pixels[at + offset * 4]! > 240;
          if (!(blue(-1) && white(1)) && !(white(-1) && blue(1))) continue;
          sphere.x += 1;
          if (picture.pixels[at]! < 20 && picture.pixels[at + 2]! < 50) sphere.y += 1;
        }
        expect(sphere.y, `dark pixels round the sphere, water ${water}`).toBe(0);
      }
    });
  }
}

test("Scene Depth less Pixel Depth gives Depth Fade's picture, and Scene Depth's Depth runs from near to far", async ({ page }) => {
  test.setTimeout(240_000);
  const fade = await draw(page, { quality: "medium", blendMode: "opaque", shows: "fade" });
  const subtract = await draw(page, { quality: "medium", blendMode: "opaque", shows: "subtract" });
  let different = 0;
  for (let index = 0; index < fade.pixels.length; index += 1) if (Math.abs(fade.pixels[index]! - subtract.pixels[index]!) > 2) different += 1;
  expect(different).toBe(0);
  // The bed under (0, 0, -170) lies 200 / 350 of the way further along the ray; near is 10 cm and far 10,000.
  const depth = await draw(page, { quality: "medium", blendMode: "opaque", shows: "sceneDepth" });
  const point = onSurface(depth, 0, -170);
  expect(linear(point.rgb[0]!)).toBeCloseTo((point.depth * 550 / 350 - 10) / 9990, 2);
});

test("a pooled Opaque surface draws as one of its own does", async ({ page }) => {
  test.setTimeout(120_000);
  const own = await draw(page, { quality: "medium", blendMode: "opaque", shows: "fade" });
  const pooled = await draw(page, { quality: "medium", blendMode: "opaque", shows: "fade", pooled: true });
  let different = 0;
  for (let index = 0; index < own.pixels.length; index += 1) if (Math.abs(own.pixels[index]! - pooled.pixels[index]!) > 2) different += 1;
  expect(different).toBe(0);
});

test("a Masked surface is cut by its fade and keeps the rest", async ({ page }) => {
  test.setTimeout(120_000);
  const picture = await draw(page, { quality: "medium", blendMode: "masked", shows: "fade" });
  expect(linear(onSurface(picture, 0, -170).rgb[0]!)).toBeGreaterThan(0.97);
  // Cut within half the distance, where the box's own red shows.
  const [red, green] = onSurface(picture, 0, -54).rgb;
  expect(red!).toBeGreaterThan(green! + 40);
});

for (const options of [{ quality: "low" }, { quality: "medium" }, { quality: "ultra", effects: true }] as const) {
  test(`an Opaque surface that reads the scene's depth is lit, shadowed, occluded and hidden as one that does not, at ${options.quality}`, async ({ page }) => {
    test.setTimeout(240_000);
    const plain = await draw(page, { ...options, blendMode: "opaque", shows: "plain" });
    const reading = await draw(page, { ...options, blendMode: "opaque", shows: "lit" });
    expect(plain.late).toBeNull();
    let different = 0, most = 0;
    for (let index = 0; index < plain.pixels.length; index += 1) {
      const by = Math.abs(plain.pixels[index]! - reading.pixels[index]!);
      most = Math.max(most, by);
      if (by > 3) different += 1;
    }
    expect(different, `${different} channels differ, by ${most} at most`).toBe(0);
  });
}
