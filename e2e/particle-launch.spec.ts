import { expect, test, type Page } from "@playwright/test";
import type { ParticleLaunchOptions, runParticleFacingProof, runParticleGravityProof, runParticleLaunchProof } from "../apps/editor/src/testing/particle-launch-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

async function launch(page: Page, options: ParticleLaunchOptions) {
  await page.goto("/?test=1&particleLaunchProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __particleLaunchProof?: unknown }).__particleLaunchProof === "function");
  const result = await page.evaluate((wanted) =>
    (window as unknown as { __particleLaunchProof: typeof runParticleLaunchProof }).__particleLaunchProof(wanted), options);
  expect(result.glError).toBe(0);
  expect(result.count).toBeGreaterThan(2000);
  return result;
}

for (const kind of ["sphere", "hemisphere", "cone"] as const) {
  test(`a Basic emitter's ${kind} on the GPU launches at the authored Speed, scatters evenly by Direction Randomizer, and launches from its very centre`, async ({ page }) => {
    test.setTimeout(120_000);
    const straight = await launch(page, { kind, randomizer: 0 }), scattered = await launch(page, { kind, randomizer: 1 });
    for (const { mean, invalid, speed } of [straight, scattered]) {
      expect(invalid).toBe(0);
      // The authored Speed, whatever the shape and its Radius.
      expect(speed).toBeCloseTo(1, 3);
      expect(Math.hypot(mean[0]!, mean[2]!)).toBeLessThan(0.08);
    }
    // Scatter takes from the way out: a cone's mean goes from about 0.99 up to 0.68, a hemisphere's from 0.5 to 0.33.
    if (kind === "sphere") expect(Math.abs(scattered.mean[1]!)).toBeLessThan(0.08);
    else expect(scattered.mean[1]!).toBeLessThan(straight.mean[1]! - 0.1);
    // Every particle exactly at the centre, which has no way out of its own.
    for (const randomizer of [0, 0.5]) expect((await launch(page, { kind, randomizer, randomsAtOne: true })).invalid).toBe(0);
  });
}

test("a Basic emitter's Gravity on the GPU falls down the world in Local Space as its actor turns, or down the actor with Local Gravity", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&particleLaunchProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __particleGravityProof?: unknown }).__particleGravityProof === "function");
  // The actor stands on its side (its down is the world's +X), then upside down.
  const down = [[0, -981, 0], [0, -981, 0]], own = [[981, 0, 0], [0, 981, 0]];
  for (const [space, local, expected] of [["local", false, down], ["local", true, own], ["world", false, down], ["world", true, down]] as const) {
    const gained = await page.evaluate((options) =>
      (window as unknown as { __particleGravityProof: typeof runParticleGravityProof }).__particleGravityProof(options), { space, local });
    gained.forEach(({ count, acceleration }, turn) => {
      expect(count).toBeGreaterThan(100);
      acceleration.forEach((value, axis) => expect(Math.abs(value - expected[turn]![axis]!)).toBeLessThan(1));
    });
  }
});

test("a Local Space particle far from the world's origin faces the camera, Stretched along its way through the world, on the GPU as on the CPU", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&particleLaunchProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __particleFacingProof?: unknown }).__particleFacingProof === "function");
  for (const billboard of ["y", "stretched"] as const) for (const turned of [false, true]) for (const gpu of [false, true]) {
    const { width, height, glError } = await page.evaluate((options) =>
      (window as unknown as { __particleFacingProof: typeof runParticleFacingProof }).__particleFacingProof(options), { gpu, billboard, x: 10_000, turned });
    expect(glError).toBe(0);
    // 50 by 300 at 1000 units covers about 12 by 73 of the 200 pixels; Stretched lies along the way of a turned actor.
    const [across, along] = billboard === "stretched" && turned ? [height, width] : [width, height], which = JSON.stringify({ billboard, turned, gpu });
    expect(across, which).toBeGreaterThanOrEqual(10);
    expect(across, which).toBeLessThanOrEqual(16);
    expect(along, which).toBeGreaterThanOrEqual(66);
    expect(along, which).toBeLessThanOrEqual(80);
  }
});
