import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { EffectsComposeVariant, EffectsComposeView, runEffectsComposeProof } from "../apps/editor/src/testing/effects-compose-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

// HAPTIC_RENDER_NATIVE_GPU=1 runs it on the machine's GPU outside CI: `--config playwright.perf.config.ts --project perf-gpu`.
// HAPTIC_EFFECTS_PROOF_OUT (an absolute folder) keeps each variant's frame as `<HAPTIC_EFFECTS_PROOF_LABEL>-<variant>.png`
// and its raw readbacks beside it, so two builds' frames can be compared.
const SOFTWARE_GL = process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || Boolean(process.env.CI);
if (SOFTWARE_GL) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
// HAPTIC_LARGE_WORLD=1 builds the proof's Engine with Large World Rendering (Babylon's floating origin) on.
const LARGE_WORLD = process.env.HAPTIC_LARGE_WORLD === "1";

type Proof = typeof runEffectsComposeProof;
const VARIANTS: EffectsComposeVariant[] = ["ao", "fog", "reflections", "ao-fog", "all", "screen-shadows"];
const OLD_COMPOSES = ["Scene Ambient Occlusion Compose", "Scene Reflections Compose", "Scene Volumetric Compose"];

async function run(page: Page, variant: EffectsComposeVariant, view: EffectsComposeView = {}) {
  const errors: string[] = [];
  const listener = (message: { type(): string; text(): string }) => {
    if (["warning", "error"].includes(message.type()) && /shader|VALIDATE_STATUS|ERROR: 0:|context lost|fatal error/i.test(message.text()))
      errors.push(message.text());
  };
  page.on("console", listener);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&effectsComposeProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __effectsComposeProof?: unknown }).__effectsComposeProof === "function");
  const result = await page.evaluate(({ name, largeWorld, options }) => (window as unknown as { __effectsComposeProof: Proof }).__effectsComposeProof(name, largeWorld, options), { name: variant, largeWorld: LARGE_WORLD, options: view });
  page.off("console", listener);
  return { result, errors };
}

function keep(capture: Awaited<ReturnType<Proof>>, name: string = capture.variant) {
  const out = process.env.HAPTIC_EFFECTS_PROOF_OUT;
  if (!out) return;
  const label = process.env.HAPTIC_EFFECTS_PROOF_LABEL ?? "run";
  mkdirSync(out, { recursive: true });
  const base = join(out, `${label}-${name}`);
  writeFileSync(`${base}.png`, Buffer.from(capture.png.slice(capture.png.indexOf(",") + 1), "base64"));
  for (const key of ["frame", "composed", "reflectivity", "screenShadows"] as const) {
    const readback = capture[key];
    if (readback) writeFileSync(`${base}.${key}.${readback.width}x${readback.height}.${readback.type}.bin`, Buffer.from(readback.data, "base64"));
  }
  const { variant, renderer, passes, texelsCovered, passList, tasks } = capture;
  writeFileSync(`${base}.json`, JSON.stringify({ variant, renderer, passes, texelsCovered, passList, tasks }, null, 2));
}

test("composes ambient occlusion, reflections and volumetric lighting in one pass, and marches Screen-Space Shadows at half resolution",async ({ page }) => {
  test.setTimeout(600_000);
  for (const variant of VARIANTS) {
    const { result, errors } = await run(page, variant);
    keep(result);
    console.log(`${variant} on ${result.renderer}: ${result.passes} passes, ${result.texelsCovered} texels covered`);
    expect.soft(errors, variant).toEqual([]);
    const frame = Buffer.from(result.frame.data, "base64");
    const colours = new Set<number>();
    for (let index = 0; index < frame.length; index += 4) colours.add(frame.readUInt32LE(index));
    expect.soft(colours.size, `${variant} frame`).toBeGreaterThan(16);
    // One full-resolution compose takes every enabled screen-space effect.
    const composes = result.tasks.filter((name) => name === "Scene Effects Compose").length;
    expect.soft(composes, `${variant} composes`).toBe(variant === "screen-shadows" ? 0 : 1);
    expect.soft(result.tasks.filter((name) => OLD_COMPOSES.includes(name)), variant).toEqual([]);
    // Screen-Space Shadows march at half the 944 x 630 render size.
    if (variant === "screen-shadows")
      expect.soft([result.screenShadows?.width, result.screenShadows?.height], "half-resolution screen shadows").toEqual([472, 315]);
  }
});

/** Pixels whose colour differs between two frames, with the largest and the mean difference of a channel over them. */
function difference(a: Awaited<ReturnType<Proof>>, b: Awaited<ReturnType<Proof>>) {
  const [x, y] = [Buffer.from(a.frame.data, "base64"), Buffer.from(b.frame.data, "base64")];
  let pixels = 0, largest = 0, sum = 0;
  const over = { 8: 0, 32: 0 };
  for (let index = 0; index < x.length; index += 4) {
    const most = Math.max(...[0, 1, 2].map((channel) => Math.abs(x[index + channel]! - y[index + channel]!)));
    if (most === 0) continue;
    pixels += 1;
    sum += most;
    largest = Math.max(largest, most);
    if (most > 8) over[8] += 1;
    if (most > 32) over[32] += 1;
  }
  const total = x.length / 4;
  return { share: pixels / total, over8: over[8] / total, over32: over[32] / total, largest, mean: pixels ? sum / pixels : 0 };
}

const TRACE = ["Scene Reflections", "Scene Reflections Blur X", "Scene Reflections Blur Y"];

// Reflections are planned only while a Material may reflect, and traced only while one is in view. Neither may change
// the picture: each frame is compared with one that plans, traces and draws the whole geometry pass regardless.
for (const [reflective, planned] of [["mirrors", true], ["behind", true], ["none", false]] as const) {
  test(`draws what the unconditional reflections draw with reflective surfaces: ${reflective}`, async ({ page }) => {
    test.setTimeout(600_000);
    // Every frame here costs seconds on a software rasterizer: there, the combination that holds every term.
    for (const variant of SOFTWARE_GL ? ["all"] as const : ["reflections", "all"] as const) {
      const whole = await run(page, variant, { reflective, whole: true });
      const now = await run(page, variant, { reflective });
      keep(whole.result, `${variant}-${reflective}-whole`);
      keep(now.result, `${variant}-${reflective}-planned`);
      expect.soft([...whole.errors, ...now.errors], variant).toEqual([]);
      expect.soft(whole.result.tasks, variant).toEqual(expect.arrayContaining(TRACE));
      expect.soft(TRACE.every((name) => now.result.tasks.includes(name)), `${variant} plans the trace`).toBe(planned);
      if (reflective !== "mirrors") expect.soft(now.result.passes, `${variant} passes`).toBeLessThan(whole.result.passes);
      expect.soft(difference(whole.result, now.result), `${variant} frame`).toMatchObject({ share: 0, largest: 0 });
    }
  });
}

test("starts reflecting once a script raises a Material's Metallic", async ({ page }) => {
  test.setTimeout(600_000);
  for (const game of [false, true]) {
    const view = { game, opaque: true } as const;
    const before = await run(page, "reflections", { ...view, reflective: "parameter" });
    const raised = await run(page, "reflections", { ...view, reflective: "raised" });
    const whole = await run(page, "reflections", { ...view, reflective: "raised", whole: true });
    keep(before.result, `raised-${game ? "game" : "editor"}-before`);
    keep(raised.result, `raised-${game ? "game" : "editor"}-after`);
    expect.soft([...before.errors, ...raised.errors, ...whole.errors]).toEqual([]);
    // Planned from the start, idle at 0.
    expect.soft(before.result.tasks).toEqual(raised.result.tasks);
    expect.soft(before.result.passes).toBeLessThan(raised.result.passes);
    expect.soft(difference(before.result, raised.result).over32).toBeGreaterThan(0.02);
    const found = difference(whole.result, raised.result);
    console.log(`raised at runtime (${game ? "game" : "editor"}): ${JSON.stringify(found)}`);
    expect.soft(found.over8).toBeLessThan(game ? 0.0005 : 1e-9);
  }
});

// A game's view redraws only the surfaces that may reflect, over the depth its objects left. Reflections stay as the
// whole pass makes them but where the depth's one sample and the pixel's centre fall on different surfaces. The
// translucent pane is left out: its depth pre-pass is in the scene's depth, so the metal behind it no longer reflects
// through it, as it did where the whole pass blended the pane's reflectivity over the metal's.
for (const multisampled of [false, true]) {
  test(`reflects over the scene's own depth as over a geometry pass of its own${multisampled ? ", multisampled" : ""}`, async ({ page }) => {
    test.setTimeout(600_000);
    const view = { reflective: "mirrors", game: true, opaque: true, multisampled } as const;
    const whole = await run(page, "reflections", { ...view, whole: true });
    const seeded = await run(page, "reflections", view);
    const label = multisampled ? "msaa" : "single";
    keep(whole.result, `reflections-game-${label}-whole`);
    keep(seeded.result, `reflections-game-${label}-seeded`);
    expect.soft([...whole.errors, ...seeded.errors]).toEqual([]);
    const tasks = seeded.result.tasks;
    expect.soft(tasks.indexOf("Spatial Geometry")).toBeGreaterThan(tasks.indexOf("Forward objects"));
    const found = difference(whole.result, seeded.result);
    console.log(`reflections over the scene's depth (${label}): ${JSON.stringify(found)}`);
    // Single-sample, the depth is the pass's own: nothing but rounding where a ray just meets or misses.
    expect.soft(found.over8).toBeLessThan(multisampled ? 0.005 : 0.0005);
    expect.soft(found.over32).toBeLessThan(multisampled ? 0.001 : 0.0001);
  });
}

// Under Scene Linear the Display Color pass applies the effects, and bloom fogs its own source: a lamp in a Fog Volume
// glows as it does when a compose fogs the picture first. A light mirrored in metal adds no glow of its own.
test("applies every effect in the Display Color pass, without a compose", async ({ page }) => {
  test.setTimeout(600_000);
  for (const [name, view] of [["seeded", { game: true }], ["whole", {}]] as const) {
    const common = { ...view, reflective: "mirrors", glowing: true } as const;
    const apart = await run(page, "all", { ...common, apart: true });
    const merged = await run(page, "all", common);
    keep(apart.result, `display-${name}-apart`);
    keep(merged.result, `display-${name}-merged`);
    expect.soft([...apart.errors, ...merged.errors], name).toEqual([]);
    expect.soft([apart, merged].map(({ result }) => result.tasks.includes("Scene Effects Compose")), name).toEqual([true, false]);
    expect.soft(merged.result.passes, `${name} passes`).toBe(apart.result.passes - 1);
    const found = difference(apart.result, merged.result);
    console.log(`effects in the Display Color pass (${name}): ${JSON.stringify(found)}`);
    // Bloom's source reads the fog filtered, the picture by depth, and glows of no reflection: a soft difference.
    expect.soft(found.over8, name).toBeLessThan(0.001);
    expect.soft(found.largest, name).toBeLessThanOrEqual(32);
  }
});

test("keeps the picture with an eight-bit Display Color target before FSR, but for rounding", async ({ page }) => {
  test.setTimeout(600_000);
  const view = { reflective: "mirrors", glowing: true, upscaled: true, game: true } as const;
  const float = await run(page, "all", { ...view, halfFloat: true });
  const bytes = await run(page, "all", view);
  keep(float.result, "display-half-float");
  keep(bytes.result, "display-eight-bit");
  expect.soft([...float.errors, ...bytes.errors]).toEqual([]);
  // What the pass itself wrote: the half floats rounded to 1/255 steps, and nothing else.
  const [halves, stored] = [float.result.display!, bytes.result.display!].map((readback) => ({ type: readback.type, bytes: Buffer.from(readback.data, "base64") }));
  expect(halves!.type).not.toBe("u8");
  expect(stored!.type).toBe("u8");
  const value = halves!.type === "f32"
    ? (index: number) => halves!.bytes.readFloatLE(index * 4)
    : (index: number) => { const half = halves!.bytes.readUInt16LE(index * 2), exponent = (half >> 10) & 31, fraction = half & 1023;
      return (half & 0x8000 ? -1 : 1) * (exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * (fraction / 1024)); };
  let rounding = 0;
  for (let index = 0; index < stored!.bytes.length; index++)
    if (index % 4 !== 3) rounding = Math.max(rounding, Math.abs(Math.min(1, Math.max(0, value(index))) * 255 - stored!.bytes[index]!));
  console.log(`eight-bit Display Color target: rounded by at most ${rounding.toFixed(3)}/255; after FSR ${JSON.stringify(difference(float.result, bytes.result))}`);
  // Half a step, and half a half float's own (1/2048 near white).
  expect.soft(rounding).toBeLessThanOrEqual(0.7);
});
