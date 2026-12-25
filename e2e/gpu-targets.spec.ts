import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { GpuTargetsWorld, runBloomFormatProof, runGpuTargetsProof } from "../apps/editor/src/testing/gpu-targets-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

// HAPTIC_RENDER_NATIVE_GPU=1 runs it on the machine's GPU outside CI: `--config playwright.perf.config.ts --project perf-gpu`.
// HAPTIC_GPU_TARGETS_OUT (an absolute folder) keeps the images and the counts.
const SOFTWARE_GL = process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || Boolean(process.env.CI);
if (SOFTWARE_GL) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
const OUT = process.env.HAPTIC_GPU_TARGETS_OUT;

type Proofs = { __gpuTargetsProof: typeof runGpuTargetsProof; __bloomFormatProof: typeof runBloomFormatProof };

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && /INVALID_|does not belong|shader|ERROR: 0:|fatal error|reflection is off/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/?test=1&gpuTargetsProof=1");
  await page.waitForFunction(() => typeof (window as unknown as Partial<Proofs>).__gpuTargetsProof === "function");
  return errors;
}

function keep(name: string, image: string) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(image.slice(image.indexOf(",") + 1), "base64"));
}

/** Discards per frame of the scene's own multisampled targets: the present blit discards colour apart from depth. */
const WORLDS: readonly GpuTargetsWorld[] = ["split", "whole", "display", "effects"];

for (const world of WORLDS) for (const samples of [2, 4] as const) {
  test(`discarded samples and depth and cut Mirror passes change no pixel: ${world}, ${samples} samples`, async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await open(page);
    const result = await page.evaluate((options) => (window as unknown as Proofs).__gpuTargetsProof(options), { world, samples });
    for (const pose of result.poses) keep(`${world}-${samples}-${pose.name.replaceAll(/\W+/g, "-")}`, pose.image);
    const { poses, ...summary } = result;
    console.log(`${world} at ${samples} samples on ${result.renderer}: ${JSON.stringify(summary.frame)}\n${summary.passes.join("\n")}`);
    if (OUT) writeFileSync(join(OUT, `${world}-${samples}.json`), JSON.stringify({ ...summary, poses: poses.map(({ image: _image, ...pose }) => pose) }, null, 2));
    expect(result.samples).toBe(samples);
    expect(poses.length).toBe(8);
    for (const pose of poses) {
      expect(pose.colours, pose.name).toBeGreaterThan(500);
      expect({ pose: pose.name, ...pose.repeat }).toEqual({ pose: pose.name, pixels: 0, largest: 0, mean: 0 });
      expect({ pose: pose.name, ...pose.difference }).toEqual({ pose: pose.name, pixels: 0, largest: 0, mean: 0 });
    }
    // Scene colour (half-float, or bytes in Display Space) and 32-bit depth, whole, once a frame.
    expect(result.frame.multisampledBytes).toBe(640 * 400 * samples * (world === "display" ? 8 : 12));
    // Both Mirrors and the Fast capture leave their depth unstored; each Mirror shades only its part.
    expect(result.frame.depthBytes).toBeGreaterThan(0);
    expect(result.frame.mirrorAreas).toHaveLength(2);
    for (const area of result.frame.mirrorAreas) expect(area).toBeLessThan(0.5);
    expect(result.glErrors).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("bloom through packed float targets shows the half-float picture to within two steps", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  const captures = [];
  for (const packed of [true, false]) captures.push(await page.evaluate((value) => (window as unknown as Proofs).__bloomFormatProof(value), packed));
  const [packed, half] = captures as [Awaited<ReturnType<typeof runBloomFormatProof>>, Awaited<ReturnType<typeof runBloomFormatProof>>];
  keep("bloom-before-half-float", half.image);
  keep("bloom-after-packed-float", packed.image);
  const a = Buffer.from(packed.pixels, "base64"), b = Buffer.from(half.pixels, "base64");
  let largest = 0, sum = 0, changed = 0;
  const signed = [0, 0, 0];
  for (let at = 0; at < a.length; at += 4) {
    let differs = false;
    for (let channel = 0; channel < 3; channel += 1) {
      const by = a[at + channel]! - b[at + channel]!;
      signed[channel]! += by;
      sum += Math.abs(by);
      largest = Math.max(largest, Math.abs(by));
      if (by) differs = true;
    }
    if (differs) changed += 1;
  }
  const pixels = a.length / 4;
  const summary = { renderer: packed.renderer, formats: { packed: packed.formats, half: half.formats }, largest, mean: sum / (pixels * 3), changedShare: changed / pixels, meanSigned: signed.map((value) => value / pixels) };
  console.log(`bloom formats: ${JSON.stringify(summary)}`);
  if (OUT) writeFileSync(join(OUT, "bloom.json"), JSON.stringify(summary, null, 2));
  expect(new Set(packed.formats)).toContain(13);
  expect(new Set(half.formats)).not.toContain(13);
  expect(largest).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});
