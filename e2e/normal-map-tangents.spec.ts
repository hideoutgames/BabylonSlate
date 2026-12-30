import { expect, test } from "@playwright/test";
import type { runHalfCagedProof, runLatticeShadowProof, runLatticeSwapProof, runNormalMapLitProof, runNormalMapTangentProof, runUnlitGeometryNormalProof, runOneSidedLatticeProof, runTwoSidedLatticeProof } from "../apps/editor/src/testing/normal-map-tangent-proof";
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
  // The outside: toward the camera, along -Z, on the quads that face it.
  expect(front.shown[2]).toBeLessThan(-0.5);
  expect(back.shown[2]).toBeGreaterThan(0.5);
  for (const { name, shown, behind } of quads) {
    expect(Math.hypot(...shown), name).toBeGreaterThan(0.9);
    expect.soft(degrees(shown, (behind ? back : front).shown), name).toBeLessThan(1.5);
  }
});

test("a one-sided Material shows the outside of a mesh that a Lattice mirrors and culls its inside, as on one its scale mirrors", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __oneSidedLatticeProof?: unknown }).__oneSidedLatticeProof === "function");
  const sides = await page.evaluate(() => (window as unknown as { __oneSidedLatticeProof: typeof runOneSidedLatticeProof }).__oneSidedLatticeProof());
  expect(sides.length).toBe(42);
  for (const { name, behind, shown, reference } of sides) {
    // The background is black, and every surface seen from its front is lit.
    expect.soft(Math.max(...shown) > 0.02, `${name}: drawn`).toBe(!behind);
    for (const channel of [0, 1, 2]) expect.soft(Math.abs(shown[channel]! - reference[channel]!), `${name}: as the same mesh by its scale`).toBeLessThan(0.02);
  }
});

test("a two-sided Standard, PBR or frozen Material under a Lattice that mirrors is lit as on the same mesh mirrored by its scale", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __twoSidedLatticeProof?: unknown }).__twoSidedLatticeProof === "function");
  const sides = await page.evaluate(() => (window as unknown as { __twoSidedLatticeProof: typeof runTwoSidedLatticeProof }).__twoSidedLatticeProof());
  expect(sides.length).toBe(10);
  for (const { name, shown, reference } of sides) {
    // Lit on the side the camera and the sun are on; a normal turned the wrong way would face away from the sun.
    expect.soft(Math.min(...reference), `${name}: the scaled mesh is lit`).toBeGreaterThan(0.1);
    for (const channel of [0, 1, 2]) expect.soft(Math.abs(shown[channel]! - reference[channel]!), name).toBeLessThan(0.02);
  }
});

test("a one-sided Material shows its outside in every frame while the program of a Lattice that mirrors its mesh compiles, and after", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __latticeSwapProof?: unknown }).__latticeSwapProof === "function");
  const { plain, mirrored, compiling, held, released } = await page.evaluate(() => (window as unknown as { __latticeSwapProof: typeof runLatticeSwapProof }).__latticeSwapProof());
  const near = (a: readonly number[], b: readonly number[]) => a.every((value, channel) => Math.abs(value - b[channel]!) < 0.02);
  const look = ({ shown }: { shown: number[] }) => near(shown, plain) ? "as it was" : near(shown, mirrored) ? "mirrored" : `other ${shown}`;
  expect(near(plain, mirrored)).toBe(false);
  expect(compiling).toBeGreaterThan(0);
  expect(held.map(({ rendered }) => rendered)).toEqual([true, true, true]);
  expect(held.map(look)).toEqual(["as it was", "as it was", "as it was"]);
  const after = released.map(look), first = after.indexOf("mirrored");
  expect(first).toBeGreaterThanOrEqual(0);
  expect(after.length - first).toBeGreaterThanOrEqual(4);
  expect(after).toEqual(after.map((_, index) => index < first ? "as it was" : "mirrored"));
});

test("a one-sided Material writes the geometry pass's normal on the outside of a mesh a Lattice mirrors and nothing on its inside", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __unlitGeometryNormalProof?: unknown }).__unlitGeometryNormalProof === "function");
  const quads = await page.evaluate(() => (window as unknown as { __unlitGeometryNormalProof: typeof runUnlitGeometryNormalProof }).__unlitGeometryNormalProof(false));
  expect(quads.length).toBe(10);
  const front = quads.find(({ behind }) => !behind)!;
  for (const { name, shown, drawn, behind } of quads) {
    expect.soft(drawn, `${name}: drawn`).toBe(!behind);
    if (!behind) expect.soft(degrees(shown, front.shown), name).toBeLessThan(1.5);
  }
});

test("a one-sided mesh that a Lattice mirrors casts the shadow of the same mesh mirrored by its scale", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __latticeShadowProof?: unknown }).__latticeShadowProof === "function");
  const result = await page.evaluate(() => (window as unknown as { __latticeShadowProof: typeof runLatticeShadowProof }).__latticeShadowProof());
  // The mirror changes the shape, so a shadow of the mesh as it was would not pass for the right one.
  expect(result.scaled, JSON.stringify(result)).toBeGreaterThan(200);
  expect(result.plainApart, JSON.stringify(result)).toBeGreaterThan(100);
  expect(result.cagedApart, JSON.stringify(result)).toBeLessThan(10);
});

test("a one-sided mesh that reaches out of a Lattice that mirrors shows its outside on the side of the cage its centre is on", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&normalMapTangentProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __halfCagedProof?: unknown }).__halfCagedProof === "function");
  const sides = await page.evaluate(() => (window as unknown as { __halfCagedProof: typeof runHalfCagedProof }).__halfCagedProof());
  expect(sides).toEqual([
    { centre: "out", side: "front", caged: false, out: true }, { centre: "out", side: "back", caged: true, out: false },
    { centre: "in", side: "front", caged: true, out: false }, { centre: "in", side: "back", caged: false, out: true },
  ]);
});
