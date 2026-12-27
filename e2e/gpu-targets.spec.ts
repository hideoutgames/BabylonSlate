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

const WORLDS: readonly GpuTargetsWorld[] = ["split", "whole", "display", "effects"];

for (const world of WORLDS) for (const samples of [2, 4] as const) {
  test(`discarded samples and depth and cut Mirror passes change no pixel: ${world}, ${samples} samples`, async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await open(page);
    const result = await page.evaluate((options) => (window as unknown as Proofs).__gpuTargetsProof(options), { world, samples });
    for (const pose of result.poses) {
      const name = `mirrors-${world}-${samples}-samples-${pose.name.replaceAll(/\W+/g, "-")}`;
      keep(`${name}-before`, pose.reference);
      keep(`${name}-after`, pose.image);
    }
    const { poses, switches: _switches, ...summary } = result;
    void _switches;
    console.log(`${world} at ${samples} samples on ${result.renderer}: ${JSON.stringify(summary.frame)}\n${summary.passes.join("\n")}`);
    if (OUT) writeFileSync(join(OUT, `${world}-${samples}.json`), JSON.stringify({ ...summary, poses: poses.map((pose) => ({ ...pose, image: undefined, reference: undefined })) }, null, 2));
    expect(result.samples).toBe(samples);
    expect(poses.length).toBe(8);
    for (const pose of poses) {
      expect(pose.colours, pose.name).toBeGreaterThan(500);
      expect({ pose: pose.name, ...pose.repeat }).toEqual({ pose: pose.name, pixels: 0, largest: 0, mean: 0 });
      expect({ pose: pose.name, ...pose.difference }).toEqual({ pose: pose.name, pixels: 0, largest: 0, mean: 0 });
    }
    // Scene colour (half-float, or bytes in Display Space) and 32-bit depth, whole, once a frame.
    expect(result.frame.multisampledBytes).toBe(640 * 400 * result.frame.driverSamples * (world === "display" ? 8 : 12));
    expect(result.frame.driverSamples).toBeGreaterThanOrEqual(samples);
    // Both Mirrors and the Fast capture leave their depth unstored; each Mirror shades only its part.
    expect(result.frame.depthBytes).toBeGreaterThan(0);
    expect(result.frame.mirrorAreas).toHaveLength(2);
    for (const area of result.frame.mirrorAreas) expect(area).toBeLessThan(0.5);
    // `discardsamples off`, `gpudebug targetdepth off` and `gpudebug mirrorscissor off` keep and shade it all: the captures' depth too.
    expect(result.referenceFrame).toMatchObject({ multisampledBytes: 0, depthBytes: 0, mirrorAreas: [] });
    expect(result.referenceFrame.calls).toBeLessThan(result.frame.calls);
    expect(result.glErrors).toEqual([]);
    expect(errors).toEqual([]);
  });
}

// The same worlds drawn as Pixel Art, which reads its samples' color, depth and outline masks after the world's passes
// (water, decals, Mirrors, captures and effects among them) and keeps a picture between frames.
for (const world of WORLDS) {
  test(`a Pixel Art world reads nothing the engine discards and comes back after a lost context: ${world}`, async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await open(page);
    const result = await page.evaluate((options) => (window as unknown as Proofs).__gpuTargetsProof(options), { world, samples: 4 as const, pixelArt: true });
    for (const pose of result.poses) {
      const name = `pixel-art-${world}-${pose.name.replaceAll(/\W+/g, "-")}`;
      keep(`${name}-before`, pose.reference);
      keep(`${name}-after`, pose.image);
    }
    // The proof's outlined ball draws its line in game pixels.
    expect(result.tasks.filter((name) => /pixel art/i.test(name)))
      .toEqual(["Scene Effects Pixel Art Resolve", "Scene Effects Pixel Art Outlines", "Scene Effects Pixel Art Present"]);
    expect(result.poses.length).toBe(8);
    for (const pose of result.poses) {
      // A picture of the world, not one color: its game pixels hold the scene's colors.
      expect(pose.colours, pose.name).toBeGreaterThan(200);
      expect({ pose: pose.name, ...pose.repeat }).toEqual({ pose: pose.name, pixels: 0, largest: 0, mean: 0 });
      expect({ pose: pose.name, ...pose.difference }).toEqual({ pose: pose.name, pixels: 0, largest: 0, mean: 0 });
    }
    expect(result.glErrors).toEqual([]);
    expect(errors).toEqual([]);
  });
}

for (const light of ["usual", "strong"] as const) {
  test(`bloom through packed float targets keeps the half-float picture: ${light} lights`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await open(page);
    const captures = [];
    for (const [packed, by] of [[true, "device"], [false, "device"], [false, "switch"]] as const)
      captures.push(await page.evaluate(({ packed, light, by }) => (window as unknown as Proofs).__bloomFormatProof(packed, light, by), { packed, light, by }));
    const [packed, half, switched] = captures as [Awaited<ReturnType<typeof runBloomFormatProof>>, Awaited<ReturnType<typeof runBloomFormatProof>>, Awaited<ReturnType<typeof runBloomFormatProof>>];
    // `gpudebug packedbloom off` draws what a device without the format does.
    expect([switched.formats, switched.pixels === half.pixels]).toEqual([half.formats, true]);
    keep(`bloom-${light}-before-half-float`, half.image);
    keep(`bloom-${light}-after-packed-float`, packed.image);
    const a = Buffer.from(packed.pixels, "base64"), b = Buffer.from(half.pixels, "base64"), pixels = a.length / 4;
    // Per channel: values by how far they moved, and the mean move.
    const moved = [0, 1, 2].map(() => ({ steps: {} as Record<number, number>, mean: 0, largest: 0 }));
    let glow = 0;
    for (let at = 0; at < a.length; at += 1) {
      const channel = moved[at % 4];
      if (!channel) continue;
      const by = a[at]! - b[at]!;
      if (b[at]! > 24) glow += 1;
      channel.steps[by] = (channel.steps[by] ?? 0) + 1;
      channel.mean += by / pixels;
      channel.largest = Math.max(channel.largest, Math.abs(by));
    }
    const largest = Math.max(...moved.map((channel) => channel.largest));
    const mean = moved.reduce((sum, channel) => sum + Object.entries(channel.steps).reduce((all, [by, count]) => all + Math.abs(Number(by)) * count, 0), 0) / (pixels * 3);
    const summary = { light, renderer: packed.renderer, formats: { packed: packed.formats, half: half.formats }, largest, mean, moved };
    console.log(`bloom formats: ${JSON.stringify(summary)}`);
    if (OUT) writeFileSync(join(OUT, `bloom-${light}.json`), JSON.stringify(summary, null, 2));
    expect(new Set(packed.formats)).toEqual(new Set([13]));
    expect(new Set(half.formats)).toEqual(new Set([2]));
    expect(glow).toBeGreaterThan(pixels / 20);
    // Of 255: the packed format holds 6 bits after a colour's leading one, 5 for blue, rounded in each of three passes.
    expect(largest).toBeLessThanOrEqual(8);
    expect(mean).toBeLessThan(0.25);
    expect(errors).toEqual([]);
  });
}

/** What each `gpudebug` part changes in the graph while off, and the most it may change the picture. */
const HALF_FLOAT = 2;
const COMPOSE = "Scene Effects Compose";

test("each gpudebug switch draws the longer way while off, and the same picture once on again", async ({ page }) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const { switches, glErrors, renderer } = await page.evaluate(() =>
    (window as unknown as Proofs).__gpuTargetsProof({ world: "effects", samples: 2, switches: true }));
  for (const { part, image, off, back, backBox } of switches) {
    keep(`switch-${part}-off`, image);
    console.log(`gpudebug ${part} on ${renderer}: off ${JSON.stringify(off)}, on again ${JSON.stringify(back)}${backBox ? ` within ${backBox}` : ""}`);
  }
  if (OUT) writeFileSync(join(OUT, "switches.json"), JSON.stringify(switches.map((entry) => ({ ...entry, image: undefined })), null, 2));
  const at = (tasks: string[], name: string) => tasks.indexOf(name);
  for (const { part, off, back, tasks, types } of switches) {
    expect({ part, ...back }).toEqual({ part, pixels: 0, largest: 0, mean: 0 });
    expect([part, tasks.back, types.back]).toEqual([part, tasks.before, types.before]);
    // The default: the geometry pass starts from the objects' depth, and nothing composes the effects apart.
    expect(at(tasks.before, "Spatial Geometry")).toBeGreaterThan(at(tasks.before, "Forward objects"));
    expect(tasks.before).not.toContain(COMPOSE);
    const wholeGeometry = part === "leangeometry" || part === "geometryseed";
    expect([part, at(tasks.off, "Spatial Geometry") < at(tasks.off, "Forward objects")]).toEqual([part, wholeGeometry]);
    expect([part, tasks.off.includes(COMPOSE)]).toEqual([part, part === "mergedcompose"]);
    // Bloom's target, then the Display Color pass's own.
    expect([part, types.off]).toEqual([part, part === "packedbloom" ? [HALF_FLOAT, types.before[1]] : part === "bytedisplay" ? [types.before[0], HALF_FLOAT] : types.before]);
    if (["reflectiongate", "mirrorscissor", "targetdepth", "glstate", "uniformvalues", "vertexarrays", "sharedlevels"].includes(part)) expect({ part, ...off }).toEqual({ part, pixels: 0, largest: 0, mean: 0 });
    // Water leaves the depth occlusion and fog read; bloom's source loses the fog: neither is the same picture.
    if (part === "blendeddepth" || part === "foggedbloom") expect([part, off.pixels > 0]).toEqual([part, true]);
    else expect([part, off.mean < 0.5]).toEqual([part, true]);
  }
  expect(switches.map(({ part }) => part)).toHaveLength(14);
  expect(glErrors).toEqual([]);
  expect(errors).toEqual([]);
});
