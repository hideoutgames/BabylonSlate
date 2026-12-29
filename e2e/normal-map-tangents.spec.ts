import { expect, test } from "@playwright/test";
import type { runNormalMapLitProof, runNormalMapTangentProof, runUnlitGeometryNormalProof } from "../apps/editor/src/testing/normal-map-tangent-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const degrees = (a: readonly number[], b: readonly number[]) => {
  const dot = a.reduce((sum, value, axis) => sum + value * b[axis]!, 0);
  return Math.acos(Math.min(1, Math.max(-1, dot / Math.hypot(...a) / Math.hypot(...b)))) * 180 / Math.PI;
};

test("Normal Map bends along a mesh's stored tangents and their handedness, and by position and UV without them", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __normalMapTangentProof?: unknown }).__normalMapTangentProof === "function");
  const shapes = await page.evaluate(() => (window as unknown as { __normalMapTangentProof: typeof runNormalMapTangentProof }).__normalMapTangentProof());
  expect(shapes.length).toBe(31);
  for (const { name, shown, stored, derived } of shapes) {
    // The tangents lie along the mesh's own UVs: a map laid out by others keeps the frame its UV gives.
    const follows = stored && !name.endsWith("its own UV") ? stored : derived;
    // Eight bits a channel, over -1 to 1.
    expect.soft(degrees(shown, follows), name).toBeLessThan(1.5);
    if (stored && !name.startsWith("tangents as")) expect(degrees(stored, derived), `${name}: apart from the derived frame`).toBeGreaterThan(15);
  }
});

test("a two-sided Material is lit by the bent normal on the side the camera sees, on a mesh mirrored by its scale or by a Lattice too", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __normalMapLitProof?: unknown }).__normalMapLitProof === "function");
  const sides = await page.evaluate(() => (window as unknown as { __normalMapLitProof: typeof runNormalMapLitProof }).__normalMapLitProof());
  expect(sides.length).toBe(20);
  for (const { name, shown, expected, unturned } of sides) {
    expect.soft(degrees(shown, expected), name).toBeLessThan(1.5);
    if (name.endsWith("back")) expect(degrees(expected, unturned), `${name}: apart from the bend left as it is`).toBeGreaterThan(15);
  }
});

test("a two-sided unlit Material writes the same geometry normal on a mesh a Lattice mirrors as on one its scale mirrors", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __unlitGeometryNormalProof?: unknown }).__unlitGeometryNormalProof === "function");
  const quads = await page.evaluate(() => (window as unknown as { __unlitGeometryNormalProof: typeof runUnlitGeometryNormalProof }).__unlitGeometryNormalProof());
  expect(quads.length).toBe(10);
  // Each lies in one plane with the first of its side, which nothing mirrors. Eight bits a channel.
  const [front, back] = [quads.find(({ behind }) => !behind)!, quads.find(({ behind }) => behind)!];
  for (const { name, shown, behind } of quads) {
    expect(Math.hypot(...shown), name).toBeGreaterThan(0.9);
    expect.soft(degrees(shown, (behind ? back : front).shown), name).toBeLessThan(1.5);
  }
});
